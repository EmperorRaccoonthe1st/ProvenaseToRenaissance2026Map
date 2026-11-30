import { outlineColorForKind } from "./icons.js";

const DEG_LAT_M = 111132.92;

function degLonM(latDeg) {
  return 111319.49 * Math.cos((latDeg * Math.PI) / 180);
}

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

export function computeGeomBbox(geom) {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  for (let p = 0; p < polys.length; p++) {
    const poly = polys[p];
    for (let r = 0; r < poly.length; r++) {
      const ring = poly[r];
      for (let i = 0; i < ring.length; i++) {
        const lon = ring[i][0];
        const lat = ring[i][1];
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

function pointInRing(pt, ring) {
  const x = pt[0];
  const y = pt[1];
  let inside = false;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = ring[i][0];
    const y1 = ring[i][1];
    const x2 = ring[i + 1][0];
    const y2 = ring[i + 1][1];
    if ((y1 > y) !== (y2 > y)) {
      const xInt = ((x2 - x1) * (y - y1)) / (y2 - y1 || 1e-12) + x1;
      if (x < xInt) inside = !inside;
    }
  }
  return inside;
}

export function pointInGeom(pt, geom) {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  for (let p = 0; p < polys.length; p++) {
    const poly = polys[p];
    if (pointInRing(pt, poly[0])) {
      let inHole = false;
      for (let h = 1; h < poly.length; h++) {
        if (pointInRing(pt, poly[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
  }
  return false;
}

function pointToSegmentM(pt, a, b, lonScale) {
  const ax = (a[0] - pt[0]) * lonScale;
  const ay = (a[1] - pt[1]) * DEG_LAT_M;
  const bx = (b[0] - pt[0]) * lonScale;
  const by = (b[1] - pt[1]) * DEG_LAT_M;
  const vx = bx - ax;
  const vy = by - ay;
  const denom = vx * vx + vy * vy;
  const t = denom < 1e-9 ? 0 : clamp(-(ax * vx + ay * vy) / denom, 0, 1);
  return Math.hypot(ax + t * vx, ay + t * vy);
}

export function distanceToGeomM(pt, geom) {
  if (pointInGeom(pt, geom)) return 0;
  const lonScale = degLonM(pt[1]);
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  let best = Infinity;
  for (let p = 0; p < polys.length; p++) {
    const poly = polys[p];
    for (let r = 0; r < poly.length; r++) {
      const ring = poly[r];
      for (let i = 0; i < ring.length - 1; i++) {
        const d = pointToSegmentM(pt, ring[i], ring[i + 1], lonScale);
        if (d < best) best = d;
      }
    }
  }
  return best;
}

function interpolateRing(ring, anchor, scale) {
  const aLon = anchor[0];
  const aLat = anchor[1];
  const out = new Array(ring.length);
  for (let i = 0; i < ring.length; i++) {
    const pt = ring[i];
    out[i] = [aLon + (pt[0] - aLon) * scale, aLat + (pt[1] - aLat) * scale];
  }
  return out;
}

function interpolateGeometry(geom, anchor, progress) {
  if (progress >= 0.999) return geom;
  const scale = 0.12 + 0.88 * progress;
  if (geom.type === "Polygon") {
    return {
      type: "Polygon",
      coordinates: geom.coordinates.map((ring) => interpolateRing(ring, anchor, scale)),
    };
  }
  return {
    type: "MultiPolygon",
    coordinates: geom.coordinates.map((poly) =>
      poly.map((ring) => interpolateRing(ring, anchor, scale))
    ),
  };
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuad(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function buildOutlineFeature(marker, rec, progress) {
  const alpha = Math.min(1, progress * 1.15);
  return {
    type: "Feature",
    properties: {
      id: marker.id,
      name: marker.name,
      kind: marker.kind,
      color: outlineColorForKind(marker.kind),
      fillOpacity: 0.07 * alpha,
      fillOpacityHover: 0.15 * alpha,
      casingOpacity: 0.9 * alpha,
      strokeOpacity: alpha,
    },
    geometry: progress >= 0.999 ? rec.geometry : interpolateGeometry(rec.geometry, marker.coords, progress),
  };
}

export function createOutlinesController({
  map,
  outlinesData,
  getActiveMarkers,
  onMarkersChanged,
  onOutlineMaskChanged,
}) {
  const outlineBboxes = {};
  const outlineNormBboxes = {};
  Object.entries(outlinesData || {}).forEach(([id, rec]) => {
    if (rec?.geometry) {
      const bb = computeGeomBbox(rec.geometry);
      outlineBboxes[id] = bb;
      const [nxMin, nyMax] = lonLatToNorm(bb[0][0], bb[0][1]);
      const [nxMax, nyMin] = lonLatToNorm(bb[1][0], bb[1][1]);
      outlineNormBboxes[id] = [nxMin, nyMin, nxMax, nyMax];
    }
  });

  const specsCache = new Map();
  const oState = {
    baseMinZoom: 15,
    markerZooms: {},
    markerAnims: {},
    animRaf: null,
    lastMask: "",
    isTravelOverview: false,
    hoveredId: null,
    lastStaticKey: "",
    staticHasData: false,
    animHasData: false,
  };

  function currentMask(markers) {
    let s = "";
    for (let i = 0; i < markers.length; i++) {
      s += (oState.markerAnims[markers[i].id]?.progress || 0) > 0.05 ? "1" : "0";
    }
    return s;
  }

  /** Closed-form Web Mercator framing calculation (zero rotation/pitch) with memoization. */
  function computeSpecs(baseMinZoom, isTravelOverview = false) {
    oState.baseMinZoom = baseMinZoom;
    oState.isTravelOverview = isTravelOverview;
    if (isTravelOverview) {
      oState.markerZooms = {};
      return;
    }

    const maxZ = map.getMaxZoom();
    const container = map.getContainer();
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    const markers = getActiveMarkers();

    const cacheKey = `${w}x${h}:${baseMinZoom.toFixed(3)}:${maxZ.toFixed(2)}:${markers.map((m) => m.id).join(",")}`;
    const cached = specsCache.get(cacheKey);
    if (cached) {
      oState.markerZooms = cached;
      return;
    }

    const padX = Math.min(Math.floor(w * 0.3), Math.max(64, Math.round(w * 0.26)));
    const padYTop = Math.min(Math.floor(h * 0.3), Math.max(92, Math.round(h * 0.26)));
    const padYBottom = Math.min(Math.floor(h * 0.3), Math.max(96, Math.round(h * 0.26)));
    const availW = Math.max(40, w - padX * 2);
    const availH = Math.max(40, h - padYTop - padYBottom);
    const centerBiasPx = (padYTop - padYBottom) * 0.5;

    const specs = {};
    for (let i = 0; i < markers.length; i++) {
      const marker = markers[i];
      const nbb = outlineNormBboxes[marker.id];
      if (!nbb) continue;
      const spanX = Math.max(1e-9, nbb[2] - nbb[0]);
      const spanY = Math.max(1e-9, nbb[3] - nbb[1]);
      const zoomX = Math.log2(availW / (512 * spanX));
      const zoomY = Math.log2(availH / (512 * spanY));
      const camZoom = Math.min(zoomX, zoomY);
      const idealZoom = Math.min(maxZ - 0.35, Math.max(baseMinZoom + 0.65, camZoom));
      const midX = (nbb[0] + nbb[2]) * 0.5;
      const midY = (nbb[1] + nbb[3]) * 0.5;
      const offsetY = centerBiasPx / (512 * Math.pow(2, camZoom));
      const idealCenter = normToLonLat(midX, midY - offsetY);

      specs[marker.id] = {
        idealZoom,
        idealCenter,
        enterZoom: idealZoom - 0.12,
        exitZoom: idealZoom - 0.3,
      };
    }
    specsCache.set(cacheKey, specs);
    oState.markerZooms = specs;
  }

  function applyHoverPaint() {
    const h = oState.hoveredId;
    const fillExpr = h ? ["case", ["==", ["get", "id"], h], ["get", "fillOpacityHover"], ["get", "fillOpacity"]] : ["get", "fillOpacity"];
    const casingW = h ? ["case", ["==", ["get", "id"], h], 6.4, 5.0] : 5.0;
    const strokeW = h ? ["case", ["==", ["get", "id"], h], 3.8, 2.8] : 2.8;

    ["outlines-static", "outlines-anim"].forEach((prefix) => {
      if (map.getLayer(`${prefix}-fill`)) {
        map.setPaintProperty(`${prefix}-fill`, "fill-opacity", fillExpr);
      }
      if (map.getLayer(`${prefix}-casing`)) {
        map.setPaintProperty(`${prefix}-casing`, "line-width", casingW);
      }
      if (map.getLayer(`${prefix}-stroke`)) {
        map.setPaintProperty(`${prefix}-stroke`, "line-width", strokeW);
      }
    });
  }

  function setHoveredId(id) {
    const next = id || null;
    if (oState.hoveredId === next) return;
    oState.hoveredId = next;
    applyHoverPaint();
  }

  function renderOutlines() {
    const staticSrc = map.getSource("outlines-static");
    const animSrc = map.getSource("outlines-anim");
    if (!staticSrc || !animSrc) return;

    if (oState.isTravelOverview) {
      if (oState.staticHasData || oState.lastStaticKey !== "") {
        staticSrc.setData({ type: "FeatureCollection", features: [] });
        oState.staticHasData = false;
        oState.lastStaticKey = "";
      }
      if (oState.animHasData) {
        animSrc.setData({ type: "FeatureCollection", features: [] });
        oState.animHasData = false;
      }
      return;
    }

    const markers = getActiveMarkers();
    const staticPairs = [];
    const animPairs = [];

    for (let i = 0; i < markers.length; i++) {
      const marker = markers[i];
      const rec = outlinesData[marker.id];
      if (!rec) continue;
      const progress = oState.markerAnims[marker.id]?.progress || 0;
      if (progress <= 0.001) continue;
      const entry = { marker, rec, progress };
      if (progress >= 0.999) staticPairs.push(entry);
      else animPairs.push(entry);
    }

    staticPairs.sort((a, b) => (b.rec.area_m2 || 0) - (a.rec.area_m2 || 0));
    const staticKey = staticPairs.map((p) => p.marker.id).join(",");

    if (staticKey !== oState.lastStaticKey) {
      oState.lastStaticKey = staticKey;
      if (staticPairs.length === 0) {
        if (oState.staticHasData) {
          staticSrc.setData({ type: "FeatureCollection", features: [] });
          oState.staticHasData = false;
        }
      } else {
        staticSrc.setData({
          type: "FeatureCollection",
          features: staticPairs.map(({ marker, rec, progress }) => buildOutlineFeature(marker, rec, progress)),
        });
        oState.staticHasData = true;
      }
    }

    if (animPairs.length === 0) {
      if (oState.animHasData) {
        animSrc.setData({ type: "FeatureCollection", features: [] });
        oState.animHasData = false;
      }
    } else {
      animPairs.sort((a, b) => (b.rec.area_m2 || 0) - (a.rec.area_m2 || 0));
      animSrc.setData({
        type: "FeatureCollection",
        features: animPairs.map(({ marker, rec, progress }) => buildOutlineFeature(marker, rec, progress)),
      });
      oState.animHasData = true;
    }
  }

  function runAnimTick(now) {
    let anyRunning = false;
    let anyProgressChanged = false;
    const anims = Object.values(oState.markerAnims);
    for (let i = 0; i < anims.length; i++) {
      const anim = anims[i];
      if (Math.abs(anim.target - anim.progress) < 0.001) {
        if (anim.progress !== anim.target) {
          anim.progress = anim.target;
          anyProgressChanged = true;
        }
        continue;
      }
      const expanding = anim.target > anim.startVal;
      const raw = Math.min(1, (now - anim.startTime) / anim.duration);
      const eased = expanding ? easeOutCubic(raw) : easeInOutQuad(raw);
      anim.progress = raw >= 1 ? anim.target : anim.startVal + (anim.target - anim.startVal) * eased;
      anyProgressChanged = true;
      if (raw < 1) anyRunning = true;
    }

    if (anyProgressChanged) {
      renderOutlines();
      onMarkersChanged();
    }

    const mask = currentMask(getActiveMarkers());
    if (mask !== oState.lastMask) {
      oState.lastMask = mask;
      onOutlineMaskChanged();
    } else if (!anyRunning && mask !== "") {
      onOutlineMaskChanged();
    }

    if (anyRunning) {
      oState.animRaf = requestAnimationFrame(runAnimTick);
    } else {
      oState.animRaf = null;
    }
  }

  function syncZoomThreshold() {
    if (oState.isTravelOverview) return;
    const z = map.getZoom();
    const now = performance.now();
    let changed = false;

    const markers = getActiveMarkers();
    for (let i = 0; i < markers.length; i++) {
      const marker = markers[i];
      const spec = oState.markerZooms[marker.id];
      if (!spec) continue;
      let anim = oState.markerAnims[marker.id];
      if (!anim) {
        anim = { active: false, progress: 0, startVal: 0, target: 0, startTime: now, duration: 320 };
        oState.markerAnims[marker.id] = anim;
      }
      if (!anim.active && z >= spec.enterZoom) {
        anim.active = true;
        anim.startVal = anim.progress;
        anim.target = 1;
        anim.startTime = now;
        anim.duration = 320;
        changed = true;
      } else if (anim.active && z < spec.exitZoom) {
        anim.active = false;
        anim.startVal = anim.progress;
        anim.target = 0;
        anim.startTime = now;
        anim.duration = 240;
        changed = true;
      }
    }

    if (changed && !oState.animRaf) {
      oState.animRaf = requestAnimationFrame(runAnimTick);
    }
  }

  function resetAnims() {
    if (oState.animRaf) {
      cancelAnimationFrame(oState.animRaf);
      oState.animRaf = null;
    }
    oState.markerAnims = {};
    oState.lastMask = "";
    oState.lastStaticKey = "";
    oState.hoveredId = null;
    renderOutlines();
    applyHoverPaint();
  }

  function getProgress(markerId) {
    return oState.markerAnims[markerId]?.progress || 0;
  }

  function isOutlineActive(markerId) {
    return getProgress(markerId) > 0.05;
  }

  function hasAnyOutline() {
    return oState.staticHasData || oState.animHasData;
  }

  /**
   * Snapshot active outline polygons & padded bounding boxes once per route pass
   * so >98% of sample queries are rejected in 4 float comparisons.
   */
  function createBlocker(clearM) {
    const markers = getActiveMarkers();
    const entries = [];
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      const anim = oState.markerAnims[m.id];
      const rec = outlinesData[m.id];
      const bb = outlineBboxes[m.id];
      if (anim && anim.progress > 0.05 && rec?.geometry && bb) {
        const midLat = (bb[0][1] + bb[1][1]) * 0.5;
        const latPad = clearM / DEG_LAT_M + 1e-6;
        const lonPad = clearM / degLonM(midLat) + 1e-6;
        entries.push({
          minLon: bb[0][0] - lonPad,
          maxLon: bb[1][0] + lonPad,
          minLat: bb[0][1] - latPad,
          maxLat: bb[1][1] + latPad,
          geometry: rec.geometry,
        });
      }
    }
    if (entries.length === 0) return null;

    return (lonLat) => {
      const lon = lonLat[0];
      const lat = lonLat[1];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (lon < e.minLon || lon > e.maxLon || lat < e.minLat || lat > e.maxLat) continue;
        if (distanceToGeomM(lonLat, e.geometry) < clearM) return true;
      }
      return false;
    };
  }

  function isBlocked(lonLat, clearM) {
    const fn = createBlocker(clearM);
    return fn ? fn(lonLat) : false;
  }

  /** Option A Two-Stage Click helper: returns true if zoom-to-outline framing occurred. */
  function focusVenueIfZoomedOut(marker) {
    const spec = oState.markerZooms[marker.id];
    if (!spec) return false;
    const z = map.getZoom();
    if (z >= spec.enterZoom && isOutlineActive(marker.id)) {
      return false;
    }
    map.easeTo({
      center: spec.idealCenter,
      zoom: Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), spec.idealZoom)),
      duration: 560,
    });
    return true;
  }

  return {
    outlineBboxes,
    computeSpecs,
    renderOutlines,
    setHoveredId,
    syncZoomThreshold,
    resetAnims,
    getProgress,
    isOutlineActive,
    hasAnyOutline,
    createBlocker,
    isBlocked,
    focusVenueIfZoomedOut,
  };
}
