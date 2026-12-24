// 락홈(RakHome) — 무료 실시간 2인 동기화 엔진 (localStorage 기본 모드 유지 · Supabase 연결 시 자동 동기화)
// · store.state 전체를 household_state.doc(JSONB) 한 문서로 동기화합니다.
//   - 기기별 UI 설정(테마·달력 월/선택일/필터·잠금 PIN·알림 설정·Supabase 설정 등)은 기기에 남기고 올리지 않습니다.
// · revision(낙관적 동시성) + 3-way 병합으로 두 사람이 동시에 바꿔도 서로의 기록을 지우지 않습니다.
// · Realtime(Postgres Changes)은 변경 신호로만 쓰고, 문서는 REST로 다시 받아옵니다.
// · 오프라인에서는 로컬 저장 후 다시 연결되면 자동으로 밀어 올립니다.

import * as Supa from './supabase-adapter.js';
import { freshState } from '../js/store.js';

export const BASE_KEY = 'rakhome_sync_base_v1';
export const STATUS_KEY = 'rakhome_sync_status_v1';
export const PUSH_DEBOUNCE_MS = 1200;
export const POLL_MS = 45000;
export const KEEPALIVE_KEY = 'rakhome_sync_keepalive_day';

// 기기(폰)마다 다른 값 — 서버 문서에서 빼고, 서버 문서를 적용할 때 내 기기 값을 그대로 유지합니다.
export const DEVICE_LOCAL_SETTINGS = [
  'supabase', 'theme', 'accent', 'calendar_month', 'selected_date', 'calendar_filter',
  'care_filter', 'assets_segment', 'fridge_filter', 'pin_hash', 'notify_prefs', 'notify_time',
  'stock_mask_accounts',
];
export const DEVICE_LOCAL_META = ['updated_at'];

