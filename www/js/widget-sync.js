// 락홈 v1.2.7 — Android 홈 화면 위젯 4종 동기화 (window.RakHomeWidget 브리지)
//  ① 4×2 다가오는 4일 (RakHomeScheduleWidgetProvider) · ② 2×2 남은 생활비·예산 (RakHomeWidgetProvider) · ③ 2×2 임박 D-day (RakHomeDdayWidgetProvider) · ④ 4×4 월간 달력 (RakHomeMonthWidgetProvider)
// · 앱 시작 · 저장/데이터 변경 · 테마 변경 때 0.8초 debounce 로 요약 JSON 을 네이티브 위젯 4종에 푸시한다.
// · 웹(PWA)에는 브리지가 없으므로 아무 것도 하지 않는다.
// · 보내는 값은 일정·D-day 제목, 금액, 테마·포인트 색뿐이며 계좌번호 같은 금융 식별 정보는 넣지 않는다.
import { todayKST, addDays, weekdayKR, fmtWon, fmtMan, memberName } from './util.js';
import { getHomeSummary, getUpcoming, LEAVE_KIND_LABEL, isFrequentCare } from './engine.js';
import { compactWidgetTitle, widgetDedupeTitle, buildWidgetMonth, eventCovers } from './widgets.js';

export const WIDGET_SYNC_DEBOUNCE_MS = 800;
export const WIDGET_PAYLOAD_VERSION = 1;

// 대표 D-day 로 뽑을 유형 (오늘 일정은 일정 줄에서 따로 센다)
export const WIDGET_DDAY_TYPES = ['care', 'bill', 'payment', 'maturity', 'cancel', 'reminder', 'expiry', 'leave', 'edd'];
// 4일 일정 줄에 넣을 유형 (오늘 일정·휴직 시작/종료는 따로 챙긴다)
export const WIDGET_DAY_ITEM_TYPES = ['bill', 'payment', 'maturity', 'cancel', 'expiry'];

export function resolveWidgetTheme(setting) {
  if (setting === 'dark') return 'dark';
  if (setting === 'light') return 'light';
  let dark = false;
  try { dark = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) {}
  return dark ? 'dark' : 'light';
}

// 시드·기록이 하나라도 있어야 '연결됨' — 빈 템플릿이면 위젯에 앱을 열어 확인 / 일정 없음 을 보여 준다.
export function widgetHasData(state) {
  if (!state) return false;
  if (state.meta && state.meta.seed_loaded) return true;
  for (const k of ['transactions', 'events', 'recurring', 'fridge', 'memories', 'shopping', 'consumables', 'home_care', 'utility_bills', 'leave_periods']) {
    if (Array.isArray(state[k]) && state[k].length) return true;
  }
  return !!(state.incomes && Object.keys(state.incomes).length);
}

function widgetStamp() {
  try { return new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16); } catch (e) { return ''; }
}

// 위젯 하단용 짧은 시각 — 'MM-DD HH:mm'
export function widgetShortStamp(full) {
  let s = full == null ? '' : String(full).trim();
  if (!s) s = widgetStamp();
  return s ? s.slice(5, 16) : '';
}

// 4×2 '다가오는 4일' 위젯의 4행 — [{ date, label: '오늘'|'내일'|'화'…, summary: '일정 없음'|제목, count }]
// 앱 내 미리보기(buildWidgetSnapshot)와 같은 기준: 그날 일정·휴직 시작/종료·결제·관리비·만기·해지·소비기한.
export function widgetDays(state, today, ups) {
  const st = state || {};
  const list = ups || [];
  const out = [];
  for (let i = 0; i < 4; i++) {
    const ds = addDays(today, i);
    if (!ds) break;
    const items = [];
    for (const e of (st.events || [])) if (e && !e.done && eventCovers(e, ds)) items.push(compactWidgetTitle(e.title));
    for (const l of (st.leave_periods || [])) {
      if (!l) continue;
      if (l.start_date === ds) items.push(`${memberName(st.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 시작`);
      if (l.end_date === ds) items.push(`${memberName(st.profile, l.member)} ${LEAVE_KIND_LABEL[l.kind] || '휴직'} 종료`);
    }
    for (const u of list) if (u && u.date === ds && WIDGET_DAY_ITEM_TYPES.includes(u.type)) items.push(compactWidgetTitle(u.title));
    const uniq = items.filter((t, idx, arr) => t && arr.indexOf(t) === idx);
    const summary = uniq.length === 0 ? '일정 없음' : uniq.length === 1 ? uniq[0] : `${uniq[0]} 외 ${uniq.length - 1}건`;
    out.push({ date: ds, label: i === 0 ? '오늘' : i === 1 ? '내일' : weekdayKR(ds), summary, count: uniq.length });
  }
  return out;
}

