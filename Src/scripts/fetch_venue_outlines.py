#!/usr/bin/env python3
"""Fetch and validate real OpenStreetMap building & grounds footprints for Prototype 4."""

import json
import math
import os
import time
import urllib.parse
import urllib.request

OUTPUT_PATH = "/Users/maia/Desktop/ItalyMap/Src/prototypes/presenter/p4_outlines.json"
USER_AGENT = "ItalyMap/1.0 (local-research)"

LACOSTE_STOPS = [
    {
        "id": "lacoste_base",
        "name": "Maison Olivier (SCAD Lacoste Dorms)",
        "coords": [5.272862, 43.832585],
        "mode": "osm_nearest_building",
        "min_area": 35,
        "max_area": 2500,
    },
    {
        "id": "lacoste_cafe",
        "name": "Café Beauregard",
        "coords": [5.27335, 43.83312],
        "mode": "osm_nearest_building",
        "name_hints": ["beauregard", "café", "cafe"],
        "min_area": 35,
        "max_area": 2500,
    },
    {
        "id": "lacoste_studio",
        "name": "SCAD Studio 1 & 2",
        "coords": [5.273012, 43.832257],
        "mode": "osm_nearest_building",
        "min_area": 35,
        "max_area": 2500,
    },
    {
        "id": "lacoste_upper",
        "name": "Upper Village Walking Tour (Château de Lacoste)",
        "coords": [5.271919, 43.83238],
        "mode": "lacoste_castle",
        "name_hints": ["château", "chateau", "lacoste"],
        "min_area": 120,
        "max_area": 25000,
    },
]