export function deepClone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== 'object') return false;
  const aArr = Array.isArray(a), bArr = Array.isArray(b);
  if (aArr !== bArr) return false;
  if (aArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function hasOwn(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
function isIdArray(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr.every((x) => isPlainObject(x) && x.id !== undefined && x.id !== null);
}

// 서버로 올릴 문서 — 기기별 설정·버전·meta.updated_at 제외
export function extractSyncDoc(state) {
  const doc = deepClone(state || {});
  delete doc.version;
  if (isPlainObject(doc.meta)) for (const k of DEVICE_LOCAL_META) delete doc.meta[k];
  if (isPlainObject(doc.settings)) for (const k of DEVICE_LOCAL_SETTINGS) delete doc.settings[k];
  return doc;
}

// 서버 문서 + 내 기기 설정 → store.replace에 넣을 전체 상태
export function applyRemoteDoc(localState, remoteDoc) {
  const out = deepClone(remoteDoc || {});
  const local = localState || {};
  if (!isPlainObject(out.meta)) out.meta = {};
  out.meta.updated_at = (local.meta && local.meta.updated_at) || new Date().toISOString();
  if (!isPlainObject(out.settings)) out.settings = {};
  if (isPlainObject(local.settings)) {
    for (const k of DEVICE_LOCAL_SETTINGS) {
      if (hasOwn(local.settings, k)) out.settings[k] = deepClone(local.settings[k]);
    }
  }
  if (local.version !== undefined) out.version = local.version;
  return out;
}

// id가 있는 객체 배열 병합 — 추가/삭제/수정을 3-way로 합친다. 같은 항목을 둘 다 바꿨으면 이 기기(local) 우선.
export function mergeById(baseArr, localArr, remoteArr) {
  baseArr = Array.isArray(baseArr) ? baseArr : [];
  localArr = Array.isArray(localArr) ? localArr : [];
  remoteArr = Array.isArray(remoteArr) ? remoteArr : [];
  const bMap = new Map(), rMap = new Map(), seen = new Set();
  for (const x of baseArr) if (isPlainObject(x) && x.id != null) bMap.set(String(x.id), x);
  for (const x of remoteArr) if (isPlainObject(x) && x.id != null) rMap.set(String(x.id), x);
  const out = [];
  for (const li of localArr) {
    const id = (isPlainObject(li) && li.id != null) ? String(li.id) : null;
    if (id == null) { out.push(li); continue; }
    seen.add(id);
    const b = bMap.get(id), r = rMap.get(id);
    if (!b) { out.push(li); continue; }                          // 이 기기에서 새로 추가
    if (!r) { if (deepEqual(li, b)) continue; out.push(li); continue; } // 다른 기기에서 삭제 — 내가 안 바꿨으면 삭제 유지
    if (deepEqual(li, b)) { out.push(r); continue; }             // 내가 안 바꿨으면 상대 변경 반영
    if (deepEqual(r, b)) { out.push(li); continue; }             // 상대가 안 바꿨으면 내 변경 유지
    out.push(li);                                                 // 둘 다 바꿈 — 이 기기 우선
  }
  for (const ri of remoteArr) {
    const id = (isPlainObject(ri) && ri.id != null) ? String(ri.id) : null;
    if (id == null) {
      if (!localArr.some((x) => deepEqual(x, ri))) out.push(ri);
      continue;
    }
    if (seen.has(id)) continue;
    const b = bMap.get(id);
    if (!b) { out.push(ri); continue; }                          // 상대가 새로 추가
    if (deepEqual(ri, b)) continue;                               // 이 기기에서 삭제 — 상대가 안 바꿨으면 삭제 유지
    out.push(ri);                                                 // 이 기기에서 삭제했지만 상대가 바꿈 — 상대 변경 유지
  }
  return out;
}

function mergeObjects(base, local, remote) {
  const out = {};
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(local || {}), ...Object.keys(remote || {})]);
  for (const k of keys) {
    const hb = hasOwn(base, k), hl = hasOwn(local, k), hr = hasOwn(remote, k);
    if (!hl && !hr) continue;
    if (!hl) { // 이 기기에 없음(삭제 또는 상대만 추가)
      if (!hb) { out[k] = deepClone(remote[k]); continue; }
      if (deepEqual(remote[k], base[k])) continue;
      out[k] = deepClone(remote[k]); continue;
    }
    if (!hr) {
      if (!hb) { out[k] = deepClone(local[k]); continue; }
      if (deepEqual(local[k], base[k])) continue;
      out[k] = deepClone(local[k]); continue;
    }
    out[k] = merge3(hb ? base[k] : undefined, local[k], remote[k]);
  }
  return out;
}

// 3-way 병합: base(마지막으로 동기화한 서버 문서) / local(이 기기) / remote(지금 서버)
export function merge3(base, local, remote) {
  if (deepEqual(local, remote)) return deepClone(local);
  if (base !== undefined && deepEqual(local, base)) return deepClone(remote);
  if (base !== undefined && deepEqual(remote, base)) return deepClone(local);
  if (Array.isArray(local) && Array.isArray(remote) && (base === undefined || Array.isArray(base))) {
    if (isIdArray(local) || isIdArray(remote) || isIdArray(base)) {
      if (isIdArray(local) && isIdArray(remote) && (base === undefined || Array.isArray(base))) {
        return mergeById(base || [], local, remote);
      }
    }
    return deepClone(local); // 둘 다 바꾼 일반 배열 — 이 기기 우선
  }
  if (isPlainObject(local) && isPlainObject(remote)) return mergeObjects(isPlainObject(base) ? base : {}, local, remote);
  if (local === undefined) return deepClone(remote);
  if (remote === undefined) return deepClone(local);
  return deepClone(local); // 둘 다 바꾼 단일 값 — 이 기기 우선
}

export function isDocEmpty(doc) {
  if (!isPlainObject(doc)) return true;
  return Object.keys(doc).length === 0;
}

