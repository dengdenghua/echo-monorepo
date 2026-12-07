import { useQuery } from "@tanstack/react-query";
import { fetchRoleRegistration } from "@/core/agents/readiness";
import { useI18n } from "@/core/i18n/hooks";
import { roleDiagnosticsCopy } from "@/core/i18n/locales/role-diagnostics";
import { useState } from "react";
import { RoleConnections } from "./role-connections";

export function RoleReadiness({
  agentId,
  onConfigure,
}: {
  agentId: string;
  onConfigure: () => void;
}) {
  const { locale } = useI18n();
  const copy = roleDiagnosticsCopy(locale).readiness;
  const [expanded, setExpanded] = useState(false);
  const query = useQuery({
    queryKey: ["agents", "registration", agentId],
    queryFn: ({ signal }) => fetchRoleRegistration(agentId, signal),
    staleTime: 0,
    retry: false,
  });
  const data = query.data;
  const issues =
    data?.checks.filter((item) => item.status !== "registered") ?? [];
  const title = query.isFetching
    ? copy.checkingSkills
    : query.isError || !data || data.status === "unknown"
      ? copy.statusUnconfirmed
      : data.status === "needs_attention"
        ? copy.someNeedAttention
        : data.checks.length
          ? copy.allRegistered
          : copy.noneConfigured;
  const labels = copy.stateLabels;
  return (
    <details
      className="rounded-lg border border-border/60 px-3 py-2 text-ui-caption"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="cursor-pointer" aria-live="polite">
        {title}
        {!!(
          data?.dependencies?.connectors.length ||
          data?.dependencies?.mcp_servers.length
        ) && (
          <span className="ml-2 text-muted-foreground">
            {copy.connectionsRequired}
          </span>
        )}
      </summary>
      <div className="mt-2 space-y-2">
        {!query.isError && issues.length > 0 && (
          <ul
            className="max-h-36 space-y-1 overflow-y-auto"
            aria-label={copy.resultsAriaLabel}
          >
            {issues.map((item) => (
              <li
                key={item.name}
                className="flex flex-wrap justify-between gap-2"
              >
                <span className="break-all">{item.name}</span>
                <span className="text-muted-foreground">
                  {labels[item.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground">
          {query.isError ? copy.readError : copy.scopeDisclaimer}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            className="underline underline-offset-4 disabled:opacity-50"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {copy.checkAgain}
          </button>
          <button
            type="button"
            className="underline underline-offset-4"
            onClick={onConfigure}
          >
            {copy.manageSkills}
          </button>
        </div>
        {expanded &&
          !query.isError &&
          data?.dependencies &&
          (data.dependencies.connectors.length > 0 ||
            data.dependencies.mcp_servers.length > 0) && (
            <RoleConnections
              key={JSON.stringify([agentId, query.data.dependencies])}
              agentId={agentId}
              connectors={data.dependencies.connectors}
              mcpServers={data.dependencies.mcp_servers}
            />
          )}
      </div>
    </details>
  );
}
