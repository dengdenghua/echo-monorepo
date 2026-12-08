/**
 * HUB 应用 · 「扩展插件」: ECHO AI's bundled long-tail plugins.
 *
 * They ship with the app but stay out of the startup path until someone
 * installs one here; installing makes it live at once and keeps it across
 * restarts, and uninstalling keeps its data. Plugins are machine-wide, so
 * only the instance admin is offered the actions, like engines and
 * workbench packages.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DownloadIcon,
  Loader2Icon,
  LockIcon,
  MoreHorizontalIcon,
  PowerIcon,
  PowerOffIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/core/i18n/hooks";
import {
  pluginStoreCopy,
  type PluginStoreCopy,
} from "@/core/i18n/locales/plugin-store";
import {
  hubChangeLifecycle,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import { useHubPlugins } from "@/core/plugins/hooks";
import type { HubPluginInfo } from "@/core/plugins/types";
import { KNOWLEDGE_STATUS_QUERY_KEY } from "@/core/storage/use-knowledge-status";
import {
  useCanManageWorkbenches,
  workbenchActionErrorMessage,
} from "@/core/workbench/workbench-permissions";

import { EngineStoreSection } from "./engine-store-section";
import { FeaturePacksSection } from "./feature-packs-section";
import {
  HubAssetDetailDialog,
  type HubDetailAsset,
} from "./hub-asset-detail-dialog";

const ACTION_BUTTON =
  "absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center gap-1 px-2 text-micro font-medium";

// Retired store entries remain manageable for existing installations.
export const RETIRED_STORE_PLUGINS: ReadonlySet<string> = new Set([
  "mx2025_viewer",
  "paper_trading_replica",
  "project_wiki",
  "whale_eye",
]);

const FEATURED_PLUGIN_PRIORITY: Record<string, number> = {
  echo_media: 0,
};

/** Bundled plugins surfaced as full-featured applications in HUB →「应用」rather than Plugins. */
export const HUB_APPLICATION_PLUGIN_IDS: ReadonlySet<string> = new Set([
  "knowledge_storage",
]);

/** Filter optional store plugins consistently across HUB and TV Settings. */
export function filterStorePlugins(
  plugins: readonly HubPluginInfo[],
  {
    excludeIds = HUB_APPLICATION_PLUGIN_IDS,
    installedOnly = false,
    searchQuery = "",
    copy,
  }: {
    excludeIds?: ReadonlySet<string>;
    installedOnly?: boolean;
    searchQuery?: string;
    copy?: PluginStoreCopy;
  } = {},
): HubPluginInfo[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  return plugins
    .filter((plugin) => {
      if (excludeIds.has(plugin.id)) return false;
      if (
        !(
          plugin.optional === true &&
          !(plugin.installed === false && RETIRED_STORE_PLUGINS.has(plugin.id))
        )
      ) {
        return false;
      }
      if (installedOnly && plugin.installed === false) return false;
      if (!normalizedQuery) return true;
      const title = copy ? pluginTitle(plugin, copy) : plugin.display_name || plugin.name || plugin.id;
      const description =
        copy?.plugins[plugin.id]?.description || plugin.description || "";
      return `${plugin.id} ${plugin.name} ${title} ${description}`
        .toLowerCase()
        .includes(normalizedQuery);
    })
    .sort((a, b) => {
      const installedDelta =
        Number(b.installed !== false) - Number(a.installed !== false);
      if (installedDelta !== 0) return installedDelta;
      const rankA = FEATURED_PLUGIN_PRIORITY[a.id] ?? 100;
      const rankB = FEATURED_PLUGIN_PRIORITY[b.id] ?? 100;
      return rankA - rankB;
    });
}

export function pluginTitle(
  plugin: HubPluginInfo,
  copy: PluginStoreCopy,
): string {
  return (
    copy.plugins[plugin.id]?.name ||
    plugin.display_name ||
    plugin.name ||
    plugin.id
  );
}

