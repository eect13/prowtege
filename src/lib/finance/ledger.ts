import { newId } from "./ids";
import { balanceForAccount, computeAccountTotals, getFinanceIndex } from "./index-cache";
import type {
  Account,
  AccountType,
  FinanceData,
  JournalEntry,
  JournalLine,
  JournalSource,
} from "./types";

export function normalBalance(type: AccountType): "debit" | "credit" {
  return type === "asset" || type === "expense" ? "debit" : "credit";
}

export function accountBalance(data: FinanceData, accountId: string, asOf?: string, from?: string): number {
  const idx = getFinanceIndex(data);
  const account = idx.accountsById.get(accountId);
  if (!account) return 0;
  if (!asOf && !from) {
    return balanceForAccount(account, idx.accountTotals());
  }
  let debit = 0;
  let credit = 0;
  for (const entry of data.journals) {
    if (asOf && entry.date > asOf) continue;
    if (from && entry.date < from) continue;
    for (const line of entry.lines) {
      if (line.accountId !== accountId) continue;
      debit += line.debit;
      credit += line.credit;
    }
  }
  return normalBalance(account.type) === "debit" ? debit - credit : credit - debit;
}

export function bankBookBalance(data: FinanceData, bankId: string, asOf?: string): number {
  const bank = getFinanceIndex(data).banksById.get(bankId);
  if (!bank) return 0;
  return accountBalance(data, bank.accountId, asOf);
}

/** One pass over the journals. Includes closed banks. */
export function bookByBankId(data: FinanceData): Record<string, number> {
  const totals = getFinanceIndex(data).accountTotals();
  const out: Record<string, number> = {};
  for (const bank of data.banks) {
    const t = bank.accountId ? totals.get(bank.accountId) : undefined;
    out[bank.id] = t ? t.debit - t.credit : 0;
  }
  return out;
}

export function cashByBankId(data: FinanceData): Record<string, number> {
  const all = bookByBankId(data);
  const out: Record<string, number> = {};
  for (const bank of data.banks) {
    if (bank.archived) continue;
    out[bank.id] = all[bank.id] ?? 0;
  }
  return out;
}

export function totalCash(data: FinanceData): number {
  const byBank = cashByBankId(data);
  let sum = 0;
  for (const amount of Object.values(byBank)) sum += amount;
  return sum;
}

export function spendableCash(data: FinanceData): number {
  const byBank = cashByBankId(data);
  let sum = 0;
  for (const bank of data.banks) {
    if (bank.archived || bank.isSafekeeping) continue;
    sum += byBank[bank.id] ?? 0;
  }
  return sum;
}

export function safekeepingCash(data: FinanceData): number {
  const byBank = cashByBankId(data);
  let sum = 0;
  for (const bank of data.banks) {
    if (bank.archived || !bank.isSafekeeping) continue;
    sum += byBank[bank.id] ?? 0;
  }
  return sum;
}

export function pendingChecksTotal(data: FinanceData, bankId?: string): number {
  let sum = 0;
  for (const c of data.checks) {
    if (c.status !== "pending") continue;
    if (bankId && c.bankId !== bankId) continue;
    sum += c.amount;
  }
  return sum;
}

export function pendingByBankId(data: FinanceData): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of data.checks) {
    if (c.status !== "pending") continue;
    out[c.bankId] = (out[c.bankId] ?? 0) + c.amount;
  }
  return out;
}

export function invoiceSubtotal(lines: { quantity: number; unitPrice: number }[]): number {
  return lines.reduce((sum, line) => sum + Math.round(line.quantity * line.unitPrice), 0);
}

/** Tax % field on an existing doc: Settings on, or this document already has a rate. */
export function taxFieldVisible(taxEnabled: boolean, taxRate = 0) {
  return taxEnabled || taxRate > 0;
}

export function invoiceTax(subtotal: number, taxRate: number, taxEnabled: boolean): number {
  if (taxRate <= 0) return 0;
  if (!taxEnabled) return 0;
  return Math.round((subtotal * taxRate) / 100);
}

export function invoiceTotal(data: FinanceData, invoiceId: string): number {
  return getFinanceIndex(data).invoiceTotalsById().get(invoiceId) ?? 0;
}

export function invoicePaid(invoice: { payments: { amount: number }[] }): number {
  return invoice.payments.reduce((sum, p) => sum + p.amount, 0);
}

export function invoiceBalance(data: FinanceData, invoiceId: string, asOf?: string): number {
  const idx = getFinanceIndex(data);
  const invoice = idx.invoicesById.get(invoiceId);
  if (!invoice || invoice.status === "void") return 0;
  if (asOf && invoice.date > asOf) return 0;
  const total = idx.invoiceTotalsById().get(invoiceId) ?? 0;
  let paid = 0;
  for (const p of invoice.payments) {
    if (!asOf || p.date <= asOf) paid += p.amount;
  }
  return Math.max(0, total - paid);
}

