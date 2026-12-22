// ZCL Ops Work Orders: shows phone notifications and opens the app when one is tapped.
// It does not store pages or work offline data; the app itself keeps doing that.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.indexOf("/ops/") >= 0);
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});
