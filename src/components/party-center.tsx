import { Field } from "@/components/field";
import { StatementPrint } from "@/components/period-print";
import { requestPrint } from "@/components/print-preview";
import { Money } from "@/components/money";
import { PartyFields } from "@/components/party-form";
import {
  CustomerCreateDialog,
  VendorCreateDialog,
  type CustomerCreateKind,
  type VendorCreateKind,
} from "@/components/party-new";
import { BillBadge, CheckBadge, InvoiceBadge, ReceiptBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatRegisterDate, todayIso } from "@/lib/finance/format";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { customerOpenBalance, vendorOpenBalance } from "@/lib/finance/ledger";
import { openProps, openTxn } from "@/lib/finance/open-record";
import { useEntrySort } from "@/lib/finance/sort";
import {
  customerHistory,
  customerTotalSales,
  filterCustomerHistory,
  filterVendorHistory,
  partyHistoryRows,
  vendorHistory,
  vendorTotalSpend,
  type CustomerTxnFilter,
  type PartyTxn,
  type VendorTxnFilter,
} from "@/lib/finance/party-history";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { cn } from "@/lib/utils";
import { customerStatement } from "@/lib/finance/statement";
import {
  EMPTY_CUSTOMER,
  EMPTY_VENDOR,
  isEmployeeShadowVendor,
  type Customer,
  type Vendor,
} from "@/lib/finance/types";
import {
  ArrowLeft,
  ChevronDown,
  Copy,
  ExternalLink,
  PanelRightClose,
  Plus,
  Printer,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { copyMoneyEntries, copyText, useContextMenu } from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { CsvButton } from "@/components/export-menu";
import { SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { ListToolbar } from "@/components/filter-pills";
import {
  ListFilters,
  applySortValue,
  useLocalListPeriod,
  type FilterSelect,
} from "@/components/list-filters";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ListViewMenu } from "@/components/list-view-menu";
import { CardGrid, DocCards } from "@/components/doc-cards";
import { CardMoreButton } from "@/components/card-actions";
import { useListView } from "@/components/view-toggle";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";

const TXN_COLS = {
  date: 108,
  type: 108,
  number: 132,
  memo: 180,
  amount: 120,
  open: 110,
  balance: 120,
  status: 112,
} as const;
const TXN_CHIPS = [
  { id: "date", label: "Date" },
  { id: "type", label: "Type" },
  { id: "number", label: "No." },
  { id: "memo", label: "Memo" },
  { id: "amount", label: "Amount" },
  { id: "open", label: "Open" },
  { id: "balance", label: "Balance" },
  { id: "status", label: "Status" },
] as const;
const TXN_VIS_IDS = TXN_CHIPS.map((c) => c.id);

const TXN_SORT = [
  { value: "date:desc", label: "Date · newest" },
  { value: "date:asc", label: "Date · oldest" },
  { value: "number:asc", label: "Number" },
  { value: "amount:desc", label: "Amount high–low" },
];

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

function txnRowKey(row: Pick<PartyTxn, "rowKey" | "openKind" | "id">): string {
  return row.rowKey ?? `${row.openKind}-${row.id}`;
}

export function PartyTxnTable({
  rows,
  currency,
  empty,
  typeSelect,
  onExportChange,
}: {
  rows: PartyTxn[];
  currency: string;
  empty: string;
  typeSelect?: FilterSelect;
  onExportChange?: (rows: PartyTxn[], visible: Record<string, boolean>) => void;
}) {
  const tapOpens = useTapOpens();
  const [view, setView] = useListView("party-txn");
  const [query, setQuery] = useState("");
  const period = useLocalListPeriod("all");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (!period.inRange(row.date)) return false;
      if (!q) return true;
      return [row.date, row.type, row.number, row.memo].join(" ").toLowerCase().includes(q);
    });
  }, [rows, query, period]);
  const getters = useMemo(
    () => ({
      date: (row: PartyTxn) => row.date,
      type: (row: PartyTxn) => row.type,
      number: (row: PartyTxn) => row.number,
      memo: (row: PartyTxn) => row.memo,
      amount: (row: PartyTxn) => row.amount,
      open: (row: PartyTxn) => row.open,
      balance: (row: PartyTxn) => row.balance,
      status: (row: PartyTxn) =>
        row.invoiceStatus ?? row.billStatus ?? row.checkStatus ?? row.receiptStatus ?? "",
    }),
    [],
  );
  const sort = useEntrySort(filtered, "date", getters, "desc");
  const ids = useMemo(() => sort.sorted.map(txnRowKey), [sort.sorted]);
  const openRow = useCallback(
    (key: string) => {
      const row = rows.find((r) => txnRowKey(r) === key);
      if (row) openTxn(row.openKind, row.id);
    },
    [rows],
  );
  const { openMenu } = useContextMenu();
  const colAligns = useColAligns(
    "prowtege-party-txn-col-aligns",
    Object.keys(TXN_COLS) as Array<keyof typeof TXN_COLS>,
  );
  const pointer = useTableKeyboardFocus({ ids, onOpen: openRow });
  const wrapRef = useRef<HTMLDivElement>(null);
  const cols = useColWidths("prowtege-party-txn-cols", TXN_COLS);
  const vis = useColVisible("prowtege-party-txn-vis", TXN_VIS_IDS);
  const exportSigRef = useRef("");
  const onExportRef = useRef(onExportChange);
  onExportRef.current = onExportChange;
  useEffect(() => {
    if (!onExportRef.current) return;
    const visSig = TXN_VIS_IDS.map((id) => `${id}:${vis.on[id] !== false ? 1 : 0}`).join(",");
    const rowSig = ids.join("|");
    const sig = `${visSig}::${rowSig}`;
    if (sig === exportSigRef.current) return;
    exportSigRef.current = sig;
    onExportRef.current(sort.sorted, vis.on);
  }, [ids, sort.sorted, vis.on]);
  const listVirt = useListVirtualizer(sort.sorted.length, wrapRef, (index) => {
    const row = sort.sorted[index];
    return row ? txnRowKey(row) : index;
  });

  function fit(id: keyof typeof TXN_COLS, label: string) {
    const table = wrapRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }

  const txnGridRows = useMemo(
    () =>
      sort.sorted.map((row) => ({
        id: txnRowKey(row),
        title: `${row.type} ${row.number}`,
        meta: row.memo
          ? `${formatRegisterDate(row.date)} · ${row.memo}`
          : formatRegisterDate(row.date),
        amount: row.amount,
        amountClassName:
          row.openKind === "receipt" || row.openKind === "check" ? "text-credit" : undefined,
        open: row.open || null,
        balance: row.balance,
        currency,
        status: <TxnBadge row={row} />,
        onOpen: () => openTxn(row.openKind, row.id),
        onContextMenu: (e: React.MouseEvent) => {
          openMenu(e, [
            {
              label: `Open ${row.type}`,
              icon: <ExternalLink className="size-3.5" />,
              onSelect: () => openTxn(row.openKind, row.id),
            },
            "separator",
            ...copyMoneyEntries(row.amount, currency, "amount"),
            ...(row.open > 0 ? copyMoneyEntries(row.open, currency, "open balance") : []),
            {
              label: "Copy number",
              icon: <Copy className="size-3.5" />,
              onSelect: () => void copyText(row.number, "number"),
            },
          ]);
        },
      })),
    [sort.sorted, currency, openMenu],
  );

  return (
    <div>
      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search date, type, number, memo"
        label="Search transactions"
      >
        <ListFilters
          datePreset={period.preset}
          dateFrom={period.from}
          dateTo={period.to}
          onPreset={period.applyPreset}
          onDateFrom={period.setDateFrom}
          onDateTo={period.setDateTo}
          defaultPreset="all"
          selects={typeSelect ? [typeSelect] : []}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={TXN_SORT}
          onSort={(v) => applySortValue(sort.set, v)}
          onClear={() => {
            typeSelect?.onChange("all");
            period.reset();
          }}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(TXN_CHIPS, vis) : undefined}
          onFitAll={
            view === "list"
              ? () => {
                  (Object.keys(TXN_COLS) as Array<keyof typeof TXN_COLS>).forEach((id) => {
                    if (vis.on[id] === false) return;
                    fit(id, TXN_CHIPS.find((c) => c.id === id)?.label ?? id);
                  });
                }
              : undefined
          }
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>
      {sort.sorted.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          {query.trim() || period.preset !== "all" || (typeSelect && typeSelect.value !== "all")
            ? "No transactions match the active filters."
            : empty}
        </p>
      ) : view === "grid" ? (
        <DocCards empty={empty} rows={txnGridRows} />
      ) : (
        (() => {
          const txnVisibleIds = (Object.keys(TXN_COLS) as Array<keyof typeof TXN_COLS>).filter(
            (id) => vis.on[id] !== false,
          );
          return (
            <ListCard
              ref={pointer.bindContainer(wrapRef)}
              className="party-txn-table outline-none"
              tabIndex={0}
            >
              <table
                ref={cols.tableRef}
                className="text-sm"
                style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
              >
                <colgroup>
                  {txnVisibleIds.map((id) => (
                    <col
                      key={id}
                      className={cn(`col-txn-${id}`, listColClass(id))}
                      style={listColWidthStyle(id, cols.widths[id], true)}
                      data-col={id}
                    />
                  ))}
                </colgroup>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    {vis.on.date !== false ? (
                      <SortHeader
                        label="Date"
                        column="date"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        className="col-txn-date"
                        width={cols.widths.date}
                        onWidth={(n) => cols.setWidth("date", n)}
                        onFit={() => fit("date", "Date")}
                        align={colAligns.aligns.date ?? "center"}
                        onAlign={(a) => colAligns.setAlign("date", a)}
                      />
                    ) : null}
                    {vis.on.type !== false ? (
                      <SortHeader
                        label="Type"
                        column="type"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        className="col-txn-type"
                        width={cols.widths.type}
                        onWidth={(n) => cols.setWidth("type", n)}
                        onFit={() => fit("type", "Type")}
                        align={colAligns.aligns.type ?? "center"}
                        onAlign={(a) => colAligns.setAlign("type", a)}
                      />
                    ) : null}
                    {vis.on.number !== false ? (
                      <SortHeader
                        label="No."
                        column="number"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        className="col-txn-number"
                        width={cols.widths.number}
                        onWidth={(n) => cols.setWidth("number", n)}
                        onFit={() => fit("number", "No.")}
                        align={colAligns.aligns.number ?? "center"}
                        onAlign={(a) => colAligns.setAlign("number", a)}
                      />
                    ) : null}
                    {vis.on.memo !== false ? (
                      <SortHeader
                        label="Memo"
                        column="memo"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        className="col-txn-memo"
                        width={cols.widths.memo}
                        onWidth={(n) => cols.setWidth("memo", n)}
                        onFit={() => fit("memo", "Memo")}
                        align={colAligns.aligns.memo ?? "center"}
                        onAlign={(a) => colAligns.setAlign("memo", a)}
                        fill
                      />
                    ) : null}
                    {vis.on.amount !== false ? (
                      <SortHeader
                        label="Amount"
                        column="amount"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        className="col-txn-amount"
                        width={cols.widths.amount}
                        onWidth={(n) => cols.setWidth("amount", n)}
                        onFit={() => fit("amount", "Amount")}
                        align={colAligns.aligns.amount ?? "center"}
                        onAlign={(a) => colAligns.setAlign("amount", a)}
                      />
                    ) : null}
                    {vis.on.open !== false ? (
                      <SortHeader
                        label="Open"
                        column="open"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        className="col-txn-open"
                        width={cols.widths.open}
                        onWidth={(n) => cols.setWidth("open", n)}
                        onFit={() => fit("open", "Open")}
                        align={colAligns.aligns.open ?? "center"}
                        onAlign={(a) => colAligns.setAlign("open", a)}
                      />
                    ) : null}
                    {vis.on.balance !== false ? (
                      <SortHeader
                        label="Balance"
                        column="balance"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        className="col-txn-balance"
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
                        className="col-txn-status"
                        width={cols.widths.status}
                        onWidth={(n) => cols.setWidth("status", n)}
                        onFit={() => fit("status", "Status")}
                        align={colAligns.aligns.status ?? "center"}
                        onAlign={(a) => colAligns.setAlign("status", a)}
                      />
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  <VirtPad height={listVirt.padTop} colSpan={Math.max(1, txnVisibleIds.length)} />
                  {listVirt.items.map((v) => {
                    const row = sort.sorted[v.index];
                    if (!row) return null;
                    const key = txnRowKey(row);
                    return (
                      <tr
                        key={key}
                        className="cursor-pointer"
                        data-focused={pointer.activeId === key ? "true" : undefined}
                        data-row-id={key}
                        aria-current={pointer.activeId === key ? "true" : undefined}
                        {...openProps(row.openKind, row.id, { click: tapOpens })}
                        onClick={(e) => {
                          pointer.setActiveId(key);
                          if (tapOpens) {
                            e.preventDefault();
                            openTxn(row.openKind, row.id);
                          }
                        }}
                        onContextMenu={(e) => {
                          pointer.setActiveId(key);
                          openMenu(e, [
                            {
                              label: `Open ${row.type}`,
                              icon: <ExternalLink className="size-3.5" />,
                              onSelect: () => openTxn(row.openKind, row.id),
                            },
                            "separator",
                            ...copyMoneyEntries(row.amount, currency, "amount"),
                            ...(row.open > 0
                              ? copyMoneyEntries(row.open, currency, "open balance")
                              : []),
                            {
                              label: "Copy number",
                              icon: <Copy className="size-3.5" />,
                              onSelect: () => void copyText(row.number, "number"),
                            },
                          ]);
                        }}
                      >
                        {vis.on.date !== false ? (
                          <td
                            className={cn(
                              "col-txn-date px-3 py-2 whitespace-nowrap",
                              alignClass(colAligns.aligns.date ?? "center"),
                            )}
                            data-col="date"
                            data-align={colAligns.aligns.date ?? "center"}
                          >
                            {formatRegisterDate(row.date)}
                          </td>
                        ) : null}
                        {vis.on.type !== false ? (
                          <td
                            className={cn(
                              "col-txn-type px-3 py-2",
                              alignClass(colAligns.aligns.type ?? "center"),
                            )}
                            data-col="type"
                            data-align={colAligns.aligns.type ?? "center"}
                          >
                            {row.type}
                          </td>
                        ) : null}
                        {vis.on.number !== false ? (
                          <td
                            className={cn(
                              "col-txn-number px-3 py-2 whitespace-nowrap",
                              alignClass(colAligns.aligns.number ?? "center"),
                            )}
                            data-col="number"
                            data-align={colAligns.aligns.number ?? "center"}
                          >
                            {row.number}
                          </td>
                        ) : null}
                        {vis.on.memo !== false ? (
                          <td
                            className={cn(
                              "col-txn-memo px-3 py-2 text-muted-foreground",
                              alignClass(colAligns.aligns.memo ?? "center"),
                            )}
                            data-col="memo"
                            data-align={colAligns.aligns.memo ?? "center"}
                          >
                            {row.memo || "—"}
                          </td>
                        ) : null}
                        {vis.on.amount !== false ? (
                          <td
                            className={cn(
                              "col-txn-amount px-3 py-2 whitespace-nowrap",
                              alignClass(colAligns.aligns.amount ?? "center"),
                            )}
                            data-col="amount"
                            data-align={colAligns.aligns.amount ?? "center"}
                          >
                            <Money
                              amount={row.amount}
                              currency={currency}
                              className={
                                row.openKind === "receipt" || row.openKind === "check"
                                  ? "text-credit"
                                  : undefined
                              }
                            />
                          </td>
                        ) : null}
                        {vis.on.open !== false ? (
                          <td
                            className={cn(
                              "col-txn-open px-3 py-2",
                              alignClass(colAligns.aligns.open ?? "center"),
                            )}
                            data-col="open"
                            data-align={colAligns.aligns.open ?? "center"}
                          >
                            {row.open ? <Money amount={row.open} currency={currency} /> : "—"}
                          </td>
                        ) : null}
                        {vis.on.balance !== false ? (
                          <td
                            className={cn(
                              "col-txn-balance px-3 py-2",
                              alignClass(colAligns.aligns.balance ?? "center"),
                            )}
                            data-col="balance"
                            data-align={colAligns.aligns.balance ?? "center"}
                          >
                            <Money amount={row.balance} currency={currency} />
                          </td>
                        ) : null}
                        {vis.on.status !== false ? (
                          <td
                            className={cn(
                              "col-txn-status px-3 py-2",
                              alignClass(colAligns.aligns.status ?? "center"),
                            )}
                            data-col="status"
                            data-align={colAligns.aligns.status ?? "center"}
                          >
                            <TxnBadge row={row} />
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                  <VirtPad
                    height={listVirt.padBottom}
                    colSpan={Math.max(1, txnVisibleIds.length)}
                  />
                </tbody>
              </table>
            </ListCard>
          );
        })()
      )}
    </div>
  );
}

function TxnBadge({ row }: { row: PartyTxn }) {
  if (row.openKind === "invoice" && row.invoiceStatus) {
    return <InvoiceBadge status={row.invoiceStatus} overdue={row.overdue} />;
  }
  if (row.openKind === "bill" && row.billStatus) {
    return <BillBadge status={row.billStatus} overdue={row.overdue} />;
  }
  if (row.openKind === "check" && row.checkStatus) {
    return <CheckBadge status={row.checkStatus} />;
  }
  if (row.openKind === "receipt" && row.receiptStatus) {
    return (
      <ReceiptBadge
        status={row.receiptStatus}
        kind={row.receiptKind === "cash-sale" ? "cash-sale" : "payment"}
        method={row.receiptMethod}
      />
    );
  }
  if (row.openKind === "journal") {
    return <Badge variant="paid">Paid</Badge>;
  }
  return null;
}

export function CustomerCenter({
  onVisibleIdsChange,
  statementActive = true,
  onPrintStatement,
}: {
  onVisibleIdsChange?: (ids: string[]) => void;
  statementActive?: boolean;
  onPrintStatement?: () => void;
} = {}) {
  const data = useFinanceData();
  const addCustomer = useFinanceStore((s) => s.addCustomer);
  const updateCustomer = useFinanceStore((s) => s.updateCustomer);
  const removeCustomer = useFinanceStore((s) => s.removeCustomer);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY_CUSTOMER);
  const [txnFilter, setTxnFilter] = useState<CustomerTxnFilter>("all");
  const [createKind, setCreateKind] = useState<CustomerCreateKind | null>(null);
  const [openSignal, setOpenSignal] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = data.customers.filter((c) =>
      !q ? true : [c.name, c.contact, c.email, c.phone].join(" ").toLowerCase().includes(q),
    );
    rows.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    return rows;
  }, [data, query]);

  useEffect(() => {
    if (selectedId && !filtered.some((c) => c.id === selectedId)) setSelectedId(null);
  }, [filtered, selectedId]);

  const selected = data.customers.find((c) => c.id === selectedId) ?? null;
  const history = selected ? customerHistory(data, selected.id) : [];
  const visible = filterCustomerHistory(history, txnFilter);
  const open = selected ? customerOpenBalance(data, selected.id) : 0;
  const totalSales = selected ? customerTotalSales(data, selected.id) : 0;
  const partyList = useMemo(
    () =>
      filtered.map((c) => ({
        id: c.id,
        title: c.name,
        subtitle: c.contact || c.email || "—",
        balance: customerOpenBalance(data, c.id),
        total: customerTotalSales(data, c.id),
        contact: c.contact,
        email: c.email,
        phone: c.phone,
      })),
    [filtered, data],
  );

  return (
    <PartySplit
      kindLabel="customer"
      search={query}
      onSearch={setQuery}
      searchPlaceholder="Search name, contact, or email"
      addLabel="Add customer"
      onAdd={() => {
        setForm({ ...EMPTY_CUSTOMER, sortOrder: data.customers.length });
        setCreating(true);
      }}
      creating={creating}
      onCloseCreate={() => setCreating(false)}
      createTitle="New customer"
      createFields={<PartyFields form={form} setForm={setForm} />}
      onSaveCreate={() => {
        if (!form.name.trim()) return toast.error("Customer name is required.");
        addCustomer(form);
        const list =
          useFinanceStore.getState().companies[useFinanceStore.getState().activeCompanyId]
            ?.customers ?? [];
        setSelectedId(list[list.length - 1]?.id ?? null);
        setOpenSignal((n) => n + 1);
        setCreating(false);
        toast.success("Customer added.");
      }}
      list={partyList}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedId(id);
        setTxnFilter("all");
      }}
      emptyList="No customers yet."
      isFiltered={Boolean(query.trim())}
      openDetailSignal={openSignal}
      currency={data.settings.currency}
      detail={
        selected ? (
          <PartyDetail
            key={selected.id}
            name={selected.name}
            open={open}
            activityLabel="Total sales"
            activityTotal={totalSales}
            currency={data.settings.currency}
            exportFilename={`${selected.name}-transactions.csv`}
            actions={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="h-11 min-h-11">
                    New
                    <ChevronDown className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setCreateKind("invoice")}>
                    Invoice
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setCreateKind("receive")}>
                    Receive payment
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setCreateKind("cash-sale")}>
                    Cash sale
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            }
            typeSelect={{
              label: "Type",
              value: txnFilter,
              options: [
                { value: "all", label: "All" },
                { value: "invoice", label: "Invoices" },
                { value: "payment", label: "Payments" },
                { value: "cash-sale", label: "Cash sales" },
              ],
              onChange: (v) => setTxnFilter(v as CustomerTxnFilter),
            }}
            history={visible}
            emptyHistory="No invoices, payments, or cash sales yet. Use New to invoice or receive."
            details={
              <CustomerDetails
                customer={selected}
                statementActive={statementActive}
                onPrintStatement={onPrintStatement}
                onSave={(next) => {
                  updateCustomer(selected.id, next);
                  toast.success("Customer updated.");
                }}
                onDelete={() => {
                  removeCustomer(selected.id);
                  setSelectedId(null);
                  toast.success("Customer deleted.");
                }}
              />
            }
          />
        ) : (
          <p className="px-6 py-16 text-center text-sm text-muted-foreground">
            Pick a customer to see every transaction.
          </p>
        )
      }
      extra={
        selected ? (
          <CustomerCreateDialog
            customerId={selected.id}
            kind={createKind}
            onClose={() => setCreateKind(null)}
          />
        ) : null
      }
      onVisibleIdsChange={onVisibleIdsChange}
    />
  );
}

