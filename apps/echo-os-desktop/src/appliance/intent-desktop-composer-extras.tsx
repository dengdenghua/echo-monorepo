import { useState, type RefObject } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ListChecksIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PermissionIndicator } from "@/components/workspace/permission-indicator";
import type { ExecutionTrackSummary } from "@/core/ambient";
import { normalizePermissionMode, type PermissionMode } from "@/core/permissions";
import type { ExecutionEnginePreference } from "@/core/realtime/execution-policy";

export const DESKTOP_EXECUTION_ENGINE_STORAGE_KEY =
  "echo:desktop-execution-engine";

const DESKTOP_ENGINE_OPTIONS: ReadonlyArray<{
  id: ExecutionEnginePreference;
  label: string;
}> = [
  { id: "auto", label: "自动" },
  { id: "antigravity", label: "AGY" },
  { id: "echo", label: "Echo" },
  { id: "codex", label: "Codex" },
];

export function readDesktopExecutionEngine(): ExecutionEnginePreference {
  try {
    const raw =
      typeof localStorage !== "undefined"
        ? localStorage.getItem(DESKTOP_EXECUTION_ENGINE_STORAGE_KEY)
        : null;
    if (
      raw === "auto" ||
      raw === "antigravity" ||
      raw === "echo" ||
      raw === "codex"
    ) {
      return raw;
    }
  } catch {
    /* Optional browser storage. */
  }
  return "auto";
}

function DesktopEnginePicker() {
  const [engine, setEngine] = useState<ExecutionEnginePreference>(
    readDesktopExecutionEngine,
  );
  return (
    <select
      data-testid="desktop-engine-selector"
      aria-label="选择执行引擎"
      title="选择桌面直发任务的默认执行引擎（自动模式下会在 Codex / 原生额度异常时自动回退至 AGY）"
      value={engine}
      onChange={(event) => {
        const next = event.currentTarget.value as ExecutionEnginePreference;
        setEngine(next);
        try {
          if (typeof localStorage !== "undefined") {
            localStorage.setItem(DESKTOP_EXECUTION_ENGINE_STORAGE_KEY, next);
          }
        } catch {
          /* Optional browser storage. */
        }
      }}
      className="h-6 cursor-pointer rounded-md border border-transparent bg-transparent px-1.5 text-xs font-medium text-foreground/78 outline-none transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:border-core/40 focus-visible:ring-1 focus-visible:ring-core/30 dark:text-white/80 dark:hover:bg-white/[0.08]"
    >
      {DESKTOP_ENGINE_OPTIONS.map((option) => (
        <option
          key={option.id}
          value={option.id}
          className="bg-popover text-popover-foreground"
        >
          {option.label}
        </option>
      ))}
    </select>
  );
}
import {
  DesktopAutomationTargetPicker,
  type DesktopAutomationBinding,
} from "./desktop-automation-target-picker";
import type { InstantDesktopAction, IntentPlanStep } from "./intent-actions";
import { AgentMenuAvatar } from "./intent/intent-agent-avatar";
import type {
  DesktopAgentOption,
  DesktopMode,
  DesktopTheme,
} from "./intent/intent-surface-helpers";

interface IntentPlanPreviewProps {
  theme: DesktopTheme;
  planPreview: readonly IntentPlanStep[];
  skippedStepIds: ReadonlySet<string>;
  onToggleStep: (stepId: string) => void;
  onDispatch: () => void;
  onDismiss: () => void;
}

