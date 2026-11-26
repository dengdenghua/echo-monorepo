"use client";
import {
  ArchiveIcon,
  Loader2Icon,
  PuzzleIcon,
  SearchIcon,
  StarIcon,
} from "lucide-react";
import {
  Button,
} from "@/components/ui/button";
import {
  Input,
} from "@/components/ui/input";
import type { ComfyuiState } from "./use-comfyui-state";

export function DesignComfyuiManager({ state }: { state: ComfyuiState }) {
  const {
    controlCustomNode,
    controlModel,
    dependencies,
    environmentOpen,
    loadRegistryNodes,
    localModels,
    modelBackups,
    modelGroup,
    modelGroups,
    modelLoading,
    modelUrl,
    nodeLoading,
    nodeQuery,
    online,
    registryNodes,
    setModelGroup,
    setModelUrl,
    setNodeQuery,
  } = state;
  return (
    <>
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
    </>
  );
}
