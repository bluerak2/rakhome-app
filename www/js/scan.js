// 전 탭 공통 📷 사진으로 추가 — Tesseract.js 온디맨드 로컬 OCR(CDN) + 텍스트 붙여넣기 폴백 + 확인·수정 시트
// 향후 Gemini Vision 프록시(supabase/functions/vision-scan) 연동 슬롯: recognizeWithGeminiProxy()
import {
  esc, fmtWon, todayKST, currentMonthKST, uid, textOrNull, numOrNull, prettyDate, monthRange, memberName, dateInputHTML,
} from './util.js';
import { openSheet, closeSheet, toast, confirmSheet, resetSheetHistory } from './ui.js';
import {
  parseBillText, parseReceiptText, parseExpiryText, parseLabelText, parseConsumableText, parseCheckupText, parsePayslipText, parsePaymentLog, parseStockText, BILL_ITEM_NAMES,
} from './parsers.js';
import { ensureCategory, monthlyAmount } from './engine.js';
import { lookupModel as lookupCareModel } from './tabs-care.js';
import { KEYWORD_ALIASES } from './categories.js';

const TESS_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const TARGETS = [
  { id: 'food', icon: '🧊', label: '식품 · 유통기한', sub: '품목명·소비기한' },
  { id: 'consumable', icon: '🧻', label: '소모품', sub: '품목명·수량' },
  { id: 'label', icon: '🏷️', label: '가전 모델명 라벨', sub: '브랜드·모델명' },
  { id: 'receipt', icon: '🧾', label: '결제·영수증 (다건)', sub: '카드 내역·결제알림·영수증 → 가계부에 한꺼번에' },
  { id: 'bill', icon: '🏠', label: '아파트아이 관리비 (최대 8장)', sub: '겹친 항목 합치기·분석·가계부 연결' },
  { id: 'checkup', icon: '🩺', label: '건강검진 결과지', sub: '수치 뽑기·변화 보기' },
  { id: 'payslip', icon: '💼', label: '급여명세서 · 건강보험료', sub: '건강보험료·실수령액 후보' },
  { id: 'stock', icon: '📈', label: '주식 잔고(나무증권)', sub: '계좌유형·평가금액·예수금·손익률' },
];

function store() { return window.__rakhome.store; }
function rerender() { try { window.__rakhome.store.emit('rerender'); } catch (e) {} }

