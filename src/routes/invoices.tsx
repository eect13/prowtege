import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CustomerPayment } from "@/components/customer-payment";
import { DateInput } from "@/components/date-input";
import { PartyCombo } from "@/components/party-combo";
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
import { EntryLines, type DraftLine } from "@/components/entry-lines";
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
import { InvoiceBadge } from "@/components/status-badge";
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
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
import { Textarea } from "@/components/ui/textarea";
import { invoiceRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  addDaysIso,
  dueDateFromTerms,
  formatDate,
  formatMoney,
  parseAmountToCents,
  todayIso,
} from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { invoiceBalance, invoiceSubtotal, invoiceTax, invoiceTotal } from "@/lib/finance/ledger";
import { openProps, openTxn, stopOpen } from "@/lib/finance/open-record";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { EMPTY_CUSTOMER, type Invoice } from "@/lib/finance/types";

export const Route = createFileRoute("/invoices")({ component: InvoicesPage });

const INV_COLS = {
  number: 128,
  customer: 180,
  date: 118,
  due: 118,
  total: 120,
  balance: 120,
  status: 118,
  actions: 260,
} as const;

const INV_SORT = [
  { value: "date:desc", label: "Date · newest" },
  { value: "date:asc", label: "Date · oldest" },
  { value: "number:asc", label: "Number" },
  { value: "customer:asc", label: "Customer A–Z" },
  { value: "due:asc", label: "Due · soonest" },
  { value: "balance:desc", label: "Balance high–low" },
];

const INV_CHIPS = [
  { id: "number", label: "Number" },
  { id: "customer", label: "Customer" },
  { id: "date", label: "Date" },
  { id: "due", label: "Due" },
  { id: "total", label: "Total" },
  { id: "balance", label: "Balance" },
  { id: "status", label: "Status" },
] as const;
const INV_VIS_IDS = INV_CHIPS.map((c) => c.id);

