import { useEffect, useMemo, useState } from "react";

const DEFAULT_VIEWPORT = 600;

/** Which rows to draw for a scroll position, and the empty space that stands in for the others. */
export function windowRange(input: {
  total: number;
  rowHeight: number;
  overscan: number;
  scrollTop: number;
  viewportHeight: number;
}) {
  const { total, rowHeight, overscan, scrollTop, viewportHeight } = input;
  const endIndex = Math.min(
    total,
    Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan,
  );
  // Kept at or below endIndex: a filter can shorten the list before the browser corrects scrollTop.
  const startIndex = Math.min(
    endIndex,
    Math.max(0, Math.floor(scrollTop / rowHeight) - overscan),
  );
  return {
    startIndex,
    endIndex,
    topSpacerHeight: startIndex * rowHeight,
    bottomSpacerHeight: Math.max(0, (total - endIndex) * rowHeight),
  };
}

/**
 * Draws only the rows near the visible part of a scrolling table. Put `containerRef` on the element
 * that scrolls. It may mount later than the component, for example after the rows have loaded.
 */
export function useWindowedRows<Row>(
  rows: readonly Row[],
  rowHeight: number,
  overscan = 10,
) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT);

  useEffect(() => {
    if (!container) return;
    const onResize = () =>
      setViewportHeight(container.clientHeight || DEFAULT_VIEWPORT);
    onResize();
    setScrollTop(container.scrollTop);

    // At most one state update per animation frame.
    let frameId: number | null = null;
    const onScroll = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        setScrollTop(container.scrollTop);
      });
    };

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    if (observer) observer.observe(container);
    else window.addEventListener("resize", onResize);
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", onScroll);
      if (observer) observer.disconnect();
      else window.removeEventListener("resize", onResize);
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, [container]);

  const { startIndex, endIndex, topSpacerHeight, bottomSpacerHeight } =
    windowRange({
      total: rows.length,
      rowHeight,
      overscan,
      scrollTop,
      viewportHeight,
    });
  const visibleRows = useMemo(
    () => rows.slice(startIndex, endIndex),
    [rows, startIndex, endIndex],
  );
  return {
    /** Pass as `ref` to the scrolling element. */
    containerRef: setContainer,
    /** The scrolling element itself, or null before it is on the page. */
    container,
    viewportHeight,
    startIndex,
    visibleRows,
    topSpacerHeight,
    bottomSpacerHeight,
  };
}
