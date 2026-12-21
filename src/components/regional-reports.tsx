import { useMemo, useState } from "react";
import { CsvButton } from "@/components/export-menu";
import { Money } from "@/components/money";
import { SmartDataTable } from "@/components/smart-data-table";
import { auBasCsvRows, auBasSummary, AU_BOOKS_DISCLAIMER } from "@/lib/finance/tax/au-bas";
import {
  fxDocumentCsvRows,
  fxDocumentRows,
  fxRateCsvRows,
  FX_BOOKS_DISCLAIMER,
} from "@/lib/finance/fx";
import {
  genericVatCsvRows,
  genericVatMonthlyCsvRows,
  vatWorkbook,
  VAT_BOOKS_DISCLAIMER,
} from "@/lib/finance/tax/generic-vat";
import { sgCpfCsvRows, sgCpfRows, SG_BOOKS_DISCLAIMER } from "@/lib/finance/tax/sg-cpf";
import { ukPayeCsvRows, ukPayeRows, UK_BOOKS_DISCLAIMER } from "@/lib/finance/tax/uk-paye";
import {
  usW2CsvRows,
  usWithholdingSummary,
  US_BOOKS_DISCLAIMER,
} from "@/lib/finance/tax/us-payroll";
import type { AllRegionalModules } from "@/lib/finance/types";
import { useFinanceData } from "@/lib/finance/store";

