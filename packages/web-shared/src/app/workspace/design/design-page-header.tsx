/** Top workspace header bar, navigation tabs, layout menu, and project details dialog for ``DesignPage``. */

import {
  ChevronDownIcon,
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  WorkflowIcon,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { LocalCreativeProject } from "@/core/design/local-projects";
import { cn } from "@/lib/utils";

import type { DesignCanvasDocument } from "./canvas-model";
import {
  presenceColor,
  type CanvasPresenceMember,
  type CanvasSyncState,
} from "./design-canvas-types";
import type { DesignSection, WorkspaceLayout } from "./design-catalog";
import { CreativeProjectSelector } from "./design-home-view";

export function isWorkspaceLayout(value: string): value is WorkspaceLayout {
  return (
    value === "split" ||
    value === "chat-left" ||
    value === "chat" ||
    value === "canvas"
  );
}

export function DesignPageHeader({
  designMenuTitle,
  canvasScopeName,
  canvasOnly,
  projectId,
  projectName,
  personaId,
  creativeProjects,
  creativeProjectId,
  handleCreativeProjectChange,
  canvasSyncState,
  presenceDisplayName,
  presenceMembers,
  pendingCanvasConflict,
  resolveCanvasConflict,
  section,
  setSection,
  activeDesignSection,
  displayLayout,
  setLayout,
  setMobileView,
  isMobile,
  projectDetailsOpen,
  setProjectDetailsOpen,
  documentTitle,
  setDocumentState,
  beginCanvasTransaction,
  endCanvasTransaction,
}: {
  designMenuTitle: string;
  canvasScopeName: string;
  canvasOnly: boolean;
  projectId: string | null;
  projectName: string | null;
  personaId: string;
  creativeProjects: LocalCreativeProject[];
  creativeProjectId: string | null;
  handleCreativeProjectChange: (nextProjectId: string | null) => void;
  canvasSyncState: CanvasSyncState;
  presenceDisplayName: string;
  presenceMembers: CanvasPresenceMember[];
  pendingCanvasConflict: { conflicts: unknown[] } | null;
  resolveCanvasConflict: (choice: "merge" | "remote") => void;
  section: DesignSection;
  setSection: Dispatch<SetStateAction<DesignSection>>;
  activeDesignSection: DesignSection;
  displayLayout: WorkspaceLayout;
  setLayout: Dispatch<SetStateAction<WorkspaceLayout>>;
  setMobileView: Dispatch<SetStateAction<"chat" | "canvas">>;
  isMobile: boolean;
  projectDetailsOpen: boolean;
  setProjectDetailsOpen: Dispatch<SetStateAction<boolean>>;
  documentTitle: string;
  setDocumentState: Dispatch<SetStateAction<DesignCanvasDocument>>;
  beginCanvasTransaction: () => void;
  endCanvasTransaction: () => void;
}) {
  return (
    <>
      <header
        data-testid="design-header"
        className="flex h-11 shrink-0 items-center gap-1 border-b border-border-subtle bg-background px-2.5"
      >
        <h1 className="sr-only">设计画布</h1>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`作品菜单：${designMenuTitle}`}
                className="flex h-9 min-w-0 max-w-72 items-center gap-1.5 rounded-md px-2 text-[13px] font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="truncate">{designMenuTitle}</span>
                <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel className="truncate text-xs text-muted-foreground">
                {canvasScopeName}
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setProjectDetailsOpen(true)}>
                <PencilIcon />
                作品设置
              </DropdownMenuItem>
              {!canvasOnly && (
                <DropdownMenuItem onSelect={() => setSection("home")}>
                  <PlusIcon />
                  返回创作首页
                </DropdownMenuItem>
              )}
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
        {!canvasOnly && (
          <nav
            aria-label="设计导航"
            className="flex h-full shrink-0 items-center gap-1 text-[13px]"
          >
            {(
              [
                ["canvas", "画布"],
                ["assets", "资产"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-current={activeDesignSection === id ? "page" : undefined}
                onClick={() => {
                  setSection(id);
                  if (id === "canvas" && displayLayout === "chat") {
                    setLayout("canvas");
                    setMobileView("canvas");
                  }
                }}
                className={cn(
                  "relative h-full px-2.5 text-muted-foreground",
                  activeDesignSection === id &&
                    "font-medium text-foreground after:absolute after:bottom-0 after:left-2 after:right-2 after:h-0.5 after:rounded-full after:bg-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              aria-label="更多设计选项"
            >
              <EllipsisIcon className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {!canvasOnly && (
              <DropdownMenuItem onSelect={() => setSection("comfyui")}>
                <WorkflowIcon />
                高级工作流
              </DropdownMenuItem>
            )}
            {section === "canvas" && (
              <>
                {!canvasOnly && <DropdownMenuSeparator />}
                <DropdownMenuLabel>工作区布局</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={displayLayout}
                  onValueChange={(value) => {
                    if (isWorkspaceLayout(value)) setLayout(value);
                    if (value === "canvas" || value === "chat")
                      setMobileView(value);
                  }}
                >
                  {(
                    [
                      ["split", "画布 + 个人工作台"],
                      ["chat-left", "工作台在左"],
                      ["chat", "仅个人工作台"],
                      ["canvas", "仅画布"],
                    ] as const
                  )
                    .filter(
                      ([id]) => !isMobile || id === "chat" || id === "canvas",
                    )
                    .map(([id, label]) => (
                      <DropdownMenuRadioItem key={id} value={id}>
                        {label}
                      </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <Dialog open={projectDetailsOpen} onOpenChange={setProjectDetailsOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>作品设置</DialogTitle>
          </DialogHeader>
          <label className="space-y-2 text-sm">
            作品名称
            <Input
              value={documentTitle}
              aria-label="画布名称"
              onFocus={beginCanvasTransaction}
              onBlur={endCanvasTransaction}
              onChange={(event) =>
                setDocumentState((current) => ({
                  ...current,
                  title: event.target.value,
                }))
              }
            />
          </label>
          <div className="space-y-1 text-sm">
            <span>所属空间</span>
            {projectId ? (
              <p className="py-2 text-muted-foreground">
                {projectName || "当前项目"}
              </p>
            ) : (
              <CreativeProjectSelector
                personaId={personaId}
                projects={creativeProjects}
                currentProjectId={creativeProjectId}
                onSelect={(id) => {
                  setProjectDetailsOpen(false);
                  handleCreativeProjectChange(id);
                }}
              />
            )}
          </div>
          <DialogFooter>
            <Button onClick={() => setProjectDetailsOpen(false)}>完成</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
