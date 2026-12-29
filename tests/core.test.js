/* اختبارات محرك الحساب core.js — بلا أي مكتبة خارجية.
   التشغيل من مجلد المشروع: node --test
   القيم المرجعية في reference.json مولّدة من مكتبات مستقلة (pyproj وmgrs وpygeomag) بالسكربت gen_reference.py */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const NC = require('../core.js');
const R = require('./reference.json');

const P = (lat, lng) => ({ lat, lng });
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('UTM: التحويل والنطاق مطابقان لـ PROJ (خطأ أقل من 1 مم)', () => {
  for (const u of R.utm) {
    const t = NC.toUTM(u.lat, u.lng);
    assert.equal(t.zone, u.zone, 'نطاق ' + u.lat + ',' + u.lng);
    assert.ok(Math.abs(t.E - u.E) < 1e-3 && Math.abs(t.N - u.N) < 1e-3, 'E/N عند ' + u.lat + ',' + u.lng);
    const b = NC.utmInverse(u.E, u.N, u.zone, u.south);
    assert.ok(NC.distance(b, u) < 1e-2, 'العكسي عند ' + u.lat + ',' + u.lng);
  }
});

test('MGRS: النص يطابق مكتبة mgrs، والقراءة تعود إلى المربع نفسه', () => {
  for (const u of R.utm) {
    const mine = NC.mgrsText(u, 5).replace(/ /g, '');
    // مكتبة mgrs تضيف صفراً قبل النطاقات 1–9 («01T»)، وكلا الشكلين صحيح
    assert.equal(mine.padStart(u.mgrs5.length, '0'), u.mgrs5);
    const back = NC.parseLatLng(u.mgrs5);
    assert.ok(back && NC.distance(back, u) < 1.5, 'قراءة ' + u.mgrs5);
  }
});

test('الانحراف المغناطيسي WMM2025 مطابق لـ pygeomag', () => {
  for (const d of R.declination) assert.ok(Math.abs(NC.magDeclination(d.lat, d.lng, d.alt, d.year) - d.D) < 1e-6);
});

test('المسافة على الإهليلج WGS84: خطأ أقل من 1 مم مقابل GeographicLib', () => {
  for (const g of R.geodesic) {
    const d = NC.distance(P(g.a[0], g.a[1]), P(g.b[0], g.b[1]));
    assert.ok(Math.abs(d - g.dist) < 1e-3, 'مسافة ' + g.dist.toFixed(0) + ' م: ' + d + ' بدل ' + g.dist);
  }
});

test('الاتجاه (السمت) على الإهليلج: خطأ أقل من 0.0001°', () => {
  for (const g of R.geodesic) {
    const b = NC.bearing(P(g.a[0], g.a[1]), P(g.b[0], g.b[1]));
    assert.ok(angDiff(b, g.az) < 1e-4, 'سمت ' + b + ' بدل ' + g.az);
  }
});

test('المساحة على الإهليلج: خطأ نسبي أقل من جزء من مئة ألف (0.001%)', () => {
  for (const a of R.areas) {
    const m = NC.polygonArea(a.ring.map(p => P(p[0], p[1])));
    assert.ok(Math.abs(m - a.area) / a.area < 1e-5, 'مساحة ' + a.area.toFixed(1) + ' م²: ' + m);
  }
});

test('المسافة والاتجاه: حالات حدّية', () => {
  assert.equal(NC.distance(P(33.5, 36.2), P(33.5, 36.2)), 0);
  assert.ok(Math.abs(NC.distance(P(10, 179.999), P(10, -179.999)) - 219.28) < 0.01, 'عبور خط التاريخ');
  const anti = NC.distance(P(0, 0), P(0.5, 179.7));
  assert.ok(Number.isFinite(anti) && anti > 1.99e7 && anti < 2.01e7, 'نقطتان متقابلتان تقريباً');
  assert.ok(Number.isFinite(NC.bearing(P(0, 0), P(0.5, 179.7))));
  assert.ok(Math.abs(NC.distance(P(90, 0), P(89, 10)) - 111693.865) < 0.01, 'القطب');
});

test('المساحة: مضلع يعبر خط التاريخ، ومضلع بأقل من 3 نقاط', () => {
  const sq = [P(10, 179.999), P(10, -179.999), P(10.001, -179.999), P(10.001, 179.999)];
  const ref = [P(10, 0), P(10, 0.002), P(10.001, 0.002), P(10.001, 0)];
  assert.ok(Math.abs(NC.polygonArea(sq) - NC.polygonArea(ref)) < 1e-6 * NC.polygonArea(ref));
  assert.equal(NC.polygonArea([P(1, 1), P(1, 2)]), 0);
});

