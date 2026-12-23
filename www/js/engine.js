// 계산 엔진 — 고정 총액·가용·배분 추천(§4·§5)·D-day·케어 임박·로봇청소기 다음 청소
import {
  todayKST, currentMonthKST, parseDate, addDays, diffDays, daysInMonth, monthRange, monthOf,
  ddayInfo, uid, fmtWon, fmtMan, fridgeEffectiveExpiry, openedShelfDaysFor, memberName,
  eventCovers, eventEndDate, eventSpanDays,
} from './util.js';

let runtimeMacro = null;   // data/macro_ko.json (번들 기본값)
let runtimeLatest = null;  // data/macro_latest.json (공개 자료 자동 갱신 · GitHub Actions)
export function setRuntimeMacro(json) { runtimeMacro = json || null; }
export function setRuntimeLatestMacro(json) { runtimeLatest = json || null; }
export function getLatestMacro() { return runtimeLatest; }
export function hasManualMacro(state) { return !!(state && state.settings && state.settings.macro); }
export function getMacro(state) {
  // 우선순위: 사용자가 직접 넣은 값 > 자동 갱신값(없으면 캐시·번들 기본값)
  const m = (state && state.settings && state.settings.macro) || runtimeLatest || runtimeMacro || null;
  return m || { as_of: null, indicators: {}, fetch_status: 'manual', thresholds: { tight_cpi: 3.0, tight_base_rate: 3.5, easing_cpi: 2.5 } };
}
export function regimeOf(macro) {
  const ind = (macro && macro.indicators) || {};
  const cpi = ind.cpi_yoy && ind.cpi_yoy.value != null ? Number(ind.cpi_yoy.value) : null;
  const base = ind.base_rate && ind.base_rate.value != null ? Number(ind.base_rate.value) : null;
  const prev = ind.base_rate && ind.base_rate.prev != null ? Number(ind.base_rate.prev) : null;
  if (cpi == null && base == null) return 'unknown';
  const th = (macro && macro.thresholds) || { tight_cpi: 3.0, tight_base_rate: 3.5, easing_cpi: 2.5 };
  if ((cpi != null && cpi >= th.tight_cpi) || (base != null && base >= th.tight_base_rate)) return 'tight';
  if (prev != null && base != null && base < prev && cpi != null && cpi < th.easing_cpi) return 'easing';
  return 'neutral';
}
export const REGIME_LABEL = { tight: '금리·물가 높음', easing: '금리·물가 낮음', neutral: '보통', unknown: '미입력' };

// ── 카테고리 ───────────────────────────────
export function catById(state, id) {
  return state.categories.find(c => c.id === id) || null;
}
export function ensureCategory(state, type, groupName, subName) {
  let c = state.categories.find(x => x.type === type && x.group_name === groupName && x.sub_name === subName);
  if (c) { if (!c.is_active) c.is_active = true; return c; }
  c = { id: uid(type === 'transfer' ? 'trf' : type === 'income' ? 'inc' : 'exp'), type, group_name: groupName, sub_name: subName, icon: '🏷️', is_active: true, sort_order: 9999, is_system: false, use_count: 0 };
  state.categories.push(c);
  return c;
}
export function categoryLabel(state, id) {
  const c = catById(state, id);
  return c ? `${c.group_name} · ${c.sub_name}` : '분류 미정';
}
export function isMedicalCategory(state, id) {
  const c = catById(state, id);
  return !!c && c.type === 'expense' && c.group_name.indexOf('의료') >= 0;
}
export function isHousingCategory(state, id) {
  const c = catById(state, id);
  return !!c && c.type === 'expense' && c.group_name.indexOf('주거') >= 0;
}

// ── 고정 항목 ───────────────────────────────
export function monthlyAmount(r) {
  if (!r || r.amount == null) return 0;
  const cm = r.cycle_months || 1;
  return Math.round(Number(r.amount) / cm);
}
export function missingFieldsOf(r, sub) {
  const miss = [];
  if (!r.institution) miss.push('금융사');
  if (r.amount == null) miss.push('금액');
  if (r.kind !== 'allowance' && !r.pay_day) miss.push('이체일');
  if (r.date_kind && !r.due_date) miss.push(r.date_kind === 'maturity' ? '만기일' : '갱신일');
  if (r.kind !== 'allowance' && !r.source_account) miss.push('출금 계좌');
  if (r.is_flexible === null || r.is_flexible === undefined) miss.push('자유적립식 여부');
  if (sub && r.kind === 'subscription') {
    if (!sub.plan_name) miss.push('요금제');
    if (!sub.payment_method) miss.push('결제수단');
  }
  return miss;
}
export function getFixedSummary(state) {
  const active = state.recurring.filter(r => r.status === 'active');
  const activeFixed = active.filter(r => r.budget_treatment !== 'living');
  const total = activeFixed.reduce((a, r) => a + monthlyAmount(r), 0);
  const pausedCount = state.recurring.filter(r => r.status === 'paused').length;
  const cancelPlannedCount = state.recurring.filter(r => r.status === 'cancel_planned').length;
  const missingAmountCount = activeFixed.filter(r => r.amount == null).length;
  let missingFieldCount = 0;
  for (const r of state.recurring) {
    if (r.status === 'canceled') continue;
    missingFieldCount += missingFieldsOf(r, state.subscriptions[r.id]).length;
  }
  const livingFixed = active.filter(r => r.budget_treatment === 'living').reduce((a, r) => a + monthlyAmount(r), 0);
  return { total, activeFixed, pausedCount, cancelPlannedCount, missingAmountCount, missingFieldCount, livingFixed, activeCount: active.length };
}

