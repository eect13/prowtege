import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AccountCombo } from "@/components/account-combo";
import { BankCombo } from "@/components/bank-combo";
import { ConfirmDelete } from "@/components/confirm-delete";
import { CustomerPayment } from "@/components/customer-payment";
import { DateInput } from "@/components/date-input";
import { Field } from "@/components/field";
import { PartyCombo } from "@/components/party-combo";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { parseAmountToCents } from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { billBalance, invoiceBalance } from "@/lib/finance/ledger";
import { methodLabel, methodNeedsReference, methodRefLabel, PAYMENT_METHODS } from "@/lib/finance/methods";
import { openTxn } from "@/lib/finance/open-record";
import { findDuplicateCashLine, type CashLine, type CashLineKind } from "@/lib/finance/register";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { EMPTY_CUSTOMER, EMPTY_VENDOR, type ReceiptMethod } from "@/lib/finance/types";
import { cn } from "@/lib/utils";
import {
  dupKindForIn,
  dupKindForOut,
  normalizePostTab,
  OPEN_POST_EVENT,
  POST_TABS,
  readLastPostDate,
  readLastPostTab,
  readPayeeAccount,
  rememberPayeeAccount,
  rememberPostDate,
  rememberPostTab,
  resolveInMode,
  resolveOutMode,
  tabFromCashLine,
  type OpenPostDetail,
  type PostTab,
} from "./post-types";

function notePosted(message: string, dup: CashLine | undefined) {
  if (dup) {
    toast.success(message, { description: "Same payee, amount, and date already on this bank. Both kept." });
  } else {
    toast.success(message);
  }
}

/** Register-only + Post launcher and edit sheet (3 cash tabs: Out, In, Transfer). */
export function RegisterPost({
  defaultBankId,
  edit,
  onClearEdit,
}: {
  defaultBankId?: string;
  edit?: CashLine | null;
  onClearEdit?: () => void;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [preset, setPreset] = useState<OpenPostDetail | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<OpenPostDetail | undefined>).detail ?? null;
      setPreset(detail);
      setCreateOpen(true);
    };
    window.addEventListener(OPEN_POST_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_POST_EVENT, onOpen);
  }, []);

  const open = createOpen || Boolean(edit);
  return (
    <>
      <Tip label="Post transaction (Alt+P)">
        <Button data-coach="register-post" onClick={() => setCreateOpen(true)}>
          + Post
        </Button>
      </Tip>
      <PostDialog
        open={open}
        onClose={() => {
          setCreateOpen(false);
          setPreset(null);
          onClearEdit?.();
        }}
        defaultBankId={preset?.bankId ?? defaultBankId}
        initialToBankId={preset?.toBankId}
        initialAmountCents={preset?.amountCents}
        initialMemo={preset?.memo}
        initialTab={normalizePostTab(preset)}
        initialPresetKind={preset?.kind}
        edit={edit ?? null}
      />
    </>
  );
}

const TAB_ICON: Record<PostTab, typeof ArrowUpRight> = {
  out: ArrowUpRight,
  in: ArrowDownLeft,
  transfer: ArrowLeftRight,
};

