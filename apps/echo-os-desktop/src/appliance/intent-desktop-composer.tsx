import {
  useId,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  ArrowRightIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  CrosshairIcon,
  FileTextIcon,
  GlobeIcon,
  LaptopIcon,
  MicIcon,
  MonitorIcon,
  PaperclipIcon,
  PictureInPicture2Icon,
  PinIcon,
  PlusIcon,
  SparklesIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ExecutionTrackSummary } from "@/core/ambient";
import {
  normalizePermissionMode,
  type PermissionMode,
} from "@/core/permissions";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { OPEN_SKYDIVE_MINI_EVENT } from "@/components/workspace/realtime/skydive-mini-pill";
import type { ContextGraphNode } from "./context-graph";
import type { DesktopAutomationBinding } from "./desktop-automation-target-picker";
import type {
  InstantDesktopAction,
  IntentPlanStep,
  SlashOfficeCommand,
} from "./intent-actions";
import {
  formatAttachmentSize,
  type AttachedComposerFile,
  type DesktopAgentOption,
  type DesktopMode,
  type DesktopTheme,
} from "./intent/intent-surface-helpers";
import type { EchoTaskProjection } from "./task-space";
import {
  IntentComposerFooter,
  IntentPlanPreview,
} from "./intent-desktop-composer-extras";

interface IntentDesktopComposerProps {
  mode: DesktopMode;
  theme: DesktopTheme;
  toolsOpen: boolean;
  toolsTrigger: RefObject<HTMLButtonElement | null>;
  onToggleTools: () => void;
  isDragOver: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  agentMenuRef: RefObject<HTMLDivElement | null>;
  onFileInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  automationBinding: DesktopAutomationBinding;
  boundTargetLabel: string | null;
  onAutomationBindingChange?: (binding: DesktopAutomationBinding) => void;
  onOpenOperatorPip?: () => void;
  onOpenComputerConsole?: () => void;
  onOpenBrowser?: () => void;
  onOpenAutomationSetup?: () => void;
  intentInput: string;
  onIntentInputChange: (next: string) => void;
  onInputKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onInputPaste: (e: ClipboardEvent<HTMLInputElement>) => void;
  selectedAgent: DesktopAgentOption | null;
  hasCustomAgent: boolean;
  agents: readonly DesktopAgentOption[];
  isAgentMenuOpen: boolean;
  setIsAgentMenuOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  onSelectAgent: (agentId: string) => void;
  instantAction: InstantDesktopAction | null;
  isCurrentPromptPinned: boolean;
  onTogglePinCurrent: () => void;
  canDispatchIntent: boolean;
  canOpenWorkbench: boolean;
  canSubmitIntent: boolean;
  onSubmitIntent: (
    intent?: "dispatch" | "draft",
    promptOverride?: string,
  ) => void;
  regionPointerOpen: boolean;
  onOpenRegionPointer: () => void;
  canOpenEphemeralCanvas: boolean;
  onOpenEphemeralCanvas: () => void;
  voice: {
    listening: boolean;
    speaking: boolean;
    duplex: boolean;
    interimTranscript: string;
    toggle: () => void;
    setDuplex: (duplex: boolean) => void;
    interrupt: () => void;
  };
  onVoiceButtonClick: () => void;
  duplexVoiceEnabled: boolean;
  setDuplexVoiceEnabled: (next: boolean) => void;
  matchingSlashCommands: readonly SlashOfficeCommand[];
  onExecuteInstantAction: (action: InstantDesktopAction) => boolean;
  urlIntentActions: ReadonlyArray<{
    id: string;
    label: string;
    prompt: string;
  }>;
  contextNodes: readonly ContextGraphNode[];
  onDismissContextNode?: (nodeId: string) => void;
  attachedItems: readonly AttachedComposerFile[];
  onRemoveAttachedFile: (id: string) => void;
  onAttachAppshot: (files: File[]) => void;
  fileIntentActions: ReadonlyArray<{
    id: string;
    label: string;
    prompt: string;
  }>;
  showPlanPreview: boolean;
  planPreview: readonly IntentPlanStep[] | null;
  skippedStepIds: ReadonlySet<string>;
  onTogglePlanStep: (stepId: string) => void;
  onDismissPlanPreview: () => void;
  executionTrack: ExecutionTrackSummary;
  showTrackLabel: boolean;
  onOpenMemorySentinel?: () => void;
  permissionMode: string | undefined;
  onPermissionModeChange: (mode: PermissionMode) => void;
  ephemeralReadyTask?: EchoTaskProjection | null;
}

