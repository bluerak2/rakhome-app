// ⑤ 집 · 소모품 케어 — 잔량/주기 소모품 · 가전(모델 교체·렌탈 연동·로봇 루틴) · 패브릭 · 청소·게코 · 장보기
import {
  esc, fmtWon, fmtQty, todayKST, prettyDate, ddayInfo, ddayChip, uid, textOrNull, numOrNull, addDays, monthOf, diffDays,
  memberName, ownerName, dateInputHTML, timeInputHTML, enableDragSort, reorderSubset,
} from './util.js';
import { getCareSummary, getNextRobotRun, nextDueFrom, monthlyAmount } from './engine.js';
import { openSheet, closeSheet, toast, confirmSheet } from './ui.js';
import { openRecurringSheet } from './tabs-assets.js';
import { recommendCheckups, analyzeCheckup, findPrevCheckup, evaluateMetric, METRIC_META, HEALTH_DISCLAIMER, HEALTH_OFFICIAL_URL, HEALTH_TAGS, CHECKUP_TYPES, TAG_MEMO, generalCheckupDue } from './health.js';
import { computeCycleAnalysis, cycleSummary, CYCLE_DISCLAIMER, CYCLE_DEFAULTS } from './cycle.js';
import { renderSupplementsCard, toggleSupplement, openSupplementInfo, openSupplementsPicker } from './supplements.js';

let careProfiles = null;
// 끌어서 순서 바꾸기 — 소모품 목록 · 장보기 목록
enableDragSort('consumables', (ids) => {
  const st = window.__rakhome && window.__rakhome.store; if (!st) return;
  st.state.consumables = reorderSubset(st.state.consumables || [], ids);
  st.save('consumables-order');
});
enableDragSort('shopping', (ids) => {
  const st = window.__rakhome && window.__rakhome.store; if (!st) return;
  st.state.shopping = reorderSubset(st.state.shopping || [], ids);
  st.save('shopping-order');
});
export async function loadCareProfiles() {
  if (careProfiles) return careProfiles;
  try { const r = await fetch('./data/care_profiles.json', { cache: 'no-cache' }); if (r.ok) careProfiles = await r.json(); } catch (e) { console.warn('care_profiles load failed', e); }
  return careProfiles;
}
export function getCareProfiles() { return careProfiles; }
// 앱 시작 시 모델별 권장 주기 DB를 미리 불러온다 (모델 교체·가전 등록의 official 주기 판정에 필요)
loadCareProfiles().then(() => { try { if (window.__rakhome && window.__rakhome.store) window.__rakhome.store.emit('rerender'); } catch (e) {} });

export function lookupModel(kind, brand, modelName) {
  const data = careProfiles || { profiles: [], kind_templates: {} };
  const m = String(modelName || '').toUpperCase();
  const k = String(kind || '');
  let prof = null;
  for (const p of (data.profiles || [])) {
    if (p.kind && k && p.kind !== k && !(k.includes(p.kind) || p.kind.includes(k))) continue;
    if ((p.model_patterns || []).some(pat => m.includes(String(pat).toUpperCase()))) { prof = p; break; }
  }
  if (prof) return { source: 'official', tasks: prof.tasks || [], note: prof.note || '', profile_id: prof.id };
  const tmpl = (data.kind_templates || {})[k] || null;
  if (tmpl) return { source: 'standard', tasks: tmpl, note: '보통 주기 — 제품 설명서 확인 권장' };
  return { source: 'standard', tasks: [], note: '기본 주기 없음 — 직접 추가하세요' };
}

function store() { return window.__rakhome.store; }
function rerender() { window.__rakhome.store.emit('rerender'); }
function tasksFromTemplate(list, source, startDate = null) {
  const t = todayKST();
  return (list || []).map(x => ({
    id: uid('tk'), name: x.name, task_kind: x.task_kind || 'custom', cycle_days: x.cycle_days == null ? null : Number(x.cycle_days),
    cycle_source: source, season_month: x.season_month || null, last_done_on: null,
    next_due_on: startDate && x.cycle_days ? nextDueFrom(Number(x.cycle_days), x.season_month || null, startDate || t) : null, vendor_memo: null,
  }));
}
const SRC_LABEL = { official: '제품 기준', standard: '보통 주기', custom: '바꾼 주기' };
const SRC_TONE = { official: 'ok', standard: 'muted', custom: 'accent' };

// ── 완료 처리 ───────────────────────────────
// v1.2.8 — 완료 처리를 '되돌리기 토큰'으로 나눈다: 적용(apply) → 토큰, 되돌리기(undo) → 이전 nextDue·로그 복원.
//  홈 '임박' 시트의 ○↔✓ 토글은 토큰을 기억했다가 체크 해제 때 그 토큰만 되돌린다(다른 항목·다른 기기 변경을 덮어쓰지 않음).
function applyApplianceTask(state, applianceId, taskId) {
  const ap = state.appliances.find(a => a.id === applianceId);
  if (!ap) return null;
  const tk = (ap.tasks || []).find(t => t.id === taskId);
  if (!tk) return null;
  if (!tk.cycle_days) { toast('주기가 미확인 — 먼저 주기를 설정해 주세요'); return null; }
  const t = todayKST();
  const token = { kind: 'ap', applianceId: ap.id, taskId: tk.id, prevLast: tk.last_done_on, prevNext: tk.next_due_on, logId: null, doneOn: t };
  tk.last_done_on = t;
  tk.next_due_on = nextDueFrom(tk.cycle_days, tk.season_month || null, t);
  const log = { id: uid('al'), appliance_id: ap.id, task_id: tk.id, task_name: tk.name, done_on: t, cost: null, vendor: null, memo: null, done_by: 'local' };
  state.appliance_logs.push(log);
  token.logId = log.id; token.nextDue = tk.next_due_on;
  token.label = `${ap.kind} · ${tk.name}`;
  store().save('ap-done');
  return token;
}
function applyConsumableCycle(state, consId) {
  const c = state.consumables.find(x => x.id === consId);
  if (!c) return null;
  const t = todayKST();
  const token = { kind: 'cons', id: c.id, prevLast: c.last_replaced_on, prevNext: c.next_due_on, prevVersion: c.product_version, prevHistoryLen: (c.product_history || []).length, logId: null, doneOn: t };
  c.last_replaced_on = t;
  c.next_due_on = nextDueFrom(c.cycle_days, null, t);
  c.product_version = c.product_version || 1;
  if (c.care_type === 'fabric' && (c.name || '').includes('수건') && !(c.name || '').includes('샤워')) {
    c.product_history = c.product_history || [];
    c.product_history.push({ version: c.product_version, name: c.name, ended_on: t, reason: '수건 교체' });
    c.product_version += 1;
  }
  const log = { id: uid('cl'), consumable_id: c.id, action: 'replace', qty: null, version: c.product_version, logged_on: t, logged_by: 'local' };
  state.consumable_logs.push(log);
  token.logId = log.id; token.nextDue = c.next_due_on;
  token.label = c.name;
  store().save('cons-done');
  return token;
}
function applyHomeCare(state, hcId) {
  const hc = state.home_care.find(x => x.id === hcId);
  if (!hc) return null;
  const t = todayKST();
  const token = { kind: 'hc', id: hc.id, prevLast: hc.last_done_on, prevNext: hc.next_due_on, prevLastBy: hc.last_done_by, logId: null, doneOn: t };
  hc.last_done_on = t;
  hc.last_done_by = 'local';
  hc.next_due_on = nextDueFrom(hc.cycle_days, null, t);
  const log = { id: uid('hl'), task_id: hc.id, group_name: hc.group_name, name: hc.name, done_on: t, done_by: 'local', memo: null };
  state.home_care_logs.push(log);
  token.logId = log.id; token.nextDue = hc.next_due_on;
  // v1.2.7: 분류 이름이 항목 이름에 이미 들어 있으면(분리수거 · 분리수거 배출) 한 번만 보여 준다 (engine 제목과 같은 규칙)
  token.label = (hc.group_name && !String(hc.name || '').startsWith(String(hc.group_name)) ? `${hc.group_name} · ` : '') + hc.name;
  store().save('hc-done');
  return token;
}

// v1.2.8 — 토큰 되돌리기: 체크한 그 로그 한 줄만 지우고 이전 last/next 값을 복원한다.
export function undoCareComplete(token) {
  const st = window.__rakhome && window.__rakhome.store;
  if (!st || !token) return false;
  const state = st.state;
  let ok = false;
  if (token.kind === 'hc') {
    const h = (state.home_care || []).find(x => x.id === token.id);
    if (h) {
      h.last_done_on = token.prevLast; h.next_due_on = token.prevNext; h.last_done_by = token.prevLastBy;
      state.home_care_logs = (state.home_care_logs || []).filter(l => l.id !== token.logId);
      ok = true;
    }
  } else if (token.kind === 'cons') {
    const c = (state.consumables || []).find(x => x.id === token.id);
    if (c) {
      c.last_replaced_on = token.prevLast; c.next_due_on = token.prevNext;
      if (token.prevVersion !== undefined) c.product_version = token.prevVersion;
      if (c.product_history && token.prevHistoryLen !== undefined) c.product_history = c.product_history.slice(0, token.prevHistoryLen);
      state.consumable_logs = (state.consumable_logs || []).filter(l => l.id !== token.logId);
      ok = true;
    }
  } else if (token.kind === 'ap') {
    const a = (state.appliances || []).find(x => x.id === token.applianceId);
    const t2 = a && (a.tasks || []).find(x => x.id === token.taskId);
    if (t2) { t2.last_done_on = token.prevLast; t2.next_due_on = token.prevNext; ok = true; }
    state.appliance_logs = (state.appliance_logs || []).filter(l => l.id !== token.logId);
  }
  if (ok) st.save('undo');
  return ok;
}

function completeApplianceTask(state, applianceId, taskId) {
  const token = applyApplianceTask(state, applianceId, taskId);
  if (!token) return;
  toast(`${token.label} 완료 — 다음 ${token.nextDue}`, { action: '되돌리기', onAction: () => undoCareComplete(token) });
}
function completeConsumableCycle(state, consId) {
  const token = applyConsumableCycle(state, consId);
  if (!token) return;
  toast(`${token.label} 완료 — 다음 ${token.nextDue}`, { action: '되돌리기', onAction: () => undoCareComplete(token) });
}
function completeHomeCare(state, hcId) {
  const token = applyHomeCare(state, hcId);
  if (!token) return;
  toast(`${token.label} 완료 — 다음 ${token.nextDue}`, { action: '되돌리기', onAction: () => undoCareComplete(token) });
}

// v1.2.7 — 홈 '임박' 시트 등 다른 화면에서도 같은 케어 완료 처리를 바로 쓸 수 있는 공용 진입점.
//  careKey: getUpcoming() 이 붙는 'hc-<id>' | 'cons-<id>' | 'ap-<taskId>' · ref: 가전 작업이면 applianceId
//  완료 시 next_due_on 을 다음 주기로 넘기고 로그를 남기며, 되돌리기 토스트는 기존 함수 그대로 띄운다.
export function completeCare(careKey, ref = null) {
  const st = window.__rakhome && window.__rakhome.store;
  if (!st) return false;
  const state = st.state;
  const k = String(careKey || '');
  if (k.startsWith('hc-')) {
    const id = k.slice(3);
    if (!(state.home_care || []).some(x => x.id === id)) return false;
    completeHomeCare(state, id);
    return true;
  }
  if (k.startsWith('cons-')) {
    const id = k.slice(5);
    if (!(state.consumables || []).some(x => x.id === id)) return false;
    completeConsumableCycle(state, id);
    return true;
  }
  if (k.startsWith('ap-')) {
    const tid = k.slice(3);
    const ap = (state.appliances || []).find(a => a.id === ref && (a.tasks || []).some(t => t.id === tid))
      || (state.appliances || []).find(a => (a.tasks || []).some(t => t.id === tid));
    if (!ap) return false;
    const tk = (ap.tasks || []).find(t => t.id === tid);
    if (!tk.cycle_days) { completeApplianceTask(state, ap.id, tid); return false; } // 기존 안내 토스트('주기가 미확인…') 그대로
    completeApplianceTask(state, ap.id, tid);
    return true;
  }
  return false;
}

// v1.2.8 — 홈 '임박' 시트 ○↔✓ 토글 전용: 완료(토스트 없음) → 토큰 반환, 되돌리기 → undoCareComplete.
export function toggleCareDone(careKey, ref = null) {
  const st = window.__rakhome && window.__rakhome.store;
  if (!st) return null;
  const state = st.state;
  const k = String(careKey || '');
  if (k.startsWith('hc-')) {
    const id = k.slice(3);
    if (!(state.home_care || []).some(x => x.id === id)) return null;
    return applyHomeCare(state, id);
  }
  if (k.startsWith('cons-')) {
    const id = k.slice(5);
    if (!(state.consumables || []).some(x => x.id === id)) return null;
    return applyConsumableCycle(state, id);
  }
  if (k.startsWith('ap-')) {
    const tid = k.slice(3);
    const ap = (state.appliances || []).find(a => a.id === ref && (a.tasks || []).some(t => t.id === tid))
      || (state.appliances || []).find(a => (a.tasks || []).some(t => t.id === tid));
    if (!ap) return null;
    return applyApplianceTask(state, ap.id, tid);
  }
  return null;
}

