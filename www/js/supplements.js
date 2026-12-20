// 매일 영양제 — 공개 참고 DB(supplements_ko.json) · 부부 개별 복용 체크 · 중복 성분 주의 · 리필 알림
import { esc, todayKST, addDays, uid, fmtWon, memberName } from './util.js';
import { openSheet, closeSheet, toast } from './ui.js';

let sdb = null;
export function getSupplementsData() { return sdb; }
export async function loadSupplements() {
  if (sdb) return sdb;
  try {
    const res = await fetch('./data/supplements_ko.json', { cache: 'no-cache' });
    if (res.ok) sdb = await res.json();
  } catch (e) { console.warn('[rakhome] supplements load failed', e); }
  if (!sdb) sdb = { items: [], disclaimer: '' };
  return sdb;
}
// 첫 로드 후 건강 탭이 보이면 자동 갱신
loadSupplements().then(() => {
  try { if (window.__rakhome && window.__rakhome.store) window.__rakhome.store.emit('rerender'); } catch (e) {}
});

function st() { return window.__rakhome.store; }
function dbItem(dbId) { return (sdb && sdb.items || []).find(x => x.id === dbId) || null; }
function ensure(state) {
  state.supplements = state.supplements || { me: [], wife: [] };
  if (!Array.isArray(state.supplements.me)) state.supplements.me = [];
  if (!Array.isArray(state.supplements.wife)) state.supplements.wife = [];
  return state.supplements;
}
export function takenToday(sup, today) { return !!(sup.taken_dates || []).includes(today); }
export function weekStats(sup, today) {
  const dates = new Set(sup.taken_dates || []);
  let n = 0; for (let i = 0; i < 7; i++) if (dates.has(addDays(today, -i))) n++;
  return { taken: n, pct: Math.round((n / 7) * 100) };
}
export function memberOverlaps(list) {
  // 같은 성분 태그(overlap_tags)가 서로 겹치면 경고 1줄
  const warns = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = dbItem(list[i].db_id), b = dbItem(list[j].db_id);
      if (!a || !b) continue;
      const shared = (a.overlap_tags || []).filter(t => (b.overlap_tags || []).includes(t));
      if (shared.length) warns.push({ a: list[i].name, b: list[j].name, tags: shared });
    }
  }
  return warns;
}
const TAG_KO = { vit_e: '비타민E', selenium: '셀레늄', zinc: '아연', vit_d: '비타민D', vit_a: '비타민A', vit_k: '비타민K', folate: '엽산', b6: '비타민B6', b12: '비타민B12', b1: '비타민B1', b2: '비타민B2', vit_c: '비타민C', iron: '철분', calcium: '칼슘', magnesium: '마그네슘', omega3: '오메가3', nitric_oxide: '질산화물(아르기닌·시트룰린)', protein: '단백질', creatine: '크레아틴', carotenoid: '카로티노이드', caffeine: '카페인' };
function tagLabel(t) { return TAG_KO[t] || t; }

