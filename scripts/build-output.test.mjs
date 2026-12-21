import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildsDir, publishBuildFile } from "./build-output.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

test("default folder is <repo>/builds/<platform> and respects PROWTEGE_OUT_DIR", () => {
  assert.equal(buildsDir("windows", {}), join(REPO_ROOT, "builds", "windows"));
  assert.equal(buildsDir("android", { PROWTEGE_OUT_DIR: "/tmp/out" }), join("/tmp/out", "android"));
});

test("creates the folder and copies under the same name", () => {
  const src = join(mkdtempSync(join(tmpdir(), "bo-src-")), "Prowtege_4.0.0_x64-setup.exe");
  writeFileSync(src, "new");
  const out = join(mkdtempSync(join(tmpdir(), "bo-out-")), "windows");
  const r = publishBuildFile(src, out);
  assert.equal(r.archived, null);
  assert.equal(readFileSync(join(out, "Prowtege_4.0.0_x64-setup.exe"), "utf8"), "new");
});

test("archives an older differing file under archive/<name>-prev-YYYYMMDD-HHMM and never deletes it", () => {
  const srcDir = mkdtempSync(join(tmpdir(), "bo-src-"));
  const out = mkdtempSync(join(tmpdir(), "bo-out-"));
  const old = join(out, "app.msi");
  writeFileSync(old, "old");
  const when = new Date(2026, 9, 4, 9, 5);
  utimesSync(old, when, when);
  const src = join(srcDir, "app.msi");
  writeFileSync(src, "new");
  const r = publishBuildFile(src, out);
  assert.equal(r.archived, join(out, "archive", "app-prev-20261004-0905.msi"));
  assert.equal(readFileSync(join(out, "app.msi"), "utf8"), "new");
  assert.equal(readFileSync(r.archived, "utf8"), "old");

  utimesSync(join(out, "app.msi"), when, when);
  writeFileSync(src, "newer");
  const r2 = publishBuildFile(src, out);
  assert.equal(r2.archived, join(out, "archive", "app-prev-20261004-0905-2.msi"));
  assert.deepEqual(readdirSync(join(out, "archive")).sort(), [
    "app-prev-20261004-0905-2.msi",
    "app-prev-20261004-0905.msi",
  ]);
});

test("an identical file is left alone (no archive copy)", () => {
  const src = join(mkdtempSync(join(tmpdir(), "bo-src-")), "a.apk");
  writeFileSync(src, "same");
  const out = mkdtempSync(join(tmpdir(), "bo-out-"));
  publishBuildFile(src, out);
  const r = publishBuildFile(src, out);
  assert.equal(r.same, true);
  assert.deepEqual(readdirSync(out), ["a.apk"]);
});
