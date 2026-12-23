// ② 캘린더 · 가계부 (통합) — 요약 바 · 필터 4 · 3단 슬롯 달력 · 상세 패널 · 통계 드릴다운 · 관리비 분석
import {
  esc, fmtWon, fmtMan, fmtCellAmount, fmtSignedMan, todayKST, currentMonthKST, prettyDate, weekdayKR,
  monthRange, addMonths, monthOf, parseDate, diffDays, ddayInfo, fmtDateUTC, uid, numOrNull, textOrNull, fmtPct,
  memberName, ownerName, processImageSquare, isLikelyImageFile, photoErrorMessage, dateInputHTML, timeInputHTML, enableDragSort, reorderSubset,
  addDays, eventSpanDays, eventCovers, eventEndDate, HOLIDAYS,
} from './util.js';
import { renderPolaroid, exportPolaroidPng } from './polaroid.js';
import {
  getTxSums, getMonthIncome, getLivingBudget, getActivePlan, getUpcoming, getNextRobotRun,
  catById, categoryLabel, ensureCategory, monthlyAmount,
  isRecurringEntryDone, isBillPaid, syncBillFromEvent,
} from './engine.js';
import { openSheet, closeSheet, toast, confirmSheet } from './ui.js';
import { KEYWORD_ALIASES, GROUP_KEYWORDS, KEYWORD_SUB_FILTERS } from './categories.js';
import { openScanModal } from './scan.js';
import { openBenefitsSheet } from './views-extra.js';
import { computeCycleAnalysis, cycleCalendarMap } from './cycle.js';
import { LEAVE_KIND_LABEL } from './engine.js';
import { compactCalendarChipTitle, LONG_PERIOD_MIN_DAYS, leaveSpanDays, longLeaveBadges, isMultiDayEvent, isLongEvent, longEventBadges } from './widgets.js';

export { HOLIDAYS } from './util.js';

let statsSeg = 'expense'; // 지출 | transfer | income
enableDragSort('day-events', (ids) => {
  const st = window.__rakhome && window.__rakhome.store; if (!st) return;
  st.state.events = reorderSubset(st.state.events || [], ids);
  st.save('event-order');
});
let statsOpen = false;
let selGroup = null; // {type, group}
let selGroupOpen = null;
// v1.2.12: 기능 찾기의 '월 통계' 결과에서 통계 카드를 펼친 채로 달력 탭을 연다
export function setCalendarStatsOpen(v) { statsOpen = !!v; selGroup = null; }

const OWNER_CLASS = { me: 'me', wife: 'wife', shared: 'shared' };
const FILTER_LABEL = { all: '전체', event: '일정', ledger: '가계부', plan: '예정' };

// 날짜별 추억(폴라로이드 사진·일기)
function memoriesByDay(state, month) {
  const map = {};
  for (const m of (state.memories || [])) {
    if (monthOf(m.date) !== month) continue;
    (map[m.date] = map[m.date] || []).push(m);
  }
  return map;
}

function catType(kind) { return kind === 'income' ? 'income' : kind === 'transfer' ? 'transfer' : 'expense'; }

// 날짜별 예정(구독·이체·케어) 목록
function planItemsByDay(state, month) {
  const map = {};
  const add = (date, label, cls) => {
    if (!date || monthOf(date) !== month) return;
    (map[date] = map[date] || []).push({ label, cls });
  };
  const { days } = monthRange(month);
  // v1.2.11: 홈 '임박' 시트에서 완료 체크된 결제일·만기·해지·관리비는 달력 '예정' 칩에서도 즉시 빠진다
  for (const r of state.recurring) {
    if (r.status === 'canceled') continue;
    if (r.status === 'active' && r.pay_day) {
      const d = Math.min(r.pay_day, days);
      const payDate = `${month}-${String(d).padStart(2, '0')}`;
      if (!isRecurringEntryDone(r, 'payment', payDate)) add(payDate, `${r.name} 결제`, 'plan');
    }
    if (r.status === 'active' && r.due_date && !isRecurringEntryDone(r, 'maturity', r.due_date)) add(r.due_date, `${r.name} 만기·갱신`, 'plan');
    const sub = state.subscriptions[r.id];
    if (r.status === 'cancel_planned' && sub && sub.cancel_effective_on && !isRecurringEntryDone(r, 'cancel', sub.cancel_effective_on)) add(sub.cancel_effective_on, `${r.name} 해지`, 'plan');
  }
  for (const c of state.consumables) if (c.care_type !== 'stock' && c.next_due_on) add(c.next_due_on, `${c.name} ${c.care_type === 'fabric' ? '세탁' : '교체'}`, 'plan');
  for (const ap of state.appliances) {
    if (ap.status !== 'active') continue;
    for (const tk of (ap.tasks || [])) if (tk.next_due_on) add(tk.next_due_on, `${ap.kind} ${tk.name}`, 'plan');
  }
  for (const hc of state.home_care) if (hc.next_due_on) add(hc.next_due_on, `${hc.group_name} ${hc.name}`, 'plan');
  for (const b of state.utility_bills) if (b.due_date && !isBillPaid(state, b)) add(b.due_date, `${b.billing_month} 관리비 납부`, 'plan');
  for (const r of state.reminders) if (!r.done && r.due_date && r.kind !== 'benefit' && r.kind !== 'season') add(r.due_date, r.title, 'plan');
  if (state.profile.child_stage === 'pregnant' && state.profile.expected_due_date) add(state.profile.expected_due_date, '출산예정일', 'plan');
  // 로봇청소기 자동 청소 루틴 (활성)
  const { start } = monthRange(month);
  for (const rt of state.robot_routines) {
    if (!rt.is_active || !Array.isArray(rt.days_of_week)) continue;
    const ap = state.appliances.find(a => a.id === rt.appliance_id);
    if (ap && ap.status !== 'active') continue;
    for (let d = 1; d <= days; d++) {
      const ds = `${month}-${String(d).padStart(2, '0')}`;
      const dt = parseDate(ds);
      if (dt && rt.days_of_week.includes(dt.getUTCDay())) add(ds, `자동 청소 ${rt.run_time || ''}`, 'robot');
    }
  }
  return map;
}

function eventsByDay(state, month) {
  // v1.2.8 — 연속 일정은 기간의 모든 날짜에 들어간다(칸에서는 2~14일은 바, 15일+는 배지/시작·끝 칩)
  const map = {};
  for (const ev of (state.events || [])) {
    if (!ev || !ev.date) continue;
    // v1.2.11: 완료 체크된 일정은 달력 칸(칩·바·긴 기간 배지)에서 빠진다 — 상세 패널에는 취소선으로 남는다
    if (ev.done) continue;
    const end = eventEndDate(ev);
    if (eventSpanDays(ev) === 1) {
      if (monthOf(ev.date) === month) (map[ev.date] = map[ev.date] || []).push(ev);
      continue;
    }
    let ds = ev.date;
    for (let guard = 0; guard < 400 && ds && ds <= end; guard++) {
      if (monthOf(ds) === month) (map[ds] = map[ds] || []).push(ev);
      ds = addDays(ds, 1);
    }
  }
  return map;
}

// v1.2.7 — 기간 일정을 길이로 나눈다: 긴 기간(15일+)은 칸에 매일 반복하지 않고 달력 위 1줄 슬림 배지로,
//  짧은 다일(2~14일)은 시작일 칸에만 칩 + 이어지는 날 칸 아래 얇은 선, 단발은 칸 안 텍스트 칩으로.
function leaveLayout(state, month, today) {
  const { days } = monthRange(month);
  const mStart = `${month}-01`, mEnd = `${month}-${String(days).padStart(2, '0')}`;
  const out = { longStart: {}, longEnd: {}, shortStart: {}, shortEnd: {}, shortCover: {}, hasLeave: false, longBadges: [] };
  for (const l of (state.leave_periods || [])) {
    if (!l || (!l.start_date && !l.end_date)) continue;
    const s = l.start_date || '0000-01-01';
    const e = l.end_date || '9999-12-31';
    if (s > mEnd || e < mStart) continue;
    out.hasLeave = true;
    const label = LEAVE_KIND_LABEL[l.kind] || '휴직';
    const memberLabel = memberName(state.profile, l.member);
    const item = { id: l.id, member: l.member, kind: l.kind, label, memberLabel, start_date: l.start_date, end_date: l.end_date };
    if (leaveSpanDays(l) >= LONG_PERIOD_MIN_DAYS) {
      if (l.start_date && monthOf(l.start_date) === month) (out.longStart[l.start_date] = out.longStart[l.start_date] || []).push(item);
      if (l.end_date && monthOf(l.end_date) === month) (out.longEnd[l.end_date] = out.longEnd[l.end_date] || []).push(item);
      continue;
    }
    if (l.start_date && l.end_date && l.end_date > l.start_date) {
      if (monthOf(l.start_date) === month) (out.shortStart[l.start_date] = out.shortStart[l.start_date] || []).push(item);
      if (monthOf(l.end_date) === month) (out.shortEnd[l.end_date] = out.shortEnd[l.end_date] || []).push(item);
      for (let d = 1; d <= days; d++) {
        const ds = `${month}-${String(d).padStart(2, '0')}`;
        if (ds >= l.start_date && ds <= l.end_date) (out.shortCover[ds] = out.shortCover[ds] || []).push(item);
      }
    } else {
      const ds = l.start_date || l.end_date;
      if (ds && monthOf(ds) === month) (out.shortStart[ds] = out.shortStart[ds] || []).push(item);
    }
  }
  out.longBadges = longLeaveBadges(state, today, month);
  return out;
}
function leaveCovering(state, date) {
  return (state.leave_periods || []).filter(l => {
    if (!l.start_date && !l.end_date) return false;
    if (l.start_date && date < l.start_date) return false;
    if (l.end_date && date > l.end_date) return false;
    return true;
  });
}

