import * as PopoverPrimitive from "@radix-ui/react-popover";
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
  onPointerDownOutside,
  onInteractOutside,
  onFocusOutside,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn(
          "z-[200] w-72 max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl bg-popover p-3 text-popover-foreground elevation outline-none",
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
      />
    </PopoverPrimitive.Portal>
  );
}