// ── 소진 예상일 ───────────────────────────────
function estimateDepletion(state, c) {
  if (c.care_type !== 'stock') return null;
  const logs = (state.consumable_logs || []).filter(l => l.consumable_id === c.id && l.action === 'use');
  if (logs.length < 2) return { ok: false, note: '기록 모으는 중' };
  const first = logs.map(l => l.logged_on).sort()[0];
  const days = Math.max(1, Math.round((new Date(todayKST() + 'T00:00:00Z') - new Date(first + 'T00:00:00Z')) / 86400000) + 1);
  if (days < 7) return { ok: false, note: '기록 모으는 중 (7일 이상 필요)' };
  const total = logs.reduce((a, l) => a + (Number(l.qty) || 1), 0);
  const perDay = total / days;
  if (perDay <= 0 || c.current_qty == null) return { ok: false, note: '기록 모으는 중' };
  const leftDays = Math.floor(Number(c.current_qty) / perDay);
  return { ok: true, date: addDays(todayKST(), leftDays), leftDays };
}

// ── 렌더: 소모품 ───────────────────────────────
function renderStock(state) {
  const today = todayKST();
  const stocks = state.consumables.filter(c => c.care_type === 'stock');
  const cycles = state.consumables.filter(c => c.care_type === 'cycle');
  const stockCard = (c) => {
    const low = c.current_qty != null && c.reorder_threshold != null && c.current_qty <= c.reorder_threshold;
    const est = estimateDepletion(state, c);
    return `<div class="card item-card drag-item" data-drag-item data-id="${esc(c.id)}">
      <div class="item-head">
        <button type="button" class="drag-handle" data-drag-handle aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기">⠿</button>
        <div class="grow">
          <div class="item-title">${esc(c.name)} ${low ? '<span class="badge tone-danger">부족</span>' : ''}${c.needs_check ? ' <span class="check-need">확인 필요</span>' : ''}</div>
          <div class="item-sub">${c.reorder_threshold != null ? `${esc(fmtQty(c.reorder_threshold, c.unit))} 남으면 알림` : '<span class="chip-unknown">알림 기준 미입력</span>'}${c.unit_price_memo ? ' · ' + esc(c.unit_price_memo) : ''}</div>
        </div>
        <div class="right row" style="gap:2px;align-items:center;justify-content:flex-end">
          <div class="qty-big">${c.current_qty != null ? esc(fmtQty(c.current_qty, c.unit)) : '<span class="chip-unknown">미입력</span>'}</div>
        </div>
      </div>
      <div class="item-line">${est ? (est.ok ? `다 떨어질 날 ${esc(est.date)} <span class="dday tone-${ddayInfo(est.date, today).tone}">${esc(ddayInfo(est.date, today).label)}</span>` : esc(est.note)) : ''}</div>
      <div class="stock-controls">
        <button type="button" class="btn ghost" data-act="stock-use" data-id="${esc(c.id)}">−1 쓰기</button>
        <button type="button" class="btn soft" data-act="stock-restock" data-id="${esc(c.id)}">+ 구매</button>
      </div>
      <div class="row between mt4">
        <button type="button" class="link-btn" data-act="cons-edit" data-id="${esc(c.id)}">수량·알림 수정</button>
        <button type="button" class="link-btn" data-act="cons-product-change" data-id="${esc(c.id)}">제품 변경</button>
      </div>
    </div>`;
  };
  const cycleCard = (c) => {
    const info = c.next_due_on ? ddayInfo(c.next_due_on, today) : null;
    return `<div class="card item-card">
      <div class="item-head">
        <div class="grow"><div class="item-title">${esc(c.name)}</div>
          <div class="item-sub">${c.cycle_days ? `${c.cycle_days}일마다` : '주기 미입력'} · 마지막 ${c.last_replaced_on ? esc(c.last_replaced_on) : '미입력'}</div></div>
        <div class="right">${c.next_due_on ? `<div>${ddayChip(c.next_due_on, today)}</div>` : '<span class="chip-unknown">완료일 미입력</span>'}</div>
      </div>
      <div class="stock-controls">
        <button type="button" class="btn ok" data-act="cons-cycle-done" data-id="${esc(c.id)}">교체 완료</button>
        <button type="button" class="btn ghost" data-act="cons-edit" data-id="${esc(c.id)}">✏️ 수정</button>
      </div>
    </div>`;
  };
  return `<div class="stack">
    <div class="row" style="justify-content:flex-end"><button class="btn primary sq" type="button" data-act="cons-add" data-type="stock">+ 소모품 추가</button></div>
    ${stocks.length ? `<div class="stack" data-drag-sort="consumables">${stocks.map(stockCard).join('')}</div>` : '<div class="empty">수량 관리 소모품이 없어요 · + 소모품 추가</div>'}
    <div class="section-head"><h3 class="section-title" style="font-size:14px">주기 맞춰 바꾸는 것</h3><button class="btn ghost sq" type="button" data-act="cons-add" data-type="cycle">+ 추가</button></div>
    ${cycles.length ? `<div class="grid2">${cycles.map(cycleCard).join('')}</div>` : ''}
  </div>`;
}

// ── 렌더: 가전 ───────────────────────────────
function renderAppliances(state) {
  const today = todayKST();
  const active = state.appliances.filter(a => a.status === 'active');
  const replaced = state.appliances.filter(a => a.status === 'replaced');
  const robot = getNextRobotRun(state, today);
  const cards = active.map(ap => {
    const isRobot = (ap.kind || '').includes('로봇청소기');
    const linked = ap.ownership_type === 'rental' && ap.linked_recurring_id ? state.recurring.find(r => r.id === ap.linked_recurring_id) : null;
    const routines = isRobot ? (state.robot_routines || []).filter(r => r.appliance_id === ap.id) : [];
    const tasks = (ap.tasks || []).map(tk => {
      const info = tk.next_due_on ? ddayInfo(tk.next_due_on, today) : null;
      return `<div class="task-row">
        <div class="task-main">
          <div class="task-name">${esc(tk.name)} <span class="badge tone-${SRC_TONE[tk.cycle_source] || 'muted'}">${esc(SRC_LABEL[tk.cycle_source] || '표준')}</span></div>
          <div class="task-meta">${tk.cycle_days ? `${tk.cycle_days}일마다${tk.season_month ? ` · ${tk.season_month}월 권장` : ''}` : '<span class="chip-unknown">주기 미확인</span>'}${tk.last_done_on ? ' · 마지막 ' + esc(tk.last_done_on) : ''}</div>
        </div>
        <div class="task-actions">
          ${tk.next_due_on ? `<span class="dday tone-${info.tone}">${esc(info.label)}</span>` : ''}
          <button type="button" class="btn ghost sq" data-act="task-edit" data-ap="${esc(ap.id)}" data-tk="${esc(tk.id)}" aria-label="주기 수정">✏️</button>
          ${tk.cycle_days ? `<button type="button" class="btn soft sq" data-act="task-done" data-ap="${esc(ap.id)}" data-tk="${esc(tk.id)}">완료</button>` : `<button type="button" class="btn soft sq" data-act="task-edit" data-ap="${esc(ap.id)}" data-tk="${esc(tk.id)}">주기 설정</button>`}
        </div>
      </div>`;
    }).join('');
    const routineHTML = isRobot ? `<div class="routine-box">
      <div class="row between"><span class="small bold">SmartThings 자동 청소 루틴</span><button class="link-btn" type="button" data-act="routine-add" data-ap="${esc(ap.id)}">+ 루틴 추가</button></div>
      ${routines.length ? routines.map(rt => `<div class="routine-row"><span class="grow">${esc(rt.routine_name)} · ${(rt.days_of_week || []).map(d => ['일', '월', '화', '수', '목', '금', '토'][d]).join('·')} ${esc(rt.run_time || '')}${rt.zones ? ' · ' + esc(rt.zones) : ''}${rt.mode ? ' · ' + esc(rt.mode) : ''} ${rt.is_active ? '' : '<span class="badge tone-muted">꺼짐</span>'}</span><button type="button" class="btn icon ghost" data-act="routine-edit" data-ap="${esc(ap.id)}" data-id="${esc(rt.id)}" aria-label="루틴 수정">✏️</button></div>`).join('') : '<div class="tiny muted">미입력 — 본체 SmartThings QR/앱의 루틴(요일·시간·구역·모드)을 등록하세요</div>'}
      ${robot ? `<div class="tiny muted" style="margin-top:4px">다음 자동 청소: ${esc(robot.isToday ? '오늘' : robot.isTomorrow ? '내일' : prettyDate(robot.date, false))} ${esc(robot.time)}${robot.routes || ''}${robot.zones ? ' · ' + esc(robot.zones) : ''}</div>` : ''}
    </div>` : '';
    return `<div class="card item-card">
      <div class="item-head">
        <div class="grow">
          <div class="item-title">${esc(ap.brand || '')} ${esc(ap.kind || '')}</div>
          <div class="item-sub">${esc(ap.model_name || '모델명 미입력')} ${ap.model_confirmed ? '<span class="badge tone-ok">모델 확인</span>' : '<span class="check-need">후보 · 라벨 확인</span>'}</div>
          <div class="item-line"><span class="badge tone-muted">${ap.ownership_type === 'rental' ? '렌탈' : '구매'}</span>${ap.location ? `<span>${esc(ap.location)}</span>` : ''}${ap.installed_on ? `<span>설치 ${esc(ap.installed_on)}</span>` : ''}${ap.filter_part_no ? `<span>품번 ${esc(ap.filter_part_no)}</span>` : ''}</div>
        </div>
        <button type="button" class="btn soft sq" data-act="model-replace" data-id="${esc(ap.id)}">모델 교체</button>
      </div>
      ${linked ? `<button type="button" class="rental-box" style="width:100%;text-align:left" data-act="rental-view" data-id="${esc(linked.id)}">
        <span>🔁 렌탈 계약: ${esc(linked.name)} · 월 렌탈료 ${linked.amount != null ? esc(fmtWon(linked.amount)) : '미확인'} · 결제일 ${linked.pay_day ? linked.pay_day + '일' : '미확인'}${linked.due_date ? ' · 만기 ' + esc(linked.due_date) : ''}</span><span style="flex:none">›</span></button>` : ''}
      ${ap.memo ? `<div class="item-line">${esc(ap.memo)}</div>` : ''}
      ${tasks || '<div class="empty mt8">등록된 케어 작업이 없어요</div>'}
      ${routineHTML}
      <div class="row between mt8"><button type="button" class="link-btn" data-act="ap-task-add" data-ap="${esc(ap.id)}">+ 작업 추가</button>${replaced.some(r => r.kind === ap.kind) ? `<button type="button" class="link-btn" data-act="model-history" data-kind="${esc(ap.kind)}">교체 이력 보기 ›</button>` : ''}</div>
    </div>`;
  }).join('');
  return `<div class="stack">
    <div class="row between"><span></span><button class="btn primary sq" type="button" data-act="ap-add">+ 가전 추가</button></div>
    ${active.length ? `<div class="grid2">${cards}</div>` : '<div class="empty">등록된 가전이 없어요</div>'}
  </div>`;
}

// ── 렌더: 패브릭 ───────────────────────────────
function renderFabric(state) {
  const today = todayKST();
  const list = state.consumables.filter(c => c.care_type === 'fabric');
  const cards = list.map(c => {
    const info = c.next_due_on ? ddayInfo(c.next_due_on, today) : null;
    const isTowel = c.care_type === 'fabric' && (c.name || '').includes('수건') && !(c.name || '').includes('샤워');
    return `<div class="card item-card">
      <div class="item-head">
        <div class="grow">
          <div class="item-title">${esc(c.name)}</div>
          <div class="item-sub">${c.cycle_days ? `${c.cycle_days}일마다` : '주기 미입력'}${c.assignee ? ' · ' + esc(ownerName(state, c.assignee)) : ''} · 마지막 ${c.last_replaced_on ? esc(c.last_replaced_on) : '미입력'}</div>
          ${c.season_note ? `<div class="item-line">${esc(c.season_note)}</div>` : ''}
        </div>
        <div class="right">${c.next_due_on ? ddayChip(c.next_due_on, today) : '<span class="chip-unknown">완료일 미입력</span>'}</div>
      </div>
      <div class="stock-controls">
        <button type="button" class="btn ok" data-act="fabric-done" data-id="${esc(c.id)}">${isTowel ? '새 수건으로 교체' : '세탁 완료'}</button>
        <button type="button" class="btn ghost" data-act="fabric-edit" data-id="${esc(c.id)}">수정</button>
      </div>
    </div>`;
  }).join('');
  return `<div class="stack">
    <div class="row" style="justify-content:flex-end"><button class="btn primary sq" type="button" data-act="fabric-add">+ 세탁 추가</button></div>
    ${list.length ? `<div class="grid2">${cards}</div>` : '<div class="empty">등록된 세탁 항목이 없어요</div>'}
  </div>`;
}

