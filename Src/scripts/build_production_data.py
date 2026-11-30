#!/usr/bin/env python3
"""Build verified production ItalyMap datasets (Src/data/ & Src/web/data/)."""

import json
import math
import os
import shutil
import subprocess
import time

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
WEB_DATA_DIR = os.path.join(BASE_DIR, "web", "data")
P4_OUTLINES_PATH = os.path.join(BASE_DIR, "prototypes", "presenter", "p4_outlines.json")

OSRM_FOOT = "https://routing.openstreetmap.de/routed-foot/route/v1/foot"
OSRM_CAR = "https://routing.openstreetmap.de/routed-car/route/v1/driving"
BUFFER_MULTIPLIER = 1.15
METERS_PER_MILE = 1609.344
FEET_PER_METER = 3.280839895

# Persistent JSON cache so iterative builds don't hammer OSRM
CACHE_PATH = os.path.join(DATA_DIR, "_osrm_cache.json")


def load_cache():
    if os.path.exists(CACHE_PATH):
        with open(CACHE_PATH, encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_cache(cache):
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(CACHE_PATH, "w", encoding="utf-8") as f:
        json.dump(cache, f)


def haversine_m(a, b):
    lon1, lat1 = math.radians(a[0]), math.radians(a[1])
    lon2, lat2 = math.radians(b[0]), math.radians(b[1])
    dlon = lon2 - lon1
    dlat = lat2 - lat1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2.0 * 6371008.8 * math.asin(math.sqrt(h))


def meters_to_imperial(meters):
    feet = meters * FEET_PER_METER
    miles = meters / METERS_PER_MILE
    if miles < 0.20:
        return f"{max(10, int(round(feet / 10.0) * 10))} ft"
    if miles < 10.0:
        return f"{miles:.2f} mi"
    return f"{miles:.1f} mi"


def simplify_coords(coords, tol_m, decimals=5):
    """Iterative Douglas-Peucker polyline simplifier preserving exact endpoints."""
    n = len(coords)
    if n <= 2:
        return [[round(c[0], 6), round(c[1], 6)] for c in coords]

    ref_lat = coords[n // 2][1]
    deg_lat_m = 111132.92
    deg_lon_m = 111319.49 * math.cos(math.radians(ref_lat))
    pts = [(c[0] * deg_lon_m, c[1] * deg_lat_m) for c in coords]

    keep = [False] * n
    keep[0] = True
    keep[-1] = True
    stack = [(0, n - 1)]

    while stack:
        lo, hi = stack.pop()
        if hi - lo <= 1:
            continue
        ax, ay = pts[lo]
        bx, by = pts[hi]
        vx, vy = bx - ax, by - ay
        seg_len2 = vx * vx + vy * vy

        max_d = -1.0
        max_idx = -1
        for i in range(lo + 1, hi):
            px, py = pts[i]
            if seg_len2 < 1e-9:
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * vx + (py - ay) * vy) / seg_len2))
                d = math.hypot(px - (ax + t * vx), py - (ay + t * vy))
            if d > max_d:
                max_d = d
                max_idx = i

        if max_d > tol_m and max_idx != -1:
            keep[max_idx] = True
            stack.append((lo, max_idx))
            stack.append((max_idx, hi))

    out = []
    for i, c in enumerate(coords):
        if keep[i]:
            p = 6 if (i == 0 or i == n - 1) else decimals
            out.append([round(c[0], p), round(c[1], p)])
    return out


def great_circle_arc(a, b, steps=72):
    lon1, lat1 = math.radians(a[0]), math.radians(a[1])
    lon2, lat2 = math.radians(b[0]), math.radians(b[1])
    d = 2 * math.asin(
        math.sqrt(
            math.sin((lat2 - lat1) / 2) ** 2
            + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
        )
    )
    coords = []
    for i in range(steps + 1):
        f = i / steps
        if d == 0:
            coords.append([round(a[0], 6), round(a[1], 6)])
            continue
        A = math.sin((1 - f) * d) / math.sin(d)
        B = math.sin(f * d) / math.sin(d)
        x = A * math.cos(lat1) * math.cos(lon1) + B * math.cos(lat2) * math.cos(lon2)
        y = A * math.cos(lat1) * math.sin(lon1) + B * math.cos(lat2) * math.sin(lon2)
        z = A * math.sin(lat1) + B * math.sin(lat2)
        lat = math.degrees(math.atan2(z, math.sqrt(x * x + y * y)))
        lon = math.degrees(math.atan2(y, x))
        coords.append([round(lon, 6), round(lat, 6)])
    return coords


def fetch_osrm(cache, profile, a, b):
    key = f"{profile}:{a[0]:.6f},{a[1]:.6f}->{b[0]:.6f},{b[1]:.6f}"
    if key in cache:
        return cache[key]
    base_url = OSRM_FOOT if profile == "foot" else OSRM_CAR
    url = f"{base_url}/{a[0]:.6f},{a[1]:.6f};{b[0]:.6f},{b[1]:.6f}?overview=full&geometries=geojson"
    time.sleep(0.22)
    raw = subprocess.check_output(
        ["curl", "-fsSL", "-m", "20", "-H", "User-Agent: ItalyMap-SCAD/2.0", url]
    )
    data = json.loads(raw.decode("utf-8"))
    if data.get("code") != "Ok" or not data.get("routes"):
        raise RuntimeError(f"OSRM ({profile}) failed for {key}: {data}")
    r = data["routes"][0]
    raw_coords = r["geometry"]["coordinates"]
    # Snap ends onto marker coords for seamless visual meeting before outline/pin clip
    anchored = [[round(a[0], 6), round(a[1], 6)]]
    for lon, lat in raw_coords:
        pt = [round(lon, 6), round(lat, 6)]
        if pt != anchored[-1]:
            anchored.append(pt)
    end_pt = [round(b[0], 6), round(b[1], 6)]
    if end_pt != anchored[-1]:
        anchored.append(end_pt)
    res = {
        "coordinates": anchored,
        "distance_m": round(float(r["distance"]), 1),
        "osrm_seconds": round(float(r["duration"]), 1),
    }
    cache[key] = res
    return res


def compute_extent(coords_list, pad_frac=0.09, min_pad_deg=0.0014):
    lons = [c[0] for c in coords_list]
    lats = [c[1] for c in coords_list]
    mnx, mxx = min(lons), max(lons)
    mny, mxy = min(lats), max(lats)
    px = max((mxx - mnx) * pad_frac, min_pad_deg)
    py = max((mxy - mny) * pad_frac, min_pad_deg)
    return [
        [round(mnx - px, 6), round(mny - py, 6)],
        [round(mxx + px, 6), round(mxy + py, 6)],
    ]


