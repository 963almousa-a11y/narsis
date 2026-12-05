/* المهندس نرسيس — عامل الخدمة: يحفظ التطبيق ليفتح بلا إنترنت.
   ملفات التطبيق تُطلب من الشبكة أولاً (فتظهر التحديثات فوراً)، والذاكرة احتياط عند انقطاع الاتصال.
   عند تعديل أي ملف غيّر رقم الإصدار V. */
const V = 'narsis-v16';
const TILES = 'narsis-tiles';
const SHELL = ['./', './index.html', './app.js', './core.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.png'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'];

self.addEventListener('install', e => {
  // cache: 'reload' يتجاوز ذاكرة المتصفح حتى لا تُحفظ نسخة قديمة
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))).then(() =>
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

  // ملفات التطبيق: الشبكة أولاً مع التحقق من الخادم، ثم الذاكرة إن انقطع الاتصال
  if (url.origin === location.origin) {
    e.respondWith(caches.open(V).then(async c => {
      try {
        const r = await fetch(req, { cache: 'no-cache' });
        if (r.ok) c.put(req, r.clone());
        return r;
      } catch (err) {
        return (await c.match(req, { ignoreSearch: true })) || (await c.match('./')) || Response.error();
      }
    }));
    return;
  }

  // المكتبة والخطوط: من الذاكرة أولاً (لا تتغير)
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
