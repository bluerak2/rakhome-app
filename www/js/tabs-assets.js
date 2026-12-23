// ③ 월급 · 자산 · 구독 — 급여 입력 · 2층 월급 나누기 추천/원탭 적용 · 고정·구독 레이더 · 타임라인
import {
  esc, fmtWon, fmtMan, fmtSignedMan, balanceLabel, todayKST, currentMonthKST, prettyDate, ddayInfo, ddayChip, monthOf,
  uid, numOrNull, textOrNull, addMonths, fmtPct, memberName, ownerName, dateInputHTML,
} from './util.js';
import {
  computeAllocation, applyAllocation, getActivePlan, getFixedSummary, getSubscriptions, subscriptionTotals,
  monthlyAmount, getMonthIncome, getMonthTxs, isMedicalCategory, getMacro, regimeOf, REGIME_LABEL,
  STAGE_LABEL, WORK_LABEL, HOUSING_LABEL, missingFieldsOf, getLivingBudget,
  getIncomeItems, incomeItemsTotal, incomeTotalOf,
} from './engine.js';
import { openSheet, closeSheet, toast, confirmSheet } from './ui.js';
import { openBenefitsSheet } from './views-extra.js';
import { iconSvg } from './icons.js';

let subsFilter = 'all';
let fixedOpen = false;
let timelineFilter = 'all'; // all | d30 | year
let timelineCanceledOpen = false;

const KIND_LABEL = { saving: '적금', housing: '청약', insurance: '보험', subscription: '구독', fixed: '고정지출', allowance: '용돈' };
const KIND_ICON = { saving: '🏦', housing: '🏠', insurance: '🛡️', subscription: '🔁', fixed: '🧾', allowance: '👛' };
const STATUS_LABEL = { active: '이용 중', paused: '일시 정지', cancel_planned: '해지 예정', canceled: '해지 완료' };
const STATUS_TONE = { active: 'ok', paused: 'warn', cancel_planned: 'accent', canceled: 'muted' };
const LOGIN_LABEL = { email: '이메일', kakao: '카카오', naver: '네이버', google: '구글', apple: '애플', other: '기타' };

function store() { return window.__rakhome.store; }
function rerender() { const s = store(); s.emit('rerender'); }

export function planRowHTML(alloc) {
  return alloc.rows.map(r => `<div class="kv-row">
    <div class="kv-k">${esc(r.label)} <span class="badge tone-muted">${esc(r.tag)}</span><small>${esc(r.note || '')}</small></div>
    <div class="kv-v">${esc(fmtWon(r.amount))}</div>
  </div>`).join('');
}


// v1.2.12 — '왜 이 금액?' : 예산 배분 계산 과정을 3단계로 보여주는 접힘 패널(기본 닫힘 · 접힘 하나로 통합)
export function whyPanelHTML(alloc) {
  const a = alloc;
  const bd = a.breakdown || { housing: 0, food: 0, misc: 0, medical_prep: 0 };
  const partial = a.income.hasInput && (a.income.me == null || a.income.wife == null);
  const fixedItems = (a.fixed.activeFixed || []).slice().sort((x, y) => (monthlyAmount(y) || 0) - (monthlyAmount(x) || 0));
  const fixedTop = fixedItems.slice(0, 4).map(r => `${esc(r.name)} ${esc(fmtWon(monthlyAmount(r)))}`).join(' · ');
  const fixedMore = fixedItems.length > 4 ? ` 외 ${fixedItems.length - 4}개` : '';
  const short = a.scenario === 2;
  const foodAfter = Math.max(0, bd.food - (a.cuts.food || 0));
  const miscAfter = Math.max(0, bd.misc - (a.cuts.misc || 0));
  const stageTxt = STAGE_LABEL[a.profile_snapshot.child_stage] || a.profile_snapshot.child_stage || '';
  const leaveNow = !!(a.leave_work && ((a.leave_work.me && a.leave_work.me.status !== 'normal') || (a.leave_work.wife && a.leave_work.wife.status !== 'normal')));

  const step1 = `<div class="why-step">
      <div class="why-h">1) 수입 − 고정지출</div>
      <div class="why-line">이번 달 수입 <b>${esc(fmtWon(a.income.total))}</b> − 고정 자동이체 <b>${esc(fmtWon(a.fixed.total))}</b> = 쓸 수 있는 돈 <b>${esc(fmtWon(a.available))}</b></div>
      ${partial ? '<div class="why-sub">1명 미입력 · 입력된 급여만 반영했어요</div>' : ''}
      ${fixedItems.length
        ? `<div class="why-sub">고정 항목: ${fixedTop}${fixedMore} · <button type="button" class="link-btn" data-act="go-assets-seg" data-seg="fixed">고정 탭에서 수정 ›</button></div>`
        : '<div class="why-sub">고정 자동이체 없음</div>'}
    </div>`;

  const cutLine = short
    ? `<div class="why-sub">부족해서 식비 최대 20%(<b>${esc(fmtWon(bd.food))} → ${esc(fmtWon(foodAfter))}</b>, −${esc(fmtWon(a.cuts.food || 0))}) · 잡비 최대 30%(<b>${esc(fmtWon(bd.misc))} → ${esc(fmtWon(miscAfter))}</b>, −${esc(fmtWon(a.cuts.misc || 0))})를 자동으로 줄였어요. 임신 준비·용돈은 줄이지 않아요.</div>`
      + `<div class="why-line">생활비 <b>${esc(fmtWon(a.livingBase))} → ${esc(fmtWon(a.livingBucket))}</b>${a.housingBudget > 0 ? ` 중 관리비 ${esc(fmtWon(a.housingBudget))}을 빼고 실제 쓸 돈 <b>${esc(fmtWon(a.livingDisplay))}</b>` : ` · 실제 쓸 돈 <b>${esc(fmtWon(a.livingDisplay))}</b>`}</div>`
    : `<div class="why-sub">${a.housingBudget > 0 ? `생활비 중 관리비 ${esc(fmtWon(a.housingBudget))}은 주거·고정비로 빠지고 실제 쓸 돈은 <b>${esc(fmtWon(a.livingDisplay))}</b>이에요.` : `생활비 예산 안에서 계획대로 쓸 수 있어요.`}</div>`;

  const step2 = `<div class="why-step">
      <div class="why-h">2) 생활비와 자동 절감</div>
      <div class="why-line">쓸 수 있는 돈 − 생활비 예산 <b>${esc(fmtWon(a.livingBase))}</b> = ${short ? `부족 <b style="color:var(--danger-text)">${esc(fmtWon(-a.remainder))}</b>` : `남는 돈 <b>${esc(fmtWon(a.remainder))}</b>`}</div>
      ${cutLine}
    </div>`;

  // 3) 배분 순서 — ①~⑤ 각각의 금액과 0원인 이유를 함께 (클로드 검수: 건너뛴 이유가 보여야 함)
  const stepLine = (label, amt, reason) => `<div class="why-line" style="margin-top:3px">${label} <b>${esc(amt)}</b> <span class="muted" style="font-weight:600">— ${esc(reason)}</span></div>`;
  const stageNow = a.profile_snapshot.child_stage || 'none';
  const workingBoth = !leaveNow;
  let step3;
  if (short) {
    step3 = `<div class="why-step">
      <div class="why-h">3) 남는 돈 나누는 순서</div>
      <div class="why-line tiny muted">① 출산 준비 → ② 의료비 예비비 → ③ 이사 예비비 → ④ 비상금 → ⑤ 장기 투자</div>
      <div class="why-sub">남는 돈이 없어서 ①~⑤ 모두 0원이에요. 부족한 <b>${esc(fmtWon(a.adultShortfall > 0 ? a.adultShortfall : -a.remainder))}</b>은 고정지출·생활비를 더 줄이거나 비상금을 써야 해요.</div>
    </div>`;
  } else {
    const birthReason = stageNow !== 'pregnant'
      ? (stageNow === 'preparing' ? '임신 중일 때만 켜져요(지금은 임신 준비 단계)' : '임신 중일 때만 켜져요')
      : (a.birth.flag || (a.birth.monthsLeft ? `목표를 ${a.birth.monthsLeft}개월로 나눠요` : '출산예정일·목표 확인 필요'));
    const bufferReason = a.bufferTarget <= 0
      ? '월 목표 없음'
      : (a.bufferNeed <= 0 ? '이번 달 목표 다 채웠어요'
        : (a.buffer >= a.bufferNeed ? `월 목표 ${fmtWon(a.bufferTarget)} 중 남은 ${fmtWon(a.bufferNeed)}`
          : `월 목표 ${fmtWon(a.bufferTarget)}까지 ${fmtWon(a.bufferNeed)} 남음 — 남는 돈 한도`));
    const housingGoal = Number(a.profile_snapshot && a.profile_snapshot.transition_reserve_monthly) || 0;
    const housingReason = housingGoal > 0 ? `월 목표 ${fmtWon(housingGoal)}` : (a.housingReserve > 0 ? '이사 예비비로 모아요' : '이사 예비비 목표 없음');
    const emergencyReason = a.emergency > 0 ? '남는 돈은 현금으로 모아요' : '남는 돈 없음';
    let investReason;
    if (a.invest > 0) investReason = '금리·물가 낮음 · 둘 다 정상 근무 — 남는 돈 30% 제안';
    else if (leaveNow) investReason = '휴직 중이라 중지';
    else if (stageNow === 'preparing') investReason = '임신 준비 중에는 켜지 않음(현금 우선)';
    else if (a.bufferTarget > 0 && a.buffer < a.bufferNeed) investReason = '예비비를 다 모은 뒤에 켜져요';
    else if (a.macro.regime !== 'easing') investReason = `금리·물가 ${REGIME_LABEL[a.macro.regime] || a.macro.regime || ''}라 꺼짐`;
    else if (!workingBoth) investReason = '둘 다 정상 근무일 때만 켜져요';
    else investReason = '여유분이 없어 꺼짐';
    step3 = `<div class="why-step">
      <div class="why-h">3) 남는 돈 나누는 순서</div>
      <div class="why-line tiny muted">① 출산 준비 → ② 의료비 예비비 → ③ 이사 예비비 → ④ 비상금 → ⑤ 장기 투자</div>
      ${stepLine('① 출산 준비', fmtWon(a.birth.reserve), birthReason)}
      ${stepLine('② 의료비 예비비', fmtWon(a.buffer), bufferReason)}
      ${stepLine('③ 이사 예비비', fmtWon(a.housingReserve), housingReason)}
      ${stepLine('④ 비상금', fmtWon(a.emergency), emergencyReason)}
      ${stepLine('⑤ 장기 투자', fmtWon(a.invest), investReason)}
      <div class="why-sub">0원인 항목은 지금 조건에 해당하지 않거나 목표가 없어서예요.</div>
    </div>`;
  }

  return `<details class="basis-details mt8" id="why-details">
    <summary class="basis-summary"><span class="small bold">왜 이 금액?</span><span class="basis-more">보기</span></summary>
    <div class="mt4">
      <div class="tiny muted">앱에 정해진 규칙으로 계산한 추천이에요.</div>
      ${step1}${step2}${step3}
      <div class="tiny muted mt4">기준: ${esc(a.reasonShort)}${a.macro.as_of ? ` · 기준일 ${esc(a.macro.as_of)}` : ''}${a.housingLine ? ` · ${esc(a.housingLine)}` : ''}${a.macro.fetch_status === 'stale' ? ' · 자동 갱신 실패' : ''}</div>
      <div class="tiny muted mt4">${esc(a.reason2)}</div>
    </div>
  </details>`;
}

