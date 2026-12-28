import { newId } from "./ids";
import { dueDateFromTerms, formatMoney, stepMonthAnchored, todayIso } from "./format";
import { runtimeDevicePhrase } from "../runtime";
import {
  bankBookBalance,
  billBalance,
  invoiceBalance,
  invoiceTax,
  invoiceTotal,
  makeJournal,
  receiptTotal,
  reverseJournal,
  invoiceSubtotal,
} from "./ledger";
import { computeAccountTotals } from "./index-cache";
import type {
  AccountType,
  Bank,
  Bill,
  BudgetItem,
  CheckRecord,
  CheckStatus,
  Customer,
  Employee,
  FinanceData,
  Invoice,
  InvoiceLine,
  Receipt,
  ReceiptMethod,
  RecurringItem,
  Settings,
  StatutoryToggles,
  Vendor,
} from "./types";
import {
  ALL_STATUTORY_OFF,
  ALL_STATUTORY_ON,
  DEFAULT_REGIONAL_MODULES,
  hasAnyStatutoryForRegime,
  isEmployeeShadowVendor,
  parseForecastDays,
  resolveStatutoryToggles,
} from "./types";
import {
  employeePayAlreadyPosted,
  periodPayAmount,
  PH_PAYROLL_CODES,
  salariedPayAlreadyPosted,
  staffPayrollLumpCovers,
} from "./tax/ph-payroll";
import { activePayrollRegime, computeCompanyPayroll } from "./tax/statutory-payroll";
import { ensureSystemAccounts } from "./normalize";
import { archiveClosedYear, packedThrough } from "./year-archive";
import { capAuditEvents } from "./audit-cap";
import {
  applyRegisterOrderPlacement,
  cashBook,
  nextUnusedCheckNumber,
  pruneRegisterOrder,
  type ArrangePlace,
  type CashLineKind,
} from "./register";
import { methodNeedsReference, methodLabel } from "./methods";
import {
  bookBalanceOn,
  explainedDifference,
  isReconAdj,
  lastReconBefore,
  lineOnFinishedRecon,
  namedFromCash,
  namedReconLines,
  reconBeginning,
  reconDifference,
  reconExplain,
  reconcileSnapshot,
  recsForBank,
  unclearedAge,
  unclearedLines,
} from "./reconcile";
import { closeChecklist, closeTotals } from "./close";
import {
  journalAnyLegReconciled,
  journalLegRecon,
  type AuditEvent,
  type CloseSnapshot,
  type ReceiptApplication,
  type ReconStatement,
} from "./types";

function assertOpenPeriod(data: FinanceData, date: string): boolean {
  const closed = (data.settings?.closedThrough ?? "").trim();
  if (closed && date && date <= closed) {
    if (data.settings?.allowEditClosedPeriods === true) return true;
    throw new Error(
      `Books are closed through ${closed}. Enable "Allow editing closed periods" in Options to override.`,
    );
  }
  return false;
}

function finalizePeriodMutation(
  next: FinanceData,
  prev: FinanceData,
  dates: Array<string | undefined>,
  action: string,
  detail: string,
): FinanceData {
  const closed = (prev.settings?.closedThrough ?? "").trim();
  if (!closed || prev.settings?.allowEditClosedPeriods !== true) return next;
  const touchedClosed = dates.filter((d): d is string => Boolean(d) && d! <= closed);
  if (touchedClosed.length === 0) return next;

  // Refresh affected active closeHistory snapshots so Register & Forecast never drift from GL after closed-period overrides.
  let synced = next;
  if ((next.closeHistory ?? []).length > 0) {
    const earliest = touchedClosed.reduce((min, cur) => (cur < min ? cur : min), touchedClosed[0]);
    const refreshedHistory = next.closeHistory.map((snap) => {
      if (snap.reopenedAt || !snap.through || earliest > snap.through) return snap;
      const fresh = closeTotals(next, snap.through);
      return {
        ...snap,
        banks: fresh.banks,
        ar: fresh.ar,
        ap: fresh.ap,
        tbDebit: fresh.tbDebit,
        tbCredit: fresh.tbCredit,
      };
    });
    synced = { ...next, closeHistory: refreshedHistory };
  }

  return appendAudit(synced, "closed-override", `${action}: ${detail} (closed through ${closed})`, {
    old: closed,
    new: touchedClosed[0] ?? "",
  });
}

function assertPositiveCents(raw: unknown, label = "Amount"): number {
  const n = Math.round(Number(raw));
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${label} must be greater than zero`);
  return n;
}

function assertActiveBank(data: FinanceData, bankId: string, label = "Bank"): Bank {
  const bank = data.banks.find((b) => b.id === bankId);
  if (!bank) throw new Error(`${label} not found`);
  if (bank.archived) {
    throw new Error(`${bank.nickname || label} is archived. Unarchive it in Banks before posting.`);
  }
  return bank;
}

function assertCategoryAccount(
  data: FinanceData,
  accountId: string,
  label = "Account",
  taxRate = 0,
) {
  const acct = data.accounts.find((a) => a.id === accountId);
  if (!acct) throw new Error(`${label} not found`);
  if (acct.bankId) {
    throw new Error(
      "Choose a non-bank category account (use Transfer to move cash between banks).",
    );
  }
  if (acct.code === "1200" || acct.code === "2000") {
    throw new Error(
      `Direct posting to ${acct.code} ${acct.name} is blocked — use Invoices/Receipts for AR or Bills/Pay Bill for AP so subledgers stay accurate.`,
    );
  }
  if (taxRate > 0 && (acct.code === "1300" || acct.code === "2200")) {
    throw new Error(
      `Cannot apply VAT on top of ${acct.code} ${acct.name} — choose an expense or asset account, or set tax to 0% for a VAT remittance.`,
    );
  }
  return acct;
}

function assertReversalsOpen(
  data: FinanceData,
  originalJournalIds: Array<string | undefined>,
  explicitReversalIds: Array<string | undefined> = [],
): string[] {
  const origSet = new Set(originalJournalIds.filter((id): id is string => Boolean(id)));
  const expSet = new Set(explicitReversalIds.filter((id): id is string => Boolean(id)));
  const dates: string[] = [];
  for (const j of data.journals) {
    if (
      expSet.has(j.id) ||
      (j.sourceType === "reversal" && j.sourceId && origSet.has(j.sourceId))
    ) {
      assertOpenPeriod(data, j.date);
      dates.push(j.date);
    }
  }
  return dates;
}

function dropLineFromReconHistory(
  data: FinanceData,
  kind: string,
  sourceId: string,
  bankId?: string,
): FinanceData {
  if (!data.reconHistory?.length) return data;
  let changed = false;
  const touchedBanks = new Set<string>();
  const reconHistory = data.reconHistory.map((rec) => {
    if (bankId && rec.bankId !== bankId) return rec;
    const isMatch = (l: { kind: string; sourceId: string }) =>
      l.sourceId === sourceId && (l.kind === kind || kind === "transfer");
    const filtered = rec.lines.filter((l) => !isMatch(l));
    if (filtered.length === rec.lines.length) return rec;
    changed = true;
    touchedBanks.add(rec.bankId);
    const droppedKeys = new Set(rec.lines.filter(isMatch).map((l) => `${l.kind}:${l.sourceId}`));
    let removedIn = 0;
    let removedOut = 0;
    for (const cl of cashBook(data, rec.bankId).lines) {
      if (droppedKeys.has(`${cl.kind}:${cl.sourceId}`)) {
        removedIn += cl.deposit;
        removedOut += cl.payment;
      }
    }
    const nextClearedIn = Math.max(0, rec.clearedIn - removedIn);
    const nextClearedOut = Math.max(0, rec.clearedOut - removedOut);
    const nextStatementEnding = rec.statementEnding - (removedIn - removedOut);
    return {
      ...rec,
      lines: filtered,
      clearedIn: nextClearedIn,
      clearedOut: nextClearedOut,
      statementEnding: nextStatementEnding,
    };
  });
  if (!changed) return data;
  const banks = data.banks.map((b) => {
    if (!touchedBanks.has(b.id)) return b;
    const latest = reconHistory
      .filter((r) => r.bankId === b.id)
      .sort((a, c) =>
        c.statementDate !== a.statementDate
          ? c.statementDate.localeCompare(a.statementDate)
          : c.finishedAt - a.finishedAt,
      )[0];
    if (!latest) return b;
    return { ...b, lastStatementEnding: latest.statementEnding };
  });
  return { ...data, banks, reconHistory };
}

function assertCanMutateCashLine(
  data: FinanceData,
  opts: {
    kind: string;
    sourceId: string;
    bankId?: string;
    dates: Array<string | undefined>;
    allowReconciled?: boolean;
  },
): void {
  if (!opts.allowReconciled) {
    assertUnlocked(data, opts.kind, opts.sourceId, opts.bankId);
    const locked = lineOnFinishedRecon(data, opts.kind, opts.sourceId, opts.bankId);
    if (locked) {
      throw new Error(
        `This line is reconciled on the ${locked.statementDate} statement. Undo that statement in Reconcile first before changing its date, bank, or amount.`,
      );
    }
  }
  for (const d of opts.dates) {
    if (d) assertOpenPeriod(data, d);
  }
}

/** Strictly typed input contracts replacing legacy untyped bags across UI/store callers. */
export interface LineItemInput {
  id?: string;
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface AddBankInput {
  id?: string;
  name: string;
  nickname?: string;
  accountNumber: string;
  openingBalance: number;
  date?: string;
  isSafekeeping?: boolean;
  parentBankId?: string;
}

export interface AddAccountInput {
  id?: string;
  name: string;
  type?: AccountType;
}

export type AddCustomerInput = Omit<Customer, "id" | "sortOrder"> & {
  id?: string;
  sortOrder?: number;
};
export type AddVendorInput = Omit<Vendor, "id" | "sortOrder"> & { id?: string; sortOrder?: number };

export interface IssueCheckInput {
  bankId: string;
  payee?: string;
  vendorId?: string;
  accountId: string;
  amount: number;
  issueDate: string;
  postDate?: string;
  memo?: string;
  checkNumber?: string;
  taxRate?: number;
}

export interface CreateInvoiceInput {
  customerId: string;
  date: string;
  dueDate: string;
  lines: LineItemInput[];
  taxRate?: number;
  status?: Invoice["status"];
  notes?: string;
}

export interface RecordInvoicePaymentInput {
  invoiceId: string;
  date: string;
  amount: number;
  bankId: string;
  memo?: string;
  method?: ReceiptMethod;
  checkNumber?: string;
}

export interface ApplyCustomerPaymentsInput {
  date: string;
  bankId: string;
  memo?: string;
  method?: ReceiptMethod;
  checkNumber?: string;
  applications: Array<{ invoiceId: string; amount: number }>;
}

export interface CreateCashSaleInput {
  date: string;
  bankId: string;
  receivedFrom?: string;
  customerId?: string;
  lines: LineItemInput[];
  taxRate?: number;
  taxInclusive?: boolean;
  notes?: string;
  method?: ReceiptMethod;
  checkNumber?: string;
}

export interface CreateBillInput {
  vendorId: string;
  date: string;
  dueDate: string;
  amount: number;
  accountId: string;
  memo?: string;
  reference?: string;
  taxRate?: number;
}

export interface PayBillInput {
  billId: string;
  date: string;
  amount: number;
  bankId: string;
}

export interface AddDepositInput {
  date: string;
  bankId: string;
  amount: number;
  accountId?: string;
  description?: string;
  memo?: string;
}

export interface AddExpenseInput {
  date: string;
  bankId: string;
  amount: number;
  accountId: string;
  vendorId?: string;
  description?: string;
  memo?: string;
  taxRate?: number;
}

export interface TransferBanksInput {
  date: string;
  amount: number;
  fromId?: string;
  fromBankId?: string;
  toId?: string;
  toBankId?: string;
  memo?: string;
}

export interface PatchJournalAmountInput {
  date?: string;
  description?: string;
  amount?: number;
  debitAccountId?: string;
  creditAccountId?: string;
  memo?: string;
}

export interface UpdateJournalEntryInput {
  date?: string;
  amount?: number;
  description?: string;
  memo?: string;
  accountId?: string;
  bankId?: string;
  fromBankId?: string;
  toBankId?: string;
  taxRate?: number;
  allowReconciled?: boolean;
}

export interface UpdateBillPaymentPatch {
  date?: string;
  amount?: number;
  bankId?: string;
  memo?: string;
  allowReconciled?: boolean;
}

export interface UpdateInvoicePatch {
  date?: string;
  dueDate?: string;
  notes?: string;
  taxRate?: number;
  status?: Invoice["status"];
  lines?: Array<Partial<LineItemInput>>;
  restore?: boolean;
}

export interface ReassignCashBankInput {
  kind: string;
  sourceId: string;
  bankId: string;
  fromBankId?: string;
}

export interface SetCashReconInput {
  kind: string;
  sourceId: string;
  bankId?: string;
  recon: "pending" | "cleared" | "reconciled";
}

export interface AddEmployeeInput {
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  payType?: Employee["payType"];
  rate?: number;
  bankId?: string;
  hireDate?: string;
  payPeriod?: Employee["payPeriod"];
  statutory?: boolean;
  statutoryItems?: Partial<StatutoryToggles>;
  active?: boolean;
  notes?: string;
}

type CashPick = {
  kind: string;
  sourceId: string;
  bankId?: string;
  fromBankId?: string;
  recon?: string;
  date?: string;
};

export function addBank(data: FinanceData, input: AddBankInput): FinanceData {
  const bankId = input.id || newId();
  const accountId = newId();
  const usedCodes = new Set(data.accounts.map((a) => a.code));
  let codeNum = 1e3 + data.banks.length * 10;
  while (usedCodes.has(String(codeNum))) codeNum += 10;
  const opDate = input.date ?? todayIso();
  if (input.openingBalance !== 0) assertOpenPeriod(data, opDate);
  const bank: Bank = {
    id: bankId,
    name: input.name,
    nickname: input.nickname || input.name,
    accountNumber: input.accountNumber,
    openingBalance: input.openingBalance,
    accountId,
    archived: false,
    ...(input.isSafekeeping ? { isSafekeeping: true } : {}),
    ...(input.parentBankId ? { parentBankId: input.parentBankId } : {}),
  };
  const equity = data.accounts.find((a) => a.code === "3000");
  if (!equity) throw new Error("Opening equity account missing");
  const journals = [...data.journals];
  if (input.openingBalance !== 0)
    journals.push(
      makeJournal({
        date: opDate,
        description: `Opening balance — ${bank.nickname}`,
        sourceType: "opening",
        sourceId: bankId,
        lines: [
          {
            accountId,
            debit: Math.max(0, input.openingBalance),
            credit: Math.max(0, -input.openingBalance),
          },
          {
            accountId: equity.id,
            debit: Math.max(0, -input.openingBalance),
            credit: Math.max(0, input.openingBalance),
          },
        ],
      }),
    );
  const acctLabel = input.isSafekeeping
    ? `Cash — ${bank.nickname} (Safekeeping)`
    : `Cash — ${bank.nickname}`;
  const next: FinanceData = {
    ...data,
    banks: [...data.banks, bank],
    accounts: [
      ...data.accounts,
      {
        id: accountId,
        code: String(codeNum),
        name: acctLabel,
        type: "asset",
        bankId,
        system: true,
      },
    ],
    journals,
    nextNumbers: {
      ...data.nextNumbers,
      check: {
        ...data.nextNumbers.check,
        [bankId]: 1,
      },
    },
  };
  return input.openingBalance !== 0
    ? finalizePeriodMutation(next, data, [opDate], "add-bank", bank.nickname)
    : next;
}
export function addSafekeepingForBank(data: FinanceData, parentBankId: string): FinanceData {
  const parent = data.banks.find((b) => b.id === parentBankId);
  if (!parent) throw new Error("Parent bank not found.");
  if (parent.isSafekeeping)
    throw new Error("Cannot create safekeeping under a safekeeping account.");
  if (data.banks.some((b) => !b.archived && b.isSafekeeping && b.parentBankId === parent.id)) {
    throw new Error(`${parent.nickname} already has an active -SK safekeeping account.`);
  }
  const baseLabel = (parent.nickname || parent.name).trim();
  const nickname = `${baseLabel}-SK`;
  const next = addBank(data, {
    name: `${parent.name} — Safekeeping`,
    nickname,
    accountNumber: "Safekeeping",
    openingBalance: 0,
    isSafekeeping: true,
    parentBankId: parent.id,
  });
  return appendAudit(next, "add-safekeeping", `Created ${nickname} linked to ${baseLabel}`);
}
export function addAccount(data: FinanceData, input: AddAccountInput): FinanceData {
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Name the account.");
  const type = input.type || "expense";
  const id = input.id || newId();
  const prefix =
    type === "income"
      ? 4000
      : type === "asset"
        ? 1000
        : type === "liability"
          ? 2000
          : type === "equity"
            ? 3000
            : 5000;
  const used = new Set(data.accounts.map((a) => a.code));
  let n = prefix + 10;
  while (used.has(String(n))) n += 10;
  return {
    ...data,
    accounts: [...data.accounts, { id, code: String(n), name, type, system: false }],
  };
}
export function updateBank(data: FinanceData, id: string, patch: Partial<Bank>): FinanceData {
  const bank = data.banks.find((b) => b.id === id);
  if (!bank) return data;
  if (patch.archived === true && !bank.archived) {
    const glBal = bankBookBalance(data, id);
    if (glBal !== 0) {
      throw new Error(
        `Cannot archive ${bank.nickname}: book balance is ${formatMoney(glBal, data.settings.currency)}. Transfer or zero the balance first so GL and Register stay aligned.`,
      );
    }
    const pendingChks = data.checks.filter((c) => c.bankId === id && c.status === "pending").length;
    if (pendingChks > 0) {
      throw new Error(
        `Cannot archive ${bank.nickname}: ${pendingChks} pending ${pendingChks === 1 ? "check remains" : "checks remain"}. Clear or void them first.`,
      );
    }
    const unclearedCount = cashBook(data, id).lines.filter(
      (l) => l.counts && l.kind !== "opening" && l.recon !== "reconciled",
    ).length;
    if (unclearedCount > 0) {
      throw new Error(
        `Cannot archive ${bank.nickname}: ${unclearedCount} unreconciled ${unclearedCount === 1 ? "entry remains" : "entries remain"}. Finish reconciling through $0 first.`,
      );
    }
  }
  const nextBank = { ...bank, ...patch };
  const nextLabel = (nextBank.nickname || nextBank.name || "").trim();
  const prevLabel = (bank.nickname || bank.name || "").trim();
  const syncAcct =
    ((Boolean(nextLabel) && nextLabel !== prevLabel) ||
      nextBank.isSafekeeping !== bank.isSafekeeping) &&
    Boolean(bank.accountId);
  const acctName = nextBank.isSafekeeping
    ? `Cash — ${nextLabel} (Safekeeping)`
    : `Cash — ${nextLabel}`;
  const next = {
    ...data,
    banks: data.banks.map((b) => (b.id === id ? nextBank : b)),
    accounts: syncAcct
      ? data.accounts.map((a) => (a.id === bank.accountId ? { ...a, name: acctName } : a))
      : data.accounts,
  };
  return patch.archived !== undefined && patch.archived !== bank.archived
    ? appendAudit(
        next,
        patch.archived ? "archive-bank" : "unarchive-bank",
        `${patch.archived ? "Archived" : "Unarchived"} ${bank.nickname}`,
      )
    : next;
}
export function removeBank(data: FinanceData, id: string): FinanceData {
  const bank = data.banks.find((b) => b.id === id);
  if (!bank) throw new Error("Bank not found");
  if (data.banks.some((b) => b.parentBankId === id)) {
    throw new Error("A safekeeping (-SK) account links to this bank. Remove or unlink that first.");
  }
  if (data.checks.some((c) => c.bankId === id))
    throw new Error("This bank still has checks. Delete those first.");
  if (data.receipts.some((r) => r.bankId === id && r.status !== "void"))
    throw new Error("This bank still has receipts. Delete those first.");
  if (data.invoices.some((i) => i.payments.some((p) => p.bankId === id)))
    throw new Error("This bank collected invoice payments. Delete those receipts first.");
  if (data.bills.some((b) => b.payments.some((p) => p.bankId === id)))
    throw new Error("This bank paid vendor bills. Delete those payments first.");
  if ((data.employees ?? []).some((e) => e.bankId === id))
    throw new Error("Employees still point to this bank. Reassign them first.");
  if ((data.recurrences ?? []).some((r) => r.bankId === id))
    throw new Error("Recurring items still point to this bank. Update them first.");
  if ((data.reconHistory ?? []).some((r) => r.bankId === id))
    throw new Error("This bank has finished statements. Undo them first.");
  if (
    data.journals.filter(
      (j) => j.lines.some((l) => l.accountId === bank.accountId) && j.sourceType !== "opening",
    ).length > 0
  )
    throw new Error("This bank still has ledger activity.");
  const openingDates = data.journals
    .filter((j) => j.lines.some((l) => l.accountId === bank.accountId))
    .map((j) => j.date);
  for (const d of openingDates) assertOpenPeriod(data, d);
  const { [id]: _removed, ...checkNumbers } = data.nextNumbers.check;
  const next: FinanceData = {
    ...data,
    banks: data.banks.filter((b) => b.id !== id),
    accounts: data.accounts.filter((a) => a.id !== bank.accountId && a.bankId !== id),
    journals: data.journals.filter((j) => !j.lines.some((l) => l.accountId === bank.accountId)),
    nextNumbers: {
      ...data.nextNumbers,
      check: checkNumbers,
    },
  };
  return finalizePeriodMutation(next, data, openingDates, "remove-bank", bank.nickname);
}
export function addCustomer(data: FinanceData, input: AddCustomerInput): FinanceData {
  const sortOrder = data.customers.length;
  return {
    ...data,
    customers: [
      ...data.customers,
      {
        ...input,
        id: input.id ?? newId(),
        sortOrder: input.sortOrder ?? sortOrder,
      } as Customer,
    ],
  };
}
export function updateCustomer(
  data: FinanceData,
  id: string,
  patch: Partial<Customer>,
): FinanceData {
  return {
    ...data,
    customers: data.customers.map((c) =>
      c.id === id
        ? {
            ...c,
            ...patch,
          }
        : c,
    ),
  };
}
export function removeCustomer(data: FinanceData, id: string): FinanceData {
  if (data.invoices.some((i) => i.customerId === id && i.status !== "void"))
    throw new Error("This customer has invoices. Keep the record for the books.");
  if (data.receipts.some((r) => r.customerId === id && r.status !== "void"))
    throw new Error("This customer has receipts. Keep the record for the books.");
  return {
    ...data,
    customers: data.customers.filter((c) => c.id !== id),
  };
}
export function reorderCustomers(data: FinanceData, ids: string[]): FinanceData {
  return {
    ...data,
    customers: applyOrder(data.customers, ids),
  };
}
export function addVendor(data: FinanceData, input: AddVendorInput): FinanceData {
  const sortOrder = data.vendors.length;
  return {
    ...data,
    vendors: [
      ...data.vendors,
      {
        ...input,
        id: input.id ?? newId(),
        sortOrder: input.sortOrder ?? sortOrder,
      } as Vendor,
    ],
  };
}
export function updateVendor(data: FinanceData, id: string, patch: Partial<Vendor>): FinanceData {
  return {
    ...data,
    vendors: data.vendors.map((v) =>
      v.id === id
        ? {
            ...v,
            ...patch,
          }
        : v,
    ),
  };
}
export function removeVendor(data: FinanceData, id: string): FinanceData {
  if (data.bills.some((b) => b.vendorId === id && b.status !== "void"))
    throw new Error("This vendor has bills. Keep the record for the books.");
  if (
    data.checks.some((c) => c.vendorId === id && c.status !== "voided" && c.status !== "bounced")
  ) {
    throw new Error("This vendor has checks. Keep the record for the books.");
  }
  if ((data.journals ?? []).some((j) => j.sourceType === "expense" && j.vendorId === id)) {
    throw new Error("This vendor has direct expenses. Keep the record for the books.");
  }
  if ((data.recurrences ?? []).some((r) => r.vendorId === id)) {
    throw new Error("This vendor has recurring items. Remove those first.");
  }
  return {
    ...data,
    vendors: data.vendors.filter((v) => v.id !== id),
  };
}
export function reorderVendors(data: FinanceData, ids: string[]): FinanceData {
  return {
    ...data,
    vendors: applyOrder(data.vendors, ids),
  };
}
function applyOrder<T extends { id: string; sortOrder: number }>(items: T[], ids: string[]): T[] {
  const map = new Map(items.map((item) => [item.id, item]));
  const ordered: T[] = [];
  for (const id of ids) {
    const item = map.get(id);
    if (item) {
      ordered.push({
        ...item,
        sortOrder: ordered.length,
      });
      map.delete(id);
    }
  }
  for (const item of map.values())
    ordered.push({
      ...item,
      sortOrder: ordered.length,
    });
  return ordered;
}
export function bumpCheckCounter(prev: number, entered?: string): number {
  const raw = (entered ?? "").trim();
  if (!raw) return prev + 1;
  if (/^\d+$/.test(raw)) {
    const n = Number.parseInt(raw, 10);
    return Number.isSafeInteger(n) && n >= prev ? n + 1 : prev;
  }
  return prev;
}

export function issueCheck(data: FinanceData, input: IssueCheckInput): FinanceData {
  assertOpenPeriod(data, input.issueDate);
  const bank = assertActiveBank(data, input.bankId);
  const vendor = input.vendorId ? data.vendors.find((v) => v.id === input.vendorId) : undefined;
  if (input.vendorId && !vendor) {
    throw new Error("Selected vendor was not found.");
  }
  const payee = String(input.payee ?? vendor?.name ?? "").trim();
  if (!payee) {
    throw new Error("Enter a payee name, or pick a vendor.");
  }
  assertCategoryAccount(data, input.accountId, "Charge account");
  const amount = assertPositiveCents(input.amount);
  const taxRate = Math.max(0, Number(input.taxRate) || 0);
  const net = taxRate > 0 ? Math.round((amount * 100) / (100 + taxRate)) : amount;
  const tax = amount - net;
  const inputVat = tax > 0 ? data.accounts.find((a) => a.code === "1300") : undefined;
  if (tax > 0 && !inputVat) throw new Error("Input VAT account (1300) missing");
  const next = data.nextNumbers.check[bank.id] ?? 1;
  const checkNumber = input.checkNumber?.trim() || nextUnusedCheckNumber(data, bank.id);
  const id = newId();
  const journal = makeJournal({
    date: input.issueDate,
    description: `Check ${checkNumber} — ${payee}`,
    sourceType: "check",
    sourceId: id,
    lines: [
      {
        accountId: input.accountId,
        debit: net,
        credit: 0,
        memo: input.memo ?? "",
      },
      ...(tax > 0 && inputVat ? [{ accountId: inputVat.id, debit: tax, credit: 0 }] : []),
      {
        accountId: bank.accountId,
        debit: 0,
        credit: amount,
      },
    ],
  });
  return finalizePeriodMutation(
    {
      ...data,
      checks: [
        ...data.checks,
        {
          id,
          bankId: bank.id,
          checkNumber,
          payee,
          issueDate: input.issueDate,
          postDate: input.postDate || input.issueDate,
          amount,
          status: "pending",
          recon: "pending",
          memo: input.memo ?? "",
          accountId: input.accountId,
          journalId: journal.id,
          ...(taxRate > 0 ? { taxRate } : {}),
          ...(vendor ? { vendorId: vendor.id } : {}),
          createdAt: journal.createdAt,
        },
      ],
      journals: [...data.journals, journal],
      nextNumbers: {
        ...data.nextNumbers,
        check: {
          ...data.nextNumbers.check,
          [bank.id]: bumpCheckCounter(next, input.checkNumber?.trim() || checkNumber),
        },
      },
    },
    data,
    [input.issueDate],
    "issue-check",
    `Check ${checkNumber}`,
  );
}
export function setCheckStatus(
  data: FinanceData,
  id: string,
  status: CheckStatus,
  date = todayIso(),
): FinanceData {
  const check = data.checks.find((c) => c.id === id);
  if (!check) throw new Error("Check not found");
  if (check.status === "voided" || check.status === "bounced") {
    throw new Error("Voided checks cannot be edited. Delete them to re-enter.");
  }
  if (check.status === status) return data;
  const isVoiding = status === "voided" || status === "bounced";
  assertCanMutateCashLine(data, {
    kind: "check",
    sourceId: id,
    bankId: check.bankId,
    dates: isVoiding ? [date] : [check.issueDate],
  });
  if (isVoiding) {
    const original = data.journals.find((j) => j.id === check.journalId);
    if (!original) throw new Error("Original journal missing");
    const reversal = reverseJournal(original, date, `Check ${check.checkNumber} ${status}`);
    const next = appendAudit(
      {
        ...data,
        checks: data.checks.map((c) =>
          c.id === id
            ? {
                ...c,
                status,
                recon: "pending" as const,
                reversalJournalId: reversal.id,
              }
            : c,
        ),
        journals: [...data.journals, reversal],
      },
      `check-${status}`,
      `${status === "voided" ? "Voided" : "Bounced"} check #${check.checkNumber} (${formatMoney(check.amount, data.settings.currency)})`,
    );
    return finalizePeriodMutation(
      next,
      data,
      [date],
      `check-${status}`,
      `Check ${check.checkNumber}`,
    );
  }
  // pending ↔ cleared keeps check.status and recon aligned (register badge + Checks list).
  const recon = status === "cleared" ? "cleared" : "pending";
  return finalizePeriodMutation(
    {
      ...data,
      checks: data.checks.map((c) =>
        c.id === id
          ? {
              ...c,
              status,
              recon,
            }
          : c,
      ),
    },
    data,
    [check.issueDate],
    "check-status",
    `Check ${check.checkNumber}`,
  );
}
export function removeCheck(data: FinanceData, id: string): FinanceData {
  const check = data.checks.find((c) => c.id === id);
  if (!check) throw new Error("Check not found");
  assertCanMutateCashLine(data, {
    kind: "check",
    sourceId: id,
    bankId: check.bankId,
    dates: [check.issueDate],
  });
  const revDates = assertReversalsOpen(data, [check.journalId], [check.reversalJournalId]);
  const next = appendAudit(
    dropJournalsAndReversals(
      {
        ...data,
        checks: data.checks.filter((c) => c.id !== id),
      },
      [check.journalId, check.reversalJournalId],
    ),
    "delete-check",
    `Deleted check #${check.checkNumber} — ${check.payee} (${formatMoney(check.amount, data.settings.currency)})`,
  );
  return finalizePeriodMutation(
    next,
    data,
    [check.issueDate, ...revDates],
    "delete-check",
    `Check ${check.checkNumber}`,
  );
}
export function createInvoice(data: FinanceData, input: CreateInvoiceInput): FinanceData {
  assertOpenPeriod(data, input.date);
  const customer = data.customers.find((c) => c.id === input.customerId);
  if (!customer) throw new Error("Customer not found");
  for (const rawLine of input.lines) {
    if (!rawLine.description.trim()) continue;
    if (!Number.isFinite(rawLine.quantity) || rawLine.quantity <= 0) {
      throw new Error("Invoice line quantity must be greater than zero.");
    }
    if (!Number.isFinite(rawLine.unitPrice) || rawLine.unitPrice < 0) {
      throw new Error("Invoice unit price cannot be negative.");
    }
  }
  const lines = input.lines
    .filter((l) => l.description.trim() && l.quantity > 0)
    .map((l) => ({
      ...l,
      id: newId(),
      unitPrice: Math.round(l.unitPrice),
    }));
  if (lines.length === 0) throw new Error("Add at least one line");
  const id = newId();
  const number = `INV-${input.date.slice(0, 4)}-${String(data.nextNumbers.invoice).padStart(3, "0")}`;
  const taxRate = input.taxRate ?? (data.settings.taxEnabled ? data.settings.defaultTaxRate : 0);
  const sub = invoiceSubtotal(lines);
  const total = sub + invoiceTax(sub, taxRate, taxRate > 0);
  const status = input.status ?? "sent";
  let journalId = "";
  const journals = [...data.journals];
  if (status === "sent" && total > 0) {
    const ar = data.accounts.find((a) => a.code === "1200");
    const sales = data.accounts.find((a) => a.code === "4000");
    const vat = data.accounts.find((a) => a.code === "2200");
    if (!ar || !sales) throw new Error("AR or income account missing");
    const tax = total - sub;
    if (tax > 0 && !vat) throw new Error("Output VAT account (2200) missing");
    const creditLines =
      tax > 0 && vat
        ? [
            { accountId: sales.id, debit: 0, credit: sub },
            { accountId: vat.id, debit: 0, credit: tax },
          ]
        : [{ accountId: sales.id, debit: 0, credit: total }];
    const journal = makeJournal({
      date: input.date,
      description: `Invoice ${number} — ${customer.name}`,
      sourceType: "invoice",
      sourceId: id,
      lines: [{ accountId: ar.id, debit: total, credit: 0 }, ...creditLines],
    });
    journals.push(journal);
    journalId = journal.id;
  }
  return finalizePeriodMutation(
    {
      ...data,
      invoices: [
        ...data.invoices,
        {
          id,
          number,
          customerId: customer.id,
          date: input.date,
          dueDate: input.dueDate,
          lines,
          taxRate,
          status,
          notes: input.notes ?? "",
          payments: [],
          journalId,
          createdAt: Date.now(),
        },
      ],
      journals,
      nextNumbers: {
        ...data.nextNumbers,
        invoice: data.nextNumbers.invoice + 1,
      },
    },
    data,
    [input.date],
    "create-invoice",
    `Invoice ${number}`,
  );
}
function nextReceiptNumber(data: FinanceData, date: string) {
  return `RCPT-${date.slice(0, 4)}-${String(data.nextNumbers.receipt).padStart(3, "0")}`;
}
export function recordInvoicePayment(
  data: FinanceData,
  input: RecordInvoicePaymentInput,
): FinanceData {
  assertOpenPeriod(data, input.date);
  const invoice = data.invoices.find((i) => i.id === input.invoiceId);
  if (!invoice) throw new Error("Invoice not found");
  if (invoice.status === "draft")
    throw new Error("Post or send this draft invoice before recording payment.");
  if (invoice.status === "void" || invoice.status === "paid")
    throw new Error("Invoice cannot accept payment");
  if (invoice.date && input.date < invoice.date) {
    throw new Error(
      `Payment date (${input.date}) cannot be before invoice date (${invoice.date}).`,
    );
  }
  const bank = assertActiveBank(data, input.bankId);
  const method = input.method ?? "cash";
  const checkNumber = input.checkNumber?.trim() ?? "";
  if (methodNeedsReference(method) && !checkNumber)
    throw new Error(`Enter the ${methodLabel(method).toLowerCase()} reference.`);
  const due = invoiceBalance(data, invoice.id);
  if (due <= 0) throw new Error("Nothing left to collect");
  const reqAmount = Math.round(input.amount);
  if (!Number.isSafeInteger(reqAmount) || reqAmount <= 0)
    throw new Error("Amount must be greater than zero");
  if (reqAmount > due) {
    throw new Error(
      `Payment exceeds remaining invoice balance of ${formatMoney(due, data.settings.currency)}.`,
    );
  }
  const amount = reqAmount;
  const ar = data.accounts.find((a) => a.code === "1200");
  if (!ar) throw new Error("AR account missing");
  const customer = data.customers.find((c) => c.id === invoice.customerId);
  const paymentId = newId();
  const receiptId = newId();
  const checkBit =
    method === "check"
      ? `Check ${checkNumber} `
      : method === "card"
        ? `Card ${checkNumber} `
        : method === "echeck"
          ? `e-Check ${checkNumber} `
          : "";
  const journal = makeJournal({
    date: input.date,
    description: `${checkBit}Payment ${invoice.number} — ${customer?.name ?? ""}`.trim(),
    sourceType: "payment",
    sourceId: paymentId,
    lines: [
      {
        accountId: bank.accountId,
        debit: amount,
        credit: 0,
      },
      {
        accountId: ar.id,
        debit: 0,
        credit: amount,
      },
    ],
  });
  const payments = [
    ...invoice.payments,
    {
      id: paymentId,
      date: input.date,
      amount,
      bankId: bank.id,
      journalId: journal.id,
    },
  ];
  const status =
    payments.reduce((s, p) => s + p.amount, 0) >=
    invoiceTotal(
      {
        ...data,
        invoices: data.invoices.map((i) =>
          i.id === invoice.id
            ? {
                ...invoice,
                payments,
              }
            : i,
        ),
      },
      invoice.id,
    )
      ? "paid"
      : "partial";
  const receipt = {
    id: receiptId,
    number: nextReceiptNumber(data, input.date),
    date: input.date,
    kind: "payment",
    method,
    checkNumber,
    customerId: invoice.customerId,
    receivedFrom: customer?.name ?? invoice.number,
    bankId: bank.id,
    lines: [],
    invoiceId: invoice.id,
    paymentId,
    amount,
    taxRate: 0,
    status: "posted",
    memo: input.memo || `Payment ${invoice.number}`,
    journalId: journal.id,
    sortOrder: data.receipts.length,
    recon: "pending",
    createdAt: journal.createdAt,
  };
  return finalizePeriodMutation(
    {
      ...data,
      invoices: data.invoices.map((i) =>
        i.id === invoice.id
          ? {
              ...invoice,
              payments,
              status,
            }
          : i,
      ),
      receipts: [...data.receipts, receipt as Receipt],
      journals: [...data.journals, journal],
      nextNumbers: {
        ...data.nextNumbers,
        receipt: data.nextNumbers.receipt + 1,
      },
    },
    data,
    [input.date],
    "invoice-payment",
    `Payment ${invoice.number}`,
  );
}
function receiptApplications(
  receipt: Pick<Receipt, "invoiceId" | "paymentId" | "amount" | "applications">,
): ReceiptApplication[] {
  if (receipt.applications && receipt.applications.length > 0) return receipt.applications;
  if (receipt.invoiceId && receipt.paymentId) {
    return [{ invoiceId: receipt.invoiceId, paymentId: receipt.paymentId, amount: receipt.amount }];
  }
  return [];
}

