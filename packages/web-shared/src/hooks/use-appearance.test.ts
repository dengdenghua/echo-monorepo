import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useAppearance } from "./use-appearance";

const root = () => document.documentElement;

beforeEach(() => {
  window.localStorage.clear();
  delete root().dataset.theme;
  delete root().dataset.surfaceBg;
  delete root().dataset.backdropSoftness;
  root().removeAttribute("style");
});

afterEach(() => {
  window.localStorage.clear();
  delete root().dataset.theme;
  delete root().dataset.surfaceBg;
  delete root().dataset.backdropSoftness;
  root().removeAttribute("style");
});

describe("useAppearance palette, background & wallpaper", () => {
  it("defaults to ECHO unscoped palette and clean surface background", () => {
    const { result } = renderHook(() => useAppearance());
    expect(result.current.palette).toBe("echo");
    expect(result.current.surfaceBackground).toBe("clean");
    expect(result.current.backdropSoftness).toBe("balanced");
    expect(result.current.wallpaperId).toBe("echo-cosmos");
    expect(root().dataset.theme).toBeUndefined();
    expect(root().dataset.surfaceBg).toBeUndefined();
    expect(root().dataset.backdropSoftness).toBeUndefined();
  });

  it.each(["ocean", "forest", "amber", "violet", "rose"] as const)(
    "applies and persists curated palette %s and resets cleanly to echo",
    (paletteId) => {
      const { result } = renderHook(() => useAppearance());
      act(() => result.current.setPalette(paletteId));
      expect(result.current.palette).toBe(paletteId);
      expect(root().dataset.theme).toBe(paletteId);
      expect(window.localStorage.getItem("echo-palette")).toBe(paletteId);

      act(() => result.current.setPalette("echo"));
      expect(root().dataset.theme).toBeUndefined();
      expect(window.localStorage.getItem("echo-palette")).toBe("echo");
    },
  );

  it.each([
    "rouge",
    "steel",
    "apricot",
    "mint",
    "teal",
    "emerald",
    "custom",
  ])("migrates removed legacy %s palette safely to ECHO", (stored) => {
    window.localStorage.setItem("echo-palette", stored);
    window.localStorage.setItem("echo-custom-color", "#336699");
    root().dataset.theme = stored;
    root().style.setProperty("--primary", "#336699");

    const { result } = renderHook(() => useAppearance());

    expect(result.current.palette).toBe("echo");
    expect(root().dataset.theme).toBeUndefined();
    expect(root().style.getPropertyValue("--primary")).toBe("");
    expect(window.localStorage.getItem("echo-palette")).toBe("echo");
    expect(window.localStorage.getItem("echo-custom-color")).toBeNull();
  });

  it("applies surface background modes, softness, and syncs wallpapers across hooks", () => {
    const primaryHook = renderHook(() => useAppearance());
    const secondaryHook = renderHook(() => useAppearance());

    act(() => {
      primaryHook.result.current.setSurfaceBackground("wallpaper");
      primaryHook.result.current.setBackdropSoftness("soft");
      primaryHook.result.current.setWallpaperId("aurora");
    });

    expect(root().dataset.surfaceBg).toBe("wallpaper");
    expect(root().dataset.backdropSoftness).toBe("soft");
    expect(secondaryHook.result.current.surfaceBackground).toBe("wallpaper");
    expect(secondaryHook.result.current.backdropSoftness).toBe("soft");
    expect(secondaryHook.result.current.wallpaperId).toBe("aurora");

    act(() => {
      primaryHook.result.current.saveCustomWallpaper("data:image/png;base64,abc");
    });
    expect(secondaryHook.result.current.wallpaperId).toBe("custom");
    expect(secondaryHook.result.current.customWallpaper).toBe(
      "data:image/png;base64,abc",
    );

    act(() => {
      primaryHook.result.current.clearCustomWallpaper();
    });
    expect(secondaryHook.result.current.customWallpaper).toBe("");
    expect(secondaryHook.result.current.wallpaperId).toBe("echo-cosmos");
  });
});