test('قراءة الإحداثيات بكل الصيغ المعلنة', () => {
  const T = P(33.5138, 36.2765);
  const ok = {
    'عشري': '33.5138, 36.2765', 'أرقام عربية': '٣٣٫٥١٣٨، ٣٦٫٢٧٦٥', 'أرقام فارسية': '۳۳.۵۱۳۸ ۳۶.۲۷۶۵',
    'DMS': '33°30\'49.68"N 36°16\'35.4"E', 'DMS برموز عربية': '33°30′49.68″N 36°16′35.4″E', 'DDM': '33°30.8280\'N 36°16.5900\'E',
    'حرف قبل': 'N33.5138 E36.2765', 'حرف بعد': '36.2765E 33.5138N',
    'دبوس Google': 'https://www.google.com/maps/place/X/@33.60,36.40,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d33.5138!4d36.2765!16s',
    'Google q': 'https://maps.google.com/?q=33.5138,36.2765', 'Google @': 'https://www.google.com/maps/@33.5138,36.2765,15z',
    'Google مرمّز': 'https://www.google.com/maps?q=33.5138%2C36.2765', 'geo:': 'geo:33.5138,36.2765?z=17',
    'OSM': 'https://www.openstreetmap.org/#map=17/33.5138/36.2765', 'OSM marker': 'https://www.openstreetmap.org/?mlat=33.5138&mlon=36.2765#map=17/33.5/36.2',
    'Apple': 'https://maps.apple.com/?ll=33.5138,36.2765&q=Pin'
  };
  for (const [k, s] of Object.entries(ok)) {
    const p = NC.parseLatLng(s);
    assert.ok(p && NC.distance(p, T) < 0.01, k + ': ' + JSON.stringify(p));
  }
  for (const s of ['37S 247029 3711570', '37 247029 3711570', 'UTM 37S 247029mE 3711570mN', '37S BT 47029 11570', '37SBT4702911570', '37sbt4702911570']) {
    const p = NC.parseLatLng(s);
    assert.ok(p && NC.distance(p, T) < 1.5, s);
  }
  for (const s of ['hello', '95, 200', '', '37S BT 470 1157']) assert.equal(NC.parseLatLng(s), null, s);
  assert.equal(NC.parseLatLng('33.5138, 36.2765').swappable, true);
});

test('عرض المسافة والمساحة', () => {
  assert.equal(NC.fmtDistance(5.234), '5.2 م');
  assert.equal(NC.fmtDistance(999.4), '999 م');
  assert.equal(NC.fmtDistance(999.6), '1.00 كم');
  assert.equal(NC.fmtDistance(1234), '1.23 كم');
  assert.equal(NC.fmtDistance(45678), '45.7 كم');
  assert.deepEqual(NC.fmtArea(1000), { m2: '1,000 م²', donum: '1.00 دونم', ha: '0.10 هكتار', km2: '' });
});

test('مفسّر المعادلات: يقبل الصحيح ويرفض كل ما سواه', () => {
  for (const s of ['(B8-B4)/(B8+B4)', 'B8A/B4', 'sqrt(B4)', '(B8 − B4) ÷ (B8 + B4)', 'max(B2,B3)', '-B4^2', 'nir/red', 'db(VV)'])
    assert.doesNotThrow(() => NC.compileFormula(s), s);
  for (const s of ['constructor', '__proto__', 'toString', 'B8.constructor', 'alert(1)', 'this', 'B8;alert(1)', '[1]', '`x`', 'eval("1")', 'Function("x")()', 'B13', 'x=1', 'hasownproperty', 'valueof', '__defineGetter__'])
    assert.throws(() => NC.compileFormula(s), s);
  const F = NC.compileFormula('(B8-B4)/(B8+B4)');
  assert.deepEqual(F.bands, ['B4', 'B8']);
  const out = NC.evalFormula(F, { B4: Float32Array.of(0.1, 0.2), B8: Float32Array.of(0.5, 0.2) }, new Uint8Array(2));
  assert.ok(Math.abs(out[0] - 0.4 / 0.6) < 1e-6 && out[1] === 0);
});

test('ملفات ZIP وKML وGeoTIFF وشبكة Surfer', async () => {
  const enc = new TextEncoder(), zlib = require('node:zlib');
  assert.equal(NC.crc32(enc.encode('123456789')) >>> 0, 0xCBF43926);
  const files = [{ name: 'doc.kml', data: enc.encode('<kml/>') }, { name: 'عربي.txt', data: enc.encode('مرحبا') }];
  const back = await NC.unzip(NC.zipStore(files), async u => new Uint8Array(zlib.inflateRawSync(Buffer.from(u))));
  assert.deepEqual([...back.keys()], ['doc.kml', 'عربي.txt']);
  assert.equal(new TextDecoder().decode(back.get('عربي.txt')), 'مرحبا');
  const kml = NC.buildKML({ name: 'a <&> "b"', placemarks: [{ name: 'دبوس <1>', lat: 33.5, lng: 36.2, color: 'red' }] });
  assert.ok(kml.includes('a &lt;&amp;&gt;') && kml.includes('36.2,33.5,0'));
  const tif = NC.writeGeoTIFF({ w: 4, h: 3, data: new Float32Array(12).fill(1), x0: 247000, y0: 3712000, px: 10, py: 10, epsg: 32637 });
  const u8 = new Uint8Array(tif.buffer || tif);
  assert.equal(String.fromCharCode(u8[0], u8[1]), 'II');
  const grd = NC.surferGRD(Float32Array.of(1, 2, 3, NaN), 2, 0, 10, 0, 10).split('\n');
  assert.deepEqual(grd.slice(0, 6), ['DSAA', '2 2', '0 10', '0 10', '1 3', '3 1.70141e+38']);
});

