import { createFileRoute } from "@tanstack/react-router";
import { DateInput } from "@/components/date-input";
import { PartyCombo } from "@/components/party-combo";
import { BankCombo } from "@/components/bank-combo";
import { AccountCombo } from "@/components/account-combo";
import { DocCards } from "@/components/doc-cards";
import { ListViewMenu } from "@/components/list-view-menu";
import { useListView } from "@/components/view-toggle";
import { Copy, ExternalLink, Plus, Printer, Trash2 } from "lucide-react";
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
import { DragHandle } from "@/components/drag-handle";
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
import { BillBadge } from "@/components/status-badge";
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { cn } from "@/lib/utils";
import { useRowDrag } from "@/components/use-row-drag";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { billRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  addDaysIso,
  dueDateFromTerms,
  formatDate,
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { billBalance, invoiceTax } from "@/lib/finance/ledger";
import { detectPreSaveDuplicate, type DuplicateMatch } from "@/lib/finance/register";
import { openProps, openTxn, stopOpen } from "@/lib/finance/open-record";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { isEmployeeShadowVendor } from "@/lib/finance/types";
import { EMPTY_VENDOR, type Bill } from "@/lib/finance/types";

export const Route = createFileRoute("/bills")({ component: BillsPage });

const BILL_COLS = {
  number: 128,
  vendor: 180,
  date: 118,
  due: 118,
  amount: 120,
  balance: 120,
  status: 118,
  actions: 220,
} as const;

const BILL_SORT = [
  { value: "date:desc", label: "Date · newest" },
  { value: "date:asc", label: "Date · oldest" },
  { value: "number:asc", label: "Number" },
  { value: "vendor:asc", label: "Vendor A–Z" },
  { value: "due:asc", label: "Due · soonest" },
  { value: "balance:desc", label: "Balance high–low" },
];

const BILL_CHIPS = [
  { id: "number", label: "Number" },
  { id: "vendor", label: "Vendor" },
  { id: "date", label: "Date" },
  { id: "due", label: "Due" },
  { id: "amount", label: "Amount" },
  { id: "balance", label: "Balance" },
  { id: "status", label: "Status" },
] as const;
const BILL_VIS_IDS = BILL_CHIPS.map((c) => c.id);

function BillsPage() {
  const data = useFinanceData();
  const { openMenu } = useContextMenu();
  const createBill = useFinanceStore((s) => s.createBill);
  const addVendor = useFinanceStore((s) => s.addVendor);
  const payBill = useFinanceStore((s) => s.payBill);
  const voidBill = useFinanceStore((s) => s.voidBill);
  const removeBill = useFinanceStore((s) => s.removeBill);
  const reorderBills = useFinanceStore((s) => s.reorderBills);
  const dragEnabled = data.settings.dragDropEnabled;
  const today = todayIso();
  const billAccounts = data.accounts.filter(
    (a) => !a.bankId && a.code !== "1200" && a.code !== "2000" && a.type !== "income",
  );
  const defaultBillAccountId =
    billAccounts.find((a) => a.type === "expense")?.id ?? billAccounts[0]?.id ?? "";

  const [createOpen, setCreateOpen] = useState(false);
  const [payId, setPayId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Bill | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [view, setView] = useListView("bills");
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "paid" | "void">("all");
  const idx = getFinanceIndex(data);
  const period = useListPeriod("month");
  const [payForm, setPayForm] = useState({ amount: "", date: today, bankId: "" });
  const [pendingPayDup, setPendingPayDup] = useState<DuplicateMatch | null>(null);
  const [dueEdited, setDueEdited] = useState(false);
  const [form, setForm] = useState({
    vendorId: "",
    date: today,
    dueDate: addDaysIso(today, 15),
    amount: "",
    accountId: defaultBillAccountId,
    memo: "",
    reference: "",
    taxRate: String(data.settings.taxEnabled ? data.settings.defaultTaxRate : 0),
    taxMode: "exclusive" as "exclusive" | "inclusive",
  });

  const getters = useMemo(
    () => ({
      order: (b: Bill) => b.sortOrder,
      number: (b: Bill) => b.number,
      vendor: (b: Bill) => idx.vendorsById.get(b.vendorId)?.name ?? "",
      date: (b: Bill) => b.date,
      due: (b: Bill) => b.dueDate,
      amount: (b: Bill) => b.amount,
      balance: (b: Bill) => billBalance(b),
      status: (b: Bill) => b.status,
    }),
    [idx],
  );
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return data.bills.filter((b) => {
      if (statusFilter === "open" && (b.status === "paid" || b.status === "void")) return false;
      if (statusFilter === "paid" && b.status !== "paid") return false;
      if (statusFilter === "void" && b.status !== "void") return false;
      if (!period.inRange(b.date)) return false;
      if (!q) return true;
      const name = idx.vendorsById.get(b.vendorId)?.name ?? "";
      return [b.number, name, b.memo, b.reference].join(" ").toLowerCase().includes(q);
    });
  }, [data.bills, idx, deferredQuery, statusFilter, period]);
  const outsideOpenCount = useMemo(
    () =>
      data.bills.filter(
        (b) =>
          b.status !== "void" &&
          b.status !== "paid" &&
          !period.inRange(b.date) &&
          billBalance(b) > 0,
      ).length,
    [data.bills, period],
  );
  const sort = useEntrySort(filtered, dragEnabled ? "order" : "date", getters, "desc");
  useReportViewCount("bills", sort.sorted.length);
  const dragOn = dragEnabled && sort.key === "order";
  const drag = useRowDrag(
    dragOn,
    sort.sorted.map((b) => b.id),
    reorderBills,
  );

  const paying = data.bills.find((b) => b.id === payId);
  const cols = useColWidths("prowtege-bills-cols", BILL_COLS);
  const vis = useColVisible("prowtege-bills-vis", BILL_VIS_IDS);
  const gridRef = useRef<HTMLDivElement>(null);
  const openBill = useCallback((id: string) => openTxn("bill", id), []);
  const colAligns = useColAligns(
    "prowtege-bills-col-aligns",
    Object.keys(BILL_COLS) as Array<keyof typeof BILL_COLS>,
  );
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((b) => b.id),
    onOpen: openBill,
  });
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
    48,
    view === "list",
  );
  function fit(id: keyof typeof BILL_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    (Object.keys(BILL_COLS) as Array<keyof typeof BILL_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, BILL_CHIPS.find((c) => c.id === id)?.label ?? "Actions");
    });
  }

  function openCreateBill() {
    const t = todayIso();
    setDueEdited(false);
    setForm({
      vendorId: "",
      date: t,
      dueDate: addDaysIso(t, 15),
      amount: "",
      accountId: defaultBillAccountId,
      memo: "",
      reference: "",
      taxRate: String(data.settings.taxEnabled ? data.settings.defaultTaxRate : 0),
      taxMode: "exclusive",
    });
    setCreateOpen(true);
  }

  function openDuplicateBill(bill: Bill) {
    const t = todayIso();
    const vendor = idx.vendorsById.get(bill.vendorId);
    setDueEdited(false);
    setForm({
      vendorId: bill.vendorId,
      date: t,
      dueDate: dueDateFromTerms(t, vendor?.terms),
      amount: (bill.amount / 100).toFixed(2),
      accountId: bill.accountId || defaultBillAccountId,
      memo: bill.memo ?? "",
      reference: "",
      taxRate: String(data.settings.taxEnabled ? (bill.taxRate ?? 0) : 0),
      taxMode: "inclusive",
    });
    setCreateOpen(true);
  }

  return (
    <AppShell
      title="Bills"
      description="Vendor invoices on accounts payable. Pay from a bank, or void and delete once reversed."
      wide
      actions={
        <>
          <CsvButton
            filename="bills.csv"
            rows={() => billRows({ ...data, bills: sort.sorted })}
            visible={vis.on}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button onClick={openCreateBill}>
            <Plus />
            New bill
          </Button>
        </>
      }
    >
      {data.vendors.every((v) => isEmployeeShadowVendor(v)) ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Type a new vendor on the bill and press Enter to add them.
        </p>
      ) : null}

      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search number or vendor"
        label="Search bills"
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
              label: "Status",
              value: statusFilter,
              options: [
                { value: "all", label: "All" },
                { value: "open", label: "Open" },
                { value: "paid", label: "Paid" },
                { value: "void", label: "Void" },
              ],
              onChange: (v) => setStatusFilter(v as typeof statusFilter),
            },
          ]}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={BILL_SORT}
          onSort={(v) => applySortValue(sort.set, v)}
          onClear={() => {
            setStatusFilter("all");
            period.reset();
          }}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(BILL_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>

      {outsideOpenCount > 0 ? (
        <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          <span>
            {outsideOpenCount} open unpaid {outsideOpenCount === 1 ? "bill sits" : "bills sit"}{" "}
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
            data.bills.length === 0 ? "No bills yet." : "No bills match this search or filter."
          }
          rows={sort.sorted.map((bill) => {
            const due = billBalance(bill);
            const overdue =
              due > 0 && bill.dueDate < today && bill.status !== "void" && bill.status !== "paid";
            const canPay = due > 0 && bill.status !== "void";
            const defaultPayBankId =
              data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
              data.banks.find((b) => !b.archived)?.id ??
              "";
            const openPay = () => {
              setPayId(bill.id);
              setPayForm({ amount: String(due / 100), date: today, bankId: defaultPayBankId });
            };
            return {
              id: bill.id,
              title: `${bill.number} · ${idx.vendorsById.get(bill.vendorId)?.name ?? "—"}`,
              meta: `${formatDate(bill.date)} · Due ${formatDate(bill.dueDate)}`,
              amount: bill.amount,
              open: due > 0 && due !== bill.amount ? due : undefined,
              currency: data.settings.currency,
              status: <BillBadge status={bill.status} overdue={overdue} />,
              actions: (
                <RowActions
                  primary={
                    canPay ? (
                      <Button type="button" size="row" variant="outline" onClick={openPay}>
                        Pay
                      </Button>
                    ) : undefined
                  }
                  primaryAsItem={canPay ? { label: "Pay", onSelect: openPay } : undefined}
                  items={[
                    { label: "Duplicate", onSelect: () => openDuplicateBill(bill) },
                    ...(bill.status !== "void"
                      ? [
                          {
                            label: "Void",
                            onSelect: () => {
                              try {
                                voidBill(bill.id);
                                toast.success("Bill voided.");
                              } catch (err) {
                                toast.error(
                                  err instanceof Error ? err.message : "Could not void bill.",
                                );
                              }
                            },
                          },
                        ]
                      : []),
                    { label: "Delete", danger: true, onSelect: () => setDeleting(bill) },
                  ]}
                />
              ),
              onOpen: () => openTxn("bill", bill.id),
              onContextMenu: (e) => {
                const items: ContextMenuEntry[] = [
                  {
                    label: "Open / Edit",
                    icon: <ExternalLink className="size-3.5" />,
                    onSelect: () => openTxn("bill", bill.id),
                  },
                  ...(canPay ? [{ label: "Pay bill…", onSelect: openPay }] : []),
                  {
                    label: "Duplicate bill…",
                    icon: <Copy className="size-3.5" />,
                    onSelect: () => openDuplicateBill(bill),
                  },
                  ...(bill.vendorId
                    ? [{ label: "Open vendor", onSelect: () => openTxn("vendor", bill.vendorId) }]
                    : []),
                  ...(bill.status !== "void"
                    ? [
                        "separator" as const,
                        {
                          label: "Void bill",
                          destructive: true,
                          onSelect: () => {
                            try {
                              voidBill(bill.id);
                              toast.success("Bill voided.");
                            } catch (err) {
                              toast.error(
                                err instanceof Error ? err.message : "Could not void bill.",
                              );
                            }
                          },
                        },
                      ]
                    : []),
                  "separator",
                  ...copyMoneyEntries(bill.amount, data.settings.currency, "bill amount"),
                  ...(due > 0 && due !== bill.amount
                    ? copyMoneyEntries(due, data.settings.currency, "balance due")
                    : []),
                  {
                    label: "Copy bill #",
                    icon: <Copy className="size-3.5" />,
                    onSelect: () => void copyText(bill.number, "bill number"),
                  },
                  "separator",
                  {
                    label: "Delete bill",
                    icon: <Trash2 className="size-3.5" />,
                    destructive: true,
                    onSelect: () => setDeleting(bill),
                  },
                ];
                openMenu(e, items);
              },
            };
          })}
        />
      ) : (
        (() => {
          const visibleBillKeys = (Object.keys(BILL_COLS) as Array<keyof typeof BILL_COLS>).filter(
            (id) => vis.on[id] !== false,
          );
          const billColSpan = Math.max(1, visibleBillKeys.length + (dragEnabled ? 1 : 0));
          return (
            <ListCard
              ref={pointer.bindContainer(gridRef)}
              tabIndex={0}
              className="doc-list outline-none"
            >
              <table
                ref={cols.tableRef}
                className="text-sm"
                style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
              >
                <colgroup>
                  {dragEnabled ? <col style={{ width: 44 }} /> : null}
                  {visibleBillKeys.map((id) => (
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
                    {dragEnabled ? (
                      <SortHeader
                        label="Order"
                        column="order"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                      />
                    ) : null}
                    {vis.on.number !== false ? (
                      <SortHeader
                        label="Number"
                        column="number"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.number}
                        onWidth={(n) => cols.setWidth("number", n)}
                        onFit={() => fit("number", "Number")}
                        align={colAligns.aligns.number ?? "center"}
                        onAlign={(a) => colAligns.setAlign("number", a)}
                        fill={vis.on.vendor === false}
                      />
                    ) : null}
                    {vis.on.vendor !== false ? (
                      <SortHeader
                        label="Vendor"
                        column="vendor"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.vendor}
                        onWidth={(n) => cols.setWidth("vendor", n)}
                        onFit={() => fit("vendor", "Vendor")}
                        align={colAligns.aligns.vendor ?? "center"}
                        onAlign={(a) => colAligns.setAlign("vendor", a)}
                        fill
                      />
                    ) : null}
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
                    {vis.on.due !== false ? (
                      <SortHeader
                        label="Due"
                        column="due"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.due}
                        onWidth={(n) => cols.setWidth("due", n)}
                        onFit={() => fit("due", "Due")}
                        align={colAligns.aligns.due ?? "center"}
                        onAlign={(a) => colAligns.setAlign("due", a)}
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
                    {vis.on.balance !== false ? (
                      <SortHeader
                        label="Balance"
                        column="balance"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.balance}
                        onWidth={(n) => cols.setWidth("balance", n)}
                        onFit={() => fit("balance", "Balance")}
                        align={colAligns.aligns.balance ?? "center"}
                        onAlign={(a) => colAligns.setAlign("balance", a)}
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
                        colSpan={billColSpan}
                        className="px-4 py-8 text-center text-muted-foreground"
                      >
                        {data.bills.length === 0
                          ? "No bills yet."
                          : "No bills match this search or filter."}
                      </td>
                    </tr>
                  ) : (
                    <>
                      <VirtPad height={listVirt.padTop} colSpan={billColSpan} />
                      {listVirt.items.map((v) => {
                        const bill = sort.sorted[v.index];
                        if (!bill) return null;
                        const vendor = idx.vendorsById.get(bill.vendorId);
                        const due = billBalance(bill);
                        const overdue =
                          due > 0 &&
                          bill.dueDate < today &&
                          bill.status !== "void" &&
                          bill.status !== "paid";
                        const canPay = due > 0 && bill.status !== "void";
                        const openPay = () => {
                          const defaultPayBankId =
                            data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
                            data.banks.find((b) => !b.archived)?.id ??
                            "";
                          setPayId(bill.id);
                          setPayForm({
                            amount: String(due / 100),
                            date: today,
                            bankId: defaultPayBankId,
                          });
                        };
                        const rowActions = (
                          <RowActions
                            primary={
                              canPay ? (
                                <Button size="row" variant="outline" onClick={openPay}>
                                  Pay
                                </Button>
                              ) : undefined
                            }
                            primaryAsItem={canPay ? { label: "Pay", onSelect: openPay } : undefined}
                            items={[
                              { label: "Duplicate", onSelect: () => openDuplicateBill(bill) },
                              ...(bill.status !== "void"
                                ? [
                                    {
                                      label: "Void",
                                      onSelect: () => {
                                        try {
                                          voidBill(bill.id);
                                          toast.success("Bill voided.");
                                        } catch (err) {
                                          toast.error(
                                            err instanceof Error
                                              ? err.message
                                              : "Could not void bill.",
                                          );
                                        }
                                      },
                                    },
                                  ]
                                : []),
                              { label: "Delete", danger: true, onSelect: () => setDeleting(bill) },
                            ]}
                          />
                        );
                        return (
                          <tr
                            key={bill.id}
                            className="border-b border-border/70 last:border-0"
                            data-active={pointer.activeId === bill.id ? "true" : undefined}
                            data-focused={pointer.activeId === bill.id ? "true" : undefined}
                            data-row-id={bill.id}
                            aria-current={pointer.activeId === bill.id ? "true" : undefined}
                            {...drag.bind(bill.id)}
                            {...openProps("bill", bill.id)}
                            onClick={() => pointer.setActiveId(bill.id)}
                            onContextMenu={(e) => {
                              pointer.setActiveId(bill.id);
                              const items: ContextMenuEntry[] = [
                                {
                                  label: "Open / Edit",
                                  icon: <ExternalLink className="size-3.5" />,
                                  onSelect: () => openTxn("bill", bill.id),
                                },
                                ...(canPay ? [{ label: "Pay bill…", onSelect: openPay }] : []),
                                {
                                  label: "Duplicate bill…",
                                  icon: <Copy className="size-3.5" />,
                                  onSelect: () => openDuplicateBill(bill),
                                },
                                ...(bill.vendorId
                                  ? [
                                      {
                                        label: "Open vendor",
                                        onSelect: () => openTxn("vendor", bill.vendorId),
                                      },
                                    ]
                                  : []),
                                ...(bill.status !== "void"
                                  ? [
                                      "separator" as const,
                                      {
                                        label: "Void bill",
                                        destructive: true,
                                        onSelect: () => {
                                          try {
                                            voidBill(bill.id);
                                            toast.success("Bill voided.");
                                          } catch (err) {
                                            toast.error(
                                              err instanceof Error
                                                ? err.message
                                                : "Could not void bill.",
                                            );
                                          }
                                        },
                                      },
                                    ]
                                  : []),
                                "separator",
                                ...copyMoneyEntries(
                                  bill.amount,
                                  data.settings.currency,
                                  "bill amount",
                                ),
                                ...(due > 0 && due !== bill.amount
                                  ? copyMoneyEntries(due, data.settings.currency, "balance due")
                                  : []),
                                {
                                  label: "Copy bill #",
                                  icon: <Copy className="size-3.5" />,
                                  onSelect: () => void copyText(bill.number, "bill number"),
                                },
                                "separator",
                                {
                                  label: "Delete bill",
                                  icon: <Trash2 className="size-3.5" />,
                                  destructive: true,
                                  onSelect: () => setDeleting(bill),
                                },
                              ];
                              openMenu(e, items);
                            }}
                          >
                            {dragEnabled ? (
                              <td className="px-4 py-3">
                                <DragHandle enabled={dragOn} />
                              </td>
                            ) : null}
                            {vis.on.number !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 font-medium",
                                  alignClass(colAligns.aligns.number ?? "center"),
                                )}
                                data-col="number"
                                data-align={colAligns.aligns.number ?? "center"}
                              >
                                {bill.number}
                              </td>
                            ) : null}
                            {vis.on.vendor !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.vendor ?? "center"),
                                )}
                                data-col="vendor"
                                data-align={colAligns.aligns.vendor ?? "center"}
                              >
                                {vendor?.name ?? "—"}
                              </td>
                            ) : null}
                            {vis.on.date !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 whitespace-nowrap",
                                  alignClass(colAligns.aligns.date ?? "center"),
                                )}
                                data-col="date"
                                data-align={colAligns.aligns.date ?? "center"}
                              >
                                {formatDate(bill.date)}
                              </td>
                            ) : null}
                            {vis.on.due !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 whitespace-nowrap",
                                  alignClass(colAligns.aligns.due ?? "center"),
                                )}
                                data-col="due"
                                data-align={colAligns.aligns.due ?? "center"}
                              >
                                {formatDate(bill.dueDate)}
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
                                <Money amount={bill.amount} currency={data.settings.currency} />
                              </td>
                            ) : null}
                            {vis.on.balance !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.balance ?? "center"),
                                )}
                                data-col="balance"
                                data-align={colAligns.aligns.balance ?? "center"}
                              >
                                <Money amount={due} currency={data.settings.currency} />
                              </td>
                            ) : null}
                            {vis.on.status !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.status ?? "center"),
                                )}
                                data-col="status"
                                data-align={colAligns.aligns.status ?? "center"}
                              >
                                <BillBadge status={bill.status} overdue={overdue} />
                              </td>
                            ) : null}
                            {vis.on.actions !== false ? (
                              <td
                                className="col-actions"
                                data-col="actions"
                                onDoubleClick={stopOpen}
                              >
                                {rowActions}
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                      <VirtPad height={listVirt.padBottom} colSpan={billColSpan} />
                    </>
                  )}
                </tbody>
              </table>
            </ListCard>
          );
        })()
      )}
      <ListPrint
        title="Bills"
        visible={vis.on}
        columns={[
          { key: "number", label: "Number" },
          { key: "vendor", label: "Vendor" },
          { key: "date", label: "Date" },
          { key: "due", label: "Due" },
          { key: "amount", label: "Amount", align: "right" },
          { key: "balance", label: "Balance", align: "right" },
          { key: "status", label: "Status" },
        ]}
        rows={() =>
          sort.sorted.map((b) => {
            const due = billBalance(b);
            const overdue =
              due > 0 && b.dueDate < today && b.status !== "void" && b.status !== "paid";
            return {
              number: b.number,
              vendor: idx.vendorsById.get(b.vendorId)?.name ?? "",
              date: formatDate(b.date),
              due: formatDate(b.dueDate),
              amount: formatMoney(b.amount, data.settings.currency),
              balance: formatMoney(due, data.settings.currency),
              status: overdue ? "Overdue" : b.status.charAt(0).toUpperCase() + b.status.slice(1),
            };
          })
        }
      />

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) {
            setDueEdited(false);
            setForm((prev) => ({
              ...prev,
              vendorId: "",
              amount: "",
              taxRate: String(data.settings.taxEnabled ? data.settings.defaultTaxRate : 0),
              reference: "",
              memo: "",
            }));
          }
          setCreateOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New bill</DialogTitle>
            <DialogDescription>Posts expense and accounts payable when you save.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Vendor">
              <PartyCombo
                items={data.vendors.filter((v) => !isEmployeeShadowVendor(v))}
                valueId={form.vendorId}
                valueName={data.vendors.find((v) => v.id === form.vendorId)?.name ?? ""}
                label="Vendor"
                placeholder="Type a vendor"
                onChoose={(id) => {
                  const v = idx.vendorsById.get(id);
                  setForm((prev) => ({
                    ...prev,
                    vendorId: id,
                    ...(!dueEdited ? { dueDate: dueDateFromTerms(prev.date, v?.terms) } : {}),
                  }));
                }}
                onCreate={(name) => {
                  const id = newId();
                  addVendor({ ...EMPTY_VENDOR, id, name });
                  return { id, name };
                }}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Bill date">
                <DateInput
                  value={form.date}
                  onChange={(date) => {
                    const v = form.vendorId ? idx.vendorsById.get(form.vendorId) : undefined;
                    setForm((prev) => ({
                      ...prev,
                      date,
                      ...(!dueEdited ? { dueDate: dueDateFromTerms(date, v?.terms) } : {}),
                    }));
                  }}
                />
              </Field>
              <Field label="Due date">
                <DateInput
                  value={form.dueDate}
                  onChange={(dueDate) => {
                    setDueEdited(true);
                    setForm((prev) => ({ ...prev, dueDate }));
                  }}
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={
                  data.settings.taxEnabled && form.taxMode === "inclusive"
                    ? "Total amount (tax-inclusive)"
                    : "Subtotal / amount"
                }
              >
                <Input
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
              {data.settings.taxEnabled ? (
                <div className="grid grid-cols-[1fr_5.5rem] gap-2">
                  <Field label="Tax mode">
                    <Select
                      value={form.taxMode}
                      onValueChange={(v) =>
                        setForm({ ...form, taxMode: v as "exclusive" | "inclusive" })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="exclusive">Tax-exclusive</SelectItem>
                        <SelectItem value="inclusive">Tax-inclusive</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Tax %">
                    <Input
                      value={form.taxRate}
                      onChange={(e) => setForm({ ...form, taxRate: e.target.value })}
                      inputMode="decimal"
                    />
                  </Field>
                </div>
              ) : null}
            </div>
            {(() => {
              const rawAmt = parseAmountToCents(form.amount) || 0;
              if (rawAmt <= 0) return null;
              const taxPct = data.settings.taxEnabled ? Math.max(0, Number(form.taxRate) || 0) : 0;
              const gross =
                taxPct > 0 && form.taxMode === "exclusive"
                  ? rawAmt + invoiceTax(rawAmt, taxPct, data.settings.taxEnabled)
                  : rawAmt;
              const taxCents = taxPct > 0 ? gross - Math.round((gross * 100) / (100 + taxPct)) : 0;
              const netCents = gross - taxCents;
              return (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
                  <span>
                    Subtotal{" "}
                    <Money
                      amount={netCents}
                      currency={data.settings.currency}
                      className="font-medium text-foreground"
                    />
                  </span>
                  {taxCents > 0 ? (
                    <span>
                      Input VAT ({taxPct}%){" "}
                      <Money
                        amount={taxCents}
                        currency={data.settings.currency}
                        className="font-medium text-foreground"
                      />
                    </span>
                  ) : null}
                  <span>
                    Total AP{" "}
                    <Money
                      amount={gross}
                      currency={data.settings.currency}
                      className="font-semibold text-foreground"
                    />
                  </span>
                </div>
              );
            })()}
            <Field label="Charge to">
              <AccountCombo
                valueId={form.accountId}
                onChoose={(id) => setForm({ ...form, accountId: id })}
                type={["expense", "asset", "liability", "equity"]}
                label="Charge to"
              />
            </Field>
            <Field label="Reference">
              <Input
                value={form.reference}
                onChange={(e) => setForm({ ...form, reference: e.target.value })}
              />
            </Field>
            <Field label="Memo">
              <Textarea
                value={form.memo}
                onChange={(e) => setForm({ ...form, memo: e.target.value })}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                try {
                  if (!form.vendorId) {
                    toast.error("Type a vendor, then Quick Add.");
                    return;
                  }
                  const parsed = parseStrictAmountCents(form.amount);
                  if (!parsed.ok) {
                    toast.error(parsed.error);
                    return;
                  }
                  const taxRate = data.settings.taxEnabled
                    ? Math.max(0, Number(form.taxRate) || 0)
                    : 0;
                  const grossAmount =
                    taxRate > 0 && form.taxMode === "exclusive"
                      ? parsed.cents + invoiceTax(parsed.cents, taxRate, data.settings.taxEnabled)
                      : parsed.cents;
                  createBill({
                    vendorId: form.vendorId,
                    date: form.date,
                    dueDate: form.dueDate,
                    amount: grossAmount,
                    accountId: form.accountId,
                    memo: form.memo,
                    reference: form.reference,
                    taxRate,
                  });
                  setForm((prev) => ({
                    ...prev,
                    vendorId: "",
                    amount: "",
                    taxRate: String(data.settings.taxEnabled ? data.settings.defaultTaxRate : 0),
                    taxMode: "exclusive",
                    reference: "",
                    memo: "",
                  }));
                  setDueEdited(false);
                  setCreateOpen(false);
                  toast.success(
                    `Bill posted — ${formatMoney(grossAmount, data.settings.currency)}.`,
                  );
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not create bill.");
                }
              }}
            >
              Save bill
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(paying)} onOpenChange={(o) => !o && setPayId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pay bill</DialogTitle>
            <DialogDescription>
              {paying ? (
                <>
                  {paying.number} · balance{" "}
                  <Money amount={billBalance(paying)} currency={data.settings.currency} />
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Bank">
              <BankCombo
                valueId={payForm.bankId}
                onChoose={(id) => setPayForm({ ...payForm, bankId: id })}
                placeholder="Type a bank"
              />
            </Field>
            <Field label="Date">
              <DateInput
                value={payForm.date}
                onChange={(date) => setPayForm({ ...payForm, date })}
              />
            </Field>
            <Field label="Amount">
              <Input
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                inputMode="decimal"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                function commitPay(bypassDuplicate = false) {
                  if (!payId || !paying) return;
                  const parsed = parseStrictAmountCents(payForm.amount);
                  if (!parsed.ok) {
                    toast.error(parsed.error);
                    return;
                  }
                  const dueNow = billBalance(paying);
                  if (parsed.cents > dueNow) {
                    toast.error(
                      `Payment exceeds remaining bill balance of ${formatMoney(dueNow, data.settings.currency)}.`,
                    );
                    return;
                  }
                  const vendorName = idx.vendorsById.get(paying.vendorId)?.name ?? "";
                  if (!bypassDuplicate) {
                    const dup = detectPreSaveDuplicate(data, {
                      bankId: payForm.bankId,
                      date: payForm.date,
                      amount: parsed.cents,
                      direction: "out",
                      party: vendorName || undefined,
                      kind: "bill-payment",
                    });
                    if (dup) {
                      setPendingPayDup(dup);
                      return;
                    }
                  }
                  try {
                    const bankName = idx.banksById.get(payForm.bankId)?.nickname ?? "bank";
                    payBill({
                      billId: payId,
                      date: payForm.date,
                      amount: parsed.cents,
                      bankId: payForm.bankId,
                    });
                    const remaining = Math.max(0, dueNow - parsed.cents);
                    const money = formatMoney(parsed.cents, data.settings.currency);
                    const remMoney = formatMoney(remaining, data.settings.currency);
                    setPayId(null);
                    toast.success(
                      remaining === 0
                        ? `Bill ${paying.number} paid in full — ${money} from ${bankName}.`
                        : `Partial payment on ${paying.number} — ${money} from ${bankName} (${remMoney} remaining).`,
                    );
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not pay bill.");
                  }
                }
                commitPay(false);
              }}
            >
              Record payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DuplicateWarningDialog
        match={pendingPayDup}
        currency={data.settings.currency}
        onCancel={() => setPendingPayDup(null)}
        onConfirm={() => {
          setPendingPayDup(null);
          if (!payId || !paying) return;
          const parsed = parseStrictAmountCents(payForm.amount);
          if (!parsed.ok) return;
          try {
            const dueNow = billBalance(paying);
            const bankName = idx.banksById.get(payForm.bankId)?.nickname ?? "bank";
            payBill({
              billId: payId,
              date: payForm.date,
              amount: parsed.cents,
              bankId: payForm.bankId,
            });
            const remaining = Math.max(0, dueNow - parsed.cents);
            const money = formatMoney(parsed.cents, data.settings.currency);
            const remMoney = formatMoney(remaining, data.settings.currency);
            setPayId(null);
            toast.success(
              remaining === 0
                ? `Bill ${paying.number} paid in full — ${money} from ${bankName}.`
                : `Partial payment on ${paying.number} — ${money} from ${bankName} (${remMoney} remaining).`,
            );
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not pay bill.");
          }
        }}
      />

      <ConfirmDelete
        open={Boolean(deleting)}
        title="Delete bill?"
        body="Removes this bill, its payments, and the ledger lines so you can enter it again."
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          try {
            removeBill(deleting.id);
            toast.success("Bill deleted.");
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
