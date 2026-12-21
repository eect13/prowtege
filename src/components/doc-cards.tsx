import { Fragment, useRef, type MouseEvent, type ReactNode } from "react";
import { CardMoreButton, useCardLongPress } from "@/components/card-actions";
import { ListEmpty } from "@/components/list-table";
import { Money } from "@/components/money";
import { useCardLanes, useCardVirtualizer } from "@/components/use-list-virtualizer";
import { cn } from "@/lib/utils";

export function CardGrid<T>({
  items,
  empty,
  getId,
  estimateSize,
  compact,
  className,
  children,
}: {
  items: T[];
  empty: string;
  getId: (item: T) => string;
  estimateSize?: number;
  compact?: boolean;
  className?: string;
  children: (item: T) => ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const lanes = useCardLanes(compact, wrapRef);
  const virt = useCardVirtualizer(
    items.length,
    wrapRef,
    (index) => {
      const row = items[index];
      return row ? getId(row) : index;
    },
    estimateSize,
    lanes,
    items.length > 0,
  );
  if (items.length === 0) return <ListEmpty>{empty}</ListEmpty>;
  if (!virt.virtualized) {
    return (
      <div ref={wrapRef} className={cn("item-cards", className)}>
        {items.map((item) => (
          <Fragment key={getId(item)}>{children(item)}</Fragment>
        ))}
      </div>
    );
  }
  const gap = virt.gap;
  const colWidth = lanes === 1 ? "100%" : `calc((100% - ${(lanes - 1) * gap}px) / ${lanes})`;
  return (
    <div
      ref={wrapRef}
      className={cn("item-cards item-cards-virt", className)}
      style={{ height: virt.totalSize }}
    >
      {virt.items.map((v) => {
        const item = items[v.index];
        if (!item) return null;
        const colLeft =
          lanes === 1
            ? "0px"
            : `calc(${v.lane} * ((100% - ${(lanes - 1) * gap}px) / ${lanes} + ${gap}px))`;
        return (
          <div
            key={String(v.key)}
            data-index={v.index}
            ref={virt.measureElement}
            className="item-card-virt"
            style={{
              position: "absolute",
              top: 0,
              left: colLeft,
              width: colWidth,
              transform: `translateY(${Math.max(0, v.start - virt.scrollMargin)}px)`,
            }}
          >
            {children(item)}
          </div>
        );
      })}
    </div>
  );
}

export interface DocCardRow {
  id: string;
  title: string;
  meta?: string;
  amount?: number;
  /** Optional tone for the primary amount (e.g. text-credit). */
  amountClassName?: string;
  /** Optional open balance (party txn Grid). */
  open?: number | null;
  /** Optional running balance; wraps under Open when the card is narrow. */
  balance?: number | null;
  currency?: string;
  status?: ReactNode;
  /** Optional primary footer action buttons (parity with List row actions). */
  actions?: ReactNode;
  onOpen: () => void;
  onContextMenu?: (e: MouseEvent<HTMLElement>) => void;
}

export function DocCards({ rows, empty }: { empty: string; rows: DocCardRow[] }) {
  return (
    <CardGrid items={rows} empty={empty} getId={(row) => row.id}>
      {(row) => <DocCardItem row={row} />}
    </CardGrid>
  );
}

function DocCardItem({ row }: { row: DocCardRow }) {
  const longPress = useCardLongPress((pos) => {
    row.onContextMenu?.(pos as unknown as MouseEvent<HTMLElement>);
  });
  const stopBubble = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const hasFooter =
    row.amount != null || row.open != null || row.balance != null || Boolean(row.actions);
  return (
    <div
      role="button"
      tabIndex={0}
      className="item-card cursor-pointer text-left"
      onClick={row.onOpen}
      onContextMenu={row.onContextMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          row.onOpen();
        }
      }}
      {...(row.onContextMenu ? longPress : {})}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="item-card-title block min-w-0 flex-1 break-words font-medium">
          {row.title}
        </span>
        <div
          className="flex shrink-0 items-center gap-1"
          onClick={stopBubble}
          onPointerDown={stopBubble}
        >
          {row.status ? (
            <span className="inline-flex shrink-0 items-center gap-1">{row.status}</span>
          ) : null}
          {row.onContextMenu ? (
            <CardMoreButton
              onMenu={(e) => row.onContextMenu?.(e)}
              label={`Actions for ${row.title}`}
            />
          ) : null}
        </div>
      </div>
      {row.meta ? (
        <span className="item-card-meta block break-words text-muted-foreground">{row.meta}</span>
      ) : null}
      {hasFooter ? (
        <div className="item-card-footer mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border/50 pt-2">
          {row.amount != null ? (
            <Money
              amount={row.amount}
              currency={row.currency ?? ""}
              className={cn("item-card-amount font-semibold tabular-nums", row.amountClassName)}
            />
          ) : (
            <span />
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            {row.open != null || row.balance != null ? (
              <div className="item-card-meta flex flex-wrap items-baseline gap-x-3 gap-y-1 text-muted-foreground">
                {row.open != null ? (
                  <span className="whitespace-nowrap">
                    Open{" "}
                    <Money
                      amount={row.open}
                      currency={row.currency ?? ""}
                      className="font-medium text-foreground tabular-nums"
                    />
                  </span>
                ) : null}
                {row.balance != null ? (
                  <span className="item-card-balance whitespace-nowrap">
                    Balance{" "}
                    <Money
                      amount={row.balance}
                      currency={row.currency ?? ""}
                      className="font-medium text-foreground tabular-nums"
                    />
                  </span>
                ) : null}
              </div>
            ) : null}
            {row.actions ? (
              <div
                className="flex shrink-0 items-center gap-1.5"
                onClick={stopBubble}
                onPointerDown={stopBubble}
              >
                {row.actions}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
