import { Suspense, lazy } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { settingsPagesCopy } from "@/core/i18n/locales/settings-pages";

import { getAboutMarkdown, type AboutBrand } from "./about-content";
import { BundleInfo } from "./bundle-info";
import { CodexUpdateRadar } from "./codex-update-radar";

const LazyStreamdown = lazy(
  () => import("@/components/ai-elements/streamdown-host"),
);

function stripHeroMarkdown(markdown: string): string {
  return markdown
    .replace(/^#\s+[^\n]+\n+/, "")
    .replace(/^>\s+[^\n]+\n+/, "")
    .trimStart();
}

export default function AboutSettingsPage() {
  const { t, locale } = useI18n();
  const aboutCopy = settingsPagesCopy(locale).about;
  const brand: AboutBrand =
    typeof document !== "undefined" &&
    document.documentElement.dataset.echoBrand === "ECHO OS"
      ? "ECHO OS"
      : "ECHO AI";
  const aboutBody = stripHeroMarkdown(getAboutMarkdown(locale, brand));

  return (
    <section aria-labelledby="settings-about-title" className="space-y-6">
      <header className="space-y-1.5">
        <h2
          id="settings-about-title"
          className="text-lg font-semibold tracking-tight"
        >
          {t.settings.sections.about}
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          {aboutCopy.tagline}
        </p>
      </header>
      <div className="rounded-xl border border-border-default bg-card/35 p-4 sm:p-5">
        <Suspense
          fallback={
            <div className="whitespace-pre-wrap break-words text-sm leading-6">
              {aboutBody}
            </div>
          }
        >
          <LazyStreamdown className="size-full text-sm leading-6 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-sm [&_h2]:font-semibold [&_hr]:my-4 [&_li]:my-1 [&_p]:text-sm [&_p]:leading-6 [&_ul]:my-2 [&_ul]:text-sm [&_ul]:leading-6">
            {aboutBody}
          </LazyStreamdown>
        </Suspense>
      </div>
      <BundleInfo />
      <CodexUpdateRadar />
    </section>
  );
}
