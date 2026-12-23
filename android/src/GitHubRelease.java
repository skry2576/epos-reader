package ru.epos.reader;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;

/** One stable release. No URL is supplied by the book, WebView or user. */
final class GitHubRelease {
    private static final String REPO = "skry2576/epos-reader";
    private static final String API = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final String DOWNLOAD = "https://github.com/" + REPO + "/releases/download/";
    private static final String PART = "(?:0|[1-9][0-9]{0,8})";
    private static final String VERSION = PART + "\\." + PART + "\\." + PART;
    private static final long MAX_SIZE = 256L * 1024 * 1024;
    private static final int MAX_NOTES = 12000;

    final String version, digest, notes;
    final long size;

    static final class Invalid extends IOException {}
    interface Progress { void report(int percent) throws IOException; }

    private GitHubRelease(String version, long size, String digest, String body) throws Invalid {
        if (!version.matches(VERSION) || size <= 0 || size > MAX_SIZE ||
                !digest.matches("sha256:[a-f0-9]{64}")) throw new Invalid();
        this.version = version;
        this.size = size;
        this.digest = digest;
        int end = Math.min(MAX_NOTES, body.length());
        if (end > 0 && Character.isHighSurrogate(body.charAt(end - 1))) end--;
        notes = body.substring(0, end).replaceAll("[\\p{Cntrl}&&[^\\n\\r\\t]]", "").trim()
            + (end < body.length() ? "…" : "");
    }

    boolean newerThan(String current) {
        return isUpgrade(version, current);
    }

    static boolean isUpgrade(String version, String current) {
        if (version == null || !version.matches(VERSION) || current == null || !current.matches(VERSION)) return false;
        String[] a = version.split("\\."), b = current.split("\\.");
        for (int i = 0; i < a.length; i++) {
            int order = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (order != 0) return order > 0;
        }
        return false;
    }

    private String url() {
        return DOWNLOAD + "v" + version + "/Epos-" + version + ".apk";
    }

    static GitHubRelease parse(String json) throws Invalid {
        try {
            JSONObject data = new JSONObject(json);
            if (data.getBoolean("draft") || data.getBoolean("prerelease")) throw new Invalid();
            String tag = data.getString("tag_name");
            if (!tag.matches("v" + VERSION)) throw new Invalid();
            String version = tag.substring(1);
            JSONArray files = data.getJSONArray("assets");
            for (int i = 0; i < files.length(); i++) {
                JSONObject file = files.getJSONObject(i);
                if (!("Epos-" + version + ".apk").equals(file.optString("name"))) continue;
                Object body = data.opt("body");
                GitHubRelease release = new GitHubRelease(version, file.getLong("size"), file.getString("digest"),
                    body instanceof String ? (String)body : "");
                if (!"uploaded".equals(file.getString("state")) ||
                    !release.url().equals(file.getString("browser_download_url"))) throw new Invalid();
                return release;
            }
        } catch (org.json.JSONException e) { throw new Invalid(); }
        throw new Invalid();
    }

    // Keep the description with its exact release. Version 1.8.0 stored only the first three fields.
    String cache() { return version + " " + size + " " + digest + " " + notes; }

    static GitHubRelease restore(String record) throws Invalid {
        String[] parts = record.split(" ", 4);
        if (parts.length < 3) throw new Invalid();
        try { return new GitHubRelease(parts[0], Long.parseLong(parts[1]), parts[2], parts.length == 4 ? parts[3] : ""); }
        catch (NumberFormatException e) { throw new Invalid(); }
    }

    private static HttpURLConnection connect(String address, boolean metadata) throws IOException {
        HttpURLConnection c = (HttpURLConnection)new URL(address).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(10000);
        c.setReadTimeout(metadata ? 12000 : 30000);
        c.setRequestProperty("User-Agent", "Epos-Android-Updater");
        c.setRequestProperty("Accept", metadata ? "application/vnd.github+json" : "application/octet-stream");
        c.setRequestProperty("Accept-Encoding", "identity");
        return c;
    }

    static GitHubRelease latest() throws IOException {
        HttpURLConnection c = connect(API, true);
        try {
            if (c.getResponseCode() != 200) throw new IOException();
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream data = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) != -1;) {
                    if (data.size() + n > 512 * 1024) throw new Invalid();
                    data.write(buf, 0, n);
                }
                return parse(new String(data.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally { c.disconnect(); }
    }

    static boolean allowedRedirect(String address) {
        if (address == null) return false;
        try {
            URI u = new URI(address);
            return "https".equals(u.getScheme()) && u.getRawFragment() == null &&
                ("release-assets.githubusercontent.com".equals(u.getRawAuthority()) ||
                 "objects.githubusercontent.com".equals(u.getRawAuthority()));
        } catch (URISyntaxException e) { return false; }
    }

    void download(File apk, Progress progress) throws Exception {
        String address = url();
        for (int redirect = 0; redirect <= 3; redirect++) {
            progress.report(0);
            HttpURLConnection c = connect(address, false);
            try {
                int status = c.getResponseCode();
                if (status == 302 || status == 301 || status == 307 || status == 308 || status == 303) {
                    address = c.getHeaderField("Location");
                    if (!allowedRedirect(address)) throw new Invalid();
                    continue;
                }
                if (status != 200) throw new IOException();
                long length = c.getContentLengthLong();
                if (length >= 0 && length != size) throw new Invalid();
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                    copyVerified(in, out, progress);
                }
                return;
            } finally { c.disconnect(); }
        }
        throw new Invalid();
    }

    void copyVerified(InputStream in, OutputStream out, Progress progress) throws Exception {
        byte[] buf = new byte[65536];
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        long total = 0;
        for (int n; (n = in.read(buf)) != -1;) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            total += n;
            if (total > size) throw new Invalid();
            hash.update(buf, 0, n);
            out.write(buf, 0, n);
            progress.report((int)(100 * total / size));
        }
        if (total != size) throw new Invalid();
        StringBuilder value = new StringBuilder("sha256:");
        for (byte b : hash.digest()) value.append(Integer.toHexString((b & 255) | 256).substring(1));
        if (!digest.equals(value.toString())) throw new Invalid();
    }
}
