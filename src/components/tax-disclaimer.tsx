import { Info } from "lucide-react";
import {
  getTaxSchedule,
  TAX_DISCLAIMER_FULL,
  TAX_DISCLAIMER_SHORT,
  type TaxScheduleId,
} from "@/lib/finance/tax/registry";
import type { PayrollRegime } from "@/lib/finance/types";
import { cn } from "@/lib/utils";

export function TaxDisclaimer({
  regime,
  compact = false,
  className,
}: {
  regime?: PayrollRegime;
  compact?: boolean;
  className?: string;
}) {
  const spec = regime && regime !== "none" ? getTaxSchedule(regime as TaxScheduleId) : null;
  return (
    <div
      role="note"
      aria-label="Tax and payroll disclaimer"
      className={cn(
        "flex items-start gap-2.5 rounded-xl border border-border/70 bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground",
        className,
      )}
    >
      <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 space-y-0.5 leading-relaxed">
        <p className="font-medium text-foreground/90">
          {spec
            ? `${spec.name} (${spec.taxYear} · ${spec.authority})`
            : "Tax & statutory bookkeeping disclaimer"}
        </p>
        <p>{compact ? (spec?.disclaimer ?? TAX_DISCLAIMER_SHORT) : TAX_DISCLAIMER_FULL}</p>
      </div>
    </div>
  );
}
