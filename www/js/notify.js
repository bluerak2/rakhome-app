// 락홈 v1.2.1 — 알림(네이티브 Android RakHomeNotify 다리 + 웹 Notification 폴백)
// · 설정 → 알림: 권한 상태·켜기·테스트·항목별 토글
// · buildReminderPlan: 앞으로 7일의 분리수거·정기케어 / 결제·만기·해지 / 냉장고 소비기한 / 달력 일정 / 저녁 지출 기록
// · 조용한 시간: 22:00~08:00 사이에는 자동 알림을 잡지 않는다.
import { todayKST, addDays, fmtWon, fridgeEffectiveExpiry, KST_OFFSET_MS } from './util.js';
import { isRecurringEntryDone, isBillPaid } from './engine.js';

export const NOTIFY_PREF_META = [
  { key: 'care', label: '분리수거·정기 케어', hint: '당일 09:00' },
  { key: 'payment', label: '결제·만기·해지일', hint: 'D-3·당일 09:00' },
  { key: 'fridge', label: '냉장고 소비기한', hint: 'D-1·당일 09:00' },
  { key: 'schedule', label: '오늘 일정 요약', hint: '당일 08:30' },
  { key: 'evening', label: '저녁 지출 기록', hint: '매일 21:00' },
];
export const NOTIFY_PREF_DEFAULTS = { care: true, payment: true, fridge: true, schedule: true, evening: false };
export const NOTIFY_QUIET_START = 22; // 22:00 ~ 08:00 조용한 시간
export const NOTIFY_QUIET_END = 8;

export function notifyPrefs(state) {
  const raw = (state && state.settings && state.settings.notify_prefs) || {};
  const out = { ...NOTIFY_PREF_DEFAULTS };
  for (const k of Object.keys(NOTIFY_PREF_DEFAULTS)) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  return out;
}

function nativeBridge() {
  const nb = (typeof window !== 'undefined') ? window.RakHomeNotify : null;
  if (!nb) return null;
  try { if (typeof nb.isSupported === 'function' && nb.isSupported() === false) return null; } catch (e) { return null; }
  return nb;
}
export function notifyPlatform() {
  if (nativeBridge()) return 'native';
  if (typeof Notification !== 'undefined') return 'web';
  return 'none';
}
export function notifyPermissionStatus() {
  const nb = nativeBridge();
  if (nb) { try { return String(nb.getPermissionStatus() || 'prompt'); } catch (e) { return 'prompt'; } }
  if (typeof Notification !== 'undefined') {
    const p = Notification.permission;
    return p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
  }
  return 'unsupported';
}
export function notifyStatusText(perm) {
  if (perm === 'granted') return '허용됨 ✓';
  if (perm === 'denied') return '꺼짐';
  if (perm === 'prompt' || perm === 'default') return '권한 필요';
  return '지원 안 함';
}
export async function requestNotifyPermission() {
  const nb = nativeBridge();
  if (nb) {
    try {
      const res = nb.requestPermission();
      return String(res || notifyPermissionStatus());
    } catch (e) { return notifyPermissionStatus(); }
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    const p = await Notification.requestPermission();
    return p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
  } catch (e) { return 'denied'; }
}
export function sendTestNotification() {
  const nb = nativeBridge();
  if (nb) {
    try { nb.showNow('락홈 알림 테스트', '알림이 정상적으로 켜졌어요.', 9001); return true; } catch (e) { return false; }
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try { new Notification('락홈 알림 테스트', { body: '알림이 정상적으로 켜졌어요.' }); return true; } catch (e) { return false; }
  }
  return false;
}

// KST 날짜 + 시각 → epoch ms
export function kstAt(dateStr, hh, mm = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], hh, mm, 0, 0) - KST_OFFSET_MS;
}
export function isQuietHour(hh) { return hh >= NOTIFY_QUIET_START || hh < NOTIFY_QUIET_END; }

