import { useEffect, useState } from "react";
import { Columns2Icon, DropletIcon, MoonIcon, SunIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { resolveDesktopMoment } from "./intent-actions";
import { DesktopBrand } from "./intent-desktop-brand";
import { ConcurrentOrchestrationStrip } from "./intent/concurrent-orchestration-strip";
import { IntentPureStatusBar } from "./intent/intent-pure-pulse-pill";
import type {
  DesktopMode,
  DesktopTheme,
} from "./intent/intent-surface-helpers";
import type { EchoTaskProjection } from "./task-space";

interface IntentTopControlBarProps {
  mode: DesktopMode;
  theme: DesktopTheme;
  onToggleMode: () => void;
  onSelectTheme: (theme: DesktopTheme) => void;
}

export function IntentTopControlBar({
  mode,
  theme,
  onToggleMode,
  onSelectTheme,
}: IntentTopControlBarProps) {
  return (
    <div className="z-40 flex items-center justify-between px-6 py-2.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleMode();
          }}
          className={cn(
            "group inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold shadow-sm backdrop-blur-md transition-all",
            theme === "theme-white"
              ? "border-black/10 bg-card/70 text-foreground hover:bg-card"
              : "border-border bg-card/10 text-foreground hover:bg-card/20",
          )}
          title="切换简洁桌面与多窗口工作台（空格键）"
        >
          <span
            className={cn(
              "size-2 rounded-full transition-transform group-hover:scale-125",
              mode === "pure" ? "bg-core" : "bg-primary",
            )}
          />
          <span>{mode === "pure" ? "简洁桌面" : "多窗口工作台"}</span>
          <kbd className="rounded border border-black/10 bg-black/5 px-1 py-0.2 text-[9px] text-muted-foreground">
            Space
          </kbd>
        </button>
      </div>

      {/* 主题选择微组件 */}
      <div
        className={cn(
          "flex items-center rounded-lg border p-0.5 text-[12px] font-medium backdrop-blur-md",
          theme === "theme-white"
            ? "border-black/10 bg-black/5 text-muted-foreground"
            : "border-border bg-card/5 text-muted-foreground",
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onSelectTheme("theme-white")}
          className={cn(
            "flex items-center gap-1 rounded-md px-2 py-0.5 transition-all",
            theme === "theme-white" && "bg-card text-foreground shadow-sm",
          )}
        >
          <SunIcon className="size-3" />
          <span>雪白</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTheme("theme-glass")}
          className={cn(
            "flex items-center gap-1 rounded-md px-2 py-0.5 transition-all",
            theme === "theme-glass" && "bg-core/20 text-core shadow-sm",
          )}
        >
          <DropletIcon className="size-3" />
          <span>神经玻璃</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTheme("theme-dark")}
          className={cn(
            "flex items-center gap-1 rounded-md px-2 py-0.5 transition-all",
            theme === "theme-dark" &&
              "bg-primary text-primary-foreground shadow-sm",
          )}
        >
          <MoonIcon className="size-3" />
          <span>石墨</span>
        </button>
      </div>
    </div>
  );
}

interface IntentModeQuickBarProps {
  mode: DesktopMode;
  theme: DesktopTheme;
  activeCount: number;
  modeShortcutLabel: string;
  onToggleMode: () => void;
  onQuickOfficeLayout?: (preset: "coding" | "research" | "focus") => void;
}