// 새 기기의 초기 템플릿(사용자가 아무것도 안 넣은 상태)인지
export function isPristineLocal(state) {
  try {
    const localDoc = extractSyncDoc(state);
    const freshDoc = extractSyncDoc(freshState());
    if (deepEqual(localDoc, freshDoc)) return true;
    const st = state || {};
    if (st.meta && st.meta.seed_loaded) return false;
    for (const k of ['transactions', 'events', 'recurring', 'fridge', 'memories', 'shopping', 'consumables', 'home_care', 'checkups', 'leave_periods', 'reminders', 'notes', 'goals', 'gifts', 'decisions', 'utility_bills', 'media_diary', 'stock_snapshots', 'meal_notes']) {
      if (Array.isArray(st[k]) && st[k].length) return false;
    }
    for (const k of ['incomes', 'subscriptions']) if (isPlainObject(st[k]) && Object.keys(st[k]).length) return false;
    return true;
  } catch (e) { return false; }
}

function todayKey() {
  const d = new Date(Date.now() + 9 * 3600e3);
  return d.toISOString().slice(0, 10);
}

export function createSyncEngine(store) {
  const state = {
    store,
    client: null,
    baseDoc: null,
    baseRev: null,
    dirty: false,
    applying: false,
    pushing: false,
    pushAgain: false,
    connecting: false,
    subscribedStore: false,
    channel: null,
    channelOk: false,
    authUnsub: null,
    pushTimer: null,
    pullTimer: null,
    pollTimer: null,
    lastPoll: 0,
    status: { state: 'off', message: '', lastSyncedAt: null, revision: null, pending: false },
    listeners: new Set(),
    started: false,
    onlineHandler: null,
    visHandler: null,
    focusHandler: null,
  };

  const cfg = () => (state.store.state.settings && state.store.state.settings.supabase) || {};

  function getStatus() { return { ...state.status }; }
  function subscribe(fn) { state.listeners.add(fn); try { fn(getStatus()); } catch (e) {} return () => state.listeners.delete(fn); }
  function setStatus(patch) {
    state.status = { ...state.status, ...patch };
    if (patch.lastSyncedAt !== undefined || patch.revision !== undefined) {
      try { localStorage.setItem(STATUS_KEY, JSON.stringify({ lastSyncedAt: state.status.lastSyncedAt, revision: state.status.revision })); } catch (e) {}
    }
    for (const fn of state.listeners) { try { fn(getStatus()); } catch (e) {} }
  }
  function loadSavedStatus() {
    try {
      const j = JSON.parse(localStorage.getItem(STATUS_KEY) || 'null');
      if (j && typeof j === 'object') {
        if (j.lastSyncedAt) state.status.lastSyncedAt = j.lastSyncedAt;
        if (j.revision != null) state.status.revision = j.revision;
      }
    } catch (e) {}
  }
  function saveBase() {
    try {
      if (state.baseDoc == null) localStorage.removeItem(BASE_KEY);
      else localStorage.setItem(BASE_KEY, JSON.stringify({ doc: state.baseDoc, revision: state.baseRev, saved_at: new Date().toISOString() }));
    } catch (e) { /* 저장 공간 부족 — 메모리에만 유지 */ }
  }
  function loadBase() {
    try {
      const j = JSON.parse(localStorage.getItem(BASE_KEY) || 'null');
      if (j && isPlainObject(j.doc) && j.revision != null) return j;
    } catch (e) {}
    return null;
  }
  function clearBase() {
    state.baseDoc = null; state.baseRev = null;
    try { localStorage.removeItem(BASE_KEY); } catch (e) {}
  }

  function fail(err) {
    const info = Supa.errorInfo(err);
    const offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (info.auth) setStatus({ state: 'auth-required', message: '다시 로그인해 주세요', pending: state.dirty });
    else if (offline) setStatus({ state: 'offline', message: '오프라인 — 연결되면 자동 동기화', pending: state.dirty });
    else setStatus({ state: 'error', message: info.message || '동기화 오류', pending: state.dirty });
  }

  function applyRemote(doc) {
    state.applying = true;
    try {
      const full = applyRemoteDoc(state.store.state, doc);
      state.store.replace(full, 'sync-apply');
    } catch (e) { console.warn('[rakhome] sync apply failed', e); }
    finally { state.applying = false; }
  }

  // ── 서버 통신 ───────────────────────────────
  async function fetchRow() {
    if (!state.client) return null;
    const res = await Supa.fetchStateRow(state.client);
    if (res.error) { fail(res.error); return null; }
    if (!res.row) { setStatus({ state: 'error', message: '이 계정은 동기화 권한이 없어요' }); return null; }
    return res.row;
  }

  async function doPush() {
    if (!state.client) return false;
    if (state.pushing) { state.pushAgain = true; return true; }
    state.pushing = true;
    try {
      let localDoc = extractSyncDoc(state.store.state);
      if (state.baseDoc != null && deepEqual(localDoc, state.baseDoc)) {
        state.dirty = false;
        setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString() });
        return true;
      }
      if (state.baseRev == null) {
        const got = await fetchRow();
        if (!got) return false;
        state.baseRev = got.revision; state.baseDoc = got.doc || {};
        saveBase();
      }
      setStatus({ state: 'syncing', pending: true });
      let attemptDoc = localDoc;
      let conflictBase = state.baseDoc || {};
      for (let i = 0; i < 4; i++) {
        const res = await Supa.updateStateRow(state.client, attemptDoc, state.baseRev);
        if (res.error) { fail(res.error); return false; }
        if (res.row) {
          state.baseRev = res.row.revision;
          state.baseDoc = res.row.doc != null ? res.row.doc : attemptDoc;
          saveBase();
          const curLocal = extractSyncDoc(state.store.state);
          if (!deepEqual(curLocal, state.baseDoc)) applyRemote(state.baseDoc); // 합쳐진 상대 변경을 이 기기에도 반영
          state.dirty = !deepEqual(extractSyncDoc(state.store.state), state.baseDoc);
          setStatus({ state: 'synced', pending: state.dirty, revision: state.baseRev, lastSyncedAt: new Date().toISOString(), message: state.dirty ? '새 변경을 이어서 저장할게요' : '' });
          if (state.dirty) schedulePush(400);
          return true;
        }
        // 충돌(0행) — 서버 최신본을 받아 3-way 병합 후 재시도
        const cur = await fetchRow();
        if (!cur) return false;
        const merged = merge3(conflictBase, attemptDoc, cur.doc || {});
        state.baseRev = cur.revision;
        conflictBase = cur.doc || {};
        if (deepEqual(merged, cur.doc || {})) {
          state.baseDoc = cur.doc || {};
          saveBase();
          state.dirty = false;
          applyRemote(state.baseDoc);
          setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString(), message: '다른 기기 변경을 합쳤어요' });
          return true;
        }
        attemptDoc = merged;
      }
      fail(new Error('충돌이 반복되어 동기화하지 못했어요'));
      return false;
    } finally {
      state.pushing = false;
      if (state.pushAgain) { state.pushAgain = false; schedulePush(250); }
    }
  }

  async function doPull() {
    if (!state.client) return false;
    if (state.dirty) return doPush();
    let row;
    try { row = await fetchRow(); } catch (e) { fail(e); return false; }
    if (!row) return false;
    const remoteDoc = row.doc || {};
    if (row.revision === state.baseRev && deepEqual(remoteDoc, state.baseDoc || {})) {
      setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString() });
      return true;
    }
    const localDoc = extractSyncDoc(state.store.state);
    if (state.baseDoc != null && !deepEqual(localDoc, state.baseDoc)) { state.dirty = true; return doPush(); }
    state.baseRev = row.revision;
    state.baseDoc = remoteDoc;
    saveBase();
    if (!deepEqual(localDoc, remoteDoc)) applyRemote(remoteDoc);
    state.dirty = false;
    setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString(), message: '' });
    return true;
  }

  function schedulePush(delay = PUSH_DEBOUNCE_MS) {
    clearTimeout(state.pushTimer);
    state.pushTimer = setTimeout(() => { if (state.client) doPush().catch((e) => fail(e)); }, delay);
  }
  function schedulePull(delay = 250) {
    clearTimeout(state.pullTimer);
    state.pullTimer = setTimeout(() => { if (state.client) doPull().catch((e) => fail(e)); }, delay);
  }

  async function pollTick() {
    if (!state.client || state.pushing || state.dirty) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (Date.now() - state.lastPoll < POLL_MS - 1000) return;
    state.lastPoll = Date.now();
    try {
      const res = await Supa.fetchStateMeta(state.client);
      if (res.error) { fail(res.error); return; }
      if (res.row && state.baseRev != null && res.row.revision !== state.baseRev) schedulePull(0);
    } catch (e) { /* 다음 주기에 다시 */ }
  }

  // ── 실시간 ───────────────────────────────
  function stopRealtime() {
    if (state.channel) { Supa.unsubscribe(state.client, state.channel); state.channel = null; }
    state.channelOk = false;
  }
  function attachRealtime() {
    stopRealtime();
    if (!state.client) return;
    state.channel = Supa.subscribeState(state.client, (payload) => {
      const rev = payload && payload.new ? Number(payload.new.revision) : null;
      if (rev != null && state.baseRev != null && rev <= state.baseRev && !state.dirty) return;
      schedulePull(250);
    }, (st) => {
      state.channelOk = (st === 'SUBSCRIBED');
    });
  }

  // ── 로컬 저장 감지 ───────────────────────────────
  function onStoreSave(reason) {
    if (state.applying || state.connecting || reason === 'sync-apply') return;
    if (!state.client) return;
    const doc = extractSyncDoc(state.store.state);
    if (state.baseDoc != null && deepEqual(doc, state.baseDoc)) return;
    state.dirty = true;
    setStatus({ pending: true });
    schedulePush();
  }

  // ── 연결·로그인 ───────────────────────────────
  function stopTimers() {
    clearTimeout(state.pushTimer); clearTimeout(state.pullTimer); clearInterval(state.pollTimer);
  }

  async function afterLogin() {
    setStatus({ state: 'connecting', message: '서버 상태를 확인하고 있어요' });
    const row = await fetchRow();
    if (!row) return { ok: false, message: state.status.message || '서버 상태를 읽지 못했어요' };
    const remoteDoc = row.doc || {};
    const localDoc = extractSyncDoc(state.store.state);
    const saved = loadBase();
    state.baseRev = row.revision;

    // 1) 서버가 비어 있음
    if (isDocEmpty(remoteDoc)) {
      state.baseDoc = remoteDoc;
      saveBase();
      if (isPristineLocal(state.store.state)) {
        setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString() });
      } else {
        state.dirty = true;
        const ok = await doPush();
        if (!ok) return { ok: false, message: state.status.message || '처음 올리지 못했어요' };
      }
      attachRealtime();
      return { ok: true, mode: 'uploaded' };
    }
    // 2) 이 기기가 새 템플릿 → 서버 내용 가져오기
    if (isPristineLocal(state.store.state)) {
      state.baseDoc = remoteDoc; saveBase();
      applyRemote(remoteDoc);
      state.dirty = false;
      setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString() });
      attachRealtime();
      return { ok: true, mode: 'downloaded' };
    }
    // 3) 이전에 동기화했던 기록(saved)이 있으면 그 기준으로 자동 판단
    if (saved) {
      if (deepEqual(localDoc, saved.doc)) { // 이 기기에서 바뀐 게 없음 → 서버 따르기
        state.baseDoc = remoteDoc; saveBase();
        applyRemote(remoteDoc);
        state.dirty = false;
        setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString() });
        attachRealtime();
        return { ok: true, mode: 'downloaded' };
      }
      if (deepEqual(remoteDoc, saved.doc)) { // 서버가 그대로 → 이 기기 변경 올리기
        state.baseDoc = remoteDoc; saveBase();
        state.dirty = true;
        const ok = await doPush();
        if (!ok) return { ok: false, message: state.status.message || '변경을 올리지 못했어요' };
        attachRealtime();
        return { ok: true, mode: 'uploaded' };
      }
      // 둘 다 오프라인 등에서 바뀜 → 저장해 둔 기준(saved)으로 3-way 병합 후 올리기
      const merged = merge3(saved.doc, localDoc, remoteDoc);
      state.baseDoc = remoteDoc; saveBase();
      if (deepEqual(merged, remoteDoc)) {
        applyRemote(remoteDoc);
        state.dirty = false;
        setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString() });
        attachRealtime();
        return { ok: true, mode: 'merged' };
      }
      applyRemote(merged);
      state.dirty = true;
      const mergedOk = await doPush();
      if (!mergedOk) return { ok: false, message: state.status.message || '변경을 합쳐 올리지 못했어요' };
      attachRealtime();
      return { ok: true, mode: 'merged' };
    }
    // 4) 양쪽 모두 내용이 있고 어느 쪽이 최신인지 모름 → 사용자가 선택
    state.baseDoc = remoteDoc; saveBase();
    return { ok: true, mode: 'needs-choice' };
  }

  // 첫 로그인에서 양쪽 다 내용이 있을 때의 선택: 'remote' | 'local' | 'merge'
  async function resolveInitial(choice) {
    const row = await fetchRow();
    if (!row) return { ok: false, message: state.status.message || '서버를 읽지 못했어요' };
    const remoteDoc = row.doc || {};
    state.baseRev = row.revision;
    state.baseDoc = remoteDoc;
    saveBase();
    if (choice === 'remote') {
      applyRemote(remoteDoc);
      state.dirty = false;
      setStatus({ state: 'synced', pending: false, revision: state.baseRev, lastSyncedAt: new Date().toISOString() });
      attachRealtime();
      return { ok: true };
    }
    if (choice === 'local') {
      state.dirty = true;
      const ok = await doPush();
      if (ok) attachRealtime();
      return { ok, message: ok ? '' : state.status.message };
    }
    // merge — 이전 동기화 기준(saved)이 있으면 그걸 base로, 없으면 빈 base로 3-way 병합
    const saved = loadBase();
    const base = (saved && isPlainObject(saved.doc)) ? saved.doc : {};
    const localDoc = extractSyncDoc(state.store.state);
    const merged = merge3(base, localDoc, remoteDoc);
    applyRemote(merged);
    state.dirty = true;
    const ok = await doPush();
    if (ok) attachRealtime();
    return { ok, message: ok ? '' : state.status.message };
  }

  async function connect({ url, anonKey, email, password }) {
    if (state.connecting) return { ok: false, message: '연결 중이에요' };
    state.connecting = true;
    try {
      const u = Supa.normalizeUrl(url);
      const key = String(anonKey || '').trim();
      const test = await Supa.testConnection(u, key);
      if (!test.ok) return { ok: false, message: test.message };
      stopRealtime(); stopTimers();
      if (state.client) { await Supa.signOut(state.client); state.client = null; }
      if (state.authUnsub) { try { state.authUnsub(); } catch (e) {} state.authUnsub = null; }
      clearBase();
      let client;
      try { client = Supa.createClient(u, key); }
      catch (e) { return { ok: false, message: (e && e.message) || '연결 라이브러리 오류' }; }
      const si = await Supa.signInWithPassword(client, email, password);
      if (!si.ok) return { ok: false, message: si.message || '로그인하지 못했어요' };
      state.client = client;
      attachAuthListener();
      const res = await afterLogin();
      if (!res.ok) {
        // 권한 없는 계정 등 — 로그인 세션을 정리하고 연결하지 않는다
        stopRealtime(); stopTimers();
        try { await Supa.signOut(client); } catch (e) {}
        if (state.authUnsub) { try { state.authUnsub(); } catch (e) {} state.authUnsub = null; }
        state.client = null;
        clearBase();
        setStatus({ state: 'off', message: '', pending: false });
        return res;
      }
      // 설정 저장(기기 로컬 전용 — 동기화 문서에서 제외됨)
      const s = state.store.state.settings;
      s.supabase = { ...s.supabase, url: u, anon_key: key, email: String(email || '').trim(), connected: true };
      state.store.save('supabase');
      return res;
    } catch (e) {
      fail(e);
      return { ok: false, message: (e && e.message) || '연결하지 못했어요' };
    } finally { state.connecting = false; }
  }

  function attachAuthListener() {
    if (!state.client || state.authUnsub) return;
    state.authUnsub = Supa.onAuthStateChange(state.client, (event) => {
      if (event === 'SIGNED_OUT') {
        stopRealtime(); stopTimers();
        setStatus({ state: 'auth-required', message: '로그인이 끝났어요' });
      }
    });
  }

  async function resumeSession() {
    if (!state.client) return;
    attachAuthListener();
    const session = await Supa.getSession(state.client);
    if (!session) { setStatus({ state: 'auth-required', message: '로그인이 필요해요' }); return; }
    const saved = loadBase();
    if (saved) { state.baseDoc = saved.doc; state.baseRev = saved.revision; }
    const res = await afterLogin();
    if (res && res.ok && res.mode === 'needs-choice') {
      setStatus({ state: 'error', message: '설정에서 동기화 방향을 다시 선택해 주세요 (연결 해제 후 다시 로그인)' });
      return;
    }
    if (res && res.ok) startPolling();
  }

  function startPolling() {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => { pollTick(); }, POLL_MS);
  }

  async function start() {
    if (state.started) return;
    state.started = true;
    loadSavedStatus();
    state.store.subscribe((_st, reason) => onStoreSave(reason));
    state.onlineHandler = () => { if (state.client) schedulePull(200); };
    state.visHandler = () => { if (document.visibilityState === 'visible' && state.client) { state.lastPoll = 0; schedulePull(200); } };
    state.focusHandler = () => { if (state.client && Date.now() - state.lastPoll > 10000) { state.lastPoll = 0; schedulePull(300); } };
    try { window.addEventListener('online', state.onlineHandler); } catch (e) {}
    try { document.addEventListener('visibilitychange', state.visHandler); } catch (e) {}
    try { window.addEventListener('focus', state.focusHandler); } catch (e) {}
    const c = cfg();
    if (!c.connected || !c.url || !c.anon_key) { setStatus({ state: 'off' }); return; }
    try {
      state.client = Supa.createClient(c.url, c.anon_key);
    } catch (e) { fail(e); return; }
    await resumeSession();
    startPolling();
    maybeKeepalive();
  }

  // 하루 1번 가벼운 keep-alive 핑 (7일 비활성 일시정지 예방 보조 — 아침 루틴에서도 같은 RPC 호출)
  async function maybeKeepalive() {
    try {
      if (localStorage.getItem(KEEPALIVE_KEY) === todayKey()) return;
      const c = cfg();
      if (!c.url || !c.anon_key) return;
      const ok = await Supa.keepalive(c.url, c.anon_key);
      if (ok) localStorage.setItem(KEEPALIVE_KEY, todayKey());
    } catch (e) {}
  }

  async function syncNow() {
    if (!state.client) return { ok: false, message: '먼저 Supabase에 연결해 주세요' };
    clearTimeout(state.pushTimer); clearTimeout(state.pullTimer);
    try {
      if (state.baseRev == null) {
        const row = await fetchRow();
        if (!row) return { ok: false, message: state.status.message || '서버에 연결할 수 없어요' };
        state.baseRev = row.revision; state.baseDoc = row.doc || {}; saveBase();
      }
      const localDoc = extractSyncDoc(state.store.state);
      let ok;
      if (state.dirty || !deepEqual(localDoc, state.baseDoc || {})) ok = await doPush();
      else ok = await doPull();
      return { ok, message: ok ? '' : (state.status.message || '동기화하지 못했어요'), status: getStatus() };
    } catch (e) {
      fail(e);
      return { ok: false, message: (e && e.message) || '동기화하지 못했어요', status: getStatus() };
    }
  }

  async function disconnect() {
    stopRealtime(); stopTimers();
    if (state.authUnsub) { try { state.authUnsub(); } catch (e) {} state.authUnsub = null; }
    if (state.client) { await Supa.signOut(state.client); state.client = null; }
    clearBase();
    state.dirty = false;
    try {
      const s = state.store.state.settings;
      s.supabase = { ...s.supabase, connected: false };
      state.store.save('supabase');
    } catch (e) {}
    setStatus({ state: 'off', message: '', pending: false });
  }

  return {
    start, connect, resolveInitial, syncNow, disconnect, subscribe, getStatus,
    _doPush: doPush, _doPull: doPull,
    get client() { return state.client; },
    get baseRev() { return state.baseRev; },
    get baseDoc() { return state.baseDoc; },
    get dirty() { return state.dirty; },
  };
}
