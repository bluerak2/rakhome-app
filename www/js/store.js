// 로컬 저장소(기본 모드) — localStorage 단일 상태 + JSON 백업/초기 시드 불러오기
// Supabase 연결 시에는 동일한 state 형태를 그대로 동기화 어댑터(lib/supabase-adapter.js)로 넘긴다.
import { defaultCategories, CATEGORY_GROUP_RENAMES } from './categories.js';
import { APP_VERSION, todayKST, nowKST, currentMonthKST, uid } from './util.js';

export const STORAGE_KEY = 'rakhome_v1_state';
export const LAST_BACKUP_KEY = 'rakhome_v1_last_backup';

export function freshState() {
  return {
    schema: 'rakhome-state-v1',
    version: APP_VERSION,
    meta: { created_at: nowKST(), updated_at: nowKST(), seed_loaded: false, seed_label: null },
    settings: {
      theme: 'light', accent: 'coral',
      living_budget: 1200000, buffer_target: 500000,
      housing_budget: null, medical_budget: null,
      payday_remind_day: 1, notify_time: '08:00',
      pin_hash: null,
      calendar_filter: 'all', care_filter: 'stock', assets_segment: 'month', fridge_filter: 'all',
      week_start: 'sun', // 달력 시작 요일: 'sun' | 'mon'
      calendar_month: currentMonthKST(), selected_date: todayKST(),
      supabase: { url: '', anon_key: '', connected: false },
      macro: null, // data/macro_ko.json 오버라이드(수동 수정)
      benefits_override: null, // 최신 benefits_ko.json 전체 오버라이드
      median_override_2p: null, // 2인 가구 기준 중위소득(100%) 수동 수정값
      show_cycle_layer: true,   // 캘린더 생리·주기 레이어 (부부 공유 기본 표시 ON · 화면 토글 가능)
      show_cycle_home: true,    // 홈 생리·주기 요약 기본 표시 ON
      stock_mask_accounts: false, // v1.2.1: 비공개 앱 화면에서 투자 계좌번호는 기본 전체 표시(false=전체, true=가림)
      notify_prefs: { care: true, payment: true, fridge: true, schedule: true, evening: false }, // v1.2.1: 항목별 알림 기본값
      onboarded: false,
    },
    profile: {
      display_name_me: null, display_name_wife: null,
      me_birth_date: null, wife_birth_date: null,
      child_stage: 'none', expected_due_date: null, children: [],
      work_status_me: 'normal', work_status_wife: 'normal',
      housing_type: 'own', housing_loan: null, housing_debt_amount: null, monthly_rent: null,
      housing_plan: null, housing_plan_date: null, transition_reserve_monthly: null,
      gecko_enclosure_type: 'paper',
      me_photo: null, wife_photo: null, cover_photo: null,
      family_note: null, region: null, region_detail: null, housing_memo: null,
      birth_reserve_target: null, birth_reserve_saved: null,
      household_size: 2,
      pantry: [],
      pets: [],
    },
    benefit_profile: {
      households: 2, region: '', income_gross: null, income_net: null,
      bracket_pct: null, nhis_type: null, nhis_premium: null,
    },
    checkup_profiles: {
      me: { birth_date: null, sex: 'male', work_type: null, health_tags: [], last_general_date: null, last_dental_date: null, last_checkup_date: null, checkup_records_note: null },
      wife: { birth_date: null, sex: 'female', work_type: null, health_tags: [], last_general_date: null, last_dental_date: null, last_checkup_date: null, checkup_records_note: null },
    },
    checkups: [],
    cycles: { periods: [], pills: [], ovulations: [], luteal: 14, intercourse: [] },
    leave_periods: [],
    incomes: {},
    recurring: [],
    banchan: { persons: 2, days: 7, heat: 'induction', current: null, history: [] },
    stock_snapshots: [],
    supplements: { me: [], wife: [] },
    media_diary: [],
    baby_journal: { baby: { name: null, due_date: null, birth_date: null, memo: null }, diaries: [], growth: [], quick_logs: [], vaccines: [], guide_check: [] },
    subscriptions: {},
    categories: defaultCategories(),
    category_favorites: [],
    transactions: [],
    events: [],
    fridge: [],
    consumables: [],
    consumable_logs: [],
    appliances: [],
    appliance_logs: [],
    robot_routines: [],
    home_care: [],
    home_care_logs: [],
    shopping: [],
    utility_bills: [],
    allocation_plans: [],
    notes: [],
    reminders: [],
    gifts: [],
    decisions: [],
    goals: [],
    memories: [],   // 캘린더 추억: { id, date, title, note, photo, taken_time, stamp, created_at }
    meal_notes: [], // 식단·칼로리 메모: { id, date, text, updated_at }
    notification_log: [],
  };
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function isBlank(v) {
  if (v == null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  return false;
}
function cloneJSON(v) { return JSON.parse(JSON.stringify(v)); }
// '빈 칸만 채우기' — 현재 비어 있는 칸(없는 키·null·빈 문자열·빈 배열)에만 들어온 값을 채운다.
// 이미 값이 있는 항목은 덮어쓰지 않고, id가 있는 목록은 없는 항목만 뒤에 더한다.
function mergeMissing(dst, src) {
  if (!isObj(src) || !isObj(dst)) return dst;
  for (const k of Object.keys(src)) {
    const sv = src[k], dv = dst[k];
    if (isObj(sv)) {
      if (isObj(dv)) mergeMissing(dv, sv);
      else if (isBlank(dv)) dst[k] = cloneJSON(sv);
    } else if (Array.isArray(sv)) {
      if (!Array.isArray(dv) || dv.length === 0) {
        if (sv.length) dst[k] = cloneJSON(sv);
        else if (!Array.isArray(dv)) dst[k] = [];
      } else if (sv.length && sv[0] && typeof sv[0] === 'object' && sv[0].id != null) {
        const have = new Set(dv.map(x => x && x.id));
        for (const it of sv) if (it && !have.has(it.id)) dv.push(cloneJSON(it));
      }
    } else if (isBlank(dv)) {
      dst[k] = sv;
    }
  }
  return dst;
}
// 현재 상태가 빈 템플릿(시드·기록 없음)인지 — 이 경우 '빈 칸만 채우기'는 들어온 값을 그대로 채운다
function isEmptyTemplate(st) {
  if (!st || !st.meta) return true;
  if (st.meta.seed_loaded) return false;
  for (const k of ['transactions', 'events', 'recurring', 'fridge', 'memories', 'shopping', 'consumables', 'home_care', 'incomes']) {
    const v = st[k];
    if (Array.isArray(v) && v.length) return false;
    if (isObj(v) && Object.keys(v).length) return false;
  }
  return true;
}

// 누락 키를 기본값으로 보완 (스키마 진화 대비)
export function normalizeState(raw) {
  const base = freshState();
  if (!isObj(raw)) return base;
  const out = { ...base, ...raw };
  out.meta = { ...base.meta, ...(raw.meta || {}) };
  out.settings = { ...base.settings, ...(raw.settings || {}) };
  out.settings.notify_prefs = { ...base.settings.notify_prefs, ...((raw.settings || {}).notify_prefs || {}) };
  out.settings.supabase = { ...base.settings.supabase, ...((raw.settings || {}).supabase || {}) };
  out.profile = { ...base.profile, ...(raw.profile || {}) };
  out.benefit_profile = { ...base.benefit_profile, ...(raw.benefit_profile || {}) };
  out.checkup_profiles = { me: { ...base.checkup_profiles.me, ...((raw.checkup_profiles || {}).me || {}) }, wife: { ...base.checkup_profiles.wife, ...((raw.checkup_profiles || {}).wife || {}) } };
  out.cycles = { ...base.cycles, ...(raw.cycles || {}) };
  for (const k of ['periods', 'pills', 'ovulations', 'intercourse']) if (!Array.isArray(out.cycles[k])) out.cycles[k] = [];
  out.banchan = { ...base.banchan, ...(raw.banchan || {}) };
  if (!Array.isArray(out.banchan.history)) out.banchan.history = [];
  out.stock_snapshots = Array.isArray(raw.stock_snapshots) ? raw.stock_snapshots : [];
  out.supplements = { me: Array.isArray((raw.supplements || {}).me) ? raw.supplements.me : [], wife: Array.isArray((raw.supplements || {}).wife) ? raw.supplements.wife : [] };
  out.media_diary = Array.isArray(raw.media_diary) ? raw.media_diary : [];
  out.baby_journal = { ...base.baby_journal, ...(raw.baby_journal || {}) };
  out.baby_journal.baby = { ...base.baby_journal.baby, ...((raw.baby_journal || {}).baby || {}) };
  for (const k of ['diaries', 'growth', 'quick_logs', 'vaccines', 'guide_check']) if (!Array.isArray(out.baby_journal[k])) out.baby_journal[k] = [];
  for (const k of ['incomes', 'subscriptions']) if (!isObj(out[k])) out[k] = {};
  for (const k of ['recurring', 'transactions', 'events', 'fridge', 'consumables', 'consumable_logs', 'appliances',
    'appliance_logs', 'robot_routines', 'home_care', 'home_care_logs', 'shopping', 'utility_bills',
    'allocation_plans', 'notes', 'reminders', 'gifts', 'decisions', 'goals', 'notification_log', 'category_favorites',
    'checkups', 'leave_periods', 'memories', 'meal_notes']) {
    if (!Array.isArray(out[k])) out[k] = base[k];
  }
  if (!Array.isArray(out.categories) || out.categories.length === 0) out.categories = defaultCategories();
  // v1.2.0: 저장된 큰 분류 이름을 짧은 라벨로 옮긴다(분류 id·내역은 그대로)
  for (const c of out.categories) {
    if (c && CATEGORY_GROUP_RENAMES[c.group_name]) c.group_name = CATEGORY_GROUP_RENAMES[c.group_name];
  }
  out.version = APP_VERSION;
  return out;
}

function loadLS() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    console.warn('[rakhome] localStorage load failed', e);
    return null;
  }
}
function saveLS(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.warn('[rakhome] localStorage save failed', e);
    return false;
  }
}
function notifySaveFailed() {
  try { window.dispatchEvent(new CustomEvent('rakhome-save-failed')); } catch (e) {}
}

