// OCR 텍스트 파서 — 로컬(Tesseract.js)로 읽은 텍스트 또는 직접 붙여넣은 텍스트에서 값 추출
// 원칙: 애매하면 null + needs_check. 날짜·금액을 지어내지 않는다.

export const BILL_ITEM_NAMES = [
  '일반관리비', '청소비', '소독비', '승강기유지비', '수선유지비', '제보험료', '경비비', '위탁관리비',
  '장기수선충당금', '대표회의운영비', '관리비차감', '관리비예치금',
  '전기료', '공동전기료', '승강기전기료', 'TV수신료', '수도료', '공동수도료', '난방비', '기본난방비', '공동난방비', '온수료',
];

function norm(text) {
  return String(text || '')
    .replace(/\r/g, '\n')
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/，/g, ',')
    .replace(/[ \t]+/g, ' ');
}
function toNum(s) {
  if (s == null) return null;
  const n = Number(String(s).replace(/[^0-9\-]/g, ''));
  return isNaN(n) ? null : n;
}
function firstNumAfter(line, idx) {
  const rest = line.slice(idx);
  const m = /(-?\s?[\d,]{2,})/.exec(rest.replace(/[^\d,\-\s]/g, ' ').replace(/\s+/g, ' ').length ? rest : rest);
  // 금액: 2자리 이상 숫자(콤마 허용), 사용량 단위 숫자는 제외하기 위해 뒤에 단위(kWh 등)가 붙지 않은 숫자 우선
  const re = /(-?)\s?(\d{1,3}(?:,\d{3})+|\d{3,})/g;
  let m2; let fallback = null;
  while ((m2 = re.exec(rest))) {
    const after = rest.slice(m2.index + m2[0].length);
    if (/^\s*(kWh|㎥|m3|MWh|MJ|톤|L|리터)/i.test(after)) { fallback = fallback ?? m2; continue; }
    const val = toNum(m2[2]);
    if (val == null) continue;
    return m2[1] === '-' ? -val : val;
  }
  if (fallback) { const v = toNum(fallback[2]); return fallback[1] === '-' ? -v : v; }
  return null;
}
function lineDate(line, fallbackYear) {
  // 2026.12.31 / 2026-12-31 / 2026년 12월 31일 / 12.31 / 12월 31일
  let m = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/.exec(line);
  if (m) return `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`;
  m = /(?:^|[^\d])(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?(?!\d)/.exec(line);
  if (m) {
    const y = fallbackYear || new Date(Date.now() + 9 * 3600e3).getUTCFullYear();
    return `${y}-${String(+m[1]).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`;
  }
  return null;
}
function nameMatches(line, name) {
  // 다른 항목명('공동전기료' 등) 안에 포함된 경우를 제외
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[^가-힣A-Za-z])${esc}(?:$|[^가-힣A-Za-z])`);
  return re.test(line);
}

export function parseBillText(rawText) {
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = {
    billing_month: null, total_amount: null, mom_diff: null, due_date: null,
    payment_method: null, unpaid_amount: null, discount_amount: null,
    items: [], needs_check: [],
  };
  const flag = (f) => { if (!out.needs_check.includes(f)) out.needs_check.push(f); };

  // 청구월
  for (const l of lines) {
    let m = /(20\d{2})\s*년\s*(\d{1,2})\s*월\s*(?:분)?/.exec(l);
    if (!m) m = /(20\d{2})\s*[.\-/]\s*(\d{1,2})\s*월?\s*분/.exec(l);
    if (m && (/(청구|관리비|납부|부과|고지)/.test(l) || !out.billing_month)) {
      const mm = String(+m[2]).padStart(2, '0');
      if (+m[2] >= 1 && +m[2] <= 12) { out.billing_month = `${m[1]}-${mm}`; if (/(분|청구|관리비|납부|부과|고지)/.test(l)) break; }
    }
  }
  if (!out.billing_month) flag('billing_month');
  const billYear = out.billing_month ? +out.billing_month.slice(0, 4) : null;

  // 총액
  const totalKeys = ['총 납부금액', '납부금액', '총 청구금액', '청구금액', '총 합계', '합계금액', '합계'];
  let totalBest = null;
  for (const k of totalKeys) {
    for (const l of lines) {
      if (!l.includes(k)) continue;
      if (/(전월|미납|할인|납기|예치|차감)/.test(l) && !/(총|합계)/.test(l)) continue;
      const idx = l.indexOf(k) + k.length;
      let v = firstNumAfter(l, idx);
      if (v == null && l.includes('합계')) {
        const all = l.match(/\d{1,3}(?:,\d{3})+|\d{5,}/g);
        if (all && all.length) v = toNum(all[all.length - 1]);
      }
      if (v != null && v > 1000) { totalBest = v; break; }
    }
    if (totalBest != null) break;
  }
  out.total_amount = totalBest;
  if (out.total_amount == null) flag('total_amount');

  // 납부 마감일
  for (const l of lines) {
    if (/(납부\s*마감|납기\s*일|납부\s*기한|마감일)/.test(l)) {
      const d = lineDate(l, billYear);
      if (d) { out.due_date = d; break; }
      // 날짜가 다음 줄에 있을 수 있음
    }
  }
  if (!out.due_date) {
    const i = lines.findIndex(l => /(납부\s*마감|납기\s*일|납부\s*기한)/.test(l));
    if (i >= 0 && lines[i + 1]) {
      const d = lineDate(lines[i + 1], billYear);
      if (d) out.due_date = d;
    }
  }
  if (out.due_date && billYear && out.due_date.slice(0, 4) < out.billing_month.slice(0, 4)) out.due_date = `${billYear}-${out.due_date.slice(5)}`;
  if (!out.due_date) flag('due_date');

  // 자동납부 수단
  for (const l of lines) {
    if (/(자동\s*납부|납부\s*방법|결제\s*수단|출금\s*계좌|카드)/.test(l)) {
      const m = /(현대카드|삼성카드|신한카드|KB국민카드|국민카드|롯데카드|하나카드|NH농협카드|농협카드|BC카드|비씨카드|우리카드|카카오뱅크|계좌\s*이체|자동\s*이체|가상\s*계좌)/.exec(l);
      if (m) { out.payment_method = m[0].replace(/\s+/g, ' ').trim(); break; }
      if (/(자동\s*납부)/.test(l)) { out.payment_method = l.replace(/.*(자동\s*납부)/, '$1').trim().slice(0, 24); break; }
    }
  }
  // 전월 대비
  for (const l of lines) {
    if (/(전월\s*대비|전월비교|전월\s*증감)/.test(l)) {
      const m = /(▲|▼|\+|\-)\s?([\d,]{2,})/.exec(l);
      if (m) { out.mom_diff = (m[1] === '▼' || m[1] === '-') ? -toNum(m[2]) : toNum(m[2]); break; }
      const v = firstNumAfter(l, l.search(/(전월\s*대비|전월비교|전월\s*증감)/));
      if (v != null) { out.mom_diff = v; break; }
    }
  }
  // 미납 / 할인
  for (const l of lines) {
    if (/미납/.test(l) && out.unpaid_amount == null) { const m = /(?:미납[^\d]{0,8})([\d,]{2,})/.exec(l); if (m) out.unpaid_amount = toNum(m[1]); }
    if (/할인/.test(l) && out.discount_amount == null) { const m = /(?:할인[^\d]{0,8})([\d,]{2,})/.exec(l); if (m) out.discount_amount = toNum(m[1]); }
  }

  // 상세 항목 — 이름·금액·사용량·증감 (여러 장 병합: 같은 항목 중복 제거)
  const seen = new Map();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    for (const name of BILL_ITEM_NAMES) {
      if (!nameMatches(l, name)) continue;
      const idx = l.indexOf(name) >= 0 ? l.indexOf(name) + name.length : name.length;
      let amount = firstNumAfter(l.slice(0, l.length), l.indexOf(name) >= 0 ? l.indexOf(name) + name.length : 0);
      let usageSrc = l;
      let amountLine = l;
      if (amount == null && lines[i + 1] && /^[\d,\s▲▼+\-]+$/.test(lines[i + 1].trim().replace(/(kWh|㎥|m3|MWh|MJ|톤|원)/gi, ''))) {
        amountLine = lines[i + 1];
        amount = firstNumAfter(lines[i + 1], 0);
        usageSrc = lines[i + 1];
      }
      // 사용량
      let usage = null, unit = null;
      const um = /(\d+(?:\.\d+)?)\s*(kWh|㎥|m3|MWh|MJ|톤)/i.exec(usageSrc);
      if (um) { usage = Number(um[1]); unit = um[2] === 'm3' ? '㎥' : um[2]; }
      // 증감
      let diff = null;
      const dm = /(▲|▼|\+|\-)\s?([\d,]{2,})/.exec(usageSrc.slice(usageSrc.indexOf(name) >= 0 ? usageSrc.indexOf(name) + name.length : 0));
      if (dm) diff = (dm[1] === '▼' || dm[1] === '-') ? -toNum(dm[2]) : toNum(dm[2]);
      // 사용량으로 오인한 금액 보정: amount가 usage와 같고 사용량 단위가 바로 뒤라면 다음 숫자 사용
      if (amount != null && usage != null && amount === usage) {
        const re2 = /(\d{1,3}(?:,\d{3})+|\d{3,})/g; let mm; const tail = l.slice(l.indexOf(name) + name.length);
        while ((mm = re2.exec(tail))) { const after = tail.slice(mm.index + mm[0].length); if (/^\s*(kWh|㎥|m3|MWh)/i.test(after)) continue; amount = toNum(mm[1]); break; }
      }
      const item = { name, amount, usage, unit, diff_prev: diff };
      const prev = seen.get(name);
      if (!prev) { seen.set(name, item); }
      else if (prev.amount == null && item.amount != null) { seen.set(name, { ...prev, ...item, diff_prev: prev.diff_prev != null ? prev.diff_prev : item.diff_prev, usage: prev.usage != null ? prev.usage : item.usage, unit: prev.unit || item.unit }); }
      else if (prev.amount != null && item.amount != null && prev.amount !== item.amount) { prev.conflict = true; }
      break; // 한 줄에 한 항목
    }
  }
  out.items = Array.from(seen.values());
  // 금액이 하나도 없으면 items 비움 처리하지 않고 그대로 두되 total 확인용으로만 사용
  return out;
}

// 결제·영수증 다건 파서 — 종이 영수증 / 카드 앱 결제내역 목록 / 문자·앱 결제알림 캡처
// 반환: [{date, time, merchant, amount, method, status(승인/취소/할부), needs_check}]
export function parsePaymentLog(rawText) {
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = [];
  const today = new Date(Date.now() + 9 * 3600e3);
  const curYear = today.getUTCFullYear();
  const todayStr = today.toISOString().slice(0, 10);
  const dateRe = /(?:(20\d{2})\s*[.\-/년]\s*)?(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/;
  const timeRe = /(\d{1,2}:\d{2})/;
  const cardRe = /(현대카드|삼성카드|신한카드|KB국민카드|국민카드|롯데카드|하나카드|NH농협카드|농협카드|BC카드|비씨카드|우리카드|카카오뱅크|토스뱅크|체크카드|카카오페이|네이버페이|페이코|계좌이체|신용카드|체크)/;
  const skipRe = /(승인\s*내역|결제\s*내역|이용\s*내역|합계|조회|명세서|총\s*결제|오늘의|카드\s*번호|승인\s*번호|가맹점\s*번호)/;
  const statusOf = (l) => (/취소/.test(l) ? '취소' : /할부/.test(l) ? '할부' : '승인');
  const stripWords = (l) => l.replace(dateRe, ' ').replace(timeRe, ' ').replace(cardRe, ' ')
    .replace(/승인|취소|할부|일시불|결제|원|₩|\d[\d,]*/g, ' ').replace(/[()\[\]·•\-:]/g, ' ').replace(/\s+/g, ' ').trim();
  const amountOf = (l) => {
    const cleaned = l.replace(timeRe, ' ').replace(dateRe, ' ');
    const won = cleaned.match(/(-?\s?\d{1,3}(?:,\d{3})+|-?\s?\d{3,})\s*원/);
    if (won) { const n = Number(won[0].replace(/[^\d]/g, '')); return won[0].trim().startsWith('-') ? -n : n; }
    const nums = (cleaned.match(/-?\d{1,3}(?:,\d{3})+|-?\d{3,}/g) || []).map(x => Number(x.replace(/[^\d-]/g, ''))).filter(n => Math.abs(n) >= 100 && Math.abs(n) < 100000000);
    if (!nums.length) return null;
    return nums.sort((a, b) => Math.abs(b) - Math.abs(a))[0];
  };
  let ctxDate = null, ctxTime = null, pending = null;
  for (const line of lines) {
    const dm = dateRe.exec(line);
    let isDateLine = false;
    if (dm && (+dm[2] >= 1 && +dm[2] <= 12) && (+dm[3] >= 1 && +dm[3] <= 31)) {
      const y = dm[1] ? Number(dm[1]) : curYear;
      ctxDate = `${y}-${String(+dm[2]).padStart(2, '0')}-${String(+dm[3]).padStart(2, '0')}`;
      const tm = timeRe.exec(line); ctxTime = tm ? tm[1] : null;
      isDateLine = true;
    }
    const amt = amountOf(line);
    let merchant = null;
    if (/[\uAC00-\uD7A3]{2,}/.test(stripWords(line)) && !skipRe.test(line) && !cardRe.test(line.replace(cardRe, (m) => ''))) {
      const c = stripWords(line);
      if (c.length >= 2 && !/^[\d\s]+$/.test(c)) merchant = c.slice(0, 28);
    }
    if (merchant && /(카드|페이|은행|계좌이체)/.test(merchant) && merchant.replace(/(카드|페이|은행|계좌이체)/g, '').trim().length < 2) merchant = null;
    if (amt != null && Math.abs(amt) >= 100) {
      const name = merchant || pending;
      if (name) {
        const method = (cardRe.exec(line) || [])[1] || null;
        out.push({ date: ctxDate || todayStr, time: ctxTime, merchant: name, amount: Math.abs(amt), method, status: statusOf(line), needs_check: !ctxDate || !merchant });
        pending = null;
        ctxDate = ctxDate && isDateLine ? ctxDate : ctxDate;
      } else if (merchant) pending = merchant;
    } else if (merchant && !isDateLine) {
      pending = merchant;
    }
  }
  const seen = new Set(); const dedup = [];
  for (const e of out) { const k = `${e.date}|${e.merchant}|${e.amount}|${e.status}`; if (seen.has(k)) continue; seen.add(k); dedup.push(e); }
  return dedup;
}

export function parseReceiptText(rawText) {
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = { amount: null, date: null, merchant: null, guess_sub: null, guess_group: null, needs_check: [] };
  const flag = f => { if (!out.needs_check.includes(f)) out.needs_check.push(f); };
  for (const l of lines) {
    if (/(합계|총액|결제\s*금액|승인\s*금액|받을\s*금액|총\s*결제)/.test(l)) {
      const all = l.match(/\d{1,3}(?:,\d{3})+|\d{4,}/g);
      if (all && all.length) { out.amount = Math.max(...all.map(toNum)); break; }
    }
  }
  if (out.amount == null) {
    const all = text.match(/\d{1,3}(?:,\d{3})+|\d{4,}/g);
    if (all && all.length) out.amount = Math.max(...all.map(toNum));
  }
  if (out.amount == null) flag('amount');
  for (const l of lines) {
    const m = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/.exec(l);
    if (m) { out.date = `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`; break; }
  }
  if (!out.date) {
    const m = /(?:^|\s)(\d{1,2})\s*[./]\s*(\d{1,2})(?:\s|$)/.exec(text);
    if (m) {
      const y = new Date(Date.now() + 9 * 3600e3).getUTCFullYear();
      out.date = `${y}-${String(+m[1]).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`;
    }
  }
  if (!out.date) flag('date');
  for (const l of lines) {
    if (/^[\d\s,.\-▲▼]+$/.test(l)) continue;
    if (/(영수증|매출표|신용승인|결제내역|카드번호|승인번호)/.test(l)) continue;
    const cleaned = l.replace(/[^\uAC00-\uD7A3A-Za-z0-9\s&().]/g, '').trim();
    if (cleaned.length >= 2) { out.merchant = cleaned.slice(0, 30); break; }
  }
  if (!out.merchant) flag('merchant');
  return out;
}

export function parseExpiryText(rawText) {
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = { name: null, expires_on: null, quantity: null, unit: null, needs_check: [] };
  const flag = f => { if (!out.needs_check.includes(f)) out.needs_check.push(f); };
  const dateRe = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/g;
  let best = null;
  for (const l of lines) {
    let m; dateRe.lastIndex = 0;
    while ((m = dateRe.exec(l))) {
      const cand = { date: `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`, score: 0 };
      if (/(유통기한|소비기한|까지|EXP|exp)/i.test(l)) cand.score += 2;
      if (/(제조|생산)/.test(l)) cand.score -= 2;
      if (!best || cand.score > best.score) best = cand;
    }
  }
  if (best) out.expires_on = best.date;
  else {
    // 2자리 연도 (26.12.05) 또는 월.일
    for (const l of lines) {
      if (!/(유통|소비|까지|EXP)/i.test(l)) continue;
      const m = /(\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})/.exec(l);
      if (m) { out.expires_on = `20${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`; break; }
    }
  }
  if (!out.expires_on) flag('expires_on');
  for (const l of lines) {
    if (/^[\d\s,.\-]+$/.test(l)) continue;
    if (/(유통기한|소비기한|제조일|까지|영양정보|원재료|내용량)/.test(l)) continue;
    const cleaned = l.replace(/[^\uAC00-\uD7A3A-Za-z0-9\s()]/g, '').trim();
    if (cleaned.length >= 2 && cleaned.length <= 30) { out.name = cleaned; break; }
  }
  if (!out.name) flag('name');
  const qm = /(\d+(?:\.\d+)?)\s*(개|팩|봉지|봉|병|캔|박스|입|g|kg|ml|L|매)/.exec(text);
  if (qm) { out.quantity = Number(qm[1]); out.unit = qm[2]; }
  return out;
}

export function parseLabelText(rawText) {
  const text = norm(rawText);
  const out = { brand: null, model_name: null, kind_hint: null, needs_check: [] };
  for (const b of ['삼성', 'LG', '코웨이', '다이슨', '쿠쿠', 'SK매직', '위니아', '캐리어', '샤오미']) {
    if (text.includes(b)) { out.brand = b === '삼성' ? '삼성' : b; break; }
  }
  const cands = text.match(/[A-Z]{2,}[A-Z0-9]*[-]?\d{2,}[A-Z0-9\-]{2,}/g) || [];
  const filtered = cands.filter(c => c.length >= 6 && /[0-9]/.test(c) && c.replace(/[^A-Z0-9]/g, '').length >= 6);
  filtered.sort((a, b) => b.length - a.length);
  if (filtered.length) out.model_name = filtered[0].toUpperCase();
  if (!out.model_name) out.needs_check.push('model_name');
  if (!out.brand) out.needs_check.push('brand');
  const kinds = ['식기세척기', '정수기', '로봇청소기', '에어컨', '공기청정기', '세탁기', '건조기', '비데'];
  for (const k of kinds) if (text.includes(k)) { out.kind_hint = k; break; }
  return out;
}

export function parseConsumableText(rawText) {
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = { name: null, quantity: null, unit: null, needs_check: [] };
  for (const l of lines) {
    if (/^[\d\s,.\-xX×]+$/.test(l)) continue;
    const cleaned = l.replace(/[^\uAC00-\uD7A3A-Za-z0-9\s()]/g, '').trim();
    if (cleaned.length >= 2 && cleaned.length <= 30) { out.name = cleaned; break; }
  }
  const qm = /(\d+)\s*(롤|팩|개|입|병|봉|매|캔|박스|L|ml|g|kg)/.exec(text);
  if (qm) { out.quantity = Number(qm[1]); out.unit = qm[2]; }
  if (!out.name) out.needs_check.push('name');
  return out;
}

// 주식 잔고(나무증권 등) 캡처 파서 — 계좌유형·총 평가금액·예수금·투자원금·평가손익·수익률·보유종목 메모
export function parseStockText(rawText) {
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = { date: null, account_type: null, total_value: null, cash: null, principal: null, pnl: null, return_pct: null, holdings_memo: null, needs_check: [] };
  const flag = f => { if (!out.needs_check.includes(f)) out.needs_check.push(f); };
  // 기준일
  for (const l of lines) {
    let m = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/.exec(l);
    if (m) { out.date = `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`; break; }
  }
  if (!out.date) {
    for (const l of lines) { const m = /(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*(?:기준|현재|조회)/.exec(l); if (m) { out.date = `${new Date(Date.now() + 9 * 3600e3).getUTCFullYear()}-${String(+m[1]).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`; break; } }
  }
  if (!out.date) flag('date');
  // 계좌 유형
  for (const l of lines) {
    const m = /(ISA|CMA|연금저축|IRP|종합위탁|위탁|일반)/i.exec(l);
    if (m) { const v = m[1].toUpperCase(); out.account_type = v === 'ISA' ? 'ISA' : v === 'CMA' ? 'CMA' : v === 'IRP' || v === '연금저축' ? 'IRP·연금저축' : (v === '종합위탁' || v === '위탁' ? '일반' : m[1]); break; }
  }
  if (!out.account_type) flag('account_type');
  const numOf = (re) => {
    const kwRe = new RegExp('(?:' + re.source + ')[^\\d\\-+]{0,12}([-+]?\\d[\\d,]*(?:\\.\\d+)?)');
    for (const l of lines) {
      if (!re.test(l)) continue;
      const m = kwRe.exec(l);
      if (m) return m[1].replace(/,/g, '');
    }
    return null;
  };
  const tv = numOf(/총\s*평가\s*금액|총평가금액|평가\s*금액|총\s*자산|평가\s*합계|평가금액/);
  if (tv != null && !isNaN(Number(tv))) out.total_value = Math.round(Number(tv)); else flag('total_value');
  const csh = numOf(/예수금|주문\s*가능\s*금액|주문가능금액|주문가능|D\+2|현금/);
  if (csh != null && !isNaN(Number(csh))) out.cash = Math.round(Number(csh)); else flag('cash');
  const pr = numOf(/투자\s*원금|매입\s*금액|매입금액|총\s*매입|원금/);
  if (pr != null && !isNaN(Number(pr))) out.principal = Math.round(Number(pr)); else flag('principal');
  const pn = numOf(/평가\s*손익\s*률|평가\s*손익률|평가\s*손익|손익\s*합계|평가\s*손익금/);
  if (pn != null && !isNaN(Number(pn))) out.pnl = Math.round(Number(pn)); else flag('pnl');
  for (const l of lines) {
    if (!/수익률|평가\s*손익률/.test(l)) continue;
    const m = /([-+]?\d+(?:\.\d+)?)\s*%/.exec(l);
    if (m) { out.return_pct = Number(m[1]); break; }
  }
  if (out.return_pct == null) flag('return_pct');
  // 보유종목 메모: 종목명/수량/비중 라인 후보 (계좌번호·긴 숫자 자동 마스킹)
  const skip = /(총\s*평가|평가\s*손익|예수금|투자\s*원금|매입|수익률|계좌\s*번호|계좌번호|조회|잔고|자산현황)/;
  const holdLines = lines.filter(l => !skip.test(l) && /[가-힣A-Za-z]{2,}/.test(l) && /(주|%|비중|현재가|평균|수량|보유)/.test(l) && l.length <= 60).slice(0, 16);
  if (holdLines.length) out.holdings_memo = holdLines.join(' / ').replace(/\d{6,}(?:-\d+)?/g, '****');
  else flag('holdings_memo');
  // 계좌번호성 긴 숫자 마스킹
  if (out.holdings_memo) out.holdings_memo = out.holdings_memo.replace(/\b\d[\d-]{7,}\b/g, '****');
  return out;
}

export function parseCheckupText(rawText) {
  // 건강검진 결과지 OCR 텍스트 → 핵심 지표 후보. 애매하면 null + needs_check
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = { date: null, metrics: {}, overall: null, needs_check: [] };
  const flag = f => { if (!out.needs_check.includes(f)) out.needs_check.push(f); };
  // 검진일
  for (const l of lines) {
    if (/(검진일|검사일|수검일|진료일)/.test(l)) {
      let m = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/.exec(l);
      if (!m) m = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]?/.exec(l);
      if (m) { out.date = `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3] || 1).padStart(2, '0')}`; break; }
    }
  }
  if (!out.date) {
    for (const l of lines) {
      const m = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/.exec(l);
      if (m) { out.date = `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`; break; }
    }
  }
  if (!out.date) flag('date');
  const near = (keyword, idx = 0) => {
    let hits = 0;
    const kwRe = new RegExp('(?:' + keyword.source + ')[^\\d\\-]{0,14}(-?\\d+(?:\\.\\d+)?)', keyword.flags.includes('i') ? 'i' : '');
    for (let i = 0; i < lines.length; i++) {
      if (!keyword.test(lines[i])) continue;
      if (hits++ < idx) continue;
      // 같은 줄에 여러 지표가 있어도 키워드 바로 뒤 숫자를 우선 추출 (예: "AST 28 ALT 45 γ-GTP 55")
      let m = kwRe.exec(lines[i]);
      if (!m) m = /(-?\d+(?:\.\d+)?)/.exec(lines[i].replace(keyword, ' '));
      if (!m && lines[i + 1]) m = /(-?\d+(?:\.\d+)?)/.exec(lines[i + 1]);
      return m ? Number(m[1]) : null;
    }
    return null;
  };
  const set = (key, val) => { if (val != null && !isNaN(val)) out.metrics[key] = val; };
  set('height', near(/신장|키\s*\(?cm\)?/));
  set('weight', near(/체중|몸무게/));
  set('bmi', near(/체질량\s*지수|BMI/i));
  set('waist', near(/허리\s*둘레/));
  // 혈압 (수축기/이완기)
  for (const l of lines) {
    if (/혈압/.test(l)) {
      let m = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(l);
      if (!m && lines[lines.indexOf(l) + 1]) m = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(lines[lines.indexOf(l) + 1]);
      if (m) { out.metrics.sbp = Number(m[1]); out.metrics.dbp = Number(m[2]); break; }
    }
  }
  set('fbs', near(/공복\s*혈당|혈당/));
  set('tc', near(/총\s*콜레스테롤|총콜레스테롤/));
  set('hdl', near(/HDL\s*콜레스테롤|HDL/i));
  set('ldl', near(/LDL\s*콜레스테롤|LDL/i));
  set('tg', near(/중성\s*지방|중성지방/));
  set('ast', near(/\bAST\b|SGOT/i));
  set('alt', near(/\bALT\b|SGPT/i));
  set('ggt', near(/γ\s*-?\s*GTP|감마\s*지티피|r-?GTP/i));
  set('creatinine', near(/크레아티닌|creatinine/i));
  set('egfr', near(/eGFR|사구체\s*여과율/i));
  set('hemoglobin', near(/혈색소|헤모글로빈|hemoglobin/i));
  for (const l of lines) {
    const m = /(정상\s*[AB]|질환\s*의심|유질환자|건강\s*주의)/.exec(l);
    if (m && (/(종합|판정|소견|결과)/.test(l) || out.overall == null)) { out.overall = m[1].replace(/\s+/g, ''); if (/(종합|판정)/.test(l)) break; }
  }
  const keys = ['height', 'weight', 'bmi', 'waist', 'fbs', 'tc', 'hdl', 'ldl', 'tg', 'ast', 'alt', 'ggt', 'creatinine', 'egfr', 'hemoglobin'];
  if (out.metrics.sbp == null || out.metrics.dbp == null) flag('blood_pressure');
  for (const k of keys) if (out.metrics[k] == null) flag(k);
  if (!out.overall) flag('overall');
  return out;
}

export function parsePayslipText(rawText) {
  // 급여명세서·건강보험료 캡처 — 건강보험료(장기요양 제외)와 실수령액 후보
  const text = norm(rawText);
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const out = { health_insurance_fee: null, net_pay: null, needs_check: [] };
  for (const l of lines) {
    if (l.includes('건강보험료') && !l.includes('장기요양')) {
      // 같은 줄에 금액이 있으면, 없으면 다음 숫자 줄
      let m = /건강보험료[^\d]{0,10}([\d,]{3,})/.exec(l);
      if (!m) {
        const idx = lines.indexOf(l);
        if (lines[idx + 1]) m = /([\d,]{3,})/.exec(lines[idx + 1]);
      }
      if (m) { out.health_insurance_fee = toNum(m[1]); break; }
    }
  }
  for (const l of lines) {
    if (/(실수령액|차인지급액|실\s*지급액)/.test(l)) {
      let m = /(?:실수령액|차인지급액|실\s*지급액)[^\d]{0,10}([\d,]{3,})/.exec(l);
      if (!m) { const idx = lines.indexOf(l); if (lines[idx + 1]) m = /([\d,]{3,})/.exec(lines[idx + 1]); }
      if (m) { out.net_pay = toNum(m[1]); break; }
    }
  }
  if (out.health_insurance_fee == null) out.needs_check.push('health_insurance_fee');
  if (out.net_pay == null) out.needs_check.push('net_pay');
  return out;
}
