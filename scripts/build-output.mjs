/**
 * Organized project build outputs under Prowtege/builds/{windows,android,web}/
 * (gitignored). An existing file with the same name is never silently overwritten:
 * if its SHA-256 differs, the previous file is moved into `archive/<name>-prev-YYYYMMDD-HHMM<ext>`.
 */
import { createHash } from "node:crypto";
import {
  constants as fsConstants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
} from "node:fs";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL("..", import.meta.url)));

export function buildsDir(platform = "", env = process.env) {
  const base = env.PROWTEGE_OUT_DIR ? env.PROWTEGE_OUT_DIR : join(ROOT, "builds");
  return platform ? join(base, platform) : base;
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** `<dir>/archive/<name>-prev-YYYYMMDD-HHMM<ext>` from old file's mtime; adds -2, -3… if taken. */
export function freeArchiveName(dest, archiveDir) {
  const name = basename(dest);
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  const t = statSync(dest).mtime;
  const p2 = (n) => String(n).padStart(2, "0");
  const stamp = `${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}`;
  let candidate = join(archiveDir, `${stem}-prev-${stamp}${ext}`);
  for (let i = 2; existsSync(candidate); i++) {
    candidate = join(archiveDir, `${stem}-prev-${stamp}-${i}${ext}`);
  }
  return candidate;
}

/**
 * Copy `src` into `outDir` under its own filename. If a differing file already exists at `dest`,
 * moves it to `<outDir>/archive/` first. Returns `{ dest, archived, same }`.
 */
export function publishBuildFile(src, outDir) {
  mkdirSync(outDir, { recursive: true });
  const dest = join(outDir, basename(src));
  let archived = null;
  if (existsSync(dest)) {
    if (sha256(dest) === sha256(src)) return { dest, archived, same: true };
    const archiveDir = join(outDir, "archive");
    mkdirSync(archiveDir, { recursive: true });
    archived = freeArchiveName(dest, archiveDir);
    renameSync(dest, archived);
  }
  copyFileSync(src, dest, fsConstants.COPYFILE_EXCL);
  return { dest, archived, same: false };
}
