import {
  ArchiveIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CirclePlayIcon,
  FolderIcon,
  Loader2Icon,
  PlusIcon,
  PuzzleIcon,
  Redo2Icon,
  SearchIcon,
  Settings2Icon,
  StarIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { formatModelSize, useComfyUIManager } from "./design-comfyui-hooks";
import { ComfyWorkflowBrowser } from "./design-comfyui-workflows";

export function ComfyUIView({
  onUse,
}: {
  onUse: (id: string, title: string) => void;
}) {
  const {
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
  } = useComfyUIManager();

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
        {environmentOpen && dependencies?.manager.installed ? (
          <section className="mt-5 rounded-2xl border border-border-default bg-background p-4">
            <div className="flex items-start gap-3">
              <div>
                <h2 className="text-[13px] font-semibold">模型中心</h2>
                <p className="mt-0.5 text-micro text-muted-foreground">
                  仅支持 Hugging Face / Civitai 公开链接 · 每个模型单独授权
                </p>
              </div>
              <span className="flex-1" />
              <span className="rounded-md bg-muted px-2 py-1 text-micro text-muted-foreground">
                {localModels.length} 个模型 ·{" "}
                {formatModelSize(
                  localModels.reduce((sum, model) => sum + model.size_bytes, 0),
                )}
              </span>
            </div>
            <form
              className="mt-3 grid grid-cols-[minmax(0,1fr)_150px_auto] gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (modelUrl.trim()) void controlModel("download");
              }}
            >
              <Input
                value={modelUrl}
                onChange={(event) => setModelUrl(event.target.value)}
                placeholder="粘贴 Hugging Face 文件链接或 Civitai 模型链接"
                className="h-9 rounded-lg text-xs"
              />
              <select
                value={modelGroup}
                onChange={(event) => setModelGroup(event.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-2 text-xs outline-none"
                aria-label="模型目录"
              >
                {modelGroups.map((group) => (
                  <option key={group} value={group}>
                    {group}
                  </option>
                ))}
              </select>
              <Button
                type="submit"
                className="h-9 rounded-lg px-3 text-xs"
                disabled={
                  modelLoading ||
                  !modelUrl.trim() ||
                  online === true ||
                  dependencies.manager.job.running
                }
              >
                {modelLoading ? (
                  <Loader2Icon className="mr-1 size-3.5 animate-spin" />
                ) : (
                  <ArchiveIcon className="mr-1 size-3.5" />
                )}
                下载模型
              </Button>
            </form>
            <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
              {localModels.map((model) => (
                <div
                  key={model.id}
                  className="flex min-w-0 items-center gap-2 rounded-xl border border-border-subtle bg-muted/15 px-3 py-2.5"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                    <ArchiveIcon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">
                      {model.name}
                    </div>
                    <div className="mt-0.5 text-micro text-muted-foreground">
                      {model.group} · {formatModelSize(model.size_bytes)}
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      void controlModel("remove", {
                        group: model.group,
                        name: model.name,
                      })
                    }
                    disabled={modelLoading || online === true}
                    className="rounded px-2 py-1 text-micro text-breach hover:bg-breach/10 disabled:opacity-40"
                  >
                    移除
                  </button>
                </div>
              ))}
            </div>
            {modelBackups.length > 0 ? (
              <div className="mt-3 border-t border-border-subtle pt-3">
                <div className="mb-2 text-micro font-medium text-muted-foreground">
                  可恢复模型
                </div>
                <div className="flex flex-wrap gap-2">
                  {modelBackups.map((backup) => (
                    <button
                      key={backup.id}
                      onClick={() =>
                        void controlModel("restore", { backupId: backup.id })
                      }
                      disabled={modelLoading || online === true}
                      className="rounded-lg border px-2.5 py-1.5 text-micro hover:bg-muted disabled:opacity-40"
                    >
                      恢复 {backup.name} · {formatModelSize(backup.size_bytes)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}
        {environmentOpen && dependencies?.manager.installed ? (
          <section className="mt-5 rounded-2xl border border-border-default bg-background p-4">
            <div className="flex items-center gap-3">
              <div>
                <h2 className="text-[13px] font-semibold">节点扩展</h2>
                <p className="mt-0.5 text-micro text-muted-foreground">
                  来自官方 Comfy Registry · 修改前需停止本地服务
                </p>
              </div>
              <span className="flex-1" />
              <form
                className="flex w-72 gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void loadRegistryNodes(nodeQuery);
                }}
              >
                <Input
                  value={nodeQuery}
                  onChange={(event) => setNodeQuery(event.target.value)}
                  placeholder="输入 Registry ID 精确搜索"
                  className="h-8 rounded-lg text-xs"
                />
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-lg px-2.5"
                  disabled={nodeLoading}
                >
                  {nodeLoading ? (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  ) : (
                    <SearchIcon className="size-3.5" />
                  )}
                </Button>
              </form>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
              {registryNodes.map((node) => (
                <article
                  key={node.id}
                  className="rounded-xl border border-border-subtle bg-muted/15 p-3"
                >
                  <div className="flex items-start gap-2">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
                      <PuzzleIcon className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold">
                          {node.name}
                        </span>
                        {node.installed ? (
                          <span className="shrink-0 rounded bg-core/10 px-1 py-0.5 text-micro text-core">
                            已安装
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate text-micro text-muted-foreground">
                        {node.id} · v{node.version || "latest"}
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 line-clamp-2 min-h-7 text-micro leading-3.5 text-muted-foreground">
                    {node.description || "ComfyUI 节点扩展"}
                  </p>
                  <div className="mt-2 flex items-center gap-1.5 text-micro text-muted-foreground">
                    <span>{node.downloads.toLocaleString()} 下载</span>
                    <span className="inline-flex items-center gap-0.5">
                      <StarIcon className="size-3" />
                      {node.stars.toLocaleString()}
                    </span>
                    <span className="flex-1" />
                    {node.installed ? (
                      <>
                        {node.backups.length > 0 ? (
                          <button
                            onClick={() =>
                              void controlCustomNode(
                                "rollback",
                                node.id,
                                node.backups[0]?.id,
                              )
                            }
                            disabled={nodeLoading || online === true}
                            className="rounded px-1.5 py-1 hover:bg-muted disabled:opacity-40"
                          >
                            回滚
                          </button>
                        ) : null}
                        <button
                          onClick={() =>
                            void controlCustomNode("update", node.id)
                          }
                          disabled={nodeLoading || online === true}
                          className="rounded px-1.5 py-1 hover:bg-muted disabled:opacity-40"
                        >
                          更新
                        </button>
                        <button
                          onClick={() =>
                            void controlCustomNode("uninstall", node.id)
                          }
                          disabled={nodeLoading || online === true}
                          className="rounded px-1.5 py-1 text-breach hover:bg-breach/10 disabled:opacity-40"
                        >
                          卸载
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() =>
                          void controlCustomNode("install", node.id)
                        }
                        disabled={nodeLoading || online === true}
                        className="rounded-md bg-foreground px-2 py-1 text-background disabled:opacity-40"
                      >
                        安装
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : null}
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
        <ComfyWorkflowBrowser
          tab={tab}
          onTabChange={setTab}
          query={query}
          onQueryChange={setQuery}
          visibleWorkflows={visibleWorkflows}
          selectedWorkflow={selectedWorkflow}
          selectedWorkflowDetail={selectedWorkflowDetail}
          selectedWorkflowDiagnostics={selectedWorkflowDiagnostics}
          selectedWorkflowNodes={selectedWorkflowNodes}
          selectedWorkflowNodeTypes={selectedWorkflowNodeTypes}
          selectedWorkflowResources={selectedWorkflowResources}
          runState={runState}
          onSelectWorkflow={setSelectedWorkflowId}
          onUse={onUse}
          onRunWorkflow={(workflowId) => void runWorkflow(workflowId)}
        />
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
      {confirmDialog}
    </div>
  );
}
