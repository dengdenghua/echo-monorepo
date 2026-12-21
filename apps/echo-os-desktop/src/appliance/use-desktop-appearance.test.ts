import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { LIQUID_GLASS_TUNING_STORAGE_KEY } from "./liquid-glass-settings";
import {
  OS_APPEARANCE_CHANGE_EVENT,
  readCustomOsWallpaper,
} from "./custom-wallpaper";
import {
  readDesktopWallpaperUrl,
  resolveAutoDesktopTheme,
  useDesktopAppearance,
} from "./use-desktop-appearance";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

const APPEARANCE_KEY = "echo:desktop-appearance";

it("uses the desktop wallpaper and theme tone for a following TV", () => {
  expect(readDesktopWallpaperUrl()).toBe("/echo/wallpaper-serenity-2560.webp");
  localStorage.setItem(
    APPEARANCE_KEY,
    JSON.stringify({ theme: "theme-white", wallpaper: "aurora" }),
  );
  expect(readDesktopWallpaperUrl()).toBe(
    "/echo/wallpaper-aurora-snow-2560.webp",
  );
});

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove(
    "theme-white",
    "theme-glass",
    "theme-dark",
  );
});

it("falls back to the default appearance when storage is empty", () => {
  const { result } = renderHook(useDesktopAppearance);
  expect(result.current.theme).toBe("theme-white");
  expect(result.current.liquidGlassStyle).toBe("softlight");
  expect(result.current.liquidGlassIntensity).toBe("weak");
  expect(result.current.wallpaper).toBe("landscape");
});

it("persists and restores the new wallpaper choice", () => {
  const { result, unmount } = renderHook(useDesktopAppearance);
  act(() => result.current.setWallpaper("violet-ribbon"));
  unmount();
  expect(renderHook(useDesktopAppearance).result.current.wallpaper).toBe(
    "violet-ribbon",
  );
});

it("migrates the four legacy keys so an existing user keeps their preferences", () => {
  localStorage.setItem("echo-desktop-theme", "theme-dark");
  localStorage.setItem("echo:liquid-glass-style", "softlight");
  localStorage.setItem("echo:liquid-glass-intensity", "strong");
  localStorage.setItem("echo:desktop-wallpaper", "sunset");
  localStorage.setItem(
    LIQUID_GLASS_TUNING_STORAGE_KEY,
    JSON.stringify({ transparency: 55, frost: 40 }),
  );

  const { result } = renderHook(useDesktopAppearance);

  expect(result.current.theme).toBe("theme-dark");
  expect(result.current.liquidGlassStyle).toBe("softlight");
  expect(result.current.liquidGlassIntensity).toBe("strong");
  expect(result.current.wallpaper).toBe("sunset");
  expect(result.current.liquidGlassTuning.transparency).toBe(55);
  expect(result.current.liquidGlassTuning.frost).toBe(40);
});

it("maps retired wallpaper aliases onto the current variants", () => {
  localStorage.setItem("echo:desktop-wallpaper", "sequoia");
  const { result } = renderHook(useDesktopAppearance);
  expect(result.current.wallpaper).toBe("aurora");
});

it("prefers the unified key over the legacy keys once it exists", () => {
  localStorage.setItem(
    APPEARANCE_KEY,
    JSON.stringify({ theme: "theme-glass", wallpaper: "midnight" }),
  );
  // 旧键留着旧值，不应再影响结果。
  localStorage.setItem("echo-desktop-theme", "theme-dark");
  localStorage.setItem("echo:desktop-wallpaper", "orbit");

  const { result } = renderHook(useDesktopAppearance);
  expect(result.current.theme).toBe("theme-glass");
  expect(result.current.wallpaper).toBe("midnight");
});

it("links the glass preset when the theme changes", () => {
  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.setTheme("theme-dark"));

  // 暗夜黑必须配 crystal + strong，否则玻璃在深底上会发灰。
  expect(result.current.liquidGlassStyle).toBe("crystal");
  expect(result.current.liquidGlassIntensity).toBe("strong");
  expect(document.documentElement.classList.contains("theme-dark")).toBe(true);
  // Portalled menus and dialogs follow the desktop through the token scope.
  expect(document.documentElement.dataset.echoTheme).toBe("graphite");
  act(() => result.current.setTheme("theme-white"));
  expect(document.documentElement.dataset.echoTheme).toBe("snow");
});

