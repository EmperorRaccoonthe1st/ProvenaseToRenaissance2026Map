import { createCardsController } from "./cards.js";
import {
  DETAIL_STYLE_LAYERS,
  expandTokens,
  itemMatchesQuery,
  itemPassesFilters,
  itemPassesLayerToggle,
  loadTripData,
} from "./data.js";
import { iconMappingForKind, PALETTE, registerWebGLIcons } from "./icons.js";
import { createOutlinesController } from "./outlines.js";
import { createRoutesController } from "./routes.js";
import { createSearchFilterController } from "./search_filter.js";
import { createTimelineController } from "./timeline.js";

const STYLE_PATH = "./styles/renaissance_pastel.json";
const UI_MODE_STORAGE_KEY = "italymap_ui_mode";

function detectInitialUiMode() {
  try {
    const saved = localStorage.getItem(UI_MODE_STORAGE_KEY);
    if (saved === "mobile" || saved === "desktop") return saved;
  } catch (_e) {}
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  return coarse || window.innerWidth <= 768 ? "mobile" : "desktop";
}

const initialUiMode = detectInitialUiMode();
document.documentElement.classList.toggle("mobile-ui", initialUiMode === "mobile");
document.documentElement.classList.toggle("desktop-ui", initialUiMode === "desktop");

const state = {
  viewMode: "trip", // "trip" | "section" | "day" | "plate"
  activeDay: null,
  activeSection: "florence",
  activePlateId: null,
  parentDay: null,
  uiMode: initialUiMode, // "desktop" | "mobile" (Settings)
  navMode: "scroll", // "scroll" (default) | "drag" (Settings)
  routeStyle: "stitched", // "stitched" (default P5 v5) | "solid" (Settings)
  focusedEventId: null,
  hoveredId: null,
  hoveredLegKey: null,
  detourPreview: null,
  filters: {
    showApahOptional: true,
    showOtherOptional: true,
    categories: new Set(),
    mediaTypes: new Set(),
  },
  searchQuery: "",
};

const dayPillEl = document.getElementById("day-pill");
const dayPillTextEl = document.getElementById("day-pill-text");
const backOverviewBtn = document.getElementById("back-overview-btn");
const resetViewBtn = document.getElementById("reset-view-btn");
const openDetailsBtn = document.getElementById("open-details-btn");
const zoomInBtn = document.getElementById("zoom-in-btn");
const zoomOutBtn = document.getElementById("zoom-out-btn");
const settingsBtn = document.getElementById("settings-btn");
const settingsPopoverEl = document.getElementById("settings-popover");

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function lonLatToNorm(lon, lat) {
  const nx = (lon + 180) / 360;
  const clampedLat = clamp(lat, -85.05112878, 85.05112878);
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const ny = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return [nx, ny];
}

function normToLonLat(nx, ny) {
  const lon = nx * 360 - 180;
  const n = Math.PI - 2 * Math.PI * ny;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [lon, lat];
}

function hasActiveSearchOrFilter() {
  return (
    Boolean(state.focusedEventId) ||
    expandTokens(state.searchQuery).length > 0 ||
    state.filters.categories.size > 0 ||
    state.filters.mediaTypes.size > 0
  );
}

let lastDeclutterState = null;
let lastDay3State = null;

function setTravelDeclutter(map, isTravelOverview) {
  if (lastDeclutterState === isTravelOverview) return;
  lastDeclutterState = isTravelOverview;
  const vis = isTravelOverview ? "none" : "visible";
  for (let i = 0; i < DETAIL_STYLE_LAYERS.length; i++) {
    const layerId = DETAIL_STYLE_LAYERS[i];
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, "visibility", vis);
    }
  }
}

function setDay3Elevation(map, isDay3) {
  if (lastDay3State === isDay3) return;
  lastDay3State = isDay3;
  if (map.getLayer("elevation-hillshade")) {
    map.setLayoutProperty("elevation-hillshade", "visibility", isDay3 ? "visible" : "none");
  }
  const natureVis = isDay3 ? "none" : lastDeclutterState ? "none" : "visible";
  if (map.getLayer("park")) map.setLayoutProperty("park", "visibility", natureVis);
  if (map.getLayer("landcover_wood")) map.setLayoutProperty("landcover_wood", "visibility", natureVis);
}

function getHudPadding(kind = "walkable") {
  if (state.uiMode === "mobile") {
    if (kind === "trip") return { top: 112, bottom: 118, left: 24, right: 24 };
    if (kind === "travel") return { top: 112, bottom: 118, left: 26, right: 26 };
    return { top: 112, bottom: 116, left: 20, right: 20 };
  }
  if (kind === "trip") return { top: 96, bottom: 112, left: 72, right: 72 };
  if (kind === "travel") return { top: 92, bottom: 112, left: 68, right: 68 };
  return { top: 76, bottom: 96, left: 48, right: 48 };
}

function applyNavigationMode(map, isLockedOverview) {
  const all = ["dragPan", "scrollZoom", "doubleClickZoom", "touchZoomRotate", "boxZoom", "keyboard"];
  if (isLockedOverview) {
    all.forEach((h) => map[h].disable());
    return;
  }
  if (state.uiMode === "mobile" || state.navMode === "drag") {
    all.forEach((h) => map[h].enable());
  } else {
    map.dragPan.disable();
    map.scrollZoom.disable();
    map.doubleClickZoom.enable();
    map.touchZoomRotate.enable();
    map.boxZoom.disable();
  }
  // Disable MapLibre arrow panning so Left/Right keys cleanly switch days
  map.keyboard.disable();
}

