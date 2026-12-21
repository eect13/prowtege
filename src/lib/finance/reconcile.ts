import { cashBook, compareCashLines, type CashLine } from "./register";
import { todayIso } from "./format";
import { getFinanceIndex } from "./index-cache";
import type { FinanceData, ReconNamedLine, ReconStatement } from "./types";

const MS_PER_DAY = 86_400_000;

/** Fast calendar-day integer from YYYY-MM-DD (avoids thousands of date-fns parseISO allocations). */
function isoDayNumber(iso: string): number {
  if (!iso || iso.length < 10) return Number.NaN;
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return Number.NaN;
  return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

export function recsForBank(data: FinanceData, bankId: string): ReconStatement[] {
  return (data.reconHistory ?? [])
    .filter((r) => r.bankId === bankId)
    .sort((a, b) => a.statementDate.localeCompare(b.statementDate) || a.finishedAt - b.finishedAt);
}

export function lastReconForBank(data: FinanceData, bankId: string) {
  return recsForBank(data, bankId).at(-1) ?? null;
}

export function lastReconBefore(data: FinanceData, bankId: string, statementDate: string) {
  return (
    recsForBank(data, bankId)
      .filter((r) => r.statementDate < statementDate)
      .at(-1) ?? null
  );
}

export function lineOnFinishedRecon(
  data: FinanceData,
  kind: string,
  sourceId: string,
  bankId?: string,
): ReconStatement | null {
  return getFinanceIndex(data).reconStatementForKey(kind, sourceId, bankId);
}

export interface ReconcileSnapshot {
  beginning: number;
  reconBeg: number;
  drift: number;
  book: number;
  uncleared: CashLine[];
  /** Prior statement strictly before `statementDate` (used for Beginning balance). */
  last: ReconStatement | null;
  /** Most recent finished statement for this bank overall (used for Last Statement print & Undo Last). */
  latest: ReconStatement | null;
  /** Set when prior `reconHistory` was packed into a year archive and `bank.lastStatementEnding` anchors Beginning. */
  packedAnchorDate?: string;
}

/**
 * Single-pass Reconcile loader: runs `cashBook` ONCE instead of 3 separate scans
 * for beginning balance, book balance, and uncleared lines.
 */
export function reconcileSnapshot(
  data: FinanceData,
  bankId: string,
  statementDate: string,
): ReconcileSnapshot {
  if (!bankId) {
    return {
      beginning: 0,
      reconBeg: 0,
      drift: 0,
      book: 0,
      uncleared: [],
      last: null,
      latest: null,
    };
  }
  const recs = recsForBank(data, bankId);
  const latest = recs.at(-1) ?? null;
  let last: ReconStatement | null = null;
  for (let i = recs.length - 1; i >= 0; i -= 1) {
    if (recs[i]!.statementDate < statementDate) {
      last = recs[i]!;
      break;
    }
  }
  const bank = getFinanceIndex(data).banksById.get(bankId);
  const { opening, lines } = cashBook(data, bankId, { dateTo: statementDate });
  const order = data.registerOrder ?? {};

  // Lines reconciled on statements strictly AFTER statementDate were still uncleared as of statementDate.
  // Excluding them prevents false-positive "begin drift" when inspecting historical as-of dates.
  const reconciledAfterDate = new Set<string>();
  for (const r of recs) {
    if (r.statementDate > statementDate) {
      for (const ref of r.lines ?? []) {
        reconciledAfterDate.add(`${ref.kind}:${ref.sourceId}`);
      }
    }
  }

  let reconBeg = opening;
  let book = opening;
  const uncleared: CashLine[] = [];

  for (const line of lines) {
    if (!line.counts) continue;
    const net = line.deposit - line.payment;
    book += net;
    if (line.kind === "opening") continue;
    const wasReconciledAsOf =
      line.recon === "reconciled" && !reconciledAfterDate.has(`${line.kind}:${line.sourceId}`);
    if (wasReconciledAsOf) {
      reconBeg += net;
    } else {
      uncleared.push(line);
    }
  }

  uncleared.sort((a, b) => compareCashLines(a, b, order));

  // If older reconHistory was packed into a year archive, anchor Beginning on the bank's stored lastStatementEnding.
  let beginning = last ? last.statementEnding : reconBeg;
  let packedAnchorDate: string | undefined;
  if (
    !last &&
    bank?.lastStatementDate &&
    bank.lastStatementDate < statementDate &&
    typeof bank.lastStatementEnding === "number" &&
    Number.isFinite(bank.lastStatementEnding)
  ) {
    beginning = bank.lastStatementEnding;
    packedAnchorDate = bank.lastStatementDate;
  }

  return {
    beginning,
    reconBeg,
    drift: beginning - reconBeg,
    book,
    uncleared,
    last,
    latest,
    packedAnchorDate,
  };
}

/** Last finished statement ending. If none, opening plus already-R lines. */
export function reconBeginning(data: FinanceData, bankId: string, statementDate: string): number {
  return reconcileSnapshot(data, bankId, statementDate).beginning;
}

export function bookBalanceOn(data: FinanceData, bankId: string, asOf: string): number {
  return reconcileSnapshot(data, bankId, asOf).book;
}

/** Posted, not void, not yet R, on or before the statement date. */
export function unclearedLines(
  data: FinanceData,
  bankId: string,
  statementDate: string,
): CashLine[] {
  return reconcileSnapshot(data, bankId, statementDate).uncleared;
}

export function reconClearedNet(ticked: CashLine[]): number {
  return ticked.reduce((sum, line) => sum + line.deposit - line.payment, 0);
}

/** Statement ending minus (beginning + ticked deposits − ticked payments). Zero to finish. */
export function reconDifference(
  beginning: number,
  statementEnding: number,
  ticked: CashLine[],
): number {
  return statementEnding - (beginning + reconClearedNet(ticked));
}

/** Statement + DIT − outstanding − book. Zero when the rec explains. */
export function explainedDifference(
  statementEnding: number,
  dit: number,
  outstanding: number,
  book: number,
): number {
  return statementEnding + dit - outstanding - book;
}

export function daysOutstanding(date: string, asOf = todayIso()): number {
  if (!date) return 0;
  const a = isoDayNumber(asOf);
  const b = isoDayNumber(date);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, a - b);
}

