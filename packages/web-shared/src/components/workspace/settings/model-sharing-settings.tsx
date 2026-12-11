import { useState } from "react";
import { Users, Radio } from "lucide-react";

import { canManageInstanceSettings } from "@/core/auth/control-plane-access";
import { useI18n } from "@/core/i18n/hooks";
import { useOptionalAuth } from "@/providers/AuthProvider";

import { EchoModelHotspotSettings } from "./echo-model-hotspot";
import { hotspotSharingCopy } from "./hotspot-copy";
import { TeamGatewaySettings } from "./team-gateway-settings";

export function ModelSharingSettings({
  onConnected,
  hideHeader = false,
}: {
  onConnected: () => void;
  hideHeader?: boolean;
}) {
  const { locale } = useI18n();
  const copy = hotspotSharingCopy(locale);
  const [mode, setMode] = useState<"personal" | "team">("personal");
  const auth = useOptionalAuth();
  // The team gateway is configured by this computer's administrator; for
  // anyone else its endpoints answer 403, so do not call them at all.
  const canManageTeam = canManageInstanceSettings(
    auth?.authStatus ?? null,
    auth?.user ?? null,
  );
  return (
    <section
      aria-label={hideHeader ? "热点" : copy.sectionLabel}
      className={
        hideHeader ? "space-y-4" : "space-y-4 rounded-xl border p-4 sm:p-5"
      }
    >
      {!hideHeader ? (
        <div>
          <h3 className="font-medium">{copy.title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{copy.subtitle}</p>
        </div>
      ) : null}
      <div
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        aria-label={copy.modeAriaLabel}
      >
        {(
          [
            ["personal", copy.personalModeTitle, copy.personalModeDescription, Radio],
            ["team", copy.teamModeTitle, copy.teamModeDescription, Users],
          ] as const
        ).map(([id, title, description, Icon]) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
            className={`flex min-w-0 items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === id ? "border-primary/40 bg-primary/5" : "hover:bg-muted/50"}`}
          >
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="block text-sm font-medium">{title}</span>
              <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                {description}
              </span>
            </span>
          </button>
        ))}
      </div>
      <div hidden={mode !== "personal"}>
        <EchoModelHotspotSettings embedded onConnected={onConnected} />
      </div>
      <div hidden={mode !== "team"}>
        {canManageTeam ? (
          <TeamGatewaySettings
            embedded
            active={mode === "team"}
            onConnected={onConnected}
          />
        ) : (
          <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
            {copy.teamAdminOnlyHint}
          </p>
        )}
      </div>
    </section>
  );
}