export function VendorCenter({
  onVisibleIdsChange,
}: { onVisibleIdsChange?: (ids: string[]) => void } = {}) {
  const data = useFinanceData();
  const addVendor = useFinanceStore((s) => s.addVendor);
  const updateVendor = useFinanceStore((s) => s.updateVendor);
  const removeVendor = useFinanceStore((s) => s.removeVendor);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY_VENDOR);
  const [txnFilter, setTxnFilter] = useState<VendorTxnFilter>("all");
  const [createKind, setCreateKind] = useState<VendorCreateKind | null>(null);
  const [openSignal, setOpenSignal] = useState(0);

  const realVendors = useMemo(
    () => data.vendors.filter((v) => !isEmployeeShadowVendor(v)),
    [data.vendors],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = realVendors.filter((v) =>
      !q ? true : [v.name, v.contact, v.email, v.phone].join(" ").toLowerCase().includes(q),
    );
    rows.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    return rows;
  }, [realVendors, query]);

  useEffect(() => {
    if (selectedId && !filtered.some((v) => v.id === selectedId)) setSelectedId(null);
  }, [filtered, selectedId]);

  const selected = realVendors.find((v) => v.id === selectedId) ?? null;
  const history = selected ? vendorHistory(data, selected.id) : [];
  const visible = filterVendorHistory(history, txnFilter);
  const open = selected ? vendorOpenBalance(data, selected.id) : 0;
  const totalSpend = selected ? vendorTotalSpend(data, selected.id) : 0;
  const partyList = useMemo(
    () =>
      filtered.map((v) => ({
        id: v.id,
        title: v.name,
        subtitle: v.contact || v.accountNumber || "—",
        balance: vendorOpenBalance(data, v.id),
        total: vendorTotalSpend(data, v.id),
        contact: v.contact,
        email: v.email,
        phone: v.phone,
      })),
    [filtered, data],
  );

  return (
    <PartySplit
      kindLabel="vendor"
      search={query}
      onSearch={setQuery}
      searchPlaceholder="Search name, contact, or email"
      addLabel="Add vendor"
      onAdd={() => {
        setForm({ ...EMPTY_VENDOR, sortOrder: realVendors.length });
        setCreating(true);
      }}
      creating={creating}
      onCloseCreate={() => setCreating(false)}
      createTitle="New vendor"
      createFields={
        <PartyFields
          form={form}
          setForm={setForm}
          extra={
            <Field label="Their account #">
              <Input
                value={form.accountNumber}
                onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
              />
            </Field>
          }
        />
      }
      onSaveCreate={() => {
        if (!form.name.trim()) return toast.error("Vendor name is required.");
        addVendor(form);
        const list =
          useFinanceStore.getState().companies[useFinanceStore.getState().activeCompanyId]
            ?.vendors ?? [];
        setSelectedId(list[list.length - 1]?.id ?? null);
        setOpenSignal((n) => n + 1);
        setCreating(false);
        toast.success("Vendor added.");
      }}
      list={partyList}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedId(id);
        setTxnFilter("all");
      }}
      emptyList="No vendors yet."
      isFiltered={Boolean(query.trim())}
      openDetailSignal={openSignal}
      currency={data.settings.currency}
      detail={
        selected ? (
          <PartyDetail
            key={selected.id}
            name={selected.name}
            open={open}
            activityLabel="Total spend"
            activityTotal={totalSpend}
            currency={data.settings.currency}
            exportFilename={`${selected.name}-transactions.csv`}
            actions={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="h-11 min-h-11">
                    New
                    <ChevronDown className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setCreateKind("bill")}>Bill</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setCreateKind("check")}>
                    Write check
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            }
            typeSelect={{
              label: "Type",
              value: txnFilter,
              options: [
                { value: "all", label: "All" },
                { value: "bill", label: "Bills" },
                { value: "check", label: "Checks" },
                { value: "expense", label: "Expenses" },
              ],
              onChange: (v) => setTxnFilter(v as VendorTxnFilter),
            }}
            history={visible}
            emptyHistory="No bills, checks, or expenses yet. Use New to enter a bill or write a check."
            details={
              <VendorDetails
                vendor={selected}
                onSave={(next) => {
                  updateVendor(selected.id, next);
                  toast.success("Vendor updated.");
                }}
                onDelete={() => {
                  removeVendor(selected.id);
                  setSelectedId(null);
                  toast.success("Vendor deleted.");
                }}
              />
            }
          />
        ) : (
          <p className="px-6 py-16 text-center text-sm text-muted-foreground">
            Pick a vendor to see every transaction.
          </p>
        )
      }
      extra={
        selected ? (
          <VendorCreateDialog
            vendorId={selected.id}
            kind={createKind}
            onClose={() => setCreateKind(null)}
          />
        ) : null
      }
      onVisibleIdsChange={onVisibleIdsChange}
    />
  );
}

