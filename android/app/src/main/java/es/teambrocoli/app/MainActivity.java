package es.teambrocoli.app;

import android.Manifest;
import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.RenderEffect;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.AccelerateInterpolator;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.Toast;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Abre teambrocoli.es a pantalla completa y le presta a la web lo que solo tiene una app. */
public class MainActivity extends ComponentActivity {
  static final String HOST = "teambrocoli.es";
  static final String HOME = "https://" + HOST + "/";
  static final String EXTRA_URL = "url";

  private WebView web;
  private FrameLayout root;
  private boolean loaded;                       // la página de la app está cargada
  private static final int LOGO_MIN = 1100, LOGO_FADE = 700;   // lo mismo que SPLASH_MIN y SPLASH_FADE en app.js
  private FrameLayout logo;                     // logo de arranque, por encima de la página
  private volatile boolean logoUp;
  private long logoFrom;
  private ValueCallback<Uri[]> filePick;
  private Uri cameraPhoto;
  private ActivityResultLauncher<Intent> pickFile;
  private ActivityResultLauncher<String> askNotif;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    PushService.createChannels(this);
    pickFile = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), (r) -> {
      if (filePick == null) return;
      Uri[] out = null;
      if (r.getResultCode() == RESULT_OK) {
        Uri data = r.getData() == null ? null : r.getData().getData();
        ClipData many = r.getData() == null ? null : r.getData().getClipData();
        if (many != null && many.getItemCount() > 0) {
          out = new Uri[many.getItemCount()];
          for (int i = 0; i < out.length; i++) out[i] = many.getItemAt(i).getUri();
        }
        else if (data != null) out = new Uri[] {data};
        else if (cameraPhoto != null) out = new Uri[] {cameraPhoto};
      }
      filePick.onReceiveValue(out);
      filePick = null;
    });
    askNotif = registerForActivityResult(new ActivityResultContracts.RequestPermission(), (ok) -> sendToken());

    root = new FrameLayout(this);
    root.setBackgroundColor(getColor(R.color.bg));
    FrameLayout all = new FrameLayout(this);
    all.addView(root, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    showLogo(all);
    setContentView(all);
    getWindow().setBackgroundDrawableResource(R.color.bg);
    // Hueco para la barra de estado, la de abajo y el teclado
    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightStatusBars(false);
    WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightNavigationBars(false);
    ViewCompat.setOnApplyWindowInsetsListener(root, (v, in) -> {
      Insets b = in.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
      v.setPadding(b.left, b.top, b.right, b.bottom);
      return WindowInsetsCompat.CONSUMED;
    });

    getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
      @Override public void handleOnBackPressed() {
        if (loaded && web.canGoBack()) web.goBack(); else moveTaskToBack(true);
      }
    });
    createWeb();
    web.loadUrl(target(getIntent()));
  }

  /* ---------------- Logo de arranque ---------------- */
  // Android pone el logo al abrir la app y lo quita antes de que cargue la página. Aquí se deja otro
  // igual en el mismo sitio, así que no hay corte, y se desvanece cuando la página avisa (Bridge.ready)
  private void showLogo(FrameLayout all) {
    logo = new FrameLayout(this);
    logo.setBackgroundColor(getColor(R.color.bg));
    logo.setClickable(true);
    ImageView img = new ImageView(this);
    img.setImageResource(R.drawable.splash);
    int dp288 = Math.round(288 * getResources().getDisplayMetrics().density);
    logo.addView(img, new FrameLayout.LayoutParams(dp288, dp288, Gravity.CENTER));
    all.addView(logo, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    logoUp = true;
    logoFrom = SystemClock.uptimeMillis();
    if (Build.VERSION.SDK_INT >= 31) getSplashScreen().setOnExitAnimationListener((v) -> v.remove());
    logo.postDelayed(this::hideLogo, 8000);      // si la página no avisa, que se vea lo que haya
  }
  private void hideLogo() {
    logoUp = false;
    FrameLayout l = logo;
    if (l == null) return;
    logo = null;
    View img = l.getChildAt(0);
    ValueAnimator a = ValueAnimator.ofFloat(0, 1).setDuration(LOGO_FADE);
    a.setInterpolator(new AccelerateInterpolator());
    a.setStartDelay(Math.max(0, LOGO_MIN - (SystemClock.uptimeMillis() - logoFrom)));
    a.addUpdateListener((x) -> {
      float t = (float) x.getAnimatedValue();
      l.setAlpha(1 - Math.max(0, (t - .15f) / .85f));
      img.setScaleX(1 + .35f * t); img.setScaleY(1 + .35f * t);
      img.setAlpha(1 - t);
      if (Build.VERSION.SDK_INT >= 31 && t > .02f) {
        float b = 8 * t * getResources().getDisplayMetrics().density;
        img.setRenderEffect(RenderEffect.createBlurEffect(b, b, Shader.TileMode.DECAL));
      }
      if (t >= 1) l.post(() -> { if (l.getParent() != null) ((ViewGroup) l.getParent()).removeView(l); });
    });
    a.start();
  }

  @SuppressLint({"SetJavaScriptEnabled"})
  private void createWeb() {
    web = new WebView(this);
    web.setBackgroundColor(getColor(R.color.bg));
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(true);              // leer la foto elegida
    s.setMediaPlaybackRequiresUserGesture(true);
    s.setTextZoom(100);
    s.setUserAgentString(s.getUserAgentString() + " TeamBrocoliApp/" + BuildConfig.VERSION_NAME);
    CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
    web.addJavascriptInterface(new Bridge(), "BrocoliApp");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
  }

  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    if (intent.getStringExtra(EXTRA_URL) == null) return;
    String url = target(intent);
    if (loaded) js("window.brocoliOpen ? brocoliOpen(" + JSONObject.quote(url) + ") : (location.href = " + JSONObject.quote(url) + ")");
    else web.loadUrl(url);
  }

  @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
  @Override protected void onDestroy() { root.removeAllViews(); web.destroy(); super.onDestroy(); }

  /** Dirección a abrir. Solo se aceptan páginas de la propia app. */
  private static String target(Intent i) {
    String u = i == null ? null : i.getStringExtra(EXTRA_URL);
    if (u == null) return HOME;
    if (u.startsWith("./")) return HOME + u.substring(2);
    return ours(Uri.parse(u)) ? u : HOME;
  }
  private static boolean ours(Uri u) { return "https".equals(u.getScheme()) && HOST.equals(u.getHost()); }

  private void js(String code) { web.evaluateJavascript(code, null); }

  /* ---------------- Avisos ---------------- */
  private boolean notifOn() { return NotificationManagerCompat.from(this).areNotificationsEnabled(); }

  private void enableNotif() {
    if (notifOn()) { sendToken(); return; }
    boolean asked = getPreferences(MODE_PRIVATE).getBoolean("asked", false);
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        && (!asked || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))) {
      getPreferences(MODE_PRIVATE).edit().putBoolean("asked", true).apply();
      askNotif.launch(Manifest.permission.POST_NOTIFICATIONS);
      return;
    }
    // Android ya no deja preguntar: se abren sus ajustes
    answer(false, null, null);
    openNotifSettings();
  }

  private void openNotifSettings() {
    Intent i = Build.VERSION.SDK_INT >= 26
        ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())
        : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
    try { startActivity(i); } catch (ActivityNotFoundException ignored) { }
  }

  private void sendToken() {
    if (!notifOn()) { answer(false, null, null); return; }
    FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this, (t) -> {
      if (t.isSuccessful()) answer(true, t.getResult(), null);
      else answer(true, null, "Google no ha respondido. Comprueba la conexión y prueba otra vez.");
    });
  }

  private void answer(boolean granted, String token, String error) {
    js("window.brocoliPushAnswer && brocoliPushAnswer(" + granted + "," + (token == null ? "null" : JSONObject.quote(token))
        + "," + (error == null ? "null" : JSONObject.quote(error)) + ")");
  }

  /** Lo que la web puede pedirle a la app. En la WebView solo se cargan páginas de teambrocoli.es. */
  private class Bridge {
    @JavascriptInterface public String version() { return BuildConfig.VERSION_NAME; }
    @JavascriptInterface public boolean notifGranted() { return notifOn(); }
    @JavascriptInterface public void enablePush() { runOnUiThread(MainActivity.this::enableNotif); }
    @JavascriptInterface public void pushToken() { runOnUiThread(MainActivity.this::sendToken); }
    @JavascriptInterface public void calendar(String ics) { runOnUiThread(() -> openCalendar(ics)); }
    /** La página ya tiene algo que enseñar. Devuelve si el logo seguía puesto. */
    @JavascriptInterface public boolean ready() {
      boolean was = logoUp;
      logoUp = false;
      runOnUiThread(MainActivity.this::hideLogo);
      return was;
    }
    /** Guarda un archivo de texto en Descargas (copia de seguridad). */
    @JavascriptInterface public boolean save(String name, String text) { return saveFile(name.replaceAll("[^A-Za-z0-9._-]", "_"), text); }
    @JavascriptInterface public void share(String text) {
      runOnUiThread(() -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)));
    }
  }

  /* ---------------- Guardar un archivo ---------------- */
  private boolean saveFile(String name, String text) {
    try {
      byte[] data = text.getBytes(StandardCharsets.UTF_8);
      if (Build.VERSION.SDK_INT >= 29) {
        ContentValues c = new ContentValues();
        c.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        c.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
        c.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, c);
        if (u == null) return false;
        try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(data); }
        return true;
      }
      // Android 9 y anteriores: se elige dónde mandarlo, sin pedir permiso para los archivos
      File f = shared(name);
      try (FileOutputStream o = new FileOutputStream(f)) { o.write(data); }
      Intent i = new Intent(Intent.ACTION_SEND).setType("application/json").putExtra(Intent.EXTRA_STREAM, uri(f)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      runOnUiThread(() -> startActivity(Intent.createChooser(i, null)));
      return true;
    } catch (Exception e) { return false; }
  }

  /* ---------------- Calendario ---------------- */
  private void openCalendar(String ics) {
    try {
      File f = shared("recordatorio.ics");
      try (FileOutputStream o = new FileOutputStream(f)) { o.write(ics.getBytes(StandardCharsets.UTF_8)); }
      startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri(f), "text/calendar").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    } catch (ActivityNotFoundException e) {
      Toast.makeText(this, "No hay ninguna app de calendario que lo abra", Toast.LENGTH_LONG).show();
    } catch (Exception e) {
      Toast.makeText(this, "No se ha podido crear el recordatorio", Toast.LENGTH_LONG).show();
    }
  }
  private File shared(String name) { File d = new File(getCacheDir(), "compartido"); d.mkdirs(); return new File(d, name); }
  private Uri uri(File f) { return FileProvider.getUriForFile(this, getPackageName() + ".files", f); }

  /* ---------------- Página ---------------- */
  private class Client extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
      if (ours(r.getUrl())) return false;
      if (!r.isForMainFrame()) return true;
      try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException ignored) { }
      return true;
    }
    @Override public void onPageStarted(WebView v, String url, Bitmap icon) { loaded = false; }
    @Override public void onPageFinished(WebView v, String url) { loaded = url != null && url.startsWith(HOME); }
    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
      if (!r.isForMainFrame()) return;
      hideLogo();
      String html = "<meta name=viewport content='width=device-width'><body style='background:#0c0d0c;color:#f3f5f1;font:17px sans-serif;"
          + "display:grid;place-content:center;min-height:90vh;margin:0;padding:24px;text-align:center'><h2>Sin conexión</h2>"
          + "<p>Comprueba que tienes internet. No has perdido nada.</p>"
          + "<p><a href='" + HOME + "' style='display:inline-block;background:#8bd346;color:#0c0d0c;font-weight:bold;padding:14px 28px;border-radius:14px;text-decoration:none'>Reintentar</a></p>";
      v.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }
    // Android cerró la página para ahorrar memoria: se vuelve a crear en lugar de cerrarse la app
    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
      root.removeView(v); v.destroy(); loaded = false;
      createWeb();
      web.loadUrl(HOME);
      return true;
    }
  }

  private class Chrome extends WebChromeClient {
    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
      if (filePick != null) filePick.onReceiveValue(null);
      filePick = cb;
      cameraPhoto = null;
      Intent go = null;
      if (p.isCaptureEnabled()) {                 // «Hacer foto»: la cámara, sin preguntar
        Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        if (cam.resolveActivity(getPackageManager()) != null) {
          cameraPhoto = uri(shared("foto-" + System.currentTimeMillis() + ".jpg"));
          cam.putExtra(MediaStore.EXTRA_OUTPUT, cameraPhoto).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
          cam.setClipData(ClipData.newRawUri("", cameraPhoto));
          go = cam;
        }
      }
      if (go == null) {                           // «Galería»
        boolean many = p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
        go = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many);
        if (Build.VERSION.SDK_INT >= 33) {
          Intent photos = new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*");
          if (many) photos.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Math.min(10, MediaStore.getPickImagesMaxLimit()));
          if (photos.resolveActivity(getPackageManager()) != null) go = photos;
        }
      }
      try { pickFile.launch(go); }
      catch (ActivityNotFoundException e) { filePick = null; return false; }
      return true;
    }
  }
}
