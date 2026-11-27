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
  const base = settingsPagesCopy(locale || "en-US").aboutMarkdown;
  if (brand !== "ECHO OS") return base;
  const language = (locale || "en").slice(0, 2).toLowerCase();
  const localizedLead =
    language === "zh"
      ? "ECHO OS 是面向个人设备与家庭主机的**智能体操作系统**，将桌面体验、电视娱乐模式与"
      : language === "ja"
        ? "ECHO OS は個人デバイスとホームホスト向けの**エージェント OS** であり、デスクトップと TV モードに加えて"
        : language === "ko"
          ? "ECHO OS는 개인 기기와 홈 호스트를 위한 **에이전트 운영체제**로서 데스크톱·TV 모드와 함께"
          : "ECHO OS is an **Agent operating system** for personal devices and home hosts that unifies desktop, TV mode, and ";
  return base
    .replaceAll("ECHO AI", "ECHO OS")
    .replace(
      language === "zh"
        ? "ECHO OS 是一个开源的**超级智能体框架**，"
        : language === "ja"
          ? "ECHO OS は、"
          : language === "ko"
            ? "ECHO OS는 "
            : "ECHO OS is an open-source **super-agent harness** ",
      localizedLead,
    );
}

// Kept for callers outside the settings page that still expect the original
// English constant.
export const aboutMarkdown = enUS.aboutMarkdown;
