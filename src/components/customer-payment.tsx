import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { DateInput } from "@/components/date-input";
import { FilterPills } from "@/components/filter-pills";
import { ListViewMenu } from "@/components/list-view-menu";
import { PartyCombo } from "@/components/party-combo";
import { BankCombo } from "@/components/bank-combo";
import { toast } from "sonner";
import { ConfirmDelete } from "@/components/confirm-delete";
import { Field } from "@/components/field";
import { Money } from "@/components/money";
import { receiptStatusMenuItems } from "@/components/receipt-status-menu";
import { ReceiptBadge, ReconBadge } from "@/components/status-badge";
import { ShopTick } from "@/components/shop-tick";
import { listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  formatDate,
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import {
  allocateOldest,
  customerOpenBalance,
  invoiceBalance,
  invoiceTotal,
} from "@/lib/finance/ledger";
import { methodNeedsReference, methodRefLabel, PAYMENT_METHODS } from "@/lib/finance/methods";
import {
  cashLineTypeLabel,
  detectPreSaveDuplicate,
  type DuplicateMatch,
} from "@/lib/finance/register";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { computeTaxSplitCents, TaxControl, type TaxMode } from "@/components/tax-control";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { EMPTY_CUSTOMER, type FinanceData, type ReceiptMethod } from "@/lib/finance/types";
import { cn } from "@/lib/utils";

const OPEN_CAP = 80;
const APPLY_COL = 40;
const ALLOC_COLS = {
  date: 110,
  number: 108,
  orig: 112,
  due: 112,
  payment: 128,
} as const;

function centsToField(cents: number) {
  return cents ? String(cents / 100) : "";
}

function openCustomerInvoices(data: FinanceData, customerId: string, keepId?: string) {
  const rows: Array<{ id: string; date: string; number: string; due: number; orig: number }> = [];
  for (const inv of data.invoices) {
    if (inv.customerId !== customerId) continue;
    if (inv.status === "void" || inv.status === "draft") continue;
    const due = invoiceBalance(data, inv.id);
    if (due <= 0 && keepId !== inv.id) continue;
    rows.push({
      id: inv.id,
      date: inv.date,
      number: inv.number,
      due,
      orig: invoiceTotal(data, inv.id),
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  return rows.slice(0, OPEN_CAP);
}

export function CustomerPayment({
  receiptId,
  invoiceId,
  customerId: seedCustomerId,
  initialMethod = "cash",
  embedded = false,
  onClose,
  onBack,
}: {
  receiptId?: string;
  invoiceId?: string;
  customerId?: string;
  initialMethod?: ReceiptMethod;
  embedded?: boolean;
  onClose: () => void;
  onBack?: () => void;
}) {
  const data = useFinanceData();
  const updateReceipt = useFinanceStore((s) => s.updateReceipt);
  const applyCustomerPayments = useFinanceStore((s) => s.applyCustomerPayments);
  const addCustomer = useFinanceStore((s) => s.addCustomer);
  const voidReceipt = useFinanceStore((s) => s.voidReceipt);
  const removeReceipt = useFinanceStore((s) => s.removeReceipt);
  const setCashRecon = useFinanceStore((s) => s.setCashRecon);
  const receipt = receiptId ? data.receipts.find((r) => r.id === receiptId) : undefined;
  const seedInvoice = invoiceId ? data.invoices.find((i) => i.id === invoiceId) : undefined;
  const customerRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const [deleting, setDeleting] = useState(false);
  const [pendingDup, setPendingDup] = useState<{
    match: DuplicateMatch;
    restoreVoid: boolean;
  } | null>(null);
  const [form, setForm] = useState({
    customerId: "",
    receivedFrom: "",
    amount: "",
    date: todayIso(),
    bankId:
      data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
      data.banks.find((b) => !b.archived)?.id ??
      "",
    method: initialMethod,
    checkNumber: "",
    memo: "",
    taxOn: false,
    taxMode: "inclusive" as TaxMode,
    taxRate: String(data.settings.defaultTaxRate),
  });
  const [applied, setApplied] = useState<Record<string, string>>({});
  const [invQuery, setInvQuery] = useState("");
  const [invFilter, setInvFilter] = useState<"all" | "applied" | "open">("all");

  useEffect(() => {
    if (receiptId && !receipt) {
      onClose();
      return;
    }
    if (invoiceId && !seedInvoice) {
      onClose();
    }
  }, [receiptId, receipt, invoiceId, seedInvoice, onClose]);

  useEffect(() => {
    const bankId =
      data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
      data.banks.find((b) => !b.archived)?.id ??
      "";
    if (receipt) {
      const rcpRate = receipt.kind === "cash-sale" ? (receipt.taxRate ?? 0) : 0;
      setForm({
        customerId: receipt.customerId ?? "",
        receivedFrom: receipt.receivedFrom,
        amount: String(receipt.amount / 100),
        date: receipt.date,
        bankId: receipt.bankId,
        method: receipt.method,
        checkNumber: receipt.checkNumber,
        memo: receipt.memo,
        taxOn: rcpRate > 0,
        taxMode: "inclusive",
        taxRate: String(rcpRate > 0 ? rcpRate : data.settings.defaultTaxRate),
      });
      if (receipt.invoiceId) setApplied({ [receipt.invoiceId]: String(receipt.amount / 100) });
      return;
    }
    if (seedInvoice) {
      const due = invoiceBalance(data, seedInvoice.id);
      const customer = data.customers.find((c) => c.id === seedInvoice.customerId);
      setForm({
        customerId: seedInvoice.customerId,
        receivedFrom: customer?.name ?? seedInvoice.number,
        amount: centsToField(due),
        date: todayIso(),
        bankId,
        method: initialMethod,
        checkNumber: "",
        memo: `Payment ${seedInvoice.number}`,
        taxOn: false,
        taxMode: "inclusive",
        taxRate: String(data.settings.defaultTaxRate),
      });
      setApplied(due > 0 ? { [seedInvoice.id]: centsToField(due) } : {});
      return;
    }
    const customer = seedCustomerId
      ? data.customers.find((c) => c.id === seedCustomerId)
      : undefined;
    setForm({
      customerId: customer?.id ?? "",
      receivedFrom: customer?.name ?? "",
      amount: "",
      date: todayIso(),
      bankId,
      method: initialMethod,
      checkNumber: "",
      memo: "",
      taxOn: false,
      taxMode: "inclusive",
      taxRate: String(data.settings.defaultTaxRate),
    });
    setApplied({});
    requestAnimationFrame(() => customerRef.current?.focus());
    // Hydrate once per document, not on every books tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt?.id, seedInvoice?.id, seedCustomerId]);

  const customerId = form.customerId;
  const openInvoices = useMemo(() => {
    if (!customerId) return [];
    return openCustomerInvoices(data, customerId, receipt?.invoiceId);
  }, [data, customerId, receipt?.invoiceId]);

  const visibleInvoices = useMemo(() => {
    const q = invQuery.trim().toLowerCase();
    return openInvoices.filter((inv) => {
      const paid = parseAmountToCents(applied[inv.id] ?? "") || 0;
      if (invFilter === "applied" && paid <= 0) return false;
      if (invFilter === "open" && paid > 0) return false;
      if (!q) return true;
      return [inv.date, inv.number].join(" ").toLowerCase().includes(q);
    });
  }, [openInvoices, invQuery, invFilter, applied]);

  const invGetters = useMemo(
    () => ({
      date: (r: (typeof openInvoices)[number]) => r.date,
      number: (r: (typeof openInvoices)[number]) => r.number,
      orig: (r: (typeof openInvoices)[number]) => r.orig,
      due: (r: (typeof openInvoices)[number]) => r.due,
      payment: (r: (typeof openInvoices)[number]) => parseAmountToCents(applied[r.id] ?? "") || 0,
    }),
    [applied],
  );
  const invSort = useEntrySort(visibleInvoices, "date", invGetters, "asc");
  const allocCols = useColWidths("prowtege-receive-alloc-cols", ALLOC_COLS);
  const allocAligns = useColAligns(
    "prowtege-receive-alloc-col-aligns",
    Object.keys(ALLOC_COLS) as Array<keyof typeof ALLOC_COLS>,
  );
  const allocRef = useRef<HTMLDivElement>(null);
  function fitAllAlloc() {
    const table = allocRef.current?.querySelector("table");
    if (!table) return;
    const headers: Record<keyof typeof ALLOC_COLS, string> = {
      date: "Date",
      number: "Invoice no.",
      orig: "Orig",
      due: "Due",
      payment: "Apply",
    };
    (Object.keys(ALLOC_COLS) as Array<keyof typeof ALLOC_COLS>).forEach((id) => {
      allocCols.setWidth(
        id,
        fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: headers[id] }),
      );
    });
  }

  const isVoid = receipt?.status === "void";
  const isReconciled = receipt?.recon === "reconciled";
  const isWalkInCashSale = receipt?.kind === "cash-sale";
  const isSafekeep = receipt?.kind === "safekeep";
  const receiptApps = receipt?.applications?.length
    ? receipt.applications
    : receipt?.invoiceId
      ? [{ invoiceId: receipt.invoiceId, amount: receipt.amount }]
      : [];
  const isGroupedPayment = Boolean(receipt?.kind === "payment" && receiptApps.length > 1);
  const docLabel = receipt
    ? isSafekeep
      ? "Safekeep Check"
      : cashLineTypeLabel({
          kind: receipt.kind === "payment" ? "payment" : "receipt",
          method: form.method,
        })
    : "Receive payment";
  const shortNoun = receipt && receipt.kind !== "payment" ? "receipt" : "payment";
  const capNoun = shortNoun === "receipt" ? "Receipt" : "Payment";
  const balance = customerId ? customerOpenBalance(data, customerId) : 0;
  const appliedTotal = Object.values(applied).reduce(
    (sum, raw) => sum + (parseAmountToCents(raw) || 0),
    0,
  );
  const payAmount = parseAmountToCents(form.amount) || 0;
  const leftover = Math.max(0, payAmount - appliedTotal);
  const saleLines = receipt?.kind === "cash-sale" ? receipt.lines : [];

  function setMethod(method: ReceiptMethod) {
    if (isReconciled) return;
    setForm((prev) => ({ ...prev, method }));
  }

  function applyAmount(cents: number, invoices = openInvoices) {
    const map = allocateOldest(
      invoices.map((row) => ({ id: row.id, due: row.due })),
      cents,
    );
    const next: Record<string, string> = {};
    for (const [id, value] of Object.entries(map)) next[id] = centsToField(value);
    setApplied(next);
  }

  function chooseCustomer(id: string, name: string) {
    setForm((prev) => ({ ...prev, customerId: id, receivedFrom: name }));
    if (!receipt) applyAmount(parseAmountToCents(form.amount) || 0, openCustomerInvoices(data, id));
  }

  function changeAmount(raw: string) {
    setForm((prev) => ({ ...prev, amount: raw }));
    if (!receipt) applyAmount(parseAmountToCents(raw) || 0);
  }

  function toggleInvoice(id: string, due: number) {
    const current = parseAmountToCents(applied[id]) || 0;
    const next = { ...applied, [id]: current > 0 ? "" : centsToField(due) };
    const total = Object.values(next).reduce((sum, raw) => sum + (parseAmountToCents(raw) || 0), 0);
    setApplied(next);
    setForm((prev) => {
      const entered = parseAmountToCents(prev.amount) || 0;
      const wasAuto = entered === 0 || entered === appliedTotal;
      return wasAuto ? { ...prev, amount: centsToField(total) } : prev;
    });
  }

  function resetForNext() {
    setForm((prev) => ({ ...prev, amount: "", checkNumber: "", memo: "" }));
    setApplied({});
    requestAnimationFrame(() => {
      customerRef.current?.focus();
      customerRef.current?.select();
    });
  }

  function save(restoreVoid = false, bypassDuplicate = false) {
    try {
      const allowWalkIn = isWalkInCashSale || isSafekeep;
      if (!form.customerId && !allowWalkIn) {
        toast.error("Type a customer, then Quick Add.");
        customerRef.current?.focus();
        return;
      }
      if (!form.customerId && isSafekeep && !form.receivedFrom.trim()) {
        toast.error("Enter who paid or pick a customer.");
        customerRef.current?.focus();
        return;
      }
      if (methodNeedsReference(form.method) && !form.checkNumber.trim()) {
        throw new Error(`Enter the ${methodRefLabel(form.method).toLowerCase()}.`);
      }
      if (receipt) {
        const parsedEditAmt = parseStrictAmountCents(form.amount);
        if (!parsedEditAmt.ok) {
          amountRef.current?.focus();
          throw new Error(parsedEditAmt.error);
        }
        const receiptHasLegacyTax = Boolean(
          receipt.kind === "cash-sale" && (receipt.taxRate ?? 0) > 0,
        );
        const nextTaxRate =
          isWalkInCashSale && (data.settings.taxEnabled || receiptHasLegacyTax) && form.taxOn
            ? Math.max(0, Number(form.taxRate) || 0)
            : isWalkInCashSale
              ? 0
              : (receipt.taxRate ?? 0);
        const nextAmount =
          isWalkInCashSale && nextTaxRate > 0
            ? computeTaxSplitCents(parsedEditAmt.cents, nextTaxRate, form.taxMode).totalCents
            : parsedEditAmt.cents;
        const resolvedFrom =
          form.receivedFrom.trim() || (isWalkInCashSale ? "Walk-in customer" : "");
        const nextPostDate =
          receipt.postDate && receipt.postDate !== receipt.date ? receipt.postDate : form.date;
        const isMemoOnly =
          form.date === receipt.date &&
          nextPostDate === receipt.postDate &&
          form.bankId === receipt.bankId &&
          (form.customerId || "") === (receipt.customerId || "") &&
          resolvedFrom === receipt.receivedFrom.trim() &&
          nextAmount === receipt.amount &&
          form.method === receipt.method &&
          form.checkNumber.trim() === receipt.checkNumber.trim() &&
          (!isWalkInCashSale || nextTaxRate === (receipt.taxRate ?? 0)) &&
          !restoreVoid;
        if (
          !bypassDuplicate &&
          form.checkNumber.trim() &&
          form.checkNumber.trim().toLowerCase() !== receipt.checkNumber.trim().toLowerCase()
        ) {
          const dup = detectPreSaveDuplicate(data, {
            bankId: form.bankId,
            date: form.date,
            amount: nextAmount,
            direction: "in",
            party: resolvedFrom,
            kind: receipt.kind === "payment" ? "payment" : "receipt",
            refKind: "receipt",
            refNumber: form.checkNumber.trim(),
            excludeSourceId: receipt.id,
          });
          if (dup) {
            setPendingDup({ match: dup, restoreVoid });
            return;
          }
        }
        updateReceipt(receipt.id, {
          date: form.date,
          postDate: nextPostDate,
          receivedFrom: resolvedFrom,
          customerId: form.customerId || undefined,
          amount: nextAmount,
          ...(isWalkInCashSale ? { taxRate: nextTaxRate } : {}),
          memo: form.memo,
          method: form.method,
          checkNumber: form.checkNumber.trim(),
          bankId: form.bankId,
          allowReconciled: isReconciled && isMemoOnly,
          restore: restoreVoid,
        });
        toast.success(
          restoreVoid
            ? `${docLabel} restored and saved.`
            : isReconciled
              ? "Memo saved."
              : `${docLabel} saved.`,
        );
        onClose();
        return;
      }
      const applications = Object.entries(applied)
        .map(([id, raw]) => ({ invoiceId: id, amount: parseAmountToCents(raw) || 0 }))
        .filter((row) => row.amount > 0);
      if (applications.length === 0) throw new Error("Apply this payment to at least one invoice.");
      for (const app of applications) {
        const inv = openInvoices.find((i) => i.id === app.invoiceId);
        if (inv && app.amount > inv.due) {
          throw new Error(
            `Applied amount for ${inv.number} exceeds remaining balance of ${formatMoney(inv.due, data.settings.currency)}.`,
          );
        }
      }
      if (form.amount.trim()) {
        const parsedPay = parseStrictAmountCents(form.amount);
        if (!parsedPay.ok) {
          amountRef.current?.focus();
          throw new Error(parsedPay.error);
        }
        if (appliedTotal !== parsedPay.cents) {
          throw new Error("Apply the full amount, or lower it to what the open invoices can take.");
        }
      }
      const finalTotal = payAmount > 0 ? payAmount : applications.reduce((s, a) => s + a.amount, 0);
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: form.bankId,
          date: form.date,
          amount: finalTotal,
          direction: "in",
          party: form.receivedFrom,
          kind: "payment",
          refKind: form.checkNumber.trim() ? "receipt" : undefined,
          refNumber: form.checkNumber.trim() || undefined,
        });
        if (dup) {
          setPendingDup({ match: dup, restoreVoid });
          return;
        }
      }
      applyCustomerPayments({
        date: form.date,
        bankId: form.bankId,
        memo: form.memo,
        method: form.method,
        checkNumber: form.checkNumber,
        applications,
      });
      const bankName = data.banks.find((b) => b.id === form.bankId)?.nickname ?? "bank";
      const label = cashLineTypeLabel({ kind: "payment", method: form.method });
      const refBit = form.checkNumber.trim() ? ` (#${form.checkNumber.trim()})` : "";
      toast.success(
        `${label}${refBit} — ${formatMoney(finalTotal, data.settings.currency)} deposited to ${bankName}.`,
      );
      resetForNext();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save payment.");
    }
  }

  function onFormKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement;
    if (target.closest("textarea, [data-party-list], button, [role='button'], [role='combobox']"))
      return;
    e.preventDefault();
    save();
  }

  if (receiptId && !receipt) return null;
  if (invoiceId && !seedInvoice) return null;

  return (
    <div onKeyDown={onFormKey}>
      {embedded ? (
        <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/40 px-3.5 py-2">
          <div className="min-w-0">
            <p className="text-sm font-medium">{docLabel}</p>
            <p className="text-xs text-muted-foreground">
              {receipt
                ? receipt.number
                : "Tick invoices or enter Payment. Enter posts and clears for next."}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="eyebrow">Customer balance</p>
            <Money
              amount={balance}
              currency={data.settings.currency}
              className="text-base font-medium"
            />
          </div>
        </div>
      ) : (
        <div
          data-dialog-drag
          className="dialog-header dialog-drag-handle sticky top-0 z-30 -mx-6 mb-4 flex flex-col items-center gap-1 border-b border-border/50 bg-card px-6 pt-5 pb-3 text-center sm:flex-row sm:items-start sm:justify-between sm:pr-16 sm:text-left"
        >
          <div>
            <p className="font-display text-2xl font-medium tracking-tight">{docLabel}</p>
            <p className="text-sm text-muted-foreground">
              {receipt
                ? receipt.number
                : "Customer, amount, date, ref. Tick invoices or type Payment. Enter posts and stays for the next one."}
            </p>
          </div>
          <div className="text-center sm:text-right">
            <p className="eyebrow">Customer balance</p>
            <Money
              amount={balance}
              currency={data.settings.currency}
              className="text-lg font-medium"
            />
          </div>
        </div>
      )}

      {receipt ? (
        receipt.status === "void" ? (
          <ReceiptBadge status="void" kind={receipt.kind} method={form.method} />
        ) : receipt.recon === "reconciled" ? (
          <ReconBadge recon="reconciled" />
        ) : (
          <ReconBadge recon={receipt.recon ?? "pending"} />
        )
      ) : null}
      {isReconciled ? (
        <div className="mt-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          Reconciled on a bank statement — Date, Deposit bank, Customer, Amount, Method, Reference,
          and Delete are locked. Only Memo can be edited without disturbing reconciliation; undo
          this period in Reconcile to unlock all fields.
        </div>
      ) : null}
      {isVoid ? (
        <div className="mt-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          This payment is voided. Save keeps its reversal balanced, or click Restore &amp; Save to
          re-activate it.
        </div>
      ) : null}

      <div className="txn-context mt-4">
        <Field label="Date">
          <DateInput
            disabled={isReconciled}
            value={form.date}
            tabIndex={-1}
            onChange={(date) => setForm((prev) => ({ ...prev, date }))}
          />
        </Field>
        <Field label="Deposit to">
          <BankCombo
            disabled={isReconciled}
            valueId={form.bankId}
            onChoose={(id) => setForm((prev) => ({ ...prev, bankId: id }))}
            label="Deposit to"
            placeholder="Type a bank"
          />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={isWalkInCashSale ? "Received from" : "Customer"}>
          <PartyCombo
            items={data.customers}
            disabled={isReconciled}
            valueId={customerId}
            valueName={form.receivedFrom}
            inputRef={customerRef}
            label={isWalkInCashSale ? "Received from" : "Customer"}
            placeholder={isWalkInCashSale ? "Customer or walk-in name" : "Type a customer"}
            invalid={!form.customerId && !isWalkInCashSale && Boolean(form.receivedFrom)}
            onChoose={chooseCustomer}
            onName={(receivedFrom) =>
              setForm((prev) => {
                const curCust = data.customers.find((c) => c.id === prev.customerId);
                const keepId =
                  curCust && curCust.name.trim().toLowerCase() === receivedFrom.trim().toLowerCase()
                    ? prev.customerId
                    : "";
                return { ...prev, receivedFrom, customerId: keepId };
              })
            }
            onCreate={(name) => {
              const id = newId();
              addCustomer({ ...EMPTY_CUSTOMER, id, name });
              return { id, name };
            }}
          />
        </Field>
        <Field label="Payment amount">
          <Input
            ref={amountRef}
            disabled={isReconciled || isGroupedPayment}
            value={form.amount}
            inputMode="decimal"
            autoComplete="off"
            onChange={(e) => changeAmount(e.target.value)}
          />
          {isGroupedPayment ? (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Grouped deposit across {receiptApps.length} invoices — void or delete to re-apply.
            </p>
          ) : null}
        </Field>
        <Field label={methodRefLabel(form.method)}>
          <Input
            disabled={isReconciled}
            value={form.checkNumber}
            placeholder={form.method === "card" ? "Last 4 / terminal ref" : "Check / ref no."}
            autoComplete="off"
            onChange={(e) => setForm((prev) => ({ ...prev, checkNumber: e.target.value }))}
          />
        </Field>
      </div>

      <div className="pay-methods mt-4 grid grid-cols-3 gap-1 sm:grid-cols-5">
        {PAYMENT_METHODS.map((opt) => {
          const Icon = opt.icon;
          const on = form.method === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              disabled={isReconciled}
              tabIndex={-1}
              onClick={() => setMethod(opt.value)}
              className={cn(
                "flex min-h-11 min-w-0 w-full flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-center text-xs font-medium disabled:pointer-events-none disabled:opacity-60",
                on
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-foreground hover:bg-accent",
              )}
            >
              <Icon className="size-4" />
              {opt.short}
            </button>
          );
        })}
      </div>

      {form.method === "card" ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Record-only: enter the card&apos;s last 4 digits or terminal approval reference. No live
          card charge is processed.
        </p>
      ) : null}

      {isWalkInCashSale ? (
        <div className="mt-3">
          <TaxControl
            enabled={
              Boolean(data.settings.taxEnabled) ||
              Boolean(receipt?.kind === "cash-sale" && (receipt.taxRate ?? 0) > 0)
            }
            checked={form.taxOn}
            onCheckedChange={(taxOn) => setForm((prev) => ({ ...prev, taxOn }))}
            taxRate={Number(form.taxRate) || 0}
            onTaxRateChange={(r) => setForm((prev) => ({ ...prev, taxRate: String(r) }))}
            defaultRate={data.settings.defaultTaxRate}
            mode={form.taxMode}
            onModeChange={(taxMode) => setForm((prev) => ({ ...prev, taxMode }))}
            amountCents={parseAmountToCents(form.amount) || 0}
            currency={data.settings.currency}
            label="Add tax"
            taxLabel="Tax"
            disabled={isReconciled}
          />
        </div>
      ) : null}

      <div className="mt-3">
        <Field label="Memo">
          <Input
            value={form.memo}
            placeholder="Optional memo"
            onChange={(e) => setForm((prev) => ({ ...prev, memo: e.target.value }))}
          />
        </Field>
      </div>

      {saleLines.length > 0 ? (
        <div className="mt-4 overflow-hidden rounded-xl bg-muted/50">
          <table className="w-full text-sm">
            <tbody>
              {saleLines.map((line) => (
                <tr key={line.id} className="border-b border-border/60 last:border-0">
                  <td className="px-3 py-2">{line.description}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{line.quantity}</td>
                  <td className="px-3 py-2 text-right">
                    <Money
                      amount={Math.round(line.quantity * line.unitPrice)}
                      currency={data.settings.currency}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {receipt ? (
        receiptApps.length > 1 ? (
          <div className="mt-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-2.5 text-sm">
            <p className="text-xs font-medium text-muted-foreground">
              Applied across {receiptApps.length} invoices
            </p>
            <ul className="mt-1.5 grid gap-1 text-xs">
              {receiptApps.map((app) => {
                const invNum =
                  data.invoices.find((i) => i.id === app.invoiceId)?.number ?? app.invoiceId;
                return (
                  <li key={app.invoiceId} className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{invNum}</span>
                    <Money
                      amount={app.amount}
                      currency={data.settings.currency}
                      className="tabular-nums"
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        ) : receiptApps.length === 1 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            Applied to invoice{" "}
            <strong className="font-medium text-foreground">
              {data.invoices.find((i) => i.id === receiptApps[0].invoiceId)?.number ??
                receiptApps[0].invoiceId}
            </strong>
            .
          </p>
        ) : null
      ) : customerId && openInvoices.length > 0 ? (
        <div className="mt-4">
          <p className="mb-2 text-sm font-medium">Open invoices</p>
          <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center no-print">
            <Input
              value={invQuery}
              onChange={(e) => setInvQuery(e.target.value)}
              placeholder="Search invoice"
              aria-label="Search open invoices"
              className="max-w-md"
            />
            <div className="flex w-full flex-wrap items-center justify-center gap-2 sm:ml-auto sm:w-auto sm:justify-end">
              <FilterPills
                className="mx-0"
                value={invFilter}
                onChange={setInvFilter}
                label="Invoice filter"
                options={[
                  { id: "all", label: "All" },
                  { id: "open", label: "Unapplied" },
                  { id: "applied", label: "Applied" },
                ]}
              />
              <ListViewMenu onFitAll={fitAllAlloc} onResetWidths={allocCols.resetWidths} />
            </div>
          </div>
          <div className="receive-alloc">
            <div ref={allocRef} className="list-grid">
              <table
                ref={allocCols.tableRef}
                className="text-sm"
                style={listTableStyle(allocCols.tableWidth + APPLY_COL)}
              >
                <colgroup>
                  <col style={{ width: APPLY_COL }} />
                  {(Object.keys(ALLOC_COLS) as Array<keyof typeof ALLOC_COLS>).map((id) => (
                    <col
                      key={id}
                      className={listColClass(id)}
                      style={listColWidthStyle(id, allocCols.widths[id])}
                    />
                  ))}
                </colgroup>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="col-apply col-check">
                      <span className="sr-only">Apply</span>
                    </th>
                    <SortHeader
                      compact
                      label="Date"
                      column="date"
                      sortKey={invSort.key}
                      dir={invSort.dir}
                      onToggle={invSort.toggle}
                      width={allocCols.widths.date}
                      onWidth={(n) => allocCols.setWidth("date", n)}
                      onFit={() => {
                        const table = allocRef.current?.querySelector("table");
                        if (!table) return;
                        allocCols.setWidth(
                          "date",
                          fitColumnWidth({
                            table,
                            selector: `td[data-col="date"]`,
                            header: "Date",
                          }),
                        );
                      }}
                      align={allocAligns.aligns.date ?? "center"}
                      onAlign={(a) => allocAligns.setAlign("date", a)}
                    />
                    <SortHeader
                      compact
                      label="Invoice no."
                      column="number"
                      sortKey={invSort.key}
                      dir={invSort.dir}
                      onToggle={invSort.toggle}
                      width={allocCols.widths.number}
                      onWidth={(n) => allocCols.setWidth("number", n)}
                      onFit={() => {
                        const table = allocRef.current?.querySelector("table");
                        if (!table) return;
                        allocCols.setWidth(
                          "number",
                          fitColumnWidth({
                            table,
                            selector: `td[data-col="number"]`,
                            header: "Invoice no.",
                          }),
                        );
                      }}
                      align={allocAligns.aligns.number ?? "center"}
                      onAlign={(a) => allocAligns.setAlign("number", a)}
                    />
                    <SortHeader
                      compact
                      label="Original"
                      column="orig"
                      sortKey={invSort.key}
                      dir={invSort.dir}
                      onToggle={invSort.toggle}
                      align={allocAligns.aligns.orig ?? "center"}
                      onAlign={(a) => allocAligns.setAlign("orig", a)}
                      width={allocCols.widths.orig}
                      onWidth={(n) => allocCols.setWidth("orig", n)}
                      onFit={() => {
                        const table = allocRef.current?.querySelector("table");
                        if (!table) return;
                        allocCols.setWidth(
                          "orig",
                          fitColumnWidth({
                            table,
                            selector: `td[data-col="orig"]`,
                            header: "Original",
                          }),
                        );
                      }}
                    />
                    <SortHeader
                      compact
                      label="Amt. due"
                      column="due"
                      sortKey={invSort.key}
                      dir={invSort.dir}
                      onToggle={invSort.toggle}
                      align={allocAligns.aligns.due ?? "center"}
                      onAlign={(a) => allocAligns.setAlign("due", a)}
                      width={allocCols.widths.due}
                      onWidth={(n) => allocCols.setWidth("due", n)}
                      onFit={() => {
                        const table = allocRef.current?.querySelector("table");
                        if (!table) return;
                        allocCols.setWidth(
                          "due",
                          fitColumnWidth({
                            table,
                            selector: `td[data-col="due"]`,
                            header: "Amt. due",
                          }),
                        );
                      }}
                    />
                    <SortHeader
                      compact
                      label="Payment"
                      column="payment"
                      sortKey={invSort.key}
                      dir={invSort.dir}
                      onToggle={invSort.toggle}
                      align={allocAligns.aligns.payment ?? "center"}
                      onAlign={(a) => allocAligns.setAlign("payment", a)}
                      width={allocCols.widths.payment}
                      onWidth={(n) => allocCols.setWidth("payment", n)}
                      onFit={() => {
                        const table = allocRef.current?.querySelector("table");
                        if (!table) return;
                        allocCols.setWidth(
                          "payment",
                          fitColumnWidth({
                            table,
                            selector: `td[data-col="payment"]`,
                            header: "Payment",
                          }),
                        );
                      }}
                    />
                  </tr>
                </thead>
                <tbody>
                  {invSort.sorted.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                        No invoices match.
                      </td>
                    </tr>
                  ) : (
                    invSort.sorted.map((inv, index) => {
                      const paid = parseAmountToCents(applied[inv.id] ?? "") || 0;
                      return (
                        <tr key={inv.id}>
                          <td className="col-apply col-check">
                            <ShopTick
                              checked={paid > 0}
                              onChange={() => toggleInvoice(inv.id, inv.due)}
                              label={`Apply ${inv.number}`}
                            />
                          </td>
                          <td
                            className={cn(
                              "whitespace-nowrap",
                              alignClass(allocAligns.aligns.date ?? "center"),
                            )}
                            data-col="date"
                            data-align={allocAligns.aligns.date ?? "center"}
                          >
                            {formatDate(inv.date)}
                          </td>
                          <td
                            className={cn(
                              "font-medium",
                              alignClass(allocAligns.aligns.number ?? "center"),
                            )}
                            data-col="number"
                            data-align={allocAligns.aligns.number ?? "center"}
                          >
                            {inv.number}
                          </td>
                          <td
                            className={cn(alignClass(allocAligns.aligns.orig ?? "center"))}
                            data-col="orig"
                            data-align={allocAligns.aligns.orig ?? "center"}
                          >
                            <Money amount={inv.orig} currency={data.settings.currency} />
                          </td>
                          <td
                            className={cn(alignClass(allocAligns.aligns.due ?? "center"))}
                            data-col="due"
                            data-align={allocAligns.aligns.due ?? "center"}
                          >
                            <Money amount={inv.due} currency={data.settings.currency} />
                          </td>
                          <td
                            className={cn(
                              "col-actions",
                              alignClass(allocAligns.aligns.payment ?? "center"),
                            )}
                            data-col="payment"
                            data-align={allocAligns.aligns.payment ?? "center"}
                          >
                            <Input
                              className="ml-auto h-9 min-h-9 w-28 text-right"
                              value={applied[inv.id] ?? ""}
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label={`Payment for ${inv.number}`}
                              onChange={(e) =>
                                setApplied((prev) => ({ ...prev, [inv.id]: e.target.value }))
                              }
                              autoFocus={false}
                              tabIndex={index === 0 ? 0 : undefined}
                            />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <p className="mt-2 text-right text-sm text-muted-foreground">
            Applied <Money amount={appliedTotal} currency={data.settings.currency} />
            {payAmount ? (
              <>
                {" · "}Entered <Money amount={payAmount} currency={data.settings.currency} />
              </>
            ) : null}
            {leftover > 0 ? (
              <>
                {" · "}Unapplied <Money amount={leftover} currency={data.settings.currency} />
              </>
            ) : null}
          </p>
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          {customerId
            ? "No open invoices for this customer."
            : "Choose a customer to see open invoices."}
        </p>
      )}

      <DialogFooter className="mt-6 flex-wrap gap-2">
        {onBack ? (
          <Button variant="outline" onClick={onBack}>
            Back
          </Button>
        ) : null}
        {isVoid && !isReconciled ? (
          <Button type="button" variant="outline" onClick={() => save(true)}>
            Restore &amp; Save
          </Button>
        ) : null}
        <Button onClick={() => save(false)}>
          {receipt ? (isVoid ? "Save (keep void)" : "Save") : "Process payment"}
        </Button>
        {receipt?.status === "posted" && receipt.recon !== "reconciled"
          ? receiptStatusMenuItems(receipt.status, receipt.recon ?? "pending", (next) => {
              try {
                if (next === "void") {
                  voidReceipt(receipt.id);
                  toast.success(`${capNoun} voided.`);
                  return;
                }
                const recon = next === "cleared" ? "cleared" : "pending";
                setCashRecon({
                  kind: receipt.kind === "payment" ? "payment" : "receipt",
                  sourceId: receipt.id,
                  recon,
                });
                toast.success(recon === "cleared" ? "Cleared." : "Pending.");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not update status.");
              }
            }).map((item) => (
              <Button
                key={item.label}
                variant={item.label === "Cleared" || item.label === "Pending" ? "outline" : "ghost"}
                className={item.danger ? "text-destructive" : undefined}
                onClick={item.onSelect}
              >
                {item.label === "Cleared" ? "Clear" : item.label}
              </Button>
            ))
          : null}
        {receipt ? (
          <Button
            variant="ghost"
            disabled={isReconciled}
            title={isReconciled ? "Undo reconciliation in Reconcile first" : undefined}
            onClick={() => setDeleting(true)}
          >
            Delete
          </Button>
        ) : null}
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </DialogFooter>
      <DuplicateWarningDialog
        match={pendingDup?.match ?? null}
        currency={data.settings.currency}
        onCancel={() => setPendingDup(null)}
        onConfirm={() => {
          const next = pendingDup;
          setPendingDup(null);
          if (next) save(next.restoreVoid, true);
        }}
      />
      {receipt ? (
        <ConfirmDelete
          open={deleting}
          title={`Delete this ${shortNoun}?`}
          body="Removes the ticket from the books so you can enter it again."
          onClose={() => setDeleting(false)}
          onConfirm={() => {
            try {
              removeReceipt(receipt.id);
              toast.success(`${capNoun} deleted.`);
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not delete.");
              setDeleting(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}
