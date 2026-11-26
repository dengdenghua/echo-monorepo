"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  PanelRightIcon,
  PlusIcon,
  PuzzleIcon,
  SendIcon,
  SparklesIcon,
  WandSparklesIcon,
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
  Input,
} from "@/components/ui/input";
import {
  Textarea,
} from "@/components/ui/textarea";
import {
  createLocalCreativeProject,
  type LocalCreativeProject,
} from "@/core/design/local-projects";
import {
  DESIGN_CANVAS_CONTEXT_MESSAGE,
  type DesignCanvasAgentContext,
} from "@/core/design/mode-bridge";
import {
  cn,
} from "@/lib/utils";
import type {
  DesignCanvasNode,
  DesignNodeKind,
} from "./canvas-model";
import {
  NATIVE_NODE_TEMPLATES,
} from "./design-catalog";
import type {
  EmbeddedSurface,
} from "./design-types";

export function ChatPanel({
  chatUrl,
  canvasContext,
  bridgeTargetOrigin,
  onFrameWindowChange,
  onRun,
  onNew,
  onClose,
  surface,
  side = "right",
  fullWidth = false,
}: {
  chatUrl: string | null;
  canvasContext: DesignCanvasAgentContext;
  bridgeTargetOrigin: string;
  onFrameWindowChange: (frameWindow: Window | null) => void;
  onRun: (prompt?: string) => void;
  onNew: () => void;
  onClose: () => void;
  surface?: EmbeddedSurface;
  side?: "left" | "right";
  fullWidth?: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const sendCanvasContext = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage(
      { type: DESIGN_CANVAS_CONTEXT_MESSAGE, context: canvasContext },
      bridgeTargetOrigin,
    );
  }, [bridgeTargetOrigin, canvasContext]);
  useEffect(() => {
    if (!chatUrl) return;
    onFrameWindowChange(frameRef.current?.contentWindow ?? null);
    sendCanvasContext();
    return () => onFrameWindowChange(null);
  }, [chatUrl, onFrameWindowChange, sendCanvasContext]);
  const profile =
    surface === "editor"
      ? {
          title: "剪辑智能体",
          intro:
            "告诉我想处理的片段、字幕或画面效果，我会直接修改当前剪辑工程并复核成片。",
          skill: "剪辑技能",
        }
      : surface === "director"
        ? {
            title: "导演台智能体",
            intro:
              "告诉我镜头、角色走位和空间关系，我会直接修改当前 3D 场景并做多视角检查。",
            skill: "导演技能",
          }
        : surface === "comfyui"
          ? {
              title: "ComfyUI 智能体",
              intro:
                "描述目标和本地依赖，我会检查当前工作流、修改节点并提交本机队列。",
              skill: "工作流技能",
            }
          : {
              title: "个人工作台",
              intro: "把想法说给我，产物会直接落在画布上。",
              skill: "技能",
            };
  if (chatUrl) {
    return (
      <aside
        className={cn(
          "h-full min-w-0 bg-background",
          fullWidth ? "w-full flex-1" : "w-full md:w-[clamp(380px,32vw,440px)] md:min-w-[380px] shrink-0",
          !fullWidth && (side === "left"
            ? "border-r border-border-subtle"
            : "border-l border-border-subtle"),
        )}
      >
        <iframe
          ref={frameRef}
          title="ECHO AI 设计工作台"
          data-echo-design-chat="true"
          src={chatUrl}
          onLoad={() => {
            onFrameWindowChange(frameRef.current?.contentWindow ?? null);
            sendCanvasContext();
          }}
          className="size-full border-0 bg-background"
          allow="clipboard-read; clipboard-write"
        />
      </aside>
    );
  }
  return (
    <aside
      className={cn(
        "flex h-full flex-col bg-background",
        fullWidth ? "w-full min-w-0 flex-1" : "w-[clamp(380px,32vw,420px)] min-w-[380px] shrink-0",
        !fullWidth && (side === "left"
          ? "border-r border-border-subtle"
          : "border-l border-border-subtle"),
      )}
    >
      <div className="flex h-12 items-center gap-2 border-b border-border-subtle px-3.5">
        <div className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {profile.title}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="新建对话"
          onClick={onNew}
        >
          <PlusIcon className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="收起对话"
          onClick={onClose}
        >
          <PanelRightIcon className="size-4" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 text-[13px] leading-6">
        <div className="flex gap-2.5">
          <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-muted text-foreground">
            <SparklesIcon className="size-3.5" />
          </span>
          <div>
            <p className="font-medium">{profile.intro}</p>
            <p className="mt-2 text-muted-foreground">
              我会先拆解任务，再调用画布里绑定的角色、技能
              和插件。工作流模式按连线执行，自由画布模式由我自主编排。
            </p>
          </div>
        </div>
      </div>
      <div className="p-3">
        <div className="rounded-[16px] border border-border-default bg-background p-2 shadow-[0_12px_32px_-24px_rgba(0,0,0,.45)]">
          <Textarea
            aria-label="创作需求"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="描述你想创作的内容…"
            className="min-h-20 resize-none border-0 bg-transparent px-2 py-1 text-xs shadow-none focus-visible:ring-0"
          />
          <div className="flex items-center gap-1 pt-1">
            <span className="inline-flex h-8 items-center gap-1.5 px-2 text-xs text-muted-foreground">
              <PuzzleIcon className="size-3.5" /> {profile.skill}
            </span>
            <span className="flex-1" />
            <Button
              size="icon"
              className="size-8 rounded-full"
              aria-label="发送创作需求"
              disabled={!prompt.trim()}
              onClick={() => onRun(prompt.trim())}
            >
              <SendIcon className="size-3.5" />
            </Button>
          </div>
        </div>
        <p className="pt-1.5 text-center text-micro text-muted-foreground">
          内容会自动保存到当前项目
        </p>
      </div>
    </aside>
  );
}

