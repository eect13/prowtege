import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatMoney } from "@/lib/finance/format";
import { cn } from "@/lib/utils";

export type TaxMode = "inclusive" | "exclusive";

export function computeTaxSplitCents(
  amountCents: number,
  taxRate: number,
  mode: TaxMode = "exclusive",
): { netCents: number; taxCents: number; totalCents: number } {
  const cents = Math.max(0, Math.round(Number.isFinite(amountCents) ? amountCents : 0));
  const rate = Math.max(0, Number.isFinite(taxRate) ? taxRate : 0);
  if (rate <= 0 || cents === 0) {
    return { netCents: cents, taxCents: 0, totalCents: cents };
  }
  if (mode === "inclusive") {
    const netCents = Math.round((cents * 100) / (100 + rate));
    const taxCents = cents - netCents;
    return { netCents, taxCents, totalCents: cents };
  }
  const taxCents = Math.round((cents * rate) / 100);
  return { netCents: cents, taxCents, totalCents: cents + taxCents };
}

export interface TaxControlProps {
  enabled: boolean;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  taxRate: number;
  onTaxRateChange: (rate: number) => void;
  defaultRate?: number;
  mode?: TaxMode;
  onModeChange?: (mode: TaxMode) => void;
  amountCents: number;
  currency: string;
  label?: string;
  taxLabel?: string;
  disabled?: boolean;
  className?: string;
}

export function TaxControl({
  enabled,
  checked,
  onCheckedChange,
  taxRate,
  onTaxRateChange,
  defaultRate = 12,
  mode = "exclusive",
  onModeChange,
  amountCents,
  currency,
  label = "Add tax",
  taxLabel = "Tax",
  disabled = false,
  className,
}: TaxControlProps) {
  if (!enabled && !checked) return null;
  const activeRate = checked ? Math.max(0, Number.isFinite(taxRate) ? taxRate : 0) : 0;
  const { netCents, taxCents, totalCents } = computeTaxSplitCents(amountCents, activeRate, mode);
  const displayDefault = Number.isFinite(defaultRate) ? defaultRate : 12;

  return (
    <div
      className={cn(
        "grid gap-2 rounded-xl border border-border/70 bg-muted/20 px-3 py-2",
        className,
      )}
    >
      <label className="flex min-h-11 sm:min-h-9 cursor-pointer items-center justify-between gap-3 text-sm">
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <span>
            {label}
            {!checked && displayDefault > 0 ? ` (${displayDefault}%)` : ""}
          </span>
          {checked && activeRate > 0 ? (
            <span className="tabular-nums text-xs font-normal text-muted-foreground">
              {activeRate}%
            </span>
          ) : null}
        </span>
        <Switch
          className="shrink-0"
          checked={checked}
          disabled={disabled}
          onCheckedChange={(next) => {
            onCheckedChange(next);
            if (next && !(taxRate > 0) && displayDefault > 0) {
              onTaxRateChange(displayDefault);
            }
          }}
          aria-label={label}
        />
      </label>

      {checked ? (
        <div className="grid gap-2">
          <div
            className={cn("grid gap-2", onModeChange ? "sm:grid-cols-[1fr_110px]" : "grid-cols-1")}
          >
            {onModeChange ? (
              <Select
                value={mode}
                onValueChange={(v) => onModeChange(v as TaxMode)}
                disabled={disabled}
              >
                <SelectTrigger className="h-9 text-xs" aria-label="Tax calculation mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="inclusive">Tax-inclusive (total entered)</SelectItem>
                  <SelectItem value="exclusive">Tax-exclusive (+ tax added)</SelectItem>
                </SelectContent>
              </Select>
            ) : null}
            <label className="flex items-center gap-1.5 text-xs">
              <span className="shrink-0 text-muted-foreground">Tax %</span>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.5"
                disabled={disabled}
                value={String(Number.isFinite(taxRate) ? taxRate : 0)}
                onChange={(e) => onTaxRateChange(Math.max(0, Number(e.target.value) || 0))}
                className="h-9 tabular-nums"
                aria-label="Tax rate percent"
              />
            </label>
          </div>
          {amountCents > 0 && activeRate > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="tabular-nums">Net {formatMoney(netCents, currency)}</span>
              <span className="tabular-nums">
                {taxLabel} ({activeRate}%) {formatMoney(taxCents, currency)}
              </span>
              <span className="font-medium text-foreground tabular-nums">
                Total {formatMoney(totalCents, currency)}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
