import { describe, expect, it } from "vitest";

import { resolveSystemSettingsSurface } from "./system-settings-surface";

describe("resolveSystemSettingsSurface", () => {
  it("keeps native operating-system settings in a native Linux desktop shell", () => {
    expect(resolveSystemSettingsSurface(true)).toBe("native");
    expect(
      resolveSystemSettingsSurface(true, {
        platform: "linux",
        nativeShell: true,
      }),
    ).toBe("native");
  });

  it("opens Echo settings on Windows/macOS standalone shells even when apps API exists", () => {
    expect(
      resolveSystemSettingsSurface(true, {
        platform: "win32",
        nativeShell: false,
      }),
    ).toBe("echo");
    expect(
      resolveSystemSettingsSurface(true, {
        platform: "darwin",
        nativeShell: false,
      }),
    ).toBe("echo");
    expect(
      resolveSystemSettingsSurface(true, {
        platform: "linux",
        nativeShell: false,
      }),
    ).toBe("echo");
  });

  it("opens Echo settings on browser and NAS desktops", () => {
    expect(resolveSystemSettingsSurface(false)).toBe("echo");
  });
});
