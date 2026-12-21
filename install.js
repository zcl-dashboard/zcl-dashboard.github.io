/* ZCL apps: "Install app" button + a one-time install suggestion.
   - Phones' browsers (Chrome, Edge, Samsung Internet) like to pop up their own install banner.
     We catch that event and stop it, so the browser never interrupts people on its own.
   - Instead every app shows a clear "Install app" button (bottom-left, next to the light/dark switch).
   - A small suggestion card appears ONCE per app on this device, after the person has been
     using the app for a while (not straight after login). "Not now" hides it for good.
   - Once the app is installed / opened from the home screen, the button and card disappear. */
(function () {
  var path = location.pathname.replace(/index\.html$/, "");
  var SEEN = "zcl_install_seen:" + path, DONE = "zcl_installed:" + path;
  var DELAY_MS = 45000; // the suggestion waits 45s so it never lands on the login screen
  var deferred = null, btn = null, card = null;

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k) { try { localStorage.setItem(k, "1"); } catch (e) {} }

  function standalone() {
    return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) ||
           window.navigator.standalone === true;
  }
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
            (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  // Stop the browser's own automatic banner; keep the event so our button can use it.
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
  });
  window.addEventListener("appinstalled", function () { set(DONE); set(SEEN); hideAll(); });

  if (standalone()) return; // already running as an installed app

  function css() {
    if (document.getElementById("zclInstallCss")) return;
    var s = document.createElement("style"); s.id = "zclInstallCss";
    s.textContent =
      "#zclInstallBtn{position:fixed;left:62px;bottom:12px;z-index:50;height:42px;padding:0 16px;" +
      "border:0;border-radius:21px;background:#12857a;color:#fff;font:600 14px system-ui,sans-serif;" +
      "cursor:pointer;box-shadow:0 3px 10px rgba(0,0,0,.25);display:flex;align-items:center;gap:6px}" +
      "#zclInstallBtn:focus-visible{outline:3px solid #f2a516;outline-offset:2px}" +
      ".zclInstallCard{position:fixed;left:12px;right:12px;bottom:66px;z-index:60;max-width:380px;" +
      "background:#fff;color:#17233a;border-radius:14px;padding:14px 16px;font:14px/1.45 system-ui,sans-serif;" +
      "box-shadow:0 8px 28px rgba(0,0,0,.28);border-top:4px solid #f2a516}" +
      ".zclInstallCard .t{display:block;font-weight:700;font-size:15px;margin-bottom:4px}" +
      ".zclInstallCard ol{margin:6px 0 0 18px;padding:0}" +
      ".zclInstallCard .row{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}" +
      ".zclInstallCard button{border:0;border-radius:8px;padding:8px 14px;font:600 14px system-ui,sans-serif;cursor:pointer}" +
      ".zclInstallCard .go{background:#12857a;color:#fff}.zclInstallCard .no{background:#eef3f9;color:#17233a}" +
      "@media print{#zclInstallBtn,.zclInstallCard{display:none!important}}";
    document.head.appendChild(s);
  }

  function appName() {
    return (document.title || "this ZCL app").replace(/^ZCL\s*/, "ZCL ");
  }

  function closeCard() { if (card) { card.remove(); card = null; } }
  function hideAll() { closeCard(); if (btn) { btn.remove(); btn = null; } }

  function showCard(steps) {
    closeCard();
    card = document.createElement("div");
    card.className = "zclInstallCard"; card.setAttribute("role", "dialog");
    var html = "<span class='t'>Install " + appName() + "</span>";
    if (steps) {
      html += "Add it to your home screen:<ol>" + steps.map(function (s) { return "<li>" + s + "</li>"; }).join("") +
              "</ol><div class='row'><button class='no'>OK</button></div>";
    } else {
      html += "Open it straight from your home screen, full-screen, like a normal app." +
              "<div class='row'><button class='no'>Not now</button><button class='go'>Install</button></div>";
    }
    card.innerHTML = html;
    card.querySelector(".no").onclick = function () { set(SEEN); closeCard(); };
    var go = card.querySelector(".go");
    if (go) go.onclick = function () { set(SEEN); closeCard(); install(); };
    document.body.appendChild(card);
  }

  function manualSteps() {
    if (ios) return ["Tap the <b>Share</b> button (square with an arrow)",
                     "Choose <b>Add to Home Screen</b>", "Tap <b>Add</b>"];
    return ["Open the browser menu <b>⋮</b> (top-right)",
            "Choose <b>Install app</b> or <b>Add to Home screen</b>", "Confirm"];
  }

  function install() {
    if (deferred) {
      var e = deferred; deferred = null;
      e.prompt();
      e.userChoice.then(function (r) { if (r && r.outcome === "accepted") { set(DONE); hideAll(); } })
                  .catch(function () {});
    } else {
      showCard(manualSteps()); // browser can't install directly (iPhone, Firefox...): show the steps
    }
  }

  function addButton() {
    if (get(DONE) || document.getElementById("zclInstallBtn")) return;
    css();
    btn = document.createElement("button");
    btn.id = "zclInstallBtn"; btn.type = "button";
    btn.innerHTML = "<span aria-hidden='true'>⬇</span> Install app";
    btn.title = "Install this app on your device";
    btn.onclick = install;
    document.body.appendChild(btn);

    if (!get(SEEN)) {
      setTimeout(function () {
        if (get(SEEN) || get(DONE) || standalone() || card) return;
        set(SEEN); // shown once, whatever the person does with it
        if (deferred) showCard(null); else showCard(manualSteps());
      }, DELAY_MS);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButton);
  else addButton();
})();
