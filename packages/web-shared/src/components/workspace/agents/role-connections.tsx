import { lazy, Suspense, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { BrandLoadingPanel } from "@/components/brand/brand-progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/core/i18n/hooks";
import { roleDiagnosticsCopy } from "@/core/i18n/locales/role-diagnostics";
import { inspectRequiredConnections } from "@/core/agents/required-connections";

const ConnectionManager = lazy(() =>
  import("@/components/store/capability-market-panel").then((module) => ({
    default: module.CapabilityMarketPanel,
  })),
);

export function RoleConnections({
  agentId,
  connectors,
  mcpServers,
  onConfigured,
}: {
  agentId: string;
  connectors: string[];
  mcpServers: string[];
  onConfigured?: (configured: boolean) => void;
}) {
  const { locale } = useI18n();
  const copy = roleDiagnosticsCopy(locale).connections;
  const [target, setTarget] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["role-connections", agentId, connectors],
    queryFn: ({ signal }) => inspectRequiredConnections(connectors, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    enabled: connectors.length > 0,
  });
  const labels = copy.stateLabels;
  const rows = !query.isFetching && !query.isError ? query.data : undefined;
  const configured = Boolean(
    rows?.length === connectors.length &&
    connectors.length > 0 &&
    rows.every((item) => item.state === "configured") &&
    target === null &&
    mcpServers.length === 0,
  );
  useEffect(() => {
    onConfigured?.(configured);
    return () => onConfigured?.(false);
  }, [configured, onConfigured]);
  return (
    <div className="space-y-2 border-t border-border/60 pt-2">
      <p className="font-medium">{copy.requiredByRole}</p>
      {query.isFetching && <p role="status">{copy.checking}</p>}
      {query.isError && <p role="alert">{copy.statusUnavailable}</p>}
      <ul className="max-h-36 space-y-2 overflow-y-auto">
        {rows?.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span className="min-w-0 break-all">
              {item.name} · {labels[item.state]}
            </span>
            <button
              type="button"
              className="shrink-0 underline underline-offset-4"
              onClick={() => setTarget(item.id)}
            >
              {copy.manageConnection}
            </button>
          </li>
        ))}
        {mcpServers.map((name) => (
          <li key={name} className="break-all">
            {name} · {copy.externalMcpUnverified}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">{copy.stillNeedsCall}</p>
      {connectors.length > 0 && (
        <button
          type="button"
          disabled={query.isFetching}
          className="underline underline-offset-4 disabled:opacity-50"
          onClick={() => void query.refetch()}
        >
          {copy.checkAgain}
        </button>
      )}
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTarget(null);
            void query.refetch();
          }
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{copy.manageDialogTitle}</DialogTitle>
            <DialogDescription>{copy.manageDialogDesc}</DialogDescription>
          </DialogHeader>
          {target && (
            <Suspense fallback={<BrandLoadingPanel label={copy.loading} hideLabel />}>
              <ConnectionManager
                searchQuery={target}
                source="connector"
                showToolbar={false}
                requiredCapabilityIds={[target]}
                compact
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
