package __PACKAGE__;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {

  // v1.2.1: Android 네이티브 알림(POST_NOTIFICATIONS 요청 결과 코드)
  public static final int REQ_NOTIFY = 7201;

  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    // v1.2.0: 차가운 시작 깜빡임 방지 — 라이트 기본 배경으로 상태표시줄·내비게이션 바 초기화.
    // 앱이 준비되면 applyTheme()이 현재 테마 색으로 RakHomeSave.setSystemBars(hex, isLight)를 호출해 갱신한다.
    applySystemBarsColors(this, "#F8F9FB", true);
    try { RakHomeNotifyReceiver.ensureChannel(this); } catch (Exception e) {}
    // v1.2.3: 위젯 4×2 '+ 빠른 입력' → rakhom://quick-add 로 열린 경우(콜드 스타트) 대기 플래그를 남긴다.
    // JS 부팅이 끝나면 window.RakHomeWidget.consumeQuickAdd() 가 이 값을 읽어 지출/수입 추가 시트를 연다.
    handleQuickAddIntent(getIntent(), false);
    // v1.2.7: 위젯 본문 탭 → rakhom://tab/calendar 로 열린 경우(콜드 스타트) 대기 값을 남긴다.
    // JS 부팅(startUI · PIN 해제 후 포함)이 window.RakHomeWidget.consumeOpenTab() 을 읽어 달력 탭으로 이동한다.
    handleOpenTabIntent(getIntent(), false);
  }

  @Override
  public void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    try { setIntent(intent); } catch (Exception e) {}
    // 앱이 이미 떠 있을 때 위젯 '+ 빠른 입력'을 누르면 바로 JS 훅을 호출한다.
    handleQuickAddIntent(intent, true);
    // v1.2.7: 앱이 이미 떠 있을 때 위젯 본문을 누르면 바로 window.onRakHomeOpenTab(tab) 를 호출한다.
    handleOpenTabIntent(intent, true);
  }

  // ── v1.2.7: 위젯 탭 인텐트(rakhom://tab/<tab> · extra rakhom_open_tab) 처리 ──
  private static String parseOpenTab(Intent i) {
    if (i == null) return null;
    try {
      String t = i.getStringExtra(RakHomeWidgetProvider.EXTRA_OPEN_TAB);
      if (t == null || t.trim().isEmpty()) {
        Uri u = i.getData();
        if (u != null && "rakhome".equals(u.getScheme()) && "tab".equals(u.getHost())) {
          String p = u.getPath();
          if (p != null) t = p.replace("/", "").trim();
        }
      }
      if (t == null) return null;
      t = t.trim().toLowerCase();
      if (!t.matches("[a-z]{2,16}")) return null;
      return t;
    } catch (Exception e) { return null; }
  }

  private void handleOpenTabIntent(Intent intent, boolean dispatchNow) {
    try {
      String tab = parseOpenTab(intent);
      if (tab == null) return;
      getSharedPreferences(RakHomeWidgetProvider.PREFS, Context.MODE_PRIVATE).edit()
        .putString(RakHomeWidgetProvider.KEY_OPEN_TAB, tab).apply();
      if (dispatchNow) dispatchOpenTabJs(tab);
    } catch (Exception e) {
      android.util.Log.w("RakHome", "open tab intent failed: " + e.getMessage());
    }
  }

  private void dispatchOpenTabJs(String tab) {
    try {
      if (bridge == null || bridge.getWebView() == null) return;
      final String t = tab == null ? "" : tab.replaceAll("[^a-z]", "");
      if (t.isEmpty()) return;
      final WebView wv = bridge.getWebView();
      wv.post(() -> { try { wv.evaluateJavascript("window.onRakHomeOpenTab && window.onRakHomeOpenTab('" + t + "')", null); } catch (Exception e) {} });
    } catch (Exception e) {}
  }

  // ── v1.2.3: 위젯 '+ 빠른 입력' 인텐트(rakhom://quick-add · extra rakhom_quick_add) 처리 ──
  private static boolean isQuickAddIntent(Intent i) {
    if (i == null) return false;
    try {
      if (i.getBooleanExtra(RakHomeScheduleWidgetProvider.EXTRA_QUICK_ADD, false)) return true;
      Uri u = i.getData();
      if (u != null && "rakhome".equals(u.getScheme()) && "quick-add".equals(u.getHost())) return true;
    } catch (Exception e) {}
    return false;
  }

  private void handleQuickAddIntent(Intent intent, boolean dispatchNow) {
    try {
      if (!isQuickAddIntent(intent)) return;
      getSharedPreferences(RakHomeWidgetProvider.PREFS, Context.MODE_PRIVATE).edit()
        .putBoolean(RakHomeWidgetProvider.KEY_QUICK_ADD, true).apply();
      if (dispatchNow) dispatchQuickAddJs();
    } catch (Exception e) {
      android.util.Log.w("RakHome", "quick add intent failed: " + e.getMessage());
    }
  }

  private void dispatchQuickAddJs() {
    try {
      if (bridge == null || bridge.getWebView() == null) return;
      final WebView wv = bridge.getWebView();
      wv.post(() -> { try { wv.evaluateJavascript("window.onRakHomeQuickAdd && window.onRakHomeQuickAdd()", null); } catch (Exception e) {} });
    } catch (Exception e) {}
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode == REQ_NOTIFY) notifyJsPermission();
  }

  // 알림 권한 결과를 웹 쪽 window.onRakHomeNotifyPermission(status)로 돌려준다
  private void notifyJsPermission() {
    try {
      final String status = notifyPermissionStatus(this);
      if (bridge == null || bridge.getWebView() == null) return;
      final String js = "window.onRakHomeNotifyPermission && window.onRakHomeNotifyPermission('" + status + "')";
      bridge.getWebView().post(() -> { try { bridge.getWebView().evaluateJavascript(js, null); } catch (Exception e) {} });
    } catch (Exception e) {
      android.util.Log.w("RakHome", "notifyJsPermission failed: " + e.getMessage());
    }
  }

  public static String notifyPermissionStatus(Activity act) {
    if (act == null) return "denied";
    if (Build.VERSION.SDK_INT >= 33) {
      if (act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return "granted";
      boolean asked = false;
      try { asked = act.getSharedPreferences(RakHomeNotifyReceiver.PREFS, 0).getBoolean("asked", false); } catch (Exception e) {}
      return asked ? "denied" : "prompt";
    }
    try { return NotificationManagerCompat.from(act).areNotificationsEnabled() ? "granted" : "denied"; } catch (Exception e) { return "denied"; }
  }

  @Override
  protected void load() {
    super.load();
    try {
      if (bridge != null && bridge.getWebView() != null) {
        WebView wv = bridge.getWebView();
        wv.setWebChromeClient(new RakChromeClient(bridge));
        // 파일 저장 다리: 백업 JSON 내보내기·폴라로이드 PNG 저장을 Downloads/RakHome(또는 공유 시트)로 내보낸다
        wv.addJavascriptInterface(new RakFileBridge(this, bridge), "RakHomeSave");
        // v1.2.1: 네이티브 알림 다리 — 권한·즉시 알림·예약 알림(AlarmManager setAndAllowWhileIdle)
        wv.addJavascriptInterface(new RakHomeNotifyBridge(this, bridge), "RakHomeNotify");
        // v1.2.2: 홈 화면 위젯 다리 — 요약 JSON 저장 후 위젯 즉시 갱신
        wv.addJavascriptInterface(new RakHomeWidgetBridge(this, bridge), "RakHomeWidget");
        // <a download>/blob 다운로드가 WebView에서 직접 불릴 때도 저장되게 보강
        wv.setDownloadListener(new RakDownloadListener(this, bridge));
      }
    } catch (Exception e) {
      android.util.Log.w("RakHome", "WebChromeClient patch skipped: " + e.getMessage());
    }
  }

  // 상태표시줄·내비게이션 바 색을 앱 테마에 맞춘다.
  // isLight=true → 밝은 배경에 어두운 시계·배터리 아이콘(layout light bars), false → 어두운 배경에 밝은 아이콘.
  public static void applySystemBarsColors(final Activity act, final String hexColor, final boolean isLight) {
    if (act == null) return;
    act.runOnUiThread(() -> {
      try {
        Window w = act.getWindow();
        if (w == null) return;
        int color;
        try { color = Color.parseColor(hexColor == null ? "" : hexColor); }
        catch (Exception pe) { color = Color.parseColor(isLight ? "#F8F9FB" : "#121417"); }
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        w.setStatusBarColor(color);
        w.setNavigationBarColor(color);
        WindowInsetsControllerCompat c = new WindowInsetsControllerCompat(w, w.getDecorView());
        c.setAppearanceLightStatusBars(isLight);
        c.setAppearanceLightNavigationBars(isLight);
      } catch (Exception e) {
        android.util.Log.w("RakHome", "setSystemBars failed: " + e.getMessage());
      }
    });
  }

  // ── 파일 저장: MediaStore(Downloads/RakHome) 우선, 옛 기기·실패 시 캐시에 쓰고 공유 시트 ──
  public static class RakFileBridge {
    private final Activity act;
    private final Bridge b;

    public RakFileBridge(Activity act, Bridge b) {
      this.act = act;
      this.b = b;
    }

    @JavascriptInterface
    public String saveBase64(String filename, String mime, String base64) {
      try {
        byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
        return saveBytesToDevice(act, filename, mime, data);
      } catch (Exception e) {
        android.util.Log.w("RakHome", "saveBase64 error: " + e.getMessage());
        return "err:" + e.getMessage();
      }
    }

    // v1.2.0: 웹 applyTheme()이 호출 — 상태표시줄(시계·배터리)·하단 내비게이션 바를 테마 배경에 맞춤
    // isLight=true: 밝은 배경(어두운 아이콘), false: 어두운 배경(밝은 아이콘)
    @JavascriptInterface
    public void setSystemBars(String hexColor, boolean isLight) {
      try {
        applySystemBarsColors(act, hexColor, isLight);
      } catch (Exception e) {
        android.util.Log.w("RakHome", "setSystemBars error: " + e.getMessage());
      }
    }
  }

  // ── v1.2.2: Android 홈 화면 위젯 다리 (window.RakHomeWidget) ──
  public static class RakHomeWidgetBridge {
    private final Activity act;
    private final Bridge b;

    public RakHomeWidgetBridge(Activity act, Bridge b) {
      this.act = act;
      this.b = b;
    }

    @JavascriptInterface
    public boolean isSupported() { return true; }

    // JS 가 넘긴 요약 JSON 을 SharedPreferences("rakhome_widget")에 저장하고 홈 화면 위젯을 바로 다시 그린다.
    @JavascriptInterface
    public String update(String json) {
      try {
        if (json == null || json.trim().isEmpty()) return "empty";
        if (json.length() > 16000) return "too_long";
        try { new org.json.JSONObject(json); } catch (Exception pe) { return "badjson"; }
        act.getSharedPreferences(RakHomeWidgetProvider.PREFS, Context.MODE_PRIVATE).edit()
          .putString(RakHomeWidgetProvider.KEY_PAYLOAD, json)
          .putLong(RakHomeWidgetProvider.KEY_UPDATED_AT, System.currentTimeMillis())
          .apply();
        // v1.2.3: 위젯 3종 Provider 전부 즉시 다시 그린다. (v1.2.6: ④ 월간 달력 추가 — 4종)
        act.runOnUiThread(() -> {
          try { RakHomeWidgetProvider.updateAll(act); } catch (Exception e) {}
          try { RakHomeScheduleWidgetProvider.updateAll(act); } catch (Exception e) {}
          try { RakHomeDdayWidgetProvider.updateAll(act); } catch (Exception e) {}
          try { RakHomeMonthWidgetProvider.updateAll(act); } catch (Exception e) {}
        });
        return "ok";
      } catch (Exception e) {
        android.util.Log.w("RakHome", "widget update failed: " + e.getMessage());
        return "err";
      }
    }

    // v1.2.3: 위젯 '+ 빠른 입력' 대기 플래그 소비 — JS 부팅(startUI)이 true 를 받으면 지출/수입 추가 시트를 연다.
    @JavascriptInterface
    public boolean consumeQuickAdd() {
      try {
        SharedPreferences sp = act.getSharedPreferences(RakHomeWidgetProvider.PREFS, Context.MODE_PRIVATE);
        boolean p = sp.getBoolean(RakHomeWidgetProvider.KEY_QUICK_ADD, false);
        if (p) sp.edit().putBoolean(RakHomeWidgetProvider.KEY_QUICK_ADD, false).apply();
        return p;
      } catch (Exception e) { return false; }
    }

    // v1.2.7: 위젯 본문 탭 대기 탭 소비 — JS 부팅(startUI · PIN 해제 후 포함)이 탭 이름을 받으면 그 탭으로 이동한다.
    @JavascriptInterface
    public String consumeOpenTab() {
      try {
        SharedPreferences sp = act.getSharedPreferences(RakHomeWidgetProvider.PREFS, Context.MODE_PRIVATE);
        String t = sp.getString(RakHomeWidgetProvider.KEY_OPEN_TAB, "");
        if (t != null && !t.isEmpty()) sp.edit().remove(RakHomeWidgetProvider.KEY_OPEN_TAB).apply();
        return t == null ? "" : t;
      } catch (Exception e) { return ""; }
    }

    @JavascriptInterface
    public String getPayload() {
      try {
        return act.getSharedPreferences(RakHomeWidgetProvider.PREFS, Context.MODE_PRIVATE).getString(RakHomeWidgetProvider.KEY_PAYLOAD, "");
      } catch (Exception e) { return ""; }
    }
  }

  // ── v1.2.1: Android 네이티브 알림 다리 (window.RakHomeNotify) ──
  public static class RakHomeNotifyBridge {
    private final Activity act;
    private final Bridge b;

    public RakHomeNotifyBridge(Activity act, Bridge b) {
      this.act = act;
      this.b = b;
    }

    @JavascriptInterface
    public boolean isSupported() { return true; }

    @JavascriptInterface
    public String getPermissionStatus() {
      try { return notifyPermissionStatus(act); } catch (Exception e) { return "denied"; }
    }

    @JavascriptInterface
    public String requestPermission() {
      try {
        String cur = notifyPermissionStatus(act);
        if ("granted".equals(cur)) return "granted";
        // 이미 한 번 요청했는데 꺼져 있으면(영구 거절 포함) 앱 알림 설정 화면으로 보낸다
        if ("denied".equals(cur)) { openNotificationSettings(act); return "denied"; }
        if (Build.VERSION.SDK_INT >= 33) {
          act.getSharedPreferences(RakHomeNotifyReceiver.PREFS, 0).edit().putBoolean("asked", true).apply();
          final Activity a = act;
          act.runOnUiThread(() -> {
            try { ActivityCompat.requestPermissions(a, new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIFY); }
            catch (Exception e) {
              android.util.Log.w("RakHome", "requestPermissions failed: " + e.getMessage());
              openNotificationSettings(a);
            }
          });
          return notifyPermissionStatus(act);
        }
        openNotificationSettings(act);
        return notifyPermissionStatus(act);
      } catch (Exception e) { return "denied"; }
    }

    private void openNotificationSettings(Activity a) {
      try {
        Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
        i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, a.getPackageName());
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        a.runOnUiThread(() -> { try { a.startActivity(i); } catch (Exception ex) {} });
      } catch (Exception e) {}
    }

    @JavascriptInterface
    public void showNow(String title, String body, int id) {
      try { RakHomeNotifyReceiver.postNotification(act, id == 0 ? 9001 : id, title, body); } catch (Exception e) {}
    }

    @JavascriptInterface
    public void schedule(String id, double atMs, String title, String body) {
      try { RakHomeNotifyReceiver.scheduleAlarm(act, id, (long) atMs, title, body); } catch (Exception e) {}
    }

    @JavascriptInterface
    public void cancel(String id) {
      try { RakHomeNotifyReceiver.cancelAlarm(act, id); } catch (Exception e) {}
    }

    @JavascriptInterface
    public void cancelAll() {
      try { RakHomeNotifyReceiver.cancelAll(act); } catch (Exception e) {}
    }
  }

  private static String cleanFileName(String filename) {
    String name = filename == null ? "" : filename.trim();
    if (name.isEmpty()) name = "rakhome_file";
    name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
    if (name.length() > 120) name = name.substring(name.length() - 120);
    return name;
  }

  private static String extFromMime(String mime) {
    String m = mime == null ? "" : mime.toLowerCase();
    if (m.contains("jpeg") || m.contains("jpg")) return ".jpg";
    if (m.contains("png")) return ".png";
    if (m.contains("webp")) return ".webp";
    if (m.contains("json")) return ".json";
    if (m.contains("text")) return ".txt";
    return ".bin";
  }

  // 성공: "Downloads/RakHome/<filename>" · 공유 시트: "share" · 실패: "err:<msg>"
  public static String saveBytesToDevice(Activity act, String filename, String mime, byte[] data) {
    String name = cleanFileName(filename);
    String m = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
    String mediaErr = null;
    if (Build.VERSION.SDK_INT >= 29) {
      try {
        ContentResolver cr = act.getContentResolver();
        ContentValues cv = new ContentValues();
        cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
        cv.put(MediaStore.Downloads.MIME_TYPE, m);
        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/RakHome");
        cv.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
        if (uri == null) throw new IllegalStateException("저장 위치를 만들지 못했어요");
        try (OutputStream os = cr.openOutputStream(uri)) {
          if (os == null) throw new IllegalStateException("저장 스트림을 열지 못했어요");
          os.write(data);
          os.flush();
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.Downloads.IS_PENDING, 0);
        cr.update(uri, done, null, null);
        return Environment.DIRECTORY_DOWNLOADS + "/RakHome/" + name;
      } catch (Exception e) {
        mediaErr = e.getMessage();
        android.util.Log.w("RakHome", "MediaStore save failed: " + e.getMessage());
      }
    }
    // 옛 기기 또는 MediaStore 실패 → 앱 캐시에 쓰고 시스템 공유 시트 열기
    try {
      File dir = new File(act.getCacheDir(), "rakhome_exports");
      if (!dir.exists()) dir.mkdirs();
      File dst = new File(dir, name);
      try (FileOutputStream fos = new FileOutputStream(dst)) {
        fos.write(data);
        fos.flush();
      }
      Uri furi = FileProvider.getUriForFile(act, act.getPackageName() + ".fileprovider", dst);
      Intent send = new Intent(Intent.ACTION_SEND);
      send.setType(m);
      send.putExtra(Intent.EXTRA_STREAM, furi);
      send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      final Intent chooser = Intent.createChooser(send, "저장하거나 보낼 곳을 골라 주세요");
      chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      act.runOnUiThread(() -> {
        try { act.startActivity(chooser); } catch (Exception ex) { android.util.Log.w("RakHome", "share open failed: " + ex.getMessage()); }
      });
      return "share";
    } catch (Exception e2) {
      android.util.Log.w("RakHome", "share fallback failed: " + e2.getMessage());
      return "err:" + (mediaErr != null ? mediaErr : e2.getMessage());
    }
  }

  private static void showToastUi(final Activity act, final String msg) {
    if (act == null || msg == null || msg.isEmpty()) return;
    act.runOnUiThread(() -> {
      try { Toast.makeText(act, msg, Toast.LENGTH_LONG).show(); } catch (Exception e) {}
    });
  }

  // WebView가 data: URL 다운로드를 직접 처리할 때(예: 라이브러리·캔버스)도 실제 파일로 저장
  public static class RakDownloadListener implements DownloadListener {
    private final Activity act;
    private final Bridge b;

    public RakDownloadListener(Activity act, Bridge b) {
      this.act = act;
      this.b = b;
    }

    @Override
    public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
      if (url == null) return;
      try {
        if (url.startsWith("data:")) {
          int comma = url.indexOf(',');
          if (comma < 0) return;
          String meta = url.substring(5, comma);
          String payload = url.substring(comma + 1);
          String[] parts = meta.split(";");
          String mime = parts.length > 0 ? parts[0] : "";
          if (mime.isEmpty()) mime = (mimetype == null || mimetype.isEmpty()) ? "application/octet-stream" : mimetype;
          boolean isB64 = meta.toLowerCase().contains(";base64");
          final byte[] data;
          if (isB64) data = Base64.decode(payload, Base64.DEFAULT);
          else data = URLDecoder.decode(payload, "UTF-8").getBytes("UTF-8");
          String name = "rakhome_download_" + System.currentTimeMillis() + extFromMime(mime);
          final String nm = name, mm = mime;
          new Thread(() -> {
            String res = saveBytesToDevice(act, nm, mm, data);
            if (res.startsWith("Downloads/")) showToastUi(act, res + "에 저장했어요");
            else if (res.startsWith("err:")) showToastUi(act, "파일로 저장하지 못했어요");
          }).start();
        } else if (url.startsWith("http://") || url.startsWith("https://")) {
          Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
          view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
          act.runOnUiThread(() -> { try { act.startActivity(view); } catch (Exception e) {} });
        }
      } catch (Exception e) {
        android.util.Log.w("RakHome", "download error: " + e.getMessage());
      }
    }
  }

  // 사진 고르기 보강: 고른 content:// URI를 앱 캐시로 먼저 복사한 뒤 FileProvider URI로 WebView에 넘긴다.
  // (WebView가 content://를 못 읽거나 클라우드 사진 스트림이 중간에 끊기는 문제 방지)
  // 복사는 단일 백그라운드 스레드에서 하고, 취소·오류를 포함한 모든 경로에서 onReceiveValue와 pending 정리를 보장한다.
  public static class RakChromeClient extends BridgeWebChromeClient {
    private final Bridge b;
    private ValueCallback<Uri[]> pending;
    private final ActivityResultLauncher picker;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());

    public RakChromeClient(Bridge bridge) {
      super(bridge);
      this.b = bridge;
      this.picker = bridge.registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),
        result -> {
          final ValueCallback<Uri[]> cb = pending;
          pending = null;
          if (cb == null) return;
          final Intent data = (result.getResultCode() == Activity.RESULT_OK) ? result.getData() : null;
          final Activity act = b.getActivity();
          try {
            io.execute(() -> {
              Uri[] out = null;
              try {
                if (data != null) {
                  List<Uri> uris = new ArrayList<>();
                  if (data.getClipData() != null) {
                    for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                      Uri u = data.getClipData().getItemAt(i).getUri();
                      if (u != null) uris.add(u);
                    }
                  } else if (data.getData() != null) {
                    uris.add(data.getData());
                  }
                  if (!uris.isEmpty()) {
                    List<Uri> copied = new ArrayList<>();
                    for (Uri u : uris) {
                      Uri c = copyToCache(u);
                      copied.add(c != null ? c : u);
                    }
                    out = copied.toArray(new Uri[0]);
                  }
                }
              } catch (Exception e) {
                android.util.Log.w("RakHome", "file result error: " + e.getMessage());
                out = null;
              }
              final Uri[] finalOut = out;
              deliverResult(act, cb, finalOut);
            });
          } catch (Exception ex) {
            android.util.Log.w("RakHome", "executor error: " + ex.getMessage());
            deliverResult(act, cb, null);
          }
        }
      );
    }

    private void deliverResult(Activity act, ValueCallback<Uri[]> cb, Uri[] out) {
      Runnable r = () -> { try { cb.onReceiveValue(out); } catch (Exception e) { android.util.Log.w("RakHome", "onReceiveValue error: " + e.getMessage()); } };
      if (act != null) act.runOnUiThread(r);
      else ui.post(r);
    }

    private Uri copyToCache(Uri src) {
      if (src == null) return null;
      try {
        ContentResolver cr = b.getContext().getContentResolver();
        String mime = null;
        try { mime = cr.getType(src); } catch (Exception e) {}
        String name = null;
        try (Cursor c = cr.query(src, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
          if (c != null && c.moveToFirst()) {
            int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
            if (idx >= 0) name = c.getString(idx);
          }
        } catch (Exception e) {}
        String ext = "";
        if (name != null) {
          int dot = name.lastIndexOf('.');
          if (dot >= 0 && dot < name.length() - 1) ext = name.substring(dot).toLowerCase();
        }
        if (ext.length() > 6 || !ext.matches("\\.[a-z0-9]+")) ext = "";
        if (ext.isEmpty() && mime != null) ext = extFromMime2(mime);
        InputStream raw = cr.openInputStream(src);
        if (raw == null) return null;
        BufferedInputStream in = new BufferedInputStream(raw);
        in.mark(32);
        byte[] head = new byte[16];
        int n = 0;
        try { n = in.read(head, 0, 16); } catch (Exception e) {}
        in.reset();
        if (ext.isEmpty()) ext = extFromMagic(head, n);
        if (ext.isEmpty() && mime != null) ext = extFromMime2(mime);
        File dir = new File(b.getContext().getCacheDir(), "rakhome_picks");
        if (!dir.exists()) dir.mkdirs();
        try {
          File[] olds = dir.listFiles();
          long cut = System.currentTimeMillis() - 3L * 24 * 3600 * 1000;
          if (olds != null) {
            for (File f : olds) if (f.isFile() && f.lastModified() < cut) f.delete();
          }
        } catch (Exception e) {}
        File dst = new File(dir, "pick_" + System.currentTimeMillis() + "_" + (int) (Math.random() * 10000) + ext);
        try (InputStream in2 = in; FileOutputStream out = new FileOutputStream(dst)) {
          byte[] buf = new byte[32768];
          int r;
          while ((r = in2.read(buf)) > 0) out.write(buf, 0, r);
        }
        return FileProvider.getUriForFile(b.getContext(), b.getContext().getPackageName() + ".fileprovider", dst);
      } catch (Exception e) {
        android.util.Log.w("RakHome", "copyToCache failed: " + e.getMessage());
        return null;
      }
    }

    private static String extFromMime2(String mime) {
      String m = mime.toLowerCase();
      if (m.contains("jpeg") || m.contains("jpg")) return ".jpg";
      if (m.contains("png")) return ".png";
      if (m.contains("webp")) return ".webp";
      if (m.contains("gif")) return ".gif";
      if (m.contains("bmp")) return ".bmp";
      if (m.contains("avif")) return ".avif";
      if (m.contains("heic") || m.contains("heif")) return ".heic";
      return "";
    }

    private static String extFromMagic(byte[] h, int n) {
      if (n >= 3 && (h[0] & 0xFF) == 0xFF && (h[1] & 0xFF) == 0xD8 && (h[2] & 0xFF) == 0xFF) return ".jpg";
      if (n >= 8 && (h[0] & 0xFF) == 0x89 && h[1] == 0x50 && h[2] == 0x4E && h[3] == 0x47) return ".png";
      if (n >= 4 && h[0] == 0x47 && h[1] == 0x49 && h[2] == 0x46) return ".gif";
      if (n >= 12 && h[0] == 0x52 && h[1] == 0x49 && h[2] == 0x46 && h[3] == 0x46 && h[8] == 0x57 && h[9] == 0x45 && h[10] == 0x42 && h[11] == 0x50) return ".webp";
      if (n >= 12) {
        String brand = new String(h, 4, 8);
        if (brand.startsWith("ftypavif")) return ".avif";
        if (brand.startsWith("ftypheic") || brand.startsWith("ftypheix") || brand.startsWith("ftyphevc") || brand.startsWith("ftypmif1") || brand.startsWith("ftypmsf1")) return ".heic";
      }
      return "";
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
      if (filePathCallback == null) return false;
      if (pending != null) {
        try { pending.onReceiveValue(null); } catch (Exception e) {}
        pending = null;
      }
      pending = filePathCallback;
      try {
        Intent intent = params.createIntent();
        if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
          intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        String type = intent.getType();
        if (type == null || type.isEmpty() || type.equals("application/octet-stream")) {
          intent.setType("*/*");
          String[] accepts = params.getAcceptTypes();
          if (accepts != null && accepts.length > 0 && accepts[0] != null && accepts[0].startsWith("image/")) {
            intent.setType("image/*");
          }
        }
        picker.launch(intent);
        return true;
      } catch (Exception e) {
        pending = null;
        try { filePathCallback.onReceiveValue(null); } catch (Exception ex) {}
        return false;
      }
    }
  }
}
