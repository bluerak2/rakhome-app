package __PACKAGE__;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.Build;
import android.widget.RemoteViews;

import org.json.JSONObject;

/**
 * 락홈 v1.2.2 — 홈 화면 위젯 (락홈 요약).
 *
 * · 2×2 기본(가로·세로 리사이즈), 30분 주기 갱신, 앱이 저장할 때마다 즉시 갱신.
 * · 내용: 작은 라벨(락홈 · 남은 생활비) + 큰 숫자(남은 생활비) + 세로 포인트 막대가 붙은 3줄
 *   (하루 예산·남은 일수 / 가까운 D-day / 오늘 일정·소비기한).
 * · 요약 JSON 은 앱의 window.RakHomeWidget.update(...) → SharedPreferences("rakhome_widget") 에 저장해 둔 것.
 *   아직 저장된 값이 없으면 레이아웃 기본 문구(—원 · 하루 예산 — · 앱을 열어 확인)만 보여 준다.
 * · 색은 앱의 테마(라이트/다크)와 포인트 색(코랄/에메랄드)을 따른다 — 락핏 위젯과 같은 라운드 카드 룩.
 * · 위젯 어디를 눌러도 락홈 앱이 열린다.
 */
public class RakHomeWidgetProvider extends AppWidgetProvider {

  public static final String PREFS = "rakhome_widget";
  public static final String KEY_PAYLOAD = "payload";
  public static final String KEY_UPDATED_AT = "updated_at";

  private static final int DARK_BG = 0xFF121418;
  private static final int DARK_BORDER = 0xFF2A2F37;
  private static final int DARK_INK = 0xFFF1F3F5;
  private static final int DARK_ROW = 0xFFD6D9DE;
  private static final int DARK_CORAL = 0xFFF07178;
  private static final int DARK_EMERALD = 0xFF34D399;

  private static final int LIGHT_INK = 0xFF18181B;
  private static final int LIGHT_ROW = 0xFF3F434A;
  private static final int LIGHT_CORAL = 0xFFC94A53;
  private static final int LIGHT_CORAL_TEXT = 0xFFB43F48;
  private static final int LIGHT_EMERALD = 0xFF047857;

  @Override
  public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
    try {
      RemoteViews views = buildViews(context);
      for (int id : appWidgetIds) {
        try { appWidgetManager.updateAppWidget(id, views); } catch (Exception ignored) {}
      }
    } catch (Exception ignored) {}
  }

  @Override
  public void onEnabled(Context context) {
    updateAll(context);
  }

  @Override
  public void onReceive(Context context, Intent intent) {
    super.onReceive(context, intent);
    // 재부팅·테마 변경 등 런처의 갱신 요청에도 저장된 최신 요약으로 다시 그린다.
    if (intent != null && AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(intent.getAction())) {
      updateAll(context);
    }
  }

  /** 홈 화면에 놓인 모든 락홈 위젯을 지금 요약으로 다시 그린다. */
  public static void updateAll(Context context) {
    try {
      if (context == null) return;
      AppWidgetManager mgr = AppWidgetManager.getInstance(context);
      ComponentName cn = new ComponentName(context, RakHomeWidgetProvider.class);
      int[] ids = mgr.getAppWidgetIds(cn);
      if (ids == null || ids.length == 0) return;
      RemoteViews views = buildViews(context);
      for (int id : ids) {
        try { mgr.updateAppWidget(id, views); } catch (Exception ignored) {}
      }
    } catch (Exception ignored) {}
  }

  private static Bitmap barBitmap(int accentColor) {
    // 락핏 위젯과 같은 3.5dp × 14dp 둥근 세로 포인트 막대
    int w = 28, h = 112;
    Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
    Canvas c = new Canvas(bmp);
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    p.setStyle(Paint.Style.FILL);
    p.setColor(accentColor);
    c.drawRoundRect(new RectF(0, 0, w, h), 10f, 10f, p);
    return bmp;
  }

  private static String text(JSONObject p, String key, String fallback) {
    try {
      if (p == null || p.isNull(key)) return fallback;
      String s = p.optString(key, fallback);
      if (s == null || s.trim().isEmpty() || "null".equals(s)) return fallback;
      return s;
    } catch (Exception e) {
      return fallback;
    }
  }

  static JSONObject readPayload(Context ctx) {
    try {
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      String raw = sp.getString(KEY_PAYLOAD, null);
      if (raw == null || raw.isEmpty()) return null;
      return new JSONObject(raw);
    } catch (Exception e) {
      return null;
    }
  }

  public static RemoteViews buildViews(Context ctx) {
    RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_rakhome);
    attachClick(ctx, v);

    JSONObject p = readPayload(ctx);
    if (p == null) return v; // 기본 레이아웃 — 중립 문구, 시스템 다크/라이트 자동 색

    boolean dark = "dark".equals(text(p, "theme", "light"));
    boolean emerald = "emerald".equals(text(p, "accent", "coral"));

    int ink = dark ? DARK_INK : LIGHT_INK;
    int rowInk = dark ? DARK_ROW : LIGHT_ROW;
    int accent = dark ? (emerald ? DARK_EMERALD : DARK_CORAL) : (emerald ? LIGHT_EMERALD : LIGHT_CORAL);
    int accentText = dark ? (emerald ? DARK_EMERALD : DARK_CORAL) : (emerald ? LIGHT_EMERALD : LIGHT_CORAL_TEXT);

    v.setInt(R.id.rw_root, "setBackgroundResource", dark ? R.drawable.widget_bg_dark : R.drawable.widget_bg_light);
    v.setTextColor(R.id.rw_head, accentText);
    v.setTextColor(R.id.rw_big, ink);
    v.setTextColor(R.id.rw_row1, rowInk);
    v.setTextColor(R.id.rw_row2, rowInk);
    v.setTextColor(R.id.rw_row3, rowInk);

    Bitmap bar = barBitmap(accent);
    v.setImageViewBitmap(R.id.rw_bar1, bar);
    v.setImageViewBitmap(R.id.rw_bar2, bar);
    v.setImageViewBitmap(R.id.rw_bar3, bar);

    // 큰 숫자: 남은 생활비 (빈 상태면 '앱을 열어 연결해 주세요' — autoSize 로 한 줄에 맞춘다)
    v.setTextViewText(R.id.rw_big, text(p, "remaining_text", "—원"));
    v.setTextViewText(R.id.rw_row1, text(p, "per_day_text", "하루 예산 —"));
    v.setTextViewText(R.id.rw_row2, text(p, "dday_text", "가까운 일정 —"));
    v.setTextViewText(R.id.rw_row3, text(p, "today_text", "앱을 열어 확인"));
    return v;
  }

  private static void attachClick(Context ctx, RemoteViews v) {
    try {
      Intent i = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
      if (i == null) return;
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
      int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
        ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        : PendingIntent.FLAG_UPDATE_CURRENT;
      PendingIntent pi = PendingIntent.getActivity(ctx, 7220, i, flags);
      v.setOnClickPendingIntent(R.id.rw_root, pi);
    } catch (Exception ignored) {}
  }
}
