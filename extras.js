/* Extras for the guides page:
   - copy a guide's prompts without opening the PDF
   - reactions and a download counter
   - install the site as an app, and notifications for new guides
   Everything here is optional: if the small backend (api/) isn't there, the page still works. */
(function () {
  "use strict";

  var site = null; // window.NourSite, set by app.js
  var list = document.getElementById("list");
  var esc = function (s) { return site.escapeHtml(s); };

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key) || "null");
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
    return null;
  }

  function post(url, data) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      keepalive: true
    }).then(function (r) { return r.json(); });
  }

  function slugOf(g) { return String(g.pdf || "").replace(/\.pdf$/i, ""); }

  /* ---------- One dialog, reused for the prompts and the app help ---------- */
  var sheet = document.createElement("dialog");
  sheet.className = "sheet";
  sheet.innerHTML =
    '<div class="sheet-head">' +
      '<div class="sheet-title"><span class="word" id="sheet-word"></span><strong id="sheet-name"></strong></div>' +
      '<div class="sheet-actions" id="sheet-actions"></div>' +
      '<button class="sheet-close" type="button" aria-label="Close">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>' +
      "</button>" +
    "</div>" +
    '<div class="sheet-body" id="sheet-body"></div>' +
    '<div class="sheet-foot" id="sheet-foot" hidden></div>';
  document.body.appendChild(sheet);

  var sheetBody = sheet.querySelector("#sheet-body");
  var sheetFoot = sheet.querySelector("#sheet-foot");
  var sheetActions = sheet.querySelector("#sheet-actions");
  var onSheetClose = null;

  function openSheet(opts) {
    sheet.querySelector("#sheet-word").textContent = opts.word || "";
    sheet.querySelector("#sheet-word").hidden = !opts.word;
    sheet.querySelector("#sheet-name").textContent = opts.title || "";
    sheet.setAttribute("aria-label", opts.title || "");
    sheet.className = "sheet " + (opts.kind || "");
    sheetActions.innerHTML = opts.actions || "";
    sheetBody.innerHTML = opts.body || "";
    sheetFoot.innerHTML = opts.foot || "";
    sheetFoot.hidden = !opts.foot;
    sheetBody.scrollTop = 0;
    if (!sheet.open) sheet.showModal();
  }

  sheet.querySelector(".sheet-close").addEventListener("click", function () { sheet.close(); });
  sheet.addEventListener("click", function (e) { if (e.target === sheet) sheet.close(); }); // tap outside
  sheet.addEventListener("close", function () {
    if (onSheetClose) { onSheetClose(); onSheetClose = null; }
    sheetBody.innerHTML = "";
  });

  /* ---------- Copy the prompts ---------- */
  var promptCache = {};

  function openPrompts(g) {
    openSheet({ kind: "is-prompts", word: g.word, title: "Prompts from this guide", body: '<p class="sheet-note">Loading…</p>' });
    var slug = slugOf(g);
    (promptCache[slug] || (promptCache[slug] = fetch("prompts/" + encodeURIComponent(slug) + ".json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })))
      .then(function (data) {
        var items = data.prompts || [];
        if (!items.length) {
          sheetBody.innerHTML = '<p class="sheet-note">This guide has no copy boxes. Open the PDF to follow the steps.</p>';
          return;
        }
        var hasBlanks = items.some(function (p) { return p.parts.some(function (x) { return x.f; }); });
        sheetBody.innerHTML =
          (hasBlanks ? '<p class="sheet-note"><mark class="fill">Highlighted parts</mark> are blanks. Replace them with your own details after you paste.</p>' : "") +
          items.map(function (p, i) {
            return '<section class="pbox">' +
              '<header><div><small>' + esc(p.kind) + "</small><strong>" + esc(p.title) + "</strong></div>" +
              '<button class="pcopy" type="button" data-i="' + i + '">Copy</button></header>' +
              "<pre>" + p.parts.map(function (x) { return x.f ? '<mark class="fill">' + esc(x.f) + "</mark>" : esc(x.t); }).join("") + "</pre>" +
            "</section>";
          }).join("");
        sheetBody.onclick = function (e) {
          var b = e.target.closest(".pcopy");
          if (!b) return;
          var p = items[+b.getAttribute("data-i")];
          site.copyText(p.parts.map(function (x) { return x.f || x.t; }).join(""), "Copied");
          b.textContent = "Copied";
          b.classList.add("done");
          setTimeout(function () { b.textContent = "Copy"; b.classList.remove("done"); }, 1600);
        };
      })
      .catch(function () {
        delete promptCache[slug];
        sheetBody.innerHTML = '<p class="sheet-note">Couldn\'t load the prompts. Check your connection and try again.</p>';
      });
  }

  /* ---------- Reactions and download counts ---------- */
  var stats = null;        // {WORD: {fire, like, download}} from the server
  var mine = store("nour.reacts") || {};

  function paintStats() {
    if (!stats) return;
    document.body.classList.add("has-stats");
    list.querySelectorAll(".social").forEach(function (row) {
      var word = row.getAttribute("data-word");
      var s = stats[word] || {};
      row.querySelectorAll(".react").forEach(function (btn) {
        var kind = btn.getAttribute("data-kind");
        var n = s[kind] || 0;
        btn.querySelector(".n").textContent = n ? n.toLocaleString("en") : "";
        btn.setAttribute("aria-pressed", mine[word] && mine[word][kind] ? "true" : "false");
      });
      var dl = row.querySelector(".dl");
      var d = s.download || 0;
      dl.hidden = d < 1;
      dl.textContent = d.toLocaleString("en") + (d === 1 ? " download" : " downloads");
    });
  }

  function react(btn) {
    var word = btn.closest(".social").getAttribute("data-word");
    var kind = btn.getAttribute("data-kind");
    var on = !(mine[word] && mine[word][kind]);
    mine[word] = mine[word] || {};
    mine[word][kind] = on;
    store("nour.reacts", mine);

    stats[word] = stats[word] || {};
    stats[word][kind] = Math.max(0, (stats[word][kind] || 0) + (on ? 1 : -1));
    paintStats();
    if (on) { btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop"); }

    post("api/hit.php", { word: word, kind: kind, on: on }).then(function (r) {
      if (typeof r.n === "number") { stats[word][kind] = r.n; paintStats(); }
    }).catch(function () {});
  }

  function countDownload(word) {
    if (!stats) return;
    post("api/hit.php", { word: word, kind: "download" }).then(function (r) {
      if (typeof r.n === "number") { (stats[word] = stats[word] || {}).download = r.n; paintStats(); }
    }).catch(function () {});
  }

  /* ---------- App install and notifications ---------- */
  var pushKey = null;
  var installEvent = null;
  var swReady = null;
  var isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  var canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    swReady = navigator.serviceWorker.register("sw.js").then(function () { return navigator.serviceWorker.ready; }).catch(function () { return null; });
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    installEvent = e;
    paintAppBar();
  });
  window.addEventListener("appinstalled", function () { installEvent = null; paintAppBar(); });

  function keyBytes(b64) {
    var raw = atob((b64 + "===".slice((b64.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function currentSub() {
    if (!canPush || !swReady) return Promise.resolve(null);
    return swReady.then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; }).catch(function () { return null; });
  }

  function turnOnNotifications() {
    if (isIos && !isStandalone) { showIosHelp(); return; }
    if (!canPush || !pushKey || !swReady) { site.showToast("Notifications aren't supported in this browser"); return; }
    Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") { site.showToast("Notifications are blocked for this site"); return; }
      return swReady.then(function (reg) {
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
      }).then(function (sub) {
        return post("api/push.php", { endpoint: sub.endpoint });
      }).then(function (r) {
        if (!r.ok) throw new Error("subscribe");
        site.showToast("You'll get a notification for new guides");
        paintAppBar();
      });
    }).catch(function () { site.showToast("Couldn't turn on notifications"); });
  }

  function turnOffNotifications() {
    currentSub().then(function (sub) {
      if (!sub) return;
      var endpoint = sub.endpoint;
      return sub.unsubscribe().then(function () { return post("api/push.php", { endpoint: endpoint, off: true }); });
    }).then(function () { site.showToast("Notifications are off"); paintAppBar(); }).catch(function () {});
  }

  function showIosHelp() {
    openSheet({
      kind: "is-help",
      title: "Add this site to your Home Screen",
      body:
        '<ol class="help-steps">' +
          "<li>Tap the <strong>Share</strong> button in Safari (the square with an arrow).</li>" +
          "<li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>" +
          "<li>Open <strong>Nour Guides</strong> from your Home Screen.</li>" +
          "<li>Tap <strong>Notify me</strong> there to get new guides first.</li>" +
        "</ol>" +
        '<p class="sheet-note">On iPhone, notifications only work after the site is on your Home Screen.</p>'
    });
  }

  var appBar = document.createElement("div");
  appBar.className = "appbar";
  appBar.hidden = true;
  var count = document.getElementById("count");
  count.parentNode.insertBefore(appBar, count);

  function paintAppBar() {
    if (!site) return;
    var hiddenUntil = store("nour.appbar") || 0;
    currentSub().then(function (sub) {
      var buttons = [];
      var blocked = canPush && Notification.permission === "denied";
      if (!sub && !blocked && pushKey && (canPush || (isIos && !isStandalone))) {
        buttons.push('<button class="appbar-btn primary" type="button" data-app="notify">Notify me</button>');
      }
      if (installEvent) buttons.push('<button class="appbar-btn" type="button" data-app="install">Install the app</button>');
      else if (isIos && !isStandalone) buttons.push('<button class="appbar-btn" type="button" data-app="ios">Add to Home Screen</button>');

      var foot = document.getElementById("notif-off");
      if (foot) foot.hidden = !sub;

      if (!buttons.length || Date.now() < hiddenUntil) { appBar.hidden = true; return; }
      appBar.innerHTML =
        '<p><strong>Get new guides first.</strong> A new free guide drops every week.</p>' +
        '<div class="appbar-actions">' + buttons.join("") +
          '<button class="appbar-x" type="button" data-app="hide" aria-label="Hide this">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
        "</div>";
      appBar.hidden = false;
    });
  }

  appBar.addEventListener("click", function (e) {
    var b = e.target.closest("[data-app]");
    if (!b) return;
    var act = b.getAttribute("data-app");
    if (act === "notify") turnOnNotifications();
    if (act === "ios") showIosHelp();
    if (act === "hide") { store("nour.appbar", Date.now() + 14 * 86400000); appBar.hidden = true; }
    if (act === "install" && installEvent) {
      installEvent.prompt();
      installEvent.userChoice.then(function () { installEvent = null; paintAppBar(); });
    }
  });

  // "Turn off notifications" lives quietly in the footer.
  var foot = document.querySelector(".foot");
  if (foot) {
    var off = document.createElement("button");
    off.type = "button";
    off.id = "notif-off";
    off.className = "link notif-off";
    off.hidden = true;
    off.textContent = "Turn off new-guide notifications";
    off.addEventListener("click", turnOffNotifications);
    foot.appendChild(off);
  }

  /* ---------- Wiring ---------- */
  function clicks(e) {
    var tool = e.target.closest(".tool");
    if (tool) {
      var g = site.findGuide(tool.getAttribute("data-word"));
      if (!g) return;
      openPrompts(g);
      return;
    }
    var reactBtn = e.target.closest(".react");
    if (reactBtn && stats) { react(reactBtn); return; }
    var dl = e.target.closest("[data-download]");
    if (dl) countDownload(dl.getAttribute("data-download"));
  }

  function start() {
    site = window.NourSite;
    list.addEventListener("click", clicks);
    document.addEventListener("guides:render", paintStats);

    fetch("api/stats.php", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        stats = data.stats || {};
        pushKey = data.pushKey || null;
        paintStats();
        paintAppBar();
      })
      .catch(function () { /* no backend here (for example a plain file preview): the extras stay hidden */ });
  }

  if (window.NourSite) start();
  else document.addEventListener("guides:ready", start, { once: true });
})();
