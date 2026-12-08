import {
  AlertCircleIcon,
  GlobeIcon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import {
  apiClient,
  type Agent,
  type PublishedAPI,
} from "./api-publish-client";
import { APIDetailView } from "./api-publish-detail";
import { APIListItem, PublishForm } from "./api-publish-forms";

export function APIPublishPanel({ className }: { className?: string }) {
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [apis, setApis] = useState<PublishedAPI[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPublish, setShowPublish] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const fetchApis = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiClient.listPublished();
      setApis(data);
    } catch (err) {
      swallow(err);
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchAgents = useCallback(async () => {
    try {
      const data = await apiClient.listAgents();
      setAgents(data.agents);
    } catch (e) {
      swallow(e);
    }
  }, []);

  useEffect(() => {
    fetchApis();
    fetchAgents();
  }, [fetchApis, fetchAgents]);

  const selected = useMemo(
    () => apis.find((a) => a.api_id === selectedId) ?? null,
    [apis, selectedId],
  );

  const handleDelete = async (apiId: string) => {
    if (
      !(await confirm({
        title: t.apiPublish.deleteApiConfirmTitle,
        description: t.apiPublish.deleteApiConfirmDescription,
        confirmLabel: t.common.delete,
      }))
    )
      return;
    try {
      await apiClient.unpublish(apiId);
      setApis((prev) => prev.filter((a) => a.api_id !== apiId));
      if (selectedId === apiId) setSelectedId(null);
    } catch (e) {
      swallow(e);
    }
  };

  // Detail view
  if (selected) {
    return (
      <div className={cn("flex h-full flex-col", className)}>
        <APIDetailView
          api={selected}
          onBack={() => setSelectedId(null)}
          onRefresh={fetchApis}
        />
      </div>
    );
  }

  return (
    <div className={cn("flex h-full flex-col", className)}>
      {confirmDialog}
      {/* Header */}
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <GlobeIcon className="size-4" />
          {t.apiPublish.title}
        </div>
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground rounded p-1 transition-colors"
                onClick={fetchApis}
                disabled={loading}
              >
                <RefreshCwIcon
                  className={cn("size-3.5", loading && "animate-spin")}
                />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t.apiPublish.refreshTooltip}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground rounded p-1 transition-colors"
                onClick={() => setShowPublish(!showPublish)}
              >
                {showPublish ? (
                  <XIcon className="size-3.5" />
                ) : (
                  <PlusIcon className="size-3.5" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {showPublish
                ? t.apiPublish.cancel
                : t.apiPublish.publishAgentAsApi}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex items-center gap-2 border-b bg-destructive/5 px-4 py-2 text-xs text-destructive">
          <AlertCircleIcon className="size-3.5 shrink-0" />
          <span className="truncate">{error}</span>
        </div>
      )}

      {/* Publish form */}
      {showPublish && (
        <PublishForm
          agents={agents}
          onPublished={() => {
            setShowPublish(false);
            fetchApis();
          }}
          onCancel={() => setShowPublish(false)}
        />
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto p-3">
        {apis.length === 0 && !loading ? (
          <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-center">
            <GlobeIcon className="size-8 opacity-30" />
            <div className="text-xs">
              {t.apiPublish.noPublishedApis}
              <br />
              {t.apiPublish.noPublishedApisHint}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {apis.map((a) => (
              <APIListItem
                key={a.api_id}
                api={a}
                onClick={() => setSelectedId(a.api_id)}
                onDelete={() => handleDelete(a.api_id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sheet-wrapped version (for sidebar slide-over)
// ---------------------------------------------------------------------------

export function APIPublishSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full p-0 sm:max-w-3xl">
        <SheetHeader className="sr-only">
          <SheetTitle>API Publish</SheetTitle>
        </SheetHeader>
        <APIPublishPanel className="h-full" />
      </SheetContent>
    </Sheet>
  );
}
