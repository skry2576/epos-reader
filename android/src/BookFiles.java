package ru.epos.reader;

import android.content.*;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import java.io.*;
import java.util.Locale;
import java.util.regex.Pattern;

/** A single bounded write. The page cannot request paths, read files or overwrite a chosen URI. */
final class BookFiles {
    private final MainActivity activity;
    private final ContentResolver resolver;
    private static final Pattern EXT = Pattern.compile(
        "epub|fb2|mobi|azw3?|prc|pdf|djvu?|cbz|docx|odt|rtf|txt|text");
    private static final long LIMIT = 128L * 1024 * 1024;
    private OutputStream output;
    private Uri pending;
    private File temporary;
    private String name, mime;
    private long written, expected;
    private String folderNames;

    // WebView reports the name of the tree instead of the document for
    // content://.../tree/.../document/... on several Android versions.
    synchronized void setFolderNames(java.util.List<String> names) {
        folderNames = new org.json.JSONArray(names).toString();
    }
    @JavascriptInterface public synchronized String takeFolderNames() {
        String value = folderNames;
        folderNames = null;
        return value;
    }

    BookFiles(MainActivity activity) {
        this.activity = activity;
        resolver = activity.getContentResolver();
    }

    @JavascriptInterface public synchronized boolean begin(String title, int size) {
        if (output != null || size < 1 || size > LIMIT || title == null || title.length() > 112)
            return false;
        String ext = title.substring(title.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        if (title.lastIndexOf('.') < 1 || !EXT.matcher(ext).matches()) return false;
        name = title.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}\\p{Cf}]", " ").replaceFirst("^\\.+", "").trim();
        if (name.isEmpty() || !name.endsWith("." + ext)) return false;
        mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime == null) mime = "application/octet-stream";
        written = 0;
        expected = size;
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Эпос");
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                pending = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (pending == null) throw new IOException();
                output = resolver.openOutputStream(pending, "w");
            } else {
                temporary = File.createTempFile("export-", ".tmp", activity.getCacheDir());
                output = new FileOutputStream(temporary);
            }
            if (output == null) throw new IOException();
            return true;
        } catch (Exception e) { cancel(); return false; }
    }

    @JavascriptInterface public synchronized boolean append(String chunk) {
        if (output == null || chunk == null || chunk.length() > 131072) return false;
        try {
            byte[] bytes = Base64.decode(chunk, Base64.NO_WRAP);
            if (written + bytes.length > expected) throw new IOException();
            output.write(bytes);
            written += bytes.length;
            return true;
        } catch (Exception e) { cancel(); return false; }
    }

    @JavascriptInterface public synchronized boolean finish() {
        if (output == null || written != expected) { cancel(); return false; }
        try {
            output.close();
            output = null;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                if (resolver.update(pending, values, null, null) != 1) throw new IOException();
                pending = null;
            } else {
                final File draft = temporary;
                final String title = name, type = mime;
                activity.runOnUiThread(() -> activity.exportDocument(draft, title, type));
                temporary = null;
            }
            return true;
        } catch (Exception e) { cancel(); return false; }
    }

    @JavascriptInterface public synchronized void cancel() {
        try { if (output != null) output.close(); } catch (IOException ignored) {}
        if (pending != null) {
            try { resolver.delete(pending, null, null); } catch (RuntimeException ignored) {}
        }
        if (temporary != null) temporary.delete();
        output = null;
        pending = null;
        temporary = null;
    }

    @JavascriptInterface public int incomingCount() { return activity.incomingCount(); }
    @JavascriptInterface public String takeText() { return activity.takeText(); }

    @JavascriptInterface public void bars(boolean dark) {
        activity.runOnUiThread(() -> activity.setBarTheme(dark));
    }
}
