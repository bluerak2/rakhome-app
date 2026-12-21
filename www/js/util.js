// 공통 유틸 — 날짜(KST 기준), 금액 포맷, DOM/파일 도우미
import { iconSvg } from './icons.js';
export const APP_VERSION = '1.2.10';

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
// v1.2.8 — 연속(다일) 일정: 종료일(endDate)까지 며칠짜리인지 · 그 날짜가 기간 안에 있는지
export function eventEndDate(ev) {
  if (!ev || !ev.date) return null;
  return (ev.endDate && ev.endDate > ev.date) ? ev.endDate : ev.date;
}
export function eventSpanDays(ev) {
  if (!ev || !ev.date) return 1;
  const d = diffDays(ev.date, eventEndDate(ev));
  return d != null && d >= 0 ? d + 1 : 1;
}
export function eventCovers(ev, date) {
  if (!ev || !ev.date || !date) return false;
  return date >= ev.date && date <= eventEndDate(ev);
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

// Android APK WebView는 <a download>로 파일을 저장하지 못한다. 네이티브 저장 다리가 있으면
// (window.RakHomeSave.saveBase64 → MediaStore Downloads/RakHome 또는 공유 시트) 그쪽으로 보내고 결과를 돌려준다.
export function saveBase64Native(filename, mime, base64) {
  if (typeof window === 'undefined' || !window.RakHomeSave || typeof window.RakHomeSave.saveBase64 !== 'function') return null;
  try { return String(window.RakHomeSave.saveBase64(filename, mime, base64) || ''); } catch (e) { return 'err:' + (e && e.message ? e.message : e); }
}
export function nativeSaveMessage(result, filename) {
  if (!result) return null;
  if (result.indexOf('err:') === 0) return '파일로 저장하지 못했어요';
  if (result === 'share') return '공유 창을 열었어요 — 저장할 곳을 골라 주세요';
  return `${result}에 저장했어요`;
}
export function textToBase64(text) {
  const bytes = new TextEncoder().encode(String(text == null ? '' : text));
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
}
export function downloadText(filename, text, mime = 'application/json') {
  // Android APK: 네이티브 저장 다리 우선
  const nativeRes = saveBase64Native(filename, mime, textToBase64(text));
  if (nativeRes !== null) return { ok: nativeRes.indexOf('err:') !== 0, android: true, result: nativeRes, filename, message: nativeSaveMessage(nativeRes, filename) };
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { ok: true, android: false, filename, message: null };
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
    try {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(r.error || new Error('파일을 읽지 못했어요'));
      r.onabort = () => reject(r.error || new Error('파일 읽기가 취소됐어요'));
      r.readAsDataURL(file);
    } catch (e) { reject(e); }
  });
}

