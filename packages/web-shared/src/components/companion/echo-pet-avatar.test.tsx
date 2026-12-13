import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EchoPetAvatar } from "./echo-pet-avatar";

describe("EchoPetAvatar", () => {
  let originalImage: typeof window.Image;
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    originalImage = window.Image;
    originalMatchMedia = window.matchMedia;
    vi.useFakeTimers();
  });

  afterEach(() => {
    window.Image = originalImage;
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("keeps droplet.png visible when prefers-reduced-motion is enabled", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    render(<EchoPetAvatar animated alt="Echo" />);
    const img = screen.getByRole("img", { name: "Echo" });
    expect(img).toBeVisible();
    expect(img).not.toHaveAttribute("hidden");
  });

  it("keeps droplet.png visible when canvas paints empty/transparent pixels", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const clearRect = vi.fn();
    const drawImage = vi.fn();
    const getImageData = vi.fn(() => ({
      data: new Uint8ClampedArray(320 * 320 * 4),
    }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect,
      drawImage,
      getImageData,
    } as unknown as CanvasRenderingContext2D);

    let createdImg: { onload: (() => void) | null } | null = null;
    class MockImage {
      complete = true;
      naturalWidth = 1280;
      naturalHeight = 1280;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        createdImg = this;
      }
    }
    window.Image = MockImage as unknown as typeof window.Image;

    render(<EchoPetAvatar animated alt="Echo" />);
    act(() => {
      createdImg?.onload?.();
    });

    const img = screen.getByRole("img", { name: "Echo" });
    expect(drawImage).toHaveBeenCalled();
    expect(img).not.toHaveAttribute("hidden");
  });

  it("switches to canvas once a non-empty sprite frame is painted", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const nonEmpty = new Uint8ClampedArray(320 * 320 * 4);
    nonEmpty[3] = 255;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: nonEmpty })),
    } as unknown as CanvasRenderingContext2D);

    let createdImg: { onload: (() => void) | null } | null = null;
    class MockImage {
      complete = true;
      naturalWidth = 1280;
      naturalHeight = 1280;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        createdImg = this;
      }
    }
    window.Image = MockImage as unknown as typeof window.Image;

    const { container } = render(<EchoPetAvatar animated alt="Echo" />);
    act(() => {
      createdImg?.onload?.();
    });

    const img = container.querySelector("img");
    expect(img).toHaveAttribute("hidden");
    const canvas = container.querySelector("canvas");
    expect(canvas).not.toHaveClass("opacity-0");
  });

  it("falls back to EchoOrbGlyph when droplet.png fails to load", () => {
    const { container } = render(<EchoPetAvatar animated alt="Echo" />);
    fireEvent.error(screen.getByRole("img", { name: "Echo" }));
    expect(container.querySelector("[data-echo-core]")).toBeInTheDocument();
  });
});
