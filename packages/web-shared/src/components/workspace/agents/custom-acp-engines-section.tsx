import {
  CheckCircle2Icon,
  Loader2Icon,
  LockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlugZapIcon,
  PlusIcon,
  PowerIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AcpIcon } from "@/components/workspace/execution-engine-picker";
import {
  useCustomAcpEngines,
  useDeleteCustomAcpEngine,
  useProbeCustomAcpEngine,
  useUpsertCustomAcpEngine,
  type CustomAcpEngine,
  type CustomAcpEnginePayload,
  type CustomAcpPreset,
  type CustomAcpProbeResult,
} from "@/core/engines/acp-api";
import { useI18n } from "@/core/i18n/hooks";
import { customAcpCopy, type CustomAcpCopy } from "@/core/i18n/locales/custom-acp";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import {
  useCanManageWorkbenches,
  workbenchActionErrorMessage,
} from "@/core/workbench/workbench-permissions";
import { cn } from "@/lib/utils";

import {
  CustomAcpEngineDialog,
  EMPTY_ACP_FORM,
  acpFormFromEngine,
  parseAcpEnvLines,
  splitAcpArgs,
  type CustomAcpFormState,
} from "./custom-acp-engine-dialog";
import type { HubAppStatusFilter } from "./hub-apps-filter-bar";

export function matchesCustomAcpFilter(
  engine: CustomAcpEngine,
  statusFilter: HubAppStatusFilter,
  normalizedQuery: string,
): boolean {
  if (statusFilter === "updatable") return false;
  if (statusFilter === "installed" && !engine.enabled) return false;
  if (!normalizedQuery) return true;
  const haystack =
    `${engine.id} ${engine.name} ${engine.command} ${engine.description}`.toLowerCase();
  return haystack.includes(normalizedQuery);
}

export interface CustomAcpManager {
  engines: CustomAcpEngine[];
  presets: CustomAcpPreset[];
  isError: boolean;
  dialogOpen: boolean;
  setDialogOpen: (open: boolean) => void;
  form: CustomAcpFormState;
  setForm: React.Dispatch<React.SetStateAction<CustomAcpFormState>>;
  probeByEngine: Record<string, CustomAcpProbeResult>;
  probingId: string | null;
  saving: boolean;
  toggling: boolean;
  deleting: boolean;
  openAddDialog: () => void;
  openEditDialog: (engine: CustomAcpEngine) => void;
  handleSave: () => Promise<void>;
  handleToggleEnabled: (engine: CustomAcpEngine) => Promise<void>;
  handleDelete: (engine: CustomAcpEngine) => Promise<void>;
  handleProbe: (engine: CustomAcpEngine) => Promise<void>;
}

export function useCustomAcpManager(copy: CustomAcpCopy): CustomAcpManager {
  const listQuery = useCustomAcpEngines();
  const upsertMutation = useUpsertCustomAcpEngine();
  const deleteMutation = useDeleteCustomAcpEngine();
  const probeMutation = useProbeCustomAcpEngine();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<CustomAcpFormState>(EMPTY_ACP_FORM);
  const [probeByEngine, setProbeByEngine] = useState<
    Record<string, CustomAcpProbeResult>
  >({});
  const [probingId, setProbingId] = useState<string | null>(null);

  const openAddDialog = () => {
    setForm(EMPTY_ACP_FORM);
    setDialogOpen(true);
  };

  const openEditDialog = (engine: CustomAcpEngine) => {
    setForm(acpFormFromEngine(engine));
    setDialogOpen(true);
  };

  const handleSave = async () => {
    const payload: CustomAcpEnginePayload = {
      id: form.id.trim().toLowerCase(),
      name: form.name.trim(),
      command: form.command.trim(),
      args: splitAcpArgs(form.argsText),
      env: parseAcpEnvLines(form.envText),
      default_model: form.defaultModel.trim() || "auto",
      description: form.description.trim(),
      preset: form.preset,
      enabled: form.enabled,
      supports_vision: form.supportsVision,
      allow_fs: form.allowFs,
      allow_terminal: form.allowTerminal,
    };
    try {
      await upsertMutation.mutateAsync({ payload, isEdit: form.isEdit });
      toast.success(copy.savedToast(payload.name || payload.id));
      setDialogOpen(false);
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    }
  };

  const handleToggleEnabled = async (engine: CustomAcpEngine) => {
    const payload: CustomAcpEnginePayload = {
      id: engine.id,
      name: engine.name,
      command: engine.command,
      args: engine.args,
      env: engine.env_masked,
      default_model: engine.default_model || "auto",
      description: engine.description,
      preset: engine.preset,
      enabled: !engine.enabled,
      supports_vision: engine.supports_vision,
      allow_fs: engine.allow_fs,
      allow_terminal: engine.allow_terminal,
    };
    try {
      await upsertMutation.mutateAsync({ payload, isEdit: true });
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    }
  };

  const handleDelete = async (engine: CustomAcpEngine) => {
    try {
      await deleteMutation.mutateAsync(engine.id);
      toast.success(copy.deletedToast(engine.name));
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    }
  };

  const handleProbe = async (engine: CustomAcpEngine) => {
    setProbingId(engine.id);
    try {
      const result = await probeMutation.mutateAsync(engine.id);
      setProbeByEngine((prev) => ({ ...prev, [engine.id]: result }));
      const rawAgentName = result.agent_info
        ? Reflect.get(result.agent_info, "name")
        : undefined;
      const agentName =
        typeof rawAgentName === "string" ? rawAgentName : engine.name;
      if (result.ok) {
        toast.success(copy.probeSuccess(agentName, result.latency_ms));
      } else {
        toast.error(copy.probeFailure(result.error || "Unknown error"));
      }
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    } finally {
      setProbingId(null);
    }
  };

  return {
    engines: listQuery.data?.engines ?? [],
    presets: listQuery.data?.presets ?? [],
    isError: listQuery.isError,
    dialogOpen,
    setDialogOpen,
    form,
    setForm,
    probeByEngine,
    probingId,
    saving: upsertMutation.isPending,
    toggling: upsertMutation.isPending,
    deleting: deleteMutation.isPending,
    openAddDialog,
    openEditDialog,
    handleSave,
    handleToggleEnabled,
    handleDelete,
    handleProbe,
  };
}

