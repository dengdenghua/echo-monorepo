import { useEffect, useState } from "react";

export const COMPANION_PREFS_EVENT = "echo:web-companion:prefs-changed";
export const COMPANION_HIDDEN_KEY = "echo:web-companion:hidden";
export const COMPANION_POS_KEY = "echo:web-companion:pos";
export const COMPANION_TV_POS_KEY = "echo:web-companion:pos:tv";
export const COMPANION_POS_PREFIX = "echo:web-companion-pos:v1:";
export const COMPANION_GREET_EVENT = "echo:companion-greet";
export const COMPANION_RIGHT_INSET_EVENT = "echo:companion-right-inset";
export const COMPANION_OVERLAY_EVENT = "echo:companion-overlay-active";

export const COMPANION_PET_WIDTH = 128;
export const COMPANION_PET_HEIGHT = 152;

export type CompanionPrefsDetail =
  | { action: "visibility"; visible: boolean }
  | { action: "reset-position" };


export function readCompanionOverlayActive(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.companionOverlayActive === "1";
}

export function setCompanionOverlayActive(active: boolean): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const prev = readCompanionOverlayActive();
  if (prev === active) return;
  if (active) {
    document.documentElement.dataset.companionOverlayActive = "1";
  } else {
    delete document.documentElement.dataset.companionOverlayActive;
  }
  window.dispatchEvent(
    new CustomEvent<{ active: boolean }>(COMPANION_OVERLAY_EVENT, {
      detail: { active },
    }),
  );
}

export function readCompanionRightInset(): number {
  if (typeof document === "undefined") return 0;
  const raw = document.documentElement.dataset.companionRightInset;
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

export function setCompanionRightInset(insetPx: number): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const next = Number.isFinite(insetPx) ? Math.max(0, Math.round(insetPx)) : 0;
  const prev = readCompanionRightInset();
  if (prev === next) return;
  if (next > 0) {
    document.documentElement.dataset.companionRightInset = String(next);
  } else {
    delete document.documentElement.dataset.companionRightInset;
  }
  window.dispatchEvent(
    new CustomEvent<{ insetPx: number }>(COMPANION_RIGHT_INSET_EVENT, {
      detail: { insetPx: next },
    }),
  );
}

export function isNativeDesktopCompanionHost(): boolean {
  if (typeof window === "undefined") return false;
  if (Reflect.get(window, "__ECHO_DESKTOP__") === true) return true;
  const echo = Reflect.get(window, "echo");
  if (typeof echo !== "object" || echo === null) return false;
  return (
    Reflect.get(echo, "isElectron") === true ||
    Boolean(Reflect.get(echo, "desktopCompanion"))
  );
}

export function emitCompanionPrefsChange(detail: CompanionPrefsDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<CompanionPrefsDetail>(COMPANION_PREFS_EVENT, { detail }));
}

export function emitCompanionGreet(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COMPANION_GREET_EVENT));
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

export const readCompanionVisible = isWebCompanionVisible;
export const setCompanionVisible = setWebCompanionVisible;

export function resetWebCompanionPositions(): void {
  try {
    localStorage.removeItem(COMPANION_POS_KEY);
    localStorage.removeItem(COMPANION_TV_POS_KEY);
    localStorage.removeItem(`${COMPANION_POS_PREFIX}workspace`);
    localStorage.removeItem(`${COMPANION_POS_PREFIX}tv`);
  } catch {
    /* ignore storage errors */
  }
  emitCompanionPrefsChange({ action: "reset-position" });
}

export const resetCompanionPosition = resetWebCompanionPositions;

export function positionKeyForPath(pathname: string): string {
  const bucket = pathname.startsWith("/tv") ? "tv" : "workspace";
  return `${COMPANION_POS_PREFIX}${bucket}`;
}

export function clampCompanionPosition(
  x: number,
  y: number,
  pathname = "",
): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const bottomClearance = pathname.startsWith("/tv")
    ? Math.max(260, Math.round(vh * 0.4))
    : vh <= 780
      ? 16
      : 68;
  const maxY = Math.max(44, vh - COMPANION_PET_HEIGHT - bottomClearance);
  const maxX = Math.max(12, vw - COMPANION_PET_WIDTH - 10);
  return {
    x: Math.round(Math.max(12, Math.min(x, maxX))),
    y: Math.round(Math.max(44, Math.min(y, maxY))),
  };
}

export function defaultCompanionPosition(pathname = ""): {
  x: number;
  y: number;
} {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const bottomOffset = pathname.startsWith("/tv")
    ? Math.max(412, Math.round(vh * 0.4) + COMPANION_PET_HEIGHT)
    : vh <= 780
      ? 168
      : 228;
  return clampCompanionPosition(
    vw - COMPANION_PET_WIDTH - 14,
    vh - bottomOffset,
    pathname,
  );
}

function readRawSavedCompanionPosition(
  pathname = "",
): { x: number; y: number } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(positionKeyForPath(pathname));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const x = Reflect.get(parsed, "x");
      const y = Reflect.get(parsed, "y");
      if (typeof x === "number" && typeof y === "number") {
        return { x, y };
      }
    }
  } catch {
    /* Optional browser storage. */
  }
  return null;
}

export function hasSavedCompanionPosition(pathname = ""): boolean {
  return readRawSavedCompanionPosition(pathname) !== null;
}

export function loadSavedCompanionPosition(pathname = ""): {
  x: number;
  y: number;
} {
  const saved = readRawSavedCompanionPosition(pathname);
  return saved
    ? clampCompanionPosition(saved.x, saved.y, pathname)
    : defaultCompanionPosition(pathname);
}

export function saveCompanionPosition(
  pathname: string,
  pos: { x: number; y: number },
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      positionKeyForPath(pathname),
      JSON.stringify(pos),
    );
  } catch {
    /* Optional browser storage. */
  }
}

export function useCompanionVisibility(): [
  boolean,
  (nextVisible: boolean) => void,
] {
  const [visible, setVisible] = useState<boolean>(() => isWebCompanionVisible());

  useEffect(() => {
    setVisible(isWebCompanionVisible());
    const onPrefs = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (
        typeof detail === "object" &&
        detail !== null &&
        Reflect.get(detail, "action") === "visibility"
      ) {
        const flag = Reflect.get(detail, "visible");
        if (typeof flag === "boolean") setVisible(flag);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === COMPANION_HIDDEN_KEY) {
        setVisible(isWebCompanionVisible());
      }
    };
    window.addEventListener(COMPANION_PREFS_EVENT, onPrefs);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(COMPANION_PREFS_EVENT, onPrefs);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return [visible, setWebCompanionVisible];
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
