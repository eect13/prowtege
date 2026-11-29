#!/usr/bin/env node
/**
 * Tauri `frontendDist` is `dist`.
 * Verify `dist/index.html` points to the hashed SPA bundle (never `/src/main.tsx`),
 * and synthesize a clean fallback if missing.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = dirname(import.meta.dirname);
const staticDir = join(root, "dist");
const indexPath = join(staticDir, "index.html");
const isTauri = Boolean(process.env.TAURI_ENV_PLATFORM || process.env.TAURI_ENV_FAMILY);

if (!isTauri) {
  process.exit(0);
}

if (!existsSync(staticDir)) {
  console.error("[tauri-index] no dist output — frontend pack did not run");
  process.exit(1);
}

function looksLikeDesktopShell(html) {
  return html.includes("prowtege-root") && /assets\/[^"' ]+\.js/.test(html) && !html.includes("/src/main.tsx");
}

if (existsSync(indexPath)) {
  const html = readFileSync(indexPath, "utf8");
  if (looksLikeDesktopShell(html)) {
    process.exit(0);
  }
}

const assetsDir = join(staticDir, "assets");
if (!existsSync(assetsDir)) {
  console.error("[tauri-index] no dist/assets/ — Vite did not emit a desktop bundle");
  process.exit(1);
}

const files = readdirSync(assetsDir);
const js = files.find((f) => /^index-.*\.js$/.test(f));
const css = files.find((f) => /^index-.*\.css$/.test(f)) || files.find((f) => /^styles-.*\.css$/.test(f)) || files.find((f) => f.endsWith(".css"));
if (!js) {
  console.error("[tauri-index] no index-*.js in dist/assets/");
  process.exit(1);
}

const html = `<!doctype html>
<html lang="en" class="antialiased">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, user-scalable=yes, viewport-fit=cover" />
    <title>Prowtege</title>
    <meta name="theme-color" content="#243542" />
    <link rel="icon" href="./favicon.ico" sizes="any" />
    <link rel="icon" type="image/svg+xml" href="./favicon.svg" media="(prefers-color-scheme: light)" />
    <link rel="icon" type="image/svg+xml" href="./favicon-dark.svg" media="(prefers-color-scheme: dark)" />
    <link rel="icon" type="image/png" sizes="32x32" href="./icon-32.png" />
    ${css ? `<link rel="stylesheet" href="./assets/${css}" />` : ""}
    <script>
      (function () {
        try {
          var k = "prowtege-theme";
          var t = localStorage.getItem(k);
          if (t !== "light" && t !== "dark") {
            var legacy = localStorage.getItem("finance-manager-theme");
            t = legacy === "light" || legacy === "dark" ? legacy : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
          }
          var d = t === "dark";
          var r = document.documentElement;
          r.classList.toggle("dark", d);
          r.style.colorScheme = d ? "dark" : "light";
        } catch (e) {}
      })();
    </script>
    <script>
      (function () {
        try {
          document.documentElement.setAttribute("data-list-density", "comfortable");
        } catch (e) {}
      })();
    </script>
    <script>
      (function () {
        try {
          var v = localStorage.getItem("prowtege-ui-zoom") ?? localStorage.getItem("finance-manager-ui-zoom");
          var n = v == null || v === "" ? 1 : Number(v);
          if (!isFinite(n)) n = 1;
          n = Math.min(1.5, Math.max(0.75, Math.round(n / 0.05) * 0.05));
          n = Number(n.toFixed(2));
          document.documentElement.style.setProperty("--app-ui-zoom", String(n));
        } catch (e) {}
      })();
    </script>
  </head>
  <body class="bg-background text-foreground">
    <div id="prowtege-root">Opening the books…</div>
    <script type="module" src="./assets/${js}"></script>
  </body>
</html>
`;

writeFileSync(indexPath, html);
