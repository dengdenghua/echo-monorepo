import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { apiGet, apiPost, untypedApi } from "@/core/api/request";
import {
  isArrayOf,
  isNumber,
  isObjectLike,
  isRecord,
  isString,
  isStringArray,
  objectOf,
  optional,
} from "@/core/utils/guards";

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

const isComfyLocalModel = objectOf({
  id: isString,
  group: isString,
  name: isString,
  size_bytes: isNumber,
  modified_at: optional(isString),
});

const isComfyModelBackup = objectOf({
  id: isString,
  group: isString,
  name: isString,
  size_bytes: isNumber,
});

const isComfyOutputItem = objectOf({
  filename: isString,
  url: isString,
  kind: isString,
});

function parseNumberRecord(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const result: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "number") result[key] = entry;
  }
  return result;
}

function parseRemoteWorkflows(payload: unknown): ComfyRemoteWorkflow[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) return [];
  const items: ComfyRemoteWorkflow[] = [];
  for (const item of payload.items) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== "string" || typeof item.name !== "string") continue;
    if (item.source !== "bundled" && item.source !== "user") continue;
    items.push({
      id: item.id,
      name: item.name,
      description: typeof item.description === "string" ? item.description : "",
      tags: isStringArray(item.tags) ? item.tags : [],
      source: item.source,
    });
  }
  return items;
}

function parseDependencies(payload: unknown): ComfyDependencies {
  const raw = isRecord(payload) ? payload : {};
  const manager = isRecord(raw.manager) ? raw.manager : {};
  const job = isRecord(manager.job) ? manager.job : {};
  const runtime = isRecord(manager.runtime) ? manager.runtime : undefined;
  return {
    detected: raw.detected === true,
    path: typeof raw.path === "string" ? raw.path : null,
    modelCounts: parseNumberRecord(raw.model_counts),
    totalModels: typeof raw.total_models === "number" ? raw.total_models : 0,
    customNodes: isStringArray(raw.custom_nodes) ? raw.custom_nodes : [],
    totalCustomNodes:
      typeof raw.total_custom_nodes === "number" ? raw.total_custom_nodes : 0,
    managed: raw.managed === true,
    manager: {
      installed: manager.installed === true,
      home: typeof manager.home === "string" ? manager.home : "",
      job: {
        ...(typeof job.running === "boolean" ? { running: job.running } : {}),
        ...(typeof job.state === "string" ? { state: job.state } : {}),
        ...(typeof job.phase === "string" ? { phase: job.phase } : {}),
        ...(typeof job.action === "string" ? { action: job.action } : {}),
        ...(typeof job.node_id === "string" || job.node_id === null
          ? { node_id: job.node_id }
          : {}),
        ...(typeof job.model_group === "string" || job.model_group === null
          ? { model_group: job.model_group }
          : {}),
        ...(typeof job.error === "string" || job.error === null
          ? { error: job.error }
          : {}),
      },
      runtime: runtime
        ? {
            ...(typeof runtime.version === "string" || runtime.version === null
              ? { version: runtime.version }
              : {}),
            ...(typeof runtime.commit === "string" || runtime.commit === null
              ? { commit: runtime.commit }
              : {}),
          }
        : undefined,
      logTail: isStringArray(manager.log_tail) ? manager.log_tail : [],
    },
  };
}

function parseRegistryNodes(payload: unknown): ComfyRegistryNode[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) return [];
  const items: ComfyRegistryNode[] = [];
  for (const item of payload.items) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== "string" || typeof item.name !== "string") continue;
    const backups: ComfyRegistryNode["backups"] = [];
    if (Array.isArray(item.backups)) {
      for (const backup of item.backups) {
        if (!isRecord(backup) || typeof backup.id !== "string") continue;
        backups.push({
          id: backup.id,
          ...(typeof backup.created_at === "string"
            ? { created_at: backup.created_at }
            : {}),
        });
      }
    }
    items.push({
      id: item.id,
      name: item.name,
      description: typeof item.description === "string" ? item.description : "",
      publisher: typeof item.publisher === "string" ? item.publisher : "",
      repository: typeof item.repository === "string" ? item.repository : "",
      downloads: typeof item.downloads === "number" ? item.downloads : 0,
      stars: typeof item.stars === "number" ? item.stars : 0,
      version: typeof item.version === "string" ? item.version : "",
      dependencies: isStringArray(item.dependencies) ? item.dependencies : [],
      deprecated: item.deprecated === true,
      installed: item.installed === true,
      backups,
    });
  }
  return items;
}

function parseWorkflowDetail(payload: unknown): ComfyWorkflowDetail {
  const rawWorkflow =
    isRecord(payload) && isRecord(payload.workflow) ? payload.workflow : {};
  const workflow: ComfyWorkflowDetail["workflow"] = {};
  for (const [nodeId, nodeVal] of Object.entries(rawWorkflow)) {
    if (!isRecord(nodeVal)) continue;
    workflow[nodeId] = {
      ...(typeof nodeVal.class_type === "string"
        ? { class_type: nodeVal.class_type }
        : {}),
      ...(isRecord(nodeVal.inputs) ? { inputs: nodeVal.inputs } : {}),
    };
  }
  return { workflow };
}

