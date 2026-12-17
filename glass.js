/* Liquid-glass motion: light that follows the pointer, the sliding pill in the bar,
   and on phones the glass sheets that rise out of the bar. */
(() => {
  "use strict";
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const phone = matchMedia("(max-width: 640px)");
  const $ = (id) => document.getElementById(id);

  // A soft highlight that follows the pointer across each glass surface.
  document.addEventListener("pointermove", (e) => {
    if (calm.matches || e.pointerType === "touch") return;
    const el = e.target.closest && e.target.closest(".glass");
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  }, { passive: true });

  const bar = $("tabbar");
  if (!bar) return;
  const pill = bar.querySelector(".tab-pill");
  const tabs = [...bar.querySelectorAll(".tab")];
  const home = tabs[0];
  const place = (tab) => {
    tabs.forEach((t) => { const on = t === tab; t.classList.toggle("on", on); on ? t.setAttribute("aria-current", "true") : t.removeAttribute("aria-current"); });
    pill.style.width = `${tab.offsetWidth}px`;
    pill.style.height = `${tab.offsetHeight}px`;
    pill.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
  };

  // ---------- Phone: everything beyond the brief and calendar opens as a glass sheet ----------
  const SHEETS = {
    todo: { label: "Things to do", ids: ["todoPanel", "comingPanel"] },
    money: { label: "Money", ids: ["moneyPanel", "taxPanel"] },
    more: { label: "More", ids: ["cloudPanel", "drivePanel", "remindPanel", "gcalPanel", "dataPanel"], settings: true },
  };
  const sheet = $("sheet"), body = $("sheetBody"), backdrop = $("sheetBackdrop"), ledger = $("ledger");
  const order = [...ledger.children];
  let openName = null, closeTimer = 0, opener = null;

  const restore = () => { body.replaceChildren(); order.forEach((el) => ledger.appendChild(el)); };
  const fill = (name) => {
    restore();
    const def = SHEETS[name];
    if (def.settings) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn ghost sheet-extra"; b.textContent = "Rates and reminders";
      b.addEventListener("click", () => $("settingsBtn").click());
      body.appendChild(b);
    }
    def.ids.forEach((id) => { const el = $(id); if (el) body.appendChild(el); });
    sheet.setAttribute("aria-label", def.label);
    body.scrollTop = 0;
  };
  const openSheet = (name, tab) => {
    clearTimeout(closeTimer);
    const r = tab.getBoundingClientRect();
    sheet.style.setProperty("--ox", `${r.left + r.width / 2 - 8}px`);
    if (openName) { // already open: swap the content with a soft pulse
      sheet.classList.remove("swap"); void sheet.offsetWidth; sheet.classList.add("swap");
    }
    fill(name);
    openName = name; opener = tab;
    sheet.style.transform = "";
    sheet.classList.add("open"); backdrop.classList.add("open");
    sheet.setAttribute("aria-hidden", "false");
    place(tab);
  };
  const closeSheet = (instant) => {
    if (!openName) return;
    openName = null;
    sheet.style.transform = "";
    sheet.classList.remove("open", "swap"); backdrop.classList.remove("open");
    sheet.setAttribute("aria-hidden", "true");
    place(home);
    clearTimeout(closeTimer);
    if (instant || calm.matches) restore(); else closeTimer = setTimeout(restore, 420);
    if (opener && !instant) opener.focus({ preventScroll: true });
  };
  $("sheetClose").addEventListener("click", () => closeSheet());
  backdrop.addEventListener("click", () => closeSheet());
  addEventListener("keydown", (e) => { if (e.key === "Escape" && openName && !document.querySelector("dialog[open]")) closeSheet(); });

  // Pull the sheet down by its handle to dismiss it.
  const head = $("sheetHead");
  let startY = null, dy = 0;
  head.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; startY = e.clientY; dy = 0; head.setPointerCapture(e.pointerId); sheet.classList.add("dragging"); });
  head.addEventListener("pointermove", (e) => { if (startY == null) return; dy = Math.max(0, e.clientY - startY); sheet.style.transform = `translateY(${dy}px)`; });
  const drop = () => { if (startY == null) return; startY = null; sheet.classList.remove("dragging"); if (dy > 90) closeSheet(); else sheet.style.transform = ""; };
  head.addEventListener("pointerup", drop); head.addEventListener("pointercancel", drop);

  // A count on the To do tab, so nothing is missed while the list is tucked away.
  const badge = $("todoBadge"), issues = $("issueList");
  const count = () => { const n = issues.querySelectorAll("li:not(.empty)").length; badge.hidden = !n; badge.textContent = n; badge.setAttribute("aria-label", `${n} to do`); };
  new MutationObserver(count).observe(issues, { childList: true }); count();

  // Swipe the calendar sideways to change month, as in iOS calendars.
  const cal = $("calendarSection");
  let sx = null, sy = 0;
  cal.addEventListener("touchstart", (e) => { if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } }, { passive: true });
  cal.addEventListener("touchend", (e) => {
    if (sx == null || !phone.matches) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    cal.classList.remove("slide-left", "slide-right");
    $(dx < 0 ? "nextMonth" : "prevMonth").click();
    void cal.offsetWidth; cal.classList.add(dx < 0 ? "slide-left" : "slide-right");
  }, { passive: true });

  // ---------- Tabs ----------
  // The month's numbers are a card row on wide screens and a panel on narrow ones.
  const section = (tab) => { const el = $(tab.dataset.go); return el && el.offsetParent === null && tab.dataset.go === "moneyPanel" ? $("statRow") : el; };
  let lock = 0;
  tabs.forEach((tab) => tab.addEventListener("click", () => {
    if (phone.matches) {
      const name = tab.dataset.sheet;
      if (!name || name === openName) closeSheet(); else openSheet(name, tab);
      return;
    }
    const target = section(tab);
    if (!target) return;
    place(tab);
    lock = Date.now() + 900;
    const top = tab.dataset.go === "brief" ? 0 : target.getBoundingClientRect().top + scrollY - 12;
    scrollTo({ top, behavior: calm.matches ? "auto" : "smooth" });
  }));
  $("tabNewJob").addEventListener("click", () => $("newJobBtn").click());

  const spy = () => {
    if (phone.matches || Date.now() < lock) return;
    let current = home;
    for (const tab of scrollY < 60 ? [] : tabs) {
      const el = section(tab);
      if (el && el.offsetParent !== null && el.getBoundingClientRect().top < innerHeight * 0.4) current = tab;
    }
    if (!current.classList.contains("on") || !pill.style.width) place(current);
  };
  addEventListener("scroll", spy, { passive: true });
  const settle = () => place(bar.querySelector(".tab.on") || home);
  addEventListener("resize", settle);
  phone.addEventListener("change", () => { closeSheet(true); restore(); scrollTo(0, 0); place(home); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(settle);
  place(home);
})();
