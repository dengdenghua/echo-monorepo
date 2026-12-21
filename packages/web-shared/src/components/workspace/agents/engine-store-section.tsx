/**
 * HUB 应用 · 「执行引擎」: install, update or remove Codex and OpenCode.
 *
 * The desktop installer no longer carries the engines; this group downloads
 * the pinned build on demand. Engines are machine-wide, so only the instance
 * admin is offered the actions, like workbench packages.
 */
import {
  CloudDownloadIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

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
import { customAcpCopy, type CustomAcpCopy } from "@/core/i18n/locales/custom-acp";
import {
  type ManagedAcpAuthCopy,
  managedAcpAuthCopy,
} from "@/core/i18n/locales/managed-acp-auth";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import {
  type ManagedAcpAuthState,
  useManagedAcpAuth,
} from "@/core/engines/acp-api";
import { CustomAcpEngineDialog } from "./custom-acp-engine-dialog";
import {
  CustomAcpEngineRow,
  matchesCustomAcpFilter,
  useCustomAcpManager,
} from "./custom-acp-engines-section";
import type { HubAppStatusFilter } from "./hub-apps-filter-bar";
import {
  HubAssetDetailDialog,
  type HubDetailAsset,
} from "./hub-asset-detail-dialog";
import {
  MANAGED_ACP_AUTH_IDS,
  managedAcpRowAuthText,
} from "./managed-acp-auth-panel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  engineProgress,
  useCheckEngineUpdates,
  useEngineAction,
  useEngines,
  type EngineAction,
  type EngineStatus,
} from "@/core/engines/api";
import {
  engineNeedsInstall,
  engineStatusLine,
} from "@/core/engines/status-line";
import { useI18n } from "@/core/i18n/hooks";
import {
  engineStoreCopy,
  type EngineStoreCopy,
  type ManagedEngineDescriptionKey,
} from "@/core/i18n/locales/engine-store";
import {
  useCanManageWorkbenches,
  workbenchActionErrorMessage,
} from "@/core/workbench/workbench-permissions";

const STATUS_LINE = "mt-0.5 block text-micro";

const ACP_NATIVE_STORE_IDS = new Set([
  "dsh",
  "claude-code",
  "qwen-code",
  "kimi-code",
  "pi",
  "zcode",
  "hermes",
  "minimax-code",
  "opencode-v2",
]);

function engineIcon(id: string) {
  if (id === "codebuddy") return <CodeBuddyIcon className="size-[18px]" />;
  if (id === "antigravity") return <AntigravityIcon className="size-[18px]" />;
  if (id === "dsh") return <DshIcon className="size-[18px]" />;
  if (id === "opencode" || id === "opencode-v2") {
    return <OpenCodeIcon className="size-[18px] overflow-hidden rounded" />;
  }
  if (id === "claude-code") return <ClaudeCodeIcon className="size-[18px]" />;
  if (id === "qwen-code") return <QwenCodeIcon className="size-[18px]" />;
  if (id === "kimi-code") return <KimiCodeIcon className="size-[18px]" />;
  if (id === "pi") return <PiIcon className="size-[18px]" />;
  if (id === "zcode") return <ZCodeIcon className="size-[18px]" />;
  if (id === "hermes") return <HermesIcon className="size-[18px]" />;
  if (id === "minimax-code") return <MiniMaxCodeIcon className="size-[18px]" />;
  return <CodexIcon className="block size-[18px]" />;
}

function engineDescriptionKey(id: string): ManagedEngineDescriptionKey {
  if (
    id === "codebuddy" ||
    id === "antigravity" ||
    id === "dsh" ||
    id === "opencode" ||
    id === "opencode-v2" ||
    id === "claude-code" ||
    id === "qwen-code" ||
    id === "kimi-code" ||
    id === "pi" ||
    id === "zcode" ||
    id === "hermes" ||
    id === "minimax-code"
  ) {
    return id;
  }
  return "codex";
}