let tessLoading = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tessLoading) return tessLoading;
  tessLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TESS_CDN;
    s.async = true;
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('OCR 라이브러리 로드 시간 초과')); } }, 20000);
    s.onload = () => { if (!done) { done = true; clearTimeout(timer); resolve(window.Tesseract); } };
    s.onerror = () => { if (!done) { done = true; clearTimeout(timer); tessLoading = null; reject(new Error('OCR 라이브러리 로드 실패')); } };
    document.head.appendChild(s);
  });
  return tessLoading;
}
async function ocrFile(file, onProgress) {
  const T = await loadTesseract();
  const worker = await T.createWorker('kor+eng', 1, { logger: (m) => { if (onProgress && m && typeof m.progress === 'number') onProgress(m); } });
  try {
    const res = await worker.recognize(file);
    return (res && res.data && res.data.text) || '';
  } finally {
    try { await worker.terminate(); } catch (e) {}
  }
}
// 향후 Gemini Vision 프록시 슬롯 — 서버 시크릿으로만 호출, 이미지 임시 처리 후 폐기
export async function recognizeWithGeminiProxy(endpoint, anonKey, file) {
  if (!endpoint) return null;
  try {
    const fd = new FormData(); fd.append('image', file);
    const res = await fetch(endpoint, { method: 'POST', headers: anonKey ? { Authorization: `Bearer ${anonKey}` } : {}, body: fd });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

function parseByTarget(target, text) {
  switch (target) {
    case 'food': return parseExpiryText(text);
    case 'consumable': return parseConsumableText(text);
    case 'label': return parseLabelText(text);
    case 'receipt': return parsePaymentLog(text);
    case 'bill': return parseBillText(text);
    case 'checkup': return parseCheckupText(text);
    case 'payslip': return parsePayslipText(text);
    case 'stock': return parseStockText(text);
    default: return {};
  }
}

export function openScanModal(preset = null, ctx = {}) {
  if (preset && typeof preset === 'string') { openTargetSheet(preset); return; }
  resetSheetHistory(); // v1.2.12: ＋추가(FAB)는 최상위 진입 — 이전 시트 '뒤로' 기록을 물려받지 않는다
  const html = `<div class="stack">
    <div class="row wrap" style="gap:8px">
      <button class="btn primary grow" type="button" data-scan-quick="tx">＋ 지출 입력</button>
      <button class="btn soft grow" type="button" data-scan-quick="event">＋ 일정 추가</button>
    </div>
    <div class="section-head" style="margin-top:2px"><h3 class="section-title" style="font-size:14px">📷 사진으로 추가</h3><span class="tiny muted">사진은 이 기기에서만 읽어요</span></div>
    <div class="small muted">사진을 찍거나 캡처를 올리면 이 기기에서 글자를 자동으로 읽어요. 사진은 밖으로 보내지 않아요.</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      ${TARGETS.map(t => `<button type="button" class="card tight" style="display:flex;align-items:center;gap:8px;text-align:left;min-height:60px" data-scan-target="${t.id}">
        <span class="summary-ico" aria-hidden="true">${t.icon}</span><span class="grow"><span class="bold" style="font-size:13.5px">${esc(t.label)}</span><br><span class="tiny muted">${esc(t.sub)}</span></span>
      </button>`).join('')}
    </div>
    <div class="tiny muted">애매하거나 흐린 값은 비워 두거나 노란 <b>확인 필요</b> 배지로 표시해요. 날짜·금액을 지어내지 않아요.</div>
  </div>`;
  openSheet({
    title: '＋ 추가', html, wide: true, id: 'scan-sheet',
    onMount(sheet) {
      sheet.addEventListener('click', (e) => {
        const q = e.target.closest('[data-scan-quick]');
        if (q) {
          // v1.2.12: 어느 탭에서든 2탭 안에 지출·일정 입력 — 달력 탭에서는 선택한 날짜, 그 외에는 오늘
          const st = window.__rakhome && window.__rakhome.store ? window.__rakhome.store.state : null;
          const isCal = ctx && typeof ctx.currentTab === 'function' && ctx.currentTab() === 'calendar';
          const date = isCal && st && st.settings.selected_date ? st.settings.selected_date : todayKST();
          if (q.dataset.scanQuick === 'tx' && ctx && typeof ctx.openTxSheet === 'function') ctx.openTxSheet({ date });
          else if (q.dataset.scanQuick === 'event' && ctx && typeof ctx.openEventSheet === 'function') ctx.openEventSheet({ date });
          return;
        }
        const b = e.target.closest('[data-scan-target]');
        if (b) openTargetSheet(b.dataset.scanTarget);
      });
    },
  });
}

function openTargetSheet(targetId) {
  const target = TARGETS.find(t => t.id === targetId);
  if (!target) return;
  let texts = []; let files = [];
  const html = `<div class="stack">
    <div class="card accent tight small">${target.id === 'bill' ? '아파트아이 요약 + 상세내역 스크롤 캡처를 한 번에 최대 8장까지 올려 주세요. 겹치는 항목은 자동으로 병합돼요.' : target.id === 'receipt' ? '종이 영수증·카드 앱 결제내역 목록(여러 건 일괄)·문자/앱 결제알림 캡처를 올려 주세요. 여러 장은 순서대로 모두 읽어요.' : esc(target.sub)}</div>
    <input type="file" id="scan-file" accept="image/*" ${(target.id === 'bill' || target.id === 'receipt') ? 'multiple' : ''} class="hidden">
    <button class="btn primary block big" type="button" data-scan-pick>사진 선택 / 촬영</button>
    <div id="scan-preview" class="row wrap" style="gap:6px"></div>
    <div id="scan-status" class="small muted"></div>
    <div class="field"><label for="scan-text">또는 글자를 직접 붙여넣기</label><textarea class="input" id="scan-text" placeholder="${target.id === 'bill' ? '청구월·총 납부금액·납부마감일·상세 항목이 적힌 텍스트를 붙여넣으세요' : '사진에서 읽은 글자를 붙여넣으세요'}"></textarea></div>
    <button class="btn soft block" type="button" data-scan-parse>붙여넣은 글자로 분석</button>
    <div class="tiny muted">더 정확한 사진 인식은 Supabase를 연결하면 쓸 수 있어요.</div>
  </div>`;
  openSheet({
    title: `${target.icon} ${target.label}`, html, wide: true, id: 'scan-sheet',
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      const status = (msg) => { const el = q('#scan-status'); if (el) el.innerHTML = msg; };
      let busy = false;
      q('[data-scan-pick]').addEventListener('click', () => q('#scan-file').click());
      q('#scan-file').addEventListener('change', async (e) => {
        const list = Array.from(e.target.files || []).slice(0, target.id === 'bill' ? 8 : target.id === 'receipt' ? 6 : 1);
        if (!list.length || busy) return;
        files = list; texts = [];
        q('#scan-preview').innerHTML = list.map(f => `<img src="${URL.createObjectURL(f)}" alt="미리보기" style="height:72px;border-radius:8px;border:1px solid var(--line)">`).join('');
        busy = true;
        status(`<span class="badge tone-accent">글자 읽는 중…</span>`);
        const out = [];
        for (let i = 0; i < list.length; i++) {
          try {
            const txt = await ocrFile(list[i], (m) => { if (m.status === 'recognizing text') status(`<span class="badge tone-accent">${list.length > 1 ? `${i + 1}/${list.length}장 · ` : ''}인식 중 ${Math.round((m.progress || 0) * 100)}%</span>`); });
            out.push(txt || '');
          } catch (err) {
            console.warn('[rakhome] OCR 실패', err);
            out.push('');
          }
        }
        busy = false;
        texts = out;
        const merged = out.filter(Boolean).join('\n');
        if (target.id === 'bill' && out.length > 1) {
          // 중복 병합 안내: 같은 항목이 여러 장에 있어도 parseBillText가 항목명 기준으로 병합
          const dupCount = out.filter(Boolean).length;
          status(merged ? `<span class="badge tone-ok">${dupCount}장 인식 완료</span> <span class="tiny muted">겹치는 항목은 자동 병합돼요</span>` : '');
        }
        q('#scan-text').value = merged;
        if (merged.trim()) {
          status('<span class="badge tone-ok">인식 완료</span> <span class="small muted">결과를 확인·수정하세요</span>');
          setTimeout(() => openConfirmSheet(target.id, parseByTarget(target.id, merged)), 60);
        } else {
          status('<span class="check-need">자동 인식 실패</span> <span class="small muted">텍스트를 붙여넣고 [텍스트로 분석]을 눌러 주세요</span>');
        }
      });
      q('[data-scan-parse]').addEventListener('click', () => {
        const t = q('#scan-text').value;
        if (!t.trim()) { toast('텍스트를 붙여넣어 주세요'); return; }
        const parsed = parseByTarget(target.id, t);
        if (target.id === 'receipt' && (!Array.isArray(parsed) || !parsed.length)) { toast('결제 내역을 찾지 못했어요 — 날짜·가맹점·금액이 있는 텍스트를 붙여넣어 주세요'); return; }
        openConfirmSheet(target.id, parsed);
      });
    },
  });
}

function confirmNeed(flags, field) {
  return Array.isArray(flags) && flags.includes(field) ? ' <span class="check-need">확인 필요</span>' : '';
}
const INPUT = (id, label, value, opts = {}) => {
  if (opts.type === 'date' || opts.type === 'month') {
    const cleanLabel = String(label).replace(/<[^>]*>/g, '').trim();
    return `<div class="field${opts.full ? ' full' : ''}"><label for="${id}">${label}${opts.need ? ' <span class="check-need">확인 필요</span>' : ''}</label>${dateInputHTML(id, value == null ? '' : value, { label: cleanLabel, mode: opts.type === 'month' ? 'month' : 'date' })}</div>`;
  }
  return `<div class="field${opts.full ? ' full' : ''}"><label for="${id}">${label}${opts.need ? ' <span class="check-need">확인 필요</span>' : ''}</label><input class="input" id="${id}" ${opts.inputmode ? `inputmode="${opts.inputmode}"` : ''} value="${esc(value == null ? '' : value)}" placeholder="${esc(opts.ph || '')}"></div>`;
};

// ── 결과 확인·수정 시트 ───────────────────────────────
export function openConfirmSheet(target, parsed, opts = {}) {
  if (target === 'food') return confirmFood(parsed);
  if (target === 'consumable') return confirmConsumable(parsed);
  if (target === 'label') return confirmLabel(parsed);
  if (target === 'receipt') return confirmReceipt(Array.isArray(parsed) ? parsed : []);
  if (target === 'bill') return confirmBill(parsed);
  if (target === 'checkup') return confirmCheckup(parsed);
  if (target === 'payslip') return confirmPayslip(parsed);
  if (target === 'stock') return confirmStock(parsed);
}

function confirmFood(parsed) {
  const flags = parsed.needs_check || [];
  const html = `<div class="form-stack">
    ${INPUT('sc-name', '품목명', parsed.name, { full: true, need: flags.includes('name'), ph: '예: 우유' })}
    <div class="form-grid">
      <div class="field"><label for="sc-loc">보관 위치</label><select class="input" id="sc-loc"><option value="fridge">냉장</option><option value="freezer">냉동</option><option value="room">실온</option></select></div>
      ${INPUT('sc-exp', '소비기한', parsed.expires_on || '', { type: 'date', need: flags.includes('expires_on') })}
      ${INPUT('sc-qty', '수량', parsed.quantity != null ? `${parsed.quantity}${parsed.unit || ''}` : '', { ph: '예: 2개' })}
    </div>
    <div class="tiny muted">인식이 애매한 칸은 비어 있어요 — 직접 입력하거나 비워 두고 저장해도 돼요.</div>
  </div>`;
  openSheet({
    title: '식품 확인 · 저장', html, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      let busy = false;
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        if (busy) return;
        const name = textOrNull(sheet.querySelector('#sc-name').value);
        if (!name) { toast('품목명을 입력해 주세요'); return; }
        busy = true;
        const st = store();
        st.state.fridge.push({ id: uid('fr'), name, location: sheet.querySelector('#sc-loc').value, quantity: textOrNull(sheet.querySelector('#sc-qty').value), expires_on: textOrNull(sheet.querySelector('#sc-exp').value), memo: null, status: 'active', added_on: todayKST(), photo_path: null, needs_check: flags.includes('expires_on') || flags.includes('name') });
        st.save('scan-food'); closeSheet(true); toast(`${name} 냉장고에 추가했어요`);
      });
    },
  });
}

