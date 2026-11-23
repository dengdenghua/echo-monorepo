export type SystemSettingsSurface = "native" | "echo";

export interface SystemSettingsSurfaceOptions {
  platform?: string;
  nativeShell?: boolean;
}

/**
 * Native Linux desktop shells own operating-system settings. Windows/macOS
 * standalone packages, browser sessions, and NAS desktops always use Echo's
 * internal settings.
 */
export function resolveSystemSettingsSurface(
  nativeAppsAvailable: boolean,
  options?: SystemSettingsSurfaceOptions,
): SystemSettingsSurface {
  if (!nativeAppsAvailable) return "echo";
  if (options?.platform && options.platform !== "linux") return "echo";
  if (options?.nativeShell === false) return "echo";
  return "native";
}
