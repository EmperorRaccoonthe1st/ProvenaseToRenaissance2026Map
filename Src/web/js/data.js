export const CATEGORIES = [
  "Museum",
  "Church / Basilica",
  "Garden",
  "Palace / Architecture",
  "Market / Village",
  "Studio / Academic",
  "Transit",
];

export const MEDIA_FILTERS = [
  "Painting",
  "Sculpture",
  "Fresco",
  "Architecture",
  "Science / Anatomy",
  "Fashion / Design",
  "Photo Booth",
];

export const QUICK_SUGGESTIONS = [
  "David",
  "Uffizi",
  "Sculpture",
  "Fotoautomatica",
  "APAH",
  "Lacoste",
];

export const DETAIL_STYLE_LAYERS = [
  "park",
  "landuse_residential",
  "landcover_wood",
  "building",
  "aeroway-taxiway",
  "aeroway-runway-casing",
  "aeroway-area",
  "aeroway-runway",
  "road_area_pier",
  "road_pier",
  "highway_path",
  "highway_minor",
  "highway_major_casing",
  "highway_major_inner",
  "highway_major_subtle",
  "highway_motorway_casing",
  "highway_motorway_inner",
  "highway_motorway_subtle",
  "tunnel_motorway_casing",
  "tunnel_motorway_inner",
  "highway_motorway_bridge_casing",
  "highway_motorway_bridge_inner",
  "railway_transit",
  "railway_transit_dashline",
  "railway_service",
  "railway_service_dashline",
  "railway",
  "railway_dashline",
  "highway-name-path",
  "highway-name-minor",
  "highway-name-major",
  "highway-shield-non-us",
  "highway-shield-us-interstate",
  "road_shield_us",
  "airport",
  "label_other",
  "label_village",
  "label_town",
];

const SYNONYM_MAP = {
  statue: ["statue", "statues", "sculpture"],
  statues: ["statue", "statues", "sculpture"],
  sculpture: ["sculpture", "statue", "statues"],
  painting: ["painting", "paintings"],
  paintings: ["painting", "paintings"],
  fresco: ["fresco", "frescos", "frescoes"],
  frescos: ["fresco", "frescos", "frescoes"],
  frescoes: ["fresco", "frescos", "frescoes"],
  museum: ["museum", "museums"],
  museums: ["museum", "museums"],
  booth: ["photo booth", "photobooth", "fotoautomatica"],
  booths: ["photo booth", "photobooth", "fotoautomatica"],
  photobooth: ["photo booth", "photobooth", "fotoautomatica"],
  photo: ["photo", "photo booth", "fotoautomatica"],
  garden: ["garden", "gardens", "boboli"],
  churches: ["church", "basilica"],
};

export async function loadTripData() {
  const [itinerary, locations, optionals, outlines, routes] = await Promise.all([
    fetch("./data/itinerary.json").then((r) => r.json()),
    fetch("./data/locations.json").then((r) => r.json()),
    fetch("./data/optional_spots.json").then((r) => r.json()),
    fetch("./data/outlines.json").then((r) => r.json()),
    fetch("./data/routes.geojson").then((r) => r.json()),
  ]);

  const artworks = itinerary.artworks || {};
  const byId = {};
  const allStops = [];

  locations.forEach((l) => {
    const rec = { ...l, isOptional: false };
    rec._haystack = itemSearchHaystack(rec, artworks);
    byId[l.id] = rec;
    allStops.push(rec);
  });
  optionals.forEach((o) => {
    const rec = { ...o, isOptional: true };
    rec._haystack = itemSearchHaystack(rec, artworks);
    byId[o.id] = rec;
    allStops.push(rec);
  });

  Object.values(artworks).forEach((art) => {
    art._haystack = [
      art.title,
      art.artist,
      art.date,
      art.venue,
      art.summary,
      art.apah ? "apah" : "",
      ...(art.mediaTypes || []),
      ...(art.keywords || []),
    ]
      .join(" ")
      .toLowerCase();
  });

  (routes.features || []).forEach((feat) => {
    const coords = feat.geometry?.coordinates;
    if (!coords || coords.length === 0) return;
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (let i = 0; i < coords.length; i++) {
      const lon = coords[i][0];
      const lat = coords[i][1];
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    feat._bbox = [minLon, minLat, maxLon, maxLat];
  });

  const daysByNum = Object.fromEntries(itinerary.days.map((d) => [d.day, d]));

  return {
    itinerary,
    locations,
    optionals,
    allStops,
    byId,
    artworks,
    outlines,
    routes,
    daysByNum,
  };
}

export function expandTokens(raw) {
  return raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => SYNONYM_MAP[tok] || [tok]);
}