export function getSubscriptions(state) {
  const out = [];
  for (const r of state.recurring) {
    if (r.kind !== 'subscription') continue;
    const sub = state.subscriptions[r.id] || {};
    const monthly = r.amount != null ? Math.round(Number(r.amount) / (r.cycle_months || 1)) : null;
    out.push({ ...r, sub, monthly });
  }
  return out;
}
export function subscriptionTotals(state) {
  const subs = getSubscriptions(state).filter(s => s.status === 'active' || s.status === 'cancel_planned');
  const by = { me: 0, wife: 0, shared: 0 };
  let total = 0, unknown = 0;
  for (const s of subs) {
    if (s.monthly == null) { unknown++; continue; }
    total += s.monthly;
    const o = s.sub.account_owner || s.owner || 'shared';
    by[o in by ? o : 'shared'] += s.monthly;
  }
  return { total, by, unknown, count: subs.length };
}

// ── 월 수입·거래 ───────────────────────────────
// 월 수입은 여러 번·여러 항목(월 초 복리후생비 / 월 중순 본 급여 / 추가 수입)으로 나뉘어도 합산 누적된다.
// incomes[month] = { me, wife, me_items: [{id, kind:'pay'|'benefit'|'extra', label, amount}], wife_items: [...] }
// (기존에는 me/wife 숫자만 저장 — 항목이 없으면 그 값을 '본 급여' 항목으로 되돌려 읽는다.)
export function getIncomeItems(inc, member) {
  const items = inc && Array.isArray(inc[member + '_items']) ? inc[member + '_items'].filter(x => x && x.amount != null && x.amount !== '') : null;
  if (items && items.length) return items;
  const v = inc ? inc[member] : null;
  return v != null ? [{ id: member + '-pay', kind: 'pay', label: '본 급여', amount: Number(v) }] : [];
}
export function incomeItemsTotal(items) {
  if (!Array.isArray(items) || !items.length) return null;
  return items.reduce((a, x) => a + (Number(x.amount) || 0), 0);
}
export function incomeTotalOf(inc, member) {
  const items = getIncomeItems(inc, member);
  if (items.length) return incomeItemsTotal(items);
  return null;
}
export function getMonthIncome(state, month) {
  const inc = state.incomes[month] || {};
  const me = incomeTotalOf(inc, 'me');
  const wife = incomeTotalOf(inc, 'wife');
  const hasInput = me != null || wife != null;
  const total = (me || 0) + (wife || 0);
  let prevMonth = null, prevLabel = null;
  for (const k of Object.keys(state.incomes).sort().reverse()) {
    if (k < month) {
      const pm = incomeTotalOf(state.incomes[k], 'me'), pw = incomeTotalOf(state.incomes[k], 'wife');
      if (pm != null || pw != null) { prevMonth = k; prevLabel = (pm || 0) + (pw || 0); break; }
    }
  }
  return { me, wife, total, hasInput, prevMonth, prevTotal: prevLabel };
}
export function getMonthTxs(state, month) {
  return state.transactions.filter(t => monthOf(t.entry_date) === month);
}
export function getTxSums(state, month) {
  const txs = getMonthTxs(state, month);
  let expense = 0, livingExpense = 0, income = 0, transfer = 0;
  const byDay = {};
  for (const t of txs) {
    const d = t.entry_date;
    if (!byDay[d]) byDay[d] = { exp: 0, inc: 0, trf: 0, count: 0 };
    if (t.kind === 'expense') {
      expense += t.amount; byDay[d].exp += t.amount;
      if (t.budget_scope !== 'other') livingExpense += t.amount;
    } else if (t.kind === 'income') { income += t.amount; byDay[d].inc += t.amount; }
    else { transfer += t.amount; byDay[d].trf += t.amount; }
    byDay[d].count++;
  }
  return { txs, expense, livingExpense, income, transfer, byDay };
}
export function getActivePlan(state, month) {
  return state.allocation_plans.find(p => p.month === month && p.is_active) || null;
}
export function getLivingBudget(state, month) {
  const plan = getActivePlan(state, month);
  if (plan && plan.living_bucket != null) return plan.living_bucket;
  return state.settings.living_budget || 0;
}
export function daysLeftInMonth(month, today) {
  const t = today || todayKST();
  if (monthOf(t) === month) return Math.max(1, daysInMonth(+month.slice(0, 4), +month.slice(5, 7)) - +t.slice(8, 10) + 1);
  if (month < monthOf(t)) return 0;
  return daysInMonth(+month.slice(0, 4), +month.slice(5, 7));
}

// ── 배분 추천 엔진 (§4·§5) ───────────────────────────────
export const STAGE_LABEL = { none: '자녀 계획 없음', preparing: '임신 준비·난임 치료 중', pregnant: '임신 중', parenting: '출산·육아 중' };
// v1.2.0: 쓰임새 카드의 한 줄 요약용 짧은 라벨
export const STAGE_SHORT = { none: '자녀 계획 없음', preparing: '임신 준비 중', pregnant: '임신 중', parenting: '육아 중' };
export const WORK_LABEL = { normal: '일하는 중', paid_leave: '유급 휴직', unpaid_leave: '무급 휴직', parental_leave: '육아휴직' };
export const HOUSING_LABEL = { own: '내 집', jeonse: '전세', monthly_rent: '월세', family_free: '가족 집 무료 거주' };
export const LEAVE_KIND_LABEL = { illness: '질병휴직', infertility: '난임휴직', parental: '육아휴직', etc: '연가·기타' };

// 휴직 기간 → 근무 상태 자동 반영 (휴직 기록이 그 날짜를 덮으면 우선)
export function effectiveWorkStatus(state, member, today) {
  const t = today || todayKST();
  const key = member === 'wife' ? 'work_status_wife' : 'work_status_me';
  const base = state.profile[key] || 'normal';
  const leaves = (state.leave_periods || []).filter(l => l.member === member && l.start_date && l.start_date <= t && (!l.end_date || l.end_date >= t));
  if (!leaves.length) return { status: base, leave: null, fromLeave: false };
  const l = leaves.sort((a, b) => (b.end_date || '9999').localeCompare(a.end_date || '9999'))[0];
  let status = 'paid_leave';
  if (l.kind === 'parental') status = 'parental_leave';
  else if (l.kind === 'etc') status = base === 'normal' ? 'paid_leave' : base;
  return { status, leave: l, fromLeave: true };
}

