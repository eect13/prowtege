import type { Account, FinanceData } from "./types";
import { DEFAULT_SETTINGS, PH_PAYROLL_ACCOUNT_CODES } from "./types";

export const SEED_IDS = {
  bdo: "bank-bdo",
  bdoSk: "bank-bdo-sk",
  ub: "bank-ub",
  ubSk: "bank-ub-sk",
  pnb: "bank-pnb",
  pnbSk: "bank-pnb-sk",
  rcbc: "bank-rcbc",
  rcbcSk: "bank-rcbc-sk",
  bpi: "bank-bpi",
  bpiSk: "bank-bpi-sk",

  cashBdo: "acct-1000",
  cashBdoSk: "acct-1005",
  cashUb: "acct-1010",
  cashUbSk: "acct-1015",
  cashPnb: "acct-1020",
  cashPnbSk: "acct-1025",
  cashRcbc: "acct-1030",
  cashRcbcSk: "acct-1035",
  cashBpi: "acct-1040",
  cashBpiSk: "acct-1045",

  ar: "acct-1200",
  inputVat: "acct-1300",
  ap: "acct-2000",
  outputVat: "acct-2200",
  otherWht: "acct-2210",
  sssPay: "acct-2211",
  phicPay: "acct-2212",
  hdmfPay: "acct-2213",
  birWht: "acct-2214",
  equity: "acct-3000",
  retained: "acct-3100",
  sales: "acct-4000",
  opex: "acct-5000",
  rent: "acct-5200",
  payroll: "acct-5300",
  employerContrib: "acct-5310",
  utilities: "acct-5400",
  fees: "acct-5500",
  misc: "acct-5900",
} as const;

export const SYSTEM_ACCOUNTS: Account[] = [
  {
    id: SEED_IDS.cashBdo,
    code: "1000",
    name: "Cash — BDO",
    type: "asset",
    bankId: SEED_IDS.bdo,
    system: true,
  },
  {
    id: SEED_IDS.cashBdoSk,
    code: "1005",
    name: "Cash — BDO-SK (Safekeeping)",
    type: "asset",
    bankId: SEED_IDS.bdoSk,
    system: true,
  },
  {
    id: SEED_IDS.cashUb,
    code: "1010",
    name: "Cash — UB",
    type: "asset",
    bankId: SEED_IDS.ub,
    system: true,
  },
  {
    id: SEED_IDS.cashUbSk,
    code: "1015",
    name: "Cash — UB-SK (Safekeeping)",
    type: "asset",
    bankId: SEED_IDS.ubSk,
    system: true,
  },
  {
    id: SEED_IDS.cashPnb,
    code: "1020",
    name: "Cash — PNB",
    type: "asset",
    bankId: SEED_IDS.pnb,
    system: true,
  },
  {
    id: SEED_IDS.cashPnbSk,
    code: "1025",
    name: "Cash — PNB-SK (Safekeeping)",
    type: "asset",
    bankId: SEED_IDS.pnbSk,
    system: true,
  },
  {
    id: SEED_IDS.cashRcbc,
    code: "1030",
    name: "Cash — RCBC",
    type: "asset",
    bankId: SEED_IDS.rcbc,
    system: true,
  },
  {
    id: SEED_IDS.cashRcbcSk,
    code: "1035",
    name: "Cash — RCBC-SK (Safekeeping)",
    type: "asset",
    bankId: SEED_IDS.rcbcSk,
    system: true,
  },
  {
    id: SEED_IDS.cashBpi,
    code: "1040",
    name: "Cash — BPI",
    type: "asset",
    bankId: SEED_IDS.bpi,
    system: true,
  },
  {
    id: SEED_IDS.cashBpiSk,
    code: "1045",
    name: "Cash — BPI-SK (Safekeeping)",
    type: "asset",
    bankId: SEED_IDS.bpiSk,
    system: true,
  },
  { id: SEED_IDS.ar, code: "1200", name: "Accounts Receivable", type: "asset", system: true },
  {
    id: SEED_IDS.inputVat,
    code: "1300",
    name: "Input VAT Receivable",
    type: "asset",
    system: true,
  },
  { id: SEED_IDS.ap, code: "2000", name: "Accounts Payable", type: "liability", system: true },
  {
    id: SEED_IDS.outputVat,
    code: "2200",
    name: "Output VAT Payable",
    type: "liability",
    system: true,
  },
  {
    id: SEED_IDS.otherWht,
    code: "2210",
    name: "Payroll Withholdings",
    type: "liability",
    system: true,
  },
  { id: SEED_IDS.sssPay, code: "2211", name: "SSS Payable", type: "liability", system: true },
  {
    id: SEED_IDS.phicPay,
    code: "2212",
    name: "PhilHealth Payable",
    type: "liability",
    system: true,
  },
  { id: SEED_IDS.hdmfPay, code: "2213", name: "Pag-IBIG Payable", type: "liability", system: true },
  {
    id: SEED_IDS.birWht,
    code: "2214",
    name: "Withholding Tax Payable",
    type: "liability",
    system: true,
  },
  {
    id: SEED_IDS.equity,
    code: "3000",
    name: "Opening Balance Equity",
    type: "equity",
    system: true,
  },
  { id: SEED_IDS.retained, code: "3100", name: "Retained Earnings", type: "equity", system: true },
  {
    id: SEED_IDS.sales,
    code: "4000",
    name: "Sales & Service Income",
    type: "income",
    system: true,
  },
  { id: SEED_IDS.opex, code: "5000", name: "Operating Expenses", type: "expense", system: true },
  { id: SEED_IDS.rent, code: "5200", name: "Rent", type: "expense", system: true },
  { id: SEED_IDS.payroll, code: "5300", name: "Payroll", type: "expense", system: true },
  {
    id: SEED_IDS.employerContrib,
    code: "5310",
    name: "Employer contributions",
    type: "expense",
    system: true,
  },
  { id: SEED_IDS.utilities, code: "5400", name: "Utilities", type: "expense", system: true },
  { id: SEED_IDS.fees, code: "5500", name: "Professional Fees", type: "expense", system: true },
  { id: SEED_IDS.misc, code: "5900", name: "Miscellaneous", type: "expense", system: true },
];

