export const ENCRYPTED_BACKUP_KIND = "prowtege-encrypted-backup";
const PBKDF2_ITERATIONS = 210_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export interface EncryptedBackupEnvelope {
  kind: typeof ENCRYPTED_BACKUP_KIND;
  version: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  cipher: "AES-256-GCM";
  salt: string;
  iv: string;
  ciphertext: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getSubtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) {
    throw new Error("Web Crypto API is unavailable in this environment.");
  }
  return c.subtle;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, [
    "deriveKey",
  ]);
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  );
}

/** Quickly detect whether a raw backup file string is a Prowtege AES-256-GCM encrypted envelope. */
export function isEncryptedBackup(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.includes(ENCRYPTED_BACKUP_KIND)) return false;
  try {
    const parsed = JSON.parse(trimmed) as Partial<EncryptedBackupEnvelope>;
    return (
      parsed.kind === ENCRYPTED_BACKUP_KIND &&
      parsed.version === 1 &&
      typeof parsed.salt === "string" &&
      typeof parsed.iv === "string" &&
      typeof parsed.ciphertext === "string"
    );
  } catch {
    return false;
  }
}

/** Encrypt a JSON backup string using PBKDF2-SHA256 (210,000 iterations) + AES-256-GCM. */
export async function encryptBackupPayload(
  plaintextJson: string,
  passphrase: string,
): Promise<string> {
  if (passphrase.length < 8) {
    throw new Error("Use a passphrase of at least 8 characters.");
  }
  const subtle = getSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS, ["encrypt"]);
  const cipherBuf = await subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintextJson),
  );
  const envelope: EncryptedBackupEnvelope = {
    kind: ENCRYPTED_BACKUP_KIND,
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
  return JSON.stringify(envelope, null, 2);
}

/** Decrypt a Prowtege encrypted backup envelope back into its original JSON backup string. */
export async function decryptBackupPayload(raw: string, passphrase: string): Promise<string> {
  if (!passphrase) throw new Error("Enter the backup passphrase.");
  let parsed: Partial<EncryptedBackupEnvelope>;
  try {
    parsed = JSON.parse(raw) as Partial<EncryptedBackupEnvelope>;
  } catch {
    throw new Error("Encrypted backup file is not valid JSON.");
  }
  if (
    parsed.kind !== ENCRYPTED_BACKUP_KIND ||
    parsed.version !== 1 ||
    parsed.cipher !== "AES-256-GCM" ||
    typeof parsed.salt !== "string" ||
    typeof parsed.iv !== "string" ||
    typeof parsed.ciphertext !== "string"
  ) {
    throw new Error("Unsupported or corrupted encrypted backup envelope.");
  }
  const iterations =
    typeof parsed.iterations === "number" &&
    Number.isFinite(parsed.iterations) &&
    parsed.iterations >= 100_000 &&
    parsed.iterations <= 2_000_000
      ? Math.round(parsed.iterations)
      : PBKDF2_ITERATIONS;
  const subtle = getSubtle();
  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const ciphertext = base64ToBytes(parsed.ciphertext);
  const key = await deriveAesKey(passphrase, salt, iterations, ["decrypt"]);
  try {
    const plainBuf = await subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error("Wrong passphrase or corrupted encrypted backup file.");
  }
}
