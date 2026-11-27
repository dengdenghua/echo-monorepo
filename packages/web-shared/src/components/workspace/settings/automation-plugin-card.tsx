import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { automationSettingsCopy } from "@/core/i18n/locales/automation-settings";
import {
  hubChangeLifecycle,
  hubListPlugins,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import { AutomationPluginDiagnostics } from "./automation-plugin-diagnostics";

export const AUTOMATION_PLUGINS_QUERY_KEY = ["automation-plugins"] as const;

export function AutomationPluginCard({
  pluginId,
}: {
  pluginId: "computer_control" | "browser_control";
}) {
  const { locale } = useI18n();
  const copy = automationSettingsCopy(locale).pluginCard;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: AUTOMATION_PLUGINS_QUERY_KEY,
    queryFn: hubListPlugins,
  });
  const plugin = query.data?.find((entry) => entry.id === pluginId);
  const mutation = useMutation({
    mutationFn: (action: HubLifecycleAction) =>
      hubChangeLifecycle(pluginId, action),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: AUTOMATION_PLUGINS_QUERY_KEY }),
        client.invalidateQueries({ queryKey: ["browser-relay-status"] }),
        client.invalidateQueries({
          queryKey: ["desktop-automation-permissions"],
        }),
      ]);
    },
  });
  const installed = plugin?.installed !== false;
  const running = plugin?.enabled && plugin.loaded && plugin.started;
  const action: HubLifecycleAction = !installed
    ? "install"
    : running
      ? "disable"
      : "enable";
  const labels = copy.actions;
  const status = !plugin
    ? copy.statuses.unavailable
    : !installed
      ? copy.statuses.notInstalled
      : running
        ? copy.statuses.enabled
        : plugin.enabled
          ? copy.statuses.waitingHost
          : copy.statuses.disabled;

  return (
    <section
      className="space-y-3 rounded-xl border p-4"
      aria-label={copy.ariaLabel}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">
            {pluginId === "computer_control"
              ? copy.computerControlTitle
              : copy.browserControlTitle}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {query.isPending ? copy.loading : status}
            {plugin ? ` · v${plugin.version}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!plugin || mutation.isPending}
            onClick={() => mutation.mutate(action)}
          >
            {labels[action]}
          </Button>
          {plugin && installed && (
            <Button
              size="sm"
              variant="ghost"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate("uninstall")}
            >
              {labels.uninstall}
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        {copy.footerHint}
      </p>
      {(query.error || mutation.error) && (
        <p role="alert" className="text-xs text-destructive">
          {(mutation.error || query.error)?.message}
        </p>
      )}
      {plugin && (
        <AutomationPluginDiagnostics
          pluginId={pluginId}
          lifecycle={`${plugin.installed}:${plugin.enabled}:${plugin.loaded}:${plugin.started}`}
        />
      )}
    </section>
  );
}