it("keeps the glass preset when the caller opts out of linking", () => {
  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.setLiquidGlassStyle("softlight"));
  act(() => result.current.setTheme("theme-dark", { linkGlass: false }));

  expect(result.current.theme).toBe("theme-dark");
  expect(result.current.liquidGlassStyle).toBe("softlight");
});

it("writes the unified key and mirrors the legacy keys for existing readers", () => {
  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.setWallpaper("aurora"));

  expect(
    JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "{}"),
  ).toMatchObject({ wallpaper: "aurora" });
  expect(localStorage.getItem("echo:desktop-wallpaper")).toBe("aurora");
});

it("cycles wallpapers in a stable order", () => {
  const { result } = renderHook(useDesktopAppearance);
  const seen: string[] = [];
  for (let step = 0; step < 15; step += 1) {
    act(() => result.current.cycleWallpaper());
    seen.push(result.current.wallpaper);
  }
  expect(seen).toEqual([
    "nature",
    "glass",
    "universe",
    "serenity",
    "living",
    "daycycle",
    "lakeshore",
    "daylight",
    "aurora",
    "sunset",
    "midnight",
    "ocean-glass",
    "violet-ribbon",
    "amber-dusk",
    "landscape",
  ]);
});

it("normalizes an out-of-range tuning patch instead of persisting it raw", () => {
  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.patchLiquidGlassTuning({ transparency: 999 }));

  // 上限是 100，超出必须被夹紧。
  expect(result.current.liquidGlassTuning.transparency).toBe(100);
  expect(result.current.liquidGlassUsesNativeDefaults).toBe(false);
});

it("restores the stock glass look on reset", () => {
  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.setLiquidGlassIntensity("strong"));
  act(() => result.current.patchLiquidGlassTuning({ frost: 64 }));
  act(() => result.current.resetLiquidGlass());

  expect(result.current.liquidGlassStyle).toBe("crystal");
  expect(result.current.liquidGlassIntensity).toBe("balanced");
  expect(result.current.liquidGlassUsesNativeDefaults).toBe(true);
});

it("survives a corrupt unified payload without throwing", () => {
  localStorage.setItem(APPEARANCE_KEY, "{not json");
  const { result } = renderHook(useDesktopAppearance);
  expect(result.current.theme).toBe("theme-white");
  expect(result.current.wallpaper).toBe("landscape");
});

it.each(["origin", "orbit", "tahoe"])(
  "resolves retired %s to the landscape without rewriting either preference format",
  (wallpaper) => {
    const legacy = "echo:desktop-wallpaper";
    localStorage.setItem("echo-desktop-theme", "theme-dark");
    localStorage.setItem(legacy, wallpaper);
    expect(readDesktopWallpaperUrl()).toContain("wallpaper-living-");
    expect(localStorage.getItem(APPEARANCE_KEY)).toBeNull();

    const saved = JSON.stringify({ theme: "theme-white", wallpaper });
    localStorage.setItem(APPEARANCE_KEY, saved);
    const { result } = renderHook(useDesktopAppearance);
    expect(result.current.wallpaper).toBe("landscape");
    expect(readDesktopWallpaperUrl()).toContain("wallpaper-serenity-");
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe(saved);
    expect(localStorage.getItem(legacy)).toBe(wallpaper);
  },
);

it("preserves the user-selected wallpaper when switching themes", () => {
  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.setWallpaper("aurora"));
  act(() => result.current.setTheme("theme-dark"));

  expect(result.current.theme).toBe("theme-dark");
  expect(result.current.wallpaper).toBe("aurora");
  expect(result.current.liquidGlassStyle).toBe("crystal");
  expect(result.current.liquidGlassIntensity).toBe("strong");

  act(() => result.current.setTheme("theme-white"));
  expect(result.current.wallpaper).toBe("aurora");
});

