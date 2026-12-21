import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Filter } from "lucide-react";
import { DateInput } from "@/components/date-input";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useGlobalPeriod } from "@/lib/period-store";
import { datePresetRange, type DatePreset } from "@/lib/finance/register";
import type { SortDir } from "@/lib/finance/sort";
import { cn } from "@/lib/utils";
import { usePhoneUi } from "@/lib/phone-layout";
import { PhoneFiltersSheet } from "@/components/phone-filters-sheet";

export type FilterSelect = {
  label: string;
  value: string;
  defaultValue?: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
};

export type FilterSortOpt = { value: string; label: string };

export function applySortValue(set: (column: string, dir?: SortDir) => void, value: string) {
  const [key, dir] = value.split(":");
  set(key || "date", dir === "desc" ? "desc" : "asc");
}

export function useListPeriod(_defaultPreset: DatePreset = "month") {
  return useGlobalPeriod();
}

export function useLocalListPeriod(defaultPreset: DatePreset = "all") {
  const [state, setState] = useState<{ preset: DatePreset; from: string; to: string }>(() => {
    const r = defaultPreset === "custom" ? { from: "", to: "" } : datePresetRange(defaultPreset);
    return { preset: defaultPreset, from: r.from, to: r.to };
  });
  const applyPreset = useCallback((next: DatePreset) => {
    if (next === "custom") {
      setState((prev) => ({ ...prev, preset: "custom" }));
      return;
    }
    const r = datePresetRange(next);
    setState({ preset: next, from: r.from, to: r.to });
  }, []);
  const setDateFrom = useCallback((from: string) => {
    setState((prev) => ({ ...prev, preset: "custom", from }));
  }, []);
  const setDateTo = useCallback((to: string) => {
    setState((prev) => ({ ...prev, preset: "custom", to }));
  }, []);
  const reset = useCallback(() => {
    const r = defaultPreset === "custom" ? { from: "", to: "" } : datePresetRange(defaultPreset);
    setState({ preset: defaultPreset, from: r.from, to: r.to });
  }, [defaultPreset]);
  const inRange = useCallback(
    (date: string) => {
      if (!date) return true;
      if (state.from && date < state.from) return false;
      if (state.to && date > state.to) return false;
      return true;
    },
    [state.from, state.to],
  );
  return useMemo(
    () => ({
      preset: state.preset,
      from: state.from,
      to: state.to,
      applyPreset,
      setDateFrom,
      setDateTo,
      inRange,
      reset,
    }),
    [state.preset, state.from, state.to, applyPreset, setDateFrom, setDateTo, inRange, reset],
  );
}

export function listFiltersActiveCount({
  dateOn,
  datePreset,
  defaultPreset,
  selects,
}: {
  dateOn: boolean;
  datePreset?: DatePreset;
  defaultPreset: DatePreset;
  selects: FilterSelect[];
}) {
  return (
    (dateOn && datePreset !== defaultPreset ? 1 : 0) +
    selects.filter((select) => select.value !== (select.defaultValue ?? "all")).length
  );
}

