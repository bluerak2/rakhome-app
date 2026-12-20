// ④ 냉장고 · 식자재 — 냉장/냉동/실온 · 소비기한 D-day 정렬 · 다 먹음/폐기 원탭 + 장보기 연동
import { esc, fmtWon, fmtQty, todayKST, prettyDate, ddayInfo, ddayChip, uid, textOrNull, numOrNull, fridgeEffectiveExpiry, openedShelfDaysFor } from './util.js';
import { openSheet, closeSheet, toast } from './ui.js';
import { openBanchanPlanner } from './banchan.js';

const LOC_LABEL = { fridge: '냉장', freezer: '냉동', room: '실온' };
const LOC_ICON = { fridge: '🧊', freezer: '❄️', room: '📦' };

function store() { return window.__rakhome.store; }
function rerender() { window.__rakhome.store.emit('rerender'); }

export function openFridgeSheet(state, ctx, itemId = null, prefill = null) {
  const it = itemId ? state.fridge.find(f => f.id === itemId) : null;
  const html = `<div class="form-stack">
    <div class="field"><label for="fr-name">품목</label><input class="input" id="fr-name" value="${esc(it ? it.name : (prefill && prefill.name || ''))}" placeholder="예: 우유"></div>
    <div class="form-grid">
      <div class="field"><label for="fr-loc">위치</label><select class="input" id="fr-loc">${Object.entries(LOC_LABEL).map(([v, l]) => `<option value="${v}"${(it ? it.location : (prefill && prefill.location) || 'fridge') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="fr-qty">수량</label><input class="input" id="fr-qty" value="${esc(it ? (it.quantity || '') : (prefill && prefill.quantity || ''))}" placeholder="예: 2개"></div>
      <div class="field full"><label for="fr-exp">소비기한</label><input class="input" id="fr-exp" type="date" value="${esc(it ? (it.expires_on || '') : (prefill && prefill.expires_on || ''))}"></div>
      <div class="field full"><label for="fr-memo">메모</label><input class="input" id="fr-memo" value="${esc(it && it.memo ? it.memo : '')}" placeholder="선택"></div>
      <div class="field"><label for="fr-opened">개봉일</label><input class="input" id="fr-opened" type="date" value="${esc(it && it.opened_at ? it.opened_at : '')}"></div>
      <div class="field"><label for="fr-shelf">개봉 후 일수</label><input class="input" id="fr-shelf" inputmode="numeric" value="${it && it.opened_shelf_days != null ? it.opened_shelf_days : ''}" placeholder="우유 3"></div>
    </div>
    <div class="tiny muted">개봉 후 기본: 우유 3일 · 요거트 5일 · 통조림 2일 (제품 표시 우선)</div>
    ${it && it.needs_check ? '<div class="check-need">확인 필요 — 사진 인식값을 확인해 주세요</div>' : ''}
  </div>`;
  const foot = `${it ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  let mounted = false;
  openSheet({
    title: it ? '식자재 편집' : '식자재', html, foot, dirty: () => mounted,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      sheet.addEventListener('input', () => { mounted = true; });
      q('[data-cancel]').addEventListener('click', () => { mounted = false; closeSheet(true); });
      q('[data-save]').addEventListener('click', () => {
        const name = textOrNull(q('#fr-name').value);
        if (!name) { toast('품목명을 입력해 주세요'); return; }
        const payload = { name, location: q('#fr-loc').value, quantity: textOrNull(q('#fr-qty').value), expires_on: textOrNull(q('#fr-exp').value), memo: textOrNull(q('#fr-memo').value), opened_at: textOrNull(q('#fr-opened').value), opened_shelf_days: numOrNull(q('#fr-shelf').value) };
        mounted = false;
        const st = store();
        if (it) Object.assign(it, payload);
        else st.state.fridge.push({ id: uid('fr'), status: 'active', added_on: todayKST(), photo_path: null, needs_check: !!(prefill && prefill.needs_check), ...payload });
        st.save('fridge');
        closeSheet(true);
        toast(it ? '수정했어요' : `${name} 추가했어요`);
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => {
        mounted = false; closeSheet(true);
        const st = store();
        st.state.fridge = st.state.fridge.filter(f => f.id !== it.id);
        st.save('fridge-del'); toast('삭제했어요');
      });
      mounted = true;
    },
  });
}

let mealDate = null;
export function resetTransient() { mealDate = null; }

function mealNoteOf(state, d) { return (state.meal_notes || []).find(m => m.date === d) || null; }
function mealBadge(state, d) { const n = mealNoteOf(state, d); return n ? (n.kcal ? `${n.kcal} kcal` : '메모') : '없음'; }
function mealBodyHTML(state, d) {
  const note = mealNoteOf(state, d);
  return `<div class="form-grid">
      <div class="field"><label for="meal-date">날짜</label><input class="input" id="meal-date" type="date" value="${esc(d)}"></div>
      <div class="field"><label for="meal-kcal">칼로리</label><div class="input-wrap"><input class="input" id="meal-kcal" inputmode="numeric" value="${note && note.kcal != null ? esc(String(note.kcal)) : ''}" placeholder="선택"><span class="suffix">kcal</span></div></div>
    </div>
    <div class="field mt4"><label for="meal-text">메모 · 제미나이 붙여넣기</label><textarea class="input" id="meal-text" rows="2" placeholder="식단·칼로리 메모">${esc(note ? (note.text || '') : '')}</textarea></div>
    <div class="row between mt4"><span class="tiny muted">${note ? `저장됨 · ${esc(d)}` : '메모 없음'}</span><button class="btn primary sq" type="button" data-act="meal-save">저장</button></div>`;
}
function renderMealCard(state, today) {
  const d = mealDate || today;
  return `<details class="card tight" id="meal-card">
    <summary class="bold small" style="cursor:pointer;min-height:44px;display:flex;align-items:center;gap:6px">🍽 식단·칼로리 <span class="badge tone-muted" id="meal-badge">${esc(mealBadge(state, d))}</span></summary>
    <div class="mt4" id="meal-body">${mealBodyHTML(state, d)}</div>
  </details>`;
}
// 날짜 변경 시 화면 전체를 다시 그리지 않고 식단 카드 본문·배지만 그 자리에서 교체한다(포커스·입력 유지)
document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'meal-date') {
    mealDate = e.target.value || null;
    try {
      const state = store().state; const d = mealDate || todayKST();
      const body = document.getElementById('meal-body'); if (body) body.innerHTML = mealBodyHTML(state, d);
      const badge = document.getElementById('meal-badge'); if (badge) badge.textContent = mealBadge(state, d);
    } catch (err) {}
  }
});

