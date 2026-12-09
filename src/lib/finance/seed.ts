import { makeJournal, trialBalance } from "./ledger";
import { computePhPayroll, periodPayAmount } from "./tax/ph-payroll";
import type {
  Account,
  AuditEvent,
  Bank,
  Bill,
  BillPayment,
  BudgetItem,
  CheckRecord,
  CheckStatus,
  CloseSnapshot,
  Customer,
  Employee,
  FinanceData,
  Invoice,
  InvoiceLine,
  InvoicePayment,
  JournalEntry,
  PayPeriod,
  Receipt,
  ReceiptMethod,
  ReconStatement,
  ReconStatus,
  RecurringItem,
  Vendor,
} from "./types";
import { DEFAULT_SETTINGS, PH_PAYROLL_ACCOUNT_CODES } from "./types";

const IDS = {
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
  { id: IDS.cashBdo, code: "1000", name: "Cash — BDO", type: "asset", bankId: IDS.bdo, system: true },
  { id: IDS.cashBdoSk, code: "1005", name: "Cash — BDO-SK (Safekeeping)", type: "asset", bankId: IDS.bdoSk, system: true },
  { id: IDS.cashUb, code: "1010", name: "Cash — UB", type: "asset", bankId: IDS.ub, system: true },
  { id: IDS.cashUbSk, code: "1015", name: "Cash — UB-SK (Safekeeping)", type: "asset", bankId: IDS.ubSk, system: true },
  { id: IDS.cashPnb, code: "1020", name: "Cash — PNB", type: "asset", bankId: IDS.pnb, system: true },
  { id: IDS.cashPnbSk, code: "1025", name: "Cash — PNB-SK (Safekeeping)", type: "asset", bankId: IDS.pnbSk, system: true },
  { id: IDS.cashRcbc, code: "1030", name: "Cash — RCBC", type: "asset", bankId: IDS.rcbc, system: true },
  { id: IDS.cashRcbcSk, code: "1035", name: "Cash — RCBC-SK (Safekeeping)", type: "asset", bankId: IDS.rcbcSk, system: true },
  { id: IDS.cashBpi, code: "1040", name: "Cash — BPI", type: "asset", bankId: IDS.bpi, system: true },
  { id: IDS.cashBpiSk, code: "1045", name: "Cash — BPI-SK (Safekeeping)", type: "asset", bankId: IDS.bpiSk, system: true },
  { id: IDS.ar, code: "1200", name: "Accounts Receivable", type: "asset", system: true },
  { id: IDS.inputVat, code: "1300", name: "Input VAT Receivable", type: "asset", system: true },
  { id: IDS.ap, code: "2000", name: "Accounts Payable", type: "liability", system: true },
  { id: IDS.outputVat, code: "2200", name: "Output VAT Payable", type: "liability", system: true },
  { id: IDS.otherWht, code: "2210", name: "Payroll Withholdings", type: "liability", system: true },
  { id: IDS.sssPay, code: "2211", name: "SSS Payable", type: "liability", system: true },
  { id: IDS.phicPay, code: "2212", name: "PhilHealth Payable", type: "liability", system: true },
  { id: IDS.hdmfPay, code: "2213", name: "Pag-IBIG Payable", type: "liability", system: true },
  { id: IDS.birWht, code: "2214", name: "Withholding Tax Payable", type: "liability", system: true },
  { id: IDS.equity, code: "3000", name: "Opening Balance Equity", type: "equity", system: true },
  { id: IDS.retained, code: "3100", name: "Retained Earnings", type: "equity", system: true },
  { id: IDS.sales, code: "4000", name: "Sales & Service Income", type: "income", system: true },
  { id: IDS.opex, code: "5000", name: "Operating Expenses", type: "expense", system: true },
  { id: IDS.rent, code: "5200", name: "Rent", type: "expense", system: true },
  { id: IDS.payroll, code: "5300", name: "Payroll", type: "expense", system: true },
  { id: IDS.employerContrib, code: "5310", name: "Employer contributions", type: "expense", system: true },
  { id: IDS.utilities, code: "5400", name: "Utilities", type: "expense", system: true },
  { id: IDS.fees, code: "5500", name: "Professional Fees", type: "expense", system: true },
  { id: IDS.misc, code: "5900", name: "Miscellaneous", type: "expense", system: true },
];

export const SAMPLE_COMPANY_ID = "co-pacific-harbor";

/** v5.8.7 realistic 5-year Philippine Pacific Harbor thresholds (5 PH banks + 5 -SK, 100 customers, 50 vendors, 30 staff, reconciled & closed through Nov 2026 with live Dec 2026 activity). */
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

