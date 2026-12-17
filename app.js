(() => {
  "use strict";

  const STORE_KEY = "show-calendar-v2";
  const OLD_KEY = "freelance-calendar-v1";
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const STATUS = { hold1: "1st hold", hold2: "2nd hold", confirmed: "Confirmed", invoiced: "Invoiced", paid: "Paid" };
  const DAY_TYPES = { show: "Show", setup: "Load-in / rehearsal", travel: "Travel", dark: "Dark" };
  const DAY_SHORT = { show: "", setup: "Load-in", travel: "Travel", dark: "Dark" };
  const PACKAGES = { small: "Small system", big: "Big system", oversea: "Overseas", custom: "Custom rate" };
  const ROLES = { video: "Video operator", playback: "Playback operator", powerpoint: "PowerPoint operator", td: "Technical director" };
  const CONTACT_ROLES = ["Production manager", "Technical director", "LED / projection vendor"];

  const DEFAULT_RATES = {
    packages: { small: 5000, big: 8000, oversea: 10000 },
    transport: 2000,       // overseas jobs, once per job
    playback: 3500,        // Mac Studio playback system, per day
    pct: 3,                // added on top of the day rate
    pctOnExt: true,
    pctOnPlayback: true,
    pctOnTransport: true,
    pctWhole: 1,           // marks that the % now applies to the whole total
    baseHours: 12,
    maxHours: 14,
    extFee: 2000,          // a day longer than baseHours
    dayPct: { show: 100, setup: 100, travel: 50, dark: 50 },
    turnaround: 10,
  };
  const DEFAULT_REMIND = { callLead: 2, eve: true, eveTime: "18:00", holds: true, invoices: true };
  const DEFAULT_KIT = ["Mac Studio M5 Ultra", "Software dongles", "Thunderbolt cables", "Decimators", "EDID minders", "5GHz router"];

  // ---------- Helpers ----------
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISO = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const todayISO = () => iso(new Date());
  const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return iso(d); };
  const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
  const fmtDay = (s) => parseISO(s).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const fmtLong = (s) => parseISO(s).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const money = (n) => (n < 0 ? `−${money(-n)}` : "฿" + (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 }));
  const num = (v, fallback = 0) => (v === "" || v == null || isNaN(+v) ? fallback : +v);
  const byDate = (a, b) => a.date.localeCompare(b.date) || (a.call || "").localeCompare(b.call || "");
  const isHold = (j) => j.status === "hold1" || j.status === "hold2";

  // ---------- State ----------
  const defaultState = () => ({
    jobs: [], days: {}, rates: structuredClone(DEFAULT_RATES), remind: { ...DEFAULT_REMIND },
    kitTemplate: [...DEFAULT_KIT], fired: {},
  });

  function normalise(s) {
    const d = defaultState();
    const out = { ...d, ...s };
    out.rates = { ...d.rates, ...(s.rates || {}) };
    // The % moved from day rate only to the whole total: switch saved settings over once
    if (s.rates && !s.rates.pctWhole) Object.assign(out.rates, { pctOnExt: true, pctOnPlayback: true, pctOnTransport: true, pctWhole: 1 });
    out.rates.packages = { ...d.rates.packages, ...(s.rates?.packages || {}) };
    out.rates.dayPct = { ...d.rates.dayPct, ...(s.rates?.dayPct || {}) };
    out.remind = { ...d.remind, ...(s.remind || {}) };
    out.jobs = (out.jobs || []).map((j) => ({ ...blankJobFields(), ...j }));
    return out;
  }

  function blankJobFields() {
    return {
      title: "", client: "", venue: "", city: "", status: "hold1", holdUntil: "", invoiceDue: "",
      package: "small", customRate: "", transport: "", discount: "", discountType: "amount", days: [], notes: "", travel: "", tech: "",
      contacts: CONTACT_ROLES.map((role) => ({ role, name: "", phone: "" })), kit: [], roles: [],
    };
  }

  // Bring over gigs from the first version of this app
  function migrateOld(raw) {
    const old = JSON.parse(raw);
    const s = defaultState();
    s.days = old.days || {};
    const clients = Object.fromEntries((old.clients || []).map((c) => [c.id, c.name]));
    for (const g of old.gigs || []) {
      s.jobs.push({
        ...blankJobFields(), id: g.id || uid(), title: g.title || "Untitled", client: clients[g.clientId] || "",
        status: g.invoice === "paid" ? "paid" : g.invoice === "sent" ? "invoiced" : "confirmed",
        invoiceDue: g.invoiceDue || "", notes: g.notes || "", package: "custom",
        customRate: g.rateType === "flat" ? g.rate || "" : "",
        days: [{ id: uid(), date: g.date, type: "show", call: g.start || "", wrap: g.end || "", playback: false, gid: "" }],
      });
    }
    return s;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalise(JSON.parse(raw));
      const old = localStorage.getItem(OLD_KEY);
      if (old) return normalise(migrateOld(old));
    } catch { /* start fresh */ }
    return defaultState();
  }
  let state = load();
  const save = () => { localStorage.setItem(STORE_KEY, JSON.stringify(state)); window.FCCloud?.changed(); };
  const syncSoon = () => window.FCSync?.schedule();
  const markDirty = (j) => { j.gDirty = (j.gDirty || 0) + 1; };

  let view = new Date();
  view.setDate(1);

  // ---------- Fees ----------
  // Hours worked on a day, or null if call/wrap aren't both set
  function dayHours(d) {
    if (!d.call || !d.wrap) return null;
    const [ch, cm] = d.call.split(":").map(Number);
    const [wh, wm] = d.wrap.split(":").map(Number);
    let mins = wh * 60 + wm - (ch * 60 + cm);
    if (mins <= 0) mins += 1440;
    return mins / 60;
  }
  const dayRate = (job) => (job.package === "custom" ? num(job.customRate) : num(state.rates.packages[job.package]));
  const jobTransport = (job) => (job.transport !== "" && job.transport != null
    ? num(job.transport) : job.package === "oversea" ? num(state.rates.transport) : 0);

  function jobCalc(job) {
    const r = state.rates;
    const rate = dayRate(job);
    const pctOf = (base, ext, pb) => (num(r.pct) / 100) * (base + (r.pctOnExt ? ext : 0) + (r.pctOnPlayback ? pb : 0));
    const groups = {};
    const perDay = {};
    let labor = 0, ext = 0, pb = 0, extDays = 0, pbDays = 0;
    for (const d of job.days) {
      const pct = num(r.dayPct[d.type], 100);
      const base = rate * pct / 100;
      const h = dayHours(d);
      const e = h != null && h > num(r.baseHours) ? num(r.extFee) : 0;
      const p = d.playback ? num(r.playback) : 0;
      labor += base; ext += e; pb += p;
      if (e) extDays++;
      if (p) pbDays++;
      (groups[d.type] ||= { n: 0, each: base, pct }).n++;
      perDay[d.date] = (perDay[d.date] || 0) + base + e + p + pctOf(base, e, p);
    }
    const transport = jobTransport(job);
    const pctTransport = r.pctOnTransport ? (num(r.pct) / 100) * transport : 0;
    const first = [...job.days].sort(byDate)[0];
    if (first && transport) perDay[first.date] += transport + pctTransport;
    // A discount comes off the subtotal, and the % is then worked out on what is left
    const subtotal = labor + ext + pb + transport;
    const byPct = job.discountType === "pct";
    const discount = Math.min(subtotal, Math.max(0, byPct ? subtotal * Math.min(100, num(job.discount)) / 100 : num(job.discount)));
    const keep = subtotal ? (subtotal - discount) / subtotal : 1;
    const pctAmount = (pctOf(labor, ext, pb) + pctTransport) * keep;
    if (discount) for (const k of Object.keys(perDay)) perDay[k] *= keep;

    const lines = [];
    let pctLine = null;
    for (const type of Object.keys(DAY_TYPES)) {
      const g = groups[type];
      if (!g) continue;
      const kind = `${DAY_TYPES[type].toLowerCase()} day${g.n > 1 ? "s" : ""}`;
      lines.push({ label: `${g.n} ${kind} at ${money(g.each)}${g.pct !== 100 ? ` (${g.pct}%)` : ""}`, amount: g.n * g.each });
    }
    if (pctAmount) {
      const all = (r.pctOnExt || !ext) && (r.pctOnPlayback || !pb) && (r.pctOnTransport || !transport);
      const on = all ? "the total" : ["day rate", r.pctOnExt && ext ? "long days" : "", r.pctOnPlayback && pb ? "playback" : "", r.pctOnTransport && transport ? "transport" : ""].filter(Boolean).join(", ");
      pctLine = { label: `Plus ${num(r.pct)}% on ${on}`, amount: pctAmount };
    }
    if (ext) lines.push({ label: `${extDays} long day${extDays > 1 ? "s" : ""} (over ${num(r.baseHours)} hr) at ${money(r.extFee)}`, amount: ext });
    if (pb) lines.push({ label: `Playback system, ${pbDays} day${pbDays > 1 ? "s" : ""} at ${money(r.playback)}`, amount: pb });
    if (transport) lines.push({ label: "Transport", amount: transport });
    if (discount) lines.push({ label: `Discount${byPct ? ` ${num(job.discount)}%` : ""}`, amount: -discount });
    if (pctLine) lines.push(pctLine);
    return { lines, total: subtotal - discount + pctAmount, perDay, parts: { rate, groups, labor, ext, pb, extDays, pbDays, pctAmount, transport, discount, discountPct: byPct ? Math.min(100, num(job.discount)) : 0 } };
  }

  // ---------- Warnings ----------
  const startOf = (d) => (d.call ? new Date(`${d.date}T${d.call}:00`).getTime() : null);
  function endOf(d) {
    const s = startOf(d);
    if (s == null) return null;
    const h = dayHours(d);
    return h == null ? null : s + h * 3600000;
  }

  function computeIssues() {
    const out = [];
    const today = todayISO();
    const r = state.rates;
    const slots = [];
    for (const j of state.jobs) for (const d of j.days) slots.push({ j, d });
    slots.sort((a, b) => byDate(a.d, b.d));

    // Two jobs on one date, and the playback kit double-booked
    const byDay = {};
    for (const s of slots) if (s.d.date >= today) (byDay[s.d.date] ||= []).push(s);
    const seen = new Set();
    for (const [date, list] of Object.entries(byDay)) {
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const A = list[a], B = list[b];
        if (A.j === B.j) continue;
        const key = [A.j.id, B.j.id].sort().join("|");
        const kit = A.d.playback && B.d.playback;
        if (seen.has(key + kit)) continue;
        seen.add(key + kit);
        out.push({
          level: "bad", jobIds: [A.j.id, B.j.id], when: date,
          text: kit ? `Personal playback kit is on two jobs on ${fmtDay(date)}` : `Two jobs on ${fmtDay(date)}`,
          sub: `${A.j.title} (${STATUS[A.j.status]}) and ${B.j.title} (${STATUS[B.j.status]})`,
        });
      }
    }

    // Short rest between one wrap and the next call
    const timed = slots.filter((s) => s.d.date >= today && startOf(s.d) != null).sort((a, b) => startOf(a.d) - startOf(b.d));
    for (let i = 1; i < timed.length; i++) {
      const prev = timed[i - 1], next = timed[i];
      const end = endOf(prev.d);
      if (end == null) continue;
      const gap = (startOf(next.d) - end) / 3600000;
      if (gap >= 0 && gap < num(r.turnaround)) {
        out.push({
          level: "warn", jobIds: [next.j.id, prev.j.id], when: next.d.date,
          text: `Only ${+gap.toFixed(1)} hr rest before ${fmtDay(next.d.date)}`,
          sub: `${prev.j.title} wraps ${prev.d.wrap}, ${next.j.title} calls ${next.d.call}`,
        });
      }
    }

    for (const j of state.jobs) {
      const days = [...j.days].sort(byDate);
      for (const d of days) {
        const h = dayHours(d);
        if (h != null && h > num(r.maxHours) && d.date >= addDays(today, -7)) {
          out.push({ level: "warn", jobIds: [j.id], when: d.date, text: `${+h.toFixed(1)} hr day on ${fmtDay(d.date)}`, sub: `${j.title}. Your longest day is ${num(r.maxHours)} hr.` });
        }
      }
      if (isHold(j) && j.holdUntil) {
        const n = daysBetween(today, j.holdUntil);
        if (n <= 3) out.push({ level: n < 0 ? "bad" : "warn", jobIds: [j.id], when: j.holdUntil, text: n < 0 ? `Hold ended ${-n} day${n < -1 ? "s" : ""} ago` : n === 0 ? "Hold ends today" : `Hold ends in ${n} day${n > 1 ? "s" : ""}`, sub: `${j.title}. Confirm it or release the dates.` });
      }
      if (j.status === "invoiced" && j.invoiceDue && j.invoiceDue < today) {
        out.push({ level: "bad", jobIds: [j.id], when: j.invoiceDue, text: `Invoice overdue since ${fmtDay(j.invoiceDue)}`, sub: `${j.title}, ${money(jobCalc(j).total)}` });
      }
      if (j.status === "confirmed" && days.length && days.at(-1).date < today) {
        out.push({ level: "warn", jobIds: [j.id], when: days.at(-1).date, text: "Finished, not invoiced", sub: `${j.title}, ${money(jobCalc(j).total)}` });
      }
    }
    return out.sort((a, b) => (a.level === b.level ? a.when.localeCompare(b.when) : a.level === "bad" ? -1 : 1));
  }

  // ---------- Render: calendar ----------
  function googleEventsByDate() {
    const out = {};
    const gc = state.gcal;
    if (!gc?.connected || !gc.events) return out;
    for (const e of Object.values(gc.events)) {
      const d = parseISO(e.date);
      const last = e.endDate || e.date;
      for (let i = 0; i < 62 && iso(d) <= last; i++, d.setDate(d.getDate() + 1)) (out[iso(d)] ||= []).push(e);
    }
    return out;
  }

  function slotsByDate() {
    const out = {};
    for (const job of state.jobs) for (const day of job.days) (out[day.date] ||= []).push({ job, day });
    return out;
  }

  function renderCalendar() {
    const y = view.getFullYear(), m = view.getMonth();
    $("#monthTitle").innerHTML = `<button type="button" class="month-pick" id="monthPick" aria-haspopup="dialog" aria-label="Choose a month. Showing ${esc(view.toLocaleDateString("en-GB", { month: "long", year: "numeric" }))}">${esc(view.toLocaleDateString("en-GB", { month: "long" }))}<small${y !== new Date().getFullYear() ? ' class="other-year"' : ""}>${y}</small><svg viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
    const first = new Date(y, m, 1);
    const offset = (first.getDay() + 6) % 7; // Monday first
    const start = new Date(y, m, 1 - offset);
    const cells = Math.ceil((offset + new Date(y, m + 1, 0).getDate()) / 7) * 7;
    const today = todayISO();
    const slots = slotsByDate();
    const gByDate = googleEventsByDate();
    $("#legendGoogle").hidden = !state.gcal?.connected;

    const grid = $("#grid");
    grid.innerHTML = "";
    for (let i = 0; i < cells; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = iso(d);
      const here = (slots[key] || []).sort((a, b) => byDate(a.day, b.day));
      const gevs = gByDate[key] || [];
      const avail = state.days[key];

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "day";
      if (d.getMonth() !== m) btn.classList.add("outside");
      if (key === today) btn.classList.add("today");
      if (d.getDay() === 0 || d.getDay() === 6) btn.classList.add("weekend");
      if (avail) btn.classList.add(avail);
      if (here.length > 1 && new Set(here.map((s) => s.job.id)).size > 1) btn.classList.add("clash");

      const label = [fmtLong(key)];
      for (const s of here) label.push(`${s.job.title}, ${STATUS[s.job.status]}`);
      if (gevs.length) label.push(`${gevs.length} Google event${gevs.length > 1 ? "s" : ""}`);
      if (avail === "busy") label.push("busy");
      if (avail === "off") label.push("day off");
      btn.setAttribute("aria-label", label.join(", "));

      const items = [
        ...here.map(({ job, day }) => `<span class="chip s-${job.status}" title="${esc(job.title)}, ${esc(STATUS[job.status])}">${day.call ? `<span class="t">${esc(day.call)}</span>` : ""}${DAY_SHORT[day.type] ? `<span class="tag">${DAY_SHORT[day.type]}</span>` : ""}${esc(job.title)}</span>`),
        ...gevs.map((e) => `<span class="chip g" title="${esc(e.title)} (Google Calendar)">${e.start ? `<span class="t">${esc(e.start)}</span>` : ""}${esc(e.title)}</span>`),
      ];
      btn.innerHTML = `
        <span class="day-head"><span class="num">${d.getDate()}</span>${btn.classList.contains("clash") ? `<span class="clash-flag" title="Two jobs on this day">!</span>` : ""}</span>
        ${items.slice(0, 3).join("")}
        ${items.length > 3 ? `<span class="more">+${items.length - 3} more</span>` : ""}`;
      btn.addEventListener("click", () => openDay(key));
      grid.appendChild(btn);
    }
  }

  // ---------- Render: side panels ----------
  // Totals for one month, split by where the money stands.
  function monthSums(year, month) {
    const prefix = `${year}-${pad(month + 1)}`;
    const sum = { hold: 0, confirmed: 0, invoiced: 0, paid: 0 };
    let workDays = 0;
    for (const j of state.jobs) {
      const { perDay } = jobCalc(j);
      const bucket = isHold(j) ? "hold" : j.status;
      for (const [date, amount] of Object.entries(perDay)) if (date.startsWith(prefix)) sum[bucket] += amount;
      if (!isHold(j)) workDays += j.days.filter((d) => d.date.startsWith(prefix)).length;
    }
    return { sum, workDays, booked: sum.confirmed + sum.invoiced + sum.paid };
  }

  function renderMoney() {
    const { sum, workDays, booked } = monthSums(view.getFullYear(), view.getMonth());
    $("#monthMoney").innerHTML = `<span><b>${money(booked)}</b> booked</span><span><b>${money(sum.invoiced)}</b> unpaid</span>` + (sum.hold ? `<span><b>${money(sum.hold)}</b> on hold</span>` : "");
    // Six months ending with the one on screen, so a quiet or busy month stands out.
    const months = [];
    for (let i = 5; i >= 0; i--) { const d = new Date(view.getFullYear(), view.getMonth() - i, 1); months.push({ d, total: monthSums(d.getFullYear(), d.getMonth()).booked }); }
    const peak = Math.max(1, ...months.map((m) => m.total));
    const trend = $("#moneyTrend");
    trend.innerHTML = months.map((m, i) => {
      const label = m.d.toLocaleDateString("en-GB", { month: "short" });
      return `<button type="button" class="bar${i === 5 ? " on" : ""}" data-shift="${i - 5}" aria-label="${label} ${m.d.getFullYear()}, ${money(m.total)} booked">
        <span class="bar-value">${m.total ? (m.total >= 1000 ? Math.round(m.total / 1000) + "k" : m.total) : ""}</span>
        <span class="bar-fill" style="height:${Math.max(4, Math.round((m.total / peak) * 100))}%"></span>
        <span class="bar-label">${label}</span></button>`;
    }).join("");
    trend.querySelectorAll("[data-shift]").forEach((b) => b.addEventListener("click", () => { const n = +b.dataset.shift; if (n) { view = new Date(view.getFullYear(), view.getMonth() + n, 1); render(); } }));
    const monthName = view.toLocaleDateString("en-GB", { month: "long" });
    const stat = (cls, label, value, sub) => `<article class="stat glass ${cls}"><h3>${label}</h3><p class="stat-value">${value}</p><p class="stat-sub">${sub}</p></article>`;
    $("#statRow").innerHTML =
      stat("hero", `Booked in ${esc(monthName)}`, money(sum.confirmed + sum.invoiced + sum.paid), `${workDays} working day${workDays === 1 ? "" : "s"}, ${money(sum.paid)} paid so far`) +
      stat("", "Unpaid invoices", money(sum.invoiced), "Sent, waiting for payment") +
      stat("", "To invoice", money(sum.confirmed), "Confirmed, not invoiced yet") +
      stat("", "On hold", money(sum.hold), "Not counted until confirmed");
    $("#moneyTitle").textContent = `Booked in ${monthName}`;
    $("#moneyTotal").textContent = money(sum.confirmed + sum.invoiced + sum.paid);
    $("#moneyRows").innerHTML = `
      <dt><span class="dot" style="background:#5FC497"></span>Paid</dt><dd>${money(sum.paid)}</dd>
      <dt><span class="dot" style="background:#7FA2EE"></span>Invoiced, unpaid</dt><dd>${money(sum.invoiced)}</dd>
      <dt><span class="dot" style="background:#D9B8A6"></span>Confirmed, not invoiced</dt><dd>${money(sum.confirmed)}</dd>
      <dt><span class="dot" style="background:#F2C94C"></span>On hold, not counted</dt><dd>${money(sum.hold)}</dd>
      <dt>Working days</dt><dd>${workDays}</dd>`;
  }

  function listItem(title, sub, side, sideClass, onClick) {
    const li = document.createElement("li");
    li.innerHTML = `<button type="button" class="item">
      <span class="item-title">${title}</span>
      <span class="item-sub">${sub}</span>
      <span class="item-side ${sideClass || ""}">${side || ""}</span>
    </button>`;
    li.querySelector("button").addEventListener("click", onClick);
    return li;
  }
  const statusDot = (j) => `<span class="swatch s-${j.status}"></span>`;

  function renderIssues() {
    const list = $("#issueList");
    list.innerHTML = "";
    const issues = computeIssues();
    if (!issues.length) {
      list.innerHTML = `<li class="empty">Nothing right now. No clashes, expiring holds or late invoices.</li>`;
      return;
    }
    for (const it of issues.slice(0, 8)) {
      list.appendChild(listItem(`<span class="${it.level === "bad" ? "late" : "soon"}">${esc(it.text)}</span>`, esc(it.sub), "", "", () => openJob(it.jobIds[0])));
    }
  }

  function renderUpcoming() {
    const list = $("#upcomingList");
    list.innerHTML = "";
    const today = todayISO();
    const next = [];
    for (const j of state.jobs) for (const d of j.days) if (d.date >= today) next.push({ j, d });
    next.sort((a, b) => byDate(a.d, b.d));
    if (!next.length) {
      list.innerHTML = `<li class="empty">No jobs ahead. Add one with New job.</li>`;
      return;
    }
    for (const { j, d } of next.slice(0, 6)) {
      const n = daysBetween(today, d.date);
      const when = n === 0 ? "Today" : n === 1 ? "Tomorrow" : fmtDay(d.date);
      const where = [j.venue, j.city].filter(Boolean).join(", ");
      const bits = [DAY_TYPES[d.type], d.call ? `call ${d.call}` : "", where].filter(Boolean).join(", ");
      const dt = parseISO(d.date);
      const li = listItem(`${statusDot(j)}${esc(j.title)}`, esc(bits), esc(n === 0 ? "Today" : n === 1 ? "Tomorrow" : ""), n <= 1 ? "soon" : "", () => openJob(j.id));
      li.querySelector(".item").classList.add("dated");
      li.querySelector(".item").insertAdjacentHTML("afterbegin", `<span class="date-tile${n <= 1 ? " soon" : ""}" aria-label="${esc(when)}"><i>${dt.toLocaleDateString("en-GB", { month: "short" })}</i><b>${dt.getDate()}</b><i>${dt.toLocaleDateString("en-GB", { weekday: "short" })}</i></span>`);
      list.appendChild(li);
    }
  }

  // ---------- Brief: a short written summary of the next job day ----------
  const BRIEF_ICONS = {
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert: '<path d="M12 4l9 16H3zM12 10v4M12 17v.5"/>',
    box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    pin: '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  };
  const briefIcon = (n) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${BRIEF_ICONS[n]}</svg>`;
  const hrs = (h) => { const m = Math.round(h * 60); return m % 60 ? `${Math.floor(m / 60)} hr ${m % 60}` : `${m / 60} hr`; };

  function renderBrief() {
    const today = todayISO();
    const now = new Date();
    $("#briefDate").textContent = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    const next = [];
    for (const j of state.jobs) for (const d of j.days) if (d.date >= today) next.push({ j, d });
    next.sort((a, b) => byDate(a.d, b.d) || (isHold(a.j) - isHold(b.j)));
    const card = $("#briefCard");
    const todays = next.filter((x) => x.d.date === today);
    if (!next.length) {
      $("#briefHeadline").textContent = "Nothing booked ahead";
      card.innerHTML = `<p class="brief-empty">Your calendar is clear. Add a job or a hold and your brief for it shows here.</p>
        <div class="brief-actions"><button type="button" class="btn primary" data-brief="new">New job</button></div>`;
      card.querySelector("[data-brief]").addEventListener("click", () => openJob(null, today));
      nextCall = null; renderCountdown();
      return;
    }
    const { j, d } = next[0];
    const n = daysBetween(today, d.date);
    const kind = { show: "show", setup: "load-in", travel: "travel", dark: "dark" }[d.type] || "job";
    const article = /^[aeiou]/.test(kind) ? "an" : "a";
    $("#briefHeadline").textContent = n === 0 ? `Today is ${article} ${kind} day`
      : n === 1 ? `Free today. Tomorrow is ${article} ${kind} day`
      : `Free today. Next job in ${n} days`;
    const when = n === 0 ? "today" : n === 1 ? "tomorrow" : fmtDay(d.date);
    const where = [j.venue, j.city].filter(Boolean).join(", ");
    const lines = [];
    lines.push(["clock", d.call
      ? `<b>Call ${esc(d.call)}</b>${where ? ` at ${esc(where)}` : ""}${d.wrap ? `. Planned wrap ${esc(d.wrap)}.` : "."}`
      : `<b>No call time yet.</b> Add it to get a reminder before the call.`]);
    if (!d.call && where) lines.push(["pin", `<b>Venue:</b> ${esc(where)}.`]);
    const h = dayHours(d);
    const R = state.rates;
    if (h != null && h > num(R.maxHours)) lines.push(["alert", `<b>Over your ${num(R.maxHours)} hr maximum:</b> ${hrs(h)} planned.`]);
    else if (h != null && h > num(R.baseHours)) lines.push(["alert", `<b>Long day:</b> ${hrs(h)} planned, so the ${money(num(R.extFee))} long-day fee applies.`]);
    const kit = j.kit || [];
    const unpacked = kit.filter((k) => !k.out);
    if (kit.length) lines.push(["box", unpacked.length
      ? `<b>Kit:</b> ${unpacked.length} of ${kit.length} not packed yet${unpacked.length <= 3 ? ` (${unpacked.map((k) => esc(k.name)).join(", ")})` : ""}.`
      : `<b>Kit:</b> all ${kit.length} items packed.`]);
    else if (d.playback) lines.push(["box", `<b>Personal playback system kit</b> is booked on this day.`]);
    const contact = (j.contacts || []).find((c) => c.name || c.phone);
    if (contact) lines.push(["phone", `<b>${esc(contact.role)}:</b> ${esc(contact.name || contact.phone)}${contact.name && contact.phone ? `, ${esc(contact.phone)}` : ""}.`]);
    if (todays.length > 1 || next.filter((x) => x.d.date === d.date).length > 1) lines.push(["alert", `<b>More than one job</b> is on this day. Check the list below.`]);
    const call = contact && contact.phone ? `<a class="btn dark" href="tel:${esc(contact.phone.replace(/[^+\d]/g, ""))}">Call ${esc(contact.name || contact.role)}</a>` : "";
    if (look() === "a") {
      card.innerHTML = `
        <div class="brief-head"><span class="brief-title">${esc(j.title)}, ${esc(when)}</span><span class="brief-status s-${j.status}">${esc(STATUS[j.status] || j.status)}</span></div>
        <ul class="brief-lines">${lines.map(([i, t]) => `<li>${briefIcon(i)}<span>${t}</span></li>`).join("")}</ul>
        <div class="brief-actions"><button type="button" class="btn primary" data-brief="open">Open job card</button>${call}</div>`;
    } else {
    // The job as a pass: what it is on top, the numbers you check on the day below the tear line.
    const jobDays = [...j.days].sort(byDate);
    const span = jobDays.length > 1 ? `${jobDays.length} days, ${fmtDay(jobDays[0].date)} to ${fmtDay(jobDays.at(-1).date)}` : fmtLong(d.date);
    const notes = lines.filter(([i]) => i === "alert").map(([, t]) => `<li>${briefIcon("alert")}<span>${t}</span></li>`).join("");
    const third = kit.length ? ["Kit packed", `${kit.length - unpacked.length} of ${kit.length}`] : h != null ? ["Hours", hrs(h)] : ["Day", DAY_TYPES[d.type].split(" ")[0]];
    card.innerHTML = `
      <div class="pass-top">
        <div class="brief-head"><span class="brief-status s-${j.status}">${esc(STATUS[j.status] || j.status)}</span><span class="pass-when">${esc(n === 0 ? "Today" : n === 1 ? "Tomorrow" : fmtDay(d.date))}, ${esc(DAY_TYPES[d.type].toLowerCase())}</span></div>
        <h3 class="pass-title">${esc(j.title)}</h3>
        <p class="pass-sub">${esc([j.client, where].filter(Boolean).join(", ") || span)}</p>
        ${notes ? `<ul class="brief-lines">${notes}</ul>` : ""}
      </div>
      <div class="pass-bottom">
        <div class="pass-cols">
          <div><small>Call</small><b>${esc(d.call || "Not set")}</b></div>
          <div><small>Wrap</small><b>${esc(d.wrap || "Not set")}</b></div>
          <div><small>${third[0]}</small><b>${esc(third[1])}</b></div>
        </div>
        <div class="pass-foot"><b class="pass-fee">${money(jobCalc(j).total)}</b><div class="brief-actions">${call}<button type="button" class="btn primary" data-brief="open">Open job card</button></div></div>
      </div>`;
    }
    nextCall = { call: d.call ? new Date(`${d.date}T${d.call}:00`) : null, end: endOf(d), date: d.date, where: j.venue || j.city || "" };
    renderCountdown();
    card.querySelector("[data-brief]").addEventListener("click", () => openJob(j.id));
  }

  // Two looks in one app: A is warm glass with the brief and month grid, B is dusk with countdown, pass and day list.
  const LOOK_KEY = "show-calendar-look";
  function look() { return document.documentElement.dataset.look === "a" ? "a" : "b"; }
  function applyLook() {
    $$("#lookSwitch button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.look === look())));
    document.querySelector('meta[name="theme-color"]').content = look() === "a" ? "#C4AC9B" : "#1F1620";
  }
  $("#lookSwitch").addEventListener("click", (e) => {
    const b = e.target.closest("[data-look]"); if (!b) return;
    document.documentElement.dataset.look = b.dataset.look; localStorage.setItem(LOOK_KEY, b.dataset.look);
    applyLook(); render(); dispatchEvent(new Event("resize"));
  });
  applyLook();

  // Countdown to the next call, or to wrap once the job has started.
  let nextCall = null;
  function renderCountdown() {
    const box = $("#countdown");
    const now = Date.now();
    let target = null, label = "";
    if (nextCall && nextCall.call) {
      const at = nextCall.where ? ` at ${esc(nextCall.where)}` : "";
      if (nextCall.call.getTime() > now) { target = nextCall.call.getTime(); label = `until your next call<span>${esc(fmtLong(nextCall.date))}, ${pad(nextCall.call.getHours())}:${pad(nextCall.call.getMinutes())}${at}</span>`; }
      else if (nextCall.end && nextCall.end > now) { target = nextCall.end; label = `until wrap<span>You are on the job${at}</span>`; }
    }
    box.hidden = target == null;
    $("#brief").classList.toggle("counting", target != null);
    if (target == null) { box.innerHTML = ""; return; }
    const mins = Math.max(0, Math.ceil((target - now) / 60000));
    const big = mins >= 100 * 60;
    const a = big ? Math.floor(mins / 1440) : Math.floor(mins / 60), b = big ? Math.floor((mins % 1440) / 60) : mins % 60;
    const digits = (v) => pad(v).split("").map((c) => `<b>${c}</b>`).join("");
    const days = Math.round(mins / 1440);
    box.innerHTML = big
      ? `<div class="flip" role="timer" aria-label="${days} days">${digits(days)}</div><p class="count-cap">days ${label}</p>`
      : `<div class="flip" role="timer" aria-label="${a} hours ${b} minutes">${digits(a)}<i>:</i>${digits(b)}</div><p class="count-cap">hours ${label}</p>`;
  }

  // Agenda: two weeks of dates, then the days that have work, each row with its fee.
  const VIEW_KEY = "show-calendar-view";
  function renderAgenda() {
    const today = todayISO();
    const cur = view.getFullYear() === new Date().getFullYear() && view.getMonth() === new Date().getMonth();
    const start = cur ? today : iso(new Date(view.getFullYear(), view.getMonth(), 1));
    const end = cur ? addDays(today, 34) : iso(new Date(view.getFullYear(), view.getMonth() + 1, 0));
    const byDay = {};
    for (const j of state.jobs) for (const d of j.days) if (d.date >= start && d.date <= end) (byDay[d.date] ||= []).push({ j, d });
    const s0 = parseISO(start); const monday = addDays(start, -((s0.getDay() + 6) % 7));
    let strip = "";
    for (let i = 0; i < 14; i++) {
      const key = addDays(monday, i), dt = parseISO(key), items = byDay[key] || [];
      const dots = [...new Set(items.map((x) => x.j.status))].slice(0, 3).map((st) => `<i class="s-${st}"></i>`).join("");
      strip += `<button type="button" class="sd${key === today ? " today" : ""}${items.length ? " has" : ""}${key < start ? " past" : ""}" data-date="${key}" aria-label="${esc(fmtLong(key))}${items.length ? `, ${items.length} job day${items.length > 1 ? "s" : ""}` : ""}">
        ${i < 7 ? `<span>${dt.toLocaleDateString("en-GB", { weekday: "short" })}</span>` : ""}<b>${dt.getDate()}</b><em>${dots}</em></button>`;
    }
    $("#weekStrip").innerHTML = strip;
    const dates = Object.keys(byDay).sort();
    if (cur && !byDay[today]) dates.unshift(today);
    const list = $("#agendaList");
    list.innerHTML = dates.map((key) => {
      const items = (byDay[key] || []).sort((x, y) => byDate(x.d, y.d));
      const n = daysBetween(today, key);
      const name = n === 0 ? `Today, ${fmtLong(key).replace(/ \w+$/, "")}` : n === 1 ? `Tomorrow, ${fmtLong(key).replace(/ \w+$/, "")}` : fmtLong(key);
      const clash = new Set(items.map((x) => x.j.id)).size > 1;
      const total = items.reduce((sum, x) => sum + (dayHours(x.d) || 0), 0);
      const tag = !items.length ? "free" : clash ? "two jobs" : total ? hrs(total) : "";
      return `<h3 class="ag-day${n === 0 ? " today" : ""}${clash ? " clash" : ""}" data-date="${key}">${esc(name)}<small>${tag}</small></h3>` +
        (items.length ? items.map(({ j, d }) => {
          const where = j.venue || j.city || "";
          const time = d.call ? `${d.call}${d.wrap ? ` to ${d.wrap}` : ""}` : "No call time";
          const h = dayHours(d);
          const side = isHold(j) ? STATUS[j.status].toLowerCase() : h != null && h > num(state.rates.baseHours) ? "long day" : j.status === "confirmed" ? "" : STATUS[j.status].toLowerCase();
          return `<button type="button" class="ag-row s-${j.status}" data-job="${j.id}"><i></i><span class="ag-main"><b>${esc(j.title)}</b><span>${esc([time, where].filter(Boolean).join(", "))}. ${esc(DAY_TYPES[d.type].split(" ")[0])}.</span></span><span class="ag-fee">${money(jobCalc(j).perDay[d.date] || 0)}<small>${esc(side)}</small></span></button>`;
        }).join("") : "");
    }).join("") || `<p class="ag-free">Nothing booked in ${esc(view.toLocaleDateString("en-GB", { month: "long" }))}. Tap + to add a job.</p>`;
  }
  $("#agendaList").addEventListener("click", (e) => { const r = e.target.closest("[data-job]"); if (r) openJob(r.dataset.job); });
  $("#weekStrip").addEventListener("click", (e) => {
    const b = e.target.closest("[data-date]"); if (!b) return;
    const head = $(`#agendaList .ag-day[data-date="${b.dataset.date}"]`);
    if (head && b.classList.contains("has")) head.scrollIntoView({ behavior: "smooth", block: "start" }); else openDay(b.dataset.date);
  });
  function applyView() {
    const month = localStorage.getItem(VIEW_KEY) === "month";
    $("#calendarSection").classList.toggle("as-agenda", !month);
    const t = $("#viewToggle"); t.textContent = month ? "List" : "Month"; t.setAttribute("aria-label", month ? "Show the day list" : "Show the month grid");
  }
  $("#viewToggle").addEventListener("click", () => { localStorage.setItem(VIEW_KEY, localStorage.getItem(VIEW_KEY) === "month" ? "list" : "month"); applyView(); });
  setInterval(renderCountdown, 20000);

  function render() {
    renderBrief();
    renderCalendar();
    renderAgenda(); applyView();
    renderMoney();
    renderIssues();
    renderUpcoming();
    renderReminders();
    window.FCTax?.render();
  }

  // ---------- Day dialog ----------
  const dayDialog = $("#dayDialog");
  let currentDay = null;

  function openDay(key) {
    currentDay = key;
    $("#dayTitle").textContent = fmtLong(key);
    const avail = state.days[key] || "";
    $$('input[name="avail"]', dayDialog).forEach((r) => { r.checked = r.value === avail; });
    const list = $("#dayJobs");
    list.innerHTML = "";
    const here = (slotsByDate()[key] || []).sort((a, b) => byDate(a.day, b.day));
    const gevs = googleEventsByDate()[key] || [];
    if (!here.length && !gevs.length) list.innerHTML = `<li class="empty">No jobs on this day.</li>`;
    for (const { job, day } of here) {
      const time = day.call ? `${day.call}${day.wrap ? `–${day.wrap}` : ""}, ` : "";
      list.appendChild(listItem(`${statusDot(job)}${esc(job.title)}`, esc(`${time}${DAY_TYPES[day.type]} day, ${STATUS[job.status]}`), money(jobCalc(job).total), "", () => { dayDialog.close(); openJob(job.id); }));
    }
    for (const e of gevs) {
      const time = e.start ? `${e.start}${e.end ? `–${e.end}` : ""}, ` : "All day, ";
      list.appendChild(listItem(`<span class="swatch g"></span>${esc(e.title)}`, esc(`${time}from Google Calendar`), "Make it a job", "", () => {
        dayDialog.close();
        const job = blankJob(e.date);
        job.title = e.title;
        Object.assign(job.days[0], { call: e.start, wrap: e.end, gid: e.id });
        openJob(null, null, job);
      }));
    }
    dayDialog.showModal();
  }

  dayDialog.addEventListener("change", (e) => {
    if (e.target.name !== "avail" || !currentDay) return;
    if (e.target.value) state.days[currentDay] = e.target.value;
    else delete state.days[currentDay];
    save();
    renderCalendar();
  });
  $("#dayAddJob").addEventListener("click", () => { dayDialog.close(); openJob(null, currentDay); });

  // ---------- Job card ----------
  const jobDialog = $("#jobDialog");
  const jobForm = $("#jobForm");
  let draft = null;      // working copy shown in the form
  let original = null;   // the saved job being edited, or null for a new one

  const newDay = (date, prev) => ({ id: uid(), date, type: prev?.type || "show", call: prev?.call || "", wrap: prev?.wrap || "", playback: !!prev?.playback, gid: "" });
  function blankJob(date) {
    return { ...blankJobFields(), id: uid(), days: [newDay(date || todayISO())], kit: state.kitTemplate.map((name) => ({ name, out: false, back: false })) };
  }

  function renderDayRows() {
    const box = $("#dayRows");
    box.innerHTML = draft.days.map((d, i) => `
      <div class="day-row" data-i="${i}">
        <label>Date<input type="date" data-k="date" value="${esc(d.date)}" required /></label>
        <label>Type<select data-k="type">${Object.entries(DAY_TYPES).map(([v, l]) => `<option value="${v}"${d.type === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Call<input type="time" data-k="call" value="${esc(d.call)}" /></label>
        <label>Wrap<input type="time" data-k="wrap" value="${esc(d.wrap)}" /></label>
        <div class="day-tools">
          <label class="check pb"><input type="checkbox" data-k="playback"${d.playback ? " checked" : ""} /> Personal playback system kit</label>
          <button type="button" class="icon-btn small" data-remove aria-label="Remove ${esc(d.date)}"${draft.days.length < 2 ? " disabled" : ""}>×</button>
        </div>
        <span class="day-note" data-note></span>
      </div>`).join("");
    renderDayNotes();
  }

  function renderDayNotes() {
    const r = state.rates;
    $$(".day-row", $("#dayRows")).forEach((row) => {
      const d = draft.days[+row.dataset.i];
      const h = dayHours(d);
      const note = $("[data-note]", row);
      note.className = "day-note";
      if (h == null) note.textContent = "";
      else if (h > num(r.maxHours)) { note.textContent = `${+h.toFixed(2)} hr. Over your ${num(r.maxHours)} hr maximum.`; note.classList.add("late"); }
      else if (h > num(r.baseHours)) { note.textContent = `${+h.toFixed(2)} hr. Long day, adds ${money(r.extFee)}.`; note.classList.add("soon"); }
      else note.textContent = `${+h.toFixed(2)} hr`;
    });
  }

  function renderFee() {
    const { lines, total } = jobCalc(draft);
    $("#feeLines").innerHTML = lines.map((l) => `<dt>${esc(l.label)}</dt><dd>${money(l.amount)}</dd>`).join("") +
      `<dt class="total">Total</dt><dd class="total">${money(total)}</dd>`;
  }

  function renderContacts() {
    $("#contactRows").innerHTML = draft.contacts.map((c, i) => `
      <div class="contact-row" data-i="${i}">
        <span class="role">${esc(c.role)}</span>
        <input data-k="name" placeholder="Name" value="${esc(c.name)}" aria-label="${esc(c.role)} name" />
        <input data-k="phone" type="tel" placeholder="Phone" value="${esc(c.phone)}" aria-label="${esc(c.role)} phone" />
        <a class="btn ghost call" data-call href="${c.phone ? `tel:${esc(c.phone.replace(/[^\d+]/g, ""))}` : "#"}"${c.phone ? "" : " hidden"}>Call</a>
      </div>`).join("");
  }

  function renderKit() {
    $("#kitRows").innerHTML = draft.kit.length ? `
      <div class="kit-row head"><span></span><span>Packed</span><span>Back</span><span></span></div>` +
      draft.kit.map((k, i) => `
      <div class="kit-row" data-i="${i}">
        <span>${esc(k.name)}</span>
        <input type="checkbox" data-k="out"${k.out ? " checked" : ""} aria-label="${esc(k.name)} packed" />
        <input type="checkbox" data-k="back"${k.back ? " checked" : ""} aria-label="${esc(k.name)} back" />
        <button type="button" class="icon-btn small" data-remove aria-label="Remove ${esc(k.name)}">×</button>
      </div>`).join("") : `<p class="empty">No items. Add what you're taking to this job.</p>`;
  }

  function renderToggles() {
    $$("[data-show]", jobForm).forEach((el) => {
      const want = el.dataset.show;
      el.hidden = want === "hold" ? !isHold(draft)
        : want === "invoice" ? !(draft.status === "invoiced" || draft.status === "confirmed")
        : want === "custom" ? draft.package !== "custom" : false;
    });
    jobForm.elements.transport.placeholder = draft.package === "oversea" ? `${num(state.rates.transport)} (standard)` : "0";
  }

  function openJob(id, date, preset) {
    original = id ? state.jobs.find((j) => j.id === id) : null;
    if (id && !original) return;
    draft = { ...blankJobFields(), ...structuredClone(original || preset || blankJob(date)) };
    $("#deleteJob").hidden = !original;
    $("#icsJob").hidden = !original;
    for (const k of ["title", "client", "venue", "city", "status", "holdUntil", "invoiceDue", "package", "customRate", "transport", "discount", "discountType", "travel", "tech", "notes"]) {
      jobForm.elements[k].value = draft[k] ?? "";
    }
    $("#clientOptions").innerHTML = [...new Set(state.jobs.map((j) => j.client).filter(Boolean))].sort().map((c) => `<option value="${esc(c)}"></option>`).join("");
    $$("details", jobForm).forEach((d) => { d.open = false; });
    draft.roles ||= [];
    $("#roleRow").innerHTML = Object.entries(ROLES).map(([k, label]) => `<label class="role-chip"><input type="checkbox" data-role="${k}"${draft.roles.includes(k) ? " checked" : ""} /><span>${label}</span></label>`).join("");
    renderDayRows(); renderFee(); renderContacts(); renderKit(); renderToggles();

    const issues = original ? computeIssues().filter((i) => i.jobIds.includes(original.id)) : [];
    const box = $("#jobIssues");
    box.hidden = !issues.length;
    box.innerHTML = issues.map((i) => `<li class="${i.level}"><b>${esc(i.text)}.</b> ${esc(i.sub)}</li>`).join("");

    const sync = $("#jobSync");
    sync.hidden = !state.gcal?.connected;
    if (state.gcal?.connected) {
      sync.textContent = !original ? "Saving adds this job to Google Calendar."
        : original.gDirty ? "Changes are waiting to sync to Google Calendar."
        : original.days.some((d) => d.gid) ? "In sync with Google Calendar." : "Not in Google Calendar yet.";
    }
    jobForm.classList.toggle("viewing", !!original && !preset);
    renderJobView();
    if (!jobDialog.open) jobDialog.showModal();
    jobDialog.querySelector(".dialog-inner").scrollTop = 0; jobDialog.scrollTop = 0;
    if (!original) jobForm.elements.title.focus();
  }

  // A saved job opens as a card to read: what, when, where, who, how much, and the next step.
  const ICONS = {
    when: '<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
    where: '<path d="M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    who: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    note: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  };
  const icon = (k) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
  function renderJobView() {
    const box = $("#jobView");
    const viewing = jobForm.classList.contains("viewing");
    box.hidden = !viewing;
    $("#jobDialogTitle").textContent = viewing ? "" : original ? "Edit job" : "New job";
    if (!viewing) { box.innerHTML = ""; return; }
    const j = original;
    const days = [...j.days].sort(byDate);
    const { lines, total } = jobCalc(j);
    const lastDay = days.at(-1)?.date;
    const next = isHold(j) ? ["confirmed", "Confirm this job"]
      : j.status === "confirmed" && lastDay && lastDay < todayISO() ? ["invoiced", "Mark as invoiced"]
      : j.status === "invoiced" ? ["paid", "Mark as paid"] : null;
    const row = (k, main, sub, action) => `<li>${icon(k)}<div><b>${main}</b>${sub ? `<span>${sub}</span>` : ""}</div>${action || ""}</li>`;
    const place = [j.venue, j.city].filter(Boolean).join(", ");
    const dayRows = days.map((d) => {
      const h = dayHours(d);
      const time = d.call ? `Call ${d.call}${d.wrap ? `, wrap ${d.wrap}` : ""}${h != null ? ` (${+h.toFixed(1)} hr)` : ""}` : "Standard day";
      return row("when", esc(fmtLong(d.date)), `${esc(DAY_TYPES[d.type])}. ${time}${d.playback ? ". Personal playback system kit" : ""}`);
    }).join("");
    const contacts = (j.contacts || []).filter((c) => c.name || c.phone).map((c) =>
      row("who", esc(c.name || c.phone), esc([c.role, c.name ? c.phone : ""].filter(Boolean).join(", ")),
        c.phone ? `<a class="btn ghost small" href="tel:${esc(c.phone.replace(/[^+\d]/g, ""))}">Call</a>` : "")).join("");
    const extra = [["Travel and hotel", j.travel], ["Tech spec", j.tech], ["Notes", j.notes]].filter(([, v]) => v && v.trim())
      .map(([t, v]) => row("note", t, esc(v).replace(/\n/g, "<br>"))).join("");
    const papers = Object.entries(j.doc?.drive || {}).map(([no, f]) =>
      row("note", esc(no), `${f.kind === "invoice" ? "Invoice" : "Quotation"} in Google Drive, saved ${esc(fmtDay(f.at.slice(0, 10)))}`,
        `<a class="btn ghost small" target="_blank" rel="noopener" href="${esc(f.link)}">Open</a>`)).join("");
    const packed = j.kit.filter((k) => k.out).length;
    box.innerHTML = `
      <span class="brief-status view-status s-${j.status}">${esc(STATUS[j.status])}</span>${j.completedAt ? `<span class="brief-status view-status s-done">Completed ${esc(fmtDay(j.completedAt.slice(0, 10)))}</span>` : ""}
      <h3 class="view-title">${esc(j.title)}</h3>
      ${j.client ? `<p class="view-client">${esc(j.client)}</p>` : ""}
      ${(j.roles || []).length ? `<ul class="view-roles" aria-label="Your role">${j.roles.filter((k) => ROLES[k]).map((k) => `<li>${ROLES[k]}</li>`).join("")}</ul>` : ""}
      <ul class="view-rows">
        ${dayRows}
        ${place ? row("where", esc(place), "", `<a class="btn ghost small" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}">Map</a>`) : ""}
        ${contacts}
        ${papers}
        ${j.gdrive?.link ? row("note", "Job folder in Google Drive", j.completedAt ? "Filed under Complete event" : "", `<a class="btn ghost small" target="_blank" rel="noopener" href="${esc(j.gdrive.link)}">Open</a>`) : ""}
      </ul>
      <div class="view-fee">
        <p class="view-fee-label">${j.status === "paid" ? "Paid" : isHold(j) ? "Fee if confirmed" : "Fee"}</p>
        <p class="view-fee-total">${money(total)}</p>
        <details><summary>How it adds up</summary><dl class="fee-lines">${lines.map((l) => `<dt>${esc(l.label)}</dt><dd>${money(l.amount)}</dd>`).join("")}</dl></details>
      </div>
      ${j.kit.length ? `<div class="view-kit"><h4>Packing list <span>${packed} of ${j.kit.length} packed</span></h4>
        ${j.kit.map((k, i) => `<label><input type="checkbox" data-pack="${i}"${k.out ? " checked" : ""} />${esc(k.name)}</label>`).join("")}</div>` : ""}
      ${extra ? `<ul class="view-rows">${extra}</ul>` : ""}
      <div class="view-actions">
        ${next ? `<button type="button" class="btn primary" data-next="${next[0]}">${next[1]}</button>` : ""}
        <button type="button" class="btn ghost" data-paper>${j.doc ? `Paperwork, ${esc(j.doc.no)}` : "Create paperwork"}</button>
        ${isHold(j) ? "" : `<button type="button" class="btn ghost" data-report>${j.completedAt ? "Complete report" : "Complete job"}</button>`}
        <button type="button" class="btn ghost" data-edit>Edit details</button>
      </div>`;
  }
  $("#jobView").addEventListener("click", (e) => {
    if (e.target.closest("[data-edit]")) { jobForm.classList.remove("viewing"); renderJobView(); return; }
    if (e.target.closest("[data-paper]") && original && window.FCPaper) { const id = original.id; jobDialog.close(); window.FCPaper.open(id); return; }
    if (e.target.closest("[data-report]") && original && window.FCReport) { const id = original.id; jobDialog.close(); window.FCReport.open(id); return; }
    const next = e.target.closest("[data-next]");
    if (!next || !original) return;
    original.status = next.dataset.next;
    if (original.status === "invoiced" && !original.invoiceDue) original.invoiceDue = addDays(todayISO(), 30);
    markDirty(original); save(); render(); syncSoon();
    toast(`${original.title}: ${STATUS[original.status].toLowerCase()}`, original.status === "invoiced" ? `Payment due ${fmtDay(original.invoiceDue)}.` : "");
    openJob(original.id);
  });
  $("#jobView").addEventListener("change", (e) => {
    const i = e.target.dataset.pack;
    if (i == null || !original) return;
    original.kit[i].out = draft.kit[i].out = e.target.checked;
    save(); render(); renderKit(); renderJobView();
  });

  // Keep the draft in step with the form
  jobForm.addEventListener("input", (e) => {
    const t = e.target;
    const row = t.closest("[data-i]");
    const val = t.type === "checkbox" ? t.checked : t.value;
    if (t.dataset.role) { draft.roles = Object.keys(ROLES).filter((k) => $(`[data-role="${k}"]`, jobForm).checked); return; }
    if (row && t.dataset.k) {
      const i = +row.dataset.i;
      if (row.classList.contains("day-row")) { draft.days[i][t.dataset.k] = val; renderDayNotes(); renderFee(); }
      else if (row.classList.contains("contact-row")) {
        draft.contacts[i][t.dataset.k] = val;
        if (t.dataset.k === "phone") {
          const a = $("[data-call]", row);
          a.hidden = !val;
          a.href = val ? `tel:${val.replace(/[^\d+]/g, "")}` : "#";
        }
      } else if (row.classList.contains("kit-row")) draft.kit[i][t.dataset.k] = val;
      return;
    }
    if (t.name && t.name in draft) {
      draft[t.name] = val;
      if (["status", "package"].includes(t.name)) renderToggles();
      if (["package", "customRate", "transport", "discount", "discountType"].includes(t.name)) renderFee();
    }
  });

  jobForm.addEventListener("click", (e) => {
    const rm = e.target.closest("[data-remove]");
    if (!rm) return;
    const row = rm.closest("[data-i]");
    const i = +row.dataset.i;
    if (row.classList.contains("day-row")) { draft.days.splice(i, 1); renderDayRows(); renderFee(); }
    else { draft.kit.splice(i, 1); renderKit(); }
  });

  $("#addDay").addEventListener("click", () => {
    const last = [...draft.days].sort(byDate).at(-1);
    draft.days.push(newDay(last ? addDays(last.date, 1) : todayISO(), last));
    renderDayRows(); renderFee();
  });

  function addKitItem() {
    const input = $("#kitNew");
    const name = input.value.trim();
    if (!name) return;
    draft.kit.push({ name, out: false, back: false });
    input.value = "";
    renderKit();
  }
  $("#kitAdd").addEventListener("click", addKitItem);
  $("#kitNew").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addKitItem(); } });

  jobForm.addEventListener("submit", (e) => {
    e.preventDefault();
    draft.title = draft.title.trim();
    if (!draft.title) { jobForm.elements.title.focus(); toast("Give the job a name", "It needs a name before it can be saved."); return; }
    if (draft.days.some((d) => !d.date)) { toast("A day has no date", "Pick a date for every day, or remove the empty one."); return; }
    const dates = draft.days.map((d) => d.date);
    if (new Set(dates).size !== dates.length) { toast("The same date is listed twice", "Each day of a job needs its own date."); return; }
    draft.days.sort(byDate);
    if (draft.status === "invoiced" && !draft.invoiceDue) draft.invoiceDue = addDays(todayISO(), 30);

    // Tell the Google sync about days that were removed
    if (original && state.gcal) {
      const kept = new Set(draft.days.map((d) => d.gid).filter(Boolean));
      for (const d of original.days) if (d.gid && !kept.has(d.gid)) (state.gcal.deleted ||= []).push(d.gid);
    }
    for (const d of draft.days) if (d.gid && state.gcal?.events) delete state.gcal.events[d.gid];

    let job;
    if (original) { draft.gDirty = original.gDirty; Object.assign(original, draft); job = original; }
    else { job = draft; state.jobs.push(job); }
    markDirty(job);
    save();
    jobDialog.close();
    view = parseISO(job.days[0].date); view.setDate(1);
    render();
    syncSoon();
    const clash = computeIssues().find((i) => i.level === "bad" && i.jobIds.includes(job.id) && /Two jobs|playback/i.test(i.text));
    if (clash) toast(clash.text, clash.sub, job.id);
  });

  $("#deleteJob").addEventListener("click", () => {
    if (!original || !confirm(`Delete "${original.title}" and all its days?`)) return;
    if (state.gcal) for (const d of original.days) if (d.gid) (state.gcal.deleted ||= []).push(d.gid);
    state.jobs = state.jobs.filter((j) => j !== original);
    save();
    jobDialog.close();
    render();
    syncSoon();
  });

  // ---------- Calendar file (.ics) with alarms, for the phone's own calendar ----------
  function jobIcs(job) {
    const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
    const fold = (s) => String(s).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
    const local = (date, time) => `${date.replace(/-/g, "")}T${time.replace(":", "")}00`;
    const lead = Math.round(num(state.remind.callLead, 2) * 60);
    const { total } = jobCalc(job);
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Show Calendar//EN"];
    for (const d of job.days) {
      const title = `${isHold(job) ? STATUS[job.status].toUpperCase() + ": " : ""}${job.title}${DAY_SHORT[d.type] ? ` (${DAY_SHORT[d.type]})` : ""}`;
      lines.push("BEGIN:VEVENT", `UID:${job.id}-${d.id}@show-calendar`, `DTSTAMP:${stamp}`, `SUMMARY:${fold(title)}`);
      if (d.call) {
        const h = dayHours(d) ?? num(state.rates.baseHours, 12);
        const end = new Date(new Date(`${d.date}T${d.call}:00`).getTime() + h * 3600000);
        lines.push(`DTSTART:${local(d.date, d.call)}`, `DTEND:${local(iso(end), `${pad(end.getHours())}:${pad(end.getMinutes())}`)}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${d.date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${addDays(d.date, 1).replace(/-/g, "")}`);
      }
      const where = [job.venue, job.city].filter(Boolean).join(", ");
      if (where) lines.push(`LOCATION:${fold(where)}`);
      lines.push(`DESCRIPTION:${fold([job.client && `Client: ${job.client}`, `Status: ${STATUS[job.status]}`, `Fee: ${money(total)}`, job.notes].filter(Boolean).join("\n"))}`);
      if (lead > 0) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${fold(title)}`, `TRIGGER:-PT${lead}M`, "END:VALARM");
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return lines.join("\r\n");
  }

  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $("#icsJob").addEventListener("click", () => {
    if (original) download(`${original.title.replace(/[^\w\- ]+/g, "").trim() || "job"}.ics`, jobIcs(original), "text/calendar");
  });

  // ---------- Reminders ----------
  function buildReminders() {
    const R = state.remind;
    const out = [];
    const at = (date, time) => new Date(`${date}T${time || "09:00"}:00`).getTime();
    for (const j of state.jobs) {
      const days = [...j.days].sort(byDate);
      const where = [j.venue, j.city].filter(Boolean).join(", ");
      days.forEach((d, i) => {
        if (d.call && num(R.callLead) > 0) {
          out.push({ id: `call:${j.id}:${d.date}:${d.call}`, t: at(d.date, d.call) - num(R.callLead) * 3600000, until: at(d.date, d.call) + 3600000, jobId: j.id,
            title: `${j.title}: call at ${d.call}`, body: `${DAY_TYPES[d.type]} day${where ? ` at ${where}` : ""}.` });
        }
        if (i === 0 && R.eve) {
          out.push({ id: `eve:${j.id}:${d.date}`, t: at(addDays(d.date, -1), R.eveTime || "18:00"), until: at(d.date, "00:00"), jobId: j.id,
            title: `Tomorrow: ${j.title}`,
            body: `${d.call ? `Call ${d.call}` : "No call time set"}${where ? `, ${where}` : ""}.${days.some((x) => x.playback) ? " Pack the playback kit." : ""}` });
        }
      });
      if (R.holds && isHold(j) && j.holdUntil) {
        out.push({ id: `hold:${j.id}:${j.holdUntil}`, t: at(j.holdUntil, "09:00"), jobId: j.id, title: `Hold ends today: ${j.title}`, body: "Confirm it or release the dates." });
      }
      if (R.invoices) {
        const total = money(jobCalc(j).total);
        if (j.status === "invoiced" && j.invoiceDue) {
          out.push({ id: `due:${j.id}:${j.invoiceDue}`, t: at(j.invoiceDue, "09:00"), jobId: j.id, title: `Invoice due today: ${j.title}`, body: `${total}${j.client ? ` from ${j.client}` : ""}.` });
          out.push({ id: `late:${j.id}:${j.invoiceDue}`, t: at(addDays(j.invoiceDue, 1), "09:00"), jobId: j.id, title: `Invoice overdue: ${j.title}`, body: `${total}${j.client ? ` from ${j.client}` : ""} was due yesterday.` });
        }
        if (j.status === "confirmed" && days.length) {
          const last = days.at(-1).date;
          out.push({ id: `bill:${j.id}:${last}`, t: at(addDays(last, 1), "10:00"), jobId: j.id, title: `Send the invoice: ${j.title}`, body: `${total} for ${days.length} day${days.length > 1 ? "s" : ""}.` });
        }
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }

  function toast(title, body, jobId) {
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `<button type="button" class="toast-body"><b>${esc(title)}</b><span>${esc(body || "")}</span></button><button type="button" class="icon-btn small" aria-label="Dismiss">×</button>`;
    $(".toast-body", el).addEventListener("click", () => { el.remove(); if (jobId) openJob(jobId); });
    $(".icon-btn", el).addEventListener("click", () => el.remove());
    $("#toasts").appendChild(el);
    if (!jobId) setTimeout(() => el.remove(), 7000);
  }

  async function notify(r) {
    toast(r.title, r.body, r.jobId);
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const opts = { body: r.body, tag: r.id, icon: "icon.svg", data: { jobId: r.jobId } };
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) await reg.showNotification(r.title, opts);
      else new Notification(r.title, opts);
    } catch { /* the in-app message is already showing */ }
  }

  const CATCH_UP = 36 * 3600000;
  function checkReminders() {
    const now = Date.now();
    let changed = false;
    for (const r of buildReminders()) {
      if (r.t > now) break;
      if (now - r.t > CATCH_UP || now > (r.until ?? Infinity) || state.fired[r.id]) continue; // too late to be useful
      state.fired[r.id] = now;
      changed = true;
      notify(r);
    }
    for (const [id, t] of Object.entries(state.fired)) if (now - t > 90 * 86400000) { delete state.fired[id]; changed = true; }
    if (changed) save();
  }

  function renderReminders() {
    const supported = "Notification" in window;
    const perm = supported ? Notification.permission : "unsupported";
    const status = $("#remindStatus");
    const btn = $("#notifyBtn");
    btn.hidden = perm !== "default";
    status.className = "panel-status" + (perm === "granted" ? " ok" : "");
    status.textContent = perm === "granted" ? "Notifications are on while this app is open or installed."
      : perm === "denied" ? "Notifications are blocked in your browser settings. Reminders still appear inside the app."
      : perm === "default" ? "Reminders appear inside the app. Turn on notifications to see them when the app is in the background."
      : "This browser can't show notifications. Reminders appear inside the app.";
    const list = $("#remindList");
    const now = Date.now();
    const next = buildReminders().filter((r) => r.t > now).slice(0, 4);
    list.innerHTML = "";
    if (!next.length) { list.innerHTML = `<li class="empty">No reminders scheduled.</li>`; return; }
    for (const r of next) {
      const d = new Date(r.t);
      const when = `${fmtDay(iso(d))}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      list.appendChild(listItem(esc(r.title), esc(when), "", "", () => openJob(r.jobId)));
    }
  }

  $("#notifyBtn").addEventListener("click", async () => {
    const result = await Notification.requestPermission();
    renderReminders();
    if (result === "granted") notify({ id: "test", title: "Notifications are on", body: "You'll be reminded about calls, holds and invoices." });
  });

  // ---------- Rates and reminders dialog ----------
  const settingsDialog = $("#settingsDialog");
  const settingsForm = $("#settingsForm");
  const RATE_FIELDS = {
    "r.small": ["packages", "small"], "r.big": ["packages", "big"], "r.oversea": ["packages", "oversea"],
    "r.transport": ["transport"], "r.playback": ["playback"], "r.pct": ["pct"], "r.pctOnExt": ["pctOnExt"], "r.pctOnPlayback": ["pctOnPlayback"], "r.pctOnTransport": ["pctOnTransport"],
    "r.baseHours": ["baseHours"], "r.maxHours": ["maxHours"], "r.extFee": ["extFee"],
    "r.travelPct": ["dayPct", "travel"], "r.darkPct": ["dayPct", "dark"], "r.turnaround": ["turnaround"],
  };

  $("#settingsBtn").addEventListener("click", () => {
    for (const [name, path] of Object.entries(RATE_FIELDS)) {
      const el = settingsForm.elements[name];
      const v = path.reduce((o, k) => o[k], state.rates);
      if (el.type === "checkbox") el.checked = !!v; else el.value = v;
    }
    for (const k of ["callLead", "eveTime"]) settingsForm.elements[`m.${k}`].value = state.remind[k];
    for (const k of ["eve", "holds", "invoices"]) settingsForm.elements[`m.${k}`].checked = !!state.remind[k];
    settingsForm.elements.kit.value = state.kitTemplate.join("\n");
    settingsDialog.showModal();
  });

  settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    for (const [name, path] of Object.entries(RATE_FIELDS)) {
      const el = settingsForm.elements[name];
      const target = path.slice(0, -1).reduce((o, k) => o[k], state.rates);
      target[path.at(-1)] = el.type === "checkbox" ? el.checked : num(el.value);
    }
    state.remind.callLead = num(settingsForm.elements["m.callLead"].value);
    state.remind.eveTime = settingsForm.elements["m.eveTime"].value || "18:00";
    for (const k of ["eve", "holds", "invoices"]) state.remind[k] = settingsForm.elements[`m.${k}`].checked;
    state.kitTemplate = settingsForm.elements.kit.value.split("\n").map((s) => s.trim()).filter(Boolean);
    state.jobs.forEach(markDirty); // fees and alert times in Google Calendar may have changed
    save();
    settingsDialog.close();
    render();
    syncSoon();
  });

  // ---------- Navigation ----------
  $$("[data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
  const shiftMonth = (n) => { view = new Date(view.getFullYear(), view.getMonth() + n, 1); render(); };
  $("#prevMonth").addEventListener("click", () => shiftMonth(-1));

  // Month picker: tap the month name to jump straight to any month
  const monthDialog = $("#monthDialog");
  let pickYear = view.getFullYear();
  function renderMonthPicker() {
    const now = new Date();
    const counts = {};
    for (const j of state.jobs) for (const d of j.days) if (d.date.startsWith(pickYear + "-")) (counts[+d.date.slice(5, 7) - 1] ||= new Set()).add(d.date);
    $("#pickYear").textContent = pickYear;
    $("#monthGrid").innerHTML = Array.from({ length: 12 }, (_, m) => {
      const n = counts[m]?.size || 0;
      const shown = pickYear === view.getFullYear() && m === view.getMonth();
      const today = pickYear === now.getFullYear() && m === now.getMonth();
      const name = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m];
      return `<button type="button" class="mp${today ? " now" : ""}${n ? " has" : ""}" data-m="${m}"${shown ? ' aria-current="true"' : ""}><b>${name}</b><small>${n ? `${n} day${n > 1 ? "s" : ""}` : "free"}</small></button>`;
    }).join("");
  }
  $("#monthTitle").addEventListener("click", (e) => {
    if (!e.target.closest("#monthPick")) return;
    pickYear = view.getFullYear(); renderMonthPicker(); monthDialog.showModal();
  });
  $("#pickPrev").addEventListener("click", () => { pickYear--; renderMonthPicker(); });
  $("#pickNext").addEventListener("click", () => { pickYear++; renderMonthPicker(); });
  $("#monthGrid").addEventListener("click", (e) => {
    const b = e.target.closest("[data-m]");
    if (!b) return;
    view = new Date(pickYear, +b.dataset.m, 1);
    monthDialog.close(); render();
  });
  monthDialog.addEventListener("click", (e) => { if (e.target === monthDialog) monthDialog.close(); });
  $("#nextMonth").addEventListener("click", () => shiftMonth(1));
  $("#todayBtn").addEventListener("click", () => { view = new Date(); view.setDate(1); render(); });
  $("#newJobBtn").addEventListener("click", () => openJob(null));
  document.addEventListener("keydown", (e) => {
    if ($("dialog[open]") || e.target.matches("input, textarea, select") || e.metaKey || e.ctrlKey) return;
    if (e.key === "ArrowLeft") shiftMonth(-1);
    if (e.key === "ArrowRight") shiftMonth(1);
    if (e.key === "n") openJob(null);
  });

  // ---------- Backup ----------
  $("#exportBtn").addEventListener("click", () => download(`show-calendar-${todayISO()}.json`, JSON.stringify(state, null, 2), "application/json"));
  $("#importInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.jobs)) throw new Error("not a backup");
      if (!confirm("Replace everything in this calendar with the backup?")) return;
      state = normalise(data);
      save();
      render();
    } catch {
      alert("That file isn't a Show Calendar backup. Choose a .json file made with Export backup.");
    } finally {
      e.target.value = "";
    }
  });

  // ---------- Start ----------
  window.FC = {
    get state() { return state; },
    // Take in the calendar from another device without marking it as a change made here
    normalise: (data) => normalise(data),
    replaceState: (data) => { state = normalise(data); localStorage.setItem(STORE_KEY, JSON.stringify(state)); render(); },
    save, render, uid, iso, parseISO, pad, addDays, money, num, jobCalc, dayHours, isHold, toast,
    openJob: (id) => openJob(id), markDirty: (j) => markDirty(j), syncSoon: () => syncSoon(),
    STATUS, ROLES, DAY_TYPES, DAY_SHORT, PACKAGES,
  };

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
    navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.openJob) openJob(e.data.openJob); });
  }

  render();
  checkReminders();
  setInterval(() => { checkReminders(); renderReminders(); }, 30000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { checkReminders(); render(); } });
  const linked = location.hash.match(/^#job=(.+)$/);
  if (linked) openJob(linked[1]);
})();
