import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { parseAmountToCents, todayIso } from "./format";
import {
  journalAnyLegReconciled,
  journalLegRecon,
  type FinanceData,
  type ReceiptMethod,
  type ReconStatus,
} from "./types";

export type CashLineKind =
  "opening" | "check" | "receipt" | "payment" | "bill-payment" | "deposit" | "expense" | "transfer";

export type CashDirection = "all" | "in" | "out";

export interface CashLine {
  id: string;
  kind: CashLineKind;
  sourceId: string;
  date: string;
  number: string;
  party: string;
  bankId: string;
  payment: number;
  deposit: number;
  status: string;
  memo: string;
  recon: ReconStatus;
  counts: boolean;
  reschedulable: boolean;
  reassignable: boolean;
  method?: ReceiptMethod;
  createdAt?: number;
}

export interface BalancedCashLine extends CashLine {
  balance: number;
}

export const KIND_LABEL: Record<CashLineKind, string> = {
  opening: "Opening",
  check: "Check",
  receipt: "Cash Sale",
  payment: "Receipt",
  "bill-payment": "Vendor Pay",
  deposit: "Deposit",
  expense: "Expense",
  transfer: "Transfer",
};

/** Exact tender-aware type label so Check / Card / e-Check receipts never display as "Cash Sale". */
export function cashLineTypeLabel(line: Pick<CashLine, "kind" | "method">): string {
  if (line.kind === "receipt") {
    switch (line.method) {
      case "check":
        return "Check Sale";
      case "card":
        return "Card Sale";
      case "echeck":
        return "e-Check Sale";
      case "other":
        return "Other Sale";
      default:
        return "Cash Sale";
    }
  }
  if (line.kind === "payment") {
    switch (line.method) {
      case "check":
        return "Check Receipt";
      case "card":
        return "Card Receipt";
      case "echeck":
        return "e-Check Receipt";
      case "other":
        return "Other Receipt";
      default:
        return "Receipt";
    }
  }
  return KIND_LABEL[line.kind];
}

/** Tender-accurate reference display (only checks get the "Chk " prefix). */
export function receiptRefDisplay(
  method: ReceiptMethod | undefined,
  refNumber: string | undefined,
  fallbackNumber: string,
): string {
  const ref = (refNumber ?? "").trim();
  if (!ref) return fallbackNumber;
  switch (method) {
    case "check":
      return `Chk ${ref}`;
    case "card":
      return `Card ${ref}`;
    case "echeck":
      return `e-Chk ${ref}`;
    case "other":
      return `Ref ${ref}`;
    default:
      return ref || fallbackNumber;
  }
}

export interface DuplicateMatch {
  reason: "check-number" | "reference-number" | "transaction";
  existing: CashLine;
  bankName: string;
  nextCheckNumber?: string;
}

