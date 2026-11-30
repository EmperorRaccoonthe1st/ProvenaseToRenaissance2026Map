#!/usr/bin/env python3
"""Fetch and validate OSRM foot routes for Prototype 5 (5 daily loops)."""

import json
import math
import subprocess
import time

OUTLINES_PATH = "/Users/maia/Desktop/ItalyMap/Src/prototypes/presenter/p4_outlines.json"
OUTPUT_PATH = "/Users/maia/Desktop/ItalyMap/Src/prototypes/presenter/p5_routes.json"

POINTS = {
    "lacoste_base": [5.272862, 43.832585],
    "lacoste_cafe": [5.27335, 43.83312],
    "lacoste_studio": [5.273012, 43.832257],
    "lacoste_upper": [5.271919, 43.83238],
    "hotel_cavour": [11.257862, 43.771096],
    "duomo_complex": [11.256574, 43.773102],
    "opera_duomo": [11.257793, 43.773073],
    "bargello": [11.258262, 43.770379],
    "la_specola": [11.247116, 43.764578],
    "palazzo_pitti": [11.250257, 43.765281],
    "boboli_gardens": [11.249899, 43.763278],
    "santa_croce": [11.263020, 43.768365],
    "museo_galileo": [11.255906, 43.767664],
}

DAYS = [
    {
        "id": "day2_lacoste",
        "section": "lacoste",
        "markerIds": ["lacoste_base", "lacoste_cafe", "lacoste_studio", "lacoste_upper"],
        "minPadDeg": [0.0011, 0.0009],
        "legs": [
            ("lacoste_base", "lacoste_studio", "base-to-morning"),
            ("lacoste_studio", "lacoste_upper", "morning-to-afternoon"),
            ("lacoste_upper", "lacoste_base", "afternoon-to-base"),
        ],
    },
    {
        "id": "day6_florence",
        "section": "florence",
        "markerIds": ["hotel_cavour", "duomo_complex", "opera_duomo"],
        "minPadDeg": [0.0013, 0.0010],
        "legs": [
            ("hotel_cavour", "duomo_complex", "base-to-morning"),
            ("duomo_complex", "opera_duomo", "morning-to-afternoon"),
            ("opera_duomo", "hotel_cavour", "afternoon-to-base"),
        ],
    },
    {
        "id": "day9_florence",
        "section": "florence",
        "markerIds": ["hotel_cavour", "bargello", "la_specola"],
        "minPadDeg": [0.0014, 0.0012],
        "legs": [
            ("hotel_cavour", "bargello", "base-to-morning"),
            ("bargello", "la_specola", "morning-to-afternoon"),
            ("la_specola", "hotel_cavour", "afternoon-to-base"),
        ],
    },
    {
        "id": "day12_florence",
        "section": "florence",
        "markerIds": ["hotel_cavour", "palazzo_pitti", "boboli_gardens"],
        "minPadDeg": [0.0014, 0.0012],
        "legs": [
            ("hotel_cavour", "palazzo_pitti", "base-to-morning"),
            ("palazzo_pitti", "boboli_gardens", "morning-to-afternoon"),
            ("boboli_gardens", "hotel_cavour", "afternoon-to-base"),
        ],
    },
    {
        "id": "day13_florence",
        "section": "florence",
        "markerIds": ["hotel_cavour", "santa_croce", "museo_galileo"],
        "minPadDeg": [0.0013, 0.0010],
        "legs": [
            ("hotel_cavour", "santa_croce", "base-to-morning"),
            ("santa_croce", "museo_galileo", "morning-to-afternoon"),
            ("museo_galileo", "hotel_cavour", "afternoon-to-base"),
        ],
    },
]


def haversine_m(p1, p2):
    lon1, lat1 = map(math.radians, p1)
    lon2, lat2 = map(math.radians, p2)
    dlon = lon2 - lon1
    dlat = lat2 - lat1
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371000.0 * 2.0 * math.asin(math.sqrt(a))


def format_imperial(meters):
    miles = meters / 1609.344
    if miles < 0.20:
        feet = round((meters * 3.280839895) / 10.0) * 10
        return f"{max(10, int(feet))} ft"
    return f"{miles:.2f} mi"


