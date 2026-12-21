import { create } from "zustand";

export type PersistPhase = "booting" | "idle" | "pending" | "saving" | "saved" | "busy" | "error";
export type StorageEngineKind = "sqlite-wal" | "indexeddb" | "localstorage";

export interface PersistStatusState {
  phase: PersistPhase;
  busyCount: number;
  busyLabel: string;
  busySince: number | null;
  progress: number | null;
  saveLabel: string;
  savePending: boolean;
  engine: StorageEngineKind;
  dbPath: string;
  dbSizeBytes: number;
  journalCount: number;
  ftsCount: number;
  lastSavedAt: number | null;
  lastSaveMs: number;
  errorMessage: string | null;
  activeViewLabel: string;
  activeRowCount: number | null;
  setBooting: (label?: string, progress?: number | null) => void;
  setPendingSave: (label?: string) => void;
  setSaving: (label?: string, progress?: number | null) => void;
  setSaved: (
    elapsedMs: number,
    extra?: Partial<
      Pick<PersistStatusState, "engine" | "dbPath" | "dbSizeBytes" | "journalCount" | "ftsCount">
    >,
  ) => void;
  setError: (message: string) => void;
  setEngineInfo: (
    info: Partial<
      Pick<PersistStatusState, "engine" | "dbPath" | "dbSizeBytes" | "journalCount" | "ftsCount">
    >,
  ) => void;
  beginBusy: (label: string, progress?: number | null) => void;
  setBusyProgress: (progress: number | null, label?: string) => void;
  endBusy: () => void;
  setActiveViewCount: (label: string, count: number | null) => void;
}

function clampProgress(value?: number | null): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export const usePersistStatus = create<PersistStatusState>((set) => ({
  phase: "booting",
  busyCount: 0,
  busyLabel: "Opening the books…",
  busySince: Date.now(),
  progress: 15,
  saveLabel: "",
  savePending: false,
  engine: "indexeddb",
  dbPath: "",
  dbSizeBytes: 0,
  journalCount: 0,
  ftsCount: 0,
  lastSavedAt: null,
  lastSaveMs: 0,
  errorMessage: null,
  activeViewLabel: "",
  activeRowCount: null,

  setBooting: (label = "Opening the books…", progress = 20) =>
    set((s) => ({
      phase: "booting",
      busyLabel: label,
      busySince: s.busySince ?? Date.now(),
      progress: clampProgress(progress),
      errorMessage: null,
    })),

  setPendingSave: (label = "Pending save…") =>
    set((s) => ({
      phase: s.busyCount > 0 ? "busy" : s.phase === "saving" ? "saving" : "pending",
      saveLabel: label,
      savePending: true,
      progress: s.busyCount > 0 ? s.progress : s.phase === "saving" ? s.progress : 20,
      errorMessage: null,
    })),

  setSaving: (label = "Saving…", progress = 60) =>
    set((s) => ({
      phase: s.busyCount > 0 ? "busy" : "saving",
      saveLabel: label,
      savePending: true,
      busySince: s.busySince ?? Date.now(),
      progress: s.busyCount > 0 ? s.progress : clampProgress(progress),
      errorMessage: null,
    })),

  setSaved: (elapsedMs, extra) =>
    set((s) => ({
      phase: s.busyCount > 0 ? "busy" : "saved",
      saveLabel: "",
      savePending: false,
      busySince: s.busyCount > 0 ? s.busySince : null,
      progress: s.busyCount > 0 ? s.progress : null,
      lastSavedAt: Date.now(),
      lastSaveMs: Math.round(elapsedMs * 100) / 100,
      errorMessage: null,
      ...extra,
    })),

  setError: (message) =>
    set({
      phase: "error",
      busySince: null,
      progress: null,
      savePending: false,
      errorMessage: message,
    }),

  setEngineInfo: (info) => set(info),

  beginBusy: (label, progress = null) =>
    set((s) => ({
      busyCount: s.busyCount + 1,
      busyLabel: label,
      busySince: s.busySince ?? Date.now(),
      progress: clampProgress(progress),
      phase: "busy",
    })),

  setBusyProgress: (progress, label) =>
    set((s) => ({
      progress: clampProgress(progress),
      busyLabel: label !== undefined ? label : s.busyLabel,
    })),

  endBusy: () =>
    set((s) => {
      const next = Math.max(0, s.busyCount - 1);
      const nextPhase: PersistPhase =
        next > 0
          ? "busy"
          : s.errorMessage
            ? "error"
            : s.savePending
              ? s.saveLabel.toLowerCase().includes("saving")
                ? "saving"
                : "pending"
              : s.lastSavedAt
                ? "saved"
                : "idle";
      return {
        busyCount: next,
        busyLabel: next === 0 ? "" : s.busyLabel,
        busySince: next === 0 ? null : s.busySince,
        progress: next === 0 ? null : s.progress,
        phase: nextPhase,
      };
    }),

  setActiveViewCount: (label, count) =>
    set((s) =>
      s.activeViewLabel === label && s.activeRowCount === count
        ? s
        : { activeViewLabel: label, activeRowCount: count },
    ),
}));

/** Yields one animation frame in browser environments so React paints busy/progress UI before heavy CPU work. */
export function yieldToPaint(): Promise<void> {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = window.setTimeout(finish, 32);
    window.requestAnimationFrame(() => {
      window.clearTimeout(timer);
      finish();
    });
  });
}

export async function withBusyStatus<T>(
  label: string,
  fn: (report: (progress: number | null, nextLabel?: string) => void) => Promise<T> | T,
  opts?: { initialProgress?: number | null; yieldFirst?: boolean },
): Promise<T> {
  const store = usePersistStatus.getState();
  store.beginBusy(label, opts?.initialProgress ?? null);
  try {
    if (opts?.yieldFirst !== false) {
      await yieldToPaint();
    }
    return await fn((progress, nextLabel) => {
      usePersistStatus.getState().setBusyProgress(progress, nextLabel);
    });
  } finally {
    usePersistStatus.getState().endBusy();
  }
}
