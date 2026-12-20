// 폴라로이드 감성 사진 카드 — 오프라인 Canvas 렌더/PNG 내보내기 (외부 라이브러리·업로드 없음)
import { saveBase64Native, nativeSaveMessage } from './util.js';

export function loadImage(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('이미지를 읽지 못했어요'));
    im.src = src;
  });
}

function wrapLines(ctx, text, maxWidth) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > maxWidth && line) { out.push(line); line = ch; }
      else line += ch;
    }
    out.push(line);
  }
  return out;
}

const FONT = '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';

// photoSrc(정사각 크롭 권장) → 폴라로이드 캔버스(흰 프레임 + 사진 + 캡션 + 선택 날짜/시간 스탬프)
// 캡션(최대 3줄)·일기(최대 4줄) 길이에 맞춰 캔버스 높이가 늘어난다(무음 잘림 최소화).
export async function renderPolaroid(photoSrc, { title = '', note = '', date = '', time = '', stamp = true, width = 1080 } = {}) {
  const img = await loadImage(photoSrc);
  const pad = Math.round(width * 0.058);
  const photoSize = width - pad * 2;
  const maxW = photoSize - Math.round(width * 0.024);
  const fsTitle = Math.round(width * 0.062);
  const fsNote = Math.round(width * 0.04);
  // 줄 수 측정(측정용 캔버스)
  const mctx = document.createElement('canvas').getContext('2d');
  mctx.font = `800 ${fsTitle}px ${FONT}`;
  const titleLines = title ? wrapLines(mctx, title, maxW).slice(0, 3) : [];
  mctx.font = `600 ${fsNote}px ${FONT}`;
  const noteLines = note ? wrapLines(mctx, note, maxW).slice(0, 4) : [];
  const capNeed = Math.round(width * 0.05) + titleLines.length * fsTitle * 1.22 + noteLines.length * fsNote * 1.3 + Math.round(width * 0.055);
  const captionH = Math.max(Math.round(width * 0.27), capNeed);
  const height = pad + photoSize + captionH;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  // 종이 프레임
  ctx.fillStyle = '#FFFDF7'; ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(0,0,0,.06)'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, width - 2, height - 2);
  // 사진 영역(정사각 중앙 크롭)
  ctx.fillStyle = '#E9E7E0'; ctx.fillRect(pad, pad, photoSize, photoSize);
  const side = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, pad, pad, photoSize, photoSize);
  // 날짜·시간 스탬프 (필름 카메라 감성 주황 글씨)
  if (stamp) {
    const dstr = String(date || '').replace(/-/g, '.');
    const txt = [dstr, time].filter(Boolean).join('  ');
    if (txt) {
      const fs = Math.round(width * 0.05);
      ctx.font = `700 ${fs}px "Courier New", Consolas, monospace`;
      ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
      const x = pad + photoSize - Math.round(width * 0.035), y = pad + photoSize - Math.round(width * 0.03);
      ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillText(txt, x + 3, y + 3);
      ctx.fillStyle = '#FF8A3D'; ctx.fillText(txt, x, y);
    }
  }
  // 캡션
  const capX = pad + Math.round(width * 0.012);
  let y = pad + photoSize + Math.round(width * 0.075);
  if (titleLines.length) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#1F2328';
    ctx.font = `800 ${fsTitle}px ${FONT}`;
    for (const ln of titleLines) { ctx.fillText(ln, capX, y); y += fsTitle * 1.22; }
  }
  if (noteLines.length) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#5B616B';
    ctx.font = `600 ${fsNote}px ${FONT}`;
    for (const ln of noteLines) { if (y + fsNote > height - Math.round(width * 0.03)) break; ctx.fillText(ln, capX, y); y += fsNote * 1.3; }
  }
  return canvas;
}

export function canvasToBlob(canvas) {
  return new Promise((resolve) => {
    if (canvas.toBlob) canvas.toBlob((b) => resolve(b), 'image/png');
    else resolve(null);
  });
}

export async function exportPolaroidPng(memory, opts = {}) {
  const canvas = await renderPolaroid(memory.photo, {
    title: memory.title || '', note: memory.note || '', date: memory.date || '', time: memory.taken_time || '', stamp: memory.stamp !== false, ...opts,
  });
  const blob = await canvasToBlob(canvas);
  const name = `rakhome_polaroid_${memory.date || 'photo'}${memory.taken_time ? '_' + memory.taken_time.replace(':', '') : ''}.png`;
  // Android APK WebView는 blob <a download>를 저장하지 못한다 — 네이티브 저장 다리(Downloads/RakHome 또는 공유 시트)로 보낸다
  try {
    const dataUrl = canvas.toDataURL('image/png');
    if (dataUrl.startsWith('data:image/png')) {
      const res = saveBase64Native(name, 'image/png', dataUrl.split(',')[1]);
      if (res !== null) {
        return { name, width: canvas.width, height: canvas.height, bytes: blob ? blob.size : 0, android: true, ok: res.indexOf('err:') !== 0, result: res, message: nativeSaveMessage(res, name) };
      }
    }
  } catch (e) {}
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { name, width: canvas.width, height: canvas.height, bytes: blob ? blob.size : 0, android: false };
}
