#!/usr/bin/env node
/**
 * Regenerate Prowtege Android adaptive / legacy launcher mipmaps with the ₱ money bag.
 * Renders the crisp vector SVG with Playwright Chromium (or Edge/Chrome fallback on Windows):
 * - Adaptive foreground (transparent background, 62% safe-zone mark inside 108dp canvas)
 * - Legacy & round icons (#243542 opaque navy background, 84% mark)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "src-tauri", "icons", "android");
const WIN = platform() === "win32";
const NAVY = "#243542";
const CREAM = "#f6f3ec";

const DENSITIES = {
  "mipmap-mdpi": { launcher: 48, foreground: 108 },
  "mipmap-hdpi": { launcher: 72, foreground: 162 },
  "mipmap-xhdpi": { launcher: 96, foreground: 216 },
  "mipmap-xxhdpi": { launcher: 144, foreground: 324 },
  "mipmap-xxxhdpi": { launcher: 192, foreground: 432 },
};

const BAG_ICON_PATH =
  "M29.93 7.84Q30.96 7.5 32.59 7.62Q34.21 7.74 35 8.19Q35.78 8.64 36.27 9.19Q36.76 9.73 38.41 10.09Q40.05 10.44 40.97 11.13Q41.88 11.81 41.99 13Q42.1 14.2 41.77 14.88Q41.43 15.55 41.23 15.58Q41.03 15.61 41 15.8Q40.98 16 39.84 17.13Q38.7 18.27 32.02 18.28Q25.34 18.29 23.84 16.7Q22.35 15.1 22.12 14.63Q21.89 14.16 21.89 13.23Q21.89 12.3 22.25 11.71Q22.6 11.11 23.64 10.65Q24.67 10.2 25.73 10.08Q26.79 9.96 27.84 9.07Q28.9 8.19 29.93 7.84Z M24.63 19.44Q25.12 19.19 32 19.19Q38.88 19.19 39.24 19.31Q39.6 19.43 39.95 19.89Q40.3 20.35 40.3 20.76Q40.3 21.17 39.95 21.64Q39.6 22.1 38.95 22.31Q38.31 22.52 39.34 23.55Q40.36 24.57 40.54 24.59Q40.72 24.6 41.66 25.71Q42.61 26.82 42.8 26.84Q43 26.87 44.35 28.55Q45.7 30.24 46.38 31.37Q47.05 32.49 48.18 35.32Q49.31 38.15 49.53 39.39Q49.76 40.63 49.76 42.68Q49.76 44.73 49.53 45.85Q49.31 46.98 48.74 48.23Q48.17 49.49 47.61 50.28Q47.05 51.06 45.46 52.42Q43.87 53.79 42.74 54.35Q41.62 54.91 39.02 55.59Q36.41 56.28 32.9 56.39Q29.39 56.5 27.7 56.27Q26.02 56.05 24.2 55.48Q22.38 54.91 20.91 54.13Q19.45 53.34 18.2 52.2Q16.95 51.06 16.28 50.05Q15.61 49.04 15.15 48.01Q14.69 46.98 14.46 45.85Q14.24 44.73 14.24 42.56Q14.24 40.4 14.46 39.27Q14.69 38.15 15.26 36.45Q15.83 34.74 17.07 32.49Q18.3 30.24 19.65 28.55Q21 26.87 23.34 24.7Q25.69 22.52 25.05 22.31Q24.4 22.1 24.04 21.62Q23.68 21.13 23.91 20.41Q24.15 19.68 24.63 19.44Z M30.79 29.98Q27.65 29.98 27.24 30.23Q26.84 30.47 26.61 32.11Q26.37 33.76 25.3 33.78Q24.22 33.8 23.95 34.06Q23.68 34.33 23.69 34.61Q23.7 34.88 23.94 35.12Q24.18 35.36 25.05 35.41Q25.93 35.46 25.91 36.09Q25.89 36.71 25.16 36.72Q24.44 36.72 24.06 36.98Q23.68 37.25 23.81 37.65Q23.95 38.05 24.83 38.1Q25.71 38.15 25.14 41.3Q24.58 44.45 24.4 46.88Q24.22 49.31 25.28 49.3Q26.34 49.29 26.91 48.72Q27.49 48.14 27.72 46.07Q27.95 44 28.2 43.17Q28.45 42.35 30.74 42.34Q33.04 42.34 33.85 42.11Q34.66 41.88 35.44 41.43Q36.23 40.98 36.8 40.4Q37.38 39.82 37.75 38.95Q38.11 38.08 39.06 38.08Q40.01 38.07 40.16 37.91Q40.32 37.76 40.3 37.36Q40.27 36.96 39.4 36.8Q38.52 36.64 38.53 36.02Q38.53 35.41 39.29 35.27Q40.05 35.13 40.17 34.71Q40.3 34.29 40.04 34.05Q39.78 33.8 39.06 33.79Q38.34 33.78 38.09 33.14Q37.83 32.49 37.03 31.69Q36.23 30.89 35.08 30.44Q33.94 29.98 30.79 29.98Z M29.73 33.13Q29.84 32.45 31.33 32.45Q32.81 32.45 33.39 32.68Q33.98 32.91 34.34 33.31Q34.7 33.71 32.16 33.75Q29.61 33.8 29.73 33.13Z M29.27 36.05Q29.39 35.37 32.34 35.37Q35.29 35.37 35.33 36Q35.37 36.64 32.27 36.68Q29.16 36.72 29.27 36.05Z M29.01 38.23Q29.16 38.07 31.93 38.14Q34.7 38.21 34.45 38.58Q34.21 38.95 33.4 39.3Q32.59 39.64 30.77 39.64Q28.94 39.64 28.9 39.01Q28.85 38.38 29.01 38.23Z";

function drawAndroidHtml(size, transparent, safeScale) {
  const padPct = ((1 - safeScale) / 2) * 100;
  const markSizePct = safeScale * 100;
  const bg = transparent ? "transparent" : NAVY;
  return `<!doctype html>
<style>
  html, body { margin: 0; padding: 0; width: ${size}px; height: ${size}px; overflow: hidden; background: ${bg}; position: relative; }
  svg { position: absolute; left: ${padPct}%; top: ${padPct}%; width: ${markSizePct}%; height: ${markSizePct}%; display: block; }
</style>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" shape-rendering="geometricPrecision">
  <path fill="${CREAM}" fill-rule="evenodd" d="${BAG_ICON_PATH}"/>
</svg>`;
}

async function launchBrowser() {
  for (const opts of [
    { args: ["--disable-gpu"] },
    ...(WIN
      ? [
          { channel: "msedge", args: ["--disable-gpu"] },
          { channel: "chrome", args: ["--disable-gpu"] },
        ]
      : []),
  ]) {
    try {
      return await chromium.launch(opts);
    } catch {
      /* try next browser channel */
    }
  }
  throw new Error(
    "Could not launch Chromium/Edge via Playwright to rasterize Android launcher icons.",
  );
}

const browser = await launchBrowser();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function renderPng(size, transparent, safeScale) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(drawAndroidHtml(size, transparent, safeScale), { waitUntil: "load" });
  return Buffer.from(await page.screenshot({ type: "png", omitBackground: transparent }));
}

try {
  mkdirSync(join(OUT, "values"), { recursive: true });
  writeFileSync(
    join(OUT, "values", "ic_launcher_background.xml"),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="ic_launcher_background">${NAVY}</color>\n</resources>\n`,
  );

  for (const [folder, sizes] of Object.entries(DENSITIES)) {
    const dir = join(OUT, folder);
    mkdirSync(dir, { recursive: true });
    const fg = await renderPng(sizes.foreground, true, 0.62);
    writeFileSync(join(dir, "ic_launcher_foreground.png"), fg);
    const full = await renderPng(sizes.launcher, false, 0.84);
    writeFileSync(join(dir, "ic_launcher.png"), full);
    writeFileSync(join(dir, "ic_launcher_round.png"), full);
  }
} finally {
  await browser.close();
}

console.log(
  "Prowtege Android launcher icons generated: ₱ money bag (adaptive FG 62%, legacy 84%).",
);
