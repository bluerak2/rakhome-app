// 건강검진 기록·권장 주기(대한민국 국가건강검진 일반 기준 참고) · 결과지 분석(일반 참고범위)
// 개인 정보 없음 — 일반 기준/참고범위만. 정확한 대상·주기는 The건강보험/국민건강보험공단 공식 확인.
import { todayKST, parseDate, ageFromBirth, diffDays, addDays, monthOf, memberName } from './util.js';

export const HEALTH_DISCLAIMER = '의료 참고용 요약이며 정확한 진단·치료는 의료진과 상담하세요.';
export const HEALTH_OFFICIAL_URL = 'https://www.nhis.or.kr';

export const CHECKUP_TYPES = [
  { key: 'general', label: '일반건강검진' },
  { key: 'cancer', label: '국가암검진' },
  { key: 'dental', label: '치과 스케일링(연 1회, 12/31 소멸)' },
  { key: 'extra', label: '종합·추가검진' },
];

export const HEALTH_TAGS = ['혈당', '지질', '간', '혈압', '갑상선', '빈혈', '신장', '난임·부인과'];
export const TAG_MEMO = {
  '혈당': '혈당 주의 — 6~12개월 추적 검사와 식사·운동 관리(의사 상의 기준)',
  '지질': '지질 주의 — 6~12개월 추적 검사와 포화지방·가공육 줄이기',
  '간': '간수치 주의 — 6~12개월 추적 검사, 음주·과로 줄이기, 간염 검사 확인',
  '혈압': '혈압 주의 — 가정혈압 기록 후 3~6개월 추적 또는 진료 상담',
  '갑상선': '갑상선 주의 — 6~12개월 추적 TSH·초음파 등 의사 상의',
  '빈혈': '빈혈 주의 — 철분·단백질 섭취 확인, 원인 검사 상담',
  '신장': '신장 주의 — 수분·염분 조절, 6~12개월 eGFR·소변 검사 추적',
  '난임·부인과': '난임·부인과 — 시술·약물 주기에 맞춘 검사 일정은 담당 의료진과 상의',
};

// 일반검진: 출생연도 홀/짝 + 사무직 2년 / 비사무직 1년
export function generalCheckupDue({ birthDate, workType, lastDate }, today) {
  const t = today || todayKST();
  const year = +t.slice(0, 4);
  if (!birthDate) return { dueYear: null, note: '출생연도 미입력 — 대상 연도 확인 필요', due: false };
  const birthYear = +birthDate.slice(0, 4);
  const period = workType === 'field' ? 1 : 2; // 비사무직 1년, 사무직(또는 미입력) 2년
  let dueYear;
  if (period === 1) dueYear = year;
  else dueYear = (birthYear % 2) === (year % 2) ? year : year + 1;
  // 올해 대상인데 이미 받았으면 다음 주기
  if (lastDate && monthOf(lastDate).slice(0, 4) === String(dueYear) && diffDays(lastDate, t) >= 0) dueYear += period;
  const deadline = `${dueYear}-12-31`;
  const dday = diffDays(t, deadline);
  return {
    dueYear, deadline, dday, period,
    due: dday <= 365,
    label: dday <= 365 ? `${dueYear}년 대상${workType === 'field' ? ' (비사무직·매년)' : ' (사무직·2년 주기)'}` : `${dueYear}년 대상 예정`,
    note: `${birthYear % 2 === 0 ? '짝수' : '홀수'} 출생 → ${dueYear}년 대상 · ${period === 1 ? '비사무직 매년' : '사무직 2년 주기'}`,
  };
}