// 위젯에 그대로 그려질 요약 payload (순수 함수)
// rows[0] = 하루 예산·남은 일수, rows[1] = 가까운 D-day, rows[2] = 오늘 일정·소비기한 (v1.2.2 호환 유지)
export function buildWidgetPayload(state, opts = {}) {
  const today = opts.today || todayKST();
  const settings = (state && state.settings) || {};
  const theme = opts.theme || resolveWidgetTheme(settings.theme || 'light');
  const accent = settings.accent === 'emerald' ? 'emerald' : 'coral';
  const connected = widgetHasData(state);
  const stampFull = widgetStamp();
  const updatedAt = widgetShortStamp(stampFull);
  if (!connected) {
    return {
      v: WIDGET_PAYLOAD_VERSION, updated_at: stampFull, updatedAt, theme, accent, connected: false,
      remaining: null, remaining_text: '앱을 열어 확인',
      per_day: null, left_days: null, per_day_text: '하루 예산 —',
      dday: null, dday_text: '가까운 일정 —',
      today_events: 0, expiry_count: 0, today_text: '앱을 열어 확인',
      rows: ['하루 예산 —', '가까운 일정 —', '앱을 열어 확인'],
      days: widgetDays(state || {}, today, []),
      todaySpend: 0, todaySpendText: '0원',
      budgetTotal: 0, budgetPct: 0, dailyRemain: 0,
      budgetLine1: '예산 —', budgetLine2: '하루 —',
      ddays: [],
      month: buildWidgetMonth(state || {}, today),
      scheduleFoot: '오늘 지출 0원 · 남은 생활비 —원',
    };
  }
  const hs = getHomeSummary(state);
  const ups = getUpcoming(state, today);
  const todayEvents = ups.filter(u => u.type === 'event').length;
  // 홈 '소비기한' 요약과 같은 기준: 앞으로 3일 안에 오는(지난 것 포함) 소비기한
  const expiryCount = ups.filter(u => u.type === 'expiry' && u.dday && u.dday.days <= 3).length;
  const next = ups.find(u => u.dday && u.dday.days >= 0 && WIDGET_DDAY_TYPES.includes(u.type) && !isFrequentCare(u));
  const dday = next ? {
    type: next.type,
    title: compactWidgetTitle(next.title),
    days: next.dday.days,
    label: next.dday.days === 0 ? '오늘' : `D-${next.dday.days}`,
  } : null;
  const ddayText = dday ? `${dday.title} ${dday.label}` : '임박한 일정 없음';
  const perDayText = `하루 ${fmtWon(hs.perDay)} · ${hs.leftDays}일`;
  const todayText = `일정 ${todayEvents} · 소비기한 ${expiryCount}건`;
  const days = widgetDays(state, today, ups);
  const todaySpend = hs.sums.byDay[today] ? hs.sums.byDay[today].exp : 0;
  const budgetTotal = hs.livingBudget || 0;
  const budgetPct = Math.min(100, Math.max(0, Math.round(hs.livingPct || 0)));
  const dailyRemain = hs.perDay;
  // v1.2.5 — 사용률(지출/예산)임을 문구로 명확히: '예산 145만 중 22% 사용' · '하루 9.4만 가능'
  const budgetLine1 = `예산 ${fmtMan(budgetTotal)} 중 ${budgetPct}% 사용`;
  const budgetLine2 = `하루 ${fmtMan(dailyRemain)} 가능`;
  // v1.2.5 — 같은 날짜에 소유자 표기만 다른 같은 항목(휴직 기간 종료 + '종료 확인' 리마인더 등)은 한 줄로 합친다.
  //  · 리마인더만 실제 항목(leave·bill 등)과 겹칠 때 숨긴다 — 실제 항목끼리는 합치지 않는다
  const normDd = (u) => `${u.dday.days}|${widgetDedupeTitle(compactWidgetTitle(u.title), state.profile)}`;
  const ddaySrc = [];
  const ddReminderKeys = new Set();
  const ddActualKeys = new Set();
  for (const u of ups.filter(u => u.dday && u.dday.days >= 0 && WIDGET_DDAY_TYPES.includes(u.type) && !isFrequentCare(u)).sort((a, b) => a.dday.days - b.dday.days)) {
    const key = normDd(u);
    if (u.type === 'reminder') {
      if (ddActualKeys.has(key) || ddReminderKeys.has(key)) continue;
      ddReminderKeys.add(key);
      ddaySrc.push(u);
    } else {
      if (ddReminderKeys.has(key)) {
        const idx = ddaySrc.findIndex(x => x.type === 'reminder' && normDd(x) === key);
        ddReminderKeys.delete(key);
        ddActualKeys.add(key);
        if (idx >= 0) { ddaySrc[idx] = u; continue; }
      }
      ddActualKeys.add(key);
      ddaySrc.push(u);
    }
  }
  const ddays = ddaySrc
    .slice(0, 4)
    .map(u => ({ type: u.type, title: compactWidgetTitle(u.title), badge: u.dday.days === 0 ? 'D-day' : `D-${u.dday.days}`, days: u.dday.days }));
  const scheduleFoot = `오늘 지출 ${fmtWon(todaySpend)} · 남은 생활비 ${fmtWon(hs.remaining)}`;
  // v1.2.6 — ④ 4×4 월간 달력 + 이번 주 텍스트 일정
  const month = buildWidgetMonth(state, today);
  return {
    v: WIDGET_PAYLOAD_VERSION, updated_at: stampFull, updatedAt, theme, accent, connected: true,
    remaining: hs.remaining, remaining_text: fmtWon(hs.remaining),
    per_day: hs.perDay, left_days: hs.leftDays, per_day_text: perDayText,
    dday, dday_text: ddayText,
    today_events: todayEvents, expiry_count: expiryCount, today_text: todayText,
    rows: [perDayText, ddayText, todayText],
    days, todaySpend, todaySpendText: fmtWon(todaySpend),
    budgetTotal, budgetPct, dailyRemain, budgetLine1, budgetLine2,
    ddays, month, scheduleFoot,
  };
}