export function CustomAcpEngineRow({
  engine,
  copy,
  canManage,
  probe,
  isProbing,
  mutating,
  onProbe,
  onToggleEnabled,
  onEdit,
  onDelete,
}: {
  engine: CustomAcpEngine;
  copy: CustomAcpCopy;
  canManage: boolean;
  probe: CustomAcpProbeResult | undefined;
  isProbing: boolean;
  mutating: boolean;
  onProbe: () => void;
  onToggleEnabled: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const statusText = !engine.enabled
    ? copy.statusDisabled
    : engine.available
      ? copy.statusReady
      : engine.reason || copy.statusUnavailable;
  const cmdLine = [engine.command, ...engine.args].filter(Boolean).join(" ");
  const subtitle = engine.description || cmdLine;

  return (
    <div
      data-testid={`custom-acp-card-${engine.id}`}
      className="group relative min-w-0 overflow-hidden rounded-xl border border-border-subtle bg-card transition-colors hover:border-border-default hover:bg-card"
    >
      <div className="flex min-h-16 min-w-0 items-start gap-3 px-3 py-2.5 pr-28 sm:pr-36">
        <EchoEntityIcon
          id={engine.id}
          name={engine.name}
          kind="engine"
          size="md"
          brandSlot={<AcpIcon className="size-[18px]" />}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground">
            <span className="truncate">{engine.name}</span>
            <span className="inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
              {copy.sectionBadge}
            </span>
            <span className="truncate font-mono text-xs font-normal text-muted-foreground">
              acp/{engine.id}
            </span>
          </div>
          <p
            title={
              engine.description ? `${engine.description}\n${cmdLine}` : cmdLine
            }
            className="mt-0.5 truncate text-ui text-muted-foreground"
          >
            {subtitle}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro text-muted-foreground">
            <span
              className={cn(
                !engine.enabled
                  ? "text-muted-foreground"
                  : engine.available
                    ? "text-primary"
                    : "text-destructive",
              )}
            >
              {statusText}
            </span>
            {engine.discovered_models.length > 0 ? (
              <span
                data-testid={`custom-acp-models-${engine.id}`}
                title={engine.discovered_models.join(", ")}
                className="inline-flex items-center rounded-full bg-primary/10 px-1.5 py-0.25 text-primary"
              >
                {copy.discoveredModelsCount(engine.discovered_models.length)}
              </span>
            ) : null}
            {engine.discovered_efforts.length > 0 ? (
              <span>{copy.effortsLabel(engine.discovered_efforts)}</span>
            ) : null}
            {engine.supports_vision ? <span>· {copy.capVision}</span> : null}
            {engine.allow_fs ? <span>· {copy.capFs}</span> : null}
            {engine.allow_terminal ? <span>· {copy.capTerminal}</span> : null}
          </div>
          {probe ? (
            <div
              className={cn(
                "mt-1.5 rounded px-2 py-1 text-xs",
                probe.ok
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "bg-destructive/10 text-destructive",
              )}
            >
              <div className="flex items-center gap-1.5">
                {probe.ok ? (
                  <CheckCircle2Icon
                    className="size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircleIcon
                    className="size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0 flex-1 break-words">
                  {probe.ok
                    ? copy.probeSuccess(
                        typeof (
                          probe.agent_info &&
                          Reflect.get(probe.agent_info, "name")
                        ) === "string"
                          ? String(Reflect.get(probe.agent_info!, "name"))
                          : engine.name,
                        probe.latency_ms,
                      )
                    : copy.probeFailure(probe.error || "failed")}
                </span>
              </div>
              {!probe.ok && probe.raw_detail && probe.raw_detail !== probe.error ? (
                <details className="mt-1.5">
                  <summary className="cursor-pointer select-none text-xs opacity-80 hover:opacity-100">
                    {copy.diagnosticDetails}
                  </summary>
                  <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded bg-background/60 p-1.5 font-mono text-xs text-foreground/85">
                    {probe.raw_detail}
                  </pre>
                </details>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {canManage ? (
        <div className="absolute right-2 top-3.5 flex items-center gap-1">
          <button
            type="button"
            disabled={isProbing}
            data-testid={`custom-acp-probe-${engine.id}`}
            onClick={onProbe}
            className="flex h-7 items-center gap-1 px-2 text-micro font-medium text-primary transition-colors hover:text-primary/75 disabled:text-muted-foreground"
          >
            {isProbing ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <PlugZapIcon className="size-3.5" aria-hidden="true" />
            )}
            {isProbing ? copy.probing : copy.probe}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid={`custom-acp-manage-${engine.id}`}
                aria-label={copy.manage(engine.name)}
                title={copy.manage(engine.name)}
                className="grid size-8 place-items-center text-muted-foreground opacity-70 transition-colors hover:text-foreground group-hover:opacity-100"
              >
                <MoreHorizontalIcon className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem disabled={mutating} onSelect={onToggleEnabled}>
                <PowerIcon className="size-4" />
                {engine.enabled ? copy.disable : copy.enable}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onEdit}>
                <PencilIcon className="size-4" />
                {copy.edit}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={mutating}
                data-testid={`custom-acp-delete-${engine.id}`}
                onSelect={onDelete}
                className="text-destructive focus:text-destructive"
              >
                <Trash2Icon className="size-4" />
                {copy.remove}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
        <span className="absolute right-2 top-4 flex h-7 items-center gap-1 px-2 text-xs text-muted-foreground">
          <LockIcon className="size-3.5" aria-hidden="true" />
          {copy.adminOnly}
        </span>
      )}
    </div>
  );
}

export function CustomAcpEnginesSection({
  searchQuery = "",
  statusFilter = "all",
  hideWhenEmpty = false,
}: {
  searchQuery?: string;
  statusFilter?: HubAppStatusFilter;
  hideWhenEmpty?: boolean;
}) {
  const { locale } = useI18n();
  const copy = customAcpCopy(locale);
  const canManage = useCanManageWorkbenches();
  const manager = useCustomAcpManager(copy);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredEngines = manager.engines.filter((engine) =>
    matchesCustomAcpFilter(engine, statusFilter, normalizedQuery),
  );

  const shouldHideWhenEmpty =
    hideWhenEmpty || Boolean(normalizedQuery) || statusFilter !== "all";
  if (
    statusFilter === "updatable" ||
    (shouldHideWhenEmpty && filteredEngines.length === 0 && !manager.isError)
  ) {
    return null;
  }

  return (
    <div
      className="mt-6 border-t border-border-subtle pt-5"
      data-testid="custom-acp-engines-section"
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AcpIcon className="size-4 shrink-0" />
          <h4 className="text-sm font-semibold text-foreground">
            {copy.sectionTitle}
          </h4>
          <Badge variant="secondary" className="text-xs font-medium">
            {copy.sectionBadge}
          </Badge>
        </div>
        {canManage ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="custom-acp-add-btn"
            onClick={manager.openAddDialog}
            className="h-7 gap-1 text-xs"
          >
            <PlusIcon className="size-3.5" aria-hidden="true" />
            {copy.addEngine}
          </Button>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <LockIcon className="size-3.5" aria-hidden="true" />
            {copy.adminOnly}
          </span>
        )}
      </div>
      <p className="mb-3 max-w-3xl text-xs leading-relaxed text-muted-foreground">
        {copy.sectionHint}
      </p>

      {filteredEngines.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-4 text-xs text-muted-foreground">
          {copy.emptyState}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {filteredEngines.map((engine) => (
            <CustomAcpEngineRow
              key={engine.id}
              engine={engine}
              copy={copy}
              canManage={canManage}
              probe={manager.probeByEngine[engine.id]}
              isProbing={manager.probingId === engine.id}
              mutating={manager.toggling || manager.deleting}
              onProbe={() => void manager.handleProbe(engine)}
              onToggleEnabled={() => void manager.handleToggleEnabled(engine)}
              onEdit={() => manager.openEditDialog(engine)}
              onDelete={() => void manager.handleDelete(engine)}
            />
          ))}
        </div>
      )}

      <CustomAcpEngineDialog
        open={manager.dialogOpen}
        onOpenChange={manager.setDialogOpen}
        form={manager.form}
        setForm={manager.setForm}
        presets={manager.presets}
        copy={copy}
        saving={manager.saving}
        onSave={manager.handleSave}
      />
    </div>
  );
}
