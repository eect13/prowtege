import { useSyncExternalStore } from "react";
import { hasAndroidBridge, isTauriDesktop, saveCompanyFile } from "./export";

const NAME_KEY = "prowtege-backup-folder";
const PATH_KEY = "prowtege-backup-folder-path";
const LEGACY_NAME_KEY = "finance-manager-backup-folder";
const DB_NAME = "prowtege-backup-folder";
const LEGACY_DB_NAME = "finance-manager-backup-folder";
const STORE = "kv";
const HANDLE_KEY = "directory-handle";

const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

type BackupFileHandle = {
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
};

type BackupDirHandle = {
  readonly name: string;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<BackupFileHandle>;
  queryPermission?: (d?: {
    mode?: "read" | "readwrite";
  }) => Promise<"granted" | "denied" | "prompt">;
  requestPermission?: (d?: {
    mode?: "read" | "readwrite";
  }) => Promise<"granted" | "denied" | "prompt">;
};

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (opts?: {
    mode?: "read" | "readwrite";
    id?: string;
  }) => Promise<BackupDirHandle>;
};

/** Desktop Tauri native dialog or Chromium File System Access API. */
export function canPickBackupFolder(): boolean {
  if (isTauriDesktop()) return true;
  return (
    typeof window !== "undefined" &&
    typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function"
  );
}

function readName(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const v = localStorage.getItem(NAME_KEY) ?? localStorage.getItem(LEGACY_NAME_KEY);
    return v && v.trim() ? v : null;
  } catch {
    return null;
  }
}

function writeName(name: string | null) {
  try {
    if (name) localStorage.setItem(NAME_KEY, name);
    else localStorage.removeItem(NAME_KEY);
    localStorage.removeItem(LEGACY_NAME_KEY);
  } catch {
    /* private mode */
  }
  emit();
}

function readTauriFolderPath(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const v = localStorage.getItem(PATH_KEY);
    return v && v.trim() ? v : null;
  } catch {
    return null;
  }
}

function writeTauriFolderPath(folderPath: string | null) {
  try {
    if (folderPath) localStorage.setItem(PATH_KEY, folderPath);
    else localStorage.removeItem(PATH_KEY);
  } catch {
    /* private mode */
  }
}

function folderBasename(folderPath: string): string {
  const parts = folderPath
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .filter(Boolean);
  return parts.at(-1) ?? folderPath;
}

function joinFolderFile(folderPath: string, filename: string): string {
  const sep = folderPath.includes("\\") ? "\\" : "/";
  return `${folderPath.replace(/[\\/]+$/, "")}${sep}${filename}`;
}

function withTimeSuffix(filename: string): string {
  const d = new Date();
  const stamp = [
    String(d.getHours()).padStart(2, "0"),
    String(d.getMinutes()).padStart(2, "0"),
    String(d.getSeconds()).padStart(2, "0"),
  ].join("");
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return `${filename}-${stamp}`;
  return `${filename.slice(0, dot)}-${stamp}${filename.slice(dot)}`;
}

function openDb(dbName = DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Backup folder store failed"));
  });
}

function idbOp<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
  dbName = DB_NAME,
): Promise<T> {
  return openDb(dbName).then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        let result: T | undefined;
        req.onsuccess = () => {
          result = req.result as T;
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error("Backup folder request failed"));
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result as T);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Backup folder transaction failed"));
        };
      }),
  );
}

async function storeHandle(handle: BackupDirHandle): Promise<void> {
  await idbOp("readwrite", (store) => store.put(handle, HANDLE_KEY));
}