// v1.2.7 — 달력 칸 텍스트 칩 목록.
//  우선순위: 1) 예정(결제·만기)과 시간 있는 일정 → 2) 시간 없는 단발 일정·휴직 시작/끝 → 3) 짧은 다일 일정.
//  같은 순위 안에서는 시간순, 다음으로 소유자 순서(공동 → 나 → 배우자).
//  긴 기간(15일+) 일정은 진행 중인 날짜에 칩을 반복하지 않는다 (상단 슬림 배지가 담당).
export function calendarChipItems(state, date, data) {
  const { evMap, planMap, filter, leaveLayout: ll, profile, evLongStart, evLongEnd } = data;
  const items = [];
  const seen = new Set();
  const add = (it) => {
    const key = String(it.title || '').replace(/\s+/g, '');
    if (!key || seen.has(key)) return;
    seen.add(key);
    items.push(it);
  };
  const ownerRank = { shared: 0, me: 1, wife: 2 };
  if (filter === 'all' || filter === 'plan') {
    for (const p of (planMap[date] || [])) {
      if (p.cls !== 'plan') continue;
      add({ kind: 'plan', cls: 'plan', rank: 0, time: '', ownerRank: 0, title: compactCalendarChipTitle(p.label, profile, 4) || '예정', full: p.label });
    }
  }
  if (filter === 'all' || filter === 'event') {
    const evs = (evMap[date] || []).slice().sort((a, b) => {
      const ta = a.time ? String(a.time) : '99:99', tb = b.time ? String(b.time) : '99:99';
      return ta.localeCompare(tb) || (ownerRank[a.owner] ?? 1) - (ownerRank[b.owner] ?? 1);
    });
    for (const ev of evs) {
      // v1.2.8: 2~14일 연속 일정은 아래 '연속 바'가 그리고, 15일 이상 긴 기간은 아래 시작/끝 칩으로만 표시한다
      if (isMultiDayEvent(ev) || isLongEvent(ev)) continue;
      add({ kind: 'event', cls: OWNER_CLASS[ev.owner] || 'shared', rank: ev.time ? 0 : 1, time: ev.time || '', ownerRank: ownerRank[ev.owner] ?? 1, title: compactCalendarChipTitle(ev.title, profile, 4), full: ev.title, timed: !!ev.time });
    }
    for (const l of (ll.longStart[date] || [])) add({ kind: 'leave', cls: 'leave', rank: 1, time: '', ownerRank: 0, title: '휴직 시작', full: `${l.memberLabel} ${l.label} 시작` });
    for (const l of (ll.longEnd[date] || [])) add({ kind: 'leave', cls: 'leave', rank: 1, time: '', ownerRank: 0, title: '휴직 끝', full: `${l.memberLabel} ${l.label} 종료` });
    for (const l of (ll.shortStart[date] || [])) add({ kind: 'leave', cls: 'leave', rank: 2, time: '', ownerRank: 0, title: compactCalendarChipTitle(l.label, profile, 4) || '휴직', full: `${l.memberLabel} ${l.label} 시작` });
    // v1.2.8: 15일 이상 긴 기간 일정(휴직과 같은 규칙) — 시작일·종료일 칸에만 짧은 칩
    for (const e of ((evLongStart || {})[date] || [])) add({ kind: 'event', cls: OWNER_CLASS[e.owner] || 'shared', rank: 1, time: '', ownerRank: ownerRank[e.owner] ?? 1, title: compactCalendarChipTitle(e.title, profile, 4) || '시작', full: `${e.title} 시작` });
    for (const e of ((evLongEnd || {})[date] || [])) add({ kind: 'event', cls: OWNER_CLASS[e.owner] || 'shared', rank: 1, time: '', ownerRank: ownerRank[e.owner] ?? 1, title: '끝', full: `${e.title} 종료` });
  }
  // 예정은 시간 있는 일정과 같은 우선순위(0)이되 시간 있는 일정 뒤에 — time '99:99' 처리
  items.sort((a, b) => a.rank - b.rank || String(a.time || '99:98').localeCompare(String(b.time || '99:98')) || a.ownerRank - b.ownerRank);
  return items;
}

// v1.2.8 — 연속(2~14일) 일정 바: 한 칸 안의 조그만 조각이지만 칸 여백+간격을 넘어 이어져 한 줄 띠처럼 보인다.
//  · 시작 칸과 주 첫 칸(col 0)에만 제목 라벨, 중간/끝 칸은 색 띠만
//  · 같은 칸에 바가 있으면 바가 항상 첫 줄(들)을 차지한다
export function calendarBarItems(state, date, data) {
  const { evMap, filter, profile } = data;
  if (filter !== 'all' && filter !== 'event') return [];
  const col = (data.colMap && data.colMap[date] != null) ? data.colMap[date] : 0;
  const ownerRank = { shared: 0, me: 1, wife: 2 };
  const list = (evMap[date] || []).filter(ev => isMultiDayEvent(ev)).slice().sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) || (ownerRank[a.owner] ?? 1) - (ownerRank[b.owner] ?? 1) || String(a.title || '').localeCompare(String(b.title || '')));
  return list.slice(0, 2).map(ev => {
    const end = eventEndDate(ev);
    const label = ev.date === date || col === 0;
    return {
      id: ev.id,
      cls: OWNER_CLASS[ev.owner] || 'shared',
      label,
      text: label ? (compactCalendarChipTitle(ev.title, profile, 4) || '일정') : '',
      title: `${ev.title} (${String(ev.date).slice(5).replace('-', '/')}~${String(end).slice(5).replace('-', '/')}, ${eventSpanDays(ev)}일)`,
      leftCont: date > ev.date && col > 0,
      rightCont: date < end && col < 6,
    };
  });
}

function renderCalendarCell(state, date, inMonth, today, data) {
  const { sums, evMap, planMap, filter, selected, leaveLayout: ll, cycleMap, showCycle, memMap } = data;
  const dnum = +date.slice(8, 10);
  const dt = parseDate(date);
  const dow = dt ? dt.getUTCDay() : 0;
  const hol = HOLIDAYS[date];
  const isToday = date === today;
  const isSel = date === selected;
  const evs = evMap[date] || [];
  const plans = planMap[date] || [];
  const lStart = (ll.longStart[date] || []).length + (ll.shortStart[date] || []).length;
  const lEnd = (ll.longEnd[date] || []).length + (ll.shortEnd[date] || []).length;
  const lCover = ll.shortCover[date] || [];
  const cyc = showCycle ? (cycleMap[date] || []) : [];
  const day = sums.byDay[date] || { exp: 0, inc: 0, count: 0 };
  const dots = [];
  // v1.2.1: 같은 종류의 점은 하나로 합친다(색+종류 1개씩)
  // v1.2.8: 일정·예정·휴직은 칸의 칩/연속 바로 표시되므로 날짜 옆 점을 중복으로 찍지 않는다 — 점은 칩/바로 표시되지 않는 주기·관계일·추억만
  const addDot = (cls, label = '') => { if (!dots.some(d => d.cls === cls)) dots.push({ cls, label }); };
  if (memMap && memMap[date] && memMap[date].length) addDot('memory', '추억');
  if (cyc.some(c => c.type === 'intimacy')) addDot('intimacy', '관계일');
  if (cyc.some(c => c.type === 'period') || cyc.some(c => c.type === 'predicted')) addDot('cycle');
  else if (cyc.some(c => c.type === 'ovulation' || c.type === 'ovulation_confirmed')) addDot('ovul');
  else if (cyc.some(c => c.type === 'fertile')) addDot('fertile');
  if (cyc.some(c => c.type === 'pill_day' || c.type === 'pill_off')) addDot('pill');
  // 최대 4개 점 (관계일 하트 점이 우선 포함되도록 상한을 조정)
  const dotsHTML = dots.length ? `<span class="cal-dots">${dots.slice(0, 4).map(d => `<span class="dot ${d.cls}"${d.label ? ` aria-label="${d.label}"` : ''}></span>`).join('')}${dots.length > 4 ? `<span class="cal-more-x" aria-label="외 ${dots.length - 4}개">+${dots.length - 4}</span>` : ''}</span>` : '';
  // v1.2.8: 연속(2~14일) 일정 바 — 칸마다 같은 슬롯에 조각을 놓고 좌우 여백+칸 간격을 넘어 이어 붙인다
  const bars = calendarBarItems(state, date, data);
  const barsHTML = bars.map(b => `<span class="cal-bar ${b.cls}${b.leftCont ? ' bl' : ''}${b.rightCont ? ' br' : ''}${b.label ? '' : ' n'}" title="${esc(b.title)}">${b.label ? esc(b.text) : ''}</span>`).join('');
  // v1.2.7: 칸 안 텍스트 칩 — 최대 2자리. 3개 이상이면 1개 칩 + '+N' (나머지 개수)
  // v1.2.8: 바가 있으면 바가 첫 줄(들)을 먼저 차지하고 남은 줄 수만큼만 칩을 보여 준다
  let chipsHTML = '';
  if (filter !== 'ledger') {
    const items = calendarChipItems(state, date, data);
    let shown = [], rest = 0;
    if (bars.length === 0) {
      shown = items.length <= 2 ? items : items.slice(0, 1);
      rest = items.length - shown.length;
    } else if (bars.length === 1) {
      shown = items.slice(0, 1);
      rest = items.length - shown.length;
    } else {
      shown = [];
      rest = items.length;
    }
    if (barsHTML || items.length) {
      chipsHTML = `<span class="cal-chips">${barsHTML}${shown.map(it => `<span class="cal-chip ${it.cls}${it.timed ? ' timed' : ''}" title="${esc(it.full || it.title)}">${esc(it.title)}</span>`).join('')}${rest > 0 ? `<span class="cal-more" aria-label="외 ${rest}개">+${rest}</span>` : ''}</span>`;
    }
  } else if (barsHTML) {
    chipsHTML = `<span class="cal-chips">${barsHTML}</span>`;
  }
  // 짧은 다일 일정이 이어지는 날 — 칸 아래 얇은 색 선
  const multiHTML = (lCover.length && (filter === 'all' || filter === 'event')) ? '<span class="cal-multi" aria-hidden="true"></span>' : '';
  let amt = '';
  if (filter === 'all' || filter === 'ledger') {
    if (day.inc > 0 && day.exp > 0) amt = `<div class="cal-amt inc">+</div>`;
    else if (day.inc > 0) amt = `<div class="cal-amt inc">${esc(fmtCellAmount(day.inc))}</div>`;
    else if (day.exp > 0) amt = `<div class="cal-amt exp">${esc(fmtCellAmount(-day.exp))}</div>`;
  } else if (filter === 'plan' && plans.length) {
    amt = `<div class="cal-amt" style="display:flex;justify-content:flex-end"><span class="dot plan"></span></div>`;
  }
  const dcls = `${hol ? 'hol' : dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''}`;
  const cycCls = cyc.some(c => c.type === 'period') ? ' period-day' : cyc.some(c => c.type === 'predicted') ? ' predicted-day' : cyc.some(c => c.type === 'fertile') ? ' fertile-day' : cyc.some(c => c.type === 'ovulation' || c.type === 'ovulation_confirmed') ? ' ovul-day' : '';
  return `<button type="button" class="cal-cell${inMonth ? '' : ' out'}${isToday ? ' today' : ''}${isSel ? ' sel' : ''}${cycCls}" data-act="cal-select" data-date="${date}" aria-label="${esc(date)}${hol ? ' ' + esc(hol) : ''}"${isSel ? ' aria-pressed="true"' : ''}>
    <span class="cal-top"><span class="cal-d ${dcls}">${dnum}</span>${dotsHTML}</span>
    ${chipsHTML}${multiHTML}${amt}
  </button>`;
}