it("supports scheduled and system theme modes cleanly", () => {
  expect(
    resolveAutoDesktopTheme(
      "schedule",
      "theme-white",
      new Date(2026, 0, 1, 10, 0),
    ),
  ).toBe("theme-white");
  expect(
    resolveAutoDesktopTheme(
      "schedule",
      "theme-white",
      new Date(2026, 0, 1, 22, 0),
    ),
  ).toBe("theme-glass");

  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.setThemeMode("schedule"));
  expect(result.current.themeMode).toBe("schedule");
  act(() => result.current.setTheme("theme-dark"));
  expect(result.current.themeMode).toBe("manual");
});

it("stores custom wallpapers, notifies listeners, and clears cleanly", () => {
  const onChange = vi.fn();
  window.addEventListener(OS_APPEARANCE_CHANGE_EVENT, onChange);
  const { result } = renderHook(useDesktopAppearance);
  act(() =>
    result.current.setCustomWallpaper({
      url: "data:image/webp;base64,UklGRg==",
      label: "我的客厅",
      accent: "#38bdf8",
    }),
  );
  expect(result.current.wallpaper).toBe("custom");
  expect(readCustomOsWallpaper()?.label).toBe("我的客厅");
  expect(readDesktopWallpaperUrl()).toBe("data:image/webp;base64,UklGRg==");
  expect(onChange).toHaveBeenCalled();

  act(() => result.current.clearCustomWallpaper());
  expect(result.current.wallpaper).toBe("landscape");
  expect(readCustomOsWallpaper()).toBeNull();
  window.removeEventListener(OS_APPEARANCE_CHANGE_EVENT, onChange);
});

it("changes the scheduled artwork in place, without replacing the saved mode", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 6, 1, 8, 59));
    const { result, unmount } = renderHook(useDesktopAppearance);
    act(() => result.current.setWallpaper("daycycle"));
    expect(result.current.wallpaperPhase).toBe("living");
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.wallpaperPhase).toBe("serenity");
    expect(readDesktopWallpaperUrl()).toContain("serenity");
    for (const [hour, phase] of [
      [17, "nature"],
      [20, "universe"],
      [5, "living"],
    ] as const) {
      vi.setSystemTime(new Date(2026, 6, 2, hour, 1));
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(result.current.wallpaperPhase).toBe(phase);
      expect(result.current.wallpaper).toBe("daycycle");
      expect(readDesktopWallpaperUrl()).toContain(phase);
    }
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("retains a previously selected lakeshore image when switching themes", () => {
  localStorage.setItem(
    APPEARANCE_KEY,
    JSON.stringify({ theme: "theme-white", wallpaper: "lakeshore" }),
  );
  const { result } = renderHook(useDesktopAppearance);
  act(() => result.current.toggleTheme());
  expect(readDesktopWallpaperUrl()).toBe("/echo/wallpaper-lakeshore.webp");
});

it("keeps the previous selection if a custom upload cannot be saved", () => {
  const { result } = renderHook(useDesktopAppearance);
  const setItem = vi
    .spyOn(window.localStorage, "setItem")
    .mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
  try {
    act(() => {
      expect(
        result.current.setCustomWallpaper({
          url: "data:image/webp;base64,UklGRg==",
          label: "夕阳",
        }),
      ).toBe(false);
    });
    expect(result.current.wallpaper).toBe("landscape");
    expect(result.current.customWallpaper).toBeNull();
  } finally {
    setItem.mockRestore();
  }
});

it("uses the landscape pair for every theme and keeps a manually pinned scene", () => {
  const { result } = renderHook(useDesktopAppearance);
  expect(readDesktopWallpaperUrl()).toContain("wallpaper-serenity-");
  for (const theme of ["theme-glass", "theme-dark"] as const) {
    act(() => result.current.setTheme(theme));
    expect(readDesktopWallpaperUrl()).toContain("wallpaper-living-");
  }
  act(() => result.current.setTheme("theme-white"));
  expect(readDesktopWallpaperUrl()).toContain("wallpaper-serenity-");
  act(() => result.current.setWallpaper("living"));
  expect(readDesktopWallpaperUrl()).toContain("wallpaper-living-");
  act(() => result.current.setWallpaper("origin"));
  expect(result.current.wallpaper).toBe("landscape");
  expect(readDesktopWallpaperUrl()).toContain("wallpaper-serenity-");
});
