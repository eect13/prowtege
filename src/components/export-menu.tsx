import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  bankRows,
  billRows,
  cashRegisterRows,
  checkRegisterRows,
  consumeLastAndroidSaveLocation,
  customerRows,
  employeeRows,
  exportCsvWithOutcome,
  invoiceRows,
  isMobileOrAndroid,
  ledgerRows,
  receiptRows,
  trialBalanceRows,
  vendorRows,
  visibleCsv,
} from "@/lib/finance/export";
import { useShallow } from "zustand/react/shallow";
import { todayIso } from "@/lib/finance/format";
import { vatBalances } from "@/lib/finance/ledger";
import { getActiveBooks, useFinanceStore } from "@/lib/finance/store";
import { withBusyStatus } from "@/lib/finance/persist-status";
import type { FinanceData, Settings } from "@/lib/finance/types";

function stamp() {
  return todayIso();
}

let exportInFlight = false;

async function saveCsv(
  filename: string,
  rowsOrBuild:
    | Array<Record<string, string | number>>
    | (() =>
        Array<Record<string, string | number>> | Promise<Array<Record<string, string | number>>>),
) {
  if (exportInFlight) return;
  exportInFlight = true;
  try {
    const outcome = await withBusyStatus(
      "Preparing CSV…",
      async (report) => {
        report(25, "Building rows…");
        const rows = typeof rowsOrBuild === "function" ? await rowsOrBuild() : rowsOrBuild;
        report(75, `Writing ${rows.length.toLocaleString()} rows…`);
        return await exportCsvWithOutcome(filename, rows);
      },
      { initialProgress: 10, yieldFirst: !isMobileOrAndroid() },
    );
    const androidLoc = consumeLastAndroidSaveLocation();
    if (outcome === "saved") {
      toast.success(androidLoc ? `Saved to ${androidLoc}.` : `Saved ${filename}.`);
    } else if (outcome === "shared") toast.success(`Shared ${filename}.`);
    else if (outcome === "downloaded") toast.success(`Downloaded ${filename}.`);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    toast.error(err instanceof Error ? err.message : "Could not export CSV.");
  } finally {
    exportInFlight = false;
  }
}

export type ExportCsvAction = {
  label: string;
  filename: string;
  rows: Array<Record<string, string | number>>;
};
export type ExportCsvSpec = {
  label: string;
  filename: string;
  build: (
    data: FinanceData,
  ) => Array<Record<string, string | number>> | Promise<Array<Record<string, string | number>>>;
};

export function exportCsvSpecs(
  settings: Pick<Settings, "taxEnabled" | "modulePhBirExports" | "modulePh13thMonth" | "modules">,
  day = stamp(),
  opts?: { hasVatBalance?: boolean },
): ExportCsvSpec[] {
  const asOf = todayIso();
  const year = Number(asOf.slice(0, 4)) || new Date().getFullYear();
  const yearStart = `${year}-01-01`;
  const vatVisible = Boolean(settings.taxEnabled) || Boolean(opts?.hasVatBalance);
  const specs: ExportCsvSpec[] = [
    { label: "General ledger CSV", filename: `ledger-${day}.csv`, build: (d) => ledgerRows(d) },
    {
      label: "Trial balance CSV",
      filename: `trial-balance-${day}.csv`,
      build: (d) => trialBalanceRows(d),
    },
    {
      label: "Bank register CSV",
      filename: `bank-register-${day}.csv`,
      build: (d) => cashRegisterRows(d),
    },
    {
      label: "Check register CSV",
      filename: `checks-${day}.csv`,
      build: (d) => checkRegisterRows(d),
    },
    { label: "Invoices CSV", filename: `invoices-${day}.csv`, build: (d) => invoiceRows(d) },
    { label: "Customers CSV", filename: `customers-${day}.csv`, build: (d) => customerRows(d) },
    { label: "Vendors CSV", filename: `vendors-${day}.csv`, build: (d) => vendorRows(d) },
    { label: "Employees CSV", filename: `employees-${day}.csv`, build: (d) => employeeRows(d) },
    { label: "Receipts CSV", filename: `receipts-${day}.csv`, build: (d) => receiptRows(d) },
    { label: "Bills CSV", filename: `bills-${day}.csv`, build: (d) => billRows(d) },
    { label: "Banks CSV", filename: `banks-${day}.csv`, build: (d) => bankRows(d) },
  ];
  if (settings.modulePhBirExports) {
    if (vatVisible) {
      specs.push({
        label: "VAT summary CSV",
        filename: `vat-summary-${day}.csv`,
        build: async (d) => (await import("@/lib/finance/tax/ph-bir")).vatSummaryRows(d, asOf),
      });
    }
    specs.push({
      label: "1601-C withholding CSV",
      filename: `1601c-withholding-${year}.csv`,
      build: async (d) =>
        (await import("@/lib/finance/tax/ph-bir")).withholding1601cRows(d, yearStart, asOf),
    });
  }
  if (settings.modulePh13thMonth) {
    specs.push({
      label: "13th month estimate CSV",
      filename: `13th-month-${year}.csv`,
      build: async (d) =>
        (await import("@/lib/finance/tax/ph-bir")).thirteenthMonthCsvRows(d, year, asOf),
    });
  }
  const m = settings.modules ?? {};
  if (m.usPayroll) {
    specs.push({
      label: "US W-2 style estimate CSV",
      filename: `us-w2-estimate-${year}.csv`,
      build: async (d) => (await import("@/lib/finance/tax/us-payroll")).usW2CsvRows(d, year, asOf),
    });
  }
  if (m.sgCpf) {
    specs.push({
      label: "Singapore CPF estimate CSV",
      filename: `sg-cpf-estimate-${year}.csv`,
      build: async (d) => (await import("@/lib/finance/tax/sg-cpf")).sgCpfCsvRows(d, year, asOf),
    });
  }
  if (m.genericVat && vatVisible) {
    specs.push({
      label: "VAT/GST workbook CSV",
      filename: `vat-gst-workbook-${day}.csv`,
      build: async (d) =>
        (await import("@/lib/finance/tax/generic-vat")).genericVatCsvRows(d, asOf),
    });
  }
  if (m.auBas) {
    specs.push({
      label: "Australia BAS / PAYG CSV",
      filename: `au-bas-payg-${year}.csv`,
      build: async (d) => (await import("@/lib/finance/tax/au-bas")).auBasCsvRows(d, year, asOf),
    });
  }
  if (m.ukPaye) {
    specs.push({
      label: "UK PAYE + NI estimate CSV",
      filename: `uk-paye-ni-${year}.csv`,
      build: async (d) => (await import("@/lib/finance/tax/uk-paye")).ukPayeCsvRows(d, year, asOf),
    });
  }
  if (m.multiCurrency) {
    specs.push({
      label: "FX rates CSV",
      filename: `fx-rates-${day}.csv`,
      build: async (d) => (await import("@/lib/finance/fx")).fxRateCsvRows(d),
    });
    specs.push({
      label: "FX converted documents CSV",
      filename: `fx-documents-${day}.csv`,
      build: async (d) => (await import("@/lib/finance/fx")).fxDocumentCsvRows(d, asOf),
    });
  }
  return specs;
}

