package ru.epos.reader;

import android.app.PendingIntent;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import java.io.*;
import java.util.Arrays;
import java.util.concurrent.*;
import org.json.JSONObject;

/** State belongs to this process, not to a WebView or an individual Android activity. */
public final class AppUpdates {
    static final int PERMISSION = 18;
    private static final long INTERVAL = 6 * 60 * 60 * 1000L;
    private static final long RETRY = 5 * 60 * 1000L;
    private static AppUpdates instance;
    static synchronized AppUpdates get(Context context) {
        if (instance == null) instance = new AppUpdates(context.getApplicationContext());
        return instance;
    }

    private final Context app;
    private final PackageManager pm;
    private final SharedPreferences prefs;
    private final String current;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor(
        job -> new Thread(job, "epos-updates"));
    private MainActivity host;
    private GitHubRelease release;
    private String notes = "";
    private Future<?> transfer;
    private int generation, percent, sessionId = -1;
    private String phase = "idle";
    private Intent confirmation;
    private volatile String snapshot;

    private AppUpdates(Context context) {
        app = context;
        pm = app.getPackageManager();
        try { current = pm.getPackageInfo(app.getPackageName(), 0).versionName; }
        catch (PackageManager.NameNotFoundException e) { throw new IllegalStateException(e); }
        prefs = app.getSharedPreferences("app-updates", Context.MODE_PRIVATE);
        String previous = prefs.getString("installed", "");
        if (current.equals(previous)) {
            try {
                select(GitHubRelease.restore(prefs.getString("release", "")));
                phase = release == null ? "current" : "available";
            } catch (GitHubRelease.Invalid ignored) {}
        } else {
            // Pre-1.8 versions left a runtime marker but had no update preferences.
            // This runs before RuntimeHost unpacks the current APK, including in a receiver.
            boolean upgraded = previous.isEmpty() ? new File(app.getFilesDir(), "reader/.installed").isFile()
                : GitHubRelease.isUpgrade(current, previous);
            prefs.edit().clear().putString("installed", current).putBoolean("announce", upgraded).apply();
        }
        worker.execute(() -> temporary().delete());
        publish(phase);
    }

    private File temporary() { return new File(app.getCacheDir(), "epos-update.apk"); }

    private void select(GitHubRelease latest) {
        release = latest.newerThan(current) ? latest : null;
        notes = release != null || current.equals(latest.version) ? latest.notes : "";
    }

    // The bridge exposes commands only. In particular it cannot accept a file, hash, URI or intent.
    @JavascriptInterface public String state() { return snapshot; }
    @JavascriptInterface public String pendingNotesVersion() {
        return prefs.getBoolean("announce", false) ? current : "";
    }
    @JavascriptInterface public void notesShown() {
        prefs.edit().remove("announce").apply();
    }
    @JavascriptInterface public void check() { main.post(() -> refresh(true)); }
    @JavascriptInterface public void install() { main.post(this::request); }
    @JavascriptInterface public void cancel() {
        main.post(() -> {
            if (!phase.equals("downloading") || transfer == null) return;
            generation++;
            transfer.cancel(true);
            transfer = null;
            publish("available");
        });
    }

    private void publish(String next) {
        phase = next;
        snapshot = "{\"current\":" + JSONObject.quote(current) +
            ",\"phase\":" + JSONObject.quote(phase) +
            ",\"version\":" + JSONObject.quote(release == null ? "" : release.version) +
            ",\"notes\":" + JSONObject.quote(notes) +
            ",\"bytes\":" + (release == null ? 0 : release.size) +
            ",\"percent\":" + percent + ",\"checked\":" + prefs.getLong("checked", 0) + "}";
        if (host != null && host.page != null)
            host.page.evaluateJavascript("window.dispatchEvent(new Event('epos-update'))", null);
    }

    void pause(MainActivity activity) { if (host == activity) host = null; }
    void resume(MainActivity activity) {
        host = activity;
        if (confirmation != null) { prompt(); return; }
        if ("permission".equals(phase)) { permissionReturned(); return; }
        publish(phase);
        refresh(false);
    }

    private boolean busy() {
        return phase.equals("checking") || phase.equals("permission") || phase.equals("downloading")
            || phase.equals("verifying") || phase.equals("installing");
    }
    private static boolean recent(long now, long saved, long limit) {
        return saved > 0 && saved <= now && now - saved < limit;
    }

    private void refresh(boolean manual) {
        if (host == null || busy()) return;
        long now = System.currentTimeMillis();
        if (!manual && ((!phase.equals("idle") && recent(now, prefs.getLong("checked", 0), INTERVAL))
                || recent(now, prefs.getLong("attempt", 0), RETRY))) return;
        prefs.edit().putLong("attempt", now).apply();
        publish("checking");
        worker.execute(() -> {
            try {
                GitHubRelease latest = GitHubRelease.latest();
                main.post(() -> {
                    prefs.edit().putString("release", latest.cache())
                        .putLong("checked", System.currentTimeMillis()).apply();
                    select(latest);
                    publish(release == null ? "current" : "available");
                });
            } catch (GitHubRelease.Invalid e) { main.post(() -> publish("invalidRelease")); }
            catch (Exception e) { main.post(() -> publish("offline")); }
        });
    }