function parseWorkflowDiagnostics(
  payload: unknown,
): ComfyWorkflowDiagnostics | null {
  if (!isRecord(payload)) return null;
  const counts = isRecord(payload.counts) ? payload.counts : {};
  const issues: ComfyWorkflowDiagnostics["issues"] = [];
  if (Array.isArray(payload.issues)) {
    for (const issue of payload.issues) {
      if (!isRecord(issue)) continue;
      if (
        typeof issue.kind !== "string" ||
        typeof issue.detail !== "string" ||
        (issue.severity !== "error" && issue.severity !== "warning")
      ) {
        continue;
      }
      issues.push({
        kind: issue.kind,
        severity: issue.severity,
        detail: issue.detail,
        ...(typeof issue.nodeId === "string" ? { nodeId: issue.nodeId } : {}),
        ...(typeof issue.classType === "string"
          ? { classType: issue.classType }
          : {}),
        ...(typeof issue.value === "string" ? { value: issue.value } : {}),
      });
    }
  }
  return {
    compatible: payload.compatible === true,
    fullyChecked: payload.fullyChecked === true,
    counts: {
      nodes: typeof counts.nodes === "number" ? counts.nodes : 0,
      nodeTypes: typeof counts.nodeTypes === "number" ? counts.nodeTypes : 0,
      modelReferences:
        typeof counts.modelReferences === "number" ? counts.modelReferences : 0,
      errors: typeof counts.errors === "number" ? counts.errors : 0,
      warnings: typeof counts.warnings === "number" ? counts.warnings : 0,
    },
    issues,
  };
}

function isAbortError(error: unknown): boolean {
  return (error instanceof Error || isRecord(error)) && error.name === "AbortError";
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
      const payload = await apiGet("/api/design/comfyui/workflows");
      setRemoteWorkflows(parseRemoteWorkflows(payload));
    } catch {
      // The static marketplace remains available when the local bridge is down.
    }
  }, []);

  const loadDependencies = useCallback(async () => {
    try {
      const payload = await apiGet("/api/design/comfyui/dependencies");
      setDependencies(parseDependencies(payload));
    } catch {
      // Dependency inventory is optional and never blocks the workflow market.
    }
  }, []);

  const loadRegistryNodes = useCallback(async (search = "") => {
    setNodeLoading(true);
    try {
      const trimmed = search.trim();
      const payload = await apiGet(
        "/api/design/comfyui/custom-nodes/registry",
        trimmed ? { query: { query: trimmed } } : undefined,
      );
      setRegistryNodes(parseRegistryNodes(payload));
    } catch {
      toast.error("暂时无法读取 Comfy Registry");
    } finally {
      setNodeLoading(false);
    }
  }, []);

  const loadLocalModels = useCallback(async () => {
    try {
      const payload = await apiGet("/api/design/comfyui/models");
      if (!isRecord(payload)) return;
      setLocalModels(
        isArrayOf(payload.items, isComfyLocalModel) ? payload.items : [],
      );
      setModelBackups(
        isArrayOf(payload.backups, isComfyModelBackup) ? payload.backups : [],
      );
      if (isStringArray(payload.groups) && payload.groups.length > 0) {
        setModelGroups(payload.groups);
      }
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
      }),
      apiGet("/api/design/comfyui/workflows/{workflow_id}/diagnostics", {
        path: { workflow_id: selectedWorkflowId },
        signal: controller.signal,
      }).catch(() => null),
    ])
      .then(([detail, diagnostics]) => {
        setSelectedWorkflowDetail(parseWorkflowDetail(detail));
        setSelectedWorkflowDiagnostics(parseWorkflowDiagnostics(diagnostics));
      })
      .catch((error: unknown) => {
        if (!isAbortError(error)) {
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
      const payload = await apiGet("/api/design/comfyui/status", {
        signal: AbortSignal.timeout(2800),
      });
      const raw = isRecord(payload) ? payload : undefined;
      const proc = isRecord(raw?.process) ? raw.process : undefined;
      setOnline(raw?.online === true);
      setComfyProcess({
        owned: proc?.owned === true,
        running: proc?.running === true,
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
      const parsed: unknown = JSON.parse(await file.text());
      if (!isObjectLike(parsed)) {
        throw new Error("Invalid workflow JSON");
      }
      const workflow = isObjectLike(parsed.workflow)
        ? parsed.workflow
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
      const payload = await apiPost("/api/design/comfyui/queue", {
        body: { workflow_id: workflowId },
      });
      const raw = isRecord(payload) ? payload : undefined;
      const promptId = typeof raw?.prompt_id === "string" ? raw.prompt_id : "";
      const detail = typeof raw?.detail === "string" ? raw.detail : undefined;
      if (!promptId) throw new Error(detail || "工作流运行失败");
      setRunState({
        workflowId,
        promptId,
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
        const payload = await apiGet("/api/design/comfyui/history/{prompt_id}", {
          path: { prompt_id: runState.promptId },
        });
        if (cancelled) return;
        const raw = isRecord(payload) ? payload : undefined;
        const outputs = isArrayOf(raw?.outputs, isComfyOutputItem)
          ? raw.outputs
          : [];
        setRunState((current) =>
          current?.promptId === runState.promptId
            ? {
                ...current,
                state: raw?.state === "completed" ? "completed" : "running",
                outputs,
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
