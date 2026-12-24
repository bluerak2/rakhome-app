// 보조 서랍(집 관리 수첩·경조사·혜택·계절·만기·합의 보드·진료 메모·목표) · 설정 · 혜택 매칭 · 경제지표 · PIN
import {
  esc, fmtWon, fmtMan, todayKST, currentMonthKST, prettyDate, ddayInfo, ddayChip, uid, textOrNull, numOrNull,
  sha256Hex, downloadText, readFileText, processImageSquare, processImageCover, isLikelyImageFile, photoErrorMessage, dateInputHTML, APP_VERSION, memberName, memberInitial,
} from './util.js';
import { computeAllocation, getFixedSummary, applyAllocation, getMacro, getLatestMacro, hasManualMacro, regimeOf, REGIME_LABEL, STAGE_LABEL, WORK_LABEL, HOUSING_LABEL } from './engine.js';
import { openSheet, closeSheet, toast, confirmSheet, resetSheetHistory } from './ui.js';
import { STORAGE_KEY } from './store.js';
import { loadBundledBenefits, getBenefitsData, matchBenefits, estimateBracket, medianIncome, STATUS_LABEL, STATUS_TONE, stageFromProfile } from './benefits.js';
import * as Supa from '../lib/supabase-adapter.js';
import { openRoutineSheet as _openRoutineSheet } from './tabs-care.js';
import { buildWidgetSnapshot } from './widgets.js';
import { iconSvg } from './icons.js';
import { NOTIFY_PREF_META, notifyPrefs, notifyPlatform, notifyPermissionStatus, notifyStatusText, requestNotifyPermission, sendTestNotification, syncReminders, installNotifyHook } from './notify.js';

function store() { return window.__rakhome.store; }
function rerender() { try { window.__rakhome.store.emit('rerender'); } catch (e) {} }

// v1.2.9 — JSON 불러오기 모드 1줄 안내(드롭다운 아래에서 즉시 바뀜). 기본값은 비파괴 '빈 칸만 채우기'.
export const IMPORT_MODE_HINTS = {
  merge: '이미 있는 일정·내역은 그대로 두고 빈 항목만 채워요.',
  replace: '담당·날짜·연속 일정까지 파일 내용으로 완전히 바꿔요.',
};
export function importModeHint(mode) { return IMPORT_MODE_HINTS[mode === 'replace' ? 'replace' : 'merge']; }
export function openRoutineSheet(state, ctx) {
  const robot = state.appliances.find(a => a.status === 'active' && (a.kind || '').includes('로봇청소기'));
  _openRoutineSheet(state, ctx, robot ? robot.id : null, null);
}

// ── 보조 서랍 (v1.2.12: 3그룹 12항목 · 2열 타일 · 상단 기능 찾기) ───────────────────────────────
export function openDrawerSheet(ctx) {
  resetSheetHistory(); // v1.2.12: 더보기(≡)는 최상위 진입 — 이전 시트 '뒤로' 기록을 물려받지 않는다
  const s = store().state;
  const count = (fn) => fn();
  const groups = [
    ['돈·기한', [
      ['open-benefits', 'gift', '받을 혜택', '맞는 정책 찾기'],
      ['drawer-benefitlist', 'checklist', '혜택 체크리스트', '신청 챙기기'],
      ['drawer-reminders', 'hourglass', '만기·해지일', `${count(() => s.reminders.filter(r => r.kind !== 'benefit' && r.kind !== 'season' && !r.done).length)}건 예정`],
      ['drawer-gifts', 'ribbon', '경조사·선물', `${count(() => s.gifts.length)}건`],
      ['drawer-goals', 'target', '공동 목표', `${count(() => s.goals.length)}개 목표`],
    ]],
    ['집·건강', [
      ['drawer-notes', 'notebook', '집 수첩·연락처', `${count(() => s.notes.filter(n => n.category !== 'clinic').length)}개 메모`],
      ['drawer-clinic', 'clinic', '진료·복약', `${count(() => s.notes.filter(n => n.category === 'clinic').length)}개 메모`],
      ['drawer-season', 'leaf', '계절 점검', `${count(() => s.reminders.filter(r => r.kind === 'season').length)}개 항목`],
      ['drawer-decisions', 'handshake', '큰 구매·결정', `${count(() => s.decisions.length)}건`],
      ['open-widgets', 'phone', '홈 위젯', '미리보기'],
    ]],
    ['기록·가족', [
      ['open-media-diary', 'book', '문화·일기장', `${count(() => (s.media_diary || []).length)}건`],
      ['open-baby-journal', 'bottle', '육아수첩', '일기·성장·접종'],
    ]],
  ];
  const html = `<div class="drawer-stack">
    <button type="button" class="drawer-search" data-act="open-search" aria-label="기능 찾기">${iconSvg('search', 16)}<span>기능 찾기 — 관리비·영양제·백업…</span></button>
    ${groups.map(([gname, items]) => `<div class="drawer-group-title">${esc(gname)}</div><div class="drawer-grid">${items.map(([act, icon, title, sub]) => {
    const subHTML = (sub && !/^0(개|건)/.test(sub)) ? `<span class="tiny muted drawer-sub">${esc(sub)}</span>` : '';
    return `<button type="button" class="card tight drawer-item" data-act="${act}">
    <span class="summary-ico" aria-hidden="true">${iconSvg(icon, 16)}</span><span class="grow"><span class="bold drawer-title">${esc(title)}</span>${subHTML}</span>
  </button>`; }).join('')}</div>`).join('')}</div>`;
  openSheet({ title: '더보기', html, wide: true, id: 'drawer-sheet' });
}

// ── 🔍 기능 찾기 (v1.2.12) — 정적 동작 인덱스: 데이터 검색이 아니라 화면·시트로 바로 가는 목록 ──────────
function searchNorm(v) { return String(v || '').toLowerCase().replace(/[\s·・.\-()]/g, ''); }
function searchGoTab(ctx, tab, patch, after) {
  const st = store();
  if (patch) { Object.assign(st.state.settings, patch); st.save('search-go'); }
  if (ctx && typeof ctx.switchTab === 'function') ctx.switchTab(tab);
  if (after) setTimeout(after, 90);
}
function searchScroll(sel, openDetails = false) {
  const el = document.querySelector(sel);
  if (!el) return;
  if (openDetails && 'open' in el) el.open = true;
  try { el.scrollIntoView({ block: 'start' }); } catch (e) {}
}

const SEARCH_INDEX = [
  // 하단 5탭
  { id: 'tab-home', name: '홈', path: '하단 탭', icon: 'home', kw: ['홈', '대시보드', '생활비', '남은 생활비', '예산'], run: (ctx) => searchGoTab(ctx, 'home') },
  { id: 'tab-calendar', name: '달력', path: '하단 탭', icon: 'calendar', kw: ['달력', '캘린더', '일정', '월간'], run: (ctx) => searchGoTab(ctx, 'calendar') },
  { id: 'tab-assets', name: '자산', path: '하단 탭', icon: 'wallet', kw: ['자산', '돈', '재산', '급여', '월급', '예산'], run: (ctx) => searchGoTab(ctx, 'assets') },
  { id: 'tab-fridge', name: '냉장고', path: '하단 탭', icon: 'fridge', kw: ['냉장고', '유통기한', '소비기한', '음식', '식재료'], run: (ctx) => searchGoTab(ctx, 'fridge') },
  { id: 'tab-care', name: '케어', path: '하단 탭', icon: 'broom', kw: ['케어', '집안일', '관리'], run: (ctx) => searchGoTab(ctx, 'care') },
  // 추가·입력
  { id: 'tx-add', name: '지출·수입 추가', path: '달력 › 가계부', icon: 'payment', kw: ['지출', '수입', '가계부', '쓰기', '기록', '영수증', '결제', '추가'], run: (ctx) => { if (ctx && ctx.openTxSheet) ctx.openTxSheet({ date: todayKST() }); } },
  { id: 'event-add', name: '일정 추가', path: '달력 › 일정', icon: 'event', kw: ['일정', '약속', '캘린더', '기념일', '추가'], run: (ctx) => { if (ctx && ctx.openEventSheet) ctx.openEventSheet({ date: todayKST() }); } },
  { id: 'scan', name: '사진으로 추가 (OCR)', path: '＋ 추가', icon: 'camera', kw: ['사진', '스캔', '영수증', 'ocr', '라벨', '캡처', '사진으로 추가', '명세서', '급여명세서', '월급명세서'], run: (ctx) => { if (ctx && ctx.openScanModal) ctx.openScanModal(null); } },
  // 달력·가계부
  { id: 'bill-analysis', name: '관리비 분석', path: '달력 › 관리비', icon: 'chart', kw: ['관리비', '아파트', '납부', '분석'], run: (ctx) => searchGoTab(ctx, 'calendar', null, () => searchScroll('#bill-analysis-card')) },
  { id: 'bill-scan', name: '관리비 스캔', path: '달력 › 관리비', icon: 'payment', kw: ['관리비', '아파트아이', '스캔', '캡처', '청구서'], run: (ctx) => { if (ctx && ctx.openScanModal) ctx.openScanModal('bill'); } },
  { id: 'cal-stats', name: '월 통계', path: '달력 › 통계', icon: 'chart', kw: ['통계', '결산', '분류별', '지출 통계', '카테고리'], run: (ctx) => { import('./tabs-calendar.js').then(m => { m.setCalendarStatsOpen(true); searchGoTab(ctx, 'calendar', null, () => searchScroll('#cal-stats-card')); }); } },
  { id: 'categories', name: '분류 관리', path: '달력 › 통계 › 분류', icon: 'checklist', kw: ['분류', '카테고리', '항목', '관리'], run: () => { import('./tabs-calendar.js').then(m => m.openCategoryManagerSheet(store().state)); } },
  // 더보기 — 돈·기한
  { id: 'benefits', name: '받을 혜택', path: '더보기 › 돈·기한', icon: 'gift', kw: ['혜택', '정책', '지원금', '보조금', '복지', '매칭'], run: (ctx) => openBenefitsSheet(store().state, ctx) },
  { id: 'benefit-list', name: '혜택 체크리스트', path: '더보기 › 돈·기한', icon: 'checklist', kw: ['혜택', '체크리스트', '신청'], run: () => openRemindersSheet('benefit') },
  { id: 'reminders', name: '만기·해지일', path: '더보기 › 돈·기한', icon: 'hourglass', kw: ['만기', '해지', '해지일', '갱신', '리마인더', '행정', '디데이', 'dday'], run: () => openRemindersSheet('admin') },
  { id: 'gifts', name: '경조사·선물', path: '더보기 › 돈·기한', icon: 'ribbon', kw: ['경조사', '선물', '축의금', '부조', '조의금', '기록장'], run: () => openGiftsSheet() },
  { id: 'goals', name: '공동 목표', path: '더보기 › 돈·기한', icon: 'target', kw: ['목표', '저축', '기념일', '적금'], run: () => openGoalsSheet() },
  { id: 'budget', name: '예산·예비비 수정', path: '자산 › 이번 달', icon: 'wallet', kw: ['예산', '예산 수정', '예비비', '생활비', '관리비', '의료비 예비비', '이사 예비비', '4분할'], run: () => { import('./tabs-assets.js').then(m => m.openBudgetEditSheet(store().state)); } },
  // 더보기 — 집·건강
  { id: 'notes', name: '집 수첩·연락처', path: '더보기 › 집·건강', icon: 'notebook', kw: ['집 수첩', '수첩', '연락처', '비상', '보일러', '메모', '도어락'], run: () => openNotesSheet('home') },
  { id: 'clinic', name: '진료·복약', path: '더보기 › 집·건강', icon: 'clinic', kw: ['진료', '병원', '복약', '약', '처방', '메모'], run: () => openNotesSheet('clinic') },
  { id: 'season', name: '계절 점검', path: '더보기 › 집·건강', icon: 'leaf', kw: ['계절', '점검', '체크리스트', '여름', '겨울', '장마'], run: () => openRemindersSheet('season') },
  { id: 'decisions', name: '큰 구매·결정', path: '더보기 › 집·건강', icon: 'handshake', kw: ['함께 살 것', '살 것', '정하기', '결정', '구매', '살까', '큰'], run: () => openDecisionsSheet() },
  { id: 'widgets', name: '홈 위젯', path: '더보기 › 집·건강', icon: 'phone', kw: ['위젯', '홈화면', '홈 화면', '미리보기'], run: (ctx) => openWidgetsSheet(ctx) },
  // 더보기 — 기록·가족
  { id: 'media', name: '문화·일기장', path: '더보기 › 기록·가족', icon: 'book', kw: ['문화', '게임', '책', '영화', '드라마', '시리즈', '일기', '별점', '다이어리'], run: (ctx) => openMediaDiarySheet(ctx) },
  { id: 'baby', name: '육아수첩', path: '더보기 › 기록·가족', icon: 'bottle', kw: ['육아', '육아일기', '아기', '성장', '접종', '임신', '출산', '태교'], run: () => { import('./baby.js').then(m => m.openBabyJournalSheet()); } },
  // 설정
  { id: 'settings', name: '설정', path: '상단 ⚙', icon: 'settings', kw: ['설정', '테마', '다크', '다크모드', '색', '잠금', '비번', '비밀번호', 'pin', '알림', '초기화', 'supabase'], run: (ctx) => openSettingsSheet(ctx) },
  { id: 'backup', name: '백업·불러오기', path: '설정 › 백업', icon: 'box', kw: ['백업', '내보내기', '불러오기', '가져오기', '복원', 'json', '이전'], run: (ctx) => { openSettingsSheet(ctx); setTimeout(() => searchScroll('#set-backup-card'), 120); } },
  { id: 'macro', name: '금리·물가', path: '설정 › 금리·물가', icon: 'chart', kw: ['금리', '물가', '환율', '기준금리', '예금', '소비자물가', '달러'], run: () => openMacroSheet() },
  // 케어
  { id: 'consumables', name: '소모품', path: '케어 › 소모품', icon: 'box', kw: ['소모품', '휴지', '재고', '세제', '물티슈'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'stock' }) },
  { id: 'appliance', name: '가전', path: '케어 › 가전', icon: 'broom', kw: ['가전', '로봇청소기', '청소기', '필터', '모델', '렌탈', '에어컨'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'appliance' }) },
  { id: 'fabric', name: '세탁', path: '케어 › 세탁', icon: 'box', kw: ['세탁', '침구', '수건', '빨래'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'fabric' }) },
  { id: 'clean', name: '청소', path: '케어 › 청소', icon: 'broom', kw: ['청소', '분리수거', '욕실', '화장실'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'clean' }) },
  { id: 'shopping', name: '장보기', path: '케어 › 장보기', icon: 'cart', kw: ['장보기', '쇼핑', '마트', '장바구니', '구매'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'shopping' }) },
  { id: 'health', name: '건강검진', path: '케어 › 건강', icon: 'clinic', kw: ['건강검진', '검진', '건강', '결과지', '검진결과'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'health' }) },
  { id: 'supplements', name: '영양제', path: '케어 › 건강', icon: 'bottle', kw: ['영양제', '비타민', '엽산', '유산균', '오메가', '철분'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'health' }, () => searchScroll('#supp-card', true)) },
  { id: 'cycle', name: '생리·주기', path: '케어 › 생리', icon: 'leaf', kw: ['생리', '생리주기', '생리 주기', '배란', '가임기', '피임약', '관계일', '주기'], run: (ctx) => searchGoTab(ctx, 'care', { care_filter: 'cycle' }) },
  // 자산
  { id: 'stock', name: '주식·투자', path: '자산 › 이번 달 › 주식', icon: 'chart', kw: ['주식', '투자', 'isa', 'cma', '잔고', '수익률', '나무증권'], run: (ctx) => searchGoTab(ctx, 'assets', { assets_segment: 'month' }, () => searchScroll('#stock-card', true)) },
  { id: 'fixed', name: '고정지출·구독', path: '자산 › 고정지출', icon: 'wallet', kw: ['고정', '고정지출', '구독', '정기결제', '자동이체'], run: (ctx) => searchGoTab(ctx, 'assets', { assets_segment: 'fixed' }) },
  { id: 'timeline', name: '만기 타임라인', path: '자산 › 만기·해지', icon: 'hourglass', kw: ['만기', '갱신', '타임라인', '해지', '재계약'], run: (ctx) => searchGoTab(ctx, 'assets', { assets_segment: 'timeline' }) },
  // 냉장고·생활
  { id: 'banchan', name: '반찬 플래너', path: '냉장고 › 반찬', icon: 'leaf', kw: ['반찬', '메뉴', '플래너', '요리', '레시피'], run: (ctx) => { import('./banchan.js').then(m => m.openBanchanPlanner(store().state, ctx)); } },
  { id: 'meal', name: '식단·칼로리', path: '냉장고 › 식단', icon: 'leaf', kw: ['식단', '칼로리', '식사', '기록'], run: (ctx) => searchGoTab(ctx, 'fridge', { fridge_filter: 'all' }) },
  { id: 'routine', name: '로봇 청소 루틴', path: '홈 › 자동 청소', icon: 'clock', kw: ['로봇', '루틴', '자동청소', '자동 청소', 'smartthings'], run: (ctx) => openRoutineSheet(store().state, ctx) },
];
const SEARCH_BY_ID = Object.fromEntries(SEARCH_INDEX.map(x => [x.id, x]));
const SEARCH_QUICK = ['budget', 'reminders', 'supplements', 'bill-analysis', 'banchan', 'gifts'];

