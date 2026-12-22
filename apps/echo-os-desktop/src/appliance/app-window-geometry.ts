import type { ReactNode } from "react";
import {
  getDesktopWorkAreaSync,
  type ScreenWorkArea,
} from "./desktop-screen-bounds";
import type { WindowGeometry } from "./use-desktop-windows";

export type DesktopWindow = {
  threadId?: string;
  workspaceRoute?: string;
  artifactRequest?: { path: string; revision: number };
  id: string;
  title: string;
  url: string;
  /** 系统内建应用直接渲染 React 内容，不经过 iframe 或另一套前端。 */
  content?: ReactNode;
  /** Agent 等内建应用把导航并入窗口内容，由 Echo OS 叠加唯一一套系统按钮。 */
  integratedChrome?: boolean;
  /** 首次打开时的期望尺寸，会按当前工作区收缩。 */
  preferredSize?: { w: number; h: number };
  /** 内容自带标题栏的高度：系统按钮在其中垂直居中，空白处可拖动窗口。 */
  chromeHeight?: number;
  /** 是否经 Echo OS 同源安全代理嵌入第三方网页（剥离 X-Frame-Options / frame-ancestors）。 */
  proxyEmbed?: boolean;
};

export const MIN_W = 360;
export const MIN_H = 240;

/** 窗口可占用区域相对工作区的留白：顶部让出菜单栏，右侧让出中转站把手，底部让出 Dock。 */
export const WINDOW_SIDE_INSET = 6;
export const WINDOW_RIGHT_EDGE_INSET = 36;
export const MENU_BAR_HEIGHT = 28;
export const WINDOW_TOP_INSET = MENU_BAR_HEIGHT + 3;
export const WINDOW_BOTTOM_INSET = 36;
export const NORMAL_WINDOW_DOCK_CLEARANCE = 88;
/** 内建应用把导航并入窗口内容，顶部这一条的空白处都可以拖动窗口。 */
export const TITLEBAR_DRAG_HEIGHT = 40;
export const NON_DRAGGABLE_TARGET =
  "button, a, input, select, textarea, label, summary, [role='button'], [role='tab'], [role='menuitem'], [role='combobox'], [role='slider'], [contenteditable='true'], [data-no-window-drag]";
/** 手机悬浮小窗始终位于普通窗口之上。 */
export const PHONE_PIP_Z = 10_000;
export const SNAP_PREVIEW_Z = 9_000;

export type WindowSnapZone =
  | "none"
  | "maximize"
  | "left"
  | "right"
  | "left-70"
  | "right-30"
  | "top"
  | "bottom"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "center";

export type WindowTileMode = Exclude<WindowSnapZone, "none" | "maximize">;

export type Rect = { x: number; y: number; w: number; h: number };

export function maximizedRect(area: ScreenWorkArea): Rect {
  const rightInset =
    area.width >= 768 ? WINDOW_RIGHT_EDGE_INSET : WINDOW_SIDE_INSET;
  return {
    x: area.x + WINDOW_SIDE_INSET,
    y: area.y + WINDOW_TOP_INSET,
    // Maximizing should never push the far edge off a small phone screen.
    w: Math.max(1, area.width - WINDOW_SIDE_INSET - rightInset),
    h: Math.max(1, area.height - WINDOW_TOP_INSET - WINDOW_BOTTOM_INSET),
  };
}

export function tiledRect(area: ScreenWorkArea, mode: WindowTileMode): Rect {
  const full = maximizedRect(area);
  const gap = 8;
  const leftW = Math.floor((full.w - gap) / 2);
  const rightW = full.w - leftW - gap;
  const topH = Math.floor((full.h - gap) / 2);
  const bottomH = full.h - topH - gap;

  switch (mode) {
    case "left":
      return { x: full.x, y: full.y, w: leftW, h: full.h };
    case "right":
      return { x: full.x + leftW + gap, y: full.y, w: rightW, h: full.h };
    case "left-70": {
      const w = Math.round((full.w - gap) * 0.68);
      return { x: full.x, y: full.y, w, h: full.h };
    }
    case "right-30": {
      const w70 = Math.round((full.w - gap) * 0.68);
      return { x: full.x + w70 + gap, y: full.y, w: full.w - w70 - gap, h: full.h };
    }
    case "top":
      return { x: full.x, y: full.y, w: full.w, h: topH };
    case "bottom":
      return { x: full.x, y: full.y + topH + gap, w: full.w, h: bottomH };
    case "top-left":
      return { x: full.x, y: full.y, w: leftW, h: topH };
    case "top-right":
      return { x: full.x + leftW + gap, y: full.y, w: rightW, h: topH };
    case "bottom-left":
      return { x: full.x, y: full.y + topH + gap, w: leftW, h: bottomH };
    case "bottom-right":
      return {
        x: full.x + leftW + gap,
        y: full.y + topH + gap,
        w: rightW,
        h: bottomH,
      };
    case "center": {
      const w = Math.min(full.w, Math.max(MIN_W, Math.round(full.w * 0.8)));
      const h = Math.min(full.h, Math.max(MIN_H, Math.round(full.h * 0.82)));
      return {
        x: Math.round(full.x + (full.w - w) / 2),
        y: Math.round(full.y + (full.h - h) / 2),
        w,
        h,
      };
    }
  }
}

