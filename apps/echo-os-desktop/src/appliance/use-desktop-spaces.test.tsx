import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  computeAutoTileGeometries,
  isStaleLandscapeStrip,
  maximizedRect,
  tiledRect,
} from "./app-window-geometry";
import {
  DEFAULT_SPACE_ID,
  MAX_DESKTOP_SPACES,
  useDesktopSpaces,
} from "./use-desktop-spaces";

describe("useDesktopSpaces", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("initializes with primary space, creates up to 6 spaces, moves windows, and migrates on delete", () => {
    const { result } = renderHook(() => useDesktopSpaces("alice"));

    expect(result.current.spaces).toEqual([{ id: DEFAULT_SPACE_ID, name: "桌面 1" }]);
    expect(result.current.activeSpaceId).toBe(DEFAULT_SPACE_ID);

    act(() => {
      result.current.assignWindowToSpace("win-1");
    });
    expect(result.current.spaceForWindow("win-1")).toBe(DEFAULT_SPACE_ID);

    act(() => {
      const created = result.current.createSpace("研发空间");
      expect(created?.name).toBe("研发空间");
    });
    expect(result.current.spaces).toHaveLength(2);
    const space2Id = result.current.spaces[1]!.id;
    expect(result.current.activeSpaceId).toBe(space2Id);

    act(() => {
      result.current.moveWindowToSpace("win-1", space2Id);
    });
    expect(result.current.spaceForWindow("win-1")).toBe(space2Id);
    expect(result.current.windowCountInSpace(space2Id, ["win-1"])).toBe(1);

    // Deleting space2 migrates its window back to primary space-1 and switches active space
    act(() => {
      result.current.deleteSpace(space2Id);
    });
    expect(result.current.spaces).toHaveLength(1);
    expect(result.current.activeSpaceId).toBe(DEFAULT_SPACE_ID);
    expect(result.current.spaceForWindow("win-1")).toBe(DEFAULT_SPACE_ID);

    // Enforce max cap
    act(() => {
      for (let i = 0; i < 10; i++) {
        result.current.createSpace();
      }
    });
    expect(result.current.spaces).toHaveLength(MAX_DESKTOP_SPACES);
  });

  it("preserves intentional left/right split tiles at 1280x800 while still rejecting stale narrow strips", () => {
    const area = { x: 0, y: 28, width: 1280, height: 772 };
    const preferredSize = { w: 1120, h: 720 };
    const left = tiledRect(area, "left");
    const right = tiledRect(area, "right");

    expect(
      isStaleLandscapeStrip({ ...left, maximized: false }, preferredSize, area),
    ).toBe(false);
    expect(
      isStaleLandscapeStrip({ ...right, maximized: false }, preferredSize, area),
    ).toBe(false);
    expect(
      isStaleLandscapeStrip(
        { x: 200, y: 120, w: 420, h: 640, maximized: false },
        preferredSize,
        area,
      ),
    ).toBe(true);
  });

  it("computes 70/30 golden split and Auto-Tile geometries for 1..4 windows", () => {
    const area = { x: 0, y: 28, width: 1280, height: 772 };
    const left70 = tiledRect(area, "left-70");
    const right30 = tiledRect(area, "right-30");
    expect(left70.w).toBeGreaterThan(right30.w);
    expect(right30.x).toBe(left70.x + left70.w + 8);

    const tile1 = computeAutoTileGeometries(["w1"], area);
    expect(tile1.w1?.maximized).toBe(true);

    const tile2 = computeAutoTileGeometries(["w1", "w2"], area);
    expect(tile2.w1?.w).toBeLessThan(700);
    expect(tile2.w2?.x).toBe((tile2.w1?.x ?? 0) + (tile2.w1?.w ?? 0) + 8);

    const tile3 = computeAutoTileGeometries(["w1", "w2", "w3"], area);
    expect(tile3.w1?.h).toBeGreaterThan(tile3.w2?.h ?? 0);
    expect(tile3.w3?.y).toBeGreaterThan(tile3.w2?.y ?? 0);

    const tile4 = computeAutoTileGeometries(["w1", "w2", "w3", "w4"], area);
    expect(Object.keys(tile4)).toHaveLength(4);
    expect(tile4.w4?.x).toBeGreaterThan(tile4.w1?.x ?? 0);
    expect(tile4.w4?.y).toBeGreaterThan(tile4.w1?.y ?? 0);
  });

  it.each([
    [360, 740, 1],
    [390, 844, 5],
    [1024, 720, 8],
    [1280, 720, 10],
  ])("keeps %i×%i auto-tiles inside the work area with %i windows", (width, height, count) => {
    const area = { x: 12, y: 25, width, height };
    const bounds = maximizedRect(area);
    expect(bounds.x + bounds.w).toBeLessThanOrEqual(area.x + width);
    const ids = Array.from({ length: count }, (_, i) => `w${i}`);
    const tiles = computeAutoTileGeometries(ids, area);
    expect(Object.keys(tiles)).toEqual(ids);
    for (const tile of Object.values(tiles)) {
      expect(tile.w).toBeGreaterThanOrEqual(Math.min(360, bounds.w));
      expect(tile.h).toBeGreaterThanOrEqual(Math.min(240, bounds.h));
      expect(tile.x).toBeGreaterThanOrEqual(bounds.x);
      expect(tile.y).toBeGreaterThanOrEqual(bounds.y);
      expect(tile.x + tile.w).toBeLessThanOrEqual(bounds.x + bounds.w);
      expect(tile.y + tile.h).toBeLessThanOrEqual(bounds.y + bounds.h);
    }
  });
});