    private void request() {
        if (host == null || release == null || busy()) return;
        try {
            if (pm.canRequestPackageInstalls()) { begin(); return; }
            publish("permission");
            host.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + app.getPackageName())), PERMISSION);
        } catch (RuntimeException error) { publish("denied"); }
    }

    void permissionReturned() {
        if (!phase.equals("permission")) return;
        try {
            if (pm.canRequestPackageInstalls()) begin();
            else publish("denied");
        } catch (RuntimeException error) { publish("denied"); }
    }

    private void begin() {
        int ticket = ++generation;
        GitHubRelease selected = release;
        percent = 0;
        publish("downloading");
        transfer = worker.submit(() -> prepare(selected, ticket));
    }

    private void prepare(GitHubRelease selected, int ticket) {
        File apk = temporary();
        int created = -1;
        boolean downloaded = false;
        try {
            if (apk.getParentFile().getUsableSpace() < selected.size * 2 + 16L * 1024 * 1024) {
                fail(ticket, "storage");
                return;
            }
            int[] last = {-1};
            selected.download(apk, value -> {
                if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
                if (value == last[0]) return;
                last[0] = value;
                main.post(() -> {
                    if (ticket != generation) return;
                    percent = value;
                    publish("downloading");
                });
            });
            downloaded = true;
            main.post(() -> { if (ticket == generation) publish("verifying"); });
            verify(apk, selected.version);
            if (Thread.currentThread().isInterrupted()) return;
            PackageInstaller installer = pm.getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(app.getPackageName());
            params.setSize(selected.size);
            if (Build.VERSION.SDK_INT >= 31)
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
            created = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(created);
                 InputStream in = new FileInputStream(apk);
                 OutputStream out = session.openWrite("base.apk", 0, selected.size)) {
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) != -1;) {
                    if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
                    out.write(buf, 0, n);
                }
                session.fsync(out);
            }
            int id = created;
            main.post(() -> {
                if (ticket != generation) { abandon(id); return; }
                commit(id);
            });
            created = -1;
        } catch (GitHubRelease.Invalid e) { fail(ticket, "invalidFile"); }
          catch (Exception e) { fail(ticket, downloaded ? "installFailed" : "downloadFailed"); }
        finally {
            apk.delete();
            if (created >= 0) abandon(created);
        }
    }

    private void fail(int ticket, String error) {
        main.post(() -> {
            if (ticket != generation) return;
            transfer = null;
            publish(error);
        });
    }

    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    private void verify(File file, String version) throws Exception {
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo before = pm.getPackageInfo(app.getPackageName(), flags);
        PackageInfo next = pm.getPackageArchiveInfo(file.getPath(), flags);
        if (next == null || !app.getPackageName().equals(next.packageName) ||
            !version.equals(next.versionName) || (Build.VERSION.SDK_INT >= 28
                ? next.getLongVersionCode() <= before.getLongVersionCode() : next.versionCode <= before.versionCode))
            throw new GitHubRelease.Invalid();
        Signature[] known = signers(before);
        if (known == null || known.length == 0 || !Arrays.equals(known, signers(next)))
            throw new GitHubRelease.Invalid();
    }

    private void abandon(int id) {
        try { pm.getPackageInstaller().abandonSession(id); } catch (RuntimeException ignored) {}
    }

    private void commit(int id) {
        transfer = null;
        sessionId = id;
        publish("installing");
        try (PackageInstaller.Session session = pm.getPackageInstaller().openSession(id)) {
            // Android fills in the session status and confirmation intent. The target is private.
            Intent target = new Intent(app, Result.class);
            PendingIntent callback = PendingIntent.getBroadcast(app, id, target,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
            session.commit(callback.getIntentSender());
        } catch (Exception e) {
            abandon(id);
            sessionId = -1;
            publish("installFailed");
        }
    }

    public static final class Result extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent event) {
            get(context).result(event);
        }
    }

    private void result(Intent event) {
        if (sessionId < 0 || event.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != sessionId) return;
        int status = event.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            confirmation = event.getParcelableExtra(Intent.EXTRA_INTENT);
            prompt();
            return;
        }
        confirmation = null;
        sessionId = -1;
        if (status == PackageInstaller.STATUS_SUCCESS) { release = null; notes = ""; publish("current"); }
        else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) publish("available");
        else if (status == PackageInstaller.STATUS_FAILURE_STORAGE) publish("storage");
        else if (status == PackageInstaller.STATUS_FAILURE_BLOCKED) publish("denied");
        else publish("installFailed");
    }

    private void prompt() {
        if (host == null) return; // Resume only when the reader is visible.
        Intent intent = confirmation;
        confirmation = null;
        try {
            if (intent == null) throw new IllegalStateException();
            host.startActivity(intent);
        } catch (RuntimeException e) {
            abandon(sessionId);
            sessionId = -1;
            publish("installFailed");
        }
    }
}
