import { formatDate, formatMoney } from "@/lib/finance/format";
import { invoiceSubtotal, invoiceTax, taxFieldVisible } from "@/lib/finance/ledger";
import type { Customer, Invoice, Settings } from "@/lib/finance/types";

function contactLine(address?: string, phone?: string, email?: string) {
  const addr = (address ?? "").replace(/\s*\n+\s*/g, " · ").trim();
  return [addr || null, phone || null, email || null].filter(Boolean).join(" · ");
}

export function InvoiceDocument({
  invoice,
  customer,
  settings,
}: {
  invoice: Invoice;
  customer: Customer;
  settings: Settings;
}) {
  const sub = invoiceSubtotal(invoice.lines);
  const showTax = taxFieldVisible(settings.taxEnabled, invoice.taxRate);
  const tax = invoiceTax(sub, invoice.taxRate, showTax);
  const total = sub + tax;
  const isVoid = invoice.status === "void";
  const seenPayIds = new Set<string>();
  const seenJrnIds = new Set<string>();
  let paid = 0;
  if (!isVoid) {
    for (const p of invoice.payments) {
      if (p.id && seenPayIds.has(p.id)) continue;
      if (p.journalId && seenJrnIds.has(p.journalId)) continue;
      if (p.id) seenPayIds.add(p.id);
      if (p.journalId) seenJrnIds.add(p.journalId);
      paid += p.amount;
    }
  }
  const balanceDue = isVoid || invoice.status === "draft" ? 0 : Math.max(0, total - paid);
  const meta = contactLine(settings.companyAddress, settings.companyPhone, settings.companyEmail);
  const taxId = (settings.companyTaxId ?? "").trim();
  const paymentInstructions = (settings.paymentInstructions ?? "").trim();
  const status = invoice.status === "sent" ? "Open" : invoice.status;

  return (
    <article className="invoice-doc mx-auto w-full max-w-3xl bg-card px-6 py-5 text-card-foreground md:px-8 md:py-6">
      <header className="invoice-doc-head">
        <div className="invoice-doc-who">
          <p className="invoice-doc-company">{settings.companyName}</p>
          {meta ? <p className="invoice-doc-meta">{meta}</p> : null}
          {taxId ? <p className="invoice-doc-meta">Tax ID / TIN: {taxId}</p> : null}
        </div>
        <div className="invoice-doc-what">
          <p className="invoice-doc-kicker">Invoice</p>
          <div className="flex items-center justify-end gap-2">
            <h1>{invoice.number}</h1>
            {isVoid ? (
              <span className="rounded-md border border-destructive/60 bg-destructive/10 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-destructive">
                VOID
              </span>
            ) : null}
          </div>
          <p>
            {formatDate(invoice.date)} · Due {formatDate(invoice.dueDate)} ·{" "}
            <span className="capitalize">{status}</span>
          </p>
        </div>
      </header>

      <section className="invoice-doc-billto">
        <p className="invoice-doc-kicker">Bill to</p>
        <p className="font-medium">{customer.name}</p>
        {customer.contact ? (
          <p className="text-sm text-muted-foreground">{customer.contact}</p>
        ) : null}
        {customer.address ? (
          <p className="text-sm text-muted-foreground">{customer.address}</p>
        ) : null}
        {customer.email ? <p className="text-sm text-muted-foreground">{customer.email}</p> : null}
      </section>

      <table className="invoice-doc-table">
        <thead>
          <tr>
            <th>Description</th>
            <th className="num">Qty</th>
            <th className="num">Unit</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line) => (
            <tr key={line.id}>
              <td>{line.description}</td>
              <td className="num">{line.quantity}</td>
              <td className="num">{formatMoney(line.unitPrice, settings.currency)}</td>
              <td className="num">
                {formatMoney(Math.round(line.quantity * line.unitPrice), settings.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="invoice-doc-totals">
        <div>
          <span className="text-muted-foreground">Subtotal</span>
          <span className="tabular-nums">{formatMoney(sub, settings.currency)}</span>
        </div>
        {showTax ? (
          <div>
            <span className="text-muted-foreground">Tax {invoice.taxRate}%</span>
            <span className="tabular-nums">{formatMoney(tax, settings.currency)}</span>
          </div>
        ) : null}
        <div className="invoice-doc-total">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(total, settings.currency)}</span>
        </div>
        {paid > 0 ? (
          <div className="text-credit">
            <span>Paid</span>
            <span className="tabular-nums">{formatMoney(paid, settings.currency)}</span>
          </div>
        ) : null}
        <div className="invoice-doc-total">
          <span>{isVoid ? "Balance due (Void)" : "Balance due"}</span>
          <span className="tabular-nums">{formatMoney(balanceDue, settings.currency)}</span>
        </div>
      </div>

      {invoice.notes ? (
        <p className="invoice-doc-notes">
          <span className="font-medium text-foreground">Notes. </span>
          {invoice.notes}
        </p>
      ) : null}

      {customer.terms ? <p className="invoice-doc-notes">Terms: {customer.terms}</p> : null}

      {paymentInstructions ? (
        <div className="invoice-doc-notes mt-3 border-t border-border/70 pt-3">
          <p className="font-medium text-foreground">Payment instructions</p>
          <p className="mt-1 whitespace-pre-line text-muted-foreground">{paymentInstructions}</p>
        </div>
      ) : null}
    </article>
  );
}
