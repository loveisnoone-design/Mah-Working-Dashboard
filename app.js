(() => {
  "use strict";

  const STORE_KEY = "freelance-calendar-v1";
  const $ = (sel) => document.querySelector(sel);

  // ---------- State ----------
  const defaultState = () => ({ clients: [], gigs: [], days: {}, currency: "USD" });

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      return { ...defaultState(), ...JSON.parse(raw) };
    } catch {
      return defaultState();
    }
  }
  let state = load();
  const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(state));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  // ---------- Date helpers ----------
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISO = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const todayISO = () => iso(new Date());
  const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
  const fmtDay = (s) => parseISO(s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const fmtLong = (s) => parseISO(s).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  let view = new Date();
  view.setDate(1);

  // ---------- Money ----------
  const money = (n) => new Intl.NumberFormat(undefined, {
    style: "currency", currency: state.currency, maximumFractionDigits: n % 1 ? 2 : 0,
  }).format(n || 0);

  function gigHours(g) {
    if (g.hours !== "" && g.hours != null && !isNaN(+g.hours)) return +g.hours;
    if (g.start && g.end) {
      const [sh, sm] = g.start.split(":").map(Number);
      const [eh, em] = g.end.split(":").map(Number);
      let mins = eh * 60 + em - (sh * 60 + sm);
      if (mins < 0) mins += 24 * 60;
      return mins / 60;
    }
    return 0;
  }
  const gigValue = (g) => (g.rateType === "flat" ? +g.rate || 0 : (+g.rate || 0) * gigHours(g));

  const clientById = (id) => state.clients.find((c) => c.id === id);
  const clientColor = (g) => clientById(g.clientId)?.color || "#3E6FD8";
  const clientName = (g) => clientById(g.clientId)?.name || "No client";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  // ---------- Render: calendar ----------
  function renderCalendar() {
    const y = view.getFullYear(), m = view.getMonth();
    const monthName = view.toLocaleDateString(undefined, { month: "long" });
    $("#monthTitle").innerHTML = `${esc(monthName)}<small>${y}</small>`;

    const first = new Date(y, m, 1);
    const offset = (first.getDay() + 6) % 7; // Monday-first
    const start = new Date(y, m, 1 - offset);
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const cells = Math.ceil((offset + daysInMonth) / 7) * 7;
    const today = todayISO();

    const byDate = {};
    const dueByDate = {};
    for (const g of state.gigs) {
      (byDate[g.date] ||= []).push(g);
      if (g.deadline) (dueByDate[g.deadline] ||= []).push(g);
    }

    const grid = $("#grid");
    grid.innerHTML = "";
    for (let i = 0; i < cells; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = iso(d);
      const gigs = (byDate[key] || []).sort((a, b) => (a.start || "").localeCompare(b.start || ""));
      const dues = dueByDate[key] || [];
      const avail = state.days[key];

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "day";
      if (d.getMonth() !== m) btn.classList.add("outside");
      if (key === today) btn.classList.add("today");
      if (d.getDay() === 0 || d.getDay() === 6) btn.classList.add("weekend");
      if (avail) btn.classList.add(avail);

      const labelParts = [fmtLong(key)];
      if (gigs.length) labelParts.push(`${gigs.length} gig${gigs.length > 1 ? "s" : ""}`);
      if (dues.length) labelParts.push(`${dues.length} deadline${dues.length > 1 ? "s" : ""}`);
      if (avail === "busy") labelParts.push("busy");
      if (avail === "off") labelParts.push("day off");
      btn.setAttribute("aria-label", labelParts.join(", "));

      const shown = gigs.slice(0, 3);
      btn.innerHTML = `
        <span class="day-head">
          <span class="num">${d.getDate()}</span>
          ${dues.length ? `<span class="due-flag" title="Deadline: ${esc(dues.map((g) => g.title).join(", "))}">⚑${dues.length > 1 ? dues.length : ""}</span>` : ""}
        </span>
        ${shown.map((g) => `<span class="chip" style="--c:${esc(clientColor(g))}" title="${esc(g.title)} · ${esc(clientName(g))}">${g.start ? `<span class="t">${esc(g.start)}</span>` : ""}${esc(g.title)}</span>`).join("")}
        ${gigs.length > 3 ? `<span class="more">+${gigs.length - 3} more</span>` : ""}
      `;
      btn.addEventListener("click", () => openDay(key));
      grid.appendChild(btn);
    }
  }

  // ---------- Render: ledger ----------
  function renderMoney() {
    const y = view.getFullYear(), m = view.getMonth();
    const prefix = `${y}-${pad(m + 1)}`;
    const gigs = state.gigs.filter((g) => g.date.startsWith(prefix));
    let total = 0, paid = 0, sent = 0, unbilled = 0, hours = 0;
    for (const g of gigs) {
      const v = gigValue(g);
      total += v;
      hours += gigHours(g);
      if (g.invoice === "paid") paid += v;
      else if (g.invoice === "sent") sent += v;
      else unbilled += v;
    }
    const monthName = view.toLocaleDateString(undefined, { month: "long" });
    $("#moneyTitle").textContent = `Booked in ${monthName}`;
    $("#moneyTotal").textContent = money(total);
    $("#moneyRows").innerHTML = `
      <dt><span class="dot" style="background:#5FC497"></span>Paid</dt><dd>${money(paid)}</dd>
      <dt><span class="dot" style="background:#E8B04A"></span>Invoiced, unpaid</dt><dd>${money(sent)}</dd>
      <dt><span class="dot" style="background:#8E99B3"></span>Not invoiced yet</dt><dd>${money(unbilled)}</dd>
      <dt>Hours</dt><dd>${+hours.toFixed(2)} h</dd>
      <dt>Gigs</dt><dd>${gigs.length}</dd>
    `;
  }

  function itemButton(g, sub, side, sideClass = "") {
    const li = document.createElement("li");
    li.innerHTML = `<button type="button" class="item">
      <span class="item-title"><span class="swatch" style="background:${esc(clientColor(g))}"></span>${esc(g.title)}</span>
      <span class="item-sub">${sub}</span>
      <span class="item-side ${sideClass}">${side}</span>
    </button>`;
    li.querySelector("button").addEventListener("click", () => openGig(g.id));
    return li;
  }

  function relDays(n) {
    if (n === 0) return "Today";
    if (n === 1) return "Tomorrow";
    if (n === -1) return "Yesterday";
    return n > 0 ? `In ${n} days` : `${-n} days late`;
  }

  function renderDeadlines() {
    const list = $("#deadlineList");
    list.innerHTML = "";
    const today = todayISO();
    const items = state.gigs
      .filter((g) => g.deadline && g.invoice === "none" && daysBetween(today, g.deadline) >= -14 && daysBetween(today, g.deadline) <= 30)
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .slice(0, 6);
    if (!items.length) {
      list.innerHTML = `<li class="empty">No deadlines in the next 30 days.</li>`;
      return;
    }
    for (const g of items) {
      const n = daysBetween(today, g.deadline);
      list.appendChild(itemButton(g, `${esc(clientName(g))}, due ${esc(fmtDay(g.deadline))}`, relDays(n), n < 0 ? "late" : n <= 3 ? "soon" : ""));
    }
  }

  function renderInvoices() {
    const list = $("#invoiceList");
    list.innerHTML = "";
    const today = todayISO();
    const sent = state.gigs
      .filter((g) => g.invoice === "sent")
      .sort((a, b) => (a.invoiceDue || "9999").localeCompare(b.invoiceDue || "9999"));
    const unbilled = state.gigs.filter((g) => g.invoice === "none" && g.date < today && gigValue(g) > 0);

    if (!sent.length && !unbilled.length) {
      list.innerHTML = `<li class="empty">Nothing to chase. Every finished gig is invoiced and paid.</li>`;
      return;
    }
    for (const g of sent) {
      const late = g.invoiceDue && g.invoiceDue < today;
      const sub = g.invoiceDue
        ? (late ? `Overdue since ${esc(fmtDay(g.invoiceDue))}` : `Due ${esc(fmtDay(g.invoiceDue))}`)
        : "Sent, no due date";
      list.appendChild(itemButton(g, `${esc(clientName(g))}. ${sub}`, money(gigValue(g)), late ? "late" : ""));
    }
    for (const g of unbilled.slice(0, 5)) {
      list.appendChild(itemButton(g, `${esc(clientName(g))}. Done ${esc(fmtDay(g.date))}, not invoiced`, money(gigValue(g)), "soon"));
    }
  }

  function renderClients() {
    const list = $("#clientList");
    list.innerHTML = "";
    if (!state.clients.length) {
      list.innerHTML = `<li class="empty">Add your first client to color-code the calendar.</li>`;
      return;
    }
    const year = String(view.getFullYear());
    for (const c of [...state.clients].sort((a, b) => a.name.localeCompare(b.name))) {
      const earned = state.gigs
        .filter((g) => g.clientId === c.id && g.date.startsWith(year))
        .reduce((s, g) => s + gigValue(g), 0);
      const li = document.createElement("li");
      li.innerHTML = `<button type="button" class="item">
        <span class="item-title"><span class="swatch" style="background:${esc(c.color)}"></span>${esc(c.name)}</span>
        <span class="item-sub">${c.rate ? `${money(+c.rate)}/h` : "No usual rate"}</span>
        <span class="item-side" title="Booked in ${year}">${money(earned)}</span>
      </button>`;
      li.querySelector("button").addEventListener("click", () => openClient(c.id));
      list.appendChild(li);
    }
  }

  function render() {
    renderCalendar();
    renderMoney();
    renderDeadlines();
    renderInvoices();
    renderClients();
  }

  // ---------- Day dialog ----------
  const dayDialog = $("#dayDialog");
  let currentDay = null;

  function openDay(key) {
    currentDay = key;
    $("#dayTitle").textContent = fmtLong(key);
    const avail = state.days[key] || "";
    dayDialog.querySelectorAll('input[name="avail"]').forEach((r) => { r.checked = r.value === avail; });

    const list = $("#dayGigs");
    list.innerHTML = "";
    const gigs = state.gigs.filter((g) => g.date === key).sort((a, b) => (a.start || "").localeCompare(b.start || ""));
    const dues = state.gigs.filter((g) => g.deadline === key && g.date !== key);
    if (!gigs.length && !dues.length) list.innerHTML = `<li class="empty">No gigs on this day.</li>`;
    for (const g of gigs) {
      const time = g.start ? `${g.start}${g.end ? `–${g.end}` : ""}, ` : "";
      list.appendChild(itemButton(g, `${esc(time)}${esc(clientName(g))}`, money(gigValue(g))));
    }
    for (const g of dues) list.appendChild(itemButton(g, `Deadline. ${esc(clientName(g))}`, "⚑", "late"));
    list.querySelectorAll(".item").forEach((b) => b.addEventListener("click", () => dayDialog.close()));
    dayDialog.showModal();
  }

  dayDialog.addEventListener("change", (e) => {
    if (e.target.name !== "avail" || !currentDay) return;
    if (e.target.value) state.days[currentDay] = e.target.value;
    else delete state.days[currentDay];
    save();
    renderCalendar();
  });
  $("#dayAddGig").addEventListener("click", () => {
    dayDialog.close();
    openGig(null, currentDay);
  });

  // ---------- Gig dialog ----------
  const gigDialog = $("#gigDialog");
  const gigForm = $("#gigForm");
  let editingGig = null;

  function fillClientSelect(selected) {
    const sel = $("#gigClient");
    sel.innerHTML = `<option value="">No client</option>` +
      [...state.clients].sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("") +
      `<option value="__new">Add a new client…</option>`;
    sel.value = selected || "";
  }

  function updateGigValue() {
    const g = Object.fromEntries(new FormData(gigForm));
    const h = gigHours(g);
    const v = gigValue(g);
    $("#gigValue").innerHTML = g.rateType === "flat"
      ? `Worth <span>${money(v)}</span>`
      : `Worth <span>${money(v)}</span> <span style="font-size:14px;color:var(--muted);font-family:var(--body)">(${+h.toFixed(2)} h × ${money(+g.rate || 0)})</span>`;
  }

  function openGig(id, date) {
    editingGig = id ? state.gigs.find((g) => g.id === id) : null;
    gigForm.reset();
    fillClientSelect(editingGig?.clientId);
    $("#gigDialogTitle").textContent = editingGig ? "Edit gig" : "New gig";
    $("#deleteGig").hidden = !editingGig;
    const g = editingGig || { date: date || todayISO(), rateType: "hourly", invoice: "none" };
    for (const [k, v] of Object.entries(g)) {
      const el = gigForm.elements[k];
      if (el && k !== "clientId") el.value = v ?? "";
    }
    updateGigValue();
    gigDialog.showModal();
    gigForm.elements.title.focus();
  }

  gigForm.addEventListener("input", updateGigValue);
  gigForm.elements.clientId.addEventListener("change", (e) => {
    if (e.target.value === "__new") {
      const name = prompt("New client name");
      if (name && name.trim()) {
        const c = { id: uid(), name: name.trim(), rate: "", color: nextColor() };
        state.clients.push(c);
        save();
        fillClientSelect(c.id);
        renderClients();
      } else {
        e.target.value = "";
      }
      return;
    }
    // Prefill rate from the client's usual rate when empty
    const c = clientById(e.target.value);
    if (c?.rate && !gigForm.elements.rate.value && gigForm.elements.rateType.value === "hourly") {
      gigForm.elements.rate.value = c.rate;
      updateGigValue();
    }
  });

  gigForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(gigForm));
    if (data.clientId === "__new") data.clientId = "";
    data.title = data.title.trim();
    if (data.invoice === "sent" && !data.invoiceDue) {
      const d = parseISO(data.date);
      d.setDate(d.getDate() + 30);
      data.invoiceDue = iso(d);
    }
    if (editingGig) Object.assign(editingGig, data);
    else state.gigs.push({ id: uid(), ...data });
    save();
    gigDialog.close();
    view = parseISO(data.date); view.setDate(1);
    render();
  });

  $("#deleteGig").addEventListener("click", () => {
    if (!editingGig || !confirm(`Delete "${editingGig.title}"?`)) return;
    state.gigs = state.gigs.filter((g) => g !== editingGig);
    save();
    gigDialog.close();
    render();
  });

  // ---------- Client dialog ----------
  const clientDialog = $("#clientDialog");
  const clientForm = $("#clientForm");
  let editingClient = null;
  const PALETTE = ["#3E6FD8", "#2F7D5B", "#C98A12", "#8A4FC7", "#D0527A", "#1E8A9A", "#B4382E", "#5B6B2E"];
  const nextColor = () => PALETTE[state.clients.length % PALETTE.length];

  function openClient(id) {
    editingClient = id ? clientById(id) : null;
    clientForm.reset();
    $("#clientDialogTitle").textContent = editingClient ? "Edit client" : "New client";
    $("#deleteClient").hidden = !editingClient;
    clientForm.elements.name.value = editingClient?.name || "";
    clientForm.elements.rate.value = editingClient?.rate || "";
    clientForm.elements.color.value = editingClient?.color || nextColor();
    clientDialog.showModal();
  }

  clientForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(clientForm));
    data.name = data.name.trim();
    if (editingClient) Object.assign(editingClient, data);
    else state.clients.push({ id: uid(), ...data });
    save();
    clientDialog.close();
    render();
  });

  $("#deleteClient").addEventListener("click", () => {
    if (!editingClient) return;
    const n = state.gigs.filter((g) => g.clientId === editingClient.id).length;
    if (!confirm(`Delete ${editingClient.name}?${n ? ` Their ${n} gig${n > 1 ? "s" : ""} will stay, with no client.` : ""}`)) return;
    state.gigs.forEach((g) => { if (g.clientId === editingClient.id) g.clientId = ""; });
    state.clients = state.clients.filter((c) => c !== editingClient);
    save();
    clientDialog.close();
    render();
  });

  // ---------- Shared dialog close ----------
  document.querySelectorAll("[data-close]").forEach((b) =>
    b.addEventListener("click", () => b.closest("dialog").close()));

  // ---------- Navigation ----------
  const shiftMonth = (n) => { view = new Date(view.getFullYear(), view.getMonth() + n, 1); render(); };
  $("#prevMonth").addEventListener("click", () => shiftMonth(-1));
  $("#nextMonth").addEventListener("click", () => shiftMonth(1));
  $("#todayBtn").addEventListener("click", () => { view = new Date(); view.setDate(1); render(); });
  $("#newGigBtn").addEventListener("click", () => openGig(null));
  $("#newClientBtn").addEventListener("click", () => openClient(null));
  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]") || e.target.matches("input, textarea, select")) return;
    if (e.key === "ArrowLeft") shiftMonth(-1);
    if (e.key === "ArrowRight") shiftMonth(1);
    if (e.key === "n") openGig(null);
  });

  // ---------- Backup ----------
  $("#exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `freelance-calendar-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $("#importInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.gigs) || !Array.isArray(data.clients)) throw new Error("bad shape");
      if (!confirm("Replace everything in this calendar with the backup?")) return;
      state = { ...defaultState(), ...data };
      save();
      render();
    } catch {
      alert("That file isn't a Freelance Calendar backup. Choose a .json file made with Export backup.");
    } finally {
      e.target.value = "";
    }
  });

  render();
})();