export function IntentModeQuickBar({
  mode,
  theme,
  activeCount,
  modeShortcutLabel,
  onToggleMode,
  onQuickOfficeLayout,
}: IntentModeQuickBarProps) {
  return (
    <div className="intent-mode-links order-last mt-2.5 flex flex-wrap items-center justify-center gap-2">
      <button
        type="button"
        onClick={onToggleMode}
        className={cn(
          "group inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-micro font-medium backdrop-blur-md transition-colors active:scale-[0.98]",
          theme === "theme-white"
            ? "border-white/40 bg-white/45 text-foreground/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] hover:bg-white/68"
            : theme === "theme-glass"
              ? "border-white/22 bg-slate-950/60 text-white/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] hover:bg-slate-950/75"
              : "border-white/14 bg-white/[0.06] text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-white/[0.13]",
        )}
        title={`点击在【极简意图态】与【多窗口工作台】间切换 (快捷键: ${modeShortcutLabel})`}
        aria-label="双态形态切换"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <span
            className="size-1.5 rounded-full transition-colors"
            style={{ backgroundColor: "var(--echo-wallpaper-accent, var(--color-core))" }}
          />
          <span>
            {mode === "pure"
              ? activeCount > 0
                ? `打开任务视图 · ${activeCount} 个进行中`
                : "打开任务视图"
              : "返回简洁桌面"}
          </span>
        </span>
        <kbd className="font-mono text-micro opacity-70">
          {modeShortcutLabel}
        </kbd>
      </button>
      {mode === "pure" && onQuickOfficeLayout && (
        <button
          type="button"
          data-testid="pure-quick-coding-btn"
          onClick={() => onQuickOfficeLayout("coding")}
          title="一键开启工作台与 AI 浏览器双栏办公 (/coding)"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-micro font-medium backdrop-blur-md transition-colors active:scale-[0.98]",
            theme === "theme-white"
              ? "border-black/10 bg-white/44 text-foreground/82 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] hover:bg-white/68"
              : theme === "theme-glass"
                ? "border-white/22 bg-slate-950/60 text-white/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] hover:bg-slate-950/75"
                : "border-white/14 bg-white/[0.06] text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-white/[0.13]",
          )}
        >
          <Columns2Icon
            className="size-3.5"
            style={{ color: "var(--echo-wallpaper-accent, var(--color-core))" }}
            aria-hidden
          />
          <span>编程双栏</span>
        </button>
      )}
    </div>
  );
}

function DesktopGreeting({ activeCount }: { activeCount: number }) {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const now = new Date();
      setHour(now.getHours());
      const next = new Date(now);
      next.setMinutes(60, 0, 0);
      timer = window.setTimeout(refresh, next.valueOf() - now.valueOf());
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const greeting =
    hour >= 18 || hour < 5
      ? "晚上好"
      : hour < 11
        ? "早安"
        : hour < 14
          ? "午安"
          : "下午好";
  return (
    <h1
      className="intent-greeting"
      aria-label={`${greeting}，Echo 已就绪。`}
      title={resolveDesktopMoment(hour, activeCount).hint}
    >
      <span data-testid="desktop-moment-eyebrow" className="intent-salutation">
        {greeting}，
      </span>
      <span className="intent-greeting-message">
        <span className="intent-greeting-brand">Echo</span>{" "}
        <span className="intent-greeting-ready">已就绪。</span>
      </span>
    </h1>
  );
}

interface IntentPureHeaderProps {
  theme: DesktopTheme;
  desktopTasks: readonly EchoTaskProjection[];
  purePulseTask: EchoTaskProjection | null;
  ephemeralReadyTask: EchoTaskProjection | null;
  stagedHubCount: number;
  activeCount: number;
  agentLabel: (agentId: string | null | undefined) => string;
  onRequestApprovalDecision?: (
    task: EchoTaskProjection,
    approved: boolean,
  ) => void;
  onOpenTask: (task: EchoTaskProjection, artifact?: string) => void;
  onOpenTaskSpace?: (taskId?: string) => void;
  onOpenSuperHub?: () => void;
  onExitPureMode: () => void;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
  onDismissEphemeralResult?: (taskId: string) => void;
}

export function IntentPureHeader({
  theme,
  desktopTasks,
  purePulseTask,
  ephemeralReadyTask,
  stagedHubCount,
  activeCount,
  agentLabel,
  onRequestApprovalDecision,
  onOpenTask,
  onOpenTaskSpace,
  onOpenSuperHub,
  onExitPureMode,
  onOpenEphemeralResult,
  onDismissEphemeralResult,
}: IntentPureHeaderProps) {
  return (
    <>
      <div className="mb-2.5 w-full empty:hidden">
        <ConcurrentOrchestrationStrip
          tasks={desktopTasks}
          theme={theme}
          stagedHubCount={stagedHubCount}
          agentLabel={agentLabel}
          onRequestApprovalDecision={onRequestApprovalDecision}
          onOpenTask={onOpenTask}
          onOpenTaskSpace={onOpenTaskSpace}
          onOpenSuperHub={onOpenSuperHub}
        />
      </div>
      <IntentPureStatusBar
        theme={theme}
        purePulseTask={purePulseTask}
        ephemeralReadyTask={ephemeralReadyTask}
        agentLabel={agentLabel}
        onRequestApprovalDecision={onRequestApprovalDecision}
        onOpenTask={onOpenTask}
        onOpenTaskSpace={onOpenTaskSpace}
        onExitPureMode={onExitPureMode}
        onOpenEphemeralResult={onOpenEphemeralResult}
        onDismissEphemeralResult={onDismissEphemeralResult}
      />
      <DesktopBrand />
      <DesktopGreeting activeCount={activeCount} />
    </>
  );
}