ARTWORKS = {
    "michelangelo_david": {
        "id": "michelangelo_david",
        "title": "David",
        "artist": "Michelangelo Buonarroti",
        "date": "1501–1504",
        "apah": False,
        "thumb": "./assets/thumbnails/michelangelo_david.jpg",
        "summary": "5.17 m High Renaissance Carrara marble statue embodying Florentine civic courage before Goliath.",
        "eventId": "accademia",
        "day": 7,
        "venue": "Galleria dell'Accademia",
        "mediaTypes": ["Sculpture"],
        "keywords": ["statue", "statues", "marble", "david", "michelangelo", "renaissance"],
    },
    "birth_of_venus": {
        "id": "birth_of_venus",
        "title": "Birth of Venus",
        "artist": "Sandro Botticelli",
        "date": "c. 1484–1486",
        "apah": True,
        "thumb": "./assets/thumbnails/birth_of_venus.jpg",
        "summary": "APAH 250 tempera on canvas showing Venus arriving ashore at Cyprus in flowing linear contours.",
        "eventId": "uffizi",
        "day": 10,
        "venue": "Galleria degli Uffizi",
        "mediaTypes": ["Painting"],
        "keywords": ["painting", "paintings", "tempera", "botticelli", "venus", "apah"],
    },
    "venus_of_urbino": {
        "id": "venus_of_urbino",
        "title": "Venus of Urbino",
        "artist": "Titian (Tiziano Vecellio)",
        "date": "1538",
        "apah": True,
        "thumb": "./assets/thumbnails/venus_of_urbino.jpg",
        "summary": "APAH 250 oil on canvas pioneering Venetian colorito, warm tonal glazing, and domestic spatial depth.",
        "eventId": "uffizi",
        "day": 10,
        "venue": "Galleria degli Uffizi",
        "mediaTypes": ["Painting"],
        "keywords": ["painting", "paintings", "oil", "titian", "tiziano", "venus", "apah"],
    },
    "madonna_child_angels": {
        "id": "madonna_child_angels",
        "title": "Madonna and Child with Two Angels",
        "artist": "Fra Filippo Lippi",
        "date": "c. 1465",
        "apah": True,
        "thumb": "./assets/thumbnails/madonna_child_angels.jpg",
        "summary": "APAH 250 tempera on panel pairing tender humanist expression with framed landscape depth.",
        "eventId": "uffizi",
        "day": 10,
        "venue": "Galleria degli Uffizi",
        "mediaTypes": ["Painting"],
        "keywords": ["painting", "paintings", "tempera", "lippi", "madonna", "apah"],
    },
    "fruit_and_insects": {
        "id": "fruit_and_insects",
        "title": "Fruit and Insects",
        "artist": "Rachel Ruysch",
        "date": "1711",
        "apah": True,
        "thumb": "./assets/thumbnails/fruit_and_insects.jpg",
        "summary": "APAH 250 Dutch Baroque vanitas still life uniting botanical precision with dramatic chiaroscuro.",
        "eventId": "uffizi",
        "day": 10,
        "venue": "Galleria degli Uffizi",
        "mediaTypes": ["Painting"],
        "keywords": ["painting", "paintings", "still life", "ruysch", "apah"],
    },
    "vigee_le_brun_self_portrait": {
        "id": "vigee_le_brun_self_portrait",
        "title": "Self-Portrait",
        "artist": "Élisabeth Louise Vigée Le Brun",
        "date": "1790",
        "apah": True,
        "thumb": "./assets/thumbnails/vigee_le_brun_self_portrait.jpg",
        "summary": "APAH 250 oil self-portrait painted in Florence showing the artist confidently at work on canvas.",
        "eventId": "uffizi",
        "day": 10,
        "venue": "Galleria degli Uffizi",
        "mediaTypes": ["Painting"],
        "keywords": ["painting", "paintings", "portrait", "vigee", "lebrun", "apah"],
    },
    "donatello_david": {
        "id": "donatello_david",
        "title": "David",
        "artist": "Donatello",
        "date": "c. 1440–1460",
        "apah": True,
        "thumb": "./assets/thumbnails/donatello_david.jpg",
        "summary": "APAH 250 landmark revival of the freestanding classical bronze nude with relaxed contrapposto.",
        "eventId": "bargello",
        "day": 9,
        "venue": "Museo Nazionale del Bargello",
        "mediaTypes": ["Sculpture"],
        "keywords": ["statue", "statues", "bronze", "sculpture", "donatello", "david", "apah"],
    },
    "pazzi_chapel": {
        "id": "pazzi_chapel",
        "title": "Pazzi Chapel",
        "artist": "Filippo Brunelleschi",
        "date": "c. 1429–1461",
        "apah": True,
        "thumb": "./assets/thumbnails/pazzi_chapel.jpg",
        "summary": "APAH 250 Early Renaissance chapter house articulating pietra serena geometric harmony and hemispherical dome.",
        "eventId": "santa_croce",
        "day": 13,
        "venue": "Basilica di Santa Croce",
        "mediaTypes": ["Architecture"],
        "keywords": ["architecture", "chapel", "brunelleschi", "pazzi", "apah", "church"],
    },
    "pontormo_entombment": {
        "id": "pontormo_entombment",
        "title": "The Entombment of Christ",
        "artist": "Jacopo da Pontormo",
        "date": "1525–1528",
        "apah": True,
        "thumb": "./assets/thumbnails/pontormo_entombment.jpg",
        "summary": "APAH 250 Mannerist altarpiece in Santa Felicita's Capponi Chapel famed for weightless swirling figures.",
        "eventId": "santa_felicita",
        "day": None,
        "venue": "Santa Felicita (Optional)",
        "mediaTypes": ["Painting"],
        "keywords": ["painting", "paintings", "mannerism", "pontormo", "entombment", "apah"],
    },
    "palazzo_rucellai_facade": {
        "id": "palazzo_rucellai_facade",
        "title": "Palazzo Rucellai Facade",
        "artist": "Leon Battista Alberti",
        "date": "c. 1446–1451",
        "apah": True,
        "thumb": "./assets/thumbnails/palazzo_rucellai.jpg",
        "summary": "Early Renaissance palazzo facade translating classical Colosseum pilasters onto domestic Florentine stone.",
        "eventId": "rucellai",
        "day": None,
        "venue": "Palazzo Rucellai (Optional)",
        "mediaTypes": ["Architecture"],
        "keywords": ["architecture", "palazzo", "alberti", "rucellai", "apah"],
    },
    "caravaggio_medusa": {
        "id": "caravaggio_medusa",
        "title": "Medusa",
        "artist": "Caravaggio",
        "date": "c. 1597",
        "apah": False,
        "thumb": "./assets/thumbnails/uffizi.jpg",
        "summary": "Oil on canvas mounted on a convex ceremonial shield capturing the severed Gorgon in Baroque chiaroscuro.",
        "eventId": "uffizi",
        "day": 10,
        "venue": "Galleria degli Uffizi",
        "mediaTypes": ["Painting"],
        "keywords": ["painting", "paintings", "caravaggio", "medusa", "baroque"],
    },
    "ghiberti_gates": {
        "id": "ghiberti_gates",
        "title": "Gates of Paradise",
        "artist": "Lorenzo Ghiberti",
        "date": "1425–1452",
        "apah": False,
        "thumb": "./assets/thumbnails/duomo.jpg",
        "summary": "Gilded bronze Baptistry east doors celebrated for linear perspective relief panels, preserved in the Opera del Duomo.",
        "eventId": "opera_duomo",
        "day": 6,
        "venue": "Museum Opera del Duomo",
        "mediaTypes": ["Sculpture"],
        "keywords": ["sculpture", "relief", "bronze", "ghiberti", "doors", "baptistry"],
    },
    "fra_angelico_annunciation": {
        "id": "fra_angelico_annunciation",
        "title": "The Annunciation",
        "artist": "Fra Angelico",
        "date": "c. 1440–1445",
        "apah": False,
        "thumb": None,
        "summary": "Serene devotional fresco painted at the head of the north dormitory corridor in the Convent of San Marco.",
        "eventId": "san_marco",
        "day": 14,
        "venue": "The Convent of San Marco",
        "mediaTypes": ["Fresco", "Painting"],
        "keywords": ["fresco", "frescos", "painting", "fra angelico", "san marco"],
    },
    "galileo_telescopes": {
        "id": "galileo_telescopes",
        "title": "Galileo's Original Telescopes & Lenses",
        "artist": "Galileo Galilei",
        "date": "1609–1610",
        "apah": False,
        "thumb": None,
        "summary": "Surviving wooden-tube refracting telescopes and objective lens used to observe Jupiter's moons.",
        "eventId": "museo_galileo",
        "day": 13,
        "venue": "Museo Galileo",
        "mediaTypes": ["Science / Anatomy"],
        "keywords": ["science", "telescope", "astronomy", "galileo", "instruments"],
    },
}