// 국가암검진 일반 기준 (나이·성별 자동 필터)
export function cancerScreenings({ birthDate, sex }, today) {
  const t = today || todayKST();
  const out = [];
  const age = birthDate ? ageFromBirth(birthDate, t) : null;
  if (age == null) return { items: [], ageUnknown: true };
  const G = sex === 'female' ? 'female' : sex === 'male' ? 'male' : null;
  if (G === 'female' && age >= 20) out.push({ name: '자궁경부암', cycle: '2년마다', ageRule: '여성 만 20세 이상', dueNote: `만 ${age}세 · 대상` });
  if (G === 'female' && age >= 40) out.push({ name: '유방암', cycle: '2년마다', ageRule: '여성 만 40세 이상', dueNote: `만 ${age}세 · 대상` });
  if (age >= 40) out.push({ name: '위암(위내시경)', cycle: '2년마다', ageRule: '만 40세 이상 남녀', dueNote: `만 ${age}세 · 대상` });
  if (age >= 50) out.push({ name: '대장암(분변잠혈)', cycle: '1년마다', ageRule: '만 50세 이상 남녀', dueNote: `만 ${age}세 · 대상` });
  if (G === 'female' && age >= 20) out.push({ name: '골다공증(여성)', cycle: '만 54·60·66세', ageRule: '여성 만 54세·60세·66세', dueNote: age >= 54 ? `만 ${age}세 · 해당 연령 확인` : '만 54세부터' });
  return { items: out, ageUnknown: false, age };
}

export function recommendCheckups(state, today) {
  const t = today || todayKST();
  const p = state.profile;
  const cp = state.checkup_profiles || {};
  const out = {};
  for (const member of ['me', 'wife']) {
    const info = cp[member] || {};
    const birth = info.birth_date || (member === 'me' ? p.me_birth_date : p.wife_birth_date);
    const sex = info.sex || (member === 'wife' ? 'female' : member === 'me' ? 'male' : null);
    const workType = info.work_type || null;
    const tags = info.health_tags || [];
    const lastGeneral = info.last_general_date || null;
    const lastDental = info.last_dental_date || null;
    const records = (state.checkups || []).filter(c => c.member === member).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    let lastCheckup = info.last_checkup_date || (records[0] && records[0].date) || null;
    if (records[0] && (!lastGeneral || records[0].date > lastGeneral)) lastCheckup = records[0].date; else lastCheckup = lastCheckup || lastGeneral;
    const general = generalCheckupDue({ birthDate: birth, workType, lastDate: lastGeneral || (records[0] && records[0].date) }, t);
    const cancer = cancerScreenings({ birthDate: birth, sex }, t);
    // 치과 스케일링: 연 1회, 매년 12/31 소멸
    const year = +t.slice(0, 4);
    const dentalDeadline = lastDental && lastDental.slice(0, 4) === String(year) ? `${year + 1}-12-31` : `${year}-12-31`;
    const dentalDoneThisYear = !!(lastDental && lastDental.slice(0, 4) === String(year));
    const dental = { deadline: dentalDeadline, dday: diffDays(t, dentalDeadline), doneThisYear: dentalDoneThisYear, last: lastDental };
    const tagNotes = tags.map(tg => TAG_MEMO[tg] || `${tg} 주의 — 6~12개월 추적 검사(의사 상의 기준)`);
    out[member] = {
      member, label: memberName(state.profile, member),
      birth_date: birth, sex, work_type: workType, health_tags: tags,
      last_checkup: lastCheckup, last_general: lastGeneral, last_dental: lastDental,
      general, cancer, dental, tagNotes, records,
      age: birth ? ageFromBirth(birth, t) : null,
    };
  }
  return out;
}

