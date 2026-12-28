export type ReconStatus = "pending" | "cleared" | "reconciled";

export const RECON_STATUSES: ReconStatus[] = ["pending", "cleared", "reconciled"];

export function parseRecon(raw: unknown, fallback: ReconStatus = "pending"): ReconStatus {
  if (raw === "pending" || raw === "cleared" || raw === "reconciled") return raw;
  return fallback;
}

export function nextRecon(current: ReconStatus): ReconStatus {
  if (current === "pending") return "cleared";
  if (current === "cleared") return "reconciled";
  return "pending";
}

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";

export type CheckStatus = "pending" | "cleared" | "voided" | "bounced";

export type InvoiceStatus = "draft" | "sent" | "partial" | "paid" | "void";

export type BillStatus = "open" | "partial" | "paid" | "void";

export type ReceiptKind = "cash-sale" | "payment" | "safekeep";

export type ReceiptMethod = "cash" | "check" | "card" | "echeck" | "other";

export type ReceiptStatus = "posted" | "held" | "void";

export type JournalSource =
  | "opening"
  | "check"
  | "invoice"
  | "payment"
  | "deposit"
  | "expense"
  | "transfer"
  | "reversal"
  | "manual"
  | "receipt"
  | "bill"
  | "bill-payment"
  | "credit-note"
  | "vendor-credit"
  | "close"
  | "condensed";

export type OpenKind =
  "invoice" | "bill" | "receipt" | "check" | "customer" | "vendor" | "bank" | "journal";

export interface OpenTarget {
  kind: OpenKind;
  id: string;
}

export const REGISTER_COLS = [
  { id: "date", label: "Date" },
  { id: "type", label: "Type" },
  { id: "number", label: "No." },
  { id: "payee", label: "Payee" },
  { id: "memo", label: "Memo" },
  { id: "bank", label: "Bank" },
  { id: "payment", label: "Payment" },
  { id: "deposit", label: "Deposit" },
  { id: "balance", label: "Balance" },
  { id: "status", label: "Status" },
] as const;

export type RegisterColId = (typeof REGISTER_COLS)[number]["id"];

export type RegisterCols = Record<RegisterColId, boolean>;

export const DEFAULT_REGISTER_COLS: RegisterCols = {
  date: true,
  type: true,
  number: true,
  payee: true,
  memo: true,
  bank: true,
  payment: true,
  deposit: true,
  balance: true,
  status: true,
};

export const REGISTER_COL_CLASS: Record<RegisterColId, string> = {
  date: "col-date",
  type: "col-type",
  number: "col-num",
  payee: "col-payee",
  memo: "col-memo",
  bank: "col-bank",
  payment: "col-money col-payment",
  deposit: "col-money col-deposit",
  balance: "col-money col-balance",
  status: "col-status",
};

export function normalizeRegisterCols(raw: unknown): RegisterCols {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const next = { ...DEFAULT_REGISTER_COLS };
  for (const col of REGISTER_COLS) {
    const value = src[col.id];
    if (typeof value === "boolean") next[col.id] = value;
  }
  if (!REGISTER_COLS.some((col) => next[col.id])) return { ...DEFAULT_REGISTER_COLS };
  return next;
}

export function toggleRegisterCol(cols: RegisterCols, id: RegisterColId): RegisterCols {
  const next = { ...cols, [id]: !cols[id] };
  if (!REGISTER_COLS.some((col) => next[col.id])) return cols;
  return next;
}

export const FORECAST_DAY_OPTIONS = [30, 60, 90, 180] as const;
export type ForecastDays = (typeof FORECAST_DAY_OPTIONS)[number];

export function parseForecastDays(raw: unknown): ForecastDays {
  const n = Number(raw);
  return n === 30 || n === 60 || n === 90 || n === 180 ? n : 90;
}

