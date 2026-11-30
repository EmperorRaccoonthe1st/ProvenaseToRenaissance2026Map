import {
  CATEGORIES,
  MEDIA_FILTERS,
  QUICK_SUGGESTIONS,
  artworkMatchesQuery,
  expandTokens,
  itemMatchesQuery,
  itemPassesFilters,
} from "./data.js";

const paintbrushSvg = (size = 11) => `
  <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M18.37 2.63 14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3Z"/>
    <path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7"/>
  </svg>
`;

export function createSearchFilterController({
  store,
  state,
  cards,
  onBeforeOpen,
  onFiltersChanged,
  onFocusSingleItem,
  onFocusMultiItems,
  onResetFocus,
}) {
  const filterBtn = document.getElementById("filter-btn");
  const filterCountEl = document.getElementById("filter-count");
  const filterPopoverEl = document.getElementById("filter-popover");
  const searchInputEl = document.getElementById("search-input");
  const clearBtn = document.getElementById("search-clear-btn");
  const dropdownEl = document.getElementById("search-dropdown");

  const sfState = {
    highlightedIndex: -1,
    flatResults: [],
    filterOpen: false,
    dropdownOpen: false,
  };

  function updateFilterBadge() {
    const f = state.filters;
    const activeCount =
      (f.showApahOptional ? 0 : 1) +
      (f.showOtherOptional ? 0 : 1) +
      f.categories.size +
      f.mediaTypes.size;
    filterCountEl.textContent = String(activeCount);
    filterCountEl.classList.toggle("hidden", activeCount === 0);
  }

  /** Strictly NO scope switch inside FILTER (controlled solely on Timeline). */
  function renderFilterPopover() {
    const f = state.filters;
    const catHtml = CATEGORIES.map((c) => {
      const checked = f.categories.has(c) ? "checked" : "";
      return `
        <label class="check-row">
          <input type="checkbox" data-cat="${c}" ${checked}>
          <span>${c}</span>
        </label>
      `;
    }).join("");

    const mediaHtml = MEDIA_FILTERS.map((m) => {
      const checked = f.mediaTypes.has(m) ? "checked" : "";
      return `
        <label class="check-row">
          <input type="checkbox" data-media="${m}" ${checked}>
          <span>${m}</span>
        </label>
      `;
    }).join("");

    filterPopoverEl.innerHTML = `
      <div class="sheet-header">
        <span class="sheet-title">Filter Map</span>
        <button type="button" class="text-action-btn" id="filter-reset-btn">Reset</button>
      </div>
      <div class="filter-group">
        <span class="small-caps-label">Optional Activities</span>
        <div class="check-list">
          <label class="check-row">
            <input type="checkbox" id="toggle-apah-opt" ${f.showApahOptional ? "checked" : ""}>
            <span class="swatch-dot" style="background:#E489A5"></span>
            <span>APAH Optional (Paintbrush)</span>
          </label>
          <label class="check-row">
            <input type="checkbox" id="toggle-other-opt" ${f.showOtherOptional ? "checked" : ""}>
            <span class="swatch-dot" style="background:#E489A5"></span>
            <span>Other Optional (Fashion / Photo)</span>
          </label>
        </div>
      </div>
      <div class="filter-group">
        <span class="small-caps-label">Categories</span>
        <div class="check-list">${catHtml}</div>
      </div>
      <div class="filter-group">
        <span class="small-caps-label">Media &amp; Works</span>
        <div class="check-list">${mediaHtml}</div>
      </div>
    `;

    updateFilterBadge();

    document.getElementById("filter-reset-btn").addEventListener("click", () => {
      f.showApahOptional = true;
      f.showOtherOptional = true;
      f.categories.clear();
      f.mediaTypes.clear();
      state.focusedEventId = null;
      renderFilterPopover();
      renderDropdown();
      onFiltersChanged();
    });

    document.getElementById("toggle-apah-opt").addEventListener("change", (e) => {
      f.showApahOptional = e.target.checked;
      renderFilterPopover();
      renderDropdown();
      onFiltersChanged();
    });

    document.getElementById("toggle-other-opt").addEventListener("change", (e) => {
      f.showOtherOptional = e.target.checked;
      renderFilterPopover();
      renderDropdown();
      onFiltersChanged();
    });

    filterPopoverEl.querySelectorAll("[data-cat]").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        if (e.target.checked) f.categories.add(e.target.dataset.cat);
        else f.categories.delete(e.target.dataset.cat);
        state.focusedEventId = null;
        renderFilterPopover();
        renderDropdown();
        onFiltersChanged();
      });
    });

    filterPopoverEl.querySelectorAll("[data-media]").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        if (e.target.checked) f.mediaTypes.add(e.target.dataset.media);
        else f.mediaTypes.delete(e.target.dataset.media);
        state.focusedEventId = null;
        renderFilterPopover();
        renderDropdown();
        onFiltersChanged();
      });
    });
  }

  function updateDropdownHighlight() {
    dropdownEl.querySelectorAll("[data-result-idx]").forEach((row) => {
      const active = Number(row.dataset.resultIdx) === sfState.highlightedIndex;
      row.classList.toggle("highlighted", active);
      row.setAttribute("aria-selected", String(active));
    });
  }

  function renderDropdown() {
    const tokenGroups = expandTokens(state.searchQuery);
    const f = state.filters;
    sfState.flatResults = [];
    sfState.highlightedIndex = -1;

    if (tokenGroups.length === 0 && f.categories.size === 0 && f.mediaTypes.size === 0) {
      const links = QUICK_SUGGESTIONS.map(
        (q) => `<button type="button" class="suggest-link" data-suggest="${q}">${q}</button>`
      ).join("");
      dropdownEl.innerHTML = `
        <div class="group-header">Try Searching</div>
        <div class="suggestions-row">${links}</div>
      `;
      dropdownEl.querySelectorAll("[data-suggest]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.searchQuery = btn.dataset.suggest;
          searchInputEl.value = state.searchQuery;
          clearBtn.classList.remove("hidden");
          renderDropdown();
          onFiltersChanged();
        });
      });
      return;
    }

    const mandatoryMatches = store.locations.filter(
      (ev) =>
        ev.kind !== "travel-hub" &&
        itemPassesFilters(ev, f) &&
        itemMatchesQuery(ev, tokenGroups, store.artworks)
    );
    const optionalMatches = store.optionals.filter(
      (ev) => itemPassesFilters(ev, f) && itemMatchesQuery(ev, tokenGroups, store.artworks)
    );
    const artworkMatches = Object.values(store.artworks).filter((art) =>
      artworkMatchesQuery(art, tokenGroups, store.byId, f)
    );

    if (mandatoryMatches.length === 0 && optionalMatches.length === 0 && artworkMatches.length === 0) {
      dropdownEl.innerHTML = `<div class="empty-state">No itinerary stops, works, or optional sites match &ldquo;${state.searchQuery}&rdquo;.</div>`;
      return;
    }

    let html = "";
    let idx = 0;

    if (mandatoryMatches.length > 0) {
      html += `<div class="group-header">Events &amp; Stops</div>`;
      mandatoryMatches.forEach((ev) => {
        html += `
          <button type="button" class="result-row" data-result-idx="${idx}" role="option" aria-selected="false">
            <span class="result-main">
              <span class="result-rule"></span>
              ${ev.thumb ? `<img class="result-thumb" src="${ev.thumb}" alt="">` : ""}
              <span class="result-text">
                <span class="result-title">${ev.name}</span>
                <span class="result-sub">${ev.category} &middot; ${ev.time}</span>
              </span>
            </span>
            <span class="result-right">${ev.dayLabel}</span>
          </button>
        `;
        sfState.flatResults.push({ type: "event", event: ev });
        idx += 1;
      });
    }

    if (artworkMatches.length > 0) {
      html += `<div class="group-header">Artworks &amp; APAH</div>`;
      artworkMatches.forEach((art) => {
        const dayStr = art.day ? `Day ${art.day}` : "Optional";
        html += `
          <button type="button" class="result-row" data-result-idx="${idx}" role="option" aria-selected="false">
            <span class="result-main">
              <span class="result-rule ${art.day ? "" : "extra"}"></span>
              ${art.thumb ? `<img class="result-thumb" src="${art.thumb}" alt="">` : ""}
              <span class="result-text">
                <span class="result-title italic">${art.title}</span>
                <span class="result-sub">${art.artist} &middot; ${art.date}</span>
              </span>
            </span>
            <span class="result-right ${art.day ? "" : "extra"}">${dayStr}</span>
          </button>
        `;
        sfState.flatResults.push({ type: "artwork", artwork: art });
        idx += 1;
      });
    }

    if (optionalMatches.length > 0) {
      html += `<div class="group-header">Optional Stops</div>`;
      optionalMatches.forEach((ev) => {
        const isApah = ev.kind === "optional-apah";
        html += `
          <button type="button" class="result-row" data-result-idx="${idx}" role="option" aria-selected="false">
            <span class="result-main">
              <span class="result-rule extra"></span>
              ${ev.thumb ? `<img class="result-thumb" src="${ev.thumb}" alt="">` : ""}
              <span class="result-text">
                <span class="result-title">${ev.name}</span>
                <span class="result-sub">${ev.category} &middot; ${ev.distanceFromBaseLabel || ""}</span>
              </span>
            </span>
            <span class="result-right extra">${isApah ? paintbrushSvg(11) : ""} ${isApah ? "APAH" : "Optional"}</span>
          </button>
        `;
        sfState.flatResults.push({ type: "event", event: ev });
        idx += 1;
      });
    }

    dropdownEl.innerHTML = html;

    dropdownEl.querySelectorAll("[data-result-idx]").forEach((row) => {
      const item = sfState.flatResults[Number(row.dataset.resultIdx)];
      row.addEventListener("click", () => {
        closeDropdown();
        cards.hideFloatingArtwork();
        const ev = item.type === "artwork" ? store.byId[item.artwork.eventId] : item.event;
        if (ev) onFocusSingleItem(ev);
      });
      if (item.type === "artwork") {
        const showPreview = () => {
          const r = row.getBoundingClientRect();
          cards.showFloatingArtworkData(item.artwork, r.left - 328, r.top);
        };
        row.addEventListener("mouseenter", showPreview);
        row.addEventListener("focus", showPreview);
        row.addEventListener("mouseleave", cards.hideFloatingArtwork);
        row.addEventListener("blur", cards.hideFloatingArtwork);
      }
    });
  }

  function openDropdown() {
    onBeforeOpen?.();
    sfState.dropdownOpen = true;
    sfState.filterOpen = false;
    filterPopoverEl.classList.add("hidden");
    filterBtn.setAttribute("aria-expanded", "false");
    searchInputEl.setAttribute("aria-expanded", "true");
    renderDropdown();
    dropdownEl.classList.remove("hidden");
  }

  function closeDropdown() {
    sfState.dropdownOpen = false;
    searchInputEl.setAttribute("aria-expanded", "false");
    dropdownEl.classList.add("hidden");
    cards.hideFloatingArtwork();
  }

  function toggleFilterPopover() {
    sfState.filterOpen = !sfState.filterOpen;
    if (sfState.filterOpen) {
      onBeforeOpen?.();
      closeDropdown();
    }
    filterBtn.setAttribute("aria-expanded", String(sfState.filterOpen));
    filterPopoverEl.classList.toggle("hidden", !sfState.filterOpen);
  }

  function closeFilterPopover() {
    if (sfState.filterOpen) {
      sfState.filterOpen = false;
      filterBtn.setAttribute("aria-expanded", "false");
      filterPopoverEl.classList.add("hidden");
    }
  }

  let inputRaf = null;
  searchInputEl.addEventListener("focus", openDropdown);
  searchInputEl.addEventListener("input", () => {
    state.searchQuery = searchInputEl.value;
    state.focusedEventId = null;
    clearBtn.classList.toggle("hidden", state.searchQuery.length === 0);
    if (inputRaf !== null) cancelAnimationFrame(inputRaf);
    inputRaf = requestAnimationFrame(() => {
      inputRaf = null;
      if (!sfState.dropdownOpen) openDropdown();
      else renderDropdown();
      onFiltersChanged();
    });
  });

  searchInputEl.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && sfState.flatResults.length > 0) {
      e.preventDefault();
      sfState.highlightedIndex = (sfState.highlightedIndex + 1) % sfState.flatResults.length;
      updateDropdownHighlight();
    } else if (e.key === "ArrowUp" && sfState.flatResults.length > 0) {
      e.preventDefault();
      sfState.highlightedIndex =
        (sfState.highlightedIndex - 1 + sfState.flatResults.length) % sfState.flatResults.length;
      updateDropdownHighlight();
    } else if (e.key === "Enter") {
      e.preventDefault();
      closeDropdown();
      cards.hideFloatingArtwork();
      if (sfState.highlightedIndex >= 0 && sfState.flatResults[sfState.highlightedIndex]) {
        const pick = sfState.flatResults[sfState.highlightedIndex];
        const ev = pick.type === "artwork" ? store.byId[pick.artwork.eventId] : pick.event;
        if (ev) onFocusSingleItem(ev);
      } else {
        const tokenGroups = expandTokens(state.searchQuery);
        const hasFilter = state.filters.categories.size > 0 || state.filters.mediaTypes.size > 0;
        if (state.searchQuery.trim().length === 0 && !hasFilter) return;
        const matched = store.allStops.filter(
          (ev) =>
            ev.kind !== "travel-hub" &&
            itemPassesFilters(ev, state.filters) &&
            itemMatchesQuery(ev, tokenGroups, store.artworks)
        );
        if (matched.length === 1) onFocusSingleItem(matched[0]);
        else onFocusMultiItems(matched);
      }
    } else if (e.key === "Escape") {
      closeDropdown();
      searchInputEl.blur();
    }
  });

  clearBtn.addEventListener("click", () => {
    state.searchQuery = "";
    state.focusedEventId = null;
    searchInputEl.value = "";
    clearBtn.classList.add("hidden");
    renderDropdown();
    onResetFocus();
    searchInputEl.focus();
  });

  filterBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFilterPopover();
  });

  renderFilterPopover();

  return {
    closeDropdown,
    closeFilterPopover,
    resetAllSearch() {
      state.searchQuery = "";
      state.focusedEventId = null;
      searchInputEl.value = "";
      clearBtn.classList.add("hidden");
      closeDropdown();
    },
  };
}
