import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { CardMoreButton } from "@/components/card-actions";
import { CpaHealthCard } from "@/components/cpa-health-card";
import { CsvButton } from "@/components/export-menu";
import { copyText, useContextMenu } from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DateInput } from "@/components/date-input";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue } from "@/components/list-filters";
import { ListViewMenu } from "@/components/list-view-menu";
import { SmartDataTable } from "@/components/smart-data-table";
import { ShopTick } from "@/components/shop-tick";
import { useColVisible, viewColumnExtra } from "@/components/column-chips";
import { useListView } from "@/components/view-toggle";
import { Money } from "@/components/money";
import { PeriodPackPrint } from "@/components/period-print";
import { requestPrint, usePrintPreviewOpen } from "@/components/print-preview";
import { useReportViewCount } from "@/components/status-bar";
import { SortHeader, ActionsHeader } from "@/components/sort-header";
import { RowActions } from "@/components/row-actions";
import { ListCard, listColClass, listColWidthStyle } from "@/components/list-table";
import { useColWidths } from "@/components/use-col-widths";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { addDays, endOfMonth, format, isValid, parseISO } from "date-fns";
import { closeChecklist, closeTotals, monthEndIso, type CloseCheck } from "@/lib/finance/close";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { formatDate } from "@/lib/finance/format";
import { auditRows } from "@/lib/finance/export";
import { useEntrySort, type EntrySort } from "@/lib/finance/sort";
import { getActiveBooks, useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { runtimeDevicePhrase } from "@/lib/runtime";
import type { AuditEvent } from "@/lib/finance/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/close")({ component: ClosePage });

function nextOpenCloseThrough(closedThrough: string): string {
  if (!closedThrough) return monthEndIso();
  const parsed = parseISO(closedThrough);
  if (!isValid(parsed)) return monthEndIso();
  return format(endOfMonth(addDays(parsed, 1)), "yyyy-MM-dd");
}

function isFiscalYearEndDate(iso: string, fiscalYearStart?: number): boolean {
  const startMonth = Math.min(12, Math.max(1, Math.round(fiscalYearStart || 1)));
  const endMonth = ((startMonth - 2 + 12) % 12) + 1;
  const parsed = parseISO(iso);
  if (!isValid(parsed)) return false;
  return parsed.getMonth() + 1 === endMonth && iso === format(endOfMonth(parsed), "yyyy-MM-dd");
}

