import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Building2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CompassIcon,
  DatabaseIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TvIcon,
} from "lucide-react";
import { toast } from "sonner";

import { seedEnterpriseDemoPack, type DemoSeedResult } from "./demo-seed";
import {
  fetchGuardrailsPosture,
  type GuardrailsPostureResponse,
} from "./security-guardrails";
import { cn } from "@/lib/utils";

type Phase = "new" | "started" | "done" | "review";
export const OPEN_DESKTOP_START_GUIDE_EVENT = "echo:open-desktop-start-guide";
export const STARTER_TASK_PROMPT =
  "请为我写一份简洁的每周工作计划模板，包含目标、任务、时间安排和复盘。先在对话中展示结果，不修改本地文件。";
export const CORE_LOOP_STARTER_PROMPT =
  "请帮我体验 ECHO OS 核心闭环：检查中转站与最近收到的文件，总结要点并给出一份整理归档进 NAS 的安全执行方案（先展示方案并等待我确认）。";

/** Optional guidance; opening a template never sends it on the user's behalf. */
export function DesktopStartGuide({
  identity,
  completedTasks,
  modelReady,
  onStorage,
  onModel,
  onPermissions,
  onStart,
  onResults,
  onDatabase,
  onApps,
  onOpenOrgCollab,
  onOpenGuardrails,
  onOpenTV,
  onOpenMissionControl,
  onOpenSpotlightWithQuery,
  children,
}: {
  identity: string;
  completedTasks: number;
  modelReady?: boolean;
  onStorage: () => void;
  onModel: () => void;
  onPermissions: () => void;
  onStart: (prompt: string) => void;
  onResults: () => void;
  onDatabase: () => void;
  onApps: () => void;
  onOpenOrgCollab?: () => void;
  onOpenGuardrails?: () => void;
  onOpenTV?: () => void;
  onOpenMissionControl?: () => void;
  onOpenSpotlightWithQuery?: (query: string) => void;
  children?: ReactNode;
}) {
  return (
    <Guide
      key={identity}
      {...{
        identity,
        completedTasks,
        modelReady,
        onStorage,
        onModel,
        onPermissions,
        onStart,
        onResults,
        onDatabase,
        onApps,
        onOpenOrgCollab,
        onOpenGuardrails,
        onOpenTV,
        onOpenMissionControl,
        onOpenSpotlightWithQuery,
        children,
      }}
    />
  );
}

