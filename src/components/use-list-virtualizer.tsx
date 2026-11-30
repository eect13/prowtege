import { observeElementRect, useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { getWorkspaceScrollElement, listScrollMargin } from "@/lib/workspace-scroll";

/** Prevent initial 0-height collapsed table/grid containers from deadlocking virtual range at 0 rows. */
export function observeNonZeroElementRect(
  instance: Virtualizer<HTMLElement, Element>,
  cb: (rect: { width: number; height: number }) => void,
) {
  return observeElementRect(instance, (rect) => {
    const fallbackH = Math.max(
      instance.scrollElement?.clientHeight ?? 0,
      getWorkspaceScrollElement()?.clientHeight ?? 0,
      640,
    );
    cb({
      width: rect.width > 0 ? rect.width : Math.max(instance.scrollElement?.clientWidth ?? 0, 320),
      height: rect.height >= 48 ? rect.height : fallbackH,
    });
  });
}

/** Match CSS `--list-cell-py` (Comfortable 0.75rem). Compact density removed. */
export const LIST_CELL_PY_REM = 0.75;

/** Match CSS `--list-card-gap` (`0.75rem` = 12px). */
export const LIST_CARD_GAP_REM = 0.75;

/** Inter-card virt gap from `--list-card-gap` — one helper for Register / Reconcile / CardGrid. */
export function cardVirtGapPx(rootFontPx = 16): number {
  return Math.round(LIST_CARD_GAP_REM * rootFontPx);
}

/** List-row estimate — desk Comfortable ~48; narrow +4. */
export function listRowEstimateSize(narrow = false): number {
  return narrow ? 52 : 48;
}

/**
 * Grid card estimate. Default base 110 matches CardGrid; Register/Reconcile pass
 * 148 / 168. Density is Comfortable-only.
 */
export function cardEstimateSize(baseComfortable = 110): number {
  return baseComfortable;
}

/** ListCard (capped overflow-y) is the Y scroller; otherwise workspace, like Register.
 * Walk ancestors — CardGrid lives inside `.party-pane-list` (max-height + overflow auto),
 * so using only the wrap node bound virt to the workspace and painted a huge empty pad.
 */
function resolveScrollParent(node: HTMLElement | null): HTMLElement | null {
  const workspace = getWorkspaceScrollElement();
  if (!node || typeof getComputedStyle === "undefined") return workspace;
  let el: HTMLElement | null = node;
  while (el && el !== workspace) {
    if (!el.classList.contains("page-scroll-x")) {
      const style = getComputedStyle(el);
      const canY = style.overflowY === "auto" || style.overflowY === "scroll";
      if (canY) {
        const maxH = style.maxHeight;
        const capped = maxH !== "none" && maxH !== "" && Number.parseFloat(maxH) > 0;
        if (capped) return el;
      }
    }
    el = el.parentElement;
  }
  return workspace;
}

/**
 * Register-style windowing for ListCard / in-flow tables. Do not use on Register.
 * Live node when that node is the Y scroller; otherwise workspace so first paint
 * is not empty. Measure only when count / size / scroller change — never on virt
 * identity (that loops). getItemKey and estimateSize are read from refs so
 * parent identity changes do not rebuild the range.
 */
export function useListVirtualizer(
  count: number,
  scrollRef: RefObject<HTMLElement | null>,
  getItemKey: (index: number) => string | number,
  estimateSize?: number,
  enabled = true,
) {
  const resolvedSize = estimateSize ?? listRowEstimateSize();
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const keyRef = useRef(getItemKey);
  keyRef.current = getItemKey;
  const sizeRef = useRef(resolvedSize);
  sizeRef.current = resolvedSize;
  const stableEstimateSize = useCallback(() => sizeRef.current, []);
  const stableItemKey = useCallback((index: number) => keyRef.current(index), []);
  useLayoutEffect(() => {
    const scroller = resolveScrollParent(scrollRef.current);
    setScrollEl((prev) => (prev === scroller ? prev : scroller));
  }, [scrollRef, enabled, count]);
  const getScrollElement = useCallback(
    () => scrollEl ?? resolveScrollParent(scrollRef.current),
    [scrollEl, scrollRef],
  );
  const virt = useVirtualizer({
    count,
    enabled,
    getScrollElement,
    initialRect: { width: 1200, height: 640 },
    observeElementRect: observeNonZeroElementRect,
    estimateSize: stableEstimateSize,
    overscan: 12,
    getItemKey: stableItemKey,
    useFlushSync: false,
  });
  useEffect(() => {
    if (!enabled) return;
    virt.measure();
    // Layout / count / size / scroller — virt identity would remeasure every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, resolvedSize, scrollEl, enabled]);
  const rawItems = virt.getVirtualItems();
  const fallbackEmpty = enabled && count > 0 && rawItems.length === 0;
  const items = fallbackEmpty
    ? Array.from({ length: Math.min(count, 25) }, (_, i) => ({
        index: i,
        key: keyRef.current(i),
        start: i * resolvedSize,
        end: (i + 1) * resolvedSize,
        size: resolvedSize,
        lane: 0,
      }))
    : rawItems;
  const first = items[0];
  const last = items[items.length - 1];
  return {
    items,
    padTop: first ? first.start : 0,
    padBottom: fallbackEmpty
      ? Math.max(0, (count - items.length) * resolvedSize)
      : last
        ? Math.max(0, virt.getTotalSize() - last.end)
        : 0,
  };
}

export function VirtPad({ height, colSpan }: { height: number; colSpan: number }) {
  if (height <= 0) return null;
  return (
    <tr aria-hidden>
      <td colSpan={colSpan} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );
}

export function cardLaneCount(width: number, compact?: boolean): number {
  if (compact) return 1;
  if (typeof window !== "undefined" && window.innerWidth < 768) return 1;
  if (width >= 1040) return 3;
  if (width >= 620) return 2;
  return 1;
}

/** Measure container width (or workspace width) so CardGrid columns match actual available width. */
export function useCardLanes(compact?: boolean, containerRef?: RefObject<HTMLElement | null>): number {
  const [lanes, setLanes] = useState(() =>
    cardLaneCount(typeof window !== "undefined" ? window.innerWidth : 390, compact),
  );
  useLayoutEffect(() => {
    const read = () => {
      if (compact) {
        setLanes(1);
        return;
      }
      const el = containerRef?.current ?? getWorkspaceScrollElement();
      const w = el?.clientWidth ?? (typeof window !== "undefined" ? window.innerWidth : 390);
      setLanes(cardLaneCount(w, false));
    };
    read();
    const el = containerRef?.current;
    const ws = getWorkspaceScrollElement();
    const ro = typeof ResizeObserver !== "undefined" && (el || ws) ? new ResizeObserver(read) : null;
    if (el) ro?.observe(el);
    if (ws && ws !== el) ro?.observe(ws);
    window.addEventListener("resize", read);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", read);
    };
  }, [compact, containerRef]);
  return compact ? 1 : lanes;
}

/**
 * Window Grid cards against the workspace (or a capped scroller).
 * Register / Reconcile keep their own virt — do not use this there.
 */
export function useCardVirtualizer(
  count: number,
  scrollRef: RefObject<HTMLElement | null>,
  getItemKey: (index: number) => string | number,
  estimateSize?: number,
  lanes = 1,
  enabled = true,
) {
  const resolvedSize = estimateSize ?? cardEstimateSize();
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const keyRef = useRef(getItemKey);
  keyRef.current = getItemKey;
  const sizeRef = useRef(resolvedSize);
  sizeRef.current = resolvedSize;
  const stableEstimateSize = useCallback(() => sizeRef.current, []);
  const stableItemKey = useCallback((index: number) => keyRef.current(index), []);
  useLayoutEffect(() => {
    const node = scrollRef.current;
    const scroller = resolveScrollParent(node);
    setScrollEl((prev) => (prev === scroller ? prev : scroller));
    const measureMargin = () => {
      const next = listScrollMargin(scrollRef.current, scroller);
      setScrollMargin((prev) => (Math.abs(prev - next) < 1 ? prev : next));
    };
    measureMargin();
    if (!enabled) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureMargin) : null;
    if (scroller) ro?.observe(scroller);
    window.addEventListener("resize", measureMargin);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measureMargin);
    };
  }, [scrollRef, enabled, count, lanes]);
  const getScrollElement = useCallback(
    () => scrollEl ?? resolveScrollParent(scrollRef.current),
    [scrollEl, scrollRef],
  );
  const laneCount = Math.max(1, lanes);
  const gapPx = cardVirtGapPx();
  const virt = useVirtualizer({
    count,
    enabled,
    getScrollElement,
    initialRect: { width: 1200, height: 640 },
    observeElementRect: observeNonZeroElementRect,
    estimateSize: stableEstimateSize,
    overscan: 8,
    lanes: laneCount,
    gap: gapPx,
    getItemKey: stableItemKey,
    scrollMargin,
    useFlushSync: false,
  });
  useEffect(() => {
    if (!enabled) return;
    virt.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, resolvedSize, scrollEl, enabled, laneCount, gapPx]);
  return {
    items: virt.getVirtualItems(),
    totalSize: virt.getTotalSize(),
    scrollMargin,
    gap: gapPx,
    measureElement: virt.measureElement,
  };
}