function InvoicesPage() {
  const data = useFinanceData();
  const navigate = useNavigate();
  const { openMenu } = useContextMenu();
  const createInvoice = useFinanceStore((s) => s.createInvoice);
  const addCustomer = useFinanceStore((s) => s.addCustomer);
  const voidInvoice = useFinanceStore((s) => s.voidInvoice);
  const removeInvoice = useFinanceStore((s) => s.removeInvoice);
  const dragEnabled = data.settings.dragDropEnabled;

  const [createOpen, setCreateOpen] = useState(false);
  const [payId, setPayId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Invoice | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [view, setView] = useListView("invoices");
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "draft" | "paid" | "void">(
    "all",
  );
  const idx = getFinanceIndex(data);
  const period = useListPeriod("month");
  const [dueEdited, setDueEdited] = useState(false);
  const [form, setForm] = useState({
    customerId: "",
    date: todayIso(),
    dueDate: addDaysIso(todayIso(), 30),
    notes: "",
    taxRate: String(data.settings.defaultTaxRate),
    lines: [{ description: "", quantity: "1", unitPrice: "" }] as DraftLine[],
  });

  const today = todayIso();
  const getters = useMemo(
    () => ({
      number: (inv: Invoice) => inv.number,
      customer: (inv: Invoice) => idx.customersById.get(inv.customerId)?.name ?? "",
      date: (inv: Invoice) => inv.date,
      due: (inv: Invoice) => inv.dueDate,
      total: (inv: Invoice) => invoiceTotal(data, inv.id),
      balance: (inv: Invoice) => invoiceBalance(data, inv.id),
      status: (inv: Invoice) => inv.status,
    }),
    [data, idx],
  );
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return data.invoices.filter((inv) => {
      if (
        statusFilter === "open" &&
        (inv.status === "paid" || inv.status === "void" || inv.status === "draft")
      )
        return false;
      if (statusFilter === "draft" && inv.status !== "draft") return false;
      if (statusFilter === "paid" && inv.status !== "paid") return false;
      if (statusFilter === "void" && inv.status !== "void") return false;
      if (!period.inRange(inv.date)) return false;
      if (!q) return true;
      const name = idx.customersById.get(inv.customerId)?.name ?? "";
      return [inv.number, name, inv.notes].join(" ").toLowerCase().includes(q);
    });
  }, [data.invoices, idx, deferredQuery, statusFilter, period]);
  const outsideOpenCount = useMemo(
    () =>
      data.invoices.filter(
        (inv) =>
          inv.status !== "void" &&
          inv.status !== "paid" &&
          inv.status !== "draft" &&
          !period.inRange(inv.date) &&
          invoiceBalance(data, inv.id) > 0,
      ).length,
    [data, period],
  );
  const sort = useEntrySort(filtered, "date", getters, "desc");
  useReportViewCount("invoices", sort.sorted.length);
  const paying = data.invoices.find((i) => i.id === payId);
  const cols = useColWidths("prowtege-invoices-cols", INV_COLS);
  const vis = useColVisible("prowtege-invoices-vis", INV_VIS_IDS);
  const gridRef = useRef<HTMLDivElement>(null);
  const openInvoice = useCallback((id: string) => openTxn("invoice", id), []);
  function openCreateInvoice() {
    const t = todayIso();
    setDueEdited(false);
    setForm({
      customerId: "",
      date: t,
      dueDate: addDaysIso(t, 30),
      notes: "",
      taxRate: String(data.settings.defaultTaxRate),
      lines: [{ description: "", quantity: "1", unitPrice: "" }],
    });
    setCreateOpen(true);
  }
  function openDuplicateInvoice(inv: Invoice) {
    const t = todayIso();
    const customer = idx.customersById.get(inv.customerId);
    setDueEdited(false);
    setForm({
      customerId: inv.customerId,
      date: t,
      dueDate: dueDateFromTerms(t, customer?.terms),
      notes: inv.notes ?? "",
      taxRate: String(data.settings.taxEnabled ? inv.taxRate : 0),
      lines:
        inv.lines.length > 0
          ? inv.lines.map((l) => ({
              description: l.description,
              quantity: String(l.quantity),
              unitPrice: (l.unitPrice / 100).toFixed(2),
            }))
          : [{ description: "", quantity: "1", unitPrice: "" }],
    });
    setCreateOpen(true);
  }
  function invoiceContextMenu(e: React.MouseEvent, inv: Invoice) {
    const due = invoiceBalance(data, inv.id);
    const total = invoiceTotal(data, inv.id);
    const canCollect = due > 0 && inv.status !== "void";
    const items: ContextMenuEntry[] = [
      {
        label: "Open / Edit",
        icon: <ExternalLink className="size-3.5" />,
        onSelect: () => openTxn("invoice", inv.id),
      },
      ...(canCollect ? [{ label: "Collect payment…", onSelect: () => setPayId(inv.id) }] : []),
      {
        label: "Duplicate invoice…",
        icon: <Copy className="size-3.5" />,
        onSelect: () => openDuplicateInvoice(inv),
      },
      {
        label: "Print / PDF",
        icon: <Printer className="size-3.5" />,
        onSelect: () => void navigate({ to: "/print/$invoiceId", params: { invoiceId: inv.id } }),
      },
      ...(inv.customerId
        ? [{ label: "Open customer", onSelect: () => openTxn("customer", inv.customerId) }]
        : []),
      ...(inv.status !== "void"
        ? [
            "separator" as const,
            {
              label: "Void invoice",
              destructive: true,
              onSelect: () => {
                try {
                  voidInvoice(inv.id);
                  toast.success("Invoice voided.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not void invoice.");
                }
              },
            },
          ]
        : []),
      "separator",
      ...copyMoneyEntries(total, data.settings.currency, "invoice total"),
      ...(due > 0 && due !== total
        ? copyMoneyEntries(due, data.settings.currency, "balance due")
        : []),
      {
        label: "Copy invoice #",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(inv.number, "invoice number"),
      },
      "separator",
      {
        label: "Delete invoice",
        icon: <Trash2 className="size-3.5" />,
        destructive: true,
        onSelect: () => setDeleting(inv),
      },
    ];
    openMenu(e, items);
  }
  const colAligns = useColAligns(
    "prowtege-invoices-col-aligns",
    Object.keys(INV_COLS) as Array<keyof typeof INV_COLS>,
  );
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((i) => i.id),
    onOpen: openInvoice,
  });
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
    48,
    view === "list",
  );

  function fit(id: keyof typeof INV_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    (Object.keys(INV_COLS) as Array<keyof typeof INV_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      const label = INV_CHIPS.find((c) => c.id === id)?.label ?? "Actions";
      fit(id, label);
    });
  }

  return (
    <AppShell
      title="Invoices"
      description="Bill customers, collect into a bank, and print a clean invoice for paper or PDF."
      wide
      actions={
        <>
          <CsvButton
            filename="invoices.csv"
            rows={() => invoiceRows({ ...data, invoices: sort.sorted })}
            visible={vis.on}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button onClick={openCreateInvoice}>
            <Plus />
            New invoice
          </Button>
        </>
      }
    >
      {data.customers.length === 0 ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Type a new name on the invoice and press Enter to add the customer.
        </p>
      ) : null}

      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search number or customer"
        label="Search invoices"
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
                { value: "draft", label: "Draft" },
                { value: "paid", label: "Paid" },
                { value: "void", label: "Void" },
              ],
              onChange: (v) => setStatusFilter(v as typeof statusFilter),
            },
          ]}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={INV_SORT}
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
          extra={view === "list" ? viewColumnExtra(INV_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>

      {outsideOpenCount > 0 ? (
        <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          <span>
            {outsideOpenCount} open unpaid{" "}
            {outsideOpenCount === 1 ? "invoice sits" : "invoices sit"} outside this date period.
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
            data.invoices.length === 0
              ? "No invoices yet."
              : "No invoices match this search or filter."
          }
          rows={sort.sorted.map((inv) => {
            const total = invoiceTotal(data, inv.id);
            const due = invoiceBalance(data, inv.id);
            const overdue =
              due > 0 && inv.dueDate < today && inv.status !== "void" && inv.status !== "paid";
            const canCollect = due > 0 && inv.status !== "void";
            return {
              id: inv.id,
              title: `${inv.number} · ${idx.customersById.get(inv.customerId)?.name ?? "—"}`,
              meta: `${formatDate(inv.date)} · Due ${formatDate(inv.dueDate)}`,
              amount: total,
              open: due > 0 && due !== total ? due : undefined,
              currency: data.settings.currency,
              status: <InvoiceBadge status={inv.status} overdue={overdue} />,
              actions: (
                <RowActions
                  primary={
                    canCollect ? (
                      <Button
                        type="button"
                        size="row"
                        variant="outline"
                        onClick={() => setPayId(inv.id)}
                      >
                        Collect
                      </Button>
                    ) : (
                      <Button type="button" size="row" variant="outline" asChild>
                        <Link to="/print/$invoiceId" params={{ invoiceId: inv.id }}>
                          Print
                        </Link>
                      </Button>
                    )
                  }
                  items={[
                    ...(canCollect
                      ? [
                          {
                            label: "Print",
                            onSelect: () =>
                              navigate({ to: "/print/$invoiceId", params: { invoiceId: inv.id } }),
                          },
                        ]
                      : []),
                    { label: "Duplicate", onSelect: () => openDuplicateInvoice(inv) },
                    ...(inv.status !== "void"
                      ? [
                          {
                            label: "Void",
                            onSelect: () => {
                              try {
                                voidInvoice(inv.id);
                                toast.success("Invoice voided.");
                              } catch (err) {
                                toast.error(
                                  err instanceof Error ? err.message : "Could not void invoice.",
                                );
                              }
                            },
                          },
                        ]
                      : []),
                    { label: "Delete", danger: true, onSelect: () => setDeleting(inv) },
                  ]}
                />
              ),
              onOpen: () => openTxn("invoice", inv.id),
              onContextMenu: (e) => invoiceContextMenu(e, inv),
            };
          })}
        />
      ) : (
        (() => {
          const visibleInvKeys = (Object.keys(INV_COLS) as Array<keyof typeof INV_COLS>).filter(
            (id) => vis.on[id] !== false,
          );
          const invColSpan = Math.max(1, visibleInvKeys.length);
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
                  {visibleInvKeys.map((id) => (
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
                        fill={vis.on.customer === false}
                      />
                    ) : null}
                    {vis.on.customer !== false ? (
                      <SortHeader
                        label="Customer"
                        column="customer"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.customer}
                        onWidth={(n) => cols.setWidth("customer", n)}
                        onFit={() => fit("customer", "Customer")}
                        align={colAligns.aligns.customer ?? "center"}
                        onAlign={(a) => colAligns.setAlign("customer", a)}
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
                    {vis.on.total !== false ? (
                      <SortHeader
                        label="Total"
                        column="total"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.total}
                        onWidth={(n) => cols.setWidth("total", n)}
                        onFit={() => fit("total", "Total")}
                        align={colAligns.aligns.total ?? "center"}
                        onAlign={(a) => colAligns.setAlign("total", a)}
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
                        colSpan={invColSpan}
                        className="px-4 py-8 text-center text-muted-foreground"
                      >
                        {data.invoices.length === 0
                          ? "No invoices yet."
                          : "No invoices match this search or filter."}
                      </td>
                    </tr>
                  ) : (
                    <>
                      <VirtPad height={listVirt.padTop} colSpan={invColSpan} />
                      {listVirt.items.map((v) => {
                        const inv = sort.sorted[v.index];
                        if (!inv) return null;
                        const customer = idx.customersById.get(inv.customerId);
                        const due = invoiceBalance(data, inv.id);
                        const overdue =
                          due > 0 &&
                          inv.dueDate < today &&
                          inv.status !== "void" &&
                          inv.status !== "paid";
                        const canCollect = due > 0 && inv.status !== "void";
                        const rowActions = (
                          <RowActions
                            primary={
                              canCollect ? (
                                <Button
                                  size="row"
                                  variant="outline"
                                  onClick={() => setPayId(inv.id)}
                                >
                                  Collect
                                </Button>
                              ) : (
                                <Button size="row" variant="outline" asChild>
                                  <Link to="/print/$invoiceId" params={{ invoiceId: inv.id }}>
                                    Print
                                  </Link>
                                </Button>
                              )
                            }
                            primaryAsItem={
                              canCollect
                                ? { label: "Collect", onSelect: () => setPayId(inv.id) }
                                : {
                                    label: "Print",
                                    onSelect: () =>
                                      navigate({
                                        to: "/print/$invoiceId",
                                        params: { invoiceId: inv.id },
                                      }),
                                  }
                            }
                            items={[
                              ...(canCollect
                                ? [
                                    {
                                      label: "Print",
                                      onSelect: () =>
                                        navigate({
                                          to: "/print/$invoiceId",
                                          params: { invoiceId: inv.id },
                                        }),
                                    },
                                  ]
                                : []),
                              {
                                label: "Duplicate",
                                onSelect: () => openDuplicateInvoice(inv),
                              },
                              ...(inv.status !== "void"
                                ? [
                                    {
                                      label: "Void",
                                      onSelect: () => {
                                        try {
                                          voidInvoice(inv.id);
                                          toast.success("Invoice voided.");
                                        } catch (err) {
                                          toast.error(
                                            err instanceof Error
                                              ? err.message
                                              : "Could not void invoice.",
                                          );
                                        }
                                      },
                                    },
                                  ]
                                : []),
                              {
                                label: "Delete",
                                danger: true,
                                onSelect: () => setDeleting(inv),
                              },
                            ]}
                          />
                        );
                        return (
                          <tr
                            key={inv.id}
                            className="border-b border-border/70 last:border-0"
                            data-active={pointer.activeId === inv.id ? "true" : undefined}
                            data-focused={pointer.activeId === inv.id ? "true" : undefined}
                            data-row-id={inv.id}
                            aria-current={pointer.activeId === inv.id ? "true" : undefined}
                            {...openProps("invoice", inv.id)}
                            onClick={() => pointer.setActiveId(inv.id)}
                            onContextMenu={(e) => {
                              pointer.setActiveId(inv.id);
                              invoiceContextMenu(e, inv);
                            }}
                          >
                            {vis.on.number !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 font-medium",
                                  alignClass(colAligns.aligns.number ?? "center"),
                                )}
                                data-col="number"
                                data-align={colAligns.aligns.number ?? "center"}
                              >
                                {inv.number}
                              </td>
                            ) : null}
                            {vis.on.customer !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.customer ?? "center"),
                                )}
                                data-col="customer"
                                data-align={colAligns.aligns.customer ?? "center"}
                              >
                                {customer?.name ?? "—"}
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
                                {formatDate(inv.date)}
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
                                {formatDate(inv.dueDate)}
                              </td>
                            ) : null}
                            {vis.on.total !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.total ?? "center"),
                                )}
                                data-col="total"
                                data-align={colAligns.aligns.total ?? "center"}
                              >
                                <Money
                                  amount={invoiceTotal(data, inv.id)}
                                  currency={data.settings.currency}
                                />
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
                                <InvoiceBadge status={inv.status} overdue={overdue} />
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
                      <VirtPad height={listVirt.padBottom} colSpan={invColSpan} />
                    </>
                  )}
                </tbody>
              </table>
            </ListCard>
          );
        })()
      )}
      <ListPrint
        title="Invoices"
        visible={vis.on}
        columns={[
          { key: "number", label: "Number" },
          { key: "customer", label: "Customer" },
          { key: "date", label: "Date" },
          { key: "due", label: "Due" },
          { key: "total", label: "Total", align: "right" },
          { key: "balance", label: "Balance", align: "right" },
          { key: "status", label: "Status" },
        ]}
        rows={() =>
          sort.sorted.map((inv) => {
            const due = invoiceBalance(data, inv.id);
            const overdue =
              due > 0 && inv.dueDate < today && inv.status !== "void" && inv.status !== "paid";
            return {
              number: inv.number,
              customer: idx.customersById.get(inv.customerId)?.name ?? "",
              date: formatDate(inv.date),
              due: formatDate(inv.dueDate),
              total: formatMoney(invoiceTotal(data, inv.id), data.settings.currency),
              balance: formatMoney(due, data.settings.currency),
              status: overdue
                ? "Overdue"
                : inv.status.charAt(0).toUpperCase() + inv.status.slice(1),
            };
          })
        }
      />

      <Dialog
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (o) setDueEdited(false);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>New invoice</DialogTitle>
            <DialogDescription>
              Posts accounts receivable and income when you save.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Customer">
              <PartyCombo
                items={data.customers}
                valueId={form.customerId}
                valueName={data.customers.find((c) => c.id === form.customerId)?.name ?? ""}
                label="Customer"
                placeholder="Type a customer"
                onChoose={(id) => {
                  const c = idx.customersById.get(id);
                  setForm((prev) => ({
                    ...prev,
                    customerId: id,
                    ...(!dueEdited ? { dueDate: dueDateFromTerms(prev.date, c?.terms) } : {}),
                  }));
                }}
                onCreate={(name) => {
                  const id = newId();
                  addCustomer({ ...EMPTY_CUSTOMER, id, name });
                  return { id, name };
                }}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Invoice date">
                <DateInput
                  value={form.date}
                  onChange={(date) => {
                    const c = form.customerId ? idx.customersById.get(form.customerId) : undefined;
                    setForm((prev) => ({
                      ...prev,
                      date,
                      ...(!dueEdited ? { dueDate: dueDateFromTerms(date, c?.terms) } : {}),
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
            {data.settings.taxEnabled ? (
              <Field label="Tax %">
                <Input
                  value={form.taxRate}
                  onChange={(e) => setForm({ ...form, taxRate: e.target.value })}
                  inputMode="decimal"
                />
              </Field>
            ) : null}
            <EntryLines
              lines={form.lines}
              onChange={(lines) => setForm({ ...form, lines })}
              dragEnabled={dragEnabled}
            />
            {(() => {
              const previewLines = form.lines.map((l) => ({
                description: l.description,
                quantity: Number(l.quantity) || 0,
                unitPrice: Math.max(0, parseAmountToCents(l.unitPrice)),
              }));
              const previewSub = invoiceSubtotal(previewLines);
              const previewRate = data.settings.taxEnabled
                ? Math.max(0, Number(form.taxRate) || 0)
                : 0;
              const previewTax = invoiceTax(previewSub, previewRate, data.settings.taxEnabled);
              const previewTotal = previewSub + previewTax;
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 px-3.5 py-2 text-xs tabular-nums">
                  <span className="text-muted-foreground">
                    Subtotal {formatMoney(previewSub, data.settings.currency)}
                    {previewTax > 0
                      ? ` + Tax (${previewRate}%) ${formatMoney(previewTax, data.settings.currency)}`
                      : ""}
                  </span>
                  <span className="font-semibold text-foreground">
                    Total {formatMoney(previewTotal, data.settings.currency)}
                  </span>
                </div>
              );
            })()}
            <Field label="Notes">
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                try {
                  if (!form.customerId) {
                    toast.error("Type a customer, then Quick Add.");
                    return;
                  }
                  createInvoice({
                    customerId: form.customerId,
                    date: form.date,
                    dueDate: form.dueDate,
                    notes: form.notes,
                    taxRate: data.settings.taxEnabled ? Number(form.taxRate) || 0 : 0,
                    lines: form.lines.map((l) => ({
                      description: l.description,
                      quantity: Number(l.quantity) || 0,
                      unitPrice: parseAmountToCents(l.unitPrice),
                    })),
                  });
                  setCreateOpen(false);
                  toast.success("Invoice posted.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not create invoice.");
                }
              }}
            >
              Save invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(paying)} onOpenChange={(o) => !o && setPayId(null)}>
        <DialogContent className="max-w-3xl">
          <DialogTitle className="sr-only">Receive payment</DialogTitle>
          {paying ? <CustomerPayment invoiceId={paying.id} onClose={() => setPayId(null)} /> : null}
        </DialogContent>
      </Dialog>

      <ConfirmDelete
        open={Boolean(deleting)}
        title="Delete invoice?"
        body="Removes this invoice, its payments, and the ledger lines so you can enter it again."
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          try {
            removeInvoice(deleting.id);
            toast.success("Invoice deleted.");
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
