import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus, Printer } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Copy, Edit, Trash2 } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { copyMoneyEntries, copyText, useContextMenu } from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DateInput, MonthInput } from "@/components/date-input";
import { CsvButton } from "@/components/export-menu";
import { Field } from "@/components/field";
import { FilterPills, ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue } from "@/components/list-filters";
import { ListViewMenu } from "@/components/list-view-menu";
import { useListView } from "@/components/view-toggle";
import { CardGrid } from "@/components/doc-cards";
import { Money } from "@/components/money";
import { requestPrint, usePrintPreviewOpen } from "@/components/print-preview";
import { ListPrint } from "@/components/list-print";
import { StatCard, StatStrip } from "@/components/stat-strip";
import { useReportViewCount } from "@/components/status-bar";
import { Sparkline } from "@/components/sparkline";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { RowActions } from "@/components/row-actions";
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { cn } from "@/lib/utils";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";
import { stopOpen } from "@/lib/finance/open-record";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  bankDailyBalanceForecast,
  cashForecast,
  forecastAsOf,
  projectedCash,
} from "@/lib/finance/forecast";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  addDaysIso,
  currentMonth,
  formatDate,
  formatMoney,
  parseAmountToCents,
  todayIso,
} from "@/lib/finance/format";
import { openPayables, openReceivables, pendingChecksTotal, totalCash } from "@/lib/finance/ledger";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { FORECAST_DAY_OPTIONS, parseForecastDays } from "@/lib/finance/types";
import type { BudgetItem } from "@/lib/finance/types";
import { format, parseISO } from "date-fns";

export const Route = createFileRoute("/forecast")({ component: ForecastPage });

const BUDGET_COLS = {
  name: 200,
  kind: 110,
  start: 120,
  amount: 128,
  actions: 160,
} as const;

const BUDGET_CHIPS = [
  { id: "name", label: "Name" },
  { id: "kind", label: "Kind" },
  { id: "start", label: "From" },
  { id: "amount", label: "Amount" },
] as const;
const BUDGET_VIS_IDS = BUDGET_CHIPS.map((c) => c.id);

const BUDGET_SORT = [
  { value: "name:asc", label: "Name A–Z" },
  { value: "name:desc", label: "Name Z–A" },
  { value: "kind:asc", label: "Kind" },
  { value: "start:desc", label: "From · newest" },
  { value: "start:asc", label: "From · oldest" },
  { value: "amount:desc", label: "Amount high–low" },
  { value: "amount:asc", label: "Amount low–high" },
];

const BUDGET_QUERY_KEY = "prowtege-forecast-budget-query";
const BUDGET_KIND_KEY = "prowtege-forecast-budget-kind";
const MATRIX_DAYS_KEY = "prowtege-forecast-matrix-days";
const MATRIX_START_KEY = "prowtege-forecast-matrix-start";
const MATRIX_PRESETS = [1, 7, 14, 30, 60, 90, 180, 365, 730] as const;

const MATRIX_SORT_OPTIONS = [
  { value: "date:asc", label: "Date · oldest" },
  { value: "date:desc", label: "Date · newest" },
  { value: "total:asc", label: "Total · lowest" },
  { value: "total:desc", label: "Total · highest" },
];

const WEEKDAY_CACHE = new Map<string, string>();

function cachedDateFormat(iso: string, fmt: "EEE" | "EEEE" | "EEEE MMM yyyy"): string {
  const key = `${fmt}:${iso}`;
  const hit = WEEKDAY_CACHE.get(key);
  if (hit !== undefined) return hit;
  const val = format(parseISO(iso), fmt);
  if (WEEKDAY_CACHE.size > 4000) WEEKDAY_CACHE.clear();
  WEEKDAY_CACHE.set(key, val);
  return val;
}

function readMatrixDays(): number {
  const raw = Number(readStoragePref(MATRIX_DAYS_KEY));
  if (Number.isFinite(raw) && raw >= 1 && raw <= 1825) return Math.round(raw);
  return 30;
}

