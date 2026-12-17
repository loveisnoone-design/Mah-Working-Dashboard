// Keeps the app working offline and lets reminders show as system notifications.
const CACHE = "show-calendar-v28";
const SHELL = ["./", "index.html", "styles.css", "app.js", "gcal.js", "glass.js", "cloud.js", "drive.js", "vendor/supabase.js", "paper.js", "report.js", "tax.js", "paper.css", "vendor/html2canvas.min.js", "icon.svg", "manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
// Network first so updates arrive; fall back to the cached copy when offline.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.hostname.endsWith("googleapis.com") && /^\/(calendar|drive|upload)\//.test(url.pathname) || url.hostname === "accounts.google.com" || url.hostname.endsWith(".supabase.co")) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok || res.type === "opaque") {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => {
    const jobId = e.notification.data?.jobId || "";
    for (const c of list) { c.postMessage({ openJob: jobId }); return c.focus(); }
    return self.clients.openWindow("./" + (jobId ? "#job=" + jobId : ""));
  }));
});
