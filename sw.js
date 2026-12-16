// 오프라인에서도 앱이 열리도록 파일을 저장해 두는 코드예요.
// 파일을 고친 뒤 앱에 바로 반영이 안 되면 아래 버전 숫자를 하나 올려주세요.
const CACHE = 'balju-v19';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'data.js', 'manifest.json',
  'vendor/jspdf.umd.min.js', 'vendor/supabase.min.js', 'config.js', 'cloud.js', 'vendor/html2canvas.min.js', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// 인터넷이 되면 항상 최신 파일을 받고, 안 되면 저장해 둔 파일을 써요
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return; // 서버(Supabase) 요청은 그대로 보내요
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