export function applyCustomerPayments(
  data: FinanceData,
  input: ApplyCustomerPaymentsInput,
): FinanceData {
  assertOpenPeriod(data, input.date);
  const aggregated = new Map<string, number>();
  for (const rawApp of input.applications) {
    const amt = Math.round(rawApp.amount);
    if (!Number.isSafeInteger(amt) || amt <= 0) continue;
    aggregated.set(rawApp.invoiceId, (aggregated.get(rawApp.invoiceId) ?? 0) + amt);
  }
  const apps = [...aggregated.entries()].map(([invoiceId, amount]) => ({ invoiceId, amount }));
  if (apps.length === 0) return data;
  if (apps.length === 1) {
    return recordInvoicePayment(data, {
      invoiceId: apps[0]!.invoiceId,
      date: input.date,
      amount: apps[0]!.amount,
      bankId: input.bankId,
      memo: input.memo,
      method: input.method,
      checkNumber: input.checkNumber,
    });
  }

  const bank = assertActiveBank(data, input.bankId);
  const method = input.method ?? "cash";
  const checkNumber = input.checkNumber?.trim() ?? "";
  if (methodNeedsReference(method) && !checkNumber) {
    throw new Error(`Enter the ${methodLabel(method).toLowerCase()} reference.`);
  }
  const ar = data.accounts.find((a) => a.code === "1200");
  if (!ar) throw new Error("AR account missing");

  const invById = new Map(data.invoices.map((i) => [i.id, i]));
  const builtApps: ReceiptApplication[] = [];
  const appByInvoice = new Map<string, ReceiptApplication>();
  const invNumbers: string[] = [];
  let primaryCustomerId = "";
  let totalAmount = 0;

  for (const app of apps) {
    const inv = invById.get(app.invoiceId);
    if (!inv) throw new Error("Invoice not found");
    if (inv.status === "draft")
      throw new Error("Post or send this draft invoice before recording payment.");
    if (inv.status === "void" || inv.status === "paid")
      throw new Error("Invoice cannot accept payment");
    const due = invoiceBalance(data, inv.id);
    if (due <= 0) throw new Error("Nothing left to collect");
    if (app.amount > due) {
      throw new Error(
        `Payment exceeds remaining invoice balance of ${formatMoney(due, data.settings.currency)}.`,
      );
    }
    if (!primaryCustomerId) primaryCustomerId = inv.customerId;
    else if (inv.customerId && inv.customerId !== primaryCustomerId) {
      throw new Error("All invoices on one customer receipt must belong to the same customer.");
    }
    const entry: ReceiptApplication = { invoiceId: inv.id, paymentId: newId(), amount: app.amount };
    builtApps.push(entry);
    appByInvoice.set(inv.id, entry);
    invNumbers.push(inv.number);
    totalAmount += app.amount;
  }

  const customer = primaryCustomerId
    ? data.customers.find((c) => c.id === primaryCustomerId)
    : undefined;
  const customerName = customer?.name ?? invNumbers[0] ?? "";
  const receiptId = newId();
  const checkBit =
    method === "check"
      ? `Check ${checkNumber} `
      : method === "card"
        ? `Card ${checkNumber} `
        : method === "echeck"
          ? `e-Check ${checkNumber} `
          : "";
  const invSummary = invNumbers.join(", ");
  const journal = makeJournal({
    date: input.date,
    description: `${checkBit}Payment ${invSummary} — ${customerName}`.trim(),
    sourceType: "payment",
    sourceId: receiptId,
    lines: [
      { accountId: bank.accountId, debit: totalAmount, credit: 0 },
      { accountId: ar.id, debit: 0, credit: totalAmount },
    ],
  });

  const nextInvoices = data.invoices.map((inv) => {
    const app = appByInvoice.get(inv.id);
    if (!app) return inv;
    const payments = [
      ...inv.payments,
      {
        id: app.paymentId,
        date: input.date,
        amount: app.amount,
        bankId: bank.id,
        journalId: journal.id,
      },
    ];
    const paid = payments.reduce((s, p) => s + p.amount, 0);
    const invTot = invoiceTotal(data, inv.id);
    const status: Invoice["status"] = paid >= invTot ? "paid" : "partial";
    return { ...inv, payments, status };
  });

  const receipt: Receipt = {
    id: receiptId,
    number: nextReceiptNumber(data, input.date),
    date: input.date,
    kind: "payment",
    method,
    checkNumber,
    customerId: primaryCustomerId,
    receivedFrom: customerName,
    bankId: bank.id,
    lines: [],
    invoiceId: builtApps[0]!.invoiceId,
    paymentId: builtApps[0]!.paymentId,
    applications: builtApps,
    amount: totalAmount,
    taxRate: 0,
    status: "posted",
    memo: input.memo || `Payment ${invSummary}`,
    journalId: journal.id,
    sortOrder: data.receipts.length,
    recon: "pending",
    createdAt: journal.createdAt,
  };

  return finalizePeriodMutation(
    {
      ...data,
      invoices: nextInvoices,
      receipts: [...data.receipts, receipt],
      journals: [...data.journals, journal],
      nextNumbers: {
        ...data.nextNumbers,
        receipt: data.nextNumbers.receipt + 1,
      },
    },
    data,
    [input.date],
    "invoice-payment",
    `Payment ${invSummary}`,
  );
}
export function voidInvoice(data: FinanceData, id: string, date = todayIso()): FinanceData {
  const invoice = data.invoices.find((i) => i.id === id);
  if (!invoice) throw new Error("Invoice not found");
  if (invoice.status === "void") return data;
  const groupedConflict = data.receipts.find(
    (r) =>
      r.status === "posted" &&
      r.applications &&
      r.applications.length > 1 &&
      r.applications.some((a) => a.invoiceId === id),
  );
  if (groupedConflict) {
    throw new Error(
      `Payment receipt ${groupedConflict.number} covers multiple invoices. Void or delete receipt ${groupedConflict.number} first.`,
    );
  }
  const childReceipts = data.receipts.filter((r) => r.invoiceId === id && r.status === "posted");
  assertOpenPeriod(data, date);
  for (const r of childReceipts) {
    assertUnlocked(data, "payment", r.id, r.bankId);
    const locked = lineOnFinishedRecon(data, "payment", r.id, r.bankId);
    if (locked) {
      throw new Error(
        `Payment receipt ${r.number} is on the ${locked.statementDate} statement. Undo that rec first.`,
      );
    }
  }
  const journals = [...data.journals];
  if (invoice.journalId) {
    const original = data.journals.find((j) => j.id === invoice.journalId);
    if (original) journals.push(reverseJournal(original, date, `Void ${invoice.number}`));
  }
  const revByReceiptId = new Map<string, string>();
  const reversedPaymentJournals = new Set<string>();
  for (const r of childReceipts) {
    const original = data.journals.find((j) => j.id === r.journalId);
    if (original) {
      const rev = reverseJournal(original, date, `Void payment ${invoice.number}`);
      journals.push(rev);
      revByReceiptId.set(r.id, rev.id);
      reversedPaymentJournals.add(r.journalId);
    }
  }
  for (const payment of invoice.payments) {
    if (reversedPaymentJournals.has(payment.journalId)) continue;
    const original = data.journals.find((j) => j.id === payment.journalId);
    if (original) journals.push(reverseJournal(original, date, `Void payment ${invoice.number}`));
  }
  return finalizePeriodMutation(
    {
      ...data,
      invoices: data.invoices.map((i) =>
        i.id === id
          ? {
              ...i,
              status: "void",
            }
          : i,
      ),
      receipts: data.receipts.map((r) =>
        r.invoiceId === id && r.status === "posted"
          ? {
              ...r,
              status: "void",
              recon: "pending",
              ...(revByReceiptId.has(r.id) ? { reversalJournalId: revByReceiptId.get(r.id) } : {}),
            }
          : r,
      ),
      journals,
    },
    data,
    [date],
    "void-invoice",
    `Void ${invoice.number}`,
  );
}
export function removeInvoice(data: FinanceData, id: string): FinanceData {
  const invoice = data.invoices.find((i) => i.id === id);
  if (!invoice) throw new Error("Invoice not found");
  const groupedConflict = data.receipts.find(
    (r) =>
      r.applications && r.applications.length > 1 && r.applications.some((a) => a.invoiceId === id),
  );
  if (groupedConflict) {
    throw new Error(
      `Payment receipt ${groupedConflict.number} covers multiple invoices. Void or delete receipt ${groupedConflict.number} first.`,
    );
  }
  const related = data.receipts.filter((r) => r.invoiceId === id);
  const dates = [
    invoice.date,
    ...invoice.payments.map((p) => p.date),
    ...related.map((r) => r.date),
  ];
  for (const d of dates) assertOpenPeriod(data, d);
  const revDates = assertReversalsOpen(
    data,
    [
      invoice.journalId,
      ...invoice.payments.map((p) => p.journalId),
      ...related.map((r) => r.journalId),
    ],
    related.map((r) => r.reversalJournalId),
  );
  for (const r of related) {
    const kind = r.kind === "payment" ? "payment" : "receipt";
    assertUnlocked(data, kind, r.id, r.bankId);
    const locked = lineOnFinishedRecon(data, kind, r.id, r.bankId);
    if (locked) {
      throw new Error(
        `Payment receipt ${r.number} is on the ${locked.statementDate} statement. Undo that rec first.`,
      );
    }
  }
  const ids = [
    invoice.journalId,
    ...invoice.payments.map((p) => p.journalId),
    ...related.flatMap((r) => [r.journalId, r.reversalJournalId]),
  ];
  const next = appendAudit(
    dropJournalsAndReversals(
      {
        ...data,
        invoices: data.invoices.filter((i) => i.id !== id),
        receipts: data.receipts.filter((r) => r.invoiceId !== id),
      },
      ids,
    ),
    "delete-invoice",
    `Deleted invoice ${invoice.number} (${formatMoney(invoiceTotal(data, id), data.settings.currency)})`,
  );
  return finalizePeriodMutation(
    next,
    data,
    [...dates, ...revDates],
    "delete-invoice",
    `Delete ${invoice.number}`,
  );
}
export function createCashSale(data: FinanceData, input: CreateCashSaleInput): FinanceData {
  assertOpenPeriod(data, input.date);
  const bank = assertActiveBank(data, input.bankId);
  const customer = input.customerId
    ? data.customers.find((c) => c.id === input.customerId)
    : undefined;
  const receivedFrom =
    String(input.receivedFrom ?? "").trim() || customer?.name || "Walk-in customer";
  const method = input.method ?? "cash";
  const checkNumber = input.checkNumber?.trim() ?? "";
  if (methodNeedsReference(method) && !checkNumber)
    throw new Error(`Enter the ${methodLabel(method).toLowerCase()} reference.`);
  const lines = input.lines
    .filter((l) => l.description.trim() && l.quantity > 0)
    .map((l) => ({
      ...l,
      id: newId(),
      unitPrice: Math.round(l.unitPrice),
    }));
  if (lines.length === 0) throw new Error("Add at least one line");
  const taxRate = Math.max(
    0,
    Number(input.taxRate ?? (data.settings.taxEnabled ? data.settings.defaultTaxRate : 0)) || 0,
  );
  const rawSub = invoiceSubtotal(lines);
  const amount =
    input.taxInclusive && taxRate > 0 ? rawSub : receiptTotal(lines, taxRate, taxRate > 0);
  if (amount <= 0) throw new Error("Amount must be greater than zero");
  const sales = data.accounts.find((a) => a.code === "4000");
  if (!sales) throw new Error("Income account missing");
  const vat = data.accounts.find((a) => a.code === "2200");
  const subSale =
    taxRate > 0
      ? input.taxInclusive
        ? Math.round((amount * 100) / (100 + taxRate))
        : rawSub
      : amount;
  const taxSale = amount - subSale;
  const storedLines =
    input.taxInclusive && taxRate > 0 && rawSub !== subSale
      ? rescaleReceiptLines(lines, rawSub, subSale)
      : lines;
  if (taxSale > 0 && !vat) throw new Error("Output VAT account (2200) missing");
  const id = newId();
  const number = nextReceiptNumber(data, input.date);
  const checkBit =
    method === "check"
      ? `Check ${checkNumber} `
      : method === "card"
        ? `Card ${checkNumber} `
        : method === "echeck"
          ? `e-Check ${checkNumber} `
          : "";
  const journal = makeJournal({
    date: input.date,
    description: `${checkBit}Receipt ${number} — ${receivedFrom}`.trim(),
    sourceType: "receipt",
    sourceId: id,
    lines: [
      { accountId: bank.accountId, debit: amount, credit: 0 },
      ...(taxSale > 0 && vat
        ? [
            { accountId: sales.id, debit: 0, credit: subSale },
            { accountId: vat.id, debit: 0, credit: taxSale },
          ]
        : [{ accountId: sales.id, debit: 0, credit: amount }]),
    ],
  });
  const receipt = {
    id,
    number,
    date: input.date,
    kind: "cash-sale",
    method,
    checkNumber,
    ...(customer ? { customerId: customer.id } : {}),
    receivedFrom,
    bankId: bank.id,
    lines: storedLines,
    amount,
    taxRate,
    status: "posted",
    memo: input.notes,
    journalId: journal.id,
    sortOrder: data.receipts.length,
    recon: "pending",
    createdAt: journal.createdAt,
  };
  return finalizePeriodMutation(
    {
      ...data,
      receipts: [...data.receipts, receipt as Receipt],
      journals: [...data.journals, journal],
      nextNumbers: {
        ...data.nextNumbers,
        receipt: data.nextNumbers.receipt + 1,
      },
    },
    data,
    [input.date],
    "cash-sale",
    `Receipt ${number}`,
  );
}