function daysInMonth(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function shortList(names, max = 3) {
  const uniq = [...new Set(names.filter(Boolean))];
  if (uniq.length <= max) return uniq.join(' · ');
  return `${uniq.slice(0, max).join(' · ')} 외 ${uniq.length - max}건`;
}

// 앞으로 horizonDays일(오늘 포함)의 알림 계획. 순수 함수로 테스트 가능.
export function buildReminderPlan(state, nowMs = Date.now(), horizonDays = 7) {
  const prefs = notifyPrefs(state);
  const today = todayKST();
  const dates = [];
  for (let i = 0; i < horizonDays; i++) { const d = addDays(today, i); if (d) dates.push(d); }
  const set = new Set(dates);
  const plan = [];
  const push = (id, dateStr, hh, mm, title, body) => {
    if (isQuietHour(hh)) return; // 조용한 시간 보호
    const at = kstAt(dateStr, hh, mm);
    if (!isFinite(at) || at <= nowMs + 30000) return; // 이미 지난 시각은 건너뛴다
    plan.push({ id, at, date: dateStr, hour: hh, title, body });
  };

  // 1) 분리수거·정기 케어 — 당일 09:00
  if (prefs.care) {
    const care = {};
    const addCare = (date, name) => { if (!date || !set.has(date) || !name) return; (care[date] = care[date] || []).push(name); };
    for (const hc of (state.home_care || [])) if (hc.next_due_on) addCare(hc.next_due_on, hc.name || hc.group_name);
    for (const c of (state.consumables || [])) if (c.care_type !== 'stock' && c.next_due_on) addCare(c.next_due_on, `${c.name} ${c.care_type === 'fabric' ? '세탁' : '교체'}`);
    for (const ap of (state.appliances || [])) if (ap.status === 'active') for (const tk of (ap.tasks || [])) if (tk.next_due_on) addCare(tk.next_due_on, `${ap.kind || ap.name || '가전'} ${tk.name}`);
    for (const date of Object.keys(care)) push(`care-${date}`, date, 9, 0, '오늘 분리수거·정기 케어', shortList(care[date]));
  }

  // 2) 결제·만기·해지일 — D-3 및 당일 09:00
  if (prefs.payment) {
    const todayMap = {}, d3Map = {};
    const addPay = (date, name) => {
      if (!date || !name) return;
      if (set.has(date)) (todayMap[date] = todayMap[date] || []).push(name);
      const d3 = addDays(date, -3);
      if (d3 && set.has(d3)) (d3Map[d3] = d3Map[d3] || []).push(name);
    };
    for (const r of (state.recurring || [])) {
      if (r.status === 'canceled') continue;
      if (r.status === 'active' && r.pay_day) {
        for (const d of dates) {
          const day = Math.min(Number(r.pay_day), daysInMonth(d));
          if (+d.slice(8, 10) === day && !isRecurringEntryDone(r, 'payment', d)) addPay(d, `${r.name}${r.amount != null ? ' ' + fmtWon(r.amount) : ''}`);
        }
      }
      if (r.status === 'active' && r.due_date && !isRecurringEntryDone(r, 'maturity', r.due_date)) addPay(r.due_date, `${r.name} 만기·갱신`);
      const sub = state.subscriptions && state.subscriptions[r.id];
      if (r.status === 'cancel_planned' && sub && sub.cancel_effective_on && !isRecurringEntryDone(r, 'cancel', sub.cancel_effective_on)) addPay(sub.cancel_effective_on, `${r.name} 해지`);
    }
    // v1.2.11: 납부 완료 체크한 관리비는 알림 예약에서도 빠진다
    for (const b of (state.utility_bills || [])) if (b.due_date && !isBillPaid(state, b)) addPay(b.due_date, `${b.billing_month} 관리비 납부${b.total_amount != null ? ' ' + fmtWon(b.total_amount) : ''}`);
    for (const date of Object.keys(todayMap)) push(`pay-${date}`, date, 9, 0, '오늘 결제·만기', shortList(todayMap[date]));
    for (const date of Object.keys(d3Map)) push(`pay-d3-${date}`, date, 9, 0, 'D-3 결제·만기 예정', shortList(d3Map[date]));
  }

  // 3) 냉장고 소비기한 — D-1 및 당일 09:00 (하루 1건 요약)
  if (prefs.fridge) {
    const dayMap = {}, d1Map = {};
    for (const f of (state.fridge || [])) {
      if (f.status !== 'active') continue;
      const eff = fridgeEffectiveExpiry(f);
      if (!eff) continue;
      if (set.has(eff)) (dayMap[eff] = dayMap[eff] || []).push(f.name);
      const d1 = addDays(eff, -1);
      if (d1 && set.has(d1)) (d1Map[d1] = d1Map[d1] || []).push(f.name);
    }
    for (const date of Object.keys(dayMap)) push(`fridge-${date}`, date, 9, 0, `소비기한 오늘까지 ${dayMap[date].length}개`, shortList(dayMap[date]));
    for (const date of Object.keys(d1Map)) push(`fridge-d1-${date}`, date, 9, 0, `소비기한 내일까지 ${d1Map[date].length}개`, shortList(d1Map[date]));
  }

  // 4) 달력 일정 — 당일 08:30 요약
  if (prefs.schedule) {
    const evMap = {};
    for (const ev of (state.events || [])) {
      if (!ev || ev.done || !set.has(ev.date)) continue;
      (evMap[ev.date] = evMap[ev.date] || []).push(`${ev.time ? ev.time + ' ' : ''}${ev.title}`);
    }
    for (const date of Object.keys(evMap)) push(`schedule-${date}`, date, 8, 30, `오늘 일정 ${evMap[date].length}개`, shortList(evMap[date]));
  }

  // 5) 저녁 지출 기록 — 기본 꺼짐(선택), 매일 21:00
  if (prefs.evening) {
    const txs = state.transactions || [];
    for (const date of dates) {
      // 오늘 이미 지출을 적어 둔 날은 저녁 알림을 건너뛴다(이미 기록한 날 또 재촉하지 않게)
      if (date === today && txs.some(t => t && t.entry_date === today)) continue;
      push(`evening-${date}`, date, 21, 0, '오늘 지출 기록했나요?', '오늘 쓴 돈이 있으면 1분만 남겨 보세요.');
    }
  }

  plan.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return plan;
}

// 네이티브 앱: 예약 알람 전체를 계획으로 다시 맞춘다(권한 없으면 예약만 비운다).
export function syncReminders(state, nowMs = Date.now()) {
  const nb = nativeBridge();
  if (!nb) return { synced: false, count: 0, platform: notifyPlatform() };
  try { nb.cancelAll(); } catch (e) {}
  const perm = notifyPermissionStatus();
  if (perm !== 'granted') return { synced: false, count: 0, platform: 'native' };
  const plan = buildReminderPlan(state, nowMs);
  let count = 0;
  for (const p of plan) {
    try { nb.schedule(p.id, p.at, p.title, p.body); count++; } catch (e) {}
  }
  return { synced: true, count, platform: 'native' };
}

export function installNotifyHook(onChange) {
  window.onRakHomeNotifyPermission = (status) => {
    const st = String(status || notifyPermissionStatus());
    try { window.dispatchEvent(new CustomEvent('rakhome-notify-permission', { detail: st })); } catch (e) {}
    try { if (typeof onChange === 'function') onChange(st); } catch (e) {}
  };
}
