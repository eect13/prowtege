import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DateInput } from "@/components/date-input";
import { Link, useRouterState } from "@tanstack/react-router";
import { toast } from "sonner";
import { ConfirmDelete } from "@/components/confirm-delete";
import { CustomerPayment } from "@/components/customer-payment";
import { EntryLines, type DraftLine } from "@/components/entry-lines";
import { Field } from "@/components/field";
import { BankCombo } from "@/components/bank-combo";
import { AccountCombo } from "@/components/account-combo";
import { PartyCombo } from "@/components/party-combo";
import { Money } from "@/components/money";
import { PartyFields } from "@/components/party-form";
import { PartyTxnTable } from "@/components/party-center";
import { SortHeader } from "@/components/sort-header";
import { computeTaxSplitCents, TaxControl, type TaxMode } from "@/components/tax-control";
import { useColWidths } from "@/components/use-col-widths";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ListViewMenu } from "@/components/list-view-menu";
import { checkStatusMenuItems } from "@/components/check-status-menu";
import { BillBadge, CheckBadge, InvoiceBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { ShopTick } from "@/components/shop-tick";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import {
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
  formatDate,
} from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { useEntrySort } from "@/lib/finance/sort";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  billBalance,
  bankBookBalance,
  customerOpenBalance,
  invoiceBalance,
  invoiceSubtotal,
  invoiceTax,
  invoiceTotal,
  taxFieldVisible,
  vendorOpenBalance,
} from "@/lib/finance/ledger";
import type { OpenKind } from "@/lib/finance/open-record";
import { customerHistory, vendorHistory } from "@/lib/finance/party-history";
import { detectPreSaveDuplicate, type DuplicateMatch } from "@/lib/finance/register";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { cn } from "@/lib/utils";
import { useNarrowUi } from "@/lib/phone-layout";
import { EMPTY_CUSTOMER, EMPTY_VENDOR, isEmployeeShadowVendor } from "@/lib/finance/types";