export function getLeaveSummary(state, today) {
  const t = today || todayKST();
  const out = [];
  for (const l of (state.leave_periods || [])) {
    const active = l.start_date && l.start_date <= t && (!l.end_date || l.end_date >= t);
    const upcoming = l.start_date && l.start_date > t;
    const ended = l.end_date && l.end_date < t;
    if (ended) continue;
    const endDday = l.end_date ? diffDays(t, l.end_date) : null;
    const startDday = l.start_date ? diffDays(t, l.start_date) : null;
    out.push({ ...l, active, upcoming, endDday, startDday, memberLabel: memberName(state.profile, l.member), kindLabel: LEAVE_KIND_LABEL[l.kind] || '휴직' });
  }
  return out;
}

export function livingBreakdown(state) {
  const lb = state.settings.living_budget || 0;
  const b = state.settings.living_breakdown;
  if (b && typeof b === 'object') return { housing: b.housing || 0, food: b.food || 0, misc: b.misc || 0, medical_prep: b.medical_prep || 0 };
  return { housing: 0, food: Math.round(lb * 0.45), misc: Math.round(lb * 0.2), medical_prep: 0 };
}

export function computeAllocation(state, month) {
  const today = todayKST();
  const s = state.settings, p = state.profile;
  const fixed = getFixedSummary(state);
  const inc = getMonthIncome(state, month);
  const totalIncome = inc.total;
  const livingBase = s.living_budget || 0;
  const housingBudget = s.housing_budget || 0;
  const bufferTarget = s.buffer_target || 0;
  const bd = livingBreakdown(state);
  const available = totalIncome - fixed.total;
  const remainder = available - livingBase;

  const activeFixed = state.recurring.filter(r => r.status === 'active' && r.budget_treatment !== 'living' && r.amount != null);
  const sumKinds = kinds => activeFixed.filter(r => kinds.includes(r.kind)).reduce((a, r) => a + monthlyAmount(r), 0);
  const savings = sumKinds(['saving', 'housing']);
  const allowance = sumKinds(['allowance']);
  const housingFixedItems = sumKinds(['insurance', 'fixed', 'subscription']);
  const housingBucket = housingBudget + housingFixedItems;
  const livingDisplayBase = Math.max(0, livingBase - housingBudget);

  const sums = getTxSums(state, month);
  const medicalSpent = sums.txs.filter(t => t.kind === 'expense' && isMedicalCategory(state, t.category_id)).reduce((a, t) => a + t.amount, 0);
  const bufferNeed = Math.max(0, bufferTarget - medicalSpent);
  const macro = getMacro(state);
  const regime = regimeOf(macro);
  const stage = p.child_stage || 'none';

  // 출산 준비 버킷 (임신 중)
  let birthReserve = 0, birthFlag = null, monthsLeft = null;
  if (stage === 'pregnant') {
    if (p.expected_due_date) monthsLeft = Math.max(1, Math.ceil((diffDays(today, p.expected_due_date) + 1) / 30));
    if (p.birth_reserve_target != null && monthsLeft) {
      const need = Math.max(0, Number(p.birth_reserve_target) - Number(p.birth_reserve_saved || 0));
      birthReserve = Math.ceil(need / monthsLeft);
    } else {
      birthFlag = '출산 준비 목표를 입력해 주세요';
    }
  }

  let scenario = remainder >= 0 ? 1 : 2;
  let cuts = { food: 0, misc: 0 };
  let adultShortfall = 0;
  let livingBucket = livingBase;
  let flexCandidates = [];
  if (scenario === 2) {
    let shortfall = -remainder;
    const foodMax = Math.round(bd.food * 0.2);
    const miscMax = Math.round(bd.misc * 0.3);
    cuts.food = Math.min(foodMax, shortfall); shortfall -= cuts.food;
    cuts.misc = Math.min(miscMax, shortfall); shortfall -= cuts.misc;
    livingBucket = Math.max(0, livingBase - cuts.food - cuts.misc);
    flexCandidates = state.recurring.filter(r => r.status === 'active' && r.budget_treatment !== 'living' && r.kind !== 'allowance' && r.is_flexible === true);
    adultShortfall = Math.max(0, shortfall);
  }

  let birthReserveApplied = 0, buffer = 0, housingReserve = 0, emergency = 0, invest = 0;
  if (scenario === 1) {
    let rest = remainder;
    if (stage === 'pregnant' && birthReserve > 0) {
      birthReserveApplied = Math.min(rest, birthReserve);
      if (birthReserveApplied < birthReserve) birthFlag = '이번 달 남는 돈으로는 목표에 못 미쳐요';
      rest -= birthReserveApplied;
    }
    // ② 단기 현금 필요(의료비 예비비) — 준비/임신/육아 공통 최우선
    buffer = Math.min(rest, bufferNeed);
    rest -= buffer;
    // ③ 주거 전환 예비비(옵션)
    if (p.transition_reserve_monthly && p.transition_reserve_monthly > 0) {
      housingReserve = Math.min(rest, Number(p.transition_reserve_monthly));
      rest -= housingReserve;
    }
    // ④ 비상금 — 준비·휴직기에는 남는 돈 전부 현금성(⑤ 보류)
    emergency = rest;
    // ⑤ 장기 투자 — 금리·물가 '낮음' + 예비비 충족 + 둘 다 정상 근무일 때만 여유분 일부 제안
    const allWorking = effectiveWorkStatus(state, 'me', today).status === 'normal' && effectiveWorkStatus(state, 'wife', today).status === 'normal';
    const bufferFunded = bufferNeed === 0 || buffer >= bufferNeed;
    if (regime === 'easing' && bufferFunded && allWorking && stage !== 'preparing' && emergency > 0) {
      invest = Math.round(emergency * 0.3);
      emergency -= invest;
    }
  }

  const livingDisplay = Math.max(0, livingBucket - housingBudget);
  const bufferBucket = buffer + birthReserveApplied + housingReserve + emergency;
  const savingsBucket = savings + invest;
  const totalForPct = totalIncome > 0 ? totalIncome : 0;
  const pct = v => totalForPct > 0 ? (v / totalForPct) * 100 : 0;

  // 1층 — 현재 vs 추천 비중(전체 소득 대비 5버킷)
  const cur = { housing: housingBucket, savings: savings, buffer: Math.max(0, remainder), living: livingDisplayBase, allowance };
  const rec = { housing: housingBucket, savings: savingsBucket, buffer: bufferBucket, living: livingDisplay, allowance };
  if (scenario === 2) { cur.living = livingDisplayBase; cur.buffer = 0; rec.buffer = 0; }
  const bucketDefs = [
    { key: 'housing', label: '주거·고정비', color: '#8B5CF6' },
    { key: 'savings', label: '저축·투자', color: '#0EA5E9' },
    { key: 'buffer', label: '비상·의료·출산', color: 'var(--accent)' },
    { key: 'living', label: '생활비', color: '#22C55E' },
    { key: 'allowance', label: '각자 용돈', color: '#F59E0B' },
  ];

  // 2층 — 이달의 쓸 수 있는 돈 나누기 (조정 버킷)
  const rows = [];
  // v1.2.12: '생활비' 행은 관리비를 빼고 이번 달에 쓸 금액 — 설정→이번 달→실제 쓸 돈 흐름을 그대로 보여 준다
  const hasCuts = !!(cuts.food || cuts.misc);
  const livingNote = [
    hasCuts ? `설정 ${fmtWon(livingBase)} → 이번 달 ${fmtWon(livingBucket)}` : '생활비 예산',
    housingBudget > 0 ? `관리비 ${fmtWon(housingBudget)} 빼면 ${fmtWon(livingDisplay)}` : '',
  ].filter(Boolean).join(' · ');
  rows.push({ key: 'living', label: '생활비', tag: '쓸 돈', amount: livingDisplay, note: livingNote });
  if (stage === 'pregnant' || birthReserveApplied > 0) rows.push({ key: 'birth_reserve', label: '출산 준비', tag: '모을 돈', amount: birthReserveApplied, note: birthFlag || (monthsLeft ? `목표 금액을 ${monthsLeft}개월로 나눠요` : '') });
  rows.push({ key: 'buffer', label: '의료비 예비비', tag: '모을 돈', amount: buffer, note: `월 목표 ${fmtWon(bufferTarget)} · 이번 달 의료비 ${fmtWon(medicalSpent)}` });
  if ((p.transition_reserve_monthly || 0) > 0) rows.push({ key: 'housing_reserve', label: '이사 예비비', tag: '모을 돈', amount: housingReserve, note: `월 목표 ${fmtWon(p.transition_reserve_monthly)}` });
  rows.push({ key: 'emergency', label: '비상금', tag: '모을 돈', amount: emergency, note: scenario === 1 ? '남는 돈은 현금으로' : '모자라서 모을 돈이 없어요' });
  if (invest > 0) rows.push({ key: 'invest', label: '장기 투자', tag: '모을 돈', amount: invest, note: '예비비가 다 모이면 남는 돈 일부' });

  // 근거 문구
  const parts = [STAGE_LABEL[stage] || stage, HOUSING_LABEL[p.housing_type] || p.housing_type, `금리·물가 ${REGIME_LABEL[regime]}`];
  if (macro.as_of) parts.push(`기준일 ${macro.as_of}`);
  let reason2 = '';
  if (scenario === 1) {
    if (stage === 'preparing') reason2 = '난임 치료 + 휴직 기간이라 금리·물가와 상관없이 남는 돈 전부를 현금(예비비·비상금)으로 모아요. 멈춘 항목은 자동으로 다시 켜지지 않아요.';
    else if (stage === 'pregnant') reason2 = '출산예정일이 가장 먼저예요 — 출산 준비 → 의료비 예비비 → 비상금 순서로 모아요.';
    else if (stage === 'parenting') reason2 = '양육비가 달라질 수 있어 예비비·비상금을 먼저 모아요.';
    else reason2 = '당장 쓸 돈(의료비 예비비)을 먼저 모아요.';
    if (invest > 0) reason2 += ' 금리·물가가 낮은 편이라 남는 돈 30%는 장기 투자로 검토해 보세요.';
  } else {
    reason2 = `생활비를 빼면 ${fmtWon(-remainder)} 모자라요. 식비를 최대 ${fmtWon(Math.round(bd.food * 0.2))}(20%) · 잡비를 최대 ${fmtWon(Math.round(bd.misc * 0.3))}(30%) 줄여 보세요. 임신 준비·용돈은 줄이지 않아요.`;
    if (adultShortfall > 0) reason2 += ` 부족한 ${fmtWon(adultShortfall)}은 고정지출·생활비를 더 줄이거나 비상금을 써야 해요.`;
    if (flexCandidates.length) reason2 += ` 금액 조절 가능한 항목: ${flexCandidates.map(r => r.name).join(', ')}.`;
  }
  const housingLine = p.housing_type === 'family_free' ? '가족 집 무료 거주 — 월세·대출 0원, 관리비·화재보험만 고정비' : (HOUSING_LABEL[p.housing_type] || '');

  // v1.2.0 미니멀 요약 — 카드에는 한 줄만 보이고 자세한 근거는 접힘(기준 › / 설명 보기)으로
  const reasonShort = `${STAGE_SHORT[stage] || STAGE_LABEL[stage] || stage} · 금리·물가 ${REGIME_LABEL[regime]}`;
  let brief = '';
  if (scenario === 1) {
    if (stage === 'preparing') brief = invest > 0 ? '남는 돈은 현금(예비비·비상금) + 30% 장기 투자' : '남는 돈 전부 현금(예비비·비상금)으로 모아요';
    else if (stage === 'pregnant') brief = '출산 준비 → 의료비 예비비 → 비상금 순서로 모아요';
    else if (stage === 'parenting') brief = '예비비·비상금을 먼저 모아요';
    else brief = '의료비 예비비를 먼저 모아요';
  } else {
    brief = `생활비를 빼면 ${fmtWon(-remainder)} 모자라요`;
  }

  const scenarioLabel = scenario === 1 ? '여유' : '빠듯·적자 주의';
  const allocatedTotal = savings + allowance + housingBucket + bufferBucket + livingDisplay + invest;
  // 검산용 잔액: 수입 − (고정 + 생활 + 적립 버킷들) — bufferBucket에 출산 준비가 이미 포함된다.
  const plannedOut = housingBucket + savings + allowance + livingDisplay + bufferBucket + invest;
  const balance = totalIncome - plannedOut;

  return {
    month, today, scenario, scenarioLabel,
    income: { ...inc, total: totalIncome },
    fixed, available, remainder, livingBase, livingBucket, livingDisplay, housingBudget, bufferTarget, bufferNeed,
    medicalSpent, cuts, adultShortfall, flexCandidates: flexCandidates.map(r => r.name),
    birth: { reserve: birthReserveApplied, targetMonthly: birthReserve, monthsLeft, flag: birthFlag },
    buffer, housingReserve, emergency, invest,
    buckets: bucketDefs,
    current: cur, recommended: rec,
    currentPct: Object.fromEntries(bucketDefs.map(b => [b.key, pct(cur[b.key])])),
    targetPct: Object.fromEntries(bucketDefs.map(b => [b.key, pct(rec[b.key])])),
    rows, reasons: `${parts.join(' · ')}\n${housingLine ? housingLine + '. ' : ''}${reason2}`,
    reason1: parts.join(' · '), reason2, housingLine, reasonShort, brief,
    macro: { as_of: macro.as_of, fetch_status: macro.fetch_status, regime },
    breakdown: bd, // v1.2.12: 생활비 4분할(주거·관리비 포함) — 왜 이 금액? 설명·예산 수정 시트용
    cutCap: { food: Math.round(bd.food * 0.2), misc: Math.round(bd.misc * 0.3) },
    profile_snapshot: { child_stage: stage, housing_type: p.housing_type, work_status_me: p.work_status_me, work_status_wife: p.work_status_wife, expected_due_date: p.expected_due_date, transition_reserve_monthly: p.transition_reserve_monthly ?? null },
    leave_work: { me: effectiveWorkStatus(state, 'me', today), wife: effectiveWorkStatus(state, 'wife', today) },
    balance,
  };
}