type PartyDirRow = {
  id: string;
  title: string;
  subtitle: string;
  balance: number;
  total: number;
  contact?: string;
  email?: string;
  phone?: string;
};

const DIR_COLS = {
  name: 180,
  contact: 140,
  email: 180,
  phone: 128,
  balance: 128,
  total: 136,
} as const;
const DIR_VIS_IDS = ["name", "contact", "email", "phone", "balance", "total"] as const;
function dirChipsFor(kindLabel: string) {
  return [
    { id: "name", label: "Name" },
    { id: "contact", label: "Contact" },
    { id: "email", label: "Email" },
    { id: "phone", label: "Phone" },
    { id: "balance", label: "Open" },
    { id: "total", label: kindLabel === "customer" ? "Total sales" : "Total spend" },
  ] as const;
}

function PartyDirectoryTable({
  kindLabel,
  selectedId,
  onSelect,
  onOpen,
  onHighlight,
  currency,
  vis,
  sort,
  emptyText,
  registerFit,
  registerReset,
}: {
  kindLabel: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  /** Focus sync only — must not reset detail tabs (unlike onSelect/pick). */
  onHighlight: (id: string) => void;
  currency: string;
  vis: ReturnType<typeof useColVisible>;
  sort: ReturnType<typeof useEntrySort<PartyDirRow>>;
  emptyText: string;
  registerFit?: (fn: () => void) => void;
  registerReset?: (fn: () => void) => void;
}) {
  const { openMenu } = useContextMenu();
  const cols = useColWidths(`prowtege-${kindLabel}-dir-cols-v2`, DIR_COLS);
  const totalLabel = kindLabel === "customer" ? "Total sales" : "Total spend";
  const dirChips = useMemo(() => dirChipsFor(kindLabel), [kindLabel]);
  const gridRef = useRef<HTMLDivElement>(null);
  const ids = useMemo(() => sort.sorted.map((row) => row.id), [sort.sorted]);
  const colAligns = useColAligns(
    `prowtege-${kindLabel}-dir-col-aligns`,
    Object.keys(DIR_COLS) as Array<keyof typeof DIR_COLS>,
  );
  const pointer = useTableKeyboardFocus({ ids, onOpen, onActive: onHighlight });
  const { syncActiveId } = pointer;
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
  );

  useEffect(() => {
    if (selectedId) syncActiveId(selectedId);
  }, [selectedId, syncActiveId]);

  const fit = useCallback(
    (id: keyof typeof DIR_COLS, label: string) => {
      const table = gridRef.current?.querySelector("table");
      if (!table) return;
      cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
    },
    [cols],
  );

  useEffect(() => {
    registerFit?.(() => {
      for (const c of dirChips) {
        if (vis.on[c.id] !== false) fit(c.id, c.label);
      }
    });
    registerReset?.(() => cols.resetWidths());
  }, [registerFit, registerReset, dirChips, vis.on, fit, cols]);

  const visibleDirIds = (Object.keys(DIR_COLS) as Array<keyof typeof DIR_COLS>).filter(
    (id) => vis.on[id] !== false,
  );

  return (
    <div
      ref={pointer.bindContainer(gridRef)}
      data-party-dir
      tabIndex={0}
      className="party-dir-table list-card list-grid list-scroll min-w-0 max-w-full outline-none"
      onMouseDown={pointer.containerProps.onMouseDown}
    >
      <table
        ref={cols.tableRef}
        className="text-sm"
        style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
      >
        <colgroup>
          {visibleDirIds.map((id) => (
            <col
              key={id}
              className={cn(`col-dir-${id}`, "col-fit")}
              style={{ width: cols.widths[id], minWidth: cols.widths[id] }}
              data-col={id}
            />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            {vis.on.name !== false ? (
              <SortHeader
                label="Name"
                column="name"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                className="col-dir-name"
                width={cols.widths.name}
                onWidth={(n) => cols.setWidth("name", n)}
                onFit={() => fit("name", "Name")}
                align={colAligns.aligns.name ?? "center"}
                onAlign={(a) => colAligns.setAlign("name", a)}
              />
            ) : null}
            {vis.on.contact !== false ? (
              <SortHeader
                label="Contact"
                column="contact"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                className="col-dir-contact"
                width={cols.widths.contact}
                onWidth={(n) => cols.setWidth("contact", n)}
                onFit={() => fit("contact", "Contact")}
                align={colAligns.aligns.contact ?? "center"}
                onAlign={(a) => colAligns.setAlign("contact", a)}
              />
            ) : null}
            {vis.on.email !== false ? (
              <SortHeader
                label="Email"
                column="email"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                className="col-dir-email"
                width={cols.widths.email}
                onWidth={(n) => cols.setWidth("email", n)}
                onFit={() => fit("email", "Email")}
                align={colAligns.aligns.email ?? "center"}
                onAlign={(a) => colAligns.setAlign("email", a)}
              />
            ) : null}
            {vis.on.phone !== false ? (
              <SortHeader
                label="Phone"
                column="phone"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                className="col-dir-phone"
                width={cols.widths.phone}
                onWidth={(n) => cols.setWidth("phone", n)}
                onFit={() => fit("phone", "Phone")}
                align={colAligns.aligns.phone ?? "center"}
                onAlign={(a) => colAligns.setAlign("phone", a)}
              />
            ) : null}
            {vis.on.balance !== false ? (
              <SortHeader
                label="Open"
                column="balance"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                className="col-dir-balance"
                width={cols.widths.balance}
                onWidth={(n) => cols.setWidth("balance", n)}
                onFit={() => fit("balance", "Open")}
                align={colAligns.aligns.balance ?? "center"}
                onAlign={(a) => colAligns.setAlign("balance", a)}
              />
            ) : null}
            {vis.on.total !== false ? (
              <SortHeader
                label={totalLabel}
                column="total"
                sortKey={sort.key}
                dir={sort.dir}
                onToggle={sort.toggle}
                className="col-dir-total"
                width={cols.widths.total}
                onWidth={(n) => cols.setWidth("total", n)}
                onFit={() => fit("total", totalLabel)}
                align={colAligns.aligns.total ?? "right"}
                onAlign={(a) => colAligns.setAlign("total", a)}
              />
            ) : null}
          </tr>
        </thead>
        <tbody>
          {sort.sorted.length === 0 ? (
            <tr>
              <td
                colSpan={Math.max(1, visibleDirIds.length)}
                className="px-4 py-8 text-center text-muted-foreground"
              >
                {emptyText}
              </td>
            </tr>
          ) : (
            <>
              <VirtPad height={listVirt.padTop} colSpan={Math.max(1, visibleDirIds.length)} />
              {listVirt.items.map((v) => {
                const row = sort.sorted[v.index];
                if (!row) return null;
                return (
                  <tr
                    key={row.id}
                    className="cursor-pointer border-b border-border/70 last:border-0"
                    data-selected={selectedId === row.id ? "true" : undefined}
                    data-focused={pointer.activeId === row.id ? "true" : undefined}
                    data-row-id={row.id}
                    aria-current={pointer.activeId === row.id ? "true" : undefined}
                    onClick={() => {
                      pointer.setActiveId(row.id);
                      onSelect(row.id);
                    }}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      onOpen(row.id);
                    }}
                    onContextMenu={(e) => {
                      pointer.setActiveId(row.id);
                      openMenu(e, [
                        { label: "View transactions", onSelect: () => onSelect(row.id) },
                        {
                          label: `Edit ${kindLabel} details`,
                          icon: <ExternalLink className="size-3.5" />,
                          onSelect: () => onOpen(row.id),
                        },
                        "separator",
                        ...copyMoneyEntries(row.balance, currency, "open balance"),
                        ...copyMoneyEntries(row.total, currency, totalLabel.toLowerCase()),
                        {
                          label: "Copy name",
                          icon: <Copy className="size-3.5" />,
                          onSelect: () => void copyText(row.title, "name"),
                        },
                        ...(row.email
                          ? [
                              {
                                label: "Copy email",
                                icon: <Copy className="size-3.5" />,
                                onSelect: () => void copyText(row.email!, "email"),
                              },
                            ]
                          : []),
                        ...(row.phone
                          ? [
                              {
                                label: "Copy phone",
                                icon: <Copy className="size-3.5" />,
                                onSelect: () => void copyText(row.phone!, "phone"),
                              },
                            ]
                          : []),
                      ]);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.currentTarget === e.target) {
                        e.preventDefault();
                        onOpen(row.id);
                      }
                    }}
                  >
                    {vis.on.name !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 font-medium",
                          alignClass(colAligns.aligns.name ?? "center"),
                        )}
                        data-col="name"
                        data-align={colAligns.aligns.name ?? "center"}
                      >
                        {row.title}
                      </td>
                    ) : null}
                    {vis.on.contact !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 text-muted-foreground",
                          alignClass(colAligns.aligns.contact ?? "center"),
                        )}
                        data-col="contact"
                        data-align={colAligns.aligns.contact ?? "center"}
                      >
                        {row.contact || "—"}
                      </td>
                    ) : null}
                    {vis.on.email !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 text-muted-foreground truncate",
                          alignClass(colAligns.aligns.email ?? "center"),
                        )}
                        data-col="email"
                        data-align={colAligns.aligns.email ?? "center"}
                        title={row.email || undefined}
                      >
                        {row.email || "—"}
                      </td>
                    ) : null}
                    {vis.on.phone !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 text-muted-foreground",
                          alignClass(colAligns.aligns.phone ?? "center"),
                        )}
                        data-col="phone"
                        data-align={colAligns.aligns.phone ?? "center"}
                      >
                        {row.phone || "—"}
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
                        <Money amount={row.balance} currency={currency} />
                      </td>
                    ) : null}
                    {vis.on.total !== false ? (
                      <td
                        className={cn(
                          "px-4 py-3 font-medium",
                          alignClass(colAligns.aligns.total ?? "right"),
                        )}
                        data-col="total"
                        data-align={colAligns.aligns.total ?? "right"}
                      >
                        <Money amount={row.total} currency={currency} />
                      </td>
                    ) : null}
                  </tr>
                );
              })}
              <VirtPad height={listVirt.padBottom} colSpan={Math.max(1, visibleDirIds.length)} />
            </>
          )}
        </tbody>
      </table>
    </div>
  );
}

