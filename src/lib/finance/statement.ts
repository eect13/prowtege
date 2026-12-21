import { invoiceBalance, invoiceTotal } from "./ledger";
import { ageBucket, type AgeBucket } from "./aging";
import type { FinanceData } from "./types";

export interface StatementLine {
  id: string;
  date: string;
  dueDate: string;
  number: string;
  memo: string;
  amount: number;
  open: number;
  bucket: AgeBucket;
}

export interface CustomerStatement {
  customerId: string;
  name: string;
  address: string;
  email: string;
  phone: string;
  asOf: string;
  lines: StatementLine[];
  total: number;
  lastPayment: { date: string; amount: number; number: string } | null;
  notes: string;
}

export function customerStatement(
  data: FinanceData,
  customerId: string,
  asOf: string,
): CustomerStatement | null {
  const customer = data.customers.find((c) => c.id === customerId);
  if (!customer) return null;
  const lines: StatementLine[] = [];
  for (const inv of data.invoices) {
    if (inv.customerId !== customerId) continue;
    if (inv.status === "draft") continue;
    if (inv.date > asOf) continue;
    const open = invoiceBalance(data, inv.id, asOf);
    if (open <= 0) continue;
    lines.push({
      id: inv.id,
      date: inv.date,
      dueDate: inv.dueDate,
      number: inv.number,
      memo: inv.notes,
      amount: invoiceTotal(data, inv.id),
      open,
      bucket: ageBucket(inv.dueDate, asOf),
    });
  }
  lines.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number));
  let last: (typeof data.receipts)[number] | null = null;
  for (const r of data.receipts) {
    if (
      r.customerId !== customerId ||
      r.status !== "posted" ||
      r.kind !== "payment" ||
      r.date > asOf
    )
      continue;
    if (
      !last ||
      r.date > last.date ||
      (r.date === last.date && (r.createdAt ?? 0) > (last.createdAt ?? 0))
    ) {
      last = r;
    }
  }
  return {
    customerId,
    name: customer.name,
    address: customer.address,
    email: customer.email,
    phone: customer.phone,
    asOf,
    lines,
    total: lines.reduce((s, l) => s + l.open, 0),
    lastPayment: last ? { date: last.date, amount: last.amount, number: last.number } : null,
    notes: customer.notes,
  };
}
