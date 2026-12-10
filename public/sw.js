// Service worker: keeps the app's own files so it opens fast and shows a friendly page when offline.
// It NEVER stores chats, appointments or any other private data from the server.
const CACHE = "careline-v4"; // change the number when you want every phone to refresh its saved files
const SHELL = ["/index.html", "/style.css", "/app.js", "/auth.js", "/offline.html", "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io/")) return; // private data: never saved

  // Online: always get the newest file. Offline: use the saved copy, or the offline page.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((saved) => saved || (req.mode === "navigate" ? caches.match("/offline.html") : Response.error()))
      )
  );
});

// ---------- Phone notifications ----------
// The server sends only a short title and text (never the content of a chat message).
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data.json(); } catch {}
  event.waitUntil(
    (async () => {
      // If the person is already looking at the app, there is no need for a pop-up
      const wins = await clients.matchAll({ type: "window", includeUncontrolled: true });
      if (wins.some((w) => w.visibilityState === "visible" && w.focused)) return;
      await self.registration.showNotification(data.title || "General CareLine", {
        body: data.body || "",
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: data.tag,
        renotify: !!data.tag,
        data: { url: data.url || "/" },
      });
    })()
  );
});

// Tapping the notification opens the app on the right page
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    (async () => {
      const wins = await clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).pathname === url && "focus" in w) return w.focus();
      }
      return clients.openWindow(url);
    })()
  );
});
