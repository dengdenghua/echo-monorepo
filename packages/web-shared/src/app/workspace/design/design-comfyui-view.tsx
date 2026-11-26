"use client";
import {
  ArchiveIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CirclePlayIcon,
  FolderIcon,
  Loader2Icon,
  PlusIcon,
  Redo2Icon,
  SearchIcon,
  Settings2Icon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  Button,
} from "@/components/ui/button";
import {
  Input,
} from "@/components/ui/input";
import {
  cn,
} from "@/lib/utils";
import {
  COMFY_WORKFLOW_COVERS,
} from "./design-types";
import { DesignComfyuiManager } from "./design-comfyui-manager";
import { formatModelSize, useComfyuiState } from "./use-comfyui-state";

export function ComfyUIView({ onInsertToCanvas }: { onInsertToCanvas: (workflowId: string, name: string) => void }) {
  const state = useComfyuiState({ onInsertToCanvas });
  const {
    check,
    checking,
    comfyProcess,
    controlLocalService,
    controlManagedComfy,
    dependencies,
    environmentOpen,
    importRef,
    importWorkflow,
    online,
    query,
    runState,
    runWorkflow,
    selectedWorkflow,
    selectedWorkflowDetail,
    selectedWorkflowDiagnostics,
    selectedWorkflowNodeTypes,
    selectedWorkflowNodes,
    selectedWorkflowResources,
    setEnvironmentOpen,
    setQuery,
    setSelectedWorkflowId,
    setTab,
    setWorkflowCreateOpen,
    tab,
    visibleWorkflows,
    workflowCreateMenuRef,
    workflowCreateOpen,
  } = state;
    return (
    <div className="h-full overflow-y-auto bg-background px-11 py-9">
      <div className="mx-auto max-w-[1120px]">
        <div className="flex items-start">
          <div>
            <h1 className="text-2xl font-semibold">ComfyUI 工作流</h1>
            <p className="mt-1.5 text-xs text-muted-foreground">
              支持本地部署，可手动运行，也可作为画布节点由智能体调用
            </p>
          </div>
        </div>
        <div className="mt-7 flex gap-2">
          <div ref={workflowCreateMenuRef} className="relative">
            <Button
              className="h-9 rounded-[10px] bg-foreground px-4 text-xs text-background"
              aria-haspopup="menu"
              aria-expanded={workflowCreateOpen}
              onClick={() => setWorkflowCreateOpen((value) => !value)}
            >
              <PlusIcon className="mr-1.5 size-3.5" />
              导入/新建工作流
            </Button>
            {workflowCreateOpen ? (
              <div
                role="menu"
                aria-label="导入/新建工作流"
                className="absolute left-0 top-11 z-40 w-44 rounded-[10px] border border-black/[0.08] bg-background p-1 shadow-[0_8px_32px_rgba(0,0,0,.10)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setWorkflowCreateOpen(false);
                    importRef.current?.click();
                  }}
                  className="flex h-9 w-full items-center rounded-lg px-3 text-left text-xs font-medium hover:bg-muted"
                >
                  导入本地工作流
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setWorkflowCreateOpen(false);
                    onUse("blank", "空白 ComfyUI 工作流");
                  }}
                  className="flex h-9 w-full items-center rounded-lg px-3 text-left text-xs font-medium hover:bg-muted"
                >
                  在画布中创建
                </button>
              </div>
            ) : null}
          </div>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importWorkflow(file);
              event.target.value = "";
            }}
          />
          <Button
            variant="outline"
            className="h-9 rounded-[10px] px-4 text-xs"
            onClick={() =>
              toast.info(
                "可从 Comfy Registry 安装节点，也可导入开源 workflow JSON",
              )
            }
          >
            <BookOpenIcon className="mr-1.5 size-4" />
            探索开源
          </Button>
          <Button
            variant="ghost"
            className="ml-auto h-9 rounded-[10px] px-3 text-xs text-muted-foreground"
            onClick={() => setEnvironmentOpen((value) => !value)}
          >
            <span
              className={cn(
                "mr-1.5 size-1.5 rounded-full",
                online === true
                  ? "bg-core"
                  : online === false
                    ? "bg-breach"
                    : "bg-muted-foreground/50",
              )}
            />
            <Settings2Icon className="mr-1.5 size-4" />
            本地环境
            <ChevronDownIcon
              className={cn(
                "ml-1 size-3.5 transition-transform",
                environmentOpen && "rotate-180",
              )}
            />
          </Button>
          {environmentOpen ? (
            <>
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={check}
                disabled={checking}
              >
                {checking ? (
                  <Loader2Icon className="mr-1.5 size-4 animate-spin" />
                ) : (
                  <Redo2Icon className="mr-1.5 size-4" />
                )}
                检测本地服务
              </Button>
              {dependencies?.detected && online !== true ? (
                <Button
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => void controlLocalService("start")}
                  disabled={checking || comfyProcess.running}
                >
                  <CirclePlayIcon className="mr-1.5 size-4" />
                  启动本地服务
                </Button>
              ) : null}
              {dependencies &&
              !dependencies.detected &&
              !dependencies.manager.job.running ? (
                <Button
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => void controlManagedComfy("install")}
                  disabled={checking}
                >
                  <ArchiveIcon className="mr-1.5 size-4" />
                  安装本地引擎
                </Button>
              ) : null}
              {dependencies?.manager.installed &&
              !dependencies.manager.job.running ? (
                <Button
                  variant="ghost"
                  className="rounded-xl text-muted-foreground"
                  onClick={() => void controlManagedComfy("update")}
                  disabled={checking || online === true}
                  title={online === true ? "请先停止本地服务再更新" : undefined}
                >
                  <Redo2Icon className="mr-1.5 size-4" />
                  更新引擎
                </Button>
              ) : null}
              {dependencies?.manager.job.running ? (
                <Button
                  variant="ghost"
                  className="rounded-xl text-muted-foreground"
                  onClick={() => void controlManagedComfy("manager/cancel")}
                  disabled={checking}
                >
                  <XIcon className="mr-1.5 size-4" />
                  取消
                  {dependencies.manager.job.action === "update" ||
                  dependencies.manager.job.action === "node_update"
                    ? "更新"
                    : dependencies.manager.job.action === "model_download"
                      ? "下载"
                      : "安装"}
                </Button>
              ) : null}
              {online === true && comfyProcess.owned ? (
                <Button
                  variant="ghost"
                  className="rounded-xl text-muted-foreground"
                  onClick={() => void controlLocalService("stop")}
                  disabled={checking}
                >
                  <XIcon className="mr-1.5 size-4" />
                  停止服务
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        {environmentOpen && dependencies ? (
          <div className="mt-4 grid grid-cols-[1.35fr_0.65fr_0.65fr] overflow-hidden rounded-2xl border bg-muted/20">
            <div className="min-w-0 px-4 py-3.5">
              <div className="flex items-center gap-2 text-xs font-medium">
                <FolderIcon className="size-3.5 text-muted-foreground" />
                本地创作环境
              </div>
              <p
                className="mt-1.5 truncate text-xs text-muted-foreground"
                title={dependencies.path ?? undefined}
              >
                {dependencies.detected
                  ? dependencies.path
                  : "尚未找到 ComfyUI 目录，工作流市场仍可浏览"}
              </p>
            </div>
            <div className="border-l px-4 py-3.5">
              <div className="text-lg font-semibold tabular-nums">
                {dependencies.totalModels}
              </div>
              <div className="mt-0.5 text-micro text-muted-foreground">
                本地模型
              </div>
            </div>
            <div className="border-l px-4 py-3.5">
              <div className="text-lg font-semibold tabular-nums">
                {dependencies.totalCustomNodes}
              </div>
              <div className="mt-0.5 text-micro text-muted-foreground">
                节点扩展
              </div>
            </div>
          </div>
        ) : null}
        {environmentOpen &&
          (dependencies?.manager.job.running ||
          dependencies?.manager.job.state === "failed" ? (
            <div
              className={cn(
                "mt-3 rounded-xl border px-4 py-3 text-xs",
                dependencies.manager.job.state === "failed"
                  ? "border-breach/30 bg-breach/10 text-breach"
                  : "border-signal/30 bg-signal/10 text-signal",
              )}
            >
              <div className="flex items-center gap-2 font-medium">
                {dependencies.manager.job.running ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : null}
                {dependencies.manager.job.state === "failed"
                  ? "ComfyUI 安装未完成"
                  : dependencies.manager.job.phase === "creating_runtime"
                    ? "正在创建隔离运行环境"
                    : dependencies.manager.job.phase === "installing_cli"
                      ? "正在安装官方管理工具"
                      : dependencies.manager.job.action === "update"
                        ? "正在更新 ComfyUI"
                        : dependencies.manager.job.action === "node_update"
                          ? `正在更新扩展 ${dependencies.manager.job.node_id || ""}`
                          : dependencies.manager.job.action === "node_install"
                            ? `正在安装扩展 ${dependencies.manager.job.node_id || ""}`
                            : dependencies.manager.job.action ===
                                "model_download"
                              ? `正在下载模型到 ${dependencies.manager.job.model_group || "models"}`
                              : "正在下载并安装 ComfyUI"}
              </div>
              <p className="mt-1 opacity-80">
                {dependencies.manager.job.error ||
                  "可以离开此页面，安装任务会在后台继续；模型权重仍由你自行选择。"}
              </p>
            </div>
          ) : null)}
        <DesignComfyuiManager state={state} />
        {runState ? (
          <div
            className={cn(
              "mt-4 rounded-xl border px-4 py-3 text-xs",
              runState.state === "error"
                ? "border-breach/30 bg-breach/10 text-breach"
                : runState.state === "completed"
                  ? "border-core/30 bg-core/10 text-core"
                  : "border-signal/30 bg-signal/10 text-signal",
            )}
          >
            <div className="flex items-center gap-2 font-medium">
              {runState.state === "queued" || runState.state === "running" ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : runState.state === "completed" ? (
                <CheckIcon className="size-3.5" />
              ) : (
                <XIcon className="size-3.5" />
              )}
              {runState.state === "queued"
                ? "正在提交工作流"
                : runState.state === "running"
                  ? "ComfyUI 正在生成"
                  : runState.state === "completed"
                    ? `生成完成 · ${runState.outputs.length} 个输出`
                    : `运行失败 · ${runState.detail || "请检查本地服务和模型"}`}
            </div>
            {runState.outputs.length ? (
              <div className="mt-3 flex gap-2 overflow-x-auto">
                {runState.outputs.map((output) => (
                  <a
                    key={`${output.kind}:${output.filename}`}
                    href={output.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block shrink-0 overflow-hidden rounded-lg border bg-background"
                  >
                    {output.kind === "images" ? (
                      <img
                        src={output.url}
                        alt={output.filename}
                        className="h-24 w-32 object-cover"
                      />
                    ) : (
                      <span className="block max-w-40 truncate px-3 py-2">
                        {output.filename}
                      </span>
                    )}
                  </a>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="mt-8 flex items-center border-t border-border-subtle pt-3">
          <button
            onClick={() => setTab("market")}
            className={cn(
              "relative h-9 px-0 text-[12px] font-medium",
              tab === "market"
                ? "text-foreground after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-foreground"
                : "text-muted-foreground",
            )}
          >
            精选工作流
          </button>
          <button
            onClick={() => setTab("mine")}
            className={cn(
              "relative ml-7 h-9 px-0 text-[12px] font-medium",
              tab === "mine"
                ? "text-foreground after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-foreground"
                : "text-muted-foreground",
            )}
          >
            我的工作流
          </button>
          <span className="flex-1" />
          <div className="relative w-60">
            <SearchIcon className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-9 rounded-[10px] pl-9 text-xs"
              placeholder="搜索工作流"
            />
          </div>
          {selectedWorkflow ? (
            <Button
              variant="ghost"
              size="icon"
              className="ml-2 size-9 rounded-xl bg-foreground text-background hover:bg-foreground/85 hover:text-background"
              onClick={() => setSelectedWorkflowId(null)}
              aria-label="退出详情"
            >
              <XIcon className="size-4" />
            </Button>
          ) : null}
        </div>
        {selectedWorkflow ? (
          <div className="mt-6 grid min-h-[520px] grid-cols-1 md:grid-cols-[minmax(0,1fr)_240px] gap-8">
            <section className="min-w-0">
              <h2 className="text-[20px] font-semibold leading-7">
                {selectedWorkflow.title}
              </h2>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {selectedWorkflow.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-muted px-2 py-1 text-micro text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </div>
              <p className="mt-7 max-w-2xl whitespace-pre-line text-[12px] leading-6 text-muted-foreground">
                {selectedWorkflow.description}
                {"\n"}
                {selectedWorkflow.availability === "dependency"
                  ? "这是能力目录，需要先安装页面列出的模型或扩展，ECHO AI 不会静默下载大模型。"
                  : "工作流可在本机手动运行，也可加入画布交给智能体调用。模型和输入文件始终由你选择。"}
              </p>
              <Button
                className="mt-7 h-11 w-full max-w-xl rounded-xl"
                disabled={selectedWorkflow.availability === "dependency"}
                onClick={() =>
                  onUse(selectedWorkflow.id, selectedWorkflow.title)
                }
              >
                {selectedWorkflow.availability === "dependency"
                  ? "缺少本地依赖"
                  : "加入画布"}
              </Button>
              <div className="mt-7 max-w-xl rounded-2xl border border-border-default p-4">
                <div className="flex items-center gap-2">
                  <h3 className="text-[12px] font-semibold">资源文件</h3>
                  {selectedWorkflowDetail ? (
                    <span className="text-micro text-muted-foreground">
                      {selectedWorkflowNodes.length} 个节点 ·{" "}
                      {selectedWorkflowResources.length + 1} 个文件/输入
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-micro text-muted-foreground">
                  工作流文件以及运行时需要由用户选择的本地资源
                </p>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center gap-2 rounded-lg bg-muted/45 px-3 py-2">
                    <WorkflowIcon className="size-3.5" />
                    <span className="min-w-0 flex-1 truncate">
                      {selectedWorkflow.id}.json
                    </span>
                    <span className="text-muted-foreground">工作流</span>
                  </div>
                  {selectedWorkflowResources.length ? (
                    selectedWorkflowResources.map((resource) => (
                      <div
                        key={`${resource.nodeType}:${resource.key}:${resource.value}`}
                        className="flex items-center gap-2 rounded-lg bg-muted/45 px-3 py-2"
                      >
                        <ArchiveIcon className="size-3.5" />
                        <span className="min-w-0 flex-1 truncate">
                          {resource.value}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {resource.key}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg bg-muted/45 px-3 py-2">
                      <ArchiveIcon className="size-3.5" />
                      <span className="min-w-0 flex-1 truncate">
                        {selectedWorkflow.availability === "dependency"
                          ? selectedWorkflow.tags.join(" · ")
                          : "未声明额外模型文件"}
                      </span>
                      <span className="text-muted-foreground">本地资源</span>
                    </div>
                  )}
                </div>
                {selectedWorkflowNodeTypes.length ? (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {selectedWorkflowNodeTypes.map((nodeType) => (
                      <span
                        key={nodeType}
                        className="rounded bg-muted px-1.5 py-1 text-micro text-muted-foreground"
                      >
                        {nodeType}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              {selectedWorkflowDiagnostics ? (
                <div
                  className={cn(
                    "mt-4 max-w-xl rounded-2xl border p-4",
                    selectedWorkflowDiagnostics.compatible
                      ? "border-core/30 bg-core/[0.06]"
                      : selectedWorkflowDiagnostics.counts.errors
                        ? "border-breach/30 bg-breach/[0.06]"
                        : "border-warning/30 bg-warning/[0.06]",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <h3 className="text-[12px] font-semibold">兼容性诊断</h3>
                    <span className="text-micro text-muted-foreground">
                      {selectedWorkflowDiagnostics.compatible &&
                      selectedWorkflowDiagnostics.fullyChecked
                        ? "本机可运行"
                        : selectedWorkflowDiagnostics.fullyChecked
                          ? `${selectedWorkflowDiagnostics.counts.errors} 个错误 · ${selectedWorkflowDiagnostics.counts.warnings} 个警告`
                          : "检查未完成"}
                    </span>
                  </div>
                  <p className="mt-1 text-micro leading-4 text-muted-foreground">
                    {selectedWorkflowDiagnostics.fullyChecked
                      ? "已核对节点类型、输入与本地模型文件。"
                      : "尚未完成本机依赖检查，请先连接 ComfyUI 后重新检测。"}{" "}
                    不会自动安装或下载。
                  </p>
                  {selectedWorkflowDiagnostics.issues.length ? (
                    <div className="mt-3 space-y-1.5">
                      {selectedWorkflowDiagnostics.issues
                        .slice(0, 8)
                        .map((issue, index) => (
                          <div
                            key={`${issue.kind}:${issue.nodeId ?? "global"}:${index}`}
                            className="flex gap-2 rounded-lg bg-background/75 px-2.5 py-2 text-micro"
                          >
                            <span
                              className={cn(
                                "mt-1 size-1.5 shrink-0 rounded-full",
                                issue.severity === "error"
                                  ? "bg-breach"
                                  : "bg-warning",
                              )}
                            />
                            <span className="min-w-0 flex-1">
                              {issue.detail}
                            </span>
                          </div>
                        ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="mt-5 max-w-xl">
                <h3 className="text-[12px] font-semibold">来源与许可</h3>
                <div className="mt-2 rounded-xl border border-border-default px-3 py-2.5 text-xs">
                  <div className="font-medium">ECHO 原创工作流模板</div>
                  <div className="mt-0.5 text-muted-foreground">
                    Apache-2.0 · 兼容 ComfyUI 工作流格式
                  </div>
                </div>
              </div>
            </section>
            <aside className="space-y-2">
              {visibleWorkflows.map((workflow) => (
                <button
                  key={workflow.id}
                  onClick={() => setSelectedWorkflowId(workflow.id)}
                  className={cn(
                    "w-full rounded-xl border p-3 text-left transition hover:bg-muted/50",
                    workflow.id === selectedWorkflow.id
                      ? "border-core/40 bg-core/5"
                      : "border-border-subtle",
                  )}
                >
                  <div className="truncate text-xs font-semibold">
                    {workflow.title}
                  </div>
                  <p className="mt-1 line-clamp-2 text-micro leading-4 text-muted-foreground">
                    {workflow.description}
                  </p>
                </button>
              ))}
            </aside>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-5 md:grid-cols-4">
            {visibleWorkflows.map((workflow, index) => (
              <div
                key={workflow.id}
                className={cn(
                  "group overflow-hidden rounded-[12px] border border-border-subtle bg-background text-left transition",
                  workflow.availability !== "dependency"
                    ? "hover:-translate-y-0.5 hover:shadow-lg"
                    : "opacity-75 hover:border-warning/40",
                )}
              >
                <button
                  type="button"
                  onClick={() => setSelectedWorkflowId(workflow.id)}
                  className="block w-full text-left"
                >
                  <div
                    data-echo-theme="graphite"
                    className="relative h-28 overflow-hidden bg-card"
                  >
                    <div className="absolute inset-0 bg-[linear-gradient(115deg,transparent_20%,rgba(255,255,255,.22)_21%,transparent_22%,transparent_48%,rgba(255,255,255,.12)_49%,transparent_50%)] opacity-70" />
                    <img
                      src={
                        COMFY_WORKFLOW_COVERS[
                          index % COMFY_WORKFLOW_COVERS.length
                        ]
                      }
                      alt=""
                      className="absolute inset-0 size-full object-cover opacity-90 transition duration-300 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-r from-black/45 via-black/10 to-transparent" />
                    <div className="absolute left-4 top-4 text-white drop-shadow-sm">
                      <div className="text-micro font-semibold tracking-[0.22em] text-white/70">
                        ECHO FLOW
                      </div>
                      <div className="mt-1.5 max-w-36 text-[15px] font-semibold leading-[18px]">
                        {workflow.title}
                      </div>
                    </div>
                    <span className="absolute bottom-3 left-4 rounded-full border border-white/25 bg-black/20 px-2 py-1 text-micro font-medium text-white/85 backdrop-blur-sm">
                      {workflow.tags[0] || "WORKFLOW"}
                    </span>
                    <WorkflowIcon className="absolute bottom-3 right-3 size-8 text-white/65 transition-transform group-hover:scale-110" />
                    <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/40 opacity-0 backdrop-blur-[1px] transition-opacity group-hover:opacity-100">
                      <span
                        className={cn(
                          "rounded-lg px-3 py-1.5 text-micro font-medium",
                          workflow.availability === "dependency"
                            ? "bg-white/85 text-black/55"
                            : "bg-white text-black",
                        )}
                      >
                        {workflow.availability === "dependency"
                          ? "查看依赖"
                          : "查看详情"}
                      </span>
                    </span>
                  </div>
                  <div className="p-3 pb-2">
                    <div className="flex items-center gap-2 text-[12px] font-semibold">
                      <span className="min-w-0 flex-1 truncate">
                        {workflow.title}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-0.5 text-micro font-medium",
                          workflow.availability !== "dependency"
                            ? "bg-core/10 text-core"
                            : "bg-warning/10 text-warning",
                        )}
                      >
                        {workflow.availability === "bundled"
                          ? "已内置"
                          : workflow.availability === "user"
                            ? "已导入"
                            : "需依赖"}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-4 text-muted-foreground">
                      {workflow.description}
                    </p>
                    <div className="mt-2 flex items-center text-micro text-muted-foreground">
                      <span className="rounded bg-muted px-1.5 py-0.5">
                        {workflow.source === "user" ? "用户导入" : "ECHO 原创"}
                      </span>
                      <span className="ml-auto">{workflow.tags[0]}</span>
                    </div>
                  </div>
                </button>
                <div className="flex gap-1 border-t border-border-subtle px-3 py-2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 flex-1 rounded-lg text-micro"
                    disabled={workflow.availability === "dependency"}
                    onClick={() => onUse(workflow.id, workflow.title)}
                  >
                    加入画布
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 flex-1 rounded-lg text-micro"
                    disabled={
                      workflow.availability === "dependency" ||
                      (runState?.workflowId === workflow.id &&
                        ["queued", "running"].includes(runState.state))
                    }
                    onClick={() => void runWorkflow(workflow.id)}
                  >
                    直接运行
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {online === false ? (
          <div className="mt-6 rounded-xl border border-border/60 bg-muted/40 p-4 text-xs">
            <div className="font-semibold">没有发现 ComfyUI</div>
            <p className="mt-1 leading-5 text-muted-foreground">
              启动本机 ComfyUI 并监听 127.0.0.1:8188 后再检测。ECHO AI
              只连接你的本地服务，不会自动下载数十 GB 的模型。
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
