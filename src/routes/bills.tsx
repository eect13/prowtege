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
import { copyMoneyEntries, copyText, useContextMenu, type ContextMenuEntry } from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DragHandle } from "@/components/drag-handle";
import { CsvButton } from "@/components/export-menu";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue, useListPeriod } from "@/components/list-filters";
import { useReportViewCount } from "@/components/status-bar";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import { ListCard, listColClass, listColWidthStyle, listTableStyle} from "@/components/list-table";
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
import { Textarea } from "@/components/ui/textarea";
import { billRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { addDaysIso, formatDate, formatMoney, parseAmountToCents, todayIso } from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { billBalance } from "@/lib/finance/ledger";
import { openProps, openTxn, stopOpen } from "@/lib/finance/open-record";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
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
  const expenseAccounts = data.accounts.filter((a) => a.type === "expense");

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
  const [form, setForm] = useState({
    vendorId: "",
    date: today,
    dueDate: addDaysIso(today, 15),
    amount: "",
    accountId: expenseAccounts[0]?.id ?? "",
    memo: "",
    reference: "",
    taxRate: String(data.settings.taxEnabled ? data.settings.defaultTaxRate : 0),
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
  const colAligns = useColAligns("prowtege-bills-col-aligns", Object.keys(BILL_COLS) as Array<keyof typeof BILL_COLS>);
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((b) => b.id),
    onOpen: openBill,
  });
  const listVirt = useListVirtualizer(sort.sorted.length, gridRef, (index) => sort.sorted[index]?.id ?? index, 48, view === "list");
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

  return (
    <AppShell
      title="Bills"
      description="Vendor invoices on accounts payable. Pay from a bank, or void and delete once reversed."
      wide
      actions={
        <>
          <CsvButton filename="bills.csv" rows={billRows(data)} visible={vis.on} />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus />
            New bill
          </Button>
        </>
      }
    >
      {data.vendors.length === 0 ? (
        <p className="mb-4 text-sm text-muted-foreground">Type a new vendor on the bill and press Enter to add them.</p>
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
          defaultPreset="all"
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
          hiddenCount={vis.hiddenCount}
          extra={viewColumnExtra(BILL_CHIPS, vis)}
          onFitAll={fitAll}
        />
      </ListToolbar>

      {outsideOpenCount > 0 ? (
        <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-950 dark:text-amber-200">
          <span>
            {outsideOpenCount} open unpaid {outsideOpenCount === 1 ? "bill sits" : "bills sit"} outside this date period.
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
          empty={data.bills.length === 0 ? "No bills yet." : "No bills match this search or filter."}
          rows={sort.sorted.map((bill) => {
            const due = billBalance(bill);
            const overdue = due > 0 && bill.dueDate < today && bill.status !== "void" && bill.status !== "paid";
            return {
              id: bill.id,
              title: `${bill.number} · ${idx.vendorsById.get(bill.vendorId)?.name ?? "—"}`,
              meta: formatDate(bill.date),
              amount: bill.amount,
              open: due > 0 && due !== bill.amount ? due : undefined,
              currency: data.settings.currency,
              status: <BillBadge status={bill.status} overdue={overdue} />,
              onOpen: () => openTxn("bill", bill.id),
              onContextMenu: (e) => {
                const canPay = due > 0 && bill.status !== "void";
                const items: ContextMenuEntry[] = [
                  { label: "Open / Edit", icon: <ExternalLink className="size-3.5" />, onSelect: () => openTxn("bill", bill.id) },
                  ...(canPay
                    ? [{
                        label: "Pay bill…",
                        onSelect: () => {
                          setPayId(bill.id);
                          setPayForm({ amount: String(due / 100), date: today, bankId: data.banks.find((b) => !b.archived)?.id ?? "" });
                        },
                      }]
                    : []),
                  ...(bill.vendorId ? [{ label: "Open vendor", onSelect: () => openTxn("vendor", bill.vendorId) }] : []),
                  ...(bill.status !== "void" && bill.status !== "paid"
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
                              toast.error(err instanceof Error ? err.message : "Could not void bill.");
                            }
                          },
                        },
                      ]
                    : []),
                  "separator",
                  ...copyMoneyEntries(bill.amount, data.settings.currency, "bill amount"),
                  ...(due > 0 && due !== bill.amount ? copyMoneyEntries(due, data.settings.currency, "balance due") : []),
                  { label: "Copy bill #", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(bill.number, "bill number") },
                  "separator",
                  { label: "Delete bill", icon: <Trash2 className="size-3.5" />, destructive: true, onSelect: () => setDeleting(bill) },
                ];
                openMenu(e, items);
              },
              onDelete: () => setDeleting(bill),
            };
          })}
        />
      ) : (
      <ListCard ref={pointer.bindContainer(gridRef)} tabIndex={0} className="doc-list outline-none" {...vis.hideAttrs}>
        <table ref={cols.tableRef} className="text-sm" style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}>
          <colgroup>
            {dragEnabled ? <col style={{ width: 44 }} /> : null}
            {(Object.keys(BILL_COLS) as Array<keyof typeof BILL_COLS>).map((id) => (
              <col key={id} className={listColClass(id)} style={listColWidthStyle(id, cols.widths[id], vis.on[id] !== false)} data-col={id} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              {dragEnabled ? (
                <SortHeader label="Order" column="order" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} />
              ) : null}
              <SortHeader label="Number" column="number" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.number} onWidth={(n) => cols.setWidth("number", n)} onFit={() => fit("number", "Number")} align={colAligns.aligns.number ?? "center"} onAlign={(a) => colAligns.setAlign("number", a)} />
              <SortHeader label="Vendor" column="vendor" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.vendor} onWidth={(n) => cols.setWidth("vendor", n)} onFit={() => fit("vendor", "Vendor")} align={colAligns.aligns.vendor ?? "center"} onAlign={(a) => colAligns.setAlign("vendor", a)} fill />
              <SortHeader label="Date" column="date" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.date} onWidth={(n) => cols.setWidth("date", n)} onFit={() => fit("date", "Date")} align={colAligns.aligns.date ?? "center"} onAlign={(a) => colAligns.setAlign("date", a)} />
              <SortHeader label="Due" column="due" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.due} onWidth={(n) => cols.setWidth("due", n)} onFit={() => fit("due", "Due")} align={colAligns.aligns.due ?? "center"} onAlign={(a) => colAligns.setAlign("due", a)} />
              <SortHeader label="Amount" column="amount" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.amount} onWidth={(n) => cols.setWidth("amount", n)} onFit={() => fit("amount", "Amount")} align={colAligns.aligns.amount ?? "center"} onAlign={(a) => colAligns.setAlign("amount", a)} />
              <SortHeader label="Balance" column="balance" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.balance} onWidth={(n) => cols.setWidth("balance", n)} onFit={() => fit("balance", "Balance")} align={colAligns.aligns.balance ?? "center"} onAlign={(a) => colAligns.setAlign("balance", a)} />
              <SortHeader label="Status" column="status" sortKey={sort.key} dir={sort.dir} onToggle={sort.toggle} width={cols.widths.status} onWidth={(n) => cols.setWidth("status", n)} onFit={() => fit("status", "Status")} align={colAligns.aligns.status ?? "center"} onAlign={(a) => colAligns.setAlign("status", a)} />
              <ActionsHeader width={cols.widths.actions} onWidth={(n) => cols.setWidth("actions", n)} onFit={() => fit("actions", "Actions")} />
            </tr>
          </thead>
          <tbody>
            {sort.sorted.length === 0 ? (
              <tr>
                <td colSpan={dragEnabled ? 9 : 8} className="px-4 py-8 text-center text-muted-foreground">
                  {data.bills.length === 0 ? "No bills yet." : "No bills match this search or filter."}
                </td>
              </tr>
            ) : (
              <>
              <VirtPad height={listVirt.padTop} colSpan={dragEnabled ? 9 : 8} />
              {listVirt.items.map((v) => {
                const bill = sort.sorted[v.index];
                if (!bill) return null;
                const vendor = idx.vendorsById.get(bill.vendorId);
                const due = billBalance(bill);
                const overdue = due > 0 && bill.dueDate < today && bill.status !== "void" && bill.status !== "paid";
                const canPay = due > 0 && bill.status !== "void";
                const openPay = () => {
                  setPayId(bill.id);
                  setPayForm({
                    amount: String(due / 100),
                    date: today,
                    bankId: data.banks.find((b) => !b.archived)?.id ?? "",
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
                      ...(bill.status !== "void" && bill.status !== "paid"
                        ? [
                            {
                              label: "Void",
                              onSelect: () => {
                                try {
                                  voidBill(bill.id);
                                  toast.success("Bill voided.");
                                } catch (err) {
                                  toast.error(err instanceof Error ? err.message : "Could not void bill.");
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
                            { label: "Open / Edit", icon: <ExternalLink className="size-3.5" />, onSelect: () => openTxn("bill", bill.id) },
                            ...(canPay ? [{ label: "Pay bill…", onSelect: openPay }] : []),
                            ...(bill.vendorId ? [{ label: "Open vendor", onSelect: () => openTxn("vendor", bill.vendorId) }] : []),
                            ...(bill.status !== "void" && bill.status !== "paid"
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
                                        toast.error(err instanceof Error ? err.message : "Could not void bill.");
                                      }
                                    },
                                  },
                                ]
                              : []),
                            "separator",
                            ...copyMoneyEntries(bill.amount, data.settings.currency, "bill amount"),
                            ...(due > 0 && due !== bill.amount ? copyMoneyEntries(due, data.settings.currency, "balance due") : []),
                            { label: "Copy bill #", icon: <Copy className="size-3.5" />, onSelect: () => void copyText(bill.number, "bill number") },
                            "separator",
                            { label: "Delete bill", icon: <Trash2 className="size-3.5" />, destructive: true, onSelect: () => setDeleting(bill) },
                          ];
                          openMenu(e, items);
                        }}
                      >
                        {dragEnabled ? (
                          <td className="px-4 py-3">
                            <DragHandle enabled={dragOn} />
                          </td>
                        ) : null}
                        <td className={cn("px-4 py-3 font-medium", alignClass(colAligns.aligns.number ?? "center"))} data-col="number" data-align={colAligns.aligns.number ?? "center"}>{bill.number}</td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.vendor ?? "center"))} data-col="vendor" data-align={colAligns.aligns.vendor ?? "center"}>{vendor?.name ?? "—"}</td>
                        <td className={cn("px-4 py-3 whitespace-nowrap", alignClass(colAligns.aligns.date ?? "center"))} data-col="date" data-align={colAligns.aligns.date ?? "center"}>{formatDate(bill.date)}</td>
                        <td className={cn("px-4 py-3 whitespace-nowrap", alignClass(colAligns.aligns.due ?? "center"))} data-col="due" data-align={colAligns.aligns.due ?? "center"}>{formatDate(bill.dueDate)}</td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.amount ?? "center"))} data-col="amount" data-align={colAligns.aligns.amount ?? "center"}>
                          <Money amount={bill.amount} currency={data.settings.currency} />
                        </td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.balance ?? "center"))} data-col="balance" data-align={colAligns.aligns.balance ?? "center"}>
                          <Money amount={due} currency={data.settings.currency} />
                        </td>
                        <td className={cn("px-4 py-3", alignClass(colAligns.aligns.status ?? "center"))} data-col="status" data-align={colAligns.aligns.status ?? "center"}>
                          <BillBadge status={bill.status} overdue={overdue} />
                        </td>
                        <td className="col-actions" data-col="actions" onDoubleClick={stopOpen}>
                          {rowActions}
                        </td>
                      </tr>
                );
              })}
              <VirtPad height={listVirt.padBottom} colSpan={dragEnabled ? 9 : 8} />
              </>
            )}
          </tbody>
        </table>
      </ListCard>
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
        rows={sort.sorted.map((b) => ({
          number: b.number,
          vendor: idx.vendorsById.get(b.vendorId)?.name ?? "",
          date: formatDate(b.date),
          due: formatDate(b.dueDate),
          amount: formatMoney(b.amount, data.settings.currency),
          balance: formatMoney(billBalance(b), data.settings.currency),
          status: b.status,
        }))}
      />

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) {
            setForm((prev) => ({
              ...prev,
              vendorId: "",
              amount: "",
              taxRate: "",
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
                items={data.vendors}
                valueId={form.vendorId}
                valueName={data.vendors.find((v) => v.id === form.vendorId)?.name ?? ""}
                label="Vendor"
                placeholder="Type a vendor"
                onChoose={(id) => setForm({ ...form, vendorId: id })}
                onCreate={(name) => {
                  const id = newId();
                  addVendor({ ...EMPTY_VENDOR, id, name });
                  return { id, name };
                }}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Bill date">
                <DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} />
              </Field>
              <Field label="Due date">
                <DateInput value={form.dueDate} onChange={(dueDate) => setForm({ ...form, dueDate })} />
              </Field>
            </div>
            <Field label="Amount">
              <Input value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} inputMode="decimal" />
            </Field>
            {data.settings.taxEnabled ? (
              <Field label="Tax %">
                <Input value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: e.target.value })} inputMode="decimal" />
              </Field>
            ) : null}
            <Field label="Charge to">
              <AccountCombo
                valueId={form.accountId}
                onChoose={(id) => setForm({ ...form, accountId: id })}
                type="expense"
                label="Charge to"
              />
            </Field>
            <Field label="Reference">
              <Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </Field>
            <Field label="Memo">
              <Textarea value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} />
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
                  createBill({
                    vendorId: form.vendorId,
                    date: form.date,
                    dueDate: form.dueDate,
                    amount: parseAmountToCents(form.amount),
                    accountId: form.accountId,
                    memo: form.memo,
                    reference: form.reference,
                    taxRate: data.settings.taxEnabled ? Number(form.taxRate) || 0 : 0,
                  });
                  setCreateOpen(false);
                  toast.success("Bill posted.");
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
              <DateInput value={payForm.date} onChange={(date) => setPayForm({ ...payForm, date })} />
            </Field>
            <Field label="Amount">
              <Input value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} inputMode="decimal" />
            </Field>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                if (!payId) return;
                try {
                  payBill({
                    billId: payId,
                    date: payForm.date,
                    amount: parseAmountToCents(payForm.amount),
                    bankId: payForm.bankId,
                  });
                  setPayId(null);
                  toast.success("Bill paid.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not pay bill.");
                }
              }}
            >
              Record payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
