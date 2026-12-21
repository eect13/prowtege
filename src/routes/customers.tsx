import { createFileRoute } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { useColVisible } from "@/components/column-chips";
import { CsvButton } from "@/components/export-menu";
import { ListPrint } from "@/components/list-print";
import { CustomerCenter } from "@/components/party-center";
import { requestPrint } from "@/components/print-preview";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Money } from "@/components/money";
import { customerRows } from "@/lib/finance/export";
import { formatMoney } from "@/lib/finance/format";
import { customerOpenBalance } from "@/lib/finance/ledger";
import { customerTotalSales } from "@/lib/finance/party-history";
import { useFinanceData } from "@/lib/finance/store";
import { useReportViewCount } from "@/components/status-bar";

export const Route = createFileRoute("/customers")({ component: CustomersPage });

const DIR_VIS = ["name", "contact", "email", "phone", "balance", "total"] as const;

function CustomersPage() {
  const data = useFinanceData();
  const vis = useColVisible("prowtege-customer-dir-vis-v2", DIR_VIS);
  const [visibleIds, setVisibleIds] = useState<string[] | null>(null);
  const [printTarget, setPrintTarget] = useState<"list" | "statement">("list");
  const totalOpen = data.customers.reduce((sum, c) => sum + customerOpenBalance(data, c.id), 0);
  const totalSales = data.customers.reduce((sum, c) => sum + customerTotalSales(data, c.id), 0);
  const displayedCustomers = useMemo(() => {
    if (!visibleIds) {
      return [...data.customers].sort((a, b) =>
        a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
      );
    }
    const byId = new Map(data.customers.map((c) => [c.id, c]));
    return visibleIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [data.customers, visibleIds]);
  const csvVisible = useMemo(
    () => ({
      ...vis.on,
      "Open balance": vis.on.balance !== false,
      "Total sales": vis.on.total !== false,
    }),
    [vis.on],
  );
  useReportViewCount("customers", displayedCustomers.length);

  return (
    <AppShell
      title="Customers"
      description="Pick a customer to view transactions, edit details, or filter Balance inside Filters."
      wide
      actions={
        <>
          <CsvButton
            filename="customers.csv"
            rows={() => customerRows(data, { list: displayedCustomers, preserveOrder: true })}
            visible={csvVisible}
          />
          <Button
            variant="outline"
            onClick={() => {
              setPrintTarget("list");
              requestPrint();
            }}
          >
            <Printer />
            Print
          </Button>
        </>
      }
    >
      <section className="stat-grid stat-grid-3 mb-4">
        <Card>
          <CardContent>
            <p className="eyebrow">Total open</p>
            <Money amount={totalOpen} currency={data.settings.currency} className="stat-value" />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="eyebrow">Total sales</p>
            <Money amount={totalSales} currency={data.settings.currency} className="stat-value" />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="eyebrow">Customers</p>
            <p className="stat-value">{data.customers.length}</p>
          </CardContent>
        </Card>
      </section>
      <div className="min-w-0">
        <CustomerCenter
          onVisibleIdsChange={setVisibleIds}
          statementActive={printTarget === "statement"}
          onPrintStatement={() => {
            setPrintTarget("statement");
            requestPrint();
          }}
        />
      </div>
      {printTarget === "list" ? (
        <ListPrint
          title="Customers"
          visible={vis.on}
          columns={[
            { key: "name", label: "Name" },
            { key: "contact", label: "Contact" },
            { key: "email", label: "Email" },
            { key: "phone", label: "Phone" },
            { key: "balance", label: "Open", align: "right" },
            { key: "total", label: "Total sales", align: "right" },
          ]}
          rows={() =>
            displayedCustomers.map((c) => ({
              name: c.name,
              contact: c.contact,
              email: c.email,
              phone: c.phone,
              balance: formatMoney(customerOpenBalance(data, c.id), data.settings.currency),
              total: formatMoney(customerTotalSales(data, c.id), data.settings.currency),
            }))
          }
        />
      ) : null}
    </AppShell>
  );
}