export function applyAllocation(state, alloc) {
  const month = alloc.month;
  for (const p of state.allocation_plans) if (p.month === month && p.is_active) p.is_active = false;
  const plan = {
    id: uid('plan'), month,
    amounts: {
      housing_fixed: alloc.buckets.find(b => b.key === 'housing') ? alloc.recommended.housing : 0,
      savings_invest: alloc.recommended.savings,
      buffer_medical: alloc.recommended.buffer,
      living: alloc.livingDisplay,
      allowance: alloc.recommended.allowance,
      buffer: alloc.buffer, birth_reserve: alloc.birth.reserve, housing_reserve: alloc.housingReserve,
      emergency: alloc.emergency, invest: alloc.invest,
    },
    living_bucket: alloc.livingBucket,
    scenario: alloc.scenario,
    current_ratio: alloc.currentPct, target_ratio: alloc.targetPct,
    reasons: alloc.reasons, scenario_label: alloc.scenarioLabel,
    macro_as_of: alloc.macro.as_of, macro_regime: alloc.macro.regime,
    profile_snapshot: alloc.profile_snapshot,
    applied_at: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16),
    is_active: true,
  };
  state.allocation_plans.unshift(plan);
  return plan;
}

// ── D-day·임박 목록 ───────────────────────────────
export function nextPaydayDate(payDay, today) {
  if (!payDay) return null;
  const t = today || todayKST();
  const y = +t.slice(0, 4), m = +t.slice(5, 7), d = +t.slice(8, 10);
  const thisMonthDay = Math.min(payDay, daysInMonth(y, m));
  if (thisMonthDay >= d) return `${y}-${String(m).padStart(2, '0')}-${String(thisMonthDay).padStart(2, '0')}`;
  const nm = new Date(Date.UTC(y, m, 1)); // 다음 달
  const ny = nm.getUTCFullYear(), nmm = nm.getUTCMonth() + 1;
  return `${ny}-${String(nmm).padStart(2, '0')}-${String(Math.min(payDay, daysInMonth(ny, nmm))).padStart(2, '0')}`;
}

