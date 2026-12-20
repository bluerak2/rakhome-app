// 홈 화면 위젯 스냅샷 생성 — Android 네이티브 위젯(v1.2.2) · iOS 단축어·Scriptable 대안용 JSON
import { todayKST, addDays, parseDate, ddayInfo, fmtWon, weekdayKR, prettyDate, diffDays, memberName } from './util.js';
import { getHomeSummary, getUpcoming, getLeaveSummary, getCareSummary } from './engine.js';
import { computeCycleAnalysis } from './cycle.js';
import { LEAVE_KIND_LABEL } from './engine.js';

// 위젯 한 줄용 컴팩트 제목 — 연도 접두를 떼고 'M월 …'로, 꼬리 말은 짧게 (예: '2026-11 관리비 납부' → '11월 관리비')
// 앱 내 미리보기(widgets.js)와 Android 네이티브 위젯(widget-sync.js)이 같은 함수를 쓴다.
export function compactWidgetTitle(title) {
  let t = String(title == null ? '' : title).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = t.replace(/^(\d{4})[-.](\d{1,2})\s*/, (_, y, m) => `${Number(m)}월 `);
  t = t.replace(/^\d{4}년\s*(\d{1,2})월\s*/, (_, m) => `${Number(m)}월 `);
  t = t.replace(/\s*납부$/, '');
  t = t.replace(/\s*자동이체$/, '');
  t = t.replace(/\s*만기·갱신$/, ' 만기');
  t = t.replace(/\s*해지 예정$/, ' 해지');
  // v1.2.3: 끝의 (YYYY-MM-DD) 날짜 꼬리 · '확인' · 휴직 '종료/시작' 꼬리 정리 (예: '본인 질병휴직 종료 확인 (2027-02-28)' → '본인 질병휴직')
  t = t.replace(/\s*\(\d{4}[-.]\d{1,2}[-.]\d{1,2}\)\s*$/, '');
  t = t.replace(/\s*확인$/, '');
  t = t.replace(/\s*(종료|시작)$/, '');
  return t.trim();
}

// v1.2.5 — 위젯 D-day 목록 중복 판정용 키: 앞의 소유자 표기(표시 이름·본인·아내·공동)를 떼고 공백을 정리한다.
//  예) '본인 질병휴직' · '(표시 이름) 질병휴직' → 둘 다 '질병휴직' (휴직 종료일과 '종료 확인' 리마인더가 같은 날 두 줄로 보이던 문제)
//  ※ 이 키는 중복 판정에만 쓰고 화면에 보여 줄 제목은 compactWidgetTitle() 결과를 그대로 쓴다.
export function widgetDedupeTitle(title, profile) {
  const orig = String(title == null ? '' : title).replace(/\s+/g, ' ').trim();
  if (!orig) return '';
  const owners = [memberName(profile, 'me'), memberName(profile, 'wife'), '본인', '아내', '공동']
    .map(x => String(x || '').trim()).filter(Boolean)
    .sort((a, b) => b.length - a.length);
  let t = orig;
  for (const n of owners) {
    if (t === n) { t = ''; break; }
    if (t.startsWith(n + ' ')) { t = t.slice(n.length + 1).trim(); break; }
  }
  return t || orig;
}