export function voidReceipt(data: FinanceData, id: string, date = todayIso()): FinanceData {
  const receipt = data.receipts.find((r) => r.id === id);
  if (!receipt) throw new Error("Receipt not found");
  if (receipt.status === "void") return data;
  if (receipt.status === "held" && !receipt.journalId) {
    assertOpenPeriod(data, date);
    return finalizePeriodMutation(
      {
        ...data,
        receipts: data.receipts.map((r) =>
          r.id === id ? { ...r, status: "void", recon: "pending" } : r,
        ),
      },
      data,
      [date],
      "void-receipt",
      `Void ${receipt.number}`,
    );
  }
  const kind = receipt.kind === "payment" ? "payment" : "receipt";
  assertCanMutateCashLine(data, {
    kind,
    sourceId: id,
    bankId: receipt.bankId,
    dates: [date],
  });
  const original = data.journals.find((j) => j.id === receipt.journalId);
  if (!original) throw new Error("Original journal missing");
  const reverse = reverseJournal(original, date, `Void ${receipt.number}`);
  let invoices = data.invoices;
  const apps = receipt.kind === "payment" ? receiptApplications(receipt) : [];
  if (apps.length > 0) {
    const appPayByInvoice = new Map(apps.map((a) => [a.invoiceId, a.paymentId]));
    invoices = data.invoices.map((invoice) => {
      const targetPayId = appPayByInvoice.get(invoice.id);
      if (!targetPayId) return invoice;
      const payments = invoice.payments.filter((p) => p.id !== targetPayId);
      const paid = payments.reduce((s, p) => s + p.amount, 0);
      const total = invoiceTotal(data, invoice.id);
      const status = paid <= 0 ? "sent" : paid >= total ? "paid" : "partial";
      return {
        ...invoice,
        payments,
        status: invoice.status === "void" ? invoice.status : status,
      };
    });
  }
  return finalizePeriodMutation(
    {
      ...data,
      invoices,
      receipts: data.receipts.map((r) =>
        r.id === id
          ? {
              ...r,
              status: "void",
              recon: "pending",
              reversalJournalId: reverse.id,
            }
          : r,
      ),
      journals: [...data.journals, reverse],
    },
    data,
    [date],
    "void-receipt",
    `Void ${receipt.number}`,
  );
}
export function removeReceipt(data: FinanceData, id: string): FinanceData {
  const receipt = data.receipts.find((r) => r.id === id);
  if (!receipt) throw new Error("Receipt not found");
  const kind = receipt.kind === "payment" ? "payment" : "receipt";
  assertCanMutateCashLine(data, {
    kind,
    sourceId: id,
    bankId: receipt.bankId,
    dates: [receipt.date],
  });
  const revDates = assertReversalsOpen(data, [receipt.journalId], [receipt.reversalJournalId]);
  let invoices = data.invoices;
  const apps = receipt.kind === "payment" ? receiptApplications(receipt) : [];
  if (apps.length > 0) {
    const appPayByInvoice = new Map(apps.map((a) => [a.invoiceId, a.paymentId]));
    invoices = invoices.map((invoice) => {
      const targetPayId = appPayByInvoice.get(invoice.id);
      if (!targetPayId) return invoice;
      const payments = invoice.payments.filter((p) => p.id !== targetPayId);
      if (invoice.status === "void") return { ...invoice, payments };
      const paid = payments.reduce((s, p) => s + p.amount, 0);
      const total = invoiceTotal(data, invoice.id);
      const status = paid <= 0 ? "sent" : paid >= total ? "paid" : "partial";
      return {
        ...invoice,
        payments,
        status,
      };
    });
  }
  const next = appendAudit(
    dropJournalsAndReversals(
      {
        ...data,
        invoices,
        receipts: data.receipts.filter((r) => r.id !== id),
      },
      [receipt.journalId, receipt.reversalJournalId],
    ),
    "delete-receipt",
    `Deleted receipt ${receipt.number} (${formatMoney(receipt.amount, data.settings.currency)})`,
  );
  return finalizePeriodMutation(
    next,
    data,
    [receipt.date, ...revDates],
    "delete-receipt",
    `Delete ${receipt.number}`,
  );
}
export function reorderReceipts(data: FinanceData, ids: string[]): FinanceData {
  return {
    ...data,
    receipts: applyOrder(data.receipts, ids),
  };
}
export function createBill(data: FinanceData, input: CreateBillInput): FinanceData {
  assertOpenPeriod(data, input.date);
  const vendor = data.vendors.find((v) => v.id === input.vendorId);
  if (!vendor) throw new Error("Vendor not found");
  assertPositiveCents(input.amount, "Bill amount");
  const taxRate = input.taxRate ?? (data.settings.taxEnabled ? data.settings.defaultTaxRate : 0);
  const expense = assertCategoryAccount(data, input.accountId, "Expense account", taxRate);
  const ap = data.accounts.find((a) => a.code === "2000");
  if (!ap) throw new Error("AP account missing");
  const id = newId();
  const number = `BILL-${input.date.slice(0, 4)}-${String(data.nextNumbers.bill).padStart(3, "0")}`;
  const tax = taxRate > 0 ? input.amount - Math.round((input.amount * 100) / (100 + taxRate)) : 0;
  const net = input.amount - tax;
  const vat = data.accounts.find((a) => a.code === "1300");
  if (tax > 0 && !vat) throw new Error("Input VAT account missing");
  const journal = makeJournal({
    date: input.date,
    description: `Bill ${number} — ${vendor.name}`,
    sourceType: "bill",
    sourceId: id,
    lines:
      tax > 0 && vat
        ? [
            { accountId: expense.id, debit: net, credit: 0, memo: input.memo },
            { accountId: vat.id, debit: tax, credit: 0, memo: "" },
            { accountId: ap.id, debit: 0, credit: input.amount },
          ]
        : [
            { accountId: expense.id, debit: input.amount, credit: 0, memo: input.memo },
            { accountId: ap.id, debit: 0, credit: input.amount },
          ],
  });
  const bill = {
    id,
    number,
    vendorId: vendor.id,
    date: input.date,
    dueDate: input.dueDate,
    amount: input.amount,
    accountId: expense.id,
    status: "open",
    memo: input.memo,
    reference: input.reference,
    payments: [],
    journalId: journal.id,
    sortOrder: data.bills.length,
    createdAt: journal.createdAt,
    taxRate,
  };
  return finalizePeriodMutation(
    {
      ...data,
      bills: [...data.bills, bill as Bill],
      journals: [...data.journals, journal],
      nextNumbers: {
        ...data.nextNumbers,
        bill: data.nextNumbers.bill + 1,
      },
    },
    data,
    [input.date],
    "create-bill",
    `Bill ${number}`,
  );
}
export function payBill(data: FinanceData, input: PayBillInput): FinanceData {
  assertOpenPeriod(data, input.date);
  const bill = data.bills.find((b) => b.id === input.billId);
  if (!bill) throw new Error("Bill not found");
  if (bill.status === "void" || bill.status === "paid")
    throw new Error("Bill cannot accept payment");
  if (bill.date && input.date < bill.date) {
    throw new Error(`Payment date (${input.date}) cannot be before bill date (${bill.date}).`);
  }
  const bank = assertActiveBank(data, input.bankId);
  const due = billBalance(bill);
  if (due <= 0) throw new Error("Nothing left to pay");
  const reqAmount = Math.round(input.amount);
  if (!Number.isSafeInteger(reqAmount) || reqAmount <= 0)
    throw new Error("Amount must be greater than zero");
  if (reqAmount > due) {
    throw new Error(
      `Payment exceeds remaining bill balance of ${formatMoney(due, data.settings.currency)}.`,
    );
  }
  const amount = reqAmount;
  const ap = data.accounts.find((a) => a.code === "2000");
  if (!ap) throw new Error("AP account missing");
  const vendor = data.vendors.find((v) => v.id === bill.vendorId);
  const paymentId = newId();
  const journal = makeJournal({
    date: input.date,
    description: `Payment ${bill.number} — ${vendor?.name ?? ""}`,
    sourceType: "bill-payment",
    sourceId: paymentId,
    lines: [
      {
        accountId: ap.id,
        debit: amount,
        credit: 0,
      },
      {
        accountId: bank.accountId,
        debit: 0,
        credit: amount,
      },
    ],
  });
  const payments = [
    ...bill.payments,
    {
      id: paymentId,
      date: input.date,
      amount,
      bankId: bank.id,
      journalId: journal.id,
      recon: "pending" as const,
    },
  ];
  const status = payments.reduce((s, p) => s + p.amount, 0) >= bill.amount ? "paid" : "partial";
  return finalizePeriodMutation(
    {
      ...data,
      bills: data.bills.map((b) =>
        b.id === bill.id
          ? ({
              ...bill,
              payments,
              status,
            } as Bill)
          : b,
      ),
      journals: [...data.journals, journal],
    },
    data,
    [input.date],
    "pay-bill",
    `Payment ${bill.number}`,
  );
}
export function voidBill(data: FinanceData, id: string, date = todayIso()): FinanceData {
  const bill = data.bills.find((b) => b.id === id);
  if (!bill) throw new Error("Bill not found");
  if (bill.status === "void") return data;
  assertOpenPeriod(data, date);
  for (const pay of bill.payments) {
    assertUnlocked(data, "bill-payment", pay.id, pay.bankId);
    const locked = lineOnFinishedRecon(data, "bill-payment", pay.id, pay.bankId);
    if (locked) {
      throw new Error(
        `A payment on ${bill.number} is on the ${locked.statementDate} statement. Undo that rec first.`,
      );
    }
  }
  const journals = [...data.journals];
  if (bill.journalId) {
    const original = data.journals.find((j) => j.id === bill.journalId);
    if (original) journals.push(reverseJournal(original, date, `Void ${bill.number}`));
  }
  for (const payment of bill.payments) {
    const original = data.journals.find((j) => j.id === payment.journalId);
    if (original) journals.push(reverseJournal(original, date, `Void payment ${bill.number}`));
  }
  return finalizePeriodMutation(
    {
      ...data,
      bills: data.bills.map((b) =>
        b.id === id
          ? {
              ...b,
              status: "void",
              payments: b.payments.map((p) => ({ ...p, recon: "pending" as const })),
            }
          : b,
      ),
      journals,
    },
    data,
    [date],
    "void-bill",
    `Void ${bill.number}`,
  );
}
export function removeBill(data: FinanceData, id: string): FinanceData {
  const bill = data.bills.find((b) => b.id === id);
  if (!bill) throw new Error("Bill not found");
  const dates = [bill.date, ...bill.payments.map((p) => p.date)];
  for (const d of dates) assertOpenPeriod(data, d);
  const revDates = assertReversalsOpen(data, [
    bill.journalId,
    ...bill.payments.map((p) => p.journalId),
  ]);
  for (const pay of bill.payments) {
    assertUnlocked(data, "bill-payment", pay.id, pay.bankId);
    const locked = lineOnFinishedRecon(data, "bill-payment", pay.id, pay.bankId);
    if (locked) {
      throw new Error(
        `A payment on ${bill.number} is on the ${locked.statementDate} statement. Undo that rec first.`,
      );
    }
  }
  const ids = [bill.journalId, ...bill.payments.map((p) => p.journalId)];
  const next = appendAudit(
    dropJournalsAndReversals(
      {
        ...data,
        bills: data.bills.filter((b) => b.id !== id),
      },
      ids,
    ),
    "delete-bill",
    `Deleted bill ${bill.number} (${formatMoney(bill.amount, data.settings.currency)})`,
  );
  return finalizePeriodMutation(
    next,
    data,
    [...dates, ...revDates],
    "delete-bill",
    `Delete ${bill.number}`,
  );
}
export function removeBillPayment(data: FinanceData, paymentId: string): FinanceData {
  const bill = data.bills.find((b) => b.payments.some((p) => p.id === paymentId));
  if (!bill) throw new Error("Vendor payment not found");
  const pay = bill.payments.find((p) => p.id === paymentId);
  if (!pay) throw new Error("Vendor payment not found");
  assertCanMutateCashLine(data, {
    kind: "bill-payment",
    sourceId: paymentId,
    bankId: pay.bankId,
    dates: [pay.date],
  });
  const revDates = assertReversalsOpen(data, [pay.journalId]);
  const payments = bill.payments.filter((p) => p.id !== paymentId);
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const status =
    bill.status === "void" ? "void" : paid <= 0 ? "open" : paid >= bill.amount ? "paid" : "partial";
  const next = appendAudit(
    dropJournalsAndReversals(
      {
        ...data,
        bills: data.bills.map((b) => (b.id === bill.id ? { ...bill, payments, status } : b)),
      },
      [pay.journalId],
    ),
    "delete-bill-payment",
    `Deleted payment on ${bill.number} (${formatMoney(pay.amount, data.settings.currency)})`,
  );
  return finalizePeriodMutation(
    next,
    data,
    [pay.date, ...revDates],
    "delete-bill-payment",
    `Delete payment on ${bill.number}`,
  );
}
export function removeCashLine(data: FinanceData, line: CashPick): FinanceData {
  if (!line.sourceId || line.kind === "opening") throw new Error("This line cannot be deleted.");
  assertUnlocked(data, line.kind, line.sourceId);
  const date = cashLineDate(data, line.kind, line.sourceId);
  if (date) assertOpenPeriod(data, date);
  if (line.kind === "check") return removeCheck(data, line.sourceId);
  if (line.kind === "receipt" || line.kind === "payment") return removeReceipt(data, line.sourceId);
  if (line.kind === "bill-payment") return removeBillPayment(data, line.sourceId);
  if (line.kind === "deposit" || line.kind === "expense" || line.kind === "transfer") {
    const journal = data.journals.find((j) => j.id === line.sourceId);
    if (
      journal?.sourceType === "manual" ||
      (journal?.sourceType === "reversal" && Boolean(journal.reconByBank))
    ) {
      throw new Error(
        "Manual journal entries and reversals cannot be deleted from Bank Register — open Ledger instead.",
      );
    }
    const locked = lineOnFinishedRecon(data, line.kind, line.sourceId);
    if (locked) {
      throw new Error(
        `This ${line.kind} is on the ${locked.statementDate} statement. Undo that rec first.`,
      );
    }
    const revDates = assertReversalsOpen(data, [line.sourceId]);
    const next = appendAudit(
      dropJournalsAndReversals(data, [line.sourceId]),
      "delete-cash",
      `Deleted ${line.kind} ${journal?.description ?? ""}`.trim(),
    );
    return finalizePeriodMutation(
      next,
      data,
      [date, ...revDates],
      "delete-cash",
      `Delete ${line.kind}`,
    );
  }
  throw new Error("This line cannot be deleted.");
}
export function removeCashLines(
  data: FinanceData,
  lines: CashPick[],
): {
  data: FinanceData;
  deleted: number;
  failed: number;
} {
  // Deduplicate transfer (and any) dual-sides by kind:sourceId.
  const unique: CashPick[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const key = `${line.kind}:${line.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(line);
  }
  if (unique.length === 0) throw new Error("Could not delete those entries.");

  // One snapshot only: preflight and chain both use `data` / derived `next`.
  // Caller (store set updater) must pass the current books — never a stale UI copy.
  // Any failure aborts with zero deletes — all-or-nothing; no partial writes.
  let failCount = 0;
  let firstError: unknown = null;
  for (const line of unique) {
    try {
      removeCashLine(data, line);
    } catch (err) {
      failCount += 1;
      if (!firstError) firstError = err;
    }
  }
  if (failCount > 0) {
    const detail =
      firstError instanceof Error ? firstError.message : "Could not delete those entries.";
    if (failCount === unique.length) throw new Error(detail);
    throw new Error(
      `Nothing deleted — ${failCount} of ${unique.length} could not be removed (${detail})`,
    );
  }

  let next = data;
  for (const line of unique) {
    next = removeCashLine(next, line);
  }
  next = { ...next, registerOrder: pruneRegisterOrder(next) };
  return { data: next, deleted: unique.length, failed: 0 };
}
export function reorderBills(data: FinanceData, ids: string[]): FinanceData {
  return {
    ...data,
    bills: applyOrder(data.bills, ids),
  };
}
export function addDeposit(data: FinanceData, input: AddDepositInput): FinanceData {
  assertOpenPeriod(data, input.date);
  const amount = assertPositiveCents(input.amount);
  const bank = assertActiveBank(data, input.bankId);
  const income = input.accountId
    ? data.accounts.find((a) => a.id === input.accountId)
    : data.accounts.find((a) => a.code === "4000");
  if (!income) throw new Error("Income account missing");
  assertCategoryAccount(data, income.id, "Deposit account");
  const desc =
    (input.description ?? "").trim() || (input.memo ?? "").trim() || `Deposit — ${bank.nickname}`;
  const lineMemo = input.description !== undefined ? (input.memo ?? "").trim() : "";
  const journal = makeJournal({
    date: input.date,
    description: desc,
    sourceType: "deposit",
    sourceId: bank.id,
    lines: [
      {
        accountId: bank.accountId,
        debit: amount,
        credit: 0,
        ...(lineMemo ? { memo: lineMemo } : {}),
      },
      {
        accountId: income.id,
        debit: 0,
        credit: amount,
        ...(lineMemo ? { memo: lineMemo } : {}),
      },
    ],
  });
  return finalizePeriodMutation(
    {
      ...data,
      journals: [...data.journals, journal],
    },
    data,
    [input.date],
    "add-deposit",
    journal.description,
  );
}
export function addExpense(data: FinanceData, input: AddExpenseInput): FinanceData {
  assertOpenPeriod(data, input.date);
  const amount = assertPositiveCents(input.amount);
  const bank = assertActiveBank(data, input.bankId);
  assertCategoryAccount(data, input.accountId, "Expense account");
  const taxRate = Math.max(0, Number(input.taxRate) || 0);
  const net = taxRate > 0 ? Math.round((amount * 100) / (100 + taxRate)) : amount;
  const tax = amount - net;
  const inputVat = tax > 0 ? data.accounts.find((a) => a.code === "1300") : undefined;
  if (tax > 0 && !inputVat) throw new Error("Input VAT account (1300) missing");
  const desc =
    (input.description ?? "").trim() || (input.memo ?? "").trim() || `Expense — ${bank.nickname}`;
  const lineMemo = input.description !== undefined ? (input.memo ?? "").trim() : "";
  const journal = {
    ...makeJournal({
      date: input.date,
      description: desc,
      sourceType: "expense",
      sourceId: bank.id,
      lines: [
        {
          accountId: input.accountId,
          debit: net,
          credit: 0,
          ...(lineMemo ? { memo: lineMemo } : {}),
        },
        ...(tax > 0 && inputVat
          ? [
              {
                accountId: inputVat.id,
                debit: tax,
                credit: 0,
                ...(lineMemo ? { memo: lineMemo } : {}),
              },
            ]
          : []),
        {
          accountId: bank.accountId,
          debit: 0,
          credit: amount,
          ...(lineMemo ? { memo: lineMemo } : {}),
        },
      ],
    }),
    ...(taxRate > 0 ? { taxRate } : {}),
    ...(input.vendorId ? { vendorId: input.vendorId } : {}),
  };
  return finalizePeriodMutation(
    {
      ...data,
      journals: [...data.journals, journal],
    },
    data,
    [input.date],
    "add-expense",
    journal.description,
  );
}
export function transferBanks(data: FinanceData, input: TransferBanksInput): FinanceData {
  assertOpenPeriod(data, input.date);
  const amount = assertPositiveCents(input.amount);
  const fromId = String(input.fromId || input.fromBankId || "");
  const toId = String(input.toId || input.toBankId || "");
  if (fromId === toId) throw new Error("Pick two different banks");
  const from = assertActiveBank(data, fromId, "Source bank");
  const to = assertActiveBank(data, toId, "Destination bank");
  const journal = {
    ...makeJournal({
      date: input.date,
      description: input.memo || `Transfer ${from.nickname} → ${to.nickname}`,
      sourceType: "transfer",
      lines: [
        {
          accountId: to.accountId,
          debit: amount,
          credit: 0,
        },
        {
          accountId: from.accountId,
          debit: 0,
          credit: amount,
        },
      ],
    }),
    reconByBank: { [from.id]: "pending" as const, [to.id]: "pending" as const },
  };
  return finalizePeriodMutation(
    {
      ...data,
      journals: [...data.journals, journal],
    },
    data,
    [input.date],
    "transfer",
    journal.description,
  );
}
export function upsertBudget(
  data: FinanceData,
  item: Omit<BudgetItem, "id"> & { id?: string },
): FinanceData {
  if (item.id)
    return {
      ...data,
      budgetItems: data.budgetItems.map((b) =>
        b.id === item.id
          ? {
              ...b,
              ...item,
              id: item.id,
            }
          : b,
      ),
    };
  return {
    ...data,
    budgetItems: [
      ...data.budgetItems,
      {
        ...item,
        id: newId(),
      },
    ],
  };
}
export function removeBudget(data: FinanceData, id: string): FinanceData {
  return {
    ...data,
    budgetItems: data.budgetItems.filter((b) => b.id !== id),
  };
}
export function rescheduleCashLine(
  data: FinanceData,
  input: CashPick & { date: string; kind: string; allowReconciled?: boolean },
): FinanceData {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("Pick a valid date.");
  const oldDate = cashLineDate(data, input.kind, input.sourceId);
  const wasReconciled =
    cashReconOf(data, input.kind, input.sourceId, input.bankId) === "reconciled" ||
    Boolean(lineOnFinishedRecon(data, input.kind, input.sourceId, input.bankId));
  assertCanMutateCashLine(data, {
    kind: input.kind,
    sourceId: input.sourceId,
    bankId: input.bankId,
    dates: [oldDate, input.date],
    allowReconciled: input.allowReconciled,
  });
  let next: FinanceData;
  if (input.kind === "check") next = rescheduleCheck(data, input.sourceId, input.date);
  else if (input.kind === "receipt" || input.kind === "payment")
    next = rescheduleReceipt(data, input.sourceId, input.date);
  else if (
    input.kind === "journal" ||
    input.kind === "transfer" ||
    input.kind === "deposit" ||
    input.kind === "expense"
  ) {
    const j = data.journals.find((x) => x.id === input.sourceId);
    if (j?.sourceType === "manual" || (j?.sourceType === "reversal" && Boolean(j.reconByBank))) {
      throw new Error(
        "Manual journal entries and reversals cannot be rescheduled from Bank Register — open Ledger instead.",
      );
    }
    next = setJournalDate(data, input.sourceId, input.date);
  } else {
    next = rescheduleBillPayment(data, input.sourceId, input.date);
  }
  if (input.allowReconciled && wasReconciled) {
    next = dropLineFromReconHistory(next, input.kind, input.sourceId, input.bankId);
    if (input.kind === "transfer") {
      next = {
        ...next,
        journals: next.journals.map((j) => {
          if (j.id !== input.sourceId) return j;
          const resetMap: Record<string, "pending"> = {};
          for (const bid of Object.keys(j.reconByBank ?? {})) resetMap[bid] = "pending";
          if (input.bankId) resetMap[input.bankId] = "pending";
          return { ...j, recon: "pending" as const, reconByBank: resetMap };
        }),
      };
    } else {
      next = applyCashRecon(next, {
        kind: input.kind,
        sourceId: input.sourceId,
        bankId: input.bankId,
        recon: "pending",
      });
    }
    next = appendAudit(
      next,
      "edit-reconciled",
      `Rescheduled reconciled ${input.kind} to ${input.date}`,
      {
        old: oldDate ?? "",
        new: input.date,
      },
    );
  }
  return finalizePeriodMutation(
    next,
    data,
    [oldDate, input.date],
    "reschedule",
    `${input.kind} → ${input.date}`,
  );
}

/**
 * Passbook arrange: optional date change (via reschedule) + before/after insert among register lines.
 * Running balances follow the resulting cashBook order.
 */
export function arrangeCashLine(
  data: FinanceData,
  input: {
    kind: string;
    sourceId: string;
    lineId: string;
    targetLineId: string;
    place: ArrangePlace;
    date?: string;
  },
): { data: FinanceData; dateChanged: boolean; orderChanged: boolean } {
  const { lines } = cashBook(data);
  const line =
    lines.find((l) => l.id === input.lineId) ??
    lines.find((l) => l.sourceId === input.sourceId && l.kind !== "opening");
  const target = lines.find((l) => l.id === input.targetLineId);
  if (!line) throw new Error("Line not found.");
  if (!target || target.kind === "opening") throw new Error("Drop on another register line.");
  if (line.id === target.id) return { data, dateChanged: false, orderChanged: false };

  let next = data;
  let dateChanged = false;
  const destDate = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : target.date;
  if (destDate && line.date !== destDate) {
    next = rescheduleCashLine(next, { kind: input.kind, sourceId: input.sourceId, date: destDate });
    dateChanged = true;
  }

  // After reschedule, resolve ids again (same cash line ids).
  const placed = applyRegisterOrderPlacement(next, line.id, target.id, input.place);
  const prevOrder = next.registerOrder ?? {};
  let orderChanged = false;
  const keys = new Set([...Object.keys(prevOrder), ...Object.keys(placed)]);
  for (const k of keys) {
    if (prevOrder[k] !== placed[k]) {
      orderChanged = true;
      break;
    }
  }
  if (!orderChanged && !dateChanged) return { data: next, dateChanged: false, orderChanged: false };
  return {
    data: { ...next, registerOrder: placed },
    dateChanged,
    orderChanged,
  };
}
function setJournalDate(data: FinanceData, journalId: string, date: string) {
  return {
    ...data,
    journals: data.journals.map((j) =>
      j.id === journalId
        ? {
            ...j,
            date,
          }
        : j,
    ),
  };
}
function rescheduleCheck(data: FinanceData, id: string, date: string) {
  const check = data.checks.find((c) => c.id === id);
  if (!check) throw new Error("Check not found");
  if (check.status === "voided" || check.status === "bounced")
    throw new Error("Voided checks stay on their original date.");
  if (check.issueDate === date) return data;
  const postDate = check.postDate < date ? date : check.postDate;
  const next = setJournalDate(data, check.journalId, date);
  return {
    ...next,
    checks: next.checks.map((c) =>
      c.id === id
        ? {
            ...c,
            issueDate: date,
            postDate,
          }
        : c,
    ),
  };
}
function rescheduleReceipt(data: FinanceData, id: string, date: string) {
  const receipt = data.receipts.find((r) => r.id === id);
  if (!receipt) throw new Error("Receipt not found");
  if (receipt.status === "void") throw new Error("Voided receipts stay on their original date.");
  if (receipt.date === date) return data;
  let next = setJournalDate(data, receipt.journalId, date);
  const apps = receipt.kind === "payment" ? receiptApplications(receipt) : [];
  if (apps.length > 0) {
    const appPayByInvoice = new Map(apps.map((a) => [a.invoiceId, a.paymentId]));
    next = {
      ...next,
      invoices: next.invoices.map((invoice) => {
        const targetPayId = appPayByInvoice.get(invoice.id);
        if (!targetPayId) return invoice;
        return {
          ...invoice,
          payments: invoice.payments.map((p) => (p.id === targetPayId ? { ...p, date } : p)),
        };
      }),
    };
  }
  return {
    ...next,
    receipts: next.receipts.map((r) =>
      r.id === id
        ? {
            ...r,
            date,
            postDate: r.postDate === r.date ? date : r.postDate,
          }
        : r,
    ),
  };
}
function rescheduleBillPayment(data: FinanceData, paymentId: string, date: string) {
  const bill = data.bills.find((b) => b.payments.some((p) => p.id === paymentId));
  if (!bill) throw new Error("Payment not found");
  const payment = bill.payments.find((p) => p.id === paymentId);
  if (!payment) throw new Error("Payment not found");
  if (payment.date === date) return data;
  const next = setJournalDate(data, payment.journalId, date);
  return {
    ...next,
    bills: next.bills.map((b) =>
      b.id === bill.id
        ? {
            ...b,
            payments: b.payments.map((p) =>
              p.id === paymentId
                ? {
                    ...p,
                    date,
                  }
                : p,
            ),
          }
        : b,
    ),
  };
}
function dropJournalsAndReversals(data: FinanceData, ids: Array<string | undefined>) {
  const drop = new Set(ids.filter((id) => Boolean(id)));
  if (drop.size === 0) return data;
  for (const journal of data.journals)
    if (journal.sourceType === "reversal" && journal.sourceId && drop.has(journal.sourceId))
      drop.add(journal.id);
  return {
    ...data,
    journals: data.journals.filter((j) => !drop.has(j.id)),
  };
}
function dropOnlyReversals(
  data: FinanceData,
  originalJournalIds: Array<string | undefined>,
  explicitReversalIds: Array<string | undefined> = [],
): FinanceData {
  const origSet = new Set(originalJournalIds.filter((id): id is string => Boolean(id)));
  const drop = new Set(explicitReversalIds.filter((id): id is string => Boolean(id)));
  for (const j of data.journals) {
    if (j.sourceType === "reversal" && j.sourceId && origSet.has(j.sourceId)) {
      drop.add(j.id);
    }
  }
  if (drop.size === 0) return data;
  return {
    ...data,
    journals: data.journals.filter((j) => !drop.has(j.id)),
  };
}

function syncReversalsFor(
  data: FinanceData,
  originalJournalId: string | undefined,
  explicitReversalId?: string,
): FinanceData {
  if (!originalJournalId) return data;
  const orig = data.journals.find((j) => j.id === originalJournalId);
  if (!orig) return data;
  const hasReversal = data.journals.some(
    (j) =>
      j.id === explicitReversalId ||
      (j.sourceType === "reversal" && j.sourceId === originalJournalId),
  );
  if (!hasReversal) return data;
  return {
    ...data,
    journals: data.journals.map((j) => {
      if (
        j.id !== explicitReversalId &&
        !(j.sourceType === "reversal" && j.sourceId === originalJournalId)
      ) {
        return j;
      }
      return {
        ...j,
        lines: orig.lines.map((l) => ({
          id: newId(),
          accountId: l.accountId,
          debit: l.credit,
          credit: l.debit,
          memo: l.memo,
        })),
      };
    }),
  };
}

function patchJournalAmount(data: FinanceData, journalId: string, input: PatchJournalAmountInput) {
  return {
    ...data,
    journals: data.journals.map((journal) => {
      if (journal.id !== journalId) return journal;
      const amount = input.amount;
      if (typeof amount === "number" && journal.lines.length > 2) {
        throw new Error("Multi-line journals cannot have their amount overwritten directly.");
      }
      const lines =
        journal.lines.length > 2
          ? journal.lines.map((line) => ({
              ...line,
              memo: input.memo ?? line.memo,
            }))
          : journal.lines.map((line) => {
              const isDebit = line.debit > 0 && line.credit === 0;
              const nextAmount =
                typeof amount === "number" ? amount : isDebit ? line.debit : line.credit;
              if (isDebit) {
                return {
                  ...line,
                  accountId: input.debitAccountId ?? line.accountId,
                  debit: nextAmount,
                  credit: 0,
                  memo: input.memo ?? line.memo,
                };
              }
              return {
                ...line,
                accountId: input.creditAccountId ?? line.accountId,
                debit: 0,
                credit: nextAmount,
                memo: input.memo ?? line.memo,
              };
            });
      const debit = lines.reduce((s, l) => s + l.debit, 0);
      const credit = lines.reduce((s, l) => s + l.credit, 0);
      if (debit !== credit) {
        throw new Error(`Unbalanced journal patch: debit ${debit} credit ${credit}`);
      }
      return {
        ...journal,
        date: input.date ?? journal.date,
        description: input.description ?? journal.description,
        lines,
      };
    }),
  };
}
export function updateCheck(
  data: FinanceData,
  id: string,
  patch: Partial<CheckRecord> & { allowReconciled?: boolean; restore?: boolean },
): FinanceData {
  const check = data.checks.find((c) => c.id === id);
  if (!check) throw new Error("Check not found");
  const isVoided = check.status === "voided" || check.status === "bounced";
  const payee = (patch.payee ?? check.payee).trim();
  const vendorIdPatch = patch.vendorId !== undefined ? patch.vendorId || undefined : check.vendorId;
  const amount = Math.round(patch.amount ?? check.amount);
  const issueDate = patch.issueDate ?? check.issueDate;
  const postDate =
    patch.postDate ??
    (check.postDate && check.postDate !== check.issueDate
      ? issueDate > check.postDate
        ? issueDate
        : check.postDate
      : issueDate);
  const memo = patch.memo ?? check.memo;
  const checkNumber = (patch.checkNumber ?? check.checkNumber).trim() || check.checkNumber;
  const accountId = patch.accountId ?? check.accountId;
  const bankId = patch.bankId ?? check.bankId;
  const nextTaxRate =
    patch.taxRate !== undefined ? Math.max(0, Number(patch.taxRate) || 0) : (check.taxRate ?? 0);
  if (!payee) throw new Error("Payee is required.");
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new Error("Amount must be greater than zero");
  if (patch.accountId && patch.accountId !== check.accountId) {
    assertCategoryAccount(data, patch.accountId, "Charge account");
  }
  const bank =
    bankId !== check.bankId
      ? assertActiveBank(data, bankId)
      : data.banks.find((b) => b.id === bankId);
  if (!bank) throw new Error("Bank not found");
  const wasReconciled = check.recon === "reconciled";
  const memoOnly =
    !patch.restore &&
    payee === check.payee &&
    amount === check.amount &&
    issueDate === check.issueDate &&
    postDate === (check.postDate ?? check.issueDate) &&
    checkNumber === check.checkNumber &&
    accountId === check.accountId &&
    bankId === check.bankId &&
    nextTaxRate === (check.taxRate ?? 0);
  assertCanMutateCashLine(data, {
    kind: "check",
    sourceId: id,
    bankId: check.bankId,
    dates: [check.issueDate, issueDate],
    allowReconciled: patch.allowReconciled,
  });
  const restoring = isVoided && Boolean(patch.restore);
  if (restoring) {
    assertReversalsOpen(data, [check.journalId], [check.reversalJournalId]);
  }
  const journal = data.journals.find((j) => j.id === check.journalId);
  const inputVat = data.accounts.find((a) => a.code === "1300");
  const isPayrollSplit =
    Boolean(check.employeeId) ||
    ((journal?.lines.length ?? 0) > 2 &&
      !(check.taxRate && check.taxRate > 0) &&
      !(inputVat && journal?.lines.some((l) => l.accountId === inputVat.id)));

  const preserveLegacyVatLines =
    patch.taxRate === undefined &&
    nextTaxRate === 0 &&
    !(check.taxRate && check.taxRate > 0) &&
    amount === check.amount &&
    accountId === check.accountId &&
    Boolean(inputVat && journal?.lines.some((l) => l.accountId === inputVat.id));
  let next: FinanceData;
  if (isPayrollSplit) {
    if (amount !== check.amount) {
      throw new Error(
        "Cannot change the amount of a split payroll check directly. Void or delete it and re-post from Employees → Pay.",
      );
    }
    if (accountId !== check.accountId) {
      throw new Error("Cannot change the expense account of a split payroll check directly.");
    }
    const oldBank = data.banks.find((b) => b.id === check.bankId);
    const description = `Check ${checkNumber} — ${payee}`;
    next = {
      ...data,
      journals: data.journals.map((j) => {
        if (j.id !== check.journalId) return j;
        return {
          ...j,
          date: issueDate,
          description,
          lines: j.lines.map((l) =>
            oldBank && l.accountId === oldBank.accountId && l.credit > 0
              ? { ...l, accountId: bank.accountId }
              : l,
          ),
        };
      }),
    };
  } else if (preserveLegacyVatLines) {
    const oldBank = data.banks.find((b) => b.id === check.bankId);
    const description = `Check ${checkNumber} — ${payee}`;
    next = {
      ...data,
      journals: data.journals.map((j) => {
        if (j.id !== check.journalId) return j;
        return {
          ...j,
          date: issueDate,
          description,
          lines: j.lines.map((l) => {
            if (oldBank && l.accountId === oldBank.accountId && l.credit > 0) {
              return { ...l, accountId: bank.accountId };
            }
            if (l.accountId === accountId && l.debit > 0) {
              return { ...l, memo };
            }
            return l;
          }),
        };
      }),
    };
  } else if (nextTaxRate > 0 || (check.taxRate ?? 0) > 0 || (journal?.lines.length ?? 0) > 2) {
    const net = nextTaxRate > 0 ? Math.round((amount * 100) / (100 + nextTaxRate)) : amount;
    const tax = amount - net;
    if (tax > 0 && !inputVat) throw new Error("Input VAT account (1300) missing");
    const description = `Check ${checkNumber} — ${payee}`;
    const rebuilt = [
      { id: newId(), accountId, debit: net, credit: 0, memo },
      ...(tax > 0 && inputVat
        ? [{ id: newId(), accountId: inputVat.id, debit: tax, credit: 0, memo: "" }]
        : []),
      { id: newId(), accountId: bank.accountId, debit: 0, credit: amount, memo: "" },
    ];
    next = {
      ...data,
      journals: data.journals.map((j) =>
        j.id === check.journalId ? { ...j, date: issueDate, description, lines: rebuilt } : j,
      ),
    };
  } else {
    next = patchJournalAmount(data, check.journalId, {
      date: issueDate,
      description: `Check ${checkNumber} — ${payee}`,
      amount,
      memo,
      debitAccountId: accountId,
      creditAccountId: bank.accountId,
    });
  }
  if (restoring) {
    next = dropOnlyReversals(next, [check.journalId], [check.reversalJournalId]);
  } else if (isVoided) {
    next = syncReversalsFor(next, check.journalId, check.reversalJournalId);
  }
  const bankMoved = bankId !== check.bankId;
  const resetRecon = bankMoved || (wasReconciled && !isVoided && !memoOnly);
  if (resetRecon) {
    next = dropLineFromReconHistory(next, "check", id, check.bankId);
  }
  next = {
    ...next,
    checks: next.checks.map((c) =>
      c.id === id
        ? {
            ...c,
            payee,
            vendorId: vendorIdPatch,
            amount,
            issueDate,
            postDate,
            memo,
            checkNumber,
            accountId,
            bankId,
            taxRate: !isPayrollSplit && nextTaxRate > 0 ? nextTaxRate : undefined,
            ...(restoring
              ? {
                  status: "pending" as const,
                  recon: "pending" as const,
                  reversalJournalId: undefined,
                }
              : resetRecon
                ? { recon: "pending" as const, status: "pending" as const }
                : {}),
          }
        : c,
    ),
  };
  if (restoring) {
    next = appendAudit(next, "restore-check", `Restored check #${checkNumber}`);
  } else if (wasReconciled && !memoOnly) {
    next = appendAudit(
      next,
      "edit-reconciled",
      `Edited reconciled check #${checkNumber} (reset to pending)`,
    );
  } else {
    next = appendAudit(next, "edit-check", `Edited check #${checkNumber} (${payee})`, {
      old: formatMoney(check.amount, data.settings.currency),
      new: formatMoney(amount, data.settings.currency),
    });
  }
  return finalizePeriodMutation(
    next,
    data,
    [check.issueDate, issueDate],
    "edit-check",
    `Check ${checkNumber}`,
  );
}

