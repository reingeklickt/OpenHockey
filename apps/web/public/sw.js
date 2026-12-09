// Service Worker von OpenHockey: nur Push anzeigen und Klick behandeln. Kein Cache, kein Offline-Betrieb.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { /* kein JSON: neutrale Meldung */ }
  const title = typeof d.title === "string" && d.title ? d.title.slice(0, 80) : "OpenHockey";
  const body = typeof d.body === "string" ? d.body.slice(0, 200) : "";
  const url = typeof d.url === "string" ? d.url : "/";
  event.waitUntil(self.registration.showNotification(title, { body, icon: "/icons/icon-192.png", data: { url } }));
});

// Nur Pfade auf dieser Seite: beginnt mit "/", aber nicht mit "//" oder "/\".
const safePath = (u) => (typeof u === "string" && /^\/(?![/\\])/.test(u) ? u : "/");

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let u = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin);
  // Tabs und Zeilenumbrüche entfernt der URL-Parser still: "/\t/evil.com" würde sonst zu "//evil.com".
  if (u.origin !== self.location.origin) u = new URL("/", self.location.origin);
  const target = u.href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (open) {
      try { await open.focus(); if ("navigate" in open) { await open.navigate(target); } return; } catch { /* weiter mit neuem Fenster */ }
    }
    await self.clients.openWindow(target);
  })());
});
