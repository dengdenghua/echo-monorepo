import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { SearchIcon, XIcon } from "lucide-react";

import { MENU_BAR_HEIGHT } from "../app-window-geometry";
import { cn } from "@/lib/utils";
import { MacAppIcon } from "./mac-app-icon";
import {
  appStatusDescription,
  prefersReducedMotion,
  type MacShellApp,
} from "./mac-shell-types";

/**
 * Exit animation length; keep in step with `tahoe-launchpad-veil-out` and
 * `tahoe-launchpad-zoom-out` in styles/macos-tahoe-shell.css.
 */
const LAUNCHPAD_EXIT_MS = 240;

/**
 * Launchpad grid for a viewport: 7 columns on a wide screen, fewer as it
 * narrows, and as many rows as fit between the search capsule and the Dock.
 */
export function launchpadGridFor(width: number, height: number) {
  const columns =
    width >= 1280
      ? 7
      : width >= 1024
        ? 6
        : width >= 800
          ? 5
          : width >= 560
            ? 4
            : 3;
  // Menu bar, search capsule and top margin above; page dots and Dock below.
  const usable = height - MENU_BAR_HEIGHT - 112 - 150;
  const rows = Math.max(2, Math.min(5, Math.floor(usable / 128)));
  return { columns, rows, perPage: columns * rows };
}

function readLaunchpadGrid() {
  return launchpadGridFor(
    typeof window === "undefined" ? 1440 : window.innerWidth,
    typeof window === "undefined" ? 900 : window.innerHeight,
  );
}