function rescaleReceiptLines(lines: InvoiceLine[], oldSub: number, newSub: number): InvoiceLine[] {
  if (lines.length === 0 || oldSub <= 0 || newSub === oldSub) return lines;
  let allocated = 0;
  const scaled = lines.map((line, i, arr) => {
    const qty = line.quantity || 1;
    if (i === arr.length - 1) {
      const rest = newSub - allocated;
      return { ...line, unitPrice: Math.round(rest / qty) };
    }
    const lineAmt = Math.round(line.quantity * line.unitPrice);
    const nextAmt = Math.round((lineAmt * newSub) / oldSub);
    allocated += nextAmt;
    return { ...line, unitPrice: Math.round(nextAmt / qty) };
  });
  const got = invoiceSubtotal(scaled);
  if (got !== newSub && scaled.length > 0) {
    const last = scaled.at(-1)!;
    const qty = last.quantity || 1;
    const diff = newSub - got;
    if (qty === 1 || diff % qty === 0) {
      scaled[scaled.length - 1] = { ...last, unitPrice: last.unitPrice + Math.round(diff / qty) };
    } else if (qty > 1) {
      const baseUnit = last.unitPrice;
      scaled[scaled.length - 1] = { ...last, quantity: qty - 1, unitPrice: baseUnit };
      scaled.push({
        id: newId(),
        description: last.description,
        quantity: 1,
        unitPrice: baseUnit + diff,
      });
    }
  }
  return scaled;
}