function renderMonthSeg(state) {
  const month = currentMonthKST();
  const alloc = computeAllocation(state, month);
  const cur = state.incomes[month] || {};
  const prev = alloc.income.prevMonth;
  const plan = getActivePlan(state, month);

  const diff3 = (() => {
    const keys = Object.keys(state.incomes).filter(k => k < month && (state.incomes[k].me != null || state.incomes[k].wife != null)).sort().slice(-3);
    if (!keys.length) return null;
    const vals = keys.map(k => (Number(state.incomes[k].me) || 0) + (Number(state.incomes[k].wife) || 0));
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  })();

  const bucketBar = (pcts) => `<div class="bucket-bar">${alloc.buckets.map(b => `<i class="b-${b.key}" style="width:${Math.max(0, pcts[b.key] || 0)}%"></i>`).join('')}</div>`;
  const bucketLegend = (pcts) => `<div class="legend">${alloc.buckets.map(b => `<span><i class="b-${b.key}"></i>${esc(b.label)} ${Math.round(pcts[b.key] || 0)}%</span>`).join('')}</div>`;
  // v1.2.0 미니멀: 현재와 추천이 같은 항목은 막대 하나·한 줄로 줄이고, 차이가 나는 항목만 펼쳐 보여 준다
  const ratioDiffs = alloc.buckets.filter(b => Math.abs((alloc.currentPct[b.key] || 0) - (alloc.targetPct[b.key] || 0)) > 0.05);
  const sameRatio = ratioDiffs.length === 0;
  const diagRows = ratioDiffs.map(b => {
    const c = alloc.currentPct[b.key] || 0, t = alloc.targetPct[b.key] || 0;
    const dp = t - c; const dAmt = (alloc.recommended[b.key] || 0) - (alloc.current[b.key] || 0);
    const sign = dp > 0 ? '+' : '−';
    return `<div class="row between" style="padding:3px 0"><span class="small bold">${esc(b.label)}</span><span class="small num" style="white-space:nowrap">${Math.round(c)}% → <b>${Math.round(t)}%</b> <span style="color:${dp > 0 ? 'var(--ok-text)' : 'var(--danger-text)'}">${sign}${Math.abs(dp).toFixed(1)}%p · ${sign}${esc(fmtMan(Math.abs(dAmt)))}</span></span></div>`;
  }).join('');

  const fixedList = alloc.fixed.activeFixed.map(r => `<div class="row between" style="padding:4px 0;font-size:12.5px"><span class="ellipsis">${esc(KIND_ICON[r.kind] || '')} ${esc(r.name)}${r.amount == null ? ' <span class="chip-unknown">금액 미확인</span>' : ''}</span><span class="num bold">${r.amount != null ? esc(fmtWon(monthlyAmount(r))) : '—'}</span></div>`).join('');

  // 월 수입 분할 입력 — 본 급여(월 중순) · 복리후생비/수당(월 초) · 추가 수입을 각각 저장해도 합산 누적
  const fmtInput = v => v != null && v !== '' ? Number(v).toLocaleString('ko-KR') : '';
  const estPlaceholder = (member, field) => {
    const p = prev && state.incomes[prev] ? state.incomes[prev] : null;
    if (!p) return '0';
    const pit = getIncomeItems(p, member);
    const it = field === 'pay' ? pit.find(x => x.kind === 'pay') : pit.find(x => x.kind === 'benefit');
    return it && it.amount != null ? '예상 ' + fmtInput(it.amount) : '0';
  };
  const incomeBox = (member, label) => {
    const items = getIncomeItems(cur, member);
    const payV = (items.find(x => x.kind === 'pay') || {}).amount;
    const benV = (items.find(x => x.kind === 'benefit') || {}).amount;
    const extras = items.filter(x => x.kind === 'extra');
    const total = incomeTotalOf(cur, member);
    const extraRow = (labelV = '', amountV = null) => `<div class="inc-extra-row" data-extra-row>
      <input class="input" data-extra-label placeholder="항목" value="${esc(labelV === '추가 수입' ? '' : (labelV || ''))}" aria-label="추가 수입 항목명">
      <div class="input-wrap"><input class="input" data-extra-amount inputmode="numeric" data-money placeholder="금액" value="${fmtInput(amountV)}" aria-label="추가 수입 금액"><span class="suffix">원</span></div>
      <button type="button" class="btn danger icon" data-act="income-extra-del" aria-label="삭제" title="삭제">✕</button>
    </div>`;
    return `<div class="inc-box mt8" data-inc-box="${member}">
      <div class="row between"><span class="small bold">${esc(label)}</span><span class="small num bold" data-inc-total="${member}">${total != null ? esc(fmtWon(total)) : '미입력'}</span></div>
      <div class="form-grid mt4">
        <div class="field"><label for="inc-${member}-benefit">수당</label><div class="input-wrap"><input class="input" id="inc-${member}-benefit" inputmode="numeric" data-money data-inc-field="benefit" placeholder="${esc(estPlaceholder(member, 'benefit'))}" value="${fmtInput(benV)}"><span class="suffix">원</span></div></div>
        <div class="field"><label for="inc-${member}">급여</label><div class="input-wrap"><input class="input" id="inc-${member}" inputmode="numeric" data-money data-inc-field="pay" placeholder="${esc(estPlaceholder(member, 'pay'))}" value="${fmtInput(payV)}"><span class="suffix">원</span></div></div>
      </div>
      <div data-inc-extras="${member}">${extras.map(x => extraRow(x.label, x.amount)).join('')}</div>
      <div class="row between mt4"><button type="button" class="link-btn" data-act="income-extra-add" data-member="${member}">+ 추가</button></div>
    </div>`;
  };

  const hasIncome = alloc.income.hasInput;
  const partialIncome = hasIncome && (alloc.income.me == null || alloc.income.wife == null);
  const incomeHint = !hasIncome
    ? `<div class="formula">이번 달 급여 <b>미입력</b> · 고정 자동이체 <b>${esc(fmtWon(alloc.fixed.total))}</b></div>
        <div class="small muted mt4">급여를 입력하면 이번 달 예산을 계산해 드려요.</div>`
    : `<div class="formula">합산 <b>${esc(fmtWon(alloc.income.total))}</b> − 고정 <b>${esc(fmtWon(alloc.fixed.total))}</b> = 쓸 돈 <b>${esc(fmtWon(alloc.available))}</b></div>
        ${partialIncome ? '<div class="tiny muted mt4">1명 미입력 · 입력된 급여만 반영했어요</div>' : ''}`;

  return `<div class="assets-layout">
    <div class="stack">
      <div class="card" id="income-card">
        <div class="row between"><div class="section-title">급여</div><div class="section-sub">${esc(month)}</div></div>
        ${incomeBox('me', memberName(state.profile, 'me'))}
        ${incomeBox('wife', memberName(state.profile, 'wife'))}
        <div class="row between mt8">
          <span class="small muted">${alloc.income.hasInput ? `합산 ${esc(fmtWon(alloc.income.total))}` : ''}</span>
          <button class="btn primary" type="button" data-act="save-income">저장</button>
        </div>
        ${prev ? `<div class="small muted mt4">전월 ${alloc.income.prevTotal != null ? `${alloc.income.total - alloc.income.prevTotal >= 0 ? '+' : '−'}${esc(fmtMan(Math.abs(alloc.income.total - alloc.income.prevTotal)))}` : '—'}${diff3 != null ? ` · 3개월 평균 ${esc(fmtMan(diff3))}` : ''}</div>` : ''}
      </div>

      <div class="card" id="income-sum-card">
        ${incomeHint}
        <div class="row between mt4">
          <span class="mini muted small">${alloc.fixed.pausedCount ? `정지 ${alloc.fixed.pausedCount} · ` : ''}${alloc.fixed.missingAmountCount ? `미확인 ${alloc.fixed.missingAmountCount}` : ''}</span>
          <span class="row" style="gap:8px">
            ${hasIncome ? '' : '<button class="btn primary sq" type="button" data-act="income-focus">급여 입력</button>'}
            <button class="link-btn" type="button" data-act="go-assets-seg" data-seg="fixed">고정 탭 ›</button>
            <button class="link-btn" type="button" data-act="toggle-fixed-list">${fixedOpen ? '고정 내역 접기' : '고정 내역'}</button>
          </span>
        </div>
        ${fixedOpen ? `<div class="mt4">${fixedList || '<div class="empty">고정 항목 없음</div>'}</div>` : ''}
      </div>

      <div class="card">
        <div class="row between"><div class="section-title">쓰임새</div>${!hasIncome ? '<span class="badge tone-muted">급여 미입력</span>' : partialIncome ? '<span class="badge tone-muted">1명 미입력</span>' : `<span class="badge ${alloc.scenario === 1 ? 'tone-ok' : 'tone-danger'}">${alloc.scenario === 1 ? '여유' : '적자 주의'}</span>`}</div>
        ${hasIncome ? `
        <div class="small bold mt4" style="font-size:13.5px">${esc(alloc.reasonShort)}</div>
        <div class="mt8 small bold">비중${sameRatio ? ' <span class="tiny muted" style="font-weight:600">현재 = 추천</span>' : ''}</div>
        ${sameRatio
          ? `${bucketBar(alloc.currentPct)}${bucketLegend(alloc.currentPct)}`
          : `<div class="row" style="gap:10px;align-items:flex-start;margin-top:6px">
          <div class="grow"><div class="tiny muted">현재</div>${bucketBar(alloc.currentPct)}${bucketLegend(alloc.currentPct)}</div>
          <div class="grow"><div class="tiny muted">추천</div>${bucketBar(alloc.targetPct)}${bucketLegend(alloc.targetPct)}</div>
        </div>
        <div class="card soft tight mt8">${diagRows}</div>`}
        ` : '<div class="small muted mt4">급여를 입력하면 이번 달 예산을 계산해 드려요.</div>'}
      </div>
    </div>
    <div class="stack">
      <div class="card" id="plan-card">
        <div class="row between">
          <div class="section-title">나누기</div>
          <div class="row" style="gap:6px;align-items:center">
            <span class="num bold" style="white-space:nowrap;font-size:13px">${hasIncome ? esc(balanceLabel(alloc.balance)) : '잔액 —'}</span>
            <button class="btn soft sq" type="button" data-act="open-budget-edit">예산 수정</button>
          </div>
        </div>
        ${hasIncome ? `
        <div class="mt4">${planRowHTML(alloc)}</div>
        ${alloc.scenario === 2 && alloc.adultShortfall > 0 ? `<div class="mt8 small" style="color:var(--danger-text);font-weight:800">${esc(fmtWon(alloc.adultShortfall))}이 부족해요</div><div class="tiny muted">고정지출·생활비를 조정해 보세요</div>` : ''}
        <div class="progress mt4"><i style="width:${Math.min(100, Math.max(0, alloc.income.total ? (1 - Math.abs(alloc.balance) / Math.max(1, alloc.income.total)) * 100 : 0))}%"></i></div>
        <div class="small muted mt8">${esc(alloc.brief)}</div>
        ${alloc.birth.flag ? `<div class="check-need mt8">${esc(alloc.birth.flag)}</div>` : ''}
        ${whyPanelHTML(alloc)}
        <button class="btn primary block big mt12" type="button" data-act="apply-plan">${partialIncome ? '입력된 급여로 적용' : '적용'}</button>
        ` : `
        <div class="empty mt8">급여를 입력하면 이번 달 나누기를 계산해 드려요.</div>
        <div class="tiny muted">앱에 정해진 규칙으로 추천 금액을 계산해요 — [예산 수정]에서 생활비·예비비를 바로 바꿀 수 있어요.</div>
        <button class="btn primary block big mt12" type="button" data-act="income-focus">급여 입력</button>
        `}
        <div class="row between mt8">
          <span class="small muted">${plan ? `적용됨 · ${esc(plan.applied_at)} (${esc(plan.scenario_label || '')})` : '미적용'}</span>
          <button class="link-btn" type="button" data-act="plan-history">이력 ›</button>
        </div>
      </div>
      <div class="card tight">
        <div class="row between"><span class="small bold">이번 달 의료비</span><span class="small num bold">${esc(fmtWon(alloc.medicalSpent))} <span class="muted" style="font-weight:600">/ 예비비 ${esc(fmtWon(alloc.bufferTarget))}</span></span></div>
        ${alloc.medicalSpent > alloc.bufferTarget ? '<div class="check-need mt4">예비비 초과</div>' : `<div class="progress mt4"><i style="width:${alloc.bufferTarget ? Math.min(100, Math.round(alloc.medicalSpent / alloc.bufferTarget * 100)) : 0}%"></i></div>`}
      </div>
      <div class="card tight">
        <div class="row between"><span class="small bold">🎁 혜택</span><button class="btn soft sq" type="button" data-act="open-benefits">보기</button></div>
      </div>
      <div class="card tight">
        <div class="row between"><span class="small bold">📈 금리·물가 <span class="muted" style="font-weight:600">${esc(REGIME_LABEL[alloc.macro.regime] || alloc.macro.regime)}${alloc.macro.as_of ? ` · ${esc(alloc.macro.as_of)}` : ''}</span></span><button class="btn ghost sq" type="button" data-act="open-macro">입력</button></div>
      </div>
      ${renderStockCard(state)}
    </div>
  </div>`;
}

