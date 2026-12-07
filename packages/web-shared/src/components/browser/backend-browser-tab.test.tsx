import { screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import {
  BackendBrowserTab,
  isFallbackScreenshot,
  screenshotDataUrl,
} from "./backend-browser-tab";
import type { BrowserTab } from "./browser-store";
import type { WebviewTabHandle } from "./webview-tab";

function makeTab(url = "https://example.com/"): BrowserTab {
  return {
    id: "backend-tab-1",
    url,
    title: "Example Domain",
    isLoading: false,
    device: "desktop",
  };
}

function stubBackendFetch(screenshotBody: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/api/browser/relay/status")) {
        return new Response(JSON.stringify({ connected: false }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/browser/launch")) {
        return new Response(JSON.stringify({ status: "launched" }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/browser/navigate")) {
        return new Response(
          JSON.stringify({
            url: "https://example.com/",
            title: "Example Domain",
          }),
          { headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/browser/screenshot/base64")) {
        return new Response(JSON.stringify(screenshotBody), {
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), {
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

describe("screenshotDataUrl & fallback detection", () => {
  it("respects explicit mime_type and sniffs SVG base64 prefixes", () => {
    expect(
      screenshotDataUrl({
        base64: "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==",
      }),
    ).toMatch(/^data:image\/svg\+xml;base64,PHN2Zy/);
    expect(
      isFallbackScreenshot({
        base64: "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==",
      }),
    ).toBe(true);

    expect(
      screenshotDataUrl({
        base64: "iVBORw0KGgo=",
        mime_type: "image/png",
        fallback: false,
      }),
    ).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(
      isFallbackScreenshot({
        base64: "iVBORw0KGgo=",
        mime_type: "image/png",
        fallback: false,
      }),
    ).toBe(false);
  });
});

describe("BackendBrowserTab rendering", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders an actionable compatibility card instead of a broken image on SVG fallback and hides corner overlay", async () => {
    const svgBase64 = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      "utf8",
    ).toString("base64");
    stubBackendFetch({
      base64: svgBase64,
      mime_type: "image/svg+xml",
      fallback: true,
      width: 1280,
      height: 800,
    });

    const ref = createRef<WebviewTabHandle>();
    renderWithProviders(
      <BackendBrowserTab
        tab={makeTab()}
        active
        onPatch={vi.fn()}
        imperativeRef={ref}
      />,
      { locale: "zh-CN" },
    );

    const fallbackCard = await screen.findByTestId(
      "backend-browser-fallback-card",
    );
    expect(fallbackCard).toBeVisible();
    expect(
      screen.getByRole("button", { name: "重试连接" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "外部浏览器打开" }),
    ).toHaveAttribute("href", "https://example.com/");
    expect(
      screen.getByRole("button", { name: "连接外部浏览器插件" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Example Domain" })).toBeNull();
    expect(screen.queryByRole("button", { name: "打开目录" })).toBeNull();
  });

  it("renders a real PNG screenshot cleanly without any permanent overlay capsule", async () => {
    stubBackendFetch({
      base64: "iVBORw0KGgo=",
      mime_type: "image/png",
      fallback: false,
      width: 1280,
      height: 800,
    });

    const ref = createRef<WebviewTabHandle>();
    renderWithProviders(
      <BackendBrowserTab
        tab={makeTab()}
        active
        onPatch={vi.fn()}
        imperativeRef={ref}
      />,
      { locale: "zh-CN" },
    );

    await waitFor(() => {
      const img = screen.getByRole("img", { name: "Example Domain" });
      expect(img).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo=");
    });
    expect(screen.queryByRole("button", { name: "打开目录" })).toBeNull();
  });
});
