/**
 * Echo OS 原创桌面栏与邻近缩放(Liquid Glass 版本)。
 *
 * 原创实现,不依赖任何专有资源或动画库(仓库把 motion/react 别名成了
 * 精简 shim,缺 useTransform 等;故用纯 React + CSS 变量实现)。
 *
 * 工作方式:指针在 Dock 上移动时(rAF 节流),按光标到每个 .dock-item
 * **静息**中心的距离,用余弦衰减算出缩放比,写入该 item 的 CSS 变量
 * --dock-s;按钮宽度、内容缩放(以底边为原点向上长高)和弹簧缓动全部交给
 * CSS(见 styles/macos-tahoe-shell.css)。玻璃底托的宽度随放大量同步变宽,
 * 高度保持不变。触屏、手机宽度、减弱动态效果时不放大。
 */

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEventHandler,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { useDesktopWallpaperSources } from "@/appliance/desktop-wallpaper";

// 静息尺寸:图标是稳定的系统识别层,放大只是指针经过时的临时状态。
const BASE_SIZE = 62;
/** Peak scale of the icon right under the pointer. */
export const DOCK_MAX_SCALE = 1.6;
/** How many neighbours on each side the magnification reaches. */
export const DOCK_MAGNIFY_REACH = 3;
/** Narrower screens keep the phone/tablet Dock, which never magnifies. */
const MAGNIFY_MIN_VIEWPORT = 721;

function isDockLayoutChild(element: Element): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    !element.classList.contains("mac-dock-lens")
  );
}

const TRACK_CLASS = "mac-dock-track";

/**
 * Items live in one track. On a wide screen the track is `display: contents`
 * (the nav lays the items out); on a phone-width screen it becomes the
 * horizontal scroller, so every item stays reachable.
 */
function dockLayoutChildren(nav: HTMLElement): HTMLElement[] {
  return Array.from(nav.children)
    .flatMap((child) =>
      child.classList.contains(TRACK_CLASS)
        ? Array.from(child.children)
        : [child],
    )
    .filter(isDockLayoutChild);
}

function scrollingTrack(nav: HTMLElement): HTMLElement | null {
  const track = Array.from(nav.children).find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && child.classList.contains(TRACK_CLASS),
  );
  if (!track || getComputedStyle(track).display === "contents") return null;
  return track.scrollWidth > track.clientWidth + 1 ? track : null;
}

// Keep all buttons in the normal Tab order. Arrow navigation is local to
// the Dock so menus, text fields and desktop shortcuts keep their own keys.
function navigateDock(event: ReactKeyboardEvent<HTMLElement>) {
  const { target, currentTarget: nav, key } = event;
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !(target instanceof HTMLButtonElement) ||
    !target.classList.contains("dock-item") ||
    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)
  ) {
    return;
  }

  const items = Array.from(
    nav.querySelectorAll<HTMLButtonElement>("button.dock-item:enabled"),
  ).filter((item) => !item.closest('[hidden], [inert], [aria-hidden="true"]'));
  const current = items.indexOf(target);
  if (current < 0 || items.length < 2) return;
  const rtl = getComputedStyle(nav).direction === "rtl";
  const step = (key === "ArrowRight") !== rtl ? 1 : -1;
  const next =
    key === "Home"
      ? items[0]
      : key === "End"
        ? items.at(-1)
        : items[(current + step + items.length) % items.length];
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus({ preventScroll: true });
  if (scrollingTrack(nav)) {
    next.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  }
}

/** Which ends of a scrolling track hide items, for the edge fades. */
export function dockTrackOverflow(
  track: Pick<HTMLElement, "scrollLeft" | "scrollWidth" | "clientWidth">,
): "none" | "start" | "end" | "both" {
  const hiddenStart = track.scrollLeft > 1;
  const hiddenEnd =
    track.scrollLeft + track.clientWidth < track.scrollWidth - 1;
  if (hiddenStart && hiddenEnd) return "both";
  if (hiddenStart) return "start";
  if (hiddenEnd) return "end";
  return "none";
}

/**
 * Scale of an icon whose resting centre is `distance` px from the pointer.
 * A raised-cosine falloff: the icon under the pointer reaches `max`, the
 * wave fades smoothly to 1 over `reach` neighbours (each `unit` px apart) and
 * has no kink at either end, so the row swells like one surface.
 */
export function dockMagnification(
  distance: number,
  unit: number,
  max = DOCK_MAX_SCALE,
  reach = DOCK_MAGNIFY_REACH,
): number {
  const range = unit * reach;
  const d = Math.abs(distance);
  if (!(range > 0) || !Number.isFinite(d) || d >= range) return 1;
  const falloff = (Math.cos((Math.PI * d) / range) + 1) / 2;
  return 1 + (max - 1) * falloff;
}

type RestingSlot = {
  element: HTMLElement;
  /** Resting centre, measured from the nav's left border edge. */
  center: number;
  /** Resting width; magnified items grow by `(scale - 1) * width`. */
  width: number;
  magnifies: boolean;
};