export function AddNodePopover({
  position,
  onAdd,
}: {
  position?: { x: number; y: number } | null;
  onAdd: (
    kind: DesignNodeKind,
    title: string,
    description: string,
    binding?: DesignCanvasNode["binding"],
  ) => void;
}) {
  const items = NATIVE_NODE_TEMPLATES.filter((item) => item.kind !== "output");

  return (
    <div
      data-add-node-menu
      className={cn(
        "absolute z-40 w-[236px] overflow-hidden rounded-[14px] border border-border/60 bg-popover p-2 shadow-[0_8px_32px_rgba(0,0,0,.08),0_2px_8px_rgba(0,0,0,.04)] dark:shadow-[0_8px_32px_rgba(0,0,0,.15),0_2px_8px_rgba(0,0,0,.1)]",
        position ? "left-0 top-0" : "bottom-[72px] left-1/2 -translate-x-1/2",
      )}
      style={
        position
          ? { transform: `translate(${position.x}px, ${position.y}px)` }
          : undefined
      }
    >
      <div className="px-2 pb-1 pt-1 text-[12px] font-semibold text-muted-foreground">
        添加节点
      </div>
      <div className="max-h-[440px] overflow-y-auto">
        <div className="space-y-0.5">
          {items.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={`${item.title}-${index}`}
                type="button"
                onClick={() =>
                  onAdd(item.kind, item.title, item.description, undefined)
                }
                className="group flex h-[51px] w-full items-center gap-2.5 rounded-xl px-2 text-left hover:bg-muted/65"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted">
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[12px] font-semibold">
                    {item.title}
                    {"badge" in item && item.badge ? (
                      <span className="rounded bg-foreground px-1 py-px text-micro text-background">
                        {item.badge}
                      </span>
                    ) : null}
                  </span>
                </span>
                {item.kind === "comfyui" ? (
                  <ChevronDownIcon className="size-3.5 -rotate-90 text-muted-foreground" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function CreativeProjectSelector({
  personaId,
  projects,
  currentProjectId,
  onSelect,
  className,
  compact = false,
  brand = false,
}: {
  personaId: string;
  projects: LocalCreativeProject[];
  currentProjectId: string | null;
  onSelect: (projectId: string | null) => void;
  className?: string;
  compact?: boolean;
  brand?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const current = projects.find((project) => project.id === currentProjectId);

  const createProject = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      const project = createLocalCreativeProject(personaId, trimmed);
      setName("");
      setCreateOpen(false);
      setOpen(false);
      onSelect(project.id);
      toast.success(`已创建本地项目「${project.name}」`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建项目失败");
    }
  };

  return (
    <>
      <div className={cn("relative", className)}>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className={cn(
            "flex w-full min-w-0 items-center gap-2 rounded-md text-left text-xs font-normal text-muted-foreground hover:bg-muted/55 hover:text-foreground",
            compact ? "h-7 px-1.5" : "h-9 px-2.5",
          )}
          aria-label={brand ? "Echo Design · 选择创作空间" : "选择本地创作项目"}
          title={brand ? current?.name || "创作空间" : undefined}
          aria-expanded={open}
        >
          {brand ? (
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
              <WandSparklesIcon className="size-3.5" />
            </span>
          ) : current ? (
            <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <span className="grid size-5 shrink-0 place-items-center rounded-md bg-muted text-foreground" aria-hidden="true">
                <SparklesIcon className="size-3.5" strokeWidth={1.75} />
              </span>
          )}
          <span className={cn("min-w-0 flex-1 truncate", brand && "text-[13px] font-semibold")}>
            {brand ? "Echo Design" : current?.name || "创作空间"}
          </span>
          <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
        </button>
        {open ? (
          <div className="absolute left-0 top-full mt-1 z-50 w-64 overflow-hidden rounded-lg border border-border-default bg-background p-1.5 shadow-xl">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setCreateOpen(true);
              }}
              className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold hover:bg-muted"
            >
              <PlusIcon className="size-3.5" />
              新建本地项目
            </button>
            {projects.length ? (
              <>
                <div className="my-1 border-t border-border-subtle" />
                <div className="max-h-52 overflow-y-auto">
                  {projects.map((project) => (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onSelect(project.id);
                      }}
                      className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs hover:bg-muted"
                    >
                      <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">
                        {project.name}
                      </span>
                      {project.id === currentProjectId ? (
                        <CheckIcon className="size-3.5" />
                      ) : null}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            <div className="my-1 border-t border-border-subtle" />
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onSelect(null);
              }}
              className="flex h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs hover:bg-muted"
            >
              <span className="grid size-5 shrink-0 place-items-center rounded-md bg-muted text-foreground" aria-hidden="true">
                <SparklesIcon className="size-3.5" strokeWidth={1.75} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">创作空间</span>
                <span className="block truncate text-micro text-muted-foreground">
                  未选择项目
                </span>
              </span>
              {!currentProjectId ? <CheckIcon className="size-3.5" /> : null}
            </button>
          </div>
        ) : null}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>新建本地项目</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <label
              className="text-sm font-semibold"
              htmlFor="creative-project-name"
            >
              项目名称
            </label>
            <Input
              id="creative-project-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && name.trim()) createProject();
              }}
              placeholder="例如：品牌宣传片"
              maxLength={120}
              autoFocus
            />
          </div>
          <div className="rounded-xl bg-muted/55 px-4 py-3 text-xs leading-5 text-muted-foreground">
            本地项目用于整理当前角色的创作页面和资产。项目内容保存在这个角色的创作空间中，不会与工作空间、协作项目或其他角色自动共享。
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button disabled={!name.trim()} onClick={createProject}>
              创建项目
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