function renderFixedSeg(state) {
  const fixed = getFixedSummary(state);
  const subs = getSubscriptions(state);
  const stot = subscriptionTotals(state);
  const items = state.recurring.filter(r => {
    if (subsFilter === 'all') return true;
    if (subsFilter === 'fixed') return r.kind !== 'subscription';
    if (subsFilter === 'sub') return r.kind === 'subscription';
    return (r.kind === 'subscription' ? ((state.subscriptions[r.id] || {}).account_owner || r.owner) : r.owner) === subsFilter;
  });
  const nonSubs = items.filter(r => r.kind !== 'subscription');
  const subItems = items.filter(r => r.kind === 'subscription');

  const chip = (k, label) => `<button type="button" class="chip${subsFilter === k ? ' active' : ''}" data-act="subs-filter" data-filter="${k}">${label}</button>`;

  const itemCard = (r) => {
    const sub = state.subscriptions[r.id] || {};
    const isSub = r.kind === 'subscription';
    const miss = missingFieldsOf(r, isSub ? sub : null);
    const due = r.status === 'cancel_planned' && sub.cancel_effective_on ? sub.cancel_effective_on : r.due_date;
    const d = due ? ddayInfo(due) : null;
    const amt = r.amount == null ? '<span class="chip-unknown">금액 미확인</span>' : `<span class="item-amt">${esc(fmtWon(r.amount))}${r.cycle_months > 1 ? ` <span class="tiny muted">/ ${r.cycle_months}개월 · 월 ${esc(fmtWon(monthlyAmount(r)))}</span>` : ''}</span>`;
    if (isSub) {
      const lastRev = sub.last_reviewed_on ? Math.max(0, Math.round((Date.now() + 9 * 3600e3 - new Date(sub.last_reviewed_on).getTime()) / (30 * 86400000))) : null;
      return `<button type="button" class="card item-card sub-card" style="width:100%;text-align:left;display:block" data-act="edit-item" data-id="${esc(r.id)}">
        <div class="item-head"><div class="grow"><div class="item-title">${esc(r.name)}</div>
          <div class="item-sub">${esc(sub.plan_name || '요금제 미확인')} · ${esc(fmtWon(r.amount != null ? r.amount : null))}${r.cycle_months > 1 && r.amount != null ? ` (월 환산 ${esc(fmtWon(monthlyAmount(r)))})` : ''}</div></div>
          <span class="badge tone-${STATUS_TONE[r.status] || 'muted'}">${STATUS_LABEL[r.status] || r.status}</span></div>
        <div class="item-line">${esc(ownerName(state, sub.account_owner || r.owner))} 계정 · ${esc(sub.account_id_masked || '아이디 미입력')} · ${esc(LOGIN_LABEL[sub.login_method] || '로그인 방식 미확인')}</div>
        <div class="item-line">${r.pay_day ? `매월 ${r.pay_day}일 결제` : '결제일 미확인'}${due ? ` · ${r.status === 'cancel_planned' ? '해지' : r.due_date === sub.cancel_effective_on ? '해지' : '다음 갱신'} ${ddayChip(due)}` : ''} · ${esc(sub.share_scope || '공유 범위 미입력')}</div>
        <div class="item-line">${sub.payment_method ? esc(sub.payment_method) : '결제 수단 미확인'}${lastRev != null ? ` · 최근 검토 ${lastRev}개월 전${sub.review_memo ? ' · ' + esc(sub.review_memo) : ''}` : (sub.review_memo ? ' · ' + esc(sub.review_memo) : '')}</div>
        <div class="item-line" style="display:flex;justify-content:space-between;align-items:center;gap:6px">${miss.length ? `<span class="chip-unknown">빈 정보 ${miss.length}개 · 채우기</span>` : '<span></span>'}<span class="entry-edit-cue">수정 ›</span></div>
      </button>`;
    }
    return `<button type="button" class="card item-card" style="width:100%;text-align:left;display:block" data-act="edit-item" data-id="${esc(r.id)}">
      <div class="item-head"><div class="grow"><div class="item-title">${esc(KIND_ICON[r.kind] || '•')} ${esc(r.name)}</div>
        <div class="item-sub">${esc(r.institution || '은행·회사 미확인')} · ${esc(KIND_LABEL[r.kind] || r.kind)} · ${esc(ownerName(state, r.owner))}${r.budget_treatment === 'living' ? ' · 생활비 내 포함' : ''}</div></div>
        <div class="right">${amt}<div><span class="badge tone-${STATUS_TONE[r.status] || 'muted'}">${STATUS_LABEL[r.status] || r.status}</span></div></div></div>
      <div class="item-line">${r.pay_day ? `매월 ${r.pay_day}일` : '이체일 <span class="chip-unknown">미확인</span>'}${r.date_kind && r.due_date ? ` · ${r.date_kind === 'maturity' ? '만기' : '갱신'} ${esc(r.due_date)} ${ddayChip(r.due_date)}` : (r.date_kind ? ` · ${r.date_kind === 'maturity' ? '만기' : '갱신'} <span class="chip-unknown">미확인</span>` : '')}${r.is_flexible === true ? ' · 자유적립식' : r.is_flexible === null || r.is_flexible === undefined ? ' · <span class="chip-unknown">자유적립식 확인 필요</span>' : ''}</div>
      ${r.memo ? `<div class="item-line">${esc(r.memo)}</div>` : ''}
      <div class="item-line" style="display:flex;justify-content:space-between;align-items:center;gap:6px">${miss.length ? `<span class="chip-unknown">빈 정보 ${miss.length}개 · 채우기</span>` : '<span></span>'}<span class="entry-edit-cue">수정 ›</span></div>
    </button>`;
  };

  return `<div class="stack">
    <div class="card tight">
      <div class="row between"><span class="small bold">월 고정 ${esc(fmtWon(fixed.total))}</span><span class="row" style="gap:6px"><span class="tiny muted">정지 ${fixed.pausedCount} · 미확인 ${fixed.missingFieldCount}</span><button class="btn soft sq" type="button" data-act="open-budget-edit">예산 수정 ›</button></span></div>
      <div class="row between mt4"><span class="small bold">구독 월 ${esc(fmtWon(stot.total))}</span><span class="tiny muted">${stot.count === 0 ? '구독 없음' : `${esc(memberName(state.profile, 'me'))} ${esc(fmtWon(stot.by.me))} · ${esc(memberName(state.profile, 'wife'))} ${esc(fmtWon(stot.by.wife))} · 공동 ${esc(fmtWon(stot.by.shared))}${stot.unknown ? ` · 미확인 ${stot.unknown}` : ''}`}</span></div>
      <div class="tiny muted mt4">카드를 누르면 금액·이체일·은행·상태를 바로 수정할 수 있어요.</div>
    </div>
    <div class="chip-row">
      ${chip('all', '전체')}${chip('fixed', '고정')}${chip('sub', '구독')}${chip('me', esc(memberName(state.profile, 'me')))}${chip('wife', esc(memberName(state.profile, 'wife')))}${chip('shared', '공동')}
      <button type="button" class="chip" data-act="add-item" style="border-style:dashed;color:var(--accent-text)">+ 추가</button>
    </div>
    ${nonSubs.length ? `<div class="stack">${nonSubs.map(itemCard).join('')}</div>` : ''}
    ${subItems.length ? `<div class="stack">${subItems.map(itemCard).join('')}</div>` : (subsFilter === 'sub' ? '<div class="empty">구독 없음 · + 추가</div>' : '')}
    ${!nonSubs.length && !subItems.length ? '<div class="empty">항목 없음 · + 추가</div>' : ''}
  </div>`;
}

