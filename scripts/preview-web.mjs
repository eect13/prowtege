#!/usr/bin/env node
/**
 * 1-click local web preview for Prowtege.
 * - Installs npm packages if node_modules is missing
 * - Auto-builds & packs builds/web/ when missing or when source files changed
 * - Starts the local static server on a free port (4173+) and opens the default browser
 *
 * Usage:
 *   node scripts/preview-web.mjs            # build if stale, start server, open browser
 *   node scripts/preview-web.mjs --rebuild  # force fresh production build first
 *   node scripts/preview-web.mjs --lan      # also expose on local Wi-Fi for phone testing
 *   node scripts/preview-web.mjs --no-open  # start server without auto-opening browser
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { platform } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildsDir } from "./build-output.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const WIN = platform() === "win32";
const NPM = WIN ? "npm.cmd" : "npm";
const WEB_DIR = buildsDir("web");
const SERVE_FILE = join(WEB_DIR, "serve.mjs");
const ARGS = new Set(process.argv.slice(2));

const FORCE_REBUILD = ARGS.has("--rebuild") || ARGS.has("--force");
const LAN = ARGS.has("--lan");
const NO_OPEN = ARGS.has("--no-open");

function newestMtimeMs(target) {
  if (!existsSync(target)) return 0;
  let st;
  try {
    st = statSync(target);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.mtimeMs;
  let max = st.mtimeMs;
  for (const name of readdirSync(target)) {
    if (name === "node_modules" || name === ".git") continue;
    const child = newestMtimeMs(join(target, name));
    if (child > max) max = child;
  }
  return max;
}

function webPackNeedsBuild() {
  if (FORCE_REBUILD) return true;
  if (!existsSync(SERVE_FILE) || !existsSync(join(WEB_DIR, "index.html"))) return true;
  const packMtime = statSync(join(WEB_DIR, "index.html")).mtimeMs;
  const inputs = [
    join(ROOT, "src"),
    join(ROOT, "public"),
    join(ROOT, "index.html"),
    join(ROOT, "package.json"),
    join(ROOT, "vite.config.ts"),
  ];
  return inputs.some((p) => newestMtimeMs(p) > packMtime);
}

if (!existsSync(join(ROOT, "node_modules"))) {
  console.log("Installing npm packages (first run)…");
  const install = spawnSync(NPM, ["install"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: WIN,
    env: process.env,
  });
  if ((install.status ?? 1) !== 0) process.exit(install.status ?? 1);
}

if (webPackNeedsBuild()) {
  console.log("Preparing up-to-date local web bundle…");
  const packArgs = [join(ROOT, "scripts", "pack-web.mjs")];
  if (FORCE_REBUILD) packArgs.push("--force");
  const pack = spawnSync(process.execPath, packArgs, {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  if ((pack.status ?? 1) !== 0) process.exit(pack.status ?? 1);
} else {
  console.log("Local web bundle is up to date.");
}

const serveArgs = [SERVE_FILE];
if (!NO_OPEN) serveArgs.push("--open");
if (LAN) serveArgs.push("--lan");

const child = spawn(process.execPath, serveArgs, {
  cwd: WEB_DIR,
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code) => process.exit(code ?? 0));
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));