def fetch_osrm_foot(p1, p2):
    url = (
        f"https://routing.openstreetmap.de/routed-foot/route/v1/foot/"
        f"{p1[0]:.6f},{p1[1]:.6f};{p2[0]:.6f},{p2[1]:.6f}"
        f"?overview=full&geometries=geojson"
    )
    raw = subprocess.check_output(["curl", "-sS", "--max-time", "20", url], text=True)
    data = json.loads(raw)
    if data.get("code") != "Ok" or not data.get("routes"):
        raise RuntimeError(f"OSRM route failed for {p1}->{p2}: {raw[:200]}")
    rt = data["routes"][0]
    coords = rt["geometry"]["coordinates"]
    # Anchor exact marker endpoints cleanly so loops meet pin anchors without street-snap gaps
    full_coords = [[round(p1[0], 6), round(p1[1], 6)]]
    for lon, lat in coords:
        pt = [round(lon, 6), round(lat, 6)]
        if pt != full_coords[-1]:
            full_coords.append(pt)
    end_pt = [round(p2[0], 6), round(p2[1], 6)]
    if end_pt != full_coords[-1]:
        full_coords.append(end_pt)
    return {
        "distance_m": float(rt["distance"]),
        "duration_s": float(rt["duration"]),
        "coordinates": full_coords,
    }


def main():
    with open(OUTLINES_PATH, encoding="utf-8") as f:
        outlines = json.load(f)

    out = {"days": {}}
    print(f"{'DAY':16s} | {'LEG':32s} | {'Dist m':>7s} | {'Imp':>8s} | {'Min':>4s} | {'Pts':>4s} | {'Ratio':>5s}")
    print("-" * 92)

    for day in DAYS:
        did = day["id"]
        leg_records = []
        all_pts = [POINTS[mid] for mid in day["markerIds"]]

        for mid in day["markerIds"]:
            rec = outlines.get(mid)
            if rec:
                g = rec["geometry"]
                polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
                for poly in polys:
                    for ring in poly:
                        all_pts.extend(ring)

        total_m = 0.0
        total_min = 0

        for idx, (from_id, to_id, phase) in enumerate(day["legs"]):
            p1 = POINTS[from_id]
            p2 = POINTS[to_id]
            time.sleep(0.35)
            rt = fetch_osrm_foot(p1, p2)
            hav = max(1.0, haversine_m(p1, p2))
            ratio = rt["distance_m"] / hav
            buf_min = max(1, round((rt["duration_s"] * 1.15) / 60.0))
            imp = format_imperial(rt["distance_m"])

            total_m += rt["distance_m"]
            total_min += buf_min
            all_pts.extend(rt["coordinates"])

            leg_records.append(
                {
                    "legIndex": idx,
                    "fromId": from_id,
                    "toId": to_id,
                    "phase": phase,
                    "distance_m": round(rt["distance_m"], 1),
                    "distance_label": imp,
                    "buffered_min": buf_min,
                    "coordinates": rt["coordinates"],
                }
            )
            print(
                f"{did:16s} | {from_id + '->' + to_id:32s} | {rt['distance_m']:7.1f} | {imp:>8s} | {buf_min:4d} | {len(rt['coordinates']):4d} | {ratio:5.2f}"
            )

        min_lon = min(p[0] for p in all_pts) - day["minPadDeg"][0]
        max_lon = max(p[0] for p in all_pts) + day["minPadDeg"][0]
        min_lat = min(p[1] for p in all_pts) - day["minPadDeg"][1]
        max_lat = max(p[1] for p in all_pts) + day["minPadDeg"][1]

        out["days"][did] = {
            "id": did,
            "section": day["section"],
            "total_distance_m": round(total_m, 1),
            "total_distance_label": format_imperial(total_m),
            "total_buffered_min": total_min,
            "rectBounds": [
                [round(min_lon, 6), round(min_lat, 6)],
                [round(max_lon, 6), round(max_lat, 6)],
            ],
            "legs": leg_records,
        }

    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
    print(f"\nWrote {len(out['days'])} days / {sum(len(d['legs']) for d in out['days'].values())} legs to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
