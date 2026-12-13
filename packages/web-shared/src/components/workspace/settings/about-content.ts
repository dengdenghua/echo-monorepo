import { normalizeLocale } from "@/core/i18n/locale";
import { settingsControlsCopy } from "@/core/i18n/locales/settings-controls";
import {
  enUS,
  settingsPagesCopy,
} from "@/core/i18n/locales/settings-pages";

export type AboutBrand = "ECHO AI" | "ECHO OS";

/**
 * Localized About content. Stored in ``core/i18n/locales/settings-pages`` so
 * Vite does not need a raw markdown loader and the settings page never falls
 * back to English merely because the surrounding UI uses another supported locale.
 */
export function getAboutMarkdown(
  locale?: string | null,
  brand: AboutBrand = "ECHO AI",
): string {
  const language = normalizeLocale(locale);
  const base = settingsPagesCopy(language).aboutMarkdown;
  if (brand !== "ECHO OS") return base;
  // Replace the first prose paragraph before applying the brand to links and headings.
  return base
    .replace(/^ECHO AI.*$/m, settingsControlsCopy(language).osIntroduction)
    .replaceAll("ECHO AI", "ECHO OS");
}

// Kept for callers outside the settings page that still expect the original
// English constant.
export const aboutMarkdown = enUS.aboutMarkdown;
