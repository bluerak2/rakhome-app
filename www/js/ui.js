// 시트(바텀시트/모달)·토스트·확인 시트 공통 UI
import { esc } from './util.js';

// 시트는 스택으로 쌓인다. 보통 시트는 이전 시트를 교체하지만, 수정 시트 위에 뜨는
// 삭제 확인(confirmSheet)처럼 nested:true로 열린 시트는 위에 쌓여 취소 시 아래 시트를 남긴다.
const sheetStack = [];
// v1.2.12: 시트를 교체해 들어갈 때(더보기 → 항목 → 상세 등) 직전 시트 옵션을 기억해 두고
// 시트 헤더 왼쪽 '‹' 로 바로 돌아갈 수 있게 한다(메모리 내 최대 4단계 · 탭 전환 시 초기화).
let sheetHistory = [];
const MAX_SHEET_HISTORY = 4;

function dropAllSheets() {
  const count = sheetStack.length;
  for (let i = 0; i < count; i++) {
    const s = sheetStack.pop();
    try { s.backdrop.remove(); } catch (e) {}
  }
  document.body.style.overflow = '';
}

export function isSheetOpen() { return sheetStack.length > 0; }
export function getSheetEl() { return sheetStack.length ? sheetStack[sheetStack.length - 1].backdrop : null; }
export function sheetCanGoBack() { return sheetHistory.length > 0; }
export function resetSheetHistory() { sheetHistory = []; }

export function openSheet({ title = '', html = '', foot = '', onMount = null, wide = false, dirty = null, id = '', nested = false, __fromBack = false }) {
  if (!nested) {
    if (sheetStack.length) {
      // 직전 시트를 '뒤로' 기록에 남긴다(뒤로 복원으로 다시 열 때는 남기지 않음).
      if (!__fromBack) {
        const top = sheetStack[sheetStack.length - 1];
        // 같은 시트(같은 id 또는 같은 제목·내용)를 다시 여는 것은 새로고침으로 본다 — 스택에 자신을 쌓지 않음
        const sameSheet = !!(top && top.opts && ((id && top.opts.id && id === top.opts.id) || (top.opts.title === title && top.opts.html === html)));
        if (top && top.opts && !sameSheet) {
          sheetHistory.push(top.opts);
          if (sheetHistory.length > MAX_SHEET_HISTORY) sheetHistory.shift();
        }
      }
      dropAllSheets();
    } else if (!__fromBack) {
      sheetHistory = []; // 탭에서 새로 연 시트 — 이전 기록은 남기지 않는다
    }
  }
  const root = document.getElementById('sheet-root');
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  const backBtn = (!nested && sheetHistory.length) ? `<button class="sheet-back" type="button" data-sheet-back aria-label="뒤로" title="뒤로">‹</button>` : '';
  backdrop.innerHTML = `
    <div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" ${id ? `id="${esc(id)}" data-sheet-id="${esc(id)}"` : ''}>
      <div class="sheet-head">${backBtn}<h3 class="sheet-title">${esc(title)}</h3><button class="sheet-x" type="button" data-sheet-close aria-label="닫기">✕</button></div>
      <div class="sheet-body">${html}</div>
      ${foot ? `<div class="sheet-foot">${foot}</div>` : ''}
    </div>`;
  root.appendChild(backdrop);
  sheetStack.push({ backdrop, title, opts: { title, html, foot, onMount, wide, dirty, id, nested } });
  document.body.style.overflow = 'hidden';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeSheet();
  });
  backdrop.querySelector('[data-sheet-close]').addEventListener('click', () => closeSheet());
  const backEl = backdrop.querySelector('[data-sheet-back]');
  if (backEl) backEl.addEventListener('click', () => goBackSheet());
  if (onMount) { try { onMount(backdrop.querySelector('.sheet'), backdrop); } catch (e) { console.error(e); } }
  return backdrop;
}

function goBackSheet() {
  const prev = sheetHistory.pop();
  dropAllSheets();
  if (prev) openSheet({ ...prev, __fromBack: true });
  else closeSheet(true);
}

export function closeSheet(all = false) {
  // 시트는 취소·✕·바깥 터치·Escape 어느 쪽이든 한 번에 바로 닫는다(닫힘 확인 안내 없음).
  // all=true(저장·탭 이동 등)는 겹쳐 있는 시트까지 모두 닫는다. 기본은 맨 위 한 장만 닫는다.
  if (!sheetStack.length) { if (all) sheetHistory = []; return; }
  const count = all ? sheetStack.length : 1;
  for (let i = 0; i < count; i++) {
    const s = sheetStack.pop();
    try { s.backdrop.remove(); } catch (e) {}
  }
  document.body.style.overflow = sheetStack.length ? 'hidden' : '';
  if (all || !sheetStack.length) sheetHistory = [];
}
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetStack.length) closeSheet(); });
}

// 토스트는 항상 최신 1개만 — 연속 액션 시 이전 토스트를 즉시 교체한다.
let toastTimer = null;
export function toast(message, { action = null, onAction = null, duration = 3600 } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  root.querySelectorAll('.toast').forEach(n => { try { n.remove(); } catch (e) {} });
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="toast-msg">${esc(message)}</span>${action ? `<button class="toast-btn" type="button">${esc(action)}</button>` : ''}`;
  root.appendChild(el);
  toastTimer = setTimeout(() => { el.remove(); toastTimer = null; }, duration);
  if (action) {
    el.querySelector('.toast-btn').addEventListener('click', () => {
      if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
      el.remove();
      if (onAction) onAction();
    });
  }
}
export function clearToasts() {
  const root = document.getElementById('toast-root');
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  if (root) root.querySelectorAll('.toast').forEach(n => { try { n.remove(); } catch (e) {} });
}

export function confirmSheet({ title, lines = [], confirmText = '적용', cancelText = '취소', onConfirm, tone = 'primary' }) {
  const html = `<div class="stack">${lines.map(l => `<div class="card soft tight" style="font-size:13.5px;font-weight:600">${l}</div>`).join('')}</div>`;
  const foot = `<button class="btn ghost" type="button" data-cancel>${esc(cancelText)}</button><button class="btn ${tone}" type="button" data-ok>${esc(confirmText)}</button>`;
  openSheet({
    title, html, foot, nested: true,
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet());
      const ok = sheet.querySelector('[data-ok]');
      let busy = false;
      ok.addEventListener('click', async () => {
        if (busy) return; busy = true; ok.disabled = true;
        try { await onConfirm(); closeSheet(true); } catch (e) { console.error(e); toast('처리 중 문제가 생겼어요'); busy = false; ok.disabled = false; }
      });
    },
  });
}
