import { toast } from "sonner";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import {
  addBank,
  addSafekeepingForBank,
  addAccount,
  addCustomer,
  addEmployee,
  addDeposit,
  addExpense,
  addManualJournal,
  reverseManualJournal,
  removeManualJournal,
  addVendor,
  applyBillCredit,
  applyCustomerPayments,
  applyInvoiceCredit,
  createBill,
  createCashSale,
  createInvoice,
  issueCheck,
  payBill,
  payEmployee,
  payEmployees,
  recordInvoicePayment,
  removeBank,
  removeBill,
  removeBudget,
  removeCashLines,
  removeCheck,
  removeCustomer,
  removeEmployee,
  removeInvoice,
  removeReceipt,
  removeVendor,
  reorderBills,
  reorderCustomers,
  reorderReceipts,
  reorderVendors,
  arrangeCashLine,
  rescheduleCashLine,
  setCheckStatus,
  transferBanks,
  updateBank,
  updateBillPayment,
  updateBillRecord,
  updateCheck,
  updateCustomer,
  updateEmployee,
  updateInvoiceRecord,
  updateJournalEntry,
  updateReceipt,
  updateSettings,
  updateVendor,
  upsertBudget,
  voidBill,
  voidInvoice,
  voidReceipt,
  reassignCashBank,
  reassignCashBanks,
  setCashRecon,
  purgeClosedThrough,
  closeBooks,
  reopenBooks,
  finishRecon,
  finishReconWithAdjustments,
  undoLastRecon,
  postReconAdjustment,
  postReconDiscrepancy,
  mergeCustomers,
  mergeVendors,
  upsertRecurring,
  removeRecurring,
  postRecurring,
  postDueRecurring,
  postFxGainLoss,
} from "./actions";
import { mergeBooks, parseBackupFile } from "./export";
import { restoreClosedYear, type YearArchive } from "./year-archive";
import { newId } from "./ids";
import {
  listLocalBackups,
  readLocalBackup,
  writeLocalBackup,
  writeLocalBackups,
} from "./local-backup";
import { normalizeBooks } from "./normalize";
import { parseDateFormat, setDateFormatPref, setMoneyFormatPrefs } from "./format";
import { usePersistStatus } from "./persist-status";
import { emptyBooks, SAMPLE_COMPANY_ID } from "./empty-books";

async function loadSeed(): Promise<FinanceData> {
  const mod = await import("./seed");
  return mod.createSeed();
}
import {
  booksStorage,
  clearPersistenceBlocked,
  createDebouncedPersistStorage,
  hasPendingPersistence,
  isPersistenceBlocked,
} from "./storage";
import { watchPersistentStorage } from "./storage-usage";
import { runtimeDevicePhrase } from "@/lib/runtime";
import type {
  Bank,
  BudgetItem,
  CheckStatus,
  Customer,
  FinanceData,
  InvoiceLine,
  OpenKind,
  OpenTarget,
  RecurringItem,
  Settings,
  Vendor,
} from "./types";
import { countryTaxPackForCurrency, settingsPatchForCountryPack } from "./types";

type DataFn = (data: FinanceData) => FinanceData;

function sliceData(next: FinanceData): FinanceData {
  return {
    settings: next.settings,
    banks: next.banks,
    accounts: next.accounts,
    customers: next.customers,
    vendors: next.vendors,
    employees: next.employees ?? [],
    invoices: next.invoices,
    bills: next.bills,
    receipts: next.receipts,
    checks: next.checks,
    journals: next.journals,
    budgetItems: next.budgetItems,
    recurrences: next.recurrences,
    reconHistory: next.reconHistory ?? [],
    closeHistory: next.closeHistory ?? [],
    audit: next.audit ?? [],
    registerOrder: next.registerOrder ?? {},
    nextNumbers: next.nextNumbers,
  };
}

/** In-memory undo/redo depth — generous for active editing, bounded as multi-year ledgers grow. */
export const UNDO_MAX = 100;

export function adaptiveUndoLimit(data: Pick<FinanceData, "journals">): number {
  const count = data.journals?.length ?? 0;
  if (count >= 20_000) return 20;
  if (count >= 5_000) return 40;
  return UNDO_MAX;
}

/** Snapshot + short human label for undo/redo toasts (e.g. "delete invoice INV-1042"). */
export type UndoEntry = { data: FinanceData; label: string };

type UndoLabel = string | ((before: FinanceData, after: FinanceData) => string);

/** Structural-sharing snapshot — actions treat FinanceData and its collections as copy-on-write. */
function snapshot(data: FinanceData): FinanceData {
  return sliceData(data);
}

function resolveUndoLabel(label: UndoLabel, before: FinanceData, after: FinanceData): string {
  const raw = typeof label === "function" ? label(before, after) : label;
  return (raw || "edit").trim() || "edit";
}

const DISPLAY_ONLY_SETTING_KEYS = new Set<keyof Settings>([
  "registerFontSize",
  "registerColumns",
  "dragDropEnabled",
  "useThousandSeparators",
  "decimalPlaces",
  "dateFormat",
  "forecastDays",
  "lastBackupExportedAt",
]);

function isDisplayOnlySettingsPatch(patch: Partial<Settings>): boolean {
  const keys = Object.keys(patch) as Array<keyof Settings>;
  return keys.length > 0 && keys.every((k) => DISPLAY_ONLY_SETTING_KEYS.has(k));
}

function clearHistory(
  s?: Pick<FinanceState, "undoByCompany" | "redoByCompany">,
  companyId?: string,
): Pick<FinanceState, "undoStack" | "redoStack" | "undoByCompany" | "redoByCompany"> {
  if (!s || !companyId) {
    return { undoStack: [], redoStack: [], undoByCompany: {}, redoByCompany: {} };
  }
  return {
    undoStack: [],
    redoStack: [],
    undoByCompany: { ...(s.undoByCompany ?? {}), [companyId]: [] },
    redoByCompany: { ...(s.redoByCompany ?? {}), [companyId]: [] },
  };
}

function pushUndo(
  s: Pick<FinanceState, "undoStack" | "undoByCompany" | "redoByCompany">,
  companyId: string,
  current: FinanceData,
  label: string,
): Pick<FinanceState, "undoStack" | "redoStack" | "undoByCompany" | "redoByCompany"> {
  const cap = adaptiveUndoLimit(current);
  const nextUndo = [...(s.undoStack ?? []), { data: snapshot(current), label }].slice(-cap);
  return {
    undoStack: nextUndo,
    redoStack: [],
    undoByCompany: { ...(s.undoByCompany ?? {}), [companyId]: nextUndo },
    redoByCompany: { ...(s.redoByCompany ?? {}), [companyId]: [] },
  };
}

