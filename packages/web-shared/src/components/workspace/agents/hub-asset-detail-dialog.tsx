import { ExternalLinkIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AntigravityIcon,
  CodexIcon,
  CodeBuddyIcon,
  DshIcon,
  OpenCodeIcon,
} from "@/components/workspace/execution-engine-picker";
import {
  ClaudeCodeIcon,
  HermesIcon,
  KimiCodeIcon,
  MiniMaxCodeIcon,
  PiIcon,
  QwenCodeIcon,
  ZCodeIcon,
} from "@/components/workspace/managed-acp-icons";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import type { EngineAction, EngineStatus } from "@/core/engines/api";
import { useI18n } from "@/core/i18n/hooks";
import { engineStoreCopy } from "@/core/i18n/locales/engine-store";
import { hubCopy } from "@/core/i18n/locales/hub";
import { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { HubLifecycleAction } from "@/core/plugins/api";
import type { HubPluginInfo } from "@/core/plugins/types";
import { safeHttpUrl } from "@/core/utils/safe-url";

import { EchoMediaPluginConfig } from "./echo-media-plugin-config";
import {
  MANAGED_ACP_AUTH_IDS,
  ManagedAcpAuthPanel,
} from "./managed-acp-auth-panel";

export type HubDetailAsset =
  | {
      kind: "engine";
      engine: EngineStatus;
      description: string;
      statusText: string;
      canManage: boolean;
      pending: boolean;
      onAction: (action: EngineAction) => void;
    }
  | {
      kind: "plugin";
      plugin: HubPluginInfo;
      title: string;
      description: string;
      statusText: string;
      canManage: boolean;
      pending: boolean;
      onAction: (action: HubLifecycleAction) => void;
    };

function detailEngineIcon(id: string) {
  if (id === "codebuddy") return <CodeBuddyIcon className="size-6" />;
  if (id === "antigravity") return <AntigravityIcon className="size-6" />;
  if (id === "dsh") return <DshIcon className="size-6" />;
  if (id === "opencode" || id === "opencode-v2") {
    return <OpenCodeIcon className="size-6 overflow-hidden rounded" />;
  }
  if (id === "claude-code") return <ClaudeCodeIcon className="size-6" />;
  if (id === "qwen-code") return <QwenCodeIcon className="size-6" />;
  if (id === "kimi-code") return <KimiCodeIcon className="size-6" />;
  if (id === "pi") return <PiIcon className="size-6" />;
  if (id === "zcode") return <ZCodeIcon className="size-6" />;
  if (id === "hermes") return <HermesIcon className="size-6" />;
  if (id === "minimax-code") return <MiniMaxCodeIcon className="size-6" />;
  return <CodexIcon className="block size-6" />;
}

export function HubAssetDetailDialog({
  asset,
  open,
  onOpenChange,
}: {
  asset: HubDetailAsset | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { locale } = useI18n();
  const detailCopy = hubCopy(locale).detail;
  const engineCopy = engineStoreCopy(locale);
  const pluginCopy = pluginStoreCopy(locale);

  if (!asset) return null;

  const isEngine = asset.kind === "engine";
  const title = isEngine ? asset.engine.name : asset.title;
  const homepage = isEngine ? safeHttpUrl(asset.engine.homepage) : null;

  const rows: Array<{ label: string; value: string }> = isEngine
    ? [
        { label: detailCopy.status, value: asset.statusText },
        {
          label: detailCopy.version,
          value:
            asset.engine.installed_version ||
            asset.engine.detected_version ||
            asset.engine.version,
        },
        ...(asset.engine.latest_version
          ? [
              {
                label: detailCopy.latestVersion,
                value: asset.engine.latest_version,
              },
            ]
          : []),
        ...(asset.engine.source
          ? [{ label: detailCopy.source, value: asset.engine.source }]
          : []),
        { label: detailCopy.license, value: asset.engine.license },
        ...(asset.engine.active_tasks
          ? [
              {
                label: detailCopy.activeTasks,
                value: String(asset.engine.active_tasks),
              },
            ]
          : []),
      ]
    : [
        { label: detailCopy.status, value: asset.statusText },
        { label: detailCopy.version, value: `v${asset.plugin.version}` },
        ...(asset.plugin.author
          ? [{ label: detailCopy.author, value: asset.plugin.author }]
          : []),
      ];

  const primaryAction = (() => {
    if (!asset.canManage) return null;
    if (isEngine) {
      const eng = asset.engine;
      if (
        !eng.supported ||
        eng.state === "installing" ||
        eng.state === "pending_activation"
      )
        return null;
      if (eng.update_available) {
        return {
          label: engineCopy.update,
          onClick: () => asset.onAction("update"),
        };
      }
      if (eng.state === "not_installed" || eng.source === "system") {
        return {
          label: engineCopy.install,
          onClick: () => asset.onAction("install"),
        };
      }
      return {
        label: engineCopy.checkUpdate,
        onClick: () => asset.onAction("update"),
      };
    }
    const plugin = asset.plugin;
    if (plugin.installed === false) {
      return {
        label: pluginCopy.install,
        onClick: () => asset.onAction("install"),
      };
    }
    return {
      label: plugin.enabled ? pluginCopy.disable : pluginCopy.enable,
      onClick: () => asset.onAction(plugin.enabled ? "disable" : "enable"),
    };
  })();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[85vh] max-w-lg overflow-y-auto"
        data-testid="hub-asset-detail-dialog"
      >
        <DialogHeader>
          <div className="flex items-start gap-3 pr-6">
            {isEngine ? (
              <EchoEntityIcon
                id={asset.engine.id}
                name={asset.engine.name}
                kind="engine"
                size="xl"
                brandSlot={detailEngineIcon(asset.engine.id)}
              />
            ) : (
              <EchoEntityIcon
                id={asset.plugin.id}
                name={asset.title}
                description={asset.description}
                kind="plugin"
                appearance="rich"
                size="xl"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle>{title}</DialogTitle>
                {isEngine && asset.engine.update_available && asset.engine.latest_version ? (
                  <Badge variant="secondary">
                    {engineCopy.updateBadge(asset.engine.latest_version)}
                  </Badge>
                ) : null}
              </div>
              <DialogDescription className="pt-1 text-sm leading-relaxed text-muted-foreground">
                {asset.description}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-border/70 bg-muted/25 p-3 text-xs">
          {rows.map((row) => (
            <div key={row.label} className="min-w-0">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>

        {isEngine && asset.engine.can_rollback && asset.engine.previous_version ? (
          <p className="text-xs text-muted-foreground">
            {detailCopy.rollbackAvailable}: v{asset.engine.previous_version}
          </p>
        ) : null}

        {!isEngine && asset.plugin.error ? (
          <div
            role="alert"
            className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <div className="font-medium">{detailCopy.errorDetail}</div>
            <div className="mt-0.5 break-all">{asset.plugin.error}</div>
          </div>
        ) : null}

        {!isEngine ? (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-foreground">
              {detailCopy.capabilities}
            </div>
            {asset.plugin.capabilities.length > 0 ? (
              <ul className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-border/60 p-2.5">
                {asset.plugin.capabilities.map((cap, index) => (
                  <li
                    key={`${cap.type}-${cap.name}-${index}`}
                    className="flex items-start gap-2 text-xs"
                  >
                    <Badge variant="outline" className="shrink-0 text-micro">
                      {cap.type}
                    </Badge>
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">
                        {cap.name}
                      </div>
                      {cap.description ? (
                        <div className="text-muted-foreground">
                          {cap.description}
                        </div>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">
                {detailCopy.noCapabilities}
              </p>
            )}
            {asset.plugin.dependencies.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                {detailCopy.dependencies}: {asset.plugin.dependencies.join(", ")}
              </p>
            ) : null}
          </div>
        ) : null}

        {!isEngine &&
        asset.plugin.id === "echo_media" &&
        asset.plugin.installed !== false &&
        asset.plugin.enabled &&
        asset.plugin.loaded ? (
          <EchoMediaPluginConfig canManage={asset.canManage} />
        ) : null}

        {isEngine && MANAGED_ACP_AUTH_IDS.has(asset.engine.id) ? (
          <ManagedAcpAuthPanel
            engine={asset.engine}
            canManage={asset.canManage}
          />
        ) : null}

        <DialogFooter className="gap-2 sm:justify-between">
          <div>
            {homepage ? (
              <Button asChild size="sm" variant="outline">
                <a href={homepage} target="_blank" rel="noopener noreferrer">
                  <ExternalLinkIcon className="size-3.5" />
                  {detailCopy.openHomepage}
                </a>
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {primaryAction ? (
              <Button
                size="sm"
                disabled={asset.pending}
                onClick={() => {
                  primaryAction.onClick();
                  onOpenChange(false);
                }}
              >
                {primaryAction.label}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              {detailCopy.close}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
