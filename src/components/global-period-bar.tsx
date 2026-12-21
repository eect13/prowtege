import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tip } from "@/components/ui/tooltip";
import { formatGlobalPeriodLabel, useGlobalPeriod } from "@/lib/period-store";
import { cn } from "@/lib/utils";

function PeriodPickerBody({ onPicked }: { onPicked?: () => void }) {
  const { preset, from, to, applyPreset, setDateFrom, setDateTo } = useGlobalPeriod();
  return (
    <div className="grid gap-3">
      <div>
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Global date period
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Applies across Register, Invoices, Bills, Checks, Receipts, Ledger, and Reports.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Global date presets">
        {(
          [
            ["month", "This month"],
            ["quarter", "This quarter"],
            ["year", "This year"],
            ["all", "All dates"],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={preset === id ? "default" : "outline"}
            className="h-10 min-h-10"
            aria-pressed={preset === id}
            onClick={() => {
              applyPreset(id);
              onPicked?.();
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="grid gap-1">
          <span className="text-[0.65rem] font-medium text-muted-foreground">Start</span>
          <DateInput
            allowEmpty
            value={from}
            onChange={setDateFrom}
            aria-label="Period start date"
            className="h-10 min-h-10"
          />
        </div>
        <div className="grid gap-1">
          <span className="text-[0.65rem] font-medium text-muted-foreground">End</span>
          <DateInput
            allowEmpty
            value={to}
            onChange={setDateTo}
            aria-label="Period end date"
            className="h-10 min-h-10"
          />
        </div>
      </div>
    </div>
  );
}

export function GlobalPeriodBar({ variant = "header" }: { variant?: "header" | "mobile-strip" }) {
  const { preset, from, to } = useGlobalPeriod();
  const [open, setOpen] = useState(false);
  const label = formatGlobalPeriodLabel(preset, from, to);

  if (variant === "mobile-strip") {
    return (
      <div className="no-print border-b border-border/70 bg-muted/35 px-3 py-1.5 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Period
          </span>
          <button
            type="button"
            onClick={() => setOpen(true)}
            data-coach="period-bar"
            data-period-mobile-trigger
            aria-label="Change global date period"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-background px-2.5 py-1 text-xs font-medium text-foreground shadow-2xs active:scale-[0.99]"
          >
            <CalendarDays className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">{label}</span>
          </button>
        </div>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" className="gap-0 px-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-base font-semibold">Date period</p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3">
              <PeriodPickerBody onPicked={() => setOpen(false)} />
            </div>
          </SheetContent>
        </Sheet>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label="Active date period synced across lists & reports">
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-coach="period-bar"
            aria-label="Global date period"
            className={cn(
              "h-10 min-h-10 max-w-44 lg:max-w-60 shrink-0 gap-1.5 rounded-xl px-3 text-xs font-medium",
              preset !== "all"
                ? "border-primary/40 bg-primary/5 text-foreground"
                : "text-muted-foreground",
            )}
          >
            <CalendarDays className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">{label}</span>
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent className="w-[min(22rem,calc(100vw-16px))]" align="end">
        <PeriodPickerBody onPicked={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