test('المؤشر المركب بصوره الست: التوافق M وقناع الثقة W_conf وP كما في معادلات الملف', () => {
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, msg + ': ' + a + ' ≠ ' + b);
  // ثلاث طبقات مطبّعة لأربع خلايا، والخلية الأخيرة بلا قيمة طيفية
  const sar = Float32Array.of(0.8, 0, 0.5, 0.6), spec = Float32Array.of(0.5, 0.9, 0.5, NaN), topo = Float32Array.of(0.2, 0.9, 0.5, 0.3);
  const w = { sar: 30, spec: 25, topo: 25, agree: 20 }, parts = [{ I: sar, w: w.sar }, { I: spec, w: w.spec }, { I: topo, w: w.topo }];
  const M = NC.agreement(parts, 4);
  near(M[0], Math.pow(0.8 ** 0.30 * 0.5 ** 0.25 * 0.2 ** 0.25, 1 / 0.80), 'متوسط هندسي موزون');
  near(M[1], Math.pow(1e-3 ** 0.30 * 0.9 ** 0.25 * 0.9 ** 0.25, 1 / 0.80), 'الصفر يُرفع إلى 0.001 كما في السكربت');
  near(M[2], 0.5, 'طبقات متساوية تعطي قيمتها');
  near(M[3], Math.pow(0.6 ** 0.30 * 0.3 ** 0.25, 1 / 0.55), 'الطبقة الفارغة تُستبعد');
  assert.ok(isNaN(NC.agreement([{ I: Float32Array.of(NaN), w: 1 }], 1)[0]), 'لا طبقة صالحة');
  const W = NC.confMask(Float32Array.of(0, 10, 18, 30, NaN), 18);
  [1, Math.exp(-100 / 648), Math.exp(-0.5), Math.exp(-900 / 648)].forEach((v, i) => near(W[i], v, 'W_conf عند العنصر ' + i));
  assert.ok(isNaN(W[4]));
  // P = W_conf · (w_sar·Ĩ_sar + w_spec·Ĩ_spec + w_topo·Ĩ_topo + w_agree·M) ÷ Σw، بالطريق الذي يسلكه التطبيق
  const slope = Float32Array.of(5, 0, 25, 12), Wc = NC.confMask(slope, 18);
  const P = NC.compositeIndex(parts.concat({ I: M, w: w.agree }), 4).map((v, i) => v * Wc[i]);
  for (let i = 0; i < 3; i++) near(P[i], Math.exp(-(slope[i] ** 2) / 648) * (0.30 * sar[i] + 0.25 * spec[i] + 0.25 * topo[i] + 0.20 * M[i]), 'P في الخلية ' + i);
  near(P[3], Wc[3] * (30 * 0.6 + 25 * 0.3 + 20 * M[3]) / 75, 'P مع طبقة فارغة');
  // الأنماط الخمسة في الملف مجموع أوزانها 1، فـ P بين 0 و1
  for (const r of [[30, 25, 25, 20], [25, 40, 15, 20], [35, 15, 30, 20], [25, 20, 35, 20], [40, 25, 15, 20]]) assert.equal(r.reduce((a, b) => a + b), 100);
});

test('التباين الطيفي يُقاس من متوسط المربع لا من قيمتين ثابتتين', () => {
  // حقل أخضر NDVI 0.6 فيه بقعة جرداء 0.15: البقعة هي الشاذة
  const field = NC.specContrast(Float32Array.of(0.6, 0.6, 0.6, 0.15), Float32Array.of(0.1, 0.1, 0.1, -0.2));
  const mv = (0.6 * 3 + 0.15) / 4, mw = (0.1 * 3 - 0.2) / 4;
  assert.ok(Math.abs(field[3] - (Math.abs(0.15 - mv) + Math.abs(-0.2 - mw))) < 1e-6 && field[3] > 2 * field[0], 'البقعة الجرداء أعلى من الحقل');
  // أرض جرداء NDVI 0.1 فيها بقعة خضراء 0.4: الخضراء هي الشاذة، وحد القيمة 1
  const bare = NC.specContrast(Float32Array.of(0.1, 0.1, 0.1, 0.4, NaN), Float32Array.of(0, 0, 0, 0, 0));
  assert.ok(bare[3] > 2 * bare[0] && isNaN(bare[4]));
  assert.equal(NC.specContrast(Float32Array.of(-1, 1), Float32Array.of(-1, 1))[0], 1);
});

