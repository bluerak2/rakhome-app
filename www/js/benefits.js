// 혜택 매칭 로직 — 공개 정책 데이터(data/benefits_ko.json) + 로컬 입력값으로 해당 가능/확인 필요/해당 없음 판정
let bundled = null;

export async function loadBundledBenefits() {
  if (bundled) return bundled;
  try {
    const res = await fetch('./data/benefits_ko.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    bundled = await res.json();
  } catch (e) {
    console.warn('[rakhome] benefits_ko.json load failed', e);
    bundled = { schema: 'rakhome-benefits-v1', updated_at: null, regions: ['전국'], stages: ['전체'], benefits: [], median_income_table_2026: null };
  }
  return bundled;
}
export function getBenefitsData(state) {
  return state.settings.benefits_override || bundled || { schema: 'rakhome-benefits-v1', updated_at: null, regions: ['전국'], stages: ['전체'], benefits: [], median_income_table_2026: null };
}

export function stageFromProfile(profile) {
  switch (profile.child_stage) {
    case 'preparing': return { key: 'preparing', label: '난임·임신 준비', stage: '난임·임신 준비' };
    case 'pregnant': return { key: 'pregnant', label: '임신 중', stage: '임신 중' };
    case 'parenting': return { key: 'parenting', label: '출산·육아', stage: '출산·육아' };
    default: return { key: 'none', label: '자녀 계획 없음', stage: null };
  }
}

export function medianIncome(data, state, households) {
  const table = data.median_income_table_2026;
  let value = null, confirmed = false, source = '';
  if (table && table.monthly_100) {
    value = table.monthly_100[String(households)] ?? table.monthly_100['2'] ?? null;
    confirmed = !!table.confirmed;
    source = table.source || '';
  }
  if (households === 2 && state.settings.median_override_2p != null) {
    value = Number(state.settings.median_override_2p);
    confirmed = true;
    source = '사용자 직접 수정값';
  }
  return { value, confirmed, source, baseYear: table ? table.base_year : null, note: table ? table.note : '' };
}

// 월 소득 → 기준 중위소득 % 자동 추정
export function estimateBracket(data, state, bp) {
  const households = Number(bp.households || 2);
  const med = medianIncome(data, state, households);
  if (bp.bracket_pct != null && bp.bracket_pct !== '') {
    const pct = Number(bp.bracket_pct);
    return { pct, source: 'manual', label: `기준 중위소득 ${pct}% 구간(직접 선택)`, median: med.value, tableConfirmed: med.confirmed, medianNote: med.note, medianSource: med.source };
  }
  const income = bp.income_net != null && bp.income_net !== '' ? Number(bp.income_net) : (bp.income_gross != null && bp.income_gross !== '' ? Number(bp.income_gross) : null);
  if (income != null && med.value) {
    const pct = Math.round((income / med.value) * 1000) / 10;
    return {
      pct, source: 'estimated',
      label: `기준 중위소득 약 ${Math.round(pct)}% 구간 (${households}인 가구 기준 ${med.value.toLocaleString('ko-KR')}원 대비)`,
      median: med.value, tableConfirmed: med.confirmed, medianNote: med.note, medianSource: med.source,
      incomeUsed: income, usingNet: bp.income_net != null && bp.income_net !== '',
    };
  }
  return { pct: null, source: 'unknown', label: '소득 미입력 — 구간 직접 선택 또는 소득 입력', median: med.value, tableConfirmed: med.confirmed, medianNote: med.note, medianSource: med.source };
}

export function matchBenefits(data, state, bp) {
  const items = (data && data.benefits) || [];
  const profile = state.profile;
  const st = stageFromProfile(profile);
  const bracket = estimateBracket(data, state, bp);
  const region = bp.region || '';
  const out = [];
  for (const item of items) {
    const reasons = [];
    let status = 'eligible';
    const downgrade = (s) => {
      const rank = { eligible: 0, check: 1, none: 2 };
      if (rank[s] > rank[status]) status = s;
    };
    // 1) 지역
    if (!item.region || item.region === '전국' || item.level === '중앙') {
      // 항상 통과
    } else if (!region || region === '전국') {
      downgrade('check'); reasons.push('거주 지역을 선택하면 해당 여부를 확인할 수 있어요');
    } else if (item.level === '광역') {
      if (!region.startsWith(item.region)) { downgrade('none'); reasons.push(`${item.region} 거주자 대상`); }
    } else if (item.level === '기초') {
      if (region !== item.region) {
        if (region.startsWith('경기도')) { downgrade('none'); reasons.push(`${item.region.replace('경기도 ', '')} 거주자 대상`); }
        else { downgrade('none'); reasons.push('해당 지역 대상 아님'); }
      }
    }
    // 2) 생애주기
    const targets = item.target_stages || ['전체'];
    if (!targets.includes('전체')) {
      if (!st.stage) { downgrade('none'); reasons.push('생애주기 단계(자녀 계획 없음) 불일치'); }
      else if (!targets.includes(st.stage)) { downgrade('none'); reasons.push(`생애주기 단계 불일치(${targets.join('·')} 대상)`); }
    }
    // 3) 거주 형태 제외
    if (Array.isArray(item.exclude_housing) && item.exclude_housing.includes(profile.housing_type)) {
      downgrade('none');
      const hl = { own: '자가', family_free: '가족 명의 무상 거주', jeonse: '전세', monthly_rent: '월세' };
      reasons.push(`${hl[profile.housing_type] || profile.housing_type} — 해당 없음`);
    }
    // 4) 소득 기준
    const incomeFree = item.income_rule_free || /소득\s*무관/.test(item.income_rule || '') || !item.income_limit_pct;
    if (incomeFree) {
      if (item.manual_check) { downgrade('check'); reasons.push('세부 요건 공식 확인 필요'); }
      if (item.uses_health_insurance && !bp.nhis_premium) { downgrade('check'); reasons.push('건강보험료 구간 확인 필요 — 조회 안내 참고'); }
    } else if (bracket.pct != null) {
      if (bracket.pct <= item.income_limit_pct) {
        reasons.push(`추정 중위소득 ${bracket.source === 'estimated' ? '약 ' : ''}${Math.round(bracket.pct)}% ≤ 기준 ${item.income_limit_pct}%`);
      } else {
        downgrade('none'); reasons.push(`추정 중위소득 ${Math.round(bracket.pct)}% > 기준 ${item.income_limit_pct}%`);
      }
      if (item.manual_check) { downgrade('check'); reasons.push('세부 요건 공식 확인 필요'); }
      if (bracket.source === 'estimated' && !bracket.tableConfirmed) { downgrade('check'); reasons.push('기준 중위소득 표 확인 필요(추정값)'); }
      if (item.uses_health_insurance && !bp.nhis_premium) { downgrade('check'); reasons.push('건강보험료 확인 권장'); }
    } else {
      downgrade('check'); reasons.push('소득 정보 미입력 — 소득 입력 또는 중위소득 구간 선택 필요');
      if (item.manual_check) reasons.push('세부 요건 공식 확인 필요');
    }
    // 5) 휴직 중 안내 (건보료·실수령 차이)
    if (item.uses_health_insurance && (profile.work_status_me !== 'normal' || profile.work_status_wife !== 'normal')) {
      if (status === 'eligible') downgrade('check');
      reasons.push('휴직 중에는 실수령액과 건강보험료 부과 기준(보수월액)이 다를 수 있어 최종 신청 전 실제 건강보험료 본인부담금 확인 권장');
    }
    out.push({ item, status, reasons, bracket });
  }
  const order = { eligible: 0, check: 1, none: 2 };
  const lv = { '중앙': 0, '광역': 1, '기초': 2 };
  out.sort((a, b) => (order[a.status] - order[b.status]) || (lv[a.item.level] - lv[b.item.level]) || a.item.title.localeCompare(b.item.title));
  return { results: out, bracket, stage: st, counts: { eligible: out.filter(r => r.status === 'eligible').length, check: out.filter(r => r.status === 'check').length, none: out.filter(r => r.status === 'none').length } };
}
export const STATUS_LABEL = { eligible: '해당 가능', check: '확인 필요', none: '해당 없음' };
export const STATUS_TONE = { eligible: 'ok', check: 'warn', none: 'muted' };