function attachTrackpadScrollPinch(map, isOverviewFn, onZoomFocal, onInteractionChange) {
  const container = map.getContainer();
  let containerRect = container.getBoundingClientRect();
  let gestureActive = false;
  let gestureStartZoom = 0;
  let gestureFocalLngLat = null;
  let gestureEndTimer = null;

  let rafId = null;
  let pendingDx = 0;
  let pendingDy = 0;
  let pendingZoomDelta = 0;
  let pendingZoomAround = null;
  let pendingAbsZoom = null;

  const updateRect = () => {
    containerRect = container.getBoundingClientRect();
  };

  const clampZ = (z) => Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), z));
  const focalPt = (e) => [e.clientX - containerRect.left, e.clientY - containerRect.top];

  const bumpInteraction = () => {
    onInteractionChange?.(true);
    if (gestureEndTimer !== null) clearTimeout(gestureEndTimer);
    gestureEndTimer = setTimeout(() => {
      gestureEndTimer = null;
      onInteractionChange?.(false);
    }, 120);
  };

  const flushRaf = () => {
    rafId = null;
    if (isOverviewFn()) {
      pendingDx = 0;
      pendingDy = 0;
      pendingZoomDelta = 0;
      pendingAbsZoom = null;
      return;
    }

    if (pendingAbsZoom !== null && gestureFocalLngLat) {
      const targetZ = clampZ(pendingAbsZoom);
      pendingAbsZoom = null;
      pendingZoomDelta = 0;
      pendingDx = 0;
      pendingDy = 0;
      map.zoomTo(targetZ, { around: gestureFocalLngLat, duration: 0 });
      return;
    }

    if (pendingZoomDelta !== 0 && pendingZoomAround) {
      const nextZoom = clampZ(map.getZoom() + pendingZoomDelta);
      const around = pendingZoomAround;
      pendingZoomDelta = 0;
      pendingZoomAround = null;
      pendingDx = 0;
      pendingDy = 0;
      map.zoomTo(nextZoom, { around, duration: 0 });
      return;
    }

    if (pendingDx !== 0 || pendingDy !== 0) {
      const dx = pendingDx;
      const dy = pendingDy;
      pendingDx = 0;
      pendingDy = 0;
      map.panBy([dx, dy], { duration: 0 });
    }
  };

  const scheduleFlush = () => {
    if (rafId === null) {
      rafId = requestAnimationFrame(flushRaf);
    }
  };

  container.addEventListener(
    "wheel",
    (e) => {
      if (isOverviewFn()) {
        e.preventDefault();
        return;
      }
      bumpInteraction();
      if (state.uiMode === "mobile" || state.navMode !== "scroll") {
        onZoomFocal?.(focalPt(e));
        return;
      }
      e.preventDefault();
      let dx = e.deltaX;
      let dy = e.deltaY;
      if (e.deltaMode === 1) {
        dx *= 16;
        dy *= 16;
      } else if (e.deltaMode === 2) {
        dx *= window.innerHeight;
        dy *= window.innerHeight;
      }
      if (e.ctrlKey) {
        if (gestureActive) return;
        const pt = focalPt(e);
        onZoomFocal?.(pt);
        pendingZoomDelta -= dy * 0.01;
        pendingZoomAround = map.unproject(pt);
        scheduleFlush();
      } else {
        pendingDx += dx;
        pendingDy += dy;
        scheduleFlush();
      }
    },
    { passive: false }
  );

  container.addEventListener(
    "gesturestart",
    (e) => {
      if (isOverviewFn() || state.navMode === "scroll") e.preventDefault();
      if (!isOverviewFn()) {
        bumpInteraction();
        const pt = focalPt(e);
        onZoomFocal?.(pt);
        if (state.navMode === "scroll") {
          gestureActive = true;
          gestureStartZoom = map.getZoom();
          gestureFocalLngLat = map.unproject(pt);
        }
      }
    },
    { passive: false }
  );

  container.addEventListener(
    "gesturechange",
    (e) => {
      if (isOverviewFn() || state.navMode === "scroll") e.preventDefault();
      if (!isOverviewFn()) {
        bumpInteraction();
        onZoomFocal?.(focalPt(e));
        if (state.navMode === "scroll" && gestureActive) {
          pendingAbsZoom = gestureStartZoom + Math.log2(e.scale);
          scheduleFlush();
        }
      }
    },
    { passive: false }
  );

  container.addEventListener(
    "gestureend",
    (e) => {
      if (gestureActive) {
        e.preventDefault();
        gestureActive = false;
        gestureFocalLngLat = null;
      }
    },
    { passive: false }
  );

  const updatePinchFocal = (e) => {
    if (isOverviewFn() || !e.touches || e.touches.length < 2) return;
    const t0 = e.touches[0];
    const t1 = e.touches[1];
    onZoomFocal?.([
      (t0.clientX + t1.clientX) * 0.5 - containerRect.left,
      (t0.clientY + t1.clientY) * 0.5 - containerRect.top,
    ]);
    bumpInteraction();
  };
  container.addEventListener("touchstart", updatePinchFocal, { passive: true });
  container.addEventListener("touchmove", updatePinchFocal, { passive: true });

  return { updateRect };
}

