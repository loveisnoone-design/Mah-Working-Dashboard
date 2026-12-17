// Keeps finished paperwork in the user's own Google Drive, filed as
// Show Calendar / <year> / <document number and job>.pdf
// Uses the same Google client ID as the calendar connection, with the narrow
// "drive.file" permission: the app can only see files it put there itself.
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

  // Save a document for a job. Saving the same document number again replaces the file instead of adding a copy.
  async function save(file, job, key) {
    const doc = job.doc, no = key || doc.no;
    const year = String(FC.parseISO(doc.issued).getFullYear());
    const fields = "fields=id,name,webViewLink";
    const before = doc.drive?.[no];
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

  window.FCDrive = { save, ready: () => !!clientId(), DriveError };
})();
