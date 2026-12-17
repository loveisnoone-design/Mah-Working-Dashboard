// Complete report: notes and photos as proof of work, under four headings,
// then "Complete job". Photos are filed in the job's folder in Google Drive,
// and completing moves that folder to <year> / Complete event.
(() => {
  "use strict";
  const FC = window.FC;
  const $ = (id) => document.getElementById(id);
  const dialog = $("reportDialog");
  if (!FC || !dialog) return;
  const SECTIONS = { setup: "Setup", rehearsal: "Rehearsal", day: "Day", gears: "Gears" };
  const HINTS = { setup: "Load-in, rigging, signal flow, anything changed on site", rehearsal: "Run-through, cues, problems found and fixed", day: "Show day: how it ran, timings, incidents", gears: "Equipment used, serials, faults, what to bring next time" };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const status = $("reportStatus"), body = $("reportBody"), picker = $("reportFile");
  let jobId = null, target = null, busy = 0;

  const job = () => FC.state.jobs.find((j) => j.id === jobId);
  function report(j) {
    j.report ||= {};
    for (const k of Object.keys(SECTIONS)) { j.report[k] ||= { note: "", photos: [] }; j.report[k].photos ||= []; }
    return j.report;
  }
  const thumb = (p) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(p.id)}&sz=w400`;
  const driveOn = () => !!window.FCDrive?.linked();

  function render() {
    const j = job(); if (!j) return close();
    const r = report(j), done = !!j.completedAt;
    $("reportTitle").textContent = done ? "Complete report" : "Complete job";
    $("reportSub").textContent = `${j.title}${j.client ? `, ${j.client}` : ""}${done ? `. Completed ${new Date(j.completedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.` : ""}`;
    body.innerHTML = (driveOn() ? "" : `<p class="report-hint">Photos are kept in Google Drive. Connect it under More, Google Drive, to add photos. Notes work without it.</p>`)
      + Object.entries(SECTIONS).map(([k, label]) => `
      <section class="report-section" data-section="${k}">
        <h4>${label} <span>${r[k].photos.length ? `${r[k].photos.length} photo${r[k].photos.length > 1 ? "s" : ""}` : ""}</span></h4>
        <textarea data-note="${k}" rows="2" placeholder="${esc(HINTS[k])}" aria-label="${label} notes">${esc(r[k].note)}</textarea>
        <div class="report-photos">
          ${r[k].photos.map((p) => `<figure><a href="${esc(p.link)}" target="_blank" rel="noopener"><img src="${esc(thumb(p))}" alt="${esc(p.name)}" loading="lazy" /></a><button type="button" class="icon-btn small" data-remove="${esc(p.id)}" aria-label="Remove photo ${esc(p.name)}">×</button></figure>`).join("")}
          <button type="button" class="report-add" data-add="${k}"${driveOn() ? "" : " disabled"}>Add photos</button>
        </div>
      </section>`).join("");
    const btn = $("reportDone");
    btn.textContent = done ? "Reopen job" : "Complete job";
    btn.className = done ? "btn ghost" : "btn primary";
    const folder = $("reportFolder");
    folder.hidden = !j.gdrive?.link; if (j.gdrive?.link) folder.href = j.gdrive.link;
  }

  // Phone photos are large: keep the long side at 1920 and save as JPEG
  async function shrink(file) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas"); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
      if (blob) return blob;
    } catch { /* not something the browser can draw: send it as it is */ }
    return file;
  }

  async function addPhotos(section, files) {
    const list = [...files].filter((f) => f.type.startsWith("image/"));
    if (!list.length) return;
    busy++;
    let n = 0, failed = "";
    for (const file of list) {
      n++;
      status.textContent = `Saving photo ${n} of ${list.length} to Google Drive`;
      try {
        const j = job(); if (!j) break;
        const count = report(j)[section].photos.length + 1;
        const name = `${SECTIONS[section]} ${String(count).padStart(2, "0")} ${FC.iso(new Date())}.jpg`;
        const out = await window.FCDrive.jobFile(j, ["Complete report", SECTIONS[section]], await shrink(file), name, { share: true, mime: "image/jpeg" });
        const now = job(); if (!now) break;
        report(now)[section].photos.push({ id: out.id, name: out.name, link: out.link, at: new Date().toISOString() });
        FC.save();
        if (dialog.open) render();
      } catch (err) { failed = err.code ? err.message : "Could not save the photo. Check your connection and try again."; break; }
    }
    busy--;
    status.textContent = failed || `Saved ${list.length > 1 ? `${list.length} photos` : "the photo"} in Google Drive`;
    FC.render();
  }

  async function removePhoto(id) {
    const j = job(); if (!j) return;
    if (!confirm("Remove this photo? It goes to the bin in Google Drive.")) return;
    for (const k of Object.keys(SECTIONS)) report(j)[k].photos = report(j)[k].photos.filter((p) => p.id !== id);
    FC.save(); render();
    window.FCDrive.removeFile(id).catch(() => { status.textContent = "Removed here. The file is still in Google Drive: delete it there."; });
  }

  async function toggleDone() {
    const j = job(); if (!j) return;
    if (busy) { status.textContent = "Wait for the photos to finish saving."; return; }
    if (j.completedAt) {
      if (!confirm("Reopen this job? Its Drive folder moves back with the open jobs.")) return;
      delete j.completedAt;
    } else {
      const photos = Object.keys(SECTIONS).reduce((n, k) => n + report(j)[k].photos.length, 0);
      if (!confirm(`Complete "${j.title}"?${photos ? "" : " No photos have been added."}${driveOn() ? " Its Drive folder moves to Complete event." : ""}`)) return;
      j.completedAt = new Date().toISOString();
    }
    FC.save(); FC.render(); render();
    const done = !!j.completedAt;
    FC.toast(done ? `${j.title}: completed` : `${j.title}: reopened`);
    if (!driveOn()) { status.textContent = ""; return; }
    status.textContent = "Moving the folder in Google Drive";
    $("reportDone").disabled = true;
    try {
      await window.FCDrive.moveJob(j);
      status.textContent = done ? `Folder moved to ${String(new Date(j.completedAt).getFullYear())} / Complete event` : "Folder moved back to Show Calendar";
    } catch (err) {
      status.textContent = err.code === "update" ? err.message : `${done ? "Completed" : "Reopened"}. The Drive folder will move when you are back online.`;
    } finally { $("reportDone").disabled = false; if (dialog.open) render(); FC.render(); }
  }

  body.addEventListener("input", (e) => {
    const k = e.target.dataset.note; const j = job();
    if (!k || !j) return;
    report(j)[k].note = e.target.value;
    FC.save();
  });
  body.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]"), rm = e.target.closest("[data-remove]");
    if (add) { target = add.dataset.add; picker.value = ""; picker.click(); }
    else if (rm) removePhoto(rm.dataset.remove);
  });
  picker.addEventListener("change", () => { if (target && picker.files.length) addPhotos(target, picker.files); });
  $("reportDone").addEventListener("click", toggleDone);
  $("reportClose").addEventListener("click", () => close());
  dialog.addEventListener("close", () => { const id = jobId; jobId = null; if (id && FC.state.jobs.some((j) => j.id === id)) FC.openJob(id); });

  function open(id) { jobId = id; status.textContent = ""; render(); dialog.showModal(); }
  function close() { if (dialog.open) dialog.close(); }
  window.FCReport = { open, SECTIONS };
})();
