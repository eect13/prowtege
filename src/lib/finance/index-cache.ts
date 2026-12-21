import type {
  Account,
  Bank,
  Customer,
  Employee,
  FinanceData,
  Invoice,
  JournalEntry,
  ReconStatement,
  Vendor,
} from "./types";

export interface AccountTotals {
  debit: number;
  credit: number;
}

export interface VoidPaymentRef {
  paymentId?: string;
  journalId?: string;
  reversalJournalId?: string;
  date: string;
  amount: number;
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
  private _scopedAccountTotals = new Map<string, Map<string, AccountTotals>>();
  private _invoiceTotals: Map<string, number> | null = null;
  private _reversalDates: Map<string, string> | null = null;
  private _openARByCustomer: Map<string, number> | null = null;
  private _openARTotal: number | null = null;
  private _openAPByVendor: Map<string, number> | null = null;
  private _openAPTotal: number | null = null;
  private _customerSalesById: Map<string, number> | null = null;
  private _vendorSpendById: Map<string, number> | null = null;
  private _voidPaymentsByInvoice: Map<string, VoidPaymentRef[]> | null = null;
  private _reconKeysByBank: Map<string, Map<string, ReconStatement>> | null = null;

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

  scopedAccountTotals(
    asOf?: string,
    from?: string,
    excludeClosing = false,
  ): Map<string, AccountTotals> {
    if (!asOf && !from && !excludeClosing) return this.accountTotals();
    const key = `${asOf ?? ""}|${from ?? ""}|${excludeClosing ? 1 : 0}`;
    const hit = this._scopedAccountTotals.get(key);
    if (hit) return hit;
    const map = scanAccountTotals(this.data.journals ?? [], asOf, from, excludeClosing);
    this._scopedAccountTotals.set(key, map);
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

  voidPaymentReceiptsByInvoice(): Map<string, VoidPaymentRef[]> {
    if (this._voidPaymentsByInvoice) return this._voidPaymentsByInvoice;
    const map = new Map<string, VoidPaymentRef[]>();
    const push = (invoiceId: string, ref: VoidPaymentRef) => {
      if (!invoiceId) return;
      const list = map.get(invoiceId);
      if (list) list.push(ref);
      else map.set(invoiceId, [ref]);
    };
    for (const r of this.data.receipts ?? []) {
      if (r.kind !== "payment" || r.status !== "void") continue;
      if (r.applications && r.applications.length > 0) {
        for (const app of r.applications) {
          push(app.invoiceId, {
            paymentId: app.paymentId,
            journalId: r.journalId,
            reversalJournalId: r.reversalJournalId,
            date: r.date,
            amount: app.amount,
          });
        }
      } else if (r.invoiceId) {
        push(r.invoiceId, {
          paymentId: r.paymentId,
          journalId: r.journalId,
          reversalJournalId: r.reversalJournalId,
          date: r.date,
          amount: r.amount,
        });
      }
    }
    this._voidPaymentsByInvoice = map;
    return map;
  }

  reconStatementForKey(kind: string, sourceId: string, bankId?: string): ReconStatement | null {
    if (!this._reconKeysByBank) {
      const byBank = new Map<string, Map<string, ReconStatement>>();
      for (const rec of this.data.reconHistory ?? []) {
        let keys = byBank.get(rec.bankId);
        if (!keys) {
          keys = new Map<string, ReconStatement>();
          byBank.set(rec.bankId, keys);
        }
        for (const l of rec.lines) {
          const token = `${l.kind}:${l.sourceId}`;
          if (!keys.has(token)) keys.set(token, rec);
        }
      }
      this._reconKeysByBank = byBank;
    }
    const token = `${kind}:${sourceId}`;
    if (bankId) return this._reconKeysByBank.get(bankId)?.get(token) ?? null;
    for (const keys of this._reconKeysByBank.values()) {
      const hit = keys.get(token);
      if (hit) return hit;
    }
    return null;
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

  customerTotalSalesById(): Map<string, number> {
    if (this._customerSalesById) return this._customerSalesById;
    const totals = this.invoiceTotalsById();
    const map = new Map<string, number>();
    for (const inv of this.data.invoices ?? []) {
      if (inv.status === "void" || inv.status === "draft" || !inv.customerId) continue;
      map.set(inv.customerId, (map.get(inv.customerId) ?? 0) + (totals.get(inv.id) ?? 0));
    }
    for (const rec of this.data.receipts ?? []) {
      if (rec.status === "void" || rec.kind !== "cash-sale" || !rec.customerId) continue;
      map.set(rec.customerId, (map.get(rec.customerId) ?? 0) + rec.amount);
    }
    this._customerSalesById = map;
    return map;
  }

  vendorTotalSpendById(): Map<string, number> {
    if (this._vendorSpendById) return this._vendorSpendById;
    const map = new Map<string, number>();
    for (const bill of this.data.bills ?? []) {
      if (bill.status === "void" || !bill.vendorId) continue;
      map.set(bill.vendorId, (map.get(bill.vendorId) ?? 0) + bill.amount);
    }
    for (const chk of this.data.checks ?? []) {
      if (!chk.vendorId || chk.status === "voided" || chk.status === "bounced") continue;
      map.set(chk.vendorId, (map.get(chk.vendorId) ?? 0) + chk.amount);
    }
    for (const journal of this.data.journals ?? []) {
      if (journal.sourceType !== "expense" || !journal.vendorId) continue;
      let amt = 0;
      for (const l of journal.lines) amt += l.debit;
      map.set(journal.vendorId, (map.get(journal.vendorId) ?? 0) + amt);
    }
    this._vendorSpendById = map;
    return map;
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

function scanAccountTotals(
  journals: JournalEntry[],
  asOf?: string,
  from?: string,
  excludeClosing = false,
): Map<string, AccountTotals> {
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
    if (from) {
      if (entry.date < from) continue;
      if (entry.sourceType === "condensed") {
        const span = /^Condensed books (\d{4}-\d{2}-\d{2})\.\./.exec(entry.description);
        if (span && span[1] < from) continue;
      }
    }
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

/** Single-pass account totals over `journals`; hits WeakMap-backed FinanceIndex cache for both unfiltered and date-scoped queries. */
export function computeAccountTotals(
  data: FinanceData,
  asOf?: string,
  from?: string,
  opts?: { excludeClosing?: boolean },
): Map<string, AccountTotals> {
  return getFinanceIndex(data).scopedAccountTotals(asOf, from, Boolean(opts?.excludeClosing));
}

export function balanceForAccount(
  account: Account | undefined,
  totals: Map<string, AccountTotals>,
): number {
  if (!account) return 0;
  const cell = totals.get(account.id);
  if (!cell) return 0;
  return account.type === "asset" || account.type === "expense"
    ? cell.debit - cell.credit
    : cell.credit - cell.debit;
}
