import { CONTINUOUS_BLUE_GRADIENT, PALETTE } from "./icons.js";

const DEG_LAT_M = 111132.92;
const LOCKED_BEAD_LEN_PX = 4.0;
const LOCKED_BEAD_GAP_PX = 2.5;
const LOCKED_BEAD_WIDTH_PX = 3.4;

function degLonM(latDeg) {
  return 111319.49 * Math.cos((latDeg * Math.PI) / 180);
}

function metersPerPx(latDeg, zoom) {
  return (156543.03392 * Math.cos((latDeg * Math.PI) / 180)) / Math.pow(2, zoom);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function interpolateGradientColor(stops, t) {
  const clamped = clamp(t, 0, 1);
  if (!stops || stops.length === 0) return PALETTE.morning;
  if (stops.length === 1) return stops[0];
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const localT = scaled - idx;
  const [r1, g1, b1] = hexToRgb(stops[idx]);
  const [r2, g2, b2] = hexToRgb(stops[idx + 1]);
  const r = Math.round(r1 + (r2 - r1) * localT);
  const g = Math.round(g1 + (g2 - g1) * localT);
  const b = Math.round(b1 + (b2 - b1) * localT);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b
    .toString(16)
    .padStart(2, "0")}`;
}

const BLUE_GRADIENT_LUT = Array.from({ length: 256 }, (_, i) =>
  interpolateGradientColor(CONTINUOUS_BLUE_GRADIENT, i / 255)
);

function lookupBlueGradient(t) {
  const idx = Math.min(255, Math.max(0, (t * 255 + 0.5) | 0));
  return BLUE_GRADIENT_LUT[idx];
}

function gradientExpressionForStops(stops) {
  if (!stops || stops.length < 2) {
    const f = stops?.[0] || PALETTE.morning;
    return ["interpolate", ["linear"], ["line-progress"], 0, f, 1, f];
  }
  const expr = ["interpolate", ["linear"], ["line-progress"]];
  stops.forEach((hex, idx) => expr.push(idx / (stops.length - 1), hex));
  return expr;
}

function findSegmentIdx(cumDist, target, hint = 0) {
  const maxIdx = cumDist.length - 2;
  if (hint >= 0 && hint <= maxIdx) {
    if (cumDist[hint] <= target && target <= cumDist[hint + 1]) return hint;
    let lo = hint;
    while (lo < maxIdx && cumDist[lo + 1] < target) lo += 1;
    if (cumDist[lo] <= target) return lo;
  }
  let lo = 0;
  let hi = maxIdx;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumDist[mid + 1] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function samplePointAndTangent(ptsXY, cumDist, s, lookM, totalLen, cursorHint = 0) {
  const target = clamp(s, 0, totalLen);
  const idx = findSegmentIdx(cumDist, target, cursorHint);
  const segLen = Math.max(1e-6, cumDist[idx + 1] - cumDist[idx]);
  const f = clamp((target - cumDist[idx]) / segLen, 0, 1);
  const x = ptsXY[idx][0] + (ptsXY[idx + 1][0] - ptsXY[idx][0]) * f;
  const y = ptsXY[idx][1] + (ptsXY[idx + 1][1] - ptsXY[idx][1]) * f;

  const idxA = findSegmentIdx(cumDist, clamp(target - lookM, 0, totalLen), 0);
  const slA = Math.max(1e-6, cumDist[idxA + 1] - cumDist[idxA]);
  const lfA = clamp((clamp(target - lookM, 0, totalLen) - cumDist[idxA]) / slA, 0, 1);
  const xA = ptsXY[idxA][0] + (ptsXY[idxA + 1][0] - ptsXY[idxA][0]) * lfA;
  const yA = ptsXY[idxA][1] + (ptsXY[idxA + 1][1] - ptsXY[idxA][1]) * lfA;

  const idxB = findSegmentIdx(cumDist, clamp(target + lookM, 0, totalLen), idx);
  const slB = Math.max(1e-6, cumDist[idxB + 1] - cumDist[idxB]);
  const lfB = clamp((clamp(target + lookM, 0, totalLen) - cumDist[idxB]) / slB, 0, 1);
  const xB = ptsXY[idxB][0] + (ptsXY[idxB + 1][0] - ptsXY[idxB][0]) * lfB;
  const yB = ptsXY[idxB][1] + (ptsXY[idxB + 1][1] - ptsXY[idxB][1]) * lfB;

  let tx = xB - xA;
  let ty = yB - yA;
  const len = Math.hypot(tx, ty);
  if (len < 1e-6) {
    tx = ptsXY[idx + 1][0] - ptsXY[idx][0];
    ty = ptsXY[idx + 1][1] - ptsXY[idx][1];
    const fl = Math.max(1e-6, Math.hypot(tx, ty));
    tx /= fl;
    ty /= fl;
  } else {
    tx /= len;
    ty /= len;
  }
  return { x, y, tx, ty, nextIdx: idx };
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

function mergeIntervals(intervals) {
  if (intervals.length <= 1) return intervals;
  const out = [intervals[0].slice()];
  for (let i = 1; i < intervals.length; i++) {
    const prev = out[out.length - 1];
    const cur = intervals[i];
    if (cur[0] <= prev[1] + 1e-9) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      out.push(cur.slice());
    }
  }
  return out;
}

export function createRoutesController({
  map,
  outlinesCtrl,
  getFootFeatures,
  getTransitFeatures,
  getDetourPreview,
  getRouteStyle,
  getHoveredLegKey,
}) {
  const rState = {
    lastSampleZoom: null,
    lastVisibilitySig: "",
    lastPaintSig: "",
    hasData: {
      hit: false,
      detour: false,
      transit: false,
      casing: false,
      dashes: false,
      solid0: false,
      solid1: false,
      solid2: false,
      solid3: false,
    },
  };

  const footLegCache = new Map();
  const transitMercCache = new Map();

  function getCachedFootBase(feature) {
    const id = feature.properties?.id;
    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;
    if (id && footLegCache.has(id)) {
      const c = footLegCache.get(id);
      if (c.srcLen === coords.length) return c;
    }

    const midPt = coords[Math.floor(coords.length / 2)];
    const refLon = midPt[0];
    const refLat = midPt[1];
    const mLon = degLonM(refLat);

    const ptsXY = new Array(coords.length);
    const cumDist = new Array(coords.length);
    cumDist[0] = 0;
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (let i = 0; i < coords.length; i++) {
      const lon = coords[i][0];
      const lat = coords[i][1];
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      ptsXY[i] = [(lon - refLon) * mLon, (lat - refLat) * DEG_LAT_M];
      if (i > 0) {
        cumDist[i] = cumDist[i - 1] + Math.hypot(ptsXY[i][0] - ptsXY[i - 1][0], ptsXY[i][1] - ptsXY[i - 1][1]);
      }
    }
    const totalLen = cumDist[cumDist.length - 1];
    if (totalLen < 1) return null;

    const CHUNK = 24;
    const chunks = [];
    for (let i0 = 0; i0 < coords.length - 1; i0 += CHUNK) {
      const i1 = Math.min(coords.length - 1, i0 + CHUNK);
      let cMinLon = Infinity;
      let cMaxLon = -Infinity;
      let cMinLat = Infinity;
      let cMaxLat = -Infinity;
      for (let j = i0; j <= i1; j++) {
        const lon = coords[j][0];
        const lat = coords[j][1];
        if (lon < cMinLon) cMinLon = lon;
        if (lon > cMaxLon) cMaxLon = lon;
        if (lat < cMinLat) cMinLat = lat;
        if (lat > cMaxLat) cMaxLat = lat;
      }
      chunks.push({
        sStart: cumDist[i0],
        sEnd: cumDist[i1],
        minLon: cMinLon,
        maxLon: cMaxLon,
        minLat: cMinLat,
        maxLat: cMaxLat,
      });
    }

    const entry = {
      srcLen: coords.length,
      props: feature.properties,
      refLon,
      refLat,
      mLon,
      ptsXY,
      cumDist,
      totalLen,
      startXY: ptsXY[0],
      endXY: ptsXY[ptsXY.length - 1],
      bbox: [minLon, minLat, maxLon, maxLat],
      chunks,
    };
    if (id) footLegCache.set(id, entry);
    return entry;
  }

  function computeLegRanges(features) {
    const bases = features.map((f) => getCachedFootBase(f));
    const totalDayLen = bases.reduce((sum, b) => sum + (b ? b.totalLen : 0), 0);
    let cumStart = 0;
    return bases.map((base) => {
      if (!base || totalDayLen <= 0) {
        return { base, cumStart: 0, totalDayLen: 1, uStart: 0, uEnd: 1 };
      }
      const uStart = cumStart / totalDayLen;
      const uEnd = (cumStart + base.totalLen) / totalDayLen;
      const entry = { base, cumStart, totalDayLen, uStart, uEnd };
      cumStart += base.totalLen;
      return entry;
    });
  }

  function getTransitMercCacheEntry(feature) {
    const key = feature.properties?.id;
    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;
    if (key && transitMercCache.has(key)) {
      const cached = transitMercCache.get(key);
      if (cached.srcLen === coords.length) return cached;
    }

    const ptsN = new Array(coords.length);
    const cumN = new Array(coords.length);
    cumN[0] = 0;
    for (let i = 0; i < coords.length; i++) {
      ptsN[i] = lonLatToNorm(coords[i][0], coords[i][1]);
      if (i > 0) {
        cumN[i] = cumN[i - 1] + Math.hypot(ptsN[i][0] - ptsN[i - 1][0], ptsN[i][1] - ptsN[i - 1][1]);
      }
    }

    const CHUNK = 32;
    const chunks = [];
    for (let i0 = 0; i0 < ptsN.length - 1; i0 += CHUNK) {
      const i1 = Math.min(ptsN.length - 1, i0 + CHUNK);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let j = i0; j <= i1; j++) {
        const x = ptsN[j][0];
        const y = ptsN[j][1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      chunks.push({
        sStartN: cumN[i0],
        sEndN: cumN[i1],
        minX,
        maxX,
        minY,
        maxY,
      });
    }

    const entry = {
      srcLen: coords.length,
      ptsN,
      cumN,
      totalN: cumN[cumN.length - 1],
      chunks,
    };
    if (key) transitMercCache.set(key, entry);
    return entry;
  }

  function pointAtNormDist(entry, targetN, hint = 0) {
    const { ptsN, cumN, totalN } = entry;
    const d = clamp(targetN, 0, totalN);
    const idx = findSegmentIdx(cumN, d, hint);
    const seg = Math.max(1e-12, cumN[idx + 1] - cumN[idx]);
    const t = clamp((d - cumN[idx]) / seg, 0, 1);
    return {
      pt: [
        ptsN[idx][0] + (ptsN[idx + 1][0] - ptsN[idx][0]) * t,
        ptsN[idx][1] + (ptsN[idx + 1][1] - ptsN[idx][1]) * t,
      ],
      idx,
    };
  }

  function sampleTransitDottedFeatures(features) {
    if (!features || features.length === 0) return [];
    const worldSize = 512 * Math.pow(2, map.getZoom());
    const b = map.getBounds();
    const [nxW, nyN] = lonLatToNorm(b.getWest(), b.getNorth());
    const [nxE, nyS] = lonLatToNorm(b.getEast(), b.getSouth());
    const fullWorld = nxE <= nxW || nxE - nxW >= 0.85 || b.getEast() - b.getWest() >= 340;
    const padX = Math.max(0.0005, (nxE - nxW) * 0.25);
    const padY = Math.max(0.0005, (nyS - nyN) * 0.25);
    const nxMin = fullWorld ? -1 : nxW - padX;
    const nxMax = fullWorld ? 2 : nxE + padX;
    const nyMin = fullWorld ? -1 : nyN - padY;
    const nyMax = fullWorld ? 2 : nyS + padY;

    const dashPx = 4.2;
    const gapPx = 4.8;
    const pitchPx = dashPx + gapPx;
    const endClearPx = 14.0;
    const dotted = [];

    for (let fIdx = 0; fIdx < features.length; fIdx++) {
      const f = features[fIdx];
      const entry = getTransitMercCacheEntry(f);
      if (!entry) continue;
      const totalPx = entry.totalN * worldSize;
      const props = { mode: f.properties.mode, legKey: f.properties.id };
      if (totalPx < endClearPx * 2 + 4) {
        dotted.push({ type: "Feature", properties: props, geometry: f.geometry });
        continue;
      }

      const startS = endClearPx;
      const endS = totalPx - endClearPx;

      let intervals;
      if (fullWorld) {
        intervals = [[startS, endS]];
      } else {
        const raw = [];
        for (let c = 0; c < entry.chunks.length; c++) {
          const ch = entry.chunks[c];
          if (ch.maxX < nxMin || ch.minX > nxMax || ch.maxY < nyMin || ch.minY > nyMax) continue;
          const a = Math.max(startS, ch.sStartN * worldSize - pitchPx);
          const zPx = Math.min(endS, ch.sEndN * worldSize + pitchPx);
          if (zPx > a) raw.push([a, zPx]);
        }
        intervals = mergeIntervals(raw);
      }

      let cursor = 0;
      for (let iv = 0; iv < intervals.length; iv++) {
        const ivStart = intervals[iv][0];
        const ivEnd = intervals[iv][1];
        const firstStep = Math.max(0, Math.ceil((ivStart - startS) / pitchPx));
        let s0 = startS + firstStep * pitchPx;
        for (; s0 < ivEnd; s0 += pitchPx) {
          const s1 = Math.min(endS, s0 + dashPx);
          if (s1 - s0 < 1.2) continue;
          const resA = pointAtNormDist(entry, s0 / worldSize, cursor);
          cursor = resA.idx;
          const resB = pointAtNormDist(entry, s1 / worldSize, cursor);
          const pA = resA.pt;
          const pB = resB.pt;
          if (!fullWorld) {
            const inViewA = pA[0] >= nxMin && pA[0] <= nxMax && pA[1] >= nyMin && pA[1] <= nyMax;
            const inViewB = pB[0] >= nxMin && pB[0] <= nxMax && pB[1] >= nyMin && pB[1] <= nyMax;
            if (!inViewA && !inViewB) continue;
          }
          dotted.push({
            type: "Feature",
            properties: props,
            geometry: {
              type: "LineString",
              coordinates: [normToLonLat(pA[0], pA[1]), normToLonLat(pB[0], pB[1])],
            },
          });
        }
      }
    }

    return dotted;
  }

  function renderTransitDotted() {
    const src = map.getSource("routes-transit");
    if (!src) return;
    const transitFeatures = getTransitFeatures();
    if (transitFeatures.length === 0) {
      if (rState.hasData.transit) {
        src.setData({ type: "FeatureCollection", features: [] });
        rState.hasData.transit = false;
      }
      return;
    }
    src.setData({
      type: "FeatureCollection",
      features: sampleTransitDottedFeatures(transitFeatures),
    });
    rState.hasData.transit = true;
  }

  function renderHitAndDetour() {
    const footFeatures = getFootFeatures();
    const transitFeatures = getTransitFeatures();
    const detour = getDetourPreview();

    const hitSrc = map.getSource("routes-hit");
    if (hitSrc) {
      if (footFeatures.length === 0 && transitFeatures.length === 0) {
        if (rState.hasData.hit) {
          hitSrc.setData({ type: "FeatureCollection", features: [] });
          rState.hasData.hit = false;
        }
      } else {
        const hitFeatures = [...footFeatures, ...transitFeatures].map((f, idx) => {
          const p = f.properties;
          const primaryColor =
            p.mode === "plane"
              ? PALETTE.routeFlight
              : p.mode === "bus" || p.mode === "train"
              ? PALETTE.routeTransit
              : lookupBlueGradient((idx + 0.5) / Math.max(1, footFeatures.length));
          return {
            type: "Feature",
            properties: {
              id: p.id,
              legKey: p.id,
              swatchColor: primaryColor,
            },
            geometry: f.geometry,
          };
        });
        hitSrc.setData({ type: "FeatureCollection", features: hitFeatures });
        rState.hasData.hit = true;
      }
    }

    const detourSrc = map.getSource("routes-detour");
    if (detourSrc) {
      if (!detour) {
        if (rState.hasData.detour) {
          detourSrc.setData({ type: "FeatureCollection", features: [] });
          rState.hasData.detour = false;
        }
      } else {
        detourSrc.setData({ type: "FeatureCollection", features: [detour] });
        rState.hasData.detour = true;
      }
    }
  }

  function syncVisibility() {
    const style = getRouteStyle();
    const hasFoot = getFootFeatures().length > 0;
    const sig = `${hasFoot ? 1 : 0}|${style}`;
    if (sig === rState.lastVisibilitySig) return;
    rState.lastVisibilitySig = sig;

    const showStitched = hasFoot && style === "stitched";
    const showSolid = hasFoot && style === "solid";

    ["routes-v5-casing", "routes-dashes"].forEach((id) => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", showStitched ? "visible" : "none");
      }
    });
    for (let i = 0; i < 4; i++) {
      [`routes-solid-halo-${i}`, `routes-solid-border-${i}`, `routes-solid-line-${i}`].forEach((id) => {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, "visibility", showSolid ? "visible" : "none");
        }
      });
    }
  }

  function updatePaint() {
    const footFeatures = getFootFeatures();
    if (footFeatures.length === 0) return;

    const hKey = getHoveredLegKey() || "";
    const style = getRouteStyle();

    if (style === "stitched") {
      if (!map.getLayer("routes-dashes")) return;
      const sig = `stitched|${hKey}`;
      if (sig === rState.lastPaintSig) return;
      rState.lastPaintSig = sig;

      const w = LOCKED_BEAD_WIDTH_PX;
      if (!hKey) {
        map.setPaintProperty("routes-v5-casing", "line-width", w + 2.2);
        map.setPaintProperty("routes-v5-casing", "line-opacity", 0.94);
        map.setPaintProperty("routes-dashes", "line-width", w);
        map.setPaintProperty("routes-dashes", "line-opacity", 1);
      } else {
        map.setPaintProperty("routes-v5-casing", "line-width", [
          "case",
          ["==", ["get", "legKey"], hKey],
          w + 3.2,
          w + 2.2,
        ]);
        map.setPaintProperty("routes-v5-casing", "line-opacity", [
          "case",
          ["==", ["get", "legKey"], hKey],
          0.98,
          0.42,
        ]);
        map.setPaintProperty("routes-dashes", "line-width", [
          "case",
          ["==", ["get", "legKey"], hKey],
          w + 0.9,
          w,
        ]);
        map.setPaintProperty("routes-dashes", "line-opacity", [
          "case",
          ["==", ["get", "legKey"], hKey],
          1,
          0.4,
        ]);
      }
      return;
    }

    const z = map.getZoom();
    const t = clamp((z - 14.0) / 5.5, 0, 1);
    const solidW = 4.2 + t * 2.0;
    const sig = `solid|${solidW.toFixed(2)}|${hKey}|${footFeatures.map((f) => f.properties.id).join(",")}`;
    if (sig === rState.lastPaintSig) return;
    rState.lastPaintSig = sig;

    for (let i = 0; i < 4; i++) {
      if (!map.getLayer(`routes-solid-line-${i}`)) continue;
      const legKey = footFeatures[i]?.properties?.id;
      const isHovered = Boolean(hKey && legKey === hKey);
      const dimmed = Boolean(hKey && legKey && legKey !== hKey);
      const curW = isHovered ? solidW + 1.1 : solidW;
      map.setPaintProperty(`routes-solid-halo-${i}`, "line-width", curW + 4.4);
      map.setPaintProperty(`routes-solid-halo-${i}`, "line-opacity", dimmed ? 0.45 : 0.95);
      map.setPaintProperty(`routes-solid-border-${i}`, "line-width", curW + 2.2);
      map.setPaintProperty(`routes-solid-border-${i}`, "line-opacity", dimmed ? 0.42 : 0.96);
      map.setPaintProperty(`routes-solid-line-${i}`, "line-width", curW);
      map.setPaintProperty(`routes-solid-line-${i}`, "line-opacity", dimmed ? 0.4 : 1);
    }
  }

  function clearFootSources() {
    if (rState.hasData.casing) {
      map.getSource("routes-v5-casing")?.setData({ type: "FeatureCollection", features: [] });
      rState.hasData.casing = false;
    }
    if (rState.hasData.dashes) {
      map.getSource("routes-dashes")?.setData({ type: "FeatureCollection", features: [] });
      rState.hasData.dashes = false;
    }
    for (let i = 0; i < 4; i++) {
      const k = `solid${i}`;
      if (rState.hasData[k]) {
        map.getSource(`routes-solid-${i}`)?.setData({ type: "FeatureCollection", features: [] });
        rState.hasData[k] = false;
      }
    }
  }

  function renderFootGeometry() {
    syncVisibility();
    const footFeatures = getFootFeatures();
    const z = map.getZoom();
    rState.lastSampleZoom = z;

    if (footFeatures.length === 0) {
      clearFootSources();
      return;
    }

    const style = getRouteStyle();
    const legRanges = computeLegRanges(footFeatures);
    const vb = map.getBounds();
    const padLon = Math.max(0.001, (vb.getEast() - vb.getWest()) * 0.35);
    const padLat = Math.max(0.001, (vb.getNorth() - vb.getSouth()) * 0.35);
    const vMinLon = vb.getWest() - padLon;
    const vMaxLon = vb.getEast() + padLon;
    const vMinLat = vb.getSouth() - padLat;
    const vMaxLat = vb.getNorth() + padLat;

    const refMpp = metersPerPx(legRanges[0]?.base?.refLat || 43.77, z);
    const blocker = outlinesCtrl.createBlocker ? outlinesCtrl.createBlocker(5.0 * refMpp) : null;

    const sampleCleared = (base, s, pinClearM, offsetM, lookM, cursor) => {
      const { x, y, tx, ty, nextIdx } = samplePointAndTangent(
        base.ptsXY,
        base.cumDist,
        s,
        lookM,
        base.totalLen,
        cursor
      );
      if (
        Math.hypot(x - base.startXY[0], y - base.startXY[1]) < pinClearM ||
        Math.hypot(x - base.endXY[0], y - base.endXY[1]) < pinClearM
      ) {
        return { pt: null, nextIdx };
      }
      const ox = x + ty * offsetM;
      const oy = y - tx * offsetM;
      const lonLat = [base.refLon + ox / base.mLon, base.refLat + oy / DEG_LAT_M];
      if (blocker && blocker(lonLat)) {
        return { pt: null, nextIdx };
      }
      return { pt: lonLat, nextIdx };
    };

    if (style === "stitched") {
      const beadFeatures = [];
      const casingFeatures = [];
      const centerDashPx = Math.max(0.15, LOCKED_BEAD_LEN_PX - LOCKED_BEAD_WIDTH_PX);
      const effectivePaintedPx = centerDashPx + LOCKED_BEAD_WIDTH_PX;
      const pitchPx = effectivePaintedPx + LOCKED_BEAD_GAP_PX;

      for (let r = 0; r < legRanges.length; r++) {
        const { base, cumStart, totalDayLen } = legRanges[r];
        if (!base) continue;
        if (
          base.bbox[2] < vMinLon ||
          base.bbox[0] > vMaxLon ||
          base.bbox[3] < vMinLat ||
          base.bbox[1] > vMaxLat
        ) {
          continue;
        }

        const mpp = metersPerPx(base.refLat, z);
        const offsetM = 2.5 * mpp;
        const pinClearM = 8.0 * mpp;
        const dashM = Math.max(0.15 * mpp, centerDashPx * mpp);
        const pitchM = Math.max(dashM + 0.5 * mpp, pitchPx * mpp);
        const lookM = Math.max(6.0, 10.0 * mpp);

        const rawChunks = [];
        for (let c = 0; c < base.chunks.length; c++) {
          const ch = base.chunks[c];
          if (ch.maxLon < vMinLon || ch.minLon > vMaxLon || ch.maxLat < vMinLat || ch.minLat > vMaxLat) {
            continue;
          }
          const a = Math.max(0, ch.sStart - pitchM);
          const bS = Math.min(base.totalLen, ch.sEnd + pitchM);
          if (bS > a) rawChunks.push([a, bS]);
        }
        const visIntervals = mergeIntervals(rawChunks);
        if (visIntervals.length === 0) continue;

        const legProps = { legKey: base.props.id };

        // Unbroken continuous ivory casing outside pins & active outlines
        const casingStepM = Math.max(2.0, 8.0 * mpp);
        let casingCursor = 0;
        for (let iv = 0; iv < visIntervals.length; iv++) {
          const ivStart = visIntervals[iv][0];
          const ivEnd = visIntervals[iv][1];
          const steps = Math.max(2, Math.ceil((ivEnd - ivStart) / casingStepM));
          let casingRun = [];
          for (let k = 0; k <= steps; k++) {
            const s = ivStart + ((ivEnd - ivStart) * k) / steps;
            const res = sampleCleared(base, s, pinClearM, offsetM, lookM, casingCursor);
            casingCursor = res.nextIdx;
            if (res.pt) {
              casingRun.push(res.pt);
            } else if (casingRun.length >= 2) {
              casingFeatures.push({
                type: "Feature",
                properties: legProps,
                geometry: { type: "LineString", coordinates: casingRun },
              });
              casingRun = [];
            } else {
              casingRun = [];
            }
          }
          if (casingRun.length >= 2) {
            casingFeatures.push({
              type: "Feature",
              properties: legProps,
              geometry: { type: "LineString", coordinates: casingRun },
            });
          }
        }

        // Stitched gradient beads
        let beadCursor = 0;
        for (let iv = 0; iv < visIntervals.length; iv++) {
          const ivStart = visIntervals[iv][0];
          const ivEnd = visIntervals[iv][1];
          let s0 = Math.ceil(ivStart / pitchM) * pitchM;
          for (; s0 < ivEnd; s0 += pitchM) {
            const s1 = Math.min(base.totalLen, s0 + dashM);
            if (s1 - s0 < dashM * 0.2) continue;

            const resA = sampleCleared(base, s0, pinClearM, offsetM, lookM, beadCursor);
            beadCursor = resA.nextIdx;
            if (!resA.pt) continue;
            const resB = sampleCleared(base, s1, pinClearM, offsetM, lookM, beadCursor);
            if (!resB.pt) continue;

            const u = clamp((cumStart + (s0 + s1) * 0.5) / totalDayLen, 0, 1);
            beadFeatures.push({
              type: "Feature",
              properties: { legKey: base.props.id, color: lookupBlueGradient(u) },
              geometry: { type: "LineString", coordinates: [resA.pt, resB.pt] },
            });
          }
        }
      }

      map.getSource("routes-v5-casing")?.setData({
        type: "FeatureCollection",
        features: casingFeatures,
      });
      rState.hasData.casing = casingFeatures.length > 0;
      map.getSource("routes-dashes")?.setData({
        type: "FeatureCollection",
        features: beadFeatures,
      });
      rState.hasData.dashes = beadFeatures.length > 0;
    } else {
      for (let i = 0; i < 4; i++) {
        const src = map.getSource(`routes-solid-${i}`);
        if (!src) continue;
        const range = legRanges[i];
        const sk = `solid${i}`;
        if (!range || !range.base) {
          if (rState.hasData[sk]) {
            src.setData({ type: "FeatureCollection", features: [] });
            rState.hasData[sk] = false;
          }
          continue;
        }

        const { base, uStart, uEnd } = range;
        const mpp = metersPerPx(base.refLat, z);
        const offsetM = 2.5 * mpp;
        const pinClearM = 8.0 * mpp;
        const sampleStepM = Math.max(1.5, 6.0 * mpp);
        const lookM = Math.max(sampleStepM * 1.4, 7.0);

        const runs = [];
        let curRun = [];
        let solidCursor = 0;
        const steps = Math.max(2, Math.ceil(base.totalLen / sampleStepM));
        for (let k = 0; k <= steps; k++) {
          const s = (base.totalLen * k) / steps;
          const res = sampleCleared(base, s, pinClearM, offsetM, lookM, solidCursor);
          solidCursor = res.nextIdx;
          if (res.pt) curRun.push(res.pt);
          else if (curRun.length >= 2) {
            runs.push(curRun);
            curRun = [];
          } else curRun = [];
        }
        if (curRun.length >= 2) runs.push(curRun);

        src.setData({
          type: "FeatureCollection",
          features: runs.map((coords) => ({
            type: "Feature",
            properties: { legKey: base.props.id },
            geometry: { type: "LineString", coordinates: coords },
          })),
        });
        rState.hasData[sk] = runs.length > 0;

        const stops = [0, 0.25, 0.5, 0.75, 1].map((f) =>
          lookupBlueGradient(uStart + (uEnd - uStart) * f)
        );
        if (map.getLayer(`routes-solid-line-${i}`)) {
          map.setPaintProperty(`routes-solid-line-${i}`, "line-gradient", gradientExpressionForStops(stops));
        }
      }
    }

    updatePaint();
  }

  function renderAll() {
    renderHitAndDetour();
    renderTransitDotted();
    renderFootGeometry();
  }

  function onZoom() {
    const hasFoot = getFootFeatures().length > 0;
    const hasTransit = getTransitFeatures().length > 0;
    if (!hasFoot && !hasTransit) return;

    const z = map.getZoom();
    const threshold = hasTransit && !hasFoot ? 0.35 : 0.22;
    if (rState.lastSampleZoom === null || Math.abs(z - rState.lastSampleZoom) >= threshold) {
      rState.lastSampleZoom = z;
      if (hasTransit) renderTransitDotted();
      if (hasFoot) renderFootGeometry();
      else syncVisibility();
    } else if (hasFoot) {
      updatePaint();
    }
  }

  function onMoveEnd() {
    const hasTransit = getTransitFeatures().length > 0;
    const hasFoot = getFootFeatures().length > 0;
    if (hasTransit) {
      renderTransitDotted();
    }
    if (hasFoot && getRouteStyle() === "stitched" && map.getZoom() > map.getMinZoom() + 0.45) {
      renderFootGeometry();
    }
  }

  return {
    renderAll,
    renderHitAndDetour,
    renderTransitDotted,
    renderFootGeometry,
    updatePaint,
    syncVisibility,
    onZoom,
    onMoveEnd,
  };
}