// ── v1.2.11: 관리비·결제·만기·해지·리마인더 완료 체크(○↔✓) ──────────────────
//  · utility_bills: paid:boolean (+ paid_at) — 기존 시드에 없으면 미납(false)으로 동작
//  · recurring: paid_periods: { 'pay:YYYY-MM-DD': true, 'due:YYYY-MM-DD': true, 'cancel:YYYY-MM-DD': true }
//    — 결제일(pay_day)은 그 회차 날짜만 완료 처리하고 다음 달 회차는 그대로 남긴다.
//  · reminders: 기존 done:boolean (+ done_at)
//  · 달력의 'YYYY-MM 관리비 납부' 일정은 bill_id 또는 제목·날짜가 정확히 같은 경우에만 연결한다(애매한 매칭 금지).
export const UPCOMING_CHECK_TYPES = ['bill', 'payment', 'maturity', 'cancel', 'reminder'];
export function isUpcomingCheckType(u) { return !!(u && UPCOMING_CHECK_TYPES.includes(u.type)); }
function _cleanUpTitle(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
function _stampNowKST() { return new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16); }
// 관리비에 연결된 달력 일정: bill_id 가 같거나, bill_id 없이 제목 'YYYY-MM 관리비 납부'+같은 마감일인 일정만
function _billForEvent(state, ev) {
  if (!ev || !state) return null;
  const bills = state.utility_bills || [];
  if (ev.bill_id) return bills.find(x => x && x.id === ev.bill_id) || null;
  const t = _cleanUpTitle(ev.title);
  if (!t) return null;
  return bills.find(b => b && t === `${b.billing_month} 관리비 납부` && (!b.due_date || ev.date === b.due_date)) || null;
}
function _eventsForBill(state, b) {
  if (!b || !state) return [];
  return (state.events || []).filter(ev => {
    if (!ev) return false;
    if (ev.bill_id) return ev.bill_id === b.id;
    return _cleanUpTitle(ev.title) === `${b.billing_month} 관리비 납부` && (!b.due_date || ev.date === b.due_date);
  });
}
// 달력 일정 ✓ 토글(event-toggle)이 관리비 납부와 같은 일정이면 관리비 paid 도 함께 맞춘다.
export function syncBillFromEvent(state, ev) {
  const b = _billForEvent(state, ev);
  if (!b) return null;
  b.paid = !!(ev && ev.done === true);
  b.paid_at = b.paid ? (ev.done_at || _stampNowKST()) : null;
  return b;
}
export function isBillPaid(state, bill) {
  if (!bill) return false;
  if (typeof bill.paid === 'boolean') return bill.paid;
  // v1.2.10 에서 달력 일정만 체크해 둔 기존 기록도 납부 완료로 존중한다.
  return _eventsForBill(state, bill).some(ev => ev.done === true);
}
export function isRecurringEntryDone(r, type, date) {
  if (!r || !date) return false;
  const m = r.paid_periods;
  if (!m || typeof m !== 'object') return false;
  if (type === 'payment') return m[`pay:${date}`] === true || m[date] === true;
  if (type === 'maturity') return m[`due:${date}`] === true;
  if (type === 'cancel') return m[`cancel:${date}`] === true;
  return false;
}
export function isUpcomingDone(state, u) {
  if (!u || !state) return false;
  if (u.type === 'bill') {
    const b = (state.utility_bills || []).find(x => x && x.id === u.ref);
    return b ? isBillPaid(state, b) : false;
  }
  if (u.type === 'payment' || u.type === 'maturity' || u.type === 'cancel') {
    const r = (state.recurring || []).find(x => x && x.id === u.ref);
    return r ? isRecurringEntryDone(r, u.type, u.date) : false;
  }
  if (u.type === 'reminder') {
    const r = (state.reminders || []).find(x => x && x.id === u.ref);
    return !!(r && r.done === true);
  }
  return false;
}
// u: getUpcoming() 항목({ id, type, ref, date }) · done=true 체크 / false 해제. 관리비는 연결된 달력 일정도 함께 맞춘다.
export function setUpcomingDone(state, u, done) {
  if (!state || !u) return false;
  const flag = !!done;
  if (u.type === 'bill') {
    const b = (state.utility_bills || []).find(x => x && x.id === u.ref);
    if (!b) return false;
    b.paid = flag;
    b.paid_at = flag ? _stampNowKST() : null;
    for (const ev of _eventsForBill(state, b)) { ev.done = flag; ev.done_at = flag ? b.paid_at : null; }
    return true;
  }
  if (u.type === 'payment' || u.type === 'maturity' || u.type === 'cancel') {
    const r = (state.recurring || []).find(x => x && x.id === u.ref);
    if (!r || !u.date) return false;
    if (!r.paid_periods || typeof r.paid_periods !== 'object') r.paid_periods = {};
    const key = u.type === 'payment' ? `pay:${u.date}` : u.type === 'maturity' ? `due:${u.date}` : `cancel:${u.date}`;
    if (flag) r.paid_periods[key] = true; else delete r.paid_periods[key];
    return true;
  }
  if (u.type === 'reminder') {
    const r = (state.reminders || []).find(x => x && x.id === u.ref);
    if (!r) return false;
    r.done = flag;
    r.done_at = flag ? _stampNowKST() : null;
    return true;
  }
  return false;
}

