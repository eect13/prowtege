import { createFileRoute } from "@tanstack/react-router";
import { Copy, ExternalLink, Filter, Plus, Printer } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { AppShell } from "@/components/app-shell";
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { CsvButton } from "@/components/export-menu";
import { ListToolbar } from "@/components/filter-pills";
import { DocCards } from "@/components/doc-cards";
import { ListViewMenu } from "@/components/list-view-menu";
import { SmartDataTable } from "@/components/smart-data-table";
import { useListView } from "@/components/view-toggle";
import { ListFilters, applySortValue, useListPeriod } from "@/components/list-filters";
import { useReportViewCount } from "@/components/status-bar";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ListPrint } from "@/components/list-print";
import { ManualJournalDialog } from "@/components/manual-journal-dialog";
import { Money } from "@/components/money";
import { requestPrint, usePrintPreviewOpen } from "@/components/print-preview";
import { RowActions } from "@/components/row-actions";
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ledgerRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { formatDate, formatMoney } from "@/lib/finance/format";
import { accountRegisterLines, trialBalance } from "@/lib/finance/ledger";
import { openProps, openTxn } from "@/lib/finance/open-record";
import { useEntrySort, type EntrySort } from "@/lib/finance/sort";
import { useFinanceData } from "@/lib/finance/store";
import type { Account, JournalEntry } from "@/lib/finance/types";

export const Route = createFileRoute("/ledger")({ component: LedgerPage });

const ACCOUNT_TYPE_LABELS: Record<Account["type"], string> = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  income: "Income",
  expense: "Expense",
};

const SOURCE_TYPE_LABELS: Record<string, string> = {
  check: "Check",
  receipt: "Receipt",
  payment: "Payment",
  bill: "Bill",
  "bill-payment": "Bill payment",
  invoice: "Invoice",
  transfer: "Transfer",
  deposit: "Deposit",
  expense: "Expense",
  opening: "Opening",
  reversal: "Reversal",
  manual: "Manual",
  close: "Close",
  condensed: "Condensed",
};

function formatAccountType(type: Account["type"]): string {
  return ACCOUNT_TYPE_LABELS[type] ?? type;
}

function formatSourceType(source: string): string {
  return (
    SOURCE_TYPE_LABELS[source] ?? source.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase())
  );
}

const EMPTY_ACCT_REG = {
  account: undefined as Account | undefined,
  opening: 0,
  totalDebit: 0,
  totalCredit: 0,
  ending: 0,
  lines: [] as ReturnType<typeof accountRegisterLines>["lines"],
};