export function renderSupplementsCard(state, today) {
  const sup = ensure(state);
  const meTaken = sup.me.filter(x => takenToday(x, today)).length;
  const summaryBadge = `${esc(memberName(state.profile, 'me'))} ${sup.me.length ? `${meTaken}/${sup.me.length} ✓` : '0'} · ${esc(memberName(state.profile, 'wife'))} ${sup.wife.length ? `${sup.wife.filter(x => takenToday(x, today)).length}/${sup.wife.length}` : '미등록'}`;
  if (!sdb) {
    return `<details class="card tight" id="supp-card"><summary class="bold small" style="cursor:pointer;min-height:44px;display:flex;align-items:center">💊 매일 영양제 <span class="badge tone-muted" style="margin-left:6px">불러오는 중…</span></summary></details>`;
  }
  const memberBlock = (member, label) => {
    const list = sup[member];
    const warns = memberOverlaps(list);
    const rows = list.map(s => {
      const db = dbItem(s.db_id);
      const taken = takenToday(s, today);
      const wk = weekStats(s, today);
      const low = s.stock_left != null && s.refill_threshold != null && Number(s.stock_left) <= Number(s.refill_threshold);
      return `<div class="card tight" style="padding:10px 12px">
        <div class="row between" style="gap:8px;align-items:flex-start">
          <div class="grow">
            <div class="small bold">${esc(s.name)} ${low ? '<span class="badge tone-warn">리필 필요</span>' : ''}</div>
            <div class="tiny muted">${esc([s.dose, s.timing].filter(Boolean).join(' · ') || '복용법 미입력')}${s.stock_left != null ? ` · 남은 개수 ${esc(String(s.stock_left))}${esc(s.stock_unit || '')}` : ''}</div>
            <div class="tiny muted mt4">주간 ${wk.taken}/7일 (${wk.pct}%) ${Array.from({ length: 7 }, (_, i) => { const d = addDays(today, -(6 - i)); const on = (s.taken_dates || []).includes(d); return `<span title="${d}" style="display:inline-block;width:7px;height:7px;border-radius:50%;margin:0 1px;background:${on ? 'var(--accent)' : 'var(--line)'}"></span>`; }).join('')}</div>
          </div>
          <button type="button" class="btn sq ${taken ? 'ok' : 'soft'}" data-act="supp-take" data-id="${esc(s.id)}" data-member="${member}" style="flex:none">${taken ? '오늘 먹음 ✓' : '오늘 먹음'}</button>
        </div>
        ${db ? `<div class="tiny muted mt4">${esc(db.benefit_1line)} <button type="button" class="link-btn" data-act="supp-info" data-db="${esc(db.id)}">효능·주의 ›</button></div>` : ''}
      </div>`;
    }).join('');
    const warnHtml = warns.map(w => `<div class="small" style="color:var(--warn-text);background:var(--warn-bg);border-radius:8px;padding:6px 10px;margin-top:6px">⚠ 중복 성분 주의: ${esc(w.tags.map(tagLabel).join('·'))} — ${esc(w.a)}와 ${esc(w.b)}가 겹쳐요</div>`).join('');
    return `<div class="mt8">
      <div class="row between"><span class="small bold">${label}</span><button type="button" class="btn soft sq" data-act="supp-add" data-member="${member}">+ 영양제 추가</button></div>
      ${warnHtml}
      <div class="stack mt4">${rows || `<div class="tiny muted">${member === 'wife' ? '미등록' : '없음 · + 추가'}</div>`}</div>
    </div>`;
  };
  return `<details class="card tight" id="supp-card">
    <summary class="bold small" style="cursor:pointer;min-height:44px;display:flex;align-items:center;gap:6px">💊 매일 영양제 <span class="badge tone-muted">${esc(summaryBadge)}</span></summary>
    <div class="mt4"><div class="tiny muted">${esc(sdb.disclaimer || '')} 효능 1줄·근거 등급·복용 팁·상한섭취량 주의는 [+ 영양제 추가] 목록에서 확인할 수 있어요.</div>
      ${memberBlock('me', esc(memberName(state.profile, 'me')))}${memberBlock('wife', esc(memberName(state.profile, 'wife')))}
    </div>
  </details>`;
}

export function toggleSupplement(state, id, member, today = todayKST(), opts = {}) {
  ensure(state);
  const list = state.supplements[member] || [];
  const s = list.find(x => x.id === id); if (!s) return null;
  s.taken_dates = Array.isArray(s.taken_dates) ? s.taken_dates : [];
  const i = s.taken_dates.indexOf(today);
  let taken;
  if (i >= 0) { s.taken_dates.splice(i, 1); taken = false; if (opts.restoreStock && s.stock_left != null) s.stock_left = Number(s.stock_left) + 1; }
  else {
    s.taken_dates.push(today); taken = true;
    if (s.stock_left != null && Number(s.stock_left) > 0) s.stock_left = Number(s.stock_left) - 1;
    if (s.stock_left != null && s.refill_threshold != null && Number(s.stock_left) <= Number(s.refill_threshold) && !opts.skipShopping) {
      const nm = `${s.name} 리필`;
      if (!state.shopping.some(x => !x.checked && (x.name === nm || x.name === s.name))) {
        state.shopping.push({ id: uid('sh'), name: nm, qty: null, source_consumable_id: null, store_hint: '영양제 리필', checked: false, auto: true, added_at: today });
      }
    }
  }
  s.taken_dates.sort();
  return { taken, stock_left: s.stock_left };
}