function P(pesos: number): number {
  return Math.round(pesos * 100);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function iso(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return iso(year, month, day);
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

const PH_CITIES = [
  "Makati City",
  "Taguig (BGC)",
  "Pasig City",
  "Quezon City",
  "Mandaluyong City",
  "Cebu City",
  "Mandaue City",
  "Davao City",
  "Santa Rosa, Laguna",
  "Calamba, Laguna",
  "San Fernando, Pampanga",
  "Angeles City",
  "Iloilo City",
  "Bacolod City",
  "Cagayan de Oro",
  "Batangas City",
  "Subic Bay Freeport",
  "Clark Freeport",
  "Baguio City",
  "General Santos",
];

const CUST_PREFIXES = [
  "Laguna Industrial",
  "Cebu Marine",
  "Metro Hardware",
  "Davao Agro-Port",
  "Batangas Shipyards",
  "Iloilo Pacific",
  "Quezon Steel",
  "Subic Maritime",
  "Harbor Builders",
  "Apex Logistics",
  "Northstar Trading",
  "Pampanga Depot",
  "Cagayan Valley",
  "Bacolod Millworks",
  "Zamboanga Fisheries",
  "Cordillera Supply",
  "Clark Aviation",
  "Bicol Ventures",
  "GenSan Coldchain",
  "Cavite Fabricators",
  "Alabang Commercial",
  "Ortigas Facilities",
  "Manila Bay Cargo",
  "Visayas Distribution",
  "Mindanao Agritech",
];

const CUST_SUFFIXES = [
  "Trading Corp.",
  "Supply Co.",
  "Builders Inc.",
  "Enterprises",
];

const CUST_CONTACTS = [
  "Marco Villanueva",
  "Clarissa Mendoza",
  "Rafael Soriano",
  "Patricia Bautista",
  "Daniel Aquino",
  "Katrina Reyes",
  "Gabriel Torres",
  "Bianca Navarro",
  "Miguel Fernandez",
  "Angela Castillo",
];

const VEND_NAMES = [
  "Meralco Power",
  "PLDT Enterprise",
  "Globe Business",
  "Converge ICT Solutions",
  "Maynilad Water Services",
  "Ayala Land Commercial Leasing",
  "Petron Fleet Services",
  "Pilipinas Shell Energy",
  "2GO Express Freight",
  "Lalamove Corporate Logistics",
  "SteelAsia Manufacturing",
  "Holcim Philippines",
  "Republic Cement Corp.",
  "San Miguel Yamamura Packaging",
  "Davies Paints Philippines",
  "Boysen Coatings Industrial",
  "Wilcon Depot Pro",
  "CitiHardware Commercial",
  "JRS Express Cargo",
  "AP Cargo Logistic Network",
  "National Book Store Corporate",
  "Office Warehouse Inc.",
  "SM Retail Supply Chain",
  "Robinsons Logistics Hub",
  "Manila Harbor Port Services",
  "ICTSI Brokerage & Customs",
  "Santos Marine Engineering",
  "Delta Cold Storage Corp.",
  "Harbor Security Agency",
  "CleanPro Janitorial Services",
  "SGV & Associates Advisory",
  "Isla Lipana Tax Consulting",
  "Malayan Insurance Commercial",
  "Pioneer Insurance Cargo",
  "Maxicare Corporate HMO",
  "Intellicare Health Plans",
  "Toyota Fleet Maintenance",
  "Isuzu Commercial Parts PH",
  "Mitsubishi Fuso Service",
  "Goodyear Industrial Tires",
  "Bosch Power Tools PH",
  "Makita Industrial Supply",
  "Schneider Electric PH",
  "ABB Electrical Systems",
  "Daikin HVAC Commercial",
  "Carrier Aircon Services",
  "Eastern Communications",
  "Sunlife Group Benefits",
  "Pacific Customs Brokerage",
  "Visayas Container Yard",
];

const STAFF_SPECS: Array<{
  name: string;
  title: string;
  payType: "salary" | "hourly";
  rate: number;
  payPeriod: PayPeriod;
  hireDate: string;
  active: boolean;
}> = [
  { name: "Elena Santos", title: "General Manager", payType: "salary", rate: P(115_000), payPeriod: "monthly", hireDate: "2022-01-01", active: true },
  { name: "Ricardo Dela Cruz", title: "Finance Controller", payType: "salary", rate: P(88_000), payPeriod: "monthly", hireDate: "2022-01-01", active: true },
  { name: "Marisol Bautista", title: "Operations Manager", payType: "salary", rate: P(72_000), payPeriod: "monthly", hireDate: "2022-01-01", active: true },
  { name: "Lorenzo Villanueva", title: "Sales Director", payType: "salary", rate: P(68_000), payPeriod: "monthly", hireDate: "2022-01-01", active: true },
  { name: "Camille Mendoza", title: "Senior Accountant", payType: "salary", rate: P(54_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Paolo Aquino", title: "Treasury Officer", payType: "salary", rate: P(48_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Andrea Reyes", title: "HR & Payroll Lead", payType: "salary", rate: P(46_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Jerome Navarro", title: "Logistics Supervisor", payType: "salary", rate: P(42_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Teresita Ramos", title: "Purchasing Officer", payType: "salary", rate: P(38_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Vincent Soriano", title: "Account Executive", payType: "salary", rate: P(36_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Kristine Castillo", title: "Account Executive", payType: "salary", rate: P(35_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Dennis Ocampo", title: "Inventory Lead", payType: "salary", rate: P(33_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Rowena Garcia", title: "AR / Billing Specialist", payType: "salary", rate: P(31_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Arnel Lim", title: "AP Clerk", payType: "salary", rate: P(29_000), payPeriod: "semimonthly", hireDate: "2022-01-01", active: true },
  { name: "Lourdes Mercado", title: "Customs Coordinator", payType: "salary", rate: P(34_000), payPeriod: "monthly", hireDate: "2022-01-01", active: true },
  { name: "Bryan Tan", title: "IT & Systems Support", payType: "salary", rate: P(40_000), payPeriod: "monthly", hireDate: "2023-02-01", active: true },
  { name: "Shiela Cruz", title: "Customer Service Lead", payType: "salary", rate: P(28_000), payPeriod: "semimonthly", hireDate: "2023-03-01", active: true },
  { name: "Mark Anthony Diaz", title: "Sales Representative", payType: "salary", rate: P(26_000), payPeriod: "semimonthly", hireDate: "2023-06-01", active: true },
  { name: "Jocelyn Pascual", title: "Sales Representative", payType: "salary", rate: P(25_000), payPeriod: "semimonthly", hireDate: "2024-01-15", active: true },
  { name: "Ronald Evangelista", title: "Dispatch Coordinator", payType: "salary", rate: P(24_000), payPeriod: "semimonthly", hireDate: "2024-03-01", active: true },
  { name: "Grace Tolentino", title: "Admin Assistant", payType: "salary", rate: P(22_000), payPeriod: "semimonthly", hireDate: "2024-06-01", active: true },
  { name: "Kevin Morales", title: "Junior Bookkeeper", payType: "salary", rate: P(21_000), payPeriod: "semimonthly", hireDate: "2025-02-01", active: true },
  { name: "Nadine Flores", title: "Marketing Associate", payType: "salary", rate: P(27_000), payPeriod: "monthly", hireDate: "2026-02-15", active: true },
  { name: "Roberto Salazar", title: "Warehouse Forklift Operator", payType: "hourly", rate: P(145), payPeriod: "biweekly", hireDate: "2022-01-01", active: true },
  { name: "Ernesto Perez", title: "Delivery Driver", payType: "hourly", rate: P(140), payPeriod: "biweekly", hireDate: "2022-01-01", active: true },
  { name: "Joel Manalo", title: "Delivery Driver", payType: "hourly", rate: P(140), payPeriod: "biweekly", hireDate: "2023-01-15", active: true },
  { name: "Ferdinand Vega", title: "Warehouse Crew", payType: "hourly", rate: P(125), payPeriod: "biweekly", hireDate: "2023-07-01", active: true },
  { name: "Danilo Corpuz", title: "Warehouse Crew", payType: "hourly", rate: P(125), payPeriod: "biweekly", hireDate: "2024-04-01", active: true },
  { name: "Alvin Herrera", title: "Maintenance Technician", payType: "hourly", rate: P(155), payPeriod: "biweekly", hireDate: "2025-01-10", active: true },
  { name: "Clarisse Ong", title: "Former Sales Coordinator", payType: "salary", rate: P(30_000), payPeriod: "monthly", hireDate: "2022-01-01", active: false },
];

/**
 * Generates the realistic 5-year Philippine Pacific Harbor Trading sample company (2022–2026):
 * - 5 Philippine operating banks (BDO, UB, PNB, RCBC, BPI) + 5 -SK safekeeping vaults (10 banks)
 * - 100 PH customers, 50 PH vendors, 30 mixed monthly/semi-monthly/hourly employees
 * - 5 years of VAT invoices, cash sales, bills, checks/PDCs, -SK deposits, PH statutory payroll
 * - Statutory BIR/SSS/PhilHealth/Pag-IBIG & VAT remittances paid through Oct 2026 (Nov 2026 live open)
 * - 4 full fiscal years (2022–2025) + 11 monthly 2026 closes reconciled & closed through "2026-11-30"
 * - Live Dec 1–4, 2026 activity (invoices, grouped multi-invoice receipt, held -SK checks, bills, checks/PDCs)
 */
export function createSeed(): FinanceData {
  const bankSpecs = [
    { id: IDS.bdo, skId: IDS.bdoSk, acct: IDS.cashBdo, skAcct: IDS.cashBdoSk, name: "BDO Unibank", nick: "BDO", num: "•••• 4821", skNum: "•••• 4821-SK", opening: P(2_250_000) },
    { id: IDS.ub, skId: IDS.ubSk, acct: IDS.cashUb, skAcct: IDS.cashUbSk, name: "UnionBank of the Philippines", nick: "UB", num: "•••• 7782", skNum: "•••• 7782-SK", opening: P(1_680_000) },
    { id: IDS.pnb, skId: IDS.pnbSk, acct: IDS.cashPnb, skAcct: IDS.cashPnbSk, name: "Philippine National Bank", nick: "PNB", num: "•••• 3190", skNum: "•••• 3190-SK", opening: P(1_520_000) },
    { id: IDS.rcbc, skId: IDS.rcbcSk, acct: IDS.cashRcbc, skAcct: IDS.cashRcbcSk, name: "Rizal Commercial Banking Corp", nick: "RCBC", num: "•••• 6640", skNum: "•••• 6640-SK", opening: P(1_580_000) },
    { id: IDS.bpi, skId: IDS.bpiSk, acct: IDS.cashBpi, skAcct: IDS.cashBpiSk, name: "Bank of the Philippine Islands", nick: "BPI", num: "•••• 9014", skNum: "•••• 9014-SK", opening: P(1_740_000) },
  ];

  const banks: Bank[] = [];
  const bankAcct = new Map<string, string>();
  const bankOpening = new Map<string, number>();
  for (const s of bankSpecs) {
    banks.push({
      id: s.id,
      name: s.name,
      nickname: s.nick,
      accountNumber: s.num,
      openingBalance: s.opening,
      accountId: s.acct,
      archived: false,
      lastStatementDate: "2026-11-30",
    });
    banks.push({
      id: s.skId,
      name: `${s.name} — Safekeeping`,
      nickname: `${s.nick}-SK`,
      accountNumber: s.skNum,
      openingBalance: 0,
      accountId: s.skAcct,
      archived: false,
      isSafekeeping: true,
      parentBankId: s.id,
      lastStatementDate: "2026-11-30",
    });
    bankAcct.set(s.id, s.acct);
    bankAcct.set(s.skId, s.skAcct);
    bankOpening.set(s.id, s.opening);
    bankOpening.set(s.skId, 0);
  }

  const accounts: Account[] = SYSTEM_ACCOUNTS.map((a) => ({ ...a }));

  const customers: Customer[] = [];
  for (let i = 0; i < 100; i += 1) {
    const prefix = CUST_PREFIXES[i % CUST_PREFIXES.length];
    const suffix = CUST_SUFFIXES[Math.floor(i / CUST_PREFIXES.length) % CUST_SUFFIXES.length];
    const city = PH_CITIES[i % PH_CITIES.length];
    const contact = CUST_CONTACTS[i % CUST_CONTACTS.length];
    customers.push({
      id: `cust-${String(i + 1).padStart(3, "0")}`,
      name: `${prefix} ${suffix}`,
      contact,
      email: `ap.${String(i + 1).padStart(3, "0")}@client-ph.example`,
      phone: `+63 917 ${String(200 + (i * 7) % 700).padStart(3, "0")} ${String(1000 + i * 13).slice(0, 4)}`,
      address: `Unit ${i + 101}, ${city}, Philippines`,
      terms: i % 4 === 0 ? "Net 30" : i % 4 === 1 ? "Net 15" : i % 4 === 2 ? "Net 7" : "COD",
      notes: "",
      sortOrder: i,
    });
  }

  const vendors: Vendor[] = VEND_NAMES.map((name, i) => ({
    id: `vend-${String(i + 1).padStart(2, "0")}`,
    name,
    contact: CUST_CONTACTS[(i + 3) % CUST_CONTACTS.length],
    email: `billing@${name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 14)}.ph.example`,
    phone: `+63 2 88${pad2(10 + i)} ${String(4000 + i * 17).slice(0, 4)}`,
    address: `Bldg ${i + 1}, ${PH_CITIES[(i + 5) % PH_CITIES.length]}, Philippines`,
    terms: i % 4 === 0 ? "Net 30" : i % 4 === 1 ? "Net 15" : i % 4 === 2 ? "Net 7" : "EOM",
    accountNumber: `VND-${2022 + (i % 5)}-${String(i + 100)}`,
    notes: "",
    sortOrder: i,
  }));

  // Snake-order bank assignment distributes executive & staff payroll evenly across all 5 operating banks.
  const employees: Employee[] = STAFF_SPECS.map((s, i) => {
    const row = Math.floor(i / bankSpecs.length);
    const col = i % bankSpecs.length;
    const bankIdx = row % 2 === 0 ? col : bankSpecs.length - 1 - col;
    return {
      id: `emp-${String(i + 1).padStart(2, "0")}`,
      name: s.name,
      title: s.title,
      email: `${s.name.toLowerCase().replace(/[^a-z]+/g, ".")}@pacificharbor.ph`,
      phone: `+63 918 555 ${String(1010 + i * 7)}`,
      payType: s.payType,
      rate: s.rate,
      payPeriod: s.payPeriod,
      bankId: bankSpecs[bankIdx].id,
      hireDate: s.hireDate,
      active: s.active,
      statutory: true,
      notes: "PH statutory (SSS / PhilHealth / Pag-IBIG / TRAIN)",
      sortOrder: i,
    };
  });

  const journals: JournalEntry[] = [];
  const invoices: Invoice[] = [];
  const bills: Bill[] = [];
  const receipts: Receipt[] = [];
  const checks: CheckRecord[] = [];
  const reconHistory: ReconStatement[] = [];
  const closeHistory: CloseSnapshot[] = [];
  const audit: AuditEvent[] = [];

  // Running per-bank stats for fast O(1) reconciliation & close snapshots.
  const bankCashBal = new Map<string, number>(bankOpening);
  const periodLinesByBank = new Map<
    string,
    Array<{ kind: string; sourceId: string; deposit: number; payment: number }>
  >();
  const resetPeriodLines = () => {
    periodLinesByBank.clear();
    for (const b of banks) periodLinesByBank.set(b.id, []);
  };
  resetPeriodLines();

  let seq = 1;
  let invNo = 1001;
  let billNo = 2001;
  let rcptNo = 3001;
  const checkSeqByBank: Record<string, number> = {
    [IDS.bdo]: 10001,
    [IDS.ub]: 20001,
    [IDS.pnb]: 30001,
    [IDS.rcbc]: 40001,
    [IDS.bpi]: 50001,
  };
  const nextCheckNum = (bankId: string) => {
    const n = checkSeqByBank[bankId] ?? 90001;
    checkSeqByBank[bankId] = n + 1;
    return String(n);
  };

  let createdTick = Date.UTC(2022, 0, 1, 8, 0, 0);
  const nextTick = () => {
    createdTick += 60_000;
    return createdTick;
  };
  const pushJournal = (
    id: string,
    input: Parameters<typeof makeJournal>[0],
    extra?: Partial<JournalEntry>,
  ) => {
    journals.push({
      ...makeJournal(input),
      id,
      createdAt: nextTick(),
      ...extra,
    });
  };

  // Opening balance journals on 2022-01-01
  for (const s of bankSpecs) {
    pushJournal(`jrn-open-${s.id}`, {
      date: "2022-01-01",
      description: `Opening balance — ${s.nick}`,
      sourceType: "opening",
      sourceId: s.id,
      lines: [
        { accountId: s.acct, debit: s.opening, credit: 0, memo: `${s.nick} opening` },
        { accountId: IDS.equity, debit: 0, credit: s.opening, memo: "Opening equity" },
      ],
    });
  }

  // Track statutory liability & VAT running balances for realistic quarterly remittances (paid through Oct 2026).
  let sssOwed = 0;
  let phicOwed = 0;
  let hdmfOwed = 0;
  let whtOwed = 0;
  let outputVatBal = 0;
  let inputVatBal = 0;

  const trackBankLine = (
    bankId: string,
    kind: string,
    sourceId: string,
    deposit: number,
    payment: number,
    reconciled: boolean,
  ) => {
    bankCashBal.set(bankId, (bankCashBal.get(bankId) ?? 0) + deposit - payment);
    if (reconciled) {
      periodLinesByBank.get(bankId)?.push({ kind, sourceId, deposit, payment });
    }
  };

  const reconFor = (_year: number, date: string): ReconStatus => {
    if (date <= "2026-11-30") return "reconciled";
    return date <= "2026-12-02" ? "cleared" : "pending";
  };

  const checkStatusFor = (_year: number, date: string): CheckStatus => {
    if (date <= "2026-11-30") return "cleared";
    return date <= "2026-12-02" ? "cleared" : "pending";
  };

  let novDueDec1InvId = "";

  const years = [2022, 2023, 2024, 2025, 2026];
  const prevEndingByBank = new Map<string, number>(bankOpening);

  for (const y of years) {
    const maxMonth = y === 2026 ? 11 : 12;
    const growth = 1 + (y - 2022) * 0.08;

    for (let m = 1; m <= maxMonth; m += 1) {
      const monthEnd = lastDayOfMonth(y, m);
      const baseBankIdx = (y * 12 + m) % bankSpecs.length;

      // 1) 5 VAT Invoices per month distributed equally across all 5 PH banks + 5 -SK vaults
      for (let k = 0; k < 5; k += 1) {
        const bSpec = bankSpecs[(baseBankIdx + k) % bankSpecs.length];
        const cust = customers[(y * 23 + m * 7 + k * 19) % customers.length];
        const invDate = iso(y, m, 2 + k * 4);
        const dueDate = y === 2026 && m === 11 && k >= 3 ? iso(2026, 12, 1 + (k - 3) * 10) : iso(y, m, Math.min(28, 12 + k * 4));
        const unitA = Math.round(P(72_000 + k * 14_000) * growth);
        const unitB = Math.round(P(18_500 + (m % 4) * 3_200) * growth);
        const subtotal = unitA * 2 + unitB;
        const tax = Math.round(subtotal * 0.12);
        const total = subtotal + tax;
        const invId = `inv-${seq++}`;
        const jrnInvId = `jrn-${invId}`;
        const number = `INV-${invNo++}`;

        const lines: InvoiceLine[] = [
          { id: `${invId}-l1`, description: "Industrial & marine hardware lot", quantity: 2, unitPrice: unitA },
          { id: `${invId}-l2`, description: "Regional freight & handling", quantity: 1, unitPrice: unitB },
        ];

        pushJournal(jrnInvId, {
          date: invDate,
          description: `Invoice ${number} — ${cust.name}`,
          sourceType: "invoice",
          sourceId: invId,
          lines: [
            { accountId: IDS.ar, debit: total, credit: 0, memo: cust.name },
            { accountId: IDS.sales, debit: 0, credit: subtotal, memo: number },
            { accountId: IDS.outputVat, debit: 0, credit: tax, memo: "12% Output VAT" },
          ],
        });
        outputVatBal += tax;

        const leaveOpen = y === 2026 && m === 11 && k >= 3;
        const partial = y === 2026 && m === 11 && k === 2;
        const payments: InvoicePayment[] = [];
        let status: Invoice["status"] = "sent";

        if (!leaveOpen) {
          const payAmt = partial ? Math.round(total * 0.5) : total;
          const payDate = iso(y, m, Math.min(26, 6 + k * 4));
          const viaSk = k === 0 || (y === 2026 && m === 11 && k === 1);
          const payBankId = viaSk ? bSpec.skId : bSpec.id;
          const payAcctId = bankAcct.get(payBankId)!;
          const rcptId = `rcpt-${seq++}`;
          const jrnPayId = `jrn-${rcptId}`;
          const payId = `ipay-${seq++}`;
          const rNum = `OR-${rcptNo++}`;
          const payRecon = reconFor(y, payDate);

          pushJournal(jrnPayId, {
            date: payDate,
            description: `Payment ${rNum} — ${cust.name}`,
            sourceType: "payment",
            sourceId: rcptId,
            lines: [
              { accountId: payAcctId, debit: payAmt, credit: 0, memo: number },
              { accountId: IDS.ar, debit: 0, credit: payAmt, memo: cust.name },
            ],
          });

          payments.push({ id: payId, date: payDate, amount: payAmt, bankId: payBankId, journalId: jrnPayId });
          receipts.push({
            id: rcptId,
            number: rNum,
            kind: "payment",
            date: payDate,
            postDate: payDate,
            bankId: payBankId,
            customerId: cust.id,
            receivedFrom: cust.name,
            invoiceId: invId,
            paymentId: payId,
            amount: payAmt,
            taxRate: 0,
            lines: [],
            method: (viaSk ? "check" : "echeck") as ReceiptMethod,
            checkNumber: viaSk ? `CHK-${y}${pad2(m)}${k}` : `FT-${y}${pad2(m)}${k}`,
            status: "posted",
            recon: payRecon,
            memo: `Payment for ${number}`,
            journalId: jrnPayId,
            sortOrder: receipts.length,
            createdAt: createdTick,
          });
          trackBankLine(payBankId, "payment", rcptId, payAmt, 0, payRecon === "reconciled");
          status = partial ? "partial" : "paid";

          // Deposit -SK checks to parent operating bank (leave Nov 2026 k=1 held in -SK so safekeepingCash > 0!)
          const holdInSk = y === 2026 && m === 11 && k === 1;
          if (viaSk && !holdInSk) {
            const xferDate = iso(y, m, Math.min(27, 14 + k * 4));
            const xferId = `jrn-xfer-sk-${seq++}`;
            const xferRecon = reconFor(y, xferDate);
            pushJournal(
              xferId,
              {
                date: xferDate,
                description: `Deposit ${bSpec.nick}-SK → ${bSpec.nick}`,
                sourceType: "transfer",
                sourceId: xferId,
                lines: [
                  { accountId: bSpec.acct, debit: payAmt, credit: 0, memo: `From ${bSpec.nick}-SK` },
                  { accountId: bSpec.skAcct, debit: 0, credit: payAmt, memo: `To ${bSpec.nick}` },
                ],
              },
              { recon: xferRecon, reconByBank: { [bSpec.id]: xferRecon, [bSpec.skId]: xferRecon } },
            );
            trackBankLine(bSpec.skId, "transfer", xferId, 0, payAmt, xferRecon === "reconciled");
            trackBankLine(bSpec.id, "transfer", xferId, payAmt, 0, xferRecon === "reconciled");
          }
        }

        if (y === 2026 && m === 11 && k === 3) {
          novDueDec1InvId = invId;
        }

        invoices.push({
          id: invId,
          number,
          customerId: cust.id,
          date: invDate,
          dueDate,
          status,
          taxRate: 12,
          notes: `PH VAT trade invoice (${y}-${pad2(m)})`,
          journalId: jrnInvId,
          lines,
          payments,
        });
      }

      // 2) 2 Cash Sales per month (12% Output VAT)
      for (let s = 0; s < 2; s += 1) {
        const bSpec = bankSpecs[(baseBankIdx + s + 2) % bankSpecs.length];
        const cust = customers[(m * 13 + s * 29 + y * 5) % customers.length];
        const saleDate = iso(y, m, 9 + s * 10);
        const sub = Math.round(P(45_000 + s * 15_000) * growth);
        const vat = Math.round(sub * 0.12);
        const gross = sub + vat;
        const rcptId = `rcpt-${seq++}`;
        const jrnId = `jrn-${rcptId}`;
        const rNum = `OR-${rcptNo++}`;
        const saleRecon = reconFor(y, saleDate);

        pushJournal(jrnId, {
          date: saleDate,
          description: `Cash sale ${rNum} — ${cust.name}`,
          sourceType: "receipt",
          sourceId: rcptId,
          lines: [
            { accountId: bSpec.acct, debit: gross, credit: 0, memo: rNum },
            { accountId: IDS.sales, debit: 0, credit: sub, memo: "Counter trade sale" },
            { accountId: IDS.outputVat, debit: 0, credit: vat, memo: "12% Output VAT" },
          ],
        });
        outputVatBal += vat;

        receipts.push({
          id: rcptId,
          number: rNum,
          kind: "cash-sale",
          date: saleDate,
          postDate: saleDate,
          bankId: bSpec.id,
          customerId: cust.id,
          receivedFrom: cust.name,
          amount: gross,
          taxRate: 12,
          lines: [{ id: `${rcptId}-l1`, description: "Counter hardware & marine supply sale", quantity: 1, unitPrice: sub }],
          method: "cash",
          checkNumber: "",
          status: "posted",
          recon: saleRecon,
          memo: "Counter hardware & marine supply sale",
          journalId: jrnId,
          sortOrder: receipts.length,
          createdAt: createdTick,
        });
        trackBankLine(bSpec.id, "receipt", rcptId, gross, 0, saleRecon === "reconciled");
      }

      // 3) 4 Vendor Bills per month (12% Input VAT) paid across all 5 banks
      for (let b = 0; b < 4; b += 1) {
        const bSpec = bankSpecs[(baseBankIdx + b + 1) % bankSpecs.length];
        const vend = vendors[(y * 11 + m * 5 + b * 11) % vendors.length];
        const billDate = iso(y, m, 3 + b * 5);
        const dueDate = y === 2026 && m === 11 && b === 3 ? "2026-12-01" : iso(y, m, Math.min(28, 13 + b * 5));
        const expAcct = b === 0 ? IDS.opex : b === 1 ? IDS.rent : b === 2 ? IDS.utilities : IDS.fees;
        const baseAmt = Math.round(
          P(b === 0 ? 58_000 : b === 1 ? 42_000 : b === 2 ? 21_000 : 18_000) * growth,
        );
        const vat = Math.round(baseAmt * 0.12);
        const total = baseAmt + vat;
        const billId = `bill-${seq++}`;
        const jrnBillId = `jrn-${billId}`;
        const number = `BILL-${billNo++}`;

        pushJournal(jrnBillId, {
          date: billDate,
          description: `Bill ${number} — ${vend.name}`,
          sourceType: "bill",
          sourceId: billId,
          lines: [
            { accountId: expAcct, debit: baseAmt, credit: 0, memo: vend.name },
            { accountId: IDS.inputVat, debit: vat, credit: 0, memo: "12% Input VAT" },
            { accountId: IDS.ap, debit: 0, credit: total, memo: number },
          ],
        });
        inputVatBal += vat;

        const leaveOpen = y === 2026 && m === 11 && b >= 2;
        const payments: BillPayment[] = [];
        if (!leaveOpen) {
          const payDate = iso(y, m, Math.min(26, 9 + b * 5));
          const bpId = `bpay-${seq++}`;
          const jrnBpId = `jrn-${bpId}`;
          const bpRecon = reconFor(y, payDate);

          pushJournal(jrnBpId, {
            date: payDate,
            description: `Pay ${number} — ${vend.name}`,
            sourceType: "bill-payment",
            sourceId: bpId,
            lines: [
              { accountId: IDS.ap, debit: total, credit: 0, memo: number },
              { accountId: bSpec.acct, debit: 0, credit: total, memo: bSpec.nick },
            ],
          });
          payments.push({
            id: bpId,
            date: payDate,
            amount: total,
            bankId: bSpec.id,
            journalId: jrnBpId,
            recon: bpRecon,
          });
          trackBankLine(bSpec.id, "bill-payment", bpId, 0, total, bpRecon === "reconciled");
        }

        bills.push({
          id: billId,
          number,
          vendorId: vend.id,
          date: billDate,
          dueDate,
          amount: total,
          accountId: expAcct,
          status: leaveOpen ? "open" : "paid",
          memo: `${vend.name} (${y}-${pad2(m)})`,
          reference: `SI-${y}${pad2(m)}-${b + 1}`,
          taxRate: 12,
          payments,
          journalId: jrnBillId,
          sortOrder: bills.length,
        });
      }

      // 4) 2 Direct Vendor Expense Checks per month
      for (let c = 0; c < 2; c += 1) {
        const bSpec = bankSpecs[(baseBankIdx + c + 3) % bankSpecs.length];
        const vend = vendors[(m * 9 + c * 17 + y * 3) % vendors.length];
        const chkDate = iso(y, m, 11 + c * 11);
        const amt = Math.round(P(14_500 + c * 6_500) * growth);
        const chkId = `chk-${seq++}`;
        const jrnChkId = `jrn-${chkId}`;
        const chkNum = nextCheckNum(bSpec.id);
        const cRecon = reconFor(y, chkDate);
        const cStatus = checkStatusFor(y, chkDate);

        pushJournal(jrnChkId, {
          date: chkDate,
          description: `Check #${chkNum} — ${vend.name}`,
          sourceType: "check",
          sourceId: chkId,
          lines: [
            { accountId: c === 0 ? IDS.opex : IDS.misc, debit: amt, credit: 0, memo: vend.name },
            { accountId: bSpec.acct, debit: 0, credit: amt, memo: `Check #${chkNum}` },
          ],
        });
        checks.push({
          id: chkId,
          bankId: bSpec.id,
          checkNumber: chkNum,
          payee: vend.name,
          vendorId: vend.id,
          issueDate: chkDate,
          postDate: chkDate,
          amount: amt,
          status: cStatus,
          recon: cRecon,
          memo: `Operating expense check (${y}-${pad2(m)})`,
          accountId: c === 0 ? IDS.opex : IDS.misc,
          journalId: jrnChkId,
          createdAt: createdTick,
        });
        trackBankLine(bSpec.id, "check", chkId, 0, amt, cRecon === "reconciled");
      }

      // 5) Monthly PH Statutory Payroll for all active hired employees (15th & 25th cutoffs for semimonthly, 25th for monthly & hourly)
      const postEmployeeCheck = (emp: Employee, payDate: string, gross: number, period: PayPeriod) => {
        const parts = computePhPayroll({ gross, period, statutory: true });
        if (parts.net <= 0) return;
        const bSpec = bankSpecs.find((x) => x.id === emp.bankId) ?? bankSpecs[0];
        const chkId = `chk-pay-${seq++}`;
        const jrnId = `jrn-${chkId}`;
        const chkNum = nextCheckNum(bSpec.id);
        const cRecon = reconFor(y, payDate);
        const cStatus = checkStatusFor(y, payDate);
        const jLines: Array<{ accountId: string; debit: number; credit: number; memo?: string }> = [
          { accountId: IDS.payroll, debit: gross, credit: 0, memo: `${emp.name} gross` },
          { accountId: bSpec.acct, debit: 0, credit: parts.net, memo: `Net pay #${chkNum}` },
        ];
        const sssTot = parts.sssEe + parts.sssEr + parts.sssEc;
        const phicTot = parts.philEe + parts.philEr;
        const hdmfTot = parts.pagEe + parts.pagEr;
        if (parts.employerCost > 0) {
          jLines.push({ accountId: IDS.employerContrib, debit: parts.employerCost, credit: 0, memo: "ER statutory" });
        }
        if (sssTot > 0) jLines.push({ accountId: IDS.sssPay, debit: 0, credit: sssTot, memo: "SSS EE+ER+EC" });
        if (phicTot > 0) jLines.push({ accountId: IDS.phicPay, debit: 0, credit: phicTot, memo: "PhilHealth" });
        if (hdmfTot > 0) jLines.push({ accountId: IDS.hdmfPay, debit: 0, credit: hdmfTot, memo: "Pag-IBIG" });
        if (parts.bir > 0) jLines.push({ accountId: IDS.birWht, debit: 0, credit: parts.bir, memo: "BIR WHT" });

        sssOwed += sssTot;
        phicOwed += phicTot;
        hdmfOwed += hdmfTot;
        whtOwed += parts.bir;

        pushJournal(jrnId, {
          date: payDate,
          description: `Payroll #${chkNum} — ${emp.name}`,
          sourceType: "check",
          sourceId: chkId,
          lines: jLines,
        });
        checks.push({
          id: chkId,
          bankId: bSpec.id,
          checkNumber: chkNum,
          payee: emp.name,
          employeeId: emp.id,
          issueDate: payDate,
          postDate: payDate,
          amount: parts.net,
          status: cStatus,
          recon: cRecon,
          memo: `PH Payroll (${period})`,
          accountId: IDS.payroll,
          journalId: jrnId,
          createdAt: createdTick,
        });
        trackBankLine(bSpec.id, "check", chkId, 0, parts.net, cRecon === "reconciled");
      };

      for (const emp of employees) {
        if (!emp.active) continue;
        const payDate25 = iso(y, m, 25);
        if (emp.hireDate > payDate25) continue;
        if (emp.payType === "hourly") {
          const payDate10 = iso(y, m, 10);
          if (emp.hireDate <= payDate10) postEmployeeCheck(emp, payDate10, emp.rate * 80, "biweekly");
          postEmployeeCheck(emp, payDate25, emp.rate * 80, "biweekly");
        } else if (emp.payPeriod === "semimonthly") {
          const half = periodPayAmount(emp.rate, "semimonthly", "salary");
          const payDate15 = iso(y, m, 15);
          if (emp.hireDate <= payDate15) postEmployeeCheck(emp, payDate15, half, "semimonthly");
          postEmployeeCheck(emp, payDate25, half, "semimonthly");
        } else {
          postEmployeeCheck(emp, payDate25, emp.rate, "monthly");
        }
      }

      // 6) Monthly BIR / SSS / PhilHealth / Pag-IBIG & Net VAT Remittance posted at month-end
      // (2022–2025 + Jan–Oct 2026 remitted; Nov 2026 statutory + Oct–Nov Q4 VAT stay live open for Dec 2026 remittance!)
      if (!(y === 2026 && m === 11)) {
        const remDate = monthEnd;
        const remRecon = reconFor(y, remDate);
        const remBank = bankSpecs[(baseBankIdx + 4) % bankSpecs.length];
        const totalStat = sssOwed + phicOwed + hdmfOwed + whtOwed;
        if (totalStat > 0) {
          const jRemId = `jrn-rem-stat-${y}-${pad2(m)}`;
          const lines: Array<{ accountId: string; debit: number; credit: number; memo?: string }> = [];
          if (sssOwed > 0) lines.push({ accountId: IDS.sssPay, debit: sssOwed, credit: 0, memo: "SSS remittance" });
          if (phicOwed > 0) lines.push({ accountId: IDS.phicPay, debit: phicOwed, credit: 0, memo: "PhilHealth remittance" });
          if (hdmfOwed > 0) lines.push({ accountId: IDS.hdmfPay, debit: hdmfOwed, credit: 0, memo: "Pag-IBIG remittance" });
          if (whtOwed > 0) lines.push({ accountId: IDS.birWht, debit: whtOwed, credit: 0, memo: "BIR 1601-C remittance" });
          lines.push({ accountId: remBank.acct, debit: 0, credit: totalStat, memo: "Statutory remittance" });
          pushJournal(
            jRemId,
            {
              date: remDate,
              description: `PH Statutory & BIR 1601-C Remittance (${y}-${pad2(m)})`,
              sourceType: "expense",
              sourceId: jRemId,
              lines,
            },
            { recon: remRecon, reconByBank: { [remBank.id]: remRecon } },
          );
          trackBankLine(remBank.id, "expense", jRemId, 0, totalStat, remRecon === "reconciled");
          sssOwed = 0;
          phicOwed = 0;
          hdmfOwed = 0;
          whtOwed = 0;
        }
        // Quarterly VAT settlement (2550Q) for Mar/Jun/Sep/Dec (leaving Oct–Nov 2026 Q4 VAT live open!)
        if (m % 3 === 0 && outputVatBal > inputVatBal) {
          const netVat = outputVatBal - inputVatBal;
          const jVatId = `jrn-rem-vat-${y}-q${m / 3}`;
          pushJournal(
            jVatId,
            {
              date: remDate,
              description: `BIR 2550Q Quarterly VAT Remittance (${y} Q${m / 3})`,
              sourceType: "expense",
              sourceId: jVatId,
              lines: [
                { accountId: IDS.outputVat, debit: outputVatBal, credit: 0, memo: "Clear Output VAT" },
                ...(inputVatBal > 0 ? [{ accountId: IDS.inputVat, debit: 0, credit: inputVatBal, memo: "Apply Input VAT" }] : []),
                { accountId: remBank.acct, debit: 0, credit: netVat, memo: "Net VAT paid" },
              ],
            },
            { recon: remRecon, reconByBank: { [remBank.id]: remRecon } },
          );
          trackBankLine(remBank.id, "expense", jVatId, 0, netVat, remRecon === "reconciled");
          outputVatBal = 0;
          inputVatBal = 0;
        }
      }

      // 7) Reconcile & Close: annual FY closes for 2022–2025, plus monthly closes for Jan–Nov 2026!
      const isFyClose = y <= 2025 && m === 12;
      const isMonthly2026Close = y === 2026 && m <= 11;
      if (isFyClose || isMonthly2026Close) {
        const closeBanks: CloseSnapshot["banks"] = [];
        const periodTag = isFyClose ? String(y) : `${y}-${pad2(m)}`;
        const finishedMs = Date.UTC(y, m - 1, Number(monthEnd.slice(8, 10)), 18, 0, 0);
        for (const b of banks) {
          const pLines = periodLinesByBank.get(b.id) ?? [];
          const beg = prevEndingByBank.get(b.id) ?? b.openingBalance;
          const clearedIn = pLines.reduce((s, l) => s + l.deposit, 0);
          const clearedOut = pLines.reduce((s, l) => s + l.payment, 0);
          const endBal = bankCashBal.get(b.id) ?? beg;
          reconHistory.push({
            id: `rec-${periodTag}-${b.id}`,
            bankId: b.id,
            statementDate: monthEnd,
            statementEnding: endBal,
            beginning: beg,
            bookBalance: endBal,
            clearedIn,
            clearedOut,
            outstanding: 0,
            depositsInTransit: 0,
            explained: 0,
            finishedAt: finishedMs,
            lines: pLines.map((l) => ({ kind: l.kind, sourceId: l.sourceId })),
            outstandingLines: [],
            ditLines: [],
            adjustmentLines: [],
            unclearedAging: { d30: 0, d60: 0, d90: 0, late: 0, lateCount: 0 },
          });
          prevEndingByBank.set(b.id, endBal);
          b.lastStatementDate = monthEnd;
          b.lastStatementEnding = endBal;
          closeBanks.push({
            bankId: b.id,
            nickname: b.nickname,
            balance: endBal,
            lastStatementDate: monthEnd,
          });
        }

        const closeLines: Array<{ accountId: string; debit: number; credit: number; memo?: string }> = [];
        if (isFyClose) {
          const plAccounts = new Map(
            accounts.filter((a) => a.type === "income" || a.type === "expense").map((a) => [a.id, a]),
          );
          const plNetById = new Map<string, number>();
          for (const j of journals) {
            if (j.date > monthEnd) continue;
            for (const l of j.lines) {
              const acct = plAccounts.get(l.accountId);
              if (!acct) continue;
              const delta = l.credit - l.debit;
              if (delta !== 0) plNetById.set(acct.id, (plNetById.get(acct.id) ?? 0) + delta);
            }
          }
          let fyNetIncome = 0;
          for (const [acctId, netCr] of plNetById) {
            if (netCr === 0) continue;
            fyNetIncome += netCr;
            if (netCr > 0) {
              closeLines.push({ accountId: acctId, debit: netCr, credit: 0, memo: `Close FY ${y} P&L` });
            } else {
              closeLines.push({ accountId: acctId, debit: 0, credit: -netCr, memo: `Close FY ${y} P&L` });
            }
          }
          if (fyNetIncome > 0) {
            closeLines.push({ accountId: IDS.retained, debit: 0, credit: fyNetIncome, memo: `FY ${y} net income to Retained Earnings` });
          } else if (fyNetIncome < 0) {
            closeLines.push({ accountId: IDS.retained, debit: -fyNetIncome, credit: 0, memo: `FY ${y} net loss to Retained Earnings` });
          }
        }
        if (closeLines.length === 0) {
          closeLines.push(
            ...closeBanks.map((cb) => ({
              accountId: IDS.equity,
              debit: 0,
              credit: 0,
              memo: `${cb.nickname} ${(cb.balance / 100).toFixed(2)}`,
            })),
          );
        }

        const jCloseId = `jrn-close-${periodTag}`;
        pushJournal(jCloseId, {
          date: monthEnd,
          description: isFyClose ? `Fiscal year-end close through ${monthEnd}` : `Close through ${monthEnd}`,
          sourceType: "close",
          lines: closeLines,
        });

        const partialData: FinanceData = {
          settings: { ...DEFAULT_SETTINGS, companyName: "Pacific Harbor Trading" },
          banks,
          accounts,
          customers,
          vendors,
          employees,
          invoices,
          bills,
          receipts,
          checks,
          journals,
          budgetItems: [],
          recurrences: [],
          reconHistory,
          closeHistory,
          audit,
          registerOrder: {},
          nextNumbers: { invoice: invNo, check: { ...checkSeqByBank }, receipt: rcptNo, bill: billNo },
        };
        const tb = trialBalance(partialData, monthEnd);
        const arRow = tb.find((r) => r.account.id === IDS.ar);
        const apRow = tb.find((r) => r.account.id === IDS.ap);
        const snapAr = arRow ? Math.max(0, arRow.debit - arRow.credit) : 0;
        const snapAp = apRow ? Math.max(0, apRow.credit - apRow.debit) : 0;
        const prevThrough = closeHistory.at(-1)?.through ?? "";
        closeHistory.push({
          through: monthEnd,
          closedAt: finishedMs + 3_600_000,
          journalId: jCloseId,
          packetPrinted: true,
          ...(isFyClose ? { fiscalYearClosed: true } : {}),
          banks: closeBanks,
          ar: snapAr,
          ap: snapAp,
          tbDebit: tb.reduce((s, r) => s + r.debit, 0),
          tbCredit: tb.reduce((s, r) => s + r.credit, 0),
        });
        audit.push({
          id: `aud-close-${periodTag}`,
          at: finishedMs + 3_600_000,
          who: "Seed",
          action: "close",
          detail: isFyClose
            ? `Closed FY ${y} through ${monthEnd} (all 10 banks reconciled).`
            : `Closed period through ${monthEnd} (all 10 banks reconciled).`,
          old: prevThrough,
          new: monthEnd,
        });
        resetPeriodLines();
      }
    }
  }

  // 8) Live December 2026 activity (Dec 1 – Dec 4, 2026 — open period across all 5 banks + 3 -SK vaults)
  {
    const custA = customers[0]!;
    const custB = customers[1]!;

    // 8a) Two Dec invoices for Customer A settled together by 1 grouped multi-invoice check into BDO-SK (held in safekeeping)
    const decInv1Id = `inv-${seq++}`;
    const decInv1Num = `INV-${invNo++}`;
    const decInv1Sub = P(185_000);
    const decInv1Vat = Math.round(decInv1Sub * 0.12);
    const decInv1Tot = decInv1Sub + decInv1Vat;
    const jrnDecInv1 = `jrn-${decInv1Id}`;
    pushJournal(jrnDecInv1, {
      date: "2026-12-01",
      description: `Invoice ${decInv1Num} — ${custA.name}`,
      sourceType: "invoice",
      sourceId: decInv1Id,
      lines: [
        { accountId: IDS.ar, debit: decInv1Tot, credit: 0, memo: custA.name },
        { accountId: IDS.sales, debit: 0, credit: decInv1Sub, memo: decInv1Num },
        { accountId: IDS.outputVat, debit: 0, credit: decInv1Vat, memo: "12% Output VAT" },
      ],
    });

    const decInv2Id = `inv-${seq++}`;
    const decInv2Num = `INV-${invNo++}`;
    const decInv2Sub = P(112_500);
    const decInv2Vat = Math.round(decInv2Sub * 0.12);
    const decInv2Tot = decInv2Sub + decInv2Vat;
    const jrnDecInv2 = `jrn-${decInv2Id}`;
    pushJournal(jrnDecInv2, {
      date: "2026-12-02",
      description: `Invoice ${decInv2Num} — ${custA.name}`,
      sourceType: "invoice",
      sourceId: decInv2Id,
      lines: [
        { accountId: IDS.ar, debit: decInv2Tot, credit: 0, memo: custA.name },
        { accountId: IDS.sales, debit: 0, credit: decInv2Sub, memo: decInv2Num },
        { accountId: IDS.outputVat, debit: 0, credit: decInv2Vat, memo: "12% Output VAT" },
      ],
    });

    const grpRcptId = `rcpt-${seq++}`;
    const grpJrnId = `jrn-${grpRcptId}`;
    const grpRNum = `OR-${rcptNo++}`;
    const grpPay1Id = `ipay-${seq++}`;
    const grpPay2Id = `ipay-${seq++}`;
    const grpTotal = decInv1Tot + decInv2Tot;
    pushJournal(grpJrnId, {
      date: "2026-12-03",
      description: `Check CHK-202612-GRP Payment ${decInv1Num}, ${decInv2Num} — ${custA.name}`,
      sourceType: "payment",
      sourceId: grpRcptId,
      lines: [
        { accountId: IDS.cashBdoSk, debit: grpTotal, credit: 0, memo: `${decInv1Num}, ${decInv2Num}` },
        { accountId: IDS.ar, debit: 0, credit: grpTotal, memo: custA.name },
      ],
    });
    receipts.push({
      id: grpRcptId,
      number: grpRNum,
      kind: "payment",
      date: "2026-12-03",
      postDate: "2026-12-03",
      bankId: IDS.bdoSk,
      customerId: custA.id,
      receivedFrom: custA.name,
      invoiceId: decInv1Id,
      paymentId: grpPay1Id,
      applications: [
        { invoiceId: decInv1Id, paymentId: grpPay1Id, amount: decInv1Tot },
        { invoiceId: decInv2Id, paymentId: grpPay2Id, amount: decInv2Tot },
      ],
      amount: grpTotal,
      taxRate: 0,
      lines: [],
      method: "check",
      checkNumber: "CHK-202612-GRP",
      status: "posted",
      recon: "pending",
      memo: `Grouped check payment for ${decInv1Num}, ${decInv2Num}`,
      journalId: grpJrnId,
      sortOrder: receipts.length,
      createdAt: createdTick,
    });
    invoices.push(
      {
        id: decInv1Id,
        number: decInv1Num,
        customerId: custA.id,
        date: "2026-12-01",
        dueDate: "2026-12-16",
        status: "paid",
        taxRate: 12,
        notes: "PH VAT trade invoice (2026-12)",
        journalId: jrnDecInv1,
        lines: [
          { id: `${decInv1Id}-l1`, description: "Marine valve & rigging assembly", quantity: 2, unitPrice: P(82_500) },
          { id: `${decInv1Id}-l2`, description: "Port delivery & cranage", quantity: 1, unitPrice: P(20_000) },
        ],
        payments: [{ id: grpPay1Id, date: "2026-12-03", amount: decInv1Tot, bankId: IDS.bdoSk, journalId: grpJrnId }],
      },
      {
        id: decInv2Id,
        number: decInv2Num,
        customerId: custA.id,
        date: "2026-12-02",
        dueDate: "2026-12-17",
        status: "paid",
        taxRate: 12,
        notes: "PH VAT trade invoice (2026-12)",
        journalId: jrnDecInv2,
        lines: [
          { id: `${decInv2Id}-l1`, description: "Galvanized deck hardware lot", quantity: 3, unitPrice: P(37_500) },
        ],
        payments: [{ id: grpPay2Id, date: "2026-12-03", amount: decInv2Tot, bankId: IDS.bdoSk, journalId: grpJrnId }],
      },
    );

    // 8b) Open Dec 3 VAT invoice (Current AR)
    const decInv3Id = `inv-${seq++}`;
    const decInv3Num = `INV-${invNo++}`;
    const decInv3Sub = P(210_000);
    const decInv3Vat = Math.round(decInv3Sub * 0.12);
    const decInv3Tot = decInv3Sub + decInv3Vat;
    const jrnDecInv3 = `jrn-${decInv3Id}`;
    pushJournal(jrnDecInv3, {
      date: "2026-12-03",
      description: `Invoice ${decInv3Num} — ${custB.name}`,
      sourceType: "invoice",
      sourceId: decInv3Id,
      lines: [
        { accountId: IDS.ar, debit: decInv3Tot, credit: 0, memo: custB.name },
        { accountId: IDS.sales, debit: 0, credit: decInv3Sub, memo: decInv3Num },
        { accountId: IDS.outputVat, debit: 0, credit: decInv3Vat, memo: "12% Output VAT" },
      ],
    });
    invoices.push({
      id: decInv3Id,
      number: decInv3Num,
      customerId: custB.id,
      date: "2026-12-03",
      dueDate: "2026-12-18",
      status: "sent",
      taxRate: 12,
      notes: "PH VAT trade invoice (2026-12)",
      journalId: jrnDecInv3,
      lines: [
        { id: `${decInv3Id}-l1`, description: "Heavy-duty marine chain & shackles", quantity: 2, unitPrice: P(95_000) },
        { id: `${decInv3Id}-l2`, description: "Regional freight & insurance", quantity: 1, unitPrice: P(20_000) },
      ],
      payments: [],
    });

    // 8c) Dec 2 partial customer check on late-Nov invoice (due Dec 1) held in UB-SK (3rd active -SK vault)
    const novInv = invoices.find((i) => i.id === novDueDec1InvId);
    if (novInv) {
      const novCust = customers.find((c) => c.id === novInv.customerId) ?? custB;
      const novSub = novInv.lines.reduce((s, l) => s + Math.round(l.quantity * l.unitPrice), 0);
      const novTot = novSub + Math.round(novSub * (novInv.taxRate / 100));
      const partAmt = Math.round(novTot * 0.5);
      const partRcptId = `rcpt-${seq++}`;
      const partJrnId = `jrn-${partRcptId}`;
      const partPayId = `ipay-${seq++}`;
      const partRNum = `OR-${rcptNo++}`;
      pushJournal(partJrnId, {
        date: "2026-12-02",
        description: `Payment ${partRNum} — ${novCust.name}`,
        sourceType: "payment",
        sourceId: partRcptId,
        lines: [
          { accountId: IDS.cashUbSk, debit: partAmt, credit: 0, memo: novInv.number },
          { accountId: IDS.ar, debit: 0, credit: partAmt, memo: novCust.name },
        ],
      });
      novInv.payments.push({ id: partPayId, date: "2026-12-02", amount: partAmt, bankId: IDS.ubSk, journalId: partJrnId });
      novInv.status = "partial";
      receipts.push({
        id: partRcptId,
        number: partRNum,
        kind: "payment",
        date: "2026-12-02",
        postDate: "2026-12-02",
        bankId: IDS.ubSk,
        customerId: novCust.id,
        receivedFrom: novCust.name,
        invoiceId: novInv.id,
        paymentId: partPayId,
        amount: partAmt,
        taxRate: 0,
        lines: [],
        method: "check",
        checkNumber: "CHK-202612-UB",
        status: "posted",
        recon: "pending",
        memo: `Partial check payment for ${novInv.number}`,
        journalId: partJrnId,
        sortOrder: receipts.length,
        createdAt: createdTick,
      });
    }

    // 8d) Two Dec cash/card sales (PNB & RCBC) with 12% Output VAT
    const decSales = [
      { date: "2026-12-01", bankId: IDS.pnb, acctId: IDS.cashPnb, cust: customers[2]!, sub: P(64_000), method: "card" as ReceiptMethod, ref: "POS-1201", recon: "cleared" as ReconStatus },
      { date: "2026-12-03", bankId: IDS.rcbc, acctId: IDS.cashRcbc, cust: customers[3]!, sub: P(52_000), method: "cash" as ReceiptMethod, ref: "", recon: "pending" as ReconStatus },
    ];
    for (const s of decSales) {
      const vat = Math.round(s.sub * 0.12);
      const gross = s.sub + vat;
      const rcptId = `rcpt-${seq++}`;
      const jrnId = `jrn-${rcptId}`;
      const rNum = `OR-${rcptNo++}`;
      pushJournal(jrnId, {
        date: s.date,
        description: `Cash sale ${rNum} — ${s.cust.name}`,
        sourceType: "receipt",
        sourceId: rcptId,
        lines: [
          { accountId: s.acctId, debit: gross, credit: 0, memo: rNum },
          { accountId: IDS.sales, debit: 0, credit: s.sub, memo: "Counter trade sale" },
          { accountId: IDS.outputVat, debit: 0, credit: vat, memo: "12% Output VAT" },
        ],
      });
      receipts.push({
        id: rcptId,
        number: rNum,
        kind: "cash-sale",
        date: s.date,
        postDate: s.date,
        bankId: s.bankId,
        customerId: s.cust.id,
        receivedFrom: s.cust.name,
        amount: gross,
        taxRate: 12,
        lines: [{ id: `${rcptId}-l1`, description: "Counter hardware & marine supply sale", quantity: 1, unitPrice: s.sub }],
        method: s.method,
        checkNumber: s.ref,
        status: "posted",
        recon: s.recon,
        memo: "Counter hardware & marine supply sale",
        journalId: jrnId,
        sortOrder: receipts.length,
        createdAt: createdTick,
      });
    }

    // 8e) Two Dec vendor bills (12% Input VAT): Dec 1 paid from UB, Dec 3 open AP
    const decBill1Id = `bill-${seq++}`;
    const decBill1Num = `BILL-${billNo++}`;
    const decBill1Base = P(68_000);
    const decBill1Vat = Math.round(decBill1Base * 0.12);
    const decBill1Tot = decBill1Base + decBill1Vat;
    const jrnDecBill1 = `jrn-${decBill1Id}`;
    const vendFleet = vendors[6]!;
    pushJournal(jrnDecBill1, {
      date: "2026-12-01",
      description: `Bill ${decBill1Num} — ${vendFleet.name}`,
      sourceType: "bill",
      sourceId: decBill1Id,
      lines: [
        { accountId: IDS.opex, debit: decBill1Base, credit: 0, memo: vendFleet.name },
        { accountId: IDS.inputVat, debit: decBill1Vat, credit: 0, memo: "12% Input VAT" },
        { accountId: IDS.ap, debit: 0, credit: decBill1Tot, memo: decBill1Num },
      ],
    });
    const decBpId = `bpay-${seq++}`;
    const jrnDecBp = `jrn-${decBpId}`;
    pushJournal(jrnDecBp, {
      date: "2026-12-02",
      description: `Pay ${decBill1Num} — ${vendFleet.name}`,
      sourceType: "bill-payment",
      sourceId: decBpId,
      lines: [
        { accountId: IDS.ap, debit: decBill1Tot, credit: 0, memo: decBill1Num },
        { accountId: IDS.cashUb, debit: 0, credit: decBill1Tot, memo: "UB" },
      ],
    });
    bills.push({
      id: decBill1Id,
      number: decBill1Num,
      vendorId: vendFleet.id,
      date: "2026-12-01",
      dueDate: "2026-12-16",
      amount: decBill1Tot,
      accountId: IDS.opex,
      status: "paid",
      memo: `${vendFleet.name} (2026-12)`,
      reference: "SI-202612-1",
      taxRate: 12,
      payments: [{ id: decBpId, date: "2026-12-02", amount: decBill1Tot, bankId: IDS.ub, journalId: jrnDecBp, recon: "cleared" }],
      journalId: jrnDecBill1,
      sortOrder: bills.length,
    });

    const decBill2Id = `bill-${seq++}`;
    const decBill2Num = `BILL-${billNo++}`;
    const decBill2Base = P(44_000);
    const decBill2Vat = Math.round(decBill2Base * 0.12);
    const decBill2Tot = decBill2Base + decBill2Vat;
    const jrnDecBill2 = `jrn-${decBill2Id}`;
    const vendFreight = vendors[8]!;
    pushJournal(jrnDecBill2, {
      date: "2026-12-03",
      description: `Bill ${decBill2Num} — ${vendFreight.name}`,
      sourceType: "bill",
      sourceId: decBill2Id,
      lines: [
        { accountId: IDS.opex, debit: decBill2Base, credit: 0, memo: vendFreight.name },
        { accountId: IDS.inputVat, debit: decBill2Vat, credit: 0, memo: "12% Input VAT" },
        { accountId: IDS.ap, debit: 0, credit: decBill2Tot, memo: decBill2Num },
      ],
    });
    bills.push({
      id: decBill2Id,
      number: decBill2Num,
      vendorId: vendFreight.id,
      date: "2026-12-03",
      dueDate: "2026-12-18",
      amount: decBill2Tot,
      accountId: IDS.opex,
      status: "open",
      memo: `${vendFreight.name} (2026-12)`,
      reference: "SI-202612-2",
      taxRate: 12,
      payments: [],
      journalId: jrnDecBill2,
      sortOrder: bills.length,
    });

    // 8f) Three Dec vendor checks (Dec 1 pending w/ 12% Input VAT on UB, Dec 2 cleared on BDO, Dec 4 PDC on RCBC)
    const decChk1Id = `chk-${seq++}`;
    const decChk1Num = nextCheckNum(IDS.ub);
    const jrnDecChk1 = `jrn-${decChk1Id}`;
    const vendHvac = vendors[44]!;
    const decChk1Net = P(24_750);
    const decChk1Vat = P(2_970);
    const decChk1Tot = decChk1Net + decChk1Vat;
    pushJournal(jrnDecChk1, {
      date: "2026-12-01",
      description: `Check #${decChk1Num} — ${vendHvac.name}`,
      sourceType: "check",
      sourceId: decChk1Id,
      lines: [
        { accountId: IDS.opex, debit: decChk1Net, credit: 0, memo: vendHvac.name },
        { accountId: IDS.inputVat, debit: decChk1Vat, credit: 0, memo: "12% Input VAT" },
        { accountId: IDS.cashUb, debit: 0, credit: decChk1Tot, memo: `Check #${decChk1Num}` },
      ],
    });
    checks.push({
      id: decChk1Id,
      bankId: IDS.ub,
      checkNumber: decChk1Num,
      payee: vendHvac.name,
      vendorId: vendHvac.id,
      issueDate: "2026-12-01",
      postDate: "2026-12-01",
      amount: decChk1Tot,
      status: "pending",
      recon: "pending",
      taxRate: 12,
      memo: "Warehouse HVAC preventive maintenance",
      accountId: IDS.opex,
      journalId: jrnDecChk1,
      createdAt: createdTick,
    });

    const decChk2Id = `chk-${seq++}`;
    const decChk2Num = nextCheckNum(IDS.bdo);
    const jrnDecChk2 = `jrn-${decChk2Id}`;
    const vendSteel = vendors[10]!;
    const decChk2Amt = P(38_500);
    pushJournal(jrnDecChk2, {
      date: "2026-12-02",
      description: `Check #${decChk2Num} — ${vendSteel.name}`,
      sourceType: "check",
      sourceId: decChk2Id,
      lines: [
        { accountId: IDS.opex, debit: decChk2Amt, credit: 0, memo: vendSteel.name },
        { accountId: IDS.cashBdo, debit: 0, credit: decChk2Amt, memo: `Check #${decChk2Num}` },
      ],
    });
    checks.push({
      id: decChk2Id,
      bankId: IDS.bdo,
      checkNumber: decChk2Num,
      payee: vendSteel.name,
      vendorId: vendSteel.id,
      issueDate: "2026-12-02",
      postDate: "2026-12-02",
      amount: decChk2Amt,
      status: "cleared",
      recon: "cleared",
      memo: "Steel fabrication consumables",
      accountId: IDS.opex,
      journalId: jrnDecChk2,
      createdAt: createdTick,
    });

    const decChk3Id = `chk-${seq++}`;
    const decChk3Num = nextCheckNum(IDS.rcbc);
    const jrnDecChk3 = `jrn-${decChk3Id}`;
    const vendSec = vendors[28]!;
    const decChk3Amt = P(32_000);
    pushJournal(jrnDecChk3, {
      date: "2026-12-04",
      description: `Check #${decChk3Num} — ${vendSec.name}`,
      sourceType: "check",
      sourceId: decChk3Id,
      lines: [
        { accountId: IDS.opex, debit: decChk3Amt, credit: 0, memo: vendSec.name },
        { accountId: IDS.cashRcbc, debit: 0, credit: decChk3Amt, memo: `Check #${decChk3Num}` },
      ],
    });
    checks.push({
      id: decChk3Id,
      bankId: IDS.rcbc,
      checkNumber: decChk3Num,
      payee: vendSec.name,
      vendorId: vendSec.id,
      issueDate: "2026-12-04",
      postDate: "2026-12-12",
      amount: decChk3Amt,
      status: "pending",
      recon: "pending",
      memo: "Pier 14 security retainer (PDC)",
      accountId: IDS.opex,
      journalId: jrnDecChk3,
      createdAt: createdTick,
    });

    // 8g) Direct Dec 3 bank expense on BPI so all 5 operating banks have live Dec activity
    const decExpId = `jrn-exp-dec-${seq++}`;
    pushJournal(
      decExpId,
      {
        date: "2026-12-03",
        description: "Manila Harbor Port Services — Port handling & arrastre",
        sourceType: "expense",
        sourceId: decExpId,
        lines: [
          { accountId: IDS.opex, debit: P(14_500), credit: 0, memo: "Port handling & arrastre" },
          { accountId: IDS.cashBpi, debit: 0, credit: P(14_500), memo: "BPI online payment" },
        ],
      },
      { recon: "pending", reconByBank: { [IDS.bpi]: "pending" } },
    );
  }

  const budgetItems: BudgetItem[] = [
    { id: "bud-sales", name: "Wholesale trade collections", kind: "inflow", amount: P(1_650_000), cadence: "monthly", startMonth: "2026-01", accountId: IDS.sales },
    { id: "bud-pay", name: "Monthly & semi-monthly staff payroll", kind: "outflow", amount: P(1_180_000), cadence: "monthly", startMonth: "2026-01", accountId: IDS.payroll },
    { id: "bud-rent", name: "Warehouse & office rent", kind: "outflow", amount: P(55_000), cadence: "monthly", startMonth: "2026-01", accountId: IDS.rent },
    { id: "bud-util", name: "Power, water & fiber", kind: "outflow", amount: P(32_000), cadence: "monthly", startMonth: "2026-01", accountId: IDS.utilities },
    { id: "bud-tax", name: "BIR VAT & statutory remittances", kind: "outflow", amount: P(280_000), cadence: "monthly", startMonth: "2026-01", accountId: IDS.birWht },
  ];

  const recurrences: RecurringItem[] = [
    {
      id: "rec-rent",
      name: "Ayala Land Warehouse Rent",
      kind: "bill",
      dayOfMonth: 5,
      nextDate: "2026-12-05",
      vendorId: vendors[5].id,
      bankId: IDS.bdo,
      accountId: IDS.rent,
      amount: P(55_000),
      taxRate: 12,
      memo: "Monthly warehouse lease (VATable)",
      active: true,
    },
    {
      id: "rec-power",
      name: "Meralco Commercial Power",
      kind: "bill",
      dayOfMonth: 10,
      nextDate: "2026-12-10",
      vendorId: vendors[0].id,
      bankId: IDS.ub,
      accountId: IDS.utilities,
      amount: P(28_000),
      taxRate: 12,
      memo: "Monthly warehouse power (VATable)",
      active: true,
    },
    {
      id: "rec-security",
      name: "Harbor Security Agency Retainer",
      kind: "check",
      dayOfMonth: 31,
      nextDate: "2026-12-31",
      vendorId: vendors[28].id,
      bankId: IDS.pnb,
      accountId: IDS.opex,
      amount: P(42_000),
      taxRate: 12,
      memo: "End-of-month port security retainer",
      active: true,
    },
  ];

  return {
    settings: {
      ...DEFAULT_SETTINGS,
      companyName: "Pacific Harbor Trading",
      companyAddress: "Pier 14 Logistics Park, Makati / Manila, Philippines",
      companyPhone: "+63 2 8840 2210",
      companyEmail: "treasury@pacificharbor.ph",
      currency: "PHP",
      taxEnabled: true,
      defaultTaxRate: 12,
      modulePhPayroll: true,
      modulePhBirExports: true,
      modulePh13thMonth: true,
      closedThrough: "2026-11-30",
      registerColumns: { ...DEFAULT_SETTINGS.registerColumns },
      modules: { ...DEFAULT_SETTINGS.modules },
      fxRates: [],
    },
    banks,
    accounts,
    customers,
    vendors,
    employees,
    invoices,
    bills,
    receipts,
    checks,
    journals,
    budgetItems,
    recurrences,
    reconHistory,
    closeHistory,
    audit,
    registerOrder: {},
    nextNumbers: {
      invoice: invNo,
      check: checkSeqByBank,
      receipt: rcptNo,
      bill: billNo,
    },
  };
}
