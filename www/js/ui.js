// 시트(바텀시트/모달)·토스트·확인 시트 공통 UI
import { esc } from './util.js';

let sheetState = null;

export function isSheetOpen() { return !!sheetState; }
export function getSheetEl() { return sheetState ? sheetState.backdrop : null; }

export function openSheet({ title = '', html = '', foot = '', onMount = null, wide = false, dirty = null, id = '' }) {
  closeSheet(true);
  const root = document.getElementById('sheet-root');
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  backdrop.innerHTML = `
    <div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" ${id ? `id="${esc(id)}" data-sheet-id="${esc(id)}"` : ''}>
      <div class="sheet-head"><h3 class="sheet-title">${esc(title)}</h3><button class="sheet-x" type="button" data-sheet-close aria-label="닫기">✕</button></div>
      <div class="sheet-body">${html}</div>
      ${foot ? `<div class="sheet-foot">${foot}</div>` : ''}
    </div>`;
  root.appendChild(backdrop);
  sheetState = { backdrop, dirty, title };
  document.body.style.overflow = 'hidden';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      if (sheetState && sheetState.dirty && sheetState.dirty()) { toast('입력 중인 내용이 사라져요 — 저장하거나 ✕로 닫아 주세요'); return; }
      closeSheet();
    }
  });
  backdrop.querySelector('[data-sheet-close]').addEventListener('click', () => {
    if (sheetState && sheetState.dirty && sheetState.dirty()) {
      toast('입력 중인 내용이 사라질 수 있어요', { action: '그냥 닫기', onAction: () => closeSheet(true) });
      return;
    }
    closeSheet();
  });
  if (onMount) { try { onMount(backdrop.querySelector('.sheet'), backdrop); } catch (e) { console.error(e); } }
  return backdrop;
}

export function closeSheet(force = false) {
  if (!sheetState) return;
  if (!force && sheetState.dirty && sheetState.dirty()) { return; }
  try { sheetState.backdrop.remove(); } catch (e) {}
  sheetState = null;
  document.body.style.overflow = '';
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
    title, html, foot,
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      const ok = sheet.querySelector('[data-ok]');
      let busy = false;
      ok.addEventListener('click', async () => {
        if (busy) return; busy = true; ok.disabled = true;
        try { await onConfirm(); closeSheet(true); } catch (e) { console.error(e); toast('처리 중 문제가 생겼어요'); busy = false; ok.disabled = false; }
      });
    },
  });
}
