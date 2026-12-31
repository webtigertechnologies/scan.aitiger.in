package in.aitiger.app;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup.LayoutParams;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult;
import androidx.core.graphics.ColorUtils;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;


import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Set;

/** The whole app: the AITIGER site full screen, with the phone's camera, files, sharing and Back button joined to it. */
public class MainActivity extends ComponentActivity {
    private static final Uri HOME = Uri.parse(BuildConfig.APP_URL);
    /** The colours at the top and bottom edge of the page, so the phone's bars can match them. */
    private static final String EDGES = "(()=>{const at=y=>{for(let e=document.elementFromPoint(innerWidth/2,y);e;e=e.parentElement){"
            + "const c=getComputedStyle(e).backgroundColor.match(/^rgb\\((\\d+), (\\d+), (\\d+)\\)$/);if(c)return c.slice(1).join(',')}return ''};"
            + "return document.querySelector('dialog[open]')?'':at(1)+'|'+at(innerHeight-2)})()";

    private WebView web;
    private View offline, topBar, bottomBar;
    private Files files;
    private boolean ready, failed;
    private ValueCallback<Uri[]> picking;
    private Uri photo;

    private final ActivityResultLauncher<Intent> picker = registerForActivityResult(new StartActivityForResult(), r -> {
        Uri taken = photo;
        photo = null;
        if (r.getResultCode() != RESULT_OK) picked(null);
        else if (taken != null) picked(new Uri[]{taken});
        else picked(chosen(r.getData()));
    });
    private final OnBackPressedCallback back = new OnBackPressedCallback(false) {
        @Override public void handleOnBackPressed() { web.goBack(); }
    };