function renderTimelineSeg(state) {
  const today = todayKST();
  const rows = [];
  for (const r of state.recurring) {
    const sub = state.subscriptions[r.id] || {};
    let date = null, label = '';
    if (r.status === 'canceled') { date = sub.cancel_effective_on || r.due_date || null; label = '해지 완료'; }
    else if (r.status === 'cancel_planned' && sub.cancel_effective_on) { date = sub.cancel_effective_on; label = '해지 예정'; }
    else if (r.due_date) { date = r.due_date; label = r.date_kind === 'renewal' ? '갱신' : '만기'; }
    rows.push({ r, date, label });
  }
  const active = rows.filter(x => x.r.status !== 'canceled');
  const canceled = rows.filter(x => x.r.status === 'canceled');
  const inRange = (x) => {
    if (!x.date) return timelineFilter === 'all';
    const d = ddayInfo(x.date, today);
    if (timelineFilter === 'd30') return d && d.days <= 30;
    if (timelineFilter === 'year') return x.date.slice(0, 4) === today.slice(0, 4);
    return true;
  };
  const shown = active.filter(x => x.date && inRange(x)).sort((a, b) => a.date.localeCompare(b.date));
  // 만기/갱신일이 있는데 날짜만 아직 안 넣은 항목만 남긴다 (이체일만 있는 휴대폰 요금·구독은 만기가 아니라 제외)
  const undated = active.filter(x => !x.date && x.r.date_kind && timelineFilter === 'all');
  const byMonth = {};
  for (const x of shown) { const m = monthOf(x.date); (byMonth[m] = byMonth[m] || []).push(x); }
  const line = (x) => `<button type="button" class="entry-row" style="width:100%;border-left:0;border-right:0;border-top:0;background:transparent;text-align:left" data-act="edit-item" data-id="${esc(x.r.id)}">
    <span class="summary-ico">${KIND_ICON[x.r.kind] || '•'}</span>
    <div class="entry-main"><div class="entry-title">${esc(x.r.name)}</div><div class="entry-sub">${esc(x.label)} · ${esc(x.r.institution || '은행·회사 미확인')} · ${esc(ownerName(state, x.r.owner))}</div></div>
    <div class="right"><div class="entry-amt">${x.r.amount != null ? esc(fmtWon(monthlyAmount(x.r))) : '<span class="chip-unknown">미확인</span>'}</div><div class="tiny muted">${esc(x.date)} ${ddayChip(x.date)}</div></div>
  </button>`;
  return `<div class="stack">
    <div class="chip-row">
      <button type="button" class="chip${timelineFilter === 'all' ? ' active' : ''}" data-act="timeline-filter" data-filter="all">전체</button>
      <button type="button" class="chip${timelineFilter === 'd30' ? ' active' : ''}" data-act="timeline-filter" data-filter="d30">D-30 이내</button>
      <button type="button" class="chip${timelineFilter === 'year' ? ' active' : ''}" data-act="timeline-filter" data-filter="year">올해 안</button>
    </div>
    ${Object.keys(byMonth).sort().map(m => `<div><div class="timeline-month">${esc(m.replace('-', '년 '))}월</div><div class="card tight" style="padding-top:0;padding-bottom:0">${byMonth[m].map(line).join('')}</div></div>`).join('')}
    ${undated.length ? `<div><div class="timeline-month">날짜를 아직 안 넣었어요</div><div class="card tight" style="padding-top:0;padding-bottom:0">${undated.map(x => `<button type="button" class="entry-row" style="width:100%;border-left:0;border-right:0;border-top:0;background:transparent;text-align:left" data-act="edit-item" data-id="${esc(x.r.id)}"><span class="summary-ico">${KIND_ICON[x.r.kind] || '•'}</span><div class="entry-main"><div class="entry-title">${esc(x.r.name)}</div><div class="entry-sub">${esc(x.r.institution || '은행·회사 미확인')} · ${esc(ownerName(state, x.r.owner))}</div></div><span class="chip-unknown">${x.r.date_kind === 'renewal' ? '갱신일 미입력' : '만기일 미입력'}</span></button>`).join('')}</div></div>` : ''}
    ${!shown.length && !undated.length ? '<div class="empty">이 구간에 만기·갱신 예정 항목이 없어요</div>' : ''}
    ${canceled.length ? `<div><button type="button" class="btn ghost block" data-act="timeline-canceled">해지됨 ${canceled.length}건 ${timelineCanceledOpen ? '접기' : '펼치기'}</button>${timelineCanceledOpen ? `<div class="card tight">${canceled.map(x => `<div class="entry-row"><div class="entry-main"><div class="entry-title">${esc(x.r.name)}</div><div class="entry-sub">${esc(x.label)} · ${esc(ownerName(state, x.r.owner))}${x.date ? ' · ' + esc(x.date) : ''}</div></div><span class="badge tone-muted">해지 완료</span></div>`).join('')}</div>` : ''}</div>` : ''}
  </div>`;
}

export function render(state) {
  const seg = state.settings.assets_segment || 'month';
  const segBtn = (k, l) => `<button type="button" class="${seg === k ? 'active' : ''}" data-act="assets-seg" data-seg="${k}">${l}</button>`;
  return `<div class="stack">
    <div class="page-head"><h2 class="page-title">자산</h2><div class="page-sub">${esc(currentMonthKST())}</div></div>
    <div class="tab-sticky"><div class="seg" role="tablist">${segBtn('month', '이번 달')}${segBtn('fixed', '고정지출')}${segBtn('timeline', '만기·해지일')}</div></div>
    ${seg === 'fixed' ? renderFixedSeg(state) : seg === 'timeline' ? renderTimelineSeg(state) : renderMonthSeg(state)}
  </div>`;
}

// ── 시트: 배분 적용 확인 ───────────────────────────────
function openApplyConfirm(state, ctx) {
  const month = currentMonthKST();
  const alloc = computeAllocation(state, month);
  const before = getLivingBudget(state, month);
  const after = alloc.livingBucket;
  confirmSheet({
    title: '월급 나누기',
    lines: [
      `남은 생활비 <b>${esc(fmtWon(before))}</b> → <b>${esc(fmtWon(after))}</b>`,
      '이체·자동이체는 그대로',
    ],
    confirmText: '적용',
    onConfirm: () => {
      const st = store();
      const plan = applyAllocation(st.state, alloc);
      st.state.settings.selected_date = todayKST();
      st.save('apply-plan');
      toast(`적용 완료 · 생활비 ${fmtWon(plan.living_bucket)}`);
    },
  });
}

function openPlanHistory(state) {
  const plans = state.allocation_plans || [];
  const html = plans.length ? `<div class="stack">${plans.map(p => `<div class="card tight">
    <div class="row between"><span class="bold small">${esc(p.month)} ${p.is_active ? '<span class="badge tone-ok">현재 적용</span>' : '<span class="badge tone-muted">이력</span>'}</span><span class="tiny muted">${esc(p.applied_at || '')}</span></div>
    <div class="small muted mt4">${esc(p.reasons || '').split('\n').join('<br>')}</div>
    <div class="row wrap mt4" style="gap:3px 10px">${Object.entries(p.amounts || {}).filter(([k, v]) => typeof v === 'number' && v !== 0 && !['housing_fixed', 'savings_invest', 'allowance', 'buffer_medical'].includes(k)).map(([k, v]) => `<span class="tiny bold">${({ living: '생활비', buffer: '예비비', emergency: '비상금', birth_reserve: '출산 준비', housing_reserve: '이사 예비비', invest: '장기 투자' })[k] || k} ${esc(fmtWon(v))}</span>`).join('')}</div>
  </div>`).join('')}</div>` : '<div class="empty">아직 저장한 나누기 계획이 없어요</div>';
  openSheet({ title: '나누기 이력', html, wide: true });
}

