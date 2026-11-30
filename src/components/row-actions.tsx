import { type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { stopOpen } from "@/lib/finance/open-record";
import { useNarrowUi } from "@/lib/phone-layout";

export type RowMenuItem = {
  label: string;
  onSelect: () => void;
  danger?: boolean;
};

function ItemButton({ item }: { item: RowMenuItem }) {
  return (
    <Button
      size="row"
      variant="outline"
      className={
        item.danger
          ? "shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
          : "shrink-0"
      }
      onClick={item.onSelect}
    >
      {item.label}
    </Button>
  );
}

function MoreMenu({ items }: { items: RowMenuItem[] }) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <Tip label="More actions">
        <DropdownMenuTrigger asChild>
          <Button
            size="row"
            variant="outline"
            data-row-action-btn
            aria-label="More actions"
            className="size-8 min-h-8 min-w-8 shrink-0 px-0 text-muted-foreground hover:text-foreground"
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            onClick={item.onSelect}
            className={item.danger ? "text-destructive" : undefined}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Desk: Collect / Pay / Delete (and the rest) stay on the row — lists side-scroll.
 * Phone: extras stay on the row when the cell has room; ⋯ only when it is too tight.
 */
export function RowActions({
  primary,
  primaryAsItem,
  items,
}: {
  primary?: ReactNode;
  /** Kept for callsite compatibility; narrow mode always renders primary + ⋯ menu cleanly without ResizeObserver. */
  primaryAsItem?: RowMenuItem;
  items?: RowMenuItem[];
}) {
  const phone = useNarrowUi();
  const extra = (items ?? []).filter(Boolean);

  if (!phone) {
    return (
      <div
        className="flex w-max min-w-max flex-nowrap items-center justify-end gap-1"
        onClick={stopOpen}
        onPointerDown={stopOpen}
      >
        {primary ?? null}
        {extra.map((item) => (
          <ItemButton key={item.label} item={item} />
        ))}
      </div>
    );
  }

  const menuItems = extra.length > 0 ? extra : primaryAsItem ? [primaryAsItem] : [];
  return (
    <div
      className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1"
      onClick={stopOpen}
      onPointerDown={stopOpen}
    >
      {primary ?? null}
      {menuItems.length > 0 ? <MoreMenu items={menuItems} /> : null}
    </div>
  );
}

/** Delete-only row control — desk button, phone ⋯ via RowActions. */
export function RowDeleteButton({ onDelete, label = "Delete" }: { onDelete: () => void; label?: string }) {
  return <RowActions items={[{ label, onSelect: onDelete, danger: true }]} />;
}
