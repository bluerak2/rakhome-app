// 락홈(RakHome) — Supabase 무료 실시간 2인 동기화 어댑터
// · 개인정보/키 없음: 서버 주소·publishable(anon) 키는 사용자가 설정 화면에서 입력해 그 기기의 localStorage에만 저장
// · 스키마: supabase/schema.sql — household_state 단일 JSONB 문서(doc) + revision(낙관적 동시성) + RLS(허용된 두 사람만)
// · 로그인: 이메일 + 비밀번호(Supabase Auth) — 세션은 supabase-js가 localStorage에 보관·자동 갱신
// · 실시간: Realtime Postgres Changes(household_state UPDATE)는 "revision이 바뀌었다"는 신호로만 쓰고,
//          전체 문서는 REST로 다시 받아옵니다(문서가 커져도 안전).

export const TABLE = 'household_state';
export const ROW_ID = 'main';

export function normalizeUrl(url) { return String(url || '').trim().replace(/\/+$/, ''); }
export function isValidUrl(url) { return /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(normalizeUrl(url)); }

function sdk() {
  const s = (typeof window !== 'undefined' ? window.supabase : null) || (typeof globalThis !== 'undefined' ? globalThis.supabase : null);
  if (!s || typeof s.createClient !== 'function') throw new Error('supabase-js 라이브러리를 불러오지 못했어요');
  return s;
}

// URL + publishable(anon) 키 확인 — 로그인 없이 열리는 /auth/v1/settings 호출
export async function testConnection(url, anonKey) {
  const u = normalizeUrl(url);
  if (!isValidUrl(u)) return { ok: false, status: 0, message: 'URL 형식 확인 (https://xxxx.supabase.co)' };
  if (!anonKey || String(anonKey).trim().length < 20) return { ok: false, status: 0, message: '공개 키를 입력해 주세요' };
  try {
    const res = await fetch(`${u}/auth/v1/settings`, { headers: { apikey: String(anonKey).trim() } });
    if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, message: '공개 키가 맞지 않아요' };
    if (!res.ok) return { ok: false, status: res.status, message: `HTTP ${res.status} — 주소를 확인해 주세요` };
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, status: 0, message: (e && e.message) || '네트워크 오류' };
  }
}

export function createClient(url, anonKey) {
  const lib = sdk();
  return lib.createClient(normalizeUrl(url), String(anonKey || '').trim(), {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'rakhome_supabase_auth_v1',
      storage: window.localStorage,
    },
    realtime: { params: { eventsPerSecond: 5 } },
    global: { headers: { 'x-client-info': 'rakhome-sync' } },
  });
}

export async function signInWithPassword(client, email, password) {
  try {
    const { data, error } = await client.auth.signInWithPassword({ email: String(email || '').trim(), password: String(password || '') });
    if (error) return { ok: false, message: authMessage(error) };
    return { ok: true, session: data && data.session, user: data && data.user };
  } catch (e) {
    return { ok: false, message: (e && e.message) || '로그인 오류' };
  }
}

export function authMessage(error) {
  const m = String((error && (error.message || error.msg || error.error_description)) || '');
  if (/invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 맞지 않아요';
  if (/email not confirmed/i.test(m)) return '이메일 인증이 아직 안 됐어요';
  if (/rate limit|too many/i.test(m)) return '시도가 너무 많아요. 잠시 후 다시 해주세요';
  return m || '로그인하지 못했어요';
}

export async function getSession(client) {
  try {
    const { data } = await client.auth.getSession();
    return (data && data.session) || null;
  } catch (e) { return null; }
}

export async function signOut(client) {
  try { await client.auth.signOut({ scope: 'local' }); } catch (e) {}
}

export function onAuthStateChange(client, cb) {
  try {
    const { data } = client.auth.onAuthStateChange((event, session) => { try { cb(event, session); } catch (e) {} });
    return () => { try { data && data.subscription && data.subscription.unsubscribe(); } catch (e) {} };
  } catch (e) { return () => {}; }
}

// 현재 서버 문서 한 줄 (revision·doc). 없으면 row=null.
export async function fetchStateRow(client) {
  try {
    const { data, error } = await client.from(TABLE).select('revision, doc, updated_at, updated_by').eq('id', ROW_ID).maybeSingle();
    if (error) return { row: null, error };
    return { row: data || null, error: null };
  } catch (e) { return { row: null, error: e }; }
}

// 가벼운 메타만 (폴링용) — revision만 비교
export async function fetchStateMeta(client) {
  try {
    const { data, error } = await client.from(TABLE).select('revision, updated_at').eq('id', ROW_ID).maybeSingle();
    if (error) return { row: null, error };
    return { row: data || null, error: null };
  } catch (e) { return { row: null, error: e }; }
}

// 낙관적 동시성: revision이 baseRevision과 같을 때만 doc를 바꾼다.
// 성공: row(새 revision·doc), 충돌(0행): row=null·error=null, 오류: error
export async function updateStateRow(client, doc, baseRevision) {
  try {
    const { data, error } = await client.from(TABLE)
      .update({ doc })
      .eq('id', ROW_ID)
      .eq('revision', baseRevision)
      .select('revision, doc, updated_at, updated_by');
    if (error) return { row: null, error };
    if (!Array.isArray(data) || data.length === 0) return { row: null, error: null };
    return { row: data[0], error: null };
  } catch (e) { return { row: null, error: e }; }
}

// 7일 비활성 일시정지 방지 — 아무 정보도 돌려주지 않는 keep-alive RPC (anon 키로 호출 가능)
export async function keepalive(url, anonKey) {
  try {
    const res = await fetch(`${normalizeUrl(url)}/rest/v1/rpc/keepalive`, {
      method: 'POST',
      headers: { apikey: String(anonKey || '').trim(), 'Content-Type': 'application/json' },
      body: '{}',
    });
    return res.ok;
  } catch (e) { return false; }
}

// Realtime 구독 — UPDATE 이벤트를 revision 신호로 전달. 해제 함수(channel)를 돌려준다.
export function subscribeState(client, onEvent, onStatus) {
  const topic = `rakhome_state_${Math.random().toString(36).slice(2, 10)}`;
  const channel = client.channel(topic)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: TABLE, filter: `id=eq.${ROW_ID}` }, (payload) => {
      try { onEvent && onEvent(payload); } catch (e) {}
    })
    .subscribe((status, err) => { try { onStatus && onStatus(status, err); } catch (e) {} });
  return channel;
}

export function unsubscribe(client, channel) {
  try { if (client && channel) client.removeChannel(channel); } catch (e) {}
}

export function errorInfo(err) {
  const msg = String((err && (err.message || err.error_description || err.msg)) || err || '');
  const code = String((err && (err.code || err.error_code)) || '');
  const status = (err && (err.status || err.statusCode)) || 0;
  const auth = status === 401 || status === 403 || code === 'PGRST301' || /JWT|permission denied|not allowed/i.test(msg);
  return { message: msg, code, status, auth };
}

export default { TABLE, ROW_ID, normalizeUrl, isValidUrl, testConnection, createClient, signInWithPassword, getSession, signOut, onAuthStateChange, fetchStateRow, fetchStateMeta, updateStateRow, keepalive, subscribeState, unsubscribe, errorInfo };