function renderDetail(state, date, sums) {
  const today = todayKST();
  // v1.2.8: 선택한 날짜를 걸쳐 있는 연속 일정도 함께 보여 준다 (날짜순 → 시작일 첫 번째)
  const evs = state.events.filter(e => eventCovers(e, date))
    .sort((a, b) => (a.date === date ? 0 : 1) - (b.date === date ? 0 : 1) || String(a.date).localeCompare(String(b.date)));
  const leaves = leaveCovering(state, date);
  const txs = state.transactions.filter(t => t.entry_date === date).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const memories = (state.memories || []).filter(m => m.date === date);
  const cycState = state.cycles || { periods: [], pills: [], ovulations: [], luteal: 14, intercourse: [] };
  const cycleAn = computeCycleAnalysis({ periods: cycState.periods, pills: cycState.pills, ovulations: cycState.ovulations, luteal: cycState.luteal, today });
  const cycMap = state.settings.show_cycle_layer === false ? {} : cycleCalendarMap(cycleAn, cycState.intercourse || []);
  const cycItems = cycMap[date] || [];
  const cycLabel = { period: '🩸 생리', predicted: '🩸 생리 예정', fertile: '🌱 가임기', ovulation: '🥚 배란 예정', ovulation_confirmed: '🥚 배란 확인', pill_day: '💊 피임약 복용일', pill_off: '💊 휴약기', intimacy: '💗 관계일' };
  const PROTC_LABEL = { none: '피임 미사용', used: '피임 사용', unknown: '피임 미입력' };
  const intimacyItems = cycItems.filter(c => c.type === 'intimacy');
  const cycleOnlyItems = cycItems.filter(c => c.type !== 'intimacy');
  // v1.2.1: 달력 셀 점과 같은 색 변수(var(--cal-*))를 쓰는 목록 앞 점
  const cycDotOf = (t) => (t === 'period' || t === 'predicted') ? 'cycle' : (t === 'ovulation' || t === 'ovulation_confirmed') ? 'ovul' : t === 'fertile' ? 'fertile' : t === 'pill_day' ? 'pill' : '';
  const cycDots = [...new Set(cycleOnlyItems.map(c => cycDotOf(c.type)).filter(Boolean))];
  const cycDotsHTML = cycDots.map(cls => `<span class="dot entry-dot ${cls}" aria-hidden="true"></span>`).join('');
  const leaveHTML = leaves.map(l => {
    const endD = l.end_date ? diffDays(today, l.end_date) : null;
    const ml = memberName(state.profile, l.member);
    const kl = LEAVE_KIND_LABEL[l.kind] || '휴직';
    let note = '';
    if (l.end_date && l.end_date === date) note = endD != null ? ` · 복직 ${endD === 0 ? '오늘' : 'D-' + endD}${endD < 0 ? ' (종료됨)' : ''}` : '';
    else if (l.start_date === date) note = ' · 시작';
    else note = '';
    return `<button type="button" class="entry-row tappable" data-act="edit-leave" data-id="${esc(l.id)}" aria-label="${esc(ml)} ${esc(kl)} 기간 수정"><span class="summary-ico">🏖️</span><div class="entry-main"><div class="entry-title"><span class="dot entry-dot leave" aria-hidden="true"></span>${esc(ml)} ${esc(kl)}</div><div class="entry-sub">${esc(l.start_date || '시작일 미입력')} ~ ${esc(l.end_date || '종료일 미정')}${esc(note)}</div></div><span class="entry-edit-cue">수정 ›</span></button>`;
  }).join('');
  const cycHTML = (cycleOnlyItems.length ? `<div class="entry-row"><span class="summary-ico">🌸</span><div class="entry-main"><div class="entry-title">${cycDotsHTML}${cycleOnlyItems.map(c => esc(cycLabel[c.type] || c.label)).filter((v, i, arr) => arr.indexOf(v) === i).join(' · ')}</div><div class="entry-sub">${cycleAn.pill && cycleAn.pill.active ? '피임약 복용 기간' : '추정'} · 참고용</div></div></div>` : '') + (intimacyItems.length ? intimacyItems.map(c => `<div class="entry-row"><span class="summary-ico">💗</span><div class="entry-main"><div class="entry-title"><span class="dot entry-dot intimacy" aria-hidden="true"></span>관계일</div><div class="entry-sub">${esc(PROTC_LABEL[c.protection || 'unknown'] || '피임 미입력')}${c.memo ? ' · ' + esc(c.memo) : ''}</div></div></div>`).join('') : '');
  const evHTML = evs.length ? evs.map(ev => {
    const ocls = OWNER_CLASS[ev.owner] || 'shared';
    const span = eventSpanDays(ev);
    const end = eventEndDate(ev);
    const mdw = (ds) => { const d = parseDate(ds); return d ? `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${weekdayKR(ds)})` : ds; };
    const multiRange = span >= 2 ? `${mdw(ev.date)} ~ ${mdw(end)} · ${span}일` : '';
    return `<div class="entry-row drag-item" data-drag-item data-id="${esc(ev.id)}">
      <button type="button" class="drag-handle" data-drag-handle aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기">⋮⋮</button>
      <button type="button" class="check-circle${ev.done ? ' done' : ''}" data-act="event-toggle" data-id="${esc(ev.id)}" aria-label="완료 확인">${ev.done ? '✓' : ''}</button>
      <div class="entry-main">
        <div class="entry-title" ${ev.done ? 'style="text-decoration:line-through;color:var(--muted)"' : ''}><span class="dot entry-dot ${ocls}" aria-hidden="true"></span>${esc(ev.title)}</div>
        <div class="entry-sub">${ev.time ? esc(ev.time) + ' · ' : ''}${ev.kind === 'todo' ? '할 일' : '일정'}${multiRange ? ' · ' + esc(multiRange) : ''} · <span class="badge tone-${ocls}">${esc(ownerName(state, ev.owner))}</span></div>
      </div>
      <button type="button" class="btn icon ghost" data-act="edit-event" data-id="${esc(ev.id)}" aria-label="일정 수정" title="일정 수정">✏️</button>
    </div>`;
  }).join('') : (leaves.length ? '' : `<div class="empty">일정 없음</div>`);
  const txHTML = txs.length ? txs.map(t => {
    const cat = catById(state, t.category_id);
    const ocls = OWNER_CLASS[t.member] || 'shared';
    const sign = t.kind === 'income' ? '+' : t.kind === 'transfer' ? '↔' : '−';
    return `<button type="button" class="entry-row" style="width:100%;border-left:0;border-right:0;border-top:0;background:transparent;text-align:left" data-act="edit-tx" data-id="${esc(t.id)}">
      <span class="summary-ico" aria-hidden="true">${esc(cat ? (cat.icon || '🏷️') : '🏷️')}</span>
      <div class="entry-main">
        <div class="entry-title"><span class="dot entry-dot tx" aria-hidden="true"></span>${esc(cat ? cat.sub_name : '분류 미정')}${t.memo ? ' <span class="muted" style="font-weight:500">· ' + esc(t.memo) + '</span>' : ''}</div>
        <div class="entry-sub">${esc(cat ? cat.group_name : '')} · <span class="badge tone-${ocls}">${esc(ownerName(state, t.member))}</span>${t.payment_method ? ' · ' + esc(t.payment_method) : ''}${t.needs_check ? ' <span class="check-need">확인</span>' : ''}</div>
      </div>
      <span class="entry-amt ${t.kind === 'income' ? 'inc' : t.kind === 'transfer' ? 'trf' : ''}">${sign}${esc(fmtWon(t.amount))}</span>
    </button>`;
  }).join('') : `<div class="empty">내역 없음</div>`;
  const memHTML = memories.length ? `<div class="mem-list mt8">${memories.map(m => `<div class="mem-card" data-memory-id="${esc(m.id)}">
      <img src="${esc(m.photo)}" alt="">
      <div class="grow" style="min-width:0">
        <div class="small bold ellipsis"><span class="dot entry-dot memory" aria-hidden="true"></span>${esc(m.title || '추억')}</div>
        ${m.note ? `<div class="tiny muted" style="overflow-wrap:anywhere">${esc(m.note)}</div>` : ''}
        <div class="row mt4" style="gap:4px">
          <button type="button" class="btn ghost sq" style="min-height:44px;padding:0 10px" data-act="memory-polaroid" data-id="${esc(m.id)}">사진 저장</button>
          <button type="button" class="btn ghost sq" style="min-height:44px;padding:0 10px" data-act="memory-edit" data-id="${esc(m.id)}">수정</button>
          <button type="button" class="btn danger icon" data-act="memory-del" data-id="${esc(m.id)}" aria-label="삭제">🗑</button>
        </div>
      </div>
    </div>`).join('')}</div>` : '';
  return `<div class="card detail-panel">
    <div class="detail-head">
      <div class="detail-date">${esc(prettyDate(date))}</div>
      <div class="row" style="gap:4px">
        <button class="btn icon ghost" type="button" data-act="memory-add" data-date="${date}" aria-label="추억 사진">📷</button>
        <button class="btn soft sq" type="button" data-act="add-event" data-date="${date}">+ 일정</button>
        <button class="btn primary sq" type="button" data-act="add-tx" data-date="${date}">+ 지출</button>
      </div>
    </div>
    ${memHTML}
    <div class="mt8"><div class="small bold muted">일정</div>${leaveHTML}${evs.length ? `<div data-drag-sort="day-events">${evHTML}</div>` : evHTML}</div>
    ${cycHTML ? `<hr class="divider"><div><div class="small bold muted">주기</div>${cycHTML}</div>` : ''}
    <hr class="divider">
    <div><div class="small bold muted">내역</div>${txHTML}</div>
  </div>`;
}

function renderStats(state, month) {
  const sums = getTxSums(state, month);
  const catOf = id => catById(state, id);
  const groups = {};
  let total = 0;
  for (const t of sums.txs) {
    const kind = t.kind;
    if (kind !== statsSeg) continue;
    const c = catOf(t.category_id);
    const g = c ? c.group_name : '분류 미정';
    if (!groups[g]) groups[g] = { sum: 0, subs: {} };
    groups[g].sum += t.amount; total += t.amount;
    const s = c ? c.sub_name : '분류 미정';
    groups[g].subs[s] = (groups[g].subs[s] || 0) + t.amount;
  }
  const rows = Object.entries(groups).sort((a, b) => b[1].sum - a[1].sum);
  const segLabel = { expense: '지출', transfer: '저축·이체', income: '수입' };
  return `<div class="card" id="cal-stats-card">
    <div class="row between">
      <div><div class="section-title">통계</div><div class="section-sub">${segLabel[statsSeg]} ${esc(fmtWon(total))}</div></div>
      <button class="btn ghost sq" type="button" data-act="toggle-stats">${statsOpen ? '접기' : '펼치기'}</button>
    </div>
    ${statsOpen ? `
      <div class="seg mt8" role="tablist">
        <button type="button" class="${statsSeg === 'expense' ? 'active' : ''}" data-act="stats-seg" data-seg="expense">지출</button>
        <button type="button" class="${statsSeg === 'transfer' ? 'active' : ''}" data-act="stats-seg" data-seg="transfer">저축·이체</button>
        <button type="button" class="${statsSeg === 'income' ? 'active' : ''}" data-act="stats-seg" data-seg="income">수입</button>
      </div>
      ${selGroup && selGroup.type === statsSeg ? renderGroupDrill(state, month, selGroup.group) : ''}
      ${rows.length ? `<div class="mt8">${rows.map(([g, v]) => `<button type="button" class="stat-group-row" data-act="stats-group" data-group="${esc(g)}">
          <span class="stat-group-name">${esc(g)}</span>
          <span class="stat-bar"><i style="width:${total > 0 ? Math.max(3, Math.round(v.sum / total * 100)) : 0}%"></i></span>
          <span class="stat-amt">${esc(fmtWon(v.sum))}</span>
        </button>`).join('')}</div>` : `<div class="empty mt8">${segLabel[statsSeg]} 내역이 없어요</div>`}
      <hr class="divider">
      <div class="row between"><span class="small muted">분류</span><button class="btn ghost sq" type="button" data-act="manage-categories">관리</button></div>
    ` : ''}
  </div>`;
}

