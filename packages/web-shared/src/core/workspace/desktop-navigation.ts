export const DESKTOP_PIN_KEY = "echo.desktop.pins.v1";
export const DEFAULT_DESKTOP_PINS: string[] = [
  "chat", "local-knowledge", "automation", "hr", "assistant",
];

export function parseDesktopPins(raw: string | null): string[] {
  if (raw === null) return [...DEFAULT_DESKTOP_PINS];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_DESKTOP_PINS];
    return [
      ...new Set(
        parsed.filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && id.length < 160,
        ),
      ),
    ];
  } catch {
    return [...DEFAULT_DESKTOP_PINS];
  }
}

export function toggleDesktopPin(ids: string[], id: string): string[] {
  return ids.includes(id)
    ? ids.filter((value) => value !== id)
    : [...ids, id];
}

export { desktopCopy } from "@/core/i18n/locales/desktop-navigation";