function confirmConsumable(parsed) {
  const flags = parsed.needs_check || [];
  const html = `<div class="form-stack">
    ${INPUT('sc-name', '품목명', parsed.name, { full: true, need: flags.includes('name'), ph: '예: 화장실 휴지' })}
    <div class="form-grid">
      <div class="field"><label for="sc-type">관리 방식</label><select class="input" id="sc-type"><option value="stock">수량 관리</option><option value="cycle">주기 교체</option></select></div>
      ${INPUT('sc-qty', '수량', parsed.quantity, { inputmode: 'decimal', ph: '예: 30' })}
      ${INPUT('sc-unit', '단위', parsed.unit || '', { ph: '예: 롤' })}
      ${INPUT('sc-cycle', '주기(일)', '', { inputmode: 'numeric', ph: '예: 90' })}
    </div>
  </div>`;
  openSheet({
    title: '소모품 확인 · 저장', html, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const name = textOrNull(sheet.querySelector('#sc-name').value);
        if (!name) { toast('품목명을 입력해 주세요'); return; }
        const type = sheet.querySelector('#sc-type').value;
        const qty = numOrNull(sheet.querySelector('#sc-qty').value);
        const st = store();
        st.state.consumables.push({
          id: uid('cons'), name, category: type, care_type: type, unit: textOrNull(sheet.querySelector('#sc-unit').value),
          current_qty: type === 'stock' ? qty : null, reorder_threshold: null, cycle_days: type === 'cycle' ? (numOrNull(sheet.querySelector('#sc-cycle').value) || 90) : null,
          cycle_source: 'standard', assignee: 'shared', season_note: null, last_replaced_on: null, last_restocked_on: null,
          next_due_on: null, est_depletion_on: null, preferred_product: null, unit_price_memo: null, condition_memo: null, memo: null,
          product_version: 1, product_history: [], photo_path: null, needs_check: flags.includes('name'),
        });
        st.save('scan-cons'); closeSheet(true); toast(`${name} 추가했어요`);
      });
    },
  });
}