// ── 렌더: 청소·게코 ───────────────────────────────
function renderClean(state) {
  const today = todayKST();
  const groups = {};
  for (const hc of state.home_care) { (groups[hc.group_name] = groups[hc.group_name] || []).push(hc); }
  const geckoType = state.profile.gecko_enclosure_type || 'paper';
  const cards = Object.entries(groups).map(([g, list]) => {
    const isGecko = g.includes('게코');
    return `<div class="card item-card">
      <div class="item-head"><div class="grow"><div class="item-title">${isGecko ? '🦎 ' : '🚽 '}${esc(g)}</div><div class="item-sub">${isGecko ? '크레스티드 게코 사육장' : '화장실 청소'}</div></div><button type="button" class="btn ghost sq" data-act="hc-add" data-group="${esc(g)}">+ 작업</button></div>
      ${isGecko ? `<div class="row mt8" style="gap:6px"><span class="small bold">사육장 형태</span>
        <div class="seg grow"><button type="button" class="${geckoType === 'paper' ? 'active' : ''}" data-act="gecko-type" data-type="paper">일반(키친타올)</button><button type="button" class="${geckoType === 'bioactive' ? 'active' : ''}" data-act="gecko-type" data-type="bioactive">바이오액티브</button></div></div>` : ''}
      ${list.map(hc => {
        const info = hc.next_due_on ? ddayInfo(hc.next_due_on, today) : null;
        return `<div class="task-row">
          <div class="task-main"><div class="task-name">${esc(hc.name)}</div>
            <div class="task-meta">${hc.cycle_days}일마다 · 마지막 ${hc.last_done_on ? esc(hc.last_done_on) : '미입력'}${hc.assignee ? ' · ' + esc(ownerName(state, hc.assignee)) : ''}</div></div>
          <div class="task-actions">${hc.next_due_on ? `<span class="dday tone-${info.tone}">${esc(info.label)}</span>` : '<span class="chip-unknown">완료일 미입력</span>'}
            <button type="button" class="btn ghost sq" data-act="hc-edit" data-id="${esc(hc.id)}" aria-label="수정">✏️</button>
            <button type="button" class="btn soft sq" data-act="hc-done" data-id="${esc(hc.id)}">청소 완료</button></div>
        </div>`;
      }).join('')}
    </div>`;
  }).join('');
  const hasPlant = state.home_care.some(hc => (hc.group_name || '').includes('반려식물'));
  const plantGuide = hasPlant ? `<details class="card tight" id="plant-guide-card">
    <summary class="bold small" style="cursor:pointer;min-height:44px;display:flex;align-items:center">🌱 초보 식물 관리 가이드 (분갈이·물주기·비료·이상 신호)</summary>
    <div class="small muted mt4" style="line-height:1.7">
      <b>분갈이 필요 신호 3가지</b><br>① 배수구로 뿌리가 삐져나올 때 ② 물을 줘도 흙에 안 스미고 쭉 빠질 때 ③ 화분이 꽉 차서 물이 금방 마를 때<br>
      <b>분갈이 시기</b> · 안스리움 계열 추정: 1~2년마다 봄(4~5월) 권장 · 보석금전수 계열 추정: 2~3년마다 또는 화분이 벌어지거나 뿌리가 뻗고 나올 때 · <b>겨울철 분갈이 금지</b><br>
      <b>흙</b> · 배수 잘 되는 관엽용 상토 + 펄라이트/마사토 섞기(보석금전수는 배수 더 좋게)<br>
      <b>비료</b> · 봄~가을 성장기에만 월 1회 액비/알비료(겨울·분갈이 직후 금지)<br>
      <b>잎 관리</b> · 젖은 부드러운 천으로 한 달에 한 번 잎 먼지 닦기<br>
      <b>이상 신호</b> · 노란 잎/무름 = 과습 의심 → 물 멈추고 통풍 · 잎 끝 바삭/처짐 = 건조 의심 → 흙 속 확인 후 흠뻑 주기<br>
      <span class="tiny">화분 2종은 사진으로 추정한 품종이에요 — 실물 확인 가능.</span>
    </div>
  </details>` : '';
  return `<div class="stack">
    ${cards || '<div class="empty">등록된 청소·반려동물 케어가 없어요</div>'}
    ${plantGuide}
  </div>`;
}

// ── 렌더: 장보기 ───────────────────────────────
function renderShopping(state) {
  const list = [...state.shopping];
  const rows = list.map(s => `<div class="shop-row drag-item${s.checked ? ' checked' : ''}" data-drag-item data-id="${esc(s.id)}">
    <button type="button" class="drag-handle" data-drag-handle aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기">⠿</button>
    <button type="button" class="check-circle${s.checked ? ' done' : ''}" data-act="shop-toggle" data-id="${esc(s.id)}" aria-label="구매 완료">${s.checked ? '✓' : ''}</button>
    <div class="entry-main"><div class="shop-name entry-title">${esc(s.name)}${s.qty ? ' · ' + esc(s.qty) : ''}</div>
      <div class="entry-sub">${s.auto || s.source_consumable_id ? '<span class="badge tone-accent">자동 추가</span>' : ''}${s.store_hint ? ' ' + esc(s.store_hint) : ''}${s.source_consumable_id ? ' · 구매 완료 시 수량 반영' : ''}</div></div>
    <button type="button" class="btn danger icon" data-act="shop-del" data-id="${esc(s.id)}" aria-label="삭제" title="삭제">🗑️</button>
  </div>`).join('');
  return `<div class="stack">
    <div class="row" style="justify-content:flex-end"><button class="btn primary sq" type="button" data-act="shop-add">+ 장보기 추가</button></div>
    ${rows ? `<div class="card tight" data-drag-sort="shopping">${rows}</div>` : '<div class="empty">장보기 목록이 비어 있어요</div>'}
  </div>`;
}

export function render(state) {
  const today = todayKST();
  const filter = state.settings.care_filter || 'stock';
  const cs = getCareSummary(state, today);
  const chip = (k, l) => `<button type="button" class="chip${filter === k ? ' active' : ''}" data-act="care-filter" data-filter="${k}">${l}</button>`;
  const body = filter === 'appliance' ? renderAppliances(state) : filter === 'fabric' ? renderFabric(state) : filter === 'clean' ? renderClean(state) : filter === 'shopping' ? renderShopping(state) : filter === 'health' ? renderHealth(state) : filter === 'cycle' ? renderCycle(state) : renderStock(state);
  const lowCount = state.consumables.filter(c => c.care_type === 'stock' && c.current_qty != null && c.reorder_threshold != null && c.current_qty <= c.reorder_threshold).length;
  const immin = cs.dueSoon.filter(u => !(u.type === 'care' && u.dday && u.dday.days > 7)).length;
  return `<div class="stack">
    <div class="page-head"><h2 class="page-title">케어</h2><div class="page-sub">부족 ${lowCount} · 임박 ${immin} · 오늘 ${cs.todayCare.length}</div></div>
    <div class="tab-sticky"><div class="chip-row care-chips" role="tablist">${chip('stock', '소모품')}${chip('appliance', '가전')}${chip('fabric', '세탁')}${chip('clean', '청소')}${chip('shopping', '장보기')}${chip('health', '건강')}${chip('cycle', '생리')}</div></div>
    <div class="care-recap">끝낸 일 ${cs.monthDone}</div>
    ${body}
  </div>`;
}

// ── 시트들 ───────────────────────────────
function openConsumableSheet(state, ctx, id = null, presetType = 'stock') {
  const c = id ? state.consumables.find(x => x.id === id) : null;
  const type = c ? c.care_type : presetType;
  const origType = type;
  const html = `<div class="form-stack">
    <div class="form-grid">
      <div class="field full"><label for="cs-name">이름</label><input class="input" id="cs-name" value="${esc(c ? c.name : '')}" placeholder="예: 화장실 휴지"></div>
      <div class="field"><label for="cs-type">관리 방식</label><select class="input" id="cs-type"><option value="stock"${type === 'stock' ? ' selected' : ''}>수량 관리</option><option value="cycle"${type === 'cycle' ? ' selected' : ''}>주기 교체</option><option value="fabric"${type === 'fabric' ? ' selected' : ''}>세탁 주기</option></select></div>
      <div class="field"><label for="cs-unit">단위</label><input class="input" id="cs-unit" value="${esc(c && c.unit ? c.unit : '')}" placeholder="예: 롤·팩"></div>
      <div class="field"><label for="cs-qty">남은 수량</label><input class="input" id="cs-qty" inputmode="decimal" value="${c && c.current_qty != null ? c.current_qty : ''}" placeholder="모르면 비움"></div>
      <div class="field"><label for="cs-th">알림 기준</label><input class="input" id="cs-th" inputmode="decimal" value="${c && c.reorder_threshold != null ? c.reorder_threshold : ''}" placeholder="예: 2"></div>
      <div class="field"><label for="cs-cycle">주기(일)</label><input class="input" id="cs-cycle" inputmode="numeric" value="${c && c.cycle_days ? c.cycle_days : ''}" placeholder="예: 90"></div>
      <div class="field"><label for="cs-last">마지막 교체/세탁일</label>${dateInputHTML('cs-last', c && c.last_replaced_on ? c.last_replaced_on : '', { label: '마지막 교체/세탁일' })}</div>
      <div class="field"><label for="cs-assignee">담당</label><select class="input" id="cs-assignee">${[['shared', '공동'], ['me', memberName(state.profile, 'me')], ['wife', memberName(state.profile, 'wife')]].map(([v, l]) => `<option value="${v}"${(c ? c.assignee : 'shared') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="field full"><label for="cs-price">단가 메모</label><input class="input" id="cs-price" value="${esc(c && c.unit_price_memo ? c.unit_price_memo : '')}" placeholder="예: 30롤 19,900원 · 쿠팡"></div>
      <div class="field full"><label for="cs-season">계절·상태 메모</label><input class="input" id="cs-season" value="${esc(c && c.season_note ? c.season_note : '')}" placeholder="예: 여름·땀 많을 때 단축"></div>
    </div>
    <div class="field"><label for="cs-memo">메모</label><input class="input" id="cs-memo" value="${esc(c && c.memo ? c.memo : '')}" placeholder="비워도 돼요"></div>
  </div>`;
  const foot = `${c ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  let mounted = false;
  openSheet({
    title: c ? '소모품 수정' : '소모품 추가', html, foot, dirty: () => mounted, wide: true,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      sheet.addEventListener('input', () => { mounted = true; });
      q('[data-cancel]').addEventListener('click', () => { mounted = false; closeSheet(true); });
      q('[data-save]').addEventListener('click', () => {
        const name = textOrNull(q('#cs-name').value);
        if (!name) { toast('이름을 입력해 주세요'); return; }
        const ct = q('#cs-type').value;
        const payload = {
          name, care_type: ct, unit: textOrNull(q('#cs-unit').value), current_qty: numOrNull(q('#cs-qty').value),
          reorder_threshold: numOrNull(q('#cs-th').value), cycle_days: numOrNull(q('#cs-cycle').value),
          last_replaced_on: textOrNull(q('#cs-last').value), assignee: q('#cs-assignee').value,
          unit_price_memo: textOrNull(q('#cs-price').value), season_note: textOrNull(q('#cs-season').value), memo: textOrNull(q('#cs-memo').value),
        };
        if (ct !== 'stock' && payload.cycle_days) {
          payload.cycle_source = c && c.cycle_source === 'custom' ? 'custom' : (origType !== ct ? 'standard' : (c ? c.cycle_source : 'standard'));
          if (payload.last_replaced_on) payload.next_due_on = nextDueFrom(payload.cycle_days, null, payload.last_replaced_on);
        }
        mounted = false;
        const st = store();
        if (c) Object.assign(c, payload);
        else st.state.consumables.push({ id: uid('cons'), category: ct, cycle_source: 'standard', last_restocked_on: null, next_due_on: null, est_depletion_on: null, preferred_product: null, condition_memo: null, product_version: 1, product_history: [], photo_path: null, needs_check: false, ...payload });
        st.save('cons');
        closeSheet(true);
        toast(c ? '수정했어요' : `${name} 추가했어요`);
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => { mounted = false; closeSheet(true); const st = store(); st.state.consumables = st.state.consumables.filter(x => x.id !== c.id); st.save('cons-del'); toast('삭제했어요'); });
      mounted = true;
    },
  });
}

function openRestockSheet(state, ctx, consumableId, prefillQty = null) {
  const c = state.consumables.find(x => x.id === consumableId);
  if (!c) return;
  const html = `<div class="form-stack">
    <div class="card soft tight"><b>${esc(c.name)}</b> · 남은 수량 ${c.current_qty != null ? esc(fmtQty(c.current_qty, c.unit)) : '미입력'}${c.reorder_threshold != null ? ` · 알림 기준 ${esc(fmtQty(c.reorder_threshold, c.unit))}` : ''}</div>
    <div class="field"><label for="rs-qty">구매 수량 (더할 개수)</label><div class="input-wrap"><input class="input" id="rs-qty" inputmode="decimal" value="${prefillQty != null ? prefillQty : ''}" placeholder="예: 30"><span class="suffix">${esc(c.unit || '')}</span></div></div>
    <div class="field"><label for="rs-price">단가·구매처 메모(선택)</label><input class="input" id="rs-price" value="${esc(c.unit_price_memo || '')}" placeholder="예: 30롤 19,900원 · 쿠팡"></div>
  </div>`;
  openSheet({
    title: '+ 구매 (남은 수량 반영)', html, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>반영</button>',
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const qty = numOrNull(sheet.querySelector('#rs-qty').value) ?? 1;
        const st = store();
        const cur = st.state.consumables.find(x => x.id === consumableId);
        cur.current_qty = Number(cur.current_qty || 0) + qty;
        cur.last_restocked_on = todayKST();
        const pm = textOrNull(sheet.querySelector('#rs-price').value); if (pm) cur.unit_price_memo = pm;
        cur.product_version = cur.product_version || 1;
        st.state.consumable_logs.push({ id: uid('cl'), consumable_id: cur.id, action: 'restock', qty, version: cur.product_version, logged_on: todayKST(), logged_by: 'local' });
        st.save('restock');
        closeSheet(true);
        toast(`${cur.name} +${qty}${cur.unit || ''} → 현재 ${cur.current_qty}${cur.unit || ''}`);
      });
    },
  });
}

