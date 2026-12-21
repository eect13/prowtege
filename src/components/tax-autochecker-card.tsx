import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TaxDisclaimer } from "@/components/tax-disclaimer";
import { formatDate, todayIso } from "@/lib/finance/format";
import {
  auditTaxFormulas,
  checkRemoteTaxScheduleUpdates,
  TAX_MANIFEST_BUNDLE_VERSION,
  type RemoteTaxCheckResult,
  type TaxFormulaCheckResult,
} from "@/lib/finance/tax/registry";
import { activePayrollRegime } from "@/lib/finance/tax/statutory-payroll";
import type { FinanceData } from "@/lib/finance/types";
import { cn } from "@/lib/utils";

function statusBadge(result: TaxFormulaCheckResult) {
  if (result.status === "error") {
    return (
      <Badge variant="bounced">
        <XCircle className="size-3" />
        Check failed
      </Badge>
    );
  }
  if (result.status === "outdated") {
    return (
      <Badge variant="pending">
        <AlertTriangle className="size-3" />
        Outdated
      </Badge>
    );
  }
  if (result.status === "expiring") {
    return (
      <Badge variant="pending">
        <AlertTriangle className="size-3" />
        Ends soon
      </Badge>
    );
  }
  return (
    <Badge variant="cleared">
      <CheckCircle2 className="size-3" />
      Verified
    </Badge>
  );
}

export function TaxAutocheckerCard({
  data,
  asOf = todayIso(),
}: {
  data: FinanceData;
  asOf?: string;
}) {
  const report = useMemo(() => auditTaxFormulas(data, asOf), [data, asOf]);
  const [showAll, setShowAll] = useState(false);
  const [checking, setChecking] = useState(false);
  const [remote, setRemote] = useState<RemoteTaxCheckResult | null>(null);

  const visible = useMemo(
    () =>
      showAll || report.activeCount === 0 ? report.results : report.results.filter((r) => r.active),
    [report.results, report.activeCount, showAll],
  );

  const primaryRegime = activePayrollRegime(data.settings);

  async function onCheckUpdates() {
    if (checking) return;
    setChecking(true);
    try {
      const res = await checkRemoteTaxScheduleUpdates();
      setRemote(res);
    } finally {
      setChecking(false);
    }
  }

  const headerBadge =
    report.errorCount > 0 ? (
      <Badge variant="bounced">
        {report.errorCount} formula error{report.errorCount === 1 ? "" : "s"}
      </Badge>
    ) : report.outdatedCount > 0 ? (
      <Badge variant="pending">
        {report.outdatedCount} schedule{report.outdatedCount === 1 ? "" : "s"} outdated
      </Badge>
    ) : report.expiringCount > 0 ? (
      <Badge variant="pending">Verified · {report.expiringCount} ending soon</Badge>
    ) : (
      <Badge variant="cleared">Formulas verified ({TAX_MANIFEST_BUNDLE_VERSION})</Badge>
    );

  return (
    <Card className="gap-3 rounded-2xl border border-border/70 bg-card/90 p-4 shadow-none sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-emerald-500" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">Tax formula autochecker</h3>
            {headerBadge}
          </div>
          <p className="text-xs text-muted-foreground">
            Runs offline math &amp; effective-year checks on every statutory engine. As of{" "}
            {formatDate(report.asOf)}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-9"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? "Active only" : `All ${report.results.length} regimes`}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-9"
            disabled={checking}
            onClick={() => void onCheckUpdates()}
          >
            <RefreshCw className={cn("size-3.5", checking && "animate-spin")} />
            {checking ? "Checking…" : "Check for updates"}
          </Button>
        </div>
      </div>

      {remote ? (
        <div
          role="status"
          className={cn(
            "rounded-xl border px-3 py-2 text-xs",
            remote.status === "update-available"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              : remote.status === "up-to-date"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-border/70 bg-muted/40 text-muted-foreground",
          )}
        >
          {remote.message}
        </div>
      ) : null}

      <div className="space-y-2">
        {visible.map((item) => (
          <div
            key={item.schedule.id}
            className="flex flex-col gap-2 rounded-xl border border-border/60 bg-background/50 p-3 sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">{item.schedule.name}</span>
                <Badge variant="default" className="text-[0.68rem]">
                  {item.schedule.taxYear}
                </Badge>
                {item.active ? (
                  <Badge variant="internal" className="text-[0.68rem]">
                    Active
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">{item.detail}</p>
              <p className="text-[0.72rem] text-muted-foreground/90">{item.schedule.summary}</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
              {statusBadge(item)}
              <a
                href={item.schedule.officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                {item.schedule.authority}
                <ExternalLink className="size-3" />
              </a>
            </div>
          </div>
        ))}
      </div>

      <TaxDisclaimer regime={primaryRegime} />
    </Card>
  );
}
