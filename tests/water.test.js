/* اختبارات v2.3: الكريغنغ والتحقق المتقاطع، ومؤشر الرطوبة TWI، وحوض التصريف ومنحنى سعة السد والجريان.
   القيم المرجعية للكريغنغ من PyKrige (gen_kriging.py)، والبقية حالات لها حل تحليلي معروف. التشغيل من مجلد المشروع: node --test */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const NC = require('../core.js');
const K = require('./kriging_reference.json');

const rel = (a, b) => Math.abs(a - b) / Math.abs(b);
const grid = (G, f) => { const Z = new Float32Array(G * G); for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) Z[y * G + x] = f(x, y); return Z; };

test('الكريغنغ العادي يطابق PyKrige (التقدير والانحراف المعياري) للنماذج الكروي والأسي والخطي والقوة', () => {
  const name = { spherical: 'sph', exponential: 'exp', linear: 'lin' };
  assert.deepEqual(K.cases.map(c => c.model), ['spherical', 'exponential', 'linear', 'power']);
  for (const c of K.cases) {
    const m = c.model === 'linear' ? { model: 'lin', c0: c.params.nugget, c: c.params.slope }
      : c.model === 'power' ? { model: 'pow', c0: c.params.nugget, c: c.params.scale, p: c.params.exponent }
        : { model: name[c.model], c0: c.params.nugget, c: c.params.psill, a: c.params.range };
    const out = NC.krigePoints(K.points, m, K.targets, K.points.length);
    out.forEach((o, i) => {
      assert.ok(Math.abs(o[0] - c.z[i]) < 1e-9, c.model + ' التقدير عند الهدف ' + i + ': ' + o[0] + ' ≠ ' + c.z[i]);
      assert.ok(Math.abs(o[1] - c.sigma[i]) < 1e-6, c.model + ' σ عند الهدف ' + i + ': ' + o[1] + ' ≠ ' + c.sigma[i]);
    });
  }
});

test('الكريغنغ: الشبكة تمر بالقراءات تماماً، وتدمج القراءات المكررة، وتزيد σ بالابتعاد عنها', () => {
  const pts = [{ x: 2, y: 2, v: 5 }, { x: 8, y: 3, v: 7 }, { x: 5, y: 8, v: 4 }, { x: 1, y: 9, v: 6 }, { x: 9, y: 9, v: 3 }, { x: 5, y: 8, v: 6 }];
  const vgm = { model: 'sph', c0: 0, c: 2, a: 8 }, G = 11, r = NC.krigeGrid(pts, G, vgm, 16);
  assert.equal(r.n, 5, 'قراءتان في الموقع نفسه تصيران واحدة');
  assert.equal(r.Z[2 * G + 2], 5); assert.equal(r.S[2 * G + 2], 0);
  assert.equal(r.Z[8 * G + 5], 5, 'متوسط القراءتين المكررتين');
  assert.ok(r.S[5 * G + 5] > 0 && r.S[0] > r.S[1 * G + 1], 'σ أكبر بعيداً عن القراءات');
  assert.equal(r.fallback, 0);
  const z = r.Z.filter(v => !Number.isFinite(v));
  assert.equal(z.length, 0, 'لا قيم مفقودة');
});