export interface Settings {
  companyName: string;
  companyAddress: string;
  companyPhone: string;
  companyEmail: string;
  /** Optional business tax registration number (TIN / EIN / ABN / VAT / UEN) printed on invoices. */
  companyTaxId?: string;
  /** Optional bank account or remittance instructions printed at the bottom of invoices. */
  paymentInstructions?: string;
  /** ISO timestamp of the last manual JSON backup export (for gentle stale-backup reminders). */
  lastBackupExportedAt?: string;
  currency: string;
  fiscalYearStart: number;
  taxEnabled: boolean;
  defaultTaxRate: number;
  dragDropEnabled: boolean;
  registerFontSize: number;
  registerColumns: RegisterCols;
  /** ISO date. Dates on or before this cannot be posted or edited. Empty = open. */
  closedThrough: string;
  /** Explicit override in Options allowing edits inside closedThrough (audited). */
  allowEditClosedPeriods?: boolean;
  /** Group thousands in amounts (9,825,076.00). Default on. */
  useThousandSeparators: boolean;
  /** Fraction digits for money display (0–4). Default 2. */
  decimalPlaces: number;
  /** List/print date display. Typed dates stay MM/DD/YYYY. Default MDY. */
  dateFormat: "MDY" | "DMY" | "LONG";
  /**
   * Regional modules (Settings → Tax & payroll modules).
   * PH defaults on for PHP / Pacific Harbor; other packs follow currency / VAT hints.
   * Toggling off hides UI — does not delete data.
   */
  /** Philippines SSS / PhilHealth / Pag-IBIG / TRAIN withholdings. */
  modulePhPayroll: boolean;
  /** 13th-month estimate & CSV (standalone or with PH payroll). */
  modulePh13thMonth: boolean;
  /** BIR-style exports: 1601-C / WHT CSV, VAT summary CSV. */
  modulePhBirExports: boolean;
  /** Extra regional stubs: US / SG / generic VAT / AU / UK / FX. */
  modules: RegionalModules;
  /** Display / convert-to currency when modules.multiCurrency is on. */
  secondaryCurrency: string;
  /** Manual FX rates (units of `to` per 1 `from`). */
  fxRates: FxRate[];
  /** Cash-forecast horizon on Desk and Forecast. 30, 60, 90, or 180. */
  forecastDays: ForecastDays;
}

export interface RegionalModules {
  usPayroll: boolean;
  sgCpf: boolean;
  genericVat: boolean;
  auBas: boolean;
  ukPaye: boolean;
  multiCurrency: boolean;
}

export const DEFAULT_REGIONAL_MODULES: RegionalModules = {
  usPayroll: false,
  sgCpf: false,
  genericVat: false,
  auBas: false,
  ukPaye: false,
  multiCurrency: false,
};

export interface FxRate {
  id: string;
  from: string;
  to: string;
  /** Units of `to` per 1 unit of `from`. */
  rate: number;
  asOf: string;
}

export function normalizeFxRates(raw: unknown): FxRate[] {
  if (!Array.isArray(raw)) return [];
  const out: FxRate[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const from = String(r.from || "")
      .toUpperCase()
      .trim();
    const to = String(r.to || "")
      .toUpperCase()
      .trim();
    const rate = Number(r.rate);
    if (!from || !to || !Number.isFinite(rate) || rate <= 0) continue;
    out.push({
      id: typeof r.id === "string" && r.id ? r.id : `fx_${from}_${to}_${out.length}`,
      from,
      to,
      rate,
      asOf: typeof r.asOf === "string" ? r.asOf : "",
    });
  }
  return out;
}

export interface AuditEvent {
  id: string;
  at: number;
  who: string;
  action: string;
  detail: string;
  old: string;
  new: string;
}

export interface ReconLineRef {
  kind: string;
  sourceId: string;
}

export interface ReconNamedLine {
  date: string;
  party: string;
  number: string;
  amount: number;
  days: number;
  kind: string;
  sourceId: string;
}

export interface ReconStatement {
  id: string;
  bankId: string;
  statementDate: string;
  statementEnding: number;
  beginning: number;
  bookBalance: number;
  clearedIn: number;
  clearedOut: number;
  outstanding: number;
  depositsInTransit: number;
  explained: number;
  finishedAt: number;
  lines: ReconLineRef[];
  outstandingLines: ReconNamedLine[];
  ditLines: ReconNamedLine[];
  adjustmentLines: ReconNamedLine[];
  unclearedAging: { d30: number; d60: number; d90: number; late: number; lateCount: number };
  /** Journal IDs created automatically via finishReconWithAdjustments so Undo last can clean them up cleanly. */
  autoJournalIds?: string[];
}