    @Override protected void onCreate(Bundle state) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        EdgeToEdge.enable(this);
        super.onCreate(state);
        splash.setKeepOnScreenCondition(() -> !ready);
        files = new Files(this);
        getOnBackPressedDispatcher().addCallback(this, back);
        layout();
        prepare();
        if (state == null || web.restoreState(state) == null) web.loadUrl(BuildConfig.APP_URL);
        web.postDelayed(() -> ready = true, 8000); // a slow network must not look like a frozen app
    }

    private void layout() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.paper));
        offline = offlineView();
        offline.setVisibility(View.GONE);
        FrameLayout middle = new FrameLayout(this);
        middle.addView(web, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        middle.addView(offline, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        topBar = new View(this);
        bottomBar = new View(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.addView(topBar, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0));
        root.addView(middle, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
        root.addView(bottomBar, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0));
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, all) -> {
            Insets bars = all.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets keys = all.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, 0, bars.right, 0);
            height(topBar, bars.top);
            height(bottomBar, Math.max(bars.bottom, keys.bottom));
            return WindowInsetsCompat.CONSUMED;
        });
        plainBars();
    }

    private static void height(View v, int px) {
        if (v.getLayoutParams().height == px) return;
        v.getLayoutParams().height = px;
        v.requestLayout();
    }

    private View offlineView() {
        int pad = Math.round(24 * getResources().getDisplayMetrics().density);
        TextView title = new TextView(this), text = new TextView(this);
        title.setText(R.string.offline_title);
        title.setTextSize(22);
        title.setTextColor(getColor(R.color.ink));
        text.setText(R.string.offline_text);
        text.setTextSize(16);
        text.setTextColor(getColor(R.color.soft));
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, pad / 3, 0, pad);
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setAllCaps(false);
        retry.setTextColor(Color.WHITE);
        retry.setBackgroundTintList(android.content.res.ColorStateList.valueOf(getColor(R.color.fill)));
        retry.setOnClickListener(v -> { if (web.getUrl() == null) web.loadUrl(BuildConfig.APP_URL); else web.reload(); });
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(pad, pad, pad, pad);
        box.setBackgroundColor(getColor(R.color.paper));
        box.setClickable(true);
        for (View v : new View[]{title, text, retry}) box.addView(v, new LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT));
        return box;
    }

    private void prepare() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // photos picked on the phone arrive as content addresses
        s.setUserAgentString(s.getUserAgentString() + " AITIGERApp/" + BuildConfig.VERSION_NAME);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
                picked(null);
                picking = done;
                pick(p);
                return true;
            }
        });
        web.setDownloadListener((url, agent, disposition, mime, size) -> {
            if (ours(Uri.parse(url))) files.download(url, agent, disposition, mime);
            else outside(Uri.parse(url));
        });
        // Menus and dialogs change what is behind the phone's bars without a new page.
        web.setOnTouchListener((v, e) -> {
            if (e.getAction() == MotionEvent.ACTION_UP) v.postDelayed(this::matchBars, 250);
            return false;
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            Set<String> site = Set.of(BuildConfig.APP_URL);
            WebViewCompat.addWebMessageListener(web, "AitigerApp", site, (v, m, origin, top, reply) -> { if (top) files.fromPage(m.getData()); });
            WebViewCompat.addDocumentStartJavaScript(web, pageScript(), site);
        }
    }

    private String pageScript() {
        try (InputStream in = getResources().openRawResource(R.raw.page)) {
            return new String(bytes(in), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] bytes(InputStream in) throws IOException { // readAllBytes needs Android 13
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[8192];
        for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
        return out.toByteArray();
    }

    private static boolean ours(Uri u) {
        return HOME.getScheme().equalsIgnoreCase(u.getScheme()) && HOME.getAuthority().equalsIgnoreCase(u.getAuthority());
    }

    /** Google, Microsoft and Facebook refuse to sign people in inside an app's own browser. */
    private static boolean refusesApps(Uri u) {
        String h = u.getHost() == null ? "" : u.getHost(), p = u.getPath() == null ? "" : u.getPath();
        return h.equals("accounts.google.com") || h.equals("login.microsoftonline.com") || ((h.equals("facebook.com") || h.endsWith(".facebook.com")) && p.contains("/dialog/"));
    }

    /** Links to anything but the site open in the phone's own app for them: calls, email, WhatsApp, browser. */
    private void outside(Uri u) {
        if (refusesApps(u)) {
            new AlertDialog.Builder(this).setTitle(R.string.outside_title).setMessage(R.string.outside_text).setPositiveButton(R.string.ok, null).show();
            return;
        }
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(java.util.Locale.ROOT);
        if (!Set.of("http", "https", "tel", "mailto", "sms", "smsto", "geo", "whatsapp", "upi").contains(scheme)) return;
        open(new Intent("tel".equals(scheme) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, u));
    }

    boolean open(Intent i) {
        try {
            startActivity(i);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            say(getString(R.string.no_app));
            return false;
        }
    }

    void say(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    // Photos and files

    private void pick(WebChromeClient.FileChooserParams p) {
        Set<String> types = new LinkedHashSet<>();
        for (String group : p.getAcceptTypes()) for (String t : group.split(",")) {
            t = t.trim();
            if (t.startsWith(".")) t = MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1).toLowerCase(java.util.Locale.ROOT));
            if (t != null && t.contains("/")) types.add(t);
        }
        boolean many = p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        Intent gallery = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(types.size() == 1 ? types.iterator().next() : "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many);
        if (types.size() > 1) gallery.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        boolean camera = types.contains("image/*") || (types.contains("image/jpeg") && types.stream().allMatch(t -> t.startsWith("image/")));
        if (!camera) launch(gallery);
        else if (p.isCaptureEnabled()) camera();
        else new AlertDialog.Builder(this).setTitle(R.string.add_photo)
                    .setItems(new String[]{getString(R.string.take_photo), getString(R.string.choose_photo)}, (d, n) -> { if (n == 0) camera(); else launch(gallery); })
                    .setOnCancelListener(d -> picked(null)).show();
    }

    private void camera() {
        photo = files.uri(files.fresh("photo.jpg"));
        launch(new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, photo)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }

    private void launch(Intent i) {
        try {
            picker.launch(i);
        } catch (ActivityNotFoundException | SecurityException e) {
            photo = null;
            picked(null);
            say(getString(R.string.no_app));
        }
    }

    private static Uri[] chosen(Intent data) {
        if (data == null) return null;
        if (data.getClipData() != null) {
            Uri[] all = new Uri[data.getClipData().getItemCount()];
            for (int i = 0; i < all.length; i++) all[i] = data.getClipData().getItemAt(i).getUri();
            return all;
        }
        return data.getData() == null ? null : new Uri[]{data.getData()};
    }

    /** The page waits for exactly one answer to every request for a file, even when nothing was chosen. */
    private void picked(Uri[] uris) {
        ValueCallback<Uri[]> done = picking;
        picking = null;
        if (done != null) done.onReceiveValue(uris);
    }

    // The phone's bars

    private void plainBars() { bars(getColor(R.color.paper), getColor(R.color.paper)); }

    private void bars(int top, int bottom) {
        topBar.setBackgroundColor(top);
        bottomBar.setBackgroundColor(bottom);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setAppearanceLightStatusBars(ColorUtils.calculateLuminance(top) > .4);
        c.setAppearanceLightNavigationBars(ColorUtils.calculateLuminance(bottom) > .4);
    }

    private void matchBars() {
        if (isDestroyed()) return;
        if (failed) { plainBars(); return; }
        web.evaluateJavascript(EDGES, r -> {
            String[] both = r == null ? new String[0] : r.replace("\"", "").split("\\|");
            if (both.length == 2 && !failed) bars(colour(both[0]), colour(both[1]));
        });
    }

    private static int colour(String rgb) {
        String[] c = rgb.split(",");
        return c.length == 3 ? Color.rgb(Integer.parseInt(c[0]), Integer.parseInt(c[1]), Integer.parseInt(c[2])) : Color.WHITE;
    }

    private class Pages extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (!r.isForMainFrame() || ours(r.getUrl())) return false;
            outside(r.getUrl());
            return true;
        }

        @Override public void onPageStarted(WebView v, String url, Bitmap icon) { failed = false; }

        @Override public void onPageFinished(WebView v, String url) {
            offline.setVisibility(failed ? View.VISIBLE : View.GONE);
            web.setVisibility(failed ? View.INVISIBLE : View.VISIBLE);
            ready = true;
            CookieManager.getInstance().flush(); // stay signed in even if the phone closes the app at once
            matchBars();
        }

        @Override public void doUpdateVisitedHistory(WebView v, String url, boolean reload) {
            back.setEnabled(v.canGoBack());
            v.postDelayed(MainActivity.this::matchBars, 300);
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) failed = true; }

        /** The server is restarting or down. Its proxy answers with an empty page. */
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
            if (r.isForMainFrame() && e.getStatusCode() >= 502 && e.getStatusCode() <= 504) failed = true;
        }

        @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) {
            h.cancel();
            if (e.getUrl() != null && e.getUrl().equals(v.getUrl())) failed = true;
        }

        /** Android closed the page to free memory. Without this the app would crash. */
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            recreate();
            return true;
        }
    }

    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        web.postDelayed(this::matchBars, 300);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override protected void onDestroy() {
        picked(null);
        files.close();
        web.destroy();
        super.onDestroy();
    }
}