export const SAMPLE_COMPANY_ID = "co-pacific-harbor";

/** v5.8.7+ realistic 5-year Philippine Pacific Harbor thresholds (5 PH banks + 5 -SK, 100 customers, 50 vendors, 30 staff, reconciled & closed through Nov 2026 with live Dec 2026 activity). */
export function isOutdatedPacificHarborSample(data: {
  customers: unknown[];
  vendors: unknown[];
  employees: unknown[];
  invoices: unknown[];
  bills: unknown[];
  receipts: unknown[];
  checks: unknown[];
  settings?: { closedThrough?: string };
  banks?: Array<{ id?: string; isSafekeeping?: boolean }>;
  journals?: Array<{ date?: string }>;
  closeHistory?: unknown[];
  budgetItems?: Array<{ id?: string; amount?: number }>;
  recurrences?: Array<{ id?: string; nextDate?: string }>;
}): boolean {
  const docs = data.invoices.length + data.bills.length + data.receipts.length + data.checks.length;
  const legacySafe = (data.banks ?? []).some((b) => b.id === "bank-safe");
  const skCount = data.banks ? data.banks.filter((b) => Boolean(b.isSafekeeping)).length : 5;
  const hasFiveYearSpan = data.journals
    ? data.journals.some((j) => typeof j.date === "string" && j.date <= "2022-06-01")
    : true;
  const closeCount = data.closeHistory ? data.closeHistory.length : 15;
  const staleClose = data.settings ? (data.settings.closedThrough ?? "") < "2026-11-30" : false;
  return (
    data.customers.length < 95 ||
    data.vendors.length < 48 ||
    data.employees.length < 28 ||
    docs < 2000 ||
    legacySafe ||
    skCount < 5 ||
    !hasFiveYearSpan ||
    closeCount < 15 ||
    staleClose
  );
}

export function emptyBooks(companyName?: string): FinanceData {
  const phCodes = new Set<string>(PH_PAYROLL_ACCOUNT_CODES);
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      ...(companyName ? { companyName } : {}),
      registerColumns: { ...DEFAULT_SETTINGS.registerColumns },
      modules: { ...DEFAULT_SETTINGS.modules },
      fxRates: [],
    },
    banks: [],
    accounts: SYSTEM_ACCOUNTS.filter(
      (a) => !a.bankId && (DEFAULT_SETTINGS.modulePhPayroll || !phCodes.has(a.code)),
    ).map((a) => ({ ...a })),
    customers: [],
    vendors: [],
    employees: [],
    invoices: [],
    bills: [],
    receipts: [],
    checks: [],
    journals: [],
    budgetItems: [],
    recurrences: [],
    reconHistory: [],
    closeHistory: [],
    audit: [],
    registerOrder: {},
    nextNumbers: { invoice: 1, check: {}, receipt: 1, bill: 1 },
  };
}
