import { titleCase, todayIso } from "./format";
import { billBalance, invoiceBalance, invoiceTotal } from "./ledger";
import type { FinanceData, OpenKind, ReceiptKind, ReceiptMethod } from "./types";

export type PartyTxnKind = Extract<OpenKind, "invoice" | "receipt" | "bill" | "check" | "journal">;
export type CustomerTxnFilter = "all" | "invoice" | "payment" | "cash-sale";
export type VendorTxnFilter = "all" | "bill" | "check" | "expense";

export interface PartyTxn {
  id: string;
  /** Unique React/virtualizer key (falls back to `${openKind}-${id}` when absent). */
  rowKey?: string;
  openKind: PartyTxnKind;
  date: string;
  type: string;
  number: string;
  memo: string;
  amount: number;
  open: number;
  /** Running AR/AP after this row, computed oldest → newest. */
  balance: number;
  invoiceStatus?: FinanceData["invoices"][number]["status"];
  billStatus?: FinanceData["bills"][number]["status"];
  checkStatus?: FinanceData["checks"][number]["status"];
  receiptStatus?: FinanceData["receipts"][number]["status"];
  receiptKind?: ReceiptKind;
  receiptMethod?: ReceiptMethod;
  overdue?: boolean;
}

type Ranked = PartyTxn & { signed: number; rank: number };