function searchScore(it, q) {
  const name = searchNorm(it.name);
  if (name === q) return 1;
  if (name.startsWith(q)) return 2;
  if (name.includes(q)) return 3;
  const kws = (it.kw || []).map(searchNorm);
  if (kws.includes(q)) return 4;
  if (kws.some(k => k.startsWith(q))) return 5;
  if (kws.some(k => k.includes(q))) return 6;
  if (kws.some(k => k.length >= 2 && q.includes(k))) return 6;
  if (searchNorm(it.path).includes(q)) return 7;
  return 0;
}

function searchResultRow(it) {
  return `<button type="button" class="card tight drawer-item search-row" data-search-id="${esc(it.id)}">
    <span class="summary-ico" aria-hidden="true">${iconSvg(it.icon || 'dot', 16)}</span>
    <span class="grow"><span class="bold drawer-title">${esc(it.name)}</span><span class="tiny muted drawer-sub">${esc(it.path)}</span></span>
    <span class="summary-arrow" aria-hidden="true">›</span>
  </button>`;
}

function searchResultsHTML(query) {
  const q = searchNorm(query);
  if (!q) {
    return `<div class="drawer-group-title">자주 찾는 기능</div>
      <div class="drawer-grid">${SEARCH_QUICK.map(id => SEARCH_BY_ID[id]).filter(Boolean).map(searchResultRow).join('')}</div>
      <div class="tiny muted mt8">기능 이름이나 동의어로 찾아요 — 예: 관리비 · 영양제 · 백업 · 생리</div>`;
  }
  const hits = SEARCH_INDEX.map(it => ({ it, s: searchScore(it, q) })).filter(x => x.s > 0)
    .sort((a, b) => a.s - b.s || a.it.name.localeCompare(b.it.name, 'ko'));
  if (!hits.length) return '<div class="empty">찾는 기능이 없어요 — 다른 말로 검색해 보세요</div>';
  return `<div class="tiny muted" style="margin:0 2px 4px">${hits.length}개 — 눌러서 바로 가기</div>
    <div class="drawer-grid">${hits.map(x => searchResultRow(x.it)).join('')}</div>`;
}

export function openSearchSheet(ctx) {
  const html = `<div class="stack">
    <div class="field"><input class="input" id="rk-search-input" type="search" inputmode="search" autocomplete="off" enterkeyhint="search" aria-label="기능 찾기" placeholder="기능 이름·동의어 (예: 관리비 · 영양제 · 백업)"></div>
    <div id="rk-search-results"></div>
  </div>`;
  openSheet({
    title: '🔍 기능 찾기', html, wide: true, id: 'rk-search-sheet',
    onMount(sheet) {
      const input = sheet.querySelector('#rk-search-input');
      const box = sheet.querySelector('#rk-search-results');
      // 한글 조합 중에는 입력칸을 다시 그리지 않고 결과 목록만 갱신한다
      const paint = () => { box.innerHTML = searchResultsHTML(input.value); };
      sheet.addEventListener('input', (e) => { if (e.target === input) paint(); });
      sheet.addEventListener('click', (e) => {
        const row = e.target.closest('[data-search-id]');
        if (row) {
          const it = SEARCH_BY_ID[row.dataset.searchId];
          if (it) { try { it.run(ctx); } catch (err) { console.error('[rakhome] search run', err); toast('화면을 여는 중 문제가 생겼어요'); } }
          return;
        }
        const q = e.target.closest('[data-search-q]');
        if (q) { input.value = q.dataset.searchQ; paint(); input.focus(); }
      });
      paint();
    },
  });
}

// ── 혜택 매칭 ───────────────────────────────
let benefitNoneOpen = false;
let benefitViewMode = false;

export async function openBenefitsSheet(state, ctx) {
  await loadBundledBenefits();
  let noneOpen = false;
  let condOpen = false, moreOpen = false, basisOpen = false;
  const paint = (sheet) => {
    if (!sheet || !sheet.isConnected) return;
    const st = store().state;
    const data = getBenefitsData(st);
    const bp = st.benefit_profile;
    const m = matchBenefits(data, st, bp);
    const est = m.bracket;
    const isHoliday = st.profile.work_status_me !== 'normal' || st.profile.work_status_wife !== 'normal';
    const list = m.results.filter(r => noneOpen || r.status !== 'none');
    const regionOpts = (data.regions || ['전국']).map(r => `<option value="${esc(r)}"${bp.region === r ? ' selected' : ''}>${esc(r)}</option>`).join('');
    const bracketAuto = bp.bracket_pct == null;
    const incomeType = bp.income_net != null ? 'net' : (bp.income_gross != null ? 'gross' : 'net');
    const incomeVal = incomeType === 'net' ? bp.income_net : bp.income_gross;
    const med = medianIncome(data, st, Number(bp.households || 2));
    const stage = stageFromProfile(st.profile);
    const condSummary = `${Number(bp.households || 2)}인 · ${(bp.region || '지역 미선택').split(' ').pop()} · ${stage.label}`;
    const html = `<div class="stack">
      <div class="row between wrap">
        <div><span class="badge tone-accent">자료 기준일: ${esc(data.updated_at || '미확인')}</span> ${st.settings.benefits_override ? '<span class="badge tone-ok">최신 자료</span>' : '<span class="badge tone-muted">기본 자료</span>'}</div>
        <div class="row" style="gap:6px">
          <button class="btn ghost sq" type="button" data-bn="guide">❓ 조회하는 법</button>
          <button class="btn soft sq" type="button" data-bn="load-json">최신 자료 불러오기</button>
          <input type="file" id="bn-json-file" accept=".json,application/json" class="hidden">
        </div>
      </div>
      <div class="card tight">
        <details class="basis-details" id="bn-cond-details" ${condOpen ? 'open' : ''}>
          <summary class="basis-summary"><span class="small bold">내 조건</span><span class="basis-line tiny muted">${esc(condSummary)}</span><span class="basis-more">수정</span></summary>
          <div class="form-grid mt8">
            <div class="field"><label for="bn-households">식구</label><select class="input" id="bn-households">${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}"${Number(bp.households) === n ? ' selected' : ''}>${n}인</option>`).join('')}</select></div>
            <div class="field"><label for="bn-region">지역</label><select class="input" id="bn-region"><option value="">지역 선택</option>${regionOpts}</select></div>
            <div class="field"><label for="bn-stage">가족 단계</label><select class="input" id="bn-stage">${[['none', '자녀 계획 없음'], ['preparing', '난임·임신 준비'], ['pregnant', '임신 중'], ['parenting', '출산·육아']].map(([v, l]) => `<option value="${v}"${st.profile.child_stage === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
            <div class="field"><label for="bn-income">월 소득</label><div class="input-wrap"><input class="input" id="bn-income" inputmode="numeric" data-money value="${incomeVal != null ? Number(incomeVal).toLocaleString('ko-KR') : ''}" placeholder="비워 둠"><span class="suffix">원</span></div></div>
          </div>
          <details class="basis-details mt8" id="bn-more-details" ${moreOpen ? 'open' : ''}>
            <summary class="basis-summary"><span class="tiny muted">상세 조건 (중위소득·소득 기준·건보료)</span><span class="basis-more">열기</span></summary>
            <div class="form-grid mt8">
              <div class="field"><label for="bn-bracket">중위소득</label><select class="input" id="bn-bracket">
                <option value=""${bracketAuto ? ' selected' : ''}>자동</option>
                ${[60, 100, 120, 150, 180, 200].map(p => `<option value="${p}"${bp.bracket_pct != null && Number(bp.bracket_pct) === p ? ' selected' : ''}>약 ${p}% 이하</option>`).join('')}
                <option value="999"${bp.bracket_pct != null && Number(bp.bracket_pct) >= 999 ? ' selected' : ''}>200% 초과</option>
              </select></div>
              <div class="field"><label for="bn-income-type">소득 기준</label><select class="input" id="bn-income-type"><option value="net"${incomeType === 'net' ? ' selected' : ''}>세후(실수령)</option><option value="gross"${incomeType === 'gross' ? ' selected' : ''}>세전</option></select></div>
              <div class="field"><label for="bn-nhis-type">건보료 유형</label><select class="input" id="bn-nhis-type"><option value="">선택 안 함</option><option value="work"${bp.nhis_type === 'work' ? ' selected' : ''}>직장가입자</option><option value="region"${bp.nhis_type === 'region' ? ' selected' : ''}>지역가입자</option></select></div>
              <div class="field"><label for="bn-nhis">건보료</label><div class="input-wrap"><input class="input" id="bn-nhis" inputmode="numeric" value="${bp.nhis_premium != null ? Number(bp.nhis_premium).toLocaleString('ko-KR') : ''}" placeholder="월 금액"><span class="suffix">원</span></div></div>
            </div>
          </details>
        </details>
        <div class="card soft tight mt8">
          <div class="row between wrap" style="gap:4px"><div class="small bold grow">자동 추정: ${esc(est.label)}</div>${est.tableConfirmed ? '' : '<span class="check-need" style="flex:none">기준표 확인 필요</span>'}</div>
          <details class="basis-details mt4" id="bn-basis-details" ${basisOpen ? 'open' : ''}>
            <summary class="basis-summary"><span class="basis-more">기준 안내</span></summary>
            ${est.source === 'estimated' ? `<div class="tiny muted mt4">${Number(bp.households || 2)}인 기준 중위소득 100% = ${esc(fmtWon(est.median))}${est.usingNet ? ' (세후 실수령 기준)' : ' (세전 기준)'}</div>` : ''}
            ${!est.tableConfirmed ? `<div class="row wrap mt4" style="gap:6px"><span class="tiny muted">${esc(est.medianNote || '')}</span>${Number(bp.households || 2) === 2 ? `<span class="row" style="gap:4px"><input class="input" id="bn-median" inputmode="numeric" style="min-height:40px;width:130px;font-size:13px" value="${med.value != null ? Number(med.value).toLocaleString('ko-KR') : ''}" aria-label="2인 기준 중위소득 100% 수정"><button class="btn ghost sq" type="button" data-bn="save-median">기준값 수정</button></span>` : ''}</div>` : `<div class="tiny muted mt4">${esc(est.medianSource || '')}</div>`}
          </details>
        </div>
        ${isHoliday ? '<div class="check-need mt8">휴직 중에는 실수령액과 건강보험료 부과 기준(보수월액)이 다를 수 있어요 — 최종 신청 전 실제 건강보험료 본인부담금 확인 권장</div>' : ''}
        <div class="row wrap mt8" style="gap:6px">
          <button class="btn primary sq" type="button" data-bn="match">이 조건으로 다시 찾기</button>
          <span class="small muted">해당 가능 <b>${m.counts.eligible}</b> · 확인 필요 <b>${m.counts.check}</b> · 해당 없음 <b>${m.counts.none}</b></span>
        </div>
      </div>
      <div class="stack" id="bn-results">
        ${list.map(r => `<button type="button" class="card item-card" style="display:block;width:100%;text-align:left" data-bn-detail="${esc(r.item.id)}">
          <div class="item-head"><div class="grow"><div class="item-title">${esc(r.item.title)}</div>
            <div class="item-line"><span class="badge tone-muted">${esc(r.item.level)}</span><span class="badge tone-muted">${esc(r.item.region)}</span><span class="badge tone-accent">${esc(r.item.category)}</span></div></div>
            <span class="badge tone-${STATUS_TONE[r.status]}">${STATUS_LABEL[r.status]}</span></div>
          <div class="item-sub mt4">${esc(r.item.summary)}</div>
          ${r.reasons.length ? `<div class="tiny muted mt4">${esc(r.reasons[0])}</div>` : ''}
        </button>`).join('')}
        ${!list.length ? '<div class="empty">조건에 맞는 혜택이 없어요 — 지역·소득을 입력해 보세요</div>' : ''}
        ${m.counts.none > 0 ? `<button class="btn ghost block" type="button" data-bn="toggle-none">${noneOpen ? '해당 없음 접기' : `해당 없음 ${m.counts.none}건 보기`}</button>` : ''}
      </div>
      <div class="tiny muted">※ 금액·조건은 해·지역마다 바뀔 수 있어요. 신청 전 공식 사이트에서 확인하세요. 자료 파일만 바꾸면 앱을 다시 만들지 않아도 최신 정책이 반영돼요.</div>
    </div>`;
    sheet.querySelector('.sheet-body').innerHTML = html;
  };

  openSheet({
    title: '🎁 받을 수 있는 혜택', html: '<div class="empty">불러오는 중…</div>', wide: true, id: 'benefits-sheet',
    onMount(sheet) {
      paint(sheet);
      const collect = () => {
        const q = s => sheet.querySelector(s);
        const st = store();
        const bp = st.state.benefit_profile;
        bp.households = Number(q('#bn-households').value) || 2;
        bp.region = q('#bn-region').value || '';
        const stg = q('#bn-stage');
        if (stg) st.state.profile.child_stage = stg.value || st.state.profile.child_stage;
        const br = q('#bn-bracket').value;
        bp.bracket_pct = br === '' ? null : Number(br);
        const type = q('#bn-income-type').value;
        const inc = numOrNull(q('#bn-income').value);
        if (type === 'net') { bp.income_net = inc; bp.income_gross = null; } else { bp.income_gross = inc; bp.income_net = null; }
        bp.nhis_type = q('#bn-nhis-type').value || null;
        bp.nhis_premium = numOrNull(q('#bn-nhis').value);
        st.save('benefit-profile');
      };
      sheet.addEventListener('toggle', (e) => {
        if (e.target && e.target.id === 'bn-cond-details') condOpen = e.target.open;
        if (e.target && e.target.id === 'bn-more-details') moreOpen = e.target.open;
        if (e.target && e.target.id === 'bn-basis-details') basisOpen = e.target.open;
      }, true);
      sheet.addEventListener('change', async (e) => {
        const t = e.target;
        if (!t || !t.closest) return;
        if (t.id === 'bn-json-file') {
          if (!t.files || !t.files[0]) return;
          try {
            const txt = await readFileText(t.files[0]);
            const json = JSON.parse(txt);
            if (!json || !Array.isArray(json.benefits)) throw new Error('benefits 배열이 없어요');
            const st = store();
            st.state.settings.benefits_override = json;
            st.save('benefits-json');
            if (sheet.isConnected) paint(sheet);
            toast(`최신 자료 적용 · 기준일 ${json.updated_at || '미확인'}`);
          } catch (err) { toast('JSON을 읽지 못했어요: ' + (err.message || '')); }
          return;
        }
        if (t.closest('#bn-results')) return;
        collect();
        // 파일 선택창으로 포커스가 넘어가며 발생하는 blur성 change는 다시 그리지 않음(파일 change 유실·DOM 교체 충돌 방지)
        if (document.activeElement && document.activeElement.id === 'bn-json-file') return;
        // 이벤트 전파 중에 innerHTML을 동기로 바꾸면 브라우저가 노드를 제거하다 충돌하므로 다음 틱에 다시 그린다
        setTimeout(() => { if (sheet.isConnected) paint(sheet); }, 0);
      });
      sheet.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-bn]');
        if (btn) {
          const act = btn.dataset.bn;
          if (act === 'match') { collect(); paint(sheet); toast('조건을 저장하고 다시 찾았어요'); }
          else if (act === 'toggle-none') { collect(); noneOpen = !noneOpen; paint(sheet); }
          else if (act === 'guide') { openBenefitsGuideSheet(); }
          else if (act === 'load-json') { sheet.querySelector('#bn-json-file').click(); }
          else if (act === 'save-median') {
            const v = numOrNull(sheet.querySelector('#bn-median').value);
            if (!v || v < 1000000) { toast('2인 기준 중위소득(월)을 입력해 주세요'); return; }
            const st = store(); st.state.settings.median_override_2p = v; st.save('median-override'); paint(sheet); toast('2인 기준 중위소득 기준값을 수정했어요');
          }
          return;
        }
        const card = e.target.closest('[data-bn-detail]');
        if (card) {
          const st = store().state;
          const data = getBenefitsData(st);
          const m = matchBenefits(data, st, st.benefit_profile);
          const r = m.results.find(x => x.item.id === card.dataset.bnDetail);
          if (r) openBenefitDetailSheet(r, m.bracket);
        }
      });
    },
  });
}

