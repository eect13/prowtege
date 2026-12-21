import { cn } from "@/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Copy, Edit, Plus, Printer, Trash2, Wallet } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { TaxDisclaimer } from "@/components/tax-disclaimer";
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DateInput } from "@/components/date-input";
import { Field } from "@/components/field";
import { BankCombo } from "@/components/bank-combo";
import { CardGrid } from "@/components/doc-cards";
import { CardMoreButton } from "@/components/card-actions";
import { CsvButton } from "@/components/export-menu";
import { ListViewMenu } from "@/components/list-view-menu";
import { useListView } from "@/components/view-toggle";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue } from "@/components/list-filters";
import { useReportViewCount } from "@/components/status-bar";
import { ListCard, listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ListPrint } from "@/components/list-print";
import { Money } from "@/components/money";
import { requestPrint } from "@/components/print-preview";
import { ActionsHeader, SortHeader } from "@/components/sort-header";
import { RowActions } from "@/components/row-actions";
import { StatCard, StatStrip } from "@/components/stat-strip";
import { Badge } from "@/components/ui/badge";
import { useColWidths } from "@/components/use-col-widths";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useColAligns, alignClass } from "@/components/use-col-aligns";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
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
import { Switch } from "@/components/ui/switch";
import { employeeRows } from "@/lib/finance/export";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import {
  formatMoney,
  parseAmountToCents,
  parseStrictAmountCents,
  todayIso,
} from "@/lib/finance/format";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import {
  employeePayAlreadyPosted,
  periodPayAmount,
  salariedPayAlreadyPosted,
  staffPayrollLumpCovers,
} from "@/lib/finance/tax/ph-payroll";
import {
  activePayrollRegime,
  computeCompanyPayroll,
  REGIME_LABEL,
  STATUTORY_FIELDS_BY_REGIME,
} from "@/lib/finance/tax/statutory-payroll";
import { useEntrySort } from "@/lib/finance/sort";
import {
  ALL_STATUTORY_OFF,
  ALL_STATUTORY_ON,
  EMPTY_EMPLOYEE,
  hasAnyStatutoryForRegime,
  modulesOf,
  resolveStatutoryToggles,
  type Employee,
  type PayPeriod,
  type PayrollRegime,
  type PayType,
  type StatutoryToggles,
} from "@/lib/finance/types";
import { stopOpen } from "@/lib/finance/open-record";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { usePhoneUi } from "@/lib/phone-layout";

export const Route = createFileRoute("/employees")({ component: EmployeesPage });

const EMP_COLS = {
  name: 180,
  title: 140,
  rate: 128,
  bank: 120,
  status: 100,
  actions: 240,
} as const;

const EMP_SORT = [
  { value: "name:asc", label: "Name A–Z" },
  { value: "name:desc", label: "Name Z–A" },
  { value: "title:asc", label: "Title A–Z" },
  { value: "rate:desc", label: "Rate high–low" },
  { value: "rate:asc", label: "Rate low–high" },
  { value: "hireDate:desc", label: "Hired · newest" },
  { value: "hireDate:asc", label: "Hired · oldest" },
  { value: "status:asc", label: "Status" },
];

const EMP_CHIPS = [
  { id: "name", label: "Name" },
  { id: "title", label: "Title" },
  { id: "rate", label: "Rate" },
  { id: "bank", label: "Bank" },
  { id: "status", label: "Status" },
] as const;
const EMP_VIS_IDS = EMP_CHIPS.map((c) => c.id);

type FormState = {
  name: string;
  title: string;
  email: string;
  phone: string;
  payType: PayType;
  rate: string;
  bankId: string;
  hireDate: string;
  payPeriod: PayPeriod;
  notes: string;
  active: boolean;
  statutory: boolean;
  statutoryItems: StatutoryToggles;
};

function toForm(e?: Employee | null): FormState {
  if (!e) {
    return {
      name: "",
      title: "",
      email: "",
      phone: "",
      payType: "salary",
      rate: "",
      bankId: "",
      hireDate: todayIso(),
      payPeriod: "monthly",
      notes: "",
      active: true,
      statutory: true,
      statutoryItems: { ...ALL_STATUTORY_ON },
    };
  }
  return {
    name: e.name,
    title: e.title,
    email: e.email,
    phone: e.phone,
    payType: e.payType,
    rate: e.rate ? String(e.rate / 100) : "",
    bankId: e.bankId,
    hireDate: e.hireDate || todayIso(),
    payPeriod: e.payPeriod ?? "monthly",
    notes: e.notes,
    active: e.active,
    statutory: e.statutory !== false,
    statutoryItems: resolveStatutoryToggles(e),
  };
}