// ── 결과지 지표 분석 (일반 참고범위) ───────────────────────────────
// status: 'normal' | 'border' | 'check'
export function evaluateMetric(key, value, { sex } = {}) {
  if (value == null || value === '' || isNaN(Number(value))) return null;
  const v = Number(value);
  const male = sex !== 'female';
  switch (key) {
    case 'bmi': return v < 18.5 ? { status: 'border', text: '저체중 경계' } : v < 23 ? { status: 'normal', text: '정상 (18.5~22.9)' } : v < 25 ? { status: 'border', text: '과체중 경계 (23~24.9)' } : { status: 'check', text: '비만 (25 이상)' };
    case 'waist': { const lim = sex === 'female' ? 85 : 90; return v < lim ? { status: 'normal', text: `정상 (${lim}cm 미만)` } : { status: 'border', text: `복부비만 경계 (${lim}cm 이상)` }; }
    case 'sbp': return v < 120 ? { status: 'normal', text: '정상 (<120)' } : v < 140 ? { status: 'border', text: '주의 (120~139)' } : { status: 'check', text: '높음 (140 이상)' };
    case 'dbp': return v < 80 ? { status: 'normal', text: '정상 (<80)' } : v < 90 ? { status: 'border', text: '주의 (80~89)' } : { status: 'check', text: '높음 (90 이상)' };
    case 'fbs': return v < 100 ? { status: 'normal', text: '정상 (<100)' } : v < 126 ? { status: 'border', text: '공복혈당장애 경계 (100~125)' } : { status: 'check', text: '높음 (126 이상)' };
    case 'tc': return v < 200 ? { status: 'normal', text: '정상 (<200)' } : v < 240 ? { status: 'border', text: '경계 (200~239)' } : { status: 'check', text: '높음 (240 이상)' };
    case 'hdl': return v >= 60 ? { status: 'normal', text: '좋음 (60 이상)' } : v >= 40 ? { status: 'border', text: '경계 (40~59)' } : { status: 'check', text: '낮음 (40 미만)' };
    case 'ldl': return v < 130 ? { status: 'normal', text: '정상 (<130)' } : v < 160 ? { status: 'border', text: '경계 (130~159)' } : { status: 'check', text: '높음 (160 이상)' };
    case 'tg': return v < 150 ? { status: 'normal', text: '정상 (<150)' } : v < 200 ? { status: 'border', text: '경계 (150~199)' } : { status: 'check', text: '높음 (200 이상)' };
    case 'ast': return v <= 40 ? { status: 'normal', text: '정상 (≤40)' } : v <= 80 ? { status: 'border', text: '경계 (41~80)' } : { status: 'check', text: '높음 (>80)' };
    case 'alt': return v <= 40 ? { status: 'normal', text: '정상 (≤40)' } : v <= 80 ? { status: 'border', text: '경계 (41~80)' } : { status: 'check', text: '높음 (>80)' };
    case 'ggt': { const lim = male ? 63 : 35; return v <= lim ? { status: 'normal', text: `정상 (≤${lim})` } : v <= lim * 1.5 ? { status: 'border', text: `경계 (≤${Math.round(lim * 1.5)})` } : { status: 'check', text: '높음' }; }
    case 'creatinine': { const hi = male ? 1.2 : 1.1; const lo = male ? 0.7 : 0.5; return v >= lo && v <= hi ? { status: 'normal', text: `정상 (${lo}~${hi})` } : { status: 'border', text: '범위 밖 — 확인' }; }
    case 'egfr': return v >= 60 ? { status: 'normal', text: '정상 (≥60)' } : v >= 45 ? { status: 'border', text: '경계 (45~59)' } : { status: 'check', text: '낮음 (<45)' };
    case 'hemoglobin': { const lo = male ? 13 : 12, hi = male ? 17 : 16; return v >= lo && v <= hi ? { status: 'normal', text: `정상 (${lo}~${hi})` } : { status: 'check', text: '범위 밖 — 빈혈 확인' }; }
    default: return null;
  }
}

export const METRIC_META = [
  ['bmi', 'BMI', ''], ['waist', '허리둘레', 'cm'],
  ['sbp', '수축기 혈압', 'mmHg'], ['dbp', '이완기 혈압', 'mmHg'],
  ['fbs', '공복혈당', 'mg/dL'],
  ['tc', '총콜레스테롤', 'mg/dL'], ['hdl', 'HDL', 'mg/dL'], ['ldl', 'LDL', 'mg/dL'], ['tg', '중성지방', 'mg/dL'],
  ['ast', 'AST', 'U/L'], ['alt', 'ALT', 'U/L'], ['ggt', 'γ-GTP', 'U/L'],
  ['creatinine', '크레아티닌', 'mg/dL'], ['egfr', 'eGFR', 'mL/min'], ['hemoglobin', '혈색소', 'g/dL'],
];

