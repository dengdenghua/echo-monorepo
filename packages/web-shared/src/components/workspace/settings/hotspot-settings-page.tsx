import { useQueryClient } from "@tanstack/react-query";

import { useI18n } from "@/core/i18n/hooks";

import { ModelSharingSettings } from "./model-sharing-settings";
import { getSettingsUxCopy } from "./settings-ux-copy";

export function HotspotSettingsPage() {
  const { locale } = useI18n();
  const copy = getSettingsUxCopy(locale).hotspot;
  const queryClient = useQueryClient();

  return (
    <section aria-labelledby="settings-hotspot-title" className="space-y-5">
      <header className="space-y-1.5">
        <h2
          id="settings-hotspot-title"
          className="text-lg font-semibold tracking-tight"
        >
          {copy.title}
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          {copy.description}
        </p>
      </header>
      <ModelSharingSettings
        hideHeader
        onConnected={() =>
          void queryClient.invalidateQueries({ queryKey: ["models"] })
        }
      />
    </section>
  );
}

export default HotspotSettingsPage;
