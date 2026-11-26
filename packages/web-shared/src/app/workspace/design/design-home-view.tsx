"use client";
import {
  ChatInputBox,
} from "@/components/workspace/chat-input-box";
import {
  useThreadSettings,
} from "@/core/settings";
import {
  AUTO_DESIGN_CAPABILITIES,
  resolveDesignCapabilities,
  type DesignCapabilities,
} from "@/core/design/capabilities";
import {
  MediaModelSelectors,
} from "./media-model-selectors";
import {
  TemplateCover,
} from "./template-cover";
import {
  normalizePermissionMode,
} from "@/core/permissions";
import {
  useState,
} from "react";
import {
  useNavigate,
} from "react-router-dom";
import {
  ChevronDownIcon,
  WandSparklesIcon,
} from "lucide-react";
import {
  Button,
} from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  cn,
} from "@/lib/utils";
import {
  workspaceHostOrigin,
} from "./design-types";

export function DesignHomeView({
  spaceSelector,
  onStart,
  threadId,
  onUseTemplate,
  onOpenWorkflow,
}: {
  spaceSelector: React.ReactNode;
  threadId?: string;
  onStart: (prompt: string, capabilities: DesignCapabilities, files?: File[]) => void | Promise<void>;
  onUseTemplate: (templateId: "ai-drama-series") => void;
  onOpenWorkflow: () => void;
}) {
  const navigate = useNavigate();
  const navigateWorkspace = (href: string) => {
    // Workbench frames cannot navigate the top window directly. Let the
    // host validate the message and update its router instead.
    if (window.parent !== window) {
      window.parent.postMessage(
        { type: "echo.workbench.navigate", href },
        workspaceHostOrigin(),
      );
    } else {
      void navigate(href);
    }
  };
  const [settings, setSetting] = useThreadSettings(threadId ?? "");
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [category, setCategory] = useState("全部");
  const [templatesVisible, setTemplatesVisible] = useState(() => {
    try {
      return window.localStorage.getItem("echo:design:templates-visible") === "true";
    } catch {
      return false;
    }
  });
  const toggleTemplates = () => {
    const next = !templatesVisible;
    setTemplatesVisible(next);
    try {
      window.localStorage.setItem("echo:design:templates-visible", String(next));
    } catch {
      // Collapsing still works when browser storage is unavailable.
    }
  };
  const [guide, setGuide] = useState<"design" | "models" | null>(null);
  const [previewTitle, setPreviewTitle] = useState<string | null>(null);
  const [capabilityError, setCapabilityError] = useState("");
  // New design tasks always infer capabilities; obsolete manual preferences
  // from the former picker must not silently restrict a fresh task.
  const [capabilities, setCapabilities] = useState<DesignCapabilities>(AUTO_DESIGN_CAPABILITIES);
  const showcases: Array<{
    category: string;
    title: string;
    description: string;
    duration: string;
    prompt: string;
    templateId?: "ai-drama-series";
  }> = [
    {
      category: "漫剧短片",
      title: "AI 漫剧分阶段制作",
      description:
        "从剧本、锚点和分镜到镜头与成片，支持逐阶段审核、续跑和局部重试。",
      duration: "工作流",
      prompt:
        "创建一套 AI 漫剧制作流程，先确认目标集数、单集时长、画幅和视觉风格。",
      templateId: "ai-drama-series",
    },
    {
      category: "品牌视觉",
      title: "产品发布视觉套件",
      description: "从卖点、主视觉到横竖版短片，完成一套统一的发布内容。",
      duration: "0:18",
      prompt:
        "为一款新产品制作完整发布视觉套件，包括主视觉、分镜、短片和发布清单。",
    },
    {
      category: "品牌视觉",
      title: "手绘实拍融合短片",
      description: "让实拍空间与手绘线条发生接触、变形和节奏化响应。",
      duration: "0:16",
      prompt:
        "制作一条实拍与手绘线条融合的16秒创意短片，先给出视觉锚点和镜头方案。",
    },
    {
      category: "音乐视频",
      title: "复古拼贴音乐 MV",
      description: "用纸张纹理、海报墙与卡点剪辑建立完整的音乐视觉系统。",
      duration: "0:24",
      prompt:
        "根据音乐结构制作复古拼贴MV，保持角色一致，并输出镜头、字幕和剪辑节奏。",
    },
    {
      category: "UI 动效",
      title: "数字产品电影感演示",
      description: "把真实界面、交互路径和动效参考组织成可审片的产品宣传片。",
      duration: "0:20",
      prompt:
        "把数字产品界面制作成电影感宣传片，准确展示交互、运镜、节奏和声音。",
    },
    {
      category: "产品广告",
      title: "美妆达人种草短片",
      description: "围绕真实使用过程组织口播、产品特写、字幕与转化节奏。",
      duration: "0:15",
      prompt:
        "制作一条15秒美妆达人种草短片，强调真实体验、产品细节与行动引导。",
    },
    {
      category: "漫剧短片",
      title: "未来档案电影片头",
      description: "以档案排版、扫描纹理和空间镜头建立克制的悬疑开场。",
      duration: "0:22",
      prompt: "制作一段未来档案风格电影片头，输出字体、镜头、转场和声音设计。",
    },
    {
      category: "漫剧短片",
      title: "角色觉醒动画 PV",
      description: "围绕角色能力与情绪转折建立统一的分镜、色彩和音乐动机。",
      duration: "0:18",
      prompt: "为原创动画角色制作18秒觉醒PV，保持角色一致并给出完整镜头节奏。",
    },
    {
      category: "产品广告",
      title: "便携科技产品短广告",
      description: "用极简空间、结构拆解和生活场景呈现产品的核心卖点。",
      duration: "0:16",
      prompt:
        "制作一条便携科技产品短广告，包含主视觉、结构特写、使用场景和收尾。",
    },
    {
      category: "漫剧短片",
      title: "角色一致性分镜",
      description: "锁定人物外观、服装与空间关系，生成可继续制作的连续镜头。",
      duration: "0:20",
      prompt: "根据角色设定生成一组角色外观和空间关系一致的连续电影分镜。",
    },
    {
      category: "品牌视觉",
      title: "舞者轨迹视觉包装",
      description: "让几何框线、粒子与排版跟随舞者动作和节拍响应。",
      duration: "0:19",
      prompt:
        "为一段舞蹈视频设计动作追踪视觉包装，包括轨迹、排版、粒子与节奏。",
    },
    {
      category: "品牌视觉",
      title: "城市旅行品牌短片",
      description: "把地点、人物和路线组织成具有品牌识别度的旅行叙事。",
      duration: "0:24",
      prompt: "制作一条城市旅行品牌短片，规划地点、人物、路线、镜头和声音。",
    },
    {
      category: "UI 动效",
      title: "智能工作台交互演示",
      description: "准确展示拖拽、编排、协作和结果预览的完整界面路径。",
      duration: "0:17",
      prompt: "将智能工作台的拖拽、编排、协作和结果预览制作成17秒UI动效演示。",
    },
  ];
  const categories = ["全部", "漫剧短片", "产品广告", "品牌视觉", "UI 动效", "音乐视频"];
  const visible = category === "全部" ? showcases : showcases.filter((item) => item.category === category);
  const preview = previewTitle
    ? (showcases.find((item) => item.title === previewTitle) ?? null)
    : null;

  return (
    <div className="relative h-full overflow-y-auto bg-background">
      <div className="workspace-start-position mx-auto w-full max-w-[1120px] px-3 pb-8">
        <div className="workspace-start-heading mx-auto text-center">
          <div className="inline-flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <WandSparklesIcon className="size-5" />
            </span>
            <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.035em] sm:text-[32px]">
              Echo Design
            </h1>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            描述想法，开始创作
          </p>
        </div>

        <div className="workspace-start-composer relative mx-auto">
          <ChatInputBox
            key={prompt}
            disabled={submitting}
            defaultValue={prompt}
            draftStorageKey="echo:design-home"
            workspaceControl={spaceSelector}
            showModeSelector
            projectAgentMode="uxui"
            codeModeUnlocked
            onProjectAgentModeUserChange={(mode) => {
              if (mode === "develop") navigateWorkspace("/workspace/realtime/new");
            }}
            contextActions={<>
            <MediaModelSelectors value={capabilities} onChange={setCapabilities} />
            <button type="button" onClick={toggleTemplates} aria-expanded={templatesVisible} aria-controls="design-home-templates" className="flex h-8 items-center gap-1.5 rounded-md px-2 hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {templatesVisible ? "收起模板" : "展开模板"}
              <span className="text-muted-foreground">{showcases.length}</span>
              <ChevronDownIcon className="size-3" style={{ transform: templatesVisible ? "rotate(180deg)" : undefined }} />
            </button>
            </>}

            threadId={threadId}
            modelName={settings.context.model_name}
            permissionMode={normalizePermissionMode(settings.context.permission_mode)}
            onPermissionModeChange={(permission_mode) => setSetting("context", { permission_mode })}
            onModelChange={(model_name) => setSetting("context", { model_name })}
            reasoningEffort={settings.context.reasoning_effort}
            onReasoningEffortChange={(reasoning_effort) => setSetting("context", { reasoning_effort })}
            placeholder="描述创作需求，@ 引用文件，/ 调用技能…"
            onSubmit={({ text, images, files }) => {
              const attached = [...(images ?? []), ...(files ?? [])];
              setSubmitting(true);
              setCapabilityError("");
              void resolveDesignCapabilities(text, capabilities, true)
                .then(async plan => {
                  if (!plan.ready) throw new Error(plan.blockers.join("；"));
                  await onStart(text, capabilities, attached);
                })
                .catch(error => setCapabilityError(error instanceof Error ? error.message : "设计能力检查失败，请重试"))
                .finally(() => setSubmitting(false));
              return false;
            }}
          />
          {submitting && <p role="status" className="mt-2 text-xs text-muted-foreground">正在检查设计能力…</p>}
          {capabilityError && <p role="alert" className="mt-2 text-xs text-destructive">{capabilityError}。草稿已保留。
            {/ComfyUI|凭据|生成服务|插件|技能/.test(capabilityError) && <button type="button" className="ml-2 underline" onClick={() => {
              if (capabilityError.includes("ComfyUI")) onOpenWorkflow();
              else navigateWorkspace(/凭据|生成服务/.test(capabilityError) ? "/workspace/settings?section=models" : `/workspace/agents?tab=${capabilityError.includes("技能") ? "skills" : "plugins"}`);
            }}>去设置</button>}
          </p>}
        </div>

        <div id="design-home-templates" hidden={!templatesVisible}>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setCategory(item)}
              aria-pressed={category === item}
              className={cn(
                "h-8 rounded-md px-3 text-xs text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                category === item &&
                  "bg-accent font-medium text-accent-foreground",
              )}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
          <span>选择模板开始 · 封面为流程示意</span>
          <span>{visible.length} 个模板</span>
        </div>
        <div className="mt-2 grid gap-x-5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 400px), 1fr))" }}>
          {visible.map((item) => (
            <article key={item.title} className="flex min-w-0 items-center gap-2 border-b border-border/60 py-3 text-left">
              <button type="button" onClick={() => setPreviewTitle(item.title)} aria-label={`预览 ${item.title}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="block shrink-0 overflow-hidden rounded-md" style={{ width: 60, height: 44 }}>
                  <TemplateCover category={item.category} title={item.title} compact />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.title}</span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">{item.description}</span>
                </span>
              </button>
              <Button type="button" size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-xs" aria-label={`使用${item.templateId ? "模板" : "提示词"}：${item.title}`} onClick={() => item.templateId ? onUseTemplate(item.templateId) : setPrompt(item.prompt)}>
                使用
              </Button>
            </article>
          ))}
        </div>
        </div>
      </div>
      <Dialog
        open={Boolean(guide)}
        onOpenChange={(open) => !open && setGuide(null)}
      >
        <DialogContent>
          <DialogHeader className="pr-8 text-left">
            <DialogTitle>
              {guide === "models" ? "模型使用指南" : "Design 使用指南"}
            </DialogTitle>
            <DialogDescription>
              {guide === "models"
                ? "先确认模型可用，再选择合适的生成能力。"
                : "把需求、素材和交付规格整理为可以执行的创作任务。"}
            </DialogDescription>
          </DialogHeader>
          <ol className="list-decimal space-y-3 pl-5 text-sm leading-6">
            {(guide === "models"
              ? [
                  "在设置的模型分区接入服务，确认连接及模型名称。",
                  "回到创作首页，选择任务需要的图像、视频或语音模型。模型是否支持所选任务以服务能力为准。",
                  "先生成少量内容检查风格与质量，再扩展工作流。ComfyUI 工作流需要本机环境可用。",
                ]
              : [
                  "说明要做什么、给谁看、最终交付什么，例如一张海报或一段短片。",
                  "添加参考素材，描述风格、尺寸、时长及需要保留的内容。",
                  "在画布中检查各节点与连线，确认后开始生成；结果可在项目资产中继续使用。",
                ]
            ).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open) setPreviewTitle(null);
        }}
      >
        <DialogContent className="overflow-hidden p-0 sm:max-w-[820px]">
          {preview ? (
            <>
              <div className="h-56 border-b">
                <TemplateCover category={preview.category} title={preview.title} />
              </div>
              <div className="px-5 py-4 pr-12">
                <DialogTitle className="text-[15px]">
                  {preview.title}
                </DialogTitle>
                <DialogDescription className="mt-1 text-xs leading-5">
                  {preview.description} 封面为流程示意，实际成果根据你的素材与需求制作。
                </DialogDescription>
                <Button
                  className="mt-4 rounded-lg"
                  size="sm"
                  onClick={() => {
                    if (preview.templateId) onUseTemplate(preview.templateId);
                    else setPrompt(preview.prompt);
                    setPreviewTitle(null);
                  }}
                >
                  {preview.templateId ? "使用模板" : "使用提示词"}
                </Button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
