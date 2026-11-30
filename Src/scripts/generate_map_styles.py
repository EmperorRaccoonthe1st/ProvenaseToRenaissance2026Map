#!/usr/bin/env python3
"""Generate Variant A (Pastel Renaissance) and Variant B (Minimal Light) OSM MapLibre styles."""

import copy
import json
import os
import subprocess

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STYLES_DIR = os.path.join(BASE_DIR, "web", "styles")
POSITRON_URL = "https://tiles.openfreemap.org/styles/positron"


def fetch_base_style() -> dict:
    raw = subprocess.check_output(
        ["curl", "-fsSL", "-m", "15", "-H", "User-Agent: ItalyMap-SCAD/1.0", POSITRON_URL]
    )
    return json.loads(raw.decode("utf-8"))


def apply_palette(base_style: dict, name: str, palette: dict) -> dict:
    style = copy.deepcopy(base_style)
    style["name"] = name
    if "openmaptiles" in style.get("sources", {}):
        style["sources"]["openmaptiles"]["url"] = "https://tiles.openfreemap.org/planet"

    for layer in style.get("layers", []):
        lid = layer.get("id", "")
        ltype = layer.get("type", "")
        paint = layer.setdefault("paint", {})

        if lid == "background":
            paint["background-color"] = palette["background"]
        elif lid == "landuse_residential":
            paint["fill-color"] = palette["residential"]
        elif lid == "park":
            paint["fill-color"] = palette["park"]
        elif lid == "landcover_wood":
            paint["fill-color"] = palette["wood"]
        elif lid == "water":
            paint["fill-color"] = palette["water"]
        elif lid == "waterway":
            paint["line-color"] = palette["water"]
        elif lid == "building":
            paint["fill-color"] = palette["building"]
            paint["fill-outline-color"] = palette["building_outline"]
        elif lid in ("highway_path", "road_pier", "road_area_pier"):
            if ltype == "fill":
                paint["fill-color"] = palette["path"]
            else:
                paint["line-color"] = palette["path"]
        elif lid == "highway_minor":
            paint["line-color"] = palette["minor_road"]
        elif lid in ("highway_major_inner", "highway_major_subtle"):
            paint["line-color"] = palette["major_road"]
        elif lid == "highway_major_casing":
            paint["line-color"] = palette["major_casing"]
        elif lid in ("highway_motorway_inner", "highway_motorway_subtle", "highway_motorway_bridge_inner", "tunnel_motorway_inner"):
            paint["line-color"] = palette["motorway"]
        elif lid in ("highway_motorway_casing", "highway_motorway_bridge_casing", "tunnel_motorway_casing"):
            paint["line-color"] = palette["motorway_casing"]
        elif lid.startswith("railway"):
            paint["line-color"] = palette["railway"]
        elif lid.startswith("boundary"):
            paint["line-color"] = palette["boundary"]
        elif lid.startswith("aeroway"):
            if ltype == "fill":
                paint["fill-color"] = palette["aeroway"]
            else:
                paint["line-color"] = palette["aeroway"]
        elif lid in ("waterway_line_label", "water_name_point_label", "water_name_line_label"):
            paint["text-color"] = palette["water_text"]
            paint["text-halo-color"] = palette["halo"]
        elif ltype == "symbol":
            if "text-color" in paint:
                paint["text-color"] = palette["label_text"]
            if "text-halo-color" in paint:
                paint["text-halo-color"] = palette["halo"]

    return style


def main() -> None:
    os.makedirs(STYLES_DIR, exist_ok=True)
    base_style = fetch_base_style()

    renaissance_palette = {
        "background": "#F6F0E4",
        "residential": "#F2EADB",
        "park": "#D8E4CE",
        "wood": "#CCDAC1",
        "water": "#B9D5E6",
        "building": "#EDE1CE",
        "building_outline": "#DCCAB0",
        "path": "#E8DEC9",
        "minor_road": "#FCF9F3",
        "major_road": "#FFFDF8",
        "major_casing": "#DCD0BC",
        "motorway": "#F4E4CB",
        "motorway_casing": "#D6BEA0",
        "railway": "#D3C5B2",
        "boundary": "#C2B29E",
        "aeroway": "#EAE0CF",
        "label_text": "#493E36",
        "water_text": "#4F748D",
        "halo": "#F6F0E4",
    }

    minimal_palette = {
        "background": "#F4F6F8",
        "residential": "#EEF1F5",
        "park": "#E1ECE5",
        "wood": "#D6E4DB",
        "water": "#CCE0EE",
        "building": "#E8ECF1",
        "building_outline": "#DCE2E9",
        "path": "#E4E9F0",
        "minor_road": "#FFFFFF",
        "major_road": "#FFFFFF",
        "major_casing": "#D5DCE5",
        "motorway": "#FFFFFF",
        "motorway_casing": "#C8D1DD",
        "railway": "#D4DCE6",
        "boundary": "#C4CDD8",
        "aeroway": "#E6EBF1",
        "label_text": "#485366",
        "water_text": "#587A96",
        "halo": "#FFFFFF",
    }

    variant_a = apply_palette(base_style, "Variant A - Pastel Renaissance", renaissance_palette)
    variant_b = apply_palette(base_style, "Variant B - Clean Minimal Light", minimal_palette)

    out_a = os.path.join(STYLES_DIR, "renaissance_pastel.json")
    out_b = os.path.join(STYLES_DIR, "minimal_light.json")

    with open(out_a, "w", encoding="utf-8") as f:
        json.dump(variant_a, f, indent=2)
    with open(out_b, "w", encoding="utf-8") as f:
        json.dump(variant_b, f, indent=2)

    print(f"Wrote {out_a} ({len(variant_a['layers'])} layers)")
    print(f"Wrote {out_b} ({len(variant_b['layers'])} layers)")


if __name__ == "__main__":
    main()
