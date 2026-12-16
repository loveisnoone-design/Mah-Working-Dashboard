/* Liquid-glass motion: light that follows the pointer, and the sliding pill in the bottom bar. */
(() => {
  "use strict";
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  // A soft highlight that follows the pointer across each glass surface.
  document.addEventListener("pointermove", (e) => {
    if (calm.matches || e.pointerType === "touch") return;
    const el = e.target.closest && e.target.closest(".glass");
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  }, { passive: true });

  // Bottom bar: the glass pill slides to the section you are in.
  const bar = document.getElementById("tabbar");
  if (!bar) return;
  const pill = bar.querySelector(".tab-pill");
  const tabs = [...bar.querySelectorAll(".tab")];
  const place = (tab) => {
    tabs.forEach((t) => { const on = t === tab; t.classList.toggle("on", on); on ? t.setAttribute("aria-current", "true") : t.removeAttribute("aria-current"); });
    pill.style.width = `${tab.offsetWidth}px`;
    pill.style.height = `${tab.offsetHeight}px`;
    pill.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
  };
  let lock = 0;
  tabs.forEach((tab) => tab.addEventListener("click", () => {
    const target = section(tab);
    if (!target) return;
    place(tab);
    lock = Date.now() + 900;
    const top = tab.dataset.go === "brief" ? 0 : target.getBoundingClientRect().top + scrollY - 12;
    scrollTo({ top, behavior: calm.matches ? "auto" : "smooth" });
  }));
  document.getElementById("tabNewJob").addEventListener("click", () => document.getElementById("newJobBtn").click());

  // The month's numbers are a card row on wide screens and a panel on narrow ones.
  const section = (tab) => { const el = document.getElementById(tab.dataset.go); return el && el.offsetParent === null && tab.dataset.go === "moneyPanel" ? document.getElementById("statRow") : el; };
  const spy = () => {
    if (Date.now() < lock) return;
    let current = tabs[0];
    for (const tab of tabs) {
      const el = section(tab);
      if (el && el.getBoundingClientRect().top < innerHeight * 0.4) current = tab;
    }
    if (!current.classList.contains("on") || !pill.style.width) place(current);
  };
  addEventListener("scroll", spy, { passive: true });
  addEventListener("resize", () => place(bar.querySelector(".tab.on") || tabs[0]));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => place(bar.querySelector(".tab.on") || tabs[0]));
  place(tabs[0]);
})();