export function updateReceipt(
  data: FinanceData,
  id: string,
  patch: Partial<Receipt> & { amount?: number; allowReconciled?: boolean; restore?: boolean },
): FinanceData {
  const receipt = data.receipts.find((r) => r.id === id);
  if (!receipt) throw new Error("Receipt not found");
  const isVoid = receipt.status === "void";
  const date = patch.date ?? receipt.date;
  const number = (patch.number ?? receipt.number).trim() || receipt.number;
  const rawFrom = (patch.receivedFrom ?? receipt.receivedFrom).trim();
  const receivedFrom = rawFrom || (receipt.kind === "cash-sale" ? "Walk-in customer" : "");
  const amount = Math.round(patch.amount ?? receipt.amount);
  const memo = patch.memo ?? receipt.memo;
  const method = patch.method ?? receipt.method;
  const checkNumber = (patch.checkNumber ?? receipt.checkNumber).trim();
  const bankId = patch.bankId ?? receipt.bankId;
  const postDate = patch.postDate ?? date;
  const prevTaxRate = receipt.taxRate ?? 0;
  const taxRate =
    receipt.kind === "cash-sale" && patch.taxRate !== undefined
      ? Math.max(0, Number(patch.taxRate) || 0)
      : prevTaxRate;
  if (!receivedFrom) throw new Error("Received from is required.");
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new Error("Amount must be greater than zero");
  if (methodNeedsReference(method) && !checkNumber)
    throw new Error(`Enter the ${methodLabel(method).toLowerCase()} reference.`);
  const wasReconciled = receipt.recon === "reconciled";

  // Safekept check still held (no bank journal yet): allow direct edits/restores cleanly.
  if (receipt.status === "held" && !receipt.journalId) {
    assertOpenPeriod(data, receipt.date);
    assertOpenPeriod(data, date);
    return finalizePeriodMutation(
      {
        ...data,
        receipts: data.receipts.map((r) =>
          r.id === id
            ? {
                ...r,
                number,
                date,
                postDate,
                receivedFrom,
                amount,
                memo,
                method,
                checkNumber,
                ...(receipt.kind === "cash-sale" ? { taxRate } : {}),
              }
            : r,
        ),
      },
      data,
      [receipt.date, date],
      "edit-receipt",
      `Receipt ${number}`,
    );
  }

  const bank =
    bankId !== receipt.bankId
      ? assertActiveBank(data, bankId)
      : data.banks.find((b) => b.id === bankId);
  if (!bank) throw new Error("Bank not found");
  const nextCustomerId =
    receipt.kind === "cash-sale" && patch.customerId !== undefined
      ? patch.customerId || undefined
      : receipt.customerId;
  const memoOnly =
    !patch.restore &&
    date === receipt.date &&
    number === receipt.number &&
    receivedFrom === receipt.receivedFrom &&
    nextCustomerId === receipt.customerId &&
    amount === receipt.amount &&
    method === receipt.method &&
    checkNumber === receipt.checkNumber &&
    bankId === receipt.bankId &&
    taxRate === prevTaxRate;
  const apps = receipt.kind === "payment" ? receiptApplications(receipt) : [];
  if (apps.length > 1 && amount !== receipt.amount) {
    throw new Error(
      "This receipt pays multiple invoices. Void or delete it and re-apply to change invoice amounts.",
    );
  }
  if (isVoid && patch.restore && apps.length > 0) {
    for (const app of apps) {
      const parentInv = data.invoices.find((i) => i.id === app.invoiceId);
      if (parentInv?.status === "void") {
        throw new Error("Restore the voided invoice first before restoring its payment.");
      }
    }
  }
  assertCanMutateCashLine(data, {
    kind: receipt.kind === "payment" ? "payment" : "receipt",
    sourceId: id,
    bankId: receipt.bankId,
    dates: [receipt.date, date],
    allowReconciled: patch.allowReconciled,
  });
  const restoring = isVoid && Boolean(patch.restore);
  if (restoring) {
    assertReversalsOpen(data, [receipt.journalId], [receipt.reversalJournalId]);
  }
  let next = data;
  if (apps.length > 0) {
    const appByInvoice = new Map(apps.map((a) => [a.invoiceId, a]));
    const isGrouped = apps.length > 1;
    next = {
      ...next,
      invoices: next.invoices.map((invoice) => {
        const app = appByInvoice.get(invoice.id);
        if (!app) return invoice;
        const appAmt = isGrouped ? app.amount : amount;
        const existsInInv = invoice.payments.some((p) => p.id === app.paymentId);
        let payments = invoice.payments.map((p) =>
          p.id === app.paymentId ? { ...p, date, amount: appAmt, bankId } : p,
        );
        if (!existsInInv && isVoid && patch.restore) {
          payments = [
            ...invoice.payments,
            { id: app.paymentId, date, amount: appAmt, bankId, journalId: receipt.journalId },
          ];
        }
        const paid = payments.reduce((s, p) => s + p.amount, 0);
        const total = invoiceTotal(data, invoice.id);
        if (paid > total) throw new Error("Payment exceeds the invoice total.");
        const status = paid <= 0 ? "sent" : paid >= total ? "paid" : "partial";
        return {
          ...invoice,
          payments,
          status: invoice.status === "void" ? invoice.status : status,
        };
      }),
    };
  }
  const checkBit =
    method === "check"
      ? `Check ${checkNumber} `
      : method === "card"
        ? `Card ${checkNumber} `
        : method === "echeck"
          ? `e-Check ${checkNumber} `
          : "";
  const description = `${checkBit}Receipt ${number} — ${receivedFrom}`.trim();
  const journal = next.journals.find((j) => j.id === receipt.journalId);
  const needsVatRebuild =
    receipt.kind === "cash-sale" &&
    (taxRate > 0 || prevTaxRate > 0 || (journal?.lines.length ?? 0) > 2);
  if (needsVatRebuild) {
    const sales = next.accounts.find((a) => a.code === "4000");
    const vat = next.accounts.find((a) => a.code === "2200");
    if (!sales) throw new Error("Income account missing");
    const sub = taxRate > 0 ? Math.round((amount * 100) / (100 + taxRate)) : amount;
    const tax = amount - sub;
    if (tax > 0 && !vat) throw new Error("Output VAT account (2200) missing");
    const creditLines =
      tax > 0 && vat
        ? [
            { id: newId(), accountId: sales.id, debit: 0, credit: sub, memo: memo || "" },
            { id: newId(), accountId: vat.id, debit: 0, credit: tax, memo: "" },
          ]
        : [{ id: newId(), accountId: sales.id, debit: 0, credit: amount, memo: memo || "" }];
    const rebuilt = [
      { id: newId(), accountId: bank.accountId, debit: amount, credit: 0, memo: memo || "" },
      ...creditLines,
    ];
    const deb = rebuilt.reduce((s, l) => s + l.debit, 0);
    const cred = rebuilt.reduce((s, l) => s + l.credit, 0);
    if (deb !== cred) throw new Error(`Unbalanced receipt journal: debit ${deb} credit ${cred}`);
    next = {
      ...next,
      journals: next.journals.map((j) => {
        if (j.id !== receipt.journalId) return j;
        return { ...j, date, description, lines: rebuilt };
      }),
    };
    if (receipt.kind === "cash-sale" && receipt.lines.length > 0 && receipt.amount > 0) {
      const oldSub =
        prevTaxRate > 0 ? Math.round((receipt.amount * 100) / (100 + prevTaxRate)) : receipt.amount;
      if (sub !== oldSub) {
        const scaled = rescaleReceiptLines(receipt.lines, oldSub, sub);
        next = {
          ...next,
          receipts: next.receipts.map((r) => (r.id === id ? { ...r, lines: scaled } : r)),
        };
      }
    }
  } else {
    next = patchJournalAmount(next, receipt.journalId, {
      date,
      description,
      amount,
      memo,
      debitAccountId: bank.accountId,
    });
    if (
      receipt.kind === "cash-sale" &&
      receipt.lines.length > 0 &&
      receipt.amount > 0 &&
      amount !== receipt.amount
    ) {
      const scaled = rescaleReceiptLines(receipt.lines, receipt.amount, amount);
      next = {
        ...next,
        receipts: next.receipts.map((r) => (r.id === id ? { ...r, lines: scaled } : r)),
      };
    }
  }
  if (restoring) {
    next = dropOnlyReversals(next, [receipt.journalId], [receipt.reversalJournalId]);
  } else if (isVoid) {
    next = syncReversalsFor(next, receipt.journalId, receipt.reversalJournalId);
  }
  const bankMoved = bankId !== receipt.bankId;
  const resetRecon = bankMoved || (wasReconciled && !isVoid && !memoOnly);
  if (resetRecon) {
    next = dropLineFromReconHistory(
      next,
      receipt.kind === "payment" ? "payment" : "receipt",
      id,
      receipt.bankId,
    );
  }
  next = {
    ...next,
    receipts: next.receipts.map((r) =>
      r.id === id
        ? {
            ...r,
            number,
            date,
            postDate,
            customerId: nextCustomerId,
            receivedFrom,
            amount,
            ...(receipt.kind === "cash-sale" ? { taxRate } : {}),
            memo,
            method,
            checkNumber,
            bankId,
            ...(restoring
              ? {
                  status: receipt.journalId ? ("posted" as const) : ("held" as const),
                  recon: "pending" as const,
                  reversalJournalId: undefined,
                }
              : resetRecon
                ? { recon: "pending" as const }
                : {}),
          }
        : r,
    ),
  };
  if (restoring) {
    next = appendAudit(next, "restore-receipt", `Restored receipt ${number}`);
  } else if (wasReconciled && !memoOnly) {
    next = appendAudit(
      next,
      "edit-reconciled",
      `Edited reconciled receipt ${number} (reset to pending)`,
    );
  } else {
    next = appendAudit(next, "edit-receipt", `Edited receipt ${number} (${receivedFrom})`, {
      old: formatMoney(receipt.amount, data.settings.currency),
      new: formatMoney(amount, data.settings.currency),
    });
  }
  return finalizePeriodMutation(
    next,
    data,
    [receipt.date, date],
    "edit-receipt",
    `Receipt ${number}`,
  );
}
export function updateBillRecord(
  data: FinanceData,
  id: string,
  patch: Partial<Bill> & { restore?: boolean },
): FinanceData {
  const bill = data.bills.find((b) => b.id === id);
  if (!bill) throw new Error("Bill not found");
  const isVoid = bill.status === "void";
  const date = patch.date ?? bill.date;
  const dueDate = patch.dueDate ?? bill.dueDate;
  const amount = Math.round(patch.amount ?? bill.amount);
  const memo = patch.memo ?? bill.memo;
  const reference = patch.reference !== undefined ? String(patch.reference) : bill.reference;
  const taxRate = patch.taxRate ?? bill.taxRate ?? 0;
  const accountId = patch.accountId ?? bill.accountId;
  if (patch.accountId && patch.accountId !== bill.accountId) {
    assertCategoryAccount(data, patch.accountId, "Expense account");
  }
  assertOpenPeriod(data, bill.date);
  assertOpenPeriod(data, date);
  if (bill.payments.some((p) => p.date && date > p.date)) {
    throw new Error("Bill date cannot be after a recorded payment.");
  }
  const paid = bill.payments.reduce((s, p) => s + p.amount, 0);
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new Error("Amount must be greater than zero");
  if (amount < paid) throw new Error("Amount cannot be less than already paid.");
  const computedStatus = paid <= 0 ? "open" : paid >= amount ? "paid" : "partial";
  const restoring = isVoid && Boolean(patch.restore);
  const restoreDates: string[] = [];
  if (restoring) {
    for (const p of bill.payments) {
      assertOpenPeriod(data, p.date);
      restoreDates.push(p.date);
    }
    restoreDates.push(
      ...assertReversalsOpen(data, [bill.journalId, ...bill.payments.map((p) => p.journalId)]),
    );
  }
  const status = isVoid && !restoring ? "void" : computedStatus;
  let next = data;
  if (bill.journalId) {
    const expense = next.accounts.find((a) => a.id === accountId);
    const ap = next.accounts.find((a) => a.code === "2000");
    const vat = next.accounts.find((a) => a.code === "1300");
    const journal = next.journals.find((j) => j.id === bill.journalId);
    const needsVatRebuild = taxRate > 0 || (journal?.lines.length ?? 0) > 2;
    if (needsVatRebuild && expense && ap) {
      const tax = taxRate > 0 ? amount - Math.round((amount * 100) / (100 + taxRate)) : 0;
      const net = amount - tax;
      if (tax > 0 && !vat) throw new Error("Input VAT account missing");
      const rebuilt =
        tax > 0 && vat
          ? [
              { id: newId(), accountId: expense.id, debit: net, credit: 0, memo: memo || "" },
              { id: newId(), accountId: vat.id, debit: tax, credit: 0, memo: "" },
              { id: newId(), accountId: ap.id, debit: 0, credit: amount, memo: "" },
            ]
          : [
              { id: newId(), accountId: expense.id, debit: amount, credit: 0, memo: memo || "" },
              { id: newId(), accountId: ap.id, debit: 0, credit: amount, memo: "" },
            ];
      const deb = rebuilt.reduce((s, l) => s + l.debit, 0);
      const cred = rebuilt.reduce((s, l) => s + l.credit, 0);
      if (deb !== cred) throw new Error(`Unbalanced bill journal: debit ${deb} credit ${cred}`);
      next = {
        ...next,
        journals: next.journals.map((j) => {
          if (j.id !== bill.journalId) return j;
          return {
            ...j,
            date,
            description: `Bill ${bill.number}${memo ? ` — ${memo}` : ""}`,
            lines: rebuilt,
          };
        }),
      };
    } else {
      next = patchJournalAmount(next, bill.journalId, {
        date,
        description: `Bill ${bill.number}${memo ? ` — ${memo}` : ""}`,
        amount,
        debitAccountId: accountId,
        memo,
      });
    }
  }
  if (restoring) {
    next = dropOnlyReversals(next, [bill.journalId, ...bill.payments.map((p) => p.journalId)]);
  } else if (isVoid) {
    next = syncReversalsFor(next, bill.journalId);
  }
  next = {
    ...next,
    bills: next.bills.map((b) =>
      b.id === id
        ? {
            ...b,
            date,
            dueDate,
            amount,
            accountId,
            memo,
            reference,
            taxRate,
            status,
          }
        : b,
    ),
  };
  if (restoring) {
    next = appendAudit(next, "restore-bill", `Restored bill ${bill.number}`);
  } else {
    next = appendAudit(next, "edit-bill", `Edited bill ${bill.number}`, {
      old: formatMoney(bill.amount, data.settings.currency),
      new: formatMoney(amount, data.settings.currency),
    });
  }
  return finalizePeriodMutation(
    next,
    data,
    [bill.date, date, ...restoreDates],
    "edit-bill",
    `Bill ${bill.number}`,
  );
}
export function updateBillPayment(
  data: FinanceData,
  billId: string,
  paymentId: string,
  patch: UpdateBillPaymentPatch,
): FinanceData {
  const bill = data.bills.find((b) => b.id === billId);
  if (!bill) throw new Error("Bill not found");
  if (bill.status === "void")
    throw new Error("Voided bills cannot have their payments edited. Restore the bill first.");
  const pay = bill.payments.find((p) => p.id === paymentId);
  if (!pay) throw new Error("Vendor payment not found");
  const date = patch.date ?? pay.date;
  const amount = Math.round(patch.amount ?? pay.amount);
  const bankId = patch.bankId ?? pay.bankId;
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new Error("Amount must be greater than zero");
  const bank =
    bankId !== pay.bankId
      ? assertActiveBank(data, bankId)
      : data.banks.find((b) => b.id === bankId);
  if (!bank) throw new Error("Bank not found");
  const wasReconciled = pay.recon === "reconciled";
  const memoOnly =
    date === pay.date && amount === pay.amount && bankId === pay.bankId && patch.memo !== undefined;
  assertCanMutateCashLine(data, {
    kind: "bill-payment",
    sourceId: paymentId,
    bankId: pay.bankId,
    dates: [pay.date, date],
    allowReconciled: patch.allowReconciled,
  });
  const resetRecon = bankId !== pay.bankId || (wasReconciled && !memoOnly);
  const payments = bill.payments.map((p) =>
    p.id === paymentId
      ? {
          ...p,
          date,
          amount,
          bankId,
          ...(resetRecon ? { recon: "pending" as const } : {}),
        }
      : p,
  );
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  if (paid > bill.amount) throw new Error("Total payments exceed bill amount.");
  const status = paid <= 0 ? "open" : paid >= bill.amount ? "paid" : "partial";
  const vendor = data.vendors.find((v) => v.id === bill.vendorId);
  let next = patchJournalAmount(data, pay.journalId, {
    date,
    description: `Payment ${bill.number} — ${vendor?.name ?? ""}`,
    amount,
    creditAccountId: bank.accountId,
    ...(patch.memo !== undefined ? { memo: patch.memo } : {}),
  });
  next = {
    ...next,
    bills: next.bills.map((b) => (b.id === bill.id ? { ...b, payments, status } : b)),
  };
  if (resetRecon) {
    next = dropLineFromReconHistory(next, "bill-payment", paymentId, pay.bankId);
  }
  if (wasReconciled && !memoOnly) {
    next = appendAudit(
      next,
      "edit-reconciled",
      `Edited reconciled bill payment on ${bill.number} (reset to pending)`,
    );
  } else {
    next = appendAudit(next, "edit-bill-payment", `Edited payment on ${bill.number}`, {
      old: formatMoney(pay.amount, data.settings.currency),
      new: formatMoney(amount, data.settings.currency),
    });
  }
  return finalizePeriodMutation(
    next,
    data,
    [pay.date, date],
    "edit-bill-payment",
    `Payment ${bill.number}`,
  );
}
export function updateJournalEntry(
  data: FinanceData,
  id: string,
  patch: UpdateJournalEntryInput,
): FinanceData {
  const journal = data.journals.find((j) => j.id === id);
  if (!journal) throw new Error("Entry not found");
  if (
    journal.sourceType !== "deposit" &&
    journal.sourceType !== "expense" &&
    journal.sourceType !== "transfer"
  )
    throw new Error("Open the source document to edit this line.");
  const nextDate = patch.date ?? journal.date;
  const wasReconciled =
    journal.sourceType === "transfer"
      ? journalAnyLegReconciled(journal) || journal.recon === "reconciled"
      : journal.recon === "reconciled";
  assertCanMutateCashLine(data, {
    kind: journal.sourceType,
    sourceId: id,
    dates: [journal.date, nextDate],
    allowReconciled: patch.allowReconciled,
  });
  const bankAccts = new Set(data.banks.map((b) => b.accountId));
  let bankNet = 0;
  for (const l of journal.lines) {
    if (bankAccts.has(l.accountId)) bankNet += l.debit - l.credit;
  }
  const prevDebitSum = journal.lines.reduce((s, l) => s + l.debit, 0);
  const prevDisplayAmt =
    journal.sourceType !== "transfer" && bankNet !== 0 ? Math.abs(bankNet) : prevDebitSum;
  const nextAmount = patch.amount !== undefined ? Math.round(patch.amount) : prevDisplayAmt;
  if (!Number.isSafeInteger(nextAmount) || nextAmount <= 0)
    throw new Error("Amount must be greater than zero");
  const amountChanged =
    patch.amount !== undefined && nextAmount !== prevDisplayAmt && nextAmount !== prevDebitSum;

  let debitAccountId: string | undefined;
  let creditAccountId: string | undefined;
  let bankChanged = false;
  let reconByBank = journal.reconByBank;

  if (journal.sourceType === "expense") {
    if (patch.accountId) {
      assertCategoryAccount(data, patch.accountId, "Expense account");
      debitAccountId = patch.accountId;
    }
    if (patch.bankId) {
      const prevCredit = journal.lines.find((l) => l.credit > 0)?.accountId;
      const prevBank = data.banks.find((b) => b.accountId === prevCredit);
      const bank = patch.bankId !== prevBank?.id ? assertActiveBank(data, patch.bankId) : prevBank;
      if (!bank) throw new Error("Bank not found");
      bankChanged = prevCredit !== bank.accountId;
      creditAccountId = bank.accountId;
    }
  } else if (journal.sourceType === "deposit") {
    if (patch.bankId) {
      const prevDebit = journal.lines.find((l) => l.debit > 0)?.accountId;
      const prevBank = data.banks.find((b) => b.accountId === prevDebit);
      const bank = patch.bankId !== prevBank?.id ? assertActiveBank(data, patch.bankId) : prevBank;
      if (!bank) throw new Error("Bank not found");
      bankChanged = prevDebit !== bank.accountId;
      debitAccountId = bank.accountId;
    }
    if (patch.accountId) {
      assertCategoryAccount(data, patch.accountId, "Deposit account");
      creditAccountId = patch.accountId;
    }
  } else if (journal.sourceType === "transfer") {
    const oldDebitId = journal.lines.find((l) => l.debit > 0)?.accountId;
    const oldCreditId = journal.lines.find((l) => l.credit > 0)?.accountId;
    const oldToBank = data.banks.find((b) => b.accountId === oldDebitId);
    const oldFromBank = data.banks.find((b) => b.accountId === oldCreditId);
    const nextFromBank = patch.fromBankId
      ? patch.fromBankId !== oldFromBank?.id
        ? assertActiveBank(data, patch.fromBankId, "Source bank")
        : oldFromBank
      : oldFromBank;
    const nextToBank = patch.toBankId
      ? patch.toBankId !== oldToBank?.id
        ? assertActiveBank(data, patch.toBankId, "Destination bank")
        : oldToBank
      : oldToBank;
    if ((patch.fromBankId && !nextFromBank) || (patch.toBankId && !nextToBank)) {
      throw new Error("Bank not found");
    }
    if (nextFromBank && nextToBank && nextFromBank.id === nextToBank.id) {
      throw new Error("Choose two different banks for a transfer.");
    }
    if (nextFromBank) {
      creditAccountId = nextFromBank.accountId;
      if (oldFromBank && nextFromBank.id !== oldFromBank.id) {
        bankChanged = true;
        if (reconByBank) {
          const { [oldFromBank.id]: _old, ...rest } = reconByBank;
          reconByBank = { ...rest, [nextFromBank.id]: "pending" };
        }
      }
    }
    if (nextToBank) {
      debitAccountId = nextToBank.accountId;
      if (oldToBank && nextToBank.id !== oldToBank.id) {
        bankChanged = true;
        if (reconByBank) {
          const { [oldToBank.id]: _old, ...rest } = reconByBank;
          reconByBank = { ...rest, [nextToBank.id]: "pending" };
        }
      }
    }
  }

  const inputVat = data.accounts.find((a) => a.code === "1300");
  const prevTaxRate = journal.sourceType === "expense" ? (journal.taxRate ?? 0) : 0;
  const nextTaxRate =
    journal.sourceType === "expense" && patch.taxRate !== undefined
      ? Math.max(0, Number(patch.taxRate) || 0)
      : prevTaxRate;
  const taxChanged = nextTaxRate !== prevTaxRate;
  const hasInputVatDebit = Boolean(
    inputVat && journal.lines.some((l) => l.accountId === inputVat.id && l.debit > 0),
  );
  const isTaxedExpense =
    journal.sourceType === "expense" && (nextTaxRate > 0 || prevTaxRate > 0 || hasInputVatDebit);
  const origDebitAcct =
    (isTaxedExpense && inputVat
      ? journal.lines.find((l) => l.debit > 0 && l.accountId !== inputVat.id)?.accountId
      : journal.lines.find((l) => l.debit > 0)?.accountId) ??
    journal.lines.find((l) => l.debit > 0)?.accountId;
  const origCreditAcct = journal.lines.find((l) => l.credit > 0)?.accountId;
  const accountsChanged =
    Boolean(debitAccountId && debitAccountId !== origDebitAcct) ||
    Boolean(creditAccountId && creditAccountId !== origCreditAcct);
  const memoOnly =
    !amountChanged && !bankChanged && !accountsChanged && !taxChanged && nextDate === journal.date;

  // Guard multi-line non-purchase journals (e.g. BIR 2550Q VAT remittance crediting 1300)
  // so editing amount/accounts cannot silently flatten multi-account lines into a simple 2-line expense.
  if (
    journal.lines.length > 2 &&
    !hasInputVatDebit &&
    prevTaxRate === 0 &&
    (amountChanged || accountsChanged || taxChanged)
  ) {
    throw new Error(
      "Multi-line remittance or split journals cannot have amount, tax, or accounts overwritten here. Reverse and post a replacement entry instead.",
    );
  }

  if (wasReconciled && !memoOnly && journal.sourceType === "transfer" && reconByBank) {
    const resetMap: Record<string, "pending"> = {};
    for (const k of Object.keys(reconByBank)) resetMap[k] = "pending";
    reconByBank = resetMap;
  }

  const resetRecon = bankChanged || (wasReconciled && !memoOnly);
  const reconCleaned = resetRecon ? dropLineFromReconHistory(data, journal.sourceType, id) : data;

  const preserveLegacyVatLines =
    journal.sourceType === "expense" &&
    patch.taxRate === undefined &&
    nextTaxRate === 0 &&
    prevTaxRate === 0 &&
    !amountChanged &&
    !accountsChanged &&
    hasInputVatDebit;

  let next: FinanceData;
  if (
    journal.sourceType === "expense" &&
    !preserveLegacyVatLines &&
    (nextTaxRate > 0 || prevTaxRate > 0 || hasInputVatDebit)
  ) {
    const expenseAcctId = debitAccountId ?? origDebitAcct;
    const bankAcctId = creditAccountId ?? origCreditAcct;
    if (!expenseAcctId || !bankAcctId) throw new Error("Expense accounts missing.");
    const net = nextTaxRate > 0 ? Math.round((nextAmount * 100) / (100 + nextTaxRate)) : nextAmount;
    const tax = nextAmount - net;
    if (tax > 0 && !inputVat) throw new Error("Input VAT account (1300) missing");
    const lineMemo =
      patch.memo ?? journal.lines.find((l) => l.accountId === expenseAcctId)?.memo ?? "";
    const rebuilt = [
      { id: newId(), accountId: expenseAcctId, debit: net, credit: 0, memo: lineMemo },
      ...(tax > 0 && inputVat
        ? [{ id: newId(), accountId: inputVat.id, debit: tax, credit: 0, memo: lineMemo }]
        : []),
      { id: newId(), accountId: bankAcctId, debit: 0, credit: nextAmount, memo: lineMemo },
    ];
    const targetBank = data.banks.find((b) => b.accountId === bankAcctId);
    next = {
      ...data,
      journals: data.journals.map((j) =>
        j.id !== id
          ? j
          : {
              ...j,
              date: patch.date ?? j.date,
              description: patch.description ?? j.description,
              ...(targetBank ? { sourceId: targetBank.id } : {}),
              taxRate: nextTaxRate > 0 ? nextTaxRate : undefined,
              lines: rebuilt,
            },
      ),
    };
  } else if (
    journal.lines.length > 2 &&
    !amountChanged &&
    (preserveLegacyVatLines || (bankChanged && (debitAccountId || creditAccountId)))
  ) {
    const prevBankAcct = journal.lines.find((l) => bankAccts.has(l.accountId))?.accountId;
    const targetBankAcct = debitAccountId ?? creditAccountId;
    const targetBankId = targetBankAcct
      ? data.banks.find((b) => b.accountId === targetBankAcct)?.id
      : undefined;
    next = {
      ...data,
      journals: data.journals.map((j) =>
        j.id !== id
          ? j
          : {
              ...j,
              date: patch.date ?? j.date,
              description: patch.description ?? j.description,
              ...(targetBankId ? { sourceId: targetBankId } : {}),
              lines: j.lines.map((l) => {
                const updatedAcct =
                  prevBankAcct && targetBankAcct && l.accountId === prevBankAcct
                    ? targetBankAcct
                    : l.accountId;
                return {
                  ...l,
                  accountId: updatedAcct,
                  memo: patch.memo ?? l.memo,
                };
              }),
            },
      ),
    };
  } else {
    next = patchJournalAmount(data, id, {
      date: patch.date,
      description: patch.description,
      memo: patch.memo,
      amount: amountChanged ? nextAmount : undefined,
      debitAccountId,
      creditAccountId,
    });
    if (patch.bankId && (journal.sourceType === "deposit" || journal.sourceType === "expense")) {
      next = {
        ...next,
        journals: next.journals.map((j) => (j.id === id ? { ...j, sourceId: patch.bankId } : j)),
      };
    }
  }

  if (resetRecon) {
    next = { ...next, reconHistory: reconCleaned.reconHistory };
  }
  if (resetRecon || reconByBank !== journal.reconByBank) {
    next = {
      ...next,
      journals: next.journals.map((j) =>
        j.id !== id
          ? j
          : {
              ...j,
              ...(resetRecon ? { recon: "pending" as const } : {}),
              ...(reconByBank ? { reconByBank } : {}),
            },
      ),
    };
  }
  if (wasReconciled && !memoOnly) {
    next = appendAudit(
      next,
      "edit-reconciled",
      `Edited reconciled ${journal.sourceType} (reset to pending)`,
    );
  } else {
    next = appendAudit(
      next,
      "edit-journal",
      `Edited ${journal.sourceType}: ${patch.description ?? journal.description}`,
    );
  }
  return finalizePeriodMutation(
    next,
    data,
    [journal.date, nextDate],
    "edit-journal",
    journal.description,
  );
}
export function updateInvoiceRecord(
  data: FinanceData,
  id: string,
  patch: UpdateInvoicePatch,
): FinanceData {
  const invoice = data.invoices.find((i) => i.id === id);
  if (!invoice) throw new Error("Invoice not found");
  const isVoid = invoice.status === "void";
  const date = patch.date ?? invoice.date;
  const dueDate = patch.dueDate ?? invoice.dueDate;
  const notes = patch.notes ?? invoice.notes;
  assertOpenPeriod(data, invoice.date);
  assertOpenPeriod(data, date);
  if (invoice.payments.some((p) => p.date && date > p.date)) {
    throw new Error("Invoice date cannot be after a recorded payment.");
  }
  let lines = invoice.lines;
  if (patch.lines) {
    for (const rawLine of patch.lines) {
      if (!rawLine.description?.trim()) continue;
      if (!Number.isFinite(rawLine.quantity ?? 0) || (rawLine.quantity ?? 0) <= 0) {
        throw new Error("Invoice line quantity must be greater than zero.");
      }
      if (!Number.isFinite(rawLine.unitPrice ?? 0) || (rawLine.unitPrice ?? 0) < 0) {
        throw new Error("Invoice unit price cannot be negative.");
      }
    }
    lines = patch.lines
      .filter((l): l is Partial<LineItemInput> & { description: string; quantity: number } =>
        Boolean(l.description?.trim() && (l.quantity ?? 0) > 0),
      )
      .map((l, i) => ({
        id: l.id || invoice.lines[i]?.id || newId(),
        description: String(l.description).trim(),
        quantity: l.quantity,
        unitPrice: Math.round(l.unitPrice ?? 0),
      }));
    if (lines.length === 0) throw new Error("Add at least one line");
  }
  const taxRate = patch.taxRate ?? invoice.taxRate;
  const sub = invoiceSubtotal(lines);
  // Keep tax when the invoice carries a rate (historical); Settings only seeds new invoices.
  const total = sub + invoiceTax(sub, taxRate, taxRate > 0);
  const paid = invoice.payments.reduce((s, p) => s + p.amount, 0);
  if (total < paid) throw new Error("Total cannot be less than already paid.");
  const restoring = isVoid && Boolean(patch.restore);
  const restoreDates: string[] = [];
  if (restoring) {
    const activePayIds = new Set(invoice.payments.map((p) => p.id));
    const activePayJournals = new Set(invoice.payments.map((p) => p.journalId));
    const childReceiptsCheck = data.receipts.filter(
      (r) =>
        r.invoiceId === id &&
        r.status === "void" &&
        ((r.paymentId && activePayIds.has(r.paymentId)) || activePayJournals.has(r.journalId)),
    );
    for (const p of invoice.payments) {
      assertOpenPeriod(data, p.date);
      restoreDates.push(p.date);
    }
    for (const r of childReceiptsCheck) {
      assertOpenPeriod(data, r.date);
      restoreDates.push(r.date);
    }
    restoreDates.push(
      ...assertReversalsOpen(
        data,
        [
          invoice.journalId,
          ...invoice.payments.map((p) => p.journalId),
          ...childReceiptsCheck.map((r) => r.journalId),
        ],
        childReceiptsCheck.map((r) => r.reversalJournalId),
      ),
    );
  }
  const nextBaseStatus =
    invoice.status === "draft" && patch.status === "sent"
      ? "sent"
      : restoring
        ? "sent"
        : invoice.status;
  const computedStatus =
    nextBaseStatus === "draft" ? "draft" : paid <= 0 ? "sent" : paid >= total ? "paid" : "partial";
  const status = isVoid && !restoring ? "void" : computedStatus;
  const customer = data.customers.find((c) => c.id === invoice.customerId);
  let next = data;
  let journalId = invoice.journalId;
  if (invoice.journalId || (status !== "draft" && total > 0)) {
    const ar = next.accounts.find((a) => a.code === "1200");
    const sales = next.accounts.find((a) => a.code === "4000");
    const vat = next.accounts.find((a) => a.code === "2200");
    if (!ar || !sales) throw new Error("AR or income account missing");
    const tax = total - sub;
    if (tax > 0 && !vat) throw new Error("Output VAT account (2200) missing");
    const creditLines =
      tax > 0 && vat
        ? [
            { id: newId(), accountId: sales.id, debit: 0, credit: sub, memo: "" },
            { id: newId(), accountId: vat.id, debit: 0, credit: tax, memo: "" },
          ]
        : [{ id: newId(), accountId: sales.id, debit: 0, credit: total, memo: "" }];
    const description = `Invoice ${invoice.number} — ${customer?.name ?? ""}`.trim();
    if (invoice.journalId) {
      const validated = makeJournal({
        date,
        description,
        sourceType: "invoice",
        sourceId: invoice.id,
        lines: [{ accountId: ar.id, debit: total, credit: 0, memo: "" }, ...creditLines],
      });
      next = {
        ...next,
        journals: next.journals.map((journal) => {
          if (journal.id !== invoice.journalId) return journal;
          return {
            ...journal,
            date,
            description,
            lines: validated.lines,
          };
        }),
      };
    } else {
      const created = makeJournal({
        date,
        description,
        sourceType: "invoice",
        sourceId: invoice.id,
        lines: [{ accountId: ar.id, debit: total, credit: 0 }, ...creditLines],
      });
      journalId = created.id;
      next = { ...next, journals: [...next.journals, created] };
    }
  }
  if (restoring) {
    const activePayIds = new Set(invoice.payments.map((p) => p.id));
    const activePayJournals = new Set(invoice.payments.map((p) => p.journalId));
    const isLinkedPayment = (r: Receipt) =>
      r.invoiceId === id &&
      r.status === "void" &&
      ((r.paymentId && activePayIds.has(r.paymentId)) || activePayJournals.has(r.journalId));
    const childReceipts = next.receipts.filter(isLinkedPayment);
    next = dropOnlyReversals(
      next,
      [
        journalId,
        ...invoice.payments.map((p) => p.journalId),
        ...childReceipts.map((r) => r.journalId),
      ],
      childReceipts.map((r) => r.reversalJournalId),
    );
    next = {
      ...next,
      receipts: next.receipts.map((r) =>
        isLinkedPayment(r)
          ? {
              ...r,
              status: "posted" as const,
              recon: "pending" as const,
              reversalJournalId: undefined,
            }
          : r,
      ),
    };
  } else if (isVoid) {
    next = syncReversalsFor(next, journalId);
  }
  next = {
    ...next,
    invoices: next.invoices.map((i) =>
      i.id === id
        ? {
            ...i,
            date,
            dueDate,
            notes,
            lines,
            taxRate,
            status,
            journalId,
          }
        : i,
    ),
  };
  if (restoring) {
    next = appendAudit(next, "restore-invoice", `Restored invoice ${invoice.number}`);
  } else {
    next = appendAudit(next, "edit-invoice", `Edited invoice ${invoice.number}`, {
      old: formatMoney(invoiceTotal(data, id), data.settings.currency),
      new: formatMoney(total, data.settings.currency),
    });
  }
  return finalizePeriodMutation(
    next,
    data,
    [invoice.date, date, ...restoreDates],
    "edit-invoice",
    `Invoice ${invoice.number}`,
  );
}
function applySettingsPatch(data: FinanceData, patch: Partial<Settings>): FinanceData {
  const settings = {
    ...data.settings,
    ...patch,
    modules: {
      ...DEFAULT_REGIONAL_MODULES,
      ...data.settings.modules,
      ...(patch.modules ?? {}),
    },
    fxRates: patch.fxRates ?? data.settings.fxRates ?? [],
    secondaryCurrency: patch.secondaryCurrency ?? data.settings.secondaryCurrency ?? "",
    forecastDays: parseForecastDays(patch.forecastDays ?? data.settings.forecastDays),
  };
  const anyPayroll = Boolean(
    settings.modulePhPayroll ||
    settings.modules?.usPayroll ||
    settings.modules?.ukPaye ||
    settings.modules?.auBas ||
    settings.modules?.sgCpf,
  );
  let accounts = data.accounts;
  if (settings.modulePhPayroll || anyPayroll) {
    accounts = ensureSystemAccounts(accounts, {
      phPayroll: settings.modulePhPayroll,
      anyPayroll,
    });
  }
  return {
    ...data,
    settings,
    accounts,
  };
}

