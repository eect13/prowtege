import { useCallback, useEffect, useMemo, useState } from "react";
import { REGISTER_COLS, type RegisterCols } from "@/lib/finance/types";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";
import { cn } from "@/lib/utils";

export type ColChip = { id: string; label: string };

type VisListener = (next: Record<string, boolean>) => void;
const visListeners = new Map<string, Set<VisListener>>();

function broadcastVisible(key: string, next: Record<string, boolean>) {
  const set = visListeners.get(key);
  if (!set) return;
  for (const fn of set) fn(next);
}

function loadVisible(key: string, ids: readonly string[]): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const id of ids) next[id] = true;
  if (typeof window === "undefined") return next;
  try {
    const raw = readStoragePref(key);
    if (!raw) return next;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    for (const id of ids) {
      if (typeof saved[id] === "boolean") next[id] = saved[id];
    }
    if (!ids.some((id) => next[id])) {
      for (const id of ids) next[id] = true;
    }
  } catch {
    /* private mode */
  }
  return next;
}

/** Persist show/hide for list columns across sibling instances (Register chips, other Views). */
export function useColVisible(storageKey: string, ids: readonly string[]) {
  const idKey = ids.join(",");
  const idList = useMemo(() => (idKey ? idKey.split(",") : []), [idKey]);
  const [on, setOn] = useState<Record<string, boolean>>(() => loadVisible(storageKey, idList));

  useEffect(() => {
    setOn(loadVisible(storageKey, idList));
  }, [storageKey, idList]);

  useEffect(() => {
    let set = visListeners.get(storageKey);
    if (!set) {
      set = new Set();
      visListeners.set(storageKey, set);
    }
    const onSync: VisListener = (next) => {
      const normalized: Record<string, boolean> = {};
      for (const id of idList) normalized[id] = next[id] !== false;
      setOn(normalized);
    };
    set.add(onSync);
    return () => {
      set?.delete(onSync);
      if (set && set.size === 0) visListeners.delete(storageKey);
    };
  }, [storageKey, idList]);

  const toggle = useCallback(
    (id: string) => {
      if (!idList.includes(id)) return;
      setOn((prev) => {
        const next = { ...prev, [id]: !prev[id] };
        if (!idList.some((k) => next[k])) return prev;
        writeStoragePref(storageKey, JSON.stringify(next));
        queueMicrotask(() => broadcastVisible(storageKey, next));
        return next;
      });
    },
    [idList, storageKey],
  );

  const showAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const id of idList) next[id] = true;
    setOn(next);
    writeStoragePref(storageKey, JSON.stringify(next));
    queueMicrotask(() => broadcastVisible(storageKey, next));
  }, [idList, storageKey]);

  const hideAttrs = useMemo(() => {
    const attrs: Record<string, string> = {};
    for (const id of idList) {
      if (on[id] === false) attrs[`data-hide-${id}`] = "true";
    }
    return attrs;
  }, [idList, on]);

  const hiddenCount = idList.reduce((n, id) => n + (on[id] === false ? 1 : 0), 0);

  return { on, toggle, showAll, hiddenCount, hideAttrs };
}

export function visibleTableWidth(
  widths: Record<string, number>,
  visible: Record<string, boolean>,
) {
  let sum = 0;
  for (const key of Object.keys(widths)) {
    if (visible[key] === false) continue;
    sum += widths[key] ?? 0;
  }
  return sum;
}

export function ColumnChips({
  columns = REGISTER_COLS,
  cols,
  onToggle,
  onShowAll,
  compact = false,
  hint,
}: {
  columns?: readonly ColChip[];
  cols: Record<string, boolean> | RegisterCols;
  onToggle: (id: string) => void;
  onShowAll?: () => void;
  compact?: boolean;
  hint?: string;
}) {
  const map = cols as Record<string, boolean>;
  const shown = columns.filter((col) => map[col.id] !== false).length;
  const allOn = shown === columns.length;

  return (
    <div>
      {compact ? null : (
        <div className="mb-1 flex items-center justify-between gap-2">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Columns
          </p>
          {onShowAll ? (
            <button
              type="button"
              className="text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              disabled={allOn}
              onClick={onShowAll}
            >
              Show all
            </button>
          ) : null}
        </div>
      )}
      <div
        className="flex flex-wrap justify-center gap-1.5 sm:justify-start"
        role="group"
        aria-label="Columns"
      >
        {columns.map((col) => {
          const on = map[col.id] !== false;
          return (
            <button
              key={col.id}
              type="button"
              aria-pressed={on}
              aria-label={`${on ? "Hide" : "Show"} ${col.label}`}
              className={cn(
                "inline-flex items-center justify-center rounded-full px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                compact ? "h-10 min-h-10 sm:h-9 sm:min-h-9" : "h-11 min-h-11 sm:h-10 sm:min-h-10",
                on
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "border border-border bg-muted text-foreground/85 hover:bg-accent",
              )}
              onClick={() => onToggle(col.id)}
            >
              {col.label}
            </button>
          );
        })}
        {compact && onShowAll ? (
          <button
            type="button"
            className="inline-flex h-10 min-h-10 items-center justify-center rounded-full px-3 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-9 sm:min-h-9"
            disabled={allOn}
            onClick={onShowAll}
          >
            Show all
          </button>
        ) : null}
      </div>
      {compact ? null : (
        <p className="mt-1 text-xs text-muted-foreground">
          {hint ?? "Toggle columns. Cards layout adapts automatically."}
        </p>
      )}
    </div>
  );
}

export function viewColumnExtra(
  columns: readonly ColChip[],
  vis: ReturnType<typeof useColVisible>,
) {
  return (
    <ColumnChips
      columns={columns}
      cols={vis.on}
      onToggle={vis.toggle}
      onShowAll={vis.showAll}
      hint="Hide columns you do not need. Use Auto-fit columns below or double-click a column divider on desktop."
    />
  );
}
