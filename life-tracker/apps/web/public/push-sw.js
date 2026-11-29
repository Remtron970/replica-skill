/* Life Tracker: shows phone notifications sent by the push-send function.
   Loaded into the app's service worker (see vite.config.ts → workbox.importScripts). */
self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch (e) {
    msg = { title: "Life Tracker", body: event.data ? event.data.text() : "" };
  }
  // Every push must show a notification (browsers, especially iPhone, require it).
  event.waitUntil(
    self.registration.showNotification(msg.title || "Life Tracker", {
      body: msg.body || "",
      tag: msg.key || undefined,
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
      data: { url: "#" + (typeof msg.url === "string" && msg.url.startsWith("/") ? msg.url : "/"), key: msg.key },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(self.registration.scope).href.replace(/#.*$/, "") + ((event.notification.data && event.notification.data.url) || "#/");
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if ("focus" in w) {
          await w.focus();
          if ("navigate" in w) await w.navigate(target).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