// ── 사진 처리(Android WebView 대응) ───────────────────────────────
// 기기 사진 고르개(content://)는 파일 타입이 비어 있거나, 이미지 해독·WebP 변환 중 한 단계가
// 실패할 수 있다. 타입이 비어 있으면 앞 16바이트만으로 형식을 확인해 Blob에 형식을 입히고,
// ① blob URL → ② createImageBitmap → ③ data URL(작은 파일만) 순으로 넘어간다.
// Base64 변환은 메모리를 크게 쓰므로 큰 사진에는 쓰지 않는다(OOM 방지).
const PHOTO_MAX_BYTES = 25 * 1024 * 1024;
const PHOTO_BASE64_MAX = 12 * 1024 * 1024;
const PHOTO_MAX_PIXELS = 60 * 1000 * 1000; // 6000만 화소 초과 해상도는 메모리 보호를 위해 거절
function photoError(code) { const e = new Error(code); e.code = code; return e; }
export function photoErrorMessage(err) {
  const code = err && err.code;
  if (code === 'too_large') return '사진 용량이 너무 커요 — 다른 사진이나 JPG로 줄여서 다시 시도해 주세요';
  if (code === 'unsupported' || code === 'heic') return '이 사진 형식은 열 수 없어요 — 아이폰 HEIC 사진은 JPG로 바꿔 다시 골라 주세요';
  if (code === 'encode_failed') return '사진을 저장할 수 있게 변환하지 못했어요 — 다른 사진으로 시도해 주세요';
  return '사진을 처리하지 못했어요 — JPG 사진으로 다시 골라 주세요';
}
export function isLikelyImageFile(file) {
  if (!file) return false;
  const t = String(file.type || '').toLowerCase();
  if (t.indexOf('image/') === 0) return true;
  const n = String(file.name || '').toLowerCase();
  if (/\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/.test(n)) return true;
  return t === '' || t === 'application/octet-stream'; // Android 사진 고르개는 type이 빈 문자열·octet-stream일 때가 있어 일단 시도한다
}
function sniffImageMime(b) {
  if (!b || b.length < 12) return '';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b[0] === 0x42 && b[1] === 0x4D) return 'image/bmp';
  let head = '';
  for (let i = 4; i < 12 && i < b.length; i++) head += String.fromCharCode(b[i]);
  if (head.indexOf('ftypavif') === 0) return 'image/avif';
  if (head.indexOf('ftypheic') === 0 || head.indexOf('ftypheix') === 0 || head.indexOf('ftyphevc') === 0 || head.indexOf('ftypmif1') === 0 || head.indexOf('ftypmsf1') === 0) return 'image/heic';
  return '';
}
async function sniffFileMime(file) {
  try {
    if (!file || typeof file.slice !== 'function' || typeof file.arrayBuffer !== 'function') return '';
    const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    return sniffImageMime(b);
  } catch (e) { return ''; }
}
async function fileBytesToDataURL(file, mimeOverride) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('arrayBuffer 없음');
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
  const mime0 = String(mimeOverride || file.type || '').toLowerCase();
  const mime = (mime0 && mime0 !== 'application/octet-stream') ? (mimeOverride || file.type) : (sniffImageMime(buf) || mimeOverride || file.type || 'application/octet-stream');
  return `data:${mime};base64,${btoa(bin)}`;
}
function loadImageSrc(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('이미지를 읽지 못했어요'));
    im.src = src;
  });
}
async function decodeImageFile(file) {
  if (!file) throw photoError('unsupported');
  if (file.size && file.size > PHOTO_MAX_BYTES) throw photoError('too_large');
  const t0 = String(file.type || '').toLowerCase();
  const weakType = !t0 || t0 === 'application/octet-stream';
  // 타입이 비어 있으면 앞 16바이트만 읽어 진짜 그림 형식을 확인하고, 그 형식으로 Blob을 다시 감싼다.
  const realType = weakType ? await sniffFileMime(file) : t0;
  if (realType === 'image/heic' || realType === 'image/heif') throw photoError('heic');
  let srcBlob = file;
  if (weakType && realType) { try { srcBlob = new Blob([file], { type: realType }); } catch (e) { srcBlob = file; } }
  // 1차: blob URL — 메모리 효율이 좋아 큰 사진도 base64를 만들지 않는다
  try {
    const objUrl = URL.createObjectURL(srcBlob);
    try { return await loadImageSrc(objUrl); }
    finally { setTimeout(() => { try { URL.revokeObjectURL(objUrl); } catch (e) {} }, 1500); }
  } catch (e) {}
  // 2차: createImageBitmap (EXIF 방향 반영 시도 → 기본)
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(srcBlob, { imageOrientation: 'from-image' }); } catch (e) {}
    try { return await createImageBitmap(srcBlob); } catch (e) {}
  }
  // 3차: data URL — 작은 파일만 시도(OOM 방지)
  if (file.size && file.size > PHOTO_BASE64_MAX) throw photoError('too_large');
  let dataUrl = null;
  if (!weakType) { try { dataUrl = await readFileDataURL(file); } catch (e) {} }
  if (!dataUrl) { try { dataUrl = await fileBytesToDataURL(file, realType); } catch (e) {} }
  if (dataUrl) { try { return await loadImageSrc(dataUrl); } catch (e) {} }
  throw photoError('unsupported');
}
function imgSize(img) {
  const w = Number(img && (img.naturalWidth || img.width)) || 0;
  const h = Number(img && (img.naturalHeight || img.height)) || 0;
  return { w, h };
}
function canvasDataUrl(canvas, quality) {
  // WebP를 지원하지 않는 환경은 toDataURL('image/webp')가 조용히 PNG를 돌려준다.
  // 받은 데이터의 MIME이 요청한 형식과 같은지 확인해야 JPEG(용량 작음)로 제대로 넘어간다.
  const tries = [['image/webp', quality], ['image/jpeg', quality], ['image/png', null]];
  for (const [mime, q] of tries) {
    try {
      const url = q != null ? canvas.toDataURL(mime, q) : canvas.toDataURL(mime);
      if (url && url.startsWith('data:' + mime)) return url;
    } catch (e) {}
  }
  throw photoError('encode_failed');
}
function releaseImg(img) { if (img && typeof img.close === 'function') { try { img.close(); } catch (e) {} } }