export function IntentPlanPreview({
  theme,
  planPreview,
  skippedStepIds,
  onToggleStep,
  onDispatch,
  onDismiss,
}: IntentPlanPreviewProps) {
  return (
    <div
      data-testid="intent-plan-preview"
      className={cn(
        "mt-2.5 rounded-xl border px-3 py-2 text-left text-xs",
        theme === "theme-white"
          ? "border-black/8 bg-black/[0.03] text-foreground"
          : "border-white/12 bg-white/[0.05] text-foreground",
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-micro font-semibold text-core">
          <ListChecksIcon className="size-3.5" aria-hidden />
          <span>
            执行步骤预览（
            {planPreview.filter((s) => !skippedStepIds.has(s.id)).length}/
            {planPreview.length} 步 · 点击可跳过或保留）
          </span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onDispatch}
            className="rounded-md bg-core/15 px-2 py-0.5 text-micro font-semibold text-core transition-colors hover:bg-core/25"
          >
            按此步骤执行
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-md px-1.5 py-0.5 text-micro text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
          >
            收起
          </button>
        </div>
      </div>
      <ol className="flex flex-wrap items-center gap-1.5">
        {planPreview.map((step, index) => {
          const skipped = skippedStepIds.has(step.id);
          return (
            <li key={step.id}>
              <button
                type="button"
                aria-pressed={!skipped}
                onClick={() => onToggleStep(step.id)}
                title={
                  skipped
                    ? `点击重新包含步骤：${step.title}`
                    : `点击跳过步骤：${step.title}`
                }
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-micro transition-all",
                  skipped
                    ? "border-dashed border-black/15 bg-black/[0.02] text-muted-foreground opacity-55 line-through dark:border-white/15"
                    : "border-black/8 bg-white/65 text-foreground hover:border-core/45 dark:border-white/12 dark:bg-black/25",
                )}
              >
                <span className="font-mono text-micro font-semibold text-core">
                  {skipped ? "已跳过" : `${index + 1}.`}
                </span>
                <span>{step.title}</span>
                <span className="rounded bg-black/5 px-1 py-0.2 text-micro text-muted-foreground dark:bg-white/10">
                  {step.capability}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

interface IntentComposerFooterProps {
  mode: DesktopMode;
  agents: readonly DesktopAgentOption[];
  selectedAgent: DesktopAgentOption | null;
  isAgentMenuOpen: boolean;
  setIsAgentMenuOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  agentMenuRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  onSelectAgent: (agentId: string) => void;
  automationBinding: DesktopAutomationBinding;
  onAutomationBindingChange?: (binding: DesktopAutomationBinding) => void;
  onAttachAppshot: (files: File[]) => void;
  onOpenOperatorPip?: () => void;
  onOpenComputerConsole?: () => void;
  onOpenBrowser?: () => void;
  onOpenAutomationSetup?: () => void;
  instantAction: InstantDesktopAction | null;
  executionTrack: ExecutionTrackSummary;
  showTrackLabel: boolean;
  onOpenMemorySentinel?: () => void;
  canShowPermissionIndicator: boolean;
  permissionMode: string | undefined;
  onPermissionModeChange: (mode: PermissionMode) => void;
}

export function IntentComposerFooter({
  mode,
  agents,
  selectedAgent,
  isAgentMenuOpen,
  setIsAgentMenuOpen,
  agentMenuRef,
  inputRef,
  onSelectAgent,
  automationBinding,
  onAutomationBindingChange,
  onAttachAppshot,
  onOpenOperatorPip,
  onOpenComputerConsole,
  onOpenBrowser,
  onOpenAutomationSetup,
  instantAction,
  executionTrack,
  showTrackLabel,
  onOpenMemorySentinel,
  canShowPermissionIndicator,
  permissionMode,
  onPermissionModeChange,
}: IntentComposerFooterProps) {
  return (
    <div className="relative mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2 opacity-60 transition-opacity duration-200 group-hover/composer:opacity-100 group-focus-within/composer:opacity-100 dark:border-white/[0.08]">
      <div
        className="relative flex flex-wrap items-center gap-2"
        ref={agentMenuRef}
      >
        <button
          type="button"
          data-testid="agent-selector-trigger"
          onClick={() => setIsAgentMenuOpen((v) => !v)}
          className={cn(
            "group inline-flex cursor-pointer select-none items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-foreground/85 transition-colors hover:bg-black/[0.05] hover:text-foreground active:scale-95 dark:hover:bg-white/[0.08]",
            isAgentMenuOpen && "bg-core/10 text-core",
          )}
          aria-label={`选择 Agent：${selectedAgent?.name ?? "默认 Agent"}`}
          aria-haspopup="menu"
          aria-expanded={isAgentMenuOpen}
        >
          <AgentMenuAvatar
            agent={selectedAgent}
            sizeClassName="size-4"
            iconClassName="size-3.5"
          />
          <span className="font-semibold">
            {selectedAgent?.name ?? "默认 Agent"}
          </span>
          <ChevronDownIcon
            className={cn(
              "size-3 text-muted-foreground transition-transform duration-200",
              isAgentMenuOpen && "rotate-180 text-core",
            )}
          />
        </button>

        {isAgentMenuOpen && (
          <div
            role="menu"
            aria-label="Agent 选择菜单"
            className={cn(
              "absolute left-0 z-50 max-h-[380px] w-80 overflow-y-auto rounded-2xl border p-1.5 text-left backdrop-blur-xl",
              // The composer docks to the top of the screen in the
              // workspace mode, so the menu opens downward there.
              mode === "workspace" ? "top-full mt-2" : "bottom-full mb-2",
              "border-border bg-card/95 text-foreground shadow-[var(--echo-shadow-raised)]",
            )}
          >
            {agents.length === 0 ? (
              <p className="px-3 py-2.5 text-xs leading-5 text-muted-foreground">
                暂时读不到 Agent 名册，任务会交给工作台的默认 Agent。
              </p>
            ) : (
              agents.map((agent) => {
                const checked = agent.id === selectedAgent?.id;
                return (
                  <button
                    key={agent.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={checked}
                    onClick={() => {
                      onSelectAgent(agent.id);
                      setIsAgentMenuOpen(false);
                      inputRef.current?.focus();
                    }}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors",
                      checked
                        ? "bg-core/10 text-core"
                        : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
                    )}
                  >
                    <AgentMenuAvatar
                      agent={agent}
                      sizeClassName="mt-0.5 size-7"
                      iconClassName="mt-0.5 size-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">
                        {agent.name}
                      </span>
                      {agent.description && (
                        <span className="mt-0.5 line-clamp-2 text-[12px] leading-4 text-muted-foreground">
                          {agent.description}
                        </span>
                      )}
                    </span>
                    {checked && <CheckIcon className="mt-1 size-3.5 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        )}

        <span
          aria-hidden
          className="h-3 w-px bg-black/10 dark:bg-white/12"
        />

        {onAutomationBindingChange && (
          <>
            <DesktopAutomationTargetPicker
              value={automationBinding}
              onChange={onAutomationBindingChange}
              onAttachAppshot={(file, target) => {
                onAttachAppshot([file]);
                if (target) {
                  onAutomationBindingChange({ kind: "target", target });
                }
              }}
              onOpenLivePip={onOpenOperatorPip}
              onOpenComputerConsole={onOpenComputerConsole}
              onOpenBrowser={onOpenBrowser}
              onOpenAutomationSetup={onOpenAutomationSetup}
              placementMode={mode}
            />
            <span
              aria-hidden
              className="h-3 w-px bg-black/10 dark:bg-white/12"
            />
          </>
        )}

        <span
          data-testid="intent-execution-track"
          title={instantAction ? instantAction.label : executionTrack.detail}
          className={cn(
            "inline-flex items-center gap-1.5 text-micro font-normal",
            instantAction
              ? "text-amber-600 dark:text-amber-300"
              : automationBinding?.kind === "work-computer" ||
                  (automationBinding?.kind === "target" &&
                    automationBinding.target.kind === "desktop_window")
                ? "text-cyan-600 dark:text-cyan-300"
                : automationBinding?.kind === "target"
                  ? "text-warning"
                  : executionTrack.track === "sandbox-web"
                    ? "text-warning"
                    : executionTrack.track === "device-gui"
                      ? "text-cyan-600 dark:text-cyan-300"
                      : "text-foreground/72 dark:text-white/75",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              instantAction
                ? "bg-amber-400"
                : automationBinding?.kind === "work-computer" ||
                    (automationBinding?.kind === "target" &&
                      automationBinding.target.kind === "desktop_window")
                  ? "bg-cyan-400"
                  : automationBinding?.kind === "target"
                    ? "bg-warning"
                    : executionTrack.track === "sandbox-web"
                      ? "bg-warning"
                      : executionTrack.track === "device-gui"
                        ? "bg-cyan-400"
                        : "bg-core/80",
            )}
          />
          <span
            className={cn(
              "inline-block max-w-[220px] truncate whitespace-nowrap transition-opacity duration-200",
              showTrackLabel
                ? "opacity-100"
                : "opacity-80 group-focus-within/composer:opacity-100",
            )}
          >
            {instantAction
              ? "本地直连 · 零延迟"
              : automationBinding?.kind === "work-computer"
                ? "Echo 隔离电脑 · 独占窗口"
                : automationBinding?.kind === "target" &&
                    automationBinding.target.kind === "browser_tab"
                  ? "浏览器中继 · 实时操控"
                  : automationBinding?.kind === "target"
                    ? "桌面 UIA · 窗口绑定"
                    : executionTrack.label}
          </span>
        </span>
      </div>

      <div className="flex items-center gap-1">
        <DesktopEnginePicker />
        {onOpenMemorySentinel && (
          <button
            type="button"
            data-testid="open-memory-sentinel"
            onClick={onOpenMemorySentinel}
            aria-label="记忆与守卫"
            className="inline-flex size-7 items-center justify-center rounded-lg text-foreground/72 transition-colors hover:bg-black/[0.05] hover:text-foreground dark:text-white/75 dark:hover:bg-white/[0.08]"
            title="记忆与守卫 · 管理个人/家庭双层白盒记忆、Sentinel 污点守卫与代理符号凭证"
          >
            <ShieldCheckIcon className="size-3.5" aria-hidden />
            <span className="sr-only">记忆与守卫</span>
          </button>
        )}

        {canShowPermissionIndicator && (
          <PermissionIndicator
            compact
            mode={normalizePermissionMode(permissionMode)}
            onModeChange={onPermissionModeChange}
          />
        )}
      </div>
    </div>
  );
}
