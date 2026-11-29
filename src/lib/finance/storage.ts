import type { PersistStorage, StateStorage, StorageValue } from "zustand/middleware";
import { isTauriRuntime } from "@/lib/runtime";
import { contentFingerprint } from "./audit-cap";
import { computeCompanyDelta } from "./company-delta";
import { writeLocalBackupsFromPersist } from "./local-backup";
import {
  nativeDbInfo,
  nativeLoadWorkspace,
  nativeSaveCompany,
  nativeSaveCompanyDelta,
  nativeSaveWorkspaceMeta,
} from "./native-db";
import { usePersistStatus } from "./persist-status";
import type { FinanceData } from "./types";

const DB_NAME = "prowtege";
const LEGACY_DB_NAME = "finance-manager";
const LEGACY_STORAGE_KEY = "finance-manager-v1";
const PRE_V5_BACKUP_KEY = "prowtege-pre-v5-backup";
const META_KEY_SUFFIX = ":meta-v2";
const COMPANY_KEY_PREFIX = ":company:";
const STORE = "kv";

const openDbPromises = new Map<string, Promise<IDBDatabase>>();

function getDb(name = DB_NAME): Promise<IDBDatabase> {
  const existing = openDbPromises.get(name);
  if (existing) return existing;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        openDbPromises.delete(name);
        db.close();
      };
      db.onclose = () => {
        openDbPromises.delete(name);
      };
      resolve(db);
    };
    req.onerror = () => {
      openDbPromises.delete(name);
      reject(req.error ?? new Error("IndexedDB failed"));
    };
  });
  openDbPromises.set(name, pending);
  return pending;
}

function idbOp(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest, dbName = DB_NAME): Promise<unknown> {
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
        let result: unknown;
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => {
          reject(req.error ?? new Error("IndexedDB request failed"));
        };
        tx.oncomplete = () => {
          resolve(result);
        };
        tx.onerror = () => {
          reject(tx.error ?? new Error("IndexedDB transaction failed"));
        };
      }),
  );
}

async function hasIdbDatabase(dbName: string): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  if (typeof indexedDB.databases === "function") {
    try {
      const list = await indexedDB.databases();
      return list.some((d) => d.name === dbName);
    } catch {
      return false;
    }
  }
  return false;
}

async function readIdbKey(name: string): Promise<string | null> {
  try {
    const value = await idbOp("readonly", (store) => store.get(name));
    if (typeof value === "string") return value;
  } catch {
    /* ignore */
  }
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

async function writeIdbKey(name: string, value: string): Promise<"indexeddb" | "localstorage"> {
  try {
    await idbOp("readwrite", (store) => store.put(value, name));
    try {
      localStorage.removeItem(name);
    } catch {
      /* quota leftover is fine */
    }
    return "indexeddb";
  } catch (idbErr) {
    try {
      localStorage.setItem(name, value);
      return "localstorage";
    } catch (lsErr) {
      throw lsErr ?? idbErr;
    }
  }
}

async function deleteIdbKey(name: string): Promise<void> {
  try {
    await idbOp("readwrite", (store) => store.delete(name));
  } catch {
    /* ignore */
  }
  try {
    localStorage.removeItem(name);
  } catch {
    /* ignore */
  }
}

/** IndexedDB first so years of books fit; falls back to legacy Finance Manager store or localStorage. */
export const booksStorage: StateStorage = {
  getItem: async (name) => {
    const direct = await readIdbKey(name);
    if (direct) return direct;
    if (name === "prowtege-v1") {
      try {
        if (await hasIdbDatabase(LEGACY_DB_NAME)) {
          const legacyVal = await idbOp("readonly", (store) => store.get(LEGACY_STORAGE_KEY), LEGACY_DB_NAME);
          if (typeof legacyVal === "string") return legacyVal;
        }
      } catch {
        /* ignore */
      }
      try {
        return localStorage.getItem(LEGACY_STORAGE_KEY);
      } catch {
        return null;
      }
    }
    return null;
  },
  setItem: async (name, value) => {
    await writeIdbKey(name, value);
  },
  removeItem: async (name) => {
    await deleteIdbKey(name);
  },
};

type WorkspacePersistedShape = {
  companies?: Record<string, FinanceData>;
  companyOrder?: string[];
  activeCompanyId?: string;
};

type SplitMeta = {
  version: number;
  companyOrder: string[];
  activeCompanyId: string;
};

function isWorkspaceShape(val: unknown): val is WorkspacePersistedShape {
  return Boolean(val && typeof val === "object" && "companies" in val);
}

const activeFlushers = new Set<() => Promise<void>>();
const pendingChecks = new Set<() => boolean>();

/** Returns true when debounced persistence or an in-flight SQLite/IDB commit still needs flushing. */
export function hasPendingPersistence(): boolean {
  for (const check of pendingChecks) {
    if (check()) return true;
  }
  return false;
}

/** Flush any queued debounced saves immediately and resolve once SQLite / IndexedDB commits finish. */
export async function flushPendingPersistence(): Promise<void> {
  if (activeFlushers.size === 0) return;
  await Promise.all([...activeFlushers].map((fn) => fn().catch(() => undefined)));
}

function scheduleLocalBackupWrite(value: unknown) {
  if (typeof window === "undefined") {
    writeLocalBackupsFromPersist(value);
    return;
  }
  const ric = (window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
  }).requestIdleCallback;
  if (typeof ric === "function") {
    ric(() => writeLocalBackupsFromPersist(value), { timeout: 2000 });
    return;
  }
  window.setTimeout(() => {
    writeLocalBackupsFromPersist(value);
  }, 150);
}

