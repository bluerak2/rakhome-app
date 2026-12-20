package __PACKAGE__;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 락홈 v1.2.9 — ④ 4×4 월간 달력 + 이번 주 위젯 (v1.2.8 실기기 글씨 확대 → v1.2.9 폰트 한 번 더 확대 · 소유자 색 보정).
 *
 * · 상단 '2026년 12월' 헤더(16sp, 포인트 색) + 오른쪽 기간 배지('질병휴직 D-69' — 15일 이상 기간 일정만, 11.5sp)
 *   + 요일 행(11.5sp, 일요일 코랄/빨강 · 토요일 파랑)
 * · 중간 4~6행(mw_row0~5) × 7열 42칸 — 날짜 숫자(mw_d{i}, 13sp·높이 16dp·폭 28dp) + 날짜 아래 초단축 일정 키워드 칩(mw_chip{i}, 12sp·높이 15dp·최대 3자 · '+N', 좁은 위젯은 autoSize 9.5~12sp)
 *   · v1.2.8: 소유자 색은 글자 앞 점(●) 대신 칩 글자색(SpannableString ForegroundColorSpan) — 점이 차지하던 폭을 글자에 준다
 *   · v1.2.9: 소유자 색을 밝은 배경에서도 또렷한 진한 톤으로 보정(나 #1D4ED8 · 배우자 #9D174D · 공동 #047857),
 *     연속 일정 밴드(45% 불투명) 위 라벨은 ownerBandTextColor 로 더 진하게 얹어 대비 4.5 이상 유지
 *   · v1.2.8: 2~14일 연속 일정은 시작 칸(과 주 첫 칸)에만 라벨, 이어지는 칸은 글자 없이 소유자 색 밴드 배경(45% 불투명 · alpha 0x73)
 *   · 6번째 주가 전부 다른 달이면 payload.month.rows=5(또는 4) → 그 행을 GONE 으로 줄여 칸 높이를 키운다
 *   · 예전(v1.2.6) payload 처럼 chipText 가 없으면 hasEvent 일 때 '•' 로 대체(하위 호환)
 * · 하단 '이번 주' 헤더(12sp) + 이번 주(일~토 7일) 실제 일정 텍스트(12sp — 5행 월 3줄 · 4행 월 5줄 · 6행 월은 숨김, 없으면 '이번 주 일정이 없습니다')
 *   + footer '오늘 지출 · 남은 생활비' 12sp + '+ 빠른 입력' 알약 버튼(rakhom://quick-add)
 * · 위젯 본문(mw_root)을 누르면 rakhom://tab/calendar → 락홈 앱의 '달력' 탭으로 바로 이동한다 (v1.2.7).
 * · 내용은 SharedPreferences("rakhome_widget") 의 payload.month · scheduleFoot 를 쓴다.
 * · 모든 레이아웃 태그는 @RemoteView 허용 태그(FrameLayout·LinearLayout·TextView)만 사용한다 — android.view.View 금지.
 */
public class RakHomeMonthWidgetProvider extends AppWidgetProvider {

  private static final int CELLS = 42;
  private static final int ROWS = 6;
  private static final int[] DAY_IDS = {
    R.id.mw_d0, R.id.mw_d1, R.id.mw_d2, R.id.mw_d3, R.id.mw_d4, R.id.mw_d5, R.id.mw_d6,
    R.id.mw_d7, R.id.mw_d8, R.id.mw_d9, R.id.mw_d10, R.id.mw_d11, R.id.mw_d12, R.id.mw_d13,
    R.id.mw_d14, R.id.mw_d15, R.id.mw_d16, R.id.mw_d17, R.id.mw_d18, R.id.mw_d19, R.id.mw_d20,
    R.id.mw_d21, R.id.mw_d22, R.id.mw_d23, R.id.mw_d24, R.id.mw_d25, R.id.mw_d26, R.id.mw_d27,
    R.id.mw_d28, R.id.mw_d29, R.id.mw_d30, R.id.mw_d31, R.id.mw_d32, R.id.mw_d33, R.id.mw_d34,
    R.id.mw_d35, R.id.mw_d36, R.id.mw_d37, R.id.mw_d38, R.id.mw_d39, R.id.mw_d40, R.id.mw_d41,
  };
  private static final int[] CHIP_IDS = {
    R.id.mw_chip0, R.id.mw_chip1, R.id.mw_chip2, R.id.mw_chip3, R.id.mw_chip4, R.id.mw_chip5, R.id.mw_chip6,
    R.id.mw_chip7, R.id.mw_chip8, R.id.mw_chip9, R.id.mw_chip10, R.id.mw_chip11, R.id.mw_chip12, R.id.mw_chip13,
    R.id.mw_chip14, R.id.mw_chip15, R.id.mw_chip16, R.id.mw_chip17, R.id.mw_chip18, R.id.mw_chip19, R.id.mw_chip20,
    R.id.mw_chip21, R.id.mw_chip22, R.id.mw_chip23, R.id.mw_chip24, R.id.mw_chip25, R.id.mw_chip26, R.id.mw_chip27,
    R.id.mw_chip28, R.id.mw_chip29, R.id.mw_chip30, R.id.mw_chip31, R.id.mw_chip32, R.id.mw_chip33, R.id.mw_chip34,
    R.id.mw_chip35, R.id.mw_chip36, R.id.mw_chip37, R.id.mw_chip38, R.id.mw_chip39, R.id.mw_chip40, R.id.mw_chip41,
  };
  private static final int[] ROW_IDS = { R.id.mw_row0, R.id.mw_row1, R.id.mw_row2, R.id.mw_row3, R.id.mw_row4, R.id.mw_row5 };
  private static final int[] WD_IDS = { R.id.mw_wd0, R.id.mw_wd1, R.id.mw_wd2, R.id.mw_wd3, R.id.mw_wd4, R.id.mw_wd5, R.id.mw_wd6 };
  private static final int[] EV_IDS = { R.id.mw_ev1, R.id.mw_ev2, R.id.mw_ev3, R.id.mw_ev4, R.id.mw_ev5, R.id.mw_ev6 };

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

  /** 홈 화면에 놓인 모든 '월간 달력' 위젯을 지금 요약으로 다시 그린다. */
  public static void updateAll(Context context) {
    try {
      if (context == null) return;
      AppWidgetManager mgr = AppWidgetManager.getInstance(context);
      ComponentName cn = new ComponentName(context, RakHomeMonthWidgetProvider.class);
      int[] ids = mgr.getAppWidgetIds(cn);
      if (ids == null || ids.length == 0) return;
      RemoteViews views = buildViews(context);
      for (int id : ids) {
        try { mgr.updateAppWidget(id, views); } catch (Exception ignored) {}
      }
    } catch (Exception ignored) {}
  }

  public static RemoteViews buildViews(Context ctx) {
    RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_rakhome_month);
    // v1.2.7: 달력 위젯 본문 탭 → rakhom://tab/calendar → 앱의 '달력' 탭으로 이동
    RakHomeWidgetProvider.attachTabClick(ctx, v, R.id.mw_root, 7250, "calendar");
    attachQuickAddClick(ctx, v);

    JSONObject p = RakHomeWidgetProvider.readPayload(ctx);
    if (p == null) return v; // 기본 레이아웃 — 12월 샘플 달력(중립), 시스템 다크/라이트 자동 색

    boolean dark = RakHomeWidgetProvider.isDark(p);
    boolean emerald = RakHomeWidgetProvider.isEmerald(p);
    int ink = RakHomeWidgetProvider.inkColor(dark);
    int rowInk = RakHomeWidgetProvider.rowColor(dark);
    int muted = RakHomeWidgetProvider.mutedColor(dark);
    int accentText = RakHomeWidgetProvider.accentTextColor(dark, emerald);
    int divider = RakHomeWidgetProvider.dividerColor(dark);
    int sun = RakHomeWidgetProvider.sunColor(dark);
    int sat = RakHomeWidgetProvider.satColor(dark);
    int todayInk = RakHomeWidgetProvider.todayInkColor(dark);

    v.setInt(R.id.mw_root, "setBackgroundResource", RakHomeWidgetProvider.rootBgResource(dark));
    v.setTextColor(R.id.mw_head, accentText);
    v.setTextColor(R.id.mw_period, accentText);
    v.setInt(R.id.mw_period, "setBackgroundResource", RakHomeWidgetProvider.pillDrawable(dark, emerald));
    v.setTextColor(R.id.mw_week_head, accentText);
    v.setTextColor(R.id.mw_week_empty, muted);
    v.setTextColor(R.id.mw_foot, muted);
    v.setTextColor(R.id.mw_quick, accentText);
    v.setInt(R.id.mw_quick, "setBackgroundResource", RakHomeWidgetProvider.pillDrawable(dark, emerald));
    v.setInt(R.id.mw_div1, "setBackgroundColor", divider);
    v.setInt(R.id.mw_div2, "setBackgroundColor", divider);
    for (int c = 0; c < 7; c++) {
      v.setTextColor(WD_IDS[c], c == 0 ? sun : c == 6 ? sat : muted);
    }
    for (int i = 0; i < CELLS; i++) {
      v.setTextColor(DAY_IDS[i], ink);
      v.setTextColor(CHIP_IDS[i], rowInk);
    }

    JSONObject m = null;
    try { m = p.optJSONObject("month"); } catch (Exception ignored) {}
    if (m != null) {
      v.setTextViewText(R.id.mw_head, RakHomeWidgetProvider.text(m, "label", "월간 달력"));
      // v1.2.7: 긴 기간 일정(15일+) 배지 — 없으면 숨긴다
      String period = RakHomeWidgetProvider.text(m, "periodBadge", "");
      v.setTextViewText(R.id.mw_period, period);
      v.setViewVisibility(R.id.mw_period, period.isEmpty() ? View.GONE : View.VISIBLE);
      // v1.2.7: 5/6행 최적화 — 뒤쪽 주가 전부 다른 달이면 rows 가 5(또는 4)
      int rows = m.optInt("rows", ROWS);
      if (rows < 4) rows = 4;
      if (rows > ROWS) rows = ROWS;
      for (int r = 0; r < ROWS; r++) {
        v.setViewVisibility(ROW_IDS[r], r < rows ? View.VISIBLE : View.GONE);
      }
      JSONArray days = null;
      try { days = m.optJSONArray("days"); } catch (Exception ignored) {}
      for (int i = 0; i < CELLS; i++) {
        JSONObject d = null;
        if (days != null && i < days.length()) { try { d = days.optJSONObject(i); } catch (Exception ignored) {} }
        if (d == null) {
          v.setTextViewText(DAY_IDS[i], "");
          v.setTextViewText(CHIP_IDS[i], "");
          v.setInt(DAY_IDS[i], "setBackgroundResource", 0);
          continue;
        }
        v.setTextViewText(DAY_IDS[i], String.valueOf(d.optInt("d", 0)));
        boolean isToday = d.optBoolean("isToday", false);
        boolean inMonth = d.optBoolean("inMonth", true);
        boolean isSun = d.optBoolean("isSun", false);
        boolean isSat = d.optBoolean("isSat", false);
        if (isToday) {
          v.setInt(DAY_IDS[i], "setBackgroundResource", todayDrawable(dark, emerald));
          v.setTextColor(DAY_IDS[i], todayInk);
        } else {
          v.setInt(DAY_IDS[i], "setBackgroundResource", 0);
          v.setTextColor(DAY_IDS[i], !inMonth ? muted : isSun ? sun : isSat ? sat : ink);
        }
        // v1.2.8: 초단축 일정 칩 — 소유자 색은 글자색으로, 2~14일 연속 일정은 시작 칸 라벨 + 이어지는 칸은 색 밴드 배경
        String span = "";
        try { span = d.optString("span", ""); } catch (Exception ignored) {}
        if (span == null) span = "";
        String chip = "";
        try { chip = d.optString("chipText", ""); } catch (Exception ignored) {}
        if (chip == null) chip = "";
        if (chip.isEmpty() && d.optBoolean("hasEvent", false) && span.isEmpty()) chip = "•";
        String owner = "";
        try { owner = d.optString("owner", ""); } catch (Exception ignored) {}
        if (owner == null) owner = "";
        int ownerCol = RakHomeWidgetProvider.ownerColor(owner, dark);
        if (!span.isEmpty() && !owner.isEmpty()) {
          int band = (ownerCol & 0x00FFFFFF) | 0x73000000; // v1.2.8 사후검수: 밴드 45% 불투명(회색으로 보이지 않고 소유자 색이 드러나게)
          v.setInt(CHIP_IDS[i], "setBackgroundColor", band);
        } else {
          v.setInt(CHIP_IDS[i], "setBackgroundColor", 0);
        }
        String chipShown = "cont".equals(span) ? "" : chip;
        if (!chipShown.isEmpty() && !owner.isEmpty() && !"•".equals(chipShown)) {
          try {
            // v1.2.9: 연속 일정 밴드 위 라벨은 더 진한 밴드 전용 글자색, 단발 칩은 소유자 색 그대로
            int chipCol = !span.isEmpty() ? RakHomeWidgetProvider.ownerBandTextColor(owner, dark) : ownerCol;
            SpannableString ss = new SpannableString(chipShown);
            ss.setSpan(new ForegroundColorSpan(chipCol), 0, chipShown.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            v.setCharSequence(CHIP_IDS[i], "setText", ss);
          } catch (Exception ex) {
            v.setTextViewText(CHIP_IDS[i], chipShown);
          }
        } else {
          v.setTextViewText(CHIP_IDS[i], chipShown);
          try { v.setTextColor(CHIP_IDS[i], inMonth ? rowInk : muted); } catch (Exception ignored) {}
        }
      }
      JSONArray evs = null;
      try { evs = m.optJSONArray("weekEvents"); } catch (Exception ignored) {}
      // v1.2.8: 6행 월은 이번 주 목록을 숨겨(0줄) 달력 칸을 키운다 · 5행 월 3줄 · 4행 월 5줄
      int weekMax = rows == 6 ? 0 : rows == 5 ? 3 : 5;
      try { v.setViewVisibility(R.id.mw_week_head, weekMax > 0 ? View.VISIBLE : View.GONE); } catch (Exception ignored) {}
      int n = (weekMax == 0 || evs == null) ? 0 : Math.min(weekMax, evs.length());
      for (int i = 0; i < 6; i++) {
        JSONObject e = null;
        if (i < n) { try { e = evs.optJSONObject(i); } catch (Exception ignored) {} }
        if (e == null) {
          v.setViewVisibility(EV_IDS[i], View.GONE);
          continue;
        }
        v.setViewVisibility(EV_IDS[i], View.VISIBLE);
        v.setTextColor(EV_IDS[i], ink);
        String line = (RakHomeWidgetProvider.text(e, "dateLabel", "") + " " + RakHomeWidgetProvider.text(e, "title", "")).trim();
        String time = RakHomeWidgetProvider.text(e, "time", "");
        if (!time.isEmpty()) line = (line + " " + time).trim();
        v.setTextViewText(EV_IDS[i], line);
      }
      v.setViewVisibility(R.id.mw_week_empty, (weekMax > 0 && n == 0) ? View.VISIBLE : View.GONE);
    }
    v.setTextViewText(R.id.mw_foot, RakHomeWidgetProvider.text(p, "scheduleFoot", "오늘 지출 — · 남은 생활비 —원"));
    return v;
  }

  /** 오늘 날짜 알약 배경 — 테마(라이트/다크) × 포인트 색(코랄/에메랄드) */
  public static int todayDrawable(boolean dark, boolean emerald) {
    if (emerald) return dark ? R.drawable.widget_today_emerald_dark : R.drawable.widget_today_emerald_light;
    return dark ? R.drawable.widget_today_coral_dark : R.drawable.widget_today_coral_light;
  }

  /** '+ 빠른 입력' → MainActivity 를 rakhom://quick-add 로 열어 지출/수입 추가 시트를 바로 띄운다. */
  private static void attachQuickAddClick(Context ctx, RemoteViews v) {
    try {
      Intent i = new Intent(ctx, MainActivity.class);
      i.setAction(Intent.ACTION_VIEW);
      i.setData(Uri.parse(RakHomeScheduleWidgetProvider.QUICK_ADD_URI));
      i.putExtra(RakHomeScheduleWidgetProvider.EXTRA_QUICK_ADD, true);
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
        ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        : PendingIntent.FLAG_UPDATE_CURRENT;
      PendingIntent pi = PendingIntent.getActivity(ctx, 7251, i, flags);
      v.setOnClickPendingIntent(R.id.mw_quick, pi);
    } catch (Exception ignored) {}
  }
}