export function openSupplementInfo(dbId) {
  const db = dbItem(dbId); if (!db) return;
  const html = `<div class="stack">
    <div class="row wrap" style="gap:6px"><span class="badge tone-accent">${esc(db.category)}</span><span class="badge tone-${db.evidence_level.startsWith('높음') ? 'ok' : 'warn'}">근거 ${esc(db.evidence_level)}</span></div>
    <div class="card soft tight small"><b>효능(1줄)</b><br>${esc(db.benefit_1line)}</div>
    <div class="card tight small"><b>복용 타이밍</b> · ${esc(db.best_timing)}</div>
    <div class="card tight small" style="color:var(--warn-text);background:var(--warn-bg)"><b>중복·상한섭취량 주의</b><br>${esc(db.caution_ul)}</div>
    ${(db.overlap_tags || []).length ? `<div class="tiny muted">겹침 확인 태그: ${esc(db.overlap_tags.map(tagLabel).join(', '))}</div>` : ''}
    <div class="tiny muted">${esc((sdb && sdb.disclaimer) || '')}</div>
  </div>`;
  openSheet({ title: `${db.name} — 효능·주의`, html });
}

export function openSupplementsPicker(state, member, ctx) {
  let filterCat = 'all'; let search = ''; let selected = null;
  const label = memberName(state.profile, member);
  const paint = (sheet) => {
    const d = sdb || { items: [] };
    let list = d.items || [];
    if (filterCat !== 'all') list = list.filter(x => x.category === filterCat);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(x => x.name.toLowerCase().includes(q) || x.benefit_1line.includes(q));
      // 이름에 검색어가 직접 들어간 항목을 먼저 (예: '엽산' → 엽산(활성엽산)이 비타민B12보다 위)
      list = list.slice().sort((a, b) => (b.name.toLowerCase().includes(q) ? 1 : 0) - (a.name.toLowerCase().includes(q) ? 1 : 0));
    }
    let body;
    if (selected) {
      const it = selected;
      body = `<div class="stack">
        <div class="row wrap" style="gap:6px"><span class="badge tone-accent">${esc(it.category)}</span><span class="badge tone-${it.evidence_level.startsWith('높음') ? 'ok' : 'warn'}">근거 ${esc(it.evidence_level)}</span></div>
        <div class="card soft tight small"><b>효능</b> ${esc(it.benefit_1line)}</div>
        <div class="card tight small"><b>복용 팁</b> ${esc(it.best_timing)}</div>
        <div class="card tight small" style="color:var(--warn-text);background:var(--warn-bg)"><b>주의</b> ${esc(it.caution_ul)}</div>
        <div class="tiny muted">${esc((sdb && sdb.disclaimer) || '')}</div>
        <div class="form-grid">
          <div class="field full"><label for="sp-name">제품명</label><input class="input" id="sp-name" value="${esc(it.name)}"></div>
          <div class="field"><label for="sp-dose">복용량</label><input class="input" id="sp-dose" placeholder="예: 1일 1정/1캡슐"></div>
          <div class="field"><label for="sp-timing">복용 시각</label><input class="input" id="sp-timing" value="${esc(it.best_timing)}"></div>
          <div class="field"><label for="sp-stock">남은 개수(선택)</label><input class="input" id="sp-stock" inputmode="numeric" placeholder="예: 60"></div>
          <div class="field"><label for="sp-threshold">리필 알림 기준(선택)</label><input class="input" id="sp-threshold" inputmode="numeric" placeholder="예: 10"></div>
          <div class="field"><label for="sp-unit">단위</label><input class="input" id="sp-unit" placeholder="정/캡슐/포" value="정"></div>
        </div>
        <div class="row" style="gap:6px"><button type="button" class="btn ghost grow" data-sp-back>← 목록</button><button type="button" class="btn primary grow" data-sp-save>${label}에게 추가</button></div>
      </div>`;
    } else {
      body = `<div class="stack">
        <div class="tiny muted">${esc((d && d.disclaimer) || '')} · 과학적·임상적 근거 수준을 함께 표시해요(${(d.items || []).length}종).</div>
        <input class="input" id="sp-search" placeholder="영양제 이름·효능 검색 (예: 비타민D·간·난임)" value="${esc(search)}">
        <div class="chip-row">${['all', ...(d.categories || [])].map(c => `<button type="button" class="chip${filterCat === c ? ' active' : ''}" data-sp-cat="${esc(c)}" style="min-height:44px">${c === 'all' ? '전체' : esc(c)}</button>`).join('')}</div>
        <div class="stack">${list.map(it => `<button type="button" class="card tight" style="text-align:left;width:100%;min-height:52px" data-sp-pick="${esc(it.id)}">
          <div class="row between" style="gap:6px"><span class="bold small">${esc(it.name)}</span><span class="badge tone-${it.evidence_level.startsWith('높음') ? 'ok' : 'warn'}">${it.evidence_level.startsWith('높음') ? '근거 높음' : '근거 보통'}</span></div>
          <div class="tiny muted">${esc(it.benefit_1line)}</div>
          <div class="tiny muted">${esc(it.category)} · ${esc(it.best_timing)}</div>
        </button>`).join('') || '<div class="empty">검색 결과가 없어요</div>'}</div>
      </div>`;
    }
    sheet.querySelector('.sheet-body').innerHTML = body;
    sheet.querySelector('.sheet-title').textContent = selected ? `${selected.name} — 추가` : `${label} 영양제 추가 (공개 참고 DB)`;
  };
  openSheet({
    title: `${label} 영양제 추가`, html: '', wide: true, id: 'supp-picker',
    onMount(sheet) {
      paint(sheet);
      sheet.addEventListener('input', (e) => { if (e.target.id === 'sp-search') { search = e.target.value; const pos = e.target.selectionStart; paint(sheet); const el = sheet.querySelector('#sp-search'); if (el) { el.focus(); el.setSelectionRange(pos, pos); } } });
      sheet.addEventListener('click', (e) => {
        const t = e.target;
        const cat = t.closest('[data-sp-cat]'); if (cat) { filterCat = cat.dataset.spCat; paint(sheet); return; }
        const pick = t.closest('[data-sp-pick]'); if (pick) { selected = dbItem(pick.dataset.spPick); paint(sheet); return; }
        if (t.closest('[data-sp-back]')) { selected = null; paint(sheet); return; }
        if (t.closest('[data-sp-save]')) {
          const it = selected; if (!it) return;
          const s = st(); const sup = ensure(s.state);
          const name = (sheet.querySelector('#sp-name').value || '').trim() || it.name;
          const dose = (sheet.querySelector('#sp-dose').value || '').trim() || null;
          const timing = (sheet.querySelector('#sp-timing').value || '').trim() || it.best_timing;
          const stock = sheet.querySelector('#sp-stock').value.trim(); const thr = sheet.querySelector('#sp-threshold').value.trim();
          sup[member].push({ id: uid('sup'), db_id: it.id, name, dose, timing, stock_left: stock ? Number(stock) : null, refill_threshold: thr ? Number(thr) : null, stock_unit: (sheet.querySelector('#sp-unit').value || '').trim() || '정', taken_dates: [], memo: null });
          s.save('supp-add'); closeSheet(true); toast(`${label}에게 [${name}] 추가했어요`);
        }
      });
    },
  });
}
