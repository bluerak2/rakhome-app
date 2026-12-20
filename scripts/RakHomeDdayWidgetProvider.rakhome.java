package __PACKAGE__;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 락홈 v1.2.5 — ③ 2×2 임박 D-day 위젯.
 *
 * · 헤더 '임박 D-day' → 최대 4행(왼쪽 축약 제목 bold · 오른쪽 알약 배지 D-day / D-11 / D-70)
 *   → 하단 갱신 시각(MM-DD HH:mm 기준).
 * · 제목은 JS compactWidgetTitle() 로 축약된 payload.ddays[i].title, 배지는 ddays[i].badge 를 그대로 그린다.
 * · 임박 항목이 없으면 '임박 항목 없음' 한 줄을 보여 준다.
 * · v1.2.7: 위젯 어디를 눌러도 rakhom://tab/calendar 로 앱의 '달력' 탭이 열린다.
 */
public class RakHomeDdayWidgetProvider extends AppWidgetProvider {

  private static final int[] ROW_IDS = { R.id.wd_row1, R.id.wd_row2, R.id.wd_row3, R.id.wd_row4 };
  private static final int[] TITLE_IDS = { R.id.wd_t1, R.id.wd_t2, R.id.wd_t3, R.id.wd_t4 };
  private static final int[] BADGE_IDS = { R.id.wd_b1, R.id.wd_b2, R.id.wd_b3, R.id.wd_b4 };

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
    if (intent != null && AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(intent.getAction())) {
      updateAll(context);
    }
  }

  /** 홈 화면에 놓인 모든 '임박 D-day' 위젯을 지금 요약으로 다시 그린다. */
  public static void updateAll(Context context) {
    try {
      if (context == null) return;
      AppWidgetManager mgr = AppWidgetManager.getInstance(context);
      ComponentName cn = new ComponentName(context, RakHomeDdayWidgetProvider.class);
      int[] ids = mgr.getAppWidgetIds(cn);
      if (ids == null || ids.length == 0) return;
      RemoteViews views = buildViews(context);
      for (int id : ids) {
        try { mgr.updateAppWidget(id, views); } catch (Exception ignored) {}
      }
    } catch (Exception ignored) {}
  }

  public static RemoteViews buildViews(Context ctx) {
    RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_rakhome_dday);
    // v1.2.7: 위젯 본문 탭 → rakhom://tab/calendar → 앱의 '달력' 탭으로 이동
    RakHomeWidgetProvider.attachTabClick(ctx, v, R.id.wd_root, 7240, "calendar");

    JSONObject p = RakHomeWidgetProvider.readPayload(ctx);
    if (p == null) return v; // 기본 레이아웃 — 중립 예시(분리수거 배출 D-day / 11월 관리비 D-11)

    boolean dark = RakHomeWidgetProvider.isDark(p);
    boolean emerald = RakHomeWidgetProvider.isEmerald(p);
    int ink = RakHomeWidgetProvider.inkColor(dark);
    int muted = RakHomeWidgetProvider.mutedColor(dark);
    int accentText = RakHomeWidgetProvider.accentTextColor(dark, emerald);
    int pill = RakHomeWidgetProvider.pillDrawable(dark, emerald);

    v.setInt(R.id.wd_root, "setBackgroundResource", RakHomeWidgetProvider.rootBgResource(dark));
    v.setTextColor(R.id.wd_head, muted);
    v.setTextColor(R.id.wd_time, muted);
    v.setTextColor(R.id.wd_empty, muted);
    for (int i = 0; i < 4; i++) {
      v.setTextColor(TITLE_IDS[i], ink);
      v.setTextColor(BADGE_IDS[i], accentText);
      v.setInt(BADGE_IDS[i], "setBackgroundResource", pill);
    }

    JSONArray dd = null;
    try { dd = p.optJSONArray("ddays"); } catch (Exception ignored) {}
    int n = dd == null ? 0 : Math.min(4, dd.length());
    for (int i = 0; i < 4; i++) {
      JSONObject o = null;
      if (i < n) {
        try { o = dd.optJSONObject(i); } catch (Exception ignored) {}
      }
      if (o == null) {
        v.setViewVisibility(ROW_IDS[i], View.GONE);
        continue;
      }
      v.setViewVisibility(ROW_IDS[i], View.VISIBLE);
      v.setTextViewText(TITLE_IDS[i], RakHomeWidgetProvider.text(o, "title", ""));
      v.setTextViewText(BADGE_IDS[i], RakHomeWidgetProvider.text(o, "badge", "D-day"));
    }
    v.setViewVisibility(R.id.wd_empty, n == 0 ? View.VISIBLE : View.GONE);

    String stamp = RakHomeWidgetProvider.text(p, "updatedAt", "");
    v.setTextViewText(R.id.wd_time, stamp.isEmpty() ? "기준 —" : stamp + " 기준");
    return v;
  }
}
