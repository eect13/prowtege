import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  memo,
  type Ref,
  type RefObject,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Printer,
  Square,
} from "lucide-react";
import { toast } from "sonner";
import { openPostDialog } from "@/components/register-post";
import { AppShell } from "@/components/app-shell";
import { CardMoreButton } from "@/components/card-actions";
import { copyMoneyEntries, copyText, useContextMenu } from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { CsvButton } from "@/components/export-menu";
import { DateInput } from "@/components/date-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue } from "@/components/list-filters";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { Field } from "@/components/field";
import { Money } from "@/components/money";
import { ReconPrint } from "@/components/period-print";
import { requestPrint, usePrintPreviewOpen } from "@/components/print-preview";
import { useReportViewCount, useSyncBusyStatus } from "@/components/status-bar";
import { ShopTick } from "@/components/shop-tick";
import { ListViewMenu } from "@/components/list-view-menu";
import {
  RECONCILE_PHONE_LAYOUT_KEY,
  readPhoneLayout,
  writePhoneLayout,
  type PhoneLayout,
  isPhoneUi,
  useNarrowUi,
  usePhoneUi,
} from "@/lib/phone-layout";
import { SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollableTabStrip } from "@/components/ui/tabs";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  addDaysIso,
  formatDate,
  formatMoney,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import {
  explainedDifference,
  isReconAdj,
  namedFromCash,
  namedReconLines,
  reconDifference,
  reconExplain,
  reconcileSnapshot,
  unclearedAge,
} from "@/lib/finance/reconcile";
import { cashLineTypeLabel, type CashLine } from "@/lib/finance/register";
import { openProps, openTxn } from "@/lib/finance/open-record";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import {
  cardEstimateSize,
  listRowEstimateSize,
  observeNonZeroElementRect,
} from "@/components/use-list-virtualizer";
import { cn } from "@/lib/utils";
import {
  getWorkspaceScrollElement,
  listScrollElement,
  listScrollMargin,
} from "@/lib/workspace-scroll";

export const Route = createFileRoute("/reconcile")({
  validateSearch: (search: Record<string, unknown>): { bank?: string } => ({
    bank: typeof search.bank === "string" && search.bank ? search.bank : undefined,
  }),
  component: ReconcilePage,
});

const CHECK_COL = 44;
const RECON_COLS = {
  date: 118,
  type: 120,
  payee: 240,
  payment: 128,
  deposit: 128,
} as const;
const RECON_CHIPS = [
  { id: "date", label: "Date" },
  { id: "type", label: "Type" },
  { id: "payee", label: "Payee" },
  { id: "payment", label: "Payment" },
  { id: "deposit", label: "Deposit" },
] as const;
const RECON_VIS_IDS = RECON_CHIPS.map((c) => c.id);

function reconDefaultCols() {
  if (isPhoneUi()) {
    return { check: CHECK_COL, date: 96, type: 72, payee: 160, payment: 86, deposit: 86 };
  }
  return { check: CHECK_COL, ...RECON_COLS };
}

function lineKey(line: CashLine) {
  return line.id;
}

function openKindFor(line: CashLine): "check" | "receipt" | "bill" | "journal" {
  if (line.kind === "check") return "check";
  if (line.kind === "receipt" || line.kind === "payment") return "receipt";
  if (line.kind === "bill-payment") return "bill";
  return "journal";
}

function openIdFor(line: CashLine, billByPayment: Map<string, string>) {
  if (line.kind === "bill-payment") return billByPayment.get(line.sourceId) ?? line.sourceId;
  return line.sourceId;
}