async function packSeedAsync(): Promise<
  Pick<FinanceState, "companies" | "companyOrder" | "activeCompanyId">
> {
  return {
    companies: { [SAMPLE_COMPANY_ID]: await loadSeed() },
    companyOrder: [SAMPLE_COMPANY_ID],
    activeCompanyId: SAMPLE_COMPANY_ID,
  };
}

function isLegacyBooks(raw: unknown): boolean {
  return (
    !!raw && typeof raw === "object" && "settings" in raw && "banks" in raw && !("companies" in raw)
  );
}

function wrapLegacy(
  raw: unknown,
): Pick<FinanceState, "companies" | "companyOrder" | "activeCompanyId"> {
  const books = normalizeBooks(raw);
  const id = books.settings.companyName === "Pacific Harbor Trading" ? SAMPLE_COMPANY_ID : newId();
  return { companies: { [id]: books }, companyOrder: [id], activeCompanyId: id };
}

function migrateBooks(
  persisted: unknown,
  version: number,
): Pick<FinanceState, "companies" | "companyOrder" | "activeCompanyId"> {
  if (version < 5 || isLegacyBooks(persisted)) {
    // Migrate in place — do not wipe real edits to the sample company.
    return wrapLegacy(persisted);
  }
  const p = (persisted ?? {}) as {
    companies?: Record<string, unknown>;
    companyOrder?: string[];
    activeCompanyId?: string;
  };
  const companies: Record<string, FinanceData> = {};
  for (const [id, books] of Object.entries(p.companies ?? {})) {
    companies[id] = normalizeBooks(books);
  }
  if (Object.keys(companies).length === 0) {
    return { companies: {}, companyOrder: [], activeCompanyId: SAMPLE_COMPANY_ID };
  }
  const order = (p.companyOrder ?? Object.keys(companies)).filter((id) => companies[id]);
  for (const id of Object.keys(companies)) {
    if (!order.includes(id)) order.push(id);
  }
  const active = p.activeCompanyId && companies[p.activeCompanyId] ? p.activeCompanyId : order[0];
  return { companies, companyOrder: order, activeCompanyId: active };
}

