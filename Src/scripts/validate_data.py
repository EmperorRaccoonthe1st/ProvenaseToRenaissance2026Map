#!/usr/bin/env python3
"""Automated Phase 5/6 data integrity & math assertions for ItalyMap."""

import json
import math
import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT_DIR = os.path.dirname(BASE_DIR)
DATA_DIR = os.path.join(BASE_DIR, "data")
WEB_DATA_DIR = os.path.join(BASE_DIR, "web", "data")
THUMB_DIR = os.path.join(BASE_DIR, "web", "assets", "thumbnails")
REPORT_PATH = os.path.join(ROOT_DIR, "CommandCenter", "reports", "data_validation_report.md")

METERS_PER_MILE = 1609.344
FEET_PER_METER = 3.280839895


def format_imperial(meters):
    feet = meters * FEET_PER_METER
    miles = meters / METERS_PER_MILE
    if miles < 0.20:
        return f"{max(10, int(round(feet / 10.0) * 10))} ft"
    if miles < 10.0:
        return f"{miles:.2f} mi"
    return f"{miles:.1f} mi"


def haversine_m(a, b):
    lon1, lat1 = map(math.radians, a)
    lon2, lat2 = map(math.radians, b)
    dlon, dlat = lon2 - lon1, lat2 - lat1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2.0 * 6371008.8 * math.asin(math.sqrt(h))


def main():
    with open(os.path.join(DATA_DIR, "itinerary.json"), encoding="utf-8") as f:
        itinerary = json.load(f)
    with open(os.path.join(DATA_DIR, "locations.json"), encoding="utf-8") as f:
        locations = json.load(f)
    with open(os.path.join(DATA_DIR, "optional_spots.json"), encoding="utf-8") as f:
        optionals = json.load(f)
    with open(os.path.join(DATA_DIR, "outlines.json"), encoding="utf-8") as f:
        outlines = json.load(f)
    with open(os.path.join(DATA_DIR, "routes.geojson"), encoding="utf-8") as f:
        routes = json.load(f)

    # 1. Verify mirror parity
    for fname in ("itinerary.json", "locations.json", "optional_spots.json", "outlines.json", "routes.geojson"):
        with open(os.path.join(DATA_DIR, fname), "rb") as f1, open(os.path.join(WEB_DATA_DIR, fname), "rb") as f2:
            assert f1.read() == f2.read(), f"Web mirror drift on {fname}"

    all_ids = {item["id"]: item for item in locations + optionals}

    # 2. Check 16 chronological days
    days = itinerary["days"]
    assert [d["day"] for d in days] == list(range(1, 17)), "Days must be 1..16"
    for d in days:
        assert d["baseId"] in all_ids
        for mid in d["markerIds"]:
            assert mid in all_ids, f"Missing marker {mid} in Day {d['day']}"

    # 3. Check thumbnails
    thumbs_checked = 0
    for item in locations + optionals + list(itinerary["artworks"].values()):
        th = item.get("thumb")
        if th:
            rel = th.replace("./assets/thumbnails/", "")
            full = os.path.join(THUMB_DIR, rel)
            assert os.path.exists(full) and os.path.getsize(full) > 5000, f"Missing/corrupt thumb {full}"
            thumbs_checked += 1

    # 4. Check outlines closed polygons & proximity
    for oid, rec in outlines.items():
        g = rec["geometry"]
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        for poly in polys:
            for ring in poly:
                assert len(ring) >= 4 and ring[0] == ring[-1], f"Unclosed outline {oid}"
        assert rec["marker_to_poly_m"] <= 25.0, f"Outline {oid} too far: {rec['marker_to_poly_m']}"

    # 5. Check route geometry endpoints & Imperial/+15% math assertions
    foot_rows = []
    for feat in routes["features"]:
        p = feat["properties"]
        coords = feat["geometry"]["coordinates"]
        assert len(coords) >= 2, f"Short route {p['id']}"
        assert p["fromId"] in all_ids and p["toId"] in all_ids, f"Missing endpoint in {p['id']}"
        start_snap = haversine_m(coords[0], all_ids[p["fromId"]]["coords"])
        end_snap = haversine_m(coords[-1], all_ids[p["toId"]]["coords"])
        assert start_snap <= 2.0 and end_snap <= 2.0, f"Snap drift on {p['id']}: {start_snap}, {end_snap}"
        if p["mode"] == "foot":
            expected_imp = format_imperial(p["distance_m"])
            expected_min = max(1, round((p["osrm_seconds"] * 1.15) / 60.0))
            assert p["distance_label"] == expected_imp, f"Imp drift {p['id']}: {p['distance_label']} != {expected_imp}"
            assert p["buffered_min"] == expected_min, f"Time drift {p['id']}: {p['buffered_min']} != {expected_min}"
            foot_rows.append((p["scope"], p["origin"], p["destination"], p["distance_label"], p["buffered_min"]))

    # 6. Check optional ranked opportunities
    assert len(optionals) == 9
    for opt in optionals:
        assert len(opt["opportunities"]) == 3, f"Expected 3 ranked days for {opt['id']}"
        assert opt["distanceFromBaseLabel"] and opt["durationFromBaseMin"] >= 1

    report_lines = [
        "# Production Data Validation Report",
        "",
        f"- **Itinerary Days Verified:** {len(days)} (`Day 1`–`Day 16` sequential)",
        f"- **Locations Verified:** {len(locations)} mandatory/transit/landmark stops",
        f"- **Optional Spots Verified:** {len(optionals)} (each with 3 ranked OSRM detour opportunities + direct base distance)",
        f"- **OSM Outlines Verified:** {len(outlines)} closed `Polygon`/`MultiPolygon` footprints (`max dist <= 25 m`)",
        f"- **Route Geometries Verified:** {len(routes['features'])} features ({len(foot_rows)} foot legs audited for Imperial & `+15%` math)",
        f"- **Local Thumbnail References Verified:** {thumbs_checked} checks across `Src/web/assets/thumbnails/`",
        "",
        "| Scope | Origin | Destination | Imperial | Walk Time (+15%) |",
        "| --- | --- | --- | --- | --- |",
    ]
    for sc, org, dst, imp, mins in foot_rows:
        report_lines.append(f"| `{sc}` | {org} | {dst} | {imp} | {mins} min |")

    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        f.write("\n".join(report_lines) + "\n")

    print(f"VALIDATION_PASS: {len(days)} days, {len(locations)} locs, {len(optionals)} opts, {len(outlines)} outlines, {len(routes['features'])} routes")


if __name__ == "__main__":
    main()
