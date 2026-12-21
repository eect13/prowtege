#!/usr/bin/env node
/**
 * Prowtege README screenshot gallery generator.
 * Serves the production `dist/` bundle locally and captures Light & Dark desktop + mobile screenshots
 * into `docs/screenshots/` using Playwright Chromium (or Edge/Chrome fallback on Windows).
 */
import http from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { platform } from "node:os";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const ROOT = process.cwd();
const DIST = join(ROOT, "dist");
const OUT = join(ROOT, "docs", "screenshots");
const WIN = platform() === "win32";
mkdirSync(OUT, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json",
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  let filePath = join(DIST, urlPath === "/" ? "index.html" : urlPath);
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = join(DIST, "index.html");
  }
  res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
  createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

async function launchBrowser() {
  for (const opts of [
    { headless: true, args: ["--disable-gpu"] },
    ...(WIN
      ? [
          { headless: true, channel: "msedge", args: ["--disable-gpu"] },
          { headless: true, channel: "chrome", args: ["--disable-gpu"] },
        ]
      : []),
  ]) {
    try {
      return await chromium.launch(opts);
    } catch {
      /* try next browser channel */
    }
  }
  throw new Error("Could not launch Chromium/Edge via Playwright.");
}

async function waitApp(page) {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForSelector("text=Pacific Harbor", { timeout: 60_000 });
  await page.waitForTimeout(700);
  await page.keyboard.press("Escape").catch(() => {});
}

async function shot(page, name) {
  const path = join(OUT, name);
  await page.screenshot({ path, fullPage: false, animations: "disabled" });
  console.log("wrote", path);
}

async function go(page, route) {
  await page.goto(`${BASE}${route}`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForSelector("text=Pacific Harbor", { timeout: 60_000 }).catch(() => null);
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape").catch(() => {});
}

const browser = await launchBrowser();
try {
  const desk = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "light",
  });
  const page = await desk.newPage();
  page.setDefaultTimeout(60_000);
  await page.addInitScript(() => {
    localStorage.setItem("prowtege-tutorial-seen", "1");
    localStorage.setItem("prowtege-theme", "light");
  });
  await waitApp(page);
  await shot(page, "desk.png");

  await go(page, "/register");
  await shot(page, "register.png");

  await go(page, "/forecast");
  await shot(page, "forecast.png");

  await go(page, "/reports");
  await page.getByRole("tab", { name: "Balance sheet" }).click();
  await page.waitForTimeout(350);
  await shot(page, "reports.png");

  await go(page, "/reconcile");
  await shot(page, "reconcile.png");

  await go(page, "/employees");
  await page.waitForTimeout(300);
  await shot(page, "employees.png");

  await go(page, "/close");
  await page.waitForTimeout(300);
  await shot(page, "close.png");

  await go(page, "/settings#tax");
  await page.waitForTimeout(350);
  await page
    .getByText(/Tax formula autochecker/i)
    .scrollIntoViewIfNeeded()
    .catch(() => {});
  await page.waitForTimeout(250);
  await shot(page, "options.png");

  // Dark desktop capture of Treasury Desk
  await page.evaluate(() => {
    localStorage.setItem("prowtege-theme", "dark");
    document.documentElement.classList.add("dark");
  });
  await go(page, "/");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForTimeout(300);
  await shot(page, "desk-dark.png");
  await desk.close();

  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "light",
  });
  const p = await phone.newPage();
  p.setDefaultTimeout(60_000);
  await p.addInitScript(() => {
    localStorage.setItem("prowtege-tutorial-seen", "1");
  });
  await waitApp(p);
  await shot(p, "desk-phone.png");

  await p.evaluate(() => {
    localStorage.setItem("prowtege-theme", "dark");
    document.documentElement.classList.add("dark");
  });
  await go(p, "/register");
  await p.evaluate(() => document.documentElement.classList.add("dark"));
  await p.waitForTimeout(350);
  await shot(p, "register-phone.png");
  await phone.close();
} finally {
  await browser.close();
  server.close();
}
console.log("README screenshots ready.");