// ── 시트: 고정·구독 항목 추가/수정 ───────────────────────────────
export function openRecurringSheet(state, ctx, itemId = null, presetKind = null) {
  const r = itemId ? state.recurring.find(x => x.id === itemId) : null;
  const sub = r ? (state.subscriptions[r.id] || {}) : {};
  const kind = r ? r.kind : (presetKind || 'fixed');
  const title = r ? '항목 수정' : '항목 추가';
  const isSub = kind === 'subscription';
  const opt = (v, l, cur) => `<option value="${v}"${String(cur) === String(v) ? ' selected' : ''}>${l}</option>`;
  const html = `<div class="form-stack">
    <div class="card accent tight small"><b>비밀번호·카드번호·CVC·OTP는 저장하지 않아요.</b></div>
    <div class="form-grid">
      <div class="field full"><label for="rc-name">${isSub ? '서비스' : '이름'}</label><input class="input" id="rc-name" value="${esc(r ? r.name : '')}" placeholder="${isSub ? '예: 넷플릭스' : '예: 청년미래적금'}"></div>
      <div class="field"><label for="rc-kind">구분</label><select class="input" id="rc-kind">${Object.entries(KIND_LABEL).map(([v, l]) => opt(v, l, kind)).join('')}</select></div>
      <div class="field"><label for="rc-owner">담당</label><select class="input" id="rc-owner">${[['me', memberName(state.profile, 'me')], ['wife', memberName(state.profile, 'wife')], ['shared', '공동']].map(([v, l]) => opt(v, l, r ? r.owner : 'shared')).join('')}</select></div>
      <div class="field"><label for="rc-inst">은행·회사</label><input class="input" id="rc-inst" value="${esc(r && r.institution ? r.institution : '')}" placeholder="선택"></div>
      <div class="field"><label for="rc-amount">금액</label><input class="input" id="rc-amount" inputmode="numeric" data-money value="${r && r.amount != null ? Number(r.amount).toLocaleString('ko-KR') : ''}" placeholder="선택"></div>
      <div class="field"><label for="rc-cycle">결제 주기</label><select class="input" id="rc-cycle">${opt(1, '매월', r ? (r.cycle_months || 1) : 1)}${opt(12, '매년 (월로 나눠 계산)', r ? (r.cycle_months || 1) : 1)}</select></div>
      <div class="field"><label for="rc-payday">이체일</label><input class="input" id="rc-payday" inputmode="numeric" value="${r && r.pay_day ? r.pay_day : ''}" placeholder="N일"></div>
      <div class="field"><label for="rc-datekind">날짜 종류</label><select class="input" id="rc-datekind">${opt('', '없음', r && r.date_kind ? r.date_kind : '')}${opt('maturity', '만기일', r && r.date_kind ? r.date_kind : '')}${opt('renewal', '갱신일', r && r.date_kind ? r.date_kind : '')}</select></div>
      <div class="field"><label for="rc-due">만기/갱신일</label>${dateInputHTML('rc-due', r && r.due_date ? r.due_date : '', { label: '만기/갱신일' })}</div>
      <div class="field"><label for="rc-source">출금 수단</label><input class="input" id="rc-source" value="${esc(r && r.source_account ? r.source_account : '')}" placeholder="이름만"></div>
      <div class="field"><label for="rc-flex">자유적립</label><select class="input" id="rc-flex">${opt('', '확인 필요', r && r.is_flexible != null ? String(r.is_flexible) : '')}${opt('true', '가능', r && r.is_flexible != null ? String(r.is_flexible) : '')}${opt('false', '불가', r && r.is_flexible != null ? String(r.is_flexible) : '')}</select></div>
      <div class="field"><label for="rc-budget">예산</label><select class="input" id="rc-budget">${opt('fixed', '고정 차감', r ? r.budget_treatment : 'fixed')}${opt('living', '생활비 내 포함', r ? r.budget_treatment : 'fixed')}</select></div>
      <div class="field"><label for="rc-status">상태</label><select class="input" id="rc-status">${Object.entries(STATUS_LABEL).map(([v, l]) => opt(v, l, r ? r.status : 'active')).join('')}</select></div>
      <div class="field full"><label for="rc-memo">메모</label><input class="input" id="rc-memo" value="${esc(r && r.memo ? r.memo : '')}" placeholder="선택"></div>
    </div>
    <div id="rc-sub-fields" class="${isSub ? '' : 'hidden'}">
      <hr class="divider">
      <div class="small bold">구독</div>
      <div class="form-grid mt4">
        <div class="field"><label for="sb-plan">요금제</label><input class="input" id="sb-plan" value="${esc(sub.plan_name || '')}" placeholder="예: 개인 요금제 · 광고형 스탠다드"></div>
        <div class="field"><label for="sb-acctowner">계정 소유자</label><select class="input" id="sb-acctowner">${[['me', memberName(state.profile, 'me')], ['wife', memberName(state.profile, 'wife')], ['shared', '공동']].map(([v, l]) => opt(v, l, sub.account_owner || 'shared')).join('')}</select></div>
        <div class="field"><label for="sb-id">계정 메모</label><input class="input" id="sb-id" value="${esc(sub.account_id_masked || '')}" placeholder="예: abc***@gmail.com"></div>
        <div class="field"><label for="sb-login">로그인 방식</label><select class="input" id="sb-login">${opt('', '미확인', sub.login_method || '')}${Object.entries(LOGIN_LABEL).map(([v, l]) => opt(v, l, sub.login_method || '')).join('')}</select></div>
        <div class="field"><label for="sb-share">공유</label><select class="input" id="sb-share">${opt('', '미입력', sub.share_scope || '')}${['부부 공동', '개인 단독', '가족 공유', '기타'].map(v => opt(v, v, sub.share_scope || '')).join('')}</select></div>
        <div class="field"><label for="sb-pay">결제 수단</label><input class="input" id="sb-pay" value="${esc(sub.payment_method || '')}" placeholder="예: 현대카드"></div>
        <div class="field"><label for="sb-cancel">해지일</label>${dateInputHTML('sb-cancel', sub.cancel_effective_on || '', { label: '해지일' })}</div>
        <div class="field"><label for="sb-reviewed">검토일</label>${dateInputHTML('sb-reviewed', sub.last_reviewed_on || '', { label: '검토일' })}</div>
        <div class="field full"><label for="sb-reviewmemo">메모</label><input class="input" id="sb-reviewmemo" value="${esc(sub.review_memo || '')}" placeholder="예: 해지 검토 · 미사용"></div>
      </div>
    </div>
  </div>`;
  const foot = `${r ? '<button class="btn danger auto" type="button" data-del>삭제</button>' : ''}<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  let mounted = false;
  openSheet({
    title, html, foot, wide: true, dirty: () => mounted,
    onMount(sheet) {
      const q = s => sheet.querySelector(s);
      q('#rc-kind').addEventListener('change', () => { q('#rc-sub-fields').classList.toggle('hidden', q('#rc-kind').value !== 'subscription'); mounted = true; });
      sheet.addEventListener('input', () => { mounted = true; });
      q('[data-cancel]').addEventListener('click', () => { mounted = false; closeSheet(true); });
      q('[data-save]').addEventListener('click', () => {
        const name = textOrNull(q('#rc-name').value);
        if (!name) { toast(isSub ? '서비스명을 입력해 주세요' : '항목명을 입력해 주세요'); return; }
        const k = q('#rc-kind').value;
        const flexV = q('#rc-flex').value;
        const payload = {
          name, kind: k, owner: q('#rc-owner').value,
          institution: textOrNull(q('#rc-inst').value),
          amount: numOrNull(q('#rc-amount').value),
          cycle_months: Number(q('#rc-cycle').value) || 1,
          pay_day: numOrNull(q('#rc-payday').value),
          date_kind: textOrNull(q('#rc-datekind').value),
          due_date: textOrNull(q('#rc-due').value),
          source_account: textOrNull(q('#rc-source').value),
          is_flexible: flexV === '' ? null : flexV === 'true',
          budget_treatment: q('#rc-budget').value,
          status: q('#rc-status').value,
          memo: textOrNull(q('#rc-memo').value),
        };
        if (payload.pay_day != null && (payload.pay_day < 1 || payload.pay_day > 31)) { toast('결제일은 1~31 사이로 입력해 주세요'); return; }
        if (payload.date_kind && !payload.due_date) { /* 미확인 허용 */ }
        if (!payload.date_kind) payload.due_date = null;
        mounted = false;
        const st = store();
        let id = r ? r.id : uid('rc');
        if (r) Object.assign(r, payload);
        else st.state.recurring.push({ id, confirmed: false, sort_order: st.state.recurring.length, ...payload });
        if (k === 'subscription') {
          const subPayload = {
            plan_name: textOrNull(q('#sb-plan').value), account_owner: q('#sb-acctowner').value,
            account_id_masked: textOrNull(q('#sb-id').value), login_method: textOrNull(q('#sb-login').value),
            share_scope: textOrNull(q('#sb-share').value), payment_method: textOrNull(q('#sb-pay').value),
            cancel_effective_on: textOrNull(q('#sb-cancel').value), last_reviewed_on: textOrNull(q('#sb-reviewed').value),
            review_memo: textOrNull(q('#sb-reviewmemo').value),
          };
          st.state.subscriptions[id] = { ...(st.state.subscriptions[id] || {}), ...subPayload };
        } else if (st.state.subscriptions[id]) {
          delete st.state.subscriptions[id];
        }
        st.save('recurring');
        closeSheet(true);
        toast(r ? '수정했어요' : '항목을 추가했어요');
      });
      const del = q('[data-del]');
      if (del) del.addEventListener('click', () => {
        mounted = false; closeSheet(true);
        confirmSheet({
          title: '항목 삭제', lines: [`<b>${esc(r.name)}</b> 항목을 삭제할까요? 이력은 남지 않아요.`], confirmText: '삭제', tone: 'danger',
          onConfirm: () => { const st = store(); st.state.recurring = st.state.recurring.filter(x => x.id !== r.id); delete st.state.subscriptions[r.id]; st.save('recurring-del'); toast('삭제했어요'); },
        });
      });
      mounted = true;
    },
  });
}

// v1.2.12 — 예산 수정 시트: 생활비 총액 → 4분할 → 의료비 예비비 → 이사 예비비 (즉시 재계산 · 저장 후 남는 돈 변화 안내)
export function openBudgetEditSheet(state) {
  const s0 = state;
  const bd = { ...(s0.settings.living_breakdown || {}) };
  const cur = {
    living: s0.settings.living_budget != null ? Number(s0.settings.living_budget) : 0,
    housing: s0.settings.housing_budget != null ? Number(s0.settings.housing_budget) : (bd.housing || 0),
    food: bd.food != null ? Number(bd.food) : Math.round((Number(s0.settings.living_budget) || 0) * 0.45),
    misc: bd.misc != null ? Number(bd.misc) : Math.round((Number(s0.settings.living_budget) || 0) * 0.2),
    medprep: bd.medical_prep != null ? Number(bd.medical_prep) : 0,
    buffer: s0.settings.buffer_target != null ? Number(s0.settings.buffer_target) : 0,
    hreserve: s0.profile.transition_reserve_monthly != null ? Number(s0.profile.transition_reserve_monthly) : 0,
  };
  const moneyField = (id, label, val, ph = '0') => `<div class="field"><label for="${id}">${esc(label)}</label><div class="input-wrap"><input class="input" id="${id}" inputmode="numeric" data-money value="${val ? Number(val).toLocaleString('ko-KR') : ''}" placeholder="${esc(ph)}"><span class="suffix">원</span></div></div>`;
  const html = `<div class="stack">
    <div class="tiny muted">앱에 정해진 규칙으로 예산을 추천해요. 금액을 바꾸면 남는 돈과 쓰임새가 바로 다시 계산돼요.</div>
    <div class="card tight">
      ${moneyField('be-living', '생활비 (월 총액 · 관리비 포함)', cur.living)}
      <div class="section-head mt8"><h3 class="section-title" style="font-size:13.5px">생활비 4분할</h3><span class="tiny muted">합계가 생활비 이하여야 해요</span></div>
      <div class="form-grid mt4">
        ${moneyField('be-housing', '주거·관리비', cur.housing)}
        ${moneyField('be-food', '식비', cur.food)}
        ${moneyField('be-misc', '잡비', cur.misc)}
        ${moneyField('be-medprep', '의료·임신 준비', cur.medprep)}
      </div>
      <div id="be-split-hint" class="tiny mt4" aria-live="polite"></div>
      <div class="row" style="justify-content:flex-end;gap:6px"><button class="btn ghost sq hidden" type="button" data-be="match-living">생활비 총액을 합계로 맞추기</button><button class="btn ghost sq" type="button" data-be="fill-misc">안 나눈 금액을 잡비에 넣기</button></div>
    </div>
    <div class="card tight">
      <div class="form-grid">
        ${moneyField('be-buffer', '의료비 예비비 (월 목표)', cur.buffer)}
        ${moneyField('be-hreserve', '이사 예비비 (월)', cur.hreserve, '안 쓰면 비움')}
      </div>
      <div class="tiny muted mt4">적자일 때는 식비 최대 20%·잡비 최대 30%만 자동으로 줄여요. 임신 준비·용돈은 줄이지 않아요.</div>
    </div>
  </div>`;
  const foot = `<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>`;
  openSheet({
    title: '예산 수정', html, foot, wide: true, id: 'budget-edit-sheet',
    onMount(sheetEl) {
      const q = id => sheetEl.querySelector('#' + id);
      const num = id => { const raw = String((q(id) || {}).value || '').replace(/[^0-9]/g, ''); return raw ? Number(raw) : 0; };
      const hint = sheetEl.querySelector('#be-split-hint');
      const saveBtn = sheetEl.querySelector('[data-save]');
      const fillBtn = sheetEl.querySelector('[data-be="fill-misc"]');
      const matchBtn = sheetEl.querySelector('[data-be="match-living"]');
      const refresh = () => {
        const living = num('be-living');
        const sum = num('be-housing') + num('be-food') + num('be-misc') + num('be-medprep');
        const rest = living - sum;
        if (rest > 0) hint.innerHTML = `<span style="color:var(--muted)">4분할 합계 ${esc(fmtWon(sum))} / 생활비 ${esc(fmtWon(living))} · </span><b style="color:var(--ok-text)">아직 안 나눈 금액 ${esc(fmtWon(rest))}</b>`;
        else if (rest < 0) hint.innerHTML = `<b style="color:var(--danger-text)">생활비보다 ${esc(fmtWon(-rest))} 초과 — 금액을 조정하거나 생활비 총액을 합계로 맞춰 주세요</b>`;
        else hint.innerHTML = `<b style="color:var(--ok-text)">4분할 합계 = 생활비 ${esc(fmtWon(living))} 딱 맞아요</b>`;
        saveBtn.disabled = rest < 0;
        if (fillBtn) fillBtn.classList.toggle('hidden', !(rest > 0));
        if (matchBtn) matchBtn.classList.toggle('hidden', !(rest < 0));
      };
      sheetEl.addEventListener('input', (e) => { if (e.target && ['be-living', 'be-housing', 'be-food', 'be-misc', 'be-medprep'].includes(e.target.id)) refresh(); });
      sheetEl.addEventListener('click', (e) => {
        if (e.target.closest('[data-be="match-living"]')) {
          const sum = num('be-housing') + num('be-food') + num('be-misc') + num('be-medprep');
          q('be-living').value = sum.toLocaleString('ko-KR');
          refresh();
          return;
        }
        if (e.target.closest('[data-be="fill-misc"]')) {
          const living = num('be-living');
          const rest = Math.max(0, living - num('be-housing') - num('be-food') - num('be-medprep'));
          q('be-misc').value = rest.toLocaleString('ko-KR');
          refresh();
          return;
        }
        if (e.target.closest('[data-cancel]')) { closeSheet(true); return; }
        if (e.target.closest('[data-save]')) {
          const living = num('be-living');
          const housing = num('be-housing'), food = num('be-food'), misc = num('be-misc'), medprep = num('be-medprep');
          if (housing + food + misc + medprep > living) { toast('4분할 합계가 생활비보다 커요'); return; }
          const st = store();
          const before = computeAllocation(st.state, currentMonthKST());
          st.state.settings.living_budget = living;
          st.state.settings.housing_budget = housing;
          st.state.settings.living_breakdown = { housing, food, misc, medical_prep: medprep };
          st.state.settings.buffer_target = num('be-buffer');
          st.state.profile.transition_reserve_monthly = num('be-hreserve') || null;
          st.save('budget-edit');
          const after = computeAllocation(st.state, currentMonthKST());
          closeSheet(true);
          if (after.income.hasInput) toast(`저장했어요 · 남는 돈 ${fmtSignedMan(before.remainder)} → ${fmtSignedMan(after.remainder)}`);
          else toast('저장했어요');
          return;
        }
      });
      refresh();
    },
  });
}

export const actions = {
  'assets-seg': (ds) => { store().state.settings.assets_segment = ds.seg; store().save('seg'); },
  'go-assets-seg': (ds) => { store().state.settings.assets_segment = ds.seg; store().save('seg'); },
  'open-budget-edit': () => { openBudgetEditSheet(store().state); },
  'income-focus': () => {
    const el = document.getElementById('income-card');
    if (el) el.scrollIntoView({ block: 'start' });
    const inp = document.getElementById('inc-me');
    if (inp) setTimeout(() => { try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); } }, 120);
  },
  'save-income': (ds, el, e) => {
    const st = store();
    const month = currentMonthKST();
    const root = document.getElementById('view') || document;
    const collect = (member) => {
      const items = [];
      const pay = numOrNull((root.querySelector(`#inc-${member}`) || {}).value);
      const ben = numOrNull((root.querySelector(`#inc-${member}-benefit`) || {}).value);
      if (pay != null) items.push({ id: `${member}-pay`, kind: 'pay', label: '본 급여', amount: pay });
      if (ben != null) items.push({ id: `${member}-benefit`, kind: 'benefit', label: '복리후생비/수당', amount: ben });
      root.querySelectorAll(`[data-inc-extras="${member}"] [data-extra-row]`).forEach((row, i) => {
        const amt = numOrNull((row.querySelector('[data-extra-amount]') || {}).value);
        const lbl = textOrNull((row.querySelector('[data-extra-label]') || {}).value) || '추가 수입';
        if (amt != null) items.push({ id: `${member}-extra-${i + 1}`, kind: 'extra', label: lbl, amount: amt });
      });
      return items;
    };
    const meItems = collect('me');
    const wifeItems = collect('wife');
    const prevInc = st.state.incomes[month] || {};
    st.state.incomes[month] = { ...prevInc, me_items: meItems, wife_items: wifeItems, me: incomeItemsTotal(meItems), wife: incomeItemsTotal(wifeItems) };
    st.save('income');
    const tot = (incomeItemsTotal(meItems) || 0) + (incomeItemsTotal(wifeItems) || 0);
    toast(`이번 달 합산 수입 ${fmtWon(tot)} 저장`);
  },
  'income-extra-add': (ds) => {
    const member = ds.member === 'wife' ? 'wife' : 'me';
    const box = document.querySelector(`[data-inc-extras="${member}"]`);
    if (!box) return;
    const div = document.createElement('div');
    div.className = 'inc-extra-row'; div.setAttribute('data-extra-row', '');
    div.innerHTML = `<input class="input" data-extra-label placeholder="항목명(예: 성과급)" aria-label="추가 수입 항목명"><div class="input-wrap"><input class="input" data-extra-amount inputmode="numeric" data-money placeholder="금액" aria-label="추가 수입 금액"><span class="suffix">원</span></div><button type="button" class="btn danger icon" data-act="income-extra-del" aria-label="추가 수입 삭제">✕</button>`;
    box.appendChild(div);
    const inp = div.querySelector('[data-extra-amount]'); if (inp) inp.focus();
  },
  'income-extra-del': (ds, el) => {
    const row = el.closest('[data-extra-row]');
    const box = el.closest('[data-inc-box]');
    if (row) row.remove();
    // 행을 지우면 박스 상단 합계 미리보기도 즉시 재계산 (input 위임 핸들러가 처리)
    if (box) box.dispatchEvent(new Event('input', { bubbles: true }));
  },
  'toggle-fixed-list': () => { fixedOpen = !fixedOpen; rerender(); },
  'apply-plan': (ds, el, e, ctx) => openApplyConfirm(store().state, ctx),
  'plan-history': () => openPlanHistory(store().state),
  'stock-add': () => openStockSheet(null),
  'stock-edit': (ds) => openStockSheet(ds.id),
  'stock-scan': (ds, el, e, ctx) => import('./scan.js').then(m => m.openScanModal('stock', ctx)),
  'stock-del': (ds) => {
    confirmSheet({ title: '주식 기록 삭제', lines: ['이 기록을 삭제할까요? (가계부·예산에는 영향 없음)'], confirmText: '삭제', tone: 'danger', onConfirm: () => { const st = store(); st.state.stock_snapshots = (st.state.stock_snapshots || []).filter(x => x.id !== ds.id); st.save('stock-del'); toast('기록을 삭제했어요'); } });
  },
  'stock-toggle-mask': () => { const st = store(); st.state.settings.stock_mask_accounts = !st.state.settings.stock_mask_accounts; st.save('stock-mask'); },
  'stock-copy-questions': async () => { const txt = buildStockQuestionText(store().state, currentMonthKST()); await copyText(txt, 'AI 투자 검토용 질문을 복사했어요 (계좌번호 제외)'); },
  'stock-copy-summary': async () => { const txt = buildStockSummaryText(store().state, currentMonthKST()); await copyText(txt, '투자 요약을 복사했어요'); },
  'subs-filter': (ds) => { subsFilter = ds.filter; rerender(); },
  'add-item': (ds, el, e, ctx) => openRecurringSheet(store().state, ctx, null, null),
  'edit-item': (ds, el, e, ctx) => openRecurringSheet(store().state, ctx, ds.id, null),
  'timeline-filter': (ds) => { timelineFilter = ds.filter; rerender(); },
  'timeline-canceled': () => { timelineCanceledOpen = !timelineCanceledOpen; rerender(); },
  'open-benefits': (ds, el, e, ctx) => openBenefitsSheet(store().state, ctx),
  'open-macro': (ds, el, e, ctx) => { import('./views-extra.js').then(m => m.openMacroSheet(ctx)); },
};

