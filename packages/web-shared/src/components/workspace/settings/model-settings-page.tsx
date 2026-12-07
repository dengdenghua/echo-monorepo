import {
  AlertTriangleIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
  UserRoundIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { swallow } from "@/core/utils/log";
import {
  apiFetch,
  apiGet,
  EchoAPIError,
  failureDetail,
} from "@/core/api/request";
import { useI18n } from "@/core/i18n/hooks";
import { modelSourceCopy } from "@/core/i18n/locales/model-sources";
import { modelSettingsPageCopy } from "@/core/i18n/locales/model-settings";
import {
  clearThreadModelReferences,
  getLocalSettings,
  saveLocalSettings,
} from "@/core/settings/local";
import { useLocalSettings } from "@/core/settings/hooks";
import { useModels } from "@/core/models/hooks";
import { useModelSetupRequests } from "@/core/models/setup";
import { useOptionalAuth } from "@/providers/AuthProvider";
import {
  DefaultModelControl,
  modelEngineDisplayName,
  resolveDefaultModelEngine,
} from "./model-settings/default-model-control";
import { ModelCookbook } from "@/components/workspace/model-cookbook";
import { CoderEngineSettings } from "@/components/workspace/coder-engine-settings";
import { OpenCodeConnections } from "./opencode-connections";
import { CodeBuddyConnection } from "./codebuddy-connection";
import { AntigravityConnection } from "./antigravity-connection";
import { DshConnection } from "./dsh-connection";

import { AddModelForm } from "./model-settings/add-model-form";
import { AdvancedDisclosure } from "./model-settings/advanced-disclosure";
import type {
  CompatDiagnostic,
  CompatDiagnosticState,
  CompatProfileCatalogState,
} from "./model-settings/compat-diagnostics";
import { ConnectedServicesList } from "./model-settings/connected-services-list";
import {
  customModelEntryId,
  customModelMatchesSelection,
  customModelPreferredSelection,
  customModelReferences,
  type ModelConfig,
} from "./model-settings/custom-models";
import { DeleteModelDialog } from "./model-settings/delete-model-dialog";
import {
  BuiltInCompatProfilesCard,
  ConfiguredCompatDiagnosticsCard,
  GatewayDiagnosticsSection,
} from "./model-settings/diagnostics-sections";
import { EditModelForm } from "./model-settings/edit-model-form";
import { LocalModelsSection } from "./model-settings/local-models-section";
import { LocalVisionSection } from "./model-settings/local-vision-section";
import { ModelSettingsOverview } from "./model-settings/overview";
import { useAccountSourceStatuses } from "./model-settings/use-account-source-statuses";
import { useCustomModelAgentCapabilities } from "./model-settings/use-custom-model-agent-capabilities";
import {
  AntigravityIcon,
  CodeBuddyIcon,
  DshIcon,
} from "@/components/workspace/execution-engine-picker";

export {
  customModelMatchesSelection,
  customModelPreferredSelection,
} from "./model-settings/custom-models";

type ModelSettingsTab = "models" | "sources";

function AccountStatusBadge({
  label,
  tone,
}: {
  label: string;
  tone: "success" | "muted" | "loading";
}) {
  if (tone === "loading") return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium",
        tone === "success"
          ? "bg-success/10 text-success dark:bg-success/20"
          : "border border-border bg-muted/40 text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

// ── Main page ──────────────────────────────────────────────────
export default function ModelSettingsPage() {
  const { t, locale } = useI18n();
  const pageCopy = modelSettingsPageCopy(locale);
  const auth = useOptionalAuth();
  const principal = auth?.user?.actor_id || auth?.user?.user_id || "local";
  const queryClient = useQueryClient();
  const { models: availableModels } = useModels();
  const [activeTab, setActiveTab] = useState<ModelSettingsTab>("models");
  const accountStatuses = useAccountSourceStatuses(activeTab === "sources");
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [compatDiagnostics, setCompatDiagnostics] =
    useState<CompatDiagnosticState>({
      status: "idle",
      byId: {},
    });
  const [compatProfileCatalog, setCompatProfileCatalog] =
    useState<CompatProfileCatalogState>({
      status: "idle",
      items: [],
    });
  const [loading, setLoading] = useState(true);
  const [modelsLoadError, setModelsLoadError] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [codexOpen, setCodexOpen] = useState(false);
  const [openCodeOpen, setOpenCodeOpen] = useState(false);
  const [codebuddyOpen, setCodebuddyOpen] = useState(false);
  const [antigravityOpen, setAntigravityOpen] = useState(false);
  const [dshOpen, setDshOpen] = useState(false);
  const [compatDialogOpen, setCompatDialogOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<string | null>(null);
  const [modelToDelete, setModelToDelete] = useState<string | null>(null);

  // Gateway connection state
  const [gatewayStatus, setGatewayStatus] = useState<
    "connected" | "disconnected" | "checking"
  >("checking");

  // List / CRUD all target the new hot-register dispatcher endpoints
  // (/api/config/custom-models/*). The legacy /api/models was the
  // OpenAI-compat gateway's *skills-as-models* listing and had no
  // writable CRUD on this backend — writing to it was silently no-op.
  const fetchCompatDiagnostics = useCallback(async () => {
    setCompatDiagnostics((prev) => ({
      status: "loading",
      byId: prev.byId,
    }));
    try {
      const data = (await apiGet(
        "/api/config/custom-models/compat-diagnostics",
        {
          errorMessage: (f) =>
            `Failed to fetch compatibility diagnostics: ${f.status}`,
        },
      )) as { diagnostics?: CompatDiagnostic[] };
      const diagnostics = Array.isArray(data?.diagnostics)
        ? data.diagnostics
        : [];
      const byId: Record<string, CompatDiagnostic> = {};
      for (const row of diagnostics) {
        if (typeof row?.id === "string" && row.id.trim()) {
          byId[row.id] = row;
        }
      }
      setCompatDiagnostics({ status: "ready", byId });
    } catch (error) {
      swallow(error);
      setCompatDiagnostics((prev) => ({
        status: "error",
        byId: prev.byId,
        error:
          error instanceof Error
            ? error.message
            : t.settings.model.compatDiagnostics.loadFailed,
      }));
    }
  }, [t.settings.model.compatDiagnostics.loadFailed]);

  const fetchCompatProfileCatalog = useCallback(async () => {
    setCompatProfileCatalog((prev) => ({
      status: "loading",
      items: prev.items,
    }));
    try {
      const data = (await apiGet("/api/config/openai-compat-profiles", {
        errorMessage: (f) => `Failed to fetch profile catalog: ${f.status}`,
      })) as { diagnostics?: CompatDiagnostic[] };
      const items = Array.isArray(data?.diagnostics) ? data.diagnostics : [];
      setCompatProfileCatalog({ status: "ready", items });
    } catch (error) {
      swallow(error);
      setCompatProfileCatalog((prev) => ({
        status: "error",
        items: prev.items,
        error:
          error instanceof Error
            ? error.message
            : t.settings.model.compatDiagnostics.loadFailed,
      }));
    }
  }, [t.settings.model.compatDiagnostics.loadFailed]);

  const fetchModels = useCallback(async () => {
    try {
      const data = (await apiGet("/api/config/custom-models", {
        errorMessage: (f) => `Failed to fetch models: ${f.status}`,
      })) as { models?: ModelConfig[] };
      const list = data.models || [];
      setModels(list);
      setModelsLoadError(false);
      setGatewayStatus("connected");
      void queryClient.invalidateQueries({ queryKey: ["models"] });
    } catch (error) {
      console.error("[model-settings] load models failed:", error);
      setModelsLoadError(true);
      setGatewayStatus("disconnected");
      toast.error(t.settings.model.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [queryClient, t.settings.model.loadFailed]);

  const checkGateway = useCallback(async () => {
    setGatewayStatus("checking");
    try {
      await apiFetch("get", "/api/config/custom-models", {
        signal: AbortSignal.timeout(5000),
      });
      setGatewayStatus("connected");
    } catch (e) {
      swallow(e);
      setGatewayStatus("disconnected");
    }
  }, []);

  useEffect(() => {
    void fetchModels();
  }, [fetchModels]);

  useEffect(() => {
    if (!compatDialogOpen) return;
    void fetchCompatDiagnostics();
    void fetchCompatProfileCatalog();
  }, [
    compatDialogOpen,
    models,
    fetchCompatDiagnostics,
    fetchCompatProfileCatalog,
  ]);

  const handleSetDefault = async (name: string) => {
    try {
      // Implementation note.
      const settings = getLocalSettings();
      saveLocalSettings({
        ...settings,
        context: {
          ...settings.context,
          model_name: name,
        },
      });
      toast.success(t.settings.model.setDefaultSuccess);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t.settings.model.setDefaultFailed,
      );
    }
  };

  const handleRetryModels = () => {
    if (models.length === 0) setLoading(true);
    void fetchModels();
  };

  const [deletingModel, setDeletingModel] = useState(false);

  const reconcileDeletedModel = useCallback(
    (modelId: string) => {
      const deletedModel = models.find(
        (model) => customModelEntryId(model) === modelId,
      );
      const deletedReferences = deletedModel
        ? customModelReferences(deletedModel)
        : [modelId];
      deletedReferences.forEach((reference) =>
        clearThreadModelReferences(reference),
      );
      const settings = getLocalSettings();
      const deletedWasDefault = deletedModel
        ? customModelMatchesSelection(deletedModel, settings.context.model_name)
        : settings.context.model_name === modelId;
      if (!deletedWasDefault) {
        setModels((current) =>
          current.filter((model) => customModelEntryId(model) !== modelId),
        );
        return null;
      }

      const replacementModel = models.find(
        (model) => customModelEntryId(model) !== modelId,
      );
      const replacement = replacementModel
        ? customModelPreferredSelection(replacementModel)
        : "";
      saveLocalSettings({
        ...settings,
        context: {
          ...settings.context,
          model_name: replacement,
        },
      });
      setModels((current) =>
        current.filter((model) => customModelEntryId(model) !== modelId),
      );
      return replacement;
    },
    [models],
  );

  const doDeleteModel = async (modelId: string) => {
    setDeletingModel(true);
    try {
      await apiFetch("delete", "/api/config/custom-models/{model_id}", {
        path: { model_id: modelId },
        errorMessage: (f) => {
          const detail = failureDetail(f);
          return typeof detail === "string" && detail
            ? detail
            : `Delete failed: ${f.status}`;
        },
      });
      const replacement = reconcileDeletedModel(modelId);
      if (replacement === null) {
        toast.success(t.settings.model.deleteSuccess);
      } else if (replacement) {
        const replacementLabel =
          models.find((model) =>
            customModelMatchesSelection(model, replacement),
          )?.display_name || replacement;
        toast.success(pageCopy.deletedAndSwitched(replacementLabel));
      } else {
        toast.success(pageCopy.deletedAndReset);
      }
      await fetchModels();
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t.settings.model.deleteFailed,
      );
      return false;
    } finally {
      setDeletingModel(false);
    }
  };

  const handleDelete = (modelId: string) => {
    setModelToDelete(modelId);
  };

  const handleReconnect = () => {
    void checkGateway();
  };

  const handleDiagnose = useCallback(async () => {
    const issues: string[] = [];
    try {
      await apiFetch("get", "/api/config/custom-models", {
        signal: AbortSignal.timeout(5000),
      });
    } catch (e) {
      swallow(e);
      if (e instanceof EchoAPIError) {
        issues.push(t.settings.model.gatewayReturned(e.status));
      } else {
        issues.push(t.settings.model.cannotReachGateway);
      }
    }

    if (issues.length === 0) {
      toast.success(t.settings.model.diagnoseHealthy);
    } else {
      toast.error(
        t.settings.model.diagnoseIssues(issues.map((i) => `• ${i}`).join(" ")),
      );
    }
  }, [t.settings.model]);

  const scrollToSection = useCallback((id: string) => {
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      const viewport = target?.closest<HTMLElement>(
        '[data-slot="scroll-area-viewport"]',
      );
      if (!target || !viewport) return;
      viewport.scrollTo({
        top:
          viewport.scrollTop +
          target.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top -
          16,
        behavior: "smooth",
      });
    });
  }, []);

  const handleOverviewAddModel = useCallback(() => {
    setActiveTab("models");
    setEditingModel(null);
    setShowAdd(true);
  }, []);

  const openOpenCodeSection = useCallback(() => {
    setActiveTab("sources");
    setOpenCodeOpen(true);
    scrollToSection("model-settings-opencode");
  }, [scrollToSection]);

  const openEngineAccountSection = useCallback(
    (engine: "codex" | "codebuddy" | "antigravity" | "dsh") => {
      setActiveTab("sources");
      if (engine === "codex") setCodexOpen(true);
      if (engine === "codebuddy") setCodebuddyOpen(true);
      if (engine === "antigravity") setAntigravityOpen(true);
      if (engine === "dsh") setDshOpen(true);
      scrollToSection(`model-settings-${engine}`);
    },
    [scrollToSection],
  );

  useModelSetupRequests(
    handleOverviewAddModel,
    openOpenCodeSection,
    openEngineAccountSection,
  );

  // Implementation note.
  const [localSettings] = useLocalSettings();
  const defaultModelName = localSettings.context.model_name;

  useCustomModelAgentCapabilities({
    gatewayStatus,
    defaultModelName,
    models,
    compatDiagnostics,
    compatProfileCatalog,
    setEditingModel,
    setShowAdd,
    checkGateway,
    fetchModels,
    reconcileDeletedModel,
  });

  const deleteModelConfig = modelToDelete
    ? models.find((model) => customModelEntryId(model) === modelToDelete)
    : undefined;
  const deletingCurrentDefault = deleteModelConfig
    ? customModelMatchesSelection(deleteModelConfig, defaultModelName)
    : modelToDelete !== null && modelToDelete === defaultModelName;
  const deleteReplacementModel = deletingCurrentDefault
    ? models.find((model) => customModelEntryId(model) !== modelToDelete)
    : undefined;
  const deleteReplacement =
    deleteReplacementModel?.display_name ??
    deleteReplacementModel?.name ??
    null;
  const configuredModelCount = models.reduce(
    (count, model) =>
      count + (Array.isArray(model.models) ? model.models.length : 0),
    0,
  );

  const editingModelConfig = editingModel
    ? models.find((model) => customModelEntryId(model) === editingModel)
    : undefined;
  const editingDialogLabel =
    editingModelConfig?.display_name || editingModelConfig?.name || editingModel;
  const activeEngine = resolveDefaultModelEngine(
    principal,
    availableModels,
    defaultModelName || "auto",
  );
  const activeAccountEngine =
    activeEngine !== "echo" ? modelEngineDisplayName(activeEngine) : null;
  const gatewayLabel =
    gatewayStatus === "connected"
      ? pageCopy.gatewayConnected
      : gatewayStatus === "checking"
        ? pageCopy.gatewayChecking
        : pageCopy.gatewayDisconnected;

  return (
    <div className="min-w-0 max-w-full space-y-5 overflow-x-hidden">
      {gatewayStatus === "disconnected" &&
      !(activeTab === "models" && modelsLoadError) ? (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-lg border border-destructive/25 bg-destructive/[0.04] px-4 py-3 text-sm sm:flex-row sm:items-center"
        >
          <span className="flex items-center gap-2 text-destructive">
            <AlertTriangleIcon className="size-4 shrink-0" />
            {pageCopy.gatewayDisconnectedBanner}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleReconnect}>
              <RefreshCwIcon className="mr-1.5 size-3.5" />
              {t.settings.model.reconnect}
            </Button>
            <Button variant="outline" size="sm" onClick={handleDiagnose}>
              {t.settings.model.diagnose}
            </Button>
          </div>
        </div>
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(next) => {
          if (next === "models" || next === "sources") {
            setActiveTab(next);
          }
        }}
      >
        <div className="border-b border-border/60">
          <TabsList
            variant="line"
            className="mb-0 w-fit justify-start gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <TabsTrigger value="models" className="h-9 px-3 text-ui">
              {pageCopy.tabModels}
            </TabsTrigger>
            <TabsTrigger value="sources" className="h-9 px-3 text-ui">
              {pageCopy.tabSources}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="models" className="mt-5 space-y-6">
          <ModelSettingsOverview
            copy={pageCopy}
            modelPicker={
              <DefaultModelControl
                models={availableModels}
                value={defaultModelName || "auto"}
                label={pageCopy.currentDefault}
                onChange={(name) => void handleSetDefault(name)}
              />
            }
            customModelCount={models.length}
            modelCount={configuredModelCount}
            activeAccountEngine={activeAccountEngine}
            gatewayStatus={gatewayStatus}
            onAddModel={handleOverviewAddModel}
            onOpenEngine={(engine) =>
              engine === "opencode"
                ? openOpenCodeSection()
                : openEngineAccountSection(engine)
            }
            onOpenEchoMedia={() => {
              window.dispatchEvent(new Event("echo:close-settings"));
              window.location.hash = "#/workspace/agents?tab=plugins&plugin=echo_media";
            }}
          />

          <ConnectedServicesList
            copy={pageCopy}
            models={models}
            loading={loading}
            modelsLoadError={modelsLoadError}
            defaultModelName={defaultModelName || ""}
            onRetry={handleRetryModels}
            onSetDefault={(name) => void handleSetDefault(name)}
            onEdit={(modelId) => {
              setShowAdd(false);
              setEditingModel(modelId);
            }}
            onDelete={handleDelete}
            onAddModel={handleOverviewAddModel}
            onOpenSources={() => setActiveTab("sources")}
          />
        </TabsContent>

        <TabsContent value="sources" className="mt-5 space-y-6">
          <div className="rounded-lg border border-border bg-background/55">
            <div className="border-b border-border px-4 py-3">
              <div className="text-sm font-semibold text-foreground">
                {pageCopy.groupAccounts}
              </div>
            </div>
            <div className="divide-y divide-border">
              <AdvancedDisclosure
                variant="row"
                icon={<CodeBuddyIcon className="size-4" />}
                id="model-settings-codebuddy"
                title="CodeBuddy"
                description={modelSourceCopy(locale).codebuddySettingsDescription}
                badge={
                  <AccountStatusBadge
                    label={
                      accountStatuses.codebuddy === "verified"
                        ? pageCopy.statusVerified
                        : accountStatuses.codebuddy === "ready"
                          ? pageCopy.statusReady
                          : pageCopy.statusNotInstalled
                    }
                    tone={
                      accountStatuses.codebuddy === "loading"
                        ? "loading"
                        : accountStatuses.codebuddy === "not_installed"
                          ? "muted"
                          : "success"
                    }
                  />
                }
                open={codebuddyOpen}
                onOpenChange={setCodebuddyOpen}
              >
                <CodeBuddyConnection />
              </AdvancedDisclosure>

              <AdvancedDisclosure
                variant="row"
                icon={<AntigravityIcon className="size-4" />}
                id="model-settings-antigravity"
                title="Antigravity CLI (agy)"
                description={
                  modelSourceCopy(locale).antigravitySettingsDescription
                }
                badge={
                  <AccountStatusBadge
                    label={
                      accountStatuses.antigravity === "verified"
                        ? pageCopy.statusVerified
                        : accountStatuses.antigravity === "ready"
                          ? pageCopy.statusReady
                          : pageCopy.statusNotInstalled
                    }
                    tone={
                      accountStatuses.antigravity === "loading"
                        ? "loading"
                        : accountStatuses.antigravity === "not_installed"
                          ? "muted"
                          : "success"
                    }
                  />
                }
                open={antigravityOpen}
                onOpenChange={setAntigravityOpen}
              >
                <AntigravityConnection />
              </AdvancedDisclosure>

              <AdvancedDisclosure
                variant="row"
                icon={<DshIcon className="size-4" />}
                id="model-settings-dsh"
                title="DeepSeek Harness (DSH)"
                description={modelSourceCopy(locale).dshSettingsDescription}
                badge={
                  <AccountStatusBadge
                    label={
                      accountStatuses.dsh === "verified"
                        ? pageCopy.statusVerified
                        : accountStatuses.dsh === "ready"
                          ? pageCopy.statusReady
                          : pageCopy.statusNotInstalled
                    }
                    tone={
                      accountStatuses.dsh === "loading"
                        ? "loading"
                        : accountStatuses.dsh === "not_installed"
                          ? "muted"
                          : "success"
                    }
                  />
                }
                open={dshOpen}
                onOpenChange={setDshOpen}
              >
                <DshConnection />
              </AdvancedDisclosure>

              <AdvancedDisclosure
                variant="row"
                icon={<SquareTerminalIcon className="size-4" />}
                id="model-settings-opencode"
                title="OpenCode"
                description={pageCopy.opencodeSubtitle}
                badge={
                  <AccountStatusBadge
                    label={
                      accountStatuses.opencode === "connected"
                        ? pageCopy.statusConnected
                        : pageCopy.statusDisconnected
                    }
                    tone={
                      accountStatuses.opencode === "loading"
                        ? "loading"
                        : accountStatuses.opencode === "connected"
                          ? "success"
                          : "muted"
                    }
                  />
                }
                open={openCodeOpen}
                onOpenChange={setOpenCodeOpen}
              >
                <OpenCodeConnections onConnected={fetchModels} />
              </AdvancedDisclosure>

              <AdvancedDisclosure
                variant="row"
                icon={<UserRoundIcon className="size-4" />}
                id="model-settings-codex"
                title={pageCopy.codexTitle}
                description={pageCopy.codexSubtitle}
                badge={
                  <AccountStatusBadge
                    label={
                      accountStatuses.codex === "signed_in"
                        ? pageCopy.statusSignedIn
                        : pageCopy.statusNotSignedIn
                    }
                    tone={
                      accountStatuses.codex === "loading"
                        ? "loading"
                        : accountStatuses.codex === "signed_in"
                          ? "success"
                          : "muted"
                    }
                  />
                }
                open={codexOpen}
                onOpenChange={setCodexOpen}
              >
                <CoderEngineSettings authorizationOnly />
              </AdvancedDisclosure>
            </div>
          </div>

          <div id="model-settings-local" className="scroll-mt-6">
            <LocalModelsSection onImported={fetchModels}>
              <AdvancedDisclosure
                variant="row"
                title={pageCopy.localToolsTitle}
                description={pageCopy.localToolsSubtitle}
              >
                <ModelCookbook />
              </AdvancedDisclosure>

              <AdvancedDisclosure
                variant="row"
                title={pageCopy.visionTitle}
                description={pageCopy.visionSubtitle}
              >
                <LocalVisionSection />
              </AdvancedDisclosure>
            </LocalModelsSection>
          </div>
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <span
            className={cn(
              "size-2 rounded-full",
              gatewayStatus === "connected"
                ? "bg-success"
                : gatewayStatus === "checking"
                  ? "bg-info"
                  : "bg-destructive",
            )}
          />
          <span>
            {pageCopy.gateway} · {gatewayLabel}
          </span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setCompatDialogOpen(true)}
        >
          {pageCopy.openGatewayAndCompatDiagnostics}
        </Button>
      </div>

      <Dialog open={showAdd} onOpenChange={setShowAdd}>
        <DialogContent
          aria-describedby={undefined}
          className="flex max-h-[85vh] flex-col sm:max-w-xl"
        >
          <DialogHeader>
            <DialogTitle>{pageCopy.addApiModel}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto pr-1">
            <AddModelForm
              embedded
              onCancel={() => setShowAdd(false)}
              onSaved={() => {
                setShowAdd(false);
                void fetchModels();
              }}
            />
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editingModel !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEditingModel(null);
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          className="flex max-h-[85vh] flex-col sm:max-w-xl"
        >
          <DialogHeader>
            <DialogTitle>
              {editingDialogLabel
                ? t.settings.model.editModelTitle(editingDialogLabel)
                : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto pr-1">
            {editingModel ? (
              <EditModelForm
                key={editingModel}
                embedded
                modelName={editingModel}
                onCancel={() => setEditingModel(null)}
                onSaved={() => {
                  setEditingModel(null);
                  void fetchModels();
                }}
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={compatDialogOpen} onOpenChange={setCompatDialogOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{pageCopy.openGatewayAndCompatDiagnostics}</DialogTitle>
            <DialogDescription>
              {pageCopy.compatDialogDescription}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 space-y-6 overflow-y-auto pr-1">
            <GatewayDiagnosticsSection
              gatewayStatus={gatewayStatus}
              copy={pageCopy}
              onReconnect={handleReconnect}
              onDiagnose={handleDiagnose}
            />
            <ConfiguredCompatDiagnosticsCard
              models={models}
              diagnostics={compatDiagnostics}
              copy={pageCopy}
            />
            <BuiltInCompatProfilesCard
              catalog={compatProfileCatalog}
              copy={pageCopy}
            />
          </div>
        </DialogContent>
      </Dialog>

      <DeleteModelDialog
        t={t}
        pageCopy={pageCopy}
        modelToDelete={modelToDelete}
        setModelToDelete={setModelToDelete}
        deletingModel={deletingModel}
        deleteModelConfig={deleteModelConfig}
        deletingCurrentDefault={deletingCurrentDefault}
        deleteReplacement={deleteReplacement}
        doDeleteModel={doDeleteModel}
      />
    </div>
  );
}