function PartyDirectoryCards({
  kindLabel,
  list,
  selectedId,
  onSelect,
  onOpen,
  currency,
  emptyText,
}: {
  kindLabel: string;
  list: PartyDirRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  currency: string;
  emptyText: string;
}) {
  const { openMenu } = useContextMenu();
  const totalLabel = kindLabel === "customer" ? "Total sales" : "Total spend";
  return (
    <CardGrid
      items={list}
      empty={emptyText}
      getId={(item) => item.id}
      estimateSize={112}
      compact={Boolean(selectedId)}
      className="party-dir-cards"
    >
      {(item) => {
        const on = item.id === selectedId;
        const openCardMenu = (e: React.MouseEvent) => {
          openMenu(e, [
            { label: "View transactions", onSelect: () => onSelect(item.id) },
            {
              label: `Edit ${kindLabel} details`,
              icon: <ExternalLink className="size-3.5" />,
              onSelect: () => onOpen(item.id),
            },
            "separator",
            ...copyMoneyEntries(item.balance, currency, "open balance"),
            ...copyMoneyEntries(item.total, currency, totalLabel.toLowerCase()),
            {
              label: "Copy name",
              icon: <Copy className="size-3.5" />,
              onSelect: () => void copyText(item.title, "name"),
            },
            ...(item.email
              ? [
                  {
                    label: "Copy email",
                    icon: <Copy className="size-3.5" />,
                    onSelect: () => void copyText(item.email!, "email"),
                  },
                ]
              : []),
            ...(item.phone
              ? [
                  {
                    label: "Copy phone",
                    icon: <Copy className="size-3.5" />,
                    onSelect: () => void copyText(item.phone!, "phone"),
                  },
                ]
              : []),
          ]);
        };
        return (
          <div
            role="button"
            tabIndex={0}
            className={cn("party-card-row cursor-pointer text-left", on && "bg-primary/10")}
            onClick={() => onSelect(item.id)}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && e.currentTarget === e.target) {
                e.preventDefault();
                onSelect(item.id);
              }
            }}
            onDoubleClick={(e) => {
              e.preventDefault();
              onOpen(item.id);
            }}
            onContextMenu={openCardMenu}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="item-card-title block min-w-0 flex-1 truncate font-medium">
                {item.title}
              </span>
              <CardMoreButton onMenu={openCardMenu} label={`Actions for ${item.title}`} />
            </div>
            <span className="item-card-meta mt-1 block truncate text-muted-foreground">
              {item.phone && !item.subtitle.includes(item.phone)
                ? [item.subtitle, item.phone].filter(Boolean).join(" · ")
                : item.subtitle}
            </span>
            <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs tabular-nums">
              <span className="text-muted-foreground">
                Open{" "}
                <Money
                  amount={item.balance}
                  currency={currency}
                  className="font-medium text-foreground"
                />
              </span>
              <span className="text-muted-foreground">
                {totalLabel}{" "}
                <Money
                  amount={item.total}
                  currency={currency}
                  className="font-medium text-foreground"
                />
              </span>
            </div>
          </div>
        );
      }}
    </CardGrid>
  );
}

