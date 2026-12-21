import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { DateInput } from "@/components/date-input";
import { ArrowLeftRight, Copy, ExternalLink, Plus, Printer, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { AppShell } from "@/components/app-shell";
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { Field } from "@/components/field";
import { BankCombo } from "@/components/bank-combo";
import { AccountCombo } from "@/components/account-combo";
import { ListViewMenu } from "@/components/list-view-menu";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue } from "@/components/list-filters";
import { useReportViewCount } from "@/components/status-bar";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ListPrint } from "@/components/list-print";
import { Money } from "@/components/money";
import { requestPrint } from "@/components/print-preview";
import { CardMoreButton } from "@/components/card-actions";
import { RowActions } from "@/components/row-actions";
import { StatCard, StatStrip } from "@/components/stat-strip";
import { Badge } from "@/components/ui/badge";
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
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { CsvButton } from "@/components/export-menu";
import { useListView } from "@/components/view-toggle";
import { CardGrid } from "@/components/doc-cards";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { bankRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import {
  bookByBankId,
  pendingByBankId,
  safekeepingCash,
  spendableCash,
} from "@/lib/finance/ledger";
import { openProps, openTxn, stopOpen } from "@/lib/finance/open-record";
import { detectPreSaveDuplicate, type DuplicateMatch } from "@/lib/finance/register";
import { DuplicateWarningDialog } from "@/components/shared/duplicate-warning-dialog";
import { ShopTick } from "@/components/shop-tick";
import { computeTaxSplitCents, TaxControl, type TaxMode } from "@/components/tax-control";
import { useEntrySort } from "@/lib/finance/sort";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import type { Bank } from "@/lib/finance/types";

export const Route = createFileRoute("/banks")({ component: BanksPage });

const BANK_COLS = {
  nickname: 140,
  name: 220,
  number: 128,
  status: 100,
  book: 128,
  pending: 128,
  actions: 120,
} as const;

const BANK_SORT = [
  { value: "nickname:asc", label: "Nickname A–Z" },
  { value: "name:asc", label: "Bank A–Z" },
  { value: "book:desc", label: "Book high–low" },
  { value: "pending:desc", label: "Pending high–low" },
];

const BANK_CHIPS = [
  { id: "nickname", label: "Nickname" },
  { id: "name", label: "Bank" },
  { id: "number", label: "Number" },
  { id: "status", label: "Status" },
  { id: "book", label: "Book" },
  { id: "pending", label: "Pending" },
] as const;
const BANK_VIS_IDS = BANK_CHIPS.map((c) => c.id);

function BanksPage() {
  const data = useFinanceData();
  const navigate = useNavigate();
  const { openMenu } = useContextMenu();
  const { settings, banks } = data;
  const addBank = useFinanceStore((s) => s.addBank);
  const addSafekeepingForBank = useFinanceStore((s) => s.addSafekeepingForBank);
  const updateBank = useFinanceStore((s) => s.updateBank);
  const addDeposit = useFinanceStore((s) => s.addDeposit);
  const addExpense = useFinanceStore((s) => s.addExpense);
  const transferBanks = useFinanceStore((s) => s.transferBanks);
  const removeBank = useFinanceStore((s) => s.removeBank);

  const [dialog, setDialog] = useState<"bank" | "money" | "transfer" | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDup, setPendingDup] = useState<{
    match: DuplicateMatch;
    mode: "money" | "transfer";
  } | null>(null);
  const [view, setView] = useListView("banks");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "closed">("all");
  const [bankForm, setBankForm] = useState({
    name: "",
    nickname: "",
    accountNumber: "",
    opening: "",
    date: todayIso(),
    isSafekeeping: false,
    parentBankId: "",
  });
  const [moneyForm, setMoneyForm] = useState({
    bankId: "",
    kind: "deposit" as "deposit" | "expense",
    amount: "",
    date: todayIso(),
    description: "",
    memo: "",
    accountId: "",
    taxOn: false,
    taxMode: "exclusive" as TaxMode,
    taxRate: String(settings.defaultTaxRate),
  });
  const [transferForm, setTransferForm] = useState({
    fromId: "",
    toId: "",
    amount: "",
    date: todayIso(),
    memo: "",
  });

  const today = todayIso();
  const books = useMemo(() => bookByBankId(data, today), [data, today]);
  const pendingMap = useMemo(() => pendingByBankId(data, today), [data, today]);
  const spendableTotal = useMemo(() => spendableCash(data, today), [data, today]);
  const safekeepingTotal = useMemo(() => safekeepingCash(data, today), [data, today]);
  const skByParent = useMemo(() => {
    const map = new Map<string, Bank>();
    for (const b of banks) {
      if (!b.archived && b.isSafekeeping && b.parentBankId) map.set(b.parentBankId, b);
    }
    return map;
  }, [banks]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return banks.filter((b) => {
      if (statusFilter === "active" && b.archived) return false;
      if (statusFilter === "closed" && !b.archived) return false;
      if (!q) return true;
      return [b.name, b.nickname, b.accountNumber].join(" ").toLowerCase().includes(q);
    });
  }, [banks, query, statusFilter]);
  const getters = useMemo(
    () => ({
      nickname: (b: Bank) => b.nickname,
      name: (b: Bank) => b.name,
      number: (b: Bank) => b.accountNumber,
      status: (b: Bank) => (b.archived ? "Closed" : "Active"),
      book: (b: Bank) => books[b.id] ?? 0,
      pending: (b: Bank) => pendingMap[b.id] ?? 0,
    }),
    [books, pendingMap],
  );
  const sort = useEntrySort(visible, "nickname", getters, "asc");
  const sorted = sort.sorted;
  useReportViewCount("banks", sorted.length);
  const cols = useColWidths("prowtege-banks-cols", BANK_COLS);
  const vis = useColVisible("prowtege-banks-vis", BANK_VIS_IDS);
  const colAligns = useColAligns(
    "prowtege-banks-col-aligns",
    Object.keys(BANK_COLS) as Array<keyof typeof BANK_COLS>,
  );
  const pointer = useTableKeyboardFocus({
    ids: sorted.map((b) => b.id),
    onOpen: (id) => openTxn("bank", id),
  });
  const gridRef = useRef<HTMLDivElement>(null);
  const listVirt = useListVirtualizer(
    sorted.length,
    gridRef,
    (index) => sorted[index]?.id ?? index,
    48,
    view === "list",
  );
  function fit(id: keyof typeof BANK_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  const defaultActiveBankId = useMemo(
    () =>
      banks.find((b) => !b.archived && !b.isSafekeeping)?.id ??
      banks.find((b) => !b.archived)?.id ??
      "",
    [banks],
  );
  function commitMoney(bypassDuplicate = false) {
    if (!moneyForm.bankId) return toast.error("Select a bank.");
    const parsed = parseStrictAmountCents(moneyForm.amount);
    if (!parsed.ok) return toast.error(parsed.error);
    if (moneyForm.kind === "expense" && !moneyForm.accountId)
      return toast.error("Pick an expense account.");
    const bankName = banks.find((b) => b.id === moneyForm.bankId)?.nickname ?? "bank";
    const expTaxRate =
      moneyForm.kind === "expense" && settings.taxEnabled && moneyForm.taxOn
        ? Math.max(0, Number(moneyForm.taxRate) || 0)
        : 0;
    const finalCents =
      moneyForm.kind === "expense"
        ? computeTaxSplitCents(parsed.cents, expTaxRate, moneyForm.taxMode).totalCents
        : parsed.cents;
    try {
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: moneyForm.bankId,
          date: moneyForm.date,
          amount: finalCents,
          direction: moneyForm.kind === "deposit" ? "in" : "out",
          kind: moneyForm.kind,
          party: moneyForm.description.trim() || undefined,
        });
        if (dup) {
          setPendingDup({ match: dup, mode: "money" });
          return;
        }
      }
      const money = formatMoney(finalCents, settings.currency);
      const desc = moneyForm.description.trim() || undefined;
      if (moneyForm.kind === "deposit") {
        addDeposit({
          bankId: moneyForm.bankId,
          date: moneyForm.date,
          amount: finalCents,
          description: desc,
          memo: moneyForm.memo,
          accountId: moneyForm.accountId || undefined,
        });
        toast.success(`Deposit — ${money} to ${bankName}.`);
      } else {
        addExpense({
          bankId: moneyForm.bankId,
          date: moneyForm.date,
          amount: finalCents,
          description: desc,
          memo: moneyForm.memo,
          accountId: moneyForm.accountId,
          ...(expTaxRate > 0 ? { taxRate: expTaxRate } : {}),
        });
        toast.success(`Expense — ${money} paid from ${bankName}.`);
      }
      setDialog(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post.");
    }
  }
  function commitTransfer(bypassDuplicate = false) {
    if (!transferForm.fromId || !transferForm.toId)
      return toast.error("Pick both source and destination banks.");
    if (transferForm.fromId === transferForm.toId)
      return toast.error("Choose two different banks.");
    const parsed = parseStrictAmountCents(transferForm.amount);
    if (!parsed.ok) return toast.error(parsed.error);
    const fromName = banks.find((b) => b.id === transferForm.fromId)?.nickname ?? "bank";
    const toName = banks.find((b) => b.id === transferForm.toId)?.nickname ?? "bank";
    try {
      if (!bypassDuplicate) {
        const dup = detectPreSaveDuplicate(data, {
          bankId: transferForm.fromId,
          date: transferForm.date,
          amount: parsed.cents,
          direction: "out",
          kind: "transfer",
        });
        if (dup) {
          setPendingDup({ match: dup, mode: "transfer" });
          return;
        }
      }
      transferBanks({
        fromId: transferForm.fromId,
        toId: transferForm.toId,
        date: transferForm.date,
        amount: parsed.cents,
        memo: transferForm.memo,
      });
      setDialog(null);
      toast.success(
        `Transfer — ${formatMoney(parsed.cents, settings.currency)} moved from ${fromName} to ${toName}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not transfer.");
    }
  }
  function openBankDialog() {
    setBankForm({
      name: "",
      nickname: "",
      accountNumber: "",
      opening: "",
      date: todayIso(),
      isSafekeeping: false,
      parentBankId: "",
    });
    setDialog("bank");
  }
  function openMoneyDialog(presetBankId?: string, kind: "deposit" | "expense" = "deposit") {
    setPendingDup(null);
    setMoneyForm({
      bankId: presetBankId ?? defaultActiveBankId,
      kind,
      amount: "",
      date: todayIso(),
      description: "",
      memo: "",
      accountId: "",
      taxOn: false,
      taxMode: "exclusive",
      taxRate: String(settings.defaultTaxRate),
    });
    setDialog("money");
  }
  function openTransferDialog(opts?: {
    fromId?: string;
    toId?: string;
    amount?: string;
    memo?: string;
  }) {
    setPendingDup(null);
    setTransferForm({
      fromId: opts?.fromId ?? defaultActiveBankId,
      toId: opts?.toId ?? "",
      amount: opts?.amount ?? "",
      date: todayIso(),
      memo: opts?.memo ?? "",
    });
    setDialog("transfer");
  }

  function bankContextMenu(e: React.MouseEvent, bank: Bank) {
    const book = books[bank.id] ?? 0;
    const hasSkChild = Boolean(skByParent.get(bank.id));
    const items: ContextMenuEntry[] = [
      {
        label: "Edit bank details",
        icon: <ExternalLink className="size-3.5" />,
        onSelect: () => openTxn("bank", bank.id),
      },
      {
        label: "View bank register",
        onSelect: () => void navigate({ to: "/register", search: { bank: bank.id } }),
      },
      {
        label: "Reconcile",
        onSelect: () => void navigate({ to: "/reconcile", search: { bank: bank.id } }),
      },
      ...(!bank.archived && !bank.isSafekeeping && !hasSkChild
        ? [
            {
              label: `+ Add ${bank.nickname}-SK safekeeping`,
              icon: <Plus className="size-3.5" />,
              onSelect: () => {
                try {
                  addSafekeepingForBank(bank.id);
                  toast.success(`Added ${bank.nickname}-SK.`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not add safekeeping.");
                }
              },
            },
          ]
        : []),
      ...(!bank.archived
        ? [
            "separator" as const,
            {
              label: "Record deposit…",
              onSelect: () => openMoneyDialog(bank.id, "deposit"),
            },
            {
              label: "Record expense…",
              onSelect: () => openMoneyDialog(bank.id, "expense"),
            },
            {
              label: "Transfer from this bank…",
              onSelect: () => openTransferDialog({ fromId: bank.id }),
            },
          ]
        : ["separator" as const]),
      {
        label: bank.archived ? "Reopen bank" : "Archive (close) bank",
        onSelect: () => {
          try {
            updateBank(bank.id, { archived: !bank.archived });
            toast.success(bank.archived ? "Bank reopened." : "Bank archived.");
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not update bank.");
          }
        },
      },
      "separator",
      ...copyMoneyEntries(book, settings.currency, "book balance"),
      {
        label: "Copy account #",
        icon: <Copy className="size-3.5" />,
        onSelect: () => void copyText(bank.accountNumber, "account number"),
      },
      "separator" as const,
      {
        label: "Delete bank",
        icon: <Trash2 className="size-3.5" />,
        destructive: true,
        onSelect: () => setDeletingId(bank.id),
      },
    ];
    openMenu(e, items);
  }
  function fitAll() {
    (Object.keys(BANK_COLS) as Array<keyof typeof BANK_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, BANK_CHIPS.find((c) => c.id === id)?.label ?? "Actions");
    });
  }

  return (
    <AppShell
      title="Banks"
      description="Balances across every account. List matches the register. Double-tap or double-click a row to edit, or tap a card. Delete is a button on the desk list row (⋯ on phone) — not on every card."
      wide
      actions={
        <>
          <CsvButton
            filename="banks.csv"
            rows={() => bankRows(data, { asOf: today, list: sorted })}
            visible={vis.on}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button asChild variant="outline">
            <Link to="/reconcile">Reconcile</Link>
          </Button>
          <Button variant="outline" onClick={() => openTransferDialog()}>
            <ArrowLeftRight />
            Transfer
          </Button>
          <Button variant="outline" onClick={() => openMoneyDialog()}>
            Record
          </Button>
          <Button
            data-coach={
              !sorted.some((b) => !b.archived && !b.isSafekeeping && !skByParent.has(b.id))
                ? "banks-add-sk"
                : undefined
            }
            onClick={openBankDialog}
          >
            <Plus />
            Add bank
          </Button>
        </>
      }
    >
      <StatStrip columns={2}>
        <StatCard
          label="Spendable cash"
          value={<Money amount={spendableTotal} currency={settings.currency} />}
          hint="Active operating, reserve & payroll accounts"
        />
        <StatCard
          label="In safekeeping (-SK)"
          value={<Money amount={safekeepingTotal} currency={settings.currency} />}
          hint="Held checks / funds separated until deposited"
        />
      </StatStrip>
      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search bank name or account"
        label="Search banks"
      >
        <ListFilters
          selects={[
            {
              label: "Status",
              value: statusFilter,
              options: [
                { value: "all", label: "All" },
                { value: "active", label: "Active" },
                { value: "closed", label: "Closed" },
              ],
              onChange: (v) => setStatusFilter(v as typeof statusFilter),
            },
          ]}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={BANK_SORT}
          onSort={(v) => applySortValue(sort.set, v)}
          onClear={() => setStatusFilter("all")}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(BANK_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>
      {view === "grid" ? (
        <CardGrid items={sorted} empty="No banks yet." getId={(bank) => bank.id}>
          {(bank) => {
            const book = books[bank.id] ?? 0;
            const pending = pendingMap[bank.id] ?? 0;
            const coachSkEligible =
              !bank.archived && !bank.isSafekeeping && !skByParent.has(bank.id);
            const firstSkEligibleId = sorted.find(
              (b) => !b.archived && !b.isSafekeeping && !skByParent.has(b.id),
            )?.id;
            return (
              <div
                data-coach={
                  coachSkEligible && bank.id === firstSkEligibleId ? "banks-add-sk" : undefined
                }
                className={cn("item-card cursor-pointer text-left", bank.archived && "bg-muted/35")}
                {...openProps("bank", bank.id, { click: true })}
                onContextMenu={(e) => bankContextMenu(e, bank)}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="item-card-title block min-w-0 flex-1 break-words font-medium">
                    <span>{bank.nickname}</span>
                    {bank.name && bank.name !== bank.nickname ? (
                      <span className="font-normal text-muted-foreground"> · {bank.name}</span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {bank.isSafekeeping ? (
                      <span className="item-card-chip rounded-full bg-primary/12 font-semibold text-primary">
                        SK
                      </span>
                    ) : null}
                    <Badge variant={bank.archived ? "voided" : "cleared"}>
                      {bank.archived ? "Closed" : "Active"}
                    </Badge>
                    <CardMoreButton
                      onMenu={(e) => bankContextMenu(e, bank)}
                      label={`Actions for ${bank.nickname}`}
                    />
                  </span>
                </div>
                <span className="item-card-meta block break-words text-muted-foreground">
                  {bank.accountNumber || "—"}
                  {bank.isSafekeeping && bank.parentBankId
                    ? ` · Deposits → ${banks.find((p) => p.id === bank.parentBankId)?.nickname ?? "parent"}`
                    : ""}
                </span>
                <div className="item-card-footer mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border/50 pt-2">
                  <div>
                    <Money
                      amount={book}
                      currency={settings.currency}
                      className="item-card-amount font-semibold tabular-nums"
                    />
                    <span className="item-card-meta ml-2 text-muted-foreground">
                      Pending{" "}
                      <Money
                        amount={pending}
                        currency={settings.currency}
                        className="font-medium text-foreground tabular-nums"
                      />
                    </span>
                  </div>
                  <div onClick={stopOpen} onPointerDown={stopOpen}>
                    <Button asChild variant="outline" size="row">
                      <Link to="/register" search={{ bank: bank.id }}>
                        Register
                      </Link>
                    </Button>
                  </div>
                </div>
              </div>
            );
          }}
        </CardGrid>
      ) : (
        (() => {
          const visibleBankKeys = (Object.keys(BANK_COLS) as Array<keyof typeof BANK_COLS>).filter(
            (id) => vis.on[id] !== false,
          );
          const bankColSpan = Math.max(1, visibleBankKeys.length);
          return (
            <ListCard ref={pointer.bindContainer(gridRef)} tabIndex={0} className="outline-none">
              <table
                ref={cols.tableRef}
                className="text-sm"
                style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
              >
                <colgroup>
                  {visibleBankKeys.map((id) => (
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
                    {vis.on.nickname !== false ? (
                      <SortHeader
                        label="Nickname"
                        column="nickname"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.nickname}
                        onWidth={(n) => cols.setWidth("nickname", n)}
                        onFit={() => fit("nickname", "Nickname")}
                        align={colAligns.aligns.nickname ?? "center"}
                        onAlign={(a) => colAligns.setAlign("nickname", a)}
                        fill={vis.on.name === false}
                      />
                    ) : null}
                    {vis.on.name !== false ? (
                      <SortHeader
                        label="Bank"
                        column="name"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.name}
                        onWidth={(n) => cols.setWidth("name", n)}
                        onFit={() => fit("name", "Bank")}
                        align={colAligns.aligns.name ?? "center"}
                        onAlign={(a) => colAligns.setAlign("name", a)}
                        fill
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
                    {vis.on.book !== false ? (
                      <SortHeader
                        label="Book"
                        column="book"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.book}
                        onWidth={(n) => cols.setWidth("book", n)}
                        onFit={() => fit("book", "Book")}
                        align={colAligns.aligns.book ?? "center"}
                        onAlign={(a) => colAligns.setAlign("book", a)}
                      />
                    ) : null}
                    {vis.on.pending !== false ? (
                      <SortHeader
                        label="Pending"
                        column="pending"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.pending}
                        onWidth={(n) => cols.setWidth("pending", n)}
                        onFit={() => fit("pending", "Pending")}
                        align={colAligns.aligns.pending ?? "center"}
                        onAlign={(a) => colAligns.setAlign("pending", a)}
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
                  {sorted.length === 0 ? (
                    <tr>
                      <td
                        colSpan={bankColSpan}
                        className="px-4 py-8 text-center text-muted-foreground"
                      >
                        {banks.length === 0
                          ? "No banks yet."
                          : "No banks match this search or filter."}
                      </td>
                    </tr>
                  ) : (
                    <>
                      <VirtPad height={listVirt.padTop} colSpan={bankColSpan} />
                      {(() => {
                        const firstSkEligibleId = sorted.find(
                          (b) => !b.archived && !b.isSafekeeping && !skByParent.has(b.id),
                        )?.id;
                        return listVirt.items.map((v) => {
                          const bank = sorted[v.index];
                          if (!bank) return null;
                          const book = books[bank.id] ?? 0;
                          const pending = pendingMap[bank.id] ?? 0;
                          return (
                            <tr
                              key={bank.id}
                              className={cn(
                                "border-b border-border/70 last:border-0",
                                bank.archived && "bg-muted/35",
                              )}
                              data-focused={pointer.activeId === bank.id ? "true" : undefined}
                              data-row-id={bank.id}
                              aria-current={pointer.activeId === bank.id ? "true" : undefined}
                              {...openProps("bank", bank.id)}
                              onClick={() => pointer.setActiveId(bank.id)}
                              onContextMenu={(e) => {
                                pointer.setActiveId(bank.id);
                                bankContextMenu(e, bank);
                              }}
                            >
                              {vis.on.nickname !== false ? (
                                <td
                                  className={cn(
                                    "px-4 py-3 font-medium",
                                    alignClass(colAligns.aligns.nickname ?? "center"),
                                  )}
                                  data-col="nickname"
                                  data-align={colAligns.aligns.nickname ?? "center"}
                                >
                                  <span className="inline-flex items-center gap-1.5">
                                    <span>{bank.nickname}</span>
                                    {bank.isSafekeeping ? (
                                      <span className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                                        SK
                                      </span>
                                    ) : null}
                                  </span>
                                </td>
                              ) : null}
                              {vis.on.name !== false ? (
                                <td
                                  className={cn(
                                    "px-4 py-3 text-muted-foreground",
                                    alignClass(colAligns.aligns.name ?? "center"),
                                  )}
                                  data-col="name"
                                  data-align={colAligns.aligns.name ?? "center"}
                                >
                                  <span>{bank.name}</span>
                                  {bank.isSafekeeping && bank.parentBankId ? (
                                    <span className="block text-[11px] text-muted-foreground/80">
                                      Deposits →{" "}
                                      {banks.find((p) => p.id === bank.parentBankId)?.nickname ??
                                        "parent"}
                                    </span>
                                  ) : null}
                                </td>
                              ) : null}
                              {vis.on.number !== false ? (
                                <td
                                  className={cn(
                                    "px-4 py-3 text-muted-foreground",
                                    alignClass(colAligns.aligns.number ?? "center"),
                                  )}
                                  data-col="number"
                                  data-align={colAligns.aligns.number ?? "center"}
                                >
                                  {bank.accountNumber}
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
                                  <Badge variant={bank.archived ? "voided" : "cleared"}>
                                    {bank.archived ? "Closed" : "Active"}
                                  </Badge>
                                </td>
                              ) : null}
                              {vis.on.book !== false ? (
                                <td
                                  className={cn(
                                    "px-4 py-3",
                                    alignClass(colAligns.aligns.book ?? "center"),
                                  )}
                                  data-col="book"
                                  data-align={colAligns.aligns.book ?? "center"}
                                >
                                  <Money amount={book} currency={settings.currency} />
                                </td>
                              ) : null}
                              {vis.on.pending !== false ? (
                                <td
                                  className={cn(
                                    "px-4 py-3",
                                    alignClass(colAligns.aligns.pending ?? "center"),
                                  )}
                                  data-col="pending"
                                  data-align={colAligns.aligns.pending ?? "center"}
                                >
                                  <Money amount={pending} currency={settings.currency} />
                                </td>
                              ) : null}
                              {vis.on.actions !== false ? (
                                <td
                                  className="col-actions"
                                  data-col="actions"
                                  data-coach={
                                    !bank.archived &&
                                    !bank.isSafekeeping &&
                                    !skByParent.has(bank.id) &&
                                    bank.id === firstSkEligibleId
                                      ? "banks-add-sk"
                                      : undefined
                                  }
                                  onClick={stopOpen}
                                  onDoubleClick={stopOpen}
                                  onPointerDown={stopOpen}
                                >
                                  <RowActions
                                    primary={
                                      <Button asChild variant="outline" size="row">
                                        <Link to="/register" search={{ bank: bank.id }}>
                                          Register
                                        </Link>
                                      </Button>
                                    }
                                    items={[
                                      ...(!bank.archived &&
                                      !bank.isSafekeeping &&
                                      !skByParent.has(bank.id)
                                        ? [
                                            {
                                              label: "+ Add -SK",
                                              onSelect: () => {
                                                try {
                                                  addSafekeepingForBank(bank.id);
                                                  toast.success(
                                                    `Added ${bank.nickname}-SK safekeeping.`,
                                                  );
                                                } catch (err) {
                                                  toast.error(
                                                    err instanceof Error
                                                      ? err.message
                                                      : "Could not create -SK.",
                                                  );
                                                }
                                              },
                                            },
                                          ]
                                        : []),
                                      {
                                        label: "Delete",
                                        danger: true,
                                        onSelect: () => setDeletingId(bank.id),
                                      },
                                    ]}
                                  />
                                </td>
                              ) : null}
                            </tr>
                          );
                        });
                      })()}
                      <VirtPad height={listVirt.padBottom} colSpan={bankColSpan} />
                    </>
                  )}
                </tbody>
              </table>
            </ListCard>
          );
        })()
      )}
      <ListPrint
        title="Banks"
        visible={vis.on}
        columns={[
          { key: "nickname", label: "Nickname" },
          { key: "name", label: "Bank" },
          { key: "number", label: "Number" },
          { key: "status", label: "Status" },
          { key: "book", label: "Book", align: "right" },
          { key: "pending", label: "Pending", align: "right" },
        ]}
        rows={() =>
          sorted.map((b) => ({
            nickname: b.nickname,
            name: b.name,
            number: b.accountNumber,
            book: formatMoney(books[b.id] ?? 0, settings.currency),
            pending: formatMoney(pendingMap[b.id] ?? 0, settings.currency),
            status: b.archived ? "Closed" : "Active",
          }))
        }
      />

      <Dialog open={dialog === "bank"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a bank</DialogTitle>
            <DialogDescription>
              Creates a cash account and posts the opening balance to equity.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Bank name">
              <Input
                value={bankForm.name}
                onChange={(e) => setBankForm({ ...bankForm, name: e.target.value })}
                placeholder="BDO Unibank"
              />
            </Field>
            <Field label="Nickname">
              <Input
                value={bankForm.nickname}
                onChange={(e) => setBankForm({ ...bankForm, nickname: e.target.value })}
                placeholder="Operating"
              />
            </Field>
            <Field label="Account number">
              <Input
                value={bankForm.accountNumber}
                onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })}
                placeholder="•••• 1234"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`Opening balance (${settings.currency})`}>
                <Input
                  value={bankForm.opening}
                  onChange={(e) => setBankForm({ ...bankForm, opening: e.target.value })}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
              <Field label="Opening date">
                <DateInput
                  value={bankForm.date}
                  onChange={(date) => setBankForm({ ...bankForm, date })}
                />
              </Field>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-2 text-sm">
              <div>
                <p className="font-medium">Safekeeping (-SK) holding account</p>
                <p className="text-xs text-muted-foreground">
                  Separate from spendable cash until transferred.
                </p>
              </div>
              <ShopTick
                checked={bankForm.isSafekeeping}
                label="Safekeeping (-SK) holding account"
                onChange={(checked) =>
                  setBankForm({
                    ...bankForm,
                    isSafekeeping: checked,
                    parentBankId: checked ? bankForm.parentBankId : "",
                  })
                }
              />
            </div>
            {bankForm.isSafekeeping ? (
              <Field label="Linked parent bank (deposit target)">
                <Select
                  value={bankForm.parentBankId || "__none__"}
                  onValueChange={(v) =>
                    setBankForm({ ...bankForm, parentBankId: v === "__none__" ? "" : v })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">None</SelectItem>
                    {banks
                      .filter((b) => !b.archived && !b.isSafekeeping)
                      .map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.nickname}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!bankForm.name.trim()) return toast.error("Name the bank.");
                const openRaw = bankForm.opening.trim();
                const parsedOpening = openRaw
                  ? parseStrictAmountCents(openRaw, { allowZero: true, allowNegative: true })
                  : { ok: true as const, cents: 0 };
                if (!parsedOpening.ok) return toast.error(parsedOpening.error);
                try {
                  addBank({
                    name: bankForm.name.trim(),
                    nickname: bankForm.nickname.trim() || bankForm.name.trim(),
                    accountNumber:
                      bankForm.accountNumber.trim() ||
                      (bankForm.isSafekeeping ? "Safekeeping" : "—"),
                    openingBalance: parsedOpening.cents,
                    date: bankForm.date,
                    isSafekeeping: bankForm.isSafekeeping,
                    parentBankId:
                      bankForm.isSafekeeping && bankForm.parentBankId
                        ? bankForm.parentBankId
                        : undefined,
                  });
                  setBankForm({
                    name: "",
                    nickname: "",
                    accountNumber: "",
                    opening: "",
                    date: todayIso(),
                    isSafekeeping: false,
                    parentBankId: "",
                  });
                  setDialog(null);
                  toast.success(`Added ${bankForm.nickname.trim() || bankForm.name.trim()}.`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not add bank.");
                }
              }}
            >
              Save bank
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "money"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record money in or out</DialogTitle>
            <DialogDescription>
              Online transfers, cash deposits, and expenses that are not checks.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <Field label="Bank">
                <BankCombo
                  valueId={moneyForm.bankId}
                  onChoose={(id) => setMoneyForm({ ...moneyForm, bankId: id })}
                  placeholder="Type a bank"
                />
              </Field>
              <Field label="Type">
                <Select
                  value={moneyForm.kind}
                  onValueChange={(v) =>
                    setMoneyForm({ ...moneyForm, kind: v as "deposit" | "expense", accountId: "" })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="deposit">Deposit / money in</SelectItem>
                    <SelectItem value="expense">Expense / money out</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <Field label="Date">
                <DateInput
                  value={moneyForm.date}
                  onChange={(date) => setMoneyForm({ ...moneyForm, date })}
                />
              </Field>
              <Field label="Amount">
                <Input
                  value={moneyForm.amount}
                  onChange={(e) => setMoneyForm({ ...moneyForm, amount: e.target.value })}
                  inputMode="decimal"
                />
              </Field>
            </div>
            <Field
              label={
                moneyForm.kind === "deposit" ? "Received from / description" : "Payee / description"
              }
            >
              <Input
                value={moneyForm.description}
                onChange={(e) => setMoneyForm({ ...moneyForm, description: e.target.value })}
                placeholder={
                  moneyForm.kind === "deposit"
                    ? "Optional payer or source"
                    : "Optional payee or vendor"
                }
              />
            </Field>
            <Field label="Account">
              <AccountCombo
                valueId={moneyForm.accountId}
                onChoose={(id) => setMoneyForm({ ...moneyForm, accountId: id })}
                type={
                  moneyForm.kind === "deposit"
                    ? ["income", "equity", "liability", "asset"]
                    : ["expense", "asset", "liability", "equity"]
                }
                createType={moneyForm.kind === "deposit" ? "income" : "expense"}
                label="Account"
                placeholder="Type an account"
              />
            </Field>
            {moneyForm.kind === "expense" ? (
              <TaxControl
                enabled={Boolean(settings.taxEnabled)}
                checked={moneyForm.taxOn}
                onCheckedChange={(taxOn) => setMoneyForm({ ...moneyForm, taxOn })}
                taxRate={Number(moneyForm.taxRate) || 0}
                onTaxRateChange={(r) => setMoneyForm({ ...moneyForm, taxRate: String(r) })}
                defaultRate={settings.defaultTaxRate}
                mode={moneyForm.taxMode}
                onModeChange={(taxMode) => setMoneyForm({ ...moneyForm, taxMode })}
                amountCents={parseAmountToCents(moneyForm.amount) || 0}
                currency={settings.currency}
                label="Add Input VAT"
                taxLabel="Input VAT"
              />
            ) : null}
            <Field label="Memo">
              <Input
                value={moneyForm.memo}
                onChange={(e) => setMoneyForm({ ...moneyForm, memo: e.target.value })}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button onClick={() => commitMoney(false)}>Post</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "transfer"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Transfer between banks</DialogTitle>
            <DialogDescription>Moves cash on the books. No income or expense.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="From">
              <BankCombo
                valueId={transferForm.fromId}
                onChoose={(id) => setTransferForm({ ...transferForm, fromId: id })}
                label="From"
                placeholder="Type a bank"
                excludeId={transferForm.toId}
              />
            </Field>
            <Field label="To">
              <BankCombo
                valueId={transferForm.toId}
                onChoose={(id) => setTransferForm({ ...transferForm, toId: id })}
                label="To"
                placeholder="Type a bank"
                excludeId={transferForm.fromId}
              />
            </Field>
            <Field label="Date">
              <DateInput
                value={transferForm.date}
                onChange={(date) => setTransferForm({ ...transferForm, date })}
              />
            </Field>
            <Field label="Amount">
              <Input
                value={transferForm.amount}
                onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })}
                inputMode="decimal"
              />
            </Field>
            <Field label="Memo">
              <Input
                value={transferForm.memo}
                onChange={(e) => setTransferForm({ ...transferForm, memo: e.target.value })}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button onClick={() => commitTransfer(false)}>Transfer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DuplicateWarningDialog
        match={pendingDup?.match ?? null}
        currency={settings.currency}
        onCancel={() => setPendingDup(null)}
        onConfirm={() => {
          const mode = pendingDup?.mode;
          setPendingDup(null);
          if (mode === "money") commitMoney(true);
          else if (mode === "transfer") commitTransfer(true);
        }}
      />

      <ConfirmDelete
        open={Boolean(deletingId)}
        title="Delete bank?"
        body="Removes this account if it has no checks, receipts, or other activity. Opening balance is reversed."
        onClose={() => setDeletingId(null)}
        onConfirm={() => {
          if (!deletingId) return;
          try {
            removeBank(deletingId);
            toast.success("Bank deleted.");
            setDeletingId(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
            setDeletingId(null);
          }
        }}
      />
    </AppShell>
  );
}