test('ملفات GPS Visualizer وSurfer ‎.dat: عمود الارتفاع يُعلَّم، وترتيب خط الطول أولاً يُعلَّم ملتبساً', () => {
  const gv = 'type\tlatitude\tlongitude\taltitude (m)\tspeed (km/h)\tslope (%)\tdistance (km)\n' +
    'T\t33.3243\t36.2040\t741.3\t0\t0\t0\nT\t33.3244\t36.2041\t741.5\t0\t1.2\t0.01\n';
  let P = NC.parseXYZ(gv);
  assert.equal(P.kind, 'll'); assert.equal(P.elev, 'gpsv'); assert.equal(P.named, true); assert.equal(P.amb, false);
  assert.deepEqual(P.pts[0], { lat: 33.3243, lng: 36.204, v: 741.3 });
  // عمود قراءة مع الارتفاع: القراءة هي القيمة ولا تنبيه
  P = NC.parseXYZ('lat,lon,alt,mag\n33.3,36.2,740,45012.5\n33.31,36.21,742,45020\n');
  assert.equal(P.pts[0].v, 45012.5); assert.equal(P.elev, null);
  P = NC.parseXYZ('lat,lon,elevation\n33.3,36.2,740\n');
  assert.equal(P.elev, 'elev'); assert.equal(P.pts[0].v, 740);
  // Surfer ‎.dat بلا عناوين (X خط الطول ثم Y): كلا العمودين أقل من 90 فيبقى الترتيب للتطبيق
  P = NC.parseXYZ('36.2040 33.3243 741.3\n36.2041 33.3244 741.5\n');
  assert.equal(P.kind, 'll'); assert.equal(P.amb, true); assert.equal(P.named, false); assert.equal(P.elev, null);
  // خط طول أكبر من 90 يحسم الترتيب، وترويسة lat,lon صريحة لا التباس فيها
  P = NC.parseXYZ('120.5 30.2 15\n120.6 30.3 16\n');
  assert.equal(P.amb, false); assert.equal(P.pts[0].lat, 30.2);
  assert.equal(NC.parseXYZ('lat,lon,value\n33.3,36.2,5\n').amb, false);
});

test('تباين القراءات بعد إزالة ميلها العام', () => {
  const plane = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) plane.push({ x, y, v: 700 + 0.3 * x - 0.2 * y });
  assert.ok(NC.planeResidualSD(plane) < 1e-9);
  // انحرافات متعامدة مع المستوي (الأركان +1 والمركز −4): يبقى المستوي نفسه والانحراف √((4 + 16) ÷ 5) = 2
  const P = [[0, 0, 1], [2, 0, 1], [0, 2, 1], [2, 2, 1], [1, 1, -4]].map(([x, y, d]) => ({ x, y, v: 10 + 3 * x - 2 * y + d }));
  assert.ok(Math.abs(NC.planeResidualSD(P) - 2) < 1e-9);
  assert.ok(Number.isNaN(NC.planeResidualSD(P.slice(0, 2))));
});

test('ملف ألوان Surfer ‎.clr بالإصدارين 1 و2 وعقد الشفافية المنفصلة', () => {
  let C = NC.parseCLR('ColorMap 1 1\n  0.000000   0   0 255\n 50.000000   0 255   0\n100.000000 255   0   0\n');
  assert.deepEqual(C.stops, [[0, 0, 0, 255], [0.5, 0, 255, 0], [1, 255, 0, 0]]); assert.equal(C.alpha, null);
  const f = NC.ramp(C.stops);
  assert.deepEqual(f(0.25).map(Math.round), [0, 128, 128]);
  // الإصدار 2: شفافية العقدة 0 إلى 255، وعقد غير مرتبة لا تبدأ من 0
  C = NC.parseCLR('ColorMap 2 1\n100 255 255 255 255\n20 0 0 0 0\n60 255 0 0 128\n');
  assert.deepEqual(C.stops.map(s => s[0]), [0, 0.2, 0.6, 1]);
  assert.deepEqual(C.alpha.map(a => [a[0], +a[1].toFixed(3)]), [[0, 0], [0.2, 0], [0.6, 0.502], [1, 1]]);
  // عقد شفافية منفصلة بنسبة مئوية، ومواضع كسرية
  C = NC.parseCLR('ColorMap 2 0 2 2\n0 10 20 30\n1 40 50 60\n0 3\n0.5 100\n');
  assert.deepEqual(C.stops, [[0, 10, 20, 30], [1, 40, 50, 60]]);
  assert.deepEqual(C.alpha, [[0, 0.03], [0.5, 1], [1, 1]]);
  // ملف معتم كله: لا شفافية
  assert.equal(NC.parseCLR('ColorMap 2 1\n0 0 0 0 255\n100 9 9 9 255\n').alpha, null);
  assert.ok(NC.parseCLR('lat,lon,value\n1,2,3').err);
  assert.ok(NC.parseCLR('ColorMap 1 1\n0 0 0 0\n').err);
});

test('التدرجات الإضافية: الطرفان من الجداول الأصلية، والنطاقات الحادة لون واحد لكل نطاق', () => {
  const P = NC.SF_PALS, r = c => c.map(Math.round);
  assert.deepEqual(r(P.fire(0)), [0, 0, 0]); assert.deepEqual(r(P.fire(1)), [255, 255, 255]);
  assert.deepEqual(r(P.batlow(0)), [1, 25, 89]); assert.deepEqual(r(P.vik(1)), [39, 4, 8]);
  assert.deepEqual(r(P.rainbow(0)), [4, 0, 108]);
  assert.deepEqual(r(P.bands(0.1)), r(P.bands(0.29))); assert.deepEqual(r(P.bands(0.31)), [30, 130, 60]); assert.deepEqual(r(P.bands(0.95)), [120, 240, 255]);
});

