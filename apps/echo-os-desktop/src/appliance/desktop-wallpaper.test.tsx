import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  DesktopWallpaperToneContext,
  DesktopWallpaperVariantContext,
  desktopWallpaperSources,
  getWallpaperAdaptivePalette,
  wallpaperAdaptiveCssVariables,
} from "./desktop-wallpaper";
import { MacDesktopWallpaperArtwork } from "./macos-shell";

describe("desktop wallpaper tone", () => {
  it("serves the snow variant of the Echo wallpaper for the snow desktop", () => {
    expect(desktopWallpaperSources("snow")).toEqual({
      url: "/echo/wallpaper-echo-snow-2560.webp",
      srcSet:
        "/echo/wallpaper-echo-snow-2560.webp 2560w, /echo/wallpaper-echo-snow-3840.webp 3840w",
      sizes: "100vw",
    });
  });

  it("keeps the graphite wallpaper outside a snow desktop", () => {
    const { container, rerender } = render(<MacDesktopWallpaperArtwork />);
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/echo/wallpaper-echo-2560.webp",
    );

    rerender(
      <DesktopWallpaperToneContext.Provider value="snow">
        <MacDesktopWallpaperArtwork />
      </DesktopWallpaperToneContext.Provider>,
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/echo/wallpaper-echo-snow-2560.webp",
    );
  });
});

describe("desktop wallpaper choices", () => {
  it("uses the original generated image for both desktop tones", () => {
    for (const tone of ["graphite", "snow"] as const) {
      expect(desktopWallpaperSources(tone, "daylight").url).toBe(
        "/echo/wallpaper-daylight.webp",
      );
      expect(desktopWallpaperSources(tone, "ocean-glass").url).toBe(
        "/echo/wallpaper-ocean-glass.webp",
      );
      expect(desktopWallpaperSources(tone, "violet-ribbon").url).toBe(
        "/echo/wallpaper-violet-ribbon.webp",
      );
      expect(desktopWallpaperSources(tone, "amber-dusk").url).toBe(
        "/echo/wallpaper-amber-dusk.webp",
      );
    }
  });
  it("serves each choice's own ECHO raster in the desktop's tone", () => {
    expect(desktopWallpaperSources("graphite", "aurora").url).toBe(
      "/echo/wallpaper-aurora-2560.webp",
    );
    expect(desktopWallpaperSources("snow", "aurora").srcSet).toBe(
      "/echo/wallpaper-aurora-snow-2560.webp 2560w, /echo/wallpaper-aurora-snow-3840.webp 3840w",
    );
    expect(desktopWallpaperSources("snow", "sunset").url).toBe(
      "/echo/wallpaper-sunset-snow-2560.webp",
    );
    expect(desktopWallpaperSources("graphite", "midnight").url).toBe(
      "/echo/wallpaper-midnight-2560.webp",
    );
    expect(desktopWallpaperSources("snow", "midnight").url).toBe(
      "/echo/wallpaper-midnight-snow-2560.webp",
    );
  });

  it("draws the chosen wallpaper, not 轨道, behind the desktop", () => {
    const { container } = render(
      <DesktopWallpaperToneContext.Provider value="snow">
        <DesktopWallpaperVariantContext.Provider value="sunset">
          <MacDesktopWallpaperArtwork />
        </DesktopWallpaperVariantContext.Provider>
      </DesktopWallpaperToneContext.Provider>,
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/echo/wallpaper-sunset-snow-2560.webp",
    );
  });

  it("computes adaptive accent tokens per wallpaper and crossfades on change", () => {
    const aurora = getWallpaperAdaptivePalette("aurora", "graphite");
    const sunset = getWallpaperAdaptivePalette("sunset", "snow");
    expect(aurora.accent).not.toBe(sunset.accent);
    expect(wallpaperAdaptiveCssVariables("orbit", "graphite")).toHaveProperty(
      "--echo-wallpaper-accent",
    );

    const { container, rerender } = render(
      <DesktopWallpaperToneContext.Provider value="graphite">
        <DesktopWallpaperVariantContext.Provider value="orbit">
          <MacDesktopWallpaperArtwork />
        </DesktopWallpaperVariantContext.Provider>
      </DesktopWallpaperToneContext.Provider>,
    );
    rerender(
      <DesktopWallpaperToneContext.Provider value="graphite">
        <DesktopWallpaperVariantContext.Provider value="aurora">
          <MacDesktopWallpaperArtwork />
        </DesktopWallpaperVariantContext.Provider>
      </DesktopWallpaperToneContext.Provider>,
    );
    expect(
      container.querySelector(".desktop-wallpaper-art-layer-prev"),
    ).toBeInTheDocument();
    expect(
      container.querySelector(".desktop-wallpaper-art-crossfade-in img"),
    ).toHaveAttribute("src", "/echo/wallpaper-aurora-2560.webp");
  });
});