function LedgerPage() {
  const data = useFinanceData();
  const { openMenu } = useContextMenu();
  const { settings, accounts, journals } = data;
  const idx = getFinanceIndex(data);
  const period = useListPeriod("month");
  const acctAsOf = period.to || undefined;
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [view, setView] = useListView("ledger");
  const [acctView, setAcctView] = useListView("ledger-accounts");
  const [tab, setTab] = useState("journal");
  const [manualOpen, setManualOpen] = useState(false);
  const printOpen = usePrintPreviewOpen();
  const [selectedAcctId, setSelectedAcctId] = useState<string>(() => accounts[0]?.id ?? "");
  const [coaQuery, setCoaQuery] = useState("");
  const deferredCoaQuery = useDeferredValue(coaQuery);
  const [coaType, setCoaType] = useState<"all" | Account["type"]>("all");
  const [coaNonZero, setCoaNonZero] = useState<"all" | "nonzero">("all");
  const [regDir, setRegDir] = useState<"all" | "debit" | "credit">("all");
  const [source, setSource] = useState<"all" | JournalEntry["sourceType"]>("all");
  const journalFitRef = useRef<(() => void) | null>(null);
  const journalResetRef = useRef<(() => void) | null>(null);
  const coaFitRef = useRef<(() => void) | null>(null);
  const coaResetRef = useRef<(() => void) | null>(null);
  const resolvedAcctId = accounts.some((a) => a.id === selectedAcctId)
    ? selectedAcctId
    : (accounts[0]?.id ?? "");
  const sortedAccountsForSelect = useMemo(
    () => [...accounts].sort((a, b) => a.code.localeCompare(b.code)),
    [accounts],
  );
  const tb = useMemo(
    () => (tab === "accounts" ? trialBalance(data, acctAsOf) : []),
    [tab, data, acctAsOf],
  );
  const accountBalancesById = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of tb) map.set(row.account.id, row.balance);
    return map;
  }, [tb]);
  const tbTotals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const r of tb) {
      debit += r.debit;
      credit += r.credit;
    }
    return { debit, credit };
  }, [tb]);
  const acctReg = useMemo(
    () =>
      tab === "register" && resolvedAcctId
        ? accountRegisterLines(data, resolvedAcctId, { dateFrom: period.from, dateTo: period.to })
        : EMPTY_ACCT_REG,
    [tab, data, resolvedAcctId, period.from, period.to],
  );
  const regVisibleLines = useMemo(
    () =>
      acctReg.lines
        .map((line, seq) => ({ ...line, seq }))
        .filter((l) => {
          if (regDir === "debit") return l.debit > 0;
          if (regDir === "credit") return l.credit > 0;
          return true;
        }),
    [acctReg.lines, regDir],
  );
  const [regViewState, setRegViewState] = useState<{
    sorted: Array<(typeof regVisibleLines)[number]>;
    visible: Record<string, boolean>;
  } | null>(null);
  const regExportLines = regViewState?.sorted ?? regVisibleLines;
  const regExportVis = regViewState?.visible;
  const filteredAccounts = useMemo(() => {
    if (tab !== "accounts") return [];
    const cq = deferredCoaQuery.trim().toLowerCase();
    return accounts.filter((a) => {
      if (coaType !== "all" && a.type !== coaType) return false;
      if (coaNonZero === "nonzero" && (accountBalancesById.get(a.id) ?? 0) === 0) return false;
      if (cq && !`${a.code} ${a.name} ${formatAccountType(a.type)}`.toLowerCase().includes(cq))
        return false;
      return true;
    });
  }, [tab, accounts, coaType, coaNonZero, deferredCoaQuery, accountBalancesById]);

  const filtered = useMemo(() => {
    if (tab !== "journal") return [];
    const q = deferredQuery.trim().toLowerCase();
    return journals.filter((e) => {
      if (source !== "all" && e.sourceType !== source) return false;
      if (!period.inRange(e.date)) return false;
      if (!q) return true;
      const acctMatch = e.lines.some((l) => {
        const a = idx.accountsById.get(l.accountId);
        return a ? `${a.code} ${a.name}`.toLowerCase().includes(q) : false;
      });
      return (
        acctMatch ||
        [e.description, e.sourceType, formatSourceType(e.sourceType), e.date]
          .join(" ")
          .toLowerCase()
          .includes(q)
      );
    });
  }, [tab, journals, idx, deferredQuery, source, period]);

  const getters = useMemo(
    () => ({
      date: (e: JournalEntry) => e.date,
      description: (e: JournalEntry) => e.description,
      source: (e: JournalEntry) => e.sourceType,
      debit: (e: JournalEntry) => e.lines.reduce((s, l) => s + l.debit, 0),
      credit: (e: JournalEntry) => e.lines.reduce((s, l) => s + l.credit, 0),
    }),
    [],
  );
  const sort = useEntrySort(filtered, "date", getters, "desc");
  const acctGetters = useMemo(
    () => ({
      code: (a: Account) => a.code,
      name: (a: Account) => a.name,
      type: (a: Account) => a.type,
      balance: (a: Account) => accountBalancesById.get(a.id) ?? 0,
    }),
    [accountBalancesById],
  );
  const coaSort = useEntrySort(filteredAccounts, "code", acctGetters, "asc");
  const filteredTb = useMemo(() => {
    const allowedIds = new Set(filteredAccounts.map((a) => a.id));
    return tb.filter((r) => allowedIds.has(r.account.id));
  }, [tb, filteredAccounts]);
  const filteredTbTotals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const r of filteredTb) {
      debit += r.debit;
      credit += r.credit;
    }
    return { debit, credit };
  }, [filteredTb]);
  useReportViewCount(
    tab === "accounts" ? "accounts" : tab === "register" ? "account lines" : "entries",
    tab === "accounts"
      ? filteredAccounts.length
      : tab === "register"
        ? regExportLines.length
        : sort.sorted.length,
  );
  const jVis = useColVisible("prowtege-journal-vis", JRN_VIS_IDS);
  const aVis = useColVisible("prowtege-accounts-vis", ACCT_VIS_IDS);
  const printSpec = useMemo(() => {
    if (!printOpen) {
      return {
        title: "General ledger",
        visible: undefined,
        columns: [] as Array<{ key: string; label: string; align?: "right" }>,
        rows: [] as Array<Record<string, string>>,
      };
    }
    if (tab === "accounts") {
      return {
        title: acctAsOf ? `Chart of accounts (as of ${formatDate(acctAsOf)})` : "Chart of accounts",
        visible: aVis.on,
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "type", label: "Type" },
          { key: "balance", label: "Balance", align: "right" as const },
        ],
        rows: coaSort.sorted.map((a) => ({
          code: a.code,
          name: a.name,
          type: formatAccountType(a.type),
          balance: formatMoney(accountBalancesById.get(a.id) ?? 0, settings.currency),
        })),
      };
    }
    if (tab === "register") {
      return {
        title: acctReg.account
          ? `Account register · ${acctReg.account.code} ${acctReg.account.name}`
          : "Account register",
        visible: regExportVis,
        columns: [
          { key: "date", label: "Date" },
          { key: "description", label: "Description" },
          { key: "source", label: "Source" },
          { key: "debit", label: "Debit", align: "right" as const },
          { key: "credit", label: "Credit", align: "right" as const },
          { key: "balance", label: "Balance", align: "right" as const },
        ],
        rows: regExportLines.map((l) => ({
          date: formatDate(l.date),
          description: l.description,
          source: formatSourceType(l.sourceType),
          debit: l.debit > 0 ? formatMoney(l.debit, settings.currency) : "",
          credit: l.credit > 0 ? formatMoney(l.credit, settings.currency) : "",
          balance: formatMoney(l.balance, settings.currency),
        })),
      };
    }
    return {
      title: "General ledger",
      visible: jVis.on,
      columns: [
        { key: "date", label: "Date" },
        { key: "description", label: "Description" },
        { key: "source", label: "Source" },
        { key: "debit", label: "Debit", align: "right" as const },
        { key: "credit", label: "Credit", align: "right" as const },
      ],
      rows: sort.sorted.map((e) => {
        const debit = e.lines.reduce((s, l) => s + l.debit, 0);
        const credit = e.lines.reduce((s, l) => s + l.credit, 0);
        return {
          date: formatDate(e.date),
          description: e.description,
          source: formatSourceType(e.sourceType),
          debit: formatMoney(debit, settings.currency),
          credit: formatMoney(credit, settings.currency),
        };
      }),
    };
  }, [
    printOpen,
    tab,
    aVis.on,
    jVis.on,
    coaSort.sorted,
    acctAsOf,
    acctReg.account,
    regExportLines,
    regExportVis,
    sort.sorted,
    settings.currency,
    accountBalancesById,
  ]);

  function openAccountRegister(accountId: string) {
    setSelectedAcctId(accountId);
    setTab("register");
  }

  return (
    <AppShell
      title="General ledger"
      description="Every movement is double-entry. Switch between all journal entries, Chart of accounts, and per-account running registers."
      wide
      actions={
        <>
          <CsvButton
            filename={
              tab === "accounts"
                ? "chart-of-accounts.csv"
                : tab === "register"
                  ? `account-register-${acctReg.account?.code ?? "account"}.csv`
                  : "general-ledger.csv"
            }
            rows={() =>
              tab === "accounts"
                ? coaSort.sorted.map((a) => ({
                    Code: a.code,
                    Name: a.name,
                    Type: formatAccountType(a.type),
                    Balance: (accountBalancesById.get(a.id) ?? 0) / 100,
                  }))
                : tab === "register"
                  ? regExportLines.map((l) => ({
                      Date: l.date,
                      Description: l.description,
                      Memo: l.memo,
                      Source: formatSourceType(l.sourceType),
                      Debit: l.debit / 100,
                      Credit: l.credit / 100,
                      Balance: l.balance / 100,
                    }))
                  : ledgerRows(data, sort.sorted)
            }
            visible={tab === "accounts" ? aVis.on : tab === "register" ? regExportVis : jVis.on}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button onClick={() => setManualOpen(true)}>
            <Plus />
            New journal
          </Button>
        </>
      }
    >
      <ManualJournalDialog open={manualOpen} onClose={() => setManualOpen(false)} />
      <Tabs value={tab} onValueChange={setTab} className="min-w-0 max-w-full">
        <TabsList className="mb-3">
          <TabsTrigger value="journal">Journal</TabsTrigger>
          <TabsTrigger value="accounts">Chart of accounts</TabsTrigger>
          <TabsTrigger value="register">Account register</TabsTrigger>
        </TabsList>
        <TabsContent value="journal">
          <ListToolbar
            query={query}
            onQuery={setQuery}
            placeholder="Search description"
            label="Search journal"
          >
            <ListFilters
              datePreset={period.preset}
              dateFrom={period.from}
              dateTo={period.to}
              onPreset={period.applyPreset}
              onDateFrom={period.setDateFrom}
              onDateTo={period.setDateTo}
              defaultPreset="month"
              selects={[
                {
                  label: "Source",
                  value: source,
                  options: [
                    { value: "all", label: "All" },
                    { value: "check", label: "Check" },
                    { value: "receipt", label: "Receipt" },
                    { value: "payment", label: "Payment" },
                    { value: "bill", label: "Bill" },
                    { value: "bill-payment", label: "Bill payment" },
                    { value: "invoice", label: "Invoice" },
                    { value: "transfer", label: "Transfer" },
                    { value: "deposit", label: "Deposit" },
                    { value: "expense", label: "Expense" },
                    { value: "opening", label: "Opening" },
                    { value: "reversal", label: "Reversal" },
                    { value: "manual", label: "Manual" },
                    { value: "close", label: "Close" },
                    { value: "condensed", label: "Condensed" },
                  ],
                  onChange: (v) => setSource(v as typeof source),
                },
              ]}
              sortValue={`${sort.key}:${sort.dir}`}
              sortOptions={[
                { value: "date:desc", label: "Date · newest" },
                { value: "date:asc", label: "Date · oldest" },
                { value: "description:asc", label: "Description" },
                { value: "debit:desc", label: "Debit high–low" },
              ]}
              onSort={(v) => applySortValue(sort.set, v)}
              onClear={() => {
                setSource("all");
                period.reset();
              }}
            />
            <ListViewMenu
              layout={view}
              onLayout={setView}
              hiddenCount={view === "list" ? jVis.hiddenCount : undefined}
              extra={view === "list" ? viewColumnExtra(JRN_CHIPS, jVis) : undefined}
              onFitAll={view === "list" ? () => journalFitRef.current?.() : undefined}
              onResetWidths={view === "list" ? () => journalResetRef.current?.() : undefined}
            />
          </ListToolbar>
          {view === "grid" ? (
            <DocCards
              empty="No journal entries yet."
              rows={sort.sorted.map((e) => {
                const amt = e.lines.reduce((s, l) => s + l.debit, 0);
                return {
                  id: e.id,
                  title: e.description,
                  meta: `${formatDate(e.date)} · ${formatSourceType(e.sourceType)}`,
                  amount: amt,
                  currency: settings.currency,
                  onOpen: () => openTxn("journal", e.id),
                  onContextMenu: (ev) => {
                    openMenu(ev, [
                      {
                        label: "Open / Edit journal",
                        icon: <ExternalLink className="size-3.5" />,
                        onSelect: () => openTxn("journal", e.id),
                      },
                      "separator",
                      ...copyMoneyEntries(amt, settings.currency, "amount"),
                      {
                        label: "Copy description",
                        icon: <Copy className="size-3.5" />,
                        onSelect: () => void copyText(e.description, "description"),
                      },
                    ]);
                  },
                };
              })}
            />
          ) : (
            <JournalTable
              entries={sort.sorted}
              currency={settings.currency}
              sort={sort}
              vis={jVis}
              registerFit={(fn) => {
                journalFitRef.current = fn;
              }}
              registerReset={(fn) => {
                journalResetRef.current = fn;
              }}
            />
          )}
        </TabsContent>
        <TabsContent value="accounts">
          <ListToolbar
            query={coaQuery}
            onQuery={setCoaQuery}
            placeholder="Search code or account name"
            label="Search chart of accounts"
          >
            <ListFilters
              selects={[
                {
                  label: "Account type",
                  value: coaType,
                  options: [
                    { value: "all", label: "All types" },
                    { value: "asset", label: "Asset" },
                    { value: "liability", label: "Liability" },
                    { value: "equity", label: "Equity" },
                    { value: "income", label: "Income" },
                    { value: "expense", label: "Expense" },
                  ],
                  onChange: (v) => setCoaType(v as typeof coaType),
                },
                {
                  label: "Balance",
                  value: coaNonZero,
                  options: [
                    { value: "all", label: "All accounts" },
                    { value: "nonzero", label: "Non-zero only" },
                  ],
                  onChange: (v) => setCoaNonZero(v as typeof coaNonZero),
                },
              ]}
              sortValue={`${coaSort.key}:${coaSort.dir}`}
              sortOptions={[
                { value: "code:asc", label: "Code · ascending" },
                { value: "code:desc", label: "Code · descending" },
                { value: "name:asc", label: "Account A–Z" },
                { value: "type:asc", label: "Type" },
                { value: "balance:desc", label: "Balance · high–low" },
                { value: "balance:asc", label: "Balance · low–high" },
              ]}
              onSort={(v) => applySortValue(coaSort.set, v)}
              onClear={() => {
                setCoaType("all");
                setCoaNonZero("all");
                setCoaQuery("");
              }}
            />
            <ListViewMenu
              layout={acctView}
              onLayout={setAcctView}
              hiddenCount={acctView === "list" ? aVis.hiddenCount : undefined}
              extra={acctView === "list" ? viewColumnExtra(ACCT_CHIPS, aVis) : undefined}
              onFitAll={acctView === "list" ? () => coaFitRef.current?.() : undefined}
              onResetWidths={acctView === "list" ? () => coaResetRef.current?.() : undefined}
            />
          </ListToolbar>
          {acctAsOf ? (
            <p className="mb-2.5 text-xs text-muted-foreground">
              Showing cumulative account balances as of{" "}
              <span className="font-medium text-foreground">{formatDate(acctAsOf)}</span> (based on
              the active period end date).
            </p>
          ) : null}
          {acctView === "grid" ? (
            <DocCards
              empty="No accounts match."
              rows={coaSort.sorted.map((a) => ({
                id: a.id,
                title: `${a.code} · ${a.name}`,
                meta: formatAccountType(a.type),
                amount: accountBalancesById.get(a.id) ?? 0,
                currency: settings.currency,
                actions: (
                  <Button
                    type="button"
                    variant="outline"
                    size="row"
                    onClick={() => openAccountRegister(a.id)}
                  >
                    Register
                  </Button>
                ),
                onOpen: () => openAccountRegister(a.id),
                onContextMenu: (e) => {
                  const bal = accountBalancesById.get(a.id) ?? 0;
                  openMenu(e, [
                    {
                      label: "View account register",
                      icon: <ExternalLink className="size-3.5" />,
                      onSelect: () => openAccountRegister(a.id),
                    },
                    {
                      label: "Filter journal by this account",
                      icon: <Filter className="size-3.5" />,
                      onSelect: () => {
                        setQuery(a.code);
                        setTab("journal");
                      },
                    },
                    "separator",
                    ...copyMoneyEntries(bal, settings.currency, "balance"),
                    {
                      label: "Copy code & name",
                      icon: <Copy className="size-3.5" />,
                      onSelect: () => void copyText(`${a.code} ${a.name}`, "account"),
                    },
                  ]);
                },
              }))}
            />
          ) : (
            <AccountsTable
              accounts={coaSort.sorted}
              sort={coaSort}
              currency={settings.currency}
              balancesById={accountBalancesById}
              asOfLabel={acctAsOf ? `Balance (as of ${formatDate(acctAsOf)})` : "Balance"}
              vis={aVis}
              registerFit={(fn) => {
                coaFitRef.current = fn;
              }}
              registerReset={(fn) => {
                coaResetRef.current = fn;
              }}
              onFilterJournal={(acctName) => {
                setQuery(acctName);
                setTab("journal");
              }}
              onOpenRegister={openAccountRegister}
            />
          )}
          <p className="mt-3 text-xs text-muted-foreground tabular-nums">
            {acctAsOf ? `As of ${formatDate(acctAsOf)} · ` : ""}
            {filteredTb.length < tb.length ? (
              <>
                Filtered subtotal debit{" "}
                <Money
                  amount={filteredTbTotals.debit}
                  currency={settings.currency}
                  className="inline font-medium text-foreground"
                />
                {" / credit "}
                <Money
                  amount={filteredTbTotals.credit}
                  currency={settings.currency}
                  className="inline font-medium text-foreground"
                />
                {" · All accounts "}
                <span
                  className={
                    tbTotals.debit === tbTotals.credit
                      ? "font-medium text-credit"
                      : "font-medium text-destructive"
                  }
                >
                  {tbTotals.debit === tbTotals.credit ? "in balance" : "out of balance"}
                </span>
              </>
            ) : (
              <>
                Trial balance debit{" "}
                <Money
                  amount={tbTotals.debit}
                  currency={settings.currency}
                  className="inline font-medium text-foreground"
                />
                {" / credit "}
                <Money
                  amount={tbTotals.credit}
                  currency={settings.currency}
                  className="inline font-medium text-foreground"
                />
              </>
            )}
          </p>
        </TabsContent>
        <TabsContent value="register">
          <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card p-3">
            <Select value={resolvedAcctId} onValueChange={setSelectedAcctId}>
              <SelectTrigger
                className="h-11 min-w-60 max-w-full sm:w-80"
                aria-label="Select GL account"
              >
                <SelectValue placeholder="Choose GL account" />
              </SelectTrigger>
              <SelectContent>
                {sortedAccountsForSelect.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.code} · {a.name} ({formatAccountType(a.type)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
              <span className="text-muted-foreground">
                {period.from || period.to
                  ? `${period.from ? formatDate(period.from) : "Start"} – ${period.to ? formatDate(period.to) : "Today"}`
                  : "All dates"}
              </span>
              <span className="text-muted-foreground">
                Opening{" "}
                <Money
                  amount={acctReg.opening}
                  currency={settings.currency}
                  className="inline font-medium text-foreground"
                />
              </span>
              <span className="text-muted-foreground">
                Debits{" "}
                <Money
                  amount={acctReg.totalDebit}
                  currency={settings.currency}
                  className="inline font-medium text-foreground"
                />
              </span>
              <span className="text-muted-foreground">
                Credits{" "}
                <Money
                  amount={acctReg.totalCredit}
                  currency={settings.currency}
                  className="inline font-medium text-foreground"
                />
              </span>
              <span className="text-muted-foreground">
                Ending{" "}
                <Money
                  amount={acctReg.ending}
                  currency={settings.currency}
                  className="inline font-semibold text-foreground"
                />
              </span>
            </div>
          </div>
          <SmartDataTable
            storageKey="prowtege-ledger-acct-reg"
            rows={regVisibleLines}
            rowKey={(l) => l.id}
            defaultSortKey="date"
            defaultSortDir="asc"
            searchPlaceholder="Search description, source, or memo…"
            searchText={(l) =>
              `${l.date} ${l.description} ${l.sourceType} ${formatSourceType(l.sourceType)} ${l.memo}`
            }
            selects={[
              {
                label: "Direction",
                value: regDir,
                options: [
                  { value: "all", label: "All entries" },
                  { value: "debit", label: "Debits only" },
                  { value: "credit", label: "Credits only" },
                ],
                onChange: (v) => setRegDir(v as typeof regDir),
              },
            ]}
            onClearFilters={() => {
              setRegDir("all");
            }}
            empty="No entries in this GL account for the active period."
            onRowClick={(l) => openTxn("journal", l.journalId)}
            onViewChange={setRegViewState}
            onCardContextMenu={(ev, l) => {
              openMenu(ev, [
                {
                  label: "Open / Edit journal",
                  icon: <ExternalLink className="size-3.5" />,
                  onSelect: () => openTxn("journal", l.journalId),
                },
                "separator",
                ...copyMoneyEntries(l.balance, settings.currency, "balance"),
                ...(l.debit > 0 ? copyMoneyEntries(l.debit, settings.currency, "debit") : []),
                ...(l.credit > 0 ? copyMoneyEntries(l.credit, settings.currency, "credit") : []),
                {
                  label: "Copy description",
                  icon: <Copy className="size-3.5" />,
                  onSelect: () => void copyText(l.description, "description"),
                },
              ]);
            }}
            columns={[
              {
                id: "date",
                label: "Date",
                defaultWidth: 112,
                sortValue: (l) => `${l.date}#${String(l.seq).padStart(7, "0")}`,
                cellClassName: "whitespace-nowrap tabular-nums",
                render: (l) => formatDate(l.date),
              },
              {
                id: "description",
                label: "Description",
                defaultWidth: 260,
                fill: true,
                sortValue: (l) => l.description,
                render: (l) => (
                  <>
                    <span className="font-medium">{l.description}</span>
                    {l.memo ? (
                      <span className="ml-2 text-xs text-muted-foreground">{l.memo}</span>
                    ) : null}
                  </>
                ),
              },
              {
                id: "source",
                label: "Source",
                defaultWidth: 118,
                sortValue: (l) => formatSourceType(l.sourceType),
                cellClassName: "text-muted-foreground",
                render: (l) => formatSourceType(l.sourceType),
              },
              {
                id: "debit",
                label: "Debit",
                defaultWidth: 128,
                sortValue: (l) => l.debit,
                cellClassName: "tabular-nums whitespace-nowrap",
                render: (l) =>
                  l.debit > 0 ? <Money amount={l.debit} currency={settings.currency} /> : "—",
              },
              {
                id: "credit",
                label: "Credit",
                defaultWidth: 128,
                sortValue: (l) => l.credit,
                cellClassName: "tabular-nums whitespace-nowrap",
                render: (l) =>
                  l.credit > 0 ? <Money amount={l.credit} currency={settings.currency} /> : "—",
              },
              {
                id: "balance",
                label: "Balance",
                defaultWidth: 136,
                sortValue: (l) => l.balance,
                cellClassName: "tabular-nums whitespace-nowrap font-medium",
                render: (l) => <Money amount={l.balance} currency={settings.currency} />,
              },
            ]}
            renderCard={(l) => ({
              title: l.description,
              subtitle: `${formatDate(l.date)} · ${formatSourceType(l.sourceType)}${l.memo ? ` · ${l.memo}` : ""}`,
              details: [
                {
                  label: "Debit",
                  value:
                    l.debit > 0 ? <Money amount={l.debit} currency={settings.currency} /> : "—",
                },
                {
                  label: "Credit",
                  value:
                    l.credit > 0 ? <Money amount={l.credit} currency={settings.currency} /> : "—",
                },
              ],
              amountLabel: "Balance",
              amount: <Money amount={l.balance} currency={settings.currency} />,
            })}
          />
        </TabsContent>
      </Tabs>
      <ListPrint
        title={printSpec.title}
        visible={printSpec.visible}
        columns={printSpec.columns}
        rows={printSpec.rows}
      />
    </AppShell>
  );
}

const JRN_COLS = {
  date: 118,
  description: 280,
  source: 120,
  debit: 128,
  credit: 128,
} as const;
const JRN_CHIPS = [
  { id: "date", label: "Date" },
  { id: "description", label: "Description" },
  { id: "source", label: "Source" },
  { id: "debit", label: "Debit" },
  { id: "credit", label: "Credit" },
] as const;
const JRN_VIS_IDS = JRN_CHIPS.map((c) => c.id);

function JournalTable({
  entries,
  currency,
  sort,
  vis,
  registerFit,
  registerReset,
}: {
  entries: JournalEntry[];
  currency: string;
  sort: EntrySort<JournalEntry>;
  vis: ReturnType<typeof useColVisible>;
  registerFit?: (fn: () => void) => void;
  registerReset?: (fn: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const cols = useColWidths("prowtege-journal-cols", JRN_COLS);
  const colAligns = useColAligns(
    "prowtege-journal-col-aligns",
    Object.keys(JRN_COLS) as Array<keyof typeof JRN_COLS>,
  );
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((r) => r.id),
    onOpen: (id) => openTxn("journal", id),
  });
  const rows = sort.sorted;
  const gridRef = useRef<HTMLDivElement>(null);
  const listVirt = useListVirtualizer(rows.length, gridRef, (index) => rows[index]?.id ?? index);
  function fit(id: keyof typeof JRN_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  registerFit?.(() => {
    for (const c of JRN_CHIPS) {
      if (vis.on[c.id] !== false) fit(c.id, c.label);
    }
  });
  registerReset?.(() => cols.resetWidths());
  const visibleCount = JRN_CHIPS.filter((c) => vis.on[c.id] !== false).length || 1;
  if (entries.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted-foreground">No journal entries yet.</p>
    );
  }
  return (
    <ListCard ref={pointer.bindContainer(gridRef)} tabIndex={0} className="outline-none">
      <table
        ref={cols.tableRef}
        className="text-sm"
        style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
      >
        <colgroup>
          {(Object.keys(JRN_COLS) as Array<keyof typeof JRN_COLS>)
            .filter((id) => vis.on[id] !== false)
            .map((id) => (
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
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.date}
                onWidth={(n) => cols.setWidth("date", n)}
                onFit={() => fit("date", "Date")}
                align={colAligns.aligns.date ?? "center"}
                onAlign={(a) => colAligns.setAlign("date", a)}
              />
            ) : null}
            {vis.on.description !== false ? (
              <SortHeader
                label="Description"
                column="description"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.description}
                onWidth={(n) => cols.setWidth("description", n)}
                onFit={() => fit("description", "Description")}
                align={colAligns.aligns.description ?? "center"}
                onAlign={(a) => colAligns.setAlign("description", a)}
                fill
              />
            ) : null}
            {vis.on.source !== false ? (
              <SortHeader
                label="Source"
                column="source"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.source}
                onWidth={(n) => cols.setWidth("source", n)}
                onFit={() => fit("source", "Source")}
                align={colAligns.aligns.source ?? "center"}
                onAlign={(a) => colAligns.setAlign("source", a)}
              />
            ) : null}
            {vis.on.debit !== false ? (
              <SortHeader
                label="Debit"
                column="debit"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.debit}
                onWidth={(n) => cols.setWidth("debit", n)}
                onFit={() => fit("debit", "Debit")}
                align={colAligns.aligns.debit ?? "center"}
                onAlign={(a) => colAligns.setAlign("debit", a)}
              />
            ) : null}
            {vis.on.credit !== false ? (
              <SortHeader
                label="Credit"
                column="credit"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.credit}
                onWidth={(n) => cols.setWidth("credit", n)}
                onFit={() => fit("credit", "Credit")}
                align={colAligns.aligns.credit ?? "center"}
                onAlign={(a) => colAligns.setAlign("credit", a)}
              />
            ) : null}
          </tr>
        </thead>
        <tbody>
          <VirtPad height={listVirt.padTop} colSpan={visibleCount} />
          {listVirt.items.map((v) => {
            const entry = rows[v.index];
            if (!entry) return null;
            const debit = entry.lines.reduce((s, l) => s + l.debit, 0);
            const credit = entry.lines.reduce((s, l) => s + l.credit, 0);
            return (
              <tr
                key={entry.id}
                className="border-b border-border/70 last:border-0"
                data-focused={pointer.activeId === entry.id ? "true" : undefined}
                data-row-id={entry.id}
                aria-current={pointer.activeId === entry.id ? "true" : undefined}
                {...openProps("journal", entry.id)}
                onClick={() => pointer.setActiveId(entry.id)}
                onContextMenu={(e) => {
                  pointer.setActiveId(entry.id);
                  const items: ContextMenuEntry[] = [
                    {
                      label: "Open / Edit journal",
                      icon: <ExternalLink className="size-3.5" />,
                      onSelect: () => openTxn("journal", entry.id),
                    },
                    "separator",
                    ...copyMoneyEntries(debit, currency, "amount"),
                    {
                      label: "Copy description",
                      icon: <Copy className="size-3.5" />,
                      onSelect: () => void copyText(entry.description, "description"),
                    },
                  ];
                  openMenu(e, items);
                }}
              >
                {vis.on.date !== false ? (
                  <td
                    className={cn(
                      "px-4 py-3 whitespace-nowrap",
                      alignClass(colAligns.aligns.date ?? "center"),
                    )}
                    data-col="date"
                    data-align={colAligns.aligns.date ?? "center"}
                  >
                    {formatDate(entry.date)}
                  </td>
                ) : null}
                {vis.on.description !== false ? (
                  <td
                    className={cn(
                      "px-4 py-3 font-medium",
                      alignClass(colAligns.aligns.description ?? "center"),
                    )}
                    data-col="description"
                    data-align={colAligns.aligns.description ?? "center"}
                  >
                    {entry.description}
                  </td>
                ) : null}
                {vis.on.source !== false ? (
                  <td
                    className={cn(
                      "px-4 py-3 text-muted-foreground",
                      alignClass(colAligns.aligns.source ?? "center"),
                    )}
                    data-col="source"
                    data-align={colAligns.aligns.source ?? "center"}
                  >
                    {formatSourceType(entry.sourceType)}
                  </td>
                ) : null}
                {vis.on.debit !== false ? (
                  <td
                    className={cn("px-4 py-3", alignClass(colAligns.aligns.debit ?? "center"))}
                    data-col="debit"
                    data-align={colAligns.aligns.debit ?? "center"}
                  >
                    <Money amount={debit} currency={currency} />
                  </td>
                ) : null}
                {vis.on.credit !== false ? (
                  <td
                    className={cn("px-4 py-3", alignClass(colAligns.aligns.credit ?? "center"))}
                    data-col="credit"
                    data-align={colAligns.aligns.credit ?? "center"}
                  >
                    <Money amount={credit} currency={currency} />
                  </td>
                ) : null}
              </tr>
            );
          })}
          <VirtPad height={listVirt.padBottom} colSpan={visibleCount} />
        </tbody>
      </table>
    </ListCard>
  );
}