test('Copernicus: اسم ملف الدرجة وخطة القراءة عبر حدود الملفات', () => {
  assert.equal(NC.copItemId(33, 36), 'Copernicus_DSM_COG_10_N33_00_E036_00_DEM');
  assert.equal(NC.copItemId(-1, -78), 'Copernicus_DSM_COG_10_S01_00_W078_00_DEM');
  // مربع يعبر خط العرض 34 وخط الطول 37: أربعة أجزاء تغطي الشبكة بلا تداخل ولا فجوة
  const R = NC.copPlan({ s: 33.98, n: 34.02, w: 36.98, e: 37.02 }, 1), seen = new Uint8Array(R.W * R.H);
  assert.equal(R.parts.length, 4);
  for (const p of R.parts) for (let r = 0; r < p.h; r++) for (let c = 0; c < p.w; c++) seen[(p.r0 + r) * R.W + p.c0 + c]++;
  assert.ok(seen.every(v => v === 1));
  // خط العرض 34 تماماً من ملف N33، وحد الملفين بينهما عند 34 ونصف ثانية
  const n33 = R.parts.find(p => p.id.includes('N33_00_E036')), n34 = R.parts.find(p => p.id.includes('N34_00_E036'));
  assert.ok(Math.abs(n33.bbox[3] - (34 + 0.5 / 3600)) < 1e-9 && Math.abs(n34.bbox[1] - (34 + 0.5 / 3600)) < 1e-9);
  assert.ok(Math.abs(R.parts.find(p => p.id.includes('N33_00_E037')).bbox[0] - (37 - 0.5 / 3600)) < 1e-9);
});

test('Copernicus: تجميع الأجزاء ثم الاستيفاء يعيد مستوى مائلاً بدقة', () => {
  const f = (lat, lng) => 500 + 1000 * (lat - 34) - 700 * (lng - 37);
  for (const k of [1, 3]) {
    const R = NC.copPlan({ s: 33.99, n: 34.01, w: 36.99, e: 37.01 }, k);
    for (const p of R.parts) {
      const d = new Float32Array(2 * p.w * p.h);
      for (let r = 0; r < p.h; r++) for (let c = 0; c < p.w; c++) {
        const lng = p.bbox[0] + (c + 0.5) * k / 3600, lat = p.bbox[3] - (r + 0.5) * k / 3600;
        d[r * p.w + c] = f(lat, lng); d[p.w * p.h + r * p.w + c] = 255;
      }
      assert.equal(NC.copPut(R, p, { shape: [2, p.h, p.w], data: d }), p.w * p.h);
    }
    for (const [lat, lng] of [[34, 37], [33.9951, 37.0042], [34.0049, 36.9963]]) assert.ok(Math.abs(NC.copAt(R, lat, lng) - f(lat, lng)) < 0.02, k + ' ' + lat);
    assert.ok(Number.isNaN(NC.copAt(R, 35, 37)));
  }
});

test('Copernicus: القناع والخلايا الناقصة', () => {
  const R = NC.copPlan({ s: 33.5, n: 33.5005, w: 36.5, e: 36.5005 }, 1), p = R.parts[0], n = p.w * p.h, d = new Float32Array(2 * n).fill(100);
  d.fill(255, n); d[n] = 0; d[1] = -32767;
  assert.equal(NC.copPut(R, p, { shape: [2, p.h, p.w], data: d }), n - 2);
  assert.ok(Number.isNaN(R.Z[p.r0 * R.W + p.c0]) && Number.isNaN(R.Z[p.r0 * R.W + p.c0 + 1]));
  // نقطة بين خلية ناقصة وأخرى صالحة تأخذ قيمة الصالحة
  assert.ok(Math.abs(NC.copAt(R, (R.j1 - p.r0) / R.u, (R.i0 + p.c0 + 1.5) / R.u) - 100) < 1e-9);
  assert.ok(Number.isNaN(NC.copAt(R, (R.j1 - p.r0) / R.u, (R.i0 + p.c0 + 0.5) / R.u)));
  assert.throws(() => NC.copPut(R, p, { shape: [2, p.h + 1, p.w], data: new Float32Array(2 * n + 2 * p.w) }));
});

test('ملف npy بالصيغتين 1 و2', () => {
  const mk = (v, descr) => {
    const vals = [1.5, -2, 3.25, 4, 5, 6], o = v === 1 ? 10 : 12;
    let h = "{'descr': '" + descr + "', 'fortran_order': False, 'shape': (2, 3), }";
    h += ' '.repeat(63 - (o + h.length) % 64) + '\n';
    const u = new Uint8Array(o + h.length + 24), dv = new DataView(u.buffer);
    u.set([0x93, 78, 85, 77, 80, 89, v, 0]);
    if (v === 1) dv.setUint16(8, h.length, true); else dv.setUint32(8, h.length, true);
    u.set(new TextEncoder().encode(h), o);
    vals.forEach((x, i) => dv.setFloat32(o + h.length + 4 * i, x, true));
    return u;
  };
  for (const v of [1, 2]) { const a = NC.parseNpy(mk(v, '<f4')); assert.deepEqual(a.shape, [2, 3]); assert.deepEqual(Array.from(a.data), [1.5, -2, 3.25, 4, 5, 6]); }
  assert.throws(() => NC.parseNpy(mk(1, '<f8')));
  assert.throws(() => NC.parseNpy(mk(1, '<f4').subarray(0, 60)));
  assert.throws(() => NC.parseNpy(new Uint8Array(20)));
});

