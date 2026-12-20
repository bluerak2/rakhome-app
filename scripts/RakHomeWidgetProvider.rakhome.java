package __PACKAGE__;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;

import org.json.JSONObject;

/**
 * 락홈 v1.2.6 — ② 2×2 남은 생활비 · 예산 위젯 (기존 클래스명 유지 — 설치된 위젯 호환 100%).
 *
 * · 라벨(이번 달 남은 생활비) → 큰 금액(남은 생활비) → 실제 Android ProgressBar 가로 예산 게이지
 *   → 2줄(예산 145만 · 22% / 하루 9.4만).
 * · 요약 JSON 은 앱의 window.RakHomeWidget.update(...) → SharedPreferences("rakhome_widget") 에 저장해 둔 것.
 *   아직 저장된 값이 없으면 레이아웃 기본 문구(앱을 열어 확인 · 예산 — · 0% · 하루 —)만 보여 준다.
 * · 색은 앱의 테마(라이트/다크)와 포인트 색(코랄/에메랄드)을 따른다.
 * · 위젯 어디를 눌러도 락홈 앱이 열린다.
 * · 이 클래스의 공용 헬퍼(readPayload·text·색·pillDrawable·attachLaunchClick 등)는
 *   RakHomeScheduleWidgetProvider(4×2 다가오는 4일) · RakHomeDdayWidgetProvider(2×2 임박 D-day) · RakHomeMonthWidgetProvider(4×4 월간 달력)가 함께 쓴다.
 */
public class RakHomeWidgetProvider extends AppWidgetProvider {

  public static final String PREFS = "rakhome_widget";
  public static final String KEY_PAYLOAD = "payload";
  public static final String KEY_UPDATED_AT = "updated_at";
  public static final String KEY_QUICK_ADD = "quick_add_pending";
  // v1.2.7 — 위젯 본문 탭으로 앱의 특정 탭을 여는 딥링크: rakhom://tab/calendar · extra rakhom_open_tab="calendar"
  public static final String KEY_OPEN_TAB = "open_tab_pending";
  public static final String EXTRA_OPEN_TAB = "rakhome_open_tab";
  public static final String TAB_URI_PREFIX = "rakhome://tab/";

  public static final int DARK_BG = 0xFF121418;
  public static final int DARK_BORDER = 0xFF2A2F37;
  public static final int DARK_INK = 0xFFF1F3F5;
  public static final int DARK_ROW = 0xFFD6D9DE;
  public static final int DARK_MUTED = 0xFF9FA3AA;
  public static final int DARK_DIVIDER = 0xFF2B2F35;
  public static final int DARK_TRACK = 0xFF2A2F37;
  public static final int DARK_CORAL = 0xFFF07178;
  public static final int DARK_EMERALD = 0xFF34D399;

  public static final int LIGHT_INK = 0xFF18181B;
  public static final int LIGHT_ROW = 0xFF3F434A;
  public static final int LIGHT_MUTED = 0xFF6E737A;
  public static final int LIGHT_DIVIDER = 0xFFE4E6E9;
  public static final int LIGHT_TRACK = 0xFFE6E8EC;
  public static final int LIGHT_CORAL = 0xFFC94A53;
  public static final int LIGHT_CORAL_TEXT = 0xFFB43F48;
  public static final int LIGHT_EMERALD = 0xFF047857;
  // v1.2.6 — ④ 월간 달력: 일요일(코랄/빨강) · 토요일(블루) · 오늘 알약 위 글자색
  public static final int DARK_SUN = 0xFFF07178;
  public static final int DARK_SAT = 0xFF60A5FA;
  public static final int LIGHT_SUN = 0xFFC94A53;
  public static final int LIGHT_SAT = 0xFF2563EB;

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

  /** 홈 화면에 놓인 모든 '남은 생활비 · 예산' 위젯을 지금 요약으로 다시 그린다. */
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

  // ── 공용 헬퍼 (3개 Provider 공유) ─────────────────────────────
  public static boolean isDark(JSONObject p) {
    return p != null && "dark".equals(text(p, "theme", "light"));
  }

