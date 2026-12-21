import { createElement } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ECHO_GLASS_ICON_IDS,
  ECHO_GLASS_TONES,
  TV_TILE_ICONS,
  echoGlassIconForApp,
  type TVTileIconKey,
} from "@/core/icons/echo-glass-icons";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { TVTileArt } from "@/app/tv/tile-art";

describe("Echo app icon family", () => {
  it("keeps every gradient and clip local even when two copies share the same page", () => {
    const { container } = render(
      createElement(
        "div",
        null,
        ...ECHO_GLASS_ICON_IDS.flatMap((icon) =>
          (["square", "tv", "square"] as const).map((variant, i) =>
            createElement(EchoAppIcon, { icon, variant, key: icon + i }),
          ),
        ),
      ),
    );
    const ids = Array.from(
      container.querySelectorAll("[id]"),
      (node) => node.id,
    );
    expect(new Set(ids).size).toBe(ids.length);
    for (const svg of container.querySelectorAll("svg")) {
      const ownIds = new Set(
        Array.from(svg.querySelectorAll("[id]"), (node) => node.id),
      );
      for (const ref of svg.outerHTML.matchAll(/url\(#([^)]+)\)/g)) {
        expect(ownIds.has(ref[1]!), svg.dataset.icon).toBe(true);
      }
    }
  });

  it("uses the same simple flat plate in the launcher and TV without extra scene art", () => {
    for (const { icon } of Object.values(TV_TILE_ICONS)) {
      for (const variant of ["square", "tv"] as const) {
        const { container, unmount } = render(
          createElement(EchoAppIcon, { icon, variant }),
        );
        const svg = container.querySelector("svg")!;
        expect(
          svg.querySelector(
            "radialGradient, image, filter, animate, animateTransform",
          ),
        ).toBeNull();
        const plate = svg.querySelector(".tv-layer-back > rect");
        expect(plate).toHaveAttribute("rx", variant === "tv" ? "0" : "22");
        expect(plate).toHaveAttribute(
          "width",
          variant === "tv" ? "160" : "100",
        );
        unmount();
      }
    }
  });

  it("draws pure-vector 4K artwork without bitmap blur filters for every registered icon", () => {
    for (const id of ECHO_GLASS_ICON_IDS) {
      const { container, unmount } = render(
        createElement(EchoAppIcon, { icon: id }),
      );
      const svg = container.querySelector("svg");
      expect(svg, id).toBeInTheDocument();
      expect(container.querySelector("filter, feGaussianBlur"), id).toBeNull();
      unmount();
    }
  });

  it("renders three-layer parallax artwork for every TV tile", () => {
    for (const key of Object.keys(TV_TILE_ICONS) as TVTileIconKey[]) {
      const { container, unmount } = render(
        createElement(TVTileArt, { app: key }),
      );
      expect(
        container.querySelector("svg.tv-tile-object"),
        key,
      ).toBeInTheDocument();
      expect(container.querySelector(".tv-layer-back"), key).not.toBeNull();
      expect(container.querySelector(".tv-layer-mid"), key).not.toBeNull();
      expect(container.querySelector(".tv-layer-front"), key).not.toBeNull();
      unmount();
    }
  });

  it("gives the browser an independently moving cursor on both surfaces", () => {
    const browser = echoGlassIconForApp("echo:/browser");
    expect(browser?.icon).toBe("globe");
    for (const variant of ["square", "tv"] as const) {
      const { container, unmount } = render(
        createElement(EchoAppIcon, { icon: browser!.icon, variant }),
      );
      expect(
        container.querySelector(".tv-layer-front .echo-web-cursor"),
      ).toBeInTheDocument();
      expect(container.querySelectorAll(".echo-part")).toHaveLength(1);
      expect(container.querySelector("[stroke-dasharray]")).toBeNull();
      unmount();
    }
  });

  it("maps desktop apps by route and ignores the surface query", () => {
    expect(echoGlassIconForApp("echo:/workspace/organizations")?.icon).toBe(
      "organization",
    );
    expect(echoGlassIconForApp("system:finder")).toEqual({
      icon: "folder",
      tone: "ocean",
    });
    expect(
      echoGlassIconForApp("echo:/workspace/storage?surface=company"),
    ).toEqual({ icon: "database", tone: "lagoon" });
    expect(echoGlassIconForApp("echo:/tv")).toEqual({
      icon: "play",
      tone: "coral",
    });
    expect(echoGlassIconForApp("native:org.example.app")).toBeUndefined();
    expect(echoGlassIconForApp(undefined)).toBeUndefined();
  });

  it("never repeats a tone between neighbouring TV tiles", () => {
    const rows = [
      ["echo", "library", "photos", "apps", "computer", "settings"],
      ["search", "file", "remote", "scenes", "screensaver", "sources"],
    ] as const;
    for (const row of rows) {
      for (let i = 1; i < row.length; i += 1) {
        expect(TV_TILE_ICONS[row[i]!].tone).not.toBe(
          TV_TILE_ICONS[row[i - 1]!].tone,
        );
      }
    }
    rows[0].forEach((key, column) => {
      expect(TV_TILE_ICONS[rows[1][column]!].tone).not.toBe(
        TV_TILE_ICONS[key].tone,
      );
    });
    for (const { tone } of Object.values(TV_TILE_ICONS)) {
      expect(ECHO_GLASS_TONES).toContain(tone);
    }
  });
});
