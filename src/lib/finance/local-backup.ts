import { contentFingerprint } from "./audit-cap";
import { normalizeBooks } from "./normalize";
import type { FinanceData } from "./types";

const DB_NAME = "prowtege-local-backup";
const LEGACY_DB_NAME = "finance-manager-local-backup";
const STORE = "companies";

export type LocalCopy = {
  id: string;
  savedAt: string;
  data: FinanceData;
  /** Fingerprint of serialized books — skip put when unchanged. */
  hash?: string;
};

const openDbPromises = new Map<string, Promise<IDBDatabase>>();

function getDb(dbName = DB_NAME): Promise<IDBDatabase> {
  const existing = openDbPromises.get(dbName);
  if (existing) return existing;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        openDbPromises.delete(dbName);
        db.close();
      };
      db.onclose = () => {
        openDbPromises.delete(dbName);
      };
      resolve(db);
    };
    req.onerror = () => {
      openDbPromises.delete(dbName);
      reject(req.error ?? new Error("Local backup store failed"));
    };
  });
  openDbPromises.set(dbName, pending);
  return pending;
}

function idbOp<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
  dbName = DB_NAME,
): Promise<T> {
  return getDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(STORE, mode);
        } catch (err) {
          openDbPromises.delete(dbName);
          reject(err);
          return;
        }
        const req = fn(tx.objectStore(STORE));
        let result: T | undefined;
        req.onsuccess = () => {
          result = req.result as T;
        };
        req.onerror = () => {
          reject(req.error ?? new Error("Local backup request failed"));
        };
        tx.oncomplete = () => {
          resolve(result as T);
        };
        tx.onerror = () => {
          reject(tx.error ?? new Error("Local backup transaction failed"));
        };
      }),
  );
}

async function hasLegacyDb(): Promise<boolean> {
  if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return false;
  try {
    const list = await indexedDB.databases();
    return list.some((d) => d.name === LEGACY_DB_NAME);
  } catch {
    return false;
  }
}

function asCopy(raw: unknown): LocalCopy | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.savedAt !== "string") return null;
  try {
    return {
      id: o.id,
      savedAt: o.savedAt,
      data: normalizeBooks(o.data),
      hash: typeof o.hash === "string" ? o.hash : undefined,
    };
  } catch {
    return null;
  }
}

const lastHash = new Map<string, string>();
const lastCompanyRef = new Map<string, FinanceData>();
const fingerprintCache = new WeakMap<FinanceData, string>();
let backupQueue: Promise<void> = Promise.resolve();

function fingerprintData(data: FinanceData): string {
  const cached = fingerprintCache.get(data);
  if (cached) return cached;
  const hash = contentFingerprint(data);
  fingerprintCache.set(data, hash);
  return hash;
}

/** Returns true when a company contains real user/sample books rather than a blank shell. */
export function hasSubstantiveBooks(data: FinanceData | null | undefined): boolean {
  if (!data || !data.settings) return false;
  return (
    (data.journals?.length ?? 0) > 0 ||
    (data.banks?.length ?? 0) > 0 ||
    (data.customers?.length ?? 0) > 0 ||
    (data.vendors?.length ?? 0) > 0 ||
    (data.employees?.length ?? 0) > 0 ||
    (data.invoices?.length ?? 0) > 0 ||
    (data.bills?.length ?? 0) > 0 ||
    (data.receipts?.length ?? 0) > 0 ||
    (data.checks?.length ?? 0) > 0 ||
    (data.budgetItems?.length ?? 0) > 0 ||
    (data.recurrences?.length ?? 0) > 0
  );
}

/** One timestamped snapshot per company. Survives Remove company / Remove sample / Start blank. */
export async function writeLocalBackup(
  id: string,
  data: FinanceData,
  force = false,
): Promise<void> {
  if (typeof indexedDB === "undefined" || !id || !data?.settings) return;
  const run = backupQueue.then(async () => {
    if (!force && lastCompanyRef.get(id) === data) return;
    const hash = fingerprintData(data);
    if (!force && lastHash.get(id) === hash) {
      lastCompanyRef.set(id, data);
      return;
    }
    if (!force && !hasSubstantiveBooks(data)) {
      try {
        const existing = asCopy(await idbOp<unknown>("readonly", (store) => store.get(id)));
        if (existing && hasSubstantiveBooks(existing.data)) return;
      } catch {
        /* ignore */
      }
    }
    const row: LocalCopy = { id, savedAt: new Date().toISOString(), data, hash };
    await idbOp("readwrite", (store) => store.put(row));
    lastHash.set(id, hash);
    lastCompanyRef.set(id, data);
  });
  backupQueue = run.catch(() => undefined);
  return run;
}