  public static boolean isEmerald(JSONObject p) {
    return p != null && "emerald".equals(text(p, "accent", "coral"));
  }

  public static int inkColor(boolean dark) { return dark ? DARK_INK : LIGHT_INK; }
  public static int rowColor(boolean dark) { return dark ? DARK_ROW : LIGHT_ROW; }
  public static int mutedColor(boolean dark) { return dark ? DARK_MUTED : LIGHT_MUTED; }
  public static int dividerColor(boolean dark) { return dark ? DARK_DIVIDER : LIGHT_DIVIDER; }
  public static int trackColor(boolean dark) { return dark ? DARK_TRACK : LIGHT_TRACK; }

  public static int accentColor(boolean dark, boolean emerald) {
    if (dark) return emerald ? DARK_EMERALD : DARK_CORAL;
    return emerald ? LIGHT_EMERALD : LIGHT_CORAL;
  }

  public static int accentTextColor(boolean dark, boolean emerald) {
    if (dark) return emerald ? DARK_EMERALD : DARK_CORAL;
    return emerald ? LIGHT_EMERALD : LIGHT_CORAL_TEXT;
  }

  // v1.2.6 — ④ 월간 달력 보조 색 (일요일 코랄/빨강 · 토요일 블루 · 오늘 알약 위 글자색)
  public static int sunColor(boolean dark) { return dark ? DARK_SUN : LIGHT_SUN; }
  public static int satColor(boolean dark) { return dark ? DARK_SAT : LIGHT_SAT; }
  public static int todayInkColor(boolean dark) { return dark ? 0xFF121418 : 0xFFFFFFFF; }

  // v1.2.7 — 위젯 달력 칩 앞 소유자 색 점 (v1.2.9: 밝은 배경에서도 또렷한 진한 톤 — 나=파랑 · 배우자=핑크 · 공동=에메랄드)
  //  · 라이트 대비(흰 배경): #1D4ED8 6.70 · #9D174D 7.88 · #047857 5.48 (모두 WCAG AA 4.5 이상)
  //  · 다크 대비(#121418): #60A5FA 7.25 · #F472B6 6.96 · #5EEAD4 12.46
  public static int ownerColor(String owner, boolean dark) {
    if ("me".equals(owner)) return dark ? 0xFF60A5FA : 0xFF1D4ED8;
    if ("wife".equals(owner)) return dark ? 0xFFF472B6 : 0xFF9D174D;
    return dark ? 0xFF5EEAD4 : 0xFF047857;
  }

  // v1.2.9 — 연속 일정 밴드(소유자 색 45% 불투명) 위에 얹히는 라벨 글자색 — 밴드 위에서도 대비 4.5 이상
  //  · 라이트(밴드 위 대비): #172554 6.79 · #500724 6.31 · #064E3B 4.87
  //  · 다크(밴드 위 대비): #DBEAFE 6.25 · #FCE7F3 6.73 · #CCFBF1 4.82
  public static int ownerBandTextColor(String owner, boolean dark) {
    if ("me".equals(owner)) return dark ? 0xFFDBEAFE : 0xFF172554;
    if ("wife".equals(owner)) return dark ? 0xFFFCE7F3 : 0xFF500724;
    return dark ? 0xFFCCFBF1 : 0xFF064E3B;
  }

  public static int rootBgResource(boolean dark) {
    return dark ? R.drawable.widget_bg_dark : R.drawable.widget_bg_light;
  }

  public static int pillDrawable(boolean dark, boolean emerald) {
    if (emerald) return dark ? R.drawable.widget_pill_emerald_dark : R.drawable.widget_pill_emerald_light;
    return dark ? R.drawable.widget_pill_coral_dark : R.drawable.widget_pill_coral_light;
  }