FLORENCE_ARCHITECTURAL = [
    {
        "id": "hotel_cavour",
        "name": "Grand Hotel Cavour",
        "coords": [11.257862, 43.771096],
        "queries": ["Grand Hotel Cavour, Via del Proconsolo, Florence"],
        "min_area": 200,
        "max_area": 6000,
    },
    {
        "id": "duomo_complex",
        "name": "Duomo Complex — Santa Maria del Fiore",
        "coords": [11.256574, 43.773102],
        "mode": "duomo_complex",
        "min_area": 4000,
        "max_area": 30000,
    },
    {
        "id": "opera_duomo",
        "name": "Museum Opera del Duomo",
        "coords": [11.257793, 43.773073],
        "queries": ["Museo dell'Opera del Duomo, Florence"],
        "name_hints": ["opera del duomo", "opera di santa maria"],
        "min_area": 400,
        "max_area": 8000,
    },
    {
        "id": "accademia",
        "name": "Galleria dell'Accademia",
        "coords": [11.258758, 43.776917],
        "queries": ["Galleria dell'Accademia, Florence"],
        "name_hints": ["accademia"],
        "min_area": 400,
        "max_area": 12000,
    },
    {
        "id": "medici_chapels",
        "name": "Medici Chapels (San Lorenzo)",
        "coords": [11.253374, 43.775022],
        "queries": ["Cappelle Medicee, Florence", "Basilica di San Lorenzo, Florence"],
        "name_hints": ["cappelle medicee", "san lorenzo", "medici"],
        "min_area": 400,
        "max_area": 16000,
    },
    {
        "id": "santa_maria_novella",
        "name": "Basilica di Santa Maria Novella",
        "coords": [11.249373, 43.774651],
        "queries": ["Basilica di Santa Maria Novella, Florence"],
        "name_hints": ["santa maria novella"],
        "min_area": 1200,
        "max_area": 25000,
    },
    {
        "id": "bargello",
        "name": "Museo Nazionale del Bargello",
        "coords": [11.258262, 43.770379],
        "queries": ["Museo Nazionale del Bargello, Florence", "Palazzo del Bargello, Florence"],
        "name_hints": ["bargello"],
        "min_area": 600,
        "max_area": 10000,
    },
    {
        "id": "la_specola",
        "name": "La Specola (Natural History Museum)",
        "coords": [11.247116, 43.764578],
        "queries": ["Museo della Specola, Florence", "Palazzo Torrigiani, Via Romana, Florence"],
        "name_hints": ["torrigiani", "specola"],
        "min_area": 300,
        "max_area": 15000,
    },
    {
        "id": "uffizi",
        "name": "Galleria degli Uffizi",
        "coords": [11.255801, 43.768313],
        "queries": ["Galleria degli Uffizi, Florence"],
        "name_hints": ["uffizi"],
        "min_area": 3000,
        "max_area": 25000,
    },
    {
        "id": "palazzo_pitti",
        "name": "Palazzo Pitti",
        "coords": [11.250257, 43.765281],
        "queries": ["Palazzo Pitti, Florence"],
        "name_hints": ["palazzo pitti", "pitti"],
        "min_area": 4000,
        "max_area": 30000,
    },
    {
        "id": "boboli_gardens",
        "name": "Boboli Gardens",
        "coords": [11.249899, 43.763278],
        "queries": ["Giardino di Boboli, Florence", "Boboli Gardens, Florence"],
        "name_hints": ["boboli"],
        "allow_garden": True,
        "min_area": 100000,
        "max_area": 550000,
    },
    {
        "id": "santa_croce",
        "name": "Basilica di Santa Croce",
        "coords": [11.263020, 43.768365],
        "queries": ["Basilica di Santa Croce, Florence"],
        "name_hints": ["santa croce"],
        "min_area": 2000,
        "max_area": 25000,
    },
    {
        "id": "museo_galileo",
        "name": "Museo Galileo",
        "coords": [11.255906, 43.767664],
        "queries": ["Museo Galileo, Florence", "Palazzo Castellani, Florence"],
        "name_hints": ["galileo", "castellani"],
        "min_area": 250,
        "max_area": 5000,
    },
    {
        "id": "san_marco",
        "name": "The Convent of San Marco",
        "coords": [11.259443, 43.778474],
        "queries": ["Museo di San Marco, Florence", "Convento di San Marco, Florence"],
        "name_hints": ["san marco"],
        "min_area": 800,
        "max_area": 16000,
    },
    {
        "id": "rucellai",
        "name": "Palazzo Rucellai",
        "coords": [11.249510, 43.771372],
        "queries": ["Palazzo Rucellai, Florence"],
        "name_hints": ["rucellai"],
        "min_area": 200,
        "max_area": 5000,
    },
    {
        "id": "santa_felicita",
        "name": "Santa Felicita — Entombment of Christ",
        "coords": [11.252580, 43.766841],
        "queries": ["Chiesa di Santa Felicita, Florence"],
        "name_hints": ["santa felicita"],
        "min_area": 250,
        "max_area": 8000,
    },
    {
        "id": "gucci",
        "name": "Palazzo Gucci",
        "coords": [11.256697, 43.769738],
        "queries": ["Palazzo della Mercanzia, Florence", "Gucci Garden, Florence"],
        "name_hints": ["mercanzia", "gucci"],
        "min_area": 150,
        "max_area": 4000,
    },
    {
        "id": "ferragamo",
        "name": "Museo Salvatore Ferragamo",
        "coords": [11.251017, 43.769697],
        "queries": ["Palazzo Spini Feroni, Florence", "Museo Salvatore Ferragamo, Florence"],
        "name_hints": ["spini feroni", "ferragamo"],
        "min_area": 300,
        "max_area": 6000,
    },
]

FOTO_KIOSKS = [
    ("foto_proconsolo", [11.257793, 43.770722]),
    ("foto_agnolo", [11.262495, 43.770604]),
    ("foto_alinari", [11.249942, 43.776018]),
    ("foto_stazione", [11.248935, 43.775873]),
    ("foto_santa_monaca", [11.245041, 43.768014]),
]


def ring_area_m2(ring, ref_lat):
    """Approximate planar area in square meters using local equirectangular projection."""
    if len(ring) < 4:
        return 0.0
    lat_m = 111132.92
    lon_m = 111319.49 * math.cos(math.radians(ref_lat))
    s = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i][0] * lon_m, ring[i][1] * lat_m
        x2, y2 = ring[i + 1][0] * lon_m, ring[i + 1][1] * lat_m
        s += x1 * y2 - x2 * y1
    return abs(s) * 0.5


