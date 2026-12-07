/* 온도 메이트 OndoMate — 오프라인 캐시 (v1.1.0)
   네트워크가 있으면 항상 새 버전을 먼저 받아 오고(자동 업데이트),
   끊겼을 때만 캐시로 동작한다.
   HTML·JS·CSS·manifest 는 브라우저 HTTP 캐시도 건너뛰고(cache: 'no-store')
   매번 서버에서 새로 받아, 새 버전을 올리면 다음 새로고침에 바로 반영된다. */
const CACHE = 'ondomate-v110';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];

/* 항상 네트워크에서 새로 받아야 하는 파일 (화면을 그리는 뼈대) */
const ALWAYS_FRESH = /\.(?:html|js|css|webmanifest)$/i;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(ASSETS.map((a) => c.add(new Request(a, { cache: 'reload' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* 네트워크 우선 → 성공하면 캐시 갱신, 실패하면 캐시 */
async function freshFirst(req) {
  const cache = await caches.open(CACHE);
  const isNav = req.mode === 'navigate';
  let fresh = isNav;
  try {
    const path = new URL(req.url).pathname;
    if (ALWAYS_FRESH.test(path)) fresh = true;
  } catch (err) {}
  try {
    /* no-store: 서비스 워커 캐시뿐 아니라 Chromium HTTP 캐시까지 건너뛴다 */
    const res = await fetch(new Request(req.url, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'follow'
    }));
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (isNav || fresh) {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  e.respondWith(freshFirst(req));
});
