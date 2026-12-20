// 공통 유틸 — 날짜(KST 기준), 금액 포맷, DOM/파일 도우미
export const APP_VERSION = '1.1.0';

// ── 대칭 호칭 — 고정 '본인/아내' 없이 설정한 표시 이름을 모든 화면에서 사용 ──
export const DEFAULT_MEMBER_NAMES = { me: 'A', wife: 'B', shared: '공동' };
export function memberName(profile, member) {
  if (member === 'me') return ((profile && profile.display_name_me) || '').trim() || DEFAULT_MEMBER_NAMES.me;
  if (member === 'wife') return ((profile && profile.display_name_wife) || '').trim() || DEFAULT_MEMBER_NAMES.wife;
  return DEFAULT_MEMBER_NAMES.shared;
}
export function memberInitial(profile, member) {
  const n = memberName(profile, member);
  return n.slice(0, 1).toUpperCase();
}
export function ownerName(state, owner) { return memberName(state && state.profile, owner); }
export const KST_OFFSET_MS = 9 * 3600 * 1000;

export function todayKST() {
  return new Date(Date.now() + KST_OFFSET_MS).toISOString().slice(0, 10);
}
export function nowKST() {
  return new Date(Date.now() + KST_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 16);
}
export function monthOf(dateStr) { return (dateStr || '').slice(0, 7); }
export function currentMonthKST() { return todayKST().slice(0, 7); }

export function parseDate(s) {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return isNaN(d.getTime()) ? null : d;
}
export function fmtDateUTC(d) { return d.toISOString().slice(0, 10); }
export function addDays(dateStr, n) {
  const d = parseDate(dateStr);
  if (!d) return null;
  d.setUTCDate(d.getUTCDate() + n);
  return fmtDateUTC(d);
}
export function diffDays(fromStr, toStr) {
  const a = parseDate(fromStr), b = parseDate(toStr);
  if (!a || !b) return null;
  return Math.round((b - a) / 86400000);
}
export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function addMonths(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const last = daysInMonth(y, m);
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}`, days: last };
}
export function weekdayKR(dateStr) {
  const d = parseDate(dateStr);
  return d ? ['일', '월', '화', '수', '목', '금', '토'][d.getUTCDay()] : '';
}
export function prettyDate(dateStr, withWeekday = true) {
  const d = parseDate(dateStr);
  if (!d) return '미입력';
  const s = `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
  return withWeekday ? `${s} (${weekdayKR(dateStr)})` : s;
}
export function ageFromBirth(birth, today) {
  const b = parseDate(birth), t = parseDate(today || todayKST());
  if (!b || !t) return null;
  let age = t.getUTCFullYear() - b.getUTCFullYear();
  const md = (t.getUTCMonth() - b.getUTCMonth()) || (t.getUTCDate() - b.getUTCDate());
  if (md < 0) age--;
  return age;
}
export function monthsUntil(fromStr, toStr) {
  const a = parseDate(fromStr), b = parseDate(toStr);
  if (!a || !b) return null;
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
}

