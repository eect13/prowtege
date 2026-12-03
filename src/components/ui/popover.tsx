import * as PopoverPrimitive from "@radix-ui/react-popover";
import { GripHorizontal, RotateCcw, X } from "lucide-react";
import * as React from "react";
import { keepFloatingPickerOutside } from "@/lib/place-fixed";
import { cn } from "@/lib/utils";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export function PopoverContent({
  className,
  align = "end",
  sideOffset = 6,
  floatTitle,
  children,
  onPointerDownOutside,
  onInteractOutside,
  onFocusOutside,
  style,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & { floatTitle?: string }) {
  const nodeRef = React.useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = React.useState({ x: 0, y: 0, floated: false });
  const dragCleanup = React.useRef<(() => void) | null>(null);

  React.useEffect(() => () => dragCleanup.current?.(), []);

  function startFloatDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const target = e.target;
    if (target instanceof Element && target.closest("button")) return;
    const el = nodeRef.current;
    if (!el) return;
    e.preventDefault();
    dragCleanup.current?.();
    const rect = el.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = offset.x;
    const oy = offset.y;
    const minDx = 8 - rect.left;
    const maxDx = window.innerWidth - 8 - rect.right;
    const minDy = 8 - rect.top;
    const maxDy = window.innerHeight - 8 - rect.bottom;
    function move(ev: PointerEvent) {
      const dx = Math.min(maxDx, Math.max(minDx, ev.clientX - sx));
      const dy = Math.min(maxDy, Math.max(minDy, ev.clientY - sy));
      setOffset({ x: ox + dx, y: oy + dy, floated: true });
    }
    function up() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      dragCleanup.current = null;
    }
    dragCleanup.current = up;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={nodeRef}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={12}
        className={cn(
          "z-[200] w-72 max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain rounded-xl bg-popover p-3 text-popover-foreground elevation outline-none",
          offset.floated
            ? "max-h-[calc(100dvh-24px)]"
            : "max-h-[min(calc(100dvh-24px),var(--radix-popover-content-available-height,calc(100dvh-24px)))]",
          className,
        )}
        style={{
          ...style,
          translate: offset.floated ? `${offset.x}px ${offset.y}px` : undefined,
        }}
        onPointerDownOutside={(event) => {
          keepFloatingPickerOutside(event);
          onPointerDownOutside?.(event);
        }}
        onInteractOutside={(event) => {
          keepFloatingPickerOutside(event);
          onInteractOutside?.(event);
        }}
        onFocusOutside={(event) => {
          keepFloatingPickerOutside(event);
          onFocusOutside?.(event);
        }}
        {...props}
      >
        {floatTitle ? (
          <div
            onPointerDown={startFloatDrag}
            title="Drag to float or move"
            className="sticky top-0 z-20 -mx-3 -mt-3 mb-2.5 flex cursor-grab items-center justify-between gap-2 border-b border-border/50 bg-popover px-3 py-2 active:cursor-grabbing"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              <GripHorizontal className="size-3.5 shrink-0 opacity-65" />
              <span className="truncate">{floatTitle}</span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              {offset.floated ? (
                <button
                  type="button"
                  aria-label="Reset position"
                  title="Dock back to button"
                  onClick={() => setOffset({ x: 0, y: 0, floated: false })}
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <RotateCcw className="size-3" />
                </button>
              ) : null}
              <PopoverPrimitive.Close
                data-popover-close=""
                aria-label="Close panel"
                className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </PopoverPrimitive.Close>
            </span>
          </div>
        ) : null}
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}