test('مطابقة المتغير: تستعيد النموذج ومعاملاته من متغير تجريبي معروف', () => {
  for (const truth of [{ model: 'sph', c0: 0.3, c: 2, a: 15 }, { model: 'exp', c0: 0.1, c: 1.5, a: 20 }]) {
    const bins = Array.from({ length: 15 }, (_, k) => { const h = (k + 0.5) * 2; return { h, g: NC.vgmAt(truth, h), n: 50 }; });
    const f = NC.fitVariogram({ bins, maxLag: 30, variance: 2.3 });
    assert.equal(f.model, truth.model);
    assert.ok(rel(f.a, truth.a) < 0.05, 'المدى ' + f.a);
    assert.ok(Math.abs(f.c0 - truth.c0) < 0.08 && rel(f.c, truth.c) < 0.06, 'c0 ' + f.c0 + ' c ' + f.c);
  }
  // نموذج القوة: يُختار للتباين المتسارع (قراءات باتجاه عام) ويُستعاد أسه، والخطي يبقى خطياً (حالة p = 1 عند التساوي)
  for (const truth of [{ model: 'pow', c0: 0.2, c: 0.05, p: 1.5 }, { model: 'pow', c0: 0, c: 0.4, p: 0.6 }, { model: 'lin', c0: 0.1, c: 0.3 }]) {
    const bins = Array.from({ length: 15 }, (_, k) => { const h = (k + 0.5) * 2; return { h, g: NC.vgmAt(truth, h), n: 50 }; });
    const f = NC.fitVariogram({ bins, maxLag: 30, variance: 2.3 });
    assert.equal(f.model, truth.model, 'النموذج المختار ' + f.model + ' (p = ' + f.p + ')');
    if (truth.model === 'pow') assert.ok(Math.abs(f.p - truth.p) < 1e-9, 'الأس ' + f.p);
    assert.ok(Math.abs(f.c0 - truth.c0) < 1e-6 && rel(f.c, truth.c) < 1e-6, 'c0 ' + f.c0 + ' c ' + f.c);
  }
  const few = NC.fitVariogram({ bins: [{ h: 1, g: 1, n: 2 }], maxLag: 10, variance: 4 });
  assert.equal(few.model, 'lin', 'أقل من 3 فئات: نموذج خطي افتراضي');
  const V = NC.variogram(K.points);
  assert.ok(V.bins.length >= 10 && V.bins.every(b => b.g >= 0 && b.n > 0) && Math.abs(V.maxLag - 34.5) < 2);
});

test('التحقق المتقاطع (LOOCV) للكريغنغ وIDW', () => {
  const vgm = { model: 'sph', c0: 0.3, c: 2, a: 15 }, std = Math.sqrt(NC.variogram(K.points).variance);
  const ck = NC.crossValidate(K.points, 'krig', { vgm }), ci = NC.crossValidate(K.points, 'idw');
  for (const c of [ck, ci]) {
    assert.equal(c.n, K.points.length);
    assert.ok(c.rmse > 0 && c.rmse < std, 'RMSE ' + c.rmse + ' أقل من الانحراف المعياري للقراءات ' + std);
    assert.ok(c.mae <= c.rmse && Math.abs(c.me) < c.rmse && c.r > 0.5);
  }
  // التقدير نفسه الذي ترسمه الشبكة: قراءة واحدة تُترك وتُقدَّر من البقية
  const i = 7, rest = K.points.filter((_, j) => j !== i), p = K.points[i];
  const z = NC.krigePoints(rest, vgm, [[p.x, p.y]], 16)[0][0];
  assert.ok(Math.abs(ck.res.find(r => r.i === i).est - z) < 1e-9);
  assert.equal(NC.crossValidate(K.points.slice(0, 3), 'idw'), null, 'أقل من 4 قراءات');
});

test('TWI على مستوٍ مائل يطابق الحل التحليلي ln((r+1)·h ÷ s)، وهو أعلى في بطن الوادي', () => {
  const G = 60, h = 10, s = 0.05, T = NC.twiGrid(grid(G, (x, y) => 500 - s * h * y), G, h);
  for (let y = 2; y < 50; y += 3) for (let x = 20; x < 40; x += 3) assert.ok(Math.abs(T[y * G + x] - Math.log((y + 1) * h / s)) < 1e-4, 'عند ' + x + ',' + y);
  const V = NC.twiGrid(grid(G, (x, y) => 500 - 0.05 * h * y + 0.1 * h * Math.abs(x - 30)), G, h);
  assert.ok(V[40 * G + 30] > V[40 * G + 20] + 2, 'بطن الوادي أرطب من سفحه');
});