/**
 * High-speed incremental persistence adapter:
 * - Tauri (Windows & Android): embedded Rust SQLite (WAL + FTS5 + B-Tree keyset pagination), writing only dirty companies.
 * - Web / Chromium: per-company IndexedDB keys (`name:company:<id>` + `name:meta-v2`) with legacy blob fallback.
 */
export function createDebouncedPersistStorage<T>(
  kv: StateStorage,
  delay = 280,
  opts?: { onError?: (err: unknown) => void },
): PersistStorage<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { name: string; value: StorageValue<T> } | null = null;
  let writeQueue: Promise<void> = Promise.resolve();
  let inFlightCount = 0;
  let lastErrorNoticeAt = 0;

  const lastWritten = new Map<string, string>();
  const lastCompanyRefs = new Map<string, FinanceData>();
  let lastOrderKey = "";
  let lastActiveId = "";
  let lastBackupSnapshotAt = 0;

  function reportPersistFailure(err: unknown) {
    console.error("Failed to persist Prowtege books:", err);
    usePersistStatus.getState().setError(err instanceof Error ? err.message : "Persistence error");
    if (!opts?.onError) return;
    const now = Date.now();
    if (now - lastErrorNoticeAt < 30_000) return;
    lastErrorNoticeAt = now;
    opts.onError(err);
  }

  function countWorkspaceJournals(companies: Record<string, FinanceData>): number {
    let total = 0;
    for (const c of Object.values(companies)) total += c?.journals?.length ?? 0;
    return total;
  }

  async function persistIncrementalWeb(name: string, value: StorageValue<T>, state: WorkspacePersistedShape) {
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const companies = state.companies ?? {};
    const order = state.companyOrder ?? Object.keys(companies);
    const activeId = state.activeCompanyId ?? order[0] ?? "";
    let engine: "indexeddb" | "localstorage" = "indexeddb";

    for (const [cid, company] of Object.entries(companies)) {
      if (lastCompanyRefs.get(cid) === company) continue;
      engine = await writeIdbKey(`${name}${COMPANY_KEY_PREFIX}${cid}`, JSON.stringify(company));
      lastCompanyRefs.set(cid, company);
    }

    for (const existingId of [...lastCompanyRefs.keys()]) {
      if (!Object.hasOwn(companies, existingId)) {
        await deleteIdbKey(`${name}${COMPANY_KEY_PREFIX}${existingId}`);
        lastCompanyRefs.delete(existingId);
      }
    }

    const orderKey = order.join(",");
    if (orderKey !== lastOrderKey || activeId !== lastActiveId) {
      const meta: SplitMeta = {
        version: value.version ?? 14,
        companyOrder: order,
        activeCompanyId: activeId,
      };
      engine = await writeIdbKey(`${name}${META_KEY_SUFFIX}`, JSON.stringify(meta));
      lastOrderKey = orderKey;
      lastActiveId = activeId;
    }

    const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    usePersistStatus.getState().setSaved(elapsed, {
      engine,
      journalCount: countWorkspaceJournals(companies),
    });
  }

  async function persistIncrementalTauri(state: WorkspacePersistedShape) {
    const companies = state.companies ?? {};
    const order = state.companyOrder ?? Object.keys(companies);
    const activeId = state.activeCompanyId ?? order[0] ?? "";
    let latestMetrics: {
      elapsedMs: number;
      sizeBytes: number;
      journalCount: number;
      ftsCount: number;
    } | null = null;

    for (const [cid, company] of Object.entries(companies)) {
      const prevCompany = lastCompanyRefs.get(cid);
      if (prevCompany === company) continue;
      const sortIdx = Math.max(0, order.indexOf(cid));
      let metrics: Awaited<ReturnType<typeof nativeSaveCompany>>;
      if (prevCompany) {
        const delta = computeCompanyDelta(prevCompany, company);
        if (!delta) {
          lastCompanyRefs.set(cid, company);
          continue;
        }
        try {
          metrics = await nativeSaveCompanyDelta(cid, sortIdx, delta);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err ?? "");
          if (msg.includes("COMPANY_NOT_FOUND")) {
            metrics = await nativeSaveCompany(cid, sortIdx, company);
          } else {
            throw err;
          }
        }
      } else {
        metrics = await nativeSaveCompany(cid, sortIdx, company);
      }
      if (metrics) latestMetrics = metrics;
      lastCompanyRefs.set(cid, company);
    }

    const removed = [...lastCompanyRefs.keys()].filter((cid) => !Object.hasOwn(companies, cid));
    for (const rid of removed) lastCompanyRefs.delete(rid);

    const orderKey = order.join(",");
    if (orderKey !== lastOrderKey || activeId !== lastActiveId || removed.length > 0) {
      await nativeSaveWorkspaceMeta(order, activeId);
      lastOrderKey = orderKey;
      lastActiveId = activeId;
    }

    if (latestMetrics) {
      usePersistStatus.getState().setSaved(latestMetrics.elapsedMs, {
        engine: "sqlite-wal",
        dbSizeBytes: latestMetrics.sizeBytes,
        journalCount: latestMetrics.journalCount,
        ftsCount: latestMetrics.ftsCount,
      });
    } else {
      const info = await nativeDbInfo();
      usePersistStatus.getState().setSaved(0, {
        engine: "sqlite-wal",
        ...(info
          ? {
              dbPath: info.path,
              dbSizeBytes: info.sizeBytes,
              journalCount: info.journalCount,
              ftsCount: info.ftsCount,
            }
          : {}),
      });
    }
  }

  function flush(forceBackup = false) {
    if (!pending) return;
    const { name, value } = pending;
    pending = null;
    const engineWriteLabel = isTauriRuntime() ? "Saving to SQLite WAL…" : "Saving to IndexedDB…";
    usePersistStatus.getState().setSaving(engineWriteLabel, 55);

    inFlightCount += 1;
    writeQueue = writeQueue.then(async () => {
      try {
        const now = Date.now();
        const shouldRefreshBackup = forceBackup || now - lastBackupSnapshotAt >= 5_000;
        const canSplit = kv === booksStorage && isWorkspaceShape(value.state);

        if (canSplit && isTauriRuntime()) {
          // Desktop/Android already commit durably via SQLite WAL; skip redundant 5 MB IndexedDB JSON dumps.
          await persistIncrementalTauri(value.state as WorkspacePersistedShape);
          return;
        }

        if (canSplit) {
          await persistIncrementalWeb(name, value, value.state as WorkspacePersistedShape);
          if (shouldRefreshBackup) {
            lastBackupSnapshotAt = now;
            scheduleLocalBackupWrite(value);
          }
          return;
        }

        const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
        const json = JSON.stringify(value);
        const hash = contentFingerprint(json);
        if (lastWritten.get(name) === hash) {
          if (shouldRefreshBackup) {
            lastBackupSnapshotAt = now;
            scheduleLocalBackupWrite(value);
          }
          usePersistStatus.getState().setSaved(0);
          return;
        }
        await Promise.resolve(kv.setItem(name, json));
        lastWritten.set(name, hash);
        const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
        usePersistStatus.getState().setSaved(elapsed);
        if (shouldRefreshBackup) {
          lastBackupSnapshotAt = now;
          scheduleLocalBackupWrite(value);
        }
      } catch (err) {
        reportPersistFailure(err);
      } finally {
        inFlightCount = Math.max(0, inFlightCount - 1);
      }
    });
  }

  pendingChecks.add(() => Boolean(pending || timer || inFlightCount > 0));

  activeFlushers.add(async () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    flush(true);
    await writeQueue;
  });

  if (typeof window !== "undefined") {
    const flushNow = () => flush(true);
    window.addEventListener("pagehide", flushNow);
    window.addEventListener("beforeunload", flushNow);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush(true);
      });
    }
  }

  return {
    getItem: async (name) => {
      usePersistStatus.getState().setBooting("Opening local books…", 25);

      if (kv === booksStorage && isTauriRuntime()) {
        try {
          usePersistStatus.getState().setBusyProgress(45, "Reading SQLite WAL…");
          const snap = await nativeLoadWorkspace();
          if (snap && Object.keys(snap.companies).length > 0) {
            usePersistStatus.getState().setBusyProgress(80, "Checking ledger indexes…");
            const info = await nativeDbInfo();
            usePersistStatus.getState().setEngineInfo({
              engine: "sqlite-wal",
              dbPath: info?.path ?? "",
              dbSizeBytes: info?.sizeBytes ?? 0,
              journalCount: info?.journalCount ?? countWorkspaceJournals(snap.companies),
              ftsCount: info?.ftsCount ?? 0,
            });
            for (const [cid, c] of Object.entries(snap.companies)) {
              lastCompanyRefs.set(cid, c);
            }
            lastOrderKey = snap.companyOrder.join(",");
            lastActiveId = snap.activeCompanyId;
            return {
              version: 14,
              state: {
                companies: snap.companies,
                companyOrder: snap.companyOrder,
                activeCompanyId: snap.activeCompanyId,
              } as unknown as T,
            };
          }

          // First launch with embedded SQLite: migrate legacy IndexedDB data & keep an untouched pre-v5 safety copy.
          const legacyRaw = await kv.getItem(name);
          if (legacyRaw) {
            await writeIdbKey(PRE_V5_BACKUP_KEY, legacyRaw);
            const parsed = JSON.parse(legacyRaw) as StorageValue<WorkspacePersistedShape>;
            const st = parsed?.state;
            if (st?.companies && Object.keys(st.companies).length > 0) {
              const order = st.companyOrder ?? Object.keys(st.companies);
              const active = st.activeCompanyId ?? order[0] ?? "";
              for (const [cid, comp] of Object.entries(st.companies)) {
                await nativeSaveCompany(cid, Math.max(0, order.indexOf(cid)), comp);
                lastCompanyRefs.set(cid, comp);
              }
              await nativeSaveWorkspaceMeta(order, active);
              lastOrderKey = order.join(",");
              lastActiveId = active;
            }
            const info = await nativeDbInfo();
            usePersistStatus.getState().setEngineInfo({
              engine: "sqlite-wal",
              dbPath: info?.path ?? "",
              dbSizeBytes: info?.sizeBytes ?? 0,
              journalCount: info?.journalCount ?? 0,
              ftsCount: info?.ftsCount ?? 0,
            });
            return parsed as unknown as StorageValue<T>;
          }

          const info = await nativeDbInfo();
          usePersistStatus.getState().setEngineInfo({
            engine: "sqlite-wal",
            dbPath: info?.path ?? "",
            dbSizeBytes: info?.sizeBytes ?? 0,
            journalCount: 0,
            ftsCount: 0,
          });
          return null;
        } catch (err) {
          console.error("SQLite load fallback to IndexedDB:", err);
        }
      }

      if (kv === booksStorage) {
        const metaRaw = await readIdbKey(`${name}${META_KEY_SUFFIX}`);
        if (metaRaw) {
          try {
            const meta = JSON.parse(metaRaw) as SplitMeta;
            const companies: Record<string, FinanceData> = {};
            for (const cid of meta.companyOrder ?? []) {
              const cRaw = await readIdbKey(`${name}${COMPANY_KEY_PREFIX}${cid}`);
              if (cRaw) {
                const parsedComp = JSON.parse(cRaw) as FinanceData;
                companies[cid] = parsedComp;
                lastCompanyRefs.set(cid, parsedComp);
              }
            }
            if (Object.keys(companies).length > 0) {
              lastOrderKey = (meta.companyOrder ?? []).join(",");
              lastActiveId = meta.activeCompanyId ?? "";
              usePersistStatus.getState().setEngineInfo({
                engine: "indexeddb",
                journalCount: countWorkspaceJournals(companies),
              });
              return {
                version: meta.version ?? 14,
                state: {
                  companies,
                  companyOrder: meta.companyOrder,
                  activeCompanyId: meta.activeCompanyId,
                } as unknown as T,
              };
            }
          } catch {
            /* fall back to monolithic blob */
          }
        }
      }

      const raw = await kv.getItem(name);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as StorageValue<T>;
        if (isWorkspaceShape(parsed?.state)) {
          const st = parsed.state as WorkspacePersistedShape;
          usePersistStatus.getState().setEngineInfo({
            engine: "indexeddb",
            journalCount: countWorkspaceJournals(st.companies ?? {}),
          });
        }
        return parsed;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      pending = { name, value };
      usePersistStatus.getState().setPendingSave("Pending save…");
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        flush();
      }, delay);
    },
    removeItem: (name) => {
      pending = null;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      lastWritten.delete(name);
      lastCompanyRefs.clear();
      lastOrderKey = "";
      lastActiveId = "";
      return kv.removeItem(name);
    },
  };
}
