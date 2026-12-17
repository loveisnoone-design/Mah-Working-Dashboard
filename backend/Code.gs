/**
 * Show Calendar: Google Drive helper.
 *
 * Runs in YOUR Google account as an Apps Script web app. The calendar app
 * sends it finished paperwork and a weekly backup, and it files them in
 * My Drive > Show Calendar. Nobody can use it without being signed in to
 * the calendar on one of its two devices: every request is checked first.
 *
 * Set up once:
 *   1. script.google.com > New project, replace everything with this file.
 *   2. Deploy > New deployment > Web app.
 *      Execute as: Me.   Who has access: Anyone.
 *   3. Allow the permissions Google asks for, then copy the web app link
 *      (it ends in /exec) into the calendar: More > Google Drive.
 */
var CALENDAR_URL = 'https://prjxhjdcifyxdicypmoa.supabase.co';
var CALENDAR_KEY = 'sb_publishable_vmKNkshfweISEI49BQveLw_GuADzX4X'; // public key: access is limited by sign-in
var ROOT_NAME = 'Show Calendar';
var KEEP_BACKUPS = 12;

function doPost(e) {
  var out;
  try {
    var p = JSON.parse(e.postData.contents);
    if (!allowed_(p.token)) out = { ok: false, error: 'unauthorized' };
    else if (p.action === 'ping') out = { ok: true, folder: root_().getUrl(), account: Session.getEffectiveUser().getEmail() };
    else if (p.action === 'saveFile') out = saveFile_(p);
    else if (p.action === 'saveBackup') out = saveBackup_(p);
    else out = { ok: false, error: 'unknown action' };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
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

function root_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('ROOT_ID');
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) { /* removed: make it again */ }
  }
  var found = DriveApp.getRootFolder().getFoldersByName(ROOT_NAME);
  var folder = found.hasNext() ? found.next() : DriveApp.getRootFolder().createFolder(ROOT_NAME);
  props.setProperty('ROOT_ID', folder.getId());
  return folder;
}

function clean_(name) {
  return String(name || 'Untitled').replace(/[\\/\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Untitled';
}

function path_(parts) {
  var folder = root_();
  (parts || []).slice(0, 4).forEach(function (part) {
    var name = clean_(part);
    var found = folder.getFoldersByName(name);
    folder = found.hasNext() ? found.next() : folder.createFolder(name);
  });
  return folder;
}

// True when the file sits somewhere under the Show Calendar folder.
function inRoot_(file) {
  var rootId = root_().getId();
  var parents = file.getParents();
  for (var depth = 0; depth < 6 && parents.hasNext(); depth++) {
    var parent = parents.next();
    if (parent.getId() === rootId) return true;
    parents = parent.getParents();
  }
  return false;
}

function saveFile_(p) {
  if (!p.data) return { ok: false, error: 'no file' };
  var blob = Utilities.newBlob(Utilities.base64Decode(p.data), p.mime || 'application/pdf', clean_(p.name));
  var file = path_(p.folder).createFile(blob);
  if (p.replace) {
    // Saving the same document again: the earlier copy goes to the bin
    try { var old = DriveApp.getFileById(p.replace); if (inRoot_(old)) old.setTrashed(true); } catch (err) { /* already gone */ }
  }
  return { ok: true, id: file.getId(), name: file.getName(), link: file.getUrl() };
}

function saveBackup_(p) {
  var folder = path_(['Backups']);
  var file = folder.createFile(clean_(p.name), String(p.text || ''), 'application/json');
  var all = [];
  var files = folder.getFiles();
  while (files.hasNext()) { var f = files.next(); all.push({ f: f, at: f.getDateCreated().getTime() }); }
  all.sort(function (a, b) { return b.at - a.at; });
  all.slice(KEEP_BACKUPS).forEach(function (x) { x.f.setTrashed(true); });
  return { ok: true, id: file.getId(), name: file.getName(), link: file.getUrl(), kept: Math.min(all.length, KEEP_BACKUPS) };
}
