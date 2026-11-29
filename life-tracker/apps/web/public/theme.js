// Apply the saved theme before first paint to avoid a flash.
(function () {
  var t = "system";
  try {
    t = JSON.parse(localStorage.getItem("lt.prefs") || "{}").theme || "system";
  } catch (e) {}
  var host = document.documentElement.getAttribute("data-theme");
  var sys = host === "dark" || host === "light" ? host === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", t === "dark" || (t === "system" && sys));
})();
