import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppWindow } from "./app-window";

describe("AppWindow same-origin embed proxy toggle", () => {
  afterEach(() => {
    cleanup();
  });

  it("toggles third-party HTTP iframe src between direct URL and /api/appliance/embed-proxy/fetch", () => {
    const { container } = render(
      <AppWindow
        win={{
          id: "ext-docs",
          title: "外部文档",
          url: "https://docs.example.com/app",
        }}
        index={0}
        focused
        onFocus={vi.fn()}
        onClose={vi.fn()}
        onMinimize={vi.fn()}
      />,
    );

    const iframe = container.querySelector("iframe");
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute("src")).toBe("https://docs.example.com/app");

    const toggle = screen.getByTestId("window-proxy-embed-toggle");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(iframe?.getAttribute("src")).toBe(
      "/api/appliance/embed-proxy/fetch?url=https%3A%2F%2Fdocs.example.com%2Fapp",
    );

    fireEvent.click(toggle);
    expect(iframe?.getAttribute("src")).toBe("https://docs.example.com/app");
  });

  it("honors initial proxyEmbed=true when launched from guardrails", () => {
    const { container } = render(
      <AppWindow
        win={{
          id: "proxied-1",
          title: "自托管面板",
          url: "http://127.0.0.1:13000/#/about",
          proxyEmbed: true,
        }}
        index={0}
        focused
        onFocus={vi.fn()}
        onClose={vi.fn()}
        onMinimize={vi.fn()}
      />,
    );

    const iframe = container.querySelector("iframe");
    expect(iframe?.getAttribute("src")).toBe(
      "/api/appliance/embed-proxy/fetch?url=http%3A%2F%2F127.0.0.1%3A13000%2F%23%2Fabout",
    );
    expect(
      screen.getByTestId("window-proxy-embed-toggle").getAttribute("aria-pressed"),
    ).toBe("true");
  });
});