function ClosePage() {
  const data = useFinanceData();
  const activeCompanyId = useFinanceStore((s) => s.activeCompanyId);
  const closeBooks = useFinanceStore((s) => s.closeBooks);
  const reopenBooks = useFinanceStore((s) => s.reopenBooks);
  const postDueRecurring = useFinanceStore((s) => s.postDueRecurring);
  const closed = data.settings.closedThrough ?? "";
  const [through, setThrough] = useState(() => nextOpenCloseThrough(closed));
  const [closeFiscalYear, setCloseFiscalYear] = useState(() =>
    isFiscalYearEndDate(nextOpenCloseThrough(closed), data.settings.fiscalYearStart),
  );
  useEffect(() => {
    const next = nextOpenCloseThrough(closed);
    setThrough(next);
    setCloseFiscalYear(isFiscalYearEndDate(next, data.settings.fiscalYearStart));
    setPacketPrinted(false);
  }, [activeCompanyId, closed, data.settings.fiscalYearStart]);
  const [packetPrinted, setPacketPrinted] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reopening, setReopening] = useState(false);
  const check = useMemo(() => closeChecklist(data, through), [data, through]);
  const totals = useMemo(() => closeTotals(data, through), [data, through]);
  const snapshot = (data.closeHistory ?? []).filter((s) => !s.reopenedAt).at(-1) ?? (data.closeHistory ?? []).at(-1);
  const allAudit = data.audit ?? [];
  const audit = [...allAudit].slice(-50).reverse();
  const printOpen = usePrintPreviewOpen();
  useReportViewCount(
    allAudit.length > audit.length ? "audit events (latest 50)" : "audit events",
    allAudit.length,
  );
  const [checkFilter, setCheckFilter] = useState<"all" | "blocked" | "clear">("all");
  const [checkQuery, setCheckQuery] = useState("");
  const [checkView, setCheckView] = useListView("close-check");
  const checkVis = useColVisible("prowtege-close-check-vis", CHECK_VIS_IDS);
  const checkFitRef = useRef<(() => void) | null>(null);
  const checkResetRef = useRef<(() => void) | null>(null);
  const filteredChecks = useMemo(
    () =>
      check.items.filter((item) => {
        if (checkFilter === "blocked" && item.ok) return false;
        if (checkFilter === "clear" && !item.ok) return false;
        const q = checkQuery.trim().toLowerCase();
        if (q && !`${item.label} ${item.detail}`.toLowerCase().includes(q)) return false;
        return true;
      }),
    [check.items, checkFilter, checkQuery],
  );
  const checkGetters = useMemo(
    () => ({
      check: (i: CloseCheck) => i.label,
      status: (i: CloseCheck) => (i.ok ? "Clear" : "Blocked"),
      detail: (i: CloseCheck) => i.detail,
    }),
    [],
  );
  const checkSort = useEntrySort(filteredChecks, "status", checkGetters, "asc");

  return (
    <AppShell
      title="Close the month"
      description="Print the period pack (TB, P&L, aging, rec reports, open statements), then lock. Packet figures are as of the close date. Opening is the posted snapshot. Reopen is a dated event, not a toggle."
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => {
              setPacketPrinted(true);
              requestPrint();
            }}
          >
            <Printer />
            Period pack
          </Button>
          <CsvButton
            filename={`audit-${new Date().toISOString().slice(0, 10)}.csv`}
            rows={() => auditRows(data)}
            label="Export audit"
          />
          {closed ? (
            <Button variant="outline" onClick={() => setReopening(true)}>
              Reopen
            </Button>
          ) : null}
        </>
      }
    >
      <div className="close-page">
      {printOpen ? <PeriodPackPrint data={data} through={through} snapshot={snapshot} /> : null}

      <CpaHealthCard data={data} asOf={through} className="mb-4" />

      <div className="close-sticky mb-4">
        <div className="close-meta">
          <div>
            <p className="mb-1 text-xs text-muted-foreground">Close through</p>
            <DateInput
              value={through}
              onChange={(next) => {
                setThrough(next);
                setCloseFiscalYear(isFiscalYearEndDate(next, data.settings.fiscalYearStart));
                setPacketPrinted(false);
              }}
            />
          </div>
          <div>
            <p className="eyebrow">Open AR</p>
            <p className="stat-value">
              <Money amount={totals.ar} currency={data.settings.currency} />
            </p>
          </div>
          <div>
            <p className="eyebrow">Open AP</p>
            <p className="stat-value">
              <Money amount={totals.ap} currency={data.settings.currency} />
            </p>
          </div>
          <div>
            <p className="eyebrow">Trial balance</p>
            <p className={cn("stat-value", totals.tbDebit === totals.tbCredit ? "text-credit" : "text-debit")}>
              {totals.tbDebit === totals.tbCredit ? "In balance" : "Out of balance"}
            </p>
          </div>
        </div>
      </div>

      {closed ? (
        <p className="mb-4 text-sm text-muted-foreground">Currently closed through {formatDate(closed)}.</p>
      ) : null}

      <ListToolbar query={checkQuery} onQuery={setCheckQuery} placeholder="Search close checklist" label="Search checklist">
        <ListFilters
          selects={[
            {
              label: "Status",
              value: checkFilter,
              options: [
                { value: "all", label: "All checks" },
                { value: "blocked", label: "Blocked only" },
                { value: "clear", label: "Clear only" },
              ],
              onChange: (v) => setCheckFilter(v as typeof checkFilter),
            },
          ]}
          sortValue={`${checkSort.key}:${checkSort.dir}`}
          sortOptions={[
            { value: "status:asc", label: "Blocked first" },
            { value: "status:desc", label: "Clear first" },
            { value: "check:asc", label: "Check A–Z" },
            { value: "detail:asc", label: "Detail A–Z" },
          ]}
          onSort={(v) => applySortValue(checkSort.set, v)}
          onClear={() => {
            setCheckFilter("all");
            setCheckQuery("");
          }}
        />
        <ListViewMenu
          layout={checkView}
          onLayout={setCheckView}
          hiddenCount={checkView === "list" ? checkVis.hiddenCount : undefined}
          extra={checkView === "list" ? viewColumnExtra(CHECK_CHIPS, checkVis) : undefined}
          onFitAll={checkView === "list" ? () => checkFitRef.current?.() : undefined}
          onResetWidths={checkView === "list" ? () => checkResetRef.current?.() : undefined}
        />
      </ListToolbar>
      <ChecklistTable
        layout={checkView}
        vis={checkVis}
        registerFit={(fn) => { checkFitRef.current = fn; }}
        registerReset={(fn) => { checkResetRef.current = fn; }}
        sort={checkSort}
        items={checkSort.sorted}
        onPostDue={
          check.due.length === 0
            ? undefined
            : () => {
                try {
                  const posted = postDueRecurring(through);
                  if (posted.length === 0) {
                    toast.message("Nothing due.");
                    return;
                  }
                  toast.success(`Posted ${posted.length} recurring ${posted.length === 1 ? "item" : "items"}.`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not post.");
                }
              }
        }
        dueLabel={
          check.due.length === 1 ? `Post ${check.due[0].name}` : check.due.length > 1 ? `Post ${check.due.length} due` : ""
        }
      />

      {snapshot ? (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-medium">Last close — posted balances</h2>
          <p className="mb-2 text-xs text-muted-foreground">
            {formatDate(snapshot.through)}. These bank figures posted as the opening fact
            {snapshot.journalId ? ` (journal ${snapshot.journalId.slice(0, 8)})` : ""}.
            {snapshot.fiscalYearClosed ? " Fiscal year closed to 3100 Retained Earnings." : ""}
            {snapshot.reopenedAt ? ` Reopened ${new Date(snapshot.reopenedAt).toLocaleString()}.` : ""}
          </p>
          <SnapshotTable banks={snapshot.banks} currency={data.settings.currency} />
        </section>
      ) : null}

      <div className="mt-6 space-y-3">
        <div className="flex min-h-11 items-start gap-2.5 text-sm select-none">
          <div className="-m-2 shrink-0">
            <ShopTick
              checked={closeFiscalYear}
              onChange={setCloseFiscalYear}
              label="Close fiscal year to Retained Earnings (3100)"
            />
          </div>
          <button
            type="button"
            className="min-w-0 flex-1 text-left cursor-pointer"
            onClick={() => setCloseFiscalYear((prev) => !prev)}
          >
            <span className="font-medium text-foreground">Close fiscal year to Retained Earnings (3100)</span>
            <span className="block text-xs text-muted-foreground">
              Zeros all Income &amp; Expense accounts into 3100 Retained Earnings at {formatDate(through)} (leave unchecked for monthly closes; auto-checked at fiscal year-end).
            </span>
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => setClosing(true)} disabled={!check.ok || !packetPrinted}>
            Close books
          </Button>
          <p className="text-sm text-muted-foreground">
            {!check.ok
              ? "Finish the blocked rows first."
              : packetPrinted
                ? "Pack printed this session. Close posts the opening fact."
                : "Print the period pack first — that is the review."}
          </p>
        </div>
      </div>

      <section className="mt-8">
        <h2 className="mb-2 text-sm font-medium">Audit</h2>
        {audit.length === 0 ? (
          <p className="text-sm text-muted-foreground">Close, reopen, recon, merge, and recurring post here. Actor is {runtimeDevicePhrase()}.</p>
        ) : (
          <AuditTable rows={audit} />
        )}
      </section>

      <ConfirmDelete
        open={closing}
        title={closeFiscalYear ? "Close the fiscal year?" : "Close the books?"}
        body={`Dates on or before ${formatDate(through)} cannot be posted or edited until you reopen. Bank balances post as a close journal — that is the opening fact for the next month.${closeFiscalYear ? " Income and Expense accounts will also be zeroed into 3100 Retained Earnings." : ""}`}
        confirmLabel="Close"
        requirePhrase="CLOSE"
        onClose={() => setClosing(false)}
        onConfirm={() => {
          try {
            closeBooks(through, packetPrinted, { closeFiscalYear });
            toast.success(
              closeFiscalYear
                ? `Closed fiscal year through ${formatDate(through)} and transferred net income to Retained Earnings.`
                : `Closed through ${formatDate(through)}.`,
            );
            const next = nextOpenCloseThrough(through);
            setThrough(next);
            setCloseFiscalYear(isFiscalYearEndDate(next, data.settings.fiscalYearStart));
            setClosing(false);
            setPacketPrinted(false);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not close.");
            setClosing(false);
          }
        }}
      />
      <ConfirmDelete
        open={reopening}
        title="Reopen the books?"
        body={`This is a dated event. Anyone can post into the previously closed period. The bank close journal stays${snapshot?.fiscalYearClosed ? ", and the fiscal year Retained Earnings close journal is reversed" : ""}.`}
        confirmLabel="Reopen"
        requirePhrase="REOPEN"
        onClose={() => setReopening(false)}
        onConfirm={() => {
          try {
            reopenBooks("Reopened from Close.");
            const nextClosed = (getActiveBooks().settings.closedThrough ?? "").trim();
            toast.success(
              nextClosed
                ? `Reopened latest close — books remain closed through ${formatDate(nextClosed)}.`
                : "All periods are now open. Reopen is on the audit.",
            );
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not reopen.");
          }
          setReopening(false);
        }}
      />
    </div>
    </AppShell>
  );
}


