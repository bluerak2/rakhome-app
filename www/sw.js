// 락홈(RakHome) v1.2.14 — Service Worker (오프라인 앱 셸 · 데이터 JSON network-first)
const CACHE_NAME = 'rakhome-v1.2.14';
const STATIC_ASSETS = [
  './', './index.html', './styles.css', './manifest.json', './robots.txt',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png', './icons/apple-touch-icon.png',
  './js/app.js', './js/util.js', './js/categories.js', './js/store.js', './js/engine.js', './js/ui.js',
  './js/parsers.js', './js/benefits.js', './js/cycle.js', './js/health.js', './js/widgets.js', './js/banchan.js', './js/scan.js', './js/supplements.js', './js/baby.js', './js/polaroid.js',
  './js/notify.js', './js/widget-sync.js', './js/tabs-home.js', './js/tabs-calendar.js', './js/tabs-assets.js', './js/tabs-fridge.js', './js/tabs-care.js', './js/views-extra.js', './js/icons.js', './js/pickers.js',
  './lib/supabase-adapter.js', './lib/sync-engine.js', './lib/vendor/supabase.js',
  './data/macro_ko.json', './data/macro_latest.json', './data/care_profiles.json', './data/benefits_ko.json', './data/banchan_ko.json', './data/supplements_ko.json', './data/parenting_guide_ko.json',
];
const DATA_ASSETS = ['./data/macro_ko.json', './data/macro_latest.json', './data/care_profiles.json', './data/benefits_ko.json', './data/banchan_ko.json', './data/supplements_ko.json', './data/parenting_guide_ko.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then((c) => Promise.all(STATIC_ASSETS.map((url) =>
        fetch(url, { cache: 'no-store' }).then((res) => (res && res.ok ? c.put(url, res.clone()) : null)).catch(() => null)
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  const path = './' + url.pathname.replace(/^\/rakhome\//, '').replace(/index\.html$/, '');
  const isDoc = e.request.mode === 'navigate' || e.request.destination === 'document' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  if (isDoc) {
    e.respondWith(
      fetch(new Request(e.request.url, { cache: 'no-store' }))
        .then((r) => { if (r && r.ok) { const cl = r.clone(); caches.open(CACHE_NAME).then((c) => c.put('./index.html', cl)); } return r; })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }
  const isData = DATA_ASSETS.some((d) => path === d || url.pathname.endsWith(d.slice(1)));
  if (isData) {
    // 정책 JSON 등 데이터는 network-first (앱 재빌드 없이 최신본 반영) · 오프라인 시 캐시
    e.respondWith(
      fetch(e.request).then((r) => { if (r && r.ok) { const cl = r.clone(); caches.open(CACHE_NAME).then((c) => c.put(e.request, cl)); } return r; })
        .catch(() => caches.match(e.request))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then((cached) => cached || fetch(e.request).then((r) => {
      if (r && r.ok) { const cl = r.clone(); caches.open(CACHE_NAME).then((c) => c.put(e.request, cl)); }
      return r;
    }).catch(() => cached))
  );
});

// Web Push (VAPID) — Supabase Edge Function push-daily / push-events 가 보낸 페이로드 표시
self.addEventListener('push', (e) => {
  let data = { title: '락홈', body: '새 알림이 있어요', url: './' };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch (err) {}
  e.waitUntil(self.registration.showNotification(data.title || '락홈', { body: data.body || '', tag: data.tag || 'rakhome', icon: './icons/icon-192.png', data: { url: data.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) { c.navigate(target).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(target);
  }));
});
