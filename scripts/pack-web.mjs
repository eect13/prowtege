#!/usr/bin/env node
/**
 * Static web pack: a folder with index.html, per-route HTML, and assets.
 * Snapshots the pure Vite 8 SPA build in dist/ into web/ with a hardened local static server.
 *
 *   node scripts/pack-web.mjs
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "node:os";
import { fileURLToPath } from "node:url";

import { buildsDir } from "./build-output.mjs";

const ROOT = join(fileURLToPath(new URL("..", import.meta.url)));
const OUT = buildsDir("web");
const STATIC = join(ROOT, "dist");
const WIN = platform() === "win32";
const NPM = WIN ? "npm.cmd" : "npm";

const ROUTES = [
  "/",
  "/register",
  "/banks",
  "/customers",
  "/vendors",
  "/employees",
  "/invoices",
  "/bills",
  "/receipts",
  "/checks",
  "/ledger",
  "/reports",
  "/settings",
  "/forecast",
  "/calendar",
  "/reconcile",
  "/close",
];

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", shell: false, env: process.env });
  return r.status ?? 1;
}

function routeFile(route) {
  if (route === "/") return join(OUT, "index.html");
  return join(OUT, route.slice(1), "index.html");
}

if (!existsSync(join(STATIC, "index.html"))) {
  console.log("No production build yet — building…");
  if (run(NPM, ["run", "build"]) !== 0) process.exit(1);
}

const indexHtml = readFileSync(join(STATIC, "index.html"), "utf8");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(STATIC, OUT, { recursive: true });

for (const route of ROUTES) {
  const file = routeFile(route);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, indexHtml);
  console.log(`  ${route} → ${file.slice(ROOT.endsWith("/") ? ROOT.length : ROOT.length + 1)}`);
}

writeFileSync(
  join(OUT, "serve.mjs"),
  `#!/usr/bin/env node
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const ROOT_PREFIX = ROOT.endsWith(sep) ? ROOT : ROOT + sep;
const PORT = Number(process.env.PORT || 4173);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};

function isInsideRoot(target) {
  const resolved = resolve(target);
  return resolved === ROOT || resolved.startsWith(ROOT_PREFIX);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }
  const rel = decoded.replace(/^\\/+/, "");
  let candidate = resolve(ROOT, rel || "index.html");
  if (!isInsideRoot(candidate)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    if (existsSync(candidate) && (await stat(candidate)).isDirectory()) {
      candidate = join(candidate, "index.html");
    }
  } catch {
    /* ignore */
  }
  if (!existsSync(candidate) || !isInsideRoot(candidate)) {
    const dirIndex = join(candidate, "index.html");
    candidate = existsSync(dirIndex) && isInsideRoot(dirIndex) ? dirIndex : join(ROOT, "index.html");
  }
  try {
    const body = await readFile(candidate);
    res.writeHead(200, {
      "content-type": TYPES[extname(candidate)] || "application/octet-stream",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("Prowtege static site → http://127.0.0.1:" + PORT + "/");
});
`,
);

writeFileSync(
  join(OUT, "README.md"),
  `# Prowtege Web (static HTML)

This folder is a snapshot of the Vite 8 SPA production build:

- \`index.html\` — desk
- \`register/index.html\`, \`banks/index.html\`, … — one HTML fallback per route
- \`assets/\` — hashed JS/CSS
- \`favicon.svg\`, \`favicon-dark.svg\`

It is **not** a \`file://\` app (ES modules require HTTP). Serve the folder locally with:

    node builds/web/serve.mjs

Or deploy \`dist/\` / \`builds/web/\` to any static host with an \`index.html\` fallback. Books stay in the browser that opened it.
`,
);

console.log(`\nWeb pack ready: ${OUT}`);
console.log("  Serve with: node builds/web/serve.mjs");