function renderGroupDrill(state, month, group) {
  const sums = getTxSums(state, month);
  const subs = {};
  let total = 0;
  for (const t of sums.txs) {
    if (t.kind !== statsSeg) continue;
    const c = catById(state, t.category_id);
    if ((c ? c.group_name : '분류 미정') !== group) continue;
    const s = c ? c.sub_name : '분류 미정';
    subs[s] = (subs[s] || 0) + t.amount; total += t.amount;
  }
  const list = Object.entries(subs).sort((a, b) => b[1] - a[1]);
  return `<div class="card soft mt8">
    <div class="row between"><div class="bold small">${esc(group)} · 세부 항목</div><button class="link-btn" type="button" data-act="stats-group-close">닫기</button></div>
    ${list.map(([s, v]) => `<button type="button" class="stat-group-row" data-act="stats-sub" data-group="${esc(group)}" data-sub="${esc(s)}">
      <span class="stat-group-name">${esc(s)}</span>
      <span class="stat-bar"><i style="width:${total > 0 ? Math.max(3, Math.round(v / total * 100)) : 0}%"></i></span>
      <span class="stat-amt">${esc(fmtWon(v))}</span>
    </button>`).join('')}
  </div>`;
}

function renderBillAnalysis(state, ctx) {
  if (!state.utility_bills.length) return '';
  const bills = [...state.utility_bills].sort((a, b) => (b.billing_month || '').localeCompare(a.billing_month || ''));
  const b = bills[0];
  const prev = bills.find(x => x.billing_month < b.billing_month) || null;
  const budget = state.settings.housing_budget;
  const rollover = budget != null && b.total_amount != null ? budget - b.total_amount : null;
  const dday = b.due_date ? ddayInfo(b.due_date) : null;
  // Top 3 변동 항목
  let tops = (b.items || []).filter(it => it.diff_prev != null && it.diff_prev !== 0);
  if (!tops.length && prev) {
    tops = (b.items || []).map(it => {
      const p = (prev.items || []).find(x => x.name === it.name);
      return p && it.amount != null && p.amount != null ? { ...it, diff_prev: it.amount - p.amount } : null;
    }).filter(Boolean).filter(x => x.diff_prev !== 0);
  }
  const up = tops.filter(t => t.diff_prev > 0).sort((a, b2) => b2.diff_prev - a.diff_prev).slice(0, 3);
  const down = tops.filter(t => t.diff_prev < 0).sort((a, b2) => a.diff_prev - b2.diff_prev).slice(0, 2);
  const longTerm = b.items && b.items.find(it => it.name === '장기수선충당금');
  const cumLong = bills.reduce((a, x) => { const it = (x.items || []).find(i => i.name === '장기수선충당금'); return a + (it && it.amount ? it.amount : 0); }, 0);
  // 에너지 사용량 미니 차트 (3개월 이상)
  const energy = [['전기료', 'kWh'], ['수도료', '㎥'], ['온수료', '㎥'], ['난방비', 'MWh']].map(([nm, unit]) => {
    const vals = bills.slice(0, 6).reverse().map(x => { const it = (x.items || []).find(i => i.name === nm); return it && it.usage != null ? { m: x.billing_month, v: it.usage, u: it.unit || unit } : null; }).filter(Boolean);
    return { name: nm, vals };
  }).filter(e => e.vals.length >= 1);
  const insights = [];
  if (b.mom_diff != null && b.mom_diff > 0) insights.push(`전월 대비 +${fmtWon(b.mom_diff)} — 상승 상위: ${up.map(t => `${t.name} +${fmtWon(t.diff_prev)}`).join(', ') || '항목 확인'}`);
  const heating = tops.filter(t => /난방|온수/.test(t.name) && t.diff_prev > 0);
  if (heating.length) insights.push('난방·온수 급등 시 보일러 외출 모드·온수 온도를 점검해 보세요.');
  const electric = tops.find(t => t.name === '전기료' && t.diff_prev > 0);
  if (electric) insights.push('전기료 상승 — 에어컨·전열기·건조기 사용 메모를 남겨 다음 달과 비교해 보세요.');
  const tv = (b.items || []).find(it => it.name === 'TV수신료');
  if (tv) insights.push('TV수신료는 분리징수 여부와 자동납부 혜택을 점검해 보세요.');

  const itemRow = (t, tone) => `<div class="row between" style="padding:4px 0;min-height:32px"><span class="small bold">${esc(t.name)}</span><span class="small num bold" style="color:${tone === 'up' ? 'var(--danger-text)' : 'var(--ok-text)'}">${t.diff_prev > 0 ? '+' : '−'}${esc(fmtWon(Math.abs(t.diff_prev)))}</span></div>`;
  return `<div class="card" id="bill-analysis-card">
    <div class="row between">
      <div><div class="section-title">관리비 분석</div><div class="section-sub">${esc(b.billing_month)}분 · 총 ${esc(fmtWon(b.total_amount))}${b.mom_diff != null ? ` · 전월 대비 ${b.mom_diff >= 0 ? '+' : '−'}${esc(fmtWon(Math.abs(b.mom_diff)))}` : ''}</div></div>
      <button class="btn ghost sq" type="button" data-act="bill-detail">상세</button>
    </div>
    <div class="item-line">${b.due_date ? `<span class="dday tone-${dday ? dday.tone : 'muted'}">${dday ? esc(dday.label) : '미확인'}</span><span>납부 마감 ${esc(b.due_date)}</span>` : '<span class="chip-unknown">납부 마감일 미확인</span>'}${b.payment_method ? `<span class="badge tone-muted">${esc(b.payment_method)}</span>` : ''}</div>
    <div class="row wrap mt8" style="gap:6px">
      ${rollover != null ? `<span class="badge ${rollover >= 0 ? 'tone-ok' : 'tone-danger'}">관리비 예산 ${esc(fmtMan(budget))} 대비 ${rollover >= 0 ? '+' : '−'}${esc(fmtMan(Math.abs(rollover)))} ${rollover >= 0 ? '이월' : '초과'}</span>` : ''}
      ${longTerm && longTerm.amount != null ? `<span class="badge tone-muted">장기수선충당금 ${esc(fmtWon(longTerm.amount))}${bills.length > 1 ? ` · 누적 ${esc(fmtWon(cumLong))}` : ''}</span>` : ''}
    </div>
    ${(up.length || down.length) ? `<div class="mt8"><div class="small bold muted">전월 대비 많이 바뀐 것</div>${up.map(t => itemRow(t, 'up')).join('')}${down.map(t => itemRow(t, 'down')).join('')}</div>` : ''}
    ${energy.length ? `<div class="mt8"><div class="small bold muted">에너지 사용량 (최근 ${Math.min(6, bills.length)}개월)</div>
      ${energy.map(e => `<div class="row" style="gap:6px;padding:3px 0"><span class="tiny bold" style="width:44px;flex:none">${esc(e.name)}</span><span class="grow" style="display:flex;gap:4px;align-items:flex-end;height:22px">${e.vals.map(v => {
        const max = Math.max(...e.vals.map(x => x.v));
        const h = max > 0 ? Math.max(4, Math.round(v.v / max * 20)) : 4;
        return `<span title="${esc(v.m)} ${v.v}${esc(v.u)}" style="display:inline-block;width:14px;height:${h}px;background:var(--accent);border-radius:3px 3px 0 0"></span>`;
      }).join('')}</span><span class="tiny muted num">${esc(String(e.vals[e.vals.length - 1].v))}${esc(e.vals[e.vals.length - 1].u)}</span></div>`).join('')}
    </div>` : ''}
    ${insights.length ? `<div class="mt8 small muted">${insights.map(s => `· ${esc(s)}`).join('<br>')}</div>` : ''}
  </div>`;
}

