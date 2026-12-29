import * as SheetPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import * as React from "react";
import { keepFloatingPickerOutside, syncVisualViewportCss } from "@/lib/place-fixed";
import { cn } from "@/lib/utils";

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;

export function SheetContent({
  className,
  children,
  side = "left",
  onPointerDownOutside,
  onInteractOutside,
  onFocusOutside,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & { side?: "left" | "right" | "bottom" }) {
  React.useEffect(() => syncVisualViewportCss(), []);
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)] backdrop-blur-[2px]" />
      <SheetPrimitive.Content
        className={cn(
          "fixed z-50 flex min-h-0 flex-col overflow-hidden overscroll-contain",
          side === "bottom"
            ? "inset-x-0 bottom-0 max-h-[min(85dvh,calc(var(--vvh,100dvh)-0.75rem),40rem)] w-full rounded-t-2xl bg-card text-card-foreground sheet-bottom-panel pb-[max(1rem,env(safe-area-inset-bottom,0px))] pt-3"
            : "h-dvh max-h-[var(--vvh,100dvh)] w-[min(18rem,100%)] bg-sidebar text-sidebar-foreground sheet-panel pb-[max(1.25rem,env(safe-area-inset-bottom,0px))]",
          side === "left" && "inset-y-0 left-0",
          side === "right" && "inset-y-0 right-0",
          className,
        )}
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
        {/* Guaranteed status-bar clearance when env(safe-area) is 0 on Android WebView */}
        <div className="sheet-sat shrink-0" aria-hidden />
        {side === "bottom" ? (
          <div className="mx-auto mb-2 h-1 w-9 shrink-0 rounded-full bg-border/70" aria-hidden />
        ) : null}
        {children}
        {side !== "bottom" ? (
          <SheetPrimitive.Close className="sheet-close-btn sheet-close absolute top-3 right-3 z-30 inline-flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            <X className="size-4" />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        ) : null}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}