export function RegionalPayrollSections({
  asOf,
  year,
  currency,
  mods,
}: {
  asOf: string;
  year: number;
  currency: string;
  mods: AllRegionalModules;
}) {
  const data = useFinanceData();
  const us = useMemo(
    () => (mods.usPayroll ? usWithholdingSummary(data, year, asOf) : null),
    [mods.usPayroll, data, year, asOf],
  );
  const sg = useMemo(
    () => (mods.sgCpf ? sgCpfRows(data, year, asOf) : []),
    [mods.sgCpf, data, year, asOf],
  );
  const au = useMemo(
    () => (mods.auBas ? auBasSummary(data, year, asOf) : null),
    [mods.auBas, data, year, asOf],
  );
  const uk = useMemo(
    () => (mods.ukPaye ? ukPayeRows(data, year, asOf) : []),
    [mods.ukPaye, data, year, asOf],
  );

  const auItems = useMemo(() => {
    if (!au) return [];
    return [
      { id: "gst-sales", item: "GST on sales (1A / 2200)", amount: au.gstOnSales, signed: false },
      {
        id: "gst-purch",
        item: "GST on purchases (1B / 1300)",
        amount: au.gstOnPurchases,
        signed: false,
      },
      { id: "gst-net", item: "Net GST (1A − 1B)", amount: au.netGst, signed: true },
      {
        id: "wages",
        item: "Gross wages basis (W1, annualized)",
        amount: au.grossWagesAnnual,
        signed: false,
      },
      {
        id: "payg",
        item: "PAYG withheld + Medicare est. (W2, annualized)",
        amount: au.paygEstimate,
        signed: false,
      },
      {
        id: "super",
        item: "Superannuation Guarantee (12%, annualized)",
        amount: au.superEstimate,
        signed: false,
      },
      {
        id: "posted-wht",
        item: "Posted other withholdings (2210)",
        amount: au.postedWithholdings,
        signed: false,
      },
      {
        id: "remit",
        item: "Posted BAS remittance (net GST + 2210)",
        amount: au.remittance,
        signed: true,
      },
    ];
  }, [au]);

  return (
    <div className="space-y-6">
      {mods.usPayroll && us ? (
        <SmartDataTable
          storageKey="prowtege-reports-us-w2"
          title={`US FIT + FICA · W-2 style · ${year}`}
          note={`IRS 2026 Single-filer FIT ($16,100 std. deduction), SS 6.2% (wage base $184,500), Medicare 1.45%. ${US_BOOKS_DISCLAIMER}`}
          actions={
            <CsvButton
              filename={`us-w2-estimate-${year}.csv`}
              rows={() => usW2CsvRows(data, year, asOf)}
              label="Export US W-2 estimate"
            />
          }
          rows={us.rows}
          rowKey={(r) => r.employeeId}
          defaultSortKey="name"
          searchPlaceholder="Search US employee…"
          searchText={(r) => r.name}
          empty="No active employees."
          columns={[
            {
              id: "name",
              label: "Employee",
              defaultWidth: 200,
              fill: true,
              sortValue: (r) => r.name,
              render: (r) => r.name,
            },
            {
              id: "wages",
              label: "Wages",
              defaultWidth: 140,
              sortValue: (r) => r.wages,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.wages} currency={currency} />,
            },
            {
              id: "fit",
              label: "FIT",
              defaultWidth: 130,
              sortValue: (r) => r.fit,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.fit} currency={currency} />,
            },
            {
              id: "ss",
              label: "SS",
              defaultWidth: 120,
              sortValue: (r) => r.ssEe,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.ssEe} currency={currency} />,
            },
            {
              id: "medicare",
              label: "Medicare",
              defaultWidth: 120,
              sortValue: (r) => r.medicareEe + r.additionalMedicare,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => (
                <Money amount={r.medicareEe + r.additionalMedicare} currency={currency} />
              ),
            },
          ]}
          renderCard={(r) => ({
            title: r.name,
            details: [
              { label: "FIT", value: <Money amount={r.fit} currency={currency} /> },
              { label: "SS", value: <Money amount={r.ssEe} currency={currency} /> },
              {
                label: "Medicare",
                value: <Money amount={r.medicareEe + r.additionalMedicare} currency={currency} />,
              },
            ],
            amountLabel: "Wages",
            amount: <Money amount={r.wages} currency={currency} />,
          })}
        />
      ) : null}

      {mods.sgCpf ? (
        <SmartDataTable
          storageKey="prowtege-reports-sg-cpf"
          title={`Singapore CPF · ${year}`}
          note={`2026 age ≤55 ordinary-wage stub: >S$750 EE 20% / ER 17%, S$500–S$750 graduated EE / ER 17%, OW ceiling S$8,000/mo. ${SG_BOOKS_DISCLAIMER}`}
          actions={
            <CsvButton
              filename={`sg-cpf-estimate-${year}.csv`}
              rows={() => sgCpfCsvRows(data, year, asOf)}
              label="Export CPF estimate"
            />
          }
          rows={sg}
          rowKey={(r) => r.employeeId}
          defaultSortKey="name"
          searchPlaceholder="Search SG employee…"
          searchText={(r) => r.name}
          empty="No active employees."
          columns={[
            {
              id: "name",
              label: "Employee",
              defaultWidth: 200,
              fill: true,
              sortValue: (r) => r.name,
              render: (r) => r.name,
            },
            {
              id: "ow",
              label: "OW",
              defaultWidth: 130,
              sortValue: (r) => r.ordinaryWage,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.ordinaryWage} currency={currency} />,
            },
            {
              id: "ee",
              label: "Employee",
              defaultWidth: 130,
              sortValue: (r) => r.ee,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.ee} currency={currency} />,
            },
            {
              id: "er",
              label: "Employer",
              defaultWidth: 130,
              sortValue: (r) => r.er,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.er} currency={currency} />,
            },
            {
              id: "total",
              label: "Total",
              defaultWidth: 130,
              sortValue: (r) => r.total,
              cellClassName: "tabular-nums whitespace-nowrap font-medium",
              render: (r) => <Money amount={r.total} currency={currency} />,
            },
          ]}
          renderCard={(r) => ({
            title: r.name,
            details: [
              { label: "OW", value: <Money amount={r.ordinaryWage} currency={currency} /> },
              { label: "Employee", value: <Money amount={r.ee} currency={currency} /> },
              { label: "Employer", value: <Money amount={r.er} currency={currency} /> },
            ],
            amountLabel: "Total CPF",
            amount: <Money amount={r.total} currency={currency} />,
          })}
        />
      ) : null}

      {mods.auBas && au ? (
        <SmartDataTable
          storageKey="prowtege-reports-au-bas"
          title={`Australia PAYG / BAS · ${year}`}
          note={`2026–27 ATO rates: 15% second bracket, Medicare levy 2% (exempt ≤A$28,011), 12% Super Guarantee (capped A$270,830/yr). ${AU_BOOKS_DISCLAIMER}`}
          actions={
            <CsvButton
              filename={`au-bas-payg-${year}.csv`}
              rows={() => auBasCsvRows(data, year, asOf)}
              label="Export BAS / PAYG"
            />
          }
          rows={auItems}
          rowKey={(r) => r.id}
          defaultSortKey="item"
          searchPlaceholder="Search BAS line…"
          searchText={(r) => r.item}
          columns={[
            {
              id: "item",
              label: "Item",
              defaultWidth: 280,
              fill: true,
              sortValue: (r) => r.item,
              render: (r) => (
                <span className={r.id === "remit" ? "font-medium" : undefined}>{r.item}</span>
              ),
            },
            {
              id: "amount",
              label: "Amount",
              defaultWidth: 160,
              sortValue: (r) => r.amount,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => (
                <span className={r.id === "remit" ? "font-medium" : undefined}>
                  <Money amount={r.amount} currency={currency} signed={r.signed} />
                </span>
              ),
            },
          ]}
          renderCard={(r) => ({
            title: r.item,
            amountLabel: "Amount",
            amount: <Money amount={r.amount} currency={currency} signed={r.signed} />,
          })}
        />
      ) : null}

      {mods.ukPaye ? (
        <SmartDataTable
          storageKey="prowtege-reports-uk-paye"
          title={`UK PAYE + NI · ${year}`}
          note={`Personal allowance £12,570 (tapered above £100k), basic 20% / higher 40% / additional 45%. Class 1 NI employee 8% then 2%; employer 15% above £5,000 ST. ${UK_BOOKS_DISCLAIMER}`}
          actions={
            <CsvButton
              filename={`uk-paye-ni-${year}.csv`}
              rows={() => ukPayeCsvRows(data, year, asOf)}
              label="Export PAYE + NI"
            />
          }
          rows={uk}
          rowKey={(r) => r.employeeId}
          defaultSortKey="name"
          searchPlaceholder="Search UK employee…"
          searchText={(r) => r.name}
          empty="No active employees."
          columns={[
            {
              id: "name",
              label: "Employee",
              defaultWidth: 200,
              fill: true,
              sortValue: (r) => r.name,
              render: (r) => r.name,
            },
            {
              id: "annual",
              label: "Annualized",
              defaultWidth: 140,
              sortValue: (r) => r.annual,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.annual} currency={currency} />,
            },
            {
              id: "paye",
              label: "PAYE",
              defaultWidth: 130,
              sortValue: (r) => r.paye,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.paye} currency={currency} />,
            },
            {
              id: "niEe",
              label: "NI EE",
              defaultWidth: 120,
              sortValue: (r) => r.niEe,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.niEe} currency={currency} />,
            },
            {
              id: "niEr",
              label: "NI ER",
              defaultWidth: 120,
              sortValue: (r) => r.niEr,
              cellClassName: "tabular-nums whitespace-nowrap",
              render: (r) => <Money amount={r.niEr} currency={currency} />,
            },
          ]}
          renderCard={(r) => ({
            title: r.name,
            details: [
              { label: "PAYE", value: <Money amount={r.paye} currency={currency} /> },
              { label: "NI EE", value: <Money amount={r.niEe} currency={currency} /> },
              { label: "NI ER", value: <Money amount={r.niEr} currency={currency} /> },
            ],
            amountLabel: "Annualized",
            amount: <Money amount={r.annual} currency={currency} />,
          })}
        />
      ) : null}
    </div>
  );
}

