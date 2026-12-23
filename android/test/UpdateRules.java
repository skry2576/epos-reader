package ru.epos.reader.tests;

import android.content.Context;
import java.io.*;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;

/** Exercise the installed reader's parser and verifier without network access or installation. */
final class UpdateRules {
    private static final String DIGEST = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private static final String JSON = "{\"tag_name\":\"v1.10.0\",\"draft\":false,\"prerelease\":false,"
        + "\"assets\":[{\"name\":\"Epos-1.10.0.apk\",\"size\":3,\"state\":\"uploaded\","
        + "\"digest\":\"sha256:" + DIGEST + "\",\"browser_download_url\":"
        + "\"https://github.com/skry2576/epos-reader/releases/download/v1.10.0/Epos-1.10.0.apk\"}]}";

    private static Method method(Class<?> c, String name, Class<?>... params) throws Exception {
        Method m = c.getDeclaredMethod(name, params);
        m.setAccessible(true);
        return m;
    }

    private static void reject(Method m, Object receiver, Object... args) throws Exception {
        try { m.invoke(receiver, args); }
        catch (InvocationTargetException e) {
            if (e.getCause() instanceof IOException) return;
            throw e;
        }
        throw new AssertionError("Unexpectedly accepted " + m.getName());
    }

    static void run(Context target) throws Exception {
        ClassLoader loader = target.getClassLoader();
        Class<?> release = loader.loadClass("ru.epos.reader.GitHubRelease");
        Method parse = method(release, "parse", String.class);
        Method newer = method(release, "newerThan", String.class);
        Method redirect = method(release, "allowedRedirect", String.class);
        Object candidate = parse.invoke(null, JSON);
        Method cache = method(release, "cache");
        Method restore = method(release, "restore", String.class);
        Field notes = release.getDeclaredField("notes");
        notes.setAccessible(true);
        String body = "## Что нового\n\n- Список изменений\n- Удобная полка";
        String withNotes = new org.json.JSONObject(JSON).put("body", body).toString();
        Object item = parse.invoke(null, withNotes);
        Object restored = restore.invoke(null, cache.invoke(item));
        if (!body.equals(notes.get(item)) || !body.equals(notes.get(restored)))
            throw new AssertionError("Description cache");
        Object legacy = restore.invoke(null, "1.10.0 3 sha256:" + DIGEST);
        if (!"".equals(notes.get(candidate)) || !"".equals(notes.get(legacy)))
            throw new AssertionError("Legacy release");
        for (Object bad : new Object[]{org.json.JSONObject.NULL, false, 42}) {
            Object noText = parse.invoke(null, new org.json.JSONObject(JSON).put("body", bad).toString());
            if (!"".equals(notes.get(noText))) throw new AssertionError("Non-text notes");
        }
        String longText = new String(new char[11999]).replace('\0','а') + "📖 много страниц";
        Object bounded = parse.invoke(null, new org.json.JSONObject(JSON).put("body",longText).toString());
        String clipped = (String)notes.get(bounded);
        if (clipped.length()!=12000 || !clipped.endsWith("а…") ||
                !clipped.equals(notes.get(restore.invoke(null, cache.invoke(bounded)))))
            throw new AssertionError("Truncated notes");
        for (String v : new String[]{"1.9.9","1.0.42","0.22.1"})
            if (!((boolean)newer.invoke(candidate, v))) throw new AssertionError("Upgrade " + v);
        for (String v : new String[]{"1.10.0","1.10.1","2.0.0","1.0-beta"})
            if ((boolean)newer.invoke(candidate, v)) throw new AssertionError("Downgrade " + v);
        for (String invalid : new String[]{JSON.replace("false","true"),JSON.replace("v1.10.0","v1.10.0-rc"),
            JSON.replace("uploaded","new"),JSON.replace("apk","aab"),JSON.replace("skry2576","another-owner"),
            JSON.replace("github.com","github.com.example.org"),JSON.replace(DIGEST,""),
            JSON.replace(":3,",":-1,"),JSON.replace(":3,",":300000000,")})
            reject(parse, null, invalid);
        String host = "https://release-assets.githubusercontent.com";
        if (!((boolean)redirect.invoke(null,host + "/github-production-release-asset/a?token=fixture")))
            throw new AssertionError("GitHub asset");
        for (String bad : new String[]{host+".example.org/file",host+"@example.org/file",host+":9000/file",
                host.replace("https:","http:"), "file:///tmp/app.apk", "content://example.org"})
            if ((boolean)redirect.invoke(null,bad)) throw new AssertionError("Unexpected redirect");
        Class<?> listener = loader.loadClass("ru.epos.reader.GitHubRelease$Progress");
        Object progress = Proxy.newProxyInstance(loader, new Class<?>[]{listener},(p,m,a)->null);
        Method copy = method(release, "copyVerified",InputStream.class,OutputStream.class,listener);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        copy.invoke(candidate,new ByteArrayInputStream("abc".getBytes(StandardCharsets.US_ASCII)),out,progress);
        if (!"abc".equals(out.toString("US-ASCII"))) throw new AssertionError("Unexpected bytes");
        for (String data : new String[]{"ab","abc!","abd",""})
            reject(copy,candidate,new ByteArrayInputStream(data.getBytes(StandardCharsets.US_ASCII)),new ByteArrayOutputStream(),progress);
    }
}