export function reconExplain(
  uncleared: CashLine[],
  tickedKeys: Set<string>,
  keyOf: (line: CashLine) => string,
) {
  const outstanding: CashLine[] = [];
  const inTransit: CashLine[] = [];
  for (const line of uncleared) {
    if (tickedKeys.has(keyOf(line))) continue;
    if (line.payment) outstanding.push(line);
    if (line.deposit) inTransit.push(line);
  }
  return {
    outstanding,
    inTransit,
    outstandingTotal: outstanding.reduce((s, l) => s + l.payment, 0),
    inTransitTotal: inTransit.reduce((s, l) => s + l.deposit, 0),
  };
}

export function isReconAdj(line: CashLine): boolean {
  const hay = `${line.memo} ${line.party}`.toLowerCase();
  if (line.kind === "expense" && hay.includes("service charge")) return true;
  if (line.kind === "deposit" && hay.includes("interest")) return true;
  if (hay.includes("reconciliation adjustment") || hay.includes("reconciliation discrepancy"))
    return true;
  return false;
}

export function namedReconLines(
  lines: CashLine[],
  asOf: string,
  field: "payment" | "deposit",
): ReconNamedLine[] {
  return lines.map((line) => ({
    date: line.date,
    party: line.party,
    number: line.number,
    amount: field === "payment" ? line.payment : line.deposit,
    days: daysOutstanding(line.date, asOf),
    kind: line.kind,
    sourceId: line.sourceId,
  }));
}

export function namedFromCash(lines: CashLine[], asOf: string): ReconNamedLine[] {
  return lines.map((line) => ({
    date: line.date,
    party: line.party,
    number: line.number,
    amount: line.deposit ? line.deposit : -line.payment,
    days: daysOutstanding(line.date, asOf),
    kind: line.kind,
    sourceId: line.sourceId,
  }));
}

export function unclearedAge(lines: CashLine[], asOf: string) {
  const buckets = { d30: 0, d60: 0, d90: 0, late: 0, lateCount: 0 };
  for (const line of lines) {
    const days = daysOutstanding(line.date, asOf);
    const amount = line.payment || line.deposit;
    if (days > 90) {
      buckets.late += amount;
      buckets.lateCount += 1;
    } else if (days > 60) buckets.d90 += amount;
    else if (days > 30) buckets.d60 += amount;
    else buckets.d30 += amount;
  }
  return buckets;
}