export function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function fmtWon(n) {
  if (n == null || isNaN(Number(n))) return '미확인';
  return `${Math.round(Number(n)).toLocaleString('ko-KR')}원`;
}
export function fmtWonPlain(n) {
  if (n == null || isNaN(Number(n))) return '미확인';
  return Math.round(Number(n)).toLocaleString('ko-KR');
}
export function fmtMan(n) {
  if (n == null || isNaN(Number(n))) return '미확인';
  const v = Math.round(Number(n) / 1000) / 10; // 만 단위, 소수 1자리
  const s = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return `${s}만`;
}
export function fmtSignedMan(n) {
  if (n == null || isNaN(Number(n))) return '확인 필요';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${sign}${fmtMan(Math.abs(n))}`;
}
// 배분표 우측 "잔액" 표시 — 양수 잉여는 +, 부족(음수)은 − 부호를 그대로 보존한다.
export function balanceLabel(n) {
  if (n == null || isNaN(Number(n))) return '잔액 확인 필요';
  const v = Math.round(Number(n));
  return `잔액 ${fmtSignedMan(v)}`;
}
export function fmtCellAmount(n) { // 달력 칸용: 만 단위 축약
  if (n == null || isNaN(Number(n))) return '';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '+';
  if (abs >= 10000) {
    const v = Math.round(abs / 1000) / 10;
    return `${sign}${Number.isInteger(v) ? v : v.toFixed(1)}만`;
  }
  return `${sign}${abs.toLocaleString('ko-KR')}`;
}
export function fmtPct(n, digits = 0) {
  if (n == null || isNaN(Number(n))) return '—';
  return `${Number(n).toFixed(digits)}%`;
}
export function fmtQty(n, unit) {
  if (n == null || isNaN(Number(n))) return unit ? `미입력` : '미입력';
  const v = Math.round(Number(n) * 10) / 10;
  return `${v}${unit ? ' ' + unit : ''}`;
}

export function ddayInfo(dateStr, today) {
  if (!dateStr) return null;
  const t = today || todayKST();
  const d = diffDays(t, dateStr);
  if (d == null) return null;
  let label, tone;
  if (d === 0) { label = 'D-day'; tone = 'danger'; }
  else if (d > 0 && d <= 7) { label = `D-${d}`; tone = d <= 3 ? 'danger' : 'warn'; }
  else if (d > 7) { label = `D-${d}`; tone = 'muted'; }
  else if (d === -1) { label = '어제 지남'; tone = 'danger'; }
  else { label = `${Math.abs(d)}일 지남`; tone = 'danger'; }
  return { days: d, label, tone };
}
export function ddayChip(dateStr, today) {
  const info = ddayInfo(dateStr, today);
  if (!info) return `<span class="chip-unknown">미확인</span>`;
  return `<span class="dday tone-${info.tone}">${esc(info.label)}</span>`;
}
export function badge(text, tone = 'muted', extra = '') {
  return `<span class="badge tone-${tone} ${extra}">${esc(text)}</span>`;
}

export async function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function downloadText(filename, text, mime = 'application/json') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}
export function readFileDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
// 프로필 사진: 정사각 중앙 크롭 → 512px → WebP q80 (Canvas 재인코딩으로 EXIF 자동 제거)
export async function processImageSquare(file, size = 512, quality = 0.8) {
  const dataUrl = await readFileDataURL(file);
  const img = await new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = dataUrl;
  });
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  try {
    return canvas.toDataURL('image/webp', quality);
  } catch (e) {
    return canvas.toDataURL('image/jpeg', quality);
  }
}

// 히어로(커버) 사진: 비율 유지 → 최대 720px → WebP q82 (로컬 저장 전용 · 외부 업로드 없음)
export async function processImageCover(file, maxW = 720, maxH = 720, quality = 0.82) {
  const dataUrl = await readFileDataURL(file);
  const img = await new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('이미지를 읽지 못했어요'));
    im.src = dataUrl;
  });
  const ratio = Math.min(1, maxW / img.width, maxH / img.height);
  const w = Math.max(1, Math.round(img.width * ratio));
  const h = Math.max(1, Math.round(img.height * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  try {
    return canvas.toDataURL('image/webp', quality);
  } catch (e) {
    return canvas.toDataURL('image/jpeg', quality);
  }
}

export function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

// ── 냉장고 개봉 후 소비기한 단축 (일반 권장 기준 · 제품 표시 우선) ──
export function openedShelfDaysFor(name) {
  const n = String(name || '');
  if (/멸균우유|일반우유|우유|두유/.test(n)) return 3;
  if (/요거트/.test(n)) return 5;
  if (/통조림|캔/.test(n)) return 2;
  if (/소스|양념|고추장|쌈장|쯔유|간장|식초|들기름|참기름|오일/.test(n)) return null; // 원래 소비기한 유지(사용자 설정 가능)
  return null;
}
export function fridgeEffectiveExpiry(f) {
  if (!f) return null;
  if (!f.opened_at) return f.expires_on || null;
  const days = f.opened_shelf_days != null && f.opened_shelf_days !== '' ? Number(f.opened_shelf_days) : openedShelfDaysFor(f.name);
  if (!days) return f.expires_on || null;
  const byOpen = addDays(f.opened_at, days);
  if (!byOpen) return f.expires_on || null;
  if (!f.expires_on) return byOpen;
  return byOpen < f.expires_on ? byOpen : f.expires_on;
}
export function numOrNull(v) {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? null : n;
}
export function textOrNull(v) {
  const s = String(v == null ? '' : v).trim();
  return s === '' ? null : s;
}
