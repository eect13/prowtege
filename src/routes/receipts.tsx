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
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DragHandle } from "@/components/drag-handle";
import { EntryLines, type DraftLine } from "@/components/entry-lines";
import { CsvButton } from "@/components/export-menu";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue, useListPeriod } from "@/components/list-filters";
import { useReportViewCount } from "@/components/status-bar";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { computeTaxSplitCents, TaxControl, type TaxMode } from "@/components/tax-control";
import { receiptRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { methodNeedsReference, methodRefLabel } from "@/lib/finance/methods";
import { openProps, openTxn, stopOpen } from "@/lib/finance/open-record";
import {
  formatDate,
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import {
  cashLineTypeLabel,
  detectPreSaveDuplicate,
  receiptRefDisplay,
  type DuplicateMatch,
} from "@/lib/finance/register";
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
  const [kindFilter, setKindFilter] = useState<
    "all" | "cash-sale" | "payment" | "safekeep" | "void"
  >("all");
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
    taxOn: false,
    taxMode: "exclusive" as TaxMode,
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
      if (kindFilter === "cash-sale" && (r.kind !== "cash-sale" || r.status === "void"))
        return false;
      if (kindFilter === "payment" && (r.kind !== "payment" || r.status === "void")) return false;
      if (kindFilter === "safekeep") {
        const bank = idx.banksById.get(r.bankId);
        if (r.status === "void" || !bank?.isSafekeeping) return false;
      }
      if (!period.inRange(r.date)) return false;
      if (!q) return true;
      return [r.number, r.receivedFrom, r.memo, r.checkNumber].join(" ").toLowerCase().includes(q);
    });
  }, [data.receipts, deferredQuery, idx, kindFilter, period]);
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
  const colAligns = useColAligns(
    "prowtege-receipts-col-aligns",
    Object.keys(RCP_COLS) as Array<keyof typeof RCP_COLS>,
  );
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((r) => r.id),
    onOpen: openReceipt,
  });
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
    48,
    view === "list",
  );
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

  const postedInPeriod = useMemo(
    () => data.receipts.filter((r) => r.status === "posted" && period.inRange(r.date)),
    [data.receipts, period],
  );
  const periodCashSales = postedInPeriod
    .filter((r) => r.kind === "cash-sale")
    .reduce((s, r) => s + r.amount, 0);
  const periodOnAccount = postedInPeriod
    .filter((r) => r.kind === "payment")
    .reduce((s, r) => s + r.amount, 0);
  const periodSafekeeping = postedInPeriod
    .filter((r) => idx.banksById.get(r.bankId)?.isSafekeeping)
    .reduce((s, r) => s + r.amount, 0);
  const [pendingDup, setPendingDup] = useState<DuplicateMatch | null>(null);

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
      bankId:
        data.banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
        data.banks.find((b) => !b.archived)?.id ??
        "",
      accountId: defaultIncome,
      customerId: "",
      receivedFrom: "",
      invoiceId: "",
      amount: "",
      notes: "",
      taxOn: false,
      taxMode: "exclusive",
      taxRate: String(data.settings.defaultTaxRate),
      method,
      checkNumber: "",
      lines: [{ description: "", quantity: "1", unitPrice: "" }],
    });
    setCreateOpen(true);
  }

  function commitSale(bypassDuplicate = false) {
    try {
      const parsedLines = form.lines.map((l) => {
        const p = parseStrictAmountCents(l.unitPrice);
        return {
          description: l.description,
          quantity: Number(l.quantity) || 0,
          unitPrice: p.ok ? p.cents : 0,
          valid: p.ok,
          err: p.ok ? "" : p.error,
        };
      });
      const bad = parsedLines.find((l) => !l.valid || l.quantity <= 0);
      if (bad) {
        toast.error(bad.err || "Enter valid quantities and amounts.");
        return;
      }
      const taxRate =
        data.settings.taxEnabled && form.taxOn ? Math.max(0, Number(form.taxRate) || 0) : 0;
      const rawSub = parsedLines.reduce((sum, l) => sum + Math.round(l.quantity * l.unitPrice), 0);
      const { totalCents } = computeTaxSplitCents(rawSub, taxRate, form.taxMode);
      const customerName = form.customerId
        ? data.customers.find((c) => c.id === form.customerId)?.name
        : "";
      const receivedFrom = form.receivedFrom.trim() || customerName || "Walk-in customer";
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: form.bankId,
          date: form.date,
          amount: totalCents,
          direction: "in",
          party: receivedFrom || undefined,
          kind: "receipt",
          refKind: form.checkNumber.trim() ? "receipt" : undefined,
          refNumber: form.checkNumber.trim() || undefined,
        });
        if (dup) {
          setPendingDup(dup);
          return;
        }
      }
      createCashSale({
        date: form.date,
        bankId: form.bankId,
        customerId: form.customerId,
        receivedFrom,
        notes: form.notes,
        taxRate,
        taxInclusive: taxRate > 0 && form.taxMode === "inclusive",
        method: form.method,
        checkNumber: form.checkNumber,
        lines: parsedLines.map(({ description, quantity, unitPrice }) => ({
          description,
          quantity,
          unitPrice,
        })),
      });
      const bankName = idx.banksById.get(form.bankId)?.nickname ?? "bank";
      const label = cashLineTypeLabel({ kind: "receipt", method: form.method });
      const refBit = form.checkNumber.trim() ? ` (#${form.checkNumber.trim()})` : "";
      toast.success(
        `${label}${refBit} — ${formatMoney(totalCents, data.settings.currency)} deposited to ${bankName}.`,
      );
      setCreateOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post receipt.");
    }
  }

  function receiptContextMenu(e: React.MouseEvent, receipt: Receipt) {
    const items: ContextMenuEntry[] = [
      {
        label: "Open / Edit",
        icon: <ExternalLink className="size-3.5" />,
        onSelect: () => openTxn("receipt", receipt.id),
      },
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
                  setCashRecon({
                    kind: receipt.kind === "payment" ? "payment" : "receipt",
                    sourceId: receipt.id,
                    recon: next,
                  });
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
      {
        label: "Copy receipt #",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(receipt.number, "receipt number"),
      },
      ...(receipt.checkNumber
        ? [
            {
              label: `Copy ${methodRefLabel(receipt.method).toLowerCase()}`,
              icon: <Copy className="size-3.5" />,
              onSelect: () =>
                void copyText(receipt.checkNumber, methodRefLabel(receipt.method).toLowerCase()),
            },
          ]
        : []),
      {
        label: "Copy received from",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(receipt.receivedFrom, "payer"),
      },
      ...(receipt.recon !== "reconciled"
        ? [
            "separator" as const,
            {
              label: "Delete receipt",
              icon: <Trash2 className="size-3.5" />,
              destructive: true,
              onSelect: () => setDeleting(receipt),
            },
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
          <CsvButton
            filename="receipts.csv"
            rows={() => receiptRows({ ...data, receipts: sort.sorted })}
            visible={vis.on}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button
            variant="outline"
            onClick={() => openCreate("payment")}
            disabled={openInvoices.length === 0}
          >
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
          label="Cash sales (period)"
          value={<Money amount={periodCashSales} currency={data.settings.currency} />}
        />
        <StatCard
          label="On account (period)"
          value={<Money amount={periodOnAccount} currency={data.settings.currency} />}
        />
        <StatCard
          label="In safekeeping (period)"
          value={<Money amount={periodSafekeeping} currency={data.settings.currency} />}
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
          defaultPreset="month"
          selects={[
            {
              label: "Kind",
              value: kindFilter,
              options: [
                { value: "all", label: "All" },
                { value: "cash-sale", label: "Cash sale" },
                { value: "payment", label: "On account" },
                { value: "safekeep", label: "In safekeeping" },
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
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(RCP_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>

      {view === "grid" ? (
        <DocCards
          empty={
            data.receipts.length === 0
              ? "No receipts yet."
              : "No receipts match this search or filter."
          }
          rows={sort.sorted.map((r) => {
            const bank = idx.banksById.get(r.bankId);
            const ref = r.checkNumber ? receiptRefDisplay(r.method, r.checkNumber, "") : "";
            return {
              id: r.id,
              title: `${r.number} · ${r.receivedFrom}`,
              meta: [formatDate(r.date), bank?.nickname, ref, r.memo?.trim()]
                .filter(Boolean)
                .join(" · "),
              amount: r.amount,
              currency: data.settings.currency,
              status: <ReceiptBadge status={r.status} kind={r.kind} method={r.method} />,
              actions: (
                <ReceiptStatusControl
                  status={r.status}
                  recon={r.recon ?? "pending"}
                  kind={r.kind}
                  method={r.method}
                  onAction={(next) => {
                    try {
                      if (next === "void") {
                        voidReceipt(r.id);
                        toast.success("Receipt voided.");
                        return;
                      }
                      const recon = next === "cleared" ? "cleared" : "pending";
                      setCashRecon({
                        kind: r.kind === "payment" ? "payment" : "receipt",
                        sourceId: r.id,
                        recon,
                      });
                      toast.success(recon === "cleared" ? "Cleared." : "Pending.");
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not update status.");
                    }
                  }}
                />
              ),
              onOpen: () => openTxn("receipt", r.id),
              onContextMenu: (e) => receiptContextMenu(e, r),
            };
          })}
        />
      ) : (
        (() => {
          const visibleRcpKeys = (Object.keys(RCP_COLS) as Array<keyof typeof RCP_COLS>).filter(
            (id) => vis.on[id] !== false,
          );
          const rcpColSpan = Math.max(1, visibleRcpKeys.length + (dragEnabled ? 1 : 0));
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
                  {visibleRcpKeys.map((id) => (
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
                        fill={vis.on.from === false}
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
                    {vis.on.from !== false ? (
                      <SortHeader
                        label="Received from"
                        column="from"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.from}
                        onWidth={(n) => cols.setWidth("from", n)}
                        onFit={() => fit("from", "Received from")}
                        align={colAligns.aligns.from ?? "center"}
                        onAlign={(a) => colAligns.setAlign("from", a)}
                        fill
                      />
                    ) : null}
                    {vis.on.kind !== false ? (
                      <SortHeader
                        label="Kind"
                        column="kind"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.kind}
                        onWidth={(n) => cols.setWidth("kind", n)}
                        onFit={() => fit("kind", "Kind")}
                        align={colAligns.aligns.kind ?? "center"}
                        onAlign={(a) => colAligns.setAlign("kind", a)}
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
                        colSpan={rcpColSpan}
                        className="px-4 py-8 text-center text-muted-foreground"
                      >
                        {data.receipts.length === 0
                          ? "No receipts yet."
                          : "No receipts match this search or filter."}
                      </td>
                    </tr>
                  ) : (
                    <>
                      <VirtPad height={listVirt.padTop} colSpan={rcpColSpan} />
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
                            toast.error(
                              err instanceof Error ? err.message : "Could not update status.",
                            );
                          }
                        };
                        const rowActions =
                          receipt.recon === "reconciled" ? null : (
                            <RowActions
                              items={[
                                {
                                  label: "Delete",
                                  danger: true,
                                  onSelect: () => setDeleting(receipt),
                                },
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
                            {vis.on.number !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 font-medium",
                                  alignClass(colAligns.aligns.number ?? "center"),
                                )}
                                data-col="number"
                                data-align={colAligns.aligns.number ?? "center"}
                              >
                                {receipt.number}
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
                                {formatDate(receipt.date)}
                              </td>
                            ) : null}
                            {vis.on.from !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.from ?? "center"),
                                )}
                                data-col="from"
                                data-align={colAligns.aligns.from ?? "center"}
                              >
                                <p>{receipt.receivedFrom}</p>
                                <p className="text-xs text-muted-foreground">
                                  {`${bank?.nickname ?? ""}${receipt.checkNumber ? ` · ${receiptRefDisplay(receipt.method, receipt.checkNumber, "")}` : ""}`}
                                </p>
                              </td>
                            ) : null}
                            {vis.on.kind !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.kind ?? "center"),
                                )}
                                data-col="kind"
                                data-align={colAligns.aligns.kind ?? "center"}
                              >
                                <ReceiptBadge
                                  status={receipt.status}
                                  kind={receipt.kind}
                                  method={receipt.method}
                                />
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
                                <Money amount={receipt.amount} currency={data.settings.currency} />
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
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={stopOpen}
                              >
                                <ReceiptStatusControl
                                  status={receipt.status}
                                  recon={receipt.recon ?? "pending"}
                                  kind={receipt.kind}
                                  method={receipt.method}
                                  onAction={applyStatus}
                                />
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
                      <VirtPad height={listVirt.padBottom} colSpan={rcpColSpan} />
                    </>
                  )}
                </tbody>
              </table>
            </ListCard>
          );
        })()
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
        rows={() =>
          sort.sorted.map((r) => ({
            number: r.number,
            date: formatDate(r.date),
            from: r.receivedFrom,
            kind:
              r.kind === "safekeep"
                ? "Safekeep"
                : cashLineTypeLabel({
                    kind: r.kind === "payment" ? "payment" : "receipt",
                    method: r.method,
                  }),
            amount: formatMoney(r.amount, data.settings.currency),
            status:
              r.status === "void"
                ? "Void"
                : r.recon === "reconciled"
                  ? "Reconciled"
                  : r.recon === "cleared"
                    ? "Cleared"
                    : "Pending",
          }))
        }
      />
      <p className="mt-3 text-xs text-muted-foreground">
        Void keeps a cancelled stub. Delete takes the ticket off the ledger so you can re-enter it.
      </p>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        {kind === "payment" ? (
          <DialogContent className="max-w-3xl">
            <DialogTitle className="sr-only">Receive payment</DialogTitle>
            {createOpen ? (
              <CustomerPayment initialMethod={form.method} onClose={() => setCreateOpen(false)} />
            ) : null}
          </DialogContent>
        ) : (
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {cashLineTypeLabel({ kind: "receipt", method: form.method })}
              </DialogTitle>
              <DialogDescription>
                Named or walk-in sale. Debits the bank, credits income.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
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
                  valueName={
                    data.customers.find((c) => c.id === form.customerId)?.name ?? form.receivedFrom
                  }
                  label="Customer"
                  placeholder="Type a customer"
                  onChoose={(id, name) =>
                    setForm({ ...form, customerId: id, receivedFrom: name, invoiceId: "" })
                  }
                  onName={(name) =>
                    setForm((prev) => {
                      const curCust = data.customers.find((c) => c.id === prev.customerId);
                      const keepId =
                        curCust && curCust.name.trim().toLowerCase() === name.trim().toLowerCase()
                          ? prev.customerId
                          : "";
                      return { ...prev, receivedFrom: name, customerId: keepId };
                    })
                  }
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
                  placeholder="Walk-in customer (optional)"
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
                amountCents={form.lines.reduce(
                  (sum, l) =>
                    sum +
                    Math.round((Number(l.quantity) || 0) * (parseAmountToCents(l.unitPrice) || 0)),
                  0,
                )}
                currency={data.settings.currency}
                label="Add tax"
                taxLabel="Tax"
              />
              <EntryLines
                lines={form.lines}
                onChange={(lines) => setForm({ ...form, lines })}
                dragEnabled={dragEnabled}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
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
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </Field>
            </div>
            <DialogFooter>
              <Button onClick={() => commitSale(false)}>Post receipt</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <DuplicateWarningDialog
        match={pendingDup}
        currency={data.settings.currency}
        onCancel={() => setPendingDup(null)}
        onConfirm={() => {
          setPendingDup(null);
          commitSale(true);
        }}
      />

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
