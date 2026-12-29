import { useId, useState } from "react";
import { formatCompact, formatDate, formatMoney } from "@/lib/finance/format";
import { cn } from "@/lib/utils";

/** Minimal cash-path sparkline with zero reference line, true aspect-safe markers, and hover readout. */
export function Sparkline({
  values,
  dates,
  currency,
  className,
  label = "90-day cash",
}: {
  values: number[];
  dates?: string[];
  currency?: string;
  className?: string;
  label?: string;
}) {
  const gradId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (values.length < 2) return null;

  const w = 320;
  const h = 48;
  const padX = 2;
  const padY = 4;
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const hasZeroCross = min < 0 && max > 0;
  const isFlat = max === min;
  const span = max - min || 1;
  const last = values.length - 1;
  const coords = values.map((v, i) => {
    const xPct = (padX + (i / last) * (w - padX * 2)) / w;
    const yPct = isFlat ? 0.5 : (padY + (1 - (v - min) / span) * (h - padY * 2)) / h;
    return [xPct * w, yPct * h, xPct * 100, yPct * 100] as const;
  });

  const line = coords
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const baselineY = hasZeroCross ? padY + (1 - (0 - min) / span) * (h - padY * 2) : h - padY;
  const area = `${line} L${(w - padX).toFixed(1)},${baselineY.toFixed(1)} L${padX},${baselineY.toFixed(1)} Z`;

  const negativeEnd = values[last] < 0;
  const dipsBelowZero = min < 0;
  const toneClass = negativeEnd ? "text-debit" : dipsBelowZero ? "text-warning" : "text-primary";

  const activeIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < values.length ? hoverIdx : null;
  const markerCoord = activeIdx !== null ? coords[activeIdx] : coords[last];
  const activeValue = activeIdx !== null ? values[activeIdx] : null;
  const activeDate = activeIdx !== null ? dates?.[activeIdx] : undefined;

  const formatReadout = (cents: number) =>
    currency ? formatMoney(cents, currency) : formatCompact(cents, currency ?? "");

  return (
    <div className="group relative">
      <div
        className={cn("relative select-none", toneClass, className)}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          setHoverIdx(Math.min(last, Math.max(0, Math.round(ratio * last))));
        }}
        onPointerLeave={() => setHoverIdx(null)}
      >
        <svg
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
          role="img"
          aria-label={label}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {hasZeroCross ? (
            <line
              x1={padX}
              x2={w - padX}
              y1={baselineY}
              y2={baselineY}
              stroke="var(--color-border)"
              strokeDasharray="3 3"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          <path d={area} fill={`url(#${gradId})`} />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          {activeIdx !== null ? (
            <line
              x1={markerCoord[0]}
              x2={markerCoord[0]}
              y1={padY}
              y2={h - padY}
              stroke="currentColor"
              strokeOpacity="0.35"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-card"
          style={{ left: `${markerCoord[2].toFixed(2)}%`, top: `${markerCoord[3].toFixed(2)}%` }}
        />
        {activeValue !== null ? (
          <div
            className="pointer-events-none absolute -top-7 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-1.5 py-0.5 text-[11px] font-medium text-popover-foreground shadow-sm tabular-nums"
            style={{ left: `${Math.min(88, Math.max(12, markerCoord[2])).toFixed(2)}%` }}
          >
            {activeDate ? `${formatDate(activeDate)} · ` : ""}
            {formatReadout(activeValue)}
          </div>
        ) : null}
      </div>
      <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
        {isFlat ? (
          <span>Steady at {formatCompact(min, currency ?? "")}</span>
        ) : (
          <>
            <span>
              Low {formatCompact(min, currency ?? "")}
              {dipsBelowZero && !negativeEnd ? " · dips < 0" : ""}
            </span>
            <span>High {formatCompact(max, currency ?? "")}</span>
          </>
        )}
      </div>
    </div>
  );
}
