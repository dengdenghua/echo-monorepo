import { useMemo, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface VirtualListProps<T> {
  items: readonly T[];
  itemHeight: number;
  maxHeight: number;
  overscan?: number;
  virtualThreshold?: number;
  itemKey?: (item: T, index: number) => string | number;
  renderItem: (item: T, index: number) => ReactNode;
  className?: string;
  listClassName?: string;
}

/**
 * Lightweight zero-dependency virtual list that keeps normal flex/ul rendering
 * for small lists and switches to windowed virtualization for large collections.
 */
export function VirtualList<T>({
  items,
  itemHeight,
  maxHeight,
  overscan = 6,
  virtualThreshold = 40,
  itemKey,
  renderItem,
  className,
  listClassName,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const shouldVirtualize = items.length > virtualThreshold;
  const effectiveHeight = Math.max(24, itemHeight);

  const { startIndex, endIndex, topSpacer, bottomSpacer } = useMemo(() => {
    if (!shouldVirtualize) {
      return {
        startIndex: 0,
        endIndex: items.length,
        topSpacer: 0,
        bottomSpacer: 0,
      };
    }
    const visibleCount = Math.ceil(maxHeight / effectiveHeight);
    const rawStart = Math.floor(scrollTop / effectiveHeight) - overscan;
    const start = Math.max(0, rawStart);
    const end = Math.min(items.length, start + visibleCount + overscan * 2);
    return {
      startIndex: start,
      endIndex: end,
      topSpacer: start * effectiveHeight,
      bottomSpacer: Math.max(0, (items.length - end) * effectiveHeight),
    };
  }, [effectiveHeight, items.length, maxHeight, overscan, scrollTop, shouldVirtualize]);

  if (!shouldVirtualize) {
    return (
      <div className={className} data-virtualized="false">
        <ul className={listClassName}>
          {items.map((item, idx) => (
            <li key={itemKey ? itemKey(item, idx) : idx}>{renderItem(item, idx)}</li>
          ))}
        </ul>
      </div>
    );
  }

  const visibleItems = items.slice(startIndex, endIndex);

  return (
    <div
      ref={containerRef}
      data-virtualized="true"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{ maxHeight: `${maxHeight}px` }}
      className={cn("overflow-y-auto", className)}
    >
      <ul className={listClassName} style={{ paddingTop: topSpacer, paddingBottom: bottomSpacer }}>
        {visibleItems.map((item, offset) => {
          const actualIndex = startIndex + offset;
          return (
            <li
              key={itemKey ? itemKey(item, actualIndex) : actualIndex}
              style={{ minHeight: `${effectiveHeight}px` }}
            >
              {renderItem(item, actualIndex)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
