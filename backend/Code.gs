/**
 * Show Calendar: Google Drive helper.
 *
 * Runs in YOUR Google account as an Apps Script web app. The calendar app
 * sends it paperwork, job photos and a weekly backup, and it files them in
 * My Drive > Mah freelance app (layout at the bottom of this file). Nobody can use it without being signed in to
 * the calendar on one of its two devices: every request is checked first.
 *
 * Set up once:
 *   1. script.google.com > New project, replace everything with this file.
 *   2. Deploy > New deployment > Web app.
 *      Execute as: Me.   Who has access: Anyone.
 *      (Updating later: Deploy > Manage deployments > edit > New version.)
 *   3. Allow the permissions Google asks for, then copy the web app link
 *      (it ends in /exec) into the calendar: More > Google Drive.
 */
var CALENDAR_URL = 'https://prjxhjdcifyxdicypmoa.supabase.co';
var CALENDAR_KEY = 'sb_publishable_vmKNkshfweISEI49BQveLw_GuADzX4X'; // public key: access is limited by sign-in
var VERSION = 2;
var APP_NAME = 'Mah freelance app';
var ROOT_NAME = 'Show Calendar';
var KEEP_BACKUPS = 12;

function doPost(e) {
  var out;
  try {
    var p = JSON.parse(e.postData.contents);
    if (!allowed_(p.token)) out = { ok: false, error: 'unauthorized' };
    else if (p.action === 'ping') out = { ok: true, v: VERSION, folder: appRoot_().getUrl(), account: Session.getEffectiveUser().getEmail(), ready: !!root_() };
    else if (p.action === 'saveFile') out = saveFile_(p);
    else if (p.action === 'deleteFile') out = deleteFile_(p);
    else if (p.action === 'moveJob') out = withFolder_({ ok: true }, jobFolder_(p.job));
    else if (p.action === 'saveBackup') out = saveBackup_(p);
    else out = { ok: false, error: 'unknown action' };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  if (out) out.v = VERSION;
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput('Show Calendar Drive helper is running.');
}

// Only a device that currently holds one of the calendar's two places may use this.
function allowed_(token) {
  if (!token) return false;
  var res = UrlFetchApp.fetch(CALENDAR_URL + '/rest/v1/rpc/device_ok', {
    method: 'post', contentType: 'application/json', payload: '{}', muteHttpExceptions: true,
    headers: { apikey: CALENDAR_KEY, Authorization: 'Bearer ' + token },
  });
  return res.getResponseCode() === 200 && res.getContentText().trim() === 'true';
}

function known_(key) {
  var id = PropertiesService.getScriptProperties().getProperty(key);
  if (!id) return null;
  try { var f = DriveApp.getFolderById(id); return f.isTrashed() ? null : f; } catch (err) { return null; }
}

function childOf_(item, folder) {
  var parents = item.getParents();
  while (parents.hasNext()) if (parents.next().getId() === folder.getId()) return true;
  return false;
}

// My Drive > Mah freelance app
function appRoot_() {
  var folder = known_('APP_ID');
  if (!folder) {
    var found = DriveApp.getRootFolder().getFoldersByName(APP_NAME);
    folder = found.hasNext() ? found.next() : DriveApp.getRootFolder().createFolder(APP_NAME);
    PropertiesService.getScriptProperties().setProperty('APP_ID', folder.getId());
  }
  return folder;
}

// Mah freelance app > Show Calendar. A Show Calendar folder made by the first
// version of this script (directly in My Drive) is moved in, with its files.
function root_() {
  var app = appRoot_();
  var folder = known_('ROOT_ID');
  if (!folder) {
    var found = app.getFoldersByName(ROOT_NAME);
    if (found.hasNext()) folder = found.next();
    else {
      found = DriveApp.getRootFolder().getFoldersByName(ROOT_NAME);
      folder = found.hasNext() ? found.next() : app.createFolder(ROOT_NAME);
    }
    PropertiesService.getScriptProperties().setProperty('ROOT_ID', folder.getId());
  }
  if (!childOf_(folder, app)) folder.moveTo(app);
  return folder;
}

function clean_(name) {
  return String(name || 'Untitled').replace(/[\\/\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Untitled';
}

function sub_(folder, parts) {
  (parts || []).slice(0, 4).forEach(function (part) {
    var name = clean_(part);
    var found = folder.getFoldersByName(name);
    folder = found.hasNext() ? found.next() : folder.createFolder(name);
  });
  return folder;
}

// True when the file or folder sits somewhere under Mah freelance app.
function inApp_(item) {
  var appId = appRoot_().getId();
  var parents = item.getParents();
  for (var depth = 0; depth < 10 && parents.hasNext(); depth++) {
    var parent = parents.next();
    if (parent.getId() === appId) return true;
    parents = parent.getParents();
  }
  return false;
}

// The folder of one job, kept in the right place and under the right name:
//   open job:      Show Calendar / <year> / <job>
//   completed job: <year> / Complete event / <job>
function jobFolder_(job) {
  job = job || {};
  var name = clean_(job.name), year = clean_(job.year);
  var home = job.complete ? sub_(appRoot_(), [year, 'Complete event']) : sub_(root_(), [year]);
  var folder = null;
  if (job.folderId) {
    try { var x = DriveApp.getFolderById(job.folderId); if (!x.isTrashed() && inApp_(x)) folder = x; } catch (err) { /* removed: make it again */ }
  }
  if (!folder) {
    var found = home.getFoldersByName(name);
    return found.hasNext() ? found.next() : home.createFolder(name);
  }
  if (folder.getName() !== name) folder.setName(name);
  if (!childOf_(folder, home)) folder.moveTo(home);
  return folder;
}

function withFolder_(out, folder) {
  out.folderId = folder.getId();
  out.folderLink = folder.getUrl();
  return out;
}

function saveFile_(p) {
  if (!p.data) return { ok: false, error: 'no file' };
  var jobFolder = p.job ? jobFolder_(p.job) : null;
  var folder = jobFolder ? sub_(jobFolder, p.sub) : sub_(root_(), p.folder);
  var blob = Utilities.newBlob(Utilities.base64Decode(p.data), p.mime || 'application/pdf', clean_(p.name));
  var file = folder.createFile(blob);
  // Photos are shown inside the app, so anyone holding their link can view them
  if (p.share) file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  if (p.replace) {
    // Saving the same document again: the earlier copy goes to the bin
    try { var old = DriveApp.getFileById(p.replace); if (inApp_(old)) old.setTrashed(true); } catch (err) { /* already gone */ }
  }
  var out = { ok: true, id: file.getId(), name: file.getName(), link: file.getUrl() };
  return jobFolder ? withFolder_(out, jobFolder) : out;
}

function deleteFile_(p) {
  try { var file = DriveApp.getFileById(p.id); if (inApp_(file)) file.setTrashed(true); } catch (err) { /* already gone */ }
  return { ok: true };
}

function saveBackup_(p) {
  var folder = sub_(root_(), ['Backups']);
  var file = folder.createFile(clean_(p.name), String(p.text || ''), 'application/json');
  var all = [];
  var files = folder.getFiles();
  while (files.hasNext()) { var f = files.next(); all.push({ f: f, at: f.getDateCreated().getTime() }); }
  all.sort(function (a, b) { return b.at - a.at; });
  all.slice(KEEP_BACKUPS).forEach(function (x) { x.f.setTrashed(true); });
  return { ok: true, id: file.getId(), name: file.getName(), link: file.getUrl(), kept: Math.min(all.length, KEEP_BACKUPS) };
}

/*
 * Layout in Drive
 *
 * Mah freelance app/
 *   Show Calendar/
 *     <year>/<date and job name>/        open jobs
 *       Quotation/   Invoice/
 *       Complete report/Setup | Rehearsal | Day | Gears/   photos
 *     Backups/                            weekly backup, 12 newest
 *   <year>/Complete event/<date and job name>/   moved here when the job is completed
 */
