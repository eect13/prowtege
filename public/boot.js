(function () {
  try {
    var k = "prowtege-theme";
    var t = localStorage.getItem(k);
    if (t !== "light" && t !== "dark") {
      var legacy = localStorage.getItem("finance-manager-theme");
      t =
        legacy === "light" || legacy === "dark"
          ? legacy
          : window.matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light";
      try {
        localStorage.setItem(k, t);
      } catch {
        /* private mode */
      }
    }
    var d = t === "dark";
    var r = document.documentElement;
    r.classList.toggle("dark", d);
    r.style.colorScheme = d ? "dark" : "light";
  } catch {
    /* ignore */
  }
})();
(function () {
  try {
    try {
      localStorage.removeItem("finance-manager-list-density");
    } catch {
      /* ignore */
    }
    document.documentElement.setAttribute("data-list-density", "comfortable");
  } catch {
    /* ignore */
  }
})();
(function () {
  try {
    var k = "prowtege-ui-zoom";
    var v = localStorage.getItem(k);
    if (v == null || v === "") v = localStorage.getItem("finance-manager-ui-zoom");
    var n = v == null || v === "" ? 1 : Number(v);
    if (!isFinite(n)) n = 1;
    n = Math.min(1.5, Math.max(0.75, Math.round(n / 0.05) * 0.05));
    n = Number(n.toFixed(2));
    document.documentElement.style.setProperty("--app-ui-zoom", String(n));
  } catch {
    /* ignore */
  }
})();