function ensureMapSourcesAndLayers(map) {
  // Split outline sources: static settled fills/strokes vs currently blooming ones
  map.addSource("outlines-static", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addSource("outlines-anim", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });

  map.addLayer({
    id: "outlines-static-fill",
    type: "fill",
    source: "outlines-static",
    paint: {
      "fill-color": ["get", "color"],
      "fill-opacity": ["get", "fillOpacity"],
    },
  });
  map.addLayer({
    id: "outlines-anim-fill",
    type: "fill",
    source: "outlines-anim",
    paint: {
      "fill-color": ["get", "color"],
      "fill-opacity": ["get", "fillOpacity"],
    },
  });

  map.addSource("routes-transit", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "routes-transit",
    type: "line",
    source: "routes-transit",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["match", ["get", "mode"], "plane", PALETTE.routeFlight, PALETTE.routeTransit],
      "line-width": 2.8,
    },
  });

  map.addSource("routes-hit", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "routes-hit",
    type: "line",
    source: "routes-hit",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#000000", "line-width": 16, "line-opacity": 0.01 },
  });

  map.addSource("routes-detour", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "routes-detour",
    type: "line",
    source: "routes-detour",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": PALETTE.optional,
      "line-width": 3.4,
      "line-dasharray": [2.0, 1.5],
    },
  });

  // Prototype 5 v5 Stitched Track: unbroken ivory casing + tightly spaced gradient beads
  map.addSource("routes-v5-casing", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "routes-v5-casing",
    type: "line",
    source: "routes-v5-casing",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#FAF6EE", "line-width": 5.6, "line-opacity": 0.94 },
  });

  map.addSource("routes-dashes", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "routes-dashes",
    type: "line",
    source: "routes-dashes",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 3.4, "line-opacity": 1 },
  });

  // Settings "Solid" option: unbroken Google-style gradient ribbon
  for (let i = 0; i < 4; i++) {
    const srcId = `routes-solid-${i}`;
    map.addSource(srcId, {
      type: "geojson",
      lineMetrics: true,
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: `routes-solid-halo-${i}`,
      type: "line",
      source: srcId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#FAF6EE", "line-width": 8.6, "line-opacity": 0.95 },
    });
    map.addLayer({
      id: `routes-solid-border-${i}`,
      type: "line",
      source: srcId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#1B3F72", "line-width": 6.4, "line-opacity": 0.96 },
    });
    map.addLayer({
      id: `routes-solid-line-${i}`,
      type: "line",
      source: srcId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-width": 4.2,
        "line-opacity": 1,
        "line-gradient": ["interpolate", ["linear"], ["line-progress"], 0, "#7FB8F2", 1, "#0D244D"],
      },
    });
  }

  // Venue Outlines strictly ABOVE routes, strictly BELOW markers
  ["outlines-static", "outlines-anim"].forEach((src) => {
    map.addLayer({
      id: `${src}-casing`,
      type: "line",
      source: src,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#FAF6EE",
        "line-width": 5.0,
        "line-opacity": ["get", "casingOpacity"],
      },
    });
    map.addLayer({
      id: `${src}-stroke`,
      type: "line",
      source: src,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": 2.8,
        "line-opacity": ["get", "strokeOpacity"],
      },
    });
  });

  // WebGL Symbols on top
  map.addSource("markers", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "markers-bottom",
    type: "symbol",
    source: "markers",
    filter: ["==", ["get", "anchor"], "bottom"],
    layout: {
      "icon-image": ["get", "icon"],
      "icon-anchor": "bottom",
      "icon-size": ["get", "iconSize"],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "symbol-sort-key": ["get", "sortKey"],
    },
    paint: {
      "icon-opacity": ["case", ["==", ["get", "matched"], 1], 1.0, 0.18],
    },
  });
  map.addLayer({
    id: "markers-center",
    type: "symbol",
    source: "markers",
    filter: ["==", ["get", "anchor"], "center"],
    layout: {
      "icon-image": ["get", "icon"],
      "icon-anchor": "center",
      "icon-size": ["get", "iconSize"],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "symbol-sort-key": ["get", "sortKey"],
    },
    paint: {
      "icon-opacity": ["case", ["==", ["get", "matched"], 1], 1.0, 0.18],
    },
  });
  map.addLayer({
    id: "travel-labels",
    type: "symbol",
    source: "markers",
    filter: ["in", ["get", "kind"], ["literal", ["travel-dest", "travel-hub"]]],
    layout: {
      "text-field": ["get", "shortLabel"],
      "text-font": ["Noto Sans Regular"],
      "text-size": 12,
      "text-variable-anchor": ["top", "bottom", "left", "right"],
      "text-radial-offset": 1.35,
      "text-allow-overlap": false,
    },
    paint: {
      "text-color": "#241E1A",
      "text-halo-color": "#FAF6EE",
      "text-halo-width": 1.8,
    },
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker
    .register("./sw.js", { scope: "./" })
    .catch((err) => console.warn("Service worker registration failed:", err));
}

async function boot() {
  registerServiceWorker();
  // Kick off data loading & MapLibre initialization concurrently
  const dataPromise = loadTripData();
  const map = new maplibregl.Map({
    container: "map",
    style: STYLE_PATH,
    center: [-30, 38],
    zoom: 2.2,
    attributionControl: true,
    dragRotate: false,
    pitchWithRotate: false,
    maxTileCacheSize: 120,
    fadeDuration: 100,
    refreshExpiredTiles: false,
  });
  map.touchZoomRotate.disableRotation();

  const mapLoadPromise = new Promise((resolve) => map.once("load", resolve));
  const [store] = await Promise.all([dataPromise, mapLoadPromise]);

  const routePropsById = new Map();
  (store.routes.features || []).forEach((f) => {
    if (f.properties?.id) routePropsById.set(f.properties.id, f.properties);
  });

  let outlinesCtrl = null;
  let routesCtrl = null;
  let timelineCtrl = null;
  let searchFilterCtrl = null;
  let currentOverviewBounds = null;
  let currentOverviewPadding = { top: 76, bottom: 96, left: 48, right: 48 };
  let currentInitialZoom = 14;
  let currentInitialCenter = null;
  let currentIsTravelOverview = true;
  let currentIsTravelDay = false;
  let lastObservedZoom = 0;
  let lastZoomFocalPoint = null;
  let isAutoTransitioning = false;
  let suppressCameraEvents = false;
  let isWheelInteracting = false;
  let nonViewportFocusItem = null;

  let cachedActiveKey = "";
  let cachedActiveMarkers = [];

  function getActiveMarkersForView() {
    const f = state.filters;
    const key = `${state.viewMode}|${state.activeSection}|${state.activeDay || ""}|${
      state.activePlateId || ""
    }|${f.showApahOptional ? 1 : 0}|${f.showOtherOptional ? 1 : 0}`;
    if (key === cachedActiveKey) return cachedActiveMarkers;

    let res = [];
    if (state.viewMode === "trip") {
      res = [
        store.byId.jax,
        store.byId.mrs,
        {
          ...store.byId.lacoste_base,
          dayLabel: "Days 1–4 · Provence",
          distanceFromBaseLabel: "Lacoste Home Base",
          drillSection: "lacoste",
        },
        {
          ...store.byId.hotel_cavour,
          dayLabel: "Days 5–16 · Tuscany",
          distanceFromBaseLabel: "Florence Home Base",
          drillSection: "florence",
        },
        store.byId.flr,
        store.byId.mco,
      ].filter(Boolean);
    } else if (state.viewMode === "section") {
      if (state.activeSection === "lacoste") {
        res = ["lacoste_base", "lacoste_cafe", "lacoste_studio", "lacoste_upper"]
          .map((id) => store.byId[id])
          .filter((item) => item && itemPassesLayerToggle(item, f));
      } else {
        res = store.allStops.filter(
          (item) =>
            item.city === "florence" &&
            item.id !== "firenze_smn" &&
            itemPassesLayerToggle(item, f)
        );
      }
    } else if (state.viewMode === "plate") {
      const plates = {
        lacoste_arrival_plate: ["lacoste_base", "lacoste_cafe", "lacoste_studio"],
        lacoste_village_plate: ["lacoste_base", "lacoste_cafe", "lacoste_studio", "lacoste_upper"],
        lacoste_day4_plate: ["lacoste_base", "lacoste_cafe", "lacoste_studio"],
        roussillon_plate: ["roussillon"],
        pont_julien_plate: ["pont_julien"],
        apt_plate: ["apt_bouquerie", "apt_marchands", "apt_cathedral"],
        day5_florence_plate: ["firenze_smn", "hotel_cavour"],
        day11_florence_plate: ["hotel_cavour", "firenze_smn"],
        siena_plate: ["siena_campo", "siena_pubblico", "siena_duomo", "siena_domenico"],
      };
      res = (plates[state.activePlateId] || []).map((id) => store.byId[id]).filter(Boolean);
    } else {
      const day = store.daysByNum[state.activeDay];
      if (!day) {
        res = [];
      } else if (day.scopeType === "travel") {
        if (day.day === 1) {
          res = [
            store.byId.jax,
            store.byId.mrs,
            {
              id: "plate_lacoste_dest",
              name: "SCAD Lacoste (Maison Olivier)",
              kind: "travel-dest",
              coords: store.byId.lacoste_base.coords,
              dayLabel: "Day 1 · Arrival Destination",
              time: "Click to inspect Lacoste Village",
              activity: "Arrive by charter bus at Maison Olivier for orientation and Welcome Dinner.",
              location: "81 Rue Saint-Trophime, Lacoste",
              zoomTarget: "lacoste_arrival_plate",
            },
          ];
        } else if (day.day === 4) {
          res = [
            {
              id: "plate_lac_d4",
              name: "SCAD Lacoste",
              kind: "travel-dest",
              coords: store.byId.lacoste_base.coords,
              dayLabel: "Day 4 · Afternoon Studios",
              time: "Click to inspect Lacoste",
              activity: "Afternoon studio wrapping and packing for departure to Florence.",
              location: "Lacoste, France",
              zoomTarget: "lacoste_day4_plate",
            },
            {
              id: "plate_apt_d4",
              name: "Apt Saturday Market",
              kind: "travel-dest",
              coords: store.byId.apt_bouquerie.coords,
              dayLabel: "Day 4 · Morning Excursion",
              time: "Click to inspect Apt Market",
              activity: "Explore Apt Saturday market stalls, Rue des Marchands, and Cathédrale Sainte-Anne.",
              location: "Apt, 84400 Vaucluse, France",
              zoomTarget: "apt_plate",
            },
          ];
        } else if (day.day === 5) {
          res = [
            {
              ...store.byId.lacoste_base,
              kind: "travel-dest",
              dayLabel: "Day 5 · Morning Departure",
              time: "Charter Bus (~8 hrs)",
              zoomTarget: "lacoste_village_plate",
            },
            {
              id: "plate_flr_d5",
              name: "Florence Arrival (SMN → Hotel Cavour)",
              kind: "travel-dest",
              coords: store.byId.hotel_cavour.coords,
              dayLabel: "Day 5 · Florence Arrival",
              time: "Click to inspect Station → Hotel Route",
              activity: "Arrival transfer from Firenze SMN rail hub to Grand Hotel Cavour check-in.",
              location: "Florence, Italy",
              zoomTarget: "day5_florence_plate",
            },
          ];
        } else if (day.day === 11) {
          res = [
            {
              id: "plate_flr_d11",
              name: "Florence (Cavour & SMN)",
              kind: "travel-dest",
              coords: store.byId.hotel_cavour.coords,
              dayLabel: "Day 11 · Rail Departure",
              time: "Click to inspect Station Walk",
              activity: "Morning walk from Grand Hotel Cavour to Firenze SMN Station.",
              location: "Florence, Italy",
              zoomTarget: "day11_florence_plate",
            },
            {
              id: "plate_siena_d11",
              name: "Siena Guided Tour",
              kind: "travel-dest",
              coords: store.byId.siena_campo.coords,
              dayLabel: "Day 11 · Excursion (~1.5 hr train)",
              time: "Click to inspect Siena Landmarks",
              activity: "Guided tour of Piazza del Campo, Palazzo Pubblico, Duomo, and San Domenico.",
              location: "Siena, Italy",
              zoomTarget: "siena_plate",
            },
          ];
        } else if (day.day === 16) {
          res = [
            {
              ...store.byId.hotel_cavour,
              kind: "travel-dest",
              dayLabel: "Day 16 · Florence Departure",
              time: "Click or zoom to inspect Florence",
              drillSection: "florence",
            },
            store.byId.flr,
            store.byId.mco,
          ];
        }
      } else {
        const dayStops = day.markerIds.map((id) => store.byId[id]).filter(Boolean);
        res =
          day.section === "florence"
            ? [...dayStops, ...store.optionals.filter((o) => itemPassesLayerToggle(o, f))]
            : dayStops;
      }
    }

    cachedActiveKey = key;
    cachedActiveMarkers = res;
    return res;
  }

  function getFootFeaturesForView() {
    if (state.viewMode === "day") {
      const day = store.daysByNum[state.activeDay];
      if (!day || day.scopeType !== "walkable") return [];
      return store.routes.features.filter((f) => f.properties.scope === `day${day.day}`);
    }
    if (
      state.viewMode === "plate" &&
      (state.activePlateId === "day5_florence_plate" || state.activePlateId === "day11_florence_plate")
    ) {
      return store.routes.features.filter((f) => f.properties.scope === state.activePlateId);
    }
    return [];
  }

  function getTransitFeaturesForView() {
    if (state.viewMode === "trip") {
      return store.routes.features.filter((f) => f.properties.mode !== "foot");
    }
    if (state.viewMode === "day") {
      const day = store.daysByNum[state.activeDay];
      if (day?.scopeType === "travel") {
        return store.routes.features.filter((f) => f.properties.scope === `day${day.day}`);
      }
    }
    return [];
  }

  function getDetourFeature() {
    if (!state.detourPreview) return null;
    if (state.viewMode !== "day" || state.activeDay !== state.detourPreview.day) return null;
    return {
      type: "Feature",
      properties: {
        mode: "detour",
        origin: state.detourPreview.fromName,
        destination: state.detourPreview.spotName,
      },
      geometry: {
        type: "LineString",
        coordinates: state.detourPreview.detourCoordinates,
      },
    };
  }

  function renderMarkers() {
    const src = map.getSource("markers");
    if (!src) return;
    const activeMarkers = getActiveMarkersForView();
    const tokenGroups = expandTokens(state.searchQuery);
    const filtering = hasActiveSearchOrFilter();

    const features = new Array(activeMarkers.length);
    for (let i = 0; i < activeMarkers.length; i++) {
      const m = activeMarkers[i];
      const mapping = iconMappingForKind(m.kind);
      const isFocused = state.focusedEventId === m.id;
      const isMatch = state.focusedEventId
        ? isFocused
        : itemPassesFilters(m, state.filters) && itemMatchesQuery(m, tokenGroups, store.artworks);
      const isHovered = state.hoveredId === m.id;
      const outlineP = outlinesCtrl ? outlinesCtrl.getProgress(m.id) : 0;
      const bloomSize = 1 + 0.14 * Math.sin(Math.PI * outlineP) + 0.08 * outlineP;
      const matchedFlag = m.kind === "travel-dest" || m.kind === "travel-hub" ? 1 : !filtering || isMatch ? 1 : 0;

      // Whitelist only the 8 primitive fields needed by layers (never serialize 217KB detours!)
      features[i] = {
        type: "Feature",
        properties: {
          id: m.id,
          kind: m.kind,
          shortLabel: m.name,
          icon: mapping.icon,
          anchor: mapping.anchor,
          sortKey: isFocused || isHovered ? 160 : mapping.sortKey,
          iconSize: isHovered || isFocused ? Math.max(1.16, bloomSize + 0.08) : bloomSize,
          matched: matchedFlag,
        },
        geometry: { type: "Point", coordinates: m.coords },
      };
    }

    src.setData({ type: "FeatureCollection", features });
  }

  let lastZoomInDisabled = null;
  let lastZoomOutDisabled = null;
  let lastResetHidden = null;

  function updateZoomButtonsAndReset() {
    let nextIn;
    let nextOut;
    let nextResetHidden;

    if (currentIsTravelOverview) {
      nextIn = true;
      nextOut = true;
      nextResetHidden = !state.focusedEventId && !hasActiveSearchOrFilter();
    } else {
      const z = map.getZoom();
      nextIn = z >= map.getMaxZoom() - 0.02;
      nextOut = z <= map.getMinZoom() + 0.02;
      const c = map.getCenter();
      const pannedAway = Boolean(
        currentInitialCenter &&
          (Math.abs(c.lng - currentInitialCenter.lng) > 0.0012 ||
            Math.abs(c.lat - currentInitialCenter.lat) > 0.001)
      );
      const camChanged = Math.abs(z - currentInitialZoom) > 0.12 || pannedAway;
      nextResetHidden = !camChanged && !state.focusedEventId && !nonViewportFocusItem;
    }

    if (lastZoomInDisabled !== nextIn) {
      lastZoomInDisabled = nextIn;
      zoomInBtn.disabled = nextIn;
    }
    if (lastZoomOutDisabled !== nextOut) {
      lastZoomOutDisabled = nextOut;
      zoomOutBtn.disabled = nextOut;
    }
    if (lastResetHidden !== nextResetHidden) {
      lastResetHidden = nextResetHidden;
      resetViewBtn.classList.toggle("hidden", nextResetHidden);
    }
  }

  function lockWalkableCamera(
    initialBounds,
    { outerBounds = null, padding = getHudPadding("walkable"), animateFromCurrent = false } = {}
  ) {
    const prevCenter = animateFromCurrent ? map.getCenter() : null;
    const prevZoom = animateFromCurrent ? map.getZoom() : null;

    suppressCameraEvents = true;
    try {
      currentIsTravelOverview = false;
      currentIsTravelDay = false;
      currentOverviewBounds = initialBounds;
      currentOverviewPadding = padding;
      const isDay3 = state.viewMode === "day" && state.activeDay === 3;
      setTravelDeclutter(map, false);
      setDay3Elevation(map, isDay3);
      applyNavigationMode(map, false);

      map.setMaxBounds(null);
      map.setMinZoom(0);
      map.setMaxZoom(19.8);

      const outerCam = map.cameraForBounds(outerBounds || initialBounds, { padding });
      const container = map.getContainer();
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const ws = 512 * Math.pow(2, outerCam.zoom);
      const [cxN, cyN] = lonLatToNorm(outerCam.center.lng, outerCam.center.lat);
      const halfX = (w * 0.5) / ws;
      const halfY = (h * 0.5) / ws;
      const [wLon, sLat] = normToLonLat(Math.max(0, cxN - halfX), Math.min(1, cyN + halfY));
      const [eLon, nLat] = normToLonLat(Math.min(1, cxN + halfX), Math.max(0, cyN - halfY));
      const eps = 0.00005;

      map.setMinZoom(outerCam.zoom);
      map.setMaxBounds([
        [wLon - eps, sLat - eps],
        [eLon + eps, nLat + eps],
      ]);

      const initialCam = map.cameraForBounds(initialBounds, { padding });
      const targetZoom = Math.max(outerCam.zoom, initialCam.zoom);
      currentInitialZoom = targetZoom;
      currentInitialCenter = initialCam.center;
      lastObservedZoom = targetZoom;

      if (animateFromCurrent && prevCenter !== null && prevZoom !== null) {
        map.jumpTo({ center: prevCenter, zoom: Math.max(outerCam.zoom, prevZoom) });
        map.easeTo({ center: initialCam.center, zoom: targetZoom, duration: 480 });
      } else {
        map.jumpTo({ center: initialCam.center, zoom: targetZoom });
      }

      outlinesCtrl.resetAnims();
      outlinesCtrl.computeSpecs(outerCam.zoom, false);
      outlinesCtrl.syncZoomThreshold();
    } finally {
      suppressCameraEvents = false;
    }
  }

  function lockTravelOverviewCamera(coordsList, padding, { allowZoom = false } = {}) {
    suppressCameraEvents = true;
    try {
      currentIsTravelOverview = !allowZoom;
      currentIsTravelDay = allowZoom;
      currentOverviewPadding = padding;
      setTravelDeclutter(map, true);
      setDay3Elevation(map, false);
      applyNavigationMode(map, !allowZoom);

      map.setMaxBounds(null);
      map.setMinZoom(0);
      map.setMaxZoom(allowZoom ? 14.5 : 12);

      let minLon = Infinity;
      let maxLon = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (let i = 0; i < coordsList.length; i++) {
        const lon = coordsList[i][0];
        const lat = coordsList[i][1];
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      const bounds = [
        [minLon, minLat],
        [maxLon, maxLat],
      ];
      currentOverviewBounds = bounds;
      map.fitBounds(bounds, { padding, duration: 0 });
      const overviewZoom = map.getZoom();
      map.setMinZoom(overviewZoom);
      currentInitialZoom = overviewZoom;
      currentInitialCenter = map.getCenter();
      lastObservedZoom = overviewZoom;

      if (allowZoom) {
        const b = map.getBounds();
        const eps = 0.00005;
        map.setMaxBounds([
          [b.getWest() - eps, b.getSouth() - eps],
          [b.getEast() + eps, b.getNorth() + eps],
        ]);
      }

      outlinesCtrl.resetAnims();
      outlinesCtrl.computeSpecs(overviewZoom, true);
    } finally {
      suppressCameraEvents = false;
    }
  }

  function updateHudChrome() {
    backOverviewBtn.classList.toggle("hidden", state.viewMode !== "plate");
    openDetailsBtn.classList.toggle("hidden", !nonViewportFocusItem);

    if (state.viewMode === "trip") {
      dayPillTextEl.textContent = "Entire Trip · 16 Days";
      dayPillEl.classList.remove("clickable");
    } else if (state.viewMode === "section") {
      dayPillTextEl.textContent =
        state.activeSection === "lacoste"
          ? "Lacoste · Entire Section (Days 1–4)"
          : "Florence · Entire Section (Days 5–16)";
      dayPillEl.classList.remove("clickable");
    } else if (state.viewMode === "plate") {
      const titles = {
        lacoste_arrival_plate: "Day 1 · Lacoste Village Plate",
        lacoste_village_plate: "Day 3 · Lacoste Village",
        roussillon_plate: "Day 3 · Roussillon (Ochre Cliffs)",
        pont_julien_plate: "Day 3 · Pont Julien",
        apt_plate: "Day 4 · Apt Market",
        lacoste_day4_plate: "Day 4 · Lacoste Studios",
        day5_florence_plate: "Day 5 · Firenze SMN Station → Grand Hotel Cavour",
        day11_florence_plate: "Day 11 · Florence Base → SMN Station",
        siena_plate: "Day 11 · Siena Guided Tour",
      };
      dayPillTextEl.textContent = titles[state.activePlateId] || "Area Inspection";
      dayPillEl.classList.remove("clickable");
    } else {
      const day = store.daysByNum[state.activeDay];
      dayPillTextEl.textContent = day.totalDistanceLabel
        ? `${day.pill} · ${day.totalDistanceLabel} · ${day.totalBufferedMin} min`
        : day.pill;
      dayPillEl.classList.add("clickable");
    }

    timelineCtrl.sync();
    updateZoomButtonsAndReset();
  }

  function refreshView({ resetCamera = true, animateFromCurrent = false } = {}) {
    cards.hideLocationHover();
    cards.hideRouteHover();
    cards.hideMobileCard();
    cards.hideDayOverviewSheet();
    state.hoveredLegKey = null;
    nonViewportFocusItem = null;

    if (resetCamera) {
      if (state.viewMode === "trip") {
        lockTravelOverviewCamera(
          [
            store.byId.jax.coords,
            store.byId.mrs.coords,
            store.byId.lacoste_base.coords,
            store.byId.hotel_cavour.coords,
            store.byId.mco.coords,
          ],
          getHudPadding("trip"),
          { allowZoom: false }
        );
      } else if (state.viewMode === "section") {
        const key = state.activeSection === "lacoste" ? "lacoste_village" : "florence_section";
        lockWalkableCamera(store.itinerary.extents[key], { animateFromCurrent });
      } else if (state.viewMode === "plate") {
        const extMap = {
          lacoste_arrival_plate: store.itinerary.extents.lacoste_village,
          lacoste_village_plate: store.itinerary.extents.lacoste_village,
          lacoste_day4_plate: store.itinerary.extents.lacoste_village,
          roussillon_plate: store.itinerary.extents.roussillon_plate,
          pont_julien_plate: store.itinerary.extents.pont_julien_plate,
          apt_plate: store.itinerary.extents.apt_plate,
          day5_florence_plate: store.itinerary.extents.day5_florence_plate || store.itinerary.extents.day11_florence_plate,
          day11_florence_plate: store.itinerary.extents.day11_florence_plate,
          siena_plate: store.itinerary.extents.siena_plate,
        };
        const outerMap = {
          lacoste_arrival_plate: store.itinerary.extents.lacoste_village,
          lacoste_village_plate: store.itinerary.extents.lacoste_village,
          lacoste_day4_plate: store.itinerary.extents.lacoste_village,
          day5_florence_plate: store.itinerary.extents.florence_section,
          day11_florence_plate: store.itinerary.extents.florence_section,
        };
        lockWalkableCamera(extMap[state.activePlateId] || store.itinerary.extents.lacoste_village, {
          outerBounds: outerMap[state.activePlateId] || null,
          animateFromCurrent,
        });
      } else {
        const day = store.daysByNum[state.activeDay];
        if (day.scopeType === "travel") {
          const pts = day.markerIds.map((id) => store.byId[id].coords);
          const transitFeats = getTransitFeaturesForView();
          for (let i = 0; i < transitFeats.length; i++) {
            const bb = transitFeats[i]._bbox;
            if (bb) {
              pts.push([bb[0], bb[1]], [bb[2], bb[3]]);
            } else {
              const cs = transitFeats[i].geometry.coordinates;
              for (let j = 0; j < cs.length; j++) pts.push(cs[j]);
            }
          }
          lockTravelOverviewCamera(pts, getHudPadding("travel"), { allowZoom: true });
        } else {
          const outerBounds =
            day.day === 3
              ? store.itinerary.extents.day3_luberon || day.rectBounds
              : store.itinerary.extents[day.section === "lacoste" ? "lacoste_village" : "florence_section"];
          lockWalkableCamera(day.rectBounds, { outerBounds, animateFromCurrent });
        }
      }
    }

    renderMarkers();
    routesCtrl.renderAll();
    updateHudChrome();
  }

  function goToTripOverview() {
    state.viewMode = "trip";
    state.activeDay = null;
    state.activePlateId = null;
    state.focusedEventId = null;
    state.detourPreview = null;
    refreshView({ resetCamera: true });
  }

  function goToSection(sectionKey, { animateFromCurrent = false } = {}) {
    state.viewMode = "section";
    state.activeSection = sectionKey === "lacoste" ? "lacoste" : "florence";
    state.activeDay = null;
    state.activePlateId = null;
    state.focusedEventId = null;
    state.detourPreview = null;
    refreshView({ resetCamera: true, animateFromCurrent });
  }

  function goToDay(dayNum) {
    const day = store.daysByNum[dayNum];
    if (!day) return;
    state.viewMode = "day";
    state.activeDay = dayNum;
    state.activeSection = day.section;
    state.activePlateId = null;
    state.focusedEventId = null;
    if (state.detourPreview && state.detourPreview.day !== dayNum) {
      state.detourPreview = null;
    }
    refreshView({ resetCamera: true });
  }

  function goToPlate(plateId, { animateFromCurrent = false } = {}) {
    state.parentDay = state.activeDay;
    state.viewMode = "plate";
    state.activePlateId = plateId;
    state.focusedEventId = null;
    refreshView({ resetCamera: true, animateFromCurrent });
  }

  /** Spatial-first single Search selection */
  function focusSingleSearchResult(item) {
    if (!item) return;
    state.focusedEventId = item.id;
    nonViewportFocusItem = null;

    if (item.city === "florence" || item.city === "lacoste") {
      const targetSec = item.city === "lacoste" ? "lacoste" : "florence";
      if (state.viewMode !== "section" || state.activeSection !== targetSec) {
        state.viewMode = "section";
        state.activeSection = targetSec;
        state.activeDay = null;
        state.activePlateId = null;
        refreshView({ resetCamera: true });
        state.focusedEventId = item.id;
      }
      if (item.id === "firenze_smn") {
        goToPlate("day11_florence_plate");
        state.focusedEventId = item.id;
      }
      renderMarkers();
      map.easeTo({
        center: item.coords,
        zoom: Math.max(map.getZoom(), 16.5),
        duration: 520,
      });
      dayPillTextEl.textContent = `${item.name} · ${item.dayLabel}`;
      dayPillEl.classList.remove("clickable");
      updateZoomButtonsAndReset();
      return;
    }

    // Regional / Siena picks open their clean plate centered on the item
    if (item.city === "siena") {
      goToPlate("siena_plate");
      state.focusedEventId = item.id;
      renderMarkers();
      map.easeTo({ center: item.coords, zoom: Math.max(map.getZoom(), 16.5), duration: 520 });
    } else if (item.city === "apt") {
      goToPlate("apt_plate");
      state.focusedEventId = item.id;
      renderMarkers();
      map.easeTo({ center: item.coords, zoom: Math.max(map.getZoom(), 17.0), duration: 520 });
    } else if (item.city === "roussillon") {
      goToPlate("roussillon_plate");
      state.focusedEventId = item.id;
      renderMarkers();
    } else if (item.city === "pont_julien") {
      goToPlate("pont_julien_plate");
      state.focusedEventId = item.id;
      renderMarkers();
    } else {
      nonViewportFocusItem = item;
      updateHudChrome();
    }
  }

  /** Spatial-first Enter multi-selection framing */
  function focusMultiSearchResults(matched) {
    state.focusedEventId = null;
    if (matched.length === 0) {
      dayPillTextEl.textContent = `No Matches · "${state.searchQuery}"`;
      renderMarkers();
      updateZoomButtonsAndReset();
      return;
    }

    const lacMatches = matched.filter((m) => m.city === "lacoste");
    const flrMatches = matched.filter((m) => m.city === "florence");
    const targetSec = flrMatches.length >= lacMatches.length ? "florence" : "lacoste";
    const sectionMatches = targetSec === "florence" ? flrMatches : lacMatches;

    if (state.viewMode !== "section" || state.activeSection !== targetSec) {
      state.viewMode = "section";
      state.activeSection = targetSec;
      state.activeDay = null;
      state.activePlateId = null;
      refreshView({ resetCamera: true });
    }

    renderMarkers();
    if (sectionMatches.length === 1) {
      map.easeTo({
        center: sectionMatches[0].coords,
        zoom: Math.max(map.getZoom(), 16.5),
        duration: 520,
      });
    } else if (sectionMatches.length > 1) {
      let minLon = Infinity;
      let maxLon = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (let i = 0; i < sectionMatches.length; i++) {
        const [lon, lat] = sectionMatches[i].coords;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      const hp = getHudPadding("walkable");
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        { padding: { top: hp.top, bottom: hp.bottom, left: hp.left + 12, right: hp.right + 12 }, maxZoom: 16.5, duration: 540 }
      );
    }

    dayPillTextEl.textContent = `${matched.length} Matches`;
    dayPillEl.classList.remove("clickable");
    updateZoomButtonsAndReset();
  }

  const cards = createCardsController({
    store,
    state,
    onToggleDetour: (spot, opp) => {
      if (state.detourPreview?.spotId === spot.id && state.detourPreview?.day === opp.day) {
        state.detourPreview = null;
        cards.openEventOverlay(spot);
        routesCtrl.renderAll();
      } else {
        state.detourPreview = {
          spotId: spot.id,
          spotName: spot.name,
          day: opp.day,
          fromName: opp.fromName,
          detourCoordinates: opp.detourCoordinates,
        };
        cards.closeEventOverlay();
        goToDay(opp.day);
      }
    },
    onSelectPlate: (plateId) => goToPlate(plateId),
    onDismissMobileCard: () => {
      if (state.hoveredLegKey !== null) {
        state.hoveredLegKey = null;
        routesCtrl?.updatePaint();
      }
    },
  });

  outlinesCtrl = createOutlinesController({
    map,
    outlinesData: store.outlines,
    getActiveMarkers: getActiveMarkersForView,
    onMarkersChanged: renderMarkers,
    onOutlineMaskChanged: () => {
      if (getFootFeaturesForView().length > 0) {
        routesCtrl?.renderFootGeometry();
      }
    },
  });

  routesCtrl = createRoutesController({
    map,
    outlinesCtrl,
    getFootFeatures: getFootFeaturesForView,
    getTransitFeatures: getTransitFeaturesForView,
    getDetourPreview: getDetourFeature,
    getRouteStyle: () => state.routeStyle,
    getHoveredLegKey: () => state.hoveredLegKey,
  });

  timelineCtrl = createTimelineController({
    store,
    state,
    onSelectDay: (d) => goToDay(d),
    onSelectSection: (s) => goToSection(s),
    onSelectTrip: () => goToTripOverview(),
  });

  searchFilterCtrl = createSearchFilterController({
    store,
    state,
    cards,
    onBeforeOpen: () => {
      settingsPopoverEl.classList.add("hidden");
      settingsBtn.setAttribute("aria-expanded", "false");
    },
    onFiltersChanged: () => {
      renderMarkers();
      updateHudChrome();
    },
    onFocusSingleItem: (item) => focusSingleSearchResult(item),
    onFocusMultiItems: (items) => focusMultiSearchResults(items),
    onResetFocus: () => {
      state.focusedEventId = null;
      refreshView({ resetCamera: true });
    },
  });

  let touchCtrl = null;

  function applyUiMode(mode, { persist = true, refreshCamera = false } = {}) {
    const next = mode === "mobile" ? "mobile" : "desktop";
    state.uiMode = next;
    if (persist) {
      try {
        localStorage.setItem(UI_MODE_STORAGE_KEY, next);
      } catch (_e) {}
    }
    document.documentElement.classList.toggle("mobile-ui", next === "mobile");
    document.documentElement.classList.toggle("desktop-ui", next === "desktop");

    cards.hideLocationHover();
    cards.hideRouteHover();
    cards.hideMobileCard();
    cards.hideFloatingArtwork();
    if (state.hoveredId !== null) {
      state.hoveredId = null;
      outlinesCtrl?.setHoveredId(null);
      renderMarkers();
    }
    if (state.hoveredLegKey !== null) {
      state.hoveredLegKey = null;
      routesCtrl?.updatePaint();
    }

    map.resize();
    touchCtrl?.updateRect();
    applyNavigationMode(map, currentIsTravelOverview);
    timelineCtrl?.sync();
    if (refreshCamera) {
      refreshView({ resetCamera: true });
    }
  }

  function renderSettingsPopover() {
    const isMobile = state.uiMode === "mobile";
    const navHtml = isMobile
      ? `<div class="filter-group">
           <span class="small-caps-label">Touch Controls</span>
           <div class="setting-touch-note">1-finger drag to pan &middot; 2-finger pinch to zoom &middot; Tap pins &amp; routes for cards.</div>
         </div>`
      : `<div class="filter-group">
           <span class="small-caps-label">Map Navigation</span>
           <div class="seg-setting-group">
             <button type="button" class="seg-setting-btn ${state.navMode === "scroll" ? "active" : ""}" data-nav="scroll">Scroll to Move</button>
             <button type="button" class="seg-setting-btn ${state.navMode === "drag" ? "active" : ""}" data-nav="drag">Click to Move</button>
           </div>
         </div>`;

    settingsPopoverEl.innerHTML = `
      <div class="sheet-header">
        <span class="sheet-title">Settings</span>
        <button type="button" class="text-action-btn" id="close-settings-btn">Done</button>
      </div>
      <div class="filter-group">
        <span class="small-caps-label">Interface Mode</span>
        <div class="seg-setting-group">
          <button type="button" class="seg-setting-btn ${!isMobile ? "active" : ""}" data-uimode="desktop">Desktop</button>
          <button type="button" class="seg-setting-btn ${isMobile ? "active" : ""}" data-uimode="mobile">Mobile</button>
        </div>
      </div>
      ${navHtml}
      <div class="filter-group">
        <span class="small-caps-label">Daily Walking Routes</span>
        <div class="seg-setting-group">
          <button type="button" class="seg-setting-btn ${state.routeStyle === "stitched" ? "active" : ""}" data-rstyle="stitched">Stitched</button>
          <button type="button" class="seg-setting-btn ${state.routeStyle === "solid" ? "active" : ""}" data-rstyle="solid">Solid</button>
        </div>
      </div>
    `;

    document.getElementById("close-settings-btn").addEventListener("click", () => {
      settingsPopoverEl.classList.add("hidden");
      settingsBtn.setAttribute("aria-expanded", "false");
    });

    settingsPopoverEl.querySelectorAll("[data-uimode]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        applyUiMode(btn.dataset.uimode, { persist: true, refreshCamera: true });
        renderSettingsPopover();
      });
    });

    settingsPopoverEl.querySelectorAll("[data-nav]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.navMode = btn.dataset.nav;
        applyNavigationMode(map, currentIsTravelOverview);
        renderSettingsPopover();
      });
    });

    settingsPopoverEl.querySelectorAll("[data-rstyle]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.routeStyle = btn.dataset.rstyle;
        routesCtrl.renderFootGeometry();
        renderSettingsPopover();
      });
    });
  }

  touchCtrl = attachTrackpadScrollPinch(
    map,
    () => currentIsTravelOverview,
    (pt) => {
      lastZoomFocalPoint = pt;
    },
    (active) => {
      if (isWheelInteracting === active) return;
      isWheelInteracting = active;
      if (!active) {
        routesCtrl?.onMoveEnd?.();
      }
    }
  );

  function checkTravelZoomTransition() {
    if (!currentIsTravelDay || isAutoTransitioning) return;
    const z = map.getZoom();
    if (z <= lastObservedZoom + 0.01) return;

    const triggerByDay = {
      1: Math.max(currentInitialZoom + 3.2, 8.8),
      16: Math.max(currentInitialZoom + 3.2, 8.8),
      5: Math.max(currentInitialZoom + 2.8, 9.6),
      11: Math.max(currentInitialZoom + 2.0, 11.2),
      4: currentInitialZoom + 1.8,
    };
    const triggerZ = triggerByDay[state.activeDay] ?? currentInitialZoom + 2.2;
    if (z < triggerZ) return;

    const container = map.getContainer();
    const w = container?.clientWidth || 1200;
    const h = container?.clientHeight || 800;
    const centerPt = [w / 2, h / 2];
    const focal = lastZoomFocalPoint || centerPt;

    const markers = getActiveMarkersForView().filter(
      (m) => (m.zoomTarget || m.drillSection) && m.id !== "jax" && m.id !== "mco" && m.coords[0] > -10
    );

    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      const p = map.project(m.coords);
      if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue;
      const distToFocal = Math.hypot(p.x - focal[0], p.y - focal[1]);
      const distToCenter = Math.hypot(p.x - centerPt[0], p.y - centerPt[1]);
      if (distToFocal <= 180 || distToCenter <= Math.min(w, h) * 0.34) {
        const d = Math.min(distToFocal, distToCenter);
        if (d < bestDist) {
          bestDist = d;
          best = m;
        }
      }
    }

    if (!best) return;
    isAutoTransitioning = true;
    setTimeout(() => {
      isAutoTransitioning = false;
    }, 600);

    if (best.zoomTarget) {
      goToPlate(best.zoomTarget, { animateFromCurrent: true });
    } else if (best.drillSection) {
      goToSection(best.drillSection, { animateFromCurrent: true });
    }
  }

  // Initialize layers and view now that both map 'load' & JSON store finished
  registerWebGLIcons(map);
  ensureMapSourcesAndLayers(map);
  refreshView({ resetCamera: true });

  const pinLayers = ["markers-bottom", "markers-center"];
  const outlineLayers = [
    "outlines-static-fill",
    "outlines-static-stroke",
    "outlines-anim-fill",
    "outlines-anim-stroke",
  ];
  const canvas = map.getCanvas();

  let hoverRaf = null;
  let pendingHoverPt = null;
  let pendingClientX = 0;
  let pendingClientY = 0;

  function clearAllHover() {
    let needMarkerRender = false;
    if (state.hoveredId !== null) {
      state.hoveredId = null;
      outlinesCtrl.setHoveredId(null);
      needMarkerRender = true;
    }
    if (state.hoveredLegKey !== null) {
      state.hoveredLegKey = null;
      routesCtrl.updatePaint();
    }
    if (needMarkerRender) renderMarkers();
    cards.hideLocationHover();
    cards.hideRouteHover();
    if (canvas.style.cursor !== "") canvas.style.cursor = "";
  }

  function processHover() {
    hoverRaf = null;
    if (!pendingHoverPt) return;

    const queryLayers = [...pinLayers];
    if (outlinesCtrl.hasAnyOutline()) {
      queryLayers.push(...outlineLayers);
    }
    const hasRoutes = getFootFeaturesForView().length > 0 || getTransitFeaturesForView().length > 0;
    if (hasRoutes) {
      queryLayers.push("routes-hit");
    }

    const hits = map.queryRenderedFeatures(pendingHoverPt, { layers: queryLayers });
    let siteHit = null;
    let routeHit = null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (h.layer.id === "routes-hit") {
        if (!routeHit) routeHit = h;
      } else {
        siteHit = h;
        break;
      }
    }

    if (siteHit) {
      const id = siteHit.properties.id;
      const item = store.byId[id] || getActiveMarkersForView().find((m) => m.id === id);
      if (item) {
        if (canvas.style.cursor !== "pointer") canvas.style.cursor = "pointer";
        if (state.hoveredLegKey !== null) {
          state.hoveredLegKey = null;
          routesCtrl.updatePaint();
          cards.hideRouteHover();
        }
        if (state.hoveredId !== id) {
          state.hoveredId = id;
          outlinesCtrl.setHoveredId(id);
          renderMarkers();
        }
        cards.showLocationHover(item, pendingClientX, pendingClientY);
        return;
      }
    }

    if (routeHit) {
      const legKey = routeHit.properties.legKey || routeHit.properties.id;
      const fullProps = routePropsById.get(legKey) || routeHit.properties;
      if (canvas.style.cursor !== "pointer") canvas.style.cursor = "pointer";
      if (state.hoveredId !== null) {
        state.hoveredId = null;
        outlinesCtrl.setHoveredId(null);
        renderMarkers();
        cards.hideLocationHover();
      }
      if (state.hoveredLegKey !== legKey) {
        state.hoveredLegKey = legKey;
        routesCtrl.updatePaint();
      }
      cards.showRouteHover(
        { ...fullProps, legKey, swatchColor: routeHit.properties.swatchColor },
        pendingClientX,
        pendingClientY
      );
      return;
    }

    clearAllHover();
  }

  map.on("mousemove", (e) => {
    if (state.uiMode === "mobile") return;
    pendingHoverPt = e.point;
    pendingClientX = e.originalEvent.clientX;
    pendingClientY = e.originalEvent.clientY;
    if (hoverRaf === null) {
      hoverRaf = requestAnimationFrame(processHover);
    }
  });

  canvas.addEventListener("mouseleave", () => {
    if (hoverRaf !== null) {
      cancelAnimationFrame(hoverRaf);
      hoverRaf = null;
    }
    pendingHoverPt = null;
    clearAllHover();
  });

  // Unified click/tap handling: Travel plates, Option A Two-Stage Outline Focus, and Mobile Tap Cards
  map.on("click", (e) => {
    const pad = state.uiMode === "mobile" ? 12 : 4;
    const queryBox = [
      [e.point.x - pad, e.point.y - pad],
      [e.point.x + pad, e.point.y + pad],
    ];
    const queryLayers = [...pinLayers];
    if (outlinesCtrl.hasAnyOutline()) {
      queryLayers.push(...outlineLayers);
    }
    const hasRoutes = getFootFeaturesForView().length > 0 || getTransitFeaturesForView().length > 0;
    if (state.uiMode === "mobile" && hasRoutes) {
      queryLayers.push("routes-hit");
    }

    const hits = map.queryRenderedFeatures(queryBox, { layers: queryLayers });
    let pinHit = null;
    let outlineHit = null;
    let routeHit = null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const lid = h.layer.id;
      if (lid === "markers-bottom" || lid === "markers-center") {
        if (!pinHit) pinHit = h;
      } else if (lid === "routes-hit") {
        if (!routeHit) routeHit = h;
      } else if (!outlineHit) {
        outlineHit = h;
      }
    }

    const siteHit = pinHit || outlineHit;
    if (siteHit) {
      const id = siteHit.properties.id;
      const activeList = getActiveMarkersForView();
      const marker = activeList.find((m) => m.id === id) || store.byId[id];
      if (!marker) return;

      if (state.hoveredLegKey !== null) {
        state.hoveredLegKey = null;
        routesCtrl.updatePaint();
      }

      if (marker.zoomTarget) {
        goToPlate(marker.zoomTarget);
        return;
      }
      if (marker.drillSection) {
        goToSection(marker.drillSection);
        return;
      }

      if (state.uiMode === "mobile") {
        const fullItem = store.byId[marker.id] || marker;
        const zoomedIn = outlinesCtrl.focusVenueIfZoomedOut(marker);
        if (zoomedIn) {
          state.focusedEventId = marker.id;
          state.hoveredId = null;
          outlinesCtrl.setHoveredId(null);
          renderMarkers();
          updateZoomButtonsAndReset();
          cards.showMobileLocationCard(fullItem, { canOpenDetails: true });
          return;
        }
        if (marker.kind === "travel-hub") {
          cards.showMobileLocationCard(fullItem, { canOpenDetails: false });
          return;
        }
        cards.openEventOverlay(fullItem);
        return;
      }

      // Desktop Option A Two-Stage Click: zoom to outline first if zoomed out, otherwise open Overlay
      const zoomedIn = outlinesCtrl.focusVenueIfZoomedOut(marker);
      if (zoomedIn) {
        state.focusedEventId = marker.id;
        state.hoveredId = null;
        outlinesCtrl.setHoveredId(null);
        cards.hideLocationHover();
        renderMarkers();
        updateZoomButtonsAndReset();
        return;
      }
      cards.openEventOverlay(store.byId[marker.id] || marker);
      return;
    }

    if (state.uiMode === "mobile" && routeHit) {
      const legKey = routeHit.properties.legKey || routeHit.properties.id;
      const fullProps = routePropsById.get(legKey) || routeHit.properties;
      state.hoveredLegKey = legKey;
      routesCtrl.updatePaint();
      cards.showMobileRouteCard({
        ...fullProps,
        legKey,
        swatchColor: routeHit.properties.swatchColor,
      });
      return;
    }

    if (state.uiMode === "mobile") {
      cards.hideMobileCard();
      if (state.hoveredLegKey !== null) {
        state.hoveredLegKey = null;
        routesCtrl.updatePaint();
      }
    }
  });

  map.on("dblclick", (e) => {
    if (e.point) lastZoomFocalPoint = [e.point.x, e.point.y];
  });

  map.on("zoom", () => {
    if (suppressCameraEvents) return;
    checkTravelZoomTransition();
    lastObservedZoom = map.getZoom();
    outlinesCtrl?.syncZoomThreshold();
    routesCtrl?.onZoom();
    updateZoomButtonsAndReset();
  });

  map.on("moveend", () => {
    if (suppressCameraEvents) return;
    if (!isWheelInteracting) {
      routesCtrl?.onMoveEnd?.();
    }
    updateZoomButtonsAndReset();
  });

  dayPillEl.addEventListener("click", () => {
    if (state.viewMode === "day" && state.activeDay) {
      const open = !document.getElementById("day-overview-sheet").classList.contains("hidden");
      if (open) cards.hideDayOverviewSheet();
      else cards.renderDayOverviewSheet(state.activeDay);
    }
  });

  backOverviewBtn.addEventListener("click", () => {
    if (state.parentDay) goToDay(state.parentDay);
    else goToTripOverview();
  });

  resetViewBtn.addEventListener("click", () => {
    state.focusedEventId = null;
    nonViewportFocusItem = null;
    if (state.searchQuery) searchFilterCtrl.resetAllSearch();
    if (currentOverviewBounds) {
      map.fitBounds(currentOverviewBounds, {
        padding: currentOverviewPadding,
        duration: 500,
      });
    }
    renderMarkers();
    updateHudChrome();
  });

  openDetailsBtn.addEventListener("click", () => {
    if (nonViewportFocusItem) cards.openEventOverlay(nonViewportFocusItem);
  });

  zoomInBtn.addEventListener("click", () => {
    if (currentIsTravelOverview) return;
    lastZoomFocalPoint = null;
    const nextZ = Math.min(map.getMaxZoom(), map.getZoom() + 0.85);
    map.zoomTo(nextZ, { duration: 240 });
  });

  zoomOutBtn.addEventListener("click", () => {
    if (currentIsTravelOverview) return;
    lastZoomFocalPoint = null;
    const nextZ = Math.max(map.getMinZoom(), map.getZoom() - 0.85);
    map.zoomTo(nextZ, { duration: 240 });
  });

  settingsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = settingsPopoverEl.classList.contains("hidden");
    searchFilterCtrl.closeDropdown();
    searchFilterCtrl.closeFilterPopover();
    if (opening) renderSettingsPopover();
    settingsPopoverEl.classList.toggle("hidden", !opening);
    settingsBtn.setAttribute("aria-expanded", String(opening));
  });

  document.addEventListener("click", (e) => {
    if (
      !e.target.closest("#hud-top-right") &&
      !e.target.closest("#search-dropdown") &&
      !e.target.closest("#filter-popover") &&
      !e.target.closest("#settings-popover")
    ) {
      searchFilterCtrl.closeDropdown();
      searchFilterCtrl.closeFilterPopover();
      settingsPopoverEl.classList.add("hidden");
      settingsBtn.setAttribute("aria-expanded", "false");
    }
  });

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const ae = document.activeElement;
      const tag = ae?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || ae?.isContentEditable) return;
      const overlayEl = document.getElementById("event-overlay");
      if (overlayEl && !overlayEl.classList.contains("hidden")) return;

      e.preventDefault();
      e.stopPropagation();

      const curDay =
        state.viewMode === "day"
          ? state.activeDay
          : state.viewMode === "plate"
          ? state.parentDay
          : null;

      if (e.key === "ArrowRight") {
        if (curDay === null) goToDay(1);
        else if (curDay < 16) goToDay(curDay + 1);
      } else {
        if (curDay === null) goToDay(16);
        else if (curDay > 1) goToDay(curDay - 1);
      }
    },
    true
  );

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      cards.closeEventOverlay();
      cards.hideDayOverviewSheet();
      cards.hideMobileCard();
      searchFilterCtrl.closeDropdown();
      searchFilterCtrl.closeFilterPopover();
      settingsPopoverEl.classList.add("hidden");
      settingsBtn.setAttribute("aria-expanded", "false");
    }
  });

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    touchCtrl.updateRect();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      map.resize();
      if (!currentIsTravelOverview && Math.abs(map.getZoom() - currentInitialZoom) <= 0.05) {
        refreshView({ resetCamera: true });
      }
    }, 160);
  });
}

boot().catch((err) => console.error("ItalyMap boot error:", err));