export function IntentDesktopComposer({
  mode,
  theme,
  toolsOpen,
  toolsTrigger,
  onToggleTools,
  isDragOver,
  fileInputRef,
  inputRef,
  agentMenuRef,
  onFileInputChange,
  automationBinding,
  boundTargetLabel,
  onAutomationBindingChange,
  onOpenOperatorPip,
  onOpenComputerConsole,
  onOpenBrowser,
  onOpenAutomationSetup,
  intentInput,
  onIntentInputChange,
  onInputKeyDown,
  onInputPaste,
  selectedAgent,
  hasCustomAgent,
  agents,
  isAgentMenuOpen,
  setIsAgentMenuOpen,
  onSelectAgent,
  instantAction,
  isCurrentPromptPinned,
  onTogglePinCurrent,
  canDispatchIntent,
  canOpenWorkbench,
  canSubmitIntent,
  onSubmitIntent,
  regionPointerOpen,
  onOpenRegionPointer,
  canOpenEphemeralCanvas,
  onOpenEphemeralCanvas,
  voice,
  onVoiceButtonClick,
  duplexVoiceEnabled,
  setDuplexVoiceEnabled,
  matchingSlashCommands,
  onExecuteInstantAction,
  urlIntentActions,
  contextNodes,
  onDismissContextNode,
  attachedItems,
  onRemoveAttachedFile,
  onAttachAppshot,
  fileIntentActions,
  showPlanPreview,
  planPreview,
  skippedStepIds,
  onTogglePlanStep,
  onDismissPlanPreview,
  executionTrack,
  showTrackLabel,
  onOpenMemorySentinel,
  permissionMode,
  onPermissionModeChange,
}: IntentDesktopComposerProps) {
  const toolsId = useId();
  const showOptions =
    mode === "workspace" ||
    toolsOpen ||
    showTrackLabel ||
    attachedItems.length > 0 ||
    isAgentMenuOpen ||
    (canDispatchIntent &&
      normalizePermissionMode(permissionMode) !== "default");
  const captureTools = (
    <>
      <button
        type="button"
        data-testid="intent-region-capture-button"
        onClick={onOpenRegionPointer}
        aria-label="圈选屏幕区域作为上下文"
        title="圈选屏幕区域并直接下达意图 (Alt+S)"
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2 text-xs font-medium transition-colors",
          regionPointerOpen
            ? "bg-core/15 text-core"
            : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
        )}
      >
        <CrosshairIcon className="size-3.5" />
        <span className="hidden sm:inline">圈选</span>
      </button>
      {canOpenEphemeralCanvas && (
        <button
          type="button"
          data-testid="intent-ephemeral-canvas-btn"
          onClick={onOpenEphemeralCanvas}
          aria-label="打开即时微界面"
          title="即时生成交互决策微界面（随需生长、用完即消）"
          className={cn(
            "inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border px-2 text-xs font-medium transition-colors",
            theme === "theme-white"
              ? "border-black/10 bg-black/[0.03] text-foreground/80 hover:border-core/35 hover:bg-core/10 hover:text-core"
              : "border-white/12 bg-white/[0.05] text-foreground/85 hover:border-cyan-400/35 hover:bg-cyan-400/12 hover:text-cyan-200",
          )}
        >
          <SparklesIcon className="size-3.5 text-core" />
          <span className="hidden sm:inline">微界面</span>
        </button>
      )}
    </>
  );
  return (
    <div
      data-intent-composer
      data-drag-over={isDragOver || undefined}
      data-listening={voice.listening || undefined}
      data-desktop-interactive
      className={cn(
        "group/composer echo-intent-composer-hero relative z-20 mt-6 w-full rounded-[24px] border p-4 backdrop-blur-2xl transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:-translate-y-0.5 focus-within:ring-2 focus-within:ring-core/30",
        isAgentMenuOpen && "z-30",
        mode === "workspace" && "mt-0",
        theme === "theme-white"
          ? "border-white/75 bg-white/74 text-foreground shadow-[inset_0_1px_1px_rgba(255,255,255,0.95),inset_0_-1px_0_rgba(0,0,0,0.06),0_24px_54px_-16px_rgba(12,28,52,0.22)] focus-within:border-white focus-within:bg-white/84"
          : "border-white/16 bg-card/78 text-foreground shadow-[inset_0_1px_1px_rgba(255,255,255,0.18),0_26px_60px_-14px_rgba(0,0,0,0.62)] focus-within:border-white/28 focus-within:bg-card/88",
        isDragOver &&
          "border-core/65 ring-2 ring-core/60 bg-core/[0.08] scale-[1.01]",
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        data-testid="intent-file-input"
        className="sr-only"
        tabIndex={-1}
        onChange={onFileInputChange}
      />

      {automationBinding && boundTargetLabel && (
        <div
          data-testid="desktop-automation-target-pill"
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-3 py-1.5 text-xs"
        >
          <div className="flex min-w-0 items-center gap-2 text-cyan-800 dark:text-cyan-200">
            {automationBinding.kind === "work-computer" ? (
              <LaptopIcon className="size-3.5 shrink-0" aria-hidden />
            ) : automationBinding.target.kind === "browser_tab" ? (
              <GlobeIcon className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <MonitorIcon className="size-3.5 shrink-0" aria-hidden />
            )}
            <span className="truncate font-medium">
              操控目标：{boundTargetLabel}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenOperatorPip && (
              <button
                type="button"
                onClick={onOpenOperatorPip}
                className="inline-flex items-center gap-1 rounded-md bg-cyan-500/15 px-2 py-0.5 text-micro font-medium text-cyan-800 transition-colors hover:bg-cyan-500/25 dark:text-cyan-100"
              >
                <PictureInPicture2Icon className="size-3" />
                实况画面
              </button>
            )}
            {onAutomationBindingChange && (
              <button
                type="button"
                onClick={() => onAutomationBindingChange(null)}
                aria-label="解除绑定操控目标"
                className="rounded-md p-0.5 text-cyan-700/80 transition-colors hover:bg-black/10 hover:text-cyan-950 dark:text-cyan-200/80 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <XIcon className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {mode === "workspace" ? (
        <div
          className="intent-entry intent-entry-workspace flex flex-col gap-2"
          data-has-input={
            Boolean(intentInput.trim() || attachedItems.length) || undefined
          }
        >
          <div className="flex w-full items-center gap-2.5">
            <SparklesIcon
              className="size-5 shrink-0"
              style={{ color: "var(--echo-wallpaper-accent, var(--color-core))" }}
            />
            <input
              ref={inputRef}
              data-testid="desktop-intent-input"
              type="text"
              value={intentInput}
              onChange={(e) => onIntentInputChange(e.target.value)}
              onKeyDown={onInputKeyDown}
              onPaste={onInputPaste}
              placeholder={`输入意图，告诉 ${selectedAgent?.name ?? "Echo"} 你想完成什么…`}
              aria-label="输入意图"
              className="min-w-0 flex-1 bg-transparent py-1.5 text-base text-ellipsis outline-none placeholder:text-muted-foreground"
            />
            {intentInput.trim().length >= 2 && !instantAction && (
              <button
                type="button"
                data-testid="intent-pin-button"
                onClick={onTogglePinCurrent}
                aria-label={
                  isCurrentPromptPinned
                    ? "取消固定常用工作流"
                    : "固定为常用工作流胶囊"
                }
                aria-pressed={isCurrentPromptPinned}
                title={
                  isCurrentPromptPinned
                    ? "从起步栏取消固定"
                    : "固定到意图框下方以便一键复跑"
                }
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-xl transition-colors",
                  isCurrentPromptPinned
                    ? "bg-core/15 text-core"
                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                )}
              >
                <PinIcon className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
          <div className="flex w-full items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1">
              {captureTools}
              <button
                type="button"
                data-testid="intent-attach-button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="添加文件或图片附件"
                title="添加文件或图片附件（支持拖放）"
                className="flex size-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
              >
                <PaperclipIcon className="size-4" />
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {canDispatchIntent && canOpenWorkbench && canSubmitIntent && (
                <button
                  type="button"
                  onClick={() => onSubmitIntent("draft")}
                  className="shrink-0 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
                  aria-label="在工作台中编辑"
                  title="先在工作台里修改，再自己发送 (Shift+Enter)"
                >
                  <span className="sm:hidden">编辑</span>
                  <span className="hidden sm:inline">在工作台中编辑</span>
                </button>
              )}
              <button
                type="button"
                data-testid="intent-voice-button"
                onClick={onVoiceButtonClick}
                aria-label={voice.listening ? "停止语音听写" : "开始语音听写"}
                aria-pressed={voice.listening}
                title={voice.listening ? "停止语音听写" : "开始语音听写"}
                className={cn(
                  "intent-dictation flex size-8 shrink-0 items-center justify-center rounded-xl transition-all duration-200",
                  voice.listening
                    ? "bg-emerald-500/15 text-emerald-500 ring-1 ring-cyan-400/50"
                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                )}
              >
                <MicIcon className="size-4" />
              </button>
              <button
                type="button"
                data-testid="intent-live-voice-orb"
                data-prominent={!canSubmitIntent ? "true" : undefined}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, {
                      detail: { autoStart: true },
                    }),
                  )
                }
                aria-label="实时语音与看屏 (Alt+V)"
                title="实时语音与原生看屏 (Alt+V)"
                className={cn(
                  "intent-live-voice-orb flex size-8 shrink-0 items-center justify-center rounded-full transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                  !canSubmitIntent
                    ? "bg-foreground text-background shadow-xs hover:bg-foreground/90 hover:scale-105"
                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                )}
              >
                <AudioLinesIcon className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSubmitIntent()}
                disabled={!canSubmitIntent}
                style={
                  canSubmitIntent
                    ? {
                        background:
                          "linear-gradient(145deg, color-mix(in oklab, var(--echo-wallpaper-accent, #2673f0) 76%, white), var(--echo-wallpaper-accent, #2673f0))",
                      }
                    : undefined
                }
                className={cn(
                  "intent-send flex size-8 shrink-0 items-center justify-center rounded-full transition-all duration-200",
                  canSubmitIntent
                    ? "text-white shadow-xs hover:scale-105 active:scale-95"
                    : "cursor-not-allowed bg-black/[0.06] text-muted-foreground/45 dark:bg-white/[0.08]",
                )}
                aria-label="提交意图"
                title={
                  !canSubmitIntent
                    ? "请输入意图内容或添加附件"
                    : canDispatchIntent
                      ? "交给 Agent 开始执行 (Enter)"
                      : "在工作台中继续 (Enter)"
                }
              >
                <ArrowRightIcon className="size-4" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          className="intent-entry flex flex-wrap items-center gap-x-1.5 gap-y-1 sm:gap-2.5 lg:flex-nowrap"
          data-has-input={
            Boolean(intentInput.trim() || attachedItems.length) || undefined
          }
        >
          <button
            ref={toolsTrigger}
            type="button"
            className="intent-tools-toggle"
            aria-expanded={toolsOpen}
            aria-controls={toolsId}
            aria-label="更多工具与设置"
            title={
              toolsOpen ? "收起工具与设置 (Esc)" : "展开工具、上下文与任务视图"
            }
            onClick={onToggleTools}
          >
            <PlusIcon aria-hidden />
          </button>
          <input
            ref={inputRef}
            data-testid="desktop-intent-input"
            type="text"
            value={intentInput}
            onChange={(e) => onIntentInputChange(e.target.value)}
            onKeyDown={onInputKeyDown}
            onPaste={onInputPaste}
            placeholder={
              voice.listening
                ? "正在听…"
                : hasCustomAgent && selectedAgent
                  ? `说出想法，交给${selectedAgent.name}…`
                  : "说出想法，剩下的交给我…"
            }
            aria-label="输入意图"
            className="min-w-0 flex-1 basis-[calc(100%-2rem)] bg-transparent py-2 text-base text-ellipsis outline-none placeholder:text-muted-foreground lg:basis-0"
          />
          {intentInput.trim().length >= 2 && !instantAction && (
            <button
              type="button"
              data-testid="intent-pin-button"
              onClick={onTogglePinCurrent}
              aria-label={
                isCurrentPromptPinned
                  ? "取消固定常用工作流"
                  : "固定为常用工作流胶囊"
              }
              aria-pressed={isCurrentPromptPinned}
              title={
                isCurrentPromptPinned
                  ? "从起步栏取消固定"
                  : "固定到意图框下方以便一键复跑"
              }
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-xl transition-colors",
                isCurrentPromptPinned
                  ? "bg-core/15 text-core"
                  : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
              )}
            >
              <PinIcon className="size-3.5" aria-hidden />
            </button>
          )}
          {canDispatchIntent && canOpenWorkbench && canSubmitIntent && (
            <button
              type="button"
              onClick={() => onSubmitIntent("draft")}
              className="shrink-0 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
              aria-label="在工作台中编辑"
              title="先在工作台里修改，再自己发送 (Shift+Enter)"
            >
              <span className="sm:hidden">编辑</span>
              <span className="hidden sm:inline">在工作台中编辑</span>
            </button>
          )}
          <button
            type="button"
            data-testid="intent-attach-button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="添加文件或图片附件"
            title="添加文件或图片附件（支持拖放）"
            className="flex size-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
          >
            <PaperclipIcon className="size-4" />
          </button>
          <button
            type="button"
            data-testid="intent-voice-button"
            onClick={onVoiceButtonClick}
            aria-label={voice.listening ? "停止语音听写" : "开始语音听写"}
            aria-pressed={voice.listening}
            title={voice.listening ? "停止语音听写" : "开始语音听写"}
            className={cn(
              "intent-dictation flex size-8 shrink-0 items-center justify-center rounded-xl transition-all duration-200",
              voice.listening
                ? "bg-emerald-500/15 text-emerald-500 ring-1 ring-cyan-400/50"
                : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
            )}
          >
            <MicIcon className="size-4" />
          </button>
          <button
            type="button"
            data-testid="intent-live-voice-orb"
            data-prominent={!canSubmitIntent ? "true" : undefined}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, {
                  detail: { autoStart: true },
                }),
              )
            }
            aria-label="实时语音与看屏 (Alt+V)"
            title="实时语音与原生看屏 (Alt+V)"
            className={cn(
              "intent-live-voice-orb flex size-8 shrink-0 items-center justify-center rounded-full transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
              !canSubmitIntent
                ? "bg-foreground text-background shadow-xs hover:bg-foreground/90 hover:scale-105"
                : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
            )}
          >
            <AudioLinesIcon className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onSubmitIntent()}
            disabled={!canSubmitIntent}
            className={cn(
              "intent-send ml-auto flex size-8 shrink-0 items-center justify-center rounded-full transition-all duration-200 lg:ml-0",
              canSubmitIntent
                ? "bg-foreground text-background shadow-xs hover:bg-foreground/90 hover:scale-105 active:scale-95"
                : "cursor-not-allowed bg-transparent text-muted-foreground/45",
            )}
            aria-label="提交意图"
            title={
              !canSubmitIntent
                ? "请输入意图内容或添加附件"
                : canDispatchIntent
                  ? "交给 Agent 开始执行 (Enter)"
                  : "在工作台中继续 (Enter)"
            }
          >
            <ArrowUpIcon aria-hidden />
          </button>
        </div>
      )}

      {mode === "pure" && (
        <div id={toolsId} className="intent-capture-tools" hidden={!toolsOpen}>
          {captureTools}
        </div>
      )}

      {matchingSlashCommands.length > 0 && (
        <div
          data-testid="intent-slash-commands"
          className="mt-2.5 flex flex-wrap items-center gap-1.5"
          aria-label="快捷办公指令"
        >
          <span className="text-micro font-medium text-muted-foreground">
            办公指令
          </span>
          {matchingSlashCommands.map((item) => (
            <button
              key={item.command}
              type="button"
              data-testid={`slash-cmd-${item.command.slice(1)}`}
              onClick={() => onExecuteInstantAction(item.action)}
              title={`${item.action.label}（回车直达）`}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs transition-colors",
                theme === "theme-white"
                  ? "border-black/10 bg-black/[0.04] text-foreground hover:bg-core/12 hover:border-core/35"
                  : "border-white/14 bg-white/[0.06] text-foreground hover:bg-cyan-400/15 hover:border-cyan-400/35",
              )}
            >
              <kbd className="font-mono text-micro font-semibold text-core">
                {item.command}
              </kbd>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}

      {instantAction && (
        <div
          data-testid="intent-instant-action"
          className={cn(
            "mt-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-all",
            theme === "theme-white"
              ? "border-amber-400/45 bg-amber-50/75 text-foreground"
              : "border-amber-300/30 bg-amber-400/12 text-foreground",
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-micro font-semibold text-amber-600 dark:text-amber-300">
              <ZapIcon className="size-3" aria-hidden />
              <span>瞬时直达 · 本地直连</span>
            </span>
            <EchoAppIcon
              icon={instantAction.icon}
              variant="square"
              className="size-5 shrink-0"
            />
            <span className="truncate font-semibold">
              {instantAction.label}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!onExecuteInstantAction(instantAction)) {
                onSubmitIntent("dispatch");
              }
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98]"
          >
            <span>立即执行</span>
            <kbd className="font-mono text-micro opacity-80">
              {instantAction.hint}
            </kbd>
          </button>
        </div>
      )}

      {urlIntentActions.length > 0 && (
        <div
          data-testid="intent-url-actions"
          className="mt-2.5 flex flex-wrap items-center gap-1.5"
          aria-label="网页链接快捷动作"
        >
          <span className="inline-flex items-center gap-1 text-micro font-medium text-muted-foreground">
            <GlobeIcon className="size-3 text-core" aria-hidden />
            <span>链接快捷意图</span>
          </span>
          {urlIntentActions.map((action) => (
            <button
              key={action.id}
              type="button"
              onClick={() => onSubmitIntent("dispatch", action.prompt)}
              title={action.prompt}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-all hover:-translate-y-0.5",
                theme === "theme-white"
                  ? "border-core/35 bg-core/10 text-foreground hover:bg-core/18"
                  : "border-cyan-300/30 bg-cyan-400/12 text-cyan-100 hover:bg-cyan-400/22",
              )}
            >
              <span>{action.label}</span>
              <ArrowRightIcon className="size-3 opacity-75" aria-hidden />
            </button>
          ))}
        </div>
      )}

      {isDragOver && (
        <div className="mt-2.5 flex items-center justify-center gap-2 rounded-xl border border-dashed border-core/50 bg-core/10 px-3 py-2 text-xs font-medium text-core">
          <PaperclipIcon className="size-3.5 shrink-0" aria-hidden />
          <span>松手附加到当前意图并自动生成执行建议</span>
        </div>
      )}

      {(voice.listening || voice.speaking) && (
        <div
          role="status"
          aria-live="polite"
          data-testid="intent-voice-duplex-bar"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-left text-xs text-emerald-700 dark:text-emerald-300"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AudioLinesIcon className="size-4 shrink-0" aria-hidden />
            <span className="truncate font-medium">
              {voice.speaking
                ? "正在语音播报（可随时开口打断）…"
                : voice.interimTranscript ||
                  (voice.duplex
                    ? "全双工聆听中（说完自动提交）…"
                    : "正在聆听…")}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="intent-voice-duplex-toggle"
              aria-pressed={duplexVoiceEnabled}
              onClick={() => {
                const next = !duplexVoiceEnabled;
                setDuplexVoiceEnabled(next);
                voice.setDuplex(next);
              }}
              className={cn(
                "rounded-md border px-2 py-0.5 text-micro font-semibold transition-colors",
                duplexVoiceEnabled
                  ? "border-emerald-500/45 bg-emerald-500/20 text-emerald-700 dark:text-emerald-200"
                  : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
              )}
            >
              全双工
            </button>
            <button
              type="button"
              data-testid="intent-voice-interrupt-btn"
              onClick={() => voice.interrupt()}
              className="rounded-md border border-red-500/35 bg-red-500/10 px-2 py-0.5 text-micro font-semibold text-red-600 hover:bg-red-500/20 dark:text-red-300"
            >
              打断 / 停止
            </button>
          </div>
        </div>
      )}

      {showOptions && contextNodes.length > 0 && (
        <div
          data-testid="intent-context-graph-bar"
          className="mt-2 flex flex-wrap items-center gap-1.5"
          aria-label="实时上下文图谱节点"
        >
          <span className="text-micro font-medium text-muted-foreground">
            实时上下文
          </span>
          {contextNodes.slice(0, 3).map((node) => (
            <span
              key={node.id}
              className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-core/25 bg-core/8 py-0.5 pl-2 pr-1 text-micro text-foreground"
            >
              <button
                type="button"
                onClick={() => {
                  onIntentInputChange(
                    intentInput.trim()
                      ? `${intentInput.trim()} @${node.label}`
                      : `结合「${node.label}」继续处理：`,
                  );
                  inputRef.current?.focus();
                }}
                title={node.summary || node.label}
                className="truncate font-medium hover:text-core"
              >
                {node.label}
              </button>
              {onDismissContextNode && (
                <button
                  type="button"
                  aria-label={`移除上下文 ${node.label}`}
                  onClick={() => onDismissContextNode(node.id)}
                  className="rounded-full p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                >
                  <XIcon className="size-2.5" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {attachedItems.length > 0 && (
        <div className="mt-2.5 flex flex-col gap-2" aria-label="已添加的附件">
          <div className="flex flex-wrap items-center gap-2">
            {attachedItems.map((item) => (
              <div
                key={item.id}
                className="inline-flex max-w-[16rem] items-center gap-2 rounded-xl border border-border bg-black/[0.04] py-1 pl-1.5 pr-2 text-left text-xs text-foreground dark:bg-white/[0.06]"
              >
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="size-6 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <span className="grid size-6 shrink-0 place-items-center rounded-md bg-foreground/8 text-muted-foreground">
                    <FileTextIcon className="size-3.5" aria-hidden />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate font-medium">
                  {item.file.name}
                </span>
                <span className="shrink-0 text-micro text-muted-foreground">
                  {formatAttachmentSize(item.file.size)}
                </span>
                <button
                  type="button"
                  onClick={() => onRemoveAttachedFile(item.id)}
                  aria-label={`移除附件 ${item.file.name}`}
                  className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground dark:hover:bg-white/15"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
          </div>
          {fileIntentActions.length > 0 && (
            <div
              data-testid="intent-file-actions"
              className="flex flex-wrap items-center gap-1.5"
              aria-label="免打字文件意图建议"
            >
              <span className="inline-flex items-center gap-1 text-micro font-medium text-muted-foreground">
                <SparklesIcon className="size-3 text-core" aria-hidden />
                <span>猜你想做</span>
              </span>
              {fileIntentActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => onSubmitIntent("dispatch", action.prompt)}
                  title={action.prompt}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-all hover:-translate-y-0.5",
                    theme === "theme-white"
                      ? "border-core/35 bg-core/10 text-foreground hover:bg-core/18"
                      : "border-cyan-300/30 bg-cyan-400/12 text-cyan-100 hover:bg-cyan-400/22",
                  )}
                >
                  <span>{action.label}</span>
                  <ArrowRightIcon className="size-3 opacity-75" aria-hidden />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showPlanPreview && planPreview && (
        <IntentPlanPreview
          theme={theme}
          planPreview={planPreview}
          skippedStepIds={skippedStepIds}
          onToggleStep={onTogglePlanStep}
          onDispatch={() => onSubmitIntent("dispatch")}
          onDismiss={onDismissPlanPreview}
        />
      )}

      {showOptions && (
        <IntentComposerFooter
          mode={mode}
          agents={agents}
          selectedAgent={selectedAgent}
          isAgentMenuOpen={isAgentMenuOpen}
          setIsAgentMenuOpen={setIsAgentMenuOpen}
          agentMenuRef={agentMenuRef}
          inputRef={inputRef}
          onSelectAgent={onSelectAgent}
          automationBinding={automationBinding}
          onAutomationBindingChange={onAutomationBindingChange}
          onAttachAppshot={onAttachAppshot}
          onOpenOperatorPip={onOpenOperatorPip}
          onOpenComputerConsole={onOpenComputerConsole}
          onOpenBrowser={onOpenBrowser}
          onOpenAutomationSetup={onOpenAutomationSetup}
          instantAction={instantAction}
          executionTrack={executionTrack}
          showTrackLabel={showTrackLabel}
          onOpenMemorySentinel={onOpenMemorySentinel}
          canShowPermissionIndicator={canDispatchIntent}
          permissionMode={permissionMode}
          onPermissionModeChange={onPermissionModeChange}
        />
      )}
    </div>
  );
}
