import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Copy, ExternalLink, Printer } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { copyMoneyEntries, copyText, useContextMenu } from "@/components/context-menu-provider";
import { DateInput } from "@/components/date-input";
import { CardGrid, DocCards } from "@/components/doc-cards";
import { CsvButton } from "@/components/export-menu";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters } from "@/components/list-filters";
import { SmartDataTable } from "@/components/smart-data-table";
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
import { AGE_LABEL, AGE_ORDER, agingTotals, apAging, arAging, type AgingRow } from "@/lib/finance/aging";
import { trialBalanceRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { formatDate, todayIso } from "@/lib/finance/format";
import { useGlobalPeriod } from "@/lib/period-store";
import { useReportViewCount, useSyncBusyStatus } from "@/components/status-bar";
import { incomeStatement, safekeepingCash, spendableCash, totalCash, trialBalance, vatBalances } from "@/lib/finance/ledger";
import {
  BIR_BOOKS_DISCLAIMER,
  thirteenthMonthCsvRows,
  thirteenthMonthEstimates,
  vatSummaryRows,
  withholding1601cMonthlySummary,
  withholding1601cRows,
} from "@/lib/finance/ph-bir";
import { VAT_BOOKS_DISCLAIMER } from "@/lib/finance/generic-vat";
import { payrollRemittance, remittanceIsEmpty, rosterStatutoryCsvRows, rosterStatutoryEstimate } from "@/lib/finance/ph-payroll";
import { FxPanel, GenericVatWorkbook, RegionalPayrollSections } from "@/components/regional-reports";
import { modulesOf, type Account } from "@/lib/finance/types";
import { openProps, openTxn } from "@/lib/finance/open-record";
import { useEntrySort } from "@/lib/finance/sort";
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

function ReportsPage() {
  const data = useFinanceData();
  const settings = data.settings;
  const mods = modulesOf(settings);
  const showPhPayroll = mods.phPayroll;
  const show13th = mods.ph13thMonth;
  const showBir = mods.phBirExports;
  const showFx = mods.multiCurrency;
  const showPayrollTab =
    showPhPayroll || show13th || showBir || mods.usPayroll || mods.sgCpf || mods.auBas || mods.ukPaye;
  const globalPeriod = useGlobalPeriod();
  const [asOf, setAsOf] = useState(() => globalPeriod.to || todayIso());
  useEffect(() => {
    setAsOf(globalPeriod.to || todayIso());
  }, [globalPeriod.to]);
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
    startReportTransition(() => setTab(next));
  };
  useEffect(() => {
    if ((!showPayrollTab && tab === "payroll") || (!showFx && tab === "fx")) setTab("aging");
  }, [showPayrollTab, showFx, tab]);
  const ageVis = useColVisible("prowtege-aging-vis", AGE_VIS_IDS);
  const tbVis = useColVisible("prowtege-tb-vis", TB_VIS_IDS);
  const plVis = useColVisible("prowtege-pl-vis", PL_VIS_IDS);
  const [ageView, setAgeView] = useListView("reports-aging");
  const [tbView, setTbView] = useListView("reports-tb");
  const [plView, setPlView] = useListView("reports-pl");
  const ageFitAr = useRef<(() => void) | null>(null);
  const ageFitAp = useRef<(() => void) | null>(null);
  const tbFit = useRef<(() => void) | null>(null);
  const plFit = useRef<(() => void) | null>(null);
  const tb = useMemo(() => trialBalance(data, asOf), [data, asOf]);
  const pl = useMemo(() => incomeStatement(data, asOf), [data, asOf]);
  const cashSpendable = useMemo(() => spendableCash(data), [data]);
  const cashSafekeeping = useMemo(() => safekeepingCash(data), [data]);
  const cashTotal = useMemo(() => totalCash(data), [data]);
  const debit = tb.reduce((s, r) => s + r.debit, 0);
  const credit = tb.reduce((s, r) => s + r.credit, 0);
  const ar = useMemo(() => arAging(data, asOf), [data, asOf]);
  const ap = useMemo(() => apAging(data, asOf), [data, asOf]);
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
  useReportViewCount("report lines", tab === "aging" ? arVisible.length + apVisible.length : tab === "pl" ? plVisible.length : tbVisible.length);
  const packed = packedThrough(data);

  return (
    <AppShell
      title="Reports"
      description="Trial balance, profit and loss, VAT, optional regional payroll / tax stubs, FX, and 30/60/90 aging as of a date."
      wide
      actions={
        <>
          <CsvButton
            filename={
              tab === "aging"
                ? `aging-${asOf}.csv`
                : tab === "pl"
                  ? `profit-and-loss-${asOf}.csv`
                  : tab === "vat"
                    ? `vat-${asOf}.csv`
                    : tab === "fx"
                      ? `fx-rates-${asOf}.csv`
                      : `trial-balance-${asOf}.csv`
            }
            rows={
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
                  : tab === "vat"
                    ? vatSummaryRows(data, asOf)
                    : tab === "fx"
                      ? settings.fxRates.map((fx) => ({
                          From: fx.from,
                          To: fx.to,
                          Rate: fx.rate,
                          AsOf: fx.asOf || asOf,
                        }))
                      : trialBalanceRows(data, asOf)
            }
            visible={tab === "tb" ? tbVis.on : tab === "pl" ? plVis.on : undefined}
          />
          <Button asChild variant="outline">
            <Link to="/forecast">Daily bank balances</Link>
          </Button>
          {!(tab === "payroll" && !showPhPayroll) ? (
            <Button variant="outline" onClick={requestPrint}>
              <Printer />
              Print
            </Button>
          ) : null}
        </>
      }
    >
      <div className="mb-4 max-w-xs">
        <p className="mb-1 text-xs text-muted-foreground">As of</p>
        <DateInput value={asOf} onChange={setAsOf} />
      </div>
      {packed ? (
        <p className="mb-3 text-xs text-muted-foreground">
          Detail through {formatDate(packed)} is in a year file. Balances still include that summary.
        </p>
      ) : null}
      <Tabs value={tab} onValueChange={selectReportTab} className="min-w-0 max-w-full">
        <TabsList className="mb-4">
          <TabsTrigger value="aging">Aging</TabsTrigger>
          <TabsTrigger value="tb">Trial balance</TabsTrigger>
          <TabsTrigger value="pl">Profit and loss</TabsTrigger>
          <TabsTrigger value="vat">VAT</TabsTrigger>
          {showPayrollTab ? <TabsTrigger value="payroll">Payroll</TabsTrigger> : null}
          {showFx ? <TabsTrigger value="fx">FX</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="aging">
          <ListToolbar query={query} onQuery={setQuery} placeholder="Search party or number" label="Search aging">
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
              onClear={() => {
                setAgeSide("all");
                setAgeBucket("all");
                setQuery("");
              }}
            />
            <ListViewMenu
              layout={ageView}
              onLayout={setAgeView}
              hiddenCount={ageView === "list" ? ageVis.hiddenCount : undefined}
              extra={ageView === "list" ? viewColumnExtra(AGE_CHIPS, ageVis) : undefined}
              onFitAll={ageView === "list" ? () => { ageFitAr.current?.(); ageFitAp.current?.(); } : undefined}
            />
          </ListToolbar>
          <div className="reports-aging">
            {ageSide !== "ap" ? (
              <AgingTable title="Receivables" kind="invoice" rows={arVisible} currency={settings.currency} vis={ageVis} layout={ageView} registerFit={(fn) => { ageFitAr.current = fn; }} />
            ) : null}
            {ageSide !== "ar" ? (
              <AgingTable title="Payables" kind="bill" rows={apVisible} currency={settings.currency} vis={ageVis} layout={ageView} registerFit={(fn) => { ageFitAp.current = fn; }} />
            ) : null}
          </div>
        </TabsContent>
        <TabsContent value="tb">
          <ListToolbar query={query} onQuery={setQuery} placeholder="Search account" label="Search trial balance">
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
              onClear={() => {
                setTbType("all");
                setQuery("");
              }}
            />
            <ListViewMenu
              layout={tbView}
              onLayout={setTbView}
              hiddenCount={tbView === "list" ? tbVis.hiddenCount : undefined}
              extra={tbView === "list" ? viewColumnExtra(TB_CHIPS, tbVis) : undefined}
              onFitAll={tbView === "list" ? () => { tbFit.current?.(); } : undefined}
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
                Current Cash Assets: Spendable{" "}
                <Money amount={cashSpendable} currency={settings.currency} className="font-medium text-foreground" />
                {" · "}In Safekeeping (-SK){" "}
                <Money amount={cashSafekeeping} currency={settings.currency} className="font-medium text-foreground" />
                {" · "}Total{" "}
                <Money amount={cashTotal} currency={settings.currency} className="font-medium text-foreground" />
              </p>
            ) : null}
          </div>
          <TrialTable rows={tbVisible} currency={settings.currency} vis={tbVis} layout={tbView} registerFit={(fn) => { tbFit.current = fn; }} />
        </TabsContent>
        <TabsContent value="pl">
          <ListToolbar query={query} onQuery={setQuery} placeholder="Search account" label="Search profit and loss">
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
              onClear={() => {
                setPlType("all");
                setQuery("");
              }}
            />
            <ListViewMenu
              layout={plView}
              onLayout={setPlView}
              hiddenCount={plView === "list" ? plVis.hiddenCount : undefined}
              extra={plView === "list" ? viewColumnExtra(PL_CHIPS, plVis) : undefined}
              onFitAll={plView === "list" ? () => { plFit.current?.(); } : undefined}
            />
          </ListToolbar>
          <PlTable rows={plVisible} net={pl.net} currency={settings.currency} vis={plVis} layout={plView} registerFit={(fn) => { plFit.current = fn; }} />
        </TabsContent>
        <TabsContent value="vat">
          <VatPanel asOf={asOf} currency={settings.currency} birExports={showBir} genericVat={mods.genericVat} />
        </TabsContent>
        {showPayrollTab ? (
          <TabsContent value="payroll">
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
        tab={
          tab === "tb" || tab === "pl" || tab === "vat" || (tab === "payroll" && showPayrollTab) || (tab === "fx" && showFx)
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

function AgingTable({
  title,
  kind,
  rows,
  currency,
  vis,
  layout,
  registerFit,
}: {
  title: string;
  kind: "invoice" | "bill";
  rows: AgingRow[];
  currency: string;
  vis: ReturnType<typeof useColVisible>;
  layout: "list" | "grid";
  registerFit?: (fitAll: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const totals = agingTotals(rows);
  const grand = rows.reduce((s, r) => s + r.amount, 0);
  const getters = useMemo(
    () => ({
      party: (r: AgingRow) => r.party,
      number: (r: AgingRow) => r.number,
      due: (r: AgingRow) => r.dueDate,
      age: (r: AgingRow) => r.bucket,
      amount: (r: AgingRow) => r.amount,
    }),
    [],
  );
  const sort = useEntrySort(rows, "due", getters, "asc");
  const cols = useColWidths(`prowtege-aging-${kind}-cols`, AGE_COLS);
  const colAligns = useColAligns(`prowtege-aging-${kind}-col-aligns`, Object.keys(AGE_COLS) as Array<keyof typeof AGE_COLS>);
  const gridRef = useRef<HTMLDivElement>(null);
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((r) => r.id),
    onOpen: (id) => openTxn(kind, id),
  });
  const listVirt = useListVirtualizer(sort.sorted.length, gridRef, (index) => sort.sorted[index]?.id ?? index, 48, layout === "list");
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
  useEffect(() => {
    registerFit?.(() => fitAllRef.current());
  }, [registerFit]);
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
      sort.sorted.map((row) => ({
        id: row.id,
        title: row.party,
        meta: [row.number, formatDate(row.dueDate), AGE_LABEL[row.bucket]].filter(Boolean).join(" · "),
        amount: row.amount,
        currency,
        onOpen: () => openTxn(kind, row.id),
      })),
    [sort.sorted, currency, kind],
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
              <Money amount={grand} currency={currency} className="item-card-amount font-medium tabular-nums" />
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
        {...vis.hideAttrs}
      >
        <table ref={cols.tableRef} className="text-sm" style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}>
          <colgroup>
            {(Object.keys(AGE_COLS) as Array<keyof typeof AGE_COLS>).map((id) => (
              <col key={id} className={listColClass(id)} style={listColWidthStyle(id, cols.widths[id], vis.on[id] !== false)} data-col={id} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <SortHeader label="Party" column="party" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.party} onWidth={(n) => cols.setWidth("party", n)} onFit={() => fit("party", "Party")} align={colAligns.aligns.party ?? "center"} onAlign={(a) => colAligns.setAlign("party", a)} fill />
              <SortHeader label="No." column="number" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.number} onWidth={(n) => cols.setWidth("number", n)} onFit={() => fit("number", "No.")} align={colAligns.aligns.number ?? "center"} onAlign={(a) => colAligns.setAlign("number", a)} />
              <SortHeader label="Due" column="due" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.due} onWidth={(n) => cols.setWidth("due", n)} onFit={() => fit("due", "Due")} align={colAligns.aligns.due ?? "center"} onAlign={(a) => colAligns.setAlign("due", a)} />
              <SortHeader label="Age" column="age" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.age} onWidth={(n) => cols.setWidth("age", n)} onFit={() => fit("age", "Age")} align={colAligns.aligns.age ?? "center"} onAlign={(a) => colAligns.setAlign("age", a)} />
              <SortHeader label="Open" column="amount" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.amount} onWidth={(n) => cols.setWidth("amount", n)} onFit={() => fit("amount", "Open")} align={colAligns.aligns.amount ?? "center"} onAlign={(a) => colAligns.setAlign("amount", a)} />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  Nothing open.
                </td>
              </tr>
            ) : (
              <>
                <VirtPad height={listVirt.padTop} colSpan={5} />
                {listVirt.items.map((v) => {
                  const row = sort.sorted[v.index];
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
                          { label: kind === "invoice" ? "Open invoice" : "Open bill", icon: <ExternalLink className="size-3.5" />, onSelect: () => openTxn(kind, row.id) },
                          "separator",
                          ...copyMoneyEntries(row.amount, currency, "open balance"),
                          { label: "Copy party name", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(row.party, "party") },
                          { label: "Copy number", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(row.number, "number") },
                        ]);
                      }}
                    >
                      <td className={cn("px-3 py-2", alignClass(colAligns.aligns.party ?? "center"))} data-col="party" data-align={colAligns.aligns.party ?? "center"}>{row.party}</td>
                      <td className={cn("px-3 py-2 whitespace-nowrap", alignClass(colAligns.aligns.number ?? "center"))} data-col="number" data-align={colAligns.aligns.number ?? "center"}>{row.number}</td>
                      <td className={cn("px-3 py-2 whitespace-nowrap", alignClass(colAligns.aligns.due ?? "center"))} data-col="due" data-align={colAligns.aligns.due ?? "center"}>{formatDate(row.dueDate)}</td>
                      <td className={cn("px-3 py-2 whitespace-nowrap", alignClass(colAligns.aligns.age ?? "center"))} data-col="age" data-align={colAligns.aligns.age ?? "center"}>{AGE_LABEL[row.bucket]}</td>
                      <td className={cn("px-3 py-2 whitespace-nowrap", alignClass(colAligns.aligns.amount ?? "center"))} data-col="amount" data-align={colAligns.aligns.amount ?? "center"}>
                        <Money amount={row.amount} currency={currency} />
                      </td>
                    </tr>
                  );
                })}
                <VirtPad height={listVirt.padBottom} colSpan={5} />
              </>
            )}
            <tr>
              <td className="px-3 py-2 font-medium" colSpan={4}>
                Total
              </td>
              <td className={cn("px-3 py-2 font-medium whitespace-nowrap", alignClass(colAligns.aligns.amount ?? "center"))} data-col="amount" data-align={colAligns.aligns.amount ?? "center"}>
                <Money amount={grand} currency={currency} />
              </td>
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
  registerFit,
}: {
  rows: TbRow[];
  currency: string;
  vis: ReturnType<typeof useColVisible>;
  layout: "list" | "grid";
  registerFit?: (fitAll: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const cols = useColWidths("prowtege-tb-cols", TB_COLS);
  const colAligns = useColAligns("prowtege-tb-col-aligns", Object.keys(TB_COLS) as Array<keyof typeof TB_COLS>);
  const gridRef = useRef<HTMLDivElement>(null);
  const getters = useMemo(
    () => ({
      account: (r: TbRow) => `${r.account.code} ${r.account.name}`,
      debit: (r: TbRow) => r.debit,
      credit: (r: TbRow) => r.credit,
    }),
    [],
  );
  const sort = useEntrySort(rows, "account", getters, "asc");
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((r) => r.account.id),
  });
  const listVirt = useListVirtualizer(sort.sorted.length, gridRef, (index) => sort.sorted[index]?.account.id ?? index, 48, layout === "list");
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
  useEffect(() => {
    registerFit?.(() => fitAllRef.current());
  }, [registerFit]);
  if (layout === "grid") {
    return (
      <CardGrid items={sort.sorted} empty="No accounts on the trial balance." getId={(r) => r.account.id}>
        {(row) => (
          <div className="item-card">
            <span className="item-card-title block min-w-0 break-words font-medium">
              <span className="text-muted-foreground">{row.account.code}</span> {row.account.name}
            </span>
            <div className="item-card-meta mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-muted-foreground">
              <span className="whitespace-nowrap">
                Debit{" "}
                {row.debit ? (
                  <Money amount={row.debit} currency={currency} className="font-medium text-foreground tabular-nums" />
                ) : (
                  "—"
                )}
              </span>
              <span className="whitespace-nowrap">
                Credit{" "}
                {row.credit ? (
                  <Money amount={row.credit} currency={currency} className="font-medium text-foreground tabular-nums" />
                ) : (
                  "—"
                )}
              </span>
            </div>
          </div>
        )}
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
      {...vis.hideAttrs}
    >
      <table ref={cols.tableRef} className="text-sm" style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}>
        <colgroup>
          {(Object.keys(TB_COLS) as Array<keyof typeof TB_COLS>).map((id) => (
            <col key={id} className={listColClass(id)} style={listColWidthStyle(id, cols.widths[id], vis.on[id] !== false)} data-col={id} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <SortHeader label="Account" column="account" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.account} onWidth={(n) => cols.setWidth("account", n)} onFit={() => fit("account", "Account")} align={colAligns.aligns.account ?? "center"} onAlign={(a) => colAligns.setAlign("account", a)} fill />
            <SortHeader label="Debit" column="debit" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.debit} onWidth={(n) => cols.setWidth("debit", n)} onFit={() => fit("debit", "Debit")} align={colAligns.aligns.debit ?? "center"} onAlign={(a) => colAligns.setAlign("debit", a)} />
            <SortHeader label="Credit" column="credit" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.credit} onWidth={(n) => cols.setWidth("credit", n)} onFit={() => fit("credit", "Credit")} align={colAligns.aligns.credit ?? "center"} onAlign={(a) => colAligns.setAlign("credit", a)} />
          </tr>
        </thead>
        <tbody>
          <VirtPad height={listVirt.padTop} colSpan={3} />
          {listVirt.items.map((v) => {
            const row = sort.sorted[v.index];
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
                    { label: "Copy account code & name", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(`${row.account.code} ${row.account.name}`, "account") },
                    ...copyMoneyEntries(row.debit || row.credit, currency, row.debit ? "debit" : "credit"),
                  ]);
                }}
              >
                <td className={cn("px-4 py-2", alignClass(colAligns.aligns.account ?? "center"))} data-col="account" data-align={colAligns.aligns.account ?? "center"}>
                  <span className="text-muted-foreground">{row.account.code}</span> {row.account.name}
                </td>
                <td className={cn("px-4 py-2 whitespace-nowrap", alignClass(colAligns.aligns.debit ?? "center"))} data-col="debit" data-align={colAligns.aligns.debit ?? "center"}>
                  {row.debit ? <Money amount={row.debit} currency={currency} /> : ""}
                </td>
                <td className={cn("px-4 py-2 whitespace-nowrap", alignClass(colAligns.aligns.credit ?? "center"))} data-col="credit" data-align={colAligns.aligns.credit ?? "center"}>
                  {row.credit ? <Money amount={row.credit} currency={currency} /> : ""}
                </td>
              </tr>
            );
          })}
          <VirtPad height={listVirt.padBottom} colSpan={3} />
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
  currency,
  vis,
  layout,
  registerFit,
}: {
  rows: PlRow[];
  net: number;
  currency: string;
  vis: ReturnType<typeof useColVisible>;
  layout: "list" | "grid";
  registerFit?: (fitAll: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const cols = useColWidths("prowtege-pl-cols", PL_COLS);
  const colAligns = useColAligns("prowtege-pl-col-aligns", Object.keys(PL_COLS) as Array<keyof typeof PL_COLS>);
  const gridRef = useRef<HTMLDivElement>(null);
  const getters = useMemo(
    () => ({
      account: (r: PlRow) => `${r.account.code} ${r.account.name}`,
      amount: (r: PlRow) => (r.account.type === "expense" ? -r.amount : r.amount),
    }),
    [],
  );
  const sort = useEntrySort(rows, "account", getters, "asc");
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((r) => r.account.id),
  });
  const listVirt = useListVirtualizer(sort.sorted.length, gridRef, (index) => sort.sorted[index]?.account.id ?? index, 48, layout === "list");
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
  useEffect(() => {
    registerFit?.(() => fitAllRef.current());
  }, [registerFit]);
  if (layout === "grid") {
    return (
      <div className="space-y-3">
        <CardGrid items={sort.sorted} empty="No income or expense accounts in range." getId={(r) => r.account.id}>
          {(row) => (
            <div className="item-card">
              <span className="item-card-title block min-w-0 break-words font-medium">
                <span className="text-muted-foreground">{row.account.code}</span> {row.account.name}
              </span>
              <Money
                amount={row.account.type === "expense" ? -row.amount : row.amount}
                currency={currency}
                signed
                className="item-card-amount mt-1 font-medium tabular-nums"
              />
            </div>
          )}
        </CardGrid>
        <div className="item-card flex items-center justify-between gap-3">
          <span className="item-card-title font-medium">Net income</span>
          <Money amount={net} currency={currency} signed className="item-card-amount font-medium tabular-nums" />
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
      {...vis.hideAttrs}
    >
      <table ref={cols.tableRef} className="text-sm" style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}>
        <colgroup>
          {(Object.keys(PL_COLS) as Array<keyof typeof PL_COLS>).map((id) => (
            <col key={id} className={listColClass(id)} style={listColWidthStyle(id, cols.widths[id], vis.on[id] !== false)} data-col={id} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <SortHeader label="Account" column="account" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.account} onWidth={(n) => cols.setWidth("account", n)} onFit={() => fit("account", "Account")} align={colAligns.aligns.account ?? "center"} onAlign={(a) => colAligns.setAlign("account", a)} fill />
            <SortHeader label="Amount" column="amount" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.amount} onWidth={(n) => cols.setWidth("amount", n)} onFit={() => fit("amount", "Amount")} align={colAligns.aligns.amount ?? "center"} onAlign={(a) => colAligns.setAlign("amount", a)} />
          </tr>
        </thead>
        <tbody>
          <VirtPad height={listVirt.padTop} colSpan={2} />
          {listVirt.items.map((v) => {
            const row = sort.sorted[v.index];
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
                    { label: "Copy account code & name", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(`${row.account.code} ${row.account.name}`, "account") },
                    ...copyMoneyEntries(signed, currency, "amount"),
                  ]);
                }}
              >
                <td className={cn("px-4 py-2", alignClass(colAligns.aligns.account ?? "center"))} data-col="account" data-align={colAligns.aligns.account ?? "center"}>
                  <span className="text-muted-foreground">{row.account.code}</span> {row.account.name}
                </td>
                <td className={cn("px-4 py-2 whitespace-nowrap", alignClass(colAligns.aligns.amount ?? "center"))} data-col="amount" data-align={colAligns.aligns.amount ?? "center"}>
                  <Money
                    amount={row.account.type === "expense" ? -row.amount : row.amount}
                    currency={currency}
                    signed
                  />
                </td>
              </tr>
            );
          })}
          <VirtPad height={listVirt.padBottom} colSpan={2} />
          <tr>
            <td className="px-4 py-3 font-medium">Net income</td>
            <td className={cn("px-4 py-3 font-medium whitespace-nowrap", alignClass(colAligns.aligns.amount ?? "center"))} data-col="amount" data-align={colAligns.aligns.amount ?? "center"}>
              <Money amount={net} currency={currency} signed />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function VatPanel({ asOf, currency, birExports, genericVat }: { asOf: string; currency: string; birExports: boolean; genericVat: boolean }) {
  const data = useFinanceData();
  const vat = vatBalances(data, asOf);
  const vatRows = useMemo(
    () => [
      { id: "output", account: "Output VAT Payable (2200)", kind: "Output", amount: vat.output, signed: false },
      { id: "input", account: "Input VAT Receivable (1300)", kind: "Input", amount: vat.input, signed: false },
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
            <CsvButton filename={`vat-summary-${asOf}.csv`} rows={vatSummaryRows(data, asOf)} label="Export VAT CSV" />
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
            render: (r) => <span className={r.id === "net" ? "font-medium" : undefined}>{r.account}</span>,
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
          amount: <Money amount={r.amount} currency={currency} signed={r.signed} />,
        })}
        footnote={
          <>
            Output from taxed invoices and cash sales, input from taxed bills. Amount on a bill is VAT-inclusive when Tax % is set.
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
      { id: "philhealth", code: "2212", account: "PhilHealth Payable (2212)", amount: p.philhealth },
      { id: "pagibig", code: "2213", account: "Pag-IBIG Payable (2213)", amount: p.pagibig },
      { id: "wht", code: "2214", account: "Withholding Tax Payable (2214)", amount: p.wht },
      { id: "other", code: "2210", account: "Other withholdings (2210)", amount: p.other },
      { id: "employer", code: "5310", account: "Employer contributions (5310)", amount: p.employer },
    ];
    return remitFilter === "nonzero" ? all.filter((r) => r.amount !== 0) : all;
  }, [p, remitFilter]);
  const [thirteenFilter, setThirteenFilter] = useState<"all" | "taxable">("all");
  const filteredThirteenth = useMemo(
    () => (thirteenFilter === "taxable" ? thirteenth.filter((r) => r.taxableExcess > 0) : thirteenth),
    [thirteenth, thirteenFilter],
  );

  return (
    <div className="space-y-6">
      {(showBir || show13th || roster) ? (
        <div className="flex flex-wrap gap-2">
          {showBir ? (
            <>
              <CsvButton
                filename={`1601c-withholding-${year}.csv`}
                rows={withholding1601cRows(data, from, asOf)}
                label="Export 1601-C CSV"
              />
              <CsvButton
                filename={`1601c-monthly-${year}.csv`}
                rows={monthly1601}
                label="Export monthly WHT"
              />
            </>
          ) : null}
          {show13th ? (
            <CsvButton
              filename={`13th-month-${year}.csv`}
              rows={thirteenthMonthCsvRows(data, year, asOf)}
              label="Export 13th month"
            />
          ) : null}
          {roster ? (
            <CsvButton
              filename={`payroll-roster-estimate-${year}.csv`}
              rows={rosterStatutoryCsvRows(roster)}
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
            { id: "code", label: "Code", defaultWidth: 84, sortValue: (r) => r.code, render: (r) => r.code },
            { id: "account", label: "Account", defaultWidth: 280, fill: true, sortValue: (r) => r.account, render: (r) => r.account },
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
            amount: <Money amount={r.amount} currency={currency} />,
          })}
          footnote={
            <>
              2026 PH statutory from posted paychecks. Period worksheet — not the annual income tax return or TRAIN year-end annualization. {BIR_BOOKS_DISCLAIMER}
              {p.sss === 0 && p.philhealth === 0 && p.pagibig === 0 && p.wht === 0 && data.checks.some((c) => c.payee === "Staff payroll" && !c.employeeId && c.status !== "voided")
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
            { id: "name", label: "Employee", defaultWidth: 200, fill: true, sortValue: (r) => r.name, render: (r) => r.name },
            { id: "gross", label: "Gross", defaultWidth: 120, sortValue: (r) => r.periodGross, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.periodGross} currency={currency} /> },
            { id: "sss", label: "SSS EE", defaultWidth: 100, sortValue: (r) => r.parts.sssEe, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.parts.sssEe} currency={currency} /> },
            { id: "ph", label: "PH EE", defaultWidth: 100, sortValue: (r) => r.parts.philEe, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.parts.philEe} currency={currency} /> },
            { id: "hdmf", label: "HDMF EE", defaultWidth: 100, sortValue: (r) => r.parts.pagEe, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.parts.pagEe} currency={currency} /> },
            { id: "wht", label: "WHT", defaultWidth: 100, sortValue: (r) => r.parts.bir, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.parts.bir} currency={currency} /> },
            { id: "net", label: "Net", defaultWidth: 120, sortValue: (r) => r.parts.net, cellClassName: "tabular-nums whitespace-nowrap font-medium", render: (r) => <Money amount={r.parts.net} currency={currency} /> },
            { id: "er", label: "ER cost", defaultWidth: 120, sortValue: (r) => r.parts.employerCost, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.parts.employerCost} currency={currency} /> },
          ]}
          renderCard={(r) => ({
            title: r.name,
            details: [
              { label: "Gross", value: <Money amount={r.periodGross} currency={currency} /> },
              { label: "WHT", value: <Money amount={r.parts.bir} currency={currency} /> },
              { label: "SSS / PH / HDMF", value: <Money amount={r.parts.sssEe + r.parts.philEe + r.parts.pagEe} currency={currency} /> },
              { label: "ER cost", value: <Money amount={r.parts.employerCost} currency={currency} /> },
            ],
            amount: <Money amount={r.parts.net} currency={currency} />,
          })}
          footer={
            <tr className="border-t border-border font-medium">
              <td className="px-4 py-3 text-left">Roster total</td>
              <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap"><Money amount={roster.monthly.monthlyGross} currency={currency} /></td>
              <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap"><Money amount={roster.monthly.sssEe} currency={currency} /></td>
              <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap"><Money amount={roster.monthly.philEe} currency={currency} /></td>
              <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap"><Money amount={roster.monthly.pagEe} currency={currency} /></td>
              <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap"><Money amount={roster.monthly.bir} currency={currency} /></td>
              <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap"><Money amount={roster.monthly.net} currency={currency} /></td>
              <td className="px-4 py-3 text-center tabular-nums whitespace-nowrap"><Money amount={roster.monthly.employerCost} currency={currency} /></td>
            </tr>
          }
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
            { id: "name", label: "Employee", defaultWidth: 190, fill: true, sortValue: (r) => r.name, render: (r) => r.name },
            { id: "months", label: "Months", defaultWidth: 80, sortValue: (r) => r.monthsCounted, cellClassName: "tabular-nums", render: (r) => r.monthsCounted },
            { id: "basis", label: "Basis", defaultWidth: 180, sortValue: (r) => r.note, cellClassName: "text-muted-foreground", render: (r) => r.note },
            { id: "exempt", label: "Tax-exempt", defaultWidth: 130, sortValue: (r) => r.taxExempt, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.taxExempt} currency={currency} /> },
            { id: "taxable", label: "Taxable excess", defaultWidth: 130, sortValue: (r) => r.taxableExcess, cellClassName: "tabular-nums whitespace-nowrap", render: (r) => <Money amount={r.taxableExcess} currency={currency} /> },
            { id: "estimate", label: "Estimate", defaultWidth: 140, sortValue: (r) => r.estimate, cellClassName: "tabular-nums whitespace-nowrap font-medium", render: (r) => <Money amount={r.estimate} currency={currency} /> },
          ]}
          renderCard={(r) => ({
            title: r.name,
            subtitle: `${r.monthsCounted} mo · ${r.note}`,
            details: [
              { label: "Tax-exempt", value: <Money amount={r.taxExempt} currency={currency} /> },
              { label: "Taxable excess", value: <Money amount={r.taxableExcess} currency={currency} /> },
            ],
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
            { id: "period", label: "Period", defaultWidth: 120, sortValue: (r) => String(r.Period), cellClassName: "tabular-nums", render: (r) => String(r.Period) },
            { id: "slips", label: "Slips", defaultWidth: 90, sortValue: (r) => Number(r.Paychecks), cellClassName: "tabular-nums", render: (r) => Number(r.Paychecks) },
            {
              id: "gross",
              label: "Gross",
              defaultWidth: 160,
              fill: true,
              sortValue: (r) => Number(r["Gross pay"]),
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={Math.round(Number(r["Gross pay"]) * 100)} currency={currency} />,
            },
            {
              id: "wht",
              label: "WHT",
              defaultWidth: 150,
              sortValue: (r) => Number(r["WHT (2214)"]),
              cellClassName: "tabular-nums whitespace-nowrap font-medium",
              render: (r) => <Money amount={Math.round(Number(r["WHT (2214)"]) * 100)} currency={currency} />,
            },
          ]}
          renderCard={(r) => ({
            title: String(r.Period),
            subtitle: `${r.Paychecks} paychecks`,
            details: [{ label: "Gross pay", value: <Money amount={Math.round(Number(r["Gross pay"]) * 100)} currency={currency} /> }],
            amount: <Money amount={Math.round(Number(r["WHT (2214)"]) * 100)} currency={currency} />,
          })}
        />
      ) : null}
      <RegionalPayrollSections asOf={asOf} year={year} currency={currency} mods={mods} />
    </div>
  );
}