export function updateSettings(data: FinanceData, patch: Partial<Settings>): FinanceData {
  let next = applySettingsPatch(data, patch);
  if (
    patch.allowEditClosedPeriods !== undefined &&
    Boolean(patch.allowEditClosedPeriods) !== Boolean(data.settings.allowEditClosedPeriods)
  ) {
    next = appendAudit(
      next,
      "settings-lock",
      `Allow editing closed periods switched ${patch.allowEditClosedPeriods ? "ON" : "OFF"}`,
      {
        old: String(Boolean(data.settings.allowEditClosedPeriods)),
        new: String(Boolean(patch.allowEditClosedPeriods)),
      },
    );
  }
  if (patch.closedThrough !== undefined && patch.closedThrough !== data.settings.closedThrough) {
    next = appendAudit(next, "settings-lock", "Updated closed-through date", {
      old: data.settings.closedThrough ?? "",
      new: patch.closedThrough ?? "",
    });
  }
  return next;
}

export function reassignCashBank(data: FinanceData, input: ReassignCashBankInput): FinanceData {
  if (input.kind === "opening") throw new Error("Opening balance stays on its banks.");
  const date = cashLineDate(data, input.kind, input.sourceId);
  assertCanMutateCashLine(data, {
    kind: input.kind,
    sourceId: input.sourceId,
    bankId: input.fromBankId,
    dates: [date],
  });
  const bank = data.banks.find((b) => b.id === input.bankId);
  if (!bank || bank.archived) throw new Error("Bank not found");
  let next: FinanceData;
  if (input.kind === "check") next = updateCheck(data, input.sourceId, { bankId: input.bankId });
  else if (input.kind === "receipt" || input.kind === "payment")
    next = updateReceipt(data, input.sourceId, { bankId: input.bankId });
  else if (input.kind === "bill-payment")
    next = reassignBillPayment(data, input.sourceId, input.bankId);
  else if (input.kind === "deposit" || input.kind === "expense" || input.kind === "transfer") {
    const j = data.journals.find((x) => x.id === input.sourceId);
    if (j?.sourceType === "manual" || (j?.sourceType === "reversal" && Boolean(j.reconByBank))) {
      throw new Error(
        "Manual journal entries and reversals cannot move banks from Bank Register — open Ledger instead.",
      );
    }
    next = reassignJournalBank(data, input.sourceId, input.bankId, input.fromBankId);
  } else {
    throw new Error("This line cannot move banks.");
  }
  return finalizePeriodMutation(
    next,
    data,
    [date],
    "reassign-bank",
    `${input.kind} → ${bank.nickname}`,
  );
}
export function reassignCashBanks(
  data: FinanceData,
  lines: CashPick[],
  bankId: string,
): FinanceData {
  const destBank = data.banks.find((b) => b.id === bankId);
  const seenTransfers = new Set<string>();
  return lines.reduce((acc, line) => {
    if (line.kind === "transfer") {
      if (seenTransfers.has(line.sourceId)) return acc;
      const journal = acc.journals.find((j) => j.id === line.sourceId);
      if (destBank && journal?.lines.some((l) => l.accountId === destBank.accountId)) {
        return acc;
      }
      seenTransfers.add(line.sourceId);
    }
    return reassignCashBank(acc, {
      ...line,
      bankId,
    });
  }, data);
}
function reassignBillPayment(data: FinanceData, paymentId: string, bankId: string) {
  const bank = data.banks.find((b) => b.id === bankId);
  if (!bank) throw new Error("Bank not found");
  const bill = data.bills.find((b) => b.payments.some((p) => p.id === paymentId));
  if (!bill) throw new Error("Vendor payment not found");
  const payment = bill.payments.find((p) => p.id === paymentId);
  if (!payment) throw new Error("Vendor payment not found");
  if (payment.bankId === bankId) return data;
  const next = patchJournalAmount(data, payment.journalId, { creditAccountId: bank.accountId });
  return {
    ...next,
    bills: next.bills.map((b) =>
      b.id === bill.id
        ? {
            ...b,
            payments: b.payments.map((p) =>
              p.id === paymentId
                ? {
                    ...p,
                    bankId,
                    recon: "pending" as const,
                  }
                : p,
            ),
          }
        : b,
    ),
  };
}
function reassignJournalBank(
  data: FinanceData,
  journalId: string,
  toBankId: string,
  fromBankId?: string,
) {
  const journal = data.journals.find((j) => j.id === journalId);
  if (!journal) throw new Error("Entry not found");
  const toBank = data.banks.find((b) => b.id === toBankId);
  if (!toBank) throw new Error("Bank not found");
  const fromBank = fromBankId
    ? data.banks.find((b) => b.id === fromBankId)
    : data.banks.find((b) => journal.lines.some((l) => l.accountId === b.accountId));
  if (!fromBank) throw new Error("Source bank not found");
  if (fromBank.id === toBank.id) return data;
  if (!journal.lines.find((l) => l.accountId === fromBank.accountId))
    throw new Error("This line is not on that bank.");
  if (journal.lines.some((l) => l.accountId === toBank.accountId))
    throw new Error("That bank is already on this transfer. Pick a different account.");
  const description =
    journal.sourceType === "transfer"
      ? journal.description.replace(fromBank.nickname, toBank.nickname)
      : journal.description === `Deposit — ${fromBank.nickname}`
        ? `Deposit — ${toBank.nickname}`
        : journal.description === `Expense — ${fromBank.nickname}`
          ? `Expense — ${toBank.nickname}`
          : journal.description;
  return {
    ...data,
    journals: data.journals.map((j) => {
      if (j.id !== journalId) return j;
      let reconByBank = j.reconByBank;
      if (reconByBank && Object.hasOwn(reconByBank, fromBank.id)) {
        const { [fromBank.id]: _moved, ...rest } = reconByBank;
        reconByBank = { ...rest, [toBank.id]: "pending" };
      }
      return {
        ...j,
        description,
        ...((j.sourceType === "deposit" || j.sourceType === "expense") &&
        (!j.sourceId || j.sourceId === fromBank.id)
          ? { sourceId: toBank.id }
          : {}),
        ...(j.sourceType === "transfer" ? {} : { recon: "pending" as const }),
        ...(reconByBank ? { reconByBank } : {}),
        lines: j.lines.map((l) =>
          l.accountId === fromBank.accountId
            ? {
                ...l,
                accountId: toBank.accountId,
              }
            : l,
        ),
      };
    }),
  };
}

function cashReconOf(
  data: FinanceData,
  kind: string,
  sourceId: string,
  bankId?: string,
): "pending" | "cleared" | "reconciled" {
  if (kind === "check") return data.checks.find((c) => c.id === sourceId)?.recon ?? "pending";
  if (kind === "receipt" || kind === "payment")
    return data.receipts.find((r) => r.id === sourceId)?.recon ?? "pending";
  if (kind === "bill-payment") {
    for (const bill of data.bills) {
      const pay = bill.payments.find((p) => p.id === sourceId);
      if (pay) return pay.recon ?? "pending";
    }
  }
  if (kind === "deposit" || kind === "expense" || kind === "transfer" || kind === "journal") {
    const journal = data.journals.find((j) => j.id === sourceId);
    if (!journal) return "pending";
    if (
      kind === "transfer" ||
      journal.sourceType === "transfer" ||
      ((journal.sourceType === "manual" || journal.sourceType === "reversal") &&
        journal.reconByBank)
    ) {
      if (bankId) return journalLegRecon(journal, bankId);
      // No bank: any reconciled leg locks edit/delete/reschedule of the shared journal.
      return journalAnyLegReconciled(journal) ? "reconciled" : (journal.recon ?? "pending");
    }
    return journal.recon ?? "pending";
  }
  return "pending";
}

function assertUnlocked(data: FinanceData, kind: string, sourceId: string, bankId?: string) {
  if (cashReconOf(data, kind, sourceId, bankId) === "reconciled") {
    throw new Error("This line is reconciled. Unlock it first.");
  }
}

export function setCashRecon(data: FinanceData, input: SetCashReconInput): FinanceData {
  if (input.recon === "reconciled") {
    throw new Error("Mark reconciled from Reconcile → Finish statement.");
  }
  const locked = lineOnFinishedRecon(data, input.kind, input.sourceId, input.bankId);
  if (locked) {
    throw new Error(`This line is on the ${locked.statementDate} statement. Undo that rec first.`);
  }
  const date = cashLineDate(data, input.kind, input.sourceId);
  if (date) assertOpenPeriod(data, date);
  const next = applyCashRecon(data, input);
  return finalizePeriodMutation(
    next,
    data,
    [date],
    "recon-status",
    `${input.kind} → ${input.recon}`,
  );
}

function cashLineDate(data: FinanceData, kind: string, sourceId: string): string {
  if (kind === "check") return data.checks.find((c) => c.id === sourceId)?.issueDate ?? "";
  if (kind === "receipt" || kind === "payment")
    return data.receipts.find((r) => r.id === sourceId)?.date ?? "";
  if (kind === "bill-payment") {
    for (const bill of data.bills) {
      const pay = bill.payments.find((p) => p.id === sourceId);
      if (pay) return pay.date;
    }
  }
  if (kind === "deposit" || kind === "expense" || kind === "transfer" || kind === "journal") {
    return data.journals.find((j) => j.id === sourceId)?.date ?? "";
  }
  return "";
}

function applyCashRecon(data: FinanceData, input: SetCashReconInput): FinanceData {
  const recon = input.recon === "cleared" || input.recon === "reconciled" ? input.recon : "pending";
  if (input.kind === "check") {
    const check = data.checks.find((c) => c.id === input.sourceId);
    if (!check) throw new Error("Check not found");
    if (check.status === "voided" || check.status === "bounced")
      throw new Error("Voided checks stay as they are.");
    const status = recon === "pending" ? "pending" : "cleared";
    return {
      ...data,
      checks: data.checks.map((c) => (c.id === input.sourceId ? { ...c, recon, status } : c)),
    };
  }
  if (input.kind === "receipt" || input.kind === "payment") {
    const receipt = data.receipts.find((r) => r.id === input.sourceId);
    if (!receipt) throw new Error("Receipt not found");
    if (receipt.status === "void") throw new Error("Voided receipts stay as they are.");
    return {
      ...data,
      receipts: data.receipts.map((r) => (r.id === input.sourceId ? { ...r, recon } : r)),
    };
  }
  if (input.kind === "bill-payment") {
    const bill = data.bills.find((b) => b.payments.some((p) => p.id === input.sourceId));
    if (!bill) throw new Error("Payment not found");
    return {
      ...data,
      bills: data.bills.map((b) =>
        b.id === bill.id
          ? {
              ...b,
              payments: b.payments.map((p) => (p.id === input.sourceId ? { ...p, recon } : p)),
            }
          : b,
      ),
    };
  }
  if (
    input.kind === "deposit" ||
    input.kind === "expense" ||
    input.kind === "transfer" ||
    input.kind === "journal"
  ) {
    const journal = data.journals.find((j) => j.id === input.sourceId);
    if (!journal) throw new Error("Entry not found");
    // Transfers and manual journals with per-bank legs: update only the selected bank leg so
    // reconciling Bank A never pollutes Bank B's reconciliation status.
    if (
      input.kind === "transfer" ||
      ((journal.sourceType === "manual" || journal.sourceType === "reversal") &&
        journal.reconByBank)
    ) {
      const targetBankId = input.bankId;
      if (!targetBankId) throw new Error("Pick which bank leg to reconcile.");
      return {
        ...data,
        journals: data.journals.map((j) => {
          if (j.id !== input.sourceId) return j;
          return {
            ...j,
            reconByBank: { ...(j.reconByBank ?? {}), [targetBankId]: recon },
          };
        }),
      };
    }
    return {
      ...data,
      journals: data.journals.map((j) => {
        if (j.id !== input.sourceId) return j;
        if (input.bankId && j.reconByBank && Object.hasOwn(j.reconByBank, input.bankId)) {
          return {
            ...j,
            recon,
            reconByBank: { ...j.reconByBank, [input.bankId]: recon },
          };
        }
        return { ...j, recon };
      }),
    };
  }
  throw new Error("This line cannot be reconciled.");
}

/** Pack closed documents and journals through a date. Balances stay on one condensed journal. */
export function purgeClosedThrough(data: FinanceData, throughDate: string) {
  const packed = archiveClosedYear(data, throughDate);
  return {
    data: packed.data,
    removed: packed.removed,
    archive: packed.archive,
    beforeBytes: packed.beforeBytes,
    afterBytes: packed.afterBytes,
  };
}

function auditWho() {
  return runtimeDevicePhrase();
}

function appendAudit(
  data: FinanceData,
  action: string,
  detail: string,
  extra?: { old?: string; new?: string },
): FinanceData {
  const event: AuditEvent = {
    id: newId(),
    at: Date.now(),
    who: auditWho(),
    action,
    detail,
    old: extra?.old ?? "",
    new: extra?.new ?? "",
  };
  const audit = capAuditEvents([...(data.audit ?? []), event]);
  return { ...data, audit };
}

export function closeBooks(
  data: FinanceData,
  throughDate: string,
  packetPrinted = false,
  opts?: { closeFiscalYear?: boolean },
): FinanceData {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(throughDate)) throw new Error("Pick a valid date.");
  const current = (data.settings.closedThrough ?? "").trim();
  if (current && throughDate <= current) {
    throw new Error(
      `Already closed through ${current}. Reopen first if you must move or re-close that date.`,
    );
  }
  const check = closeChecklist(data, throughDate);
  if (!check.ok) throw new Error(check.blockers[0] || "Close checklist is not clear.");
  if (!packetPrinted)
    throw new Error("Print the period pack first. That is the proof, not a checkbox.");
  const totals = closeTotals(data, throughDate);
  const equity =
    data.accounts.find((a) => a.code === "3000") ?? data.accounts.find((a) => a.type === "equity");
  if (!equity) throw new Error("Equity account missing.");

  let accounts = data.accounts;
  const closeLines: Array<{ accountId: string; debit: number; credit: number; memo?: string }> = [];
  let fiscalYearClosed = false;

  if (opts?.closeFiscalYear) {
    let retained = accounts.find((a) => a.code === "3100");
    if (!retained) {
      retained = {
        id: "acct-3100",
        code: "3100",
        name: "Retained Earnings",
        type: "equity",
        system: true,
      };
      accounts = [...accounts, retained];
    }
    const asOfTotals = computeAccountTotals(data, throughDate);
    let netEarnings = 0;
    for (const acct of accounts) {
      if (acct.type !== "income" && acct.type !== "expense") continue;
      const t = asOfTotals.get(acct.id);
      if (!t) continue;
      const creditMinusDebit = t.credit - t.debit;
      if (creditMinusDebit === 0) continue;
      netEarnings += creditMinusDebit;
      if (creditMinusDebit > 0) {
        closeLines.push({
          accountId: acct.id,
          debit: creditMinusDebit,
          credit: 0,
          memo: `Close ${acct.code} ${acct.name}`,
        });
      } else {
        closeLines.push({
          accountId: acct.id,
          debit: 0,
          credit: -creditMinusDebit,
          memo: `Close ${acct.code} ${acct.name}`,
        });
      }
    }
    if (netEarnings > 0) {
      closeLines.push({
        accountId: retained.id,
        debit: 0,
        credit: netEarnings,
        memo: `Net income through ${throughDate}`,
      });
      fiscalYearClosed = true;
    } else if (netEarnings < 0) {
      closeLines.push({
        accountId: retained.id,
        debit: -netEarnings,
        credit: 0,
        memo: `Net loss through ${throughDate}`,
      });
      fiscalYearClosed = true;
    } else if (closeLines.length > 0) {
      fiscalYearClosed = true;
    }
  }

  const placeholderLines =
    totals.banks.length === 0
      ? [{ accountId: equity.id, debit: 0, credit: 0, memo: "Period lock" }]
      : totals.banks.map((b) => ({
          accountId: equity.id,
          debit: 0,
          credit: 0,
          memo: `${b.nickname} ${(b.balance / 100).toFixed(2)}`,
        }));

  const journal = makeJournal({
    date: throughDate,
    description: fiscalYearClosed
      ? `Year-end close through ${throughDate}`
      : `Close through ${throughDate}`,
    sourceType: "close",
    lines: closeLines.length > 0 ? closeLines : placeholderLines,
  });
  const snap: CloseSnapshot = {
    through: throughDate,
    closedAt: Date.now(),
    journalId: journal.id,
    packetPrinted: true,
    ...(fiscalYearClosed ? { fiscalYearClosed: true } : {}),
    banks: totals.banks,
    ar: totals.ar,
    ap: totals.ap,
    tbDebit: totals.tbDebit,
    tbCredit: totals.tbCredit,
  };
  const next = applySettingsPatch(
    { ...data, accounts, journals: [...data.journals, journal] },
    { closedThrough: throughDate },
  );
  return appendAudit(
    {
      ...next,
      closeHistory: [...(next.closeHistory ?? []).filter((s) => s.through !== throughDate), snap],
    },
    "close",
    fiscalYearClosed
      ? `Closed fiscal year through ${throughDate} (Income & Expense closed to 3100 Retained Earnings).`
      : `Closed period through ${throughDate}.`,
    { old: current, new: throughDate },
  );
}

export function reopenBooks(data: FinanceData, reason = ""): FinanceData {
  const current = (data.settings.closedThrough ?? "").trim();
  if (!current) throw new Error("Books are already open.");
  const packed = packedThrough(data);
  if (packed && current <= packed) {
    throw new Error(`Year through ${packed} is already archived/packed and cannot be reopened.`);
  }
  const note = reason.trim() || "Reopened from this browser.";
  const closingSnap = (data.closeHistory ?? []).find((s) => s.through === current && !s.reopenedAt);
  const history = (data.closeHistory ?? []).map((s) =>
    s.through === current && !s.reopenedAt
      ? { ...s, reopenedAt: Date.now(), reopenReason: note }
      : s,
  );
  const prevClosed =
    history
      .filter((s) => !s.reopenedAt && s.through)
      .map((s) => s.through)
      .sort()
      .at(-1) ?? "";
  const closingJournal =
    closingSnap?.fiscalYearClosed && closingSnap.journalId
      ? data.journals.find((j) => j.id === closingSnap.journalId)
      : undefined;
  const journals = closingJournal
    ? [
        ...data.journals,
        reverseJournal(closingJournal, closingJournal.date, `Reopen ${current} — ${note}`),
      ]
    : data.journals;
  return appendAudit(
    applySettingsPatch({ ...data, journals, closeHistory: history }, { closedThrough: prevClosed }),
    "reopen",
    closingSnap?.fiscalYearClosed ? `${note} (reversed year-end closing entry)` : note,
    {
      old: current,
      new: prevClosed,
    },
  );
}

export function finishRecon(
  data: FinanceData,
  input: {
    bankId: string;
    statementDate: string;
    statementEnding: number;
    lines: Array<{ id?: string; kind: CashLineKind; sourceId: string }>;
  },
): FinanceData {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.statementDate)) throw new Error("Pick a statement date.");
  assertOpenPeriod(data, input.statementDate);
  const bank = data.banks.find((b) => b.id === input.bankId);
  if (!bank) throw new Error("Bank not found");
  const last = lastReconBefore(data, input.bankId, input.statementDate);
  const later = (data.reconHistory ?? []).find(
    (r) => r.bankId === input.bankId && r.statementDate >= input.statementDate,
  );
  if (later)
    throw new Error(
      `A statement is already finished on or after ${later.statementDate}. Undo it first.`,
    );
  const uncleared = unclearedLines(data, input.bankId, input.statementDate);
  const seenTicked = new Set<string>();
  const ticked: typeof uncleared = [];
  for (const sel of input.lines) {
    const line =
      (sel.id ? uncleared.find((l) => l.id === sel.id) : undefined) ??
      uncleared.find((l) => l.kind === sel.kind && l.sourceId === sel.sourceId);
    if (!line) throw new Error("A ticked line is not on this statement.");
    if (seenTicked.has(line.id)) continue;
    seenTicked.add(line.id);
    ticked.push(line);
  }
  const beginning = reconBeginning(data, input.bankId, input.statementDate);
  const diff = reconDifference(beginning, input.statementEnding, ticked);
  if (diff !== 0)
    throw new Error(
      "Cleared difference must be zero — post a fee or interest, or tick the missing lines.",
    );
  const tickedIds = new Set(ticked.map((l) => l.id));
  const explain = reconExplain(uncleared, tickedIds, (l) => l.id);
  const book = bookBalanceOn(data, input.bankId, input.statementDate);
  const explained = explainedDifference(
    input.statementEnding,
    explain.inTransitTotal,
    explain.outstandingTotal,
    book,
  );
  if (explained !== 0)
    throw new Error(
      "Explained difference must be zero — outstanding and in-transit must prove the book.",
    );
  let next = data;
  for (const line of ticked) {
    next = applyCashRecon(next, {
      kind: line.kind,
      sourceId: line.sourceId,
      recon: "reconciled",
      bankId: input.bankId,
    });
  }
  const leftover = [...explain.outstanding, ...explain.inTransit];
  const report: ReconStatement = {
    id: newId(),
    bankId: input.bankId,
    statementDate: input.statementDate,
    statementEnding: input.statementEnding,
    beginning,
    bookBalance: book,
    clearedIn: ticked.reduce((s, l) => s + l.deposit, 0),
    clearedOut: ticked.reduce((s, l) => s + l.payment, 0),
    outstanding: explain.outstandingTotal,
    depositsInTransit: explain.inTransitTotal,
    explained,
    finishedAt: Date.now(),
    lines: ticked.map((l) => ({ kind: l.kind, sourceId: l.sourceId })),
    outstandingLines: namedReconLines(explain.outstanding, input.statementDate, "payment"),
    ditLines: namedReconLines(explain.inTransit, input.statementDate, "deposit"),
    adjustmentLines: namedFromCash(ticked.filter(isReconAdj), input.statementDate),
    unclearedAging: unclearedAge(leftover, input.statementDate),
  };
  next = {
    ...next,
    banks: next.banks.map((b) =>
      b.id === input.bankId
        ? {
            ...b,
            lastStatementDate: input.statementDate,
            lastStatementEnding: input.statementEnding,
          }
        : b,
    ),
    reconHistory: [...(next.reconHistory ?? []), report],
  };
  return finalizePeriodMutation(
    appendAudit(next, "recon", `Finished ${bank.nickname} statement ${input.statementDate}.`, {
      old: formatMoney(last ? last.statementEnding : beginning, data.settings.currency),
      new: formatMoney(input.statementEnding, data.settings.currency),
    }),
    data,
    [input.statementDate],
    "recon",
    `${bank.nickname} ${input.statementDate}`,
  );
}