function openProductChangeSheet(state, ctx, id) {
  const c = state.consumables.find(x => x.id === id);
  if (!c) return;
  const html = `<div class="form-stack">
    <div class="card soft tight small">제품을 바꾸면 이전 제품은 기록으로 남고, 새 제품 기준으로 남은 수량·가격·다 떨어지는 속도를 다시 계산해요.</div>
    <div class="field"><label for="pc-name">새 제품명</label><input class="input" id="pc-name" value="${esc(c.name)}"></div>
    <div class="form-grid">
      <div class="field"><label for="pc-unit">단위</label><input class="input" id="pc-unit" value="${esc(c.unit || '')}"></div>
      <div class="field"><label for="pc-qty">새 제품 남은 수량</label><input class="input" id="pc-qty" inputmode="decimal" placeholder="구매 수량"></div>
      <div class="field full"><label for="pc-price">단가 메모</label><input class="input" id="pc-price" value="${esc(c.unit_price_memo || '')}" placeholder="예: 30롤 21,900원 · 쿠팡"></div>
    </div>
  </div>`;
  openSheet({
    title: '제품 변경', html, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>바꾸기</button>',
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const name = textOrNull(sheet.querySelector('#pc-name').value);
        if (!name) { toast('제품명을 입력해 주세요'); return; }
        const oldV = c.product_version || 1;
        c.product_history = c.product_history || [];
        c.product_history.push({ version: oldV, name: c.name, unit: c.unit, current_qty_at_change: c.current_qty, unit_price_memo: c.unit_price_memo, est_depletion_on: c.est_depletion_on, ended_on: todayKST() });
        c.product_version = oldV + 1;
        c.name = name;
        c.unit = textOrNull(sheet.querySelector('#pc-unit').value);
        const nq = numOrNull(sheet.querySelector('#pc-qty').value);
        c.current_qty = nq != null ? nq : c.current_qty;
        c.unit_price_memo = textOrNull(sheet.querySelector('#pc-price').value);
        c.est_depletion_on = null;
        if (c.care_type !== 'stock') { c.last_replaced_on = todayKST(); if (c.cycle_days) c.next_due_on = nextDueFrom(c.cycle_days, null, todayKST()); }
        store().save('product-change');
        closeSheet(true);
        toast('제품을 바꿨어요');
      });
    },
  });
}

function openTaskCycleSheet(state, ctx, apId, tkId) {
  const ap = state.appliances.find(a => a.id === apId);
  const tk = ap && (ap.tasks || []).find(t => t.id === tkId);
  if (!tk) return;
  const html = `<div class="form-stack">
    <div class="card soft tight small"><b>${esc(ap.kind)} · ${esc(tk.name)}</b><br>주기를 바꾸면 '바꾼 주기'로 저장돼요. 모르면 비워 둬도 돼요.</div>
    <div class="form-grid">
      <div class="field"><label for="tc-days">주기(일)</label><input class="input" id="tc-days" inputmode="numeric" value="${tk.cycle_days || ''}" placeholder="예: 30"></div>
      <div class="field"><label for="tc-season">계절 작업 권장 월(선택)</label><input class="input" id="tc-season" inputmode="numeric" value="${tk.season_month || ''}" placeholder="예: 4"></div>
      <div class="field"><label for="tc-last">마지막 완료일(선택)</label>${dateInputHTML('tc-last', tk.last_done_on || '', { label: '마지막 완료일' })}</div>
    </div>
    <div class="field"><label for="tc-taskname">작업 이름</label><input class="input" id="tc-taskname" value="${esc(tk.name)}"></div>
    <button class="btn danger auto" type="button" data-del>작업 삭제</button>
  </div>`;
  openSheet({
    title: '케어 작업 주기 수정', html, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const days = numOrNull(q('#tc-days').value);
        tk.cycle_days = days && days > 0 ? Math.round(days) : null;
        const sm = numOrNull(q('#tc-season').value);
        tk.season_month = sm && sm >= 1 && sm <= 12 ? Math.round(sm) : null;
        tk.last_done_on = textOrNull(q('#tc-last').value);
        tk.name = textOrNull(q('#tc-taskname').value) || tk.name;
        tk.cycle_source = tk.cycle_source === 'official' && !days ? 'standard' : 'custom';
        tk.next_due_on = tk.cycle_days && tk.last_done_on ? nextDueFrom(tk.cycle_days, tk.season_month, tk.last_done_on) : null;
        store().save('task-edit');
        closeSheet(true);
        toast('주기를 저장했어요');
      });
      q('[data-del]').addEventListener('click', () => {
        ap.tasks = ap.tasks.filter(t => t.id !== tk.id);
        store().save('task-del'); closeSheet(true); toast('작업을 삭제했어요');
      });
    },
  });
}

function openModelReplaceSheet(state, ctx, apId) {
  const old = state.appliances.find(a => a.id === apId);
  if (!old) return;
  let lookup = lookupModel(old.kind, old.brand, old.model_name || '');
  let selectedSource = lookup.source;
  let selectedTasks = lookup.tasks;
  let selectedNote = lookup.note;
  let confirmed = false;

  function compareHTML(brand, model, kind) {
    lookup = lookupModel(kind || old.kind, brand, model);
    selectedTasks = lookup.tasks; selectedNote = lookup.note; selectedSource = lookup.source;
    const oldTasks = old.tasks || [];
    const names = new Set([...oldTasks.map(t => t.name), ...selectedTasks.map(t => t.name)]);
    const rows = Array.from(names).map(nm => {
      const o = oldTasks.find(t => t.name === nm);
      const n = selectedTasks.find(t => t.name === nm);
      const fmt = t => t ? (t.cycle_days ? `${t.cycle_days}일${t.season_month ? ` (${t.season_month}월)` : ''}` : '미확인') : '—';
      const changed = (o && o.cycle_days) !== (n && n.cycle_days);
      return `<div class="row between" style="padding:5px 0;border-bottom:1px solid var(--line);min-height:34px"><span class="small bold">${esc(nm)}${changed ? ' <span class="badge tone-accent">변경</span>' : ''}</span><span class="small num">${fmt(o)} → <b>${fmt(n)}</b></span></div>`;
    }).join('');
    return `<div class="card soft tight"><div class="small bold">주기 비교 · <span class="badge tone-${SRC_TONE[selectedSource]}">${esc(SRC_LABEL[selectedSource] || '보통 주기')}</span></div>
      <div class="mt4">${rows || '<div class="empty">제안할 작업이 없어요 — 새 가전 등록 후 작업을 직접 추가하세요</div>'}</div>
      <div class="tiny muted mt4">${esc(selectedNote || '')}</div></div>`;
  }

  const html = `<div class="form-stack">
    <div class="card accent tight small">기존 모델은 삭제되지 않고 <b>교체 이력</b>으로 남아요. 새 모델의 기준 주기로 다음 예정일을 다시 계산하고, 이전 모델 알림은 자동으로 빠져요.</div>
    <div class="form-grid">
      <div class="field"><label for="mr-brand">브랜드</label><input class="input" id="mr-brand" value="${esc(old.brand || '')}"></div>
      <div class="field"><label for="mr-kind">종류</label><input class="input" id="mr-kind" value="${esc(old.kind || '')}"></div>
      <div class="field full"><label for="mr-model">새 모델명 (라벨의 정확한 모델명)</label><input class="input" id="mr-model" value="" placeholder="예: DW30FB305CW0"></div>
      <div class="field"><label for="mr-part">호환 필터 품번(선택)</label><input class="input" id="mr-part" value="${esc(old.filter_part_no || '')}"></div>
      <div class="field"><label for="mr-installed">설치일</label>${dateInputHTML('mr-installed', todayKST(), { label: '설치일' })}</div>
    </div>
    <div id="mr-compare">${compareHTML(old.brand, old.model_name || '', old.kind)}</div>
    <div class="check-need" id="mr-hint">새 모델명을 입력하면 제품 기준 주기나 보통 주기를 제안해요.</div>
  </div>`;
  const foot = '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>교체 적용</button>';
  let mounted = false;
  openSheet({
    title: '모델 교체', html, foot, wide: true, dirty: () => mounted,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      const refresh = () => {
        q('#mr-compare').innerHTML = compareHTML(q('#mr-brand').value.trim(), q('#mr-model').value.trim(), q('#mr-kind').value.trim());
        mounted = true;
      };
      ['#mr-brand', '#mr-kind', '#mr-model'].forEach(sel => q(sel).addEventListener('input', refresh));
      q('#mr-compare').addEventListener('click', refresh);
      q('[data-cancel]').addEventListener('click', () => { mounted = false; closeSheet(true); });
      q('[data-save]').addEventListener('click', () => {
        if (confirmed) return; // 중복 탭 잠금
        const model = q('#mr-model').value.trim();
        if (!model) { toast('새 모델명을 입력해 주세요'); return; }
        confirmed = true; mounted = false;
        const st = store();
        const kind = q('#mr-kind').value.trim() || old.kind;
        const brand = q('#mr-brand').value.trim() || old.brand;
        const res = lookupModel(kind, brand, model);
        const t = todayKST();
        const newId = uid('ap');
        const newTasks = (res.tasks || []).map(x => ({ id: uid('tk'), name: x.name, task_kind: x.task_kind || 'custom', cycle_days: x.cycle_days == null ? null : Number(x.cycle_days), cycle_source: res.source, season_month: x.season_month || null, last_done_on: null, next_due_on: x.cycle_days ? nextDueFrom(Number(x.cycle_days), x.season_month || null, t) : null, vendor_memo: null }));
        const newAp = { ...JSON.parse(JSON.stringify(old)), id: newId, brand, kind, model_name: model, model_confirmed: true, installed_on: q('#mr-installed').value || t, filter_part_no: textOrNull(q('#mr-part').value), status: 'active', replaced_at: null, replaced_by_id: null, tasks: newTasks };
        // 기존 가전은 이력으로 보존
        old.status = 'replaced'; old.replaced_at = t; old.replaced_by_id = newId; old.tasks.forEach(tk => { tk.next_due_on = null; });
        st.state.appliances.push(newAp);
        st.save('model-replace');
        closeSheet(true);
        toast(`모델 교체 완료 · ${brand} ${model} (${esc(SRC_LABEL[res.source] || '보통 주기')})`);
      });
    },
  });
}

function openModelHistorySheet(state, kind) {
  const all = state.appliances.filter(a => a.kind === kind).sort((a, b) => (a.installed_on || '').localeCompare(b.installed_on || ''));
  const html = all.length ? `<div class="stack">${all.map(a => `<div class="card tight">
    <div class="row between"><span class="bold small">${esc(a.brand || '')} ${esc(a.model_name || '모델명 미입력')}</span><span class="badge tone-${a.status === 'active' ? 'ok' : 'muted'}">${a.status === 'active' ? '사용 중' : '교체됨'}</span></div>
    <div class="tiny muted mt4">${a.installed_on ? '설치 ' + esc(a.installed_on) : '설치일 미입력'}${a.replaced_at ? ' · 교체 ' + esc(a.replaced_at) : ''} · 작업 ${(a.tasks || []).length}개</div>
    <div class="item-line">${(a.tasks || []).map(t => esc(t.name) + (t.cycle_days ? ` ${t.cycle_days}일` : '')).join(' · ')}</div>
  </div>`).join('')}</div>` : '<div class="empty">이력이 없어요</div>';
  openSheet({ title: `${kind} 교체 이력`, html, wide: true });
}