def geom_area_m2(geom, ref_lat):
    gtype = geom["type"]
    if gtype == "Polygon":
        coords = geom["coordinates"]
        area = ring_area_m2(coords[0], ref_lat)
        for hole in coords[1:]:
            area -= ring_area_m2(hole, ref_lat)
        return max(0.0, area)
    if gtype == "MultiPolygon":
        total = 0.0
        for poly in geom["coordinates"]:
            a = ring_area_m2(poly[0], ref_lat)
            for hole in poly[1:]:
                a -= ring_area_m2(hole, ref_lat)
            total += max(0.0, a)
        return total
    return 0.0


def point_in_ring(pt, ring):
    x, y = pt
    inside = False
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        if (y1 > y) != (y2 > y):
            x_int = (x2 - x1) * (y - y1) / ((y2 - y1) or 1e-12) + x1
            if x < x_int:
                inside = not inside
    return inside


def point_in_geom(pt, geom):
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    for poly in polys:
        if point_in_ring(pt, poly[0]):
            in_hole = any(point_in_ring(pt, h) for h in poly[1:])
            if not in_hole:
                return True
    return False


def haversine_m(p1, p2):
    lon1, lat1 = map(math.radians, p1)
    lon2, lat2 = map(math.radians, p2)
    dlon = lon2 - lon1
    dlat = lat2 - lat1
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371000.0 * 2 * math.asin(math.sqrt(a))


def point_to_segment_m(pt, a, b):
    lat_m = 111132.92
    lon_m = 111319.49 * math.cos(math.radians(pt[1]))
    px, py = 0.0, 0.0
    ax, ay = (a[0] - pt[0]) * lon_m, (a[1] - pt[1]) * lat_m
    bx, by = (b[0] - pt[0]) * lon_m, (b[1] - pt[1]) * lat_m
    vx, vy = bx - ax, by - ay
    denom = vx * vx + vy * vy
    t = 0.0 if denom < 1e-9 else max(0.0, min(1.0, -(ax * vx + ay * vy) / denom))
    cx, cy = ax + t * vx, ay + t * vy
    return math.hypot(cx - px, cy - py)


def distance_to_geom_m(pt, geom):
    if point_in_geom(pt, geom):
        return 0.0
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    best = float("inf")
    for poly in polys:
        for ring in poly:
            for i in range(len(ring) - 1):
                d = point_to_segment_m(pt, ring[i], ring[i + 1])
                if d < best:
                    best = d
    return best


def ensure_closed_ring(ring):
    if not ring:
        return ring
    pts = [[round(float(p[0]), 7), round(float(p[1]), 7)] for p in ring]
    if pts[0] != pts[-1]:
        pts.append(list(pts[0]))
    return pts


def normalize_geom(geom):
    if geom["type"] == "Polygon":
        return {"type": "Polygon", "coordinates": [ensure_closed_ring(r) for r in geom["coordinates"]]}
    if geom["type"] == "MultiPolygon":
        return {
            "type": "MultiPolygon",
            "coordinates": [[ensure_closed_ring(r) for r in poly] for poly in geom["coordinates"]],
        }
    return geom


def geom_centroid(geom):
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    # Pick centroid weighted by largest outer ring bounding box center / vertex mean
    best_ring = max((p[0] for p in polys), key=lambda r: ring_area_m2(r, r[0][1]))
    pts = best_ring[:-1]
    return [
        round(sum(p[0] for p in pts) / len(pts), 6),
        round(sum(p[1] for p in pts) / len(pts), 6),
    ]