export function render(state) {
  const today = todayKST();
  const filter = state.settings.fridge_filter || 'all';
  const active = state.fridge.filter(f => f.status === 'active');
  const list = active.filter(f => filter === 'all' || f.location === filter)
    .sort((a, b) => {
      const ea = fridgeEffectiveExpiry(a), eb = fridgeEffectiveExpiry(b);
      if (!ea && !eb) return (a.name || '').localeCompare(b.name || '');
      if (!ea) return 1;
      if (!eb) return -1;
      return ea.localeCompare(eb);
    });
  const effOf = f => fridgeEffectiveExpiry(f);
  const soon = active.filter(f => { const e = effOf(f); return e && ddayInfo(e, today) && ddayInfo(e, today).days <= 3; }).length;
  const past = active.filter(f => { const e = effOf(f); return e && ddayInfo(e, today) && ddayInfo(e, today).days < 0; }).length;
  const segBtn = (k, l) => `<button type="button" class="${filter === k ? 'active' : ''}" data-act="fridge-filter" data-filter="${k}">${l}</button>`;

  const rows = list.map(f => {
    const eff = effOf(f);
    const info = eff ? ddayInfo(eff, today) : null;
    const opened = !!f.opened_at;
    const shelfDays = f.opened_shelf_days != null ? f.opened_shelf_days : openedShelfDaysFor(f.name);
    const shortened = opened && eff && f.expires_on && eff < f.expires_on;
    return `<div class="card fridge-row">
      <div class="item-head">
        <div class="grow">
          <div class="item-title">${LOC_ICON[f.location] || ''} ${esc(f.name)} ${f.needs_check ? '<span class="check-need">확인</span>' : ''}</div>
          <div class="item-sub">${esc(LOC_LABEL[f.location] || '냉장')}${f.quantity ? ' · ' + esc(f.quantity) : ''}${f.memo ? ' · ' + esc(f.memo) : ''}</div>
          <div class="item-line">${eff ? `${opened ? '개봉 후 ' : ''}${esc(prettyDate(eff))} ${info ? `<span class="dday tone-${info.tone}">${esc(info.label)}</span>` : ''}` : '<span class="chip-unknown">소비기한 미입력</span>'}
            ${shortened ? `<span class="tiny muted" style="text-decoration:line-through">원래 ${esc(f.expires_on)}</span>` : ''}
            ${opened ? `<span class="badge tone-accent">개봉 ${esc(f.opened_at)}${shelfDays ? ` · ${shelfDays}일` : ''}</span>` : ''}</div>
        </div>
        <button type="button" class="btn icon ghost" data-act="edit-fridge" data-id="${esc(f.id)}" aria-label="편집">✏️</button>
      </div>
      <div class="row mt4" style="gap:6px">
        ${opened ? `<button type="button" class="btn ghost sq grow" data-act="fridge-unopen" data-id="${esc(f.id)}">개봉 취소</button>` : `<button type="button" class="btn soft sq grow" data-act="fridge-open" data-id="${esc(f.id)}">개봉${openedShelfDaysFor(f.name) ? ` (${openedShelfDaysFor(f.name)}일)` : ''}</button>`}
      </div>
      <div class="item-actions">
        <button type="button" class="btn ok" data-act="fridge-eat" data-id="${esc(f.id)}">다 먹음</button>
        <button type="button" class="btn danger" data-act="fridge-discard" data-id="${esc(f.id)}">폐기</button>
      </div>
    </div>`;
  }).join('');

  return `<div class="stack">
    <div class="page-head"><h2 class="page-title">냉장고</h2><div class="page-sub">임박 ${soon} · 지남 ${past}</div></div>
    <div class="seg" role="tablist">${segBtn('fridge', '냉장')}${segBtn('freezer', '냉동')}${segBtn('room', '실온')}${segBtn('all', '전체')}</div>
    <div class="row between"><button class="btn primary sq" type="button" data-act="add-fridge">+ 추가</button><button class="btn soft sq" type="button" data-act="open-banchan">🍱 반찬</button></div>
    ${renderMealCard(state, today)}
    ${rows ? `<div class="grid2">${rows}</div>` : `<div class="empty">${filter === 'all' ? '냉장고 비어 있음 — + 추가 또는 📷' : LOC_LABEL[filter] + ' 칸 비어 있음'}</div>`}
  </div>`;
}

