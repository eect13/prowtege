#!/usr/bin/env node
/**
 * Generate or verify Prowtege's permanent Android release signing keystore
 * outside git at:
 *   %USERPROFILE%\.prowtege-signing\prowtege-release.keystore  (Windows)
 *   ~/.prowtege-signing/prowtege-release.keystore              (macOS / Linux)
 *
 * Usage:
 *   node scripts/setup-android-signing.mjs
 */
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";

const WIN = platform() === "win32";
const SIGN_DIR = join(homedir(), ".prowtege-signing");
const KEYSTORE_PATH = join(SIGN_DIR, "prowtege-release.keystore");
const CONFIG_PATH = join(SIGN_DIR, "signing.json");
const README_PATH = join(SIGN_DIR, "README-BACKUP-THIS-KEYSTORE.txt");
const DEFAULT_ALIAS = "prowtege-release";

function findKeytool() {
  const exe = WIN ? "keytool.exe" : "keytool";
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(join(process.env.JAVA_HOME, "bin", exe));
  if (WIN) {
    for (const root of [
      "C:\\Program Files\\Microsoft",
      "C:\\Program Files\\Eclipse Adoptium",
      "C:\\Program Files\\Java",
    ]) {
      if (!existsSync(root)) continue;
      for (const name of readdirSync(root)) {
        if (/17/.test(name)) candidates.push(join(root, name, "bin", exe));
      }
    }
  }
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return exe;
}

function getFingerprint(keytool, ksPath, storePass, alias) {
  const res = spawnSync(
    keytool,
    ["-list", "-v", "-keystore", ksPath, "-storepass", storePass, "-alias", alias],
    { encoding: "utf8", windowsHide: true },
  );
  if (res.status !== 0) {
    throw new Error(`keytool -list failed:\n${res.stderr || res.stdout}`);
  }
  const sha256 = /SHA256:\s*([0-9A-Fa-f:]+)/.exec(res.stdout || "")?.[1] || "";
  const owner = /Owner:\s*(.+)/.exec(res.stdout || "")?.[1]?.trim() || "";
  const validUntil = /until:\s*(.+)/.exec(res.stdout || "")?.[1]?.trim() || "";
  return { sha256, owner, validUntil };
}

function restrictPermissions(dirPath, files) {
  if (!WIN) {
    try {
      chmodSync(dirPath, 0o700);
      for (const f of files) chmodSync(f, 0o600);
    } catch {
      /* best effort */
    }
    return;
  }
  const user = process.env.USERNAME || "";
  if (!user) return;
  for (const target of [dirPath, ...files]) {
    const res = spawnSync("icacls", [target, "/inheritance:r", "/grant:r", `${user}:(F)`], {
      stdio: "ignore",
      windowsHide: true,
    });
    if (res.status !== 0) {
      console.warn(
        `  Warning: could not restrict NTFS permissions on ${target} (icacls exit ${res.status}).`,
      );
    }
  }
}

const keytool = findKeytool();
mkdirSync(SIGN_DIR, { recursive: true });

if (existsSync(KEYSTORE_PATH) && existsSync(CONFIG_PATH)) {
  const cfg = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  const info = getFingerprint(
    keytool,
    cfg.keystorePath || KEYSTORE_PATH,
    cfg.storePassword,
    cfg.keyAlias || DEFAULT_ALIAS,
  );
  console.log("Permanent Android release keystore already configured:");
  console.log(`  Keystore:    ${cfg.keystorePath || KEYSTORE_PATH}`);
  console.log(`  Alias:       ${cfg.keyAlias || DEFAULT_ALIAS}`);
  console.log(`  Owner:       ${info.owner}`);
  console.log(`  Valid until: ${info.validUntil}`);
  console.log(`  SHA-256:     ${info.sha256}`);
  process.exit(0);
}

const storePassword = randomBytes(18).toString("base64url");
const keyPassword = storePassword;
const dname = "CN=Eric Emerson Tan, OU=Prowtege, O=Prowtege, L=Manila, ST=NCR, C=PH";

console.log(`Generating permanent 2048-bit PKCS12 release keystore at:\n  ${KEYSTORE_PATH}`);
const gen = spawnSync(
  keytool,
  [
    "-genkeypair",
    "-v",
    "-storetype",
    "PKCS12",
    "-keystore",
    KEYSTORE_PATH,
    "-alias",
    DEFAULT_ALIAS,
    "-keyalg",
    "RSA",
    "-keysize",
    "2048",
    "-validity",
    "10000",
    "-storepass",
    storePassword,
    "-keypass",
    keyPassword,
    "-dname",
    dname,
  ],
  { encoding: "utf8", windowsHide: true },
);

if (gen.status !== 0 || !existsSync(KEYSTORE_PATH)) {
  console.error("Failed generating release keystore:\n", gen.stderr || gen.stdout);
  process.exit(1);
}

const info = getFingerprint(keytool, KEYSTORE_PATH, storePassword, DEFAULT_ALIAS);
const cfg = {
  keystorePath: KEYSTORE_PATH,
  keyAlias: DEFAULT_ALIAS,
  storePassword,
  keyPassword,
  createdAt: new Date().toISOString(),
  sha256: info.sha256,
  owner: info.owner,
  validUntil: info.validUntil,
};
writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
writeFileSync(
  README_PATH,
  [
    "PROWTEGE PERMANENT ANDROID RELEASE SIGNING KEYSTORE",
    "===================================================",
    "",
    "KEEP THIS FOLDER BACKED UP SECURELY (e.g. encrypted USB or password manager).",
    "NEVER commit prowtege-release.keystore or signing.json to git or share publicly.",
    "",
    "Why this matters:",
    "- Android requires every future APK/AAB update for app.prowtege.desktop to be",
    "  signed with the exact same key. Losing this file means existing installs",
    "  cannot upgrade in place and Google Play uploads will be rejected.",
    "",
    `Keystore:    ${KEYSTORE_PATH}`,
    `Alias:       ${DEFAULT_ALIAS}`,
    `Created:     ${cfg.createdAt}`,
    `Valid until: ${info.validUntil}`,
    `SHA-256:     ${info.sha256}`,
    "",
  ].join("\n"),
  "utf8",
);

restrictPermissions(SIGN_DIR, [KEYSTORE_PATH, CONFIG_PATH, README_PATH]);

console.log("\nRelease keystore created and locked to current user:");
console.log(`  Keystore:    ${KEYSTORE_PATH}`);
console.log(`  Config:      ${CONFIG_PATH}`);
console.log(`  Alias:       ${DEFAULT_ALIAS}`);
console.log(`  Valid until: ${info.validUntil}`);
console.log(`  SHA-256:     ${info.sha256}`);
console.log("\nIMPORTANT: Back up the .prowtege-signing folder to a safe offline location.");