test('حوض مغلق: المساحة وأطول مسار ورتبة Strahler وزمن التركيز مطابقة للحل التحليلي', () => {
  // وادٍ على المحور x0 يصب نحو y الأصغر، وخط تقسيم المياه عند y = 30.5؛ الحوض هو المثلث y − |x − x0| ≥ yo
  const G = 64, h = 10, x0 = 32, yo = 10;
  const Z = grid(G, (x, y) => 600 - 0.10 * h * Math.abs(y - 30.5) + 0.12 * h * Math.abs(x - x0));
  const B = NC.basinAnalysis(Z, G, h, x0, yo, { streamArea: 500, minCells: 5 });
  assert.equal(B.n, 441); assert.equal(B.area, 44100);
  assert.equal(B.touchesEdge, false);
  assert.ok(Math.abs(B.L - 20 * Math.SQRT2 * h) < 1e-9, 'أطول مسار: 20 خطوة قطرية');
  assert.equal(B.order, 2, 'مجريان من الرتبة 1 يلتقيان');
  assert.ok(Math.abs(B.drop - (Z[B.far.y * G + B.far.x] - Z[yo * G + x0])) < 1e-9);
  assert.ok(Math.abs(B.tc - 0.0195 * Math.pow(B.L, 0.77) * Math.pow(B.S, -0.385)) < 1e-9);
  assert.ok(B.ring.length > 40 && B.perimeter > 0 && B.kc > 1, 'حدود مغلقة ومعامل تماسك أكبر من 1');
  const pathEnd = B.path[B.path.length - 1];
  assert.deepEqual(pathEnd, [x0, yo]);
  // الالتقاط: نقطة على السفح تنتقل إلى بطن الوادي
  const S = NC.basinAnalysis(Z, G, h, x0 + 2, yo, { snap: 3 });
  assert.equal(S.snapped, true); assert.equal(S.outlet.x, x0);
});

test('حوض يبلغ حافة البيانات يُعلَّم مقطوعاً (مساحته حد أدنى)', () => {
  const G = 64, h = 10, Z = grid(G, (x, y) => 600 + 0.1 * h * y + 0.12 * h * Math.abs(x - 32));
  assert.equal(NC.basinAnalysis(Z, G, h, 32, 10).touchesEdge, true);
  const { dir } = NC.basinAnalysis(Z, G, h, 32, 10);
  assert.equal(NC.upstreamTouchesEdge(dir, G, 10 * G + 32), true);
});

test('منحنى سعة السد في وادٍ مثلثي: طول السد والمساحة والحجم قريبة من الحل التحليلي', () => {
  // z = s2·|x − x0| + s·(y − yo): طول السد 2H ÷ s2، والمساحة H² ÷ (s·s2)، والحجم H³ ÷ (3·s·s2)
  const G = 161, h = 5, x0 = 80, yo = 20, s = 0.02, s2 = 0.15, Z = grid(G, (x, y) => 400 + s * h * (y - yo) + s2 * h * Math.abs(x - x0));
  const B = NC.basinAnalysis(Z, G, h, x0, yo);
  const R = NC.reservoirCurve(Z, G, h, B, [2, 3, 5]);
  assert.equal(R.rows.length, 3);
  for (const r of R.rows) {
    assert.ok(Math.abs(r.crest - 2 * r.H / s2) < 1e-6, 'طول السد عند H = ' + r.H);
    assert.ok(rel(r.area, r.H ** 2 / (s * s2)) < 0.06, 'المساحة عند H = ' + r.H + ': ' + r.area);
    assert.ok(rel(r.volume, r.H ** 3 / (3 * s * s2)) < 0.05, 'الحجم عند H = ' + r.H + ': ' + r.volume);
    assert.equal(r.spill, null);
  }
  assert.ok(Math.abs(R.dir[1] + 1) < 1e-9, 'المجرى نحو y الأصغر');
  // سهل مائل بلا جانبين: الماء لا يُحجز
  const Zp = grid(60, (x, y) => 400 + 0.1 * (y - 20)), Bp = NC.basinAnalysis(Zp, 60, 5, 30, 20);
  assert.equal(NC.reservoirCurve(Zp, 60, 5, Bp, [2]).rows[0].open, true);
});