function normalizeRefToken(raw: string | undefined): string {
  return (raw ?? "").trim().replace(/^#+/, "").toLowerCase();
}

/** Next check number on `bankId` that is not already used by an active check. */
export function nextUnusedCheckNumber(data: FinanceData, bankId: string): string {
  const used = new Set(
    data.checks
      .filter((c) => c.bankId === bankId && c.status !== "voided" && c.status !== "bounced")
      .map((c) => normalizeRefToken(c.checkNumber))
      .filter(Boolean),
  );
  let seq = Math.max(1, Math.trunc(data.nextNumbers.check[bankId] ?? 1));
  for (let i = 0; i < 10_000; i++) {
    const candidate = String(seq).padStart(4, "0");
    if (!used.has(normalizeRefToken(candidate))) return candidate;
    seq += 1;
  }
  return String(seq).padStart(4, "0");
}

/** Find an existing non-void check # or incoming reference # on the same bank (any date or amount). */
export function findDuplicateCheckOrRef(
  data: FinanceData,
  input: {
    bankId: string;
    refNumber: string;
    kind: "check" | "receipt";
    excludeSourceId?: string;
  },
): DuplicateMatch | undefined {
  const needle = normalizeRefToken(input.refNumber);
  if (!input.bankId || !needle) return undefined;
  const bankName = data.banks.find((b) => b.id === input.bankId)?.nickname ?? "this bank";

  if (input.kind === "check") {
    const dupCheck = data.checks.find(
      (c) =>
        c.bankId === input.bankId &&
        c.status !== "voided" &&
        c.status !== "bounced" &&
        c.id !== input.excludeSourceId &&
        normalizeRefToken(c.checkNumber) === needle,
    );
    if (!dupCheck) return undefined;
    return {
      reason: "check-number",
      bankName,
      nextCheckNumber: nextUnusedCheckNumber(data, input.bankId),
      existing: {
        id: `check:${dupCheck.id}`,
        kind: "check",
        sourceId: dupCheck.id,
        date: dupCheck.issueDate,
        number: `#${dupCheck.checkNumber}`,
        party: dupCheck.payee,
        bankId: dupCheck.bankId,
        payment: dupCheck.amount,
        deposit: 0,
        status: dupCheck.status,
        memo: dupCheck.memo,
        recon: dupCheck.recon ?? "pending",
        counts: true,
        reschedulable: dupCheck.recon !== "reconciled",
        reassignable: dupCheck.recon !== "reconciled",
        createdAt: dupCheck.createdAt,
      },
    };
  }

  const dupReceipt = data.receipts.find(
    (r) =>
      r.bankId === input.bankId &&
      r.status !== "void" &&
      r.id !== input.excludeSourceId &&
      normalizeRefToken(r.checkNumber) === needle,
  );
  if (!dupReceipt) return undefined;
  return {
    reason: "reference-number",
    bankName,
    existing: {
      id: `receipt:${dupReceipt.id}`,
      kind: dupReceipt.kind === "payment" ? "payment" : "receipt",
      sourceId: dupReceipt.id,
      date: dupReceipt.date,
      number: receiptRefDisplay(dupReceipt.method, dupReceipt.checkNumber, dupReceipt.number),
      party: dupReceipt.receivedFrom,
      bankId: dupReceipt.bankId,
      payment: 0,
      deposit: dupReceipt.amount,
      status: dupReceipt.status,
      memo: dupReceipt.memo,
      recon: dupReceipt.recon ?? "pending",
      counts: true,
      reschedulable: dupReceipt.status === "posted" && dupReceipt.recon !== "reconciled",
      reassignable: dupReceipt.recon !== "reconciled",
      method: dupReceipt.method,
      createdAt: dupReceipt.createdAt,
    },
  };
}

/** Same date + bank + amount (+ direction + payee when given). */
export function findDuplicateCashLine(
  data: FinanceData,
  input: {
    date: string;
    bankId: string;
    amount: number;
    direction?: "in" | "out";
    party?: string;
    kind?: CashLineKind;
    excludeSourceId?: string;
  },
): CashLine | undefined {
  if (!input.date || !input.bankId || input.amount <= 0) return undefined;
  const { lines } = cashBook(data, input.bankId, { dateFrom: input.date, dateTo: input.date });
  const party = input.party?.trim().toLowerCase() ?? "";
  return lines.find((line) => {
    if (line.kind === "opening" || !line.counts) return false;
    if (input.excludeSourceId && line.sourceId === input.excludeSourceId) return false;
    if (input.kind && line.kind !== input.kind) return false;
    if (input.direction === "in" && line.deposit !== input.amount) return false;
    if (input.direction === "out" && line.payment !== input.amount) return false;
    if (!input.direction) {
      const amt = line.payment || line.deposit;
      if (amt !== input.amount) return false;
    }
    if (party && line.party.trim().toLowerCase() !== party) return false;
    return true;
  });
}

/** Pre-save duplicate detector: checks Check # / Ref # first, then same-day bank/amount/direction/payee. */
export function detectPreSaveDuplicate(
  data: FinanceData,
  input: {
    bankId: string;
    date: string;
    amount: number;
    direction: "in" | "out";
    party?: string;
    kind?: CashLineKind;
    refKind?: "check" | "receipt";
    refNumber?: string;
    excludeSourceId?: string;
  },
): DuplicateMatch | undefined {
  if (input.refKind && input.refNumber?.trim()) {
    const refMatch = findDuplicateCheckOrRef(data, {
      bankId: input.bankId,
      refNumber: input.refNumber,
      kind: input.refKind,
      excludeSourceId: input.excludeSourceId,
    });
    if (refMatch) return refMatch;
  }
  const txnMatch = findDuplicateCashLine(data, {
    date: input.date,
    bankId: input.bankId,
    amount: input.amount,
    direction: input.direction,
    party: input.party,
    kind: input.kind,
    excludeSourceId: input.excludeSourceId,
  });
  if (!txnMatch) return undefined;
  const bankName = data.banks.find((b) => b.id === input.bankId)?.nickname ?? "this bank";
  return {
    reason: "transaction",
    existing: txnMatch,
    bankName,
  };
}

export function shiftIso(iso: string, days: number): string {
  return format(addDays(parseISO(iso), days), "yyyy-MM-dd");
}

export function openingForBanks(data: FinanceData, bankId?: string): number {
  return data.banks
    .filter((b) => !b.archived && (!bankId || b.id === bankId))
    .reduce((sum, b) => sum + b.openingBalance, 0);
}

export type DatePreset = "month" | "quarter" | "year" | "all" | "custom";

export function datePresetRange(
  preset: "month" | "quarter" | "year" | "all",
  today = todayIso(),
): { from: string; to: string } {
  if (preset === "month") {
    const start = `${today.slice(0, 7)}-01`;
    return { from: start, to: format(endOfMonth(parseISO(start)), "yyyy-MM-dd") };
  }
  if (preset === "quarter") {
    const d = parseISO(today);
    const y = d.getFullYear();
    const qStartMonth = Math.floor(d.getMonth() / 3) * 3;
    const startDate = new Date(y, qStartMonth, 1);
    const endDate = endOfMonth(new Date(y, qStartMonth + 2, 1));
    return {
      from: format(startDate, "yyyy-MM-dd"),
      to: format(endDate, "yyyy-MM-dd"),
    };
  }
  if (preset === "year") {
    const y = today.slice(0, 4);
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  return { from: "", to: "" };
}

type CashBookResult = {
  opening: number;
  lines: CashLine[];
  freezeThrough: string;
  closeJournalId: string;
};

const CASH_BOOK_CACHE = new WeakMap<FinanceData, Map<string, CashBookResult>>();

/**
 * Single-pass O(N) per-bank opening balance + dated daily net delta scanner.
 * Semantics match calling `cashBook(data, bank.id, { dateFrom, dateTo })` for every bank,
 * without re-scanning all checks, receipts, bills, and journals once per bank.
 */
export function cashDailyDeltasByBank(
  data: FinanceData,
  bankIds: string[],
  dateFrom: string,
  dateTo: string,
): {
  openingByBank: Map<string, number>;
  deltasByBank: Map<string, Map<string, number>>;
} {
  const targetIds = new Set(bankIds);
  const openingByBank = new Map<string, number>();
  const freezeByBank = new Map<string, string>();
  const deltasByBank = new Map<string, Map<string, number>>();

  const openingDateByBank = new Map<string, string>();
  for (const journal of data.journals) {
    if (journal.sourceType === "opening" && journal.sourceId) {
      openingDateByBank.set(journal.sourceId, journal.date);
    }
  }

  for (const bank of data.banks) {
    if (!targetIds.has(bank.id)) continue;
    const opDate = openingDateByBank.get(bank.id);
    const map = new Map<string, number>();
    deltasByBank.set(bank.id, map);
    if (dateTo && opDate && opDate > dateTo) {
      openingByBank.set(bank.id, 0);
    } else if (dateFrom && opDate && opDate >= dateFrom) {
      openingByBank.set(bank.id, 0);
      if (bank.openingBalance !== 0) map.set(opDate, bank.openingBalance);
    } else {
      openingByBank.set(bank.id, bank.openingBalance);
    }
  }

  if (dateFrom) {
    const snaps = (data.closeHistory ?? [])
      .filter((s) => !s.reopenedAt && s.through && s.through < dateFrom)
      .sort((a, b) => a.through.localeCompare(b.through));
    const snap = snaps.at(-1);
    if (snap) {
      for (const row of snap.banks) {
        if (!targetIds.has(row.bankId)) continue;
        openingByBank.set(row.bankId, row.balance);
        freezeByBank.set(row.bankId, snap.through);
      }
    }
  }

  const accountBank = new Map<string, string>();
  for (const account of data.accounts) {
    if (account.bankId && targetIds.has(account.bankId)) {
      accountBank.set(account.id, account.bankId);
    }
  }
  const journalDate = new Map<string, string>();
  const reversalDateBySource = new Map<string, string>();
  for (const journal of data.journals) {
    journalDate.set(journal.id, journal.date);
    if (journal.sourceType === "reversal" && journal.sourceId) {
      reversalDateBySource.set(journal.sourceId, journal.date);
    }
  }

  const applyDelta = (bankId: string, date: string, counts: boolean, signed: number) => {
    if (!counts || signed === 0) return;
    const freezeThrough = freezeByBank.get(bankId) ?? "";
    if (freezeThrough && date && date <= freezeThrough) return;
    if (dateFrom && date && date < dateFrom) {
      openingByBank.set(bankId, (openingByBank.get(bankId) ?? 0) + signed);
      return;
    }
    if (dateTo && date && date > dateTo) return;
    const map = deltasByBank.get(bankId);
    if (map && date) {
      map.set(date, (map.get(date) ?? 0) + signed);
    }
  };

  for (const journal of data.journals) {
    if (journal.sourceType !== "condensed") continue;
    if (dateTo && journal.date && journal.date > dateTo) continue;
    for (const line of journal.lines) {
      const bankId = accountBank.get(line.accountId);
      if (!bankId) continue;
      const freezeThrough = freezeByBank.get(bankId) ?? "";
      if (freezeThrough && journal.date && journal.date <= freezeThrough) continue;
      openingByBank.set(bankId, (openingByBank.get(bankId) ?? 0) + (line.debit - line.credit));
    }
  }

  for (const check of data.checks) {
    if (!targetIds.has(check.bankId)) continue;
    const voided = check.status === "voided" || check.status === "bounced";
    const revDate =
      (check.reversalJournalId && journalDate.get(check.reversalJournalId)) ||
      reversalDateBySource.get(check.journalId) ||
      "";
    const activeAtEnd = !voided || (Boolean(revDate) && Boolean(dateTo) && revDate > dateTo);
    const freezeThrough = freezeByBank.get(check.bankId) ?? "";
    const crossedBoundary =
      voided &&
      !activeAtEnd &&
      Boolean(revDate) &&
      ((Boolean(dateFrom) && check.issueDate < dateFrom && revDate >= dateFrom) ||
        (Boolean(freezeThrough) && check.issueDate <= freezeThrough && revDate > freezeThrough));
    if (crossedBoundary) {
      if (!freezeThrough || check.issueDate > freezeThrough) {
        openingByBank.set(check.bankId, (openingByBank.get(check.bankId) ?? 0) - check.amount);
      }
      applyDelta(check.bankId, revDate, true, check.amount);
      continue;
    }
    if (activeAtEnd) {
      applyDelta(check.bankId, check.issueDate, true, -check.amount);
    }
  }

  for (const receipt of data.receipts) {
    if (receipt.status === "held" || !targetIds.has(receipt.bankId)) continue;
    const voided = receipt.status === "void";
    const revDate =
      (receipt.reversalJournalId && journalDate.get(receipt.reversalJournalId)) ||
      reversalDateBySource.get(receipt.journalId) ||
      "";
    const activeAtEnd = !voided || (Boolean(revDate) && Boolean(dateTo) && revDate > dateTo);
    const freezeThrough = freezeByBank.get(receipt.bankId) ?? "";
    const crossedBoundary =
      voided &&
      !activeAtEnd &&
      Boolean(revDate) &&
      ((Boolean(dateFrom) && receipt.date < dateFrom && revDate >= dateFrom) ||
        (Boolean(freezeThrough) && receipt.date <= freezeThrough && revDate > freezeThrough));
    if (crossedBoundary) {
      if (!freezeThrough || receipt.date > freezeThrough) {
        openingByBank.set(
          receipt.bankId,
          (openingByBank.get(receipt.bankId) ?? 0) + receipt.amount,
        );
      }
      applyDelta(receipt.bankId, revDate, true, -receipt.amount);
      continue;
    }
    if (activeAtEnd) {
      applyDelta(receipt.bankId, receipt.date, true, receipt.amount);
    }
  }

  for (const bill of data.bills) {
    const voided = bill.status === "void";
    for (const pay of bill.payments) {
      if (!targetIds.has(pay.bankId)) continue;
      const revDate = reversalDateBySource.get(pay.journalId) || "";
      if (voided) {
        const activeAtEnd = Boolean(revDate) && Boolean(dateTo) && revDate > dateTo;
        const freezeThrough = freezeByBank.get(pay.bankId) ?? "";
        const crossedBoundary =
          !activeAtEnd &&
          Boolean(revDate) &&
          ((Boolean(dateFrom) && pay.date < dateFrom && revDate >= dateFrom) ||
            (Boolean(freezeThrough) && pay.date <= freezeThrough && revDate > freezeThrough));
        if (activeAtEnd) {
          applyDelta(pay.bankId, pay.date, true, -pay.amount);
        } else if (crossedBoundary) {
          if (!freezeThrough || pay.date > freezeThrough) {
            openingByBank.set(pay.bankId, (openingByBank.get(pay.bankId) ?? 0) - pay.amount);
          }
          applyDelta(pay.bankId, revDate, true, pay.amount);
        }
        continue;
      }
      applyDelta(pay.bankId, pay.date, true, -pay.amount);
    }
  }

  const manualJournalIds = new Set(
    data.journals.filter((j) => j.sourceType === "manual").map((j) => j.id),
  );
  for (const journal of data.journals) {
    const isManualReversal =
      journal.sourceType === "reversal" &&
      (Boolean(journal.reconByBank) ||
        Boolean(journal.sourceId && manualJournalIds.has(journal.sourceId)));
    if (
      journal.sourceType !== "deposit" &&
      journal.sourceType !== "expense" &&
      journal.sourceType !== "transfer" &&
      journal.sourceType !== "manual" &&
      !isManualReversal
    ) {
      continue;
    }
    for (const line of journal.lines) {
      const bankId = accountBank.get(line.accountId);
      if (!bankId) continue;
      const inbound = line.debit > 0;
      const amount = inbound ? line.debit : line.credit;
      applyDelta(bankId, journal.date, true, inbound ? amount : -amount);
    }
  }

  return { openingByBank, deltasByBank };
}

export function cashBook(
  data: FinanceData,
  bankId?: string,
  range?: { dateFrom?: string; dateTo?: string },
): CashBookResult {
  const dateFrom = range?.dateFrom?.trim() ?? "";
  const dateTo = range?.dateTo?.trim() ?? "";
  const cacheKey = `${bankId ?? ""}|${dateFrom}|${dateTo}`;
  let byParams = CASH_BOOK_CACHE.get(data);
  const hit = byParams?.get(cacheKey);
  if (hit) return hit;

  const result = computeCashBook(data, bankId, dateFrom, dateTo);
  if (!byParams) {
    byParams = new Map();
    CASH_BOOK_CACHE.set(data, byParams);
  }
  byParams.set(cacheKey, result);
  return result;
}

function computeCashBook(
  data: FinanceData,
  bankId: string | undefined,
  dateFrom: string,
  dateTo: string,
): CashBookResult {
  const lines: CashLine[] = [];
  const activeBankIds = new Set(data.banks.filter((b) => !b.archived).map((b) => b.id));
  const includeBank = (lineBankId: string) =>
    bankId ? lineBankId === bankId : activeBankIds.has(lineBankId);
  const freezeByBank = new Map<string, string>();
  let opening = 0;
  let freezeThrough = "";
  let closeJournalId = "";

  const snap = dateFrom
    ? (data.closeHistory ?? [])
        .filter((s) => !s.reopenedAt && s.through && s.through < dateFrom)
        .sort((a, b) => a.through.localeCompare(b.through))
        .at(-1)
    : undefined;
  const snapByBank = new Map((snap?.banks ?? []).map((b) => [b.bankId, b]));

  const openingDateByBank = new Map<string, string>();
  for (const journal of data.journals) {
    if (journal.sourceType === "opening" && journal.sourceId) {
      openingDateByBank.set(journal.sourceId, journal.date);
    }
  }

  for (const b of data.banks) {
    if (bankId ? b.id !== bankId : !activeBankIds.has(b.id)) continue;
    const snapRow = snapByBank.get(b.id);
    if (snap && snapRow) {
      opening += snapRow.balance;
      freezeByBank.set(b.id, snap.through);
      continue;
    }
    const opDate = openingDateByBank.get(b.id);
    if (dateTo && opDate && opDate > dateTo) continue;
    opening += b.openingBalance;
  }
  if (snap && (bankId ? freezeByBank.has(bankId) : freezeByBank.size > 0)) {
    freezeThrough = snap.through;
    closeJournalId = snap.journalId;
  }

  const accountBank = new Map<string, string>();
  for (const account of data.accounts) {
    if (account.bankId) accountBank.set(account.id, account.bankId);
  }
  const vendorName = new Map(data.vendors.map((v) => [v.id, v.name]));
  const journalCreated = new Map(data.journals.map((j) => [j.id, j.createdAt ?? 0]));
  const journalDate = new Map(data.journals.map((j) => [j.id, j.date]));
  const reversalDateBySource = new Map<string, string>();
  for (const journal of data.journals) {
    if (journal.sourceType === "reversal" && journal.sourceId) {
      reversalDateBySource.set(journal.sourceId, journal.date);
    }
  }

  for (const journal of data.journals) {
    if (journal.sourceType !== "condensed") continue;
    if (dateTo && journal.date && journal.date > dateTo) continue;
    for (const line of journal.lines) {
      const lineBankId = accountBank.get(line.accountId);
      if (!lineBankId) continue;
      if (!includeBank(lineBankId)) continue;
      const fb = freezeByBank.get(lineBankId) ?? "";
      if (fb && journal.date && journal.date <= fb) continue;
      opening += line.debit - line.credit;
    }
  }

  function accept(date: string, counts: boolean, signed: number, make: () => CashLine) {
    const item = make();
    const fb = freezeByBank.get(item.bankId) ?? "";
    if (fb && date && date <= fb) return;
    if (dateFrom && date && date < dateFrom) {
      if (counts) opening += signed;
      return;
    }
    if (dateTo && date && date > dateTo) return;
    lines.push(item);
  }

  for (const check of data.checks) {
    if (!includeBank(check.bankId)) continue;
    const fb = freezeByBank.get(check.bankId) ?? "";
    const voided = check.status === "voided" || check.status === "bounced";
    const revDate =
      (check.reversalJournalId && journalDate.get(check.reversalJournalId)) ||
      reversalDateBySource.get(check.journalId) ||
      "";
    const activeAtEnd = !voided || (Boolean(revDate) && Boolean(dateTo) && revDate > dateTo);
    const crossedBoundary =
      voided &&
      !activeAtEnd &&
      Boolean(revDate) &&
      ((Boolean(dateFrom) && check.issueDate < dateFrom && revDate >= dateFrom) ||
        (Boolean(fb) && check.issueDate <= fb && revDate > fb));
    if (crossedBoundary) {
      // Issued before window/close, voided after: fold unclosed issue into opening, reversal lands on revDate.
      if (!fb || check.issueDate > fb) opening -= check.amount;
      accept(revDate, true, check.amount, () => ({
        id: `check-rev:${check.id}`,
        kind: "check",
        sourceId: check.id,
        date: revDate,
        number: `#${check.checkNumber}`,
        party: check.payee,
        bankId: check.bankId,
        payment: 0,
        deposit: check.amount,
        status: check.status,
        memo: check.memo ? `Void reversal — ${check.memo}` : "Void reversal",
        recon: "pending",
        counts: true,
        reschedulable: false,
        reassignable: false,
        createdAt: check.createdAt ?? 0,
      }));
      continue;
    }
    const payment = activeAtEnd ? check.amount : 0;
    accept(check.issueDate, activeAtEnd, -payment, () => ({
      id: `check:${check.id}`,
      kind: "check",
      sourceId: check.id,
      date: check.issueDate,
      number: `#${check.checkNumber}`,
      party: check.payee,
      bankId: check.bankId,
      payment,
      deposit: 0,
      status: activeAtEnd && voided ? "pending" : check.status,
      memo: check.memo,
      recon: !activeAtEnd ? "pending" : (check.recon ?? "pending"),
      counts: activeAtEnd,
      reschedulable:
        !voided &&
        (check.status === "pending" || check.status === "cleared") &&
        check.recon !== "reconciled",
      reassignable: !voided && check.recon !== "reconciled",
      createdAt: check.createdAt ?? 0,
    }));
  }

  for (const receipt of data.receipts) {
    if (receipt.status === "held") continue;
    if (!includeBank(receipt.bankId)) continue;
    const fb = freezeByBank.get(receipt.bankId) ?? "";
    const voided = receipt.status === "void";
    const revDate =
      (receipt.reversalJournalId && journalDate.get(receipt.reversalJournalId)) ||
      reversalDateBySource.get(receipt.journalId) ||
      "";
    const activeAtEnd = !voided || (Boolean(revDate) && Boolean(dateTo) && revDate > dateTo);
    const crossedBoundary =
      voided &&
      !activeAtEnd &&
      Boolean(revDate) &&
      ((Boolean(dateFrom) && receipt.date < dateFrom && revDate >= dateFrom) ||
        (Boolean(fb) && receipt.date <= fb && revDate > fb));
    if (crossedBoundary) {
      if (!fb || receipt.date > fb) opening += receipt.amount;
      accept(revDate, true, -receipt.amount, () => ({
        id: `receipt-rev:${receipt.id}`,
        kind: receipt.kind === "payment" ? "payment" : "receipt",
        sourceId: receipt.id,
        date: revDate,
        number: receiptRefDisplay(receipt.method, receipt.checkNumber, receipt.number),
        party: receipt.receivedFrom,
        bankId: receipt.bankId,
        payment: receipt.amount,
        deposit: 0,
        status: receipt.status,
        memo: receipt.memo ? `Void reversal — ${receipt.memo}` : "Void reversal",
        recon: "pending",
        counts: true,
        reschedulable: false,
        reassignable: false,
        method: receipt.method,
        createdAt: receipt.createdAt ?? 0,
      }));
      continue;
    }
    const deposit = activeAtEnd ? receipt.amount : 0;
    accept(receipt.date, activeAtEnd, deposit, () => ({
      id: `receipt:${receipt.id}`,
      kind: receipt.kind === "payment" ? "payment" : "receipt",
      sourceId: receipt.id,
      date: receipt.date,
      number: receiptRefDisplay(receipt.method, receipt.checkNumber, receipt.number),
      party: receipt.receivedFrom,
      bankId: receipt.bankId,
      payment: 0,
      deposit,
      status: activeAtEnd && voided ? "posted" : receipt.status,
      memo: receipt.memo,
      recon: !activeAtEnd ? "pending" : (receipt.recon ?? "pending"),
      counts: activeAtEnd,
      reschedulable: !voided && receipt.status === "posted" && receipt.recon !== "reconciled",
      reassignable: !voided && receipt.recon !== "reconciled",
      method: receipt.method,
      createdAt: receipt.createdAt ?? 0,
    }));
  }

  for (const bill of data.bills) {
    const voided = bill.status === "void";
    const party = vendorName.get(bill.vendorId) ?? bill.number;
    for (const pay of bill.payments) {
      if (!includeBank(pay.bankId)) continue;
      const fb = freezeByBank.get(pay.bankId) ?? "";
      const revDate = reversalDateBySource.get(pay.journalId) || "";
      if (voided) {
        const activeAtEnd = Boolean(revDate) && Boolean(dateTo) && revDate > dateTo;
        const crossedBoundary =
          !activeAtEnd &&
          Boolean(revDate) &&
          ((Boolean(dateFrom) && pay.date < dateFrom && revDate >= dateFrom) ||
            (Boolean(fb) && pay.date <= fb && revDate > fb));
        if (activeAtEnd) {
          accept(pay.date, true, -pay.amount, () => ({
            id: `billpay:${pay.id}`,
            kind: "bill-payment",
            sourceId: pay.id,
            date: pay.date,
            number: bill.number,
            party,
            bankId: pay.bankId,
            payment: pay.amount,
            deposit: 0,
            status: "partial",
            memo: bill.memo,
            recon: pay.recon ?? "pending",
            counts: true,
            reschedulable: false,
            reassignable: false,
            createdAt: journalCreated.get(pay.journalId) ?? 0,
          }));
        } else if (crossedBoundary) {
          if (!fb || pay.date > fb) opening -= pay.amount;
          accept(revDate, true, pay.amount, () => ({
            id: `billpay-rev:${pay.id}`,
            kind: "bill-payment",
            sourceId: pay.id,
            date: revDate,
            number: bill.number,
            party,
            bankId: pay.bankId,
            payment: 0,
            deposit: pay.amount,
            status: "void",
            memo: bill.memo ? `Void reversal — ${bill.memo}` : "Void reversal",
            recon: "pending",
            counts: true,
            reschedulable: false,
            reassignable: false,
            createdAt: journalCreated.get(pay.journalId) ?? 0,
          }));
        }
        continue;
      }
      accept(pay.date, true, -pay.amount, () => ({
        id: `billpay:${pay.id}`,
        kind: "bill-payment",
        sourceId: pay.id,
        date: pay.date,
        number: bill.number,
        party,
        bankId: pay.bankId,
        payment: pay.amount,
        deposit: 0,
        status: bill.status,
        memo: bill.memo,
        recon: pay.recon ?? "pending",
        counts: true,
        reschedulable: (pay.recon ?? "pending") !== "reconciled",
        reassignable: (pay.recon ?? "pending") !== "reconciled",
        createdAt: journalCreated.get(pay.journalId) ?? 0,
      }));
    }
  }

  const manualJournalIds = new Set(
    data.journals.filter((j) => j.sourceType === "manual").map((j) => j.id),
  );
  for (const journal of data.journals) {
    const isManualReversal =
      journal.sourceType === "reversal" &&
      (Boolean(journal.reconByBank) ||
        Boolean(journal.sourceId && manualJournalIds.has(journal.sourceId)));
    if (
      journal.sourceType !== "deposit" &&
      journal.sourceType !== "expense" &&
      journal.sourceType !== "transfer" &&
      journal.sourceType !== "manual" &&
      !isManualReversal
    ) {
      continue;
    }
    for (const line of journal.lines) {
      const lineBankId = accountBank.get(line.accountId);
      if (!lineBankId) continue;
      if (!includeBank(lineBankId)) continue;
      const inbound = line.debit > 0;
      const amount = inbound ? line.debit : line.credit;
      const legRecon = journalLegRecon(journal, lineBankId);
      // Edit/move locks if any transfer leg is reconciled (shared journal date/amount).
      const locked =
        journal.sourceType === "transfer"
          ? journalAnyLegReconciled(journal)
          : legRecon === "reconciled";
      const isManual = journal.sourceType === "manual" || isManualReversal;
      const kind: CashLineKind = isManual
        ? inbound
          ? "deposit"
          : "expense"
        : (journal.sourceType as CashLineKind);
      accept(journal.date, true, inbound ? amount : -amount, () => ({
        id: isManual
          ? `journal:${journal.id}:${lineBankId}:${line.id}`
          : `journal:${journal.id}:${lineBankId}`,
        kind,
        sourceId: journal.id,
        date: journal.date,
        number: "",
        party: journal.description,
        bankId: lineBankId,
        payment: inbound ? 0 : amount,
        deposit: inbound ? amount : 0,
        status: journal.sourceType === "transfer" ? "internal" : "posted",
        memo: line.memo,
        recon: legRecon,
        counts: true,
        reschedulable: !locked && !isManual,
        reassignable: !locked && !isManual,
        createdAt: journal.createdAt ?? 0,
      }));
    }
  }

  const order = data.registerOrder ?? {};
  lines.sort((a, b) => compareCashLines(a, b, order));
  return { opening, lines, freezeThrough, closeJournalId };
}

/** Stable passbook order: date, then registerOrder (fallback createdAt), then id. */
export function compareCashLines(
  a: CashLine,
  b: CashLine,
  order: Record<string, number> = {},
): number {
  const byDate = a.date.localeCompare(b.date);
  if (byDate !== 0) return byDate;
  const oa = order[a.id];
  const ob = order[b.id];
  if (oa != null && ob != null && oa !== ob) return oa - ob;
  if (oa != null && ob == null) return -1;
  if (oa == null && ob != null) return 1;
  const byCreated = (a.createdAt ?? 0) - (b.createdAt ?? 0);
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

function pruneOrderMap(
  prev: Record<string, number>,
  lines: ReadonlyArray<{ id: string; kind: string }>,
): Record<string, number> {
  const live = new Set(lines.filter((l) => l.kind !== "opening").map((l) => l.id));
  const next: Record<string, number> = {};
  for (const [k, v] of Object.entries(prev)) {
    if (live.has(k) && typeof v === "number" && Number.isFinite(v)) next[k] = v;
  }
  return next;
}

/** Drop registerOrder keys that no longer map to a cash line. */
export function pruneRegisterOrder(data: FinanceData): Record<string, number> {
  const probe: FinanceData = { ...data, registerOrder: {} };
  return pruneOrderMap(data.registerOrder ?? {}, cashBook(probe).lines);
}

/** Fill missing CashLine ids with stable defaults (date → createdAt → id). Prunes orphans; does not reshuffle existing keys. */
export function ensureRegisterOrder(data: FinanceData): Record<string, number> {
  const probe: FinanceData = { ...data, registerOrder: {} };
  const { lines } = cashBook(probe);
  const prev = pruneOrderMap(data.registerOrder ?? {}, lines);
  let max = -1;
  for (const v of Object.values(prev)) {
    if (typeof v === "number" && Number.isFinite(v) && v > max) max = v;
  }
  const next = { ...prev };
  for (const line of lines) {
    if (line.kind === "opening") continue;
    if (next[line.id] == null) next[line.id] = ++max;
  }
  return next;
}

export type ArrangePlace = "before" | "after";

/**
 * Place `lineId` before/after `targetId` in passbook order.
 * Transfer legs move as a block (preserve relative out/in order) so All-banks stays consecutive.
 * If dates differ, caller should reschedule first (or use arrangeCashLine in actions).
 * Renumbers every non-opening line so relative order stays dense and durable (orphans dropped).
 */
export function applyRegisterOrderPlacement(
  data: FinanceData,
  lineId: string,
  targetId: string,
  place: ArrangePlace,
): Record<string, number> {
  const order = ensureRegisterOrder(data);
  const { lines } = cashBook({ ...data, registerOrder: order });
  const ids = lines.filter((l) => l.kind !== "opening").map((l) => l.id);
  if (!ids.includes(lineId) || lineId === targetId) return order;

  const moved = lines.find((l) => l.id === lineId);
  const mateId =
    moved?.kind === "transfer"
      ? lines.find((l) => l.kind === "transfer" && l.sourceId === moved.sourceId && l.id !== lineId)
          ?.id
      : undefined;

  // Block preserves prior relative order of the two transfer legs.
  const block: string[] = [lineId];
  if (mateId && ids.includes(mateId)) {
    const lineIdx = ids.indexOf(lineId);
    const mateIdx = ids.indexOf(mateId);
    if (mateIdx < lineIdx) block.unshift(mateId);
    else block.push(mateId);
  }

  // Dropping on the mate: no-op (legs already a unit).
  if (mateId && targetId === mateId) return order;

  const without = ids.filter((id) => !block.includes(id));
  const at = without.indexOf(targetId);
  if (at < 0) return order;
  const insertAt = place === "before" ? at : at + 1;
  without.splice(insertAt, 0, ...block);
  const next: Record<string, number> = {};
  without.forEach((id, i) => {
    next[id] = i;
  });
  return next;
}

export function dropPlaceFromPoint(clientY: number, top: number, height: number): ArrangePlace {
  return clientY < top + height / 2 ? "before" : "after";
}

export function cashRegisterLines(data: FinanceData, bankId?: string): CashLine[] {
  return cashBook(data, bankId).lines;
}

export function withOpening(
  lines: CashLine[],
  opening: number,
  asOf?: { date?: string; forward?: boolean; closedThrough?: string },
): CashLine[] {
  if (opening === 0 && !asOf?.closedThrough) return lines;
  const closed = asOf?.closedThrough?.trim() ?? "";
  const row: CashLine = {
    id: "opening",
    kind: "opening",
    sourceId: "",
    date: closed || asOf?.date || "",
    number: "",
    party: closed
      ? `Closed through ${format(parseISO(closed), "MMM d, yyyy")}`
      : asOf?.forward
        ? "Balance forward"
        : "Opening balance",
    bankId: "",
    payment: opening < 0 ? -opening : 0,
    deposit: opening > 0 ? opening : 0,
    status: "",
    memo: closed ? "Posted close" : "",
    recon: "pending",
    counts: true,
    reschedulable: false,
    reassignable: false,
  };
  return [row, ...lines];
}

export function withRunningBalance(lines: CashLine[]): BalancedCashLine[] {
  let balance = 0;
  return lines.map((line) => {
    if (line.counts) balance += line.deposit - line.payment;
    return { ...line, balance };
  });
}

export function filterDirection(lines: CashLine[], direction: CashDirection): CashLine[] {
  if (direction === "in") return lines.filter((l) => l.kind === "opening" || l.deposit > 0);
  if (direction === "out") return lines.filter((l) => l.kind === "opening" || l.payment > 0);
  return lines;
}

export function groupByDate(lines: CashLine[]): Array<{ date: string; lines: CashLine[] }> {
  const map = new Map<string, CashLine[]>();
  for (const line of lines) {
    if (line.kind === "opening") continue;
    const bucket = map.get(line.date) ?? [];
    bucket.push(line);
    map.set(line.date, bucket);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, group]) => ({ date, lines: group }));
}

export function boardDates(lines: CashLine[], extra: string[]): string[] {
  const today = todayIso();
  const set = new Set<string>(extra);
  for (const line of lines) {
    if (line.date) set.add(line.date);
  }
  for (let i = 0; i <= 3; i += 1) set.add(shiftIso(today, i));
  return [...set].sort();
}

export function rescheduleKind(
  kind: CashLineKind,
): "check" | "receipt" | "bill-payment" | "transfer" | "deposit" | "expense" | null {
  if (kind === "check") return "check";
  if (kind === "receipt" || kind === "payment") return "receipt";
  if (kind === "bill-payment") return "bill-payment";
  if (kind === "transfer" || kind === "deposit" || kind === "expense") return kind;
  return null;
}

export function isTransferMate(line: CashLine, sourceId: string | null | undefined): boolean {
  return line.kind === "transfer" && Boolean(sourceId) && line.sourceId === sourceId;
}

export function transferDragCaption(line: CashLine): string {
  return line.kind === "transfer" ? "Transfer · both banks" : line.party || cashLineTypeLabel(line);
}

export function totals(lines: CashLine[]): { inflow: number; outflow: number; net: number } {
  const inflow = lines.filter((l) => l.kind !== "opening").reduce((s, l) => s + l.deposit, 0);
  const outflow = lines.filter((l) => l.kind !== "opening").reduce((s, l) => s + l.payment, 0);
  return { inflow, outflow, net: inflow - outflow };
}

export type CashTypeFilter = "all" | Exclude<CashLineKind, "opening">;

export const TYPE_FILTERS: Array<{ value: CashTypeFilter; label: string }> = [
  { value: "all", label: "All types" },
  { value: "check", label: "Check" },
  { value: "payment", label: "Receipt" },
  { value: "receipt", label: "Direct Sale" },
  { value: "bill-payment", label: "Vendor Pay" },
  { value: "deposit", label: "Deposit" },
  { value: "expense", label: "Expense" },
  { value: "transfer", label: "Transfer" },
];

export function filterCashLines(
  lines: CashLine[],
  q: {
    name?: string;
    number?: string;
    type?: CashTypeFilter;
    dateFrom?: string;
    dateTo?: string;
    bankId?: string;
    amount?: string;
  },
): CashLine[] {
  const name = (q.name ?? "").trim().toLowerCase();
  const number = (q.number ?? "").trim().toLowerCase().replace(/^#/, "").replace(/\s+/g, "");
  const type = q.type && q.type !== "all" ? q.type : "";
  const dateFrom = q.dateFrom?.trim() ?? "";
  const dateTo = q.dateTo?.trim() ?? "";
  const bankId = q.bankId?.trim() ?? "";
  const amountQ = (q.amount ?? "").trim();
  const amountCents = amountQ ? parseAmountToCents(amountQ) : 0;
  return lines.filter((line) => {
    if (line.kind === "opening") return !name && !number && !type && !amountQ;
    if (type && line.kind !== type) return false;
    if (name) {
      const hay =
        `${line.party} ${line.memo} ${line.number} ${cashLineTypeLabel(line)}`.toLowerCase();
      const numHay = line.number.toLowerCase().replace(/^#/, "").replace(/\s+/g, "");
      const numNeedle = name.replace(/^#/, "").replace(/\s+/g, "");
      if (!hay.includes(name) && !numHay.includes(numNeedle)) return false;
    }
    if (number) {
      const hay = line.number.toLowerCase().replace(/^#/, "").replace(/\s+/g, "");
      if (!hay.includes(number)) return false;
    }
    if (dateFrom && line.date && line.date < dateFrom) return false;
    if (dateTo && line.date && line.date > dateTo) return false;
    if (bankId && line.bankId !== bankId) return false;
    if (amountQ) {
      const values = [line.payment, line.deposit].filter((v) => v > 0);
      const match = values.some(
        (v) =>
          v === amountCents ||
          v === Math.round(Number(amountQ.replace(/,/g, ""))) ||
          String(v / 100).includes(amountQ.replace(/,/g, "")),
      );
      if (!match) return false;
    }
    return true;
  });
}

export function deletableLines(lines: CashLine[]): CashLine[] {
  return lines.filter(
    (line) => line.kind !== "opening" && Boolean(line.sourceId) && line.reassignable,
  );
}

export function movableLines(lines: CashLine[]): CashLine[] {
  return lines.filter((line) => line.reassignable && Boolean(line.sourceId));
}

export interface CalendarDay {
  date: string;
  inMonth: boolean;
  today: boolean;
  inflow: number;
  outflow: number;
  net: number;
  count: number;
  lines: CashLine[];
}

export function monthLabel(month: string): string {
  const date = parseISO(`${month}-01`);
  return format(date, "MMMM yyyy");
}

export function shiftMonth(month: string, delta: number): string {
  return format(addMonths(parseISO(`${month}-01`), delta), "yyyy-MM");
}

export function calendarGridRange(month: string): { from: string; to: string } {
  const monthStart = startOfMonth(parseISO(`${month}-01`));
  const from = startOfWeek(monthStart, { weekStartsOn: 0 });
  const to = endOfWeek(endOfMonth(monthStart), { weekStartsOn: 0 });
  return { from: format(from, "yyyy-MM-dd"), to: format(to, "yyyy-MM-dd") };
}

export function cashCalendar(lines: CashLine[], month: string): CalendarDay[] {
  const today = todayIso();
  const monthStart = startOfMonth(parseISO(`${month}-01`));
  const gridStart = startOfWeek(monthStart, { weekStartsOn: 0 });
  const gridEnd = endOfWeek(endOfMonth(monthStart), { weekStartsOn: 0 });
  const byDate = new Map<string, CashLine[]>();
  for (const line of lines) {
    if (line.kind === "opening" || !line.date) continue;
    const bucket = byDate.get(line.date) ?? [];
    bucket.push(line);
    byDate.set(line.date, bucket);
  }
  return eachDayOfInterval({ start: gridStart, end: gridEnd }).map((day) => {
    const date = format(day, "yyyy-MM-dd");
    const group = byDate.get(date) ?? [];
    const inflow = group.reduce((s, l) => s + l.deposit, 0);
    const outflow = group.reduce((s, l) => s + l.payment, 0);
    return {
      date,
      inMonth: date.startsWith(month),
      today: date === today,
      inflow,
      outflow,
      net: inflow - outflow,
      count: group.length,
      lines: group,
    };
  });
}
