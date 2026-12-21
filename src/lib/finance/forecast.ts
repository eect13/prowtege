import { addDaysIso, todayIso } from "./format";
import {
  billBalance,
  invoiceBalance,
  invoiceTotal,
  openPayables,
  spendableCash,
  totalCash,
} from "./ledger";
import { cashDailyDeltasByBank } from "./register";
import type { BudgetItem, FinanceData } from "./types";

export interface ForecastPoint {
  date: string;
  cash: number;
  inflows: number;
  outflows: number;
}

export interface BankMatrixColumn {
  id: string;
  nickname: string;
  name: string;
  isSafekeeping: boolean;
  startingBalance: number;
  minBalance: number;
  endingBalance: number;
}

export interface BankMatrixRow {
  date: string;
  balances: Record<string, number>;
  deltas: Record<string, number>;
  total: number;
  dayDelta: number;
  hasActivity: boolean;
}

export interface BankDailyMatrix {
  asOf: string;
  endDate: string;
  days: number;
  banks: BankMatrixColumn[];
  rows: BankMatrixRow[];
  totalStarting: number;
  totalEnding: number;
  totalMin: number;
}

function bump(map: Map<string, number>, date: string, amount: number) {
  if (!amount) return;
  map.set(date, (map.get(date) ?? 0) + amount);
}

function monthOf(iso: string): string {
  return (iso || "").slice(0, 7);
}

function nameWords(name: string): string[] {
  return name
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3);
}