// ── 📈 주식·투자 기록 — 접힘 카드 · 계좌·보유종목 · 누적 기록 · SVG 변화 · AI 투자 검토용 질문 복사 ──
// v1.2.1: 비공개 앱 화면에서는 계좌번호를 기본으로 전체 표시(눈 아이콘으로 가리기 토글 가능). 복사 요약·질문에는 계좌번호를 넣지 않는다.
const STOCK_TYPE_OPTS = ['', 'ISA', 'CMA', '일반', 'IRP·연금저축'];
function stockSnaps(state) { return (state.stock_snapshots || []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || '')); }
function maskAccount(s) { return String(s || '').replace(/\b\d[\d-]{6,}\b/g, '****'); }
// 123-45-678901 → 123-**-***901 (앞 3자리·뒤 3자리만 보이게)
export function maskAcctNo(s) {
  const str = String(s || '');
  const m = str.match(/^(\d{2,3})-(\d{2})-(\d{4,6})$/);
  if (m) return `${m[1]}-**-***${m[3].slice(-3)}`;
  return str.replace(/\d(?=[\d-]*\d)/g, '*');
}
function stockPnlText(pnl, rate) {
  const p = pnl != null && !isNaN(Number(pnl)) ? `${Number(pnl) >= 0 ? '+' : '−'}${fmtWon(Math.abs(Number(pnl)))}` : '';
  const r = rate != null && !isNaN(Number(rate)) ? `(${Number(rate) >= 0 ? '+' : ''}${rate}%)` : '';
  return [p, r].filter(Boolean).join(' ');
}
function stockPnlColor(pnl) { return Number(pnl) >= 0 ? 'var(--ok-text)' : 'var(--danger-text)'; }