/** Filter controls only — used inside a phone bottom sheet or a desktop popover body. */
export function ListFiltersPanel({
  datePreset,
  dateFrom,
  dateTo,
  onPreset,
  onDateFrom,
  onDateTo,
  defaultPreset = "all",
  selects = [],
  sortValue,
  sortOptions,
  onSort,
  onClear,
  extra,
  className,
}: {
  datePreset?: DatePreset;
  dateFrom?: string;
  dateTo?: string;
  onPreset?: (preset: DatePreset) => void;
  onDateFrom?: (value: string) => void;
  onDateTo?: (value: string) => void;
  defaultPreset?: DatePreset;
  selects?: FilterSelect[];
  sortValue?: string;
  sortOptions?: FilterSortOpt[];
  onSort?: (value: string) => void;
  onClear?: () => void;
  extra?: ReactNode;
  className?: string;
}) {
  const dateOn = Boolean(onPreset);
  const active = listFiltersActiveCount({ dateOn, datePreset, defaultPreset, selects });

  return (
    <div className={cn("grid gap-3", className)}>
      {dateOn ? (
        <div className="grid gap-2">
          <p className="text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">
            Dates
          </p>
          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Date range">
            <Button
              type="button"
              size="sm"
              variant={datePreset === "month" ? "default" : "outline"}
              className="h-11 min-h-11"
              aria-pressed={datePreset === "month"}
              onClick={() => onPreset?.("month")}
            >
              This month
            </Button>
            <Button
              type="button"
              size="sm"
              variant={datePreset === "quarter" ? "default" : "outline"}
              className="h-11 min-h-11"
              aria-pressed={datePreset === "quarter"}
              onClick={() => onPreset?.("quarter")}
            >
              This quarter
            </Button>
            <Button
              type="button"
              size="sm"
              variant={datePreset === "year" ? "default" : "outline"}
              className="h-11 min-h-11"
              aria-pressed={datePreset === "year"}
              onClick={() => onPreset?.("year")}
            >
              This year
            </Button>
            <Button
              type="button"
              size="sm"
              variant={datePreset === "all" ? "default" : "outline"}
              className="h-11 min-h-11"
              aria-pressed={datePreset === "all"}
              onClick={() => onPreset?.("all")}
            >
              All dates
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="grid gap-1">
              <span className="text-[0.65rem] font-medium text-muted-foreground">Start</span>
              <DateInput
                allowEmpty
                value={dateFrom ?? ""}
                onChange={(iso) => onDateFrom?.(iso)}
                aria-label="From date"
                className="h-11 min-h-11"
              />
            </div>
            <div className="grid gap-1">
              <span className="text-[0.65rem] font-medium text-muted-foreground">End</span>
              <DateInput
                allowEmpty
                value={dateTo ?? ""}
                onChange={(iso) => onDateTo?.(iso)}
                aria-label="To date"
                className="h-11 min-h-11"
              />
            </div>
          </div>
        </div>
      ) : null}
      {selects.map((select) => (
        <div key={select.label} className="grid gap-1.5">
          <p className="text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">
            {select.label}
          </p>
          <Select value={select.value} onValueChange={select.onChange}>
            <SelectTrigger className="h-11 min-h-11" aria-label={select.label}>
              <SelectValue placeholder={select.label} />
            </SelectTrigger>
            <SelectContent>
              {select.options.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
      {extra}
      {sortValue && sortOptions && onSort ? (
        <div className="grid gap-1.5">
          <p className="text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground">
            Sort
          </p>
          <Select value={sortValue} onValueChange={onSort}>
            <SelectTrigger className="h-11 min-h-11" aria-label="Sort">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              {sortOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {active && onClear ? (
        <button
          type="button"
          className="inline-flex min-h-11 items-center text-left text-sm font-medium text-muted-foreground phone-press"
          onClick={onClear}
        >
          {dateOn && defaultPreset === "month" ? "Back to this month" : "Clear filters"}
        </button>
      ) : null}
    </div>
  );
}

export function ListFilters({
  datePreset,
  dateFrom,
  dateTo,
  onPreset,
  onDateFrom,
  onDateTo,
  defaultPreset = "all",
  selects = [],
  sortValue,
  sortOptions,
  onSort,
  onClear,
  extra,
  /** When true, render the panel only (for phone bottom sheets). */
  embedded = false,
}: {
  datePreset?: DatePreset;
  dateFrom?: string;
  dateTo?: string;
  onPreset?: (preset: DatePreset) => void;
  onDateFrom?: (value: string) => void;
  onDateTo?: (value: string) => void;
  defaultPreset?: DatePreset;
  selects?: FilterSelect[];
  sortValue?: string;
  sortOptions?: FilterSortOpt[];
  onSort?: (value: string) => void;
  onClear?: () => void;
  extra?: ReactNode;
  embedded?: boolean;
}) {
  const phone = usePhoneUi();
  const dateOn = Boolean(onPreset);
  const hasSort = Boolean(sortValue && sortOptions?.length && onSort);
  const filterable = dateOn || selects.length > 0 || Boolean(extra) || hasSort;
  if (!filterable && !embedded) return null;
  const active = listFiltersActiveCount({ dateOn, datePreset, defaultPreset, selects });

  const panel = (
    <ListFiltersPanel
      datePreset={datePreset}
      dateFrom={dateFrom}
      dateTo={dateTo}
      onPreset={onPreset}
      onDateFrom={onDateFrom}
      onDateTo={onDateTo}
      defaultPreset={defaultPreset}
      selects={selects}
      sortValue={sortValue}
      sortOptions={sortOptions}
      onSort={onSort}
      onClear={phone && !embedded ? undefined : onClear}
      extra={extra}
    />
  );

  if (embedded) return panel;

  // Phone: bottom sheet with real controls. Desktop: popover.
  if (phone) {
    return (
      <PhoneFiltersSheet phone title="Filters" activeCount={active} onClear={onClear}>
        {panel}
      </PhoneFiltersSheet>
    );
  }

  return (
    <Popover>
      <Tip label="Filter by date range and type (click column headers to sort)">
        <PopoverTrigger asChild>
          <Button variant="outline" className="h-11 min-h-11 justify-center" aria-label="Filters">
            <Filter />
            <span>Filters</span>
            {active ? (
              <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[0.65rem] font-medium text-primary-foreground">
                {active}
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent
        className="w-[min(22rem,calc(100vw-24px))]"
        align="end"
        floatTitle="Filters & sort"
      >
        {panel}
      </PopoverContent>
    </Popover>
  );
}
