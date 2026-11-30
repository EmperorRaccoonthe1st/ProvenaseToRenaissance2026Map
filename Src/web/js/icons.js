export const PALETTE = {
  morning: "#4E8EE9",
  midday: "#336BC2",
  afternoon: "#1D4687",
  optional: "#E489A5",
  gold: "#D4A024",
  goldEdge: "#9B6F0C",
  crimson: "#8E1F3B",
  routeFlight: "#4F748D",
  routeTransit: "#8E1F3B",
  ivory: "#FAF6EE",
};

export const CONTINUOUS_BLUE_GRADIENT = [
  "#7FB8F2",
  "#4E8EE9",
  "#2F69C4",
  "#1C458A",
  "#0D244D",
];

/** Prominent 52x52 (3x HiDPI) solid Gold Star so Home Bases anchor every view clearly. */
export function drawStarCanvas(fill = PALETTE.gold) {
  const scale = 3;
  const size = 52;
  const canvas = document.createElement("canvas");
  canvas.width = size * scale;
  canvas.height = size * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const cx = 26;
  const cy = 26;
  const outer = 22.0;
  const inner = 9.6;

  ctx.save();
  ctx.shadowColor = "rgba(32, 24, 18, 0.34)";
  ctx.shadowBlur = 4.8;
  ctx.shadowOffsetY = 1.8;

  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  ctx.lineWidth = 2.4;
  ctx.lineJoin = "round";
  ctx.strokeStyle = PALETTE.ivory;
  ctx.stroke();

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function drawPinCanvas(fill, innerType = "dot") {
  const scale = 3;
  const w = 32;
  const h = 40;
  const canvas = document.createElement("canvas");
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  ctx.save();
  ctx.shadowColor = "rgba(32, 24, 18, 0.28)";
  ctx.shadowBlur = 3.5;
  ctx.shadowOffsetY = 1.5;

  ctx.beginPath();
  ctx.moveTo(16, 37.5);
  ctx.bezierCurveTo(14.8, 36.2, 3, 25.5, 3, 15.2);
  ctx.arc(16, 15.2, 13, Math.PI, 0, false);
  ctx.bezierCurveTo(29, 25.5, 17.2, 36.2, 16, 37.5);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  ctx.lineWidth = 2.1;
  ctx.strokeStyle = PALETTE.ivory;
  ctx.stroke();

  if (innerType === "dot") {
    ctx.beginPath();
    ctx.arc(16, 15, 3.9, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.ivory;
    ctx.fill();
  } else if (innerType === "paintbrush") {
    ctx.save();
    ctx.translate(16, 14.6);
    ctx.rotate(-Math.PI / 4);
    ctx.strokeStyle = PALETTE.ivory;
    ctx.fillStyle = PALETTE.ivory;
    ctx.lineWidth = 2.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-5.4, 0);
    ctx.lineTo(1.2, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(1.2, -2.2);
    ctx.quadraticCurveTo(6.0, -1.8, 6.6, 0);
    ctx.quadraticCurveTo(6.0, 1.8, 1.2, 2.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function drawForkCanvas() {
  const scale = 3;
  const size = 28;
  const canvas = document.createElement("canvas");
  canvas.width = size * scale;
  canvas.height = size * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  ctx.save();
  ctx.shadowColor = "rgba(32, 24, 18, 0.24)";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1.2;
  ctx.beginPath();
  ctx.arc(14, 14, 11, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.crimson;
  ctx.fill();
  ctx.restore();

  ctx.lineWidth = 1.8;
  ctx.strokeStyle = PALETTE.ivory;
  ctx.stroke();

  ctx.strokeStyle = PALETTE.ivory;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(11.5, 8.2);
  ctx.lineTo(11.5, 12.2);
  ctx.arc(14, 12.2, 2.5, Math.PI, 0, true);
  ctx.lineTo(16.5, 8.2);
  ctx.moveTo(14, 8.2);
  ctx.lineTo(14, 19.4);
  ctx.stroke();

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function drawHubCanvas(fill, outerRing = false) {
  const scale = 3;
  const size = 26;
  const canvas = document.createElement("canvas");
  canvas.width = size * scale;
  canvas.height = size * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  ctx.save();
  ctx.shadowColor = "rgba(32, 24, 18, 0.24)";
  ctx.shadowBlur = 2.8;
  ctx.shadowOffsetY = 1.1;
  ctx.beginPath();
  ctx.arc(13, 13, outerRing ? 10.2 : 6.6, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  ctx.lineWidth = 2;
  ctx.strokeStyle = PALETTE.ivory;
  ctx.stroke();

  if (outerRing) {
    ctx.beginPath();
    ctx.arc(13, 13, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.ivory;
    ctx.fill();
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function registerWebGLIcons(map) {
  const icons = {
    "icon-base": drawStarCanvas(PALETTE.gold),
    "icon-cafe": drawForkCanvas(),
    "icon-event-morning": drawPinCanvas(PALETTE.morning, "dot"),
    "icon-event-afternoon": drawPinCanvas(PALETTE.afternoon, "dot"),
    "icon-siena-landmark": drawPinCanvas(PALETTE.midday, "dot"),
    "icon-optional-apah": drawPinCanvas(PALETTE.optional, "paintbrush"),
    "icon-optional-other": drawPinCanvas(PALETTE.optional, "dot"),
    "icon-travel-dest": drawHubCanvas(PALETTE.crimson, true),
    "icon-travel-hub": drawHubCanvas(PALETTE.routeFlight, false),
  };
  Object.entries(icons).forEach(([id, imgData]) => {
    if (!map.hasImage(id)) {
      map.addImage(id, imgData, { pixelRatio: 3 });
    }
  });
}

export function outlineColorForKind(kind) {
  switch (kind) {
    case "base":
      return PALETTE.gold;
    case "cafe":
      return PALETTE.crimson;
    case "event-afternoon":
      return PALETTE.afternoon;
    case "siena-landmark":
      return PALETTE.midday;
    case "optional-apah":
    case "optional-other":
      return PALETTE.optional;
    default:
      return PALETTE.morning;
  }
}

export function iconMappingForKind(kind) {
  switch (kind) {
    case "base":
      return { icon: "icon-base", anchor: "center", sortKey: 150 };
    case "travel-dest":
      return { icon: "icon-travel-dest", anchor: "center", sortKey: 110 };
    case "travel-hub":
      return { icon: "icon-travel-hub", anchor: "center", sortKey: 90 };
    case "cafe":
      return { icon: "icon-cafe", anchor: "center", sortKey: 85 };
    case "event-morning":
      return { icon: "icon-event-morning", anchor: "bottom", sortKey: 65 };
    case "event-afternoon":
      return { icon: "icon-event-afternoon", anchor: "bottom", sortKey: 60 };
    case "siena-landmark":
      return { icon: "icon-siena-landmark", anchor: "bottom", sortKey: 60 };
    case "optional-apah":
      return { icon: "icon-optional-apah", anchor: "bottom", sortKey: 40 };
    case "optional-other":
      return { icon: "icon-optional-other", anchor: "bottom", sortKey: 35 };
    default:
      return { icon: "icon-event-morning", anchor: "bottom", sortKey: 50 };
  }
}