LOCATIONS = [
    # ---- Lacoste & Provence ----
    {
        "id": "lacoste_base",
        "name": "Maison Olivier (SCAD Lacoste Dorms)",
        "kind": "base",
        "section": "lacoste",
        "city": "lacoste",
        "coords": [5.272862, 43.832585],
        "day": 1,
        "dayLabel": "Home Base · Lacoste",
        "time": "Days 1–5 Lodging",
        "category": "Studio / Academic",
        "mediaTypes": ["Architecture"],
        "location": "81 Rue Saint-Trophime, 84480 Lacoste, France",
        "activity": "SCAD Lacoste dormitories and daily morning departure star in the upper village.",
        "media": "Historic Provençal stone residence architecture",
        "thumb": None,
        "keywords": ["maison olivier", "dorm", "dorms", "lacoste", "base", "scad"],
    },
    {
        "id": "lacoste_cafe",
        "name": "Café Beauregard",
        "kind": "cafe",
        "section": "lacoste",
        "city": "lacoste",
        "coords": [5.273350, 43.833120],
        "day": 1,
        "dayLabel": "Daily Dining · Lacoste",
        "time": "8:00 AM Breakfast & Evening Dinner",
        "category": "Market / Village",
        "mediaTypes": ["Architecture"],
        "location": "Rue Sainte-Trophime, 84480 Lacoste, France",
        "activity": "Host for Day 1 Welcome Dinner, daily breakfasts, and Lacoste group evening meals.",
        "media": "Provençal dining hall & village terrace",
        "thumb": None,
        "keywords": ["cafe beauregard", "dinner", "breakfast", "meal", "lacoste"],
    },
    {
        "id": "lacoste_studio",
        "name": "SCAD Studio 1 & 2",
        "kind": "event-morning",
        "section": "lacoste",
        "city": "lacoste",
        "coords": [5.273012, 43.832257],
        "day": 2,
        "dayLabel": "Day 2 & Day 4 · Lacoste",
        "time": "Morning & Studio Sessions",
        "category": "Studio / Academic",
        "mediaTypes": ["Architecture"],
        "location": "Rue du Four, 84480 Lacoste, France",
        "activity": "Course introduction, handmade sketchbook-making workshop, and afternoon critique sessions.",
        "media": "Bookbinding, graphite, ink & observational drawing",
        "thumb": None,
        "keywords": ["lacoste", "studio", "sketchbook", "workshop", "france"],
    },
    {
        "id": "lacoste_upper",
        "name": "Upper Village Walking Tour (Château de Lacoste)",
        "kind": "event-afternoon",
        "section": "lacoste",
        "city": "lacoste",
        "coords": [5.271919, 43.832380],
        "day": 2,
        "dayLabel": "Day 2 · Lacoste",
        "time": "Afternoon",
        "category": "Palace / Architecture",
        "mediaTypes": ["Architecture"],
        "location": "Chemin du Château, 84480 Lacoste, France",
        "activity": "Guided upper village architectural walking tour across SCAD Lacoste hill terraces and Château grounds.",
        "media": "11th-century limestone castle ruins & hillside vistas",
        "thumb": None,
        "keywords": ["lacoste", "chateau", "upper village", "walking tour", "architecture"],
    },
    {
        "id": "roussillon",
        "name": "Roussillon (Ochre Cliffs)",
        "kind": "event-morning",
        "section": "lacoste",
        "city": "roussillon",
        "coords": [5.292088, 43.902477],
        "day": 3,
        "dayLabel": "Day 3 · Regional Foot Excursion",
        "time": "Morning (Foot Excursion)",
        "category": "Market / Village",
        "mediaTypes": ["Architecture"],
        "location": "Roussillon, 84220 Vaucluse, France",
        "activity": "Morning foot excursion to study natural red, golden, and sienna ochre cliffs and hilltop village facades.",
        "media": "Plein-air color study, natural earth pigments",
        "thumb": None,
        "keywords": ["lacoste", "roussillon", "ochre", "cliffs", "village", "france", "walk", "foot"],
    },
    {
        "id": "pont_julien",
        "name": "Pont Julien",
        "kind": "event-afternoon",
        "section": "lacoste",
        "city": "pont_julien",
        "coords": [5.306486, 43.862724],
        "day": 3,
        "dayLabel": "Day 3 · Regional Foot Excursion",
        "time": "Afternoon (Foot Excursion)",
        "category": "Palace / Architecture",
        "mediaTypes": ["Architecture"],
        "location": "Pont Julien, 84480 Bonnieux, France",
        "activity": "Afternoon walk and field drawing at the 3 BC Roman masonry triple-arch bridge spanning the Calavon River.",
        "media": "Roman limestone arch engineering & landscape sketching",
        "thumb": None,
        "keywords": ["lacoste", "pont julien", "roman", "bridge", "arch", "france", "walk", "foot"],
    },
    {
        "id": "apt_bouquerie",
        "name": "Apt Market (Place de la Bouquerie)",
        "kind": "event-morning",
        "section": "lacoste",
        "city": "apt",
        "coords": [5.393694, 43.876444],
        "day": 4,
        "dayLabel": "Day 4 · Apt Market (Bus)",
        "time": "Morning",
        "category": "Market / Village",
        "mediaTypes": ["Architecture"],
        "location": "Place de la Bouquerie, 84400 Apt, France",
        "activity": "Morning Saturday open-air Provençal market excursion arrived by bus from Lacoste.",
        "media": "Market observational drawing, color studies",
        "thumb": None,
        "keywords": ["lacoste", "apt", "market", "bus", "provence", "france"],
    },
    {
        "id": "apt_marchands",
        "name": "Rue des Marchands Market Stalls",
        "kind": "event-morning",
        "section": "lacoste",
        "city": "apt",
        "coords": [5.396364, 43.875996],
        "day": 4,
        "dayLabel": "Day 4 · Apt Market",
        "time": "Morning Walk",
        "category": "Market / Village",
        "mediaTypes": ["Architecture"],
        "location": "Rue des Marchands, 84400 Apt, France",
        "activity": "Historic pedestrian market lane lined with Provençal textile, produce, and craft stalls.",
        "media": "Urban street perspective & figure sketching",
        "thumb": None,
        "keywords": ["apt", "marchands", "market", "stalls"],
    },
    {
        "id": "apt_cathedral",
        "name": "Cathédrale Sainte-Anne d'Apt",
        "kind": "event-morning",
        "section": "lacoste",
        "city": "apt",
        "coords": [5.397214, 43.876137],
        "day": 4,
        "dayLabel": "Day 4 · Apt Landmark",
        "time": "Morning",
        "category": "Church / Basilica",
        "mediaTypes": ["Architecture"],
        "location": "Place Gabriel Péri, 84400 Apt, France",
        "activity": "Historic Romanesque-Gothic cathedral anchoring Apt's Saturday market quarter.",
        "media": "Ecclesiastical stone vaulting & architectural sketching",
        "thumb": None,
        "keywords": ["apt", "cathedral", "sainte-anne", "church"],
    },

    # ---- Florence Mandatory ----
    {
        "id": "hotel_cavour",
        "name": "Grand Hotel Cavour",
        "kind": "base",
        "section": "florence",
        "city": "florence",
        "coords": [11.257862, 43.771096],
        "day": 15,
        "dayLabel": "Home Base · Day 15 Stationary",
        "time": "Days 5–16 Lodging & Morning Hub",
        "category": "Palace / Architecture",
        "mediaTypes": ["Architecture"],
        "location": "Via del Proconsolo, 3, 50122 Firenze FI, Italy",
        "activity": "Central Florence home base; hosts 8:00 AM daily check-ins, Day 8 Mid-Term check-in, and Day 15 Final Sketchbook Reviews & Feature Presentations.",
        "media": "13th-century Florentine palace architecture",
        "thumb": None,
        "keywords": ["hotel", "cavour", "base", "final review", "presentations", "day 15"],
    },
    {
        "id": "duomo_complex",
        "name": "Duomo Complex — Santa Maria del Fiore",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.256574, 43.773102],
        "day": 6,
        "dayLabel": "Day 6",
        "time": "Morning",
        "category": "Church / Basilica",
        "mediaTypes": ["Architecture", "Sculpture"],
        "location": "Piazza del Duomo, 50122 Firenze FI, Italy",
        "activity": "Guided Florence walking tour covering Santa Maria del Fiore (Duomo), Crypt of Santa Reparata, Giotto's Bell Tower, and Baptistry of San Giovanni.",
        "media": "Brunelleschi masonry dome, polychrome marble, bronze reliefs",
        "thumb": "./assets/thumbnails/duomo.jpg",
        "subMonuments": [
            "Cathedral of Santa Maria del Fiore",
            "Crypt of Santa Reparata",
            "Giotto's Bell Tower",
            "Baptistry of San Giovanni",
        ],
        "keywords": ["duomo", "cathedral", "church", "brunelleschi", "dome", "baptistry", "bell tower", "crypt"],
    },
    {
        "id": "opera_duomo",
        "name": "Museum Opera del Duomo",
        "kind": "event-afternoon",
        "section": "florence",
        "city": "florence",
        "coords": [11.257793, 43.773073],
        "day": 6,
        "dayLabel": "Day 6",
        "time": "Afternoon",
        "category": "Museum",
        "mediaTypes": ["Sculpture", "Architecture"],
        "location": "Piazza del Duomo, 9, 50122 Firenze FI, Italy",
        "activity": "Afternoon museum visit examining original cathedral statuary, Ghiberti's Gates of Paradise, and Michelangelo's Florentine Pietà.",
        "media": "Marble statuary, gilded bronze reliefs, architectural models",
        "thumb": "./assets/thumbnails/duomo.jpg",
        "artworkIds": ["ghiberti_gates"],
        "keywords": ["museum", "museums", "sculpture", "statue", "statues", "ghiberti", "michelangelo", "donatello"],
    },
    {
        "id": "accademia",
        "name": "Galleria dell'Accademia",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.258758, 43.776917],
        "day": 7,
        "dayLabel": "Day 7",
        "time": "Morning",
        "category": "Museum",
        "mediaTypes": ["Sculpture", "Painting"],
        "location": "Via Ricasoli, 58/60, 50122 Firenze FI, Italy",
        "activity": "Morning visit focused on Michelangelo's David, the unfinished Slaves (Prigioni), and Florentine Gothic/Renaissance panel paintings.",
        "media": "Carrara marble sculpture, tempera paintings",
        "thumb": "./assets/thumbnails/michelangelo_david.jpg",
        "artworkIds": ["michelangelo_david"],
        "keywords": ["museum", "museums", "statue", "statues", "sculpture", "david", "michelangelo", "painting"],
    },
    {
        "id": "medici_chapels",
        "name": "Medici Chapels (San Lorenzo)",
        "kind": "event-afternoon",
        "section": "florence",
        "city": "florence",
        "coords": [11.253374, 43.775022],
        "day": 7,
        "dayLabel": "Day 7",
        "time": "Afternoon",
        "category": "Church / Basilica",
        "mediaTypes": ["Architecture", "Sculpture"],
        "location": "Piazza di Madonna degli Aldobrandini, 6, 50123 Firenze FI, Italy",
        "activity": "Afternoon visit studying Michelangelo's New Sacristy tombs (Night, Day, Dawn, Dusk) and Brunelleschi's early perspective proportions at San Lorenzo.",
        "media": "Marble funerary sculpture, pietra serena architecture",
        "thumb": None,
        "keywords": ["church", "chapel", "medici", "san lorenzo", "michelangelo", "sculpture", "statue", "brunelleschi"],
    },
    {
        "id": "santa_maria_novella",
        "name": "Basilica di Santa Maria Novella",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.249373, 43.774651],
        "day": 8,
        "dayLabel": "Day 8",
        "time": "Morning",
        "category": "Church / Basilica",
        "mediaTypes": ["Architecture", "Fresco", "Painting"],
        "location": "Piazza di Santa Maria Novella, 18, 50123 Firenze FI, Italy",
        "activity": "Morning perspective drawing demo examining Alberti's geometric marble facade and Masaccio's linear-perspective Holy Trinity fresco, followed by afternoon sketchbook reviews.",
        "media": "Marble facade architecture, frescoes (Masaccio, Ghirlandaio)",
        "thumb": None,
        "keywords": ["church", "basilica", "perspective", "alberti", "masaccio", "fresco", "frescos", "demo"],
    },
    {
        "id": "bargello",
        "name": "Museo Nazionale del Bargello",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.258262, 43.770379],
        "day": 9,
        "dayLabel": "Day 9",
        "time": "Morning",
        "category": "Museum",
        "mediaTypes": ["Sculpture"],
        "location": "Via del Proconsolo, 4, 50122 Firenze FI, Italy",
        "activity": "Morning museum visit studying Italy's premier Renaissance sculpture collection, highlighted by Donatello's bronze David.",
        "media": "Bronze & marble sculpture, terracotta reliefs",
        "thumb": "./assets/thumbnails/donatello_david.jpg",
        "apahIds": ["donatello_david"],
        "keywords": ["museum", "museums", "sculpture", "statue", "statues", "donatello", "david", "apah"],
    },
    {
        "id": "la_specola",
        "name": "La Specola (Natural History Museum)",
        "kind": "event-afternoon",
        "section": "florence",
        "city": "florence",
        "coords": [11.247116, 43.764578],
        "day": 9,
        "dayLabel": "Day 9",
        "time": "Afternoon",
        "category": "Museum",
        "mediaTypes": ["Science / Anatomy", "Sculpture"],
        "location": "Via Romana, 17, 50125 Firenze FI, Italy",
        "activity": "Afternoon visit studying 18th-century anatomical wax figures and zoological collections for observational figure drawing.",
        "media": "Anatomical ceroplastics (wax sculpture), natural history specimens",
        "thumb": None,
        "keywords": ["museum", "museums", "anatomy", "wax", "science", "drawing", "specola"],
    },
    {
        "id": "uffizi",
        "name": "Galleria degli Uffizi",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.255801, 43.768313],
        "day": 10,
        "dayLabel": "Day 10",
        "time": "Morning",
        "category": "Museum",
        "mediaTypes": ["Painting", "Sculpture"],
        "location": "Piazzale degli Uffizi, 6, 50122 Firenze FI, Italy",
        "activity": "Morning museum visit examining Renaissance and Baroque masterworks, followed by independent afternoon sketchbook work.",
        "media": "Oil & tempera paintings, classical sculpture (Botticelli, Titian, Caravaggio, Lippi)",
        "thumb": "./assets/thumbnails/uffizi.jpg",
        "apahIds": [
            "venus_of_urbino",
            "fruit_and_insects",
            "birth_of_venus",
            "madonna_child_angels",
            "vigee_le_brun_self_portrait",
        ],
        "artworkIds": ["caravaggio_medusa"],
        "keywords": ["museum", "museums", "painting", "paintings", "botticelli", "venus", "titian", "caravaggio", "apah"],
    },
    {
        "id": "firenze_smn",
        "name": "Firenze Santa Maria Novella Station",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.247418, 43.777572],
        "day": 11,
        "dayLabel": "Day 11 · Rail Hub",
        "time": "Early Morning Train Departure",
        "category": "Palace / Architecture",
        "mediaTypes": ["Architecture"],
        "location": "Piazza della Stazione, 50123 Firenze FI, Italy",
        "activity": "Morning walk from Grand Hotel Cavour for regional rail departure (~1.5 hrs each way) to Siena.",
        "media": "Modernist Italian Rationalist rail terminal",
        "thumb": None,
        "keywords": ["train", "station", "smn", "siena", "rail", "day 11"],
    },
    {
        "id": "palazzo_pitti",
        "name": "Palazzo Pitti",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.250257, 43.765281],
        "day": 12,
        "dayLabel": "Day 12",
        "time": "Morning",
        "category": "Palace / Architecture",
        "mediaTypes": ["Painting", "Architecture"],
        "location": "Piazza de' Pitti, 1, 50125 Firenze FI, Italy",
        "activity": "Morning exploration of the Medici Renaissance palace and Palatine Gallery painting collection.",
        "media": "Palace architecture, High Renaissance & Baroque oil paintings (Raphael, Titian)",
        "thumb": None,
        "keywords": ["palace", "palazzo", "pitti", "museum", "painting", "medici", "architecture"],
    },
    {
        "id": "boboli_gardens",
        "name": "Boboli Gardens",
        "kind": "event-afternoon",
        "section": "florence",
        "city": "florence",
        "coords": [11.249899, 43.763278],
        "day": 12,
        "dayLabel": "Day 12",
        "time": "Afternoon",
        "category": "Garden",
        "mediaTypes": ["Architecture", "Sculpture"],
        "location": "Piazza de' Pitti, 1, 50125 Firenze FI, Italy",
        "activity": "Afternoon plein-air sketching across the Medici terraced Renaissance gardens, amphitheater, and Buontalenti's grotto.",
        "media": "Landscape architecture, stone grotto & garden statuary",
        "thumb": None,
        "keywords": ["garden", "gardens", "boboli", "sculpture", "statue", "buontalenti", "sketching"],
    },
    {
        "id": "santa_croce",
        "name": "Basilica di Santa Croce",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.263020, 43.768365],
        "day": 13,
        "dayLabel": "Day 13",
        "time": "Morning",
        "category": "Church / Basilica",
        "mediaTypes": ["Architecture", "Fresco", "Sculpture"],
        "location": "Piazza di Santa Croce, 16, 50122 Firenze FI, Italy",
        "activity": "Morning visit to the Franciscan basilica, Giotto's frescoed chapels, tombs of Michelangelo & Galileo, and Brunelleschi's Pazzi Chapel.",
        "media": "Gothic/Renaissance church architecture, Giotto frescoes, Pazzi Chapel",
        "thumb": "./assets/thumbnails/pazzi_chapel.jpg",
        "apahIds": ["pazzi_chapel"],
        "keywords": ["church", "basilica", "pazzi", "chapel", "brunelleschi", "giotto", "fresco", "apah"],
    },
    {
        "id": "museo_galileo",
        "name": "Museo Galileo",
        "kind": "event-afternoon",
        "section": "florence",
        "city": "florence",
        "coords": [11.255906, 43.767664],
        "day": 13,
        "dayLabel": "Day 13",
        "time": "Afternoon",
        "category": "Museum",
        "mediaTypes": ["Science / Anatomy"],
        "location": "Piazza dei Giudici, 1, 50122 Firenze FI, Italy",
        "activity": "Afternoon visit examining Medici scientific collections, armillary spheres, and Galileo's original telescopes.",
        "media": "Historic scientific & astronomical instruments",
        "thumb": None,
        "artworkIds": ["galileo_telescopes"],
        "keywords": ["museum", "museums", "science", "galileo", "telescope", "astronomy"],
    },
    {
        "id": "san_marco",
        "name": "The Convent of San Marco",
        "kind": "event-morning",
        "section": "florence",
        "city": "florence",
        "coords": [11.259443, 43.778474],
        "day": 14,
        "dayLabel": "Day 14",
        "time": "Morning",
        "category": "Museum",
        "mediaTypes": ["Fresco", "Painting", "Architecture"],
        "location": "Piazza San Marco, 3, 50121 Firenze FI, Italy",
        "activity": "Morning visit studying Fra Angelico's monastic frescoes and Michelozzo's library cloister, followed by open afternoon and evening Group Dinner.",
        "media": "Renaissance frescoes (Fra Angelico), cloister architecture",
        "thumb": None,
        "artworkIds": ["fra_angelico_annunciation"],
        "keywords": ["museum", "convent", "san marco", "fra angelico", "fresco", "frescos", "painting", "group dinner"],
    },

    # ---- Siena Landmarks (Day 11) ----
    {
        "id": "siena_campo",
        "name": "Piazza del Campo",
        "kind": "siena-landmark",
        "section": "florence",
        "city": "siena",
        "coords": [11.331657, 43.318947],
        "day": 11,
        "dayLabel": "Day 11 · Siena Excursion",
        "time": "Full Day (~1.5 hr train ea. way)",
        "category": "Palace / Architecture",
        "mediaTypes": ["Architecture"],
        "location": "Piazza del Campo, 53100 Siena SI, Italy",
        "activity": "UNESCO shell-shaped brick civic square explored during the Day 11 Siena guided walking tour.",
        "media": "Medieval Tuscan urban design",
        "thumb": None,
        "keywords": ["siena", "campo", "excursion", "train", "day 11"],
    },
    {
        "id": "siena_pubblico",
        "name": "Palazzo Pubblico & Torre del Mangia",
        "kind": "siena-landmark",
        "section": "florence",
        "city": "siena",
        "coords": [11.332013, 43.317997],
        "day": 11,
        "dayLabel": "Day 11 · Siena Excursion",
        "time": "Day 11 Guided Tour",
        "category": "Palace / Architecture",
        "mediaTypes": ["Architecture", "Fresco"],
        "location": "Piazza del Campo, 1, 53100 Siena SI, Italy",
        "activity": "14th-century Sienese civic palace featuring Ambrogio Lorenzetti's Good and Bad Government fresco cycle.",
        "media": "Italian Gothic brick palace, medieval civic frescoes",
        "thumb": None,
        "keywords": ["siena", "palazzo pubblico", "torre del mangia", "fresco"],
    },
    {
        "id": "siena_duomo",
        "name": "Duomo di Siena (Santa Maria Assunta)",
        "kind": "siena-landmark",
        "section": "florence",
        "city": "siena",
        "coords": [11.329090, 43.317795],
        "day": 11,
        "dayLabel": "Day 11 · Siena Excursion",
        "time": "Day 11 Guided Tour",
        "category": "Church / Basilica",
        "mediaTypes": ["Architecture", "Sculpture"],
        "location": "Piazza del Duomo, 8, 53100 Siena SI, Italy",
        "activity": "Striped polychrome marble Gothic cathedral housing Giovanni Pisano sculpture and the Piccolomini Library.",
        "media": "Polychrome marble facade, carved pulpit, inlaid floor",
        "thumb": None,
        "keywords": ["siena", "duomo", "cathedral", "church", "marble"],
    },
    {
        "id": "siena_domenico",
        "name": "Basilica di San Domenico",
        "kind": "siena-landmark",
        "section": "florence",
        "city": "siena",
        "coords": [11.326923, 43.319799],
        "day": 11,
        "dayLabel": "Day 11 · Siena Excursion",
        "time": "Day 11 Guided Tour",
        "category": "Church / Basilica",
        "mediaTypes": ["Architecture", "Fresco"],
        "location": "Piazza San Domenico, 1, 53100 Siena SI, Italy",
        "activity": "Hilltop brick basilica overlooking the Siena skyline and Duomo ridge.",
        "media": "Mendicant Gothic brickwork & panorama sketching",
        "thumb": None,
        "keywords": ["siena", "san domenico", "church", "basilica"],
    },

    # ---- Travel Hubs ----
    {
        "id": "jax",
        "name": "Jacksonville International Airport (JAX)",
        "kind": "travel-hub",
        "section": "arrival",
        "city": "jacksonville",
        "coords": [-81.693038, 30.493750],
        "day": 1,
        "dayLabel": "Day 1 · Departure",
        "time": "International Departure",
        "category": "Transit",
        "mediaTypes": [],
        "location": "Jacksonville, FL, USA",
        "activity": "Outbound departure flight to Marseille Provence Airport (MRS).",
        "media": "Transatlantic Air Travel",
        "thumb": None,
        "keywords": ["jax", "jacksonville", "airport", "flight", "day 1"],
    },
    {
        "id": "mrs",
        "name": "Marseille Provence Airport (MRS)",
        "kind": "travel-hub",
        "section": "arrival",
        "city": "marseille",
        "coords": [5.220375, 43.443305],
        "day": 1,
        "dayLabel": "Day 1 · Arrival",
        "time": "Morning Arrival → Charter Bus",
        "category": "Transit",
        "mediaTypes": [],
        "location": "Marignane, France",
        "activity": "Group arrival hub in Provence before bus transfer north into the Luberon to SCAD Lacoste.",
        "media": "Airport Arrival & Bus Transfer",
        "thumb": None,
        "keywords": ["mrs", "marseille", "airport", "bus", "day 1"],
    },
    {
        "id": "flr",
        "name": "Florence Airport (FLR — Peretola)",
        "kind": "travel-hub",
        "section": "departure",
        "city": "florence_airport",
        "coords": [11.202805, 43.809953],
        "day": 16,
        "dayLabel": "Day 16 · Departure",
        "time": "Morning Departure Flight",
        "category": "Transit",
        "mediaTypes": [],
        "location": "Via del Termine, 11, 50127 Firenze FI, Italy",
        "activity": "Return flight departure from Florence to Orlando International Airport (MCO).",
        "media": "Transatlantic Return Flight",
        "thumb": None,
        "keywords": ["flr", "florence", "airport", "departure", "day 16"],
    },
    {
        "id": "mco",
        "name": "Orlando International Airport (MCO)",
        "kind": "travel-hub",
        "section": "departure",
        "city": "orlando",
        "coords": [-81.308900, 28.431200],
        "day": 16,
        "dayLabel": "Day 16 · Return Arrival",
        "time": "Home Return",
        "category": "Transit",
        "mediaTypes": [],
        "location": "Orlando, FL, USA",
        "activity": "Final arrival back in Florida concluding the 16-day Lacoste & Florence program.",
        "media": "Program Return Arrival",
        "thumb": None,
        "keywords": ["mco", "orlando", "airport", "return", "day 16"],
    },
]

