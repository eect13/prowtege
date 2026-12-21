import { useEffect, useState } from "react";
import { DateInput } from "@/components/date-input";
import { toast } from "sonner";
import { CustomerPayment } from "@/components/customer-payment";
import { EntryLines, type DraftLine } from "@/components/entry-lines";
import { Field } from "@/components/field";
import { BankCombo } from "@/components/bank-combo";
import { AccountCombo } from "@/components/account-combo";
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
import { Textarea } from "@/components/ui/textarea";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { computeTaxSplitCents, TaxControl, type TaxMode } from "@/components/tax-control";
import {
  addDaysIso,
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import { invoiceTax } from "@/lib/finance/ledger";
import { methodNeedsReference, methodRefLabel } from "@/lib/finance/methods";
import {
  cashLineTypeLabel,
  detectPreSaveDuplicate,
  nextUnusedCheckNumber,
  type DuplicateMatch,
} from "@/lib/finance/register";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import type { ReceiptMethod } from "@/lib/finance/types";

export type CustomerCreateKind = "invoice" | "receive" | "cash-sale";
export type VendorCreateKind = "bill" | "check";

export function CustomerCreateDialog({
  customerId,
  kind,
  onClose,
}: {
  customerId: string;
  kind: CustomerCreateKind | null;
  onClose: () => void;
}) {
  return (
    <>
      <PartyInvoiceDialog customerId={customerId} open={kind === "invoice"} onClose={onClose} />
      <Dialog open={kind === "receive"} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-3xl">
          <DialogTitle className="sr-only">Receive payment</DialogTitle>
          {kind === "receive" ? (
            <CustomerPayment customerId={customerId} onClose={onClose} />
          ) : null}
        </DialogContent>
      </Dialog>
      <PartyCashSaleDialog customerId={customerId} open={kind === "cash-sale"} onClose={onClose} />
    </>
  );
}

export function VendorCreateDialog({
  vendorId,
  kind,
  onClose,
}: {
  vendorId: string;
  kind: VendorCreateKind | null;
  onClose: () => void;
}) {
  return (
    <>
      <PartyBillDialog vendorId={vendorId} open={kind === "bill"} onClose={onClose} />
      <PartyCheckDialog vendorId={vendorId} open={kind === "check"} onClose={onClose} />
    </>
  );
}

function PartyInvoiceDialog({
  customerId,
  open,
  onClose,
}: {
  customerId: string;
  open: boolean;
  onClose: () => void;
}) {
  const data = useFinanceData();
  const createInvoice = useFinanceStore((s) => s.createInvoice);
  const customer = data.customers.find((c) => c.id === customerId);
  const [form, setForm] = useState({
    date: todayIso(),
    dueDate: addDaysIso(todayIso(), 30),
    notes: "",
    taxRate: String(data.settings.defaultTaxRate),
    lines: [{ description: "", quantity: "1", unitPrice: "" }] as DraftLine[],
  });

  useEffect(() => {
    if (!open) return;
    setForm({
      date: todayIso(),
      dueDate: addDaysIso(todayIso(), 30),
      notes: "",
      taxRate: String(data.settings.defaultTaxRate),
      lines: [{ description: "", quantity: "1", unitPrice: "" }],
    });
  }, [open, data.settings.defaultTaxRate]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Invoice {customer?.name ?? "customer"}</DialogTitle>
          <DialogDescription>Posts accounts receivable and income when you save.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Invoice date">
              <DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} />
            </Field>
            <Field label="Due date">
              <DateInput
                value={form.dueDate}
                onChange={(dueDate) => setForm({ ...form, dueDate })}
              />
            </Field>
          </div>
          {data.settings.taxEnabled ? (
            <Field label="Tax %">
              <Input
                value={form.taxRate}
                onChange={(e) => setForm({ ...form, taxRate: e.target.value })}
                inputMode="decimal"
              />
            </Field>
          ) : null}
          <EntryLines
            lines={form.lines}
            onChange={(lines) => setForm({ ...form, lines })}
            dragEnabled={data.settings.dragDropEnabled}
          />
          <Field label="Notes">
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button
            onClick={() => {
              try {
                createInvoice({
                  customerId,
                  date: form.date,
                  dueDate: form.dueDate,
                  notes: form.notes,
                  taxRate: data.settings.taxEnabled ? Number(form.taxRate) || 0 : 0,
                  lines: form.lines.map((l) => ({
                    description: l.description,
                    quantity: Number(l.quantity) || 0,
                    unitPrice: parseAmountToCents(l.unitPrice),
                  })),
                });
                onClose();
                toast.success("Invoice posted.");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not create invoice.");
              }
            }}
          >
            Save invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PartyCashSaleDialog({
  customerId,
  open,
  onClose,
}: {
  customerId: string;
  open: boolean;
  onClose: () => void;
}) {
  const data = useFinanceData();
  const createCashSale = useFinanceStore((s) => s.createCashSale);
  const customer = data.customers.find((c) => c.id === customerId);
  const defaultBank =
    data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
    data.banks.find((b) => !b.archived)?.id ??
    "";
  const [pendingDup, setPendingDup] = useState<DuplicateMatch | null>(null);
  const [form, setForm] = useState({
    date: todayIso(),
    bankId: defaultBank,
    notes: "",
    taxOn: false,
    taxMode: "exclusive" as TaxMode,
    taxRate: String(data.settings.defaultTaxRate),
    method: "cash" as ReceiptMethod,
    checkNumber: "",
    lines: [{ description: "", quantity: "1", unitPrice: "" }] as DraftLine[],
  });

  useEffect(() => {
    if (!open) {
      setPendingDup(null);
      return;
    }
    setPendingDup(null);
    setForm({
      date: todayIso(),
      bankId: defaultBank,
      notes: "",
      taxOn: false,
      taxMode: "exclusive",
      taxRate: String(data.settings.defaultTaxRate),
      method: "cash",
      checkNumber: "",
      lines: [{ description: "", quantity: "1", unitPrice: "" }],
    });
  }, [open, defaultBank, data.settings.defaultTaxRate]);

  function commitSale(bypassDuplicate = false) {
    try {
      const parsedLines = form.lines.map((l) => {
        const p = parseStrictAmountCents(l.unitPrice);
        return {
          description: l.description,
          quantity: Number(l.quantity) || 0,
          unitPrice: p.ok ? p.cents : 0,
          valid: p.ok,
          err: p.ok ? "" : p.error,
        };
      });
      const bad = parsedLines.find((l) => !l.valid || l.quantity <= 0);
      if (bad) {
        toast.error(bad.err || "Enter valid quantities and amounts.");
        return;
      }
      const taxRate =
        data.settings.taxEnabled && form.taxOn ? Math.max(0, Number(form.taxRate) || 0) : 0;
      const rawSub = parsedLines.reduce((s, l) => s + Math.round(l.quantity * l.unitPrice), 0);
      const { totalCents } = computeTaxSplitCents(rawSub, taxRate, form.taxMode);
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: form.bankId,
          date: form.date,
          amount: totalCents,
          direction: "in",
          party: customer?.name || undefined,
          kind: "receipt",
          refKind: form.checkNumber.trim() ? "receipt" : undefined,
          refNumber: form.checkNumber.trim() || undefined,
        });
        if (dup) {
          setPendingDup(dup);
          return;
        }
      }
      createCashSale({
        date: form.date,
        bankId: form.bankId,
        customerId,
        receivedFrom: customer?.name ?? "Walk-in customer",
        notes: form.notes,
        taxRate,
        taxInclusive: taxRate > 0 && form.taxMode === "inclusive",
        method: form.method,
        checkNumber: form.checkNumber,
        lines: parsedLines.map(({ description, quantity, unitPrice }) => ({
          description,
          quantity,
          unitPrice,
        })),
      });
      const bankName = data.banks.find((b) => b.id === form.bankId)?.nickname ?? "bank";
      const label = cashLineTypeLabel({ kind: "receipt", method: form.method });
      const refBit = form.checkNumber.trim() ? ` (#${form.checkNumber.trim()})` : "";
      onClose();
      toast.success(
        `${label}${refBit} — ${formatMoney(totalCents, data.settings.currency)} deposited to ${bankName}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post sale.");
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {cashLineTypeLabel({ kind: "receipt", method: form.method })} —{" "}
              {customer?.name ?? "customer"}
            </DialogTitle>
            <DialogDescription>
              Debits the bank and credits income. Does not change the open balance.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <Field label="Date">
                <DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} />
              </Field>
              <Field label="Deposit to">
                <BankCombo
                  valueId={form.bankId}
                  onChoose={(id) => setForm({ ...form, bankId: id })}
                  label="Deposit to"
                  placeholder="Type a bank"
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <Field label="Tender">
                <Select
                  value={form.method}
                  onValueChange={(v) => setForm({ ...form, method: v as ReceiptMethod })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="check">Check</SelectItem>
                    <SelectItem value="card">Credit / Debit</SelectItem>
                    <SelectItem value="echeck">e-Check</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {methodNeedsReference(form.method) ? (
                <Field label={methodRefLabel(form.method)}>
                  <Input
                    value={form.checkNumber}
                    onChange={(e) => setForm({ ...form, checkNumber: e.target.value })}
                  />
                </Field>
              ) : null}
            </div>
            <TaxControl
              enabled={Boolean(data.settings.taxEnabled)}
              checked={form.taxOn}
              onCheckedChange={(taxOn) => setForm({ ...form, taxOn })}
              taxRate={Number(form.taxRate) || 0}
              onTaxRateChange={(r) => setForm({ ...form, taxRate: String(r) })}
              defaultRate={data.settings.defaultTaxRate}
              mode={form.taxMode}
              onModeChange={(taxMode) => setForm({ ...form, taxMode })}
              amountCents={form.lines.reduce(
                (s, l) =>
                  s +
                  Math.round((Number(l.quantity) || 0) * (parseAmountToCents(l.unitPrice) || 0)),
                0,
              )}
              currency={data.settings.currency}
              label="Add tax"
              taxLabel="Tax"
            />
            <EntryLines
              lines={form.lines}
              onChange={(lines) => setForm({ ...form, lines })}
              dragEnabled={data.settings.dragDropEnabled}
            />
            <Field label="Memo">
              <Input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button onClick={() => commitSale(false)}>Save sale</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DuplicateWarningDialog
        match={pendingDup}
        currency={data.settings.currency}
        onCancel={() => setPendingDup(null)}
        onConfirm={() => {
          setPendingDup(null);
          commitSale(true);
        }}
      />
    </>
  );
}

function PartyBillDialog({
  vendorId,
  open,
  onClose,
}: {
  vendorId: string;
  open: boolean;
  onClose: () => void;
}) {
  const data = useFinanceData();
  const createBill = useFinanceStore((s) => s.createBill);
  const vendor = data.vendors.find((v) => v.id === vendorId);
  const expenseAccounts = data.accounts.filter((a) => a.type === "expense");
  const defaultExpense = expenseAccounts[0]?.id ?? "";
  const [form, setForm] = useState({
    date: todayIso(),
    dueDate: addDaysIso(todayIso(), 15),
    amount: "",
    accountId: defaultExpense,
    memo: "",
    reference: "",
    taxRate: String(data.settings.taxEnabled ? data.settings.defaultTaxRate : 0),
    taxMode: "exclusive" as "exclusive" | "inclusive",
  });

  useEffect(() => {
    if (!open) return;
    setForm({
      date: todayIso(),
      dueDate: addDaysIso(todayIso(), 15),
      amount: "",
      accountId: defaultExpense,
      memo: "",
      reference: "",
      taxRate: String(data.settings.taxEnabled ? data.settings.defaultTaxRate : 0),
      taxMode: "exclusive",
    });
  }, [open, defaultExpense, data.settings.taxEnabled, data.settings.defaultTaxRate]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bill from {vendor?.name ?? "vendor"}</DialogTitle>
          <DialogDescription>Posts expense and accounts payable when you save.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
            <Field label="Bill date">
              <DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} />
            </Field>
            <Field label="Due date">
              <DateInput
                value={form.dueDate}
                onChange={(dueDate) => setForm({ ...form, dueDate })}
              />
            </Field>
          </div>
          <Field
            label={
              data.settings.taxEnabled && form.taxMode === "inclusive"
                ? "Total amount (tax-inclusive)"
                : "Subtotal / amount"
            }
          >
            <Input
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              inputMode="decimal"
            />
          </Field>
          {data.settings.taxEnabled ? (
            <div className="grid grid-cols-[1fr_5.5rem] gap-2">
              <Field label="Tax mode">
                <Select
                  value={form.taxMode}
                  onValueChange={(v) =>
                    setForm({ ...form, taxMode: v as "exclusive" | "inclusive" })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="exclusive">Tax-exclusive</SelectItem>
                    <SelectItem value="inclusive">Tax-inclusive</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Tax %">
                <Input
                  value={form.taxRate}
                  onChange={(e) => setForm({ ...form, taxRate: e.target.value })}
                  inputMode="decimal"
                />
              </Field>
            </div>
          ) : null}
          {(() => {
            const draftAmt = parseAmountToCents(form.amount) || 0;
            const taxPct = data.settings.taxEnabled ? Math.max(0, Number(form.taxRate) || 0) : 0;
            if (draftAmt <= 0 || taxPct <= 0) return null;
            const { netCents, taxCents, totalCents } = computeTaxSplitCents(
              draftAmt,
              taxPct,
              form.taxMode,
            );
            return (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  Subtotal {formatMoney(netCents, data.settings.currency)}
                </span>
                <span className="tabular-nums">
                  Input VAT ({taxPct}%) {formatMoney(taxCents, data.settings.currency)}
                </span>
                <span className="font-medium text-foreground tabular-nums">
                  Total AP {formatMoney(totalCents, data.settings.currency)}
                </span>
              </div>
            );
          })()}
          <Field label="Charge to">
            <AccountCombo
              valueId={form.accountId}
              onChoose={(id) => setForm({ ...form, accountId: id })}
              type={["expense", "asset", "liability", "equity"]}
              label="Charge to"
            />
          </Field>
          <Field label="Reference">
            <Input
              value={form.reference}
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
            />
          </Field>
          <Field label="Memo">
            <Textarea
              value={form.memo}
              onChange={(e) => setForm({ ...form, memo: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button
            onClick={() => {
              try {
                const parsed = parseStrictAmountCents(form.amount);
                if (!parsed.ok) {
                  toast.error(parsed.error);
                  return;
                }
                const taxRate = data.settings.taxEnabled
                  ? Math.max(0, Number(form.taxRate) || 0)
                  : 0;
                const grossAmount =
                  taxRate > 0 && form.taxMode === "exclusive"
                    ? parsed.cents + invoiceTax(parsed.cents, taxRate, data.settings.taxEnabled)
                    : parsed.cents;
                createBill({
                  vendorId,
                  date: form.date,
                  dueDate: form.dueDate,
                  amount: grossAmount,
                  accountId: form.accountId,
                  memo: form.memo,
                  reference: form.reference,
                  taxRate,
                });
                onClose();
                toast.success("Bill posted.");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not create bill.");
              }
            }}
          >
            Save bill
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PartyCheckDialog({
  vendorId,
  open,
  onClose,
}: {
  vendorId: string;
  open: boolean;
  onClose: () => void;
}) {
  const data = useFinanceData();
  const issueCheck = useFinanceStore((s) => s.issueCheck);
  const vendor = data.vendors.find((v) => v.id === vendorId);
  const expenseAccounts = data.accounts.filter((a) => a.type === "expense");
  const defaultBank =
    data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
    data.banks.find((b) => !b.archived)?.id ??
    "";
  const defaultExpense = expenseAccounts[0]?.id ?? "";
  const [pendingDup, setPendingDup] = useState<DuplicateMatch | null>(null);
  const [form, setForm] = useState({
    bankId: defaultBank,
    checkNumber: "",
    issueDate: todayIso(),
    postDate: todayIso(),
    amount: "",
    memo: "",
    accountId: defaultExpense,
    taxOn: false,
    taxMode: "exclusive" as TaxMode,
    taxRate: String(data.settings.defaultTaxRate),
  });

  useEffect(() => {
    if (!open) {
      setPendingDup(null);
      return;
    }
    setPendingDup(null);
    setForm({
      bankId: defaultBank,
      checkNumber: "",
      issueDate: todayIso(),
      postDate: todayIso(),
      amount: "",
      memo: "",
      accountId: defaultExpense,
      taxOn: false,
      taxMode: "exclusive",
      taxRate: String(data.settings.defaultTaxRate),
    });
  }, [open, defaultBank, defaultExpense, data.settings.defaultTaxRate]);

  function commitCheck(bypassDuplicate = false) {
    try {
      const parsed = parseStrictAmountCents(form.amount);
      if (!parsed.ok) {
        toast.error(parsed.error);
        return;
      }
      const taxRate =
        data.settings.taxEnabled && form.taxOn ? Math.max(0, Number(form.taxRate) || 0) : 0;
      const totalCents = computeTaxSplitCents(parsed.cents, taxRate, form.taxMode).totalCents;
      const payee = vendor?.name ?? "";
      const effectiveCheckNum = form.checkNumber.trim() || nextUnusedCheckNumber(data, form.bankId);
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: form.bankId,
          date: form.issueDate,
          amount: totalCents,
          direction: "out",
          party: payee || undefined,
          kind: "check",
          refKind: "check",
          refNumber: effectiveCheckNum,
        });
        if (dup) {
          setPendingDup(dup);
          return;
        }
      }
      const bankName = data.banks.find((b) => b.id === form.bankId)?.nickname ?? "bank";
      issueCheck({
        bankId: form.bankId,
        checkNumber: effectiveCheckNum,
        payee,
        issueDate: form.issueDate,
        postDate: form.issueDate,
        amount: totalCents,
        memo: form.memo,
        accountId: form.accountId,
        vendorId,
        ...(taxRate > 0 ? { taxRate } : {}),
      });
      onClose();
      toast.success(
        `Check #${effectiveCheckNum} — ${formatMoney(totalCents, data.settings.currency)} drawn from ${bankName}${payee ? ` to ${payee}` : ""}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not issue check.");
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Check to {vendor?.name ?? "vendor"}</DialogTitle>
            <DialogDescription>
              Posts the expense immediately. Status stays pending until you clear it.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Bank">
              <BankCombo
                valueId={form.bankId}
                onChoose={(id) => setForm({ ...form, bankId: id })}
                placeholder="Type a bank"
              />
            </Field>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <Field label="Check number">
                <Input
                  value={form.checkNumber}
                  onChange={(e) => setForm({ ...form, checkNumber: e.target.value })}
                  placeholder={`Auto (#${nextUnusedCheckNumber(data, form.bankId)})`}
                />
              </Field>
              <Field label="Amount">
                <Input
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  inputMode="decimal"
                />
              </Field>
            </div>
            <Field label="Date">
              <DateInput
                value={form.issueDate}
                onChange={(issueDate) => setForm({ ...form, issueDate, postDate: issueDate })}
              />
            </Field>
            <Field label="Charge to">
              <AccountCombo
                valueId={form.accountId}
                onChoose={(id) => setForm({ ...form, accountId: id })}
                type={["expense", "asset", "liability", "equity"]}
                label="Charge to"
              />
            </Field>
            <Field label="Memo">
              <Input
                value={form.memo}
                onChange={(e) => setForm({ ...form, memo: e.target.value })}
              />
            </Field>
            <TaxControl
              enabled={Boolean(data.settings.taxEnabled)}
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
            />
          </div>
          <DialogFooter>
            <Button onClick={() => commitCheck(false)}>Issue check</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DuplicateWarningDialog
        match={pendingDup}
        currency={data.settings.currency}
        onCancel={() => setPendingDup(null)}
        onUseNextNumber={(nextNum) => {
          setForm((prev) => ({ ...prev, checkNumber: nextNum }));
          setPendingDup(null);
        }}
        onConfirm={() => {
          setPendingDup(null);
          commitCheck(true);
        }}
      />
    </>
  );
}