export function itemPassesLayerToggle(item, filters) {
  if (item.kind === "optional-apah") return filters.showApahOptional;
  if (item.kind === "optional-other") return filters.showOtherOptional;
  return true;
}

export function itemPassesFilters(item, filters) {
  if (!itemPassesLayerToggle(item, filters)) return false;
  if (filters.categories.size > 0 && !filters.categories.has(item.category)) return false;
  if (filters.mediaTypes.size > 0) {
    const media = item.mediaTypes || [];
    if (!media.some((m) => filters.mediaTypes.has(m))) return false;
  }
  return true;
}

export function itemSearchHaystack(item, artworks) {
  const artText = [...(item.apahIds || []), ...(item.artworkIds || [])]
    .map((id) => artworks[id])
    .filter(Boolean)
    .map((a) => `${a.title} ${a.artist} ${a.date} ${a.apah ? "apah" : ""}`)
    .join(" ");
  return [
    item.name,
    item.dayLabel,
    item.category,
    item.location,
    item.activity,
    item.media,
    ...(item.mediaTypes || []),
    ...(item.subMonuments || []),
    ...(item.keywords || []),
    artText,
  ]
    .join(" ")
    .toLowerCase();
}

export function itemMatchesQuery(item, tokenGroups, artworks) {
  if (tokenGroups.length === 0) return true;
  const hay = item._haystack ?? itemSearchHaystack(item, artworks);
  return tokenGroups.every((group) => group.some((syn) => hay.includes(syn)));
}

export function artworkMatchesQuery(art, tokenGroups, byId, filters) {
  const parent = byId[art.eventId];
  if (!parent || !itemPassesFilters(parent, filters)) return false;
  if (filters.mediaTypes.size > 0) {
    const aMedia = art.mediaTypes || [];
    if (!aMedia.some((m) => filters.mediaTypes.has(m))) return false;
  }
  if (tokenGroups.length === 0) return filters.categories.size > 0 || filters.mediaTypes.size > 0;
  const hay =
    art._haystack ??
    [
      art.title,
      art.artist,
      art.date,
      art.venue,
      art.summary,
      art.apah ? "apah" : "",
      ...(art.mediaTypes || []),
      ...(art.keywords || []),
    ]
      .join(" ")
      .toLowerCase();
  return tokenGroups.every((group) => group.some((syn) => hay.includes(syn)));
}

/**
 * Context-sensitive distance string:
 * - Total Trip / Entire Section / Optional pins: walking distance from section Home Base (star)
 * - Single-Day view: walking distance from the previous scheduled stop in that day
 */
export function resolveContextualDistance(item, state, store) {
  if (!item) return "";
  if (item.kind === "base") {
    return item.id === "lacoste_base"
      ? "Home Base · 81 Rue Saint-Trophime, Lacoste"
      : "Home Base · Via del Proconsolo, 3, Florence";
  }
  if (item.kind === "travel-hub") {
    return item.location || "";
  }
  if (item.kind === "siena-landmark") {
    return "Day 11 Guided Tour · Siena";
  }

  const baseName =
    item.section === "lacoste" ? "Maison Olivier (Base)" : "Grand Hotel Cavour (Base)";

  if (state.viewMode === "day" && state.activeDay && !item.isOptional) {
    const prevKey = `${state.activeDay}:${item.id}`;
    const prev = store.itinerary.prevStopMap?.[prevKey];
    if (prev) {
      return `${prev.distance_label} · ${prev.buffered_min} min walk from ${prev.fromName}`;
    }
  }

  if (item.distanceFromBaseLabel) {
    return `${item.distanceFromBaseLabel} · ${item.durationFromBaseMin} min walk from ${baseName}`;
  }
  return item.location || "";
}
