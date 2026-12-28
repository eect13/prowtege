import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Copy, ExternalLink, Printer } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { CpaHealthCard } from "@/components/cpa-health-card";
import { TaxDisclaimer } from "@/components/tax-disclaimer";
import { copyMoneyEntries, copyText, useContextMenu } from "@/components/context-menu-provider";
import { DateInput } from "@/components/date-input";
import { CardMoreButton } from "@/components/card-actions";
import { CardGrid, DocCards } from "@/components/doc-cards";
import { CsvButton } from "@/components/export-menu";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters } from "@/components/list-filters";
import { SmartDataTable } from "@/components/smart-data-table";
import { StatCard, StatStrip } from "@/components/stat-strip";
import { ReportsPrint } from "@/components/period-print";
import { Money } from "@/components/money";
import { requestPrint } from "@/components/print-preview";
import { SortHeader } from "@/components/sort-header";
import { listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { useColWidths } from "@/components/use-col-widths";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { ListViewMenu } from "@/components/list-view-menu";
import { useListView } from "@/components/view-toggle";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AGE_LABEL,
  AGE_ORDER,
  agingTotals,
  apAging,
  arAging,
  type AgingRow,
} from "@/lib/finance/aging";
import { balanceSheetRows, cashFlowRows, employeeRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { formatDate, todayIso } from "@/lib/finance/format";
import { useGlobalPeriod } from "@/lib/period-store";
import { useReportViewCount, useSyncBusyStatus } from "@/components/status-bar";
import {
  balanceSheet,
  cashByBankId,
  cashFlowStatement,
  fiscalStartOn,
  incomeStatement,
  trialBalance,
  vatBalances,
  type BalanceSheetReport,
  type CashFlowReport,
} from "@/lib/finance/ledger";
import {
  BIR_BOOKS_DISCLAIMER,
  thirteenthMonthCsvRows,
  thirteenthMonthEstimates,
  vatSummaryRows,
  withholding1601cMonthlySummary,
  withholding1601cRows,
} from "@/lib/finance/tax/ph-bir";
import { VAT_BOOKS_DISCLAIMER, genericVatCsvRows } from "@/lib/finance/tax/generic-vat";
import {
  payrollRemittance,
  remittanceIsEmpty,
  rosterStatutoryCsvRows,
  rosterStatutoryEstimate,
} from "@/lib/finance/tax/ph-payroll";
import { auBasCsvRows } from "@/lib/finance/tax/au-bas";
import { sgCpfCsvRows } from "@/lib/finance/tax/sg-cpf";
import { ukPayeCsvRows } from "@/lib/finance/tax/uk-paye";
import { usW2CsvRows } from "@/lib/finance/tax/us-payroll";
import {
  FxPanel,
  GenericVatWorkbook,
  RegionalPayrollSections,
} from "@/components/regional-reports";
import { modulesOf, type Account } from "@/lib/finance/types";
import { openProps, openTxn } from "@/lib/finance/open-record";
import { sortEntries, type SortDir } from "@/lib/finance/sort";
import { useFinanceData } from "@/lib/finance/store";
import { packedThrough } from "@/lib/finance/year-archive";

export const Route = createFileRoute("/reports")({ component: ReportsPage });

const AGE_CHIPS = [
  { id: "party", label: "Party" },
  { id: "number", label: "No." },
  { id: "due", label: "Due" },
  { id: "age", label: "Age" },
  { id: "amount", label: "Open" },
] as const;
const AGE_VIS_IDS = AGE_CHIPS.map((c) => c.id);
const TB_CHIPS = [
  { id: "account", label: "Account" },
  { id: "debit", label: "Debit" },
  { id: "credit", label: "Credit" },
] as const;
const TB_VIS_IDS = TB_CHIPS.map((c) => c.id);
const PL_CHIPS = [
  { id: "account", label: "Account" },
  { id: "amount", label: "Amount" },
] as const;
const PL_VIS_IDS = PL_CHIPS.map((c) => c.id);

const EMPTY_BS: BalanceSheetReport = {
  assets: [],
  liabilities: [],
  equity: [],
  totalAssets: 0,
  totalLiabilities: 0,
  totalEquity: 0,
  currentEarnings: 0,
  totalLiabilitiesAndEquity: 0,
  balanced: true,
};
const EMPTY_CF: CashFlowReport = {
  beginningCash: 0,
  endingCash: 0,
  netChange: 0,
  operating: [],
  investing: [],
  financing: [],
  netOperating: 0,
  netInvesting: 0,
  netFinancing: 0,
  reconciled: true,
};
const EMPTY_PL: ReturnType<typeof incomeStatement> = {
  income: 0,
  expense: 0,
  net: 0,
  byAccount: [],
};

function ReportsPage() {
  const data = useFinanceData();
  const settings = data.settings;
  const mods = modulesOf(settings);
  const showPhPayroll = mods.phPayroll;
  const show13th = mods.ph13thMonth;
  const showBir = mods.phBirExports;
  const showFx = mods.multiCurrency;
  const showPayrollTab =
    showPhPayroll ||
    show13th ||
    showBir ||
    mods.usPayroll ||
    mods.sgCpf ||
    mods.auBas ||
    mods.ukPaye;
  const globalPeriod = useGlobalPeriod();
  const [asOf, setAsOf] = useState(() => globalPeriod.to || todayIso());
  useEffect(() => {
    setAsOf(globalPeriod.to || todayIso());
  }, [globalPeriod.to]);
  const vatCheck = useMemo(
    () => (settings.taxEnabled ? null : vatBalances(data, asOf)),
    [settings.taxEnabled, data, asOf],
  );
  const showVatTab =
    Boolean(settings.taxEnabled) ||
    Boolean(
      vatCheck && (vatCheck.output !== 0 || vatCheck.input !== 0 || vatCheck.netPayable !== 0),
    );
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [ageSide, setAgeSide] = useState<"all" | "ar" | "ap">("all");
  const [ageBucket, setAgeBucket] = useState<"all" | (typeof AGE_ORDER)[number]>("all");
  const [tbType, setTbType] = useState<"all" | Account["type"]>("all");
  const [plType, setPlType] = useState<"all" | "income" | "expense">("all");
  const [tab, setTab] = useState("aging");
  const [reportPending, startReportTransition] = useTransition();
  useSyncBusyStatus(reportPending, "Computing report…");
  const selectReportTab = (next: string) => {
    startReportTransition(() => {
      setTab(next);
      setQuery("");
    });
  };
  useEffect(() => {
    if (
      (!showPayrollTab && tab === "payroll") ||
      (!showFx && tab === "fx") ||
      (!showVatTab && tab === "vat")
    ) {
      setTab("aging");
    }
  }, [showPayrollTab, showFx, showVatTab, tab]);
  const ageVis = useColVisible("prowtege-aging-vis", AGE_VIS_IDS);
  const tbVis = useColVisible("prowtege-tb-vis", TB_VIS_IDS);
  const plVis = useColVisible("prowtege-pl-vis", PL_VIS_IDS);
  const [ageView, setAgeView] = useListView("reports-aging");
  const [tbView, setTbView] = useListView("reports-tb");
  const [plView, setPlView] = useListView("reports-pl");
  const ageFitAr = useRef<(() => void) | null>(null);
  const ageFitAp = useRef<(() => void) | null>(null);
  const ageResetAr = useRef<(() => void) | null>(null);
  const ageResetAp = useRef<(() => void) | null>(null);
  const tbFit = useRef<(() => void) | null>(null);
  const tbReset = useRef<(() => void) | null>(null);
  const plFit = useRef<(() => void) | null>(null);
  const plReset = useRef<(() => void) | null>(null);
  const [ageSortVal, setAgeSortVal] = useState("due:asc");
  const [tbSortVal, setTbSortVal] = useState("account:asc");
  const [plSortVal, setPlSortVal] = useState("account:asc");

  const tb = useMemo(() => (tab === "tb" ? trialBalance(data, asOf) : []), [tab, data, asOf]);
  const plFrom = useMemo(() => {
    if (globalPeriod.preset === "all") return "";
    if (globalPeriod.from && (!asOf || globalPeriod.from <= asOf)) return globalPeriod.from;
    return fiscalStartOn(data, asOf);
  }, [globalPeriod.preset, globalPeriod.from, asOf, data]);
  const pl = useMemo(
    () => (tab === "pl" ? incomeStatement(data, asOf, plFrom) : EMPTY_PL),
    [tab, data, asOf, plFrom],
  );
  const bs = useMemo(() => (tab === "bs" ? balanceSheet(data, asOf) : EMPTY_BS), [tab, data, asOf]);
  const cf = useMemo(
    () => (tab === "cf" ? cashFlowStatement(data, plFrom, asOf) : EMPTY_CF),
    [tab, data, plFrom, asOf],
  );
  const {
    spendable: cashSpendable,
    safekeeping: cashSafekeeping,
    total: cashTotal,
  } = useMemo(() => {
    if (tab !== "tb") return { spendable: 0, safekeeping: 0, total: 0 };
    const byBank = cashByBankId(data, asOf);
    let spendable = 0;
    let safekeeping = 0;
    let total = 0;
    for (const bank of data.banks) {
      const bal = byBank[bank.id] ?? 0;
      if (bank.archived && (!asOf || bal === 0)) continue;
      total += bal;
      if (bank.isSafekeeping) safekeeping += bal;
      else spendable += bal;
    }
    return { spendable, safekeeping, total };
  }, [tab, data, asOf]);
  const debit = useMemo(() => tb.reduce((s, r) => s + r.debit, 0), [tb]);
  const credit = useMemo(() => tb.reduce((s, r) => s + r.credit, 0), [tb]);
  const ar = useMemo(() => (tab === "aging" ? arAging(data, asOf) : []), [tab, data, asOf]);
  const ap = useMemo(() => (tab === "aging" ? apAging(data, asOf) : []), [tab, data, asOf]);
  const q = deferredQuery.trim().toLowerCase();
  const arVisible = useMemo(
    () =>
      ar.filter((r) => {
        if (ageSide === "ap") return false;
        if (ageBucket !== "all" && r.bucket !== ageBucket) return false;
        if (q && ![r.party, r.number].join(" ").toLowerCase().includes(q)) return false;
        return true;
      }),
    [ar, q, ageSide, ageBucket],
  );
  const apVisible = useMemo(
    () =>
      ap.filter((r) => {
        if (ageSide === "ar") return false;
        if (ageBucket !== "all" && r.bucket !== ageBucket) return false;
        if (q && ![r.party, r.number].join(" ").toLowerCase().includes(q)) return false;
        return true;
      }),
    [ap, q, ageSide, ageBucket],
  );
  const tbVisible = useMemo(
    () =>
      tb.filter((r) => {
        if (tbType !== "all" && r.account.type !== tbType) return false;
        if (q && !`${r.account.code} ${r.account.name}`.toLowerCase().includes(q)) return false;
        return true;
      }),
    [tb, q, tbType],
  );
  const plVisible = useMemo(
    () =>
      pl.byAccount.filter((r) => {
        if (plType !== "all" && r.account.type !== plType) return false;
        if (q && !`${r.account.code} ${r.account.name}`.toLowerCase().includes(q)) return false;
        return true;
      }),
    [pl.byAccount, q, plType],
  );
  const plFiltered = plType !== "all" || Boolean(q);
  const plDisplayNet = useMemo(
    () =>
      plFiltered
        ? plVisible.reduce((s, r) => s + (r.account.type === "expense" ? -r.amount : r.amount), 0)
        : pl.net,
    [plFiltered, plVisible, pl.net],
  );
  const buildPayrollCsvRows = () => {
    const yr = Number((asOf || todayIso()).slice(0, 4)) || new Date().getFullYear();
    const yrStart = `${yr}-01-01`;
    if (showPhPayroll) {
      const p = payrollRemittance(data, asOf);
      if (!remittanceIsEmpty(p)) {
        return [
          { Code: "2211", Account: "SSS Payable", Balance: p.sss / 100 },
          { Code: "2212", Account: "PhilHealth Payable", Balance: p.philhealth / 100 },
          { Code: "2213", Account: "Pag-IBIG Payable", Balance: p.pagibig / 100 },
          { Code: "2214", Account: "Withholding Tax Payable", Balance: p.wht / 100 },
          { Code: "2210", Account: "Other withholdings", Balance: p.other / 100 },
          { Code: "5310", Account: "Employer contributions", Balance: p.employer / 100 },
        ];
      }
      const roster = rosterStatutoryEstimate(data);
      if (roster.rows.length > 0) return rosterStatutoryCsvRows(roster);
    }
    if (mods.usPayroll) return usW2CsvRows(data, yr, asOf);
    if (mods.sgCpf) return sgCpfCsvRows(data, yr, asOf);
    if (mods.auBas) return auBasCsvRows(data, yr, asOf);
    if (mods.ukPaye) return ukPayeCsvRows(data, yr, asOf);
    if (show13th) return thirteenthMonthCsvRows(data, yr, asOf);
    if (showBir) return withholding1601cRows(data, yrStart, asOf);
    return employeeRows(data);
  };
  const payrollCount = useMemo(
    () => (tab === "payroll" ? buildPayrollCsvRows().length : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      tab,
      showPhPayroll,
      show13th,
      showBir,
      mods.usPayroll,
      mods.sgCpf,
      mods.auBas,
      mods.ukPaye,
      data,
      asOf,
    ],
  );
  useReportViewCount(
    "report lines",
    tab === "aging"
      ? arVisible.length + apVisible.length
      : tab === "pl"
        ? plVisible.length
        : tab === "bs"
          ? bs.assets.length + bs.liabilities.length + bs.equity.length + 1
          : tab === "cf"
            ? cf.operating.length + cf.investing.length + cf.financing.length
            : tab === "vat"
              ? 3
              : tab === "fx"
                ? settings.fxRates.length
                : tab === "payroll"
                  ? payrollCount
                  : tbVisible.length,
  );
  const packed = packedThrough(data);

  return (
    <AppShell
      title="Reports"
      description="Balance sheet, profit and loss, cash flow, trial balance, VAT, optional regional payroll / tax stubs, FX, and 30/60/90 aging as of a date."
      wide
      actions={
        <>
          <CsvButton
            filename={
              tab === "aging"
                ? `aging-${asOf}.csv`
                : tab === "pl"
                  ? `profit-and-loss-${asOf}.csv`
                  : tab === "bs"
                    ? `balance-sheet-${asOf}.csv`
                    : tab === "cf"
                      ? `cash-flow-${asOf}.csv`
                      : tab === "vat"
                        ? `vat-${asOf}.csv`
                        : tab === "payroll"
                          ? `payroll-${asOf}.csv`
                          : tab === "fx"
                            ? `fx-rates-${asOf}.csv`
                            : `trial-balance-${asOf}.csv`
            }
            rows={() =>
              tab === "aging"
                ? [
                    ...arVisible.map((r) => ({ side: "Receivable", row: r })),
                    ...apVisible.map((r) => ({ side: "Payable", row: r })),
                  ].map(({ side, row: r }) => ({
                    Side: side,
                    Party: r.party,
                    Number: r.number,
                    Due: formatDate(r.dueDate),
                    Bucket: AGE_LABEL[r.bucket],
                    Open: r.amount / 100,
                  }))
                : tab === "pl"
                  ? plVisible.map((r) => ({
                      Code: r.account.code,
                      Account: r.account.name,
                      Type: r.account.type,
                      Amount: (r.account.type === "expense" ? -r.amount : r.amount) / 100,
                    }))
                  : tab === "bs"
                    ? balanceSheetRows(data, asOf)
                    : tab === "cf"
                      ? cashFlowRows(data, plFrom, asOf)
                      : tab === "vat"
                        ? mods.genericVat && !showBir
                          ? genericVatCsvRows(data, asOf)
                          : vatSummaryRows(data, asOf)
                        : tab === "payroll"
                          ? buildPayrollCsvRows()
                          : tab === "fx"
                            ? settings.fxRates.map((fx) => ({
                                From: fx.from,
                                To: fx.to,
                                Rate: fx.rate,
                                AsOf: fx.asOf || asOf,
                              }))
                            : tbVisible.map((r) => ({
                                Code: r.account.code,
                                Account: r.account.name,
                                Type:
                                  r.account.type.slice(0, 1).toUpperCase() +
                                  r.account.type.slice(1),
                                Debit: r.debit / 100,
                                Credit: r.credit / 100,
                              }))
            }
            visible={
              tab === "aging"
                ? ageVis.on
                : tab === "tb"
                  ? tbVis.on
                  : tab === "pl"
                    ? plVis.on
                    : undefined
            }
          />
          <Button asChild variant="outline">
            <Link to="/forecast">Daily bank balances</Link>
          </Button>
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
        </>
      }
    >
      <CpaHealthCard data={data} asOf={asOf} className="mb-4" />
      <div className="mb-4 mx-auto w-full max-w-xs text-center sm:mx-0 sm:text-left">
        <p className="mb-1 text-xs text-muted-foreground">As of</p>
        <DateInput value={asOf} onChange={setAsOf} />
      </div>
      {packed ? (
        <p className="mb-3 text-xs text-muted-foreground">
          Detail through {formatDate(packed)} is in a year file. Balances still include that
          summary.
        </p>
      ) : null}
      <Tabs value={tab} onValueChange={selectReportTab} className="min-w-0 max-w-full">
        <TabsList className="mb-4">
          <TabsTrigger value="aging">Aging</TabsTrigger>
          <TabsTrigger value="tb">Trial balance</TabsTrigger>
          <TabsTrigger value="pl">Profit and loss</TabsTrigger>
          <TabsTrigger value="bs">Balance sheet</TabsTrigger>
          <TabsTrigger value="cf">Cash flow</TabsTrigger>
          {showVatTab ? <TabsTrigger value="vat">VAT</TabsTrigger> : null}
          {showPayrollTab ? <TabsTrigger value="payroll">Payroll</TabsTrigger> : null}
          {showFx ? <TabsTrigger value="fx">FX</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="aging">
          <ListToolbar
            query={query}
            onQuery={setQuery}
            placeholder="Search party or number"
            label="Search aging"
          >
            <ListFilters
              selects={[
                {
                  label: "Side",
                  value: ageSide,
                  options: [
                    { value: "all", label: "Both AR & AP" },
                    { value: "ar", label: "Receivables only" },
                    { value: "ap", label: "Payables only" },
                  ],
                  onChange: (v) => setAgeSide(v as typeof ageSide),
                },
                {
                  label: "Age bucket",
                  value: ageBucket,
                  options: [
                    { value: "all", label: "All buckets" },
                    ...AGE_ORDER.map((b) => ({ value: b, label: AGE_LABEL[b] })),
                  ],
                  onChange: (v) => setAgeBucket(v as typeof ageBucket),
                },
              ]}
              sortValue={ageSortVal}
              sortOptions={[
                { value: "due:asc", label: "Due · soonest" },
                { value: "due:desc", label: "Due · latest" },
                { value: "party:asc", label: "Party A–Z" },
                { value: "party:desc", label: "Party Z–A" },
                { value: "number:asc", label: "No." },
                { value: "age:desc", label: "Age · oldest" },
                { value: "amount:desc", label: "Open · high–low" },
                { value: "amount:asc", label: "Open · low–high" },
              ]}
              onSort={setAgeSortVal}
              onClear={() => {
                setAgeSide("all");
                setAgeBucket("all");
                setAgeSortVal("due:asc");
                setQuery("");
              }}
            />
            <ListViewMenu
              layout={ageView}
              onLayout={setAgeView}
              hiddenCount={ageView === "list" ? ageVis.hiddenCount : undefined}
              extra={ageView === "list" ? viewColumnExtra(AGE_CHIPS, ageVis) : undefined}
              onFitAll={
                ageView === "list"
                  ? () => {
                      ageFitAr.current?.();
                      ageFitAp.current?.();
                    }
                  : undefined
              }
              onResetWidths={
                ageView === "list"
                  ? () => {
                      ageResetAr.current?.();
                      ageResetAp.current?.();
                    }
                  : undefined
              }
            />
          </ListToolbar>
          <div className="reports-aging">
            {ageSide !== "ap" ? (
              <AgingTable
                title="Receivables"
                kind="invoice"
                rows={arVisible}
                currency={settings.currency}
                vis={ageVis}
                layout={ageView}
                sortVal={ageSortVal}
                onSortChange={setAgeSortVal}
                registerFit={(fn) => {
                  ageFitAr.current = fn;
                }}
                registerReset={(fn) => {
                  ageResetAr.current = fn;
                }}
              />
            ) : null}
            {ageSide !== "ar" ? (
              <AgingTable
                title="Payables"
                kind="bill"
                rows={apVisible}
                currency={settings.currency}
                vis={ageVis}
                layout={ageView}
                sortVal={ageSortVal}
                onSortChange={setAgeSortVal}
                registerFit={(fn) => {
                  ageFitAp.current = fn;
                }}
                registerReset={(fn) => {
                  ageResetAp.current = fn;
                }}
              />
            ) : null}
          </div>
        </TabsContent>
        <TabsContent value="tb">
          <ListToolbar
            query={query}
            onQuery={setQuery}
            placeholder="Search account"
            label="Search trial balance"
          >
            <ListFilters
              selects={[
                {
                  label: "Account type",
                  value: tbType,
                  options: [
                    { value: "all", label: "All types" },
                    { value: "asset", label: "Asset" },
                    { value: "liability", label: "Liability" },
                    { value: "equity", label: "Equity" },
                    { value: "income", label: "Income" },
                    { value: "expense", label: "Expense" },
                  ],
                  onChange: (v) => setTbType(v as typeof tbType),
                },
              ]}
              sortValue={tbSortVal}
              sortOptions={[
                { value: "account:asc", label: "Account A–Z" },
                { value: "account:desc", label: "Account Z–A" },
                { value: "debit:desc", label: "Debit · high–low" },
                { value: "credit:desc", label: "Credit · high–low" },
              ]}
              onSort={setTbSortVal}
              onClear={() => {
                setTbType("all");
                setTbSortVal("account:asc");
                setQuery("");
              }}
            />
            <ListViewMenu
              layout={tbView}
              onLayout={setTbView}
              hiddenCount={tbView === "list" ? tbVis.hiddenCount : undefined}
              extra={tbView === "list" ? viewColumnExtra(TB_CHIPS, tbVis) : undefined}
              onFitAll={
                tbView === "list"
                  ? () => {
                      tbFit.current?.();
                    }
                  : undefined
              }
              onResetWidths={
                tbView === "list"
                  ? () => {
                      tbReset.current?.();
                    }
                  : undefined
              }
            />
          </ListToolbar>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p>
              Debits <Money amount={debit} currency={settings.currency} /> · Credits{" "}
              <Money amount={credit} currency={settings.currency} />
              {debit !== credit ? " — out of balance." : ""}
            </p>
            {cashSafekeeping !== 0 ? (
              <p className="text-xs">
                Cash Assets ({asOf ? `as of ${formatDate(asOf)}` : "current"}): Spendable{" "}
                <Money
                  amount={cashSpendable}
                  currency={settings.currency}
                  className="font-medium text-foreground"
                />
                {" · "}In Safekeeping (-SK){" "}
                <Money
                  amount={cashSafekeeping}
                  currency={settings.currency}
                  className="font-medium text-foreground"
                />
                {" · "}Total{" "}
                <Money
                  amount={cashTotal}
                  currency={settings.currency}
                  className="font-medium text-foreground"
                />
              </p>
            ) : null}
          </div>
          <TrialTable
            rows={tbVisible}
            currency={settings.currency}
            vis={tbVis}
            layout={tbView}
            sortVal={tbSortVal}
            onSortChange={setTbSortVal}
            registerFit={(fn) => {
              tbFit.current = fn;
            }}
            registerReset={(fn) => {
              tbReset.current = fn;
            }}
          />
        </TabsContent>
        <TabsContent value="pl">
          <ListToolbar
            query={query}
            onQuery={setQuery}
            placeholder="Search account"
            label="Search profit and loss"
          >
            <ListFilters
              selects={[
                {
                  label: "Category",
                  value: plType,
                  options: [
                    { value: "all", label: "All accounts" },
                    { value: "income", label: "Income" },
                    { value: "expense", label: "Expense" },
                  ],
                  onChange: (v) => setPlType(v as typeof plType),
                },
              ]}
              sortValue={plSortVal}
              sortOptions={[
                { value: "account:asc", label: "Account A–Z" },
                { value: "account:desc", label: "Account Z–A" },
                { value: "amount:desc", label: "Amount · high–low" },
                { value: "amount:asc", label: "Amount · low–high" },
              ]}
              onSort={setPlSortVal}
              onClear={() => {
                setPlType("all");
                setPlSortVal("account:asc");
                setQuery("");
              }}
            />
            <ListViewMenu
              layout={plView}
              onLayout={setPlView}
              hiddenCount={plView === "list" ? plVis.hiddenCount : undefined}
              extra={plView === "list" ? viewColumnExtra(PL_CHIPS, plVis) : undefined}
              onFitAll={
                plView === "list"
                  ? () => {
                      plFit.current?.();
                    }
                  : undefined
              }
              onResetWidths={
                plView === "list"
                  ? () => {
                      plReset.current?.();
                    }
                  : undefined
              }
            />
          </ListToolbar>
          <p className="mb-3 text-xs text-muted-foreground">
            {plFrom
              ? `Profit & loss window: ${formatDate(plFrom)} – ${formatDate(asOf)} (from Global Period)`
              : `Profit & loss window: all dates through ${formatDate(asOf)}`}
          </p>
          <PlTable
            rows={plVisible}
            net={plDisplayNet}
            netLabel={plFiltered ? "Filtered net" : "Net income"}
            currency={settings.currency}
            vis={plVis}
            layout={plView}
            sortVal={plSortVal}
            onSortChange={setPlSortVal}
            registerFit={(fn) => {
              plFit.current = fn;
            }}
            registerReset={(fn) => {
              plReset.current = fn;
            }}
          />
        </TabsContent>
        <TabsContent value="bs">
          <BalanceSheetView
            bs={bs}
            currency={settings.currency}
            query={q}
            onQuery={setQuery}
            asOf={asOf}
          />
        </TabsContent>
        <TabsContent value="cf">
          <CashFlowView
            cf={cf}
            currency={settings.currency}
            query={q}
            onQuery={setQuery}
            from={plFrom}
            to={asOf}
          />
        </TabsContent>
        {showVatTab ? (
          <TabsContent value="vat">
            <TaxDisclaimer compact className="mb-4" />
            <VatPanel
              asOf={asOf}
              currency={settings.currency}
              birExports={showBir}
              genericVat={mods.genericVat}
            />
          </TabsContent>
        ) : null}
        {showPayrollTab ? (
          <TabsContent value="payroll">
            <TaxDisclaimer compact className="mb-4" />
            <PayrollPanel
              asOf={asOf}
              currency={settings.currency}
              showPhPayroll={showPhPayroll}
              show13th={show13th}
              showBir={showBir}
              mods={mods}
            />
          </TabsContent>
        ) : null}
        {showFx ? (
          <TabsContent value="fx">
            <FxPanel asOf={asOf} currency={settings.currency} />
          </TabsContent>
        ) : null}
      </Tabs>
      <ReportsPrint
        asOf={asOf}
        from={plFrom}
        tab={
          tab === "tb" ||
          tab === "pl" ||
          tab === "bs" ||
          tab === "cf" ||
          (tab === "vat" && showVatTab) ||
          (tab === "payroll" && showPayrollTab) ||
          (tab === "fx" && showFx)
            ? tab
            : "aging"
        }
      />
    </AppShell>
  );
}

const AGE_COLS = {
  party: 220,
  number: 128,
  due: 118,
  age: 72,
  amount: 176,
} as const;

const AGE_FIT_LABELS: Record<keyof typeof AGE_COLS, string> = {
  party: "Party",
  number: "No.",
  due: "Due",
  age: "Age",
  amount: "Open",
};

function parseSortVal<K extends string>(
  val: string | undefined,
  fallbackKey: K,
  fallbackDir: SortDir,
): { key: K; dir: SortDir } {
  const [rawKey, rawDir] = (val ?? "").split(":");
  return {
    key: (rawKey || fallbackKey) as K,
    dir: rawDir === "desc" || rawDir === "asc" ? rawDir : fallbackDir,
  };
}

function toggleSortVal<K extends string>(
  currentVal: string,
  col: K,
  ascFirst: readonly K[],
): string {
  const { key, dir } = parseSortVal(currentVal, col, "asc");
  if (key === col) return `${String(col)}:${dir === "asc" ? "desc" : "asc"}`;
  return `${String(col)}:${ascFirst.includes(col) ? "asc" : "desc"}`;
}

function AgingTable({
  title,
  kind,
  rows,
  currency,
  vis,
  layout,
  sortVal,
  onSortChange,
  registerFit,
  registerReset,
}: {
  title: string;
  kind: "invoice" | "bill";
  rows: AgingRow[];
  currency: string;
  vis: ReturnType<typeof useColVisible>;
  layout: "list" | "grid";
  sortVal?: string;
  onSortChange?: (next: string) => void;
  registerFit?: (fitAll: () => void) => void;
  registerReset?: (reset: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const totals = useMemo(() => agingTotals(rows), [rows]);
  const grand = useMemo(() => rows.reduce((s, r) => s + r.amount, 0), [rows]);
  const [localSort, setLocalSort] = useState("due:asc");
  const activeSortVal = sortVal ?? localSort;
  const parsedSort = parseSortVal(activeSortVal, "due", "asc");
  const toggleSort = (col: string) => {
    const next = toggleSortVal(activeSortVal, col, ["party", "number", "due"]);
    setLocalSort(next);
    onSortChange?.(next);
  };
  const getters = useMemo(
    () => ({
      party: (r: AgingRow) => r.party,
      number: (r: AgingRow) => r.number,
      due: (r: AgingRow) => r.dueDate,
      age: (r: AgingRow) => AGE_ORDER.indexOf(r.bucket),
      amount: (r: AgingRow) => r.amount,
    }),
    [],
  );
  const sortedRows = useMemo(
    () => sortEntries(rows, parsedSort.key, parsedSort.dir, getters),
    [rows, parsedSort.key, parsedSort.dir, getters],
  );
  const cols = useColWidths(`prowtege-aging-${kind}-cols`, AGE_COLS);
  const colAligns = useColAligns(
    `prowtege-aging-${kind}-col-aligns`,
    Object.keys(AGE_COLS) as Array<keyof typeof AGE_COLS>,
  );
  const gridRef = useRef<HTMLDivElement>(null);
  const sortedRowIds = useMemo(() => sortedRows.map((r) => r.id), [sortedRows]);
  const pointer = useTableKeyboardFocus({
    ids: sortedRowIds,
    onOpen: (id) => openTxn(kind, id),
  });
  const listVirt = useListVirtualizer(
    sortedRows.length,
    gridRef,
    (index) => sortedRows[index]?.id ?? index,
    48,
    layout === "list",
  );
  function fit(id: keyof typeof AGE_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  const fitAllRef = useRef<() => void>(() => {});
  fitAllRef.current = () => {
    (Object.keys(AGE_COLS) as Array<keyof typeof AGE_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, AGE_FIT_LABELS[id]);
    });
  };
  const resetRef = useRef<() => void>(() => {});
  resetRef.current = () => cols.resetWidths();
  useEffect(() => {
    registerFit?.(() => fitAllRef.current());
    registerReset?.(() => resetRef.current());
  }, [registerFit, registerReset]);
  const visibleKeys = (Object.keys(AGE_COLS) as Array<keyof typeof AGE_COLS>).filter(
    (id) => vis.on[id] !== false,
  );
  const colSpan = Math.max(1, visibleKeys.length);
  const heading = (
    <>
      <h2 className="font-display mb-2 text-lg font-medium">{title}</h2>
      <p className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        {AGE_ORDER.map((bucket) => (
          <span key={bucket}>
            {AGE_LABEL[bucket]} <Money amount={totals[bucket]} currency={currency} />
          </span>
        ))}
      </p>
    </>
  );
  const ageGridRows = useMemo(
    () =>
      sortedRows.map((row) => ({
        id: row.id,
        title: row.party,
        meta: [row.number, formatDate(row.dueDate), AGE_LABEL[row.bucket]]
          .filter(Boolean)
          .join(" · "),
        amount: row.amount,
        currency,
        onOpen: () => openTxn(kind, row.id),
        onContextMenu: (e: React.MouseEvent) => {
          openMenu(e, [
            {
              label: kind === "invoice" ? "Open invoice" : "Open bill",
              icon: <ExternalLink className="size-3.5" />,
              onSelect: () => openTxn(kind, row.id),
            },
            "separator",
            ...copyMoneyEntries(row.amount, currency, "open balance"),
            {
              label: "Copy party name",
              icon: <Copy className="size-3.5" />,
              onSelect: () => void copyText(row.party, "party"),
            },
            {
              label: "Copy number",
              icon: <Copy className="size-3.5" />,
              onSelect: () => void copyText(row.number, "number"),
            },
          ]);
        },
      })),
    [sortedRows, currency, kind, openMenu],
  );
  if (layout === "grid") {
    return (
      <section>
        {heading}
        <div className="space-y-3">
          <DocCards empty="Nothing open." rows={ageGridRows} />
          {rows.length > 0 ? (
            <div className="item-card flex items-center justify-between gap-3">
              <span className="item-card-title font-medium">Total</span>
              <Money
                amount={grand}
                currency={currency}
                className="item-card-amount font-medium tabular-nums"
              />
            </div>
          ) : null}
        </div>
      </section>
    );
  }
  return (
    <section>
      {heading}
      <div
        ref={pointer.bindContainer(gridRef)}
        tabIndex={0}
        className="list-grid list-scroll overflow-auto rounded-2xl table-paper elevation outline-none"
        onMouseDown={(e) => {
          const t = e.target as HTMLElement | null;
          if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
          (e.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
      >
        <table
          ref={cols.tableRef}
          className="text-sm"
          style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
        >
          <colgroup>
            {visibleKeys.map((id) => (
              <col
                key={id}
                className={listColClass(id)}
                style={listColWidthStyle(id, cols.widths[id], true)}
                data-col={id}
              />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              {vis.on.party !== false ? (
                <SortHeader
                  label="Party"
                  column="party"
                  sortKey={parsedSort.key}
                  dir={parsedSort.dir}
                  onToggle={toggleSort}
                  width={cols.widths.party}
                  onWidth={(n) => cols.setWidth("party", n)}
                  onFit={() => fit("party", "Party")}
                  align={colAligns.aligns.party ?? "center"}
                  onAlign={(a) => colAligns.setAlign("party", a)}
                  fill
                />
              ) : null}
              {vis.on.number !== false ? (
                <SortHeader
                  label="No."
                  column="number"
                  sortKey={parsedSort.key}
                  dir={parsedSort.dir}
                  onToggle={toggleSort}
                  width={cols.widths.number}
                  onWidth={(n) => cols.setWidth("number", n)}
                  onFit={() => fit("number", "No.")}
                  align={colAligns.aligns.number ?? "center"}
                  onAlign={(a) => colAligns.setAlign("number", a)}
                  fill={vis.on.party === false}
                />
              ) : null}
              {vis.on.due !== false ? (
                <SortHeader
                  label="Due"
                  column="due"
                  sortKey={parsedSort.key}
                  dir={parsedSort.dir}
                  onToggle={toggleSort}
                  width={cols.widths.due}
                  onWidth={(n) => cols.setWidth("due", n)}
                  onFit={() => fit("due", "Due")}
                  align={colAligns.aligns.due ?? "center"}
                  onAlign={(a) => colAligns.setAlign("due", a)}
                />
              ) : null}
              {vis.on.age !== false ? (
                <SortHeader
                  label="Age"
                  column="age"
                  sortKey={parsedSort.key}
                  dir={parsedSort.dir}
                  onToggle={toggleSort}
                  width={cols.widths.age}
                  onWidth={(n) => cols.setWidth("age", n)}
                  onFit={() => fit("age", "Age")}
                  align={colAligns.aligns.age ?? "center"}
                  onAlign={(a) => colAligns.setAlign("age", a)}
                />
              ) : null}
              {vis.on.amount !== false ? (
                <SortHeader
                  label="Open"
                  column="amount"
                  sortKey={parsedSort.key}
                  dir={parsedSort.dir}
                  onToggle={toggleSort}
                  width={cols.widths.amount}
                  onWidth={(n) => cols.setWidth("amount", n)}
                  onFit={() => fit("amount", "Open")}
                  align={colAligns.aligns.amount ?? "center"}
                  onAlign={(a) => colAligns.setAlign("amount", a)}
                />
              ) : null}
            </tr>
          </thead>
          <tbody>
            {sortedRows.length === 0 ? (
              <tr>
                <td colSpan={colSpan} className="px-3 py-6 text-center text-muted-foreground">
                  Nothing open.
                </td>
              </tr>
            ) : (
              <>
                <VirtPad height={listVirt.padTop} colSpan={colSpan} />
                {listVirt.items.map((v) => {
                  const row = sortedRows[v.index];
                  if (!row) return null;
                  return (
                    <tr
                      key={row.id}
                      className="border-b border-border/70 last:border-0"
                      data-focused={pointer.activeId === row.id ? "true" : undefined}
                      data-row-id={row.id}
                      aria-current={pointer.activeId === row.id ? "true" : undefined}
                      {...openProps(kind, row.id)}
                      onClick={() => pointer.setActiveId(row.id)}
                      onContextMenu={(e) => {
                        pointer.setActiveId(row.id);
                        openMenu(e, [
                          {
                            label: kind === "invoice" ? "Open invoice" : "Open bill",
                            icon: <ExternalLink className="size-3.5" />,
                            onSelect: () => openTxn(kind, row.id),
                          },
                          "separator",
                          ...copyMoneyEntries(row.amount, currency, "open balance"),
                          {
                            label: "Copy party name",
                            icon: <Copy className="size-3.5" />,
                            onSelect: () => void copyText(row.party, "party"),
                          },
                          {
                            label: "Copy number",
                            icon: <Copy className="size-3.5" />,
                            onSelect: () => void copyText(row.number, "number"),
                          },
                        ]);
                      }}
                    >
                      {vis.on.party !== false ? (
                        <td
                          className={cn(
                            "px-3 py-2",
                            alignClass(colAligns.aligns.party ?? "center"),
                          )}
                          data-col="party"
                          data-align={colAligns.aligns.party ?? "center"}
                        >
                          {row.party}
                        </td>
                      ) : null}
                      {vis.on.number !== false ? (
                        <td
                          className={cn(
                            "px-3 py-2 whitespace-nowrap",
                            alignClass(colAligns.aligns.number ?? "center"),
                          )}
                          data-col="number"
                          data-align={colAligns.aligns.number ?? "center"}
                        >
                          {row.number}
                        </td>
                      ) : null}
                      {vis.on.due !== false ? (
                        <td
                          className={cn(
                            "px-3 py-2 whitespace-nowrap",
                            alignClass(colAligns.aligns.due ?? "center"),
                          )}
                          data-col="due"
                          data-align={colAligns.aligns.due ?? "center"}
                        >
                          {formatDate(row.dueDate)}
                        </td>
                      ) : null}
                      {vis.on.age !== false ? (
                        <td
                          className={cn(
                            "px-3 py-2 whitespace-nowrap",
                            alignClass(colAligns.aligns.age ?? "center"),
                          )}
                          data-col="age"
                          data-align={colAligns.aligns.age ?? "center"}
                        >
                          {AGE_LABEL[row.bucket]}
                        </td>
                      ) : null}
                      {vis.on.amount !== false ? (
                        <td
                          className={cn(
                            "px-3 py-2 whitespace-nowrap",
                            alignClass(colAligns.aligns.amount ?? "center"),
                          )}
                          data-col="amount"
                          data-align={colAligns.aligns.amount ?? "center"}
                        >
                          <Money amount={row.amount} currency={currency} />
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
                <VirtPad height={listVirt.padBottom} colSpan={colSpan} />
              </>
            )}
            <tr>
              {vis.on.amount !== false ? (
                visibleKeys.length > 1 ? (
                  <>
                    <td
                      className={cn(
                        "px-3 py-2 font-medium",
                        alignClass(
                          colAligns.alignMode === "smart"
                            ? "left"
                            : (colAligns.aligns.party ?? "center"),
                        ),
                      )}
                      data-align={
                        colAligns.alignMode === "smart"
                          ? "left"
                          : (colAligns.aligns.party ?? "center")
                      }
                      colSpan={visibleKeys.length - 1}
                    >
                      Total
                    </td>
                    <td
                      className={cn(
                        "px-3 py-2 font-medium whitespace-nowrap",
                        alignClass(colAligns.aligns.amount ?? "center"),
                      )}
                      data-col="amount"
                      data-align={colAligns.aligns.amount ?? "center"}
                    >
                      <Money amount={grand} currency={currency} />
                    </td>
                  </>
                ) : (
                  <td
                    className={cn(
                      "px-3 py-2 font-medium whitespace-nowrap",
                      alignClass(colAligns.aligns.amount ?? "center"),
                    )}
                    data-col="amount"
                    data-align={colAligns.aligns.amount ?? "center"}
                  >
                    Total <Money amount={grand} currency={currency} />
                  </td>
                )
              ) : (
                <td className="px-3 py-2 font-medium" colSpan={colSpan}>
                  Total <Money amount={grand} currency={currency} />
                </td>
              )}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

type TbRow = ReturnType<typeof trialBalance>[number];
type PlRow = { account: Account; amount: number };

const TB_COLS = {
  account: 280,
  debit: 176,
  credit: 176,
} as const;

function TrialTable({
  rows,
  currency,
  vis,
  layout,
  sortVal,
  onSortChange,
  registerFit,
  registerReset,
}: {
  rows: TbRow[];
  currency: string;
  vis: ReturnType<typeof useColVisible>;
  layout: "list" | "grid";
  sortVal?: string;
  onSortChange?: (next: string) => void;
  registerFit?: (fitAll: () => void) => void;
  registerReset?: (reset: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const cols = useColWidths("prowtege-tb-cols", TB_COLS);
  const colAligns = useColAligns(
    "prowtege-tb-col-aligns",
    Object.keys(TB_COLS) as Array<keyof typeof TB_COLS>,
  );
  const gridRef = useRef<HTMLDivElement>(null);
  const [localSort, setLocalSort] = useState("account:asc");
  const activeSortVal = sortVal ?? localSort;
  const parsedSort = parseSortVal(activeSortVal, "account", "asc");
  const toggleSort = (col: string) => {
    const next = toggleSortVal(activeSortVal, col, ["account"]);
    setLocalSort(next);
    onSortChange?.(next);
  };
  const getters = useMemo(
    () => ({
      account: (r: TbRow) => `${r.account.code} ${r.account.name}`,
      debit: (r: TbRow) => r.debit,
      credit: (r: TbRow) => r.credit,
    }),
    [],
  );
  const sortedRows = useMemo(
    () => sortEntries(rows, parsedSort.key, parsedSort.dir, getters),
    [rows, parsedSort.key, parsedSort.dir, getters],
  );
  const pointer = useTableKeyboardFocus({
    ids: sortedRows.map((r) => r.account.id),
  });
  const listVirt = useListVirtualizer(
    sortedRows.length,
    gridRef,
    (index) => sortedRows[index]?.account.id ?? index,
    48,
    layout === "list",
  );
  function fit(id: keyof typeof TB_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  const fitAllRef = useRef<() => void>(() => {});
  fitAllRef.current = () => {
    (Object.keys(TB_COLS) as Array<keyof typeof TB_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, id === "account" ? "Account" : id === "debit" ? "Debit" : "Credit");
    });
  };
  const resetRef = useRef<() => void>(() => {});
  resetRef.current = () => cols.resetWidths();
  useEffect(() => {
    registerFit?.(() => fitAllRef.current());
    registerReset?.(() => resetRef.current());
  }, [registerFit, registerReset]);
  const visibleKeys = (Object.keys(TB_COLS) as Array<keyof typeof TB_COLS>).filter(
    (id) => vis.on[id] !== false,
  );
  const colSpan = Math.max(1, visibleKeys.length);
  if (layout === "grid") {
    return (
      <CardGrid
        items={sortedRows}
        empty="No accounts on the trial balance."
        getId={(r) => r.account.id}
      >
        {(row) => {
          const openRowMenu = (e: React.MouseEvent) => {
            openMenu(e, [
              {
                label: "Copy account code & name",
                icon: <Copy className="size-3.5" />,
                onSelect: () => void copyText(`${row.account.code} ${row.account.name}`, "account"),
              },
              ...copyMoneyEntries(
                row.debit || row.credit,
                currency,
                row.debit ? "debit" : "credit",
              ),
            ]);
          };
          return (
            <div className="item-card" onContextMenu={openRowMenu}>
              <div className="flex items-start justify-between gap-2">
                <span className="item-card-title block min-w-0 flex-1 break-words font-medium">
                  <span className="text-muted-foreground">{row.account.code}</span>{" "}
                  {row.account.name}
                </span>
                <CardMoreButton onMenu={openRowMenu} label={`Actions for ${row.account.name}`} />
              </div>
              <div className="item-card-meta mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-muted-foreground">
                <span className="whitespace-nowrap">
                  Debit{" "}
                  {row.debit ? (
                    <Money
                      amount={row.debit}
                      currency={currency}
                      className="font-medium text-foreground tabular-nums"
                    />
                  ) : (
                    "—"
                  )}
                </span>
                <span className="whitespace-nowrap">
                  Credit{" "}
                  {row.credit ? (
                    <Money
                      amount={row.credit}
                      currency={currency}
                      className="font-medium text-foreground tabular-nums"
                    />
                  ) : (
                    "—"
                  )}
                </span>
              </div>
            </div>
          );
        }}
      </CardGrid>
    );
  }
  return (
    <div
      ref={pointer.bindContainer(gridRef)}
      tabIndex={0}
      className="list-grid list-scroll overflow-auto rounded-2xl table-paper elevation outline-none"
      onMouseDown={(e) => {
        const t = e.target as HTMLElement | null;
        if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
        (e.currentTarget as HTMLElement).focus({ preventScroll: true });
      }}
    >
      <table
        ref={cols.tableRef}
        className="text-sm"
        style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
      >
        <colgroup>
          {visibleKeys.map((id) => (
            <col
              key={id}
              className={listColClass(id)}
              style={listColWidthStyle(id, cols.widths[id], true)}
              data-col={id}
            />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            {vis.on.account !== false ? (
              <SortHeader
                label="Account"
                column="account"
                sortKey={parsedSort.key}
                dir={parsedSort.dir}
                onToggle={toggleSort}
                width={cols.widths.account}
                onWidth={(n) => cols.setWidth("account", n)}
                onFit={() => fit("account", "Account")}
                align={colAligns.aligns.account ?? "center"}
                onAlign={(a) => colAligns.setAlign("account", a)}
                fill
              />
            ) : null}
            {vis.on.debit !== false ? (
              <SortHeader
                label="Debit"
                column="debit"
                sortKey={parsedSort.key}
                dir={parsedSort.dir}
                onToggle={toggleSort}
                width={cols.widths.debit}
                onWidth={(n) => cols.setWidth("debit", n)}
                onFit={() => fit("debit", "Debit")}
                align={colAligns.aligns.debit ?? "center"}
                onAlign={(a) => colAligns.setAlign("debit", a)}
                fill={vis.on.account === false}
              />
            ) : null}
            {vis.on.credit !== false ? (
              <SortHeader
                label="Credit"
                column="credit"
                sortKey={parsedSort.key}
                dir={parsedSort.dir}
                onToggle={toggleSort}
                width={cols.widths.credit}
                onWidth={(n) => cols.setWidth("credit", n)}
                onFit={() => fit("credit", "Credit")}
                align={colAligns.aligns.credit ?? "center"}
                onAlign={(a) => colAligns.setAlign("credit", a)}
                fill={vis.on.account === false && vis.on.debit === false}
              />
            ) : null}
          </tr>
        </thead>
        <tbody>
          {sortedRows.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="px-4 py-6 text-center text-muted-foreground">
                No accounts on the trial balance.
              </td>
            </tr>
          ) : (
            <>
              <VirtPad height={listVirt.padTop} colSpan={colSpan} />
              {listVirt.items.map((v) => {
                const row = sortedRows[v.index];
                if (!row) return null;
                return (
                  <tr
                    key={row.account.id}
                    className="border-b border-border/70 last:border-0"
                    data-focused={pointer.activeId === row.account.id ? "true" : undefined}
                    data-row-id={row.account.id}
                    aria-current={pointer.activeId === row.account.id ? "true" : undefined}
                    onClick={() => pointer.setActiveId(row.account.id)}
                    onContextMenu={(e) => {
                      pointer.setActiveId(row.account.id);
                      openMenu(e, [
                        {
                          label: "Copy account code & name",
                          icon: <Copy className="size-3.5" />,
                          onSelect: () =>
                            void copyText(`${row.account.code} ${row.account.name}`, "account"),
                        },
                        ...copyMoneyEntries(
                          row.debit || row.credit,
                          currency,
                          row.debit ? "debit" : "credit",
                        ),
                      ]);
                    }}
                  >
                    {vis.on.account !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2",
                          alignClass(colAligns.aligns.account ?? "center"),
                        )}
                        data-col="account"
                        data-align={colAligns.aligns.account ?? "center"}
                      >
                        <span className="text-muted-foreground">{row.account.code}</span>{" "}
                        {row.account.name}
                      </td>
                    ) : null}
                    {vis.on.debit !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2 whitespace-nowrap",
                          alignClass(colAligns.aligns.debit ?? "center"),
                        )}
                        data-col="debit"
                        data-align={colAligns.aligns.debit ?? "center"}
                      >
                        {row.debit ? <Money amount={row.debit} currency={currency} /> : ""}
                      </td>
                    ) : null}
                    {vis.on.credit !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2 whitespace-nowrap",
                          alignClass(colAligns.aligns.credit ?? "center"),
                        )}
                        data-col="credit"
                        data-align={colAligns.aligns.credit ?? "center"}
                      >
                        {row.credit ? <Money amount={row.credit} currency={currency} /> : ""}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
              <VirtPad height={listVirt.padBottom} colSpan={colSpan} />
            </>
          )}
        </tbody>
      </table>
    </div>
  );
}

const PL_COLS = {
  account: 280,
  amount: 176,
} as const;

function PlTable({
  rows,
  net,
  netLabel = "Net income",
  currency,
  vis,
  layout,
  sortVal,
  onSortChange,
  registerFit,
  registerReset,
}: {
  rows: PlRow[];
  net: number;
  netLabel?: string;
  currency: string;
  vis: ReturnType<typeof useColVisible>;
  layout: "list" | "grid";
  sortVal?: string;
  onSortChange?: (next: string) => void;
  registerFit?: (fitAll: () => void) => void;
  registerReset?: (reset: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const cols = useColWidths("prowtege-pl-cols", PL_COLS);
  const colAligns = useColAligns(
    "prowtege-pl-col-aligns",
    Object.keys(PL_COLS) as Array<keyof typeof PL_COLS>,
  );
  const gridRef = useRef<HTMLDivElement>(null);
  const [localSort, setLocalSort] = useState("account:asc");
  const activeSortVal = sortVal ?? localSort;
  const parsedSort = parseSortVal(activeSortVal, "account", "asc");
  const toggleSort = (col: string) => {
    const next = toggleSortVal(activeSortVal, col, ["account"]);
    setLocalSort(next);
    onSortChange?.(next);
  };
  const getters = useMemo(
    () => ({
      account: (r: PlRow) => `${r.account.code} ${r.account.name}`,
      amount: (r: PlRow) => (r.account.type === "expense" ? -r.amount : r.amount),
    }),
    [],
  );
  const sortedRows = useMemo(
    () => sortEntries(rows, parsedSort.key, parsedSort.dir, getters),
    [rows, parsedSort.key, parsedSort.dir, getters],
  );
  const pointer = useTableKeyboardFocus({
    ids: sortedRows.map((r) => r.account.id),
  });
  const listVirt = useListVirtualizer(
    sortedRows.length,
    gridRef,
    (index) => sortedRows[index]?.account.id ?? index,
    48,
    layout === "list",
  );
  function fit(id: keyof typeof PL_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  const fitAllRef = useRef<() => void>(() => {});
  fitAllRef.current = () => {
    (Object.keys(PL_COLS) as Array<keyof typeof PL_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, id === "account" ? "Account" : "Amount");
    });
  };
  const resetRef = useRef<() => void>(() => {});
  resetRef.current = () => cols.resetWidths();
  useEffect(() => {
    registerFit?.(() => fitAllRef.current());
    registerReset?.(() => resetRef.current());
  }, [registerFit, registerReset]);
  const visibleKeys = (Object.keys(PL_COLS) as Array<keyof typeof PL_COLS>).filter(
    (id) => vis.on[id] !== false,
  );
  const colSpan = Math.max(1, visibleKeys.length);
  if (layout === "grid") {
    return (
      <div className="space-y-3">
        <CardGrid
          items={sortedRows}
          empty="No income or expense accounts in range."
          getId={(r) => r.account.id}
        >
          {(row) => {
            const signed = row.account.type === "expense" ? -row.amount : row.amount;
            const openPlMenu = (e: React.MouseEvent) => {
              openMenu(e, [
                {
                  label: "Copy account code & name",
                  icon: <Copy className="size-3.5" />,
                  onSelect: () =>
                    void copyText(`${row.account.code} ${row.account.name}`, "account"),
                },
                ...copyMoneyEntries(signed, currency, "amount"),
              ]);
            };
            return (
              <div className="item-card" onContextMenu={openPlMenu}>
                <div className="flex items-start justify-between gap-2">
                  <span className="item-card-title block min-w-0 flex-1 break-words font-medium">
                    <span className="text-muted-foreground">{row.account.code}</span>{" "}
                    {row.account.name}
                  </span>
                  <CardMoreButton onMenu={openPlMenu} label={`Actions for ${row.account.name}`} />
                </div>
                <Money
                  amount={signed}
                  currency={currency}
                  signed
                  className="item-card-amount mt-1 font-medium tabular-nums"
                />
              </div>
            );
          }}
        </CardGrid>
        <div className="item-card flex items-center justify-between gap-3">
          <span className="item-card-title font-medium">{netLabel}</span>
          <Money
            amount={net}
            currency={currency}
            signed
            className="item-card-amount font-medium tabular-nums"
          />
        </div>
      </div>
    );
  }
  return (
    <div
      ref={pointer.bindContainer(gridRef)}
      tabIndex={0}
      className="list-grid list-scroll overflow-auto rounded-2xl table-paper elevation outline-none"
      onMouseDown={(e) => {
        const t = e.target as HTMLElement | null;
        if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
        (e.currentTarget as HTMLElement).focus({ preventScroll: true });
      }}
    >
      <table
        ref={cols.tableRef}
        className="text-sm"
        style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
      >
        <colgroup>
          {visibleKeys.map((id) => (
            <col
              key={id}
              className={listColClass(id)}
              style={listColWidthStyle(id, cols.widths[id], true)}
              data-col={id}
            />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            {vis.on.account !== false ? (
              <SortHeader
                label="Account"
                column="account"
                sortKey={parsedSort.key}
                dir={parsedSort.dir}
                onToggle={toggleSort}
                width={cols.widths.account}
                onWidth={(n) => cols.setWidth("account", n)}
                onFit={() => fit("account", "Account")}
                align={colAligns.aligns.account ?? "center"}
                onAlign={(a) => colAligns.setAlign("account", a)}
                fill
              />
            ) : null}
            {vis.on.amount !== false ? (
              <SortHeader
                label="Amount"
                column="amount"
                sortKey={parsedSort.key}
                dir={parsedSort.dir}
                onToggle={toggleSort}
                width={cols.widths.amount}
                onWidth={(n) => cols.setWidth("amount", n)}
                onFit={() => fit("amount", "Amount")}
                align={colAligns.aligns.amount ?? "center"}
                onAlign={(a) => colAligns.setAlign("amount", a)}
                fill={vis.on.account === false}
              />
            ) : null}
          </tr>
        </thead>
        <tbody>
          {sortedRows.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="px-4 py-6 text-center text-muted-foreground">
                No income or expense accounts in range.
              </td>
            </tr>
          ) : (
            <>
              <VirtPad height={listVirt.padTop} colSpan={colSpan} />
              {listVirt.items.map((v) => {
                const row = sortedRows[v.index];
                if (!row) return null;
                return (
                  <tr
                    key={row.account.id}
                    className="border-b border-border/70 last:border-0"
                    data-focused={pointer.activeId === row.account.id ? "true" : undefined}
                    data-row-id={row.account.id}
                    aria-current={pointer.activeId === row.account.id ? "true" : undefined}
                    onClick={() => pointer.setActiveId(row.account.id)}
                    onContextMenu={(e) => {
                      pointer.setActiveId(row.account.id);
                      const signed = row.account.type === "expense" ? -row.amount : row.amount;
                      openMenu(e, [
                        {
                          label: "Copy account code & name",
                          icon: <Copy className="size-3.5" />,
                          onSelect: () =>
                            void copyText(`${row.account.code} ${row.account.name}`, "account"),
                        },
                        ...copyMoneyEntries(signed, currency, "amount"),
                      ]);
                    }}
                  >
                    {vis.on.account !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2",
                          alignClass(colAligns.aligns.account ?? "center"),
                        )}
                        data-col="account"
                        data-align={colAligns.aligns.account ?? "center"}
                      >
                        <span className="text-muted-foreground">{row.account.code}</span>{" "}
                        {row.account.name}
                      </td>
                    ) : null}
                    {vis.on.amount !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2 whitespace-nowrap",
                          alignClass(colAligns.aligns.amount ?? "center"),
                        )}
                        data-col="amount"
                        data-align={colAligns.aligns.amount ?? "center"}
                      >
                        <Money
                          amount={row.account.type === "expense" ? -row.amount : row.amount}
                          currency={currency}
                          signed
                        />
                      </td>
                    ) : null}
                  </tr>
                );
              })}
              <VirtPad height={listVirt.padBottom} colSpan={colSpan} />
            </>
          )}
          <tr>
            {vis.on.account !== false && vis.on.amount !== false ? (
              <>
                <td
                  className={cn(
                    "px-4 py-3 font-medium",
                    alignClass(
                      colAligns.alignMode === "smart"
                        ? "left"
                        : (colAligns.aligns.account ?? "center"),
                    ),
                  )}
                  data-col="account"
                  data-align={
                    colAligns.alignMode === "smart"
                      ? "left"
                      : (colAligns.aligns.account ?? "center")
                  }
                >
                  {netLabel}
                </td>
                <td
                  className={cn(
                    "px-4 py-3 font-medium whitespace-nowrap",
                    alignClass(colAligns.aligns.amount ?? "center"),
                  )}
                  data-col="amount"
                  data-align={colAligns.aligns.amount ?? "center"}
                >
                  <Money amount={net} currency={currency} signed />
                </td>
              </>
            ) : vis.on.account !== false ? (
              <td className="px-4 py-3 font-medium">
                {netLabel}: <Money amount={net} currency={currency} signed />
              </td>
            ) : (
              <td
                className={cn(
                  "px-4 py-3 font-medium whitespace-nowrap",
                  alignClass(colAligns.aligns.amount ?? "center"),
                )}
                data-col="amount"
                data-align={colAligns.aligns.amount ?? "center"}
              >
                {netLabel} <Money amount={net} currency={currency} signed />
              </td>
            )}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const BS_CHIPS = [
  { id: "account", label: "Account" },
  { id: "balance", label: "Balance" },
] as const;
const BS_VIS_IDS = BS_CHIPS.map((c) => c.id);
const BS_COLS = {
  account: 300,
  balance: 180,
} as const;
const CF_CHIPS = [
  { id: "date", label: "Date" },
  { id: "description", label: "Activity" },
  { id: "amount", label: "Amount" },
] as const;
const CF_VIS_IDS = CF_CHIPS.map((c) => c.id);
const CF_COLS = {
  date: 112,
  description: 300,
  amount: 176,
} as const;

function BalanceSheetView({
  bs,
  currency,
  query,
  onQuery,
  asOf,
}: {
  bs: BalanceSheetReport;
  currency: string;
  query: string;
  onQuery: (v: string) => void;
  asOf: string;
}) {
  const { openMenu } = useContextMenu();
  const [view, setView] = useListView("reports-bs");
  const [sectionFilter, setSectionFilter] = useState<"all" | "assets" | "liabilities" | "equity">(
    "all",
  );
  const [sortVal, setSortVal] = useState("default");
  const cols = useColWidths("prowtege-bs-cols", BS_COLS);
  const colAligns = useColAligns(
    "prowtege-bs-col-aligns",
    Object.keys(BS_COLS) as Array<keyof typeof BS_COLS>,
    {
      account: "left",
      balance: "right",
    },
  );
  const vis = useColVisible("prowtege-bs-vis", BS_VIS_IDS);
  const gridRef = useRef<HTMLDivElement>(null);

  function fit(id: keyof typeof BS_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    if (vis.on.account !== false) fit("account", `Account (${formatDate(asOf)})`);
    if (vis.on.balance !== false) fit("balance", "Balance");
  }

  const toggleSort = (col: string) => {
    const parsed = sortVal === "default" ? null : parseSortVal(sortVal, "account", "asc");
    if (parsed && parsed.key === col) {
      setSortVal(`${col}:${parsed.dir === "asc" ? "desc" : "asc"}`);
    } else {
      setSortVal(`${col}:${col === "account" ? "asc" : "desc"}`);
    }
  };
  const activeSort = sortVal === "default" ? null : parseSortVal(sortVal, "account", "asc");

  const queryLower = query.toLowerCase();
  const { assets, liabilities, equity } = useMemo(() => {
    const matches = (code: string, name: string) =>
      !queryLower || `${code} ${name}`.toLowerCase().includes(queryLower);
    const sortRows = <T extends { account: { code: string; name: string }; balance: number }>(
      rows: T[],
    ) => {
      if (!activeSort) return rows;
      return sortEntries(rows, activeSort.key, activeSort.dir, {
        account: (r) => `${r.account.code} ${r.account.name}`,
        balance: (r) => r.balance,
      });
    };
    return {
      assets: sortRows(bs.assets.filter((r) => matches(r.account.code, r.account.name))),
      liabilities: sortRows(bs.liabilities.filter((r) => matches(r.account.code, r.account.name))),
      equity: sortRows(bs.equity.filter((r) => matches(r.account.code, r.account.name))),
    };
  }, [bs.assets, bs.liabilities, bs.equity, queryLower, activeSort]);

  const showAssets = sectionFilter === "all" || sectionFilter === "assets";
  const showLiabilities = sectionFilter === "all" || sectionFilter === "liabilities";
  const showEquity = sectionFilter === "all" || sectionFilter === "equity";

  const cardItems = useMemo(() => {
    const out: Array<{
      id: string;
      section: string;
      label: string;
      amount: number;
      signed?: boolean;
      total?: boolean;
    }> = [];
    if (showAssets) {
      for (const r of assets)
        out.push({
          id: `a:${r.account.id}`,
          section: "Assets",
          label: `${r.account.code} ${r.account.name}`,
          amount: r.balance,
        });
      out.push({
        id: "a:total",
        section: "Assets",
        label: "Total Assets",
        amount: bs.totalAssets,
        total: true,
      });
    }
    if (showLiabilities) {
      for (const r of liabilities)
        out.push({
          id: `l:${r.account.id}`,
          section: "Liabilities",
          label: `${r.account.code} ${r.account.name}`,
          amount: r.balance,
        });
      out.push({
        id: "l:total",
        section: "Liabilities",
        label: "Total Liabilities",
        amount: bs.totalLiabilities,
        total: true,
      });
    }
    if (showEquity) {
      for (const r of equity)
        out.push({
          id: `e:${r.account.id}`,
          section: "Equity",
          label: `${r.account.code} ${r.account.name}`,
          amount: r.balance,
          signed: true,
        });
      if (!queryLower || "current-period net income".includes(queryLower)) {
        out.push({
          id: "e:earnings",
          section: "Equity",
          label: "Current-period net income",
          amount: bs.currentEarnings,
          signed: true,
        });
      }
      out.push({
        id: "e:total",
        section: "Equity",
        label: "Total Equity",
        amount: bs.totalEquity,
        signed: true,
        total: true,
      });
    }
    out.push({
      id: "le:total",
      section: "Summary",
      label: "Total Liabilities & Equity",
      amount: bs.totalLiabilitiesAndEquity,
      total: true,
    });
    return out;
  }, [
    assets,
    liabilities,
    equity,
    showAssets,
    showLiabilities,
    showEquity,
    bs.totalAssets,
    bs.totalLiabilities,
    bs.currentEarnings,
    bs.totalEquity,
    bs.totalLiabilitiesAndEquity,
    queryLower,
  ]);

  const visibleKeys = (Object.keys(BS_COLS) as Array<keyof typeof BS_COLS>).filter(
    (id) => vis.on[id] !== false,
  );
  const colSpan = Math.max(1, visibleKeys.length);
  const accountAlign = colAligns.aligns.account ?? "left";
  const accountLabelAlign = colAligns.alignMode === "smart" ? "left" : accountAlign;
  const balanceAlign = colAligns.aligns.balance ?? "right";

  return (
    <div className="flex flex-col gap-4">
      <StatStrip columns={4} className="!mb-0">
        <StatCard
          label="Total assets"
          value={<Money amount={bs.totalAssets} currency={currency} />}
        />
        <StatCard
          label="Total liabilities"
          value={<Money amount={bs.totalLiabilities} currency={currency} />}
        />
        <StatCard
          label="Total equity"
          value={<Money amount={bs.totalEquity} currency={currency} signed />}
        />
        <StatCard
          label="Accounting equation"
          value={bs.balanced ? "Balanced" : "Out of balance"}
          tone={bs.balanced ? "credit" : "debit"}
        />
      </StatStrip>
      <ListToolbar
        query={query}
        onQuery={onQuery}
        placeholder="Search balance sheet account"
        label="Search balance sheet"
      >
        <ListFilters
          selects={[
            {
              label: "Section",
              value: sectionFilter,
              options: [
                { value: "all", label: "All sections" },
                { value: "assets", label: "Assets" },
                { value: "liabilities", label: "Liabilities" },
                { value: "equity", label: "Equity" },
              ],
              onChange: (v) => setSectionFilter(v as typeof sectionFilter),
            },
          ]}
          sortValue={sortVal}
          sortOptions={[
            { value: "default", label: "Statement order" },
            { value: "account:asc", label: "Account A–Z" },
            { value: "account:desc", label: "Account Z–A" },
            { value: "balance:desc", label: "Balance · high–low" },
            { value: "balance:asc", label: "Balance · low–high" },
          ]}
          onSort={setSortVal}
          onClear={() => {
            setSectionFilter("all");
            setSortVal("default");
            onQuery("");
          }}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(BS_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>
      {view === "grid" ? (
        <CardGrid items={cardItems} empty="No matching accounts." getId={(item) => item.id}>
          {(item) => {
            const openItemMenu = (e: React.MouseEvent) => {
              openMenu(e, [
                {
                  label: "Copy line label",
                  icon: <Copy className="size-3.5" />,
                  onSelect: () => void copyText(item.label, "line"),
                },
                ...copyMoneyEntries(item.amount, currency, "balance"),
              ]);
            };
            return (
              <div
                className={cn("item-card", item.total && "bg-muted/25")}
                onContextMenu={openItemMenu}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="item-card-meta text-xs text-muted-foreground">
                    {item.section}
                  </span>
                  <CardMoreButton onMenu={openItemMenu} label={`Actions for ${item.label}`} />
                </div>
                <span
                  className={cn(
                    "item-card-title block min-w-0 break-words",
                    item.total ? "font-semibold" : "font-medium",
                  )}
                >
                  {item.label}
                </span>
                <Money
                  amount={item.amount}
                  currency={currency}
                  signed={item.signed}
                  className="item-card-amount mt-1 font-medium tabular-nums"
                />
              </div>
            );
          }}
        </CardGrid>
      ) : (
        <div
          ref={gridRef}
          className="list-grid list-scroll overflow-auto rounded-2xl table-paper elevation"
        >
          <table
            ref={cols.tableRef}
            className="text-sm"
            style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
          >
            <colgroup>
              {visibleKeys.map((id) => (
                <col
                  key={id}
                  className={listColClass(id)}
                  style={listColWidthStyle(id, cols.widths[id], true)}
                  data-col={id}
                />
              ))}
            </colgroup>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                {vis.on.account !== false ? (
                  <SortHeader
                    label={`Account (${formatDate(asOf)})`}
                    column="account"
                    sortKey={activeSort?.key ?? ""}
                    dir={activeSort?.dir ?? "asc"}
                    onToggle={toggleSort}
                    width={cols.widths.account}
                    onWidth={(n) => cols.setWidth("account", n)}
                    onFit={() => fit("account", `Account (${formatDate(asOf)})`)}
                    align={accountAlign}
                    onAlign={(a) => colAligns.setAlign("account", a)}
                    fill
                  />
                ) : null}
                {vis.on.balance !== false ? (
                  <SortHeader
                    label="Balance"
                    column="balance"
                    sortKey={activeSort?.key ?? ""}
                    dir={activeSort?.dir ?? "desc"}
                    onToggle={toggleSort}
                    width={cols.widths.balance}
                    onWidth={(n) => cols.setWidth("balance", n)}
                    onFit={() => fit("balance", "Balance")}
                    align={balanceAlign}
                    onAlign={(a) => colAligns.setAlign("balance", a)}
                    fill={vis.on.account === false}
                  />
                ) : null}
              </tr>
            </thead>
            <tbody>
              {showAssets ? (
                <>
                  <tr className="bg-muted/35">
                    <td
                      colSpan={colSpan}
                      data-align={accountLabelAlign}
                      className={cn(
                        "px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
                        alignClass(accountLabelAlign),
                      )}
                    >
                      Assets
                    </td>
                  </tr>
                  {assets.map((r) => (
                    <tr
                      key={r.account.id}
                      className="border-b border-border/60"
                      onContextMenu={(e) =>
                        openMenu(e, [
                          {
                            label: "Copy account code & name",
                            icon: <Copy className="size-3.5" />,
                            onSelect: () =>
                              void copyText(`${r.account.code} ${r.account.name}`, "account"),
                          },
                          ...copyMoneyEntries(r.balance, currency, "balance"),
                        ])
                      }
                    >
                      {vis.on.account !== false ? (
                        <td
                          className={cn("px-4 py-2", alignClass(accountAlign))}
                          data-col="account"
                          data-align={accountAlign}
                        >
                          <span className="text-muted-foreground">{r.account.code}</span>{" "}
                          {r.account.name}
                        </td>
                      ) : null}
                      {vis.on.balance !== false ? (
                        <td
                          className={cn(
                            "px-4 py-2 tabular-nums whitespace-nowrap",
                            alignClass(balanceAlign),
                          )}
                          data-col="balance"
                          data-align={balanceAlign}
                        >
                          <Money amount={r.balance} currency={currency} />
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  <tr className="border-b border-border bg-muted/20 font-medium">
                    {vis.on.account !== false ? (
                      <td
                        className={cn("px-4 py-2", alignClass(accountLabelAlign))}
                        data-col="account"
                        data-align={accountLabelAlign}
                      >
                        Total Assets
                      </td>
                    ) : null}
                    {vis.on.balance !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2 tabular-nums whitespace-nowrap",
                          alignClass(balanceAlign),
                        )}
                        data-col="balance"
                        data-align={balanceAlign}
                      >
                        <Money amount={bs.totalAssets} currency={currency} />
                      </td>
                    ) : null}
                  </tr>
                </>
              ) : null}
              {showLiabilities ? (
                <>
                  <tr className="bg-muted/35">
                    <td
                      colSpan={colSpan}
                      data-align={accountLabelAlign}
                      className={cn(
                        "px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
                        alignClass(accountLabelAlign),
                      )}
                    >
                      Liabilities
                    </td>
                  </tr>
                  {liabilities.map((r) => (
                    <tr
                      key={r.account.id}
                      className="border-b border-border/60"
                      onContextMenu={(e) =>
                        openMenu(e, [
                          {
                            label: "Copy account code & name",
                            icon: <Copy className="size-3.5" />,
                            onSelect: () =>
                              void copyText(`${r.account.code} ${r.account.name}`, "account"),
                          },
                          ...copyMoneyEntries(r.balance, currency, "balance"),
                        ])
                      }
                    >
                      {vis.on.account !== false ? (
                        <td
                          className={cn("px-4 py-2", alignClass(accountAlign))}
                          data-col="account"
                          data-align={accountAlign}
                        >
                          <span className="text-muted-foreground">{r.account.code}</span>{" "}
                          {r.account.name}
                        </td>
                      ) : null}
                      {vis.on.balance !== false ? (
                        <td
                          className={cn(
                            "px-4 py-2 tabular-nums whitespace-nowrap",
                            alignClass(balanceAlign),
                          )}
                          data-col="balance"
                          data-align={balanceAlign}
                        >
                          <Money amount={r.balance} currency={currency} />
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  <tr className="border-b border-border bg-muted/20 font-medium">
                    {vis.on.account !== false ? (
                      <td
                        className={cn("px-4 py-2", alignClass(accountLabelAlign))}
                        data-col="account"
                        data-align={accountLabelAlign}
                      >
                        Total Liabilities
                      </td>
                    ) : null}
                    {vis.on.balance !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2 tabular-nums whitespace-nowrap",
                          alignClass(balanceAlign),
                        )}
                        data-col="balance"
                        data-align={balanceAlign}
                      >
                        <Money amount={bs.totalLiabilities} currency={currency} />
                      </td>
                    ) : null}
                  </tr>
                </>
              ) : null}
              {showEquity ? (
                <>
                  <tr className="bg-muted/35">
                    <td
                      colSpan={colSpan}
                      data-align={accountLabelAlign}
                      className={cn(
                        "px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
                        alignClass(accountLabelAlign),
                      )}
                    >
                      Equity
                    </td>
                  </tr>
                  {equity.map((r) => (
                    <tr
                      key={r.account.id}
                      className="border-b border-border/60"
                      onContextMenu={(e) =>
                        openMenu(e, [
                          {
                            label: "Copy account code & name",
                            icon: <Copy className="size-3.5" />,
                            onSelect: () =>
                              void copyText(`${r.account.code} ${r.account.name}`, "account"),
                          },
                          ...copyMoneyEntries(r.balance, currency, "balance"),
                        ])
                      }
                    >
                      {vis.on.account !== false ? (
                        <td
                          className={cn("px-4 py-2", alignClass(accountAlign))}
                          data-col="account"
                          data-align={accountAlign}
                        >
                          <span className="text-muted-foreground">{r.account.code}</span>{" "}
                          {r.account.name}
                        </td>
                      ) : null}
                      {vis.on.balance !== false ? (
                        <td
                          className={cn(
                            "px-4 py-2 tabular-nums whitespace-nowrap",
                            alignClass(balanceAlign),
                          )}
                          data-col="balance"
                          data-align={balanceAlign}
                        >
                          <Money amount={r.balance} currency={currency} signed />
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  {!queryLower || "current-period net income".includes(queryLower) ? (
                    <tr className="border-b border-border/60">
                      {vis.on.account !== false ? (
                        <td
                          className={cn("px-4 py-2", alignClass(accountAlign))}
                          data-col="account"
                          data-align={accountAlign}
                        >
                          Current-period net income
                        </td>
                      ) : null}
                      {vis.on.balance !== false ? (
                        <td
                          className={cn(
                            "px-4 py-2 tabular-nums whitespace-nowrap",
                            alignClass(balanceAlign),
                          )}
                          data-col="balance"
                          data-align={balanceAlign}
                        >
                          <Money amount={bs.currentEarnings} currency={currency} signed />
                        </td>
                      ) : null}
                    </tr>
                  ) : null}
                  <tr className="border-b border-border bg-muted/20 font-medium">
                    {vis.on.account !== false ? (
                      <td
                        className={cn("px-4 py-2", alignClass(accountLabelAlign))}
                        data-col="account"
                        data-align={accountLabelAlign}
                      >
                        Total Equity
                      </td>
                    ) : null}
                    {vis.on.balance !== false ? (
                      <td
                        className={cn(
                          "px-4 py-2 tabular-nums whitespace-nowrap",
                          alignClass(balanceAlign),
                        )}
                        data-col="balance"
                        data-align={balanceAlign}
                      >
                        <Money amount={bs.totalEquity} currency={currency} signed />
                      </td>
                    ) : null}
                  </tr>
                </>
              ) : null}
              <tr className="font-semibold">
                {vis.on.account !== false ? (
                  <td
                    className={cn("px-4 py-2.5", alignClass(accountLabelAlign))}
                    data-col="account"
                    data-align={accountLabelAlign}
                  >
                    Total Liabilities &amp; Equity
                  </td>
                ) : null}
                {vis.on.balance !== false ? (
                  <td
                    className={cn(
                      "px-4 py-2.5 tabular-nums whitespace-nowrap",
                      alignClass(balanceAlign),
                    )}
                    data-col="balance"
                    data-align={balanceAlign}
                  >
                    <Money amount={bs.totalLiabilitiesAndEquity} currency={currency} />
                  </td>
                ) : null}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CashFlowView({
  cf,
  currency,
  query,
  onQuery,
  from,
  to,
}: {
  cf: CashFlowReport;
  currency: string;
  query: string;
  onQuery: (v: string) => void;
  from: string;
  to: string;
}) {
  const { openMenu } = useContextMenu();
  const [view, setView] = useListView("reports-cf");
  const [sectionFilter, setSectionFilter] = useState<
    "all" | "operating" | "investing" | "financing"
  >("all");
  const [sortVal, setSortVal] = useState("default");
  const cols = useColWidths("prowtege-cf-cols", CF_COLS);
  const colAligns = useColAligns(
    "prowtege-cf-col-aligns",
    Object.keys(CF_COLS) as Array<keyof typeof CF_COLS>,
    {
      date: "left",
      description: "left",
      amount: "right",
    },
  );
  const vis = useColVisible("prowtege-cf-vis", CF_VIS_IDS);
  const gridRef = useRef<HTMLDivElement>(null);

  function fit(id: keyof typeof CF_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    if (vis.on.date !== false) fit("date", "Date");
    if (vis.on.description !== false) fit("description", "Activity / Description");
    if (vis.on.amount !== false) fit("amount", "Amount");
  }

  const toggleSort = (col: string) => {
    const parsed = sortVal === "default" ? null : parseSortVal(sortVal, "date", "asc");
    if (parsed && parsed.key === col) {
      setSortVal(`${col}:${parsed.dir === "asc" ? "desc" : "asc"}`);
    } else {
      setSortVal(`${col}:${col === "amount" ? "desc" : "asc"}`);
    }
  };
  const activeSort = sortVal === "default" ? null : parseSortVal(sortVal, "date", "asc");

  const sections = useMemo(() => {
    const q = query.toLowerCase();
    const filterRows = (rows: CashFlowReport["operating"]) => {
      const filtered = !q
        ? rows
        : rows.filter((r) =>
            `${r.description} ${r.sourceType} ${r.date}`.toLowerCase().includes(q),
          );
      if (!activeSort) return filtered;
      return sortEntries(filtered, activeSort.key, activeSort.dir, {
        date: (r) => r.date,
        description: (r) => r.description,
        amount: (r) => r.amount,
      });
    };
    const allSections = [
      {
        key: "operating" as const,
        title: "Operating activities",
        rows: filterRows(cf.operating),
        net: cf.netOperating,
      },
      {
        key: "investing" as const,
        title: "Investing activities",
        rows: filterRows(cf.investing),
        net: cf.netInvesting,
      },
      {
        key: "financing" as const,
        title: "Financing activities",
        rows: filterRows(cf.financing),
        net: cf.netFinancing,
      },
    ];
    return sectionFilter === "all"
      ? allSections
      : allSections.filter((s) => s.key === sectionFilter);
  }, [
    cf.operating,
    cf.investing,
    cf.financing,
    cf.netOperating,
    cf.netInvesting,
    cf.netFinancing,
    query,
    activeSort,
    sectionFilter,
  ]);
  const cfFlatRows = useMemo(() => {
    type CfFlat =
      | { kind: "section"; id: string; title: string }
      | { kind: "empty"; id: string }
      | { kind: "row"; id: string; row: CashFlowReport["operating"][number] }
      | { kind: "subtotal"; id: string; title: string; net: number }
      | { kind: "ending"; id: string };
    const out: CfFlat[] = [];
    for (const sec of sections) {
      out.push({ kind: "section", id: `sec:${sec.key}`, title: sec.title });
      if (sec.rows.length === 0) {
        out.push({ kind: "empty", id: `empty:${sec.key}` });
      } else {
        for (const r of sec.rows) out.push({ kind: "row", id: r.id, row: r });
      }
      out.push({ kind: "subtotal", id: `sub:${sec.key}`, title: sec.title, net: sec.net });
    }
    out.push({ kind: "ending", id: "cf:ending" });
    return out;
  }, [sections]);
  const cfVirtActive = view === "list" && cfFlatRows.length > 80;
  const cfListVirt = useListVirtualizer(
    cfFlatRows.length,
    gridRef,
    (index) => cfFlatRows[index]?.id ?? index,
    40,
    cfVirtActive,
  );
  const cardItems = useMemo(() => {
    const out: Array<{
      id: string;
      section: string;
      date?: string;
      label: string;
      amount: number;
      signed?: boolean;
      total?: boolean;
    }> = [];
    for (const sec of sections) {
      for (const r of sec.rows) {
        out.push({
          id: r.id,
          section: sec.title,
          date: formatDate(r.date),
          label: r.description,
          amount: r.amount,
          signed: true,
        });
      }
      out.push({
        id: `${sec.key}:net`,
        section: sec.title,
        label: `Net ${sec.title.toLowerCase()}`,
        amount: sec.net,
        signed: true,
        total: true,
      });
    }
    out.push({
      id: "cf:ending",
      section: "Summary",
      label: `Ending cash (${formatDate(to)})`,
      amount: cf.endingCash,
      total: true,
    });
    return out;
  }, [sections, cf.endingCash, to]);

  const visibleKeys = (Object.keys(CF_COLS) as Array<keyof typeof CF_COLS>).filter(
    (id) => vis.on[id] !== false,
  );
  const colSpan = Math.max(1, visibleKeys.length);
  const dateAlign = colAligns.aligns.date ?? "left";
  const descAlign = colAligns.aligns.description ?? "left";
  const descLabelAlign = colAligns.alignMode === "smart" ? "left" : descAlign;
  const amountAlign = colAligns.aligns.amount ?? "right";

  return (
    <div className="flex flex-col gap-4">
      <StatStrip columns={4} className="!mb-0">
        <StatCard
          label="Beginning cash"
          value={<Money amount={cf.beginningCash} currency={currency} />}
        />
        <StatCard
          label="Operating"
          value={<Money amount={cf.netOperating} currency={currency} signed />}
        />
        <StatCard
          label="Net change"
          value={<Money amount={cf.netChange} currency={currency} signed />}
        />
        <StatCard
          label={`Ending cash (${formatDate(to)})`}
          value={<Money amount={cf.endingCash} currency={currency} />}
        />
      </StatStrip>
      <ListToolbar
        query={query}
        onQuery={onQuery}
        placeholder="Search cash flow activity"
        label="Search cash flow"
      >
        <ListFilters
          selects={[
            {
              label: "Section",
              value: sectionFilter,
              options: [
                { value: "all", label: "All activities" },
                { value: "operating", label: "Operating" },
                { value: "investing", label: "Investing" },
                { value: "financing", label: "Financing" },
              ],
              onChange: (v) => setSectionFilter(v as typeof sectionFilter),
            },
          ]}
          sortValue={sortVal}
          sortOptions={[
            { value: "default", label: "Statement order" },
            { value: "date:desc", label: "Newest date" },
            { value: "date:asc", label: "Oldest date" },
            { value: "description:asc", label: "Activity A–Z" },
            { value: "amount:desc", label: "Amount · high–low" },
            { value: "amount:asc", label: "Amount · low–high" },
          ]}
          onSort={setSortVal}
          onClear={() => {
            setSectionFilter("all");
            setSortVal("default");
            onQuery("");
          }}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(CF_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>
      <p className="text-xs text-muted-foreground">
        {from
          ? `Period ${formatDate(from)} – ${formatDate(to)}`
          : `All dates through ${formatDate(to)}`}{" "}
        · {cf.reconciled ? "Cash bridge reconciles cleanly" : "Cash bridge discrepancy detected"}.
      </p>
      {view === "grid" ? (
        <CardGrid items={cardItems} empty="No cash entries." getId={(item) => item.id}>
          {(item) => {
            const openCfMenu = (e: React.MouseEvent) => {
              openMenu(e, [
                {
                  label: "Copy activity",
                  icon: <Copy className="size-3.5" />,
                  onSelect: () => void copyText(item.label, "activity"),
                },
                ...copyMoneyEntries(item.amount, currency, "amount"),
              ]);
            };
            return (
              <div
                className={cn("item-card", item.total && "bg-muted/25")}
                onContextMenu={openCfMenu}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="item-card-meta text-xs text-muted-foreground">
                    {item.section}
                    {item.date ? ` · ${item.date}` : ""}
                  </span>
                  <CardMoreButton onMenu={openCfMenu} label={`Actions for ${item.label}`} />
                </div>
                <span
                  className={cn(
                    "item-card-title block min-w-0 break-words",
                    item.total ? "font-semibold" : "font-medium",
                  )}
                >
                  {item.label}
                </span>
                <Money
                  amount={item.amount}
                  currency={currency}
                  signed={item.signed}
                  className="item-card-amount mt-1 font-medium tabular-nums"
                />
              </div>
            );
          }}
        </CardGrid>
      ) : (
        <div
          ref={gridRef}
          className={cn(
            "list-grid overflow-auto rounded-2xl table-paper elevation",
            cfVirtActive && "list-scroll",
          )}
        >
          <table
            ref={cols.tableRef}
            className="text-sm"
            style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
          >
            <colgroup>
              {visibleKeys.map((id) => (
                <col
                  key={id}
                  className={listColClass(id)}
                  style={listColWidthStyle(id, cols.widths[id], true)}
                  data-col={id}
                />
              ))}
            </colgroup>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                {vis.on.date !== false ? (
                  <SortHeader
                    label="Date"
                    column="date"
                    sortKey={activeSort?.key ?? ""}
                    dir={activeSort?.dir ?? "asc"}
                    onToggle={toggleSort}
                    width={cols.widths.date}
                    onWidth={(n) => cols.setWidth("date", n)}
                    onFit={() => fit("date", "Date")}
                    align={dateAlign}
                    onAlign={(a) => colAligns.setAlign("date", a)}
                  />
                ) : null}
                {vis.on.description !== false ? (
                  <SortHeader
                    label="Activity / Description"
                    column="description"
                    sortKey={activeSort?.key ?? ""}
                    dir={activeSort?.dir ?? "asc"}
                    onToggle={toggleSort}
                    width={cols.widths.description}
                    onWidth={(n) => cols.setWidth("description", n)}
                    onFit={() => fit("description", "Activity / Description")}
                    align={descAlign}
                    onAlign={(a) => colAligns.setAlign("description", a)}
                    fill
                  />
                ) : null}
                {vis.on.amount !== false ? (
                  <SortHeader
                    label="Amount"
                    column="amount"
                    sortKey={activeSort?.key ?? ""}
                    dir={activeSort?.dir ?? "desc"}
                    onToggle={toggleSort}
                    width={cols.widths.amount}
                    onWidth={(n) => cols.setWidth("amount", n)}
                    onFit={() => fit("amount", "Amount")}
                    align={amountAlign}
                    onAlign={(a) => colAligns.setAlign("amount", a)}
                    fill={vis.on.description === false}
                  />
                ) : null}
              </tr>
            </thead>
            <tbody>
              {(() => {
                const renderFlat = (item: (typeof cfFlatRows)[number]) => {
                  if (item.kind === "section") {
                    return (
                      <tr key={item.id} className="bg-muted/35">
                        <td
                          colSpan={colSpan}
                          data-align={descLabelAlign}
                          className={cn(
                            "px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
                            alignClass(descLabelAlign),
                          )}
                        >
                          {item.title}
                        </td>
                      </tr>
                    );
                  }
                  if (item.kind === "empty") {
                    return (
                      <tr key={item.id} className="border-b border-border/60 text-muted-foreground">
                        {vis.on.date !== false ? <td className="px-4 py-2">—</td> : null}
                        {vis.on.description !== false ? (
                          <td className="px-4 py-2">No cash entries</td>
                        ) : null}
                        {vis.on.amount !== false ? (
                          <td
                            className={cn("px-4 py-2 tabular-nums", alignClass(amountAlign))}
                            data-col="amount"
                            data-align={amountAlign}
                          >
                            <Money amount={0} currency={currency} />
                          </td>
                        ) : null}
                      </tr>
                    );
                  }
                  if (item.kind === "row") {
                    const r = item.row;
                    return (
                      <tr
                        key={item.id}
                        className="border-b border-border/60"
                        onContextMenu={(e) =>
                          openMenu(e, [
                            {
                              label: "Copy activity",
                              icon: <Copy className="size-3.5" />,
                              onSelect: () =>
                                void copyText(`${formatDate(r.date)} ${r.description}`, "activity"),
                            },
                            ...copyMoneyEntries(r.amount, currency, "amount"),
                          ])
                        }
                      >
                        {vis.on.date !== false ? (
                          <td
                            className={cn(
                              "px-4 py-2 whitespace-nowrap tabular-nums text-muted-foreground",
                              alignClass(dateAlign),
                            )}
                            data-col="date"
                            data-align={dateAlign}
                          >
                            {formatDate(r.date)}
                          </td>
                        ) : null}
                        {vis.on.description !== false ? (
                          <td
                            className={cn("px-4 py-2", alignClass(descAlign))}
                            data-col="description"
                            data-align={descAlign}
                          >
                            {r.description}
                          </td>
                        ) : null}
                        {vis.on.amount !== false ? (
                          <td
                            className={cn(
                              "px-4 py-2 tabular-nums whitespace-nowrap",
                              alignClass(amountAlign),
                            )}
                            data-col="amount"
                            data-align={amountAlign}
                          >
                            <Money amount={r.amount} currency={currency} signed />
                          </td>
                        ) : null}
                      </tr>
                    );
                  }
                  if (item.kind === "subtotal") {
                    return (
                      <tr key={item.id} className="border-b border-border bg-muted/20 font-medium">
                        {vis.on.date !== false ? <td className="px-4 py-2" /> : null}
                        {vis.on.description !== false ? (
                          <td
                            className={cn("px-4 py-2", alignClass(descLabelAlign))}
                            data-col="description"
                            data-align={descLabelAlign}
                          >
                            Net {item.title.toLowerCase()}
                          </td>
                        ) : null}
                        {vis.on.amount !== false ? (
                          <td
                            className={cn(
                              "px-4 py-2 tabular-nums whitespace-nowrap",
                              alignClass(amountAlign),
                            )}
                            data-col="amount"
                            data-align={amountAlign}
                          >
                            <Money amount={item.net} currency={currency} signed />
                          </td>
                        ) : null}
                      </tr>
                    );
                  }
                  return (
                    <tr key={item.id} className="font-semibold">
                      {vis.on.date !== false ? <td className="px-4 py-2.5" /> : null}
                      {vis.on.description !== false ? (
                        <td
                          className={cn("px-4 py-2.5", alignClass(descLabelAlign))}
                          data-col="description"
                          data-align={descLabelAlign}
                        >
                          Ending cash
                        </td>
                      ) : null}
                      {vis.on.amount !== false ? (
                        <td
                          className={cn(
                            "px-4 py-2.5 tabular-nums whitespace-nowrap",
                            alignClass(amountAlign),
                          )}
                          data-col="amount"
                          data-align={amountAlign}
                        >
                          <Money amount={cf.endingCash} currency={currency} />
                        </td>
                      ) : null}
                    </tr>
                  );
                };
                if (!cfVirtActive) {
                  return cfFlatRows.map(renderFlat);
                }
                return (
                  <>
                    <VirtPad height={cfListVirt.padTop} colSpan={colSpan} />
                    {cfListVirt.items.map((v) => {
                      const item = cfFlatRows[v.index];
                      return item ? renderFlat(item) : null;
                    })}
                    <VirtPad height={cfListVirt.padBottom} colSpan={colSpan} />
                  </>
                );
              })()}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function VatPanel({
  asOf,
  currency,
  birExports,
  genericVat,
}: {
  asOf: string;
  currency: string;
  birExports: boolean;
  genericVat: boolean;
}) {
  const data = useFinanceData();
  const vat = useMemo(() => vatBalances(data, asOf), [data, asOf]);
  const vatRows = useMemo(
    () => [
      {
        id: "output",
        account: "Output VAT Payable (2200)",
        kind: "Output",
        amount: vat.output,
        signed: false,
      },
      {
        id: "input",
        account: "Input VAT Receivable (1300)",
        kind: "Input",
        amount: vat.input,
        signed: false,
      },
      { id: "net", account: "Net VAT payable", kind: "Net", amount: vat.netPayable, signed: true },
    ],
    [vat.output, vat.input, vat.netPayable],
  );
  return (
    <div className="space-y-4">
      {genericVat ? <GenericVatWorkbook asOf={asOf} currency={currency} /> : null}
      <SmartDataTable
        storageKey="prowtege-reports-vat"
        title="VAT summary"
        actions={
          birExports ? (
            <CsvButton
              filename={`vat-summary-${asOf}.csv`}
              rows={() => vatSummaryRows(data, asOf)}
              label="Export VAT CSV"
            />
          ) : undefined
        }
        rows={vatRows}
        rowKey={(r) => r.id}
        defaultSortKey="account"
        searchPlaceholder="Search VAT line…"
        searchText={(r) => `${r.account} ${r.kind}`}
        columns={[
          {
            id: "account",
            label: "Account",
            defaultWidth: 280,
            fill: true,
            sortValue: (r) => r.account,
            render: (r) => (
              <span className={r.id === "net" ? "font-medium" : undefined}>{r.account}</span>
            ),
          },
          {
            id: "kind",
            label: "Type",
            defaultWidth: 110,
            sortValue: (r) => r.kind,
            render: (r) => <span className="text-muted-foreground">{r.kind}</span>,
          },
          {
            id: "balance",
            label: "Balance",
            defaultWidth: 180,
            sortValue: (r) => r.amount,
            cellClassName: "tabular-nums whitespace-nowrap",
            render: (r) => (
              <span className={r.id === "net" ? "font-medium" : undefined}>
                <Money amount={r.amount} currency={currency} signed={r.signed} />
              </span>
            ),
          },
        ]}
        renderCard={(r) => ({
          title: r.account,
          subtitle: r.kind,
          amountLabel: "Balance",
          amount: <Money amount={r.amount} currency={currency} signed={r.signed} />,
        })}
        footnote={
          <>
            Output from taxed invoices and cash sales, input from taxed bills, checks, and direct
            expenses. Amount on a bill is VAT-inclusive when Tax % is set.
            {birExports ? <> {BIR_BOOKS_DISCLAIMER}</> : null}
            {genericVat && !birExports ? <> {VAT_BOOKS_DISCLAIMER}</> : null}
          </>
        }
      />
    </div>
  );
}

function PayrollPanel({
  asOf,
  currency,
  showPhPayroll,
  show13th,
  showBir,
  mods,
}: {
  asOf: string;
  currency: string;
  showPhPayroll: boolean;
  show13th: boolean;
  showBir: boolean;
  mods: ReturnType<typeof modulesOf>;
}) {
  const data = useFinanceData();
  const p = useMemo(
    () => (showPhPayroll ? payrollRemittance(data, asOf) : null),
    [showPhPayroll, data, asOf],
  );
  const roster = useMemo(
    () => (showPhPayroll && p && remittanceIsEmpty(p) ? rosterStatutoryEstimate(data) : null),
    [showPhPayroll, p, data],
  );
  const year = Number((asOf || todayIso()).slice(0, 4)) || new Date().getFullYear();
  const from = `${year}-01-01`;
  const thirteenth = useMemo(
    () => (show13th ? thirteenthMonthEstimates(data, year, asOf) : []),
    [show13th, data, year, asOf],
  );
  const monthly1601 = useMemo(
    () => (showBir ? withholding1601cMonthlySummary(data, from, asOf) : []),
    [showBir, data, from, asOf],
  );
  const [remitFilter, setRemitFilter] = useState<"all" | "nonzero">("all");
  const remitRows = useMemo(() => {
    if (!p) return [];
    const all = [
      { id: "sss", code: "2211", account: "SSS Payable (2211)", amount: p.sss },
      {
        id: "philhealth",
        code: "2212",
        account: "PhilHealth Payable (2212)",
        amount: p.philhealth,
      },
      { id: "pagibig", code: "2213", account: "Pag-IBIG Payable (2213)", amount: p.pagibig },
      { id: "wht", code: "2214", account: "Withholding Tax Payable (2214)", amount: p.wht },
      { id: "other", code: "2210", account: "Other withholdings (2210)", amount: p.other },
      {
        id: "employer",
        code: "5310",
        account: "Employer contributions (5310)",
        amount: p.employer,
      },
    ];
    return remitFilter === "nonzero" ? all.filter((r) => r.amount !== 0) : all;
  }, [p, remitFilter]);
  const [thirteenFilter, setThirteenFilter] = useState<"all" | "taxable">("all");
  const filteredThirteenth = useMemo(
    () =>
      thirteenFilter === "taxable" ? thirteenth.filter((r) => r.taxableExcess > 0) : thirteenth,
    [thirteenth, thirteenFilter],
  );

  return (
    <div className="space-y-6">
      {showBir || show13th || roster ? (
        <div className="flex flex-wrap gap-2">
          {showBir ? (
            <>
              <CsvButton
                filename={`1601c-withholding-${year}.csv`}
                rows={() => withholding1601cRows(data, from, asOf)}
                label="Export 1601-C CSV"
              />
              <CsvButton
                filename={`1601c-monthly-${year}.csv`}
                rows={() => monthly1601}
                label="Export monthly WHT"
              />
            </>
          ) : null}
          {show13th ? (
            <CsvButton
              filename={`13th-month-${year}.csv`}
              rows={() => thirteenthMonthCsvRows(data, year, asOf)}
              label="Export 13th month"
            />
          ) : null}
          {roster ? (
            <CsvButton
              filename={`payroll-roster-estimate-${year}.csv`}
              rows={() => rosterStatutoryCsvRows(roster)}
              label="Export roster estimate"
            />
          ) : null}
        </div>
      ) : null}

      {showPhPayroll && p ? (
        <SmartDataTable
          storageKey="prowtege-reports-ph-remit"
          title="PH statutory remittance balances"
          rows={remitRows}
          rowKey={(r) => r.id}
          defaultSortKey="code"
          searchPlaceholder="Search statutory account…"
          searchText={(r) => `${r.code} ${r.account}`}
          selects={[
            {
              label: "Balances",
              value: remitFilter,
              options: [
                { value: "all", label: "All accounts" },
                { value: "nonzero", label: "Non-zero only" },
              ],
              onChange: (v) => setRemitFilter(v as typeof remitFilter),
            },
          ]}
          onClearFilters={() => setRemitFilter("all")}
          columns={[
            {
              id: "code",
              label: "Code",
              defaultWidth: 84,
              sortValue: (r) => r.code,
              render: (r) => r.code,
            },
            {
              id: "account",
              label: "Account",
              defaultWidth: 280,
              fill: true,
              sortValue: (r) => r.account,
              render: (r) => r.account,
            },
            {
              id: "balance",
              label: "Balance",
              defaultWidth: 170,
              sortValue: (r) => r.amount,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.amount} currency={currency} />,
            },
          ]}
          renderCard={(r) => ({
            title: r.account,
            subtitle: `GL ${r.code}`,
            amountLabel: "Balance",
            amount: <Money amount={r.amount} currency={currency} />,
          })}
          footnote={
            <>
              2026 PH statutory from posted paychecks. Period worksheet — not the annual income tax
              return or TRAIN year-end annualization. {BIR_BOOKS_DISCLAIMER}
              {p.sss === 0 &&
              p.philhealth === 0 &&
              p.pagibig === 0 &&
              p.wht === 0 &&
              data.checks.some(
                (c) => c.payee === "Staff payroll" && !c.employeeId && c.status !== "voided",
              )
                ? " These books pay a Staff payroll vendor lump, so these accounts stay at zero until you post employee paychecks."
                : ""}
            </>
          }
        />
      ) : null}

      {roster && roster.rows.length > 0 ? (
        <SmartDataTable
          storageKey="prowtege-reports-ph-roster"
          title="Roster statutory estimate · each person’s pay period"
          note={`Posted remittance accounts are zero, so this worksheet uses each active salaried rate and pay period (semi-monthly is half) with 2026 PH tables.${roster.skippedHourly ? ` (${roster.skippedHourly} hourly skipped)` : ""}`}
          rows={roster.rows}
          rowKey={(r) => r.employeeId}
          defaultSortKey="name"
          searchPlaceholder="Search employee…"
          searchText={(r) => r.name}
          columns={[
            {
              id: "name",
              label: "Employee",
              defaultWidth: 200,
              fill: true,
              sortValue: (r) => r.name,
              render: (r) => r.name,
            },
            {
              id: "gross",
              label: "Gross",
              defaultWidth: 120,
              sortValue: (r) => r.periodGross,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.periodGross} currency={currency} />,
            },
            {
              id: "sss",
              label: "SSS EE",
              defaultWidth: 100,
              sortValue: (r) => r.parts.sssEe,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.parts.sssEe} currency={currency} />,
            },
            {
              id: "ph",
              label: "PH EE",
              defaultWidth: 100,
              sortValue: (r) => r.parts.philEe,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.parts.philEe} currency={currency} />,
            },
            {
              id: "hdmf",
              label: "HDMF EE",
              defaultWidth: 100,
              sortValue: (r) => r.parts.pagEe,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.parts.pagEe} currency={currency} />,
            },
            {
              id: "wht",
              label: "WHT",
              defaultWidth: 100,
              sortValue: (r) => r.parts.bir,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.parts.bir} currency={currency} />,
            },
            {
              id: "net",
              label: "Net",
              defaultWidth: 120,
              sortValue: (r) => r.parts.net,
              cellClassName: "tabular-nums whitespace-nowrap font-medium",
              render: (r) => <Money amount={r.parts.net} currency={currency} />,
            },
            {
              id: "er",
              label: "ER cost",
              defaultWidth: 120,
              sortValue: (r) => r.parts.employerCost,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.parts.employerCost} currency={currency} />,
            },
          ]}
          renderCard={(r) => ({
            title: r.name,
            details: [
              { label: "Gross", value: <Money amount={r.periodGross} currency={currency} /> },
              { label: "WHT", value: <Money amount={r.parts.bir} currency={currency} /> },
              {
                label: "SSS / PH / HDMF",
                value: (
                  <Money
                    amount={r.parts.sssEe + r.parts.philEe + r.parts.pagEe}
                    currency={currency}
                  />
                ),
              },
              {
                label: "ER cost",
                value: <Money amount={r.parts.employerCost} currency={currency} />,
              },
            ],
            amountLabel: "Net",
            amount: <Money amount={r.parts.net} currency={currency} />,
          })}
          gridFooter={
            <div className="item-card flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
              <span className="font-medium">Roster total (period)</span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                <span className="text-muted-foreground">
                  Gross{" "}
                  <strong className="text-foreground">
                    <Money
                      amount={roster.rows.reduce((s, r) => s + r.periodGross, 0)}
                      currency={currency}
                    />
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  Net{" "}
                  <strong className="text-foreground">
                    <Money amount={roster.period.net} currency={currency} />
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  ER cost{" "}
                  <strong className="text-foreground">
                    <Money amount={roster.period.employerCost} currency={currency} />
                  </strong>
                </span>
              </div>
            </div>
          }
          footer={(visibleIds) => (
            <tr className="border-t border-border font-medium">
              {visibleIds.has("name") ? (
                <td className="px-4 py-3 text-left" data-col="name">
                  Roster total (period)
                </td>
              ) : null}
              {visibleIds.has("gross") ? (
                <td
                  className="px-4 py-3 text-center tabular-nums whitespace-nowrap"
                  data-col="gross"
                >
                  <Money
                    amount={roster.rows.reduce((s, r) => s + r.periodGross, 0)}
                    currency={currency}
                  />
                </td>
              ) : null}
              {visibleIds.has("sss") ? (
                <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap" data-col="sss">
                  <Money amount={roster.period.sssEe} currency={currency} />
                </td>
              ) : null}
              {visibleIds.has("ph") ? (
                <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap" data-col="ph">
                  <Money amount={roster.period.philEe} currency={currency} />
                </td>
              ) : null}
              {visibleIds.has("hdmf") ? (
                <td
                  className="px-4 py-3 text-center tabular-nums whitespace-nowrap"
                  data-col="hdmf"
                >
                  <Money amount={roster.period.pagEe} currency={currency} />
                </td>
              ) : null}
              {visibleIds.has("wht") ? (
                <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap" data-col="wht">
                  <Money amount={roster.period.bir} currency={currency} />
                </td>
              ) : null}
              {visibleIds.has("net") ? (
                <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap" data-col="net">
                  <Money amount={roster.period.net} currency={currency} />
                </td>
              ) : null}
              {visibleIds.has("er") ? (
                <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap" data-col="er">
                  <Money amount={roster.period.employerCost} currency={currency} />
                </td>
              ) : null}
            </tr>
          )}
        />
      ) : null}

      {show13th ? (
        <SmartDataTable
          storageKey="prowtege-reports-ph-13th"
          title={`13th month estimate · ${year}`}
          note={`Posted paycheck gross ÷ 12 (or salaried pro-rata). Splits the TRAIN ₱90,000 tax-exempt ceiling into Exempt vs Taxable excess. ${BIR_BOOKS_DISCLAIMER}`}
          rows={filteredThirteenth}
          rowKey={(r) => r.employeeId}
          defaultSortKey="name"
          searchPlaceholder="Search employee or basis…"
          searchText={(r) => `${r.name} ${r.note}`}
          selects={[
            {
              label: "Taxability",
              value: thirteenFilter,
              options: [
                { value: "all", label: "All employees" },
                { value: "taxable", label: "Above ₱90k cap only" },
              ],
              onChange: (v) => setThirteenFilter(v as typeof thirteenFilter),
            },
          ]}
          onClearFilters={() => setThirteenFilter("all")}
          empty="No active employees."
          columns={[
            {
              id: "name",
              label: "Employee",
              defaultWidth: 190,
              fill: true,
              sortValue: (r) => r.name,
              render: (r) => r.name,
            },
            {
              id: "months",
              label: "Months",
              defaultWidth: 80,
              sortValue: (r) => r.monthsCounted,
              cellClassName: "tabular-nums",
              render: (r) => r.monthsCounted,
            },
            {
              id: "basis",
              label: "Basis",
              defaultWidth: 180,
              sortValue: (r) => r.note,
              cellClassName: "text-muted-foreground",
              render: (r) => r.note,
            },
            {
              id: "exempt",
              label: "Tax-exempt",
              defaultWidth: 130,
              sortValue: (r) => r.taxExempt,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.taxExempt} currency={currency} />,
            },
            {
              id: "taxable",
              label: "Taxable excess",
              defaultWidth: 130,
              sortValue: (r) => r.taxableExcess,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.taxableExcess} currency={currency} />,
            },
            {
              id: "estimate",
              label: "Estimate",
              defaultWidth: 140,
              sortValue: (r) => r.estimate,
              cellClassName: "tabular-nums whitespace-nowrap font-medium",
              render: (r) => <Money amount={r.estimate} currency={currency} />,
            },
          ]}
          renderCard={(r) => ({
            title: r.name,
            subtitle: `${r.monthsCounted} mo · ${r.note}`,
            details: [
              { label: "Tax-exempt", value: <Money amount={r.taxExempt} currency={currency} /> },
              {
                label: "Taxable excess",
                value: <Money amount={r.taxableExcess} currency={currency} />,
              },
            ],
            amountLabel: "Estimate",
            amount: <Money amount={r.estimate} currency={currency} />,
          })}
        />
      ) : null}

      {showBir && monthly1601.length > 0 ? (
        <SmartDataTable
          storageKey="prowtege-reports-ph-1601c"
          title={`1601-C style monthly WHT · ${year}`}
          note="From posted employee paychecks through the as-of date. Detail CSV has one row per slip."
          rows={monthly1601}
          rowKey={(r) => String(r.Period)}
          defaultSortKey="period"
          defaultSortDir="desc"
          searchPlaceholder="Search month (YYYY-MM)…"
          searchText={(r) => String(r.Period)}
          columns={[
            {
              id: "period",
              label: "Period",
              defaultWidth: 120,
              sortValue: (r) => String(r.Period),
              cellClassName: "tabular-nums",
              render: (r) => String(r.Period),
            },
            {
              id: "slips",
              label: "Slips",
              defaultWidth: 90,
              sortValue: (r) => Number(r.Paychecks),
              cellClassName: "tabular-nums",
              render: (r) => Number(r.Paychecks),
            },
            {
              id: "gross",
              label: "Gross",
              defaultWidth: 160,
              fill: true,
              sortValue: (r) => Number(r["Gross pay"]),
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => (
                <Money amount={Math.round(Number(r["Gross pay"]) * 100)} currency={currency} />
              ),
            },
            {
              id: "wht",
              label: "WHT",
              defaultWidth: 150,
              sortValue: (r) => Number(r["WHT (2214)"]),
              cellClassName: "tabular-nums whitespace-nowrap font-medium",
              render: (r) => (
                <Money amount={Math.round(Number(r["WHT (2214)"]) * 100)} currency={currency} />
              ),
            },
          ]}
          renderCard={(r) => ({
            title: String(r.Period),
            subtitle: `${r.Paychecks} paychecks`,
            details: [
              {
                label: "Gross pay",
                value: (
                  <Money amount={Math.round(Number(r["Gross pay"]) * 100)} currency={currency} />
                ),
              },
            ],
            amountLabel: "WHT",
            amount: (
              <Money amount={Math.round(Number(r["WHT (2214)"]) * 100)} currency={currency} />
            ),
          })}
        />
      ) : null}
      <RegionalPayrollSections asOf={asOf} year={year} currency={currency} mods={mods} />
    </div>
  );
}
