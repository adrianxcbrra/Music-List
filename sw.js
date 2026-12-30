// Network first, with a saved copy of the app for when you're offline.
self.addEventListener("fetch", (event) => {
  if (new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.open("app").then((cache) =>
    fetch(event.request)
      .then((res) => { if (res.ok) cache.put(event.request, res.clone()); return res; })
      .catch(() => cache.match(event.request))));
});