test('الجريان: SCS-CN وKirpich والذروة بالقيم المحسوبة يدوياً', () => {
  const r = NC.scsRunoff(50, 80);
  assert.ok(Math.abs(r.S - 63.5) < 1e-9 && Math.abs(r.Ia - 12.7) < 1e-9 && Math.abs(r.Q - 37.3 ** 2 / 100.8) < 1e-9);
  assert.equal(NC.scsRunoff(10, 80).Q, 0, 'مطر أقل من الفاقد الأولي');
  assert.ok(Math.abs(NC.kirpichTc(1000, 0.05) - 0.0195 * Math.pow(1000, 0.77) * Math.pow(0.05, -0.385)) < 1e-12);
  assert.ok(Math.abs(NC.scsPeak(2, 13.8, 30) - 0.208 * 2 * 13.8 / (0.6665 * 0.5)) < 1e-9);
  assert.equal(NC.scsPeak(1, 10, 2), NC.scsPeak(1, 10, 6), 'زمن التركيز لا يقل عن 6 دقائق');
});

test('KML: خطوط ومضلعات بألوان وسماكة، وعدة خطوط في عنصر واحد', () => {
  const pts = [{ lat: 33.5, lng: 36.2 }, { lat: 33.51, lng: 36.21 }, { lat: 33.52, lng: 36.2 }];
  const kml = NC.buildKML({ name: 'حوض', lines: [
    { name: 'حدود الحوض', points: pts, closed: true, style: { line: 'ff00d1ff', width: 3, poly: '33f7ab4d' }, description: 'المساحة 2.1 كم²' },
    { name: 'مجاري الرتبة 2', parts: [pts.slice(0, 2), pts.slice(1)], style: { line: 'ffffc34d', width: 3 } },
    { name: 'قياس', points: pts }] });
  assert.ok(kml.includes('<Style><LineStyle><color>ff00d1ff</color><width>3</width></LineStyle><PolyStyle><color>33f7ab4d</color></PolyStyle></Style>'));
  assert.ok(kml.includes('<description>المساحة 2.1 كم²</description>'));
  assert.equal((kml.match(/<LineString>/g) || []).length, 3, 'خطان في MultiGeometry وخط عادي');
  assert.ok(kml.includes('<MultiGeometry>') && kml.includes('<PolyStyle><fill>0</fill></PolyStyle>'));
  assert.ok(kml.includes('<Placemark><name>قياس</name><LineString>'), 'الخط بلا نمط يبقى كما كان');
});

test('حجم ردم السد في وادٍ مثلثي يطابق التكامل التحليلي، والنسبة ماء:ردم منطقية', () => {
  // على المحور: d = D − s2·t حيث D = H + هامش الأمان، فالحجم = b·D²/s2 + m·D³/(3·s2) مع m = up + down
  const G = 161, h = 5, x0 = 80, yo = 20, s = 0.02, s2 = 0.15, Z = grid(G, (x, y) => 400 + s * h * (y - yo) + s2 * h * Math.abs(x - x0));
  const B = NC.basinAnalysis(Z, G, h, x0, yo), R = NC.reservoirCurve(Z, G, h, B, [2, 5]);
  for (const r of R.rows) {
    const D = r.H + 1, exact = 3 * D * D / s2 + 5.5 * D ** 3 / (3 * s2);
    const V = NC.damFill(Z, G, h, r);
    assert.ok(rel(V, exact) < 0.01, 'H = ' + r.H + ': ' + V.toFixed(1) + ' مقابل ' + exact.toFixed(1));
    assert.ok(r.volume / V > 1, 'السد يحجز ماءً أكثر من ردمه في هذا الوادي');
  }
  const r0 = R.rows[0], V0 = NC.damFill(Z, G, h, r0, { freeboard: 0, crest: 0, up: 1, down: 1 });
  assert.ok(rel(V0, 2 * r0.H ** 3 / (3 * s2)) < 0.02, 'مقطع مثلثي بلا قمة ولا هامش (m = 2): ' + V0);
});

