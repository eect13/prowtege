import { createFileRoute } from "@tanstack/react-router";
import { CustomerPayment } from "@/components/customer-payment";
import { DateInput } from "@/components/date-input";
import { PartyCombo } from "@/components/party-combo";
import { BankCombo } from "@/components/bank-combo";
import { DocCards } from "@/components/doc-cards";
import { ListViewMenu } from "@/components/list-view-menu";
import { useListView } from "@/components/view-toggle";
import { Copy, ExternalLink, Plus, Printer, Trash2 } from "lucide-react";
import { useCallback, useDeferredValue, useMemo, useRef, useState } from "react";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { copyMoneyEntries, copyText, useContextMenu, type ContextMenuEntry } from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DragHandle } from "@/components/drag-handle";
import { EntryLines, type DraftLine } from "@/components/entry-lines";
import { CsvButton } from "@/components/export-menu";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue, useListPeriod } from "@/components/list-filters";
import { useReportViewCount } from "@/components/status-bar";
import { ListCard, listColClass, listColWidthStyle, listTableStyle} from "@/components/list-table";
import { RowActions } from "@/components/row-actions";
import { StatCard, StatStrip } from "@/components/stat-strip";
import { Field } from "@/components/field";
import { ListPrint } from "@/components/list-print";
import { Money } from "@/components/money";
import { requestPrint } from "@/components/print-preview";
import { ReceiptStatusControl, type ReceiptStatusAction } from "@/components/receipt-status-menu";
import { ReceiptBadge } from "@/components/status-badge";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { receiptRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { methodNeedsReference, methodRefLabel } from "@/lib/finance/methods";
import { openProps, openTxn, stopOpen } from "@/lib/finance/open-record";
import { formatDate, formatMoney, parseAmountToCents, todayIso } from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { EMPTY_CUSTOMER, type Receipt, type ReceiptMethod } from "@/lib/finance/types";

export const Route = createFileRoute("/receipts")({ component: ReceiptsPage });

const RCP_COLS = {
  number: 140,
  date: 118,
  from: 200,
  kind: 120,
  amount: 128,
  status: 118,
  actions: 120,
} as const;

const RCP_SORT = [
  { value: "date:desc", label: "Date · newest" },
  { value: "date:asc", label: "Date · oldest" },
  { value: "number:asc", label: "Number" },
  { value: "from:asc", label: "Payee A–Z" },
  { value: "amount:desc", label: "Amount high–low" },
];

const RCP_CHIPS = [
  { id: "number", label: "Number" },
  { id: "date", label: "Date" },
  { id: "from", label: "From" },
  { id: "kind", label: "Kind" },
  { id: "amount", label: "Amount" },
  { id: "status", label: "Status" },
] as const;
const RCP_VIS_IDS = RCP_CHIPS.map((c) => c.id);

function ReceiptsPage() {
  const data = useFinanceData();
  const { openMenu } = useContextMenu();
  const createCashSale = useFinanceStore((s) => s.createCashSale);
  const addCustomer = useFinanceStore((s) => s.addCustomer);
  const voidReceipt = useFinanceStore((s) => s.voidReceipt);
  const removeReceipt = useFinanceStore((s) => s.removeReceipt);
  const setCashRecon = useFinanceStore((s) => s.setCashRecon);
  const reorderReceipts = useFinanceStore((s) => s.reorderReceipts);
  const dragEnabled = data.settings.dragDropEnabled;
  const today = todayIso();

  const [createOpen, setCreateOpen] = useState(false);
  const [kind, setKind] = useState<"cash-sale" | "payment">("cash-sale");
  const [deleting, setDeleting] = useState<Receipt | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const idx = getFinanceIndex(data);
  const [view, setView] = useListView("receipts");
  const [kindFilter, setKindFilter] = useState<"all" | "cash-sale" | "payment" | "void">("all");
  const period = useListPeriod("month");
  const [form, setForm] = useState({
    date: today,
    postDate: today,
    bankId: "",
    accountId: "",
    customerId: "",
    receivedFrom: "",
    invoiceId: "",
    amount: "",
    notes: "",
    taxRate: String(data.settings.defaultTaxRate),
    method: "cash" as ReceiptMethod,
    checkNumber: "",
    lines: [{ description: "", quantity: "1", unitPrice: "" }] as DraftLine[],
  });

  const getters = useMemo(
    () => ({
      order: (r: Receipt) => r.sortOrder,
      number: (r: Receipt) => r.number,
      date: (r: Receipt) => r.date,
      from: (r: Receipt) => r.receivedFrom,
      kind: (r: Receipt) => r.kind,
      amount: (r: Receipt) => r.amount,
      status: (r: Receipt) => r.status,
    }),
    [],
  );
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return data.receipts.filter((r) => {
      if (kindFilter === "void" && r.status !== "void") return false;
      if (kindFilter === "cash-sale" && (r.kind !== "cash-sale" || r.status === "void")) return false;
      if (kindFilter === "payment" && (r.kind !== "payment" || r.status === "void")) return false;
      if (!period.inRange(r.date)) return false;
      if (!q) return true;
      return [r.number, r.receivedFrom, r.memo, r.checkNumber].join(" ").toLowerCase().includes(q);
    });
  }, [data.receipts, deferredQuery, kindFilter, period]);
  const sort = useEntrySort(filtered, dragEnabled ? "order" : "date", getters, "desc");
  useReportViewCount("receipts", sort.sorted.length);
  const dragOn = dragEnabled && sort.key === "order";
  const drag = useRowDrag(
    dragOn,
    sort.sorted.map((r) => r.id),
    reorderReceipts,
  );
  const cols = useColWidths("prowtege-receipts-cols", RCP_COLS);
  const vis = useColVisible("prowtege-receipts-vis", RCP_VIS_IDS);
  const gridRef = useRef<HTMLDivElement>(null);
  const openReceipt = useCallback((id: string) => openTxn("receipt", id), []);
  const colAligns = useColAligns("prowtege-receipts-col-aligns", Object.keys(RCP_COLS) as Array<keyof typeof RCP_COLS>);
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((r) => r.id),
    onOpen: openReceipt,
  });
  const listVirt = useListVirtualizer(sort.sorted.length, gridRef, (index) => sort.sorted[index]?.id ?? index, 48, view === "list");
  function fit(id: keyof typeof RCP_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    (Object.keys(RCP_COLS) as Array<keyof typeof RCP_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, RCP_CHIPS.find((c) => c.id === id)?.label ?? "Actions");
    });
  }

  const posted = data.receipts.filter((r) => r.status === "posted");
  const todaySales = posted.filter((r) => r.kind === "cash-sale" && r.method !== "check" && r.date === today).reduce((s, r) => s + r.amount, 0);
  const todayChecks = posted.filter((r) => r.method === "check" && r.date === today).reduce((s, r) => s + r.amount, 0);
  const todayOnAccount = posted.filter((r) => r.kind === "payment" && r.method !== "check" && r.date === today).reduce((s, r) => s + r.amount, 0);

  const openInvoices = data.invoices.filter((i) => i.status === "sent" || i.status === "partial");

  function openCreate(nextKind: "cash-sale" | "payment", method: ReceiptMethod = "cash") {
    setKind(nextKind);
    const defaultIncome =
      data.accounts.find((a) => a.code === "4000")?.id ??
      data.accounts.find((a) => a.type === "income" && !a.bankId)?.id ??
      "";
    setForm({
      date: today,
      postDate: today,
      bankId: data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ?? data.banks.find((b) => !b.archived)?.id ?? "",
      accountId: defaultIncome,
      customerId: "",
      receivedFrom: "",
      invoiceId: "",
      amount: "",
      notes: "",
      taxRate: String(data.settings.defaultTaxRate),
      method,
      checkNumber: "",
      lines: [{ description: "", quantity: "1", unitPrice: "" }],
    });
    setCreateOpen(true);
  }

  function receiptContextMenu(e: React.MouseEvent, receipt: Receipt) {
    const items: ContextMenuEntry[] = [
      { label: "Open / Edit", icon: <ExternalLink className="size-3.5" />, onSelect: () => openTxn("receipt", receipt.id) },
      ...(receipt.customerId
        ? [{ label: "Open customer", onSelect: () => openTxn("customer", receipt.customerId!) }]
        : []),
      ...(receipt.status === "posted" && receipt.recon !== "reconciled"
        ? [
            "separator" as const,
            {
              label: receipt.recon === "cleared" ? "Mark Pending" : "Mark Cleared",
              onSelect: () => {
                try {
                  const next = receipt.recon === "cleared" ? "pending" : "cleared";
                  setCashRecon({ kind: receipt.kind === "payment" ? "payment" : "receipt", sourceId: receipt.id, recon: next });
                  toast.success(next === "cleared" ? "Cleared." : "Pending.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not update status.");
                }
              },
            },
          ]
        : []),
      ...(receipt.status !== "void" && receipt.recon !== "reconciled"
        ? [
            {
              label: "Void receipt",
              destructive: true,
              onSelect: () => {
                try {
                  voidReceipt(receipt.id);
                  toast.success("Receipt voided.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not void.");
                }
              },
            },
          ]
        : []),
      "separator",
      ...copyMoneyEntries(receipt.amount, data.settings.currency, "receipt amount"),
      { label: "Copy receipt #", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(receipt.number, "receipt number") },
      ...(receipt.checkNumber
        ? [{ label: "Copy check #", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(receipt.checkNumber, "check number") }]
        : []),
      { label: "Copy received from", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(receipt.receivedFrom, "payer") },
      ...(receipt.recon !== "reconciled"
        ? [
            "separator" as const,
            { label: "Delete receipt", icon: <Trash2 className="size-3.5" />, destructive: true, onSelect: () => setDeleting(receipt) },
          ]
        : []),
    ];
    openMenu(e, items);
  }

  return (
    <AppShell
      title="Receipts"
      description="Cash sales, customer checks, and money on account. Delete a ticket to take it off the books if you mistyped it."
      wide
      actions={
        <>
          <CsvButton filename="receipts.csv" rows={receiptRows(data)} visible={vis.on} />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button variant="outline" className="hidden sm:inline-flex" onClick={() => openCreate("payment")} disabled={openInvoices.length === 0}>
            On account
          </Button>
          <Button onClick={() => openCreate("cash-sale")}>
            <Plus />
            Cash sale
          </Button>
        </>
      }
    >
      <StatStrip columns={3}>
        <StatCard
          label="Cash sales today"
          value={<Money amount={todaySales} currency={data.settings.currency} />}
        />
        <StatCard
          label="Checks deposited today"
          value={<Money amount={todayChecks} currency={data.settings.currency} />}
        />
        <StatCard
          label="On account today"
          value={<Money amount={todayOnAccount} currency={data.settings.currency} />}
        />
      </StatStrip>

      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search number or payee"
        label="Search receipts"
      >
        <ListFilters
          datePreset={period.preset}
          dateFrom={period.from}
          dateTo={period.to}
          onPreset={period.applyPreset}
          onDateFrom={period.setDateFrom}
          onDateTo={period.setDateTo}
          defaultPreset="all"
          selects={[
            {
              label: "Kind",
              value: kindFilter,
              options: [
                { value: "all", label: "All" },
                { value: "cash-sale", label: "Cash sale" },
                { value: "payment", label: "On account" },
                { value: "void", label: "Void" },
              ],
              onChange: (v) => setKindFilter(v as typeof kindFilter),
            },
          ]}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={RCP_SORT}
          onSort={(v) => applySortValue(sort.set, v)}
          onClear={() => {
            setKindFilter("all");
            period.reset();
          }}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={vis.hiddenCount}
          extra={viewColumnExtra(RCP_CHIPS, vis)}
          onFitAll={fitAll}
        />
      </ListToolbar>

      {view === "grid" ? (
        <DocCards
          empty={data.receipts.length === 0 ? "No receipts yet." : "No receipts match this search or filter."}
          rows={sort.sorted.map((r) => {
            const bank = idx.banksById.get(r.bankId);
            return {
              id: r.id,
              title: `${r.number} · ${r.receivedFrom}`,
              meta: [formatDate(r.date), bank?.nickname].filter(Boolean).join(" · "),
              amount: r.amount,
              currency: data.settings.currency,
              status: <ReceiptBadge status={r.status} kind={r.kind} method={r.method} />,
              onOpen: () => openTxn("receipt", r.id),
              onContextMenu: (e) => receiptContextMenu(e, r),
              onDelete: () => setDeleting(r),
              deleteDisabled: r.recon === "reconciled",
            };
          })}
        />
      ) : (
      <ListCard ref={pointer.bindContainer(gridRef)} tabIndex={0} className="doc-list outline-none" {...vis.hideAttrs}>
        <table ref={cols.tableRef} className="text-sm" style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}>
          <colgroup>
            {dragEnabled ? <col style={{ width: 44 }} /> : null}
            {(Object.keys(RCP_COLS) as Array<keyof typeof RCP_COLS>).map((id) => (
              <col key={id} className={listColClass(id)} style={listColWidthStyle(id, cols.widths[id], vis.on[id] !== false)} data-col={id} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              {dragEnabled ? (
                <SortHeader label="Order" column="order" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} />
              ) : null}
              <SortHeader label="Number" column="number" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.number} onWidth={(n) => cols.setWidth("number", n)} onFit={() => fit("number", "Number")} align={colAligns.aligns.number ?? "center"} onAlign={(a) => colAligns.setAlign("number", a)} />
              <SortHeader label="Date" column="date" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.date} onWidth={(n) => cols.setWidth("date", n)} onFit={() => fit("date", "Date")} align={colAligns.aligns.date ?? "center"} onAlign={(a) => colAligns.setAlign("date", a)} />
              <SortHeader label="Received from" column="from" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.from} onWidth={(n) => cols.setWidth("from", n)} onFit={() => fit("from", "Received from")} align={colAligns.aligns.from ?? "center"} onAlign={(a) => colAligns.setAlign("from", a)} fill />
              <SortHeader label="Kind" column="kind" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.kind} onWidth={(n) => cols.setWidth("kind", n)} onFit={() => fit("kind", "Kind")} align={colAligns.aligns.kind ?? "center"} onAlign={(a) => colAligns.setAlign("kind", a)} />
              <SortHeader label="Amount" column="amount" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.amount} onWidth={(n) => cols.setWidth("amount", n)} onFit={() => fit("amount", "Amount")} align={colAligns.aligns.amount ?? "center"} onAlign={(a) => colAligns.setAlign("amount", a)} />
              <SortHeader label="Status" column="status" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.status} onWidth={(n) => cols.setWidth("status", n)} onFit={() => fit("status", "Status")} align={colAligns.aligns.status ?? "center"} onAlign={(a) => colAligns.setAlign("status", a)} />
              <ActionsHeader width={cols.widths.actions} onWidth={(n) => cols.setWidth("actions", n)} onFit={() => fit("actions", "Actions")} />
            </tr>
          </thead>
          <tbody>
            {sort.sorted.length === 0 ? (
              <tr>
                <td colSpan={dragEnabled ? 8 : 7} className="px-4 py-8 text-center text-muted-foreground">
                  {data.receipts.length === 0 ? "No receipts yet." : "No receipts match this search or filter."}
                </td>
              </tr>
            ) : (
              <>
              <VirtPad height={listVirt.padTop} colSpan={dragEnabled ? 8 : 7} />
              {listVirt.items.map((v) => {
                const receipt = sort.sorted[v.index];
                if (!receipt) return null;
                const bank = idx.banksById.get(receipt.bankId);
                const applyStatus = (next: ReceiptStatusAction) => {
                  try {
                    if (next === "void") {
                      voidReceipt(receipt.id);
                      toast.success("Receipt voided.");
                      return;
                    }
                    const recon = next === "cleared" ? "cleared" : "pending";
                    setCashRecon({
                      kind: receipt.kind === "payment" ? "payment" : "receipt",
                      sourceId: receipt.id,
                      recon,
                    });
                    toast.success(recon === "cleared" ? "Cleared." : "Pending.");
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not update status.");
                  }
                };
                const rowActions = (
                  <RowActions
                    items={[
                      { label: "Delete", danger: true, onSelect: () => setDeleting(receipt) },
                    ]}
                  />
                );
                return (
                  <tr
                      key={receipt.id}
                        className="border-b border-border/70 last:border-0"
                        data-active={pointer.activeId === receipt.id ? "true" : undefined}
                        data-focused={pointer.activeId === receipt.id ? "true" : undefined}
                        data-row-id={receipt.id}
                        aria-current={pointer.activeId === receipt.id ? "true" : undefined}
                        {...drag.bind(receipt.id)}
                        {...openProps("receipt", receipt.id)}
                        onClick={() => pointer.setActiveId(receipt.id)}
                        onContextMenu={(e) => {
                          pointer.setActiveId(receipt.id);
                          receiptContextMenu(e, receipt);
                        }}
                      >
                        {dragEnabled ? (
                          <td className="px-4 py-3">
                            <DragHandle enabled={dragOn} />
                          </td>
                        ) : null}
                        <td className={cn("px-4 py-3 font-medium", alignClass(colAligns.aligns.number ?? "center"))} data-col="number" data-align={colAligns.aligns.number ?? "center"}>{receipt.number}</td>
                        <td className={cn("px-4 py-3 whitespace-nowrap", alignClass(colAligns.aligns.date ?? "center"))} data-col="date" data-align={colAligns.aligns.date ?? "center"}>{formatDate(receipt.date)}</td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.from ?? "center"))} data-col="from" data-align={colAligns.aligns.from ?? "center"}>
                          <p>{receipt.receivedFrom}</p>
                          <p className="text-xs text-muted-foreground">
                            {`${bank?.nickname ?? ""}${receipt.checkNumber ? ` · Chk ${receipt.checkNumber}` : ""}`}
                          </p>
                        </td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.kind ?? "center"))} data-col="kind" data-align={colAligns.aligns.kind ?? "center"}>
                          <ReceiptBadge status={receipt.status} kind={receipt.kind} method={receipt.method} />
                        </td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.amount ?? "center"))} data-col="amount" data-align={colAligns.aligns.amount ?? "center"}>
                          <Money amount={receipt.amount} currency={data.settings.currency} />
                        </td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.status ?? "center"))} data-col="status" data-align={colAligns.aligns.status ?? "center"} onClick={(e) => e.stopPropagation()} onDoubleClick={stopOpen}>
                          <ReceiptStatusControl
                            status={receipt.status}
                            recon={receipt.recon ?? "pending"}
                            kind={receipt.kind}
                            method={receipt.method}
                            onAction={applyStatus}
                          />
                        </td>
                        <td className="col-actions" data-col="actions" onDoubleClick={stopOpen}>
                          {rowActions}
                        </td>
                      </tr>
                );
              })}
              <VirtPad height={listVirt.padBottom} colSpan={dragEnabled ? 8 : 7} />
              </>
            )}
          </tbody>
        </table>
      </ListCard>
      )}
      <ListPrint
        title="Receipts"
        visible={vis.on}
        columns={[
          { key: "number", label: "Number" },
          { key: "date", label: "Date" },
          { key: "from", label: "Received from" },
          { key: "kind", label: "Kind" },
          { key: "amount", label: "Amount", align: "right" },
          { key: "status", label: "Status" },
        ]}
        rows={sort.sorted.map((r) => ({
          number: r.number,
          date: formatDate(r.date),
          from: r.receivedFrom,
          kind: r.kind === "payment" ? "On account" : "Cash sale",
          amount: formatMoney(r.amount, data.settings.currency),
          status: r.status,
        }))}
      />
      <p className="mt-3 text-xs text-muted-foreground">
        Void keeps a cancelled stub. Delete takes the ticket off the ledger so you can re-enter it.
      </p>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        {kind === "payment" ? (
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <DialogTitle className="sr-only">Receive payment</DialogTitle>
            {createOpen ? (
              <CustomerPayment initialMethod={form.method} onClose={() => setCreateOpen(false)} />
            ) : null}
          </DialogContent>
        ) : (
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{form.method === "check" ? "Cash sale by check" : "Cash sale"}</DialogTitle>
            <DialogDescription>Named customer on file. Debits the bank, credits income.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date">
                <DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} />
              </Field>
              <Field label="Deposit to">
                <BankCombo
                  valueId={form.bankId}
                  onChoose={(id) => setForm({ ...form, bankId: id })}
                  label="Deposit to"
                  placeholder="Type a bank"
                />
              </Field>
            </div>
            <Field label="Customer">
              <PartyCombo
                items={data.customers}
                valueId={form.customerId}
                valueName={data.customers.find((c) => c.id === form.customerId)?.name ?? ""}
                label="Customer"
                placeholder="Type a customer"
                onChoose={(id, name) => setForm({ ...form, customerId: id, receivedFrom: name, invoiceId: "" })}
                onName={(name) => setForm({ ...form, receivedFrom: name, customerId: form.customerId })}
                onCreate={(name) => {
                  const id = newId();
                  addCustomer({ ...EMPTY_CUSTOMER, id, name });
                  return { id, name };
                }}
              />
            </Field>
            <Field label="Received from">
              <Input
                value={form.receivedFrom}
                onChange={(e) => setForm({ ...form, receivedFrom: e.target.value })}
                placeholder="Leave blank to use the customer name"
              />
            </Field>
            {data.settings.taxEnabled ? (
              <Field label="Tax %">
                <Input value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: e.target.value })} inputMode="decimal" />
              </Field>
            ) : null}
            <EntryLines
              lines={form.lines}
              onChange={(lines) => setForm({ ...form, lines })}
              dragEnabled={dragEnabled}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Tender">
                <Select
                  value={form.method}
                  onValueChange={(v) => setForm({ ...form, method: v as ReceiptMethod })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="check">Check</SelectItem>
                    <SelectItem value="card">Credit / Debit</SelectItem>
                    <SelectItem value="echeck">e-Check</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {methodNeedsReference(form.method) ? (
                <Field label={methodRefLabel(form.method)}>
                  <Input
                    value={form.checkNumber}
                    onChange={(e) => setForm({ ...form, checkNumber: e.target.value })}
                    placeholder={form.method === "check" ? "1044" : "Reference"}
                  />
                </Field>
              ) : (
                <div />
              )}
            </div>
            <Field label="Memo">
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                try {
                  createCashSale({
                    date: form.date,
                    bankId: form.bankId,
                    customerId: form.customerId,
                    receivedFrom: form.receivedFrom,
                    notes: form.notes,
                    taxRate: data.settings.taxEnabled ? Number(form.taxRate) || 0 : 0,
                    method: form.method,
                    checkNumber: form.checkNumber,
                    lines: form.lines.map((l) => ({
                      description: l.description,
                      quantity: Number(l.quantity) || 0,
                      unitPrice: parseAmountToCents(l.unitPrice),
                    })),
                  });
                  toast.success(form.method === "check" ? "Check receipt posted." : "Cash sale posted.");
                  setCreateOpen(false);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not post receipt.");
                }
              }}
            >
              Post receipt
            </Button>
          </DialogFooter>
        </DialogContent>
        )}
      </Dialog>

      <ConfirmDelete
        open={Boolean(deleting)}
        title="Delete receipt?"
        body="Removes this ticket and takes it off the ledger so you can enter it again."
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          try {
            removeReceipt(deleting.id);
            toast.success("Receipt deleted.");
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
