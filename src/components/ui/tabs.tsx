import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

const Tabs = TabsPrimitive.Root;

/** Hook + UI wrapper that adds horizontal scroll buttons and wheel scrolling when a tab bar overflows. */
export function ScrollableTabStrip({
  className,
  listClassName,
  children,
}: {
  className?: string;
  listClassName?: string;
  children: React.ReactNode;
}) {
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const lastActiveRef = React.useRef<HTMLElement | null>(null);
  const [canLeft, setCanLeft] = React.useState(false);
  const [canRight, setCanRight] = React.useState(false);

  const measure = React.useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const nextLeft = el.scrollLeft > 2;
    const nextRight = maxScroll - el.scrollLeft > 2;
    setCanLeft((prev) => (prev === nextLeft ? prev : nextLeft));
    setCanRight((prev) => (prev === nextRight ? prev : nextRight));
  }, []);

  React.useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let raf = 0;
    const scheduleMeasure = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        measure();
      });
    };
    measure();
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [measure]);

  // Keep the selected tab visible horizontally when children/selection updates.
  React.useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[data-state="active"], [aria-selected="true"]');
    if (active && active !== lastActiveRef.current) {
      lastActiveRef.current = active;
      const elRect = el.getBoundingClientRect();
      const tabRect = active.getBoundingClientRect();
      if (tabRect.left < elRect.left) {
        el.scrollLeft += tabRect.left - elRect.left - 12;
      } else if (tabRect.right > elRect.right) {
        el.scrollLeft += tabRect.right - elRect.right + 12;
      }
      measure();
    }
  }, [children, measure]);

  function nudge(dir: -1 | 1) {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(120, Math.round(el.clientWidth * 0.6));
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  }

  return (
    <div
      className={cn(
        "scrollable-tabs-wrap relative flex min-w-0 max-w-full items-center overflow-hidden",
        className,
      )}
    >
      {canLeft ? (
        <button
          type="button"
          className="scrollable-tabs-nudge scrollable-tabs-nudge-left"
          aria-label="Scroll tabs left"
          onClick={() => nudge(-1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
      <div
        ref={scrollerRef}
        className={cn(
          "flex min-w-0 max-w-full flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          listClassName,
        )}
        onWheel={(e) => {
          const el = scrollerRef.current;
          if (!el || el.scrollWidth <= el.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
            el.scrollLeft += e.deltaY;
          }
        }}
      >
        {children}
      </div>
      {canRight ? (
        <button
          type="button"
          className="scrollable-tabs-nudge scrollable-tabs-nudge-right"
          aria-label="Scroll tabs right"
          onClick={() => nudge(1)}
        >
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <ScrollableTabStrip
    className={cn(
      "w-full rounded-full bg-secondary/75 p-1 sm:w-fit",
      className,
    )}
  >
    <TabsPrimitive.List
      ref={ref}
      className="inline-flex w-max min-w-full items-center justify-start gap-1 rounded-full text-muted-foreground sm:min-w-0"
      {...props}
    />
  </ScrollableTabStrip>
));
TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs sm:min-h-8",
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content ref={ref} className={cn("mt-3 focus-visible:outline-none", className)} {...props} />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsContent, TabsList, TabsTrigger };
