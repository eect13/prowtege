/**
 * Shared localStorage preference helpers that migrate legacy `finance-manager-*`
 * keys to `prowtege-*` transparently on read/write.
 */

const NEW_PREFIX = "prowtege-";
const LEGACY_PREFIX = "finance-manager-";

export function legacyKeyFor(key: string): string | undefined {
  if (!key.startsWith(NEW_PREFIX)) return undefined;
  return `${LEGACY_PREFIX}${key.slice(NEW_PREFIX.length)}`;
}

export function migrateKeyName(key: string): { key: string; legacyKey?: string } {
  if (key.startsWith(LEGACY_PREFIX)) {
    return {
      key: `${NEW_PREFIX}${key.slice(LEGACY_PREFIX.length)}`,
      legacyKey: key,
    };
  }
  return { key, legacyKey: legacyKeyFor(key) };
}

export function readStoragePref(key: string, explicitLegacy?: string): string | null {
  if (typeof window === "undefined") return null;
  const resolved = migrateKeyName(key);
  const fallback = explicitLegacy ?? resolved.legacyKey;
  try {
    const direct = window.localStorage.getItem(resolved.key);
    if (direct !== null) return direct;
    if (fallback) return window.localStorage.getItem(fallback);
    return null;
  } catch {
    return null;
  }
}

export function writeStoragePref(key: string, value: string, explicitLegacy?: string): void {
  if (typeof window === "undefined") return;
  const resolved = migrateKeyName(key);
  const fallback = explicitLegacy ?? resolved.legacyKey;
  try {
    window.localStorage.setItem(resolved.key, value);
    if (fallback && fallback !== resolved.key) {
      window.localStorage.removeItem(fallback);
    }
  } catch {
    /* quota or private mode */
  }
}

export function removeStoragePref(key: string, explicitLegacy?: string): void {
  if (typeof window === "undefined") return;
  const resolved = migrateKeyName(key);
  const fallback = explicitLegacy ?? resolved.legacyKey;
  try {
    window.localStorage.removeItem(resolved.key);
    if (fallback && fallback !== resolved.key) {
      window.localStorage.removeItem(fallback);
    }
  } catch {
    /* private mode */
  }
}
