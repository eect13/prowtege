import { LayoutGrid, List } from "lucide-react";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { PhoneLayout } from "@/lib/phone-layout";

export function PhoneLayoutToggle({
  value,
  onChange,
  className,
}: {
  value: PhoneLayout;
  onChange: (next: PhoneLayout) => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "phone-layout-toggle inline-flex items-center rounded-full border border-border bg-muted p-1",
        className,
      )}
      role="group"
      aria-label="Layout"
    >
      <Tip label="Grid cards">
        <button
          type="button"
          data-phone-layout-btn
          className={cn(
            "inline-flex size-9 items-center justify-center rounded-full text-foreground/75 transition-colors",
            value === "grid" && "bg-primary text-primary-foreground shadow-xs",
          )}
          aria-label="Grid cards"
          aria-pressed={value === "grid"}
          onClick={() => onChange("grid")}
        >
          <LayoutGrid className="size-4" />
        </button>
      </Tip>
      <Tip label="List rows">
        <button
          type="button"
          data-phone-layout-btn
          className={cn(
            "inline-flex size-9 items-center justify-center rounded-full text-foreground/75 transition-colors",
            value === "list" && "bg-primary text-primary-foreground shadow-xs",
          )}
          aria-label="List rows"
          aria-pressed={value === "list"}
          onClick={() => onChange("list")}
        >
          <List className="size-4" />
        </button>
      </Tip>
    </div>
  );
}
