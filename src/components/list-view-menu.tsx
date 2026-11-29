import { type ReactNode, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { PhoneLayoutToggle } from "@/components/phone-layout-toggle";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import type { ListView } from "@/components/view-toggle";
import { useListAlignMode, useStickyHeader } from "@/lib/list-prefs";
import { isNarrowUi } from "@/lib/phone-layout";
import { useFinanceStore } from "@/lib/finance/store";
import { cn } from "@/lib/utils";

export function ListViewMenu({
  layout,
  onLayout,
  lead,
  extra,
  hiddenCount,
  onFitAll,
}: {
  layout?: ListView;
  onLayout?: (next: ListView) => void;
  lead?: ReactNode;
  extra?: ReactNode;
  hiddenCount?: number;
  onFitAll?: () => void;
}) {
  const phone = isNarrowUi();
  const [open, setOpen] = useState(false);
  const [alignMode, setAlignMode] = useListAlignMode();
  const [stickyHeader, setStickyHeader] = useStickyHeader();
  const fontSize = useFinanceStore((s) => s.companies[s.activeCompanyId]?.settings.registerFontSize ?? 12);
  const updateSettings = useFinanceStore((s) => s.updateSettings);

  const body = (
    <>
      {lead}
      {layout && onLayout ? (
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm font-medium">Layout</span>
            <p className="text-[0.7rem] text-muted-foreground">
              {phone ? "Cards or compact rows" : "Cards grid or table rows"}
            </p>
          </div>
          <PhoneLayoutToggle value={layout} onChange={onLayout} />
        </div>
      ) : null}
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="text-sm font-medium">Alignment</span>
          <p className="text-[0.7rem] text-muted-foreground">Smart Gestalt or all centered</p>
        </div>
        <div className="inline-flex shrink-0 rounded-xl bg-muted p-0.5" role="group" aria-label="Column alignment mode">
          {(["smart", "center"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={alignMode === mode}
              onClick={() => setAlignMode(mode)}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize transition-colors",
                alignMode === mode ? "bg-card text-foreground elevation" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {mode === "smart" ? "Smart" : "Center"}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="text-sm font-medium">Sticky headers</span>
          <p className="text-[0.7rem] text-muted-foreground">Pin toolbar & headers on scroll</p>
        </div>
        <div className="inline-flex shrink-0 rounded-xl bg-muted p-0.5" role="group" aria-label="Sticky headers">
          {[true, false].map((val) => (
            <button
              key={String(val)}
              type="button"
              aria-pressed={stickyHeader === val}
              onClick={() => setStickyHeader(val)}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
                stickyHeader === val ? "bg-card text-foreground elevation" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {val ? "On" : "Off"}
            </button>
          ))}
        </div>
      </div>
      {extra}
      {onFitAll && layout !== "grid" ? (
        <button
          type="button"
          className="mt-2 min-h-9 text-sm font-medium text-foreground underline-offset-4 hover:underline"
          onClick={onFitAll}
        >
          Auto-fit columns
        </button>
      ) : null}
      <label className="mt-3 mb-1 flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Type size {fontSize}px</span>
        <input
          type="range"
          min={10}
          max={18}
          step={1}
          value={fontSize}
          aria-label="List type size"
          className="w-full accent-primary"
          onChange={(e) => updateSettings({ registerFontSize: Number(e.target.value) })}
        />
      </label>
      <p className="text-[0.7rem] text-muted-foreground">Same type size as every list (Options → Display).</p>
    </>
  );

  const trigger = (
    <Button
      type="button"
      variant="outline"
      className="h-11 min-h-11 justify-center"
      aria-label="View options"
      data-coach="view-menu"
    >
      <SlidersHorizontal />
      <span>View</span>
      {hiddenCount ? (
        <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-[0.65rem] font-medium">
          {hiddenCount}
        </span>
      ) : null}
    </Button>
  );

  if (phone) {
    return (
      <>
        <Button
          type="button"
          variant="outline"
          className="h-11 min-h-11 justify-center phone-press"
          aria-label="View options"
          onClick={() => setOpen(true)}
        >
          <SlidersHorizontal />
          <span>View</span>
          {hiddenCount ? (
            <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-[0.65rem] font-medium">
              {hiddenCount}
            </span>
          ) : null}
        </Button>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="bottom"
            className="gap-0 px-4"
            onPointerDownOutside={(event) => {
              const el = event.target as HTMLElement | null;
              if (el?.closest("[data-radix-select-content]")) event.preventDefault();
            }}
            onInteractOutside={(event) => {
              const el = event.target as HTMLElement | null;
              if (el?.closest("[data-radix-select-content]")) event.preventDefault();
            }}
            onFocusOutside={(event) => {
              const el = event.target as HTMLElement | null;
              if (el?.closest("[data-radix-select-content]")) event.preventDefault();
            }}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-base font-semibold">View</p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
            <div className="max-h-[min(75dvh,36rem)] overflow-y-auto pb-2">{body}</div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <Popover>
      <Tip label="View — layout, table alignment, sticky headers & type size">
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      </Tip>
      <PopoverContent className="w-80" align="end">
        {body}
      </PopoverContent>
    </Popover>
  );
}
