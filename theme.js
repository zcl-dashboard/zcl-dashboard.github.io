/* ZCL apps: light/dark switch. Loaded in <head> so the right theme is set before the page draws.
   Light is the default; the choice is remembered on this device for every ZCL app. */
(function () {
  var KEY = "zcl_theme", root = document.documentElement, t;
  try { t = localStorage.getItem(KEY); } catch (e) {}
  if (t !== "dark") t = "light";
  root.setAttribute("data-theme", t);

  function addButton() {
    if (document.getElementById("zclThemeBtn")) return;
    var b = document.createElement("button");
    b.id = "zclThemeBtn"; b.type = "button";
    function update() {
      var dark = root.getAttribute("data-theme") === "dark";
      b.textContent = dark ? "☀" : "☾";
      b.title = dark ? "Switch to light mode" : "Switch to dark mode";
      b.setAttribute("aria-label", b.title);
    }
    b.onclick = function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem(KEY, next); } catch (e) {}
      update();
      try { window.dispatchEvent(new Event("zcl-theme")); } catch (e) {}
    };
    update();
    document.body.appendChild(b);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButton);
  else addButton();
})();
