package __PACKAGE__;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 락홈 v1.2.5 — ① 4×2 다가오는 4일 위젯.
 *
 * · 헤더 '락홈 · 다가오는 4일' → 4행(오늘/내일/화/수 — 왼쪽 요일 bold + 오른쪽 요약)
 *   → footer '오늘 지출 N원 · 남은 생활비 N원' + '+ 빠른 입력' 알약 버튼.
 * · v1.2.5: 헤더 오른쪽의 '4×2' 크기 라벨을 없앴다(위젯에는 필요 없는 미리보기용 표시였음).
 *  4일 모두 일정이 없으면 '일정 없음' 4행 대신 '앞으로 4일간 일정이 없습니다' 한 줄(ws_empty)로 보여 준다.
 * · '+ 빠른 입력' 탭 → MainActivity 를 rakhom://quick-add (extra rakhome_quick_add=true) 로 열어
 *   앱 부팅 후 지출/수입 추가 시트가 바로 열린다.
 * · v1.2.7: 그 밖의 본문(어디를 눌러도) 탭 → rakhom://tab/calendar 로 앱의 '달력' 탭이 열린다.
 * · 내용은 SharedPreferences("rakhome_widget") 의 payload.days / scheduleFoot / todaySpend 를 쓴다.
 */
public class RakHomeScheduleWidgetProvider extends AppWidgetProvider {

  public static final String QUICK_ADD_URI = "rakhome://quick-add";
  public static final String EXTRA_QUICK_ADD = "rakhome_quick_add";

  private static final int[] ROW_IDS = { R.id.ws_row1, R.id.ws_row2, R.id.ws_row3, R.id.ws_row4 };
  private static final int[] DAY_IDS = { R.id.ws_day1, R.id.ws_day2, R.id.ws_day3, R.id.ws_day4 };
  private static final int[] SUM_IDS = { R.id.ws_sum1, R.id.ws_sum2, R.id.ws_sum3, R.id.ws_sum4 };
  private static final int[] DIV_IDS = { R.id.ws_div1, R.id.ws_div2, R.id.ws_div3 };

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

  /** 홈 화면에 놓인 모든 '다가오는 4일' 위젯을 지금 요약으로 다시 그린다. */
  public static void updateAll(Context context) {
    try {
      if (context == null) return;
      AppWidgetManager mgr = AppWidgetManager.getInstance(context);
      ComponentName cn = new ComponentName(context, RakHomeScheduleWidgetProvider.class);
      int[] ids = mgr.getAppWidgetIds(cn);
      if (ids == null || ids.length == 0) return;
      RemoteViews views = buildViews(context);
      for (int id : ids) {
        try { mgr.updateAppWidget(id, views); } catch (Exception ignored) {}
      }
    } catch (Exception ignored) {}
  }

  public static RemoteViews buildViews(Context ctx) {
    RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_rakhome_schedule);
    // v1.2.7: 위젯 본문 탭 → rakhom://tab/calendar → 앱의 '달력' 탭 ( '+ 빠른 입력' 알약은 quick-add 유지)
    RakHomeWidgetProvider.attachTabClick(ctx, v, R.id.ws_root, 7230, "calendar");
    attachQuickAddClick(ctx, v);

    JSONObject p = RakHomeWidgetProvider.readPayload(ctx);
    if (p == null) return v; // 기본 레이아웃 — 중립 문구, 시스템 다크/라이트 자동 색

    boolean dark = RakHomeWidgetProvider.isDark(p);
    boolean emerald = RakHomeWidgetProvider.isEmerald(p);
    int ink = RakHomeWidgetProvider.inkColor(dark);
    int muted = RakHomeWidgetProvider.mutedColor(dark);
    int accentText = RakHomeWidgetProvider.accentTextColor(dark, emerald);
    int divider = RakHomeWidgetProvider.dividerColor(dark);

    v.setInt(R.id.ws_root, "setBackgroundResource", RakHomeWidgetProvider.rootBgResource(dark));
    v.setTextColor(R.id.ws_head, ink);
    v.setTextColor(R.id.ws_empty, muted);
    for (int id : DAY_IDS) v.setTextColor(id, ink);
    for (int id : SUM_IDS) v.setTextColor(id, muted);
    for (int id : DIV_IDS) v.setInt(id, "setBackgroundColor", divider);
    v.setTextColor(R.id.ws_foot, muted);
    v.setTextColor(R.id.ws_quick, accentText);
    v.setInt(R.id.ws_quick, "setBackgroundResource", RakHomeWidgetProvider.pillDrawable(dark, emerald));

    JSONArray days = null;
    try { days = p.optJSONArray("days"); } catch (Exception ignored) {}
    if (days != null) {
      int dayCount = Math.min(4, days.length());
      int allEmpty = dayCount > 0 ? 1 : 0;
      for (int i = 0; i < 4; i++) {
        JSONObject d = null;
        if (i < dayCount) { try { d = days.optJSONObject(i); } catch (Exception ignored) {} }
        if (d == null) continue;
        v.setTextViewText(DAY_IDS[i], RakHomeWidgetProvider.text(d, "label", ""));
        v.setTextViewText(SUM_IDS[i], RakHomeWidgetProvider.text(d, "summary", "일정 없음"));
        if (d.optInt("count", 0) > 0) allEmpty = 0;
      }
      // v1.2.5 — 4일 모두 일정이 없으면 '일정 없음' 4행 대신 한 줄 안내만 보여 준다.
      if (allEmpty == 1) {
        for (int i = 0; i < 4; i++) v.setViewVisibility(ROW_IDS[i], View.GONE);
        for (int i = 0; i < 3; i++) v.setViewVisibility(DIV_IDS[i], View.GONE);
        v.setViewVisibility(R.id.ws_empty, View.VISIBLE);
      }
    }
    v.setTextViewText(R.id.ws_foot, RakHomeWidgetProvider.text(p, "scheduleFoot", "오늘 지출 — · 남은 생활비 —원"));
    return v;
  }

  /** '+ 빠른 입력' → MainActivity 를 rakhom://quick-add 로 열어 지출/수입 추가 시트를 바로 띄운다. */
  private static void attachQuickAddClick(Context ctx, RemoteViews v) {
    try {
      Intent i = new Intent(ctx, MainActivity.class);
      i.setAction(Intent.ACTION_VIEW);
      i.setData(Uri.parse(QUICK_ADD_URI));
      i.putExtra(EXTRA_QUICK_ADD, true);
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
        ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        : PendingIntent.FLAG_UPDATE_CURRENT;
      PendingIntent pi = PendingIntent.getActivity(ctx, 7231, i, flags);
      v.setOnClickPendingIntent(R.id.ws_quick, pi);
    } catch (Exception ignored) {}
  }
}
