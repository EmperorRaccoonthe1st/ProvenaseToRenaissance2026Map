#!/usr/bin/env python3
"""Fetch real OSRM foot-profile sample routes for Prototype 1."""

import json
import os
import subprocess

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(BASE_DIR, "prototypes", "prototype_1_basemap_and_pins", "sample_data.json")
OSRM_BASE = "https://routing.openstreetmap.de/routed-foot/route/v1/foot"
BUFFER_MULTIPLIER = 1.15  # +15% unfamiliar-city pedestrian buffer


def meters_to_imperial(meters: float) -> str:
    feet = meters * 3.280839895
    miles = meters / 1609.344
    if miles < 0.20:
        rounded_ft = max(10, round(feet / 10.0) * 10)
        return f"{rounded_ft} ft"
    if miles < 10.0:
        return f"{miles:.2f} mi"
    return f"{miles:.1f} mi"


def fetch_osrm_foot(a: list, b: list) -> dict:
    coords_param = f"{a[0]},{a[1]};{b[0]},{b[1]}"
    url = f"{OSRM_BASE}/{coords_param}?overview=full&geometries=geojson"
    raw = subprocess.check_output(["curl", "-fsSL", "-m", "15", "-H", "User-Agent: ItalyMap-SCAD/1.0", url])
    data = json.loads(raw.decode("utf-8"))
    if data.get("code") != "Ok" or not data.get("routes"):
        raise RuntimeError(f"OSRM error for {coords_param}: {data}")
    route = data["routes"][0]
    dist_m = float(route["distance"])
    osrm_sec = float(route["duration"])
    buffered_min = max(1, round((osrm_sec * BUFFER_MULTIPLIER) / 60.0))
    return {
        "geometry": route["geometry"],
        "distance_m": round(dist_m, 1),
        "distance_imperial": meters_to_imperial(dist_m),
        "osrm_seconds": round(osrm_sec, 1),
        "buffered_minutes": buffered_min,
    }


