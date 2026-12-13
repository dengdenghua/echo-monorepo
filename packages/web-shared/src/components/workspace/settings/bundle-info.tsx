import { ChevronRightIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import React from "react";
import { useI18n } from "@/core/i18n/hooks";
import { settingsPagesCopy } from "@/core/i18n/locales/settings-pages";
import packageInfo from "../../../../package.json";

interface InfoRow {
  label: string;
  value: string;
}

export function BundleInfo() {
  const { t, locale } = useI18n();
  const aboutCopy = settingsPagesCopy(locale).about;
  const [hostVersion, setHostVersion] = useState<string | null>(null);

  useEffect(() => {
    const getVersion =
      typeof window === "undefined"
        ? undefined
        : window.echo?.app?.getVersion;
    if (!getVersion) return;
    let active = true;
    void getVersion()
      .then((version) => {
        if (active && typeof version === "string" && version.trim()) {
          setHostVersion(version.trim());
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const coreRows: InfoRow[] = useMemo(
    () => [
      {
        label: t.bundleInfo.appVersion,
        value: hostVersion ?? packageInfo.version,
      },
      { label: t.bundleInfo.license, value: packageInfo.license },
    ],
    [hostVersion, t],
  );

  const techRows: InfoRow[] = useMemo(() => {
    const env = import.meta.env.MODE ?? "unknown";
    const viteVersion = import.meta.env.VITE_VERSION ?? __VITE_VERSION__;
    const reactVersion = React.version;

    return [
      { label: t.bundleInfo.environment, value: env },
      { label: t.bundleInfo.vite, value: viteVersion },
      { label: t.bundleInfo.react, value: reactVersion },
    ];
  }, [t]);

  return (
    <div className="rounded-xl border border-border-default bg-card/35 p-4">
      <h3 className="mb-3 text-sm font-semibold">{t.bundleInfo.title}</h3>
      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-4 gap-y-2 text-sm">
        {coreRows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="break-all text-right font-mono text-xs">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      <details className="group mt-3 border-t border-border-subtle pt-3">
        <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground">
          <span>{aboutCopy.technicalInfo}</span>
          <ChevronRightIcon
            aria-hidden="true"
            className="size-3.5 transition-transform group-open:rotate-90"
          />
        </summary>
        <dl className="mt-2.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-4 gap-y-2 text-xs">
          {techRows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="break-all text-right font-mono text-xs">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

/* Vite injects __VITE_VERSION__ at build time — declare for TS */
declare const __VITE_VERSION__: string;
