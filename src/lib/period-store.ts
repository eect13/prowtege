import { useCallback, useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { formatShortDate } from "@/lib/finance/format";
import { datePresetRange, type DatePreset } from "@/lib/finance/register";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";

const GLOBAL_PERIOD_KEY = "prowtege-global-period";

export const PERIOD_BAR_ROUTES = new Set([
  "/register",
  "/invoices",
  "/bills",
  "/checks",
  "/receipts",
  "/ledger",
  "/reports",
]);

type SavedPeriod = {
  preset?: DatePreset;
  from?: string;
  to?: string;
};

function loadInitialPeriod(): { preset: DatePreset; from: string; to: string } {
  const raw = readStoragePref(GLOBAL_PERIOD_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as SavedPeriod;
      if (
        parsed.preset === "month" ||
        parsed.preset === "quarter" ||
        parsed.preset === "year" ||
        parsed.preset === "all"
      ) {
        const range = datePresetRange(parsed.preset);
        return { preset: parsed.preset, from: range.from, to: range.to };
      }
      if (parsed.preset === "custom") {
        return {
          preset: "custom",
          from: typeof parsed.from === "string" ? parsed.from : "",
          to: typeof parsed.to === "string" ? parsed.to : "",
        };
      }
    } catch {
      /* ignore corrupt pref */
    }
  }
  const month = datePresetRange("month");
  return { preset: "month", from: month.from, to: month.to };
}

function savePeriod(preset: DatePreset, from: string, to: string) {
  writeStoragePref(GLOBAL_PERIOD_KEY, JSON.stringify({ preset, from, to }));
}

export interface GlobalPeriodState {
  preset: DatePreset;
  from: string;
  to: string;
  applyPreset: (preset: DatePreset) => void;
  setDateFrom: (from: string) => void;
  setDateTo: (to: string) => void;
  reset: () => void;
}

const init = loadInitialPeriod();

export const useGlobalPeriodStore = create<GlobalPeriodState>((set, get) => ({
  preset: init.preset,
  from: init.from,
  to: init.to,

  applyPreset: (next) => {
    if (next === "custom") {
      set({ preset: "custom" });
      savePeriod("custom", get().from, get().to);
      return;
    }
    const range = datePresetRange(next);
    set({ preset: next, from: range.from, to: range.to });
    savePeriod(next, range.from, range.to);
  },

  setDateFrom: (from) => {
    const to = get().to;
    set({ preset: "custom", from });
    savePeriod("custom", from, to);
  },

  setDateTo: (to) => {
    const from = get().from;
    set({ preset: "custom", to });
    savePeriod("custom", from, to);
  },

  reset: () => {
    const range = datePresetRange("month");
    set({ preset: "month", from: range.from, to: range.to });
    savePeriod("month", range.from, range.to);
  },
}));

export function formatGlobalPeriodLabel(preset: DatePreset, from: string, to: string): string {
  if (preset === "all" || (!from && !to)) return "All dates";
  const prefix =
    preset === "month"
      ? "Month"
      : preset === "quarter"
        ? "Quarter"
        : preset === "year"
          ? "Year"
          : "Custom";
  if (from && to) return `${prefix}: ${formatShortDate(from)} – ${formatShortDate(to)}`;
  if (from) return `${prefix}: from ${formatShortDate(from)}`;
  return `${prefix}: through ${formatShortDate(to)}`;
}

export function useGlobalPeriod() {
  const { preset, from, to, applyPreset, setDateFrom, setDateTo, reset } = useGlobalPeriodStore(
    useShallow((s) => ({
      preset: s.preset,
      from: s.from,
      to: s.to,
      applyPreset: s.applyPreset,
      setDateFrom: s.setDateFrom,
      setDateTo: s.setDateTo,
      reset: s.reset,
    })),
  );

  const inRange = useCallback(
    (date: string) => {
      if (!date) return true;
      if (from && date < from) return false;
      if (to && date > to) return false;
      return true;
    },
    [from, to],
  );

  return useMemo(
    () => ({ preset, from, to, applyPreset, setDateFrom, setDateTo, inRange, reset }),
    [preset, from, to, applyPreset, setDateFrom, setDateTo, inRange, reset],
  );
}
