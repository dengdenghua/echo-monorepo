import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  DesktopWallpaperToneContext,
  DesktopWallpaperVariantContext,
  desktopWallpaperSources,
  desktopWallpaperThumbUrl,
  displayArtwork,
  wallpaperBrightness,
  getWallpaperAdaptivePalette,
  wallpaperAdaptiveCssVariables,
} from "./desktop-wallpaper";
import { MacDesktopWallpaperArtwork } from "./macos-shell";

describe("desktop wallpaper tone", () => {
  it("serves the light landscape at the three supported widths", () => {
    expect(desktopWallpaperSources("snow")).toEqual({
      url: "/echo/wallpaper-serenity-2560.webp",
      srcSet:
        "/echo/wallpaper-serenity-2560.webp 2560w, /echo/wallpaper-serenity-3840.webp 3840w, /echo/wallpaper-serenity-5120.webp 5120w",
      sizes: "100vw",
    });
  });

  it("keeps the graphite wallpaper outside a snow desktop", () => {
    const { container, rerender } = render(<MacDesktopWallpaperArtwork />);
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/echo/wallpaper-living-2560.webp",
    );

    rerender(
      <DesktopWallpaperToneContext.Provider value="snow">
        <MacDesktopWallpaperArtwork />
      </DesktopWallpaperToneContext.Provider>,
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/echo/wallpaper-serenity-2560.webp",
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

  it("draws the chosen wallpaper behind the desktop", () => {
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
    const next = container.querySelector(
      ".desktop-wallpaper-art-layer-active img",
    )!;
    fireEvent.load(next);
    expect(
      container.querySelector(".desktop-wallpaper-art-crossfade-in img"),
    ).toHaveAttribute("src", "/echo/wallpaper-aurora-2560.webp");
  });
});

describe("Echo scenes", () => {
  it.each([
    ["snow", "serenity", "light"],
    ["graphite", "living", "dark"],
  ] as const)(
    "matches the full image, preview and accent for the %s landscape",
    (tone, expected, brightness) => {
      expect(desktopWallpaperSources(tone, "landscape")).toEqual(
        desktopWallpaperSources(tone, expected),
      );
      expect(desktopWallpaperThumbUrl(tone, "landscape")).toBe(
        desktopWallpaperThumbUrl(tone, expected),
      );
      expect(getWallpaperAdaptivePalette("landscape", tone)).toEqual(
        getWallpaperAdaptivePalette(expected, tone),
      );
      expect(wallpaperBrightness("landscape", tone)).toBe(brightness);
      for (const retired of ["origin", "orbit"] as const) {
        expect(desktopWallpaperSources(tone, retired)).toEqual(
          desktopWallpaperSources(tone, expected),
        );
        expect(desktopWallpaperThumbUrl(tone, retired)).toBe(
          desktopWallpaperThumbUrl(tone, expected),
        );
        expect(getWallpaperAdaptivePalette(retired, tone)).toEqual(
          getWallpaperAdaptivePalette(expected, tone),
        );
      }
    },
  );

  it("uses matching previews and chooses a physical width only for bundled sets", () => {
    const url = "/echo/wallpaper-serenity-2560.webp";
    expect(desktopWallpaperSources("snow", "landscape").url).toBe(url);
    expect(desktopWallpaperThumbUrl("snow", "landscape")).toBe(
      "/echo/thumbs/wallpaper-serenity-thumb.webp",
    );
    expect(displayArtwork(url, 2560)).toBe(url);
    expect(displayArtwork(url, 2561)).toContain("-3840.webp");
    expect(displayArtwork(url, 3841)).toContain("-5120.webp");
    const external = "https://example.com" + url;
    expect(displayArtwork(external, 5000)).toBe(external);
    expect(displayArtwork("/echo/wallpaper-echo-2560.webp", 5000)).toBe(
      "/echo/wallpaper-echo-2560.webp",
    );
    expect(desktopWallpaperSources("graphite", "living").srcSet).toContain(
      "5120w",
    );
  });

  it("keeps readable foregrounds independent of the menu theme", () => {
    expect(wallpaperBrightness("universe", "snow")).toBe("dark");
    expect(wallpaperBrightness("glass", "graphite")).toBe("light");
    expect(wallpaperBrightness("custom", "graphite", 0.8)).toBe("light");
    expect(wallpaperBrightness("daycycle", "snow", undefined, 20)).toBe("dark");
    expect(wallpaperBrightness("daycycle", "graphite", undefined, 9)).toBe(
      "light",
    );
  });

  it("discards pending frames when the user changes their mind", () => {
    const screen = (value: "universe" | "nature" | "living") => (
      <DesktopWallpaperVariantContext.Provider value={value}>
        <MacDesktopWallpaperArtwork />
      </DesktopWallpaperVariantContext.Provider>
    );
    const { container, rerender } = render(screen("universe"));
    rerender(screen("nature"));
    const stale = container.querySelector(
      ".desktop-wallpaper-art-layer-active img",
    )!;
    rerender(screen("living"));
    fireEvent.load(stale);
    expect(
      container.querySelector(".desktop-wallpaper-art-layer-prev img"),
    ).toHaveAttribute("src", "/echo/wallpaper-universe-2560.webp");
    expect(
      container.querySelector(".desktop-wallpaper-art-layer-active img"),
    ).toHaveAttribute("src", "/echo/wallpaper-living-2560.webp");
    rerender(screen("universe"));
    expect(container.querySelectorAll("img")).toHaveLength(1);
  });
});
