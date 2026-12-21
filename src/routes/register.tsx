import { createFileRoute, Link } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, Printer } from "lucide-react";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type Ref,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { ColumnChips } from "@/components/column-chips";
import { ListViewMenu } from "@/components/list-view-menu";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DragHandle } from "@/components/drag-handle";
import { usePhoneMoveDrag } from "@/components/use-phone-move-drag";
import {
  REGISTER_PHONE_LAYOUT_KEY,
  readPhoneLayout,
  writePhoneLayout,
  type PhoneLayout,
  isPhoneUi,
  useNarrowUi,
  usePhoneUi,
} from "@/lib/phone-layout";
import {
  cardEstimateSize,
  listRowEstimateSize,
  observeNonZeroElementRect,
} from "@/components/use-list-virtualizer";
import { CsvButton } from "@/components/export-menu";
import { ListFilters } from "@/components/list-filters";
import { Money } from "@/components/money";
import { RegisterPrint, requestPrint } from "@/components/print-preview";
import { RegisterPost, openPostDialog, setPostContextBank } from "@/components/register-post";
import { useReportViewCount } from "@/components/status-bar";
import { isTypingTarget } from "@/lib/hotkey";
import { useGlobalPeriod } from "@/lib/period-store";
import { RegisterSwap } from "@/components/register-swap";
import { ShopTick } from "@/components/shop-tick";
import { SortHeader, ColResize } from "@/components/sort-header";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { CheckStatusControl } from "@/components/check-status-menu";
import { ReceiptStatusControl, type ReceiptStatusAction } from "@/components/receipt-status-menu";
import { CheckBadge, ReceiptBadge, ReconBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cashRegisterRowsFromLines } from "@/lib/finance/export";
import { packedThrough } from "@/lib/finance/year-archive";
import { FIT_MARK, FIT_VERSION } from "@/lib/finance/col-fit-mark";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { clampCol } from "@/components/use-col-widths";
import { formatDate, formatRegisterDate, formatShortDate } from "@/lib/finance/format";
import { openCashLine, stopOpen } from "@/lib/finance/open-record";
import {
  type ArrangePlace,
  cashBook,
  cashLineTypeLabel,
  deletableLines,
  filterCashLines,
  filterDirection,
  isTransferMate,
  movableLines,
  openingForBanks,
  rescheduleKind,
  totals,
  transferDragCaption,
  TYPE_FILTERS,
  withOpening,
  withRunningBalance,
  type BalancedCashLine,
  type CashDirection,
  type CashLine,
  type CashTypeFilter,
  type DatePreset,
} from "@/lib/finance/register";
import { useEntrySort, type SortDir } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import {
  DEFAULT_REGISTER_COLS,
  REGISTER_COL_CLASS,
  REGISTER_COLS,
  toggleRegisterCol,
  type CheckStatus,
  type ReceiptStatus,
  type RegisterColId,
  type RegisterCols,
} from "@/lib/finance/types";
import { useNavigate as useRouterNavigate } from "@tanstack/react-router";
import {
  CheckSquare as CheckSquareIcon,
  Copy as CopyIcon,
  ExternalLink as ExternalLinkIcon,
  Filter as FilterIcon,
  Trash2 as TrashIcon,
} from "lucide-react";
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { ScrollableTabStrip } from "@/components/ui/tabs";
import { CardMoreButton } from "@/components/card-actions";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";
import { cn } from "@/lib/utils";
import { getWorkspaceScrollElement, workspaceScrollMargin } from "@/lib/workspace-scroll";

export const Route = createFileRoute("/register")({
  validateSearch: (search: Record<string, unknown>): { bank?: string } => ({
    bank: typeof search.bank === "string" && search.bank.trim() ? search.bank : undefined,
  }),
  component: RegisterPage,
});

const UI_KEY = "prowtege-register-ui";
const CHECK_COL = 44;
const COL_MIN = 56;
const COL_MAX = 420;
const DEFAULT_COL_WIDTHS = {
  check: CHECK_COL,
  date: 112,
  type: 100,
  number: 88,
  payee: 200,
  memo: 148,
  bank: 128,
  payment: 120,
  deposit: 120,
  balance: 128,
  status: 108,
};
/** Narrower defaults for phone so Register fits more useful columns before scrolling. */
const MOBILE_COL_WIDTHS: typeof DEFAULT_COL_WIDTHS = {
  check: 40,
  date: 96,
  type: 70,
  number: 64,
  payee: 140,
  memo: 88,
  bank: 80,
  payment: 88,
  deposit: 88,
  balance: 96,
  status: 100,
};

/** Phone: Date + Payee + money. Hide type/number/memo/bank/status until View. */
type ColWidths = typeof DEFAULT_COL_WIDTHS;

function defaultColWidths(): ColWidths {
  return isPhoneUi() ? { ...MOBILE_COL_WIDTHS } : { ...DEFAULT_COL_WIDTHS };
}

function parseColWidths(raw: unknown): ColWidths {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const next = defaultColWidths();
  for (const key of Object.keys(next) as Array<keyof ColWidths>) {
    const value = src[key];
    if (typeof value === "number" && Number.isFinite(value) && key !== "check")
      next[key] = clampCol(value);
  }
  return next;
}

const SORT_OPTIONS = [
  { value: "passbook:asc", label: "Passbook" },
  { value: "date:asc", label: "Date · oldest" },
  { value: "date:desc", label: "Date · newest" },
  { value: "type:asc", label: "Type" },
  { value: "number:asc", label: "Number" },
  { value: "payee:asc", label: "Payee A–Z" },
  { value: "payee:desc", label: "Payee Z–A" },
  { value: "memo:asc", label: "Memo" },
  { value: "bank:asc", label: "Bank" },
  { value: "payment:desc", label: "Payment" },
  { value: "deposit:desc", label: "Deposit" },
  { value: "balance:asc", label: "Balance · low–high" },
  { value: "balance:desc", label: "Balance · high–low" },
];

const COL_LABELS: Record<RegisterColId, string> = {
  date: "Date",
  type: "Type",
  number: "No.",
  payee: "Payee",
  memo: "Memo",
  bank: "Bank",
  payment: "Payment",
  deposit: "Deposit",
  balance: "Balance",
  status: "Status",
};

const REGISTER_COL_MINS: Partial<Record<RegisterColId, number>> = {
  date: 98,
  type: 78,
  number: 88,
  payee: 138,
  memo: 116,
  bank: 98,
  payment: 102,
  deposit: 102,
  balance: 114,
  status: 88,
};