function EmployeesPage() {
  const data = useFinanceData();
  const idx = getFinanceIndex(data);
  const phone = usePhoneUi();
  const { openMenu } = useContextMenu();
  const regime = activePayrollRegime(data.settings);
  const payrollMods = modulesOf(data.settings);
  const payrollModuleActive =
    payrollMods.phPayroll ||
    payrollMods.ph13thMonth ||
    payrollMods.phBirExports ||
    payrollMods.usPayroll ||
    payrollMods.sgCpf ||
    payrollMods.auBas ||
    payrollMods.ukPaye;
  const addEmployee = useFinanceStore((s) => s.addEmployee);
  const updateEmployee = useFinanceStore((s) => s.updateEmployee);
  const removeEmployee = useFinanceStore((s) => s.removeEmployee);
  const payEmployee = useFinanceStore((s) => s.payEmployee);
  const payEmployees = useFinanceStore((s) => s.payEmployees);
  const banks = data.banks.filter((b) => !b.archived);
  const defaultPayrollBankId =
    banks.find((b) => !b.isSafekeeping && b.nickname === "Payroll")?.id ??
    banks.find((b) => !b.isSafekeeping)?.id ??
    banks[0]?.id ??
    "";
  const today = todayIso();
  const lumpPayroll = useMemo(() => staffPayrollLumpCovers(data, today), [data, today]);
  const paidToday = useMemo(() => salariedPayAlreadyPosted(data, today), [data, today]);

  const [query, setQuery] = useState("");
  const [view, setView] = useListView("employees");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [payTypeFilter, setPayTypeFilter] = useState<"all" | PayType>("all");

  const getters = useMemo(
    () => ({
      name: (e: Employee) => e.name,
      title: (e: Employee) => e.title || "",
      rate: (e: Employee) => e.rate,
      bank: (e: Employee) => (e.bankId ? (idx.banksById.get(e.bankId)?.nickname ?? "") : ""),
      hireDate: (e: Employee) => e.hireDate || "",
      status: (e: Employee) => (e.active ? "0-active" : "1-inactive"),
      payType: (e: Employee) => e.payType,
      order: (e: Employee) => e.sortOrder,
    }),
    [idx],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data.employees ?? []).filter((e) => {
      if (statusFilter === "active" && !e.active) return false;
      if (statusFilter === "inactive" && e.active) return false;
      if (payTypeFilter !== "all" && e.payType !== payTypeFilter) return false;
      if (!q) return true;
      const bank = e.bankId ? (idx.banksById.get(e.bankId)?.nickname ?? "") : "";
      return [e.name, e.title, e.email, e.phone, e.notes, bank, e.payType]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [data.employees, idx, query, statusFilter, payTypeFilter]);

  const sort = useEntrySort(filtered, "name", getters, "asc");
  useReportViewCount("employees", sort.sorted.length);
  const cols = useColWidths("prowtege-employees-cols", EMP_COLS);
  const vis = useColVisible("prowtege-employees-vis", EMP_VIS_IDS);
  const colAligns = useColAligns(
    "prowtege-employees-col-aligns-v3",
    Object.keys(EMP_COLS) as Array<keyof typeof EMP_COLS>,
    { name: "left", rate: "right" },
  );
  const pointer = useTableKeyboardFocus({
    ids: sort.sorted.map((e) => e.id),
    onOpen: (id) => {
      const emp = sort.sorted.find((e) => e.id === id);
      if (emp) openEdit(emp);
    },
  });
  const gridRef = useRef<HTMLDivElement>(null);
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => sort.sorted[index]?.id ?? index,
    48,
    view === "list",
  );
  function fit(id: keyof typeof EMP_COLS, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }
  function fitAll() {
    (Object.keys(EMP_COLS) as Array<keyof typeof EMP_COLS>).forEach((id) => {
      if (vis.on[id] === false) return;
      fit(id, EMP_CHIPS.find((c) => c.id === id)?.label ?? "Actions");
    });
  }
  const activeCount = (data.employees ?? []).filter((e) => e.active).length;
  const salariedActiveCount = (data.employees ?? []).filter(
    (e) => e.active && e.payType === "salary",
  ).length;

  const [editId, setEditId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<FormState>(() => toForm());
  const [dropId, setDropId] = useState<string | null>(null);
  const [payId, setPayId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payHours, setPayHours] = useState("");
  const [payWithholding, setPayWithholding] = useState("");
  const [payDate, setPayDate] = useState(todayIso());
  const [payBankId, setPayBankId] = useState("");
  const [runOpen, setRunOpen] = useState(false);
  const [runDate, setRunDate] = useState(todayIso());
  const [runBankId, setRunBankId] = useState("");
  const [payStatutoryItems, setPayStatutoryItems] = useState<StatutoryToggles>(() => ({
    ...ALL_STATUTORY_ON,
  }));
  const lumpThisRun = useMemo(() => staffPayrollLumpCovers(data, runDate), [data, runDate]);
  const paidThisRun = useMemo(() => salariedPayAlreadyPosted(data, runDate), [data, runDate]);
  const runBlocked = lumpThisRun || paidThisRun;

  const editing = editId ? (data.employees ?? []).find((e) => e.id === editId) : null;
  const payingEmp = payId ? (data.employees ?? []).find((e) => e.id === payId) : null;
  const dialogOpen = creating || Boolean(editing);

  function openNew() {
    setEditId(null);
    setCreating(true);
    const bankId = defaultPayrollBankId;
    const enabled = regime !== "none";
    setForm({
      ...toForm(null),
      bankId,
      statutory: enabled,
      statutoryItems: enabled ? { ...ALL_STATUTORY_ON } : { ...ALL_STATUTORY_OFF },
    });
  }

  function openEdit(e: Employee) {
    setCreating(false);
    setEditId(e.id);
    setForm(toForm(e));
  }

  function closeDialog() {
    setCreating(false);
    setEditId(null);
  }

  function saveEmployee() {
    const parsedRate = parseStrictAmountCents(form.rate);
    if (!parsedRate.ok) {
      toast.error(parsedRate.error);
      return;
    }
    try {
      const payload = {
        name: form.name,
        title: form.title,
        email: form.email,
        phone: form.phone,
        payType: form.payType,
        rate: parsedRate.cents,
        bankId: form.bankId,
        hireDate: form.hireDate,
        payPeriod: form.payPeriod,
        notes: form.notes,
        active: form.active,
        statutory:
          regime !== "none"
            ? hasAnyStatutoryForRegime(regime, form.statutoryItems)
            : editing
              ? editing.statutory
              : false,
        statutoryItems: form.statutoryItems,
      };
      if (editing) {
        updateEmployee(editing.id, payload);
        toast.success("Employee updated.");
      } else {
        addEmployee({ ...EMPTY_EMPLOYEE, ...payload });
        toast.success("Employee added.");
      }
      closeDialog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save employee.");
    }
  }

  function employeeContextMenu(ev: React.MouseEvent, emp: Employee) {
    const items: ContextMenuEntry[] = [
      ...(emp.active
        ? [
            {
              label: "Post paycheck…",
              icon: <Wallet className="size-3.5" />,
              onSelect: () => openPay(emp),
            },
          ]
        : []),
      {
        label: "Edit employee",
        icon: <Edit className="size-3.5" />,
        onSelect: () => openEdit(emp),
      },
      {
        label: emp.active ? "Mark Inactive" : "Mark Active",
        onSelect: () => {
          updateEmployee(emp.id, { active: !emp.active });
          toast.success(emp.active ? `${emp.name} marked inactive.` : `${emp.name} marked active.`);
        },
      },
      "separator",
      ...copyMoneyEntries(
        emp.rate,
        data.settings.currency,
        emp.payType === "hourly" ? "hourly rate" : "salary",
      ),
      ...(emp.email
        ? [
            {
              label: "Copy email",
              icon: <Copy className="size-3.5" />,
              onSelect: () => void copyText(emp.email, "email"),
            },
          ]
        : []),
      "separator",
      {
        label: "Delete employee",
        icon: <Trash2 className="size-3.5" />,
        destructive: true,
        onSelect: () => setDropId(emp.id),
      },
    ];
    openMenu(ev, items);
  }

  function openPay(e: Employee) {
    setPayId(e.id);
    setPayDate(todayIso());
    setPayBankId(e.bankId || defaultPayrollBankId);
    setPayHours("");
    setPayWithholding("");
    setPayStatutoryItems(regime !== "none" ? resolveStatutoryToggles(e) : { ...ALL_STATUTORY_OFF });
    const periodAmt = periodPayAmount(e.rate, e.payPeriod ?? "monthly", e.payType);
    setPayAmount(e.payType === "salary" && periodAmt ? String(periodAmt / 100) : "");
  }

  function runPay() {
    if (!payId) return;
    const parsedPay = parseStrictAmountCents(payAmount);
    if (!parsedPay.ok) {
      toast.error(parsedPay.error);
      return;
    }
    try {
      const anyStat = regime !== "none" && hasAnyStatutoryForRegime(regime, payStatutoryItems);
      payEmployee({
        employeeId: payId,
        amount: parsedPay.cents,
        hours: payHours ? Number(payHours) : undefined,
        withholding: parseAmountToCents(payWithholding),
        date: payDate,
        bankId: payBankId,
        statutory: anyStat,
        statutoryItems: payStatutoryItems,
      });
      toast.success("Paycheck posted to the register.");
      setPayId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post paycheck.");
    }
  }

  function runPayAll() {
    try {
      const result = payEmployees({ date: runDate, bankId: runBankId || undefined });
      const parts: string[] = [];
      if (result.skippedAlreadyPaid > 0) {
        parts.push(`${result.skippedAlreadyPaid} already paid this period`);
      }
      if (result.skippedHourly > 0) {
        parts.push(
          `${result.skippedHourly} hourly ${result.skippedHourly === 1 ? "person needs" : "people need"} hours`,
        );
      }
      const extra = parts.length > 0 ? ` (${parts.join("; ")}.)` : "";
      if (result.posted === 0) {
        toast.warning(`No salaried paychecks posted.${extra}`);
      } else {
        toast.success(
          result.posted === 1
            ? `1 paycheck posted.${extra}`
            : `${result.posted} paychecks posted.${extra}`,
        );
      }
      setRunOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not post pay run.");
    }
  }

  return (
    <AppShell
      title="Employees"
      wide
      description={
        lumpPayroll
          ? `People on payroll. These books already pay a Staff payroll vendor lump this month — Pay all is blocked so cash is not posted twice.${payrollModuleActive ? " Reports → Payroll has the statutory worksheet." : ""} A single slip is only for extra or hourly pay.`
          : paidToday
            ? "People on payroll. Pay all is blocked this month — salaried paychecks are already in the register. A single slip is extra cash. Hourly people still need hours."
            : "People on payroll. Keep a roster, set pay type and rate, and post paychecks to a bank — the check lands in Register like any other payment."
      }
      actions={
        <>
          <CsvButton
            filename="employees.csv"
            rows={() => employeeRows(data, { list: sort.sorted, preserveOrder: true })}
            visible={vis.on}
          />
          <Button variant="outline" onClick={requestPrint}>
            <Printer />
            Print
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setRunDate(todayIso());
              setRunBankId(defaultPayrollBankId);
              setRunOpen(true);
            }}
            disabled={salariedActiveCount === 0}
            title={
              salariedActiveCount === 0
                ? "No active salaried employees — pay hourly staff individually."
                : undefined
            }
          >
            Pay all active
          </Button>
          <Button onClick={openNew}>
            <Plus />
            Add employee
          </Button>
        </>
      }
    >
      <StatStrip columns={3} compactMobile>
        <StatCard label="Active" value={activeCount} />
        <StatCard label="On file" value={(data.employees ?? []).length} />
        <StatCard label="Showing" value={sort.sorted.length} />
      </StatStrip>

      {regime !== "none" ? <TaxDisclaimer regime={regime} compact className="mb-4" /> : null}

      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder="Search name, title, email, bank…"
        label="Search employees"
      >
        <ListFilters
          selects={[
            {
              label: "Status",
              value: statusFilter,
              options: [
                { value: "all", label: "All" },
                { value: "active", label: "Active" },
                { value: "inactive", label: "Inactive" },
              ],
              onChange: (v) => setStatusFilter(v as typeof statusFilter),
            },
            {
              label: "Pay type",
              value: payTypeFilter,
              options: [
                { value: "all", label: "Any pay" },
                { value: "salary", label: "Salary" },
                { value: "hourly", label: "Hourly" },
              ],
              onChange: (v) => setPayTypeFilter(v as typeof payTypeFilter),
            },
          ]}
          sortValue={`${sort.key}:${sort.dir}`}
          sortOptions={EMP_SORT}
          onSort={(v) => applySortValue(sort.set, v)}
          onClear={() => {
            setQuery("");
            setStatusFilter("all");
            setPayTypeFilter("all");
            sort.set("name", "asc");
          }}
        />
        <ListViewMenu
          layout={view}
          onLayout={setView}
          hiddenCount={view === "list" ? vis.hiddenCount : undefined}
          extra={view === "list" ? viewColumnExtra(EMP_CHIPS, vis) : undefined}
          onFitAll={view === "list" ? fitAll : undefined}
          onResetWidths={view === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>

      {view === "grid" ? (
        <CardGrid
          items={sort.sorted}
          empty={
            (data.employees ?? []).length === 0
              ? "No employees yet. Add someone to start payroll checks."
              : "No employees match this search or filter."
          }
          getId={(e) => e.id}
          estimateSize={176}
        >
          {(e) => {
            const bank = e.bankId ? idx.banksById.get(e.bankId) : undefined;
            return (
              <div
                className="item-card cursor-pointer text-left"
                role="button"
                tabIndex={0}
                onClick={() => openEdit(e)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" && ev.currentTarget === ev.target) {
                    ev.preventDefault();
                    openEdit(e);
                  }
                }}
                onContextMenu={(ev) => employeeContextMenu(ev, e)}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="item-card-title block min-w-0 flex-1 break-words text-left font-medium">
                    {e.name}
                  </span>
                  <div
                    className="flex shrink-0 items-center gap-1"
                    onClick={stopOpen}
                    onPointerDown={stopOpen}
                  >
                    <Badge variant={e.active ? "default" : "voided"}>
                      {e.active ? "Active" : "Inactive"}
                    </Badge>
                    <CardMoreButton
                      onMenu={(ev) => employeeContextMenu(ev, e)}
                      label={`Actions for ${e.name}`}
                    />
                  </div>
                </div>
                <span className="item-card-meta block break-words text-muted-foreground">
                  {[e.title, e.payType === "hourly" ? "Hourly" : "Salary", bank?.nickname, e.email]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <div className="item-card-footer mt-auto flex items-baseline justify-between gap-3 border-t border-border/50 pt-2">
                  <span className="inline-flex items-baseline gap-1">
                    <Money
                      amount={e.rate}
                      currency={data.settings.currency}
                      className="item-card-amount font-semibold tabular-nums"
                    />
                    <span className="item-card-meta text-muted-foreground">
                      {e.payType === "hourly" ? "/ hr" : "/ mo"}
                    </span>
                  </span>
                  <div onClick={stopOpen} onDoubleClick={stopOpen} onPointerDown={stopOpen}>
                    {phone ? (
                      <Button
                        size="row"
                        variant="outline"
                        disabled={!e.active}
                        onClick={() => openPay(e)}
                      >
                        Pay
                      </Button>
                    ) : (
                      <RowActions
                        primary={
                          <Button
                            size="row"
                            variant="outline"
                            disabled={!e.active}
                            onClick={() => openPay(e)}
                          >
                            Pay
                          </Button>
                        }
                        primaryAsItem={
                          e.active ? { label: "Pay", onSelect: () => openPay(e) } : undefined
                        }
                        items={[
                          { label: "Edit", onSelect: () => openEdit(e) },
                          { label: "Delete", onSelect: () => setDropId(e.id), danger: true },
                        ]}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          }}
        </CardGrid>
      ) : (
        (() => {
          const visibleEmpKeys = (Object.keys(EMP_COLS) as Array<keyof typeof EMP_COLS>).filter(
            (id) => vis.on[id] !== false,
          );
          const empColSpan = Math.max(1, visibleEmpKeys.length);
          return (
            <ListCard ref={pointer.bindContainer(gridRef)} tabIndex={0} className="outline-none">
              <table
                ref={cols.tableRef}
                className="text-sm"
                style={listTableStyle(visibleTableWidth(cols.widths, vis.on))}
              >
                <colgroup>
                  {visibleEmpKeys.map((id) => (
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
                    {vis.on.name !== false ? (
                      <SortHeader
                        label="Name"
                        column="name"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.name}
                        onWidth={(n) => cols.setWidth("name", n)}
                        onFit={() => fit("name", "Name")}
                        align={colAligns.aligns.name ?? "left"}
                        onAlign={(a) => colAligns.setAlign("name", a)}
                        fill
                      />
                    ) : null}
                    {vis.on.title !== false ? (
                      <SortHeader
                        label="Title"
                        column="title"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.title}
                        onWidth={(n) => cols.setWidth("title", n)}
                        onFit={() => fit("title", "Title")}
                        align={colAligns.aligns.title ?? "center"}
                        onAlign={(a) => colAligns.setAlign("title", a)}
                        fill={vis.on.name === false}
                      />
                    ) : null}
                    {vis.on.rate !== false ? (
                      <SortHeader
                        label="Pay"
                        column="rate"
                        sortKey={sort.key}
                        dir={sort.dir}
                        onToggle={sort.toggle}
                        width={cols.widths.rate}
                        onWidth={(n) => cols.setWidth("rate", n)}
                        onFit={() => fit("rate", "Pay")}
                        align={colAligns.aligns.rate ?? "right"}
                        onAlign={(a) => colAligns.setAlign("rate", a)}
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
                        colSpan={empColSpan}
                        className="px-4 py-10 text-center text-muted-foreground"
                      >
                        {(data.employees ?? []).length === 0
                          ? "No employees yet. Add someone to start payroll checks."
                          : "No employees match this search or filter."}
                      </td>
                    </tr>
                  ) : (
                    <>
                      <VirtPad height={listVirt.padTop} colSpan={empColSpan} />
                      {listVirt.items.map((v) => {
                        const e = sort.sorted[v.index];
                        if (!e) return null;
                        const bank = e.bankId ? idx.banksById.get(e.bankId) : undefined;
                        return (
                          <tr
                            key={e.id}
                            className="border-b border-border/70"
                            data-focused={pointer.activeId === e.id ? "true" : undefined}
                            data-row-id={e.id}
                            aria-current={pointer.activeId === e.id ? "true" : undefined}
                            title="Double-tap, double-click, or press Enter to open"
                            onClick={() => pointer.setActiveId(e.id)}
                            onDoubleClick={() => openEdit(e)}
                            onContextMenu={(ev) => {
                              pointer.setActiveId(e.id);
                              employeeContextMenu(ev, e);
                            }}
                          >
                            {vis.on.name !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.name ?? "left"),
                                )}
                                data-col="name"
                                data-align={colAligns.aligns.name ?? "left"}
                              >
                                <button
                                  type="button"
                                  className="font-medium hover:underline"
                                  onClick={() => openEdit(e)}
                                >
                                  {e.name}
                                </button>
                                {e.email ? (
                                  <p
                                    className="max-w-full truncate text-xs text-muted-foreground"
                                    title={e.email}
                                  >
                                    {e.email}
                                  </p>
                                ) : null}
                              </td>
                            ) : null}
                            {vis.on.title !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3 text-muted-foreground",
                                  alignClass(colAligns.aligns.title ?? "center"),
                                )}
                                data-col="title"
                                data-align={colAligns.aligns.title ?? "center"}
                              >
                                {e.title || "—"}
                              </td>
                            ) : null}
                            {vis.on.rate !== false ? (
                              <td
                                className={cn(
                                  "px-4 py-3",
                                  alignClass(colAligns.aligns.rate ?? "right"),
                                )}
                                data-col="rate"
                                data-align={colAligns.aligns.rate ?? "right"}
                              >
                                <Money amount={e.rate} currency={data.settings.currency} />
                                <span className="ml-1 text-xs text-muted-foreground">
                                  {e.payType === "hourly" ? "/ hr" : "/ mo"}
                                </span>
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
                                {bank?.nickname ?? "—"}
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
                                <Badge variant={e.active ? "default" : "voided"}>
                                  {e.active ? "Active" : "Inactive"}
                                </Badge>
                              </td>
                            ) : null}
                            {vis.on.actions !== false ? (
                              <td
                                className="col-actions"
                                data-col="actions"
                                onClick={stopOpen}
                                onDoubleClick={stopOpen}
                                onPointerDown={stopOpen}
                              >
                                <RowActions
                                  primary={
                                    <Button
                                      size="row"
                                      variant="outline"
                                      disabled={!e.active}
                                      onClick={() => openPay(e)}
                                    >
                                      Pay
                                    </Button>
                                  }
                                  primaryAsItem={
                                    e.active
                                      ? { label: "Pay", onSelect: () => openPay(e) }
                                      : undefined
                                  }
                                  items={[
                                    { label: "Edit", onSelect: () => openEdit(e) },
                                    {
                                      label: "Delete",
                                      onSelect: () => setDropId(e.id),
                                      danger: true,
                                    },
                                  ]}
                                />
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                      <VirtPad height={listVirt.padBottom} colSpan={empColSpan} />
                    </>
                  )}
                </tbody>
              </table>
            </ListCard>
          );
        })()
      )}
      <ListPrint
        title="Employees"
        visible={vis.on}
        columns={[
          { key: "name", label: "Name" },
          { key: "title", label: "Title" },
          { key: "rate", label: "Pay", align: "right" },
          { key: "bank", label: "Bank" },
          { key: "status", label: "Status" },
        ]}
        rows={() =>
          sort.sorted.map((e) => ({
            name: e.name,
            title: e.title || "—",
            rate: `${formatMoney(e.rate, data.settings.currency)} ${e.payType === "hourly" ? "/ hr" : "/ mo"}`,
            bank: (e.bankId ? idx.banksById.get(e.bankId)?.nickname : undefined) ?? "—",
            status: e.active ? "Active" : "Inactive",
          }))
        }
      />

      <Dialog open={dialogOpen} onOpenChange={(on) => (!on ? closeDialog() : undefined)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? editing.name : "New employee"}</DialogTitle>
            <DialogDescription>
              Roster details for paychecks. Hourly rate is per hour; salary is monthly.
              {regime !== "none"
                ? ` Statutory deductions (${REGIME_LABEL[regime]}) can be toggled individually per employee.`
                : " Turn on a payroll module in Options → Tax & payroll modules for statutory withholdings."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Title">
              <Input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>
            <Field label="Phone">
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </Field>
            <Field label="Pay type">
              <Select
                value={form.payType}
                onValueChange={(v) => setForm({ ...form, payType: v as PayType })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="salary">Salary</SelectItem>
                  <SelectItem value="hourly">Hourly</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={form.payType === "hourly" ? "Hourly rate" : "Monthly salary"}>
              <Input
                inputMode="decimal"
                value={form.rate}
                onChange={(e) => setForm({ ...form, rate: e.target.value })}
              />
            </Field>
            <Field label="Default pay bank">
              <BankCombo
                valueId={form.bankId}
                onChoose={(id) => setForm({ ...form, bankId: id })}
                label="Default pay bank"
                placeholder="Type a bank"
              />
            </Field>
            <Field label="Hire date">
              <DateInput
                value={form.hireDate}
                onChange={(iso) => setForm({ ...form, hireDate: iso })}
              />
            </Field>
            <Field label="Pay period">
              <Select
                value={form.payPeriod}
                onValueChange={(v) => setForm({ ...form, payPeriod: v as PayPeriod })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="biweekly">Every two weeks</SelectItem>
                  <SelectItem value="semimonthly">Twice a month</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Notes">
              <Input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </Field>
            <Field label="Status">
              <Select
                value={form.active ? "active" : "inactive"}
                onValueChange={(v) => setForm({ ...form, active: v === "active" })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {regime !== "none" ? (
              <div className="sm:col-span-2">
                <StatutoryToggleGroup
                  regime={regime}
                  value={form.statutoryItems}
                  onChange={(statutoryItems) =>
                    setForm({
                      ...form,
                      statutoryItems,
                      statutory: hasAnyStatutoryForRegime(regime, statutoryItems),
                    })
                  }
                />
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog}>
              Cancel
            </Button>
            <Button onClick={saveEmployee}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(payId)} onOpenChange={(on) => (!on ? setPayId(null) : undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Post paycheck</DialogTitle>
            <DialogDescription>
              Writes a check from the selected bank. Hourly is hours × rate.
              {staffPayrollLumpCovers(data, payDate) ||
              (payingEmp && employeePayAlreadyPosted(data, payingEmp.id, payDate))
                ? " This pay period already has a posted paycheck — check this slip as an extra payment if intentional."
                : ""}
              {regime !== "none"
                ? ` ${REGIME_LABEL[regime]} computes enabled employee deductions and employer contributions for this period.`
                : " Generic net pay only — enable a payroll module in Options → Tax & payroll modules for statutory withholdings."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Field label="Date">
              <DateInput value={payDate} onChange={setPayDate} />
            </Field>
            <Field label="Bank">
              <BankCombo
                valueId={payBankId}
                onChoose={(id) => setPayBankId(id)}
                placeholder="Type a bank"
              />
            </Field>
            {payingEmp?.payType === "hourly" ? (
              <Field label="Hours">
                <Input
                  inputMode="decimal"
                  value={payHours}
                  onChange={(e) => {
                    const v = e.target.value;
                    setPayHours(v);
                    const h = Number(v);
                    if (!v.trim() || !Number.isFinite(h) || h <= 0) {
                      setPayAmount("");
                    } else if (payingEmp.rate) {
                      setPayAmount(String(Math.round(h * payingEmp.rate) / 100));
                    }
                  }}
                />
              </Field>
            ) : null}
            <Field label={payingEmp?.payType === "hourly" ? "Gross" : "Amount"}>
              <Input
                inputMode="decimal"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
            </Field>
            {regime !== "none" ? (
              <StatutoryToggleGroup
                regime={regime}
                value={payStatutoryItems}
                onChange={setPayStatutoryItems}
              />
            ) : null}
            <Field label="Other deduction">
              <Input
                inputMode="decimal"
                value={payWithholding}
                onChange={(e) => setPayWithholding(e.target.value)}
              />
            </Field>
            {payingEmp ? (
              <PayPreview
                emp={payingEmp}
                regime={regime}
                amount={payAmount}
                hours={payHours}
                extra={payWithholding}
                statutoryItems={payStatutoryItems}
                currency={data.settings.currency}
              />
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayId(null)}>
              Cancel
            </Button>
            <Button onClick={runPay}>Post paycheck</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pay all active</DialogTitle>
            <DialogDescription>
              {lumpThisRun
                ? `Period ${runDate.slice(0, 7)} already has a Staff payroll vendor lump. Pay all would double the cash. ${
                    regime !== "none"
                      ? `Use Reports → Payroll for ${REGIME_LABEL[regime]}.`
                      : payrollModuleActive
                        ? "See Reports → Payroll for statutory worksheets."
                        : "Use a single slip for extra payments."
                  } Hourly people still need a single slip with hours.`
                : paidThisRun
                  ? `Period ${runDate.slice(0, 7)} already has paychecks for salaried staff. Pay all would post them again. A single slip is only for an extra payment. Hourly people still need hours.`
                  : "Posts a period paycheck for each active salaried employee (weekly is 12/52 of monthly, twice a month is half). Hourly people need hours on a single slip."}
              {regime !== "none"
                ? ` Statutory settings (${REGIME_LABEL[regime]}) are taken from each employee.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Field label="Date">
              <DateInput value={runDate} onChange={setRunDate} />
            </Field>
            <Field label="Bank">
              <BankCombo
                valueId={runBankId}
                onChoose={(id) => setRunBankId(id)}
                placeholder="Type a bank"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunOpen(false)}>
              Cancel
            </Button>
            <Button onClick={runPayAll} disabled={runBlocked}>
              {lumpThisRun
                ? "Lump already posted"
                : paidThisRun
                  ? `Already paid (${runDate.slice(0, 7)})`
                  : "Post pay run"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDelete
        open={Boolean(dropId)}
        title={
          dropId && data.checks.some((c) => c.employeeId === dropId)
            ? "Cannot delete employee with paychecks"
            : "Delete this employee?"
        }
        body={
          dropId && data.checks.some((c) => c.employeeId === dropId)
            ? "Posted paychecks in the register still reference this employee. Deletion is blocked while paychecks exist — mark them Inactive in Edit instead so payroll history stays intact."
            : "Removes this employee from the roster."
        }
        confirmLabel="Delete"
        onClose={() => setDropId(null)}
        onConfirm={() => {
          if (dropId) {
            try {
              removeEmployee(dropId);
              toast.success("Employee deleted.");
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not delete.");
            }
          }
          setDropId(null);
        }}
      />
    </AppShell>
  );
}

function StatutoryToggleGroup({
  regime,
  value,
  onChange,
}: {
  regime: Exclude<PayrollRegime, "none">;
  value: StatutoryToggles;
  onChange: (next: StatutoryToggles) => void;
}) {
  const fields = STATUTORY_FIELDS_BY_REGIME[regime];
  const allOn = fields.every((f) => value[f.key]);
  const allOff = fields.every((f) => !value[f.key]);
  function setAll(on: boolean) {
    const patch: Partial<StatutoryToggles> = {};
    for (const f of fields) patch[f.key] = on;
    onChange({ ...value, ...patch });
  }
  return (
    <div className="rounded-xl border border-border px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{REGIME_LABEL[regime]}</span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={allOn}
            onClick={() => setAll(true)}
          >
            All on
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={allOff}
            onClick={() => setAll(false)}
          >
            All off
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {fields.map((f) => (
          <label
            key={f.key}
            className="flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5 text-sm"
          >
            <span className="text-foreground">{f.label}</span>
            <Switch
              aria-label={f.label}
              checked={Boolean(value[f.key])}
              onCheckedChange={(checked) => onChange({ ...value, [f.key]: checked })}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function PayPreview({
  emp,
  regime,
  amount,
  hours,
  extra,
  statutoryItems,
  currency,
}: {
  emp: Employee;
  regime: PayrollRegime;
  amount: string;
  hours: string;
  extra: string;
  statutoryItems: StatutoryToggles;
  currency: string;
}) {
  const h = Number(hours);
  const explicit = parseAmountToCents(amount);
  const gross =
    explicit > 0
      ? explicit
      : emp.payType === "hourly" && Number.isFinite(h) && h > 0
        ? Math.round(h * emp.rate)
        : 0;
  const parts = computeCompanyPayroll({
    regime,
    gross,
    period: emp.payPeriod ?? "monthly",
    toggles: statutoryItems,
    extra: parseAmountToCents(extra),
  });
  const row = (label: string, cents: number) =>
    cents ? (
      <div className="flex justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums">{formatMoney(cents, currency)}</span>
      </div>
    ) : null;
  return (
    <div className="rounded-xl border border-border px-3 py-2.5">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        This paycheck
      </p>
      {row("Gross", gross)}
      {parts.previewRows.map((r) => (
        <div key={r.label} className="flex justify-between gap-3 text-sm">
          <span className="text-muted-foreground">{r.label}</span>
          <span className="tabular-nums">{formatMoney(r.amount, currency)}</span>
        </div>
      ))}
      {row("Other", parts.extra)}
      <div className="mt-2 flex justify-between gap-3 text-sm font-medium">
        <span>Net</span>
        <span className="tabular-nums">{formatMoney(parts.net, currency)}</span>
      </div>
      {row("Employer contributions", parts.employerCost)}
    </div>
  );
}