export function GenericVatWorkbook({ asOf, currency }: { asOf: string; currency: string }) {
  const data = useFinanceData();
  const w = useMemo(() => vatWorkbook(data, asOf), [data, asOf]);
  return (
    <SmartDataTable
      storageKey="prowtege-reports-generic-vat"
      title="VAT / GST workbook"
      note={`Default rate ${w.rate}%${w.taxEnabled ? "" : " (sales tax is off — rate is a placeholder)"}. Monthly buckets from 2200 / 1300 journals. ${VAT_BOOKS_DISCLAIMER}`}
      actions={
        <>
          <CsvButton
            filename={`vat-gst-workbook-${asOf}.csv`}
            rows={() => genericVatCsvRows(data, asOf)}
            label="Export VAT/GST workbook"
          />
          <CsvButton
            filename={`vat-gst-monthly-${asOf}.csv`}
            rows={() => genericVatMonthlyCsvRows(data, asOf)}
            label="Export monthly VAT/GST"
          />
        </>
      }
      rows={w.months}
      rowKey={(m) => m.period}
      defaultSortKey="period"
      defaultSortDir="desc"
      searchPlaceholder="Search month (YYYY-MM)…"
      searchText={(m) => m.period}
      empty="No VAT/GST journal activity through this date."
      columns={[
        {
          id: "period",
          label: "Period",
          defaultWidth: 120,
          sortValue: (m) => m.period,
          cellClassName: "tabular-nums",
          render: (m) => m.period,
        },
        {
          id: "output",
          label: "Output",
          defaultWidth: 150,
          sortValue: (m) => m.output,
          cellClassName: "tabular-nums whitespace-nowrap",
          render: (m) => <Money amount={m.output} currency={currency} />,
        },
        {
          id: "input",
          label: "Input",
          defaultWidth: 150,
          sortValue: (m) => m.input,
          cellClassName: "tabular-nums whitespace-nowrap",
          render: (m) => <Money amount={m.input} currency={currency} />,
        },
        {
          id: "net",
          label: "Net",
          defaultWidth: 150,
          fill: true,
          sortValue: (m) => m.net,
          cellClassName: "tabular-nums whitespace-nowrap font-medium",
          render: (m) => <Money amount={m.net} currency={currency} signed />,
        },
      ]}
      renderCard={(m) => ({
        title: m.period,
        details: [
          { label: "Output", value: <Money amount={m.output} currency={currency} /> },
          { label: "Input", value: <Money amount={m.input} currency={currency} /> },
        ],
        amountLabel: "Net",
        amount: <Money amount={m.net} currency={currency} signed />,
      })}
    />
  );
}

