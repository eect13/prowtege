import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface StatStripProps {
  /** Number of columns on desktop. Defaults to 3. */
  columns?: 2 | 3 | 4;
  /** Keep 3 columns side-by-side on narrow screens (ideal for compact numeric counters). */
  compactMobile?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Shared Gestalt KPI stat strip: uniform card width, height, padding, and responsive rhythm across all tabs.
 */
export function StatStrip({
  columns = 3,
  compactMobile = false,
  className,
  children,
}: StatStripProps) {
  const gridClass =
    columns === 2
      ? "grid-cols-2"
      : columns === 4
        ? "grid-cols-2 sm:grid-cols-4"
        : compactMobile
          ? "grid-cols-3"
          : "grid-cols-2 sm:grid-cols-3";

  return (
    <dl
      className={cn(
        "stat-strip mb-4 grid gap-2.5 sm:gap-3",
        gridClass,
        columns === 3 &&
          !compactMobile &&
          "[&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1",
        className,
      )}
    >
      {children}
    </dl>
  );
}

export interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "credit" | "debit";
  className?: string;
}

export function StatCard({ label, value, hint, tone = "default", className }: StatCardProps) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col justify-between rounded-2xl border border-border/70 bg-card px-3 py-3 sm:px-4",
        className,
      )}
    >
      <dt className="eyebrow truncate">{label}</dt>
      <dd
        className={cn(
          "mt-1 text-base font-semibold tabular-nums leading-tight sm:text-lg",
          tone === "credit" && "text-credit",
          tone === "debit" && "text-debit",
        )}
      >
        {value}
      </dd>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