function readMatrixStartDate(fallback: string): string {
  const raw = (readStoragePref(MATRIX_START_KEY) ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : fallback;
}

type BudgetKindFilter = "all" | "inflow" | "outflow";

type BudgetForm = {
  name: string;
  kind: "inflow" | "outflow";
  amount: string;
  startMonth: string;
};

function budgetUntagged(name: string): boolean {
  const token = name.trim().split(/\s+/)[0] ?? "";
  return token.length < 3;
}

function emptyBudgetForm(): BudgetForm {
  return {
    name: "",
    kind: "outflow",
    amount: "",
    startMonth: currentMonth(),
  };
}

function formFromItem(item: BudgetItem): BudgetForm {
  return {
    name: item.name,
    kind: item.kind,
    // Zero cents → empty field (same empty feel as Add)
    amount: item.amount > 0 ? String(item.amount / 100) : "",
    startMonth: item.startMonth,
  };
}

function readBudgetQuery(): string {
  return readStoragePref(BUDGET_QUERY_KEY) ?? "";
}

function readBudgetKind(): BudgetKindFilter {
  const saved = readStoragePref(BUDGET_KIND_KEY);
  if (saved === "all" || saved === "inflow" || saved === "outflow") return saved;
  return "all";
}

function ForecastPage() {
  const data = useFinanceData();
  const { openMenu } = useContextMenu();
  const { settings, budgetItems } = data;
  const upsertBudget = useFinanceStore((s) => s.upsertBudget);
  const removeBudget = useFinanceStore((s) => s.removeBudget);
  const updateSettings = useFinanceStore((s) => s.updateSettings);
  const printOpen = usePrintPreviewOpen();
  const days = parseForecastDays(settings.forecastDays);
  const defaultMatrixStart = useMemo(() => forecastAsOf(data), [data]);
  const [forecastTab, setForecastTab] = useState<"matrix" | "path">("matrix");
  const [matrixStartDate, setMatrixStartDate] = useState<string>(() =>
    readMatrixStartDate(defaultMatrixStart),
  );
  const [matrixDays, setMatrixDays] = useState<number>(readMatrixDays);
  const [daysInput, setDaysInput] = useState<string>(() => String(readMatrixDays()));
  const [matrixQuery, setMatrixQuery] = useState("");
  const deferredMatrixQuery = useDeferredValue(matrixQuery);
  const [skFilter, setSkFilter] = useState<"all" | "operating">("all");
  const [rowMode, setRowMode] = useState<"all" | "active" | "negative">("all");
  const [matrixView, setMatrixView] = useListView("forecast-matrix");
  const matrixGridRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [form, setForm] = useState<BudgetForm>(() => emptyBudgetForm());

  useEffect(() => {
    writeStoragePref(MATRIX_DAYS_KEY, String(matrixDays));
  }, [matrixDays]);

  function setCustomMatrixStartDate(next: string) {
    setMatrixStartDate(next);
    if (next && next !== defaultMatrixStart) {
      writeStoragePref(MATRIX_START_KEY, next);
    } else {
      writeStoragePref(MATRIX_START_KEY, "");
    }
  }

  const points = useMemo(
    () => (forecastTab === "path" ? cashForecast(data, days, defaultMatrixStart) : []),
    [forecastTab, days, data, defaultMatrixStart],
  );
  const matrix = useMemo<ReturnType<typeof bankDailyBalanceForecast>>(
    () =>
      forecastTab === "matrix"
        ? bankDailyBalanceForecast(data, matrixDays, matrixStartDate, {
            includeSafekeeping: skFilter === "all",
          })
        : {
            asOf: matrixStartDate,
            endDate: matrixStartDate,
            days: matrixDays,
            banks: [],
            rows: [],
            totalStarting: 0,
            totalMin: 0,
            totalEnding: 0,
          },
    [forecastTab, data, matrixDays, matrixStartDate, skFilter],
  );

  // Dynamic column specs for ListViewMenu (resize, show/hide per bank, align, auto-fit all).
  const matrixColDefaults = useMemo(() => {
    const out: Record<string, number> = { date: 150 };
    for (const b of matrix.banks) out[`bank_${b.id}`] = 132;
    out.total = 148;
    return out;
  }, [matrix.banks]);
  const matrixColIds = useMemo(
    () => ["date", ...matrix.banks.map((b) => `bank_${b.id}`), "total"],
    [matrix.banks],
  );
  const matrixChips = useMemo(
    () => [
      { id: "date", label: "Date" },
      ...matrix.banks.map((b) => ({
        id: `bank_${b.id}`,
        label: b.isSafekeeping ? `${b.nickname} (SK)` : b.nickname,
      })),
      { id: "total", label: "Total" },
    ],
    [matrix.banks],
  );
  const matrixCols = useColWidths("prowtege-forecast-matrix-cols", matrixColDefaults);
  const matrixVis = useColVisible("prowtege-forecast-matrix-vis", matrixColIds);
  const matrixAlignDefaults = useMemo(() => {
    const out: Record<string, "left" | "right" | "center"> = { date: "left", total: "right" };
    for (const b of matrix.banks) out[`bank_${b.id}`] = "right";
    return out;
  }, [matrix.banks]);
  const matrixAligns = useColAligns(
    "prowtege-forecast-matrix-aligns",
    matrixColIds,
    matrixAlignDefaults,
  );

  const visibleMatrixBanks = useMemo(
    () => matrix.banks.filter((b) => matrixVis.on[`bank_${b.id}`] !== false),
    [matrix.banks, matrixVis.on],
  );

  const visibleRowTotal = useMemo(
    () => (row: ReturnType<typeof bankDailyBalanceForecast>["rows"][number]) =>
      visibleMatrixBanks.reduce((sum, b) => sum + (row.balances[b.id] ?? 0), 0),
    [visibleMatrixBanks],
  );

  const matrixFilteredRows = useMemo(() => {
    const q = deferredMatrixQuery.trim().toLowerCase();
    return matrix.rows.filter((r) => {
      const visMoved = visibleMatrixBanks.some((b) => (r.deltas[b.id] ?? 0) !== 0);
      if (rowMode === "active" && !visMoved) return false;
      if (rowMode === "negative") {
        const hasNeg =
          visibleRowTotal(r) < 0 || visibleMatrixBanks.some((b) => (r.balances[b.id] ?? 0) < 0);
        if (!hasNeg) return false;
      }
      if (!q) return true;
      const dayLabel = cachedDateFormat(r.date, "EEEE MMM yyyy").toLowerCase();
      return (
        r.date.includes(q) || formatDate(r.date).toLowerCase().includes(q) || dayLabel.includes(q)
      );
    });
  }, [matrix.rows, rowMode, visibleMatrixBanks, visibleRowTotal, deferredMatrixQuery]);

  const matrixBanks = matrix.banks;
  const matrixSortGetters = useMemo(() => {
    type MatrixRow = ReturnType<typeof bankDailyBalanceForecast>["rows"][number];
    const out: Record<string, (row: MatrixRow) => string | number> = {
      date: (row) => row.date,
      total: (row) => visibleRowTotal(row),
    };
    for (const b of matrixBanks) {
      out[`bank_${b.id}`] = (row) => row.balances[b.id] ?? 0;
    }
    return out;
  }, [matrixBanks, visibleRowTotal]);
  const matrixSort = useEntrySort(matrixFilteredRows, "date", matrixSortGetters, "asc");
  const matrixVisibleRows = matrixSort.sorted;
  const matrixVirtActive =
    forecastTab === "matrix" && matrixView === "list" && matrixVisibleRows.length > 60;
  const matrixListVirt = useListVirtualizer(
    matrixVisibleRows.length,
    matrixGridRef,
    (index) => matrixVisibleRows[index]?.date ?? index,
    44,
    matrixVirtActive,
  );
  const matrixSortOptions = useMemo(
    () => [
      ...MATRIX_SORT_OPTIONS,
      ...visibleMatrixBanks.flatMap((b) => [
        { value: `bank_${b.id}:desc`, label: `${b.nickname} · high–low` },
        { value: `bank_${b.id}:asc`, label: `${b.nickname} · low–high` },
      ]),
    ],
    [visibleMatrixBanks],
  );

  function fitMatrixCol(id: string, label: string) {
    const table = matrixGridRef.current?.querySelector("table");
    if (!table) return;
    matrixCols.setWidth(
      id,
      fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label, min: 92, max: 320 }),
    );
  }
  function fitAllMatrix() {
    for (const chip of matrixChips) {
      if (matrixVis.on[chip.id] === false) continue;
      fitMatrixCol(chip.id, chip.label);
    }
  }

  function buildMatrixCsvRows() {
    return matrixVisibleRows.map((row) => {
      const out: Record<string, string | number> = {};
      if (matrixVis.on.date !== false) {
        out.Date = formatDate(row.date);
        out.Day = cachedDateFormat(row.date, "EEE");
      }
      for (const b of visibleMatrixBanks) {
        out[b.nickname] = (row.balances[b.id] ?? 0) / 100;
      }
      if (matrixVis.on.total !== false) {
        out.Total = visibleRowTotal(row) / 100;
      }
      return out;
    });
  }

  function applyMatrixDays(next: number) {
    const raw = Math.round(Number.isFinite(next) ? next : 30);
    const bounded = Math.max(1, Math.min(1825, raw));
    if (Number.isFinite(next) && raw !== bounded) {
      toast.info(`Horizon adjusted to ${bounded} days (max 1,825 days / 5 years).`);
    }
    setMatrixDays(bounded);
    setDaysInput(String(bounded));
  }

  function applyQuickPreset(preset: "past30" | "today" | "next30" | "next90" | "next365") {
    const today = todayIso();
    if (preset === "past30") {
      setCustomMatrixStartDate(addDaysIso(today, -30));
      applyMatrixDays(30);
      return;
    }
    setMatrixStartDate(defaultMatrixStart);
    writeStoragePref(MATRIX_START_KEY, "");
    if (preset === "next30") applyMatrixDays(30);
    else if (preset === "next90") applyMatrixDays(90);
    else if (preset === "next365") applyMatrixDays(365);
  }
  const end = points[points.length - 1];

  const [query, setQuery] = useState(readBudgetQuery);
  const [view, setView] = useListView("forecast-budget");
  const [kindFilter, setKindFilter] = useState<BudgetKindFilter>(readBudgetKind);

  useEffect(() => {
    writeStoragePref(BUDGET_QUERY_KEY, query);
  }, [query]);
  useEffect(() => {
    writeStoragePref(BUDGET_KIND_KEY, kindFilter);
  }, [kindFilter]);

  const budgetVisible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return budgetItems.filter((i) => {
      if (kindFilter !== "all" && i.kind !== kindFilter) return false;
      if (!q) return true;
      return [i.name, i.kind, i.startMonth].join(" ").toLowerCase().includes(q);
    });
  }, [budgetItems, kindFilter, query]);

  const budgetGetters = useMemo(
    () => ({
      name: (i: BudgetItem) => i.name,
      kind: (i: BudgetItem) => i.kind,
      start: (i: BudgetItem) => i.startMonth,
      amount: (i: BudgetItem) => (i.kind === "outflow" ? -i.amount : i.amount),
    }),
    [],
  );
  const budgetSort = useEntrySort(budgetVisible, "name", budgetGetters, "asc");
  useReportViewCount(
    forecastTab === "matrix" ? "forecast days" : "budget items",
    forecastTab === "matrix" ? matrixVisibleRows.length : budgetSort.sorted.length,
  );
  function buildPathCsvRows() {
    return budgetSort.sorted.map((item) => ({
      Name: item.name,
      Direction: item.kind === "inflow" ? "Inflow" : "Outflow",
      StartMonth: item.startMonth,
      MonthlyAmount: (item.kind === "outflow" ? -item.amount : item.amount) / 100,
    }));
  }
  const matrixPrintColumns = useMemo(
    () => [
      ...(matrixVis.on.date !== false
        ? [
            { key: "date", label: "Date" },
            { key: "day", label: "Day" },
          ]
        : []),
      ...visibleMatrixBanks.map((b) => ({
        key: `bank_${b.id}`,
        label: b.isSafekeeping ? `${b.nickname} (SK)` : b.nickname,
        align: "right" as const,
      })),
      ...(matrixVis.on.total !== false
        ? [{ key: "total", label: "Total", align: "right" as const }]
        : []),
    ],
    [visibleMatrixBanks, matrixVis.on],
  );
  const matrixPrintRows = useMemo(
    () =>
      !printOpen || forecastTab !== "matrix"
        ? []
        : matrixVisibleRows.map((row) => {
            const out: Record<string, string> = {
              date: formatDate(row.date),
              day: cachedDateFormat(row.date, "EEE"),
            };
            for (const b of visibleMatrixBanks) {
              out[`bank_${b.id}`] = formatMoney(row.balances[b.id] ?? 0, settings.currency);
            }
            out.total = formatMoney(visibleRowTotal(row), settings.currency);
            return out;
          }),
    [
      printOpen,
      forecastTab,
      matrixVisibleRows,
      visibleMatrixBanks,
      visibleRowTotal,
      settings.currency,
    ],
  );
  const budgetPrintRows = useMemo(
    () =>
      !printOpen || forecastTab !== "path"
        ? []
        : budgetSort.sorted.map((item) => ({
            name: item.name,
            kind: item.kind === "inflow" ? "Inflow" : "Outflow",
            start: item.startMonth,
            amount: formatMoney(
              item.kind === "outflow" ? -item.amount : item.amount,
              settings.currency,
            ),
          })),
    [printOpen, forecastTab, budgetSort.sorted, settings.currency],
  );
  const budgetCols = useColWidths("prowtege-budget-cols", BUDGET_COLS);
  const vis = useColVisible("prowtege-budget-vis", BUDGET_VIS_IDS);
  // Actions stay on — include explicitly so visibleTableWidth does not rely on undefined.
  const budgetVisOn = useMemo(
    () => ({ ...vis.on, actions: true }) as Record<string, boolean>,
    [vis.on],
  );
  // -v2 so Amount right default is not stuck on old center prefs
  const budgetAligns = useColAligns(
    "prowtege-budget-col-aligns-v2",
    Object.keys(BUDGET_COLS) as Array<keyof typeof BUDGET_COLS>,
    { name: "left", amount: "right" },
  );
  const budgetRef = useRef<HTMLDivElement>(null);
  const pointer = useTableKeyboardFocus({
    ids: budgetSort.sorted.map((i) => i.id),
    onOpen: (id) => {
      const item = budgetSort.sorted.find((i) => i.id === id);
      if (item) openEdit(item);
    },
  });
  const listVirt = useListVirtualizer(
    budgetSort.sorted.length,
    budgetRef,
    (index) => budgetSort.sorted[index]?.id ?? index,
    48,
    view === "list",
  );

  function fit(id: keyof typeof BUDGET_COLS, label: string) {
    const table = budgetRef.current?.querySelector("table");
    if (!table) return;
    budgetCols.setWidth(
      id,
      fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }),
    );
  }
  function fitAll() {
    (Object.keys(BUDGET_COLS) as Array<keyof typeof BUDGET_COLS>).forEach((id) => {
      if (budgetVisOn[id] === false) return;
      fit(id, BUDGET_CHIPS.find((c) => c.id === id)?.label ?? "Actions");
    });
  }

  function openNew() {
    setEditId(null);
    setForm(emptyBudgetForm());
    setOpen(true);
  }

  function openEdit(item: BudgetItem) {
    setEditId(item.id);
    setForm(formFromItem(item));
    setOpen(true);
  }

  function closeDialog() {
    setOpen(false);
    setEditId(null);
  }

  function saveBudget() {
    if (!form.name.trim()) return toast.error("Name the item.");
    const amt = parseAmountToCents(form.amount);
    if (amt <= 0) return toast.error("Enter a positive monthly amount.");
    upsertBudget({
      id: editId ?? undefined,
      name: form.name.trim(),
      kind: form.kind,
      amount: amt,
      cadence: "monthly",
      startMonth: form.startMonth,
    });
    setForm(emptyBudgetForm());
    setEditId(null);
    setOpen(false);
    toast.success(editId ? "Budget item updated." : "Budget item saved.");
  }

  const dropping = dropId ? budgetItems.find((i) => i.id === dropId) : null;

  const emptyMessage =
    budgetItems.length === 0
      ? "No recurring items yet."
      : "No budget items match this search or filter.";

  const signedAmount = (item: BudgetItem) => (item.kind === "outflow" ? -item.amount : item.amount);

  return (
    <AppShell
      title="Cash forecast"
      description="View each bank account's daily ending balance for any past or future date range and configurable day count, or manage long-range AR/AP & monthly budgets."
      wide
      actions={
        <>
          <CsvButton
            filename={
              forecastTab === "matrix"
                ? `daily-bank-balances-${matrix.days}d.csv`
                : `cash-forecast-budget-${days}d.csv`
            }
            rows={() => (forecastTab === "matrix" ? buildMatrixCsvRows() : buildPathCsvRows())}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          {forecastTab === "path" ? (
            <Button onClick={openNew}>
              <Plus />
              Budget item
            </Button>
          ) : null}
        </>
      }
    >
      <Tabs
        value={forecastTab}
        onValueChange={(v) => setForecastTab(v as "matrix" | "path")}
        className="min-w-0 max-w-full"
      >
        <div className="no-print mb-3 flex flex-col items-center gap-2 text-center sm:flex-row sm:items-center sm:justify-between sm:text-left">
          <TabsList>
            <TabsTrigger value="matrix">Daily bank balances</TabsTrigger>
            <TabsTrigger value="path">Cash path &amp; budget</TabsTrigger>
          </TabsList>
          <p className="text-xs text-muted-foreground">
            {forecastTab === "matrix"
              ? "Book balance by issue date · transfers labeled separately from net cash changes."
              : "Projected clearing cash path by post date & invoice/bill due dates."}
          </p>
        </div>

        <TabsContent value="matrix" className="min-w-0 space-y-3">
          <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/80 px-3 py-2.5">
            <div className="flex w-full flex-wrap items-center justify-center gap-2 sm:w-auto sm:justify-start">
              <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span>Start</span>
                <DateInput
                  value={matrixStartDate}
                  onChange={setCustomMatrixStartDate}
                  aria-label="Forecast start date"
                  className="w-40"
                />
              </div>
              <label
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
                title="Number of days to show (1 to 1,825)"
              >
                <span>Days</span>
                <Input
                  type="number"
                  min={1}
                  max={1825}
                  value={daysInput}
                  aria-label="Forecast days (1 to 1825)"
                  className="h-11 w-20 text-center text-sm tabular-nums"
                  onChange={(e) => {
                    setDaysInput(e.target.value);
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 1 && n <= 1825) setMatrixDays(Math.round(n));
                  }}
                  onBlur={() => applyMatrixDays(Number(daysInput))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") applyMatrixDays(Number(daysInput));
                  }}
                />
              </label>
            </div>
            <div
              className="inline-flex w-full flex-wrap items-center justify-center gap-1.5 sm:w-auto sm:flex-nowrap sm:justify-start sm:gap-1"
              role="group"
              aria-label="Quick date presets"
            >
              {(() => {
                const today = todayIso();
                const isExplicitHorizon =
                  matrixStartDate === today &&
                  (matrixDays === 30 || matrixDays === 90 || matrixDays === 365);
                return (
                  [
                    { id: "past30", label: "-30d" },
                    { id: "today", label: "Today" },
                    { id: "next30", label: "+30d" },
                    { id: "next90", label: "+90d" },
                    { id: "next365", label: "+365d" },
                  ] as const
                ).map((p) => {
                  const isActive =
                    (p.id === "past30" &&
                      matrixStartDate === addDaysIso(today, -30) &&
                      matrixDays === 30) ||
                    (p.id === "today" &&
                      matrixStartDate === defaultMatrixStart &&
                      !isExplicitHorizon) ||
                    (p.id === "next30" && matrixStartDate === today && matrixDays === 30) ||
                    (p.id === "next90" && matrixStartDate === today && matrixDays === 90) ||
                    (p.id === "next365" && matrixStartDate === today && matrixDays === 365);
                  return (
                    <Button
                      key={p.id}
                      type="button"
                      size="sm"
                      variant={isActive ? "default" : "outline"}
                      className="h-11 min-h-11 shrink-0 justify-center rounded-full px-3.5 text-xs sm:h-9 sm:min-h-9 sm:px-3"
                      aria-pressed={isActive}
                      onClick={() => applyQuickPreset(p.id)}
                    >
                      {p.label}
                    </Button>
                  );
                });
              })()}
            </div>
          </div>

          <ListToolbar
            query={matrixQuery}
            onQuery={setMatrixQuery}
            placeholder="Search date, weekday, or month…"
            label="Search forecast days"
          >
            <ListFilters
              selects={[
                {
                  label: "Horizon",
                  value: MATRIX_PRESETS.includes(matrixDays as (typeof MATRIX_PRESETS)[number])
                    ? String(matrixDays)
                    : "custom",
                  defaultValue: "30",
                  options: [
                    ...MATRIX_PRESETS.map((n) => ({ value: String(n), label: `${n} days` })),
                    ...(!MATRIX_PRESETS.includes(matrixDays as (typeof MATRIX_PRESETS)[number])
                      ? [{ value: "custom", label: `${matrixDays} days (custom)` }]
                      : []),
                  ],
                  onChange: (v) => {
                    const n = Number(v);
                    if (Number.isFinite(n) && n >= 1) applyMatrixDays(n);
                  },
                },
                {
                  label: "Accounts",
                  value: skFilter,
                  options: [
                    { value: "all", label: "All (incl. -SK)" },
                    { value: "operating", label: "Operating only" },
                  ],
                  onChange: (v) => setSkFilter(v as "all" | "operating"),
                },
                {
                  label: "Rows",
                  value: rowMode,
                  options: [
                    { value: "all", label: "All days" },
                    { value: "active", label: "Active days only" },
                    { value: "negative", label: "Negative balances" },
                  ],
                  onChange: (v) => setRowMode(v as "all" | "active" | "negative"),
                },
              ]}
              sortValue={`${matrixSort.key}:${matrixSort.dir}`}
              sortOptions={matrixSortOptions}
              onSort={(v) => applySortValue(matrixSort.set, v)}
              onClear={() => {
                setMatrixStartDate(defaultMatrixStart);
                writeStoragePref(MATRIX_START_KEY, "");
                applyMatrixDays(30);
                setSkFilter("all");
                setRowMode("all");
                setMatrixQuery("");
                matrixSort.set("date", "asc");
              }}
            />
            <ListViewMenu
              layout={matrixView}
              onLayout={setMatrixView}
              hiddenCount={matrixVis.hiddenCount}
              extra={viewColumnExtra(matrixChips, matrixVis)}
              onFitAll={matrixView === "list" ? fitAllMatrix : undefined}
              onResetWidths={matrixView === "list" ? matrixCols.resetWidths : undefined}
            />
          </ListToolbar>

          {matrixView === "grid" ? (
            <CardGrid
              items={matrixVisibleRows}
              empty={`No forecast days match this filter (${matrix.days}d horizon).`}
              getId={(row) => row.date}
              estimateSize={88 + visibleMatrixBanks.length * 24}
            >
              {(row) => {
                const visMoved = visibleMatrixBanks.some((b) => (row.deltas[b.id] ?? 0) !== 0);
                const visDelta = visibleMatrixBanks.reduce(
                  (s, b) => s + (row.deltas[b.id] ?? 0),
                  0,
                );
                const visTotal = visibleRowTotal(row);
                const tag = !visMoved ? "" : visDelta === 0 ? " · Transfer" : " · Activity";
                return (
                  <div className="item-card text-left">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="item-card-title block font-medium tabular-nums">
                          {formatDate(row.date)}
                        </span>
                        <span className="item-card-meta block text-muted-foreground">
                          {cachedDateFormat(row.date, "EEEE")}
                          {tag}
                        </span>
                      </div>
                      {matrixVis.on.total !== false ? (
                        <Money
                          amount={visTotal}
                          currency={settings.currency}
                          className={cn(
                            "item-card-amount shrink-0 font-semibold tabular-nums",
                            visTotal < 0 && "text-debit",
                          )}
                        />
                      ) : null}
                    </div>
                    <dl className="mt-2 grid gap-1 border-t border-border/50 pt-2 text-xs">
                      {visibleMatrixBanks.map((b) => {
                        const bal = row.balances[b.id] ?? 0;
                        return (
                          <div key={b.id} className="flex items-center justify-between gap-2">
                            <dt className="min-w-0 truncate text-muted-foreground">
                              <Link
                                to="/register"
                                search={{ bank: b.id }}
                                className="hover:text-primary hover:underline"
                              >
                                {b.isSafekeeping ? `${b.nickname} (SK)` : b.nickname}
                              </Link>
                            </dt>
                            <dd
                              className={cn(
                                "shrink-0 tabular-nums font-medium",
                                bal < 0 && "text-debit",
                              )}
                            >
                              <Money amount={bal} currency={settings.currency} />
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                );
              }}
            </CardGrid>
          ) : (
            <ListCard ref={matrixGridRef}>
              {(() => {
                const visibleMatrixCols = matrixColIds.filter((id) => matrixVis.on[id] !== false);
                return (
                  <table
                    ref={matrixCols.tableRef}
                    className="text-sm"
                    style={listTableStyle(visibleTableWidth(matrixCols.widths, matrixVis.on))}
                  >
                    <colgroup>
                      {visibleMatrixCols.map((id) => (
                        <col
                          key={id}
                          className={listColClass(id)}
                          style={listColWidthStyle(id, matrixCols.widths[id] ?? 132, true)}
                          data-col={id}
                        />
                      ))}
                    </colgroup>
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        {matrixVis.on.date !== false ? (
                          <SortHeader
                            label={`Date (${matrix.days}d)`}
                            column="date"
                            sortKey={matrixSort.key}
                            dir={matrixSort.dir}
                            onToggle={matrixSort.toggle}
                            width={matrixCols.widths.date ?? 150}
                            onWidth={(n) => matrixCols.setWidth("date", n)}
                            onFit={() => fitMatrixCol("date", `Date (${matrix.days}d)`)}
                            align={matrixAligns.aligns.date ?? "left"}
                            onAlign={(a) => matrixAligns.setAlign("date", a)}
                          />
                        ) : null}
                        {visibleMatrixBanks.map((b) => {
                          const colId = `bank_${b.id}`;
                          const label = b.isSafekeeping ? `${b.nickname} (SK)` : b.nickname;
                          return (
                            <SortHeader
                              key={b.id}
                              label={label}
                              column={colId}
                              sortKey={matrixSort.key}
                              dir={matrixSort.dir}
                              onToggle={matrixSort.toggle}
                              width={matrixCols.widths[colId] ?? 132}
                              onWidth={(n) => matrixCols.setWidth(colId, n)}
                              onFit={() => fitMatrixCol(colId, label)}
                              align={matrixAligns.aligns[colId] ?? "right"}
                              onAlign={(a) => matrixAligns.setAlign(colId, a)}
                            />
                          );
                        })}
                        {matrixVis.on.total !== false ? (
                          <SortHeader
                            label="Total"
                            column="total"
                            sortKey={matrixSort.key}
                            dir={matrixSort.dir}
                            onToggle={matrixSort.toggle}
                            width={matrixCols.widths.total ?? 148}
                            onWidth={(n) => matrixCols.setWidth("total", n)}
                            onFit={() => fitMatrixCol("total", "Total")}
                            align={matrixAligns.aligns.total ?? "right"}
                            onAlign={(a) => matrixAligns.setAlign("total", a)}
                          />
                        ) : null}
                      </tr>
                    </thead>
                    <tbody>
                      {matrixVisibleRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={Math.max(1, visibleMatrixCols.length)}
                            className="px-4 py-8 text-center text-muted-foreground"
                          >
                            No forecast days match this filter ({matrix.days}d horizon).
                          </td>
                        </tr>
                      ) : (
                        (() => {
                          const renderMatrixRow = (row: (typeof matrixVisibleRows)[number]) => {
                            const visMoved = visibleMatrixBanks.some(
                              (b) => (row.deltas[b.id] ?? 0) !== 0,
                            );
                            const visDelta = visibleMatrixBanks.reduce(
                              (s, b) => s + (row.deltas[b.id] ?? 0),
                              0,
                            );
                            const tag = !visMoved
                              ? ""
                              : visDelta === 0
                                ? " · Transfer"
                                : " · Activity";
                            return (
                              <tr
                                key={row.date}
                                className="border-b border-border/60 last:border-0 hover:bg-muted/35"
                              >
                                {matrixVis.on.date !== false ? (
                                  <td
                                    data-col="date"
                                    data-align={matrixAligns.aligns.date ?? "left"}
                                    className={cn(
                                      "px-4 py-2.5 whitespace-nowrap tabular-nums",
                                      alignClass(matrixAligns.aligns.date ?? "left"),
                                    )}
                                  >
                                    <span className="font-medium">{formatDate(row.date)}</span>
                                    <span className="ml-2 text-xs text-muted-foreground">
                                      {cachedDateFormat(row.date, "EEE")}
                                      {tag}
                                    </span>
                                  </td>
                                ) : null}
                                {visibleMatrixBanks.map((b) => {
                                  const colId = `bank_${b.id}`;
                                  const bal = row.balances[b.id] ?? 0;
                                  const align = matrixAligns.aligns[colId] ?? "right";
                                  return (
                                    <td
                                      key={b.id}
                                      data-col={colId}
                                      data-align={align}
                                      className={cn(
                                        "px-4 py-2.5 whitespace-nowrap tabular-nums",
                                        alignClass(align),
                                        bal < 0 && "bg-destructive/10 text-debit font-medium",
                                      )}
                                    >
                                      <Money amount={bal} currency={settings.currency} />
                                    </td>
                                  );
                                })}
                                {matrixVis.on.total !== false ? (
                                  <td
                                    data-col="total"
                                    data-align={matrixAligns.aligns.total ?? "right"}
                                    className={cn(
                                      "px-4 py-2.5 font-semibold whitespace-nowrap tabular-nums",
                                      alignClass(matrixAligns.aligns.total ?? "right"),
                                      visibleRowTotal(row) < 0 && "text-debit",
                                    )}
                                  >
                                    <Money
                                      amount={visibleRowTotal(row)}
                                      currency={settings.currency}
                                    />
                                  </td>
                                ) : null}
                              </tr>
                            );
                          };
                          if (!matrixVirtActive) {
                            return matrixVisibleRows.map(renderMatrixRow);
                          }
                          const colSpan = Math.max(1, visibleMatrixCols.length);
                          return (
                            <>
                              <VirtPad height={matrixListVirt.padTop} colSpan={colSpan} />
                              {matrixListVirt.items.map((v) => {
                                const row = matrixVisibleRows[v.index];
                                return row ? renderMatrixRow(row) : null;
                              })}
                              <VirtPad height={matrixListVirt.padBottom} colSpan={colSpan} />
                            </>
                          );
                        })()
                      )}
                    </tbody>
                  </table>
                );
              })()}
            </ListCard>
          )}
          <p className="text-xs text-muted-foreground">
            Strict bank-assigned cash path from {formatDate(matrix.asOf)} through{" "}
            {formatDate(matrix.endDate)} — book balances plus dated pending checks, deposits, and
            transfers per bank.
          </p>
        </TabsContent>

        <TabsContent value="path" className="min-w-0">
          {forecastTab === "path" ? (
            <>
              <StatStrip columns={3}>
                <StatCard
                  label="Book cash"
                  value={<Money amount={totalCash(data)} currency={settings.currency} />}
                />
                <StatCard
                  label="Now + AR − AP"
                  value={<Money amount={projectedCash(data)} currency={settings.currency} />}
                  hint={`Collect ${formatMoney(openReceivables(data), settings.currency)} · pay ${formatMoney(openPayables(data), settings.currency)} · pending checks ${formatMoney(pendingChecksTotal(data, undefined, { activeOnly: true, excludeSafekeeping: true }), settings.currency)}`}
                />
                <StatCard
                  label={`In ${days} days`}
                  value={<Money amount={end?.cash ?? 0} currency={settings.currency} />}
                />
              </StatStrip>
              <Card className="mt-3">
                <CardContent className="p-4 sm:p-5">
                  <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="eyebrow">{days}-day path</p>
                    <FilterPills
                      value={String(days)}
                      onChange={(v) => updateSettings({ forecastDays: parseForecastDays(v) })}
                      label="Horizon"
                      options={FORECAST_DAY_OPTIONS.map((n) => ({ id: String(n), label: `${n}d` }))}
                    />
                  </div>
                  <Sparkline
                    values={points.map((p) => p.cash)}
                    dates={points.map((p) => p.date)}
                    currency={settings.currency}
                    className="mt-2 h-12 w-full"
                    label={`${days}-day cash path`}
                  />
                </CardContent>
              </Card>

              <Card className="mt-4">
                <CardHeader>
                  <CardTitle>Monthly budget</CardTitle>
                  <p className="text-sm text-muted-foreground">
                    Applied on the first of each future month. Keep rent and payroll here so the
                    forecast stays honest.
                  </p>
                </CardHeader>
                <CardContent>
                  <ListToolbar
                    query={query}
                    onQuery={setQuery}
                    placeholder="Search name, kind, or start month…"
                    label="Search budget items"
                  >
                    <ListFilters
                      selects={[
                        {
                          label: "Budget",
                          value: kindFilter,
                          options: [
                            { value: "all", label: "All" },
                            { value: "outflow", label: "Outflow" },
                            { value: "inflow", label: "Inflow" },
                          ],
                          onChange: (v) => setKindFilter(v as typeof kindFilter),
                        },
                      ]}
                      sortValue={`${budgetSort.key}:${budgetSort.dir}`}
                      sortOptions={BUDGET_SORT}
                      onSort={(v) => applySortValue(budgetSort.set, v)}
                      onClear={() => {
                        setQuery("");
                        setKindFilter("all");
                        budgetSort.set("name", "asc");
                      }}
                    />
                    <ListViewMenu
                      layout={view}
                      onLayout={setView}
                      hiddenCount={view === "list" ? vis.hiddenCount : undefined}
                      extra={view === "list" ? viewColumnExtra(BUDGET_CHIPS, vis) : undefined}
                      onFitAll={view === "list" ? fitAll : undefined}
                      onResetWidths={view === "list" ? budgetCols.resetWidths : undefined}
                    />
                  </ListToolbar>

                  {view === "grid" ? (
                    <CardGrid
                      items={budgetSort.sorted}
                      empty={emptyMessage}
                      getId={(i) => i.id}
                      estimateSize={160}
                    >
                      {(item) => {
                        const openBudgetMenu = (e: React.MouseEvent) => {
                          openMenu(e, [
                            {
                              label: "Edit budget item",
                              icon: <Edit className="size-3.5" />,
                              onSelect: () => openEdit(item),
                            },
                            "separator",
                            ...copyMoneyEntries(item.amount, settings.currency, "monthly amount"),
                            {
                              label: "Copy name",
                              icon: <Copy className="size-3.5" />,
                              onSelect: () => void copyText(item.name, "name"),
                            },
                            "separator",
                            {
                              label: "Remove item",
                              icon: <Trash2 className="size-3.5" />,
                              destructive: true,
                              onSelect: () => setDropId(item.id),
                            },
                          ]);
                        };
                        return (
                          <div className="item-card text-left" onContextMenu={openBudgetMenu}>
                            <button
                              type="button"
                              className="item-card-title block min-w-0 break-words text-left font-medium hover:underline"
                              onClick={() => openEdit(item)}
                            >
                              {item.name}
                              {budgetUntagged(item.name) ? (
                                <span className="text-muted-foreground"> · Untagged</span>
                              ) : null}
                            </button>
                            <span className="item-card-meta block break-words text-muted-foreground">
                              {item.kind === "inflow" ? "Inflow" : "Outflow"} · from{" "}
                              {item.startMonth}
                            </span>
                            <div className="item-card-footer mt-auto flex items-baseline justify-between gap-3 border-t border-border/50 pt-2">
                              <Money
                                amount={signedAmount(item)}
                                currency={settings.currency}
                                signed
                                className="item-card-amount font-semibold tabular-nums"
                              />
                              <div
                                onClick={stopOpen}
                                onDoubleClick={stopOpen}
                                onPointerDown={stopOpen}
                              >
                                <RowActions
                                  items={[
                                    { label: "Edit", onSelect: () => openEdit(item) },
                                    {
                                      label: "Remove",
                                      onSelect: () => setDropId(item.id),
                                      danger: true,
                                    },
                                  ]}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    </CardGrid>
                  ) : (
                    <ListCard
                      ref={pointer.bindContainer(budgetRef)}
                      tabIndex={0}
                      className="outline-none"
                    >
                      {(() => {
                        const budgetVisibleCount =
                          1 +
                          (budgetVisOn.name !== false ? 1 : 0) +
                          (budgetVisOn.kind !== false ? 1 : 0) +
                          (budgetVisOn.start !== false ? 1 : 0) +
                          (budgetVisOn.amount !== false ? 1 : 0);
                        return (
                          <table
                            ref={budgetCols.tableRef}
                            className="text-sm"
                            style={listTableStyle(
                              visibleTableWidth(budgetCols.widths, budgetVisOn),
                            )}
                          >
                            <colgroup>
                              {(Object.keys(BUDGET_COLS) as Array<keyof typeof BUDGET_COLS>)
                                .filter((id) => budgetVisOn[id] !== false)
                                .map((id) => (
                                  <col
                                    key={id}
                                    className={listColClass(id)}
                                    style={listColWidthStyle(id, budgetCols.widths[id], true)}
                                    data-col={id}
                                  />
                                ))}
                            </colgroup>
                            <thead>
                              <tr className="border-b border-border text-muted-foreground">
                                {budgetVisOn.name !== false ? (
                                  <SortHeader
                                    label="Name"
                                    column="name"
                                    sortKey={budgetSort.key}
                                    dir={budgetSort.dir}
                                    onToggle={budgetSort.toggle}
                                    width={budgetCols.widths.name}
                                    onWidth={(n) => budgetCols.setWidth("name", n)}
                                    onFit={() => fit("name", "Name")}
                                    align={budgetAligns.aligns.name ?? "left"}
                                    onAlign={(a) => budgetAligns.setAlign("name", a)}
                                    fill
                                  />
                                ) : null}
                                {budgetVisOn.kind !== false ? (
                                  <SortHeader
                                    label="Kind"
                                    column="kind"
                                    sortKey={budgetSort.key}
                                    dir={budgetSort.dir}
                                    onToggle={budgetSort.toggle}
                                    width={budgetCols.widths.kind}
                                    onWidth={(n) => budgetCols.setWidth("kind", n)}
                                    onFit={() => fit("kind", "Kind")}
                                    align={budgetAligns.aligns.kind ?? "center"}
                                    onAlign={(a) => budgetAligns.setAlign("kind", a)}
                                  />
                                ) : null}
                                {budgetVisOn.start !== false ? (
                                  <SortHeader
                                    label="From"
                                    column="start"
                                    sortKey={budgetSort.key}
                                    dir={budgetSort.dir}
                                    onToggle={budgetSort.toggle}
                                    width={budgetCols.widths.start}
                                    onWidth={(n) => budgetCols.setWidth("start", n)}
                                    onFit={() => fit("start", "From")}
                                    align={budgetAligns.aligns.start ?? "center"}
                                    onAlign={(a) => budgetAligns.setAlign("start", a)}
                                  />
                                ) : null}
                                {budgetVisOn.amount !== false ? (
                                  <SortHeader
                                    label="Amount"
                                    column="amount"
                                    sortKey={budgetSort.key}
                                    dir={budgetSort.dir}
                                    onToggle={budgetSort.toggle}
                                    width={budgetCols.widths.amount}
                                    onWidth={(n) => budgetCols.setWidth("amount", n)}
                                    onFit={() => fit("amount", "Amount")}
                                    align={budgetAligns.aligns.amount ?? "right"}
                                    onAlign={(a) => budgetAligns.setAlign("amount", a)}
                                  />
                                ) : null}
                                <ActionsHeader
                                  width={budgetCols.widths.actions}
                                  onWidth={(n) => budgetCols.setWidth("actions", n)}
                                  onFit={() => fit("actions", "Actions")}
                                />
                              </tr>
                            </thead>
                            <tbody>
                              {budgetSort.sorted.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={budgetVisibleCount}
                                    className="px-4 py-10 text-center text-muted-foreground"
                                  >
                                    {emptyMessage}
                                  </td>
                                </tr>
                              ) : (
                                <>
                                  <VirtPad height={listVirt.padTop} colSpan={budgetVisibleCount} />
                                  {listVirt.items.map((v) => {
                                    const item = budgetSort.sorted[v.index];
                                    if (!item) return null;
                                    return (
                                      <tr
                                        key={item.id}
                                        className="border-b border-border/70 last:border-0"
                                        data-focused={
                                          pointer.activeId === item.id ? "true" : undefined
                                        }
                                        data-row-id={item.id}
                                        aria-current={
                                          pointer.activeId === item.id ? "true" : undefined
                                        }
                                        title="Double-tap, double-click, or press Enter to edit"
                                        onClick={() => pointer.setActiveId(item.id)}
                                        onDoubleClick={() => openEdit(item)}
                                        onContextMenu={(e) => {
                                          pointer.setActiveId(item.id);
                                          openMenu(e, [
                                            {
                                              label: "Edit budget item",
                                              icon: <Edit className="size-3.5" />,
                                              onSelect: () => openEdit(item),
                                            },
                                            "separator",
                                            ...copyMoneyEntries(
                                              item.amount,
                                              settings.currency,
                                              "monthly amount",
                                            ),
                                            {
                                              label: "Copy name",
                                              icon: <Copy className="size-3.5" />,
                                              onSelect: () => void copyText(item.name, "name"),
                                            },
                                            "separator",
                                            {
                                              label: "Remove item",
                                              icon: <Trash2 className="size-3.5" />,
                                              destructive: true,
                                              onSelect: () => setDropId(item.id),
                                            },
                                          ]);
                                        }}
                                      >
                                        {budgetVisOn.name !== false ? (
                                          <td
                                            className={cn(
                                              "px-4 py-2",
                                              alignClass(budgetAligns.aligns.name ?? "left"),
                                            )}
                                            data-col="name"
                                            data-align={budgetAligns.aligns.name ?? "left"}
                                          >
                                            {item.name}
                                            {budgetUntagged(item.name) ? (
                                              <span className="text-muted-foreground">
                                                {" "}
                                                · Untagged
                                              </span>
                                            ) : null}
                                          </td>
                                        ) : null}
                                        {budgetVisOn.kind !== false ? (
                                          <td
                                            className={cn(
                                              "px-4 py-2",
                                              alignClass(budgetAligns.aligns.kind ?? "center"),
                                            )}
                                            data-col="kind"
                                            data-align={budgetAligns.aligns.kind ?? "center"}
                                          >
                                            {item.kind === "inflow" ? "Inflow" : "Outflow"}
                                          </td>
                                        ) : null}
                                        {budgetVisOn.start !== false ? (
                                          <td
                                            className={cn(
                                              "px-4 py-2",
                                              alignClass(budgetAligns.aligns.start ?? "center"),
                                            )}
                                            data-col="start"
                                            data-align={budgetAligns.aligns.start ?? "center"}
                                          >
                                            {item.startMonth}
                                          </td>
                                        ) : null}
                                        {budgetVisOn.amount !== false ? (
                                          <td
                                            className={cn(
                                              "px-4 py-2",
                                              alignClass(budgetAligns.aligns.amount ?? "right"),
                                            )}
                                            data-col="amount"
                                            data-align={budgetAligns.aligns.amount ?? "right"}
                                          >
                                            <Money
                                              amount={signedAmount(item)}
                                              currency={settings.currency}
                                              signed
                                            />
                                          </td>
                                        ) : null}
                                        <td
                                          className="col-actions px-4 py-2"
                                          data-col="actions"
                                          onClick={stopOpen}
                                          onDoubleClick={stopOpen}
                                          onPointerDown={stopOpen}
                                        >
                                          <RowActions
                                            items={[
                                              { label: "Edit", onSelect: () => openEdit(item) },
                                              {
                                                label: "Remove",
                                                onSelect: () => setDropId(item.id),
                                                danger: true,
                                              },
                                            ]}
                                          />
                                        </td>
                                      </tr>
                                    );
                                  })}
                                  <VirtPad
                                    height={listVirt.padBottom}
                                    colSpan={budgetVisibleCount}
                                  />
                                </>
                              )}
                            </tbody>
                          </table>
                        );
                      })()}
                    </ListCard>
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </TabsContent>
      </Tabs>

      <Dialog open={open} onOpenChange={(on) => (!on ? closeDialog() : undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editId ? "Edit budget item" : "Budget item"}</DialogTitle>
            <DialogDescription>
              Repeats every month from the start month onward. A name shorter than one word of three
              letters is Untagged — the forecast can only match it by an exact amount.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Name">
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Direction">
              <Select
                value={form.kind}
                onValueChange={(v) => setForm({ ...form, kind: v as "inflow" | "outflow" })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="outflow">Outflow</SelectItem>
                  <SelectItem value="inflow">Inflow</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Monthly amount">
              <Input
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                inputMode="decimal"
              />
            </Field>
            <Field label="Start month">
              <MonthInput
                value={form.startMonth}
                onChange={(startMonth) => setForm({ ...form, startMonth })}
                aria-label="Start month"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog}>
              Cancel
            </Button>
            <Button onClick={saveBudget}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDelete
        open={Boolean(dropId)}
        title="Remove this budget item?"
        body={
          dropping
            ? `Removes “${dropping.name}” from the monthly budget. The cash forecast will update.`
            : "Removes this item from the monthly budget."
        }
        confirmLabel="Remove"
        onClose={() => setDropId(null)}
        onConfirm={() => {
          if (dropId) {
            removeBudget(dropId);
            toast.success("Budget item removed.");
          }
          setDropId(null);
        }}
      />
      {forecastTab === "matrix" ? (
        <ListPrint
          title={`Daily bank balances (${matrix.days} days · ${formatDate(matrix.asOf)} – ${formatDate(matrix.endDate)})`}
          columns={matrixPrintColumns}
          rows={matrixPrintRows}
        />
      ) : (
        <ListPrint
          title={`Cash forecast & monthly budget (${days} days)`}
          columns={[
            { key: "name", label: "Name" },
            { key: "kind", label: "Direction" },
            { key: "start", label: "Start month" },
            { key: "amount", label: "Monthly amount", align: "right" },
          ]}
          rows={budgetPrintRows}
        />
      )}
    </AppShell>
  );
}