function useExportModuleSettings(explicit?: FinanceData) {
  const fromStore = useFinanceStore(
    useShallow((s) => {
      const d = s.companies[s.activeCompanyId];
      const set = d?.settings;
      let hasVatBalance = false;
      if (d && !set?.taxEnabled) {
        const v = vatBalances(d);
        hasVatBalance = v.output !== 0 || v.input !== 0 || v.netPayable !== 0;
      }
      return {
        taxEnabled: set?.taxEnabled ?? false,
        modulePhBirExports: set?.modulePhBirExports ?? false,
        modulePh13thMonth: set?.modulePh13thMonth ?? false,
        modules: set?.modules,
        hasVatBalance,
      };
    }),
  );
  if (explicit) {
    const v = explicit.settings.taxEnabled ? null : vatBalances(explicit);
    return {
      ...explicit.settings,
      hasVatBalance: Boolean(v && (v.output !== 0 || v.input !== 0 || v.netPayable !== 0)),
    };
  }
  return fromStore;
}

export function ExportMenu({ data }: { data?: FinanceData }) {
  const settings = useExportModuleSettings(data);
  const actions = exportCsvSpecs(settings, stamp(), { hasVatBalance: settings.hasVatBalance });
  return (
    <DropdownMenu>
      <Tip label="Export spreadsheets (CSV)">
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className="lg:h-11 lg:w-auto lg:px-4"
            aria-label="Export"
          >
            <Download />
            <span className="hidden lg:inline">Export</span>
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Spreadsheets</DropdownMenuLabel>
        {actions.map((a) => (
          <DropdownMenuItem
            key={a.filename}
            onSelect={() => {
              void saveCsv(a.filename, () => a.build(data ?? getActiveBooks()));
            }}
          >
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Phone More: flat CSV list (avoids DropdownMenu-in-Dialog stacking). */
export function ExportMorePanel({ data, onDone }: { data?: FinanceData; onDone?: () => void }) {
  const settings = useExportModuleSettings(data);
  const actions = exportCsvSpecs(settings, stamp(), { hasVatBalance: settings.hasVatBalance });
  return (
    <div className="grid gap-1" role="group" aria-label="Export spreadsheets">
      <p className="px-3 pt-2 text-[0.65rem] font-medium uppercase tracking-wide text-muted-foreground">
        Export CSV
      </p>
      {actions.map((a) => (
        <button
          key={a.filename}
          type="button"
          className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm hover:bg-muted"
          onClick={async () => {
            await saveCsv(a.filename, () => a.build(data ?? getActiveBooks()));
            onDone?.();
          }}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

export function CsvButton({
  filename,
  rows,
  label = "CSV",
  visible,
}: {
  filename: string;
  rows:
    | Array<Record<string, string | number>>
    | (() =>
        Array<Record<string, string | number>> | Promise<Array<Record<string, string | number>>>);
  label?: string;
  visible?: Record<string, boolean>;
}) {
  return (
    <Button
      variant="outline"
      onClick={() =>
        saveCsv(filename, async () =>
          visibleCsv(typeof rows === "function" ? await rows() : rows, visible),
        )
      }
    >
      <Download />
      {label}
    </Button>
  );
}
