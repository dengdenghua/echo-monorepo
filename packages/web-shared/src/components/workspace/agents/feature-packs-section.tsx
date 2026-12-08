import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  LayersIcon,
  Loader2Icon,
  ShieldAlertIcon,
  SparklesIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  applyPluginPreset,
  fetchPluginPresets,
  installFeaturePack,
  uninstallFeaturePack,
} from "@/core/plugins/api";
import type { FeaturePackInfo, FeaturePackTier } from "@/core/plugins/types";
import { KNOWLEDGE_STATUS_QUERY_KEY } from "@/core/storage/use-knowledge-status";
import {
  useCanManageWorkbenches,
  workbenchActionErrorMessage,
} from "@/core/workbench/workbench-permissions";
import { cn } from "@/lib/utils";

const TIER_LABELS: Record<Exclude<FeaturePackTier, "core">, string> = {
  optional: "通用扩展套件",
  os_feature_pack: "Echo OS 系统能力包",
  pro_engineering: "专业工程插件源",
};

function packStatusBadge(pack: FeaturePackInfo): {
  label: string;
  variant: "default" | "secondary" | "outline";
} {
  switch (pack.status) {
    case "installed":
      return { label: "已就绪", variant: "default" };
    case "partial":
      return {
        label: `部分启用 ${pack.installed_runtime_plugins.length}/${pack.total_runtime_plugins}`,
        variant: "secondary",
      };
    case "host_managed":
      return { label: "宿主模块", variant: "outline" };
    default:
      return { label: "按需安装", variant: "outline" };
  }
}

