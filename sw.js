/* المهندس نرسيس — عامل الخدمة: يحفظ التطبيق ليفتح بلا إنترنت.
   عند تعديل أي ملف غيّر رقم الإصدار V حتى تصل التحديثات إلى المستخدمين. */
const V = 'narsis-v2';
const TILES = 'narsis-tiles';
const SHELL = ['./', './index.html', './app.js', './core.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.png'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL).then(() =>
    Promise.all(CDN.map(u => fetch(u, { mode: 'cors' }).then(r => r.ok && c.put(u, r)).catch(() => {}))))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== V && k !== TILES).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  // القراءة الجزئية (صور Sentinel-2) تذهب إلى الشبكة مباشرة: ذاكرة المتصفح لا تحفظ الردود الجزئية
  if (req.headers.has('range')) return;
  const url = new URL(req.url);

  // ملفات التطبيق: من الذاكرة فوراً، مع تحديث في الخلفية
  if (url.origin === location.origin) {
    e.respondWith(caches.open(V).then(async c => {
      const hit = await c.match(req, { ignoreSearch: true });
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit || c.match('./'));
      return hit || net;
    }));
    return;
  }

  // المكتبة والخطوط: من الذاكرة أولاً
  if (/(^|\.)cdnjs\.cloudflare\.com$|fonts\.googleapis\.com$|fonts\.gstatic\.com$/.test(url.hostname)) {
    e.respondWith(caches.open(V).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok || r.type === 'opaque') c.put(req, r.clone());
      return r;
    }));
    return;
  }

  // بلاطات التحليل (طلبات CORS فقط): تُحفظ لإعادة التحليل بلا تحميل جديد
  if (req.mode === 'cors' && /arcgisonline\.com$|amazonaws\.com$/.test(url.hostname)) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) { c.put(req, r.clone()).then(() => trim(c, 600)); }
      return r;
    }));
  }
});
