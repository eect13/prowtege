import { useCallback, useEffect, useRef, useState } from "react";
import { FIT_VERSION } from "@/lib/finance/col-fit-mark";
import { ACTIONS_COL_MIN, autoFitTable } from "@/lib/finance/fit-column";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";

export function clampCol(n: number, min = 56, max = 420) {
  return Math.min(max, Math.max(min, Math.round(n)));
}

function readStoredColWidths<K extends string>(
  storageKey: string,
  defaults: Record<K, number>,
  min: number,
  max: number,
): { widths: Record<K, number>; hasSaved: boolean } {
  const next = { ...defaults };
  if (typeof window === "undefined") return { widths: next, hasSaved: false };
  try {
    const raw = readStoragePref(storageKey);
    if (!raw) return { widths: next, hasSaved: false };
    const saved = JSON.parse(raw) as Record<string, unknown>;
    if (saved._fit !== FIT_VERSION) return { widths: next, hasSaved: false };
    for (const key of Object.keys(defaults) as K[]) {
      const value = saved[key];
      if (typeof value === "number" && Number.isFinite(value)) next[key] = clampCol(value, min, max);
    }
    return { widths: next, hasSaved: true };
  } catch {
    return { widths: next, hasSaved: false };
  }
}

export function useColWidths<K extends string>(
  storageKey: string,
  defaults: Record<K, number>,
  opts?: { min?: number; max?: number },
) {
  const min = opts?.min ?? 56;
  const max = opts?.max ?? 420;
  const initial = readStoredColWidths(storageKey, defaults, min, max);
  const [widths, setWidths] = useState<Record<K, number>>(initial.widths);
  const autoFittedRef = useRef(initial.hasSaved);
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;

  useEffect(() => {
    const loaded = readStoredColWidths(storageKey, defaults, min, max);
    autoFittedRef.current = loaded.hasSaved;
    setWidths(loaded.widths);
    // Reload when the storage key changes (party dir customer vs vendor).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, min, max]);

  const tableRef = useCallback(
    (node: HTMLTableElement | null) => {
      if (!node || autoFittedRef.current) return;
      let attempts = 0;
      const tryFit = () => {
        if (autoFittedRef.current) return;
        const rows = node.querySelectorAll("tbody tr");
        if (rows.length === 0) {
          if (attempts < 12) {
            attempts += 1;
            requestAnimationFrame(tryFit);
          }
          return;
        }
        const ids = Object.keys(defaultsRef.current) as K[];
        const measured = autoFitTable(node, ids, { min, max });
        autoFittedRef.current = true;
        setWidths((prev) => {
          const next = { ...prev };
          for (const id of ids) {
            const w = measured[id];
            if (typeof w === "number" && Number.isFinite(w)) {
              next[id] = clampCol(w, id === "actions" ? Math.max(min, ACTIONS_COL_MIN) : min, id === "actions" ? Math.min(max, 320) : max);
            }
          }
          return next;
        });
      };
      requestAnimationFrame(tryFit);
    },
    [min, max],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      writeStoragePref(storageKey, JSON.stringify({ ...widths, _fit: FIT_VERSION }));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [storageKey, widths]);

  const setWidth = useCallback(
    (id: K, next: number) => {
      autoFittedRef.current = true;
      const role = id === "actions" ? "actions" : undefined;
      const floor = role === "actions" ? Math.max(min, ACTIONS_COL_MIN) : min;
      const ceil = role === "actions" ? Math.min(max, 320) : max;
      setWidths((prev) => ({ ...prev, [id]: clampCol(next, floor, ceil) }));
    },
    [min, max],
  );

  const resetWidths = useCallback(() => {
    autoFittedRef.current = true;
    const fresh = { ...defaultsRef.current };
    setWidths(fresh);
    writeStoragePref(storageKey, JSON.stringify({ ...fresh, _fit: FIT_VERSION }));
  }, [storageKey]);

  const tableWidth = (Object.keys(defaults) as K[]).reduce((sum, key) => sum + (widths[key] ?? defaults[key]), 0);

  return { widths, setWidth, resetWidths, tableWidth, tableRef };
}
