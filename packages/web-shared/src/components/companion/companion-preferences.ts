export const COMPANION_PREFS_EVENT = "echo:web-companion:prefs-changed";
export const COMPANION_HIDDEN_KEY = "echo:web-companion:hidden";
export const COMPANION_POS_KEY = "echo:web-companion:pos";
export const COMPANION_TV_POS_KEY = "echo:web-companion:pos:tv";

export type CompanionPrefsDetail =
  | { action: "visibility"; visible: boolean }
  | { action: "reset-position" };

export function emitCompanionPrefsChange(detail: CompanionPrefsDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<CompanionPrefsDetail>(COMPANION_PREFS_EVENT, { detail }));
}

export function isWebCompanionVisible(): boolean {
  try {
    return localStorage.getItem(COMPANION_HIDDEN_KEY) !== "1";
  } catch {
    return true;
  }
}

export function setWebCompanionVisible(visible: boolean): void {
  try {
    if (visible) localStorage.removeItem(COMPANION_HIDDEN_KEY);
    else localStorage.setItem(COMPANION_HIDDEN_KEY, "1");
  } catch {
    /* ignore storage errors */
  }
  emitCompanionPrefsChange({ action: "visibility", visible });
}

export function resetWebCompanionPositions(): void {
  try {
    localStorage.removeItem(COMPANION_POS_KEY);
    localStorage.removeItem(COMPANION_TV_POS_KEY);
  } catch {
    /* ignore storage errors */
  }
  emitCompanionPrefsChange({ action: "reset-position" });
}

interface ElectronCompanionBridge {
  desktopCompanion?: {
    getEnabled?: () => Promise<boolean | null>;
    setEnabled?: (enabled: boolean) => Promise<boolean | null>;
    refresh?: () => Promise<Record<string, unknown> | null>;
  };
}

function electronCompanionApi() {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { echo?: ElectronCompanionBridge }).echo?.desktopCompanion;
}

export function hasElectronCompanionBridge(): boolean {
  return Boolean(electronCompanionApi());
}

export async function readElectronCompanionEnabled(): Promise<boolean | null> {
  const api = electronCompanionApi();
  if (!api?.getEnabled) return null;
  try {
    const enabled = await api.getEnabled();
    return typeof enabled === "boolean" ? enabled : null;
  } catch {
    return null;
  }
}

export async function setElectronCompanionEnabled(enabled: boolean): Promise<boolean> {
  const api = electronCompanionApi();
  if (!api?.setEnabled) return false;
  try {
    return Boolean(await api.setEnabled(enabled));
  } catch {
    return false;
  }
}

export async function refreshElectronCompanion(): Promise<boolean> {
  const api = electronCompanionApi();
  if (!api?.refresh) return false;
  try {
    await api.refresh();
    return true;
  } catch {
    return false;
  }
}