export const WINDOW_TILE_EVENT = "echo:window-tile";
export type WindowPresetMode = WindowTileMode | "maximize" | "restore";
export type WindowTileEventDetail = {
  windowId: string;
  mode: WindowPresetMode;
};

export function computeWindowPresetGeometry(
  mode: WindowPresetMode,
  fallbackRect?: WindowGeometry | null,
): WindowGeometry {
  const area = getDesktopWorkAreaSync();
  if (mode === "maximize") {
    return { ...maximizedRect(area), maximized: true };
  }
  if (mode !== "restore") {
    return { ...tiledRect(area, mode), maximized: false };
  }
  if (
    fallbackRect &&
    typeof fallbackRect.x === "number" &&
    typeof fallbackRect.y === "number" &&
    fallbackRect.w >= MIN_W &&
    fallbackRect.h >= MIN_H
  ) {
    return {
      ...fitRectToWorkArea(
        {
          x: fallbackRect.x,
          y: fallbackRect.y,
          w: fallbackRect.w,
          h: fallbackRect.h,
        },
        area,
      ),
      maximized: false,
    };
  }
  return { ...initialRect(0, false, { w: 1020, h: 680 }), maximized: false };
}

/** 按当前空间窗口数量自动智能平铺（1 最大化、2 对半、3 主左次右上下、4+ 自适应网格）。 */
export function computeAutoTileGeometries(
  windowIds: readonly string[],
  area: ScreenWorkArea,
): Record<string, WindowGeometry> {
  const result: Record<string, WindowGeometry> = {};
  const n = windowIds.length;
  if (n === 0) return result;
  if (n === 1) {
    result[windowIds[0]!] = { ...maximizedRect(area), maximized: true };
    return result;
  }
  const full = maximizedRect(area);
  const gap = 8;
  const maxCols = Math.max(1, Math.floor((full.w + gap) / (MIN_W + gap)));
  const maxRows = Math.max(1, Math.floor((full.h + gap) / (MIN_H + gap)));
  if (n === 2 && maxCols >= 2) {
    result[windowIds[0]!] = { ...tiledRect(area, "left"), maximized: false };
    result[windowIds[1]!] = { ...tiledRect(area, "right"), maximized: false };
    return result;
  }
  if (n === 3 && maxCols >= 2 && maxRows >= 2) {
    result[windowIds[0]!] = { ...tiledRect(area, "left"), maximized: false };
    result[windowIds[1]!] = { ...tiledRect(area, "top-right"), maximized: false };
    result[windowIds[2]!] = { ...tiledRect(area, "bottom-right"), maximized: false };
    return result;
  }
  // If the screen cannot fit every window at its usable minimum, stack
  // additional windows in existing cells instead of emitting negative sizes.
  const cols = Math.min(
    maxCols,
    Math.max(Math.ceil(Math.sqrt(n)), Math.ceil(n / maxRows)),
  );
  const rows = Math.min(maxRows, Math.ceil(n / cols));
  const cellW = Math.floor((full.w - gap * (cols - 1)) / cols);
  const cellH = Math.floor((full.h - gap * (rows - 1)) / rows);
  windowIds.forEach((id, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols) % rows;
    result[id] = {
      x: full.x + col * (cellW + gap),
      y: full.y + row * (cellH + gap),
      w: col === cols - 1 ? full.w - col * (cellW + gap) : cellW,
      h: row === rows - 1 ? full.h - row * (cellH + gap) : cellH,
      maximized: cols === 1 && rows === 1,
    };
  });
  return result;
}

export function dispatchWindowTile(
  windowId: string,
  mode: WindowPresetMode,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<WindowTileEventDetail>(WINDOW_TILE_EVENT, {
      detail: { windowId, mode },
    }),
  );
}

/**
 * 把窗口收回当前工作区：放得下就完整显示，放不下就缩到工作区大小。
 * 已在区域内的窗口原样返回（同一引用），调用方据此跳过状态更新。
 */