function confirmLabel(parsed) {
  const flags = parsed.needs_check || [];
  const st = store().state;
  const active = st.appliances.filter(a => a.status === 'active');
  const html = `<div class="form-stack">
    <div class="form-grid">
      ${INPUT('sc-brand', '브랜드', parsed.brand || '', { need: flags.includes('brand') })}
      ${INPUT('sc-model', '모델명', parsed.model_name || '', { need: flags.includes('model_name'), ph: '예: DW30FB305CW0' })}
      ${INPUT('sc-kind', '종류', parsed.kind_hint || '', { ph: '예: 식기세척기' })}
    </div>
    <div class="field"><label for="sc-ap">어느 가전에 반영할까요?</label><select class="input" id="sc-ap">${active.map(a => `<option value="${a.id}">${esc(a.brand || '')} ${esc(a.kind)} · ${esc(a.model_name || '모델명 없음')}</option>`).join('')}<option value="new">+ 새 가전으로 추가</option></select></div>
    <div class="tiny muted">저장 후 해당 가전의 [모델 교체]로 권장 주기를 다시 계산할 수 있어요.</div>
  </div>`;
  openSheet({
    title: '가전 모델명 확인 · 저장', html, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const model = textOrNull(sheet.querySelector('#sc-model').value);
        if (!model) { toast('모델명을 입력해 주세요'); return; }
        const brand = textOrNull(sheet.querySelector('#sc-brand').value);
        const sel = sheet.querySelector('#sc-ap').value;
        const s = store(); const kind = textOrNull(sheet.querySelector('#sc-kind').value) || '가전';
        const lookup = lookupCareModel(kind, brand, model);
        if (sel === 'new') {
          s.state.appliances.push({ id: uid('ap'), kind, brand, model_name: model, model_confirmed: lookup.source === 'official', location: null, installed_on: null, filter_part_no: null, memo: null, ownership_type: 'owned', linked_recurring_id: null, status: 'active', replaced_at: null, replaced_by_id: null, photo_path: null, needs_check: lookup.source !== 'official', tasks: (lookup.tasks || []).map(x => ({ id: uid('tk'), name: x.name, task_kind: x.task_kind || 'custom', cycle_days: x.cycle_days == null ? null : Number(x.cycle_days), cycle_source: lookup.source, season_month: x.season_month || null, last_done_on: null, next_due_on: null, vendor_memo: null })) });
          s.save('scan-label'); closeSheet(true); toast(`${kind} 새 가전으로 추가했어요`);
        } else {
          const ap = s.state.appliances.find(a => a.id === sel);
          if (!ap) { toast('가전을 찾지 못했어요'); return; }
          ap.model_name = model; if (brand) ap.brand = brand;
          ap.model_confirmed = lookup.source === 'official';
          s.save('scan-label'); closeSheet(true); toast(`${ap.kind} 모델명 저장 — [모델 교체]로 주기 재조정 가능`);
        }
      });
    },
  });
}

// 결제·영수증 → 카테고리 자동 추천 (가맹점 키워드)
const MERCHANT_RULES = [
  [/스타벅스|투썸|커피|카페|빽다방|메가커피|이디야|파스쿠찌|할리스|컴포즈/, '카페/음료/디저트'],
  [/이마트24|이마트|홈플러스|롯데마트|컬리|마켓컬리|쿠팡(?!이츠)|하나로|농협\s*유통|식자재|청과/, '장보기/마트/식자재'],
  [/GS25|CU|씨유|세븐일레븐|미니스톱|편의점/, '편의점/간식'],
  [/배민|배달의민족|요기요|쿠팡이츠|배달/, '배달음식'],
  [/주유|SK에너지|GS칼텍스|S-OIL|에쓰오일|현대오일|알뜰주유/, '주유/충전'],
  [/카카오T|카카오T\s*택시|택시|대리운전/, '택시/대리운전'],
  [/주차|하이패스|통행료/, '주차/통행료'],
  [/KTX|코레일|SRT|기차|고속버스|시외버스/, 'KTX/기차/시외교통'],
  [/지하철|버스|티머니|교통카드/, '대중교통/버스/지하철'],
  [/약국|온누리|팜/, '약국/처방약'],
  [/병원|의원|산부인과|치과|한의원|클리닉/, '병원 진료비'],
  [/다이소|생활용품|주방/, '주방/식기/잡화'],
  [/올리브영|화장품|스킨|미샤|이니스프리|토니모리/, '스킨케어/화장품'],
  [/미용실|헤어|바버|살롱/, '미용실/헤어'],
  [/CGV|메가박스|롯데시네마|시네마|영화/, '영화/공연/전시'],
  [/헬스|짐|피트니스|PT|필라테스|요가/, '헬스장/PT/시설'],
  [/넷플릭스|유튜브|티빙|왓챠|디즈니|쿠팡플레이|OTT/, 'OTT/스트리밍'],
  [/아파트|관리비|관리사무소/, '아파트 관리비'],
  [/전기|한국전력|가스|난방|수도|상수도/, '전기요금'],
  [/정육|축산|수산|청과|과일|쌀/, '쌀·정육·수산·과일'],
  [/식당|김밥|분식|국밥|치킨|피자|중국집|초밥|맥도날드|버거|롯데리아|레스토랑|백반|고기/, '외식/식당'],
  [/기부|후원|구세군|유니세프/, '기부/후원'],
  [/문구|오피스|필기/, '문구/학습용품'],
  [/세탁|크리닝/, '세탁/드라이클리닝/수선'],
];
function recommendCategory(st, text) {
  const cats = st.categories.filter(c => c.type === 'expense' && c.is_active);
  for (const [re, sub] of MERCHANT_RULES) {
    if (!re.test(text)) continue;
    const c = cats.find(x => x.sub_name === sub) || cats.find(x => x.sub_name.includes(sub.split('/')[0]));
    if (c) return { cat: c, confident: true };
  }
  return { cat: null, confident: false };
}
function isDupTransaction(st, e) {
  const m = (e.merchant || '').trim();
  const m2 = m.slice(0, 2);
  if (!m2) return false;
  return st.transactions.some(t => {
    if (t.entry_date !== e.date || t.amount !== e.amount) return false;
    const tm = (t.memo || '').trim();
    const t2 = tm.slice(0, 2);
    if (!t2) return false; // 메모 없는 기존 거래와는 빈 문자열 포함 매칭을 하지 않는다
    return tm.includes(m2) || m.includes(t2);
  });
}