test('الفرق بين نموذجين والمنخفضات المؤكدة', () => {
  const d = NC.demDiff(Float32Array.from([10, 12, NaN, 14]), Float32Array.from([9, 10, 5, 11]));
  assert.equal(d.n, 3); assert.ok(Math.abs(d.mean - 2) < 1e-9 && Math.abs(d.sd - Math.sqrt(2 / 3)) < 1e-9);
  const N = 20, depth = new Float32Array(N * N); depth[5 * N + 7] = 1.5;
  const comps = [{ x: 9.5, y: 6.5 }, { x: 15.5, y: 15.5 }];
  assert.equal(NC.markConfirmed(comps, depth, N, 2), 1);
  assert.ok(comps[0].confirmed && !comps[1].confirmed);
  assert.equal(NC.markConfirmed(comps, depth, N, 1), 0);
});

test('sampleDEM من دالة ارتفاع بدل صورة البلاطات', () => {
  const box = NC.squareBox({ lat: 33.3, lng: 36.2 }, 1000, 15), N = 8, E = NC.sampleDEM({ at: (lat, lng) => 100 * lat + lng }, box, N);
  for (const [i, j] of [[0, 0], [7, 3], [4, 7]]) {
    const ll = NC.unproject(box.x0 + (i + 0.5) / N * (box.x1 - box.x0), box.y0 + (j + 0.5) / N * (box.y1 - box.y0), box.z);
    assert.ok(Math.abs(E[j * N + i] - (100 * ll.lat + ll.lng)) < 1e-3);
  }
});

test('Wayback: ترتيب الإصدارات من الأحدث وتحويل قالب البلاطات', () => {
  const it = (d, r) => ({ itemTitle: 'World Imagery (Wayback ' + d + ')', itemURL: 'https://x/tile/' + r + '/{level}/{row}/{col}', metadataLayerUrl: 'https://m/' + r, itemID: 'a', metadataLayerItemID: 'b', layerIdentifier: 'c' });
  const R = NC.wbReleases({ 10: it('2014-02-20', 10), 500: it('2020-01-08', 500), 12718: it('2026-12-17', 12718), bad: it('2021-01-01', 1), 7: { itemTitle: 'بلا تاريخ', itemURL: 'u', metadataLayerUrl: 'm' } });
  assert.deepEqual(R.map(r => r.rel), [12718, 500, 10]);
  assert.equal(R[0].url, 'https://x/tile/12718/{z}/{y}/{x}');
  assert.equal(R[1].date, '2020-01-08');
});

test('Wayback: الإصدارات التي تغيّرت صورتها في البلاطة، بطريقة tilemap', async () => {
  const rels = [9, 8, 7, 6, 5, 4, 3, 2, 1].map(r => ({ rel: r, date: '2020-01-0' + r }));
  // الصورة تغيّرت في 8 و6 و5 (بحجم 6 نفسه فهي نسخة واحدة) و3، ولا صورة قبل 3
  const change = { 8: 800, 6: 600, 5: 600, 3: 300 }, asked = [];
  const tilemap = async r => {
    asked.push(r);
    const c = Object.keys(change).map(Number).filter(x => x <= r).sort((a, b) => b - a)[0];
    return c ? { data: [1], select: [c], size: [change[c]] } : { data: [0] };
  };
  const out = await NC.wbChanges(rels, tilemap);
  assert.deepEqual(out.map(o => o.rel), [8, 5, 3]); // من الحجمين المتساويين يبقى الأقدم، كما في مكتبة Esri
  assert.deepEqual(asked, [9, 7, 5, 4, 2]);
  assert.deepEqual((await NC.wbChanges(rels, async () => null)).length, 0);
  // رد يشير إلى إصدار أحدث من المسؤول عنه لا يدخل في حلقة
  assert.equal((await NC.wbChanges(rels, async r => ({ data: [1], select: [9], size: [1] }))).length, 1);
});

test('Wayback: رابط تاريخ الالتقاط وقراءة رده', () => {
  const u = NC.wbMetaUrl('https://m/S', 17, 33.5, 36.25);
  assert.ok(u.startsWith('https://m/S/6/query?') && u.includes('SRC_DATE2') && decodeURIComponent(u).includes('"x":36.25,"y":33.5'));
  assert.ok(NC.wbMetaUrl('https://m/S', 5, 0, 0).startsWith('https://m/S/13/') && NC.wbMetaUrl('https://m/S', 24, 0, 0).startsWith('https://m/S/0/'));
  const a = NC.wbMetaParse({ features: [{ attributes: { SRC_DATE2: Date.UTC(2023, 4, 14), NICE_DESC: 'Maxar', SRC_DESC: 'WV03', SAMP_RES: 0.5, SRC_ACC: 5 } }] });
  assert.deepEqual(a, { date: '2023-05-14', provider: 'Maxar', sensor: 'WV03', res: 0.5, acc: 5 });
  assert.equal(NC.wbMetaParse({ features: [{ attributes: { SRC_DATE2: 20190702 } }] }).date, '2019-07-02');
  assert.equal(NC.wbMetaParse({ features: [] }), null);
});