OPTIONAL_SPOTS = [
    {
        "id": "rucellai",
        "name": "Palazzo Rucellai",
        "kind": "optional-apah",
        "section": "florence",
        "city": "florence",
        "coords": [11.249510, 43.771372],
        "day": None,
        "dayLabel": "Optional · APAH 250",
        "time": "Suggested ~20 min exterior study",
        "category": "Palace / Architecture",
        "mediaTypes": ["Architecture"],
        "location": "Via della Vigna Nuova, 18, 50123 Firenze FI, Italy",
        "activity": "Independent street-level architectural study of Leon Battista Alberti's Early Renaissance palazzo facade and classical proportional grid.",
        "media": "Architecture · Rusticated pietraforte stone facade (Leon Battista Alberti, c. 1446–1451)",
        "thumb": "./assets/thumbnails/palazzo_rucellai.jpg",
        "apahIds": ["palazzo_rucellai_facade"],
        "apahSummary": "APAH 250 required work illustrating humanist revival of the Roman Colosseum's tiered Doric, Ionic, and Corinthian pilasters.",
        "keywords": ["palazzo", "rucellai", "alberti", "architecture", "apah", "optional", "extra"],
    },
    {
        "id": "santa_felicita",
        "name": "Santa Felicita — Entombment of Christ",
        "kind": "optional-apah",
        "section": "florence",
        "city": "florence",
        "coords": [11.252580, 43.766841],
        "day": None,
        "dayLabel": "Optional · APAH 250",
        "time": "Suggested ~20 min visit",
        "category": "Church / Basilica",
        "mediaTypes": ["Painting"],
        "location": "Piazza Santa Felicita, 3, 50125 Firenze FI, Italy",
        "activity": "Independent visit to the Capponi Chapel inside Santa Felicita to study Pontormo's Mannerist altarpiece in situ.",
        "media": "Oil on wood panel (Jacopo da Pontormo, 1525–1528)",
        "thumb": "./assets/thumbnails/pontormo_entombment.jpg",
        "apahIds": ["pontormo_entombment"],
        "apahSummary": "APAH 250 Mannerist painting noted for weightless figures, compressed space, and luminous pastel palette.",
        "keywords": ["church", "pontormo", "entombment", "painting", "paintings", "mannerism", "apah", "optional"],
    },
    {
        "id": "gucci",
        "name": "Palazzo Gucci",
        "kind": "optional-other",
        "section": "florence",
        "city": "florence",
        "coords": [11.256697, 43.769738],
        "day": None,
        "dayLabel": "Optional · Non-APAH",
        "time": "Open hours visit",
        "category": "Museum",
        "mediaTypes": ["Fashion / Design"],
        "location": "Piazza della Signoria, 10, 50122 Firenze FI, Italy",
        "activity": "Optional fashion & design exhibition inside Piazza della Signoria's historic Palazzo della Mercanzia.",
        "media": "Fashion archive, textile design, contemporary gallery",
        "thumb": None,
        "keywords": ["gucci", "fashion", "design", "museum", "optional", "extra", "shop"],
    },
    {
        "id": "ferragamo",
        "name": "Museo Salvatore Ferragamo",
        "kind": "optional-other",
        "section": "florence",
        "city": "florence",
        "coords": [11.251017, 43.769697],
        "day": None,
        "dayLabel": "Optional · Non-APAH",
        "time": "Open hours visit",
        "category": "Museum",
        "mediaTypes": ["Fashion / Design"],
        "location": "Piazza di Santa Trinita, 5R, 50123 Firenze FI, Italy",
        "activity": "Optional fashion & footwear design museum housed in medieval Palazzo Spini Feroni by Ponte Santa Trinita.",
        "media": "Footwear & fashion design archive, sculpture/craft exhibitions",
        "thumb": None,
        "keywords": ["ferragamo", "fashion", "design", "museum", "shoes", "optional", "extra"],
    },
    {
        "id": "foto_proconsolo",
        "name": "Fotoautomatica (Via del Proconsolo 19r)",
        "kind": "optional-other",
        "section": "florence",
        "city": "florence",
        "coords": [11.257793, 43.770722],
        "day": None,
        "dayLabel": "Optional · Photo Booth",
        "time": "~5 min stop (4.5 min print)",
        "category": "Studio / Academic",
        "mediaTypes": ["Photo Booth"],
        "location": "Via del Proconsolo, 19r, 50122 Firenze FI, Italy",
        "activity": "Restored vintage chemical black-and-white analog photo booth steps from Grand Hotel Cavour.",
        "media": "Analog silver-gelatin photo strip",
        "thumb": None,
        "keywords": ["fotoautomatica", "photo", "photo booth", "photobooth", "analog", "optional"],
    },
    {
        "id": "foto_agnolo",
        "name": "Fotoautomatica (Via dell'Agnolo / Via Verdi)",
        "kind": "optional-other",
        "section": "florence",
        "city": "florence",
        "coords": [11.262495, 43.770604],
        "day": None,
        "dayLabel": "Optional · Photo Booth",
        "time": "~5 min stop",
        "category": "Studio / Academic",
        "mediaTypes": ["Photo Booth"],
        "location": "Corner of Via dell'Agnolo & Via Giuseppe Verdi, 50122 Firenze FI",
        "activity": "Classic street-corner analog photo booth near Piazza Santa Croce.",
        "media": "Analog silver-gelatin photo strip",
        "thumb": None,
        "keywords": ["fotoautomatica", "photo", "photo booth", "photobooth", "santa croce", "optional"],
    },
    {
        "id": "foto_alinari",
        "name": "Fotoautomatica (Largo Fratelli Alinari)",
        "kind": "optional-other",
        "section": "florence",
        "city": "florence",
        "coords": [11.249942, 43.776018],
        "day": None,
        "dayLabel": "Optional · Photo Booth",
        "time": "~5 min stop",
        "category": "Studio / Academic",
        "mediaTypes": ["Photo Booth"],
        "location": "Largo Fratelli Alinari, 50123 Firenze FI, Italy",
        "activity": "Vintage analog photo booth near Santa Maria Novella & Piazza dell'Unità.",
        "media": "Analog silver-gelatin photo strip",
        "thumb": None,
        "keywords": ["fotoautomatica", "photo", "photo booth", "photobooth", "optional"],
    },
    {
        "id": "foto_stazione",
        "name": "Fotoautomatica (Piazza della Stazione)",
        "kind": "optional-other",
        "section": "florence",
        "city": "florence",
        "coords": [11.248935, 43.775873],
        "day": None,
        "dayLabel": "Optional · Photo Booth",
        "time": "~5 min stop",
        "category": "Studio / Academic",
        "mediaTypes": ["Photo Booth"],
        "location": "Piazza della Stazione, 56r/57r, 50123 Firenze FI, Italy",
        "activity": "Restored analog photo booth outside Firenze SMN rail station.",
        "media": "Analog silver-gelatin photo strip",
        "thumb": None,
        "keywords": ["fotoautomatica", "photo", "photo booth", "photobooth", "station", "optional"],
    },
    {
        "id": "foto_santa_monaca",
        "name": "Fotoautomatica (Via Santa Monaca)",
        "kind": "optional-other",
        "section": "florence",
        "city": "florence",
        "coords": [11.245041, 43.768014],
        "day": None,
        "dayLabel": "Optional · Photo Booth",
        "time": "~5 min stop",
        "category": "Studio / Academic",
        "mediaTypes": ["Photo Booth"],
        "location": "Via Santa Monaca, Oltrarno, 50124 Firenze FI, Italy",
        "activity": "Oltrarno analog photo booth in San Frediano / Santo Spirito.",
        "media": "Analog silver-gelatin photo strip",
        "thumb": None,
        "keywords": ["fotoautomatica", "photo", "photo booth", "photobooth", "oltrarno", "optional"],
    },
]

