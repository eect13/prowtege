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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { computeTaxSplitCents, TaxControl, type TaxMode } from "@/components/tax-control";
import { formatMoney, parseAmountToCents, parseStrictAmountCents } from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { billBalance, invoiceBalance } from "@/lib/finance/ledger";
import {
  methodLabel,
  methodNeedsReference,
  methodRefLabel,
  PAYMENT_METHODS,
} from "@/lib/finance/methods";
import { openTxn } from "@/lib/finance/open-record";
import {
  cashLineTypeLabel,
  detectPreSaveDuplicate,
  nextUnusedCheckNumber,
  type CashLine,
  type DuplicateMatch,
} from "@/lib/finance/register";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { EMPTY_CUSTOMER, EMPTY_VENDOR, type ReceiptMethod } from "@/lib/finance/types";
import { cn } from "@/lib/utils";
import {
  dupKindForIn,
  dupKindForOut,
  normalizePostTab,
  POST_TABS,
  readLastPostDate,
  readLastPostTab,
  readPayeeAccount,
  rememberPayeeAccount,
  rememberPostDate,
  rememberPostTab,
  resolveInMode,
  resolveOutMode,
  subscribePostOpen,
  tabFromCashLine,
  type OpenPostDetail,
  type OutMode,
  type PostTab,
} from "./post-types";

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
    return subscribePostOpen((detail) => {
      setPreset(detail);
      setCreateOpen(true);
    });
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
  const defaultNonSkBank = banks.find((b) => !b.isSafekeeping) ?? banks[0];
  const fallbackBank =
    defaultBankId && banks.some((b) => b.id === defaultBankId)
      ? defaultBankId
      : (defaultNonSkBank?.id ?? "");

  const dateRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const payeeRef = useRef<HTMLInputElement>(null);
  const checkNumRef = useRef<HTMLInputElement>(null);
  const flashRef = useRef(0);
  const focusDateAfterSave = useRef(false);

  const [posted, setPosted] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingDup, setPendingDup] = useState<{
    match: DuplicateMatch;
    closeAfter: boolean;
    restoreVoid: boolean;
  } | null>(null);

  const [tab, setTab] = useState<PostTab>(readLastPostTab);
  const [outMode, setOutMode] = useState<OutMode>("expense");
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
  const [errors, setErrors] = useState<{
    date?: string;
    bank?: string;
    toBank?: string;
    amount?: string;
    payee?: string;
    ref?: string;
    bill?: string;
  }>({});
  const [accountId, setAccountId] = useState(expenseDefault?.id ?? "");
  const [memo, setMemo] = useState("");
  const [checkNumber, setCheckNumber] = useState("");
  const [docNumber, setDocNumber] = useState("");
  const [includeTax, setIncludeTax] = useState(false);
  const [saleTaxRate, setSaleTaxRate] = useState(() => String(data.settings.defaultTaxRate || 0));
  const [taxMode, setTaxMode] = useState<TaxMode>("exclusive");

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
    () =>
      edit?.kind === "receipt" ? data.receipts.find((r) => r.id === edit.sourceId) : undefined,
    [edit, data.receipts],
  );
  const journalRecord = useMemo(
    () =>
      edit && (edit.kind === "transfer" || edit.kind === "deposit" || edit.kind === "expense")
        ? data.journals.find((j) => j.id === edit.sourceId)
        : undefined,
    [edit, data.journals],
  );
  const inputVatAcctId = useMemo(
    () => data.accounts.find((a) => a.code === "1300")?.id,
    [data.accounts],
  );
  const isTaxedExpenseJournal = Boolean(
    journalRecord?.sourceType === "expense" &&
    ((journalRecord.taxRate ?? 0) > 0 ||
      (inputVatAcctId && journalRecord.lines.some((l) => l.accountId === inputVatAcctId))),
  );
  const isMultiLineJournal = Boolean(
    journalRecord && journalRecord.lines.length > 2 && !isTaxedExpenseJournal,
  );
  const isPayrollCheck = Boolean(checkRecord?.employeeId);
  const editIsVoided =
    Boolean(checkRecord && (checkRecord.status === "voided" || checkRecord.status === "bounced")) ||
    Boolean(receiptRecord && receiptRecord.status === "void");

  useEffect(() => {
    if (!open) {
      setConfirmDelete(false);
      setPendingDup(null);
      setErrors({});
    }
  }, [open]);

  useEffect(() => {
    if (fallbackBank && !edit) setBankId(fallbackBank);
  }, [fallbackBank, edit]);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setPendingDup(null);
    if (edit) {
      const nextTab = tabFromCashLine(edit);
      setTab(nextTab);
      setOutMode(
        edit.kind === "check" ? "check" : edit.kind === "bill-payment" ? "bill-pay" : "expense",
      );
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
          const chkRate = check.taxRate ?? 0;
          setIncludeTax(chkRate > 0);
          setSaleTaxRate(String(chkRate > 0 ? chkRate : data.settings.defaultTaxRate || 0));
          setTaxMode("inclusive");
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
          const rcpRate = receipt.kind === "cash-sale" ? (receipt.taxRate ?? 0) : 0;
          setIncludeTax(rcpRate > 0);
          setSaleTaxRate(String(rcpRate > 0 ? rcpRate : data.settings.defaultTaxRate || 0));
          setTaxMode("inclusive");
        }
      }
      if (edit.kind === "bill-payment") {
        setIncludeTax(false);
        setTaxMode("exclusive");
        const payJournal = data.bills
          .flatMap((b) => b.payments)
          .find((p) => p.id === edit.sourceId)?.journalId;
        const pj = payJournal ? data.journals.find((j) => j.id === payJournal) : undefined;
        const pjMemo = pj?.lines.find((l) => l.memo)?.memo ?? edit.memo ?? "";
        setMemo(pjMemo);
      }
      if (edit.kind === "transfer" || edit.kind === "deposit" || edit.kind === "expense") {
        const journal = data.journals.find((j) => j.id === edit.sourceId);
        if (journal) {
          const bankLine = journal.lines.find(
            (l) => l.accountId && data.banks.some((b) => b.accountId === l.accountId),
          );
          const lineMemo = bankLine?.memo ?? edit.memo ?? "";
          if (edit.kind === "transfer") {
            setPayee("");
            setMemo(lineMemo || journal.description);
            setIncludeTax(false);
            setTaxMode("exclusive");
          } else if (edit.kind === "deposit") {
            setPayee(
              journal.description && !journal.description.startsWith("Deposit — ")
                ? journal.description
                : "",
            );
            setMemo(lineMemo);
            setIncludeTax(false);
            setTaxMode("exclusive");
          } else {
            setPayee(journal.description);
            setMemo(lineMemo);
            const expRate = journal.taxRate ?? 0;
            setIncludeTax(expRate > 0);
            setSaleTaxRate(String(expRate > 0 ? expRate : data.settings.defaultTaxRate || 0));
            setTaxMode("inclusive");
          }
          const bankAccts = new Set(data.banks.map((b) => b.accountId));
          let bankNet = 0;
          for (const l of journal.lines) {
            if (bankAccts.has(l.accountId)) bankNet += l.debit - l.credit;
          }
          const debitSum = journal.lines.reduce((s, l) => s + l.debit, 0);
          const displayCents =
            journal.sourceType !== "transfer" && bankNet !== 0 ? Math.abs(bankNet) : debitSum;
          setAmount(String(displayCents / 100));
          let from = edit.bankId;
          let to = "";
          for (const line of journal.lines) {
            const account = data.accounts.find((a) => a.id === line.accountId);
            if (!account) continue;
            if (
              journal.sourceType === "expense" &&
              !account.bankId &&
              line.debit > 0 &&
              account.id !== inputVatAcctId
            ) {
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
      setOutMode(
        initialPresetKind === "check"
          ? "check"
          : initialPresetKind === "vendor-pay" || initialPresetKind === "bill-payment"
            ? "bill-pay"
            : "expense",
      );
      setInArMode(initialPresetKind === "receive");
      setMethod("cash");
      setDate(readLastPostDate());
      const startBank = fallbackBank || bankId;
      if (fallbackBank) setBankId(fallbackBank);
      const preferredTo =
        initialToBankId &&
        initialToBankId !== startBank &&
        banks.some((b) => b.id === initialToBankId)
          ? initialToBankId
          : "";
      setToBankId(
        (prev) =>
          preferredTo ||
          (prev && prev !== startBank ? prev : (banks.find((b) => b.id !== startBank)?.id ?? "")),
      );
      setPayee("");
      setAmount(
        initialAmountCents && initialAmountCents > 0 ? String(initialAmountCents / 100) : "",
      );
      setMemo(initialMemo ?? "");
      setVendorId("");
      setCustomerId("");
      setBillId("");
      setPartyError(false);
      setCheckNumber("");
      setDocNumber("");
      setIncludeTax(false);
      setSaleTaxRate(String(data.settings.defaultTaxRate || 0));
      setTaxMode("exclusive");
      setAccountId(
        nextTab === "in"
          ? (depositDefault?.id ?? expenseDefault?.id ?? "")
          : (expenseDefault?.id ?? ""),
      );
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
  const toId =
    toBankId && toBankId !== fromId ? toBankId : (banks.find((b) => b.id !== fromId)?.id ?? "");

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
      (i) =>
        i.customerId === customerId &&
        i.status !== "void" &&
        i.status !== "draft" &&
        invoiceBalance(data, i.id) > 0,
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
    setErrors({});
    setPendingDup(null);
    rememberPostTab(next);
    if (next === "transfer") {
      setToBankId(banks.find((b) => b.id !== fromId)?.id ?? "");
    }
    if (next === "in") {
      setAccountId(depositDefault?.id ?? expenseDefault?.id ?? "");
    } else if (next === "out") {
      setAccountId(expenseDefault?.id ?? "");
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
    setErrors((prev) => ({ ...prev, bank: undefined, toBank: undefined }));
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
    setErrors({});
    setPendingDup(null);
    setCheckNumber("");
    setDocNumber("");
    setIncludeTax(false);
    setSaleTaxRate(String(data.settings.defaultTaxRate || 0));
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

  function post(closeAfter = false, restoreVoid = false, bypassDuplicate = false) {
    if (posted || inArMode) return;
    const nextErrors: typeof errors = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextErrors.date = "Pick a valid date (MM/DD/YYYY).";
    }
    const dest = fromId;
    if (!dest) {
      nextErrors.bank = "Select which bank this hits.";
    }
    const parsedAmt = parseStrictAmountCents(amount);
    if (!parsedAmt.ok) {
      nextErrors.amount = parsedAmt.error;
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.date) dateRef.current?.focus();
      else if (nextErrors.amount) amountRef.current?.focus();
      toast.error(
        nextErrors.date || nextErrors.bank || nextErrors.amount || "Check required fields.",
      );
      return;
    }

    const cents = parsedAmt.ok ? parsedAmt.cents : 0;
    const destBankName = banks.find((b) => b.id === dest)?.nickname ?? "bank";
    const cur = data.settings.currency;
    const formattedCents = formatMoney(cents, cur);

    try {
      if (edit) {
        if (edit.kind === "check") {
          if (!payee.trim()) {
            setPartyError(true);
            setErrors({ payee: "Enter a payee or pick a vendor." });
            toast.error("Enter a payee or pick a vendor.");
            payeeRef.current?.focus();
            return;
          }
          const nextNum = checkNumber.trim() || checkRecord?.checkNumber || "";
          if (
            !bypassDuplicate &&
            nextNum &&
            nextNum.toLowerCase() !== (checkRecord?.checkNumber ?? "").trim().toLowerCase()
          ) {
            const dup = detectPreSaveDuplicate(data, {
              bankId: dest,
              date,
              amount: cents,
              direction: "out",
              party: payee.trim(),
              kind: "check",
              refKind: "check",
              refNumber: nextNum,
              excludeSourceId: edit.sourceId,
            });
            if (dup) {
              setPendingDup({ match: dup, closeAfter, restoreVoid });
              return;
            }
          }
          const targetAcct = accountId || expenseDefault?.id;
          const checkHasLegacyTax = (checkRecord?.taxRate ?? 0) > 0;
          const nextTaxRate =
            !isPayrollCheck && (data.settings.taxEnabled || checkHasLegacyTax) && includeTax
              ? Math.max(0, Number(saleTaxRate) || 0)
              : 0;
          const nextCheckTotal = computeTaxSplitCents(cents, nextTaxRate, taxMode).totalCents;
          const nextPostDate =
            checkRecord && checkRecord.postDate && checkRecord.postDate !== checkRecord.issueDate
              ? checkRecord.postDate
              : date;
          const isMemoOnly = Boolean(
            checkRecord &&
            !restoreVoid &&
            payee.trim() === checkRecord.payee.trim() &&
            nextCheckTotal === checkRecord.amount &&
            date === checkRecord.issueDate &&
            nextPostDate === checkRecord.postDate &&
            dest === checkRecord.bankId &&
            (targetAcct ?? "") === checkRecord.accountId &&
            nextNum === checkRecord.checkNumber.trim() &&
            nextTaxRate === (checkRecord.taxRate ?? 0),
          );
          const nextVendorId = vendorId
            ? vendorId
            : payee.trim() === (checkRecord?.payee ?? "").trim()
              ? (checkRecord?.vendorId ?? "")
              : "";
          updateCheck(edit.sourceId, {
            payee: payee.trim(),
            vendorId: nextVendorId,
            amount: nextCheckTotal,
            issueDate: date,
            postDate: nextPostDate,
            memo: memo.trim(),
            bankId: dest,
            accountId: targetAcct,
            checkNumber: nextNum,
            ...(!isPayrollCheck ? { taxRate: nextTaxRate } : {}),
            allowReconciled: isReconciled && isMemoOnly,
            restore: restoreVoid,
          });
          const formattedCheckTotal = formatMoney(nextCheckTotal, cur);
          if (targetAcct && payee.trim() && !isReconciled) rememberPayeeAccount(payee, targetAcct);
          toast.success(
            restoreVoid
              ? `Check #${nextNum} restored — ${formattedCheckTotal} from ${destBankName}.`
              : isReconciled
                ? "Memo saved."
                : `Check #${nextNum} saved — ${formattedCheckTotal} from ${destBankName}.`,
          );
        } else if (edit.kind === "receipt") {
          const nextPostDate =
            receiptRecord && receiptRecord.postDate && receiptRecord.postDate !== receiptRecord.date
              ? receiptRecord.postDate
              : date;
          const nextNumber = docNumber.trim() || receiptRecord?.number;
          const isCashSaleRec = receiptRecord?.kind === "cash-sale";
          const nextFrom = (
            payee.trim() ||
            edit.party ||
            (isCashSaleRec ? "Walk-in customer" : "")
          ).trim();
          const rcpHasLegacyTax = isCashSaleRec && (receiptRecord?.taxRate ?? 0) > 0;
          const nextTaxRate =
            isCashSaleRec && (data.settings.taxEnabled || rcpHasLegacyTax) && includeTax
              ? Math.max(0, Number(saleTaxRate) || 0)
              : isCashSaleRec
                ? 0
                : (receiptRecord?.taxRate ?? 0);
          const nextGrossCents =
            isCashSaleRec && nextTaxRate > 0
              ? computeTaxSplitCents(cents, nextTaxRate, taxMode).totalCents
              : cents;
          const isMemoOnly = Boolean(
            receiptRecord &&
            !restoreVoid &&
            (nextNumber ?? "") === receiptRecord.number &&
            nextFrom === receiptRecord.receivedFrom.trim() &&
            nextGrossCents === receiptRecord.amount &&
            date === receiptRecord.date &&
            nextPostDate === receiptRecord.postDate &&
            dest === receiptRecord.bankId &&
            method === receiptRecord.method &&
            checkNumber.trim() === receiptRecord.checkNumber.trim() &&
            (!isCashSaleRec || nextTaxRate === (receiptRecord.taxRate ?? 0)),
          );
          updateReceipt(edit.sourceId, {
            number: nextNumber,
            receivedFrom: nextFrom,
            customerId:
              customerId ||
              (nextFrom === (receiptRecord?.receivedFrom ?? "").trim()
                ? receiptRecord?.customerId
                : undefined),
            amount: nextGrossCents,
            date,
            postDate: nextPostDate,
            memo: memo.trim(),
            bankId: dest,
            method,
            checkNumber: checkNumber.trim(),
            ...(isCashSaleRec ? { taxRate: nextTaxRate } : {}),
            allowReconciled: isReconciled && isMemoOnly,
            restore: restoreVoid,
          });
          const label = cashLineTypeLabel({ kind: "receipt", method });
          const formattedGross = formatMoney(nextGrossCents, cur);
          toast.success(
            restoreVoid
              ? `${label} restored — ${formattedGross} to ${destBankName}.`
              : isReconciled
                ? "Memo saved."
                : `${label} saved — ${formattedGross} to ${destBankName}.`,
          );
        } else if (edit.kind === "bill-payment" && linkedBillPayment) {
          const isMemoOnly = Boolean(
            date === linkedBillPayment.payment.date &&
            cents === linkedBillPayment.payment.amount &&
            dest === linkedBillPayment.payment.bankId,
          );
          updateBillPayment(linkedBillPayment.bill.id, linkedBillPayment.payment.id, {
            date,
            amount: cents,
            bankId: dest,
            memo: memo.trim(),
            allowReconciled: isReconciled && isMemoOnly,
          });
          toast.success(
            isReconciled
              ? "Memo saved."
              : `Vendor payment saved — ${formattedCents} from ${destBankName}.`,
          );
        } else if (edit.kind === "transfer") {
          const origAmt = journalRecord
            ? journalRecord.lines.reduce((s, l) => s + l.debit, 0)
            : cents;
          let origFrom = edit.bankId;
          let origTo = "";
          if (journalRecord) {
            for (const l of journalRecord.lines) {
              const b = data.banks.find((bk) => bk.accountId === l.accountId);
              if (!b) continue;
              if (l.credit > 0) origFrom = b.id;
              if (l.debit > 0) origTo = b.id;
            }
          }
          const isMemoOnly = Boolean(
            journalRecord &&
            date === journalRecord.date &&
            cents === origAmt &&
            dest === origFrom &&
            toId === origTo,
          );
          const toName = banks.find((b) => b.id === toId)?.nickname ?? "bank";
          const banksChanged = dest !== origFrom || toId !== origTo;
          const nextDesc =
            memo.trim() ||
            (!banksChanged && edit.party ? edit.party : `Transfer ${destBankName} → ${toName}`);
          updateJournalEntry(edit.sourceId, {
            date,
            ...(isReconciled && isMemoOnly
              ? { memo: memo.trim() }
              : {
                  amount: cents,
                  description: nextDesc,
                  memo: memo.trim(),
                  fromBankId: dest,
                  toBankId: toId,
                }),
            allowReconciled: isReconciled && isMemoOnly,
          });
          toast.success(
            isReconciled
              ? "Memo saved."
              : `Transfer saved — ${formattedCents} (${destBankName} → ${toName}).`,
          );
        } else if (edit.kind === "deposit" || edit.kind === "expense") {
          const bankAccts = new Set(data.banks.map((b) => b.accountId));
          const origBankNet = journalRecord
            ? journalRecord.lines.reduce(
                (s, l) => (bankAccts.has(l.accountId) ? s + l.debit - l.credit : s),
                0,
              )
            : 0;
          const origDebitSum = journalRecord
            ? journalRecord.lines.reduce((s, l) => s + l.debit, 0)
            : cents;
          const origDisplay = origBankNet !== 0 ? Math.abs(origBankNet) : origDebitSum;
          const origOffsetAcct =
            journalRecord?.lines.find(
              (l) => !bankAccts.has(l.accountId) && l.accountId !== inputVatAcctId,
            )?.accountId ?? "";
          const nextDesc =
            edit.kind === "deposit"
              ? payee.trim() || `Deposit — ${destBankName}`
              : payee.trim() || edit.party || `Expense — ${destBankName}`;
          const expHasLegacyTax = Boolean(isTaxedExpenseJournal);
          const nextExpTaxRate =
            edit.kind === "expense" &&
            !isMultiLineJournal &&
            (data.settings.taxEnabled || expHasLegacyTax) &&
            includeTax
              ? Math.max(0, Number(saleTaxRate) || 0)
              : 0;
          const nextJournalAmt =
            edit.kind === "expense" && !isMultiLineJournal && nextExpTaxRate > 0
              ? computeTaxSplitCents(cents, nextExpTaxRate, taxMode).totalCents
              : cents;
          const isMemoOnly = Boolean(
            journalRecord &&
            date === journalRecord.date &&
            (isMultiLineJournal || nextJournalAmt === origDisplay) &&
            dest === edit.bankId &&
            (isMultiLineJournal || (accountId || "") === origOffsetAcct) &&
            (edit.kind !== "expense" || nextExpTaxRate === (journalRecord.taxRate ?? 0)) &&
            (isReconciled || nextDesc === journalRecord.description),
          );
          updateJournalEntry(edit.sourceId, {
            date,
            ...(isReconciled && isMemoOnly
              ? { memo: memo.trim() }
              : {
                  ...(isMultiLineJournal
                    ? {}
                    : { amount: nextJournalAmt, accountId: accountId || undefined }),
                  ...(edit.kind === "expense" && !isMultiLineJournal
                    ? { taxRate: nextExpTaxRate }
                    : {}),
                  description: nextDesc,
                  memo: memo.trim(),
                  bankId: dest,
                }),
            allowReconciled: isReconciled && isMemoOnly,
          });
          const formattedJournalAmt = formatMoney(nextJournalAmt, cur);
          toast.success(
            isReconciled
              ? "Memo saved."
              : `${edit.kind === "deposit" ? "Deposit" : "Expense"} saved — ${formattedJournalAmt} (${destBankName}).`,
          );
        }
        rememberPostDate(date);
        onClose();
        return;
      }

      rememberPostTab(tab);
      rememberPostDate(date);

      if (tab === "transfer") {
        if (banks.length < 2) {
          setErrors({ toBank: "Add another bank first." });
          throw new Error("Add another bank first.");
        }
        if (!toId || toId === dest) {
          setErrors({ toBank: "Pick a different bank to receive it." });
          throw new Error("Pick a different bank to receive it.");
        }
        const fromName = destBankName;
        const toName = banks.find((b) => b.id === toId)?.nickname ?? "bank";
        if (!bypassDuplicate) {
          const dup = detectPreSaveDuplicate(data, {
            bankId: dest,
            date,
            amount: cents,
            direction: "out",
            kind: "transfer",
          });
          if (dup) {
            setPendingDup({ match: dup, closeAfter, restoreVoid });
            return;
          }
        }
        transferBanks({ fromId: dest, toId, date, amount: cents, memo: memo.trim() });
        toast.success(`Transfer — ${formattedCents} moved from ${fromName} to ${toName}.`);
        finishPost(closeAfter);
        return;
      }

      if (tab === "out") {
        const resolvedOut = resolveOutMode({
          billId,
          checkNumber,
          forceCheck: outMode === "check",
        });
        const vendor = vendorId ? data.vendors.find((v) => v.id === vendorId) : undefined;
        const payeeName = vendor?.name ?? payee.trim();

        if (resolvedOut === "bill-pay") {
          if (!vendorId) {
            setPartyError(true);
            setErrors({ payee: "Pick a vendor with an open bill." });
            toast.error("Pick a vendor for this bill payment.");
            payeeRef.current?.focus();
            return;
          }
          if (!billId) {
            setErrors({ bill: "Pick an open bill to pay." });
            throw new Error("Pick an open bill.");
          }
          const chosenBill = openBills.find((b) => b.id === billId);
          if (chosenBill && cents > chosenBill.due) {
            const msg = `Payment exceeds remaining bill balance of ${formatMoney(chosenBill.due, cur)}.`;
            setErrors({ amount: msg });
            amountRef.current?.focus();
            throw new Error(msg);
          }
          if (!bypassDuplicate) {
            const dup = detectPreSaveDuplicate(data, {
              bankId: dest,
              date,
              amount: cents,
              direction: "out",
              kind: "bill-payment",
              party: vendor?.name,
            });
            if (dup) {
              setPendingDup({ match: dup, closeAfter, restoreVoid });
              return;
            }
          }
          payBill({ billId, date, amount: cents, bankId: dest });
          const remaining = Math.max(0, (chosenBill?.due ?? cents) - cents);
          const remMoney = formatMoney(remaining, cur);
          toast.success(
            remaining === 0
              ? `Bill ${chosenBill?.number ?? ""} paid in full — ${formattedCents} from ${destBankName} to ${payeeName}.`
              : `Partial bill payment — ${formattedCents} from ${destBankName} to ${payeeName} (${remMoney} remaining).`,
          );
          finishPost(closeAfter);
          return;
        }

        if (!payeeName) {
          setPartyError(true);
          setErrors({ payee: "Enter a payee or pick a vendor." });
          toast.error("Enter a payee or pick a vendor.");
          payeeRef.current?.focus();
          return;
        }

        const targetAccountId = accountId || expenseDefault?.id;
        if (!targetAccountId) throw new Error("Pick an account.");

        const outTaxRate =
          data.settings.taxEnabled && includeTax ? Math.max(0, Number(saleTaxRate) || 0) : 0;
        const outTotalCents = computeTaxSplitCents(cents, outTaxRate, taxMode).totalCents;
        const formattedOutTotal = formatMoney(outTotalCents, cur);

        if (resolvedOut === "check") {
          const effectiveCheckNum = checkNumber.trim() || nextUnusedCheckNumber(data, dest);
          if (!bypassDuplicate) {
            const dup = detectPreSaveDuplicate(data, {
              bankId: dest,
              date,
              amount: outTotalCents,
              direction: "out",
              party: payeeName,
              kind: "check",
              refKind: "check",
              refNumber: effectiveCheckNum,
            });
            if (dup) {
              setPendingDup({ match: dup, closeAfter, restoreVoid });
              return;
            }
          }
          issueCheck({
            bankId: dest,
            payee: payeeName,
            issueDate: date,
            postDate: date,
            amount: outTotalCents,
            memo: memo.trim() || "Posted from register",
            accountId: targetAccountId,
            vendorId: vendor?.id || undefined,
            checkNumber: effectiveCheckNum,
            ...(outTaxRate > 0 ? { taxRate: outTaxRate } : {}),
          });
          rememberPayeeAccount(payeeName, targetAccountId);
          toast.success(
            `Check #${effectiveCheckNum} — ${formattedOutTotal} drawn from ${destBankName} to ${payeeName}.`,
          );
          finishPost(closeAfter);
          return;
        }

        if (!bypassDuplicate) {
          const dup = detectPreSaveDuplicate(data, {
            bankId: dest,
            date,
            amount: outTotalCents,
            direction: "out",
            party: payeeName,
            kind: dupKindForOut("expense"),
          });
          if (dup) {
            setPendingDup({ match: dup, closeAfter, restoreVoid });
            return;
          }
        }
        addExpense({
          bankId: dest,
          date,
          amount: outTotalCents,
          accountId: targetAccountId,
          vendorId: vendorId || undefined,
          description: payeeName,
          memo: memo.trim(),
          ...(outTaxRate > 0 ? { taxRate: outTaxRate } : {}),
        });
        rememberPayeeAccount(payeeName, targetAccountId);
        toast.success(`Expense — ${formattedOutTotal} paid from ${destBankName} to ${payeeName}.`);
        finishPost(closeAfter);
        return;
      }

      // tab === "in"
      const customer = customerId ? data.customers.find((c) => c.id === customerId) : undefined;
      const receivedFrom = customer?.name ?? payee.trim();
      const saleTaxPct =
        data.settings.taxEnabled && includeTax ? Math.max(0, Number(saleTaxRate) || 0) : 0;
      const inMode = saleTaxPct > 0 ? "cash-sale" : resolveInMode({ receivedFrom, method });
      const { totalCents: finalInAmount } =
        inMode === "deposit"
          ? { totalCents: cents }
          : computeTaxSplitCents(cents, saleTaxPct, taxMode);
      const formattedFinal = formatMoney(finalInAmount, cur);

      if (inMode === "deposit") {
        if (!bypassDuplicate) {
          const dup = detectPreSaveDuplicate(data, {
            bankId: dest,
            date,
            amount: cents,
            direction: "in",
            kind: dupKindForIn("deposit"),
            party: receivedFrom || undefined,
          });
          if (dup) {
            setPendingDup({ match: dup, closeAfter, restoreVoid });
            return;
          }
        }
        addDeposit({
          bankId: dest,
          date,
          amount: cents,
          accountId: accountId || depositDefault?.id,
          description: receivedFrom || undefined,
          memo: memo.trim(),
        });
        toast.success(`Deposit — ${formattedCents} to ${destBankName}.`);
        finishPost(closeAfter);
        return;
      }

      // Direct In receipt (Cash / Check / Card / e-Check sale, named or walk-in)
      const resolvedPayer = receivedFrom || "Walk-in customer";
      if (methodNeedsReference(method) && !checkNumber.trim()) {
        const msg = `Enter the ${methodLabel(method).toLowerCase()} reference.`;
        setErrors({ ref: msg });
        toast.error(msg);
        checkNumRef.current?.focus();
        return;
      }
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: dest,
          date,
          amount: finalInAmount,
          direction: "in",
          party: resolvedPayer,
          kind: dupKindForIn("cash-sale"),
          refKind: checkNumber.trim() ? "receipt" : undefined,
          refNumber: checkNumber.trim() || undefined,
        });
        if (dup) {
          setPendingDup({ match: dup, closeAfter, restoreVoid });
          return;
        }
      }
      const defaultLineDesc =
        method === "check"
          ? "Check received"
          : method === "card"
            ? "Card sale"
            : method === "echeck"
              ? "e-Check received"
              : method === "other"
                ? "Payment received"
                : "Cash received";
      createCashSale({
        date,
        bankId: dest,
        receivedFrom: resolvedPayer,
        customerId: customer?.id || undefined,
        lines: [{ description: memo.trim() || defaultLineDesc, quantity: 1, unitPrice: cents }],
        notes: memo.trim() || "Posted from register",
        method,
        checkNumber: checkNumber.trim() || undefined,
        taxRate: saleTaxPct,
        taxInclusive: saleTaxPct > 0 && taxMode === "inclusive",
      });
      const saleTypeLabel = cashLineTypeLabel({ kind: "receipt", method });
      const refBit = checkNumber.trim() ? ` (#${checkNumber.trim()})` : "";
      toast.success(`${saleTypeLabel}${refBit} — ${formattedFinal} deposited to ${destBankName}.`);
      finishPost(closeAfter);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post.");
    }
  }

  const bankFieldLabel = tab === "transfer" ? "From bank" : "Bank";
  const showReceiveAr = tab === "in" && (inArMode || edit?.kind === "payment");
  const wideDialog = showReceiveAr;
  const draftCustomer = customerId ? data.customers.find((c) => c.id === customerId) : undefined;
  const draftSubCents = parseAmountToCents(amount) || 0;
  const activeTaxPct = includeTax ? Math.max(0, Number(saleTaxRate) || 0) : 0;
  const draftInMode =
    activeTaxPct > 0
      ? "cash-sale"
      : resolveInMode({ receivedFrom: draftCustomer?.name ?? payee.trim(), method });

  const tabBarNode =
    !editing || edit?.kind !== "bill-payment" ? (
      <div
        className="mt-2 grid grid-cols-3 gap-1 rounded-full border border-border/70 bg-muted p-1"
        role="tablist"
        aria-label="Transaction type"
      >
        {POST_TABS.map((item, idx) => {
          const Icon = TAB_ICON[item.id];
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={editing ? (active ? 0 : -1) : active ? 0 : -1}
              title={editing ? undefined : `${item.label} (${item.hint})`}
              onClick={() => chooseTab(item.id)}
              onKeyDown={(e) => {
                if (editing) return;
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  const dir = e.key === "ArrowRight" ? 1 : -1;
                  const next = POST_TABS[(idx + dir + POST_TABS.length) % POST_TABS.length];
                  if (next) chooseTab(next.id);
                }
              }}
              className={cn(
                "flex min-h-9 items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-xs font-medium transition-all",
                active
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-foreground/75 hover:bg-background/60 hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    ) : null;

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          className={cn(wideDialog ? "max-w-3xl" : "max-w-xl")}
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
            <DialogDescription className={!editing ? "hidden sm:block" : undefined}>
              {editing
                ? isReconciled
                  ? "Reconciled entry — only Memo is editable here; undo in Reconcile to unlock all fields."
                  : "All inputs are unlocked. Edit any field below or Delete to remove this line."
                : "No-mouse entry: Tab through fields, Enter saves & resets, Ctrl+Enter saves & closes."}
            </DialogDescription>
          </DialogHeader>

          {tabBarNode}

          {isReconciled ? (
            <div className="mt-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
              Reconciled on a bank statement — financial fields, bank, date, method, and delete are
              locked. Only Memo can be edited without disturbing reconciliation; to change other
              fields, undo this period in Reconcile.
            </div>
          ) : null}

          {editIsVoided ? (
            <div className="mt-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
              This entry is voided. Save keeps its reversal balanced, or click Restore &amp; Save to
              make it active again.
            </div>
          ) : null}

          {tab === "out" && !editing ? (
            <div className="mt-2 flex flex-col items-center gap-2 rounded-xl border border-border/70 bg-muted/45 px-3 py-2 text-center text-xs sm:flex-row sm:items-center sm:justify-between sm:py-1.5 sm:text-left">
              <span className="text-muted-foreground">
                {outMode === "check"
                  ? "Issued bank check (auto-numbered if blank)"
                  : outMode === "bill-pay"
                    ? "Pay an open vendor bill"
                    : "Direct bank expense or card purchase"}
              </span>
              <div
                className="inline-flex max-w-full flex-wrap justify-center gap-1 rounded-full border border-border/60 bg-background p-1 shadow-xs"
                role="group"
                aria-label="Out transaction mode"
              >
                {(
                  [
                    { id: "check", label: "Check" },
                    { id: "expense", label: "Expense" },
                    { id: "bill-pay", label: "Pay Bill" },
                  ] as const
                ).map((item) => {
                  const active = outMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setOutMode(item.id);
                        setErrors((prev) => ({ ...prev, bill: undefined, ref: undefined }));
                        if (item.id !== "bill-pay") {
                          setBillId("");
                        } else if (!billId && openBills[0]) {
                          setBillId(openBills[0].id);
                          setAmount(String(openBills[0].due / 100));
                        }
                      }}
                      className={cn(
                        "min-h-9 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                        active
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {tab === "in" && !editing ? (
            <div className="mt-2 flex flex-col items-center gap-2 rounded-xl border border-border/70 bg-muted/45 px-3 py-2 text-center text-xs sm:flex-row sm:items-center sm:justify-between sm:py-1.5 sm:text-left">
              <span className="text-muted-foreground">
                {inArMode
                  ? "Apply customer payment to open invoices"
                  : "Cash sale, customer check, or bank deposit"}
              </span>
              <div
                className="inline-flex max-w-full flex-wrap justify-center gap-1 rounded-full border border-border/60 bg-background p-1 shadow-xs"
                role="group"
                aria-label="In transaction mode"
              >
                <button
                  type="button"
                  aria-pressed={!inArMode}
                  onClick={() => setInArMode(false)}
                  className={cn(
                    "min-h-9 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                    !inArMode
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Direct In
                </button>
                <button
                  type="button"
                  aria-pressed={inArMode}
                  onClick={() => setInArMode(true)}
                  className={cn(
                    "min-h-9 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                    inArMode
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {openInvoiceCount > 0
                    ? `Apply to Invoices (${openInvoiceCount})`
                    : "Receive Payment (AR)"}
                </button>
              </div>
            </div>
          ) : null}

          {showReceiveAr ? (
            <div className="mt-4">
              <CustomerPayment
                receiptId={edit?.kind === "payment" ? edit.sourceId : undefined}
                onClose={onClose}
                embedded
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
                    Bill <strong>{linkedBillPayment.bill.number}</strong> —{" "}
                    {linkedBillPayment.vendorName}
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
                  <DateInput
                    disabled={isReconciled}
                    inputRef={dateRef}
                    value={date}
                    onChange={setDate}
                    aria-label="Date"
                  />
                </Field>
                <Field label="Bank">
                  <BankCombo
                    disabled={isReconciled}
                    valueId={fromId}
                    onChoose={chooseFrom}
                    label="Bank"
                    placeholder="Type a bank"
                  />
                </Field>
              </div>
              <Field label="Amount">
                <Input
                  ref={amountRef}
                  disabled={isReconciled}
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
              <DialogFooter className={cn("mt-3", canDelete && "sm:justify-between")}>
                {canDelete ? (
                  <Button
                    type="button"
                    variant="destructive"
                    className="sm:mr-auto"
                    disabled={isReconciled}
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
                if (
                  target?.closest("[data-radix-select-content], [data-party-list], [data-date-cal]")
                )
                  return;
                e.preventDefault();
                onClose();
              }}
            >
              <fieldset
                disabled={posted}
                className={cn("mt-3 min-w-0", posted && "pointer-events-none opacity-80")}
              >
                <div className="grid gap-3">
                  {/* Tab order step 1 & 2: Date -> Bank */}
                  {tab === "transfer" ? (
                    <>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                        <Field label="Date" error={errors.date}>
                          <DateInput
                            disabled={isReconciled}
                            inputRef={dateRef}
                            value={date}
                            onChange={(next) => {
                              setDate(next);
                              setErrors((prev) => ({ ...prev, date: undefined }));
                            }}
                            aria-label="Date"
                          />
                        </Field>
                        <Field label="Amount" error={errors.amount}>
                          <Input
                            ref={amountRef}
                            disabled={isReconciled}
                            value={amount}
                            onChange={(e) => {
                              setAmount(e.target.value);
                              setErrors((prev) => ({ ...prev, amount: undefined }));
                            }}
                            placeholder="0.00"
                            inputMode="decimal"
                            aria-label="Amount"
                            className="tabular-nums"
                          />
                        </Field>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                        <Field label="From bank" error={errors.bank}>
                          <BankCombo
                            disabled={isReconciled}
                            valueId={fromId}
                            onChoose={chooseFrom}
                            label="From bank"
                            placeholder="From bank"
                          />
                        </Field>
                        <Field label="To bank" error={errors.toBank}>
                          <BankCombo
                            disabled={isReconciled}
                            valueId={toId}
                            onChoose={(id) => {
                              setToBankId(id);
                              setErrors((prev) => ({ ...prev, toBank: undefined }));
                            }}
                            label="To bank"
                            placeholder="To bank"
                            excludeId={fromId}
                          />
                        </Field>
                      </div>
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
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                        <Field label="Date" error={errors.date}>
                          <DateInput
                            disabled={isReconciled}
                            inputRef={dateRef}
                            value={date}
                            onChange={(next) => {
                              setDate(next);
                              setErrors((prev) => ({ ...prev, date: undefined }));
                            }}
                            aria-label="Date"
                          />
                        </Field>
                        <Field label={bankFieldLabel} error={errors.bank}>
                          <BankCombo
                            disabled={isReconciled}
                            valueId={fromId}
                            onChoose={chooseFrom}
                            label={bankFieldLabel}
                            placeholder="Type a bank"
                          />
                        </Field>
                      </div>

                      {/* Tab order step 3 & 4: Payee / From -> Amount */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                        <Field
                          label={tab === "out" ? "Payee" : "Received from"}
                          error={errors.payee}
                        >
                          <PartyCombo
                            disabled={isReconciled}
                            items={
                              tab === "in"
                                ? data.customers.map((c) => ({ id: c.id, name: c.name }))
                                : data.vendors
                                    .filter((v) => !(v.notes || "").includes("Employee payee ("))
                                    .map((v) => ({ id: v.id, name: v.name }))
                            }
                            valueId={tab === "in" ? customerId : vendorId}
                            valueName={
                              tab === "in"
                                ? (data.customers.find((c) => c.id === customerId)?.name ?? payee)
                                : (data.vendors.find(
                                    (v) =>
                                      v.id === vendorId &&
                                      !(v.notes || "").includes("Employee payee ("),
                                  )?.name ?? payee)
                            }
                            inputRef={payeeRef}
                            invalid={
                              (partyError || Boolean(errors.payee)) &&
                              !payee.trim() &&
                              (tab === "in" ? !customerId : !vendorId)
                            }
                            label={tab === "out" ? "Payee" : "Received from"}
                            placeholder={
                              tab === "in"
                                ? "Optional for deposit, or customer"
                                : "Vendor or one-time payee"
                            }
                            onChoose={(id, name) => {
                              setPayee(name);
                              setPartyError(false);
                              setErrors((prev) => ({ ...prev, payee: undefined, bill: undefined }));
                              if (tab === "in") {
                                setCustomerId(id);
                              } else {
                                setVendorId(id);
                                applyPayeeMemory(name);
                              }
                            }}
                            onName={(text) => {
                              setPayee(text);
                              if (text.trim()) {
                                setPartyError(false);
                                setErrors((prev) => ({ ...prev, payee: undefined }));
                              }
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
                        <Field label="Amount" error={errors.amount}>
                          <Input
                            ref={amountRef}
                            disabled={isReconciled || isMultiLineJournal}
                            value={amount}
                            onChange={(e) => {
                              setAmount(e.target.value);
                              setErrors((prev) => ({ ...prev, amount: undefined }));
                            }}
                            placeholder="0.00"
                            inputMode="decimal"
                            aria-label="Amount"
                            className="tabular-nums"
                          />
                        </Field>
                      </div>
                      {isMultiLineJournal ? (
                        <p className="text-xs text-muted-foreground">
                          Multi-line split journal — amount shows net bank cash flow and is
                          read-only here; Date and Memo remain editable.
                        </p>
                      ) : null}

                      {/* Contextual vendor bill selector in Out tab */}
                      {tab === "out" &&
                      !editing &&
                      (outMode === "bill-pay" || (vendorId && openBills.length > 0)) ? (
                        <Field
                          label={
                            outMode === "bill-pay"
                              ? "Open bill to pay"
                              : "Apply to open bill (optional)"
                          }
                          error={errors.bill}
                        >
                          {openBills.length > 0 ? (
                            <Select
                              value={billId || "__direct__"}
                              onValueChange={(v) => {
                                setErrors((prev) => ({ ...prev, bill: undefined }));
                                if (v === "__direct__") {
                                  setBillId("");
                                  if (outMode === "bill-pay") setOutMode("expense");
                                  return;
                                }
                                setBillId(v);
                                setOutMode("bill-pay");
                                const chosen = openBills.find((b) => b.id === v);
                                if (chosen) setAmount(String(chosen.due / 100));
                              }}
                            >
                              <SelectTrigger aria-label="Apply to open bill">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__direct__">
                                  None — direct expense / check
                                </SelectItem>
                                {openBills.map((bill) => (
                                  <SelectItem key={bill.id} value={bill.id}>
                                    {bill.number} · due{" "}
                                    {(bill.due / 100).toLocaleString(undefined, {
                                      minimumFractionDigits: 2,
                                    })}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <p className="rounded-lg border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
                              {vendorId
                                ? "This vendor has no open bills."
                                : "Pick a vendor above to load their open bills."}
                            </p>
                          )}
                        </Field>
                      ) : null}

                      {/* Tab order step 5 & 6: Ref/Check # (Check only) + Account (Out) */}
                      {tab === "out" && !billId && outMode !== "bill-pay" ? (
                        <div
                          className={cn(
                            "grid grid-cols-1 gap-2 sm:gap-3",
                            (editing ? edit?.kind === "check" : outMode === "check") &&
                              "sm:grid-cols-2",
                          )}
                        >
                          {(editing ? edit?.kind === "check" : outMode === "check") ? (
                            <Field label="Check #">
                              <Input
                                ref={checkNumRef}
                                disabled={isReconciled}
                                value={checkNumber}
                                onChange={(e) => setCheckNumber(e.target.value)}
                                placeholder={
                                  editing
                                    ? "Check #"
                                    : `Auto (#${nextUnusedCheckNumber(data, fromId)})`
                                }
                                inputMode="text"
                                autoCapitalize="characters"
                                spellCheck={false}
                                aria-label="Check number"
                                className="tabular-nums"
                              />
                            </Field>
                          ) : null}
                          <Field label="Account">
                            <AccountCombo
                              disabled={isReconciled || isMultiLineJournal}
                              valueId={accountId}
                              onChoose={(id) => setAccountId(id)}
                              type={["expense", "asset", "liability", "equity"]}
                              label="Account"
                            />
                          </Field>
                        </div>
                      ) : null}

                      {tab === "out" &&
                      !isMultiLineJournal &&
                      !isPayrollCheck &&
                      (editing
                        ? edit?.kind === "check" || edit?.kind === "expense"
                        : !billId && outMode !== "bill-pay") ? (
                        <TaxControl
                          enabled={
                            Boolean(data.settings.taxEnabled) ||
                            Boolean((checkRecord?.taxRate ?? 0) > 0 || isTaxedExpenseJournal)
                          }
                          checked={includeTax}
                          onCheckedChange={setIncludeTax}
                          taxRate={Number(saleTaxRate) || 0}
                          onTaxRateChange={(r) => setSaleTaxRate(String(r))}
                          defaultRate={data.settings.defaultTaxRate}
                          mode={taxMode}
                          onModeChange={setTaxMode}
                          amountCents={draftSubCents}
                          currency={data.settings.currency}
                          label="Add Input VAT"
                          taxLabel="Input VAT"
                          disabled={isReconciled}
                        />
                      ) : null}

                      {tab === "in" ? (
                        <>
                          {edit?.kind === "receipt" ? (
                            <Field label="Receipt #">
                              <Input
                                disabled={isReconciled}
                                value={docNumber}
                                onChange={(e) => setDocNumber(e.target.value)}
                                aria-label="Receipt number"
                                className="tabular-nums"
                              />
                            </Field>
                          ) : null}
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
                            <Field label="Method">
                              <div
                                className="flex flex-wrap gap-1"
                                role="group"
                                aria-label="Payment method"
                              >
                                {PAYMENT_METHODS.filter((m) => m.value !== "other").map((m) => {
                                  const on = method === m.value;
                                  return (
                                    <button
                                      key={m.value}
                                      type="button"
                                      disabled={isReconciled}
                                      aria-pressed={on}
                                      onClick={() => {
                                        setMethod(m.value);
                                      }}
                                      className={cn(
                                        "min-h-9 rounded-full border px-3 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-60",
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
                            <Field
                              label={method === "check" ? "Check #" : methodRefLabel(method)}
                              error={errors.ref}
                            >
                              <Input
                                ref={checkNumRef}
                                disabled={isReconciled}
                                value={checkNumber}
                                onChange={(e) => {
                                  setCheckNumber(e.target.value);
                                  setErrors((prev) => ({ ...prev, ref: undefined }));
                                }}
                                placeholder={
                                  methodNeedsReference(method)
                                    ? "Required reference"
                                    : "Optional ref"
                                }
                                inputMode="text"
                                autoCapitalize="characters"
                                spellCheck={false}
                                aria-label={
                                  method === "check" ? "Check number" : methodRefLabel(method)
                                }
                                className="tabular-nums"
                              />
                            </Field>
                          </div>

                          {!editing || receiptRecord?.kind === "cash-sale" ? (
                            <TaxControl
                              enabled={
                                Boolean(data.settings.taxEnabled) ||
                                Boolean(
                                  receiptRecord?.kind === "cash-sale" &&
                                  (receiptRecord.taxRate ?? 0) > 0,
                                )
                              }
                              checked={includeTax}
                              onCheckedChange={setIncludeTax}
                              taxRate={Number(saleTaxRate) || 0}
                              onTaxRateChange={(r) => setSaleTaxRate(String(r))}
                              defaultRate={data.settings.defaultTaxRate}
                              mode={taxMode}
                              onModeChange={setTaxMode}
                              amountCents={draftSubCents}
                              currency={data.settings.currency}
                              label="Add tax"
                              taxLabel="Tax"
                              disabled={isReconciled}
                            />
                          ) : null}

                          {edit?.kind === "deposit" || (!editing && draftInMode === "deposit") ? (
                            <Field label="Offset account">
                              <AccountCombo
                                disabled={isReconciled || isMultiLineJournal}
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

              <DialogFooter
                className={cn("mt-5 flex-wrap gap-2", canDelete && "sm:justify-between")}
              >
                {canDelete ? (
                  <Button
                    type="button"
                    variant="destructive"
                    className="sm:mr-auto"
                    disabled={posted || isReconciled}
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
                    {editIsVoided && !isReconciled ? (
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
                      className={
                        posted ? "bg-credit text-primary-foreground hover:bg-credit" : undefined
                      }
                    >
                      {posted ? "Saved" : editIsVoided ? "Save (keep void)" : "Save"}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => post(true)}
                      disabled={posted}
                    >
                      Save &amp; Close
                    </Button>
                    <Button
                      type="submit"
                      disabled={posted}
                      className={
                        posted ? "bg-credit text-primary-foreground hover:bg-credit" : undefined
                      }
                    >
                      {posted ? "Saved" : "Save & New"}
                    </Button>
                  </>
                )}
              </DialogFooter>
              {!editing ? (
                <p className="mt-2 hidden text-right text-[11px] text-muted-foreground sm:block">
                  Tab auto-picks highlighted match · Enter Save &amp; New · Ctrl+Enter Save &amp;
                  Close · Alt+1–3 Tab · +/- Date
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
      <DuplicateWarningDialog
        match={pendingDup?.match ?? null}
        currency={data.settings.currency}
        onCancel={() => setPendingDup(null)}
        onUseNextNumber={(nextNum) => {
          setCheckNumber(nextNum);
          setPendingDup(null);
          requestAnimationFrame(() => checkNumRef.current?.focus());
        }}
        onConfirm={() => {
          const next = pendingDup;
          setPendingDup(null);
          if (next) post(next.closeAfter, next.restoreVoid, true);
        }}
      />
    </>
  );
}