export function fitRectToWorkArea(rect: Rect, area: ScreenWorkArea): Rect {
  const bounds = maximizedRect(area);
  const w = Math.min(rect.w, bounds.w);
  const h = Math.min(rect.h, bounds.h);
  const x = Math.min(Math.max(rect.x, bounds.x), bounds.x + bounds.w - w);
  const y = Math.min(Math.max(rect.y, bounds.y), bounds.y + bounds.h - h);
  if (x === rect.x && y === rect.y && w === rect.w && h === rect.h) return rect;
  return { x, y, w, h };
}

export function fitNormalRectToWorkArea(
  rect: Rect,
  area: ScreenWorkArea,
): Rect {
  const dockArea: ScreenWorkArea =
    area.height >= 640
      ? {
          ...area,
          height:
            area.height -
            (NORMAL_WINDOW_DOCK_CLEARANCE - WINDOW_BOTTOM_INSET),
        }
      : area;
  return fitRectToWorkArea(rect, dockArea);
}

export function isStaleLandscapeStrip(
  geometry: WindowGeometry | undefined,
  preferredSize: { w: number; h: number } | undefined,
  area: ScreenWorkArea,
): boolean {
  if (!geometry || geometry.maximized || !preferredSize) return false;
  if (preferredSize.w <= preferredSize.h) return false;
  const bounds = maximizedRect(area);
  const splitModes = ["left", "right", "left-70", "right-30"] as const;
  const isIntentionalSplitTile =
    Math.abs(geometry.h - bounds.h) <= 24 &&
    Math.abs(geometry.y - bounds.y) <= 16 &&
    splitModes.some((mode) => {
      const tile = tiledRect(area, mode);
      return Math.abs(geometry.x - tile.x) <= 16 && Math.abs(geometry.w - tile.w) <= 16;
    });
  if (isIntentionalSplitTile) return false;
  if (
    area.width >= 1024 &&
    geometry.w < 540 &&
    geometry.h > geometry.w * 1.5
  ) {
    return true;
  }
  return Boolean(
    area.width >= 860 &&
      preferredSize.w >= 900 &&
      geometry.w < Math.min(720, Math.round(bounds.w * 0.78)) &&
      geometry.h > geometry.w * 1.15,
  );
}

export function initialRect(
  index: number,
  phone = false,
  preferred?: { w: number; h: number },
): Rect {
  // 层叠摆放,避免完全重叠。
  const offset = (index % 6) * 28;
  if (preferred) {
    // 应用声明了自己的尺寸：居中打开并预留右侧中转站与底部 Dock 安全区，多窗口错开层叠。
    const area = getDesktopWorkAreaSync();
    const bounds = maximizedRect(area);
    const dockInset =
      area.height >= 640 ? NORMAL_WINDOW_DOCK_CLEARANCE : WINDOW_BOTTOM_INSET;
    const safeH = Math.max(
      MIN_H,
      area.height - WINDOW_TOP_INSET - dockInset,
    );
    const w = Math.min(preferred.w, bounds.w);
    const h = Math.min(preferred.h, safeH);
    const targetY = Math.min(
      Math.round(bounds.y + (safeH - h) / 2 + offset),
      bounds.y + safeH - h,
    );
    return fitRectToWorkArea(
      {
        x: Math.round(bounds.x + (bounds.w - w) / 2 + offset),
        y: Math.max(bounds.y, targetY),
        w,
        h,
      },
      area,
    );
  }
  const w = Math.min(
    phone ? 480 : 960,
    Math.max(MIN_W, window.innerWidth - 220),
  );
  const h = Math.min(
    phone ? 780 : 620,
    Math.max(MIN_H, window.innerHeight - (phone ? 100 : 220)),
  );
  return {
    x: Math.max(20, (window.innerWidth - w) / 2 - 60 + offset),
    y: Math.max(WINDOW_TOP_INSET, (window.innerHeight - h) / 2 - 40 + offset),
    w,
    h,
  };
}

export function detectSnapZone(
  clientX: number,
  clientY: number,
  workArea: ScreenWorkArea,
): WindowSnapZone {
  const cornerH = Math.max(120, Math.round(workArea.height * 0.22));
  if (clientX <= workArea.x + 22) {
    if (clientY <= workArea.y + cornerH) return "top-left";
    if (clientY >= workArea.y + workArea.height - cornerH) return "bottom-left";
    return "left";
  }
  if (clientX >= workArea.x + workArea.width - 24) {
    if (clientY <= workArea.y + cornerH) return "top-right";
    if (clientY >= workArea.y + workArea.height - cornerH) {
      return "bottom-right";
    }
    return "right";
  }
  if (clientY <= workArea.y + MENU_BAR_HEIGHT) {
    return "maximize";
  }
  return "none";
}