function textHit(payee: string, memo: string, words: string[]): boolean {
  if (words.length === 0) return false;
  const have = new Set(
    `${payee} ${memo}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  return words.every((word) => have.has(word));
}

/** Exact, or a half-month / double of the budget line. */
function amountRelation(amount: number, budget: number): "exact" | "portion" | "none" {
  if (!amount || !budget) return "none";
  if (amount === budget) return "exact";
  if (amount * 2 === budget || budget * 2 === amount) return "portion";
  return "none";
}

type CoverSlot = { item: BudgetItem; covered: number; words: string[] };

function slotsFor(data: FinanceData, month: string, cache: Map<string, CoverSlot[]>): CoverSlot[] {
  const hit = cache.get(month);
  if (hit) return hit;
  const slots = data.budgetItems
    .filter(
      (item) => item.startMonth.trim().length > 0 && item.startMonth <= month && item.amount > 0,
    )
    .map((item) => ({ item, covered: 0, words: nameWords(item.name) }));
  cache.set(month, slots);
  return slots;
}

/** Assign this document to one budget line. Returns nothing; mutates `covered`. */
function claim(
  slots: CoverSlot[],
  kind: "inflow" | "outflow",
  amount: number,
  payee: string,
  memo: string,
  accountId: string,
  anyInflow: boolean,
) {
  if (amount <= 0) return;
  let best: CoverSlot | null = null;
  let score = 0;
  for (const slot of slots) {
    if (slot.item.kind !== kind || slot.covered >= slot.item.amount) continue;
    const named = textHit(payee, memo, slot.words);
    const acct = Boolean(slot.item.accountId) && slot.item.accountId === accountId;
    const rel = amountRelation(amount, slot.item.amount);
    let s = 0;
    if (kind === "inflow" && anyInflow) s = named ? 3 : 1;
    else if (named) s = 4;
    else if (acct && rel !== "none") s = rel === "exact" ? 3 : 2;
    if (s > score) {
      score = s;
      best = slot;
    }
  }
  if (!best) return;
  best.covered += Math.min(best.item.amount - best.covered, amount);
}

/**
 * One pass over checks, bills, and invoices.
 * `covered` is how much of each budget line that month already explains.
 * Open invoices and bills dated before `start` are not in these maps — the caller parks them on `start`.
 */
function coverByMonth(data: FinanceData, fromMonth: string): Map<string, CoverSlot[]> {
  const cache = new Map<string, CoverSlot[]>();
  const take = (month: string) => (month >= fromMonth ? slotsFor(data, month, cache) : null);
  const bankAccountIds = new Set(data.accounts.filter((a) => a.bankId).map((a) => a.id));

  for (const chk of data.checks) {
    if (chk.status === "voided" || chk.status === "bounced") continue;
    const month = monthOf(chk.postDate || chk.issueDate);
    const slots = take(month);
    if (!slots) continue;
    claim(slots, "outflow", chk.amount, chk.payee, chk.memo ?? "", chk.accountId ?? "", false);
  }
  for (const bill of data.bills ?? []) {
    if (bill.status === "void") continue;
    const month = monthOf(bill.dueDate || bill.date);
    const slots = take(month);
    if (!slots) continue;
    claim(slots, "outflow", bill.amount, "", bill.memo ?? "", bill.accountId ?? "", false);
  }
  for (const inv of data.invoices) {
    if (inv.status !== "sent" && inv.status !== "partial" && inv.status !== "paid") continue;
    const month = monthOf(inv.dueDate || inv.date);
    const slots = take(month);
    if (!slots) continue;
    const amt =
      inv.status === "paid"
        ? inv.payments.reduce((s, p) => s + p.amount, 0)
        : invoiceTotal(data, inv.id);
    claim(slots, "inflow", amt, "", "", "", true);
  }
  for (const r of data.receipts) {
    if (r.kind !== "cash-sale" || r.status !== "posted") continue;
    const slots = take(monthOf(r.date));
    if (!slots) continue;
    claim(slots, "inflow", r.amount, r.receivedFrom ?? "", r.memo ?? "", "", true);
  }
  for (const j of data.journals) {
    if (j.sourceType !== "expense" && j.sourceType !== "deposit") continue;
    const slots = take(monthOf(j.date));
    if (!slots) continue;
    const kind = j.sourceType === "deposit" ? "inflow" : "outflow";
    for (const line of j.lines) {
      if (bankAccountIds.has(line.accountId)) continue;
      const amt = kind === "inflow" ? line.credit : line.debit;
      if (amt <= 0) continue;
      claim(
        slots,
        kind,
        amt,
        "",
        `${j.description} ${line.memo}`,
        line.accountId,
        kind === "inflow",
      );
    }
  }
  return cache;
}

/** Start of the cash path: today, or the day after a lock that is still in the future. */
export function forecastAsOf(data: FinanceData, now = todayIso()): string {
  const closed = (data.settings.closedThrough || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(closed) && closed >= now) return addDaysIso(closed, 1);
  return now;
}

/** True when that month already has a check or an open bill on this account. */
export function monthAlreadyHasAccountCash(
  data: FinanceData,
  accountId: string,
  month: string,
): boolean {
  if (!accountId || month.length < 7) return false;
  for (const chk of data.checks) {
    if (chk.accountId !== accountId) continue;
    if (chk.status === "voided" || chk.status === "bounced") continue;
    if (monthOf(chk.postDate || chk.issueDate) === month) return true;
  }
  for (const bill of data.bills ?? []) {
    if (bill.accountId !== accountId || bill.status === "void" || bill.status === "paid") continue;
    if (monthOf(bill.dueDate || bill.date) === month) return true;
  }
  return false;
}

/** True when matching cash or invoices already fill this budget line for the month. */
export function budgetItemCovered(data: FinanceData, item: BudgetItem, month: string): boolean {
  if (!item.amount) return monthAlreadyHasAccountCash(data, item.accountId ?? "", month);
  const row = coverByMonth(data, month)
    .get(month)
    ?.find((s) => s.item.id === item.id);
  return Boolean(row && row.covered >= item.amount);
}

export function cashForecast(
  data: FinanceData,
  days = 90,
  asOf = forecastAsOf(data),
): ForecastPoint[] {
  const dayCount = Math.max(1, Math.min(1825, Math.round(Number.isFinite(days) ? days : 90)));
  const start = asOf;
  const end = addDaysIso(start, dayCount - 1);
  const thisMonth = start.slice(0, 7);
  const activeBanks = new Set(
    data.banks.filter((b) => !b.archived && !b.isSafekeeping).map((b) => b.id),
  );
  const activeBankAcctIds = new Set(
    data.accounts.filter((a) => a.bankId && activeBanks.has(a.bankId)).map((a) => a.id),
  );
  const pendingCheckJournalIds = new Set<string>();
  let futurePending = 0;
  for (const chk of data.checks) {
    if (chk.status !== "pending") continue;
    if (!activeBanks.has(chk.bankId)) continue;
    if (chk.journalId) pendingCheckJournalIds.add(chk.journalId);
    if (chk.issueDate < start && (chk.postDate || chk.issueDate) >= start)
      futurePending += chk.amount;
  }
  let cash = spendableCash(data, addDaysIso(start, -1)) + futurePending;
  const points: ForecastPoint[] = [];
  const inByDate = new Map<string, number>();
  const outByDate = new Map<string, number>();
  const covered = coverByMonth(data, thisMonth);

  // Include posted operating-bank cash activity dated within [start, end] (e.g., today's cash sales,
  // invoice/bill payments, deposits, expenses, cleared checks, and -SK transfers into operating banks),
  // excluding pending checks which are scheduled below on their postDate/issueDate.
  for (const j of data.journals ?? []) {
    if (!j.date || j.date < start || j.date > end) continue;
    if (pendingCheckJournalIds.has(j.id)) continue;
    let delta = 0;
    for (const line of j.lines) {
      if (activeBankAcctIds.has(line.accountId)) {
        delta += line.debit - line.credit;
      }
    }
    if (delta > 0) bump(inByDate, j.date, delta);
    else if (delta < 0) bump(outByDate, j.date, -delta);
  }

  for (const inv of data.invoices) {
    if (inv.status !== "sent" && inv.status !== "partial") continue;
    const due = inv.dueDate || inv.date || start;
    bump(inByDate, due < start ? start : due, invoiceBalance(data, inv.id));
  }
  for (const chk of data.checks) {
    if (chk.status !== "pending") continue;
    if (!activeBanks.has(chk.bankId)) continue;
    const when = chk.postDate || chk.issueDate;
    if (when >= start) bump(outByDate, when, chk.amount);
  }
  for (const bill of data.bills ?? []) {
    if (bill.status !== "open" && bill.status !== "partial") continue;
    const due = bill.dueDate || bill.date || start;
    bump(outByDate, due < start ? start : due, billBalance(bill));
  }

  for (let i = 0; i < dayCount; i += 1) {
    const date = addDaysIso(start, i);
    let inflows = inByDate.get(date) ?? 0;
    let outflows = outByDate.get(date) ?? 0;
    const month = date.slice(0, 7);
    // This month's leftover budget lands today. Later months land on the 1st.
    const apply = month === thisMonth ? start : `${month}-01`;
    if (date === apply) {
      for (const slot of covered.get(month) ?? []) {
        const gap = slot.item.amount - slot.covered;
        if (gap <= 0) continue;
        if (slot.item.kind === "inflow") inflows += gap;
        else outflows += gap;
      }
    }
    cash += inflows - outflows;
    points.push({ date, cash, inflows, outflows });
  }

  return points;
}

export function projectedCash(data: FinanceData): number {
  const receivables = data.invoices
    .filter((i) => i.status === "sent" || i.status === "partial")
    .reduce((s, i) => s + invoiceBalance(data, i.id), 0);
  return totalCash(data) + receivables - openPayables(data);
}

/**
 * Strict bank-assigned daily ending balance matrix across `days` (1–1,825).
 * Accumulates opening balance before `asOf` plus daily dated inflows/outflows (including pending/PDCs and transfers)
 * for each active bank so every row shows that day's ending balance per bank and combined Total.
 */
export function bankDailyBalanceForecast(
  data: FinanceData,
  days = 30,
  asOf = todayIso(),
  opts?: { includeSafekeeping?: boolean },
): BankDailyMatrix {
  const dayCount = Math.max(1, Math.min(1825, Math.round(Number.isFinite(days) ? days : 30)));
  const start = asOf;
  const endDate = addDaysIso(start, dayCount - 1);
  const includeSk = opts?.includeSafekeeping !== false;
  const activeBanks = data.banks.filter((b) => !b.archived && (includeSk || !b.isSafekeeping));

  const { openingByBank, deltasByBank } = cashDailyDeltasByBank(
    data,
    activeBanks.map((b) => b.id),
    start,
    endDate,
  );

  const running = new Map<string, number>();
  const startingByBank = new Map<string, number>();
  const minByBank = new Map<string, number>();

  let totalStarting = 0;
  for (const bank of activeBanks) {
    const opening = openingByBank.get(bank.id) ?? bank.openingBalance;
    running.set(bank.id, opening);
    startingByBank.set(bank.id, opening);
    minByBank.set(bank.id, opening);
    totalStarting += opening;
  }

  const rows: BankMatrixRow[] = [];
  let totalMin = totalStarting;

  for (let i = 0; i < dayCount; i += 1) {
    const date = addDaysIso(start, i);
    const balances: Record<string, number> = {};
    const deltas: Record<string, number> = {};
    let total = 0;
    let dayDelta = 0;
    let hasActivity = false;

    for (const bank of activeBanks) {
      const bankDelta = deltasByBank.get(bank.id)?.get(date) ?? 0;
      const next = (running.get(bank.id) ?? 0) + bankDelta;
      running.set(bank.id, next);
      balances[bank.id] = next;
      deltas[bank.id] = bankDelta;
      total += next;
      dayDelta += bankDelta;
      if (bankDelta !== 0) hasActivity = true;
      const curMin = minByBank.get(bank.id);
      if (i === 0 || curMin === undefined || next < curMin) minByBank.set(bank.id, next);
    }

    if (i === 0 || total < totalMin) totalMin = total;
    rows.push({ date, balances, deltas, total, dayDelta, hasActivity });
  }

  let totalEnding = 0;
  const banks: BankMatrixColumn[] = activeBanks.map((bank) => {
    const endingBalance = running.get(bank.id) ?? 0;
    totalEnding += endingBalance;
    return {
      id: bank.id,
      nickname: bank.nickname,
      name: bank.name,
      isSafekeeping: Boolean(bank.isSafekeeping),
      startingBalance: startingByBank.get(bank.id) ?? 0,
      minBalance: minByBank.get(bank.id) ?? 0,
      endingBalance,
    };
  });

  return {
    asOf: start,
    endDate,
    days: dayCount,
    banks,
    rows,
    totalStarting,
    totalEnding,
    totalMin,
  };
}
