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

function idbOp(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
  dbName = DB_NAME,
): Promise<unknown> {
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

const IDB_TS_SUFFIX = ":idb-ts";
const LS_TS_SUFFIX = ":ls-ts";
let monotonicTs = 0;

function nextWriteTimestamp(): number {
  const now = Date.now();
  monotonicTs = now > monotonicTs ? now : monotonicTs + 1;
  return monotonicTs;
}

function parseTimestamp(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

async function idbOpMulti<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => Promise<T> | T,
  dbName = DB_NAME,
): Promise<T> {
  const db = await getDb(dbName);
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(STORE, mode);
    } catch (err) {
      openDbPromises.delete(dbName);
      reject(err);
      return;
    }
    let out: T;
    Promise.resolve(fn(tx.objectStore(STORE)))
      .then((res) => {
        out = res;
      })
      .catch(reject);
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

function lsGetSafe(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export async function readIdbKeyWithSource(
  name: string,
): Promise<{ value: string | null; source: "indexeddb" | "localstorage" }> {
  let idbVal: string | null = null;
  let idbTs = 0;
  try {
    const res = await idbOpMulti<{ val: unknown; ts: unknown }>("readonly", (store) => {
      return new Promise((resolve, reject) => {
        const r1 = store.get(name);
        const r2 = store.get(`${name}${IDB_TS_SUFFIX}`);
        let v: unknown;
        let t: unknown;
        let done = 0;
        const step = () => {
          done += 1;
          if (done === 2) resolve({ val: v, ts: t });
        };
        r1.onsuccess = () => {
          v = r1.result;
          step();
        };
        r1.onerror = () => reject(r1.error ?? new Error("IndexedDB read failed"));
        r2.onsuccess = () => {
          t = r2.result;
          step();
        };
        r2.onerror = () => {
          t = undefined;
          step();
        };
      });
    });
    if (typeof res.val === "string") idbVal = res.val;
    idbTs = parseTimestamp(res.ts);
  } catch {
    /* ignore */
  }

  const lsVal = lsGetSafe(name);
  const lsTs = parseTimestamp(lsGetSafe(`${name}${LS_TS_SUFFIX}`));
  if (lsVal !== null && (idbVal === null || lsTs > idbTs)) {
    return { value: lsVal, source: "localstorage" };
  }
  if (idbVal !== null) return { value: idbVal, source: "indexeddb" };
  if (lsVal !== null) return { value: lsVal, source: "localstorage" };
  return { value: null, source: "indexeddb" };
}

export async function readIdbKey(name: string): Promise<string | null> {
  return (await readIdbKeyWithSource(name)).value;
}

export async function writeIdbKey(
  name: string,
  value: string,
): Promise<"indexeddb" | "localstorage"> {
  const ts = nextWriteTimestamp();
  try {
    await idbOpMulti<void>("readwrite", (store) => {
      store.put(value, name);
      store.put(String(ts), `${name}${IDB_TS_SUFFIX}`);
    });
    try {
      localStorage.removeItem(name);
      localStorage.removeItem(`${name}${LS_TS_SUFFIX}`);
    } catch {
      /* quota leftover is fine */
    }
    return "indexeddb";
  } catch (idbErr) {
    try {
      localStorage.setItem(name, value);
      localStorage.setItem(`${name}${LS_TS_SUFFIX}`, String(ts));
      return "localstorage";
    } catch (lsErr) {
      throw lsErr ?? idbErr;
    }
  }
}

async function deleteIdbKey(name: string): Promise<void> {
  try {
    await idbOpMulti<void>("readwrite", (store) => {
      store.delete(name);
      store.delete(`${name}${IDB_TS_SUFFIX}`);
    });
  } catch {
    /* ignore */
  }
  try {
    localStorage.removeItem(name);
    localStorage.removeItem(`${name}${LS_TS_SUFFIX}`);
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
          const legacyVal = await idbOp(
            "readonly",
            (store) => store.get(LEGACY_STORAGE_KEY),
            LEGACY_DB_NAME,
          );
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
let nativeLoadBlocked = false;

/** Returns true when SQLite failed to load on Tauri and writes are paused to prevent overwriting data. */
export function isPersistenceBlocked(): boolean {
  return nativeLoadBlocked;
}

/** Clear the persistence pause flag after an explicit user recovery (importBackup / startFresh / resetDemo). */
export function clearPersistenceBlocked(): void {
  nativeLoadBlocked = false;
  usePersistStatus.setState({ errorMessage: "", phase: "idle" });
}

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

function triggerLocalBackupWrite(value: unknown, immediate = false) {
  if (immediate || typeof window === "undefined") {
    writeLocalBackupsFromPersist(value);
    return;
  }
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
    }
  ).requestIdleCallback;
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
  let lastFailed: { name: string; value: StorageValue<T> } | null = null;
  let writeQueue: Promise<void> = Promise.resolve();
  let inFlightCount = 0;
  let lastErrorNoticeAt = 0;
  let hydrated = false;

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

  async function readSplitWorkspace(name: string): Promise<{
    version: number;
    companies: Record<string, FinanceData>;
    companyOrder: string[];
    activeCompanyId: string;
    source: "indexeddb" | "localstorage";
    corruptCount: number;
  } | null> {
    const metaRes = await readIdbKeyWithSource(`${name}${META_KEY_SUFFIX}`);
    if (!metaRes.value) return null;
    let source: "indexeddb" | "localstorage" = metaRes.source;
    let meta: SplitMeta;
    try {
      meta = JSON.parse(metaRes.value) as SplitMeta;
    } catch {
      nativeLoadBlocked = true;
      usePersistStatus
        .getState()
        .setError("Could not parse saved workspace index — saving paused to protect your books.");
      return null;
    }
    const companies: Record<string, FinanceData> = {};
    let corruptCount = 0;
    for (const cid of meta.companyOrder ?? []) {
      const cRes = await readIdbKeyWithSource(`${name}${COMPANY_KEY_PREFIX}${cid}`);
      if (!cRes.value) {
        corruptCount += 1;
        continue;
      }
      if (cRes.source === "localstorage") source = "localstorage";
      try {
        companies[cid] = JSON.parse(cRes.value) as FinanceData;
      } catch {
        corruptCount += 1;
      }
    }
    if (corruptCount > 0) {
      nativeLoadBlocked = true;
      usePersistStatus
        .getState()
        .setError(
          `Detected ${corruptCount} unreadable company record(s) in browser storage — saving paused to protect your data.`,
        );
    }
    if (Object.keys(companies).length === 0) return null;
    return {
      version: meta.version ?? 14,
      companies,
      companyOrder: meta.companyOrder ?? Object.keys(companies),
      activeCompanyId: meta.activeCompanyId ?? Object.keys(companies)[0] ?? "",
      source,
      corruptCount,
    };
  }

  function finishWriteMetrics(
    elapsedMs: number,
    extra?: Parameters<ReturnType<typeof usePersistStatus.getState>["setSaved"]>[1],
  ) {
    const ps = usePersistStatus.getState();
    const moreQueued = Boolean(pending || timer || inFlightCount > 1);
    if (moreQueued) {
      if (extra) ps.setEngineInfo(extra);
      if (pending || timer) ps.setPendingSave("Pending save…");
      return;
    }
    ps.setSaved(elapsedMs, extra);
  }

  async function persistIncrementalWeb(
    name: string,
    value: StorageValue<T>,
    state: WorkspacePersistedShape,
  ) {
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
    finishWriteMetrics(elapsed, {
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
    const orderKey = order.join(",");
    if (orderKey !== lastOrderKey || activeId !== lastActiveId || removed.length > 0) {
      await nativeSaveWorkspaceMeta(order, activeId);
      for (const rid of removed) lastCompanyRefs.delete(rid);
      lastOrderKey = orderKey;
      lastActiveId = activeId;
    }

    if (latestMetrics) {
      finishWriteMetrics(latestMetrics.elapsedMs, {
        engine: "sqlite-wal",
        dbSizeBytes: latestMetrics.sizeBytes,
        journalCount: latestMetrics.journalCount,
        ftsCount: latestMetrics.ftsCount,
      });
    } else {
      const info = await nativeDbInfo();
      finishWriteMetrics(0, {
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
    if (!pending && forceBackup && lastFailed) {
      pending = lastFailed;
      lastFailed = null;
    }
    if (!pending) return;
    if (nativeLoadBlocked) return;
    const item = pending;
    const { name, value } = item;
    pending = null;
    lastFailed = null;
    const engineWriteLabel = isTauriRuntime() ? "Saving to SQLite WAL…" : "Saving to IndexedDB…";
    usePersistStatus.getState().setSaving(engineWriteLabel, 55);

    inFlightCount += 1;
    writeQueue = writeQueue.then(async () => {
      try {
        if (nativeLoadBlocked) return;
        const now = Date.now();
        const shouldRefreshBackup = forceBackup || now - lastBackupSnapshotAt >= 5_000;
        const canSplit = kv === booksStorage && isWorkspaceShape(value.state);

        if (canSplit && isTauriRuntime()) {
          await persistIncrementalTauri(value.state as WorkspacePersistedShape);
          if (forceBackup) {
            lastBackupSnapshotAt = now;
            await Promise.resolve(writeLocalBackupsFromPersist(value)).catch(() => undefined);
          }
          return;
        }

        if (canSplit) {
          await persistIncrementalWeb(name, value, value.state as WorkspacePersistedShape);
          if (shouldRefreshBackup) {
            lastBackupSnapshotAt = now;
            triggerLocalBackupWrite(value, forceBackup);
          }
          return;
        }

        const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
        const json = JSON.stringify(value);
        const hash = contentFingerprint(json);
        if (lastWritten.get(name) === hash) {
          if (shouldRefreshBackup) {
            lastBackupSnapshotAt = now;
            triggerLocalBackupWrite(value, forceBackup);
          }
          finishWriteMetrics(0);
          return;
        }
        await Promise.resolve(kv.setItem(name, json));
        lastWritten.set(name, hash);
        const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
        finishWriteMetrics(elapsed);
        if (shouldRefreshBackup) {
          lastBackupSnapshotAt = now;
          triggerLocalBackupWrite(value, forceBackup);
        }
      } catch (err) {
        if (!pending) lastFailed = item;
        reportPersistFailure(err);
      } finally {
        inFlightCount = Math.max(0, inFlightCount - 1);
      }
    });
  }

  pendingChecks.add(() => Boolean(pending || lastFailed || timer || inFlightCount > 0));

  activeFlushers.add(async () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    flush(true);
    await writeQueue;
  });

  if (typeof window !== "undefined") {
    const flushNow = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      flush(true);
    };
    window.addEventListener("pagehide", flushNow);
    window.addEventListener("beforeunload", (e) => {
      const hadPending = Boolean(pending || lastFailed || timer || inFlightCount > 0);
      flushNow();
      if (hadPending || inFlightCount > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flushNow();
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
          nativeLoadBlocked = false;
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
            hydrated = true;
            return {
              version: 14,
              state: {
                companies: snap.companies,
                companyOrder: snap.companyOrder,
                activeCompanyId: snap.activeCompanyId,
              } as unknown as T,
            };
          }

          // First launch with embedded SQLite: migrate split IndexedDB first, then legacy blob, keeping a pre-v5 copy.
          const split = await readSplitWorkspace(name);
          if (split && split.corruptCount === 0 && Object.keys(split.companies).length > 0) {
            await writeIdbKey(
              PRE_V5_BACKUP_KEY,
              JSON.stringify({ version: split.version, state: split }),
            );
            for (const [cid, comp] of Object.entries(split.companies)) {
              await nativeSaveCompany(cid, Math.max(0, split.companyOrder.indexOf(cid)), comp);
              lastCompanyRefs.set(cid, comp);
            }
            await nativeSaveWorkspaceMeta(split.companyOrder, split.activeCompanyId);
            lastOrderKey = split.companyOrder.join(",");
            lastActiveId = split.activeCompanyId;
            const info = await nativeDbInfo();
            usePersistStatus.getState().setEngineInfo({
              engine: "sqlite-wal",
              dbPath: info?.path ?? "",
              dbSizeBytes: info?.sizeBytes ?? 0,
              journalCount: info?.journalCount ?? countWorkspaceJournals(split.companies),
              ftsCount: info?.ftsCount ?? 0,
            });
            hydrated = true;
            return {
              version: split.version,
              state: {
                companies: split.companies,
                companyOrder: split.companyOrder,
                activeCompanyId: split.activeCompanyId,
              } as unknown as T,
            };
          }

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
            hydrated = true;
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
          hydrated = true;
          return null;
        } catch (err) {
          nativeLoadBlocked = true;
          const msg = err instanceof Error ? err.message : "Failed reading SQLite database";
          console.error("SQLite load error — writes paused to protect existing data:", err);
          usePersistStatus
            .getState()
            .setError(`Could not read SQLite (${msg}) — saving paused to protect your books.`);
          hydrated = true;
          return null;
        }
      }

      if (kv === booksStorage) {
        const split = await readSplitWorkspace(name);
        if (split) {
          for (const [cid, parsedComp] of Object.entries(split.companies)) {
            lastCompanyRefs.set(cid, parsedComp);
          }
          lastOrderKey = split.companyOrder.join(",");
          lastActiveId = split.activeCompanyId;
          usePersistStatus.getState().setEngineInfo({
            engine: split.source,
            journalCount: countWorkspaceJournals(split.companies),
          });
          hydrated = true;
          return {
            version: split.version,
            state: {
              companies: split.companies,
              companyOrder: split.companyOrder,
              activeCompanyId: split.activeCompanyId,
            } as unknown as T,
          };
        }
        if (nativeLoadBlocked) {
          hydrated = true;
          return null;
        }
      }

      const directMeta = kv === booksStorage ? await readIdbKeyWithSource(name) : null;
      const raw = await kv.getItem(name);
      if (!raw) {
        hydrated = true;
        return null;
      }
      try {
        const parsed = JSON.parse(raw) as StorageValue<T>;
        const legacySource: "indexeddb" | "localstorage" = directMeta?.value
          ? directMeta.source
          : kv === booksStorage
            ? "localstorage"
            : "indexeddb";
        if (isWorkspaceShape(parsed?.state)) {
          const st = parsed.state as WorkspacePersistedShape;
          const companies = st.companies ?? {};
          const order = st.companyOrder ?? Object.keys(companies);
          for (const [cid, comp] of Object.entries(companies)) {
            lastCompanyRefs.set(cid, comp);
          }
          lastOrderKey = order.join(",");
          lastActiveId = st.activeCompanyId ?? order[0] ?? "";
          usePersistStatus.getState().setEngineInfo({
            engine: legacySource,
            journalCount: countWorkspaceJournals(companies),
          });
        }
        hydrated = true;
        return parsed;
      } catch {
        nativeLoadBlocked = true;
        usePersistStatus
          .getState()
          .setError(
            "Could not parse saved browser books JSON — saving paused to protect your data.",
          );
        hydrated = true;
        return null;
      }
    },
    setItem: (name, value) => {
      if (nativeLoadBlocked) return;
      if (
        hydrated &&
        !pending &&
        !lastFailed &&
        inFlightCount === 0 &&
        isWorkspaceShape(value.state)
      ) {
        const st = value.state as WorkspacePersistedShape;
        const companies = st.companies ?? {};
        const order = st.companyOrder ?? Object.keys(companies);
        const activeId = st.activeCompanyId ?? order[0] ?? "";
        const orderKey = order.join(",");
        const entries = Object.entries(companies);
        if (
          orderKey === lastOrderKey &&
          activeId === lastActiveId &&
          entries.length === lastCompanyRefs.size &&
          entries.every(([cid, comp]) => lastCompanyRefs.get(cid) === comp)
        ) {
          return;
        }
      }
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
      lastFailed = null;
      hydrated = false;
      nativeLoadBlocked = false;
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