export function widgetBridge() {
  const b = (typeof window !== 'undefined') ? window.RakHomeWidget : null;
  if (!b || typeof b.update !== 'function') return null;
  try { if (typeof b.isSupported === 'function' && b.isSupported() === false) return null; } catch (e) { return null; }
  return b;
}

export function isNativeWidgetAvailable() { return !!widgetBridge(); }

// 즉시 푸시 (앱 시작 때). 브리지가 없으면 synced:false.
export function syncWidgetNow(state, opts = {}) {
  const payload = buildWidgetPayload(state, opts);
  const b = widgetBridge();
  if (!b) return { synced: false, payload };
  try {
    const res = b.update(JSON.stringify(payload));
    return { synced: true, result: String(res == null ? 'ok' : res), payload };
  } catch (e) {
    return { synced: false, payload };
  }
}

let widgetTimer = null;
// 저장·데이터 변경·테마 변경 때 0.8초 안에 한 번만 푸시한다.
export function queueWidgetSync(state, { delayMs = WIDGET_SYNC_DEBOUNCE_MS } = {}) {
  if (typeof window === 'undefined') return false;
  try { clearTimeout(widgetTimer); } catch (e) {}
  widgetTimer = setTimeout(() => {
    widgetTimer = null;
    if (!widgetBridge()) return;
    try { syncWidgetNow(state); } catch (e) { console.warn('[rakhome] widget sync failed', e); }
  }, delayMs);
  return true;
}
