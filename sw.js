/* Офлайн-кеш. Важкі ресурси (модель, мітка, бібліотеки) – спочатку з кешу, код – спочатку з мережі.
   Після зміни файлів у assets/ або vendor/ збільште номер версії. */
const VERSION = 'karpaty-pro-v2';
const HEAVY = [
  'assets/model.glb', 'assets/targets.mind', 'assets/shadow.png', 'assets/hero.webp', 'assets/marker-thumb.webp',
  'vendor/three/three.module.min.js', 'vendor/three/loaders/GLTFLoader.js', 'vendor/three/utils/BufferGeometryUtils.js',
  'vendor/mindar/mindar-image.prod.js', 'vendor/mindar/controller-mGt1s8dJ.js', 'vendor/mindar/ui-fBadYuor.js',
];
const CODE = [
  './', 'index.html', 'css/app.css', 'assets/data/route.json',
  'js/main.js', 'js/camera.js', 'js/util.js', 'js/stage.js', 'js/experience.js', 'js/tracker.js', 'js/ui.js', 'js/fx.js', 'js/audio.js', 'js/gestures.js', 'js/snapshot.js', 'js/config.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll([...HEAVY, ...CODE])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('karpaty-pro-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const save = res => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(VERSION).then(c => c.put(req, copy))); }
    return res;
  };
  if (/\/(assets|vendor)\/(?!data\/)/.test(url.pathname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(save)));
  } else {
    // no-cache: перевіряти свіжість коду, щоб не змішати файли різних версій
    e.respondWith(fetch(req.url, { cache: 'no-cache' }).then(save).catch(() => caches.match(req, { ignoreSearch: true })));
  }
});
