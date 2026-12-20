// 주간 반찬 플래너 — 공개 반찬 DB(data/banchan_ko.json) + 균형 추천 + 인분/일수 스케일링 + 초보자 상세 시트
import { esc, fmtWon, todayKST, addDays, uid, parseDate, weekdayKR, memberName } from './util.js';
import { openSheet, closeSheet, toast } from './ui.js';

let banchanData = null;
export async function loadBanchan() {
  if (banchanData) return banchanData;
  try {
    const res = await fetch('./data/banchan_ko.json', { cache: 'no-cache' });
    if (res.ok) banchanData = await res.json();
  } catch (e) { console.warn('[rakhome] banchan load failed', e); }
  if (!banchanData) banchanData = { items: [], categories: [], heat_labels: { gas: {}, induction: {} }, induction_tip: '' };
  return banchanData;
}
export function getBanchanData() { return banchanData; }

function store() { return window.__rakhome.store; }
function rerender() { try { window.__rakhome.store.emit('rerender'); } catch (e) {} }

export function weekKeyOf(dateStr) {
  const d = parseDate(dateStr || todayKST());
  if (!d) return 'W';
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((t - yearStart) / 86400000) + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function scaleFactor(persons, days) {
  return (Math.max(1, Number(persons) || 2) * Math.max(1, Number(days) || 7)) / (2 * 4);
}
export function scaleQty(qty, factor) {
  if (qty == null) return null;
  const v = Number(qty) * factor;
  if (v >= 100) return Math.round(v / 5) * 5;
  if (v >= 10) return Math.round(v);
  return Math.round(v * 4) / 4;
}
export function fmtQtyKo(v) {
  if (v == null || isNaN(v)) return '';
  const r = Math.round(Number(v) * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
}
export function scaledIngredients(dish, persons, days) {
  const f = scaleFactor(persons, days);
  return (dish.ingredients || []).map(i => ({ ...i, qty: i.qty == null ? null : scaleQty(i.qty, f) }));
}

function rng(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}
function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const PROTEIN_TYPES = ['육류', '계란', '두부·콩', '어묵·가공', '해산물·건어물'];
const C_VEG = '나물·채소 무침', C_DRY = '마른반찬·장아찌·기타';

export function recentIds(history, n = 2) {
  return new Set((history || []).slice(-n).flatMap(h => h.ids || []));
}
function isLongLasting(d) { return d.category === C_DRY || (d.storage && d.storage.days >= 5) || d.freezable; }

// 규칙: 채소·나물 ≥1 + 단백질 ≥1 + 오래 가는 반찬 ≥1 + 조리법 중복 최소화 + 직전 2주 이력 회피
export function recommendWeek(data, { persons = 2, days = 7, history = [], weekKey = '', count = 4 } = {}) {
  const items = (data && data.items) || [];
  if (items.length < count) return { items: [], reasons: '반찬 데이터가 부족해요' };
  const recent = recentIds(history, 2);
  const veg = items.filter(d => d.category === C_VEG || d.main_type === '채소');
  const vegStrict = items.filter(d => d.category === C_VEG);
  const protein = items.filter(d => PROTEIN_TYPES.includes(d.main_type));
  const longLast = items.filter(isLongLasting);
  const rand = rng(`${weekKey}|${persons}|${days}|${history.length}`);
  let best = null;
  for (let attempt = 0; attempt < 400; attempt++) {
    const pickFrom = (pool, used, preferFresh = true) => {
      const cands = pool.filter(d => !used.has(d.id));
      if (!cands.length) return null;
      let fresh = cands.filter(d => !recent.has(d.id) && !(preferFresh && used.has('__m_' + d.method)));
      if (!fresh.length) fresh = cands.filter(d => !recent.has(d.id));
      if (!fresh.length) fresh = cands;
      const r1 = shuffle(fresh, rand);
      if (preferFresh) {
        const noDupMethod = r1.find(d => !used.has('__m_' + d.method));
        if (noDupMethod) return noDupMethod;
      }
      return r1[0];
    };
    const used = new Set();
    const usedMethods = () => new Set(Array.from(used).filter(x => x.startsWith('__m_')).map(x => x.slice(4)));
    const mark = d => { used.add(d.id); used.add('__m_' + d.method); };
    const a = pickFrom(attempt % 3 === 0 ? veg : vegStrict, used);
    if (!a) continue; mark(a);
    const b = pickFrom(protein, new Set([...used, ...Array.from(usedMethods()).map(m => '__m_' + m)]));
    if (!b) continue; mark(b);
    const c = pickFrom(longLast, used); if (!c) continue; mark(c);
    // 4번째: 조리법·주재료 다양성
    const rest = items.filter(d => !used.has(d.id));
    const scored = shuffle(rest, rand).map(d => {
      let s = 0;
      if (!usedMethods().has(d.method)) s += 4;
      if (![a, b, c].some(x => x.main_type === d.main_type)) s += 2;
      if (!recent.has(d.id)) s += 3;
      if (d.category !== a.category && d.category !== b.category && d.category !== c.category) s += 2;
      if (d.storage && d.storage.days >= 4) s += 1;
      return { d, s };
    }).sort((x, y) => y.s - x.s);
    const d4 = scored.length ? scored[0].d : null;
    if (!d4) continue;
    const all = [a, b, c, d4];
    const methods = new Set(all.map(x => x.method));
    const cats = new Set(all.map(x => x.category));
    const freshCount = all.filter(x => !recent.has(x.id)).length;
    const score = methods.size * 10 + cats.size * 4 + freshCount * 5 + (all.some(x => PROTEIN_TYPES.includes(x.main_type)) ? 3 : 0) + (all.some(x => x.category === C_DRY) ? 3 : 0);
    if (!best || score > best.score) best = { score, items: all };
    if (methods.size >= 4 && cats.size >= 4 && freshCount === 4) break;
  }
  if (!best) return { items: [], reasons: '추천 조합을 찾지 못했어요' };
  const assignees = ['me', 'wife', 'me', 'wife'];
  return {
    weekKey,
    items: best.items.map((d, i) => ({ dish: d, assignee: assignees[i] || 'shared' })),
    reasons: '채소·나물 ≥1 · 단백질 ≥1 · 오래 가는 반찬 ≥1 · 조리법 중복 최소화 · 직전 2주 회피',
  };
}

export function swapDish(data, { persons = 2, days = 7, history = [], weekKey = '' } = {}, currentDishes, index) {
  const items = data.items || [];
  const recent = recentIds(history, 2);
  const usedIds = new Set(currentDishes.map(d => d.id));
  let pool;
  if (index === 0) pool = items.filter(d => d.category === C_VEG || d.main_type === '채소');
  else if (index === 1) pool = items.filter(d => PROTEIN_TYPES.includes(d.main_type));
  else if (index === 2) pool = items.filter(isLongLasting);
  else pool = items;
  const others = currentDishes.filter((_, i) => i !== index);
  const otherMethods = new Set(others.map(d => d.method));
  let cands = pool.filter(d => !usedIds.has(d.id) && !recent.has(d.id));
  if (!cands.length) cands = pool.filter(d => !usedIds.has(d.id));
  const rand = rng(`${weekKey}|swap|${index}|${Date.now()}`);
  const pref = cands.filter(d => !otherMethods.has(d.method));
  const pick = shuffle(pref.length ? pref : cands, rand)[0];
  return pick || null;
}

export function isPantryOwned(state, ingName) {
  const keys = (state && state.profile && state.profile.pantry) || [];
  if (!ingName) return false;
  return keys.some(k => k && (ingName.includes(k) || String(k).includes(ingName)));
}

// 부족 재료 집계 (양념 제외 · 같은 재료명 합산)
export function aggregateIngredients(dishes, persons, days, { excludePantry = true } = {}) {
  const map = new Map();
  for (const dish of dishes) {
    for (const ing of scaledIngredients(dish, persons, days)) {
      if (excludePantry && ing.pantry) continue;
      const key = ing.name;
      if (!map.has(key)) map.set(key, { name: ing.name, qty: ing.qty, unit: ing.unit, optional: ing.optional });
      else {
        const cur = map.get(key);
        if (cur.unit === ing.unit && cur.qty != null && ing.qty != null) cur.qty = Math.round((Number(cur.qty) + Number(ing.qty)) * 100) / 100;
        cur.optional = cur.optional && ing.optional;
      }
    }
  }
  return Array.from(map.values());
}

export function addMissingToShopping(state, dishes, persons, days) {
  const list = aggregateIngredients(dishes, persons, days, { excludePantry: true });
  let added = 0; let skippedOwned = 0;
  for (const ing of list) {
    if (ing.optional) continue;
    if (isPantryOwned(state, ing.name)) { skippedOwned++; continue; } // 냉장고·양념에 이미 있는 항목은 기본 제외
    const qtyText = ing.qty != null ? `${fmtQtyKo(ing.qty)}${ing.unit || ''}` : null;
    const exist = state.shopping.find(s => !s.checked && s.name === ing.name);
    if (exist) {
      if (qtyText && exist.qty) exist.qty = `${exist.qty} + ${qtyText}`;
      else if (qtyText && !exist.qty) exist.qty = qtyText;
      continue;
    }
    state.shopping.push({ id: uid('sh'), name: ing.name, qty: qtyText, source_consumable_id: null, store_hint: '반찬 재료', checked: false, auto: true, added_at: todayKST() });
    added++;
  }
  return { added, total: list.filter(x => !x.optional).length, skippedOwned };
}

export function registerCookedToFridge(state, dishes, persons, days) {
  const today = todayKST();
  let added = 0;
  for (const dish of dishes) {
    if (state.fridge.some(f => f.status === 'active' && f.name === dish.name)) continue;
    const sd = dish.storage && dish.storage.days ? dish.storage.days : 3;
    state.fridge.push({ id: uid('fr'), name: dish.name, location: dish.storage && dish.storage.method === '냉동' ? 'freezer' : 'fridge', quantity: `${persons}인 ${days}일분`, expires_on: addDays(today, sd), memo: `반찬 플래너에서 등록 · ${dish.storage ? dish.storage.method : '냉장'} ${sd}일`, status: 'active', added_on: today, photo_path: null, needs_check: false });
    added++;
  }
  return added;
}

export function heatLabel(data, mode, heat) {
  if (!heat || heat === 'none') return '';
  const t = (data.heat_labels && (data.heat_labels[mode] || data.heat_labels.gas)) || {};
  return t[heat] || '';
}

function ensureBanchanState(state) {
  state.banchan = state.banchan || { persons: 2, days: 7, heat: 'induction', current: null, history: [] };
  if (!Array.isArray(state.banchan.history)) state.banchan.history = [];
  return state.banchan;
}

// ── 플래너 시트 ───────────────────────────────
export async function openBanchanPlanner(state, ctx) {
  const data = await loadBanchan();
  const st = () => store().state;
  let search = '';
  let filterDiff = 'all', filterMethod = 'all', filterTool = 'all', filterFreeze = false, sortBy = 'default';

  const bc = ensureBanchanState(state);
  const paint = (sheet) => {
    const s = st();
    const b = ensureBanchanState(s);
    const items = data.items || [];
    const cur = (b.current && Array.isArray(b.current.ids)) ? b.current.ids.map(id => items.find(d => d.id === id)).filter(Boolean) : [];
    const curDishes = cur;
    const mode = s.settings.banchan_heat || b.heat || 'induction';
    const factor = scaleFactor(b.persons, b.days);
    const dishCard = (d, i, assignee) => `<div class="card tight">
      <div class="row between"><span class="bold small">${esc(d.name)}</span><span class="badge tone-${assignee === 'wife' ? 'wife' : assignee === 'me' ? 'me' : 'muted'}">${esc(memberName(s.profile, assignee))}</span></div>
      <div class="tiny muted mt4">${esc(d.category)} · ${esc(d.method)} · ${esc(d.difficulty)} · ${d.prep_min + d.cook_min}분 · 보관 ${d.storage.method} ${d.storage.days}일</div>
      <div class="row mt4" style="gap:6px"><button type="button" class="btn soft sq grow" data-bc-detail="${esc(d.id)}">레시피 상세</button><button type="button" class="btn ghost sq grow" data-bc-swap="${i}">다른 메뉴로 교체</button></div>
    </div>`;
    // 필터 목록
    const tools = ['인덕션', '큐커·전자레인지', '큐커·에어프라이', '큐커·그릴', '찜기'];
    let list = items.filter(d => !d.oven_required);
    if (search.trim()) { const q = search.trim().toLowerCase(); list = list.filter(d => d.name.toLowerCase().includes(q) || (d.ingredients || []).some(i => i.name.toLowerCase().includes(q))); }
    if (filterDiff !== 'all') list = list.filter(d => d.difficulty === filterDiff);
    if (filterMethod !== 'all') list = list.filter(d => d.method === filterMethod);
    if (filterTool !== 'all') list = list.filter(d => (d.appliances || []).includes(filterTool));
    if (filterFreeze) list = list.filter(d => d.freezable);
    if (sortBy === 'storage') list = list.slice().sort((a, b2) => b2.storage.days - a.storage.days);
    else if (sortBy === 'time') list = list.slice().sort((a, b2) => (a.prep_min + a.cook_min) - (b2.prep_min + b2.cook_min));
    else if (sortBy === 'easy') { const rank = { '입문': 0, '초급': 1, '보통': 2 }; list = list.slice().sort((a, b2) => rank[a.difficulty] - rank[b2.difficulty]); }
    const html = `<div class="stack">
      <div class="card tight">
        <div class="row wrap between" style="gap:6px">
          <div class="row" style="gap:6px"><span class="small bold">조리기구</span>
            <div class="seg" style="max-width:260px"><button type="button" class="${mode === 'induction' ? 'active' : ''}" data-bc-heat="induction">인덕션(삼성)</button><button type="button" class="${mode === 'gas' ? 'active' : ''}" data-bc-heat="gas">가스불</button></div>
          </div>
          <div class="row" style="gap:6px"><span class="small muted">오븐 없음 · 보유: 인덕션·큐커(전자레인지·해동·에어프라이·그릴)·찜기</span></div>
        </div>
        <div class="row wrap mt8" style="gap:8px">
          <div class="field" style="max-width:130px"><label for="bc-persons">인원수</label><select class="input" id="bc-persons">${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}"${Number(b.persons) === n ? ' selected' : ''}>${n}인</option>`).join('')}</select></div>
          <div class="field" style="max-width:130px"><label for="bc-days">일수</label><select class="input" id="bc-days">${[3, 4, 5, 7, 10].map(n => `<option value="${n}"${Number(b.days) === n ? ' selected' : ''}>${n}일</option>`).join('')}</select></div>
          <div class="grow small muted" style="align-self:flex-end;padding-bottom:10px">× <b>${factor.toFixed(2)}</b> 환산 · 4종(${esc(memberName(s.profile, 'me'))} 2 · ${esc(memberName(s.profile, 'wife'))} 2)</div>
        </div>
        <div class="row wrap mt8" style="gap:6px">
          <button type="button" class="btn primary sq" data-bc-recommend>이번 주 4종 추천</button>
          <button type="button" class="btn soft sq" data-bc-shopping ${curDishes.length ? '' : 'disabled'}>장보기에 부족 재료 담기</button>
          <button type="button" class="btn soft sq" data-bc-fridge ${curDishes.length ? '' : 'disabled'}>조리 완료 → 냉장고 등록</button>
          <button type="button" class="btn ghost sq" data-bc-cal>이번 주 토요일 반찬 만드는 날 캘린더 등록</button>
        </div>
        <div class="tiny muted mt4">추천 규칙: 채소·나물 ≥1 + 단백질 ≥1 + 오래 가는 반찬 ≥1 + 조리법 중복 최소화 + 직전 2주 이력 회피. 모든 레시피는 오븐 없이 조리 가능.</div>
      </div>
      <div class="grid2">
        ${curDishes.length ? curDishes.map((d, i) => dishCard(d, i, b.current.assignees && b.current.assignees[i])).join('') : '<div class="empty">아직 이번 주 반찬이 정해지지 않았어요 — [이번 주 4종 추천]을 눌러 보세요</div>'}
      </div>
      <div class="section-head"><h3 class="section-title" style="font-size:15px">전체 반찬 ${items.length}종 검색 · 필터</h3><span class="tiny muted">난이도·조리법·보관일·냉동·조리기구</span></div>
      <div class="card tight">
        <input class="input" id="bc-search" placeholder="반찬 이름·재료 검색 (예: 시금치·두부·멸치)" value="${esc(search)}">
        <div class="chip-row mt8">
          ${['all', '입문', '초급', '보통'].map(v => `<button type="button" class="chip${filterDiff === v ? ' active' : ''}" data-bc-diff="${v}" style="min-height:44px">${v === 'all' ? '난이도 전체' : v}</button>`).join('')}
        </div>
        <div class="chip-row mt4">
          ${['all', '무침', '볶음', '조림', '구이', '절임'].map(v => `<button type="button" class="chip${filterMethod === v ? ' active' : ''}" data-bc-method="${v}" style="min-height:44px">${v === 'all' ? '조리법 전체' : v}</button>`).join('')}
        </div>
        <div class="chip-row mt4">
          ${tools.map(v => `<button type="button" class="chip${filterTool === v ? ' active' : ''}" data-bc-tool="${v}" style="min-height:44px">${esc(v)}</button>`).join('')}
          <button type="button" class="chip${filterFreeze ? ' active' : ''}" data-bc-freeze style="min-height:44px">냉동 가능</button>
        </div>
        <div class="chip-row mt4">
          <button type="button" class="chip${sortBy === 'default' ? ' active' : ''}" data-bc-sort="default" style="min-height:44px">기본순</button>
          <button type="button" class="chip${sortBy === 'storage' ? ' active' : ''}" data-bc-sort="storage" style="min-height:44px">보관일순</button>
          <button type="button" class="chip${sortBy === 'time' ? ' active' : ''}" data-bc-sort="time" style="min-height:44px">조리시간순</button>
          <button type="button" class="chip${sortBy === 'easy' ? ' active' : ''}" data-bc-sort="easy" style="min-height:44px">쉬운 순</button>
        </div>
      </div>
      <div class="tiny muted">검색 결과 ${list.length}종</div>
      <div class="stack">
        ${list.slice(0, 80).map(d => `<button type="button" class="card tight" style="display:flex;align-items:center;gap:8px;text-align:left;width:100%;min-height:52px" data-bc-detail="${esc(d.id)}">
          <span class="grow"><span class="bold small">${esc(d.name)}</span><br><span class="tiny muted">${esc(d.category)} · ${esc(d.method)} · ${esc(d.difficulty)} · ${d.prep_min + d.cook_min}분 · 보관 ${d.storage.days}일${d.freezable ? ' · 냉동가능' : ''}</span></span>
          <span class="badge tone-muted">${esc((d.appliances || []).slice(1, 2)[0] || '인덕션')}</span>
        </button>`).join('') || '<div class="empty">조건에 맞는 반찬이 없어요</div>'}
      </div>
      <div class="tiny muted">※ 일반 가정 요리 참고 레시피예요. 보관 기한은 일반 기준이며 식재료 상태에 따라 달라질 수 있어요. ${mode === 'induction' ? '인덕션 팁: ' + esc(data.induction_tip || '') : ''}</div>
    </div>`;
    sheet.querySelector('.sheet-body').innerHTML = html;
  };

  openSheet({
    title: '🍱 주간 반찬 플래너', html: '', wide: true, id: 'banchan-sheet',
    onMount(sheet) {
      paint(sheet);
      sheet.addEventListener('change', (e) => {
        if (e.target.id === 'bc-persons' || e.target.id === 'bc-days') {
          const b = ensureBanchanState(st());
          b.persons = Number(sheet.querySelector('#bc-persons').value) || 2;
          b.days = Number(sheet.querySelector('#bc-days').value) || 7;
          store().save('banchan-portions'); paint(sheet);
        }
      });
      sheet.addEventListener('input', (e) => { if (e.target.id === 'bc-search') { search = e.target.value; paint(sheet); const el = sheet.querySelector('#bc-search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } } });
      sheet.addEventListener('click', (e) => {
        const t = e.target;
        const b = () => ensureBanchanState(st());
        const heat = t.closest('[data-bc-heat]');
        if (heat) { st().settings.banchan_heat = heat.dataset.bcHeat; store().save('banchan-heat'); paint(sheet); return; }
        if (t.closest('[data-bc-recommend]')) {
          const s = st(); const bb = b();
          const wk = weekKeyOf(todayKST());
          const rec = recommendWeek(data, { persons: bb.persons, days: bb.days, history: bb.history, weekKey: wk });
          if (!rec.items.length) { toast('추천 조합을 찾지 못했어요'); return; }
          bb.current = { week: wk, ids: rec.items.map(x => x.dish.id), assignees: rec.items.map(x => x.assignee), at: todayKST() };
          bb.history.push({ week: wk, ids: bb.current.ids, at: todayKST() });
          if (bb.history.length > 8) bb.history = bb.history.slice(-8);
          store().save('banchan-recommend');
          paint(sheet);
          toast(`이번 주 반찬 4종 추천 완료 (${rec.items.map(x => x.dish.name).join(', ')})`);
          return;
        }
        const sw = t.closest('[data-bc-swap]');
        if (sw) {
          const s = st(); const bb = b();
          const items = data.items || [];
          const cur = (bb.current && bb.current.ids || []).map(id => items.find(d => d.id === id)).filter(Boolean);
          if (!cur.length) return;
          const idx = Number(sw.dataset.bcSwap);
          const pick = swapDish(data, { persons: bb.persons, days: bb.days, history: bb.history, weekKey: weekKeyOf(todayKST()) }, cur, idx);
          if (!pick) { toast('교체할 메뉴가 없어요'); return; }
          bb.current.ids[idx] = pick.id;
          store().save('banchan-swap'); paint(sheet); toast(`${pick.name}으로 교체했어요`);
          return;
        }
        const det = t.closest('[data-bc-detail]');
        if (det) { openBanchanDetail(data, det.dataset.bcDetail, sheet, () => paint(sheet)); return; }
        if (t.closest('[data-bc-shopping]')) {
          const s = st(); const bb = b(); const items = data.items || [];
          const cur = (bb.current.ids || []).map(id => items.find(d => d.id === id)).filter(Boolean);
          if (!cur.length) { toast('먼저 이번 주 반찬 4종을 추천받아 주세요'); return; }
          const res = addMissingToShopping(s, cur, bb.persons, bb.days);
          store().save('banchan-shopping');
          toast(`장보기에 ${res.added}개 추가 (같은 재료 합산 · 보유 양념 ${res.skippedOwned}개 제외)`);
          return;
        }
        if (t.closest('[data-bc-fridge]')) {
          const s = st(); const bb = b(); const items = data.items || [];
          const cur = (bb.current.ids || []).map(id => items.find(d => d.id === id)).filter(Boolean);
          if (!cur.length) return;
          const added = registerCookedToFridge(s, cur, bb.persons, bb.days);
          store().save('banchan-fridge');
          toast(`냉장고에 ${added}종 등록 (소비기한 자동)`);
          return;
        }
        if (t.closest('[data-bc-cal]')) {
          const s = st(); const today = todayKST();
          const dt2 = parseDate(today); const dow = dt2.getUTCDay();
          // 이번 주 토요일(오늘이 토요일이면 오늘): 0=일 … 6=토
          const satDate = addDays(today, (6 - dow + 7) % 7);
          if (s.events.some(ev => ev.title === '반찬 만드는 날' && ev.date === satDate)) { toast('이미 이번 주 반찬 만드는 날이 등록되어 있어요'); return; }
          s.events.push({ id: uid('ev'), title: '반찬 만드는 날', date: satDate, time: '10:00', owner: 'shared', kind: 'event', note: `주간 반찬 4종 조리 (${memberName(s.profile, 'me')} 2 · ${memberName(s.profile, 'wife')} 2)`, done: false });
          store().save('banchan-cal');
          toast(`${satDate} (토) 캘린더에 [반찬 만드는 날] 등록`);
          return;
        }
        const f = t.closest('[data-bc-diff]'); if (f) { filterDiff = f.dataset.bcDiff; paint(sheet); return; }
        const fm = t.closest('[data-bc-method]'); if (fm) { filterMethod = fm.dataset.bcMethod; paint(sheet); return; }
        const ft = t.closest('[data-bc-tool]'); if (ft) { filterTool = filterTool === ft.dataset.bcTool ? 'all' : ft.dataset.bcTool; paint(sheet); return; }
        if (t.closest('[data-bc-freeze]')) { filterFreeze = !filterFreeze; paint(sheet); return; }
        const so = t.closest('[data-bc-sort]'); if (so) { sortBy = so.dataset.bcSort; paint(sheet); return; }
      });
    },
  });
}

// ── 상세 시트 (초보자 초상세) ───────────────────────────────
export function openBanchanDetail(data, dishId, parentSheet, onChanged) {
  const dish = (data.items || []).find(d => d.id === dishId);
  if (!dish) return;
  const getB = () => ensureBanchanState(store().state);
  const paint = (sheet) => {
    const s = store().state; const b = getB();
    const mode = s.settings.banchan_heat || b.heat || 'induction';
    const persons = b.persons || 2, days = b.days || 7;
    const ings = scaledIngredients(dish, persons, days);
    const factor = scaleFactor(persons, days);
    const pantryChecked = new Set(ings.filter(i => i.pantry).map(i => i.name));
    const hl = (h) => heatLabel(data, mode, h);
    const html = `<div class="stack">
      <div class="row wrap" style="gap:6px"><span class="badge tone-accent">${esc(dish.category)}</span><span class="badge tone-muted">${esc(dish.method)}</span><span class="badge tone-muted">${esc(dish.main_type)}</span><span class="badge tone-${dish.difficulty === '입문' ? 'ok' : dish.difficulty === '초급' ? 'warn' : 'danger'}">${esc(dish.difficulty)}</span><span class="badge tone-muted">준비 ${dish.prep_min}분 + 조리 ${dish.cook_min}분</span></div>
      <div class="card soft tight small">${persons}인 ${days}일 기준으로 환산했어요 (2인 4일 기준 × <b>${factor.toFixed(2)}</b>) · 기준 분량: ${esc(dish.base_note)}</div>
      <div class="card tight">
        <div class="row between"><span class="small bold">조리기구 불 세기</span><div class="seg" style="max-width:240px"><button type="button" class="${mode === 'induction' ? 'active' : ''}" data-bd-heat="induction">인덕션(삼성)</button><button type="button" class="${mode === 'gas' ? 'active' : ''}" data-bd-heat="gas">가스불</button></div></div>
        <div class="tiny muted mt4">보유 기구: 인덕션 · 큐커(전자레인지·해동·에어프라이·그릴) · 찜기 (오븐 없음)</div>
      </div>
      <div class="card tight">
        <div class="small bold muted">재료 체크리스트 (${persons}인 ${days}일 환산)</div>
        <div class="tiny muted mt4">양념(기본 양념: 소금·설탕·식용유·간장·참기름·식초 등)은 '집에 있는 양념'으로 체크해 두면 장보기에서 빠져요.</div>
        <div class="mt4" id="bd-ing-list">${ings.map((i, idx) => { const owned = i.pantry || isPantryOwned(s, i.name); return `<label class="row" style="gap:8px;min-height:44px;border-bottom:1px solid var(--line);padding:4px 0">
          <input type="checkbox" class="bd-ing" data-idx="${idx}" ${owned ? 'checked' : ''} style="width:20px;height:20px;flex:none">
          <span class="grow small"><b>${esc(i.name)}</b> ${i.qty != null ? esc(fmtQtyKo(i.qty)) + esc(i.unit || '') : '<span class="chip-unknown">수량 확인 필요</span>'} ${i.optional ? '<span class="badge tone-muted">선택</span>' : ''} ${i.pantry ? '<span class="badge tone-muted">기본 양념</span>' : (owned ? '<span class="badge tone-muted">냉장고·양념에 있음</span>' : '')} <span class="tiny muted">· ${esc(i.group)}</span></span>
        </label>`; }).join('')}</div>
      </div>
      <div class="card tight"><div class="small bold muted">준비 도구</div><div class="small mt4">${(dish.tools || []).map(t => `<span class="badge tone-muted" style="margin:2px">${esc(t)}</span>`).join('')}</div></div>
      ${(dish.alt_tips || []).length ? `<div class="card soft tight"><div class="small bold">큐커 · 찜기 대체 팁</div>${dish.alt_tips.map(t => `<div class="small mt4">· ${esc(t)}</div>`).join('')}</div>` : ''}
      <div class="card tight">
        <div class="small bold muted">조리 순서 (${mode === 'induction' ? '인덕션 단수' : '가스불'})</div>
        <ol style="margin:8px 0 0;padding-left:20px;font-size:13.5px;line-height:1.7">
          ${(dish.steps || []).map(st => `<li style="margin-bottom:6px">${hl(st.heat) ? `<span class="badge tone-accent">${esc(hl(st.heat))}</span> ` : ''}${esc(st.text)}</li>`).join('')}
        </ol>
      </div>
      <div class="card tight">
        <div class="small bold muted">초보 실수 방지 팁</div>
        ${(dish.beginner_tips || []).map(t => `<div class="small mt4">· ${esc(t)}</div>`).join('')}
        ${mode === 'induction' ? `<div class="small mt4"><span class="badge tone-warn">인덕션 주의</span> ${esc(data.induction_tip || '')}</div>` : ''}
      </div>
      <div class="card tight">
        <div class="small bold muted">보관 방법 & 소비기한</div>
        <div class="small mt4"><span class="badge tone-${dish.storage.method === '냉동' ? 'accent' : 'ok'}">${esc(dish.storage.method)} ${dish.storage.days}일</span> ${dish.freezable ? '<span class="badge tone-muted">냉동 가능</span>' : '<span class="badge tone-muted">냉동 비권장</span>'}</div>
        <div class="small muted mt4">${esc(dish.storage.tip)}</div>
      </div>
      <div class="row wrap" style="gap:6px">
        <button type="button" class="btn primary grow" data-bd-shopping>이 반찬 재료 장보기에 담기</button>
        <button type="button" class="btn soft grow" data-bd-fridge>조리 완료 → 냉장고 등록</button>
      </div>
      <button type="button" class="btn ghost block" data-bd-back>← 플래너로 돌아가기</button>
    </div>`;
    sheet.querySelector('.sheet-body').innerHTML = html;
  };
  openSheet({
    title: `${dish.name} — 상세 레시피`, html: '', wide: true, id: 'banchan-detail-sheet',
    onMount(sheet) {
      paint(sheet);
      sheet.addEventListener('click', (e) => {
        const t = e.target;
        const heat = t.closest('[data-bd-heat]');
        if (heat) { store().state.settings.banchan_heat = heat.dataset.bdHeat; store().save('banchan-heat'); paint(sheet); return; }
        if (t.closest('[data-bd-shopping]')) {
          const s = store().state; const b = getB();
          // 집에 있는 양념 체크된 재료 제외
          const checkedIdx = new Set(Array.from(sheet.querySelectorAll('.bd-ing')).filter(c => c.checked).map(c => Number(c.dataset.idx)));
          const ing = scaledIngredients(dish, b.persons, b.days).filter((_, i) => !checkedIdx.has(i));
          let added = 0;
          for (const i of ing) {
            const qtyText = i.qty != null ? `${fmtQtyKo(i.qty)}${i.unit || ''}` : null;
            const exist = s.shopping.find(x => !x.checked && x.name === i.name);
            if (exist) { if (qtyText && exist.qty) exist.qty = `${exist.qty} + ${qtyText}`; continue; }
            s.shopping.push({ id: uid('sh'), name: i.name, qty: qtyText, source_consumable_id: null, store_hint: '반찬 재료', checked: false, auto: true, added_at: todayKST() });
            added++;
          }
          store().save('banchan-shopping');
          toast(`장보기에 ${added}개 재료 추가 (집에 있는 양념 제외)`);
          return;
        }
        if (t.closest('[data-bd-fridge]')) {
          const s = store().state; const b = getB();
          const added = registerCookedToFridge(s, [dish], b.persons, b.days);
          store().save('banchan-fridge');
          toast(added ? `${dish.name} 냉장고 등록 · 소비기한 ${dish.storage.days}일` : '이미 냉장고에 같은 반찬이 있어요');
          return;
        }
        if (t.closest('[data-bd-back]')) { closeSheet(true); openBanchanPlanner(store().state); return; }
      });
    },
  });
}
