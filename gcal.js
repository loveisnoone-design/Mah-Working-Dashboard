// Sync between Show Calendar jobs and one Google Calendar.
//
// Push: an edited job carries a gDirty counter; each of its days is written to Google
//       as one event with an alert before the call. Removed days are deleted there.
// Pull: incremental sync with Google's syncToken every 30s while the tab is visible,
//       plus on tab focus. Moving a job day in Google moves it here; other events
//       are kept in state.gcal.events and drawn as grey blocks.
// Unsynced local edits win over remote ones. Deleting a job's event in Google
// doesn't delete the job: the event is put back.
(() => {
  "use strict";

  const FC = window.FC;
  const API = "https://www.googleapis.com/calendar/v3";
  const SCOPE = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly";
  const TOKEN_KEY = "freelance-calendar-gtoken";
  const POLL_MS = 30000;
  const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const $ = (s) => document.querySelector(s);
  const pad = FC.pad;

  function cfg() {
    const st = FC.state;
    const defaults = {
      clientId: "", calendarId: "primary", calendarName: "", connected: false,
      syncToken: "", lastSync: 0, events: {}, deleted: [],
    };
    st.gcal ||= {};
    for (const [k, v] of Object.entries(defaults)) if (!(k in st.gcal)) st.gcal[k] = v;
    return st.gcal; // same object every time, so callers can hold on to it
  }

  // ---------- Auth (Google Identity Services, token model) ----------
  let token = null;
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY));
    if (t && t.exp > Date.now()) token = t;
  } catch { /* ignore */ }
  const tokenValid = () => !!token && token.exp - 60000 > Date.now();
  const authError = () => Object.assign(new Error("Sign in to Google again to keep syncing."), { auth: true });

  let gisPromise = null;
  function loadGIS() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    return (gisPromise ||= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error("Couldn't load Google sign-in. Check your internet connection.")); };
      document.head.appendChild(s);
    }));
  }

  let tokenClient = null, tokenClientFor = "", waiter = null;
  async function requestToken(prompt) {
    await loadGIS();
    const id = cfg().clientId;
    if (!tokenClient || tokenClientFor !== id) {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: id,
        scope: SCOPE,
        callback: (r) => {
          const w = waiter; waiter = null;
          if (r.error) return w?.reject(new Error(r.error_description || `Google sign-in failed (${r.error}).`));
          token = { value: r.access_token, exp: Date.now() + Number(r.expires_in || 3600) * 1000 };
          localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
          w?.resolve(token);
        },
        error_callback: (e) => {
          const w = waiter; waiter = null;
          w?.reject(new Error(e?.type === "popup_closed" ? "The Google sign-in window was closed before finishing."
            : e?.type === "popup_failed_to_open" ? "Your browser blocked the Google sign-in window. Allow pop-ups for this page and try again."
            : "Google sign-in didn't finish."));
        },
      });
      tokenClientFor = id;
    }
    return new Promise((resolve, reject) => {
      waiter = { resolve, reject };
      tokenClient.requestAccessToken({ prompt });
    });
  }

  // Google access tokens last an hour and can only be renewed from a click.
  // When one expires, renew it quietly on the next click anywhere on the page.
  let reauthArmed = false;
  function armSilentReauth() {
    if (reauthArmed || !cfg().connected) return;
    reauthArmed = true;
    document.addEventListener("click", () => {
      reauthArmed = false;
      if (tokenValid()) return;
      requestToken("").then(() => sync(), () => setStatus());
    }, { once: true, capture: true });
  }

  // ---------- REST ----------
  async function api(path, { method = "GET", body, query } = {}) {
    if (!tokenValid()) throw authError();
    const url = new URL(API + path);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") url.searchParams.set(k, v);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token.value}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      token = null;
      localStorage.removeItem(TOKEN_KEY);
      throw authError();
    }
    if (!res.ok) {
      let msg = `Google Calendar answered ${res.status}.`;
      try { msg = (await res.json()).error?.message || msg; } catch { /* ignore */ }
      throw Object.assign(new Error(msg), { status: res.status });
    }
    return res.status === 204 ? null : res.json().catch(() => null);
  }
  const calPath = () => `/calendars/${encodeURIComponent(cfg().calendarId)}`;

  // ---------- Mapping: one Google event per job day ----------
  const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const COLOR = { hold1: "5", hold2: "6", confirmed: "10", invoiced: "9", paid: "8" };

  // Start and end for a job day: all-day if there's no call time,
  // a standard-length day if there's no wrap time.
  function timesFor(d) {
    if (!d.call) {
      return { start: { date: d.date, dateTime: null, timeZone: null }, end: { date: FC.addDays(d.date, 1), dateTime: null, timeZone: null } };
    }
    const hours = FC.dayHours(d) ?? FC.num(FC.state.rates.baseHours, 12);
    const end = new Date(new Date(`${d.date}T${d.call}:00`).getTime() + hours * 3600000);
    return {
      start: { dateTime: `${d.date}T${d.call}:00`, timeZone: TZ, date: null },
      end: { dateTime: `${FC.iso(end)}T${hhmm(end)}:00`, timeZone: TZ, date: null },
    };
  }

  function dayToEvent(job, d, index) {
    const st = FC.state;
    const hold = FC.isHold(job) ? `${FC.STATUS[job.status].toUpperCase()}: ` : "";
    const kind = FC.DAY_SHORT[d.type] ? ` (${FC.DAY_SHORT[d.type]})` : "";
    const lines = [
      job.client && `Client: ${job.client}`,
      `Status: ${FC.STATUS[job.status]}`,
      `Day ${index + 1} of ${job.days.length}: ${FC.DAY_TYPES[d.type]}${d.playback ? ", with playback system" : ""}`,
      `Fee for the job: ${FC.money(FC.jobCalc(job).total)}`,
    ];
    const contacts = job.contacts.filter((c) => c.name || c.phone).map((c) => `${c.role}: ${[c.name, c.phone].filter(Boolean).join(", ")}`);
    if (contacts.length) lines.push("", ...contacts);
    if (job.travel) lines.push("", "Travel and hotel", job.travel);
    if (job.tech) lines.push("", "Tech spec", job.tech);
    if (job.notes) lines.push("", job.notes);
    lines.push("", "Managed by Show Calendar. Edit the job there; only date and time changes made here are kept.");

    const lead = Math.round(FC.num(st.remind.callLead, 2) * 60);
    const alerts = [];
    if (d.call && lead > 0) alerts.push({ method: "popup", minutes: lead });
    if (d.call && index === 0 && st.remind.eve) alerts.push({ method: "popup", minutes: Math.max(lead + 60, 14 * 60) });
    return {
      summary: `${hold}${job.title}${kind}`,
      location: [job.venue, job.city].filter(Boolean).join(", "),
      description: lines.filter((l) => l !== false && l != null && l !== undefined).join("\n"),
      status: "confirmed",
      colorId: COLOR[job.status] || "10",
      reminders: d.call ? { useDefault: false, overrides: alerts } : { useDefault: true },
      extendedProperties: { private: { fcJob: job.id, fcDay: d.id } },
      ...timesFor(d),
    };
  }

  // Event start/end → local date and HH:MM (all-day events have no times)
  function eventTimes(ev) {
    if (ev.start.date) {
      return { date: ev.start.date, endDate: ev.end?.date ? FC.addDays(ev.end.date, -1) : ev.start.date, start: "", end: "" };
    }
    const s = new Date(ev.start.dateTime);
    const e = new Date(ev.end?.dateTime || ev.start.dateTime);
    return { date: FC.iso(s), endDate: FC.iso(e), start: hhmm(s), end: hhmm(e) };
  }

  // Does the event's timing equal what we would push for this day?
  function sameTimes(ev, d) {
    const mine = timesFor(d);
    if (ev.start.date || mine.start.date) return ev.start.date === mine.start.date && ev.end?.date === mine.end.date;
    const at = (x) => new Date(x).getTime();
    return at(ev.start.dateTime) === at(mine.start.dateTime) && at(ev.end?.dateTime) === at(mine.end.dateTime);
  }

  function findDay(eventId) {
    for (const job of FC.state.jobs) for (const day of job.days) if (day.gid === eventId) return { job, day };
    return null;
  }

  // Apply one event from Google. Returns true if anything visible changed.
  function applyRemote(ev) {
    const c = cfg();
    if (c.deleted.includes(ev.id)) return false;
    const hit = findDay(ev.id);

    if (ev.status === "cancelled") {
      const changed = !!c.events[ev.id];
      delete c.events[ev.id];
      // Deleting a job's event in Google never deletes the job here: it is put back on the next sync.
      if (hit && !hit.job.gDirty) { hit.day.gid = ""; hit.job.gDirty = 1; }
      return changed;
    }
    if (!ev.start) return false;
    const t = eventTimes(ev);

    if (hit) {
      delete c.events[ev.id];
      if (hit.job.gDirty || sameTimes(ev, hit.day)) return false; // unsynced local edits win
      const taken = hit.job.days.some((d) => d !== hit.day && d.date === t.date);
      if (taken) { hit.job.gDirty = 1; return false; } // would double up a date: push ours back
      Object.assign(hit.day, { date: t.date, call: t.start, wrap: t.start ? t.end : "" });
      hit.job.days.sort((a, b) => a.date.localeCompare(b.date));
      FC.toast("Updated from Google Calendar", `${hit.job.title} moved to ${t.date}${t.start ? `, ${t.start}` : ""}.`, hit.job.id);
      return true;
    }

    // A leftover event from a job this browser doesn't know: leave it alone
    if (ev.extendedProperties?.private?.fcJob) return false;

    // Any other event: show as a grey block
    const next = { id: ev.id, title: ev.summary || "Busy", date: t.date, endDate: t.endDate, start: t.start, end: t.end, link: ev.htmlLink || "" };
    const changed = JSON.stringify(c.events[ev.id]) !== JSON.stringify(next);
    c.events[ev.id] = next;
    return changed;
  }

  // ---------- Sync ----------
  async function pushPending() {
    const c = cfg();
    let changed = false;
    while (c.deleted.length) {
      const id = c.deleted[0];
      try { await api(`${calPath()}/events/${encodeURIComponent(id)}`, { method: "DELETE" }); }
      catch (e) { if (![404, 410].includes(e.status)) throw e; }
      c.deleted.shift();
      FC.save();
    }
    for (const job of FC.state.jobs.filter((j) => j.gDirty)) {
      const rev = job.gDirty;
      const days = [...job.days].sort((a, b) => a.date.localeCompare(b.date));
      for (const [i, d] of days.entries()) {
        const body = dayToEvent(job, d, i);
        let ev = null;
        if (d.gid) {
          try { ev = await api(`${calPath()}/events/${encodeURIComponent(d.gid)}`, { method: "PATCH", body }); }
          catch (e) { if (![404, 410].includes(e.status)) throw e; }
        }
        if (!ev) ev = await api(`${calPath()}/events`, { method: "POST", body });
        // Deleted or removed while we were saving it
        const live = FC.state.jobs.includes(job) && job.days.find((x) => x.id === d.id);
        if (!live) { c.deleted.push(ev.id); continue; }
        live.gid = ev.id;
        delete c.events[ev.id];
        FC.save();
      }
      if (job.gDirty === rev) job.gDirty = 0; // edited again meanwhile? push again next round
      else again = true;
      changed = true;
      FC.save();
    }
    return changed;
  }

  async function pull() {
    const c = cfg();
    let full = !c.syncToken, pageToken = "", changed = false;
    for (;;) {
      const query = { singleEvents: "true", showDeleted: "true", maxResults: "250", pageToken };
      if (full) {
        const now = new Date();
        query.timeMin = new Date(now.getFullYear(), now.getMonth() - 3, 1).toISOString();
        query.timeMax = new Date(now.getFullYear() + 1, now.getMonth() + 1, 1).toISOString();
      } else {
        query.syncToken = c.syncToken;
      }
      let data;
      try {
        data = await api(`${calPath()}/events`, { query });
      } catch (e) {
        if (e.status === 410 && !full) {
          // Sync token expired: start over with a full sync
          c.syncToken = ""; c.events = {}; full = true; pageToken = ""; changed = true;
          continue;
        }
        throw e;
      }
      for (const ev of data.items || []) changed = applyRemote(ev) || changed;
      if (data.nextPageToken) { pageToken = data.nextPageToken; continue; }
      if (data.nextSyncToken) c.syncToken = data.nextSyncToken;
      return changed;
    }
  }

  let syncing = false, again = false, lastError = "";
  async function sync() {
    const c = cfg();
    if (!c.connected) return;
    if (syncing) { again = true; return; }
    if (!tokenValid()) { setStatus(); armSilentReauth(); return; }
    syncing = true;
    setStatus();
    let changed = false;
    try {
      changed = await pushPending();
      changed = (await pull()) || changed;
      c.lastSync = Date.now();
      lastError = "";
    } catch (e) {
      if (e.auth) armSilentReauth();
      else lastError = e.message || "Couldn't reach Google Calendar.";
    } finally {
      syncing = false;
      FC.save();
      if (changed) FC.render();
      setStatus();
      // A remote change we refused (see applyRemote) leaves a job dirty: push it back
      if (!lastError && tokenValid() && FC.state.jobs.some((j) => j.gDirty)) again = true;
      if (again) { again = false; setTimeout(sync, 300); }
    }
  }

  let debounce = 0;
  function schedule() {
    setStatus();
    clearTimeout(debounce);
    debounce = setTimeout(sync, 600);
  }

  // ---------- Status / panel ----------
  function ago(ms) {
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 45) return "just now";
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function setStatus() {
    const c = cfg();
    const el = $("#gcalStatus"), btn = $("#gcalAction");
    el.className = "panel-status";
    btn.hidden = false;
    if (!c.connected) {
      el.textContent = "Not connected. Connect to get job days and call alerts in Google Calendar on your phone.";
      btn.textContent = "Connect Google Calendar";
      return;
    }
    const where = c.calendarName || (c.calendarId === "primary" ? "your main calendar" : c.calendarId);
    const pending = FC.state.jobs.filter((j) => j.gDirty).length + c.deleted.length;
    if (!tokenValid()) {
      el.classList.add("bad");
      el.textContent = "Google sign-in expired. Click anywhere on the page or below to keep syncing.";
      btn.textContent = "Sign in again";
    } else if (syncing) {
      el.classList.add("busy");
      el.textContent = `Syncing with ${where}…`;
      btn.hidden = true;
    } else if (lastError) {
      el.classList.add("bad");
      el.textContent = `${lastError} Retrying every 30 seconds.`;
      btn.textContent = "Sync now";
    } else {
      el.classList.add(pending ? "busy" : "ok");
      el.textContent = pending
        ? `${pending} change${pending > 1 ? "s" : ""} waiting to sync with ${where}.`
        : `Synced with ${where} ${c.lastSync ? ago(c.lastSync) : ""}.`;
      btn.textContent = "Sync now";
    }
  }

  async function connect() {
    const c = cfg();
    if (!c.clientId) { openSettings(); return; }
    try {
      await requestToken(c.connected ? "" : "consent");
      c.connected = true;
      lastError = "";
      FC.save();
      // Push every job that isn't in Google yet
      FC.state.jobs.forEach((j) => { if (j.days.some((d) => !d.gid)) j.gDirty = (j.gDirty || 0) + 1; });
      await sync();
    } catch (e) {
      lastError = e.message;
      setStatus();
      if (!c.connected) alert(e.message);
    }
  }

  $("#gcalAction").addEventListener("click", () => {
    if (!cfg().connected || !tokenValid()) connect();
    else sync();
  });

  // ---------- Settings dialog ----------
  const dlg = $("#gcalDialog");
  const form = $("#gcalForm");

  async function loadCalendars() {
    const field = $("#gcalCalendarField"), sel = $("#gcalCalendar");
    const c = cfg();
    if (!c.connected || !tokenValid()) { field.hidden = true; return; }
    try {
      const data = await api("/users/me/calendarList", { query: { minAccessRole: "writer", maxResults: "250" } });
      const cals = data.items || [];
      sel.innerHTML = cals.map((k) => `<option value="${k.id.replace(/"/g, "&quot;")}">${(k.summaryOverride || k.summary || k.id).replace(/</g, "&lt;")}${k.primary ? " (main)" : ""}</option>`).join("");
      const current = c.calendarId === "primary" ? cals.find((k) => k.primary)?.id : c.calendarId;
      sel.value = current || cals[0]?.id || "";
      sel.dataset.primary = cals.find((k) => k.primary)?.id || "";
      field.hidden = !cals.length;
    } catch {
      field.hidden = true;
    }
  }

  function openSettings() {
    const c = cfg();
    form.elements.clientId.value = c.clientId;
    $("#gcalOrigin").textContent = location.protocol === "file:" ? "the web address you'll open this page from" : location.origin;
    $("#gcalFileWarn").hidden = location.protocol !== "file:";
    $("#gcalDisconnect").hidden = !c.connected;
    $("#gcalSave").textContent = c.connected ? "Save" : "Save and connect";
    form.querySelector("details").open = !c.clientId;
    $("#gcalCalendarField").hidden = true;
    loadCalendars();
    dlg.showModal();
  }
  $("#gcalSettingsBtn").addEventListener("click", openSettings);

  // Move this app's events to another calendar
  async function switchCalendar(newId, newName) {
    const c = cfg();
    const from = c.calendarId;
    const fromPath = calPath();
    for (const job of FC.state.jobs) for (const d of job.days) {
      if (!d.gid) continue;
      try {
        await api(`${fromPath}/events/${encodeURIComponent(d.gid)}/move`, { method: "POST", query: { destination: newId } });
      } catch {
        d.gid = "";
        job.gDirty = (job.gDirty || 0) + 1;
      }
    }
    if (from !== newId) {
      c.calendarId = newId;
      c.calendarName = newName;
      c.syncToken = "";
      c.events = {};
      c.deleted = [];
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const c = cfg();
    const clientId = form.elements.clientId.value.trim();
    if (clientId && !/\.apps\.googleusercontent\.com$/.test(clientId)) {
      alert("That doesn't look like a client ID. It ends in .apps.googleusercontent.com.");
      return;
    }
    if (clientId !== c.clientId) {
      c.clientId = clientId;
      token = null;
      localStorage.removeItem(TOKEN_KEY);
    }
    const sel = $("#gcalCalendar");
    const field = $("#gcalCalendarField");
    dlg.close();
    if (!field.hidden && sel.value) {
      const chosen = sel.value === sel.dataset.primary ? "primary" : sel.value;
      const name = sel.selectedOptions[0]?.textContent.replace(" (main)", "") || "";
      if (chosen !== c.calendarId) {
        setStatus();
        await switchCalendar(chosen, name);
      } else {
        c.calendarName = name;
      }
    }
    FC.save();
    FC.render();
    if (!c.clientId) return setStatus();
    if (!c.connected || !tokenValid()) connect();
    else sync();
  });

  $("#gcalDisconnect").addEventListener("click", () => {
    if (!confirm("Stop syncing with Google Calendar? Job days already there stay there, and your jobs here stay here.")) return;
    const c = cfg();
    if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token.value, () => {});
    token = null;
    localStorage.removeItem(TOKEN_KEY);
    Object.assign(c, { connected: false, syncToken: "", events: {}, deleted: [], lastSync: 0 });
    lastError = "";
    FC.save();
    FC.render();
    setStatus();
    dlg.close();
  });

  // ---------- Live updates ----------
  setInterval(() => {
    if (document.visibilityState === "visible") sync();
    else setStatus();
  }, POLL_MS);
  setInterval(setStatus, 15000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); });
  window.addEventListener("focus", () => sync());
  window.addEventListener("online", () => sync());
  // Another tab signed in: reuse its token
  window.addEventListener("storage", (e) => {
    if (e.key === TOKEN_KEY) {
      try { token = JSON.parse(e.newValue); } catch { token = null; }
      setStatus();
    }
  });

  window.FCSync = { schedule, sync, loadGIS, openSettings };

  cfg();
  if (cfg().clientId) loadGIS().catch(() => {}); // preload so the sign-in pop-up opens straight from the click
  setStatus();
  sync();
})();