function addShoppingFor(state, name, sourceId) {
  const exist = state.shopping.find(s => !s.checked && s.name === name);
  if (exist) return false;
  state.shopping.push({ id: uid('sh'), name, qty: null, source_consumable_id: null, source_fridge_id: sourceId || null, store_hint: null, checked: false, auto: true, added_at: todayKST() });
  return true;
}

export const actions = {
  'fridge-filter': (ds) => { store().state.settings.fridge_filter = ds.filter; store().save('fridge-filter'); },
  'add-fridge': (ds, el, e, ctx) => openFridgeSheet(store().state, ctx, null),
  'edit-fridge': (ds, el, e, ctx) => openFridgeSheet(store().state, ctx, ds.id),
  'fridge-eat': (ds) => {
    const st = store(); const it = st.state.fridge.find(f => f.id === ds.id); if (!it) return;
    it.status = 'eaten'; it.done_at = todayKST(); st.save('fridge-eat');
    toast(`${it.name} 다 먹음 처리했어요`, { action: '장보기 추가', onAction: () => { const s2 = store(); s2.state.shopping.push({ id: uid('sh'), name: it.name, qty: null, source_consumable_id: null, source_fridge_id: it.id, store_hint: null, checked: false, auto: true, added_at: todayKST() }); s2.save('shop'); toast('장보기에 추가했어요'); } });
  },
  'fridge-discard': (ds) => {
    const st = store(); const it = st.state.fridge.find(f => f.id === ds.id); if (!it) return;
    it.status = 'discarded'; it.done_at = todayKST();
    const added = addShoppingFor(st.state, it.name, it.id);
    st.save('fridge-discard');
    toast(`${it.name} 폐기${added ? ' · 장보기에 추가' : ''}`, { action: '되돌리기', onAction: () => { const s2 = store(); const it2 = s2.state.fridge.find(f => f.id === ds.id); if (it2) { it2.status = 'active'; } s2.state.shopping = s2.state.shopping.filter(s => s.source_fridge_id !== it.id); s2.save('undo'); } });
  },
  'fridge-undo': (ds) => { const st = store(); const it = st.state.fridge.find(f => f.id === ds.id); if (it) { it.status = 'active'; it.done_at = null; st.save('undo'); } },
  'fridge-open': (ds) => {
    const st = store(); const f = st.state.fridge.find(x => x.id === ds.id); if (!f) return;
    const t = todayKST(); const days = openedShelfDaysFor(f.name);
    f.opened_at = t; if (f.opened_shelf_days == null && days != null) f.opened_shelf_days = days;
    st.save('fridge-open');
    const eff = fridgeEffectiveExpiry(f);
    toast(days || f.opened_shelf_days ? `${f.name} 개봉 — 소비기한 ${eff}${f.expires_on && eff < f.expires_on ? ' (원래 ' + f.expires_on + ')' : ''}` : `${f.name} 개봉 — 원래 소비기한 유지(편집에서 개봉 후 일수 설정 가능)`);
  },
  'fridge-unopen': (ds) => {
    const st = store(); const f = st.state.fridge.find(x => x.id === ds.id); if (!f) return;
    f.opened_at = null; st.save('fridge-unopen');
    toast(`${f.name} 개봉 취소 — 원래 소비기한 ${f.expires_on || '미입력'}으로 복원`);
  },
  'meal-save': () => {
    const st = store(); const d = mealDate || todayKST();
    const kcal = numOrNull((document.getElementById('meal-kcal') || {}).value);
    const text = textOrNull((document.getElementById('meal-text') || {}).value);
    st.state.meal_notes = st.state.meal_notes || [];
    const cur = st.state.meal_notes.find(m => m.date === d);
    if (kcal == null && !text) {
      st.state.meal_notes = st.state.meal_notes.filter(m => m.date !== d);
      st.save('meal-del'); toast('식단 메모 삭제'); return;
    }
    const payload = { date: d, kcal, text, updated_at: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16) };
    if (cur) Object.assign(cur, payload); else st.state.meal_notes.push({ id: uid('meal'), ...payload });
    st.save('meal'); toast('식단 저장');
  },
  'fridge-open-scan': (ds, el, e, ctx) => import('./scan.js').then(m => m.openScanModal('food', ctx)),
  'open-banchan': (ds, el, e, ctx) => { import('./banchan.js').then(m => m.openBanchanPlanner(store().state, ctx)); },
};
