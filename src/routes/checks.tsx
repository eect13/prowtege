import { createFileRoute } from "@tanstack/react-router";
import { DateInput } from "@/components/date-input";
import { PartyCombo } from "@/components/party-combo";
import { BankCombo } from "@/components/bank-combo";
import { AccountCombo } from "@/components/account-combo";
import { DocCards } from "@/components/doc-cards";
import { ListViewMenu } from "@/components/list-view-menu";
import { useListView } from "@/components/view-toggle";
import { Plus, Printer, Copy, ExternalLink, Trash2 } from "lucide-react";
import { useCallback, useDeferredValue, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { CsvButton } from "@/components/export-menu";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue, useListPeriod } from "@/components/list-filters";
import { useReportViewCount } from "@/components/status-bar";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { RowActions } from "@/components/row-actions";
import { Field } from "@/components/field";
import { ListPrint } from "@/components/list-print";
import { Money } from "@/components/money";
import { requestPrint } from "@/components/print-preview";
import { CheckStatusControl } from "@/components/check-status-menu";
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { computeTaxSplitCents, TaxControl, type TaxMode } from "@/components/tax-control";
import { checkRegisterRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  formatDate,
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { openProps, openTxn, stopOpen } from "@/lib/finance/open-record";
import {
  detectPreSaveDuplicate,
  nextUnusedCheckNumber,
  type DuplicateMatch,
} from "@/lib/finance/register";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { isEmployeeShadowVendor } from "@/lib/finance/types";
import { EMPTY_VENDOR, type CheckRecord } from "@/lib/finance/types";

export const Route = createFileRoute("/checks")({ component: ChecksPage });

const CHK_COLS = {
  number: 100,
  payee: 200,
  bank: 128,
  issued: 118,
  amount: 128,
  status: 140,
  actions: 120,
} as const;

const CHK_SORT = [
  { value: "issued:desc", label: "Date · newest" },
  { value: "issued:asc", label: "Date · oldest" },
  { value: "number:asc", label: "Check number" },
  { value: "payee:asc", label: "Payee A–Z" },
  { value: "amount:desc", label: "Amount high–low" },
];

const CHK_CHIPS = [
  { id: "number", label: "Number" },
  { id: "payee", label: "Payee" },
  { id: "bank", label: "Bank" },
  { id: "issued", label: "Date" },
  { id: "amount", label: "Amount" },
  { id: "status", label: "Status" },
] as const;
const CHK_VIS_IDS = CHK_CHIPS.map((c) => c.id);

function ChecksPage() {
  const data = useFinanceData();
  const { openMenu } = useContextMenu();
  const issueCheck = useFinanceStore((s) => s.issueCheck);
  const addVendor = useFinanceStore((s) => s.addVendor);
  const setCheckStatus = useFinanceStore((s) => s.setCheckStatus);
  const removeCheck = useFinanceStore((s) => s.removeCheck);
  const expenseAccounts = data.accounts.filter((a) => !a.bankId && a.type === "expense");
  const defaultBankId =
    data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
    data.banks.find((b) => !b.archived)?.id ??
    "";
  const defaultExpenseId = expenseAccounts[0]?.id ?? data.accounts.find((a) => !a.bankId)?.id ?? "";

  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pendingDup, setPendingDup] = useState<DuplicateMatch | null>(null);
  const [bankFilter, setBankFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "cleared" | "voided" | "bounced"
  >("all");
  const period = useListPeriod("all");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [view, setView] = useListView("checks");
  const [deleting, setDeleting] = useState<CheckRecord | null>(null);
  const [form, setForm] = useState({
    bankId: defaultBankId,
    checkNumber: "",
    payee: "",
    vendorId: "",
    issueDate: todayIso(),
    postDate: todayIso(),
    amount: "",
    memo: "",
    accountId: defaultExpenseId,
    taxOn: false,
    taxMode: "exclusive" as TaxMode,
    taxRate: String(data.settings.defaultTaxRate),
  });

  function openIssueCheck() {
    const today = todayIso();
    setSubmitted(false);
    setPendingDup(null);
    setForm({
      bankId: defaultBankId,
      checkNumber: "",
      payee: "",
      vendorId: "",
      issueDate: today,
      postDate: today,
      amount: "",
      memo: "",
      accountId: defaultExpenseId,
      taxOn: false,
      taxMode: "exclusive",
      taxRate: String(data.settings.defaultTaxRate),
    });
    setOpen(true);
  }

  function commitCheck(bypassDuplicate = false) {
    setSubmitted(true);
    try {
      const payee =
        (form.vendorId ? data.vendors.find((v) => v.id === form.vendorId)?.name : undefined) ??
        form.payee.trim();
      if (!payee) {
        toast.error("Enter a payee name or pick a vendor.");
        return;
      }
      const parsed = parseStrictAmountCents(form.amount);
      if (!parsed.ok) {
        toast.error(parsed.error);
        return;
      }
      const taxRate =
        data.settings.taxEnabled && form.taxOn ? Math.max(0, Number(form.taxRate) || 0) : 0;
      const totalCents = computeTaxSplitCents(parsed.cents, taxRate, form.taxMode).totalCents;
      const effectiveCheckNum = form.checkNumber.trim() || nextUnusedCheckNumber(data, form.bankId);
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: form.bankId,
          date: form.issueDate,
          amount: totalCents,
          direction: "out",
          party: payee,
          kind: "check",
          refKind: "check",
          refNumber: effectiveCheckNum,
        });
        if (dup) {
          setPendingDup(dup);
          return;
        }
      }
      const bankName = idx.banksById.get(form.bankId)?.nickname ?? "bank";
      issueCheck({
        bankId: form.bankId,
        checkNumber: effectiveCheckNum,
        payee,
        issueDate: form.issueDate,
        postDate: form.postDate || form.issueDate,
        amount: totalCents,
        memo: form.memo,
        accountId: form.accountId,
        ...(taxRate > 0 ? { taxRate } : {}),
        ...(form.vendorId ? { vendorId: form.vendorId } : {}),
      });
      setSubmitted(false);
      setOpen(false);
      toast.success(
        `Check #${effectiveCheckNum} — ${formatMoney(totalCents, data.settings.currency)} drawn from ${bankName} to ${payee}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not issue check.");
    }
  }

  const effectiveBankFilter =
    bankFilter === "all" || data.banks.some((b) => b.id === bankFilter) ? bankFilter : "all";

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return data.checks
      .filter((c) => (effectiveBankFilter === "all" ? true : c.bankId === effectiveBankFilter))
      .filter((c) => (statusFilter === "all" ? true : c.status === statusFilter))
      .filter((c) => period.inRange(c.issueDate))
      .filter((c) =>
        !q ? true : [c.checkNumber, c.payee, c.memo].join(" ").toLowerCase().includes(q),
      );
  }, [data.checks, effectiveBankFilter, statusFilter, deferredQuery, period]);
  const outsideOpenCount = useMemo(
    () =>
      data.checks.filter(
        (c) =>
          c.status === "pending" &&
          (effectiveBankFilter === "all" || c.bankId === effectiveBankFilter) &&
          !period.inRange(c.issueDate),
      ).length,
    [data.checks, effectiveBankFilter, period],
  );

  const idx = getFinanceIndex(data);
  const getters = useMemo(
    () => ({
      number: (c: CheckRecord) => c.checkNumber,
      payee: (c: CheckRecord) => c.payee,
      bank: (c: CheckRecord) => idx.banksById.get(c.bankId)?.nickname ?? "",
      issued: (c: CheckRecord) => c.issueDate,
      amount: (c: CheckRecord) => c.amount,
      status: (c: CheckRecord) => c.status,
    }),
    [idx],
  );
  const sort = useEntrySort(filtered, "issued", getters, "desc");
  useReportViewCount("checks", sort.sorted.length);
  const cols = useColWidths("prowtege-checks-cols", CHK_COLS);
  const vis = useColVisible("prowtege-checks-vis", CHK_VIS_IDS);
  const gridRef = useRef<HTMLDivElement>(null);
  const openCheck = useCallback((id: string) => openTxn("check", id), []);
  function checkContextMenu(e: React.MouseEvent, check: CheckRecord) {
    const locked =
      check.status === "voided" || check.status === "bounced" || check.recon === "reconciled";
    const items: ContextMenuEntry[] = [
      {
        label: "Open / Edit",
        icon: <ExternalLink className="size-3.5" />,
        onSelect: () => openTxn("check", check.id),
      },
      ...(check.vendorId
        ? [{ label: "Open vendor", onSelect: () => openTxn("vendor", check.vendorId!) }]
        : []),
      ...(!locked
        ? [
            "separator" as const,
            ...(check.status !== "cleared"
              ? [
                  {
                    label: "Mark Cleared",
                    onSelect: () => {
                      try {
                        setCheckStatus(check.id, "cleared");
                        toast.success("Check cleared.");
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : "Could not update check.");
                      }
                    },
                  },
                ]
              : [
                  {
                    label: "Mark Pending",
                    onSelect: () => {
                      try {
                        setCheckStatus(check.id, "pending");
                        toast.success("Check marked pending.");
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : "Could not update check.");
                      }
                    },
                  },
                ]),
            {
              label: "Bounce check",
              onSelect: () => {
                try {
                  setCheckStatus(check.id, "bounced");
                  toast.success("Check marked bounced.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not bounce check.");
                }
              },
            },
            {
              label: "Void check",
              destructive: true,
              onSelect: () => {
                try {
                  setCheckStatus(check.id, "voided");
                  toast.success("Check voided.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not void check.");
                }
              },
            },
          ]
        : []),
      "separator",
      ...copyMoneyEntries(check.amount, data.settings.currency, "check amount"),
      {
        label: "Copy check #",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(check.checkNumber, "check number"),
      },
      {
        label: "Copy payee",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(check.payee, "payee"),
      },
      ...(check.recon !== "reconciled"
        ? [
            "separator" as const,
            {
              label: "Delete check",
              icon: <Trash2 className="size-3.5" />,
              destructive: true,
              onSelect: () => setDeleting(check),
            },
          ]
        : []),
    ];
    openMenu(e, items);
  }
  const colAligns = useColAligns(
    "prowtege-checks-col-aligns",
    Object.keys(CHK_COLS) as Array<keyof typeof CHK_COLS>,
  );
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((c) => c.id),
    onOpen: openCheck,
  });
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
    48,
    view === "list",
  );
  function fit(id: keyof typeof CHK_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    (Object.keys(CHK_COLS) as Array<keyof typeof CHK_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, CHK_CHIPS.find((c) => c.id === id)?.label ?? "Actions");
    });
  }

  return (
    <AppShell
      title="Check register"
      description="Issue, post-date, clear, void, or bounce. Pending checks stay visible until they hit the bank."
      wide
      actions={
        <>
          <CsvButton
            filename="check-register.csv"
            rows={() => checkRegisterRows({ ...data, checks: sort.sorted })}
            visible={vis.on}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button onClick={openIssueCheck}>
            <Plus />
            Issue check
          </Button>
        </>
      }
    >
      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search check or payee"
        label="Search checks"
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
              label: "Bank",
              value: effectiveBankFilter,
              options: [
                { value: "all", label: "All banks" },
                ...data.banks.map((b) => ({ value: b.id, label: b.nickname })),
              ],
              onChange: setBankFilter,
            },
            {
              label: "Status",
              value: statusFilter,
              options: [
                { value: "all", label: "All" },
                { value: "pending", label: "Pending" },
                { value: "cleared", label: "Cleared" },
                { value: "voided", label: "Voided" },
                { value: "bounced", label: "Bounced" },
              ],
              onChange: (v) => setStatusFilter(v as typeof statusFilter),
            },
          ]}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={CHK_SORT}
          onSort={(v) => applySortValue(sort.set, v)}
          onClear={() => {
            setBankFilter("all");
            setStatusFilter("all");
            period.reset();
          }}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(CHK_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>

      {outsideOpenCount > 0 ? (
        <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          <span>
            {outsideOpenCount} pending {outsideOpenCount === 1 ? "check sits" : "checks sit"}{" "}
            outside this date period.
          </span>
          <button
            type="button"
            className="font-medium underline underline-offset-2 hover:opacity-80"
            onClick={() => period.applyPreset("all")}
          >
            Show all dates
          </button>
        </div>
      ) : null}

      {view === "grid" ? (
        <DocCards
          empty={
            data.checks.length === 0 ? "No checks yet." : "No checks match this search or filter."
          }
          rows={sort.sorted.map((check) => ({
            id: check.id,
            title: `#${check.checkNumber} · ${check.payee}`,
            meta: [
              formatDate(check.issueDate),
              idx.banksById.get(check.bankId)?.nickname,
              check.memo?.trim(),
            ]
              .filter(Boolean)
              .join(" · "),
            amount: check.amount,
            currency: data.settings.currency,
            status: (
              <CheckStatusControl
                status={check.status}
                recon={check.recon ?? "pending"}
                onSetStatus={(next) => {
                  try {
                    setCheckStatus(check.id, next);
                    if (next === "voided") toast.success("Check voided and reversed.");
                    else if (next === "bounced") toast.success("Marked bounced and reversed.");
                    else if (next === "cleared") toast.success("Cleared.");
                    else toast.success("Pending.");
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not update status.");
                  }
                }}
              />
            ),
            onOpen: () => openTxn("check", check.id),
            onContextMenu: (e) => checkContextMenu(e, check),
          }))}
        />
      ) : (
        (() => {
          const visibleChkKeys = (Object.keys(CHK_COLS) as Array<keyof typeof CHK_COLS>).filter(
            (id) => vis.on[id] !== false,
          );
          const chkColSpan = Math.max(1, visibleChkKeys.length);
          return (
            <ListCard ref={pointer.bindContainer(gridRef)} tabIndex={0} className="outline-none">
              <table
                ref={cols.tableRef}
                className="text-sm"
                style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
              >
                <colgroup>
                  {visibleChkKeys.map((id) => (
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
                    {vis.on.number !== false ? (
                      <SortHeader
                        label="Check"
                        column="number"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.number}
                        onWidth={(n) => cols.setWidth("number", n)}
                        onFit={() => fit("number", "Check")}
                        align={colAligns.aligns.number ?? "center"}
                        onAlign={(a) => colAligns.setAlign("number", a)}
                        fill={vis.on.payee === false}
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
                    {vis.on.bank !== false ? (
                      <SortHeader
                        label="Bank"
                        column="bank"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.bank}
                        onWidth={(n) => cols.setWidth("bank", n)}
                        onFit={() => fit("bank", "Bank")}
                        align={colAligns.aligns.bank ?? "center"}
                        onAlign={(a) => colAligns.setAlign("bank", a)}
                      />
                    ) : null}
                    {vis.on.issued !== false ? (
                      <SortHeader
                        label="Date"
                        column="issued"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.issued}
                        onWidth={(n) => cols.setWidth("issued", n)}
                        onFit={() => fit("issued", "Date")}
                        align={colAligns.aligns.issued ?? "center"}
                        onAlign={(a) => colAligns.setAlign("issued", a)}
                      />
                    ) : null}
                    {vis.on.amount !== false ? (
                      <SortHeader
                        label="Amount"
                        column="amount"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.amount}
                        onWidth={(n) => cols.setWidth("amount", n)}
                        onFit={() => fit("amount", "Amount")}
                        align={colAligns.aligns.amount ?? "center"}
                        onAlign={(a) => colAligns.setAlign("amount", a)}
                      />
                    ) : null}
                    {vis.on.status !== false ? (
                      <SortHeader
                        label="Status"
                        column="status"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.status}
                        onWidth={(n) => cols.setWidth("status", n)}
                        onFit={() => fit("status", "Status")}
                        align={colAligns.aligns.status ?? "center"}
                        onAlign={(a) => colAligns.setAlign("status", a)}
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
                      <td
                        colSpan={chkColSpan}
                        className="px-4 py-8 text-center text-muted-foreground"
                      >
                        {data.checks.length === 0
                          ? "No checks yet."
                          : "No checks match this search or filter."}
                      </td>
                    </tr>
                  ) : (
                    <>
                      <VirtPad height={listVirt.padTop} colSpan={chkColSpan} />
                      {listVirt.items.map((v) => {
                        const check = sort.sorted[v.index];
                        if (!check) return null;
                        const bank = idx.banksById.get(check.bankId);
                        const applyStatus = (next: typeof check.status) => {
                          try {
                            setCheckStatus(check.id, next);
                            if (next === "voided") toast.success("Check voided and reversed.");
                            else if (next === "bounced")
                              toast.success("Marked bounced and reversed.");
                            else if (next === "cleared") toast.success("Cleared.");
                            else toast.success("Pending.");
                          } catch (err) {
                            toast.error(
                              err instanceof Error ? err.message : "Could not update status.",
                            );
                          }
                        };
                        const rowActions =
                          check.recon === "reconciled" ? null : (
                            <RowActions
                              items={[
                                {
                                  label: "Delete",
                                  danger: true,
                                  onSelect: () => setDeleting(check),
                                },
                              ]}
                            />
                          );
                        return (
                          <tr
                            key={check.id}
                            className="border-b border-border/70 last:border-0"
                            data-active={pointer.activeId === check.id ? "true" : undefined}
                            data-focused={pointer.activeId === check.id ? "true" : undefined}
                            data-row-id={check.id}
                            aria-current={pointer.activeId === check.id ? "true" : undefined}
                            {...openProps("check", check.id)}
                            onClick={() => pointer.setActiveId(check.id)}
                            onContextMenu={(e) => {
                              pointer.setActiveId(check.id);
                              checkContextMenu(e, check);
                            }}
                          >
                            {vis.on.number !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 tabular-nums font-medium",
                                  alignClass(colAligns.aligns.number ?? "center"),
                                )}
                                data-col="number"
                                data-align={colAligns.aligns.number ?? "center"}
                              >
                                #{check.checkNumber}
                              </td>
                            ) : null}
                            {vis.on.payee !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.payee ?? "center"),
                                )}
                                data-col="payee"
                                data-align={colAligns.aligns.payee ?? "center"}
                              >
                                <p>{check.payee}</p>
                                {check.memo ? (
                                  <p className="text-xs text-muted-foreground">{check.memo}</p>
                                ) : null}
                              </td>
                            ) : null}
                            {vis.on.bank !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 text-muted-foreground",
                                  alignClass(colAligns.aligns.bank ?? "center"),
                                )}
                                data-col="bank"
                                data-align={colAligns.aligns.bank ?? "center"}
                              >
                                {bank?.nickname}
                              </td>
                            ) : null}
                            {vis.on.issued !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 whitespace-nowrap",
                                  alignClass(colAligns.aligns.issued ?? "center"),
                                )}
                                data-col="issued"
                                data-align={colAligns.aligns.issued ?? "center"}
                              >
                                {formatDate(check.issueDate)}
                              </td>
                            ) : null}
                            {vis.on.amount !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.amount ?? "center"),
                                )}
                                data-col="amount"
                                data-align={colAligns.aligns.amount ?? "center"}
                              >
                                <Money amount={check.amount} currency={data.settings.currency} />
                              </td>
                            ) : null}
                            {vis.on.status !== false ? (
                              <td
                                className={cn(
                                  "px-3 py-3",
                                  alignClass(colAligns.aligns.status ?? "center"),
                                )}
                                data-col="status"
                                data-align={colAligns.aligns.status ?? "center"}
                                onClick={stopOpen}
                                onPointerDown={stopOpen}
                                onDoubleClick={stopOpen}
                              >
                                <div className="flex w-full items-center justify-center gap-1.5">
                                  <CheckStatusControl
                                    status={check.status}
                                    recon={check.recon ?? "pending"}
                                    onSetStatus={applyStatus}
                                  />
                                </div>
                              </td>
                            ) : null}
                            {vis.on.actions !== false ? (
                              <td
                                className="col-actions"
                                data-col="actions"
                                onClick={stopOpen}
                                onDoubleClick={stopOpen}
                              >
                                {rowActions}
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                      <VirtPad height={listVirt.padBottom} colSpan={chkColSpan} />
                    </>
                  )}
                </tbody>
              </table>
            </ListCard>
          );
        })()
      )}
      <ListPrint
        title="Check register"
        visible={vis.on}
        columns={[
          { key: "number", label: "Check" },
          { key: "payee", label: "Payee" },
          { key: "bank", label: "Bank" },
          { key: "issued", label: "Issued" },
          { key: "amount", label: "Amount", align: "right" },
          { key: "status", label: "Status" },
        ]}
        rows={() =>
          sort.sorted.map((c) => ({
            number: `#${c.checkNumber}`,
            payee: c.payee,
            bank: idx.banksById.get(c.bankId)?.nickname ?? "",
            issued: formatDate(c.issueDate),
            amount: formatMoney(c.amount, data.settings.currency),
            status:
              c.recon === "reconciled"
                ? "Reconciled"
                : c.status.charAt(0).toUpperCase() + c.status.slice(1),
          }))
        }
      />

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setSubmitted(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Issue a check</DialogTitle>
            <DialogDescription>
              Posts the expense immediately. Status stays pending until you clear it.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Bank">
              <BankCombo
                valueId={form.bankId}
                onChoose={(id) => setForm({ ...form, bankId: id })}
                placeholder="Type a bank"
              />
            </Field>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <Field label="Check number">
                <Input
                  value={form.checkNumber}
                  onChange={(e) => setForm({ ...form, checkNumber: e.target.value })}
                  placeholder={`Auto (#${nextUnusedCheckNumber(data, form.bankId)})`}
                />
              </Field>
              <Field label="Amount">
                <Input
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
            </div>
            <Field label="Payee (vendor or one-time payee)">
              <PartyCombo
                items={data.vendors.filter((v) => !isEmployeeShadowVendor(v))}
                valueId={form.vendorId}
                valueName={
                  form.vendorId
                    ? (data.vendors.find((v) => v.id === form.vendorId)?.name ?? form.payee)
                    : form.payee
                }
                label="Payee"
                placeholder="Type any payee or pick a vendor"
                invalid={submitted && !form.vendorId && !form.payee.trim()}
                onChoose={(id, name) => setForm({ ...form, vendorId: id, payee: name })}
                onName={(payee) => setForm({ ...form, payee, vendorId: "" })}
                onCreate={(name) => {
                  const id = newId();
                  addVendor({ ...EMPTY_VENDOR, id, name });
                  return { id, name };
                }}
              />
            </Field>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <Field label="Date">
                <DateInput
                  value={form.issueDate}
                  onChange={(issueDate) =>
                    setForm((prev) => ({
                      ...prev,
                      issueDate,
                      postDate: prev.postDate === prev.issueDate ? issueDate : prev.postDate,
                    }))
                  }
                />
              </Field>
              <Field label="Post date">
                <DateInput
                  value={form.postDate}
                  onChange={(postDate) => setForm((prev) => ({ ...prev, postDate }))}
                />
              </Field>
            </div>
            <Field label="Charge to account">
              <AccountCombo
                valueId={form.accountId}
                onChoose={(id) => setForm({ ...form, accountId: id })}
                type={["expense", "asset", "liability", "equity"]}
                label="Account"
              />
            </Field>
            <Field label="Memo">
              <Input
                value={form.memo}
                onChange={(e) => setForm({ ...form, memo: e.target.value })}
              />
            </Field>
            <TaxControl
              enabled={Boolean(data.settings.taxEnabled)}
              checked={form.taxOn}
              onCheckedChange={(taxOn) => setForm({ ...form, taxOn })}
              taxRate={Number(form.taxRate) || 0}
              onTaxRateChange={(r) => setForm({ ...form, taxRate: String(r) })}
              defaultRate={data.settings.defaultTaxRate}
              mode={form.taxMode}
              onModeChange={(taxMode) => setForm({ ...form, taxMode })}
              amountCents={parseAmountToCents(form.amount) || 0}
              currency={data.settings.currency}
              label="Add Input VAT"
              taxLabel="Input VAT"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => commitCheck(false)}>Issue check</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DuplicateWarningDialog
        match={pendingDup}
        currency={data.settings.currency}
        onCancel={() => setPendingDup(null)}
        onUseNextNumber={(nextNum) => {
          setForm((prev) => ({ ...prev, checkNumber: nextNum }));
          setPendingDup(null);
        }}
        onConfirm={() => {
          setPendingDup(null);
          commitCheck(true);
        }}
      />

      <ConfirmDelete
        open={Boolean(deleting)}
        title="Delete check?"
        body="Removes this check and takes it off the ledger so you can issue it again."
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          try {
            removeCheck(deleting.id);
            toast.success("Check deleted.");
            setDeleting(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(null);
          }
        }}
      />
    </AppShell>
  );
}
