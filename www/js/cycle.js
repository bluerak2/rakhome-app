// 생리·주기 적응형 계산 엔진 (순수 함수) — 외부 의존 없음 · 단위 테스트 가능
// 의학 기준: 정자 생존 약 5일 + 난자 생존 약 24시간 → 가임기 = 배란일 −5일 ~ +1일, 황체기 기본 14일(11~17 조정)
import { diffDays, addDays, todayKST } from './util.js';

export const CYCLE_DISCLAIMER = '참고용 추정치이며 피임·임신 진단 및 의학적 판단을 대신하지 않습니다.';
export const CYCLE_DEFAULTS = { cycle: 28, period: 5, luteal: 14, lutealMin: 11, lutealMax: 17, minCycle: 21, maxCycle: 45 };

export function pillStatus(pills, today) {
  const t = today || todayKST();
  const activeList = (pills || []).filter(p => p && p.start && p.start <= t && (!p.end || p.end >= t)).sort((a, b) => b.start.localeCompare(a.start));
  if (!activeList.length) return { active: false, hideFertility: false };
  const p = activeList[0];
  const pattern = p.pattern || '21+7';
  const dayIdx = Math.max(0, diffDays(p.start, t));
  let activeDays = 21, offDays = 7;
  if (pattern === '24+4') { activeDays = 24; offDays = 4; }
  if (pattern === 'continuous') {
    return { active: true, start: p.start, end: p.end || null, pattern, phase: '복용일', dayInPack: dayIdx + 1, packDays: null, offDays: 0, nextPackDate: null, hideFertility: true };
  }
  const cycleLen = activeDays + offDays;
  const pos = dayIdx % cycleLen;
  const phase = pos < activeDays ? '복용일' : '휴약기';
  const dayInPack = pos < activeDays ? pos + 1 : pos - activeDays + 1;
  const nextPackDate = addDays(p.start, (Math.floor(dayIdx / cycleLen) + 1) * cycleLen);
  return { active: true, start: p.start, end: p.end || null, pattern, phase, dayInPack, packDays: activeDays, offDays, nextPackDate, hideFertility: true };
}

