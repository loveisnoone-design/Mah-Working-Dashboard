// Sync across devices. One account, signed in on at most two devices.
// Jobs, rates, reminders, paperwork details and saved document versions stay
// the same everywhere, updating as you change them. Works offline too:
// changes made without signal are merged in when you are back online.
(() => {
  const FC = window.FC;
  const $ = (id) => document.getElementById(id);
  const URL = "https://prjxhjdcifyxdicypmoa.supabase.co";
  const KEY = "sb_publishable_vmKNkshfweISEI49BQveLw_GuADzX4X"; // public key: access is limited by sign-in
  const BASE_KEY = "show-calendar-cloud-base";
  const form = $("cloudForm"), statusEl = $("cloudStatus"), signedBox = $("cloudSigned");
  if (!FC || !form) return;
  if (!window.supabase) { setStatus("Sync is not available right now. Your jobs are safe on this device.", "bad"); return; }

  const db = window.supabase.createClient(URL, KEY);
  let user = null, placed = false, channel = null, timer = 0, running = false, again = false, lastSync = 0;

  // Compare by content, whatever order the fields are stored in
  const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(",")}]`
    : v && typeof v === "object" ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",")}}`
    : JSON.stringify(v ?? null);
  const same = (a, b) => canon(a) === canon(b);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  // Google Calendar's own sync bookkeeping belongs to each device; only the client ID is shared
  const forCloud = (st) => { const c = clone(st); c.gcal = { clientId: st.gcal?.clientId || "" }; return c; };
  const takeIn = (data) => FC.replaceState({ ...data, gcal: { ...(FC.state.gcal || {}), clientId: data.gcal?.clientId || FC.state.gcal?.clientId || "" } });
  const loadBase = () => { try { const b = JSON.parse(localStorage.getItem(BASE_KEY)); return b && user && b.uid === user.id ? b : null; } catch { return null; } };
  const saveBase = (rev, data) => { try { localStorage.setItem(BASE_KEY, JSON.stringify({ uid: user.id, rev, data })); } catch { /* storage full: next sync falls back to a safe merge */ } };

  function setStatus(text, kind = "") { statusEl.textContent = text; statusEl.className = `panel-status ${kind}`.trim(); }
  function showSigned() {
    form.hidden = !!user;
    signedBox.hidden = !user;
    if (user) $("cloudWho").textContent = `${user.user_metadata?.username || user.email}, on this ${deviceName().split(",")[0]}`;
  }
  const ago = () => { const s = Math.round((Date.now() - lastSync) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(lastSync).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };

  // What this device changed since the last sync wins; everything else follows the cloud.
  function merge(base, local, remote) {
    const out = clone(remote);
    for (const k of Object.keys(local)) {
      if (k === "jobs") continue;
      if (!base ? !(k in remote) : !same(local[k], base[k])) out[k] = clone(local[k]);
    }
    const baseJobs = new Map((base?.jobs || []).map((j) => [j.id, j]));
    const localIds = new Set((local.jobs || []).map((j) => j.id));
    let jobs = clone(remote.jobs || []);
    const at = new Map(jobs.map((j, i) => [j.id, i]));
    for (const j of local.jobs || []) {
      const b = baseJobs.get(j.id);
      if (b && same(b, j)) continue;                     // untouched here: keep the cloud copy
      if (at.has(j.id)) { if (base) jobs[at.get(j.id)] = clone(j); } // changed here (first sign-in: cloud copy wins)
      else if (!b) { at.set(j.id, jobs.length); jobs.push(clone(j)); } // new here
      else { at.set(j.id, jobs.length); jobs.push(clone(j)); }        // edited here, removed elsewhere: the edit wins
    }
    if (base) jobs = jobs.filter((j) => !(baseJobs.has(j.id) && !localIds.has(j.id))); // removed here
    out.jobs = jobs;
    return out;
  }

  async function sync() {
    if (!user || !placed) return;
    if (running) { again = true; return; }
    running = true;
    setStatus("Syncing", "busy");
    try {
      const { data: here, error: gone } = await db.rpc("device_touch", { p_device: deviceId });
      if (gone) throw gone;
      if (!here) { running = false; await leave("Signed out here because another device signed in. Your jobs stay on this device."); return; }
      for (let attempt = 0; attempt < 4; attempt++) {
        const { data: row, error } = await db.from("calendars").select("data, rev").eq("user_id", user.id).maybeSingle();
        if (error) throw error;
        const local = forCloud(FC.state);
        if (!row) {
          const { error: e2 } = await db.from("calendars").insert({ user_id: user.id, data: local, rev: 1 });
          if (e2) { if (e2.code === "23505") continue; throw e2; }
          saveBase(1, local);
          break;
        }
        const empty = !row.data || !Array.isArray(row.data.jobs);
        // Read the cloud copy the same way the app reads its own, so a field added by a newer version is not mistaken for an edit
        const remote = empty ? null : forCloud(FC.normalise(row.data));
        const merged = empty ? local : merge(loadBase()?.data, local, remote);
        let rev = row.rev;
        if (!same(merged, row.data)) {
          const { data: done, error: e3 } = await db.from("calendars").update({ data: merged, rev: row.rev + 1, updated_at: new Date().toISOString() })
            .eq("user_id", user.id).eq("rev", row.rev).select("rev");
          if (e3) throw e3;
          if (!done.length) continue; // another device saved first: read again and merge
          rev = row.rev + 1;
        }
        const mine = forCloud(FC.state);
        if (!same(merged, mine)) {
          // Edited while the sync was running: keep those edits on top and go round again to send them
          const now = same(local, mine) ? merged : merge(local, mine, merged);
          if (!same(now, merged)) again = true;
          takeIn(now);
          window.FCDrive?.refresh?.();
        }
        saveBase(rev, merged);
        break;
      }
      lastSync = Date.now();
      if (user) setStatus(`Up to date. Synced ${ago()}.`, "ok");
    } catch (err) {
      if (user) setStatus(navigator.onLine === false ? "Offline. Changes are kept here and sync when you are back online." : "Could not sync just now. Changes are kept here and it will try again.", "bad");
    } finally {
      running = false;
      if (again) { again = false; queue(300); }
    }
  }
  function queue(ms = 900) { clearTimeout(timer); if (user && placed) timer = setTimeout(sync, ms); }

  function listen() {
    if (channel) { db.removeChannel(channel); channel = null; }
    if (!user) return;
    channel = db.channel(`calendar-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "calendars", filter: `user_id=eq.${user.id}` }, (p) => {
        if ((p.new?.rev || 0) > (loadBase()?.rev || 0)) queue(100);
      })
      .subscribe();
  }

  // ---------- One account, two devices ----------
  const DEVICE_KEY = "show-calendar-device";
  let deviceId = localStorage.getItem(DEVICE_KEY);
  if (!deviceId) { deviceId = (crypto.randomUUID?.() || FC.uid() + FC.uid() + FC.uid()).replace(/-/g, "").slice(0, 32); localStorage.setItem(DEVICE_KEY, deviceId); }
  function deviceName() {
    const ua = navigator.userAgent;
    const kind = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android phone" : "Android tablet")
      : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows PC" : /Linux/.test(ua) ? "Linux computer" : "Device";
    const browser = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
    return `${kind}, ${browser}`;
  }
  const when = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 2 ? "in use now" : m < 60 ? `last used ${m} min ago` : m < 1440 ? `last used ${Math.round(m / 60)} hr ago` : `last used ${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`; };

  const dialog = $("deviceDialog");
  function chooseDevice(devices) {
    return new Promise((resolve) => {
      $("deviceList").innerHTML = devices.map((d) => `<button type="button" class="device-pick" data-kick="${d.id}"><b>${d.name.replace(/[<>&"]/g, "")}</b><span>${when(d.last_seen)}</span><em>Sign this one out</em></button>`).join("");
      const done = (v) => { dialog.removeEventListener("click", onClick); dialog.removeEventListener("cancel", onCancel); if (dialog.open) dialog.close(); resolve(v); };
      const onClick = (e) => { const b = e.target.closest("[data-kick]"); if (b) done(b.dataset.kick); else if (e.target.closest("[data-cancel]")) done(null); };
      const onCancel = (e) => { e.preventDefault(); done(null); };
      dialog.addEventListener("click", onClick); dialog.addEventListener("cancel", onCancel);
      dialog.showModal();
    });
  }

  async function leave(message) {
    placed = false;
    clearTimeout(timer);
    if (channel) { db.removeChannel(channel); channel = null; }
    await db.auth.signOut({ scope: "local" }).catch(() => {});
    localStorage.removeItem(BASE_KEY);
    user = null; showSigned();
    setStatus(message, "bad");
  }

  // Take one of the two places for this device, asking which device to sign out when both are taken
  async function place() {
    let kick = null;
    for (;;) {
      const { data, error } = await db.rpc("device_claim", { p_device: deviceId, p_name: deviceName(), p_kick: kick });
      if (error) { await leave(/not allowed/.test(error.message) ? "This account cannot use this calendar." : "Could not finish signing in. Try again."); return; }
      if (data.ok) break;
      setStatus("Two devices are already signed in.", "busy");
      kick = await chooseDevice(data.devices || []);
      if (!kick) { await leave("Not signed in on this device. The other two devices stay signed in."); return; }
    }
    placed = true;
    listen(); sync();
  }

  db.auth.onAuthStateChange((event, session) => {
    const next = session?.user || null;
    const changed = next?.id !== user?.id;
    user = next;
    showSigned();
    if (!user) { placed = false; clearTimeout(timer); if (!statusEl.classList.contains("bad")) setStatus("Not signed in. Jobs are kept on this device only."); if (channel) { db.removeChannel(channel); channel = null; } return; }
    if (changed) setTimeout(place, 0);
  });

  const MESSAGES = { invalid_credentials: "That username and password do not match. Check them and try again." };
  const explain = (err) => MESSAGES[err.code] || (navigator.onLine === false ? "You are offline. Connect and try again." : "Could not sign in just now. Try again.");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.elements.username.value.trim(), password = form.elements.password.value;
    if (!name || !password) { setStatus("Enter your username and password.", "bad"); return; }
    setStatus("Signing in", "busy");
    const email = name.includes("@") ? name : `${name.toLowerCase()}@show-calendar.invalid`;
    const res = await db.auth.signInWithPassword({ email, password });
    if (res.error) { setStatus(explain(res.error), "bad"); return; }
    form.elements.password.value = "";
  });
  $("cloudSignOut").addEventListener("click", async () => {
    placed = false;
    await db.rpc("device_release", { p_device: deviceId }).then(() => {}, () => {});
    await db.auth.signOut({ scope: "local" }).catch(() => {});
    localStorage.removeItem(BASE_KEY);
    statusEl.className = "panel-status";
    setStatus("Not signed in. Jobs are kept on this device only.");
    FC.toast("Signed out. Your jobs stay on this device.");
  });
  $("cloudNow").addEventListener("click", () => sync());

  addEventListener("online", () => queue(200));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) queue(200); });
  setInterval(() => { if (user && placed && !document.hidden) { if (Date.now() - lastSync > 60000) sync(); else if (statusEl.classList.contains("ok")) setStatus(`Up to date. Synced ${ago()}.`, "ok"); } }, 30000);

  const token = async () => (user && placed ? (await db.auth.getSession()).data.session?.access_token || null : null);
  window.FCCloud = { changed: () => queue(), sync, merge, token };
  showSigned();
  setStatus("Not signed in. Jobs are kept on this device only.");
})();
