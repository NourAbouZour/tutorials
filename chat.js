/* "Ask AI" chat for the guides page.
   The browser only talks to api/chat.php on this site. The AI key never reaches the browser. */
(function () {
  "use strict";

  var KEY = "nour.chat";
  var MAX_SEND = 10;      // how many past messages go with each question
  var MAX_CHARS = 800;

  var history = [];
  try { history = JSON.parse(sessionStorage.getItem(KEY) || "[]") || []; } catch (e) {}
  var busy = false;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* Turns the reply's light formatting (bold, lists, code, links) into safe HTML. */
  function inline(text) {
    var out = esc(text);
    out = out.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/(https?:\/\/[^\s<)]+[^\s<).,!?:;'"])/g, function (url) {
      var own = /^https?:\/\/(www\.)?nourabz\.com\b/i.test(url);
      var label = url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
      return '<a href="' + url + '"' + (own ? ' data-own="1"' : ' target="_blank" rel="noopener"') + ">" + label + "</a>";
    });
    out = out.replace(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '<a href="mailto:$1">$1</a>');
    return out;
  }

  function render(text) {
    var html = "";
    var listTag = null;
    var code = null; // lines of a ``` block being collected
    function closeList() { if (listTag) { html += "</" + listTag + ">"; listTag = null; } }
    String(text).split(/\n/).forEach(function (line) {
      if (/^\s*```/.test(line)) {
        if (code === null) { closeList(); code = []; }
        else { html += '<div class="ai-code"><pre>' + esc(code.join("\n")) + '</pre><button type="button" class="ai-copy">Copy</button></div>'; code = null; }
        return;
      }
      if (code !== null) { code.push(line); return; }
      var bullet = /^\s*[-•]\s+(.*)$/.exec(line);
      var number = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (bullet || number) {
        var tag = bullet ? "ul" : "ol";
        if (listTag !== tag) { closeList(); html += "<" + tag + ">"; listTag = tag; }
        html += "<li>" + inline((bullet || number)[1]) + "</li>";
      } else {
        closeList();
        if (line.trim()) html += "<p>" + inline(line.replace(/^#+\s*/, "")) + "</p>";
      }
    });
    closeList();
    if (code !== null) html += '<div class="ai-code"><pre>' + esc(code.join("\n")) + "</pre></div>";
    return html;
  }

  /* ---------- Build the widget ---------- */
  var fab = document.createElement("button");
  fab.type = "button";
  fab.className = "ai-fab";
  fab.setAttribute("aria-haspopup", "dialog");
  fab.setAttribute("aria-expanded", "false");
  fab.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/></svg>' +
    "<span>Ask AI</span>";

  var panel = document.createElement("section");
  panel.className = "ai-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Ask AI about the guides");
  panel.innerHTML =
    '<header class="ai-head">' +
      '<div><strong>Ask about the guides</strong><small>AI helper. It can make mistakes.</small></div>' +
      '<button type="button" class="ai-clear" hidden>New chat</button>' +
      '<button type="button" class="ai-close" aria-label="Close chat"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
    "</header>" +
    '<div class="ai-log" id="ai-log" role="log" aria-live="polite"></div>' +
    '<form class="ai-form" autocomplete="off">' +
      '<label class="visually-hidden" for="ai-input">Your question</label>' +
      '<textarea id="ai-input" rows="1" maxlength="' + MAX_CHARS + '" placeholder="Ask about any guide…" dir="auto"></textarea>' +
      '<button type="submit" class="ai-send" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg></button>' +
    "</form>";

  document.body.appendChild(fab);
  document.body.appendChild(panel);

  var log = panel.querySelector("#ai-log");
  var form = panel.querySelector(".ai-form");
  var input = panel.querySelector("#ai-input");
  var clearBtn = panel.querySelector(".ai-clear");

  var STARTERS = [
    "Which guide should I start with?",
    "How do I get ChatGPT to recommend my business?",
    "How can I contact Nour?"
  ];

  function paint() {
    if (!history.length) {
      log.innerHTML =
        '<div class="ai-hello">' +
          "<p><strong>Hi 👋</strong> Ask me anything about Nour's guides: which one you need, how a step works, or what to do when you're stuck.</p>" +
          '<div class="ai-starters">' + STARTERS.map(function (s) {
            return '<button type="button" class="ai-starter">' + esc(s) + "</button>";
          }).join("") + "</div>" +
        "</div>";
    } else {
      log.innerHTML = history.map(function (m) {
        return '<div class="ai-msg ' + (m.role === "user" ? "me" : "bot") + '" dir="auto">' +
          (m.role === "user" ? "<p>" + esc(m.content).replace(/\n/g, "<br>") + "</p>" : render(m.content)) + "</div>";
      }).join("") + (busy ? '<div class="ai-msg bot ai-typing" aria-label="Thinking"><i></i><i></i><i></i></div>' : "");
    }
    clearBtn.hidden = !history.length;
    log.scrollTop = log.scrollHeight;
  }

  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify(history.slice(-30))); } catch (e) {}
  }

  function ask(text) {
    text = String(text || "").trim().slice(0, MAX_CHARS);
    if (!text || busy) return;
    history.push({ role: "user", content: text });
    busy = true;
    input.value = "";
    grow();
    paint();
    save();

    fetch("api/chat.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history.slice(-MAX_SEND) })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (data) {
        history.push({ role: "assistant", content: data.reply || "Something went wrong. Please try again." });
      })
      .catch(function () {
        history.push({ role: "assistant", content: "I couldn't reach the server. Check your connection and try again." });
      })
      .then(function () {
        busy = false;
        paint();
        save();
        if (!panel.hidden) input.focus();
      });
  }

  function grow() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  }

  function open() {
    panel.hidden = false;
    fab.setAttribute("aria-expanded", "true");
    document.body.classList.add("ai-open");
    paint();
    if (window.matchMedia("(min-width: 640px)").matches) input.focus();
  }

  function close() {
    panel.hidden = true;
    fab.setAttribute("aria-expanded", "false");
    document.body.classList.remove("ai-open");
    fab.focus();
  }

  fab.addEventListener("click", function () { panel.hidden ? open() : close(); });
  panel.querySelector(".ai-close").addEventListener("click", close);
  panel.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });

  clearBtn.addEventListener("click", function () {
    if (busy) return;
    history = [];
    save();
    paint();
    input.focus();
  });

  form.addEventListener("submit", function (e) { e.preventDefault(); ask(input.value); });
  input.addEventListener("input", grow);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); }
  });

  log.addEventListener("click", function (e) {
    var starter = e.target.closest(".ai-starter");
    if (starter) { ask(starter.textContent); return; }

    var copy = e.target.closest(".ai-copy");
    if (copy) {
      var text = copy.parentNode.querySelector("pre").textContent;
      if (window.NourSite) window.NourSite.copyText(text, "Copied");
      copy.textContent = "Copied";
      setTimeout(function () { copy.textContent = "Copy"; }, 1600);
      return;
    }

    // A link to a guide on this site: show it in the page instead of reloading.
    var own = e.target.closest("a[data-own]");
    if (!own) return;
    var word = null;
    try { word = new URL(own.href).searchParams.get("word"); } catch (err) {}
    var search = document.getElementById("q");
    if (!word || !search) return;
    e.preventDefault();
    search.value = word;
    search.dispatchEvent(new Event("input", { bubbles: true }));
    if (!window.matchMedia("(min-width: 900px)").matches) close();
    search.scrollIntoView({ behavior: "smooth", block: "start" });
  });
})();