function Guide(props: Parameters<typeof DesktopStartGuide>[0]) {
  const key = `echo:desktop-start.v2:${props.identity}`;
  const editionKey = `echo:desktop-edition.v1:${props.identity}`;
  const [collapsed, setCollapsed] = useState(true);
  const [edition, setEdition] = useState<"enterprise" | "home">(() => {
    try {
      const saved = localStorage.getItem(editionKey);
      return saved === "home" ? "home" : "enterprise";
    } catch {
      return "enterprise";
    }
  });
  const [posture, setPosture] = useState<GuardrailsPostureResponse | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState<DemoSeedResult | null>(null);
  const selectEdition = (next: "enterprise" | "home") => {
    setEdition(next);
    try {
      localStorage.setItem(editionKey, next);
    } catch {
      /* Ignore storage quota limits. */
    }
  };
  useEffect(() => {
    if (collapsed) return;
    const controller = new AbortController();
    void fetchGuardrailsPosture(controller.signal)
      .then((res) => setPosture(res))
      .catch(() => {});
    return () => controller.abort();
  }, [collapsed]);
  const [phase, setPhase] = useState<Phase>(() => {
    try {
      const value = localStorage.getItem(key);
      return value === "started" || value === "done" ? value : "new";
    } catch {
      return "new";
    }
  });
  const changePhase = (next: Phase) => {
    setPhase(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Keep the desktop usable without storage. */
    }
  };
  useEffect(() => {
    const openGuide = () => {
      setPhase("review");
      setCollapsed(false);
    };
    window.addEventListener(OPEN_DESKTOP_START_GUIDE_EVENT, openGuide);
    return () =>
      window.removeEventListener(OPEN_DESKTOP_START_GUIDE_EVENT, openGuide);
  }, []);
  const [guideOffset, setGuideOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const guideDragRef = useRef<{
    startX: number;
    startY: number;
    initX: number;
    initY: number;
  } | null>(null);

  const handleGuideDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (
      (e.target as HTMLElement).closest(
        "button, a, input, select, textarea, [role='button']",
      )
    ) {
      return;
    }
    if (e.button !== 0) return;

    e.preventDefault();
    e.stopPropagation();

    guideDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: guideOffset.x,
      initY: guideOffset.y,
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!guideDragRef.current) return;
      const dx = moveEvent.clientX - guideDragRef.current.startX;
      const dy = moveEvent.clientY - guideDragRef.current.startY;
      setGuideOffset({
        x: Math.round(guideDragRef.current.initX + dx),
        y: Math.round(guideDragRef.current.initY + dy),
      });
    };

    const onPointerUp = () => {
      guideDragRef.current = null;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  if (phase === "done" || (phase === "new" && props.completedTasks > 0))
    return props.children ?? null;
  const finished = phase === "started" && props.completedTasks > 0;

  if (collapsed) {
    return (
      <aside
        className="mac-widget-stack"
        data-desktop-interactive
        style={{
          transform: `translate3d(${guideOffset.x}px, ${guideOffset.y}px, 0)`,
        }}
      >
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="group flex items-center gap-1.5 rounded-full border border-black/10 bg-background/90 px-3 py-1.5 text-xs font-semibold shadow-md backdrop-blur-md transition-all hover:scale-105 hover:bg-background"
          title="点击展开新手使用向导"
          aria-label="展开新手引导"
        >
          <CompassIcon className="size-3.5 text-core" />
          <span>新手引导</span>
          <span className="rounded-full bg-core/10 px-1.5 py-0.2 text-[12px] text-core">
            {finished ? "已完成" : "4步"}
          </span>
          <ChevronRightIcon className="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      className="mac-widget-stack"
      data-desktop-interactive
      style={{
        transform: `translate3d(${guideOffset.x}px, ${guideOffset.y}px, 0)`,
      }}
    >
      <section
        aria-label="开始使用 Echo"
        className="w-[296px] max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-background/95 p-4 text-foreground shadow-lg"
      >
        <div
          onPointerDown={handleGuideDragStart}
          className="flex cursor-grab active:cursor-grabbing select-none items-center justify-between"
          title="按住标题栏可自由移动新手向导"
        >
          <h2 className="text-base font-semibold">
            {finished ? "结果出来后，接着这样用" : "从第一个任务开始"}
          </h2>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
            title="收起引导至小标签"
            aria-label="收起新手引导"
          >
            <ChevronLeftIcon className="size-4" />
          </button>
        </div>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          {finished
            ? "在任务面板查看完成结果。本地数据库管理文件，应用中心可以把常用应用添加到侧栏。"
            : "依次确认数据目录、模型连接和执行权限，再准备一个工作计划模板。每一步只打开设置；任务内容只会填入输入框，由你确认发送。"}
        </p>
        <div
          data-testid="start-guide-readiness"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/40 px-2.5 py-1.5 text-micro"
        >
          <span className="font-medium text-foreground/85">
            开箱就绪：
            {(props.modelReady ? 1 : 0) + (posture ? 1 : 0) + (finished || seedResult ? 1 : 0)}/3
          </span>
          <span className="font-mono text-muted-foreground">
            {posture ? `护栏 ${posture.score.toFixed(1)} · ${posture.grade}` : "安全护栏待检测"}
          </span>
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl border border-border/70 bg-muted/35 p-1 text-micro">
          <button
            type="button"
            data-testid="start-guide-edition-enterprise"
            aria-pressed={edition === "enterprise"}
            onClick={() => selectEdition("enterprise")}
            className={cn(
              "inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 font-medium transition-colors",
              edition === "enterprise"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Building2Icon className="size-3 text-core" />
            <span>企业私有 AI</span>
          </button>
          <button
            type="button"
            data-testid="start-guide-edition-home"
            aria-pressed={edition === "home"}
            onClick={() => selectEdition("home")}
            className={cn(
              "inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 font-medium transition-colors",
              edition === "home"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <TvIcon className="size-3 text-core" />
            <span>家庭私有云 & TV</span>
          </button>
        </div>
        {edition === "enterprise" ? (
          <div className="mt-2.5 flex flex-col gap-1.5 rounded-xl border border-core/25 bg-core/5 p-2.5 text-xs">
            <button
              type="button"
              data-testid="start-guide-seed-demo"
              disabled={seeding}
              onClick={() => {
                if (seeding) return;
                setSeeding(true);
                void seedEnterpriseDemoPack(props.identity)
                  .then((res) => {
                    setSeedResult(res);
                    toast.success(
                      `已向「${res.org.name}」写入 ${res.uploadedCount} 份样例文档`,
                    );
                  })
                  .catch((err) => {
                    toast.error(
                      err instanceof Error ? err.message : "生成样例企业云盘失败",
                    );
                  })
                  .finally(() => setSeeding(false));
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-core px-3 py-1.5 font-medium text-white shadow-sm transition hover:opacity-95 disabled:opacity-60"
            >
              <DatabaseIcon className="size-3.5" />
              <span>
                {seeding
                  ? "正在写入示范云盘…"
                  : seedResult
                    ? `已生成「${seedResult.org.name}」2 份文档`
                    : "一键生成企业云盘样例包（2 份文档）"}
              </span>
            </button>
            {seedResult && props.onOpenSpotlightWithQuery && (
              <button
                type="button"
                data-testid="start-guide-try-multi-rag"
                onClick={() => props.onOpenSpotlightWithQuery?.("预算 安全")}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-indigo-400/40 bg-indigo-500/12 px-3 py-1.5 font-medium text-indigo-500 transition hover:bg-indigo-500/20"
              >
                <SparklesIcon className="size-3.5" />
                <span>在 Spotlight 体验多文档语义问答</span>
              </button>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              {props.onOpenOrgCollab && (
                <button
                  type="button"
                  data-testid="start-guide-org-collab"
                  onClick={props.onOpenOrgCollab}
                  className="rounded-lg border border-border/80 bg-background/80 px-2 py-1.5 text-micro font-medium hover:bg-background"
                >
                  企业协作双栏
                </button>
              )}
              {props.onOpenGuardrails && (
                <button
                  type="button"
                  data-testid="start-guide-guardrails"
                  onClick={props.onOpenGuardrails}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-border/80 bg-background/80 px-2 py-1.5 text-micro font-medium hover:bg-background"
                >
                  <ShieldCheckIcon className="size-3 text-core" />
                  <span>权限与生态护栏</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-2.5 flex flex-col gap-1.5 rounded-xl border border-core/25 bg-core/5 p-2.5 text-xs">
            {props.onOpenTV && (
              <button
                type="button"
                data-testid="start-guide-tv-mode"
                onClick={props.onOpenTV}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-core px-3 py-1.5 font-medium text-white shadow-sm transition hover:opacity-95"
              >
                <TvIcon className="size-3.5" />
                <span>进入客厅 TV 影院模式</span>
              </button>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              {props.onOpenMissionControl && (
                <button
                  type="button"
                  data-testid="start-guide-mission-control"
                  onClick={props.onOpenMissionControl}
                  className="rounded-lg border border-border/80 bg-background/80 px-2 py-1.5 text-micro font-medium hover:bg-background"
                >
                  调度中心与智能平铺
                </button>
              )}
              {props.onOpenGuardrails && (
                <button
                  type="button"
                  data-testid="start-guide-guardrails"
                  onClick={props.onOpenGuardrails}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-border/80 bg-background/80 px-2 py-1.5 text-micro font-medium hover:bg-background"
                >
                  <ShieldCheckIcon className="size-3 text-core" />
                  <span>精选应用代理窗化</span>
                </button>
              )}
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-col gap-2 text-xs">
          {finished ? (
            <>
              <button
                className="rounded-lg bg-primary px-3 py-2 text-primary-foreground"
                onClick={props.onResults}
              >
                查看任务结果
              </button>
              <button
                className="rounded-lg border px-3 py-2"
                onClick={props.onDatabase}
              >
                打开本地数据库
              </button>
              <button
                className="rounded-lg border px-3 py-2"
                onClick={props.onApps}
              >
                添加常用应用
              </button>
            </>
          ) : (
            <>
              <button
                className="rounded-lg border px-3 py-2"
                onClick={props.onStorage}
              >
                1. 数据目录与共享
              </button>
              <button
                className="rounded-lg border px-3 py-2"
                onClick={props.onModel}
              >
                2. 模型与连接
              </button>
              <button
                className="rounded-lg border px-3 py-2"
                onClick={props.onPermissions}
              >
                3. 执行与安全权限
              </button>
              <button
                className="rounded-lg bg-primary px-3 py-2 text-primary-foreground"
                onClick={() => {
                  changePhase("started");
                  props.onStart(STARTER_TASK_PROMPT);
                }}
              >
                4. 在 Agent 工作台准备示例任务
              </button>
              <button
                type="button"
                data-testid="start-guide-core-loop-btn"
                className="rounded-lg border border-core/35 bg-core/10 px-3 py-2 font-medium text-core transition-colors hover:bg-core/15"
                onClick={() => {
                  changePhase("started");
                  props.onStart(CORE_LOOP_STARTER_PROMPT);
                }}
              >
                体验 30 秒核心闭环（中转站 → AI 整理 → NAS 归档）
              </button>
            </>
          )}
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          点击左侧 Echo Agent
          卡片可随时打开工作台。插件、渠道和自动化可以稍后按需设置。
        </p>
        <button
          className="mt-3 text-xs text-muted-foreground underline"
          onClick={() => changePhase("done")}
        >
          {finished ? "知道了" : phase === "review" ? "关闭引导" : "跳过引导"}
        </button>
      </section>
    </aside>
  );
}