function openRoutineSheet(state, ctx, apId, routineId = null) {
  const ap = state.appliances.find(a => a.id === apId) || state.appliances.find(a => a.status === 'active' && (a.kind || '').includes('로봇청소기'));
  const rt = routineId ? state.robot_routines.find(r => r.id === routineId) : null;
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const sel = new Set(rt ? (rt.days_of_week || []) : [1, 3, 5]);
  const html = `<div class="form-stack">
    <div class="small muted">SmartThings 앱에 설정해 둔 자동 청소 루틴을 그대로 적어 두면 홈·캘린더에 표시돼요.</div>
    <div class="field"><label for="rt-name">루틴 이름</label><input class="input" id="rt-name" value="${esc(rt ? rt.routine_name : '')}" placeholder="예: 주간 거실+주방"></div>
    <div class="field"><label>요일</label><div class="chip-row" id="rt-days">${days.map((d, i) => `<button type="button" class="chip${sel.has(i) ? ' active' : ''}" data-day="${i}" style="min-height:44px;min-width:44px;padding:0 10px">${d}</button>`).join('')}</div></div>
    <div class="form-grid">
      <div class="field"><label for="rt-time">시간</label>${timeInputHTML('rt-time', rt ? rt.run_time : '10:00', { label: '시간' })}</div>
      <div class="field"><label for="rt-mode">모드</label><select class="input" id="rt-mode">${['흡입', '물걸레', '복합'].map(v => `<option value="${v}"${(rt ? rt.mode : '') === v ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="field full"><label for="rt-zones">구역</label><input class="input" id="rt-zones" value="${esc(rt ? (rt.zones || '') : '')}" placeholder="예: 거실+주방"></div>
      <div class="field"><label for="rt-active">활성</label><select class="input" id="rt-active"><option value="true"${!rt || rt.is_active ? ' selected' : ''}>켜짐</option><option value="false"${rt && !rt.is_active ? ' selected' : ''}>꺼짐</option></select></div>
    </div>
  </div>`;
  const foot = `${rt ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  openSheet({
    title: rt ? '자동 청소 루틴 수정' : '자동 청소 루틴 추가', html, foot,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('#rt-days').addEventListener('click', (e) => {
        const b = e.target.closest('[data-day]'); if (!b) return;
        const d = Number(b.dataset.day);
        if (sel.has(d)) sel.delete(d); else sel.add(d);
        b.classList.toggle('active', sel.has(d));
      });
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const name = textOrNull(q('#rt-name').value);
        if (!name) { toast('루틴 이름을 입력해 주세요'); return; }
        if (!sel.size) { toast('요일을 하나 이상 선택해 주세요'); return; }
        const payload = { appliance_id: ap ? ap.id : null, routine_name: name, days_of_week: Array.from(sel).sort(), run_time: q('#rt-time').value || '10:00', zones: textOrNull(q('#rt-zones').value), mode: q('#rt-mode').value, is_active: q('#rt-active').value === 'true', source: 'manual' };
        const st = store();
        if (rt) Object.assign(rt, payload);
        else st.state.robot_routines.push({ id: uid('rt'), ...payload });
        st.save('routine');
        closeSheet(true);
        toast(rt ? '루틴을 수정했어요' : '자동 청소 루틴을 등록했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => { const st = store(); st.state.robot_routines = st.state.robot_routines.filter(r => r.id !== rt.id); st.save('routine-del'); closeSheet(true); toast('루틴을 삭제했어요'); });
    },
  });
}

function openApplianceSheet(state, ctx) {
  let tasksPreview = [];
  let src = 'standard';
  const html = `<div class="form-stack">
    <div class="form-grid">
      <div class="field"><label for="ap-kind">종류</label><input class="input" id="ap-kind" list="ap-kind-list" placeholder="예: 로봇청소기"><datalist id="ap-kind-list">${['식기세척기', '정수기', '로봇청소기', '에어컨', '공기청정기', '세탁기', '건조기', '비데'].map(k => `<option value="${k}">`).join('')}</datalist></div>
      <div class="field"><label for="ap-brand">브랜드</label><input class="input" id="ap-brand" placeholder="예: 삼성"></div>
      <div class="field full"><label for="ap-model">모델명</label><input class="input" id="ap-model" placeholder="라벨의 정확한 모델명(모르면 비움)"></div>
      <div class="field"><label for="ap-own">소유 구분</label><select class="input" id="ap-own"><option value="owned">구매</option><option value="rental">렌탈</option></select></div>
      <div class="field"><label for="ap-loc">위치</label><input class="input" id="ap-loc" placeholder="예: 주방"></div>
    </div>
    <div id="ap-preview" class="card soft tight small">모델명과 종류를 입력하면 권장 주기 작업 세트를 제안해요.</div>
  </div>`;
  openSheet({
    title: '가전 추가', html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>추가</button>',
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      const refresh = () => {
        const kind = q('#ap-kind').value.trim(), brand = q('#ap-brand').value.trim(), model = q('#ap-model').value.trim();
        if (!kind) return;
        const r = lookupModel(kind, brand, model);
        tasksPreview = r.tasks; src = r.source;
        q('#ap-preview').innerHTML = `<b>${r.source === 'official' ? '제품 기준 주기' : '보통 주기'}</b><br>${(r.tasks || []).map(t => esc(t.name) + ' ' + (t.cycle_days ? t.cycle_days + '일' : '주기 미확인')).join(' · ') || '작업 없음'}`;
      };
      ['#ap-kind', '#ap-brand', '#ap-model'].forEach(s => q(s).addEventListener('input', refresh));
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const kind = textOrNull(q('#ap-kind').value);
        if (!kind) { toast('종류를 입력해 주세요'); return; }
        const st = store();
        const model = textOrNull(q('#ap-model').value);
        const r = lookupModel(kind, q('#ap-brand').value.trim(), model || '');
        st.state.appliances.push({
          id: uid('ap'), kind, brand: textOrNull(q('#ap-brand').value), model_name: model, model_confirmed: !!model && r.source === 'official',
          location: textOrNull(q('#ap-loc').value), installed_on: todayKST(), filter_part_no: null, memo: null,
          ownership_type: q('#ap-own').value, linked_recurring_id: null, status: 'active', replaced_at: null, replaced_by_id: null, photo_path: null, needs_check: false,
          tasks: tasksFromTemplate(r.tasks, r.source, todayKST()),
        });
        st.save('ap-add'); closeSheet(true); toast(`${kind} 추가했어요`);
      });
    },
  });
}

