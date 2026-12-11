#!/usr/bin/env node
/**
 * Static web pack: a folder with index.html, per-route HTML, and assets.
 * Snapshots the Vite 8 SPA production build into builds/web/ (or --out <dir>)
 * with a hardened local static server supporting free-port fallback, --open, and --lan.
 *
 * Usage:
 *   node scripts/pack-web.mjs
 *   node scripts/pack-web.mjs --force
 *   node scripts/pack-web.mjs --out docs/app --base /prowtege/app/ --no-server
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { platform } from "node:os";
import { fileURLToPath } from "node:url";

import { buildsDir } from "./build-output.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STATIC = join(ROOT, "dist");
const WIN = platform() === "win32";
const NPM = WIN ? "npm.cmd" : "npm";

function parseArgs(argv) {
  let outArg = "";
  let basePath = "";
  let force = false;
  let noServer = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--force" || a === "--rebuild") force = true;
    else if (a === "--no-server") noServer = true;
    else if (a === "--out" && argv[i + 1]) {
      outArg = argv[++i];
    } else if (a === "--base" && argv[i + 1]) {
      basePath = argv[++i];
    }
  }
  const outDir = outArg
    ? isAbsolute(outArg)
      ? outArg
      : resolve(ROOT, outArg)
    : buildsDir("web");
  return { outDir, basePath, force, noServer };
}

const { outDir: OUT, basePath, force, noServer } = parseArgs(process.argv.slice(2));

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
    const childMax = newestMtimeMs(join(target, name));
    if (childMax > max) max = childMax;
  }
  return max;
}

function isDistStale() {
  const distIndex = join(STATIC, "index.html");
  if (!existsSync(distIndex)) return true;
  const distMtime = statSync(distIndex).mtimeMs;
  const watchTargets = [
    join(ROOT, "src"),
    join(ROOT, "public"),
    join(ROOT, "index.html"),
    join(ROOT, "package.json"),
    join(ROOT, "vite.config.ts"),
  ];
  return watchTargets.some((t) => newestMtimeMs(t) > distMtime);
}

function run(cmd, args, extraEnv = {}) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: "inherit",
    shell: WIN && /\.(cmd|bat)$/i.test(cmd),
    env: { ...process.env, ...extraEnv },
  });
  return r.status ?? 1;
}

function routeFile(route) {
  if (route === "/") return join(OUT, "index.html");
  return join(OUT, route.slice(1), "index.html");
}

const needBuild = force || Boolean(basePath) || isDistStale();
if (needBuild) {
  console.log(
    basePath
      ? `Building production bundle (base=${basePath})…`
      : "Building fresh production bundle…",
  );
  const status = run(NPM, ["run", "build"], basePath ? { PROWTEGE_BASE_PATH: basePath } : {});
  if (status !== 0) process.exit(status);
}

const indexHtml = readFileSync(join(STATIC, "index.html"), "utf8");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(STATIC, OUT, { recursive: true });

const basePrefix = basePath
  ? basePath.endsWith("/")
    ? basePath
    : `${basePath}/`
  : "/";

for (const route of ROUTES) {
  const file = routeFile(route);
  mkdirSync(dirname(file), { recursive: true });
  const routeHtml =
    route === "/"
      ? indexHtml
      : indexHtml.replace(/(href|src)="\.\//g, `$1="${basePrefix}`);
  writeFileSync(file, routeHtml);
  console.log(`  ${route} → ${relative(ROOT, file)}`);
}

if (!noServer) {
  writeFileSync(
    join(OUT, "serve.mjs"),
    `#!/usr/bin/env node
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { networkInterfaces, platform } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const ROOT_PREFIX = ROOT.endsWith(sep) ? ROOT : ROOT + sep;
const ARGS = new Set(process.argv.slice(2));
const START_PORT = Number(process.env.PORT || 4173);
const LAN = ARGS.has("--lan");
const OPEN = ARGS.has("--open");
const HOST = LAN ? "0.0.0.0" : "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};

function isInsideRoot(target) {
  const resolved = resolve(target);
  return resolved === ROOT || resolved.startsWith(ROOT_PREFIX);
}

function openBrowser(url) {
  const os = platform();
  try {
    if (os === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    } else if (os === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    /* user can open the printed URL manually */
  }
}

function lanAddresses() {
  const nets = networkInterfaces();
  const out = [];
  for (const entries of Object.values(nets)) {
    for (const item of entries || []) {
      if (item.family === "IPv4" && !item.internal) out.push(item.address);
    }
  }
  return out;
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
      "cache-control": extname(candidate) === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

function listenWithFallback(port, attemptsLeft = 20) {
  server.once("error", (err) => {
    if (err && err.code === "EADDRINUSE" && attemptsLeft > 0) {
      listenWithFallback(port + 1, attemptsLeft - 1);
      return;
    }
    console.error("Failed to start server:", err);
    process.exit(1);
  });
  server.listen(port, HOST, () => {
    const localUrl = "http://127.0.0.1:" + port + "/";
    console.log("\\nProwtege local web preview is running:");
    console.log("  Local:  " + localUrl);
    if (LAN) {
      for (const ip of lanAddresses()) {
        console.log("  Phone:  http://" + ip + ":" + port + "/");
      }
    }
    console.log("\\nPress Ctrl+C or close this window to stop.\\n");
    if (OPEN) openBrowser(localUrl);
  });
}

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});

listenWithFallback(START_PORT);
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

It is **not** a \`file://\` app (ES modules require HTTP). Launch locally in one click via \`preview-web.bat\` at the repo root, or serve directly with:

\`\`\`bash
node serve.mjs --open
\`\`\`
`,
  );
}

console.log(`\nWeb pack ready: ${OUT}`);
if (!noServer) {
  console.log(`  Serve with: node ${relative(ROOT, join(OUT, "serve.mjs"))} --open`);
}