export function undoLastRecon(data: FinanceData, bankId: string): FinanceData {
  const history = recsForBank(data, bankId);
  const last = history.at(-1);
  if (!last) throw new Error("No finished statement on this bank.");
  assertOpenPeriod(data, last.statementDate);
  let next = data;
  for (const line of last.lines) {
    next = applyCashRecon(next, {
      kind: line.kind,
      sourceId: line.sourceId,
      recon: "pending",
      bankId,
    });
  }
  const autoIds = new Set(last.autoJournalIds ?? []);
  const rest = (next.reconHistory ?? []).filter((r) => r.id !== last.id);
  const nextJournals =
    autoIds.size > 0 ? next.journals.filter((j) => !autoIds.has(j.id)) : next.journals;
  let nextRegisterOrder = next.registerOrder;
  if (autoIds.size > 0 && nextRegisterOrder) {
    const cleaned = { ...nextRegisterOrder };
    for (const jId of autoIds) {
      delete cleaned[`journal:${jId}:${bankId}`];
    }
    nextRegisterOrder = cleaned;
  }
  const prev = recsForBank({ ...next, reconHistory: rest }, bankId).at(-1);
  const bank = next.banks.find((b) => b.id === bankId);
  let fallbackAnchorDate: string | undefined;
  let fallbackAnchorEnding: number | undefined;
  if (!prev) {
    const packedDate = packedThrough(next);
    if (packedDate && packedDate < last.statementDate) {
      const snap = (next.closeHistory ?? [])
        .filter((s) => !s.reopenedAt && s.through <= packedDate)
        .sort((a, b) => a.through.localeCompare(b.through))
        .at(-1);
      const bankRow = snap?.banks.find((b) => b.bankId === bankId);
      if (snap && bankRow) {
        fallbackAnchorDate = snap.through;
        fallbackAnchorEnding = bankRow.balance;
      }
    }
  }
  const nextAnchorDate = prev?.statementDate ?? fallbackAnchorDate;
  const nextAnchorEnding = prev?.statementEnding ?? fallbackAnchorEnding;
  next = {
    ...next,
    journals: nextJournals,
    registerOrder: nextRegisterOrder,
    reconHistory: rest,
    banks: next.banks.map((b) =>
      b.id === bankId
        ? {
            ...b,
            lastStatementDate: nextAnchorDate,
            lastStatementEnding: nextAnchorEnding,
          }
        : b,
    ),
  };
  return finalizePeriodMutation(
    appendAudit(
      next,
      "recon-undo",
      `Undid ${bank?.nickname ?? "bank"} statement ${last.statementDate}.`,
      {
        old: formatMoney(last.statementEnding, data.settings.currency),
        new:
          nextAnchorEnding !== undefined
            ? formatMoney(nextAnchorEnding, data.settings.currency)
            : "",
      },
    ),
    data,
    [last.statementDate],
    "recon-undo",
    `${bank?.nickname ?? "bank"} ${last.statementDate}`,
  );
}

function ensureDiscrepancyAccount(allAccounts: FinanceData["accounts"]) {
  const existing = allAccounts.find((a) => a.code === "5999");
  if (existing) return { accounts: allAccounts, account: existing };
  const created = {
    id: newId(),
    code: "5999",
    name: "Reconciliation Discrepancies",
    type: "expense" as const,
    system: false,
  };
  return { accounts: [...allAccounts, created], account: created };
}

export function postReconAdjustment(
  data: FinanceData,
  input: {
    bankId: string;
    date: string;
    amount: number;
    kind: "fee" | "interest" | "discrepancy";
    memo?: string;
  },
): { data: FinanceData; journalId: string } {
  const amount = Math.round(input.amount);
  if (input.kind === "discrepancy") {
    if (amount === 0) throw new Error("Adjustment amount must be non-zero.");
    const { accounts, account: discrepancyAcct } = ensureDiscrepancyAccount(data.accounts);
    const bank = assertActiveBank(data, input.bankId);
    const absAmt = Math.abs(amount);
    const memoText = (input.memo ?? "").trim() || `Reconciliation adjustment — ${bank.nickname}`;
    const baseData = accounts === data.accounts ? data : { ...data, accounts };
    const next =
      amount > 0
        ? addDeposit(baseData, {
            bankId: input.bankId,
            date: input.date,
            amount: absAmt,
            accountId: discrepancyAcct.id,
            description: `Reconciliation adjustment — ${bank.nickname}`,
            memo: memoText,
          })
        : addExpense(baseData, {
            bankId: input.bankId,
            date: input.date,
            amount: absAmt,
            accountId: discrepancyAcct.id,
            description: `Reconciliation adjustment — ${bank.nickname}`,
            memo: memoText,
          });
    const journal = next.journals.at(-1);
    const money = formatMoney(amount, data.settings.currency);
    return {
      data: appendAudit(next, "recon-adj", `Reconciliation adjustment ${money}`, { new: money }),
      journalId: journal?.id ?? "",
    };
  }
  if (amount <= 0) throw new Error("Amount must be greater than zero.");
  const fees =
    data.accounts.find((a) => a.code === "5500") ?? data.accounts.find((a) => a.type === "expense");
  const income =
    data.accounts.find((a) => a.code === "4000") ?? data.accounts.find((a) => a.type === "income");
  if (!fees || !income) throw new Error("Accounts missing.");
  const next =
    input.kind === "fee"
      ? addExpense(data, {
          bankId: input.bankId,
          date: input.date,
          amount,
          accountId: fees.id,
          memo: input.memo || "Bank service charge",
        })
      : addDeposit(data, {
          bankId: input.bankId,
          date: input.date,
          amount,
          accountId: income.id,
          memo: input.memo || "Interest earned",
        });
  const journal = next.journals.at(-1);
  const money = formatMoney(amount, data.settings.currency);
  return {
    data: appendAudit(
      next,
      "recon-adj",
      `${input.kind === "fee" ? "Service charge" : "Interest"} ${money}`,
      { new: money },
    ),
    journalId: journal?.id ?? "",
  };
}

/**
 * Resolve historical beginning-balance drift (`beginning - reconBeg`) with a reconciled adjustment
 * journal so `explained - difference === 0` while keeping the Trial Balance balanced.
 */
export function postReconDiscrepancy(
  data: FinanceData,
  input: { bankId: string; date: string; memo?: string },
): { data: FinanceData; amount: number; journalId: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("Pick a statement date.");
  assertOpenPeriod(data, input.date);
  const bank = assertActiveBank(data, input.bankId);
  const snap = reconcileSnapshot(data, bank.id, input.date);
  const drift = snap.drift;
  if (drift === 0) throw new Error("No beginning-balance drift detected on this date.");

  const { accounts, account: discrepancyAcct } = ensureDiscrepancyAccount(data.accounts);

  const absAmt = Math.abs(drift);
  const isGain = drift > 0;
  const memoText =
    (input.memo ?? "").trim() ||
    `Beginning balance discrepancy (${formatMoney(absAmt, data.settings.currency)})`;
  const journal = {
    ...makeJournal({
      date: input.date,
      description: `Reconciliation Discrepancy — ${bank.nickname}`,
      sourceType: isGain ? "deposit" : "expense",
      sourceId: newId(),
      lines: isGain
        ? [
            { accountId: bank.accountId, debit: absAmt, credit: 0, memo: memoText },
            { accountId: discrepancyAcct.id, debit: 0, credit: absAmt, memo: memoText },
          ]
        : [
            { accountId: discrepancyAcct.id, debit: absAmt, credit: 0, memo: memoText },
            { accountId: bank.accountId, debit: 0, credit: absAmt, memo: memoText },
          ],
    }),
    recon: "reconciled" as const,
    reconByBank: { [bank.id]: "reconciled" as const },
  };

  const money = formatMoney(drift, data.settings.currency);
  const next = finalizePeriodMutation(
    appendAudit(
      {
        ...data,
        accounts,
        journals: [...data.journals, journal],
      },
      "recon-discrepancy",
      `Posted ${bank.nickname} reconciliation discrepancy ${money} on ${input.date}.`,
      {
        old: formatMoney(snap.reconBeg, data.settings.currency),
        new: formatMoney(snap.beginning, data.settings.currency),
      },
    ),
    data,
    [input.date],
    "recon-discrepancy",
    `${bank.nickname} ${money}`,
  );
  return { data: next, amount: drift, journalId: journal.id };
}

export function finishReconWithAdjustments(
  data: FinanceData,
  input: {
    bankId: string;
    statementDate: string;
    statementEnding: number;
    lines: Array<{ id?: string; kind: CashLineKind; sourceId: string }>;
    memo?: string;
  },
): FinanceData {
  let next = data;
  const lines = [...input.lines];
  const autoJournalIds: string[] = [];
  const snap = reconcileSnapshot(next, input.bankId, input.statementDate);
  let discLine: { kind: CashLineKind; sourceId: string } | null = null;
  if (snap.drift !== 0) {
    const discRes = postReconDiscrepancy(next, {
      bankId: input.bankId,
      date: input.statementDate,
      memo: input.memo,
    });
    next = discRes.data;
    autoJournalIds.push(discRes.journalId);
    discLine = {
      kind: snap.drift > 0 ? "deposit" : "expense",
      sourceId: discRes.journalId,
    };
  }
  const ticked = input.lines
    .map(
      (sel) =>
        (sel.id ? snap.uncleared.find((l) => l.id === sel.id) : undefined) ??
        snap.uncleared.find((l) => l.kind === sel.kind && l.sourceId === sel.sourceId),
    )
    .filter((l): l is NonNullable<typeof l> => Boolean(l));
  const diff = reconDifference(snap.beginning, input.statementEnding, ticked);
  if (diff !== 0) {
    const res = postReconAdjustment(next, {
      bankId: input.bankId,
      date: input.statementDate,
      amount: diff,
      kind: "discrepancy",
      memo: input.memo,
    });
    next = res.data;
    autoJournalIds.push(res.journalId);
    lines.push({
      id: `journal:${res.journalId}:${input.bankId}`,
      kind: diff > 0 ? "deposit" : "expense",
      sourceId: res.journalId,
    });
  }
  const finished = finishRecon(next, {
    bankId: input.bankId,
    statementDate: input.statementDate,
    statementEnding: input.statementEnding,
    lines,
  });
  if (!discLine && autoJournalIds.length === 0) return finished;
  return {
    ...finished,
    reconHistory: (finished.reconHistory ?? []).map((rec, idx, arr) =>
      idx === arr.length - 1
        ? {
            ...rec,
            ...(discLine ? { lines: [...rec.lines, discLine] } : {}),
            ...(autoJournalIds.length > 0 ? { autoJournalIds } : {}),
          }
        : rec,
    ),
  };
}

export function mergeCustomers(data: FinanceData, keepId: string, dropId: string): FinanceData {
  if (keepId === dropId) throw new Error("Pick two different customers.");
  const keep = data.customers.find((c) => c.id === keepId);
  const drop = data.customers.find((c) => c.id === dropId);
  if (!keep || !drop) throw new Error("Customer not found.");
  const closedThrough = (data.settings.closedThrough ?? "").trim();
  const invoicesMoved = data.invoices.filter((i) => i.customerId === dropId).map((i) => i.number);
  const receiptsMoved = data.receipts.filter((r) => r.customerId === dropId).map((r) => r.number);
  return appendAudit(
    {
      ...data,
      invoices: data.invoices.map((i) =>
        i.customerId === dropId ? { ...i, customerId: keepId } : i,
      ),
      receipts: data.receipts.map((r) => {
        if (r.customerId !== dropId) return r;
        const canRename =
          r.recon !== "reconciled" &&
          r.status !== "void" &&
          (!closedThrough || r.date > closedThrough);
        return { ...r, customerId: keepId, ...(canRename ? { receivedFrom: keep.name } : {}) };
      }),
      customers: data.customers.filter((c) => c.id !== dropId),
    },
    "merge",
    `Merged customer ${drop.name} into ${keep.name}.`,
    {
      old: `${drop.name} (${drop.id}) invoices ${invoicesMoved.join(", ") || "none"} receipts ${receiptsMoved.join(", ") || "none"}`,
      new: `${keep.name} (${keep.id})`,
    },
  );
}

export function mergeVendors(data: FinanceData, keepId: string, dropId: string): FinanceData {
  if (keepId === dropId) throw new Error("Pick two different vendors.");
  const keep = data.vendors.find((v) => v.id === keepId);
  const drop = data.vendors.find((v) => v.id === dropId);
  if (!keep || !drop) throw new Error("Vendor not found.");
  const closedThrough = (data.settings.closedThrough ?? "").trim();
  const billsMoved = data.bills.filter((b) => b.vendorId === dropId).map((b) => b.number);
  const checksMoved = data.checks.filter((c) => c.vendorId === dropId).map((c) => c.checkNumber);
  const dropShadowLine = (drop.notes ?? "")
    .split(/\r?\n/)
    .find((line) => line.includes("Employee payee ("));
  const mergedNotes =
    dropShadowLine && !(keep.notes ?? "").includes("Employee payee (")
      ? [keep.notes?.trim(), dropShadowLine.trim()].filter(Boolean).join("\n")
      : keep.notes;
  const updatedKeep =
    isEmployeeShadowVendor(drop) && mergedNotes !== keep.notes
      ? { ...keep, notes: mergedNotes }
      : keep;
  return appendAudit(
    {
      ...data,
      bills: data.bills.map((b) => (b.vendorId === dropId ? { ...b, vendorId: keepId } : b)),
      checks: data.checks.map((c) => {
        if (c.vendorId !== dropId) return c;
        const canRename =
          c.recon !== "reconciled" &&
          c.status !== "voided" &&
          c.status !== "bounced" &&
          (!closedThrough || c.issueDate > closedThrough);
        return { ...c, vendorId: keepId, ...(canRename ? { payee: keep.name } : {}) };
      }),
      journals: data.journals.map((j) => (j.vendorId === dropId ? { ...j, vendorId: keepId } : j)),
      recurrences: (data.recurrences ?? []).map((r) =>
        r.vendorId === dropId ? { ...r, vendorId: keepId } : r,
      ),
      vendors: data.vendors
        .filter((v) => v.id !== dropId)
        .map((v) => (v.id === keepId ? updatedKeep : v)),
    },
    "merge",
    `Merged vendor ${drop.name} into ${keep.name}.`,
    {
      old: `${drop.name} (${drop.id}) bills ${billsMoved.join(", ") || "none"} checks ${checksMoved.join(", ") || "none"}`,
      new: `${keep.name} (${keep.id})`,
    },
  );
}

export function upsertRecurring(
  data: FinanceData,
  item: Omit<RecurringItem, "id"> & { id?: string },
): FinanceData {
  const id = item.id ?? newId();
  const taxRate = item.taxRate !== undefined ? Math.max(0, Number(item.taxRate) || 0) : 0;
  const next: RecurringItem = {
    id,
    kind: item.kind === "bill" ? "bill" : "check",
    name: item.name.trim() || "Recurring",
    vendorId: item.vendorId,
    amount: Math.round(item.amount),
    bankId: item.bankId,
    accountId: item.accountId,
    memo: item.memo ?? "",
    dayOfMonth: Math.min(31, Math.max(1, Math.round(item.dayOfMonth) || 1)),
    nextDate: item.nextDate,
    active: item.active !== false,
    ...(taxRate > 0 ? { taxRate } : {}),
  };
  const exists = (data.recurrences ?? []).some((r) => r.id === id);
  return {
    ...data,
    recurrences: exists
      ? (data.recurrences ?? []).map((r) => (r.id === id ? next : r))
      : [...(data.recurrences ?? []), next],
  };
}

export function removeRecurring(data: FinanceData, id: string): FinanceData {
  return { ...data, recurrences: (data.recurrences ?? []).filter((r) => r.id !== id) };
}

function bumpMonthly(iso: string, dayOfMonth: number): string {
  return stepMonthAnchored(iso, dayOfMonth);
}

export function postRecurring(data: FinanceData, id: string): FinanceData {
  const item = (data.recurrences ?? []).find((r) => r.id === id);
  if (!item || !item.active) throw new Error("Recurring item not found.");
  const vendor = item.vendorId ? data.vendors.find((v) => v.id === item.vendorId) : undefined;
  if (item.kind === "bill") {
    if (!vendor) throw new Error("Vendor is no longer on file.");
  } else if (item.vendorId && !vendor) {
    throw new Error("Vendor is no longer on file.");
  }
  const effectiveTaxRate = data.settings.taxEnabled ? Math.max(0, Number(item.taxRate) || 0) : 0;
  let next = data;
  if (item.kind === "check") {
    next = issueCheck(next, {
      bankId: item.bankId,
      payee: vendor?.name ?? item.name,
      vendorId: vendor?.id,
      issueDate: item.nextDate,
      postDate: item.nextDate,
      amount: item.amount,
      memo: item.memo || item.name,
      accountId: item.accountId,
      ...(effectiveTaxRate > 0 ? { taxRate: effectiveTaxRate } : {}),
    });
  } else {
    if (!vendor) throw new Error("Vendor is no longer on file.");
    next = createBill(next, {
      vendorId: vendor.id,
      date: item.nextDate,
      dueDate: dueDateFromTerms(item.nextDate, vendor.terms),
      amount: item.amount,
      accountId: item.accountId,
      memo: item.memo || item.name,
      reference: item.name,
      taxRate: effectiveTaxRate,
    });
  }
  return appendAudit(
    {
      ...next,
      recurrences: (next.recurrences ?? []).map((r) =>
        r.id === id ? { ...r, nextDate: bumpMonthly(r.nextDate, r.dayOfMonth) } : r,
      ),
    },
    "recurring",
    `Posted ${item.name} for ${item.nextDate}.`,
    { new: item.nextDate },
  );
}

/** Catch up every active recurrence through `through` (rent for Aug and Sep if both are due). */
export function postDueRecurring(
  data: FinanceData,
  through: string,
): { data: FinanceData; posted: Array<{ name: string; date: string }> } {
  let next = data;
  const posted: Array<{ name: string; date: string }> = [];
  for (let i = 0; i < 48; i += 1) {
    const due = (next.recurrences ?? [])
      .filter((r) => r.active && r.nextDate <= through)
      .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
    const item = due[0];
    if (!item) break;
    posted.push({ name: item.name, date: item.nextDate });
    next = postRecurring(next, item.id);
  }
  return { data: next, posted };
}

export function addEmployee(data: FinanceData, input: AddEmployeeInput): FinanceData {
  const name = String(input.name ?? "").trim();
  if (!name) throw new Error("Enter an employee name.");
  const statutoryFlag = input.statutory !== false;
  const statutoryItems: StatutoryToggles = input.statutoryItems
    ? { ...(statutoryFlag ? ALL_STATUTORY_ON : ALL_STATUTORY_OFF), ...input.statutoryItems }
    : statutoryFlag
      ? { ...ALL_STATUTORY_ON }
      : { ...ALL_STATUTORY_OFF };
  const employee = {
    id: newId(),
    name,
    title: String(input.title ?? "").trim(),
    email: String(input.email ?? "").trim(),
    phone: String(input.phone ?? "").trim(),
    payType: (input.payType === "hourly" ? "hourly" : "salary") as Employee["payType"],
    rate: Math.round(Number(input.rate) || 0),
    bankId: String(input.bankId ?? ""),
    hireDate: String(input.hireDate ?? ""),
    payPeriod:
      input.payPeriod === "weekly" ||
      input.payPeriod === "biweekly" ||
      input.payPeriod === "semimonthly"
        ? input.payPeriod
        : "monthly",
    statutory: Object.values(statutoryItems).some(Boolean),
    statutoryItems,
    active: input.active !== false,
    notes: String(input.notes ?? ""),
    sortOrder: (data.employees ?? []).length,
  };
  return { ...data, employees: [...(data.employees ?? []), employee as Employee] };
}

export function updateEmployee(
  data: FinanceData,
  id: string,
  patch: Partial<Employee>,
): FinanceData {
  if (!(data.employees ?? []).some((e) => e.id === id)) throw new Error("Employee not found");
  if (patch.name !== undefined && !String(patch.name).trim()) throw new Error("Enter a name.");
  const next = {
    ...data,
    employees: data.employees.map((e) => {
      if (e.id !== id) return e;
      const curToggles = resolveStatutoryToggles(e);
      let nextToggles = curToggles;
      if (patch.statutoryItems !== undefined) {
        nextToggles = { ...curToggles, ...patch.statutoryItems };
      } else if (patch.statutory !== undefined) {
        nextToggles = patch.statutory ? { ...ALL_STATUTORY_ON } : { ...ALL_STATUTORY_OFF };
      }
      const nextStatutory =
        patch.statutoryItems !== undefined
          ? Object.values(nextToggles).some(Boolean)
          : patch.statutory !== undefined
            ? Boolean(patch.statutory)
            : e.statutory !== false;
      return {
        ...e,
        ...patch,
        name: patch.name !== undefined ? String(patch.name).trim() : e.name,
        title: patch.title !== undefined ? String(patch.title).trim() : e.title,
        email: patch.email !== undefined ? String(patch.email).trim() : e.email,
        phone: patch.phone !== undefined ? String(patch.phone).trim() : e.phone,
        payType:
          patch.payType === "hourly" || patch.payType === "salary" ? patch.payType : e.payType,
        rate: patch.rate !== undefined ? Math.round(Number(patch.rate) || 0) : e.rate,
        bankId: patch.bankId !== undefined ? String(patch.bankId) : e.bankId,
        hireDate: patch.hireDate !== undefined ? String(patch.hireDate) : e.hireDate,
        payPeriod:
          patch.payPeriod === "weekly" ||
          patch.payPeriod === "biweekly" ||
          patch.payPeriod === "semimonthly" ||
          patch.payPeriod === "monthly"
            ? patch.payPeriod
            : (e.payPeriod ?? "monthly"),
        statutory: nextStatutory,
        statutoryItems: nextToggles,
        active: patch.active !== undefined ? Boolean(patch.active) : e.active,
        notes: patch.notes !== undefined ? String(patch.notes) : e.notes,
      };
    }),
  };
  const nextEmp = next.employees.find((e) => e.id === id)!;
  const marker = `Employee payee (${id})`;
  const linked = next.vendors.find((v) => (v.notes || "").includes(marker));
  if (
    linked &&
    (linked.name !== nextEmp.name ||
      linked.email !== nextEmp.email ||
      linked.phone !== nextEmp.phone)
  ) {
    return updateVendor(next, linked.id, {
      name: nextEmp.name,
      contact: nextEmp.name,
      email: nextEmp.email || linked.email,
      phone: nextEmp.phone || linked.phone,
    });
  }
  return next;
}

export function removeEmployee(data: FinanceData, id: string): FinanceData {
  if (!(data.employees ?? []).some((e) => e.id === id)) throw new Error("Employee not found");
  const marker = `Employee payee (${id})`;
  const linked = data.vendors.find((v) => (v.notes || "").includes(marker));
  const hasPaychecks = data.checks.some(
    (c) =>
      c.status !== "voided" &&
      c.status !== "bounced" &&
      (c.employeeId === id || (linked ? c.vendorId === linked.id : false)),
  );
  if (hasPaychecks) {
    throw new Error("This employee has paychecks. Keep the record for the books.");
  }
  const vendorReferenced =
    linked &&
    (data.bills.some((b) => b.vendorId === linked.id && b.status !== "void") ||
      (data.recurrences ?? []).some((r) => r.vendorId === linked.id) ||
      (data.journals ?? []).some((j) => j.sourceType === "expense" && j.vendorId === linked.id));
  if (linked && !vendorReferenced) {
    return {
      ...data,
      employees: data.employees.filter((e) => e.id !== id),
      vendors: data.vendors.filter((v) => v.id !== linked.id),
    };
  }
  return { ...data, employees: data.employees.filter((e) => e.id !== id) };
}

