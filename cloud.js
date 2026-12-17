// Sync across devices. Sign in once on each device and jobs, rates and
// reminders stay the same everywhere, updating as you change them.
// Works offline too: changes made without signal are merged in when you are
// back online. Your paperwork details (bank, tax ID) stay on each device.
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
  let user = null, channel = null, timer = 0, running = false, again = false, lastSync = 0;

  // Compare by content, whatever order the fields are stored in
  const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(",")}]`
    : v && typeof v === "object" ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",")}}`
    : JSON.stringify(v ?? null);
  const same = (a, b) => canon(a) === canon(b);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const loadBase = () => { try { const b = JSON.parse(localStorage.getItem(BASE_KEY)); return b && user && b.uid === user.id ? b : null; } catch { return null; } };
  const saveBase = (rev, data) => { try { localStorage.setItem(BASE_KEY, JSON.stringify({ uid: user.id, rev, data })); } catch { /* storage full: next sync falls back to a safe merge */ } };

  function setStatus(text, kind = "") { statusEl.textContent = text; statusEl.className = `panel-status ${kind}`.trim(); }
  function showSigned() {
    form.hidden = !!user;
    signedBox.hidden = !user;
    if (user) $("cloudWho").textContent = user.email;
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
    if (!user) return;
    if (running) { again = true; return; }
    running = true;
    setStatus("Syncing", "busy");
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const { data: row, error } = await db.from("calendars").select("data, rev").eq("user_id", user.id).maybeSingle();
        if (error) throw error;
        const local = clone(FC.state);
        if (!row) {
          const { error: e2 } = await db.from("calendars").insert({ user_id: user.id, data: local, rev: 1 });
          if (e2) { if (e2.code === "23505") continue; throw e2; }
          saveBase(1, local);
          break;
        }
        const empty = !row.data || !Array.isArray(row.data.jobs);
        const merged = empty ? local : merge(loadBase()?.data, local, row.data);
        let rev = row.rev;
        if (!same(merged, row.data)) {
          const { data: done, error: e3 } = await db.from("calendars").update({ data: merged, rev: row.rev + 1, updated_at: new Date().toISOString() })
            .eq("user_id", user.id).eq("rev", row.rev).select("rev");
          if (e3) throw e3;
          if (!done.length) continue; // another device saved first: read again and merge
          rev = row.rev + 1;
        }
        if (!same(merged, FC.state)) {
          // Edited while the sync was running: keep those edits on top and go round again to send them
          const now = same(local, FC.state) ? merged : merge(local, clone(FC.state), merged);
          if (!same(now, merged)) again = true;
          FC.replaceState(now);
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
  function queue(ms = 900) { clearTimeout(timer); if (user) timer = setTimeout(sync, ms); }

  function listen() {
    if (channel) { db.removeChannel(channel); channel = null; }
    if (!user) return;
    channel = db.channel(`calendar-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "calendars", filter: `user_id=eq.${user.id}` }, (p) => {
        if ((p.new?.rev || 0) > (loadBase()?.rev || 0)) queue(100);
      })
      .subscribe();
  }

  db.auth.onAuthStateChange((event, session) => {
    const next = session?.user || null;
    const changed = next?.id !== user?.id;
    user = next;
    showSigned();
    if (!user) { clearTimeout(timer); setStatus("Not signed in. Jobs are kept on this device only."); if (channel) { db.removeChannel(channel); channel = null; } return; }
    if (changed) { setTimeout(() => { listen(); sync(); }, 0); }
  });

  const MESSAGES = {
    invalid_credentials: "That email and password do not match. Check them and try again.",
    email_not_confirmed: "Confirm your email first: open the message we sent and tap the link, then sign in here.",
    user_already_exists: "There is already an account for that email. Use Sign in instead.",
    weak_password: "Choose a longer password, at least 8 characters.",
    over_email_send_rate_limit: "Too many emails were sent. Wait a few minutes and try again.",
    signup_disabled: "New accounts are switched off for this calendar.",
  };
  const explain = (err) => MESSAGES[err.code] || (navigator.onLine === false ? "You are offline. Connect and try again." : err.message || "That did not work. Try again.");

  async function submit(kind) {
    const email = form.elements.email.value.trim(), password = form.elements.password.value;
    if (!email || !password) { setStatus("Enter your email and a password.", "bad"); return; }
    if (kind === "up" && password.length < 8) { setStatus(MESSAGES.weak_password, "bad"); return; }
    setStatus(kind === "up" ? "Creating your account" : "Signing in", "busy");
    const res = kind === "up"
      ? await db.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } })
      : await db.auth.signInWithPassword({ email, password });
    if (res.error) { setStatus(explain(res.error), "bad"); return; }
    form.elements.password.value = "";
    if (kind === "up" && !res.data.session) setStatus("Account created. Open the email we sent, tap the confirmation link, then sign in here.", "ok");
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); submit("in"); });
  $("cloudSignUp").addEventListener("click", () => submit("up"));
  $("cloudSignOut").addEventListener("click", async () => {
    await db.auth.signOut();
    localStorage.removeItem(BASE_KEY);
    FC.toast("Signed out. Your jobs stay on this device.");
  });
  $("cloudNow").addEventListener("click", () => sync());

  addEventListener("online", () => queue(200));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) queue(200); });
  setInterval(() => { if (user && !document.hidden) { if (Date.now() - lastSync > 60000) sync(); else if (statusEl.classList.contains("ok")) setStatus(`Up to date. Synced ${ago()}.`, "ok"); } }, 30000);

  window.FCCloud = { changed: () => queue(), sync, merge };
  showSigned();
  setStatus("Not signed in. Jobs are kept on this device only.");
})();
