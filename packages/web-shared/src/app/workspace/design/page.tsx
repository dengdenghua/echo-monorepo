"use client";
import {
  ChevronDownIcon,
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  WorkflowIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  Button,
} from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import {
  Input,
} from "@/components/ui/input";
import {
  cn,
} from "@/lib/utils";
import {
  createDramaSeriesCanvas,
} from "./canvas-model";
import type {
  WorkspaceLayout,
} from "./design-catalog";
import {
  workspaceHostOrigin,
  presenceColor,
} from "./design-types";
import { ChatPanel, CreativeProjectSelector } from "./design-chat-panel";
import { DesignHomeView } from "./design-home-view";
import { AssetsView } from "./design-assets-view";
import { CanvasAssetsPanel } from "./design-canvas-assets-panel";
import { ComfyUIView } from "./design-comfyui-view";
import { DesignCanvasStage } from "./design-canvas-stage";
import { useDesignCanvasState } from "./use-design-canvas-state";
import { useDesignCanvasSync } from "./use-design-canvas-sync";
import { useDesignCanvasActions } from "./use-design-canvas-actions";
import { useDesignCanvasStage } from "./use-design-canvas-stage";
import { useDesignCanvasEffects } from "./use-design-canvas-effects";

export default function DesignPage({
  embeddedProject,
}: {
  embeddedProject?: { id: string; name?: string | null };
} = {}) {
  const base = useDesignCanvasState(embeddedProject);
  const sync = useDesignCanvasSync(base);
  const actions = useDesignCanvasActions(base, sync);
  const stage = useDesignCanvasStage(base, sync, actions);
  useDesignCanvasEffects(base, sync, actions, stage);

  const {
    activeDesignSection,
    assetsOpen,
    beginCanvasTransaction,
    canvasOnly,
    canvasScopeName,
    canvasSyncState,
    creativeProjectId,
    creativeProjects,
    designThreadId,
    displayLayout,
    document,
    embeddedChatUrl,
    embeddedSurface,
    endCanvasTransaction,
    handleCreativeProjectChange,
    handleDesignFrameWindowChange,
    isMobile,
    layout,
    mobileView,
    newTaskNonce,
    pendingCanvasConflict,
    personaId,
    presenceMembers,
    projectDetailsOpen,
    projectId,
    projectName,
    section,
    setActiveDesignCapabilities,
    setAssetsOpen,
    setDocument,
    setDocumentState,
    setEmbeddedChatUrl,
    setLayout,
    setMobileView,
    setProjectDetailsOpen,
    setSection,
    setSelectedId,
    setSelectedIds,
  } = base;
  const {
    presenceDisplayName,
    resolveCanvasConflict,
  } = sync;
  const {
    addNode,
    canvasAgentContext,
    placeOrLocateArtifact,
    runCanvas,
    uploadHomeFiles,
  } = actions;
  const canvasSurface = (
    <DesignCanvasStage base={base} sync={sync} actions={actions} stage={stage} />
  );

  const designMenuTitle = activeDesignSection === "home" ? "创作空间" : document.title || "未命名作品";

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      <header data-testid="design-header" className="flex h-11 shrink-0 items-center gap-1 border-b border-border-subtle bg-background px-2.5">
        <h1 className="sr-only">设计画布</h1>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={`作品菜单：${designMenuTitle}`} className="flex h-9 min-w-0 max-w-72 items-center gap-1.5 rounded-md px-2 text-[13px] font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="truncate">{designMenuTitle}</span>
                <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel className="truncate text-xs text-muted-foreground">{canvasScopeName}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setProjectDetailsOpen(true)}><PencilIcon />作品设置</DropdownMenuItem>
              {!canvasOnly && <DropdownMenuItem onSelect={() => setSection("home")}><PlusIcon />返回创作首页</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
          {projectId ? (
            <span
              className={cn(
                "hidden text-micro text-muted-foreground xl:inline",
                canvasSyncState === "conflict" && "text-warning",
                canvasSyncState === "error" && "text-breach",
              )}
            >
              {canvasSyncState === "loading"
                ? "正在载入"
                : canvasSyncState === "saving"
                  ? "正在保存"
                  : canvasSyncState === "saved"
                    ? "已同步"
                    : canvasSyncState === "conflict"
                      ? "版本冲突"
                      : canvasSyncState === "error"
                        ? "仅本地保存"
                        : "本地画布"}
            </span>
          ) : null}
          {projectId ? (
            <div
              className="hidden items-center -space-x-1.5 sm:flex"
              title={`${presenceMembers.length + 1} 位成员在线`}
            >
              <span className="grid size-6 place-items-center rounded-full border-2 border-background bg-foreground text-micro font-semibold text-background">
                {presenceDisplayName.slice(0, 1).toUpperCase()}
              </span>
              {presenceMembers.slice(0, 3).map((member) => (
                <span
                  key={member.id}
                  className="grid size-6 place-items-center rounded-full border-2 border-background text-micro font-semibold text-background"
                  style={{ backgroundColor: presenceColor(member) }}
                  title={`${member.display_name} · ${member.section === "canvas" ? "画布" : member.section}`}
                >
                  {member.display_name.slice(0, 1).toUpperCase()}
                </span>
              ))}
              {presenceMembers.length > 3 ? (
                <span className="grid size-6 place-items-center rounded-full border-2 border-background bg-muted text-micro font-medium text-muted-foreground">
                  +{presenceMembers.length - 3}
                </span>
              ) : null}
            </div>
          ) : null}
          {pendingCanvasConflict ? (
            <span className="hidden items-center gap-1 xl:flex">
              <button
                type="button"
                onClick={() => resolveCanvasConflict("merge")}
                className="rounded-md bg-primary px-2 py-1 text-micro font-medium text-primary-foreground transition hover:bg-primary/90"
                title={`本地优先合并 ${pendingCanvasConflict.conflicts.length} 处冲突`}
              >
                合并保存
              </button>
              <button
                type="button"
                onClick={() => resolveCanvasConflict("remote")}
                className="rounded-md px-2 py-1 text-micro text-muted-foreground transition hover:bg-muted"
              >
                载入新版
              </button>
            </span>
          ) : null}
        </div>
        {!canvasOnly && <nav aria-label="设计导航" className="flex h-full shrink-0 items-center gap-1 text-[13px]">
          {([["canvas", "画布"], ["assets", "资产"]] as const).map(([id, label]) => (
            <button key={id} type="button" aria-current={activeDesignSection === id ? "page" : undefined}
              onClick={() => { setSection(id); if (id === "canvas" && displayLayout === "chat") { setLayout("canvas"); setMobileView("canvas"); } }}
              className={cn("relative h-full px-2.5 text-muted-foreground", activeDesignSection === id && "font-medium text-foreground after:absolute after:bottom-0 after:left-2 after:right-2 after:h-0.5 after:rounded-full after:bg-foreground")}
            >{label}</button>
          ))}
        </nav>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label="更多设计选项"><EllipsisIcon className="size-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {!canvasOnly && <DropdownMenuItem onSelect={() => setSection("comfyui")}><WorkflowIcon />高级工作流</DropdownMenuItem>}
            {section === "canvas" && <>
              {!canvasOnly && <DropdownMenuSeparator />}
              <DropdownMenuLabel>工作区布局</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={displayLayout} onValueChange={(value) => { setLayout(value as WorkspaceLayout); if (value === "canvas" || value === "chat") setMobileView(value); }}>
                {([
                  ["split", "画布 + 个人工作台"], ["chat-left", "工作台在左"],
                  ["chat", "仅个人工作台"], ["canvas", "仅画布"],
                ] as const).filter(([id]) => !isMobile || id === "chat" || id === "canvas").map(([id, label]) => (
                  <DropdownMenuRadioItem key={id} value={id}>{label}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </>}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <Dialog open={projectDetailsOpen} onOpenChange={setProjectDetailsOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>作品设置</DialogTitle></DialogHeader>
          <label className="space-y-2 text-sm">作品名称
            <Input value={document.title} aria-label="画布名称" onFocus={beginCanvasTransaction} onBlur={endCanvasTransaction}
              onChange={(event) => setDocumentState((current) => ({ ...current, title: event.target.value }))} />
          </label>
          <div className="space-y-1 text-sm">
            <span>所属空间</span>
            {projectId ? <p className="py-2 text-muted-foreground">{projectName || "当前项目"}</p> :
              <CreativeProjectSelector personaId={personaId} projects={creativeProjects} currentProjectId={creativeProjectId}
                onSelect={(id) => { setProjectDetailsOpen(false); handleCreativeProjectChange(id); }} />}
          </div>
          <DialogFooter><Button onClick={() => setProjectDetailsOpen(false)}>完成</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {section === "canvas" && isMobile && (
        <div
          className="flex shrink-0 gap-2 border-b bg-background p-2"
          aria-label="画布视图"
        >
          {(["canvas", "chat"] as const).map((view) => (
            <Button
              key={view}
              size="sm"
              variant={mobileView === view ? "secondary" : "ghost"}
              aria-pressed={mobileView === view}
              onClick={() => setMobileView(view)}
            >
              {view === "canvas" ? "画布" : "对话"}
            </Button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {section === "home" ? (
          <DesignHomeView
            spaceSelector={
              <CreativeProjectSelector
                personaId={personaId}
                projects={creativeProjects}
                currentProjectId={creativeProjectId}
                onSelect={handleCreativeProjectChange}
                compact
              />
            }
            key={newTaskNonce || "current-design-task"}
            threadId={designThreadId ?? undefined}
            onStart={async (prompt, capabilities, files) => {
              const artifacts = files?.length ? await uploadHomeFiles(files) : [];
              if (files?.length && !artifacts?.length) return;
              const attachmentNote = artifacts?.length ? `\n\n参考附件：${artifacts.map((item) => item.url).join("\n")}` : "";
              setActiveDesignCapabilities(capabilities);
              addNode("brief", "创作需求", prompt);
              setSection("canvas");
              runCanvas(`${prompt}${attachmentNote}`, capabilities);
            }}
            onUseTemplate={() => {
              const template = createDramaSeriesCanvas();
              setDocument(template);
              setSelectedId(template.nodes[0]?.id ?? null);
              setSelectedIds(template.nodes[0] ? [template.nodes[0].id] : []);
              setSection("canvas");
              if (layout === "canvas") setLayout("chat-left");
              toast.success("AI 漫剧工作流已创建，可从第一阶段开始");
            }}
            onOpenWorkflow={() => setSection("comfyui")}
          />
        ) : null}
        {section === "assets" ? (
          <AssetsView
            personaId={personaId}
            projectId={projectId}
            onUseArtifact={(artifact) => {
              placeOrLocateArtifact(artifact);
              setSection("canvas");
            }}
          />
        ) : null}
        {section === "comfyui" ? (
          <ComfyUIView
            onUse={(id, title) => {
              addNode(
                "comfyui",
                title,
                "连接本机 ComfyUI，运行节点式生成工作流",
                { type: "workflow", id },
              );
              setSection("canvas");
              toast.success("ComfyUI 工作流已加入画布");
            }}
          />
        ) : null}
        {section === "canvas" ? (
          <div className="relative flex h-full min-h-0">
            {displayLayout === "chat-left" || displayLayout === "chat" ? (
              <ChatPanel
                chatUrl={embeddedChatUrl}
                canvasContext={canvasAgentContext}
                bridgeTargetOrigin={workspaceHostOrigin()}
                onFrameWindowChange={handleDesignFrameWindowChange}
                onRun={runCanvas}
                onNew={() => setEmbeddedChatUrl(null)}
                onClose={() => {
                  setLayout("canvas");
                  setMobileView("canvas");
                }}
                surface={embeddedSurface}
                side="left"
                fullWidth={displayLayout === "chat"}
              />
            ) : null}
            {displayLayout !== "chat" ? canvasSurface : null}
            {displayLayout !== "chat" && assetsOpen ? (
              <div className="absolute inset-0 z-30 bg-background md:contents">
                <CanvasAssetsPanel
                  personaId={personaId}
                  projectId={projectId}
                  document={document}
                  onClose={() => setAssetsOpen(false)}
                  onPick={placeOrLocateArtifact}
                />
              </div>
            ) : null}
            {displayLayout === "split" ? (
              <ChatPanel
                chatUrl={embeddedChatUrl}
                canvasContext={canvasAgentContext}
                bridgeTargetOrigin={workspaceHostOrigin()}
                onFrameWindowChange={handleDesignFrameWindowChange}
                onRun={runCanvas}
                onNew={() => setEmbeddedChatUrl(null)}
                onClose={() => {
                  setLayout("canvas");
                  setMobileView("canvas");
                }}
                surface={embeddedSurface}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
