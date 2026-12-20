// 홈 화면 위젯 스냅샷 생성 — 추후 Android Capacitor APK 래핑 위젯 / iOS 단축어·Scriptable 대안용 JSON
import { todayKST, addDays, ddayInfo, fmtWon, weekdayKR, prettyDate, diffDays, memberName } from './util.js';
import { getHomeSummary, getUpcoming, getLeaveSummary, getCareSummary } from './engine.js';
import { computeCycleAnalysis } from './cycle.js';
import { LEAVE_KIND_LABEL } from './engine.js';

export function buildWidgetSnapshot(state) {
  const today = todayKST();
  const hs = getHomeSummary(state);
  const ups = getUpcoming(state, today);
  const days = [];
  for (let i = 0; i < 4; i++) {
    const ds = addDays(today, i);
    const items = [];
    for (const e of state.events) if (e.date === ds && !e.done) items.push({ kind: 'event', title: e.title, time: e.time || null, owner: e.owner || 'shared' });
    for (const l of (state.leave_periods || [])) {
      if (l.start_date === ds) items.push({ kind: 'leave', title: `${memberName(state.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 시작` });
      if (l.end_date === ds) items.push({ kind: 'leave', title: `${memberName(state.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 종료` });
    }
    for (const u of ups) if (u.date === ds && ['bill', 'payment', 'maturity', 'cancel', 'expiry'].includes(u.type)) items.push({ kind: u.type, title: u.title });
    days.push({ date: ds, label: i === 0 ? '오늘' : i === 1 ? '내일' : weekdayKR(ds), items: items.slice(0, 3), more: Math.max(0, items.length - 3) });
  }
  // 임박 D-day (관리비·휴직·소비기한·생리/가임기·케어)
  const urgent = [];
  for (const u of ups) {
    if (u.noDate) continue;
    if (!u.dday) continue;
    if (u.dday.days < 0 || u.dday.days > 21) continue;
    if (['payment', 'maturity', 'cancel', 'bill', 'leave', 'expiry', 'care', 'edd'].includes(u.type)) urgent.push({ type: u.type, title: u.title, date: u.date, label: u.dday.label, days: u.dday.days });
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
    privacy_note: '이 스냅샷은 기기에서 생성되며, 공유·내보내기를 누를 때만 파일로 저장됩니다.',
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
    },
  };
}