export function RecordSheet() {
  const target = useFinanceStore((s) => s.openRecord);
  const closeTxn = useFinanceStore((s) => s.closeTxn);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const open = Boolean(target);

  useEffect(() => {
    closeTxn();
  }, [pathname, closeTxn]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeTxn()}>
      <DialogContent
        className={cn(
          "max-w-2xl",
          (target?.kind === "receipt" || target?.kind === "invoice") && "max-w-3xl",
          (target?.kind === "customer" || target?.kind === "vendor") && "max-w-4xl",
        )}
      >
        {target ? <RecordBody kind={target.kind} id={target.id} onClose={closeTxn} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RecordBody({ kind, id, onClose }: { kind: OpenKind; id: string; onClose: () => void }) {
  if (kind === "invoice") return <InvoiceBody id={id} onClose={onClose} />;
  if (kind === "bill") return <BillBody id={id} onClose={onClose} />;
  if (kind === "receipt") return <ReceiptBody id={id} onClose={onClose} />;
  if (kind === "check") return <CheckBody id={id} onClose={onClose} />;
  if (kind === "customer") return <CustomerBody id={id} onClose={onClose} />;
  if (kind === "vendor") return <VendorBody id={id} onClose={onClose} />;
  if (kind === "bank") return <BankBody id={id} onClose={onClose} />;
  return <JournalBody id={id} onClose={onClose} />;
}

function InvoiceBody({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useFinanceData();
  const invoice = data.invoices.find((i) => i.id === id);
  const updateInvoiceRecord = useFinanceStore((s) => s.updateInvoiceRecord);
  const applyInvoiceCredit = useFinanceStore((s) => s.applyInvoiceCredit);
  const voidInvoice = useFinanceStore((s) => s.voidInvoice);
  const removeInvoice = useFinanceStore((s) => s.removeInvoice);
  const [paying, setPaying] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const [creditForm, setCreditForm] = useState<{
    amount: string;
    date: string;
    reason: "credit-note" | "write-off";
    memo: string;
  }>({ amount: "", date: todayIso(), reason: "credit-note", memo: "" });
  const [deleting, setDeleting] = useState(false);
  const [edit, setEdit] = useState({
    date: "",
    dueDate: "",
    notes: "",
    taxRate: "",
    lines: [] as DraftLine[],
  });

  useEffect(() => {
    if (!invoice) {
      onClose();
      return;
    }
    setEdit({
      date: invoice.date,
      dueDate: invoice.dueDate,
      notes: invoice.notes,
      taxRate: String(invoice.taxRate),
      lines: invoice.lines.map((line) => ({
        description: line.description,
        quantity: String(line.quantity),
        unitPrice: String(line.unitPrice / 100),
      })),
    });
  }, [invoice, onClose]);
  if (!invoice) return null;

  const customer = data.customers.find((c) => c.id === invoice.customerId);
  const due = invoiceBalance(data, invoice.id);
  const overdue =
    due > 0 &&
    invoice.dueDate < todayIso() &&
    invoice.status !== "void" &&
    invoice.status !== "paid";
  const showTax = taxFieldVisible(data.settings.taxEnabled, invoice.taxRate);
  const draftTaxRate = showTax ? Math.max(0, Number(edit.taxRate) || 0) : invoice.taxRate;
  const draftLines = edit.lines.map((line) => ({
    description: line.description,
    quantity: Number(line.quantity) || 0,
    unitPrice: Math.max(0, parseAmountToCents(line.unitPrice)),
  }));
  const draftSub = invoiceSubtotal(draftLines);
  const draftTax = invoiceTax(
    draftSub,
    draftTaxRate,
    data.settings.taxEnabled || invoice.taxRate > 0,
  );
  const liveTotal = draftLines.length > 0 ? draftSub + draftTax : invoiceTotal(data, invoice.id);
  const paidTotal = invoice.payments.reduce((s, p) => s + p.amount, 0);
  const liveDue = Math.max(0, liveTotal - paidTotal);

  function buildLines() {
    return edit.lines.map((line) => {
      const unitPrice = parseAmountToCents(line.unitPrice);
      if (unitPrice < 0) throw new Error("Line price cannot be negative.");
      return {
        description: line.description,
        quantity: Number(line.quantity) || 0,
        unitPrice,
      };
    });
  }

  if (paying) {
    return <CustomerPayment invoiceId={id} onClose={onClose} onBack={() => setPaying(false)} />;
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{invoice.number}</DialogTitle>
        <DialogDescription>
          {customer?.name ?? "Customer"} · {formatDate(invoice.date)}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-2">
        <InvoiceBadge status={invoice.status} overdue={overdue} />
        <span className="text-sm text-muted-foreground">Due {formatDate(invoice.dueDate)}</span>
      </div>
      {invoice.status === "void" ? (
        <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          This invoice is voided. Save keeps its reversal balanced, or click Restore &amp; Save to
          make it active again.
        </div>
      ) : invoice.status === "paid" || invoice.status === "partial" ? (
        <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          CPA check: this invoice already has collected payments (
          {formatMoney(paidTotal, data.settings.currency)}). Editing lines or deleting will change
          AR balance and Audit history.
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Invoice date">
          <DateInput value={edit.date} onChange={(date) => setEdit({ ...edit, date })} />
        </Field>
        <Field label="Due date">
          <DateInput value={edit.dueDate} onChange={(dueDate) => setEdit({ ...edit, dueDate })} />
        </Field>
        <Field label="Notes">
          <Input value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
        </Field>
        {taxFieldVisible(data.settings.taxEnabled, invoice.taxRate) ? (
          <Field label="Tax %">
            <Input
              value={edit.taxRate}
              inputMode="decimal"
              onChange={(e) => setEdit({ ...edit, taxRate: e.target.value })}
            />
          </Field>
        ) : null}
      </div>
      <EntryLines
        lines={edit.lines}
        onChange={(lines) => setEdit({ ...edit, lines })}
        dragEnabled={data.settings.dragDropEnabled}
      />
      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Meta
          label="Subtotal"
          value={<Money amount={draftSub} currency={data.settings.currency} />}
        />
        {showTax || draftTax > 0 ? (
          <Meta
            label={`Tax (${draftTaxRate}%)`}
            value={<Money amount={draftTax} currency={data.settings.currency} />}
          />
        ) : null}
        <Meta
          label="Total"
          value={<Money amount={liveTotal} currency={data.settings.currency} />}
        />
        <Meta
          label="Balance"
          value={<Money amount={liveDue} currency={data.settings.currency} />}
        />
        <Meta label="Payments" value={String(invoice.payments.length)} />
      </div>
      <DialogFooter className="flex-wrap gap-2">
        {invoice.status === "void" ? (
          <Button
            variant="outline"
            onClick={() => {
              try {
                updateInvoiceRecord(invoice.id, {
                  date: edit.date,
                  dueDate: edit.dueDate,
                  notes: edit.notes,
                  taxRate: taxFieldVisible(data.settings.taxEnabled, invoice.taxRate)
                    ? Number(edit.taxRate) || 0
                    : invoice.taxRate,
                  lines: buildLines(),
                  restore: true,
                });
                toast.success("Invoice restored and saved.");
                onClose();
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not save.");
              }
            }}
          >
            Restore &amp; Save
          </Button>
        ) : null}
        <Button
          onClick={() => {
            try {
              updateInvoiceRecord(invoice.id, {
                date: edit.date,
                dueDate: edit.dueDate,
                notes: edit.notes,
                taxRate: taxFieldVisible(data.settings.taxEnabled, invoice.taxRate)
                  ? Number(edit.taxRate) || 0
                  : invoice.taxRate,
                lines: buildLines(),
              });
              toast.success("Invoice updated.");
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save.");
            }
          }}
        >
          {invoice.status === "void" ? "Save (keep void)" : "Save"}
        </Button>
        <Button variant="outline" asChild>
          <Link to="/print/$invoiceId" params={{ invoiceId: invoice.id }} onClick={onClose}>
            Print
          </Link>
        </Button>
        {due > 0 && invoice.status !== "void" && invoice.status !== "draft" ? (
          <>
            <Button
              variant="outline"
              onClick={() => {
                setCrediting(false);
                setPaying((v) => !v);
              }}
            >
              Collect
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setPaying(false);
                setCreditForm({
                  amount: (due / 100).toFixed(2),
                  date: todayIso() < invoice.date ? invoice.date : todayIso(),
                  reason: "credit-note",
                  memo: "",
                });
                setCrediting((v) => !v);
              }}
            >
              Credit / Write-off
            </Button>
          </>
        ) : null}
        {invoice.status !== "void" ? (
          <Button
            variant="ghost"
            onClick={() => {
              try {
                voidInvoice(invoice.id);
                toast.success("Invoice voided.");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not void invoice.");
              }
            }}
          >
            Void
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </DialogFooter>
      {crediting && due > 0 && invoice.status !== "void" && invoice.status !== "draft" ? (
        <div className="mt-3 grid gap-3 rounded-xl border border-border/70 bg-muted/25 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">
              Apply {creditForm.reason === "write-off" ? "bad-debt write-off" : "credit note"}
            </p>
            <div className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant={creditForm.reason === "credit-note" ? "default" : "outline"}
                onClick={() => setCreditForm((f) => ({ ...f, reason: "credit-note" }))}
              >
                Credit note
              </Button>
              <Button
                type="button"
                size="sm"
                variant={creditForm.reason === "write-off" ? "default" : "outline"}
                onClick={() => setCreditForm((f) => ({ ...f, reason: "write-off" }))}
              >
                Bad-debt write-off
              </Button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date">
              <DateInput
                value={creditForm.date}
                onChange={(date) => setCreditForm((f) => ({ ...f, date }))}
              />
            </Field>
            <Field label="Amount">
              <Input
                inputMode="decimal"
                value={creditForm.amount}
                onChange={(e) => setCreditForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Reason / memo">
            <Input
              placeholder={
                creditForm.reason === "write-off"
                  ? "e.g. Uncollectible balance"
                  : "e.g. Damaged goods return / allowance"
              }
              value={creditForm.memo}
              onChange={(e) => setCreditForm((f) => ({ ...f, memo: e.target.value }))}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCrediting(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                const parsed = parseStrictAmountCents(creditForm.amount);
                if (!parsed.ok) {
                  toast.error(parsed.error);
                  return;
                }
                try {
                  applyInvoiceCredit({
                    invoiceId: invoice.id,
                    date: creditForm.date,
                    amount: parsed.cents,
                    reason: creditForm.reason,
                    memo: creditForm.memo,
                  });
                  setCrediting(false);
                  toast.success(
                    creditForm.reason === "write-off"
                      ? `Bad-debt write-off posted on ${invoice.number}.`
                      : `Credit note posted on ${invoice.number}.`,
                  );
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not apply credit.");
                }
              }}
            >
              Post {creditForm.reason === "write-off" ? "write-off" : "credit note"}
            </Button>
          </div>
        </div>
      ) : null}
      <ConfirmDelete
        open={deleting}
        title="Delete invoice?"
        body="Removes this invoice and its ledger lines so you can enter it again."
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            removeInvoice(invoice.id);
            toast.success("Invoice deleted.");
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function BillBody({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useFinanceData();
  const bill = data.bills.find((b) => b.id === id);
  const payBill = useFinanceStore((s) => s.payBill);
  const applyBillCredit = useFinanceStore((s) => s.applyBillCredit);
  const updateBillRecord = useFinanceStore((s) => s.updateBillRecord);
  const voidBill = useFinanceStore((s) => s.voidBill);
  const removeBill = useFinanceStore((s) => s.removeBill);
  const [billCrediting, setBillCrediting] = useState(false);
  const [billCreditForm, setBillCreditForm] = useState({
    amount: "",
    date: todayIso(),
    memo: "",
  });
  const [paying, setPaying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [edit, setEdit] = useState({
    date: "",
    dueDate: "",
    amount: "",
    memo: "",
    reference: "",
    accountId: "",
    taxRate: "",
    taxMode: "inclusive" as TaxMode,
  });
  const [payForm, setPayForm] = useState({
    amount: "",
    date: todayIso(),
    bankId:
      data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
      data.banks.find((b) => !b.archived)?.id ??
      "",
  });

  useEffect(() => {
    if (!bill) {
      onClose();
      return;
    }
    setEdit({
      date: bill.date,
      dueDate: bill.dueDate,
      amount: String(bill.amount / 100),
      memo: bill.memo,
      reference: bill.reference ?? "",
      accountId: bill.accountId,
      taxRate: String(bill.taxRate ?? 0),
      taxMode: "inclusive",
    });
  }, [bill, onClose]);
  if (!bill) return null;

  const vendor = data.vendors.find((v) => v.id === bill.vendorId);
  const due = billBalance(bill);
  const overdue =
    due > 0 && bill.dueDate < todayIso() && bill.status !== "void" && bill.status !== "paid";

  return (
    <>
      <DialogHeader>
        <DialogTitle>{bill.number}</DialogTitle>
        <DialogDescription>
          {vendor?.name ?? "Vendor"} · {formatDate(bill.date)}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-2">
        <BillBadge status={bill.status} overdue={overdue} />
        <span className="text-sm text-muted-foreground">Due {formatDate(bill.dueDate)}</span>
      </div>
      {bill.status === "void" ? (
        <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          This bill is voided. Save keeps its reversal balanced, or click Restore &amp; Save to
          re-activate it.
        </div>
      ) : bill.status === "paid" || bill.status === "partial" ? (
        <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          CPA check: this bill already has recorded payments. Editing amount or deleting will affect
          Accounts Payable and Audit history.
        </div>
      ) : null}
      {bill.memo ? <p className="text-sm text-muted-foreground">{bill.memo}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Bill date">
          <DateInput value={edit.date} onChange={(date) => setEdit({ ...edit, date })} />
        </Field>
        <Field label="Due date">
          <DateInput value={edit.dueDate} onChange={(dueDate) => setEdit({ ...edit, dueDate })} />
        </Field>
        <Field
          label={
            edit.taxMode === "exclusive" && (Number(edit.taxRate) || 0) > 0
              ? "Subtotal (net)"
              : "Amount (total AP)"
          }
        >
          <Input
            value={edit.amount}
            inputMode="decimal"
            onChange={(e) => setEdit({ ...edit, amount: e.target.value })}
          />
        </Field>
        {data.settings.taxEnabled || (bill.taxRate ?? 0) > 0 ? (
          <div className="grid grid-cols-[1fr_5.5rem] gap-2">
            <Field label="Tax mode">
              <Select
                value={edit.taxMode}
                onValueChange={(v) => setEdit({ ...edit, taxMode: v as TaxMode })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="inclusive">Tax-inclusive</SelectItem>
                  <SelectItem value="exclusive">Tax-exclusive</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Tax %">
              <Input
                value={edit.taxRate}
                inputMode="decimal"
                onChange={(e) => setEdit({ ...edit, taxRate: e.target.value })}
              />
            </Field>
          </div>
        ) : null}
        <Field label="Charge to">
          <AccountCombo
            valueId={edit.accountId}
            onChoose={(accountId) => setEdit({ ...edit, accountId })}
            type={["expense", "asset", "liability", "equity"]}
            label="Charge to"
          />
        </Field>
        <Field label="Reference">
          <Input
            value={edit.reference}
            onChange={(e) => setEdit({ ...edit, reference: e.target.value })}
          />
        </Field>
        <Field label="Memo">
          <Input value={edit.memo} onChange={(e) => setEdit({ ...edit, memo: e.target.value })} />
        </Field>
      </div>
      {(() => {
        const draftAmt = parseAmountToCents(edit.amount) || 0;
        const taxPct = Math.max(0, Number(edit.taxRate) || 0);
        if (draftAmt <= 0 || taxPct <= 0) return null;
        const { netCents, taxCents, totalCents } = computeTaxSplitCents(
          draftAmt,
          taxPct,
          edit.taxMode,
        );
        return (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
            <span>
              Subtotal{" "}
              <Money
                amount={netCents}
                currency={data.settings.currency}
                className="font-medium text-foreground"
              />
            </span>
            <span>
              Input VAT ({taxPct}%){" "}
              <Money
                amount={taxCents}
                currency={data.settings.currency}
                className="font-medium text-foreground"
              />
            </span>
            <span>
              Total AP{" "}
              <Money
                amount={totalCents}
                currency={data.settings.currency}
                className="font-semibold text-foreground"
              />
            </span>
          </div>
        );
      })()}
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Meta
          label="Amount"
          value={<Money amount={bill.amount} currency={data.settings.currency} />}
        />
        <Meta label="Balance" value={<Money amount={due} currency={data.settings.currency} />} />
      </div>
      {paying ? (
        <div className="grid gap-3 rounded-xl bg-muted/70 p-4 sm:grid-cols-3">
          <Field label="Payment date">
            <DateInput value={payForm.date} onChange={(date) => setPayForm({ ...payForm, date })} />
          </Field>
          <Field label="Bank">
            <BankCombo
              valueId={payForm.bankId}
              onChoose={(id) => setPayForm({ ...payForm, bankId: id })}
              placeholder="Type a bank"
            />
          </Field>
          <Field label="Amount">
            <Input
              value={payForm.amount}
              onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
              inputMode="decimal"
              placeholder={String(due / 100)}
            />
          </Field>
          <Button
            className="sm:col-span-3"
            onClick={() => {
              const rawPay = payForm.amount.trim();
              const parsed = rawPay
                ? parseStrictAmountCents(rawPay)
                : { ok: true as const, cents: due };
              if (!parsed.ok) {
                toast.error(parsed.error);
                return;
              }
              if (parsed.cents > due) {
                toast.error(
                  `Payment exceeds remaining bill balance of ${formatMoney(due, data.settings.currency)}.`,
                );
                return;
              }
              try {
                const bankName =
                  data.banks.find((b) => b.id === payForm.bankId)?.nickname ?? "bank";
                payBill({
                  billId: bill.id,
                  date: payForm.date,
                  amount: parsed.cents,
                  bankId: payForm.bankId,
                });
                const remaining = Math.max(0, due - parsed.cents);
                const money = formatMoney(parsed.cents, data.settings.currency);
                const remMoney = formatMoney(remaining, data.settings.currency);
                setPaying(false);
                toast.success(
                  remaining === 0
                    ? `Bill ${bill.number} paid in full — ${money} from ${bankName}.`
                    : `Partial payment on ${bill.number} — ${money} from ${bankName} (${remMoney} remaining).`,
                );
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not pay bill.");
              }
            }}
          >
            Record payment
          </Button>
        </div>
      ) : null}
      <DialogFooter className="flex-wrap gap-2">
        {bill.status === "void" ? (
          <Button
            variant="outline"
            onClick={() => {
              const parsedAmt = parseStrictAmountCents(edit.amount);
              if (!parsedAmt.ok) {
                toast.error(parsedAmt.error);
                return;
              }
              const taxPct = Math.max(0, Number(edit.taxRate) || 0);
              const totalAp = computeTaxSplitCents(
                parsedAmt.cents,
                taxPct,
                edit.taxMode,
              ).totalCents;
              try {
                updateBillRecord(bill.id, {
                  date: edit.date,
                  dueDate: edit.dueDate,
                  amount: totalAp,
                  accountId: edit.accountId,
                  reference: edit.reference,
                  memo: edit.memo,
                  taxRate: taxPct,
                  restore: true,
                });
                toast.success("Bill restored and saved.");
                onClose();
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not save.");
              }
            }}
          >
            Restore &amp; Save
          </Button>
        ) : null}
        <Button
          onClick={() => {
            const parsedAmt = parseStrictAmountCents(edit.amount);
            if (!parsedAmt.ok) {
              toast.error(parsedAmt.error);
              return;
            }
            const taxPct = Math.max(0, Number(edit.taxRate) || 0);
            const totalAp = computeTaxSplitCents(parsedAmt.cents, taxPct, edit.taxMode).totalCents;
            try {
              updateBillRecord(bill.id, {
                date: edit.date,
                dueDate: edit.dueDate,
                amount: totalAp,
                accountId: edit.accountId,
                reference: edit.reference,
                memo: edit.memo,
                taxRate: taxPct,
              });
              toast.success("Bill updated.");
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save.");
            }
          }}
        >
          {bill.status === "void" ? "Save (keep void)" : "Save"}
        </Button>
        {due > 0 && bill.status !== "void" ? (
          <>
            <Button
              variant="outline"
              onClick={() => {
                setBillCrediting(false);
                setPaying((v) => !v);
              }}
            >
              Pay
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setPaying(false);
                setBillCreditForm({
                  amount: (due / 100).toFixed(2),
                  date: todayIso() < bill.date ? bill.date : todayIso(),
                  memo: "",
                });
                setBillCrediting((v) => !v);
              }}
            >
              Vendor credit
            </Button>
          </>
        ) : null}
        {bill.status !== "void" ? (
          <Button
            variant="ghost"
            onClick={() => {
              try {
                voidBill(bill.id);
                toast.success("Bill voided.");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not void bill.");
              }
            }}
          >
            Void
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </DialogFooter>
      {billCrediting && due > 0 && bill.status !== "void" ? (
        <div className="mt-3 grid gap-3 rounded-xl border border-border/70 bg-muted/25 p-3">
          <p className="text-sm font-medium">Apply vendor credit / allowance</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date">
              <DateInput
                value={billCreditForm.date}
                onChange={(date) => setBillCreditForm((f) => ({ ...f, date }))}
              />
            </Field>
            <Field label="Amount">
              <Input
                inputMode="decimal"
                value={billCreditForm.amount}
                onChange={(e) => setBillCreditForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Reason / memo">
            <Input
              placeholder="e.g. Returned defective stock / vendor rebate"
              value={billCreditForm.memo}
              onChange={(e) => setBillCreditForm((f) => ({ ...f, memo: e.target.value }))}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setBillCrediting(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                const parsed = parseStrictAmountCents(billCreditForm.amount);
                if (!parsed.ok) {
                  toast.error(parsed.error);
                  return;
                }
                try {
                  applyBillCredit({
                    billId: bill.id,
                    date: billCreditForm.date,
                    amount: parsed.cents,
                    memo: billCreditForm.memo,
                  });
                  setBillCrediting(false);
                  toast.success(`Vendor credit posted on ${bill.number}.`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not apply credit.");
                }
              }}
            >
              Post vendor credit
            </Button>
          </div>
        </div>
      ) : null}
      <ConfirmDelete
        open={deleting}
        title="Delete bill?"
        body="Removes this bill and its ledger lines so you can enter it again."
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            removeBill(bill.id);
            toast.success("Bill deleted.");
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function ReceiptBody({ id, onClose }: { id: string; onClose: () => void }) {
  return <CustomerPayment receiptId={id} onClose={onClose} />;
}

function CheckBody({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useFinanceData();
  const check = data.checks.find((c) => c.id === id);
  const updateCheck = useFinanceStore((s) => s.updateCheck);
  const setCheckStatus = useFinanceStore((s) => s.setCheckStatus);
  const removeCheck = useFinanceStore((s) => s.removeCheck);
  const addVendor = useFinanceStore((s) => s.addVendor);
  const [deleting, setDeleting] = useState(false);
  const [pendingDup, setPendingDup] = useState<{ match: DuplicateMatch; restore: boolean } | null>(
    null,
  );
  const [form, setForm] = useState({
    payee: "",
    vendorId: "",
    amount: "",
    issueDate: "",
    postDate: "",
    memo: "",
    checkNumber: "",
    accountId: "",
    bankId: "",
    taxOn: false,
    taxMode: "inclusive" as TaxMode,
    taxRate: String(data.settings.defaultTaxRate),
  });

  useEffect(() => {
    if (!check) {
      onClose();
      return;
    }
    const chkRate = check.taxRate ?? 0;
    setForm({
      payee: check.payee,
      vendorId: check.vendorId ?? "",
      amount: String(check.amount / 100),
      issueDate: check.issueDate,
      postDate: check.postDate,
      memo: check.memo,
      checkNumber: check.checkNumber,
      accountId: check.accountId,
      bankId: check.bankId,
      taxOn: chkRate > 0,
      taxMode: "inclusive",
      taxRate: String(chkRate > 0 ? chkRate : data.settings.defaultTaxRate),
    });
  }, [check, onClose, data.settings.defaultTaxRate]);
  if (!check) return null;

  const bank = data.banks.find((b) => b.id === check.bankId);
  const isVoided = check.status === "voided" || check.status === "bounced";
  const isReconciled = check.recon === "reconciled";
  const isPayrollCheck = Boolean(check.employeeId);
  const checkHasLegacyTax = (check.taxRate ?? 0) > 0;
  const nextTaxRate =
    !isPayrollCheck && (data.settings.taxEnabled || checkHasLegacyTax) && form.taxOn
      ? Math.max(0, Number(form.taxRate) || 0)
      : isPayrollCheck
        ? (check.taxRate ?? 0)
        : 0;
  const parsedAmount = parseStrictAmountCents(form.amount);
  const nextAmount = parsedAmount.ok
    ? !isPayrollCheck && nextTaxRate > 0
      ? computeTaxSplitCents(parsedAmount.cents, nextTaxRate, form.taxMode).totalCents
      : parsedAmount.cents
    : -1;
  const nextPostDate = form.postDate || form.issueDate;
  const resolvedPayee =
    (form.vendorId ? data.vendors.find((v) => v.id === form.vendorId)?.name : undefined) ??
    form.payee;
  const isMemoOnly =
    resolvedPayee.trim() === check.payee.trim() &&
    nextAmount === check.amount &&
    form.issueDate === check.issueDate &&
    nextPostDate === check.postDate &&
    form.checkNumber.trim() === check.checkNumber.trim() &&
    form.accountId === check.accountId &&
    form.bankId === check.bankId &&
    nextTaxRate === (check.taxRate ?? 0);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Check #{check.checkNumber}</DialogTitle>
        <DialogDescription>
          {bank?.nickname ?? "Bank"} ·{" "}
          {isReconciled
            ? "Reconciled — only Memo is editable here; undo in Reconcile to unlock all fields."
            : "All fields unlocked."}
        </DialogDescription>
      </DialogHeader>
      <CheckBadge status={check.status} />
      {isReconciled ? (
        <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          Reconciled on a bank statement — financial fields, bank, date, status, and delete are
          locked. Only Memo can be edited without disturbing reconciliation; to change other fields,
          undo this period in Reconcile.
        </div>
      ) : null}
      {isVoided ? (
        <div className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          This check is voided/bounced. Save keeps its reversal balanced, or click Restore &amp;
          Save to mark Pending again.
        </div>
      ) : null}
      <div className="txn-context grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
        <Field label="Date">
          <DateInput
            disabled={isReconciled}
            value={form.issueDate}
            onChange={(issueDate) =>
              setForm({
                ...form,
                issueDate,
                postDate: form.postDate === form.issueDate ? issueDate : form.postDate,
              })
            }
          />
        </Field>
        <Field label="Post date">
          <DateInput
            disabled={isReconciled}
            value={form.postDate}
            onChange={(postDate) => setForm({ ...form, postDate })}
          />
        </Field>
      </div>
      <div className="grid gap-3">
        <Field label="Bank">
          <BankCombo
            disabled={isReconciled}
            valueId={form.bankId}
            onChoose={(id) => setForm({ ...form, bankId: id })}
            placeholder="Type a bank"
          />
        </Field>
        <Field label="Payee (vendor or one-time payee)">
          <PartyCombo
            disabled={isReconciled}
            items={data.vendors.filter((v) => !isEmployeeShadowVendor(v))}
            valueId={form.vendorId}
            valueName={
              form.vendorId
                ? (data.vendors.find((v) => v.id === form.vendorId)?.name ?? form.payee)
                : form.payee
            }
            label="Payee"
            placeholder="Type any payee or pick a vendor"
            onChoose={(vendorId, payee) => setForm({ ...form, vendorId, payee })}
            onName={(payee) => setForm({ ...form, payee, vendorId: "" })}
            onCreate={(name) => {
              const nid = newId();
              addVendor({ ...EMPTY_VENDOR, id: nid, name });
              return { id: nid, name };
            }}
          />
        </Field>
        <Field label="Amount">
          <Input
            disabled={isReconciled}
            value={form.amount}
            inputMode="decimal"
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
          />
        </Field>
        <Field label="Memo">
          <Input value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} />
        </Field>
        {!isPayrollCheck ? (
          <TaxControl
            enabled={Boolean(data.settings.taxEnabled) || (check.taxRate ?? 0) > 0}
            checked={form.taxOn}
            onCheckedChange={(taxOn) => setForm({ ...form, taxOn })}
            taxRate={Number(form.taxRate) || 0}
            onTaxRateChange={(r) => setForm({ ...form, taxRate: String(r) })}
            defaultRate={data.settings.defaultTaxRate}
            mode={form.taxMode}
            onModeChange={(taxMode) => setForm({ ...form, taxMode })}
            amountCents={parseAmountToCents(form.amount) || 0}
            currency={data.settings.currency}
            label="Add Input VAT"
            taxLabel="Input VAT"
            disabled={isReconciled}
          />
        ) : null}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
          <Field label="Check number">
            <Input
              disabled={isReconciled}
              value={form.checkNumber}
              inputMode="text"
              autoCapitalize="characters"
              onChange={(e) => setForm({ ...form, checkNumber: e.target.value })}
            />
          </Field>
          <Field label="Account">
            <AccountCombo
              disabled={isReconciled || isPayrollCheck}
              valueId={form.accountId}
              onChoose={(id) => setForm({ ...form, accountId: id })}
              type={["expense", "asset", "liability", "equity"]}
              label="Account"
            />
          </Field>
        </div>
      </div>
      <DialogFooter className="flex-wrap gap-2">
        {(() => {
          function commitCheck(restore: boolean, bypassDuplicate = false) {
            if (!check) return;
            const parsed = parseStrictAmountCents(form.amount);
            if (!parsed.ok) {
              toast.error(parsed.error);
              return;
            }
            const effectiveRate =
              !isPayrollCheck && (data.settings.taxEnabled || checkHasLegacyTax) && form.taxOn
                ? Math.max(0, Number(form.taxRate) || 0)
                : 0;
            const totalCents =
              !isPayrollCheck && effectiveRate > 0
                ? computeTaxSplitCents(parsed.cents, effectiveRate, form.taxMode).totalCents
                : parsed.cents;
            const effectivePayee = resolvedPayee.trim();
            const nextNum = form.checkNumber.trim() || check.checkNumber;
            if (
              !bypassDuplicate &&
              nextNum.toLowerCase() !== check.checkNumber.trim().toLowerCase()
            ) {
              const dup = detectPreSaveDuplicate(data, {
                bankId: form.bankId,
                date: form.issueDate,
                amount: totalCents,
                direction: "out",
                party: effectivePayee,
                kind: "check",
                refKind: "check",
                refNumber: nextNum,
                excludeSourceId: check.id,
              });
              if (dup) {
                setPendingDup({ match: dup, restore });
                return;
              }
            }
            const nextVendorId =
              form.vendorId ||
              (effectivePayee === check.payee.trim() ? (check.vendorId ?? "") : "");
            try {
              updateCheck(check.id, {
                payee: effectivePayee,
                vendorId: nextVendorId,
                amount: totalCents,
                issueDate: form.issueDate,
                postDate: nextPostDate,
                memo: form.memo,
                checkNumber: nextNum,
                accountId: form.accountId,
                bankId: form.bankId,
                ...(!isPayrollCheck ? { taxRate: effectiveRate } : {}),
                allowReconciled: restore ? false : isReconciled && isMemoOnly,
                ...(restore ? { restore: true } : {}),
              });
              toast.success(
                restore
                  ? "Check restored and saved."
                  : isReconciled
                    ? "Memo saved."
                    : `Check #${nextNum} updated.`,
              );
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save.");
            }
          }
          return (
            <>
              {isVoided && !isReconciled ? (
                <Button variant="outline" onClick={() => commitCheck(true, false)}>
                  Restore &amp; Save
                </Button>
              ) : null}
              <Button onClick={() => commitCheck(false, false)}>
                {isVoided ? "Save (keep void)" : "Save"}
              </Button>
              {!isReconciled && (check.status === "pending" || check.status === "cleared") ? (
                <>
                  {checkStatusMenuItems(check.status, (next) => {
                    try {
                      setCheckStatus(check.id, next);
                      if (next === "voided") toast.success("Check voided.");
                      else if (next === "bounced") toast.success("Marked bounced.");
                      else if (next === "cleared") toast.success("Cleared.");
                      else toast.success("Pending.");
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not update status.");
                    }
                  }).map((item) => (
                    <Button
                      key={item.label}
                      variant={
                        item.label === "Cleared" || item.label === "Pending" ? "outline" : "ghost"
                      }
                      className={item.danger ? "text-destructive" : undefined}
                      onClick={item.onSelect}
                    >
                      {item.label === "Cleared"
                        ? "Clear"
                        : item.label === "Pending"
                          ? "Pending"
                          : item.label}
                    </Button>
                  ))}
                </>
              ) : null}
              <Button
                variant="ghost"
                disabled={isReconciled}
                title={isReconciled ? "Undo reconciliation in Reconcile first" : undefined}
                onClick={() => setDeleting(true)}
              >
                Delete
              </Button>
              <DuplicateWarningDialog
                match={pendingDup?.match ?? null}
                currency={data.settings.currency}
                onCancel={() => setPendingDup(null)}
                onUseNextNumber={(nextNum) => {
                  setForm((prev) => ({ ...prev, checkNumber: nextNum }));
                  setPendingDup(null);
                }}
                onConfirm={() => {
                  const next = pendingDup;
                  setPendingDup(null);
                  if (next) commitCheck(next.restore, true);
                }}
              />
            </>
          );
        })()}
      </DialogFooter>
      <ConfirmDelete
        open={deleting}
        title="Delete check?"
        body="Removes this check and takes it off the ledger so you can issue it again."
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            removeCheck(check.id);
            toast.success("Check deleted.");
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function CustomerBody({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useFinanceData();
  const customer = data.customers.find((c) => c.id === id);
  const updateCustomer = useFinanceStore((s) => s.updateCustomer);
  const removeCustomer = useFinanceStore((s) => s.removeCustomer);
  const [form, setForm] = useState(EMPTY_CUSTOMER);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!customer) {
      onClose();
      return;
    }
    const { id: _id, ...rest } = customer;
    setForm(rest);
  }, [customer, onClose]);
  const history = useMemo(
    () => (customer ? customerHistory(data, customer.id) : []),
    [data, customer],
  );
  if (!customer) return null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{customer.name}</DialogTitle>
        <DialogDescription>
          Open balance{" "}
          <Money
            amount={customerOpenBalance(data, customer.id)}
            currency={data.settings.currency}
            className="inline"
          />
          {" · "}
          {history.length} {history.length === 1 ? "transaction" : "transactions"}
        </DialogDescription>
      </DialogHeader>
      <p className="text-xs text-muted-foreground">Tap a line to open and edit it.</p>
      <PartyTxnTable
        rows={history}
        currency={data.settings.currency}
        empty="No invoices, payments, or cash sales yet."
      />
      <PartyFields form={form} setForm={setForm} />
      <DialogFooter className="flex-wrap gap-2">
        <Button
          onClick={() => {
            if (!form.name.trim()) return toast.error("Customer name is required.");
            updateCustomer(customer.id, form);
            toast.success("Customer updated.");
            onClose();
          }}
        >
          Save
        </Button>
        <Button variant="ghost" onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </DialogFooter>
      <ConfirmDelete
        open={deleting}
        title="Delete customer?"
        body={`${customer.name} will be removed. This is blocked if invoices or receipts still point here.`}
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            removeCustomer(customer.id);
            toast.success("Customer deleted.");
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function VendorBody({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useFinanceData();
  const vendor = data.vendors.find((v) => v.id === id);
  const updateVendor = useFinanceStore((s) => s.updateVendor);
  const removeVendor = useFinanceStore((s) => s.removeVendor);
  const [form, setForm] = useState(EMPTY_VENDOR);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!vendor) {
      onClose();
      return;
    }
    const { id: _id, ...rest } = vendor;
    setForm(rest);
  }, [vendor, onClose]);
  const history = useMemo(() => (vendor ? vendorHistory(data, vendor.id) : []), [data, vendor]);
  if (!vendor) return null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{vendor.name}</DialogTitle>
        <DialogDescription>
          Open balance{" "}
          <Money
            amount={vendorOpenBalance(data, vendor.id)}
            currency={data.settings.currency}
            className="inline"
          />
          {" · "}
          {history.length} {history.length === 1 ? "transaction" : "transactions"}
        </DialogDescription>
      </DialogHeader>
      <p className="text-xs text-muted-foreground">Tap a line to open and edit it.</p>
      <PartyTxnTable
        rows={history}
        currency={data.settings.currency}
        empty="No bills or checks yet."
      />
      <PartyFields
        form={form}
        setForm={setForm}
        extra={
          <Field label="Their account #">
            <Input
              value={form.accountNumber}
              onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
            />
          </Field>
        }
      />
      <DialogFooter className="flex-wrap gap-2">
        <Button
          onClick={() => {
            if (!form.name.trim()) return toast.error("Vendor name is required.");
            updateVendor(vendor.id, form);
            toast.success("Vendor updated.");
            onClose();
          }}
        >
          Save
        </Button>
        <Button variant="ghost" onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </DialogFooter>
      <ConfirmDelete
        open={deleting}
        title="Delete vendor?"
        body={`${vendor.name} will be removed. This is blocked if bills still point here.`}
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            removeVendor(vendor.id);
            toast.success("Vendor deleted.");
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function BankBody({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useFinanceData();
  const bank = data.banks.find((b) => b.id === id);
  const updateBank = useFinanceStore((s) => s.updateBank);
  const removeBank = useFinanceStore((s) => s.removeBank);
  const [form, setForm] = useState({
    name: "",
    nickname: "",
    accountNumber: "",
    isSafekeeping: false,
    parentBankId: "",
  });
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!bank) {
      onClose();
      return;
    }
    setForm({
      name: bank.name,
      nickname: bank.nickname,
      accountNumber: bank.accountNumber,
      isSafekeeping: Boolean(bank.isSafekeeping),
      parentBankId: bank.parentBankId ?? "",
    });
  }, [bank, onClose]);
  if (!bank) return null;

  const book = bankBookBalance(data, bank.id);
  const parentCandidates = data.banks.filter(
    (b) => b.id !== bank.id && !b.isSafekeeping && !b.archived,
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{bank.nickname}</DialogTitle>
        <DialogDescription>
          Book balance <Money amount={book} currency={data.settings.currency} className="inline" />
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <Field label="Bank name">
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Nickname">
          <Input
            value={form.nickname}
            onChange={(e) => setForm({ ...form, nickname: e.target.value })}
          />
        </Field>
        <Field label="Account number">
          <Input
            value={form.accountNumber}
            onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
          />
        </Field>
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-2 text-sm">
          <div>
            <p className="font-medium">Safekeeping (-SK) holding account</p>
            <p className="text-xs text-muted-foreground">
              Separate from spendable cash until transferred.
            </p>
          </div>
          <ShopTick
            checked={form.isSafekeeping}
            label="Safekeeping (-SK) holding account"
            onChange={(checked) =>
              setForm({
                ...form,
                isSafekeeping: checked,
                parentBankId: checked ? form.parentBankId : "",
              })
            }
          />
        </div>
        {form.isSafekeeping && parentCandidates.length > 0 ? (
          <Field label="Linked parent bank (deposit target)">
            <Select
              value={form.parentBankId || "__none__"}
              onValueChange={(v) => setForm({ ...form, parentBankId: v === "__none__" ? "" : v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">None</SelectItem>
                {parentCandidates.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.nickname}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
      </div>
      <DialogFooter className="flex-wrap gap-2">
        <Button
          onClick={() => {
            if (!form.name.trim()) return toast.error("Name the bank.");
            updateBank(bank.id, {
              name: form.name.trim(),
              nickname: form.nickname.trim() || form.name.trim(),
              accountNumber: form.accountNumber.trim() || "—",
              isSafekeeping: form.isSafekeeping,
              parentBankId: form.isSafekeeping && form.parentBankId ? form.parentBankId : undefined,
            });
            toast.success("Bank updated.");
            onClose();
          }}
        >
          Save
        </Button>
        <Button variant="ghost" onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </DialogFooter>
      <ConfirmDelete
        open={deleting}
        title="Delete bank?"
        body="Removes this account if it has no checks, receipts, or other activity. Opening balance is reversed."
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            removeBank(bank.id);
            toast.success("Bank deleted.");
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function journalDisplayAmountCents(
  entry: { sourceType: string; lines: Array<{ accountId: string; debit: number; credit: number }> },
  accounts: Array<{ id: string; bankId?: string }>,
): number {
  const bankAccts = new Set(accounts.filter((a) => Boolean(a.bankId)).map((a) => a.id));
  let bankNet = 0;
  for (const l of entry.lines) {
    if (bankAccts.has(l.accountId)) bankNet += l.debit - l.credit;
  }
  const debitSum = entry.lines.reduce((s, l) => s + l.debit, 0);
  return entry.sourceType !== "transfer" && bankNet !== 0 ? Math.abs(bankNet) : debitSum;
}

function JournalBody({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useFinanceData();
  const entry = data.journals.find((j) => j.id === id);
  const updateJournalEntry = useFinanceStore((s) => s.updateJournalEntry);
  const removeCashLines = useFinanceStore((s) => s.removeCashLines);
  const reverseManualJournal = useFinanceStore((s) => s.reverseManualJournal);
  const removeManualJournal = useFinanceStore((s) => s.removeManualJournal);
  const [deleting, setDeleting] = useState(false);
  const inputVatAcctId = useMemo(
    () => data.accounts.find((a) => a.code === "1300")?.id,
    [data.accounts],
  );
  const [form, setForm] = useState({
    date: "",
    description: "",
    memo: "",
    amount: "",
    bankId: "",
    fromBankId: "",
    toBankId: "",
    accountId: "",
    taxOn: false,
    taxMode: "inclusive" as TaxMode,
    taxRate: String(data.settings.defaultTaxRate),
  });

  useEffect(() => {
    if (!entry) {
      onClose();
      return;
    }
    let bankId = "";
    let fromBankId = "";
    let toBankId = "";
    let accountId = "";
    for (const line of entry.lines) {
      const acct = data.accounts.find((a) => a.id === line.accountId);
      if (!acct) continue;
      if (acct.bankId) {
        if (entry.sourceType === "transfer") {
          if (line.credit > 0) fromBankId = acct.bankId;
          if (line.debit > 0) toBankId = acct.bankId;
        } else {
          bankId = acct.bankId;
        }
      } else {
        if (entry.sourceType === "expense" && line.debit > 0 && acct.id !== inputVatAcctId) {
          accountId = acct.id;
        } else if (entry.sourceType === "deposit" && line.credit > 0) {
          accountId = acct.id;
        }
      }
    }
    const expRate = entry.sourceType === "expense" ? (entry.taxRate ?? 0) : 0;
    const lineMemo = entry.lines.find((l) => l.memo)?.memo ?? "";
    setForm({
      date: entry.date,
      description: entry.description,
      memo: lineMemo,
      amount: String(journalDisplayAmountCents(entry, data.accounts) / 100),
      bankId,
      fromBankId,
      toBankId,
      accountId,
      taxOn: expRate > 0,
      taxMode: "inclusive",
      taxRate: String(expRate > 0 ? expRate : data.settings.defaultTaxRate),
    });
  }, [entry, data.accounts, data.banks, inputVatAcctId, data.settings.defaultTaxRate, onClose]);
  if (!entry) return null;

  const canEdit =
    entry.sourceType === "deposit" ||
    entry.sourceType === "expense" ||
    entry.sourceType === "transfer";
  const isReconciled =
    entry.recon === "reconciled" ||
    Boolean(entry.reconByBank && Object.values(entry.reconByBank).some((v) => v === "reconciled"));
  const displayAmountCents = journalDisplayAmountCents(entry, data.accounts);
  const isTaxedExpense =
    entry.sourceType === "expense" &&
    ((entry.taxRate ?? 0) > 0 ||
      Boolean(inputVatAcctId && entry.lines.some((l) => l.accountId === inputVatAcctId)));
  const isMultiLine = entry.lines.length > 2 && !isTaxedExpense;
  const parsedJournalAmt = isMultiLine ? null : parseStrictAmountCents(form.amount);
  const nextExpTaxRate =
    entry.sourceType === "expense" &&
    !isMultiLine &&
    (data.settings.taxEnabled || isTaxedExpense) &&
    form.taxOn
      ? Math.max(0, Number(form.taxRate) || 0)
      : 0;
  const nextAmount = isMultiLine
    ? undefined
    : parsedJournalAmt?.ok
      ? entry.sourceType === "expense" && nextExpTaxRate > 0
        ? computeTaxSplitCents(parsedJournalAmt.cents, nextExpTaxRate, form.taxMode).totalCents
        : parsedJournalAmt.cents
      : -1;
  const bankAccts = new Set(data.banks.map((b) => b.accountId));
  const origBankAcct = entry.lines.find((l) => bankAccts.has(l.accountId))?.accountId;
  const origBankId = data.banks.find((b) => b.accountId === origBankAcct)?.id ?? "";
  const origFromBank =
    data.banks.find((b) => b.accountId === entry.lines.find((l) => l.credit > 0)?.accountId)?.id ??
    "";
  const origToBank =
    data.banks.find((b) => b.accountId === entry.lines.find((l) => l.debit > 0)?.accountId)?.id ??
    "";
  const origCatAcct =
    entry.sourceType === "expense"
      ? (entry.lines.find((l) => l.debit > 0 && l.accountId !== inputVatAcctId)?.accountId ?? "")
      : entry.sourceType === "deposit"
        ? (entry.lines.find((l) => l.credit > 0)?.accountId ?? "")
        : "";
  const isMemoOnly =
    form.date === entry.date &&
    (nextAmount === undefined || nextAmount === displayAmountCents) &&
    (entry.sourceType === "transfer"
      ? form.fromBankId === origFromBank && form.toBankId === origToBank
      : form.bankId === origBankId && form.accountId === origCatAcct) &&
    (entry.sourceType !== "expense" || nextExpTaxRate === (entry.taxRate ?? 0));

  return (
    <>
      <DialogHeader className="mb-2">
        <DialogTitle>{entry.description}</DialogTitle>
        <DialogDescription>
          {formatDate(entry.date)} · {entry.sourceType}
        </DialogDescription>
      </DialogHeader>
      {isReconciled ? (
        <div className="mb-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          Reconciled on a bank statement — financial fields and delete are locked. Only Description
          and Memo remain editable without disturbing reconciliation; undo this period in Reconcile
          to change other fields.
        </div>
      ) : null}
      {canEdit ? (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date">
              <DateInput
                disabled={isReconciled}
                value={form.date}
                onChange={(date) => setForm({ ...form, date })}
              />
            </Field>
            <Field label="Amount">
              <Input
                disabled={isReconciled || isMultiLine}
                value={form.amount}
                inputMode="decimal"
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </Field>
          </div>
          {entry.sourceType === "transfer" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="From bank">
                <BankCombo
                  disabled={isReconciled}
                  valueId={form.fromBankId}
                  onChoose={(fromBankId) => setForm({ ...form, fromBankId })}
                  excludeId={form.toBankId}
                  label="From bank"
                />
              </Field>
              <Field label="To bank">
                <BankCombo
                  disabled={isReconciled}
                  valueId={form.toBankId}
                  onChoose={(toBankId) => setForm({ ...form, toBankId })}
                  excludeId={form.fromBankId}
                  label="To bank"
                />
              </Field>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Bank">
                <BankCombo
                  disabled={isReconciled}
                  valueId={form.bankId}
                  onChoose={(bankId) => setForm({ ...form, bankId })}
                  label="Bank"
                />
              </Field>
              <Field label={entry.sourceType === "deposit" ? "Offset account" : "Category account"}>
                <AccountCombo
                  disabled={isReconciled || isMultiLine}
                  valueId={form.accountId}
                  onChoose={(accountId) => setForm({ ...form, accountId })}
                  type={
                    entry.sourceType === "deposit"
                      ? ["income", "equity", "liability", "asset"]
                      : ["expense", "asset", "liability", "equity"]
                  }
                  label="Account"
                />
              </Field>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Description">
              <Input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </Field>
            <Field label="Memo">
              <Input
                value={form.memo}
                onChange={(e) => setForm({ ...form, memo: e.target.value })}
                placeholder="Optional memo"
              />
            </Field>
          </div>
          {entry.sourceType === "expense" && !isMultiLine ? (
            <TaxControl
              enabled={Boolean(data.settings.taxEnabled) || isTaxedExpense}
              checked={form.taxOn}
              onCheckedChange={(taxOn) => setForm({ ...form, taxOn })}
              taxRate={Number(form.taxRate) || 0}
              onTaxRateChange={(r) => setForm({ ...form, taxRate: String(r) })}
              defaultRate={data.settings.defaultTaxRate}
              mode={form.taxMode}
              onModeChange={(taxMode) => setForm({ ...form, taxMode })}
              amountCents={parseAmountToCents(form.amount) || 0}
              currency={data.settings.currency}
              label="Add Input VAT"
              taxLabel="Input VAT"
              disabled={isReconciled}
            />
          ) : null}
          {isMultiLine ? (
            <p className="text-xs text-muted-foreground">
              Multi-line split journal — amount shows net bank cash flow and is read-only here;
              Date, Description, and Memo remain editable.
            </p>
          ) : null}
        </div>
      ) : null}
      <JournalLineTable entry={entry} currency={data.settings.currency} />
      {canEdit ? (
        <DialogFooter className="flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            disabled={isReconciled}
            title={isReconciled ? "Undo reconciliation in Reconcile first" : undefined}
            onClick={() => setDeleting(true)}
          >
            Delete
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            onClick={() => {
              if (!isMultiLine && (!parsedJournalAmt?.ok || (nextAmount ?? -1) <= 0)) {
                toast.error(
                  parsedJournalAmt?.ok === false
                    ? parsedJournalAmt.error
                    : "Enter a valid positive amount.",
                );
                return;
              }
              try {
                updateJournalEntry(entry.id, {
                  date: form.date,
                  description: form.description,
                  memo: form.memo,
                  ...(isMultiLine ? {} : { amount: nextAmount }),
                  ...(entry.sourceType === "transfer"
                    ? {
                        fromBankId: form.fromBankId || undefined,
                        toBankId: form.toBankId || undefined,
                      }
                    : { bankId: form.bankId || undefined, accountId: form.accountId || undefined }),
                  ...(entry.sourceType === "expense" && !isMultiLine
                    ? { taxRate: nextExpTaxRate }
                    : {}),
                  allowReconciled: isReconciled && isMemoOnly,
                });
                toast.success(isReconciled ? "Description saved." : "Entry updated.");
                onClose();
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not save.");
              }
            }}
          >
            Save
          </Button>
        </DialogFooter>
      ) : entry.sourceType === "manual" ? (
        <DialogFooter className="flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            disabled={
              isReconciled ||
              Boolean(
                data.settings.closedThrough &&
                entry.date <= data.settings.closedThrough &&
                !data.settings.allowEditClosedPeriods,
              )
            }
            title={
              isReconciled
                ? "Reconciled on a bank statement — post a reversing entry instead"
                : data.settings.closedThrough && entry.date <= data.settings.closedThrough
                  ? "Period is closed — post a reversing entry instead"
                  : undefined
            }
            onClick={() => setDeleting(true)}
          >
            Delete
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={data.journals.some(
              (j) => j.sourceType === "reversal" && j.sourceId === entry.id,
            )}
            onClick={() => {
              try {
                reverseManualJournal(entry.id);
                toast.success("Reversing journal posted.");
                onClose();
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not post reversal.");
              }
            }}
          >
            {data.journals.some((j) => j.sourceType === "reversal" && j.sourceId === entry.id)
              ? "Already reversed"
              : "Reverse entry"}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      ) : null}
      <ConfirmDelete
        open={deleting}
        title="Delete entry?"
        body="Removes this entry and its ledger lines so you can enter it again."
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            if (entry.sourceType === "manual") {
              removeManualJournal(entry.id);
            } else {
              removeCashLines([
                {
                  kind: entry.sourceType as "deposit" | "expense" | "transfer",
                  sourceId: entry.id,
                },
              ]);
            }
            toast.success("Entry deleted.");
            setDeleting(false);
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function Meta({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className="eyebrow">{label}</p>
      <div className="mt-1 font-medium">{value}</div>
    </div>
  );
}

const JL_COLS = { account: 240, debit: 120, credit: 120 };

function JournalLineTable({
  entry,
  currency,
}: {
  entry: { lines: Array<{ id: string; accountId: string; debit: number; credit: number }> };
  currency: string;
}) {
  const data = useFinanceData();
  const idx = getFinanceIndex(data);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cols = useColWidths("prowtege-journal-line-cols", JL_COLS);
  const colAligns = useColAligns(
    "prowtege-journal-line-col-aligns-v2",
    Object.keys(JL_COLS) as Array<keyof typeof JL_COLS>,
    { debit: "right", credit: "right" },
  );
  type SimpleLine = { id: string; accountId: string; debit: number; credit: number };
  const getters = useMemo(
    () => ({
      account: (line: SimpleLine) => {
        const account = idx.accountsById.get(line.accountId);
        return account ? `${account.code} ${account.name}` : line.accountId;
      },
      debit: (line: SimpleLine) => line.debit,
      credit: (line: SimpleLine) => line.credit,
    }),
    [idx],
  );
  const sort = useEntrySort(entry.lines, "account", getters, "asc");
  function fit(id: keyof typeof JL_COLS, label: string) {
    const table = wrapRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    fit("account", "Account");
    fit("debit", "Debit");
    fit("credit", "Credit");
  }
  const narrow = useNarrowUi();
  if (narrow) {
    return (
      <div className="grid gap-2">
        {sort.sorted.map((line) => {
          const account = idx.accountsById.get(line.accountId);
          return (
            <div
              key={line.id}
              className="rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5 text-sm"
            >
              <p className="font-medium break-words text-foreground">
                {account ? `${account.code} ${account.name}` : line.accountId}
              </p>
              <div className="mt-1.5 grid grid-cols-2 gap-2 border-t border-border/50 pt-1.5 text-xs tabular-nums">
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
                    Debit
                  </span>
                  <span className="font-medium text-foreground">
                    {line.debit ? <Money amount={line.debit} currency={currency} /> : "—"}
                  </span>
                </div>
                <div className="text-right">
                  <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
                    Credit
                  </span>
                  <span className="font-medium text-foreground">
                    {line.credit ? <Money amount={line.credit} currency={currency} /> : "—"}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }
  const tableStyle = listTableStyle(cols.tableWidth);
  return (
    <div className="space-y-2">
      <div className="flex justify-end no-print">
        <ListViewMenu onFitAll={fitAll} onResetWidths={cols.resetWidths} />
      </div>
      <div ref={wrapRef} className="journal-line-grid list-grid min-w-0 max-w-full overflow-x-auto">
        <table ref={cols.tableRef} className="text-sm" style={tableStyle}>
          <colgroup>
            {(Object.keys(JL_COLS) as Array<keyof typeof JL_COLS>).map((id) => (
              <col
                key={id}
                className={listColClass(id)}
                style={listColWidthStyle(id, cols.widths[id])}
              />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <SortHeader
                compact
                label="Account"
                column="account"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.account}
                onWidth={(n) => cols.setWidth("account", n)}
                onFit={() => fit("account", "Account")}
                align={colAligns.aligns.account ?? "center"}
                onAlign={(a) => colAligns.setAlign("account", a)}
                fill
              />
              <SortHeader
                compact
                label="Debit"
                column="debit"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.debit}
                onWidth={(n) => cols.setWidth("debit", n)}
                onFit={() => fit("debit", "Debit")}
                align={colAligns.aligns.debit ?? "right"}
                onAlign={(a) => colAligns.setAlign("debit", a)}
              />
              <SortHeader
                compact
                label="Credit"
                column="credit"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.credit}
                onWidth={(n) => cols.setWidth("credit", n)}
                onFit={() => fit("credit", "Credit")}
                align={colAligns.aligns.credit ?? "right"}
                onAlign={(a) => colAligns.setAlign("credit", a)}
              />
            </tr>
          </thead>
          <tbody>
            {sort.sorted.map((line) => {
              const account = idx.accountsById.get(line.accountId);
              return (
                <tr key={line.id} className="border-b border-border/70 last:border-0">
                  <td
                    className={cn(
                      "py-2 text-muted-foreground",
                      alignClass(colAligns.aligns.account ?? "center"),
                    )}
                    data-col="account"
                    data-align={colAligns.aligns.account ?? "center"}
                  >
                    {account ? `${account.code} ${account.name}` : line.accountId}
                  </td>
                  <td
                    className={cn(
                      "py-2 whitespace-nowrap tabular-nums",
                      alignClass(colAligns.aligns.debit ?? "right"),
                    )}
                    data-col="debit"
                    data-align={colAligns.aligns.debit ?? "right"}
                  >
                    {line.debit ? <Money amount={line.debit} currency={currency} /> : "—"}
                  </td>
                  <td
                    className={cn(
                      "py-2 whitespace-nowrap tabular-nums",
                      alignClass(colAligns.aligns.credit ?? "right"),
                    )}
                    data-col="credit"
                    data-align={colAligns.aligns.credit ?? "right"}
                  >
                    {line.credit ? <Money amount={line.credit} currency={currency} /> : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
