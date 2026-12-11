/* Service worker for nourabz.com
   - makes the site installable and usable offline (pages you already opened)
   - shows a notification when a new guide goes live
   It always tries the network first, so visitors never get stuck on an old version. */

var CACHE = "nour-guides-v1";
var GUIDES_URL = "https://nourabouzour.github.io/tutorials/guides.json";

self.addEventListener("install", function () { self.skipWaiting(); });

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) { return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  var sameSite = url.origin === self.location.origin;
  if (sameSite && (url.pathname.indexOf("/api/") > -1 || url.pathname.indexOf("/admin") > -1)) return; // never cached
  if (!sameSite && req.url.split("?")[0] !== GUIDES_URL) return;

  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && res.type !== "opaque") {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: req.mode === "navigate" }).then(function (hit) {
        return hit || (req.mode === "navigate" ? caches.match("./") : undefined) || Response.error();
      });
    })
  );
});

/* A push arrives with no content. Ask the site which guide is new, then show it. */
self.addEventListener("push", function (event) {
  var scope = self.registration.scope;
  event.waitUntil(
    fetch(scope + "api/push.php", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .catch(function () { return {}; })
      .then(function (data) {
        var g = data && data.latest;
        var title = g && g.word ? "New guide: " + g.word : "A new guide is live";
        var body = g && g.title ? g.title + (g.more > 0 ? " (and " + g.more + " more)" : "") : "Tap to see it on nourabz.com";
        return self.registration.showNotification(title, {
          body: body,
          icon: scope + "brand/app-192.png",
          badge: scope + "brand/app-badge.png",
          tag: "new-guide",
          data: { url: scope + (g && g.word ? "?word=" + encodeURIComponent(g.word) : "") }
        });
      })
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (wins) {
      for (var i = 0; i < wins.length; i++) {
        if (wins[i].url.indexOf(self.registration.scope) === 0 && "navigate" in wins[i]) {
          return wins[i].navigate(target).then(function (w) { return w && w.focus(); });
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