  public static String text(JSONObject p, String key, String fallback) {
    try {
      if (p == null || p.isNull(key)) return fallback;
      String s = p.optString(key, fallback);
      if (s == null || s.trim().isEmpty() || "null".equals(s)) return fallback;
      return s;
    } catch (Exception e) {
      return fallback;
    }
  }

  public static JSONObject readPayload(Context ctx) {
    try {
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      String raw = sp.getString(KEY_PAYLOAD, null);
      if (raw == null || raw.isEmpty()) return null;
      return new JSONObject(raw);
    } catch (Exception e) {
      return null;
    }
  }

  /** 위젯 탭 → 락홈 앱 실행 PendingIntent 연결 (기본 실행 · 2×2 남은 생활비 등). */
  public static void attachLaunchClick(Context ctx, RemoteViews v, int viewId, int requestCode) {
    try {
      Intent i = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
      if (i == null) return;
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
      int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
        ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        : PendingIntent.FLAG_UPDATE_CURRENT;
      PendingIntent pi = PendingIntent.getActivity(ctx, requestCode, i, flags);
      v.setOnClickPendingIntent(viewId, pi);
    } catch (Exception ignored) {}
  }

  /**
   * v1.2.7 — 위젯 본문 탭 → 앱의 특정 탭으로 이동하는 PendingIntent 연결.
   * rakhom://tab/<tab> URI + rakhom_open_tab extra 를 둘 다 넣는다 → MainActivity 가 콜드 스타트(onCreate)와
   * 이미 떠 있을 때(onNewIntent) 모두 받아 PIN 잠금 해제 뒤 해당 탭으로 이동시킨다.
   */
  public static void attachTabClick(Context ctx, RemoteViews v, int viewId, int requestCode, String tab) {
    try {
      String t = tab == null ? "" : tab.trim().toLowerCase();
      if (t.isEmpty()) return;
      Intent i = new Intent(ctx, MainActivity.class);
      i.setAction(Intent.ACTION_VIEW);
      i.setData(Uri.parse(TAB_URI_PREFIX + t));
      i.putExtra(EXTRA_OPEN_TAB, t);
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
        ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        : PendingIntent.FLAG_UPDATE_CURRENT;
      PendingIntent pi = PendingIntent.getActivity(ctx, requestCode, i, flags);
      v.setOnClickPendingIntent(viewId, pi);
    } catch (Exception ignored) {}
  }

  private static int clampPct(int n) {
    if (n < 0) return 0;
    if (n > 100) return 100;
    return n;
  }

  public static RemoteViews buildViews(Context ctx) {
    RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_rakhome);
    attachLaunchClick(ctx, v, R.id.rw_root, 7220);

    JSONObject p = readPayload(ctx);
    if (p == null) return v; // 기본 레이아웃 — 중립 문구, 시스템 다크/라이트 자동 색

    boolean dark = isDark(p);
    boolean emerald = isEmerald(p);
    int ink = inkColor(dark);
    int muted = mutedColor(dark);
    int accent = accentColor(dark, emerald);

    v.setInt(R.id.rw_root, "setBackgroundResource", rootBgResource(dark));
    v.setTextColor(R.id.rw_head, muted);
    v.setTextColor(R.id.rw_big, ink);
    v.setTextColor(R.id.rw_line1, muted);
    v.setTextColor(R.id.rw_line2, muted);

    v.setTextViewText(R.id.rw_big, text(p, "remaining_text", "앱을 열어 확인"));
    v.setTextViewText(R.id.rw_line1, text(p, "budgetLine1", "예산 — · 0%"));
    v.setTextViewText(R.id.rw_line2, text(p, "budgetLine2", "하루 —"));

    int pct = clampPct(p.optInt("budgetPct", 0));
    v.setProgressBar(R.id.rw_progress, 100, pct, false);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        v.setColorStateList(R.id.rw_progress, "setProgressTintList", ColorStateList.valueOf(accent));
        v.setColorStateList(R.id.rw_progress, "setProgressBackgroundTintList", ColorStateList.valueOf(trackColor(dark)));
      } catch (Exception ignored) {}
    }
    return v;
  }
}