test('Sentinel-2: أحدث تاريخ ثم أصفى تاريخ في كل شهر', () => {
  const f = (id, d, c) => ({ id, bbox: [0, 0, 1, 1], properties: { datetime: d + 'T08:00:00Z', 'eo:cloud_cover': c } });
  const st = NC.s2Stops([f('a', '2026-12-25', 9), f('b', '2026-12-25', 2), f('c', '2026-12-20', 0), f('d', '2026-12-10', 5), f('e', '2026-11-30', 7), f('g', '2026-11-05', 3), f('h', '2026-10-01', 1)], 4);
  assert.deepEqual(st.map(s => s.date), ['2026-12-25', '2026-12-20', '2026-11-05', '2026-10-01']);
  assert.equal(st[0].items.length, 2); assert.equal(st[0].cloud, 9);
  assert.deepEqual(NC.s2Stops([], 5), []);
});

test('سيرفر 2: الفلاتر الأساسية على شبكات معروفة', () => {
  // Median Difference على شبكة ثابتة = 0، والوسيط نفسه = الثابت؛ وذاكرة الوسيط لا تغيّر النتيجة
  const G = 15, C = new Float64Array(G * G).fill(4), o = new Float64Array(G * G);
  assert.ok(NC.akMedDiff(C, G, 3, o, null).every(v => v === 0));
  assert.ok(NC.akMedDiff(C, G, 3, o, null, true).every(v => v === 4));
  const rnd = NC.seededRandom(3), R0 = Float64Array.from({ length: G * G }, () => rnd());
  let a = Float64Array.from(R0), b = Float64Array.from(R0);
  const mem = new Int32Array(G * G).fill(-1), ta = new Float64Array(G * G), tb = new Float64Array(G * G);
  for (let p = 0; p < 30; p++) { NC.akMedDiff(a, G, 3, ta, mem); NC.akMedDiff(b, G, 3, tb, null); a = Float64Array.from(ta); b = Float64Array.from(tb); }
  assert.deepEqual(Array.from(a), Array.from(b));
  // Kirsch على درجة: غربها 0 وشرقها 1. العقدة الملاصقة غرباً 15، والملاصقة شرقاً 9، والبعيدة 0
  const S = Float64Array.from({ length: 81 }, (v, i) => (i % 9 >= 5 ? 1 : 0)), K = NC.akKirsch(S, 9);
  assert.equal(K[4 * 9 + 4], 15); assert.equal(K[4 * 9 + 5], 9); assert.equal(K[4 * 9 + 1], 0);
  // Frei-Chen على منحدر شرقي: العمود 1 + √2 والصف 0
  const X = Float64Array.from({ length: 81 }, (v, i) => i % 9);
  assert.ok(Math.abs(NC.akConv3(X, 9, NC.AK_FCOL)[40] - (1 + Math.SQRT2)) < 1e-12 && Math.abs(NC.akConv3(X, 9, NC.AK_FROW)[40]) < 1e-12);
  // Lower Quartile 7 × 7 = القيمة 13 من 49 (الترتيب 12 من 0)، والتباين مقسوم على n
  assert.equal(NC.akOrder(Float64Array.from({ length: 49 }, (v, i) => 48 - i), 7, 3, 0.25)[24], 12);
  assert.equal(NC.akMoment(Float64Array.from({ length: 25 }, (v, i) => i), 5, 2, false)[12], 52);
  assert.ok(Math.abs(NC.akMoment(Float64Array.from({ length: 25 }, (v, i) => i), 5, 2, true)[12] - Math.sqrt(52)) < 1e-12);
});

test('سيرفر 2: المشغّل على دفعات يطابق السلسلة، والقراءتان تختلفان', () => {
  const G = 31, rnd = NC.seededRandom(11), Z = Float64Array.from({ length: G * G }, (v, i) => 100 + (i % G) * 0.2 + rnd());
  for (const seq of [false, true]) {
    const R = NC.akinciRunner(Z, G, 10, seq);
    let n = 0; while (!R.run(0)) n++;
    assert.ok(n > 3 && R.done === R.total && R.out.length === 3, 'دفعات ' + seq);
    const C = NC.akinciChain(Z, G, 10, seq);
    for (let k = 0; k < 3; k++) assert.deepEqual(Array.from(R.out[k]), Array.from(C[k]));
  }
  assert.equal(NC.AK_STEPS.length, 12); assert.equal(NC.AK_STEPS.reduce((s, t) => s + (t.md || 1), 0), 1369);
  const flat = NC.akinciChain(new Float64Array(G * G).fill(50), G, 10);
  assert.ok(flat.every(S => S.every(v => v === 0)), 'شبكة مستوية تعطي صفراً في المراحل الثلاث');
  // الضجيج ثابت البذرة، ومتوسطه قرب 0 وانحرافه قرب σ
  const j1 = NC.akJitter(new Float64Array(20000), 0.5, 4), j2 = NC.akJitter(new Float64Array(20000), 0.5, 4);
  assert.deepEqual(Array.from(j1.slice(0, 50)), Array.from(j2.slice(0, 50)));
  const m = j1.reduce((s, v) => s + v, 0) / j1.length, sd = Math.sqrt(j1.reduce((s, v) => s + (v - m) ** 2, 0) / j1.length);
  assert.ok(Math.abs(m) < 0.02 && Math.abs(sd - 0.5) < 0.02);
  assert.equal(NC.akinciStable(Z, Z, 0.95), 1);
});

