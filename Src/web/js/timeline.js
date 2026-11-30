export function createTimelineController({
  store,
  state,
  onSelectDay,
  onSelectSection,
  onSelectTrip,
}) {
  const dockEl = document.getElementById("timeline-dock");
  const subpillEl = document.getElementById("section-subpill");
  const subpillBtns = Array.from(subpillEl.querySelectorAll("[data-sec]"));
  let dayBtnEntries = [];
  let secBtn = null;
  let tripBtn = null;

  function build() {
    const dayButtons = store.itinerary.days
      .map((d) => {
        const cls = ["day-node"];
        if (d.majorTravel) cls.push("major-travel");
        else if (d.mode === "bus") cls.push("bus-excursion");
        return `<button type="button" class="${cls.join(" ")}" data-day="${d.day}" title="Day ${d.day} · ${d.title}">${d.day}</button>`;
      })
      .join("");

    dockEl.innerHTML = `
      <div class="timeline-track" role="tablist" aria-label="Days 1 through 16">
        ${dayButtons}
      </div>
      <div class="timeline-divider" aria-hidden="true"></div>
      <div class="scope-group" role="tablist" aria-label="Scope views">
        <button type="button" class="scope-btn" id="btn-entire-section" role="tab" aria-selected="false">Entire Section</button>
        <button type="button" class="scope-btn active" id="btn-entire-trip" role="tab" aria-selected="true">Entire Trip</button>
      </div>
    `;

    dayBtnEntries = Array.from(dockEl.querySelectorAll("[data-day]")).map((btn) => {
      const d = Number(btn.dataset.day);
      btn.addEventListener("click", () => onSelectDay(d));
      return { day: d, el: btn };
    });

    secBtn = document.getElementById("btn-entire-section");
    tripBtn = document.getElementById("btn-entire-trip");

    secBtn.addEventListener("click", () => {
      onSelectSection(state.activeSection || "florence");
    });

    tripBtn.addEventListener("click", () => {
      onSelectTrip();
    });

    subpillBtns.forEach((btn) => {
      btn.addEventListener("click", () => onSelectSection(btn.dataset.sec));
    });
  }

  function sync() {
    let activeDayEl = null;
    for (let i = 0; i < dayBtnEntries.length; i++) {
      const { day, el } = dayBtnEntries[i];
      const isActive =
        (state.viewMode === "day" && day === state.activeDay) ||
        (state.viewMode === "plate" && day === state.parentDay);
      el.classList.toggle("active", isActive);
      el.setAttribute("aria-selected", String(isActive));
      if (isActive) activeDayEl = el;
    }

    if (state.uiMode === "mobile" && activeDayEl && typeof activeDayEl.scrollIntoView === "function") {
      activeDayEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }

    const isSection = state.viewMode === "section";
    const isTrip = state.viewMode === "trip";

    if (secBtn) {
      secBtn.classList.toggle("active", isSection);
      secBtn.setAttribute("aria-selected", String(isSection));
    }
    if (tripBtn) {
      tripBtn.classList.toggle("active", isTrip);
      tripBtn.setAttribute("aria-selected", String(isTrip));
    }

    subpillEl.classList.toggle("hidden", !isSection);
    for (let i = 0; i < subpillBtns.length; i++) {
      const btn = subpillBtns[i];
      const active = btn.dataset.sec === state.activeSection;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    }
  }

  build();

  return { sync };
}
