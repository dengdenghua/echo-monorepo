import { RocketIcon } from "lucide-react";
import { Suspense, lazy } from "react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import {
  onboardingGoldenCopy,
  OPEN_ONBOARDING_EVENT,
} from "@/core/i18n/locales/onboarding-golden";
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
  const goldenCopy = onboardingGoldenCopy(locale);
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
      <div className="flex flex-col gap-3 rounded-xl border border-border-default bg-card/35 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <RocketIcon className="size-4 text-primary" aria-hidden="true" />
            <span>{goldenCopy.openGuideAction}</span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {goldenCopy.openGuideHint}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="settings-open-onboarding"
          onClick={() => window.dispatchEvent(new Event(OPEN_ONBOARDING_EVENT))}
          className="shrink-0"
        >
          {goldenCopy.reopenGuideButton}
        </Button>
      </div>
      <BundleInfo />
      <CodexUpdateRadar />
    </section>
  );
}
