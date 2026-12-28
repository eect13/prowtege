/**
 * Opt-in local App Lock (passcode/PIN) using Web Crypto PBKDF2-SHA256.
 * Stores only a random salt + derived hash in localStorage (never the plaintext passcode).
 * Disabled by default; unlocks per browser/app session via sessionStorage.
 */
const LOCK_KEY = "prowtege-app-lock-v1";
const SESSION_UNLOCK_KEY = "prowtege-app-unlocked-v1";
const LOCK_ITERATIONS = 150_000;

interface StoredLock {
  v: 1;
  salt: string;
  hash: string;
}

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveHash(passcode: string, salt: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Web Crypto API is unavailable.");
  const key = await subtle.importKey("raw", new TextEncoder().encode(passcode), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: LOCK_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return toB64(new Uint8Array(bits));
}

function readStoredLock(): StoredLock | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLock>;
    if (parsed.v === 1 && typeof parsed.salt === "string" && typeof parsed.hash === "string") {
      return parsed as StoredLock;
    }
    return null;
  } catch {
    return null;
  }
}

export function isAppLockEnabled(): boolean {
  return readStoredLock() !== null;
}

export function isSessionLocked(): boolean {
  if (!isAppLockEnabled()) return false;
  try {
    if (typeof sessionStorage === "undefined") return false;
    return sessionStorage.getItem(SESSION_UNLOCK_KEY) !== "1";
  } catch {
    return true;
  }
}

export function lockCurrentSession(): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(SESSION_UNLOCK_KEY);
  } catch {
    /* ignore */
  }
}

export async function enableAppLock(passcode: string): Promise<void> {
  if (passcode.trim().length < 4) {
    throw new Error("Passcode must be at least 4 characters.");
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hash = await deriveHash(passcode, salt);
  const record: StoredLock = { v: 1, salt: toB64(salt), hash };
  localStorage.setItem(LOCK_KEY, JSON.stringify(record));
  sessionStorage.setItem(SESSION_UNLOCK_KEY, "1");
}

export async function verifyAndUnlock(passcode: string): Promise<boolean> {
  const stored = readStoredLock();
  if (!stored) return true;
  const candidate = await deriveHash(passcode, fromB64(stored.salt));
  if (candidate.length !== stored.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ stored.hash.charCodeAt(i);
  }
  if (diff !== 0) return false;
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(SESSION_UNLOCK_KEY, "1");
  } catch {
    /* ignore */
  }
  return true;
}

export async function disableAppLock(currentPasscode: string): Promise<void> {
  const ok = await verifyAndUnlock(currentPasscode);
  if (!ok) throw new Error("Incorrect passcode.");
  localStorage.removeItem(LOCK_KEY);
  sessionStorage.removeItem(SESSION_UNLOCK_KEY);
}
