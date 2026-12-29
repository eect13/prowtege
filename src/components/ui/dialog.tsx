import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import * as React from "react";
import { keepFloatingPickerOutside, syncVisualViewportCss } from "@/lib/place-fixed";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogPortal = DialogPrimitive.Portal;

const DESK_DRAG_MQ = "(max-width: 767px), ((hover: none) and (pointer: coarse))";

function deskDialogDrag() {
  if (typeof window === "undefined") return false;
  return !window.matchMedia(DESK_DRAG_MQ).matches;
}

export function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      className={cn("fixed inset-0 z-50 bg-[var(--color-scrim)] backdrop-blur-[2px]", className)}
      {...props}
    />
  );
}

export function DialogContent({
  ref,
  className,
  overlayClassName,
  children,
  onPointerDownOutside,
  onInteractOutside,
  onFocusOutside,
  onPointerDown,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { overlayClassName?: string }) {
  const sheetRef = React.useRef<HTMLDivElement | null>(null);
  const setSheetRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      sheetRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as React.RefObject<HTMLDivElement | null>).current = node;
    },
    [ref],
  );
  const drag = React.useRef({ on: false, sx: 0, sy: 0, ox: 0, oy: 0 });
  const dragCleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => () => dragCleanupRef.current?.(), []);
  React.useEffect(() => syncVisualViewportCss(), []);

  const isFlush = /\bp-0\b/.test(typeof className === "string" ? className : "");

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    if (!deskDialogDrag()) return;
    const node = event.target;
    if (!(node instanceof Element) || !node.closest("[data-dialog-drag]")) return;
    if (node.closest("button, input, textarea, select, a, [role='button']")) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    event.preventDefault();
    dragCleanupRef.current?.();
    const ox = Number.parseFloat(sheet.style.getPropertyValue("--dialog-x") || "0") || 0;
    const oy = Number.parseFloat(sheet.style.getPropertyValue("--dialog-y") || "0") || 0;
    const rect = sheet.getBoundingClientRect();
    const minDx = 16 - rect.right + 48;
    const maxDx = window.innerWidth - 16 - rect.left - 48;
    const minDy = 16 - rect.top;
    const maxDy = window.innerHeight - 48 - rect.top;
    drag.current = { on: true, sx: event.clientX, sy: event.clientY, ox, oy };
    sheet.dataset.dragging = "true";
    function move(ev: PointerEvent) {
      if (!drag.current.on || !sheetRef.current) return;
      const dx = Math.min(maxDx, Math.max(minDx, ev.clientX - drag.current.sx));
      const dy = Math.min(maxDy, Math.max(minDy, ev.clientY - drag.current.sy));
      sheetRef.current.style.setProperty("--dialog-x", `${drag.current.ox + dx}px`);
      sheetRef.current.style.setProperty("--dialog-y", `${drag.current.oy + dy}px`);
    }
    function up() {
      drag.current.on = false;
      if (sheetRef.current) delete sheetRef.current.dataset.dragging;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      dragCleanupRef.current = null;
    }
    dragCleanupRef.current = up;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} />
      <DialogPrimitive.Content
        ref={setSheetRef}
        data-flush={isFlush ? "true" : undefined}
        className={cn(
          "dialog-sheet z-50 flex w-[calc(100%-2rem)] max-w-lg min-w-0 flex-col overflow-hidden rounded-3xl border border-border/50 bg-card text-card-foreground elevation overscroll-contain dark:border-border/40",
          !isFlush && "p-0",
          className,
        )}
        onPointerDown={(event) => {
          startDrag(event);
          onPointerDown?.(event);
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
        {isFlush ? (
          children
        ) : (
          <div className="dialog-scroll-body min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-6 pt-0 pb-6 has-[>.dialog-footer]:pb-0">
            {children}
          </div>
        )}
        <DialogPrimitive.Close className="dialog-close-btn absolute top-4 right-4 z-40 inline-flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
          <X className="size-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

export function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  if (typeof className === "string" && /\bsr-only\b/.test(className)) {
    return <div className={className} {...props} />;
  }
  return (
    <div
      data-dialog-drag
      className={cn(
        "dialog-header dialog-drag-handle sticky top-0 z-30 -mx-6 mb-4 flex flex-col items-center gap-1 border-b border-border/50 bg-card px-12 pt-5 pb-3 text-center",
        className,
      )}
      {...props}
    />
  );
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn(
        "font-display text-xl font-medium tracking-tight text-center break-words [overflow-wrap:anywhere]",
        className,
      )}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn("text-sm text-muted-foreground text-center", className)}
      {...props}
    />
  );
}

export function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "dialog-footer sticky bottom-0 z-30 -mx-6 mt-5 flex flex-row flex-wrap justify-end gap-2 border-t border-border/50 bg-card px-6 pt-3 pb-5",
        className,
      )}
      {...props}
    />
  );
}