test('سيرفر 2: الأشكال وفحص Track Cursor والمقطع العرضي وشروط الدليل', () => {
  const G = 60, rnd = NC.seededRandom(5), base = () => Float64Array.from({ length: G * G }, () => rnd() * 0.01);
  const blob = (A, cx, cy, r, v) => { for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) A[y * G + x] = v; return A; };
  const s3 = blob(base(), 20, 30, 3, 10), s1 = blob(base(), 20, 30, 3, 5), s2 = blob(base(), 45, 10, 3, 5);
  const { shapes } = NC.akinciShapes([s1, s2, s3], G, 0.95, 4);
  assert.equal(shapes.length, 1);
  const sh = shapes[0];
  assert.ok(Math.abs(sh.cx - 20) < 1e-9 && Math.abs(sh.cy - 30) < 1e-9 && sh.n === 49 && sh.z === 10 && sh.sign === 1);
  assert.equal(sh.in1, 1); assert.equal(sh.in2, 0);
  // حفرة مربعة عمقها 3 م وعرضها 7 عقد (h = 1 م) في أرض مستوية
  const Z = blob(new Float64Array(G * G).fill(100), 20, 30, 3, 97), pr = NC.akinciProfile(Z, G, 1, sh);
  assert.ok(pr.ok && pr.low && Math.abs(pr.rel - 3) < 1e-9 && pr.wid === 7 && pr.flat === 0 && pr.rim === 0);
  assert.ok(Math.max(pr.SL, pr.SR) > 100 && pr.sym < 1e-9);
  const ck = k => NC.akinciChecks(Object.assign({}, sh, { in2: 1 }), pr, true, 2).find(c => c.k === k).ok;
  assert.ok(ck('same') && ck('lw') && ck('dep') && ck('noise') && ck('edge') && ck('flat') && ck('wd') && !ck('rim'));
  assert.ok(!NC.akinciChecks(sh, pr, true, 2).find(c => c.k === 'same').ok, 'الشكل غائب عن المرحلة 2');
  assert.ok(!NC.akinciChecks(sh, pr, true, 5).find(c => c.k === 'noise').ok, 'عمق 3 م تحت ضجيج 5 م');
  assert.equal(NC.akinciChecks(sh, pr, false, 0).length, 3, 'Z ليس ارتفاعاً: لا شروط عمق');
  assert.equal(sh.core.kind, 'rect'); assert.ok(ck('core'));
  // خندق طويل: الطول أكثر من 4 أمثال العرض، فهو طريق أو مجرى لا هدف
  const T = base(); for (let x = 5; x < 55; x++) for (let y = 29; y <= 31; y++) T[y * G + x] = 10;
  const tr = NC.akinciShapes([T, T, T], G, 0.95, 4).shapes[0];
  assert.ok(tr.len / tr.wid > 4 && Math.abs(Math.sin(tr.ang)) < 1e-9);
  assert.ok(!NC.akinciChecks(tr, { ok: false }, false, 0).find(c => c.k === 'lw').ok);
  assert.equal(tr.core.kind, 'long');
});

test('سيرفر 2: صنف قلب الشكل (مستطيل على المحاور أو مائل، دائري، بيضوي) والأشكال على حافة الشبكة', () => {
  const G = 80, rnd = NC.seededRandom(9), base = () => Float64Array.from({ length: G * G }, () => rnd() * 0.01);
  const one = paint => { const S = base(); for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) if (paint(x - 40, y - 40)) S[y * G + x] = 10; return NC.akinciShapes([S, S, S], G, 0.95, 4); };
  const rot = (a, f) => (dx, dy) => f(dx * Math.cos(a) + dy * Math.sin(a), dy * Math.cos(a) - dx * Math.sin(a));
  const k = f => one(f).shapes[0].core;
  assert.equal(k((x, y) => Math.abs(x) <= 6 && Math.abs(y) <= 3).kind, 'rect');
  const t = k(rot(Math.PI / 6, (u, v) => Math.abs(u) <= 10 && Math.abs(v) <= 5));
  assert.equal(t.kind, 'tilt'); assert.ok(Math.abs(t.th - 30) <= 2 || Math.abs(t.th - 60) <= 2, 'زاوية المستطيل ' + t.th);
  const d = k((x, y) => x * x + y * y <= 36);
  assert.equal(d.kind, 'round'); assert.ok(d.R < 0.85 && d.E > 0.95 && d.ar < 1.1);
  assert.equal(k(rot(0.4, (u, v) => (u / 12) ** 2 + (v / 5) ** 2 <= 1)).kind, 'oval');
  assert.equal(k((x, y) => (x * x + y * y <= 64) && !(x > 0 && Math.abs(y) < 5)).kind, 'irr');
  // شكل على حافة الشبكة لا يُعدّ، ويُحصى حتى يُنبَّه أن المسح لا يغطي الهدف كله
  const S = new Float64Array(G * G); for (let y = 30; y < 40; y++) for (let x = 0; x < 6; x++) S[y * G + x] = 10;
  const r = NC.akinciShapes([S, S, S], G, 0.95, 4);
  assert.equal(r.shapes.length, 0); assert.equal(r.edge, 1);
});
