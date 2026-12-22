package ru.epos.reader;

import android.content.Context;
import android.os.SystemClock;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

/** One embedded runtime for the process. Activity recreation must not restart Node. */
final class RuntimeHost {
    private static CompletableFuture<RuntimeHost> startup;
    private static native int startNode(String script, String handoff, String home, String cache);
    final String origin, token;

    private RuntimeHost(JSONObject ready) throws Exception {
        if (ready.has("error")) throw new IOException(ready.optString("reason"));
        int port = ready.getInt("port");
        token = ready.getString("token");
        if (port < 1024 || port > 65535 || !token.matches("[a-f0-9]{64}"))
            throw new IOException("Invalid local endpoint");
        origin = "http://127.0.0.1:" + port;
    }

    static synchronized CompletableFuture<RuntimeHost> launch(Context context) {
        if (startup == null) {
            startup = new CompletableFuture<>();
            Context app = context.getApplicationContext();
            new Thread(() -> init(app), "epos-startup").start();
        }
        return startup;
    }

    private static void init(Context app) {
        try {
            File root = new File(app.getFilesDir(), "reader");
            String stamp = Long.toString(app.getPackageManager()
                .getPackageInfo(app.getPackageName(), 0).lastUpdateTime);
            File marker = new File(root, ".installed");
            if (!marker.isFile() || !stamp.equals(read(marker))) {
                unpack(app, root);
                Files.write(marker.toPath(), stamp.getBytes(StandardCharsets.UTF_8));
            }
            File script = new File(root, "server/android.mjs");
            File ready = new File(app.getCacheDir(), UUID.randomUUID() + ".json");
            System.loadLibrary("c++_shared");
            System.loadLibrary("node");
            System.loadLibrary("epos");
            new Thread(null, () -> {
                try {
                    int rc = startNode(script.getAbsolutePath(), ready.getAbsolutePath(),
                        app.getFilesDir().getAbsolutePath(), app.getCacheDir().getAbsolutePath());
                    startup.completeExceptionally(new IOException("Node exited " + rc));
                } catch (Throwable error) {
                    startup.completeExceptionally(error);
                }
            }, "epos-node", 8L * 1024 * 1024).start();
            long until = SystemClock.elapsedRealtime() + 35000;
            while (!ready.isFile() && !startup.isDone()) {
                if (SystemClock.elapsedRealtime() > until) throw new IOException("Startup timeout");
                SystemClock.sleep(30);
            }
            if (ready.isFile()) {
                try { startup.complete(new RuntimeHost(new JSONObject(read(ready)))); }
                finally { Files.deleteIfExists(ready.toPath()); }
            }
        } catch (Throwable error) {
            startup.completeExceptionally(error);
        }
    }

    private static String read(File file) throws IOException {
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    private static void unpack(Context app, File root) throws IOException {
        String prefix = root.getCanonicalPath() + File.separator;
        byte[] buffer = new byte[64 * 1024];
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(
                app.getAssets().open("runtime.zip")))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (entry.isDirectory()) continue;
                File file = new File(root, entry.getName());
                if (!file.getCanonicalPath().startsWith(prefix) || entry.getName().startsWith("var/"))
                    throw new IOException("Unexpected runtime entry");
                Files.createDirectories(file.getParentFile().toPath());
                try (OutputStream out = new BufferedOutputStream(new FileOutputStream(file))) {
                    int n;
                    while ((n = zip.read(buffer)) != -1) out.write(buffer, 0, n);
                }
                zip.closeEntry();
            }
        }
    }
}