def stitch_way_segments(segments):
    """Merge multi-way OSM outer/inner rings into closed coordinate rings."""
    unused = [list(seg) for seg in segments if len(seg) >= 2]
    rings = []
    while unused:
        current = unused.pop(0)
        changed = True
        while changed and current[0] != current[-1]:
            changed = False
            for idx, seg in enumerate(unused):
                if seg[0] == current[-1]:
                    current.extend(seg[1:])
                    unused.pop(idx)
                    changed = True
                    break
                if seg[-1] == current[-1]:
                    current.extend(list(reversed(seg[:-1])))
                    unused.pop(idx)
                    changed = True
                    break
                if seg[-1] == current[0]:
                    current = seg[:-1] + current
                    unused.pop(idx)
                    changed = True
                    break
                if seg[0] == current[0]:
                    current = list(reversed(seg[1:])) + current
                    unused.pop(idx)
                    changed = True
                    break
        if len(current) >= 4:
            if current[0] != current[-1]:
                current.append(current[0])
            rings.append(current)
    return rings


def parse_osm_polygons(osm_data):
    """Extract all Polygon/MultiPolygon building, historic, and garden features from OSM API JSON."""
    nodes = {}
    ways = {}
    rels = []
    for el in osm_data.get("elements", []):
        if el["type"] == "node":
            nodes[el["id"]] = [el["lon"], el["lat"]]
        elif el["type"] == "way":
            ways[el["id"]] = el
        elif el["type"] == "relation":
            rels.append(el)

    features = []
    rel_outer_ways = set()

    for rel in rels:
        tags = rel.get("tags", {})
        if tags.get("type") not in ("multipolygon", None):
            continue
        if not any(k in tags for k in ("building", "historic", "tourism", "amenity", "leisure")):
            continue
        outer_segs = []
        inner_segs = []
        for mem in rel.get("members", []):
            if mem.get("type") != "way":
                continue
            w = ways.get(mem["ref"])
            if not w:
                continue
            pts = [nodes[nid] for nid in w.get("nodes", []) if nid in nodes]
            if len(pts) < 2:
                continue
            role = mem.get("role", "outer")
            if role == "inner":
                inner_segs.append(pts)
            else:
                outer_segs.append(pts)
                rel_outer_ways.add(w["id"])
        outer_rings = stitch_way_segments(outer_segs)
        inner_rings = stitch_way_segments(inner_segs)
        if not outer_rings:
            continue
        if len(outer_rings) == 1:
            geom = {"type": "Polygon", "coordinates": [outer_rings[0]] + inner_rings}
        else:
            polys = [[o] for o in outer_rings]
            for hole in inner_rings:
                for p in polys:
                    if point_in_ring(hole[0], p[0]):
                        p.append(hole)
                        break
            geom = {"type": "MultiPolygon", "coordinates": polys}
        features.append({"osm_id": f"relation/{rel['id']}", "tags": tags, "geometry": normalize_geom(geom)})

    for wid, w in ways.items():
        if wid in rel_outer_ways:
            continue
        tags = w.get("tags", {})
        if not any(k in tags for k in ("building", "building:part", "historic", "tourism", "leisure")):
            continue
        pts = [nodes[nid] for nid in w.get("nodes", []) if nid in nodes]
        if len(pts) < 4 or pts[0] != pts[-1]:
            continue
        features.append(
            {
                "osm_id": f"way/{wid}",
                "tags": tags,
                "geometry": normalize_geom({"type": "Polygon", "coordinates": [pts]}),
            }
        )
    return features


def fetch_osm_bbox(lon, lat, dlon=0.0014, dlat=0.0012):
    bbox = f"{lon - dlon:.6f},{lat - dlat:.6f},{lon + dlon:.6f},{lat + dlat:.6f}"
    url = f"https://api.openstreetmap.org/api/0.6/map.json?bbox={bbox}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_nominatim_polygon(query):
    url = (
        "https://nominatim.openstreetmap.org/search?"
        + urllib.parse.urlencode(
            {"q": query, "format": "jsonv2", "polygon_geojson": "1", "limit": "3"}
        )
    )
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def pick_best_feature(features, coords, min_area, max_area, name_hints=None, allow_garden=False):
    candidates = []
    for feat in features:
        geom = feat["geometry"]
        tags = feat["tags"]
        if not allow_garden and tags.get("leisure") in ("garden", "park") and "building" not in tags:
            continue
        area = geom_area_m2(geom, coords[1])
        if area < min_area or area > max_area:
            continue
        dist = distance_to_geom_m(coords, geom)
        if dist > 65.0:
            continue
        name_val = (tags.get("name", "") + " " + tags.get("alt_name", "") + " " + tags.get("historic", "")).lower()
        hint_bonus = 0.0
        if name_hints and any(h in name_val for h in name_hints):
            hint_bonus = -1000.0
        building_bonus = -50.0 if ("building" in tags or tags.get("leisure") == "garden") else 0.0
        # Prefer named/containing/closest polygon, slight preference for primary buildings over tiny fragments
        score = dist * 10.0 + hint_bonus + building_bonus - math.log10(max(area, 10.0)) * 5.0
        candidates.append((score, dist, area, feat))
    if not candidates:
        return None
    candidates.sort(key=lambda x: x[0])
    return candidates[0][3]


