/* المهندس نرسيس — محرك الحساب (دوال نقية بلا واجهة)
   جغرافيا، إسقاط مركاتور، طبقات التحليل الست، وقراءة وكتابة ملفات KMZ. */
(function (root) {
  'use strict';
  const R_WGS = 6378137;
  const R_MEAN = 6371008.8;
  const TILE = 256;
  const rad = d => d * Math.PI / 180;
  const deg = r => r * 180 / Math.PI;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  /* ---------- نصوص وأرقام ---------- */
  function normDigits(s) {
    return String(s)
      .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
      .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0))
      .replace(/٫/g, '.').replace(/[،؛]/g, ',');
  }

  function parseDMS(s) {
    const re = /(\d{1,3})\s*[°º:\s]\s*(\d{1,2})\s*['′:\s]\s*(\d{1,2}(?:\.\d+)?)\s*["″]?\s*([NSEWnsew])/g;
    const out = [];
    let m;
    while ((m = re.exec(s))) {
      let v = +m[1] + m[2] / 60 + m[3] / 3600;
      const h = m[4].toUpperCase();
      if (h === 'S' || h === 'W') v = -v;
      out.push({ v, h });
    }
    if (out.length !== 2) return null;
    const lat = out.find(o => o.h === 'N' || o.h === 'S');
    const lng = out.find(o => o.h === 'E' || o.h === 'W');
    return lat && lng ? { lat: lat.v, lng: lng.v } : null;
  }

  /** يقرأ إحداثيات من نص أو رابط. يعيد {lat, lng} وقد يضيف swappable: الرقمان يصلحان بالترتيبين */
  function parseLatLng(input) {
    let s = normDigits(input).trim();
    if (!s) return null;
    if (/%[0-9a-f]{2}/i.test(s)) { try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { /* نص عادي */ } }
    const num = '(-?\\d+(?:\\.\\d+)?)', pair = (re, i, j) => { const m = s.match(re); return m ? valid(+m[i || 1], +m[j || 2]) : null; };
    // رابط مكان من خرائط Google: الدبوس في !3d…!4d…، أما ما بعد @ فمركز الشاشة لحظة المشاركة وقد يبعد كيلومترات
    const pins = [...s.matchAll(new RegExp('!3d' + num + '!4d' + num, 'g'))];
    if (pins.length) { const m = pins[pins.length - 1]; return valid(+m[1], +m[2]); }
    let r = pair(new RegExp('\\bgeo:' + num + '\\s*,\\s*' + num, 'i')) ||
      pair(new RegExp('[?&](?:q|query|ll|sll|center|daddr|destination|location|point)=(?:loc:)?' + num + '\\s*,\\s*' + num, 'i')) ||
      pair(new RegExp('[?&]mlat=' + num + '&mlon=' + num, 'i')) ||
      pair(new RegExp('[?&]lat=' + num + '&(?:lng|lon)=' + num, 'i')) ||
      pair(new RegExp('#map=\\d+(?:\\.\\d+)?/' + num + '/' + num)) ||
      pair(new RegExp('/(?:place|search|dir)/+' + num + '\\s*,[\\s+]*' + num));
    if (r) return r;
    const dms = parseDMS(s);
    if (dms) return valid(dms.lat, dms.lng);
    const grid = parseGrid(s);
    if (grid) return valid(grid.lat, grid.lng);
    const hemi = parseHemi(s);
    if (hemi) return valid(hemi.lat, hemi.lng);
    r = pair(new RegExp('@' + num + ',\\s*' + num));
    if (r) return r;
    const m = s.match(/^\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*(?:[,;\s]\s*)(-?\d{1,3}(?:\.\d+)?)\s*°?\s*$/);
    if (!m) return null;
    r = valid(+m[1], +m[2]);
    // رقمان بلا أحرف اتجاه: قد يكون الطول أولاً، فنسمح بقلبهما
    if (r && Math.abs(r.lng) <= 90 && r.lat !== r.lng) r.swappable = true;
    return r;
    function valid(lat, lng) {
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      return { lat, lng };
    }
  }

  const fmtInt = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  function fmtDistance(m) {
    if (!isFinite(m)) return '—';
    if (m < 999.5) return (m < 9.95 ? m.toFixed(1) : Math.round(m)) + ' م';
    return (m < 10000 ? (m / 1000).toFixed(2) : (m / 1000).toFixed(1)) + ' كم';
  }
  function fmtArea(m2) {
    const donum = m2 / 1000, ha = m2 / 10000;
    return {
      m2: fmtInt(m2) + ' م²',
      donum: (donum < 10 ? donum.toFixed(2) : donum.toFixed(1)) + ' دونم',
      ha: (ha < 10 ? ha.toFixed(2) : ha.toFixed(1)) + ' هكتار',
      km2: m2 >= 1e6 ? (m2 / 1e6).toFixed(2) + ' كم²' : ''
    };
  }
  const CARD = ['شمال', 'شمال شرق', 'شرق', 'جنوب شرق', 'جنوب', 'جنوب غرب', 'غرب', 'شمال غرب'];
  const CARD_SHORT = ['ش', 'ش ق', 'ق', 'ج ق', 'ج', 'ج غ', 'غ', 'ش غ'];
  const CARD_TO = ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'];
  const cardinal = b => CARD[Math.round(((b % 360) + 360) % 360 / 45) % 8];
  const cardinalTo = b => CARD_TO[Math.round(((b % 360) + 360) % 360 / 45) % 8];
  const cardinalShort = b => CARD_SHORT[Math.round(((b % 360) + 360) % 360 / 45) % 8];

  /* ---------- جغرافيا على الإهليلج WGS84 ----------
     المسافة والاتجاه والمساحة تُحسب على الإهليلج لا على كرة: الكرة تخطئ حتى 0.25% في المسافة
     (25 سم في كل 100 م)، وكانت تزيد المساحة دائماً بين 0.18% و0.28%. */
  const WGS_A = 6378137, WGS_F = 1 / 298.257223563, WGS_B = WGS_A * (1 - WGS_F), WGS_E2 = WGS_F * (2 - WGS_F), WGS_E = Math.sqrt(WGS_E2);
  /** المسألة العكسية (Vincenty 1975): المسافة الجيوديسية بالمتر والسمت الابتدائي بالدرجات.
   *  دقة نحو 0.01 مم؛ تعيد null للنقاط شبه المتقابلة (طرفا قطر الأرض) حيث لا يتقارب الحل */
  function geoInverse(a, b) {
    const L = rad(((b.lng - a.lng + 540) % 360) - 180);
    const U1 = Math.atan((1 - WGS_F) * Math.tan(rad(a.lat))), U2 = Math.atan((1 - WGS_F) * Math.tan(rad(b.lat)));
    const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
    let lam = L, prev, sL, cL, sS, cS, sig, c2A, c2Sm, it = 0;
    do {
      sL = Math.sin(lam); cL = Math.cos(lam);
      sS = Math.hypot(cU2 * sL, cU1 * sU2 - sU1 * cU2 * cL);
      if (sS === 0) return { d: 0, az: 0 };
      cS = sU1 * sU2 + cU1 * cU2 * cL;
      sig = Math.atan2(sS, cS);
      const sA = cU1 * cU2 * sL / sS;
      c2A = 1 - sA * sA;
      c2Sm = c2A ? cS - 2 * sU1 * sU2 / c2A : 0;
      const C = WGS_F / 16 * c2A * (4 + WGS_F * (4 - 3 * c2A));
      prev = lam;
      lam = L + (1 - C) * WGS_F * sA * (sig + C * sS * (c2Sm + C * cS * (2 * c2Sm * c2Sm - 1)));
      if (Math.abs(lam) > Math.PI) return null;
    } while (Math.abs(lam - prev) > 1e-12 && ++it < 200);
    if (it >= 200) return null;
    const u2 = c2A * (WGS_A * WGS_A - WGS_B * WGS_B) / (WGS_B * WGS_B);
    const A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
    const B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
    const dS = B * sS * (c2Sm + B / 4 * (cS * (2 * c2Sm * c2Sm - 1) - B / 6 * c2Sm * (4 * sS * sS - 3) * (4 * c2Sm * c2Sm - 3)));
    return { d: WGS_B * A * (sig - dS), az: (deg(Math.atan2(cU2 * sL, cU1 * sU2 - sU1 * cU2 * cL)) + 360) % 360 };
  }
  // على الكرة: احتياط للنقاط شبه المتقابلة فقط
  function sphDistance(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R_MEAN * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function sphBearing(a, b) {
    const p1 = rad(a.lat), p2 = rad(b.lat), dl = rad(b.lng - a.lng);
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }
  function distance(a, b) { const g = geoInverse(a, b); return g ? g.d : sphDistance(a, b); }
  function bearing(a, b) { const g = geoInverse(a, b); return g ? g.az : sphBearing(a, b); }
  function pathLength(pts) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) d += distance(pts[i - 1], pts[i]);
    return d;
  }
  // خط العرض المكافئ للمساحة (authalic): ينقل الإهليلج إلى كرة لها المساحة نفسها
  const qAuth = s => (1 - WGS_E2) * (s / (1 - WGS_E2 * s * s) - Math.log((1 - WGS_E * s) / (1 + WGS_E * s)) / (2 * WGS_E));
  const Q_POLE = qAuth(1), R_AUTH = WGS_A * Math.sqrt(Q_POLE / 2);
  const authLat = lat => Math.asin(clamp(qAuth(Math.sin(rad(lat))) / Q_POLE, -1, 1));
  /** مساحة مضلع على الإهليلج بالمتر المربع: إسقاط Lambert السمتي متساوي المساحة حول مركز المضلع،
   *  ثم صيغة شو لايس. الخطأ أقل من جزء من مليون مقارنة بـ GeographicLib لمضلعات حتى عشرات الكيلومترات */
  function polygonArea(pts) {
    const n = pts.length;
    if (n < 3) return 0;
    const B = new Float64Array(n);
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < n; i++) {
      B[i] = authLat(pts[i].lat);
      const c = Math.cos(B[i]), l = rad(pts[i].lng);
      sx += c * Math.cos(l); sy += c * Math.sin(l); sz += Math.sin(B[i]);
    }
    const b0 = Math.atan2(sz, Math.hypot(sx, sy)), l0 = deg(Math.atan2(sy, sx)), sb0 = Math.sin(b0), cb0 = Math.cos(b0);
    const X = new Float64Array(n), Y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const dl = rad(((pts[i].lng - l0 + 540) % 360) - 180), cb = Math.cos(B[i]), s2 = Math.sin(dl / 2) ** 2;
      const k = Math.sqrt(2 / (1 + Math.cos(B[i] - b0) - 2 * cb0 * cb * s2));
      X[i] = R_AUTH * k * cb * Math.sin(dl);
      Y[i] = R_AUTH * k * (Math.sin(B[i] - b0) + 2 * sb0 * cb * s2);
    }
    let a = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) a += X[j] * Y[i] - X[i] * Y[j];
    return Math.abs(a / 2);
  }

  /* ---------- مركاتور والبلاطات ---------- */
  const worldSize = z => TILE * Math.pow(2, z);
  function project(lat, lng, z) {
    const s = worldSize(z);
    const sin = Math.sin(rad(clamp(lat, -85.05112878, 85.05112878)));
    return { x: (lng + 180) / 360 * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
  }
  function unproject(x, y, z) {
    const s = worldSize(z);
    const n = Math.PI - 2 * Math.PI * y / s;
    return { lat: deg(Math.atan(Math.sinh(n))), lng: x / s * 360 - 180 };
  }
  const metersPerPixel = (lat, z) => 2 * Math.PI * R_WGS * Math.cos(rad(lat)) / worldSize(z);

  /** مربع بطول ضلع side متر حول المركز، بإحداثيات بكسل عند التكبير z */
  function squareBox(center, side, z) {
    const c = project(center.lat, center.lng, z);
    const half = side / 2 / metersPerPixel(center.lat, z);
    const box = { z, x0: c.x - half, y0: c.y - half, x1: c.x + half, y1: c.y + half };
    const nw = unproject(box.x0, box.y0, z), se = unproject(box.x1, box.y1, z);
    box.bounds = { n: nw.lat, w: nw.lng, s: se.lat, e: se.lng };
    box.side = side;
    return box;
  }
  /** أعلى تكبير يجعل الضلع قريباً من targetPx بكسل دون تجاوز maxZ */
  function zoomForSide(lat, side, targetPx, maxZ) {
    const z = Math.floor(Math.log2(targetPx * 2 * Math.PI * R_WGS * Math.cos(rad(lat)) / (TILE * side)));
    return clamp(z, 1, maxZ);
  }
  function tilesForBox(box) {
    const n = Math.pow(2, box.z), out = [];
    const tx0 = Math.floor(box.x0 / TILE), tx1 = Math.floor((box.x1 - 1e-9) / TILE);
    const ty0 = Math.max(0, Math.floor(box.y0 / TILE)), ty1 = Math.min(n - 1, Math.floor((box.y1 - 1e-9) / TILE));
    for (let ty = ty0; ty <= ty1; ty++)
      for (let tx = tx0; tx <= tx1; tx++) out.push({ x: ((tx % n) + n) % n, y: ty, ox: tx * TILE, oy: ty * TILE });
    return out;
  }

  /* ---------- ألوان ---------- */
  function ramp(stops) {
    return t => {
      t = clamp(t, 0, 1);
      for (let i = 1; i < stops.length; i++) {
        if (t <= stops[i][0]) {
          const a = stops[i - 1], b = stops[i], k = (t - a[0]) / (b[0] - a[0] || 1);
          return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
        }
      }
      const l = stops[stops.length - 1];
      return [l[1], l[2], l[3]];
    };
  }
  const RAMP_GREEN = ramp([[0, 120, 72, 38], [0.35, 196, 160, 98], [0.55, 236, 226, 160], [0.75, 140, 196, 92], [1, 24, 120, 48]]);
  const RAMP_ELEV = ramp([[0, 38, 115, 77], [0.25, 120, 170, 90], [0.5, 222, 206, 140], [0.75, 178, 124, 72], [1, 245, 240, 232]]);
  const RAMP_WATER = ramp([[0, 140, 210, 255], [0.5, 40, 140, 240], [1, 10, 50, 170]]);
  const SLOPE_CLASSES = [
    { max: 2, c: [34, 110, 64], label: 'مستوية (أقل من 2°)' },
    { max: 5, c: [92, 160, 72], label: 'خفيفة (2–5°)' },
    { max: 10, c: [196, 206, 92], label: 'متوسطة (5–10°)' },
    { max: 15, c: [240, 196, 70], label: 'واضحة (10–15°)' },
    { max: 25, c: [232, 128, 46], label: 'شديدة (15–25°)' },
    { max: 35, c: [200, 52, 40], label: 'شديدة جداً (25–35°)' },
    { max: 91, c: [120, 24, 32], label: 'جرف (أكثر من 35°)' }
  ];

  /* ---------- طبقات الصورة (1–3) ---------- */
  function histogramPercentiles(data, ch, lo, hi) {
    const h = new Uint32Array(256);
    let n = 0;
    for (let i = ch; i < data.length; i += 4) if (data[i - ch + 3] > 0) { h[data[i]]++; n++; }
    let c = 0, a = 0, b = 255, ga = false;
    for (let v = 0; v < 256; v++) {
      c += h[v];
      if (!ga && c >= n * lo) { a = v; ga = true; }
      if (c >= n * hi) { b = v; break; }
    }
    return [a, Math.max(b, a + 1)];
  }

  /** الطبقة 1: تمديد التباين لكل قناة (2%–98%) مع تعزيز خفيف للتشبع */
  function layerContrast(img) {
    const { w, h, data } = img, out = new Uint8ClampedArray(w * h * 4);
    // تمديد واحد لكل القنوات (يحفظ الألوان الحقيقية) بمدى أدنى 48 درجة حتى لا تتشوه الصور الباهتة
    const pr = [0, 1, 2].map(ch => histogramPercentiles(data, ch, 0.02, 0.98));
    let lo = Math.min(pr[0][0], pr[1][0], pr[2][0]), hi = Math.max(pr[0][1], pr[1][1], pr[2][1]);
    if (hi - lo < 48) { const mid = (hi + lo) / 2; lo = Math.max(0, mid - 24); hi = Math.min(255, mid + 24); }
    const r = [[lo, hi], [lo, hi], [lo, hi]];
    for (let i = 0; i < data.length; i += 4) {
      const v = [0, 1, 2].map(ch => clamp((data[i + ch] - r[ch][0]) / (r[ch][1] - r[ch][0]), 0, 1) * 255);
      const L = 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2];
      for (let ch = 0; ch < 3; ch++) out[i + ch] = L + (v[ch] - L) * 1.4;
      out[i + 3] = 255;
    }
    return { w, h, data: out };
  }

  /** الطبقة 2: مؤشر VARI = (G−R)/(G+R−B) وهو مكافئ مرئي تقريبي لمؤشر NDVI */
  function layerVARI(img) {
    const { w, h, data } = img, n = w * h, v = new Float32Array(n), out = new Uint8ClampedArray(n * 4);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const R = data[i], G = data[i + 1], B = data[i + 2], den = G + R - B;
      v[p] = Math.abs(den) < 2 ? 0 : clamp((G - R) / den, -1, 1);
    }
    const sorted = Float32Array.from(v).sort();
    let lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.floor(n * 0.98)];
    const mid = sorted[Math.floor(n / 2)];
    if (hi - lo < 0.12) { lo = Math.min(lo, mid - 0.06); hi = Math.max(hi, mid + 0.06); }
    let green = 0;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      if (v[p] > 0.08) green++;
      const c = RAMP_GREEN((v[p] - lo) / (hi - lo));
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
    }
    return { w, h, data: out, stats: { greenShare: green / n, lo, hi } };
  }

  function luminance(img) {
    const { w, h, data } = img, L = new Float32Array(w * h);
    for (let p = 0, i = 0; p < L.length; p++, i += 4) L[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    return L;
  }
  function blur3(src, w, h) {
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = src[y * w + Math.max(0, x - 1)], b = src[y * w + x], c = src[y * w + Math.min(w - 1, x + 1)];
      tmp[y * w + x] = (a + 2 * b + c) / 4;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = tmp[Math.max(0, y - 1) * w + x], b = tmp[y * w + x], c = tmp[Math.min(h - 1, y + 1) * w + x];
      out[y * w + x] = (a + 2 * b + c) / 4;
    }
    return out;
  }

  /** الطبقة 3: كشف الحواف (سوبل) والخطوط الرفيعة (لابلاس) فوق نسخة معتمة من الصورة */
  function layerEdges(img) {
    const { w, h } = img, L = blur3(luminance(img), w, h), mag = new Float32Array(w * h), lap = new Float32Array(w * h);
    const at = (x, y) => L[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      mag[y * w + x] = Math.hypot(gx, gy);
      lap[y * w + x] = Math.abs(4 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1));
    }
    const ref = a => Math.max(1, Float32Array.from(a).sort()[Math.floor(a.length * 0.985)]);
    const rm = ref(mag), rl = ref(lap);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let p = 0, i = 0; p < mag.length; p++, i += 4) {
      const e = Math.pow(clamp(Math.max(mag[p] / rm, lap[p] / rl), 0, 1), 0.8), base = L[p] * 0.28;
      out[i] = base + (255 - base) * e;
      out[i + 1] = base + (214 - base) * e;
      out[i + 2] = base + (106 - base) * e;
      out[i + 3] = 255;
    }
    return { w, h, data: out };
  }

  /* ---------- الارتفاعات (4–6) ---------- */
  const terrarium = (r, g, b) => r * 256 + g + b / 256 - 32768;

  /** يأخذ صورة بلاطات الارتفاع الملصوقة ويعيد شبكة N×N فوق مربع مركاتور (بتكبير zd)، أو يقرأ من mosaic.at(lat, lng) إن وُجدت */
  function sampleDEM(mosaic, box, N) {
    const E = new Float32Array(N * N);
    if (mosaic.at) {
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const ll = unproject(box.x0 + (i + 0.5) / N * (box.x1 - box.x0), box.y0 + (j + 0.5) / N * (box.y1 - box.y0), box.z);
        E[j * N + i] = mosaic.at(ll.lat, ll.lng);
      }
      return E;
    }
    const { w, h, data, ox, oy } = mosaic;
    const elev = (x, y) => {
      x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
      const i = (y * w + x) * 4;
      return terrarium(data[i], data[i + 1], data[i + 2]);
    };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const px = box.x0 + (i + 0.5) / N * (box.x1 - box.x0) - ox - 0.5;
      const py = box.y0 + (j + 0.5) / N * (box.y1 - box.y0) - oy - 0.5;
      const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
      E[j * N + i] = elev(x0, y0) * (1 - fx) * (1 - fy) + elev(x0 + 1, y0) * fx * (1 - fy) +
        elev(x0, y0 + 1) * (1 - fx) * fy + elev(x0 + 1, y0 + 1) * fx * fy;
    }
    return E;
  }

  /* ---------- نموذج الارتفاع Copernicus GLO-30: ملفات بمربعات درجة على شبكة ثانية قوسية ---------- */
  /** اسم ملف Copernicus لمربع الدرجة الذي ركنه الجنوبي الغربي (lat0, lon0) */
  function copItemId(lat0, lon0) {
    const p = (v, n) => String(Math.abs(v)).padStart(n, '0');
    return 'Copernicus_DSM_COG_10_' + (lat0 < 0 ? 'S' : 'N') + p(lat0, 2) + '_00_' + (lon0 < 0 ? 'W' : 'E') + p(lon0, 3) + '_00_DEM';
  }
  /**
   * خطة قراءة الحدود b ({s, w, n, e}) على شبكة مراكزها كل k ثانية قوسية، بخلية هامش، مقسومة على ملفات الدرجة.
   * مراكز الملف N33 E036 فوق خط العرض 33 حتى 34 ضمناً، ومن خط الطول 36 ضمناً إلى ما دون 37، كما في مرجعه الجغرافي.
   * كل جزء مقطع بحجمه w × h صفه الأول شمالي، ويوضع في الشبكة عند الصف r0 والعمود c0.
   */
  function copPlan(b, k) {
    const u = 3600 / k, i0 = Math.floor(b.w * u) - 1, i1 = Math.ceil(b.e * u) + 1, j0 = Math.floor(b.s * u) - 1, j1 = Math.ceil(b.n * u) + 1;
    const cols = [], rows = [], parts = [];
    for (let i = i0; i <= i1;) { const t = Math.floor(i * k / 3600), ib = Math.min(i1, Math.ceil((t + 1) * 3600 / k) - 1); cols.push([t, i, ib]); i = ib + 1; }
    for (let j = j0; j <= j1;) { const t = Math.ceil(j * k / 3600) - 1, jb = Math.min(j1, Math.floor((t + 1) * 3600 / k)); rows.push([t, j, jb]); j = jb + 1; }
    for (const [la, ja, jb] of rows) for (const [lo, ia, ib] of cols)
      parts.push({ id: copItemId(la, lo), w: ib - ia + 1, h: jb - ja + 1, c0: ia - i0, r0: j1 - jb, bbox: [(ia - 0.5) / u, (ja - 0.5) / u, (ib + 0.5) / u, (jb + 0.5) / u] });
    const W = i1 - i0 + 1, H = j1 - j0 + 1;
    return { k, u, i0, j1, W, H, parts, Z: new Float32Array(W * H).fill(NaN) };
  }
  /** يضع مقطع npy (القيم، ثم قناع 0 أو 255 إن وُجد) في مكانه من الشبكة، ويعيد عدد القيم الصالحة */
  function copPut(R, p, a) {
    const [nb, h, w] = a.shape.length === 3 ? a.shape : [1].concat(a.shape);
    if (h !== p.h || w !== p.w) throw new Error('مقطع Copernicus بحجم غير متوقع');
    const n = w * h, m = nb > 1 ? a.data.subarray(n, 2 * n) : null;
    let got = 0;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const v = a.data[r * w + c];
      if ((!m || m[r * w + c] > 0) && v > -1000 && v < 9000) { R.Z[(p.r0 + r) * R.W + p.c0 + c] = v; got++; }
    }
    return got;
  }
  /** الارتفاع عند (lat, lng) استيفاءً خطياً بين أقرب أربع خلايا صالحة */
  function copAt(R, lat, lng) {
    const fx = lng * R.u - R.i0, fy = R.j1 - lat * R.u, x = Math.floor(fx), y = Math.floor(fy), ax = fx - x, ay = fy - y;
    let s = 0, ws = 0;
    const add = (xx, yy, w) => {
      if (w <= 0 || xx < 0 || yy < 0 || xx >= R.W || yy >= R.H) return;
      const v = R.Z[yy * R.W + xx];
      if (v === v) { s += v * w; ws += w; }
    };
    add(x, y, (1 - ax) * (1 - ay)); add(x + 1, y, ax * (1 - ay)); add(x, y + 1, (1 - ax) * ay); add(x + 1, y + 1, ax * ay);
    return ws > 1e-6 ? s / ws : NaN;
  }
  /** ملف NumPy ‎.npy بقيم float32 (الصيغتان 1 و2) */
  function parseNpy(u8) {
    if (u8[0] !== 0x93 || String.fromCharCode(...u8.subarray(1, 6)) !== 'NUMPY') throw new Error('ليس ملف npy');
    const v = u8[6], dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), hl = v === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true), o = v === 1 ? 10 : 12;
    const hdr = new TextDecoder().decode(u8.subarray(o, o + hl));
    if (!/'descr':\s*'<f4'/.test(hdr) || /'fortran_order':\s*True/.test(hdr)) throw new Error('صيغة npy غير مدعومة');
    const shape = ((hdr.match(/'shape':\s*\(([^)]*)\)/) || [])[1] || '').split(',').filter(t => t.trim()).map(Number);
    const n = shape.reduce((p, q) => p * q, 1), st = u8.byteOffset + o + hl;
    if (o + hl + n * 4 > u8.length) throw new Error('ملف npy ناقص');
    return { shape, data: new Float32Array(u8.buffer.slice(st, st + n * 4)) };
  }
  /** متوسط الفرق A − B وانحرافه على العقد التي فيها القيمتان */
  function demDiff(A, B) {
    let n = 0, s = 0, q = 0;
    for (let i = 0; i < A.length; i++) { const d = A[i] - B[i]; if (d === d) { n++; s += d; q += d * d; } }
    const mean = n ? s / n : NaN;
    return { n, mean, sd: n ? Math.sqrt(Math.max(0, q / n - mean * mean)) : NaN };
  }
  /** يعلّم المنخفض مؤكداً (c.confirmed) إن كان في شبكة عمق النموذج الآخر منخفض مقبول ضمن rad خلية من أعمق موضع فيه */
  function markConfirmed(comps, depthB, N, rad) {
    let n = 0;
    for (const c of comps) {
      const cx = Math.floor(c.x), cy = Math.floor(c.y);
      c.confirmed = false;
      for (let dy = -rad; dy <= rad && !c.confirmed; dy++) for (let dx = -rad; dx <= rad; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < N && y < N && depthB[y * N + x] > 0) { c.confirmed = true; break; }
      }
      if (c.confirmed) n++;
    }
    return n;
  }

  /* ---------- الصور عبر الزمن: إصدارات أرشيف Esri Wayback ومشاهد Sentinel-2 ---------- */
  /** إصدارات Wayback من ملف إعدادها، الأحدث أولاً: { rel, date, url (قالب بلاطات Leaflet), meta (خدمة تواريخ الالتقاط) } */
  function wbReleases(cfg) {
    const out = [];
    for (const k of Object.keys(cfg || {})) {
      const it = cfg[k], m = it && typeof it.itemTitle === 'string' && it.itemTitle.match(/\d{4}-\d{2}-\d{2}/);
      if (!m || !/^\d+$/.test(k) || typeof it.itemURL !== 'string' || typeof it.metadataLayerUrl !== 'string') continue;
      out.push({ rel: +k, date: m[0], url: it.itemURL.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}'), meta: it.metadataLayerUrl });
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.rel - a.rel));
  }
  /**
   * الإصدارات التي تغيّرت فيها صورة بلاطة واحدة، الأحدث أولاً، بطريقة مكتبة Esri المفتوحة wayback-core:
   * رد tilemap لإصدار فيه data[0] (هل للبلاطة صورة) وselect[0] (آخر إصدار غيّرها حتى ذلك الإصدار) وsize[0] (حجم صورتها)،
   * ثم يُسأل عن الإصدار السابق لـ select حتى لا تبقى صورة. tilemap(rel) تعيد الرد أو null.
   */
  async function wbChanges(rels, tilemap, maxReq) {
    const idx = new Map(rels.map((r, i) => [r.rel, i])), out = [];
    for (let i = 0, n = 0; i < rels.length && n < (maxReq || 80); n++) {
      const t = await tilemap(rels[i].rel);
      if (!t || !t.data || !t.data[0]) break;
      const j = idx.get(t.select && t.select[0] ? +t.select[0] : rels[i].rel), size = (t.size && t.size[0]) || 0;
      if (j == null || j < i) break;
      // shortcut: إصداران متتاليان بحجم الصورة نفسه يُعدّان نسخة واحدة دون تنزيل الصورتين، كخيار onlyUseSizeToFilterDuplicates في مكتبة Esri
      const last = out[out.length - 1], it = Object.assign({}, rels[j], { size });
      if (last && size && last.size === size) out[out.length - 1] = it; else out.push(it);
      i = j + 1;
    }
    return out;
  }
  /** رابط سؤال خدمة Wayback عن تاريخ التقاط الصورة ومصدرها ودقتها عند نقطة؛ للخدمة 14 طبقة من التكبير 23 (0) إلى 10 (13) */
  function wbMetaUrl(meta, z, lat, lng) {
    const layer = Math.max(0, Math.min(13, 23 - Math.round(z)));
    return meta + '/' + layer + '/query?f=json&where=1%3D1&outFields=SRC_DATE2%2CNICE_DESC%2CSRC_DESC%2CSAMP_RES%2CSRC_ACC&returnGeometry=false' +
      '&geometryType=esriGeometryPoint&spatialRel=esriSpatialRelIntersects&geometry=' + encodeURIComponent(JSON.stringify({ spatialReference: { wkid: 4326 }, x: +lng.toFixed(6), y: +lat.toFixed(6) }));
  }
  /** رد خدمة التواريخ: { date: 'YYYY-MM-DD', provider, sensor, res, acc } أو null */
  function wbMetaParse(js) {
    const a = js && js.features && js.features[0] && js.features[0].attributes;
    if (!a) return null;
    const v = a.SRC_DATE2, s = String(v == null ? '' : v);
    const date = typeof v === 'number' && v > 1e11 ? new Date(v).toISOString().slice(0, 10) : /^\d{8}$/.test(s) ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) : /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
    const num = x => (typeof x === 'number' && isFinite(x) && x > 0 ? x : null);
    return { date, provider: a.NICE_DESC || null, sensor: a.SRC_DESC || null, res: num(a.SAMP_RES), acc: num(a.SRC_ACC) };
  }
  /**
   * تواريخ Sentinel-2 من نتائج بحث STAC: أحدث تاريخ أولاً، ثم أصفى تاريخ في كل شهر، حتى n تاريخ، الأحدث أولاً.
   * لكل تاريخ ملفاته (id وbbox) وأكبر نسبة غيوم بينها.
   */
  function s2Stops(feats, n) {
    const by = new Map();
    for (const f of feats || []) {
      const d = f && f.properties && String(f.properties.datetime || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) continue;
      const g = by.get(d) || { date: d, items: [], cloud: 0 };
      g.items.push({ id: f.id, bbox: f.bbox });
      g.cloud = Math.max(g.cloud, +f.properties['eo:cloud_cover'] || 0);
      by.set(d, g);
    }
    const all = [...by.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!all.length) return [];
    const pick = [all[0]], months = new Map();
    for (const g of all) { const m = g.date.slice(0, 7), b = months.get(m); if (!b || g.cloud < b.cloud) months.set(m, g); }
    for (const g of months.values()) if (!pick.includes(g)) pick.push(g);
    return pick.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, n || 12);
  }

  /* ---------- سيرفر 2: سلسلة فلاتر AKINCI كما في فيديو القناة «İzlek Izgara Tarama» (الدقائق 15 إلى 24) ----------
     كل فلتر يأخذ ناتج الذي قبله («آخر out.grd» في الفيديو)، فالمرحلة 2 تبدأ من ناتج المرحلة 1، والمرحلة 3 من ناتج المرحلة 2.
     حواف الشبكة تُمدّ بتكرار آخر عقدة.
     shortcut: قسمة Frei-Chen ومعاملة الحواف والتباين (÷ n) على التعريف القياسي لا على مواصفة Surfer (موقع Golden Software محجوب هنا)؛ تُراجَع إن توفرت */
  const akAt = (Z, G, x, y) => Z[clamp(y, 0, G - 1) * G + clamp(x, 0, G - 1)];
  /** Grids > Calculus > First Derivative بزاوية 0: ∂Z/∂x نحو الشرق بفروق مركزية، ومن جهة واحدة عند الحافة */
  function akDeriv(Z, G, h) {
    const o = new Float64Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const a = x ? x - 1 : 0, b = x < G - 1 ? x + 1 : G - 1;
      o[y * G + x] = (Z[y * G + b] - Z[y * G + a]) / ((b - a) * h);
    }
    return o;
  }
  /** قناع 3 × 3 بترتيب الخريطة: الصف الأول شمالاً والعمود الأول غرباً */
  function akConv3(Z, G, K) {
    const o = new Float64Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      let s = 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) if (K[j * 3 + i]) s += K[j * 3 + i] * akAt(Z, G, x + i - 1, y + j - 1);
      o[y * G + x] = s;
    }
    return o;
  }
  const AK_RING = [0, 1, 2, 5, 8, 7, 6, 3];
  /** Kirsch 3 × 3: أقصى استجابة لثمانية أقنعة بوصلية، في كل منها 5 لثلاث خلايا متجاورة من الإطار و−3 للخمس الباقية والمركز 0 */
  function akKirsch(Z, G) {
    const o = new Float64Array(G * G).fill(-Infinity), K = new Array(9);
    for (let r = 0; r < 8; r++) {
      K.fill(0);
      AK_RING.forEach((p, i) => { K[p] = (i - r + 8) % 8 < 3 ? 5 : -3; });
      const c = akConv3(Z, G, K);
      for (let i = 0; i < o.length; i++) if (c[i] > o[i]) o[i] = c[i];
    }
    return o;
  }
  // Frei-Chen (Frei وChen 1977): كاشف الصفوف = الصف الجنوبي − الشمالي، وكاشف الأعمدة = العمود الشرقي − الغربي، بوزن √2 للأوسط
  const AK_FROW = [-1, -Math.SQRT2, -1, 0, 0, 0, 1, Math.SQRT2, 1].map(v => v / (2 * Math.SQRT2));
  const AK_FCOL = [-1, 0, 1, -Math.SQRT2, 0, Math.SQRT2, -1, 0, 1].map(v => v / (2 * Math.SQRT2));
  /** القيمة رقم k (من 0) بعد ترتيب w[0..n) تصاعدياً، باختيار Hoare دون ترتيب كامل (يغيّر ترتيب w) */
  function akSelect(w, n, k) {
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const p = w[(lo + hi) >> 1];
      let i = lo, j = hi;
      while (i <= j) {
        while (w[i] < p) i++;
        while (w[j] > p) j--;
        if (i <= j) { const t = w[i]; w[i] = w[j]; w[j] = t; i++; j--; }
      }
      if (k <= j) hi = j; else if (k >= i) lo = i; else break;
    }
    return w[k];
  }
  /** قيم النافذة (2r+1)² حول (x, y) في w، ومواضعها في الشبكة في ix إن أُعطي */
  function akWin(Z, G, x, y, r, w, ix) {
    let c = 0;
    for (let dy = -r; dy <= r; dy++) {
      const o = clamp(y + dy, 0, G - 1) * G;
      for (let dx = -r; dx <= r; dx++) { const p = o + clamp(x + dx, 0, G - 1); if (ix) ix[c] = p; w[c++] = Z[p]; }
    }
  }
  /** Order Statistics: القيمة رقم floor(n·f) من قيم النافذة مرتبة تصاعدياً؛ f = 0.25 هو Lower Quartile (القيمة 13 من 49) */
  function akOrder(Z, G, r, f) {
    const n = (2 * r + 1) ** 2, k = Math.floor(n * f), w = new Float64Array(n), o = new Float64Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { akWin(Z, G, x, y, r, w); o[y * G + x] = akSelect(w, n, k); }
    return o;
  }
  /** Moment Statistics: تباين قيم النافذة (أو انحرافها المعياري) مقسوماً على n */
  function akMoment(Z, G, r, sd) {
    const n = (2 * r + 1) ** 2, w = new Float64Array(n), o = new Float64Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      akWin(Z, G, x, y, r, w);
      let m = 0, v = 0;
      for (let i = 0; i < n; i++) m += w[i];
      m /= n;
      for (let i = 0; i < n; i++) v += (w[i] - m) * (w[i] - m);
      o[y * G + x] = sd ? Math.sqrt(v / n) : v / n;
    }
    return o;
  }
  /** تمريرة واحدة من Median Difference: out = Z − وسيط النافذة (أو الوسيط نفسه إن كان med).
   *  mem يحفظ لكل عقدة موضع وسيطها في التمريرة السابقة: إن بقي وسيطاً (لا يزيد ما هو أصغر منه ولا ما هو أكبر على k) تُستعمل قيمته
   *  دون اختيار جديد، والنتيجة مطابقة تماماً، والتمريرة أسرع بمرتين لأن الوسيط يبقى في العقدة نفسها في نحو 99% من المرات */
  function akMedDiff(Z, G, r, out, mem, med) {
    const n = (2 * r + 1) ** 2, k = n >> 1, D = 2 * r + 1, w = new Float64Array(n), ix = new Int32Array(n);
    for (let y = 0; y < G; y++) {
      const inY = y >= r && y < G - r;
      for (let x = 0; x < G; x++) {
        const p = y * G + x, m = mem ? mem[p] : -1;
        if (m >= 0) {
          const v = Z[m];
          let lt = 0, gt = 0;
          if (inY && x >= r && x < G - r) {
            for (let dy = 0, o = p - r * G - r; dy < D; dy++, o += G) for (let dx = 0; dx < D; dx++) { const u = Z[o + dx]; if (u < v) lt++; else if (u > v) gt++; }
          } else {
            for (let dy = -r; dy <= r; dy++) { const o = clamp(y + dy, 0, G - 1) * G; for (let dx = -r; dx <= r; dx++) { const u = Z[o + clamp(x + dx, 0, G - 1)]; if (u < v) lt++; else if (u > v) gt++; } }
          }
          if (lt <= k && gt <= n - 1 - k) { out[p] = med ? v : Z[p] - v; continue; }
        }
        akWin(Z, G, x, y, r, w, ix);
        const v = akSelect(w, n, k);
        if (mem) { mem[p] = -1; for (let i = 0; i < n; i++) if (Z[ix[i]] === v) { mem[p] = ix[i]; break; } }
        out[p] = med ? v : Z[p] - v;
      }
    }
    return out;
  }
  /** خطوات سيرفر 2 بالترتيب. md: عدد مرات Median Difference 7 × 7 (Number of Passes)، وout: رقم المرحلة التي تنتهي بالخطوة */
  const AK_STEPS = [
    { st: 0, n: 'First Derivative', f: (Z, G, h) => akDeriv(Z, G, h) },
    { st: 1, n: 'Kirsch 3×3', f: (Z, G) => akKirsch(Z, G) },
    { st: 1, n: 'Median Difference 7×7', md: 90 },
    { st: 1, n: 'Frei-Chen Column 3×3', f: (Z, G) => akConv3(Z, G, AK_FCOL) },
    { st: 1, n: 'Lower Quartile 7×7', f: (Z, G) => akOrder(Z, G, 3, 0.25), out: 1 },
    { st: 2, n: 'Variance 5×5', f: (Z, G) => akMoment(Z, G, 2, false) },
    { st: 2, n: 'Frei-Chen Row 3×3', f: (Z, G) => akConv3(Z, G, AK_FROW) },
    { st: 2, n: 'Median Difference 7×7', md: 270 },
    { st: 2, n: 'Lower Quartile 7×7', f: (Z, G) => akOrder(Z, G, 3, 0.25), out: 2 },
    { st: 3, n: 'Standard Deviation 5×5', f: (Z, G) => akMoment(Z, G, 2, true) },
    { st: 3, n: 'Median Difference 7×7', md: 1000 },
    { st: 3, n: 'Lower Quartile 7×7', f: (Z, G) => akOrder(Z, G, 3, 0.25), out: 3 }
  ];
  /** يشغّل سلسلة سيرفر 2 على دفعات حتى لا تتجمد الواجهة: run(ms) يعمل نحو ms ميلي ثانية، ويعيد true عند انتهاء السلسلة.
   *  out[0..2] نواتج المراحل الثلاث، وdone ÷ total نسبة التقدم، وstep الخطوة الجارية وpass تمريرتها.
   *  «Median Difference × N» بقراءتين، لأن مواصفة Number of Passes في Surfer لم تُراجَع هنا:
   *  seq: كل تمريرة على ناتج السابقة (Y ← Y − وسيط Y). على شبكات SRTM حقيقية تتضخم القيم حتى 10¹⁴ ويغيّر ضجيج 1 سم 85% من الأشكال.
   *  وإلا: يُكرر الوسيط N مرة ثم يُطرح من مدخل الخطوة (Y − وسيطᴺ Y)، والناتج ثابت (يبقى 96–97% من الأشكال).
   *  التكرار يتوقف حين لا تتغير أي عقدة، فالتمريرات الباقية لا تغيّر شيئاً والنتيجة مطابقة */
  function akinciRunner(Z, G, h, seq) {
    const N = G * G, mem = new Int32Array(N);
    let cur = Float64Array.from(Z), tmp = new Float64Array(N), M = null;
    const R = { out: [], total: AK_STEPS.reduce((s, t) => s + (t.md || 1), 0), done: 0, i: 0, pass: 0, step: AK_STEPS[0], seq: !!seq };
    R.run = ms => {
      const t0 = Date.now();
      while (R.i < AK_STEPS.length) {
        const s = AK_STEPS[R.i];
        if (s.md) {
          if (!R.pass) { mem.fill(-1); if (!seq) M = Float64Array.from(cur); }
          let still = false;
          if (seq) { akMedDiff(cur, G, 3, tmp, mem); const t = cur; cur = tmp; tmp = t; }
          else {
            akMedDiff(M, G, 3, tmp, mem, true);
            still = true;
            for (let i = 0; i < N; i++) if (tmp[i] !== M[i]) { still = false; break; }
            const t = M; M = tmp; tmp = t;
          }
          R.done++;
          if (++R.pass < s.md && !still) { if (Date.now() - t0 >= ms) return false; continue; }
          R.done += s.md - R.pass;
          R.pass = 0;
          if (!seq) { for (let i = 0; i < N; i++) tmp[i] = cur[i] - M[i]; cur = tmp; tmp = new Float64Array(N); M = null; }
        } else { cur = s.f(cur, G, h); R.done++; }
        if (s.out) R.out[s.out - 1] = Float64Array.from(cur);
        R.step = AK_STEPS[++R.i];
        if (Date.now() - t0 >= ms) break;
      }
      return R.i >= AK_STEPS.length;
    };
    return R;
  }
  /** السلسلة كلها دفعة واحدة (للاختبار والتحقق) */
  const akinciChain = (Z, G, h, seq) => { const R = akinciRunner(Z, G, h, seq); R.run(Infinity); return R.out; };
  /** الشبكة نفسها مع ضجيج غاوسي صغير σ ثابت البذرة: يعاد عليها الحساب لفحص ثبات الأشكال */
  function akJitter(Z, sigma, seed) {
    const rnd = seededRandom(seed || 7), o = new Float64Array(Z.length);
    for (let i = 0; i < Z.length; i++) o[i] = Z[i] + sigma * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    return o;
  }
  /** ثبات الأشكال: نسبة العقد الظاهرة في المرحلة 3 من الحساب الأول (A) التي تبقى ظاهرة في الحساب على الشبكة المهزوزة (B).
   *  الصدفة وحدها تعطي نحو 1 − hide */
  function akinciStable(A, B, hide) {
    const vis = S => { const md = quantileOf(S, [0.5])[0], D = Float64Array.from(S, v => Math.abs(v - md)), t = quantileOf(D, [hide])[0]; return i => D[i] > t; };
    const a = vis(A), b = vis(B);
    let n = 0, k = 0;
    for (let i = 0; i < A.length; i++) if (a(i)) { n++; if (b(i)) k++; }
    return n ? k / n : 0;
  }
  /** أشكال سيرفر 2 في المرحلة الأخيرة: ما يبقى ظاهراً بعد إخفاء الخلفية، أي العقد التي يتجاوز فيها |S − الوسيط| شريحةَ hide من المساحة
   *  (0.95: تظهر أقوى 5%)، في مناطق متصلة لا تقل عن minCells عقدة ولا تلامس حافة الشبكة، مرتبة بالشدة × جذر المساحة.
   *  ومعها فحص AKINCI بـ Track Cursor: in1 وin2 نسبة عقد الشكل الواقعة ضمن عقدتين من بقعة ظاهرة في المرحلتين 1 و2،
   *  وch1 وch2 النسبة نفسها لعقد الخريطة كلها (ما تعطيه الصدفة).
   *  len وwid امتداد الشكل على محوره الطويل والقصير (بالعقد، من تباين مواضع عقده)، وang زاوية المحور الطويل، وz قيمة المرحلة 3 عند الذروة */
  function akinciShapes(st, G, hide, minCells) {
    const dev = st.map(S => {
      const md = quantileOf(S, [0.5])[0], A = new Float64Array(S.length);
      for (let i = 0; i < S.length; i++) A[i] = Math.abs(S[i] - md);
      return { A, md, thr: quantileOf(A, [hide])[0] };
    });
    const vis = d => p => d.A[p] > d.thr, L = dev[2], mc = minCells || 4;
    // ما حول بقع المرحلتين 1 و2 (مناطق لا تقل عن mc عقدة) ضمن عقدتين؛ والنقاط المتفرقة لا تُحسب لأنها تملأ الخريطة صدفةً
    const zone = d => {
      const B = new Uint8Array(G * G), D = new Uint8Array(G * G);
      for (const c of components(vis(d), G).comps) if (c.n >= mc) for (const p of c.px) B[p] = 1;
      let k = 0;
      for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
        let ok = 0;
        for (let dy = -2; dy <= 2 && !ok; dy++) for (let dx = -2; dx <= 2 && !ok; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < G && yy < G && B[yy * G + xx]) ok = 1; }
        if ((D[y * G + x] = ok)) k++;
      }
      return { D, cov: k / (G * G) };
    };
    const Z1 = zone(dev[0]), Z2 = zone(dev[1]), frac = (z, c) => c.px.reduce((t, p) => t + z.D[p], 0) / c.px.length;
    const out = [];
    let edge = 0;
    for (const c of components(vis(L), G).comps) {
      if (c.n < mc) continue;
      // الملاصق لحافة الشبكة (ضمن 3 عقد، نصف نافذة 7 × 7) أثرٌ لمدّ الحواف في الفلاتر، أو هدفٌ لا تغطيه الشبكة كله
      if (c.x0 < 3 || c.y0 < 3 || c.x1 > G - 4 || c.y1 > G - 4) { edge++; continue; }
      let sxx = 0, syy = 0, sxy = 0, pk = c.px[0];
      for (const p of c.px) { const dx = p % G - c.cx, dy = ((p / G) | 0) - c.cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; if (L.A[p] > L.A[pk]) pk = p; }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(ang), uy = Math.sin(ang);
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of c.px) {
        const dx = p % G - c.cx, dy = ((p / G) | 0) - c.cy, a = dx * ux + dy * uy, b = dy * ux - dx * uy;
        if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b;
      }
      out.push({ n: c.n, cx: c.cx, cy: c.cy, px: pk % G, py: (pk / G) | 0, ang, len: a1 - a0 + 1, wid: b1 - b0 + 1, z: st[2][pk], sign: st[2][pk] >= L.md ? 1 : -1,
        peak: L.A[pk], in1: frac(Z1, c), in2: frac(Z2, c), ch1: Z1.cov, ch2: Z2.cov, core: akinciCore(c.px, L.A, pk, L.thr, G) });
    }
    return { shapes: out.sort((a, b) => b.peak * Math.sqrt(b.n) - a.peak * Math.sqrt(a.n)), dev, edge };
  }
  /** قلب الشكل كما يقرؤه AKINCI («الشكل الذي قلبه مستطيل أو دائري هو المرشح»): الجزء المتصل بالذروة مما يتجاوز
   *  منتصف المسافة بين حد الظهور والذروة. R امتلاء أفضل مستطيل محيط على الزوايا 0 إلى 89° وth زاويته بالدرجات،
   *  وE امتلاء القطع الناقص المكافئ لعزوم العقد (كل عقدة مربع ضلعه 1: الدائرة 1 والمستطيل 3 ÷ π)، وar الطول ÷ العرض منها.
   *  الصنف: small أقل من 6 عقد، long ممتد (ar > 4)، rect مستطيل على محاور الشبكة (R ≥ 0.85 وزاويته ضمن 10°)، tilt مستطيل مائل،
   *  round دائري (E ≥ 0.9 وar ≤ 1.5)، oval بيضوي (E ≥ 0.9)، irr غير منتظم */
  function akinciCore(px, A, pk, thr, G) {
    const cut = thr + 0.5 * (A[pk] - thr), inC = new Set(px.filter(p => A[p] >= cut)), seen = new Set([pk]), st = [pk];
    while (st.length) {
      const p = st.pop(), x = p % G;
      for (const q of [x > 0 ? p - 1 : -1, x < G - 1 ? p + 1 : -1, p - G, p + G]) if (inC.has(q) && !seen.has(q)) { seen.add(q); st.push(q); }
    }
    const P = [...seen].map(p => [p % G, (p / G) | 0]), n = P.length;
    let mx = 0, my = 0, sxx = 1 / 12, syy = 1 / 12, sxy = 0, best = { R: 0, th: 0 };
    for (const [x, y] of P) { mx += x / n; my += y / n; }
    for (const [x, y] of P) { sxx += (x - mx) ** 2 / n; syy += (y - my) ** 2 / n; sxy += (x - mx) * (y - my) / n; }
    const tr = sxx + syy, dt = Math.sqrt(Math.max(0, (sxx - syy) ** 2 / 4 + sxy * sxy)), l1 = tr / 2 + dt, l2 = Math.max(1e-12, tr / 2 - dt);
    for (let t = 0; t < 90; t++) {
      const a = t * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const [x, y] of P) { const u = x * c + y * s, v = y * c - x * s; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
      const R = n / ((u1 - u0 + 1) * (v1 - v0 + 1));
      if (R > best.R + 1e-9) best = { R, th: t };
    }
    const ar = Math.sqrt(l1 / l2), E = n / (4 * Math.PI * Math.sqrt(l1 * l2)), axis = Math.min(best.th, 90 - best.th) <= 10;
    const kind = n < 6 ? 'small' : ar > 4 ? 'long' : best.R >= 0.85 ? (axis ? 'rect' : 'tilt') : E >= 0.9 ? (ar <= 1.5 ? 'round' : 'oval') : 'irr';
    return { n, R: best.R, th: best.th, E, ar, kind };
  }
  /** المقطع العرضي لشكل على الشبكة الأصلية Z (G × G، خطوة h م)، عمودياً على محوره الطويل عبر مركزه، كما في دليل AKINCI
   *  (Profile على شبكة Kriging الأصلية لا المفلترة، بطول يدخل فيه من الجانبين أرض لا يشملها الشكل). sh بعقد شبكة Z نفسها.
   *  يعيد s (م من المركز) وz، ومقاييس الشكل بوحدة Z: low حفرة أم مرتفع، rel عمقه حتى أخفض حافتيه (أو ارتفاعه فوق أعلى جانبيه)،
   *  SL وSR أشد ميل في كل جانب (%)، flat انحراف النصف الأوسط ÷ العمق، rim علو الحافة فوق الأرض البعيدة، wid وlen بالمتر */
  function akinciProfile(Z, G, h, sh) {
    const W = Math.max(2, sh.wid), half = Math.max(1.5 * W, W / 2 + 4), ux = -Math.sin(sh.ang), uy = Math.cos(sh.ang), s = [], z = [];
    for (let t = -half; t <= half + 1e-9; t += 0.5) {
      const x = sh.cx + t * ux, y = sh.cy + t * uy;
      if (x < 0 || y < 0 || x > G - 1 || y > G - 1) continue;
      s.push(t * h); z.push(bilinearAt(Z, G, G, x, y));
    }
    const hw = W / 2 * h, a = [[], [], []];
    s.forEach((v, i) => a[Math.abs(v) <= hw ? 0 : v < 0 ? 1 : 2].push(i));
    const [inn, Ls, Rs] = a, base = { s, z, hw, wid: W * h, len: sh.len * h, ok: false };
    if (inn.length < 2 || !Ls.length || !Rs.length) return base;
    const val = ix => ix.map(i => z[i]), med = v => { const b = v.slice().sort((p, q) => p - q); return b[b.length >> 1]; };
    const zi = val(inn), zl = val(Ls), zr = val(Rs), low = med(zi) < med(zl.concat(zr));
    const rel = low ? Math.min(Math.max(...zl), Math.max(...zr)) - Math.min(...zi) : Math.max(...zi) - Math.max(Math.min(...zl), Math.min(...zr));
    let SL = 0, SR = 0;
    for (let i = 1; i < s.length; i++) { const g = Math.abs(z[i] - z[i - 1]) / (s[i] - s[i - 1]) * 100; if (s[i] <= 0) SL = Math.max(SL, g); else SR = Math.max(SR, g); }
    const core = inn.filter(i => Math.abs(s[i]) <= hw / 2).map(i => z[i]), mc = core.reduce((p, q) => p + q, 0) / (core.length || 1);
    const sdc = core.length > 1 ? Math.sqrt(core.reduce((p, q) => p + (q - mc) * (q - mc), 0) / core.length) : 0;
    const rimOf = side => { const nz = side.filter(i => Math.abs(s[i]) <= 2 * hw).map(i => z[i]), fz = side.filter(i => Math.abs(s[i]) > 2 * hw).map(i => z[i]); return nz.length && fz.length ? Math.max(...nz) - med(fz) : NaN; };
    return Object.assign(base, { ok: true, low, rel: Math.max(0, rel), SL, SR, sym: SL + SR > 0 ? Math.abs(SL - SR) / (SL + SR) : 0,
      flat: rel > 0 ? sdc / rel : NaN, rim: low ? Math.max(0, (rimOf(Ls) + rimOf(Rs)) / 2) : NaN });
  }
  /** شروط الهدف في دليل AKINCI (جدول التمييز 5.1 وبطاقة التقييم 8.3) على شكل sh ومقطعه pr.
   *  elev: Z ارتفاع بالمتر (وإلا فشروط العمق والميل لا تنطبق)، وnoise أصغر عمق يتجاوز ضجيج هذه البيانات بالمتر */
  function akinciChecks(sh, pr, elev, noise) {
    const d = pr.ok && pr.low, c = [
      { k: 'same', ok: sh.in1 >= 0.5 && sh.in2 >= 0.5 && sh.in1 >= 2 * sh.ch1 && sh.in2 >= 2 * sh.ch2 },
      { k: 'lw', ok: sh.len / sh.wid <= 4 },
      { k: 'core', ok: !!sh.core && ['rect', 'tilt', 'round'].includes(sh.core.kind) }
    ];
    if (elev) c.push(
      { k: 'dep', ok: d && pr.rel > 1 },
      { k: 'noise', ok: pr.ok && pr.rel >= noise },
      { k: 'edge', ok: pr.ok && Math.max(pr.SL, pr.SR) > 100 },
      { k: 'flat', ok: d && pr.flat < 0.1 },
      { k: 'rim', ok: d && pr.rim >= 0.2 && pr.rim <= 1 },
      { k: 'wd', ok: d && pr.rel > 0 && pr.wid / pr.rel >= 0.5 && pr.wid / pr.rel <= 3 }
    );
    return c;
  }

  /** ميل واتجاه وإضاءة تلية بطريقة Horn */
  function terrainDerivatives(E, N, cs) {
    const slope = new Float32Array(N * N), shade = new Float32Array(N * N);
    const at = (x, y) => E[clamp(y, 0, N - 1) * N + clamp(x, 0, N - 1)];
    const zen = rad(45), azi = rad(135);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1), d = at(x - 1, y), f = at(x + 1, y),
        g = at(x - 1, y + 1), hh = at(x, y + 1), i = at(x + 1, y + 1);
      const dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * cs);
      const dzdy = ((g + 2 * hh + i) - (a + 2 * b + c)) / (8 * cs);
      const s = Math.atan(Math.hypot(dzdx, dzdy));
      let asp = Math.atan2(dzdy, -dzdx);
      if (asp < 0) asp += 2 * Math.PI;
      slope[y * N + x] = deg(s);
      shade[y * N + x] = clamp(Math.cos(zen) * Math.cos(s) + Math.sin(zen) * Math.sin(s) * Math.cos(azi - asp), 0, 1);
    }
    return { slope, shade };
  }

  function stats(E) {
    let min = Infinity, max = -Infinity, imin = 0, imax = 0;
    for (let i = 0; i < E.length; i++) {
      if (E[i] < min) { min = E[i]; imin = i; }
      if (E[i] > max) { max = E[i]; imax = i; }
    }
    return { min, max, imin, imax };
  }

  /** يقص شبكة داخلية من شبكة أكبر */
  function crop(A, M, off, N) {
    const out = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) out[y * N + x] = A[(y + off) * M + x + off];
    return out;
  }

  /** الطبقة 4: الانحدار مصنفاً بالألوان فوق الإضاءة التلية */
  function layerSlope(E, N, cs) {
    const { slope, shade } = terrainDerivatives(E, N, cs);
    const out = new Uint8ClampedArray(N * N * 4), share = new Float64Array(SLOPE_CLASSES.length);
    let sum = 0;
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const k = SLOPE_CLASSES.findIndex(c => slope[p] < c.max);
      share[k]++; sum += slope[p];
      const m = 0.6 + 0.4 * shade[p], c = SLOPE_CLASSES[k].c;
      out[i] = c[0] * m; out[i + 1] = c[1] * m; out[i + 2] = c[2] * m; out[i + 3] = 255;
    }
    for (let k = 0; k < share.length; k++) share[k] /= N * N;
    return { w: N, h: N, data: out, stats: { mean: sum / (N * N), share } };
  }

  function contourInterval(range) {
    const steps = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
    return steps.find(s => range / s <= 14) || 1000;
  }

  /** مربعات زاحفة: يعيد قطع خطوط الكنتور بإحداثيات الشبكة (مراكز الخلايا) */
  function contours(E, N, interval) {
    const st = stats(E), segs = [];
    const first = Math.ceil(st.min / interval) * interval;
    for (let lv = first; lv <= st.max; lv += interval) {
      const major = Math.abs(Math.round(lv / interval) % 5) === 0;
      for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) {
        const a = E[y * N + x], b = E[y * N + x + 1], c = E[(y + 1) * N + x + 1], d = E[(y + 1) * N + x];
        let idx = 0;
        if (a >= lv) idx |= 8; if (b >= lv) idx |= 4; if (c >= lv) idx |= 2; if (d >= lv) idx |= 1;
        if (idx === 0 || idx === 15) continue;
        const t = (p, q) => (lv - p) / ((q - p) || 1e-9);
        const top = [x + t(a, b), y], right = [x + 1, y + t(b, c)], bottom = [x + t(d, c), y + 1], left = [x, y + t(a, d)];
        const add = (p, q) => segs.push({ x1: p[0], y1: p[1], x2: q[0], y2: q[1], major, lv });
        switch (idx) {
          case 1: case 14: add(left, bottom); break;
          case 2: case 13: add(bottom, right); break;
          case 3: case 12: add(left, right); break;
          case 4: case 11: add(top, right); break;
          case 6: case 9: add(top, bottom); break;
          case 7: case 8: add(left, top); break;
          case 5: add(left, top); add(bottom, right); break;
          case 10: add(top, right); add(left, bottom); break;
        }
      }
    }
    return segs;
  }

  /** الطبقة 5: تلوين حسب الارتفاع + خطوط كنتور */
  function layerContours(E, N, cs) {
    const { shade } = terrainDerivatives(E, N, cs), st = stats(E), range = Math.max(st.max - st.min, 0.01);
    const out = new Uint8ClampedArray(N * N * 4);
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const c = RAMP_ELEV((E[p] - st.min) / range), m = 0.62 + 0.38 * shade[p];
      out[i] = c[0] * m; out[i + 1] = c[1] * m; out[i + 2] = c[2] * m; out[i + 3] = 255;
    }
    const interval = contourInterval(range);
    return { w: N, h: N, data: out, segs: contours(E, N, interval), stats: { ...st, interval } };
  }

  /* حفر وتصريف: Priority-Flood + epsilon ثم D8 وتراكم الجريان */
  function MinHeap() { this.k = []; this.v = []; }
  MinHeap.prototype.push = function (key, val) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  };
  MinHeap.prototype.pop = function () {
    const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  };
  MinHeap.prototype.size = function () { return this.k.length; };

  const D8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

  function fillDepressions(E, N, eps) {
    const F = Float64Array.from(E), closed = new Uint8Array(N * N), heap = new MinHeap();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (x === 0 || y === 0 || x === N - 1 || y === N - 1) { closed[y * N + x] = 1; heap.push(F[y * N + x], y * N + x); }
    }
    while (heap.size()) {
      const c = heap.pop(), cx = c % N, cy = (c / N) | 0;
      for (const [dx, dy] of D8) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const n = ny * N + nx;
        if (closed[n]) continue;
        closed[n] = 1;
        if (F[n] <= F[c] + eps) F[n] = F[c] + eps;
        heap.push(F[n], n);
      }
    }
    return F;
  }

  function flowRouting(E, N, cs) {
    const F = fillDepressions(E, N, 1e-3), dir = new Int32Array(N * N).fill(-1);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const c = y * N + x;
      let best = 0, bi = -1;
      for (const [dx, dy] of D8) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const n = ny * N + nx, s = (F[c] - F[n]) / ((dx && dy ? Math.SQRT2 : 1) * cs);
        if (s > best) { best = s; bi = n; }
      }
      dir[c] = bi;
    }
    const order = Array.from({ length: N * N }, (_, i) => i).sort((a, b) => F[b] - F[a]);
    const acc = new Float64Array(N * N).fill(1);
    for (const c of order) if (dir[c] >= 0) acc[dir[c]] += acc[c];
    return { F, dir, acc };
  }

  /** الطبقة 6: مسارات جريان مياه الأمطار السطحية على شبكة M مع مربع داخلي N يبدأ عند off */
  function layerWater(Eext, M, off, N, cs) {
    const { dir, acc } = flowRouting(Eext, M, cs);
    const Ein = crop(Eext, M, off, N), { shade } = terrainDerivatives(Ein, N, cs);
    const out = new Uint8ClampedArray(N * N * 4);
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const g = 70 + 120 * shade[p];
      out[i] = g * 0.86; out[i + 1] = g * 0.92; out[i + 2] = g; out[i + 3] = 255;
    }
    const inside = (x, y) => x >= off && y >= off && x < off + N && y < off + N;
    let accMax = 1, vx = 0, vy = 0, best = -1;
    for (let y = off; y < off + N; y++) for (let x = off; x < off + N; x++) {
      const c = y * M + x;
      if (acc[c] > accMax) { accMax = acc[c]; best = c; }
      if (dir[c] >= 0) {
        const dx = (dir[c] % M) - x, dy = ((dir[c] / M) | 0) - y, wgt = acc[c] / Math.hypot(dx, dy);
        vx += dx * wgt; vy += dy * wgt;
      }
    }
    const thr = Math.max(12, Math.round(N * N * 0.004)), streams = [], arrows = [];
    const lmax = Math.log(accMax / thr + 1) || 1;
    for (let y = off; y < off + N; y++) for (let x = off; x < off + N; x++) {
      const c = y * M + x, d = dir[c];
      if (d < 0) continue;
      const nx = d % M, ny = (d / M) | 0;
      if (acc[c] >= thr) {
        const t = Math.log(acc[c] / thr + 1) / lmax;
        streams.push({ x1: x - off + 0.5, y1: y - off + 0.5, x2: nx - off + 0.5, y2: ny - off + 0.5, t, out: !inside(nx, ny) });
      } else if ((x - off) % 10 === 5 && (y - off) % 10 === 5) {
        arrows.push({ x: x - off + 0.5, y: y - off + 0.5, dx: nx - x, dy: ny - y });
      }
    }
    const meanBearing = (deg(Math.atan2(vx, -vy)) + 360) % 360;
    const bx = best % M - off, by = ((best / M) | 0) - off;
    let lo = Infinity, hi = -Infinity;
    for (const v of Ein) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return {
      w: N, h: N, data: out, streams, arrows,
      stats: {
        meanBearing, relief: hi - lo, zmin: lo,
        outlet: { x: bx + 0.5, y: by + 0.5 },
        // truncated: الحوض يمتد إلى حافة البيانات المحمّلة، فالمساحة حد أدنى لا قيمة كاملة
        catchment: accMax * cs * cs, threshold: thr * cs * cs, truncated: best >= 0 && upstreamTouchesEdge(dir, M, best)
      }
    };
  }

  /* ---------- ZIP و KMZ ---------- */
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  const utf8 = s => new TextEncoder().encode(s);

  /** ملف ZIP بلا ضغط (STORE) — يكفي لصور PNG المضغوطة أصلاً */
  function zipStore(files, date) {
    date = date || new Date();
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = utf8(f.name), data = f.data, crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    const all = parts.concat(central, [new Uint8Array(end.buffer)]);
    const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of all) { out.set(p, o); o += p.length; }
    return out;
  }

  /** يقرأ ZIP (تخزين أو deflate) — inflateRaw دالة غير متزامنة يوفرها المتصفح أو node */
  async function unzip(u8, inflateRaw) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('ليس ملف ZIP/KMZ صالحاً');
    const count = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const files = new Map(), dec = new TextDecoder();
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lo = dv.getUint32(p + 42, true), name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const raw = u8.subarray(start, start + csize);
      if (!name.endsWith('/')) {
        if (method === 0) files.set(name, raw.slice());
        else if (method === 8) files.set(name, await inflateRaw(raw));
      }
      p += 46 + nlen + xlen + clen;
    }
    return files;
  }

  const xmlEsc = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
  const PIN_KML = { green: 'ff4fbf5a', yellow: 'ff2bd4f5', red: 'ff3b3be0', blue: 'fff0a03a' };

  function buildKML(doc) {
    const s = [];
    s.push('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>');
    s.push('<name>' + xmlEsc(doc.name) + '</name>');
    if (doc.description) s.push('<description>' + xmlEsc(doc.description) + '</description>');
    for (const [k, col] of Object.entries(PIN_KML))
      s.push('<Style id="pin-' + k + '"><IconStyle><color>' + col + '</color><Icon><href>http://maps.google.com/mapfiles/kml/pushpin/wht-pushpin.png</href></Icon></IconStyle></Style>');
    if (doc.overlays && doc.overlays.length) {
      s.push('<Folder><name>طبقات التحليل</name>');
      for (const o of doc.overlays) {
        s.push('<GroundOverlay><name>' + xmlEsc(o.name) + '</name><visibility>' + (o.visible ? 1 : 0) + '</visibility>');
        if (o.description) s.push('<description>' + xmlEsc(o.description) + '</description>');
        s.push('<Icon><href>' + xmlEsc(o.href) + '</href></Icon><LatLonBox><north>' + o.bounds.n + '</north><south>' + o.bounds.s +
          '</south><east>' + o.bounds.e + '</east><west>' + o.bounds.w + '</west></LatLonBox></GroundOverlay>');
      }
      s.push('</Folder>');
    }
    for (const p of doc.placemarks || []) {
      s.push('<Placemark><name>' + xmlEsc(p.name) + '</name>');
      if (p.description) s.push('<description>' + xmlEsc(p.description) + '</description>');
      s.push('<styleUrl>#pin-' + (PIN_KML[p.color] ? p.color : 'green') + '</styleUrl><Point><coordinates>' + p.lng + ',' + p.lat + ',0</coordinates></Point></Placemark>');
    }
    // خطوط ومضلعات؛ اختيارياً: style {line, width, poly} بألوان KML (aabbggrr)، وparts لعدة خطوط في عنصر واحد، وdescription
    const cs = pts => pts.map(q => q.lng + ',' + q.lat + ',0').join(' ');
    for (const l of doc.lines || []) {
      const st = l.style ? '<Style><LineStyle><color>' + (l.style.line || 'ff0000ff') + '</color><width>' + (l.style.width || 2) + '</width></LineStyle>' +
        '<PolyStyle>' + (l.style.poly ? '<color>' + l.style.poly + '</color>' : '<fill>0</fill>') + '</PolyStyle></Style>' : '';
      const geom = l.parts ? '<MultiGeometry>' + l.parts.map(pp => '<LineString><coordinates>' + cs(pp) + '</coordinates></LineString>').join('') + '</MultiGeometry>'
        : l.closed ? '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + cs(l.points) + ' ' + l.points[0].lng + ',' + l.points[0].lat + ',0</coordinates></LinearRing></outerBoundaryIs></Polygon>'
          : '<LineString><coordinates>' + cs(l.points) + '</coordinates></LineString>';
      s.push('<Placemark><name>' + xmlEsc(l.name) + '</name>' + (l.description ? '<description>' + xmlEsc(l.description) + '</description>' : '') + st + geom + '</Placemark>');
    }
    s.push('</Document></kml>');
    return s.join('\n');
  }

  function parseCoords(text) {
    return String(text || '').trim().split(/\s+/).map(t => t.split(',').map(Number))
      .filter(a => a.length >= 2 && isFinite(a[0]) && isFinite(a[1])).map(a => ({ lat: a[1], lng: a[0] }));
  }

  /** يحلل نص KML إلى نقاط وخطوط ومضلعات وطبقات صور — DOMParserImpl من المتصفح */
  function parseKML(text, DOMParserImpl) {
    const doc = new DOMParserImpl().parseFromString(text, 'application/xml');
    const byTag = (el, t) => Array.from(el.getElementsByTagNameNS('*', t).length ? el.getElementsByTagNameNS('*', t) : el.getElementsByTagName(t));
    const txt = (el, t) => { const n = byTag(el, t)[0]; return n ? n.textContent.trim() : ''; };
    const out = { placemarks: [], overlays: [] };
    for (const pm of byTag(doc, 'Placemark')) {
      const name = txt(pm, 'name');
      for (const pt of byTag(pm, 'Point')) out.placemarks.push({ name, type: 'point', coords: parseCoords(txt(pt, 'coordinates')) });
      for (const ls of byTag(pm, 'LineString')) out.placemarks.push({ name, type: 'line', coords: parseCoords(txt(ls, 'coordinates')) });
      for (const pg of byTag(pm, 'Polygon')) {
        const ob = byTag(pg, 'outerBoundaryIs')[0] || pg;
        out.placemarks.push({ name, type: 'polygon', coords: parseCoords(txt(ob, 'coordinates')) });
      }
    }
    for (const go of byTag(doc, 'GroundOverlay')) {
      const box = byTag(go, 'LatLonBox')[0];
      if (!box) continue;
      const icon = byTag(go, 'Icon')[0];
      out.overlays.push({
        name: txt(go, 'name'), href: icon ? txt(icon, 'href') : '',
        n: +txt(box, 'north'), s: +txt(box, 'south'), e: +txt(box, 'east'), w: +txt(box, 'west')
      });
    }
    return out;
  }

  /* ---------- UTM (سلسلة Krüger، دقة دون المليمتر داخل النطاق) ---------- */
  function utmForward(lat, lng, zone, south) {
    const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
    const n = f / (2 - f), A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64);
    const al = [0, n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16, 13 * n * n / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240];
    const phi = rad(lat), lam = rad(lng) - rad((zone - 1) * 6 - 180 + 3);
    const c = 2 * Math.sqrt(n) / (1 + n);
    const t = Math.sinh(Math.atanh(Math.sin(phi)) - c * Math.atanh(c * Math.sin(phi)));
    const xi = Math.atan2(t, Math.cos(lam)), eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
    let E = eta, N = xi;
    for (let j = 1; j <= 3; j++) {
      E += al[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
      N += al[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    }
    return { E: 500000 + k0 * A * E, N: (south ? 10000000 : 0) + k0 * A * N };
  }
  /* ---------- صيغ الإحداثيات: UTM وMGRS وDMS ---------- */
  const MGRS_BANDS = 'CDEFGHJKLMNPQRSTUVWXX', MGRS_E = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'], MGRS_N = ['ABCDEFGHJKLMNPQRSTUV', 'FGHJKLMNPQRSTUVABCDE'];
  const utmZone = (lat, lng) => {
    let z = Math.floor((lng + 180) / 6) + 1;
    if (lat >= 56 && lat < 64 && lng >= 3 && lng < 12) z = 32;
    if (lat >= 72 && lat < 84 && lng >= 0 && lng < 42) z = lng < 9 ? 31 : lng < 21 ? 33 : lng < 33 ? 35 : 37;
    return Math.min(60, Math.max(1, z));
  };
  /** من UTM إلى خط العرض والطول (متسلسلة Krüger العكسية، دقة دون المليمتر داخل النطاق) */
  function utmInverse(E, N, zone, south) {
    const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, n = f / (2 - f), A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64);
    const be = [0, n / 2 - 2 * n * n / 3 + 37 * n ** 3 / 96, n * n / 48 + n ** 3 / 15, 17 * n ** 3 / 480];
    const de = [0, 2 * n - 2 * n * n / 3 - 2 * n ** 3, 7 * n * n / 3 - 8 * n ** 3 / 5, 56 * n ** 3 / 15];
    const xi0 = (N - (south ? 10000000 : 0)) / (k0 * A), eta0 = (E - 500000) / (k0 * A);
    let xi = xi0, eta = eta0;
    for (let j = 1; j <= 3; j++) { xi -= be[j] * Math.sin(2 * j * xi0) * Math.cosh(2 * j * eta0); eta -= be[j] * Math.cos(2 * j * xi0) * Math.sinh(2 * j * eta0); }
    const chi = Math.asin(Math.sin(xi) / Math.cosh(eta));
    let phi = chi;
    for (let j = 1; j <= 3; j++) phi += de[j] * Math.sin(2 * j * chi);
    return { lat: deg(phi), lng: (zone - 1) * 6 - 180 + 3 + deg(Math.atan2(Math.sinh(eta), Math.cos(xi))) };
  }
  function toUTM(lat, lng) {
    const zone = utmZone(lat, lng), u = utmForward(lat, lng, zone, lat < 0), band = MGRS_BANDS[Math.floor(clamp(lat, -80, 84) / 8 + 10)];
    return { zone, band, south: lat < 0, E: u.E, N: u.N };
  }
  const utmText = p => { const u = toUTM(p.lat, p.lng); return u.zone + u.band + ' ' + Math.floor(u.E) + ' ' + Math.floor(u.N); };
  function mgrsText(p, digits) {
    if (p.lat < -80 || p.lat > 84) return '';
    const u = toUTM(p.lat, p.lng), d = digits || 5, col = Math.floor(u.E / 1e5), row = Math.floor(u.N / 1e5) % 20;
    const e100 = MGRS_E[(u.zone - 1) % 3][col - 1], n100 = MGRS_N[(u.zone - 1) % 2][row];
    const pad = v => String(Math.floor(v % 1e5)).padStart(5, '0').slice(0, d);
    return u.zone + u.band + ' ' + e100 + n100 + ' ' + pad(u.E) + ' ' + pad(u.N);
  }
  function mgrsToLatLng(zone, band, e100, n100, e, n) {
    const col = MGRS_E[(zone - 1) % 3].indexOf(e100) + 1, row = MGRS_N[(zone - 1) % 2].indexOf(n100);
    if (col < 1 || row < 0 || zone < 1 || zone > 60) return null;
    const south = band < 'N', latBand = (MGRS_BANDS.indexOf(band) - 10) * 8;
    // صفوف المربعات المئوية تتكرر كل 2000 كم: نضيف ما يلزم لنصل إلى نطاق العرض المكتوب
    const nBand = Math.floor(utmForward(latBand, 3, 31, south).N / 1e5) * 1e5;
    let n2M = 0;
    while (n2M + row * 1e5 + n < nBand) n2M += 2e6;
    return utmInverse(col * 1e5 + e, n2M + row * 1e5 + n, zone, south);
  }
  const dmsText = p => { const f = (v, pos, neg) => { const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60; return d + '°' + String(m).padStart(2, '0') + "'" + s.toFixed(1).padStart(4, '0') + '"' + (v < 0 ? neg : pos); }; return f(p.lat, 'N', 'S') + ' ' + f(p.lng, 'E', 'W'); };
  /** UTM مثل «37S 274312 3710890» أو MGRS مثل «37S BA 74312 10890» */
  function parseGrid(s) {
    const t = s.toUpperCase().replace(/^\s*(UTM|MGRS)\s*/, '').trim();
    let m = t.match(/^(\d{1,2})\s*([C-HJ-NP-X])\s*([A-HJ-NP-Z])\s*([A-HJ-NP-V])\s*(\d{1,10})\s*(\d{0,5})$/);
    if (m) {
      let e = m[5], n = m[6];
      if (!n) { if (e.length % 2) return null; n = e.slice(e.length / 2); e = e.slice(0, e.length / 2); }
      if (!e.length || e.length !== n.length || e.length > 5) return null;
      return mgrsToLatLng(+m[1], m[2], m[3], m[4], +e.padEnd(5, '0'), +n.padEnd(5, '0'));
    }
    m = t.match(/^(\d{1,2})\s*([C-HJ-NP-X])?[\s,]+(\d{5,7}(?:\.\d+)?)\s*(?:M?E)?[\s,]+(\d{1,8}(?:\.\d+)?)\s*(?:M?N)?$/);
    if (m) {
      const zone = +m[1], E = +m[3], N = +m[4];
      if (zone < 1 || zone > 60 || E < 100000 || E > 900000 || N > 10000000) return null;
      return utmInverse(E, N, zone, !!m[2] && m[2] < 'N');
    }
    return null;
  }
  /** درجات مع أحرف الاتجاه قبل الرقم أو بعده: N33.51 E36.27 · 33°30.8'N 36°16.6'E · 36.27E 33.51N */
  function parseHemi(s) {
    const t = s.toUpperCase().replace(/[′’]/g, "'").replace(/[″”]|''/g, '"').replace(/º/g, '°');
    const C = '(\\d{1,3}(?:\\.\\d+)?)\\s*°?\\s*(?:(\\d{1,2}(?:\\.\\d+)?)\\s*\'\\s*)?(?:(\\d{1,2}(?:\\.\\d+)?)\\s*"\\s*)?';
    const re = new RegExp('(?:([NSEW])\\s*' + C + '|' + C + '([NSEW])(?![A-Z]))', 'g'), out = [];
    let m;
    while ((m = re.exec(t))) {
      const pre = m[1], post = m[8], dd = pre ? [m[2], m[3], m[4]] : [m[5], m[6], m[7]], h = pre || post;
      let v = +dd[0] + (dd[1] ? dd[1] / 60 : 0) + (dd[2] ? dd[2] / 3600 : 0);
      if (h === 'S' || h === 'W') v = -v;
      out.push({ v, h });
    }
    if (out.length !== 2) return null;
    const lat = out.find(o => o.h === 'N' || o.h === 'S'), lng = out.find(o => o.h === 'E' || o.h === 'W');
    return lat && lng ? { lat: lat.v, lng: lng.v } : null;
  }

  /* ---------- البوصلة: الاتجاه من دوران الجهاز، والانحراف المغناطيسي ---------- */
  /** اتجاه الهاتف بالنسبة للشمال المغناطيسي من زوايا deviceorientationabsolute:
   *  مسطحاً يُعتمد طرفه العلوي (مع دوران الشاشة)، وقائماً (|beta| > 60°) يُعتمد ظهره (اتجاه الكاميرا) لأن ألفا تضطرب هناك */
  function headingFromOrientation(alpha, beta, gamma, screenAngle, upright) {
    const a = rad(alpha || 0), b = rad(beta || 0), g = rad(gamma || 0);
    if (!upright) return (((360 - (alpha || 0) + (screenAngle || 0)) % 360) + 360) % 360;
    const cA = Math.cos(a), sA = Math.sin(a), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    const E = -cA * sG - sA * sB * cG, N = -sA * sG + cA * sB * cG;
    if (Math.hypot(E, N) < 1e-6) return null;
    return (deg(Math.atan2(E, N)) + 360) % 360;
  }
  // النموذج المغناطيسي العالمي WMM2025 (ملك عام، الإدارة الوطنية للمحيطات والغلاف الجوي NOAA): g, h, ġ, ḣ لكل (n, m) حتى الرتبة 12
  const WMM2025 = [-29351.8,0,12,0,-1410.8,4545.4,9.7,-21.5,-2556.6,0,-11.6,0,2951.1,-3133.6,-5.2,-27.7,1649.3,-815.1,-8,-12.1,1361,0,-1.3,0,-2404.1,-56.6,-4.2,4,1243.8,237.5,0.4,-0.3,453.6,-549.5,-15.6,-4.1,895,0,-1.6,0,799.5,278.6,-2.4,-1.1,55.7,-133.9,-6,4.1,-281.1,212,5.6,1.6,12.1,-375.6,-7,-4.4,-233.2,0,0.6,0,368.9,45.4,1.4,-0.5,187.2,220.2,0,2.2,-138.7,-122.9,0.6,0.4,-142,43,2.2,1.7,20.9,106.1,0.9,1.9,64.4,0,-0.2,0,63.8,-18.4,-0.4,0.3,76.9,16.8,0.9,-1.6,-115.7,48.8,1.2,-0.4,-40.9,-59.8,-0.9,0.9,14.9,10.9,0.3,0.7,-60.7,72.7,0.9,0.9,79.5,0,-0,0,-77,-48.9,-0.1,0.6,-8.8,-14.4,-0.1,0.5,59.3,-1,0.5,-0.8,15.8,23.4,-0.1,0,2.5,-7.4,-0.8,-1,-11.1,-25.1,-0.8,0.6,14.2,-2.3,0.8,-0.2,23.2,0,-0.1,0,10.8,7.1,0.2,-0.2,-17.5,-12.6,0,0.5,2,11.4,0.5,-0.4,-21.7,-9.7,-0.1,0.4,16.9,12.7,0.3,-0.5,15,0.7,0.2,-0.6,-16.8,-5.2,-0,0.3,0.9,3.9,0.2,0.2,4.6,0,-0,0,7.8,-24.8,-0.1,-0.3,3,12.2,0.1,0.3,-0.2,8.3,0.3,-0.3,-2.5,-3.3,-0.3,0.3,-13.1,-5.2,0,0.2,2.4,7.2,0.3,-0.1,8.6,-0.6,-0.1,-0.2,-8.7,0.8,0.1,0.4,-12.9,10,-0.1,0.1,-1.3,0,0.1,0,-6.4,3.3,0,0,0.2,0,0.1,-0,2,2.4,0.1,-0.2,-1,5.3,-0,0.1,-0.6,-9.1,-0.3,-0.1,-0.9,0.4,0,0.1,1.5,-4.2,-0.1,0,0.9,-3.8,-0.1,-0.1,-2.7,0.9,-0,0.2,-3.9,-9.1,-0,-0,2.9,0,0,0,-1.5,0,-0,-0,-2.5,2.9,0,0.1,2.4,-0.6,0,-0,-0.6,0.2,0,0.1,-0.1,0.5,-0.1,-0,-0.6,-0.3,0,-0,-0.1,-1.2,-0,0.1,1.1,-1.7,-0.1,-0,-1,-2.9,-0.1,0,-0.2,-1.8,-0.1,0,2.6,-2.3,-0.1,0,-2,0,0,0,-0.2,-1.3,0,-0,0.3,0.7,-0,0,1.2,1,-0,-0.1,-1.3,-1.4,-0,0.1,0.6,-0,-0,-0,0.6,0.6,0.1,-0,0.5,-0.1,-0,-0,-0.1,0.8,0,0,-0.4,0.1,0,-0,-0.2,-1,-0.1,-0,-1.3,0.1,-0,0,-0.7,0.2,-0.1,-0.1];
  let wmmC = null;
  function wmmInit() {
    const c = [], cd = [], k = [], sn = [];
    for (let i = 0; i < 13; i++) { c.push(new Float64Array(13)); cd.push(new Float64Array(13)); k.push(new Float64Array(13)); }
    let r = 0;
    for (let n = 1; n <= 12; n++) for (let m = 0; m <= n; m++, r += 4) {
      c[m][n] = WMM2025[r]; cd[m][n] = WMM2025[r + 2];
      if (m) { c[n][m - 1] = WMM2025[r + 1]; cd[n][m - 1] = WMM2025[r + 3]; }
    }
    // من معاملات شميت المعيارية إلى غير المعيارية
    const snorm = new Float64Array(13 * 13);
    snorm[0] = 1;
    for (let n = 1; n <= 12; n++) {
      snorm[n] = snorm[n - 1] * (2 * n - 1) / n;
      let j = 2;
      for (let m = 0; m <= n; m++) {
        k[m][n] = ((n - 1) * (n - 1) - m * m) / ((2 * n - 1) * (2 * n - 3));
        if (m > 0) {
          snorm[n + m * 13] = snorm[n + (m - 1) * 13] * Math.sqrt((n - m + 1) * j / (n + m));
          j = 1;
          c[n][m - 1] *= snorm[n + m * 13]; cd[n][m - 1] *= snorm[n + m * 13];
        }
        c[m][n] *= snorm[n + m * 13]; cd[m][n] *= snorm[n + m * 13];
      }
    }
    k[1][1] = 0;
    return { c, cd, k };
  }
  /** الانحراف المغناطيسي بالدرجات (موجب شرقاً) عند ارتفاع altKm وفي سنة عشرية؛ صالح 2025–2030 */
  function magDeclination(lat, lng, altKm, year) {
    if (!wmmC) wmmC = wmmInit();
    const { c, cd, k } = wmmC, dt = year - 2025.0, A = 6378.137, B = 6356.7523142, re = 6371.2;
    const a2 = A * A, b2 = B * B, c2 = a2 - b2, a4 = a2 * a2, b4 = b2 * b2, c4 = a4 - b4, alt = altKm || 0;
    const rlat = rad(lat), rlon = rad(lng), srlat = Math.sin(rlat), crlat = Math.cos(rlat), srlat2 = srlat * srlat, crlat2 = crlat * crlat;
    const q = Math.sqrt(a2 - c2 * srlat2), q1 = alt * q, q2 = ((q1 + a2) / (q1 + b2)) ** 2;
    const ct = srlat / Math.sqrt(q2 * crlat2 + srlat2), st = Math.sqrt(1 - ct * ct);
    const r = Math.sqrt(alt * alt + 2 * q1 + (a4 - c4 * srlat2) / (q * q)), d = Math.sqrt(a2 * crlat2 + b2 * srlat2);
    const ca = (alt + d) / r, sa = c2 * crlat * srlat / (r * d);
    const sp = new Float64Array(13), cp = new Float64Array(13), pp = new Float64Array(13);
    sp[1] = Math.sin(rlon); cp[0] = 1; cp[1] = Math.cos(rlon); pp[0] = 1;
    for (let m = 2; m <= 12; m++) { sp[m] = sp[1] * cp[m - 1] + cp[1] * sp[m - 1]; cp[m] = cp[1] * cp[m - 1] - sp[1] * sp[m - 1]; }
    const P = [], dP = [];
    for (let i = 0; i < 13; i++) { P.push(new Float64Array(13)); dP.push(new Float64Array(13)); }
    P[0][0] = 1;
    const aor = re / r;
    let ar = aor * aor, br = 0, bt = 0, bp = 0, bpp = 0;
    for (let n = 1; n <= 12; n++) {
      ar *= aor;
      for (let m = 0; m <= n; m++) {
        if (n === m) { P[m][n] = st * P[m - 1][n - 1]; dP[m][n] = st * dP[m - 1][n - 1] + ct * P[m - 1][n - 1]; }
        else if (n === 1 && m === 0) { P[m][n] = ct * P[m][n - 1]; dP[m][n] = ct * dP[m][n - 1] - st * P[m][n - 1]; }
        else {
          if (m > n - 2) { P[m][n - 2] = 0; dP[m][n - 2] = 0; }
          P[m][n] = ct * P[m][n - 1] - k[m][n] * P[m][n - 2];
          dP[m][n] = ct * dP[m][n - 1] - st * P[m][n - 1] - k[m][n] * dP[m][n - 2];
        }
        const g = c[m][n] + dt * cd[m][n], h = m ? c[n][m - 1] + dt * cd[n][m - 1] : 0;
        const t1 = m ? g * cp[m] + h * sp[m] : g * cp[m], t2 = m ? g * sp[m] - h * cp[m] : g * sp[m], par = ar * P[m][n];
        bt -= ar * t1 * dP[m][n];
        bp += m * t2 * par;
        br += (n + 1) * t1 * par;
        if (st === 0 && m === 1) { pp[n] = n === 1 ? pp[n - 1] : ct * pp[n - 1] - k[m][n] * pp[n - 2]; bpp += m * t2 * ar * pp[n]; }
      }
    }
    bp = st === 0 ? bpp : bp / st;
    const bx = -bt * ca - br * sa, by = bp;
    return deg(Math.atan2(by, bx));
  }

  /** EPSG:326xx شمال / 327xx جنوب */
  function utmFromEPSG(code) {
    const m = String(code).match(/(\d{5})$/);
    const e = m ? +m[1] : NaN;
    if (e >= 32601 && e <= 32660) return { zone: e - 32600, south: false, epsg: e };
    if (e >= 32701 && e <= 32760) return { zone: e - 32700, south: true, epsg: e };
    return null;
  }

  /* ---------- قارئ GeoTIFF/COG بالقراءة الجزئية ---------- */
  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
  const dvOf = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  function decodeValues(u8, type, count, le) {
    const dv = dvOf(u8), out = [];
    if (type === 2) return new TextDecoder().decode(u8).replace(/\0+$/, '');
    for (let i = 0; i < count; i++) {
      switch (type) {
        case 1: case 7: out.push(u8[i]); break;
        case 6: out.push(dv.getInt8(i)); break;
        case 3: out.push(dv.getUint16(i * 2, le)); break;
        case 8: out.push(dv.getInt16(i * 2, le)); break;
        case 4: out.push(dv.getUint32(i * 4, le)); break;
        case 9: out.push(dv.getInt32(i * 4, le)); break;
        case 11: out.push(dv.getFloat32(i * 4, le)); break;
        case 12: out.push(dv.getFloat64(i * 8, le)); break;
        case 16: case 18: out.push(Number(dv.getBigUint64(i * 8, le))); break;
        case 17: out.push(Number(dv.getBigInt64(i * 8, le))); break;
        case 5: out.push(dv.getUint32(i * 8, le) / (dv.getUint32(i * 8 + 4, le) || 1)); break;
        case 10: out.push(dv.getInt32(i * 8, le) / (dv.getInt32(i * 8 + 4, le) || 1)); break;
        default: out.push(0);
      }
    }
    return out;
  }

  /** يفتح ملف TIFF عبر دالة قراءة جزئية readRange(start, end) غير متزامنة، ويقرأ الصورة الأولى (الدقة الكاملة) */
  async function openTiff(readRange) {
    const head = await readRange(0, 65536);
    const get = async (off, len) => off + len <= head.length ? head.subarray(off, off + len) : readRange(off, off + len);
    const d0 = dvOf(head), bom = d0.getUint16(0, false);
    if (bom !== 0x4949 && bom !== 0x4D4D) throw new Error('ليس ملف TIFF');
    const le = bom === 0x4949, big = d0.getUint16(2, le) === 43;
    // يقرأ دليل صورة (IFD) واحداً ويعيد وسومه وموضع الدليل التالي
    async function ifdAt(ifd) {
      const cnt = dvOf(await get(ifd, big ? 8 : 2));
      const n = big ? Number(cnt.getBigUint64(0, le)) : cnt.getUint16(0, le);
      const es = big ? 20 : 12, ents = await get(ifd + (big ? 8 : 2), n * es + (big ? 8 : 4)), ed = dvOf(ents), tags = {};
      for (let i = 0; i < n; i++) {
        const p = i * es, tag = ed.getUint16(p, le), type = ed.getUint16(p + 2, le);
        const count = big ? Number(ed.getBigUint64(p + 4, le)) : ed.getUint32(p + 4, le);
        const size = (TYPE_SIZE[type] || 1) * count, inl = big ? 8 : 4, vo = p + (big ? 12 : 8);
        const bytes = size <= inl ? ents.subarray(vo, vo + size)
          : await get(big ? Number(ed.getBigUint64(vo, le)) : ed.getUint32(vo, le), size);
        tags[tag] = decodeValues(bytes, type, count, le);
      }
      const np = n * es;
      return { tags, next: big ? Number(ed.getBigUint64(np, le)) : ed.getUint32(np, le) };
    }
    const first = await ifdAt(big ? Number(d0.getBigUint64(8, le)) : d0.getUint32(4, le)), tags = first.tags;
    const one = (t, d) => tags[t] ? tags[t][0] : d;
    const T = {
      le, big, tags,
      width: one(256), height: one(257), bps: one(258, 1), compression: one(259, 1),
      spp: one(277, 1), predictor: one(317, 1), sampleFormat: one(339, 1),
      tileW: one(322), tileH: one(323), offsets: tags[324], counts: tags[325]
    };
    if (!T.tileW || !T.offsets) throw new Error('الملف غير مجزأ إلى مربعات (ليس COG)');
    if (T.spp !== 1) throw new Error('عدد القنوات غير مدعوم');
    // المرجع الجغرافي
    const scale = tags[33550], tie = tags[33922], mt = tags[34264];
    let x0, y0, sx, sy;
    if (scale && tie) { sx = scale[0]; sy = scale[1]; x0 = tie[3] - tie[0] * sx; y0 = tie[4] + tie[1] * sy; }
    else if (mt) { sx = mt[0]; sy = -mt[5]; x0 = mt[3]; y0 = mt[7]; }
    let epsg = null, pixelIsPoint = false;
    const gk = tags[34735];
    if (gk) for (let k = 4; k + 3 < gk.length; k += 4) {
      if (gk[k] === 1025 && gk[k + 1] === 0) pixelIsPoint = gk[k + 3] === 2;
      if (gk[k] === 3072 && gk[k + 1] === 0) epsg = gk[k + 3];
    }
    if (pixelIsPoint && sx) { x0 -= sx / 2; y0 += sy / 2; }
    T.geo = sx ? { x0, y0, sx, sy } : null;
    T.epsg = epsg;
    T.nodata = tags[42113] ? parseFloat(tags[42113]) : null;
    // المستويات المصغرة (overviews) داخل ملف COG: تُقرأ للمساحات الكبيرة بدل الدقة الكاملة
    T.ovr = [];
    let next = first.next, guard = 0;
    while (next && guard++ < 12 && T.geo) {
      let r;
      try { r = await ifdAt(next); } catch (e) { break; }
      const t = r.tags, o1 = (k, d) => t[k] ? t[k][0] : d, sub = o1(254, 0), w = o1(256), h = o1(257);
      if ((sub & 1) && !(sub & 4) && t[322] && t[324] && o1(277, 1) === 1 && w && h && w < T.width) {
        T.ovr.push({
          le, big, tags: t, width: w, height: h, bps: o1(258, T.bps), compression: o1(259, T.compression), spp: 1,
          predictor: o1(317, 1), sampleFormat: o1(339, T.sampleFormat), tileW: o1(322), tileH: o1(323), offsets: t[324], counts: t[325],
          geo: { x0: T.geo.x0, y0: T.geo.y0, sx: T.geo.sx * T.width / w, sy: T.geo.sy * T.height / h }, epsg, nodata: T.nodata
        });
      }
      next = r.next;
    }
    T.ovr.sort((p, q) => q.width - p.width);
    return T;
  }
  /** أخشن مستوى دقته (حجم بكسله) لا تتجاوز حجم خلية الشبكة، حتى لا نُنزّل تفاصيل لن تظهر */
  function tiffLevel(T, cell) {
    let best = T;
    if (cell && T.geo && T.ovr) for (const o of T.ovr) if (o.geo.sx <= cell * 1.05 && o.geo.sx > best.geo.sx) best = o;
    return best;
  }

  /** فك ضغط LZW بصيغة TIFF (MSB أولاً مع التغيير المبكر لعرض الرمز) */
  function lzwDecode(src, expected) {
    let out = new Uint8Array(Math.max(expected || 0, src.length * 3, 64)), op = 0;
    const grow = k => { if (op + k > out.length) { const o = new Uint8Array(Math.max(out.length * 2, op + k)); o.set(out); out = o; } };
    const ts = new Int32Array(4096), tl = new Int32Array(4096), total = src.length * 8;
    let bit = 0, width = 9, next = 258, ps = -1, pl = 0;
    const read = w => {
      if (bit + w > total) return 257;
      let v = 0;
      for (let i = 0; i < w; i++, bit++) v = (v << 1) | ((src[bit >> 3] >> (7 - (bit & 7))) & 1);
      return v;
    };
    for (;;) {
      const code = read(width);
      if (code === 257) break;
      if (code === 256) { width = 9; next = 258; ps = -1; continue; }
      let s, l;
      if (code < 256) { grow(1); out[op] = code; s = op; l = 1; }
      else if (code < next && ps >= 0) { l = tl[code]; grow(l); out.copyWithin(op, ts[code], ts[code] + l); s = op; }
      else if (ps >= 0) { grow(pl + 1); out.copyWithin(op, ps, ps + pl); out[op + pl] = out[ps]; s = op; l = pl + 1; }
      else throw new Error('LZW تالف');
      op += l;
      if (ps >= 0 && next < 4096) { ts[next] = ps; tl[next] = pl + 1; next++; }
      if (next + 1 >= (1 << width) && width < 12) width++;
      ps = s; pl = l;
    }
    return out.subarray(0, op);
  }

  /** يفك مربعاً واحداً ويعيد مصفوفة قيم بحجم المربع الكامل */
  async function decodeTile(raw, T, codecs) {
    const c = T.compression, bytesPer = T.bps / 8, nvals = T.tileW * T.tileH;
    let b;
    if (c === 1) b = raw;
    else if (c === 8 || c === 32946) b = await codecs.inflate(raw);
    else if (c === 5) b = lzwDecode(raw, nvals * bytesPer);
    else if (c === 50000 && codecs.zstd) b = await codecs.zstd(raw);
    else throw new Error('ضغط غير مدعوم في الملف (' + c + ')');
    const buf = new Uint8Array(nvals * bytesPer);
    buf.set(b.subarray(0, Math.min(b.length, buf.length)));
    let arr;
    if (bytesPer === 1) arr = buf;
    else if (bytesPer === 2) {
      if (!T.le) for (let i = 0; i < buf.length; i += 2) { const t = buf[i]; buf[i] = buf[i + 1]; buf[i + 1] = t; }
      arr = T.sampleFormat === 2 ? new Int16Array(buf.buffer) : new Uint16Array(buf.buffer);
    } else throw new Error('عمق البيانات غير مدعوم (' + T.bps + ' بت)');
    if (T.predictor === 2) {
      for (let y = 0; y < T.tileH; y++) {
        const r = y * T.tileW;
        for (let x = 1; x < T.tileW; x++) arr[r + x] += arr[r + x - 1];
      }
    }
    return arr;
  }

  /** يقرأ نافذة بكسلات (x0,y0,w,h) ويجلب المربعات اللازمة فقط */
  async function readWindow(T, x0, y0, w, h, readRange, codecs) {
    const Arr = T.bps === 8 ? Uint8Array : T.sampleFormat === 2 ? Int16Array : Uint16Array;
    const out = new Arr(w * h), across = Math.ceil(T.width / T.tileW);
    const tx0 = Math.max(0, Math.floor(x0 / T.tileW)), tx1 = Math.min(across - 1, Math.floor((x0 + w - 1) / T.tileW));
    const ty0 = Math.max(0, Math.floor(y0 / T.tileH)), ty1 = Math.min(Math.ceil(T.height / T.tileH) - 1, Math.floor((y0 + h - 1) / T.tileH));
    const jobs = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const idx = ty * across + tx, off = T.offsets[idx], cnt = T.counts[idx];
      if (!cnt) continue;
      jobs.push(readRange(off, off + cnt).then(raw => decodeTile(raw, T, codecs)).then(tile => {
        const gx = tx * T.tileW, gy = ty * T.tileH;
        const xa = Math.max(x0, gx), xb = Math.min(x0 + w, gx + T.tileW, T.width);
        const ya = Math.max(y0, gy), yb = Math.min(y0 + h, gy + T.tileH, T.height);
        for (let y = ya; y < yb; y++) {
          const src = (y - gy) * T.tileW + (xa - gx), dst = (y - y0) * w + (xa - x0);
          out.set(tile.subarray(src, src + (xb - xa)), dst);
        }
      }));
    }
    await Promise.all(jobs);
    return out;
  }

  /** إحداثيات UTM لمراكز خلايا شبكة N×N فوق مربع مركاتور */
  function utmGrid(box, N, utm) {
    const E = new Float64Array(N * N), Nn = new Float64Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const ll = unproject(box.x0 + (i + 0.5) / N * (box.x1 - box.x0), box.y0 + (j + 0.5) / N * (box.y1 - box.y0), box.z);
      const u = utmForward(ll.lat, ll.lng, utm.zone, utm.south);
      E[j * N + i] = u.E; Nn[j * N + i] = u.N;
    }
    return { E, N: Nn };
  }
  /** النافذة (بالبكسل) التي تغطي الشبكة في صورة ذات مرجع geo */
  function windowFor(grid, geo, T, pad) {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let k = 0; k < grid.E.length; k++) {
      const x = (grid.E[k] - geo.x0) / geo.sx, y = (geo.y0 - grid.N[k]) / geo.sy;
      if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y;
    }
    const x0 = clamp(Math.floor(a) - pad, 0, T.width - 1), y0 = clamp(Math.floor(c) - pad, 0, T.height - 1);
    const x1 = clamp(Math.ceil(b) + pad, x0 + 1, T.width), y1 = clamp(Math.ceil(d) + pad, y0 + 1, T.height);
    return { x0, y0, w: x1 - x0, h: y1 - y0 };
  }
  /** أخذ أقرب بكسل لكل خلية — بلا تنعيم حتى تبقى القيم حقيقية */
  function sampleNearest(win, data, grid, geo) {
    const n = grid.E.length, out = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const x = Math.floor((grid.E[k] - geo.x0) / geo.sx) - win.x0, y = Math.floor((geo.y0 - grid.N[k]) / geo.sy) - win.y0;
      out[k] = x >= 0 && y >= 0 && x < win.w && y < win.h ? data[y * win.w + x] : 0;
    }
    return out;
  }

  /* ---------- مؤشرات Sentinel-2 ---------- */
  // SCL: 0 بلا بيانات، 1 معيب، 3 ظل غيمة، 8 و9 غيوم، 10 سحب رقيقة
  const SCL_BAD = new Set([0, 1, 3, 8, 9, 10]);
  const NDVI_CLASSES = [
    { max: 0, c: [80, 120, 175], label: 'ماء أو سطح مبلل (أقل من 0)' },
    { max: 0.1, c: [150, 112, 78], label: 'صخر أو تربة عارية (0–0.1)' },
    { max: 0.2, c: [205, 172, 112], label: 'نبات نادر (0.1–0.2)' },
    { max: 0.4, c: [222, 214, 120], label: 'نبات خفيف أو متوسط (0.2–0.4)' },
    { max: 0.6, c: [104, 174, 72], label: 'نبات جيد (0.4–0.6)' },
    { max: 2, c: [24, 112, 46], label: 'نبات كثيف وصحي (أكثر من 0.6)' }
  ];
  const NDWI_CLASSES = [
    { max: -0.2, c: [150, 82, 40], label: 'جاف جداً (أقل من −0.2)' },
    { max: 0, c: [214, 160, 92], label: 'جاف (−0.2–0)' },
    { max: 0.2, c: [226, 222, 168], label: 'رطوبة متوسطة (0–0.2)' },
    { max: 0.4, c: [92, 170, 205], label: 'رطب (0.2–0.4)' },
    { max: 2, c: [28, 78, 170], label: 'رطب جداً (أكثر من 0.4)' }
  ];
  const RAMP_NDVI = ramp([[0, 80, 120, 175], [0.167, 150, 112, 78], [0.25, 205, 172, 112], [0.333, 230, 220, 135], [0.5, 150, 200, 90], [0.667, 70, 158, 60], [0.833, 22, 108, 44], [1, 10, 70, 30]]);
  const RAMP_NDWI = ramp([[0, 140, 70, 30], [0.31, 214, 160, 92], [0.46, 236, 228, 175], [0.62, 110, 185, 205], [0.77, 40, 115, 195], [1, 18, 48, 140]]);

  /**
   * يحسب NDVI = (NIR−Red)/(NIR+Red) و NDWI (صيغة Gao/NDMI) = (NIR−SWIR16)/(NIR+SWIR16)
   * من قيم خام مع scale و offset لكل قناة، ويقنّع الغيوم والظلال وانعدام البيانات حسب SCL
   */
  function s2Indices(b, cal) {
    const n = b.red.length, ndvi = new Float32Array(n), ndwi = new Float32Array(n), mask = new Uint8Array(n);
    const R = (v, k) => v * cal[k].scale + cal[k].offset;
    let nodata = 0, cloud = 0;
    for (let i = 0; i < n; i++) {
      const s = b.scl[i];
      if (!b.red[i] || !b.nir[i] || s === 0) { mask[i] = 2; nodata++; ndvi[i] = ndwi[i] = NaN; continue; }
      if (SCL_BAD.has(s)) { mask[i] = 1; cloud++; }
      const r = R(b.red[i], 'red'), ni = R(b.nir[i], 'nir'), sw = b.swir16[i] ? R(b.swir16[i], 'swir16') : NaN;
      ndvi[i] = ni + r > 1e-4 ? clamp((ni - r) / (ni + r), -1, 1) : NaN;
      ndwi[i] = ni + sw > 1e-4 ? clamp((ni - sw) / (ni + sw), -1, 1) : NaN;
    }
    const valid = n - nodata;
    return { ndvi, ndwi, mask, cloudShare: valid ? cloud / valid : 1, validShare: valid / n };
  }

  /** تلوين مؤشر بفئات ثابتة، مع تظليل الغيوم وشفافية انعدام البيانات */
  function layerIndex(vals, mask, N, kind) {
    const cls = kind === 'ndvi' ? NDVI_CLASSES : NDWI_CLASSES, rp = kind === 'ndvi' ? RAMP_NDVI : RAMP_NDWI;
    const lo = kind === 'ndvi' ? -0.2 : -0.6, span = kind === 'ndvi' ? 1.2 : 1.3;
    const out = new Uint8ClampedArray(N * N * 4), share = new Float64Array(cls.length);
    let sum = 0, cnt = 0;
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const x = p % N, y = (p / N) | 0, v = vals[p];
      if (mask[p] === 2 || isNaN(v)) { out[i + 3] = 0; continue; }
      if (mask[p] === 1) {
        const g = (x + y) % 6 < 2 ? 90 : 150;
        out[i] = out[i + 1] = out[i + 2] = g; out[i + 3] = 235;
        continue;
      }
      const c = rp((v - lo) / span);
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
      share[cls.findIndex(k => v < k.max)]++; sum += v; cnt++;
    }
    for (let k = 0; k < share.length; k++) share[k] = cnt ? share[k] / cnt : 0;
    return { w: N, h: N, data: out, stats: { mean: cnt ? sum / cnt : NaN, share, clear: cnt / (N * N) } };
  }

  /* ---------- الوضع الجيولوجي (نسب قنوات Sentinel-2) ---------- */
  // نسب Sentinel-2 الجيولوجية (van der Meer وزملاؤه 2014، ونظائرها في ASTER):
  //   4/2   أكاسيد الحديد          11/8  أكاسيد الحديد الثلاثي  (12/8)+(3/4) الحديد الثنائي
  //   11/4  القبعة الحديدية (Gossan) 11/12 الطين والهيدروكسيل (واللاتريت)   12-11-2 تركيب ألوان للصخور
  // القناع: 0 صالح، 1 غيوم أو ظلال، 2 بلا بيانات، 3 نبات (NDVI > 0.3)، 4 ماء
  function s2Geology(b, cal) {
    const n = b.red.length, R = (v, k) => Math.max(v * cal[k].scale + cal[k].offset, 0.005);
    const F = () => new Float32Array(n);
    const fe = F(), fo = F(), ferrous = F(), gossan = F(), clay = F(), ndvi = F(), mask = new Uint8Array(n);
    const refl = { blue: F(), green: F(), red: F(), nir: F(), swir16: F(), swir22: F() };
    const comp = { r: refl.swir22, g: refl.swir16, b: refl.blue };
    let nodata = 0, cloud = 0, veg = 0;
    for (let i = 0; i < n; i++) {
      const s = b.scl[i];
      if (!b.red[i] || !b.blue[i] || !b.green[i] || !b.nir[i] || !b.swir16[i] || !b.swir22[i] || s === 0) {
        mask[i] = 2; nodata++;
        fe[i] = fo[i] = ferrous[i] = gossan[i] = clay[i] = ndvi[i] = NaN;
        for (const k in refl) refl[k][i] = NaN;
        continue;
      }
      const bl = R(b.blue[i], 'blue'), gr = R(b.green[i], 'green'), rd = R(b.red[i], 'red'), ni = R(b.nir[i], 'nir'), s1 = R(b.swir16[i], 'swir16'), s2 = R(b.swir22[i], 'swir22');
      refl.blue[i] = bl; refl.green[i] = gr; refl.red[i] = rd; refl.nir[i] = ni; refl.swir16[i] = s1; refl.swir22[i] = s2;
      fe[i] = rd / bl; fo[i] = s1 / ni; ferrous[i] = s2 / ni + gr / rd; gossan[i] = s1 / rd; clay[i] = s1 / s2;
      ndvi[i] = (ni - rd) / (ni + rd);
      if (SCL_BAD.has(s)) { mask[i] = 1; cloud++; }
      else if (s === 6) mask[i] = 4;
      else if (ndvi[i] > 0.3) { mask[i] = 3; veg++; }
    }
    const valid = n - nodata;
    return { fe, fo, ferrous, gossan, clay, ndvi, mask, comp, refl, cloudShare: valid ? cloud / valid : 1, vegShare: valid ? veg / valid : 0, validShare: valid / n };
  }

  /** قيم ومتجهات ذاتية لمصفوفة متماثلة صغيرة (طريقة Jacobi) */
  function jacobiEigen(A) {
    const n = A.length, a = A.map(r => r.slice()), V = A.map((r, i) => r.map((_, j) => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
      if (off < 1e-20) break;
      for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const kp = a[k][p], kq = a[k][q]; a[k][p] = c * kp - s * kq; a[k][q] = s * kp + c * kq; }
        for (let k = 0; k < n; k++) { const pk = a[p][k], qk = a[q][k]; a[p][k] = c * pk - s * qk; a[q][k] = s * pk + c * qk; }
        for (let k = 0; k < n; k++) { const kp = V[k][p], kq = V[k][q]; V[k][p] = c * kp - s * kq; V[k][q] = s * kp + c * kq; }
      }
    }
    return a.map((r, i) => ({ value: r[i], vector: V.map(row => row[i]) })).sort((x, y) => y.value - x.value);
  }

  /**
   * تقنية Crosta (اختيار المكوّن الرئيسي الموجّه بالخاصية): تحليل مكونات رئيسية لأربع قنوات معيارية،
   * ثم اختيار المكوّن الذي تتعاكس فيه إشارتا قناة الانعكاس (hi) وقناة الامتصاص (lo) بأكبر وزن،
   * وتوجيهه بحيث تكون القيم العالية = المعدن المستهدف.
   */
  function crosta(refl, mask, keys, hi, lo) {
    const n = mask.length, idx = [];
    for (let i = 0; i < n; i++) if (!mask[i] && keys.every(k => !isNaN(refl[k][i]))) idx.push(i);
    if (idx.length < 50) return null;
    const m = keys.length, mean = new Array(m).fill(0), sd = new Array(m).fill(0);
    keys.forEach((k, a) => { for (const i of idx) mean[a] += refl[k][i]; mean[a] /= idx.length; });
    keys.forEach((k, a) => { for (const i of idx) sd[a] += (refl[k][i] - mean[a]) ** 2; sd[a] = Math.sqrt(sd[a] / idx.length) || 1e-9; });
    const C = keys.map(() => new Array(m).fill(0));
    for (const i of idx) {
      const z = keys.map((k, a) => (refl[k][i] - mean[a]) / sd[a]);
      for (let a = 0; a < m; a++) for (let b2 = a; b2 < m; b2++) C[a][b2] += z[a] * z[b2];
    }
    for (let a = 0; a < m; a++) for (let b2 = a; b2 < m; b2++) { C[a][b2] /= idx.length; C[b2][a] = C[a][b2]; }
    const eig = jacobiEigen(C), ih = keys.indexOf(hi), il = keys.indexOf(lo);
    let best = -1, bestScore = -Infinity;
    eig.forEach((e, j) => {
      const v = e.vector, opposite = v[ih] * v[il] < 0;
      const sc = opposite ? Math.abs(v[ih]) + Math.abs(v[il]) : Math.abs(v[ih] - v[il]) - 2;
      if (sc > bestScore) { bestScore = sc; best = j; }
    });
    let v = eig[best].vector.slice();
    if (v[ih] < 0) v = v.map(x => -x);
    const score = new Float32Array(n).fill(NaN);
    for (const i of idx) { let s = 0; keys.forEach((k, a) => { s += v[a] * (refl[k][i] - mean[a]) / sd[a]; }); score[i] = s; }
    const total = eig.reduce((s, e) => s + Math.max(e.value, 0), 0) || 1;
    return { score, pc: best + 1, share: Math.max(eig[best].value, 0) / total, loadings: keys.map((k, a) => ({ band: k, w: v[a] })) };
  }

  /**
   * تطابق المؤشرات: لكل خلية يُعدّ كم مؤشراً من مجموعة الحديد ومن مجموعة الطين يقع ضمن أعلى 15% في المربع.
   * أحمر داكن: حديد ≥ 2 مع طين ≥ 1 · برتقالي محمر: حديد 1 مع طين 1 · أصفر: طين فقط · برتقالي: حديد فقط
   */
  function layerConvergence(ironList, clayList, mask, base, N) {
    const thr = list => list.map(v => quant(validSorted(v), 0.85));
    const ti = thr(ironList), tc = thr(clayList), out = new Uint8ClampedArray(N * N * 4);
    let strong = 0, both = 0, clayOnly = 0, ironOnly = 0, valid = 0;
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const m = mask[p];
      if (m === 1 || m === 2) { paintMask(out, i, m, p % N, (p / N) | 0); continue; }
      const g = (0.299 * base[i] + 0.587 * base[i + 1] + 0.114 * base[i + 2]) * 0.5;
      out[i] = out[i + 1] = out[i + 2] = g; out[i + 3] = 255;
      if (m) continue;
      valid++;
      let ni = 0, nc = 0;
      ironList.forEach((v, j) => { if (v[p] > ti[j]) ni++; });
      clayList.forEach((v, j) => { if (v[p] > tc[j]) nc++; });
      let col = null, a = 0;
      if (ni >= 2 && nc >= 1) { strong++; col = [205, 15, 40]; a = 1; }
      else if (ni >= 1 && nc >= 1) { both++; col = [245, 95, 40]; a = 0.9; }
      else if (nc) { clayOnly++; col = [240, 210, 60]; a = 0.55; }
      else if (ni) { ironOnly++; col = [240, 150, 50]; a = 0.55; }
      if (col) for (let k = 0; k < 3; k++) out[i + k] = g * (1 - a) + col[k] * a;
    }
    const d = valid || 1;
    return { w: N, h: N, data: out, stats: { strong: strong / d, both: both / d, clayOnly: clayOnly / d, ironOnly: ironOnly / d } };
  }

  const RAMP_DEPTH = ramp([[0, 150, 225, 245], [0.5, 50, 140, 230], [1, 15, 40, 150]]);
  /**
   * المنخفضات المغلقة (حفر انهدام محتملة): عمق = (نموذج الارتفاع بعد ملء المنخفضات) − (الأصل).
   * تُحسب على الشبكة الموسّعة ثم تُقص، وتُحذف المنخفضات الأقل عمقاً من minDepth أو الأصغر من minArea.
   */
  function depressions(Eext, M, off, N, cs, minDepth, minArea) {
    const Fl = Float64Array.from(Eext), closed = new Uint8Array(M * M), heap = new MinHeap();
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      if (x === 0 || y === 0 || x === M - 1 || y === M - 1) { closed[y * M + x] = 1; heap.push(Fl[y * M + x], y * M + x); }
    }
    while (heap.size()) {
      const c = heap.pop(), cx = c % M, cy = (c / M) | 0;
      for (const [dx, dy] of D8) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= M || ny >= M) continue;
        const k = ny * M + nx;
        if (closed[k]) continue;
        closed[k] = 1;
        if (Fl[k] < Fl[c]) Fl[k] = Fl[c];
        heap.push(Fl[k], k);
      }
    }
    const d = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const k = (y + off) * M + x + off; d[y * N + x] = Fl[k] - Eext[k]; }
    const lab = new Int32Array(N * N).fill(-1), comps = [];
    for (let s = 0; s < N * N; s++) {
      if (lab[s] !== -1 || d[s] < minDepth) continue;
      const q = [s], cells = [];
      lab[s] = comps.length;
      while (q.length) {
        const c = q.pop(), cx = c % N, cy = (c / N) | 0;
        cells.push(c);
        for (const [dx, dy] of D8) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
          const k = ny * N + nx;
          if (lab[k] === -1 && d[k] >= minDepth) { lab[k] = comps.length; q.push(k); }
        }
      }
      let maxD = 0, deep = s;
      for (const c of cells) if (d[c] > maxD) { maxD = d[c]; deep = c; }
      comps.push({ id: comps.length, cells, depth: maxD, area: cells.length * cs * cs, x: deep % N + 0.5, y: ((deep / N) | 0) + 0.5, keep: cells.length * cs * cs >= minArea });
    }
    const kept = comps.filter(c => c.keep).sort((a, b) => b.depth - a.depth);
    // القبول باللبّ (≥ minDepth على هكتار) يتجاهل حفر الضجيج الضيقة، أما المساحة والعمق المعروضان فللوعاء كله: كل خلية
    // أعمق من rim متصلة باللبّ. وإن تشارك منخفضان وعاءً واحداً فلكلٍّ ما ينحدر إليه الماء (أشد انحدار D8 من الأدنى إلى
    // الأعلى)، وما ينحدر إلى حفرة غير مقبولة يُلحق بأقرب جار (بحث بالعرض)
    const rim = Math.min(0.25, minDepth / 2), own = new Int32Array(N * N).fill(-1), inB = new Uint8Array(N * N), bowl = [];
    const zAt = k => Eext[(((k / N) | 0) + off) * M + (k % N) + off], nb = (c, f) => {
      const cx = c % N, cy = (c / N) | 0;
      for (const [dx, dy] of D8) { const nx = cx + dx, ny = cy + dy; if (nx >= 0 && ny >= 0 && nx < N && ny < N) f(ny * N + nx, dx && dy ? Math.SQRT2 : 1); }
    };
    kept.forEach((c, i) => { c.n = 0; c.edge = false; for (const k of c.cells) { own[k] = i; inB[k] = 1; bowl.push(k); } });
    for (let i = 0; i < bowl.length; i++) nb(bowl[i], k => { if (!inB[k] && d[k] > rim) { inB[k] = 1; bowl.push(k); } });
    const byZ = bowl.filter(k => own[k] < 0).sort((a, b) => zAt(a) - zAt(b));
    for (const c of byZ) {
      let best = -1, bs = 0;
      nb(c, (k, L) => { const s = (zAt(c) - zAt(k)) / L; if (inB[k] && s > bs) { bs = s; best = k; } });
      if (best >= 0 && own[best] >= 0) own[c] = own[best];
    }
    const left = bowl.filter(k => own[k] >= 0);
    for (let i = 0; i < left.length; i++) nb(left[i], k => { if (inB[k] && own[k] < 0) { own[k] = own[left[i]]; left.push(k); } });
    const dk = new Float32Array(N * N);
    for (const k of bowl) {
      const o = kept[own[k]], cx = k % N, cy = (k / N) | 0;
      o.n++; dk[k] = d[k];
      // edge: الوعاء يبلغ حافة المربع فقد يمتد خارجه، فمساحته (وعمقه إن لم تُوسَّع الشبكة) حد أدنى
      if (cx <= 1 || cy <= 1 || cx >= N - 2 || cy >= N - 2) o.edge = true;
    }
    for (const c of kept) c.area = c.n * cs * cs;
    const Ein = crop(Eext, M, off, N), { shade } = terrainDerivatives(Ein, N, cs), out = new Uint8ClampedArray(N * N * 4);
    const maxD = kept.length ? kept[0].depth : minDepth;
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const g = 60 + 150 * shade[p];
      out[i] = g; out[i + 1] = g * 0.97; out[i + 2] = g * 0.92; out[i + 3] = 255;
      if (dk[p] > 0) {
        const c = RAMP_DEPTH((dk[p] - minDepth) / Math.max(maxD - minDepth, 0.5));
        for (let k = 0; k < 3; k++) out[i + k] = out[i + k] * 0.15 + c[k] * 0.85;
      }
    }
    return {
      w: N, h: N, data: out, segs: isolines(dk, N, [minDepth * 0.999]), depth: dk,
      comps: kept.map(({ cells, ...c }) => c),
      stats: { count: kept.length, maxDepth: kept.length ? kept[0].depth : 0, area: kept.reduce((s, c) => s + c.area, 0) }
    };
  }

  /** متوسط 3×3 يتجاهل الخلايا المقنّعة — للعرض فقط، والتصدير يبقى بالقيم الخام */
  function nanBlur(v, mask, N) {
    const out = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      if (mask[i]) { out[i] = NaN; continue; }
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
        const j = yy * N + xx;
        if (!mask[j] && !isNaN(v[j])) { s += v[j]; c++; }
      }
      out[i] = c ? s / c : NaN;
    }
    return out;
  }
  const quant = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))] : NaN;
  function validSorted(v) {
    const a = [];
    for (let i = 0; i < v.length; i++) if (!isNaN(v[i])) a.push(v[i]);
    return Float32Array.from(a).sort();
  }

  /** خطوط تساوي لمستويات محددة، تتخطى الخلايا التي فيها قيم مقنّعة */
  function isolines(E, N, levels) {
    const segs = [];
    for (const lv of levels) {
      for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) {
        const a = E[y * N + x], b = E[y * N + x + 1], c = E[(y + 1) * N + x + 1], d = E[(y + 1) * N + x];
        if (isNaN(a) || isNaN(b) || isNaN(c) || isNaN(d)) continue;
        let idx = 0;
        if (a >= lv) idx |= 8; if (b >= lv) idx |= 4; if (c >= lv) idx |= 2; if (d >= lv) idx |= 1;
        if (idx === 0 || idx === 15) continue;
        const t = (p, q) => (lv - p) / ((q - p) || 1e-9);
        const top = [x + t(a, b), y], right = [x + 1, y + t(b, c)], bottom = [x + t(d, c), y + 1], left = [x, y + t(a, d)];
        const add = (p, q) => segs.push({ x1: p[0], y1: p[1], x2: q[0], y2: q[1], lv });
        switch (idx) {
          case 1: case 14: add(left, bottom); break;
          case 2: case 13: add(bottom, right); break;
          case 3: case 12: add(left, right); break;
          case 4: case 11: add(top, right); break;
          case 6: case 9: add(top, bottom); break;
          case 7: case 8: add(left, top); break;
          case 5: add(left, top); add(bottom, right); break;
          case 10: add(top, right); add(left, bottom); break;
        }
      }
    }
    return segs;
  }

  const RAMP_RAINBOW = ramp([[0, 38, 40, 160], [0.2, 30, 120, 220], [0.4, 40, 190, 170], [0.55, 110, 200, 70], [0.7, 240, 220, 50], [0.85, 240, 130, 30], [1, 190, 20, 30]]);
  function paintMask(out, i, m, x, y) {
    if (m === 2) { out[i + 3] = 0; return; }
    const h = (x + y) % 6 < 2;
    const c = m === 1 ? (h ? [90, 90, 90] : [150, 150, 150]) : m === 3 ? (h ? [30, 70, 36] : [62, 110, 64]) : [60, 92, 140];
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 225;
  }

  /** طبقة نسبة بأسلوب Surfer: تدرّج لوني + خطوط تساوي + خط الشذوذ (المتوسط + 1.5 انحراف معياري) */
  function layerRatio(vals, mask, N) {
    const sm = nanBlur(vals, mask, N), s = validSorted(sm);
    let mean = 0, sd = 0;
    for (const v of s) mean += v;
    mean /= s.length || 1;
    for (const v of s) sd += (v - mean) ** 2;
    sd = Math.sqrt(sd / (s.length || 1));
    const lo = quant(s, 0.02), hi = Math.max(quant(s, 0.98), lo + 1e-6), thr = mean + 1.5 * sd;
    let above = 0;
    for (const v of s) if (v > thr) above++;
    const out = new Uint8ClampedArray(N * N * 4);
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const x = p % N, y = (p / N) | 0;
      if (mask[p] || isNaN(sm[p])) { paintMask(out, i, mask[p] || 2, x, y); continue; }
      const c = RAMP_RAINBOW((sm[p] - lo) / (hi - lo));
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
    }
    const levels = [0.2, 0.4, 0.6, 0.8].map(q => quant(s, q));
    return {
      w: N, h: N, data: out, smooth: sm,
      segs: s.length ? isolines(sm, N, levels) : [], anomaly: s.length ? isolines(sm, N, [thr]) : [],
      stats: { mean, sd, thr, lo, hi, share: s.length ? above / s.length : 0, n: s.length, p50: quant(s, 0.5) }
    };
  }

  /** تركيب ألوان جيولوجي: أحمر = 12، أخضر = 11، أزرق = 2 (تمديد 2%–98% لكل قناة) */
  function layerComposite(comp, mask, N) {
    const chans = [comp.r, comp.g, comp.b].map(a => {
      const v = [];
      for (let i = 0; i < a.length; i++) if (mask[i] !== 1 && mask[i] !== 2) v.push(a[i]);
      const s = Float32Array.from(v).sort();
      return [quant(s, 0.02), Math.max(quant(s, 0.98), quant(s, 0.02) + 1e-6)];
    });
    const out = new Uint8ClampedArray(N * N * 4);
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const m = mask[p];
      if (m === 1 || m === 2) { paintMask(out, i, m, p % N, (p / N) | 0); continue; }
      [comp.r, comp.g, comp.b].forEach((a, k) => { out[i + k] = clamp((a[p] - chans[k][0]) / (chans[k][1] - chans[k][0]), 0, 1) * 255; });
      out[i + 3] = 255;
    }
    return { w: N, h: N, data: out };
  }

  /** تظليل من أربع جهات (0° و45° و90° و135°) حتى لا تختفي خطوط تمتد باتجاه الضوء */
  function multiHillshade(E, N, cs) {
    const out = new Float32Array(N * N), at = (x, y) => E[clamp(y, 0, N - 1) * N + clamp(x, 0, N - 1)];
    const zen = rad(45), azis = [0, 45, 90, 135].map(a => rad((360 - a + 90) % 360));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1), d = at(x - 1, y), f = at(x + 1, y),
        g = at(x - 1, y + 1), hh = at(x, y + 1), i = at(x + 1, y + 1);
      const dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * cs), dzdy = ((g + 2 * hh + i) - (a + 2 * b + c)) / (8 * cs);
      const s = Math.atan(Math.hypot(dzdx, dzdy));
      let asp = Math.atan2(dzdy, -dzdx);
      if (asp < 0) asp += 2 * Math.PI;
      let sum = 0;
      for (const az of azis) sum += clamp(Math.cos(zen) * Math.cos(s) + Math.sin(zen) * Math.sin(s) * Math.cos(az - asp), 0, 1);
      out[y * N + x] = sum / azis.length;
    }
    return out;
  }
  /** خطوط التضاريس: حواف التظليل المتعدد، وهي ما يبحث فيه الجيولوجي عن الصدوع المحتملة */
  function layerLineaments(E, N, cs) {
    const hs = multiHillshade(E, N, cs), img = { w: N, h: N, data: new Uint8ClampedArray(N * N * 4) };
    for (let p = 0; p < N * N; p++) { const v = hs[p] * 255; img.data[p * 4] = img.data[p * 4 + 1] = img.data[p * 4 + 2] = v; img.data[p * 4 + 3] = 255; }
    const e = layerEdges(img);
    for (let p = 0; p < N * N; p++) {
      const k = p * 4, g = hs[p] * 120 + 40;
      e.data[k] = Math.max(e.data[k], g); e.data[k + 1] = Math.max(e.data[k + 1], g * 0.95); e.data[k + 2] = Math.max(e.data[k + 2], g * 0.85);
    }
    return e;
  }

  /* ---------- استوديو الأقمار: القنوات، المؤشرات، المعادلات، التغيّر، التصنيف، GeoTIFF ---------- */
  // قنوات Sentinel-2 L2A ومفاتيحها في فهرس Earth Search (الطول الموجي المركزي بالنانومتر والدقة بالمتر)
  const S2_BANDS = {
    B1: { key: 'coastal', nm: 443, res: 60, name: 'الساحلي' },
    B2: { key: 'blue', nm: 490, res: 10, name: 'الأزرق' },
    B3: { key: 'green', nm: 560, res: 10, name: 'الأخضر' },
    B4: { key: 'red', nm: 665, res: 10, name: 'الأحمر' },
    B5: { key: 'rededge1', nm: 705, res: 20, name: 'الحافة الحمراء 1' },
    B6: { key: 'rededge2', nm: 740, res: 20, name: 'الحافة الحمراء 2' },
    B7: { key: 'rededge3', nm: 783, res: 20, name: 'الحافة الحمراء 3' },
    B8: { key: 'nir', nm: 842, res: 10, name: 'تحت الأحمر القريب' },
    B8A: { key: 'nir08', nm: 865, res: 20, name: 'تحت الأحمر القريب الضيق' },
    B9: { key: 'nir09', nm: 945, res: 60, name: 'بخار الماء' },
    B11: { key: 'swir16', nm: 1610, res: 20, name: 'تحت الأحمر القصير 1' },
    B12: { key: 'swir22', nm: 2190, res: 20, name: 'تحت الأحمر القصير 2' }
  };
  const BAND_ALIAS = { coastal: 'B1', blue: 'B2', green: 'B3', red: 'B4', re1: 'B5', re2: 'B6', re3: 'B7', nir: 'B8', nir08: 'B8A', swir1: 'B11', swir2: 'B12' };

  const S2_COMBOS = [
    { id: 'natural', name: 'ألوان طبيعية', bands: ['B4', 'B3', 'B2'], what: 'كما تراه العين تقريباً.' },
    { id: 'natural_atm', name: 'طبيعية بلا ضباب', bands: ['B12', 'B8', 'B3'], what: 'ألوان قريبة من الطبيعية مع تقليل أثر الضباب والغبار في الجو.' },
    { id: 'false', name: 'ألوان كاذبة للنبات', bands: ['B8', 'B4', 'B3'], what: 'النبات الحي أحمر ساطع، والمباني زرقاء رمادية، والماء داكن.' },
    { id: 'healthy', name: 'النبات الصحي', bands: ['B8', 'B11', 'B2'], what: 'النبات النشيط أخضر برتقالي زاهٍ، والنبات المجهَد أو الجاف باهت.' },
    { id: 'veg_anal', name: 'تحليل النبات', bands: ['B11', 'B8', 'B4'], what: 'يميّز أنواع الغطاء النباتي ودرجات كثافته بتباين واضح.' },
    { id: 'agri', name: 'زراعة', bands: ['B11', 'B8', 'B2'], what: 'المحاصيل الصحية خضراء زاهية، والتربة العارية بنية أو بنفسجية.' },
    { id: 'swir', name: 'الأشعة القصيرة', bands: ['B12', 'B8A', 'B4'], what: 'يُظهر الرطوبة: النبات أخضر، والتربة الجافة بنية، والماء أسود.' },
    { id: 'geology', name: 'جيولوجيا', bands: ['B12', 'B11', 'B2'], what: 'يبرز اختلاف الصخور والتربة في الأراضي الجرداء.' },
    { id: 'urban', name: 'المدن', bands: ['B12', 'B11', 'B4'], what: 'المناطق المبنية والطرق بألوان بنفسجية ورمادية واضحة.' },
    { id: 'landwater', name: 'أرض وماء', bands: ['B8', 'B11', 'B4'], what: 'يفصل اليابسة عن الماء بوضوح، ويُظهر حدود البرك والسدود.' },
    { id: 'atmo', name: 'اختراق الضباب', bands: ['B12', 'B11', 'B8A'], what: 'يرى عبر الدخان والضباب الخفيف، والحرائق النشطة فيه ساطعة.' },
    { id: 'bathy', name: 'الأعماق الضحلة', bands: ['B4', 'B3', 'B1'], what: 'يُبرز قاع المياه الضحلة الصافية والرواسب العالقة. القناة B1 دقتها 60 م.' }
  ];
  // تصنيف المساحة حسب عتبات معروفة (تقريبية) لبعض المؤشرات
  const CLS_VEG = [
    { max: 0, c: [80, 120, 175], label: 'ماء أو سطح مبلل' }, { max: 0.1, c: [150, 112, 78], label: 'صخر أو تربة عارية' },
    { max: 0.2, c: [205, 172, 112], label: 'نبات نادر' }, { max: 0.4, c: [222, 214, 120], label: 'نبات خفيف أو متوسط' },
    { max: 0.6, c: [104, 174, 72], label: 'نبات جيد' }, { max: Infinity, c: [24, 112, 46], label: 'نبات كثيف وصحي' }];
  const CLS_WATER = [{ max: 0, c: [196, 170, 120], label: 'يابسة' }, { max: Infinity, c: [40, 110, 200], label: 'ماء غالباً' }];
  const CLS_SNOW = [{ max: 0.4, c: [150, 130, 110], label: 'بلا ثلج' }, { max: Infinity, c: [235, 245, 255], label: 'ثلج أو جليد غالباً' }];
  const CLS_MOIST = [
    { max: -0.2, c: [150, 82, 40], label: 'جاف جداً أو تربة عارية' }, { max: 0, c: [214, 160, 92], label: 'إجهاد مائي' },
    { max: 0.2, c: [226, 222, 168], label: 'رطوبة متوسطة' }, { max: 0.4, c: [92, 170, 205], label: 'رطب' }, { max: Infinity, c: [28, 78, 170], label: 'رطب جداً' }];
  // كل مؤشر معادلة نصية تُحسب بالمفسّر نفسه الذي تُحسب به المعادلات الخاصة
  const S2_INDICES = [
    { id: 'ndvi', abbr: 'NDVI', g: 'veg', name: 'كثافة النبات', f: '(B8-B4)/(B8+B4)', lo: -0.2, hi: 1, ramp: 'ndvi', kind: 'nd', cls: CLS_VEG,
      what: 'أشهر مؤشر للنبات: فوق 0.5 نبات كثيف، وقرب الصفر تربة أو صخر، وتحت الصفر ماء.' },
    { id: 'evi', abbr: 'EVI', g: 'veg', name: 'النبات المحسّن', f: '2.5*(B8-B4)/(B8+6*B4-7.5*B2+1)', lo: -0.2, hi: 1, ramp: 'ndvi', kind: 'nd', cls: CLS_VEG,
      what: 'مثل NDVI لكنه لا يتشبع فوق النبات الكثيف، ويقل فيه أثر الغلاف الجوي.' },
    { id: 'savi', abbr: 'SAVI', g: 'veg', name: 'النبات مع تصحيح التربة', f: '1.5*(B8-B4)/(B8+B4+0.5)', lo: -0.2, hi: 1, ramp: 'ndvi', kind: 'nd', cls: CLS_VEG,
      what: 'أنسب من NDVI حين يكون النبات متفرقاً والتربة ظاهرة، كالمراعي والبادية.' },
    { id: 'msavi', abbr: 'MSAVI', g: 'veg', name: 'النبات المتفرق', f: '(2*B8+1-sqrt((2*B8+1)^2-8*(B8-B4)))/2', lo: -0.2, hi: 1, ramp: 'ndvi', kind: 'nd', cls: CLS_VEG,
      what: 'يضبط تصحيح التربة تلقائياً، ويناسب بدايات نمو المحاصيل.' },
    { id: 'arvi', abbr: 'ARVI', g: 'veg', name: 'النبات المقاوم للغبار', f: '(B8-(2*B4-B2))/(B8+(2*B4-B2))', lo: -0.2, hi: 1, ramp: 'ndvi', kind: 'nd', cls: CLS_VEG,
      what: 'مثل NDVI لكنه يصحّح أثر الغبار والضباب بالقناة الزرقاء، فيناسب الأجواء المغبرة.' },
    { id: 'gndvi', abbr: 'GNDVI', g: 'veg', name: 'الكلوروفيل', f: '(B8-B3)/(B8+B3)', lo: -0.2, hi: 1, ramp: 'ndvi', kind: 'nd',
      what: 'أحسّ من NDVI بتركيز الكلوروفيل، ويفيد في متابعة التسميد في مراحل النمو المتقدمة.' },
    { id: 'gci', abbr: 'GCI', g: 'veg', name: 'الكلوروفيل الأخضر', f: 'B8/B3-1', lo: 0, hi: 8, ramp: 'ndvi', kind: 'ratio',
      what: 'يقدّر كمية الكلوروفيل في الأوراق، ويساعد على تقدير حاجة المحصول للنيتروجين.' },
    { id: 'ndre', abbr: 'NDRE', g: 'veg', name: 'الحافة الحمراء', f: '(B8A-B5)/(B8A+B5)', lo: -0.1, hi: 0.7, ramp: 'ndvi', kind: 'nd',
      what: 'يقيس صحة النبات بقنوات الحافة الحمراء، ويكشف الإجهاد مبكراً في المحاصيل الكثيفة. دقته 20 م.' },
    { id: 'cire', abbr: 'CIre', g: 'veg', name: 'الكلوروفيل بالحافة الحمراء', f: 'B7/B5-1', lo: 0, hi: 5, ramp: 'ndvi', kind: 'ratio',
      what: 'يرتبط بكمية الكلوروفيل في الأوراق؛ القيم الأعلى نبات أكثر خضرة. دقته 20 م.' },
    { id: 'sipi', abbr: 'SIPI', g: 'veg', name: 'إجهاد النبات', f: '(B8-B2)/(B8-B4)', lo: 0.8, hi: 1.8, ramp: 'rainbow', kind: 'ratio',
      what: 'نسبة الصبغات الصفراء إلى الكلوروفيل: ارتفاعه علامة إجهاد أو بداية اصفرار. يُقرأ فوق النبات فقط.' },
    { id: 'psri', abbr: 'PSRI', g: 'veg', name: 'شيخوخة النبات', f: '(B4-B2)/B6', lo: -0.2, hi: 0.4, ramp: 'rainbow', kind: 'nd',
      what: 'يرتفع مع اصفرار الأوراق ونضج المحصول، فيفيد في تقدير موعد الحصاد.' },
    { id: 'vari', abbr: 'VARI', g: 'veg', name: 'الخضرة بالألوان المرئية', f: '(B3-B4)/(B3+B4-B2)', lo: -0.4, hi: 0.4, ramp: 'ndvi', kind: 'nd',
      what: 'يقدّر الخضرة من الألوان المرئية فقط، ويقل فيه أثر الغلاف الجوي.' },
    { id: 'ndwi', abbr: 'NDWI', g: 'water', name: 'المسطحات المائية', f: '(B3-B8)/(B3+B8)', lo: -0.8, hi: 0.6, ramp: 'water', kind: 'nd', cls: CLS_WATER,
      what: 'يُبرز الماء المكشوف: فوق الصفر غالباً ماء، كالبرك والسدود والأنهار.' },
    { id: 'mndwi', abbr: 'MNDWI', g: 'water', name: 'الماء المعدّل', f: '(B3-B11)/(B3+B11)', lo: -0.8, hi: 0.8, ramp: 'water', kind: 'nd', cls: CLS_WATER,
      what: 'أدق من NDWI في فصل الماء عن المباني.' },
    { id: 'awei', abbr: 'AWEI', g: 'water', name: 'استخراج الماء', f: '4*(B3-B11)-(0.25*B8+2.75*B12)', lo: -1.2, hi: 0.6, ramp: 'water', kind: 'nd', cls: CLS_WATER,
      what: 'مؤشر استخراج الماء الآلي: فوق الصفر ماء، ويقلل الخلط مع الظلال والمباني الداكنة.' },
    { id: 'ndmi', abbr: 'NDMI', g: 'water', name: 'رطوبة النبات', f: '(B8A-B11)/(B8A+B11)', lo: -0.6, hi: 0.6, ramp: 'water', kind: 'nd', cls: CLS_MOIST,
      what: 'يقيس الماء داخل أوراق النبات: القيم المنخفضة نبات عطِش أو تربة جافة. دقته 20 م.' },
    { id: 'ndci', abbr: 'NDCI', g: 'water', name: 'الطحالب في الماء', f: '(B5-B4)/(B5+B4)', lo: -0.2, hi: 0.4, ramp: 'rainbow', kind: 'nd',
      what: 'للمسطحات المائية فقط: يرتفع مع الكلوروفيل والطحالب في الماء.' },
    { id: 'turb', abbr: 'NDTI-W', g: 'water', name: 'عكارة الماء', f: '(B4-B3)/(B4+B3)', lo: -0.3, hi: 0.3, ramp: 'rainbow', kind: 'nd',
      what: 'للمسطحات المائية فقط: يرتفع مع العكارة والطين العالق في الماء.' },
    { id: 'ndsi', abbr: 'NDSI', g: 'water', name: 'الثلج', f: '(B3-B11)/(B3+B11)', lo: -0.5, hi: 1, ramp: 'snow', kind: 'nd', cls: CLS_SNOW,
      what: 'فوق 0.4 غالباً ثلج أو جليد، كما فوق جبل الشيخ في الشتاء. معادلته نفس MNDWI لكن تفسيره مختلف.' },
    { id: 'nbr', abbr: 'NBR', g: 'fire', name: 'آثار الحرائق', f: '(B8-B12)/(B8+B12)', lo: -0.5, hi: 1, ramp: 'ndvi', kind: 'nd',
      what: 'تنخفض قيمته بشدة في الأرض المحروقة؛ قارن تاريخين قبل الحريق وبعده لقياس شدته.' },
    { id: 'bai', abbr: 'BAI', g: 'fire', name: 'المساحة المحروقة', f: '1/((0.1-B4)^2+(0.06-B8)^2)', ramp: 'fire', kind: 'ratio',
      what: 'يرتفع بشدة فوق الرماد والفحم بعد الحريق، وتبقى قيمته منخفضة فوق النبات والتربة.' },
    { id: 'mirbi', abbr: 'MIRBI', g: 'fire', name: 'الحريق بالأشعة القصيرة', f: '10*B12-9.8*B11+2', ramp: 'fire', kind: 'ratio',
      what: 'يميّز الأرض المحروقة حديثاً بالأشعة القصيرة، وهو أقل تأثراً بالدخان.' },
    { id: 'ndbi', abbr: 'NDBI', g: 'urban', name: 'المناطق المبنية', f: '(B11-B8)/(B11+B8)', lo: -0.5, hi: 0.4, ramp: 'rainbow', kind: 'nd',
      what: 'يرتفع فوق المباني والطرق والتربة الجافة، وينخفض فوق النبات والماء.' },
    { id: 'ui', abbr: 'UI', g: 'urban', name: 'المؤشر الحضري', f: '(B12-B8)/(B12+B8)', lo: -0.6, hi: 0.3, ramp: 'rainbow', kind: 'nd',
      what: 'يرتفع فوق المناطق المبنية والأسطح الصلبة، ويفصلها عن النبات.' },
    { id: 'bu', abbr: 'BU', g: 'urban', name: 'المساحات المبنية', f: '(B11-B8)/(B11+B8)-(B8-B4)/(B8+B4)', lo: -1, hi: 0.5, ramp: 'rainbow', kind: 'nd',
      what: 'الفرق بين NDBI وNDVI: يُبرز المباني أوضح من كل منهما وحده.' },
    { id: 'bsi', abbr: 'BSI', g: 'soil', name: 'التربة العارية', f: '((B11+B4)-(B8+B2))/((B11+B4)+(B8+B2))', lo: -0.4, hi: 0.4, ramp: 'soil', kind: 'nd',
      what: 'يُبرز التربة المكشوفة والحقول المحروثة؛ القيم السالبة نبات.' },
    { id: 'ndti', abbr: 'NDTI', g: 'soil', name: 'بقايا المحاصيل', f: '(B11-B12)/(B11+B12)', lo: -0.1, hi: 0.3, ramp: 'rainbow', kind: 'nd',
      what: 'يرتفع حيث تبقى بقايا المحاصيل على سطح الحقل بعد الحصاد.' },
    { id: 'si', abbr: 'SI', g: 'soil', name: 'ملوحة التربة', f: 'sqrt(B2*B4)', ramp: 'rainbow', kind: 'ratio',
      what: 'مؤشر تقريبي للتربة المالحة والقشور البيضاء كما في السبخات. الأسطح الفاتحة الأخرى ترفعه أيضاً، فتحقق ميدانياً.' },
    { id: 'iron', abbr: '4/2', g: 'geo', name: 'أكاسيد الحديد', f: 'B4/B2', ramp: 'rainbow', kind: 'ratio',
      what: 'ترتفع فوق الصخور والتربة الغنية بأكاسيد الحديد، وكذلك فوق التربة الحمراء والطوب.' },
    { id: 'ferric3', abbr: '4/3', g: 'geo', name: 'الحديد الثلاثي', f: 'B4/B3', ramp: 'rainbow', kind: 'ratio',
      what: 'من نسب Sentinel-2 الجيولوجية للحديد الثلاثي في التربة والصخور.' },
    { id: 'ferric', abbr: '11/8', g: 'geo', name: 'أكاسيد الحديد الثلاثي', f: 'B11/B8', ramp: 'rainbow', kind: 'ratio',
      what: 'من نسب Sentinel-2 الجيولوجية لأكاسيد الحديد الثلاثي (الحديديك)، وتتأثر بالرطوبة والنبات الجاف.' },
    { id: 'ferrous', abbr: 'Fe2', g: 'geo', name: 'الحديد الثنائي', f: 'B12/B8+B3/B4', ramp: 'rainbow', kind: 'ratio',
      what: 'يرتفع فوق الصخور الداكنة الغنية بالحديد كالبازلت، فهو مؤشر لنوع الصخر.' },
    { id: 'fesil', abbr: '12/11', g: 'geo', name: 'سيليكات الحديد الثنائي', f: 'B12/B11', ramp: 'rainbow', kind: 'ratio',
      what: 'من نسب Sentinel-2 الجيولوجية لمعادن مثل البيوتيت والكلوريت والأمفيبول.' },
    { id: 'gossan', abbr: '11/4', g: 'geo', name: 'القبعة الحديدية', f: 'B11/B4', ramp: 'rainbow', kind: 'ratio',
      what: 'ترتفع فوق القبعات الحديدية الصدئة، وكذلك فوق التربة الحمراء والصخور الرسوبية الحديدية.' },
    { id: 'clay', abbr: '11/12', g: 'geo', name: 'معادن الطين', f: 'B11/B12', ramp: 'rainbow', kind: 'ratio',
      what: 'ترتفع فوق معادن الطين والهيدروكسيل، وكذلك فوق الجبس والأتربة الطينية العادية.' }
  ];
  const INDEX_GROUPS = [['veg', 'الزراعة والنبات'], ['water', 'الماء والثلج'], ['fire', 'الحرائق'], ['urban', 'المدن والبنية'], ['soil', 'التربة'], ['geo', 'الجيولوجيا']];
  const RAMP_SOIL = ramp([[0, 30, 110, 50], [0.45, 200, 210, 150], [0.55, 236, 222, 170], [1, 150, 78, 30]]);
  const RAMP_DIVERGE = ramp([[0, 190, 25, 30], [0.25, 240, 130, 90], [0.5, 238, 238, 232], [0.75, 110, 190, 110], [1, 20, 120, 50]]);
  const RAMP_FIRE = ramp([[0, 40, 90, 50], [0.3, 230, 220, 150], [0.6, 240, 140, 40], [0.85, 200, 40, 25], [1, 90, 10, 10]]);
  const RAMP_SNOW = ramp([[0, 110, 80, 50], [0.45, 190, 175, 150], [0.6, 150, 200, 235], [1, 255, 255, 255]]);
  const RAMPS = { ndvi: RAMP_NDVI, water: RAMP_NDWI, rainbow: RAMP_RAINBOW, soil: RAMP_SOIL, diverge: RAMP_DIVERGE, fire: RAMP_FIRE, snow: RAMP_SNOW };
  // تُضاف تدرّجات الرادار بعد تعريفها أدناه
  const addRamp = (k, f) => { RAMPS[k] = f; };

  /** مفسّر معادلات آمن (بلا eval): أرقام، قنوات B1…B12 وB8A، + − × ÷ ^، أقواس، sqrt abs log exp min max */
  const FNS = { sqrt: [1, Math.sqrt], abs: [1, Math.abs], log: [1, Math.log], exp: [1, Math.exp], min: [2, Math.min], max: [2, Math.max], db: [1, x => 10 * Math.log10(x)] };
  const SAR_BANDS = { vv: 'VV', vh: 'VH' };
  // ترتيب القنوات: B1…B12 ثم قنوات الرادار
  const bandOrder = (a, b) => { const na = /^B/.test(a) ? parseFloat(a.slice(1)) : 100, nb = /^B/.test(b) ? parseFloat(b.slice(1)) : 100; return na - nb || (a < b ? -1 : a > b ? 1 : 0); };
  function compileFormula(src) {
    const s = normDigits(String(src == null ? '' : src)).replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/،/g, ',').trim();
    if (!s) throw new Error('اكتب معادلة أولاً، مثل (B8-B4)/(B8+B4)');
    const re = /\s*(?:(\d+(?:\.\d*)?|\.\d+)|(B(?:8A|1[0-2]|0?[1-9]))(?![A-Za-z0-9])|([A-Za-z_][A-Za-z0-9_]*)|([-+*/^(),]))/iy;
    const toks = [];
    let pos = 0;
    while (pos < s.length) {
      re.lastIndex = pos;
      const m = re.exec(s);
      if (!m) throw new Error('رمز غير مفهوم: «' + s.slice(pos).trim().slice(0, 8) + '»');
      if (m[1] != null) toks.push({ t: 'num', v: parseFloat(m[1]) });
      else if (m[2]) {
        const raw = m[2].toUpperCase(), id = raw === 'B8A' ? 'B8A' : 'B' + parseInt(raw.slice(1), 10);
        if (!S2_BANDS[id]) throw new Error('القناة ' + id + ' غير موجودة في صور L2A');
        toks.push({ t: 'band', v: id });
      } else if (m[3]) {
        // hasOwn: حتى لا تُقبل أسماء موروثة مثل constructor و__proto__
        const w = m[3].toLowerCase(), own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
        if (own(BAND_ALIAS, w)) toks.push({ t: 'band', v: BAND_ALIAS[w] });
        else if (own(SAR_BANDS, w)) toks.push({ t: 'band', v: SAR_BANDS[w] });
        else if (own(FNS, w)) toks.push({ t: 'fn', v: w });
        else if (/^b(8a|\d+)$/.test(w)) throw new Error('القناة ' + m[3].toUpperCase() + ' غير موجودة في صور L2A');
        else throw new Error('كلمة غير معروفة: «' + m[3] + '»');
      } else toks.push({ t: 'op', v: m[4] });
      pos = re.lastIndex;
    }
    let p = 0;
    const bands = new Set(), peek = () => toks[p], isOp = v => toks[p] && toks[p].t === 'op' && toks[p].v === v;
    const need = v => { if (!isOp(v)) throw new Error(v === ')' ? 'قوس غير مغلق' : 'متوقع «' + v + '»'); p++; };
    const bin = (a, b, f) => V => { const x = a(V), y = b(V); return i => f(x(i), y(i)); };
    function expr() {
      let n = term();
      while (isOp('+') || isOp('-')) { const o = toks[p++].v, r = term(); n = bin(n, r, o === '+' ? (x, y) => x + y : (x, y) => x - y); }
      return n;
    }
    function term() {
      let n = unary();
      while (isOp('*') || isOp('/')) { const o = toks[p++].v, r = unary(); n = bin(n, r, o === '*' ? (x, y) => x * y : (x, y) => x / y); }
      return n;
    }
    function unary() {
      if (isOp('-')) { p++; const a = unary(); return V => { const x = a(V); return i => -x(i); }; }
      if (isOp('+')) { p++; return unary(); }
      return power();
    }
    function power() {
      const b = primary();
      if (isOp('^')) { p++; const e = unary(); return bin(b, e, Math.pow); }
      return b;
    }
    function primary() {
      const k = peek();
      if (!k) throw new Error('المعادلة ناقصة');
      if (k.t === 'num') { p++; const c = k.v; return () => () => c; }
      if (k.t === 'band') { p++; bands.add(k.v); const id = k.v; return V => { const a = V[id]; return i => a[i]; }; }
      if (k.t === 'fn') {
        p++; need('(');
        const args = [expr()];
        while (isOp(',')) { p++; args.push(expr()); }
        need(')');
        const [ar, f] = FNS[k.v];
        if (ar === 1 && args.length !== 1) throw new Error('الدالة ' + k.v + ' تأخذ قيمة واحدة');
        if (ar === 2 && args.length < 2) throw new Error('الدالة ' + k.v + ' تحتاج قيمتين على الأقل');
        return V => { const xs = args.map(a => a(V)); return xs.length === 1 ? i => f(xs[0](i)) : i => f(...xs.map(x => x(i))); };
      }
      if (isOp('(')) { p++; const n = expr(); need(')'); return n; }
      throw new Error('رمز في غير مكانه: «' + k.v + '»');
    }
    const root = expr();
    if (p < toks.length) throw new Error(isOp(')') ? 'قوس زائد' : 'رمز في غير مكانه: «' + toks[p].v + '»');
    if (!bands.size) throw new Error('المعادلة لا تستخدم أي قناة');
    return { src: s, bands: [...bands].sort(bandOrder), mk: root };
  }

  /** انعكاسية سطحية من القيم الخام؛ صفر = بلا بيانات */
  function s2Reflectance(dn, cal) {
    const out = new Float32Array(dn.length);
    for (let i = 0; i < dn.length; i++) out[i] = dn[i] ? Math.max(dn[i] * cal.scale + cal.offset, 1e-4) : NaN;
    return out;
  }
  /** قناع: 0 صالح، 1 غيوم أو ظلال، 2 بلا بيانات */
  function maskFrom(scl, refls) {
    const n = scl.length, m = new Uint8Array(n);
    let cloud = 0, nod = 0;
    for (let i = 0; i < n; i++) {
      let v = scl[i] === 0 ? 2 : SCL_BAD.has(scl[i]) ? 1 : 0;
      if (v !== 2) for (const r of refls) if (isNaN(r[i])) { v = 2; break; }
      m[i] = v;
      if (v === 2) nod++; else if (v === 1) cloud++;
    }
    const valid = n - nod;
    return { mask: m, cloudShare: valid ? cloud / valid : 1, validShare: valid / n };
  }
  function evalFormula(F, V, mask) {
    const n = mask.length, out = new Float32Array(n), f = F.mk(V);
    for (let i = 0; i < n; i++) {
      if (mask[i]) { out[i] = NaN; continue; }
      const v = f(i);
      out[i] = Number.isFinite(v) ? v : NaN;
    }
    return out;
  }
  function summarize(vals) {
    const s = validSorted(vals), n = s.length;
    if (!n) return { n: 0 };
    let sum = 0, sq = 0;
    for (let i = 0; i < n; i++) { sum += s[i]; sq += s[i] * s[i]; }
    const mean = sum / n;
    return { n, mean, sd: Math.sqrt(Math.max(sq / n - mean * mean, 0)), p2: quant(s, 0.02), p50: quant(s, 0.5), p98: quant(s, 0.98), min: s[0], max: s[n - 1] };
  }
  /** توزيع القيم على فئات متساوية العرض بين lo وhi (ما خارجها يُضم إلى الطرفين) */
  function histogram(vals, lo, hi, bins) {
    const h = new Array(bins).fill(0), w = (hi - lo) / bins;
    for (let i = 0; i < vals.length; i++) { const v = vals[i]; if (isNaN(v)) continue; h[clamp(Math.floor((v - lo) / w), 0, bins - 1)]++; }
    return h;
  }
  /** نسبة البكسلات الصالحة في كل فئة من فئات العتبات */
  function classAreas(vals, cls) {
    const c = new Array(cls.length).fill(0);
    let n = 0;
    for (let i = 0; i < vals.length; i++) { const v = vals[i]; if (isNaN(v)) continue; n++; let k = 0; while (k < cls.length - 1 && v >= cls[k].max) k++; c[k]++; }
    return cls.map((d, k) => ({ label: d.label, c: d.c, share: n ? c[k] / n : 0, count: c[k] }));
  }
  /** تقسيم المؤشر إلى مناطق: كميات متساوية (مساحات متقاربة) أو فترات متساوية */
  function zones(vals, k, method) {
    const s = validSorted(vals), n = vals.length, labels = new Uint8Array(n).fill(255);
    if (s.length < k * 5) return { labels, breaks: [], counts: [] };
    const lo = quant(s, 0.01), hi = quant(s, 0.99);
    let breaks = [], fallback = false;
    for (let j = 1; j < k; j++) breaks.push(method === 'eq' ? lo + (hi - lo) * j / k : quant(s, j / k));
    // حين تتكرر القيم كثيراً تتطابق حدود الكميات، فنقسم المدى بالتساوي بدلاً منها
    const gap = Math.max(hi - lo, 1e-9) * 0.01;
    if (method !== 'eq' && breaks.some((b, j) => b - (j ? breaks[j - 1] : s[0]) < gap)) {
      fallback = true;
      const a = s[0], z = s[s.length - 1];
      breaks = Array.from({ length: k - 1 }, (_, j) => a + (z - a) * (j + 1) / k);
    }
    const counts = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      if (isNaN(v)) continue;
      let z = 0;
      while (z < k - 1 && v >= breaks[z]) z++;
      labels[i] = z; counts[z]++;
    }
    return { labels, breaks, counts, lo: s[0], hi: s[s.length - 1], fallback };
  }
  /** تنعيم خريطة الفئات: كل بكسل يأخذ الفئة الأكثر بين جيرانه الثمانية ونفسه (يزيل التنقيط) */
  function majority(labels, N, k) {
    const out = new Uint8Array(labels), cnt = new Int32Array(k);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = y * N + x;
      if (labels[p] === 255) continue;
      cnt.fill(0);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
        const l = labels[yy * N + xx];
        if (l !== 255) cnt[l]++;
      }
      let best = labels[p];
      for (let c = 0; c < k; c++) if (cnt[c] > cnt[best]) best = c;
      out[p] = best;
    }
    return out;
  }
  /** طبقة قيم مفردة: تدرّج على مجال ثابت أو تمديد تلقائي (2%–98%)، الغيوم مخططة وما خارج الصورة شفاف */
  function layerScalar(vals, mask, N, o) {
    const st = summarize(vals), out = new Uint8ClampedArray(N * N * 4), rp = RAMPS[o.ramp] || RAMP_RAINBOW;
    let lo = o.lo, hi = o.hi;
    if (o.auto || lo == null || hi == null) { lo = st.n ? st.p2 : 0; hi = st.n ? st.p98 : 1; }
    if (!(hi - lo > 1e-6)) { const c = (lo + hi) / 2; lo = c - 0.05; hi = c + 0.05; }
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const m = mask[p];
      if (m) { paintMask(out, i, m === 1 ? 1 : 2, p % N, (p / N) | 0); continue; }
      const v = vals[p];
      if (isNaN(v)) { out[i + 3] = 0; continue; }
      const c = rp(clamp((v - lo) / (hi - lo), 0, 1));
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
    }
    return { w: N, h: N, data: out, stats: Object.assign(st, { lo, hi }) };
  }
  /** تركيب ألوان: تمديد كل قناة بين 2% و98% من البكسلات الصافية */
  function layerRGB(r, g, b, mask, N, fixed) {
    const n = N * N, out = new Uint8ClampedArray(n * 4);
    let clear = 0;
    for (let i = 0; i < n; i++) if (!mask[i]) clear++;
    const use = clear > n * 0.05 ? i => !mask[i] : i => mask[i] !== 2;
    const rng = ch => {
      const a = [];
      for (let i = 0; i < n; i++) if (use(i) && !isNaN(ch[i])) a.push(ch[i]);
      const s = Float32Array.from(a).sort();
      const lo = s.length ? quant(s, 0.02) : 0, hi = s.length ? quant(s, 0.98) : 0.3;
      return [lo, hi - lo > 1e-6 ? hi - lo : 1e-6];
    };
    // fixed: مدى ثابت (من صورة سابقة) حتى لا يتغير السطوع بين لقطات الفيلم الزمني
    const R = fixed ? fixed.r : rng(r), G = fixed ? fixed.g : rng(g), B = fixed ? fixed.b : rng(b);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      if (mask[p] === 2) { out[i + 3] = 0; continue; }
      out[i] = 255 * Math.pow(clamp((r[p] - R[0]) / R[1], 0, 1), 0.9);
      out[i + 1] = 255 * Math.pow(clamp((g[p] - G[0]) / G[1], 0, 1), 0.9);
      out[i + 2] = 255 * Math.pow(clamp((b[p] - B[0]) / B[1], 0, 1), 0.9);
      out[i + 3] = 255;
    }
    return { w: N, h: N, data: out, stats: { r: R, g: G, b: B } };
  }
  /** التغيّر بين تاريخين: فرق مطلق للمؤشرات المعيارية، ونسبي للنسب. العتبة تحدد «التغيّر الواضح» */
  function changeLayer(older, newer, mOld, mNew, N, kind, thr) {
    const n = N * N, d = new Float32Array(n), out = new Uint8ClampedArray(n * 4);
    const t = thr || 0.1;
    for (let i = 0; i < n; i++) {
      const a = older[i], b = newer[i];
      d[i] = mOld[i] || mNew[i] || isNaN(a) || isNaN(b) ? NaN : kind === 'ratio' ? (b - a) / Math.max(Math.abs(a), 1e-6) : b - a;
    }
    const st = summarize(d);
    const span = Math.max(st.n ? Math.max(Math.abs(st.p2), Math.abs(st.p98)) : 0, 2 * t);
    let loss = 0, gain = 0;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const v = d[p];
      if (isNaN(v)) {
        const m = mOld[p] === 2 || mNew[p] === 2 ? 2 : 1;
        paintMask(out, i, m, p % N, (p / N) | 0);
        continue;
      }
      const c = RAMP_DIVERGE(clamp(v / span / 2 + 0.5, 0, 1));
      if (Math.abs(v) < t) { out[i] = out[i + 1] = out[i + 2] = 205 + 0.15 * (c[0] - 205); out[i + 3] = 150; }
      else { out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255; if (v < 0) loss++; else gain++; }
    }
    const v = st.n || 1;
    return { w: N, h: N, data: out, d, stats: Object.assign(st, { span, thr: t, loss: loss / v, gain: gain / v }) };
  }

  /** مولّد أرقام عشوائية ثابت البذرة حتى تعطي نفس الصورة نفس التصنيف */
  function rng32(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  /** تصنيف تلقائي (k-means مع بداية ++k) على قيم معيارية، يعيد رقم الفئة لكل بكسل (255 = مقنّع) */
  function kmeans(feats, mask, k, o) {
    o = Object.assign({ iters: 25, sample: 20000, seed: 7 }, o || {});
    const n = mask.length, d = feats.length, idx = [];
    for (let i = 0; i < n; i++) if (!mask[i] && feats.every(f => Number.isFinite(f[i]))) idx.push(i);
    const labels = new Uint8Array(n).fill(255);
    if (idx.length < k * 10) return { labels, k: 0, counts: [], centers: [] };
    const mu = new Float64Array(d), sd = new Float64Array(d);
    for (let j = 0; j < d; j++) {
      let s = 0, s2 = 0;
      for (const i of idx) { s += feats[j][i]; s2 += feats[j][i] * feats[j][i]; }
      mu[j] = s / idx.length; sd[j] = Math.sqrt(Math.max(s2 / idx.length - mu[j] * mu[j], 1e-12));
    }
    const z = (i, j) => (feats[j][i] - mu[j]) / sd[j], rnd = rng32(o.seed);
    let samp = idx;
    if (idx.length > o.sample) { samp = []; const step = idx.length / o.sample; for (let t = 0; t < o.sample; t++) samp.push(idx[Math.floor(t * step + rnd() * step)]); }
    const S = samp.length, X = new Float64Array(S * d);
    samp.forEach((i, t) => { for (let j = 0; j < d; j++) X[t * d + j] = z(i, j); });
    const C = new Float64Array(k * d), dist2 = (t, c) => { let s = 0; for (let j = 0; j < d; j++) { const q = X[t * d + j] - C[c * d + j]; s += q * q; } return s; };
    // ++k: كل مركز جديد يُختار باحتمال يتناسب مع مربع بعده عن أقرب مركز
    const first = Math.floor(rnd() * S); for (let j = 0; j < d; j++) C[j] = X[first * d + j];
    const D = new Float64Array(S).fill(Infinity);
    for (let c = 1; c < k; c++) {
      let tot = 0;
      for (let t = 0; t < S; t++) { D[t] = Math.min(D[t], dist2(t, c - 1)); tot += D[t]; }
      let r = rnd() * tot, pick = S - 1;
      for (let t = 0; t < S; t++) { r -= D[t]; if (r <= 0) { pick = t; break; } }
      for (let j = 0; j < d; j++) C[c * d + j] = X[pick * d + j];
    }
    const lab = new Int32Array(S);
    for (let it = 0; it < o.iters; it++) {
      let moved = 0;
      for (let t = 0; t < S; t++) {
        let best = 0, bd = Infinity;
        for (let c = 0; c < k; c++) { const q = dist2(t, c); if (q < bd) { bd = q; best = c; } }
        if (lab[t] !== best) { lab[t] = best; moved++; }
      }
      const sum = new Float64Array(k * d), cnt = new Int32Array(k);
      for (let t = 0; t < S; t++) { cnt[lab[t]]++; for (let j = 0; j < d; j++) sum[lab[t] * d + j] += X[t * d + j]; }
      for (let c = 0; c < k; c++) if (cnt[c]) for (let j = 0; j < d; j++) C[c * d + j] = sum[c * d + j] / cnt[c];
      if (it > 0 && moved === 0) break;
    }
    const counts = new Array(k).fill(0), raw = Array.from({ length: k }, () => new Float64Array(d));
    for (const i of idx) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < k; c++) { let s = 0; for (let j = 0; j < d; j++) { const q = z(i, j) - C[c * d + j]; s += q * q; } if (s < bd) { bd = s; best = c; } }
      labels[i] = best; counts[best]++;
      for (let j = 0; j < d; j++) raw[best][j] += feats[j][i];
    }
    const centers = raw.map((r, c) => Array.from(r, v => counts[c] ? v / counts[c] : NaN));
    return { labels, k, counts, centers, valid: idx.length };
  }
  function layerClasses(labels, colors, N) {
    const out = new Uint8ClampedArray(N * N * 4);
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const l = labels[p];
      if (l === 255 || !colors[l]) { out[i + 3] = 0; continue; }
      out[i] = colors[l][0]; out[i + 1] = colors[l][1]; out[i + 2] = colors[l][2]; out[i + 3] = 255;
    }
    return { w: N, h: N, data: out };
  }

  /** هل تقع النقطة داخل مضلع GeoJSON (Polygon أو MultiPolygon)؟ */
  function pointInGeom(g, lng, lat) {
    if (!g) return false;
    const ring = r => { let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) ins = !ins; } return ins; };
    const poly = P => ring(P[0]) && !P.slice(1).some(ring);
    if (g.type === 'Polygon') return poly(g.coordinates);
    if (g.type === 'MultiPolygon') return g.coordinates.some(poly);
    return false;
  }
  /** حدود مربع مركاتور بالمتر (EPSG:3857): y0 الحافة الشمالية */
  function boxMercator(box) {
    const W = TILE * Math.pow(2, box.z), C = 2 * Math.PI * R_WGS;
    return { x0: box.x0 / W * C - C / 2, x1: box.x1 / W * C - C / 2, y0: C / 2 - box.y0 / W * C, y1: C / 2 - box.y1 / W * C };
  }
  /** GeoTIFF أحادي القناة (float32، غير مضغوط) يفتحه QGIS وGlobal Mapper وSurfer؛ القيم المفقودة −9999 */
  function writeGeoTIFF(o) {
    const w = o.w, h = o.h, nodata = o.nodata != null ? o.nodata : -9999, epsg = o.epsg || 3857;
    const geokeys = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg];
    const nd = String(nodata) + '\0';
    const ent = [
      [256, 4, 1, [w]], [257, 4, 1, [h]], [258, 3, 1, [32]], [259, 3, 1, [1]], [262, 3, 1, [1]],
      [273, 4, 1, null], [277, 3, 1, [1]], [278, 4, 1, [h]], [279, 4, 1, [w * h * 4]], [284, 3, 1, [1]], [339, 3, 1, [3]],
      [33550, 12, 3, [o.px, o.py, 0]], [33922, 12, 6, [0, 0, 0, o.x0, o.y0, 0]], [34735, 3, geokeys.length, geokeys], [42113, 2, nd.length, nd]
    ];
    const size = t => ({ 2: 1, 3: 2, 4: 4, 12: 8 })[t];
    let extra = 0;
    for (const e of ent) { const b = size(e[1]) * e[2]; if (b > 4) extra += b + (b & 1); }
    const ifdOff = 8, ifdLen = 2 + ent.length * 12 + 4, dataOff0 = ifdOff + ifdLen, imgOff = dataOff0 + extra;
    const buf = new ArrayBuffer(imgOff + w * h * 4), dv = new DataView(buf), u8 = new Uint8Array(buf);
    dv.setUint16(0, 0x4949); dv.setUint16(2, 42, true); dv.setUint32(4, ifdOff, true);
    dv.setUint16(ifdOff, ent.length, true);
    let q = dataOff0;
    ent.forEach((e, k) => {
      const [tag, type, count] = e, vals = tag === 273 ? [imgOff] : e[3], p = ifdOff + 2 + k * 12, b = size(type) * count;
      dv.setUint16(p, tag, true); dv.setUint16(p + 2, type, true); dv.setUint32(p + 4, count, true);
      let at = p + 8;
      if (b > 4) { dv.setUint32(p + 8, q, true); at = q; q += b + (b & 1); }
      for (let i = 0; i < count; i++) {
        if (type === 2) u8[at + i] = vals.charCodeAt(i);
        else if (type === 3) dv.setUint16(at + i * 2, vals[i], true);
        else if (type === 4) dv.setUint32(at + i * 4, vals[i], true);
        else dv.setFloat64(at + i * 8, vals[i], true);
      }
    });
    dv.setUint32(ifdOff + 2 + ent.length * 12, 0, true);
    for (let i = 0; i < w * h; i++) { const v = o.data[i]; dv.setFloat32(imgOff + i * 4, Number.isFinite(v) ? v : nodata, true); }
    return u8;
  }

  /* ---------- الحقول، الفيلم الزمني (GIF)، العرض ثلاثي الأبعاد ---------- */
  /** قناع مضلع على شبكة مربع مركاتور N×N: 1 لمراكز الخلايا داخل المضلع (مسح أفقي سطراً سطراً) */
  function polyMask(box, N, pts) {
    const P = pts.map(p => project(p.lat, p.lng, box.z)), m = new Uint8Array(N * N);
    const w = (box.x1 - box.x0) / N, h = (box.y1 - box.y0) / N;
    for (let j = 0; j < N; j++) {
      const y = box.y0 + (j + 0.5) * h, xs = [];
      for (let i = 0, k = P.length - 1; i < P.length; k = i++) {
        const a = P[i], b = P[k];
        if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
      }
      xs.sort((p, q) => p - q);
      for (let t = 0; t + 1 < xs.length; t += 2) {
        const c0 = Math.max(0, Math.ceil((xs[t] - box.x0) / w - 0.5)), c1 = Math.min(N - 1, Math.floor((xs[t + 1] - box.x0) / w - 0.5));
        for (let c = c0; c <= c1; c++) m[j * N + c] = 1;
      }
    }
    return m;
  }
  /** مربع يحيط بالمضلع مع هامش صغير (ضلعه 100 م على الأقل) */
  function fieldBox(pts, z) {
    let s = 90, n = -90, w = 180, e = -180;
    for (const p of pts) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
    const c = { lat: (s + n) / 2, lng: (w + e) / 2 };
    const side = Math.max(100, 1.1 * Math.max(distance({ lat: c.lat, lng: w }, { lat: c.lat, lng: e }), distance({ lat: s, lng: c.lng }, { lat: n, lng: c.lng })) + 20);
    return squareBox(c, side, z);
  }

  /** ترميز GIF متحرك: لوحة 6×7×6 لوناً مع تنقيط Bayer، وضغط LZW بأسلوب omggif */
  const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  function gifLZW(out, minCode, ix) {
    out.push(minCode);
    let sub = out.length; out.push(0);
    const clear = 1 << minCode, eoi = clear + 1;
    let next = eoi + 1, size = minCode + 1, cur = 0, shift = 0, table = new Map();
    const flush = n => { while (shift >= n) { out.push(cur & 255); cur >>>= 8; shift -= 8; if (out.length === sub + 256) { out[sub] = 255; sub = out.length; out.push(0); } } };
    const emit = c => { cur |= c << shift; shift += size; flush(8); };
    emit(clear);
    let buf = ix[0];
    for (let i = 1; i < ix.length; i++) {
      const k = ix[i], key = buf << 8 | k, code = table.get(key);
      if (code !== undefined) { buf = code; continue; }
      emit(buf);
      if (next === 4096) { emit(clear); next = eoi + 1; size = minCode + 1; table = new Map(); }
      else { if (next >= (1 << size)) size++; table.set(key, next++); }
      buf = k;
    }
    emit(buf); emit(eoi); flush(1);
    if (out.length === sub + 1) out[sub] = 0;
    else { out[sub] = out.length - sub - 1; out.push(0); }
  }
  function encodeGIF(frames, w, h, delayCs) {
    const out = [], u16 = v => out.push(v & 255, (v >> 8) & 255);
    for (const ch of 'GIF89a') out.push(ch.charCodeAt(0));
    u16(w); u16(h); out.push(0xF7, 0, 0);
    for (let i = 0; i < 256; i++) {
      if (i < 252) out.push(Math.round(Math.floor(i / 42) * 51), Math.round(Math.floor(i / 6) % 7 * 42.5), Math.round(i % 6 * 51));
      else out.push(0, 0, 0);
    }
    out.push(0x21, 0xFF, 11); for (const ch of 'NETSCAPE2.0') out.push(ch.charCodeAt(0)); out.push(3, 1, 0, 0, 0);
    const ix = new Uint8Array(w * h);
    for (const f of frames) {
      for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
        const d = (BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5, a = f[p * 4 + 3] / 255;
        const q = (v, L) => clamp(Math.round(v * a / 255 * (L - 1) + d), 0, L - 1);
        ix[p] = q(f[p * 4], 6) * 42 + q(f[p * 4 + 1], 7) * 6 + q(f[p * 4 + 2], 6);
      }
      out.push(0x21, 0xF9, 4, 0x04); u16(delayCs); out.push(0, 0);
      out.push(0x2C); u16(0); u16(0); u16(w); u16(h); out.push(0);
      gifLZW(out, 8, ix);
    }
    out.push(0x3B);
    return Uint8Array.from(out);
  }

  /** شبكة تضاريس للعرض ثلاثي الأبعاد: مواضع وأشعة عمودية وإحداثيات صورة وفهارس مثلثات */
  function terrainMesh(E, NE, frac, n, exag, side) {
    const pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), nrm = new Float32Array(n * n * 3), H = new Float32Array(n * n);
    const at = (fx, fy) => {
      const x = clamp((0.5 + (fx - 0.5) * frac) * NE - 0.5, 0, NE - 1), y = clamp((0.5 + (fy - 0.5) * frac) * NE - 0.5, 0, NE - 1);
      const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, NE - 1), y1 = Math.min(y0 + 1, NE - 1), tx = x - x0, ty = y - y0;
      return (E[y0 * NE + x0] * (1 - tx) + E[y0 * NE + x1] * tx) * (1 - ty) + (E[y1 * NE + x0] * (1 - tx) + E[y1 * NE + x1] * tx) * ty;
    };
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = at(i / (n - 1), j / (n - 1)); H[j * n + i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
    const k = exag / side;
    for (let j = 0, p = 0; j < n; j++) for (let i = 0; i < n; i++, p++) {
      pos[p * 3] = i / (n - 1) - 0.5; pos[p * 3 + 1] = (H[p] - lo) * k; pos[p * 3 + 2] = j / (n - 1) - 0.5;
      uv[p * 2] = i / (n - 1); uv[p * 2 + 1] = j / (n - 1);
    }
    const d = 1 / (n - 1);
    for (let j = 0, p = 0; j < n; j++) for (let i = 0; i < n; i++, p++) {
      const hx = (pos[(j * n + Math.min(i + 1, n - 1)) * 3 + 1] - pos[(j * n + Math.max(i - 1, 0)) * 3 + 1]) / ((Math.min(i + 1, n - 1) - Math.max(i - 1, 0)) * d);
      const hz = (pos[(Math.min(j + 1, n - 1) * n + i) * 3 + 1] - pos[(Math.max(j - 1, 0) * n + i) * 3 + 1]) / ((Math.min(j + 1, n - 1) - Math.max(j - 1, 0)) * d);
      const l = Math.hypot(hx, 1, hz);
      nrm[p * 3] = -hx / l; nrm[p * 3 + 1] = 1 / l; nrm[p * 3 + 2] = -hz / l;
    }
    const idx = new Uint16Array((n - 1) * (n - 1) * 6);
    for (let j = 0, q = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, e = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = e;
    }
    return { pos, uv, nrm, idx, relief: hi - lo, lo, hi };
  }
  /** مصفوفات 4×4 (عمودية الترتيب) لكاميرا منظورية تدور حول المركز */
  function mat4Persp(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return Float32Array.of(f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0);
  }
  function mat4LookAt(eye, at, up) {
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], nor = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const z = nor(sub(eye, at)), x = nor(cross(up, z)), y = cross(z, x);
    return Float32Array.of(x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1);
  }
  function mat4Mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
    return o;
  }

  /* ---------- الرادار Sentinel-1: القراءة والترشيح والماء والسفن ومواعيد المرور ---------- */
  // معامل المعايرة التقريبي لمنتجات GRDH: جدول sigmaNought يدور حول هذه القيمة عبر عرض المسح،
  // فالقيم بالديسيبل تقريبية بنحو ±1.5 dB، أما المقارنة بين تاريخين من المسار نفسه فلا تتأثر
  const S1_ASIG = 320;
  const toDb = x => 10 * Math.log10(x);
  /** يقرأ ملف NumPy (.npy) كما يعيده خادم البلاطات: {shape, dtype, data} */
  function parseNpy(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 12 || u8[0] !== 0x93 || String.fromCharCode(u8[1], u8[2], u8[3], u8[4], u8[5]) !== 'NUMPY') throw new Error('ملف بيانات الرادار غير صالح');
    const major = u8[6], dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const hstart = major >= 2 ? 12 : 10, hlen = major >= 2 ? dv.getUint32(8, true) : dv.getUint16(8, true);
    let header = '';
    for (let i = hstart; i < hstart + hlen && i < u8.length; i++) header += String.fromCharCode(u8[i]);
    const descr = /'descr'\s*:\s*'([^']+)'/.exec(header), fo = /'fortran_order'\s*:\s*(True|False)/.exec(header), sh = /'shape'\s*:\s*\(([^)]*)\)/.exec(header);
    if (!descr || !sh) throw new Error('ترويسة ملف الرادار غير مفهومة');
    if (fo && fo[1] === 'True') throw new Error('ترتيب Fortran غير مدعوم');
    const shape = sh[1].split(',').map(s => s.trim()).filter(Boolean).map(Number), d = descr[1];
    const size = parseInt(d.slice(2), 10), key = d[1] + size;
    const T = { u1: Uint8Array, b1: Uint8Array, i1: Int8Array, u2: Uint16Array, i2: Int16Array, u4: Uint32Array, i4: Int32Array, f4: Float32Array, f8: Float64Array }[key];
    if (!T) throw new Error('نوع بيانات غير مدعوم: ' + d);
    if (d[0] === '>' && size > 1) throw new Error('ترتيب البايتات غير مدعوم: ' + d);
    const count = shape.reduce((a, b) => a * b, 1), off = hstart + hlen;
    if (u8.length < off + count * size) throw new Error('ملف بيانات الرادار ناقص');
    // نسخة جديدة حتى تبدأ المصفوفة على حدّ صحيح في الذاكرة
    const data = new T(u8.slice(off, off + count * size).buffer, 0, count);
    return { shape, dtype: d, data };
  }
  /** من القيم الرقمية (سعة) إلى معامل الارتداد الخطي σ0؛ الصفر أو القناع = بلا بيانات */
  function s1Sigma0(dn, valid) {
    const out = new Float32Array(dn.length), k = 1 / (S1_ASIG * S1_ASIG);
    for (let i = 0; i < dn.length; i++) { const v = dn[i]; out[i] = v > 0 && (!valid || valid[i]) ? Math.max(v * v * k, 1e-5) : NaN; }
    return out;
  }
  /** مرشح Lee للضجيج المرقّط على شدة خطية بنافذة win×win (صور متكاملة، فالزمن O(N²))؛ يتجاهل ما بلا بيانات */
  function leeFilter(a, N, win, enl) {
    const r = (win || 5) >> 1, cu2 = 1 / (enl || 4.4), out = new Float32Array(a.length), W = N + 1;
    const S = new Float64Array(W * W), Q = new Float64Array(W * W), C = new Int32Array(W * W);
    for (let y = 0; y < N; y++) {
      let rs = 0, rq = 0, rc = 0;
      for (let x = 0; x < N; x++) {
        const v = a[y * N + x], k = (y + 1) * W + x + 1;
        if (!isNaN(v)) { rs += v; rq += v * v; rc++; }
        S[k] = S[k - W] + rs; Q[k] = Q[k - W] + rq; C[k] = C[k - W] + rc;
      }
    }
    const box = (T, x0, y0, x1, y1) => T[y1 * W + x1] - T[y0 * W + x1] - T[y1 * W + x0] + T[y0 * W + x0];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = y * N + x, v = a[p];
      if (isNaN(v)) { out[p] = NaN; continue; }
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(N, x + r + 1), y1 = Math.min(N, y + r + 1), c = box(C, x0, y0, x1, y1);
      if (c < 3) { out[p] = v; continue; }
      const m = box(S, x0, y0, x1, y1) / c, vr = Math.max(box(Q, x0, y0, x1, y1) / c - m * m, 0), ci2 = m > 0 ? vr / (m * m) : 0;
      const w = ci2 > cu2 ? clamp((1 - cu2 / ci2) / (1 + cu2), 0, 1) : 0;
      out[p] = m + w * (v - m);
    }
    return out;
  }
  /** عتبة Otsu بين فئتين في المدى lo–hi، مع مقياس الانفصال (0–1): فوق 0.5 تقريباً يعني توزيعاً ثنائي القمة */
  function otsu(vals, lo, hi, bins) {
    bins = bins || 128;
    const h = new Float64Array(bins), w = (hi - lo) / bins;
    let n = 0, sum = 0, sq = 0;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (isNaN(v) || v < lo || v > hi) continue;
      h[Math.min(bins - 1, Math.floor((v - lo) / w))]++; n++; sum += v; sq += v * v;
    }
    if (n < 20) return null;
    const mu = sum / n, varT = Math.max(sq / n - mu * mu, 1e-12);
    let w0 = 0, s0 = 0, best = -1, bi = 0;
    for (let k = 0; k < bins - 1; k++) {
      const c = lo + (k + 0.5) * w;
      w0 += h[k]; s0 += h[k] * c;
      if (!w0 || w0 === n) continue;
      const m0 = s0 / w0, m1 = (sum - s0) / (n - w0), sb = (w0 / n) * (1 - w0 / n) * (m0 - m1) * (m0 - m1);
      if (sb > best) { best = sb; bi = k; }
    }
    let a0 = 0;
    for (let k = 0; k <= bi; k++) a0 += h[k];
    return { thr: lo + (bi + 1) * w, sep: best / varT, w0: a0 / n, w1: 1 - a0 / n };
  }
  /** خريطة الماء من VV بالديسيبل بعد الترشيح: عتبة Otsu إن كان التوزيع ثنائي القمة، وإلا −18 dB.
   *  1 ماء، 0 يابسة، 255 بلا بيانات. الظلال الرادارية خلف الجبال والأسطح الملساء جداً قد تُعدّ ماءً */
  function waterMap(db, N, o) {
    o = Object.assign({ lo: -30, hi: 0, fixed: -18, minThr: -24, maxThr: -13, minSep: 0.7 }, o || {});
    const t = otsu(db, o.lo, o.hi, 140);
    let thr = o.fixed, method = 'fixed';
    if (t && t.sep >= o.minSep && t.thr >= o.minThr && t.thr <= o.maxThr && t.w0 >= 0.02 && t.w1 >= 0.02) { thr = t.thr; method = 'otsu'; }
    if (o.force != null) { thr = o.force; method = 'shared'; }
    let m = new Uint8Array(db.length);
    for (let i = 0; i < db.length; i++) { const v = db[i]; m[i] = isNaN(v) ? 255 : v < thr ? 1 : 0; }
    if (N) m = majority(m, N, 2);
    let water = 0, valid = 0;
    for (let i = 0; i < m.length; i++) if (m[i] !== 255) { valid++; if (m[i] === 1) water++; }
    return { mask: m, thr, method, sep: t ? t.sep : 0, share: valid ? water / valid : 0, water, valid };
  }
  /** قناع البحر من VH (بعد الترشيح) حين لا يتوفر نموذج الارتفاع: البحر داكن جداً في VH حتى مع الرياح،
   *  بخلاف VV الذي تخشّنه الأمواج. تُبقى المساحات الكبيرة المتصلة فقط */
  function seaMaskVH(dbVH, N, o) {
    o = Object.assign({ fixed: -22, minThr: -28, maxThr: -17, minSep: 0.7, minShare: 0.05 }, o || {});
    const t = otsu(dbVH, -35, -5, 120);
    const thr = t && t.sep >= o.minSep && t.thr >= o.minThr && t.thr <= o.maxThr ? t.thr : o.fixed;
    const m0 = new Uint8Array(dbVH.length);
    for (let i = 0; i < m0.length; i++) m0[i] = isNaN(dbVH[i]) ? 255 : dbVH[i] < thr ? 1 : 0;
    const sm = majority(m0, N, 2), { lab, comps } = components(p => sm[p] === 1, N), big = new Set();
    for (const c of comps) if (c.n >= o.minShare * N * N) big.add(c.id);
    const out = new Uint8Array(sm.length);
    for (let i = 0; i < out.length; i++) out[i] = sm[i] === 255 ? 255 : big.has(lab[i]) ? 1 : 0;
    return { mask: out, thr };
  }
  /** مقارنة خريطتي ماء: 0 يابسة، 1 ماء دائم، 2 ماء جديد (فيضان)، 3 ماء انحسر، 255 بلا بيانات */
  function floodChange(before, after, N) {
    const n = before.length;
    let lab = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = before[i], b = after[i];
      lab[i] = a === 255 || b === 255 ? 255 : a && b ? 1 : b ? 2 : a ? 3 : 0;
    }
    if (N) lab = majority(lab, N, 4);
    const counts = [0, 0, 0, 0];
    let valid = 0;
    for (let i = 0; i < n; i++) if (lab[i] !== 255) { counts[lab[i]]++; valid++; }
    return { labels: lab, counts, valid };
  }
  /** تجميع البكسلات المتصلة (8 جيران) التي تحقق الشرط؛ lab رقم المجموعة لكل بكسل (0 = خارجها) */
  function components(test, N, H) {
    H = H || N;
    const lab = new Int32Array(N * H), comps = [], stack = new Int32Array(N * H);
    for (let p = 0; p < N * H; p++) {
      if (lab[p] || !test(p)) continue;
      const id = comps.length + 1, c = { id, n: 0, sx: 0, sy: 0, x0: N, y0: H, x1: -1, y1: -1, px: [] };
      let sp = 0;
      stack[sp++] = p; lab[p] = id;
      while (sp) {
        const q = stack[--sp], x = q % N, y = (q / N) | 0;
        c.n++; c.sx += x; c.sy += y;
        if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        if (c.px.length < 20000) c.px.push(q);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= N || yy >= H) continue;
          const r2 = yy * N + xx;
          if (!lab[r2] && test(r2)) { lab[r2] = id; stack[sp++] = r2; }
        }
      }
      c.cx = c.sx / c.n; c.cy = c.sy / c.n;
      comps.push(c);
    }
    return { lab, comps };
  }
  // نسبة الماء حول كل بكسل في نافذة (2r+1)² (صورة متكاملة)
  function waterAround(w, N, r) {
    const W = N + 1, S = new Int32Array(W * W), C = new Int32Array(W * W), out = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      let rs = 0, rc = 0;
      for (let x = 0; x < N; x++) {
        const v = w[y * N + x], k = (y + 1) * W + x + 1;
        if (v !== 255) { rc++; if (v === 1) rs++; }
        S[k] = S[k - W] + rs; C[k] = C[k - W] + rc;
      }
    }
    const box = (T, x0, y0, x1, y1) => T[y1 * W + x1] - T[y0 * W + x1] - T[y1 * W + x0] + T[y0 * W + x0];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(N, x + r + 1), y1 = Math.min(N, y + r + 1), c = box(C, x0, y0, x1, y1);
      out[y * N + x] = c ? box(S, x0, y0, x1, y1) / c : 0;
    }
    return out;
  }
  /** السفن: نقاط ساطعة جداً في VV الخام فوق البحر (عتبة نسبية لضجيج البحر، شبيهة بـ CFAR).
   *  sea: 1 بحر، 0 يابسة، 255 بلا بيانات (من نموذج الارتفاع أو من VH، لأن الرياح تخشّن البحر في VV).
   *  تُستبعد الأجسام المحاطة باليابسة (الموانئ والسواحل) والكبيرة جداً (جزر ومنشآت ثابتة) */
  function detectShips(db, water, N, cellM, o) {
    o = Object.assign({ k: 5, minDb: 10, seaShare: 0.6, win: 4, maxLen: 400, minSea: 200 }, o || {});
    const sea = [];
    for (let i = 0; i < db.length; i++) if (water[i] === 1 && !isNaN(db[i])) sea.push(db[i]);
    if (sea.length < o.minSea) return { ships: [], sea: sea.length, reason: 'nosea' };
    const s = Float32Array.from(sea).sort(), med = quant(s, 0.5);
    const dev = Float32Array.from(s, v => Math.abs(v - med)).sort(), sig = 1.4826 * quant(dev, 0.5);
    const thr = med + Math.max(o.minDb, o.k * sig), around = waterAround(water, N, o.win);
    const { comps } = components(p => water[p] !== 255 && db[p] > thr && around[p] >= o.seaShare, N);
    const ships = [];
    for (const c of comps) {
      const len = (Math.max(c.x1 - c.x0, c.y1 - c.y0) + 1) * cellM;
      if (len > o.maxLen) continue;
      let peak = -Infinity;
      for (const q of c.px) if (db[q] > peak) peak = db[q];
      ships.push({ x: c.cx, y: c.cy, n: c.n, len, peak, contrast: peak - med });
    }
    ships.sort((a, b) => b.peak - a.peak);
    return { ships: ships.slice(0, 500), sea: sea.length, thr, seaDb: med, sigma: sig };
  }
  /** بقع داكنة على البحر قد تكون تسرّب نفط: أدكن من البحر حولها بـ dark dB على الأقل ومساحتها ≥ minHa */
  function darkSpots(db, water, N, cellM, o) {
    o = Object.assign({ dark: 6, minHa: 1, calm: -22, minSea: 200 }, o || {});
    const sea = [];
    for (let i = 0; i < db.length; i++) if (water[i] === 1 && !isNaN(db[i])) sea.push(db[i]);
    if (sea.length < o.minSea) return { spots: [], labels: null, reason: 'nosea' };
    const s = Float32Array.from(sea).sort(), med = quant(s, 0.5);
    // البحر الهادئ جداً داكن كله، فلا تتميز فيه البقع
    if (med < o.calm) return { spots: [], labels: null, seaDb: med, reason: 'calm' };
    const thr = med - o.dark, minPx = Math.max(4, Math.round(o.minHa * 1e4 / (cellM * cellM)));
    const { lab, comps } = components(p => water[p] === 1 && db[p] < thr, N);
    const keep = new Set(), spots = [];
    for (const c of comps) {
      if (c.n < minPx) continue;
      let sum = 0;
      for (const q of c.px) sum += db[q];
      spots.push({ id: c.id, x: c.cx, y: c.cy, n: c.n, ha: c.n * cellM * cellM / 1e4, contrast: med - sum / c.px.length });
      keep.add(c.id);
    }
    const labels = new Uint8Array(N * N);
    for (let i = 0; i < labels.length; i++) labels[i] = keep.has(lab[i]) ? 1 : 0;
    spots.sort((a, b) => b.ha - a.ha);
    return { spots, labels, seaDb: med, thr };
  }
  /** مواعيد المرور القادمة من سجل الالتقاطات: كل قمر يعيد تصوير المسار نفسه كل cycle يوماً بالضبط
   *  (Sentinel-1: 12 يوماً، Sentinel-2: 10 أيام). acqs: [{t, plat, orbit}] */
  function nextPasses(acqs, now, cycle, horizon) {
    const day = 864e5, groups = new Map();
    for (const a of acqs) {
      if (!a || !Number.isFinite(a.t)) continue;
      const ph = a.orbit != null ? 'o' + a.orbit : 'p' + (((Math.floor(a.t / day) % cycle) + cycle) % cycle), key = (a.plat || '?') + '|' + ph;
      const g = groups.get(key);
      if (!g || a.t > g.t) groups.set(key, a);
    }
    const out = [];
    for (const a of groups.values()) {
      // قمر لم يصوّر هذا المسار منذ أكثر من دورتين: توقف أو تغيّرت خطة تصويره، فلا نتوقع له شيئاً
      if (now - a.t > (2 * cycle + 2) * day) continue;
      for (let t = a.t + cycle * day; t <= now + horizon * day; t += cycle * day) if (t > now) out.push(Object.assign({}, a, { t, pred: true }));
    }
    out.sort((x, y) => x.t - y.t);
    // التقاطان للقمر نفسه بفارق أقل من ساعتين = مرور واحد (مسار متداخل)
    return out.filter((p, i) => !out.slice(0, i).some(q => q.plat === p.plat && Math.abs(q.t - p.t) < 2 * 3600e3));
  }
  const RAMP_GRAY = ramp([[0, 8, 8, 8], [1, 250, 250, 250]]);
  addRamp('gray', RAMP_GRAY);
  const CLS_SAR_VV = [
    { max: -18, c: [30, 70, 150], label: 'ماء أو سطح أملس جداً' }, { max: -12, c: [150, 120, 80], label: 'تربة ملساء أو نبات قصير' },
    { max: -6, c: [110, 160, 80], label: 'نبات أو تربة خشنة' }, { max: 0, c: [40, 120, 60], label: 'نبات كثيف أو مبانٍ متفرقة' },
    { max: Infinity, c: [245, 235, 200], label: 'مبانٍ ومنشآت ومعادن' }];
  const CLS_SAR_WATER = [{ max: 15, c: [196, 170, 120], label: 'يابسة' }, { max: 18, c: [120, 170, 210], label: 'سطح أملس أو مبلل' }, { max: Infinity, c: [30, 80, 170], label: 'ماء غالباً' }];
  // تركيبات الرادار: كل قناة معادلة بالديسيبل بمدى ثابت، فتبقى الألوان قابلة للمقارنة بين التواريخ
  const S1_COMBOS = [
    { id: 'sar_fc', name: 'ألوان رادارية', ch: ['db(VV)', 'db(VH)', 'db(VV)-db(VH)'], rng: [[-20, 0], [-26, -6], [2, 14]], abbr: 'VV-VH-VV/VH',
      what: 'الأحمر VV والأخضر VH والأزرق نسبتهما: النبات أخضر، والمباني بيضاء أو صفراء، والتربة العارية بنفسجية، والماء أسود.' },
    { id: 'sar_dual', name: 'الاستقطابان', ch: ['db(VV)', 'db(VH)', 'db(VV)'], rng: [[-20, 0], [-26, -6], [-20, 0]], abbr: 'VV-VH-VV',
      what: 'ما يرتد بقوة في الاستقطابين يظهر أبيض، وما يغلب فيه VH (النبات) يظهر أخضر.' }
  ];
  const S1_INDICES = [
    { id: 'sar_vv', abbr: 'VV dB', g: 'sar', name: 'الارتداد VV', f: 'db(VV)', lo: -25, hi: 0, ramp: 'gray', kind: 'db', thr: 3, cls: CLS_SAR_VV,
      what: 'شدة الارتداد بالاستقطاب العمودي: الماء الهادئ أسود، والمباني والمعادن بيضاء. أفضل قناة للماء والسفن.' },
    { id: 'sar_vh', abbr: 'VH dB', g: 'sar', name: 'الارتداد VH', f: 'db(VH)', lo: -30, hi: -5, ramp: 'gray', kind: 'db', thr: 3,
      what: 'الاستقطاب المتقاطع: يرتفع مع كثافة النبات وتشابك أغصانه، فيفيد في متابعة نمو المحاصيل والغابات.' },
    { id: 'sar_ratio', abbr: 'VV/VH dB', g: 'sar', name: 'نسبة الاستقطابين', f: 'db(VV)-db(VH)', lo: 2, hi: 14, ramp: 'rainbow', kind: 'db', thr: 2,
      what: 'تنخفض فوق النبات الكثيف وترتفع فوق التربة العارية والماء، فتميّز الحقول المزروعة من البور.' },
    { id: 'sar_rvi', abbr: 'RVI', g: 'sar', name: 'مؤشر النبات الراداري', f: '4*VH/(VV+VH)', lo: 0, hi: 1, ramp: 'ndvi', kind: 'nd', thr: 0.1,
      what: 'يقيس نمو النبات من الرادار، فيعمل تحت الغيوم وفي الشتاء: قرب الصفر تربة عارية، وفوق 0.5 نبات كثيف.' },
    { id: 'sar_water', abbr: '−VV dB', g: 'sar', name: 'الماء بالرادار', f: '-db(VV)', lo: 8, hi: 26, ramp: 'water', kind: 'db', thr: 3, cls: CLS_SAR_WATER,
      what: 'الماء يعكس موجات الرادار بعيداً كالمرآة فيبدو داكناً جداً. يعمل تحت الغيوم، فيفيد في الفيضانات والسدود.' }
  ];

  /* ---------- فك ضغط Zstandard (RFC 8878) بلا مكتبات: تضمينات AlphaEarth مضغوطة به ---------- */
  const ZS_LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
  const ZS_LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  const ZS_ML_BASE = Array.from({ length: 32 }, (_, i) => i + 3).concat([35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539]);
  const ZS_ML_BITS = new Array(32).fill(0).concat([1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const ZS_LL_DEF = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1];
  const ZS_ML_DEF = [1, 4, 3, 2, 2, 2, 2, 2, 2].concat(new Array(37).fill(1), new Array(7).fill(-1));
  const ZS_OF_DEF = [1, 1, 1, 1, 1, 1, 2, 2, 2].concat(new Array(15).fill(1), new Array(5).fill(-1));
  const zsErr = m => new Error('zstd: ' + m);
  // قارئ بتات عكسي: يبدأ من آخر بايت بعد علامة البدء، والقراءة الزائدة بعد البداية أصفار (pos < 0 = تجاوز)
  function ZsBits(src, start, end) {
    const last = src[end - 1];
    if (!last || end <= start) throw zsErr('bitstream');
    this.s = src; this.b = start; this.pos = (end - 1 - start) * 8 + (31 - Math.clz32(last));
  }
  ZsBits.prototype.get = function (p, n) {
    const s = this.s, i = this.b + (p >> 3);
    return (((s[i] | (s[i + 1] << 8) | (s[i + 2] << 16) | (s[i + 3] << 24)) >>> (p & 7)) & ((1 << n) - 1)) >>> 0;
  };
  ZsBits.prototype.read = function (n) {
    if (!n) return 0;
    if (n > 24) { const lo = n - 16, hi = this.read(lo); return hi * 65536 + this.read(16); }
    this.pos -= n;
    if (this.pos >= 0) return this.get(this.pos, n);
    const have = this.pos + n;
    return have > 0 ? this.get(0, have) << (n - have) : 0;
  };
  ZsBits.prototype.peek = function (n) {
    const p = this.pos - n;
    if (p >= 0) return this.get(p, n);
    const have = this.pos;
    return have > 0 ? this.get(0, have) << (n - have) : 0;
  };
  // وصف جدول FSE: يعيد الاحتمالات المعيارية ودقة الجدول وموضع البايت التالي
  function zsReadFSE(src, pos, maxSym) {
    let bit = pos * 8;
    const rd = n => { let v = 0; for (let i = 0; i < n; i++, bit++) v |= ((src[bit >> 3] >> (bit & 7)) & 1) << i; return v; };
    const al = rd(4) + 5;
    if (al > 15) throw zsErr('accuracy');
    let remaining = (1 << al) + 1, threshold = 1 << al, nb = al + 1, sym = 0, prev0 = false;
    const norm = [];
    while (remaining > 1 && sym <= maxSym) {
      if (prev0) {
        let n0 = sym;
        for (;;) { const f = rd(2); n0 += f; if (f !== 3) break; }
        if (n0 > maxSym + 1) throw zsErr('symbols');
        while (sym < n0) norm[sym++] = 0;
      }
      const max = (2 * threshold - 1) - remaining, save = bit, v = rd(nb);
      let count;
      if ((v & (threshold - 1)) < max) { count = v & (threshold - 1); bit = save + nb - 1; } else { count = v & (2 * threshold - 1); if (count >= threshold) count -= max; }
      count--;
      remaining -= count < 0 ? -count : count;
      norm[sym++] = count;
      prev0 = count === 0;
      while (remaining < threshold) { nb--; threshold >>= 1; }
    }
    if (remaining !== 1) throw zsErr('fse table');
    return { norm, al, pos: (bit + 7) >> 3 };
  }
  function zsBuildFSE(norm, al) {
    const size = 1 << al, sym = new Uint8Array(size), nb = new Uint8Array(size), base = new Uint16Array(size), next = [];
    let high = size - 1;
    for (let s = 0; s < norm.length; s++) { if (norm[s] === -1) { sym[high--] = s; next[s] = 1; } else next[s] = norm[s]; }
    const step = (size >> 1) + (size >> 3) + 3, mask = size - 1;
    let p = 0;
    for (let s = 0; s < norm.length; s++) for (let i = 0; i < norm[s]; i++) {
      sym[p] = s;
      do p = (p + step) & mask; while (p > high);
    }
    for (let u = 0; u < size; u++) {
      const ns = next[sym[u]]++, bits = al - (31 - Math.clz32(ns));
      nb[u] = bits; base[u] = (ns << bits) - size;
    }
    return { sym, nb, base, al };
  }
  const zsRLE = s => ({ sym: Uint8Array.of(s), nb: Uint8Array.of(0), base: Uint16Array.of(0), al: 0 });
  let ZS_DEF = null;
  const zsDefaults = () => ZS_DEF || (ZS_DEF = { ll: zsBuildFSE(ZS_LL_DEF, 6), of: zsBuildFSE(ZS_OF_DEF, 5), ml: zsBuildFSE(ZS_ML_DEF, 6) });
  // أوزان هوفمان: مباشرة بأربع بتات أو مضغوطة بـ FSE بحالتين متناوبتين
  function zsHuffWeights(src, pos) {
    const hb = src[pos++];
    let w;
    if (hb >= 128) {
      const n = hb - 127;
      w = new Uint8Array(n);
      for (let i = 0; i < n; i++) { const b = src[pos + (i >> 1)]; w[i] = i & 1 ? b & 15 : b >> 4; }
      pos += (n + 1) >> 1;
    } else {
      const end = pos + hb, t = zsReadFSE(src, pos, 255), dt = zsBuildFSE(t.norm, t.al), br = new ZsBits(src, t.pos, end), out = [];
      let s1 = br.read(dt.al), s2 = br.read(dt.al);
      for (;;) {
        out.push(dt.sym[s1]); s1 = dt.base[s1] + br.read(dt.nb[s1]);
        if (br.pos < 0) { out.push(dt.sym[s2]); break; }
        out.push(dt.sym[s2]); s2 = dt.base[s2] + br.read(dt.nb[s2]);
        if (br.pos < 0) { out.push(dt.sym[s1]); break; }
        if (out.length > 255) throw zsErr('weights');
      }
      w = Uint8Array.from(out); pos = end;
    }
    return { w, pos };
  }
  function zsBuildHuff(w) {
    let total = 0;
    for (let i = 0; i < w.length; i++) if (w[i]) total += 1 << (w[i] - 1);
    const bits = 32 - Math.clz32(total), rest = (1 << bits) - total;
    if (!total || bits > 11 || (rest & (rest - 1))) throw zsErr('huffman');
    const n = w.length + 1, W = new Uint8Array(n);
    W.set(w); W[n - 1] = 32 - Math.clz32(rest);
    const size = 1 << bits, sym = new Uint8Array(size), nb = new Uint8Array(size), start = new Array(bits + 2).fill(0), cnt = new Array(bits + 2).fill(0);
    for (let s = 0; s < n; s++) cnt[W[s]]++;
    for (let r = 1, acc = 0; r <= bits; r++) { start[r] = acc; acc += cnt[r] << (r - 1); }
    for (let s = 0; s < n; s++) {
      const x = W[s];
      if (!x) continue;
      const len = 1 << (x - 1), st = start[x];
      sym.fill(s, st, st + len); nb.fill(bits + 1 - x, st, st + len);
      start[x] += len;
    }
    return { sym, nb, bits };
  }
  function zsHuffStream(src, a, b, T, out, o, n) {
    const br = new ZsBits(src, a, b), sym = T.sym, nb = T.nb, bits = T.bits;
    for (let i = 0; i < n; i++) { const k = br.peek(bits); out[o + i] = sym[k]; br.pos -= nb[k]; }
  }
  function zsLiterals(src, p, st) {
    const b0 = src[p], type = b0 & 3, sf = (b0 >> 2) & 3;
    if (type < 2) {
      let size;
      if (!(sf & 1)) { size = b0 >> 3; p += 1; } else if (sf === 1) { size = (b0 >> 4) + (src[p + 1] << 4); p += 2; } else { size = (b0 >> 4) + (src[p + 1] << 4) + (src[p + 2] << 12); p += 3; }
      if (type === 0) return { lit: src.subarray(p, p + size), pos: p + size };
      return { lit: new Uint8Array(size).fill(src[p]), pos: p + 1 };
    }
    let regen, comp, streams = 4;
    if (sf < 2) { const v = b0 | (src[p + 1] << 8) | (src[p + 2] << 16); regen = (v >> 4) & 0x3FF; comp = (v >> 14) & 0x3FF; p += 3; if (sf === 0) streams = 1; }
    else if (sf === 2) { const v = (b0 | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0; regen = (v >>> 4) & 0x3FFF; comp = (v >>> 18) & 0x3FFF; p += 4; }
    else { const v = b0 + src[p + 1] * 256 + src[p + 2] * 65536 + src[p + 3] * 16777216 + src[p + 4] * 4294967296; regen = Math.floor(v / 16) % 262144; comp = Math.floor(v / 4194304) % 262144; p += 5; }
    const end = p + comp;
    if (type === 2) { const h = zsHuffWeights(src, p); st.huf = zsBuildHuff(h.w); p = h.pos; } else if (!st.huf) throw zsErr('treeless literals');
    const lit = new Uint8Array(regen);
    if (streams === 1) zsHuffStream(src, p, end, st.huf, lit, 0, regen);
    else {
      const a = p + 6, b = a + (src[p] | (src[p + 1] << 8)), c = b + (src[p + 2] | (src[p + 3] << 8)), d = c + (src[p + 4] | (src[p + 5] << 8)), seg = (regen + 3) >> 2;
      zsHuffStream(src, a, b, st.huf, lit, 0, seg);
      zsHuffStream(src, b, c, st.huf, lit, seg, seg);
      zsHuffStream(src, c, d, st.huf, lit, 2 * seg, seg);
      zsHuffStream(src, d, end, st.huf, lit, 3 * seg, regen - 3 * seg);
    }
    return { lit, pos: end };
  }
  function zsSequences(src, p, end, st, lit, W) {
    let ns = src[p++];
    if (ns >= 128) { if (ns === 255) { ns = src[p] + (src[p + 1] << 8) + 0x7F00; p += 2; } else ns = ((ns - 128) << 8) + src[p++]; }
    if (!ns) { W.put(lit, 0, lit.length); return; }
    const modes = src[p++], D = zsDefaults();
    const tbl = (mode, key, maxSym) => {
      if (mode === 0) return D[key];
      if (mode === 1) return zsRLE(src[p++]);
      if (mode === 2) { const t = zsReadFSE(src, p, maxSym); p = t.pos; return zsBuildFSE(t.norm, t.al); }
      if (!st.prev[key]) throw zsErr('repeat table');
      return st.prev[key];
    };
    const LL = st.prev.ll = tbl(modes >> 6, 'll', 35), OF = st.prev.of = tbl((modes >> 4) & 3, 'of', 31), ML = st.prev.ml = tbl((modes >> 2) & 3, 'ml', 52);
    const br = new ZsBits(src, p, end), rep = st.rep;
    let sLL = br.read(LL.al), sOF = br.read(OF.al), sML = br.read(ML.al), li = 0;
    for (let i = 0; i < ns; i++) {
      const llc = LL.sym[sLL], ofc = OF.sym[sOF], mlc = ML.sym[sML];
      const ofv = ofc ? 2 ** ofc + br.read(ofc) : 1;
      const ml = ZS_ML_BASE[mlc] + br.read(ZS_ML_BITS[mlc]), ll = ZS_LL_BASE[llc] + br.read(ZS_LL_BITS[llc]);
      let off;
      if (ofv > 3) { off = ofv - 3; rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = off; }
      else {
        const idx = ofv - 1 + (ll === 0 ? 1 : 0);
        if (idx === 0) off = rep[0];
        else if (idx === 3) { off = rep[0] - 1; rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = off; }
        else { off = rep[idx]; if (idx === 2) rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = off; }
      }
      if (i < ns - 1) {
        sLL = LL.base[sLL] + br.read(LL.nb[sLL]);
        sML = ML.base[sML] + br.read(ML.nb[sML]);
        sOF = OF.base[sOF] + br.read(OF.nb[sOF]);
      }
      if (li + ll > lit.length) throw zsErr('literals overrun');
      W.put(lit, li, ll); li += ll;
      W.match(off, ml);
    }
    W.put(lit, li, lit.length - li);
  }
  /** يفك إطارات zstd متتالية؛ hint حجم متوقع حين لا يذكر الإطار حجمه */
  function zstdDecompress(src, hint) {
    const parts = [];
    let p = 0;
    while (p + 4 <= src.length) {
      const magic = (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0;
      p += 4;
      if ((magic & 0xFFFFFFF0) >>> 0 === 0x184D2A50) { p += 4 + ((src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0); continue; }
      if (magic !== 0xFD2FB528) throw zsErr('not a zstd frame');
      const fhd = src[p++], fcsFlag = fhd >> 6, single = (fhd >> 5) & 1, dictLen = [0, 1, 2, 4][fhd & 3];
      if (fhd & 8) throw zsErr('reserved bit');
      if (!single) p++;
      let dict = 0;
      for (let i = 0; i < dictLen; i++) dict += src[p + i] * 2 ** (8 * i);
      if (dict) throw zsErr('dictionaries are not supported');
      p += dictLen;
      const fl = fcsFlag ? [0, 2, 4, 8][fcsFlag] : single ? 1 : 0;
      let fcs = -1;
      if (fl === 1) fcs = src[p];
      else if (fl === 2) fcs = (src[p] | (src[p + 1] << 8)) + 256;
      else if (fl === 4) fcs = (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0;
      else if (fl === 8) fcs = ((src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0) + ((src[p + 4] | (src[p + 5] << 8) | (src[p + 6] << 16) | (src[p + 7] << 24)) >>> 0) * 4294967296;
      p += fl;
      const W = {
        b: new Uint8Array(fcs >= 0 ? fcs : Math.max(hint || 0, 65536)), o: 0,
        need(n) { if (this.o + n <= this.b.length) return; const nb = new Uint8Array(Math.max(this.o + n, this.b.length * 2)); nb.set(this.b.subarray(0, this.o)); this.b = nb; },
        put(a, i, n) { if (n <= 0) return; this.need(n); this.b.set(a.subarray(i, i + n), this.o); this.o += n; },
        match(off, n) {
          if (off > this.o || off < 1) throw zsErr('bad offset');
          this.need(n);
          const b = this.b, s = this.o - off;
          if (off >= n) b.copyWithin(this.o, s, s + n); else for (let k = 0; k < n; k++) b[this.o + k] = b[s + k];
          this.o += n;
        }
      };
      const st = { rep: [1, 4, 8], prev: {}, huf: null };
      for (;;) {
        const bh = src[p] | (src[p + 1] << 8) | (src[p + 2] << 16), last = bh & 1, type = (bh >> 1) & 3, size = bh >>> 3;
        p += 3;
        if (type === 0) { W.put(src, p, size); p += size; }
        else if (type === 1) { W.need(size); W.b.fill(src[p], W.o, W.o + size); W.o += size; p += 1; }
        else if (type === 2) { const e = p + size, L = zsLiterals(src, p, st); zsSequences(src, L.pos, e, st, L.lit, W); p = e; }
        else throw zsErr('reserved block');
        if (last) break;
        if (p >= src.length) throw zsErr('truncated');
      }
      if (fhd & 4) p += 4;
      if (fcs >= 0 && W.o !== fcs) throw zsErr('size mismatch');
      parts.push(W.b.subarray(0, W.o));
    }
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
    let o = 0;
    for (const x of parts) { out.set(x, o); o += x.length; }
    return out;
  }

  /* ---------- تضمينات AlphaEarth من Google Earth AI (فسيفساء Zarr على Source Cooperative) ---------- */
  // 64 رقماً لكل بكسل 10 م تلخّص صور الأقمار البصرية والرادارية والارتفاع والمناخ لسنة كاملة؛ متجهات طولها 1
  const AEF = { url: 'https://data.source.coop/tge-labs/aef-mosaic/embeddings', px: 0.00008983111749910169, x0: -180, y0: 83.68570533713473, H: 1859584, W: 4009984, shard: 4096, chunk: 256, nb: 64, first: 2017, last: 2025 };
  const AEF_LUT = (() => { const t = new Float32Array(256); for (let q = -128; q < 128; q++) t[q & 255] = q === -128 ? NaN : Math.sign(q) * (q / 127.5) ** 2; return t; })();
  /** نافذة البكسلات التي تقع مراكزها داخل الحدود {n,s,e,w}، مع حدودها الفعلية على حواف البكسلات */
  function aefWindow(b) {
    const r0 = Math.max(0, Math.ceil((AEF.y0 - b.n) / AEF.px - 0.5)), r1 = Math.min(AEF.H, Math.floor((AEF.y0 - b.s) / AEF.px - 0.5) + 1);
    const c0 = Math.max(0, Math.ceil((b.w - AEF.x0) / AEF.px - 0.5)), c1 = Math.min(AEF.W, Math.floor((b.e - AEF.x0) / AEF.px - 0.5) + 1);
    return { r0, r1, c0, c1, rows: Math.max(0, r1 - r0), cols: Math.max(0, c1 - c0), bounds: { n: AEF.y0 - r0 * AEF.px, s: AEF.y0 - r1 * AEF.px, w: AEF.x0 + c0 * AEF.px, e: AEF.x0 + c1 * AEF.px } };
  }
  const aefPixelLL = (win, i) => ({ lat: AEF.y0 - (win.r0 + Math.floor(i / win.cols) + 0.5) * AEF.px, lng: AEF.x0 + (win.c0 + i % win.cols + 0.5) * AEF.px });
  function aefChunks(win) {
    const C = AEF.chunk, per = AEF.shard / C, out = [];
    for (let cy = Math.floor(win.r0 / C); cy <= Math.floor((win.r1 - 1) / C); cy++)
      for (let cx = Math.floor(win.c0 / C); cx <= Math.floor((win.c1 - 1) / C); cx++)
        out.push({ cy, cx, sy: Math.floor(cy / per), sx: Math.floor(cx / per), i: (cy % per) * per + (cx % per) });
    return out;
  }
  const aefShardPath = (t, sy, sx) => 'c/' + t + '/0/' + sy + '/' + sx;
  /** فهرس الشريحة في آخرها: 256 زوجاً (موضع، طول) بأعداد 64 بت، ثم crc32c؛ القيمة القصوى = قطعة غير موجودة */
  function aefIndex(u8) {
    const n = (AEF.shard / AEF.chunk) ** 2;
    if (u8.byteLength < n * 16) throw new Error('فهرس الشريحة ناقص');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), off = new Float64Array(n), len = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const ol = dv.getUint32(i * 16, true), oh = dv.getUint32(i * 16 + 4, true), nl = dv.getUint32(i * 16 + 8, true), nh = dv.getUint32(i * 16 + 12, true);
      if (ol === 0xFFFFFFFF && oh === 0xFFFFFFFF) { off[i] = -1; len[i] = 0; } else { off[i] = oh * 4294967296 + ol; len[i] = nh * 4294967296 + nl; }
    }
    return { off, len };
  }
  /** ينسخ قطعة (64 × 256 × 256 مرتبة حسب القناة) إلى مصفوفة النافذة المرتبة حسب البكسل */
  function aefPlace(win, E, chunk, cy, cx) {
    const C = AEF.chunk, plane = C * C, nb = AEF.nb;
    const ra = Math.max(win.r0, cy * C), rb = Math.min(win.r1, (cy + 1) * C), ca = Math.max(win.c0, cx * C), cb = Math.min(win.c1, (cx + 1) * C);
    for (let r = ra; r < rb; r++) for (let c = ca; c < cb; c++) {
      const s = (r - cy * C) * C + (c - cx * C), d = ((r - win.r0) * win.cols + (c - win.c0)) * nb;
      for (let b = 0; b < nb; b++) E[d + b] = chunk[b * plane + s];
    }
  }
  function aefDequant(E) {
    const nb = AEF.nb, n = E.length / nb, V = new Float32Array(E.length), ok = new Uint8Array(n);
    let valid = 0;
    for (let p = 0; p < n; p++) {
      if (E[p * nb] === -128) continue;
      ok[p] = 1; valid++;
      for (let b = 0; b < nb; b++) V[p * nb + b] = AEF_LUT[E[p * nb + b] & 255];
    }
    return { V, ok, n, valid };
  }
  /** متوسط متجهات بكسلات مختارة ثم توحيد طوله (مرجع التشابه) */
  function aefMean(D, idx) {
    const nb = AEF.nb, m = new Float32Array(nb);
    let k = 0;
    for (const p of idx) { if (!D.ok[p]) continue; k++; for (let b = 0; b < nb; b++) m[b] += D.V[p * nb + b]; }
    if (!k) return null;
    let l = 0;
    for (let b = 0; b < nb; b++) l += m[b] * m[b];
    l = Math.sqrt(l) || 1;
    for (let b = 0; b < nb; b++) m[b] /= l;
    return m;
  }
  /** التشابه (جيب تمام الزاوية) بين كل بكسل والمرجع: 1 متطابق تماماً */
  function aefSimilarity(D, ref) {
    const nb = AEF.nb, out = new Float32Array(D.n).fill(NaN);
    for (let p = 0; p < D.n; p++) { if (!D.ok[p]) continue; let s = 0; for (let b = 0; b < nb; b++) s += D.V[p * nb + b] * ref[b]; out[p] = s; }
    return out;
  }
  /** التغيّر بين سنتين: 1 - التشابه بين متجهي البكسل نفسه */
  function aefChange(D1, D2) {
    const nb = AEF.nb, out = new Float32Array(D1.n).fill(NaN);
    for (let p = 0; p < D1.n; p++) { if (!D1.ok[p] || !D2.ok[p]) continue; let s = 0; for (let b = 0; b < nb; b++) s += D1.V[p * nb + b] * D2.V[p * nb + b]; out[p] = 1 - s; }
    return out;
  }
  function seededRandom(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  /** k-means كروي (بالتشابه الزاوي) على عينة ثم تصنيف كل البكسلات؛ الفئات مرتبة من الأكبر مساحة */
  function aefKMeans(D, k, o) {
    o = Object.assign({ sample: 6000, iters: 20, seed: 7 }, o || {});
    const nb = AEF.nb, rnd = seededRandom(o.seed), valid = [];
    for (let p = 0; p < D.n; p++) if (D.ok[p]) valid.push(p);
    if (valid.length < k) return null;
    const S = valid.length <= o.sample ? valid : Array.from({ length: o.sample }, () => valid[Math.floor(rnd() * valid.length)]);
    const dot = (p, C, c) => { let s = 0; for (let b = 0; b < nb; b++) s += D.V[p * nb + b] * C[c * nb + b]; return s; };
    let C = new Float32Array(k * nb);
    // k-means++ بالمسافة الزاوية 1 - التشابه
    const first = S[Math.floor(rnd() * S.length)];
    C.set(D.V.subarray(first * nb, first * nb + nb), 0);
    const dmin = new Float64Array(S.length).fill(Infinity);
    for (let c = 1; c < k; c++) {
      let tot = 0;
      for (let i = 0; i < S.length; i++) { const d = Math.max(0, 1 - dot(S[i], C, c - 1)); if (d < dmin[i]) dmin[i] = d; tot += dmin[i] * dmin[i]; }
      let r = rnd() * tot, pick = S[S.length - 1];
      for (let i = 0; i < S.length; i++) { r -= dmin[i] * dmin[i]; if (r <= 0) { pick = S[i]; break; } }
      C.set(D.V.subarray(pick * nb, pick * nb + nb), c * nb);
    }
    const assign = p => { let best = 0, bv = -Infinity; for (let c = 0; c < k; c++) { const s = dot(p, C, c); if (s > bv) { bv = s; best = c; } } return best; };
    for (let it = 0; it < o.iters; it++) {
      const sum = new Float64Array(k * nb), cnt = new Int32Array(k);
      let moved = false;
      for (const p of S) { const c = assign(p); cnt[c]++; for (let b = 0; b < nb; b++) sum[c * nb + b] += D.V[p * nb + b]; }
      const N2 = new Float32Array(k * nb);
      for (let c = 0; c < k; c++) {
        let l = 0;
        for (let b = 0; b < nb; b++) l += sum[c * nb + b] ** 2;
        l = Math.sqrt(l);
        for (let b = 0; b < nb; b++) N2[c * nb + b] = l ? sum[c * nb + b] / l : C[c * nb + b];
        for (let b = 0; b < nb; b++) if (Math.abs(N2[c * nb + b] - C[c * nb + b]) > 1e-5) moved = true;
      }
      C = N2;
      if (!moved) break;
    }
    const lab = new Uint8Array(D.n).fill(255), count = new Array(k).fill(0);
    for (const p of valid) { const c = assign(p); lab[p] = c; count[c]++; }
    const order = count.map((n, c) => c).sort((a, b) => count[b] - count[a]), rank = new Array(k);
    order.forEach((c, i) => { rank[c] = i; });
    for (let p = 0; p < D.n; p++) if (lab[p] !== 255) lab[p] = rank[lab[p]];
    const cent = new Float32Array(k * nb);
    order.forEach((c, i) => cent.set(C.subarray(c * nb, c * nb + nb), i * nb));
    return { lab, cent, count: order.map(c => count[c]), k };
  }
  /** صورة بثلاث قنوات من التضمين (مثل A01 وA16 وA09) بشدّ 2% إلى 98% لكل قناة */
  function aefRGB(D, bands) {
    const nb = AEF.nb, out = new Uint8ClampedArray(D.n * 4), lo = [], hi = [];
    bands.forEach((b, j) => {
      const v = [];
      for (let p = 0; p < D.n; p += Math.max(1, Math.floor(D.n / 20000))) if (D.ok[p]) v.push(D.V[p * nb + b]);
      v.sort((x, y) => x - y);
      lo[j] = v.length ? v[Math.floor(v.length * 0.02)] : -0.2; hi[j] = v.length ? v[Math.floor(v.length * 0.98)] : 0.2;
      if (hi[j] - lo[j] < 1e-6) hi[j] = lo[j] + 1e-6;
    });
    for (let p = 0; p < D.n; p++) {
      if (!D.ok[p]) continue;
      for (let j = 0; j < 3; j++) out[p * 4 + j] = (D.V[p * nb + bands[j]] - lo[j]) / (hi[j] - lo[j]) * 255;
      out[p * 4 + 3] = 255;
    }
    return out;
  }

  /* ---------- تحليل Surfer: شبكة منتظمة وخرائطها القياسية ---------- */
  /** فاصل كنتور «مقروء» (1 أو 2 أو 2.5 أو 5 مضروبة في قوة للعشرة) يعطي نحو target خطاً */
  function niceInterval(range, target) {
    if (!(range > 0) || !isFinite(range)) return 1;
    const raw = range / (target || 12), p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  function contourLevels(lo, hi, iv) {
    const out = [];
    if (!(iv > 0)) return out;
    for (let k = Math.ceil(lo / iv - 1e-9); k * iv <= hi + 1e-9 && out.length < 400; k++) out.push(+(k * iv).toPrecision(12));
    return out;
  }
  /** تنعيم غاوسي منفصل لشبكة W×H يتجاهل القيم المفقودة (NaN) */
  function gaussBlur(a, W, H, sigma) {
    if (!(sigma > 0.05)) return Float32Array.from(a);
    const r = Math.max(1, Math.ceil(sigma * 3)), k = new Float64Array(2 * r + 1);
    for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-i * i / (2 * sigma * sigma));
    const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
    const pass = (src, dst, horiz) => {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let s = 0, w = 0;
        for (let i = -r; i <= r; i++) {
          const xx = horiz ? x + i : x, yy = horiz ? y : y + i;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const v = src[yy * W + xx];
          if (!isNaN(v)) { s += v * k[i + r]; w += k[i + r]; }
        }
        dst[y * W + x] = w ? s / w : NaN;
      }
    };
    pass(a, tmp, true); pass(tmp, out, false);
    for (let i = 0; i < a.length; i++) if (isNaN(a[i])) out[i] = NaN;
    return out;
  }
  /** قيمة ثنائية الخطية في شبكة W×H عند إحداثيات كسرية (العقدة i عند i) */
  function bilinearAt(a, W, H, x, y) {
    x = clamp(x, 0, W - 1); y = clamp(y, 0, H - 1);
    const x0 = Math.min(W - 2, Math.floor(x)), y0 = Math.min(H - 2, Math.floor(y)), fx = x - x0, fy = y - y0;
    const p = y0 * W + x0, a00 = a[p], a10 = a[p + 1], a01 = a[p + W], a11 = a[p + W + 1];
    return (a00 * (1 - fx) + a10 * fx) * (1 - fy) + (a01 * (1 - fx) + a11 * fx) * fy;
  }
  function gridStats(Z) {
    let n = 0, s = 0, q = 0, lo = Infinity, hi = -Infinity, ilo = -1, ihi = -1;
    for (let i = 0; i < Z.length; i++) {
      const v = Z[i];
      if (isNaN(v)) continue;
      n++; s += v; q += v * v;
      if (v < lo) { lo = v; ilo = i; }
      if (v > hi) { hi = v; ihi = i; }
    }
    const mean = n ? s / n : NaN;
    return { n, mean, sd: n ? Math.sqrt(Math.max(q / n - mean * mean, 0)) : NaN, min: lo, max: hi, imin: ilo, imax: ihi };
  }
  /** المتبقي = القيمة ناقص الاتجاه الإقليمي المنعّم (مثل Residuals في Surfer)، والشذوذ ما تجاوز ±k انحراف معياري */
  // مستوٍ بأقل المربعات z = a + b·x + c·y، يُطرح أولاً حتى لا يصنع الميل العام شذوذاً كاذباً عند الحواف
  function planeFit(Z, G) {
    let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const z = Z[y * G + x];
      if (isNaN(z)) continue;
      n++; sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z;
    }
    const m = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]], v = [sz, sxz, syz];
    const det = M => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const D = det(m);
    if (!n || Math.abs(D) < 1e-12) return { a: n ? sz / n : 0, b: 0, c: 0 };
    const col = j => m.map((r, i) => r.map((q, k) => k === j ? v[i] : q));
    return { a: det(col(0)) / D, b: det(col(1)) / D, c: det(col(2)) / D };
  }
  function residualGrid(Z, G, sigma, k, minThr) {
    const P = planeFit(Z, G), Dt = new Float32Array(Z.length);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const i = y * G + x; Dt[i] = Z[i] - (P.a + P.b * x + P.c * y); }
    const Tb = gaussBlur(Dt, G, G, sigma), R = new Float32Array(Z.length), T = new Float32Array(Z.length);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const i = y * G + x; R[i] = Dt[i] - Tb[i]; T[i] = Z[i] - R[i]; }
    const st = gridStats(R);
    // حد أدنى حتى لا يصير ضجيج الحساب في سطح مستوٍ «شذوذاً»
    return { R, T, sd: st.sd, thr: Math.max((k || 1.5) * st.sd, minThr || 0) };
  }
  /** مناطق الشذوذ المتصلة: موجبة (أعلى من محيطها) وسالبة (أخفض) مرتبة بالشدة */
  function anomalyZones(R, G, thr, minCells) {
    const out = [];
    if (!(thr > 0)) return out;
    for (const sign of [1, -1]) {
      const { comps } = components(p => !isNaN(R[p]) && sign * R[p] > thr, G);
      for (const c of comps) {
        if (c.n < (minCells || 4)) continue;
        let peak = 0, sum = 0, pi = c.px[0];
        for (const q of c.px) { const v = sign * R[q]; sum += v; if (v > peak) { peak = v; pi = q; } }
        // px وpy موضع الذروة داخل المنطقة (مركز الثقل قد يقع خارج منطقة على شكل L)
        out.push({ sign, x: c.cx, y: c.cy, px: pi % G, py: (pi / G) | 0, n: c.n, peak: sign * peak, mean: sign * sum / c.px.length });
      }
    }
    return out.sort((a, b) => Math.abs(b.peak) * Math.sqrt(b.n) - Math.abs(a.peak) * Math.sqrt(a.n));
  }
  /** تظليل لشبكة (ضوء من الشمال الغربي 315° بارتفاع 45°)؛ zf تضخيم رأسي */
  function hillshadeGrid(Z, G, cell, zf) {
    const out = new Float32Array(G * G), az = rad(315), alt = rad(45), at = (x, y) => Z[clamp(y, 0, G - 1) * G + clamp(x, 0, G - 1)];
    const lx = Math.sin(az) * Math.cos(alt), ly = Math.cos(az) * Math.cos(alt), lz = Math.sin(alt);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const dzdx = (at(x + 1, y) - at(x - 1, y)) / (2 * cell) * (zf || 1), dzdy = (at(x, y - 1) - at(x, y + 1)) / (2 * cell) * (zf || 1);
      const nx = -dzdx, ny = -dzdy, nz = 1, l = Math.hypot(nx, ny, nz), v = (nx * lx + ny * ly + nz * lz) / l;
      out[y * G + x] = isNaN(v) ? NaN : clamp(v, 0, 1);
    }
    return out;
  }
  /** ملف شبكة Surfer النصي (DSAA). Z مخزّنة من الشمال إلى الجنوب، والملف يبدأ بالصف الجنوبي كما يتوقع Surfer */
  function surferGRD(Z, G, x0, x1, y0, y1) {
    const st = gridStats(Z), f = v => isNaN(v) ? '1.70141e+38' : (+v.toPrecision(8)).toString(), lines = ['DSAA', G + ' ' + G, x0 + ' ' + x1, y0 + ' ' + y1, f(st.min) + ' ' + f(st.max)];
    for (let r = G - 1; r >= 0; r--) {
      const row = [];
      for (let c = 0; c < G; c++) row.push(f(Z[r * G + c]));
      for (let i = 0; i < row.length; i += 10) lines.push(row.slice(i, i + 10).join(' '));
      lines.push('');
    }
    return lines.join('\n');
  }
  /** إسقاط متوازٍ لسطح ثلاثي الأبعاد كما في Surfer. az اتجاه الكاميرا من المركز (225 = من الجنوب الغربي)، وtilt ميلها فوق الأفق،
   *  وheight ارتفاع أعلى نقطة نسبةً إلى عرض القاعدة. يعيد إحداثيات الشاشة لكل عقدة (y للأعلى) والخلايا من الأبعد إلى الأقرب
   *  والحواف الأمامية التي تُرسم عليها الجوانب */
  function project3D(Z, G, o) {
    o = Object.assign({ az: 225, tilt: 30, height: 0.25 }, o || {});
    const st = gridStats(Z), rg = st.max - st.min || 1, t = rad(o.tilt), dir = rad(o.az - 180);
    const sd = Math.sin(dir), cd = Math.cos(dir), sT = Math.sin(t), cT = Math.cos(t), kz = o.height / rg * cT;
    const sx = new Float32Array(G * G), sy = new Float32Array(G * G), by = new Float32Array(G * G), depth = new Float32Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const i = y * G + x, X = x / (G - 1) - 0.5, Y = 0.5 - y / (G - 1), v = Z[i];
      const d = X * sd + Y * cd;
      sx[i] = X * cd - Y * sd; by[i] = d * sT; sy[i] = by[i] + (isNaN(v) ? 0 : (v - st.min) * kz); depth[i] = d;
    }
    const cells = [];
    for (let y = 0; y < G - 1; y++) for (let x = 0; x < G - 1; x++) cells.push(y * G + x);
    const cdp = i => depth[i] + depth[i + 1] + depth[i + G] + depth[i + G + 1];
    cells.sort((p, q) => cdp(q) - cdp(p));
    // الحافة أمامية إن كان منتصفها أقرب إلى الكاميرا من المركز
    const edges = { n: [0.5 * cd, 0], s: [-0.5 * cd, 0], w: [-0.5 * sd, 0], e: [0.5 * sd, 0] }, front = Object.keys(edges).filter(k => edges[k][0] < -1e-6);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < G * G; i++) { x0 = Math.min(x0, sx[i]); x1 = Math.max(x1, sx[i]); y0 = Math.min(y0, by[i], sy[i]); y1 = Math.max(y1, sy[i]); }
    return { sx, sy, by, cells, front, min: st.min, max: st.max, kz, box: { x0, x1, y0, y1 } };
  }
  /** نقاط حافة الشبكة بالترتيب (لرسم الجوانب): n شمالية، s جنوبية، w غربية، e شرقية */
  function edgeNodes(G, side) {
    const out = [];
    for (let k = 0; k < G; k++) out.push(side === 'n' ? k : side === 's' ? (G - 1) * G + k : side === 'w' ? k * G : k * G + G - 1);
    return out;
  }
  /** إعادة أخذ عينات شبكة G×G إلى G2×G2 بالاستيفاء الثنائي (للعرض ثلاثي الأبعاد) */
  function resampleGrid(Z, G, G2) {
    const out = new Float32Array(G2 * G2), f = (G - 1) / (G2 - 1);
    for (let y = 0; y < G2; y++) for (let x = 0; x < G2; x++) out[y * G2 + x] = bilinearAt(Z, G, G, x * f, y * f);
    return out;
  }
  /** يصل قطع خطوط الكنتور المتجاورة في خطوط متصلة لكل مستوى (لوضع الأرقام على الخطوط كما في Surfer) */
  function chainIsolines(segs) {
    const byLv = new Map(), out = [];
    for (const s of segs) { if (!byLv.has(s.lv)) byLv.set(s.lv, []); byLv.get(s.lv).push(s); }
    const key = (x, y) => x.toFixed(5) + ',' + y.toFixed(5);
    for (const [lv, list] of byLv) {
      const ends = new Map(), used = new Uint8Array(list.length);
      list.forEach((s, i) => { for (const k of [key(s.x1, s.y1), key(s.x2, s.y2)]) { if (!ends.has(k)) ends.set(k, []); ends.get(k).push(i); } });
      const grow = (pts, atEnd) => {
        for (;;) {
          const p = atEnd ? pts[pts.length - 1] : pts[0], cand = ends.get(key(p[0], p[1])) || [];
          const j = cand.find(c => !used[c]);
          if (j === undefined) return;
          used[j] = 1;
          const s = list[j], q = key(s.x1, s.y1) === key(p[0], p[1]) ? [s.x2, s.y2] : [s.x1, s.y1];
          if (atEnd) pts.push(q); else pts.unshift(q);
        }
      };
      for (let i = 0; i < list.length; i++) {
        if (used[i]) continue;
        used[i] = 1;
        const pts = [[list[i].x1, list[i].y1], [list[i].x2, list[i].y2]];
        grow(pts, true); grow(pts, false);
        const a = pts[0], b = pts[pts.length - 1];
        out.push({ lv, pts, closed: pts.length > 3 && Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6 });
      }
    }
    return out;
  }
  /** مربع UTM حول المركز بضلع side، وزواياه مقرّبة إلى مضاعفات تباعد الشبكة h */
  function utmSquare(center, side, h) {
    side = +(Math.max(1, Math.round(side / h)) * h).toFixed(9);
    const u = toUTM(center.lat, center.lng), snap = v => Math.round(v / h) * h;
    const E0 = snap(u.E - side / 2), N0 = snap(u.N - side / 2), E1 = E0 + side, N1 = N0 + side;
    const ll = (E, N) => utmInverse(E, N, u.zone, u.south);
    return { zone: u.zone, band: u.band, south: u.south, epsg: (u.south ? 32700 : 32600) + u.zone, E0, E1, N0, N1, side, h, G: Math.round(side / h) + 1,
      nw: ll(E0, N1), ne: ll(E1, N1), sw: ll(E0, N0), se: ll(E1, N0), center: ll((E0 + E1) / 2, (N0 + N1) / 2) };
  }
  /** تحويل خطي من المربع الوحدي للشبكة (u شرقاً، v جنوباً) إلى إحداثيات أخرى بمعرفة ثلاث زوايا: الشمالية الغربية والشمالية الشرقية والجنوبية الغربية.
   *  m بصيغة setTransform في Canvas، وinv عكسه */
  function gridAffine(q0, q1, q2) {
    const a = q1.x - q0.x, b = q1.y - q0.y, c = q2.x - q0.x, d = q2.y - q0.y, e = q0.x, f = q0.y, det = a * d - b * c;
    return { m: [a, b, c, d, e, f], inv: [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det],
      at: (u, v) => ({ x: a * u + c * v + e, y: b * u + d * v + f }) };
  }
  /** نص WKT لإسقاط UTM على WGS 84 (ملف .prj يرافق الشبكة) */
  function utmWKT(zone, south) {
    return 'PROJCS["WGS_1984_UTM_Zone_' + zone + (south ? 'S' : 'N') + '",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
      'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",' + (south ? '10000000.0' : '0.0') + '],PARAMETER["Central_Meridian",' + ((zone - 1) * 6 - 177).toFixed(1) +
      '],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
  }
  /** تباعد شبكة «مقروء» يعطي بين 101 و201 عقدة على الضلع */
  function surferSpacing(side) {
    const raw = side / 200, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  const RAMP_SURFER = ramp([[0, 40, 30, 130], [0.12, 30, 80, 220], [0.25, 20, 150, 240], [0.38, 20, 200, 200], [0.5, 60, 200, 90], [0.62, 170, 220, 40], [0.74, 250, 210, 40], [0.86, 245, 120, 30], [1, 190, 20, 30]]);
  const RAMP_RESID = ramp([[0, 33, 72, 160], [0.25, 103, 169, 207], [0.5, 247, 247, 247], [0.75, 239, 138, 98], [1, 178, 24, 43]]);
  /* تدرجات Surfer الاختيارية. rainbow (CET-R4) وfire (CET-L3): Peter Kovesi، CET Perceptually Uniform Colour Maps،
     عبر حزمة colorcet، رخصة CC BY 4.0. batlow وvik: Copyright (c) 2020 Fabio Crameri، Scientific colour maps، رخصة MIT.
     النصوص الكاملة في LICENSES-colormaps.txt. كل تدرج عقد متساوية البعد، ست خانات لكل لون، أُخذت من جداول 256 لوناً بخطأ استيفاء ≤ 4 من 255 */
  const hexRamp = h => { const n = h.length / 6; return ramp(Array.from({ length: n }, (_, i) => [i / (n - 1)].concat([0, 2, 4].map(j => parseInt(h.slice(i * 6 + j, i * 6 + j + 2), 16))))); };
  // نطاقات حادة (تصميم التطبيق): لون واحد لكل نطاق، فيظهر أي تغيّر صغير حلقاتٍ متتالية كما في صور قنوات «المسح الفضائي»
  const SF_BANDS = [[0.3, 168, 214, 150], [0.42, 30, 130, 60], [0.52, 255, 255, 255], [0.62, 30, 60, 230], [0.72, 12, 12, 12], [0.82, 220, 20, 30], [0.92, 250, 220, 30], [1, 120, 240, 255]];
  const SF_PALS = {
    rainbow: hexRamp('04006c04007804008405009105019c0603a70709b10911b90b18c10d1fc90e25d1102bd81131e01237e8143dee1845f01d50eb205cde1c68ce1173bc057daa108596218d802b9468309b5031a13837a72243ad1152b10861b5066fba057dbe058ac20493c504a0c904accd03b8d103c4d502d0d902dcdc02e7df02f0de03f7da05fad408fbcc0bfbc40efbbc10fcb412fcac13fca315fc9a15fc9116fc8815fd7e13fe7312fe6810fe5b0ffe4e0efd3f0dfa320df5270dee1f0de6170dde100dd7050d'),
    fire: hexRamp('0000001600002200002b00003200003900003f00004501004b01005101005701005d01006301006a01007002007702007e02008403008b03009203009904009f0400a60500ad0500b40600bc0700c30800ca0900d10a00d80b00e00d00e71000ed1500f21b00f62600f93200fb3e00fd4900fe5400fe5d00ff6700ff6f00ff7800ff8000ff8800ff8f00ff9700ff9e01ffa501ffac01ffb202ffb903ffc004ffc605ffcc06ffd307ffd909ffdf0bffe50effec13fff21ffff73cfffc72fffebbffffff'),
    batlow: hexRamp('0119590a2a5c0e375e114360144d621957622260612d675d3c6d564d734d5d78446f7d3a82823195872cab8c2dbe9035d29343e49756f19d6bfaa485fdac9cfdb4b4fdbccbfcc3e1faccfa'),
    vik: hexRamp('020a270815310e1d3a142442192c4a1e3352223a592742612c496831516f3658773a5f7e3f6685436d8c4874934c7a995181a05788a65f8fac6996b1739db67da4bc88acc193b4c79fbccdaac4d3b6ccd9c3d5e0cfdde6dbe6ece7eef2f2f4f6f7f5f4f6f1eef2e8e3eddfd8e8d6cde2cdc2ddc3b6d8baabd3b1a1cea996c9a08bc49781bf8f77bb876db67f64b0785ca97156a26b529b654d935e498c58448451407c4b3b7444366c3d3163362c5b2f2752272249201c4018173711132f0b0d270408'),
    bands: ramp(SF_BANDS.flatMap((b, i) => [[i ? SF_BANDS[i - 1][0] : 0].concat(b.slice(1)), b]))
  };
  /** ملف ألوان Surfer ‎.clr: السطر الأول «ColorMap 1 1» أو «ColorMap 2 1»، ثم عقدة في كل سطر: الموضع (0 إلى 100% من مدى القيم) وR G B،
   *  ويضيف الإصدار 2 شفافية العقدة A (0 إلى 255). يعيد {stops: [[t, r, g, b]], alpha: [[t, 0..1]] أو null}، وt من 0 إلى 1.
   *  shortcut: عقد الشفافية المنفصلة «الموضع الشفافية» (Opacity Mapping في الإصدارات الحديثة) تُقرأ بلا مواصفة موثّقة، ومقياسها يُستنتج من أكبر قيمة؛ يُراجَع عند توفر ملف حقيقي */
  function parseCLR(text) {
    const L = normDigits(String(text || '')).replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!L.length || !/^colou?rmap\b/i.test(L[0])) return { err: 'ليس ملف ألوان Surfer (يبدأ بـ ColorMap)' };
    const rows = L.slice(1).map(l => l.split(/[\s,;]+/).map(Number)).filter(r => r.every(Number.isFinite));
    const col = rows.filter(r => r.length >= 4), op = rows.filter(r => r.length === 2);
    if (col.length < 2) return { err: 'يحتاج الملف عقدتي لون على الأقل' };
    const ps = Math.max(...col.concat(op).map(r => r[0])) > 1.0001 ? 100 : 1, by = (a, b) => a[0] - b[0];
    const c01 = v => Math.min(1, Math.max(0, v)), c255 = v => Math.min(255, Math.max(0, v));
    // عقدة عند 0 وعند 1 حتى لا يُستقرأ خارج المدى
    const ends = s => { s.sort(by); if (s[0][0] > 0) s.unshift([0].concat(s[0].slice(1))); if (s[s.length - 1][0] < 1) s.push([1].concat(s[s.length - 1].slice(1))); return s; };
    const stops = ends(col.map(r => [c01(r[0] / ps), c255(r[1]), c255(r[2]), c255(r[3])]));
    let alpha = null;
    if (op.length) { const m = Math.max(...op.map(r => r[1])), s = m <= 1 ? 1 : m <= 100 ? 100 : 255; alpha = op.map(r => [c01(r[0] / ps), c01(r[1] / s)]); }
    else if (col.some(r => r.length >= 5)) { const s = Math.max(...col.map(r => r.length >= 5 ? r[4] : 0)) <= 1 ? 1 : 255; alpha = col.map(r => [c01(r[0] / ps), r.length >= 5 ? c01(r[4] / s) : 1]); }
    if (alpha && alpha.every(a => a[1] > 0.999)) alpha = null;
    return { stops, alpha: alpha && ends(alpha) };
  }

  /* ---------- v2.2 تحليل Surfer: متغيرات المعادلات والطبقات الست ---------- */
  /** TPI مؤشر الموضع الطبوغرافي: قيمة العقدة ناقص متوسط جوارها المربع بنصف قطر r عقدة (بلا العقدة نفسها) */
  function tpiGrid(Z, G, r) {
    const W = G + 1, S = new Float64Array(W * W), C = new Float64Array(W * W), out = new Float32Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const v = Z[y * G + x], ok = !isNaN(v), i = (y + 1) * W + x + 1;
      S[i] = (ok ? v : 0) + S[i - 1] + S[i - W] - S[i - W - 1];
      C[i] = (ok ? 1 : 0) + C[i - 1] + C[i - W] - C[i - W - 1];
    }
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const v = Z[y * G + x];
      if (isNaN(v)) { out[y * G + x] = NaN; continue; }
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(G, x + r + 1), y1 = Math.min(G, y + r + 1);
      const s = S[y1 * W + x1] - S[y0 * W + x1] - S[y1 * W + x0] + S[y0 * W + x0] - v;
      const n = C[y1 * W + x1] - C[y0 * W + x1] - C[y1 * W + x0] + C[y0 * W + x0] - 1;
      out[y * G + x] = n > 0 ? v - s / n : 0;
    }
    return out;
  }
  /** شدة الحافة بمرشح سوبل: فرق القيمة لكل عقدة */
  function sobelGrid(Z, G) {
    const out = new Float32Array(G * G), at = (x, y) => Z[clamp(y, 0, G - 1) * G + clamp(x, 0, G - 1)];
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1), d = at(x - 1, y), f = at(x + 1, y), g = at(x - 1, y + 1), h = at(x, y + 1), i = at(x + 1, y + 1);
      out[y * G + x] = Math.hypot((c + 2 * f + i) - (a + 2 * d + g), (g + 2 * h + i) - (a + 2 * b + c)) / 8;
    }
    return out;
  }
  /** الشرائح ps (بين 0 و1) من القيم الصالحة */
  function quantileOf(Z, ps) {
    const s = validSorted(Z);
    return ps.map(p => s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))] : NaN);
  }
  /** استيفاء ثنائي يتجاهل الزوايا الفارغة (NaN) ويوزّن الصالحة فقط */
  function bilinearNaN(a, W, H, x, y) {
    x = clamp(x, 0, W - 1); y = clamp(y, 0, H - 1);
    const x0 = Math.min(W - 2, Math.floor(x)), y0 = Math.min(H - 2, Math.floor(y)), fx = x - x0, fy = y - y0, p = y0 * W + x0;
    const v = [a[p], a[p + 1], a[p + W], a[p + W + 1]], w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
    let s = 0, sw = 0;
    for (let k = 0; k < 4; k++) if (!isNaN(v[k])) { s += v[k] * w[k]; sw += w[k]; }
    return sw > 1e-9 ? s / sw : NaN;
  }
  /** ملء الفجوات (غيوم أو بلا بيانات) من الحواف إلى الداخل بمتوسط الجيران الصالحين */
  function fillGaps(Z, G) {
    let cur = Float32Array.from(Z), filled = 0;
    for (let it = 0; it < 4 * G; it++) {
      const nx = Float32Array.from(cur);
      let any = false;
      for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
        const i = y * G + x;
        if (!isNaN(cur[i])) continue;
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= G || yy >= G) continue;
          const v = cur[yy * G + xx];
          if (!isNaN(v)) { s += v; n++; }
        }
        if (n) { nx[i] = s / n; filled++; any = true; }
      }
      cur = nx;
      if (!any) break;
    }
    return { Z: cur, filled };
  }
  /** مؤشرات Sentinel-2 من الانعكاسية السطحية L2A حيث ρ = DN × scale + offset */
  const S2_SURFER = {
    ndvi: r => (r.nir - r.red) / (r.nir + r.red),
    ndwi: r => (r.nir - r.swir16) / (r.nir + r.swir16),
    mndwi: r => (r.green - r.swir16) / (r.green + r.swir16),
    bsi: r => ((r.swir16 + r.red) - (r.nir + r.blue)) / ((r.swir16 + r.red) + (r.nir + r.blue)),
    clay: r => r.swir16 / r.swir22,
    iron: r => r.red / r.blue
  };
  const S2_SURFER_KEYS = ['blue', 'green', 'red', 'nir', 'swir16', 'swir22'];
  function s2SurferIndices(b, cal) {
    const n = b.scl.length, out = {}, r = {}, ids = Object.keys(S2_SURFER);
    for (const k of ids) out[k] = new Float32Array(n);
    let nod = 0, cloud = 0;
    for (let i = 0; i < n; i++) {
      let bad = !b.scl[i];
      if (!bad) for (const k of S2_SURFER_KEYS) {
        const dn = b[k] ? b[k][i] : 0, c = cal[k] || { scale: 1e-4, offset: 0 };
        if (!dn) { bad = true; break; }
        r[k] = Math.max(dn * c.scale + c.offset, 1e-4);
      }
      const cl = !bad && SCL_BAD.has(b.scl[i]);
      if (bad) nod++; else if (cl) cloud++;
      for (const k of ids) { const v = bad || cl ? NaN : S2_SURFER[k](r); out[k][i] = Number.isFinite(v) ? v : NaN; }
    }
    const valid = n - nod;
    return Object.assign(out, { cloudShare: valid ? cloud / valid : 1, validShare: valid / n });
  }
  /** مؤشر الأحمر من صورة RGB: (R − G) ÷ (R + G)؛ النبات سالب، والتربة الحمراء والصخور والأسطح الطينية موجبة */
  function rednessRGBA(d, n) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const r = d[4 * i], g = d[4 * i + 1]; out[i] = (r - g) / (r + g + 1); }
    return out;
  }
  /** قناع مناطق الشذوذ المقبولة (بنفس شروط anomalyZones): 1 أعلى من المحيط، −1 أخفض، 0 غير ذلك */
  function anomalyMask(R, G, thr, minCells) {
    const M = new Int8Array(G * G);
    if (!(thr > 0)) return M;
    for (const sign of [1, -1]) {
      const { lab, comps } = components(p => !isNaN(R[p]) && sign * R[p] > thr, G);
      for (let p = 0; p < G * G; p++) if (lab[p] && comps[lab[p] - 1].n >= (minCells || 4)) M[p] = sign;
    }
    return M;
  }
  /** مؤشر الأولوية المركب: P = Σ wₖ·Ĩₖ ÷ Σ wₖ، وكل Ĩ طبقة مطبّعة إلى [0، 1]؛ الطبقة الفارغة في خلية تُستبعد منها */
  function compositeIndex(parts, n) {
    const P = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, sw = 0;
      for (const p of parts) {
        if (!(p.w > 0)) continue;
        const v = p.I[i];
        if (isNaN(v)) continue;
        s += p.w * v; sw += p.w;
      }
      P[i] = sw > 0 ? s / sw : NaN;
    }
    return P;
  }
  /** تطبيع القيمة المطلقة: min(|a|, max) ÷ max */
  function normAbs(A, max) { return Float32Array.from(A, v => isNaN(v) ? NaN : Math.min(Math.abs(v), max) / max); }
  /** درجة معيارية على كامل المنطقة: (a − μ) ÷ σ */
  function zGlobal(A) {
    const st = gridStats(A), sd = st.sd > 0 ? st.sd : 1;
    return Float32Array.from(A, v => isNaN(v) ? NaN : (v - st.mean) / sd);
  }
  /** التباين الطيفي للمؤشر المركب: min(|NDVI − μ_NDVI| + |NDWI − μ_NDWI|، 1)، وμ متوسط المربع.
   *  البعد عن قيمتين ثابتتين (0.25 و0) يقلب الشذوذ: بقعة جرداء في حقل أخضر كانت تأخذ قيمة أدنى من الحقل حولها */
  function specContrast(ndvi, ndwi) {
    const a = gridStats(ndvi).mean, b = gridStats(ndwi).mean;
    return Float32Array.from(ndvi, (v, i) => isNaN(v) || isNaN(ndwi[i]) ? NaN : Math.min(Math.abs(v - a) + Math.abs(ndwi[i] - b), 1));
  }
  /** التوافق بين المصادر: M = (Π Ĩₖ^wₖ)^(1 ÷ Σ wₖ)، متوسط هندسي موزون لا يرتفع إلا إن ارتفعت الطبقات كلها معاً.
   *  Ĩ أدناها 0.001 حتى لا يُؤخذ لوغاريتم الصفر، والطبقة الفارغة في خلية تُستبعد منها كما في compositeIndex */
  function agreement(parts, n) {
    const M = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, sw = 0;
      for (const p of parts) {
        const v = p.I[i];
        if (!(p.w > 0) || isNaN(v)) continue;
        s += p.w * Math.log(Math.max(v, 1e-3)); sw += p.w;
      }
      M[i] = sw > 0 ? Math.exp(s / sw) : NaN;
    }
    return M;
  }
  /** قناع الثقة بالانحدار: W = exp(−θ² ÷ 2σ²)، θ بالدرجات */
  function confMask(slope, sigma) { return Float32Array.from(slope, t => isNaN(t) ? NaN : Math.exp(-t * t / (2 * sigma * sigma))); }
  /** درجة الشذوذ المعيارية المحلية: Z = (V − μ_local) ÷ σ_local. يُطرح المستوي العام أولاً، ثم μ_local متوسط نافذة مربعة
   *  نصف قطرها r عقدة، وσ_local الانحراف النموذجي للفروق المحلية (1.4826 × الوسيط المطلق للانحراف، وبحد أدنى minSd).
   *  القسمة على انحراف نافذة العقدة نفسها كانت ستجعل المعلَم الكبير يضخّم انحراف نافذته فيخفي نفسه، وتضخّم ضجيج السطح المتجانس */
  function localZ(Z, G, r, minSd) {
    const W = G + 1, S1 = new Float64Array(W * W), C = new Float64Array(W * W), n = G * G, P = planeFit(Z, G);
    const plane = (x, y) => P.a + P.b * x + P.c * y, mu = new Float32Array(n), d = new Float32Array(n), z = new Float32Array(n);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const v = Z[y * G + x] - plane(x, y), ok = !isNaN(v), i = (y + 1) * W + x + 1;
      S1[i] = (ok ? v : 0) + S1[i - 1] + S1[i - W] - S1[i - W - 1];
      C[i] = (ok ? 1 : 0) + C[i - 1] + C[i - W] - C[i - W - 1];
    }
    const box = (A, x0, y0, x1, y1) => A[y1 * W + x1] - A[y0 * W + x1] - A[y1 * W + x0] + A[y0 * W + x0];
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const i = y * G + x;
      if (isNaN(Z[i])) { mu[i] = d[i] = NaN; continue; }
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(G, x + r + 1), y1 = Math.min(G, y + r + 1);
      const m = box(S1, x0, y0, x1, y1) / box(C, x0, y0, x1, y1);
      mu[i] = m + plane(x, y); d[i] = Z[i] - mu[i];
    }
    const med = quantileOf(d, [0.5])[0], dev = Float32Array.from(d, v => isNaN(v) ? NaN : Math.abs(v - med));
    const floor = Math.max(minSd || 0, 1.4826 * (quantileOf(dev, [0.5])[0] || 0), 1e-12);
    for (let i = 0; i < n; i++) z[i] = isNaN(d[i]) ? NaN : d[i] / floor;
    return { z, mu, floor };
  }
  /** IDW الوزن العكسي للمسافة: Z = Σ wᵢ·zᵢ ÷ Σ wᵢ و wᵢ = 1 ÷ dᵢ^p لأقرب k نقطة. النقاط {x, y, v} بوحدة العقد */
  function idwGrid(pts, G, p, k) {
    p = p || 2;
    const out = new Float32Array(G * G);
    if (!pts.length) return out.fill(NaN);
    k = Math.max(1, Math.min(k || 12, pts.length));
    const B = Math.max(1, Math.min(64, Math.round(Math.sqrt(pts.length / 2)))), cs = (G - 1) / B || 1, bi = v => clamp(Math.floor(v / cs), 0, B - 1);
    const cells = Array.from({ length: B * B }, () => []);
    pts.forEach((q, i) => cells[bi(q.y) * B + bi(q.x)].push(i));
    const dist = new Float64Array(k), idx = new Int32Array(k);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      let m = 0, exact = -1;
      const cx = bi(x), cy = bi(y);
      for (let ring = 0; ring <= B && exact < 0; ring++) {
        if (m === k && (ring - 1) * cs > Math.sqrt(dist[k - 1])) break;
        for (let by = cy - ring; by <= cy + ring; by++) for (let bx = cx - ring; bx <= cx + ring; bx++) {
          if (bx < 0 || by < 0 || bx >= B || by >= B || Math.max(Math.abs(bx - cx), Math.abs(by - cy)) !== ring) continue;
          for (const i of cells[by * B + bx]) {
            const d2 = (pts[i].x - x) ** 2 + (pts[i].y - y) ** 2;
            if (d2 < 1e-12) { exact = i; break; }
            if (m === k && d2 >= dist[k - 1]) continue;
            let j = m < k ? m++ : k - 1;
            while (j > 0 && dist[j - 1] > d2) { dist[j] = dist[j - 1]; idx[j] = idx[j - 1]; j--; }
            dist[j] = d2; idx[j] = i;
          }
          if (exact >= 0) break;
        }
      }
      if (exact >= 0) { out[y * G + x] = pts[exact].v; continue; }
      let s = 0, sw = 0;
      for (let j = 0; j < m; j++) { const w = 1 / Math.pow(dist[j], p / 2); s += w * pts[idx[j]].v; sw += w; }
      out[y * G + x] = s / sw;
    }
    return out;
  }
  /** ملف قراءات ميدانية: «خط العرض، خط الطول، القيمة» أو «Easting، Northing، القيمة»، بترويسة أو بدونها */
  function parseXYZ(text) {
    const lines = normDigits(String(text || '')).replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l && l[0] !== '#');
    if (!lines.length) return { pts: [], err: 'الملف فارغ' };
    const l0 = lines[0], sep = l0.includes('\t') ? '\t' : l0.includes(';') ? ';' : l0.includes(',') ? ',' : /\s+/;
    const split = l => l.split(sep).map(c => { c = c.trim().replace(/^"|"$/g, ''); return sep === ',' ? c : c.replace(',', '.'); });
    const isNum = c => c !== '' && Number.isFinite(+c), head = split(l0), hasHead = head.some(c => c && !isNum(c));
    let a = 0, b = 1, v = 2, kind = null, xy = false, elev = null, named = false;
    if (hasHead) {
      const H = head.map(h => h.toLowerCase()), find = res => H.findIndex(h => res.some(r => r.test(h)));
      const lat = find([/^lat/, /عرض/]), lon = find([/^lon/, /^lng/, /^long/, /طول/]);
      const e = find([/^east/, /^e$/, /^x$/]), nn = find([/^north/, /^n$/, /^y$/]);
      const vv = find([/^val/, /^z$/, /^v$/, /read/, /قيمة/, /قراءة/, /^mag/, /^nt$/]);
      // عمود الارتفاع لا يُقرأ إلا إن لم يوجد عمود قراءة، ويُعلَّم لأن مصدره غالباً نموذج ارتفاع فضائي (GPS Visualizer وأمثاله)
      const ve = vv < 0 ? find([/^alt/, /^elev/, /^ele$/, /^height/, /ارتفاع/]) : -1;
      if (lat >= 0 && lon >= 0) { kind = 'll'; a = lat; b = lon; }
      else if (e >= 0 && nn >= 0) { kind = 'utm'; a = e; b = nn; xy = /^[xy]$/.test(H[e]); }
      v = vv >= 0 ? vv : ve >= 0 ? ve : [0, 1, 2, 3, 4].find(i => i !== a && i !== b && i < head.length);
      if (v == null) return { pts: [], err: 'لم أجد عمود القيمة' };
      if (ve >= 0) elev = H[0] === 'type' ? 'gpsv' : 'elev';
      named = vv >= 0 || ve >= 0;
    }
    const rows = [];
    for (let i = hasHead ? 1 : 0; i < lines.length; i++) {
      const c = split(lines[i]), A = +c[a], Bv = +c[b], V = +c[v];
      if (c[a] !== '' && c[b] !== '' && c[v] !== '' && Number.isFinite(A) && Number.isFinite(Bv) && Number.isFinite(V)) rows.push([A, Bv, V]);
    }
    const skipped = lines.length - (hasHead ? 1 : 0) - rows.length;
    if (!rows.length) return { pts: [], err: 'لا توجد صفوف رقمية', skipped };
    const deg = (i, lim) => rows.every(r => Math.abs(r[i]) <= lim), guessed = !kind;
    if (!kind || xy) {
      if (xy && deg(0, 180) && deg(1, 90)) { kind = 'll'; rows.forEach(r => { const t = r[0]; r[0] = r[1]; r[1] = t; }); }
      else if (!kind && deg(0, 90) && deg(1, 180)) kind = 'll';
      else if (!kind && deg(0, 180) && deg(1, 90)) { kind = 'll'; rows.forEach(r => { const t = r[0]; r[0] = r[1]; r[1] = t; }); }
      else kind = 'utm';
    }
    // بلا عناوين وكلا العمودين أقل من 90: قد يكون الأول خط الطول (ملفات Surfer ‎.dat: X ثم Y)، فيجرّب التطبيق الترتيبين
    const amb = guessed && kind === 'll' && deg(0, 90) && deg(1, 90);
    return { kind, skipped, elev, named, amb, pts: rows.map(r => kind === 'll' ? { lat: r[0], lng: r[1], v: r[2] } : { E: r[0], N: r[1], v: r[2] }) };
  }
  /** انحراف القراءات {x, y, v} عن مستويها الأقرب بالمربعات الصغرى: تباينها بعد إزالة ميلها العام */
  function planeResidualSD(pts) {
    const n = pts.length;
    if (n < 3) return NaN;
    let mx = 0, my = 0, mv = 0;
    for (const p of pts) { mx += p.x; my += p.y; mv += p.v; }
    mx /= n; my /= n; mv /= n;
    let xx = 0, yy = 0, xy = 0, xv = 0, yv = 0;
    for (const p of pts) { const x = p.x - mx, y = p.y - my, v = p.v - mv; xx += x * x; yy += y * y; xy += x * y; xv += x * v; yv += y * v; }
    const D = xx * yy - xy * xy, ok = D > 1e-9 * (xx * yy || 1), b = ok ? (xv * yy - yv * xy) / D : 0, c = ok ? (yv * xx - xv * xy) / D : 0;
    let s = 0;
    for (const p of pts) { const r = p.v - mv - b * (p.x - mx) - c * (p.y - my); s += r * r; }
    return Math.sqrt(s / n);
  }
  // ألوان الطبقات الست: المسح الطيفي، والأحمر، والحواف، وخطوط التساوي الخمسة، والذهبي والزمردي للقيم القصوى
  const RAMP_SCAN = ramp([[0, 0, 0, 0], [0.18, 8, 36, 10], [0.34, 52, 120, 28], [0.5, 164, 217, 50], [0.62, 240, 180, 30], [0.74, 222, 28, 32], [0.86, 255, 70, 60], [0.9, 64, 232, 255], [1, 255, 255, 255]]);
  const RAMP_HOT = ramp([[0, 0, 0, 0], [0.3, 70, 0, 0], [0.55, 170, 20, 0], [0.75, 240, 90, 10], [0.9, 255, 170, 40], [1, 255, 236, 150]]);
  const RAMP_EDGE = ramp([[0, 0, 0, 0], [0.25, 6, 40, 14], [0.5, 30, 120, 50], [0.72, 150, 210, 40], [0.86, 255, 230, 40], [1, 80, 240, 255]]);
  const ISO5 = [[40, 120, 255], [50, 220, 90], [255, 225, 50], [255, 140, 30], [255, 255, 255]];
  const SF_GOLD = [255, 200, 21], SF_EMERALD = [0, 168, 107];

  /* ---------- v2.3 الكريغنغ والتحقق المتقاطع ومؤشر الرطوبة ---------- */
  /** شجرة k-d ثنائية الأبعاد لنقاط {x, y}، للبحث عن أقرب الجيران */
  function kdTree(pts) {
    const n = pts.length, idx = new Int32Array(n), X = new Float64Array(n), Y = new Float64Array(n), ax = new Uint8Array(n);
    for (let i = 0; i < n; i++) { idx[i] = i; X[i] = pts[i].x; Y[i] = pts[i].y; }
    const build = (lo, hi, d) => {
      if (hi - lo < 1) return;
      const a = d & 1, C = a ? Y : X, m = (lo + hi) >> 1;
      idx.set(Array.from(idx.subarray(lo, hi)).sort((p, q) => C[p] - C[q]), lo);
      ax[m] = a;
      build(lo, m, d + 1); build(m + 1, hi, d + 1);
    };
    build(0, n, 0);
    return { n, idx, X, Y, ax };
  }
  /** أقرب k نقطة إلى (x, y) مرتبة تصاعدياً دون النقطة skip: الفهارس في I ومربعات المسافات في D2، ويعيد عدد ما وُجد */
  function kdNearest(T, x, y, k, skip, I, D2) {
    let m = 0;
    const visit = (lo, hi) => {
      if (hi <= lo) return;
      const mid = (lo + hi) >> 1, i = T.idx[mid], dx = x - T.X[i], dy = y - T.Y[i], d2 = dx * dx + dy * dy;
      if (i !== skip && (m < k || d2 < D2[m - 1])) {
        let j = m < k ? m++ : k - 1;
        while (j > 0 && D2[j - 1] > d2) { D2[j] = D2[j - 1]; I[j] = I[j - 1]; j--; }
        D2[j] = d2; I[j] = i;
      }
      const diff = T.ax[mid] ? dy : dx;
      if (diff < 0) { visit(lo, mid); if (m < k || diff * diff < D2[m - 1]) visit(mid + 1, hi); }
      else { visit(mid + 1, hi); if (m < k || diff * diff < D2[m - 1]) visit(lo, mid); }
    };
    visit(0, T.n);
    return m;
  }
  /** يدمج القراءات المتطابقة الموقع في نقطة واحدة بمتوسط قيمها: الكريغنغ لا يقبل نقطتين في مكان واحد */
  function mergeCoincident(pts, tol) {
    tol = tol || 1e-6;
    const seen = new Map(), out = [];
    for (const p of pts) {
      const key = Math.round(p.x / tol) + ',' + Math.round(p.y / tol), o = seen.get(key);
      if (o) { o.sum += p.v; o.cnt++; } else { const q = { p, sum: p.v, cnt: 1 }; seen.set(key, q); out.push(q); }
    }
    return out.map(q => q.cnt > 1 ? Object.assign({}, q.p, { v: q.sum / q.cnt, merged: q.cnt }) : q.p);
  }
  /** المتغير التجريبي: γ(h) = Σ (zᵢ − zⱼ)² ÷ 2N(h) في فئات مسافة متساوية حتى maxLag (نصف قطر امتداد النقاط افتراضياً) */
  function variogram(pts, nBins, maxLag) {
    let P = pts;
    if (P.length > 2500) { const st = P.length / 2500; P = Array.from({ length: 2500 }, (_, i) => pts[Math.floor(i * st)]); }
    const n = P.length;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, s = 0;
    for (const p of P) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); s += p.v; }
    const mean = s / n;
    let q = 0;
    for (const p of P) q += (p.v - mean) ** 2;
    const variance = n > 1 ? q / (n - 1) : 0;
    maxLag = maxLag || Math.hypot(x1 - x0, y1 - y0) / 2;
    nBins = nBins || 15;
    const w = maxLag / nBins, S = new Float64Array(nBins), C = new Float64Array(nBins), H = new Float64Array(nBins);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y);
      if (!(d < maxLag) || d <= 0) continue;
      const b = Math.min(nBins - 1, Math.floor(d / w)), e = P[i].v - P[j].v;
      S[b] += 0.5 * e * e; C[b]++; H[b] += d;
    }
    const bins = [];
    for (let b = 0; b < nBins; b++) if (C[b]) bins.push({ h: H[b] / C[b], g: S[b] / C[b], n: C[b] });
    return { bins, maxLag, variance, mean, n };
  }
  // أشكال نماذج المتغير على المسافة النسبية t = h ÷ a (الأسي بمداه العملي: 95% من العتبة عند a)
  const VGM = { sph: t => t >= 1 ? 1 : 1.5 * t - 0.5 * t * t * t, exp: t => 1 - Math.exp(-3 * t), lin: t => t };
  const VGM_NAME = { sph: 'كروي', exp: 'أسي', lin: 'خطي', pow: 'القوة' };
  /** قيمة النموذج عند المسافة h: c0 + c·f(h ÷ a)، والخطي c0 + c·h، والقوة c0 + c·h^p (0 < p < 2)، وصفر عند h = 0 */
  const vgmAt = (m, h) => h <= 1e-12 ? 0 : m.c0 + m.c * (m.model === 'lin' ? h : m.model === 'pow' ? Math.pow(h, m.p) : VGM[m.model](h / m.a));
  /** مطابقة نموذج كروي أو أسي أو خطي أو قوة بالمربعات الصغرى الموزونة (الوزن N(h) ÷ h² كما في gstat)، مع c0 ≥ 0 وc ≥ 0.
   *  المدى a يُبحث على 60 قيمة بين 0.05 و2.5 من maxLag، وأس القوة p على 0.1 إلى 1.8 بخطوة 0.05
   *  (نموذج القوة بلا عتبة، يناسب القراءات ذات الاتجاه العام حيث يتسارع التباين مع المسافة؛ الخطي حالته p = 1 ويُقدَّم عند التساوي)،
   *  وأثر الكتلة c0 والمعامل c يُحلّان مباشرة لكل مدى أو أس */
  function fitVariogram(V, models) {
    const B = V.bins, flat = () => ({ model: 'lin', c0: 0, c: (V.variance || 1) / (V.maxLag || 1), a: V.maxLag, sse: NaN, auto: false });
    if (B.length < 3) return flat();
    const W = B.map(b => b.n / Math.max(b.h * b.h, 1e-12));
    const lsq = f => {
      let sw = 0, sf = 0, sff = 0, sg = 0, sfg = 0;
      for (let k = 0; k < B.length; k++) { const w = W[k], x = f[k], g = B[k].g; sw += w; sf += w * x; sff += w * x * x; sg += w * g; sfg += w * x * g; }
      const det = sw * sff - sf * sf;
      let c0 = det > 1e-300 ? (sg * sff - sf * sfg) / det : -1, c = det > 1e-300 ? (sw * sfg - sf * sg) / det : 0;
      if (c0 < 0) { c0 = 0; c = sff > 0 ? sfg / sff : 0; }
      if (c < 0) { c = 0; c0 = sg / sw; }
      let sse = 0;
      for (let k = 0; k < B.length; k++) { const e = B[k].g - c0 - c * f[k]; sse += W[k] * e * e; }
      return { c0, c, sse };
    };
    let best = null;
    for (const model of models || ['sph', 'exp', 'lin', 'pow']) {
      if (model === 'lin') { const r = lsq(B.map(b => b.h)); if (!best || r.sse < best.sse) best = Object.assign({ model, a: V.maxLag }, r); continue; }
      if (model === 'pow') {
        for (let k = 2; k <= 36; k++) { const p = k / 20, r = lsq(B.map(b => Math.pow(b.h, p))); if (!best || r.sse < best.sse) best = Object.assign({ model, p, a: V.maxLag }, r); }
        continue;
      }
      for (let j = 0; j < 60; j++) {
        const a = V.maxLag * Math.pow(10, -1.3 + 1.7 * j / 59), r = lsq(B.map(b => VGM[model](b.h / a)));
        if (!best || r.sse < best.sse) best = Object.assign({ model, a }, r);
      }
    }
    if (!(best.c > 0) && !(best.c0 > 0)) return flat();
    best.auto = true;
    return best;
  }
  /** كريغنغ عادي عند (x, y) من m جاراً (I وD2 من kdNearest): نظام (m+1)×(m+1) بصيغة المتغير γ يُحل بالحذف مع اختيار المحور.
   *  يعيد [التقدير، الانحراف المعياري σ] حيث σ² = Σ λᵢ·γᵢ₀ + μ، أو null إن كان النظام منفرداً */
  function krigeSolve(P, I, D2, m, vgm, Mx, rhs, b) {
    const n1 = m + 1;
    let scale = 0;
    for (let i = 0; i < m; i++) {
      const pi = P[I[i]];
      Mx[i * n1 + i] = 0;
      for (let j = i + 1; j < m; j++) {
        const pj = P[I[j]], g = vgmAt(vgm, Math.hypot(pi.x - pj.x, pi.y - pj.y));
        Mx[i * n1 + j] = g; Mx[j * n1 + i] = g;
        if (g > scale) scale = g;
      }
      Mx[i * n1 + m] = 1; Mx[m * n1 + i] = 1;
      rhs[i] = b[i] = vgmAt(vgm, Math.sqrt(D2[i]));
    }
    Mx[m * n1 + m] = 0; rhs[m] = b[m] = 1;
    scale = Math.max(scale, 1);
    for (let c = 0; c < n1; c++) {
      let p = c, pv = Math.abs(Mx[c * n1 + c]);
      for (let r = c + 1; r < n1; r++) { const v = Math.abs(Mx[r * n1 + c]); if (v > pv) { pv = v; p = r; } }
      if (pv <= 1e-12 * scale) return null;
      if (p !== c) {
        for (let k = c; k < n1; k++) { const t = Mx[c * n1 + k]; Mx[c * n1 + k] = Mx[p * n1 + k]; Mx[p * n1 + k] = t; }
        const t = b[c]; b[c] = b[p]; b[p] = t;
      }
      const d = Mx[c * n1 + c];
      for (let r = c + 1; r < n1; r++) {
        const f = Mx[r * n1 + c] / d;
        if (!f) continue;
        for (let k = c; k < n1; k++) Mx[r * n1 + k] -= f * Mx[c * n1 + k];
        b[r] -= f * b[c];
      }
    }
    for (let r = n1 - 1; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < n1; k++) s -= Mx[r * n1 + k] * b[k]; b[r] = s / Mx[r * n1 + r]; }
    let z = 0, s2 = b[m];
    for (let i = 0; i < m; i++) { z += b[i] * P[I[i]].v; s2 += b[i] * rhs[i]; }
    return [z, Math.sqrt(Math.max(0, s2))];
  }
  const krigeWork = k => ({ I: new Int32Array(k), D2: new Float64Array(k), Mx: new Float64Array((k + 1) * (k + 1)), rhs: new Float64Array(k + 1), b: new Float64Array(k + 1) });
  /** شبكة كريغنغ عادي G×G (العقدة i,j عند x = i، y = j) من أقرب k قراءة، مع شبكة الانحراف المعياري للتقدير S.
   *  عند عقدة تطابق قراءةً تُعاد القراءة نفسها (S = 0)، وإن انفرد النظام يُستخدم IDW لتلك العقدة */
  function krigeGrid(pts, G, vgm, k) {
    const P = mergeCoincident(pts), n = P.length, Z = new Float32Array(G * G), S = new Float32Array(G * G);
    if (!n) return { Z: Z.fill(NaN), S: S.fill(NaN), n: 0, fallback: 0 };
    k = Math.max(1, Math.min(k || 16, n));
    const T = kdTree(P), W = krigeWork(k);
    let fb = 0;
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const o = y * G + x, m = kdNearest(T, x, y, k, -1, W.I, W.D2);
      if (W.D2[0] < 1e-18) { Z[o] = P[W.I[0]].v; S[o] = 0; continue; }
      const r = m > 1 ? krigeSolve(P, W.I, W.D2, m, vgm, W.Mx, W.rhs, W.b) : null;
      if (r) { Z[o] = r[0]; S[o] = r[1]; continue; }
      let s = 0, sw = 0;
      for (let j = 0; j < m; j++) { const w = 1 / W.D2[j]; s += w * P[W.I[j]].v; sw += w; }
      Z[o] = s / sw; S[o] = NaN; fb++;
    }
    return { Z, S, n, fallback: fb };
  }
  /** كريغنغ عادي عند نقاط محددة [[x, y], …]: يعيد [[التقدير، σ], …] بالطريقة نفسها التي ترسم الشبكة */
  function krigePoints(pts, vgm, targets, k) {
    const P = mergeCoincident(pts), n = P.length;
    k = Math.max(1, Math.min(k || 16, n));
    const T = kdTree(P), W = krigeWork(k);
    return targets.map(([x, y]) => {
      const m = kdNearest(T, x, y, k, -1, W.I, W.D2);
      if (!m) return [NaN, NaN];
      if (W.D2[0] < 1e-18) return [P[W.I[0]].v, 0];
      return (m > 1 && krigeSolve(P, W.I, W.D2, m, vgm, W.Mx, W.rhs, W.b)) || [P[W.I[0]].v, NaN];
    });
  }
  /** تحقق متقاطع بترك قراءة واحدة (LOOCV): تُقدَّر كل قراءة من البقية بالطريقة نفسها التي ترسم الشبكة
   *  ('idw': أقرب 12 والأس 2 كما في idwGrid، أو 'krig' مع vgm)؛ يعيد الأخطاء (التقدير − القراءة) ومقاييسها */
  function crossValidate(pts, method, o) {
    o = o || {};
    const P = mergeCoincident(pts), n = P.length;
    if (n < 4) return null;
    const k = Math.max(1, Math.min(o.k || (method === 'idw' ? 12 : 16), n - 1)), p = o.p || 2, T = kdTree(P), W = krigeWork(k);
    const step = n > 3000 ? n / 3000 : 1, res = [];
    for (let t = 0; t < n; t += step) {
      const i = Math.floor(t), q = P[i], m = kdNearest(T, q.x, q.y, k, i, W.I, W.D2);
      let est;
      if (method === 'idw') {
        let s = 0, sw = 0;
        for (let j = 0; j < m; j++) { const w = 1 / Math.pow(Math.max(W.D2[j], 1e-18), p / 2); s += w * P[W.I[j]].v; sw += w; }
        est = s / sw;
      } else {
        const r = m > 1 ? krigeSolve(P, W.I, W.D2, m, o.vgm, W.Mx, W.rhs, W.b) : null;
        est = r ? r[0] : P[W.I[0]].v;
      }
      res.push({ i, x: q.x, y: q.y, v: q.v, est, err: est - q.v });
    }
    const c = res.length;
    let se = 0, ae = 0, me = 0, mv = 0, mt = 0;
    for (const r of res) { se += r.err * r.err; ae += Math.abs(r.err); me += r.err; mv += r.v; mt += r.est; }
    mv /= c; mt /= c;
    let cxy = 0, cxx = 0, cyy = 0;
    for (const r of res) { cxy += (r.v - mv) * (r.est - mt); cxx += (r.v - mv) ** 2; cyy += (r.est - mt) ** 2; }
    return { n: c, rmse: Math.sqrt(se / c), mae: ae / c, me: me / c, r: cxx > 0 && cyy > 0 ? cxy / Math.sqrt(cxx * cyy) : NaN, res };
  }
  /** مؤشر الرطوبة الطبوغرافي TWI = ln(a ÷ tan β) على شبكة G×G بتباعد h متر: a المساحة المساهمة لكل متر من عرض الخلية،
   *  بتوزيع الجريان على كل الجيران الأخفض بنسبة (الانحدار)^1.1 (MFD، Freeman 1991) بعد ملء المنخفضات، وβ انحدار Horn (لا يقل عن 0.001) */
  function twiGrid(Z, G, h, p) {
    p = p || 1.1;
    const n = G * G, F = fillDepressions(Z, G, 1e-4), A = new Float64Array(n).fill(h * h);
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => F[b] - F[a]), w = new Float64Array(8), nb = new Int32Array(8);
    for (const c of order) {
      const x = c % G, y = (c / G) | 0;
      let sw = 0, m = 0;
      for (let k = 0; k < 8; k++) {
        const nx = x + D8[k][0], ny = y + D8[k][1];
        if (nx < 0 || ny < 0 || nx >= G || ny >= G) continue;
        const j = ny * G + nx, dz = F[c] - F[j];
        if (dz <= 0) continue;
        const t = Math.pow(dz / ((D8[k][0] && D8[k][1] ? Math.SQRT2 : 1) * h), p);
        w[m] = t; nb[m++] = j; sw += t;
      }
      for (let k = 0; k < m; k++) A[nb[k]] += A[c] * w[k] / sw;
    }
    const { slope } = terrainDerivatives(Z, G, h), out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = Math.log(A[i] / h / Math.max(Math.tan(rad(slope[i])), 1e-3));
    return out;
  }

  /* ---------- v2.3 حوض التصريف وحصاد المياه ---------- */
  /** أبناء كل عقدة في شبكة التوجيه (العقد التي تصب فيها مباشرة) بصيغة CSR: list[start[c] .. start[c+1]) */
  function flowChildren(dir, n) {
    const start = new Int32Array(n + 1);
    for (let c = 0; c < n; c++) if (dir[c] >= 0) start[dir[c] + 1]++;
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const pos = start.slice(0, n), list = new Int32Array(start[n]);
    for (let c = 0; c < n; c++) if (dir[c] >= 0) list[pos[dir[c]]++] = c;
    return { start, list };
  }
  /** هل يمتد ما يصب في العقدة o إلى حافة الشبكة N×N؟ (إن امتد فالحوض مقطوع والمساحة حد أدنى) */
  function upstreamTouchesEdge(dir, N, o) {
    const { start, list } = flowChildren(dir, N * N), st = [o];
    while (st.length) {
      const c = st.pop(), x = c % N, y = (c / N) | 0;
      if (x === 0 || y === 0 || x === N - 1 || y === N - 1) return true;
      for (let s = start[c]; s < start[c + 1]; s++) st.push(list[s]);
    }
    return false;
  }
  /** زمن التركيز بمعادلة Kirpich (1940) بالدقائق: Tc = 0.0195·L^0.77·S^−0.385، L بالمتر وS بالمتر لكل متر */
  const kirpichTc = (L, S) => L > 0 ? 0.0195 * Math.pow(L, 0.77) * Math.pow(Math.max(S, 5e-4), -0.385) : 0;
  /** الجريان السطحي بطريقة SCS-CN بالمليمتر: S = 25400 ÷ CN − 254، والفاقد الأولي Ia = 0.2·S، وQ = (P − Ia)² ÷ (P − Ia + S) */
  function scsRunoff(P, CN) {
    const S = 25400 / CN - 254, Ia = 0.2 * S;
    return { S, Ia, Q: P > Ia ? (P - Ia) * (P - Ia) / (P - Ia + S) : 0 };
  }
  /** ذروة التصريف (م³/ث) بالمخطط المثلثي لـ SCS: qp = 0.208·A·Q ÷ Tp، A بالكم² وQ بالمم وTp = 0.6665·Tc بالساعات (Tc لا يقل عن 6 دقائق كما في TR-55) */
  const scsPeak = (Akm2, Qmm, tcMin) => 0.208 * Akm2 * Qmm / (0.6665 * Math.max(tcMin, 6) / 60);
  const isDiag = (a, b, G) => a % G !== b % G && ((a / G) | 0) !== ((b / G) | 0);
  /** حوض التصريف لنقطة (ox, oy) على شبكة ارتفاع Z بحجم G×G وتباعد h متر (العقدة i,j عند x = i، y = j):
   *  توجيه D8 بعد ملء المنخفضات، والتقاط المصب إلى أكبر تجمع ضمن snap عقدة (أو إلى أقرب عقدة يبلغ تجمعها minArea م² إن أُعطيت)، ثم الحوض وخصائصه الشكلية والمائية.
   *  touchesEdge = true يعني أن الحوض يبلغ حافة الشبكة فمساحته حد أدنى ويجب توسيع النافذة */
  function basinAnalysis(Z, G, h, ox, oy, opt) {
    opt = opt || {};
    const n = G * G, { dir, acc } = flowRouting(Z, G, h);
    const xi = clamp(Math.round(ox), 0, G - 1), yi = clamp(Math.round(oy), 0, G - 1), r = Math.max(0, Math.round(opt.snap || 0));
    const want = opt.minArea > 0 ? opt.minArea / (h * h) : Infinity;
    let o = yi * G + xi, near = -1, nd = Infinity;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = xi + dx, y = yi + dy, d2 = dx * dx + dy * dy, c = y * G + x;
      if (x < 0 || y < 0 || x >= G || y >= G || d2 > r * r) continue;
      if (acc[c] > acc[o]) o = c;
      if (acc[c] >= want && d2 < nd) { nd = d2; near = c; }
    }
    if (near >= 0) o = near;
    const { start, list } = flowChildren(dir, n), mask = new Uint8Array(n), flen = new Float64Array(n), cells = new Int32Array(n);
    let qt = 1, edge = false;
    mask[o] = 1; cells[0] = o;
    for (let qh = 0; qh < qt; qh++) {
      const c = cells[qh], cx = c % G, cy = (c / G) | 0;
      if (cx === 0 || cy === 0 || cx === G - 1 || cy === G - 1) edge = true;
      for (let s = start[c]; s < start[c + 1]; s++) {
        const k = list[s];
        mask[k] = 1; flen[k] = flen[c] + (isDiag(k, c, G) ? Math.SQRT2 : 1) * h; cells[qt++] = k;
      }
    }
    const sl = terrainDerivatives(Z, G, h).slope;
    let zmin = Infinity, zmax = -Infinity, zs = 0, ss = 0, ts = 0, far = o;
    for (let q = 0; q < qt; q++) {
      const c = cells[q], z = Z[c];
      if (z < zmin) zmin = z;
      if (z > zmax) zmax = z;
      zs += z; ss += sl[c]; ts += Math.tan(rad(sl[c]));
      if (flen[c] > flen[far]) far = c;
    }
    const zmean = zs / qt, path = [];
    for (let c = far; ; c = dir[c]) { path.push([c % G, (c / G) | 0]); if (c === o || dir[c] < 0) break; }
    const L = flen[far], drop = Z[far] - Z[o], S = L > 0 ? Math.max(drop / L, 0) : 0;
    // المجاري: عقد يصب فيها أكثر من العتبة، ورتبة Strahler تُحسب من المنابع نحو المصب
    const thr = Math.max(opt.minCells || 20, Math.ceil((opt.streamArea || 1e5) / (h * h))), ord = new Uint8Array(n);
    let slen = 0;
    for (let q = qt - 1; q >= 0; q--) {
      const c = cells[q];
      if (acc[c] < thr) continue;
      let mx = 0, cnt = 0;
      for (let s = start[c]; s < start[c + 1]; s++) { const v = ord[list[s]]; if (v > mx) { mx = v; cnt = 1; } else if (v && v === mx) cnt++; }
      ord[c] = mx ? (cnt >= 2 ? mx + 1 : mx) : 1;
      if (c !== o) slen += (isDiag(c, dir[c], G) ? Math.SQRT2 : 1) * h;
    }
    // خطوط المجاري: كل سلسلة بالرتبة نفسها من رأسها حتى تتغير الرتبة أو تبلغ المصب
    const streams = [];
    for (let q = 0; q < qt; q++) {
      const c = cells[q];
      if (!ord[c]) continue;
      let head = true;
      for (let s = start[c]; s < start[c + 1]; s++) if (ord[list[s]] === ord[c]) { head = false; break; }
      if (!head) continue;
      const pts = [[c % G, (c / G) | 0]];
      for (let u = c; u !== o;) {
        const d = dir[u];
        if (d < 0 || !mask[d]) break;
        pts.push([d % G, (d / G) | 0]);
        if (ord[d] !== ord[c]) break;
        u = d;
      }
      if (pts.length > 1) streams.push({ o: ord[c], pts });
    }
    // حدود الحوض: خط التساوي 0.5 لقناعه بعد إحاطته بإطار صفري حتى ينغلق عند حافة الشبكة
    const P = G + 2, Mf = new Float32Array(P * P);
    for (let q = 0; q < qt; q++) { const c = cells[q]; Mf[(((c / G) | 0) + 1) * P + (c % G) + 1] = 1; }
    let ring = [], per = 0;
    for (const ch of chainIsolines(isolines(Mf, P, [0.5]))) if (ch.closed && ch.pts.length > ring.length) ring = ch.pts.map(p => [p[0] - 1, p[1] - 1]);
    for (let i = 1; i < ring.length; i++) per += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
    per *= h;
    const area = qt * h * h;
    return {
      outlet: { x: o % G, y: (o / G) | 0, i: o }, snapped: o !== yi * G + xi, mask, n: qt, area, perimeter: per, ring, touchesEdge: edge,
      zmin, zmax, zmean, zout: Z[o], relief: zmax - zmin, slopeDeg: ss / qt, slopePct: ts / qt * 100,
      L, path, drop, S, tc: kirpichTc(L, S), far: { x: far % G, y: (far / G) | 0 },
      streams, streamLen: slen, thrArea: thr * h * h, order: ord[o], dd: (slen / 1000) / (area / 1e6),
      kc: per / (2 * Math.sqrt(Math.PI * area)), rf: L > 0 ? area / (L * L) : NaN, hi: zmax > zmin ? (zmean - zmin) / (zmax - zmin) : NaN,
      dir, acc
    };
  }
  /** منحنى السعة لسد عند مصب الحوض B: لكل ارتفاع H (م) فوق المصب يُحسب طول السد عمودياً على المجرى حتى تبلغ الأرض منسوب الماء
   *  على الجانبين، ثم تُملأ العقد الأخفض من المنسوب خلف السد (اتصال رباعي لا يعبر جدار السد) فتعطي مساحة البحيرة وحجمها.
   *  يتوقف المنحنى عند وادٍ مفتوح (open) أو عند فيضان الماء من سرج إلى حوض آخر أو من حافة البيانات (spill) */
  function reservoirCurve(Z, G, h, B, heights) {
    const n = G * G, o = B.outlet.i, ox = B.outlet.x, oy = B.outlet.y, dir = B.dir, acc = B.acc, { start, list } = flowChildren(dir, n);
    const up = c => { let b = -1; for (let s = start[c]; s < start[c + 1]; s++) if (b < 0 || acc[list[s]] > acc[b]) b = list[s]; return b; };
    // اتجاه المجرى عند المصب: من نقطة على المجرى الرئيسي قبله بست عقد
    let u0 = o;
    for (let k = 0; k < 6; k++) { const b = up(u0); if (b < 0) break; u0 = b; }
    let ux = ox - u0 % G, uy = oy - ((u0 / G) | 0);
    if (!ux && !uy && dir[o] >= 0) { ux = dir[o] % G - ox; uy = ((dir[o] / G) | 0) - oy; }
    if (!ux && !uy) uy = 1;
    const ul = Math.hypot(ux, uy);
    ux /= ul; uy /= ul;
    const px = -uy, py = ux, zAt = (x, y) => bilinearAt(Z, G, G, x, y);
    // المسافة (بالعقد) من المصب على المحور (ax, ay) إلى حيث تبلغ الأرض المنسوب في الجهة sg، أو null إن خرجنا من الشبكة قبل ذلك
    const reach = (ax, ay, sg, level) => {
      let prev = 0, zp = zAt(ox, oy);
      for (let t = 0.25; ; t += 0.25) {
        const x = ox + sg * ax * t, y = oy + sg * ay * t;
        if (x < 0 || y < 0 || x > G - 1 || y > G - 1) return null;
        const z = zAt(x, y);
        if (z >= level) return prev + (t - prev) * clamp((level - zp) / ((z - zp) || 1e-9), 0, 1);
        prev = t; zp = z;
      }
    };
    // محور السد يمر بالمصب، ويُدار حتى ±40° عن العمودي على المجرى ليُختار أقصر عبور للوادي (يبدأ البحث بالعمودي فيفوز عند التساوي)
    const ANG = [0];
    for (let k = 1; k <= 8; k++) ANG.push(k * 5, -k * 5);
    const rows = [], wall = new Uint8Array(n), seen = new Uint8Array(n), stack = new Int32Array(n), esc = new Int8Array(n), path = new Int32Array(n);
    // هل يخرج ماء العقدة c من الحوض دون أن يمر بجدار السد؟ (مسار D8 لا يعبر جداراً رباعي الاتصال دون أن يلمسه)
    // عقدة خارج القناع يصل مسارها إلى الجدار محجوزة خلف السد (مسيل جانبي يلتقي بالمجرى بعد المحور)، أما ما يبلغ حافة أو حوضاً آخر ففيضان
    const leaks = c => {
      let k = 0, r = 0;
      for (let u = c; ; u = dir[u]) {
        if (wall[u] || B.mask[u]) { r = 1; break; }
        if (esc[u]) { r = esc[u]; break; }
        path[k++] = u;
        if (dir[u] < 0) { r = 2; break; }
      }
      for (let i = 0; i < k; i++) esc[path[i]] = r;
      return r === 2;
    };
    for (const H of heights) {
      const level = Z[o] + H;
      let best = null;
      for (const d of ANG) {
        const c = Math.cos(rad(d)), sn = Math.sin(rad(d)), qx = px * c - py * sn, qy = px * sn + py * c;
        const a = reach(qx, qy, 1, level), b = a == null ? null : reach(qx, qy, -1, level);
        if (b != null && (!best || a + b < best.a + best.b - 1e-9)) best = { a, b, qx, qy };
      }
      if (!best) { rows.push({ H, level, open: true }); break; }
      const { a, b, qx, qy } = best;
      wall.fill(0);
      let lx = -1, ly = -1;
      for (let t = -(b + 1.5); t <= a + 1.5 + 1e-9; t += 0.25) {
        const x = Math.round(ox + qx * t), y = Math.round(oy + qy * t);
        if (x < 0 || y < 0 || x >= G || y >= G) { lx = -1; continue; }
        if (lx >= 0 && x !== lx && y !== ly) wall[ly * G + x] = 1;
        wall[y * G + x] = 1; lx = x; ly = y;
      }
      let sd = -1;
      for (let c = o, k = 0; k < 64; k++) { const nb = up(c); if (nb < 0) break; c = nb; if (!wall[c] && Z[c] < level) { sd = c; break; } }
      let cnt = 0, vol = 0, spill = null, edge = false, outside = 0;
      seen.fill(0); esc.fill(0);
      if (sd >= 0) {
        let sp = 0;
        stack[sp++] = sd; seen[sd] = 1;
        while (sp) {
          const c = stack[--sp], x = c % G, y = (c / G) | 0;
          cnt++; vol += level - Z[c];
          if (x === 0 || y === 0 || x === G - 1 || y === G - 1) edge = true;
          else if (!B.mask[c] && leaks(c)) outside++;
          if (x > 0) { const j = c - 1; if (!seen[j] && !wall[j] && Z[j] < level) { seen[j] = 1; stack[sp++] = j; } }
          if (x < G - 1) { const j = c + 1; if (!seen[j] && !wall[j] && Z[j] < level) { seen[j] = 1; stack[sp++] = j; } }
          if (y > 0) { const j = c - G; if (!seen[j] && !wall[j] && Z[j] < level) { seen[j] = 1; stack[sp++] = j; } }
          if (y < G - 1) { const j = c + G; if (!seen[j] && !wall[j] && Z[j] < level) { seen[j] = 1; stack[sp++] = j; } }
        }
      }
      // إن عبر الماء إلى وادٍ آخر فقد يغمره حتى حافة البيانات، والسبب عندها السرج لا قِصَر البيانات
      if (outside > Math.max(5, 0.01 * cnt)) spill = 'saddle';
      else if (edge) spill = 'edge';
      rows.push({ H, level, crest: (a + b) * h, ends: [[ox + qx * a, oy + qy * a], [ox - qx * b, oy - qy * b]], area: cnt * h * h, volume: vol * h * h, spill, mask: spill ? null : seen.slice() });
      if (spill) break;
    }
    return { rows, dir: [ux, uy] };
  }

  /** حجم ردم تقريبي لسد ترابي (م³) على محور صف من reservoirCurve: القمة عند المنسوب + هامش أمان freeboard (1 م)،
   *  ولكل نقطة على المحور ارتفاع محلي d = القمة − الأرض ومقطع شبه منحرف مساحته b·d + (up + down)/2·d²
   *  (عرض القمة b = 3 م وميل الوجهين 3 و2.5 أفقي لكل 1 رأسي، وهي قيم شائعة للسدود الترابية الصغيرة) */
  function damFill(Z, G, h, row, opt) {
    opt = opt || {};
    const b = opt.crest != null ? opt.crest : 3, m = (opt.up != null ? opt.up : 3) + (opt.down != null ? opt.down : 2.5);
    const top = row.level + (opt.freeboard != null ? opt.freeboard : 1), ax = row.ends[0][0], ay = row.ends[0][1], bx = row.ends[1][0], by = row.ends[1][1];
    const len = Math.hypot(ax - bx, ay - by);
    if (!(len > 0)) return 0;
    const ex = (ax - bx) / len, ey = (ay - by) / len, st = 0.25, zt = t => bilinearAt(Z, G, G, bx + ex * t, by + ey * t);
    const inG = t => { const x = bx + ex * t, y = by + ey * t; return x >= 0 && y >= 0 && x <= G - 1 && y <= G - 1; };
    // يمتد المحور خلف طرفيه حتى تبلغ الأرض منسوب القمة، ويتوقف إن هبطت الأرض تحت منسوب الماء (ما بعد حافة ضيقة) أو بعد 40 عقدة
    let t0 = 0, t1 = len;
    for (let z; t0 > -40 && inG(t0 - st) && (z = zt(t0 - st)) < top && z >= row.level;) t0 -= st;
    for (let z; t1 < len + 40 && inG(t1 + st) && (z = zt(t1 + st)) < top && z >= row.level;) t1 += st;
    const n = Math.max(2, Math.ceil((t1 - t0) / st)), dt = (t1 - t0) / n;
    let V = 0;
    for (let i = 0; i <= n; i++) {
      const d = top - zt(t0 + i * dt);
      if (d > 0) V += (b * d + m / 2 * d * d) * (i === 0 || i === n ? 0.5 : 1);
    }
    return V * dt * h;
  }

  const api = {
    s2Geology, nanBlur, isolines, layerRatio, layerComposite, multiHillshade, layerLineaments, RAMP_RAINBOW,
    jacobiEigen, crosta, layerConvergence, depressions, RAMP_DEPTH,
    S2_BANDS, S2_COMBOS, S2_INDICES, INDEX_GROUPS, RAMPS, compileFormula, s2Reflectance, maskFrom, evalFormula, summarize, histogram, classAreas, zones, majority,
    layerScalar, layerRGB, changeLayer, kmeans, layerClasses, pointInGeom, boxMercator, writeGeoTIFF,
    polyMask, fieldBox, encodeGIF, terrainMesh, mat4Persp, mat4LookAt, mat4Mul,
    utmForward, utmFromEPSG, openTiff, tiffLevel, lzwDecode, decodeTile, readWindow, utmGrid, windowFor, sampleNearest,
    s2Indices, layerIndex, NDVI_CLASSES, NDWI_CLASSES, RAMP_NDVI, RAMP_NDWI, SCL_BAD,
    normDigits, parseLatLng, fmtDistance, fmtArea, fmtInt, cardinal, cardinalTo, cardinalShort,
    distance, bearing, pathLength, polygonArea, geoInverse,
    kdTree, kdNearest, mergeCoincident, variogram, VGM_NAME, vgmAt, fitVariogram, krigeGrid, krigePoints, crossValidate, twiGrid,
    flowChildren, upstreamTouchesEdge, kirpichTc, scsRunoff, scsPeak, basinAnalysis, reservoirCurve, damFill,
    project, unproject, metersPerPixel, squareBox, zoomForSide, tilesForBox, TILE,
    layerContrast, layerVARI, layerEdges, sampleDEM, terrainDerivatives, stats, crop, copItemId, copPlan, copPut, copAt, parseNpy, demDiff, markConfirmed, wbReleases, wbChanges, wbMetaUrl, wbMetaParse, s2Stops,
    akinciRunner, akinciChain, akinciShapes, akinciCore, akinciProfile, akinciChecks, akJitter, akinciStable, AK_STEPS, akDeriv, akConv3, akKirsch, akOrder, akMoment, akMedDiff, AK_FROW, AK_FCOL,
    layerSlope, layerContours, layerWater, contours, contourInterval, fillDepressions, flowRouting,
    SLOPE_CLASSES, RAMP_GREEN, RAMP_ELEV, RAMP_WATER, terrarium,
    crc32, zipStore, unzip, buildKML, parseKML, xmlEsc,
    utmInverse, toUTM, utmText, mgrsText, mgrsToLatLng, dmsText, parseGrid, parseHemi, headingFromOrientation, magDeclination,
    ramp, zstdDecompress, ZsBits, AEF, AEF_LUT, aefWindow, aefPixelLL, aefChunks, aefShardPath, aefIndex, aefPlace, aefDequant, aefMean, aefSimilarity, aefChange, aefKMeans, aefRGB, seededRandom,
    niceInterval, contourLevels, gaussBlur, bilinearAt, gridStats, planeFit, residualGrid, anomalyZones, hillshadeGrid, surferGRD, project3D, edgeNodes, resampleGrid,
    chainIsolines, utmSquare, gridAffine, utmWKT, surferSpacing, RAMP_SURFER, RAMP_RESID, SF_PALS, parseCLR,
    tpiGrid, sobelGrid, quantileOf, bilinearNaN, fillGaps, S2_SURFER, S2_SURFER_KEYS, s2SurferIndices, rednessRGBA, anomalyMask, compositeIndex, idwGrid, parseXYZ, planeResidualSD,
    normAbs, zGlobal, specContrast, agreement, confMask, localZ,
    RAMP_SCAN, RAMP_HOT, RAMP_EDGE, ISO5, SF_GOLD, SF_EMERALD,
    S1_ASIG, S1_COMBOS, S1_INDICES, toDb, parseNpy, s1Sigma0, leeFilter, otsu, waterMap, seaMaskVH, floodChange, components, detectShips, darkSpots, nextPasses
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NC = api;
})(typeof self !== 'undefined' ? self : this);
