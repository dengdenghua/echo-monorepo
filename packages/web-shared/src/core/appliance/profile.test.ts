import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_OS_PROFILE,
  fetchOSProfile,
  installOSComponent,
  isComponentInstalled,
  readCachedDefaultShellMode,
} from "./profile";
import { chooseShellMode, preferredShellRoute } from "@/core/router/shell-mode";

describe("OS profile & shell mode defaults", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("caches tv default shell mode from tv-lite profile and respects explicit user choice", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        profile: "tv-lite",
        defaultShellMode: "tv",
        components: [
          {
            id: "desktop-env",
            name: "办公模式与桌面工作台",
            description: "desc",
            tier: 2,
            estimatedMb: 180,
            status: "not_installed",
            installed: false,
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const summary = await fetchOSProfile();
    expect(summary.profile).toBe("tv-lite");
    expect(readCachedDefaultShellMode()).toBe("tv");
    expect(preferredShellRoute(readCachedDefaultShellMode())).toBe("/tv");
    expect(isComponentInstalled(summary, "desktop-env")).toBe(false);

    chooseShellMode("desktop");
    expect(preferredShellRoute(readCachedDefaultShellMode())).toBe("/desktop");
  });

  it("falls back safely to full profile when endpoint is unavailable", async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error("offline")) as unknown as typeof fetch;
    const summary = await fetchOSProfile();
    expect(summary).toEqual(DEFAULT_OS_PROFILE);
    expect(isComponentInstalled(summary, "desktop-env")).toBe(true);
  });

  it("installs a component through POST /api/appliance/components/:id/install", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        component: {
          id: "desktop-env",
          name: "办公模式与桌面工作台",
          description: "desc",
          tier: 2,
          estimatedMb: 180,
          status: "installed",
          installed: true,
        },
      }),
    }) as unknown as typeof fetch;

    const installed = await installOSComponent("desktop-env");
    expect(installed.installed).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/appliance/components/desktop-env/install",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