function confirmReceipt(entries) {
  if (!entries.length) { toast('결제 내역을 찾지 못했어요'); return; }
  const st0 = store().state;
  const expCats = st0.categories.filter(c => c.type === 'expense' && c.is_active);
  const rows = entries.map((e, i) => {
    const rec = recommendCategory(st0, e.merchant || '');
    const dup = isDupTransaction(st0, e);
    const cat = rec.cat || expCats.find(c => c.sub_name === '분류 미정') || expCats[0];
    e._cat = cat ? cat.id : null; e._dup = dup; e._rec = rec.confident; e._cancel = e.status === '취소';
    return `<div class="card tight" data-rc-row="${i}">
      <div class="row" style="gap:8px;align-items:flex-start">
        <input type="checkbox" class="rc-check" data-idx="${i}" ${(!dup && !e._cancel) ? 'checked' : ''} style="width:22px;height:22px;margin-top:8px;flex:none">
        <div class="grow">
          <div class="form-grid">
            <div class="field"><label>날짜</label>${dateInputHTML('rc-date-' + i, e.date, { label: '날짜', cls: 'rc-date', extra: `data-idx="${i}"` })}</div>
            <div class="field"><label>금액</label><input class="input rc-amount" data-idx="${i}" inputmode="numeric" data-money value="${e.amount}"></div>
            <div class="field full"><label>가맹점·메모</label><input class="input rc-merchant" data-idx="${i}" value="${esc(e.merchant)}"></div>
            <div class="field full"><label>분류 ${rec.confident ? '<span class="badge tone-ok">자동 추천</span>' : '<span class="check-need">확인 필요</span>'}</label><select class="input rc-cat" data-idx="${i}">${expCats.map(c => `<option value="${c.id}"${c.id === e._cat ? ' selected' : ''}>${esc(c.group_name)} · ${esc(c.sub_name)}</option>`).join('')}</select></div>
          </div>
          <div class="row wrap mt4" style="gap:4px">${e.status !== '승인' ? `<span class="badge tone-warn">${esc(e.status)}</span>` : ''}${e.method ? `<span class="badge tone-muted">${esc(e.method)}</span>` : ''}${dup ? '<span class="badge tone-warn">중복 의심 — 같은 날짜·금액 거래 있음(기본 해제)</span>' : ''}${e._rec ? '' : '<span class="badge tone-warn">분류 확인 필요</span>'}</div>
        </div>
      </div>
    </div>`;
  }).join('');
  const html = `<div class="stack">
    <div class="small muted">${entries.length}건을 찾았어요. 저장할 항목만 체크하고 금액·가맹점·분류를 확인하세요. 취소 거래·중복 의심 거래는 기본 해제되어 있어요.</div>
    <div>${rows}</div>
  </div>`;
  openSheet({
    title: '결제·영수증 확인 · 일괄 저장', html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>선택 항목 가계부에 일괄 저장</button>',
    onMount(sheet) {
      let busy = false;
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      const collect = () => {
        sheet.querySelectorAll('[data-rc-row]').forEach(row => {
          const i = Number(row.dataset.rcRow);
          const e = entries[i];
          e._checked = row.querySelector('.rc-check').checked;
          e.date = row.querySelector('.rc-date').value || e.date;
          e.amount = numOrNull(row.querySelector('.rc-amount').value) || e.amount;
          e.merchant = row.querySelector('.rc-merchant').value || e.merchant;
          e._cat = row.querySelector('.rc-cat').value;
        });
      };
      sheet.addEventListener('click', (ev) => {
        // 카테고리 추천 갱신(가맹점 수정 시)
        if (ev.target.classList.contains('rc-merchant')) return;
      });
      sheet.addEventListener('change', (ev) => {
        if (ev.target.classList.contains('rc-merchant')) {
          const i = Number(ev.target.dataset.idx);
          const rec = recommendCategory(store().state, ev.target.value);
          const sel = sheet.querySelector(`.rc-cat[data-idx="${i}"]`);
          if (sel) sel.value = rec.cat ? rec.cat.id : sel.value;
        }
      });
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        if (busy) return;
        collect();
        const chosen = entries.filter(e => e._checked);
        if (!chosen.length) { toast('저장할 항목을 하나 이상 체크해 주세요'); return; }
        busy = true;
        const s = store(); const st = s.state;
        const created = [];
        for (const e of chosen) {
          const cat = st.categories.find(c => c.id === e._cat);
          const tx = { id: uid('tx'), created_at: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16), entry_date: e.date || todayKST(), kind: 'expense', amount: Math.round(e.amount), category_id: e._cat || cat?.id || ensureCategory(st, 'expense', '기타', '분류 미정').id, budget_scope: 'living', member: 'shared', payment_method: e.method || null, memo: e.merchant || null, photo_path: null, needs_check: !e._rec };
          st.transactions.push(tx); created.push(tx);
          if (cat) cat.use_count = (cat.use_count || 0) + 1;
        }
        st.settings.selected_date = created[0].entry_date;
        s.save('scan-receipt-bulk');
        closeSheet(true);
        toast(`${created.length}건 가계부에 저장했어요 (${fmtWon(created.reduce((a, t) => a + t.amount, 0))})`);
      });
    },
  });
}