function openHomeCareSheet(state, ctx, id = null, presetGroup = null) {
  const hc = id ? state.home_care.find(x => x.id === id) : null;
  const html = `<div class="form-stack">
    <div class="form-grid">
      <div class="field full"><label for="hcg-name">어디</label><input class="input" id="hcg-name" value="${esc(hc ? hc.group_name : (presetGroup || ''))}" placeholder="예: 화장실 · 게코 사육장"></div>
      <div class="field full"><label for="hcn-name">무엇</label><input class="input" id="hcn-name" value="${esc(hc ? hc.name : '')}" placeholder="예: 간단 청소"></div>
      <div class="field"><label for="hcc-days">주기(일)</label><input class="input" id="hcc-days" inputmode="numeric" value="${hc ? hc.cycle_days : ''}" placeholder="예: 3"></div>
      <div class="field"><label for="hca">담당</label><select class="input" id="hca">${[['shared', '공동'], ['me', memberName(state.profile, 'me')], ['wife', memberName(state.profile, 'wife')]].map(([v, l]) => `<option value="${v}"${(hc ? hc.assignee : 'shared') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="field"><label for="hcl">마지막 완료일</label>${dateInputHTML('hcl', hc && hc.last_done_on ? hc.last_done_on : '', { label: '마지막 완료일' })}</div>
    </div>
    <div class="field"><label for="hcm">메모</label><input class="input" id="hcm" value="${esc(hc && hc.memo ? hc.memo : '')}" placeholder="비워도 돼요"></div>
  </div>`;
  const foot = `${hc ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  let mounted = false;
  openSheet({
    title: hc ? '청소·케어 수정' : '청소·케어 추가', html, foot, dirty: () => mounted,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      sheet.addEventListener('input', () => { mounted = true; });
      q('[data-cancel]').addEventListener('click', () => { mounted = false; closeSheet(true); });
      q('[data-save]').addEventListener('click', () => {
        const g = textOrNull(q('#hcg-name').value), n = textOrNull(q('#hcn-name').value);
        const days = numOrNull(q('#hcc-days').value);
        if (!g || !n) { toast('어디·무엇을 입력해 주세요'); return; }
        if (!days || days <= 0) { toast('주기를 입력해 주세요'); return; }
        const last = textOrNull(q('#hcl').value);
        const payload = { category: g.includes('게코') ? 'pet' : g.includes('화장실') ? 'bathroom' : 'other', group_name: g, name: n, cycle_days: Math.round(days), cycle_source: hc && hc.cycle_days !== Math.round(days) ? 'custom' : (hc ? hc.cycle_source : 'standard'), assignee: q('#hca').value, last_done_on: last, next_due_on: last ? nextDueFrom(Math.round(days), null, last) : null, memo: textOrNull(q('#hcm').value) };
        if (hc && hc.last_done_on === last && hc.cycle_days === payload.cycle_days) payload.next_due_on = hc.next_due_on;
        mounted = false;
        const st = store();
        if (hc) Object.assign(hc, payload);
        else st.state.home_care.push({ id: uid('hc'), group_option: null, last_done_by: null, ...payload });
        st.save('hc');
        closeSheet(true);
        toast(hc ? '수정했어요' : '추가했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => { mounted = false; const st = store(); st.state.home_care = st.state.home_care.filter(x => x.id !== hc.id); st.save('hc-del'); closeSheet(true); toast('삭제했어요'); });
      mounted = true;
    },
  });
}

function openShopAddSheet(state) {
  openSheet({
    title: '장보기 추가', html: `<div class="form-stack">
      <div class="field"><label for="sh-name">품목</label><input class="input" id="sh-name" placeholder="예: 화장지"></div>
      <div class="form-grid">
        <div class="field"><label for="sh-qty">수량(선택)</label><input class="input" id="sh-qty" placeholder="예: 30롤"></div>
        <div class="field"><label for="sh-store">구매처 힌트(선택)</label><select class="input" id="sh-store"><option value="">선택 안 함</option><option value="마트">마트</option><option value="쿠팡">쿠팡</option></select></div>
      </div></div>`,
    foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>추가</button>',
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const name = textOrNull(sheet.querySelector('#sh-name').value);
        if (!name) { toast('품목을 입력해 주세요'); return; }
        const st = store();
        st.state.shopping.push({ id: uid('sh'), name, qty: textOrNull(sheet.querySelector('#sh-qty').value), store_hint: textOrNull(sheet.querySelector('#sh-store').value), source_consumable_id: null, checked: false, auto: false, added_at: todayKST() });
        st.save('shop-add'); closeSheet(true); toast('장보기에 추가했어요');
      });
    },
  });
}

// ── 렌더: 건강검진 ───────────────────────────────
function hStatusTone(s) { return s === 'normal' ? 'ok' : s === 'border' ? 'warn' : 'danger'; }
function hStatusLabel(s) { return s === 'normal' ? '정상' : s === 'border' ? '경계(주의)' : '확인 필요'; }
function painLabel(p) { const n = Number(p); return n >= 7 ? '강' : n >= 4 ? '중' : n > 0 ? '약' : '없음'; }
function flowLabel(f) { return f === 'light' ? '적음' : f === 'heavy' ? '많음' : f === 'medium' ? '보통' : '미입력'; }
const SYMPTOMS = ['배란통', '두통', '요통', '부종', '피로', '여드름', '유방통'];

function renderHealth(state) {
  const today = todayKST();
  const rec = recommendCheckups(state, today);
  const card = (m) => {
    const g = m.general, d = m.dental;
    const lastRec = m.records[0];
    const recHTML = m.records.map(r => {
      const prev = findPrevCheckup(state.checkups, m.member, r.date);
      const an = analyzeCheckup(r, prev, { sex: m.sex });
      const rows = an.rows.map(x => `<div class="row between" style="padding:5px 0;border-bottom:1px solid var(--line);min-height:34px">
        <span class="small bold">${esc(x.label)}${x.unit ? ` <span class="muted" style="font-weight:600">(${esc(x.unit)})</span>` : ''}</span>
        <span class="row" style="gap:6px"><span class="small num bold">${esc(x.value)}</span>${x.delta != null && x.delta !== 0 ? `<span class="tiny bold muted">${x.delta > 0 ? '▲' : '▼'}${Math.abs(x.delta)}</span>` : ''}<span class="badge tone-${hStatusTone(x.status)}">${hStatusLabel(x.status)}</span></span></div>`).join('');
      const tips = [...new Set(an.abnormal.map(x => x.tip).filter(Boolean))];
      return `<div class="card soft tight mt8">
        <div class="row between"><span class="bold small">🩺 ${esc(r.date)}${r.overall ? ` · ${esc(r.overall)}` : ''}</span><button type="button" class="link-btn" data-act="health-edit-record" data-member="${m.member}" data-id="${esc(r.id)}">수정</button></div>
        ${prev ? `<div class="tiny muted">직전 검진(${esc(prev.date)}) 대비 변화 표시</div>` : '<div class="tiny muted">직전 검진 기록 없음 — 첫 분석</div>'}
        <div class="mt4">${rows || '<div class="empty">저장된 검사 수치가 없어요</div>'}</div>
        ${tips.length ? `<div class="small mt8"><b>생활 관리 팁</b><br>${tips.map(t2 => `· ${esc(t2)}`).join('<br>')}</div>` : ''}
        <div class="tiny muted mt8">${esc(HEALTH_DISCLAIMER)}</div>
      </div>`;
    }).join('');
    return `<div class="card item-card">
      <div class="item-head">
        <div class="grow"><div class="item-title">${esc(m.label)} 건강검진</div>
          <div class="item-sub">${m.age != null ? `만 ${m.age}세 · ${m.sex === 'female' ? '여성' : '남성'}` : '출생연도·성별 미확인 — 프로필에서 입력'} · ${m.work_type === 'field' ? '비사무직(매년)' : m.work_type === 'office' ? '사무직(2년)' : '근무형태 미확인'}</div></div>
        <button type="button" class="btn ghost sq" data-act="health-profile" data-member="${m.member}">프로필</button>
      </div>
      <div class="kv-row"><div class="kv-k">마지막 검진일<small>${lastRec && lastRec.overall ? '종합판정 ' + esc(lastRec.overall) : ''}</small></div><div class="kv-v">${lastRec ? esc(lastRec.date) : '<span class="chip-unknown">미확인 — 입력 필요</span>'}</div></div>
      <div class="kv-row"><div class="kv-k">일반건강검진<small>${esc(g.note)}</small></div><div class="kv-v">${g.dueYear ? `${g.dueYear}년 대상 ${ddayChip(g.deadline, today)}` : '<span class="chip-unknown">확인 필요</span>'}</div></div>
      <div class="kv-row"><div class="kv-k">국가암검진<small>${m.cancer.ageUnknown ? '출생연도 입력 시 자동 대상 판단' : m.cancer.items.length ? m.cancer.items.map(i => `${i.name} ${i.cycle}`).join(' · ') : '현재 나이 기준 해당 항목 없음'}</small></div><div class="kv-v">${m.cancer.items.length ? `${m.cancer.items.length}항목` : '—'}</div></div>
      <div class="kv-row"><div class="kv-k">치과 스케일링<small>연 1회 · 매년 12/31 소멸${d.doneThisYear ? ' · 올해 완료' : ' · 올해 미완료'}</small></div><div class="kv-v">${ddayChip(d.deadline, today)}</div></div>
      <div class="item-line">관심 건강 상태: ${m.health_tags.length ? m.health_tags.map(t2 => `<span class="badge tone-accent">${esc(t2)}</span>`).join(' ') : '<span class="chip-unknown">미입력</span>'}</div>
      ${m.tagNotes.length ? `<div class="small muted mt4">${m.tagNotes.map(t2 => `· ${esc(t2)}`).join('<br>')}</div>` : ''}
      <div class="row between mt8"><button type="button" class="btn primary sq" data-act="health-add-record" data-member="${m.member}">+ 검진 기록 입력</button><span class="tiny muted">결과지 사진은 📷 건강검진 결과지</span></div>
      ${recHTML}
    </div>`;
  };
  return `<div class="stack">
    <div class="small muted">국가건강검진 일반 기준 안내예요. 정확한 대상·주기는 <a href="${HEALTH_OFFICIAL_URL}" target="_blank" rel="noopener noreferrer">The건강보험·nhis.or.kr</a>에서 확인하세요. ${esc(HEALTH_DISCLAIMER)}</div>
    ${renderSupplementsCard(state, todayKST())}
    <div class="grid2">${card(rec.me)}${card(rec.wife)}</div>
  </div>`;
}

// ── 렌더: 생리·주기 ───────────────────────────────
function renderCycle(state) {
  const today = todayKST();
  const c = state.cycles || { periods: [], pills: [], ovulations: [], luteal: 14, intercourse: [] };
  const a = computeCycleAnalysis({ periods: c.periods, pills: c.pills, ovulations: c.ovulations, luteal: c.luteal, today });
  const ongoing = [...(c.periods || [])].filter(p => p.start && !p.end).sort((x, y) => y.start.localeCompare(x.start))[0] || null;
  const periodsSorted = [...(c.periods || [])].sort((x, y) => (y.start || '').localeCompare(x.start || ''));
  const intercourseSorted = [...(c.intercourse || [])].filter(x => x && x.date).sort((x, y) => y.date.localeCompare(x.date));
  const PROT_LABEL = { none: '피임 미사용', used: '피임 사용', unknown: '피임 미입력' };
  const dstr = (d) => d ? `${esc(d)}` : '—';
  let summary = '';
  if (a.recordCount === 0) {
    summary = `<div class="empty">생리 기록이 없어요 — [생리 시작 (오늘)]을 누르면 다음 예정일·가임기를 계산해요.</div>`;
  } else {
    const dd = a.nextStart ? ddayInfo(a.nextStart, today) : null;
    summary = `
      <div class="row wrap" style="gap:6px">
        <span class="badge tone-accent">평균 주기 ${a.avgCycle}일</span>
        <span class="badge tone-muted">평균 생리기간 ${a.avgPeriod}일</span>
        <span class="badge tone-muted">변동 ±${a.variability.range}일</span>
        ${a.irregular ? '<span class="badge tone-warn">변동이 커요 — 산부인과 상담 권장</span>' : ''}
      </div>
      <div class="kv-row"><div class="kv-k">다음 생리 예정일<small>${a.overdueDays != null ? `${a.overdueDays}일 지연 중` : `생리 예정 기간 ${a.nextStart} ~ ${a.nextEnd}`}</small></div><div class="kv-v">${a.nextStart ? `${dstr(a.nextStart)} ${dd ? `<span class="dday tone-${dd.tone}">${esc(dd.label)}</span>` : ''}` : '—'}</div></div>
      <div class="kv-row"><div class="kv-k">현재 주기</div><div class="kv-v">${a.dayOfCycle != null ? `주기 ${a.dayOfCycle}일차` : '—'}</div></div>
      ${a.pill && a.pill.active ? `<div class="kv-row"><div class="kv-k">피임약<small>${a.pill.pattern} · ${a.pill.pattern === 'continuous' ? '연속 복용' : `${a.pill.packDays}+${a.pill.offDays}`}${a.pill.nextPackDate ? ' · 다음 팩 ' + esc(a.pill.nextPackDate) : ''}</small></div><div class="kv-v"><span class="badge tone-ok">${esc(a.pill.phase)} ${a.pill.dayInPack}일차</span></div></div>
        <div class="check-need mt4">피임약 복용 기간 — 자연 배란일·가임기 추정을 숨김</div>` : `
      <div class="kv-row"><div class="kv-k">배란일<small>${a.ovulationSource === 'confirmed' ? '확인된 배란일(LH/초음파) 최우선 반영' : '예상 — 다음 생리 시작일 − 황체기 ' + a.adjustedLuteal + '일'}</small></div><div class="kv-v">${dstr(a.ovulationDate)} ${a.ovulationDate ? ddayChip(a.ovulationDate, today) : ''}</div></div>
      <div class="kv-row"><div class="kv-k">가임기<small>배란일 −5일 ~ +1일 (정자 생존 5일 + 난자 생존 24시간 기준)${a.irregular ? ' · 변동 폭이 커 예측이 어려울 수 있어요' : ''}</small></div><div class="kv-v">${a.fertileStart ? `${esc(a.fertileStart)} ~ ${esc(a.fertileEnd)}` : '—'}</div></div>`}
      ${a.lutealNote ? `<div class="tiny muted">${esc(a.lutealNote)}</div>` : ''}
      ${a.cycles.length ? `<div class="tiny muted mt4">실제 주기: ${a.cycles.map(x => `${esc(x.from)}→${esc(x.to)} ${x.length}일${x.excluded ? ` <span class="check-need">빼고 계산(${esc(x.reason)})</span>` : ''}`).join(' · ')}</div>` : ''}
    `;
  }
  const periodRows = periodsSorted.map(p => `<div class="card tight">
    <div class="row between"><span class="bold small">${esc(p.start)} ~ ${p.end ? esc(p.end) : '<span class="badge tone-warn">진행 중</span>'}</span><button type="button" class="link-btn" data-act="cycle-period-edit" data-id="${esc(p.id)}">수정</button></div>
    <div class="tiny muted mt4">출혈량 ${flowLabel(p.flow)} · 통증 ${p.pain != null && p.pain !== '' ? painLabel(p.pain) + ' (' + p.pain + ')' : '미입력'}${(p.symptoms || []).length ? ' · ' + p.symptoms.map(esc).join(', ') : ''}${p.memo ? ' · ' + esc(p.memo) : ''}</div>
  </div>`).join('');
  const ovulRows = (c.ovulations || []).slice().sort((x, y) => (y.date || '').localeCompare(x.date || '')).map(o => `<div class="card tight"><div class="row between"><span class="bold small">${esc(o.date)} · ${o.source === 'ultrasound' ? '초음파 확인' : '배란 테스트기(LH) 양성'}</span><button type="button" class="btn danger icon" data-act="cycle-ovul-del" data-id="${esc(o.id)}" aria-label="삭제" title="삭제">🗑️</button></div>${o.note ? `<div class="tiny muted mt4">${esc(o.note)}</div>` : ''}</div>`).join('');
  const pillRows = (c.pills || []).slice().sort((x, y) => (y.start || '').localeCompare(x.start || '')).map(p => {
    const st = pillStatusOne(p, today);
    const takenToday = Array.isArray(p.taken_dates) && p.taken_dates.includes(today);
    return `<div class="card tight"><div class="row between"><span class="bold small">${esc(p.start)} ~ ${p.end ? esc(p.end) : '<span class="badge tone-ok">진행 중</span>'} · ${p.pattern || '21+7'}</span><span class="row" style="gap:4px"><button type="button" class="link-btn" data-act="cycle-pill-edit" data-id="${esc(p.id)}">수정</button></span></div>
      ${st.active ? `<div class="tiny muted mt4">오늘: ${esc(st.phase)} ${st.dayInPack}일차${st.nextPackDate ? ' · 다음 팩 ' + esc(st.nextPackDate) : ''}</div><button type="button" class="btn ${takenToday ? 'ok' : 'soft'} block mt4" data-act="cycle-pill-taken" data-id="${esc(p.id)}">${takenToday ? '✓ 오늘 복용 완료' : '오늘 복용 체크'}</button>` : ''}
    </div>`;
  }).join('');
  const intimacyRows = intercourseSorted.map(x => `<div class="card tight">
    <div class="row between"><span class="bold small">💗 ${esc(x.date)} · ${esc(PROT_LABEL[x.protection || 'unknown'] || '피임 미입력')}</span><span class="row" style="gap:4px"><button type="button" class="link-btn" data-act="cycle-intimacy-edit" data-id="${esc(x.id)}">수정</button><button type="button" class="btn danger icon" data-act="cycle-intimacy-del" data-id="${esc(x.id)}" aria-label="삭제" title="삭제">🗑️</button></span></div>
    ${x.memo ? `<div class="tiny muted mt4">${esc(x.memo)}</div>` : ''}
  </div>`).join('');
  return `<div class="stack">
    <div class="card tight">
      <div class="row wrap between" style="gap:6px">
        <div class="row" style="gap:6px">
          ${ongoing ? `<button type="button" class="btn primary sq" data-act="cycle-end">생리 종료 (오늘)</button>` : `<button type="button" class="btn primary sq" data-act="cycle-start">생리 시작 (오늘)</button>`}
          <button type="button" class="btn ghost sq" data-act="cycle-period-add">+ 지난 기록</button>
        </div>
        <div class="row" style="gap:6px">
          <button type="button" class="chip${(state.settings.show_cycle_layer !== false) ? ' active' : ''}" data-act="cycle-layer-toggle">캘린더 표시 ${(state.settings.show_cycle_layer !== false) ? 'ON' : 'OFF'}</button>
          <button type="button" class="chip${(state.settings.show_cycle_home !== false) ? ' active' : ''}" data-act="cycle-home-toggle">홈 요약 ${(state.settings.show_cycle_home !== false) ? 'ON' : 'OFF'}</button>
        </div>
      </div>
      ${ongoing ? `<div class="small mt8">🩸 생리 중 — ${esc(ongoing.start)} 시작 (${diffDays(ongoing.start, today) + 1}일째)</div>` : ''}
    </div>
    <div class="card">
      <div class="row between"><div class="section-title" style="font-size:15px">주기 요약</div><button type="button" class="link-btn" data-act="cycle-luteal">황체기 ${a.adjustedLuteal}일 변경</button></div>
      <div class="mt8">${summary}</div>
      <div class="check-need mt8">${esc(CYCLE_DISCLAIMER)}</div>
    </div>
    <div class="grid2">
      <div class="stack">
        <div class="section-head"><h3 class="section-title" style="font-size:14px">생리 기록 ${periodsSorted.length}건</h3><button class="link-btn" type="button" data-act="cycle-period-add">+ 기록 추가</button></div>
        ${periodRows || '<div class="empty">기록이 없어요</div>'}
        <div class="section-head" style="flex-wrap:wrap"><h3 class="section-title" style="font-size:14px">관계일 기록 ${intercourseSorted.length}건</h3><span class="row" style="gap:10px"><button class="link-btn" type="button" data-act="cycle-intimacy-today">+ 관계일(오늘)</button><button class="link-btn" type="button" data-act="cycle-intimacy-add">날짜 지정</button></span></div>
        ${intimacyRows || '<div class="empty">관계일 기록이 없어요 — 오늘 기록하거나 날짜를 지정해 남길 수 있어요</div>'}
        <div class="tiny muted">관계일은 캘린더 [생리·주기 ON]일 때 💗 점으로 표시되고 홈에는 노출되지 않아요.</div>
      </div>
      <div class="stack">
        <div class="section-head"><h3 class="section-title" style="font-size:14px">확인 배란일 (LH·초음파)</h3><button class="link-btn" type="button" data-act="cycle-ovul-add">+ 입력</button></div>
        ${ovulRows || '<div class="empty">확인 배란일이 없어요 — 입력하면 예상 배란일보다 우선 반영돼요</div>'}
        <div class="section-head"><h3 class="section-title" style="font-size:14px">경구 피임약 복용 기간</h3><button class="link-btn" type="button" data-act="cycle-pill-add">+ 기록</button></div>
        ${pillRows || '<div class="empty">피임약 복용 기록이 없어요</div>'}
      </div>
    </div>
  </div>`;
}
function pillStatusOne(p, today) {
  const res = computeCycleAnalysis({ periods: [], pills: [p], today });
  return res.pill;
}

export const actions = {
  'care-filter': (ds) => { store().state.settings.care_filter = ds.filter; store().save('care-filter'); },
  'cons-add': (ds, el, e, ctx) => openConsumableSheet(store().state, ctx, null, ds.type || 'stock'),
  'cons-edit': (ds, el, e, ctx) => openConsumableSheet(store().state, ctx, ds.id),
  'cons-product-change': (ds, el, e, ctx) => openProductChangeSheet(store().state, ctx, ds.id),
  'stock-use': (ds) => {
    const st = store(); const c = st.state.consumables.find(x => x.id === ds.id); if (!c) return;
    if (c.current_qty == null) { toast('남은 수량을 먼저 입력해 주세요'); openConsumableSheet(st.state, {}, c.id); return; }
    const prevQty = c.current_qty;
    c.current_qty = Math.max(0, Number(c.current_qty) - 1);
    c.product_version = c.product_version || 1;
    const log = { id: uid('cl'), consumable_id: c.id, action: 'use', qty: 1, version: c.product_version, logged_on: todayKST(), logged_by: 'local' };
    st.state.consumable_logs.push(log);
    let added = false;
    if (c.reorder_threshold != null && c.current_qty <= c.reorder_threshold) {
      if (!st.state.shopping.some(s => !s.checked && s.source_consumable_id === c.id)) {
        st.state.shopping.push({ id: uid('sh'), name: c.name, qty: null, source_consumable_id: c.id, store_hint: null, checked: false, auto: true, added_at: todayKST() });
        added = true;
      }
    }
    st.save('stock-use');
    const warn = added ? ` · ${c.current_qty}${c.unit || ''} 남음 — 장보기 추가` : '';
    toast(`${c.name} −1 (${c.current_qty}${c.unit || ''})${warn}`, { action: '되돌리기', onAction: () => { const s2 = store(); const c2 = s2.state.consumables.find(x => x.id === ds.id); if (c2) c2.current_qty = prevQty; s2.state.consumable_logs = s2.state.consumable_logs.filter(l => l.id !== log.id); s2.state.shopping = s2.state.shopping.filter(s => s.id !== null && !(s.auto && s.source_consumable_id === ds.id && s.added_at === todayKST() && added)); s2.save('undo'); } });
  },
  'stock-restock': (ds, el, e, ctx) => openRestockSheet(store().state, ctx, ds.id),
  'cons-cycle-done': (ds) => completeConsumableCycle(store().state, ds.id),
  'fabric-done': (ds) => completeConsumableCycle(store().state, ds.id),
  'fabric-add': (ds, el, e, ctx) => openConsumableSheet(store().state, ctx, null, 'fabric'),
  'fabric-edit': (ds, el, e, ctx) => openConsumableSheet(store().state, ctx, ds.id),
  'ap-add': (ds, el, e, ctx) => openApplianceSheet(store().state, ctx),
  'task-done': (ds) => completeApplianceTask(store().state, ds.ap, ds.tk),
  'task-edit': (ds, el, e, ctx) => openTaskCycleSheet(store().state, ctx, ds.ap, ds.tk),
  'model-replace': (ds, el, e, ctx) => openModelReplaceSheet(store().state, ctx, ds.id),
  'model-history': (ds) => openModelHistorySheet(store().state, ds.kind),
  'rental-view': (ds, el, e, ctx) => openRecurringSheet(store().state, ctx, ds.id),
  'routine-add': (ds, el, e, ctx) => openRoutineSheet(store().state, ctx, ds.ap, null),
  'routine-edit': (ds, el, e, ctx) => openRoutineSheet(store().state, ctx, ds.ap, ds.id),
  'ap-task-add': (ds, el, e, ctx) => {
    const ap = store().state.appliances.find(a => a.id === ds.ap);
    if (!ap) return;
    const tk = { id: uid('tk'), name: '', task_kind: 'custom', cycle_days: null, cycle_source: 'custom', season_month: null, last_done_on: null, next_due_on: null, vendor_memo: null };
    ap.tasks = ap.tasks || []; ap.tasks.push(tk);
    store().save('task-add');
    openTaskCycleSheet(store().state, ctx, ap.id, tk.id);
  },
  'hc-add': (ds, el, e, ctx) => openHomeCareSheet(store().state, ctx, null, ds.group),
  'hc-edit': (ds, el, e, ctx) => openHomeCareSheet(store().state, ctx, ds.id),
  'hc-done': (ds) => completeHomeCare(store().state, ds.id),
  'gecko-type': (ds) => {
    const st = store();
    st.state.profile.gecko_enclosure_type = ds.type;
    const propose = ds.type === 'bioactive' ? 42 : 21;
    for (const hc of st.state.home_care) {
      if ((hc.group_name || '').includes('게코') && (hc.name || '').includes('전체')) {
        hc.cycle_days = propose; hc.cycle_source = 'standard'; hc.group_option = ds.type;
        if (hc.last_done_on) hc.next_due_on = nextDueFrom(propose, null, hc.last_done_on);
      }
    }
    st.save('gecko-type');
    toast(ds.type === 'bioactive' ? '바이오액티브 — 전체 대청소 42일 제안으로 변경' : '일반(키친타올) — 전체 대청소 21일로 변경');
  },
  'shop-add': () => openShopAddSheet(store().state),
  'shop-toggle': (ds) => {
    const st = store(); const s = st.state.shopping.find(x => x.id === ds.id); if (!s) return;
    if (!s.checked && s.source_consumable_id) {
      const c = st.state.consumables.find(x => x.id === s.source_consumable_id);
      if (c && c.care_type === 'stock') { openRestockSheet(st.state, {}, c.id); return; }
    }
    s.checked = !s.checked; st.save('shop-toggle');
  },
  'shop-del': (ds) => {
    const st = store();
    const idx = st.state.shopping.findIndex(x => x.id === ds.id);
    if (idx < 0) return;
    const removed = st.state.shopping[idx];
    st.state.shopping = st.state.shopping.filter(x => x.id !== ds.id);
    st.save('shop-del');
    toast('삭제했어요', { action: '되돌리기', onAction: () => {
      const s2 = store();
      if (!removed || s2.state.shopping.some(x => x.id === removed.id)) return;
      s2.state.shopping.splice(Math.min(idx, s2.state.shopping.length), 0, removed);
      s2.save('shop-del-undo');
    } });
  },
  // ── 건강검진 ──
  'health-profile': (ds, el, e, ctx) => openHealthProfileSheet(store().state, ds.member),
  'health-add-record': (ds, el, e, ctx) => openCheckupRecordSheet(store().state, ds.member, null),
  'health-edit-record': (ds, el, e, ctx) => openCheckupRecordSheet(store().state, ds.member, ds.id),
  'health-record-del': (ds) => { const st = store(); st.state.checkups = st.state.checkups.filter(c => c.id !== ds.id); st.save('checkup-del'); closeSheet(true); toast('검진 기록을 삭제했어요'); },
  // ── 생리·주기 ──
  'cycle-start': () => {
    const st = store(); const t = todayKST(); const c = st.state.cycles;
    if (c.periods.some(p => p.start === t)) { toast('오늘 생리 시작은 이미 기록되어 있어요'); return; }
    const open = c.periods.filter(p => !p.end);
    for (const p of open) p.end = addDays(t, -1); // 미종료 기간은 어제로 마감
    c.periods.push({ id: uid('pd'), start: t, end: null, flow: null, pain: null, symptoms: [], memo: null });
    st.save('cycle-start'); toast('생리 시작 기록 — 주기·가임기 자동 재계산');
  },
  'cycle-end': () => {
    const st = store(); const t = todayKST(); const c = st.state.cycles;
    const open = c.periods.filter(p => p.start && !p.end).sort((a, b) => b.start.localeCompare(a.start))[0];
    if (!open) { toast('진행 중인 생리 기록이 없어요'); return; }
    open.end = t; st.save('cycle-end'); toast(`생리 종료 기록 · ${open.start} ~ ${open.end}`);
  },
  'cycle-period-add': (ds, el, e, ctx) => openPeriodSheet(store().state, null, { start: ds.date || todayKST() }),
  'cycle-period-edit': (ds, el, e, ctx) => openPeriodSheet(store().state, ds.id, null),
  'cycle-ovul-add': () => openOvulationSheet(store().state),
  'cycle-ovul-del': (ds) => { const st = store(); st.state.cycles.ovulations = st.state.cycles.ovulations.filter(o => o.id !== ds.id); st.save('ovul-del'); },
  'cycle-pill-add': () => openPillSheet(store().state, null),
  'cycle-pill-edit': (ds) => openPillSheet(store().state, ds.id),
  'cycle-pill-taken': (ds) => {
    const st = store(); const t = todayKST(); const p = st.state.cycles.pills.find(x => x.id === ds.id); if (!p) return;
    p.taken_dates = Array.isArray(p.taken_dates) ? p.taken_dates : [];
    if (p.taken_dates.includes(t)) p.taken_dates = p.taken_dates.filter(d => d !== t); else p.taken_dates.push(t);
    st.save('pill-taken');
  },
  'cycle-layer-toggle': () => { const st = store(); st.state.settings.show_cycle_layer = !(st.state.settings.show_cycle_layer !== false); st.save('cycle-layer'); },
  'cycle-home-toggle': () => { const st = store(); st.state.settings.show_cycle_home = !(st.state.settings.show_cycle_home !== false); st.save('cycle-home'); },
  'cycle-luteal': () => openLutealSheet(store().state),
  // ── 관계일 기록 ──
  'cycle-intimacy-today': () => {
    const st = store(); const t = todayKST(); const c = st.state.cycles;
    c.intercourse = Array.isArray(c.intercourse) ? c.intercourse : [];
    const ex = c.intercourse.find(x => x.date === t);
    if (ex) { toast('오늘 관계일은 이미 기록되어 있어요 — 수정에서 피임·메모를 남겨 보세요'); openIntimacySheet(st.state, ex.id); return; }
    c.intercourse.push({ id: uid('ic'), date: t, protection: null, memo: null });
    st.save('intimacy'); toast('오늘 관계일을 기록했어요 (캘린더 💗 표시 · 홈 미노출)');
  },
  'cycle-intimacy-add': () => openIntimacySheet(store().state, null),
  'cycle-intimacy-edit': (ds) => openIntimacySheet(store().state, ds.id),
  'cycle-intimacy-del': (ds) => {
    const st = store(); st.state.cycles.intercourse = (st.state.cycles.intercourse || []).filter(x => x.id !== ds.id);
    st.save('intimacy-del'); toast('관계일 기록을 삭제했어요');
  },
  // ── 매일 영양제 ──
  'supp-take': (ds) => { const st = store(); const r = toggleSupplement(st.state, ds.id, ds.member); if (r) { st.save('supp-take'); toast(r.taken ? `오늘 복용 체크 완료${r.stock_left != null ? ` · 남은 개수 ${r.stock_left}` : ''}` : '복용 체크 해제'); } },
  'supp-add': (ds) => openSupplementsPicker(store().state, ds.member || 'me'),
  'supp-info': (ds) => openSupplementInfo(ds.db),
};

// ── 건강검진·주기 시트 ───────────────────────────────
function openHealthProfileSheet(state, member) {
  const m = member === 'wife' ? 'wife' : 'me';
  const cp = (state.checkup_profiles && state.checkup_profiles[m]) || {};
  const tags = new Set(cp.health_tags || []);
  const html = `<div class="form-stack">
    <div class="tiny muted">앱에만 저장 · 외부 전송 없음</div>
    <div class="form-grid">
      <div class="field"><label for="hp-birth">생년월일</label>${dateInputHTML('hp-birth', cp.birth_date || (m === 'me' ? state.profile.me_birth_date : state.profile.wife_birth_date) || '', { label: '생년월일' })}</div>
      <div class="field"><label for="hp-sex">성별</label><select class="input" id="hp-sex"><option value="male"${cp.sex === 'male' ? ' selected' : ''}>남성</option><option value="female"${cp.sex === 'female' ? ' selected' : ''}>여성</option></select></div>
      <div class="field"><label for="hp-work">근무형태</label><select class="input" id="hp-work"><option value=""${!cp.work_type ? ' selected' : ''}>미확인</option><option value="office"${cp.work_type === 'office' ? ' selected' : ''}>사무직 (2년 주기)</option><option value="field"${cp.work_type === 'field' ? ' selected' : ''}>비사무직 (매년)</option></select></div>
      <div class="field"><label for="hp-general">마지막 일반검진일</label>${dateInputHTML('hp-general', cp.last_general_date || '', { label: '마지막 일반검진일' })}</div>
      <div class="field"><label for="hp-dental">마지막 치과 스케일링</label>${dateInputHTML('hp-dental', cp.last_dental_date || '', { label: '마지막 치과 스케일링' })}</div>
    </div>
    <div class="field"><label>관심 건강 상태 (여러 개 선택)</label><div class="chip-row" id="hp-tags">${HEALTH_TAGS.map(tg => `<button type="button" class="chip${tags.has(tg) ? ' active' : ''}" data-tag="${esc(tg)}">${esc(tg)}</button>`).join('')}</div></div>
    <div class="tiny muted">고른 항목에 맞춰 확인할 주기 메모가 카드에 표시돼요. 진료 판단은 의료진과 상의하세요.</div>
  </div>`;
  openSheet({
    title: `${memberName(state.profile, m)} 검진`, html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('#hp-tags').addEventListener('click', (e) => { const b = e.target.closest('[data-tag]'); if (!b) return; const tg = b.dataset.tag; if (tags.has(tg)) tags.delete(tg); else tags.add(tg); b.classList.toggle('active', tags.has(tg)); });
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const st = store(); st.state.checkup_profiles = st.state.checkup_profiles || {};
        const cur = st.state.checkup_profiles[m] || {};
        st.state.checkup_profiles[m] = { ...cur, birth_date: textOrNull(q('#hp-birth').value), sex: q('#hp-sex').value, work_type: textOrNull(q('#hp-work').value), last_general_date: textOrNull(q('#hp-general').value), last_dental_date: textOrNull(q('#hp-dental').value), health_tags: Array.from(tags) };
        if (m === 'me' && q('#hp-birth').value) st.state.profile.me_birth_date = q('#hp-birth').value;
        if (m === 'wife' && q('#hp-birth').value) st.state.profile.wife_birth_date = q('#hp-birth').value;
        st.save('health-profile'); closeSheet(true); toast('검진 프로필을 저장했어요');
      });
    },
  });
}

