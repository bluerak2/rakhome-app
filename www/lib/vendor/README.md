# lib/vendor — 서드파티 라이브러리 (오프라인 포함용)

- `supabase.js` — `@supabase/supabase-js` **2.121.0** UMD 빌드
  - 원본: `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js`
  - 라이선스: MIT (© Supabase Inc.)
  - 용도: 락홈의 선택적 2인 실시간 동기화(로그인·Realtime 구독·REST). 전역 `window.supabase.createClient`를 제공합니다.
  - 개인정보·키 없음. Supabase 주소와 publishable(anon) 키는 앱 설정 화면에서 사용자가 입력해 그 기기의 localStorage에만 저장합니다.
