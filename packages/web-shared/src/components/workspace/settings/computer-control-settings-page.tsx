import { Suspense, useEffect, useState } from "react";
import { Globe2Icon, MonitorIcon, ShieldIcon } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useI18n } from "@/core/i18n/hooks";
import { settingsPagesCopy } from "@/core/i18n/locales/settings-pages";

import {
  AutomationSecuritySettingsPage,
  BrowserAutomationSettingsPage,
  DesktopAutomationSettingsPage,
  SettingsPageSkeleton,
} from "./settings-dialog-pages";
import type { ComputerControlSubTab } from "./settings-sections";

export function ComputerControlSettingsPage({
  initialTab = "browser",
}: {
  initialTab?: ComputerControlSubTab;
}) {
  const { locale } = useI18n();
  const dialogCopy = settingsPagesCopy(locale).dialog;
  const [tab, setTab] = useState<ComputerControlSubTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  return (
    <section
      aria-labelledby="settings-computer-control-title"
      className="space-y-4"
    >
      <header className="space-y-1.5">
        <h2
          id="settings-computer-control-title"
          className="text-lg font-semibold tracking-tight"
        >
          {dialogCopy.computerControl}
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          {dialogCopy.computerControlDescription}
        </p>
      </header>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (value === "browser" || value === "desktop" || value === "security") {
            setTab(value);
          }
        }}
      >
        <TabsList variant="line" className="mb-3 h-9 w-fit">
          <TabsTrigger value="browser" className="h-8 gap-1.5 px-3 text-xs">
            <Globe2Icon className="size-3.5" />
            <span>{dialogCopy.browserAutomation}</span>
          </TabsTrigger>
          <TabsTrigger value="desktop" className="h-8 gap-1.5 px-3 text-xs">
            <MonitorIcon className="size-3.5" />
            <span>{dialogCopy.desktopAutomation}</span>
          </TabsTrigger>
          <TabsTrigger value="security" className="h-8 gap-1.5 px-3 text-xs">
            <ShieldIcon className="size-3.5" />
            <span>{dialogCopy.automationSecurity}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="browser" className="mt-0">
          <Suspense fallback={<SettingsPageSkeleton />}>
            <BrowserAutomationSettingsPage />
          </Suspense>
        </TabsContent>

        <TabsContent value="desktop" className="mt-0">
          <Suspense fallback={<SettingsPageSkeleton />}>
            <DesktopAutomationSettingsPage />
          </Suspense>
        </TabsContent>

        <TabsContent value="security" className="mt-0">
          <Suspense fallback={<SettingsPageSkeleton />}>
            <AutomationSecuritySettingsPage />
          </Suspense>
        </TabsContent>
      </Tabs>
    </section>
  );
}