export function render(state) {
  const today = todayKST();
  const month = state.settings.calendar_month || currentMonthKST();
  const selected = state.settings.selected_date || today;
  const filter = state.settings.calendar_filter || 'all';
  const sums = getTxSums(state, month);
  const inc = getMonthIncome(state, month);
  const livingBudget = getLivingBudget(state, month);
  const totalIn = sums.income + inc.total;
  const expense = sums.expense;
  const balance = totalIn - expense;
  const budgetPct = livingBudget > 0 ? Math.round((sums.livingExpense / livingBudget) * 100) : 0;
  const evMap = eventsByDay(state, month);
  const planMap = planItemsByDay(state, month);
  const leaveLayoutData = leaveLayout(state, month, today);
  const memMap = memoriesByDay(state, month);
  const showCycle = state.settings.show_cycle_layer !== false;
  const cycState = state.cycles || { periods: [], pills: [], ovulations: [], luteal: 14, intercourse: [] };
  const cycleAn = computeCycleAnalysis({ periods: cycState.periods, pills: cycState.pills, ovulations: cycState.ovulations, luteal: cycState.luteal, today });
  const cycleMap = showCycle ? cycleCalendarMap(cycleAn, cycState.intercourse || []) : {};

  const [y, m] = month.split('-').map(Number);
  const first = `${month}-01`;
  const firstDow = parseDate(first).getUTCDay();
  const weekStart = state.settings.week_start === 'mon' ? 'mon' : 'sun';
  const startOffset = weekStart === 'mon' ? (firstDow + 6) % 7 : firstDow;
  const { days } = monthRange(month);
  const cells = [];
  for (let i = startOffset; i >= 1; i--) {
    const d = new Date(Date.UTC(y, m - 1, 1 - i));
    cells.push({ date: fmtDateUTC(d), inMonth: false });
  }
  for (let d = 1; d <= days; d++) cells.push({ date: `${month}-${String(d).padStart(2, '0')}`, inMonth: true });
  let nextD = 1;
  while (cells.length % 7 !== 0) {
    const nm = addMonths(month, 1);
    cells.push({ date: `${nm}-${String(nextD++).padStart(2, '0')}`, inMonth: false });
  }
  const weekdays = weekStart === 'mon' ? ['월', '화', '수', '목', '금', '토', '일'] : ['일', '월', '화', '수', '목', '금', '토'];
  const weekdaysHTML = weekdays.map(w => `<span class="${w === '일' ? 'sun' : w === '토' ? 'sat' : ''}">${w}</span>`).join('');
  const colMap = {}; cells.forEach((c, i) => { colMap[c.date] = i % 7; });
  // v1.2.8: 15일 이상 긴 기간 일정 — 칸에는 시작/끝 칩만, 달력 위 슬림 배지로 진행 상태를 알린다 (휴직과 같은 규칙)
  const longEv = longEventBadges(state, today, month);
  const evLongStart = {}, evLongEnd = {};
  for (const b of longEv) {
    const item = { id: b.id, title: b.label, owner: b.owner || 'shared' };
    if (b.start_date && monthOf(b.start_date) === month) (evLongStart[b.start_date] = evLongStart[b.start_date] || []).push(item);
    if (b.end_date && monthOf(b.end_date) === month) (evLongEnd[b.end_date] = evLongEnd[b.end_date] || []).push(item);
  }
  const data = { sums, evMap, planMap, filter, selected, leaveLayout: leaveLayoutData, cycleMap, showCycle, memMap, profile: state.profile, colMap, evLongStart, evLongEnd };
  const grid = cells.map(c => renderCalendarCell(state, c.date, c.inMonth, today, data)).join('');
  // v1.2.7 — 긴 기간 일정(15일+)은 달력 위 1줄 슬림 배지로만 알린다 (예: '휴직 A 진행 중 · 종료까지 D-70')
  const badges = [...(leaveLayoutData.longBadges || []), ...longEv]
    .sort((a, b) => a.days - b.days || String(a.start_date).localeCompare(String(b.start_date)));
  const badgesHTML = (badges.length && (filter === 'all' || filter === 'event'))
    ? `<div class="cal-periods" role="list" aria-label="긴 기간 일정">${badges.slice(0, 1).map(b => `<div class="cal-period-badge" role="listitem" ${b.isEvent ? `data-event-id="${esc(b.eventId || b.id || '')}"` : `data-leave-id="${esc(b.id || '')}"`} title="${esc(b.long)}"><span class="cpb-dot ${b.phase === 'active' ? 'on' : ''}" aria-hidden="true"></span><span class="cpb-text">${esc(b.long)}</span></div>`).join('')}${badges.length > 1 ? `<span class="cpb-more" title="${esc(badges.slice(1).map(b => b.long).join(' / '))}">+${badges.length - 1}</span>` : ''}</div>`
    : '';
  const selDate = parseDate(selected) ? selected : today;
  // v1.2.1: 달력 셀 색과 1:1 대웅하는 1줄 색 범례 — 이 달에 실제로 쓰인 색만 보여 준다.
  const legend = [];
  const lg = (cls, label) => legend.push(`<span class="cal-legend-item"><span class="dot ${cls}" aria-hidden="true"></span>${esc(label)}</span>`);
  const evOwnerSeen = { me: false, wife: false, shared: false };
  Object.values(evMap).forEach(list => list.forEach(ev => { const c = OWNER_CLASS[ev.owner] || 'shared'; if (filter === 'all' || filter === 'event') evOwnerSeen[c] = true; }));
  if (evOwnerSeen.me) lg('me', memberName(state.profile, 'me'));
  if (evOwnerSeen.wife) lg('wife', memberName(state.profile, 'wife'));
  if (evOwnerSeen.shared) lg('shared', '공동');
  if ((filter === 'all' || filter === 'plan') && Object.values(planMap).some(a => a.some(p => p.cls === 'plan'))) lg('plan', '예정');
  if ((filter === 'all' || filter === 'event') && (leaveLayoutData.hasLeave || leaveLayoutData.longBadges.length)) lg('leave', '휴직');
  if (showCycle) {
    const cycAll = Object.values(cycleMap).flat();
    const has = (types) => cycAll.some(c => types.includes(c.type));
    if (has(['period', 'predicted'])) lg('cycle', '생리');
    if (has(['fertile'])) lg('fertile', '가임기');
    if (has(['ovulation', 'ovulation_confirmed'])) lg('ovul', '배란');
    if (has(['pill_day', 'pill_off'])) lg('pill', '피임약');
    if (has(['intimacy'])) lg('intimacy', '관계일');
  }
  if (filter === 'all' || filter === 'ledger') { if (Object.values(sums.byDay).some(v => (v.exp || 0) > 0 || (v.inc || 0) > 0)) lg('tx', '결제·내역'); }
  if (Object.values(memMap).some(a => a.length)) lg('memory', '추억');
  const legendHTML = legend.length ? `<div class="cal-legend" role="list" aria-label="달력 색 범례">${legend.join('')}</div>` : '';

  return `<div class="stack">
    <div class="page-head"><h2 class="page-title">달력</h2><div class="page-sub">${esc(month.replace('-', '년 '))}월</div></div>
    <div class="summary-bar" role="group" aria-label="이번 달 요약">
      <div class="sb-cell"><div class="sb-label">입금</div><div class="sb-val">${esc(fmtWon(totalIn))}</div><div class="sb-sub">${inc.total ? '급여' : ''}${inc.total && sums.income ? '+' : ''}${sums.income ? '수입' : ''}${!inc.total && !sums.income ? '없음' : ''}</div></div>
      <div class="sb-cell"><div class="sb-label">지출</div><div class="sb-val">${esc(fmtWon(expense))}</div><div class="sb-sub" style="${budgetPct > 100 ? 'color:var(--danger-text)' : ''}">예산 ${budgetPct}%</div></div>
      <div class="sb-cell"><div class="sb-label">잔액</div><div class="sb-val" style="${balance < 0 ? 'color:var(--danger-text)' : ''}">${esc(fmtWon(balance))}</div><div class="sb-sub">입금−지출</div></div>
    </div>
    <div class="chip-row" role="tablist" aria-label="달력 필터">
      ${Object.entries(FILTER_LABEL).map(([k, v]) => `<button type="button" class="chip${filter === k ? ' active' : ''}" data-act="cal-filter" data-filter="${k}"${filter === k ? ' aria-pressed="true"' : ''}>${v}</button>`).join('')}
      <button type="button" class="chip${showCycle ? ' active' : ''}" data-act="cal-cycle-layer" aria-pressed="${showCycle}">🌸 주기 ${showCycle ? 'ON' : 'OFF'}</button>
    </div>
    <div class="cal-layout">
      <div class="cal-wrap card tight">
        <div class="cal-nav">
          <button class="btn icon ghost" type="button" data-act="cal-prev" aria-label="이전 달">◀</button>
          <div class="cal-nav-title">${y}년 ${m}월 <button class="link-btn" type="button" data-act="cal-today" style="margin-left:6px">오늘</button></div>
          <button class="btn icon ghost" type="button" data-act="cal-next" aria-label="다음 달">▶</button>
        </div>
        <div class="cal-weekdays" data-week-start="${weekStart}">${weekdaysHTML}</div>
        ${badgesHTML}
        <div class="cal-grid" role="grid" data-week-start="${weekStart}">${grid}</div>
        ${legendHTML}
      </div>
      ${renderDetail(state, selDate, sums)}
    </div>
    <div class="grid2">
      ${renderStats(state, month)}
      <div class="stack">
        ${renderBillAnalysis(state, null)}
        <div class="card tight">
          <div class="row between"><span class="bold small">📷 관리비 스캔</span><button class="btn soft sq" type="button" data-act="open-bill-scan">스캔</button></div>
        </div>
      </div>
    </div>
  </div>`;
}