def main() -> None:
    florence_markers = [
        {
            "id": "flr_hotel",
            "city": "florence",
            "name": "Grand Hotel Cavour",
            "kind": "base",
            "role": "Home Base · Gold Star",
            "time": "Base",
            "coords": [11.257862, 43.771096],
        },
        {
            "id": "flr_duomo",
            "city": "florence",
            "name": "Duomo Complex — Santa Maria del Fiore",
            "kind": "event-morning",
            "role": "Day 6 · Morning (Early Blue)",
            "time": "Morning",
            "coords": [11.256574, 43.773102],
        },
        {
            "id": "flr_bargello",
            "city": "florence",
            "name": "Museo Nazionale del Bargello",
            "kind": "event-midday",
            "role": "Day 9 · Morning + APAH",
            "time": "Morning",
            "coords": [11.258262, 43.770379],
        },
        {
            "id": "flr_opera_duomo",
            "city": "florence",
            "name": "Museum Opera del Duomo",
            "kind": "event-afternoon",
            "role": "Day 6 · Afternoon (Later Blue)",
            "time": "Afternoon",
            "coords": [11.257793, 43.773073],
        },
        {
            "id": "flr_uffizi",
            "city": "florence",
            "name": "Galleria degli Uffizi",
            "kind": "event-afternoon",
            "role": "Day 10 · Morning + APAH",
            "time": "Morning",
            "coords": [11.255801, 43.768313],
        },
        {
            "id": "flr_santa_croce",
            "city": "florence",
            "name": "Basilica di Santa Croce",
            "kind": "event-afternoon",
            "role": "Day 13 · Morning + APAH (Pazzi Chapel)",
            "time": "Morning",
            "coords": [11.263020, 43.768365],
        },
        {
            "id": "opt_rucellai",
            "city": "florence",
            "name": "Palazzo Rucellai",
            "kind": "optional-apah",
            "role": "Optional · APAH 250 (Paintbrush Pink)",
            "time": "Optional",
            "coords": [11.249510, 43.771372],
        },
        {
            "id": "opt_santa_felicita",
            "city": "florence",
            "name": "Santa Felicita — Entombment of Christ",
            "kind": "optional-apah",
            "role": "Optional · APAH 250 (Paintbrush Pink)",
            "time": "Optional",
            "coords": [11.252580, 43.766841],
        },
        {
            "id": "opt_gucci",
            "city": "florence",
            "name": "Palazzo Gucci",
            "kind": "optional-other",
            "role": "Optional · Non-APAH (Pink)",
            "time": "Optional",
            "coords": [11.256697, 43.769738],
        },
        {
            "id": "opt_ferragamo",
            "city": "florence",
            "name": "Museo Salvatore Ferragamo",
            "kind": "optional-other",
            "role": "Optional · Non-APAH (Pink)",
            "time": "Optional",
            "coords": [11.251017, 43.769697],
        },
        {
            "id": "opt_foto_proconsolo",
            "city": "florence",
            "name": "Fotoautomatica (Via del Proconsolo 19r)",
            "kind": "optional-other",
            "role": "Optional · Photo Booth (Pink)",
            "time": "Optional",
            "coords": [11.257793, 43.770722],
        },
    ]

    lacoste_markers = [
        {
            "id": "lac_dorms",
            "city": "lacoste",
            "name": "SCAD Lacoste Dorms (La Maison Basse)",
            "kind": "base",
            "role": "Home Base · Gold Star",
            "time": "Base",
            "coords": [5.2775, 43.8299],
        },
        {
            "id": "lac_cafe",
            "city": "lacoste",
            "name": "Café Beauregard",
            "kind": "cafe",
            "role": "Dining Landmark · Fork Icon",
            "time": "Meals",
            "coords": [5.2734, 43.8326],
        },
        {
            "id": "lac_studio1",
            "city": "lacoste",
            "name": "SCAD Studio 1",
            "kind": "event-morning",
            "role": "Day 2 · Morning (Early Blue)",
            "time": "Morning",
            "coords": [5.2741, 43.8331],
        },
        {
            "id": "lac_upper_village",
            "city": "lacoste",
            "name": "Upper Village Walking Tour",
            "kind": "event-afternoon",
            "role": "Day 2 · Afternoon (Later Blue)",
            "time": "Afternoon",
            "coords": [5.2747, 43.8336],
        },
    ]

    flr_by_id = {m["id"]: m for m in florence_markers}
    lac_by_id = {m["id"]: m for m in lacoste_markers}

    legs_spec = [
        ("florence", "flr_hotel", "flr_duomo"),
        ("florence", "flr_duomo", "flr_opera_duomo"),
        ("florence", "flr_opera_duomo", "flr_hotel"),
        ("lacoste", "lac_dorms", "lac_studio1"),
        ("lacoste", "lac_studio1", "lac_upper_village"),
        ("lacoste", "lac_upper_village", "lac_dorms"),
    ]

    lookup = {**flr_by_id, **lac_by_id}
    features = []
    for city, orig_id, dest_id in legs_spec:
        orig = lookup[orig_id]
        dest = lookup[dest_id]
        seg = fetch_osrm_foot(orig["coords"], dest["coords"])
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": f"{orig_id}_to_{dest_id}",
                    "city": city,
                    "origin": orig["name"],
                    "destination": dest["name"],
                    "distance_m": seg["distance_m"],
                    "distance_imperial": seg["distance_imperial"],
                    "osrm_seconds": seg["osrm_seconds"],
                    "buffered_minutes": seg["buffered_minutes"],
                },
                "geometry": seg["geometry"],
            }
        )
        print(
            f"OSRM [{city}] {orig['name']} -> {dest['name']}: "
            f"{seg['distance_imperial']} ({seg['distance_m']} m), {seg['buffered_minutes']} min"
        )

    payload = {
        "markers": florence_markers + lacoste_markers,
        "routes": {"type": "FeatureCollection", "features": features},
    }
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print(f"Saved {OUT_PATH}")


if __name__ == "__main__":
    main()
