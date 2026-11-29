#!/usr/bin/env node
/**
 * Keep package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml, and src/lib/version.ts
 * pinned to the same version. Pass `--check` in CI to fail on drift without modifying files.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL("..", import.meta.url)));
const checkOnly = process.argv.includes("--check");

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = String(pkg.version || "").trim();
if (!version) {
  console.error("package.json missing version.");
  process.exit(1);
}

let drifted = false;

function syncFile(relPath, transform) {
  const full = join(ROOT, relPath);
  const prev = readFileSync(full, "utf8");
  const next = transform(prev);
  if (prev === next) return;
  if (checkOnly) {
    console.error(`Version drift in ${relPath} (expected ${version})`);
    drifted = true;
    return;
  }
  writeFileSync(full, next, "utf8");
  console.log(`Synced ${relPath} → ${version}`);
}

syncFile("src/lib/version.ts", (src) =>
  src.replace(/(export const APP_VERSION\s*=\s*)"[^"]*"/, `$1"${version}"`),
);

syncFile("src-tauri/tauri.conf.json", (src) =>
  src.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${version}"`),
);

syncFile("src-tauri/Cargo.toml", (src) =>
  src.replace(/(\[package\][\s\S]*?\nversion\s*=\s*)"[^"]*"/, `$1"${version}"`),
);

if (checkOnly && drifted) process.exit(1);
if (checkOnly) console.log(`All version files match ${version}.`);
