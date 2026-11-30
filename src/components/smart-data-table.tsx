import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from "react";
import { CardGrid } from "@/components/doc-cards";
import { ListToolbar } from "@/components/filter-pills";
import { ListFilters, applySortValue, type FilterSelect } from "@/components/list-filters";
import { listColClass, listColWidthStyle, listTableStyle } from "@/components/list-table";
import { ListViewMenu } from "@/components/list-view-menu";
import { SortHeader } from "@/components/sort-header";
import { alignClass, useColAligns } from "@/components/use-col-aligns";
import { useColVisible, visibleTableWidth, viewColumnExtra } from "@/components/column-chips";
import { useColWidths } from "@/components/use-col-widths";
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
  footnote,
  renderCard,
  onRowClick,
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
  footnote?: ReactNode;
  renderCard: (row: T) => SmartGridCard;
  onRowClick?: (row: T) => void;
}) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [layout, setLayout] = useListView(storageKey);

  const colIds = useMemo(() => columns.map((c) => c.id), [columns]);
  const chips = useMemo(() => columns.map((c) => ({ id: c.id, label: c.label })), [columns]);
  const defaultWidths = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of columns) out[c.id] = c.defaultWidth;
    return out;
  }, [columns]);

  const vis = useColVisible(`${storageKey}-vis`, colIds);
  const visibleColumns = useMemo(() => columns.filter((c) => vis.on[c.id] !== false), [columns, vis.on]);
  const visibleIdSet = useMemo(() => new Set(visibleColumns.map((c) => c.id)), [visibleColumns]);
  const cols = useColWidths(`${storageKey}-cols`, defaultWidths);
  const colAligns = useColAligns(`${storageKey}-aligns`, colIds);
  const gridRef = useRef<HTMLDivElement>(null);

  const q = deferredQuery.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? rows.filter((r) => searchText(r).toLowerCase().includes(q)) : rows),
    [rows, q, searchText],
  );

  const getters = useMemo(() => {
    const out: Record<string, (r: T) => string | number> = {};
    for (const c of columns) {
      if (c.sortValue) out[c.id] = c.sortValue;
    }
    return out;
  }, [columns]);

  const sort = useEntrySort(filtered, defaultSortKey, getters, defaultSortDir);
  const sortOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    for (const c of columns) {
      if (!c.sortValue) continue;
      opts.push({ value: `${c.id}:asc`, label: `${c.label} (A–Z / low–high)` });
      opts.push({ value: `${c.id}:desc`, label: `${c.label} (Z–A / high–low)` });
    }
    return opts;
  }, [columns]);

  const rowIds = useMemo(() => sort.sorted.map((r, i) => rowKey(r, i)), [sort.sorted, rowKey]);
  const pointer = useTableKeyboardFocus({ ids: rowIds });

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

      <ListToolbar query={query} onQuery={setQuery} placeholder={searchPlaceholder} label={title ? `Search ${title}` : "Search table"}>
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
            getId={(row) => rowKey(row, sort.sorted.indexOf(row))}
          >
            {(row) => {
              const card = renderCard(row);
              return (
                <div
                  role={onRowClick ? "button" : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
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
                    onRowClick && "cursor-pointer hover:border-foreground/30 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{card.title}</p>
                      {card.subtitle ? (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">{card.subtitle}</p>
                      ) : null}
                    </div>
                    {card.badge ? <div className="shrink-0">{card.badge}</div> : null}
                  </div>
                  {card.details && card.details.length > 0 ? (
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border/60 pt-2 text-xs">
                      {card.details.map((d) => (
                        <div key={d.label} className="min-w-0">
                          <dt className="text-[11px] text-muted-foreground">{d.label}</dt>
                          <dd className="truncate font-medium tabular-nums text-foreground">{d.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  {card.amount ? (
                    <div className="flex items-center justify-between border-t border-border/60 pt-2 text-sm font-medium tabular-nums">
                      <span className="text-xs font-normal text-muted-foreground">Total</span>
                      <span>{card.amount}</span>
                    </div>
                  ) : null}
                </div>
              );
            }}
          </CardGrid>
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
                  <td className="px-4 py-6 text-center text-muted-foreground" colSpan={Math.max(1, visibleColumns.length)}>
                    {empty}
                  </td>
                </tr>
              ) : (
                sort.sorted.map((row, idx) => {
                  const id = rowKey(row, idx);
                  return (
                    <tr
                      key={id}
                      className={cn("border-b border-border/70 last:border-0", onRowClick && "cursor-pointer hover:bg-muted/40")}
                      data-focused={pointer.activeId === id ? "true" : undefined}
                      data-row-id={id}
                      aria-current={pointer.activeId === id ? "true" : undefined}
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
          {footnote ? <div className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">{footnote}</div> : null}
        </div>
      )}
    </div>
  );
}
