import { createFileRoute } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { useColVisible } from "@/components/column-chips";
import { CsvButton } from "@/components/export-menu";
import { ListPrint } from "@/components/list-print";
import { VendorCenter } from "@/components/party-center";
import { requestPrint } from "@/components/print-preview";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Money } from "@/components/money";
import { vendorRows } from "@/lib/finance/export";
import { formatMoney } from "@/lib/finance/format";
import { vendorOpenBalance } from "@/lib/finance/ledger";
import { vendorTotalSpend } from "@/lib/finance/party-history";
import { isEmployeeShadowVendor } from "@/lib/finance/types";
import { useFinanceData } from "@/lib/finance/store";
import { useReportViewCount } from "@/components/status-bar";

export const Route = createFileRoute("/vendors")({ component: VendorsPage });

const DIR_VIS = ["name", "contact", "email", "phone", "balance", "total"] as const;

function VendorsPage() {
  const data = useFinanceData();
  const vis = useColVisible("prowtege-vendor-dir-vis-v2", DIR_VIS);
  const [visibleIds, setVisibleIds] = useState<string[] | null>(null);
  const realVendors = useMemo(
    () => data.vendors.filter((v) => !isEmployeeShadowVendor(v)),
    [data.vendors],
  );
  const totalOpen = realVendors.reduce((sum, v) => sum + vendorOpenBalance(data, v.id), 0);
  const totalSpend = realVendors.reduce((sum, v) => sum + vendorTotalSpend(data, v.id), 0);
  const displayedVendors = useMemo(() => {
    if (!visibleIds) {
      return [...realVendors].sort((a, b) =>
        a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
      );
    }
    const byId = new Map(realVendors.map((v) => [v.id, v]));
    return visibleIds
      .map((id) => byId.get(id))
      .filter((v): v is NonNullable<typeof v> => Boolean(v));
  }, [realVendors, visibleIds]);
  const csvVisible = useMemo(
    () => ({
      ...vis.on,
      "Open balance": vis.on.balance !== false,
      "Total spend": vis.on.total !== false,
    }),
    [vis.on],
  );
  useReportViewCount("vendors", displayedVendors.length);

  return (
    <AppShell
      title="Vendors"
      description="Pick a vendor to view transactions, edit details, or filter Balance inside Filters."
      wide
      actions={
        <>
          <CsvButton
            filename="vendors.csv"
            rows={() => vendorRows(data, { list: displayedVendors, preserveOrder: true })}
            visible={csvVisible}
          />
          <Button variant="outline" onClick={requestPrint}>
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
            <p className="eyebrow">Total spend</p>
            <Money amount={totalSpend} currency={data.settings.currency} className="stat-value" />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="eyebrow">Vendors</p>
            <p className="stat-value">{realVendors.length}</p>
          </CardContent>
        </Card>
      </section>
      <div className="min-w-0">
        <VendorCenter onVisibleIdsChange={setVisibleIds} />
      </div>
      <ListPrint
        title="Vendors"
        visible={vis.on}
        columns={[
          { key: "name", label: "Name" },
          { key: "contact", label: "Contact" },
          { key: "email", label: "Email" },
          { key: "phone", label: "Phone" },
          { key: "balance", label: "Open", align: "right" },
          { key: "total", label: "Total spend", align: "right" },
        ]}
        rows={() =>
          displayedVendors.map((v) => ({
            name: v.name,
            contact: v.contact,
            email: v.email,
            phone: v.phone,
            balance: formatMoney(vendorOpenBalance(data, v.id), data.settings.currency),
            total: formatMoney(vendorTotalSpend(data, v.id), data.settings.currency),
          }))
        }
      />
    </AppShell>
  );
}