export function FxPanel({ asOf, currency }: { asOf: string; currency: string }) {
  const data = useFinanceData();
  const secondary = data.settings.secondaryCurrency || "";
  const docs = useMemo(() => fxDocumentRows(data, asOf), [data, asOf]);
  const rates = data.settings.fxRates ?? [];
  const [docKind, setDocKind] = useState<"all" | "Invoice" | "Bill">("all");
  const filteredDocs = useMemo(
    () => (docKind === "all" ? docs : docs.filter((d) => d.kind === docKind)),
    [docs, docKind],
  );
  const shownDocs = filteredDocs.slice(0, 120);

  return (
    <div className="space-y-6">
      <SmartDataTable
        storageKey="prowtege-reports-fx-rates"
        title="FX rates"
        note={`Home ${currency || "—"} · secondary ${secondary || "—"}. ${FX_BOOKS_DISCLAIMER} Invoices stay in home currency (no per-document FX field).`}
        actions={
          <>
            <CsvButton
              filename={`fx-rates-${asOf}.csv`}
              rows={() => fxRateCsvRows(data)}
              label="Export FX rates"
            />
            <CsvButton
              filename={`fx-documents-${asOf}.csv`}
              rows={() => fxDocumentCsvRows(data, asOf)}
              label="Export converted docs"
            />
          </>
        }
        rows={rates}
        rowKey={(r, idx) => `${r.id || `${r.from}-${r.to}-${r.asOf}`}-${idx}`}
        defaultSortKey="asOf"
        defaultSortDir="desc"
        searchPlaceholder="Search currency pair…"
        searchText={(r) => `${r.from} ${r.to} ${r.asOf || ""}`}
        empty="No rates yet — add them under Options → Tax & payroll modules."
        columns={[
          {
            id: "from",
            label: "From",
            defaultWidth: 100,
            sortValue: (r) => r.from,
            render: (r) => r.from,
          },
          { id: "to", label: "To", defaultWidth: 100, sortValue: (r) => r.to, render: (r) => r.to },
          {
            id: "rate",
            label: "Rate",
            defaultWidth: 140,
            fill: true,
            sortValue: (r) => r.rate,
            cellClassName: "tabular-nums whitespace-nowrap font-medium",
            render: (r) => r.rate,
          },
          {
            id: "asOf",
            label: "As of",
            defaultWidth: 130,
            sortValue: (r) => r.asOf || "",
            cellClassName: "tabular-nums",
            render: (r) => r.asOf || "—",
          },
        ]}
        renderCard={(r) => ({
          title: `${r.from} → ${r.to}`,
          subtitle: r.asOf || "Latest",
          amountLabel: "Rate",
          amount: <span className="tabular-nums">{r.rate}</span>,
        })}
      />

      <SmartDataTable
        storageKey="prowtege-reports-fx-docs"
        title="Documents in secondary currency"
        note="Converted at the latest rate on or before the as-of date (or the document date)."
        rows={shownDocs}
        rowKey={(r, idx) => `${r.kind}-${r.number}-${r.date}-${idx}`}
        defaultSortKey="number"
        searchPlaceholder="Search party or document #…"
        searchText={(r) => `${r.kind} ${r.number} ${r.party}`}
        selects={[
          {
            label: "Document",
            value: docKind,
            options: [
              { value: "all", label: "All docs" },
              { value: "Invoice", label: "Invoices" },
              { value: "Bill", label: "Bills" },
            ],
            onChange: (v) => setDocKind(v as typeof docKind),
          },
        ]}
        onClearFilters={() => setDocKind("all")}
        empty="No documents through this date."
        columns={[
          {
            id: "kind",
            label: "Type",
            defaultWidth: 96,
            sortValue: (r) => r.kind,
            render: (r) => r.kind,
          },
          {
            id: "number",
            label: "No.",
            defaultWidth: 120,
            sortValue: (r) => r.number,
            cellClassName: "tabular-nums",
            render: (r) => r.number,
          },
          {
            id: "party",
            label: "Party",
            defaultWidth: 220,
            fill: true,
            sortValue: (r) => r.party,
            render: (r) => r.party,
          },
          {
            id: "home",
            label: "Home",
            defaultWidth: 140,
            sortValue: (r) => r.homeCents,
            cellClassName: "tabular-nums whitespace-nowrap",
            render: (r) => <Money amount={r.homeCents} currency={currency} />,
          },
          {
            id: "secondary",
            label: secondary || "Secondary",
            defaultWidth: 140,
            sortValue: (r) => r.secondaryCents,
            cellClassName: "tabular-nums whitespace-nowrap font-medium",
            render: (r) =>
              r.found ? (
                <Money amount={r.secondaryCents} currency={secondary} />
              ) : (
                <span className="text-muted-foreground">No rate</span>
              ),
          },
        ]}
        renderCard={(r) => ({
          title: r.party,
          subtitle: `${r.kind} ${r.number}`,
          details: [{ label: "Home", value: <Money amount={r.homeCents} currency={currency} /> }],
          amountLabel: secondary || "Converted",
          amount: r.found ? (
            <Money amount={r.secondaryCents} currency={secondary} />
          ) : (
            <span className="text-xs text-muted-foreground">No rate</span>
          ),
        })}
        footnote={
          filteredDocs.length > 120
            ? `Showing first 120 of ${filteredDocs.length} — export CSV for the full list.`
            : undefined
        }
      />
    </div>
  );
}
