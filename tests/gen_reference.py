"""يولّد قيمًا مرجعية مستقلة لاختبارات محرك الحساب (core.js).
المراجع: pyproj (PROJ وGeographicLib) للإهليلج WGS84 وUTM، ومكتبة mgrs، وpygeomag لنموذج WMM2025.
التشغيل: pip install pyproj mgrs pygeomag  ثم  python3 tests/gen_reference.py
"""
import json, random, os
from pyproj import Geod, Proj
import mgrs as mgrslib
from pygeomag import GeoMag

random.seed(20261225)
geod = Geod(ellps="WGS84")
M = mgrslib.MGRS()
gm = GeoMag(coefficients_file="wmm/WMM_2025.COF")

def utm_zone(lat, lng):
    z = int((lng + 180) // 6) + 1
    if 56 <= lat < 64 and 3 <= lng < 12: z = 32
    if 72 <= lat < 84 and 0 <= lng < 42: z = 31 if lng < 9 else 33 if lng < 21 else 35 if lng < 33 else 37
    return max(1, min(60, z))

# نقاط: سوريا والمنطقة بكثافة، ثم العالم، ثم حالات حدّية (حدود النطاقات، خط الاستواء، النرويج وسفالبارد)
pts = [(random.uniform(32.3, 37.3), random.uniform(35.6, 42.4)) for _ in range(60)]
pts += [(random.uniform(-79.9, 83.9), random.uniform(-179.9, 179.9)) for _ in range(60)]
pts += [(33.5138, 36.2765), (36.2021, 37.1343), (35.9306, 36.6339), (34.7324, 36.7137), (0.0001, 36.0), (-0.0001, 36.0),
        (60.0, 5.5), (78.0, 15.0), (-33.8688, 151.2093), (51.4779, -0.0015), (35.0, 35.9999), (35.0, 36.0001)]

utm = []
for lat, lng in pts:
    z = utm_zone(lat, lng); south = lat < 0
    E, N = Proj(proj="utm", zone=z, ellps="WGS84", south=south)(lng, lat)
    utm.append({"lat": lat, "lng": lng, "zone": z, "south": south, "E": E, "N": N,
                "mgrs5": M.toMGRS(lat, lng, MGRSPrecision=5)})

geo = []
for lat, lng in pts[:60]:
    for d in (25, 100, 1000, 10000):
        az = random.uniform(0, 360)
        lng2, lat2, _ = geod.fwd(lng, lat, az, d)
        a12, a21, dist = geod.inv(lng, lat, lng2, lat2)
        geo.append({"a": [lat, lng], "b": [lat2, lng2], "dist": dist, "az": a12 % 360})

areas = []
for lat, lng in pts[:40]:
    for side in (20, 100, 500, 3000):
        n = random.randint(3, 9)
        ring = []
        for i in range(n):
            az = i * 360 / n + random.uniform(-15, 15)
            r = side * random.uniform(0.5, 1.0)
            x, y, _ = geod.fwd(lng, lat, az, r)
            ring.append([y, x])
        lons = [p[1] for p in ring]; lats = [p[0] for p in ring]
        area, perim = geod.polygon_area_perimeter(lons, lats)
        areas.append({"ring": ring, "area": abs(area), "perim": perim})

decl = []
for lat, lng in pts[:30] + [(33.5138, 36.2765), (0, 0), (-45, 170), (70, -100)]:
    for year in (2025.0, 2026.98, 2029.5):
        for alt in (0, 1.5):
            r = gm.calculate(glat=lat, glon=lng, alt=alt, time=year)
            decl.append({"lat": lat, "lng": lng, "alt": alt, "year": year, "D": r.d})

out = {"generated_by": "tests/gen_reference.py", "utm": utm, "geodesic": geo, "areas": areas, "declination": decl}
path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "reference.json")
with open(path, "w") as fh:
    json.dump(out, fh, separators=(",", ":"))
print("wrote", path, {k: len(v) for k, v in out.items() if isinstance(v, list)})
