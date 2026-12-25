import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TVWallpaperBackdrop } from "./tv-wallpaper-backdrop";

describe("TVWallpaperBackdrop", () => {
  it("renders a responsive srcSet for bundled multi-width Echo scenes", () => {
    const { container } = render(
      <TVWallpaperBackdrop url="/echo/wallpaper-universe-2560.webp" />,
    );
    const img = container.querySelector("img.tv-wallpaper-layer");
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute("src", "/echo/wallpaper-universe-2560.webp");
    expect(img).toHaveAttribute(
      "srcset",
      "/echo/wallpaper-universe-2560.webp 2560w, /echo/wallpaper-universe-3840.webp 3840w, /echo/wallpaper-universe-5120.webp 5120w",
    );
    expect(img).toHaveAttribute("sizes", "100vw");
  });

  it("omits srcSet for single-file TV photography and crossfades cleanly on switch", () => {
    vi.useFakeTimers();
    try {
      const { container, rerender } = render(
        <TVWallpaperBackdrop url="/tv/wallpapers/alpine.webp" />,
      );
      const initial = container.querySelector("img.tv-wallpaper-layer");
      expect(initial).toHaveAttribute("src", "/tv/wallpapers/alpine.webp");
      expect(initial).not.toHaveAttribute("srcset");

      rerender(<TVWallpaperBackdrop url="/tv/wallpapers/orbit.webp" />);
      expect(container.querySelectorAll("img.tv-wallpaper-layer")).toHaveLength(2);
      expect(
        container.querySelector("img.tv-wallpaper-layer-in"),
      ).toHaveAttribute("src", "/tv/wallpapers/orbit.webp");

      act(() => {
        vi.advanceTimersByTime(650);
      });
      expect(container.querySelectorAll("img.tv-wallpaper-layer")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
