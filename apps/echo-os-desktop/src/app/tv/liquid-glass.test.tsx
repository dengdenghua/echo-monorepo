import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import {
  computeBevelDisplacementVector,
  generateBevelMapDataUrl,
  TVLiquidGlassFilter,
} from "./liquid-glass-filter";
import {
  computeAdaptiveGlassTokens,
  estimateWallpaperLuminance,
} from "./use-tv-adaptive-glass";
import TVPage from "./page";
import { TVSettings } from "./settings";

const storageList = vi.hoisted(() => vi.fn());
const taskProjection = vi.hoisted(() => vi.fn());

vi.mock(import("@/core/storage/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listNASFiles: storageList,
  listNASSources: async () => [],
  listNASDirectory: async () => [],
  nasResourceId: () => undefined,
  getNASFileContentURL: (id: string) => `/api/storage/v1/files/${id}/content`,
}));
vi.mock("@/appliance/agent-health", () => ({
  useAgentDesktopHealth: () => ({ state: "unavailable" }),
}));
vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: taskProjection,
  startEchoTask: vi.fn(),
}));
vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: "tv-lg-test" } }),
}));
vi.mock("@/core/coder/api", () => ({
  getCoderModelProfile: async () => ({ execution_available: true }),
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  HTMLElement.prototype.scrollTo = vi.fn();
  storageList.mockReset();
  storageList.mockResolvedValue([]);
  taskProjection.mockReset();
  taskProjection.mockReturnValue({});
});

describe("TV Liquid Glass 2D SDF refraction & chromatic dispersion", () => {
  it("keeps flush monitor-bezel edges and center lens strictly neutral while curving exposed edges", () => {
    expect(computeBevelDisplacementVector(159.5, 128, 160, 256, "right")).toEqual({
      nx: 0,
      ny: 0,
    });
    expect(computeBevelDisplacementVector(80, 0.5, 160, 256, "right")).toEqual({
      nx: 0,
      ny: 0,
    });
    expect(computeBevelDisplacementVector(80, 255.5, 160, 256, "right")).toEqual({
      nx: 0,
      ny: 0,
    });
    expect(computeBevelDisplacementVector(80, 128, 160, 256, "right")).toEqual({
      nx: 0,
      ny: 0,
    });

    const leftBevel = computeBevelDisplacementVector(1, 128, 160, 256, "right");
    expect(leftBevel.nx).toBeLessThan(-0.7);
    expect(leftBevel.ny).toBe(0);

    const mirroredRightBevel = computeBevelDisplacementVector(
      159,
      128,
      160,
      256,
      "left",
    );
    expect(mirroredRightBevel.nx).toBeCloseTo(-leftBevel.nx, 5);
    expect(mirroredRightBevel.ny).toBe(0);

    expect(computeBevelDisplacementVector(128, 143.5, 256, 144, "bottom")).toEqual({
      nx: 0,
      ny: 0,
    });
    const bottomTopBevel = computeBevelDisplacementVector(
      128,
      1,
      256,
      144,
      "bottom-wide",
    );
    expect(bottomTopBevel.nx).toBe(0);
    expect(bottomTopBevel.ny).toBeLessThan(-0.7);

    expect(computeBevelDisplacementVector(112, 48, 224, 96, "pill")).toEqual({
      nx: 0,
      ny: 0,
    });
    const pillCorner = computeBevelDisplacementVector(6, 6, 224, 96, "pill");
    expect(pillCorner.nx).toBeLessThan(0);
    expect(pillCorner.ny).toBeLessThan(0);
  });

  it("mounts all 5 dock-aware RGB chromatic dispersion filters cleanly in JSDOM", () => {
    const { container } = renderWithProviders(<TVLiquidGlassFilter />);
    const expectedIds = [
      "tv-lg-lens-right",
      "tv-lg-lens-left",
      "tv-lg-lens-bottom",
      "tv-lg-lens-bottom-wide",
      "tv-lg-lens-pill",
      "tv-liquid-glass-lens",
    ];
    for (const id of expectedIds) {
      const filterEl = container.querySelector(`#${id}`);
      expect(filterEl).not.toBeNull();
      expect(filterEl?.querySelectorAll("feDisplacementMap")).toHaveLength(3);
      expect(filterEl?.querySelectorAll("feColorMatrix")).toHaveLength(3);
      expect(filterEl?.querySelectorAll('feBlend[mode="screen"]')).toHaveLength(2);
    }
    expect(generateBevelMapDataUrl("right")).toContain("data:image/");
  });
});

describe("TV Adaptive Luminance Liquid Glass tokens", () => {
  it("keeps brightness calm (< 1.0) across dark, medium, and bright scenes", () => {
    const orbit = computeAdaptiveGlassTokens(estimateWallpaperLuminance("orbit"));
    const ocean = computeAdaptiveGlassTokens(estimateWallpaperLuminance("ocean"));
    const lake = computeAdaptiveGlassTokens(estimateWallpaperLuminance("lake"));

    expect(orbit.tone).toBe("dark");
    expect(ocean.tone).toBe("medium");
    expect(lake.tone).toBe("bright");

    for (const res of [orbit, ocean, lake]) {
      expect(Number(res.vars["--tv-lg-bright"])).toBeLessThan(1);
      expect(Number(res.vars["--tv-lg-clear-bright"])).toBeLessThan(1);
      expect(res.vars["--tv-accent"]).toMatch(/^#[0-9a-f]{6}$/);
      expect(res.vars["--tv-accent-soft"]).toContain("rgba(");
      expect(res.vars["--tv-accent-rim"]).toContain("rgba(");
    }

    expect(Number(lake.vars["--tv-lg-tint-alpha"])).toBeGreaterThan(
      Number(orbit.vars["--tv-lg-tint-alpha"]),
    );
    expect(Number(lake.vars["--tv-lg-bright"])).toBeLessThan(
      Number(orbit.vars["--tv-lg-bright"]),
    );
  });

  it("updates TV shell adaptive luminance attribute on wallpaper change and animates preset thumb", async () => {
    const { container } = renderWithProviders(<TVPage />);
    const shell = screen.getByTestId("tv-shell");
    expect(shell).toHaveAttribute("data-glass-luminance", "medium");

    fireEvent.click(screen.getByRole("button", { name: "控制中心" }));
    fireEvent.click(screen.getByRole("button", { name: "画面与操作", exact: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "湖畔晴光" }));
    });
    expect(shell).toHaveAttribute("data-wallpaper", "lake");
    expect(shell).toHaveAttribute("data-glass-luminance", "bright");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "地球夜弧" }));
    });
    expect(shell).toHaveAttribute("data-wallpaper", "orbit");
    expect(shell).toHaveAttribute("data-glass-luminance", "dark");
    expect(container.querySelector("#tv-lg-lens-right")).not.toBeNull();
  });

  it("syncs segmented preset indicator index with active picture mode", () => {
    renderWithProviders(<TVSettings onClose={vi.fn()} />);
    const quick = screen.getByTestId("tv-quick-picture");
    const group = within(quick).getByRole("group", { name: "快捷画质预设" });
    expect(group).toHaveAttribute("data-active-index", "0");

    fireEvent.click(within(group).getByRole("button", { name: "电影" }));
    expect(group).toHaveAttribute("data-active-index", "1");
    expect(group.style.getPropertyValue("--preset-index")).toBe("1");
  });
});