test('ردم السد يبقى محدوداً حين تنخفض الأرض خلف حافة الوادي (الحالة التي ظهرت على سفح حقيقي)', () => {
  // وادٍ مثلثي جانباه يرتفعان 7.5 م حتى حافة ثم ينحدران بشدة: قمة السد (المنسوب + 1 م) أعلى من الحافة
  const G = 161, h = 5, x0 = 80, yo = 20, s = 0.02, s2 = 0.15, Rw = 10;
  const Z = grid(G, (x, y) => { const d = Math.abs(x - x0); return 400 + s * h * (y - yo) + (d <= Rw ? s2 * h * d : s2 * h * Rw - 0.5 * h * (d - Rw)); });
  const B = NC.basinAnalysis(Z, G, h, x0, yo), r = NC.reservoirCurve(Z, G, h, B, [7]).rows[0];
  assert.ok(r.crest != null && !r.open, 'السد يُغلق الوادي عند 7 م');
  const V = NC.damFill(Z, G, h, r), D = 8, exact = 3 * D * D / s2 + 5.5 * D ** 3 / (3 * s2);
  assert.ok(V > 0 && V < 1.2 * exact, 'الردم ' + V.toFixed(0) + ' م³ لا يتجاوز كثيراً قيمة الوادي المثلثي ' + exact.toFixed(0));
});

test('فيضان من سرج: يُكتشف حين يعلو المنسوب السرج بين واديين، ولا يُعلَّم تحته', () => {
  // واديان متوازيان (x = 50 وx = 110) بينهما حافة ارتفاعها 22.5 م، فيها سرج عند y = 60 يعلو قاع الوادي هناك 4.5 م
  const G = 161, h = 5, s = 0.02, s2 = 0.15, yo = 20;
  // ممر عرضي في الحافة: ارتفاعها بين الواديين ينخفض إلى 20% حول y = 60
  const Z = grid(G, (x, y) => 400 + s * h * (y - yo) + s2 * h * Math.min(Math.abs(x - 50), Math.abs(x - 110)) * (x > 50 && x < 110 ? 1 - 0.8 * Math.exp(-((y - 60) ** 2) / 72) : 1));
  const B = NC.basinAnalysis(Z, G, h, 50, yo);
  const R = NC.reservoirCurve(Z, G, h, B, [5, 7, 12]);
  assert.equal(R.rows[0].spill, null, '5 م: البحيرة تحت السرج');
  assert.equal(R.rows[1].spill, null, '7 م: ما زالت تحت السرج (408.5 م)');
  assert.equal(R.rows[2].spill, 'saddle', '12 م: الماء يعبر السرج إلى الوادي الثاني');
});

test('محور السد في وادٍ مائل 30° عن الشبكة يعبره عمودياً (أقصر عبور)', () => {
  const G = 161, h = 5, x0 = 80, yo = 30, s = 0.02, s2 = 0.15, f = 30 * Math.PI / 180;
  const Z = grid(G, (x, y) => { const al = (x - x0) * Math.sin(f) + (y - yo) * Math.cos(f), ac = (x - x0) * Math.cos(f) - (y - yo) * Math.sin(f); return 400 + s * h * al + s2 * h * Math.abs(ac); });
  const B = NC.basinAnalysis(Z, G, h, x0, yo), R = NC.reservoirCurve(Z, G, h, B, [3, 5]);
  for (const r of R.rows) assert.ok(rel(r.crest, 2 * r.H / s2) < 0.02, 'H = ' + r.H + ': طول السد ' + r.crest.toFixed(1) + ' مقابل ' + (2 * r.H / s2).toFixed(1));
});