function useLaunchpadGrid(active: boolean) {
  const [grid, setGrid] = useState(readLaunchpadGrid);
  useEffect(() => {
    if (!active) return;
    const sync = () => setGrid(readLaunchpadGrid());
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [active]);
  return grid;
}

export function MacLaunchpad({
  open,
  apps,
  onClose,
}: {
  open: boolean;
  apps: MacShellApp[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  // Stays mounted for the zoom-out after `open` turns false.
  const [exiting, setExiting] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setPage(0);
      setExiting(false);
    } else {
      setExiting(!prefersReducedMotion());
    }
  }

  useEffect(() => {
    if (!exiting) return;
    const timer = window.setTimeout(() => setExiting(false), LAUNCHPAD_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [exiting]);

  const grid = useLaunchpadGrid(open);
  const visibleApps = useMemo(() => {
    const value = query.trim().toLowerCase();
    return value
      ? apps.filter((app) =>
          `${app.name} ${app.subtitle ?? ""}`.toLowerCase().includes(value),
        )
      : apps;
  }, [apps, query]);
  const pages = useMemo(() => {
    const chunks: MacShellApp[][] = [];
    for (let start = 0; start < visibleApps.length; start += grid.perPage) {
      chunks.push(visibleApps.slice(start, start + grid.perPage));
    }
    return chunks.length ? chunks : [[]];
  }, [visibleApps, grid.perPage]);
  const currentPage = Math.min(page, pages.length - 1);
  const search = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const nextFocus = useRef<number | null>(null);

  // Wait for React to remove inert from the destination page before focusing.
  useLayoutEffect(() => {
    if (open && nextFocus.current !== null) {
      strip.current
        ?.querySelectorAll<HTMLButtonElement>(".mac-launchpad-app")
        [nextFocus.current]?.focus();
    }
    nextFocus.current = null;
  }, [currentPage, open]);

  const goToPage = (next: number) =>
    setPage(Math.max(0, Math.min(pages.length - 1, next)));

  // Escape clears a search first, then closes; Left/Right turn pages unless
  // the caret is busy inside a non-empty search.
  const pageCount = pages.length;
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
        return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (query) {
          setQuery("");
          setPage(0);
          search.current?.focus();
        } else onClose();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return;
      const target = event.target as HTMLElement | null;
      if (
        target === search.current &&
        (event.key === "ArrowDown" || event.key === "Enter")
      ) {
        const first = strip.current?.querySelector<HTMLButtonElement>(
          ".mac-launchpad-grid:not([inert]) .mac-launchpad-app",
        );
        if (!first || (event.key === "Enter" && !query.trim())) return;
        event.preventDefault();
        if (event.key === "Enter") first.click();
        else first.focus();
        return;
      }
      if (!event.key.startsWith("Arrow")) return;
      if (
        target instanceof HTMLButtonElement &&
        strip.current?.contains(target)
      ) {
        const items = Array.from(
          strip.current.querySelectorAll<HTMLButtonElement>(
            ".mac-launchpad-app",
          ),
        );
        const index = items.indexOf(target);
        if (index < 0) return;
        event.preventDefault();
        if (event.key === "ArrowUp" && index < grid.columns) {
          search.current?.focus();
          return;
        }
        const step =
          event.key === "ArrowRight"
            ? 1
            : event.key === "ArrowLeft"
              ? -1
              : event.key === "ArrowUp"
                ? -grid.columns
                : grid.columns;
        const next = index + step;
        const nextApp = items[next];
        if (!nextApp) return;
        const destination = Math.floor(next / grid.perPage);
        if (destination === currentPage) {
          nextApp.focus();
        } else {
          nextFocus.current = next;
          setPage(destination);
        }
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (target?.tagName === "INPUT" && query) return;
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      setPage((value) => Math.max(0, Math.min(pageCount - 1, value + step)));
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    open,
    onClose,
    query,
    pageCount,
    grid.columns,
    grid.perPage,
    currentPage,
  ]);

  // A wheel or trackpad flick turns one page, then rests briefly so a single
  // gesture never skips several pages.
  const wheelRef = useRef({ total: 0, lockedUntil: 0 });
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (pages.length < 2) return;
    const visibleGrid = strip.current?.querySelector<HTMLElement>(
      ".mac-launchpad-grid:not([inert])",
    );
    if (
      Math.abs(event.deltaY) > Math.abs(event.deltaX) &&
      visibleGrid &&
      visibleGrid.scrollHeight > visibleGrid.clientHeight + 1
    )
      return;
    const now = performance.now();
    const wheel = wheelRef.current;
    if (now < wheel.lockedUntil) return;
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
    wheel.total += delta;
    if (Math.abs(wheel.total) < 40) return;
    goToPage(currentPage + (wheel.total > 0 ? 1 : -1));
    wheel.total = 0;
    wheel.lockedUntil = now + 450;
  };

  // A horizontal mouse drag across the grid also turns the page.
  const dragRef = useRef<{ x: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  if (!open && !exiting) return null;
  return (
    <div
      className="mac-launchpad"
      data-desktop-interactive
      data-state={open ? "open" : "closed"}
      role="dialog"
      aria-modal="true"
      aria-label="应用库"
      onWheel={onWheel}
      onPointerDown={(event) => {
        suppressClickRef.current = false;
        if ((event.target as Element).closest(".mac-launchpad-search")) return;
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        dragRef.current = { x: event.clientX, moved: false };
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag && Math.abs(event.clientX - drag.x) > 8) drag.moved = true;
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag?.moved) return;
        const dx = event.clientX - drag.x;
        suppressClickRef.current = true;
        if (Math.abs(dx) > 60) goToPage(currentPage + (dx < 0 ? 1 : -1));
      }}
      onClick={(event) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        if (
          event.target instanceof Element &&
          !event.target.closest(
            ".mac-launchpad-app, .mac-launchpad-search, .mac-page-dots, .mac-launchpad-close",
          )
        ) {
          onClose();
        }
      }}
    >
      <div className="mac-launchpad-backdrop" aria-hidden />
      <button
        type="button"
        onClick={onClose}
        className="mac-launchpad-close"
        aria-label="关闭应用库"
      >
        <XIcon className="size-4" />
      </button>
      <div className="mac-launchpad-search">
        <SearchIcon className="size-3.5" aria-hidden />
        <input
          ref={search}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
          }}
          placeholder="搜索"
          aria-label="搜索应用"
          autoFocus
        />
      </div>
      <div
        className="mac-launchpad-pages"
        style={
          {
            "--launchpad-columns": grid.columns,
            "--launchpad-rows": grid.rows,
          } as CSSProperties
        }
      >
        <div
          ref={strip}
          className="mac-launchpad-strip"
          style={{ transform: `translateX(${currentPage * -100}%)` }}
        >
          {pages.map((pageApps, index) => (
            <div
              key={index}
              className="mac-launchpad-grid"
              inert={index !== currentPage}
              aria-hidden={index !== currentPage || undefined}
            >
              {pageApps.map((app) => (
                <button
                  type="button"
                  key={app.id}
                  className="mac-launchpad-app"
                  aria-description={appStatusDescription(app)}
                  onClick={(event) => {
                    if (suppressClickRef.current && event.detail > 0) return;
                    app.onOpen();
                    onClose();
                  }}
                >
                  <MacAppIcon
                    icon={app.icon}
                    gradient={app.gradient}
                    iconUrl={app.iconUrl}
                    appId={app.id}
                    state={
                      app.iconState ?? (app.running ? "active" : "default")
                    }
                  />
                  <span className="mac-launchpad-label">{app.name}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        {visibleApps.length === 0 && (
          <p className="mac-launchpad-empty">没有找到匹配的应用</p>
        )}
      </div>
      {pages.length > 1 && (
        <div className="mac-page-dots" role="group" aria-label="应用库页面">
          {pages.map((_, index) => (
            <button
              type="button"
              key={index}
              className={cn(index === currentPage && "is-active")}
              aria-label={`第 ${index + 1} 页`}
              aria-current={index === currentPage ? "page" : undefined}
              onClick={() => goToPage(index)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