export interface CloseSnapshot {
  through: string;
  closedAt: number;
  journalId: string;
  packetPrinted: boolean;
  banks: Array<{ bankId: string; nickname: string; balance: number; lastStatementDate: string }>;
  ar: number;
  ap: number;
  tbDebit: number;
  tbCredit: number;
  fiscalYearClosed?: boolean;
  reopenedAt?: number;
  reopenReason?: string;
}

export interface Bank {
  id: string;
  name: string;
  nickname: string;
  accountNumber: string;
  openingBalance: number;
  accountId: string;
  archived: boolean;
  isSafekeeping?: boolean;
  parentBankId?: string;
  lastStatementDate?: string;
  lastStatementEnding?: number;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  bankId?: string;
  system: boolean;
}

export interface Customer {
  id: string;
  name: string;
  contact: string;
  email: string;
  phone: string;
  address: string;
  terms: string;
  notes: string;
  sortOrder: number;
}

export interface Vendor {
  id: string;
  name: string;
  contact: string;
  email: string;
  phone: string;
  address: string;
  terms: string;
  notes: string;
  accountNumber: string;
  sortOrder: number;
}

export interface InvoiceLine {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface InvoicePayment {
  id: string;
  date: string;
  amount: number;
  bankId: string;
  journalId: string;
  kind?: "payment" | "credit-note" | "write-off";
  note?: string;
}

export interface Invoice {
  id: string;
  number: string;
  customerId: string;
  date: string;
  dueDate: string;
  lines: InvoiceLine[];
  taxRate: number;
  status: InvoiceStatus;
  notes: string;
  payments: InvoicePayment[];
  journalId: string;
  createdAt?: number;
}

export interface BillPayment {
  id: string;
  date: string;
  amount: number;
  bankId: string;
  journalId: string;
  recon: ReconStatus;
  kind?: "payment" | "vendor-credit";
  note?: string;
}

export interface Bill {
  id: string;
  number: string;
  vendorId: string;
  date: string;
  dueDate: string;
  amount: number;
  accountId: string;
  status: BillStatus;
  memo: string;
  reference: string;
  payments: BillPayment[];
  journalId: string;
  sortOrder: number;
  createdAt?: number;
  /** Percent. Amount is VAT-inclusive when this is > 0. */
  taxRate: number;
}

export interface CheckRecord {
  id: string;
  bankId: string;
  checkNumber: string;
  payee: string;
  issueDate: string;
  postDate: string;
  amount: number;
  status: CheckStatus;
  recon: ReconStatus;
  memo: string;
  accountId: string;
  journalId: string;
  taxRate?: number;
  vendorId?: string;
  employeeId?: string;
  reversalJournalId?: string;
  createdAt?: number;
}

export interface ReceiptApplication {
  invoiceId: string;
  paymentId: string;
  amount: number;
}

export interface Receipt {
  id: string;
  number: string;
  date: string;
  kind: ReceiptKind;
  method: ReceiptMethod;
  checkNumber: string;
  customerId?: string;
  receivedFrom: string;
  bankId: string;
  lines: InvoiceLine[];
  invoiceId?: string;
  paymentId?: string;
  /** Present when a single payment receipt settles multiple invoices in one deposit. */
  applications?: ReceiptApplication[];
  amount: number;
  taxRate: number;
  status: ReceiptStatus;
  /** Optional check maturity / post-dated date for safekept checks. */
  postDate?: string;
  /** Optional issuing bank name for safekept customer/third-party checks. */
  issuingBank?: string;
  /** Target credit income/liability account when a safekept check is deposited. */
  accountId?: string;
  /** ISO date when a safekept check was deposited into a bank. */
  depositedDate?: string;
  memo: string;
  journalId: string;
  sortOrder: number;
  reversalJournalId?: string;
  recon: ReconStatus;
  createdAt?: number;
}

export interface JournalLine {
  id: string;
  accountId: string;
  debit: number;
  credit: number;
  memo: string;
}

export interface JournalEntry {
  id: string;
  date: string;
  description: string;
  sourceType: JournalSource;
  sourceId?: string;
  vendorId?: string;
  taxRate?: number;
  /** Shared / legacy recon (deposits, expenses, and fallback for transfers). */
  recon: ReconStatus;
  /**
   * Transfer legs: Pending/Cleared/Reconciled per bankId.
   * Absent or incomplete maps are filled from `recon` on normalize.
   */
  reconByBank?: Record<string, ReconStatus>;
  lines: JournalLine[];
  createdAt?: number;
}

/** Per-bank recon for a journal (transfers); falls back to journal.recon. */
export function journalLegRecon(
  journal: Pick<JournalEntry, "recon" | "reconByBank">,
  bankId: string,
): ReconStatus {
  const map = journal.reconByBank;
  if (map && Object.hasOwn(map, bankId)) return parseRecon(map[bankId]);
  return parseRecon(journal.recon);
}

/** True if any transfer leg (or shared recon) is reconciled — blocks edit/delete/reschedule. */
export function journalAnyLegReconciled(
  journal: Pick<JournalEntry, "recon" | "reconByBank">,
): boolean {
  if (parseRecon(journal.recon) === "reconciled") return true;
  const map = journal.reconByBank;
  if (!map) return false;
  return Object.values(map).some((r) => parseRecon(r) === "reconciled");
}

/** True for auto-created employee payroll payee shadows that belong only in Employees/payroll, not Vendor UI. */
export function isEmployeeShadowVendor(v: Pick<Vendor, "notes">): boolean {
  return (v.notes || "").includes("Employee payee (");
}

export interface RecurringItem {
  id: string;
  kind: "check" | "bill";
  name: string;
  vendorId: string;
  amount: number;
  bankId: string;
  accountId: string;
  memo: string;
  dayOfMonth: number;
  nextDate: string;
  active: boolean;
  /** Tax % for recurring bills (defaults to 0 / exempt when omitted). */
  taxRate?: number;
}

export interface BudgetItem {
  id: string;
  name: string;
  kind: "inflow" | "outflow";
  amount: number;
  cadence: "monthly";
  startMonth: string;
  accountId?: string;
}

export type PayType = "salary" | "hourly";
export type PayPeriod = "weekly" | "biweekly" | "semimonthly" | "monthly";
export type PayrollRegime = "ph" | "us" | "uk" | "au" | "sg" | "none";

export interface StatutoryToggles {
  phSss: boolean;
  phPhilhealth: boolean;
  phPagibig: boolean;
  phBir: boolean;
  usFit: boolean;
  usSs: boolean;
  usMedicare: boolean;
  ukPaye: boolean;
  ukNiEe: boolean;
  ukNiEr: boolean;
  auPayg: boolean;
  auMedicare: boolean;
  auSuper: boolean;
  sgCpfEe: boolean;
  sgCpfEr: boolean;
}

export const ALL_STATUTORY_ON: StatutoryToggles = {
  phSss: true,
  phPhilhealth: true,
  phPagibig: true,
  phBir: true,
  usFit: true,
  usSs: true,
  usMedicare: true,
  ukPaye: true,
  ukNiEe: true,
  ukNiEr: true,
  auPayg: true,
  auMedicare: true,
  auSuper: true,
  sgCpfEe: true,
  sgCpfEr: true,
};

export const ALL_STATUTORY_OFF: StatutoryToggles = {
  phSss: false,
  phPhilhealth: false,
  phPagibig: false,
  phBir: false,
  usFit: false,
  usSs: false,
  usMedicare: false,
  ukPaye: false,
  ukNiEe: false,
  ukNiEr: false,
  auPayg: false,
  auMedicare: false,
  auSuper: false,
  sgCpfEe: false,
  sgCpfEr: false,
};

export function resolveStatutoryToggles(
  employee?: Pick<Employee, "statutory" | "statutoryItems"> | null,
  override?: Partial<StatutoryToggles>,
): StatutoryToggles {
  const base = employee?.statutory === false ? ALL_STATUTORY_OFF : ALL_STATUTORY_ON;
  return {
    ...base,
    ...(employee?.statutoryItems ?? {}),
    ...(override ?? {}),
  };
}

export const REGIME_TOGGLE_KEYS: Record<
  Exclude<PayrollRegime, "none">,
  Array<keyof StatutoryToggles>
> = {
  ph: ["phSss", "phPhilhealth", "phPagibig", "phBir"],
  us: ["usFit", "usSs", "usMedicare"],
  uk: ["ukPaye", "ukNiEe", "ukNiEr"],
  au: ["auPayg", "auMedicare", "auSuper"],
  sg: ["sgCpfEe", "sgCpfEr"],
};

export function hasAnyStatutoryForRegime(
  regime: PayrollRegime,
  toggles: StatutoryToggles,
): boolean {
  if (regime === "none") return false;
  return REGIME_TOGGLE_KEYS[regime].some((k) => toggles[k]);
}

export interface Employee {
  id: string;
  name: string;
  title: string;
  email: string;
  phone: string;
  payType: PayType;
  /** Cents: monthly salary or hourly rate */
  rate: number;
  bankId: string;
  hireDate: string;
  /** How often this person is paid. Used by Pay all active. */
  payPeriod: PayPeriod;
  /** Master statutory toggle (used when per-item `statutoryItems` is omitted). */
  statutory: boolean;
  /** Fine-grained per-contribution / tax toggles across PH / US / UK / AU / SG. */
  statutoryItems?: StatutoryToggles;
  active: boolean;
  notes: string;
  sortOrder: number;
}

export const EMPTY_EMPLOYEE: Omit<Employee, "id"> = {
  name: "",
  title: "",
  email: "",
  phone: "",
  payType: "salary",
  rate: 0,
  bankId: "",
  hireDate: "",
  payPeriod: "monthly",
  statutory: true,
  statutoryItems: { ...ALL_STATUTORY_ON },
  active: true,
  notes: "",
  sortOrder: 0,
};

export interface FinanceData {
  settings: Settings;
  banks: Bank[];
  accounts: Account[];
  customers: Customer[];
  vendors: Vendor[];
  employees: Employee[];
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  checks: CheckRecord[];
  journals: JournalEntry[];
  budgetItems: BudgetItem[];
  recurrences: RecurringItem[];
  reconHistory: ReconStatement[];
  closeHistory: CloseSnapshot[];
  audit: AuditEvent[];
  /** Passbook / register line order keyed by CashLine.id (check:…, receipt:…, …). */
  registerOrder: Record<string, number>;
  nextNumbers: {
    invoice: number;
    check: Record<string, number>;
    receipt: number;
    bill: number;
  };
}

export const CURRENCIES: Array<{ code: string; label: string }> = [
  { code: "PHP", label: "Philippine peso" },
  { code: "USD", label: "US dollar" },
  { code: "EUR", label: "Euro" },
  { code: "SGD", label: "Singapore dollar" },
  { code: "JPY", label: "Japanese yen" },
  { code: "GBP", label: "Pound sterling" },
  { code: "AUD", label: "Australian dollar" },
  { code: "CAD", label: "Canadian dollar" },
  { code: "HKD", label: "Hong Kong dollar" },
  { code: "CNY", label: "Chinese yuan" },
];

/**
 * Sensible default tax rates by country for Options → Currency and tax.
 * Rates are common published standards / placeholders — not legal advice.
 * Confirm current rates and local rules with a tax professional.
 */
export interface CountryTaxPack {
  id: string;
  country: string;
  /** Suggested home currency; empty means leave currency alone. */
  currency: string;
  taxEnabled: boolean;
  defaultTaxRate: number;
  /** Short rate label shown in the picker, e.g. "VAT 12%". */
  taxLabel: string;
  note: string;
}

export const COUNTRY_TAX_PACKS: CountryTaxPack[] = [
  {
    id: "PH",
    country: "Philippines",
    currency: "PHP",
    taxEnabled: true,
    defaultTaxRate: 12,
    taxLabel: "VAT 12%",
    note: "Common Philippine VAT rate on taxable sales. Confirm exemptions and current BIR rules with your accountant.",
  },
  {
    id: "US",
    country: "United States",
    currency: "USD",
    taxEnabled: true,
    defaultTaxRate: 0,
    taxLabel: "Sales tax (set local %)",
    note: "US sales tax is state/local. Starts at 0% — enter your combined rate. Not a filing recommendation.",
  },
  {
    id: "US7",
    country: "United States (placeholder ~7%)",
    currency: "USD",
    taxEnabled: true,
    defaultTaxRate: 7,
    taxLabel: "~7% placeholder",
    note: "Rough placeholder only — real combined rates vary widely by ZIP. Replace with your locality’s rate.",
  },
  {
    id: "SG",
    country: "Singapore",
    currency: "SGD",
    taxEnabled: true,
    defaultTaxRate: 9,
    taxLabel: "GST 9%",
    note: "Singapore GST standard rate in recent years. Verify the current IRAS rate before filing.",
  },
  {
    id: "AU",
    country: "Australia",
    currency: "AUD",
    taxEnabled: true,
    defaultTaxRate: 10,
    taxLabel: "GST 10%",
    note: "Australian GST is commonly 10%. Confirm ATO treatment for your supplies.",
  },
  {
    id: "GB",
    country: "United Kingdom",
    currency: "GBP",
    taxEnabled: true,
    defaultTaxRate: 20,
    taxLabel: "VAT 20%",
    note: "UK standard VAT is commonly 20%; reduced rates exist. Confirm with HMRC guidance.",
  },
  {
    id: "EU20",
    country: "Eurozone (typical VAT)",
    currency: "EUR",
    taxEnabled: true,
    defaultTaxRate: 20,
    taxLabel: "VAT ~20%",
    note: "Many EU members use a ~20% standard VAT; rates differ by country. Pick your member state’s rate.",
  },
  {
    id: "JP",
    country: "Japan",
    currency: "JPY",
    taxEnabled: true,
    defaultTaxRate: 10,
    taxLabel: "Consumption tax 10%",
    note: "Japan’s standard consumption tax is commonly 10% (reduced rate on some food). Confirm locally.",
  },
  {
    id: "CA",
    country: "Canada",
    currency: "CAD",
    taxEnabled: true,
    defaultTaxRate: 5,
    taxLabel: "GST 5%",
    note: "Federal GST is 5%; provinces may add PST or use HST. Enter the rate you charge.",
  },
  {
    id: "HK",
    country: "Hong Kong",
    currency: "HKD",
    taxEnabled: false,
    defaultTaxRate: 0,
    taxLabel: "No GST/VAT",
    note: "Hong Kong generally has no VAT/GST on goods and services. Turns sales tax off.",
  },
  {
    id: "CN",
    country: "China",
    currency: "CNY",
    taxEnabled: true,
    defaultTaxRate: 13,
    taxLabel: "VAT ~13%",
    note: "Mainland China standard VAT is often 13%; reduced rates apply to some goods. Confirm current rules.",
  },
  {
    id: "NONE",
    country: "No default tax",
    currency: "",
    taxEnabled: false,
    defaultTaxRate: 0,
    taxLabel: "Tax off",
    note: "Disables sales tax on invoices. Currency is never changed by this pack.",
  },
];

export function countryTaxPackForCurrency(code: string): CountryTaxPack | undefined {
  return COUNTRY_TAX_PACKS.find((p) => p.currency === code && p.id !== "US7" && p.id !== "NONE");
}

export const EMPTY_CUSTOMER: Omit<Customer, "id"> = {
  name: "",
  contact: "",
  email: "",
  phone: "",
  address: "",
  terms: "Net 30",
  notes: "",
  sortOrder: 0,
};

export const EMPTY_VENDOR: Omit<Vendor, "id"> = {
  name: "",
  contact: "",
  email: "",
  phone: "",
  address: "",
  terms: "Net 30",
  notes: "",
  accountNumber: "",
  sortOrder: 0,
};

export const DEFAULT_SETTINGS: Settings = {
  companyName: "Your Company",
  companyAddress: "",
  companyPhone: "",
  companyEmail: "",
  companyTaxId: "",
  paymentInstructions: "",
  lastBackupExportedAt: "",
  currency: "PHP",
  fiscalYearStart: 1,
  taxEnabled: false,
  defaultTaxRate: 12,
  dragDropEnabled: false,
  registerFontSize: 12,
  registerColumns: DEFAULT_REGISTER_COLS,
  closedThrough: "",
  allowEditClosedPeriods: false,
  useThousandSeparators: true,
  decimalPlaces: 2,
  dateFormat: "MDY",
  // PHP home currency → PH modules on by default (global companies turn them off in Settings).
  modulePhPayroll: true,
  modulePh13thMonth: true,
  modulePhBirExports: true,
  modules: { ...DEFAULT_REGIONAL_MODULES },
  secondaryCurrency: "",
  fxRates: [],
  forecastDays: 90,
};

/** Infer PH regional modules for legacy books that lack the flags. */
export function defaultPhModulesOn(settings: { currency?: string; companyName?: string }): boolean {
  const cur = (settings.currency || "").toUpperCase();
  if (cur === "PHP") return true;
  const name = (settings.companyName || "").toLowerCase();
  // Pacific Harbor sample and common PH locale hints
  if (name.includes("pacific harbor")) return true;
  if (name.includes("philippines") || name.endsWith(".ph")) return true;
  return false;
}

export function inferExtraModules(settings: {
  currency?: string;
  taxEnabled?: boolean;
}): RegionalModules {
  const cur = (settings.currency || "").toUpperCase();
  return {
    usPayroll: cur === "USD",
    sgCpf: cur === "SGD",
    genericVat: settings.taxEnabled === true,
    auBas: cur === "AUD",
    ukPaye: cur === "GBP",
    multiCurrency: false,
  };
}

function rawModulesBag(raw?: Record<string, unknown>): Record<string, unknown> {
  const bag = raw?.modules;
  return bag && typeof bag === "object" && !Array.isArray(bag)
    ? (bag as Record<string, unknown>)
    : {};
}

function extraFlag(
  rawModules: Record<string, unknown>,
  src: Record<string, unknown>,
  key: keyof RegionalModules,
  flatKey: string,
  infer: boolean,
): boolean {
  if (typeof rawModules[key] === "boolean") return rawModules[key];
  if (typeof src[flatKey] === "boolean") return Boolean(src[flatKey]);
  return infer;
}

export function normalizeRegionalModules(
  merged: Partial<Settings> & Record<string, unknown>,
  /** Pre-default raw settings — used so DEFAULT_SETTINGS module flags do not override currency inference. */
  raw?: Record<string, unknown>,
): Pick<
  Settings,
  | "modulePhPayroll"
  | "modulePh13thMonth"
  | "modulePhBirExports"
  | "modules"
  | "secondaryCurrency"
  | "fxRates"
> {
  const inferPh = defaultPhModulesOn(merged);
  const inferExtra = inferExtraModules(merged);
  const src = raw ?? merged;
  const rawModules = rawModulesBag(src);
  const flag = (key: "modulePhPayroll" | "modulePh13thMonth" | "modulePhBirExports") =>
    typeof src[key] === "boolean" ? Boolean(src[key]) : inferPh;
  const secondary =
    typeof src.secondaryCurrency === "string"
      ? src.secondaryCurrency.toUpperCase()
      : merged.secondaryCurrency || "";
  return {
    modulePhPayroll: flag("modulePhPayroll"),
    modulePh13thMonth: flag("modulePh13thMonth"),
    modulePhBirExports: flag("modulePhBirExports"),
    modules: {
      usPayroll: extraFlag(rawModules, src, "usPayroll", "moduleUsPayroll", inferExtra.usPayroll),
      sgCpf: extraFlag(rawModules, src, "sgCpf", "moduleSgCpf", inferExtra.sgCpf),
      genericVat: extraFlag(
        rawModules,
        src,
        "genericVat",
        "moduleGenericVat",
        inferExtra.genericVat,
      ),
      auBas: extraFlag(rawModules, src, "auBas", "moduleAuBas", inferExtra.auBas),
      ukPaye: extraFlag(rawModules, src, "ukPaye", "moduleUkPaye", inferExtra.ukPaye),
      multiCurrency: extraFlag(
        rawModules,
        src,
        "multiCurrency",
        "moduleMultiCurrency",
        inferExtra.multiCurrency,
      ),
    },
    secondaryCurrency: secondary,
    fxRates: normalizeFxRates(src.fxRates ?? merged.fxRates),
  };
}

export type AllRegionalModules = RegionalModules & {
  phPayroll: boolean;
  ph13thMonth: boolean;
  phBirExports: boolean;
};

export function modulesOf(settings: Settings): AllRegionalModules {
  return {
    phPayroll: settings.modulePhPayroll,
    ph13thMonth: settings.modulePh13thMonth,
    phBirExports: settings.modulePhBirExports,
    ...(settings.modules ?? DEFAULT_REGIONAL_MODULES),
  };
}

export function withModule(
  settings: Settings,
  key: keyof RegionalModules,
  value: boolean,
): Pick<Settings, "modules"> {
  return { modules: { ...settings.modules, [key]: value } };
}

/** Region-exclusive flags when applying a country tax pack (`multiCurrency` is orthogonal). */
export type CountryPackModulePatch = {
  modulePhPayroll: boolean;
  modulePh13thMonth: boolean;
  modulePhBirExports: boolean;
  usPayroll: boolean;
  sgCpf: boolean;
  genericVat: boolean;
  auBas: boolean;
  ukPaye: boolean;
};

const PACK_MODULES_OFF: CountryPackModulePatch = {
  modulePhPayroll: false,
  modulePh13thMonth: false,
  modulePhBirExports: false,
  usPayroll: false,
  sgCpf: false,
  genericVat: false,
  auBas: false,
  ukPaye: false,
};

/**
 * Country pack → exclusive regional module flags.
 * Applying a pack turns that pack’s modules **on** and turns **off** other region packs
 * (PH payroll/13th/BIR, US, SG, AU, UK). `multiCurrency` is never changed here.
 * `genericVat` is intentional for VAT/GST packs (PH/SG/AU/UK/EU/JP/CA/CN); off for US sales-tax and HK/NONE.
 */
export function modulesEnabledByPack(packId: string): CountryPackModulePatch {
  switch (packId) {
    case "PH":
      return {
        ...PACK_MODULES_OFF,
        modulePhPayroll: true,
        modulePh13thMonth: true,
        modulePhBirExports: true,
        genericVat: true,
      };
    case "US":
    case "US7":
      return { ...PACK_MODULES_OFF, usPayroll: true };
    case "SG":
      return { ...PACK_MODULES_OFF, sgCpf: true, genericVat: true };
    case "AU":
      return { ...PACK_MODULES_OFF, auBas: true, genericVat: true };
    case "GB":
      return { ...PACK_MODULES_OFF, ukPaye: true, genericVat: true };
    case "EU20":
    case "JP":
    case "CA":
    case "CN":
      return { ...PACK_MODULES_OFF, genericVat: true };
    case "HK":
    case "NONE":
      return { ...PACK_MODULES_OFF };
    default:
      return { ...PACK_MODULES_OFF };
  }
}

/** Merge exclusive pack flags onto settings; preserves `multiCurrency` and FX. */
export function settingsPatchForCountryPack(
  settings: Settings,
  packId: string,
): Pick<Settings, "modulePhPayroll" | "modulePh13thMonth" | "modulePhBirExports" | "modules"> {
  const pack = modulesEnabledByPack(packId);
  return {
    modulePhPayroll: pack.modulePhPayroll,
    modulePh13thMonth: pack.modulePh13thMonth,
    modulePhBirExports: pack.modulePhBirExports,
    modules: {
      ...settings.modules,
      usPayroll: pack.usPayroll,
      sgCpf: pack.sgCpf,
      genericVat: pack.genericVat,
      auBas: pack.auBas,
      ukPaye: pack.ukPaye,
    },
  };
}

/** Account codes created only when PH payroll module is on (never deleted when toggled off). */
export const PH_PAYROLL_ACCOUNT_CODES = ["2211", "2212", "2213", "2214", "5310"] as const;
