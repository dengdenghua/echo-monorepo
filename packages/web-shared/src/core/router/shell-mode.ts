/** Input mode belongs to this device. Activity and playback belong to the account. */
export type ShellMode = "desktop" | "tv";
const preferenceKey = "echo:device-shell-mode";

export function preferredShellRoute(
  defaultMode: ShellMode = "desktop",
): "/desktop" | "/tv" {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved === "tv") return "/tv";
    if (saved === "desktop") return "/desktop";
    return defaultMode === "tv" ? "/tv" : "/desktop";
  } catch {
    return defaultMode === "tv" ? "/tv" : "/desktop";
  }
}

export function chooseShellMode(mode: ShellMode): "/desktop" | "/tv" {
  try {
    localStorage.setItem(preferenceKey, mode);
  } catch {
    // Navigation also works with storage disabled.
  }
  return mode === "tv" ? "/tv" : "/desktop";
}
