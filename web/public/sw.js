const SHARE_CACHE = "dropvault-share-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Web Share Target API: receive shared files/text via POST /share and redirect to /share
  if (event.request.method === "POST" && url.pathname === "/share") {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const title = String(formData.get("title") || "");
          const text = String(formData.get("text") || "");
          const sharedUrl = String(formData.get("url") || "");
          const files = formData.getAll("files").filter((f) => f instanceof File && f.size > 0);

          const cache = await caches.open(SHARE_CACHE);
          const keys = await cache.keys();
          await Promise.all(keys.map((k) => cache.delete(k)));

          const manifest = [];
          for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const key = `/__shared_file__/${i}`;
            await cache.put(
              key,
              new Response(file, {
                headers: {
                  "Content-Type": file.type || "application/octet-stream",
                  "X-File-Name": encodeURIComponent(file.name || `shared-${i}`),
                },
              })
            );
            manifest.push({ key, name: file.name || `shared-${i}`, type: file.type || "application/octet-stream" });
          }
          await cache.put("/__shared_meta__", new Response(JSON.stringify(manifest)));

          const params = new URLSearchParams();
          if (title) params.set("title", title);
          if (text) params.set("text", text);
          if (sharedUrl) params.set("url", sharedUrl);
          return Response.redirect(`/share?${params.toString()}`, 303);
        } catch {
          return Response.redirect("/share", 303);
        }
      })()
    );
    return;
  }

  // Only handle same-origin GET requests and never intercept API/SSE/R2 calls
  if (event.request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request).then((cached) => cached || Response.error()))
  );
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let data = { title: "DropVault", body: "Новое обновление", url: "/" };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    data.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon-192.png?v=2",
      badge: "/icon-192.png?v=2",
      data: { url: data.url || "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
