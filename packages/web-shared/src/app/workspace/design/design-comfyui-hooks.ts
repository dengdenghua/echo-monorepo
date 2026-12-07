import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { apiGet, apiPost, untypedApi } from "@/core/api/request";

import { COMFY_WORKFLOWS } from "./design-catalog";

export interface ComfyDependencies {
  detected: boolean;
  path: string | null;
  modelCounts: Record<string, number>;
  totalModels: number;
  customNodes: string[];
  totalCustomNodes: number;
  managed: boolean;
  manager: {
    installed: boolean;
    home: string;
    job: {
      running?: boolean;
      state?: string;
      phase?: string;
      action?: string;
      node_id?: string | null;
      model_group?: string | null;
      error?: string | null;
    };
    runtime?: { version?: string | null; commit?: string | null };
    logTail?: string[];
  };
}

export interface ComfyWorkflowDetail {
  workflow: Record<
    string,
    { class_type?: string; inputs?: Record<string, unknown> }
  >;
}

export interface ComfyWorkflowDiagnostics {
  compatible: boolean;
  fullyChecked: boolean;
  counts: {
    nodes: number;
    nodeTypes: number;
    modelReferences: number;
    errors: number;
    warnings: number;
  };
  issues: Array<{
    kind: string;
    severity: "error" | "warning";
    detail: string;
    nodeId?: string;
    classType?: string;
    value?: string;
  }>;
}

export interface ComfyRegistryNode {
  id: string;
  name: string;
  description: string;
  publisher: string;
  repository: string;
  downloads: number;
  stars: number;
  version: string;
  dependencies: string[];
  deprecated: boolean;
  installed: boolean;
  backups: Array<{ id: string; created_at?: string }>;
}

export interface ComfyLocalModel {
  id: string;
  group: string;
  name: string;
  size_bytes: number;
  modified_at?: string;
}

export interface ComfyModelBackup {
  id: string;
  group: string;
  name: string;
  size_bytes: number;
}

export interface ComfyRemoteWorkflow {
  id: string;
  name: string;
  description: string;
  tags: string[];
  source: "bundled" | "user";
}

export interface ComfyCatalogWorkflow {
  id: string;
  title: string;
  description: string;
  tags: string[];
  availability: "bundled" | "dependency" | "user";
  source?: "bundled" | "user";
}

export interface ComfyRunState {
  workflowId: string;
  promptId: string;
  state: "queued" | "running" | "completed" | "error";
  outputs: Array<{ filename: string; url: string; kind: string }>;
  detail?: string;
}

