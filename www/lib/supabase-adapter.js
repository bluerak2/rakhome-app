// Supabase 전환 어댑터 (로컬 모드 기본)
// 키트: supabase/schema.sql · supabase/functions/{push-daily,vision-scan} · src/lib/supabase.ts
// 지금은 로컬(localStorage) 모드로 100% 동작하며, 두 분이 Supabase 무료 프로젝트를 만든 뒤
// 설정 → Supabase 연결에 URL·anon 키를 넣고 연결 테스트를 통과하면 2인 실시간 동기화로 전환한다.

export const TABLE_MAP = {
  incomes: 'monthly_incomes',
  recurring: 'recurring_items',
  subscriptions: 'subscriptions',
  categories: 'ledger_categories',
  transactions: 'transactions',
  events: 'events',
  fridge: 'fridge_items',
  consumables: 'consumables',
  consumable_logs: 'consumable_logs',
  appliances: 'appliances',
  appliance_logs: 'appliance_care_logs',
  robot_routines: 'robot_vac_routines',
  home_care: 'home_care_tasks',
  home_care_logs: 'home_care_logs',
  shopping: 'shopping_list',
  utility_bills: 'utility_bills',
  allocation_plans: 'allocation_plans',
  notes: 'home_notes',
  reminders: 'reminders',
  gifts: 'gift_records',
  decisions: 'decision_items',
  checkups: 'health_checkups',
  leave_periods: 'leave_periods',
};

function base(url) { return String(url || '').replace(/\/+$/, ''); }

export async function testConnection(url, anonKey) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(String(url || '').trim())) {
    return { ok: false, status: 0, message: 'URL 형식 확인 (https://xxxx.supabase.co)' };
  }
  try {
    const res = await fetch(`${base(url)}/rest/v1/allowed_members?select=user_id&limit=1`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, message: 'anon 키 또는 RLS 설정 확인 필요' };
    if (!res.ok) return { ok: false, status: res.status, message: `HTTP ${res.status} — schema.sql 적용 여부 확인` };
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, status: 0, message: e && e.message ? e.message : '네트워크 오류' };
  }
}

export function createRestClient(url, anonKey) {
  const b = base(url);
  const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' };
  return {
    from(table) {
      return {
        async select(query = 'select=*') {
          const res = await fetch(`${b}/rest/v1/${table}?${query}`, { headers });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        },
        async upsert(rows, onConflict = '') {
          const q = onConflict ? `?on_conflict=${onConflict}` : '';
          const res = await fetch(`${b}/rest/v1/${table}${q}`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(rows) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        },
        async remove(query) {
          const res = await fetch(`${b}/rest/v1/${table}?${query}`, { method: 'DELETE', headers });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return true;
        },
      };
    },
  };
}

// 실시간 2인 동기화(선택): Supabase Auth 로그인 후 postgres_changes 구독으로 상태 재조회
export async function subscribeRealtime(client, tables, onChange) {
  // REST 어댑터만으로는 WebSocket 구독을 직접 열지 않으므로, 연결된 경우 주기 폴링(15초)으로 대체한다.
  // 정식 Realtime 전환 시 @supabase/supabase-js 의 channel().on('postgres_changes')로 교체.
  if (!client) return null;
  const timer = setInterval(() => { try { onChange && onChange(); } catch (e) {} }, 15000);
  return () => clearInterval(timer);
}

export default { TABLE_MAP, testConnection, createRestClient, subscribeRealtime };
