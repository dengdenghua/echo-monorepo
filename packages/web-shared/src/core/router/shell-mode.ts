/** Input mode belongs to this device. Activity and playback belong to the account. */
export type ShellMode = "desktop" | "tv";
export const SHELL_MODE_CHANGED_EVENT = "echo:shell-mode-changed";
const preferenceKey = "echo:device-shell-mode";

export function readEffectiveShellMode(
  defaultMode: ShellMode = "desktop",
): ShellMode {
  return preferredShellRoute(defaultMode) === "/tv" ? "tv" : "desktop";
}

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
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<{ mode: ShellMode }>(SHELL_MODE_CHANGED_EVENT, {
        detail: { mode },
      }),
    );
  }
  return mode === "tv" ? "/tv" : "/desktop";
}