type RestingLayout = {
  width: number;
  gap: number;
  slots: RestingSlot[];
};

/**
 * 邻近缩放会改变按钮的布局宽度。这里从每个 item 的未缩放 inner 宽度
 * 计算静息布局(底座宽度与每个图标的静息中心),不受当前 --dock-s 影响,
 * 避免把放大后的位置反馈进下一帧的距离计算。
 */
function measureRestingLayout(nav: HTMLElement): RestingLayout {
  const navStyle = getComputedStyle(nav);
  const children = dockLayoutChildren(nav);
  const gap = Number.parseFloat(navStyle.columnGap || navStyle.gap) || 0;
  const startChrome =
    (Number.parseFloat(navStyle.paddingLeft) || 0) +
    (Number.parseFloat(navStyle.borderLeftWidth) || 0);
  const chrome =
    startChrome +
    (Number.parseFloat(navStyle.paddingRight) || 0) +
    (Number.parseFloat(navStyle.borderRightWidth) || 0);
  let cursor = startChrome;
  const slots = children.map((child, index): RestingSlot => {
    const childStyle = getComputedStyle(child);
    const magnifies = child.matches(".dock-item");
    const inner = magnifies
      ? child.querySelector<HTMLElement>(".dock-item-inner")
      : null;
    const width = inner
      ? Number.parseFloat(getComputedStyle(inner).width) || BASE_SIZE
      : Number.parseFloat(childStyle.width) ||
        child.getBoundingClientRect().width;
    if (index > 0) cursor += gap;
    cursor += Number.parseFloat(childStyle.marginLeft) || 0;
    const center = cursor + width / 2;
    cursor += width + (Number.parseFloat(childStyle.marginRight) || 0);
    return { element: child, center, width, magnifies };
  });
  const track = scrollingTrack(nav);
  // A phone-width dock scrolls inside its glass: the glass spans the visible
  // track, not every item.
  const width = track
    ? Math.ceil(chrome + track.clientWidth)
    : Math.ceil(cursor - startChrome + chrome);
  return { width, gap, slots };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function Dock({
  children,
  className,
  onItemActivate,
  magnification = true,
}: {
  children: ReactNode;
  className?: string;
  /** 在图标自身的 onClick 之前调用，用于切换应用前收起当前面板。 */
  onItemActivate?: () => void;
  /** Pointer-proximity magnification (desktop pointers only). */
  magnification?: boolean;
}) {
  const navRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const restingRef = useRef<RestingLayout | null>(null);
  const frameRef = useRef<number | null>(null);
  const pointerXRef = useRef<number | null>(null);
  const wallpaper = useDesktopWallpaperSources();

  const resetMagnification = useCallback(() => {
    const nav = navRef.current;
    pointerXRef.current = null;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    if (!nav) return;
    delete nav.dataset.magnifying;
    for (const slot of restingRef.current?.slots ?? []) {
      slot.element.style.removeProperty("--dock-s");
    }
    if (restingRef.current) {
      nav.style.setProperty(
        "--dock-glass-width",
        `${restingRef.current.width}px`,
      );
    }
  }, []);

  const applyMagnification = useCallback(() => {
    frameRef.current = null;
    const nav = navRef.current;
    const resting = restingRef.current;
    const pointerX = pointerXRef.current;
    if (!nav || !resting || pointerX === null) return;
    const bounds = nav.getBoundingClientRect();
    // The nav stays centred while it widens, so its resting left edge is the
    // live centre minus half the resting width.
    const restingLeft = bounds.left + bounds.width / 2 - resting.width / 2;
    const x = pointerX - restingLeft;
    const unit = BASE_SIZE + resting.gap;
    let growth = 0;
    for (const slot of resting.slots) {
      if (!slot.magnifies) continue;
      const scale = dockMagnification(x - slot.center, unit);
      if (scale > 1.001) {
        growth += (scale - 1) * slot.width;
        slot.element.style.setProperty("--dock-s", scale.toFixed(4));
      } else {
        slot.element.style.removeProperty("--dock-s");
      }
    }
    nav.dataset.magnifying = "true";
    nav.style.setProperty(
      "--dock-glass-width",
      `${Math.round(resting.width + growth)}px`,
    );
  }, []);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const syncTrackOverflow = () => {
      const track = trackRef.current;
      if (!track) return;
      track.dataset.overflow = scrollingTrack(nav)
        ? dockTrackOverflow(track)
        : "none";
    };
    const syncGlassWidth = () => {
      syncTrackOverflow();
      // Inner boxes keep their resting size (magnification is a transform),
      // so this measures the resting layout even while a wave is live.
      const resting = measureRestingLayout(nav);
      restingRef.current = resting;
      if (pointerXRef.current === null) {
        nav.style.setProperty("--dock-glass-width", `${resting.width}px`);
      } else if (frameRef.current === null) {
        frameRef.current = requestAnimationFrame(applyMagnification);
      }
      const lens = nav.querySelector<HTMLElement>(".mac-dock-lens");
      if (lens) {
        const rect = lens.getBoundingClientRect();
        lens.style.setProperty("--mac-dock-lens-left", `${rect.left}px`);
        lens.style.setProperty("--mac-dock-lens-top", `${rect.top}px`);
      }
    };
    syncGlassWidth();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            // The nav itself widens while magnified; only re-measure at rest.
            if (pointerXRef.current === null) syncGlassWidth();
          });
    observer?.observe(nav);
    const track = trackRef.current;
    if (track) observer?.observe(track);
    track?.addEventListener("scroll", syncTrackOverflow, { passive: true });
    window.addEventListener("resize", syncGlassWidth);
    return () => {
      observer?.disconnect();
      track?.removeEventListener("scroll", syncTrackOverflow);
      window.removeEventListener("resize", syncGlassWidth);
    };
  }, [children, applyMagnification]);

  // Drop a pending frame when the Dock unmounts.
  useLayoutEffect(() => resetMagnification, [resetMagnification]);

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const nav = navRef.current;
    if (
      !magnification ||
      !nav ||
      event.pointerType === "touch" ||
      window.innerWidth < MAGNIFY_MIN_VIEWPORT ||
      scrollingTrack(nav) ||
      prefersReducedMotion()
    ) {
      if (pointerXRef.current !== null) resetMagnification();
      return;
    }
    pointerXRef.current = event.clientX;
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(applyMagnification);
    }
  };

  return (
    <nav
      ref={navRef}
      aria-label="程序坞"
      data-desktop-interactive
      className={className}
      onKeyDown={navigateDock}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetMagnification}
      onPointerCancel={resetMagnification}
      onClickCapture={(event) => {
        if (
          onItemActivate &&
          event.target instanceof Element &&
          event.target.closest(".dock-item")
        ) {
          onItemActivate();
        }
      }}
    >
      <span className="mac-dock-lens" aria-hidden>
        <img
          src={wallpaper.url}
          srcSet={wallpaper.srcSet}
          sizes={wallpaper.sizes}
          alt=""
        />
      </span>
      <div ref={trackRef} className={TRACK_CLASS} data-overflow="none">
        {children}
      </div>
    </nav>
  );
}

