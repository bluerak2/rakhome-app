// 홈 화면 위젯 스냅샷 생성 — Android 네이티브 위젯(v1.2.2) · iOS 단축어·Scriptable 대안용 JSON
import { todayKST, addDays, parseDate, ddayInfo, fmtWon, weekdayKR, prettyDate, diffDays, memberName, eventSpanDays, eventCovers, eventEndDate, HOLIDAYS } from './util.js';
export { eventSpanDays, eventCovers, eventEndDate };
import { getHomeSummary, getUpcoming, getLeaveSummary, getCareSummary, isFrequentCare } from './engine.js';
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

// v1.2.7 — 기간 일정 분류: 단발(1일) · 짧은 다일(2~14일) · 긴 기간(15일 이상)
//  · 긴 기간(휴직 등)은 달력 칸에 매일 반복하지 않는다 — 앱 달력은 상단 1줄 슬림 배지, 위젯은 헤더 배지로만.
export const LONG_PERIOD_MIN_DAYS = 15;
export function leaveSpanDays(l) {
  if (!l || !l.start_date || !l.end_date) return 1;
  const d = diffDays(l.start_date, l.end_date);
  return d != null && d >= 0 ? d + 1 : 1;
}

// v1.2.7 — 달력 칸용 초단축 칩 제목 (앱 달력·위젯 공용, 최대 4자).
//  연도·날짜 접두, 괄호·태그, '납부/자동이체/결제/확인/시작/종료/시험/결과/여행/약속' 같은 꼬리,
//  소유자 표기를 떼고 남은 말에서 첫 낱말(2~4자)을 쓴다. 예: '2026-12 관리비 납부' → '관리비',
//  '시험 A(75점 예상)' → '시험', 'A 도쿄 여행' → '도쿄', '크리스마스' → '크리스'.
export function compactCalendarChipTitle(title, profile, max = 4, opts = {}) {
  let t = String(title == null ? '' : title).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = t.replace(/\[[^\]]*\]/g, ' ');          // [개봉] 같은 태그 제거
  t = t.replace(/\([^)]*\)/g, ' ');           // (2027-02-28) · (75, 100점 예상) 같은 괄호 제거
  t = compactWidgetTitle(t);                  // 연도 접두 · 납부/자동이체/만기·갱신/해지 예정 · 확인 · 종료/시작 꼬리 정리
  const names = [memberName(profile, 'me'), memberName(profile, 'wife'), '본인', '아내', '공동']
    .map(x => String(x || '').trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  for (const n of names) {
    if (t === n) { t = ''; break; }
    if (t.startsWith(n + ' ')) {
      const rest = t.slice(n.length + 1).trim();
      // '아내 생일' · '본인 생일' 처럼 남는 말이 생일/생신뿐이면 소유자 표기를 남긴다
      if (rest && !/^(생일|생신)$/.test(rest)) { t = rest; break; }
    }
  }
  t = t.replace(/^\d{1,2}월\s+/, ''); // '11월 관리비' → '관리비'
  t = t.replace(/\s*(결제|납부|자동이체|이체|만기|갱신|해지|예정|완료|확인|시험|결과|여행|약속|진료|예약|일정|마감|끝)$/g, '');
  t = t.replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const words = t.split(' ').filter(Boolean);
  // '휴직 서류 제출' 처럼 일반 낱말('휴직')이 있으면 뒤의 의미 있는 낱말을 고른다
  const pool = words.length > 1 ? words.filter(w => w !== '휴직') : words;
  const cands = (pool.length ? pool : words).filter(w => [...w].length >= 2);
  const inRange = cands.filter(w => [...w].length <= max);
  let pick;
  if (inRange.length) {
    pick = inRange.reduce((a, b) => (b.length > a.length ? b : a), inRange[0]); // 가장 긴 낱말, 같으면 앞엣것
  } else if (cands.length) {
    pick = cands.reduce((a, b) => (b.length > a.length ? b : a), cands[0]);
  } else {
    pick = words[0];
  }
  const chars = [...pick];
  // v1.2.7: 4자 자리(max=4)는 5자 이상을 '앞 3자'로, v1.2.8: 위젯 3자 자리(max=3)는 4자 이상을 '앞 3자'로 자른다
  // v1.2.10: 위젯 칩은 opts.exact — max 글자 그대로(4자 자리=앞 4자). 앱 달력 기본 규칙은 그대로 유지.
  const lim = opts.exact ? max : (max >= 4 ? Math.max(2, max - 1) : max);
  return chars.length > max ? chars.slice(0, Math.max(2, lim)).join('') : pick;
}