export function pluginStatus(
  plugin: HubPluginInfo,
  copy: PluginStoreCopy,
): { text: string; tone: "muted" | "destructive" } {
  if (plugin.installed === false) {
    return { text: copy.notInstalled, tone: "muted" };
  }
  if (!plugin.enabled) return { text: copy.disabled, tone: "muted" };
  if (!plugin.loaded || plugin.error) {
    return { text: copy.failed, tone: "destructive" };
  }
  return { text: copy.active(plugin.version), tone: "muted" };
}

function PluginRow({
  plugin,
  copy,
  canManage,
  pending,
  onAction,
  onInspect,
}: {
  plugin: HubPluginInfo;
  copy: PluginStoreCopy;
  canManage: boolean;
  pending: boolean;
  onAction: (action: HubLifecycleAction) => void;
  onInspect: () => void;
}) {
  const title = pluginTitle(plugin, copy);
  const status = pluginStatus(plugin, copy);
  const description = copy.plugins[plugin.id]?.description || plugin.description;
  const installed = plugin.installed !== false;
  return (
    <div
      className="group relative border-b border-border-subtle transition-colors hover:bg-muted/25"
      data-testid={`optional-plugin-${plugin.id}`}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={copy.viewDetails(title)}
        className="flex min-h-16 w-full items-center gap-3 px-2 py-2 pr-24 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <EchoEntityIcon
          id={plugin.id}
          name={title}
          description={description}
          kind="plugin"
          appearance="rich"
          size="md"
        />
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-foreground">
            {title}
          </span>
          <span
            title={description}
            className="mt-0.5 block truncate text-ui text-muted-foreground"
          >
            {description}
          </span>
          <span
            role={status.tone === "destructive" ? "alert" : undefined}
            className={`mt-0.5 block text-micro ${
              status.tone === "destructive"
                ? "text-destructive"
                : "text-muted-foreground"
            }`}
          >
            {status.text}
          </span>
        </span>
      </button>
      {pending ? (
        <span className={ACTION_BUTTON}>
          <Loader2Icon className="size-4 animate-spin text-primary" />
        </span>
      ) : !canManage ? (
        installed ? null : (
          <span className={`${ACTION_BUTTON} gap-1 text-muted-foreground`}>
            <LockIcon className="size-3.5" aria-hidden="true" />
            {copy.adminOnly}
          </span>
        )
      ) : !installed ? (
        <button
          type="button"
          aria-label={copy.installPlugin(title)}
          onClick={() => onAction("install")}
          className={`${ACTION_BUTTON} text-primary transition-colors hover:text-primary/75`}
        >
          <DownloadIcon className="size-3.5" />
          {copy.install}
        </button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center text-muted-foreground opacity-70 transition-colors hover:text-foreground group-hover:opacity-100"
              aria-label={copy.manage(title)}
              title={copy.manage(title)}
            >
              <MoreHorizontalIcon className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {plugin.enabled ? (
              <DropdownMenuItem onSelect={() => onAction("disable")}>
                <PowerOffIcon className="size-4" />
                {copy.disable}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => onAction("enable")}>
                <PowerIcon className="size-4" />
                {copy.enable}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => onAction("uninstall")}
            >
              <Trash2Icon className="size-4" />
              {copy.uninstall}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

export function PluginStoreSection({
  searchQuery = "",
  installedOnly = false,
  excludeIds = HUB_APPLICATION_PLUGIN_IDS,
  initialInspectPluginId = null,
  onDismissInitialPlugin,
}: {
  searchQuery?: string;
  installedOnly?: boolean;
  excludeIds?: ReadonlySet<string>;
  initialInspectPluginId?: string | null;
  onDismissInitialPlugin?: () => void;
} = {}) {
  const { locale } = useI18n();
  const copy = pluginStoreCopy(locale);
  const canManage = useCanManageWorkbenches();
  const client = useQueryClient();
  const { plugins, error } = useHubPlugins();
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const consumedInitialRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialInspectPluginId) {
      consumedInitialRef.current = null;
      return;
    }
    if (consumedInitialRef.current === initialInspectPluginId) return;
    if (!plugins.some((entry) => entry.id === initialInspectPluginId)) return;
    consumedInitialRef.current = initialInspectPluginId;
    setInspectingId(initialInspectPluginId);
  }, [initialInspectPluginId, plugins]);
  const mutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: HubLifecycleAction }) =>
      hubChangeLifecycle(id, action),
    onSuccess: (_result, { id, action }) => {
      if (action === "install") {
        const plugin = plugins.find((entry) => entry.id === id);
        toast.success(copy.installed(plugin ? pluginTitle(plugin, copy) : id));
      }
    },
    onError: (failure) => toast.error(workbenchActionErrorMessage(failure)),
    onSettled: (_result, _error, { id }) => {
      void client.invalidateQueries({ queryKey: ["plugins", "hub"] });
      if (id === "knowledge_storage") {
        void client.invalidateQueries({ queryKey: KNOWLEDGE_STATUS_QUERY_KEY });
      }
    },
  });
  const optional = filterStorePlugins(plugins, {
    excludeIds,
    installedOnly,
    searchQuery,
    copy,
  });
  if (!error && optional.length === 0) return null;
  const inspectingPlugin = inspectingId
    ? plugins.find((entry) => entry.id === inspectingId) ?? null
    : null;
  const detailAsset: HubDetailAsset | null = inspectingPlugin
    ? {
        kind: "plugin",
        plugin: inspectingPlugin,
        title: pluginTitle(inspectingPlugin, copy),
        description:
          copy.plugins[inspectingPlugin.id]?.description ||
          inspectingPlugin.description,
        statusText: pluginStatus(inspectingPlugin, copy).text,
        canManage,
        pending:
          mutation.isPending && mutation.variables?.id === inspectingPlugin.id,
        onAction: (action) => mutation.mutate({ id: inspectingPlugin.id, action }),
      }
    : null;
  return (
    <div className="mb-6" data-testid="plugin-store">
      <FeaturePacksSection
        searchQuery={searchQuery}
        installedOnly={installedOnly}
      />
      <h3 className="mb-1 text-sm font-semibold">{copy.sectionTitle}</h3>
      <p className="mb-2 max-w-3xl text-ui text-muted-foreground">
        {copy.sectionHint}
      </p>
      {error ? (
        <p role="alert" className="py-2 text-ui text-muted-foreground">
          {copy.unavailable}
        </p>
      ) : null}
      <div className="grid gap-x-8 sm:grid-cols-2">
        {optional.map((plugin) => (
          <PluginRow
            key={plugin.id}
            plugin={plugin}
            copy={copy}
            canManage={canManage}
            pending={mutation.isPending && mutation.variables?.id === plugin.id}
            onAction={(action) => mutation.mutate({ id: plugin.id, action })}
            onInspect={() => setInspectingId(plugin.id)}
          />
        ))}
      </div>
      <HubAssetDetailDialog
        asset={detailAsset}
        open={Boolean(detailAsset)}
        onOpenChange={(open) => {
          if (!open) {
            const closingInitial =
              Boolean(initialInspectPluginId) &&
              inspectingId === initialInspectPluginId;
            setInspectingId(null);
            if (closingInitial) onDismissInitialPlugin?.();
          }
        }}
      />
    </div>
  );
}

/** The HUB 应用 groups whose items are installed on demand. */
export function OnDemandStoreSections({
  searchQuery = "",
}: {
  searchQuery?: string;
} = {}) {
  return (
    <>
      <EngineStoreSection searchQuery={searchQuery} />
      <PluginStoreSection searchQuery={searchQuery} />
    </>
  );
}
