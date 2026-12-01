import { observeElementRect, useVirtualizer, useWindowVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { getWorkspaceScrollElement, listScrollMargin } from "@/lib/workspace-scroll";

const CARD_VIRT_THRESHOLD = 60;

function isWorkspaceWindowScrolled(): boolean {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") return false;
  if (document.documentElement.dataset.stickyHeader === "off") return true;
  const ws = getWorkspaceScrollElement();
  if (!ws) return true;
  const overflowY = getComputedStyle(ws).overflowY;
  return overflowY === "visible" || overflowY === "clip";
}

function windowScrollMargin(node: HTMLElement | null): number {
  if (!node || typeof window === "undefined") return 0;
  return Math.max(0, node.getBoundingClientRect().top + window.scrollY);
}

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
function resolveScrollMode(node: HTMLElement | null): { el: HTMLElement | null; useWindow: boolean } {
  const workspace = getWorkspaceScrollElement();
  if (!node || typeof getComputedStyle === "undefined") {
    return isWorkspaceWindowScrolled() ? { el: null, useWindow: true } : { el: workspace, useWindow: false };
  }
  let el: HTMLElement | null = node;
  while (el && el !== workspace) {
    if (!el.classList.contains("page-scroll-x")) {
      const style = getComputedStyle(el);
      const canY = style.overflowY === "auto" || style.overflowY === "scroll";
      if (canY) {
        const maxH = style.maxHeight;
        const capped = maxH !== "none" && maxH !== "" && Number.parseFloat(maxH) > 0;
        if (capped) return { el, useWindow: false };
      }
    }
    el = el.parentElement;
  }
  if (isWorkspaceWindowScrolled()) return { el: null, useWindow: true };
  return { el: workspace, useWindow: false };
}

/**
 * Register-style windowing for ListCard / in-flow tables. Do not use on Register.
 * Live node when that node is the Y scroller; otherwise workspace or window.
 */
export function useListVirtualizer(
  count: number,
  scrollRef: RefObject<HTMLElement | null>,
  getItemKey: (index: number) => string | number,
  estimateSize?: number,
  enabled = true,
) {
  const resolvedSize = estimateSize ?? listRowEstimateSize();
  const [scrollMode, setScrollMode] = useState<{ el: HTMLElement | null; useWindow: boolean }>({
    el: null,
    useWindow: false,
  });
  const keyRef = useRef(getItemKey);
  keyRef.current = getItemKey;
  const sizeRef = useRef(resolvedSize);
  sizeRef.current = resolvedSize;
  const stableEstimateSize = useCallback(() => sizeRef.current, []);
  const stableItemKey = useCallback((index: number) => keyRef.current(index), []);
  useLayoutEffect(() => {
    const sync = () => {
      const next = resolveScrollMode(scrollRef.current);
      setScrollMode((prev) =>
        prev.el === next.el && prev.useWindow === next.useWindow ? prev : next,
      );
    };
    sync();
    if (typeof document === "undefined") return;
    const mo = new MutationObserver(sync);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-sticky-header"] });
    return () => mo.disconnect();
  }, [scrollRef, enabled, count]);
  const getScrollElement = useCallback(
    () => scrollMode.el ?? resolveScrollMode(scrollRef.current).el,
    [scrollMode.el, scrollRef],
  );
  const elVirt = useVirtualizer({
    count,
    enabled: enabled && !scrollMode.useWindow,
    getScrollElement,
    initialRect: { width: 1200, height: 640 },
    observeElementRect: observeNonZeroElementRect,
    estimateSize: stableEstimateSize,
    overscan: 12,
    getItemKey: stableItemKey,
    useFlushSync: false,
  });
  const winVirt = useWindowVirtualizer({
    count,
    enabled: enabled && scrollMode.useWindow,
    initialRect: { width: 390, height: 800 },
    estimateSize: stableEstimateSize,
    overscan: 12,
    getItemKey: stableItemKey,
    useFlushSync: false,
  });
  const activeVirt = scrollMode.useWindow ? winVirt : elVirt;
  useEffect(() => {
    if (!enabled) return;
    activeVirt.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, resolvedSize, scrollMode.el, scrollMode.useWindow, enabled]);
  const rawItems = activeVirt.getVirtualItems();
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
        ? Math.max(0, activeVirt.getTotalSize() - last.end)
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
  const virtualized = enabled && count > CARD_VIRT_THRESHOLD;
  const resolvedSize = estimateSize ?? cardEstimateSize();
  const [scrollMode, setScrollMode] = useState<{ el: HTMLElement | null; useWindow: boolean }>({
    el: null,
    useWindow: false,
  });
  const [scrollMargin, setScrollMargin] = useState(0);
  const keyRef = useRef(getItemKey);
  keyRef.current = getItemKey;
  const sizeRef = useRef(resolvedSize);
  sizeRef.current = resolvedSize;
  const stableEstimateSize = useCallback(() => sizeRef.current, []);
  const stableItemKey = useCallback((index: number) => keyRef.current(index), []);
  useLayoutEffect(() => {
    if (!virtualized) return;
    const node = scrollRef.current;
    let mode = resolveScrollMode(node);
    const syncMode = () => {
      mode = resolveScrollMode(scrollRef.current);
      setScrollMode((prev) =>
        prev.el === mode.el && prev.useWindow === mode.useWindow ? prev : mode,
      );
      const next = mode.useWindow
        ? windowScrollMargin(scrollRef.current)
        : listScrollMargin(scrollRef.current, mode.el);
      setScrollMargin((prev) => (Math.abs(prev - next) < 1 ? prev : next));
    };
    syncMode();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncMode) : null;
    if (mode.el) ro?.observe(mode.el);
    if (node) ro?.observe(node);
    const ws = getWorkspaceScrollElement();
    if (ws && ws !== mode.el) ro?.observe(ws);
    if (typeof document !== "undefined" && document.body) ro?.observe(document.body);
    const mo =
      typeof document !== "undefined"
        ? new MutationObserver(syncMode)
        : null;
    if (mo && typeof document !== "undefined") {
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-sticky-header"] });
    }
    window.addEventListener("resize", syncMode);
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", syncMode);
    };
  }, [scrollRef, virtualized, count, lanes]);
  const getScrollElement = useCallback(
    () => scrollMode.el ?? resolveScrollMode(scrollRef.current).el,
    [scrollMode.el, scrollRef],
  );
  const laneCount = Math.max(1, lanes);
  const gapPx = cardVirtGapPx();
  const elVirt = useVirtualizer({
    count,
    enabled: virtualized && !scrollMode.useWindow,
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
  const winVirt = useWindowVirtualizer({
    count,
    enabled: virtualized && scrollMode.useWindow,
    initialRect: { width: 390, height: 800 },
    estimateSize: stableEstimateSize,
    overscan: 8,
    lanes: laneCount,
    gap: gapPx,
    getItemKey: stableItemKey,
    scrollMargin,
    useFlushSync: false,
  });
  const activeVirt = scrollMode.useWindow ? winVirt : elVirt;
  useEffect(() => {
    if (!virtualized) return;
    activeVirt.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, resolvedSize, scrollMode.el, scrollMode.useWindow, virtualized, laneCount, gapPx]);
  const rawItems = virtualized ? activeVirt.getVirtualItems() : [];
  const fallbackEmpty = virtualized && count > 0 && rawItems.length === 0;
  const items = fallbackEmpty
    ? Array.from({ length: Math.min(count, 25) }, (_, i) => {
        const row = Math.floor(i / laneCount);
        const lane = i % laneCount;
        const step = resolvedSize + gapPx;
        return {
          index: i,
          key: keyRef.current(i),
          start: scrollMargin + row * step,
          end: scrollMargin + row * step + resolvedSize,
          size: resolvedSize,
          lane,
        };
      })
    : rawItems;
  const totalSize = fallbackEmpty
    ? Math.ceil(count / laneCount) * (resolvedSize + gapPx)
    : virtualized
      ? activeVirt.getTotalSize()
      : 0;
  return {
    virtualized,
    items,
    totalSize,
    scrollMargin,
    gap: gapPx,
    measureElement: activeVirt.measureElement,
  };
}
