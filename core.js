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

  function parseLatLng(input) {
    const s = normDigits(input).trim();
    if (!s) return null;
    const dms = parseDMS(s);
    if (dms) return valid(dms.lat, dms.lng);
    let m = s.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
      s.match(/[?&](?:q|query|ll|center)=(-?\d+(?:\.\d+)?)\s*(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i) ||
      s.match(/^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
    if (!m) return null;
    return valid(+m[1], +m[2]);
    function valid(lat, lng) {
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      return { lat, lng };
    }
  }

  const fmtInt = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  function fmtDistance(m) {
    if (!isFinite(m)) return '—';
    if (m < 1000) return (m < 10 ? m.toFixed(1) : Math.round(m)) + ' م';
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

  /* ---------- جغرافيا ---------- */
  function distance(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R_MEAN * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a, b) {
    const p1 = rad(a.lat), p2 = rad(b.lat), dl = rad(b.lng - a.lng);
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }
  function pathLength(pts) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) d += distance(pts[i - 1], pts[i]);
    return d;
  }
  function polygonArea(pts) {
    const n = pts.length;
    if (n < 3) return 0;
    let a = 0;
    for (let i = 0; i < n; i++) {
      const p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      a += (rad(p3.lng) - rad(p1.lng)) * Math.sin(rad(p2.lat));
    }
    return Math.abs(a * R_WGS * R_WGS / 2);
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

  /** يأخذ صورة بلاطات الارتفاع الملصوقة ويعيد شبكة N×N فوق مربع مركاتور (بتكبير zd) */
  function sampleDEM(mosaic, box, N) {
    const { w, h, data, ox, oy } = mosaic, E = new Float32Array(N * N);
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
    return {
      w: N, h: N, data: out, streams, arrows,
      stats: {
        meanBearing,
        outlet: { x: bx + 0.5, y: by + 0.5 },
        catchment: accMax * cs * cs, threshold: thr * cs * cs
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
    for (const l of doc.lines || []) {
      const coords = l.points.map(q => q.lng + ',' + q.lat + ',0').join(' ');
      s.push('<Placemark><name>' + xmlEsc(l.name) + '</name>' + (l.closed
        ? '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + coords + ' ' + l.points[0].lng + ',' + l.points[0].lat + ',0</coordinates></LinearRing></outerBoundaryIs></Polygon>'
        : '<LineString><coordinates>' + coords + '</coordinates></LineString>') + '</Placemark>');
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
    const ifd = big ? Number(d0.getBigUint64(8, le)) : d0.getUint32(4, le);
    const cnt = dvOf(await get(ifd, big ? 8 : 2));
    const n = big ? Number(cnt.getBigUint64(0, le)) : cnt.getUint16(0, le);
    const es = big ? 20 : 12, ents = await get(ifd + (big ? 8 : 2), n * es), ed = dvOf(ents), tags = {};
    for (let i = 0; i < n; i++) {
      const p = i * es, tag = ed.getUint16(p, le), type = ed.getUint16(p + 2, le);
      const count = big ? Number(ed.getBigUint64(p + 4, le)) : ed.getUint32(p + 4, le);
      const size = (TYPE_SIZE[type] || 1) * count, inl = big ? 8 : 4, vo = p + (big ? 12 : 8);
      const bytes = size <= inl ? ents.subarray(vo, vo + size)
        : await get(big ? Number(ed.getBigUint64(vo, le)) : ed.getUint32(vo, le), size);
      tags[tag] = decodeValues(bytes, type, count, le);
    }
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
    return T;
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
  //   4/2   أكاسيد الحديد          11/8  أكاسيد الحديديك      (12/8)+(3/4) الحديدوز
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
   * تقاطع المؤشرات: لكل خلية يُعدّ كم مؤشراً من مجموعة الحديد ومن مجموعة الطين يقع ضمن أعلى 15% في المربع.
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
    const dk = new Float32Array(N * N);
    for (const c of kept) for (const k of c.cells) dk[k] = d[k];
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
      w: N, h: N, data: out, segs: isolines(dk, N, [minDepth * 0.999]),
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

  const api = {
    s2Geology, nanBlur, isolines, layerRatio, layerComposite, multiHillshade, layerLineaments, RAMP_RAINBOW,
    jacobiEigen, crosta, layerConvergence, depressions, RAMP_DEPTH,
    utmForward, utmFromEPSG, openTiff, lzwDecode, decodeTile, readWindow, utmGrid, windowFor, sampleNearest,
    s2Indices, layerIndex, NDVI_CLASSES, NDWI_CLASSES, RAMP_NDVI, RAMP_NDWI, SCL_BAD,
    normDigits, parseLatLng, fmtDistance, fmtArea, fmtInt, cardinal, cardinalTo, cardinalShort,
    distance, bearing, pathLength, polygonArea,
    project, unproject, metersPerPixel, squareBox, zoomForSide, tilesForBox, TILE,
    layerContrast, layerVARI, layerEdges, sampleDEM, terrainDerivatives, stats, crop,
    layerSlope, layerContours, layerWater, contours, contourInterval, fillDepressions, flowRouting,
    SLOPE_CLASSES, RAMP_GREEN, RAMP_ELEV, RAMP_WATER, terrarium,
    crc32, zipStore, unzip, buildKML, parseKML, xmlEsc
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NC = api;
})(typeof self !== 'undefined' ? self : this);