function ReconcilePage() {
  const data = useFinanceData();
  const activeCompanyId = useFinanceStore((s) => s.activeCompanyId);
  const navigate = useNavigate();
  const routeSearch = Route.useSearch();
  const finishRecon = useFinanceStore((s) => s.finishRecon);
  const finishReconWithAdjustments = useFinanceStore((s) => s.finishReconWithAdjustments);
  const undoLastRecon = useFinanceStore((s) => s.undoLastRecon);
  const postReconAdjustment = useFinanceStore((s) => s.postReconAdjustment);
  const postReconDiscrepancy = useFinanceStore((s) => s.postReconDiscrepancy);
  const live = useMemo(() => data.banks.filter((b) => !b.archived), [data.banks]);
  const liveRef = useRef(live);
  liveRef.current = live;
  const [bankId, setBankId] = useState(() => routeSearch.bank || live[0]?.id || "");
  const [statementDate, setStatementDate] = useState(() => todayIso());
  const [ending, setEnding] = useState("");
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [reconPending, startReconTransition] = useTransition();
  useSyncBusyStatus(reconPending, "Loading reconciliation…");
  const printOpen = usePrintPreviewOpen();

  // Reset reconciliation session only when switching companies, never when data.banks
  // gets a fresh array reference (e.g. posting a fee/interest, editing a bank, or undo).
  const prevCompanyRef = useRef(activeCompanyId);
  useEffect(() => {
    if (prevCompanyRef.current === activeCompanyId) return;
    prevCompanyRef.current = activeCompanyId;
    const banksNow = liveRef.current;
    setTicked(new Set());
    setEnding("");
    setFee("");
    setInterest("");
    setAdjustConfirm(null);
    setBankId(
      routeSearch.bank && banksNow.some((b) => b.id === routeSearch.bank)
        ? routeSearch.bank
        : (banksNow[0]?.id ?? ""),
    );
  }, [activeCompanyId, routeSearch.bank]);

  useEffect(() => {
    if (!routeSearch.bank) return;
    if (!liveRef.current.some((b) => b.id === routeSearch.bank)) return;
    startReconTransition(() => {
      setBankId((prev) => {
        if (prev === routeSearch.bank) return prev;
        setTicked(new Set());
        setEnding("");
        return routeSearch.bank!;
      });
    });
  }, [routeSearch.bank]);

  // If the selected bank is archived or deleted, fall back to the first live bank.
  useEffect(() => {
    if (!bankId && live.length > 0) {
      setBankId(live[0].id);
      return;
    }
    if (bankId && !live.some((b) => b.id === bankId)) {
      setBankId(live[0]?.id ?? "");
      setTicked(new Set());
      setEnding("");
    }
  }, [bankId, live]);
  const [typeFilter, setTypeFilter] = useState<"all" | "in" | "out">("all");
  const narrow = useNarrowUi();
  const [phoneLayout, setPhoneLayout] = useState<PhoneLayout>(() =>
    readPhoneLayout(RECONCILE_PHONE_LAYOUT_KEY),
  );
  const fontSize = data.settings.registerFontSize ?? 12;
  const [fee, setFee] = useState("");
  const [interest, setInterest] = useState("");
  const [showFeeInterest, setShowFeeInterest] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [resolvingDrift, setResolvingDrift] = useState(false);
  const [dateBlockedOpen, setDateBlockedOpen] = useState(false);
  const [adjustConfirm, setAdjustConfirm] = useState<{
    statementEnding: number;
    effectiveDiff: number;
    drift: number;
  } | null>(null);
  const [printLast, setPrintLast] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const defaultReconCols = useMemo(() => reconDefaultCols(), []);
  const cols = useColWidths("prowtege-recon-cols-v3", defaultReconCols, { min: 36 });
  const vis = useColVisible("prowtege-recon-vis", RECON_VIS_IDS);
  const colAligns = useColAligns(
    "prowtege-recon-col-aligns",
    Object.keys(RECON_COLS) as Array<keyof typeof RECON_COLS>,
  );

  const bank = data.banks.find((b) => b.id === bankId) ?? live[0];
  const effectiveBankId = bank?.id ?? "";

  const snap = useMemo(
    () => reconcileSnapshot(data, effectiveBankId, statementDate),
    [data, effectiveBankId, statementDate],
  );
  const beginning = snap.beginning;
  const allUncleared = snap.uncleared;
  const book = snap.book;
  const prior = snap.last;
  const latest = snap.latest;
  const packedAnchorDate = snap.packedAnchorDate;
  const closedThrough = (data.settings.closedThrough ?? "").trim();
  const closedBlocked = Boolean(
    closedThrough &&
    statementDate <= closedThrough &&
    data.settings.allowEditClosedPeriods !== true,
  );
  const alreadyReconciledDate = Boolean(latest && latest.statementDate >= statementDate);

  const uncleared = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return allUncleared.filter((line) => {
      if (typeFilter === "in" && !line.deposit) return false;
      if (typeFilter === "out" && !line.payment) return false;
      if (!q) return true;
      return [line.party, line.number, cashLineTypeLabel(line), line.memo]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [allUncleared, deferredQuery, typeFilter]);
  const getters = useMemo(
    () => ({
      date: (l: CashLine) => l.date,
      type: (l: CashLine) => cashLineTypeLabel(l),
      payee: (l: CashLine) => l.party,
      payment: (l: CashLine) => l.payment,
      deposit: (l: CashLine) => l.deposit,
      amount: (l: CashLine) => l.payment || l.deposit,
    }),
    [],
  );
  const sort = useEntrySort(uncleared, "date", getters, "asc", true);
  useReportViewCount("uncleared items", sort.sorted.length);
  const billByPayment = useMemo(() => {
    const map = new Map<string, string>();
    for (const bill of data.bills) {
      for (const pay of bill.payments) map.set(pay.id, bill.id);
    }
    return map;
  }, [data.bills]);
  const selected = useMemo(
    () => allUncleared.filter((line) => ticked.has(lineKey(line))),
    [allUncleared, ticked],
  );
  const registerCleared = useMemo(
    () => allUncleared.filter((line) => line.recon === "cleared"),
    [allUncleared],
  );
  const untickedRegisterCleared = useMemo(
    () => registerCleared.filter((line) => !ticked.has(lineKey(line))),
    [registerCleared, ticked],
  );
  const parsedEnding = useMemo(
    () => parseStrictAmountCents(ending, { allowZero: true, allowNegative: true }),
    [ending],
  );
  const hasValidEnding = parsedEnding.ok;
  const statementEnding = parsedEnding.ok ? parsedEnding.cents : 0;
  const { clearedIn, clearedOut } = useMemo(() => {
    let inn = 0;
    let out = 0;
    for (const line of selected) {
      inn += line.deposit;
      out += line.payment;
    }
    return { clearedIn: inn, clearedOut: out };
  }, [selected]);
  const clearedEnding = beginning + clearedIn - clearedOut;
  const explain = useMemo(
    () => reconExplain(allUncleared, ticked, lineKey),
    [allUncleared, ticked],
  );
  const ages = useMemo(
    () => unclearedAge([...explain.outstanding, ...explain.inTransit], statementDate),
    [explain.outstanding, explain.inTransit, statementDate],
  );
  const drift = snap.drift;
  const hiddenByFilter = allUncleared.length - uncleared.length;
  const nextOpenDate = useMemo(() => {
    const candidates: string[] = [];
    if (alreadyReconciledDate && latest) candidates.push(addDaysIso(latest.statementDate, 1));
    if (closedBlocked && closedThrough) candidates.push(addDaysIso(closedThrough, 1));
    candidates.sort();
    return candidates.at(-1) || todayIso();
  }, [alreadyReconciledDate, latest, closedBlocked, closedThrough]);
  const allOn = uncleared.length > 0 && uncleared.every((l) => ticked.has(lineKey(l)));
  const someOn = !allOn && uncleared.some((l) => ticked.has(lineKey(l)));

  function toggle(line: CashLine, on?: boolean) {
    const key = lineKey(line);
    setTicked((prev) => {
      const next = new Set(prev);
      const should = on ?? !next.has(key);
      if (should) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  const sortedIds = useMemo(() => sort.sorted.map((l) => l.id), [sort.sorted]);
  const pointer = useTableKeyboardFocus({
    ids: sortedIds,
    onOpen: (id) => {
      const line = sort.sorted.find((l) => l.id === id);
      if (!line) return;
      openTxn(openKindFor(line), openIdFor(line, billByPayment));
    },
    onToggle: (id) => {
      const line = sort.sorted.find((l) => l.id === id);
      if (line) toggle(line, !ticked.has(lineKey(line)));
    },
  });

  /** Merge with existing ticks so a type/search filter does not wipe or orphan other ticks. */
  function toggleAll(on: boolean) {
    const keys = uncleared.map(lineKey);
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) {
        for (const k of keys) next.add(k);
      } else {
        for (const k of keys) next.delete(k);
      }
      return next;
    });
    if (keys.length === 0) return;
    if (on) toast.success(keys.length === 1 ? "1 ticked." : `${keys.length} ticked.`);
    else toast.success(keys.length === 1 ? "1 unticked." : `${keys.length} unticked.`);
  }

  function fit(id: "check" | keyof typeof RECON_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    const selector = id === "check" ? "td.col-check" : `td[data-col="${id}"]`;
    cols.setWidth(
      id,
      fitColumnWidth({
        table,
        selector,
        header: label,
        min: id === "check" ? 36 : 56,
        max: id === "check" ? 88 : 420,
      }),
    );
  }

  function tickRegisterCleared() {
    if (registerCleared.length === 0) return;
    const keys = untickedRegisterCleared.map(lineKey);
    if (keys.length === 0) {
      toast.message("All Register-cleared items are already ticked.");
      return;
    }
    setTicked((prev) => {
      const next = new Set(prev);
      for (const k of keys) next.add(k);
      return next;
    });
    toast.success(
      keys.length === 1
        ? "Ticked 1 Register-cleared line."
        : `Ticked ${keys.length} Register-cleared lines.`,
    );
  }

  const hasEndingInput = ending.trim().length > 0;
  const effectiveEnding = hasEndingInput && parsedEnding.ok ? statementEnding : clearedEnding;
  const effectiveDiff = reconDifference(beginning, effectiveEnding, selected);
  const effectiveExplained = explainedDifference(
    effectiveEnding,
    explain.inTransitTotal,
    explain.outstandingTotal,
    book,
  );
  const canFinishCleanly =
    Boolean(effectiveBankId) &&
    hasEndingInput &&
    hasValidEnding &&
    effectiveDiff === 0 &&
    effectiveExplained === 0 &&
    drift === 0 &&
    !closedBlocked &&
    !alreadyReconciledDate;

  function finish() {
    if (!effectiveBankId) {
      toast.error("Add an active bank first before reconciling.");
      return;
    }
    if (alreadyReconciledDate || closedBlocked) {
      setDateBlockedOpen(true);
      return;
    }
    if (!hasEndingInput) {
      toast.error("Enter the Statement ending balance (or click Fill from Cleared).");
      return;
    }
    if (!hasValidEnding) {
      toast.error(parsedEnding.error);
      return;
    }
    if (drift !== 0 || effectiveDiff !== 0 || effectiveExplained !== 0) {
      setAdjustConfirm({
        statementEnding: effectiveEnding,
        effectiveDiff,
        drift,
      });
      return;
    }
    try {
      finishRecon({
        bankId: effectiveBankId,
        statementDate,
        statementEnding: effectiveEnding,
        lines: selected.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
      });
      setTicked(new Set());
      setEnding("");
      toast.success(
        `Finished ${bank?.nickname ?? "bank"} statement ${formatDate(statementDate)} — saved as Last statement.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not finish.");
    }
  }

  function finishWithAdjustment() {
    if (!adjustConfirm || !effectiveBankId) return;
    try {
      finishReconWithAdjustments({
        bankId: effectiveBankId,
        statementDate,
        statementEnding: adjustConfirm.statementEnding,
        lines: selected.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
      });
      setTicked(new Set());
      setEnding("");
      setAdjustConfirm(null);
      toast.success(
        `Adjusted and finished ${bank?.nickname ?? "bank"} statement ${formatDate(statementDate)} — books stay balanced.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post adjustment and finish.");
    }
  }

  function postAdj(kind: "fee" | "interest") {
    const raw = kind === "fee" ? fee : interest;
    const parsed = parseStrictAmountCents(raw);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    try {
      const journalId = postReconAdjustment({
        bankId: effectiveBankId,
        date: statementDate,
        amount: parsed.cents,
        kind,
      });
      if (journalId) {
        setTicked((prev) => new Set(prev).add(`journal:${journalId}:${effectiveBankId}`));
      }
      if (kind === "fee") setFee("");
      else setInterest("");
      const money = formatMoney(parsed.cents, data.settings.currency);
      toast.success(
        kind === "fee"
          ? `Service charge ${money} posted and ticked.`
          : `Interest ${money} posted and ticked.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post.");
    }
  }

  const phoneUi = usePhoneUi();

  return (
    <AppShell
      title="Reconcile"
      description="Beginning is the last finished ending, not a re-sum of ticks. Outstanding and in-transit prove the book. Finish only when both differences are zero. Last statement is the document."
      wide
      actions={
        <>
          <CsvButton
            filename={`reconcile-${(bank?.nickname ?? "bank").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "bank"}.csv`}
            rows={() =>
              sort.sorted.map((line) => ({
                Date: formatDate(line.date),
                Type: cashLineTypeLabel(line),
                Number: line.number,
                Payee: line.party,
                Memo: line.memo,
                Cleared: ticked.has(lineKey(line))
                  ? "Yes"
                  : line.recon === "cleared"
                    ? "Register C"
                    : "No",
                Payment: line.payment / 100,
                Deposit: line.deposit / 100,
                Status: line.status,
              }))
            }
            visible={vis.on}
          />
          <Button
            variant="outline"
            onClick={() => {
              setPrintLast(false);
              requestPrint();
            }}
          >
            <Printer />
            Working rec
          </Button>
          <Button
            variant="outline"
            disabled={!latest}
            onClick={() => {
              setPrintLast(true);
              requestPrint();
            }}
          >
            <Printer />
            Last statement
          </Button>
          <Button asChild variant="outline">
            <Link to="/close">Close</Link>
          </Button>
        </>
      }
    >
      {printOpen ? (
        <ReconPrint
          bankName={bank?.nickname ?? "Bank"}
          statementDate={printLast && latest ? latest.statementDate : statementDate}
          beginning={printLast && latest ? latest.beginning : beginning}
          ending={printLast && latest ? latest.statementEnding : effectiveEnding}
          bookBalance={printLast && latest ? latest.bookBalance : book}
          clearedIn={printLast && latest ? latest.clearedIn : clearedIn}
          clearedOut={printLast && latest ? latest.clearedOut : clearedOut}
          difference={printLast && latest ? 0 : effectiveDiff}
          explained={printLast && latest ? latest.explained : effectiveExplained}
          outstanding={printLast ? [] : explain.outstanding}
          inTransit={printLast ? [] : explain.inTransit}
          ticked={printLast ? [] : selected}
          outstandingNamed={
            printLast && latest
              ? latest.outstandingLines
              : namedReconLines(explain.outstanding, statementDate, "payment")
          }
          ditNamed={
            printLast && latest
              ? latest.ditLines
              : namedReconLines(explain.inTransit, statementDate, "deposit")
          }
          adjustmentNamed={
            printLast && latest
              ? latest.adjustmentLines
              : namedFromCash(selected.filter(isReconAdj), statementDate)
          }
          aging={printLast && latest ? latest.unclearedAging : ages}
          currency={data.settings.currency}
          finished={printLast && Boolean(latest)}
        />
      ) : null}
      <ScrollableTabStrip
        className="register-bank-strip no-print mb-3 mx-auto w-fit max-w-full rounded-full bg-muted sm:mx-0"
        listClassName="p-0"
      >
        <div className="register-bank-tabs" role="tablist" aria-label="Bank">
          {live.map((b, idx) => {
            const active = effectiveBankId === b.id;
            return (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={cn(active && "is-on")}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                    e.preventDefault();
                    const dir = e.key === "ArrowRight" ? 1 : -1;
                    const next = live[(idx + dir + live.length) % live.length];
                    if (next && next.id !== effectiveBankId) {
                      startReconTransition(() => {
                        setBankId(next.id);
                        setTicked(new Set());
                        setEnding("");
                      });
                    }
                  }
                }}
                onClick={() => {
                  if (effectiveBankId === b.id) return;
                  startReconTransition(() => {
                    setBankId(b.id);
                    setTicked(new Set());
                    setEnding("");
                  });
                }}
              >
                {b.nickname}
              </button>
            );
          })}
        </div>
      </ScrollableTabStrip>

      <div className="field-grid-3 mb-4">
        <Field label="Statement date">
          <DateInput
            value={statementDate}
            onChange={(next) => {
              startReconTransition(() => setStatementDate(next));
            }}
          />
        </Field>
        <div>
          <Field
            label={`Statement ending (${data.settings.currency})`}
            error={ending.trim() && !parsedEnding.ok ? parsedEnding.error : undefined}
          >
            <Input
              value={ending}
              onChange={(e) => setEnding(e.target.value)}
              inputMode="decimal"
              placeholder="Enter statement ending balance"
            />
          </Field>
          <div className="mt-1.5 flex flex-wrap justify-center gap-1.5 sm:justify-start no-print">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-auto min-h-11 justify-center rounded-full px-3.5 py-2 sm:h-9 sm:min-h-9 sm:py-1"
              onClick={() => setEnding(String(clearedEnding / 100))}
            >
              {`Fill from Cleared (${formatMoney(clearedEnding, data.settings.currency)})`}
            </Button>
            {book !== clearedEnding ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto min-h-11 justify-center rounded-full px-3.5 py-2 sm:h-9 sm:min-h-9 sm:py-1"
                onClick={() => setEnding(String(book / 100))}
              >
                Match book ({formatMoney(book, data.settings.currency)})
              </Button>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col justify-end gap-1.5 text-sm">
          {alreadyReconciledDate && latest ? (
            <p className="font-medium text-warning">
              Already reconciled through {formatDate(latest.statementDate)} — pick a later statement
              date ({formatDate(nextOpenDate)}), or use Last statement / Undo last.
            </p>
          ) : null}
          {closedBlocked ? (
            <p className="font-medium text-warning">
              Books are closed through {formatDate(closedThrough)} — pick a later statement date, or
              enable closed-period edits in Options.
            </p>
          ) : null}
          {!alreadyReconciledDate && !closedBlocked ? (
            prior ? (
              <p className="text-muted-foreground">
                Beginning is last statement {formatDate(prior.statementDate)} ending.
              </p>
            ) : packedAnchorDate ? (
              <p className="text-muted-foreground">
                Beginning anchored to packed {formatDate(packedAnchorDate)} statement ending.
              </p>
            ) : (
              <p className="text-muted-foreground">
                Beginning is this bank’s opening balance. No statement finished yet.
              </p>
            )
          ) : null}
        </div>
      </div>

      {drift !== 0 ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <p className="font-medium text-warning">
                Historical beginning-balance drift detected:{" "}
                {formatMoney(Math.abs(drift), data.settings.currency)}
              </p>
              <p className="text-xs text-muted-foreground">
                Prior statement ending ({formatMoney(beginning, data.settings.currency)}) differs
                from opening + reconciled entries (
                {formatMoney(snap.reconBeg, data.settings.currency)}). Unblock by undoing the last
                statement or posting a reconciled discrepancy entry.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {latest ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setUndoing(true)}>
                Undo last statement
              </Button>
            ) : null}
            <Button type="button" size="sm" onClick={() => setResolvingDrift(true)}>
              Post discrepancy ({formatMoney(drift, data.settings.currency)})
            </Button>
          </div>
        </div>
      ) : null}

      <div className="proof-board mb-4">
        <section>
          <h2>Statement</h2>
          <dl>
            <div>
              <dt>Beginning</dt>
              <dd>
                <Money amount={beginning} currency={data.settings.currency} />
              </dd>
            </div>
            <div>
              <dt>Cleared in</dt>
              <dd>
                <Money amount={clearedIn} currency={data.settings.currency} />
              </dd>
            </div>
            <div>
              <dt>Cleared out</dt>
              <dd>
                <Money amount={clearedOut} currency={data.settings.currency} />
              </dd>
            </div>
            <div data-proof={effectiveDiff === 0 ? "ok" : "diff"}>
              <dt>Cleared difference</dt>
              <dd className={cn(effectiveDiff === 0 ? "text-credit" : "text-debit")}>
                <Money amount={effectiveDiff} currency={data.settings.currency} signed />
              </dd>
            </div>
          </dl>
        </section>
        <section>
          <h2>Book</h2>
          <dl>
            <div>
              <dt>Book</dt>
              <dd>
                <Money amount={book} currency={data.settings.currency} />
              </dd>
            </div>
            <div>
              <dt>Outstanding</dt>
              <dd>
                <Money amount={explain.outstandingTotal} currency={data.settings.currency} />
              </dd>
            </div>
            <div>
              <dt>In transit</dt>
              <dd>
                <Money amount={explain.inTransitTotal} currency={data.settings.currency} />
              </dd>
            </div>
            <div data-proof={effectiveExplained === 0 ? "ok" : "diff"}>
              <dt>Explained difference</dt>
              <dd className={cn(effectiveExplained === 0 ? "text-credit" : "text-debit")}>
                <Money amount={effectiveExplained} currency={data.settings.currency} signed />
              </dd>
            </div>
          </dl>
        </section>
      </div>
      {ages.lateCount > 0 ? (
        <p className="mb-2 text-sm text-debit">
          {ages.lateCount} uncleared {ages.lateCount === 1 ? "item is" : "items are"} 90+ days old.
        </p>
      ) : null}
      <div className="recon-aging is-sticky mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "1–30", amount: ages.d30 },
          { label: "31–60", amount: ages.d60 },
          { label: "61–90", amount: ages.d90 },
          { label: "90+", amount: ages.late, hot: true },
        ].map((b) => (
          <div
            key={b.label}
            className={cn(
              "rounded-xl border border-border bg-muted/40 px-3 py-2",
              b.hot && ages.lateCount > 0 && "border-debit/40",
            )}
          >
            <p className="text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">
              {b.label}
            </p>
            <Money
              amount={b.amount}
              currency={data.settings.currency}
              className={cn(
                "mt-0.5 block text-sm font-medium",
                b.hot && ages.late > 0 && "text-debit",
              )}
            />
          </div>
        ))}
      </div>

      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search payee or type"
        label="Search uncleared"
      >
        <ListFilters
          selects={[
            {
              label: "Direction",
              value: typeFilter,
              options: [
                { value: "all", label: "All" },
                { value: "in", label: "Deposits" },
                { value: "out", label: "Payments" },
              ],
              onChange: (v) => setTypeFilter(v as typeof typeFilter),
            },
          ]}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={[
            { value: "date:desc", label: "Date · newest" },
            { value: "date:asc", label: "Date · oldest" },
            { value: "payee:asc", label: "Payee A–Z" },
            { value: "payment:desc", label: "Payment high–low" },
            { value: "deposit:desc", label: "Deposit high–low" },
            { value: "amount:desc", label: "Amount high–low" },
          ]}
          onSort={(v) => applySortValue(sort.set, v)}
          onClear={() => setTypeFilter("all")}
        />
        {registerCleared.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            disabled={untickedRegisterCleared.length === 0}
            onClick={tickRegisterCleared}
          >
            Tick cleared (
            {untickedRegisterCleared.length > 0
              ? untickedRegisterCleared.length
              : `${registerCleared.length} on`}
            )
          </Button>
        ) : null}
        <ListViewMenu
          layout={phoneLayout}
          onLayout={(next) => {
            setPhoneLayout(next);
            writePhoneLayout(RECONCILE_PHONE_LAYOUT_KEY, next);
          }}
          hiddenCount={phoneLayout !== "grid" ? vis.hiddenCount : undefined}
          extra={phoneLayout !== "grid" ? viewColumnExtra(RECON_CHIPS, vis) : undefined}
          onFitAll={
            !narrow && phoneLayout !== "grid"
              ? () => {
                  (Object.keys(RECON_COLS) as Array<keyof typeof RECON_COLS>).forEach((id) => {
                    if (vis.on[id] === false) return;
                    fit(id, RECON_CHIPS.find((c) => c.id === id)?.label ?? id);
                  });
                }
              : undefined
          }
          onResetWidths={!narrow && phoneLayout !== "grid" ? cols.resetWidths : undefined}
        />
      </ListToolbar>

      <ReconcileLines
        lines={sort.sorted}
        ticked={ticked}
        currency={data.settings.currency}
        fontSize={fontSize}
        phoneLayout={phoneLayout}
        billByPayment={billByPayment}
        allOn={allOn}
        someOn={someOn}
        sort={sort}
        colAligns={colAligns}
        cols={cols}
        pointer={pointer}
        gridRef={gridRef}
        onToggle={toggle}
        toggleAll={toggleAll}
        fit={fit}
        vis={vis}
      />

      <div className="mt-4 flex flex-col items-center sm:items-start no-print">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-full"
          aria-expanded={showFeeInterest}
          onClick={() => setShowFeeInterest((v) => !v)}
        >
          {showFeeInterest ? (
            <ChevronUp className="size-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="size-3.5" aria-hidden="true" />
          )}
          {showFeeInterest ? "Hide bank fee / interest" : "+ Bank fee or interest"}
        </Button>
        {showFeeInterest ? (
          <div className="mt-3 grid w-full gap-3 rounded-2xl border border-border/70 bg-muted/25 p-3 sm:grid-cols-2">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Service charge">
                <Input
                  value={fee}
                  onChange={(e) => setFee(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
              <Button variant="outline" onClick={() => postAdj("fee")}>
                Post fee
              </Button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Interest earned">
                <Input
                  value={interest}
                  onChange={(e) => setInterest(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
              <Button variant="outline" onClick={() => postAdj("interest")}>
                Post interest
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <div
        className={cn(
          "mt-4 flex flex-col gap-3 rounded-2xl border border-border/70 bg-muted/30 p-3 recon-finish-bar",
          phoneUi && "phone-safe-bar",
        )}
      >
        <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
          <Button onClick={finish} disabled={!effectiveBankId} className="phone-press">
            Finish statement
          </Button>
          <Button variant="outline" onClick={() => setUndoing(true)} disabled={!latest}>
            Undo last
          </Button>
          <span className="text-xs text-muted-foreground">
            {selected.length} ticked
            {latest ? ` · last finished ${formatDate(latest.statementDate)}` : ""}
          </span>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 text-sm"
          role="status"
          aria-live="polite"
        >
          {canFinishCleanly ? (
            <p className="inline-flex items-center gap-1.5 font-medium text-credit">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {hasEndingInput
                ? `Ready to finish — difference is ${formatMoney(0, data.settings.currency)}.`
                : `Ready to finish using Cleared (${formatMoney(clearedEnding, data.settings.currency)}) — no adjustment needed.`}
            </p>
          ) : !effectiveBankId ? (
            <p className="font-medium text-warning">Add an active bank first before reconciling.</p>
          ) : alreadyReconciledDate && latest ? (
            <>
              <p className="text-muted-foreground">
                Statement already finished through {formatDate(latest.statementDate)} — click{" "}
                <strong className="font-medium text-foreground">
                  Jump to {formatDate(nextOpenDate)}
                </strong>{" "}
                or click <strong className="font-medium text-foreground">Finish statement</strong>{" "}
                for options.
              </p>
              <div className="flex w-full flex-wrap justify-center gap-1.5 sm:w-auto sm:justify-start">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  onClick={() => startReconTransition(() => setStatementDate(nextOpenDate))}
                >
                  Jump to {formatDate(nextOpenDate)}
                </Button>
              </div>
            </>
          ) : closedBlocked ? (
            <>
              <p className="text-muted-foreground">
                Books are closed through {formatDate(closedThrough)} — jump to{" "}
                {formatDate(nextOpenDate)} or edit close settings.
              </p>
              <div className="flex w-full flex-wrap justify-center gap-1.5 sm:w-auto sm:justify-start">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  onClick={() => startReconTransition(() => setStatementDate(nextOpenDate))}
                >
                  Jump to {formatDate(nextOpenDate)}
                </Button>
                <Button type="button" size="sm" variant="outline" className="rounded-full" asChild>
                  <Link to="/settings" hash="opt-close">
                    Options
                  </Link>
                </Button>
              </div>
            </>
          ) : !hasEndingInput ? (
            <>
              <p className="text-muted-foreground">
                Enter your <strong className="font-medium text-foreground">Statement ending</strong>{" "}
                balance above, or click{" "}
                <strong className="font-medium text-foreground">Fill from Cleared</strong> to match
                ticked items ({formatMoney(clearedEnding, data.settings.currency)}).
              </p>
              <div className="flex w-full flex-wrap justify-center gap-1.5 sm:w-auto sm:justify-start">
                {untickedRegisterCleared.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={tickRegisterCleared}
                  >
                    Tick cleared ({untickedRegisterCleared.length})
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  onClick={() => setEnding(String(clearedEnding / 100))}
                >
                  Fill from Cleared ({formatMoney(clearedEnding, data.settings.currency)})
                </Button>
              </div>
            </>
          ) : hasEndingInput && !hasValidEnding ? (
            <p className="font-medium text-warning">{parsedEnding.error}</p>
          ) : (
            <>
              <p className="text-muted-foreground">
                {effectiveDiff !== 0 && drift !== 0 ? (
                  <>
                    Cleared difference of{" "}
                    <strong className="font-medium text-foreground">
                      {formatMoney(effectiveDiff, data.settings.currency, {
                        useThousandSeparators: true,
                      })}
                    </strong>{" "}
                    plus prior-statement drift of{" "}
                    <strong className="font-medium text-foreground">
                      {formatMoney(drift, data.settings.currency, { useThousandSeparators: true })}
                    </strong>
                  </>
                ) : (
                  <>
                    Difference of{" "}
                    <strong className="font-medium text-foreground">
                      {formatMoney(effectiveDiff + drift, data.settings.currency, {
                        useThousandSeparators: true,
                      })}
                    </strong>
                  </>
                )}{" "}
                — tick more lines or click{" "}
                <strong className="font-medium text-foreground">Finish statement</strong> to
                auto-post an adjustment.
              </p>
              <div className="flex w-full flex-wrap justify-center gap-1.5 sm:w-auto sm:justify-start">
                {untickedRegisterCleared.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={tickRegisterCleared}
                  >
                    Tick cleared ({untickedRegisterCleared.length})
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  onClick={() => {
                    openPostDialog({ bankId: effectiveBankId });
                    void navigate({
                      to: "/register",
                      search: effectiveBankId ? { bank: effectiveBankId } : undefined,
                    });
                  }}
                >
                  + Post entry
                </Button>
              </div>
            </>
          )}
        </div>

        {hiddenByFilter > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
            <span>
              {hiddenByFilter} {hiddenByFilter === 1 ? "uncleared item is" : "uncleared items are"}{" "}
              hidden by active search/direction filter (still counted in Book &amp; Explained
              totals).
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => {
                setQuery("");
                setTypeFilter("all");
              }}
            >
              Clear filter
            </Button>
          </div>
        ) : null}
      </div>
      <Dialog open={dateBlockedOpen} onOpenChange={setDateBlockedOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Pick an open statement date</DialogTitle>
            <DialogDescription>
              {alreadyReconciledDate && latest
                ? `A statement for ${bank?.nickname ?? "this bank"} is already finished through ${formatDate(latest.statementDate)}.`
                : `Your books are closed through ${formatDate(closedThrough)}.`}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Jump straight to the next available statement date ({formatDate(nextOpenDate)}), or undo
            the previous statement if you want to re-run it.
          </p>
          <DialogFooter className="gap-2 sm:justify-end">
            {alreadyReconciledDate && latest ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDateBlockedOpen(false);
                  setUndoing(true);
                }}
              >
                Undo last
              </Button>
            ) : closedBlocked ? (
              <Button
                type="button"
                variant="outline"
                asChild
                onClick={() => setDateBlockedOpen(false)}
              >
                <Link to="/settings" hash="opt-close">
                  Open Options
                </Link>
              </Button>
            ) : null}
            <Button
              type="button"
              onClick={() => {
                setDateBlockedOpen(false);
                startReconTransition(() => setStatementDate(nextOpenDate));
              }}
            >
              Jump to {formatDate(nextOpenDate)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(adjustConfirm)}
        onOpenChange={(next) => !next && setAdjustConfirm(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Finish statement with adjustment?</DialogTitle>
            <DialogDescription>
              Statement ending differs from your ticked items. Prowtege can post a balanced
              adjustment entry to account 5999 Reconciliation Discrepancies and finish cleanly.
            </DialogDescription>
          </DialogHeader>
          {adjustConfirm ? (
            <dl className="grid gap-1.5 rounded-xl border border-border/70 bg-muted/35 p-3 text-sm tabular-nums">
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">Beginning</dt>
                <dd>{formatMoney(beginning, data.settings.currency)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">Cleared ending ({selected.length} ticked)</dt>
                <dd>{formatMoney(clearedEnding, data.settings.currency)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">Statement ending</dt>
                <dd className="font-medium">
                  {formatMoney(adjustConfirm.statementEnding, data.settings.currency)}
                </dd>
              </div>
              {adjustConfirm.effectiveDiff !== 0 ? (
                <div className="flex items-center justify-between border-t border-border/60 pt-1.5 font-medium">
                  <dt>Statement adjustment</dt>
                  <dd>
                    {formatMoney(adjustConfirm.effectiveDiff, data.settings.currency, {
                      useThousandSeparators: true,
                    })}
                  </dd>
                </div>
              ) : null}
              {adjustConfirm.drift !== 0 ? (
                <div className="flex items-center justify-between border-t border-border/60 pt-1.5 font-medium">
                  <dt>Beginning drift adjustment</dt>
                  <dd>
                    {formatMoney(adjustConfirm.drift, data.settings.currency, {
                      useThousandSeparators: true,
                    })}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          <DialogFooter className="gap-2 sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setAdjustConfirm(null)}>
              Go back &amp; tick more
            </Button>
            <Button type="button" onClick={finishWithAdjustment}>
              Post adjustment &amp; finish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDelete
        open={undoing}
        title="Undo last statement?"
        body="Ticked lines go back to pending. The finished rec is removed. Closed periods stay locked — reopen the month first."
        confirmLabel="Undo"
        requirePhrase="UNDO"
        onClose={() => setUndoing(false)}
        onConfirm={() => {
          try {
            undoLastRecon(effectiveBankId);
            setTicked(new Set());
            setEnding("");
            toast.success("Last statement undone.");
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not undo.");
          }
          setUndoing(false);
        }}
      />

      <ConfirmDelete
        open={resolvingDrift}
        title="Post reconciliation discrepancy adjustment?"
        body={`Posts a balanced double-entry adjustment of ${formatMoney(drift, data.settings.currency)} dated ${formatDate(statementDate)} to account 5999 Reconciliation Discrepancies (marked reconciled immediately) so Beginning aligns with your reconciled book.`}
        confirmLabel="Post adjustment"
        requirePhrase="ADJUST"
        onClose={() => setResolvingDrift(false)}
        onConfirm={() => {
          try {
            const res = postReconDiscrepancy({ bankId: effectiveBankId, date: statementDate });
            toast.success(
              `Reconciliation discrepancy ${formatMoney(res.amount, data.settings.currency)} posted to 5999 Reconciliation Discrepancies.`,
            );
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not post discrepancy.");
          }
          setResolvingDrift(false);
        }}
      />
    </AppShell>
  );
}

type ReconColId = "check" | keyof typeof RECON_COLS;

function ReconcileLines({
  lines,
  ticked,
  currency,
  fontSize,
  phoneLayout,
  billByPayment,
  allOn,
  someOn,
  sort,
  colAligns,
  cols,
  pointer,
  gridRef,
  onToggle,
  toggleAll,
  fit,
  vis,
}: {
  lines: CashLine[];
  ticked: Set<string>;
  currency: string;
  fontSize: number;
  phoneLayout: PhoneLayout;
  billByPayment: Map<string, string>;
  allOn: boolean;
  someOn: boolean;
  sort: { key: string; dir: "asc" | "desc"; toggle: (column: string) => void };
  colAligns: {
    aligns: Record<keyof typeof RECON_COLS, "left" | "center" | "right">;
    setAlign: (id: keyof typeof RECON_COLS, a: "left" | "center" | "right") => void;
  };
  cols: {
    tableRef: (node: HTMLTableElement | null) => void;
    tableWidth: number;
    widths: Record<ReconColId, number>;
    setWidth: (id: ReconColId, n: number) => void;
  };
  pointer: {
    activeId: string | null;
    setActiveId: (id: string) => void;
    bindContainer: <T extends HTMLElement>(outer?: Ref<T> | null) => (node: T | null) => void;
  };
  gridRef: RefObject<HTMLDivElement | null>;
  onToggle: (line: CashLine, on?: boolean) => void;
  toggleAll: (on: boolean) => void;
  fit: (id: ReconColId, label: string) => void;
  vis: ReturnType<typeof useColVisible>;
}) {
  const narrow = useNarrowUi();
  const cardMode = phoneLayout === "grid";
  const rowSize = cardMode ? cardEstimateSize(narrow ? 132 : 148) : listRowEstimateSize(narrow);
  const listRef = useRef<HTMLElement | null>(null);
  const bindList = useCallback((node: HTMLElement | null) => {
    listRef.current = node;
  }, []);
  const bindListAndContainer = useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      pointer.bindContainer(gridRef)(node);
    },
    [pointer, gridRef],
  );
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const keyRef = useRef<(i: number) => string | number>((i) => lines[i]?.id ?? i);
  keyRef.current = (i) => lines[i]?.id ?? i;
  const sizeRef = useRef(rowSize);
  sizeRef.current = rowSize;
  const stableEstimateSize = useCallback(() => sizeRef.current, []);
  const stableItemKey = useCallback((index: number) => keyRef.current(index), []);
  useLayoutEffect(() => {
    const node = listRef.current;
    const el = listScrollElement(node);
    setScrollEl((prev) => (prev === el ? prev : el));
    const measureMargin = () => {
      const margin = listScrollMargin(listRef.current, el);
      setScrollMargin((prev) => (Math.abs(prev - margin) < 1 ? prev : margin));
    };
    measureMargin();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureMargin) : null;
    if (el) ro?.observe(el);
    window.addEventListener("resize", measureMargin);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measureMargin);
    };
  }, [phoneLayout, cardMode, narrow, fontSize, lines.length]);
  const getScrollElement = useCallback(
    () => scrollEl ?? listScrollElement(listRef.current) ?? getWorkspaceScrollElement(),
    [scrollEl],
  );
  const virt = useVirtualizer({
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
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    virt.measure();
    // Re-measure only when layout density/type or row count changes, never on scrollMargin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phoneLayout, cardMode, fontSize, lines.length, scrollEl]);
  const vItems = virt.getVirtualItems();
  const first = vItems[0];
  const last = vItems[vItems.length - 1];
  const padTop = first ? Math.max(0, first.start - scrollMargin) : 0;
  const padBottom = last
    ? Math.max(0, virt.getTotalSize() - Math.max(0, last.end - scrollMargin))
    : 0;

  if (cardMode || narrow) {
    return (
      <div
        className={cn("recon-phone-list", phoneLayout === "list" && "is-list")}
        data-layout={phoneLayout}
        style={{ ["--register-font" as string]: `${fontSize}px` }}
      >
        <div className="mb-2 flex items-center justify-between gap-2 no-print">
          <span className="inline-flex items-center gap-1">
            <ShopTick
              checked={allOn}
              indeterminate={someOn}
              onChange={toggleAll}
              label="Select all"
            />
            <span className="text-xs text-muted-foreground">Tick cleared</span>
          </span>
          <span className="text-xs text-muted-foreground">{lines.length} uncleared</span>
        </div>
        {lines.length === 0 ? (
          <p className="phone-empty text-sm text-muted-foreground">
            Nothing uncleared on or before this date.
          </p>
        ) : phoneLayout === "list" ? (
          (() => {
            const showPhoneAmount = vis.on.payment !== false || vis.on.deposit !== false;
            const phoneColSpan =
              1 +
              (vis.on.date !== false ? 1 : 0) +
              (vis.on.payee !== false ? 1 : 0) +
              (showPhoneAmount ? 1 : 0);
            return (
              <ListCard
                ref={bindListAndContainer}
                tabIndex={0}
                className="register-phone-table min-w-0 outline-none"
              >
                <table style={{ width: "max-content", minWidth: "100%" }}>
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th
                        className="col-check w-10 px-0 py-2 no-print whitespace-nowrap"
                        aria-label="Cleared"
                      />
                      {vis.on.date !== false ? (
                        <SortHeader
                          compact
                          label="Date"
                          column="date"
                          sortKey={sort.key}
                          dir={sort.dir}
                          onToggle={sort.toggle}
                          align={colAligns.aligns.date ?? "center"}
                          onAlign={(a) => colAligns.setAlign("date", a)}
                          className="whitespace-nowrap px-2"
                        />
                      ) : null}
                      {vis.on.payee !== false ? (
                        <SortHeader
                          compact
                          label="Payee"
                          column="payee"
                          sortKey={sort.key}
                          dir={sort.dir}
                          onToggle={sort.toggle}
                          align={colAligns.aligns.payee ?? "center"}
                          onAlign={(a) => colAligns.setAlign("payee", a)}
                          className="min-w-[10rem] whitespace-nowrap px-2"
                          fill
                        />
                      ) : null}
                      {showPhoneAmount ? (
                        <SortHeader
                          compact
                          label="Amount"
                          column="amount"
                          sortKey={sort.key}
                          dir={sort.dir}
                          onToggle={sort.toggle}
                          align={colAligns.aligns.payment ?? "center"}
                          onAlign={(a) => colAligns.setAlign("payment", a)}
                          className="whitespace-nowrap px-2"
                        />
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {padTop > 0 ? (
                      <tr aria-hidden className="register-virt-pad">
                        <td
                          colSpan={phoneColSpan}
                          style={{ height: padTop, padding: 0, border: 0 }}
                        />
                      </tr>
                    ) : null}
                    {vItems.map((item) => {
                      const line = lines[item.index];
                      if (!line) return null;
                      return (
                        <ReconPhoneListRow
                          key={line.id}
                          index={item.index}
                          line={line}
                          on={ticked.has(lineKey(line))}
                          active={pointer.activeId === line.id}
                          currency={currency}
                          openId={openIdFor(line, billByPayment)}
                          visOn={vis.on}
                          dateAlign={colAligns.aligns.date ?? "center"}
                          payeeAlign={colAligns.aligns.payee ?? "center"}
                          amountAlign={colAligns.aligns.payment ?? "center"}
                          measureRef={virt.measureElement}
                          onActivate={pointer.setActiveId}
                          onToggle={onToggle}
                        />
                      );
                    })}
                    {padBottom > 0 ? (
                      <tr aria-hidden className="register-virt-pad">
                        <td
                          colSpan={phoneColSpan}
                          style={{ height: padBottom, padding: 0, border: 0 }}
                        />
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </ListCard>
            );
          })()
        ) : (
          <ul ref={bindList} className="flex flex-col">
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
                }}
              />
            ) : null}
            {vItems.map((item) => {
              const line = lines[item.index];
              if (!line) return null;
              return (
                <ReconPhoneCard
                  key={line.id}
                  index={item.index}
                  line={line}
                  on={ticked.has(lineKey(line))}
                  active={pointer.activeId === line.id}
                  currency={currency}
                  openId={openIdFor(line, billByPayment)}
                  measureRef={virt.measureElement}
                  onActivate={pointer.setActiveId}
                  onToggle={onToggle}
                />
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
                }}
              />
            ) : null}
          </ul>
        )}
      </div>
    );
  }

  const visibleDeskKeys = (Object.keys(RECON_COLS) as Array<keyof typeof RECON_COLS>).filter(
    (id) => vis.on[id] !== false,
  );
  const deskColSpan = 1 + visibleDeskKeys.length;
  return (
    <ListCard ref={bindListAndContainer} tabIndex={0} className="recon-table-card outline-none">
      <table
        ref={cols.tableRef}
        className="text-sm"
        style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
      >
        <colgroup>
          <col className="col-check no-print" style={{ width: CHECK_COL, minWidth: CHECK_COL }} />
          {visibleDeskKeys.map((id) => (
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
            <th
              className="col-check no-print relative"
              style={{ width: CHECK_COL, minWidth: CHECK_COL }}
            >
              <span className="register-check-cell">
                <ShopTick
                  checked={allOn}
                  indeterminate={someOn}
                  onChange={toggleAll}
                  label="Select all"
                />
              </span>
            </th>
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
                fill={vis.on.payee === false}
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
            {vis.on.payee !== false ? (
              <SortHeader
                label="Payee"
                column="payee"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.payee}
                onWidth={(n) => cols.setWidth("payee", n)}
                onFit={() => fit("payee", "Payee")}
                align={colAligns.aligns.payee ?? "center"}
                onAlign={(a) => colAligns.setAlign("payee", a)}
                fill
              />
            ) : null}
            {vis.on.payment !== false ? (
              <SortHeader
                label="Payment"
                column="payment"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.payment}
                onWidth={(n) => cols.setWidth("payment", n)}
                onFit={() => fit("payment", "Payment")}
                align={colAligns.aligns.payment ?? "center"}
                onAlign={(a) => colAligns.setAlign("payment", a)}
              />
            ) : null}
            {vis.on.deposit !== false ? (
              <SortHeader
                label="Deposit"
                column="deposit"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                width={cols.widths.deposit}
                onWidth={(n) => cols.setWidth("deposit", n)}
                onFit={() => fit("deposit", "Deposit")}
                align={colAligns.aligns.deposit ?? "center"}
                onAlign={(a) => colAligns.setAlign("deposit", a)}
              />
            ) : null}
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={deskColSpan} className="px-3 py-8 text-center text-muted-foreground">
                Nothing uncleared on or before this date.
              </td>
            </tr>
          ) : (
            <>
              {padTop > 0 ? (
                <tr aria-hidden className="register-virt-pad">
                  <td colSpan={deskColSpan} style={{ height: padTop, padding: 0, border: 0 }} />
                </tr>
              ) : null}
              {vItems.map((item) => {
                const line = lines[item.index];
                if (!line) return null;
                return (
                  <ReconDeskRow
                    key={line.id}
                    index={item.index}
                    line={line}
                    on={ticked.has(lineKey(line))}
                    currency={currency}
                    openId={openIdFor(line, billByPayment)}
                    active={pointer.activeId === line.id}
                    visOn={vis.on}
                    dateAlign={colAligns.aligns.date ?? "center"}
                    typeAlign={colAligns.aligns.type ?? "center"}
                    payeeAlign={colAligns.aligns.payee ?? "center"}
                    paymentAlign={colAligns.aligns.payment ?? "center"}
                    depositAlign={colAligns.aligns.deposit ?? "center"}
                    measureRef={virt.measureElement}
                    onActivate={pointer.setActiveId}
                    onToggle={onToggle}
                  />
                );
              })}
              {padBottom > 0 ? (
                <tr aria-hidden className="register-virt-pad">
                  <td colSpan={deskColSpan} style={{ height: padBottom, padding: 0, border: 0 }} />
                </tr>
              ) : null}
            </>
          )}
        </tbody>
      </table>
    </ListCard>
  );
}

const ReconDeskRow = memo(function ReconDeskRow({
  index,
  line,
  on,
  currency,
  openId,
  active,
  visOn,
  dateAlign,
  typeAlign,
  payeeAlign,
  paymentAlign,
  depositAlign,
  measureRef,
  onActivate,
  onToggle,
}: {
  index: number;
  line: CashLine;
  on: boolean;
  currency: string;
  openId: string;
  active: boolean;
  visOn: Record<string, boolean>;
  dateAlign: "left" | "center" | "right";
  typeAlign: "left" | "center" | "right";
  payeeAlign: "left" | "center" | "right";
  paymentAlign: "left" | "center" | "right";
  depositAlign: "left" | "center" | "right";
  measureRef: (el: HTMLElement | null) => void;
  onActivate: (id: string) => void;
  onToggle: (line: CashLine, on?: boolean) => void;
}) {
  const { openMenu } = useContextMenu();
  const cents = line.payment || line.deposit;
  return (
    <tr
      ref={measureRef}
      data-index={index}
      className="border-b border-border/70 last:border-0"
      data-selected={on ? "true" : undefined}
      data-focused={active ? "true" : undefined}
      data-row-id={line.id}
      aria-current={active ? "true" : undefined}
      onClick={() => onActivate(line.id)}
      {...openProps(openKindFor(line), openId)}
      onContextMenu={(e) => {
        onActivate(line.id);
        openMenu(e, [
          {
            label: on ? "Untick cleared" : "Tick as cleared",
            icon: on ? <Square className="size-3.5" /> : <CheckSquare className="size-3.5" />,
            onSelect: () => onToggle(line, !on),
          },
          {
            label: "Open source record",
            icon: <ExternalLink className="size-3.5" />,
            onSelect: () => openTxn(openKindFor(line), openId),
          },
          "separator",
          ...copyMoneyEntries(cents, currency),
          {
            label: "Copy payee",
            icon: <Copy className="size-3.5" />,
            onSelect: () => void copyText(line.party, "payee"),
          },
        ]);
      }}
    >
      <td
        className="col-check no-print"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <span className="register-check-cell">
          <ShopTick checked={on} onChange={(next) => onToggle(line, next)} label="Cleared" />
        </span>
      </td>
      {visOn.date !== false ? (
        <td
          className={cn("px-4 py-3 whitespace-nowrap", alignClass(dateAlign))}
          data-col="date"
          data-align={dateAlign}
        >
          {formatDate(line.date)}
        </td>
      ) : null}
      {visOn.type !== false ? (
        <td
          className={cn("px-4 py-3", alignClass(typeAlign))}
          data-col="type"
          data-align={typeAlign}
        >
          <span className="inline-flex items-center gap-1.5">
            <span>{cashLineTypeLabel(line)}</span>
            {line.recon === "cleared" ? (
              <span className="rounded-full bg-credit/15 px-1.5 py-0.5 text-[10px] font-semibold text-credit">
                Cleared
              </span>
            ) : null}
          </span>
        </td>
      ) : null}
      {visOn.payee !== false ? (
        <td
          className={cn("px-4 py-3", alignClass(payeeAlign))}
          data-col="payee"
          data-align={payeeAlign}
        >
          {line.party}
        </td>
      ) : null}
      {visOn.payment !== false ? (
        <td
          className={cn("px-4 py-3", alignClass(paymentAlign))}
          data-col="payment"
          data-align={paymentAlign}
        >
          {line.payment ? <Money amount={line.payment} currency={currency} /> : ""}
        </td>
      ) : null}
      {visOn.deposit !== false ? (
        <td
          className={cn("px-4 py-3", alignClass(depositAlign))}
          data-col="deposit"
          data-align={depositAlign}
        >
          {line.deposit ? <Money amount={line.deposit} currency={currency} /> : ""}
        </td>
      ) : null}
    </tr>
  );
});

const ReconPhoneListRow = memo(function ReconPhoneListRow({
  index,
  line,
  on,
  active,
  currency,
  openId,
  visOn,
  dateAlign,
  payeeAlign,
  amountAlign,
  measureRef,
  onActivate,
  onToggle,
}: {
  index: number;
  line: CashLine;
  on: boolean;
  active: boolean;
  currency: string;
  openId: string;
  visOn: Record<string, boolean>;
  dateAlign: "left" | "center" | "right";
  payeeAlign: "left" | "center" | "right";
  amountAlign: "left" | "center" | "right";
  measureRef: (el: HTMLElement | null) => void;
  onActivate: (id: string) => void;
  onToggle: (line: CashLine, on?: boolean) => void;
}) {
  const { openMenu } = useContextMenu();
  const cents = line.payment || line.deposit;
  const showAmount = visOn.payment !== false || visOn.deposit !== false;
  return (
    <tr
      ref={measureRef}
      data-index={index}
      data-selected={on ? "true" : undefined}
      data-focused={active ? "true" : undefined}
      data-row-id={line.id}
      aria-current={active ? "true" : undefined}
      onClick={() => onActivate(line.id)}
      className="border-b border-border/70 last:border-0 touch-manipulation"
      {...openProps(openKindFor(line), openId, { click: true })}
      onContextMenu={(e) => {
        onActivate(line.id);
        openMenu(e, [
          {
            label: on ? "Untick cleared" : "Tick as cleared",
            icon: on ? <Square className="size-3.5" /> : <CheckSquare className="size-3.5" />,
            onSelect: () => onToggle(line, !on),
          },
          {
            label: "Open source record",
            icon: <ExternalLink className="size-3.5" />,
            onSelect: () => openTxn(openKindFor(line), openId),
          },
          "separator",
          ...copyMoneyEntries(cents, currency),
          {
            label: "Copy payee",
            icon: <Copy className="size-3.5" />,
            onSelect: () => void copyText(line.party, "payee"),
          },
        ]);
      }}
    >
      <td
        className="col-check px-0 py-2.5 no-print"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <ShopTick checked={on} onChange={(next) => onToggle(line, next)} label="Cleared" />
      </td>
      {visOn.date !== false ? (
        <td
          className={cn(
            "whitespace-nowrap px-2 py-2.5 text-muted-foreground tabular-nums",
            alignClass(dateAlign),
          )}
          data-col="date"
          data-align={dateAlign}
        >
          {formatDate(line.date)}
        </td>
      ) : null}
      {visOn.payee !== false ? (
        <td
          className={cn("min-w-[10rem] whitespace-normal px-2 py-3", alignClass(payeeAlign))}
          data-col="payee"
          data-align={payeeAlign}
        >
          <p className="font-medium break-words">{line.party}</p>
          <p className="mt-0.5 break-words text-muted-foreground">
            {visOn.type !== false ? cashLineTypeLabel(line) : null}
            {line.recon === "cleared" ? (
              <span
                className={cn(
                  visOn.type !== false && "ml-1.5",
                  "inline-block rounded-full bg-credit/15 px-1.5 py-0.5 text-[10px] font-semibold text-credit",
                )}
              >
                Cleared
              </span>
            ) : null}
            {line.number
              ? `${visOn.type !== false || line.recon === "cleared" ? " · " : ""}${line.number}`
              : ""}
            {line.memo?.trim() ? ` · ${line.memo}` : ""}
          </p>
        </td>
      ) : null}
      {showAmount ? (
        <td
          className={cn("whitespace-nowrap px-2 py-2.5 tabular-nums", alignClass(amountAlign))}
          data-col="payment"
          data-align={amountAlign}
        >
          {line.payment ? (
            <Money amount={line.payment} currency={currency} className="text-debit" />
          ) : line.deposit ? (
            <Money amount={line.deposit} currency={currency} className="text-credit" />
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
      ) : null}
    </tr>
  );
});

const ReconPhoneCard = memo(function ReconPhoneCard({
  index,
  line,
  on,
  active,
  currency,
  openId,
  measureRef,
  onActivate,
  onToggle,
}: {
  index: number;
  line: CashLine;
  on: boolean;
  active: boolean;
  currency: string;
  openId: string;
  measureRef: (el: HTMLElement | null) => void;
  onActivate: (id: string) => void;
  onToggle: (line: CashLine, on?: boolean) => void;
}) {
  const { openMenu } = useContextMenu();
  const cents = line.payment || line.deposit;
  const openCardMenu = (e: React.MouseEvent) => {
    onActivate(line.id);
    openMenu(e, [
      {
        label: on ? "Untick cleared" : "Tick as cleared",
        icon: on ? <Square className="size-3.5" /> : <CheckSquare className="size-3.5" />,
        onSelect: () => onToggle(line, !on),
      },
      {
        label: "Open source record",
        icon: <ExternalLink className="size-3.5" />,
        onSelect: () => openTxn(openKindFor(line), openId),
      },
      "separator",
      ...copyMoneyEntries(cents, currency),
      {
        label: "Copy payee",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(line.party, "payee"),
      },
    ]);
  };
  return (
    <li ref={measureRef} data-index={index}>
      <div
        data-selected={on ? "true" : undefined}
        data-focused={active ? "true" : undefined}
        data-row-id={line.id}
        aria-current={active ? "true" : undefined}
        onClick={() => onActivate(line.id)}
        className="recon-phone-card flex items-start gap-2 rounded-2xl border border-border/40 bg-card touch-manipulation shadow-none"
        {...openProps(openKindFor(line), openId, { click: true })}
        onContextMenu={openCardMenu}
      >
        <div
          className="shrink-0 pt-0.5"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <ShopTick checked={on} onChange={(next) => onToggle(line, next)} label="Cleared" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="phone-card-party min-w-0 flex-1 break-words font-medium">{line.party}</p>
            <div className="flex shrink-0 items-center gap-1">
              <p className="phone-card-date shrink-0 text-muted-foreground tabular-nums">
                {formatDate(line.date)}
              </p>
              <CardMoreButton onMenu={openCardMenu} label={`Actions for ${line.party || "line"}`} />
            </div>
          </div>
          <p className="phone-card-meta mt-0.5 text-muted-foreground">
            {cashLineTypeLabel(line)}
            {line.recon === "cleared" ? (
              <span className="ml-1.5 inline-block rounded-full bg-credit/15 px-1.5 py-0.5 text-[10px] font-semibold text-credit">
                Cleared
              </span>
            ) : null}
            {line.number ? ` · ${line.number}` : ""}
          </p>
          <div className="phone-card-memo mt-1">
            <p className="phone-card-label text-muted-foreground">Memo</p>
            <p className="break-words text-muted-foreground/90">
              {line.memo?.trim() ? line.memo : "—"}
            </p>
          </div>
          <div className="phone-card-money mt-1.5 grid grid-cols-2 gap-2 tabular-nums">
            <div>
              <p className="phone-card-label text-muted-foreground">Payment</p>
              {line.payment ? (
                <Money amount={line.payment} currency={currency} className="text-debit" />
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </div>
            <div className="text-right">
              <p className="phone-card-label text-muted-foreground">Deposit</p>
              {line.deposit ? (
                <Money amount={line.deposit} currency={currency} className="text-credit" />
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </li>
  );
});
