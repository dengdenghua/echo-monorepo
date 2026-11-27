import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { automationSettingsCopy } from "@/core/i18n/locales/automation-settings";
import { hubAutomationDiagnostics } from "@/core/plugins/api";

export function AutomationPluginDiagnostics({
  pluginId,
  lifecycle,
}: {
  pluginId: string;
  lifecycle: string;
}) {
  const { locale } = useI18n();
  const copy = automationSettingsCopy(locale).diagnostics;
  const query = useQuery({
    queryKey: ["automation-plugin-diagnostics", pluginId, lifecycle],
    queryFn: () => hubAutomationDiagnostics(pluginId),
    staleTime: 15_000,
    retry: false,
  });
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-medium">{copy.heading}</h4>
        <Button
          size="sm"
          variant="ghost"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? copy.checking : copy.checkAgain}
        </Button>
      </div>
      {query.data && (
        <>
          <p className="text-xs text-muted-foreground">
            {query.data.execution_status === "blocked"
              ? copy.blocked
              : copy.readyUnverified}
          </p>
          <dl className="space-y-1 text-xs">
            {query.data.checks.map((check) => (
              <div
                key={check.id}
                className="flex flex-wrap justify-between gap-2"
              >
                <dt>{copy.checkLabels[check.id] ?? check.id}</dt>
                <dd className="text-muted-foreground">
                  {copy.states[check.status] ?? check.status}
                </dd>
              </div>
            ))}
          </dl>
          {query.data.checks.some(
            (check) => check.status === "unavailable",
          ) && (
            <p className="text-xs text-muted-foreground">
              {copy.missingDriverHint}
            </p>
          )}
        </>
      )}
      {query.error && (
        <p role="alert" className="text-xs text-destructive">
          {copy.loadError}
        </p>
      )}
    </div>
  );
}
