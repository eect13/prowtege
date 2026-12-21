import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { CardMoreButton } from "@/components/card-actions";
import { CardGrid } from "@/components/doc-cards";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue, type FilterSelect } from "@/components/list-filters";
import { listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ListViewMenu } from "@/components/list-view-menu";
import { SortHeader } from "@/components/sort-header";
import { alignClass, useColAligns } from "@/components/use-col-aligns";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { useColWidths } from "@/components/use-col-widths";
import { useListVirtualizer, VirtPad } from "@/components/use-list-virtualizer";
import { useTableKeyboardFocus } from "@/components/use-table-keyboard-focus";
import { useListView } from "@/components/view-toggle";
import { fitColumnWidth } from "@/lib/finance/fit-column";
import { useEntrySort } from "@/lib/finance/sort";
import { cn } from "@/lib/utils";

export interface SmartColDef<T> {
  id: string;
  label: string;
  defaultWidth: number;
  fill?: boolean;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
  cellClassName?: string;
}

export interface SmartGridCard {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  amount?: ReactNode;
  /** Label for the footer metric (defaults to "Total" when omitted). */
  amountLabel?: string;
  actions?: ReactNode;
  details?: Array<{ label: string; value: ReactNode }>;
}

export function SmartDataTable<T>({
  storageKey,
  title,
  note,
  actions,
  rows,
  rowKey,
  columns,
  defaultSortKey,
  defaultSortDir = "asc",
  searchPlaceholder = "Search…",
  searchText,
  selects,
  onClearFilters,
  empty = "No rows to show.",
  footer,
  gridFooter,
  footnote,
  renderCard,
  onRowClick,
  onCardContextMenu,
  onViewChange,
}: {
  storageKey: string;
  title?: string;
  note?: string;
  actions?: ReactNode;
  rows: T[];
  rowKey: (row: T, index: number) => string;
  columns: SmartColDef<T>[];
  defaultSortKey: string;
  defaultSortDir?: "asc" | "desc";
  searchPlaceholder?: string;
  searchText: (row: T) => string;
  selects?: FilterSelect[];
  onClearFilters?: () => void;
  empty?: string;
  footer?: ReactNode | ((visibleIds: Set<string>) => ReactNode);
  gridFooter?: ReactNode;
  footnote?: ReactNode;
  renderCard: (row: T) => SmartGridCard;
  onRowClick?: (row: T) => void;
  onCardContextMenu?: (e: MouseEvent, row: T) => void;
  onViewChange?: (state: { sorted: T[]; visible: Record<string, boolean> }) => void;
}) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [layout, setLayout] = useListView(storageKey);

  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const searchTextRef = useRef(searchText);
  searchTextRef.current = searchText;
  const rowKeyRef = useRef(rowKey);
  rowKeyRef.current = rowKey;
  const onRowClickRef = useRef(onRowClick);
  onRowClickRef.current = onRowClick;
  const onViewChangeRef = useRef(onViewChange);
  onViewChangeRef.current = onViewChange;

  const colSig = JSON.stringify(
    columns.map((c) => ({
      id: c.id,
      label: c.label,
      defaultWidth: c.defaultWidth,
      sortable: Boolean(c.sortValue),
    })),
  );
  const colMeta = useMemo(
    () =>
      JSON.parse(colSig) as Array<{
        id: string;
        label: string;
        defaultWidth: number;
        sortable: boolean;
      }>,
    [colSig],
  );
  const colIds = useMemo(() => colMeta.map((c) => c.id), [colMeta]);
  const chips = useMemo(() => colMeta.map((c) => ({ id: c.id, label: c.label })), [colMeta]);
  const defaultWidths = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of colMeta) out[c.id] = c.defaultWidth;
    return out;
  }, [colMeta]);

  const vis = useColVisible(`${storageKey}-vis`, colIds);
  const visibleColumns = useMemo(
    () => columns.filter((c) => vis.on[c.id] !== false),
    [columns, vis.on],
  );
  const visibleIdSet = useMemo(() => new Set(visibleColumns.map((c) => c.id)), [visibleColumns]);
  const cols = useColWidths(`${storageKey}-cols`, defaultWidths);
  const colAligns = useColAligns(`${storageKey}-aligns`, colIds);
  const gridRef = useRef<HTMLDivElement>(null);

  const q = deferredQuery.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? rows.filter((r) => searchTextRef.current(r).toLowerCase().includes(q)) : rows),
    [rows, q],
  );

  const getters = useMemo(() => {
    const out: Record<string, (r: T) => string | number> = {};
    for (const c of colMeta) {
      if (c.sortable) {
        const colId = c.id;
        out[colId] = (r: T) => {
          const cur = columnsRef.current.find((x) => x.id === colId);
          return cur?.sortValue ? cur.sortValue(r) : "";
        };
      }
    }
    return out;
  }, [colMeta]);

  const sort = useEntrySort(filtered, defaultSortKey, getters, defaultSortDir);
  const sortOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    for (const c of colMeta) {
      if (!c.sortable) continue;
      opts.push({ value: `${c.id}:asc`, label: `${c.label} (A–Z / low–high)` });
      opts.push({ value: `${c.id}:desc`, label: `${c.label} (Z–A / high–low)` });
    }
    return opts;
  }, [colMeta]);

  useEffect(() => {
    onViewChangeRef.current?.({ sorted: sort.sorted, visible: vis.on });
  }, [sort.sorted, vis.on]);

  const rowIds = useMemo(() => sort.sorted.map((r, i) => rowKeyRef.current(r, i)), [sort.sorted]);
  const rowIndexMap = useMemo(() => {
    const map = new WeakMap<object, number>();
    sort.sorted.forEach((r, i) => {
      if (r && typeof r === "object") map.set(r as object, i);
    });
    return map;
  }, [sort.sorted]);
  const sortedRef = useRef(sort.sorted);
  sortedRef.current = sort.sorted;
  const rowIdsRef = useRef(rowIds);
  rowIdsRef.current = rowIds;
  const pointer = useTableKeyboardFocus({
    ids: rowIds,
    onOpen: (id) => {
      const idx = rowIdsRef.current.indexOf(id);
      if (idx >= 0) {
        const row = sortedRef.current[idx];
        if (row !== undefined) onRowClickRef.current?.(row);
      }
    },
  });
  const virtActive = layout === "list" && sort.sorted.length > 60;
  const listVirt = useListVirtualizer(
    sort.sorted.length,
    gridRef,
    (index) => rowIds[index] ?? index,
    44,
    virtActive,
  );

  function fitOne(id: string, label: string) {
    const table = gridRef.current?.querySelector("table");
    if (!table) return;
    cols.setWidth(id, fitColumnWidth({ table, selector: `td[data-col="${id}"]`, header: label }));
  }

  function fitAll() {
    for (const c of visibleColumns) fitOne(c.id, c.label);
  }

  return (
    <div className="space-y-2.5">
      {title || note || actions ? (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            {title ? <p className="text-sm font-medium">{title}</p> : null}
            {note ? <p className="mt-0.5 text-xs text-muted-foreground">{note}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </div>
      ) : null}

      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder={searchPlaceholder}
        label={title ? `Search ${title}` : "Search table"}
      >
        <ListFilters
          selects={selects}
          sortValue={sortOptions.length > 0 ? `${sort.key}:${sort.dir}` : undefined}
          sortOptions={sortOptions.length > 0 ? sortOptions : undefined}
          onSort={sortOptions.length > 0 ? (v) => applySortValue(sort.set, v) : undefined}
          onClear={() => {
            setQuery("");
            onClearFilters?.();
          }}
        />
        <ListViewMenu
          layout={layout}
          onLayout={setLayout}
          hiddenCount={layout === "list" ? vis.hiddenCount : undefined}
          extra={layout === "list" ? viewColumnExtra(chips, vis) : undefined}
          onFitAll={layout === "list" ? fitAll : undefined}
          onResetWidths={layout === "list" ? cols.resetWidths : undefined}
        />
      </ListToolbar>

      {layout === "grid" ? (
        <div className="space-y-2">
          <CardGrid
            items={sort.sorted}
            empty={empty}
            getId={(row) => {
              const i = row && typeof row === "object" ? (rowIndexMap.get(row as object) ?? 0) : 0;
              return rowIds[i] ?? rowKey(row, i);
            }}
          >
            {(row) => {
              const card = renderCard(row);
              return (
                <div
                  role={onRowClick ? "button" : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  onContextMenu={onCardContextMenu ? (e) => onCardContextMenu(e, row) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onRowClick(row);
                          }
                        }
                      : undefined
                  }
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    "item-card flex h-full flex-col justify-between gap-2.5 rounded-2xl border border-border/80 bg-card p-3.5 elevation",
                    onRowClick &&
                      "cursor-pointer hover:border-foreground/30 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{card.title}</p>
                      {card.subtitle ? (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {card.subtitle}
                        </p>
                      ) : null}
                    </div>
                    {card.badge || onCardContextMenu ? (
                      <div className="flex shrink-0 items-center gap-1">
                        {card.badge}
                        {onCardContextMenu ? (
                          <CardMoreButton
                            onMenu={(e) => onCardContextMenu(e, row)}
                            label="More actions"
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {card.details && card.details.length > 0 ? (
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border/60 pt-2 text-xs">
                      {card.details.map((d) => (
                        <div key={d.label} className="min-w-0">
                          <dt className="text-[11px] text-muted-foreground">{d.label}</dt>
                          <dd className="truncate font-medium tabular-nums text-foreground">
                            {d.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  {card.amount || card.actions ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-sm font-medium tabular-nums">
                      {card.amount ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="text-xs font-normal text-muted-foreground">
                            {card.amountLabel ?? "Total"}
                          </span>
                          <span>{card.amount}</span>
                        </span>
                      ) : (
                        <span />
                      )}
                      {card.actions ? (
                        <div
                          className="ml-auto flex shrink-0 items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          {card.actions}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            }}
          </CardGrid>
          {gridFooter}
          {footnote ? <div className="px-1 text-xs text-muted-foreground">{footnote}</div> : null}
        </div>
      ) : (
        <div
          ref={pointer.bindContainer(gridRef)}
          tabIndex={0}
          className="list-grid list-scroll overflow-auto rounded-2xl table-paper elevation outline-none"
          onMouseDown={(e) => {
            const t = e.target as HTMLElement | null;
            if (t?.closest("input, textarea, select, button, a, [role='checkbox']")) return;
            (e.currentTarget as HTMLElement).focus({ preventScroll: true });
          }}
        >
          <table
            ref={cols.tableRef}
            className="text-sm"
            style={{
              ...listTableStyle(visibleTableWidth(cols.widths, vis.on)),
              minWidth: "100%",
              width: `max(100%, ${visibleTableWidth(cols.widths, vis.on)}px)`,
            }}
          >
            <colgroup>
              {visibleColumns.map((c) => (
                <col
                  key={c.id}
                  className={listColClass(c.id)}
                  style={listColWidthStyle(c.id, cols.widths[c.id] ?? c.defaultWidth, true)}
                  data-col={c.id}
                />
              ))}
            </colgroup>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                {visibleColumns.map((c) => (
                  <SortHeader
                    key={c.id}
                    label={c.label}
                    column={c.id}
                    sortKey={sort.key}
                    dir={sort.dir}
                    sortable={Boolean(c.sortValue)}
                    onToggle={c.sortValue ? sort.toggle : () => {}}
                    width={cols.widths[c.id] ?? c.defaultWidth}
                    onWidth={(n) => cols.setWidth(c.id, n)}
                    onFit={() => fitOne(c.id, c.label)}
                    align={colAligns.aligns[c.id] ?? "center"}
                    onAlign={(a) => colAligns.setAlign(c.id, a)}
                    fill={c.fill}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {sort.sorted.length === 0 ? (
                <tr>
                  <td
                    className="px-4 py-6 text-center text-muted-foreground"
                    colSpan={Math.max(1, visibleColumns.length)}
                  >
                    {empty}
                  </td>
                </tr>
              ) : virtActive ? (
                <>
                  <VirtPad height={listVirt.padTop} colSpan={Math.max(1, visibleColumns.length)} />
                  {listVirt.items.map((v) => {
                    const row = sort.sorted[v.index];
                    if (!row) return null;
                    const id = rowIds[v.index] ?? rowKey(row, v.index);
                    return (
                      <tr
                        key={id}
                        className={cn(
                          "border-b border-border/70 last:border-0",
                          onRowClick && "cursor-pointer hover:bg-muted/40",
                        )}
                        data-focused={pointer.activeId === id ? "true" : undefined}
                        data-row-id={id}
                        aria-current={pointer.activeId === id ? "true" : undefined}
                        onContextMenu={
                          onCardContextMenu
                            ? (e) => {
                                pointer.setActiveId(id);
                                onCardContextMenu(e, row);
                              }
                            : undefined
                        }
                        onClick={() => {
                          pointer.setActiveId(id);
                          onRowClick?.(row);
                        }}
                      >
                        {visibleColumns.map((c) => {
                          const a = colAligns.aligns[c.id] ?? "center";
                          return (
                            <td
                              key={c.id}
                              className={cn("px-4 py-2.5", alignClass(a), c.cellClassName)}
                              data-col={c.id}
                              data-align={a}
                            >
                              {c.render(row)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  <VirtPad
                    height={listVirt.padBottom}
                    colSpan={Math.max(1, visibleColumns.length)}
                  />
                </>
              ) : (
                sort.sorted.map((row, idx) => {
                  const id = rowIds[idx] ?? rowKey(row, idx);
                  return (
                    <tr
                      key={id}
                      className={cn(
                        "border-b border-border/70 last:border-0",
                        onRowClick && "cursor-pointer hover:bg-muted/40",
                      )}
                      data-focused={pointer.activeId === id ? "true" : undefined}
                      data-row-id={id}
                      aria-current={pointer.activeId === id ? "true" : undefined}
                      onContextMenu={
                        onCardContextMenu
                          ? (e) => {
                              pointer.setActiveId(id);
                              onCardContextMenu(e, row);
                            }
                          : undefined
                      }
                      onClick={() => {
                        pointer.setActiveId(id);
                        onRowClick?.(row);
                      }}
                    >
                      {visibleColumns.map((c) => {
                        const a = colAligns.aligns[c.id] ?? "center";
                        return (
                          <td
                            key={c.id}
                            className={cn("px-4 py-2.5", alignClass(a), c.cellClassName)}
                            data-col={c.id}
                            data-align={a}
                          >
                            {c.render(row)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
              {typeof footer === "function" ? footer(visibleIdSet) : footer}
            </tbody>
          </table>
          {footnote ? (
            <div className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
              {footnote}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
