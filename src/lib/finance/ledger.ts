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

export function accountBalance(
  data: FinanceData,
  accountId: string,
  asOf?: string,
  from?: string,
): number {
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
export function bookByBankId(data: FinanceData, asOf?: string): Record<string, number> {
  const totals = asOf ? computeAccountTotals(data, asOf) : getFinanceIndex(data).accountTotals();
  const out: Record<string, number> = {};
  for (const bank of data.banks) {
    const t = bank.accountId ? totals.get(bank.accountId) : undefined;
    out[bank.id] = t ? t.debit - t.credit : 0;
  }
  return out;
}

export function cashByBankId(data: FinanceData, asOf?: string): Record<string, number> {
  const all = bookByBankId(data, asOf);
  const out: Record<string, number> = {};
  for (const bank of data.banks) {
    const bal = all[bank.id] ?? 0;
    if (bank.archived && (!asOf || bal === 0)) continue;
    out[bank.id] = bal;
  }
  return out;
}

export function totalCash(data: FinanceData, asOf?: string): number {
  const byBank = cashByBankId(data, asOf);
  let sum = 0;
  for (const amount of Object.values(byBank)) sum += amount;
  return sum;
}

export function spendableCash(data: FinanceData, asOf?: string): number {
  const byBank = cashByBankId(data, asOf);
  let sum = 0;
  for (const bank of data.banks) {
    if (bank.archived || bank.isSafekeeping) continue;
    sum += byBank[bank.id] ?? 0;
  }
  return sum;
}

export function safekeepingCash(data: FinanceData, asOf?: string): number {
  const byBank = cashByBankId(data, asOf);
  let sum = 0;
  for (const bank of data.banks) {
    if (bank.archived || !bank.isSafekeeping) continue;
    sum += byBank[bank.id] ?? 0;
  }
  return sum;
}

export function pendingChecksTotal(
  data: FinanceData,
  bankId?: string,
  opts?: { activeOnly?: boolean; excludeSafekeeping?: boolean; asOf?: string },
): number {
  const byId =
    opts?.activeOnly || opts?.excludeSafekeeping ? getFinanceIndex(data).banksById : null;
  let sum = 0;
  for (const c of data.checks) {
    if (c.status !== "pending") continue;
    if (bankId && c.bankId !== bankId) continue;
    // Check GL postings occur on issueDate, so any pending check with issueDate <= asOf
    // has already reduced Book/Spendable cash and is still sitting uncleared at the bank (including PDCs).
    if (opts?.asOf && c.issueDate && c.issueDate > opts.asOf) continue;
    if (byId) {
      const bank = byId.get(c.bankId);
      if (opts?.activeOnly && (!bank || bank.archived)) continue;
      if (opts?.excludeSafekeeping && bank?.isSafekeeping) continue;
    }
    sum += c.amount;
  }
  return sum;
}

export function pendingByBankId(data: FinanceData, asOf?: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of data.checks) {
    if (c.status !== "pending") continue;
    if (asOf && c.issueDate && c.issueDate > asOf) continue;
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
  if (!invoice || invoice.status === "draft") return 0;
  if (asOf && invoice.date > asOf) return 0;
  if (invoice.status === "void") {
    if (!asOf || !invoice.journalId) return 0;
    const revDate = idx.reversalDatesBySource().get(invoice.journalId);
    if (!revDate || revDate <= asOf) return 0;
  }
  const total = idx.invoiceTotalsById().get(invoiceId) ?? 0;
  const revDates = asOf ? idx.reversalDatesBySource() : null;
  const seenPaymentIds = new Set<string>();
  const seenJournalIds = new Set<string>();
  let paid = 0;
  for (const p of invoice.payments) {
    if (p.id) seenPaymentIds.add(p.id);
    if (p.journalId) seenJournalIds.add(p.journalId);
    if (asOf && p.date > asOf) continue;
    if (revDates && p.journalId) {
      const payRevDate = revDates.get(p.journalId);
      if (payRevDate && payRevDate <= asOf!) continue;
    }
    paid += p.amount;
  }
  if (asOf) {
    const voidRefs = idx.voidPaymentReceiptsByInvoice().get(invoiceId);
    if (voidRefs) {
      for (const r of voidRefs) {
        if (r.date > asOf) continue;
        if (
          (r.paymentId && seenPaymentIds.has(r.paymentId)) ||
          (r.journalId && seenJournalIds.has(r.journalId))
        ) {
          continue;
        }
        const payRevDate =
          (r.journalId ? revDates!.get(r.journalId) : undefined) ??
          (r.reversalJournalId ? idx.journalsById.get(r.reversalJournalId)?.date : undefined);
        if (payRevDate && payRevDate <= asOf) continue;
        paid += r.amount;
      }
    }
  }
  return Math.max(0, total - paid);
}

/** Oldest-first apply. `dues` must already be sorted. Stops when amount is exhausted. */
export function allocateOldest(
  dues: Array<{ id: string; due: number }>,
  amount: number,
): Record<string, number> {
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
  bill: {
    amount: number;
    status: string;
    date?: string;
    journalId?: string;
    payments: { amount: number; date?: string; journalId?: string }[];
  },
  asOf?: string,
  reversalDates?: Map<string, string>,
): number {
  if (bill.status === "void") {
    if (!asOf || !bill.journalId || !reversalDates) return 0;
    const revDate = reversalDates.get(bill.journalId);
    if (!revDate || revDate <= asOf) return 0;
  }
  if (asOf && bill.date && bill.date > asOf) return 0;
  let paid = 0;
  for (const p of bill.payments) {
    if (asOf && p.date && p.date > asOf) continue;
    if (asOf && reversalDates && p.journalId) {
      const payRevDate = reversalDates.get(p.journalId);
      if (payRevDate && payRevDate <= asOf) continue;
    }
    paid += p.amount;
  }
  return Math.max(0, bill.amount - paid);
}

export function openPayables(data: FinanceData, asOf?: string): number {
  if (!asOf) return getFinanceIndex(data).openPayablesTotal();
  const revDates = getFinanceIndex(data).reversalDatesBySource();
  let sum = 0;
  for (const b of data.bills ?? []) sum += billBalance(b, asOf, revDates);
  return sum;
}

export function customerOpenBalance(data: FinanceData, customerId: string): number {
  return getFinanceIndex(data).openReceivablesByCustomer().get(customerId) ?? 0;
}

export function vendorOpenBalance(data: FinanceData, vendorId: string): number {
  return getFinanceIndex(data).openPayablesByVendor().get(vendorId) ?? 0;
}

export function receiptTotal(
  lines: { quantity: number; unitPrice: number }[],
  taxRate: number,
  taxEnabled: boolean,
): number {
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
    if (
      !Number.isSafeInteger(l.debit) ||
      l.debit < 0 ||
      !Number.isSafeInteger(l.credit) ||
      l.credit < 0
    ) {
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
    if (a.journal.date !== b.journal.date) return a.journal.date < b.journal.date ? -1 : 1;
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
  opts?: { excludeClosing?: boolean },
): {
  income: number;
  expense: number;
  net: number;
  byAccount: Array<{ account: Account; amount: number }>;
} {
  const excludeClosing = opts?.excludeClosing !== false;
  const totals = computeAccountTotals(data, asOf, from, { excludeClosing });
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

export interface BalanceSheetReport {
  assets: Array<{ account: Account; balance: number }>;
  liabilities: Array<{ account: Account; balance: number }>;
  equity: Array<{ account: Account; balance: number }>;
  currentEarnings: number;
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  balanced: boolean;
}

export function balanceSheet(data: FinanceData, asOf?: string): BalanceSheetReport {
  const totals = asOf ? computeAccountTotals(data, asOf) : getFinanceIndex(data).accountTotals();
  const assets: Array<{ account: Account; balance: number }> = [];
  const liabilities: Array<{ account: Account; balance: number }> = [];
  const equity: Array<{ account: Account; balance: number }> = [];
  let totalAssets = 0;
  let totalLiabilities = 0;
  let equityAccountsSum = 0;
  let income = 0;
  let expense = 0;

  for (const account of data.accounts) {
    const balance = balanceForAccount(account, totals);
    if (account.type === "income") {
      income += balance;
      continue;
    }
    if (account.type === "expense") {
      expense += balance;
      continue;
    }
    if (balance === 0) continue;
    if (account.type === "asset") {
      assets.push({ account, balance });
      totalAssets += balance;
    } else if (account.type === "liability") {
      liabilities.push({ account, balance });
      totalLiabilities += balance;
    } else if (account.type === "equity") {
      equity.push({ account, balance });
      equityAccountsSum += balance;
    }
  }

  const sortByCode = (a: { account: Account }, b: { account: Account }) =>
    a.account.code.localeCompare(b.account.code, undefined, { numeric: true });
  assets.sort(sortByCode);
  liabilities.sort(sortByCode);
  equity.sort(sortByCode);

  const currentEarnings = income - expense;
  const totalEquity = equityAccountsSum + currentEarnings;
  const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;
  return {
    assets,
    liabilities,
    equity,
    currentEarnings,
    totalAssets,
    totalLiabilities,
    totalEquity,
    totalLiabilitiesAndEquity,
    balanced: totalAssets === totalLiabilitiesAndEquity,
  };
}

export interface CashFlowRow {
  id: string;
  date: string;
  description: string;
  sourceType: JournalSource;
  category: "operating" | "investing" | "financing";
  amount: number;
}

export interface CashFlowReport {
  beginningCash: number;
  operating: CashFlowRow[];
  investing: CashFlowRow[];
  financing: CashFlowRow[];
  netOperating: number;
  netInvesting: number;
  netFinancing: number;
  netChange: number;
  endingCash: number;
  reconciled: boolean;
}

function classifyCashFlowJournal(
  journal: JournalEntry,
  otherAccounts: Account[],
): "operating" | "investing" | "financing" {
  if (journal.sourceType === "opening") return "financing";
  if (
    journal.sourceType === "invoice" ||
    journal.sourceType === "payment" ||
    journal.sourceType === "receipt" ||
    journal.sourceType === "bill" ||
    journal.sourceType === "bill-payment" ||
    journal.sourceType === "check" ||
    journal.sourceType === "expense" ||
    journal.sourceType === "deposit"
  ) {
    // Check if counterpart is equity, long-term liability (loans 2400+), or fixed/long-term asset
    if (
      otherAccounts.some(
        (a) => a.type === "equity" || (a.type === "liability" && Number(a.code) >= 2400),
      )
    ) {
      return "financing";
    }
    if (
      otherAccounts.some(
        (a) =>
          a.type === "asset" &&
          a.code !== "1200" &&
          a.code !== "1300" &&
          !a.bankId &&
          Number(a.code) >= 1500,
      )
    ) {
      return "investing";
    }
    return "operating";
  }
  if (
    otherAccounts.some(
      (a) => a.type === "equity" || (a.type === "liability" && Number(a.code) >= 2400),
    )
  ) {
    return "financing";
  }
  if (otherAccounts.some((a) => a.type === "asset" && !a.bankId && Number(a.code) >= 1500)) {
    return "investing";
  }
  return "operating";
}

export function cashFlowStatement(data: FinanceData, from?: string, to?: string): CashFlowReport {
  const idx = getFinanceIndex(data);
  const cashAcctIds = new Set(data.accounts.filter((a) => Boolean(a.bankId)).map((a) => a.id));
  let beginningCash = 0;
  let endingCash = 0;
  const operating: CashFlowRow[] = [];
  const investing: CashFlowRow[] = [];
  const financing: CashFlowRow[] = [];

  for (const j of data.journals) {
    let cashDelta = 0;
    const otherAccts: Account[] = [];
    for (const l of j.lines) {
      if (cashAcctIds.has(l.accountId)) {
        cashDelta += l.debit - l.credit;
      } else {
        const acct = idx.accountsById.get(l.accountId);
        if (acct) otherAccts.push(acct);
      }
    }
    if (cashDelta === 0) continue;
    if (to && j.date > to) continue;
    endingCash += cashDelta;
    if (from && j.date < from) {
      beginningCash += cashDelta;
      continue;
    }
    // Internal transfers net to zero across cash accounts; skip if zero-sum (already handled by cashDelta === 0).
    const category = classifyCashFlowJournal(j, otherAccts);
    const row: CashFlowRow = {
      id: j.id,
      date: j.date,
      description: j.description,
      sourceType: j.sourceType,
      category,
      amount: cashDelta,
    };
    if (category === "operating") operating.push(row);
    else if (category === "investing") investing.push(row);
    else financing.push(row);
  }

  const byDate = (a: CashFlowRow, b: CashFlowRow) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  operating.sort(byDate);
  investing.sort(byDate);
  financing.sort(byDate);

  const netOperating = operating.reduce((s, r) => s + r.amount, 0);
  const netInvesting = investing.reduce((s, r) => s + r.amount, 0);
  const netFinancing = financing.reduce((s, r) => s + r.amount, 0);
  const netChange = netOperating + netInvesting + netFinancing;
  return {
    beginningCash,
    operating,
    investing,
    financing,
    netOperating,
    netInvesting,
    netFinancing,
    netChange,
    endingCash,
    reconciled: beginningCash + netChange === endingCash,
  };
}
