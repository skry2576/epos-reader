package ru.epos.reader;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.CancellationSignal;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.regex.Pattern;

/** Only user-selected documents. No persistent grant or file system paths. */
final class LibraryFiles {
    private static final int LIMIT = 5000;
    private static final Pattern BOOK = Pattern.compile(
        "(?i).+\\.(epub|fb2|mobi|azw3?|prc|txt|text|html?|xhtml|md|markdown|rtf|docx|odt|pdf|djvu?|cbz|zip)");
    private static final Pattern SIDECAR = Pattern.compile(
        "(?i)metadata\\.[a-z0-9]+\\.lua|app-(progress|bookmarks|recent)\\.json|my clippings\\.txt|.+\\.(mrexpt|bmk\\.txt|(?:epub|pdf|txt|mobi|fb2|azw3)\\.po)");

    static Uri[] picked(Intent selection) {
        if (selection == null) return null;
        LinkedHashSet<Uri> uris = new LinkedHashSet<>();
        ClipData clip = selection.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount() && uris.size() < LIMIT; i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null && "content".equals(uri.getScheme())) uris.add(uri);
            }
        }
        Uri single = selection.getData();
        if (single != null && "content".equals(single.getScheme())) uris.add(single);
        return uris.isEmpty() ? null : uris.toArray(new Uri[0]);
    }

    static Uri[] shared(Intent intent) {
        LinkedHashSet<Uri> files = new LinkedHashSet<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            java.util.ArrayList<Uri> streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (streams != null) for (Uri uri : streams)
                if (uri != null && "content".equals(uri.getScheme())) files.add(uri);
        } else {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null && "content".equals(uri.getScheme())) files.add(uri);
        }
        if (files.isEmpty() && intent.getClipData() != null) {
            ClipData clip = intent.getClipData();
            for (int i=0; i<clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null && "content".equals(uri.getScheme())) files.add(uri);
            }
        }
        if (files.size()>LIMIT) throw new IllegalArgumentException("Too many books");
        return files.isEmpty() ? null : files.toArray(new Uri[0]);
    }

    static Uri[] tree(ContentResolver resolver, Uri root, CancellationSignal task,
                      java.util.List<String> displayNames) throws IOException {
        String[] cols = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE};
        ArrayDeque<String> dirs = new ArrayDeque<>();
        HashSet<String> seen = new HashSet<>();
        LinkedHashSet<Uri> found = new LinkedHashSet<>();
        dirs.add(DocumentsContract.getTreeDocumentId(root));
        while (!dirs.isEmpty()) {
            task.throwIfCanceled();
            String dir = dirs.removeFirst();
            if (!seen.add(dir)) continue;
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(root, dir);
            try (Cursor c = resolver.query(children, cols, null, null, null, task)) {
                if (c == null) throw new IOException("Не удалось открыть папку.");
                while (c.moveToNext()) {
                    task.throwIfCanceled();
                    String id = c.getString(0), name = c.getString(1);
                    if (name == null || id == null || name.startsWith(".") || name.startsWith("~$")) continue;
                    if (Document.MIME_TYPE_DIR.equals(c.getString(2))) {
                        if (!"__MACOSX".equals(name)) dirs.add(id);
                    } else if (BOOK.matcher(name).matches() || SIDECAR.matcher(name).matches()) {
                        if (found.add(DocumentsContract.buildDocumentUriUsingTree(root, id)))
                            displayNames.add(name);
                    }
                    if (found.size() > LIMIT || seen.size() + dirs.size() > LIMIT)
                        throw new IOException("В папке больше 5000 файлов или папок. Выберите одну из вложенных папок.");
                }
            }
        }
        return found.toArray(new Uri[0]);
    }
}
