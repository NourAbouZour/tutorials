function startSite(data) {
  var site = data.site || {};
  var DAY = 86400000;

  /* Parse "YYYY-MM-DD" as a local date (no timezone shift). */
  function parseDate(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || "").trim());
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d) ? null : d;
  }

  // Only guides switched on in the admin panel are shown.
  var guides = (data.guides || []).filter(function (g) { return g.active !== false; }).map(function (g, i) {
    return Object.assign({ index: i, when: parseDate(g.date) }, g);
  });

  var state = { range: "all", newest: true };

  var $ = function (id) { return document.getElementById(id); };
  var input = $("q");
  var list = $("list");
  var empty = $("empty");
  var count = $("count");
  var clearBtn = $("clear");
  var toast = $("toast");
  var sortBtn = $("sort");

  /* ---------- Branding ---------- */
  var name = site.name || "Guides";
  var handle = site.handle || "";
  var ig = site.instagram || "#";

  $("site-name").textContent = name;
  $("site-intro").textContent = site.intro || "";
  $("brand-name").textContent = handle || name;
  $("brand").href = ig;
  $("follow").href = ig;
  $("foot-name").textContent = name;
  $("year").textContent = new Date().getFullYear();
  $("badge").querySelector("span").textContent = site.badge || "Free guides";
  if (handle) {
    $("foot-link").textContent = "Follow " + handle + " for more";
    $("foot-link").href = ig;
  }
  var avatar = $("avatar");
  if (site.photo) avatar.style.backgroundImage = "url('" + site.photo + "')";
  else avatar.textContent = name.trim().charAt(0).toUpperCase();

  /* ---------- Helpers ---------- */
  function normalize(s) {
    return String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[ً-ْ]/g, "") // Arabic diacritics
      .trim();
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function highlight(text, q) {
    var safe = escapeHtml(text);
    if (!q) return safe;
    var pattern = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return safe.replace(new RegExp("(" + pattern + ")", "gi"), "<mark>$1</mark>");
  }

  function today() {
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }

  function daysAgo(d) {
    return Math.round((today() - d) / DAY);
  }

  var fmt = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });

  function relative(d) {
    var n = daysAgo(d);
    if (n <= 0) return "Today";
    if (n === 1) return "Yesterday";
    if (n < 7) return n + " days ago";
    if (n < 30) { var w = Math.floor(n / 7); return w + (w === 1 ? " week ago" : " weeks ago"); }
    if (n < 365) { var m = Math.floor(n / 30); return m + (m === 1 ? " month ago" : " months ago"); }
    var y = Math.floor(n / 365); return y + (y === 1 ? " year ago" : " years ago");
  }

  function inRange(g) {
    if (state.range === "all") return true;
    if (!g.when) return false;
    if (state.range === "year") return g.when.getFullYear() === today().getFullYear();
    return daysAgo(g.when) < Number(state.range);
  }

  function linkFor(word) {
    return location.origin + location.pathname + "?word=" + encodeURIComponent(word);
  }

  var toastTimer;
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove("show"); }, 1800);
  }

  var icons = {
    download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M10 8.5v7l6-3.5z"/></svg>',
    link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>',
    cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15V5.5A2.5 2.5 0 0 1 7.5 3H15"/></svg>'
  };

  /* ---------- Search, filter, sort ---------- */
  function search(raw) {
    var q = normalize(raw);

    return guides
      .filter(inRange)
      .map(function (g) {
        if (!q) return { g: g, score: 1 };
        var w = normalize(g.word);
        var score = -1;
        if (w === q) score = 4;
        else if (w.indexOf(q) === 0) score = 3;
        else if (w.indexOf(q) > -1) score = 2;
        else if ((normalize(g.title) + " " + normalize(g.description)).indexOf(q) > -1) score = 1;
        return { g: g, score: score };
      })
      .filter(function (r) { return r.score > 0; })
      .sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        var ta = a.g.when ? a.g.when.getTime() : null;
        var tb = b.g.when ? b.g.when.getTime() : null;
        if (ta === null && tb === null) return a.g.index - b.g.index;
        if (ta === null) return 1;   // undated guides go last
        if (tb === null) return -1;
        return state.newest ? tb - ta : ta - tb;
      })
      .map(function (r) { return r.g; });
  }

  function cardHtml(g, q, exact) {
    var isMatch = exact && normalize(g.word) === exact;
    var isNew = g.when && daysAgo(g.when) < 7;

    var pdfBtn = g.pdf
      ? '<a class="btn btn-primary" href="pdfs/' + encodeURI(g.pdf) + '" download target="_blank" rel="noopener" data-download="' + escapeHtml(g.word) + '">' +
          icons.download + "Download PDF</a>"
      : '<span class="btn btn-missing">PDF coming soon</span>';

    var videoBtn = g.video
      ? '<a class="btn btn-ghost" href="' + escapeHtml(g.video) + '" target="_blank" rel="noopener">' +
          icons.play + "Watch the reel</a>"
      : "";

    var meta = g.when
      ? '<div class="meta">' + icons.cal +
          '<time datetime="' + escapeHtml(g.date) + '">' + fmt.format(g.when) + "</time>" +
          "<span>·</span><span>" + relative(g.when) + "</span></div>"
      : "";

    // Extra tools (read in the page, copy the prompts) and reactions. extras.js brings them to life.
    var w = escapeHtml(g.word);
    var tools = g.pdf
      ? '<div class="tools">' +
          '<button class="tool" type="button" data-act="read" data-word="' + w + '">' + icons.book + "Read it here</button>" +
          '<button class="tool" type="button" data-act="prompts" data-word="' + w + '">' + icons.copy + "Copy the prompts</button>" +
        "</div>"
      : "";
    var social =
      '<div class="social" data-word="' + w + '">' +
        '<button class="react" type="button" data-kind="fire" aria-pressed="false" aria-label="This guide is fire"><span aria-hidden="true">🔥</span><span class="n"></span></button>' +
        '<button class="react" type="button" data-kind="like" aria-pressed="false" aria-label="This guide helped me"><span aria-hidden="true">👍</span><span class="n"></span></button>' +
        '<span class="dl" hidden></span>' +
      "</div>";

    return (
      '<article class="card' + (isMatch ? " is-match" : "") + '" id="' + escapeHtml(normalize(g.word)) + '">' +
        '<div class="card-top">' +
          '<div class="tags">' +
            '<span class="word" dir="auto">' + highlight(g.word, q) + "</span>" +
            (isNew ? '<span class="new">New</span>' : "") +
          "</div>" +
          '<button class="share" type="button" data-word="' + escapeHtml(g.word) + '" aria-label="Copy link to the ' + escapeHtml(g.word) + ' guide" title="Copy link">' +
            icons.link +
          "</button>" +
        "</div>" +
        '<h2 dir="auto">' + highlight(g.title, q) + "</h2>" +
        '<p dir="auto">' + highlight(g.description, q) + "</p>" +
        meta +
        '<div class="actions' + (videoBtn ? "" : " single") + '">' + pdfBtn + videoBtn + "</div>" +
        tools + social +
        (handle
          ? '<a class="follow-cta" href="' + escapeHtml(ig) + '" target="_blank" rel="noopener">' +
              "Found this useful? <strong>Follow " + escapeHtml(handle) + "</strong> for a new free guide every week" +
            "</a>"
          : "") +
      "</article>"
    );
  }

  function render() {
    var raw = input.value;
    var q = raw.trim();
    var results = search(raw);
    var exact = normalize(q);
    var n = results.length;

    var none = guides.length === 0;
    $("empty-title").textContent = none ? "Guides coming soon" : "No guide found";
    $("empty-text").hidden = none;
    $("empty-soon").hidden = !none;
    document.querySelector(".filters").hidden = none;

    clearBtn.hidden = !raw;
    empty.hidden = n > 0;
    count.hidden = n === 0;
    count.textContent = n + (n === 1 ? " guide" : " guides") +
      (q || state.range !== "all" ? " found" : "");

    list.innerHTML = results.map(function (g) { return cardHtml(g, q, exact); }).join("");
    document.dispatchEvent(new CustomEvent("guides:render"));
  }

  function syncUrl() {
    var q = input.value.trim();
    var url = location.pathname + (q ? "?word=" + encodeURIComponent(q) : "");
    try { history.replaceState(null, "", url); } catch (e) {}
  }

  /* ---------- Events ---------- */
  var urlTimer;
  input.addEventListener("input", function () {
    render();
    clearTimeout(urlTimer);
    urlTimer = setTimeout(syncUrl, 400);
  });

  input.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { input.value = ""; render(); syncUrl(); }
    if (e.key === "Enter") input.blur(); // hide the phone keyboard
  });

  clearBtn.addEventListener("click", function () {
    input.value = ""; render(); syncUrl(); input.focus();
  });

  $("ranges").addEventListener("click", function (e) {
    var chip = e.target.closest(".chip");
    if (!chip) return;
    state.range = chip.getAttribute("data-range");
    document.querySelectorAll(".chip").forEach(function (c) {
      c.setAttribute("aria-pressed", c === chip ? "true" : "false");
    });
    render();
  });

  sortBtn.addEventListener("click", function () {
    state.newest = !state.newest;
    $("sort-label").textContent = state.newest ? "Newest first" : "Oldest first";
    sortBtn.classList.toggle("is-oldest", !state.newest);
    render();
  });

  $("show-all").addEventListener("click", function () {
    input.value = "";
    state.range = "all";
    document.querySelectorAll(".chip").forEach(function (c) {
      c.setAttribute("aria-pressed", c.getAttribute("data-range") === "all" ? "true" : "false");
    });
    render(); syncUrl();
  });

  list.addEventListener("click", function (e) {
    var btn = e.target.closest(".share");
    if (!btn) return;
    copyText(linkFor(btn.getAttribute("data-word")), "Link copied");
  });

  function copyText(text, done) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(
        function () { showToast(done); },
        function () { fallbackCopy(text, done); }
      );
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    (document.querySelector("dialog[open]") || document.body).appendChild(ta); // inside an open dialog, or it can't be selected
    ta.select();
    try { document.execCommand("copy"); showToast(done); }
    catch (e) { window.prompt("Copy this:", text); }
    ta.remove();
  }

  /* Shared with extras.js and chat.js */
  window.NourSite = {
    guides: guides,
    handle: handle,
    instagram: ig,
    escapeHtml: escapeHtml,
    showToast: showToast,
    copyText: copyText,
    findGuide: function (word) {
      var n = normalize(word);
      return guides.filter(function (g) { return normalize(g.word) === n; })[0] || null;
    }
  };
  document.dispatchEvent(new CustomEvent("guides:ready"));

  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== input) {
      e.preventDefault();
      input.focus();
    }
  });

  /* ---------- Start: read ?word= from the link ---------- */
  var params = new URLSearchParams(location.search);
  var start = params.get("word") || params.get("q") || decodeURIComponent(location.hash.slice(1));
  if (start) input.value = start;
  render();
}

/* Load the content. The admin panel saves guides.json to GitHub, so on nourabz.com
   the live list is read straight from GitHub Pages (with the local copy as a backup).
   "no-cache" makes the browser check for the latest version every time. */
var GUIDE_SOURCES = /(^|\.)nourabz\.com$/.test(location.hostname)
  ? ["https://nourabouzour.github.io/tutorials/guides.json", "guides.json"]
  : ["guides.json"];

function loadGuides(i) {
  return fetch(GUIDE_SOURCES[i], { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch(function (e) { if (i + 1 < GUIDE_SOURCES.length) return loadGuides(i + 1); throw e; });
}

loadGuides(0)
  .then(startSite)
  .catch(function () {
    document.getElementById("count").textContent = "Couldn't load the guides. Please refresh the page.";
  });
