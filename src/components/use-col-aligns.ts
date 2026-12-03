import { useCallback, useEffect, useMemo, useState } from "react";
import { useListAlignMode } from "@/lib/list-prefs";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";

export type ColAlign = "left" | "center" | "right";

/** Bump version so Gestalt alignment defaults (left text, right money, center badges/dates/actions) apply cleanly. */
const ALIGN_MARK = "prowtege-colalign";
const ALIGN_VERSION = "gestalt-4";

const RIGHT_COLS = new Set([
  "amount",
  "balance",
  "open",
  "debit",
  "credit",
  "payment",
  "deposit",
  "total",
  "subtotal",
  "tax",
  "opening",
  "rate",
  "gross",
  "net",
  "ytd",
  "inflow",
  "outflow",
  "cash",
  "dueamount",
  "applied",
  "book",
  "pending",
]);

const CENTER_COLS = new Set([
  "actions",
  "bank",
  "status",
  "recon",
  "cleared",
  "type",
  "kind",
  "age",
  "days",
  "source",
  "date",
  "due",
  "duedate",
  "issuedate",
  "issued",
  "post",
  "postdate",
  "hiredate",
  "start",
  "statement",
  "next",
  "number",
  "checknumber",
  "code",
  "method",
  "paytype",
  "active",
  "order",
  "ok",
  "when",
]);

/** Gestalt default align: text left, currency right, dates/codes/badges/actions center. Right-click overrides still persist. */
export function defaultColAlign(id: string): ColAlign {
  const key = id.trim().toLowerCase();
  if (RIGHT_COLS.has(key)) return "right";
  if (CENTER_COLS.has(key)) return "center";
  return "left";
}

export function alignClass(align: ColAlign) {
  if (align === "right") return "text-right";
  if (align === "center") return "text-center";
  return "text-left";
}

/** Body cell class + data-align so CSS/right-click align prefs actually stick. */
export function cellAlign(align?: ColAlign) {
  const a: ColAlign = align ?? "left";
  return { className: alignClass(a), "data-align": a } as const;
}

export function headerJustify(align: ColAlign) {
  if (align === "right") return "justify-end";
  if (align === "center") return "justify-center";
  return "justify-start";
}

export function useColAligns<K extends string>(
  storageKey: string,
  columnIds: readonly K[],
  defaults?: Partial<Record<K, ColAlign>>,
) {
  const [alignMode] = useListAlignMode();
  const idKey = columnIds.join(",");
  const ids = useMemo(() => idKey.split(",") as K[], [idKey]);
  const defaultsKey = JSON.stringify(defaults ?? {});

  const buildDefaults = useCallback(() => {
    const next = {} as Record<K, ColAlign>;
    const preset = JSON.parse(defaultsKey) as Partial<Record<K, ColAlign>>;
    for (const id of ids) {
      next[id] = alignMode === "center" ? "center" : (preset[id] ?? defaultColAlign(id));
    }
    return next;
  }, [ids, defaultsKey, alignMode]);

  const [aligns, setAligns] = useState<Record<K, ColAlign>>(buildDefaults);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let useSaved = true;
    try {
      if (readStoragePref(ALIGN_MARK) !== ALIGN_VERSION) {
        writeStoragePref(ALIGN_MARK, ALIGN_VERSION);
        useSaved = false;
      }
    } catch {
      useSaved = false;
    }
    let next = buildDefaults();
    try {
      const raw = useSaved && alignMode === "smart" ? readStoragePref(storageKey) : null;
      if (raw) {
        const saved = JSON.parse(raw) as Record<string, unknown>;
        for (const id of ids) {
          const v = saved[id];
          if (v === "left" || v === "center" || v === "right") next[id] = v;
        }
      }
    } catch {
      next = buildDefaults();
    }
    setAligns((prev) => {
      const prevKeys = Object.keys(prev) as K[];
      const nextKeys = Object.keys(next) as K[];
      if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === next[k])) {
        return prev;
      }
      return next;
    });
    setHydrated((prev) => (prev ? prev : true));
  }, [storageKey, ids, buildDefaults, alignMode]);

  useEffect(() => {
    if (!hydrated || alignMode !== "smart") return;
    const timer = window.setTimeout(() => {
      writeStoragePref(storageKey, JSON.stringify(aligns));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [storageKey, aligns, hydrated, alignMode]);

  const setAlign = useCallback((id: K, align: ColAlign) => {
    setAligns((prev) => ({ ...prev, [id]: align }));
  }, []);

  const reset = useCallback(() => setAligns(buildDefaults()), [buildDefaults]);

  return { aligns, alignMode, setAlign, reset };
}