export function formatModelSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function useComfyUIManager() {
  const { confirm, confirmDialog } = useConfirmDialog();
  const [checking, setChecking] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const [comfyProcess, setComfyProcess] = useState({
    owned: false,
    running: false,
  });
  const [dependencies, setDependencies] = useState<ComfyDependencies | null>(
    null,
  );
  const [environmentOpen, setEnvironmentOpen] = useState(false);
  const [workflowCreateOpen, setWorkflowCreateOpen] = useState(false);
  const workflowCreateMenuRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"market" | "mine">("market");
  const [query, setQuery] = useState("");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(
    null,
  );
  const [selectedWorkflowDetail, setSelectedWorkflowDetail] =
    useState<ComfyWorkflowDetail | null>(null);
  const [selectedWorkflowDiagnostics, setSelectedWorkflowDiagnostics] =
    useState<ComfyWorkflowDiagnostics | null>(null);
  const [nodeQuery, setNodeQuery] = useState("");
  const [nodeLoading, setNodeLoading] = useState(false);
  const [registryNodes, setRegistryNodes] = useState<ComfyRegistryNode[]>([]);
  const [modelUrl, setModelUrl] = useState("");
  const [modelGroup, setModelGroup] = useState("checkpoints");
  const [modelLoading, setModelLoading] = useState(false);
  const [localModels, setLocalModels] = useState<ComfyLocalModel[]>([]);
  const [modelBackups, setModelBackups] = useState<ComfyModelBackup[]>([]);
  const [modelGroups, setModelGroups] = useState<string[]>([
    "checkpoints",
    "diffusion_models",
    "loras",
    "vae",
    "controlnet",
  ]);
  const [remoteWorkflows, setRemoteWorkflows] = useState<ComfyRemoteWorkflow[]>(
    [],
  );
  const [runState, setRunState] = useState<ComfyRunState | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const loadWorkflows = useCallback(async () => {
    try {
      const payload = (await apiGet("/api/design/comfyui/workflows")) as {
        items?: Array<{
          id: string;
          name: string;
          description?: string;
          tags?: string[];
          source: "bundled" | "user";
        }>;
      };
      setRemoteWorkflows(
        (payload.items ?? []).map((item) => ({
          ...item,
          description: item.description ?? "",
          tags: item.tags ?? [],
        })),
      );
    } catch {
      // The static marketplace remains available when the local bridge is down.
    }
  }, []);

  const loadDependencies = useCallback(async () => {
    try {
      const payload = (await apiGet("/api/design/comfyui/dependencies")) as {
        detected?: boolean;
        path?: string | null;
        model_counts?: Record<string, number>;
        total_models?: number;
        custom_nodes?: string[];
        total_custom_nodes?: number;
        managed?: boolean;
        manager?: {
          installed?: boolean;
          home?: string;
          job?: {
            running?: boolean;
            state?: string;
            phase?: string;
            action?: string;
            node_id?: string | null;
            model_group?: string | null;
            error?: string | null;
          };
          runtime?: { version?: string | null; commit?: string | null };
          log_tail?: string[];
        };
      };
      setDependencies({
        detected: payload.detected === true,
        path: payload.path ?? null,
        modelCounts: payload.model_counts ?? {},
        totalModels: payload.total_models ?? 0,
        customNodes: payload.custom_nodes ?? [],
        totalCustomNodes: payload.total_custom_nodes ?? 0,
        managed: payload.managed === true,
        manager: {
          installed: payload.manager?.installed === true,
          home: payload.manager?.home ?? "",
          job: payload.manager?.job ?? {},
          runtime: payload.manager?.runtime,
          logTail: payload.manager?.log_tail ?? [],
        },
      });
    } catch {
      // Dependency inventory is optional and never blocks the workflow market.
    }
  }, []);

  const loadRegistryNodes = useCallback(async (search = "") => {
    setNodeLoading(true);
    try {
      const trimmed = search.trim();
      const payload = (await apiGet(
        "/api/design/comfyui/custom-nodes/registry",
        trimmed ? { query: { query: trimmed } } : undefined,
      )) as { items?: ComfyRegistryNode[] };
      setRegistryNodes(payload.items ?? []);
    } catch {
      toast.error("暂时无法读取 Comfy Registry");
    } finally {
      setNodeLoading(false);
    }
  }, []);

  const loadLocalModels = useCallback(async () => {
    try {
      const payload = (await apiGet("/api/design/comfyui/models")) as {
        items?: ComfyLocalModel[];
        backups?: ComfyModelBackup[];
        groups?: string[];
      };
      setLocalModels(payload.items ?? []);
      setModelBackups(payload.backups ?? []);
      if (payload.groups?.length) setModelGroups(payload.groups);
    } catch {
      // Model inventory remains optional until the managed engine exists.
    }
  }, []);

  useEffect(() => {
    void loadWorkflows();
    void loadDependencies();
  }, [loadDependencies, loadWorkflows]);

  useEffect(() => {
    if (!dependencies?.manager.job.running) return;
    const timer = window.setInterval(() => void loadDependencies(), 1400);
    return () => window.clearInterval(timer);
  }, [dependencies?.manager.job.running, loadDependencies]);

  useEffect(() => {
    if (dependencies?.manager.installed) {
      void loadRegistryNodes();
      void loadLocalModels();
    }
  }, [dependencies?.manager.installed, loadLocalModels, loadRegistryNodes]);

  useEffect(() => {
    if (
      dependencies?.manager.job.state === "completed" &&
      dependencies.manager.job.action?.startsWith("node_")
    ) {
      void loadRegistryNodes();
      void loadDependencies();
    }
  }, [
    dependencies?.manager.job.action,
    dependencies?.manager.job.state,
    loadDependencies,
    loadRegistryNodes,
  ]);

  useEffect(() => {
    if (
      dependencies?.manager.job.state === "completed" &&
      dependencies.manager.job.action === "model_download"
    ) {
      void loadLocalModels();
      void loadDependencies();
    }
  }, [
    dependencies?.manager.job.action,
    dependencies?.manager.job.state,
    loadDependencies,
    loadLocalModels,
  ]);

  const catalogWorkflows = useMemo<ComfyCatalogWorkflow[]>(() => {
    const remoteById = new Map(remoteWorkflows.map((item) => [item.id, item]));
    const market = COMFY_WORKFLOWS.map((item) => {
      const remote = remoteById.get(item.id);
      return {
        ...item,
        description: remote?.description || item.description,
        tags: [...(remote?.tags?.length ? remote.tags : item.tags)],
        availability:
          remote?.source === "user" ? ("user" as const) : item.availability,
        source: remote?.source,
      };
    });
    const known = new Set<string>(market.map((item) => item.id));
    const user = remoteWorkflows
      .filter((item) => item.source === "user" && !known.has(item.id))
      .map((item) => ({
        id: item.id,
        title: item.name,
        description: item.description || "用户导入的 ComfyUI 工作流",
        tags: item.tags,
        availability: "user" as const,
        source: item.source,
      }));
    return [...market, ...user];
  }, [remoteWorkflows]);

  const needle = query.trim().toLowerCase();
  const visibleWorkflows = catalogWorkflows.filter(
    (workflow) =>
      (tab === "market" || workflow.source === "user") &&
      (!needle ||
        `${workflow.title} ${workflow.description} ${workflow.tags.join(" ")}`
          .toLowerCase()
          .includes(needle)),
  );
  const selectedWorkflow = selectedWorkflowId
    ? (catalogWorkflows.find(
        (workflow) => workflow.id === selectedWorkflowId,
      ) ?? null)
    : null;

  useEffect(() => {
    if (!selectedWorkflowId) {
      setSelectedWorkflowDetail(null);
      setSelectedWorkflowDiagnostics(null);
      return;
    }
    const controller = new AbortController();
    void Promise.all([
      apiGet("/api/design/comfyui/workflows/{workflow_id}", {
        path: { workflow_id: selectedWorkflowId },
        signal: controller.signal,
      }) as Promise<{
        workflow?: Record<
          string,
          { class_type?: string; inputs?: Record<string, unknown> }
        >;
      }>,
      (
        apiGet("/api/design/comfyui/workflows/{workflow_id}/diagnostics", {
          path: { workflow_id: selectedWorkflowId },
          signal: controller.signal,
        }) as Promise<ComfyWorkflowDiagnostics>
      ).catch(() => null),
    ])
      .then(([detail, diagnostics]) => {
        setSelectedWorkflowDetail({ workflow: detail.workflow ?? {} });
        setSelectedWorkflowDiagnostics(diagnostics);
      })
      .catch((error: unknown) => {
        if ((error as { name?: string }).name !== "AbortError") {
          setSelectedWorkflowDetail(null);
          setSelectedWorkflowDiagnostics(null);
        }
      });
    return () => controller.abort();
  }, [selectedWorkflowId]);

  const selectedWorkflowNodes = Object.values(
    selectedWorkflowDetail?.workflow ?? {},
  );
  const selectedWorkflowNodeTypes = Array.from(
    new Set(
      selectedWorkflowNodes
        .map((node) => node.class_type?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const selectedWorkflowResources = selectedWorkflowNodes.flatMap((node) =>
    Object.entries(node.inputs ?? {})
      .filter(
        ([key, value]) =>
          typeof value === "string" &&
          /(?:ckpt|checkpoint|vae|lora|control.*net|unet|clip|image|video|audio).*name|^(?:image|video|audio)$/i.test(
            key,
          ),
      )
      .map(([key, value]) => ({
        key,
        value: String(value),
        nodeType: node.class_type || "ComfyUI 节点",
      })),
  );

  const check = async () => {
    setChecking(true);
    try {
      const payload = (await apiGet("/api/design/comfyui/status", {
        signal: AbortSignal.timeout(2800),
      })) as {
        online?: boolean;
        process?: { owned?: boolean; running?: boolean };
      };
      setOnline(payload.online === true);
      setComfyProcess({
        owned: payload.process?.owned === true,
        running: payload.process?.running === true,
      });
    } catch {
      setOnline(false);
    } finally {
      void loadDependencies();
      setChecking(false);
    }
  };

  const controlLocalService = async (action: "start" | "stop") => {
    setChecking(true);
    try {
      const payload = await untypedApi.post<{
        ok?: boolean;
        state?: string;
        process?: { owned?: boolean; running?: boolean };
      }>(`/api/design/comfyui/${action}`, {
        reason: `control local ComfyUI service (${action})`,
      });
      if (!payload.ok) {
        throw new Error(payload.state || `ComfyUI ${action} failed`);
      }
      setComfyProcess({
        owned: payload.process?.owned === true,
        running: payload.process?.running === true,
      });
      if (action === "start") {
        toast.success("ComfyUI 正在启动");
        window.setTimeout(() => void check(), 900);
      } else {
        setOnline(false);
        toast.success("已停止由 ECHO AI 启动的 ComfyUI");
      }
    } catch {
      toast.error(
        action === "start"
          ? "未能启动，请确认本地 ComfyUI 安装完整"
          : "该服务不是由 ECHO AI 启动，无法代为停止",
      );
    } finally {
      setChecking(false);
    }
  };

  const controlManagedComfy = async (
    action: "install" | "update" | "manager/cancel",
  ) => {
    setChecking(true);
    try {
      const payload = await untypedApi.post<{
        ok?: boolean;
        state?: string;
        detail?: string;
      }>(`/api/design/comfyui/${action}`, {
        reason: `control managed ComfyUI (${action})`,
      });
      if (!payload.ok)
        throw new Error(payload.detail || payload.state || "操作失败");
      await loadDependencies();
      if (action === "manager/cancel") {
        toast.success("已取消 ComfyUI 安装任务");
      } else {
        toast.success(
          action === "install"
            ? "开始安装 ComfyUI；不会自动下载模型权重"
            : "开始更新 ComfyUI",
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ComfyUI 操作失败");
    } finally {
      setChecking(false);
    }
  };

  const controlCustomNode = async (
    action: "install" | "update" | "uninstall" | "rollback",
    nodeId: string,
    backupId?: string,
  ) => {
    const warning =
      action === "install"
        ? "该扩展来自 Comfy Registry，安装时可能执行第三方依赖脚本。确认安装？"
        : action === "update"
          ? "更新前会自动备份当前版本；扩展依赖也可能变化。确认更新？"
          : action === "uninstall"
            ? "扩展会移入可恢复区，不会永久删除。确认卸载？"
            : "当前扩展会先备份，再恢复到所选历史版本。确认回滚？";
    const actionLabel = {
      install: "确认安装扩展",
      update: "确认更新扩展",
      uninstall: "确认卸载扩展",
      rollback: "确认回滚扩展",
    }[action];
    if (
      !(await confirm({
        title: actionLabel,
        description: warning,
        destructive: action === "uninstall" || action === "rollback",
      }))
    )
      return;
    setNodeLoading(true);
    try {
      const base = "/api/design/comfyui/custom-nodes";
      let payload: { ok?: boolean; state?: string; detail?: string };
      if (action === "install" || action === "update") {
        payload = await untypedApi.post(`${base}/${action}`, {
          body: { node_id: nodeId },
          reason: `${action} ComfyUI custom node`,
        });
      } else if (action === "uninstall") {
        payload = await untypedApi.delete(
          `${base}/${encodeURIComponent(nodeId)}`,
          { reason: "uninstall ComfyUI custom node" },
        );
      } else {
        payload = await untypedApi.post(
          `${base}/${encodeURIComponent(nodeId)}/rollback`,
          {
            body: { backup_id: backupId },
            reason: "rollback ComfyUI custom node",
          },
        );
      }
      if (!payload.ok)
        throw new Error(payload.detail || payload.state || "扩展操作失败");
      await loadDependencies();
      await loadRegistryNodes(nodeQuery);
      toast.success(
        action === "install"
          ? "扩展开始安装"
          : action === "update"
            ? "扩展开始更新"
            : action === "uninstall"
              ? "扩展已移入可恢复区"
              : "扩展已回滚",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "扩展操作失败");
    } finally {
      setNodeLoading(false);
    }
  };

  const controlModel = async (
    action: "download" | "remove" | "restore",
    payload?: { group?: string; name?: string; backupId?: string },
  ) => {
    const warning =
      action === "download"
        ? `将从公开来源下载模型到 ${modelGroup}。模型通常体积较大，确认开始？`
        : action === "remove"
          ? "模型会移入可恢复区，不会永久删除。确认移除？"
          : "确认恢复该模型？若目标位置已有同名模型，恢复会被拒绝。";
    const actionLabel = {
      download: "确认下载模型",
      remove: "确认移除模型",
      restore: "确认恢复模型",
    }[action];
    if (
      !(await confirm({
        title: actionLabel,
        description: warning,
        destructive: action === "remove",
      }))
    )
      return;
    setModelLoading(true);
    try {
      const body =
        action === "download"
          ? { url: modelUrl.trim(), group: modelGroup }
          : action === "remove"
            ? { group: payload?.group, name: payload?.name }
            : { backup_id: payload?.backupId };
      const result = await untypedApi.post<{
        ok?: boolean;
        state?: string;
        detail?: string;
      }>(`/api/design/comfyui/models/${action}`, {
        body,
        reason: `ComfyUI model action (${action})`,
      });
      if (!result.ok)
        throw new Error(result.detail || result.state || "模型操作失败");
      if (action === "download") {
        setModelUrl("");
        await loadDependencies();
        toast.success("模型下载已开始，可在后台继续");
      } else {
        await loadLocalModels();
        await loadDependencies();
        toast.success(
          action === "remove" ? "模型已移入可恢复区" : "模型已恢复",
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "模型操作失败");
    } finally {
      setModelLoading(false);
    }
  };

  const importWorkflow = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
      const workflow =
        parsed.workflow && typeof parsed.workflow === "object"
          ? (parsed.workflow as Record<string, unknown>)
          : parsed;
      await apiPost("/api/design/comfyui/workflows/import", {
        body: {
          name: file.name.replace(/\.json$/i, ""),
          workflow,
        },
      });
      await loadWorkflows();
      setTab("mine");
      toast.success("ComfyUI 工作流已导入");
    } catch {
      toast.error("工作流 JSON 无法导入，请检查文件格式");
    }
  };

  const runWorkflow = async (workflowId: string) => {
    setRunState({
      workflowId,
      promptId: "",
      state: "queued",
      outputs: [],
    });
    try {
      const payload = (await apiPost("/api/design/comfyui/queue", {
        body: { workflow_id: workflowId },
      })) as {
        prompt_id?: string;
        detail?: string;
      };
      if (!payload.prompt_id)
        throw new Error(payload.detail || "工作流运行失败");
      setRunState({
        workflowId,
        promptId: payload.prompt_id,
        state: "running",
        outputs: [],
      });
    } catch (error) {
      setRunState({
        workflowId,
        promptId: "",
        state: "error",
        outputs: [],
        detail: error instanceof Error ? error.message : "工作流运行失败",
      });
    }
  };

  useEffect(() => {
    if (!runState?.promptId || runState.state !== "running") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const payload = (await apiGet("/api/design/comfyui/history/{prompt_id}", {
          path: { prompt_id: runState.promptId },
        })) as {
          state?: "pending" | "running" | "completed";
          outputs?: Array<{ filename: string; url: string; kind: string }>;
        };
        if (cancelled) return;
        setRunState((current) =>
          current?.promptId === runState.promptId
            ? {
                ...current,
                state: payload.state === "completed" ? "completed" : "running",
                outputs: payload.outputs ?? [],
              }
            : current,
        );
      } catch (error) {
        if (!cancelled)
          setRunState((current) =>
            current?.promptId === runState.promptId
              ? {
                  ...current,
                  state: "error",
                  detail:
                    error instanceof Error ? error.message : "结果查询失败",
                }
              : current,
          );
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [runState?.promptId, runState?.state]);

  useEffect(() => {
    if (!workflowCreateOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !workflowCreateMenuRef.current?.contains(event.target)
      )
        setWorkflowCreateOpen(false);
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setWorkflowCreateOpen(false);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismissWithEscape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismissWithEscape);
    };
  }, [workflowCreateOpen]);

  return {
    confirmDialog,
    checking,
    online,
    comfyProcess,
    dependencies,
    environmentOpen,
    setEnvironmentOpen,
    workflowCreateOpen,
    setWorkflowCreateOpen,
    workflowCreateMenuRef,
    tab,
    setTab,
    query,
    setQuery,
    selectedWorkflowDetail,
    selectedWorkflowDiagnostics,
    selectedWorkflow,
    selectedWorkflowNodes,
    selectedWorkflowNodeTypes,
    selectedWorkflowResources,
    visibleWorkflows,
    setSelectedWorkflowId,
    nodeQuery,
    setNodeQuery,
    nodeLoading,
    registryNodes,
    modelUrl,
    setModelUrl,
    modelGroup,
    setModelGroup,
    modelLoading,
    localModels,
    modelBackups,
    modelGroups,
    runState,
    importRef,
    check,
    controlLocalService,
    controlManagedComfy,
    controlCustomNode,
    controlModel,
    importWorkflow,
    runWorkflow,
    loadRegistryNodes,
  };
}
