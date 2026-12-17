// Keeps finished paperwork in the user's own Google Drive, filed as
// Show Calendar / <year> / <document number and job>.pdf, plus a weekly backup.
// The usual way is the Drive link: a small Apps Script (backend/Code.gs) that
// runs in the owner's Google account, so no device has to sign in to Google.
// Without a link it falls back to signing in with a Google client ID.
(() => {
  "use strict";
  const FC = window.FC;
  const SCOPE = "https://www.googleapis.com/auth/drive.file";
  const TOKEN_KEY = "show-calendar-drive-token";
  const FOLDER_KEY = "show-calendar-drive-folders";
  const API = "https://www.googleapis.com/drive/v3/files";
  const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
  const FOLDER = "application/vnd.google-apps.folder";
  if (!FC) return;

  const clientId = () => FC.state.gcal?.clientId || "";
  let token = null, tokenClient = null, tokenClientFor = "", waiter = null;
  try { const t = JSON.parse(localStorage.getItem(TOKEN_KEY)); if (t && t.exp > Date.now() + 60000) token = t; } catch { /* sign in again */ }

  class DriveError extends Error { constructor(message, code) { super(message); this.code = code; } }

  async function getToken() {
    if (token && token.exp > Date.now() + 60000) return token.value;
    const id = clientId();
    if (!id) throw new DriveError("Google is not set up yet.", "setup");
    await window.FCSync.loadGIS();
    if (!tokenClient || tokenClientFor !== id) {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: id, scope: SCOPE,
        callback: (r) => {
          const w = waiter; waiter = null;
          if (r.error) return w?.reject(new DriveError(r.error === "access_denied" ? "Google Drive access was not allowed." : `Google sign-in failed (${r.error}).`, "auth"));
          token = { value: r.access_token, exp: Date.now() + Number(r.expires_in || 3600) * 1000 };
          localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
          w?.resolve(token.value);
        },
        error_callback: (e) => {
          const w = waiter; waiter = null;
          w?.reject(new DriveError(e?.type === "popup_failed_to_open" ? "Your browser blocked the Google sign-in window. Allow pop-ups for this page and try again." : "The Google sign-in window was closed before finishing.", "auth"));
        },
      });
      tokenClientFor = id;
    }
    return new Promise((resolve, reject) => { waiter = { resolve, reject }; tokenClient.requestAccessToken({ prompt: "" }); });
  }

  async function call(url, options = {}) {
    const res = await fetch(url, { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${await getToken()}` } });
    if (res.status === 401) { token = null; localStorage.removeItem(TOKEN_KEY); throw new DriveError("Google asked you to sign in again. Tap Save to Drive once more.", "auth"); }
    if (res.status === 403) {
      const text = await res.text();
      throw new DriveError(/has not been used|is disabled|accessNotConfigured/i.test(text) ? "Google Drive API is not switched on for your Google project yet. Open Google settings in the app for the steps." : "Google Drive refused the request.", "api");
    }
    if (!res.ok) { const err = new DriveError(`Google Drive answered with an error (${res.status}).`, "http"); err.status = res.status; throw err; }
    return res.json();
  }

  const folders = () => { try { return JSON.parse(localStorage.getItem(FOLDER_KEY)) || {}; } catch { return {}; } };
  async function folderId(name, parent) {
    const key = `${parent || "root"}/${name}`;
    const known = folders();
    if (known[key]) {
      try { const f = await call(`${API}/${known[key]}?fields=id,trashed`); if (!f.trashed) return f.id; } catch (e) { if (e.code !== "http") throw e; }
    }
    const q = `name = '${name.replace(/['\\]/g, "\\$&")}' and mimeType = '${FOLDER}' and trashed = false and '${parent || "root"}' in parents`;
    const found = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`);
    const id = found.files?.[0]?.id || (await call(`${API}?fields=id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
    })).id;
    localStorage.setItem(FOLDER_KEY, JSON.stringify({ ...folders(), [key]: id }));
    return id;
  }

  function multipart(meta, file) {
    const boundary = "showcal" + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${file.type}\r\n\r\n`,
      file, `\r\n--${boundary}--`,
    ]);
    return { body, headers: { "Content-Type": `multipart/related; boundary=${boundary}` } };
  }

  // ---------- Drive link (Apps Script in the owner's Google account) ----------
  const link = () => FC.state.drive?.url || "";
  const LINK_OK = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  async function script(payload, url = link()) {
    const token = await window.FCCloud?.token?.();
    if (!token) throw new DriveError("Sign in under Sync across devices first. Google Drive only accepts a signed-in device.", "signin");
    let out, res;
    try { res = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ ...payload, token }) }); }
    catch {
      // Google answers a private or unauthorised script with a sign-in page, which the browser blocks
      throw new DriveError(navigator.onLine === false ? "You are offline. Connect and try again."
        : "Google did not let this page use the link. In Apps Script choose Deploy, Manage deployments, edit, and set Who has access to Anyone (not \"Anyone with Google account\"), then deploy a new version. Check: the link opened in a new tab should say \"Show Calendar Drive helper is running.\"", "link");
    }
    try { out = await res.json(); }
    catch { throw new DriveError("The link answered, but not as the Show Calendar script. Paste the whole script again, save, and deploy a new version.", "link"); }
    if (out?.v) noteVersion(out.v);
    if (!out?.ok) throw new DriveError(out?.error === "unauthorized" ? "Google Drive did not accept this device. Sign in again under Sync across devices." : "Google Drive could not save this. Try again.", "script");
    return out;
  }
  // The script in the owner's Google account has to be recent enough for job folders and photos
  const NEED = 2;
  const UPDATE = "Your Drive script needs updating. Under Google Drive, copy the script again, paste it over the old one in Apps Script, then Deploy, Manage deployments, edit, New version.";
  function noteVersion(v) { if (FC.state.drive?.url && FC.state.drive.v !== v) { FC.state.drive = { ...FC.state.drive, v }; FC.save(); refresh(); } }
  async function current() {
    if ((FC.state.drive?.v || 1) >= NEED) return;
    await script({ action: "ping" }).catch(() => {});
    if ((FC.state.drive?.v || 1) < NEED) throw new DriveError(UPDATE, "update");
  }
  // Where a job's folder belongs: named by first day and title, filed by year
  function jobRef(job) {
    const first = [...(job.days || [])].map((d) => d.date).filter(Boolean).sort()[0] || FC.iso(new Date());
    return { folderId: job.gdrive?.id || "", name: `${first} ${job.title || "Untitled"}`, year: first.slice(0, 4), complete: !!job.completedAt };
  }
  function noteFolder(job, out, ref) {
    const j = live(job);
    if (out.folderId) j.gdrive = { id: out.folderId, link: out.folderLink, complete: ref.complete, name: ref.name };
    return j;
  }
  async function jobFile(job, sub, blob, name, opts = {}) {
    await current();
    const ref = jobRef(job);
    const out = await script({ action: "saveFile", name, job: ref, sub, mime: blob.type || "application/octet-stream", data: await toBase64(blob), ...opts });
    noteFolder(job, out, ref);
    return out;
  }
  async function removeFile(id) { await script({ action: "deleteFile", id }); }
  // Put the job's folder where it belongs now (completed or open, current name)
  async function moveJob(job) {
    await current();
    const ref = jobRef(job);
    const out = await script({ action: "moveJob", job: ref });
    noteFolder(job, out, ref); FC.save();
    return out;
  }
  // Folders that are not where the job now belongs (completed offline, renamed, or changed on the other device)
  let tidying = false;
  async function tidy() {
    if (!link() || tidying || (FC.state.drive?.v || 1) < NEED || !(await window.FCCloud?.token?.())) return;
    tidying = true;
    try {
      for (const job of FC.state.jobs) {
        const g = job.gdrive; if (!g?.id) continue;
        const ref = jobRef(job);
        if (!!g.complete !== ref.complete || (g.name && g.name !== ref.name)) await moveJob(job);
      }
    } catch { /* tried again later */ } finally { tidying = false; }
  }

  const toBase64 = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(",")[1]); r.onerror = reject; r.readAsDataURL(blob); });

  async function connect(url) {
    url = url.trim();
    if (!LINK_OK.test(url)) throw new DriveError("That is not a Drive link. It starts with https://script.google.com/macros/s/ and ends with /exec.", "link");
    const out = await script({ action: "ping" }, url);
    FC.state.drive = { ...(FC.state.drive || {}), url, folder: out.folder, account: out.account || "", v: out.v || 1 };
    FC.save();
  }
  function disconnect() { const d = FC.state.drive || {}; FC.state.drive = { backupAt: d.backupAt || 0 }; FC.save(); }

  const WEEK = 7 * 864e5;
  let backingUp = false;
  async function backup(force) {
    if (!link() || backingUp) return null;
    if (!force && Date.now() - (FC.state.drive.backupAt || 0) < WEEK) return null;
    if (!(await window.FCCloud?.token?.())) { if (force) throw new DriveError("Sign in under Sync across devices first.", "signin"); return null; }
    backingUp = true;
    try {
      const out = await script({ action: "saveBackup", name: `show-calendar-backup-${FC.iso(new Date())}.json`, text: JSON.stringify(FC.state, null, 1) });
      FC.state.drive = { ...FC.state.drive, backupAt: Date.now() };
      FC.save();
      return out;
    } finally { backingUp = false; }
  }

  // Save a document for a job. Saving the same document number again replaces the file instead of adding a copy.
  async function save(file, job, key) {
    const doc = job.doc, no = key || doc.no;
    const year = String(FC.parseISO(doc.issued).getFullYear());
    const fields = "fields=id,name,webViewLink";
    const before = doc.drive?.[no];
    if (link()) {
      const out = await jobFile(job, [doc.kind === "invoice" ? "Invoice" : "Quotation"], file, file.name, { replace: before?.id || "" });
      live(job).doc.drive ||= {};
      const rec = live(job).doc.drive[no] = { id: out.id, name: out.name, link: out.link, at: new Date().toISOString(), kind: doc.kind };
      FC.save();
      return rec;
    }
    let saved = null;
    if (before?.id) {
      try { saved = await call(`${UPLOAD}/${before.id}?uploadType=multipart&${fields}`, { method: "PATCH", ...multipart({ name: file.name }, file) }); }
      catch (e) { if (e.code !== "http" || e.status !== 404) throw e; } // removed from Drive: file it afresh
    }
    if (!saved) {
      const parent = await folderId(year, await folderId("Show Calendar"));
      saved = await call(`${UPLOAD}?uploadType=multipart&${fields}`, { method: "POST", ...multipart({ name: file.name, parents: [parent] }, file) });
    }
    doc.drive ||= {};
    doc.drive[no] = { id: saved.id, name: saved.name, link: saved.webViewLink, at: new Date().toISOString(), kind: doc.kind };
    FC.save();
    return doc.drive[no];
  }

  // The job may have been replaced by a sync while the upload was running
  function live(job) { return FC.state.jobs.find((j) => j.id === job.id) || job; }

  // ---------- Panel ----------
  const $ = (id) => document.getElementById(id);
  const form = $("driveForm"), statusEl = $("driveStatus");
  const setStatus = (text, kind = "") => { if (statusEl) { statusEl.textContent = text; statusEl.className = `panel-status ${kind}`.trim(); } };
  function refresh() {
    if (!form) return;
    const d = FC.state.drive || {};
    form.hidden = !!d.url; $("driveOn").hidden = !d.url;
    if (d.url) {
      $("driveOpen").href = d.folder || "https://drive.google.com/";
      if ((d.v || 1) < NEED) { if (!statusEl.classList.contains("busy")) setStatus(UPDATE, "bad"); $("driveUpdate").hidden = false; return; }
      $("driveUpdate").hidden = true;
      if (statusEl.textContent === UPDATE) statusEl.className = "panel-status";
      const last = d.backupAt ? `Last backup ${new Date(d.backupAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}.` : "First backup runs shortly.";
      if (!statusEl.classList.contains("busy") && !statusEl.classList.contains("bad")) setStatus(`Connected${d.account ? ` to ${d.account}` : ""}. Paperwork, job photos and a weekly backup go to Mah freelance app in Drive. ${last}`, "ok");
    } else if (!statusEl.classList.contains("bad")) setStatus("Not connected. Paperwork stays on your devices.");
  }
  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      setStatus("Checking the link", "busy");
      try { await connect(form.elements.url.value); statusEl.className = "panel-status"; form.reset(); refresh(); FC.toast("Google Drive connected."); backup().then(refresh, () => {}); }
      catch (err) { setStatus(err.code ? err.message : "Could not connect. Try again.", "bad"); }
    });
    $("driveBackup").addEventListener("click", async () => {
      setStatus("Backing up", "busy");
      try { await backup(true); statusEl.className = "panel-status"; refresh(); FC.toast("Backup saved in Drive: Show Calendar / Backups"); }
      catch (err) { setStatus(err.code ? err.message : "Could not back up. Try again.", "bad"); }
    });
    $("driveOff").addEventListener("click", () => { disconnect(); statusEl.className = "panel-status"; refresh(); FC.toast("Google Drive disconnected. Files already in Drive stay there."); });
    const copyScript = async () => {
      try { const text = await (await fetch("backend/Code.gs", { cache: "no-store" })).text(); await navigator.clipboard.writeText(text); FC.toast("Script copied. Paste it into your new Apps Script project."); }
      catch { FC.toast("Could not copy here. Open backend/Code.gs in the repository and copy it from there."); }
    };
    $("driveCopy").addEventListener("click", copyScript);
    $("driveCopy2").addEventListener("click", copyScript);
    $("driveCheck").addEventListener("click", async () => {
      setStatus("Checking", "busy");
      await script({ action: "ping" }).catch(() => {});
      statusEl.className = "panel-status"; refresh();
      if ((FC.state.drive?.v || 1) >= NEED) FC.toast("Drive script is up to date.");
    });
    refresh();
    setTimeout(() => backup().then(refresh, () => {}), 20000);
    setTimeout(async () => { if (link() && await window.FCCloud?.token?.()) { await script({ action: "ping" }).catch(() => {}); tidy(); } }, 8000);
    setInterval(tidy, 10 * 60000);
    setInterval(() => backup().then(refresh, () => {}), 6 * 36e5);
  }

  window.FCDrive = { save, ready: () => !!link() || !!clientId(), linked: () => !!link(), jobFile, removeFile, moveJob, tidy, connect, disconnect, backup, refresh, DriveError };
})();
