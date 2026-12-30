package in.aitiger.app;

import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;

import androidx.core.content.FileProvider;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.file.StandardCopyOption;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Files that leave the site: contacts to save in the phone, exports, PDFs, and pictures made on a page. */
class Files {
    private static final Pattern UTF8_NAME = Pattern.compile("filename\\*=UTF-8''([^;]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern NAME = Pattern.compile("filename=\"?([^\";]+)", Pattern.CASE_INSENSITIVE);

    private final MainActivity app;
    private final File dir;
    private final ExecutorService work = Executors.newSingleThreadExecutor();

    Files(MainActivity app) {
        this.app = app;
        dir = new File(app.getCacheDir(), "files");
        work.execute(this::tidy);
    }

    void close() { work.shutdown(); }

    /** Photos and downloads are copies, so day-old ones go. */
    private void tidy() {
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) if (f.lastModified() < System.currentTimeMillis() - 86_400_000L) {
            File[] inside = f.listFiles();
            if (inside != null) for (File x : inside) x.delete();
            f.delete();
        }
    }

    /** Each file has its own folder, so it keeps its name and never replaces another. */
    File fresh(String name) {
        File own = new File(dir, Long.toString(System.nanoTime(), 36));
        own.mkdirs();
        String safe = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replaceAll("^\\.+", "_");
        return new File(own, safe.isEmpty() ? "file" : safe.length() > 100 ? safe.substring(safe.length() - 100) : safe);
    }

    Uri uri(File f) { return FileProvider.getUriForFile(app, BuildConfig.APPLICATION_ID + ".files", f); }

    /** Fetches a file of the site with the person's own sign-in. */
    void download(String url, String agent, String disposition, String mime) {
        String cookies = CookieManager.getInstance().getCookie(url);
        work.execute(() -> {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(false); // the sign-in must not follow a redirect to another site
                c.setConnectTimeout(20_000);
                c.setReadTimeout(60_000);
                if (cookies != null) c.setRequestProperty("Cookie", cookies);
                c.setRequestProperty("User-Agent", agent);
                if (c.getResponseCode() != 200) throw new IOException("status " + c.getResponseCode());
                File f = fresh(name(disposition, url));
                try (InputStream in = c.getInputStream()) { java.nio.file.Files.copy(in, f.toPath(), StandardCopyOption.REPLACE_EXISTING); }
                give(f, mime == null ? "application/octet-stream" : mime.split(";")[0].trim());
            } catch (IOException e) {
                failed();
            } finally {
                if (c != null) c.disconnect();
            }
        });
    }

    static String name(String disposition, String url) {
        String d = disposition == null ? "" : disposition;
        Matcher m = UTF8_NAME.matcher(d);
        try {
            if (m.find()) return URLDecoder.decode(m.group(1).trim(), "UTF-8");
        } catch (IOException | IllegalArgumentException e) { /* fall back to the plain name */ }
        m = NAME.matcher(d);
        if (m.find()) return m.group(1).trim();
        String last = Uri.parse(url).getLastPathSegment();
        return last == null ? "file" : last;
    }

    /** A file made on the page itself, sent by page.js. */
    void fromPage(String message) {
        work.execute(() -> {
            try {
                JSONObject m = new JSONObject(message);
                File f = fresh(m.getString("name"));
                try (OutputStream out = new FileOutputStream(f)) { out.write(Base64.decode(m.getString("data"), Base64.DEFAULT)); }
                String type = m.optString("type").isEmpty() ? "application/octet-stream" : m.getString("type");
                if ("share".equals(m.getString("do"))) app.runOnUiThread(() -> share(f, type)); else give(f, type);
            } catch (JSONException | IOException | IllegalArgumentException e) {
                failed();
            }
        });
    }

    private void give(File f, String type) throws IOException {
        // A contact opens in the phone's Contacts app, ready to save. A PDF opens to be read. The rest goes to Downloads.
        if (type.contains("vcard")) { app.runOnUiThread(() -> view(f, "text/x-vcard")); return; }
        if (type.equals("application/pdf")) { app.runOnUiThread(() -> view(f, type)); return; }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { app.runOnUiThread(() -> share(f, type)); return; }
        ContentValues v = new ContentValues();
        v.put(MediaStore.Downloads.DISPLAY_NAME, f.getName());
        v.put(MediaStore.Downloads.MIME_TYPE, type);
        Uri to = app.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (to == null) throw new IOException("no Downloads folder");
        try (OutputStream out = app.getContentResolver().openOutputStream(to)) { java.nio.file.Files.copy(f.toPath(), out); }
        app.runOnUiThread(() -> app.say(app.getString(R.string.saved, f.getName())));
    }

    private void view(File f, String type) {
        app.open(new Intent(Intent.ACTION_VIEW).setDataAndType(uri(f), type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }

    private void share(File f, String type) {
        Intent i = new Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri(f)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.setClipData(android.content.ClipData.newRawUri(null, uri(f)));
        app.open(Intent.createChooser(i, null));
    }

    private void failed() { app.runOnUiThread(() -> app.say(app.getString(R.string.download_failed))); }
}