// v1.2.8 — 연속(다일) 일정 분류: 2~14일 = 다일 바/밴드, 15일 이상 = 긴 기간 배지(칸에 반복하지 않음)
export function isMultiDayEvent(ev) { const n = eventSpanDays(ev); return n >= 2 && n < LONG_PERIOD_MIN_DAYS; }
export function isLongEvent(ev) { return eventSpanDays(ev) >= LONG_PERIOD_MIN_DAYS; }

// v1.2.8 — 긴 기간(15일 이상) 일정 배지 — 앱 달력 상단 1줄 슬림 배지(휴직 배지와 같은 모양).
export function longEventBadges(state, today, month) {
  const t = today || todayKST();
  const out = [];
  let mStart = null, mEnd = null;
  if (month) {
    const [y, m] = String(month).split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    mStart = `${month}-01`; mEnd = `${month}-${String(last).padStart(2, '0')}`;
  }
  for (const e of ((state && state.events) || [])) {
    if (!e || !e.date || e.done || !isLongEvent(e)) continue;
    const end = eventEndDate(e);
    if (t > end) continue;
    if (mStart && (e.date > mEnd || end < mStart)) continue;
    const title = compactWidgetTitle(e.title) || '일정';
    const activeNow = t >= e.date && t <= end;
    const days = activeNow ? diffDays(t, end) : diffDays(t, e.date);
    const ddayText = days === 0 ? 'D-day' : `D-${days}`;
    out.push({
      id: e.id, eventId: e.id, kind: 'event', isEvent: true, label: title, memberLabel: '', owner: e.owner || 'shared',
      start_date: e.date, end_date: end, phase: activeNow ? 'active' : 'upcoming', days, ddayText,
      short: `${title} ${ddayText}`,
      long: activeNow ? `${title} 진행 중 · 종료까지 ${ddayText}` : `${title} ${ddayText} 시작`,
    });
  }
  out.sort((a, b) => a.days - b.days || String(a.start_date).localeCompare(String(b.start_date)));
  return out;
}

// v1.2.7 — 긴 기간 일정(15일 이상) 배지 — 앱 달력 상단 1줄 슬림 배지 · 위젯 헤더 배지 공용.
//  · 진행 중이면 종료일까지 남은 일수, 시작 전이면 시작일까지 남은 일수 (다음에 일어나는 사건 기준)
//  · month(YYYY-MM)를 주면 그 달과 겹치는 기간만, 없으면 전체. sorted by 임박도(days 오름차순).
export function longLeaveBadges(state, today, month) {
  const t = today || todayKST();
  const leaves = (state && state.leave_periods) || [];
  const profile = (state && state.profile) || {};
  let mStart = null, mEnd = null;
  if (month) {
    const [y, m] = String(month).split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    mStart = `${month}-01`;
    mEnd = `${month}-${String(last).padStart(2, '0')}`;
  }
  const out = [];
  for (const l of leaves) {
    if (!l || !l.start_date || !l.end_date) continue;
    if (leaveSpanDays(l) < LONG_PERIOD_MIN_DAYS) continue;
    if (t > l.end_date) continue;
    if (mStart && (l.start_date > mEnd || l.end_date < mStart)) continue;
    const label = LEAVE_KIND_LABEL[l.kind] || '휴직';
    const memberLabel = memberName(profile, l.member);
    const activeNow = t >= l.start_date && t <= l.end_date;
    const days = activeNow ? diffDays(t, l.end_date) : diffDays(t, l.start_date);
    const ddayText = days === 0 ? 'D-day' : `D-${days}`;
    out.push({
      id: l.id, member: l.member, kind: l.kind, label, memberLabel,
      start_date: l.start_date, end_date: l.end_date,
      phase: activeNow ? 'active' : 'upcoming', days, ddayText,
      short: `${label} ${ddayText}`,
      long: activeNow ? `${memberLabel} ${label} 진행 중 · 종료까지 ${ddayText}` : `${memberLabel} ${label} ${ddayText} 시작`,
    });
  }
  out.sort((a, b) => a.days - b.days || String(a.start_date).localeCompare(String(b.start_date)));
  return out;
}

