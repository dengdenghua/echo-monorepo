import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { DownloadIcon, Loader2Icon } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { useDesktopShell } from "@/components/workspace/desktop-shell-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useActiveAgentId } from "@/core/agents/active";
import { installCloudPlugin } from "@/core/agents/agent-world-api";
import type { WorkbenchCopy } from "@/core/i18n/locales/workbench";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import {
  setModuleAvailable,
  setModuleEnabled,
} from "@/core/modules/enabled-modules";
import { syncWorkbenchAvailability } from "@/core/workbench/availability";
import { WORKBENCH_PACKAGES_QUERY_KEY } from "@/core/workbench/use-workbench-packages";
import {
  useCanManageWorkbenches,
  workbenchActionErrorMessage,
} from "@/core/workbench/workbench-permissions";
import { cn } from "@/lib/utils";

import type { BusinessAppItem } from "./workbench-items";

export function WorkbenchBusinessAppsSection({
  items,
  copy,
}: {
  items: readonly BusinessAppItem[];
  copy: WorkbenchCopy;
}) {
  const queryClient = useQueryClient();
  const inDesktopShell = useDesktopShell();
  const canManage = useCanManageWorkbenches();
  const activeAgentId = useActiveAgentId() ?? "general";
  const [installingId, setInstallingId] = useState<string | null>(null);

  const installMutation = useMutation({
    mutationFn: async (item: BusinessAppItem) => {
      if (!item.app.cloudId) return item;
      setInstallingId(item.app.id);
      await installCloudPlugin(item.app.cloudId);
      setModuleAvailable(item.app.moduleId, true);
      setModuleEnabled(item.app.moduleId, true, activeAgentId);
      await queryClient.invalidateQueries({
        queryKey: WORKBENCH_PACKAGES_QUERY_KEY,
      });
      await syncWorkbenchAvailability();
      return item;
    },
    onSuccess: (item) => {
      toast.success(copy.toasts.installed(item.name));
    },
    onError: (error) => {
      toast.error(copy.toasts.installFailed(workbenchActionErrorMessage(error)));
    },
    onSettled: () => {
      setInstallingId(null);
    },
  });

  if (items.length === 0) return null;

  const readyItems = items.filter((item) => item.isCore || item.isInstalled);
  const availableItems = items.filter((item) => !item.isCore && !item.isInstalled);

  const renderCard = (item: BusinessAppItem) => {
    const isInstalling = installingId === item.app.id;
    const statusBadge = item.isCore
      ? { label: copy.status.builtIn, tone: "neutral" as const }
      : item.isBroken || item.isIncompatible
        ? { label: copy.status.needsRepair, tone: "warning" as const }
        : !item.isInstalled
          ? { label: copy.status.notInstalled, tone: "muted" as const }
          : !item.isRuntimeEnabled
            ? { label: copy.status.disabled, tone: "muted" as const }
            : item.isUpdateAvailable
              ? { label: copy.status.updateAvailable, tone: "accent" as const }
              : { label: copy.status.installed, tone: "success" as const };

    return (
      <div
        key={item.app.id}
        data-testid={`workbench-business-card-${item.app.id}`}
        className={cn(
          "group flex flex-col justify-between gap-3 rounded-xl border border-border/70 p-4 transition-colors hover:border-foreground/20 hover:bg-card",
          item.isInstalled ? "bg-card/70" : "bg-muted/20",
        )}
      >
        <Link
          to={item.app.workspaceRoute}
          className="flex items-start gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <EchoEntityIcon
            id={item.app.id}
            name={item.name}
            iconKey={item.app.icon}
            kind="app"
            size="md"
            className={cn(
              "transition-transform duration-200 group-hover:scale-[1.03]",
              !item.isInstalled && "opacity-75",
            )}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-foreground">
                {item.name}
              </span>
              {item.category &&
              item.category.trim().toLowerCase() !==
                item.name.trim().toLowerCase() ? (
                <Badge
                  variant="outline"
                  className="h-4 border-border/70 px-1.5 text-micro font-normal text-muted-foreground"
                >
                  {item.category}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          </div>
        </Link>

        <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2.5">
          <Badge
            variant="outline"
            className={cn(
              "h-5 px-2 text-xs font-normal",
              statusBadge.tone === "success" &&
                "border-success/35 bg-success/5 text-success",
              statusBadge.tone === "accent" &&
                "border-primary/40 bg-primary/10 text-primary",
              statusBadge.tone === "warning" &&
                "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
              statusBadge.tone === "muted" &&
                "border-border/70 bg-muted/40 text-muted-foreground",
              statusBadge.tone === "neutral" &&
                "border-border/70 bg-background text-foreground/80",
            )}
          >
            {statusBadge.label}
          </Badge>

          <div className="flex items-center gap-1.5">
            {!item.isInstalled && canManage && item.app.cloudId ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={isInstalling || Boolean(installingId)}
                onClick={() => installMutation.mutate(item)}
              >
                {isInstalling ? (
                  <>
                    <Loader2Icon className="mr-1 size-3 animate-spin" />
                    {copy.status.installing}
                  </>
                ) : (
                  <>
                    <DownloadIcon className="mr-1 size-3" />
                    {copy.actions.install}
                  </>
                )}
              </Button>
            ) : null}
            <Button
              asChild
              size="sm"
              variant={item.isInstalled ? "secondary" : "ghost"}
              className="h-7 px-2.5 text-xs"
            >
              <Link to={item.app.workspaceRoute}>
                {item.isInstalled ? copy.actions.open : copy.actions.view}
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label={copy.groups.businessApps}
      data-testid="workbench-business-section"
      className="space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">
          {copy.groups.businessApps}
        </h2>
        <span className="text-xs text-muted-foreground">{readyItems.length}</span>
      </div>

      {readyItems.length > 0 ? (
        <div
          data-testid="workbench-ready-business-apps"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {readyItems.map(renderCard)}
        </div>
      ) : null}

      {availableItems.length > 0 ? (
        <div
          data-testid="workbench-available-business-apps"
          className={cn(
            "space-y-3",
            readyItems.length > 0 && "border-t border-border/50 pt-4",
          )}
        >
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {copy.groups.availableFromHub} ({availableItems.length})
            </span>
            {!inDesktopShell ? (
              <Link
                to="/workspace/agents?surface=chat&tab=applications"
                className="font-medium transition-colors hover:text-foreground"
              >
                {copy.actions.openHubApps}
              </Link>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {availableItems.map(renderCard)}
          </div>
        </div>
      ) : null}
    </section>
  );
}