export function computeCycleAnalysis({ periods = [], pills = [], ovulations = [], luteal = CYCLE_DEFAULTS.luteal, today } = {}) {
  const t = today || todayKST();
  const raw = (periods || []).filter(p => p && p.start).slice().sort((a, b) => a.start.localeCompare(b.start));
  const starts = [];
  for (const p of raw) if (!starts.length || starts[starts.length - 1].start !== p.start) starts.push(p);

  // 실측 주기 (이상치 자동 제외: 21일 미만 또는 45일 초과 — 목록에는 표시 유지)
  const cycles = [];
  for (let i = 1; i < starts.length; i++) {
    const length = diffDays(starts[i - 1].start, starts[i].start);
    const excluded = length < CYCLE_DEFAULTS.minCycle || length > CYCLE_DEFAULTS.maxCycle;
    cycles.push({ from: starts[i - 1].start, to: starts[i].start, length, excluded, reason: excluded ? (length < CYCLE_DEFAULTS.minCycle ? `${CYCLE_DEFAULTS.minCycle}일 미만` : `${CYCLE_DEFAULTS.maxCycle}일 초과`) : null });
  }
  const valid = cycles.filter(c => !c.excluded);

  // 최근 가중 평균 — 최신 주기의 가중치가 더 큼 (index+1)
  let avgCycle = CYCLE_DEFAULTS.cycle;
  if (valid.length >= 1) {
    let ws = 0, sum = 0;
    valid.forEach((c, i) => { const w = i + 1; ws += w; sum += c.length * w; });
    avgCycle = Math.round((sum / ws) * 10) / 10;
  }

  // 평균 생리기간 (시작·종료가 모두 기록된 기간만, 1~10일만 유효)
  const durs = starts.map((p, i) => ({ start: p.start, len: p.end ? diffDays(p.start, p.end) + 1 : null, w: i + 1 }))
    .filter(d => d.len != null && d.len >= 1 && d.len <= 10);
  let avgPeriod = CYCLE_DEFAULTS.period;
  if (durs.length) {
    let ws = 0, sum = 0;
    durs.forEach(d => { ws += d.w; sum += d.len * d.w; });
    avgPeriod = Math.round((sum / ws) * 10) / 10;
  }

  // 변동 폭
  let sd = 0, range = 0;
  if (valid.length) {
    const mean = valid.reduce((a, c) => a + c.length, 0) / valid.length;
    sd = Math.sqrt(valid.reduce((a, c) => a + (c.length - mean) ** 2, 0) / valid.length);
    range = Math.max(...valid.map(c => c.length)) - Math.min(...valid.map(c => c.length));
  }
  const outliers = cycles.filter(c => c.excluded);
  const longCycles = valid.filter(c => c.length > 35).length;
  const irregular = outliers.length >= 2 || range >= 7 || sd >= 3.5 || longCycles >= 2;

  // 황체기 보정 — 확인 배란일이 다음 생리 시작일보다 앞선 실측 샘플이 있으면 평균 사용
  let adjustedLuteal = Math.min(CYCLE_DEFAULTS.lutealMax, Math.max(CYCLE_DEFAULTS.lutealMin, Number(luteal) || CYCLE_DEFAULTS.luteal));
  const ovs = (ovulations || []).filter(o => o && o.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  const sampleLuteals = [];
  for (const o of ovs) {
    const nextP = starts.find(p => p.start > o.date);
    if (nextP) { const d = diffDays(o.date, nextP.start); if (d >= CYCLE_DEFAULTS.lutealMin && d <= CYCLE_DEFAULTS.lutealMax) sampleLuteals.push(d); }
  }
  if (sampleLuteals.length) {
    adjustedLuteal = Math.round(sampleLuteals.reduce((a, b) => a + b, 0) / sampleLuteals.length);
  }

  const lastStart = starts.length ? starts[starts.length - 1].start : null;
  let nextStart = lastStart ? addDays(lastStart, Math.round(avgCycle)) : null;
  let nextEnd = nextStart ? addDays(nextStart, Math.max(1, Math.round(avgPeriod)) - 1) : null;

  // 현재 주기의 확인 배란일 (LH 양성/초음파) → 추정 배란일보다 최우선
  let confirmedCurrent = null;
  if (lastStart) {
    const cands = ovs.filter(o => o.date >= lastStart && (!nextStart || o.date <= nextStart) && o.date <= addDays(t, 2));
    if (cands.length) confirmedCurrent = cands[cands.length - 1];
  }
  let ovulationDate = null, ovulationSource = null;
  if (confirmedCurrent && lastStart) {
    ovulationDate = confirmedCurrent.date;
    ovulationSource = 'confirmed';
    // 확인 배란일 기준으로 다음 시작일·황체기 보정
    nextStart = addDays(confirmedCurrent.date, adjustedLuteal);
    nextEnd = addDays(nextStart, Math.max(1, Math.round(avgPeriod)) - 1);
  } else if (nextStart) {
    ovulationDate = addDays(nextStart, -adjustedLuteal);
    ovulationSource = 'estimated';
  }

  const pill = pillStatus(pills, t);
  const hideFertility = !!pill.active;
  let fertileStart = null, fertileEnd = null;
  if (!hideFertility && ovulationDate) {
    fertileStart = addDays(ovulationDate, -5);
    fertileEnd = addDays(ovulationDate, 1);
  }

  const dayOfCycle = lastStart ? diffDays(lastStart, t) + 1 : null;
  let overdueDays = null;
  if (nextStart && t > nextStart) overdueDays = diffDays(nextStart, t);

  return {
    today: t,
    recordCount: starts.length,
    periods: starts,
    cycles,
    validCycleCount: valid.length,
    avgCycle, avgPeriod, adjustedLuteal, variability: { sd: Math.round(sd * 10) / 10, range, irregular, outlierCount: outliers.length },
    irregular,
    lastStart, nextStart, nextEnd, overdueDays,
    ovulationDate, ovulationSource, fertileStart, fertileEnd,
    dayOfCycle,
    pill,
    hideFertility,
    lutealNote: sampleLuteals.length ? `확인 배란일 기준 황체기 ${adjustedLuteal}일로 보정됨` : null,
    disclaimer: CYCLE_DISCLAIMER,
  };
}

// 캘린더 레이어용 날짜 맵: date → [{type:'period'|'predicted'|'fertile'|'ovulation'|'pill_day'|'pill_off'|'intimacy', label}]
export function cycleCalendarMap(analysis, intercourse = []) {
  const map = {};
  const add = (date, type, label, extra) => { if (!date) return; (map[date] = map[date] || []).push({ type, label, ...(extra || {}) }); };
  for (const it of (intercourse || [])) { if (!it || !it.date) continue; add(it.date, 'intimacy', '관계일', { protection: it.protection || null, memo: it.memo || null, id: it.id || null }); }
  for (const p of analysis.periods || []) {
    if (p.end) {
      const len = diffDays(p.start, p.end);
      for (let i = 0; i <= len && i < 15; i++) add(addDays(p.start, i), 'period', '생리');
    } else add(p.start, 'period', '생리 시작');
    if (p.confirmed_ovulation) add(p.confirmed_ovulation, 'ovulation_confirmed', '배란 확인');
  }
  if (analysis.nextStart && analysis.overdueDays == null) {
    const len = Math.max(1, Math.round(analysis.avgPeriod));
    for (let i = 0; i < len; i++) add(addDays(analysis.nextStart, i), 'predicted', '생리 예정');
  } else if (analysis.nextStart) add(analysis.nextStart, 'predicted', '생리 예정(지연)');
  if (analysis.fertileStart && analysis.fertileEnd) {
    for (let d = analysis.fertileStart; d <= analysis.fertileEnd; d = addDays(d, 1)) add(d, 'fertile', '가임기');
  }
  if (analysis.ovulationDate) add(analysis.ovulationDate, 'ovulation', analysis.ovulationSource === 'confirmed' ? '배란 확인' : '배란 예정');
  if (analysis.pill && analysis.pill.active) {
    const p = analysis.pill;
    // 이번 달과 다음 달의 복용일/휴약일 표시
    const start = addDays(analysis.today, -31), end = addDays(analysis.today, 45);
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (d < p.start) continue;
      if (p.end && d > p.end) continue;
      if (p.pattern === 'continuous') { add(d, 'pill_day', '피임약 복용'); continue; }
      const activeDays = p.pattern === '24+4' ? 24 : 21;
      const cycleLen = 28;
      const idx = diffDays(p.start, d) % cycleLen;
      add(d, idx < activeDays ? 'pill_day' : 'pill_off', idx < activeDays ? '피임약 복용' : '휴약기');
    }
  }
  return map;
}

// 다음 생리 예정일까지 D-day 등 요약
export function cycleSummary(analysis) {
  const t = analysis.today;
  const out = { nextStart: analysis.nextStart, dday: null, phase: null };
  if (analysis.nextStart) out.dday = diffDays(t, analysis.nextStart);
  if (analysis.pill && analysis.pill.active) out.phase = analysis.pill.phase;
  return out;
}