export const METRIC_TIP = {
  bmi: '체중·허리둘레를 함께 기록하고 주 150분 이상 유산소·근력 운동을 병행해 보세요.',
  waist: '허리둘레를 줄이는 식이·운동(복부비만 관리)이 혈당·혈압에도 도움이 돼요.',
  sbp: '짠 음식·음주를 줄이고 가정혈압을 기록해 진료 시 보여 주세요.',
  dbp: '긴장·수면 부족·염분을 점검하고 2주간 가정혈압을 기록해 진료 상담을 고려하세요.',
  fbs: '규칙적인 식사와 식후 걷기, 6~12개월 뒤 재검을 고려해 보세요.',
  tc: '포화지방·가공육·튀김을 줄이고 3~6개월 뒤 재검을 고려해 보세요.',
  hdl: '유산소 운동과 금연·금주가 HDL을 올리는 데 도움이 돼요.',
  ldl: '지방 섭취를 조절하고 필요 시 의료진과 약물 상담을 고려하세요.',
  tg: '술·당분·정제 탄수화물을 줄이고 3~6개월 뒤 재검을 고려해 보세요.',
  ast: '음주·과로를 줄이고 6~12개월 뒤 간기능 재검을 고려해 보세요.',
  alt: '음주·약물·과로 요인을 점검하고 6~12개월 뒤 재검을 고려해 보세요.',
  ggt: '음주를 줄이고 3~6개월 뒤 재검을 고려해 보세요.',
  creatinine: '수분을 충분히 마시고 원인 확인을 위해 진료 상담을 고려하세요.',
  egfr: '염분·혈압·혈당을 관리하고 3~6개월 뒤 신장 기능 재검을 고려해 보세요.',
  hemoglobin: '철분·단백질 섭취를 확인하고 원인 검사를 위해 진료 상담을 고려하세요.',
};

export function analyzeCheckup(record, prevRecord, { sex } = {}) {
  const metrics = (record && record.metrics) || {};
  const prevMetrics = (prevRecord && prevRecord.metrics) || {};
  const rows = [];
  for (const [key, label, unit] of METRIC_META) {
    const v = metrics[key];
    if (v == null) continue;
    const ev = evaluateMetric(key, v, { sex });
    const pv = prevMetrics[key];
    const delta = pv != null ? Math.round((Number(v) - Number(pv)) * 100) / 100 : null;
    rows.push({ key, label, unit, value: Number(v), status: ev ? ev.status : 'normal', statusText: ev ? ev.text : '', prev: pv != null ? Number(pv) : null, delta, tip: ev && ev.status !== 'normal' ? METRIC_TIP[key] : null });
  }
  // 혈압 한 줄 요약
  let bpStatus = null;
  if (metrics.sbp != null && metrics.dbp != null) {
    const a = evaluateMetric('sbp', metrics.sbp, { sex }), b = evaluateMetric('dbp', metrics.dbp, { sex });
    const rank = { normal: 0, border: 1, check: 2 };
    bpStatus = rank[a.status] >= rank[b.status] ? a : b;
  }
  const abnormal = rows.filter(r => r.status !== 'normal');
  return {
    rows, abnormal, bpStatus,
    hasCheck: abnormal.some(r => r.status === 'check'),
    prevDate: prevRecord ? prevRecord.date : null,
    overall: record && record.overall ? record.overall : null,
    disclaimer: HEALTH_DISCLAIMER,
  };
}

export function findPrevCheckup(checkups, member, date) {
  return (checkups || []).filter(c => c.member === member && c.date && c.date < date).sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}
