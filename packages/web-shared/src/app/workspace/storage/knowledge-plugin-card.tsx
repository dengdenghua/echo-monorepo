import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DatabaseIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { apiPost } from "@/core/api/request";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import {
  hubChangeLifecycle,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import { startNASService } from "@/core/storage/api";
import {
  KNOWLEDGE_STATUS_QUERY_KEY,
  useKnowledgeStatus,
} from "@/core/storage/use-knowledge-status";
import { STORAGE_SNAPSHOT_QUERY_KEY } from "@/core/storage/use-storage-snapshot";
import { serviceErrorMessage } from "@/core/utils/service-error";

export function KnowledgePluginCard({
  onChange,
}: {
  onChange?: () => Promise<unknown>;
}) {
  const { locale } = useI18n();
  const wsCopy = knowledgeWorkspaceCopy(locale);
  const copy = wsCopy.plugin;
  const uninstalledBannerTitle = wsCopy.storage.uninstalledTitle;
  const queryClient = useQueryClient();
  const statusQuery = useKnowledgeStatus();
  const status = statusQuery.data ?? null;
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const queryError = statusQuery.error
    ? serviceErrorMessage(statusQuery.error)
    : "";

  const change = async (action: HubLifecycleAction | "start" | "upgrade") => {
    setBusy(true);
    setActionError("");
    try {
      if (action === "start") {
        await startNASService();
      } else if (action === "upgrade") {
        await apiPost("/api/plugin-hub/plugins/{name}/upgrade", {
          path: { name: "knowledge_storage" },
        });
      } else {
        await hubChangeLifecycle("knowledge_storage", action);
      }
      await queryClient.invalidateQueries({
        queryKey: KNOWLEDGE_STATUS_QUERY_KEY,
      });
      await queryClient.invalidateQueries({
        queryKey: STORAGE_SNAPSHOT_QUERY_KEY,
      });
      await queryClient.invalidateQueries({ queryKey: ["plugins", "hub"] });
      toast.success(copy.actionSuccess[action]);
      if (onChange) await onChange();
    } catch (err) {
      setActionError(serviceErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const label = !status
    ? copy.checking
    : !status.installed
      ? copy.notInstalled
      : !status.enabled
        ? copy.disabled
        : status.up
          ? copy.running
          : copy.stopped;
  const isHealthyRunning = Boolean(
    status?.installed && status?.enabled && status?.up,
  );
  const errorText = actionError || queryError || status?.error || "";

  return (
    <section
      aria-label={copy.sectionLabel}
      data-testid="knowledge-plugin-card"
      className="shrink-0 border-b border-border px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <DatabaseIcon
          className="size-4 text-muted-foreground"
          aria-hidden="true"
        />
        {status && !status.installed ? (
          <span role="status" className="text-sm font-medium">
            {uninstalledBannerTitle}
          </span>
        ) : (
          <>
            <span className="text-sm font-medium">{copy.title}</span>
            <span role="status" className="text-xs text-muted-foreground">
              {label}
              {status?.version ? ` · ${status.version}` : ""}
            </span>
          </>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {!status ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void statusQuery.refetch()}
            >
              {copy.retry}
            </Button>
          ) : !status.installed ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void change("install")}
            >
              {copy.installAndEnable}
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void change(status.enabled ? "disable" : "enable")
                }
              >
                {status.enabled ? copy.disable : copy.enable}
              </Button>
              {status.enabled && !status.up && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void change("start")}
                >
                  {copy.startService}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void change("upgrade")}
              >
                {copy.upgrade}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void change("uninstall")}
              >
                {copy.uninstallKeepData}
              </Button>
            </>
          )}
        </div>
      </div>
      {!isHealthyRunning ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {copy.onboardingHint}
        </p>
      ) : null}
      {errorText ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {errorText}
        </p>
      ) : null}
    </section>
  );
}