export async function writeLocalBackups(companies: Record<string, FinanceData>): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const run = backupQueue.then(async () => {
    const entries = Object.entries(companies).filter(([, data]) => data?.settings);
    const changed: Array<[string, FinanceData, string]> = [];
    for (const [id, data] of entries) {
      if (lastCompanyRef.get(id) === data) continue;
      const hash = fingerprintData(data);
      if (lastHash.get(id) === hash) {
        lastCompanyRef.set(id, data);
        continue;
      }
      changed.push([id, data, hash]);
    }
    if (changed.length === 0) return;
    const savedAt = new Date().toISOString();
    const db = await getDb();
    // Pre-check any blank company in changed so Start blank never overwrites a real prior copy.
    const skipBlankIds = new Set<string>();
    const blankCandidates = changed
      .filter(([, data]) => !hasSubstantiveBooks(data))
      .map(([id]) => id);
    if (blankCandidates.length > 0) {
      await new Promise<void>((resolve) => {
        try {
          const rtx = db.transaction(STORE, "readonly");
          const st = rtx.objectStore(STORE);
          for (const cid of blankCandidates) {
            const req = st.get(cid);
            req.onsuccess = () => {
              const existing = asCopy(req.result);
              if (existing && hasSubstantiveBooks(existing.data)) skipBlankIds.add(cid);
            };
          }
          rtx.oncomplete = () => resolve();
          rtx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
    const toWrite = changed.filter(([id]) => !skipBlankIds.has(id));
    if (toWrite.length === 0) return;
    await new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE, "readwrite");
      } catch (err) {
        openDbPromises.delete(DB_NAME);
        reject(err);
        return;
      }
      const store = tx.objectStore(STORE);
      for (const [id, data, hash] of toWrite) {
        store.put({ id, savedAt, data, hash } satisfies LocalCopy);
      }
      tx.oncomplete = () => {
        for (const [id, data, hash] of toWrite) {
          lastHash.set(id, hash);
          lastCompanyRef.set(id, data);
        }
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error("Local backup write failed"));
      };
    });
  });
  backupQueue = run.catch(() => undefined);
  return run;
}

export async function readLocalBackup(id: string): Promise<LocalCopy | null> {
  try {
    let copy = asCopy(await idbOp<unknown>("readonly", (store) => store.get(id)));
    if (!copy && (await hasLegacyDb())) {
      copy = asCopy(await idbOp<unknown>("readonly", (store) => store.get(id), LEGACY_DB_NAME));
    }
    if (copy?.hash) lastHash.set(copy.id, copy.hash);
    else if (copy) lastHash.set(copy.id, fingerprintData(copy.data));
    return copy;
  } catch {
    return null;
  }
}

export async function listLocalBackups(): Promise<LocalCopy[]> {
  try {
    const rows = await idbOp<unknown[]>("readonly", (store) => store.getAll());
    const current = (rows ?? []).map(asCopy).filter((row): row is LocalCopy => Boolean(row));
    if (current.length > 0 || !(await hasLegacyDb())) return current;
    const legacyRows = await idbOp<unknown[]>(
      "readonly",
      (store) => store.getAll(),
      LEGACY_DB_NAME,
    );
    return (legacyRows ?? []).map(asCopy).filter((row): row is LocalCopy => Boolean(row));
  } catch {
    return [];
  }
}

/** After a successful persist, snapshot every company that is still in the file. */
export function writeLocalBackupsFromPersist(value: unknown): void {
  if (!value || typeof value !== "object") return;
  const state = (value as { state?: { companies?: Record<string, FinanceData> } }).state;
  const companies = state?.companies;
  if (!companies || typeof companies !== "object") return;
  void writeLocalBackups(companies).catch(() => undefined);
}