function openBenefitsGuideSheet() {
  const html = `<div class="stack">
    <div class="card">
      <div class="section-title" style="font-size:15px">건강보험료 본인부담금 조회 (직장가입자)</div>
      <ol style="margin:8px 0 0;padding-left:20px;font-size:13.5px;line-height:1.7">
        <li><b>The건강보험</b> 앱(또는 <b>nhis.or.kr</b>)에 로그인 (간편인증·공동인증서)</li>
        <li><b>민원여기요</b> → <b>조회</b> → <b>보험료 조회</b> → <b>직장보험료</b></li>
        <li>본인부담 건강보험료를 확인하세요. <b>장기요양보험료 제외</b> 금액인지 꼭 확인!</li>
        <li>확인한 금액을 락홈의 건강보험료 본인부담금 칸에 입력</li>
      </ol>
    </div>
    <div class="card">
      <div class="section-title" style="font-size:15px">공무원 급여명세서로 확인</div>
      <div class="small mt4" style="line-height:1.7"><b>나이스(교육)</b> 또는 <b>인사랑(e-사람)</b> 급여명세서의 공제 항목 중 <b>건강보험료</b> 칸을 확인하세요. (노인장기요양보험료 제외)</div>
    </div>
    <div class="card">
      <div class="section-title" style="font-size:15px">중위소득 구간 · 소득·재산 모의계산 (공식)</div>
      <div class="small mt4" style="line-height:1.7"><b>복지로(bokjiro.go.kr)</b> → <b>복지서비스</b> → <b>모의계산</b>에서 가구원 수·소득·재산을 넣으면 내 가구의 기준 중위소득 대비 비율과 받을 수 있는 서비스를 확인할 수 있어요.</div>
      <a class="btn soft block mt8" href="https://www.bokjiro.go.kr" target="_blank" rel="noopener noreferrer">복지로 모의계산 열기 ↗</a>
      <a class="btn ghost block mt4" href="https://www.nhis.or.kr" target="_blank" rel="noopener noreferrer">국민건강보험공단 열기 ↗</a>
    </div>
    <div class="card">
      <div class="section-title" style="font-size:15px">📷 캡처로 자동 채우기</div>
      <div class="small mt4" style="line-height:1.7">급여명세서나 건강보험료 조회 화면을 캡처해서 <b>📷 사진으로 추가 → 급여명세서·건강보험료</b>에 올리면 로컬 OCR로 금액 후보를 읽어 입력을 도와줘요. 인식값은 항상 <b>확인 필요</b> 표시 후 검증해야 저장돼요.</div>
    </div>
    <div class="card soft tight small">휴직(질병·난임 등) 중에는 실수령액과 건강보험료 부과 기준(보수월액)이 달라질 수 있어요. 최종 신청 전 실제 건강보험료 본인부담금을 꼭 확인하세요.</div>
  </div>`;
  openSheet({ title: '❓ 내 건강보험료 · 중위소득 구간 조회하는 법', html, wide: true });
}

function openBenefitDetailSheet(r, bracket) {
  const it = r.item;
  const st = store().state;
  const m = matchBenefits(getBenefitsData(st), st, st.benefit_profile);
  const bp = st.benefit_profile;
  const html = `<div class="stack">
    <div class="row wrap"><span class="badge tone-${STATUS_TONE[r.status]}">${STATUS_LABEL[r.status]}</span><span class="badge tone-muted">${esc(it.level)}</span><span class="badge tone-muted">${esc(it.region)}</span><span class="badge tone-accent">${esc(it.category)}</span></div>
    <div class="card tight"><div class="small bold muted">지원 내용</div><div class="small mt4" style="line-height:1.6">${esc(it.benefit_detail)}</div></div>
    <div class="card tight"><div class="small bold muted">소득 · 건강보험료 기준</div>
      <div class="small mt4">${esc(it.income_rule)}</div>
      <div class="tiny muted mt4">내 추정: ${esc(m.bracket.label)}${bp.nhis_premium != null ? ` · 건강보험료 ${esc(fmtWon(bp.nhis_premium))} (${bp.nhis_type === 'region' ? '지역' : '직장'})` : ' · 건강보험료 미입력'}</div>
      ${r.reasons.length ? `<div class="tiny mt4">${r.reasons.map(x => `· ${esc(x)}`).join('<br>')}</div>` : ''}
    </div>
    <div class="card tight"><div class="small bold muted">신청 방법</div>
      <ol style="margin:6px 0 0;padding-left:20px;font-size:13.5px;line-height:1.7">${(it.apply_method || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol>
    </div>
    <div class="card tight"><div class="small bold muted">준비 서류</div>
      <ul style="margin:6px 0 0;padding-left:20px;font-size:13.5px;line-height:1.7">${(it.required_docs || []).map(s => `<li>${esc(s)}</li>`).join('')}</ul>
    </div>
    <a class="btn primary block big" href="${esc(it.official_url)}" target="_blank" rel="noopener noreferrer">공식 신청·안내 페이지 열기 ↗</a>
    <div class="tiny muted">${esc(it.note || '')} · 정책 데이터 기준일 ${esc(it.updated_at || '미확인')}</div>
  </div>`;
  openSheet({ title: it.title, html, wide: true });
}

// ── 보조 서랍 하위 시트들 ───────────────────────────────
function simpleListSheet({ title, items, addForm, note, onAdd, onDelete, onToggle }) {
  openSheet({
    title, wide: true,
    html: `<div class="stack">${note ? `<div class="small muted">${esc(note)}</div>` : ''}${addForm ? `<div class="card">${addForm}</div>` : ''}<div id="simple-list">${items}</div></div>`,
    onMount(sheet) {
      sheet.addEventListener('click', (e) => {
        const add = e.target.closest('[data-sl-add]');
        if (add) { onAdd(sheet); return; }
        const del = e.target.closest('[data-sl-del]');
        if (del) { onDelete(del.dataset.slDel); return; }
        const tg = e.target.closest('[data-sl-toggle]');
        if (tg) { onToggle(tg.dataset.slToggle); }
      });
    },
  });
}

function openNotesSheet(category = 'home') {
  const isClinic = category === 'clinic';
  const renderList = () => {
    const list = store().state.notes.filter(n => isClinic ? n.category === 'clinic' : n.category !== 'clinic');
    return list.length ? list.map(n => `<div class="card tight"><div class="row between"><span class="bold small">${esc(n.title)}</span><button type="button" class="btn danger icon" data-sl-del="${esc(n.id)}" aria-label="삭제" title="삭제">🗑️</button></div>${n.content ? `<div class="small muted mt4" style="white-space:pre-line">${esc(n.content)}</div>` : ''}${n.phone ? `<div class="small mt4">📞 <a href="tel:${esc(n.phone.replace(/[^0-9+]/g, ''))}">${esc(n.phone)}</a></div>` : ''}</div>`).join('') : '<div class="empty">메모가 없어요</div>';
  };
  const form = `<div class="form-stack">
    <div class="form-grid">
      <div class="field full"><label for="nt-title">제목</label><input class="input" id="nt-title" placeholder="${isClinic ? '예: 다음 산부인과 예약 · 영양제 메모' : '예: 보일러 — 현관 벽 안쪽'}"></div>
      <div class="field full"><label for="nt-content">내용</label><textarea class="input" id="nt-content" placeholder="상세 주소·비밀번호는 적지 마세요"></textarea></div>
      ${!isClinic ? `<div class="field"><label for="nt-phone">전화(선택)</label><input class="input" id="nt-phone" inputmode="tel" placeholder="예: 관리사무소·AS 번호"></div>` : ''}
      <div class="field"><label for="nt-cat">종류</label><select class="input" id="nt-cat">${isClinic ? '<option value="clinic">진료·복약</option>' : [['emergency', '비상·응급(게코 응급병원 포함)'], ['utility', '보일러·수도·분전함'], ['waste', '쓰레기·재활용·음식물 배출'], ['as', '가전 AS·보증'], ['contact', '연락처·기타']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
    </div>
    <button class="btn soft block" type="button" data-sl-add>+ 메모 추가</button>
  </div>`;
  simpleListSheet({
    title: isClinic ? '🏥 진료 · 복약 메모' : '📒 집 관리 수첩 · 비상 연락처',
    note: isClinic ? '다음 진료일은 달력 일정으로도 등록해 두세요. 비공개로 둘 의료 내용은 백업 파일에서 빠져요.' : '상세 주소·동호수·비밀번호는 저장하지 않아요. 비상·야간 진료와 특수동물(게코) 응급 병원을 상단에 적어 두세요.',
    addForm: form, items: renderList(),
    onAdd(sheet) {
      const title = textOrNull(sheet.querySelector('#nt-title').value);
      if (!title) { toast('제목을 입력해 주세요'); return; }
      const st = store();
      st.state.notes.push({ id: uid('note'), category: sheet.querySelector('#nt-cat').value, title, content: textOrNull(sheet.querySelector('#nt-content').value), phone: sheet.querySelector('#nt-phone') ? textOrNull(sheet.querySelector('#nt-phone').value) : null, sort_order: st.state.notes.length, updated_by: 'local', updated_at: todayKST() });
      st.save('note');
      sheet.querySelector('#simple-list').innerHTML = renderList();
      sheet.querySelector('#nt-title').value = ''; sheet.querySelector('#nt-content').value = ''; if (sheet.querySelector('#nt-phone')) sheet.querySelector('#nt-phone').value = '';
      toast('메모를 추가했어요');
    },
    onDelete(id) { const st = store(); st.state.notes = st.state.notes.filter(n => n.id !== id); st.save('note-del'); sheetRefresh(); },
    onToggle() {},
  });
}
function sheetRefresh() { const b = document.querySelector('.sheet-backdrop'); if (b) { const closeBtn = b.querySelector('[data-sheet-close]'); if (closeBtn) closeBtn.click(); } }

function openGiftsSheet() {
  const listHTML = () => {
    const list = [...store().state.gifts].sort((a, b) => (b.given_on || '').localeCompare(a.given_on || ''));
    if (!list.length) return '<div class="empty">기록이 없어요</div>';
    const totals = {};
    for (const g of list) { const t = totals[g.person] = totals[g.person] || { received: 0, given: 0 }; t[g.direction] += Number(g.amount || 0); }
    return `<div class="card tight"><div class="small bold">인물별 합계</div>${Object.entries(totals).map(([p, t]) => `<div class="row between small" style="padding:3px 0"><span>${esc(p)}</span><span class="num">받음 ${esc(fmtWon(t.received))} · 줌 ${esc(fmtWon(t.given))}</span></div>`).join('')}</div>` +
      list.map(g => `<div class="card tight"><div class="row between"><span class="bold small">${esc(g.person)} · ${g.direction === 'received' ? '받음' : '줌'} ${g.occasion ? '· ' + esc(g.occasion) : ''}</span><button type="button" class="btn danger icon" data-sl-del="${esc(g.id)}" aria-label="삭제" title="삭제">🗑️</button></div><div class="tiny muted mt4">${esc(g.given_on || '날짜 미입력')}${g.kind ? ' · ' + esc(g.kind) : ''}${g.amount != null ? ' · ' + esc(fmtWon(g.amount)) : ''}${g.memo ? ' · ' + esc(g.memo) : ''}</div></div>`).join('');
  };
  const form = `<div class="form-grid">
    <div class="field"><label for="gf-person">인물</label><input class="input" id="gf-person" placeholder="예: 친구 이름"></div>
    <div class="field"><label for="gf-dir">받음/줌</label><select class="input" id="gf-dir"><option value="received">받음</option><option value="given">줌</option></select></div>
    <div class="field"><label for="gf-occ">어떤 일</label><input class="input" id="gf-occ" placeholder="예: 결혼·생일"></div>
    <div class="field"><label for="gf-kind">품목</label><input class="input" id="gf-kind" placeholder="예: 현금·선물"></div>
    <div class="field"><label for="gf-amount">금액</label><input class="input" id="gf-amount" inputmode="numeric" placeholder="원"></div>
    <div class="field"><label for="gf-date">날짜</label>${dateInputHTML('gf-date', todayKST(), { label: '날짜' })}</div>
    <div class="field full"><label for="gf-memo">메모</label><input class="input" id="gf-memo" placeholder="비워도 돼요"></div>
  </div><button class="btn soft block mt8" type="button" data-sl-add>+ 기록 추가</button>`;
  simpleListSheet({
    title: '🎀 경조사 · 선물 기록장', addForm: form, items: listHTML(), note: '인물별로 얼마 받았고 줬는지 합계를 보여줘요.',
    onAdd(sheet) {
      const person = textOrNull(sheet.querySelector('#gf-person').value);
      if (!person) { toast('인물을 입력해 주세요'); return; }
      const st = store();
      st.state.gifts.push({ id: uid('gf'), person, direction: sheet.querySelector('#gf-dir').value, occasion: textOrNull(sheet.querySelector('#gf-occ').value), kind: textOrNull(sheet.querySelector('#gf-kind').value), amount: numOrNull(sheet.querySelector('#gf-amount').value), given_on: textOrNull(sheet.querySelector('#gf-date').value), memo: textOrNull(sheet.querySelector('#gf-memo').value) });
      st.save('gift'); sheet.querySelector('#simple-list').innerHTML = listHTML();
      sheet.querySelector('#gf-person').value = ''; sheet.querySelector('#gf-amount').value = ''; sheet.querySelector('#gf-memo').value = '';
      toast('기록했어요');
    },
    onDelete(id) { const st = store(); st.state.gifts = st.state.gifts.filter(g => g.id !== id); st.save('gift-del'); const b = document.querySelector('.sheet-backdrop'); if (b) b.querySelector('.sheet-body').innerHTML = `<div class="stack"><div id="simple-list">${listHTML()}</div></div>`; },
    onToggle() {},
  });
}