function openCheckupRecordSheet(state, member, recordId) {
  const rec = recordId ? state.checkups.find(c => c.id === recordId) : null;
  const mem = rec ? rec.member : (member === 'wife' ? 'wife' : 'me');
  const met = rec ? (rec.metrics || {}) : {};
  const fields = [['height', '키 (cm)', 'decimal'], ['weight', '체중 (kg)', 'decimal'], ['bmi', 'BMI', 'decimal'], ['waist', '허리둘레 (cm)', 'decimal'], ['sbp', '수축기 혈압', 'numeric'], ['dbp', '이완기 혈압', 'numeric'], ['fbs', '공복혈당', 'numeric'], ['tc', '총콜레스테롤', 'numeric'], ['hdl', 'HDL', 'numeric'], ['ldl', 'LDL', 'numeric'], ['tg', '중성지방', 'numeric'], ['ast', 'AST', 'numeric'], ['alt', 'ALT', 'numeric'], ['ggt', 'γ-GTP', 'numeric'], ['creatinine', '크레아티닌', 'decimal'], ['egfr', 'eGFR', 'numeric'], ['hemoglobin', '혈색소', 'decimal']];
  const html = `<div class="form-stack">
    <div class="form-grid">
      <div class="field"><label for="cr-member">대상</label><select class="input" id="cr-member"><option value="me"${mem === 'me' ? ' selected' : ''}>${esc(memberName(state.profile, 'me'))}</option><option value="wife"${mem === 'wife' ? ' selected' : ''}>${esc(memberName(state.profile, 'wife'))}</option></select></div>
      <div class="field"><label for="cr-date">검진일</label>${dateInputHTML('cr-date', rec ? rec.date : todayKST(), { label: '검진일' })}</div>
      <div class="field"><label for="cr-overall">종합판정</label><input class="input" id="cr-overall" value="${esc(rec && rec.overall ? rec.overall : '')}" placeholder="정상A · 정상B · 질환의심"></div>
    </div>
    <div class="form-grid">${fields.map(([k, label, im]) => `<div class="field"><label for="cr-${k}">${label}</label><input class="input" id="cr-${k}" inputmode="${im}" value="${met[k] != null ? met[k] : ''}" placeholder="모르면 비움"></div>`).join('')}</div>
    <div class="tiny muted">${esc(HEALTH_DISCLAIMER)}</div>
  </div>`;
  openSheet({
    title: rec ? '검진 기록 수정' : '검진 기록 입력', html, wide: true, foot: `${rec ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const date = textOrNull(q('#cr-date').value);
        if (!date) { toast('검진일을 입력해 주세요'); return; }
        const metrics = {};
        for (const [k] of fields) { const v = numOrNull(q(`#cr-${k}`).value); if (v != null) metrics[k] = v; }
        if (metrics.height && metrics.weight && !metrics.bmi) metrics.bmi = Math.round(metrics.weight / ((metrics.height / 100) ** 2) * 10) / 10;
        const st = store();
        if (rec) Object.assign(rec, { member: q('#cr-member').value, date, metrics, overall: textOrNull(q('#cr-overall').value) });
        else st.state.checkups.push({ id: uid('ck'), member: q('#cr-member').value, date, metrics, overall: textOrNull(q('#cr-overall').value), needs_check: [], source: 'manual', saved_at: todayKST() });
        st.save('checkup'); closeSheet(true); toast(rec ? '검진 기록을 수정했어요' : '검진 기록을 저장했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => { if (rec) actions['health-record-del']({ id: rec.id }); });
    },
  });
}