function confirmStock(parsed) {
  const f = parsed.needs_check || [];
  const N = (v) => v != null ? String(v) : '';
  const html = `<div class="stack">
    <div class="small muted">나무증권 잔고 캡처에서 뽑은 값이에요. 애매한 항목은 <b>확인 필요</b>로 표시돼 있으니 확인 후 저장하세요. <b>계좌번호는 저장하지 않으며</b> 가계부 지출·생활비 예산과 따로 보관해요.</div>
    <div class="form-grid">
      <div class="field"><label for="stk-date">기준일 ${f.includes('date') ? '<span class="check-need">확인 필요</span>' : ''}</label>${dateInputHTML('stk-date', parsed.date || todayKST(), { label: '기준일' })}</div>
      <div class="field"><label for="stk-type">계좌 유형 ${f.includes('account_type') ? '<span class="check-need">확인 필요</span>' : ''}</label><select class="input" id="stk-type"><option value=""${!parsed.account_type ? ' selected' : ''}>미확인</option>${['ISA', 'CMA', '일반', 'IRP·연금저축'].map(v => `<option value="${v}"${parsed.account_type === v ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="field"><label for="stk-total">총 평가금액 ${f.includes('total_value') ? '<span class="check-need">확인 필요</span>' : ''}</label><input class="input" id="stk-total" inputmode="numeric" value="${esc(N(parsed.total_value))}"></div>
      <div class="field"><label for="stk-cash">예수금 ${f.includes('cash') ? '<span class="check-need">확인 필요</span>' : ''}</label><input class="input" id="stk-cash" inputmode="numeric" value="${esc(N(parsed.cash))}"></div>
      <div class="field"><label for="stk-principal">투자원금/매입금액 ${f.includes('principal') ? '<span class="check-need">확인 필요</span>' : ''}</label><input class="input" id="stk-principal" inputmode="numeric" value="${esc(N(parsed.principal))}"></div>
      <div class="field"><label for="stk-pnl">평가손익 ${f.includes('pnl') ? '<span class="check-need">확인 필요</span>' : ''}</label><input class="input" id="stk-pnl" inputmode="numeric" value="${esc(N(parsed.pnl))}"></div>
      <div class="field"><label for="stk-pct">수익률(%) ${f.includes('return_pct') ? '<span class="check-need">확인 필요</span>' : ''}</label><input class="input" id="stk-pct" inputmode="decimal" value="${esc(N(parsed.return_pct))}"></div>
      <div class="field full"><label for="stk-hold">주요 보유종목 메모 ${f.includes('holdings_memo') ? '<span class="check-need">확인 필요</span>' : ''}</label><textarea class="input" id="stk-hold" rows="3" placeholder="예: ETF 60% / 개별주 40% (계좌번호는 적지 마세요)">${esc(parsed.holdings_memo || '')}</textarea></div>
    </div>
    <div class="tiny muted">입력값은 <b>투자 기록</b>으로만 저장되고 가계부 수입·지출 합계에는 포함되지 않아요.</div>
  </div>`;
  openSheet({
    title: '주식 잔고 확인 · 저장', html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>기록 저장</button>',
    onMount(sheet) {
      let busy = false;
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        if (busy) return;
        const q = s => sheet.querySelector(s);
        const total = numOrNull(q('#stk-total').value);
        if (!total || total <= 0) { toast('총 평가금액을 입력해 주세요'); return; }
        busy = true;
        const st = store();
        const snap = { id: uid('stk'), date: q('#stk-date').value || todayKST(), account_type: textOrNull(q('#stk-type').value), total_value: Math.round(total), cash: numOrNull(q('#stk-cash').value), principal: numOrNull(q('#stk-principal').value), pnl: numOrNull(q('#stk-pnl').value), return_pct: numOrNull(q('#stk-pct').value), holdings_memo: textOrNull(q('#stk-hold').value), needs_check: f.slice(), created_at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16) };
        st.state.stock_snapshots = st.state.stock_snapshots || [];
        st.state.stock_snapshots.push(snap);
        st.state.stock_snapshots.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        st.save('scan-stock');
        closeSheet(true);
        toast(`주식 기록 저장 · 총 평가 ${fmtWon(snap.total_value)} (가계부와 따로)`);
      });
    },
  });
}

function confirmBill(parsed) {
  const flags = parsed.needs_check || [];
  const st = store().state;
  const cat = st.categories.find(c => c.type === 'expense' && c.sub_name === '아파트 관리비');
  const items = parsed.items || [];
  const itemRows = items.map(it => `<div class="row between" style="padding:4px 0;border-bottom:1px solid var(--line);min-height:30px"><span class="small bold">${esc(it.name)}${it.usage != null ? `<span class="muted" style="font-weight:600"> ${esc(String(it.usage))}${esc(it.unit || '')}</span>` : ''}${it.conflict ? ' <span class="check-need">중복 값 불일치</span>' : ''}</span><span class="small num bold">${it.amount != null ? esc(fmtWon(it.amount)) : '<span class="check-need">확인 필요</span>'}</span></div>`).join('');
  const html = `<div class="form-stack">
    <div class="card accent tight small">저장하면 납부 일정·가계부 지출·관리비 분석 카드에 한 번에 반영돼요.</div>
    <div class="form-grid">
      ${INPUT('sb-month', '청구월', parsed.billing_month || '', { type: 'month', need: flags.includes('billing_month') })}
      ${INPUT('sb-total', '총 납부액', parsed.total_amount != null ? parsed.total_amount : '', { inputmode: 'numeric', need: flags.includes('total_amount') })}
      ${INPUT('sb-due', '납부 마감일', parsed.due_date || '', { type: 'date', need: flags.includes('due_date') })}
      ${INPUT('sb-method', '자동납부 수단', parsed.payment_method || '', { ph: '예: 현대카드' })}
      ${INPUT('sb-diff', '전월 대비 증감(원)', parsed.mom_diff != null ? parsed.mom_diff : '', { inputmode: 'numeric', ph: '+면 상승' })}
      ${INPUT('sb-unpaid', '미납액', parsed.unpaid_amount != null ? parsed.unpaid_amount : '', { inputmode: 'numeric' })}
      ${INPUT('sb-discount', '할인액', parsed.discount_amount != null ? parsed.discount_amount : '', { inputmode: 'numeric' })}
    </div>
    <div class="card tight"><div class="small bold muted">상세 항목 ${items.length}개 ${items.length && items.some(i => i.amount == null) ? '<span class="check-need">일부 확인 필요</span>' : ''}</div><div class="mt4">${itemRows || '<div class="empty">상세 항목을 찾지 못했어요 — 총액만 저장해도 돼요</div>'}</div></div>
  </div>`;
  openSheet({
    title: '관리비 확인 · 가계 연동', html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장 & 가계 연동</button>',
    onMount(sheet) {
      let busy = false;
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        if (busy) return;
        const q = s => sheet.querySelector(s);
        const month = textOrNull(q('#sb-month').value);
        const total = numOrNull(q('#sb-total').value);
        if (!month) { toast('청구월을 입력해 주세요'); return; }
        if (!total || total <= 0) { toast('총 납부액을 입력해 주세요'); return; }
        busy = true;
        const s = store(); const state = s.state;
        const due = textOrNull(q('#sb-due').value);
        const billId = uid('bill');
        // 같은 청구월 기존 기록·거래·일정 정리(중복 등록 방지)
        const old = state.utility_bills.filter(b => b.billing_month === month);
        state.utility_bills = state.utility_bills.filter(b => b.billing_month !== month);
        for (const o of old) { state.transactions = state.transactions.filter(t => t.source_bill_id !== o.id); state.events = state.events.filter(ev => ev.bill_id !== o.id); }
        const bill = {
          id: billId, billing_month: month, total_amount: Math.round(total), mom_diff: numOrNull(q('#sb-diff').value),
          due_date: due, payment_method: textOrNull(q('#sb-method').value), unpaid_amount: numOrNull(q('#sb-unpaid').value),
          discount_amount: numOrNull(q('#sb-discount').value), items, needs_check: parsed.needs_check || [], saved_at: todayKST(),
        };
        state.utility_bills.push(bill);
        // 가계부 지출 (납부 마감일 기준 · 수정 시 변경 가능)
        const category = state.categories.find(c => c.type === 'expense' && c.sub_name === '아파트 관리비') || ensureCategory(state, 'expense', '주거·관리', '아파트 관리비');
        state.transactions.push({
          id: uid('tx'), created_at: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16),
          entry_date: due || `${month}-${monthRange(month).days}`, kind: 'expense', amount: Math.round(total), category_id: category.id,
          budget_scope: 'living', member: 'shared', payment_method: bill.payment_method, memo: `${month} 관리비`, photo_path: null, needs_check: (parsed.needs_check || []).length > 0, source_bill_id: billId,
        });
        category.use_count = (category.use_count || 0) + 1;
        // 납부 마감일 일정
        if (due) state.events.push({ id: uid('ev'), title: `${month} 관리비 납부`, date: due, time: null, owner: 'shared', kind: 'event', note: bill.payment_method || null, done: false, bill_id: billId });
        s.save('bill-save');
        closeSheet(true);
        toast(`관리비 ${fmtWon(total)} 저장 · 가계부·일정 연동 완료`);
      });
    },
  });
}

function confirmCheckup(parsed) {
  const flags = parsed.needs_check || [];
  const m = parsed.metrics || {};
  const fields = [
    ['height', '키 (cm)', 'decimal'], ['weight', '체중 (kg)', 'decimal'], ['bmi', 'BMI', 'decimal'], ['waist', '허리둘레 (cm)', 'decimal'],
    ['sbp', '수축기 혈압', 'numeric'], ['dbp', '이완기 혈압', 'numeric'], ['fbs', '공복혈당', 'numeric'],
    ['tc', '총콜레스테롤', 'numeric'], ['hdl', 'HDL', 'numeric'], ['ldl', 'LDL', 'numeric'], ['tg', '중성지방', 'numeric'],
    ['ast', 'AST', 'numeric'], ['alt', 'ALT', 'numeric'], ['ggt', 'γ-GTP', 'numeric'], ['creatinine', '크레아티닌', 'decimal'], ['egfr', 'eGFR', 'numeric'], ['hemoglobin', '혈색소', 'decimal'],
  ];
  const html = `<div class="form-stack">
    <div class="form-grid">
      <div class="field"><label for="ck-member">대상</label><select class="input" id="ck-member"><option value="me">${esc(memberName(store().state.profile, 'me'))}</option><option value="wife">${esc(memberName(store().state.profile, 'wife'))}</option></select></div>
      ${INPUT('ck-date', '검진일', parsed.date || todayKST(), { type: 'date', need: flags.includes('date') })}
      <div class="field"><label for="ck-overall">종합판정</label><input class="input" id="ck-overall" value="${esc(parsed.overall || '')}" placeholder="예: 정상A · 정상B · 질환의심"></div>
    </div>
    <div class="form-grid">
      ${fields.map(([k, label, im]) => INPUT(`ck-${k}`, label, m[k] != null ? m[k] : '', { inputmode: im, need: flags.includes(k) || (k === 'sbp' && flags.includes('blood_pressure')) || (k === 'dbp' && flags.includes('blood_pressure')) })).join('')}
    </div>
    <div class="tiny muted">흐리거나 못 읽은 칸은 비어 있어요. 저장 후 결과지에서 직접 채울 수 있어요. 이 분석은 의료 참고용이며 진단·치료는 의료진과 상담하세요.</div>
  </div>`;
  openSheet({
    title: '건강검진 결과지 확인 · 저장', html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      let busy = false;
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        if (busy) return;
        const q = s => sheet.querySelector(s);
        const date = textOrNull(q('#ck-date').value);
        if (!date) { toast('검진일을 입력해 주세요'); return; }
        busy = true;
        const metrics = {};
        for (const [k] of fields) { const v = numOrNull(q(`#ck-${k}`).value); if (v != null) metrics[k] = v; }
        if (metrics.height && metrics.weight && !metrics.bmi) metrics.bmi = Math.round(metrics.weight / ((metrics.height / 100) ** 2) * 10) / 10;
        const st = store();
        st.state.checkups.push({ id: uid('ck'), member: q('#ck-member').value, date, metrics, overall: textOrNull(q('#ck-overall').value), needs_check: flags, source: 'scan', saved_at: todayKST() });
        st.save('checkup-save');
        closeSheet(true);
        toast('건강검진 결과를 저장했어요');
      });
    },
  });
}