export function getUpcoming(state, today) {
  const t = today || todayKST();
  const list = [];
  const push = (e) => {
    if (e.date) e.dday = ddayInfo(e.date, t);
    list.push(e);
  };
  // 오늘 일정·할 일 (v1.2.8: 오늘을 걸쳐 있는 연속 일정도 오늘 일정으로 보여 준다)
  for (const ev of state.events) {
    if (ev.done || !eventCovers(ev, t)) continue;
    const multi = eventSpanDays(ev) >= 2;
    const range = multi ? `${String(ev.date).slice(5).replace('-', '/')}~${String(eventEndDate(ev)).slice(5).replace('-', '/')}` : '';
    push({ id: ev.id, type: 'event', title: ev.title, date: t, time: ev.time || null, sub: multi ? `${range} ${ev.kind === 'todo' ? '할 일' : '일정'}` : (ev.kind === 'todo' ? '할 일' : '일정'), owner: ev.owner || 'shared' });
  }
  // 고정·구독 결제일 / 만기 / 해지 (v1.2.11: 그 회차/항목을 완료 체크하면 임박 목록에서 제외)
  for (const r of state.recurring) {
    if (r.status === 'canceled') continue;
    if (r.status === 'active' && r.pay_day && r.amount != null) {
      const payDate = nextPaydayDate(r.pay_day, t);
      if (!isRecurringEntryDone(r, 'payment', payDate)) push({ id: `pay-${r.id}`, type: 'payment', title: `${r.name} 자동이체`, date: payDate, sub: fmtWon(monthlyAmount(r)), ref: r.id });
    }
    if (r.status === 'active' && r.due_date) {
      if (!isRecurringEntryDone(r, 'maturity', r.due_date)) push({ id: `due-${r.id}`, type: 'maturity', title: `${r.name} ${r.date_kind === 'renewal' ? '갱신' : '만기'}`, date: r.due_date, sub: r.institution || '미확인', ref: r.id });
    }
    const sub = state.subscriptions[r.id];
    if (r.status === 'cancel_planned' && sub && sub.cancel_effective_on) {
      if (!isRecurringEntryDone(r, 'cancel', sub.cancel_effective_on)) push({ id: `cancel-${r.id}`, type: 'cancel', title: `${r.name} 해지 예정`, date: sub.cancel_effective_on, sub: '해지 예정일', ref: r.id });
    }
  }
  // 냉장고 소비기한 (개봉 시 단축된 유효 소비기한 우선)
  for (const f of state.fridge) {
    if (f.status !== 'active') continue;
    const eff = fridgeEffectiveExpiry(f);
    if (!eff) continue;
    const opened = !!f.opened_at;
    const sub = opened ? `개봉 ${f.opened_at} · 개봉 후 ${f.opened_shelf_days != null ? f.opened_shelf_days : (openedShelfDaysFor(f.name) || '원래 기한 유지')}일 기준` : (f.quantity || (f.location === 'freezer' ? '냉동' : f.location === 'room' ? '실온' : '냉장'));
    push({ id: `fridge-${f.id}`, type: 'expiry', title: f.name, date: eff, sub, ref: f.id, opened });
  }
  // 소모품·세탁
  for (const c of state.consumables) {
    if (c.care_type === 'stock') {
      if (c.current_qty != null && c.reorder_threshold != null && c.current_qty <= c.reorder_threshold) {
        push({ id: `low-${c.id}`, type: 'low', title: `${c.name} ${c.current_qty}${c.unit || ''}`, date: null, noDate: true, sub: '부족', ref: c.id });
      }
    } else if (c.next_due_on) {
      push({ id: `cons-${c.id}`, type: 'care', title: `${c.name} ${c.care_type === 'fabric' ? '세탁' : '교체'}`, date: c.next_due_on, sub: c.assignee || '공동', ref: c.id, careKey: `cons-${c.id}`, cycleDays: c.cycle_days != null ? Number(c.cycle_days) : null });
    }
  }
  // 가전 케어 작업 (활성 가전만 — 교체된 이전 모델 자동 제외)
  for (const ap of state.appliances) {
    if (ap.status !== 'active') continue;
    for (const tk of (ap.tasks || [])) {
      if (tk.next_due_on) push({ id: `ap-${tk.id}`, type: 'care', title: `${ap.kind} · ${tk.name}`, date: tk.next_due_on, sub: ap.brand || '가전', ref: ap.id, careKey: `ap-${tk.id}`, cycleDays: tk.cycle_days != null ? Number(tk.cycle_days) : null });
    }
  }
  // 로봇청소기 자동 청소 루틴 (참고용 — 알림 대신 홈·캘린더 표시)
  // 청소·반려동물
  for (const hc of state.home_care) {
    if (hc.next_due_on) {
      // 분류 이름이 항목 이름에 이미 들어 있으면(분리수거 · 분리수거 배출) 한 번만 보여 준다
      const hcName = String(hc.name || '');
      const hcGroup = String(hc.group_name || '');
      const title = hcGroup && hcName.startsWith(hcGroup) ? hcName : `${hcGroup} · ${hcName}`;
      push({ id: `hc-${hc.id}`, type: 'care', title, date: hc.next_due_on, sub: hc.assignee || '공동', ref: hc.id, careKey: `hc-${hc.id}`, cycleDays: hc.cycle_days != null ? Number(hc.cycle_days) : null });
    }
  }
  // 관리비 납부 마감 (v1.2.11: 납부 완료 체크한 관리비는 임박 목록에서 제외)
  for (const b of state.utility_bills) {
    if (b.due_date && !isBillPaid(state, b)) push({ id: `bill-${b.id}`, type: 'bill', title: `${b.billing_month} 관리비 납부`, date: b.due_date, sub: fmtWon(b.total_amount), ref: b.id });
  }
  // 만기·행정·해지 리마인더
  for (const r of state.reminders) {
    if (!r.done && r.due_date && r.kind !== 'benefit' && r.kind !== 'season') {
      push({ id: `rem-${r.id}`, type: 'reminder', title: r.title, date: r.due_date, sub: '만기·행정', ref: r.id });
    }
  }
  // 출산예정일
  if (state.profile.child_stage === 'pregnant' && state.profile.expected_due_date) {
    push({ id: 'edd', type: 'edd', title: '출산예정일', date: state.profile.expected_due_date, sub: 'EDD', ref: null });
  }
  // 휴직 기간 (진행 중/예정)
  for (const l of (state.leave_periods || [])) {
    const ml = memberName(state.profile, l.member);
    const kl = LEAVE_KIND_LABEL[l.kind] || '휴직';
    if (l.start_date && l.start_date > t) push({ id: `leave-s-${l.id}`, type: 'leave', title: `${ml} ${kl} 시작`, date: l.start_date, sub: l.end_date ? `종료 ${l.end_date}` : '종료일 미확정', ref: l.id, member: l.member });
    else if (l.end_date && l.end_date >= t) push({ id: `leave-e-${l.id}`, type: 'leave', title: `${ml} ${kl} 종료`, date: l.end_date, sub: l.start_date ? `시작 ${l.start_date}` : '시작일 미확인', ref: l.id, member: l.member });
    else if (!l.end_date && l.start_date && l.start_date <= t) push({ id: `leave-o-${l.id}`, type: 'leave', title: `${ml} ${kl} 진행 중`, date: null, noDate: true, sub: '종료일 미확정', ref: l.id, member: l.member });
  }
  const dated = list.filter(e => e.date).sort((a, b) => (a.dday ? a.dday.days : 9999) - (b.dday ? b.dday.days : 9999));
  const undated = list.filter(e => !e.date);
  return [...dated, ...undated];
}

