// 락홈 v1.2.0 — 네이티브 회색 팝업 대신 앱 테마에 맞는 커스텀 선택 시트 · 달력 시트
// <select> 요소는 DOM에 그대로 두고 클릭만 가로채 시트로 띄운다 → 기존 .value·change 핸들러·테스트 그대로 동작.
import { esc, todayKST, isValidDateStr } from './util.js';
import { openSheet, closeSheet } from './ui.js';
import { iconSvg } from './icons.js';

function store() { return window.__rakhome && window.__rakhome.store; }
function pad2(n) { return String(n).padStart(2, '0'); }
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

// ── 커스텀 선택 시트 (<select> 대체) ───────────────────────────
export function openSelectSheet(sel) {
  if (!sel || sel.disabled) return;
  const opts = [...sel.options].map((o, i) => ({ i, label: (o.textContent || '').trim() || ' ', disabled: !!o.disabled, sel: o.selected }));
  if (!opts.length) return;
  let title = '선택';
  try {
    if (sel.id) { const lb = document.querySelector(`label[for="${sel.id}"]`); if (lb && lb.textContent.trim()) title = lb.textContent.trim(); }
    if (title === '선택' && sel.getAttribute('aria-label')) title = sel.getAttribute('aria-label');
  } catch (e) {}
  const html = `<div class="pick-list" role="listbox" aria-label="${esc(title)}">${opts.map(o => `<button type="button" class="pick-row${o.sel ? ' active' : ''}" role="option" aria-selected="${o.sel ? 'true' : 'false'}" data-pick-index="${o.i}"${o.disabled ? ' disabled' : ''}><span class="pick-label">${esc(o.label)}</span>${o.sel ? '<span class="pick-check" aria-hidden="true">✓</span>' : ''}</button>`).join('')}</div>`;
  openSheet({
    title, html, nested: true, wide: false, id: 'rk-select-sheet',
    onMount(sheet) {
      sheet.addEventListener('click', (e) => {
        const row = e.target.closest('[data-pick-index]');
        if (!row) return;
        const idx = Number(row.dataset.pickIndex);
        const opt = sel.options[idx];
        if (!opt || opt.disabled) return;
        try { sel.selectedIndex = idx; } catch (er) {}
        closeSheet(); // 이 선택 시트만 닫는다(아래 시트 유지)
        try { sel.dispatchEvent(new Event('input', { bubbles: true })); } catch (er) {}
        try { sel.dispatchEvent(new Event('change', { bubbles: true })); } catch (er) {}
      });
    },
  });
}

function shouldEnhanceSelect(sel) {
  return !!(sel && sel.tagName === 'SELECT' && !sel.disabled && !sel.multiple && (!sel.size || sel.size <= 1) && sel.dataset.nativeSelect !== '1');
}
let _lastSelOpen = { el: null, t: 0 };
function onSelectActivate(e) {
  const sel = e.target && e.target.closest ? e.target.closest('select') : null;
  if (!shouldEnhanceSelect(sel)) return;
  if (e.type === 'keydown') {
    if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  }
  if (e.type === 'click' && _lastSelOpen.el === sel && Date.now() - _lastSelOpen.t < 600) {
    e.preventDefault(); e.stopPropagation(); return;
  }
  e.preventDefault();
  e.stopPropagation();
  _lastSelOpen = { el: sel, t: Date.now() };
  openSelectSheet(sel);
}