function PartySplit({
  kindLabel,
  search,
  onSearch,
  searchPlaceholder,
  addLabel,
  onAdd,
  creating,
  onCloseCreate,
  createTitle,
  createFields,
  onSaveCreate,
  list,
  selectedId,
  onSelect,
  emptyList,
  isFiltered = false,
  openDetailSignal = 0,
  currency,
  detail,
  extra,
  onVisibleIdsChange,
}: {
  kindLabel: string;
  search: string;
  onSearch: (v: string) => void;
  searchPlaceholder: string;
  addLabel: string;
  onAdd: () => void;
  creating: boolean;
  onCloseCreate: () => void;
  createTitle: string;
  createFields: ReactNode;
  onSaveCreate: () => void;
  list: PartyDirRow[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  emptyList: string;
  isFiltered?: boolean;
  openDetailSignal?: number;
  currency: string;
  detail: ReactNode;
  extra?: ReactNode;
  onVisibleIdsChange?: (ids: string[]) => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [view, setView] = useListView(`${kindLabel}-dir`);
  const dirVis = useColVisible(`prowtege-${kindLabel}-dir-vis-v2`, DIR_VIS_IDS);
  const dirChips = useMemo(() => dirChipsFor(kindLabel), [kindLabel]);
  const totalLabel = kindLabel === "customer" ? "Total sales" : "Total spend";
  const dirFitRef = useRef<(() => void) | null>(null);
  const dirResetRef = useRef<(() => void) | null>(null);
  const [balFilter, setBalFilter] = useState<"all" | "open" | "zero">("all");
  const [detailTab, setDetailTab] = useState("transactions");
  const tapOpens = useTapOpens();

  const visible = useMemo(() => {
    if (balFilter === "open") return list.filter((row) => row.balance > 0);
    if (balFilter === "zero") return list.filter((row) => row.balance === 0);
    return list;
  }, [list, balFilter]);

  const effectiveEmpty =
    isFiltered || balFilter !== "all" ? `No matching ${kindLabel}s.` : emptyList;

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  useEffect(() => {
    if (!selectedId) {
      setMobileOpen(false);
      return;
    }
    if (!visible.some((row) => row.id === selectedId)) {
      onSelectRef.current(null);
      setMobileOpen(false);
    }
  }, [selectedId, visible]);

  useEffect(() => {
    if (openDetailSignal > 0 && selectedId) {
      setMobileOpen(true);
    }
  }, [openDetailSignal, selectedId]);

  const dirGetters = useMemo(
    () => ({
      name: (row: PartyDirRow) => row.title,
      contact: (row: PartyDirRow) => row.contact ?? "",
      email: (row: PartyDirRow) => row.email ?? "",
      phone: (row: PartyDirRow) => row.phone ?? "",
      balance: (row: PartyDirRow) => row.balance,
      total: (row: PartyDirRow) => row.total,
    }),
    [],
  );
  const dirSort = useEntrySort(visible, "name", dirGetters, "asc");
  const prevVisibleIdsRef = useRef("");

  useEffect(() => {
    if (!onVisibleIdsChange) return;
    const ids = dirSort.sorted.map((row) => row.id);
    const key = ids.join(",");
    if (key === prevVisibleIdsRef.current) return;
    prevVisibleIdsRef.current = key;
    onVisibleIdsChange(ids);
  }, [dirSort.sorted, onVisibleIdsChange]);

  function highlight(id: string) {
    onSelect(id);
  }

  function hideDetail() {
    onSelect(null);
    setMobileOpen(false);
  }

  function pick(id: string) {
    onSelect(id);
    setMobileOpen(true);
    setDetailTab("transactions");
  }

  function openDetails(id: string) {
    onSelect(id);
    setMobileOpen(true);
    setDetailTab("details");
  }

  return (
    <div
      className="party-split-root min-w-0"
      data-mobile-pane={mobileOpen && selectedId ? "detail" : "list"}
    >
      <ListToolbar
        query={search}
        onQuery={onSearch}
        placeholder={searchPlaceholder}
        label={`Search ${kindLabel}s`}
      >
        <ListFilters
          selects={[
            {
              label: "Balance",
              value: balFilter,
              options: [
                { value: "all", label: "All" },
                { value: "open", label: "Open" },
                { value: "zero", label: "Zero" },
              ],
              onChange: (v) => setBalFilter(v as typeof balFilter),
            },
          ]}
          sortValue={`${dirSort.key}:${dirSort.dir}`}
          sortOptions={[
            { value: "name:asc", label: "Name A–Z" },
            { value: "name:desc", label: "Name Z–A" },
            { value: "balance:desc", label: "Open balance high–low" },
            { value: "balance:asc", label: "Open balance low–high" },
            { value: "total:desc", label: `${totalLabel} high–low` },
            { value: "total:asc", label: `${totalLabel} low–high` },
          ]}
          onSort={(v) => applySortValue(dirSort.set, v)}
          onClear={() => setBalFilter("all")}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? dirVis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(dirChips, dirVis) : undefined}
          onFitAll={view === "list" ? () => dirFitRef.current?.() : undefined}
          onResetWidths={view === "list" ? () => dirResetRef.current?.() : undefined}
        />
        {selectedId ? (
          <Button variant="outline" className="party-hide-btn no-print w-fit" onClick={hideDetail}>
            <PanelRightClose />
            Hide details
          </Button>
        ) : null}
        <Button className="no-print h-11 min-h-11 w-fit" onClick={onAdd}>
          <Plus />
          {addLabel}
        </Button>
      </ListToolbar>
      <div
        className="party-center min-w-0"
        data-view={view}
        data-pane={mobileOpen ? "detail" : "list"}
        data-has-selection={selectedId ? "true" : "false"}
      >
        <aside
          className={cn(
            "party-pane-list min-w-0 rounded-3xl bg-card elevation",
            mobileOpen && "is-detail",
          )}
        >
          {view === "grid" ? (
            <>
              {visible.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                  {effectiveEmpty}
                </p>
              ) : (
                <PartyDirectoryCards
                  kindLabel={kindLabel}
                  list={dirSort.sorted}
                  selectedId={selectedId}
                  onSelect={pick}
                  onOpen={tapOpens ? pick : openDetails}
                  currency={currency}
                  emptyText={effectiveEmpty}
                />
              )}
            </>
          ) : (
            <PartyDirectoryTable
              kindLabel={kindLabel}
              sort={dirSort}
              selectedId={selectedId}
              onSelect={pick}
              onOpen={tapOpens ? pick : openDetails}
              onHighlight={highlight}
              currency={currency}
              vis={dirVis}
              emptyText={effectiveEmpty}
              registerFit={(fn) => {
                dirFitRef.current = fn;
              }}
              registerReset={(fn) => {
                dirResetRef.current = fn;
              }}
            />
          )}
        </aside>
        <section
          className={cn(
            "party-pane-detail min-w-0 rounded-3xl bg-card elevation",
            !mobileOpen && "is-list",
          )}
        >
          <div className="party-pane-back no-print border-b border-border px-3 py-2">
            <Button variant="ghost" className="h-11 min-h-11" onClick={hideDetail}>
              <ArrowLeft />
              All {kindLabel}s
            </Button>
          </div>
          {isValidElement(detail) && selectedId
            ? cloneElement(detail as ReactElement<{ tab?: string; onTab?: (v: string) => void }>, {
                tab: detailTab,
                onTab: setDetailTab,
              })
            : detail}
        </section>
      </div>
      <Dialog open={creating} onOpenChange={(o) => !o && onCloseCreate()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{createTitle}</DialogTitle>
          </DialogHeader>
          {createFields}
          <DialogFooter>
            <Button variant="outline" onClick={onCloseCreate}>
              Cancel
            </Button>
            <Button onClick={onSaveCreate}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {extra}
    </div>
  );
}

function PartyDetail({
  name,
  open,
  activityLabel,
  activityTotal,
  currency,
  exportFilename,
  actions,
  typeSelect,
  history,
  emptyHistory,
  details,
  tab,
  onTab,
}: {
  name: string;
  open: number;
  activityLabel?: string;
  activityTotal?: number;
  currency: string;
  exportFilename?: string;
  actions: ReactNode;
  typeSelect?: FilterSelect;
  history: PartyTxn[];
  emptyHistory: string;
  details: ReactNode;
  tab?: string;
  onTab?: (v: string) => void;
}) {
  const tapOpens = useTapOpens();
  const [exportState, setExportState] = useState<{
    rows: PartyTxn[];
    visible: Record<string, boolean>;
  } | null>(null);
  return (
    <div className="flex flex-col">
      <header className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-medium tracking-tight break-words">{name}</h2>
          <p className="text-sm text-muted-foreground">
            Open balance{" "}
            <Money
              amount={open}
              currency={currency}
              className="inline font-medium text-foreground"
            />
            {activityLabel && activityTotal !== undefined ? (
              <>
                {" · "}
                {activityLabel}{" "}
                <Money
                  amount={activityTotal}
                  currency={currency}
                  className="inline font-medium text-foreground"
                />
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          {actions}
          {exportFilename ? (
            <CsvButton
              filename={exportFilename}
              rows={() => partyHistoryRows(exportState?.rows ?? history)}
              visible={exportState?.visible}
            />
          ) : null}
        </div>
      </header>
      <Tabs
        className="min-w-0 max-w-full px-5 pt-4 pb-5"
        {...(tab != null && onTab
          ? { value: tab, onValueChange: onTab }
          : { defaultValue: "transactions" })}
      >
        <TabsList className="no-print">
          <TabsTrigger value="transactions">Transactions</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
        </TabsList>
        <TabsContent value="transactions">
          <p className="mb-3 text-xs text-muted-foreground no-print">
            {tapOpens
              ? "Tap a line to open it."
              : "Click to select. Double-click or Enter to open."}
          </p>
          <PartyTxnTable
            rows={history}
            currency={currency}
            empty={emptyHistory}
            typeSelect={typeSelect}
            onExportChange={(rows, visible) => setExportState({ rows, visible })}
          />
        </TabsContent>
        <TabsContent value="details">{details}</TabsContent>
      </Tabs>
    </div>
  );
}

function CustomerDetails({
  customer,
  statementActive = true,
  onPrintStatement,
  onSave,
  onDelete,
}: {
  customer: Customer;
  statementActive?: boolean;
  onPrintStatement?: () => void;
  onSave: (next: Omit<Customer, "id">) => void;
  onDelete: () => void;
}) {
  const data = useFinanceData();
  const mergeCustomers = useFinanceStore((s) => s.mergeCustomers);
  const [form, setForm] = useState(EMPTY_CUSTOMER);
  const [deleting, setDeleting] = useState(false);
  const [mergeId, setMergeId] = useState("");
  const others = data.customers.filter((c) => c.id !== customer.id);
  useEffect(() => {
    const { id: _id, ...rest } = customer;
    setForm(rest);
    setMergeId("");
  }, [customer]);
  const stmt = statementActive ? customerStatement(data, customer.id, todayIso()) : null;
  return (
    <>
      {stmt ? <StatementPrint stmt={stmt} currency={data.settings.currency} /> : null}
      <PartyFields form={form} setForm={setForm} />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          onClick={() => {
            if (!form.name.trim()) return toast.error("Customer name is required.");
            onSave(form);
          }}
        >
          Save
        </Button>
        <Button
          variant="outline"
          onClick={() => (onPrintStatement ? onPrintStatement() : requestPrint())}
        >
          <Printer />
          Statement
        </Button>
        <Button
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setDeleting(true)}
        >
          Delete
        </Button>
      </div>
      {others.length > 0 ? (
        <div className="mt-6 border-t border-border pt-4">
          <p className="mb-2 text-sm font-medium">Merge into this customer</p>
          <p className="mb-3 text-xs text-muted-foreground">
            Moves invoices and receipts from the other name. Journals stay balanced. The other
            customer is removed.
          </p>
          <div className="flex flex-wrap gap-2">
            <Select value={mergeId} onValueChange={setMergeId}>
              <SelectTrigger className="max-w-xs">
                <SelectValue placeholder="Duplicate to absorb" />
              </SelectTrigger>
              <SelectContent>
                {others.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              disabled={!mergeId}
              onClick={() => {
                try {
                  mergeCustomers(customer.id, mergeId);
                  toast.success("Merged. History now sits on this customer.");
                  setMergeId("");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not merge.");
                }
              }}
            >
              Merge
            </Button>
          </div>
        </div>
      ) : null}
      <ConfirmDelete
        open={deleting}
        title="Delete customer?"
        body={`${customer.name} will be removed. This is blocked if invoices or receipts still point here.`}
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            onDelete();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}

function VendorDetails({
  vendor,
  onSave,
  onDelete,
}: {
  vendor: Vendor;
  onSave: (next: Omit<Vendor, "id">) => void;
  onDelete: () => void;
}) {
  const data = useFinanceData();
  const mergeVendors = useFinanceStore((s) => s.mergeVendors);
  const [form, setForm] = useState(EMPTY_VENDOR);
  const [deleting, setDeleting] = useState(false);
  const [mergeId, setMergeId] = useState("");
  const others = data.vendors.filter((v) => v.id !== vendor.id && !isEmployeeShadowVendor(v));
  useEffect(() => {
    const { id: _id, ...rest } = vendor;
    setForm(rest);
    setMergeId("");
  }, [vendor]);
  return (
    <>
      <PartyFields
        form={form}
        setForm={setForm}
        extra={
          <Field label="Their account #">
            <Input
              id="edit-vendor-account"
              value={form.accountNumber}
              onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
            />
          </Field>
        }
      />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          onClick={() => {
            if (!form.name.trim()) return toast.error("Vendor name is required.");
            onSave(form);
          }}
        >
          Save
        </Button>
        <Button
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setDeleting(true)}
        >
          Delete
        </Button>
      </div>
      {others.length > 0 ? (
        <div className="mt-6 border-t border-border pt-4">
          <p className="mb-2 text-sm font-medium">Merge into this vendor</p>
          <p className="mb-3 text-xs text-muted-foreground">
            Moves bills, checks, and recurring items from the other name. The other vendor is
            removed.
          </p>
          <div className="flex flex-wrap gap-2">
            <Select value={mergeId} onValueChange={setMergeId}>
              <SelectTrigger className="max-w-xs">
                <SelectValue placeholder="Duplicate to absorb" />
              </SelectTrigger>
              <SelectContent>
                {others.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              disabled={!mergeId}
              onClick={() => {
                try {
                  mergeVendors(vendor.id, mergeId);
                  toast.success("Merged. History now sits on this vendor.");
                  setMergeId("");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not merge.");
                }
              }}
            >
              Merge
            </Button>
          </div>
        </div>
      ) : null}
      <ConfirmDelete
        open={deleting}
        title="Delete vendor?"
        body={`${vendor.name} will be removed. This is blocked if bills, checks, expenses, or recurring items still point here.`}
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            onDelete();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeleting(false);
          }
        }}
      />
    </>
  );
}
