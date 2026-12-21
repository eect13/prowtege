import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { DATE_FORMAT_OPTIONS, type DateFormatId } from "@/lib/finance/format";
import { useFinanceStore } from "@/lib/finance/store";
import { UI_ZOOM_MAX, UI_ZOOM_MIN, UI_ZOOM_STEP, useUiZoom } from "@/lib/ui-zoom";
import { cn } from "@/lib/utils";

export function DisplayZoomHeaderControl({ className }: { className?: string }) {
  const { percent, zoomIn, zoomOut, canZoomIn, canZoomOut, reset } = useUiZoom();
  return (
    <div
      className={cn(
        "ui-zoom-header flex items-center rounded-xl border border-border bg-background",
        className,
      )}
      role="group"
      aria-label="Display zoom"
    >
      <Tip label="Zoom out">
        <span className="inline-flex">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 rounded-r-none"
            aria-label="Zoom out"
            disabled={!canZoomOut}
            onClick={zoomOut}
          >
            <Minus className="size-3.5" />
          </Button>
        </span>
      </Tip>
      <Tip label={`Display zoom ${percent}% — click to reset`}>
        <button
          type="button"
          className="ui-zoom-pct min-h-6 min-w-[2.75rem] px-0.5 text-center text-[11px] font-medium tabular-nums text-muted-foreground hover:text-foreground"
          aria-label={`Display zoom ${percent} percent. Tap to reset`}
          onClick={reset}
        >
          {percent}%
        </button>
      </Tip>
      <Tip label="Zoom in">
        <span className="inline-flex">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 rounded-l-none"
            aria-label="Zoom in"
            disabled={!canZoomIn}
            onClick={zoomIn}
          >
            <Plus className="size-3.5" />
          </Button>
        </span>
      </Tip>
    </div>
  );
}

export function DisplayZoomSettings() {
  const { zoom, percent, setZoom, zoomIn, zoomOut, reset, canZoomIn, canZoomOut } = useUiZoom();
  return (
    <div className="grid gap-3 rounded-xl bg-muted/70 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Display zoom</p>
          <p className="text-xs text-muted-foreground">
            Shrink to see wide screens like Customers on a phone. Pinch zoom also works.
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Zoom out"
            disabled={!canZoomOut}
            onClick={zoomOut}
          >
            <Minus className="size-4" />
          </Button>
          <span
            className="min-w-[3.25rem] text-center text-sm font-medium tabular-nums"
            aria-live="polite"
          >
            {percent}%
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Zoom in"
            disabled={!canZoomIn}
            onClick={zoomIn}
          >
            <Plus className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={reset}
            disabled={percent === 100}
          >
            Reset
          </Button>
        </div>
      </div>
      <input
        type="range"
        className="w-full accent-primary"
        min={UI_ZOOM_MIN}
        max={UI_ZOOM_MAX}
        step={UI_ZOOM_STEP}
        value={zoom}
        aria-label="Display zoom"
        onChange={(e) => setZoom(Number(e.target.value))}
      />
    </div>
  );
}

/** Company type size — same knob as Register/Reconcile View, applied to every list. */
export function ListTypeSettings() {
  const font = useFinanceStore(
    (s) => s.companies[s.activeCompanyId]?.settings.registerFontSize ?? 12,
  );
  const updateSettings = useFinanceStore((s) => s.updateSettings);
  return (
    <div className="grid gap-3 rounded-xl bg-muted/70 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">List type size</p>
          <p className="text-xs text-muted-foreground">
            Body text in every register and list. Default 12px. Same slider as Register / Reconcile
            View.
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Smaller list type"
            disabled={font <= 10}
            onClick={() => updateSettings({ registerFontSize: Math.max(10, font - 1) })}
          >
            <Minus className="size-3.5" />
          </Button>
          <span
            className="min-w-[3.25rem] text-center text-sm font-medium tabular-nums"
            aria-live="polite"
          >
            {font}px
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Larger list type"
            disabled={font >= 18}
            onClick={() => updateSettings({ registerFontSize: Math.min(18, font + 1) })}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
      </div>
      <input
        type="range"
        className="w-full accent-primary"
        min={10}
        max={18}
        step={1}
        value={font}
        aria-label="List type size"
        onChange={(e) => updateSettings({ registerFontSize: Number(e.target.value) })}
      />
    </div>
  );
}

export function DateFormatSettings() {
  const current = useFinanceStore(
    (s) => (s.companies[s.activeCompanyId]?.settings.dateFormat ?? "MDY") as DateFormatId,
  );
  const updateSettings = useFinanceStore((s) => s.updateSettings);
  return (
    <div className="grid gap-3 rounded-xl bg-muted/70 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">Date format</p>
        <p className="text-xs text-muted-foreground">
          Applies to lists, Desk, Close, print, and date entry.
        </p>
      </div>
      <div
        className="flex flex-wrap justify-center gap-2 sm:justify-start"
        role="group"
        aria-label="Date format"
      >
        {DATE_FORMAT_OPTIONS.map((opt) => (
          <Button
            key={opt.id}
            type="button"
            size="sm"
            variant={current === opt.id ? "default" : "outline"}
            aria-pressed={current === opt.id}
            title={opt.sample}
            onClick={() => updateSettings({ dateFormat: opt.id })}
          >
            {opt.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