// 프로필 사진: 정사각 중앙 크롭 → size px → WebP q80 (Canvas 재인코딩으로 EXIF 자동 제거)
export async function processImageSquare(file, size = 512, quality = 0.8) {
  const img = await decodeImageFile(file);
  const { w, h } = imgSize(img);
  if (!w || !h) { releaseImg(img); throw photoError('unsupported'); }
  if (w * h > PHOTO_MAX_PIXELS) { releaseImg(img); throw photoError('too_large'); }
  const side = Math.min(w, h);
  const out = Math.max(16, Math.round(Number(size) || 512));
  const canvas = document.createElement('canvas');
  canvas.width = out; canvas.height = out;
  const ctx = canvas.getContext('2d');
  if (!ctx) { releaseImg(img); throw photoError('encode_failed'); }
  ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, out, out);
  releaseImg(img);
  return canvasDataUrl(canvas, quality);
}

// 히어로(커버) 사진: 비율 유지 → 최대 720px → WebP q82 (로컬 저장 전용 · 외부 업로드 없음)
export async function processImageCover(file, maxW = 720, maxH = 720, quality = 0.82) {
  const img = await decodeImageFile(file);
  const { w: iw, h: ih } = imgSize(img);
  if (!iw || !ih) { releaseImg(img); throw photoError('unsupported'); }
  if (iw * ih > PHOTO_MAX_PIXELS) { releaseImg(img); throw photoError('too_large'); }
  const ratio = Math.min(1, maxW / iw, maxH / ih);
  const w = Math.max(1, Math.round(iw * ratio));
  const h = Math.max(1, Math.round(ih * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) { releaseImg(img); throw photoError('encode_failed'); }
  ctx.drawImage(img, 0, 0, w, h);
  releaseImg(img);
  return canvasDataUrl(canvas, quality);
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

// ── 쉬운 날짜·금액 입력 ───────────────────────────────────────────
// 휴대폰 기본 날짜 고르개는 먼 날(생년월일 등)을 고르기 어려워서, 숫자만 쳐도 YYYY-MM-DD로
// 자동 포맷되는 입력칸(+작은 📅 달력 버튼)을 모든 날짜 칸에 쓴다. 저장 형식은 기존 ISO 그대로.
export function fmtDateDigits(raw, mode = 'date') {
  const digits = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (mode === 'month') {
    const d = digits.slice(0, 6);
    return d.length <= 4 ? d : `${d.slice(0, 4)}-${d.slice(4)}`;
  }
  const d = digits.slice(0, 8);
  if (d.length <= 4) return d;
  if (d.length <= 6) return `${d.slice(0, 4)}-${d.slice(4)}`;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
}
export function isValidDateStr(s, mode = 'date') {
  if (!s) return false;
  if (mode === 'month') {
    const mm = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
    if (!mm) return false;
    const y = +mm[1];
    return y >= 1900 && y <= 2100;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}
export function fmtMoneyDigits(raw) {
  const s = String(raw == null ? '' : raw).trim();
  const neg = s.startsWith('-');
  const digits = s.replace(/[^\d]/g, '');
  if (!digits) return neg ? '-' : '';
  return (neg ? '-' : '') + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
// v1.2.10 — 대한민국 공휴일 맵(앱 달력·일요일 빨간 날짜·4×4 월간 달력 위젯 공용). 키 YYYY-MM-DD → 이름
export const HOLIDAYS = {
  '2026-01-01': '신정', '2026-02-16': '설 연휴', '2026-02-17': '설날', '2026-02-18': '설 연휴',
  '2026-03-01': '삼일절', '2026-03-02': '대체공휴일', '2026-05-05': '어린이날', '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일',
  '2026-06-06': '현충일', '2026-08-15': '광복절', '2026-08-17': '대체공휴일', '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴',
  '2026-10-03': '개천절', '2026-10-05': '대체공휴일', '2026-10-09': '한글날', '2026-12-25': '기독탄신일',
  '2027-01-01': '신정', '2027-03-01': '삼일절', '2027-05-05': '어린이날', '2027-06-06': '현충일', '2027-08-15': '광복절', '2027-08-16': '대체공휴일',
  '2027-10-03': '개천절', '2027-10-04': '대체공휴일', '2027-10-09': '한글날', '2027-10-11': '대체공휴일', '2027-12-25': '기독탄신일', '2027-12-27': '대체공휴일',
};

export function dateInputHTML(id, value = '', opts = {}) {
  const mode = opts.mode === 'month' ? 'month' : 'date';
  const v = value == null ? '' : String(value);
  const label = esc(opts.label || (mode === 'month' ? '연월' : '날짜'));
  const ph = mode === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
  const max = mode === 'month' ? 7 : 10;
  const extra = opts.extra ? ' ' + opts.extra : '';
  return `<div class="date-input" data-date-wrap="${esc(id)}">
    <div class="date-row">
      <input class="input date-text${opts.cls ? ' ' + opts.cls : ''}" id="${esc(id)}" data-date-input="${mode}" value="${esc(v)}" inputmode="numeric" maxlength="${max}" placeholder="${ph}" autocomplete="off" aria-label="${label}" aria-describedby="${esc(id)}-warn"${extra}>
      <span class="date-pick" aria-hidden="true">📅</span>
      <input type="${mode}" class="date-native" data-date-native="${esc(id)}" value="${esc(v)}" tabindex="-1" aria-label="${label} 달력에서 고르기">
    </div>
    <span class="date-warn" id="${esc(id)}-warn">${mode === 'month' ? 'YYYY-MM 형식으로 입력해 주세요' : '날짜를 확인해 주세요 (예: 1990-01-31)'}</span>
  </div>`;
}

// v1.2.10 — 커스텀 시간 입력 필드(24시간제 HH:MM). 기본 <input type="time"> OS 팝업 대체.
//  · readonly 텍스트칸(키보드 안 뜸) + 오른쪽 44px 세로 구분선 + 인라인 SVG 시계. 누르면 pickers.js 가 #rk-time-picker 시트를 연다.
//  · placeholder: 기본 '--:--', 일정처럼 비우면 종일인 필드는 '종일'. 비울 수 있는 필드는 data-time-empty="1".
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export function isValidTimeStr(v) { return TIME_RE.test(String(v == null ? '' : v).trim()); }
export function timeInputHTML(id, value = '', opts = {}) {
  const v = isValidTimeStr(value) ? String(value).trim() : '';
  const label = esc(opts.label || '시간');
  const ph = esc(opts.placeholder || '--:--');
  return `<div class="time-input" data-time-wrap="${esc(id)}">
    <div class="date-row">
      <input class="input time-text" id="${esc(id)}" type="text" readonly inputmode="none" data-time-input${opts.allowEmpty ? ' data-time-empty="1"' : ''} value="${esc(v)}" placeholder="${ph}" autocomplete="off" aria-label="${label}" role="button" aria-haspopup="dialog">
      <span class="date-pick time-pick" aria-hidden="true">${iconSvg('clock', 20)}</span>
    </div>
  </div>`;
}

function _dateMode(inp) { return (inp && inp.dataset && inp.dataset.dateInput) === 'month' ? 'month' : 'date'; }
function _dateFull(mode) { return mode === 'month' ? 7 : 10; }
function _setDateState(inp) {
  const mode = _dateMode(inp);
  const v = inp.value || '';
  const full = _dateFull(mode);
  const valid = isValidDateStr(v, mode);
  const bad = !!v && (v.length === full ? !valid : inp.dataset.touched === '1');
  inp.classList.toggle('invalid', bad);
  if (bad) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid');
  const wrap = inp.closest ? inp.closest('.date-input') : null;
  if (wrap) wrap.classList.toggle('bad', bad);
  return { v, full, valid, bad };
}

function _caretAfterDigits(s, n) {
  if (n <= 0) return 0;
  let c = 0;
  for (let i = 0; i < s.length; i++) {
    if (/\d/.test(s[i])) c++;
    if (c === n) return i + 1;
  }
  return s.length;
}
if (typeof document !== 'undefined') {
  // 하이픈 바로 뒤에서 백스페이스를 누르면 숫자 하나까지 지운다(포맷이 하이픈을 다시 붙여 멈추는 문제 방지)
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!t || !t.matches || !t.matches('[data-date-input]')) return;
    if (e.key !== 'Backspace' || e.isComposing) return;
    const pos = t.selectionStart;
    if (pos == null || pos !== t.selectionEnd || pos <= 0 || t.value.charAt(pos - 1) !== '-') return;
    e.preventDefault();
    const beforeDigits = t.value.slice(0, Math.max(0, pos - 2)).replace(/\D/g, '').length;
    const next = fmtDateDigits(t.value.slice(0, pos - 2) + t.value.slice(pos), _dateMode(t));
    t.value = next;
    try { const np = _caretAfterDigits(next, beforeDigits); t.setSelectionRange(np, np); } catch (_) {}
    t.dispatchEvent(new Event('input', { bubbles: true }));
  }, true);
  // 날짜: 숫자 입력을 YYYY-MM-DD / YYYY-MM로 즉시 포맷 (캡처 단계라 다른 입력 핸들러보다 먼저 값이 정리된다)
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('[data-date-input]')) {
      const mode = _dateMode(t);
      const raw = t.value;
      const pos = (typeof t.selectionStart === 'number') ? t.selectionStart : raw.length;
      const digitsBefore = raw.slice(0, pos).replace(/\D/g, '').length;
      const fmt = fmtDateDigits(raw, mode);
      if (fmt !== raw) {
        t.value = fmt;
        try { const np = _caretAfterDigits(fmt, digitsBefore); t.setSelectionRange(np, np); } catch (_) {}
      }
      const st = _setDateState(t);
      const wrap = t.closest('.date-input');
      const nat = wrap && wrap.querySelector('.date-native');
      if (nat) {
        nat.value = st.valid ? st.v : '';
        nat.dataset.lastVal = st.valid ? st.v : '';
      }
      if (st.valid) {
        if (t.dataset.lastGood !== st.v) {
          t.dataset.lastGood = st.v;
          // 달력 선택과 같은 '날짜 확정' 알림 (식단 날짜 전환·폴라로이드 미리보기 등)
          t.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else if (!st.v) {
        t.dataset.lastGood = '';
      }
      return;
    }
    if (t.matches('.date-native')) {
      const id = t.dataset.dateNative;
      const text = id ? document.getElementById(id) : null;
      if (!text) return;
      const v = t.value || '';
      if (t.dataset.lastVal === v) return;
      t.dataset.lastVal = v;
      text.value = v;
      text.dataset.touched = '1';
      text.dataset.lastGood = isValidDateStr(v, _dateMode(text)) ? v : '';
      _setDateState(text);
      text.dispatchEvent(new Event('change', { bubbles: true }));
      text.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (t.matches('[data-money]')) {
      const fmt = fmtMoneyDigits(t.value);
      if (fmt !== t.value) t.value = fmt;
      return;
    }
  }, true);
  // 6자리 생년월일(950302 같은 주민번호 앞자리 습관)은 연도를 붙여 1995-03-02로 완성해 준다. 8자리는 그대로 둔다.
  function _expandSixDigitDate(t) {
    const mode = _dateMode(t);
    if (mode !== 'date') return false;
    const digits = String(t.value || '').replace(/\D/g, '');
    if (digits.length !== 6) return false;
    const yy = Number(digits.slice(0, 2));
    const curYY = Number(todayKST().slice(2, 4));
    const year = yy <= curYY ? 2000 + yy : 1900 + yy;
    const cand = `${year}-${digits.slice(2, 4)}-${digits.slice(4, 6)}`;
    if (!isValidDateStr(cand, 'date')) return false;
    t.value = cand;
    t.dataset.touched = '1';
    t.dataset.lastGood = cand;
    const wrap = t.closest('.date-input');
    const nat = wrap && wrap.querySelector('.date-native');
    if (nat) { nat.value = cand; nat.dataset.lastVal = cand; }
    return true;
  }
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t && t.matches && t.matches('[data-date-input]')) {
      const expanded = _expandSixDigitDate(t);
      t.dataset.touched = '1';
      _setDateState(t);
      if (expanded) {
        t.dispatchEvent(new Event('change', { bubbles: true }));
        t.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }, true);
  // 저장 버튼을 누를 때 비어 있지 않은 날짜 칸이 잘못됐으면 저장을 막고 빨간 표시로 알린다.
  document.addEventListener('click', (e) => {
    const t = e.target;
    const btn = t && t.closest ? t.closest('button') : null;
    if (!btn) return;
    const isSave = btn.matches('[data-save],[data-sl-add],[data-set-save-profile],[data-set-save-budget],[data-bd-save],[data-bj-info-save],[data-bj-growth-save],[data-bj-quick-save],[data-md-save],[data-act="meal-save"],[data-save-nhis],[data-save-pay]') || (!!btn.closest('.sheet-foot') && btn.classList.contains('primary'));
    if (!isSave) return;
    const scope = btn.closest('.sheet') || document.getElementById('view') || document.querySelector('.sheet') || document;
    const inputs = [...scope.querySelectorAll('[data-date-input]')].filter(i => (i.value || '').trim());
    if (!inputs.length) return;
    const bad = [];
    for (const inp of inputs) {
      _expandSixDigitDate(inp);
      const mode = _dateMode(inp);
      const v = inp.value.trim();
      if (v.length !== _dateFull(mode) || !isValidDateStr(v, mode)) {
        inp.dataset.touched = '1';
        _setDateState(inp);
        bad.push(inp);
      }
    }
    if (bad.length) {
      e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
      try { window.dispatchEvent(new CustomEvent('rakhome-date-invalid')); } catch (_) {}
      try { bad[0].focus(); } catch (_) {}
    }
  }, true);
}
export function textOrNull(v) {
  const s = String(v == null ? '' : v).trim();
  return s === '' ? null : s;
}