export const store = {
  state: freshState(),
  listeners: new Set(),

  init() {
    const raw = loadLS();
    this.state = raw ? normalizeState(raw) : freshState();
    if (!raw) saveLS(this.state);
    return this.state;
  },

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit(reason) { for (const fn of this.listeners) { try { fn(this.state, reason); } catch (e) { console.error(e); } } },

  save(reason = 'save') {
    this.state.meta.updated_at = nowKST();
    this.state.settings.calendar_month = this.state.settings.calendar_month || currentMonthKST();
    const ok = saveLS(this.state);
    if (!ok) notifySaveFailed();
    this.emit(reason);
    return ok;
  },
  set(fn, reason) { fn(this.state); this.save(reason); },
  replace(state, reason = 'replace') { this.state = normalizeState(state); this.save(reason); },
  reset() { this.state = freshState(); this.save('reset'); },

  // 백업 JSON 내보내기 — family_note·region_detail·benefit_profile 소득 등 민감 메모는 기본 제외
  exportPayload({ includeSensitive = false } = {}) {
    const clone = JSON.parse(JSON.stringify(this.state));
    if (!includeSensitive) {
      clone.profile.family_note = null;
      clone.profile.region_detail = null;
      clone.profile.housing_memo = null;
      clone.notes = clone.notes.filter(n => n.category !== 'clinic');
      clone.benefit_profile.income_gross = null;
      clone.benefit_profile.income_net = null;
      clone.benefit_profile.nhis_premium = null;
      clone.settings.supabase.anon_key = clone.settings.supabase.anon_key ? '***' : '';
    }
    return {
      schema: 'rakhome-backup-v1', app: '락홈', version: APP_VERSION,
      exported_at: nowKST(), include_sensitive: !!includeSensitive, state: clone,
    };
  },

  // 백업(json) · 초기 시드(json) · 원시 state(json) 모두 허용
  importPayload(obj, { mode = 'merge' } = {}) {
    if (!isObj(obj)) throw new Error('JSON 형식이 올바르지 않아요');
    const src = isObj(obj.state) ? obj.state : (isObj(obj.data) ? obj.data : obj);
    if (!isObj(src)) throw new Error('JSON 형식이 올바르지 않아요');
    if (mode !== 'merge' && !isObj(src.settings) && !isObj(src.profile) && !Array.isArray(src.recurring)) throw new Error('락홈 데이터가 아니에요');
    const incoming = normalizeState(src);
    if (mode === 'merge') {
      // 빈 템플릿이면 그대로 채우고, 이미 쓰던 데이터가 있으면 빈 칸·없는 항목만 더한다(비파괴)
      if (isEmptyTemplate(this.state)) {
        this.state = incoming;
        this.state.meta.seed_loaded = true;
        this.state.meta.seed_label = obj.label || obj.kind || 'imported';
        this.save('import-merge');
        return { merged: false, filled: true, state: this.state };
      }
      const cur = this.state;
      mergeMissing(cur, incoming);
      cur.meta.seed_loaded = cur.meta.seed_loaded || incoming.meta.seed_loaded;
      if (obj.label && !cur.meta.seed_label) cur.meta.seed_label = obj.label;
      this.save('import-merge');
      return { merged: true, state: cur };
    }
    // 전체 바꾸기 — 덮어쓰기 직전 상태를 메모리와 localStorage에 한 번 따로 보관한다
    try {
      this.lastBackup = { saved_at: nowKST(), state: cloneJSON(this.state) };
      try { localStorage.setItem(LAST_BACKUP_KEY, JSON.stringify(this.lastBackup)); } catch (e) {}
    } catch (e) { this.lastBackup = null; }
    this.state = incoming;
    this.state.meta.seed_loaded = true;
    this.state.meta.seed_label = obj.label || obj.kind || 'imported';
    const ok = this.save('import');
    if (!ok) {
      // 저장 공간 부족으로 새 데이터를 저장하지 못하면 직전 상태로 되돌린다
      if (this.lastBackup && this.lastBackup.state) { this.state = this.lastBackup.state; this.emit('import-rollback'); }
      throw new Error('저장 공간이 부족해요. 오래된 사진이나 백업을 정리해 주세요.');
    }
    return { merged: false, state: this.state };
  },
};