test('وادٍ جانبي يلتقي بالمجرى بعد محور السد: يمتد السد عبره ولا يُعدّ فيضاناً من سرج', () => {
  // واديان (x = 80 وx = 105) بينهما حافة ارتفاعها 9.4 م تنتهي قبل y = 22، فيلتقيان تحت محور السد (y = 30)
  const G = 161, h = 5, s = 0.02, s2 = 0.15, yo = 30;
  const Z = grid(G, (x, y) => {
    const f = Math.min(1, Math.max(0, (y - 22) / 6));
    const D = x < 80 ? 80 - x : x > 105 ? x - 105 : f * Math.min(x - 80, 105 - x);
    return 400 + s * h * (y - yo) + s2 * h * D;
  });
  const B = NC.basinAnalysis(Z, G, h, 80, yo), R = NC.reservoirCurve(Z, G, h, B, [5, 12]);
  const [r5, r12] = R.rows;
  assert.equal(r5.spill, null); assert.ok(rel(r5.crest, 2 * 5 / s2) < 0.03, 'سد 5 م يعبر الوادي الأول وحده');
  assert.equal(r12.spill, null, 'ماء الوادي الجانبي يصل الجدار نفسه فهو محجوز خلف السد');
  assert.ok(r12.crest > 250, 'سد 12 م يعبر الواديين معاً (' + r12.crest.toFixed(0) + ' م)');
  // الوادي الجانبي خارج قناع الحوض لكنه داخل البحيرة
  let side = 0; for (let i = 0; i < G * G; i++) if (r12.mask[i] && !B.mask[i]) side++;
  assert.ok(side > 100, 'البحيرة تمتد في الوادي الجانبي (' + side + ' عقدة)');
});

test('التقاط المصب: أكبر تجمع ضمن نصف القطر، أو أقرب مجرى يبلغ minArea (من طبقة الجريان)', () => {
  // مجريان متوازيان: A عند x = 80 بطول الشبكة (كبير)، وB عند x = 86 يبدأ تحت y = 60 (أصغر)، بينهما حافة عند x = 83
  const G = 161, h = 5, s = 0.02, s2 = 0.15;
  const Z = grid(G, (x, y) => 400 + s * h * y + s2 * h * (y < 60 ? Math.min(Math.abs(x - 80), Math.abs(x - 86)) : Math.abs(x - 80)));
  const b0 = NC.basinAnalysis(Z, G, h, 86, 20, { snap: 0 });
  const bMax = NC.basinAnalysis(Z, G, h, 86, 20, { snap: 10 });
  assert.equal(bMax.outlet.x, 80, 'بلا minArea: أكبر تجمع ضمن 10 عقد هو المجرى A');
  assert.ok(bMax.area > 3 * b0.area);
  const bNear = NC.basinAnalysis(Z, G, h, 86, 20, { snap: 10, minArea: 0.9 * b0.area });
  assert.deepEqual([bNear.outlet.x, bNear.outlet.y, bNear.area], [86, 20, b0.area], 'المجرى B نفسه يبلغ minArea فهو الأقرب');
  const mid = (b0.area + bMax.area) / 2, bMid = NC.basinAnalysis(Z, G, h, 86, 20, { snap: 10, minArea: mid });
  assert.ok(bMid.outlet.x === 80 && bMid.area >= mid, 'minArea أكبر من B: أقرب نقطة على A تبلغه');
});

test('طبقة الجريان: فرق الارتفاع وأدنى منسوب داخل المربع (لتنبيهي الأرض المنبسطة والبحر)', () => {
  // مستوٍ يميل نحو الغرب، نصفه تحت الصفر: المربع الداخلي x, y من 16 إلى 47
  const M = 64, off = 16, N = 32, st = NC.layerWater(grid(M, (x, y) => -5 + 0.1 * x + 0.01 * y), M, off, N, 10).stats;
  assert.ok(Math.abs(st.zmin - -3.24) < 1e-4, st.zmin);
  assert.ok(Math.abs(st.relief - 3.41) < 1e-4, st.relief);
  assert.equal(st.outlet.x, 0.5, 'المصب على الحافة الغربية المنخفضة');
});