function withRunningBalance(rows: Ranked[]): PartyTxn[] {
  const chrono = [...rows].sort(
    (a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.number.localeCompare(b.number) || a.id.localeCompare(b.id),
  );
  let running = 0;
  const stamped = chrono.map((row) => {
    running += row.signed;
    return { ...row, balance: running };
  });
  return [...stamped]
    .sort((a, b) => b.date.localeCompare(a.date) || b.rank - a.rank || b.number.localeCompare(a.number) || b.id.localeCompare(a.id))
    .map(({ signed: _signed, rank: _rank, ...rest }) => rest);
}

export function customerHistory(data: FinanceData, customerId: string): PartyTxn[] {
  const today = todayIso();
  const rows: Ranked[] = [];
  for (const invoice of data.invoices) {
    if (invoice.customerId !== customerId) continue;
    const total = invoiceTotal(data, invoice.id);
    const open = invoiceBalance(data, invoice.id);
    const excluded = invoice.status === "void" || invoice.status === "draft";
    rows.push({
      id: invoice.id,
      openKind: "invoice",
      date: invoice.date,
      type: "Invoice",
      number: invoice.number,
      memo: invoice.notes,
      amount: total,
      open,
      balance: 0,
      signed: excluded ? 0 : total,
      rank: 0,
      invoiceStatus: invoice.status,
      overdue: open > 0 && invoice.dueDate < today && invoice.status !== "void" && invoice.status !== "paid",
    });
  }
  for (const receipt of data.receipts) {
    if (receipt.customerId !== customerId) continue;
    const cash = receipt.kind === "cash-sale";
    const safekeep = receipt.kind === "safekeep";
    const voided = receipt.status === "void";
    const typeLabel = safekeep
      ? "Safekeep Check"
      : cash
        ? receipt.method === "check"
          ? "Check Sale"
          : receipt.method === "card"
            ? "Card Sale"
            : receipt.method === "echeck"
              ? "e-Check Sale"
              : receipt.method === "other"
                ? "Other Sale"
                : "Cash Sale"
        : receipt.method === "check"
          ? "Check Payment"
          : receipt.method === "card"
            ? "Card Payment"
            : receipt.method === "echeck"
              ? "e-Check Payment"
              : "Payment";
    rows.push({
      id: receipt.id,
      openKind: "receipt",
      date: receipt.date,
      type: typeLabel,
      number: receipt.number,
      memo: receipt.memo,
      amount: receipt.amount,
      open: 0,
      balance: 0,
      signed: voided || cash || safekeep ? 0 : -receipt.amount,
      rank: safekeep || cash ? 1 : 2,
      receiptStatus: receipt.status,
      receiptKind: receipt.kind,
      receiptMethod: receipt.method,
    });
  }
  return withRunningBalance(rows);
}

export function vendorHistory(data: FinanceData, vendorId: string): PartyTxn[] {
  const today = todayIso();
  const rows: Ranked[] = [];
  for (const bill of data.bills) {
    if (bill.vendorId !== vendorId) continue;
    const open = billBalance(bill);
    const voided = bill.status === "void";
    rows.push({
      id: bill.id,
      rowKey: `bill-${bill.id}`,
      openKind: "bill",
      date: bill.date,
      type: "Bill",
      number: bill.number,
      memo: bill.memo,
      amount: bill.amount,
      open,
      balance: 0,
      signed: voided ? 0 : bill.amount,
      rank: 0,
      billStatus: bill.status,
      overdue: open > 0 && bill.dueDate < today && bill.status !== "void" && bill.status !== "paid",
    });
    if (!voided) {
      for (const pay of bill.payments) {
        rows.push({
          id: bill.id,
          rowKey: `bill-payment-${pay.id}`,
          openKind: "bill",
          date: pay.date,
          type: "Bill Payment",
          number: bill.number,
          memo: bill.memo,
          amount: pay.amount,
          open: 0,
          balance: 0,
          signed: -pay.amount,
          rank: 1,
          billStatus: bill.status,
        });
      }
    }
  }
  for (const check of data.checks) {
    if (check.vendorId !== vendorId) continue;
    rows.push({
      id: check.id,
      openKind: "check",
      date: check.issueDate,
      type: "Check",
      number: `#${check.checkNumber}`,
      memo: check.memo,
      amount: check.amount,
      open: 0,
      balance: 0,
      signed: 0,
      rank: 2,
      checkStatus: check.status,
    });
  }
  for (const journal of data.journals ?? []) {
    if (journal.sourceType !== "expense" || journal.vendorId !== vendorId) continue;
    const amount = journal.lines.reduce((sum, l) => sum + l.debit, 0);
    rows.push({
      id: journal.id,
      openKind: "journal",
      date: journal.date,
      type: "Expense",
      number: "",
      memo: journal.lines.find((l) => l.memo)?.memo || journal.description,
      amount,
      open: 0,
      balance: 0,
      signed: 0,
      rank: 2,
      receiptStatus: "posted",
    });
  }
  return withRunningBalance(rows);
}

/** Lifetime customer activity: non-void, non-draft invoices plus posted direct cash sales. */
export function customerTotalSales(data: FinanceData, customerId: string): number {
  let total = 0;
  for (const inv of data.invoices ?? []) {
    if (inv.customerId !== customerId || inv.status === "void" || inv.status === "draft") continue;
    total += invoiceTotal(data, inv.id);
  }
  for (const rec of data.receipts ?? []) {
    if (rec.customerId !== customerId || rec.status === "void" || rec.kind !== "cash-sale") continue;
    total += rec.amount;
  }
  return total;
}

/** Lifetime vendor activity: non-void bills plus direct checks and direct vendor expenses. */
export function vendorTotalSpend(data: FinanceData, vendorId: string): number {
  let total = 0;
  for (const bill of data.bills ?? []) {
    if (bill.vendorId !== vendorId || bill.status === "void") continue;
    total += bill.amount;
  }
  for (const chk of data.checks ?? []) {
    if (chk.vendorId !== vendorId || chk.status === "voided" || chk.status === "bounced") continue;
    total += chk.amount;
  }
  for (const journal of data.journals ?? []) {
    if (journal.sourceType !== "expense" || journal.vendorId !== vendorId) continue;
    total += journal.lines.reduce((sum, l) => sum + l.debit, 0);
  }
  return total;
}

export function filterCustomerHistory(rows: PartyTxn[], filter: CustomerTxnFilter): PartyTxn[] {
  if (filter === "all") return rows;
  if (filter === "invoice") return rows.filter((r) => r.openKind === "invoice");
  if (filter === "cash-sale") return rows.filter((r) => r.receiptKind === "cash-sale");
  return rows.filter((r) => r.openKind === "receipt" && r.receiptKind !== "cash-sale");
}

export function filterVendorHistory(rows: PartyTxn[], filter: VendorTxnFilter): PartyTxn[] {
  if (filter === "all") return rows;
  if (filter === "bill") return rows.filter((r) => r.openKind === "bill");
  if (filter === "expense") return rows.filter((r) => r.openKind === "journal");
  return rows.filter((r) => r.openKind === "check");
}

export function partyHistoryRows(txns: PartyTxn[]): Array<Record<string, string | number>> {
  return txns.map((row) => ({
    Date: row.date,
    Type: row.type,
    Number: row.number,
    Memo: row.memo,
    Amount: row.amount / 100,
    Open: row.open / 100,
    Balance: row.balance / 100,
    Status: titleCase(row.invoiceStatus ?? row.billStatus ?? row.checkStatus ?? row.receiptStatus ?? ""),
  }));
}