// ── 손가락으로 순서 바꾸기(드래그 정렬) ───────────────────────────────────
// 락핏 루틴 카드처럼: 핸들(⠿)을 누른 채 손가락을 따라 카드가 뜨고(살짝 확대+그림자),
// 자리 표시자 사이를 넘기면 그 자리로 들어간다. 핸들에만 touch-action:none을 줘서
// 목록 나머지 부분은 평소처럼 스크롤된다. 순서는 저장 후 해당 목록만 다시 그린다.
const _dragHandlers = {};
export function enableDragSort(name, handler) {
  if (name && typeof handler === 'function') _dragHandlers[name] = handler;
}
// 전체 배열에서 orderedIds에 있는 항목들만 그 순서로 다시 꽂는다(필터된 목록의 순서 변경용).
export function reorderSubset(list, orderedIds) {
  const arr = Array.isArray(list) ? list : [];
  const key = (v) => String(v == null ? '' : v);
  const ids = new Set((orderedIds || []).filter(Boolean).map(key));
  if (!ids.size) return arr.slice();
  const byId = new Map();
  arr.forEach(x => { if (x && ids.has(key(x.id))) byId.set(key(x.id), x); });
  const seq = (orderedIds || []).map(id => byId.get(key(id))).filter(Boolean);
  let k = 0;
  return arr.map(x => (x && ids.has(key(x.id))) ? seq[k++] : x);
}
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  let _ds = null;
  const _dsItems = (c) => [...c.children].filter(el => el.matches && el.matches('[data-drag-item]'));
  const _dsReposition = (st) => {
    const centerY = st.rect.top + st.dy + st.rect.height / 2;
    const others = [...st.container.children].filter(c => c !== st.ph && c.matches && c.matches('[data-drag-item]'));
    let idx = others.length;
    for (let i = 0; i < others.length; i++) {
      const b = others[i].getBoundingClientRect();
      if (centerY < b.top + b.height / 2) { idx = i; break; }
    }
    if (idx < others.length) {
      if (st.ph.nextElementSibling !== others[idx]) st.container.insertBefore(st.ph, others[idx]);
    } else if (others.length) {
      const last = others[others.length - 1];
      if (st.ph.previousElementSibling !== last) st.container.insertBefore(st.ph, last.nextSibling);
    }
  };
  const _dsMove = (ev) => {
    const st = _ds; if (!st) return;
    if (st.pid != null && ev.pointerId != null && ev.pointerId !== st.pid) return;
    if (ev.cancelable) ev.preventDefault();
    st.dy = ev.clientY - st.startY;
    if (!st.moved && (Math.abs(st.dy) >= 5 || Math.abs(ev.clientX - st.startX) >= 5)) st.moved = true;
    st.item.style.transform = `translate3d(0, ${st.dy}px, 0) scale(1.03)`;
    _dsReposition(st);
  };
  const _dsScroll = () => {
    const st = _ds; if (!st) return;
    const edge = 60, maxS = 18;
    const y = st.startY + st.dy;
    const scroller = st.container.closest ? st.container.closest('.sheet-body') : null;
    const scRect = scroller ? scroller.getBoundingClientRect() : null;
    // 자동 스크롤은 화면에 보이는 목록 가장자리 기준 — 위 고정 헤더와 아래 탭바 뒤에 걸리지 않게 한다
    const topbar = document.getElementById('topbar');
    const bottomnav = document.querySelector('.bottomnav');
    const top = scRect ? scRect.top : (topbar ? Math.max(0, topbar.getBoundingClientRect().bottom) : 0);
    const bottom = scRect ? scRect.bottom : (bottomnav ? Math.min(window.innerHeight, bottomnav.getBoundingClientRect().top) : window.innerHeight);
    let v = 0;
    if (y < top + edge) v = -Math.min(maxS, Math.max(1, Math.round((top + edge - y) / 2.5)));
    else if (y > bottom - edge) v = Math.min(maxS, Math.max(1, Math.round((y - (bottom - edge)) / 2.5)));
    if (v) {
      if (scroller) scroller.scrollTop += v; else window.scrollBy(0, v);
      _dsReposition(st);
    }
    st.raf = requestAnimationFrame(_dsScroll);
  };
  const _dsEnd = () => {
    const st = _ds; if (!st) return;
    _ds = null;
    try { if (st.raf) cancelAnimationFrame(st.raf); } catch (_) {}
    window.removeEventListener('pointermove', _dsMove);
    window.removeEventListener('pointerup', _dsEnd);
    window.removeEventListener('pointercancel', _dsEnd);
    try {
      st.item.classList.remove('drag-lifted');
      st.item.style.position = ''; st.item.style.left = ''; st.item.style.top = '';
      st.item.style.width = ''; st.item.style.height = ''; st.item.style.margin = '';
      st.item.style.zIndex = ''; st.item.style.pointerEvents = ''; st.item.style.transform = '';
      if (!st.ph.parentNode) throw new Error('placeholder detached');
      st.container.insertBefore(st.item, st.ph);
      st.ph.remove();
    } catch (_) {
      // 드래그 중 다시 그리기로 자리 표시자가 사라진 경우: 화면에 뜬 카드가 남지 않게 정리한다.
      try { if (st.ph && st.ph.parentNode) st.ph.remove(); } catch (_) {}
      try { if (st.item && st.item.parentNode === document.body) st.item.remove(); } catch (_) {}
      return;
    }
    try {
      const items = _dsItems(st.container);
      const toIdx = items.indexOf(st.item);
      if (st.moved && toIdx >= 0 && toIdx !== st.fromIdx) {
        const ids = items.map(c => c.dataset.id).filter(Boolean);
        const h = _dragHandlers[st.sort];
        if (h) h(ids, { from: st.fromIdx, to: toIdx });
      }
    } catch (_) {}
  };
  document.addEventListener('pointerdown', (ev) => {
    const t = ev.target;
    const handle = t && t.closest ? t.closest('[data-drag-handle]') : null;
    if (!handle || _ds) return;
    const container = handle.closest('[data-drag-sort]');
    const item = handle.closest('[data-drag-item]');
    if (!container || !item || !container.contains(item)) return;
    if (typeof ev.button === 'number' && ev.button !== 0) return;
    if (ev.isPrimary === false) return;
    const items = _dsItems(container);
    const fromIdx = items.indexOf(item);
    if (fromIdx < 0 || items.length < 2) return;
    if (ev.cancelable) ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    const rect = item.getBoundingClientRect();
    const ph = document.createElement('div');
    ph.className = 'drag-placeholder';
    ph.style.height = rect.height + 'px';
    container.insertBefore(ph, item);
    document.body.appendChild(item);
    item.classList.add('drag-lifted');
    item.style.position = 'fixed'; item.style.left = rect.left + 'px'; item.style.top = rect.top + 'px';
    item.style.width = rect.width + 'px'; item.style.height = rect.height + 'px';
    item.style.margin = '0'; item.style.zIndex = '999'; item.style.pointerEvents = 'none';
    item.style.transform = 'translate3d(0, 0, 0) scale(1.03)';
    try { if (handle.setPointerCapture && ev.pointerId != null) handle.setPointerCapture(ev.pointerId); } catch (_) {}
    _ds = { container, item, ph, handle, fromIdx, id: item.dataset.id, rect, startY: ev.clientY, startX: ev.clientX, dy: 0, pid: ev.pointerId, raf: 0, moved: false, sort: container.dataset.dragSort };
    window.addEventListener('pointermove', _dsMove, { passive: false });
    window.addEventListener('pointerup', _dsEnd);
    window.addEventListener('pointercancel', _dsEnd);
    _dsScroll();
  }, true);
}