function openPeriodSheet(state, id, prefill = null) {
  const p = id ? state.cycles.periods.find(x => x.id === id) : null;
  const syms = new Set(p ? (p.symptoms || []) : []);
  const painOpts = [['', '미입력'], ['0', '없음 (0)'], ['3', '약 (3)'], ['6', '중 (6)'], ['9', '강 (9)']];
  const html = `<div class="form-stack">
    <div class="form-grid">
      <div class="field"><label for="pd-start">시작일</label>${dateInputHTML('pd-start', p ? p.start : (prefill && prefill.start) || todayKST(), { label: '시작일' })}</div>
      <div class="field"><label for="pd-end">종료일 (진행 중이면 비움)</label>${dateInputHTML('pd-end', p && p.end ? p.end : '', { label: '종료일' })}</div>
      <div class="field"><label for="pd-flow">출혈량</label><select class="input" id="pd-flow"><option value=""${!p || !p.flow ? ' selected' : ''}>미입력</option><option value="light"${p && p.flow === 'light' ? ' selected' : ''}>적음</option><option value="medium"${p && p.flow === 'medium' ? ' selected' : ''}>보통</option><option value="heavy"${p && p.flow === 'heavy' ? ' selected' : ''}>많음</option></select></div>
      <div class="field"><label for="pd-pain">통증 정도</label><select class="input" id="pd-pain">${painOpts.map(([v, l]) => `<option value="${v}"${String(p && p.pain != null ? p.pain : '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>증상 태그</label><div class="chip-row" id="pd-syms">${SYMPTOMS.map(s => `<button type="button" class="chip${syms.has(s) ? ' active' : ''}" data-sym="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>
    <div class="field"><label for="pd-memo">메모</label><input class="input" id="pd-memo" value="${esc(p && p.memo ? p.memo : '')}" placeholder="예: 생리통 심함 · 진통제 복용"></div>
    <div class="tiny muted">${esc(CYCLE_DISCLAIMER)}</div>
  </div>`;
  openSheet({
    title: p ? '생리 기록 수정' : '생리 기록 추가', html, wide: true, foot: `${p ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('#pd-syms').addEventListener('click', (e) => { const b = e.target.closest('[data-sym]'); if (!b) return; const s = b.dataset.sym; if (syms.has(s)) syms.delete(s); else syms.add(s); b.classList.toggle('active', syms.has(s)); });
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const start = textOrNull(q('#pd-start').value); const end = textOrNull(q('#pd-end').value);
        if (!start) { toast('시작일을 입력해 주세요'); return; }
        if (end && end < start) { toast('종료일은 시작일보다 빠를 수 없어요'); return; }
        const painV = q('#pd-pain').value;
        const payload = { start, end, flow: textOrNull(q('#pd-flow').value), pain: painV === '' ? null : Number(painV), symptoms: Array.from(syms), memo: textOrNull(q('#pd-memo').value) };
        const st = store();
        if (p) Object.assign(p, payload); else st.state.cycles.periods.push({ id: uid('pd'), ...payload });
        st.save('period'); closeSheet(true); toast('생리 기록을 저장했어요 — 주기 자동 보정');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => { const st = store(); st.state.cycles.periods = st.state.cycles.periods.filter(x => x.id !== p.id); st.save('period-del'); closeSheet(true); toast('삭제했어요'); });
    },
  });
}
function openOvulationSheet(state) {
  const html = `<div class="form-stack">
    <div class="small muted">배란 테스트기(LH) 양성일이나 병원 초음파로 확인한 배란일을 입력하면 추정 배란일보다 최우선 반영돼요.</div>
    <div class="form-grid">
      <div class="field"><label for="ov-date">확인 배란일</label>${dateInputHTML('ov-date', todayKST(), { label: '확인 배란일' })}</div>
      <div class="field"><label for="ov-src">확인 방법</label><select class="input" id="ov-src"><option value="LH">배란 테스트기(LH) 양성</option><option value="ultrasound">병원 초음파 확인</option></select></div>
    </div>
    <div class="field"><label for="ov-note">메모(선택)</label><input class="input" id="ov-note" placeholder="예: 오전 양성 · 난포 18mm"></div>
  </div>`;
  openSheet({
    title: '확인 배란일 입력', html, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const date = textOrNull(sheet.querySelector('#ov-date').value);
        if (!date) { toast('날짜를 입력해 주세요'); return; }
        const st = store();
        st.state.cycles.ovulations.push({ id: uid('ov'), date, source: sheet.querySelector('#ov-src').value, note: textOrNull(sheet.querySelector('#ov-note').value) });
        st.save('ovul'); closeSheet(true); toast('확인 배란일을 저장했어요');
      });
    },
  });
}
function openIntimacySheet(state, id) {
  const rec = id ? ((state.cycles.intercourse || []).find(x => x.id === id) || null) : null;
  const prot = rec && rec.protection ? rec.protection : '';
  const html = `<div class="form-stack">
    <div class="small muted">관계일은 부부 공유 기록이며 캘린더 [생리·주기 ON]에 💗 점으로 표시됩니다. 홈 메인에는 표시하지 않아요.</div>
    <div class="form-grid">
      <div class="field"><label for="ic-date">날짜</label>${dateInputHTML('ic-date', rec ? rec.date : todayKST(), { label: '날짜' })}</div>
      <div class="field"><label for="ic-prot">피임 여부 (선택)</label><select class="input" id="ic-prot"><option value=""${prot === '' ? ' selected' : ''}>미입력</option><option value="none"${prot === 'none' ? ' selected' : ''}>미사용</option><option value="used"${prot === 'used' ? ' selected' : ''}>사용</option></select></div>
    </div>
    <div class="field"><label for="ic-memo">메모 1줄 (선택)</label><input class="input" id="ic-memo" maxlength="80" value="${esc(rec && rec.memo ? rec.memo : '')}" placeholder="예: 가임기 · 컨디션 메모"></div>
    <div class="tiny muted">${esc(CYCLE_DISCLAIMER)}</div>
  </div>`;
  openSheet({
    title: rec ? '관계일 기록 수정' : '관계일 날짜 지정', html, wide: true, foot: `${rec ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const date = textOrNull(q('#ic-date').value);
        if (!date) { toast('날짜를 입력해 주세요'); return; }
        const st = store(); st.state.cycles.intercourse = Array.isArray(st.state.cycles.intercourse) ? st.state.cycles.intercourse : [];
        const protV = q('#ic-prot').value || null;
        const memoV = textOrNull(q('#ic-memo').value);
        if (rec) Object.assign(rec, { date, protection: protV, memo: memoV });
        else {
          const dup = st.state.cycles.intercourse.find(x => x.date === date);
          if (dup) Object.assign(dup, { protection: protV, memo: memoV });
          else st.state.cycles.intercourse.push({ id: uid('ic'), date, protection: protV, memo: memoV });
        }
        st.save('intimacy'); closeSheet(true); toast('관계일 기록을 저장했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => { if (!rec) return; const st = store(); st.state.cycles.intercourse = st.state.cycles.intercourse.filter(x => x.id !== rec.id); st.save('intimacy-del'); closeSheet(true); toast('관계일 기록을 삭제했어요'); });
    },
  });
}
function openPillSheet(state, id) {
  const p = id ? state.cycles.pills.find(x => x.id === id) : null;
  const ongoing = p ? !p.end : true;
  const html = `<div class="form-stack">
    <div class="small muted">복용 기간에는 배란일·가임기 예측 대신 복용일·휴약기·다음 팩 예정일을 보여줘요.</div>
    <div class="form-grid">
      <div class="field"><label for="pl-start">복용 시작일</label>${dateInputHTML('pl-start', p ? p.start : todayKST(), { label: '복용 시작일' })}</div>
      <div class="field"><label for="pl-pattern">복용 패턴</label><select class="input" id="pl-pattern">${[['21+7', '21+7 (21일 복용·7일 휴약)'], ['24+4', '24+4 (24일 복용·4일 휴약)'], ['continuous', '연속 복용 (휴약 없음)']].map(([v, l]) => `<option value="${v}"${(p ? p.pattern : '21+7') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="pl-ongoing">진행 중</label><select class="input" id="pl-ongoing"><option value="true"${ongoing ? ' selected' : ''}>진행 중 (종료일 없음)</option><option value="false"${!ongoing ? ' selected' : ''}>종료됨</option></select></div>
      <div class="field"><label for="pl-end">종료일</label>${dateInputHTML('pl-end', p && p.end ? p.end : '', { label: '종료일', extra: ongoing ? 'disabled' : '' })}</div>
    </div>
    <div class="field"><label for="pl-note">메모(선택 · 과배란·난임 시술 중 약물 주기 메모 등)</label><input class="input" id="pl-note" value="${esc(p && p.note ? p.note : '')}"></div>
  </div>`;
  openSheet({
    title: p ? '피임약 복용 기록 수정' : '피임약 복용 기간 추가', html, wide: true, foot: `${p ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('#pl-ongoing').addEventListener('change', () => { const dis = q('#pl-ongoing').value === 'true'; q('#pl-end').disabled = dis; const nat = q('.date-native[data-date-native="pl-end"]'); if (nat) nat.disabled = dis; if (dis) { q('#pl-end').value = ''; if (nat) nat.value = ''; } });
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save]').addEventListener('click', () => {
        const start = textOrNull(q('#pl-start').value);
        if (!start) { toast('시작일을 입력해 주세요'); return; }
        const isOngoing = q('#pl-ongoing').value === 'true';
        const end = isOngoing ? null : textOrNull(q('#pl-end').value);
        if (!isOngoing && !end) { toast('종료일을 입력하거나 진행 중을 선택해 주세요'); return; }
        if (end && end < start) { toast('종료일은 시작일보다 빠를 수 없어요'); return; }
        const payload = { start, end, pattern: q('#pl-pattern').value, note: textOrNull(q('#pl-note').value) };
        const st = store();
        if (p) Object.assign(p, payload); else st.state.cycles.pills.push({ id: uid('pl'), ...payload, taken_dates: [] });
        st.save('pill'); closeSheet(true); toast('피임약 기록을 저장했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => { const st = store(); st.state.cycles.pills = st.state.cycles.pills.filter(x => x.id !== p.id); st.save('pill-del'); closeSheet(true); toast('삭제했어요'); });
    },
  });
}
function openLutealSheet(state) {
  const cur = Number(state.cycles.luteal) || 14;
  openSheet({
    title: '황체기 일수 변경', html: `<div class="form-stack"><div class="small muted">배란일 다음부터 생리 시작 전까지의 평균 일수예요. 확인한 배란일이 있으면 그 값으로 자동 맞춰져요.</div><div class="field"><label for="lt-days">황체기 (일)</label><select class="input" id="lt-days">${[11, 12, 13, 14, 15, 16, 17].map(n => `<option value="${n}"${n === cur ? ' selected' : ''}>${n}일</option>`).join('')}</select></div></div>`,
    foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => { const st = store(); st.state.cycles.luteal = Number(sheet.querySelector('#lt-days').value) || 14; st.save('luteal'); closeSheet(true); toast(`황체기 ${st.state.cycles.luteal}일 설정`); });
    },
  });
}

// 탭 밖에서 호출할 수 있도록 노출
export { openRoutineSheet };