// v1.2.6 — 4×4 '월간 달력 + 이번 주' 위젯용 데이터 (v1.2.7: 칸 아래 초단축 칩 텍스트 · 5/6행 최적화 · 긴 기간 배지).
//  · days: 6행 × 7열 = 42칸(일요일 시작) — { d, inMonth, isToday, hasEvent, isSun, isSat, chip, more, chipText }
//    - chip: 그 날 일정의 초단축 키워드(최대 4자, 없으면 ''), more: 그 밖에 더 있는 일정 수, chipText: '키워드+2' 표시용
//    - 긴 기간 일정(15일 이상)은 칸에 넣지 않는다 (헤더 periodBadge 로만)
//  · weekEvents: 이번 주(일~토 7일, 오늘 포함) 실제 일정 — [{ date, dateLabel: '12/21 (월)', title, time }] 최대 6건
//  · rows: 6번째 주(7번째 줄)가 전부 다른 달이면 줄여서 5(또는 4) — 위젯이 그만큼 칸을 크게 쓴다
//  · periodBadge: 헤더 오른쪽 초슬림 배지 문구('질병휴직 D-70'), 없으면 ''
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
  const profile = (state && state.profile) || {};
  const ownerRank = { shared: 0, me: 1, wife: 2 };
  const OWNER_CLASS_MAP = { me: 'me', wife: 'wife', shared: 'shared' };
  const eventsByDate = {};
  // v1.2.8: 2~14일 연속 일정은 기간의 매일 칸에 들어간다(시작/주 첫 칸 라벨, 나머지 칸은 연결 밴드). 15일 이상은 헤더 배지로만.
  for (const e of active) {
    if (isLongEvent(e)) continue;
    const end = eventEndDate(e);
    let ds = String(e.date).slice(0, 10);
    for (let guard = 0; guard < 400 && ds && ds <= end; guard++) {
      (eventsByDate[ds] = eventsByDate[ds] || []).push(e);
      ds = addDays(ds, 1);
    }
  }
  const sortEv = (a, b) => {
    const ta = a.time ? String(a.time) : '99:99', tb = b.time ? String(b.time) : '99:99';
    return String(a.date).localeCompare(String(b.date)) || ta.localeCompare(tb) || (ownerRank[a.owner] ?? 1) - (ownerRank[b.owner] ?? 1);
  };
  const days = [];
  for (let i = 0; i < 42; i++) {
    const ds = addDays(gridStart, i);
    const dt = parseDate(ds);
    const dow = dt ? dt.getUTCDay() : 0;
    const col = i % 7; // 0=일요일(주 첫 칸)
    const inMonth = ds.slice(0, 7) === monthStr;
    let chipText = '';
    let chip2 = '';
    let more = 0;
    let hasEvent = false;
    let owner = '';
    let owner2 = '';
    let span = ''; // '' | 'start' | 'cont' — 다일 일정 밴드
    let eventCount = 0;
    if (inMonth) {
      const list = (eventsByDate[ds] || []).slice().sort(sortEv);
      const spans = list.filter(e => isMultiDayEvent(e));
      const singles = list.filter(e => !isMultiDayEvent(e));
      // v1.2.10: 칩 2줄 — 각 4글자(긴 제목은 앞 4자). 2개는 둘 다 4글자, 3개 이상은 둘째 줄 '3글자+N'(N=전체-1)
      const items = [];
      for (const e of singles) {
        const c4 = compactCalendarChipTitle(e.title, profile, 4, { exact: true });
        if (c4 && !items.some(x => x.text === c4)) items.push({ text: c4, short: compactCalendarChipTitle(e.title, profile, 3, { exact: true }), owner: OWNER_CLASS_MAP[e.owner] || 'shared' });
      }
      eventCount = items.length + spans.length;
      if (spans.length) {
        const primary = spans[0];
        owner = OWNER_CLASS_MAP[primary.owner] || 'shared';
        const isLabelDay = String(primary.date).slice(0, 10) === ds || col === 0;
        span = isLabelDay ? 'start' : 'cont';
        hasEvent = true;
        if (isLabelDay) chipText = compactCalendarChipTitle(primary.title, profile, 4, { exact: true });
        // v1.2.10(사후검수): '+N'은 화면에 이름이 안 보이는 숨은 일정 수 — 밴드 1줄 + 단발 1개를 2줄에 보여 주므로 N = 단발−1
        if (items.length === 1) { chip2 = items[0].text; owner2 = items[0].owner; }
        else if (items.length >= 2) { chip2 = `${items[0].short}+${items.length - 1}`; owner2 = items[0].owner; }
        more = (spans.length - 1) + Math.max(0, items.length - 1);
      } else {
        hasEvent = items.length > 0;
        if (items.length === 1) { chipText = items[0].text; owner = items[0].owner; }
        else if (items.length === 2) { chipText = items[0].text; owner = items[0].owner; chip2 = items[1].text; owner2 = items[1].owner; }
        // 3개 이상: 1줄 = 첫 일정 4글자, 2줄 = 둘째 일정 3글자 + '+N'(N=전체−2, 이름이 안 보이는 숨은 일정 수). 예) 3개 → '가족모+1'
        else if (items.length >= 3) { chipText = items[0].text; owner = items[0].owner; more = items.length - 2; chip2 = `${items[1].short}+${more}`; owner2 = items[1].owner; }
      }
    }
    days.push({
      d: dt ? dt.getUTCDate() : 0,
      inMonth,
      isToday: ds === t,
      hasEvent,
      isSun: dow === 0,
      isSat: dow === 6,
      isHoliday: !!HOLIDAYS[ds],
      chip: chipText,
      chipText,
      owner,
      chip2,
      owner2,
      more,
      span,
      eventCount,
    });
  }
  // 5/6행 최적화: 뒤쪽 주가 전부 다음 달 날짜면 그 주(들)을 접는다 (4~6행)
  let rows = 6;
  while (rows > 4 && days.slice((rows - 1) * 7, rows * 7).every(x => !x.inMonth)) rows--;
  // 긴 기간 일정 배지 (헤더 오른쪽) — 이 달과 겹치고 아직 끝나지 않은 것 중 가장 임박한 1개 (휴직 + 15일 이상 일정)
  const badges = [...longLeaveBadges(state, t, monthStr), ...longEventBadges(state, t, monthStr)]
    .sort((a, b) => a.days - b.days || String(a.start_date).localeCompare(String(b.start_date)));
  const periodBadge = badges.length ? badges[0].short : '';
  // 이번 주 = 오늘이 속한 일요일~토요일 7일 (v1.2.8: 기간이 이번 주와 겹치는 다일 일정도 한 줄로, '12/19~23' 표기)
  const todayDow = parseDate(t) ? parseDate(t).getUTCDay() : 0;
  const weekStart = addDays(t, -todayDow);
  const weekEnd = addDays(weekStart, 6);
  const inWeek = active
    .filter(e => { const ds = String(e.date).slice(0, 10); const en = eventEndDate(e); return ds <= weekEnd && en >= weekStart; })
    .sort((a, b) => `${String(a.date).slice(0, 10)} ${a.time || '99:99'}`.localeCompare(`${String(b.date).slice(0, 10)} ${b.time || '99:99'}`));
  const md = (s) => { const d = parseDate(s); return d ? `${d.getUTCMonth() + 1}/${d.getUTCDate()}` : String(s || '').slice(5).replace('-', '/'); };
  const weekEvents = [];
  const seen = new Set();
  for (const e of inWeek) {
    const ds = String(e.date).slice(0, 10);
    const title = compactWidgetTitle(e.title);
    if (!title) continue;
    const multi = isMultiDayEvent(e);
    const key = `${multi ? e.id : ds}|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const en0 = eventEndDate(e);
    const longEv = isLongEvent(e);
    const spanning = multi || longEv;
    let dateLabel;
    if (multi) {
      // v1.2.8: 2~14일 연속 일정은 전체 기간 표기(12/19~23 · 달 넘어가면 12/30~1/2)
      const en = en0;
      const sameMonth = en.slice(0, 7) === ds.slice(0, 7);
      dateLabel = `${md(ds)}~${sameMonth ? +en.slice(8, 10) : md(en)}`;
    } else if (longEv) {
      // v1.2.8: 15일 이상 긴 기간 일정 — 이번 주(일~토) 안에 보이는 구간만 표기(주 경계를 넘으면 시작·끝 생략: ~12/20 · 12/21~)
      const en = en0;
      if (ds < weekStart && en > weekEnd) dateLabel = `${md(weekStart)}~${md(weekEnd)}`;
      else if (ds < weekStart) dateLabel = `~${md(en)}`;
      else if (en > weekEnd) dateLabel = `${md(ds)}~`;
      else {
        const sameMonth = en.slice(0, 7) === ds.slice(0, 7);
        dateLabel = `${md(ds)}~${sameMonth ? +en.slice(8, 10) : md(en)}`;
      }
    } else {
      const dt = parseDate(ds);
      dateLabel = dt ? `${dt.getUTCMonth() + 1}/${dt.getUTCDate()} (${weekdayKR(ds)})` : ds;
    }
    weekEvents.push({ date: ds, dateLabel, title, time: spanning && !e.time ? '' : (e.time || '') });
  }
  // v1.2.10: 5행 월 '이번 주'는 2줄로 줄이고, 넘치는 일정 수를 '외 N건'으로 알린다(4행 월 5줄 유지·6행 월 0줄)
  const weekTotal = weekEvents.length;
  return { year: y, month: m, label, rows, days, weekStart, weekEnd, weekEvents: weekEvents.slice(0, WIDGET_WEEK_MAX), weekTotal, periodBadge };
}

export function buildWidgetSnapshot(state) {
  const today = todayKST();
  const hs = getHomeSummary(state);
  const ups = getUpcoming(state, today);
  const days = [];
  for (let i = 0; i < 4; i++) {
    const ds = addDays(today, i);
    const items = [];
    for (const e of state.events) if (!e.done && eventCovers(e, ds)) items.push({ kind: 'event', title: compactWidgetTitle(e.title), time: e.time || null, owner: e.owner || 'shared' });
    for (const l of (state.leave_periods || [])) {
      if (l.start_date === ds) items.push({ kind: 'leave', title: `${memberName(state.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 시작` });
      if (l.end_date === ds) items.push({ kind: 'leave', title: `${memberName(state.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 종료` });
    }
    for (const u of ups) if (u.date === ds && ['bill', 'payment', 'maturity', 'cancel', 'expiry'].includes(u.type)) items.push({ kind: u.type, title: compactWidgetTitle(u.title) });
    days.push({ date: ds, label: i === 0 ? '오늘' : i === 1 ? '내일' : weekdayKR(ds), items: items.slice(0, 3), more: Math.max(0, items.length - 3) });
  }
  // 임박 D-day (관리비·휴직·소비기한·생리/가임기·케어) — v1.2.10: 주간 이하(7일 이하) 반복 케어(분리수거 등)는 제외
  const urgent = [];
  for (const u of ups) {
    if (u.noDate) continue;
    if (!u.dday) continue;
    if (isFrequentCare(u)) continue;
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
