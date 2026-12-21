import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { echoGlassIconForApp } from "@/core/icons/echo-glass-icons";
import { getEchoAppArtwork } from "./echo-app-artworks";

const SYSTEM_APP_IDS = [
  "system:finder",
  "system:files",
  "system:launchpad",
  "system:app-store",
  "echo:/hub",
  "echo:/workspace/store",
  "echo:/browser",
  "echo:/photos",
  "echo:/phone-mirror",
  "echo:/device-link",
  "echo:/storage-center",
  "echo:/workspace/storage",
  "system:tasks",
  "system:activity-monitor",
  "echo:/workspace/observability",
  "system:settings",
  "echo:/workspace",
  "echo:/workspace/realtime/new",
  "echo:/workspace/organizations",
  "echo:/workspace/knowledge?tab=recent",
  "system:decision-inbox",
];

describe("Echo app artworks", () => {
  it.each(SYSTEM_APP_IDS)("uses the shared app icon for %s", (appId) => {
    const expected = echoGlassIconForApp(appId);
    expect(expected).toBeDefined();
    const { container } = render(<>{getEchoAppArtwork(appId)}</>);
    const tile = container.firstElementChild;
    expect(tile).toHaveAttribute("data-echo-art", expected!.icon);
    expect(tile).toHaveAttribute("data-echo-tone", expected!.tone);
    expect(tile?.children).toHaveLength(1);
    const svg = tile?.firstElementChild;
    expect(svg).toHaveAttribute("data-art", "liquid-glass");
    expect(svg).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps simultaneous instances independent when SVG definitions are used", () => {
    const { container } = render(
      <>
        {getEchoAppArtwork("system:finder")}
        {getEchoAppArtwork("system:finder")}
        {getEchoAppArtwork("echo:/photos")}
      </>,
    );
    const ids = Array.from(
      container.querySelectorAll("[id]"),
      (node) => node.id,
    );
    expect(new Set(ids).size).toBe(ids.length);
    for (const svg of container.querySelectorAll("svg[data-art]")) {
      const local = new Set(
        Array.from(svg.querySelectorAll("[id]"), (node) => node.id),
      );
      for (const [, id] of svg.innerHTML.matchAll(/url\(#([^)]+)\)/g)) {
        expect(local.has(id!)).toBe(true);
      }
    }
  });

  it("distinguishes terminal logs from the activity monitor", () => {
    const { container } = render(
      <>
        {getEchoAppArtwork("echo:/workspace/observability")}
        {getEchoAppArtwork("system:activity-monitor")}
      </>,
    );
    expect(container.children[0]).toHaveAttribute("data-echo-art", "terminal");
    expect(container.children[1]).toHaveAttribute("data-echo-art", "pulse");
  });

  it("returns null for unknown apps so callers can use a fallback", () => {
    expect(getEchoAppArtwork("unknown:app")).toBeNull();
    expect(getEchoAppArtwork("constructor")).toBeNull();
    expect(getEchoAppArtwork(undefined)).toBeNull();
  });
});
