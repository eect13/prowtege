(function () {
  var root = document.documentElement;
  var themeToggle = document.getElementById("theme-toggle");
  var stageChips = document.querySelectorAll("[data-set-theme]");

  function applyTheme(next) {
    root.dataset.theme = next;
    try {
      localStorage.setItem("prowtege-site-theme", next);
    } catch {
      /* ignore private browsing quota */
    }
    stageChips.forEach(function (chip) {
      chip.classList.toggle("is-active", chip.getAttribute("data-set-theme") === next);
    });
  }

  applyTheme(root.dataset.theme === "dark" ? "dark" : "light");

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      applyTheme(root.dataset.theme === "dark" ? "light" : "dark");
    });
  }

  stageChips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      var target = chip.getAttribute("data-set-theme");
      if (target === "light" || target === "dark") applyTheme(target);
    });
  });

  // Interactive screenshot gallery tabs
  var tabButtons = document.querySelectorAll(".gallery-tabs [data-tab]");
  var panels = document.querySelectorAll(".gallery-stage [data-panel]");

  tabButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var id = btn.getAttribute("data-tab");
      tabButtons.forEach(function (b) {
        var active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      });
      panels.forEach(function (panel) {
        panel.classList.toggle("is-active", panel.getAttribute("data-panel") === id);
      });
    });
  });
})();