def resolve_florence_site(spec):
    coords = spec["coords"]
    min_a = spec["min_area"]
    max_a = spec["max_area"]
    hints = spec.get("name_hints", [])
    allow_garden = spec.get("allow_garden", False)

    # Try Nominatim first for named landmarks
    for q in spec.get("queries", []):
        time.sleep(1.05)
        try:
            hits = fetch_nominatim_polygon(q)
        except Exception:
            hits = []
        for hit in hits:
            geom = hit.get("geojson")
            if not geom or geom.get("type") not in ("Polygon", "MultiPolygon"):
                continue
            geom = normalize_geom(geom)
            area = geom_area_m2(geom, coords[1])
            dist = distance_to_geom_m(coords, geom)
            if min_a <= area <= max_a and dist <= 45.0:
                return f"nominatim:{hit.get('osm_type')}/{hit.get('osm_id')}", geom

    # Fallback / primary precision via OSM bbox
    dlon, dlat = (0.0045, 0.0040) if allow_garden else (0.0014, 0.0012)
    osm_data = fetch_osm_bbox(coords[0], coords[1], dlon=dlon, dlat=dlat)
    feats = parse_osm_polygons(osm_data)
    best = pick_best_feature(feats, coords, min_a, max_a, name_hints=hints, allow_garden=allow_garden)
    if best:
        return best["osm_id"], best["geometry"]

    # Last-resort relaxed area without tags filter restrictions
    best = pick_best_feature(feats, coords, max(25, min_a * 0.35), max_a * 1.5, name_hints=hints, allow_garden=True)
    if best:
        return best["osm_id"], best["geometry"]
    raise RuntimeError(f"Could not resolve OSM polygon for {spec['id']}")


def resolve_duomo_complex(spec):
    coords = spec["coords"]
    osm_data = fetch_osm_bbox(coords[0], coords[1], dlon=0.0018, dlat=0.0014)
    feats = parse_osm_polygons(osm_data)
    parts = []
    seen_ids = set()
    for feat in feats:
        tags = feat["tags"]
        nm = tags.get("name", "").lower()
        area = geom_area_m2(feat["geometry"], coords[1])
        is_cathedral = ("santa maria del fiore" in nm or "duomo" in nm) and area > 2000
        is_campanile = ("campanile" in nm or "giotto" in nm) and 100 <= area <= 1200
        is_baptistry = ("battistero" in nm or "san giovanni" in nm) and 350 <= area <= 2000
        if (is_cathedral or is_campanile or is_baptistry) and feat["osm_id"] not in seen_ids:
            # Exclude Museo Opera del Duomo (that's its own stop!)
            if "opera" in nm:
                continue
            seen_ids.add(feat["osm_id"])
            g = feat["geometry"]
            if g["type"] == "Polygon":
                parts.append(g["coordinates"])
            else:
                parts.extend(g["coordinates"])
    if not parts:
        return resolve_florence_site({**spec, "queries": ["Cattedrale di Santa Maria del Fiore, Florence"]})
    return f"osm_multi:{'+'.join(sorted(seen_ids))}", normalize_geom({"type": "MultiPolygon", "coordinates": parts})