async function loadHandle(): Promise<BackupDirHandle | null> {
  try {
    const handle = await idbOp<BackupDirHandle | undefined>("readonly", (store) =>
      store.get(HANDLE_KEY),
    );
    if (handle) return handle;
    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      const list = await indexedDB.databases();
      if (list.some((d) => d.name === LEGACY_DB_NAME)) {
        const legacy = await idbOp<BackupDirHandle | undefined>(
          "readonly",
          (store) => store.get(HANDLE_KEY),
          LEGACY_DB_NAME,
        );
        if (legacy) return legacy;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function ensureWritePermission(handle: BackupDirHandle): Promise<boolean> {
  try {
    const q = (await handle.queryPermission?.({ mode: "readwrite" })) ?? "granted";
    if (q === "granted") return true;
    const r = (await handle.requestPermission?.({ mode: "readwrite" })) ?? "denied";
    return r === "granted";
  } catch {
    return false;
  }
}

async function backupFileExists(handle: BackupDirHandle, filename: string): Promise<boolean> {
  try {
    await handle.getFileHandle(filename);
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotFoundError") return false;
    return false;
  }
}

/** Drop the remembered folder handle / path and display name. */
export async function clearBackupFolder(): Promise<void> {
  writeTauriFolderPath(null);
  try {
    await idbOp("readwrite", (store) => store.delete(HANDLE_KEY));
  } catch {
    /* store may be empty */
  }
  writeName(null);
}

/** Folder picker. Throws AbortError if the user cancels. */
export async function chooseBackupFolder(): Promise<string> {
  if (isTauriDesktop()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      directory: true,
      multiple: false,
      title: "Choose backup folder",
    });
    if (!picked || Array.isArray(picked)) {
      throw new DOMException("The user aborted a request.", "AbortError");
    }
    const base = folderBasename(picked);
    writeTauriFolderPath(picked);
    writeName(base);
    return base;
  }
  const w = window as DirectoryPickerWindow;
  if (typeof w.showDirectoryPicker !== "function") {
    throw new Error("Folder picker is not available on this device.");
  }
  const handle = await w.showDirectoryPicker({ mode: "readwrite", id: "prowtege-backup" });
  const ok = await ensureWritePermission(handle);
  if (!ok) throw new Error("Need permission to save company files in that folder.");
  await storeHandle(handle);
  writeName(handle.name);
  return handle.name;
}

export type SaveCompanyFileHow =
  "folder" | "saved" | "downloaded" | "fallback-saved" | "fallback-downloaded";

/**
 * Write JSON into the chosen backup folder when available; otherwise fall back to save picker / download.
 */
export async function saveCompanyFilePreferFolder(
  filename: string,
  content: string,
): Promise<SaveCompanyFileHow> {
  const tauriFolder = isTauriDesktop() ? readTauriFolderPath() : null;
  if (tauriFolder) {
    try {
      const [{ exists, writeTextFile }, { ask }] = await Promise.all([
        import("@tauri-apps/plugin-fs"),
        import("@tauri-apps/plugin-dialog"),
      ]);
      const target = joinFolderFile(tauriFolder, filename);
      if (await exists(target)) {
        const ok = await ask(`Replace ${filename} in the backup folder?`, {
          title: "Prowtege",
          kind: "warning",
        });
        if (!ok) throw new DOMException("The user aborted a request.", "AbortError");
      }
      await writeTextFile(target, content);
      return "folder";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      console.warn("Backup folder write failed, falling back to Save dialog:", err);
      const how = await saveCompanyFile(filename, content);
      return how === "saved" ? "fallback-saved" : "fallback-downloaded";
    }
  }

  if (isTauriDesktop() || hasAndroidBridge() || !canPickBackupFolder()) {
    return saveCompanyFile(filename, content);
  }

  const handle = await loadHandle();
  const folderSet = Boolean(tauriFolder || readName() || handle);
  if (handle && (await ensureWritePermission(handle))) {
    try {
      // Never use window.confirm: if same-day file already exists in folder, add a timestamp suffix.
      const targetName = (await backupFileExists(handle, filename))
        ? withTimeSuffix(filename)
        : filename;
      const file = await handle.getFileHandle(targetName, { create: true });
      const writable = await file.createWritable();
      await writable.write(content);
      await writable.close();
      if (handle.name && readName() !== handle.name) writeName(handle.name);
      return "folder";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
    }
  }
  const how = await saveCompanyFile(filename, content);
  if (folderSet) {
    return how === "saved" ? "fallback-saved" : "fallback-downloaded";
  }
  return how;
}

export function getBackupFolderName(): string | null {
  return readName();
}

export function subscribeBackupFolder(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useBackupFolderName() {
  return useSyncExternalStore(subscribeBackupFolder, getBackupFolderName, () => null);
}

/** Fill the displayed name from a persisted handle or desktop path if localStorage is empty. */
export async function hydrateBackupFolder(): Promise<void> {
  if (isTauriDesktop()) {
    const p = readTauriFolderPath();
    if (p && !readName()) writeName(folderBasename(p));
    return;
  }
  if (hasAndroidBridge() || !canPickBackupFolder()) {
    return;
  }

  const handle = await loadHandle();
  if (handle?.name && readName() !== handle.name) writeName(handle.name);
}