export function payEmployee(
  data: FinanceData,
  input: {
    employeeId: string;
    amount?: number;
    hours?: number;
    withholding?: number;
    date?: string;
    bankId?: string;
    memo?: string;
    statutory?: boolean;
    statutoryItems?: Partial<StatutoryToggles>;
  },
): FinanceData {
  const employee = (data.employees ?? []).find((e) => e.id === input.employeeId);
  if (!employee) throw new Error("Employee not found");
  if (!employee.active) throw new Error("Employee is inactive.");
  const bankId = input.bankId || employee.bankId;
  if (!bankId) throw new Error("Pick a bank to pay from.");
  const bank = assertActiveBank(data, bankId, "Paycheck bank");
  const hours = Number(input.hours);
  const explicitAmount = Math.round(Number(input.amount) || 0);
  const amount =
    explicitAmount > 0
      ? explicitAmount
      : employee.payType === "hourly" && Number.isFinite(hours) && hours > 0
        ? Math.round(hours * employee.rate)
        : 0;
  if (amount <= 0) throw new Error("Enter a paycheck amount.");
  const extra = Math.max(0, Math.round(Number(input.withholding) || 0));
  const regime = activePayrollRegime(data.settings);
  const baseToggles =
    input.statutory === false && !input.statutoryItems
      ? { ...ALL_STATUTORY_OFF }
      : resolveStatutoryToggles(employee);
  const toggles: StatutoryToggles = input.statutoryItems
    ? { ...baseToggles, ...input.statutoryItems }
    : baseToggles;
  const anyStatutory = regime !== "none" && hasAnyStatutoryForRegime(regime, toggles);
  const period = employee.payPeriod ?? "monthly";
  const parts = computeCompanyPayroll({ regime, gross: amount, period, toggles, extra });
  if (parts.net <= 0) throw new Error("Deductions must be less than gross pay.");
  const date = input.date || todayIso();
  const payroll =
    data.accounts.find((a) => a.code === "5300") ?? data.accounts.find((a) => a.type === "expense");
  if (!payroll) throw new Error("Payroll expense account missing.");
  const marker = `Employee payee (${employee.id})`;
  let working = data;
  let vendor = working.vendors.find((v) => (v.notes || "").includes(marker));
  if (!vendor) {
    const vendorId = newId();
    working = addVendor(working, {
      id: vendorId,
      name: employee.name.trim(),
      contact: employee.name.trim(),
      email: employee.email || "",
      phone: employee.phone || "",
      address: "",
      terms: "Due on receipt",
      notes: marker,
      accountNumber: "",
    });
    vendor = working.vendors.find((v) => v.id === vendorId)!;
  } else if (vendor.name !== employee.name.trim()) {
    working = updateVendor(working, vendor.id, {
      name: employee.name.trim(),
      contact: employee.name.trim(),
      email: employee.email || vendor.email,
      phone: employee.phone || vendor.phone,
    });
    const keepId = vendor.id;
    vendor = working.vendors.find((v) => v.id === keepId)!;
  }
  const hoursBit =
    employee.payType === "hourly" && Number.isFinite(hours) && hours > 0 ? ` · ${hours}h` : "";
  const memo = input.memo?.trim() || `Payroll — ${employee.title || "employee"}${hoursBit}`;
  if (!anyStatutory && extra <= 0) {
    const posted = issueCheck(working, {
      bankId: bank.id,
      vendorId: vendor.id,
      payee: employee.name,
      issueDate: date,
      postDate: date,
      amount,
      memo,
      accountId: payroll.id,
    });
    const last = posted.checks.at(-1);
    if (!last) return posted;
    return {
      ...posted,
      checks: posted.checks.map((c) => (c.id === last.id ? { ...c, employeeId: employee.id } : c)),
    };
  }
  working = {
    ...working,
    accounts: ensureSystemAccounts(working.accounts, {
      phPayroll: regime === "ph",
      anyPayroll: regime !== "none",
    }),
  };
  function acct(code: string, label: string) {
    const found = working.accounts.find((a) => a.code === code);
    if (!found) throw new Error(`${label} account missing.`);
    return found;
  }
  assertOpenPeriod(working, date);
  const nextNum = working.nextNumbers.check[bank.id] ?? 1;
  const checkNumber = nextUnusedCheckNumber(working, bank.id);
  const id = newId();
  const lines: Array<{ accountId: string; debit: number; credit: number; memo?: string }> = [
    { accountId: payroll.id, debit: amount, credit: 0, memo },
  ];
  if (parts.employerCost > 0) {
    const er = acct(PH_PAYROLL_CODES.employer, "Employer contributions");
    lines.push({
      accountId: er.id,
      debit: parts.employerCost,
      credit: 0,
      memo: "Employer statutory contributions",
    });
  }
  lines.push({ accountId: bank.accountId, debit: 0, credit: parts.net });
  for (const liab of parts.liabilityCredits) {
    if (liab.amount <= 0) continue;
    const a = acct(liab.code, liab.label);
    lines.push({ accountId: a.id, debit: 0, credit: liab.amount, memo: liab.label });
  }
  const journal = makeJournal({
    date,
    description: `Check ${checkNumber} — ${employee.name}`,
    sourceType: "check",
    sourceId: id,
    lines,
  });
  const deb = journal.lines.reduce((s, l) => s + l.debit, 0);
  const cred = journal.lines.reduce((s, l) => s + l.credit, 0);
  if (deb !== cred) throw new Error(`Unbalanced paycheck journal: debit ${deb} credit ${cred}`);
  return finalizePeriodMutation(
    {
      ...working,
      checks: [
        ...working.checks,
        {
          id,
          bankId: bank.id,
          checkNumber,
          payee: employee.name,
          issueDate: date,
          postDate: date,
          amount: parts.net,
          status: "pending",
          recon: "pending",
          memo,
          accountId: payroll.id,
          journalId: journal.id,
          vendorId: vendor.id,
          employeeId: employee.id,
          createdAt: journal.createdAt,
        },
      ],
      journals: [...working.journals, journal],
      nextNumbers: {
        ...working.nextNumbers,
        check: {
          ...working.nextNumbers.check,
          [bank.id]: bumpCheckCounter(nextNum, checkNumber),
        },
      },
    },
    data,
    [date],
    "pay-employee",
    `Check ${checkNumber} — ${employee.name}`,
  );
}

const PERIOD_LABEL = {
  weekly: "weekly",
  biweekly: "biweekly",
  semimonthly: "semi-monthly",
  monthly: "monthly",
} as const;

/** Post paychecks for every active salary employee due in this pay period. Hourly staff need hours — skip those. */
export function payEmployees(
  data: FinanceData,
  input: { date?: string; bankId?: string; withholding?: number; statutory?: boolean },
): { data: FinanceData; posted: number; skippedHourly: number; skippedAlreadyPaid: number } {
  const date = input.date || todayIso();
  if (staffPayrollLumpCovers(data, date)) {
    throw new Error(
      "This month already has a Staff payroll vendor lump. Do not post a second cash run. Use Reports → Payroll for the statutory worksheet.",
    );
  }
  if (salariedPayAlreadyPosted(data, date)) {
    throw new Error(
      "This pay period already has paychecks for all active salaried staff. Use a single slip only for an extra payment.",
    );
  }
  const active = (data.employees ?? []).filter((e) => e.active);
  let working = data;
  let posted = 0;
  let skippedHourly = 0;
  let skippedAlreadyPaid = 0;
  for (const emp of active) {
    if (emp.payType === "hourly") {
      skippedHourly += 1;
      continue;
    }
    if (emp.rate <= 0) continue;
    if (employeePayAlreadyPosted(working, emp.id, date)) {
      skippedAlreadyPaid += 1;
      continue;
    }
    const period = emp.payPeriod ?? "monthly";
    const amount = periodPayAmount(emp.rate, period, emp.payType);
    if (amount <= 0) continue;
    working = payEmployee(working, {
      employeeId: emp.id,
      amount,
      date,
      bankId: input.bankId || emp.bankId,
      withholding: input.withholding,
      statutory: input.statutory ?? emp.statutory !== false,
      statutoryItems: input.statutory === false ? ALL_STATUTORY_OFF : emp.statutoryItems,
      memo: `Payroll — ${PERIOD_LABEL[period] ?? "monthly"} — ${emp.title || "employee"}`,
    });
    posted += 1;
  }
  if (posted === 0 && skippedAlreadyPaid > 0) {
    throw new Error(
      "This pay period already has paychecks for all active salaried staff. Use a single slip only for an extra payment.",
    );
  }
  if (posted === 0 && skippedHourly === 0) throw new Error("No active salaried employees to pay.");
  return { data: working, posted, skippedHourly, skippedAlreadyPaid };
}

export interface ManualJournalLineInput {
  accountId: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface AddManualJournalInput {
  date: string;
  description: string;
  lines: ManualJournalLineInput[];
}

/**
 * Post a balanced multi-line manual journal entry (depreciation, accruals,
 * owner equity, loan splits, BIR VAT/tax remittances, CPA adjusting entries).
 * Blocks direct posting to AR (1200) and AP (2000) so subledgers never drift from GL.
 */
export function addManualJournal(data: FinanceData, input: AddManualJournalInput): FinanceData {
  const date = (input.date || "").trim() || todayIso();
  assertOpenPeriod(data, date);
  const description = (input.description || "").trim();
  if (!description) throw new Error("Enter a description for the journal entry.");

  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (rawLines.length < 2) {
    throw new Error("A manual journal entry needs at least two balanced lines.");
  }

  const acctById = new Map(data.accounts.map((a) => [a.id, a]));
  const bankByAccountId = new Map(data.banks.map((b) => [b.accountId, b]));
  const reconByBank: Record<string, "pending"> = {};
  const normalizedLines: Array<{
    accountId: string;
    debit: number;
    credit: number;
    memo?: string;
  }> = [];
  let totalDebit = 0;
  let totalCredit = 0;

  for (const row of rawLines) {
    const acct = acctById.get(row.accountId);
    if (!acct) throw new Error("Choose a valid account on every journal line.");
    if (acct.code === "1200" || acct.code === "2000") {
      throw new Error(
        `Direct manual posting to ${acct.code} ${acct.name} is blocked — use Invoices or Bills so AR/AP subledgers stay in sync with the GL.`,
      );
    }
    const bank = bankByAccountId.get(acct.id);
    if (bank) {
      if (bank.archived) {
        throw new Error(`${bank.nickname || bank.name} is archived. Restore it before posting.`);
      }
      if (Object.hasOwn(reconByBank, bank.id)) {
        throw new Error(
          `Combine multiple lines for ${bank.nickname || bank.name} into a single net bank line so bank reconciliation stays exact.`,
        );
      }
      reconByBank[bank.id] = "pending";
    }
    const debit = Math.round(Number(row.debit) || 0);
    const credit = Math.round(Number(row.credit) || 0);
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) || debit < 0 || credit < 0) {
      throw new Error("Journal line amounts must be non-negative.");
    }
    if (debit > 0 && credit > 0) {
      throw new Error("Each journal line can have either a debit or a credit, not both.");
    }
    if (debit === 0 && credit === 0) {
      throw new Error("Every journal line must have a non-zero debit or credit.");
    }
    totalDebit += debit;
    totalCredit += credit;
    normalizedLines.push({
      accountId: acct.id,
      debit,
      credit,
      ...(row.memo?.trim() ? { memo: row.memo.trim() } : {}),
    });
  }

  if (totalDebit <= 0 || totalDebit !== totalCredit) {
    throw new Error("Debits and credits must balance and be greater than zero.");
  }

  const id = newId();
  const baseJournal = makeJournal({
    date,
    description,
    sourceType: "manual",
    sourceId: id,
    lines: normalizedLines,
  });
  const journal =
    Object.keys(reconByBank).length > 0 ? { ...baseJournal, reconByBank } : baseJournal;

  const next = appendAudit(
    {
      ...data,
      journals: [...data.journals, journal],
    },
    "manual-journal",
    `Manual journal (${normalizedLines.length} lines, ${formatMoney(totalDebit, data.settings.currency)}): ${description}`,
  );
  return finalizePeriodMutation(next, data, [date], "manual-journal", description);
}

/**
 * Post an append-only CPA reversing journal for a manual journal entry.
 * Works even if the original manual journal is reconciled or in a closed period
 * (the reversing date itself must be in an open period).
 */
export function reverseManualJournal(
  data: FinanceData,
  journalId: string,
  reversalDate?: string,
): FinanceData {
  const original = data.journals.find((j) => j.id === journalId);
  if (!original) throw new Error("Journal entry not found.");
  if (original.sourceType !== "manual") {
    throw new Error("Only manual journal entries can be reversed from here.");
  }
  const alreadyReversed = data.journals.some(
    (j) => j.sourceType === "reversal" && j.sourceId === original.id,
  );
  if (alreadyReversed) {
    throw new Error("This manual journal entry already has a reversing entry.");
  }
  const date = (reversalDate || "").trim() || todayIso();
  assertOpenPeriod(data, date);

  const bankByAccountId = new Map(data.banks.map((b) => [b.accountId, b]));
  const reconByBank: Record<string, "pending"> = {};
  const flippedLines = original.lines.map((l) => {
    const bank = bankByAccountId.get(l.accountId);
    if (bank) reconByBank[bank.id] = "pending";
    return {
      accountId: l.accountId,
      debit: l.credit,
      credit: l.debit,
      ...(l.memo ? { memo: l.memo } : {}),
    };
  });

  const baseReversal = makeJournal({
    date,
    description: `Reversal: ${original.description}`,
    sourceType: "reversal",
    sourceId: original.id,
    lines: flippedLines,
  });
  const reversal =
    Object.keys(reconByBank).length > 0 ? { ...baseReversal, reconByBank } : baseReversal;

  const next = appendAudit(
    {
      ...data,
      journals: [...data.journals, reversal],
    },
    "reverse-manual-journal",
    `Reversed manual journal: ${original.description}`,
  );
  return finalizePeriodMutation(next, data, [date], "reverse-manual-journal", original.description);
}

/**
 * Delete an open, unreconciled manual journal entry from the Ledger.
 * Reconciled or closed-period manual journals must be reversed via reverseManualJournal().
 */
export function removeManualJournal(data: FinanceData, journalId: string): FinanceData {
  const original = data.journals.find((j) => j.id === journalId);
  if (!original) throw new Error("Journal entry not found.");
  if (original.sourceType !== "manual") {
    throw new Error("Only manual journal entries can be deleted here.");
  }
  assertOpenPeriod(data, original.date);
  if (
    original.recon === "reconciled" ||
    journalAnyLegReconciled(original) ||
    lineOnFinishedRecon(data, "deposit", original.id) ||
    lineOnFinishedRecon(data, "expense", original.id)
  ) {
    throw new Error(
      "This manual journal is reconciled on a bank statement — post a Reversing entry instead, or undo the reconciliation first.",
    );
  }
  const revDates = assertReversalsOpen(data, [original.id]);
  const next = appendAudit(
    dropJournalsAndReversals(data, [original.id]),
    "delete-manual-journal",
    `Deleted manual journal: ${original.description}`,
  );
  return finalizePeriodMutation(
    next,
    data,
    [original.date, ...revDates],
    "delete-manual-journal",
    original.description,
  );
}

export interface ApplyInvoiceCreditInput {
  invoiceId: string;
  date: string;
  amount: number;
  reason: "credit-note" | "write-off";
  accountId?: string;
  memo?: string;
}

/**
 * Post a Customer Credit Note (sales return/allowance, proportionally reversing Output VAT)
 * or a Bad-Debt AR Write-Off, reducing open AR (1200) cleanly without touching any bank account.
 */
export function applyInvoiceCredit(data: FinanceData, input: ApplyInvoiceCreditInput): FinanceData {
  const date = (input.date || "").trim() || todayIso();
  assertOpenPeriod(data, date);
  const invoice = data.invoices.find((i) => i.id === input.invoiceId);
  if (!invoice) throw new Error("Invoice not found");
  if (invoice.status === "draft") {
    throw new Error("Post or send this draft invoice before applying a credit.");
  }
  if (invoice.status === "void" || invoice.status === "paid") {
    throw new Error("Invoice cannot accept a credit note or write-off.");
  }
  if (invoice.date && date < invoice.date) {
    throw new Error(`Credit date (${date}) cannot be before invoice date (${invoice.date}).`);
  }
  const due = invoiceBalance(data, invoice.id);
  if (due <= 0) throw new Error("Nothing left to credit on this invoice.");
  const amount = assertPositiveCents(input.amount, "Credit amount");
  if (amount > due) {
    throw new Error(
      `Credit exceeds remaining invoice balance of ${formatMoney(due, data.settings.currency)}.`,
    );
  }
  const ar = data.accounts.find((a) => a.code === "1200");
  if (!ar) throw new Error("AR account (1200) missing");

  const isWriteOff = input.reason === "write-off";
  const targetAcct = input.accountId
    ? assertCategoryAccount(data, input.accountId, "Offset account", 0)
    : isWriteOff
      ? (data.accounts.find((a) => a.code === "5000") ??
        data.accounts.find((a) => a.type === "expense" && !a.bankId))
      : (data.accounts.find((a) => a.code === "4000") ??
        data.accounts.find((a) => a.type === "income" && !a.bankId));
  if (!targetAcct) throw new Error("Offset account missing");

  const taxRate = !isWriteOff && invoice.taxRate > 0 ? invoice.taxRate : 0;
  const tax = taxRate > 0 ? amount - Math.round((amount * 100) / (100 + taxRate)) : 0;
  const net = amount - tax;
  const outVat = data.accounts.find((a) => a.code === "2200");
  if (tax > 0 && !outVat) throw new Error("Output VAT account (2200) missing");

  const customer = data.customers.find((c) => c.id === invoice.customerId);
  const creditId = newId();
  const memo = (input.memo || "").trim();
  const label = isWriteOff ? "Bad-debt write-off" : "Credit note";
  const journal = makeJournal({
    date,
    description:
      `${label} ${invoice.number} — ${customer?.name ?? ""}${memo ? ` (${memo})` : ""}`.trim(),
    sourceType: "credit-note",
    sourceId: creditId,
    lines:
      tax > 0 && outVat
        ? [
            { accountId: targetAcct.id, debit: net, credit: 0, memo },
            { accountId: outVat.id, debit: tax, credit: 0, memo: "Output VAT adjustment" },
            { accountId: ar.id, debit: 0, credit: amount, memo },
          ]
        : [
            { accountId: targetAcct.id, debit: amount, credit: 0, memo },
            { accountId: ar.id, debit: 0, credit: amount, memo },
          ],
  });

  const nextDue = due - amount;
  const nextStatus: Invoice["status"] = nextDue <= 0 ? "paid" : "partial";
  const next = appendAudit(
    {
      ...data,
      invoices: data.invoices.map((i) =>
        i.id === invoice.id
          ? {
              ...i,
              status: nextStatus,
              payments: [
                ...i.payments,
                {
                  id: creditId,
                  date,
                  amount,
                  bankId: "",
                  journalId: journal.id,
                  kind: input.reason,
                  ...(memo ? { note: memo } : {}),
                },
              ],
            }
          : i,
      ),
      journals: [...data.journals, journal],
    },
    isWriteOff ? "write-off-invoice" : "credit-note",
    `${label} ${invoice.number} (${formatMoney(amount, data.settings.currency)})`,
  );
  return finalizePeriodMutation(next, data, [date], "credit-note", `${label} ${invoice.number}`);
}

export interface ApplyBillCreditInput {
  billId: string;
  date: string;
  amount: number;
  accountId?: string;
  memo?: string;
}

/**
 * Post a Vendor Credit / AP Allowance against an open or partial bill, proportionally reversing
 * Input VAT (1300) when the bill carries VAT, reducing open AP (2000) without touching any bank.
 */
export function applyBillCredit(data: FinanceData, input: ApplyBillCreditInput): FinanceData {
  const date = (input.date || "").trim() || todayIso();
  assertOpenPeriod(data, date);
  const bill = data.bills.find((b) => b.id === input.billId);
  if (!bill) throw new Error("Bill not found");
  if (bill.status === "void" || bill.status === "paid") {
    throw new Error("Bill cannot accept a vendor credit.");
  }
  if (bill.date && date < bill.date) {
    throw new Error(`Credit date (${date}) cannot be before bill date (${bill.date}).`);
  }
  const due = billBalance(bill);
  if (due <= 0) throw new Error("Nothing left to credit on this bill.");
  const amount = assertPositiveCents(input.amount, "Vendor credit amount");
  if (amount > due) {
    throw new Error(
      `Credit exceeds remaining bill balance of ${formatMoney(due, data.settings.currency)}.`,
    );
  }
  const ap = data.accounts.find((a) => a.code === "2000");
  if (!ap) throw new Error("AP account (2000) missing");
  const targetAcct = assertCategoryAccount(
    data,
    input.accountId || bill.accountId,
    "Credit account",
    0,
  );
  const taxRate = bill.taxRate > 0 ? bill.taxRate : 0;
  const tax = taxRate > 0 ? amount - Math.round((amount * 100) / (100 + taxRate)) : 0;
  const net = amount - tax;
  const inVat = data.accounts.find((a) => a.code === "1300");
  if (tax > 0 && !inVat) throw new Error("Input VAT account (1300) missing");

  const vendor = data.vendors.find((v) => v.id === bill.vendorId);
  const creditId = newId();
  const memo = (input.memo || "").trim();
  const journal = {
    ...makeJournal({
      date,
      description:
        `Vendor credit ${bill.number} — ${vendor?.name ?? ""}${memo ? ` (${memo})` : ""}`.trim(),
      sourceType: "vendor-credit",
      sourceId: creditId,
      lines:
        tax > 0 && inVat
          ? [
              { accountId: ap.id, debit: amount, credit: 0, memo },
              { accountId: targetAcct.id, debit: 0, credit: net, memo },
              { accountId: inVat.id, debit: 0, credit: tax, memo: "Input VAT adjustment" },
            ]
          : [
              { accountId: ap.id, debit: amount, credit: 0, memo },
              { accountId: targetAcct.id, debit: 0, credit: amount, memo },
            ],
    }),
    vendorId: bill.vendorId,
  };

  const nextDue = due - amount;
  const nextStatus: Bill["status"] = nextDue <= 0 ? "paid" : "partial";
  const next = appendAudit(
    {
      ...data,
      bills: data.bills.map((b) =>
        b.id === bill.id
          ? {
              ...b,
              status: nextStatus,
              payments: [
                ...b.payments,
                {
                  id: creditId,
                  date,
                  amount,
                  bankId: "",
                  journalId: journal.id,
                  recon: "pending",
                  kind: "vendor-credit",
                  ...(memo ? { note: memo } : {}),
                },
              ],
            }
          : b,
      ),
      journals: [...data.journals, journal],
    },
    "vendor-credit",
    `Vendor credit ${bill.number} (${formatMoney(amount, data.settings.currency)})`,
  );
  return finalizePeriodMutation(
    next,
    data,
    [date],
    "vendor-credit",
    `Vendor credit ${bill.number}`,
  );
}

export interface PostFxGainLossInput {
  date: string;
  bankId: string;
  foreignCurrency: string;
  /** Foreign amount in minor units (e.g. USD cents: 100_000 = $1,000.00). */
  foreignAmount: number;
  /** Home-currency rate per 1 unit of foreign currency at invoice/booking time. */
  bookedRate: number;
  /** Home-currency rate per 1 unit of foreign currency at settlement time. */
  settledRate: number;
  memo?: string;
}

/**
 * Post a realized Foreign Exchange Gain (4900) or Loss (5900) journal entry against an active
 * bank account when a foreign-currency settlement clears at a different exchange rate than booked.
 */
export function postFxGainLoss(data: FinanceData, input: PostFxGainLossInput): FinanceData {
  const date = (input.date || "").trim() || todayIso();
  assertOpenPeriod(data, date);
  const bank = assertActiveBank(data, input.bankId);
  const foreignAmount = assertPositiveCents(input.foreignAmount, "Foreign amount");
  if (
    !Number.isFinite(input.bookedRate) ||
    !Number.isFinite(input.settledRate) ||
    input.bookedRate <= 0 ||
    input.settledRate <= 0
  ) {
    throw new Error("Booked and settled FX rates must be positive numbers.");
  }
  const bookedHome = Math.round(foreignAmount * input.bookedRate);
  const settledHome = Math.round(foreignAmount * input.settledRate);
  const delta = settledHome - bookedHome;
  if (delta === 0) {
    throw new Error("No realized FX difference between booked and settled rates.");
  }

  const isGain = delta > 0;
  const absDelta = Math.abs(delta);
  const fxCode = isGain ? "4900" : "5900";
  const fxName = isGain ? "Foreign Exchange Gain" : "Foreign Exchange Loss";
  const fxType = isGain ? ("income" as const) : ("expense" as const);

  let accounts = data.accounts;
  let fxAcct = accounts.find((a) => a.code === fxCode);
  if (!fxAcct) {
    fxAcct = {
      id: newId(),
      code: fxCode,
      name: fxName,
      type: fxType,
      system: false,
    };
    accounts = [...accounts, fxAcct];
  }

  const ccy = (input.foreignCurrency || "FX").trim().toUpperCase();
  const memo = (input.memo || "").trim();
  const desc = `Realized FX ${isGain ? "gain" : "loss"} (${ccy} ${input.bookedRate} → ${input.settledRate})${memo ? ` — ${memo}` : ""}`;
  const journal = {
    ...makeJournal({
      date,
      description: desc,
      sourceType: "manual",
      sourceId: newId(),
      lines: isGain
        ? [
            { accountId: bank.accountId, debit: absDelta, credit: 0, memo },
            { accountId: fxAcct.id, debit: 0, credit: absDelta, memo },
          ]
        : [
            { accountId: fxAcct.id, debit: absDelta, credit: 0, memo },
            { accountId: bank.accountId, debit: 0, credit: absDelta, memo },
          ],
    }),
    reconByBank: { [bank.id]: "pending" as const },
  };

  const next = appendAudit(
    {
      ...data,
      accounts,
      journals: [...data.journals, journal],
    },
    "fx-gain-loss",
    `${desc} (${formatMoney(absDelta, data.settings.currency)})`,
  );
  return finalizePeriodMutation(next, data, [date], "fx-gain-loss", desc);
}