function useTapOpens() {
  const [tap, setTap] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(hover: none)");
    const sync = () => setTap(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return tap;
}


/** Close lists: fill the card; one flex col absorbs leftover (sheet-style sum-width left a void). */
function closeListTableStyle(tableWidth: number): CSSProperties {
  const w = Math.max(tableWidth, 1);
  return { width: `max(100%, ${w}px)`, minWidth: "100%" };
}

function closeColClass(id: string, flexId: string) {
  return id === flexId ? "col-flex" : listColClass(id);
}

function closeColWidthStyle(id: string, width: number, flexId: string): CSSProperties | undefined {
  if (id === flexId) return { minWidth: width, width: "100%" };
  return listColWidthStyle(id, width);
}

const CHECK_COLS = { check: 200, status: 136, detail: 340, actions: 144 } as const;
const CHECK_CHIPS = [
  { id: "check", label: "Check" },
  { id: "status", label: "Status" },
  { id: "detail", label: "Detail" },
] as const;
const CHECK_VIS_IDS = CHECK_CHIPS.map((c) => c.id);

function formatAuditAction(action: string): string {
  const clean = action.replace(/[_-]+/g, " ").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "—";
}

function ChecklistTable({
  items,
  onPostDue,
  dueLabel,
  layout = "list",
  vis,
  sort,
  registerFit,
  registerReset,
}: {
  items: CloseCheck[];
  onPostDue?: () => void;
  dueLabel?: string;
  layout?: "list" | "grid";
  vis: ReturnType<typeof useColVisible>;
  sort: EntrySort<CloseCheck>;
  registerFit?: (fn: () => void) => void;
  registerReset?: (fn: () => void) => void;
}) {
  const cols = useColWidths("prowtege-close-check-cols-v2", CHECK_COLS, { min: 110 });
  const colAligns = useColAligns("prowtege-close-check-col-aligns-v2", Object.keys(CHECK_COLS) as Array<keyof typeof CHECK_COLS>, { detail: "left" });
  const gridRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const tapOpens = useTapOpens();
  const openCheck = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      if (item?.href) navigate({ to: item.href });
    },
    [items, navigate],
  );
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((i) => i.id),
    onOpen: openCheck,
  });
  const { openMenu } = useContextMenu();

  function openCheckMenu(e: React.MouseEvent, item: CloseCheck) {
    openMenu(e, [
      ...(item.href
        ? [
            {
              id: "open",
              label: "Open section",
              onSelect: () => navigate({ to: item.href! }),
            },
          ]
        : []),
      ...(item.id === "recurring" && onPostDue && dueLabel
        ? [
            {
              id: "post-due",
              label: `Post due (${dueLabel})`,
              onSelect: () => onPostDue(),
            },
          ]
        : []),
      {
        id: "copy-check",
        label: "Copy check detail",
        onSelect: () => void copyText(`${item.label} — ${item.detail}`, "Checklist item"),
      },
    ]);
  }
  function fit(id: keyof typeof CHECK_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  registerFit?.(() => {
    for (const c of CHECK_CHIPS) {
      if (vis.on[c.id] !== false) fit(c.id, c.label);
    }
  });
  registerReset?.(() => cols.resetWidths());
  if (layout === "grid") {
    return (
      <div className="item-cards">
        {sort.sorted.length === 0 ? (
          <p className="px-4 py-6 text-center text-muted-foreground">Nothing in this filter.</p>
        ) : (
          sort.sorted.map((item) => {
            const open = item.href ? () => navigate({ to: item.href! }) : undefined;
            return (
              <div
                key={item.id}
                className={cn("item-card", open && "cursor-pointer")}
                data-row-id={item.id}
                role={open ? "button" : undefined}
                tabIndex={open ? 0 : undefined}
                title={open ? "Tap to open" : undefined}
                onClick={open}
                onContextMenu={(e) => openCheckMenu(e, item)}
                onKeyDown={
                  open
                    ? (e) => {
                        if (e.key !== "Enter" || e.currentTarget !== e.target) return;
                        e.preventDefault();
                        open();
                      }
                    : undefined
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="item-card-title block min-w-0 flex-1 break-words font-medium">{item.label}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge
                      variant={item.ok ? "cleared" : "partial"}
                      className={item.ok ? "shrink-0 bg-credit/15 text-credit" : "shrink-0 bg-warning/15 text-warning"}
                    >
                      {item.ok ? "Clear" : "Blocked"}
                    </Badge>
                    <CardMoreButton onMenu={(e) => openCheckMenu(e, item)} label={`Actions for ${item.label}`} />
                  </div>
                </div>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                  <span className="item-card-meta min-w-0 break-words text-muted-foreground">{item.detail}</span>
                  {item.id === "recurring" && !item.ok && onPostDue ? (
                    <Button
                      size="sm"
                      className="shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPostDue();
                      }}
                    >
                      {dueLabel || "Post due"}
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  }
  const visibleCheckIds = (["check", "status", "detail"] as const).filter((id) => vis.on[id] !== false);
  const flexId = vis.on.detail !== false ? "detail" : (visibleCheckIds[visibleCheckIds.length - 1] ?? "check");
  return (
    <ListCard
      ref={pointer.bindContainer(gridRef)}
      tabIndex={0}
      className="outline-none"
      onMouseDown={(e) => {
        const t = e.target as HTMLElement | null;
        if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
        (e.currentTarget as HTMLElement).focus({ preventScroll: true });
      }}
    >
      <table ref={cols.tableRef} className="text-sm" style={closeListTableStyle(cols.tableWidth)}>
        <colgroup>
          {visibleCheckIds.map((id) => (
            <col key={id} className={closeColClass(id, flexId)} style={closeColWidthStyle(id, cols.widths[id], flexId)} data-col={id} />
          ))}
          <col className="col-actions" style={listColWidthStyle("actions", cols.widths.actions)} data-col="actions" />
        </colgroup>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            {vis.on.check !== false ? (
              <SortHeader label="Check" column="check" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.check} onWidth={(n) => cols.setWidth("check", n)} onFit={() => fit("check", "Check")} align={colAligns.aligns.check ?? "center"} onAlign={(a) => colAligns.setAlign("check", a)} fill={flexId === "check"} />
            ) : null}
            {vis.on.status !== false ? (
              <SortHeader label="Status" column="status" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.status} onWidth={(n) => cols.setWidth("status", n)} onFit={() => fit("status", "Status")} className="whitespace-nowrap" align={colAligns.aligns.status ?? "center"} onAlign={(a) => colAligns.setAlign("status", a)} fill={flexId === "status"} />
            ) : null}
            {vis.on.detail !== false ? (
              <SortHeader label="Detail" column="detail" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.detail} onWidth={(n) => cols.setWidth("detail", n)} onFit={() => fit("detail", "Detail")} align={colAligns.aligns.detail ?? "left"} onAlign={(a) => colAligns.setAlign("detail", a)} fill />
            ) : null}
            <ActionsHeader width={cols.widths.actions} onWidth={(n) => cols.setWidth("actions", n)} onFit={() => fit("actions", "Actions")} />
          </tr>
        </thead>
        <tbody>
          {sort.sorted.length === 0 ? (
            <tr>
              <td colSpan={visibleCheckIds.length + 1} className="px-4 py-6 text-center text-muted-foreground">
                Nothing in this filter.
              </td>
            </tr>
          ) : (
            sort.sorted.map((item) => (
              <tr
                key={item.id}
                className={cn("border-b border-border/70 last:border-0", item.href && "cursor-pointer")}
                data-focused={pointer.activeId === item.id ? "true" : undefined}
                data-row-id={item.id}
                aria-current={pointer.activeId === item.id ? "true" : undefined}
                onContextMenu={(e) => openCheckMenu(e, item)}
                title={
                  item.href
                    ? tapOpens
                      ? "Tap to open"
                      : "Double-tap, double-click, or press Enter to open"
                    : undefined
                }
                onClick={(e) => {
                  pointer.setActiveId(item.id);
                  if (item.href && tapOpens) {
                    e.preventDefault();
                    navigate({ to: item.href });
                  }
                }}
                onDoubleClick={() => {
                  if (item.href) navigate({ to: item.href });
                }}
              >
                {vis.on.check !== false ? (
                  <td className={cn("px-4 py-3 font-medium", alignClass(colAligns.aligns.check ?? "center"))} data-col="check" data-align={colAligns.aligns.check ?? "center"}>{item.label}</td>
                ) : null}
                {vis.on.status !== false ? (
                  <td className={cn("px-4 py-3", alignClass(colAligns.aligns.status ?? "center"))} data-col="status" data-align={colAligns.aligns.status ?? "center"}>
                    <Badge
                      variant={item.ok ? "cleared" : "partial"}
                      className={item.ok ? "bg-credit/15 text-credit" : "bg-warning/15 text-warning"}
                    >
                      {item.ok ? "Clear" : "Blocked"}
                    </Badge>
                  </td>
                ) : null}
                {vis.on.detail !== false ? (
                  <td className={cn("px-4 py-3", alignClass(colAligns.aligns.detail ?? "left"))} data-col="detail" data-align={colAligns.aligns.detail ?? "left"}>
                    {item.href ? (
                      <Link to={item.href} className="underline-offset-2 hover:underline" onClick={(e) => e.stopPropagation()}>
                        {item.detail}
                      </Link>
                    ) : (
                      item.detail
                    )}
                  </td>
                ) : null}
                <td className="px-3 py-3 text-center" data-col="actions">
                  {item.id === "recurring" && !item.ok && onPostDue ? (
                    <RowActions
                      primary={
                        <Button
                          size="row"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPostDue();
                          }}
                        >
                          {dueLabel || "Post due"}
                        </Button>
                      }
                    />
                  ) : item.href ? (
                    <RowActions
                      primary={
                        <Button
                          size="row"
                          variant="outline"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate({ to: item.href! });
                          }}
                        >
                          Review
                        </Button>
                      }
                    />
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </ListCard>
  );
}

function SnapshotTable({
  banks,
  currency,
}: {
  banks: Array<{ bankId: string; nickname: string; balance: number; lastStatementDate: string }>;
  currency: string;
}) {
  return (
    <SmartDataTable
      storageKey="prowtege-close-snap"
      rows={banks}
      rowKey={(b) => b.bankId}
      defaultSortKey="bank"
      searchPlaceholder="Search snapshot bank…"
      searchText={(b) => `${b.nickname} ${b.lastStatementDate || ""}`}
      columns={[
        { id: "bank", label: "Bank", defaultWidth: 220, fill: true, sortValue: (b) => b.nickname, render: (b) => b.nickname },
        {
          id: "balance",
          label: "Balance",
          defaultWidth: 160,
          sortValue: (b) => b.balance,
          cellClassName: "tabular-nums whitespace-nowrap font-medium",
          render: (b) => <Money amount={b.balance} currency={currency} />,
        },
        {
          id: "statement",
          label: "Statement",
          defaultWidth: 150,
          sortValue: (b) => b.lastStatementDate || "",
          cellClassName: "tabular-nums",
          render: (b) => (b.lastStatementDate ? formatDate(b.lastStatementDate) : "—"),
        },
      ]}
      renderCard={(b) => ({
        title: b.nickname,
        subtitle: b.lastStatementDate ? `Statement ${formatDate(b.lastStatementDate)}` : "No statement",
        amountLabel: "Balance",
        amount: <Money amount={b.balance} currency={currency} />,
      })}
    />
  );
}

function AuditTable({ rows }: { rows: AuditEvent[] }) {
  const [action, setAction] = useState("all");
  const actions = useMemo(() => {
    const set = new Set(rows.map((r) => r.action).filter(Boolean));
    return ["all", ...[...set].sort()];
  }, [rows]);
  const filtered = useMemo(
    () => (action === "all" ? rows : rows.filter((ev) => ev.action === action)),
    [rows, action],
  );
  return (
    <SmartDataTable
      storageKey="prowtege-close-audit"
      rows={filtered}
      rowKey={(ev) => ev.id}
      defaultSortKey="when"
      defaultSortDir="desc"
      searchPlaceholder="Search audit events…"
      searchText={(ev) => [ev.who, ev.action, ev.detail, ev.old, ev.new, new Date(ev.at).toLocaleString()].join(" ")}
      selects={[
        {
          label: "Action",
          value: action,
          options: actions.map((id) => ({ value: id, label: id === "all" ? "All actions" : formatAuditAction(id) })),
          onChange: setAction,
        },
      ]}
      onClearFilters={() => setAction("all")}
      empty="No events match."
      columns={[
        { id: "when", label: "When", defaultWidth: 170, sortValue: (e) => e.at, cellClassName: "whitespace-nowrap tabular-nums", render: (e) => new Date(e.at).toLocaleString() },
        { id: "who", label: "Who", defaultWidth: 120, sortValue: (e) => e.who, render: (e) => e.who || runtimeDevicePhrase() },
        {
          id: "action",
          label: "Action",
          defaultWidth: 130,
          sortValue: (e) => e.action,
          render: (e) => <Badge variant="default">{formatAuditAction(e.action)}</Badge>,
        },
        { id: "detail", label: "Detail", defaultWidth: 260, fill: true, sortValue: (e) => e.detail, render: (e) => e.detail },
        { id: "old", label: "Old", defaultWidth: 130, sortValue: (e) => e.old, render: (e) => e.old || "—" },
        { id: "next", label: "New", defaultWidth: 130, sortValue: (e) => e.new, render: (e) => e.new || "—" },
      ]}
      renderCard={(e) => ({
        title: e.detail || formatAuditAction(e.action),
        subtitle: `${new Date(e.at).toLocaleString()} · ${e.who || runtimeDevicePhrase()}`,
        badge: <Badge variant="default">{formatAuditAction(e.action)}</Badge>,
        details: e.old || e.new ? [{ label: "Old", value: e.old || "—" }, { label: "New", value: e.new || "—" }] : undefined,
      })}
    />
  );
}
