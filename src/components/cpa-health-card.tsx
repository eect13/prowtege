import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cpaHealthCheck } from "@/lib/finance/cpa-check";
import type { FinanceData } from "@/lib/finance/types";
import { cn } from "@/lib/utils";

export function CpaHealthCard({
  data,
  asOf,
  className,
}: {
  data: FinanceData;
  asOf: string;
  className?: string;
}) {
  const report = useMemo(() => cpaHealthCheck(data, asOf), [data, asOf]);
  const [open, setOpen] = useState(!report.ok || report.warnCount > 0);
  useEffect(() => {
    if (report.errorCount > 0) setOpen(true);
  }, [report.errorCount, asOf]);

  const badgeVariant =
    report.errorCount > 0 ? "overdue" : report.warnCount > 0 ? "partial" : "cleared";

  return (
    <Card
      className={cn(
        "no-print gap-0 rounded-2xl border border-border/80 bg-card/90 p-3 sm:p-4 shadow-none",
        className,
      )}
      aria-label="CPA Health Check"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShieldCheck
            className={cn(
              "size-4 shrink-0",
              report.errorCount > 0
                ? "text-destructive"
                : report.warnCount > 0
                  ? "text-warning"
                  : "text-credit",
            )}
          />
          <span className="text-sm font-semibold">CPA accuracy check</span>
          <Badge variant={badgeVariant} className="shrink-0 whitespace-nowrap">
            {report.errorCount > 0
              ? `${report.errorCount} ${report.errorCount === 1 ? "issue" : "issues"}`
              : report.warnCount > 0
                ? `${report.warnCount} ${report.warnCount === 1 ? "advisory" : "advisories"}`
                : "All checks clear"}
          </Badge>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="min-h-11 shrink-0 rounded-full px-3 text-xs sm:min-h-8 sm:h-8 sm:px-2.5"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          {open ? "Hide checks" : "Show checks"}
        </Button>
      </div>

      {open ? (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {report.checks.map((item) => (
            <li
              key={item.id}
              className={cn(
                "flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
                item.status === "error"
                  ? "border-destructive/40 bg-destructive/5"
                  : item.status === "warn"
                    ? "border-warning/35 bg-warning/5"
                    : "border-border/60 bg-muted/25",
              )}
            >
              <div className="flex min-w-0 items-start gap-2">
                {item.status === "error" ? (
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                ) : item.status === "warn" ? (
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                ) : (
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-credit" />
                )}
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{item.title}</p>
                  <p className="text-muted-foreground">{item.detail}</p>
                </div>
              </div>
              {item.status !== "ok" && item.href ? (
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="min-h-11 shrink-0 rounded-full px-3 text-xs sm:min-h-7 sm:h-7 sm:px-2.5 sm:text-[11px]"
                >
                  <Link to={item.href}>Review</Link>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
