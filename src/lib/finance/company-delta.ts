import type { FinanceData, JournalEntry } from "./types";

export const DELTA_ENTITY_KINDS = [
  "banks",
  "accounts",
  "customers",
  "vendors",
  "employees",
  "invoices",
  "bills",
  "receipts",
  "checks",
  "budgetItems",
  "recurrences",
  "reconHistory",
  "closeHistory",
  "audit",
] as const;

export type DeltaEntityKind = (typeof DELTA_ENTITY_KINDS)[number];

export interface EntityUpsertEntry {
  sortIdx: number;
  item: unknown;
}

export interface CompanyDelta {
  settings?: FinanceData["settings"];
  nextNumbers?: FinanceData["nextNumbers"];
  registerOrder?: FinanceData["registerOrder"];
  entityUpserts?: Partial<Record<DeltaEntityKind, EntityUpsertEntry[]>>;
  entityDeletes?: Partial<Record<DeltaEntityKind, string[]>>;
  journalUpserts?: JournalEntry[];
  journalDeletes?: string[];
}

function itemId(item: unknown, kind: string, idx: number): string {
  if (item && typeof item === "object" && "id" in item) {
    const raw = (item as { id?: unknown }).id;
    if (typeof raw === "string" && raw.length > 0) return raw;
  }
  return `${kind}-${idx}`;
}

/**
 * Computes a minimal structural delta between two copy-on-write FinanceData snapshots.
 * Returns `null` when nothing changed so IPC can be skipped entirely.
 */
export function computeCompanyDelta(prev: FinanceData, next: FinanceData): CompanyDelta | null {
  if (prev === next) return null;

  const delta: CompanyDelta = {};
  let changed = false;

  if (prev.settings !== next.settings) {
    delta.settings = next.settings;
    changed = true;
  }
  if (prev.nextNumbers !== next.nextNumbers) {
    delta.nextNumbers = next.nextNumbers;
    changed = true;
  }
  if (prev.registerOrder !== next.registerOrder) {
    delta.registerOrder = next.registerOrder;
    changed = true;
  }

  for (const kind of DELTA_ENTITY_KINDS) {
    const prevArr = (prev[kind] ?? []) as unknown[];
    const nextArr = (next[kind] ?? []) as unknown[];
    if (prevArr === nextArr) continue;

    const prevMap = new Map<string, { idx: number; item: unknown }>();
    for (let i = 0; i < prevArr.length; i += 1) {
      prevMap.set(itemId(prevArr[i], kind, i), { idx: i, item: prevArr[i] });
    }

    const upserts: EntityUpsertEntry[] = [];
    for (let i = 0; i < nextArr.length; i += 1) {
      const item = nextArr[i];
      const id = itemId(item, kind, i);
      const before = prevMap.get(id);
      if (before) {
        prevMap.delete(id);
        if (before.item === item && before.idx === i) continue;
      }
      upserts.push({ sortIdx: i, item });
    }

    const deletes = [...prevMap.keys()];
    if (upserts.length > 0) {
      if (!delta.entityUpserts) delta.entityUpserts = {};
      delta.entityUpserts[kind] = upserts;
      changed = true;
    }
    if (deletes.length > 0) {
      if (!delta.entityDeletes) delta.entityDeletes = {};
      delta.entityDeletes[kind] = deletes;
      changed = true;
    }
  }

  const prevJournals = prev.journals ?? [];
  const nextJournals = next.journals ?? [];
  if (prevJournals !== nextJournals) {
    const prevJMap = new Map<string, JournalEntry>();
    for (let i = 0; i < prevJournals.length; i += 1) {
      prevJMap.set(itemId(prevJournals[i], "jrn", i), prevJournals[i]);
    }
    const jUpserts: JournalEntry[] = [];
    for (let i = 0; i < nextJournals.length; i += 1) {
      const j = nextJournals[i];
      const id = itemId(j, "jrn", i);
      const before = prevJMap.get(id);
      if (before) {
        prevJMap.delete(id);
        if (before === j) continue;
      }
      jUpserts.push(j.id ? j : { ...j, id });
    }
    const jDeletes = [...prevJMap.keys()];
    if (jUpserts.length > 0) {
      delta.journalUpserts = jUpserts;
      changed = true;
    }
    if (jDeletes.length > 0) {
      delta.journalDeletes = jDeletes;
      changed = true;
    }
  }

  return changed ? delta : null;
}