export interface FinanceState {
  companies: Record<string, FinanceData>;
  companyOrder: string[];
  activeCompanyId: string;
  hydrated: boolean;
  hydrate: () => void;
  ensureBooks: () => Promise<void>;
  patch: (fn: DataFn, label?: string) => void;
  resetDemo: () => Promise<void>;
  startFresh: () => void;
  importBackup: (raw: string) => "company" | "workspace";
  openCompanyFileAsNew: (raw: string) => {
    kind: "company" | "workspace";
    addedIds: string[];
    activeId: string;
    names: string[];
  };
  mergeCompanyFile: (raw: string) => { added: number; skipped: number };
  restoreLocalCopy: () => Promise<{ name: string; savedAt: string; revived: boolean }>;
  addCompany: (
    name: string,
    opts?: { currency?: string; taxEnabled?: boolean; defaultTaxRate?: number },
  ) => string;
  switchCompany: (id: string) => void;
  removeCompany: (id: string) => void;
  addBank: (input: Parameters<typeof addBank>[1]) => void;
  addSafekeepingForBank: (parentBankId: string) => void;
  addAccount: (input: {
    id?: string;
    name: string;
    type: "asset" | "liability" | "equity" | "income" | "expense";
  }) => void;
  updateBank: (
    id: string,
    patch: Partial<
      Pick<
        Bank,
        "name" | "nickname" | "accountNumber" | "archived" | "isSafekeeping" | "parentBankId"
      >
    >,
  ) => void;
  removeBank: (id: string) => void;
  addCustomer: (input: Omit<Customer, "id"> & { id?: string }) => void;
  updateCustomer: (id: string, patch: Partial<Omit<Customer, "id">>) => void;
  removeCustomer: (id: string) => void;
  reorderCustomers: (ids: string[]) => void;
  addVendor: (input: Omit<Vendor, "id"> & { id?: string }) => void;
  updateVendor: (id: string, patch: Partial<Omit<Vendor, "id">>) => void;
  removeVendor: (id: string) => void;
  reorderVendors: (ids: string[]) => void;
  issueCheck: (input: Parameters<typeof issueCheck>[1]) => void;
  setCheckStatus: (id: string, status: CheckStatus) => void;
  removeCheck: (id: string) => void;
  rescheduleCashLine: (input: Parameters<typeof rescheduleCashLine>[1]) => void;
  arrangeCashLine: (input: Parameters<typeof arrangeCashLine>[1]) => {
    dateChanged: boolean;
    orderChanged: boolean;
  };
  createInvoice: (input: {
    customerId: string;
    date: string;
    dueDate: string;
    lines: Array<Omit<InvoiceLine, "id">>;
    notes: string;
    taxRate?: number;
  }) => void;
  recordInvoicePayment: (input: Parameters<typeof recordInvoicePayment>[1]) => void;
  applyCustomerPayments: (input: Parameters<typeof applyCustomerPayments>[1]) => void;
  applyInvoiceCredit: (input: Parameters<typeof applyInvoiceCredit>[1]) => void;
  voidInvoice: (id: string) => void;
  removeInvoice: (id: string) => void;
  createCashSale: (input: Parameters<typeof createCashSale>[1]) => void;
  voidReceipt: (id: string) => void;
  removeReceipt: (id: string) => void;
  reorderReceipts: (ids: string[]) => void;
  createBill: (input: Parameters<typeof createBill>[1]) => void;
  payBill: (input: Parameters<typeof payBill>[1]) => void;
  applyBillCredit: (input: Parameters<typeof applyBillCredit>[1]) => void;
  voidBill: (id: string) => void;
  removeBill: (id: string) => void;
  reorderBills: (ids: string[]) => void;
  removeCashLines: (lines: Parameters<typeof removeCashLines>[1]) => {
    deleted: number;
    failed: number;
  };
  addDeposit: (input: Parameters<typeof addDeposit>[1]) => void;
  addExpense: (input: Parameters<typeof addExpense>[1]) => void;
  addManualJournal: (input: Parameters<typeof addManualJournal>[1]) => void;
  postFxGainLoss: (input: Parameters<typeof postFxGainLoss>[1]) => void;
  reverseManualJournal: (journalId: string, reversalDate?: string) => void;
  removeManualJournal: (journalId: string) => void;
  transferBanks: (input: Parameters<typeof transferBanks>[1]) => void;
  upsertBudget: (item: Omit<BudgetItem, "id"> & { id?: string }) => void;
  removeBudget: (id: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  updateCheck: (id: string, patch: Parameters<typeof updateCheck>[2]) => void;
  updateReceipt: (id: string, patch: Parameters<typeof updateReceipt>[2]) => void;
  updateBillPayment: (
    billId: string,
    paymentId: string,
    patch: Parameters<typeof updateBillPayment>[3],
  ) => void;
  updateBillRecord: (id: string, patch: Parameters<typeof updateBillRecord>[2]) => void;
  updateJournalEntry: (id: string, patch: Parameters<typeof updateJournalEntry>[2]) => void;
  updateInvoiceRecord: (id: string, patch: Parameters<typeof updateInvoiceRecord>[2]) => void;
  reassignCashBank: (input: Parameters<typeof reassignCashBank>[1]) => void;
  reassignCashBanks: (lines: Parameters<typeof reassignCashBanks>[1], bankId: string) => void;
  setCashRecon: (input: Parameters<typeof setCashRecon>[1]) => void;
  addEmployee: (input: Parameters<typeof addEmployee>[1]) => void;
  updateEmployee: (id: string, patch: Parameters<typeof updateEmployee>[2]) => void;
  removeEmployee: (id: string) => void;
  payEmployee: (input: Parameters<typeof payEmployee>[1]) => void;
  payEmployees: (input: Parameters<typeof payEmployees>[1]) => {
    posted: number;
    skippedHourly: number;
    skippedAlreadyPaid: number;
  };
  purgeClosedThrough: (throughDate: string) => {
    removed: number;
    beforeBytes: number;
    afterBytes: number;
  };
  restoreYearArchive: (archive: YearArchive) => void;
  closeBooks: (
    throughDate: string,
    packetPrinted?: boolean,
    opts?: { closeFiscalYear?: boolean },
  ) => void;
  reopenBooks: (reason?: string) => void;
  finishRecon: (input: Parameters<typeof finishRecon>[1]) => void;
  finishReconWithAdjustments: (input: Parameters<typeof finishReconWithAdjustments>[1]) => void;
  undoLastRecon: (bankId: string) => void;
  postReconAdjustment: (input: Parameters<typeof postReconAdjustment>[1]) => string;
  postReconDiscrepancy: (input: Parameters<typeof postReconDiscrepancy>[1]) => {
    amount: number;
    journalId: string;
  };
  mergeCustomers: (keepId: string, dropId: string) => void;
  mergeVendors: (keepId: string, dropId: string) => void;
  upsertRecurring: (item: Omit<RecurringItem, "id"> & { id?: string }) => void;
  removeRecurring: (id: string) => void;
  postRecurring: (id: string) => void;
  postDueRecurring: (through: string) => Array<{ name: string; date: string }>;
  openRecord: OpenTarget | null;
  openTxn: (kind: OpenKind, id: string) => void;
  closeTxn: () => void;
  undoStack: UndoEntry[];
  redoStack: UndoEntry[];
  undoByCompany: Record<string, UndoEntry[]>;
  redoByCompany: Record<string, UndoEntry[]>;
  undo: () => string | null;
  redo: () => string | null;
}

const packed: Pick<FinanceState, "companies" | "companyOrder" | "activeCompanyId"> = {
  companies: {},
  companyOrder: [],
  activeCompanyId: SAMPLE_COMPANY_ID,
};

/** Stable empty snapshot so selectors never allocate a new books object on every read. */
export const EMPTY_BOOKS: FinanceData = emptyBooks();

export const useFinanceStore = create<FinanceState>()(
  persist(
    (set, get) => {
      // Functional set: read current books inside the updater so undo/other-tab
      // cannot slip between get() and set() (no stale overwrite / half-write).
      const apply = (fn: DataFn, label: UndoLabel = "edit") => {
        set((s) => {
          const id = s.activeCompanyId;
          const current = s.companies[id] ?? emptyBooks();
          const next = sliceData(fn(current));
          return {
            companies: { ...s.companies, [id]: next },
            ...pushUndo(s, id, current, resolveUndoLabel(label, current, next)),
          };
        });
      };
      return {
        ...packed,
        hydrated: false,
        undoStack: [],
        redoStack: [],
        undoByCompany: {},
        redoByCompany: {},
        hydrate: () => set({ hydrated: true }),
        ensureBooks: async () => {
          if (isPersistenceBlocked()) return;
          const s = get();
          if (Object.keys(s.companies).length === 0) {
            const seeded = await packSeedAsync();
            // Re-check in case another action populated books while the seed chunk loaded.
            if (Object.keys(get().companies).length === 0) {
              set({ ...seeded, openRecord: null });
            }
            return;
          }
          if (!s.companies[s.activeCompanyId]) {
            const id = s.companyOrder.find((x) => s.companies[x]) ?? Object.keys(s.companies)[0];
            if (id) set({ activeCompanyId: id });
          }
        },
        patch: (fn, label) => apply(fn, label ?? "edit"),
        resetDemo: async () => {
          clearPersistenceBlocked();
          const seeded = await loadSeed();
          const s = get();
          const prevSample = s.companies[SAMPLE_COMPANY_ID];
          if (prevSample) void writeLocalBackup(SAMPLE_COMPANY_ID, prevSample, true);
          const companies = { ...s.companies };
          const order = s.companyOrder.filter((id) => {
            if (id === SAMPLE_COMPANY_ID) return true;
            const books = companies[id];
            const unused =
              !!books &&
              books.settings.companyName === "Your Company" &&
              books.banks.length === 0 &&
              books.journals.length === 0;
            if (unused) {
              delete companies[id];
              return false;
            }
            return Boolean(books);
          });
          set({
            companies: { ...companies, [SAMPLE_COMPANY_ID]: seeded },
            companyOrder: order.includes(SAMPLE_COMPANY_ID) ? order : [...order, SAMPLE_COMPANY_ID],
            activeCompanyId: SAMPLE_COMPANY_ID,
            hydrated: true,
            openRecord: null,
            ...clearHistory(s, SAMPLE_COMPANY_ID),
          });
        },
        startFresh: () => {
          clearPersistenceBlocked();
          const s = get();
          const current = s.companies[s.activeCompanyId];
          if (current) void writeLocalBackup(s.activeCompanyId, current, true);
          const name = current?.settings.companyName ?? "Your Company";
          const books = emptyBooks();
          const currency = current?.settings.currency ?? books.settings.currency;
          const pack = countryTaxPackForCurrency(currency);
          const packModules: Partial<FinanceData["settings"]> = pack
            ? settingsPatchForCountryPack(books.settings, pack.id)
            : {};
          books.settings = {
            ...books.settings,
            ...packModules,
            companyName: name,
            currency,
            taxEnabled: current?.settings.taxEnabled ?? true,
            defaultTaxRate: current?.settings.defaultTaxRate ?? 12,
          };
          set({
            companies: { ...s.companies, [s.activeCompanyId]: books },
            hydrated: true,
            openRecord: null,
            ...clearHistory(s, s.activeCompanyId),
          });
        },
        importBackup: (raw) => {
          const file = parseBackupFile(raw);
          clearPersistenceBlocked();
          const s = get();
          if (file.type === "workspace") {
            for (const [cid, company] of Object.entries(s.companies)) {
              if (company) void writeLocalBackup(cid, company, true);
            }
            set({
              companies: file.companies,
              companyOrder: file.companyOrder,
              activeCompanyId: file.activeCompanyId,
              hydrated: true,
              openRecord: null,
              ...clearHistory(),
            });
            return "workspace";
          }
          const current = s.companies[s.activeCompanyId];
          if (current) void writeLocalBackup(s.activeCompanyId, current, true);
          set({
            companies: { ...s.companies, [s.activeCompanyId]: file.data },
            hydrated: true,
            openRecord: null,
            ...clearHistory(s, s.activeCompanyId),
          });
          return "company";
        },
        openCompanyFileAsNew: (raw) => {
          const file = parseBackupFile(raw);
          const s = get();
          const usedNames = new Set(
            Object.values(s.companies).map((c) =>
              (c.settings?.companyName ?? "").trim().toLowerCase(),
            ),
          );
          const uniqueName = (rawName: string) => {
            const base = rawName.trim() || "Untitled company";
            if (!usedNames.has(base.toLowerCase())) {
              usedNames.add(base.toLowerCase());
              return base;
            }
            let n = 2;
            while (usedNames.has(`${base} (${n})`.toLowerCase())) n += 1;
            const candidate = `${base} (${n})`;
            usedNames.add(candidate.toLowerCase());
            return candidate;
          };
          if (file.type === "workspace") {
            const sourceIds = file.companyOrder.length
              ? file.companyOrder
              : Object.keys(file.companies);
            const newCompanies: Record<string, FinanceData> = {};
            const addedIds: string[] = [];
            const names: string[] = [];
            const idMap = new Map<string, string>();
            for (const oldId of sourceIds) {
              const rawCompany = file.companies[oldId];
              if (!rawCompany) continue;
              const freshId = newId();
              const clean = sliceData(rawCompany);
              const finalName = uniqueName(clean.settings.companyName);
              newCompanies[freshId] = {
                ...clean,
                settings: { ...clean.settings, companyName: finalName },
              };
              addedIds.push(freshId);
              names.push(finalName);
              idMap.set(oldId, freshId);
            }
            if (addedIds.length === 0) throw new Error("That file has no company.");
            const nextActive = idMap.get(file.activeCompanyId) ?? addedIds[0];
            set({
              companies: { ...s.companies, ...newCompanies },
              companyOrder: [...s.companyOrder, ...addedIds],
              activeCompanyId: nextActive,
              hydrated: true,
              openRecord: null,
              ...clearHistory(),
            });
            return { kind: "workspace", addedIds, activeId: nextActive, names };
          }
          const freshId = newId();
          const clean = sliceData(file.data);
          const finalName = uniqueName(clean.settings.companyName);
          const nextCompany: FinanceData = {
            ...clean,
            settings: { ...clean.settings, companyName: finalName },
          };
          set({
            companies: { ...s.companies, [freshId]: nextCompany },
            companyOrder: [...s.companyOrder, freshId],
            activeCompanyId: freshId,
            hydrated: true,
            openRecord: null,
            ...clearHistory(s, freshId),
          });
          return { kind: "company", addedIds: [freshId], activeId: freshId, names: [finalName] };
        },
        mergeCompanyFile: (raw) => {
          const file = parseBackupFile(raw);
          const incoming =
            file.type === "company"
              ? file.data
              : (file.companies[file.activeCompanyId] ?? Object.values(file.companies)[0]);
          if (!incoming) throw new Error("That file has no company.");
          const s = get();
          const local = s.companies[s.activeCompanyId];
          if (!local) throw new Error("No open company.");
          const { data, added, skipped } = mergeBooks(local, incoming);
          set({
            companies: { ...s.companies, [s.activeCompanyId]: data },
            hydrated: true,
            openRecord: null,
            ...clearHistory(s, s.activeCompanyId),
          });
          return { added, skipped };
        },
        restoreLocalCopy: async () => {
          const activeId = get().activeCompanyId;
          const mine = await readLocalBackup(activeId);
          if (mine) {
            set((s) => ({
              companies: { ...s.companies, [s.activeCompanyId]: sliceData(mine.data) },
              hydrated: true,
              openRecord: null,
              ...clearHistory(s, s.activeCompanyId),
            }));
            return { name: mine.data.settings.companyName, savedAt: mine.savedAt, revived: false };
          }
          const newest = (await listLocalBackups()).sort((a, b) =>
            b.savedAt.localeCompare(a.savedAt),
          )[0];
          if (!newest) throw new Error(`No local copy in ${runtimeDevicePhrase()} yet.`);
          set((s) => {
            const companies = { ...s.companies, [newest.id]: sliceData(newest.data) };
            const order = s.companyOrder.includes(newest.id)
              ? s.companyOrder
              : [...s.companyOrder, newest.id];
            return {
              companies,
              companyOrder: order,
              activeCompanyId: newest.id,
              hydrated: true,
              openRecord: null,
              ...clearHistory(),
            };
          });
          return { name: newest.data.settings.companyName, savedAt: newest.savedAt, revived: true };
        },
        addCompany: (name, opts) => {
          const id = newId();
          const books = emptyBooks();
          const trimmed = name.trim() || "Untitled company";
          const currency = (opts?.currency || books.settings.currency || "PHP").toUpperCase();
          const pack = countryTaxPackForCurrency(currency);
          const packModules: Partial<FinanceData["settings"]> = pack
            ? settingsPatchForCountryPack(books.settings, pack.id)
            : {};
          const resolvedTaxEnabled =
            opts?.taxEnabled !== undefined
              ? opts.taxEnabled
              : pack
                ? pack.taxEnabled
                : books.settings.taxEnabled;
          const resolvedTaxRate =
            opts?.defaultTaxRate !== undefined && Number.isFinite(opts.defaultTaxRate)
              ? Math.max(0, opts.defaultTaxRate)
              : pack
                ? pack.defaultTaxRate
                : books.settings.defaultTaxRate;
          const baseModules = { ...books.settings.modules, ...(packModules.modules ?? {}) };
          books.settings = {
            ...books.settings,
            ...packModules,
            companyName: trimmed,
            currency,
            taxEnabled: resolvedTaxEnabled,
            defaultTaxRate: resolvedTaxRate,
            ...(resolvedTaxEnabled === false
              ? {
                  modulePhBirExports: false,
                  modules: { ...baseModules, genericVat: false },
                }
              : { modules: baseModules }),
          };
          const s = get();
          const undoByCompany = {
            ...(s.undoByCompany ?? {}),
            [s.activeCompanyId]: s.undoStack ?? [],
            [id]: [],
          };
          const redoByCompany = {
            ...(s.redoByCompany ?? {}),
            [s.activeCompanyId]: s.redoStack ?? [],
            [id]: [],
          };
          set({
            companies: { ...s.companies, [id]: books },
            companyOrder: [...s.companyOrder, id],
            activeCompanyId: id,
            openRecord: null,
            undoStack: [],
            redoStack: [],
            undoByCompany,
            redoByCompany,
          });
          return id;
        },
        switchCompany: (id) => {
          const s = get();
          if (!s.companies[id] || id === s.activeCompanyId) return;
          const undoByCompany = {
            ...(s.undoByCompany ?? {}),
            [s.activeCompanyId]: s.undoStack ?? [],
          };
          const redoByCompany = {
            ...(s.redoByCompany ?? {}),
            [s.activeCompanyId]: s.redoStack ?? [],
          };
          set({
            activeCompanyId: id,
            openRecord: null,
            undoStack: undoByCompany[id] ?? [],
            redoStack: redoByCompany[id] ?? [],
            undoByCompany,
            redoByCompany,
          });
        },
        removeCompany: (id) => {
          const s = get();
          const target = s.companies[id];
          if (!target) return;
          void writeLocalBackup(id, target, true);
          const { [id]: _dropped, ...rest } = s.companies;
          let companies = rest;
          let order = s.companyOrder.filter((x) => x !== id);
          let active = s.activeCompanyId === id ? order[0] : s.activeCompanyId;
          const undoByCompany = { ...(s.undoByCompany ?? {}) };
          const redoByCompany = { ...(s.redoByCompany ?? {}) };
          delete undoByCompany[id];
          delete redoByCompany[id];
          if (order.length === 0) {
            const blankId = newId();
            const books = emptyBooks();
            companies = { [blankId]: books };
            order = [blankId];
            active = blankId;
          }
          set({
            companies,
            companyOrder: order,
            activeCompanyId: active,
            openRecord: null,
            undoStack: undoByCompany[active] ?? [],
            redoStack: redoByCompany[active] ?? [],
            undoByCompany,
            redoByCompany,
          });
        },
        addBank: (input) =>
          apply((d) => addBank(d, input), `add bank ${input.nickname || input.name || ""}`.trim()),
        addSafekeepingForBank: (parentBankId) =>
          apply(
            (d) => addSafekeepingForBank(d, parentBankId),
            (before) => {
              const p = before.banks.find((x) => x.id === parentBankId);
              return `add ${p?.nickname || p?.name || "bank"}-SK safekeeping`;
            },
          ),
        addAccount: (input) =>
          apply((d) => addAccount(d, input), `add account ${input.name || ""}`.trim()),
        updateBank: (id, patch) =>
          apply(
            (d) => updateBank(d, id, patch),
            (before) => {
              const b = before.banks.find((x) => x.id === id);
              return `edit bank ${b?.nickname || b?.name || ""}`.trim();
            },
          ),
        removeBank: (id) =>
          apply(
            (d) => removeBank(d, id),
            (before) => {
              const b = before.banks.find((x) => x.id === id);
              return `delete bank ${b?.nickname || b?.name || ""}`.trim();
            },
          ),
        addCustomer: (input) =>
          apply((d) => addCustomer(d, input), `add customer ${input.name || ""}`.trim()),
        addEmployee: (input) =>
          apply((d) => addEmployee(d, input), `add employee ${input.name || ""}`.trim()),
        updateEmployee: (id, patch) =>
          apply(
            (d) => updateEmployee(d, id, patch),
            (before) => {
              const e = (before.employees ?? []).find((x) => x.id === id);
              return `edit employee ${e?.name || ""}`.trim();
            },
          ),
        removeEmployee: (id) =>
          apply(
            (d) => removeEmployee(d, id),
            (before) => {
              const e = (before.employees ?? []).find((x) => x.id === id);
              return `delete employee ${e?.name || ""}`.trim();
            },
          ),
        payEmployee: (input) =>
          apply(
            (d) => payEmployee(d, input),
            (before) => {
              const e = (before.employees ?? []).find((x) => x.id === input.employeeId);
              return `post paycheck ${e?.name || ""}`.trim();
            },
          ),
        payEmployees: (input) => {
          let posted = 0;
          let skippedHourly = 0;
          let skippedAlreadyPaid = 0;
          apply(
            (d) => {
              const next = payEmployees(d, input);
              posted = next.posted;
              skippedHourly = next.skippedHourly;
              skippedAlreadyPaid = next.skippedAlreadyPaid;
              return next.data;
            },
            `pay run ${input.date || ""}`.trim(),
          );
          return { posted, skippedHourly, skippedAlreadyPaid };
        },
        updateCustomer: (id, patch) =>
          apply(
            (d) => updateCustomer(d, id, patch),
            (before) => {
              const c = before.customers.find((x) => x.id === id);
              return `edit customer ${c?.name || ""}`.trim();
            },
          ),
        removeCustomer: (id) =>
          apply(
            (d) => removeCustomer(d, id),
            (before) => {
              const c = before.customers.find((x) => x.id === id);
              return `delete customer ${c?.name || ""}`.trim();
            },
          ),
        reorderCustomers: (ids) => apply((d) => reorderCustomers(d, ids), "reorder customers"),
        addVendor: (input) =>
          apply((d) => addVendor(d, input), `add vendor ${input.name || ""}`.trim()),
        updateVendor: (id, patch) =>
          apply(
            (d) => updateVendor(d, id, patch),
            (before) => {
              const v = before.vendors.find((x) => x.id === id);
              return `edit vendor ${v?.name || ""}`.trim();
            },
          ),
        removeVendor: (id) =>
          apply(
            (d) => removeVendor(d, id),
            (before) => {
              const v = before.vendors.find((x) => x.id === id);
              return `delete vendor ${v?.name || ""}`.trim();
            },
          ),
        reorderVendors: (ids) => apply((d) => reorderVendors(d, ids), "reorder vendors"),
        issueCheck: (input) =>
          apply(
            (d) => issueCheck(d, input),
            (_b, after) => {
              const created = after.checks.at(-1);
              const num = created?.checkNumber || input.checkNumber;
              return num ? `post check #${num}` : "post check";
            },
          ),
        setCheckStatus: (id, status) =>
          apply(
            (d) => setCheckStatus(d, id, status),
            (before) => {
              const c = before.checks.find((x) => x.id === id);
              return c?.checkNumber ? `${status} check #${c.checkNumber}` : `${status} check`;
            },
          ),
        removeCheck: (id) =>
          apply(
            (d) => removeCheck(d, id),
            (before) => {
              const c = before.checks.find((x) => x.id === id);
              return c?.checkNumber ? `delete check #${c.checkNumber}` : "delete check";
            },
          ),
        rescheduleCashLine: (input) =>
          apply((d) => rescheduleCashLine(d, input), "reschedule register line"),
        arrangeCashLine: (input) => {
          let meta = { dateChanged: false, orderChanged: false };
          apply((d) => {
            const result = arrangeCashLine(d, input);
            meta = { dateChanged: result.dateChanged, orderChanged: result.orderChanged };
            return result.data;
          }, "arrange register line");
          return meta;
        },
        createInvoice: (input) =>
          apply(
            (d) => createInvoice(d, input),
            (_b, after) => {
              const created = after.invoices.at(-1);
              return created ? `post invoice ${created.number}` : "post invoice";
            },
          ),
        recordInvoicePayment: (input) =>
          apply(
            (d) => recordInvoicePayment(d, input),
            (before) => {
              const inv = before.invoices.find((x) => x.id === input.invoiceId);
              return inv ? `receive payment ${inv.number}` : "receive invoice payment";
            },
          ),
        applyCustomerPayments: (input) =>
          apply((d) => applyCustomerPayments(d, input), "apply customer payments"),
        applyInvoiceCredit: (input) =>
          apply(
            (d) => applyInvoiceCredit(d, input),
            (before) => {
              const inv = before.invoices.find((x) => x.id === input.invoiceId);
              const label = input.reason === "write-off" ? "write off" : "credit note";
              return inv ? `${label} ${inv.number}` : label;
            },
          ),
        voidInvoice: (id) =>
          apply(
            (d) => voidInvoice(d, id),
            (before) => {
              const inv = before.invoices.find((x) => x.id === id);
              return inv ? `void invoice ${inv.number}` : "void invoice";
            },
          ),
        removeInvoice: (id) =>
          apply(
            (d) => removeInvoice(d, id),
            (before) => {
              const inv = before.invoices.find((x) => x.id === id);
              return inv ? `delete invoice ${inv.number}` : "delete invoice";
            },
          ),
        createCashSale: (input) =>
          apply(
            (d) => createCashSale(d, input),
            (_b, after) => {
              const created = after.receipts.at(-1);
              return created ? `post cash sale ${created.number}` : "post cash sale";
            },
          ),
        voidReceipt: (id) =>
          apply(
            (d) => voidReceipt(d, id),
            (before) => {
              const r = before.receipts.find((x) => x.id === id);
              return r ? `void receipt ${r.number}` : "void receipt";
            },
          ),
        removeReceipt: (id) =>
          apply(
            (d) => removeReceipt(d, id),
            (before) => {
              const r = before.receipts.find((x) => x.id === id);
              return r ? `delete receipt ${r.number}` : "delete receipt";
            },
          ),
        reorderReceipts: (ids) => apply((d) => reorderReceipts(d, ids), "reorder receipts"),
        createBill: (input) =>
          apply(
            (d) => createBill(d, input),
            (_b, after) => {
              const created = after.bills.at(-1);
              return created ? `post bill ${created.number}` : "post bill";
            },
          ),
        payBill: (input) =>
          apply(
            (d) => payBill(d, input),
            (before) => {
              const bill = before.bills.find((x) => x.id === input.billId);
              return bill ? `pay bill ${bill.number}` : "pay bill";
            },
          ),
        applyBillCredit: (input) =>
          apply(
            (d) => applyBillCredit(d, input),
            (before) => {
              const bill = before.bills.find((x) => x.id === input.billId);
              return bill ? `vendor credit ${bill.number}` : "vendor credit";
            },
          ),
        voidBill: (id) =>
          apply(
            (d) => voidBill(d, id),
            (before) => {
              const bill = before.bills.find((x) => x.id === id);
              return bill ? `void bill ${bill.number}` : "void bill";
            },
          ),
        removeBill: (id) =>
          apply(
            (d) => removeBill(d, id),
            (before) => {
              const bill = before.bills.find((x) => x.id === id);
              return bill ? `delete bill ${bill.number}` : "delete bill";
            },
          ),
        reorderBills: (ids) => apply((d) => reorderBills(d, ids), "reorder bills"),
        removeCashLines: (lines) => {
          // Single set updater: preflight + chain see one fresh snapshot.
          // Throw → updater aborts with no write (never half-delete).
          let deleted = 0;
          let failed = 0;
          let err: unknown = null;
          set((s) => {
            const id = s.activeCompanyId;
            const current = s.companies[id] ?? emptyBooks();
            try {
              const result = removeCashLines(current, lines);
              deleted = result.deleted;
              failed = result.failed;
              return {
                companies: { ...s.companies, [id]: sliceData(result.data) },
                ...pushUndo(
                  s,
                  id,
                  current,
                  lines.length === 1
                    ? "delete register line"
                    : `delete ${lines.length} register lines`,
                ),
              };
            } catch (e) {
              err = e;
              return s;
            }
          });
          if (err) throw err;
          return { deleted, failed };
        },
        addDeposit: (input) => apply((d) => addDeposit(d, input), "post deposit"),
        addExpense: (input) => apply((d) => addExpense(d, input), "post expense"),
        addManualJournal: (input) =>
          apply(
            (d) => addManualJournal(d, input),
            `post manual journal: ${input.description.trim() || "entry"}`,
          ),
        postFxGainLoss: (input) =>
          apply(
            (d) => postFxGainLoss(d, input),
            `post realized FX ${input.foreignCurrency.trim().toUpperCase()}`,
          ),
        reverseManualJournal: (journalId, reversalDate) =>
          apply(
            (d) => reverseManualJournal(d, journalId, reversalDate),
            (before) => {
              const j = before.journals.find((x) => x.id === journalId);
              return j ? `reverse manual journal: ${j.description}` : "reverse manual journal";
            },
          ),
        removeManualJournal: (journalId) =>
          apply(
            (d) => removeManualJournal(d, journalId),
            (before) => {
              const j = before.journals.find((x) => x.id === journalId);
              return j ? `delete manual journal: ${j.description}` : "delete manual journal";
            },
          ),
        transferBanks: (input) => apply((d) => transferBanks(d, input), "transfer between banks"),
        upsertBudget: (item) =>
          apply(
            (d) => upsertBudget(d, item),
            item.id
              ? `edit budget ${item.name || ""}`.trim()
              : `add budget ${item.name || ""}`.trim(),
          ),
        removeBudget: (id) =>
          apply(
            (d) => removeBudget(d, id),
            (before) => {
              const b = before.budgetItems.find((x) => x.id === id);
              return `delete budget ${b?.name || ""}`.trim();
            },
          ),
        updateSettings: (patch) => {
          if (isDisplayOnlySettingsPatch(patch)) {
            set((s) => {
              const id = s.activeCompanyId;
              const current = s.companies[id] ?? emptyBooks();
              const next = sliceData(updateSettings(current, patch));
              return { companies: { ...s.companies, [id]: next } };
            });
            return;
          }
          apply((d) => updateSettings(d, patch), "update options");
        },
        updateCheck: (id, patch) =>
          apply(
            (d) => updateCheck(d, id, patch),
            (before) => {
              const c = before.checks.find((x) => x.id === id);
              return c?.checkNumber ? `edit check #${c.checkNumber}` : "edit check";
            },
          ),
        updateReceipt: (id, patch) =>
          apply(
            (d) => updateReceipt(d, id, patch),
            (before) => {
              const r = before.receipts.find((x) => x.id === id);
              return r ? `edit receipt ${r.number}` : "edit receipt";
            },
          ),
        updateBillPayment: (billId, paymentId, patch) =>
          apply((d) => updateBillPayment(d, billId, paymentId, patch), "edit vendor payment"),
        updateBillRecord: (id, patch) =>
          apply(
            (d) => updateBillRecord(d, id, patch),
            (before) => {
              const bill = before.bills.find((x) => x.id === id);
              return bill ? `edit bill ${bill.number}` : "edit bill";
            },
          ),
        updateJournalEntry: (id, patch) =>
          apply((d) => updateJournalEntry(d, id, patch), "edit journal entry"),
        updateInvoiceRecord: (id, patch) =>
          apply(
            (d) => updateInvoiceRecord(d, id, patch),
            (before) => {
              const inv = before.invoices.find((x) => x.id === id);
              return inv ? `edit invoice ${inv.number}` : "edit invoice";
            },
          ),
        reassignCashBank: (input) =>
          apply((d) => reassignCashBank(d, input), "move register line to bank"),
        reassignCashBanks: (lines, bankId) =>
          apply(
            (d) => reassignCashBanks(d, lines, bankId),
            lines.length === 1
              ? "move register line to bank"
              : `move ${lines.length} lines to bank`,
          ),
        setCashRecon: (input) => apply((d) => setCashRecon(d, input), "toggle cleared"),
        purgeClosedThrough: (throughDate) => {
          let summary = { removed: 0, beforeBytes: 0, afterBytes: 0 };
          set((s) => {
            const id = s.activeCompanyId;
            const current = s.companies[id] ?? emptyBooks();
            const result = purgeClosedThrough(current, throughDate);
            summary = {
              removed: result.removed,
              beforeBytes: result.beforeBytes,
              afterBytes: result.afterBytes,
            };
            return {
              companies: { ...s.companies, [id]: sliceData(result.data) },
              ...pushUndo(s, id, current, `pack closed through ${throughDate}`),
            };
          });
          return summary;
        },
        restoreYearArchive: (archive) => {
          set((s) => {
            const id = s.activeCompanyId;
            const current = s.companies[id] ?? emptyBooks();
            const next = restoreClosedYear(current, archive);
            return {
              companies: { ...s.companies, [id]: sliceData(next) },
              ...pushUndo(s, id, current, `restore year through ${archive.through}`),
            };
          });
        },
        closeBooks: (throughDate, packetPrinted, opts) =>
          apply(
            (d) => closeBooks(d, throughDate, packetPrinted, opts),
            `close books through ${throughDate}`,
          ),
        reopenBooks: (reason) => apply((d) => reopenBooks(d, reason), "reopen books"),
        finishRecon: (input) =>
          apply((d) => finishRecon(d, input), `finish recon ${input.statementDate}`),
        finishReconWithAdjustments: (input) =>
          apply((d) => finishReconWithAdjustments(d, input), `finish recon ${input.statementDate}`),
        undoLastRecon: (bankId) =>
          apply(
            (d) => undoLastRecon(d, bankId),
            (before) => {
              const b = before.banks.find((x) => x.id === bankId);
              return `undo recon ${b?.nickname || b?.name || ""}`.trim();
            },
          ),
        postReconAdjustment: (input) => {
          let journalId = "";
          apply((d) => {
            const result = postReconAdjustment(d, input);
            journalId = result.journalId;
            return result.data;
          }, "post recon adjustment");
          return journalId;
        },
        postReconDiscrepancy: (input) => {
          let amount = 0;
          let journalId = "";
          apply((d) => {
            const result = postReconDiscrepancy(d, input);
            amount = result.amount;
            journalId = result.journalId;
            return result.data;
          }, "post recon discrepancy");
          return { amount, journalId };
        },
        mergeCustomers: (keepId, dropId) =>
          apply(
            (d) => mergeCustomers(d, keepId, dropId),
            (before) => {
              const keep = before.customers.find((x) => x.id === keepId)?.name;
              const drop = before.customers.find((x) => x.id === dropId)?.name;
              return `merge customers ${drop || "?"} → ${keep || "?"}`.trim();
            },
          ),
        mergeVendors: (keepId, dropId) =>
          apply(
            (d) => mergeVendors(d, keepId, dropId),
            (before) => {
              const keep = before.vendors.find((x) => x.id === keepId)?.name;
              const drop = before.vendors.find((x) => x.id === dropId)?.name;
              return `merge vendors ${drop || "?"} → ${keep || "?"}`.trim();
            },
          ),
        upsertRecurring: (item) =>
          apply(
            (d) => upsertRecurring(d, item),
            item.id
              ? `edit recurring ${item.name || ""}`.trim()
              : `add recurring ${item.name || ""}`.trim(),
          ),
        removeRecurring: (id) =>
          apply(
            (d) => removeRecurring(d, id),
            (before) => {
              const r = before.recurrences.find((x) => x.id === id);
              return `delete recurring ${r?.name || ""}`.trim();
            },
          ),
        postRecurring: (id) =>
          apply(
            (d) => postRecurring(d, id),
            (before) => {
              const r = before.recurrences.find((x) => x.id === id);
              return `post recurring ${r?.name || ""}`.trim();
            },
          ),
        postDueRecurring: (through) => {
          let posted: Array<{ name: string; date: string }> = [];
          set((s) => {
            const id = s.activeCompanyId;
            const current = s.companies[id] ?? emptyBooks();
            const result = postDueRecurring(current, through);
            posted = result.posted;
            const n = posted.length;
            if (n === 0) return s;
            return {
              companies: { ...s.companies, [id]: sliceData(result.data) },
              ...pushUndo(s, id, current, `post ${n} recurring ${n === 1 ? "item" : "items"}`),
            };
          });
          return posted;
        },
        openRecord: null,
        openTxn: (kind, id) => set({ openRecord: { kind, id } }),
        closeTxn: () => set({ openRecord: null }),
        undo: () => {
          let out: string | null = null;
          set((s) => {
            const stack = s.undoStack ?? [];
            const entry = stack.at(-1);
            if (!entry) return s;
            const id = s.activeCompanyId;
            const current = s.companies[id] ?? emptyBooks();
            const raw = entry as UndoEntry | FinanceData;
            const prev =
              "data" in raw && raw.data && "settings" in raw.data ? raw.data : (raw as FinanceData);
            const label =
              "label" in raw && typeof raw.label === "string" && raw.label ? raw.label : "edit";
            out = label;
            const cap = adaptiveUndoLimit(current);
            const nextUndo = stack.slice(0, -1);
            const nextRedo = [...(s.redoStack ?? []), { data: snapshot(current), label }].slice(
              -cap,
            );
            const restored = sliceData(prev);
            const preservedBackup = current.settings.lastBackupExportedAt;
            return {
              companies: {
                ...s.companies,
                [id]: preservedBackup
                  ? {
                      ...restored,
                      settings: { ...restored.settings, lastBackupExportedAt: preservedBackup },
                    }
                  : restored,
              },
              undoStack: nextUndo,
              redoStack: nextRedo,
              undoByCompany: { ...(s.undoByCompany ?? {}), [id]: nextUndo },
              redoByCompany: { ...(s.redoByCompany ?? {}), [id]: nextRedo },
              openRecord: null,
            };
          });
          return out;
        },
        redo: () => {
          let out: string | null = null;
          set((s) => {
            const stack = s.redoStack ?? [];
            const entry = stack.at(-1);
            if (!entry) return s;
            const id = s.activeCompanyId;
            const current = s.companies[id] ?? emptyBooks();
            const raw = entry as UndoEntry | FinanceData;
            const next =
              "data" in raw && raw.data && "settings" in raw.data ? raw.data : (raw as FinanceData);
            const label =
              "label" in raw && typeof raw.label === "string" && raw.label ? raw.label : "edit";
            out = label;
            const cap = adaptiveUndoLimit(current);
            const nextRedo = stack.slice(0, -1);
            const nextUndo = [...(s.undoStack ?? []), { data: snapshot(current), label }].slice(
              -cap,
            );
            return {
              companies: { ...s.companies, [id]: sliceData(next) },
              redoStack: nextRedo,
              undoStack: nextUndo,
              undoByCompany: { ...(s.undoByCompany ?? {}), [id]: nextUndo },
              redoByCompany: { ...(s.redoByCompany ?? {}), [id]: nextRedo },
              openRecord: null,
            };
          });
          return out;
        },
      };
    },
    {
      name: "prowtege-v1",
      version: 14,
      storage: createDebouncedPersistStorage(booksStorage, 350, {
        onError: () => {
          toast.error("Could not save changes to local storage — export a backup file.");
        },
      }),
      skipHydration: true,
      migrate: (persisted, version) => migrateBooks(persisted, version),
      partialize: (state) => ({
        companies: state.companies,
        companyOrder: state.companyOrder,
        activeCompanyId: state.activeCompanyId,
      }),
    },
  ),
);

function syncMoneyFormatFromData(data: FinanceData) {
  setMoneyFormatPrefs({
    useThousandSeparators: data.settings.useThousandSeparators !== false,
    decimalPlaces: data.settings.decimalPlaces ?? 2,
  });
  setDateFormatPref(parseDateFormat(data.settings.dateFormat));
}

export function getActiveBooks(): FinanceData {
  const s = useFinanceStore.getState();
  return s.companies[s.activeCompanyId] ?? EMPTY_BOOKS;
}

export function useFinanceData(): FinanceData {
  return useFinanceStore((s) => s.companies[s.activeCompanyId] ?? EMPTY_BOOKS);
}

export function useMoneyFormatPrefs() {
  return useFinanceStore(
    useShallow((s) => {
      const set = (s.companies[s.activeCompanyId] ?? EMPTY_BOOKS).settings;
      return {
        useThousandSeparators: set.useThousandSeparators !== false,
        decimalPlaces: set.decimalPlaces ?? 2,
      };
    }),
  );
}

if (typeof window !== "undefined") {
  syncMoneyFormatFromData(getActiveBooks());
  useFinanceStore.subscribe((s) => {
    const data = s.companies[s.activeCompanyId];
    if (data) syncMoneyFormatFromData(data);
  });
}

let boot: Promise<void> | null = null;

/** Rehydrate IndexedDB once, then seed Pacific Harbor if this browser has no file yet. */
export function bootBooks(): Promise<void> {
  if (!boot) {
    let rehydrateFailed = false;
    boot = Promise.resolve(useFinanceStore.persist.rehydrate())
      .catch((err) => {
        rehydrateFailed = true;
        const msg = err instanceof Error ? err.message : "Could not read local books";
        usePersistStatus.getState().setError(msg);
      })
      .then(async () => {
        if (!isPersistenceBlocked() && !rehydrateFailed) {
          try {
            await useFinanceStore.getState().ensureBooks();
          } catch (err) {
            rehydrateFailed = true;
            const msg = err instanceof Error ? err.message : "Could not initialize sample books";
            usePersistStatus.getState().setError(msg);
          }
        }
      })
      .finally(() => {
        useFinanceStore.getState().hydrate();
        const s = useFinanceStore.getState();
        syncMoneyFormatFromData(s.companies[s.activeCompanyId] ?? EMPTY_BOOKS);
        const pendingNow = hasPendingPersistence();
        const blocked = isPersistenceBlocked() || rehydrateFailed;
        usePersistStatus.setState((ps) => ({
          phase:
            blocked || ps.errorMessage
              ? "error"
              : pendingNow
                ? ps.savePending && ps.saveLabel.toLowerCase().includes("saving")
                  ? "saving"
                  : "pending"
                : ps.lastSavedAt
                  ? "saved"
                  : "idle",
          busyLabel: "",
          busySince: null,
          progress: null,
          saveLabel: pendingNow ? ps.saveLabel || "Saving initial books…" : "",
          savePending: pendingNow,
        }));
        if (blocked) {
          toast.error("Could not read local database — auto-save is paused to protect your books.");
        }
        if (!blocked && Object.keys(s.companies).length > 0) {
          void writeLocalBackups(s.companies);
        }
        watchPersistentStorage();
      });
  }
  return boot;
}

if (typeof window !== "undefined") {
  void bootBooks();
}