function PostDialog({
  open,
  onClose,
  defaultBankId,
  initialToBankId,
  initialAmountCents,
  initialMemo,
  initialTab,
  initialPresetKind,
  edit,
}: {
  open: boolean;
  onClose: () => void;
  defaultBankId?: string;
  initialToBankId?: string;
  initialAmountCents?: number;
  initialMemo?: string;
  initialTab?: PostTab;
  initialPresetKind?: string;
  edit: CashLine | null;
}) {
  const data = useFinanceData();
  const issueCheck = useFinanceStore((s) => s.issueCheck);
  const createCashSale = useFinanceStore((s) => s.createCashSale);
  const transferBanks = useFinanceStore((s) => s.transferBanks);
  const payBill = useFinanceStore((s) => s.payBill);
  const addDeposit = useFinanceStore((s) => s.addDeposit);
  const addExpense = useFinanceStore((s) => s.addExpense);
  const addVendor = useFinanceStore((s) => s.addVendor);
  const addCustomer = useFinanceStore((s) => s.addCustomer);
  const updateCheck = useFinanceStore((s) => s.updateCheck);
  const updateReceipt = useFinanceStore((s) => s.updateReceipt);
  const updateBillPayment = useFinanceStore((s) => s.updateBillPayment);
  const updateJournalEntry = useFinanceStore((s) => s.updateJournalEntry);
  const removeCashLines = useFinanceStore((s) => s.removeCashLines);

  const banks = data.banks.filter((b) => !b.archived);
  const expenseAccounts = data.accounts.filter((a) => a.type === "expense");
  const expenseDefault = data.accounts.find((a) => a.code === "5900") ?? expenseAccounts[0];
  const depositDefault = data.accounts.find((a) => a.code === "4000") ?? data.accounts[0];
  const fallbackBank = defaultBankId && banks.some((b) => b.id === defaultBankId) ? defaultBankId : (banks[0]?.id ?? "");

  const dateRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const payeeRef = useRef<HTMLInputElement>(null);
  const checkNumRef = useRef<HTMLInputElement>(null);
  const flashRef = useRef(0);
  const focusDateAfterSave = useRef(false);

  const [posted, setPosted] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [tab, setTab] = useState<PostTab>(readLastPostTab);
  const [inArMode, setInArMode] = useState(false);
  const [payee, setPayee] = useState("");
  const [bankId, setBankId] = useState(fallbackBank);
  const [toBankId, setToBankId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(readLastPostDate);
  const [method, setMethod] = useState<ReceiptMethod>("cash");
  const [vendorId, setVendorId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [billId, setBillId] = useState("");
  const [partyError, setPartyError] = useState(false);
  const [accountId, setAccountId] = useState(expenseDefault?.id ?? "");
  const [memo, setMemo] = useState("");
  const [checkNumber, setCheckNumber] = useState("");
  const [docNumber, setDocNumber] = useState("");

  const editing = Boolean(edit);
  const isReconciled = edit?.recon === "reconciled";
  const canDelete = Boolean(edit && edit.kind !== "opening" && edit.sourceId);

  const linkedBillPayment = useMemo(() => {
    if (!edit || edit.kind !== "bill-payment") return null;
    for (const b of data.bills) {
      const p = b.payments.find((pay) => pay.id === edit.sourceId);
      if (p) {
        const vendor = data.vendors.find((v) => v.id === b.vendorId);
        return { bill: b, payment: p, vendorName: vendor?.name ?? edit.party };
      }
    }
    return null;
  }, [edit, data.bills, data.vendors]);

  const checkRecord = useMemo(
    () => (edit?.kind === "check" ? data.checks.find((c) => c.id === edit.sourceId) : undefined),
    [edit, data.checks],
  );
  const receiptRecord = useMemo(
    () => (edit?.kind === "receipt" ? data.receipts.find((r) => r.id === edit.sourceId) : undefined),
    [edit, data.receipts],
  );
  const editIsVoided =
    Boolean(checkRecord && (checkRecord.status === "voided" || checkRecord.status === "bounced")) ||
    Boolean(receiptRecord && receiptRecord.status === "void");

  useEffect(() => {
    if (!open) setConfirmDelete(false);
  }, [open]);

  useEffect(() => {
    if (fallbackBank && !edit) setBankId(fallbackBank);
  }, [fallbackBank, edit]);

  useEffect(() => {
    if (!open) return;
    if (edit) {
      const nextTab = tabFromCashLine(edit);
      setTab(nextTab);
      setInArMode(edit.kind === "payment");
      setPayee(edit.kind === "deposit" || edit.kind === "transfer" ? "" : edit.party);
      setAmount(String((edit.payment || edit.deposit) / 100));
      setDate(edit.date);
      setMethod(edit.method ?? "cash");
      setBankId(edit.bankId);
      setMemo(edit.memo);
      setCheckNumber("");
      setDocNumber("");
      setBillId("");
      setVendorId("");
      setCustomerId("");
      setPartyError(false);

      if (edit.kind === "check") {
        const check = data.checks.find((c) => c.id === edit.sourceId);
        if (check) {
          setPayee(check.payee);
          setAmount(String(check.amount / 100));
          setDate(check.issueDate);
          setMemo(check.memo);
          setAccountId(check.accountId);
          setVendorId(check.vendorId ?? "");
          setCheckNumber(check.checkNumber);
        }
      }
      if (edit.kind === "receipt") {
        const receipt = data.receipts.find((r) => r.id === edit.sourceId);
        if (receipt) {
          setPayee(receipt.receivedFrom);
          setAmount(String(receipt.amount / 100));
          setMemo(receipt.memo);
          setCustomerId(receipt.customerId ?? "");
          setMethod(receipt.method ?? "cash");
          setDocNumber(receipt.number);
          setCheckNumber(receipt.checkNumber ?? "");
        }
      }
      if (edit.kind === "transfer" || edit.kind === "deposit" || edit.kind === "expense") {
        const journal = data.journals.find((j) => j.id === edit.sourceId);
        if (journal) {
          setMemo(journal.description);
          let from = edit.bankId;
          let to = "";
          for (const line of journal.lines) {
            const account = data.accounts.find((a) => a.id === line.accountId);
            if (!account) continue;
            if (journal.sourceType === "expense" && !account.bankId && line.debit > 0) {
              setAccountId(account.id);
              continue;
            }
            if (journal.sourceType === "deposit" && !account.bankId && line.credit > 0) {
              setAccountId(account.id);
              continue;
            }
            if (!account.bankId) continue;
            if (line.credit > 0) from = account.bankId;
            if (line.debit > 0 && journal.sourceType === "transfer") to = account.bankId;
          }
          setBankId(from);
          if (to) setToBankId(to);
        }
      }
    } else {
      const nextTab = initialTab ?? readLastPostTab();
      setTab(nextTab);
      setInArMode(initialPresetKind === "receive");
      setMethod("cash");
      setDate(readLastPostDate());
      const startBank = fallbackBank || bankId;
      if (fallbackBank) setBankId(fallbackBank);
      const preferredTo = initialToBankId && initialToBankId !== startBank && banks.some((b) => b.id === initialToBankId)
        ? initialToBankId
        : "";
      setToBankId((prev) =>
        preferredTo || (prev && prev !== startBank ? prev : (banks.find((b) => b.id !== startBank)?.id ?? "")),
      );
      setPayee("");
      setAmount(initialAmountCents && initialAmountCents > 0 ? String(initialAmountCents / 100) : "");
      setMemo(initialMemo ?? "");
      setVendorId("");
      setCustomerId("");
      setBillId("");
      setPartyError(false);
      setCheckNumber("");
      setDocNumber("");
      setAccountId(nextTab === "in" ? (depositDefault?.id ?? expenseDefault?.id ?? "") : (expenseDefault?.id ?? ""));
    }
    requestAnimationFrame(() => {
      const isPay = edit?.kind === "payment" || initialPresetKind === "receive";
      if (isPay) return;
      if (edit) amountRef.current?.focus();
      else dateRef.current?.focus();
    });
    // Hydrate once per open/edit, not on every books tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, edit?.id, initialTab, initialPresetKind]);

  const fromId = bankId || fallbackBank;
  const toId = toBankId && toBankId !== fromId ? toBankId : (banks.find((b) => b.id !== fromId)?.id ?? "");

  const openBills = useMemo(() => {
    if (!vendorId) return [];
    return data.bills
      .filter((b) => b.vendorId === vendorId && b.status !== "void" && b.status !== "paid")
      .map((b) => ({ id: b.id, number: b.number, date: b.date, due: billBalance(b) }))
      .filter((b) => b.due > 0)
      .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  }, [data.bills, vendorId]);

  const openInvoiceCount = useMemo(() => {
    if (!customerId) return 0;
    return data.invoices.filter(
      (i) => i.customerId === customerId && i.status !== "void" && i.status !== "draft" && invoiceBalance(data, i.id) > 0,
    ).length;
  }, [data, customerId]);

  useEffect(() => {
    if (billId && !openBills.some((b) => b.id === billId)) {
      setBillId("");
    }
  }, [openBills, billId]);

  function chooseTab(next: PostTab) {
    if (editing) return;
    setTab(next);
    setInArMode(false);
    setPartyError(false);
    rememberPostTab(next);
    if (next === "transfer") {
      setToBankId(banks.find((b) => b.id !== fromId)?.id ?? "");
    }
    requestAnimationFrame(() => {
      dateRef.current?.focus();
    });
  }

  function applyPayeeMemory(name: string) {
    if (editing) return;
    const savedAcct = readPayeeAccount(name);
    if (savedAcct && data.accounts.some((a) => a.id === savedAcct && !a.bankId)) {
      setAccountId(savedAcct);
    }
  }

  function chooseFrom(id: string) {
    setBankId(id);
    if (tab === "transfer" && id === toBankId) {
      setToBankId(banks.find((b) => b.id !== id)?.id ?? "");
    }
  }

  function resetLine() {
    setPayee("");
    setAmount("");
    setMemo("");
    setVendorId("");
    setCustomerId("");
    setBillId("");
    setPartyError(false);
    setCheckNumber("");
    setDocNumber("");
  }

  function finishPost(closeAfter = false) {
    if (closeAfter) {
      resetLine();
      onClose();
      return;
    }
    setPosted(true);
    window.clearTimeout(flashRef.current);
    flashRef.current = window.setTimeout(() => {
      focusDateAfterSave.current = true;
      setPosted(false);
      resetLine();
    }, 600);
  }

  useLayoutEffect(() => {
    if (!focusDateAfterSave.current || posted) return;
    focusDateAfterSave.current = false;
    dateRef.current?.focus();
  }, [posted]);

  useEffect(() => {
    return () => window.clearTimeout(flashRef.current);
  }, []);

  function post(closeAfter = false, restoreVoid = false) {
    if (posted || inArMode) return;
    const dest = fromId;
    if (!dest) {
      toast.error("Select which bank this hits.");
      return;
    }
    const cents = parseAmountToCents(amount);
    if (cents <= 0) {
      toast.error("Enter an amount.");
      amountRef.current?.focus();
      return;
    }

    try {
      if (edit) {
        if (edit.kind === "check") {
          const targetAcct = accountId || expenseDefault?.id;
          updateCheck(edit.sourceId, {
            payee: payee.trim(),
            amount: cents,
            issueDate: date,
            postDate: date,
            memo: memo.trim(),
            bankId: dest,
            accountId: targetAcct,
            checkNumber: checkNumber.trim(),
            allowReconciled: true,
            restore: restoreVoid,
          });
          if (targetAcct && payee.trim()) rememberPayeeAccount(payee, targetAcct);
          toast.success(restoreVoid ? "Check restored and saved." : "Check saved.");
        } else if (edit.kind === "receipt") {
          updateReceipt(edit.sourceId, {
            number: docNumber.trim() || undefined,
            receivedFrom: payee.trim() || edit.party,
            amount: cents,
            date,
            postDate: date,
            memo: memo.trim(),
            bankId: dest,
            method,
            checkNumber: checkNumber.trim(),
            allowReconciled: true,
            restore: restoreVoid,
          });
          toast.success(restoreVoid ? "Receipt restored and saved." : "Receipt saved.");
        } else if (edit.kind === "bill-payment" && linkedBillPayment) {
          updateBillPayment(linkedBillPayment.bill.id, linkedBillPayment.payment.id, {
            date,
            amount: cents,
            bankId: dest,
            allowReconciled: true,
          });
          toast.success("Vendor payment saved.");
        } else if (edit.kind === "transfer") {
          updateJournalEntry(edit.sourceId, {
            date,
            amount: cents,
            description: memo.trim() || edit.memo || "Transfer",
            fromBankId: dest,
            toBankId: toId,
            allowReconciled: true,
          });
          toast.success("Transfer saved.");
        } else if (edit.kind === "deposit" || edit.kind === "expense") {
          updateJournalEntry(edit.sourceId, {
            date,
            amount: cents,
            description: memo.trim() || payee.trim() || edit.party,
            bankId: dest,
            accountId: accountId || undefined,
            allowReconciled: true,
          });
          toast.success("Entry saved.");
        }
        rememberPostDate(date);
        onClose();
        return;
      }

      rememberPostTab(tab);
      rememberPostDate(date);

      if (tab === "transfer") {
        if (banks.length < 2) throw new Error("Add another bank first.");
        if (!toId || toId === dest) throw new Error("Pick a different bank to receive it.");
        const dup = findDuplicateCashLine(data, { date, bankId: dest, amount: cents, kind: "transfer" });
        const fromName = banks.find((b) => b.id === dest)?.nickname ?? "bank";
        const toName = banks.find((b) => b.id === toId)?.nickname ?? "bank";
        transferBanks({ fromId: dest, toId, date, amount: cents, memo: memo.trim() });
        notePosted(`Transferred ${fromName} → ${toName}.`, dup);
        finishPost(closeAfter);
        return;
      }

      if (tab === "out") {
        const outMode = resolveOutMode({ billId, checkNumber });
        const vendor = vendorId ? data.vendors.find((v) => v.id === vendorId) : undefined;
        const payeeName = vendor?.name ?? payee.trim();
        const dupKind: CashLineKind = dupKindForOut(outMode);
        const dup = findDuplicateCashLine(data, {
          date,
          bankId: dest,
          amount: cents,
          party: outMode === "bill-pay" ? undefined : payeeName,
          kind: dupKind,
        });

        if (outMode === "bill-pay") {
          if (!vendorId) {
            setPartyError(true);
            toast.error("Pick a vendor for this bill payment.");
            payeeRef.current?.focus();
            return;
          }
          if (!billId) throw new Error("Pick an open bill.");
          payBill({ billId, date, amount: cents, bankId: dest });
          notePosted("Vendor payment posted.", dup);
          finishPost(closeAfter);
          return;
        }

        if (!payeeName) {
          setPartyError(true);
          toast.error("Enter a payee or pick a vendor.");
          payeeRef.current?.focus();
          return;
        }

        const targetAccountId = accountId || expenseDefault?.id;
        if (!targetAccountId) throw new Error("Pick an account.");

        if (outMode === "check") {
          issueCheck({
            bankId: dest,
            payee: payeeName,
            issueDate: date,
            postDate: date,
            amount: cents,
            memo: memo.trim() || "Posted from register",
            accountId: targetAccountId,
            vendorId: vendor?.id || undefined,
            checkNumber: checkNumber.trim(),
          });
          rememberPayeeAccount(payeeName, targetAccountId);
          notePosted(`Check posted to ${banks.find((b) => b.id === dest)?.nickname ?? "bank"}.`, dup);
          finishPost(closeAfter);
          return;
        }

        addExpense({
          bankId: dest,
          date,
          amount: cents,
          accountId: targetAccountId,
          memo: memo.trim() || payeeName,
        });
        rememberPayeeAccount(payeeName, targetAccountId);
        notePosted("Expense posted.", dup);
        finishPost(closeAfter);
        return;
      }

      // tab === "in"
      const customer = customerId ? data.customers.find((c) => c.id === customerId) : undefined;
      const receivedFrom = customer?.name ?? payee.trim();
      const inMode = resolveInMode({ receivedFrom, method });
      const dupKind = dupKindForIn(inMode);
      const dup = findDuplicateCashLine(data, {
        date,
        bankId: dest,
        amount: cents,
        party: inMode === "deposit" ? undefined : receivedFrom,
        kind: dupKind,
      });

      if (inMode === "deposit") {
        addDeposit({
          bankId: dest,
          date,
          amount: cents,
          memo: memo.trim(),
        });
        notePosted(`Deposit posted to ${banks.find((b) => b.id === dest)?.nickname ?? "bank"}.`, dup);
        finishPost(closeAfter);
        return;
      }

      // cash-sale
      if (!receivedFrom) {
        setPartyError(true);
        toast.error("Enter who paid or pick a customer.");
        payeeRef.current?.focus();
        return;
      }
      if (methodNeedsReference(method) && !checkNumber.trim()) {
        toast.error(`Enter the ${methodLabel(method).toLowerCase()} reference.`);
        checkNumRef.current?.focus();
        return;
      }
      createCashSale({
        date,
        bankId: dest,
        receivedFrom,
        customerId: customer?.id || undefined,
        lines: [{ description: memo.trim() || "Cash received", quantity: 1, unitPrice: cents }],
        notes: "Posted from register",
        method,
        checkNumber: checkNumber.trim() || undefined,
      });
      notePosted(`Cash sale deposited to ${banks.find((b) => b.id === dest)?.nickname ?? "bank"}.`, dup);
      finishPost(closeAfter);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post.");
    }
  }

  const bankFieldLabel = tab === "transfer" ? "From bank" : "Bank";
  const showReceiveAr = tab === "in" && (inArMode || edit?.kind === "payment");
  const wideDialog = showReceiveAr;

  function TabBar() {
    return (
      <div
        className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-muted/70 p-1"
        role="tablist"
        aria-label="Transaction type"
      >
        {POST_TABS.map((item) => {
          const Icon = TAB_ICON[item.id];
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              title={editing ? undefined : `${item.label} (${item.hint})`}
              onClick={() => chooseTab(item.id)}
              className={cn(
                "flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all",
                active ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          className={cn(
            wideDialog ? "max-w-3xl max-h-[90dvh] overflow-y-auto" : "max-w-xl",
          )}
          onKeyDown={(e) => {
            if (!editing && e.altKey && !e.ctrlKey && !e.metaKey) {
              const idx = ["1", "2", "3"].indexOf(e.key);
              if (idx >= 0 && POST_TABS[idx]) {
                e.preventDefault();
                chooseTab(POST_TABS[idx].id);
                return;
              }
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{editing ? "Edit entry" : "Post"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "All inputs are unlocked. Edit any field below or Delete to remove this line."
                : "No-mouse entry: Tab through fields, Enter saves & resets, Ctrl+Enter saves & closes."}
            </DialogDescription>
          </DialogHeader>

          {!editing || edit?.kind !== "bill-payment" ? <TabBar /> : null}

          {isReconciled ? (
            <div className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
              Reconciled on a bank statement — saving edits resets reconciliation status to Pending and logs to Audit.
            </div>
          ) : null}

          {editIsVoided ? (
            <div className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
              This entry is voided. Save keeps its reversal balanced, or click Restore &amp; Save to make it active again.
            </div>
          ) : null}

          {tab === "in" && !editing ? (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/35 px-3 py-1.5 text-xs">
              <span className="text-muted-foreground">
                {inArMode ? "Apply customer payment to open invoices" : "Cash sale, customer check, or bank deposit"}
              </span>
              <div className="inline-flex rounded-lg bg-background p-0.5 shadow-xs">
                <button
                  type="button"
                  onClick={() => setInArMode(false)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium",
                    !inArMode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Direct In
                </button>
                <button
                  type="button"
                  onClick={() => setInArMode(true)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium",
                    inArMode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {openInvoiceCount > 0 ? `Apply to Invoices (${openInvoiceCount})` : "Receive Payment (AR)"}
                </button>
              </div>
            </div>
          ) : null}

          {showReceiveAr ? (
            <div className="mt-4">
              <CustomerPayment
                receiptId={edit?.kind === "payment" ? edit.sourceId : undefined}
                onClose={onClose}
              />
            </div>
          ) : edit?.kind === "bill-payment" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                post(true);
              }}
              className="mt-3 grid gap-3"
            >
              {linkedBillPayment ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/35 px-3 py-2 text-xs">
                  <span>
                    Bill <strong>{linkedBillPayment.bill.number}</strong> — {linkedBillPayment.vendorName}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onClose();
                      openTxn("bill", linkedBillPayment.bill.id);
                    }}
                  >
                    Open Bill
                  </Button>
                </div>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Date">
                  <DateInput inputRef={dateRef} value={date} onChange={setDate} aria-label="Date" />
                </Field>
                <Field label="Bank">
                  <BankCombo valueId={fromId} onChoose={chooseFrom} label="Bank" placeholder="Type a bank" />
                </Field>
              </div>
              <Field label="Amount">
                <Input
                  ref={amountRef}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  inputMode="decimal"
                  aria-label="Amount"
                  className="tabular-nums"
                />
              </Field>
              <DialogFooter className={cn("mt-3", canDelete && "sm:justify-between")}>
                {canDelete ? (
                  <Button
                    type="button"
                    variant="destructive"
                    className="sm:mr-auto"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </Button>
                ) : null}
                <Button type="button" variant="outline" onClick={onClose}>
                  Close
                </Button>
                <Button type="submit">Save</Button>
              </DialogFooter>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                post(false);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  post(true);
                  return;
                }
                if (e.key !== "Escape") return;
                const target = e.target as HTMLElement | null;
                if (target?.closest("[data-radix-select-content], [data-party-list], [data-date-cal]")) return;
                e.preventDefault();
                onClose();
              }}
            >
              <fieldset disabled={posted} className={cn("mt-3 min-w-0", posted && "pointer-events-none opacity-80")}>
                <div className="grid gap-3">
                  {/* Tab order step 1 & 2: Date -> Bank */}
                  {tab === "transfer" ? (
                    <>
                      <Field label="Date">
                        <DateInput inputRef={dateRef} value={date} onChange={setDate} aria-label="Date" />
                      </Field>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="From bank">
                          <BankCombo
                            valueId={fromId}
                            onChoose={chooseFrom}
                            label="From bank"
                            placeholder="From bank"
                          />
                        </Field>
                        <Field label="To bank">
                          <BankCombo
                            valueId={toId}
                            onChoose={setToBankId}
                            label="To bank"
                            placeholder="To bank"
                            excludeId={fromId}
                          />
                        </Field>
                      </div>
                      <Field label="Amount">
                        <Input
                          ref={amountRef}
                          value={amount}
                          onChange={(e) => setAmount(e.target.value)}
                          placeholder="0.00"
                          inputMode="decimal"
                          aria-label="Amount"
                          className="tabular-nums"
                        />
                      </Field>
                      <Field label="Memo">
                        <Input
                          value={memo}
                          onChange={(e) => setMemo(e.target.value)}
                          placeholder="Optional memo"
                          aria-label="Memo"
                        />
                      </Field>
                    </>
                  ) : (
                    <>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Date">
                          <DateInput
                            inputRef={dateRef}
                            value={date}
                            onChange={setDate}
                            aria-label="Date"
                          />
                        </Field>
                        <Field label={bankFieldLabel}>
                          <BankCombo
                            valueId={fromId}
                            onChoose={chooseFrom}
                            label={bankFieldLabel}
                            placeholder="Type a bank"
                          />
                        </Field>
                      </div>

                      {/* Tab order step 3 & 4: Payee / From -> Amount */}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={tab === "out" ? "Payee" : "Received from"}>
                          <PartyCombo
                            items={
                              tab === "in"
                                ? data.customers.map((c) => ({ id: c.id, name: c.name }))
                                : data.vendors.map((v) => ({ id: v.id, name: v.name }))
                            }
                            valueId={tab === "in" ? customerId : vendorId}
                            valueName={
                              tab === "in"
                                ? (data.customers.find((c) => c.id === customerId)?.name ?? payee)
                                : (data.vendors.find((v) => v.id === vendorId)?.name ?? payee)
                            }
                            inputRef={payeeRef}
                            invalid={
                              partyError &&
                              !payee.trim() &&
                              (tab === "in" ? !customerId : !vendorId)
                            }
                            label={tab === "out" ? "Payee" : "Received from"}
                            placeholder={tab === "in" ? "Optional for deposit, or customer" : "Vendor or one-time payee"}
                            onChoose={(id, name) => {
                              setPayee(name);
                              setPartyError(false);
                              if (tab === "in") {
                                setCustomerId(id);
                              } else {
                                setVendorId(id);
                                applyPayeeMemory(name);
                              }
                            }}
                            onName={(text) => {
                              setPayee(text);
                              if (text.trim()) setPartyError(false);
                              setVendorId("");
                              setCustomerId("");
                              setBillId("");
                              if (tab === "out") applyPayeeMemory(text);
                            }}
                            onCreate={(name) => {
                              const id = newId();
                              if (tab === "in") {
                                addCustomer({ ...EMPTY_CUSTOMER, id, name });
                                setCustomerId(id);
                              } else {
                                addVendor({ ...EMPTY_VENDOR, id, name });
                                setVendorId(id);
                              }
                              setPayee(name);
                              return { id, name };
                            }}
                          />
                        </Field>
                        <Field label="Amount">
                          <Input
                            ref={amountRef}
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            placeholder="0.00"
                            inputMode="decimal"
                            aria-label="Amount"
                            className="tabular-nums"
                          />
                        </Field>
                      </div>

                      {/* Contextual vendor bill selector in Out tab */}
                      {tab === "out" && vendorId && openBills.length > 0 && !editing ? (
                        <Field label="Apply to open bill (optional)">
                          <Select
                            value={billId || "__direct__"}
                            onValueChange={(v) => {
                              if (v === "__direct__") {
                                setBillId("");
                                return;
                              }
                              setBillId(v);
                              const chosen = openBills.find((b) => b.id === v);
                              if (chosen) setAmount(String(chosen.due / 100));
                            }}
                          >
                            <SelectTrigger aria-label="Apply to open bill">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__direct__">None — direct expense / check</SelectItem>
                              {openBills.map((bill) => (
                                <SelectItem key={bill.id} value={bill.id}>
                                  {bill.number} · due {(bill.due / 100).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                      ) : null}

                      {/* Tab order step 5 & 6: Ref/Check # -> Account (Out) or Method -> Ref (In) */}
                      {tab === "out" && !billId ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Check # (optional)">
                            <Input
                              ref={checkNumRef}
                              value={checkNumber}
                              onChange={(e) => setCheckNumber(e.target.value)}
                              placeholder="Blank = expense, or check #"
                              inputMode="text"
                              autoCapitalize="characters"
                              spellCheck={false}
                              aria-label="Check number"
                              className="tabular-nums"
                            />
                          </Field>
                          <Field label="Account">
                            <AccountCombo
                              valueId={accountId}
                              onChoose={(id) => setAccountId(id)}
                              type={["expense", "asset", "liability", "equity"]}
                              label="Account"
                            />
                          </Field>
                        </div>
                      ) : null}

                      {tab === "in" ? (
                        <>
                          {edit?.kind === "receipt" ? (
                            <Field label="Receipt #">
                              <Input
                                value={docNumber}
                                onChange={(e) => setDocNumber(e.target.value)}
                                aria-label="Receipt number"
                                className="tabular-nums"
                              />
                            </Field>
                          ) : null}
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="Method">
                              <div className="flex flex-wrap gap-1" role="group" aria-label="Payment method">
                                {PAYMENT_METHODS.filter((m) => m.value !== "other").map((m) => {
                                  const on = method === m.value;
                                  return (
                                    <button
                                      key={m.value}
                                      type="button"
                                      aria-pressed={on}
                                      onClick={() => {
                                        setMethod(m.value);
                                      }}
                                      className={cn(
                                        "min-h-9 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                                        on
                                          ? "border-primary bg-primary text-primary-foreground"
                                          : "border-border bg-background text-foreground hover:bg-accent",
                                      )}
                                    >
                                      {m.short}
                                    </button>
                                  );
                                })}
                              </div>
                            </Field>
                            <Field label={method === "check" ? "Check #" : methodRefLabel(method)}>
                              <Input
                                ref={checkNumRef}
                                value={checkNumber}
                                onChange={(e) => setCheckNumber(e.target.value)}
                                placeholder={
                                  methodNeedsReference(method)
                                    ? "Required reference"
                                    : "Optional ref"
                                }
                                inputMode="text"
                                autoCapitalize="characters"
                                spellCheck={false}
                                aria-label={method === "check" ? "Check number" : methodRefLabel(method)}
                                className="tabular-nums"
                              />
                            </Field>
                          </div>

                          {edit?.kind === "deposit" ? (
                            <Field label="Offset account">
                              <AccountCombo
                                valueId={accountId}
                                onChoose={(id) => setAccountId(id)}
                                type={["income", "equity", "liability", "asset", "expense"]}
                                label="Offset account"
                              />
                            </Field>
                          ) : null}
                        </>
                      ) : null}

                      {/* Tab order step 7: Memo */}
                      <Field label="Memo">
                        <Input
                          value={memo}
                          onChange={(e) => setMemo(e.target.value)}
                          placeholder="Optional memo"
                          aria-label="Memo"
                        />
                      </Field>
                    </>
                  )}
                </div>
              </fieldset>

              <DialogFooter className={cn("mt-5 flex-wrap gap-2", canDelete && "sm:justify-between")}>
                {canDelete ? (
                  <Button
                    type="button"
                    variant="destructive"
                    className="sm:mr-auto"
                    disabled={posted}
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </Button>
                ) : null}
                <Button type="button" variant="outline" onClick={onClose} disabled={posted}>
                  Close
                </Button>
                {editing ? (
                  <>
                    {editIsVoided ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={posted}
                        onClick={() => post(true, true)}
                      >
                        Restore &amp; Save
                      </Button>
                    ) : null}
                    <Button
                      type="submit"
                      disabled={posted}
                      className={posted ? "bg-credit text-primary-foreground hover:bg-credit" : undefined}
                    >
                      {posted ? "Saved" : editIsVoided ? "Save (keep void)" : "Save"}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" variant="outline" onClick={() => post(true)} disabled={posted}>
                      Save &amp; Close
                    </Button>
                    <Button
                      type="submit"
                      disabled={posted}
                      className={posted ? "bg-credit text-primary-foreground hover:bg-credit" : undefined}
                    >
                      {posted ? "Saved" : "Save & New"}
                    </Button>
                  </>
                )}
              </DialogFooter>
              {!editing ? (
                <p className="mt-2 hidden text-right text-[11px] text-muted-foreground sm:block">
                  Tab auto-picks highlighted match · Enter Save &amp; New · Ctrl+Enter Save &amp; Close · Alt+1–3 Tab · +/- Date
                </p>
              ) : null}
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDelete
        open={confirmDelete}
        title="Delete this entry?"
        body="Permanently removes this line from the books."
        confirmLabel="Delete"
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          if (!edit?.sourceId) {
            setConfirmDelete(false);
            return;
          }
          try {
            removeCashLines([{ kind: edit.kind, sourceId: edit.sourceId }]);
            toast.success("Entry deleted.");
            setConfirmDelete(false);
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setConfirmDelete(false);
          }
        }}
      />
    </>
  );
}
