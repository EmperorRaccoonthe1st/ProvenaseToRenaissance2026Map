import { resolveContextualDistance } from "./data.js";

const paintbrushSvg = (size = 12, stroke = "currentColor") => `
  <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M18.37 2.63 14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3Z"/>
    <path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7"/>
  </svg>
`;

export function createCardsController({
  store,
  state,
  onToggleDetour,
  onSelectPlate,
  onDismissMobileCard,
}) {
  const hoverCardEl = document.getElementById("hover-card");
  const routeHoverEl = document.getElementById("route-hover-card");
  const mobileCardEl = document.getElementById("mobile-tap-card");
  const dayOverviewEl = document.getElementById("day-overview-sheet");
  const overlayScrimEl = document.getElementById("overlay-scrim");
  const overlayEl = document.getElementById("event-overlay");
  const floatingArtworkEl = document.getElementById("floating-artwork-hover");

  let activeLocKey = null;
  let cachedLocRect = null;
  let activeRouteKey = null;
  let cachedRouteRect = null;
  let activeArtId = null;
  let cachedArtRect = null;

  function positionBox(el, targetX, targetY, cachedRect = null, pad = 14) {
    const rect = cachedRect || el.getBoundingClientRect();
    const left = Math.round(Math.min(window.innerWidth - rect.width - pad, Math.max(pad, targetX)));
    const top = Math.round(Math.min(window.innerHeight - rect.height - pad, Math.max(pad, targetY)));
    el.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  }

  function showFloatingArtworkData(art, targetX, targetY) {
    if (!art) return;
    if (activeArtId !== art.id) {
      activeArtId = art.id;
      floatingArtworkEl.innerHTML = `
        ${art.thumb ? `<img class="artwork-thumb" src="${art.thumb}" alt="${art.title}">` : ""}
        <div class="artwork-meta-col">
          <div class="artwork-title">${art.title}</div>
          <div class="artwork-artist">${art.artist} &middot; ${art.date}</div>
          <p class="artwork-summary">${art.summary}</p>
        </div>
      `;
      floatingArtworkEl.classList.remove("hidden");
      const r = floatingArtworkEl.getBoundingClientRect();
      const img = floatingArtworkEl.querySelector("img");
      cachedArtRect = !img || img.complete ? { width: r.width, height: r.height } : null;
    } else {
      floatingArtworkEl.classList.remove("hidden");
    }
    positionBox(floatingArtworkEl, targetX, targetY, cachedArtRect);
  }

  function showFloatingArtworkById(artId, targetX, targetY) {
    const art = store.artworks[artId];
    if (art) showFloatingArtworkData(art, targetX, targetY);
  }

  function hideFloatingArtwork() {
    activeArtId = null;
    cachedArtRect = null;
    floatingArtworkEl.classList.add("hidden");
  }

  function bindArtworkHoverTriggers(root) {
    root.querySelectorAll("[data-artwork]").forEach((el) => {
      const id = el.dataset.artwork;
      const art = store.artworks[id];
      el.addEventListener("mouseenter", (e) => {
        if (state.uiMode === "mobile") return;
        showFloatingArtworkById(id, e.clientX + 16, e.clientY - 24);
      });
      el.addEventListener("mousemove", (e) => {
        if (state.uiMode === "mobile") return;
        if (!floatingArtworkEl.classList.contains("hidden")) {
          positionBox(floatingArtworkEl, e.clientX + 16, e.clientY - 24, cachedArtRect);
        }
      });
      el.addEventListener("mouseleave", hideFloatingArtwork);
      el.addEventListener("focus", () => {
        if (state.uiMode === "mobile") return;
        const r = el.getBoundingClientRect();
        showFloatingArtworkById(id, r.right + 12, r.top);
      });
      el.addEventListener("blur", hideFloatingArtwork);
      el.addEventListener("click", () => {
        if (state.uiMode !== "mobile" || !art) return;
        hideFloatingArtwork();
        const existing = el.nextElementSibling;
        const wasOpen = Boolean(existing && existing.classList.contains("inline-artwork-detail"));
        root.querySelectorAll(".inline-artwork-detail").forEach((node) => node.remove());
        if (wasOpen) {
          el.setAttribute("aria-expanded", "false");
          return;
        }
        root.querySelectorAll("[data-artwork]").forEach((row) => row.setAttribute("aria-expanded", "false"));
        el.setAttribute("aria-expanded", "true");
        const detail = document.createElement("div");
        detail.className = "inline-artwork-detail";
        detail.innerHTML = `
          ${art.thumb ? `<img class="artwork-thumb" src="${art.thumb}" alt="${art.title}">` : ""}
          <div class="artwork-meta-col">
            <div class="artwork-title">${art.title}</div>
            <div class="artwork-artist">${art.artist} &middot; ${art.date}</div>
            <p class="artwork-summary">${art.summary}</p>
          </div>
        `;
        el.insertAdjacentElement("afterend", detail);
      });
    });
  }

  function showLocationHover(item, clientX, clientY) {
    hideRouteHover();
    const key = `${item.id}|${state.viewMode}|${state.activeDay || ""}|${state.activeSection || ""}|${state.activePlateId || ""}`;
    if (activeLocKey !== key) {
      activeLocKey = key;
      const isExtra = Boolean(item.isOptional || item.kind?.startsWith("optional"));
      const isApahOpt = item.kind === "optional-apah";
      hoverCardEl.classList.toggle("extra-card", isExtra);

      const distText = resolveContextualDistance(item, state, store);
      let extraSection = "";
      if (item.apahIds?.length) {
        const lis = item.apahIds
          .map((id) => store.artworks[id])
          .filter(Boolean)
          .map((a) => `<li><em>${a.title}</em> &middot; ${a.artist}</li>`)
          .join("");
        extraSection = `
          <div class="editorial-rule"></div>
          <span class="small-caps-label">APAH</span>
          <ul class="hover-list">${lis}</ul>
        `;
      } else if (item.subMonuments?.length) {
        const lis = item.subMonuments.map((m) => `<li>${m}</li>`).join("");
        extraSection = `
          <div class="editorial-rule"></div>
          <span class="small-caps-label">Included Monuments</span>
          <ul class="hover-list">${lis}</ul>
        `;
      }

      hoverCardEl.innerHTML = `
        ${item.thumb ? `<div class="hover-plate-frame"><img src="${item.thumb}" alt="${item.name}"></div>` : ""}
        <div class="hover-body">
          <div class="eyebrow-line ${isExtra ? "extra" : ""}">
            ${isApahOpt ? paintbrushSvg(11) : ""}
            <span>${item.dayLabel} &middot; ${item.time}</span>
          </div>
          <h3 class="hover-title">${item.name}</h3>
          ${distText ? `<div class="hover-distance">${distText}</div>` : ""}
          <div class="editorial-rule"></div>
          <p class="editorial-prose">${item.activity}</p>
          ${extraSection}
        </div>
      `;
      hoverCardEl.classList.remove("hidden");
      const r = hoverCardEl.getBoundingClientRect();
      const img = hoverCardEl.querySelector("img");
      cachedLocRect = !img || img.complete ? { width: r.width, height: r.height } : null;
    } else {
      hoverCardEl.classList.remove("hidden");
    }

    const boxRect = cachedLocRect || hoverCardEl.getBoundingClientRect();
    const rawTop = clientY - boxRect.height - 14;
    positionBox(hoverCardEl, clientX + 16, rawTop < 68 ? clientY + 18 : rawTop, boxRect);
  }

  function hideLocationHover() {
    activeLocKey = null;
    cachedLocRect = null;
    hoverCardEl.classList.add("hidden");
  }

  function showRouteHover(props, clientX, clientY) {
    hideLocationHover();
    const key = props.legKey || props.id;
    if (activeRouteKey !== key) {
      activeRouteKey = key;
      const modeLabel =
        props.mode === "plane"
          ? "Flight Corridor"
          : props.mode === "train"
          ? "Regional Rail"
          : props.mode === "bus"
          ? "Charter Bus"
          : `Foot Loop · Leg ${Number(props.legIndex) + 1}`;
      const metricText =
        props.mode === "foot"
          ? `${props.distance_label} · ${props.buffered_min} min walk (+15%)`
          : `${props.distance_label} · ${props.duration_text || `~${props.buffered_min} min`}`;

      routeHoverEl.innerHTML = `
        <div class="route-hover-head">
          <span class="swatch-dot" style="background:${props.swatchColor || "#4E8EE9"}"></span>
          <span>${modeLabel}</span>
        </div>
        <div class="route-hover-endpoints">${props.origin} &rarr; ${props.destination}</div>
        <div class="route-hover-metrics">${metricText}</div>
      `;
      routeHoverEl.classList.remove("hidden");
      const r = routeHoverEl.getBoundingClientRect();
      cachedRouteRect = { width: r.width, height: r.height };
    } else {
      routeHoverEl.classList.remove("hidden");
    }

    const rawTop = clientY - cachedRouteRect.height - 12;
    positionBox(routeHoverEl, clientX + 14, rawTop < 68 ? clientY + 18 : rawTop, cachedRouteRect);
  }

  function hideRouteHover() {
    activeRouteKey = null;
    cachedRouteRect = null;
    routeHoverEl.classList.add("hidden");
  }

  function hideMobileCard() {
    if (!mobileCardEl) return;
    mobileCardEl.classList.add("hidden");
    mobileCardEl.classList.remove("extra-card", "route-card");
    mobileCardEl.innerHTML = "";
  }

  function showMobileLocationCard(item, { canOpenDetails = true } = {}) {
    if (!mobileCardEl || !item) return;
    hideLocationHover();
    hideRouteHover();
    const isExtra = Boolean(item.isOptional || item.kind?.startsWith("optional"));
    const isApahOpt = item.kind === "optional-apah";
    mobileCardEl.classList.remove("route-card");
    mobileCardEl.classList.toggle("extra-card", isExtra);

    const distText = resolveContextualDistance(item, state, store) || item.location || "";
    mobileCardEl.innerHTML = `
      <div class="mobile-tap-row">
        ${item.thumb ? `<img class="mobile-tap-thumb" src="${item.thumb}" alt="${item.name}">` : ""}
        <div class="mobile-tap-body">
          <div class="eyebrow-line ${isExtra ? "extra" : ""}">
            ${isApahOpt ? paintbrushSvg(11) : ""}
            <span>${item.dayLabel} &middot; ${item.time}</span>
          </div>
          <h3 class="mobile-tap-title">${item.name}</h3>
          ${distText ? `<div class="mobile-tap-sub">${distText}</div>` : ""}
        </div>
        <button type="button" class="mobile-tap-close" id="mobile-card-close-btn" aria-label="Dismiss preview">&times;</button>
      </div>
      ${
        canOpenDetails
          ? `<div class="mobile-tap-actions">
               <button type="button" class="mobile-tap-cta" id="mobile-card-cta-btn">View Details &rarr;</button>
             </div>`
          : ""
      }
    `;
    mobileCardEl.classList.remove("hidden");

    document.getElementById("mobile-card-close-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      hideMobileCard();
      onDismissMobileCard?.();
    });
    if (canOpenDetails) {
      document.getElementById("mobile-card-cta-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        openEventOverlay(item);
      });
    }
  }

  function showMobileRouteCard(props) {
    if (!mobileCardEl || !props) return;
    hideLocationHover();
    hideRouteHover();
    mobileCardEl.classList.remove("extra-card");
    mobileCardEl.classList.add("route-card");

    const modeLabel =
      props.mode === "plane"
        ? "Flight Corridor"
        : props.mode === "train"
        ? "Regional Rail"
        : props.mode === "bus"
        ? "Charter Bus"
        : `Foot Loop · Leg ${Number(props.legIndex) + 1}`;
    const metricText =
      props.mode === "foot"
        ? `${props.distance_label} · ${props.buffered_min} min walk (+15%)`
        : `${props.distance_label} · ${props.duration_text || `~${props.buffered_min} min`}`;

    mobileCardEl.innerHTML = `
      <div class="mobile-tap-row">
        <div class="mobile-tap-body">
          <div class="route-hover-head">
            <span class="swatch-dot" style="background:${props.swatchColor || "#4E8EE9"}"></span>
            <span>${modeLabel}</span>
          </div>
          <div class="route-hover-endpoints">${props.origin} &rarr; ${props.destination}</div>
          <div class="route-hover-metrics">${metricText}</div>
        </div>
        <button type="button" class="mobile-tap-close" id="mobile-card-close-btn" aria-label="Dismiss route details">&times;</button>
      </div>
    `;
    mobileCardEl.classList.remove("hidden");

    document.getElementById("mobile-card-close-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      hideMobileCard();
      onDismissMobileCard?.();
    });
  }

  function openEventOverlay(item) {
    if (!item) return;
    hideLocationHover();
    hideRouteHover();
    hideMobileCard();

    const isExtra = Boolean(item.isOptional || item.kind?.startsWith("optional"));
    const isApahOpt = item.kind === "optional-apah";
    overlayEl.classList.toggle("extra-theme", isExtra);

    const distText = resolveContextualDistance(item, state, store) || item.location;

    let extraSections = "";
    if (item.subMonuments?.length) {
      const rows = item.subMonuments
        .map((m) => `<div class="catalogue-row static"><span class="catalogue-work-title">${m}</span></div>`)
        .join("");
      extraSections += `
        <div class="editorial-rule"></div>
        <div class="editorial-section">
          <span class="small-caps-label">Included Monuments</span>
          <div class="catalogue-list">${rows}</div>
        </div>
      `;
    }

    const workIds = [...(item.apahIds || []), ...(item.artworkIds || [])];
    if (workIds.length > 0) {
      const label = item.apahIds?.length ? "APAH &amp; Featured Works" : "Featured Works";
      const rows = workIds
        .map((id) => store.artworks[id])
        .filter(Boolean)
        .map(
          (art) => `
            <div class="catalogue-row" data-artwork="${art.id}" tabindex="0" role="button" aria-label="${art.title} by ${art.artist}">
              <span class="catalogue-work-title">${art.title}</span>
              <span class="catalogue-work-meta">${art.artist} &middot; ${art.date}</span>
            </div>`
        )
        .join("");
      extraSections += `
        <div class="editorial-rule"></div>
        <div class="editorial-section">
          <span class="small-caps-label">${label}</span>
          <div class="catalogue-list">${rows}</div>
        </div>
      `;
    } else if (item.apahSummary) {
      extraSections += `
        <div class="editorial-rule"></div>
        <div class="editorial-section">
          <span class="small-caps-label">APAH</span>
          <p class="editorial-prose">${item.apahSummary}</p>
        </div>
      `;
    }

    if (item.opportunities?.length) {
      const oppRows = item.opportunities
        .map((op, idx) => {
          const isPreviewActive =
            state.detourPreview?.spotId === item.id && state.detourPreview?.day === op.day;
          return `
            <div class="opportunity-ledger-row">
              <div><strong>${op.dayLabel}</strong> &middot; ${op.detail}</div>
              <button type="button" class="detour-btn ${isPreviewActive ? "active" : ""}" data-opp-idx="${idx}">
                ${isPreviewActive ? "Clear Detour" : "Preview Detour"}
              </button>
            </div>
          `;
        })
        .join("");
      extraSections += `
        <div class="editorial-rule"></div>
        <div class="editorial-section">
          <span class="small-caps-label">Best Days to Visit (Ideal Opportunities)</span>
          <div class="opportunity-ledger">${oppRows}</div>
        </div>
      `;
    }

    overlayEl.innerHTML = `
      <div class="overlay-left-col">
        ${item.thumb ? `<div class="overlay-photo"><img src="${item.thumb}" alt="${item.name}"></div>` : ""}
        <div class="ledger-block">
          <div class="ledger-row">
            <span class="small-caps-label">Time</span>
            <span class="ledger-value">${item.time}</span>
          </div>
          <div class="ledger-row">
            <span class="small-caps-label">Distance</span>
            <span class="ledger-value">${distText}</span>
          </div>
          <div class="ledger-row">
            <span class="small-caps-label">Location</span>
            <span class="ledger-value">${item.location}</span>
          </div>
        </div>
      </div>
      <div class="overlay-right-col">
        <div class="overlay-header-row">
          <div class="overlay-heading-wrap">
            <div class="eyebrow-line ${isExtra ? "extra" : ""}">
              ${isApahOpt ? paintbrushSvg(12) : ""}
              <span>${item.dayLabel} &middot; ${item.category}</span>
            </div>
            <h2 class="overlay-title">${item.name}</h2>
          </div>
          <button type="button" class="overlay-close-btn" id="close-overlay-btn" aria-label="Close overlay">&times;</button>
        </div>
        <div class="editorial-section">
          <span class="small-caps-label">Key Activity</span>
          <p class="editorial-prose">${item.activity}</p>
        </div>
        <div class="editorial-rule"></div>
        <div class="editorial-section">
          <span class="small-caps-label">Famous Artworks &amp; Media Type</span>
          <p class="editorial-prose">${item.media}</p>
        </div>
        ${extraSections}
      </div>
    `;

    overlayScrimEl.classList.remove("hidden");
    overlayEl.classList.remove("hidden");

    document.getElementById("close-overlay-btn").addEventListener("click", closeEventOverlay);
    bindArtworkHoverTriggers(overlayEl);

    overlayEl.querySelectorAll("[data-opp-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const op = item.opportunities[Number(btn.dataset.oppIdx)];
        if (op) onToggleDetour(item, op);
      });
    });
  }

  function closeEventOverlay() {
    overlayScrimEl.classList.add("hidden");
    overlayEl.classList.add("hidden");
    hideFloatingArtwork();
  }

  function renderDayOverviewSheet(dayNum) {
    const day = store.daysByNum[dayNum];
    if (!day) return;

    const metricsHtml = day.totalDistanceLabel
      ? `<div class="overview-metrics">
           <span>Total Walk: ${day.totalDistanceLabel}</span>
           <span>Est. Time: ${day.totalBufferedMin} min (+15%)</span>
         </div>`
      : "";

    let platesHtml = "";
    const platesByDay = {
      1: [{ id: "lacoste_arrival_plate", label: "Inspect Lacoste Village" }],
      3: [
        { id: "lacoste_village_plate", label: "Lacoste Village" },
        { id: "roussillon_plate", label: "Roussillon Cliffs" },
        { id: "pont_julien_plate", label: "Pont Julien" },
      ],
      4: [
        { id: "apt_plate", label: "Apt Market Plate" },
        { id: "lacoste_day4_plate", label: "Lacoste Village Plate" },
      ],
      5: [
        { id: "lacoste_village_plate", label: "Lacoste Departure Plate" },
        { id: "day5_florence_plate", label: "Florence Arrival (SMN → Cavour)" },
      ],
      11: [
        { id: "day11_florence_plate", label: "Florence Station Walk" },
        { id: "siena_plate", label: "Siena Landmarks" },
      ],
    };
    const dayPlates = platesByDay[dayNum];
    if (dayPlates) {
      platesHtml = `
        <div class="overview-plates">
          ${dayPlates
            .map((p) => `<button type="button" class="plate-jump-btn" data-jump-plate="${p.id}">${p.label}</button>`)
            .join("")}
        </div>
      `;
    }

    dayOverviewEl.innerHTML = `
      <div class="sheet-header">
        <h3 class="sheet-title">Day ${day.day} &middot; ${day.title}</h3>
        <button type="button" class="text-action-btn" id="close-day-sheet-btn">Close</button>
      </div>
      ${metricsHtml}
      <p class="editorial-prose">${day.summary}</p>
      ${day.specialNote ? `<div class="overview-note">${day.specialNote}</div>` : ""}
      ${platesHtml}
    `;

    dayOverviewEl.classList.remove("hidden");
    document.getElementById("close-day-sheet-btn").addEventListener("click", () => {
      dayOverviewEl.classList.add("hidden");
    });
    dayOverviewEl.querySelectorAll("[data-jump-plate]").forEach((btn) => {
      btn.addEventListener("click", () => {
        dayOverviewEl.classList.add("hidden");
        onSelectPlate(btn.dataset.jumpPlate);
      });
    });
  }

  function hideDayOverviewSheet() {
    dayOverviewEl.classList.add("hidden");
  }

  overlayScrimEl.addEventListener("click", closeEventOverlay);

  return {
    showFloatingArtworkData,
    hideFloatingArtwork,
    showLocationHover,
    hideLocationHover,
    showRouteHover,
    hideRouteHover,
    showMobileLocationCard,
    showMobileRouteCard,
    hideMobileCard,
    openEventOverlay,
    closeEventOverlay,
    renderDayOverviewSheet,
    hideDayOverviewSheet,
  };
}
