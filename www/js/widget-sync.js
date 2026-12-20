// 락홈 v1.2.2 — Android 홈 화면 위젯 동기화 (window.RakHomeWidget 브리지)
// · 앱 시작 · 저장/데이터 변경 · 테마 변경 때 0.8초 debounce 로 요약 JSON 을 네이티브 위젯에 푸시한다.
// · 웹(PWA)에는 브리지가 없으므로 아무 것도 하지 않는다.
// · 보내는 값은 남은 생활비·하루 예산·남은 일수·대표 D-day·오늘 일정 수·소비기한 임박 수·테마·포인트 색뿐이며
//   이름·계좌번호 같은 개인 식별 정보는 넣지 않는다.
import { todayKST, fmtWon } from './util.js';
import { getHomeSummary, getUpcoming } from './engine.js';
import { compactWidgetTitle } from './widgets.js';

export const WIDGET_SYNC_DEBOUNCE_MS = 800;
export const WIDGET_PAYLOAD_VERSION = 1;

// 대표 D-day 로 뽑을 유형 (오늘 일정은 3번째 줄 '일정 N'에서 따로 센다)
export const WIDGET_DDAY_TYPES = ['care', 'bill', 'payment', 'maturity', 'cancel', 'reminder', 'expiry', 'leave', 'edd'];

export function resolveWidgetTheme(setting) {
  if (setting === 'dark') return 'dark';
  if (setting === 'light') return 'light';
  let dark = false;
  try { dark = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) {}
  return dark ? 'dark' : 'light';
}

// 시드·기록이 하나라도 있어야 '연결됨' — 빈 템플릿이면 위젯에 —원 / 앱을 열어 연결해 주세요 를 보여 준다.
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

// 위젯에 그대로 그려질 요약 payload (순수 함수)
// rows[0] = 하루 예산·남은 일수, rows[1] = 가까운 D-day, rows[2] = 오늘 일정·소비기한
export function buildWidgetPayload(state, opts = {}) {
  const today = opts.today || todayKST();
  const settings = (state && state.settings) || {};
  const theme = opts.theme || resolveWidgetTheme(settings.theme || 'light');
  const accent = settings.accent === 'emerald' ? 'emerald' : 'coral';
  const connected = widgetHasData(state);
  if (!connected) {
    return {
      v: WIDGET_PAYLOAD_VERSION, updated_at: widgetStamp(), theme, accent, connected: false,
      remaining: null, remaining_text: '앱을 열어 연결해 주세요',
      per_day: null, left_days: null, per_day_text: '하루 예산 —',
      dday: null, dday_text: '가까운 일정 —',
      today_events: 0, expiry_count: 0, today_text: '앱을 열어 확인',
      rows: ['하루 예산 —', '가까운 일정 —', '앱을 열어 확인'],
    };
  }
  const hs = getHomeSummary(state);
  const ups = getUpcoming(state, today);
  const todayEvents = ups.filter(u => u.type === 'event').length;
  // 홈 '소비기한' 요약과 같은 기준: 앞으로 3일 안에 오는(지난 것 포함) 소비기한
  const expiryCount = ups.filter(u => u.type === 'expiry' && u.dday && u.dday.days <= 3).length;
  const next = ups.find(u => u.dday && u.dday.days >= 0 && WIDGET_DDAY_TYPES.includes(u.type));
  const dday = next ? {
    type: next.type,
    title: compactWidgetTitle(next.title),
    days: next.dday.days,
    label: next.dday.days === 0 ? '오늘' : `D-${next.dday.days}`,
  } : null;
  const ddayText = dday ? `${dday.title} ${dday.label}` : '임박한 일정 없음';
  const perDayText = `하루 ${fmtWon(hs.perDay)} · ${hs.leftDays}일`;
  const todayText = `일정 ${todayEvents} · 소비기한 ${expiryCount}건`;
  return {
    v: WIDGET_PAYLOAD_VERSION, updated_at: widgetStamp(), theme, accent, connected: true,
    remaining: hs.remaining, remaining_text: fmtWon(hs.remaining),
    per_day: hs.perDay, left_days: hs.leftDays, per_day_text: perDayText,
    dday, dday_text: ddayText,
    today_events: todayEvents, expiry_count: expiryCount, today_text: todayText,
    rows: [perDayText, ddayText, todayText],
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