/** Oldest-first apply. `dues` must already be sorted. Stops when amount is exhausted. */
export function allocateOldest(dues: Array<{ id: string; due: number }>, amount: number): Record<string, number> {
  const out: Record<string, number> = {};
  let left = Math.max(0, Math.round(amount));
  for (const row of dues) {
    if (left <= 0) break;
    if (row.due <= 0) continue;
    const take = Math.min(row.due, left);
    if (take <= 0) continue;
    out[row.id] = take;
    left -= take;
  }
  return out;
}

export function openReceivables(data: FinanceData, asOf?: string): number {
  if (!asOf) return getFinanceIndex(data).openReceivablesTotal();
  let sum = 0;
  for (const i of data.invoices) sum += invoiceBalance(data, i.id, asOf);
  return sum;
}

export function billPaid(bill: { payments: { amount: number }[] }): number {
  return bill.payments.reduce((sum, p) => sum + p.amount, 0);
}

export function billBalance(
  bill: { amount: number; status: string; date?: string; payments: { amount: number; date?: string }[] },
  asOf?: string,
): number {
  if (bill.status === "void") return 0;
  if (asOf && bill.date && bill.date > asOf) return 0;
  const paid = bill.payments
    .filter((p) => !asOf || !p.date || p.date <= asOf)
    .reduce((sum, p) => sum + p.amount, 0);
  return Math.max(0, bill.amount - paid);
}

export function openPayables(data: FinanceData, asOf?: string): number {
  if (!asOf) return getFinanceIndex(data).openPayablesTotal();
  let sum = 0;
  for (const b of data.bills ?? []) sum += billBalance(b, asOf);
  return sum;
}

export function customerOpenBalance(data: FinanceData, customerId: string): number {
  return getFinanceIndex(data).openReceivablesByCustomer().get(customerId) ?? 0;
}

export function vendorOpenBalance(data: FinanceData, vendorId: string): number {
  return getFinanceIndex(data).openPayablesByVendor().get(vendorId) ?? 0;
}

export function receiptTotal(lines: { quantity: number; unitPrice: number }[], taxRate: number, taxEnabled: boolean): number {
  const sub = invoiceSubtotal(lines);
  return sub + invoiceTax(sub, taxRate, taxEnabled);
}

export function findAccount(data: FinanceData, code: string): Account | undefined {
  return getFinanceIndex(data).accountsByCode.get(code);
}

export function requireAccount(data: FinanceData, code: string): Account {
  const account = findAccount(data, code);
  if (!account) throw new Error(`Missing account ${code}`);
  return account;
}

function line(accountId: string, debit: number, credit: number, memo = ""): JournalLine {
  return { id: newId(), accountId, debit, credit, memo };
}

export function makeJournal(input: {
  date: string;
  description: string;
  sourceType: JournalSource;
  sourceId?: string;
  lines: Array<{ accountId: string; debit: number; credit: number; memo?: string }>;
}): JournalEntry {
  for (const l of input.lines) {
    if (!Number.isSafeInteger(l.debit) || l.debit < 0 || !Number.isSafeInteger(l.credit) || l.credit < 0) {
      throw new Error("Journal line amounts must be non-negative integer cents.");
    }
  }
  const lines = input.lines.map((l) => line(l.accountId, l.debit, l.credit, l.memo ?? ""));
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  if (debit !== credit) {
    throw new Error(`Unbalanced journal: debit ${debit} credit ${credit}`);
  }
  return {
    id: newId(),
    date: input.date,
    description: input.description,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    recon: "pending",
    lines,
    createdAt: Date.now(),
  };
}

export function reverseJournal(entry: JournalEntry, date: string, reason: string): JournalEntry {
  return makeJournal({
    date,
    description: `Reversal: ${reason}`,
    sourceType: "reversal",
    sourceId: entry.id,
    lines: entry.lines.map((l) => ({
      accountId: l.accountId,
      debit: l.credit,
      credit: l.debit,
      memo: l.memo,
    })),
  });
}

export function fiscalStartOn(data: FinanceData, through: string): string {
  const m = Math.min(12, Math.max(1, Math.round(data.settings.fiscalYearStart || 1)));
  const y = Number(through.slice(0, 4));
  const month = Number(through.slice(5, 7));
  if (!Number.isFinite(y) || !Number.isFinite(month)) return `${through.slice(0, 4)}-01-01`;
  const startYear = month >= m ? y : y - 1;
  return `${startYear}-${String(m).padStart(2, "0")}-01`;
}

