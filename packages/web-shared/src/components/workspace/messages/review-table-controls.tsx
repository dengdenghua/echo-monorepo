import { ChevronLeftIcon, ChevronRightIcon, PinIcon } from "lucide-react";
import { createContext, useEffect, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";

// This is only active inside an authenticated, completed research preview.
export const ReviewLocale = createContext<"zh" | "en" | null>(null);

type Table = RefObject<HTMLTableElement | null>;

// A row number alone cannot identify an item when reading distant values.
// Only pair it with a real label for a simple, consecutive ordinal column.
// Preserve the source cell order for selection, copying, export and speech.
function hasNumberedNames(table: HTMLTableElement) {
  const head = table.tHead?.rows.item(0)?.cells;
  if (
    !head ||
    head.length < 3 ||
    !/^(?:rank|no\.?|#|序号|排名|位次|名次)$/i.test(
      head.item(0)?.textContent?.trim() ?? "",
    )
  )
    return false;
  const rows = table.tBodies.item(0)?.rows;
  if (!rows?.length || table.tBodies.length !== 1) return false;
  const names = new Set<string>();
  for (const [i, row] of Array.from(rows).entries()) {
    const name = row.cells.item(1)?.textContent?.trim() ?? "";
    if (
      row.cells.length !== head.length ||
      row.cells.item(0)?.textContent?.trim() !== String(i + 1) ||
      !/\p{L}/u.test(name) ||
      names.has(name)
    )
      return false;
    names.add(name);
  }
  return true;
}

function columns(table: HTMLTableElement | null) {
  const pane = table?.parentElement;
  const cells = table?.tHead?.rows.item(0)?.cells;
  if (
    !pane ||
    !cells ||
    cells.length < 2 ||
    pane.scrollWidth <= pane.clientWidth + 1
  )
    return null;
  const pinned = table?.hasAttribute("data-review-ordinal") ? 2 : 1;
  const boxes = Array.from(cells, (cell) => cell.getBoundingClientRect());
  const fixed = boxes[pinned - 1];
  if (!fixed) return null;
  const fields = boxes.slice(pinned);
  const left = fixed.right;
  const right =
    pane.getBoundingClientRect().left + pane.clientLeft + pane.clientWidth;
  const space = right - left;
  if (space < 1) return null;
  // Count readable columns. A few pixels peeking around the edge should
  // not make an extra column appear in the counter. In the middle of a
  // wide field, report the one occupying the largest part of the viewport.
  const visible = fields.flatMap((f, i) =>
    f.left >= left - 1 && f.right <= right + 1 ? [i + pinned + 1] : [],
  );
  // A trailing digit peeking out from under the pinned name can look
  // like a separate amount. Only mask fragments when a full field is
  // available and this field can fit at the next stop.
  const partial = visible.length
    ? fields.flatMap((f, i) =>
        f.width <= space + 1 &&
        f.right > left &&
        f.left < right &&
        (f.left < left - 1 || f.right > right + 1)
          ? [i + pinned]
          : [],
      )
    : [];
  if (!visible.length) {
    const widths = fields.map(
      (f) => Math.min(f.right, right) - Math.max(f.left, left),
    );
    visible.push(pinned + 1 + widths.indexOf(Math.max(...widths)));
  }
  const clipped = fields.find((c) => c.right > right + 1);
  const behind = fields
    .slice()
    .reverse()
    .find((c) => c.left < left - 1);
  // Align a clipped field next to the frozen name. A single very wide
  // cell needs several shorter steps so that none of its text is skipped.
  const step = Math.max(1, Math.floor(space * 0.85));
  const next = clipped && clipped.left > left + 1 ? clipped.left - left : step;
  // Even within one scroll step of the start, a partially hidden
  // middle field may not fit beside its predecessor on the first screen.
  const back = Math.min(
    pane.scrollLeft,
    behind && behind.right < right - 1 ? right - behind.right : step,
  );
  return {
    pane,
    partial,
    next,
    back,
    start: pane.scrollLeft <= 1,
    end:
      (fields.at(-1)?.right ?? Infinity) <= right + 1 ||
      pane.scrollLeft + pane.clientWidth >= pane.scrollWidth - 1,
    pinned,
    first: visible[0] ?? pinned + 1,
    last: visible.at(-1) ?? pinned + 1,
    count: cells.length,
  };
}

type Range = Pick<
  NonNullable<ReturnType<typeof columns>>,
  "first" | "last" | "count" | "start" | "end" | "pinned"
>;

export function ReviewTableControls({
  table,
  language,
}: {
  table: Table;
  language: "zh" | "en";
}) {
  const [range, setRange] = useState<Range | null>(null);
  useEffect(() => {
    const el = table.current;
    const pane = el?.parentElement;
    if (!el || !pane) return;
    const masked = new Map<number, HTMLTableCellElement[]>();
    function maskFragments(partial: number[]) {
      for (const [index, cells] of masked) {
        if (partial.includes(index)) continue;
        for (const cell of cells) cell.removeAttribute("data-review-fragment");
        masked.delete(index);
      }
      for (const index of partial) {
        if (masked.has(index) || !table.current) continue;
        const cells = Array.from(table.current.rows).flatMap((row) => {
          const cell = row.cells.item(index);
          return cell ? [cell] : [];
        });
        for (const cell of cells) cell.setAttribute("data-review-fragment", "");
        masked.set(index, cells);
      }
    }
    function measure() {
      const current = columns(table.current);
      maskFragments(current?.partial ?? []);
      if (!current) return setRange(null);
      const { first, last, count, start, end, pinned } = current;
      setRange((previous) =>
        previous &&
        previous.pinned === pinned &&
        previous.first === first &&
        previous.last === last &&
        previous.count === count &&
        previous.start === start &&
        previous.end === end
          ? previous
          : { first, last, count, start, end, pinned },
      );
    }
    function step(event: KeyboardEvent) {
      if (
        event.target !== pane ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
      )
        return;
      const state = columns(table.current);
      if (!state) return;
      event.preventDefault();
      event.stopPropagation();
      state.pane.scrollBy({
        left: event.key === "ArrowRight" ? state.next : -state.back,
        behavior: "instant",
      });
    }
    const layout = () => {
      const numbered = hasNumberedNames(el);
      el.toggleAttribute("data-review-ordinal", numbered);
      if (numbered) {
        const rank = el.tHead?.rows.item(0)?.cells.item(0);
        const width = rank?.getBoundingClientRect().width;
        if (width) el.style.setProperty("--review-rank-width", width + "px");
      } else {
        el.style.removeProperty("--review-rank-width");
      }
      measure();
    };
    layout();
    pane.addEventListener("keydown", step);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(layout);
    observer?.observe(pane);
    observer?.observe(el);
    const content = new MutationObserver(() => {
      maskFragments([]);
      layout();
    });
    content.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    pane.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", layout);
    return () => {
      pane.removeEventListener("scroll", measure);
      window.removeEventListener("resize", layout);
      pane.removeEventListener("keydown", step);
      content.disconnect();
      observer?.disconnect();
      maskFragments([]);
      el.removeAttribute("data-review-ordinal");
      el.style.removeProperty("--review-rank-width");
    };
  }, [table]);
  if (!range) return null;
  const zh = language === "zh";
  const shown =
    range.first === range.last
      ? String(range.first)
      : range.first + "–" + range.last;
  const numbered = range.pinned === 2;
  const legend = zh
    ? (numbered ? "前两列固定，共 " : "首列固定，共 ") + range.count + " 列"
    : (numbered ? "First two columns pinned, " : "First column pinned, ") +
      range.count +
      " columns";
  const move = (forward: boolean) => {
    const state = columns(table.current);
    if (!state) return;
    const reduce = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    state.pane.scrollBy({
      left: forward ? state.next : -state.back,
      behavior: reduce ? "instant" : "smooth",
    });
  };
  return (
    <div
      role="group"
      aria-label={legend}
      title={legend}
      className="mr-auto flex min-w-0 items-center gap-1 text-xs tabular-nums text-muted-foreground"
    >
      <span
        aria-hidden="true"
        data-review-pinned=""
        className="inline-flex shrink-0 items-center gap-1 border-r border-border pr-2 text-foreground"
      >
        <PinIcon className="size-3.5" />
        <span>
          {zh ? (
            <>
              {numbered ? "前两列" : "首列"}
              <span data-review-wide="">固定</span>
            </>
          ) : (
            <>
              <span data-review-wide="">Pinned </span>
              {numbered ? "1–2" : "1"}
            </>
          )}
        </span>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 shrink-0"
        data-review-column="previous"
        disabled={range.start}
        aria-label={zh ? "查看左侧列" : "Show previous columns"}
        onClick={() => move(false)}
      >
        <ChevronLeftIcon className="size-4" />
      </Button>
      <span
        className="truncate"
        data-review-range=""
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="sr-only">
          {zh ? "可滚动列，" : "Scrollable columns, "}
        </span>
        {zh
          ? `第 ${shown} 列`
          : `${range.first === range.last ? "Col" : "Cols"} ${shown}`}{" "}
        / {range.count}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 shrink-0"
        data-review-column="next"
        disabled={range.end}
        aria-label={zh ? "查看右侧列" : "Show next columns"}
        onClick={() => move(true)}
      >
        <ChevronRightIcon className="size-4" />
      </Button>
    </div>
  );
}