// ── 커스텀 달력 시트 (📅 버튼 대체) ───────────────────────────
export function openDatePickerSheet(textInput) {
  if (!textInput) return;
  const mode = textInput.dataset.dateInput === 'month' ? 'month' : 'date';
  const today = todayKST();
  const cur = String(textInput.value || '').trim();
  const valid = isValidDateStr(cur, mode) ? cur : '';
  let viewY = valid ? Number(valid.slice(0, 4)) : Number(today.slice(0, 4));
  let viewM = valid ? Number(valid.slice(5, 7)) : Number(today.slice(5, 7));
  let selDate = valid && mode === 'date' ? valid : '';
  let weekStart = 'sun';
  try { const st = store(); weekStart = (st && st.state && st.state.settings && st.state.settings.week_start) || 'sun'; } catch (e) {}
  const wd = weekStart === 'mon' ? ['월', '화', '수', '목', '금', '토', '일'] : ['일', '월', '화', '수', '목', '금', '토'];

  const gridHTML = () => {
    const firstDow = new Date(Date.UTC(viewY, viewM - 1, 1)).getUTCDay();
    const offsetRaw = weekStart === 'mon' ? (firstDow + 6) % 7 : firstDow;
    const dim = daysInMonth(viewY, viewM);
    const prevM = viewM === 1 ? 12 : viewM - 1, prevY = viewM === 1 ? viewY - 1 : viewY;
    const prevDim = daysInMonth(prevY, prevM);
    const nextM = viewM === 12 ? 1 : viewM + 1, nextY = viewM === 12 ? viewY + 1 : viewY;
    const cells = [];
    for (let i = offsetRaw - 1; i >= 0; i--) cells.push({ d: prevDim - i, y: prevY, m: prevM, other: true });
    for (let d = 1; d <= dim; d++) cells.push({ d, y: viewY, m: viewM, other: false });
    const trail = (7 - (cells.length % 7)) % 7;
    for (let d = 1; d <= trail; d++) cells.push({ d, y: nextY, m: nextM, other: true });
    const dayBtn = (c) => {
      const iso = `${c.y}-${pad2(c.m)}-${pad2(c.d)}`;
      const cls = ['dp-day'];
      if (c.other) cls.push('other');
      if (iso === today) cls.push('today');
      if (iso === selDate) cls.push('sel');
      const dow = new Date(Date.UTC(c.y, c.m - 1, c.d)).getUTCDay();
      if (dow === 0) cls.push('sun'); else if (dow === 6) cls.push('sat');
      return `<button type="button" class="${cls.join(' ')}" data-dp-day="${iso}" aria-label="${c.y}년 ${c.m}월 ${c.d}일${iso === today ? ' (오늘)' : ''}"${iso === selDate ? ' aria-pressed="true"' : ''}>${c.d}</button>`;
    };
    return `<div class="dp-grid dp-week">${wd.map((w, i) => `<div class="dp-wd${(weekStart === 'sun' && i === 0) || (weekStart === 'mon' && i === 6) ? ' sun' : ((weekStart === 'sun' && i === 6) || (weekStart === 'mon' && i === 5)) ? ' sat' : ''}">${w}</div>`).join('')}</div>
      <div class="dp-grid">${cells.map(dayBtn).join('')}</div>`;
  };

  const monthOpts = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}"${viewM === i + 1 ? ' selected' : ''}>${i + 1}월</option>`).join('');
  const html = `<div class="stack dp-wrap">
    <div class="dp-top">
      <button type="button" class="btn ghost sq dp-nav" data-dp-nav="pm" aria-label="이전 달">${iconSvg('chevron-left', 18)}</button>
      <div class="dp-title" id="dp-title">${viewY}년 ${viewM}월</div>
      <button type="button" class="btn ghost sq dp-nav" data-dp-nav="nm" aria-label="다음 달">${iconSvg('chevron-right', 18)}</button>
    </div>
    <div class="row" style="gap:6px;align-items:flex-end">
      <div class="field" style="flex:0 0 104px"><label for="dp-year-input">연도</label><input class="input" id="dp-year-input" inputmode="numeric" maxlength="4" value="${viewY}" autocomplete="off" aria-label="연도 입력"></div>
      <div class="field grow"><label for="dp-month-sel">월</label><select class="input" id="dp-month-sel">${monthOpts}</select></div>
    </div>
    <div id="dp-grid-wrap" class="mt4">${gridHTML()}</div>
    <div class="row between mt4" style="gap:6px">
      <button type="button" class="btn soft sq grow" data-dp-today>오늘</button>
      ${mode === 'month' ? '<button type="button" class="btn primary sq grow" data-dp-apply>이 달 선택</button>' : ''}
      <button type="button" class="btn ghost sq" data-dp-clear>비우기</button>
    </div>
  </div>`;

  const apply = (value) => {
    textInput.value = value || '';
    textInput.dataset.touched = '1';
    // util.js 의 캡처 input 핸들러가 형식·유효성·.date-native 동기화·change 이벤트를 그대로 처리한다
    textInput.dispatchEvent(new Event('input', { bubbles: true }));
  };

  openSheet({
    title: mode === 'month' ? '연월 선택' : '날짜 선택', html, nested: true, wide: false, id: 'rk-date-picker',
    onMount(sheet) {
      const title = sheet.querySelector('#dp-title');
      const yInput = sheet.querySelector('#dp-year-input');
      const mSel = sheet.querySelector('#dp-month-sel');
      const gridWrap = sheet.querySelector('#dp-grid-wrap');
      const syncHeader = (skipYearInput = false) => {
        title.textContent = `${viewY}년 ${viewM}월`;
        if (!skipYearInput && yInput && document.activeElement !== yInput) yInput.value = String(viewY);
        if (mSel && Number(mSel.value) !== viewM) mSel.value = String(viewM);
      };
      const refreshGrid = (skipYearInput = false) => { gridWrap.innerHTML = gridHTML(); syncHeader(skipYearInput); };

      sheet.addEventListener('click', (e) => {
        const nav = e.target.closest('[data-dp-nav]');
        if (nav) {
          const k = nav.dataset.dpNav;
          if (k === 'pm') { viewM -= 1; if (viewM < 1) { viewM = 12; viewY -= 1; } }
          else { viewM += 1; if (viewM > 12) { viewM = 1; viewY += 1; } }
          refreshGrid(); return;
        }
        const day = e.target.closest('[data-dp-day]');
        if (day) {
          const iso = day.dataset.dpDay;
          if (mode === 'month') { apply(iso.slice(0, 7)); closeSheet(); return; }
          apply(iso); closeSheet(); return;
        }
        if (e.target.closest('[data-dp-today]')) {
          apply(mode === 'month' ? today.slice(0, 7) : today); closeSheet(); return;
        }
        if (e.target.closest('[data-dp-apply]')) { apply(`${viewY}-${pad2(viewM)}`); closeSheet(); return; }
        if (e.target.closest('[data-dp-clear]')) { apply(''); closeSheet(); return; }
      });
      sheet.addEventListener('input', (e) => {
        if (e.target.id !== 'dp-year-input') return;
        const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
        if (digits !== e.target.value) e.target.value = digits;
        if (digits.length === 4) {
          const y = Number(digits);
          if (y >= 1900 && y <= 2100) { viewY = y; refreshGrid(true); }
        }
      });
      sheet.addEventListener('change', (e) => {
        if (e.target.id === 'dp-month-sel') { viewM = Number(e.target.value) || viewM; refreshGrid(); }
        else if (e.target.id === 'dp-year-input') {
          const y = Number(e.target.value.replace(/\D/g, ''));
          if (y >= 1900 && y <= 2100) { viewY = y; refreshGrid(); }
        }
      });
    },
  });
}

let _installed = false;
export function installPickers() {
  if (_installed || typeof document === 'undefined') return;
  _installed = true;
  ['mousedown', 'click', 'keydown'].forEach(t => document.addEventListener(t, onSelectActivate, true));
  document.addEventListener('click', (e) => {
    if (!e.target || !e.target.closest) return;
    const nat = e.target.closest('.date-native');
    if (!nat) return;
    e.preventDefault(); e.stopPropagation();
    const id = nat.dataset.dateNative;
    const text = (id && document.getElementById(id)) || (nat.closest('.date-input') || { querySelector: () => null }).querySelector('[data-date-input]');
    if (text) openDatePickerSheet(text);
  }, true);
  document.addEventListener('click', (e) => {
    if (!e.target || !e.target.closest) return;
    const pick = e.target.closest('.date-pick');
    if (!pick) return;
    e.preventDefault(); e.stopPropagation();
    const wrap = pick.closest('.date-input');
    const text = wrap && wrap.querySelector('[data-date-input]');
    if (text) openDatePickerSheet(text);
  }, true);
}