export function trialBalance(
  data: FinanceData,
  asOf?: string,
): Array<{
  account: Account;
  debit: number;
  credit: number;
  balance: number;
}> {
  const totals = computeAccountTotals(data, asOf);
  return data.accounts
    .map((account) => {
      const balance = balanceForAccount(account, totals);
      const debitNormal = normalBalance(account.type) === "debit";
      return {
        account,
        debit: debitNormal && balance > 0 ? balance : !debitNormal && balance < 0 ? -balance : 0,
        credit: !debitNormal && balance > 0 ? balance : debitNormal && balance < 0 ? -balance : 0,
        balance,
      };
    })
    .filter((row) => row.balance !== 0 || row.account.system);
}

export function vatBalances(
  data: FinanceData,
  asOf?: string,
): { input: number; output: number; netPayable: number } {
  const idx = getFinanceIndex(data);
  const inputAcct = idx.accountsByCode.get("1300");
  const outputAcct = idx.accountsByCode.get("2200");
  if (!inputAcct && !outputAcct) return { input: 0, output: 0, netPayable: 0 };
  const totals = computeAccountTotals(data, asOf);
  const input = balanceForAccount(inputAcct, totals);
  const output = balanceForAccount(outputAcct, totals);
  return { input, output, netPayable: output - input };
}

export type AccountRegisterLine = {
  id: string;
  journalId: string;
  lineId: string;
  date: string;
  sourceType: JournalSource;
  sourceId?: string;
  description: string;
  memo: string;
  debit: number;
  credit: number;
  /** Signed movement respecting normal balance (debit-normal: debit - credit; credit-normal: credit - debit). */
  delta: number;
  balance: number;
};

/**
 * QuickBooks-style chronological running-balance register for any GL account.
 */
export function accountRegisterLines(
  data: FinanceData,
  accountId: string,
  opts?: { dateFrom?: string; dateTo?: string },
): {
  account: Account | undefined;
  opening: number;
  totalDebit: number;
  totalCredit: number;
  ending: number;
  lines: AccountRegisterLine[];
} {
  const account = getFinanceIndex(data).accountsById.get(accountId);
  if (!account) {
    return { account: undefined, opening: 0, totalDebit: 0, totalCredit: 0, ending: 0, lines: [] };
  }
  const sign = normalBalance(account.type) === "debit" ? 1 : -1;
  const dateFrom = opts?.dateFrom || "";
  const dateTo = opts?.dateTo || "";

  let opening = 0;
  const inWindow: Array<{
    journal: JournalEntry;
    line: JournalLine;
    orderIdx: number;
  }> = [];

  for (let ji = 0; ji < data.journals.length; ji += 1) {
    const j = data.journals[ji]!;
    for (const l of j.lines) {
      if (l.accountId !== accountId) continue;
      if (dateFrom && j.date < dateFrom) {
        opening += sign * (l.debit - l.credit);
        continue;
      }
      if (dateTo && j.date > dateTo) continue;
      inWindow.push({ journal: j, line: l, orderIdx: ji });
    }
  }

  inWindow.sort((a, b) => {
    if (a.journal.date !== b.journal.date) return a.journal.date.localeCompare(b.journal.date);
    const ca = a.journal.createdAt ?? 0;
    const cb = b.journal.createdAt ?? 0;
    if (ca !== cb) return ca - cb;
    return a.orderIdx - b.orderIdx;
  });

  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const lines: AccountRegisterLine[] = inWindow.map(({ journal, line }) => {
    const delta = sign * (line.debit - line.credit);
    running += delta;
    totalDebit += line.debit;
    totalCredit += line.credit;
    return {
      id: `${journal.id}:${line.id}`,
      journalId: journal.id,
      lineId: line.id,
      date: journal.date,
      sourceType: journal.sourceType,
      sourceId: journal.sourceId,
      description: journal.description,
      memo: line.memo,
      debit: line.debit,
      credit: line.credit,
      delta,
      balance: running,
    };
  });

  return {
    account,
    opening,
    totalDebit,
    totalCredit,
    ending: running,
    lines,
  };
}

export function incomeStatement(
  data: FinanceData,
  asOf?: string,
  from?: string,
): {
  income: number;
  expense: number;
  net: number;
  byAccount: Array<{ account: Account; amount: number }>;
} {
  const totals = computeAccountTotals(data, asOf, from);
  const byAccount: Array<{ account: Account; amount: number }> = [];
  let income = 0;
  let expense = 0;
  for (const account of data.accounts) {
    if (account.type !== "income" && account.type !== "expense") continue;
    const amount = balanceForAccount(account, totals);
    if (amount === 0) continue;
    byAccount.push({ account, amount });
    if (account.type === "income") income += amount;
    else expense += amount;
  }
  return { income, expense, net: income - expense, byAccount };
}
