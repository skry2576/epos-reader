package ru.epos.reader.tests;

import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract.Document;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.zip.*;

/** Disposable, generated samples only. Never included in the release APK. */
public final class TransferProvider extends ContentProvider {
    private final Map<String, File> documents = new HashMap<>();
    private final String[] standard = {Document.COLUMN_DISPLAY_NAME, Document.COLUMN_SIZE,
        Document.COLUMN_DOCUMENT_ID, Document.COLUMN_MIME_TYPE};
    private File file(String id, String name) {
        File path = new File(getContext().getCacheDir(), name);
        documents.put(id,path);
        return path;
    }
    private void sample(String id,String name,String body) throws IOException {
        Files.write(file(id,name).toPath(), body.getBytes(StandardCharsets.UTF_8));
    }
    static String sentences(String text) {
        StringBuilder body=new StringBuilder();
        for(int i=0;i<100;i++) body.append(i).append(". ").append(text).append("\n\n");
        return body.toString();
    }
    @Override public boolean onCreate(){
        try{
            sample("sea","Море.txt",sentences("Корабли покидали берег. Позади была долина, где родилась маленькая река.")+
                "\nГлава 2\nВетер нёс запах сосен, и над лесом поднималась луна.\n\n"+sentences("В этот ясный день вся долина была видна с вершины."));
            sample("hill","Холм.txt",sentences("Над зелёными холмами появилось солнце."));
            sample("side","cover.jpg","Ignore this file");
            sample("live","Читал.html","<title>Прочитанные книги</title><table><tr><td><a href='https://www.livelib.ru/book/571'>Лес</a></td>"+
                    "<td><a href='/author/30'>Алла Миронова</a></td></tr></table>");
            sample("notes","notes.html","<h1>Лес</h1><div class='book-author'>Алла Миронова</div>"+
                "<div class='bookmark'><p class='bm-text'>Здесь росли ели</p><b class='bm-note'>Лес у реки</b></div>");
            sample("forest","Лес.txt",sentences("Здесь росли ели, а чуть дальше начинался луг."));
            sample("invalid","ошибка.json","{broken");
            sample("csv","goodreads.csv","Title,Author,Exclusive Shelf\nСвет,Анна,read\nДороги,Сергей,to-read\n");
            sample("tsv","книги.tsv","Название\tАвтор\tПрогресс\nПарк\tЛена\t47%\n");
            try(ZipOutputStream z=new ZipOutputStream(new FileOutputStream(file("backup","ReadEra.bak")))){
                z.putNextEntry(new ZipEntry("docs_1.json"));
                z.write(("[{\"data\":{\"doc_title\":\"Море\",\"doc_authors\":\"Олеся Петрова\",\"doc_format\":\"TXT\","+
                    "\"doc_position\":\"{\\\"ratio\\\":0.36}\"},\"citations\":[{\"note_body\":\"Ветер нёс запах сосен\",\"note_index\":0.1,"+
                    "\"note_extra\":\"Важное место\"}]}]").getBytes(StandardCharsets.UTF_8));
                z.closeEntry();
            }
            File database=file("moon","mrbooks.db");
            try(SQLiteDatabase db=SQLiteDatabase.openOrCreateDatabase(database,null)){
                db.execSQL("CREATE TABLE IF NOT EXISTS books(_id INTEGER,book TEXT,author TEXT,filename TEXT)");
                db.execSQL("CREATE TABLE IF NOT EXISTS notes(book TEXT, original TEXT,filename TEXT)");
                db.execSQL("DELETE FROM books");db.execSQL("DELETE FROM notes");
                db.execSQL("INSERT INTO books VALUES (1,'Роса','Елена','/storage/Роса.epub')");
                db.execSQL("INSERT INTO notes VALUES ('Роса','Утренняя прохлада','/storage/Роса.epub')");
            }
            try(ZipOutputStream z=new ZipOutputStream(new FileOutputStream(file("pro","library.mrpro")))){
                z.putNextEntry(new ZipEntry("com.flyersoft.moonreaderp/_names.list"));
                z.write("/data/data/com.flyersoft.moonreaderp/databases/mrbooks.db\n".getBytes(StandardCharsets.UTF_8));
                z.closeEntry();
                z.putNextEntry(new ZipEntry("com.flyersoft.moonreaderp/1.tag"));
                Files.copy(database.toPath(),z);
                z.closeEntry();
            }
            sample("pos","Роса.epub.po","172365337*800@3#24:53.4");
            return true;
        }catch(Exception e){ throw new IllegalStateException(e); }
    }
    @Override public String getType(Uri uri){
        String id=uri.getLastPathSegment();
        return "root".equals(id)||"novels".equals(id)?Document.MIME_TYPE_DIR:"text/plain";
    }
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String sort){
        String[] cols=projection==null?standard:projection;
        MatrixCursor c=new MatrixCursor(cols);
        String[] ids;
        if(uri.getPath().endsWith("/root/children"))ids=new String[]{"sea","side","novels"};
        else if(uri.getPath().endsWith("/novels/children"))ids=new String[]{"hill"};
        else ids=new String[]{uri.getLastPathSegment()};
        for(String id:ids){
            File f=documents.get(id);
            MatrixCursor.RowBuilder row=c.newRow();
            for(String col:cols){
                if(Document.COLUMN_DOCUMENT_ID.equals(col))row.add(id);
                else if(Document.COLUMN_DISPLAY_NAME.equals(col))row.add(f==null?id:f.getName());
                else if(Document.COLUMN_MIME_TYPE.equals(col))row.add(f==null?Document.MIME_TYPE_DIR:"text/plain");
                else if(Document.COLUMN_SIZE.equals(col))row.add(f==null?0:f.length());
                else row.add(null);
            }
        }
        return c;
    }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException{
        File f=documents.get(uri.getLastPathSegment());
        if(f==null||!"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(f,ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Uri insert(Uri uri,ContentValues values){return null;}
    @Override public int update(Uri uri,ContentValues vals,String selection,String[] args){return 0;}
    @Override public int delete(Uri uri,String selection,String[] args){return 0;}
}