export function renderStockCard(state) {
  const snaps = stockSnaps(state);
  const latest = snaps.length ? snaps[snaps.length - 1] : null;
  const sumLine = latest ? `총 평가 ${fmtWon(latest.total_value)} · 수익률 ${latest.return_pct != null ? (latest.return_pct >= 0 ? '+' : '') + latest.return_pct + '%' : '—'} · 최근 ${latest.date}` : '기록 없음 · 잔고 캡처 또는 직접 입력으로 시작';
  const histRows = snaps.slice().reverse().map(s => `<div class="row between" style="padding:5px 0;font-size:12.5px;border-bottom:1px solid var(--line);gap:6px">
      <span class="grow"><b>${esc(s.date)}</b>${s.account_type ? ` · ${esc(s.account_type)}` : ''} <span class="tiny muted">예수금 ${s.cash != null ? esc(fmtWon(s.cash)) : '—'}</span></span>
      <span class="num bold">${esc(fmtWon(s.total_value))} ${s.return_pct != null ? `<span style="color:${s.return_pct >= 0 ? 'var(--ok-text)' : 'var(--danger-text)'}">${s.return_pct >= 0 ? '+' : ''}${s.return_pct}%</span>` : ''}</span>
      <button type="button" class="btn icon ghost" data-act="stock-edit" data-id="${esc(s.id)}" aria-label="수정">✏️</button>
      <button type="button" class="btn danger icon" data-act="stock-del" data-id="${esc(s.id)}" aria-label="삭제" title="삭제">🗑️</button>
    </div>`).join('');
  let spark = '';
  const vals = snaps.map(s => Number(s.total_value)).filter(v => !isNaN(v));
  if (vals.length >= 2) {
    const W = 320, H = 64, min = Math.min(...vals), max = Math.max(...vals), span = Math.max(1, max - min);
    const pts = vals.map((v, i) => `${Math.round(8 + i * (W - 16) / (vals.length - 1))},${Math.round(H - 8 - ((v - min) / span) * (H - 16))}`).join(' ');
    spark = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="총 평가금액 추이" style="margin:6px 0">
      <polyline fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>
      ${vals.map((v, i) => `<circle cx="${Math.round(8 + i * (W - 16) / (vals.length - 1))}" cy="${Math.round(H - 8 - ((v - min) / span) * (H - 16))}" r="3" fill="var(--accent)"/>`).join('')}
    </svg>`;
  }
  const accts = latest && Array.isArray(latest.accounts) ? latest.accounts : [];
  const holds = latest && Array.isArray(latest.holdings) ? latest.holdings : [];
  const holdsTotal = holds.reduce((a, h) => a + (Number(h.value) || 0), 0);
  const acctMasked = !!(state.settings && state.settings.stock_mask_accounts);
  const acctRows = accts.map(a => `<div class="acct-row">
      <div class="grow"><div class="small bold"><span class="ellipsis">${esc(a.kind || '계좌')}</span>${a.number ? ` <span class="tiny muted acct-no"${acctMasked ? '' : ' data-full="1"'}>${esc(acctMasked ? maskAcctNo(a.number) : a.number)}</span>` : ''}</div>
        <div class="tiny muted">${a.cash != null ? `출금 ${esc(fmtWon(a.cash))}` : ''}${a.pnl != null ? `${a.cash != null ? ' · ' : ''}손익 <span style="color:${stockPnlColor(a.pnl)}">${esc(stockPnlText(a.pnl, a.rate))}</span>` : ''}</div></div>
      <div class="num bold" style="white-space:nowrap">${esc(fmtWon(a.value))}</div>
    </div>`).join('');
  const holdRows = holds.map(h => `<div class="hold-row" title="평균 ${esc(fmtWon(h.avg))} · 현재 ${esc(fmtWon(h.price))}">
      <div class="grow"><div class="small bold hold-name">${esc(h.name)}</div>
        <div class="tiny muted">${h.qty != null ? `${esc(Number(h.qty).toLocaleString('ko-KR'))}주` : ''}${h.avg != null ? ` · 평균 ${esc(fmtWon(h.avg))}` : ''}</div></div>
      <div class="right"><div class="small num bold" style="white-space:nowrap">${esc(fmtWon(h.value))}</div><div class="tiny num bold" style="white-space:nowrap;color:${stockPnlColor(h.pnl)}">${esc(stockPnlText(h.pnl, h.rate))}</div></div>
    </div>`).join('');
  const brok = latest && latest.brokerage ? ` · ${esc(latest.brokerage)}` : '';
  return `<details class="card tight" id="stock-card">
    <summary class="bold small" style="cursor:pointer;min-height:44px;display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span>📈 투자·주식 현황${brok}</span><span class="badge tone-muted" style="white-space:normal">${esc(sumLine)}</span></summary>
    <div class="mt4">
      ${latest ? `<div class="kv-row"><div class="kv-k">최근 기록<small>${esc(latest.date)}${latest.account_type ? ' · ' + esc(latest.account_type) : ''}</small></div><div class="kv-v">${esc(fmtWon(latest.total_value))}</div></div>
      <div class="kv-row"><div class="kv-k">예수금</div><div class="kv-v">${latest.cash != null ? esc(fmtWon(latest.cash)) : '—'}</div></div>
      <div class="kv-row"><div class="kv-k">매입·평가손익</div><div class="kv-v">${latest.principal != null ? esc(fmtWon(latest.principal)) : '—'} · <span style="color:${stockPnlColor(latest.pnl)}">${latest.pnl != null ? esc((latest.pnl >= 0 ? '+' : '−') + fmtWon(Math.abs(latest.pnl))) : '—'}${latest.return_pct != null ? ` (${latest.return_pct >= 0 ? '+' : ''}${latest.return_pct}%)` : ''}</span></div></div>
      ${acctRows ? `<div class="mt8"><div class="row between acct-head"><span class="tiny muted">계좌 ${accts.length}</span><span class="row" style="gap:2px"><span class="tiny muted" data-acct-state>${acctMasked ? '가림' : '전체 표시'}</span><button type="button" class="btn icon ghost acct-eye" data-act="stock-toggle-mask" data-masked="${acctMasked ? '1' : '0'}" aria-label="${acctMasked ? '계좌번호 보기' : '계좌번호 가리기'}" title="${acctMasked ? '계좌번호 보기' : '계좌번호 가리기'}" aria-pressed="${acctMasked ? 'true' : 'false'}">${iconSvg(acctMasked ? 'eye-off' : 'eye', 16)}</button></span></div>${acctRows}</div>` : ''}
      ${holdRows ? `<details class="basis-details mt8" id="stock-holdings">
        <summary class="basis-summary"><span class="basis-line">보유종목 ${holds.length} · ${esc(fmtWon(holdsTotal))}</span><span class="basis-more">보기</span></summary>
        <div class="mt4">${holdRows}</div>
      </details>` : ''}
      ${latest.holdings_memo ? `<div class="tiny muted mt4" style="white-space:pre-wrap">보유 메모: ${esc(maskAccount(latest.holdings_memo))}</div>` : ''}
      ${spark ? `<div class="tiny muted mt4">총 평가금액 추이 (${snaps.length}회)</div>${spark}` : ''}
      <div class="mt4">${histRows}</div>` : '<div class="empty">아직 투자 기록이 없어요 — [📷 잔고 캡처로 추가] 또는 [직접 입력]</div>'}
      <div class="row wrap mt8" style="gap:6px">
        <button type="button" class="btn primary sq grow" data-act="stock-scan">📷 잔고 캡처로 추가</button>
        <button type="button" class="btn soft sq grow" data-act="stock-add">직접 입력</button>
      </div>
      <div class="row wrap mt4" style="gap:6px">
        <button type="button" class="btn ghost sq grow" data-act="stock-copy-questions" ${latest ? '' : 'disabled'}>AI 질문 복사</button>
        <button type="button" class="btn ghost sq grow" data-act="stock-copy-summary" ${latest ? '' : 'disabled'}>요약 복사</button>
      </div>
      <div class="tiny muted mt4">투자 참고용 · 복사 요약에 계좌번호 제외</div>
    </div>
  </details>`;
}

function stockHoldingsText(s) {
  const holds = Array.isArray(s.holdings) ? s.holdings : [];
  if (holds.length) return holds.map(h => `${h.name} ${fmtWon(h.value)}`).join(' / ');
  return s.holdings_memo ? maskAccount(s.holdings_memo) : '미입력';
}

export function buildStockSummaryText(state, month) {
  const snaps = stockSnaps(state); const s = snaps[snaps.length - 1];
  if (!s) return '[락홈 주식 기록] 기록 없음';
  const accts = Array.isArray(s.accounts) ? s.accounts : [];
  const lines = [`[락홈 투자 기록 요약 · ${s.date}]`];
  if (s.brokerage) lines.push(`· 증권사: ${s.brokerage}`);
  lines.push(`· 계좌 유형: ${s.account_type || '미확인'}`);
  if (accts.length) lines.push(`· 계좌: ${accts.map(a => `${a.kind || '계좌'} ${fmtWon(a.value)}`).join(' / ')}`);
  lines.push(`· 총 평가금액: ${fmtWon(s.total_value)}`, `· 예수금: ${s.cash != null ? fmtWon(s.cash) : '미확인'}`, `· 투자원금/매입금액: ${s.principal != null ? fmtWon(s.principal) : '미확인'}`, `· 평가손익: ${s.pnl != null ? (s.pnl >= 0 ? '+' : '−') + fmtWon(Math.abs(s.pnl)) : '미확인'}${s.return_pct != null ? ` (${s.return_pct >= 0 ? '+' : ''}${s.return_pct}%)` : ''}`);
  lines.push(`· 주요 보유종목${Array.isArray(s.holdings) && s.holdings.length ? `(${s.holdings.length}종목)` : ''}: ${stockHoldingsText(s)}`);
  return lines.join('\n');
}

// AI 투자 검토용 질문 텍스트 (계좌번호·개인정보 제외 — 화면 전체 표시 설정과 무관하게 항상 제외)
export function buildStockQuestionText(state, month) {
  const snaps = stockSnaps(state); const s = snaps[snaps.length - 1];
  const inc = getMonthIncome(state, month);
  const fixed = getFixedSummary(state);
  const available = (inc.me || 0) + (inc.wife || 0) - fixed.total;
  const p = state.profile || {};
  const leaveLabels = (state.leave_periods || []).map(l => `${memberName(state.profile, l.member)} ${({ illness: '질병휴직', infertility: '난임휴직', parental: '육아휴직', unpaid_leave: '무급휴직' })[l.kind] || '휴직'}${l.start_date ? ` ${l.start_date}~` : ' '}${l.end_date ? l.end_date : '기간 미정'}`);
  const lines = [
    '[락홈 AI 투자 검토용 · 투자 방향 검토 요청]',
    `· 기준일: ${s ? s.date : '기록 없음'} / 계좌 유형: ${s && s.account_type ? s.account_type : '미확인'}`,
    s ? `· 총 평가금액: ${fmtWon(s.total_value)} · 예수금: ${s.cash != null ? fmtWon(s.cash) : '미확인'}` : '· 기록 없음',
    s ? `· 투자원금: ${s.principal != null ? fmtWon(s.principal) : '미확인'} · 평가손익: ${s.pnl != null ? (s.pnl >= 0 ? '+' : '−') + fmtWon(Math.abs(s.pnl)) : '미확인'}${s.return_pct != null ? ` (${s.return_pct >= 0 ? '+' : ''}${s.return_pct}%)` : ''}` : '',
    s ? `· 주요 보유종목: ${stockHoldingsText(s)}` : '· 주요 보유종목: 미입력',
    `· 이번 달 쓸 수 있는 돈(합산 수입 − 고정 자동이체 ${fmtWon(fixed.total)}): ${fmtWon(available)}`,
    `· 이번 달 생활비 예산: ${fmtWon(getLivingBudget(state, month))} · 비상금 목표: ${fmtWon(Number(state.settings.buffer_target) || 0)}`,
    `· 가족·집·근무 상태: ${STAGE_LABEL[p.child_stage] || '미입력'} / ${WORK_LABEL[p.work_status_me] || '미입력'}·${WORK_LABEL[p.work_status_wife] || '미입력'} / ${HOUSING_LABEL[p.housing_type] || '미입력'}`,
    leaveLabels.length ? `· 휴직 기간: ${leaveLabels.join(' / ')}` : '',
    '',
    '다음 방향으로 의견을 주세요:',
    '1) 지금 가진 자산의 위험·쏠림 점검 (보유종목 메모 기준)',
    '2) 이번 달 쓸 수 있는 돈과 비상금 목표를 고려한 추가 매수 vs 현금 비중',
    '3) 비중 조정이 필요하다면 우선순위',
    '4) 휴직·난임 치료 기간의 현금 흐름을 고려한 주의사항과 지금 하지 말아야 할 행동',
    '[참고: 계좌번호 등 개인 식별 정보는 제외했어요. 투자 판단은 직접 결정하세요.]',
  ];
  return lines.filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n');
}

async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); return true; } catch (e) {}
  try {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove();
    toast(ok ? okMsg : '복사에 실패했어요 — 직접 길게 눌러 복사해 주세요'); return ok;
  } catch (e) { toast('복사에 실패했어요'); return false; }
}

export function openStockSheet(id = null) {
  const existing = id ? (store().state.stock_snapshots || []).find(x => x.id === id) : null;
  const d = existing ? JSON.parse(JSON.stringify(existing)) : { date: todayKST(), account_type: '', total_value: null, cash: null, principal: null, pnl: null, return_pct: null, holdings_memo: '', memo: null };
  const html = `<div class="stack">
    <div class="card accent tight small">계좌번호·비밀번호는 적지 마세요. 이 기록은 <b>투자 기록</b>으로만 저장되고 가계부 지출·생활비 예산과 따로 보관해요.</div>
    <div class="form-grid">
      <div class="field"><label for="sk-date">기준일</label>${dateInputHTML('sk-date', d.date || todayKST(), { label: '기준일' })}</div>
      <div class="field"><label for="sk-type">계좌 유형</label><select class="input" id="sk-type">${STOCK_TYPE_OPTS.map(v => `<option value="${v}"${(d.account_type || '') === v ? ' selected' : ''}>${v || '미확인'}</option>`).join('')}</select></div>
      <div class="field"><label for="sk-total">총 평가금액</label><input class="input" id="sk-total" inputmode="numeric" data-money value="${d.total_value != null ? Number(d.total_value).toLocaleString('ko-KR') : ''}" placeholder="예: 12,000,000"></div>
      <div class="field"><label for="sk-cash">예수금</label><input class="input" id="sk-cash" inputmode="numeric" data-money value="${d.cash != null ? Number(d.cash).toLocaleString('ko-KR') : ''}"></div>
      <div class="field"><label for="sk-principal">투자원금/매입금액</label><input class="input" id="sk-principal" inputmode="numeric" data-money value="${d.principal != null ? Number(d.principal).toLocaleString('ko-KR') : ''}"></div>
      <div class="field"><label for="sk-pnl">평가손익</label><input class="input" id="sk-pnl" inputmode="numeric" data-money value="${d.pnl != null ? Number(d.pnl).toLocaleString('ko-KR') : ''}" placeholder="손실은 -"></div>
      <div class="field"><label for="sk-pct">수익률(%)</label><input class="input" id="sk-pct" inputmode="decimal" value="${d.return_pct != null ? d.return_pct : ''}" placeholder="예: 8.4 / -3.1"></div>
      <div class="field full"><label for="sk-hold">주요 보유종목 메모</label><textarea class="input" id="sk-hold" rows="3" placeholder="예: 국내 ETF 60% / 해외 ETF 20% / 개별주 20%">${esc(d.holdings_memo || '')}</textarea></div>
    </div>
    <div class="tiny muted">수익률을 비워두면 총 평가금액·투자원금으로 자동 계산해요.</div>
  </div>`;
  openSheet({
    title: existing ? '주식 기록 수정' : '주식 기록 직접 입력', html, wide: true, foot: '<button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      const q = (s) => sheet.querySelector(s);
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const total = numOrNull(q('#sk-total').value);
        if (!total || total <= 0) { toast('총 평가금액을 입력해 주세요'); return; }
        const principal = numOrNull(q('#sk-principal').value);
        let pnl = numOrNull(q('#sk-pnl').value); let pct = numOrNull(q('#sk-pct').value);
        if (pct == null && principal && principal > 0) { pnl = pnl != null ? pnl : total - principal; pct = Math.round(((total - principal) / principal) * 1000) / 10; }
        if (pnl == null && principal && principal > 0) pnl = total - principal;
        const st = store();
        const payload = { date: q('#sk-date').value || todayKST(), account_type: textOrNull(q('#sk-type').value), total_value: Math.round(total), cash: numOrNull(q('#sk-cash').value), principal, pnl, return_pct: pct, holdings_memo: textOrNull(q('#sk-hold').value), memo: d.memo || null, needs_check: [] };
        st.state.stock_snapshots = st.state.stock_snapshots || [];
        if (existing) { const i = st.state.stock_snapshots.findIndex(x => x.id === existing.id); if (i >= 0) st.state.stock_snapshots[i] = { ...st.state.stock_snapshots[i], ...payload }; }
        else st.state.stock_snapshots.push({ id: uid('stk'), ...payload, created_at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16) });
        st.state.stock_snapshots.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        st.save('stock-save'); closeSheet(true); toast('주식 기록을 저장했어요 (가계부와 따로)');
      });
    },
  });
}