def make_kiosk_square(coords, side_m=4.0):
    half = side_m / 2.0
    dlat = half / 111132.92
    dlon = half / (111319.49 * math.cos(math.radians(coords[1])))
    lon, lat = coords
    ring = [
        [round(lon - dlon, 7), round(lat - dlat, 7)],
        [round(lon + dlon, 7), round(lat - dlat, 7)],
        [round(lon + dlon, 7), round(lat + dlat, 7)],
        [round(lon - dlon, 7), round(lat + dlat, 7)],
        [round(lon - dlon, 7), round(lat - dlat, 7)],
    ]
    return {"type": "Polygon", "coordinates": [ring]}


def main():
    out = {}

    # 1. Lacoste Village (single bbox fetch)
    lac_osm = fetch_osm_bbox(5.2724, 43.8325, dlon=0.0020, dlat=0.0012)
    lac_feats = parse_osm_polygons(lac_osm)
    for spec in LACOSTE_STOPS:
        coords = spec["coords"]
        if spec["mode"] == "lacoste_castle":
            # Combine château historic ruin polygon + immediate terrace/castle building if nearby
            castle_polys = []
            castle_ids = []
            for f in lac_feats:
                tags = f["tags"]
                nm = tags.get("name", "").lower()
                area = geom_area_m2(f["geometry"], coords[1])
                dist = distance_to_geom_m(coords, f["geometry"])
                if ("château" in nm or "chateau" in nm or tags.get("historic") == "castle") and dist < 45.0 and area >= 120:
                    castle_ids.append(f["osm_id"])
                    if f["geometry"]["type"] == "Polygon":
                        castle_polys.append(f["geometry"]["coordinates"])
                    else:
                        castle_polys.extend(f["geometry"]["coordinates"])
            if castle_polys:
                src = "+".join(castle_ids)
                geom = normalize_geom(
                    {"type": "Polygon", "coordinates": castle_polys[0]}
                    if len(castle_polys) == 1
                    else {"type": "MultiPolygon", "coordinates": castle_polys}
                )
            else:
                feat = pick_best_feature(lac_feats, coords, spec["min_area"], spec["max_area"], spec.get("name_hints"))
                src, geom = feat["osm_id"], feat["geometry"]
        else:
            feat = pick_best_feature(lac_feats, coords, spec["min_area"], spec["max_area"], spec.get("name_hints"))
            src, geom = feat["osm_id"], feat["geometry"]

        area = round(geom_area_m2(geom, coords[1]), 1)
        dist = round(distance_to_geom_m(coords, geom), 1)
        out[spec["id"]] = {
            "source": src,
            "area_m2": area,
            "marker_to_poly_m": dist,
            "centroid": geom_centroid(geom),
            "geometry": geom,
        }

    # 2. Florence architectural sites
    for spec in FLORENCE_ARCHITECTURAL:
        if spec.get("mode") == "duomo_complex":
            src, geom = resolve_duomo_complex(spec)
        else:
            src, geom = resolve_florence_site(spec)
        coords = spec["coords"]
        area = round(geom_area_m2(geom, coords[1]), 1)
        dist = round(distance_to_geom_m(coords, geom), 1)
        out[spec["id"]] = {
            "source": src,
            "area_m2": area,
            "marker_to_poly_m": dist,
            "centroid": geom_centroid(geom),
            "geometry": geom,
        }

    # 3. Fotoautomatica booths (true 4m x 4m kiosk footprints)
    for fid, coords in FOTO_KIOSKS:
        geom = make_kiosk_square(coords, 4.0)
        out[fid] = {
            "source": "kiosk_footprint_4x4m",
            "area_m2": round(geom_area_m2(geom, coords[1]), 1),
            "marker_to_poly_m": 0.0,
            "centroid": coords,
            "geometry": geom,
        }

    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)

    print(f"Wrote {len(out)} outlines to {OUTPUT_PATH}")
    print(f"{'ID':22s} | {'Area m2':>10s} | {'Dist m':>6s} | {'Type':12s} | Source")
    print("-" * 92)
    for vid, rec in out.items():
        print(
            f"{vid:22s} | {rec['area_m2']:10.1f} | {rec['marker_to_poly_m']:6.1f} | {rec['geometry']['type']:12s} | {rec['source']}"
        )


if __name__ == "__main__":
    main()