// v1.2.10 — 자주 돌아오는 주간 이하(7일 이하) 반복 케어는 임박 D-day 목록·③ 임박 D-day 위젯에서 제외한다.
//  · 분리수거 배출(7일)처럼 항상 7일 안에 다시 오는 항목이 "임박" 자리를 차지하지 않게.
//  · cycleDays 가 없는(null) 일회성 항목·14일 이상 주기(욕실 청소 등)·관리비·생일·휴직·소비기한·결제·만기·리마인더는 그대로 유지.
//  · 케어 목록·홈 '임박' 시트·달력·알림은 getUpcoming 원본을 그대로 써서 영향 없음.
export function isFrequentCare(u) {
  return !!(u && u.type === 'care' && u.cycleDays != null && Number(u.cycleDays) <= 7);
}

export function getCareSummary(state, today) {
  const t = today || todayKST();
  const ups = getUpcoming(state, t);
  const care = ups.filter(u => u.type === 'care');
  const low = ups.filter(u => u.type === 'low');
  const dueSoon = care.filter(u => u.dday && u.dday.days <= 7);
  const todayCare = care.filter(u => u.dday && u.dday.days <= 0);
  const month = monthOf(t);
  let monthDone = 0;
  for (const l of state.consumable_logs) if (l.action === 'replace' && monthOf(l.logged_on) === month) monthDone++;
  for (const l of state.home_care_logs) if (monthOf(l.done_on) === month) monthDone++;
  for (const l of state.appliance_logs) if (monthOf(l.done_on) === month) monthDone++;
  return { low, care, dueSoon, todayCare, monthDone, all: [...low, ...care].sort((a, b) => (a.dday ? a.dday.days : -999) - (b.dday ? b.dday.days : -999)) };
}

