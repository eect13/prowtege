import type {
  Account,
  Bank,
  Customer,
  Employee,
  FinanceData,
  Invoice,
  JournalEntry,
  Vendor,
} from "./types";

export interface AccountTotals {
  debit: number;
  credit: number;
}

export class FinanceIndex {
  readonly data: FinanceData;
  readonly accountsById = new Map<string, Account>();
  readonly accountsByCode = new Map<string, Account>();
  readonly banksById = new Map<string, Bank>();
  readonly customersById = new Map<string, Customer>();
  readonly vendorsById = new Map<string, Vendor>();
  readonly employeesById = new Map<string, Employee>();
  readonly journalsById = new Map<string, JournalEntry>();
  readonly invoicesById = new Map<string, Invoice>();

  private _accountTotals: Map<string, AccountTotals> | null = null;
  private _invoiceTotals: Map<string, number> | null = null;
  private _reversalDates: Map<string, string> | null = null;
  private _openARByCustomer: Map<string, number> | null = null;
  private _openARTotal: number | null = null;
  private _openAPByVendor: Map<string, number> | null = null;
  private _openAPTotal: number | null = null;

  constructor(data: FinanceData) {
    this.data = data;
    for (const a of data.accounts ?? []) {
      this.accountsById.set(a.id, a);
      if (a.code && !this.accountsByCode.has(a.code)) this.accountsByCode.set(a.code, a);
    }
    for (const b of data.banks ?? []) this.banksById.set(b.id, b);
    for (const c of data.customers ?? []) this.customersById.set(c.id, c);
    for (const v of data.vendors ?? []) this.vendorsById.set(v.id, v);
    for (const e of data.employees ?? []) this.employeesById.set(e.id, e);
    for (const j of data.journals ?? []) this.journalsById.set(j.id, j);
    for (const inv of data.invoices ?? []) this.invoicesById.set(inv.id, inv);
  }

  accountTotals(): Map<string, AccountTotals> {
    if (this._accountTotals) return this._accountTotals;
    const map = scanAccountTotals(this.data.journals ?? []);
    this._accountTotals = map;
    return map;
  }

  invoiceTotalsById(): Map<string, number> {
    if (this._invoiceTotals) return this._invoiceTotals;
    const map = new Map<string, number>();
    for (const inv of this.data.invoices ?? []) {
      let sub = 0;
      for (const line of inv.lines) sub += Math.round(line.quantity * line.unitPrice);
      const tax = inv.taxRate > 0 ? Math.round((sub * inv.taxRate) / 100) : 0;
      map.set(inv.id, sub + tax);
    }
    this._invoiceTotals = map;
    return map;
  }

  reversalDatesBySource(): Map<string, string> {
    if (this._reversalDates) return this._reversalDates;
    const map = new Map<string, string>();
    for (const entry of this.data.journals ?? []) {
      if (entry.sourceType === "reversal" && entry.sourceId && entry.date) {
        const prev = map.get(entry.sourceId);
        if (!prev || entry.date < prev) map.set(entry.sourceId, entry.date);
      }
    }
    this._reversalDates = map;
    return map;
  }

  openReceivablesByCustomer(): Map<string, number> {
    if (this._openARByCustomer) return this._openARByCustomer;
    const totals = this.invoiceTotalsById();
    const byCustomer = new Map<string, number>();
    let grand = 0;
    for (const inv of this.data.invoices ?? []) {
      if (inv.status === "void" || inv.status === "draft") continue;
      let paid = 0;
      for (const p of inv.payments ?? []) paid += p.amount;
      const open = Math.max(0, (totals.get(inv.id) ?? 0) - paid);
      if (open === 0) continue;
      grand += open;
      byCustomer.set(inv.customerId, (byCustomer.get(inv.customerId) ?? 0) + open);
    }
    this._openARByCustomer = byCustomer;
    this._openARTotal = grand;
    return byCustomer;
  }

  openReceivablesTotal(): number {
    if (this._openARTotal === null) this.openReceivablesByCustomer();
    return this._openARTotal ?? 0;
  }

  openPayablesByVendor(): Map<string, number> {
    if (this._openAPByVendor) return this._openAPByVendor;
    const byVendor = new Map<string, number>();
    let grand = 0;
    for (const bill of this.data.bills ?? []) {
      if (bill.status === "void") continue;
      let paid = 0;
      for (const p of bill.payments ?? []) paid += p.amount;
      const open = Math.max(0, bill.amount - paid);
      if (open === 0) continue;
      grand += open;
      byVendor.set(bill.vendorId, (byVendor.get(bill.vendorId) ?? 0) + open);
    }
    this._openAPByVendor = byVendor;
    this._openAPTotal = grand;
    return byVendor;
  }

  openPayablesTotal(): number {
    if (this._openAPTotal === null) this.openPayablesByVendor();
    return this._openAPTotal ?? 0;
  }
}

const INDEX_CACHE = new WeakMap<FinanceData, FinanceIndex>();

export function getFinanceIndex(data: FinanceData): FinanceIndex {
  let hit = INDEX_CACHE.get(data);
  if (!hit) {
    hit = new FinanceIndex(data);
    INDEX_CACHE.set(data, hit);
  }
  return hit;
}

function scanAccountTotals(journals: JournalEntry[], asOf?: string, from?: string, excludeClosing = false): Map<string, AccountTotals> {
  const map = new Map<string, AccountTotals>();
  const closingIds = excludeClosing
    ? new Set(journals.filter((e) => e.sourceType === "close").map((e) => e.id))
    : null;
  for (const entry of journals) {
    if (
      excludeClosing &&
      (entry.sourceType === "close" ||
        (entry.sourceType === "reversal" && entry.sourceId && closingIds!.has(entry.sourceId)))
    ) {
      continue;
    }
    if (asOf && entry.date > asOf) continue;
    if (from && entry.date < from) continue;
    for (const line of entry.lines) {
      let cell = map.get(line.accountId);
      if (!cell) {
        cell = { debit: line.debit, credit: line.credit };
        map.set(line.accountId, cell);
      } else {
        cell.debit += line.debit;
        cell.credit += line.credit;
      }
    }
  }
  return map;
}

/** Single-pass account totals over `journals`; hits WeakMap cache when unfiltered. */
export function computeAccountTotals(
  data: FinanceData,
  asOf?: string,
  from?: string,
  opts?: { excludeClosing?: boolean },
): Map<string, AccountTotals> {
  const excludeClosing = Boolean(opts?.excludeClosing);
  if (!asOf && !from && !excludeClosing) return getFinanceIndex(data).accountTotals();
  return scanAccountTotals(data.journals ?? [], asOf, from, excludeClosing);
}

export function balanceForAccount(account: Account | undefined, totals: Map<string, AccountTotals>): number {
  if (!account) return 0;
  const cell = totals.get(account.id);
  if (!cell) return 0;
  return account.type === "asset" || account.type === "expense"
    ? cell.debit - cell.credit
    : cell.credit - cell.debit;
}
