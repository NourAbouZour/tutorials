/* Extras for the guides page:
   - copy a guide's prompts without opening the PDF
   - read the PDF inside the page (swipe between pages)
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

  /* ---------- One dialog, reused for the reader, the prompts and the app help ---------- */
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

  /* ---------- Read the PDF in the page ---------- */
  var PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
  var pdfjsReady = null;

  function loadPdfJs() {
    return pdfjsReady || (pdfjsReady = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = PDFJS + "pdf.min.js";
      s.onload = function () {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
        resolve(window.pdfjsLib);
      };
      s.onerror = function () { pdfjsReady = null; reject(new Error("pdfjs")); };
      document.head.appendChild(s);
    }));
  }

  /* Page images made when the guide is built (pages/<name>/1.webp ...). They show at once.
     If a guide has none, the reader falls back to opening the PDF itself with pdf.js. */
  var pageIndex = null;
  function loadPageIndex() {
    return pageIndex || (pageIndex = fetch("pages/index.json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () { pageIndex = null; return {}; }));
  }

  function pageImage(slug, info, n) {
    return "pages/" + encodeURIComponent(slug) + "/" + n + ".webp?v=" + info.v;
  }

  /* Start fetching page 1 as soon as a finger or the mouse reaches "Read it here". */
  function warmReader(g) {
    loadPageIndex().then(function (index) {
      var info = index[slugOf(g)];
      if (info) new Image().src = pageImage(slugOf(g), info, 1);
    });
  }

  function openReader(g) {
    var url = "pdfs/" + encodeURI(g.pdf);
    var slug = slugOf(g);
    var closed = false;
    var task = null;

    openSheet({
      kind: "is-reader",
      word: g.word,
      title: g.title,
      actions: '<a class="sheet-dl" href="' + url + '" download target="_blank" rel="noopener" data-download="' + esc(g.word) + '">Download</a>',
      body: '<div class="pages" id="pages" tabindex="0" aria-label="Guide pages. Swipe or use the arrow keys."><p class="sheet-note">Opening the guide…</p></div>',
      foot:
        '<button class="pg-btn" type="button" id="pg-prev" aria-label="Previous page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>' +
        '<span class="pg-count" id="pg-count" aria-live="polite">…</span>' +
        '<button class="pg-btn" type="button" id="pg-next" aria-label="Next page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>'
    });
    onSheetClose = function () { closed = true; if (task) task.destroy(); };

    var pages = sheet.querySelector("#pages");
    var counter = sheet.querySelector("#pg-count");

    /* Lays out one slot per page and fills each as it comes near. fill(slot, n) puts page n in its slot. */
    function pager(total, fill) {
      var current = 1;
      var filled = {};
      var slots = [];
      pages.innerHTML = "";
      for (var n = 1; n <= total; n++) {
        var slot = document.createElement("div");
        slot.className = "page";
        slot.setAttribute("data-n", n);
        slot.innerHTML = '<span class="page-wait">Page ' + n + "</span>";
        pages.appendChild(slot);
        slots.push(slot);
      }

      function need(n) {
        if (n < 1 || n > total || filled[n] || closed) return;
        filled[n] = true;
        fill(slots[n - 1], n, function failed() { filled[n] = false; });
      }

      function show(n) {
        current = Math.max(1, Math.min(total, n));
        counter.textContent = current + " / " + total;
        sheet.querySelector("#pg-prev").disabled = current === 1;
        sheet.querySelector("#pg-next").disabled = current === total;
        need(current); need(current + 1); need(current - 1);
      }

      function go(n) {
        n = Math.max(1, Math.min(total, n));
        pages.scrollTo({ left: slots[n - 1].offsetLeft, behavior: "smooth" });
      }

      var watcher = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) show(+en.target.getAttribute("data-n"));
        });
      }, { root: pages, threshold: 0.6 });
      slots.forEach(function (s) { watcher.observe(s); });

      sheet.querySelector("#pg-prev").onclick = function () { go(current - 1); };
      sheet.querySelector("#pg-next").onclick = function () { go(current + 1); };
      pages.onkeydown = function (e) {
        if (e.key === "ArrowRight") { e.preventDefault(); go(current + 1); }
        if (e.key === "ArrowLeft") { e.preventDefault(); go(current - 1); }
      };
      show(1);
      pages.focus({ preventScroll: true });
    }

    function failedToOpen() {
      if (closed) return;
      pages.innerHTML = '<p class="sheet-note">Couldn\'t open the guide here. <a href="' + url + '" target="_blank" rel="noopener">Open the PDF</a> instead.</p>';
      sheetFoot.hidden = true;
    }

    function openWithPdfJs() {
      loadPdfJs().then(function (pdfjs) {
        if (closed) return;
        task = pdfjs.getDocument(url);
        return task.promise.then(function (pdf) {
          if (closed) return;
          pager(pdf.numPages, function (slot, n, failed) {
            pdf.getPage(n).then(function (page) {
              if (closed) return;
              var base = page.getViewport({ scale: 1 });
              var fit = Math.min((slot.clientWidth - 8) / base.width, (slot.clientHeight - 8) / base.height);
              var ratio = Math.min(window.devicePixelRatio || 1, 2);
              var viewport = page.getViewport({ scale: Math.max(fit, 0.2) * ratio });
              var canvas = document.createElement("canvas");
              canvas.width = Math.floor(viewport.width);
              canvas.height = Math.floor(viewport.height);
              canvas.style.width = Math.floor(viewport.width / ratio) + "px";
              canvas.style.height = Math.floor(viewport.height / ratio) + "px";
              canvas.setAttribute("role", "img");
              canvas.setAttribute("aria-label", "Page " + n + " of " + pdf.numPages);
              return page.render({ canvasContext: canvas.getContext("2d"), viewport: viewport }).promise.then(function () {
                if (closed) return;
                slot.innerHTML = "";
                slot.appendChild(canvas);
              });
            }).catch(failed);
          });
        });
      }).catch(failedToOpen);
    }

    loadPageIndex().then(function (index) {
      if (closed) return;
      var info = index[slug];
      if (!info || !info.n) { openWithPdfJs(); return; }
      // Size each page to fit its slot, whatever the screen shape.
      function fit(img) {
        var slot = img.parentNode || pages;
        var w = Math.min(slot.clientWidth - 8, (slot.clientHeight - 8) * info.w / info.h);
        img.style.width = Math.max(120, Math.floor(w)) + "px";
        img.style.height = "auto";
      }
      function fitAll() { pages.querySelectorAll("img").forEach(fit); }
      window.addEventListener("resize", fitAll);
      var closeReader = onSheetClose;
      onSheetClose = function () { window.removeEventListener("resize", fitAll); closeReader(); };

      pager(info.n, function (slot, n, failed) {
        var img = new Image();
        img.alt = "Page " + n + " of " + info.n;
        img.decoding = "async";
        img.onload = function () {
          if (closed) return;
          slot.innerHTML = "";
          slot.appendChild(img);
          fit(img);
        };
        img.onerror = failed;
        img.src = pageImage(slug, info, n);
      });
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
      if (tool.getAttribute("data-act") === "read") openReader(g);
      else openPrompts(g);
      return;
    }
    var reactBtn = e.target.closest(".react");
    if (reactBtn && stats) { react(reactBtn); return; }
    var dl = e.target.closest("[data-download]");
    if (dl) countDownload(dl.getAttribute("data-download"));
  }

  function warm(e) {
    var tool = e.target.closest && e.target.closest('.tool[data-act="read"]');
    var g = tool && site.findGuide(tool.getAttribute("data-word"));
    if (g) warmReader(g);
  }

  function start() {
    site = window.NourSite;
    list.addEventListener("click", clicks);
    list.addEventListener("pointerover", warm);
    list.addEventListener("touchstart", warm, { passive: true });
    sheet.addEventListener("click", function (e) {
      var dl = e.target.closest("[data-download]");
      if (dl) countDownload(dl.getAttribute("data-download"));
    });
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
