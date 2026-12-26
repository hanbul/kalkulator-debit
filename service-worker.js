const CACHE = 'kalkulator-debit-v3.68';
const ASSETS = [
  './index.html',
  './debit-pintu-sorong.html',
  './panduan.html',
  './manifest.json',
  './service-worker.js',
  './shared/formula.js',
  './shared/engine.js',
  './shared/store.js',
  './shared/files.js',
  './shared/method.js',
  './shared/vendor/js-yaml.min.js',
  './methods/index.yaml',
  './methods/pintu-sorong.yaml',
  './methods/ambang-lebar.yaml',
  './methods/debit-umum.yaml',
  './methods/current-meter.yaml',
  './methods/pelampung.yaml',
  './methods/tabel-hq.yaml',
  './methods/tabel-h1-h2.yaml',
  './methods/contoh-metode.yaml',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    // reload: lewati simpanan HTTP browser (GitHub Pages 10 menit), supaya versi lama dan baru tidak tercampur
    caches.open(CACHE).then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' }))))
  );
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== CACHE)
          .map(k => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  event.respondWith(
    // ignoreSearch: ?m=<id> memilih kalkulator di sisi klien; berkas cache sama
    caches.match(event.request, { ignoreSearch: true }).then(resp => {
      if (resp) return resp;
      return fetch(event.request).catch(() =>
        caches.match('./index.html')
      );
    })
  );
});