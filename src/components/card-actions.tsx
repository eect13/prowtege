import { MoreVertical } from "lucide-react";
import { useRef, type MouseEvent, type TouchEvent } from "react";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * Reliable 1-tap `⋯` trigger for mobile & card headers (replaces flaky swipe gestures).
 * Stops click/pointer propagation so tapping `⋯` does not open the card itself.
 */
export function CardMoreButton({
  onMenu,
  label = "More actions",
  className,
}: {
  onMenu: (e: MouseEvent<HTMLButtonElement>) => void;
  label?: string;
  className?: string;
}) {
  return (
    <Tip label={label}>
      <button
        type="button"
        data-card-more-btn
        aria-label={label}
        className={cn(
          "card-more-btn inline-flex size-8 min-h-8 min-w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onMenu(e);
        }}
      >
        <MoreVertical className="size-4" />
      </button>
    </Tip>
  );
}

/**
 * 500ms touch long-press hook for opening a card context menu on mobile without fighting OS back swipes.
 * Cancels automatically if the finger moves more than 8px (scrolling).
 */
export function useCardLongPress(
  onTrigger: (pos: { clientX: number; clientY: number; preventDefault: () => void }) => void,
) {
  const timer = useRef<number | null>(null);
  const startPos = useRef<{ x: number; y: number } | null>(null);

  function clear() {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    startPos.current = null;
  }

  return {
    onTouchStart: (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const cx = t.clientX;
      const cy = t.clientY;
      startPos.current = { x: cx, y: cy };
      timer.current = window.setTimeout(() => {
        timer.current = null;
        startPos.current = null;
        onTrigger({ clientX: cx, clientY: cy, preventDefault: () => undefined });
      }, 480);
    },
    onTouchMove: (e: TouchEvent) => {
      if (!startPos.current || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (Math.hypot(t.clientX - startPos.current.x, t.clientY - startPos.current.y) > 8) {
        clear();
      }
    },
    onTouchEnd: clear,
    onTouchCancel: clear,
  };
}