function openRemindersSheet(kindFilter) {
  // kindFilter: 'benefit' | 'season' | 'admin'
  const match = (r) => kindFilter === 'benefit' ? r.kind === 'benefit' : kindFilter === 'season' ? r.kind === 'season' : (r.kind !== 'benefit' && r.kind !== 'season');
  const title = kindFilter === 'benefit' ? '✅ 혜택 체크리스트' : kindFilter === 'season' ? '🍂 계절 점검 체크리스트' : '⏳ 만기 · 행정 · 해지 D-day';
  const listHTML = () => {
    const list = store().state.reminders.filter(match).sort((a, b) => Number(a.done) - Number(b.done) || (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    if (!list.length) return '<div class="empty">항목이 없어요</div>';
    return list.map(r => `<div class="card tight"><div class="row" style="gap:8px">
      <button type="button" class="check-circle${r.done ? ' done' : ''}" data-sl-toggle="${esc(r.id)}" aria-label="완료">${r.done ? '✓' : ''}</button>
      <div class="grow"><div class="bold small" ${r.done ? 'style="text-decoration:line-through;color:var(--muted)"' : ''}>${esc(r.title)}</div>
        <div class="tiny muted">${r.due_date ? esc(r.due_date) + ' ' + (ddayInfo(r.due_date) ? `<span class="dday tone-${ddayInfo(r.due_date).tone}">${esc(ddayInfo(r.due_date).label)}</span>` : '') : ''}${r.repeat_rule ? ' · ' + esc(r.repeat_rule) : ''}${r.memo ? ' · ' + esc(r.memo) : ''}</div>
        ${r.link ? `<a class="tiny" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">공식 확인 링크 ↗</a>` : ''}</div>
      <button type="button" class="btn danger icon" data-sl-del="${esc(r.id)}" aria-label="삭제" title="삭제">🗑️</button>
    </div></div>`).join('');
  };
  const form = `<div class="form-grid">
    <div class="field full"><label for="rm-title">항목</label><input class="input" id="rm-title" placeholder="${kindFilter === 'benefit' ? '예: 산후조리비 지원 신청' : kindFilter === 'season' ? '예: 에어컨 가동 전 전문 청소' : '예: 자동차 보험 만기'}"></div>
    <div class="field"><label for="rm-date">날짜(선택)</label>${dateInputHTML('rm-date', '', { label: '날짜' })}</div>
    <div class="field"><label for="rm-repeat">반복/분류(선택)</label><input class="input" id="rm-repeat" placeholder="${kindFilter === 'season' ? '예: 봄·장마·겨울' : '예: 전월세 갱신청구권 D-90'}"></div>
    <div class="field full"><label for="rm-link">공식 링크(선택)</label><input class="input" id="rm-link" inputmode="url" placeholder="https://..."></div>
    <div class="field full"><label for="rm-memo">메모</label><input class="input" id="rm-memo" placeholder="비워도 돼요"></div>
  </div><button class="btn soft block mt8" type="button" data-sl-add>+ 항목 추가</button>`;
  const repaint = (sheet) => { const box = sheet.querySelector('#simple-list'); if (box) box.innerHTML = listHTML(); };
  simpleListSheet({
    title, addForm: form, items: listHTML(),
    note: kindFilter === 'benefit' ? '금액은 시점·지자체별로 달라질 수 있어요 — 공식 링크로 확인하고 신청 완료만 체크하세요.' : kindFilter === 'season' ? '계절마다 반복 점검 — 체크하면 완료 처리돼요.' : '임박하면 홈 D-day 배지에 표시돼요.',
    onAdd(sheet) {
      const t = textOrNull(sheet.querySelector('#rm-title').value);
      if (!t) { toast('항목을 입력해 주세요'); return; }
      const st = store();
      st.state.reminders.push({ id: uid('rm'), kind: kindFilter === 'benefit' ? 'benefit' : kindFilter === 'season' ? 'season' : 'admin_expiry', title: t, due_date: textOrNull(sheet.querySelector('#rm-date').value), repeat_rule: textOrNull(sheet.querySelector('#rm-repeat').value), link: textOrNull(sheet.querySelector('#rm-link').value), memo: textOrNull(sheet.querySelector('#rm-memo').value), done: false });
      st.save('reminder'); repaint(sheet);
      sheet.querySelector('#rm-title').value = ''; sheet.querySelector('#rm-memo').value = '';
      toast('추가했어요');
    },
    onDelete(id) { const st = store(); st.state.reminders = st.state.reminders.filter(r => r.id !== id); st.save('reminder-del'); const sheet = document.querySelector('.sheet-body'); const list = document.querySelector('#simple-list'); if (list) list.innerHTML = listHTML(); },
    onToggle(id) { const st = store(); const r = st.state.reminders.find(x => x.id === id); if (r) { r.done = !r.done; st.save('reminder-toggle'); const list = document.querySelector('#simple-list'); if (list) list.innerHTML = listHTML(); } },
  });
}

function openDecisionsSheet() {
  const listHTML = () => {
    const list = store().state.decisions;
    if (!list.length) return '<div class="empty">합의 중인 항목이 없어요</div>';
    const tone = { discussing: 'warn', hold: 'muted', decided: 'ok' };
    const label = { discussing: '상의 중', hold: '보류', decided: '확정' };
    return list.map(d => `<div class="card tight"><div class="row between"><span class="bold small">${esc(d.title)}</span><span class="row" style="gap:4px"><span class="badge tone-${tone[d.status]}">${label[d.status]}</span><button type="button" class="btn danger icon" data-sl-del="${esc(d.id)}" aria-label="삭제" title="삭제">🗑️</button></span></div>
      <div class="tiny muted mt4">${d.est_price != null ? '예상가 ' + esc(fmtWon(d.est_price)) : '예상가 미입력'}${d.memo ? ' · ' + esc(d.memo) : ''}</div>
      <div class="chip-row mt4">${Object.entries(label).map(([k, l]) => `<button type="button" class="chip${d.status === k ? ' active' : ''}" style="min-height:44px;font-size:12px" data-sl-status="${esc(d.id)}" data-status="${k}">${l}</button>`).join('')}</div></div>`).join('');
  };
  const form = `<div class="form-grid">
    <div class="field full"><label for="dc-title">품목</label><input class="input" id="dc-title" placeholder="예: 로봇청소기 업그레이드 · 출산용품"></div>
    <div class="field"><label for="dc-price">예상가</label><input class="input" id="dc-price" inputmode="numeric" placeholder="원"></div>
    <div class="field"><label for="dc-memo">메모</label><input class="input" id="dc-memo" placeholder="비워도 돼요"></div>
  </div><button class="btn soft block mt8" type="button" data-sl-add>+ 항목 추가</button>`;
  openSheet({
    title: '🤝 함께 살 것 · 정하기', wide: true,
    html: `<div class="stack"><div class="small muted">가전·출산용품·이사 조건처럼 큰 항목을 상태 칩으로 같이 정해요.</div><div class="card">${form}</div><div id="simple-list">${listHTML()}</div></div>`,
    onMount(sheet) {
      const repaint = () => { const l = sheet.querySelector('#simple-list'); if (l) l.innerHTML = listHTML(); };
      sheet.addEventListener('click', (e) => {
        if (e.target.closest('[data-sl-add]')) {
          const title = textOrNull(sheet.querySelector('#dc-title').value);
          if (!title) { toast('품목을 입력해 주세요'); return; }
          const st = store();
          st.state.decisions.push({ id: uid('dc'), title, est_price: numOrNull(sheet.querySelector('#dc-price').value), status: 'discussing', memo: textOrNull(sheet.querySelector('#dc-memo').value), updated_at: todayKST() });
          st.save('decision'); repaint(); sheet.querySelector('#dc-title').value = ''; sheet.querySelector('#dc-price').value = '';
          return;
        }
        const del = e.target.closest('[data-sl-del]');
        if (del) { const st = store(); st.state.decisions = st.state.decisions.filter(d => d.id !== del.dataset.slDel); st.save('decision-del'); repaint(); return; }
        const stBtn = e.target.closest('[data-sl-status]');
        if (stBtn) { const st = store(); const d = st.state.decisions.find(x => x.id === stBtn.dataset.slStatus); if (d) { d.status = stBtn.dataset.status; st.save('decision-status'); repaint(); } }
      });
    },
  });
}

function openGoalsSheet() {
  const listHTML = () => {
    const list = store().state.goals;
    if (!list.length) return '<div class="empty">목표가 없어요</div>';
    return list.map(g => {
      const pct = g.target_amount > 0 ? Math.min(100, Math.round((g.saved_amount || 0) / g.target_amount * 100)) : 0;
      return `<div class="card tight"><div class="row between"><span class="bold small">${esc(g.name)}</span><button type="button" class="btn danger icon" data-sl-del="${esc(g.id)}" aria-label="삭제" title="삭제">🗑️</button></div>
        <div class="tiny muted mt4">${esc(fmtWon(g.saved_amount || 0))} / ${esc(fmtWon(g.target_amount))}${g.due_date ? ' · ' + esc(g.due_date) + ' ' + ddayChip(g.due_date) : ''}</div>
        <div class="progress mt4"><i style="width:${pct}%"></i></div></div>`;
    }).join('');
  };
  const form = `<div class="form-grid">
    <div class="field full"><label for="gl-name">목표 이름</label><input class="input" id="gl-name" placeholder="예: 비상금 · 출산 준비 · 여행"></div>
    <div class="field"><label for="gl-target">목표액</label><input class="input" id="gl-target" inputmode="numeric" placeholder="원"></div>
    <div class="field"><label for="gl-saved">현재 적립</label><input class="input" id="gl-saved" inputmode="numeric" placeholder="원"></div>
    <div class="field"><label for="gl-date">목표일(선택)</label>${dateInputHTML('gl-date', '', { label: '목표일' })}</div>
  </div><button class="btn soft block mt8" type="button" data-sl-add>+ 목표 추가</button>`;
  openSheet({
    title: '🎯 공동 목표 저축 · 기념일', wide: true,
    html: `<div class="stack"><div class="card">${form}</div><div id="simple-list">${listHTML()}</div><div class="card tight tiny muted">기념일(결혼기념일·생일)은 캘린더 [+ 일정]에 반복 일정으로 등록해 두면 매년 표시돼요.</div></div>`,
    onMount(sheet) {
      const repaint = () => { const l = sheet.querySelector('#simple-list'); if (l) l.innerHTML = listHTML(); };
      sheet.addEventListener('click', (e) => {
        if (e.target.closest('[data-sl-add]')) {
          const name = textOrNull(sheet.querySelector('#gl-name').value);
          const target = numOrNull(sheet.querySelector('#gl-target').value);
          if (!name || !target) { toast('이름과 목표액을 입력해 주세요'); return; }
          const st = store();
          st.state.goals.push({ id: uid('gl'), name, target_amount: target, saved_amount: numOrNull(sheet.querySelector('#gl-saved').value) || 0, due_date: textOrNull(sheet.querySelector('#gl-date').value) });
          st.save('goal'); repaint(); sheet.querySelector('#gl-name').value = ''; sheet.querySelector('#gl-target').value = '';
          return;
        }
        const del = e.target.closest('[data-sl-del]');
        if (del) { const st = store(); st.state.goals = st.state.goals.filter(g => g.id !== del.dataset.slDel); st.save('goal-del'); repaint(); }
      });
    },
  });
}

// ── 금리 · 물가 (직접 입력 + 자동 갱신값 보기·복원) ───────────────────────────────
function macroAutoStamp(auto) {
  if (!auto) return '';
  const ind = auto.indicators || {};
  if (!Object.values(ind).some(x => x && x.value != null)) return '';
  return String(auto.updated_at || (auto.fetched_at || '').slice(0, 10) || auto.as_of || '');
}
function macroAutoDetail(auto) {
  if (!auto || !auto.indicators) return '';
  return [['기준금리', auto.indicators.base_rate], ['물가', auto.indicators.cpi_yoy], ['예금', auto.indicators.deposit_rate], ['환율', auto.indicators.usd_krw]]
    .filter(([, x]) => x && x.value != null)
    .map(([l, x]) => `${l} ${x.as_of || ''}`.trim()).join(' · ');
}
export function openMacroSheet() {
  const st0 = store().state;
  const manual = hasManualMacro(st0);
  const m = getMacro(st0);
  const auto = getLatestMacro();
  const autoStamp = macroAutoStamp(auto);
  const ind = m.indicators || {};
  const num = (k) => ind[k] && ind[k].value != null ? ind[k].value : '';
  const topCard = manual
    ? `<div class="row between" style="gap:6px"><span class="small bold">직접 입력한 값을 쓰고 있어요.</span><button class="btn ghost sq" type="button" data-reset-inline>자동값 복원</button></div>`
    : (autoStamp
      ? `<div class="row between" style="gap:6px"><span class="small bold" data-macro-auto-label>자동 갱신 · ${esc(autoStamp)}</span><span class="tiny muted">공개 자료</span></div>${macroAutoDetail(auto) ? `<div class="tiny muted mt4">${esc(macroAutoDetail(auto))}</div>` : ''}`
      : `<span class="muted">기준금리·물가·예금금리·환율은 필요할 때 직접 넣는 값이에요. 비워 두면 계산 안내에서 빠져요.</span>`);
  const html = `<div class="stack">
    <div class="card soft tight small">${topCard}</div>
    <div class="form-grid">
      <div class="field"><label for="mc-asof">기준일</label>${dateInputHTML('mc-asof', m.as_of || '', { label: '기준일' })}</div>
      <div class="field"><label for="mc-status">상태</label><select class="input" id="mc-status"><option value="manual"${(m.fetch_status || 'manual') === 'manual' ? ' selected' : ''}>직접 입력</option><option value="ok"${m.fetch_status === 'ok' ? ' selected' : ''}>자동 갱신</option><option value="stale"${m.fetch_status === 'stale' ? ' selected' : ''}>예전 값</option></select></div>
      <div class="field"><label for="mc-base">기준금리 (%)</label><input class="input" id="mc-base" inputmode="decimal" value="${esc(num('base_rate'))}" placeholder="미입력"></div>
      <div class="field"><label for="mc-cpi">물가 상승률 (%)</label><input class="input" id="mc-cpi" inputmode="decimal" value="${esc(num('cpi_yoy'))}" placeholder="미입력"></div>
      <div class="field"><label for="mc-dep">예금 금리 (%)</label><input class="input" id="mc-dep" inputmode="decimal" value="${esc(num('deposit_rate'))}" placeholder="미입력"></div>
      <div class="field"><label for="mc-fx">원/달러 환율 (원)</label><input class="input" id="mc-fx" inputmode="decimal" value="${esc(num('usd_krw'))}" placeholder="미입력"></div>
    </div>
    <div class="field"><label for="mc-note">메모(선택)</label><input class="input" id="mc-note" value="${esc(m.notes || '')}" placeholder="예: 확인한 곳"></div>
  </div>`;
  openSheet({
    title: '📈 금리 · 물가', html, foot: '<button class="btn ghost auto" type="button" data-reset>자동값 복원</button><button class="btn ghost auto" type="button" data-cancel>취소</button><button class="btn primary" type="button" data-save>저장</button>',
    onMount(sheet) {
      const restore = () => {
        const st = store(); st.state.settings.macro = null; st.save('macro-restore'); closeSheet(true);
        toast(autoStamp ? '자동 갱신값으로 되돌렸어요' : '직접 입력값을 비웠어요');
      };
      sheet.querySelector('[data-cancel]').addEventListener('click', () => closeSheet(true));
      sheet.querySelector('[data-reset]').addEventListener('click', restore);
      const inline = sheet.querySelector('[data-reset-inline]'); if (inline) inline.addEventListener('click', restore);
      sheet.querySelector('[data-save]').addEventListener('click', () => {
        const q = s => sheet.querySelector(s);
        const baseTh = (auto && auto.thresholds) || { tight_cpi: 3.0, tight_base_rate: 3.5, easing_cpi: 2.5 };
        const macro = {
          as_of: textOrNull(q('#mc-asof').value), fetched_at: null, fetch_status: 'manual',
          indicators: {
            base_rate: { value: numOrNull(q('#mc-base').value), prev: null, unit: '%', source: '수동 입력', as_of: textOrNull(q('#mc-asof').value) },
            cpi_yoy: { value: numOrNull(q('#mc-cpi').value), prev: null, unit: '%', source: '수동 입력', as_of: textOrNull(q('#mc-asof').value) },
            deposit_rate: { value: numOrNull(q('#mc-dep').value), prev: null, unit: '%', source: '수동 입력', as_of: textOrNull(q('#mc-asof').value) },
            usd_krw: { value: numOrNull(q('#mc-fx').value), prev: null, unit: '원', source: '수동 입력', as_of: textOrNull(q('#mc-asof').value) },
          },
          thresholds: { tight_cpi: baseTh.tight_cpi != null ? baseTh.tight_cpi : 3.0, tight_base_rate: baseTh.tight_base_rate != null ? baseTh.tight_base_rate : 3.5, easing_cpi: baseTh.easing_cpi != null ? baseTh.easing_cpi : 2.5 },
          benefits: [], notes: textOrNull(q('#mc-note').value),
        };
        const st = store(); st.state.settings.macro = macro; st.save('macro');
        closeSheet(true);
        toast(`금리·물가 저장 · ${REGIME_LABEL[regimeOf(macro)]}`);
      });
    },
  });
}

// ── 설정 ───────────────────────────────
function notifyPermText(perm) { return notifyStatusText(perm); }
function storageUsageText() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || '';
    const bytes = new Blob([raw]).size;
    const pct = Math.min(100, Math.round((bytes / (5 * 1024 * 1024)) * 100));
    const size = bytes < 0.1 * 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / (1024 * 1024)).toFixed(2)}MB`;
    return `${size} / 약 5MB (${pct}%)`;
  } catch (e) { return '확인하지 못했어요'; }
}
// ── Supabase 무료 실시간 2인 동기화 (v1.2.13) ───────────────────────────────
function syncEngineRef() {
  try { return (window.__rakhome && window.__rakhome.sync) || null; } catch (e) { return null; }
}
export function supaStatusInfo(connected, status) {
  if (!connected) return { label: '연결 안 함', cls: 'tone-muted', hint: '지금은 이 기기에만 저장돼요.' };
  const st = (status && status.state) || 'connecting';
  if (st === 'synced') return { label: '동기화됨', cls: 'tone-ok', hint: '' };
  if (st === 'syncing' || st === 'connecting') return { label: '동기화 중…', cls: 'tone-muted', hint: '' };
  if (st === 'auth-required') return { label: '다시 로그인 필요', cls: 'tone-danger', hint: '연결 해제 후 다시 로그인해 주세요.' };
  if (st === 'offline') return { label: '오프라인', cls: 'tone-muted', hint: '연결되면 자동으로 동기화돼요.' };
  if (st === 'error') return { label: '오류', cls: 'tone-danger', hint: (status && status.message) || '잠시 후 다시 시도해 주세요.' };
  return { label: '연결됨', cls: 'tone-ok', hint: '' };
}
export function supaSyncedLabel(status) {
  const iso = status && status.lastSyncedAt;
  if (!iso) return '';
  try {
    const k = new Date(new Date(iso).getTime() + 9 * 3600e3);
    const hh = String(k.getUTCHours()).padStart(2, '0');
    const mm = String(k.getUTCMinutes()).padStart(2, '0');
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const sameDay = k.toISOString().slice(0, 10) === today;
    return sameDay ? `${hh}:${mm}` : `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${hh}:${mm}`;
  } catch (e) { return ''; }
}
export function supabaseCardHTML(s) {
  const cfg = (s && s.supabase) || {};
  const eng = syncEngineRef();
  const status = eng ? eng.getStatus() : { state: 'off' };
  const connected = !!cfg.connected;
  const info = supaStatusInfo(connected, status);
  const syncedAt = connected ? supaSyncedLabel(status) : '';
  const hint = info.hint || (syncedAt ? `마지막 동기화 ${syncedAt}` : '');
  const loginBlock = `
    <div class="small muted">지금은 이 기기에만 저장돼요. 아래에 무료 Supabase 프로젝트의 주소·공개 키와 로그인 정보를 넣으면 두 분 폰이 같은 내용을 실시간으로 주고받아요.</div>
    <div class="form-grid">
      <div class="field full"><label for="set-supa-url">Supabase 주소</label><input class="input" id="set-supa-url" value="${esc(cfg.url || '')}" placeholder="https://xxxx.supabase.co" autocomplete="off"></div>
      <div class="field full"><label for="set-supa-key">공개 키 (publishable / anon)</label><input class="input" id="set-supa-key" value="${esc(cfg.anon_key || '')}" placeholder="sb_publishable_… 또는 eyJ…" autocomplete="off"></div>
      <div class="field full"><label for="set-supa-email">이메일</label><input class="input" id="set-supa-email" type="email" value="${esc(cfg.email || '')}" placeholder="로그인 이메일" autocomplete="off"></div>
      <div class="field full"><label for="set-supa-pw">비밀번호</label><input class="input" id="set-supa-pw" type="password" value="" placeholder="로그인 비밀번호" autocomplete="new-password"></div>
    </div>
    <div class="row wrap" style="gap:6px"><button class="btn ghost sq" type="button" data-supa-test>연결 확인</button><button class="btn primary sq" type="button" data-supa-login>로그인 · 동기화 시작</button><span class="small muted" id="supa-test-msg"></span></div>
    <div class="tiny muted">한 번 로그인하면 이 기기에서는 로그인이 유지돼요. 주소·키·비밀번호는 이 기기 안에만 저장돼요.</div>`;
  const connectedBlock = `
    <div class="small muted">${esc(cfg.email || '')} 계정으로 연결됨 · 이 기기 데이터와 서버를 자동으로 맞춰요.</div>
    <div class="row wrap" style="gap:6px">
      <button class="btn soft sq" type="button" data-supa-sync>지금 바로 동기화</button>
      <button class="btn ghost sq" type="button" data-supa-off>연결 해제 (로컬로 돌아가기)</button>
    </div>
    <div class="tiny muted" id="supa-sync-msg"></div>`;
  return `<details class="card tight set-card" id="set-supa-card">
        <summary class="set-title" style="cursor:pointer;min-height:44px;display:flex;align-items:center">Supabase 둘 다 같이 쓰기 (실시간 동기화)</summary>
        <div class="row between"><span class="small bold">동기화 상태</span><span class="badge ${info.cls}" id="supa-status">${esc(connected ? info.label : '연결 안 함')}</span></div>
        <div class="tiny muted" id="supa-hint">${esc(hint)}</div>
        ${connected ? connectedBlock : loginBlock}
      </details>`;
}
function refreshSupaDom(sheet) {
  try {
    const card = sheet && sheet.querySelector('#set-supa-card');
    if (!card) return;
    const cfg = (store().state.settings && store().state.settings.supabase) || {};
    const eng = syncEngineRef();
    const status = eng ? eng.getStatus() : { state: 'off' };
    const info = supaStatusInfo(!!cfg.connected, status);
    const badge = card.querySelector('#supa-status');
    if (badge) { badge.textContent = cfg.connected ? info.label : '연결 안 함'; badge.className = `badge ${info.cls}`; }
    const hint = card.querySelector('#supa-hint');
    if (hint) hint.textContent = info.hint || (cfg.connected && supaSyncedLabel(status) ? `마지막 동기화 ${supaSyncedLabel(status)}` : '');
  } catch (e) {}
}
function openSupaChoiceSheet(eng, onDone) {
  const html = `<div class="stack">
    <div class="small muted">서버에도 내용이 있고 이 기기에도 내용이 있어요. 어떻게 맞출까요?</div>
    <button type="button" class="card tight" data-supa-choice="merge" style="text-align:left"><div class="bold">둘 다 합치기</div><div class="tiny muted">양쪽의 일정·내역을 합쳐요. 같은 항목을 둘 다 바꿨으면 이 기기 내용을 우선해요.</div></button>
    <button type="button" class="card tight" data-supa-choice="remote" style="text-align:left"><div class="bold">서버 내용으로 맞추기</div><div class="tiny muted">두 번째 폰이라면 이걸 고르세요. 이 기기의 내용은 서버 내용으로 바뀌어요.</div></button>
    <button type="button" class="card tight" data-supa-choice="local" style="text-align:left"><div class="bold">이 기기 내용을 서버로 올리기</div><div class="tiny muted">먼저 쓰던 폰이라면 이걸 고르세요. 서버 내용은 이 기기 내용으로 바뀌어요.</div></button>
  </div>`;
  openSheet({
    title: '동기화 방향 선택', html, wide: true, nested: true,
    onMount(sh) {
      sh.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-supa-choice]');
        if (!b) return;
        sh.querySelectorAll('[data-supa-choice]').forEach(x => { x.disabled = true; });
        const res = await eng.resolveInitial(b.dataset.supaChoice);
        if (!res.ok) { toast(res.message || '맞추지 못했어요'); sh.querySelectorAll('[data-supa-choice]').forEach(x => { x.disabled = false; }); return; }
        closeSheet();
        try { onDone && onDone(); } catch (err) {}
        toast('동기화를 시작했어요');
      });
    },
  });
}
export function openSettingsSheet(ctx) {
  let includeSensitive = false;
  const renderBody = (sheet) => {
    const st = store().state;
    const s = st.settings, p = st.profile;
    const sel = (v, cur) => String(cur) === String(v) ? ' selected' : '';
    const html = `<div class="stack">
      <div class="card set-card">
        <div class="set-title">테마 · 색</div>
        <div class="seg" role="group" aria-label="테마">
          <button type="button" class="${s.theme === 'light' ? 'active' : ''}" data-set-theme="light">☀️ 라이트</button>
          <button type="button" class="${s.theme === 'dark' ? 'active' : ''}" data-set-theme="dark">🌙 다크</button>
          <button type="button" class="${s.theme === 'system' ? 'active' : ''}" data-set-theme="system">🖥️ 시스템</button>
        </div>
        <div class="seg" role="group" aria-label="포인트 색">
          <button type="button" class="${s.accent !== 'emerald' ? 'active' : ''}" data-set-accent="coral">코랄</button>
          <button type="button" class="${s.accent === 'emerald' ? 'active' : ''}" data-set-accent="emerald">에메랄드</button>
        </div>
        <div class="set-row"><span class="small bold">달력 시작</span>
          <div class="seg" style="flex:0 0 150px" role="group" aria-label="달력 시작 요일">
            <button type="button" class="${s.week_start !== 'mon' ? 'active' : ''}" data-set-week-start="sun">일요일</button>
            <button type="button" class="${s.week_start === 'mon' ? 'active' : ''}" data-set-week-start="mon">월요일</button>
          </div>
        </div>
      </div>

      <div class="card set-card">
        <div class="set-title">이름 · 사진</div>
        <div class="person-row">
          <div class="avatar lg" aria-hidden="true">${p.me_photo ? `<img src="${esc(p.me_photo)}" alt="">` : esc(memberInitial(p, 'me'))}</div>
          <div class="field grow" style="min-width:0"><label for="set-name-me">이름 1</label><input class="input" id="set-name-me" value="${esc(p.display_name_me || '')}" placeholder="예: 이름"></div>
          <button class="btn ghost sq" type="button" data-set-pick="me" style="flex:none">${esc(memberName(p, 'me'))} 사진</button>
        </div>
        <div class="person-row">
          <div class="avatar lg" aria-hidden="true">${p.wife_photo ? `<img src="${esc(p.wife_photo)}" alt="">` : esc(memberInitial(p, 'wife'))}</div>
          <div class="field grow" style="min-width:0"><label for="set-name-wife">이름 2</label><input class="input" id="set-name-wife" value="${esc(p.display_name_wife || '')}" placeholder="예: 이름"></div>
          <button class="btn ghost sq" type="button" data-set-pick="wife" style="flex:none">${esc(memberName(p, 'wife'))} 사진</button>
        </div>
        <input type="file" id="set-file-me" accept="image/*" class="hidden"><input type="file" id="set-file-wife" accept="image/*" class="hidden"><input type="file" id="set-file-cover" accept="image/*" class="hidden">
        <div class="row mt4" style="gap:6px"><button class="btn ghost sq" type="button" data-set-pick="cover">커버 사진 ${p.cover_photo ? '변경' : '추가'}</button>${p.cover_photo ? '<button class="btn ghost sq" type="button" data-set-clear="cover">제거</button>' : ''}<span class="tiny muted">이 기기에만</span></div>
      </div>

      <div class="card set-card">
        <div class="set-title">기본 정보</div>
        <div class="form-grid">
          <div class="field full"><label for="set-stage">자녀 계획</label><select class="input" id="set-stage">${Object.entries(STAGE_LABEL).map(([v, l]) => `<option value="${v}"${sel(v, p.child_stage)}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="set-edd">출산예정일</label>${dateInputHTML('set-edd', p.expected_due_date || '', { label: '출산예정일' })}</div>
          <div class="field"><label for="set-me-birth">${esc(memberName(p, 'me'))} 생년월일</label>${dateInputHTML('set-me-birth', p.me_birth_date || '', { label: memberName(p, 'me') + ' 생년월일' })}</div>
          <div class="field"><label for="set-wife-birth">${esc(memberName(p, 'wife'))} 생년월일</label>${dateInputHTML('set-wife-birth', p.wife_birth_date || '', { label: memberName(p, 'wife') + ' 생년월일' })}</div>
          <div class="field"><label for="set-work-me">${esc(memberName(p, 'me'))} 근무</label><select class="input" id="set-work-me">${Object.entries(WORK_LABEL).map(([v, l]) => `<option value="${v}"${sel(v, p.work_status_me)}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="set-work-wife">${esc(memberName(p, 'wife'))} 근무</label><select class="input" id="set-work-wife">${Object.entries(WORK_LABEL).map(([v, l]) => `<option value="${v}"${sel(v, p.work_status_wife)}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="set-housing">사는 집</label><select class="input" id="set-housing">${Object.entries(HOUSING_LABEL).map(([v, l]) => `<option value="${v}"${sel(v, p.housing_type)}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="set-hplan">이사 계획</label><select class="input" id="set-hplan"><option value=""${!p.housing_plan ? ' selected' : ''}>미정</option><option value="stay"${p.housing_plan === 'stay' ? ' selected' : ''}>지금 집 유지</option><option value="independent"${p.housing_plan === 'independent' ? ' selected' : ''}>독립·분가</option><option value="jeonse_move"${p.housing_plan === 'jeonse_move' ? ' selected' : ''}>전세 이사</option><option value="purchase"${p.housing_plan === 'purchase' ? ' selected' : ''}>매매</option></select></div>
          <div class="field"><label for="set-hreserve">이사 예비비 (월)</label><input class="input" id="set-hreserve" inputmode="numeric" data-money value="${p.transition_reserve_monthly != null ? Number(p.transition_reserve_monthly).toLocaleString('ko-KR') : ''}" placeholder="비워 두면 안 씀"></div>
          <div class="field"><label for="set-btarget">출산 준비 목표</label><input class="input" id="set-btarget" inputmode="numeric" data-money value="${p.birth_reserve_target != null ? Number(p.birth_reserve_target).toLocaleString('ko-KR') : ''}" placeholder="예: 검사·용품·조리원"></div>
          <div class="field"><label for="set-bsaved">출산 준비 모은 돈</label><input class="input" id="set-bsaved" inputmode="numeric" data-money value="${p.birth_reserve_saved != null ? Number(p.birth_reserve_saved).toLocaleString('ko-KR') : ''}" placeholder="원"></div>
          <div class="field"><label for="set-region">거주 지역</label><input class="input" id="set-region" value="${esc(p.region || '')}" placeholder="예: 경기도 ○○시"></div>
          <div class="field"><label for="set-gecko">게코 사육장</label><select class="input" id="set-gecko"><option value="paper"${sel('paper', p.gecko_enclosure_type)}>일반(키친타올)</option><option value="bioactive"${sel('bioactive', p.gecko_enclosure_type)}>자연형(바이오액티브)</option></select></div>
          <div class="field full"><label for="set-family-note">비공개 메모</label><input class="input" id="set-family-note" value="${esc(p.family_note || '')}" placeholder="집 관련 참고 메모"></div>
        </div>
        <div class="row" style="justify-content:flex-end"><button class="btn primary sq" type="button" data-set-save-profile>저장</button></div>
      </div>

      <div class="card set-card" id="set-budget-card">
        <div class="row between">
          <div>
            <div class="set-title">생활비 · 예비비</div>
            <div class="tiny muted">생활비 ${esc(fmtWon(s.living_budget || 0))} · 관리비 ${esc(fmtWon(s.housing_budget || 0))} · 의료비 예비비 ${esc(fmtWon(s.buffer_target || 0))} · 이사 예비비 ${esc(fmtWon(p.transition_reserve_monthly || 0))}</div>
          </div>
          <button class="btn soft sq" type="button" data-act="open-budget-edit">예산 수정 ›</button>
        </div>
      </div>

      <div class="card tight set-card">
        <div class="row between">
          ${(() => {
            const mm = getMacro(st), rg = regimeOf(mm), auto = getLatestMacro();
            const manual = hasManualMacro(st);
            const stamp = macroAutoStamp(auto);
            const parts = [];
            if (manual) parts.push('직접 입력');
            else if (stamp) parts.push(`자동 갱신 · ${stamp}`);
            parts.push(rg === 'unknown' ? '아직 안 넣었어요' : REGIME_LABEL[rg]);
            if (rg !== 'unknown' && mm.as_of) parts.push(mm.as_of);
            return `<div><div class="set-title">금리 · 물가</div><div class="tiny muted">${esc(parts.join(' · '))}</div></div>`;
          })()}
          <button class="btn ghost sq" type="button" data-act="open-macro">입력</button>
        </div>
      </div>

      <div class="card set-card">
        <div class="row between"><div class="set-title">앱 잠금</div><span class="badge ${s.pin_hash ? 'tone-ok' : 'tone-muted'}">${s.pin_hash ? '잠금 켜짐' : '잠금 꺼짐'}</span></div>
        <div class="row" style="gap:6px"><input class="input grow" id="set-pin" inputmode="numeric" maxlength="4" placeholder="4자리 숫자" type="password" autocomplete="off"><button class="btn soft sq" type="button" data-set-pin>${s.pin_hash ? '변경' : '켜기'}</button>${s.pin_hash ? '<button class="btn ghost sq" type="button" data-set-pin-off>끄기</button>' : ''}</div>
      </div>

      <div class="card set-card">
        <div class="row between"><div class="set-title">알림<span class="tiny muted" data-notify-limit style="margin-left:6px;font-weight:400">7일 이상 앱을 안 열면 알림 예약이 끊겨요</span></div><span class="small muted" id="set-notify-status" data-notify-platform="${notifyPlatform()}">${esc(notifyStatusText(notifyPermissionStatus()))}</span></div>
        <div class="row wrap" style="gap:6px"><button class="btn ghost sq" type="button" data-set-notify>알림 켜기</button><button class="btn ghost sq" type="button" data-set-notify-test>테스트 알림</button></div>
        <div class="notify-prefs">
          ${NOTIFY_PREF_META.map(m => `<label class="notify-pref"><input type="checkbox" data-notify-pref="${m.key}" ${notifyPrefs(st)[m.key] ? 'checked' : ''}><span class="np-label"><span class="np-name">${esc(m.label)}</span><span class="np-hint">${esc(m.hint)}</span></span></label>`).join('')}
        </div>
      </div>

      <div class="card set-card" id="set-backup-card">
        <div class="set-title">백업 · 불러오기</div>
        <label class="row small bold" style="gap:6px;min-height:44px"><input type="checkbox" id="set-include-sensitive" ${includeSensitive ? 'checked' : ''} style="width:20px;height:20px"> 비공개 메모 포함해서 내보내기</label>
        <div class="row wrap" style="gap:6px">
          <button class="btn soft sq" type="button" data-set-export>백업 파일 내보내기</button>
          <select class="input grow" id="set-import-mode" style="min-width:110px"><option value="merge" selected>빈 칸만 채우기</option><option value="replace">전체 바꾸기</option></select>
          <button class="btn primary sq" type="button" data-set-import>파일 고르기</button>
        </div>
        <div class="import-hint" id="set-import-hint" role="status" aria-live="polite">${esc(importModeHint('merge'))}</div>
        <div class="tiny muted">처음에 받은 데이터 파일(JSON)을 고르면 초기값이 한 번에 채워져요.</div>
        <div class="tiny muted" data-storage-usage>저장 공간 사용량 ${esc(storageUsageText())}</div>
        <input type="file" id="set-import-file" accept="*/*" class="hidden">
        <hr class="divider">
        <button class="btn danger sq" type="button" data-set-reset>삭제하고 빈 화면으로 초기화</button>
      </div>

      ${supabaseCardHTML(s)}

      <div class="card tight center tiny muted">락홈 v${esc(APP_VERSION)} · 이 기기에 저장${s.supabase.connected ? ' · Supabase 동기화 켜짐' : ' · Supabase 연결 안 함'} · 비밀번호·카드번호 저장 안 함</div>
    </div>`;
    sheet.querySelector('.sheet-body').innerHTML = html;
  };

  openSheet({
    title: '⚙ 설정', html: '', wide: true,
    onMount(sheet) {
      renderBody(sheet);
      const q = s => sheet.querySelector(s);
      const reopenSupa = () => { renderBody(sheet); const d = sheet.querySelector('#set-supa-card'); if (d) { d.open = true; try { d.scrollIntoView({ block: 'nearest' }); } catch (e) {} } };
      const syncEng = syncEngineRef();
      let unsubSync = null;
      if (syncEng) unsubSync = syncEng.subscribe(() => {
        if (!document.body.contains(sheet)) { try { unsubSync && unsubSync(); } catch (e) {} unsubSync = null; return; }
        refreshSupaDom(sheet);
      });
      installNotifyHook((status) => {
        const el = q('#set-notify-status'); if (el) el.textContent = notifyStatusText(status);
        if (status === 'granted') { syncReminders(store().state); toast('알림을 켰어요'); }
      });
      // 폰 알림 설정 화면에서 돌아왔을 때 상태를 다시 읽어 표시
      const onNotifyFocus = () => {
        if (!document.body.contains(sheet)) { window.removeEventListener('focus', onNotifyFocus); return; }
        const perm = notifyPermissionStatus();
        const el = q('#set-notify-status'); if (el) el.textContent = notifyStatusText(perm);
        if (perm === 'granted') syncReminders(store().state);
      };
      window.addEventListener('focus', onNotifyFocus);
      const st = () => store();
      sheet.addEventListener('click', async (e) => {
        const t = e.target;
        const th = t.closest('[data-set-theme]');
        if (th) { st().state.settings.theme = th.dataset.setTheme; st().save('theme'); window.__rakhome.applyTheme(); window.__rakhome.refreshThemeFromSettings(); renderBody(sheet); return; }
        const ac = t.closest('[data-set-accent]');
        if (ac) { st().state.settings.accent = ac.dataset.setAccent; st().save('accent'); window.__rakhome.applyTheme(); window.__rakhome.refreshThemeFromSettings(); renderBody(sheet); return; }
        const ws = t.closest('[data-set-week-start]');
        if (ws) { st().state.settings.week_start = ws.dataset.setWeekStart === 'mon' ? 'mon' : 'sun'; st().save('week-start'); renderBody(sheet); toast(`달력 시작: ${st().state.settings.week_start === 'mon' ? '월요일' : '일요일'}`); return; }
        const pick = t.closest('[data-set-pick]');
        if (pick) { const k = pick.dataset.setPick; q(k === 'cover' ? '#set-file-cover' : k === 'me' ? '#set-file-me' : '#set-file-wife').click(); return; }
        const clr = t.closest('[data-set-clear]');
        if (clr) { st().state.profile.cover_photo = null; st().save('cover-clear'); renderBody(sheet); return; }
        if (t.closest('[data-set-save-profile]')) {
          const s = st().state; const p = s.profile;
          const stage = q('#set-stage').value;
          const edd = textOrNull(q('#set-edd').value);
          if (stage === 'pregnant' && !edd) { toast('임신 중이면 출산예정일(EDD)을 입력해 주세요'); return; }
          p.child_stage = stage; p.expected_due_date = stage === 'pregnant' ? edd : null;
          p.me_birth_date = textOrNull(q('#set-me-birth').value); p.wife_birth_date = textOrNull(q('#set-wife-birth').value);
          p.work_status_me = q('#set-work-me').value; p.work_status_wife = q('#set-work-wife').value;
          p.housing_type = q('#set-housing').value; p.housing_plan = textOrNull(q('#set-hplan').value);
          p.transition_reserve_monthly = numOrNull(q('#set-hreserve').value);
          p.birth_reserve_target = numOrNull(q('#set-btarget').value); p.birth_reserve_saved = numOrNull(q('#set-bsaved').value);
          p.region = textOrNull(q('#set-region').value);
          p.gecko_enclosure_type = q('#set-gecko').value;
          p.family_note = textOrNull(q('#set-family-note').value);
          p.display_name_me = textOrNull(q('#set-name-me').value); p.display_name_wife = textOrNull(q('#set-name-wife').value);
          if (p.region && !s.benefit_profile.region) {
            // 지역 표기 정규화: 입력한 시/군을 혜택 데이터(regions)의 지역명과 일치시켜 선택
            const opts = (getBenefitsData(st().state).regions || ['전국', '경기도']);
            const hit = opts.find(o => o !== '전국' && p.region.startsWith(o)) || (p.region.includes('경기도') ? '경기도' : '');
            if (hit) s.benefit_profile.region = hit;
          }
          st().save('profile'); renderBody(sheet); toast('프로필을 저장했어요');
          return;
        }
        if (t.closest('[data-set-pin]')) {
          const pin = q('#set-pin').value;
          if (!/^\d{4}$/.test(pin)) { toast('4자리 숫자를 입력해 주세요'); return; }
          const hash = await sha256Hex(pin + '|rakhome');
          st().state.settings.pin_hash = hash; sessionStorage.setItem('rakhome_unlocked', hash.slice(0, 16));
          st().save('pin'); renderBody(sheet); toast('PIN 잠금을 설정했어요');
          return;
        }
        if (t.closest('[data-set-pin-off]')) {
          st().state.settings.pin_hash = null; sessionStorage.removeItem('rakhome_unlocked'); st().save('pin-off'); renderBody(sheet); toast('잠금을 껐어요');
          return;
        }
        if (t.closest('[data-set-notify]')) {
          const perm = await requestNotifyPermission();
          const el = q('#set-notify-status'); if (el) el.textContent = notifyStatusText(perm);
          if (perm === 'granted') { syncReminders(st().state); sendTestNotification(); toast('알림을 켰어요'); }
          else if (perm === 'denied') toast('알림이 꺼져 있어요 — 폰 설정에서 켜 주세요');
          return;
        }
        if (t.closest('[data-set-notify-test]')) {
          const perm = notifyPermissionStatus();
          if (perm !== 'granted') { toast(notifyStatusText(perm)); return; }
          if (sendTestNotification()) toast('테스트 알림을 보냈어요'); else toast('알림을 보내지 못했어요');
          return;
        }
        if (t.closest('[data-set-export]')) {
          const payload = st().exportPayload({ includeSensitive });
          const res = downloadText(`rakhome_backup_${todayKST()}.json`, JSON.stringify(payload, null, 2));
          if (res && res.android) toast(res.ok ? (res.message || '백업 파일을 내보냈어요') : '백업 파일을 저장하지 못했어요');
          else toast('백업 파일을 내보냈어요');
          return;
        }
        if (t.closest('[data-set-import]')) { q('#set-import-file').click(); return; }
        const testBtn = t.closest('[data-supa-test]');
        if (testBtn) {
          const url = q('#set-supa-url').value.trim(), key = q('#set-supa-key').value.trim();
          if (!url || !key) { toast('주소와 공개 키를 입력해 주세요'); return; }
          const msg = q('#supa-test-msg'); msg.textContent = '확인 중…';
          const res = await Supa.testConnection(url, key);
          msg.textContent = res.ok ? '연결 성공' : `실패: ${res.message || res.status}`;
          return;
        }
        if (t.closest('[data-supa-login]')) {
          const url = q('#set-supa-url').value.trim(), key = q('#set-supa-key').value.trim();
          const email = q('#set-supa-email').value.trim(), pw = q('#set-supa-pw').value;
          if (!url || !key) { toast('주소와 공개 키를 입력해 주세요'); return; }
          if (!email || !pw) { toast('이메일과 비밀번호를 입력해 주세요'); return; }
          const eng = syncEngineRef();
          if (!eng) { toast('동기화 엔진을 불러오지 못했어요'); return; }
          const msg = q('#supa-test-msg'); if (msg) msg.textContent = '로그인 중…';
          const res = await eng.connect({ url, anonKey: key, email, password: pw });
          if (!res.ok) { if (msg) msg.textContent = `실패: ${res.message || ''}`; toast(res.message || '연결하지 못했어요'); return; }
          if (res.mode === 'needs-choice') { openSupaChoiceSheet(eng, reopenSupa); return; }
          reopenSupa();
          toast(res.mode === 'downloaded' ? '서버 내용을 가져왔어요' : res.mode === 'uploaded' ? '이 기기 내용을 서버에 올렸어요' : '동기화를 시작했어요');
          return;
        }
        if (t.closest('[data-supa-sync]')) {
          const eng = syncEngineRef();
          if (!eng) { toast('동기화 엔진을 불러오지 못했어요'); return; }
          const msg = q('#supa-sync-msg'); if (msg) msg.textContent = '동기화 중…';
          const res = await eng.syncNow();
          if (msg) msg.textContent = res.ok ? '동기화했어요' : (res.message || '동기화하지 못했어요');
          toast(res.ok ? '지금 바로 동기화했어요' : (res.message || '동기화하지 못했어요'));
          refreshSupaDom(sheet);
          return;
        }
        if (t.closest('[data-supa-off]')) {
          confirmSheet({ title: '연결 해제', lines: ['자동 동기화만 멈추고 이 기기의 락홈 데이터는 그대로 남아요.', '다시 쓰려면 같은 주소·키·이메일로 로그인하면 돼요.'], confirmText: '연결 해제', tone: 'danger', onConfirm: async () => {
            const eng = syncEngineRef(); if (eng) await eng.disconnect();
            toast('연결을 해제했어요 — 이 기기에만 저장해요');
          } });
          return;
        }
        if (t.closest('[data-set-reset]')) {
          confirmSheet({ title: '모든 데이터 지우고 처음부터', lines: ['이 기기의 모든 락홈 데이터가 지워져요. 되돌릴 수 없어요.'], confirmText: '초기화', tone: 'danger', onConfirm: () => { st().reset(); window.__rakhome.applyTheme(); closeSheet(true); toast('초기화했어요'); } });
        }
      });
      sheet.addEventListener('change', async (e) => {
        const f = e.target;
        if (f.id === 'set-include-sensitive') { includeSensitive = f.checked; return; }
        if (f.id === 'set-import-mode') {
          const hint = q('#set-import-hint');
          if (hint) hint.textContent = importModeHint(f.value);
          return;
        }
        if (f.dataset && f.dataset.notifyPref) {
          const key = f.dataset.notifyPref;
          st().state.settings.notify_prefs = { ...notifyPrefs(st().state), [key]: !!f.checked };
          st().save('notify-prefs');
          syncReminders(st().state);
          return;
        }
        if (f.id === 'set-import-file' && f.files && f.files[0]) {
          // 전체 파일 고르기(*/*) — 내용을 먼저 검증하고, 기본은 비파괴 '빈 칸만 채우기'
          const file = f.files[0];
          const mode = q('#set-import-mode').value;
          try {
            const txt = await readFileText(file);
            let obj;
            try { obj = JSON.parse(txt); }
            catch (pe) { toast('JSON 파일을 읽지 못했어요. 락홈 백업 파일인지 확인해 주세요'); return; }
            if (!obj || typeof obj !== 'object' || Array.isArray(obj) || (!obj.state && !obj.data && !obj.schema)) {
              toast('락홈 백업 파일이 아니에요'); return;
            }
            if (mode === 'replace') {
              confirmSheet({
                title: '전체 바꾸기',
                lines: ['지금 기기의 락홈 데이터를 모두 지우고 이 파일로 바꿔요.', '바꾸기 전 상태는 자동으로 한 번 따로 보관해요.'],
                confirmText: '전체 바꾸기', tone: 'danger',
                onConfirm: () => {
                  st().importPayload(obj, { mode: 'replace' });
                  window.__rakhome.applyTheme(); window.__rakhome.refreshThemeFromSettings();
                  toast('파일을 불러왔어요');
                },
              });
              return;
            }
            st().importPayload(obj, { mode: 'merge' });
            window.__rakhome.applyTheme(); window.__rakhome.refreshThemeFromSettings();
            closeSheet(true);
            toast('빈 칸을 채웠어요');
          } catch (err) { toast('JSON을 읽지 못했어요: ' + (err.message || '')); }
          finally { try { f.value = ''; } catch (e2) {} }
          return;
        }
        if (f.id === 'set-file-me' || f.id === 'set-file-wife' || f.id === 'set-file-cover') {
          if (!f.files || !f.files[0]) return;
          const file = f.files[0];
          f.value = '';
          if (!isLikelyImageFile(file)) { toast('사진 파일만 넣을 수 있어요'); return; }
          try {
            const dataUrl = f.id === 'set-file-cover'
              ? await processImageCover(file, 720, 720, 0.82)
              : await processImageSquare(file, 512, 0.8);
            const s = st().state;
            const field = f.id === 'set-file-me' ? 'me_photo' : f.id === 'set-file-wife' ? 'wife_photo' : 'cover_photo';
            const prev = s.profile[field];
            s.profile[field] = dataUrl;
            const ok = st().save('photo');
            if (!ok) {
              // 저장 공간(쿼터) 초과 — 사진 변경 되돌리고 시트 유지
              s.profile[field] = prev;
              st().emit('photo-rollback');
              toast('저장 공간이 부족해요. 오래된 사진이나 백업을 정리해 주세요.');
              return;
            }
            window.__rakhome.refreshThemeFromSettings(); renderBody(sheet); toast('사진을 저장했어요');
          } catch (err) { console.warn('[rakhome] photo', err); toast(photoErrorMessage(err)); }
        }
      });
    },
  });
}

// ── 홈 위젯 미리보기 & 구성 ───────────────────────────────
export function openWidgetsSheet(ctx) {
  let style = 'transparent';
  const snap = () => buildWidgetSnapshot(store().state);
  const previewHTML = () => {
    const s = snap();
    const up = s.widgets.upcoming_4x2, bg = s.widgets.budget_2x2, dd = s.widgets.dday_2x2, mo = s.widgets.month_4x4;
    const wcls = `widget-preview w-${style}`;
    const w = (extra = '') => style === 'dark' ? wcls : style === 'light' ? wcls : wcls;
    return `<div class="stack wg-keep">
      <div class="card soft tight small wg-keep">지금 데이터로 미리 보여줘요. <b>안드로이드 앱</b>은 <b>홈 화면 길게 누르기 → 위젯 → '락홈' 검색</b>으로 놓을 수 있어요. 아이폰은 단축어 앱에서 이 파일을 받아 표시할 수 있어요.</div>
      <div class="row wrap between" style="gap:6px"><div class="seg" style="max-width:300px;width:100%"><button type="button" class="${style === 'transparent' ? 'active' : ''}" data-wg-style="transparent">투명</button><button type="button" class="${style === 'light' ? 'active' : ''}" data-wg-style="light">라이트</button><button type="button" class="${style === 'dark' ? 'active' : ''}" data-wg-style="dark">다크</button></div><button class="btn primary sq" type="button" data-wg-export>위젯 파일 내보내기</button></div>
      <div class="small bold muted wg-keep">① 4×2 다가오는 4일 일정 + 오늘 지출·남은 생활비 + 빠른 입력</div>
      <div class="${w()}" data-widget="upcoming_4x2">
        <div class="row between"><b style="font-size:13.5px">${esc(up.title)}</b><span class="widget-sub">4×2</span></div>
        ${up.days.map(d => `<div class="widget-day"><b>${esc(d.label)}</b><span class="grow">${d.items.length ? d.items.map(i => esc(i.title)).join(' · ') : '<span class="widget-sub">일정 없음</span>'}${d.more ? ` <span class="widget-sub">+${d.more}</span>` : ''}</span></div>`).join('')}
        <div class="row between" style="margin-top:6px"><span class="widget-sub">오늘 지출 ${esc(fmtWon(up.today_spent))} · 남은 생활비 ${esc(fmtWon(up.remaining_living))}</span><span class="widget-chip">+ 빠른 입력</span></div>
      </div>
      <div class="wg-cols">
        <div class="wg-col"><div class="small bold muted wg-title">② 2×2 남은 생활비 · 예산</div>
          <div class="${w()} widget-2x2" data-widget="budget_2x2">
            <div><div class="widget-sub">${esc(bg.title)}</div><div class="widget-num">${esc(fmtWon(bg.remaining_living))}</div></div>
            <div><div class="progress"><i style="width:${Math.min(100, Math.max(0, bg.pct))}%"></i></div><div class="widget-sub" style="margin-top:4px"><span class="wg-line">예산 ${esc(fmtMan(bg.living_budget))} 중 ${bg.pct}% 사용</span><span class="wg-line">하루 ${esc(fmtMan(bg.per_day))} 가능</span></div></div>
          </div></div>
        <div class="wg-col"><div class="small bold muted wg-title">③ 2×2 임박 D-day</div>
          <div class="${w()} widget-2x2" data-widget="dday_2x2">
            <div><div class="widget-sub">${esc(dd.title)}</div></div>
            <div class="wg-dday-list">${dd.items.length ? dd.items.map(i => `<div class="wg-dday-row"><span class="wg-dday-title">${esc(i.title)}</span><span class="widget-chip">${esc(i.label || '')}</span></div>`).join('') : '<div class="widget-sub">임박 항목 없음</div>'}</div>
            <div class="widget-sub">${esc(s.generated_at)} 기준</div>
          </div></div>
      </div>
      <div class="small bold muted wg-title">④ 4×4 월간 달력 · 이번 주</div>
      <div class="${w()} widget-month" data-widget="month_4x4">
        <div class="wm-head-row"><div class="wm-head">${esc(mo.label)}</div>${mo.periodBadge ? `<span class="wm-period">${esc(mo.periodBadge)}</span>` : ''}</div>
        <div class="wm-grid">
          ${['일', '월', '화', '수', '목', '금', '토'].map((wd, i) => `<span class="wm-wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${wd}</span>`).join('')}
          ${mo.days.slice(0, (mo.rows || 6) * 7).map(dd => {
            const band = dd.span ? ` band${dd.span === 'cont' ? ' cont' : ''}${dd.owner ? ' o-' + esc(dd.owner) : ''}` : '';
            const l1 = dd.span
              ? `<em class="wm-chip wm-c1${band}${dd.chipText ? ' on' : ''}">${esc(dd.chipText || '')}</em>`
              : (dd.chipText ? `<em class="wm-chip wm-c1 on${dd.owner ? ' o-' + esc(dd.owner) : ''}">${esc(dd.chipText)}</em>` : '<em class="wm-chip wm-c1"></em>');
            const l2 = dd.chip2 ? `<em class="wm-chip wm-c2 on${dd.owner2 ? ' o-' + esc(dd.owner2) : ''}">${esc(dd.chip2)}</em>` : '';
            return `<span class="wm-day${dd.inMonth ? '' : ' out'}${dd.isToday ? ' today' : ''}${dd.isHoliday ? ' hol' : ''}${dd.isSun ? ' sun' : ''}${dd.isSat ? ' sat' : ''}${dd.span ? ' span ' + dd.span + ' o-' + esc(dd.owner || 'shared') : ''}"><b class="wm-num">${dd.d}</b>${l1}${l2}</span>`;
          }).join('')}
        </div>
        ${(mo.rows || 6) === 6 ? '' : (() => {
          const maxW = (mo.rows || 6) === 5 ? 2 : 5;
          const evs = mo.weekEvents.slice(0, maxW);
          const extra = Math.max(0, (mo.weekTotal || mo.weekEvents.length) - evs.length);
          const head = `<div class="wm-week-head">이번 주</div>`;
          if (!evs.length) return `${head}<div class="widget-sub">이번 주 일정이 없습니다</div>`;
          return `${head}${evs.map((ev, i) => `<div class="wm-ev"><span class="wm-ev-date">${esc(ev.dateLabel)}</span>${esc(ev.title)}${ev.time ? `<span class="wm-ev-time">${esc(ev.time)}</span>` : ''}${(i === evs.length - 1 && extra > 0) ? `<span class="wm-ev-more"> 외 ${extra}건</span>` : ''}</div>`).join('')}`;
        })()}
        <div class="row between" style="margin-top:6px"><span class="widget-sub">오늘 지출 ${esc(fmtWon(up.today_spent))} · 남은 생활비 ${esc(fmtWon(up.remaining_living))}</span><span class="widget-chip">+ 빠른 입력</span></div>
      </div>
      <div class="tiny muted wg-keep">테마는 위 미리보기 배경만 바꿔요. 위젯 색은 앱의 테마·포인트 색(코랄/에메랄드)을 따릅니다.</div>
    </div>`;
  };
  openSheet({
    title: '📱 홈 위젯 미리보기 & 구성', html: '', wide: true,
    onMount(sheet) {
      const paint = () => { sheet.querySelector('.sheet-body').innerHTML = previewHTML(); };
      paint();
      sheet.addEventListener('click', (e) => {
        const sb = e.target.closest('[data-wg-style]');
        if (sb) { style = sb.dataset.wgStyle; paint(); return; }
        if (e.target.closest('[data-wg-export]')) {
          downloadText('widget-snapshot.json', JSON.stringify(snap(), null, 2));
          toast('위젯 파일을 내보냈어요');
        }
      });
    },
  });
}

export const actions = {
  'open-search': (ds, el, e, ctx) => { openSearchSheet(ctx); },
  'open-budget-edit': () => { import('./tabs-assets.js').then(m => m.openBudgetEditSheet(store().state)); },
  'open-benefits': (ds, el, e, ctx) => { const st = store(); openBenefitsSheet(st.state, ctx); },
  'open-widgets': (ds, el, e, ctx) => { openWidgetsSheet(ctx); },
  'drawer-notes': () => openNotesSheet('home'),
  'drawer-clinic': () => openNotesSheet('clinic'),
  'drawer-gifts': () => openGiftsSheet(),
  'drawer-benefitlist': () => openRemindersSheet('benefit'),
  'drawer-season': () => openRemindersSheet('season'),
  'drawer-reminders': () => openRemindersSheet('admin'),
  'drawer-decisions': () => openDecisionsSheet(),
  'drawer-goals': () => openGoalsSheet(),
  'drawer-shopping': () => { closeSheet(true); if (window.__rakhome && window.__rakhome.store) { store().state.settings.care_filter = 'shopping'; store().save('care-filter'); window.__rakhome.store.emit('rerender'); } const ev = new CustomEvent('rakhome:tab', { detail: 'care' }); document.querySelector('.nav-btn[data-tab="care"]')?.click(); },
  'open-macro': () => openMacroSheet(),
  'open-media-diary': (ds, el, e, ctx) => openMediaDiarySheet(ctx),
  'open-baby-journal': () => { import('./baby.js').then(m => m.openBabyJournalSheet()); },
  'media-add': () => openMediaSheet(null),
  'media-edit': (ds) => openMediaSheet(ds.id),
  'media-filter': (ds) => { mediaFilterKind = ds.kind; mediaFilterStatus = ds.status || 'all'; openMediaDiarySheet(window.__rakhome.ctx || {}); },
};

// ── 📚 문화·게임·일기장 (미디어 다이어리) ───────────────────────────────
// 유형: 게임 / 책 / 시리즈(드라마·시리즈) / 영화 / 콘텐츠 / 일기 · 별점 0.5~5.0 · 장르 태그 · 취향 분석(별점 5건 이상)
// v1.2.2: 화면에 보이는 이름만 짧게(드라마·시리즈→시리즈, 진행 중→진행, 잠시 멈춤→보류). 저장되는 데이터 값(kind·status)은 그대로다.
export const MEDIA_KINDS = ['게임', '책', '드라마·시리즈', '영화', '콘텐츠', '일기'];
export const MEDIA_KIND_LABEL = { '드라마·시리즈': '시리즈' };
export const MEDIA_STATUS = ['진행 중', '완료', '잠시 멈춤', '위시'];
export const MEDIA_STATUS_LABEL = { '진행 중': '진행', '완료': '완료', '잠시 멈춤': '보류', '위시': '위시' };
export function mediaKindLabel(k) { return MEDIA_KIND_LABEL[k] || k; }
export function mediaStatusLabel(k) { return MEDIA_STATUS_LABEL[k] || k; }
export const MEDIA_OWNERS = [['me', '이름1'], ['wife', '이름2'], ['shared', '함께']];
export const MEDIA_TAGS = ['액션/RPG', '힐링', '스릴러/추리', '로맨스', 'SF/판타지', '드라마/일상', '다큐/교양', '자기계발', '코미디'];
export const MEDIA_RATINGS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
let mediaFilterKind = 'all';
let mediaFilterStatus = 'all';

// 별점 기록 ≥5건일 때만 취향 요약 활성화 (별점 0·미입력·위시 제외)
export function analyzeMediaTaste(entries, profile = null) {
  const rated = (entries || []).filter(e => typeof e.rating === 'number' && e.rating >= 0.5 && e.rating <= 5 && e.status !== '위시');
  const out = { ready: false, count: rated.length, need: 5 };
  if (rated.length < 5) return out;
  const avgOf = arr => Math.round((arr.reduce((a, x) => a + (typeof x === 'number' ? x : x.rating), 0) / arr.length) * 10) / 10;
  const group = (keyFn) => {
    const m = {};
    for (const e of rated) { const k = keyFn(e); if (!k) continue; (m[k] = m[k] || []).push(e.rating); }
    return Object.entries(m).map(([k, arr]) => ({ key: k, avg: avgOf(arr), n: arr.length })).sort((a, b) => b.avg - a.avg || b.n - a.n);
  };
  const tagAgg = {};
  for (const e of rated) for (const t of (e.tags || [])) (tagAgg[t] = tagAgg[t] || []).push(e.rating);
  const topTags = Object.entries(tagAgg).map(([tag, arr]) => ({ tag, avg: avgOf(arr), n: arr.length }))
    .sort((a, b) => (b.n >= 2) - (a.n >= 2) || b.avg - a.avg || b.n - a.n).slice(0, 3);
  const topWorks = rated.slice().sort((a, b) => b.rating - a.rating).slice(0, 3).map(e => ({ id: e.id, title: e.title, kind: e.kind, rating: e.rating }));
  const ownerTags = (owner) => {
    const s = new Set();
    for (const e of rated) if (e.rating >= 4 && (e.owner === owner || e.owner === 'shared')) for (const t of (e.tags || [])) s.add(t);
    return s;
  };
  const meSet = ownerTags('me'), wifeSet = ownerTags('wife');
  const coupleOverlap = Array.from(meSet).filter(t => wifeSet.has(t));
  out.ready = true;
  out.avg = avgOf(rated);
  out.byKind = group(e => e.kind);
  out.byOwner = group(e => (e.owner === 'shared' ? '함께' : memberName(profile, e.owner)));
  out.topTags = topTags;
  out.topWorks = topWorks;
  out.coupleOverlap = coupleOverlap;
  return out;
}

function mediaRatingText(r) { return typeof r === 'number' && r >= 0.5 ? `★ ${Number.isInteger(r) ? r.toFixed(1) : r}` : '별점 미입력'; }

export function openMediaDiarySheet(ctx) {
  const paint = (sheet) => {
    const st = store().state;
    const list = st.media_diary || [];
    const taste = analyzeMediaTaste(list, store().state.profile);
    const filtered = list.filter(e => (mediaFilterKind === 'all' || e.kind === mediaFilterKind) && (mediaFilterStatus === 'all' || e.status === mediaFilterStatus))
      .sort((a, b) => (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || ''));
    const tasteHtml = taste.ready ? `<div class="card soft tight">
        <div class="small bold">🎯 우리 취향 요약 <span class="tiny muted">(별점 ${taste.count}건 기준 · 평균 ${taste.avg})</span></div>
        <div class="row wrap mt4" style="gap:4px">${taste.byKind.slice(0, 6).map(x => `<span class="badge tone-muted">${esc(mediaKindLabel(x.key))} ${x.avg} <span class="tiny">(${x.n}건)</span></span>`).join('')}</div>
        <div class="row wrap mt4" style="gap:4px">${taste.byOwner.map(x => `<span class="badge tone-accent">${esc(x.key)} ${x.avg}</span>`).join('')}</div>
        <div class="tiny muted mt4">선호 태그 TOP3: ${taste.topTags.length ? taste.topTags.map(x => `<b>${esc(x.tag)}</b> ${x.avg}`).join(' · ') : '태그 기록 없음'}</div>
        <div class="tiny muted mt4">최고 평점 TOP3: ${taste.topWorks.map(x => `${esc(x.title)}(${x.rating})`).join(' · ')}</div>
        <div class="tiny muted mt4">부부 취향 겹침(둘 다 4.0↑): ${taste.coupleOverlap.length ? taste.coupleOverlap.map(esc).join(', ') : '아직 없음'}</div>
      </div>` : `<div class="card tight tiny muted md-taste-line">🎯 취향 분석: 별점 ${taste.count}/${taste.need}건 — ${taste.need}건부터 열림</div>`;
    const html = `<div class="stack md-keep">
      <div class="md-top">
        <div class="grow" style="min-width:0">${tasteHtml}</div>
        <button type="button" class="btn primary sq media-add-btn" data-act="media-add">+ 기록 추가</button>
      </div>
      <div class="chip-row chip-scroll media-chips" data-media-chips="kind">${['all', ...MEDIA_KINDS].map(k => `<button type="button" class="chip${mediaFilterKind === k ? ' active' : ''}" data-act="media-filter" data-kind="${esc(k)}" data-status="${esc(mediaFilterStatus)}">${k === 'all' ? '전체' : esc(mediaKindLabel(k))}</button>`).join('')}</div>
      <div class="chip-row chip-scroll media-chips" data-media-chips="status">${['all', ...MEDIA_STATUS].map(k => `<button type="button" class="chip${mediaFilterStatus === k ? ' active' : ''}" data-act="media-filter" data-kind="${esc(mediaFilterKind)}" data-status="${esc(k)}">${k === 'all' ? '전체' : esc(mediaStatusLabel(k))}</button>`).join('')}</div>
      <div class="stack">${filtered.map(e => `<button type="button" class="card tight" style="text-align:left;width:100%" data-act="media-edit" data-id="${esc(e.id)}">
        <div class="row between wrap" style="gap:6px"><span class="bold small">${esc(e.title)}</span><span class="row" style="gap:4px"><span class="badge tone-accent">${esc(mediaKindLabel(e.kind))}</span><span class="badge tone-muted">${esc((MEDIA_OWNERS.find(o => o[0] === e.owner) || [0, '함께'])[1])}</span><span class="badge tone-${e.status === '완료' ? 'ok' : e.status === '진행 중' ? 'accent' : 'muted'}">${esc(mediaStatusLabel(e.status))}</span></span></div>
        <div class="tiny muted mt4">${e.start_date ? '시작 ' + esc(e.start_date) : '시작일 —'}${e.end_date ? ' · 종료 ' + esc(e.end_date) : ''} · ${esc(mediaRatingText(e.rating))}${e.progress_note ? ' · ' + esc(e.progress_note) : ''}</div>
        ${(e.tags || []).length ? `<div class="row wrap mt4" style="gap:3px">${e.tags.map(t => `<span class="badge tone-muted">#${esc(t)}</span>`).join('')}</div>` : ''}
        ${e.review ? `<div class="tiny mt4" style="color:var(--text);white-space:pre-wrap">${esc(e.review.slice(0, 120))}${e.review.length > 120 ? '…' : ''}</div>` : ''}
      </button>`).join('') || '<div class="empty">기록이 없어요 — [+ 기록 추가]로 게임·책·시리즈·영화·일기를 남겨 보세요</div>'}</div>
      <div class="tiny muted">부부 공유 기록이에요. 별점 0.5~5.0(0.5 단위) · 장르 태그 · 후기·독서록·일기를 자유롭게 적을 수 있어요.</div>
    </div>`;
    sheet.querySelector('.sheet-body').innerHTML = html;
  };
  openSheet({
    title: '📚 문화·게임·일기장', html: '', wide: true, id: 'media-sheet',
    onMount(sheet) {
      paint(sheet);
      sheet.addEventListener('click', (ev) => {
        const k = ev.target.closest('[data-act="media-filter"]');
        if (k) { mediaFilterKind = k.dataset.kind; mediaFilterStatus = k.dataset.status || 'all'; paint(sheet); return; }
        const add = ev.target.closest('[data-act="media-add"]'); if (add) { openMediaSheet(null); return; }
        const ed = ev.target.closest('[data-act="media-edit"]'); if (ed) { openMediaSheet(ed.dataset.id); return; }
      });
    },
  });
}

function openMediaSheet(id) {
  let draft = null;
  let customTag = '';
  let tagOpen = false;
  const existing = id ? (store().state.media_diary || []).find(x => x.id === id) : null;
  draft = existing ? JSON.parse(JSON.stringify(existing)) : { id: null, kind: '게임', title: '', owner: 'shared', status: '진행 중', start_date: todayKST(), end_date: null, progress_note: null, rating: 0, tags: [], review: null, diary: null };
  draft.tags = Array.isArray(draft.tags) ? draft.tags : [];
  const allTags = () => Array.from(new Set([...MEDIA_TAGS, ...draft.tags]));
  const paint = (sheet) => {
    const isDiary = draft.kind === '일기';
    const html = `<div class="stack">
      <div class="form-grid">
        <div class="field"><label for="md-kind">유형</label><select class="input" id="md-kind">${MEDIA_KINDS.map(k => `<option value="${esc(k)}"${draft.kind === k ? ' selected' : ''}>${esc(mediaKindLabel(k))}</option>`).join('')}</select></div>
        <div class="field"><label for="md-status">상태</label><select class="input" id="md-status">${MEDIA_STATUS.map(k => `<option value="${esc(k)}"${draft.status === k ? ' selected' : ''}>${esc(mediaStatusLabel(k))}</option>`).join('')}</select></div>
        <div class="field full"><label for="md-title">${isDiary ? '제목 (일기 제목)' : '제목'}</label><input class="input" id="md-title" value="${esc(draft.title || '')}" placeholder="${isDiary ? '예: 12월 20일 일기' : '예: 제목'}"></div>
        <div class="field"><label for="md-owner">기록자</label><select class="input" id="md-owner">${MEDIA_OWNERS.map(([v, l]) => `<option value="${v}"${draft.owner === v ? ' selected' : ''}>${esc(v === 'shared' ? l : memberName(store().state.profile, v))}</option>`).join('')}</select></div>
        <div class="field"><label for="md-prog">진행 메모</label><input class="input" id="md-prog" value="${esc(draft.progress_note || '')}" placeholder="예: 5화 · 120쪽"></div>
        <div class="field"><label for="md-start">시작일</label>${dateInputHTML('md-start', draft.start_date || '', { label: '시작일' })}</div>
        <div class="field"><label for="md-end">종료일</label>${dateInputHTML('md-end', draft.end_date || '', { label: '종료일' })}</div>
      </div>
      <div class="card tight">
        <div class="row between"><span class="small bold">별점</span><span class="small bold num" id="md-rating-val">${Number(draft.rating) > 0 ? `★ ${Number(draft.rating).toFixed(1)}` : '미입력'}</span></div>
        <div class="rating-wrap mt4">
          <div class="rating-stars" id="md-stars" aria-hidden="true">${[1, 2, 3, 4, 5].map(i => `<span class="star"><i class="star-bg">★</i><i class="star-fg" style="width:${Math.max(0, Math.min(1, Number(draft.rating || 0) - (i - 1))) * 100}%">★</i></span>`).join('')}</div>
          <input type="range" class="rating-range" id="md-rating" min="0" max="5" step="0.5" value="${Number(draft.rating) || 0}" aria-label="별점 (0.5 단위)">
          <div class="row between"><span class="tiny muted">0.5 단위</span><button type="button" class="link-btn" data-md-rating-clear>지우기</button></div>
        </div>
      </div>
      ${isDiary ? '' : `<details class="card tight basis-details" id="md-tag-details" ${tagOpen ? 'open' : ''}>
        <summary class="basis-summary"><span class="small bold">장르·분위기 태그</span><span class="basis-line tiny muted">${draft.tags.length ? esc(draft.tags.join(', ')) : '없음'}</span><span class="basis-more">선택</span></summary>
        <div class="chip-row mt8">${allTags().map(t => `<button type="button" class="chip${draft.tags.includes(t) ? ' active' : ''}" data-md-tag="${esc(t)}" style="min-height:44px">${esc(t)}</button>`).join('')}</div>
        <div class="row mt4" style="gap:6px"><input class="input grow" id="md-custom-tag" placeholder="직접 추가 (예: 공포·퍼즐)" value="${esc(customTag)}"><button type="button" class="btn ghost sq" data-md-addtag>태그 추가</button></div>
      </details>`}
      <div class="field"><label for="md-review">${isDiary ? '일기 내용' : '상세 후기 · 독서록'}</label><textarea class="input" id="md-review" rows="5" placeholder="${isDiary ? '오늘 있었던 일·생각을 자유롭게' : '좋았던 점·아쉬운 점·기억하고 싶은 장면·인용구'}">${esc(draft.review || '')}</textarea></div>
      <div class="row wrap" style="gap:6px">
        <button type="button" class="btn primary grow" data-md-save>저장</button>
        ${draft.id ? '<button type="button" class="btn danger sq" data-md-del>삭제</button>' : ''}
      </div>
    </div>`;
    sheet.querySelector('.sheet-body').innerHTML = html;
    sheet.querySelector('.sheet-title').textContent = draft.id ? '기록 수정' : '기록 추가';
  };
  const collect = (sheet) => {
    const q = s => sheet.querySelector(s);
    draft.kind = q('#md-kind').value; draft.status = q('#md-status').value;
    draft.title = (q('#md-title').value || '').trim();
    draft.owner = q('#md-owner').value;
    draft.progress_note = textOrNull(q('#md-prog').value);
    draft.start_date = textOrNull(q('#md-start').value); draft.end_date = textOrNull(q('#md-end').value);
    draft.review = textOrNull(q('#md-review').value);
  };
  openSheet({
    title: draft.id ? '기록 수정' : '기록 추가', html: '', wide: true, id: 'media-edit-sheet',
    onMount(sheet) {
      paint(sheet);
      const paintRating = () => {
        const r = Number(draft.rating) || 0;
        const val = sheet.querySelector('#md-rating-val');
        if (val) val.textContent = r > 0 ? `★ ${r.toFixed(1)}` : '미입력';
        sheet.querySelectorAll('#md-stars .star-fg').forEach((el, i) => { el.style.width = `${Math.max(0, Math.min(1, r - i)) * 100}%`; });
        const rng = sheet.querySelector('#md-rating'); if (rng && Number(rng.value) !== r) rng.value = String(r);
      };
      sheet.addEventListener('toggle', (e) => { if (e.target && e.target.id === 'md-tag-details') tagOpen = e.target.open; }, true);
      sheet.addEventListener('change', (e) => { if (e.target.id === 'md-kind') { collect(sheet); paint(sheet); } });
      sheet.addEventListener('input', (e) => {
        if (e.target.id === 'md-custom-tag') customTag = e.target.value;
        else if (e.target.id === 'md-rating') { draft.rating = Number(e.target.value); paintRating(); }
      });
      sheet.addEventListener('click', (e) => {
        const t = e.target;
        const rc = t.closest('[data-md-rating-clear]'); if (rc) { collect(sheet); draft.rating = 0; paint(sheet); return; }
        const tg = t.closest('[data-md-tag]'); if (tg) { collect(sheet); const v = tg.dataset.mdTag; draft.tags = draft.tags.includes(v) ? draft.tags.filter(x => x !== v) : [...draft.tags, v]; paint(sheet); return; }
        if (t.closest('[data-md-addtag]')) { collect(sheet); const v = (sheet.querySelector('#md-custom-tag').value || '').trim(); if (v && !draft.tags.includes(v)) { draft.tags.push(v); } customTag = ''; paint(sheet); return; }
        if (t.closest('[data-md-save]')) {
          collect(sheet);
          if (!draft.title) { toast('제목을 입력해 주세요'); return; }
          const st = store();
          st.state.media_diary = st.state.media_diary || [];
          const now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16);
          if (draft.id) { const i = st.state.media_diary.findIndex(x => x.id === draft.id); if (i >= 0) st.state.media_diary[i] = { ...st.state.media_diary[i], ...draft, updated_at: now }; }
          else { st.state.media_diary.push({ ...draft, id: uid('md'), created_at: now, updated_at: now }); }
          st.save('media-save'); closeSheet(true); toast(draft.kind === '일기' ? '일기 저장 완료' : '기록 저장 완료'); return;
        }
        if (t.closest('[data-md-del]')) {
          const st = store();
          st.state.media_diary = (st.state.media_diary || []).filter(x => x.id !== draft.id);
          st.save('media-del'); closeSheet(true); toast('기록을 삭제했어요'); return;
        }
      });
    },
  });
}
