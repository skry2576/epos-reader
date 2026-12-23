package ru.epos.reader;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.util.Log;
import android.provider.DocumentsContract;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.file.Files;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final int OPEN = 10, EXPORT = 11, FOLDER = 12;
    private static final int PAPER = 0xfffdfcf8;
    private FrameLayout root;
    private TextView splash;
    WebView page;
    private BookFiles files;
    private AppUpdates updates;
    private ValueCallback<Uri[]> chooser;
    private CancellationSignal scan;
    private File draft;
    private String origin;
    private Uri[] sharedFiles;
    private String sharedText;
    private boolean debug;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        updates = AppUpdates.get(this);
        if (state == null) receiveShare(getIntent());
        debug = (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        root = new FrameLayout(this);
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets b = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(b.left, b.top, b.right, b.bottom);
                return WindowInsets.CONSUMED;
            });
            root.requestApplyInsets();
        }
        setBarTheme(false);
        splash = new TextView(this);
        splash.setText("Эпос");
        splash.setTextSize(28);
        splash.setTextColor(0xffb34d2a);
        splash.setTypeface(android.graphics.Typeface.SERIF);
        splash.setBackgroundColor(PAPER);
        splash.setGravity(Gravity.CENTER);
        splash.setPadding(44,0,44,0);
        root.addView(splash);
        RuntimeHost.launch(this).whenComplete((host, error) -> runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (error != null) {
                Log.e("Epos", "Runtime initialization failed", error);
                showError("Не удалось запустить Эпос. Закройте приложение и откройте снова.");
                return;
            }
            origin = host.origin;
            try { openReader(host); }
            catch (RuntimeException problem) {
                Log.e("Epos", "WebView initialization failed", problem);
                showError("Обновите Android System WebView и снова откройте Эпос.");
            }
        }));
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (receiveShare(intent) && page != null)
            page.evaluateJavascript("window.dispatchEvent(new Event('epos-share'))", null);
    }

    private synchronized boolean receiveShare(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return false;
        try {
            Uri[] files = LibraryFiles.shared(intent);
            CharSequence text = files == null ? intent.getCharSequenceExtra(Intent.EXTRA_TEXT) : null;
            if (files == null && (text == null || text.length() == 0)) return false;
            if (text != null && text.length() > 150000) {
                message("Список слишком длинный. Поделитесь им как файлом.");
                return false;
            }
            sharedFiles = files;
            sharedText = text == null ? null : text.toString();
            // The launcher must not re-import a stale intent on the next start.
            setIntent(new Intent(Intent.ACTION_MAIN).setClass(this, MainActivity.class));
            return true;
        } catch (RuntimeException e) {
            message("Не удалось получить файлы. Выберите их из библиотеки.");
            return false;
        }
    }
    synchronized int incomingCount() {
        return sharedFiles != null ? sharedFiles.length : sharedText != null ? -1 : 0;
    }
    synchronized String takeText() {
        String text = sharedText;
        sharedText = null;
        return text;
    }
    private synchronized Uri[] takeFiles() {
        Uri[] batch = sharedFiles;
        sharedFiles = null;
        return batch;
    }

    private void showError(String text) {
        splash.setText(text);
        splash.setTextSize(18);
        splash.setVisibility(View.VISIBLE);
        splash.bringToFront();
    }

    void setBarTheme(boolean dark) {
        int color = dark ? 0xff191a19 : PAPER;
        root.setBackgroundColor(color);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            int flags = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS |
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
            if (c != null) c.setSystemBarsAppearance(dark ? 0 : flags, flags);
        } else {
            getWindow().setStatusBarColor(color);
            getWindow().setNavigationBarColor(color);
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0 :
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }

    private boolean local(Uri url) {
        return "http".equals(url.getScheme()) && origin.equals("http://" + url.getEncodedAuthority());
    }

    private void openReader(RuntimeHost host) {
        WebView.setWebContentsDebuggingEnabled(false);
        page = new WebView(this);
        page.setBackgroundColor(PAPER);
        root.addView(page, 0);
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setTextZoom(100);
        files = new BookFiles(this);
        page.addJavascriptInterface(files, "EposAndroid");
        page.addJavascriptInterface(updates, "EposUpdates");
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri url = req.getUrl();
                if (local(url)) return false;
                if (req.isForMainFrame() && "https".equals(url.getScheme()) && req.hasGesture()) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
                    catch (ActivityNotFoundException e) { message("Не найден браузер"); }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                if (req.isForMainFrame() && !local(req.getUrl())) {
                    return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden",
                        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
                }
                return null;
            }
            @Override public void onPageCommitVisible(WebView view, String url) {
                if (local(Uri.parse(url))) splash.setVisibility(View.GONE);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError e) {
                if (req.isForMainFrame()) showError("Не удалось открыть библиотеку. Запустите Эпос заново.");
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                root.removeView(view);
                page = null;
                view.destroy();
                recreate();
                return true;
            }
        });
        page.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                if (debug) Log.d("EposWeb", m.sourceId() + " " + m.lineNumber() + " " + m.message());
                return true;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result,
                    FileChooserParams params) {
                if (scan != null) { scan.cancel(); scan = null; }
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = result;
                boolean tree = false;
                for (String type : params.getAcceptTypes()) {
                    if ("application/x-epos-folder".equalsIgnoreCase(type)) tree = true;
                    if ("application/x-epos-share".equalsIgnoreCase(type)) {
                        chooser = null;
                        Uri[] incoming = takeFiles();
                        view.post(() -> result.onReceiveValue(incoming));
                        return true;
                    }
                }
                try {
                    if (tree) {
                        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), FOLDER);
                    } else {
                        boolean multiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple), OPEN);
                    }
                } catch (ActivityNotFoundException e) {
                    chooser = null;
                    result.onReceiveValue(null);
                    message("Не найден системный выбор файлов");
                }
                return true;
            }
        });
        CookieManager manager = CookieManager.getInstance();
        manager.setAcceptCookie(true);
        manager.setAcceptThirdPartyCookies(page, false);
        manager.setCookie(origin + "/", "epos_mobile=" + host.token + "; Path=/; HttpOnly; SameSite=Strict", ok -> {
            if (page == null || isDestroyed()) return;
            if (ok) page.loadUrl(origin + "/");
            else showError("Не удалось открыть локальную библиотеку.");
        });
    }

    private void message(String text) { Toast.makeText(this, text, Toast.LENGTH_SHORT).show(); }

    // Android 8 and 9 use the system destination picker instead of storage permissions.
    void exportDocument(File file, String title, String mime) {
        if (isDestroyed() || draft != null) { file.delete(); return; }
        draft = file;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, title), EXPORT);
        } catch (ActivityNotFoundException e) {
            draft.delete();
            draft = null;
            message("Не удалось выбрать папку");
        }
    }

    @Override protected void onActivityResult(int request, int code, Intent data) {
        super.onActivityResult(request, code, data);
        if (request == AppUpdates.PERMISSION) { updates.permissionReturned(); return; }
        Uri uri = code == RESULT_OK && data != null ? data.getData() : null;
        if (request == OPEN && chooser != null) {
            ValueCallback<Uri[]> output = chooser;
            chooser = null;
            output.onReceiveValue(code == RESULT_OK ? LibraryFiles.picked(data) : null);
        }
        if (request == FOLDER && chooser != null) {
            ValueCallback<Uri[]> output = chooser;
            if (uri == null || !"content".equals(uri.getScheme()) || !DocumentsContract.isTreeUri(uri)) {
                chooser = null;
                output.onReceiveValue(null);
                return;
            }
            CancellationSignal task = scan = new CancellationSignal();
            message("Проверяю выбранную папку…");
            new Thread(() -> {
                Uri[] files = null;
                java.util.List<String> names = new java.util.ArrayList<>();
                String alert = null;
                try {
                    files = LibraryFiles.tree(getContentResolver(), uri, task, names);
                    if (files.length == 0) alert = "В папке нет книг. Попробуйте выбрать файлы.";
                } catch (IOException e) {
                    alert = e.getMessage();
                } catch (RuntimeException e) {
                    alert = "Нет доступа к этой папке. Выберите файлы отдельно.";
                }
                final Uri[] found = files;
                final String notice = alert;
                runOnUiThread(() -> {
                    if (isDestroyed() || task.isCanceled() || output != chooser) return;
                    chooser = null;
                    scan = null;
                    if (notice != null) message(notice);
                    if (found != null && found.length > 0) MainActivity.this.files.setFolderNames(names);
                    output.onReceiveValue(found == null || found.length == 0 ? null : found);
                });
            }, "epos-folder").start();
        }
        if (request == EXPORT && draft != null) {
            final File source = draft;
            draft = null;
            if (uri == null || !"content".equals(uri.getScheme())) { source.delete(); return; }
            new Thread(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(uri,"w")) {
                    if (out == null) throw new IOException();
                    Files.copy(source.toPath(), out);
                    runOnUiThread(() -> message("Файл сохранён"));
                } catch (Exception e) {
                    runOnUiThread(() -> message("Не удалось сохранить копию"));
                } finally { source.delete(); }
            }, "epos-export").start();
        }
    }

    @Override public void onBackPressed() {
        if (page == null) { super.onBackPressed(); return; }
        // WebView.goBack() may skip entries created while a book was loading.
        // Use the reader's own history, just like its on-screen back button.
        boolean previous = page.copyBackForwardList().getCurrentIndex() > 0;
        page.evaluateJavascript("(() => { const s=history.state; if(s && (s.sheet || s.reader || " +
            previous + " || s.tab!=='home')){ history.back(); return true } return false })()", result -> {
                if (!"true".equals(result) && !isDestroyed()) MainActivity.super.onBackPressed();
            });
    }

    @Override protected void onPause() {
        updates.pause(this);
        if (page != null) page.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        updates.resume(this);
        if (page != null) page.onResume();
    }
    @Override protected void onDestroy() {
        if (scan != null) scan.cancel();
        if (chooser != null) chooser.onReceiveValue(null);
        if (draft != null) draft.delete();
        if (page != null) {
            root.removeView(page);
            page.removeJavascriptInterface("EposAndroid");
            page.removeJavascriptInterface("EposUpdates");
            page.destroy();
            page = null;
        }
        if (files != null) files.cancel();
        super.onDestroy();
    }
}