// ── 시트: 일정 추가/수정 ───────────────────────────────
export function openEventSheet(state, ctx, date, eventId) {
  const ev = eventId ? state.events.find(e => e.id === eventId) : null;
  const d = ev ? ev.date : (date || todayKST());
  const evEnd = ev && ev.endDate && ev.endDate > ev.date ? ev.endDate : '';
  const title = ev ? '일정 수정' : '일정 추가';
  const html = `<div class="form-stack">
    <div class="field"><label for="ev-mode">종류</label><select class="input" id="ev-mode"><option value="normal">일정 · 할 일</option><option value="leave">🏖️ 휴직</option></select></div>
    <div id="ev-normal">
      <div class="field"><label for="ev-title">제목</label><input class="input" id="ev-title" value="${esc(ev ? ev.title : '')}" placeholder="제목"></div>
    </div>
    <div class="form-grid">
      <div class="field"><label for="ev-date">시작일</label>${dateInputHTML('ev-date', d, { label: '시작일' })}</div>
      <div class="field"><label for="ev-end">종료일(선택)</label>${dateInputHTML('ev-end', evEnd, { label: '종료일(선택)' })}<div class="tiny muted" style="margin-top:2px">비워 두면 하루 일정 · 여러 날이면 연속 일정</div></div>
      <div class="field" id="ev-time-f"><label for="ev-time">시간</label>${timeInputHTML('ev-time', ev && ev.time ? ev.time : '', { label: '시간', placeholder: '종일', allowEmpty: true })}</div>
      <div class="field"><label for="ev-owner">담당</label><select class="input" id="ev-owner">${[['me', memberName(state.profile, 'me')], ['wife', memberName(state.profile, 'wife')], ['shared', '공동']].map(([v, l]) => `<option value="${v}"${(ev ? ev.owner : 'shared') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="field" id="ev-kind-f"><label for="ev-kind">구분</label><select class="input" id="ev-kind">${[['event', '일정'], ['todo', '할 일']].map(([v, l]) => `<option value="${v}"${(ev ? ev.kind : 'event') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <div id="ev-leave-f" class="hidden">
      <div class="form-grid">
        <div class="field"><label for="ev-leave-kind">종류</label><select class="input" id="ev-leave-kind">${Object.entries(LEAVE_KIND_LABEL).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
        <div class="field"><label for="ev-leave-end">종료일</label>${dateInputHTML('ev-leave-end', '', { label: '종료일' })}</div>
        <div class="field full"><label for="ev-note">메모</label><input class="input" id="ev-note" placeholder="선택"></div>
      </div>
    </div>
  </div>`;
  const foot = `${ev ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  let mounted = false;
  openSheet({
    title: ev ? '일정 수정' : '일정 추가', html, foot, dirty: () => mounted,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('#ev-mode').addEventListener('change', () => {
        const isLeave = q('#ev-mode').value === 'leave';
        q('#ev-leave-f').classList.toggle('hidden', !isLeave);
        q('#ev-normal').classList.toggle('hidden', isLeave);
        q('#ev-time-f').classList.toggle('hidden', isLeave);
        q('#ev-kind-f').classList.toggle('hidden', isLeave);
        mounted = true;
      });
      const save = () => {
        if (q('#ev-mode').value === 'leave') {
          const member = q('#ev-owner').value === 'wife' ? 'wife' : 'me';
          const start = q('#ev-date').value; const end = textOrNull(q('#ev-leave-end').value);
          if (!start) { toast('시작일을 선택해 주세요'); return; }
          if (end && end < start) { toast('종료일은 시작일보다 빠를 수 없어요'); return; }
          mounted = false;
          import('./store.js').then(({ store }) => {
            store.state.leave_periods = store.state.leave_periods || [];
            store.state.leave_periods.push({ id: uid('lv'), member, kind: q('#ev-leave-kind').value, start_date: start, end_date: end, memo: textOrNull(q('#ev-note').value) });
            store.save('leave-add');
            closeSheet(true);
            toast(`${memberName(store.state.profile, member)} 휴직 기간을 등록했어요`);
          });
          return;
        }
        const t = textOrNull(q('#ev-title').value);
        const dt = q('#ev-date').value;
        if (!t) { toast('제목을 입력해 주세요'); return; }
        if (!dt) { toast('날짜를 선택해 주세요'); return; }
        // v1.2.8: 종료일(선택) — 시작일보다 빠르면 막고, 같거나 비면 하루 일정(endDate 없음)
        const endRaw = textOrNull(q('#ev-end').value);
        if (endRaw && endRaw < dt) { toast('종료일은 시작일보다 빠를 수 없어요'); return; }
        const endDate = endRaw && endRaw > dt ? endRaw : null;
        const noteEl = q('#ev-note');
        const payload = { title: t, date: dt, endDate, time: textOrNull(q('#ev-time').value), owner: q('#ev-owner').value, kind: q('#ev-kind').value, note: textOrNull(noteEl ? noteEl.value : null) };
        if (!endDate) delete payload.endDate;
        if (ev) { Object.assign(ev, payload); if (!endDate) delete ev.endDate; }
        else state.events.push({ id: uid('ev'), done: false, done_at: null, ...payload });
        mounted = false;
        import('./store.js').then(({ store }) => store.save('event'));
        closeSheet(true);
        toast(ev ? '일정을 수정했어요' : '일정을 추가했어요');
      };
      q('[data-save]').addEventListener('click', save);
      q('[data-cancel]').addEventListener('click', () => { mounted = false; closeSheet(true); });
      const del = sheet.querySelector('[data-del]');
      if (del) del.addEventListener('click', () => {
        mounted = false; closeSheet(true);
        import('./store.js').then(({ store }) => {
          const idx = store.state.events.findIndex(e => e.id === ev.id);
          if (idx >= 0) { const [removed] = store.state.events.splice(idx, 1); store.save('event-del'); toast('일정을 삭제했어요', { action: '되돌리기', onAction: () => { store.state.events.push(removed); store.save('undo'); } }); }
        });
      });
      mounted = true;
    },
  });
}

// ── 시트: 휴직 기간 수정(달력 상세의 휴직 줄을 눌러 바로 열림) ───────────────
function openLeaveEditSheet(state, ctx, leaveId) {
  const l = (state.leave_periods || []).find(x => x.id === leaveId);
  if (!l) { toast('휴직 기록을 찾지 못했어요'); return; }
  const html = `<div class="form-stack">
    <div class="form-grid">
      <div class="field"><label for="lv-member">누구</label><select class="input" id="lv-member"><option value="me"${l.member === 'me' ? ' selected' : ''}>${esc(memberName(state.profile, 'me'))}</option><option value="wife"${l.member === 'wife' ? ' selected' : ''}>${esc(memberName(state.profile, 'wife'))}</option></select></div>
      <div class="field"><label for="lv-kind">종류</label><select class="input" id="lv-kind">${Object.entries(LEAVE_KIND_LABEL).map(([v, lab]) => `<option value="${v}"${l.kind === v ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select></div>
      <div class="field"><label for="lv-start">시작일</label>${dateInputHTML('lv-start', l.start_date || '', { label: '시작일' })}</div>
      <div class="field"><label for="lv-end">종료일 (모르면 비움)</label>${dateInputHTML('lv-end', l.end_date || '', { label: '종료일' })}</div>
      <div class="field full"><label for="lv-memo">메모</label><input class="input" id="lv-memo" value="${esc(l.memo || '')}" placeholder="선택"></div>
    </div>
    <div class="tiny muted">날짜는 숫자만 쳐도 돼요 (예: 20261226 → 2026-12-26)</div>
  </div>`;
  const foot = '<button class="btn danger auto" type="button" data-del>삭제</button><button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>';
  openSheet({
    title: '휴직 기간 수정', html, foot, id: 'leave-edit-sheet',
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const start = textOrNull(q('#lv-start').value);
        const end = textOrNull(q('#lv-end').value);
        if (!start && !end) { toast('시작일이나 종료일을 하나 이상 입력해 주세요'); return; }
        if (start && end && end < start) { toast('종료일은 시작일보다 빠를 수 없어요'); return; }
        const st = window.__rakhome.store;
        const cur = (st.state.leave_periods || []).find(x => x.id === leaveId);
        if (!cur) return;
        cur.member = q('#lv-member').value === 'wife' ? 'wife' : 'me';
        cur.kind = q('#lv-kind').value;
        cur.start_date = start; cur.end_date = end;
        cur.memo = textOrNull(q('#lv-memo').value);
        st.save('leave-edit');
        closeSheet(true);
        toast('휴직 기간을 저장했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => {
        confirmSheet({
          title: '휴직 기간 삭제', lines: [`<b>${esc(memberName(state.profile, l.member))} ${esc(LEAVE_KIND_LABEL[l.kind] || '휴직')}</b> 기간을 삭제할까요?`], confirmText: '삭제', tone: 'danger',
          onConfirm: () => { const st = window.__rakhome.store; st.state.leave_periods = (st.state.leave_periods || []).filter(x => x.id !== leaveId); st.save('leave-del'); toast('휴직 기간을 삭제했어요'); },
        });
      });
    },
  });
}

// ── 시트: 지출/수입/이체 입력 ───────────────────────────────
let txDraft = null;
export function openTxSheet(state, ctx, { date, txId = null, prefill = null } = {}) {
  const tx = txId ? state.transactions.find(t => t.id === txId) : null;
  const curDate = tx ? tx.entry_date : (date || state.settings.selected_date || todayKST());
  const draft = tx
    ? { kind: tx.kind, amount: String(tx.amount), category_id: tx.category_id, member: tx.member, payment_method: tx.payment_method || '', memo: tx.memo || '', budget_scope: tx.budget_scope || 'living', date: tx.entry_date, needs_check: !!tx.needs_check }
    : { kind: (prefill && prefill.kind) || 'expense', amount: prefill && prefill.amount ? String(prefill.amount) : '', category_id: null, member: (prefill && prefill.member) || 'shared', payment_method: (prefill && prefill.payment_method) || '', memo: (prefill && prefill.memo) || '', budget_scope: 'living', date: curDate, needs_check: !!(prefill && prefill.needs_check) };
  txDraft = draft;
  let activeGroup = null, search = '';
  const catById2 = id => state.categories.find(c => c.id === id);

  function recentPins(type) {
    const t = catType(type);
    const fav = new Set(state.category_favorites || []);
    const cats = state.categories.filter(c => c.type === t && c.is_active);
    const scored = cats.map(c => ({ c, score: (fav.has(c.id) ? 1000 : 0) + (c.use_count || 0) * 10 })).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 6);
    if (scored.length) return scored.map(x => x.c);
    return cats.filter(c => c.type === t).slice(0, 6);
  }
  // 큰 분류 검색: 짧아진 라벨 이름 + GROUP_KEYWORDS(임신·난임·게코·자기계발·공과금·수수료 등) + 작은 분류 이름
  function groupKeywordHit(name, q) {
    const keys = GROUP_KEYWORDS[name] || [];
    return keys.some(k => { const kl = k.toLowerCase(); return kl.includes(q) || q.includes(kl); });
  }
  function catBodyHTML() {
    const d = txDraft;
    const type = catType(d.kind);
    const selCat = d.category_id ? catById2(d.category_id) : null;
    const pins = recentPins(d.kind);
    const groups = [];
    for (const c of state.categories) {
      if (c.type !== type || !c.is_active) continue;
      let g = groups.find(x => x.name === c.group_name);
      if (!g) { g = { name: c.group_name, icon: c.icon || '🏷️', subs: [] }; groups.push(g); }
      g.subs.push(c);
    }
    const q = search.trim().toLowerCase();
    const allSubs = groups.flatMap(g => g.subs);
    const aliasTargets = q ? Object.entries(KEYWORD_ALIASES).filter(([k]) => q.includes(k.toLowerCase()) || k.toLowerCase().includes(q)).map(([, v]) => v) : [];
    const aliasSubs = aliasTargets.map(t => allSubs.find(c => c.sub_name === t) || allSubs.find(c => c.sub_name.includes(t))).filter(Boolean);
    const groupHit = (g) => g.name.toLowerCase().includes(q) || groupKeywordHit(g.name, q) || g.subs.some(c => c.sub_name.toLowerCase().includes(q)) || aliasSubs.some(a => g.subs.includes(a));
    const matchedGroups = q ? groups.filter(groupHit) : groups;
    let matchedSubs = [];
    if (q) {
      const seen = new Set();
      const push = c => { if (c && !seen.has(c.id)) { seen.add(c.id); matchedSubs.push(c); } };
      const hintKeys = Object.keys(KEYWORD_SUB_FILTERS).filter(k => q.includes(k.toLowerCase()) || k.toLowerCase().includes(q));
      const hintSubs = hintKeys.flatMap(k => KEYWORD_SUB_FILTERS[k].map(n => allSubs.find(c => c.sub_name === n)));
      const directSubs = allSubs.filter(c => c.sub_name.toLowerCase().includes(q));
      if (hintSubs.length) { hintSubs.forEach(push); directSubs.forEach(push); }
      else if (aliasSubs.length || directSubs.length) { aliasSubs.forEach(push); directSubs.forEach(push); }
      else { for (const g of matchedGroups) for (const c of g.subs) push(c); }
    }
    const catBtn = (g) => `<button type="button" class="btn ghost cat-btn" data-group="${esc(g.name)}"><span class="ico" aria-hidden="true">${esc(g.icon)}</span><span class="cat-name">${esc(g.name)}</span></button>`;
    const subBtn = (c) => `<button type="button" class="chip${d.category_id === c.id ? ' active' : ''}" data-pick="${c.id}">${esc(c.sub_name)}</button>`;
    let html = '';
    if (d.category_id) html += `<div class="badge tone-accent" style="margin-bottom:6px">선택: ${esc(selCat ? `${selCat.group_name} · ${selCat.sub_name}` : '')}</div>`;
    if (q) {
      html += `<div class="small bold muted" style="margin:4px 0">큰 분류</div>`;
      html += matchedGroups.length ? `<div class="cat-grid">${matchedGroups.map(catBtn).join('')}</div>` : '<div class="small muted" style="margin-bottom:6px">맞는 큰 분류가 없어요</div>';
      html += `<div class="small bold muted" style="margin:8px 0 4px">작은 분류</div>`;
      html += matchedSubs.length ? `<div class="chip-row" style="margin-bottom:8px">${matchedSubs.map(subBtn).join('')}</div>` : '<div class="small muted" style="margin-bottom:8px">검색 결과 없음 · 다른 말로 검색해 보세요</div>';
    } else {
      html += `<div class="small bold muted" style="margin:4px 0">최근</div>
        <div class="chip-row chip-scroll" style="margin-bottom:8px">${pins.map(subBtn).join('')}</div>`;
      html += `<div class="small bold muted" style="margin:4px 0">큰 분류</div>
        <div class="cat-grid">${groups.map(catBtn).join('')}</div>`;
    }
    if (activeGroup) {
      const g = matchedGroups.find(x => x.name === activeGroup);
      if (g) html += `<div class="card soft mt8"><div class="small bold" style="margin-bottom:6px">${esc(g.icon)} ${esc(g.name)}</div><div class="chip-row">${g.subs.map(subBtn).join('')}</div></div>`;
    }
    return html;
  }

  function sheetHTML() {
    const d = txDraft;
    return `<div class="form-stack">
      <div class="seg" role="tablist" aria-label="종류">
        <button type="button" class="${d.kind === 'expense' ? 'active' : ''}" data-kind="expense">지출</button>
        <button type="button" class="${d.kind === 'income' ? 'active' : ''}" data-kind="income">수입</button>
        <button type="button" class="${d.kind === 'transfer' ? 'active' : ''}" data-kind="transfer">이체</button>
      </div>
      <div class="field"><label for="tx-amount">금액</label>
        <div class="input-wrap"><input class="input" id="tx-amount" inputmode="numeric" data-money placeholder="0" value="${esc(d.amount)}" style="font-size:20px;font-weight:800"><span class="suffix">원</span></div>
      </div>
      <div class="field cat-search-field"><input class="input" id="tx-search" type="search" inputmode="search" autocomplete="off" aria-label="분류 검색" placeholder="분류 검색 (예: 임신·배민)" value="${esc(search)}"></div>
      <div id="tx-cat-body">${catBodyHTML()}</div>
      <div class="form-grid">
        <div class="field"><label for="tx-date">날짜</label>${dateInputHTML('tx-date', d.date, { label: '날짜' })}</div>
        <div class="field"><label for="tx-member">결제</label><select class="input" id="tx-member">${[['me', memberName(state.profile, 'me')], ['wife', memberName(state.profile, 'wife')], ['shared', '공동']].map(([v, l]) => `<option value="${v}"${d.member === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="tx-pay">결제 수단</label><input class="input" id="tx-pay" placeholder="선택" value="${esc(d.payment_method)}"></div>
        <div class="field"><label for="tx-scope">예산 포함</label><select class="input" id="tx-scope"><option value="living"${d.budget_scope === 'living' ? ' selected' : ''}>생활비 포함</option><option value="other"${d.budget_scope === 'other' ? ' selected' : ''}>별도</option></select></div>
        <div class="field full"><label for="tx-memo">메모</label><input class="input" id="tx-memo" placeholder="선택" value="${esc(d.memo)}"></div>
      </div>
      ${d.needs_check ? '<div class="check-need">확인 필요 — 사진 인식값을 확인해 주세요</div>' : ''}
    </div>`;
  }
  const foot = `${tx ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  let mounted = false;
  openSheet({
    title: tx ? '지출/수입 수정' : '지출/수입 추가', html: sheetHTML(), foot, dirty: () => mounted, wide: true,
    onMount(sheet) {
      const q = sel => sheet.querySelector(sel);
      const collect = () => {
        const d = txDraft;
        d.amount = q('#tx-amount').value; d.date = q('#tx-date').value;
        d.member = q('#tx-member').value; d.payment_method = q('#tx-pay').value;
        d.budget_scope = q('#tx-scope').value; d.memo = q('#tx-memo').value;
      };
      const repaintCats = () => { q('#tx-cat-body').innerHTML = catBodyHTML(); };
      sheet.addEventListener('click', (e) => {
        const kindBtn = e.target.closest('[data-kind]');
        if (kindBtn) {
          collect(); const prevType = catType(txDraft.kind);
          txDraft.kind = kindBtn.dataset.kind;
          if (catType(txDraft.kind) !== prevType) { txDraft.category_id = null; activeGroup = null; }
          sheet.querySelectorAll('[data-kind]').forEach(b => b.classList.toggle('active', b.dataset.kind === txDraft.kind));
          repaintCats();
          return;
        }
        const groupBtn = e.target.closest('[data-group]');
        if (groupBtn) { activeGroup = activeGroup === groupBtn.dataset.group ? null : groupBtn.dataset.group; repaintCats(); return; }
        const pick = e.target.closest('[data-pick]');
        if (pick) { txDraft.category_id = pick.dataset.pick; mounted = true; repaintCats(); return; }
      });
      sheet.addEventListener('input', (e) => {
        if (e.target.id === 'tx-search') { search = e.target.value; collect(); repaintCats(); }
        else if (e.target.id === 'tx-amount' || e.target.id === 'tx-date' || e.target.id === 'tx-member' || e.target.id === 'tx-pay' || e.target.id === 'tx-scope' || e.target.id === 'tx-memo') { collect(); mounted = true; }
      });
      q('[data-cancel]').addEventListener('click', () => { mounted = false; closeSheet(true); });
      const save = () => {
        collect();
        const amt = numOrNull(txDraft.amount);
        if (!amt || amt <= 0) { toast('금액을 입력해 주세요'); q('#tx-amount').focus(); return; }
        if (!txDraft.category_id) { toast('분류를 골라 주세요'); return; }
        if (!txDraft.date) { toast('날짜를 선택해 주세요'); return; }
        const cat = catById2(txDraft.category_id);
        const payload = {
          entry_date: txDraft.date, kind: txDraft.kind, amount: Math.round(amt), category_id: txDraft.category_id,
          budget_scope: txDraft.kind === 'expense' ? txDraft.budget_scope : 'other', member: txDraft.member,
          payment_method: textOrNull(txDraft.payment_method), memo: textOrNull(txDraft.memo), needs_check: !!txDraft.needs_check,
        };
        mounted = false;
        import('./store.js').then(({ store }) => {
          if (tx) {
            const cur = store.state.transactions.find(t => t.id === tx.id);
            if (cur) Object.assign(cur, payload);
          } else {
            store.state.transactions.push({ id: uid('tx'), created_at: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16), photo_path: null, ...payload });
            if (cat) cat.use_count = (cat.use_count || 0) + 1;
          }
          store.state.settings.selected_date = payload.entry_date;
          store.save('tx');
          closeSheet(true);
          toast(tx ? '내역을 수정했어요' : `${fmtWon(payload.amount)} 저장했어요`);
        });
      };
      q('[data-save]').addEventListener('click', save);
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => {
        mounted = false;
        import('./store.js').then(({ store }) => {
          const idx = store.state.transactions.findIndex(t => t.id === tx.id);
          if (idx >= 0) {
            const [removed] = store.state.transactions.splice(idx, 1);
            store.save('tx-del');
            closeSheet(true);
            toast('내역을 삭제했어요', { action: '되돌리기', onAction: () => { store.state.transactions.push(removed); store.save('undo'); } });
          }
        });
      });
      mounted = true;
    },
  });
}

// ── 관리비 상세 시트 ───────────────────────────────
export function openBillDetailSheet(state, ctx, billId) {
  const bills = [...state.utility_bills].sort((a, b) => (b.billing_month || '').localeCompare(a.billing_month || ''));
  const b = bills.find(x => x.id === billId) || bills[0];
  if (!b) { toast('저장된 관리비가 없어요'); return; }
  const items = [...(b.items || [])].sort((a, b2) => (b2.amount || 0) - (a.amount || 0));
  const html = `<div class="stack">
    <div class="card soft tight">
      <div class="row between"><span class="bold">${esc(b.billing_month)}분</span><span class="item-amt">${esc(fmtWon(b.total_amount))}</span></div>
      <div class="small muted mt4">납부 마감 ${esc(b.due_date || '미확인')}${b.payment_method ? ' · ' + esc(b.payment_method) : ''}${b.mom_diff != null ? ` · 전월 대비 ${b.mom_diff >= 0 ? '+' : '−'}${esc(fmtWon(Math.abs(b.mom_diff)))}` : ''}</div>
    </div>
    <div class="card tight">
      <div class="small bold muted" style="margin-bottom:4px">항목 ${items.length}</div>
      ${items.map(it => `<div class="row between" style="padding:5px 0;border-bottom:1px solid var(--line);min-height:34px">
        <span class="small bold">${esc(it.name)}${it.usage != null ? `<span class="muted" style="font-weight:600"> ${esc(String(it.usage))}${esc(it.unit || '')}</span>` : ''}</span>
        <span class="row" style="gap:6px"><span class="small num bold">${esc(fmtWon(it.amount))}</span>${it.diff_prev != null && it.diff_prev !== 0 ? `<span class="tiny bold" style="color:${it.diff_prev > 0 ? 'var(--danger-text)' : 'var(--ok-text)'}">${it.diff_prev > 0 ? '▲' : '▼'}${esc(fmtMan(Math.abs(it.diff_prev)))}</span>` : ''}</span>
      </div>`).join('')}
    </div>
    <button class="btn danger block" type="button" data-act="bill-delete" data-id="${esc(b.id)}">이 관리비 기록 삭제</button>
  </div>`;
  openSheet({ title: '관리비 상세', html, wide: true });
}

// ── 시트: 캘린더 추억(폴라로이드 사진 + 일기) ───────────────────────────────
function openMemorySheet(state, ctx, date, memoryId = null) {
  const mem = memoryId ? (state.memories || []).find(m => m.id === memoryId) : null;
  const d = mem ? mem.date : (date || state.settings.selected_date || todayKST());
  const nowHM = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(11, 16);
  let photoData = mem ? mem.photo : null;
  const html = `<div class="form-stack">
    <div id="mem-preview-wrap"></div>
    <canvas id="mem-canvas" class="mem-canvas hidden" aria-label="폴라로이드 미리보기"></canvas>
    <div class="row" style="gap:6px">
      <button class="btn soft sq grow" type="button" id="mem-pick">사진 선택</button>
      <button class="btn ghost sq" type="button" id="mem-export">사진으로 저장</button>
      <input type="file" id="mem-file" accept="image/*" class="hidden">
    </div>
    <div class="field"><label for="mem-title">한 줄 제목</label><input class="input" id="mem-title" value="${esc(mem ? (mem.title || '') : '')}" placeholder="한 줄 제목" maxlength="40"></div>
    <div class="field"><label for="mem-note">일기</label><textarea class="input" id="mem-note" rows="2" placeholder="짧은 메모" maxlength="120">${esc(mem ? (mem.note || '') : '')}</textarea><span class="hint">제목 40자 · 일기 120자까지 사진에 담겨요</span></div>
    <div class="form-grid">
      <div class="field"><label for="mem-date">날짜</label>${dateInputHTML('mem-date', d, { label: '날짜' })}</div>
      <div class="field"><label for="mem-time">시간</label>${timeInputHTML('mem-time', mem ? (mem.taken_time || '') : nowHM, { label: '시간' })}</div>
    </div>
    <label class="row small bold" style="gap:6px;min-height:44px"><input type="checkbox" id="mem-stamp" ${(!mem || mem.stamp !== false) ? 'checked' : ''} style="width:20px;height:20px"> 날짜·시간 넣기</label>
  </div>`;
  const foot = `${mem ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  openSheet({
    title: mem ? '추억 수정' : '추억', html, foot, wide: true,
    onMount(sheet) {
      const q = s2 => sheet.querySelector(s2);
      if (mem) q('#mem-pick').textContent = '사진 변경';
      const form = () => ({ date: q('#mem-date').value || d, title: textOrNull(q('#mem-title').value), note: textOrNull(q('#mem-note').value), taken_time: textOrNull(q('#mem-time').value), stamp: q('#mem-stamp').checked, photo: photoData });
      const draw = async () => {
        const cv = q('#mem-canvas'); const wrap = q('#mem-preview-wrap');
        if (!photoData) { cv.classList.add('hidden'); if (wrap) wrap.innerHTML = '<div class="empty">사진을 추가하면 폴라로이드로 보여요</div>'; return; }
        try {
          const f = form();
          const c = await renderPolaroid(photoData, { title: f.title || '', note: f.note || '', date: f.date, time: f.taken_time || '', stamp: f.stamp });
          cv.width = c.width; cv.height = c.height;
          cv.getContext('2d').drawImage(c, 0, 0);
          cv.classList.remove('hidden');
          if (wrap) wrap.innerHTML = '';
        } catch (e) { console.warn('[rakhome] polaroid', e); }
      };
      draw();
      q('#mem-pick').addEventListener('click', () => q('#mem-file').click());
      q('#mem-file').addEventListener('change', async (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        if (!isLikelyImageFile(f)) { toast('사진 파일만 추가할 수 있어요'); return; }
        try { photoData = await processImageSquare(f, 640, 0.78); q('#mem-pick').textContent = '사진 변경'; draw(); }
        catch (err) { console.warn('[rakhome] memory photo', err); toast(photoErrorMessage(err)); }
      });
      ['#mem-title', '#mem-note', '#mem-date', '#mem-time', '#mem-stamp'].forEach(sel => {
        const el = q(sel); if (!el) return;
        el.addEventListener('input', () => draw());
        el.addEventListener('change', () => draw());
      });
      q('#mem-export').addEventListener('click', async () => {
        if (!photoData) { toast('사진을 먼저 추가해 주세요'); return; }
        try {
          const info = await exportPolaroidPng({ ...form(), id: 'preview' });
          window.__rakhome.lastPolaroid = info;
          if (info.android) toast(info.ok === false ? (info.message || '사진을 저장하지 못했어요') : (info.message || '사진으로 저장했어요'));
          else toast(`사진으로 저장 · ${info.width}×${info.height}`);
        } catch (err) { toast('사진을 만들지 못했어요'); }
      });
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        if (!photoData) { toast('사진을 먼저 추가해 주세요'); return; }
        const f = form();
        const st = window.__rakhome.store;
        st.state.memories = st.state.memories || [];
        const snapshot = JSON.stringify(st.state.memories);
        let newId = null;
        if (mem) { const cur = st.state.memories.find(x => x.id === mem.id); if (cur) Object.assign(cur, f); }
        else { newId = uid('mem'); st.state.memories.push({ id: newId, created_at: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16), ...f }); }
        const prevSel = st.state.settings.selected_date;
        st.state.settings.selected_date = f.date;
        const saved = st.save('memory');
        if (saved === false) {
          // 저장 실패(용량 초과 등) — 메모리 상태를 되돌리고 시트를 유지해 사용자가 알 수 있게 한다
          st.state.memories = JSON.parse(snapshot);
          st.state.settings.selected_date = prevSel;
          st.emit('revert');
          toast('저장 공간이 부족해요. 오래된 사진이나 백업을 정리해 주세요.');
          return;
        }
        closeSheet(true);
        toast(mem ? '추억을 수정했어요' : '추억을 저장했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => {
        // 수정 시트 위에 확인 시트를 쌓는다 — 취소하면 수정 시트로 돌아오고, 확인하면 둘 다 닫힌다
        confirmSheet({
          title: '추억 삭제', lines: [`<b>${esc(mem.title || mem.date)}</b> 삭제할까요?`], confirmText: '삭제', tone: 'danger',
          onConfirm: () => { const st = window.__rakhome.store; st.state.memories = (st.state.memories || []).filter(x => x.id !== mem.id); st.save('memory-del'); toast('삭제했어요'); },
        });
      });
    },
  });
}

export const actions = {
  'cal-prev': (ds, el, e, ctx) => { import('./store.js').then(({ store }) => { store.state.settings.calendar_month = addMonths(store.state.settings.calendar_month || currentMonthKST(), -1); store.save('month'); }); },
  'cal-next': (ds, el, e, ctx) => { import('./store.js').then(({ store }) => { store.state.settings.calendar_month = addMonths(store.state.settings.calendar_month || currentMonthKST(), 1); store.save('month'); }); },
  'cal-today': () => { import('./store.js').then(({ store }) => { store.state.settings.calendar_month = currentMonthKST(); store.state.settings.selected_date = todayKST(); store.save('today'); }); },
  'cal-filter': (ds) => { import('./store.js').then(({ store }) => { store.state.settings.calendar_filter = ds.filter; store.save('filter'); }); },
  'cal-cycle-layer': () => { import('./store.js').then(({ store }) => { store.state.settings.show_cycle_layer = !(store.state.settings.show_cycle_layer !== false); store.save('cycle-layer'); }); },
  'cal-select': (ds) => { import('./store.js').then(({ store }) => { store.state.settings.selected_date = ds.date; if (monthOf(ds.date) !== store.state.settings.calendar_month) store.state.settings.calendar_month = monthOf(ds.date); store.save('select'); }); },
  'memory-add': (ds, el, e, ctx) => openMemorySheet(import_store().state, ctx, ds.date, null),
  'memory-edit': (ds, el, e, ctx) => openMemorySheet(import_store().state, ctx, null, ds.id),
  'memory-polaroid': (ds) => {
    const st = import_store().store; const m = (st.state.memories || []).find(x => x.id === ds.id); if (!m) return;
    exportPolaroidPng(m).then(info => {
      window.__rakhome.lastPolaroid = info;
      if (info.android) toast(info.ok === false ? (info.message || '사진을 저장하지 못했어요') : (info.message || '사진으로 저장했어요'));
      else toast(`사진으로 저장 · ${info.width}×${info.height}`);
    }).catch(() => toast('사진을 만들지 못했어요'));
  },
  'memory-del': (ds) => {
    const st = import_store().store; const m = (st.state.memories || []).find(x => x.id === ds.id); if (!m) return;
    confirmSheet({ title: '추억 삭제', lines: [`<b>${esc(m.title || m.date)}</b> 삭제할까요?`], confirmText: '삭제', tone: 'danger', onConfirm: () => { st.state.memories = (st.state.memories || []).filter(x => x.id !== ds.id); st.save('memory-del'); toast('삭제했어요'); } });
  },
  'add-event': (ds, el, e, ctx) => openEventSheet(import_store().state, ctx, ds.date, null),
  'edit-event': (ds, el, e, ctx) => openEventSheet(import_store().state, ctx, null, ds.id),
  'edit-leave': (ds, el, e, ctx) => openLeaveEditSheet(import_store().state, ctx, ds.id),
  'event-toggle': (ds) => { const st = import_store(); const ev = st.store.state.events.find(x => x.id === ds.id); if (ev) { ev.done = !ev.done; ev.done_at = ev.done ? new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16) : null; syncBillFromEvent(st.store.state, ev); st.store.save('event-toggle'); } },
  'add-tx': (ds, el, e, ctx) => openTxSheet(import_store().state, ctx, { date: ds.date }),
  'edit-tx': (ds, el, e, ctx) => openTxSheet(import_store().state, ctx, { txId: ds.id }),
  'open-bill-scan': (ds, el, e, ctx) => openScanModal('bill', ctx),
  'toggle-stats': () => { statsOpen = !statsOpen; import_store().ctxRerender(); },
  'stats-seg': (ds) => { statsSeg = ds.seg; selGroup = null; import_store().ctxRerender(); },
  'stats-group': (ds) => { selGroup = { type: statsSeg, group: ds.group }; import_store().ctxRerender(); },
  'stats-group-close': () => { selGroup = null; import_store().ctxRerender(); },
  'stats-sub': (ds) => openSubListSheet(import_store().store.state, ds.group, ds.sub),
  'manage-categories': () => openCategoryManagerSheet(import_store().store.state),
  'bill-detail': () => openBillDetailSheet(import_store().store.state, null),
  'bill-delete': (ds) => {
    confirmSheet({
      title: '관리비 기록 삭제', lines: ['저장된 관리비 기록과 연결된 가계부 지출(자동 생성분)을 함께 삭제할까요?'], confirmText: '삭제', tone: 'danger',
      onConfirm: () => { const { store } = import_store(); store.state.utility_bills = store.state.utility_bills.filter(b => b.id !== ds.id); store.state.transactions = store.state.transactions.filter(t => t.source_bill_id !== ds.id); store.save('bill-del'); toast('관리비 기록을 삭제했어요'); },
    });
  },
};

function import_store() {
  // 동적 import 없이 접근할 수 있도록 store 참조 (모듈 순환 방지)
  const st = window.__rakhome && window.__rakhome.store;
  return { store: st, get state() { return st ? st.state : null; }, ctxRerender: () => { if (window.__rakhome && window.__rakhome.store) st.emit('rerender'); } };
}

function openSubListSheet(state, group, sub) {
  const month = state.settings.calendar_month || currentMonthKST();
  const txs = state.transactions.filter(t => monthOf(t.entry_date) === month && t.kind === statsSeg).filter(t => {
    const c = catById(state, t.category_id);
    return c && c.group_name === group && c.sub_name === sub;
  }).sort((a, b) => b.entry_date.localeCompare(a.entry_date));
  const html = txs.length ? txs.map(t => `<div class="entry-row"><div class="entry-main"><div class="entry-title">${esc(t.memo || sub)}</div><div class="entry-sub">${esc(t.entry_date)} · ${esc(ownerName(state, t.member))}${t.payment_method ? ' · ' + esc(t.payment_method) : ''}</div></div><span class="entry-amt">${esc(fmtWon(t.amount))}</span></div>`).join('') : '<div class="empty">내역이 없어요</div>';
  openSheet({ title: `${sub} 내역`, html });
}

// ── 카테고리 관리 시트 ───────────────────────────────
export function openCategoryManagerSheet(state) {
  function body() {
    const groups = [];
    for (const c of state.categories) {
      let g = groups.find(x => x.type === c.type && x.name === c.group_name);
      if (!g) { g = { type: c.type, name: c.group_name, icon: c.icon, subs: [] }; groups.push(g); }
      g.subs.push(c);
    }
    return `<div class="small muted" style="margin-bottom:8px">눌러서 숨기기/보이기 · 분류 추가</div>
      <div class="form-grid" style="margin-bottom:10px">
        <div class="field"><label for="cm-type">구분</label><select class="input" id="cm-type"><option value="expense">지출</option><option value="income">수입</option><option value="transfer">이체·저축</option></select></div>
        <div class="field"><label for="cm-group">큰 분류</label><input class="input" id="cm-group" placeholder="예: 식비"></div>
        <div class="field full"><label for="cm-sub">새 작은 분류</label><input class="input" id="cm-sub" placeholder="예: 반려동물 간식"></div>
      </div>
      <button class="btn soft block" type="button" data-act="cat-add">+ 분류 추가</button>
      <div class="mt8">${groups.filter(g => g.type === 'expense' || g.type === 'income' || g.type === 'transfer').map(g => `<div class="card tight" style="margin-top:6px"><div class="small bold">${esc(g.icon || '')} ${esc(g.name)} <span class="tiny muted">(${g.type})</span></div><div class="chip-row mt4">${g.subs.map(c => `<button type="button" class="chip" style="min-height:44px;font-size:12px" data-act="cat-toggle" data-id="${c.id}" title="눌러서 숨김/표시"><span style="text-decoration:${c.is_active ? 'none' : 'line-through'};opacity:${c.is_active ? 1 : .55}">${esc(c.sub_name)}</span></button>`).join('')}</div></div>`).join('')}</div>`;
  }
  openSheet({
    title: '분류 관리', html: body(), wide: true,
    onMount(sheet) {
      sheet.addEventListener('click', (e) => {
        const add = e.target.closest('[data-act="cat-add"]');
        if (add) {
          const type = sheet.querySelector('#cm-type').value;
          const grp = textOrNull(sheet.querySelector('#cm-group').value) || (type === 'income' ? '부수입·기타' : type === 'transfer' ? '저축·투자' : '기타');
          const sub = textOrNull(sheet.querySelector('#cm-sub').value);
          if (!sub) { toast('분류 이름을 입력해 주세요'); return; }
          ensureCategory(state, type, grp, sub);
          import_store().store.save('cat-add');
          sheet.querySelector('.sheet-body').innerHTML = body();
          toast('분류를 추가했어요');
          return;
        }
        const tg = e.target.closest('[data-act="cat-toggle"]');
        if (tg) {
          const c = state.categories.find(x => x.id === tg.dataset.id);
          if (c) { c.is_active = !c.is_active; import_store().store.save('cat-toggle'); sheet.querySelector('.sheet-body').innerHTML = body(); }
        }
      });
    },
  });
}

export { renderDetail, planItemsByDay };