function EngineActionsMenu({
  engine,
  copy,
  pending,
  onAction,
  authLabel,
  onManageAuth,
  className,
}: {
  engine: EngineStatus;
  copy: EngineStoreCopy;
  pending: boolean;
  onAction: (action: EngineAction) => void;
  authLabel?: string;
  onManageAuth?: () => void;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={
            className ??
            "grid size-8 place-items-center text-muted-foreground opacity-70 transition-colors hover:text-foreground group-hover:opacity-100"
          }
          aria-label={copy.manage(engine.name)}
          title={copy.manage(engine.name)}
        >
          <MoreHorizontalIcon className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem
          disabled={pending}
          onSelect={() => onAction("update")}
        >
          <RefreshCwIcon className="size-4" />
          {copy.checkUpdate}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={pending || !engine.can_rollback}
          onSelect={() => onAction("rollback")}
        >
          {copy.rollbackVersion(engine.previous_version ?? null)}
        </DropdownMenuItem>
        {onManageAuth && authLabel ? (
          <DropdownMenuItem onSelect={onManageAuth}>
            <KeyRoundIcon className="size-4" />
            {authLabel}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          disabled={pending || !engine.can_uninstall}
          className="text-destructive focus:text-destructive"
          onSelect={() => onAction("uninstall")}
        >
          <Trash2Icon className="size-4" />
          {copy.uninstall}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function matchesEngineStatusFilter(
  engine: EngineStatus,
  statusFilter: HubAppStatusFilter,
): boolean {
  if (statusFilter === "installed") {
    return (
      engine.state === "ready" ||
      engine.state === "pending_activation" ||
      (engine.state === "installing" &&
        (Boolean(engine.installed_version) || engine.source !== null))
    );
  }
  if (statusFilter === "updatable") {
    return Boolean(
      engine.supported &&
      engine.update_available &&
      engine.state !== "installing" &&
      engine.state !== "pending_activation",
    );
  }
  return true;
}

function EngineRow({
  engine,
  copy,
  acpCopy,
  authCopy,
  authState,
  canManage,
  pending,
  onAction,
  onInspect,
}: {
  engine: EngineStatus;
  copy: EngineStoreCopy;
  acpCopy: CustomAcpCopy;
  authCopy: ManagedAcpAuthCopy;
  authState?: ManagedAcpAuthState;
  canManage: boolean;
  pending: boolean;
  onAction: (action: EngineAction) => void;
  onInspect: () => void;
}) {
  const status = engineStatusLine(engine, copy);
  const rowAuth = MANAGED_ACP_AUTH_IDS.has(engine.id)
    ? managedAcpRowAuthText(authState, authCopy)
    : null;
  const installing =
    engine.state === "installing" || engine.state === "pending_activation";
  const description = copy.descriptions[engineDescriptionKey(engine.id)];
  const hasInlineUpdate =
    engine.supported && engine.state === "ready" && engine.update_available;
  // A store install of the pinned version is the only thing to manage; a
  // bundled or configured engine is the app's, not the store's.
  const needsInstall =
    engineNeedsInstall(engine) ||
    (engine.supported &&
      engine.state === "ready" &&
      engine.source === "system" &&
      !engine.update_available);
  return (
    <div
      className="group relative min-w-0 overflow-hidden rounded-xl border border-border-subtle bg-card transition-colors hover:border-border-default hover:bg-card"
      data-testid={`engine-${engine.id}`}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={copy.viewDetails(engine.name)}
        className="flex min-h-16 w-full min-w-0 items-center gap-3 px-3 py-2.5 pr-28 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:pr-32"
      >
        <EchoEntityIcon
          id={engine.id}
          name={engine.name}
          kind="engine"
          size="md"
          brandSlot={engineIcon(engine.id)}
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
            <span>{engine.name}</span>
            {ACP_NATIVE_STORE_IDS.has(engine.id) ? (
              <span className="inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                {acpCopy.sectionBadge}
              </span>
            ) : null}
            {engine.supported &&
            engine.update_available &&
            !installing &&
            engine.latest_version ? (
              <span
                data-testid={`engine-update-badge-${engine.id}`}
                className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-micro font-medium text-primary"
              >
                {copy.updateBadge(engine.latest_version)}
              </span>
            ) : null}
          </span>
          <span
            title={description}
            className="mt-0.5 block truncate text-ui text-muted-foreground"
          >
            {description}
          </span>
          <span
            role={status.tone === "destructive" ? "alert" : undefined}
            title={status.detail}
            data-error-detail={status.detail}
            className={`${STATUS_LINE} ${
              status.tone === "destructive"
                ? "text-destructive"
                : status.tone === "primary"
                  ? "text-primary"
                  : "text-muted-foreground"
            }`}
          >
            {status.text}
            {rowAuth ? (
              <span
                data-testid={`engine-auth-badge-${engine.id}`}
                className="ml-1.5 text-muted-foreground"
              >
                · {rowAuth}
              </span>
            ) : null}
          </span>
          {status.tone === "destructive" && status.detail ? (
            <span
              data-testid={`engine-error-detail-${engine.id}`}
              title={status.detail}
              className="mt-0.5 block truncate font-mono text-micro text-destructive/80"
            >
              {status.detail}
            </span>
          ) : null}
          {installing ? (
            <span
              className="mt-1 block h-1 w-40 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={status.text}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={engineProgress(engine)}
            >
              <span
                className="block h-full bg-primary transition-[width]"
                style={{ width: `${engineProgress(engine)}%` }}
              />
            </span>
          ) : null}
        </span>
      </button>
      {installing ? (
        <span className="absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center px-2">
          <Loader2Icon className="size-4 animate-spin text-primary" />
        </span>
      ) : hasInlineUpdate ? (
        !canManage ? (
          <span className="absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center gap-1 px-2 text-xs text-muted-foreground">
            <LockIcon className="size-3.5" aria-hidden="true" />
            {copy.adminOnly}
          </span>
        ) : (
          <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
            <button
              type="button"
              aria-label={copy.updateEngine(engine.name)}
              disabled={pending}
              onClick={() => onAction("update")}
              className="flex h-7 items-center gap-1 px-2 text-micro font-medium text-primary transition-colors hover:text-primary/75 disabled:text-muted-foreground"
            >
              {pending ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <RefreshCwIcon className="size-3.5" />
              )}
              {copy.update}
            </button>
            <EngineActionsMenu
              engine={engine}
              copy={copy}
              pending={pending}
              onAction={onAction}
              authLabel={authCopy.menuAuthAction}
              onManageAuth={
                MANAGED_ACP_AUTH_IDS.has(engine.id) ? onInspect : undefined
              }
            />
          </div>
        )
      ) : needsInstall && !canManage ? (
        <span className="absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center gap-1 px-2 text-xs text-muted-foreground">
          <LockIcon className="size-3.5" aria-hidden="true" />
          {copy.adminOnly}
        </span>
      ) : needsInstall ? (
        <button
          type="button"
          aria-label={
            engine.state === "update_available"
              ? copy.updateEngine(engine.name)
              : copy.installEngine(engine.name)
          }
          disabled={pending}
          onClick={() =>
            onAction(engine.state === "update_available" ? "update" : "install")
          }
          className="absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center gap-1 px-2 text-micro font-medium text-primary transition-colors hover:text-primary/75 disabled:text-muted-foreground"
        >
          {pending ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : engine.state === "update_available" ? (
            <RefreshCwIcon className="size-3.5" />
          ) : (
            <CloudDownloadIcon className="size-3.5" />
          )}
          {engine.state === "update_available" ? copy.update : copy.install}
        </button>
      ) : engine.supported && canManage ? (
        <EngineActionsMenu
          engine={engine}
          copy={copy}
          pending={pending}
          onAction={onAction}
          authLabel={authCopy.menuAuthAction}
          onManageAuth={
            MANAGED_ACP_AUTH_IDS.has(engine.id) ? onInspect : undefined
          }
          className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center text-muted-foreground opacity-70 transition-colors hover:text-foreground group-hover:opacity-100"
        />
      ) : null}
    </div>
  );
}

const PRIMARY_ENGINE_IDS: ReadonlySet<string> = new Set([
  "codebuddy",
  "codex",
  "antigravity",
]);

function isPrimaryOrActiveEngine(engine: EngineStatus): boolean {
  return (
    engine.tier === "primary" ||
    PRIMARY_ENGINE_IDS.has(engine.id) ||
    engine.state !== "not_installed" ||
    Boolean(engine.job)
  );
}

export function EngineStoreSection({
  searchQuery = "",
  statusFilter = "all",
  hideWhenEmpty = false,
}: {
  searchQuery?: string;
  statusFilter?: HubAppStatusFilter;
  hideWhenEmpty?: boolean;
} = {}) {
  const { locale } = useI18n();
  const copy = engineStoreCopy(locale);
  const acpCopy = customAcpCopy(locale);
  const authCopy = managedAcpAuthCopy(locale);
  const canManage = useCanManageWorkbenches();
  const engines = useEngines();
  const managedAuth = useManagedAcpAuth();
  const acpManager = useCustomAcpManager(acpCopy);
  const action = useEngineAction();
  const checkUpdates = useCheckEngineUpdates();
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [showMoreAcp, setShowMoreAcp] = useState(false);
  const run = (engine: EngineStatus, kind: EngineAction) =>
    action.mutate(
      { id: engine.id, action: kind },
      { onError: (error) => toast.error(workbenchActionErrorMessage(error)) },
    );
  const allEngines = engines.data?.engines ?? [];
  const updatableEngines = allEngines.filter(
    (engine) =>
      engine.supported &&
      engine.update_available &&
      engine.state !== "installing" &&
      engine.state !== "pending_activation",
  );
  const hasReadyEngine = allEngines.some(
    (engine) => engine.supported && engine.state === "ready",
  );
  const isCheckingUpdates =
    Boolean(engines.data?.checking_updates) || checkUpdates.isPending;
  const syncedVisible =
    Boolean(engines.data?.updates_checked_at) &&
    !isCheckingUpdates &&
    updatableEngines.length === 0 &&
    hasReadyEngine;
  const handleCheckUpdates = async () => {
    try {
      const summary = await checkUpdates.mutateAsync(true);
      if (summary.updatableCount > 0) {
        toast.info(copy.checkUpdatesFoundToast(summary.updatableCount));
      } else if (summary.failedCount > 0) {
        toast.warning(copy.checkUpdatesPartialErrorToast);
      } else {
        toast.success(copy.checkUpdatesUpToDateToast);
      }
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    }
  };
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredEngines = allEngines.filter((engine) => {
    if (!matchesEngineStatusFilter(engine, statusFilter)) return false;
    if (!normalizedQuery) return true;
    const descKey = engineDescriptionKey(engine.id);
    const haystack = `${engine.id} ${engine.name} ${copy.descriptions[descKey]}`.toLowerCase();
    return haystack.includes(normalizedQuery);
  });
  const filteredCustomAcp = acpManager.engines.filter((engine) =>
    matchesCustomAcpFilter(engine, statusFilter, normalizedQuery),
  );
  if (
    (normalizedQuery || statusFilter !== "all" || hideWhenEmpty) &&
    filteredEngines.length === 0 &&
    filteredCustomAcp.length === 0 &&
    !engines.isError
  ) {
    return null;
  }
  const inspectingEngine = inspectingId
    ? allEngines.find((item) => item.id === inspectingId) ?? null
    : null;
  const inspectingStatus = inspectingEngine
    ? engineStatusLine(inspectingEngine, copy)
    : null;
  const detailAsset: HubDetailAsset | null = inspectingEngine
    ? {
        kind: "engine",
        engine: inspectingEngine,
        description: copy.descriptions[engineDescriptionKey(inspectingEngine.id)],
        statusText: inspectingStatus?.detail
          ? `${inspectingStatus.text} (${inspectingStatus.detail})`
          : (inspectingStatus?.text ?? ""),
        canManage,
        pending:
          action.isPending && action.variables?.id === inspectingEngine.id,
        onAction: (kind) => run(inspectingEngine, kind),
      }
    : null;
  const primaryEngines = filteredEngines.filter(isPrimaryOrActiveEngine);
  const secondaryEngines = filteredEngines.filter(
    (engine) => !isPrimaryOrActiveEngine(engine),
  );
  const showingSecondary =
    Boolean(normalizedQuery) || statusFilter === "updatable" || showMoreAcp;
  const visibleEngines = showingSecondary
    ? [...primaryEngines, ...secondaryEngines]
    : primaryEngines;
  return (
    <div className="mb-6" data-testid="engine-store">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">{copy.sectionTitle}</h3>
          {updatableEngines.length > 0 ? (
            <span
              data-testid="engine-updates-badge"
              className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-micro font-medium text-primary"
            >
              {copy.updatesAvailableBadge(updatableEngines.length)}
            </span>
          ) : syncedVisible ? (
            <span
              data-testid="engine-synced-badge"
              className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-micro font-medium text-muted-foreground"
            >
              {copy.allUpToDate}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {updatableEngines.length > 0 && canManage ? (
            <button
              type="button"
              data-testid="engine-update-all"
              disabled={action.isPending}
              onClick={() =>
                updatableEngines.forEach((engine) => run(engine, "update"))
              }
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-primary/10 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/15 disabled:opacity-50"
            >
              <RefreshCwIcon className="size-3.5" />
              {copy.updateAll(updatableEngines.length)}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="engine-check-updates"
            disabled={isCheckingUpdates}
            onClick={() => void handleCheckUpdates()}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/60 disabled:opacity-50"
          >
            <RefreshCwIcon
              className={`size-3.5 ${isCheckingUpdates ? "animate-spin" : ""}`}
            />
            {isCheckingUpdates ? copy.checkingUpdates : copy.checkUpdatesNow}
          </button>
          {canManage && statusFilter !== "updatable" ? (
            <button
              type="button"
              data-testid="custom-acp-add-btn"
              onClick={acpManager.openAddDialog}
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/60"
            >
              <PlusIcon className="size-3.5" aria-hidden="true" />
              {acpCopy.addEngine}
            </button>
          ) : null}
        </div>
      </div>
      <p className="mb-2 max-w-3xl text-ui text-muted-foreground">
        {copy.sectionHint}
      </p>
      {engines.isError ? (
        <p role="alert" className="py-2 text-ui text-muted-foreground">
          {copy.unavailable}
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {visibleEngines.map((engine) => (
          <EngineRow
            key={engine.id}
            engine={engine}
            copy={copy}
            acpCopy={acpCopy}
            authCopy={authCopy}
            authState={managedAuth.data?.[engine.id]}
            canManage={canManage}
            pending={action.isPending && action.variables?.id === engine.id}
            onAction={(kind) => run(engine, kind)}
            onInspect={() => setInspectingId(engine.id)}
          />
        ))}
        {filteredCustomAcp.map((engine) => (
          <CustomAcpEngineRow
            key={`acp:${engine.id}`}
            engine={engine}
            copy={acpCopy}
            canManage={canManage}
            probe={acpManager.probeByEngine[engine.id]}
            isProbing={acpManager.probingId === engine.id}
            mutating={acpManager.toggling || acpManager.deleting}
            onProbe={() => void acpManager.handleProbe(engine)}
            onToggleEnabled={() => void acpManager.handleToggleEnabled(engine)}
            onEdit={() => acpManager.openEditDialog(engine)}
            onDelete={() => void acpManager.handleDelete(engine)}
          />
        ))}
      </div>
      {secondaryEngines.length > 0 &&
      !normalizedQuery &&
      statusFilter !== "updatable" ? (
        <div className="mt-2">
          <button
            type="button"
            data-testid="engine-store-more-toggle"
            onClick={() => setShowMoreAcp((prev) => !prev)}
            className="text-xs font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            {showMoreAcp
              ? copy.hideMoreAcpEngines
              : copy.moreAcpEngines(secondaryEngines.length)}
          </button>
        </div>
      ) : null}
      <HubAssetDetailDialog
        asset={detailAsset}
        open={Boolean(detailAsset)}
        onOpenChange={(open) => {
          if (!open) setInspectingId(null);
        }}
      />
      <CustomAcpEngineDialog
        open={acpManager.dialogOpen}
        onOpenChange={acpManager.setDialogOpen}
        form={acpManager.form}
        setForm={acpManager.setForm}
        presets={acpManager.presets}
        copy={acpCopy}
        saving={acpManager.saving}
        onSave={acpManager.handleSave}
      />
    </div>
  );
}