// 다음 로봇청소기 자동 청소
export function getNextRobotRun(state, today) {
  const t = today || todayKST();
  const nowHM = new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16);
  let best = null;
  for (const r of state.robot_routines) {
    if (r.is_active === false) continue;
    const ap = state.appliances.find(a => a.id === r.appliance_id);
    if (ap && ap.status !== 'active') continue;
    if (!Array.isArray(r.days_of_week) || !r.days_of_week.length) continue;
    const base = parseDate(t);
    for (let i = 0; i < 14; i++) {
      const d = new Date(base.getTime());
      d.setUTCDate(d.getUTCDate() + i);
      const ds = d.toISOString().slice(0, 10);
      if (!r.days_of_week.includes(d.getUTCDay())) continue;
      if (i === 0 && r.run_time && r.run_time < nowHM) continue;
      const cand = { date: ds, time: r.run_time || '', zones: r.zones || '', mode: r.mode || '', routine_name: r.routine_name, isToday: i === 0, isTomorrow: i === 1 };
      if (!best || (cand.date + cand.time) < (best.date + best.time)) best = cand;
      break;
    }
  }
  return best;
}

// 홈 요약
export function getHomeSummary(state) {
  const today = todayKST();
  const month = currentMonthKST();
  const income = getMonthIncome(state, month);
  const fixed = getFixedSummary(state);
  const sums = getTxSums(state, month);
  const plan = getActivePlan(state, month);
  const livingBudget = getLivingBudget(state, month);
  const livingSpent = sums.livingExpense;
  const remaining = livingBudget - livingSpent;
  const leftDays = daysLeftInMonth(month, today);
  const perDay = leftDays > 0 ? Math.floor(remaining / leftDays) : remaining;
  const available = income.total - fixed.total;
  const remainder = available - livingBudget;
  const livingPct = livingBudget > 0 ? (livingSpent / livingBudget) * 100 : 0;
  return { today, month, income, fixed, sums, plan, livingBudget, livingSpent, remaining, leftDays, perDay, available, remainder, livingPct, hasIncomeInput: income.hasInput };
}

// 미확인 항목 수
export function getMissingCount(state) {
  let n = getFixedSummary(state).missingFieldCount;
  for (const ap of state.appliances) {
    if (ap.status === 'active' && (!ap.model_confirmed)) n++;
    if (ap.status === 'active') for (const tk of (ap.tasks || [])) if (tk.cycle_days == null) n++;
  }
  for (const c of state.consumables) {
    if (c.care_type === 'stock' && (c.current_qty == null || c.reorder_threshold == null)) n++;
  }
  for (const f of state.fridge) if (f.needs_check) n++;
  for (const t of state.transactions) if (t.needs_check && monthOf(t.entry_date) >= currentMonthKST()) n++;
  return n;
}

// 케어 완료 처리 공통 (다음 예정일 계산)
export function nextDueFrom(cycleDays, seasonMonth, doneOn) {
  if (!cycleDays) return null;
  if (seasonMonth) {
    // 계절 작업: 다음 권장 월 1일
    const y = +doneOn.slice(0, 4);
    const sm = Number(seasonMonth);
    let cand = `${y}-${String(sm).padStart(2, '0')}-01`;
    if (cand <= doneOn) cand = `${y + 1}-${String(sm).padStart(2, '0')}-01`;
    return cand;
  }
  return addDays(doneOn, Number(cycleDays));
}
export function ensureNextDue(obj) {
  if (!obj) return;
  if (obj.cycle_days && obj.last_done_on) obj.next_due_on = nextDueFrom(obj.cycle_days, obj.season_month || null, obj.last_done_on);
}