function confirmPayslip(parsed) {
  const flags = parsed.needs_check || [];
  const html = `<div class="form-stack">
    <div class="card soft tight small">급여명세서·건강보험료 캡처에서 읽은 후보 금액이에요. <b>확인 필요</b> 값을 확인한 뒤 저장하세요. 장기요양보험료는 제외한 건강보험료 본인부담금을 입력하세요.</div>
    <div class="form-grid">
      ${INPUT('ps-nhis', '건강보험료 (장기요양 제외)', parsed.health_insurance_fee != null ? parsed.health_insurance_fee : '', { inputmode: 'numeric', need: flags.includes('health_insurance_fee') })}
      ${INPUT('ps-net', '실수령액', parsed.net_pay != null ? parsed.net_pay : '', { inputmode: 'numeric', need: flags.includes('net_pay') })}
      <div class="field"><label for="ps-member">대상</label><select class="input" id="ps-member"><option value="me">${esc(memberName(store().state.profile, 'me'))}</option><option value="wife">${esc(memberName(store().state.profile, 'wife'))}</option></select></div>
    </div>
    <div class="row" style="gap:6px"><button class="btn primary grow" type="button" data-save-nhis>건강보험료로 저장</button><button class="btn soft grow" type="button" data-save-pay>이번 달 급여로 저장</button></div>
  </div>`;
  openSheet({
    title: '급여명세서 · 건강보험료 확인', html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>닫기</button>',
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('[data-cancel]').addEventListener('click', () => closeSheet(true));
      q('[data-save-nhis]').addEventListener('click', () => {
        const v = numOrNull(q('#ps-nhis').value);
        if (!v) { toast('건강보험료 금액을 입력해 주세요'); return; }
        const st = store();
        st.state.benefit_profile.nhis_premium = v;
        st.state.benefit_profile.nhis_type = st.state.benefit_profile.nhis_type || 'work';
        st.save('nhis-save'); closeSheet(true); toast(`건강보험료 ${fmtWon(v)} 저장 (확인 필요 — 실제 고지서 확인 권장)`);
      });
      q('[data-save-pay]').addEventListener('click', () => {
        const v = numOrNull(q('#ps-net').value);
        if (!v) { toast('실수령액을 입력해 주세요'); return; }
        const st = store(); const month = currentMonthKST(); const member = q('#ps-member').value;
        const prevInc = st.state.incomes[month] || {};
        const items = Array.isArray(prevInc[member + '_items'])
          ? prevInc[member + '_items'].map(x => ({ ...x }))
          : (prevInc[member] != null ? [{ id: `${member}-pay`, kind: 'pay', label: '본 급여', amount: Number(prevInc[member]) }] : []);
        const pi = items.findIndex(x => x.kind === 'pay');
        if (pi >= 0) items[pi] = { ...items[pi], amount: v };
        else items.unshift({ id: `${member}-pay`, kind: 'pay', label: '본 급여', amount: v });
        const total = items.reduce((a, x) => a + (Number(x.amount) || 0), 0);
        st.state.incomes[month] = { ...prevInc, [member]: total, [member + '_items']: items };
        st.save('income-save'); closeSheet(true); toast(`${memberName(st.state.profile, member)} 급여 ${fmtWon(v)} 저장`);
      });
    },
  });
}