test('المنخفضات المغلقة: وعاء مكافئ يطابق العمق والمساحة التحليليين، والسطح المائل بلا منخفضات', () => {
  // وعاء z = 100 − d0·(1 − r²/R²) في سطح مستوٍ: المنسوب 100، والوعاء المعروض حيث العمق > 0.25 م أي r < R·√(1 − 0.25/d0)
  const G = 101, h = 5, R = 30, d0 = 6, bowl = (x, y) => { const r2 = ((x - 50) ** 2 + (y - 50) ** 2) / (R * R); return r2 < 1 ? d0 * (1 - r2) : 0; };
  const r = NC.depressions(grid(G, (x, y) => 100 - bowl(x, y)), G, 0, G, h, 2, 10000);
  assert.equal(r.comps.length, 1);
  const c = r.comps[0], A = Math.PI * (R * h) ** 2 * (1 - 0.25 / d0);
  assert.ok(Math.abs(c.depth - d0) < 1e-4 && c.x === 50.5 && c.y === 50.5, 'أعمق نقطة في المركز');
  assert.ok(rel(c.area, A) < 0.03, 'المساحة ' + c.area + ' ≈ ' + A.toFixed(0));
  assert.equal(c.edge, false);
  let worst = 0;
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const want = bowl(x, y) > 0.25 ? bowl(x, y) : 0;
    worst = Math.max(worst, Math.abs(r.depth[y * G + x] - want));
  }
  assert.ok(worst < 1e-4, 'شبكة العمق تساوي عمق الوعاء نفسه، وصفر خارجه: ' + worst);
  const t = NC.depressions(grid(G, (x, y) => 0.5 * x + 0.2 * y), G, 0, G, h, 2, 10000);
  assert.equal(t.comps.length, 0);
  assert.ok(t.depth.every(v => v === 0));
});

test('المنخفضات المغلقة: تُترك الضحلة والضيقة (ضجيج نموذج الارتفاع)، ويُعلَّم الوعاء البالغ حافة المربع', () => {
  const G = 101, h = 10, pit = (cx, cy, R, d0) => (x, y) => { const r2 = ((x - cx) ** 2 + (y - cy) ** 2) / (R * R); return r2 < 1 ? d0 * (1 - r2) : 0; };
  // عميق واسع (يُقبل)، وضحل عمقه 1.5 م، وضيق عمقه 8 م لكن لبّه (≥ 2 م) أقل من هكتار، ووعاء يبلغ العمود 1 قرب الحافة
  const a = pit(30, 50, 10, 6), b = pit(70, 50, 10, 1.5), n = pit(50, 20, 3, 8), e = pit(10, 85, 10, 6);
  const r = NC.depressions(grid(G, (x, y) => 100 - a(x, y) - b(x, y) - n(x, y) - e(x, y)), G, 0, G, h, 2, 10000);
  assert.deepEqual(r.comps.map(c => [c.x, c.y, c.edge]), [[30.5, 50.5, false], [10.5, 85.5, true]]);
  assert.ok(r.depth[50 * G + 70] === 0 && r.depth[20 * G + 50] === 0, 'الضحل والضيق ليسا في شبكة العمق');
});

test('المنخفضات المغلقة: حفرتان في وعاء ضحل واحد تبقيان منفصلتين وتتقاسمان مساحة الوعاء', () => {
  const G = 101, h = 10, cone = (cx, cy, R, d0) => (x, y) => { const r2 = ((x - cx) ** 2 + (y - cy) ** 2) / (R * R); return r2 < 1 ? d0 * (1 - r2) : 0; };
  const basin = cone(50, 50, 40, 1), p1 = cone(35, 50, 8, 5), p2 = cone(65, 50, 8, 4), D = (x, y) => basin(x, y) + p1(x, y) + p2(x, y);
  const r = NC.depressions(grid(G, (x, y) => 100 - D(x, y)), G, 0, G, h, 2, 10000);
  assert.equal(r.comps.length, 2);
  const [c1, c2] = r.comps;
  assert.ok(c1.x === 35.5 && c2.x === 65.5 && c1.depth > c2.depth, 'الأعمق أولاً');
  assert.ok(Math.abs(c1.depth - D(35, 50)) < 1e-4 && Math.abs(c2.depth - D(65, 50)) < 1e-4);
  let cells = 0;
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) if (D(x, y) > 0.25) cells++;
  assert.ok(Math.abs(c1.area + c2.area - cells * h * h) < 1e-6, 'مجموع المساحتين = الوعاء كله');
  assert.ok(Math.abs(c1.area - c2.area) < 0.05 * c1.area, 'الوعاء متناظر، فيُقسم بينهما عند خط تقسيم المياه بالتساوي تقريباً: ' + c1.area + ' و' + c2.area);
});