# Day schedules: chronological stop loop per walkable day
WALKABLE_LOOPS = {
    2: [("lacoste_base", "lacoste_studio"), ("lacoste_studio", "lacoste_upper"), ("lacoste_upper", "lacoste_base")],
    3: [("lacoste_base", "roussillon"), ("roussillon", "pont_julien"), ("pont_julien", "lacoste_base")],
    6: [("hotel_cavour", "duomo_complex"), ("duomo_complex", "opera_duomo"), ("opera_duomo", "hotel_cavour")],
    7: [("hotel_cavour", "accademia"), ("accademia", "medici_chapels"), ("medici_chapels", "hotel_cavour")],
    8: [("hotel_cavour", "santa_maria_novella"), ("santa_maria_novella", "hotel_cavour")],
    9: [("hotel_cavour", "bargello"), ("bargello", "la_specola"), ("la_specola", "hotel_cavour")],
    10: [("hotel_cavour", "uffizi"), ("uffizi", "hotel_cavour")],
    12: [("hotel_cavour", "palazzo_pitti"), ("palazzo_pitti", "boboli_gardens"), ("boboli_gardens", "hotel_cavour")],
    13: [("hotel_cavour", "santa_croce"), ("santa_croce", "museo_galileo"), ("museo_galileo", "hotel_cavour")],
    14: [("hotel_cavour", "san_marco"), ("san_marco", "hotel_cavour")],
}