function RegisterPage() {
  const { bank: routeBankParam } = Route.useSearch();
  const data = useFinanceData();
  const activeCompanyId = useFinanceStore((s) => s.activeCompanyId);
  const arrangeCashLine = useFinanceStore((s) => s.arrangeCashLine);
  const removeCashLines = useFinanceStore((s) => s.removeCashLines);
  const reassignCashBank = useFinanceStore((s) => s.reassignCashBank);
  const setCashRecon = useFinanceStore((s) => s.setCashRecon);
  const setCheckStatus = useFinanceStore((s) => s.setCheckStatus);
  const voidReceipt = useFinanceStore((s) => s.voidReceipt);
  const patch = useFinanceStore((s) => s.patch);
  const [bankFilter, setBankFilter] = useState(() => routeBankParam ?? "all");
  const [direction, setDirection] = useState<CashDirection>("all");
  const [nameFilter, setNameFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState<CashTypeFilter>("all");
  const globalPeriod = useGlobalPeriod();
  const datePreset = globalPeriod.preset;
  const dateFrom = globalPeriod.from;
  const dateTo = globalPeriod.to;
  const { applyPreset, setDateFrom, setDateTo } = globalPeriod;
  const [uiReady, setUiReady] = useState(false);
  const [dragOn, setDragOn] = useState(false);
  const [phoneLayout, setPhoneLayout] = useState<PhoneLayout>(() =>
    readPhoneLayout(REGISTER_PHONE_LAYOUT_KEY),
  );
  const [dragging, setDragging] = useState<string | null>(null);
  const [overPlace, setOverPlace] = useState<ArrangePlace | null>(null);
  const [overRow, setOverRow] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<"all" | "selected" | null>(null);
  const [editLine, setEditLine] = useState<CashLine | null>(null);
  const [colWidths, setColWidths] = useState<ColWidths>(defaultColWidths);

  useEffect(() => {
    const activeBank = bankFilter !== "all" ? bankFilter : undefined;
    setPostContextBank(activeBank);
    function onAltP(e: KeyboardEvent) {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.key.toLowerCase() !== "p") return;
      if (document.querySelector("[role='dialog']") || isTypingTarget(e.target)) return;
      e.preventDefault();
      openPostDialog({ bankId: activeBank });
    }
    window.addEventListener("keydown", onAltP);
    return () => {
      window.removeEventListener("keydown", onAltP);
      setPostContextBank(undefined);
    };
  }, [bankFilter]);

  const [needFit, setNeedFit] = useState(false);
  const fitAllRef = useRef<(() => void) | null>(null);
  const resetRegisterWidths = () => {
    setColWidths(defaultColWidths());
  };
  const fontSize = data.settings.registerFontSize ?? 12;
  const cols = data.settings.registerColumns ?? DEFAULT_REGISTER_COLS;
  const dataRef = useRef(data);
  dataRef.current = data;
  const banksRef = useRef(data.banks);
  banksRef.current = data.banks;

  useLayoutEffect(() => {
    let forceContent: boolean;
    try {
      forceContent = readStoragePref(FIT_MARK) !== FIT_VERSION;
      if (forceContent) writeStoragePref(FIT_MARK, FIT_VERSION);
    } catch {
      forceContent = true;
    }
    try {
      const raw = readStoragePref(UI_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Record<string, unknown>;
        if (!routeBankParam && typeof saved.bankFilter === "string")
          setBankFilter(saved.bankFilter);
        if (saved.colWidths && !forceContent && !isPhoneUi()) {
          const parsed = parseColWidths(saved.colWidths);
          setColWidths(parsed);
          setNeedFit(false);
        } else if (isPhoneUi()) {
          setColWidths(defaultColWidths());
          setNeedFit(false);
        } else setNeedFit(true);
      } else setNeedFit(true);
    } catch {
      setNeedFit(true);
    }
    setUiReady(true);
  }, [routeBankParam]);

  useEffect(() => {
    setSelected([]);
    setEditLine(null);
  }, [activeCompanyId]);

  useEffect(() => {
    if (bankFilter !== "all" && !data.banks.some((b) => b.id === bankFilter)) {
      setBankFilter("all");
    }
  }, [bankFilter, data.banks]);

  useEffect(() => {
    if (!routeBankParam) return;
    if (routeBankParam === "all" || data.banks.some((b) => b.id === routeBankParam)) {
      setBankFilter(routeBankParam);
    }
  }, [routeBankParam, data.banks]);

  useEffect(() => {
    if (!uiReady) return;
    const timer = window.setTimeout(() => {
      writeStoragePref(UI_KEY, JSON.stringify({ bankFilter, colWidths }));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [uiReady, bankFilter, colWidths]);

  function setRegisterCols(mutate: (current: RegisterCols) => RegisterCols) {
    patch(
      (d) => ({
        ...d,
        settings: {
          ...d.settings,
          registerColumns: mutate(d.settings.registerColumns ?? DEFAULT_REGISTER_COLS),
        },
      }),
      "change register columns",
    );
  }

  const idx = getFinanceIndex(data);
  const deferredNameFilter = useDeferredValue(nameFilter);
  const bankId = bankFilter === "all" ? undefined : bankFilter;
  const book = useMemo(
    () => cashBook(data, bankId, { dateFrom, dateTo }),
    [data, bankId, dateFrom, dateTo],
  );
  const opening = book.opening;
  const raw = book.lines;
  const filtered = useMemo(
    () => filterCashLines(raw, { name: deferredNameFilter, type: typeFilter }),
    [raw, deferredNameFilter, typeFilter],
  );
  const searching = Boolean(deferredNameFilter.trim() || typeFilter !== "all");
  const bankOpen = useMemo(() => openingForBanks(data, bankId), [data, bankId]);
  const asOf = useMemo(
    () =>
      dateFrom
        ? {
            date: dateFrom,
            forward: opening !== bankOpen,
            closedThrough: book.freezeThrough || undefined,
          }
        : undefined,
    [dateFrom, opening, bankOpen, book.freezeThrough],
  );
  // Balance from full window; In/Out only filters which rows show.
  const windowed = useMemo(() => withOpening(raw, opening, asOf), [raw, opening, asOf]);
  const windowBalanced = useMemo(() => withRunningBalance(windowed), [windowed]);
  const tableSource = useMemo((): BalancedCashLine[] => {
    const base = searching ? filtered : withOpening(filtered, opening, asOf);
    const balMap = new Map(windowBalanced.map((l) => [l.id, l.balance]));
    const withBal: BalancedCashLine[] = base.map((l) => ({ ...l, balance: balMap.get(l.id) ?? 0 }));
    return filterDirection(withBal, direction) as BalancedCashLine[];
  }, [searching, filtered, opening, asOf, windowBalanced, direction]);
  const balanced = tableSource;
  const openingRow = useMemo(() => balanced.find((l) => l.kind === "opening"), [balanced]);
  const dataRows = useMemo(() => balanced.filter((l) => l.kind !== "opening"), [balanced]);
  useReportViewCount("lines", dataRows.length);
  const stats = useMemo(() => totals(dataRows), [dataRows]);
  const ending = windowBalanced.at(-1)?.balance ?? opening;
  const deletable = useMemo(() => deletableLines(balanced), [balanced]);
  const movable = useMemo(() => movableLines(balanced), [balanced]);
  const keepIds = useMemo(() => {
    const ids = new Set<string>();
    for (const line of movable) ids.add(line.id);
    for (const line of deletable) ids.add(line.id);
    return ids;
  }, [movable, deletable]);
  const keepIdsRef = useRef(keepIds);
  keepIdsRef.current = keepIds;
  const selectedIds = useMemo(() => selected.filter((id) => keepIds.has(id)), [selected, keepIds]);
  const selectedOn = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allOn = keepIds.size > 0 && selectedOn.size === keepIds.size;
  const someOn = selectedIds.length > 0 && !allOn;
  const getters = useMemo(
    () => ({
      date: (l: BalancedCashLine) => l.date,
      type: (l: BalancedCashLine) => cashLineTypeLabel(l),
      number: (l: BalancedCashLine) => l.number,
      payee: (l: BalancedCashLine) => l.party,
      memo: (l: BalancedCashLine) => l.memo,
      bank: (l: BalancedCashLine) => idx.banksById.get(l.bankId)?.nickname ?? "",
      payment: (l: BalancedCashLine) => l.payment,
      deposit: (l: BalancedCashLine) => l.deposit,
      balance: (l: BalancedCashLine) => l.balance,
    }),
    [idx],
  );
  // Default Passbook = cashBook order (date + registerOrder). Bal column values stay passbook running bals.
  const sort = useEntrySort(dataRows, "passbook", getters, "asc", true);
  const display = useMemo(
    () => (openingRow && !searching ? [openingRow, ...sort.sorted] : sort.sorted),
    [openingRow, searching, sort.sorted],
  );
  const liveBanks = data.banks.filter((b) => !b.archived);
  const bankLabel =
    bankFilter === "all" ? "All banks" : (idx.banksById.get(bankFilter)?.nickname ?? "");
  const scrollToRow = useRef<(index: number) => void>(() => {});
  const displayRef = useRef(display);
  displayRef.current = display;
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;
  const draggingLine = useMemo(
    () =>
      dragging
        ? (display.find((l) => l.id === dragging) ??
          filtered.find((l) => l.id === dragging) ??
          null)
        : null,
    [dragging, display, filtered],
  );
  const draggingSourceId = draggingLine?.kind === "transfer" ? draggingLine.sourceId : null;

  useEffect(() => {
    if (bankFilter === "all") return;
    if (!data.banks.some((b) => !b.archived && b.id === bankFilter)) setBankFilter("all");
  }, [bankFilter, data.banks]);

  const arrangeLine = useCallback(
    (line: CashLine, target: CashLine, place: ArrangePlace) => {
      const kind = rescheduleKind(line.kind);
      if (!kind || !line.reschedulable) {
        toast.error("This line can't move (reconciled or locked).");
        return;
      }
      if (target.kind === "opening" || target.id === line.id) return;
      try {
        const meta = arrangeCashLine({
          kind,
          sourceId: line.sourceId,
          lineId: line.id,
          targetLineId: target.id,
          place,
          date: target.date,
        });
        if (!meta.dateChanged && !meta.orderChanged) {
          toast.message("Already in place.");
          return;
        }
        if (meta.dateChanged && meta.orderChanged) {
          if (line.kind === "transfer")
            toast.success(`Transfer moved to ${formatDate(target.date)} — both banks.`);
          else
            toast.success(
              `${line.number || cashLineTypeLabel(line)} moved to ${formatDate(target.date)}.`,
            );
        } else if (meta.dateChanged) {
          if (line.kind === "transfer")
            toast.success(`Transfer moved to ${formatDate(target.date)} — both banks.`);
          else
            toast.success(
              `${line.number || cashLineTypeLabel(line)} moved to ${formatDate(target.date)}.`,
            );
        } else {
          toast.success("Passbook order updated.");
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not arrange.");
      }
    },
    [arrangeCashLine],
  );

  const swapBank = useCallback(
    (line: CashLine, nextBankId: string) => {
      if (!line.reassignable || line.bankId === nextBankId) return;
      const dest = banksRef.current.find((b) => b.id === nextBankId);
      try {
        reassignCashBank({
          kind: line.kind,
          sourceId: line.sourceId,
          bankId: nextBankId,
          fromBankId: line.bankId,
        });
        toast.success(`${line.party} moved to ${dest?.nickname ?? "bank"}.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not swap bank.");
      }
    },
    [reassignCashBank],
  );

  const toggleOne = useCallback((id: string) => {
    if (!keepIdsRef.current.has(id)) {
      toast.error("On a finished statement. Undo that rec to change this line.");
      return;
    }
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  function toggleAll(on: boolean) {
    setSelected(on ? [...keepIds] : []);
  }

  const handleOpen = useCallback((line: CashLine) => {
    if (line.kind === "opening") return;
    if (line.kind === "bill-payment" || line.kind === "payment") {
      openCashLine(line, dataRef.current);
      return;
    }
    setEditLine(line);
  }, []);

  const onFitted = useCallback((next: ColWidths) => {
    setColWidths(next);
    setNeedFit(false);
  }, []);

  const cycleRecon = useCallback(
    (line: CashLine) => {
      if (
        line.kind === "opening" ||
        line.status === "voided" ||
        line.status === "bounced" ||
        line.status === "void"
      )
        return;
      if (line.recon === "reconciled") {
        toast.error("On a finished statement. Undo that rec to change it.");
        return;
      }
      const next = line.recon === "cleared" ? "pending" : "cleared";
      try {
        setCashRecon({
          kind: line.kind,
          sourceId: line.sourceId,
          bankId: line.bankId,
          recon: next,
        });
        toast.success(next === "cleared" ? "Cleared." : "Pending.");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not update status.");
      }
    },
    [setCashRecon],
  );

  const applyCheckStatus = useCallback(
    (line: CashLine, status: CheckStatus) => {
      if (line.kind !== "check") return;
      if (line.recon === "reconciled") {
        toast.error("On a finished statement. Undo that rec to change it.");
        return;
      }
      try {
        setCheckStatus(line.sourceId, status);
        if (status === "voided") toast.success("Check voided and reversed.");
        else if (status === "bounced") toast.success("Marked bounced and reversed.");
        else if (status === "cleared") toast.success("Cleared.");
        else toast.success("Pending.");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not update status.");
      }
    },
    [setCheckStatus],
  );

  const applyReceiptAction = useCallback(
    (line: CashLine, action: ReceiptStatusAction) => {
      if (line.kind !== "receipt" && line.kind !== "payment") return;
      if (line.recon === "reconciled") {
        toast.error("On a finished statement. Undo that rec to change it.");
        return;
      }
      try {
        if (action === "void") {
          voidReceipt(line.sourceId);
          toast.success("Receipt voided and reversed.");
          return;
        }
        const next = action === "cleared" ? "cleared" : "pending";
        setCashRecon({ kind: line.kind, sourceId: line.sourceId, recon: next });
        toast.success(next === "cleared" ? "Cleared." : "Pending.");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not update status.");
      }
    },
    [setCashRecon, voidReceipt],
  );

  const focusIds = useMemo(
    () => display.filter((l) => l.kind !== "opening").map((l) => l.id),
    [display],
  );
  const kb = useTableKeyboardFocus({
    ids: focusIds,
    onOpen: (id) => {
      const line = displayRef.current.find((l) => l.id === id);
      if (line) handleOpen(line);
    },
    onToggle: toggleOne,
    onActive: (id) => {
      const i = displayRef.current.findIndex((l) => l.id === id);
      if (i >= 0) scrollToRow.current(i);
    },
    enabled: !editLine,
  });
  const activeId = kb.focusedId;
  const setActiveId = kb.setFocusedId;

  const resolveLine = useCallback((id: string) => {
    return (
      displayRef.current.find((l) => l.id === id) ??
      filteredRef.current.find((l) => l.id === id) ??
      null
    );
  }, []);

  useEffect(() => {
    if (dragOn && sort.key !== "passbook") sort.set("passbook", "asc");
    // Move dates requires passbook order so before/after arrange is visible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragOn, sort.key]);

  const phoneMove = usePhoneMoveDrag({
    enabled: Boolean(dragOn),
    onDragId: setDragging,
    onOverRow: setOverRow,
    onOverPlace: setOverPlace,
    onDrop: ({ lineId, targetId, place }) => {
      const line = resolveLine(lineId);
      const target = resolveLine(targetId);
      if (line && target) arrangeLine(line, target, place);
    },
    captionFor: (id) => {
      const line = resolveLine(id);
      return line ? transferDragCaption(line) : "Move";
    },
    onTapWithoutDrag: () => toast.message("Drag above or below another row."),
  });

  function targets(ids: string[]) {
    return deletable
      .filter((l) => ids.includes(l.id))
      .map((l) => ({ kind: l.kind, sourceId: l.sourceId }));
  }

  function runDelete(mode: "all" | "selected") {
    const ids = mode === "all" ? deletable.map((l) => l.id) : selectedIds;
    if (ids.length === 0) return;
    try {
      // Atomic: all ids valid or nothing deleted (clear error toast from removeCashLines).
      const { deleted } = removeCashLines(targets(ids));
      toast.success(deleted === 1 ? "Entry deleted." : `${deleted} entries deleted.`);
      setSelected([]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete.");
    } finally {
      setConfirm(null);
    }
  }

  const deleteCount = confirm === "all" ? deletable.length : selectedIds.length;
  const requireDeletePhrase = confirm === "all" || deleteCount > 1;

  return (
    <AppShell
      title="Bank register"
      description="Inflows and outflows across every bank. Track held checks in -SK safekeeping accounts and transfer when deposited."
      wide
      actions={
        <>
          <CsvButton
            filename="bank-register.csv"
            rows={() => cashRegisterRowsFromLines(data, display)}
            visible={cols}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button asChild variant="outline" className="hidden xl:inline-flex">
            <Link to="/reconcile" search={bankId ? { bank: bankId } : undefined}>
              Reconcile
            </Link>
          </Button>
          <Button asChild variant="outline" className="hidden xl:inline-flex">
            <Link to="/checks">Issue check</Link>
          </Button>
          <Button asChild variant="outline" className="hidden xl:inline-flex">
            <Link to="/receipts">Receive</Link>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="inline-flex xl:hidden">
                Shortcuts
                <ChevronDown className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link to="/reconcile" search={bankId ? { bank: bankId } : undefined}>
                  Reconcile
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/checks">Issue check</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/receipts">Receive</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {(() => {
            const activeBankObj = bankId ? data.banks.find((b) => b.id === bankId) : undefined;
            const parentBank =
              activeBankObj?.isSafekeeping && activeBankObj.parentBankId
                ? data.banks.find((b) => b.id === activeBankObj.parentBankId && !b.archived)
                : undefined;
            if (!activeBankObj || !parentBank) return null;
            return (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  openPostDialog({
                    tab: "transfer",
                    bankId: activeBankObj.id,
                    toBankId: parentBank.id,
                    amountCents: ending > 0 ? ending : undefined,
                    memo: `Deposit ${activeBankObj.nickname} → ${parentBank.nickname}`,
                  })
                }
              >
                Deposit to {parentBank.nickname}
              </Button>
            );
          })()}
          <RegisterPost
            defaultBankId={bankId}
            edit={editLine}
            onClearEdit={() => setEditLine(null)}
          />
        </>
      }
    >
      {phoneMove.ghost}
      {data.settings.closedThrough ? (
        <p className="no-print mb-3 text-center text-xs text-muted-foreground">
          {data.settings.allowEditClosedPeriods
            ? `Closed through ${formatDate(data.settings.closedThrough)} — closed-period override is ON in Options (edits on or before that date are allowed and logged to Audit).`
            : `Closed through ${formatDate(data.settings.closedThrough)}. Posting or editing on or before that date is blocked.`}
        </p>
      ) : null}
      {(() => {
        const packed = packedThrough(data);
        return packed ? (
          <p className="no-print mb-3 text-center text-xs text-muted-foreground">
            Detail through {formatDate(packed)} is in a year file.
          </p>
        ) : null;
      })()}

      <div className="register-chrome no-print mb-3">
        <RegisterBankTabs
          liveBanks={liveBanks}
          bankFilter={bankFilter}
          onSelectBank={setBankFilter}
        />
        {bankId
          ? (() => {
              const b = data.banks.find((x) => x.id === bankId);
              if (!b) return null;
              return (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/35 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-semibold text-foreground">{b.name}</span>
                    {b.isSafekeeping ? (
                      <span className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                        SK
                      </span>
                    ) : null}
                    <span className="truncate text-muted-foreground">#{b.accountNumber}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                    <span className="text-muted-foreground">
                      Opening{" "}
                      <Money
                        amount={opening}
                        currency={data.settings.currency}
                        className="inline font-medium text-foreground"
                      />
                    </span>
                    <span className="text-muted-foreground">
                      Ending{" "}
                      <Money
                        amount={ending}
                        currency={data.settings.currency}
                        className="inline font-semibold text-foreground"
                      />
                    </span>
                  </div>
                </div>
              );
            })()
          : null}
        <section className="register-summary flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-center text-xs sm:justify-start sm:text-left">
          <span>
            In{" "}
            <Money
              amount={stats.inflow}
              currency={data.settings.currency}
              className="text-credit font-medium"
            />
          </span>
          <span>
            Out{" "}
            <Money
              amount={stats.outflow}
              currency={data.settings.currency}
              className="text-debit font-medium"
            />
          </span>
          <span>
            Last balance{" "}
            <Money amount={ending} currency={data.settings.currency} className="font-medium" />
          </span>
          <span className="text-muted-foreground tabular-nums">
            {dataRows.length} {dataRows.length === 1 ? "line" : "lines"}
          </span>
          {dateFrom || dateTo ? (
            <span className="text-muted-foreground">
              {dateFrom ? formatShortDate(dateFrom) : "…"} –{" "}
              {dateTo ? formatShortDate(dateTo) : "…"}
            </span>
          ) : null}
        </section>

        <div className="register-sticky-chrome">
          <div className="register-toolbar">
            <Input
              value={nameFilter}
              onChange={(e) => setNameFilter(e.target.value)}
              placeholder="Payee, number, memo"
              aria-label="Search register"
              className="register-toolbar-search h-11 min-h-11"
            />
            <div className="register-toolbar-actions">
              <RegisterFilters
                typeFilter={typeFilter}
                direction={direction}
                datePreset={datePreset}
                dateFrom={dateFrom}
                dateTo={dateTo}
                sortValue={`${sort.key}:${sort.dir}`}
                onType={setTypeFilter}
                onDirection={setDirection}
                onPreset={applyPreset}
                onDateFrom={setDateFrom}
                onDateTo={setDateTo}
                onSort={(v) => {
                  if (dragOn) {
                    sort.set("passbook", "asc");
                    toast.message("Passbook order while Move dates is on.");
                    return;
                  }
                  const [key, dir] = v.split(":");
                  sort.set(key ?? "passbook", dir === "desc" ? "desc" : "asc");
                }}
                onClear={() => {
                  setTypeFilter("all");
                  setDirection("all");
                  applyPreset("month");
                }}
              />
              <ListViewMenu
                layout={phoneLayout}
                onLayout={(next) => {
                  setPhoneLayout(next);
                  writePhoneLayout(REGISTER_PHONE_LAYOUT_KEY, next);
                }}
                hiddenCount={REGISTER_COLS.filter((col) => !cols[col.id]).length}
                lead={
                  <div className="mb-3 flex min-h-10 items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Label htmlFor="drag-dates" className="text-sm">
                        Move dates
                      </Label>
                      <p className="text-[0.7rem] text-muted-foreground">
                        {isPhoneUi()
                          ? "Drag above/below a row (same-day order or new date)"
                          : "Drag above/below a row — passbook order + date"}
                      </p>
                    </div>
                    <Switch
                      id="drag-dates"
                      checked={dragOn}
                      onCheckedChange={(on) => {
                        setDragOn(on);
                        if (on) sort.set("passbook", "asc");
                        if (!on) {
                          setDragging(null);
                          setOverPlace(null);
                          setOverRow(null);
                          phoneMove.clear();
                        }
                      }}
                    />
                  </div>
                }
                extra={
                  <>
                    <ColumnChips
                      cols={cols}
                      onToggle={(id) =>
                        setRegisterCols((current) =>
                          toggleRegisterCol(current, id as (typeof REGISTER_COLS)[number]["id"]),
                        )
                      }
                      onShowAll={() => setRegisterCols(() => ({ ...DEFAULT_REGISTER_COLS }))}
                    />
                    {phoneLayout !== "grid" ? (
                      <p className="mt-2 text-[0.7rem] text-muted-foreground">
                        Right-click or long-press a column header: align left / center / right.
                        Smart Gestalt defaults apply; prefs persist.
                      </p>
                    ) : null}
                  </>
                }
                onFitAll={phoneLayout !== "grid" ? () => fitAllRef.current?.() : undefined}
                onResetWidths={phoneLayout !== "grid" ? resetRegisterWidths : undefined}
              />
            </div>
          </div>

          <p className="mb-2 text-center text-xs text-muted-foreground no-print register-count-hint">
            {dataRows.length} {dataRows.length === 1 ? "entry" : "entries"}
            {searching ? " match" : ""}
            {selectedIds.length ? ` · ${selectedIds.length} selected` : ""}
            <span className="hidden sm:inline">
              {selectedIds.length
                ? ""
                : " · tick to delete or reassign bank — finished statements stay locked"}
            </span>
          </p>
        </div>
      </div>

      <div style={{ ["--register-font" as string]: `${fontSize}px` }}>
        {display.length === 0 ? (
          <div className="phone-empty no-print mb-3">
            <p className="text-sm font-medium">No register lines in this view</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Widen the date range, clear filters, or post a check.
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <Button asChild size="sm">
                <Link to="/checks">Issue check</Link>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => applyPreset("all")}>
                Show all dates
              </Button>
            </div>
          </div>
        ) : null}
        <RegisterTable
          lines={display}
          currency={data.settings.currency}
          banks={data.banks}
          cols={cols}
          colWidths={colWidths}
          needFit={needFit}
          lastBalance={ending}
          selected={selectedOn}
          hasSelectable={keepIds.size > 0}
          allOn={allOn}
          someOn={someOn}
          dragOn={dragOn}
          phoneLayout={phoneLayout}
          fontSize={fontSize}
          onPhoneLayout={(next) => {
            setPhoneLayout(next);
            writePhoneLayout(REGISTER_PHONE_LAYOUT_KEY, next);
          }}
          dragging={dragging}
          draggingSourceId={draggingSourceId}
          overRow={overRow}
          overPlace={overPlace}
          sortKey={sort.key}
          sortDir={sort.dir}
          activeId={activeId}
          scrollToRow={scrollToRow}
          onSort={sort.toggle}
          onColWidth={(id, next) =>
            setColWidths((prev) => ({
              ...prev,
              [id]: clampCol(next, id === "check" ? 36 : COL_MIN),
            }))
          }
          onFitted={onFitted}
          onRegisterFit={(fn) => {
            fitAllRef.current = fn;
          }}
          onToggle={toggleOne}
          onToggleAll={toggleAll}
          onOpen={handleOpen}
          onActivate={setActiveId}
          kbBindContainer={kb.bindContainer}
          onCycleRecon={cycleRecon}
          onSetCheckStatus={applyCheckStatus}
          onReceiptAction={applyReceiptAction}
          onAskDelete={(id) => {
            setSelected([id]);
            setConfirm("selected");
          }}
          onSwap={swapBank}
          onFilterPayee={(payee) => setNameFilter(payee)}
          onArrange={arrangeLine}
          onPhoneMoveGrip={phoneMove.onGripPointerDown}
        />
      </div>

      {selectedIds.length > 0 ? (
        <div className="register-select-bar no-print mt-3">
          <div className="register-select-bar-inner mx-auto flex w-full max-w-5xl flex-wrap items-center gap-2">
            <span className="text-sm font-medium tabular-nums shrink-0">
              {selectedIds.length} selected
            </span>
            <RegisterSwap
              banks={data.banks}
              lines={filtered}
              selectedIds={selectedIds}
              preferFromId={bankId}
              onMoved={() => setSelected([])}
              compact
            />
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setSelected([])}>
              Clear
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="shrink-0"
              onClick={() => setConfirm("selected")}
            >
              Delete
            </Button>
          </div>
        </div>
      ) : null}

      <RegisterPrint
        companyName={data.settings.companyName}
        companyAddress={data.settings.companyAddress}
        companyPhone={data.settings.companyPhone}
        companyEmail={data.settings.companyEmail}
        bankLabel={bankLabel}
        lines={display}
        banks={data.banks}
        currency={data.settings.currency}
        fontSize={fontSize}
        cols={cols}
      />

      <ConfirmDelete
        open={confirm !== null}
        title={confirm === "all" ? "Delete all visible entries?" : "Delete selected entries?"}
        body={
          confirm === "all"
            ? `Permanently removes ${deletable.length} ${deletable.length === 1 ? "line" : "lines"} from the books. Opening balance stays.`
            : `Permanently removes ${selectedIds.length} ${selectedIds.length === 1 ? "line" : "lines"} from the books.`
        }
        confirmLabel="Delete"
        requirePhrase={requireDeletePhrase ? "DELETE" : undefined}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm) runDelete(confirm);
        }}
      />
    </AppShell>
  );
}

function RegisterBankTabs({
  liveBanks,
  bankFilter,
  onSelectBank,
}: {
  liveBanks: BankLite[];
  bankFilter: string;
  onSelectBank: (next: string) => void;
}) {
  const { openMenu } = useContextMenu();
  const routerNavigate = useRouterNavigate();

  function openBankTabMenu(e: React.MouseEvent, bank?: BankLite) {
    openMenu(e, [
      ...(bank
        ? [
            {
              id: "select",
              label: `Filter to ${bank.nickname}`,
              onSelect: () => onSelectBank(bank.id),
            },
            {
              id: "open-bank",
              label: "Open Banks",
              icon: <ExternalLinkIcon className="size-3.5" />,
              onSelect: () => routerNavigate({ to: "/banks" }),
            },
            {
              id: "reconcile-bank",
              label: "Reconcile bank",
              icon: <CheckSquareIcon className="size-3.5" />,
              onSelect: () => routerNavigate({ to: "/reconcile", search: { bank: bank.id } }),
            },
            "separator" as const,
            {
              id: "copy-name",
              label: "Copy bank name",
              icon: <CopyIcon className="size-3.5" />,
              onSelect: () => void copyText(bank.nickname, "bank name"),
            },
          ]
        : [
            {
              id: "select-all",
              label: "Show all banks",
              onSelect: () => onSelectBank("all"),
            },
            {
              id: "open-banks",
              label: "Open Banks",
              icon: <ExternalLinkIcon className="size-3.5" />,
              onSelect: () => routerNavigate({ to: "/banks" }),
            },
          ]),
    ]);
  }

  return (
    <ScrollableTabStrip
      className="register-bank-strip no-print mb-3 mx-auto w-fit max-w-full rounded-full bg-muted sm:mx-0"
      listClassName="p-0"
    >
      <div className="register-bank-tabs" role="tablist" aria-label="Bank">
        <button
          type="button"
          role="tab"
          aria-selected={bankFilter === "all"}
          className={cn(bankFilter === "all" && "is-on", "inline-flex items-center justify-center")}
          onClick={() => onSelectBank("all")}
          onContextMenu={(e) => openBankTabMenu(e)}
        >
          All banks
        </button>
        {liveBanks.map((b) => {
          const active = bankFilter === b.id;
          return (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={cn(active && "is-on", "inline-flex items-center justify-center gap-1.5")}
              onClick={() => onSelectBank(b.id)}
              onContextMenu={(e) => openBankTabMenu(e, b)}
            >
              <span>{b.nickname}</span>
              {b.isSafekeeping ? (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none",
                    active
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-primary/15 text-primary",
                  )}
                >
                  SK
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </ScrollableTabStrip>
  );
}

function RegisterFilters({
  typeFilter,
  direction,
  datePreset,
  dateFrom,
  dateTo,
  sortValue,
  onType,
  onDirection,
  onPreset,
  onDateFrom,
  onDateTo,
  onSort,
  onClear,
}: {
  typeFilter: CashTypeFilter;
  direction: CashDirection;
  datePreset: DatePreset;
  dateFrom: string;
  dateTo: string;
  sortValue: string;
  onType: (v: CashTypeFilter) => void;
  onDirection: (v: CashDirection) => void;
  onPreset: (preset: DatePreset) => void;
  onDateFrom: (v: string) => void;
  onDateTo: (v: string) => void;
  onSort: (v: string) => void;
  onClear: () => void;
}) {
  return (
    <ListFilters
      datePreset={datePreset}
      dateFrom={dateFrom}
      dateTo={dateTo}
      onPreset={onPreset}
      onDateFrom={onDateFrom}
      onDateTo={onDateTo}
      defaultPreset="month"
      selects={[
        {
          label: "Type",
          value: typeFilter,
          options: TYPE_FILTERS,
          onChange: (v) => onType(v as CashTypeFilter),
        },
        {
          label: "Direction",
          value: direction,
          options: [
            { value: "all", label: "In and out" },
            { value: "in", label: "Incoming only" },
            { value: "out", label: "Outgoing only" },
          ],
          onChange: (v) => onDirection(v as CashDirection),
        },
      ]}
      sortValue={sortValue}
      sortOptions={SORT_OPTIONS}
      onSort={onSort}
      onClear={onClear}
    />
  );
}

type BankLite = {
  id: string;
  nickname: string;
  archived?: boolean;
  isSafekeeping?: boolean;
  parentBankId?: string;
};

function RegisterTable({
  lines,
  currency,
  banks,
  cols,
  colWidths,
  needFit,
  lastBalance,
  selected,
  hasSelectable,
  allOn,
  someOn,
  dragOn,
  phoneLayout,
  fontSize,
  onPhoneLayout: _onPhoneLayout,
  dragging,
  draggingSourceId,
  overRow,
  overPlace,
  sortKey,
  sortDir,
  activeId,
  scrollToRow,
  onSort,
  onColWidth,
  onFitted,
  onRegisterFit,
  onToggle,
  onToggleAll,
  onOpen,
  onActivate,
  kbBindContainer,
  onCycleRecon,
  onSetCheckStatus,
  onReceiptAction,
  onAskDelete,
  onSwap,
  onFilterPayee,
  onArrange,
  onPhoneMoveGrip,
}: {
  lines: BalancedCashLine[];
  currency: string;
  banks: BankLite[];
  cols: RegisterCols;
  colWidths: ColWidths;
  needFit: boolean;
  lastBalance: number;
  selected: Set<string>;
  hasSelectable: boolean;
  allOn: boolean;
  someOn: boolean;
  dragOn: boolean;
  phoneLayout: PhoneLayout;
  fontSize: number;
  onPhoneLayout: (next: PhoneLayout) => void;
  dragging: string | null;
  draggingSourceId: string | null;
  overRow: string | null;
  overPlace: ArrangePlace | null;
  sortKey: string;
  sortDir: SortDir;
  activeId: string | null;
  scrollToRow: RefObject<(index: number) => void>;
  onSort: (column: string) => void;
  onColWidth: (id: keyof ColWidths, next: number) => void;
  onFitted: (next: ColWidths) => void;
  onRegisterFit?: (fn: () => void) => void;
  onToggle: (id: string) => void;
  onToggleAll: (on: boolean) => void;
  onOpen: (line: CashLine) => void;
  onActivate: (id: string) => void;
  kbBindContainer: <T extends HTMLElement>(outer?: Ref<T> | null) => (node: T | null) => void;
  onCycleRecon: (line: CashLine) => void;
  onSetCheckStatus: (line: CashLine, status: CheckStatus) => void;
  onReceiptAction: (line: CashLine, action: ReceiptStatusAction) => void;
  onAskDelete: (id: string) => void;
  onSwap: (line: CashLine, bankId: string) => void;
  onFilterPayee?: (payee: string) => void;
  onArrange: (line: CashLine, target: CashLine, place: ArrangePlace) => void;
  onPhoneMoveGrip: (lineId: string, e: ReactPointerEvent) => void;
}) {
  const { openMenu } = useContextMenu();
  const routerNavigate = useRouterNavigate();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const colAlignIds = useMemo(
    () => REGISTER_COLS.map((c) => c.id) as Array<(typeof REGISTER_COLS)[number]["id"]>,
    [],
  );
  const colAligns = useColAligns("prowtege-register-col-aligns", colAlignIds);
  const phone = usePhoneUi();
  const narrow = useNarrowUi();
  const cardMode = phoneLayout === "grid";
  const rowEstimate = cardMode ? cardEstimateSize(narrow ? 132 : 148) : listRowEstimateSize(narrow);
  const keyRef = useRef<(i: number) => string | number>((i) => lines[i]?.id ?? i);
  keyRef.current = (i) => lines[i]?.id ?? i;
  const sizeRef = useRef(rowEstimate);
  sizeRef.current = rowEstimate;
  const stableEstimateSize = useCallback(() => sizeRef.current, []);
  const stableItemKey = useCallback((index: number) => keyRef.current(index), []);
  useLayoutEffect(() => {
    const scroller = getWorkspaceScrollElement();
    const measureMargin = () => {
      const target = wrapRef.current;
      const next = target ? workspaceScrollMargin(target) : 0;
      setScrollMargin((prev) => (Math.abs(prev - next) < 1 ? prev : next));
    };
    measureMargin();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureMargin) : null;
    if (scroller) ro?.observe(scroller);
    window.addEventListener("resize", measureMargin);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measureMargin);
    };
  }, [lines.length, cardMode, narrow]);
  function requestSort(column: string) {
    if (dragOn) {
      toast.message("Passbook order while Move dates is on.");
      return;
    }
    onSort(column);
  }
  const getScrollElement = useCallback(() => getWorkspaceScrollElement(), []);
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement,
    initialRect: { width: 1200, height: 640 },
    observeElementRect: observeNonZeroElementRect,
    estimateSize: stableEstimateSize,
    overscan: cardMode ? 8 : 12,
    getItemKey: stableItemKey,
    gap: 0,
    scrollMargin,
    useFlushSync: false,
  });

  const moveLineStep = useCallback(
    (line: BalancedCashLine, dir: -1 | 1) => {
      if (line.kind === "opening" || line.recon === "reconciled" || !line.reschedulable) {
        toast.error("This line can't move (reconciled or locked).");
        return;
      }
      if (sortKey !== "passbook") {
        toast.message("Switch Sort to Passbook order to move entries up or down.");
        return;
      }
      const pos = lines.findIndex((l) => l.id === line.id);
      if (pos < 0) return;
      const target = lines[pos + dir];
      if (!target || target.kind === "opening") {
        toast.message(dir < 0 ? "Already at top." : "Already at bottom.");
        return;
      }
      onArrange(line, target, dir < 0 ? "before" : "after");
    },
    [lines, onArrange, sortKey],
  );

  const openLineMenu = useCallback(
    (e: React.MouseEvent, line: BalancedCashLine) => {
      if (e.defaultPrevented) return;
      onActivate(line.id);
      if (line.kind === "opening") {
        openMenu(e, [
          {
            id: "open-bank",
            label: "Open Banks",
            icon: <ExternalLinkIcon className="size-3.5" />,
            onSelect: () => routerNavigate({ to: "/banks" }),
          },
          ...copyMoneyEntries(line.balance, currency, "opening balance"),
        ]);
        return;
      }
      const amt = line.payment || line.deposit;
      const locked = line.recon === "reconciled";
      const lineBank = banks.find((b) => b.id === line.bankId);
      const skParent =
        lineBank?.isSafekeeping && lineBank.parentBankId && line.deposit > 0
          ? banks.find((b) => b.id === lineBank.parentBankId && !b.archived)
          : undefined;
      const liveOtherBanks = banks.filter((b) => !b.archived && b.id !== line.bankId);
      const isSelected = selected.has(line.id);
      const items: ContextMenuEntry[] = [
        {
          id: "open",
          label: locked ? "View details" : "Open / Edit",
          onSelect: () => onOpen(line),
        },
        ...(skParent && lineBank
          ? [
              {
                id: "deposit-parent",
                label: `Deposit to ${skParent.nickname}…`,
                onSelect: () =>
                  openPostDialog({
                    tab: "transfer",
                    bankId: lineBank.id,
                    toBankId: skParent.id,
                    amountCents: line.deposit,
                    memo: `Deposit ${line.party || lineBank.nickname} → ${skParent.nickname}`,
                  }),
              },
            ]
          : []),
        ...(line.kind === "check" && !locked
          ? [
              {
                id: "check-status",
                label: "Check status",
                children: (["pending", "cleared", "bounced", "voided"] as CheckStatus[]).map(
                  (st) => ({
                    id: `chk-${st}`,
                    label: st[0].toUpperCase() + st.slice(1),
                    checked: line.status === st,
                    onSelect: () => onSetCheckStatus(line, st),
                  }),
                ),
              },
            ]
          : line.kind !== "check"
            ? [
                {
                  id: "toggle-recon",
                  label:
                    line.recon === "cleared"
                      ? "Mark pending"
                      : line.recon === "reconciled"
                        ? "Reconciled (unlock in Reconcile)"
                        : "Mark cleared",
                  disabled: locked,
                  onSelect: () => onCycleRecon(line),
                },
              ]
            : []),
        ...((line.kind === "receipt" || line.kind === "payment") &&
        line.status !== "void" &&
        !locked
          ? [
              {
                id: "void-receipt",
                label:
                  line.kind === "payment"
                    ? "Void payment"
                    : `Void ${cashLineTypeLabel(line).toLowerCase()}`,
                destructive: true,
                onSelect: () => onReceiptAction(line, "void"),
              },
            ]
          : []),
        ...(line.reassignable && !locked && liveOtherBanks.length > 0
          ? [
              {
                id: "move-bank",
                label: "Move to bank",
                children: liveOtherBanks.map((b) => ({
                  id: `move-${b.id}`,
                  label: b.nickname,
                  onSelect: () => onSwap(line, b.id),
                })),
              },
            ]
          : []),
        "separator",
        {
          id: "select-row",
          label: isSelected ? "Deselect line" : "Select line",
          icon: <CheckSquareIcon className="size-3.5" />,
          disabled: !line.reassignable || locked,
          onSelect: () => onToggle(line.id),
        },
        ...(sortKey === "passbook" && !locked && line.reschedulable
          ? (() => {
              const pos = lines.findIndex((l) => l.id === line.id);
              const prevRow = pos > 0 ? lines[pos - 1] : undefined;
              const nextRow = pos >= 0 && pos < lines.length - 1 ? lines[pos + 1] : undefined;
              const stepItems: ContextMenuEntry[] = [];
              if (prevRow && prevRow.kind !== "opening") {
                stepItems.push({
                  id: "move-step-up",
                  label: "Move up (Alt+↑)",
                  onSelect: () => moveLineStep(line, -1),
                });
              }
              if (nextRow && nextRow.kind !== "opening") {
                stepItems.push({
                  id: "move-step-down",
                  label: "Move down (Alt+↓)",
                  onSelect: () => moveLineStep(line, 1),
                });
              }
              return stepItems;
            })()
          : []),
        ...(onFilterPayee && line.party
          ? [
              {
                id: "filter-payee",
                label: `Filter by "${line.party}"`,
                icon: <FilterIcon className="size-3.5" />,
                onSelect: () => onFilterPayee(line.party),
              },
            ]
          : []),
        "separator",
        ...copyMoneyEntries(amt, currency, line.payment ? "payment" : "deposit"),
        ...(line.party
          ? [
              {
                id: "copy-party",
                label: "Copy payee",
                icon: <CopyIcon className="size-3.5" />,
                onSelect: () => void copyText(line.party, "payee"),
              },
            ]
          : []),
        ...(line.number
          ? [
              {
                id: "copy-num",
                label: "Copy reference #",
                icon: <CopyIcon className="size-3.5" />,
                onSelect: () => void copyText(line.number, "reference number"),
              },
            ]
          : []),
        ...(line.sourceId && !locked
          ? [
              "separator" as const,
              {
                id: "delete-line",
                label: "Delete line",
                icon: <TrashIcon className="size-3.5" />,
                destructive: true,
                onSelect: () => onAskDelete(line.id),
              },
            ]
          : []),
      ];
      openMenu(e, items);
    },
    [
      banks,
      currency,
      lines,
      moveLineStep,
      onActivate,
      onAskDelete,
      onCycleRecon,
      onFilterPayee,
      onOpen,
      onReceiptAction,
      onSetCheckStatus,
      onSwap,
      onToggle,
      openMenu,
      routerNavigate,
      selected,
      sortKey,
    ],
  );
  scrollToRow.current = (index) => {
    virtualizer.scrollToIndex(index, { align: "auto" });
  };
  useEffect(() => {
    virtualizer.measure();
    // Remeasure when layout, type size, or columns change row heights.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phoneLayout, cardMode, cols, fontSize, rowEstimate]);
  const { outTotal, inTotal } = useMemo(() => {
    let out = 0;
    let inn = 0;
    for (const line of lines) {
      if (line.kind === "opening") continue;
      out += line.payment;
      inn += line.deposit;
    }
    return { outTotal: out, inTotal: inn };
  }, [lines]);

  const runFitAll = (tableEl: HTMLTableElement) => {
    const next = { ...colWidths };
    for (const col of REGISTER_COLS) {
      if (!cols[col.id]) continue;
      const cls = REGISTER_COL_CLASS[col.id].split(" ")[0];
      next[col.id] = fitColumnWidth({
        table: tableEl,
        selector: `td.${cls}`,
        header: COL_LABELS[col.id],
        min: isPhoneUi() ? COL_MIN : (REGISTER_COL_MINS[col.id] ?? COL_MIN),
        max: COL_MAX,
      });
    }
    onFitted(next);
  };
  const fitAllActionRef = useRef<() => void>(() => {});
  fitAllActionRef.current = () => {
    const tableEl = wrapRef.current?.querySelector("table");
    if (tableEl) runFitAll(tableEl);
  };
  useEffect(() => {
    onRegisterFit?.(() => fitAllActionRef.current());
  }, [onRegisterFit]);

  useEffect(() => {
    if (!needFit) return;
    let cancelled = false;
    let attempts = 0;
    function tryFit() {
      if (cancelled) return;
      const tableEl = wrapRef.current?.querySelector("table");
      if (!tableEl || !tableEl.querySelector("td.col-date, td.col-payee")) {
        if (attempts++ < 48) requestAnimationFrame(tryFit);
        return;
      }
      runFitAll(tableEl);
    }
    tryFit();
    return () => {
      cancelled = true;
    };
    // Fit once when the window first paints cells.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needFit, lines.length]);

  if (lines.length === 0) {
    return (
      <div className="phone-empty text-sm text-muted-foreground">
        No activity matches these filters.
      </div>
    );
  }

  const vItems = virtualizer.getVirtualItems();
  const first = vItems[0];
  const last = vItems[vItems.length - 1];
  const padTop = first ? Math.max(0, first.start - scrollMargin) : 0;
  const padBottom = last
    ? Math.max(0, virtualizer.getTotalSize() - Math.max(0, last.end - scrollMargin))
    : 0;
  const hidden = REGISTER_COLS.filter((col) => !cols[col.id]);
  const tableWidth =
    colWidths.check +
    REGISTER_COLS.reduce((sum, col) => sum + (cols[col.id] ? colWidths[col.id] : 0), 0);
  const firstLabel = REGISTER_COLS.find(
    (col) => cols[col.id] && col.id !== "payment" && col.id !== "deposit" && col.id !== "balance",
  )?.id;
  function widthOf(id: RegisterColId) {
    return colWidths[id];
  }
  function setWidth(id: RegisterColId) {
    return (next: number) => onColWidth(id, next);
  }
  function resizeProps(id: RegisterColId) {
    return { width: widthOf(id), onWidth: setWidth(id), onFit: fitWidth(id, COL_LABELS[id]) };
  }
  function fitWidth(id: RegisterColId, label: string) {
    return () => {
      const tableEl = wrapRef.current?.querySelector("table");
      if (!tableEl) return;
      const cls = REGISTER_COL_CLASS[id].split(" ")[0];
      onColWidth(
        id,
        fitColumnWidth({
          table: tableEl,
          selector: `td.${cls}`,
          header: label,
          min: COL_MIN,
          max: COL_MAX,
        }),
      );
    };
  }

  // Grid cards (phone + desk) and phone List honor View column chips + --register-font.
  // Desk List keeps the classic matrix table below.
  if (cardMode || narrow) {
    const listMode = !cardMode; // phone list only when not grid
    const visibleCols = REGISTER_COLS.filter((col) => cols[col.id]);
    const phoneListMinWidth =
      colWidths.check +
      (dragOn ? 36 : 0) +
      visibleCols.reduce((sum, col) => sum + colWidths[col.id], 0);
    const toolbar = (
      <div className="register-phone-toolbar no-print mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1">
          <ShopTick
            checked={allOn}
            indeterminate={someOn}
            locked={!hasSelectable}
            onLockedClick={() =>
              toast.error("On a finished statement. Undo that rec to change this line.")
            }
            onChange={(on) => onToggleAll(on)}
            label="Select all"
          />
          <span className="text-xs text-muted-foreground">Select</span>
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          Balance{" "}
          <Money
            amount={lastBalance}
            currency={currency}
            className="inline font-medium text-foreground"
            copyable
            copyLabel="ending balance"
          />
        </span>
      </div>
    );
    const moveHint = dragOn ? (
      <p className="phone-card-meta mb-2 text-muted-foreground no-print">
        Move on: drag a grip above or below another row (same day reorders; other day adopts that
        date).
      </p>
    ) : null;

    const liveBanks = banks.filter((b) => !b.archived);
    const banksById = new Map(banks.map((b) => [b.id, b]));
    function phoneCell(line: BalancedCashLine, id: RegisterColId) {
      const isOpening = line.kind === "opening";
      const bank = banksById.get(line.bankId);
      switch (id) {
        case "date":
          return isOpening && !line.date ? "Opening" : formatRegisterDate(line.date);
        case "type":
          return cashLineTypeLabel(line);
        case "number":
          return line.number || "—";
        case "payee":
          return line.party || (isOpening ? "Opening balance" : "—");
        case "memo":
          return line.memo?.trim() ? line.memo : "—";
        case "bank":
          return isOpening || !line.reassignable ? (
            bank?.nickname || "—"
          ) : (
            <Select value={line.bankId} onValueChange={(v) => onSwap(line, v)}>
              <SelectTrigger
                className="register-bank-select no-print inline-flex h-8 min-h-8 w-auto whitespace-nowrap border-0 bg-transparent px-1 text-[length:1em] shadow-none"
                aria-label={`Bank for ${line.party}`}
              >
                <SelectValue placeholder="Bank" />
              </SelectTrigger>
              <SelectContent>
                {liveBanks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.nickname}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        case "payment":
          return line.payment ? (
            <Money amount={line.payment} currency={currency} className="text-debit" />
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        case "deposit":
          return line.deposit ? (
            <Money amount={line.deposit} currency={currency} className="text-credit" />
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        case "balance":
          return <Money amount={line.balance} currency={currency} className="font-medium" />;
        case "status":
          return isOpening ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <LineStatusControl
              line={line}
              onCycleRecon={onCycleRecon}
              onSetCheckStatus={onSetCheckStatus}
              onReceiptAction={onReceiptAction}
              className="phone-card-chip inline-flex h-8 min-h-8 items-center gap-1 rounded-lg border border-border px-2"
            />
          );
        default:
          return null;
      }
    }

    if (listMode) {
      return (
        <div className="register-phone-list is-list" data-layout="list">
          {toolbar}
          {moveHint}
          <div className="list-card register-phone-table min-w-0">
            <div
              ref={kbBindContainer(wrapRef)}
              tabIndex={0}
              className="list-grid min-w-0 outline-none"
              onMouseDown={(e) => {
                const t = e.target as HTMLElement | null;
                if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
                (e.currentTarget as HTMLElement).focus({ preventScroll: true });
              }}
            >
              <table style={{ width: "max-content", minWidth: phoneListMinWidth }}>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th
                      className="col-check w-10 px-0 py-2.5 no-print whitespace-nowrap"
                      aria-label="Select"
                    />
                    {dragOn ? (
                      <th
                        className="w-9 px-1 py-2.5 no-print whitespace-nowrap"
                        aria-label="Move"
                      />
                    ) : null}
                    {visibleCols.map((col) => (
                      <SortHeader
                        key={col.id}
                        compact
                        label={COL_LABELS[col.id]}
                        column={col.id}
                        sortable={col.id !== "status"}
                        sortKey={sortKey}
                        dir={sortDir}
                        onToggle={requestSort}
                        align={colAligns.aligns[col.id] ?? "center"}
                        onAlign={(a) => colAligns.setAlign(col.id, a)}
                        {...resizeProps(col.id)}
                        className="whitespace-nowrap px-2"
                      />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {padTop > 0 ? (
                    <tr aria-hidden className="register-virt-pad">
                      <td
                        colSpan={1 + (dragOn ? 1 : 0) + visibleCols.length}
                        style={{ height: padTop, padding: 0, border: 0, background: "transparent" }}
                      />
                    </tr>
                  ) : null}
                  {vItems.map((item) => {
                    const line = lines[item.index];
                    if (!line) return null;
                    const isOpening = line.kind === "opening";
                    const locked = line.recon === "reconciled";
                    const isOn = selected.has(line.id);
                    const canDrag = dragOn && line.reschedulable;
                    const isDragging =
                      dragging === line.id || isTransferMate(line, draggingSourceId);
                    return (
                      <tr
                        key={line.id}
                        ref={virtualizer.measureElement}
                        data-index={item.index}
                        data-move-row={dragOn && !isOpening ? line.id : undefined}
                        data-move-row-date={dragOn && !isOpening ? line.date : undefined}
                        data-dragging={isDragging ? "true" : undefined}
                        data-drop-place={
                          overRow === line.id && dragOn ? (overPlace ?? undefined) : undefined
                        }
                        data-opening={isOpening ? "true" : undefined}
                        data-focused={!isOpening && activeId === line.id ? "true" : undefined}
                        data-row-id={isOpening ? undefined : line.id}
                        aria-current={!isOpening && activeId === line.id ? "true" : undefined}
                        data-selected={!isOpening && isOn ? "true" : undefined}
                        className={cn(
                          "border-b border-border/70 last:border-0 touch-manipulation",
                          isDragging && "ring-1 ring-inset ring-primary opacity-60",
                          overRow === line.id && dragOn && "bg-accent/50",
                        )}
                        onClick={() => {
                          if (isOpening) return;
                          if (dragOn && dragging) return;
                          onActivate(line.id);
                          if (phone) onOpen(line);
                        }}
                        onDoubleClick={() => {
                          if (isOpening || phone) return;
                          if (dragOn && dragging) return;
                          onOpen(line);
                        }}
                        onContextMenu={(e) => openLineMenu(e, line)}
                        title={
                          isOpening
                            ? undefined
                            : phone
                              ? "Tap to open and edit"
                              : "Double-tap or double-click to open"
                        }
                      >
                        <td
                          className="col-check px-0 py-3 no-print"
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {isOpening ? (
                            <span className="inline-block size-8" />
                          ) : (
                            <ShopTick
                              checked={isOn}
                              locked={locked}
                              onChange={() => onToggle(line.id)}
                              label={`Select ${line.party}`}
                            />
                          )}
                        </td>
                        {dragOn ? (
                          <td
                            className="px-1 py-3 no-print"
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            {canDrag ? (
                              <button
                                type="button"
                                className={cn(
                                  "register-phone-grip inline-flex size-8 items-center justify-center rounded-md border border-border text-muted-foreground",
                                  isDragging && "border-primary bg-primary/10 text-foreground",
                                )}
                                aria-label="Drag to rearrange"
                                aria-pressed={isDragging}
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  onPhoneMoveGrip(line.id, e);
                                }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <DragHandle enabled className="pointer-events-none" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="register-phone-grip inline-flex size-8 items-center justify-center rounded-md border border-border/50 text-muted-foreground/50"
                                aria-label="Date locked — can't move"
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toast.error("Reconciled or locked lines can't move.");
                                }}
                              >
                                <DragHandle enabled className="pointer-events-none opacity-50" />
                              </button>
                            )}
                          </td>
                        ) : null}
                        {visibleCols.map((col) => {
                          const a = colAligns.aligns[col.id] ?? "center";
                          const interactiveCell =
                            col.id === "status" ||
                            (col.id === "bank" && !isOpening && line.reassignable);
                          return (
                            <td
                              key={col.id}
                              className={cn(
                                REGISTER_COL_CLASS[col.id],
                                "px-2 py-3 align-middle whitespace-nowrap",
                                alignClass(a),
                                (col.id === "date" ||
                                  col.id === "number" ||
                                  col.id === "type" ||
                                  col.id === "payment" ||
                                  col.id === "deposit" ||
                                  col.id === "balance") &&
                                  "tabular-nums",
                                (col.id === "payee" || col.id === "memo" || col.id === "bank") &&
                                  "min-w-[10rem] whitespace-normal break-words",
                                col.id === "date" && "text-muted-foreground",
                              )}
                              data-col={col.id}
                              data-align={a}
                              onClick={interactiveCell ? (e) => e.stopPropagation() : undefined}
                              onDoubleClick={interactiveCell ? stopOpen : undefined}
                              onPointerDown={interactiveCell ? stopOpen : undefined}
                            >
                              {col.id === "payee" ? (
                                <p className="font-medium break-words">{phoneCell(line, col.id)}</p>
                              ) : (
                                phoneCell(line, col.id)
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {padBottom > 0 ? (
                    <tr aria-hidden className="register-virt-pad">
                      <td
                        colSpan={1 + (dragOn ? 1 : 0) + visibleCols.length}
                        style={{
                          height: padBottom,
                          padding: 0,
                          border: 0,
                          background: "transparent",
                        }}
                      />
                    </tr>
                  ) : null}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border bg-muted/40 font-semibold">
                    <td className="col-check no-print" />
                    {dragOn ? <td className="no-print" /> : null}
                    {visibleCols.map((col) => {
                      const a = colAligns.aligns[col.id] ?? "center";
                      const firstPhoneLabel = visibleCols.find(
                        (c) => c.id !== "payment" && c.id !== "deposit" && c.id !== "balance",
                      )?.id;
                      if (col.id === firstPhoneLabel) {
                        return (
                          <td
                            key={col.id}
                            className={cn(REGISTER_COL_CLASS[col.id], "px-2 py-2.5", alignClass(a))}
                          >
                            Totals
                          </td>
                        );
                      }
                      if (col.id === "payment") {
                        return (
                          <td
                            key={col.id}
                            className={cn(
                              "col-money col-payment px-2 py-2.5 tabular-nums",
                              alignClass(a),
                            )}
                          >
                            <Money
                              amount={outTotal}
                              currency={currency}
                              className="text-debit"
                              copyable
                              copyLabel="total payments"
                            />
                          </td>
                        );
                      }
                      if (col.id === "deposit") {
                        return (
                          <td
                            key={col.id}
                            className={cn(
                              "col-money col-deposit px-2 py-2.5 tabular-nums",
                              alignClass(a),
                            )}
                          >
                            <Money
                              amount={inTotal}
                              currency={currency}
                              className="text-credit"
                              copyable
                              copyLabel="total deposits"
                            />
                          </td>
                        );
                      }
                      if (col.id === "balance") {
                        return (
                          <td
                            key={col.id}
                            className={cn(
                              "col-money col-balance px-2 py-2.5 tabular-nums",
                              alignClass(a),
                            )}
                          >
                            <Money
                              amount={lastBalance}
                              currency={currency}
                              copyable
                              copyLabel="ending balance"
                            />
                          </td>
                        );
                      }
                      return <td key={col.id} className={REGISTER_COL_CLASS[col.id]} />;
                    })}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        ref={kbBindContainer()}
        tabIndex={0}
        className={cn("register-phone-list outline-none", !narrow && "register-desk-grid")}
        data-layout="grid"
        onMouseDown={(e) => {
          const t = e.target as HTMLElement | null;
          if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
          (e.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
      >
        {toolbar}
        {moveHint}
        <ul className="flex flex-col">
          {padTop > 0 ? (
            <li
              aria-hidden
              className="register-virt-pad"
              style={{
                height: padTop,
                margin: 0,
                padding: 0,
                border: 0,
                overflow: "hidden",
                listStyle: "none",
                background: "transparent",
              }}
            />
          ) : null}
          {vItems.map((item) => {
            const line = lines[item.index];
            if (!line) return null;
            const isOpening = line.kind === "opening";
            const locked = line.recon === "reconciled";
            const isOn = selected.has(line.id);
            const bank = banks.find((b) => b.id === line.bankId);
            const canDrag = dragOn && line.reschedulable;
            const isDragging = dragging === line.id || isTransferMate(line, draggingSourceId);
            return (
              <li key={line.id} ref={virtualizer.measureElement} data-index={item.index}>
                <div
                  role="button"
                  tabIndex={isOpening ? undefined : 0}
                  data-move-row={dragOn && !isOpening ? line.id : undefined}
                  data-move-row-date={dragOn && !isOpening ? line.date : undefined}
                  data-dragging={isDragging ? "true" : undefined}
                  data-drop-place={
                    overRow === line.id && dragOn ? (overPlace ?? undefined) : undefined
                  }
                  data-opening={isOpening ? "true" : undefined}
                  data-focused={!isOpening && activeId === line.id ? "true" : undefined}
                  data-row-id={isOpening ? undefined : line.id}
                  aria-current={!isOpening && activeId === line.id ? "true" : undefined}
                  data-selected={!isOpening && isOn ? "true" : undefined}
                  className={cn(
                    "register-phone-card rounded-2xl border border-border/40 bg-card touch-manipulation shadow-none",
                    isDragging && "ring-2 ring-primary opacity-60",
                    overRow === line.id && dragOn && "bg-accent/50",
                  )}
                  onClick={() => {
                    if (isOpening) return;
                    if (dragOn && dragging) return;
                    onActivate(line.id);
                    if (phone) onOpen(line);
                  }}
                  onDoubleClick={() => {
                    if (isOpening || phone) return;
                    if (dragOn && dragging) return;
                    onOpen(line);
                  }}
                  onContextMenu={(e) => openLineMenu(e, line)}
                  title={
                    isOpening ? undefined : phone ? "Tap to open and edit" : "Double-click to open"
                  }
                  onKeyDown={(e) => {
                    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && !isOpening) {
                      e.preventDefault();
                      moveLineStep(line, e.key === "ArrowUp" ? -1 : 1);
                      return;
                    }
                    if (e.key === "Enter" && !isOpening) {
                      onActivate(line.id);
                      onOpen(line);
                    }
                  }}
                >
                  <div className="flex items-start gap-2">
                    <div
                      className="flex shrink-0 flex-col items-center gap-1 pt-0.5"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {isOpening ? (
                        <span className="inline-block size-10" />
                      ) : (
                        <ShopTick
                          checked={isOn}
                          locked={locked}
                          onChange={() => onToggle(line.id)}
                          label={`Select ${line.party}`}
                        />
                      )}
                      {dragOn && !isOpening ? (
                        canDrag ? (
                          <button
                            type="button"
                            className={cn(
                              "register-phone-grip inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground",
                              isDragging && "border-primary bg-primary/10 text-foreground",
                            )}
                            aria-label="Drag to rearrange"
                            aria-pressed={isDragging}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              onPhoneMoveGrip(line.id, e);
                            }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <DragHandle enabled className="pointer-events-none" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="register-phone-grip inline-flex size-9 items-center justify-center rounded-lg border border-border/50 text-muted-foreground/50"
                            aria-label="Date locked — can't move"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              toast.error("Reconciled or locked lines can't move.");
                            }}
                          >
                            <DragHandle enabled className="pointer-events-none opacity-50" />
                          </button>
                        )
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        {cols.payee ? (
                          <p className="phone-card-party min-w-0 break-words font-medium">
                            {line.party || (isOpening ? "Opening balance" : "—")}
                          </p>
                        ) : (
                          <span />
                        )}
                        <div className="flex shrink-0 items-center gap-1">
                          {cols.date ? (
                            <p className="phone-card-date shrink-0 text-muted-foreground tabular-nums">
                              {isOpening && !line.date ? "Opening" : formatRegisterDate(line.date)}
                            </p>
                          ) : null}
                          {!isOpening ? (
                            <CardMoreButton
                              onMenu={(e) => openLineMenu(e, line)}
                              label={`Actions for ${line.party || "entry"}`}
                            />
                          ) : null}
                        </div>
                      </div>
                      {cols.type || cols.number || cols.bank ? (
                        <p className="phone-card-meta mt-1 break-words text-muted-foreground">
                          {cols.type ? <span>{cashLineTypeLabel(line)}</span> : null}
                          {cols.number && line.number ? (
                            <span>
                              {cols.type ? " · " : ""}
                              {line.number}
                            </span>
                          ) : null}
                          {cols.bank && bank ? (
                            <span>
                              {cols.type || (cols.number && line.number) ? " · " : ""}
                              {bank.nickname}
                            </span>
                          ) : null}
                        </p>
                      ) : null}
                      {cols.memo ? (
                        <div className="phone-card-memo mt-1.5">
                          <p className="phone-card-label text-muted-foreground">Memo</p>
                          <p className="break-words text-muted-foreground/90">
                            {line.memo?.trim() ? line.memo : "—"}
                          </p>
                        </div>
                      ) : null}
                      {cols.payment || cols.deposit || cols.balance ? (
                        <div
                          className={cn(
                            "phone-card-money mt-2 grid gap-2 tabular-nums",
                            [cols.payment, cols.deposit, cols.balance].filter(Boolean).length === 1
                              ? "grid-cols-1"
                              : [cols.payment, cols.deposit, cols.balance].filter(Boolean)
                                    .length === 2
                                ? "grid-cols-2"
                                : "grid-cols-3",
                          )}
                        >
                          {cols.payment ? (
                            <div>
                              <p className="phone-card-label text-muted-foreground">Out</p>
                              {line.payment ? (
                                <Money
                                  amount={line.payment}
                                  currency={currency}
                                  className="text-debit"
                                />
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </div>
                          ) : null}
                          {cols.deposit ? (
                            <div>
                              <p className="phone-card-label text-muted-foreground">In</p>
                              {line.deposit ? (
                                <Money
                                  amount={line.deposit}
                                  currency={currency}
                                  className="text-credit"
                                />
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </div>
                          ) : null}
                          {cols.balance ? (
                            <div className="text-right">
                              <p className="phone-card-label text-muted-foreground">Balance</p>
                              <Money
                                amount={line.balance}
                                currency={currency}
                                className="font-medium"
                              />
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                      {!isOpening && (cols.status || line.reassignable) ? (
                        <div
                          className="mt-2 flex flex-wrap items-center gap-2"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {cols.status ? (
                            <LineStatusControl
                              line={line}
                              onCycleRecon={onCycleRecon}
                              onSetCheckStatus={onSetCheckStatus}
                              onReceiptAction={onReceiptAction}
                              className="phone-card-chip inline-flex h-8 min-h-8 items-center gap-1 rounded-lg border border-border px-2"
                            />
                          ) : null}
                          {line.reassignable ? (
                            <Select value={line.bankId} onValueChange={(v) => onSwap(line, v)}>
                              <SelectTrigger
                                className="h-8 min-h-8 w-auto max-w-[9rem] border-border bg-transparent phone-card-chip px-2 shadow-none"
                                aria-label={`Bank for ${line.party}`}
                              >
                                <SelectValue placeholder="Bank" />
                              </SelectTrigger>
                              <SelectContent>
                                {banks
                                  .filter((b) => !b.archived)
                                  .map((b) => (
                                    <SelectItem key={b.id} value={b.id}>
                                      {b.nickname}
                                    </SelectItem>
                                  ))}
                              </SelectContent>
                            </Select>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
          {padBottom > 0 ? (
            <li
              aria-hidden
              className="register-virt-pad"
              style={{
                height: padBottom,
                margin: 0,
                padding: 0,
                border: 0,
                overflow: "hidden",
                listStyle: "none",
                background: "transparent",
              }}
            />
          ) : null}
        </ul>
      </div>
    );
  }

  return (
    <div className="register-card list-card">
      <div
        ref={kbBindContainer(wrapRef)}
        tabIndex={0}
        className={cn(
          "list-grid register-matrix min-w-0 outline-none",
          hidden.map((col) => `hide-${col.id}`),
        )}
        style={{
          ["--reg-align-date" as string]: colAligns.aligns.date ?? "center",
          ["--reg-align-type" as string]: colAligns.aligns.type ?? "center",
          ["--reg-align-number" as string]: colAligns.aligns.number ?? "center",
          ["--reg-align-payee" as string]: colAligns.aligns.payee ?? "center",
          ["--reg-align-memo" as string]: colAligns.aligns.memo ?? "center",
          ["--reg-align-bank" as string]: colAligns.aligns.bank ?? "center",
          ["--reg-align-payment" as string]: colAligns.aligns.payment ?? "center",
          ["--reg-align-deposit" as string]: colAligns.aligns.deposit ?? "center",
          ["--reg-align-balance" as string]: colAligns.aligns.balance ?? "center",
          ["--reg-align-status" as string]: colAligns.aligns.status ?? "center",
        }}
        {...Object.fromEntries(hidden.map((col) => [`data-hide-${col.id}`, "true"]))}
        onMouseDown={(e) => {
          const t = e.target as HTMLElement | null;
          if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
          (e.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
      >
        <table style={{ width: `max(100%, ${tableWidth}px)`, minWidth: "100%" }}>
          <colgroup>
            <col className="col-check no-print" style={{ width: colWidths.check }} />
            {REGISTER_COLS.map((col) => (
              <col
                key={col.id}
                className={REGISTER_COL_CLASS[col.id]}
                style={{
                  width: !cols[col.id] ? 0 : colWidths[col.id],
                  minWidth: !cols[col.id] ? 0 : colWidths[col.id],
                }}
              />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                className="col-check no-print relative"
                style={{ width: colWidths.check, minWidth: colWidths.check }}
                onClick={stopOpen}
                onDoubleClick={stopOpen}
                onPointerDown={stopOpen}
                onMouseDown={stopOpen}
              >
                <span className="register-check-cell">
                  <ShopTick
                    checked={allOn}
                    indeterminate={someOn}
                    locked={!hasSelectable}
                    onLockedClick={() =>
                      toast.error("On a finished statement. Undo that rec to change this line.")
                    }
                    onChange={(on) => onToggleAll(on)}
                    label="Select all"
                  />
                </span>
                <ColResize
                  width={colWidths.check}
                  onWidth={(n) => onColWidth("check", n)}
                  onFit={() => {
                    const tableEl = wrapRef.current?.querySelector("table");
                    if (!tableEl) return;
                    onColWidth(
                      "check",
                      fitColumnWidth({
                        table: tableEl,
                        selector: "td.col-check",
                        header: " ",
                        min: 36,
                        max: 88,
                      }),
                    );
                  }}
                />
              </th>
              <SortHeader
                label="Date"
                column="date"
                align={colAligns.aligns.date ?? "center"}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-date"
                {...resizeProps("date")}
                onAlign={(a) => colAligns.setAlign("date", a)}
              />
              <SortHeader
                label="Type"
                column="type"
                align={colAligns.aligns.type ?? "center"}
                onAlign={(a) => colAligns.setAlign("type", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-type"
                {...resizeProps("type")}
              />
              <SortHeader
                label="No."
                column="number"
                align={colAligns.aligns.number ?? "center"}
                onAlign={(a) => colAligns.setAlign("number", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-num"
                {...resizeProps("number")}
              />
              <SortHeader
                label="Payee"
                column="payee"
                align={colAligns.aligns.payee ?? "center"}
                onAlign={(a) => colAligns.setAlign("payee", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-payee"
                {...resizeProps("payee")}
              />
              <SortHeader
                label="Memo"
                column="memo"
                align={colAligns.aligns.memo ?? "center"}
                onAlign={(a) => colAligns.setAlign("memo", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-memo"
                {...resizeProps("memo")}
              />
              <SortHeader
                label="Bank"
                column="bank"
                align={colAligns.aligns.bank ?? "center"}
                onAlign={(a) => colAligns.setAlign("bank", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-bank"
                {...resizeProps("bank")}
              />
              <SortHeader
                label="Payment"
                column="payment"
                align={colAligns.aligns.payment ?? "center"}
                onAlign={(a) => colAligns.setAlign("payment", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-money col-payment"
                {...resizeProps("payment")}
              />
              <SortHeader
                label="Deposit"
                column="deposit"
                align={colAligns.aligns.deposit ?? "center"}
                onAlign={(a) => colAligns.setAlign("deposit", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-money col-deposit"
                {...resizeProps("deposit")}
              />
              <SortHeader
                label="Balance"
                column="balance"
                align={colAligns.aligns.balance ?? "center"}
                onAlign={(a) => colAligns.setAlign("balance", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-money col-balance"
                {...resizeProps("balance")}
              />
              <SortHeader
                label="Status"
                column="status"
                sortable={false}
                align={colAligns.aligns.status ?? "center"}
                onAlign={(a) => colAligns.setAlign("status", a)}
                sortKey={sortKey}
                dir={sortDir}
                onToggle={requestSort}
                className="col-status"
                {...resizeProps("status")}
              />
            </tr>
          </thead>
          <tbody>
            {padTop > 0 ? (
              <tr aria-hidden className="register-virt-pad">
                <td
                  colSpan={11}
                  style={{ height: padTop, padding: 0, border: 0, background: "transparent" }}
                />
              </tr>
            ) : null}
            {vItems.map((item) => {
              const line = lines[item.index];
              if (!line) return null;
              return (
                <RegisterRow
                  key={line.id}
                  index={item.index}
                  line={line}
                  currency={currency}
                  banks={banks}
                  isOn={selected.has(line.id)}
                  isActive={activeId === line.id}
                  dragOn={dragOn}
                  dragging={dragging === line.id || isTransferMate(line, draggingSourceId)}
                  over={overRow === line.id}
                  overPlace={overRow === line.id ? overPlace : null}
                  measureRef={virtualizer.measureElement}
                  onToggle={onToggle}
                  onOpen={onOpen}
                  onActivate={onActivate}
                  onCycleRecon={onCycleRecon}
                  onSetCheckStatus={onSetCheckStatus}
                  onReceiptAction={onReceiptAction}
                  onSwap={onSwap}
                  onContextMenu={openLineMenu}
                  onMoveStep={moveLineStep}
                  onPhoneMoveGrip={onPhoneMoveGrip}
                />
              );
            })}
            {padBottom > 0 ? (
              <tr aria-hidden className="register-virt-pad">
                <td
                  colSpan={11}
                  style={{ height: padBottom, padding: 0, border: 0, background: "transparent" }}
                />
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr>
              <td className="col-check no-print" />
              {REGISTER_COLS.map((col) => {
                if (!cols[col.id])
                  return <td key={col.id} className={REGISTER_COL_CLASS[col.id]} />;
                if (col.id === firstLabel)
                  return (
                    <td key={col.id} className={`${REGISTER_COL_CLASS[col.id]} font-medium`}>
                      Totals
                    </td>
                  );
                if (col.id === "payment")
                  return (
                    <td key={col.id} className="col-money col-payment">
                      <Money
                        amount={outTotal}
                        currency={currency}
                        className="text-debit"
                        copyable
                        copyLabel="total payments"
                      />
                    </td>
                  );
                if (col.id === "deposit")
                  return (
                    <td key={col.id} className="col-money col-deposit">
                      <Money
                        amount={inTotal}
                        currency={currency}
                        className="text-credit"
                        copyable
                        copyLabel="total deposits"
                      />
                    </td>
                  );
                if (col.id === "balance")
                  return (
                    <td key={col.id} className="col-money col-balance">
                      <Money
                        amount={lastBalance}
                        currency={currency}
                        copyable
                        copyLabel="ending balance"
                      />
                    </td>
                  );
                return <td key={col.id} className={REGISTER_COL_CLASS[col.id]} />;
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function sameLine(a: BalancedCashLine, b: BalancedCashLine) {
  return (
    a.id === b.id &&
    a.date === b.date &&
    a.kind === b.kind &&
    a.number === b.number &&
    a.party === b.party &&
    a.memo === b.memo &&
    a.bankId === b.bankId &&
    a.payment === b.payment &&
    a.deposit === b.deposit &&
    a.balance === b.balance &&
    a.status === b.status &&
    a.recon === b.recon &&
    a.method === b.method &&
    a.reassignable === b.reassignable &&
    a.reschedulable === b.reschedulable
  );
}

function sameBanks(a: BankLite[], b: BankLite[]) {
  return (
    a.length === b.length &&
    a.every((bank, i) => bank.id === b[i]?.id && bank.nickname === b[i]?.nickname)
  );
}

const RegisterRow = memo(
  function RegisterRow({
    index,
    line,
    currency,
    banks,
    isOn,
    isActive,
    dragOn,
    dragging,
    over,
    overPlace,
    measureRef,
    onToggle,
    onOpen,
    onActivate,
    onCycleRecon,
    onSetCheckStatus,
    onReceiptAction,
    onSwap,
    onContextMenu,
    onMoveStep,
    onPhoneMoveGrip,
  }: {
    index: number;
    line: BalancedCashLine;
    currency: string;
    banks: BankLite[];
    isOn: boolean;
    isActive: boolean;
    dragOn: boolean;
    dragging: boolean;
    over: boolean;
    overPlace: ArrangePlace | null;
    measureRef: (node: Element | null) => void;
    onToggle: (id: string) => void;
    onOpen: (line: CashLine) => void;
    onActivate: (id: string) => void;
    onCycleRecon: (line: CashLine) => void;
    onSetCheckStatus: (line: CashLine, status: CheckStatus) => void;
    onReceiptAction: (line: CashLine, action: ReceiptStatusAction) => void;
    onSwap: (line: CashLine, bankId: string) => void;
    onContextMenu: (e: React.MouseEvent, line: BalancedCashLine) => void;
    onMoveStep: (line: BalancedCashLine, dir: -1 | 1) => void;
    onPhoneMoveGrip: (lineId: string, e: ReactPointerEvent) => void;
  }) {
    const bank = banks.find((b) => b.id === line.bankId);
    const isOpening = line.kind === "opening";
    const canDrag = dragOn && line.reschedulable;
    const locked = line.recon === "reconciled";
    return (
      <tr
        ref={measureRef}
        data-index={index}
        data-open={isOpening ? undefined : "true"}
        data-opening={isOpening ? "true" : undefined}
        data-selected={!isOpening && isOn ? "true" : undefined}
        data-active={!isOpening && isActive ? "true" : undefined}
        data-focused={!isOpening && isActive ? "true" : undefined}
        data-row-id={isOpening ? undefined : line.id}
        aria-current={!isOpening && isActive ? "true" : undefined}
        data-dragging={dragging ? "true" : undefined}
        data-drop={over ? "true" : undefined}
        data-drop-place={over && overPlace ? overPlace : undefined}
        data-move-row={dragOn && !isOpening ? line.id : undefined}
        data-move-row-date={dragOn && !isOpening ? line.date : undefined}
        tabIndex={isOpening ? undefined : 0}
        title={isOpening ? undefined : "Double-tap or double-click to open"}
        onClick={() => {
          if (!isOpening) onActivate(line.id);
        }}
        onDoubleClick={() => onOpen(line)}
        onContextMenu={(e) => onContextMenu(e, line)}
        onKeyDown={(e) => {
          if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && !isOpening) {
            e.preventDefault();
            onMoveStep(line, e.key === "ArrowUp" ? -1 : 1);
            return;
          }
          if (e.key === "Enter" && e.currentTarget === e.target) onOpen(line);
        }}
      >
        <td
          className="col-check no-print"
          onClick={stopOpen}
          onDoubleClick={stopOpen}
          onPointerDown={stopOpen}
        >
          {isOpening ? null : (
            <span className="register-check-cell">
              <ShopTick
                checked={isOn}
                locked={locked}
                onChange={() => onToggle(line.id)}
                label={`Select ${line.party}`}
              />
            </span>
          )}
        </td>
        <td
          className="col-date"
          onClick={dragOn ? stopOpen : undefined}
          onDoubleClick={dragOn ? stopOpen : undefined}
          onPointerDown={dragOn ? stopOpen : undefined}
        >
          <span className="inline-flex items-center gap-1">
            {dragOn && !isOpening ? (
              canDrag ? (
                <button
                  type="button"
                  className={
                    "register-phone-grip register-desk-grip no-print inline-flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground " +
                    (dragging ? "border-primary bg-primary/10 text-foreground" : "")
                  }
                  aria-label="Drag to rearrange"
                  aria-pressed={dragging}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onPhoneMoveGrip(line.id, e);
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <DragHandle enabled className="pointer-events-none" />
                </button>
              ) : (
                <button
                  type="button"
                  className="register-phone-grip register-desk-grip no-print inline-flex size-7 items-center justify-center rounded-md border border-border/50 text-muted-foreground/50"
                  aria-label="Date locked — can't move"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    toast.error("Reconciled or locked lines can't move.");
                  }}
                >
                  <DragHandle enabled className="pointer-events-none opacity-50" />
                </button>
              )
            ) : null}
            {isOpening && !line.date ? "Opening" : formatRegisterDate(line.date)}
          </span>
        </td>
        <td className="col-type">{cashLineTypeLabel(line)}</td>
        <td className="col-num">{line.number || "—"}</td>
        <td className="col-payee">
          <span className="font-medium">{line.party}</span>
        </td>
        <td className="col-memo">{line.memo}</td>
        <td
          className="col-bank"
          onClick={stopOpen}
          onDoubleClick={stopOpen}
          onPointerDown={stopOpen}
        >
          {isOpening || !line.reassignable ? (
            <span>{bank?.nickname ?? "—"}</span>
          ) : (
            <>
              <span className="print-only">{bank?.nickname ?? "—"}</span>
              <Select value={line.bankId} onValueChange={(v) => onSwap(line, v)}>
                <SelectTrigger
                  className="register-bank-select no-print inline-flex h-auto min-h-0 w-auto whitespace-nowrap border-0 bg-transparent px-1 text-[length:1em] shadow-none"
                  aria-label={`Bank for ${line.party}`}
                >
                  <SelectValue placeholder="Bank" />
                </SelectTrigger>
                <SelectContent>
                  {banks
                    .filter((b) => !b.archived)
                    .map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.nickname}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </>
          )}
        </td>
        <td className="col-money col-payment">
          {line.payment ? (
            <Money amount={line.payment} currency={currency} className="text-debit" />
          ) : null}
        </td>
        <td className="col-money col-deposit">
          {line.deposit ? (
            <Money amount={line.deposit} currency={currency} className="text-credit" />
          ) : null}
        </td>
        <td className="col-money col-balance">
          <Money amount={line.balance} currency={currency} />
        </td>
        <td className="col-status" onClick={(e) => e.stopPropagation()} onDoubleClick={stopOpen}>
          <LineStatusControl
            line={line}
            onCycleRecon={onCycleRecon}
            onSetCheckStatus={onSetCheckStatus}
            onReceiptAction={onReceiptAction}
            className="inline-flex items-center justify-center rounded-lg border border-transparent px-1 py-0.5 hover:border-border"
          />
        </td>
      </tr>
    );
  },
  (prev, next) =>
    prev.index === next.index &&
    prev.isOn === next.isOn &&
    prev.isActive === next.isActive &&
    prev.dragOn === next.dragOn &&
    prev.dragging === next.dragging &&
    prev.over === next.over &&
    prev.overPlace === next.overPlace &&
    prev.currency === next.currency &&
    prev.onToggle === next.onToggle &&
    prev.onOpen === next.onOpen &&
    prev.onActivate === next.onActivate &&
    prev.onCycleRecon === next.onCycleRecon &&
    prev.onSetCheckStatus === next.onSetCheckStatus &&
    prev.onReceiptAction === next.onReceiptAction &&
    prev.onSwap === next.onSwap &&
    prev.onContextMenu === next.onContextMenu &&
    prev.onMoveStep === next.onMoveStep &&
    prev.onPhoneMoveGrip === next.onPhoneMoveGrip &&
    prev.measureRef === next.measureRef &&
    sameBanks(prev.banks, next.banks) &&
    sameLine(prev.line, next.line),
);

function LineStatus({ line }: { line: BalancedCashLine }) {
  if (line.kind === "opening") return null;
  if (line.kind === "check") {
    if (line.recon === "reconciled") return <ReconBadge recon="reconciled" />;
    if (
      line.status === "pending" ||
      line.status === "cleared" ||
      line.status === "voided" ||
      line.status === "bounced"
    ) {
      return <CheckBadge status={line.status} />;
    }
  }
  if ((line.kind === "receipt" || line.kind === "payment") && line.status === "void") {
    return <ReceiptBadge status="void" />;
  }
  if (line.recon) return <ReconBadge recon={line.recon} />;
  return null;
}

function LineStatusControl({
  line,
  onCycleRecon,
  onSetCheckStatus,
  onReceiptAction,
  className,
}: {
  line: BalancedCashLine;
  onCycleRecon: (line: CashLine) => void;
  onSetCheckStatus: (line: CashLine, status: CheckStatus) => void;
  onReceiptAction: (line: CashLine, action: ReceiptStatusAction) => void;
  className?: string;
}) {
  if (line.kind === "opening") return null;
  if (line.kind === "check") {
    return (
      <CheckStatusControl
        status={line.status as CheckStatus}
        recon={line.recon}
        onSetStatus={(next) => onSetCheckStatus(line, next)}
        className={className}
      />
    );
  }
  if (line.kind === "receipt" || line.kind === "payment") {
    return (
      <ReceiptStatusControl
        status={(line.status === "void" ? "void" : "posted") as ReceiptStatus}
        recon={line.recon}
        kind={line.kind === "payment" ? "payment" : "cash-sale"}
        method={line.method}
        onAction={(next) => onReceiptAction(line, next)}
        className={className}
      />
    );
  }
  if (line.recon === "reconciled") {
    return <ReconBadge recon="reconciled" />;
  }
  return (
    <button
      type="button"
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        onCycleRecon(line);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label={line.recon === "cleared" ? "Cleared" : "Pending"}
    >
      <LineStatus line={line} />
    </button>
  );
}