export function FeaturePacksSection({
  searchQuery = "",
  installedOnly = false,
}: {
  searchQuery?: string;
  installedOnly?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  const [includeProEngineering, setIncludeProEngineering] = useState(false);
  const canManage = useCanManageWorkbenches();
  const queryClient = useQueryClient();

  const presetsQuery = useQuery({
    queryKey: ["plugin-hub-presets", includeProEngineering],
    queryFn: async () => {
      if (typeof fetchPluginPresets !== "function") return null;
      return fetchPluginPresets(includeProEngineering);
    },
    retry: false,
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["plugin-hub-presets"] });
    void queryClient.invalidateQueries({ queryKey: ["plugins", "hub"] });
    void queryClient.invalidateQueries({ queryKey: KNOWLEDGE_STATUS_QUERY_KEY });
  };

  const presetMutation = useMutation({
    mutationFn: (presetId: string) => applyPluginPreset(presetId),
    onSuccess: (res) => {
      toast.success(
        res.changed.length > 0
          ? `已应用「${res.preset.name}」，激活 ${res.changed.length} 项扩展`
          : `已处于「${res.preset.name}」推荐配置`,
      );
      invalidateAll();
    },
    onError: (err) => toast.error(workbenchActionErrorMessage(err)),
  });

  const packMutation = useMutation({
    mutationFn: ({
      packId,
      action,
    }: {
      packId: string;
      action: "install" | "uninstall";
    }) =>
      action === "install"
        ? installFeaturePack(packId)
        : uninstallFeaturePack(packId),
    onSuccess: (res) => {
      toast.success(
        res.action === "install"
          ? `已安装套件「${res.pack.name}」`
          : `已卸载套件「${res.pack.name}」`,
      );
      invalidateAll();
    },
    onError: (err) => toast.error(workbenchActionErrorMessage(err)),
  });

  if (presetsQuery.isError || !presetsQuery.data) {
    return null;
  }

  const { default_preset: defaultPreset, presets, packs } = presetsQuery.data;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPacks = packs.filter((pack) => {
    if (installedOnly && pack.status === "available") return false;
    if (!normalizedQuery) return true;
    const haystack = [
      pack.id,
      pack.name,
      pack.description,
      ...pack.runtime_plugins,
      ...pack.codex_plugins,
      ...pack.workbench_apps,
      ...pack.os_capabilities,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  const tiers: Array<Exclude<FeaturePackTier, "core">> = includeProEngineering
    ? ["optional", "os_feature_pack", "pro_engineering"]
    : ["optional", "os_feature_pack"];

  return (
    <section
      data-testid="feature-packs-section"
      className="mb-5 rounded-xl border border-border/70 bg-card/45 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-left text-sm font-semibold text-foreground hover:text-primary"
          aria-expanded={expanded}
        >
          {expanded ? (
            <ChevronDownIcon className="size-4 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-4 text-muted-foreground" />
          )}
          <LayersIcon className="size-4 text-primary" />
          <span>场景预设与可选能力包</span>
        </button>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <WrenchIcon className="size-3.5" />
          <span>显示专业工程插件源（光学 / CAD / EDA）</span>
          <Switch
            aria-label="显示专业工程插件源"
            checked={includeProEngineering}
            onCheckedChange={setIncludeProEngineering}
          />
        </label>
      </div>

      {expanded ? (
        <div className="mt-3 space-y-4">
          <div className="grid gap-2.5 sm:grid-cols-3">
            {presets.map((preset) => {
              const isDefault = preset.id === defaultPreset;
              const isApplying =
                presetMutation.isPending &&
                presetMutation.variables === preset.id;
              return (
                <div
                  key={preset.id}
                  data-testid={`host-preset-${preset.id}`}
                  className={cn(
                    "flex flex-col justify-between gap-2 rounded-lg border p-3 transition-colors",
                    isDefault
                      ? "border-primary/45 bg-primary/[0.04]"
                      : "border-border/60 bg-background/70",
                  )}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        {preset.name}
                      </span>
                      {isDefault ? (
                        <Badge variant="secondary" className="text-[10px]">
                          <SparklesIcon className="mr-1 size-2.5" />
                          当前推荐
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                      {preset.description}
                    </p>
                  </div>

                  {canManage ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={isDefault ? "default" : "outline"}
                      className="h-7 w-full text-xs"
                      disabled={presetMutation.isPending}
                      onClick={() => presetMutation.mutate(preset.id)}
                    >
                      {isApplying ? (
                        <Loader2Icon className="mr-1 size-3 animate-spin" />
                      ) : null}
                      一键应用预设
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>

          {tiers.map((tier) => {
            const tierPacks = filteredPacks.filter((p) => p.tier === tier);
            if (tierPacks.length === 0) return null;
            return (
              <div key={tier} className="space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {TIER_LABELS[tier]}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {tierPacks.map((pack) => {
                    const badge = packStatusBadge(pack);
                    const hasRuntime = pack.total_runtime_plugins > 0;
                    const busy =
                      packMutation.isPending &&
                      packMutation.variables?.packId === pack.id;
                    return (
                      <div
                        key={pack.id}
                        data-testid={`feature-pack-${pack.id}`}
                        className="flex items-start justify-between gap-3 rounded-lg border border-border/60 bg-background/70 px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold">
                              {pack.name}
                            </span>
                            <Badge variant={badge.variant} className="text-[10px]">
                              {badge.label}
                            </Badge>
                            {pack.requires_elevated_permissions ? (
                              <Badge
                                variant="outline"
                                className="border-warning/50 text-[10px] text-warning"
                              >
                                <ShieldAlertIcon className="mr-0.5 size-2.5" />
                                高权限
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                            {pack.description}
                          </p>
                        </div>

                        {canManage && hasRuntime ? (
                          <div className="shrink-0">
                            {pack.status === "installed" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                                disabled={packMutation.isPending}
                                onClick={() =>
                                  packMutation.mutate({
                                    packId: pack.id,
                                    action: "uninstall",
                                  })
                                }
                              >
                                {busy ? (
                                  <Loader2Icon className="size-3 animate-spin" />
                                ) : (
                                  <Trash2Icon className="mr-1 size-3" />
                                )}
                                卸载套件
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                disabled={packMutation.isPending}
                                onClick={() =>
                                  packMutation.mutate({
                                    packId: pack.id,
                                    action: "install",
                                  })
                                }
                              >
                                {busy ? (
                                  <Loader2Icon className="mr-1 size-3 animate-spin" />
                                ) : (
                                  <DownloadIcon className="mr-1 size-3" />
                                )}
                                安装套件
                              </Button>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