function isFileDragTransfer(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false;
  if (dataTransfer.files && dataTransfer.files.length > 0) return true;
  return Array.from(dataTransfer.types ?? []).includes("Files");
}

export function DockItem({
  children,
  onClick,
  onContextMenu,
  onFileDrop,
  fileDropLabel,
  title,
  className,
  running = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  onContextMenu?: MouseEventHandler<HTMLButtonElement>;
  onFileDrop?: (files: File[]) => void;
  fileDropLabel?: string;
  title?: string;
  className?: string;
  running?: boolean;
}) {
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  const handleDragEnter = useCallback(
    (event: ReactDragEvent<HTMLButtonElement>) => {
      if (!onFileDrop || !isFileDragTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current += 1;
      setDragOver(true);
    },
    [onFileDrop],
  );

  const handleDragOver = useCallback(
    (event: ReactDragEvent<HTMLButtonElement>) => {
      if (!onFileDrop || !isFileDragTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!dragOver) {
        setDragOver(true);
      }
    },
    [dragOver, onFileDrop],
  );

  const handleDragLeave = useCallback(
    (event: ReactDragEvent<HTMLButtonElement>) => {
      if (!onFileDrop) return;
      event.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDragOver(false);
      }
    },
    [onFileDrop],
  );

  const handleDrop = useCallback(
    (event: ReactDragEvent<HTMLButtonElement>) => {
      if (!onFileDrop) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0 && !isFileDragTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setDragOver(false);
      if (files.length > 0) {
        onFileDrop(files);
      }
    },
    [onFileDrop],
  );

  return (
    <button
      type="button"
      data-liquid-icon
      data-file-drag-over={dragOver ? "true" : undefined}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      // A glass label capsule (CSS ::before) replaces the native tooltip so the
      // Dock and the TV launcher label their apps the same way.
      data-label={title}
      aria-label={title}
      aria-description={running ? "正在运行" : undefined}
      data-running={running ? "true" : undefined}
      className={`dock-item ${className ?? ""}`}
    >
      {dragOver && onFileDrop ? (
        <span
          data-testid="dock-file-drop-hint"
          className="pointer-events-none absolute -top-9 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border border-cyan-300/60 bg-neutral-950/90 px-2.5 py-0.5 text-micro font-medium text-cyan-100 shadow-lg backdrop-blur-md"
        >
          {fileDropLabel ?? `投喂到${title ?? "应用"}`}
        </span>
      ) : null}
      <span
        className={`dock-item-inner relative grid size-full place-items-center transition-transform duration-150 ${
          dragOver && onFileDrop
            ? "scale-[1.08] ring-2 ring-cyan-400/90 shadow-[0_0_24px_rgba(34,211,238,0.45)]"
            : ""
        }`}
      >
        <span className="dock-item-spring">{children}</span>
      </span>
      {running && <span className="mac-dock-running-dot" aria-hidden />}
    </button>
  );
}
