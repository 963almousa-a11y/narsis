"""قيم مرجعية للكريغنغ العادي من PyKrige (تُشغَّل مرة واحدة وتُحفظ في kriging_reference.json).
pip install pykrige numpy  ثم  python tests/gen_kriging.py"""
import json, math, os
import numpy as np
from pykrige.ok import OrdinaryKriging

rng = np.random.default_rng(20261225)
n = 40
x = rng.uniform(0, 50, n); y = rng.uniform(0, 50, n)
v = 10 + 3 * np.sin(x / 9) + 2 * np.cos(y / 7) + rng.normal(0, 0.3, n)
targets = np.array([[2.5, 3.5], [25.0, 25.0], [49.0, 1.0], [13.3, 40.7], [37.1, 18.2], [60.0, 60.0], [-5.0, 20.0], [float(x[7]), float(y[7])]])
out = {'points': [{'x': float(a), 'y': float(b), 'v': float(c)} for a, b, c in zip(x, y, v)], 'targets': targets.tolist(), 'cases': []}
for model, params in [('spherical', {'psill': 2.0, 'range': 15.0, 'nugget': 0.3}), ('exponential', {'psill': 1.5, 'range': 22.0, 'nugget': 0.1}),
                      ('linear', {'slope': 0.12, 'nugget': 0.0}), ('power', {'scale': 0.05, 'exponent': 1.5, 'nugget': 0.1})]:
    ok = OrdinaryKriging(x, y, v, variogram_model=model, variogram_parameters=params, exact_values=True)
    z, ss = ok.execute('points', targets[:, 0], targets[:, 1])
    out['cases'].append({'model': model, 'params': params, 'z': [float(t) for t in z], 'sigma': [math.sqrt(max(float(t), 0)) for t in ss]})
with open(os.path.join(os.path.dirname(__file__), 'kriging_reference.json'), 'w') as f:
    json.dump(out, f)
print('ok', len(out['cases']))