// v1.2.6 — 4×4 '월간 달력 + 이번 주' 위젯용 데이터.
//  · days: 6행 × 7열 = 42칸(일요일 시작) — { d, inMonth, isToday, hasEvent, isSun, isSat }
//  · weekEvents: 이번 주(일~토 7일, 오늘 포함) 실제 일정 — [{ date, dateLabel: '12/21 (월)', title }] 최대 6건
//  · 일정 있는 날 점은 완료되지 않은 state.events 기준, 이번 주 목록도 같은 기준(날짜·시간 순).
export const WIDGET_WEEK_MAX = 6;
export function buildWidgetMonth(state, today) {
  const t = today || todayKST();
  const base = parseDate(t) || parseDate('2026-12-20');
  const y = base.getUTCFullYear();
  const m = base.getUTCMonth() + 1;
  const monthStr = `${y}-${String(m).padStart(2, '0')}`;
  const label = `${y}년 ${m}월`;
  const first = parseDate(`${monthStr}-01`);
  const firstDow = first ? first.getUTCDay() : 0; // 0=일요일
  const gridStart = addDays(`${monthStr}-01`, -firstDow);
  const active = ((state && state.events) || []).filter(e => e && e.date && !e.done);
  const eventDates = new Set(active.map(e => String(e.date).slice(0, 10)));
  const days = [];
  for (let i = 0; i < 42; i++) {
    const ds = addDays(gridStart, i);
    const dt = parseDate(ds);
    const dow = dt ? dt.getUTCDay() : 0;
    const inMonth = ds.slice(0, 7) === monthStr;
    days.push({
      d: dt ? dt.getUTCDate() : 0,
      inMonth,
      isToday: ds === t,
      hasEvent: inMonth && eventDates.has(ds),
      isSun: dow === 0,
      isSat: dow === 6,
    });
  }
  // 이번 주 = 오늘이 속한 일요일~토요일 7일
  const todayDow = parseDate(t) ? parseDate(t).getUTCDay() : 0;
  const weekStart = addDays(t, -todayDow);
  const weekEnd = addDays(weekStart, 6);
  const inWeek = active
    .filter(e => { const ds = String(e.date).slice(0, 10); return ds >= weekStart && ds <= weekEnd; })
    .sort((a, b) => `${String(a.date).slice(0, 10)} ${a.time || '99:99'}`.localeCompare(`${String(b.date).slice(0, 10)} ${b.time || '99:99'}`));
  const weekEvents = [];
  const seen = new Set();
  for (const e of inWeek) {
    const ds = String(e.date).slice(0, 10);
    const title = compactWidgetTitle(e.title);
    if (!title) continue;
    const key = `${ds}|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const dt = parseDate(ds);
    const dateLabel = dt ? `${dt.getUTCMonth() + 1}/${dt.getUTCDate()} (${weekdayKR(ds)})` : ds;
    weekEvents.push({ date: ds, dateLabel, title });
    if (weekEvents.length >= WIDGET_WEEK_MAX) break;
  }
  return { year: y, month: m, label, days, weekStart, weekEnd, weekEvents };
}

export function buildWidgetSnapshot(state) {
  const today = todayKST();
  const hs = getHomeSummary(state);
  const ups = getUpcoming(state, today);
  const days = [];
  for (let i = 0; i < 4; i++) {
    const ds = addDays(today, i);
    const items = [];
    for (const e of state.events) if (e.date === ds && !e.done) items.push({ kind: 'event', title: compactWidgetTitle(e.title), time: e.time || null, owner: e.owner || 'shared' });
    for (const l of (state.leave_periods || [])) {
      if (l.start_date === ds) items.push({ kind: 'leave', title: `${memberName(state.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 시작` });
      if (l.end_date === ds) items.push({ kind: 'leave', title: `${memberName(state.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 종료` });
    }
    for (const u of ups) if (u.date === ds && ['bill', 'payment', 'maturity', 'cancel', 'expiry'].includes(u.type)) items.push({ kind: u.type, title: compactWidgetTitle(u.title) });
    days.push({ date: ds, label: i === 0 ? '오늘' : i === 1 ? '내일' : weekdayKR(ds), items: items.slice(0, 3), more: Math.max(0, items.length - 3) });
  }
  // 임박 D-day (관리비·휴직·소비기한·생리/가임기·케어)
  const urgent = [];
  for (const u of ups) {
    if (u.noDate) continue;
    if (!u.dday) continue;
    if (u.dday.days < 0 || u.dday.days > 21) continue;
    if (['payment', 'maturity', 'cancel', 'bill', 'leave', 'expiry', 'care', 'edd'].includes(u.type)) urgent.push({ type: u.type, title: compactWidgetTitle(u.title), date: u.date, label: u.dday.label, days: u.dday.days });
  }
  const cyc = state.cycles || { periods: [], pills: [], ovulations: [], luteal: 14 };
  const an = computeCycleAnalysis({ periods: cyc.periods, pills: cyc.pills, ovulations: cyc.ovulations, luteal: cyc.luteal, today });
  const cycle = [];
  if (an.pill && an.pill.active) cycle.push({ type: 'pill', title: `피임약 ${an.pill.phase} ${an.pill.dayInPack}일차`, date: an.pill.nextPackDate || null, days: an.pill.nextPackDate ? diffDays(today, an.pill.nextPackDate) : null });
  else if (an.recordCount) {
    if (an.nextStart) cycle.push({ type: 'period', title: an.overdueDays != null ? `생리 지연 ${an.overdueDays}일` : '다음 생리 예정', date: an.nextStart, days: diffDays(today, an.nextStart), label: an.overdueDays != null ? `D+${an.overdueDays}` : `D-${diffDays(today, an.nextStart)}` });
    if (an.fertileStart && an.fertileEnd && an.fertileEnd >= today) cycle.push({ type: 'fertile', title: '가임기', date: an.fertileStart, days: diffDays(today, an.fertileStart), label: today >= an.fertileStart ? '기간 중' : `D-${diffDays(today, an.fertileStart)}` });
    if (an.ovulationDate) cycle.push({ type: 'ovulation', title: an.ovulationSource === 'confirmed' ? '배란 확인' : '배란 예정', date: an.ovulationDate, days: diffDays(today, an.ovulationDate), label: `D-${diffDays(today, an.ovulationDate)}` });
  }
  for (const c of cycle) urgent.push({ ...c, label: c.label || `D-${c.days}` });
  urgent.sort((a, b) => (a.days == null ? 99 : a.days) - (b.days == null ? 99 : b.days));

  return {
    schema: 'rakhome-widget-snapshot-v1',
    app: '락홈',
    generated_at: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16),
    theme: { mode: state.settings.theme || 'light', accent: state.settings.accent === 'emerald' ? 'emerald' : 'coral', styles: ['transparent', 'light', 'dark'] },
    privacy_note: '이 파일은 기기에서 만들어지며, 내보내기를 누를 때만 저장돼요.',
    widgets: {
      upcoming_4x2: {
        size: '4x2', title: '락홈 · 다가오는 4일', days,
        today_spent: hs.sums.byDay[today] ? hs.sums.byDay[today].exp : 0,
        remaining_living: hs.remaining, living_budget: hs.livingBudget, quick_add: ['+ 일정', '+ 지출'],
      },
      budget_2x2: {
        size: '2x2', title: '이번 달 남은 생활비', remaining_living: hs.remaining, living_budget: hs.livingBudget,
        spent: hs.livingSpent, pct: Math.round(hs.livingPct), days_left: hs.leftDays, per_day: hs.perDay,
      },
      dday_2x2: { size: '2x2', title: '임박 D-day', items: urgent.slice(0, 5) },
      month_4x4: { size: '4x4', title: '락홈 · 월간 달력', ...buildWidgetMonth(state, today) },
    },
  };
}