const ACCT_COLS = {
  code: 88,
  name: 240,
  type: 120,
  balance: 156,
  actions: 164,
} as const;
const ACCT_CHIPS = [
  { id: "code", label: "Code" },
  { id: "name", label: "Account" },
  { id: "type", label: "Type" },
  { id: "balance", label: "Balance" },
  { id: "actions", label: "Actions" },
] as const;
const ACCT_VIS_IDS = ACCT_CHIPS.map((c) => c.id);

function AccountsTable({
  accounts: _accounts,
  sort,
  currency,
  balancesById,
  asOfLabel,
  vis,
  registerFit,
  registerReset,
  onFilterJournal,
  onOpenRegister,
}: {
  accounts: Account[];
  sort: EntrySort<Account>;
  currency: string;
  balancesById: Map<string, number>;
  asOfLabel: string;
  vis: ReturnType<typeof useColVisible>;
  registerFit?: (fn: () => void) => void;
  registerReset?: (fn: () => void) => void;
  onFilterJournal: (acctCodeAndName: string) => void;
  onOpenRegister: (accountId: string) => void;
}) {
  const { openMenu } = useContextMenu();
  const cols = useColWidths("prowtege-accounts-cols", ACCT_COLS);
  const colAligns = useColAligns("prowtege-accounts-col-aligns", ACCT_VIS_IDS);
  const gridRef = useRef<HTMLDivElement>(null);
  const acctRowIds = useMemo(() => sort.sorted.map((a) => a.id), [sort.sorted]);
  const pointer = useTableKeyboardFocus({
    ids: acctRowIds,
    onOpen: onOpenRegister,
  });
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
  );
  function fit(id: keyof typeof ACCT_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  registerFit?.(() => {
    for (const c of ACCT_CHIPS) {
      if (vis.on[c.id] !== false) fit(c.id, c.label);
    }
  });
  registerReset?.(() => cols.resetWidths());
  const visibleCount = ACCT_CHIPS.filter((c) => vis.on[c.id] !== false).length || 1;
  return (
    <ListCard ref={pointer.bindContainer(gridRef)} tabIndex={0} className="outline-none">
      <table
        ref={cols.tableRef}
        className="text-sm"
        style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
      >
        <colgroup>
          {(Object.keys(ACCT_COLS) as Array<keyof typeof ACCT_COLS>)
            .filter((id) => vis.on[id] !== false)
            .map((id) => (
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
            {vis.on.code !== false ? (
              <SortHeader
                label="Code"
                column="code"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.code}
                onWidth={(n) => cols.setWidth("code", n)}
                onFit={() => fit("code", "Code")}
                align={colAligns.aligns.code ?? "center"}
                onAlign={(a) => colAligns.setAlign("code", a)}
              />
            ) : null}
            {vis.on.name !== false ? (
              <SortHeader
                label="Account"
                column="name"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.name}
                onWidth={(n) => cols.setWidth("name", n)}
                onFit={() => fit("name", "Account")}
                align={colAligns.aligns.name ?? "center"}
                onAlign={(a) => colAligns.setAlign("name", a)}
                fill
              />
            ) : null}
            {vis.on.type !== false ? (
              <SortHeader
                label="Type"
                column="type"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.type}
                onWidth={(n) => cols.setWidth("type", n)}
                onFit={() => fit("type", "Type")}
                align={colAligns.aligns.type ?? "center"}
                onAlign={(a) => colAligns.setAlign("type", a)}
              />
            ) : null}
            {vis.on.balance !== false ? (
              <SortHeader
                label={asOfLabel}
                column="balance"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.balance}
                onWidth={(n) => cols.setWidth("balance", n)}
                onFit={() => fit("balance", asOfLabel)}
                align={colAligns.aligns.balance ?? "center"}
                onAlign={(a) => colAligns.setAlign("balance", a)}
              />
            ) : null}
            {vis.on.actions !== false ? (
              <ActionsHeader
                width={cols.widths.actions}
                onWidth={(n) => cols.setWidth("actions", n)}
                onFit={() => fit("actions", "Actions")}
              />
            ) : null}
          </tr>
        </thead>
        <tbody>
          {sort.sorted.length === 0 ? (
            <tr>
              <td colSpan={visibleCount} className="px-4 py-8 text-center text-muted-foreground">
                No accounts match.
              </td>
            </tr>
          ) : (
            <>
              <VirtPad height={listVirt.padTop} colSpan={visibleCount} />
              {listVirt.items.map((v) => {
                const account = sort.sorted[v.index];
                if (!account) return null;
                return (
                  <tr
                    key={account.id}
                    className="border-b border-border/70 last:border-0"
                    data-focused={pointer.activeId === account.id ? "true" : undefined}
                    data-row-id={account.id}
                    aria-current={pointer.activeId === account.id ? "true" : undefined}
                    onClick={() => pointer.setActiveId(account.id)}
                    onDoubleClick={() => onOpenRegister(account.id)}
                    onContextMenu={(e) => {
                      pointer.setActiveId(account.id);
                      const bal = balancesById.get(account.id) ?? 0;
                      openMenu(e, [
                        {
                          label: "View account register",
                          icon: <ExternalLink className="size-3.5" />,
                          onSelect: () => onOpenRegister(account.id),
                        },
                        {
                          label: "Filter journal by this account",
                          icon: <Filter className="size-3.5" />,
                          onSelect: () => onFilterJournal(account.code),
                        },
                        "separator",
                        ...copyMoneyEntries(bal, currency, "balance"),
                        {
                          label: "Copy code & name",
                          icon: <Copy className="size-3.5" />,
                          onSelect: () =>
                            void copyText(`${account.code} ${account.name}`, "account"),
                        },
                      ]);
                    }}
                  >
                    {vis.on.code !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 tabular-nums",
                          alignClass(colAligns.aligns.code ?? "center"),
                        )}
                        data-col="code"
                        data-align={colAligns.aligns.code ?? "center"}
                      >
                        {account.code}
                      </td>
                    ) : null}
                    {vis.on.name !== false ? (
                      <td
                        className={cn("px-4 py-3", alignClass(colAligns.aligns.name ?? "center"))}
                        data-col="name"
                        data-align={colAligns.aligns.name ?? "center"}
                      >
                        {account.name}
                      </td>
                    ) : null}
                    {vis.on.type !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 text-muted-foreground",
                          alignClass(colAligns.aligns.type ?? "center"),
                        )}
                        data-col="type"
                        data-align={colAligns.aligns.type ?? "center"}
                      >
                        {formatAccountType(account.type)}
                      </td>
                    ) : null}
                    {vis.on.balance !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 tabular-nums whitespace-nowrap",
                          alignClass(colAligns.aligns.balance ?? "center"),
                        )}
                        data-col="balance"
                        data-align={colAligns.aligns.balance ?? "center"}
                      >
                        <Money amount={balancesById.get(account.id) ?? 0} currency={currency} />
                      </td>
                    ) : null}
                    {vis.on.actions !== false ? (
                      <td
                        className={cn(
                          "col-actions px-4 py-3 no-print",
                          alignClass(colAligns.aligns.actions ?? "center"),
                        )}
                        data-col="actions"
                        data-align={colAligns.aligns.actions ?? "center"}
                      >
                        <RowActions
                          primary={
                            <Button
                              type="button"
                              variant="outline"
                              size="row"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                onOpenRegister(account.id);
                              }}
                            >
                              Register
                            </Button>
                          }
                          items={[
                            {
                              label: "Journal",
                              onSelect: () => onFilterJournal(account.code),
                            },
                          ]}
                        />
                      </td>
                    ) : null}
                  </tr>
                );
              })}
              <VirtPad height={listVirt.padBottom} colSpan={visibleCount} />
            </>
          )}
        </tbody>
      </table>
    </ListCard>
  );
}