OPEN_AFTERNOON_DAYS = {8, 10, 14}

ITINERARY_META = [
    {"day": 1, "section": "lacoste", "tabSection": "arrival", "mode": "plane+bus", "scopeType": "travel", "majorTravel": True, "title": "US → Marseille → SCAD Lacoste", "pill": "Day 1 · US → Lacoste", "baseId": "lacoste_base", "markerIds": ["jax", "mrs", "lacoste_base"], "summary": "Transatlantic flight JAX → MRS followed by group charter bus north into the Luberon to Maison Olivier, orientation, and Welcome Dinner at Café Beauregard."},
    {"day": 2, "section": "lacoste", "tabSection": "lacoste", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "SCAD Studios & Upper Village Tour", "pill": "Day 2 · Lacoste", "baseId": "lacoste_base", "markerIds": ["lacoste_base", "lacoste_cafe", "lacoste_studio", "lacoste_upper"], "summary": "Morning sketchbook-making workshop at SCAD Studio 1 & 2, afternoon guided Upper Village walking tour around Château de Lacoste, and evening dinner at Café Beauregard."},
    {"day": 3, "section": "lacoste", "tabSection": "lacoste", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Luberon Foot Excursion · Roussillon & Pont Julien", "pill": "Day 3 · Lacoste ↔ Roussillon & Pont Julien (Foot)", "baseId": "lacoste_base", "markerIds": ["lacoste_base", "roussillon", "pont_julien"], "summary": "Full-day walking excursion across the Luberon valley from Lacoste to the ochre cliffs of Roussillon, afternoon Roman stone bridge field study at Pont Julien, and evening walk back to Lacoste."},
    {"day": 4, "section": "lacoste", "tabSection": "lacoste", "mode": "bus", "scopeType": "travel", "majorTravel": False, "title": "Apt Saturday Market & Studio Wrapping", "pill": "Day 4 · Lacoste ↔ Apt (Bus)", "baseId": "lacoste_base", "markerIds": ["lacoste_base", "apt_bouquerie", "apt_marchands", "apt_cathedral"], "summary": "Morning charter bus to Apt's Saturday market (Place de la Bouquerie), afternoon studio wrapping in Lacoste, and packing for departure to Florence."},
    {"day": 5, "section": "florence", "tabSection": "transit", "mode": "bus", "scopeType": "travel", "majorTravel": True, "title": "Lacoste → Florence Coach Transfer", "pill": "Day 5 · Lacoste → Florence (~8 hrs)", "baseId": "hotel_cavour", "markerIds": ["lacoste_base", "hotel_cavour"], "summary": "Full-day overland charter bus (~8 hrs) across Provence and Northern Italy, checking into Grand Hotel Cavour in historic Florence."},
    {"day": 6, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Duomo Complex & Museum Opera del Duomo", "pill": "Day 6 · Florence (Duomo)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "duomo_complex", "opera_duomo"], "summary": "Morning walking tour covering Cathedral of Santa Maria del Fiore, Crypt of Santa Reparata, Giotto's Bell Tower, and Baptistry; afternoon at Museum Opera del Duomo."},
    {"day": 7, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Accademia & Medici Chapels", "pill": "Day 7 · Florence (Accademia & San Lorenzo)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "accademia", "medici_chapels"], "summary": "Morning study of Michelangelo's David at Galleria dell'Accademia; afternoon architectural and sculptural study at the Medici Chapels (San Lorenzo)."},
    {"day": 8, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Santa Maria Novella & Mid-Term Reviews", "pill": "Day 8 · Florence (Santa Maria Novella)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "santa_maria_novella"], "summary": "Morning linear-perspective demo at Basilica di Santa Maria Novella; open afternoon for independent sketchbook work and Mid-Term Reviews."},
    {"day": 9, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Bargello & La Specola", "pill": "Day 9 · Florence (Bargello & La Specola)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "bargello", "la_specola"], "summary": "Morning sculptural study including Donatello's bronze David at the Bargello; afternoon crossing the Ponte Vecchio to study anatomical wax sculptures at La Specola."},
    {"day": 10, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Galleria degli Uffizi & Sketchbook Studio", "pill": "Day 10 · Florence (Uffizi)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "uffizi"], "summary": "Morning deep dive into Renaissance & Baroque APAH masterworks at the Uffizi; open afternoon for independent sketchbook work and nearby optional studies."},
    {"day": 11, "section": "florence", "tabSection": "florence", "mode": "train", "scopeType": "travel", "majorTravel": True, "title": "Florence ↔ Siena Rail Excursion", "pill": "Day 11 · Florence ↔ Siena (Train)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "siena_campo", "siena_pubblico", "siena_duomo", "siena_domenico"], "summary": "Full-day train excursion (~1.5 hrs each way via Firenze SMN) to UNESCO Siena. Click Florence for the hotel-to-station walk or Siena for tour landmarks."},
    {"day": 12, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Palazzo Pitti & Boboli Gardens", "pill": "Day 12 · Florence (Pitti & Boboli)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "palazzo_pitti", "boboli_gardens"], "summary": "Morning exploration of the Palatine Gallery at Palazzo Pitti; afternoon plein-air sketching across the terraced Boboli Gardens."},
    {"day": 13, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Basilica di Santa Croce & Museo Galileo", "pill": "Day 13 · Florence (Santa Croce & Galileo)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "santa_croce", "museo_galileo"], "summary": "Morning visit to Santa Croce and Brunelleschi's Pazzi Chapel (APAH); afternoon instrument drawing at Museo Galileo along the Arno."},
    {"day": 14, "section": "florence", "tabSection": "florence", "mode": "foot", "scopeType": "walkable", "majorTravel": False, "title": "Convent of San Marco & Group Dinner", "pill": "Day 14 · Florence (San Marco)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "san_marco"], "specialNote": "Evening Group Dinner celebrates the final night in Florence (confirm meeting time with faculty).", "summary": "Morning visit to Fra Angelico's monastic frescoes at San Marco, open final afternoon before the evening Group Dinner."},
    {"day": 15, "section": "florence", "tabSection": "florence", "mode": "stationary", "scopeType": "walkable", "majorTravel": False, "title": "Final Reviews & Project Feature Presentations", "pill": "Day 15 · Florence (Final Reviews at Cavour)", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour"], "specialNote": "Stationary work day centered at Grand Hotel Cavour: Final Sketchbook Reviews, Project Feature Presentations, and luggage packing.", "summary": "Final Sketchbook Reviews and Project Feature Presentations at Grand Hotel Cavour, plus open Florence buffer before departure."},
    {"day": 16, "section": "florence", "tabSection": "departure", "mode": "plane+bus", "scopeType": "travel", "majorTravel": True, "title": "Florence (FLR) → Orlando (MCO)", "pill": "Day 16 · Florence → US", "baseId": "hotel_cavour", "markerIds": ["hotel_cavour", "flr", "mco"], "summary": "Morning checkout from Grand Hotel Cavour to Florence Airport (FLR) for return flight to Orlando (MCO)."},
]


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(WEB_DATA_DIR, exist_ok=True)
    cache = load_cache()
    loc_by_id = {loc["id"]: loc for loc in LOCATIONS}
    opt_by_id = {opt["id"]: opt for opt in OPTIONAL_SPOTS}
    all_by_id = {**loc_by_id, **opt_by_id}

    with open(P4_OUTLINES_PATH, encoding="utf-8") as f:
        outlines = json.load(f)

    route_features = []

    def add_route_feature(props, coords):
        mode = props.get("mode")
        if mode in ("bus", "train"):
            coords = simplify_coords(coords, 16.0, decimals=5)
        elif mode == "foot":
            coords = simplify_coords(coords, 1.2, decimals=5)
        route_features.append(
            {
                "type": "Feature",
                "properties": props,
                "geometry": {"type": "LineString", "coordinates": coords},
            }
        )

    # 1. Compute real Base -> Stop distances for EVERY walkable stop (for Total Trip / Section views!)
    for item in LOCATIONS + OPTIONAL_SPOTS:
        if item["kind"] in ("base", "travel-hub", "siena-landmark") or item["city"] == "apt":
            if item["kind"] == "base":
                item["distanceFromBaseM"] = 0.0
                item["distanceFromBaseLabel"] = "0 ft · Home Base"
                item["durationFromBaseMin"] = 0
            continue
        base_id = "lacoste_base" if item["section"] == "lacoste" else "hotel_cavour"
        rt = fetch_osrm(cache, "foot", all_by_id[base_id]["coords"], item["coords"])
        item["distanceFromBaseM"] = rt["distance_m"]
        item["distanceFromBaseLabel"] = meters_to_imperial(rt["distance_m"])
        item["durationFromBaseMin"] = max(1, round((rt["osrm_seconds"] * BUFFER_MULTIPLIER) / 60.0))

    # 2. Compute walkable daily loop legs (Days 2, 6..10, 12..14) + Day 11 Florence SMN walk
    day_totals = {}
    prev_stop_by_day_stop = {}

    for day_num, pairs in WALKABLE_LOOPS.items():
        day_m = 0.0
        day_min = 0
        for leg_idx, (from_id, to_id) in enumerate(pairs):
            rt = fetch_osrm(cache, "foot", all_by_id[from_id]["coords"], all_by_id[to_id]["coords"])
            buf_min = max(1, round((rt["osrm_seconds"] * BUFFER_MULTIPLIER) / 60.0))
            imp = meters_to_imperial(rt["distance_m"])
            day_m += rt["distance_m"]
            day_min += buf_min
            phase = (
                "base-to-morning"
                if leg_idx == 0
                else ("morning-to-afternoon" if len(pairs) == 3 and leg_idx == 1 else "afternoon-to-base")
            )
            add_route_feature(
                {
                    "id": f"day{day_num}_leg{leg_idx}",
                    "scope": f"day{day_num}",
                    "day": day_num,
                    "legIndex": leg_idx,
                    "mode": "foot",
                    "phase": phase,
                    "fromId": from_id,
                    "toId": to_id,
                    "origin": all_by_id[from_id]["name"],
                    "destination": all_by_id[to_id]["name"],
                    "distance_m": rt["distance_m"],
                    "distance_label": imp,
                    "osrm_seconds": rt["osrm_seconds"],
                    "buffered_min": buf_min,
                },
                rt["coordinates"],
            )
            if to_id != ("lacoste_base" if day_num in (2, 3) else "hotel_cavour"):
                prev_stop_by_day_stop[f"{day_num}:{to_id}"] = {
                    "fromId": from_id,
                    "fromName": all_by_id[from_id]["name"],
                    "distance_m": rt["distance_m"],
                    "distance_label": imp,
                    "buffered_min": buf_min,
                }
        day_totals[day_num] = {
            "total_m": round(day_m, 1),
            "total_label": meters_to_imperial(day_m),
            "total_min": day_min,
        }

    # Day 5 Florence arrival drill-down plate (Firenze SMN Station -> Grand Hotel Cavour)
    d5_rt = fetch_osrm(cache, "foot", all_by_id["firenze_smn"]["coords"], all_by_id["hotel_cavour"]["coords"])
    d5_buf_min = max(1, round((d5_rt["osrm_seconds"] * BUFFER_MULTIPLIER) / 60.0))
    add_route_feature(
        {
            "id": "day5_plate_leg0",
            "scope": "day5_florence_plate",
            "day": 5,
            "legIndex": 0,
            "mode": "foot",
            "phase": "morning-to-afternoon",
            "fromId": "firenze_smn",
            "toId": "hotel_cavour",
            "origin": all_by_id["firenze_smn"]["name"],
            "destination": all_by_id["hotel_cavour"]["name"],
            "distance_m": d5_rt["distance_m"],
            "distance_label": meters_to_imperial(d5_rt["distance_m"]),
            "osrm_seconds": d5_rt["osrm_seconds"],
            "buffered_min": d5_buf_min,
        },
        d5_rt["coordinates"],
    )

    # Day 11 Florence drill-down plate (Cavour -> SMN -> Cavour)
    for leg_idx, (from_id, to_id) in enumerate([("hotel_cavour", "firenze_smn"), ("firenze_smn", "hotel_cavour")]):
        rt = fetch_osrm(cache, "foot", all_by_id[from_id]["coords"], all_by_id[to_id]["coords"])
        buf_min = max(1, round((rt["osrm_seconds"] * BUFFER_MULTIPLIER) / 60.0))
        add_route_feature(
            {
                "id": f"day11_plate_leg{leg_idx}",
                "scope": "day11_florence_plate",
                "day": 11,
                "legIndex": leg_idx,
                "mode": "foot",
                "phase": "base-to-morning" if leg_idx == 0 else "afternoon-to-base",
                "fromId": from_id,
                "toId": to_id,
                "origin": all_by_id[from_id]["name"],
                "destination": all_by_id[to_id]["name"],
                "distance_m": rt["distance_m"],
                "distance_label": meters_to_imperial(rt["distance_m"]),
                "osrm_seconds": rt["osrm_seconds"],
                "buffered_min": buf_min,
            },
            rt["coordinates"],
        )

    # 3. Compute Travel Corridors (Air + Bus + Train) for Day 1, 3, 4, 5, 11, 16 + Entire Trip
    jax_mrs_m = round(haversine_m(loc_by_id["jax"]["coords"], loc_by_id["mrs"]["coords"]), 1)
    add_route_feature(
        {
            "id": "day1_jax_mrs",
            "scope": "day1",
            "day": 1,
            "legIndex": 0,
            "mode": "plane",
            "fromId": "jax",
            "toId": "mrs",
            "origin": loc_by_id["jax"]["name"],
            "destination": loc_by_id["mrs"]["name"],
            "distance_m": jax_mrs_m,
            "distance_label": meters_to_imperial(jax_mrs_m),
            "buffered_min": 570,
            "duration_text": "~9.5 hrs flight corridor",
        },
        great_circle_arc(loc_by_id["jax"]["coords"], loc_by_id["mrs"]["coords"]),
    )

    mrs_lac = fetch_osrm(cache, "car", loc_by_id["mrs"]["coords"], loc_by_id["lacoste_base"]["coords"])
    add_route_feature(
        {
            "id": "day1_mrs_lac",
            "scope": "day1",
            "day": 1,
            "legIndex": 1,
            "mode": "bus",
            "fromId": "mrs",
            "toId": "lacoste_base",
            "origin": loc_by_id["mrs"]["name"],
            "destination": "SCAD Lacoste (Maison Olivier)",
            "distance_m": mrs_lac["distance_m"],
            "distance_label": meters_to_imperial(mrs_lac["distance_m"]),
            "buffered_min": max(35, round(mrs_lac["osrm_seconds"] / 60.0)),
            "duration_text": "~1.2 hr charter bus",
        },
        mrs_lac["coordinates"],
    )

    # Day 4 Bus: Lacoste <-> Apt
    lac_apt = fetch_osrm(cache, "car", loc_by_id["lacoste_base"]["coords"], loc_by_id["apt_bouquerie"]["coords"])
    add_route_feature(
        {
            "id": "day4_lac_apt",
            "scope": "day4",
            "day": 4,
            "legIndex": 0,
            "mode": "bus",
            "fromId": "lacoste_base",
            "toId": "apt_bouquerie",
            "origin": loc_by_id["lacoste_base"]["name"],
            "destination": loc_by_id["apt_bouquerie"]["name"],
            "distance_m": lac_apt["distance_m"],
            "distance_label": meters_to_imperial(lac_apt["distance_m"]),
            "buffered_min": max(15, round(lac_apt["osrm_seconds"] / 60.0)),
            "duration_text": "~17 min charter bus ea. way",
        },
        lac_apt["coordinates"],
    )

    # Day 5 Bus: Lacoste -> Florence
    lac_flr = fetch_osrm(cache, "car", loc_by_id["lacoste_base"]["coords"], loc_by_id["hotel_cavour"]["coords"])
    add_route_feature(
        {
            "id": "day5_lac_flr",
            "scope": "day5",
            "day": 5,
            "legIndex": 0,
            "mode": "bus",
            "fromId": "lacoste_base",
            "toId": "hotel_cavour",
            "origin": "SCAD Lacoste (Maison Olivier)",
            "destination": "Grand Hotel Cavour, Florence",
            "distance_m": lac_flr["distance_m"],
            "distance_label": meters_to_imperial(lac_flr["distance_m"]),
            "buffered_min": 480,
            "duration_text": "~8 hrs charter bus",
        },
        lac_flr["coordinates"],
    )

    # Day 11 Train: Florence <-> Siena
    flr_sie = fetch_osrm(cache, "car", loc_by_id["firenze_smn"]["coords"], loc_by_id["siena_campo"]["coords"])
    add_route_feature(
        {
            "id": "day11_flr_sie",
            "scope": "day11",
            "day": 11,
            "legIndex": 0,
            "mode": "train",
            "fromId": "firenze_smn",
            "toId": "siena_campo",
            "origin": "Florence (Firenze SMN)",
            "destination": "Siena Historic Center",
            "distance_m": flr_sie["distance_m"],
            "distance_label": meters_to_imperial(flr_sie["distance_m"]),
            "buffered_min": 90,
            "duration_text": "~1.5 hrs regional train ea. way",
        },
        flr_sie["coordinates"],
    )

    # Day 16 Flight + Airport transit: Cavour -> FLR -> MCO
    cavour_flr = fetch_osrm(cache, "car", loc_by_id["hotel_cavour"]["coords"], loc_by_id["flr"]["coords"])
    add_route_feature(
        {
            "id": "day16_cavour_flr",
            "scope": "day16",
            "day": 16,
            "legIndex": 0,
            "mode": "bus",
            "fromId": "hotel_cavour",
            "toId": "flr",
            "origin": loc_by_id["hotel_cavour"]["name"],
            "destination": loc_by_id["flr"]["name"],
            "distance_m": cavour_flr["distance_m"],
            "distance_label": meters_to_imperial(cavour_flr["distance_m"]),
            "buffered_min": max(20, round(cavour_flr["osrm_seconds"] / 60.0)),
            "duration_text": "~25 min airport transfer",
        },
        cavour_flr["coordinates"],
    )
    flr_mco_m = round(haversine_m(loc_by_id["flr"]["coords"], loc_by_id["mco"]["coords"]), 1)
    add_route_feature(
        {
            "id": "day16_flr_mco",
            "scope": "day16",
            "day": 16,
            "legIndex": 1,
            "mode": "plane",
            "fromId": "flr",
            "toId": "mco",
            "origin": loc_by_id["flr"]["name"],
            "destination": loc_by_id["mco"]["name"],
            "distance_m": flr_mco_m,
            "distance_label": meters_to_imperial(flr_mco_m),
            "buffered_min": 660,
            "duration_text": "~11 hrs return flight corridor",
        },
        great_circle_arc(loc_by_id["flr"]["coords"], loc_by_id["mco"]["coords"]),
    )

    # 4. Pre-compute Ranked Ideal Opportunities & Detour Paths for ALL 9 Florence Optional Spots
    florence_days = [6, 7, 8, 9, 10, 12, 13, 14]
    for opt in OPTIONAL_SPOTS:
        candidates = []
        for day_num in florence_days:
            pairs = WALKABLE_LOOPS[day_num]
            best_for_day = None
            for leg_idx, (a_id, b_id) in enumerate(pairs):
                base_rt = fetch_osrm(cache, "foot", all_by_id[a_id]["coords"], all_by_id[b_id]["coords"])
                in_rt = fetch_osrm(cache, "foot", all_by_id[a_id]["coords"], opt["coords"])
                out_rt = fetch_osrm(cache, "foot", opt["coords"], all_by_id[b_id]["coords"])
                extra_m = max(0.0, (in_rt["distance_m"] + out_rt["distance_m"]) - base_rt["distance_m"])
                extra_s = max(0.0, (in_rt["osrm_seconds"] + out_rt["osrm_seconds"]) - base_rt["osrm_seconds"])
                extra_min = round((extra_s * BUFFER_MULTIPLIER) / 60.0)
                if day_num in OPEN_AFTERNOON_DAYS:
                    slot = f"Day {day_num} · Open Afternoon"
                    score = extra_m - 180.0
                else:
                    slot = f"Day {day_num} · Between Stops"
                    score = extra_m
                cand = {
                    "day": day_num,
                    "dayLabel": slot,
                    "fromId": a_id,
                    "fromName": all_by_id[a_id]["name"],
                    "toId": b_id,
                    "toName": all_by_id[b_id]["name"],
                    "extra_m": round(extra_m, 1),
                    "extra_dist_label": "0 ft" if extra_m < 15 else meters_to_imperial(extra_m),
                    "extra_min": max(0, extra_min),
                    "detourCoordinates": simplify_coords(in_rt["coordinates"][:-1] + out_rt["coordinates"], 1.5, decimals=5),
                    "detail": (
                        f"+{meters_to_imperial(extra_m)} (+{max(1, extra_min)} min) via {all_by_id[a_id]['name']}"
                        if extra_m >= 15
                        else f"Directly along route from {all_by_id[a_id]['name']} (0 min detour)"
                    ),
                    "_score": score,
                }
                if best_for_day is None or cand["_score"] < best_for_day["_score"]:
                    best_for_day = cand
            candidates.append(best_for_day)

        candidates.sort(key=lambda c: c["_score"])
        top3 = candidates[:3]
        for c in top3:
            c.pop("_score", None)
        opt["opportunities"] = top3

    # 5. Compute Exact Walkable Bounding Extents (Markers + Outlines + Routes)
    lacoste_plate_pts = [loc_by_id[i]["coords"] for i in ["lacoste_base", "lacoste_cafe", "lacoste_studio", "lacoste_upper"]]
    for mid in ["lacoste_base", "lacoste_cafe", "lacoste_studio", "lacoste_upper"]:
        if mid in outlines:
            g = outlines[mid]["geometry"]
            lacoste_plate_pts.extend(pt for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]) for r in poly for pt in r)
    for feat in route_features:
        if feat["properties"].get("day") == 2:
            lacoste_plate_pts.extend(feat["geometry"]["coordinates"])

    florence_pts = [item["coords"] for item in LOCATIONS + OPTIONAL_SPOTS if item["city"] == "florence"]
    for item in LOCATIONS + OPTIONAL_SPOTS:
        if item["city"] == "florence" and item["id"] in outlines:
            g = outlines[item["id"]]["geometry"]
            florence_pts.extend(pt for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]) for r in poly for pt in r)

    apt_pts = [loc_by_id[i]["coords"] for i in ["apt_bouquerie", "apt_marchands", "apt_cathedral"]]
    siena_pts = [loc_by_id[i]["coords"] for i in ["siena_campo", "siena_pubblico", "siena_duomo", "siena_domenico"]]

    itinerary_days = []
    for meta in ITINERARY_META:
        dnum = meta["day"]
        entry = dict(meta)
        if dnum in day_totals:
            entry["totalDistanceM"] = day_totals[dnum]["total_m"]
            entry["totalDistanceLabel"] = day_totals[dnum]["total_label"]
            entry["totalBufferedMin"] = day_totals[dnum]["total_min"]
        else:
            entry["totalDistanceM"] = None
            entry["totalDistanceLabel"] = None
            entry["totalBufferedMin"] = None

        if meta["scopeType"] == "walkable":
            pts = [all_by_id[mid]["coords"] for mid in meta["markerIds"] if mid in all_by_id]
            for mid in meta["markerIds"]:
                if mid in outlines:
                    g = outlines[mid]["geometry"]
                    pts.extend(pt for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]) for r in poly for pt in r)
            for feat in route_features:
                if feat["properties"].get("scope") == f"day{dnum}":
                    pts.extend(feat["geometry"]["coordinates"])
            if dnum == 2:
                entry["rectBounds"] = compute_extent(lacoste_plate_pts, 0.08, 0.0011)
            elif dnum == 3:
                entry["rectBounds"] = compute_extent(pts, 0.08, 0.0020)
            else:
                entry["rectBounds"] = compute_extent(pts, 0.10, 0.0014)
        itinerary_days.append(entry)

    day3_pts = [
        all_by_id[mid]["coords"] for mid in ("lacoste_base", "roussillon", "pont_julien") if mid in all_by_id
    ] + [c for f in route_features if f["properties"].get("scope") == "day3" for c in f["geometry"]["coordinates"]]

    itinerary_doc = {
        "tripTitle": "SCAD FOUN-SAV 361 — Lacoste & Florence",
        "extents": {
            "lacoste_village": compute_extent(lacoste_plate_pts, 0.08, 0.0012),
            "day3_luberon": compute_extent(day3_pts, 0.08, 0.0020),
            "florence_section": compute_extent(florence_pts, 0.08, 0.0016),
            "apt_plate": compute_extent(apt_pts, 0.14, 0.0016),
            "siena_plate": compute_extent(siena_pts, 0.12, 0.0015),
            "roussillon_plate": compute_extent([loc_by_id["roussillon"]["coords"]], 0.12, 0.0020),
            "pont_julien_plate": compute_extent([loc_by_id["pont_julien"]["coords"]], 0.12, 0.0018),
            "day5_florence_plate": compute_extent(
                [loc_by_id["firenze_smn"]["coords"], loc_by_id["hotel_cavour"]["coords"]]
                + [c for f in route_features if f["properties"].get("scope") == "day5_florence_plate" for c in f["geometry"]["coordinates"]],
                0.10,
                0.0015,
            ),
            "day11_florence_plate": compute_extent(
                [loc_by_id["hotel_cavour"]["coords"], loc_by_id["firenze_smn"]["coords"]]
                + [c for f in route_features if f["properties"].get("scope") == "day11_florence_plate" for c in f["geometry"]["coordinates"]],
                0.10,
                0.0015,
            ),
        },
        "days": itinerary_days,
        "prevStopMap": prev_stop_by_day_stop,
        "artworks": ARTWORKS,
    }

    # Attach Day 2/6..14 prev-stop summary directly onto locations too for convenience
    save_cache(cache)

    with open(os.path.join(DATA_DIR, "itinerary.json"), "w", encoding="utf-8") as f:
        json.dump(itinerary_doc, f, separators=(",", ":"))
    with open(os.path.join(DATA_DIR, "locations.json"), "w", encoding="utf-8") as f:
        json.dump(LOCATIONS, f, separators=(",", ":"))
    with open(os.path.join(DATA_DIR, "optional_spots.json"), "w", encoding="utf-8") as f:
        json.dump(OPTIONAL_SPOTS, f, separators=(",", ":"))
    with open(os.path.join(DATA_DIR, "outlines.json"), "w", encoding="utf-8") as f:
        json.dump(outlines, f, separators=(",", ":"))
    with open(os.path.join(DATA_DIR, "routes.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": route_features}, f, separators=(",", ":"))

    for fname in ("itinerary.json", "locations.json", "optional_spots.json", "outlines.json", "routes.geojson"):
        shutil.copy2(os.path.join(DATA_DIR, fname), os.path.join(WEB_DATA_DIR, fname))

    print(f"Built production dataset in {DATA_DIR} and mirrored to {WEB_DATA_DIR}")
    print(f"Locations: {len(LOCATIONS)} | Optional: {len(OPTIONAL_SPOTS)} | Outlines: {len(outlines)} | Route features: {len(route_features)}")


if __name__ == "__main__":
    main()
