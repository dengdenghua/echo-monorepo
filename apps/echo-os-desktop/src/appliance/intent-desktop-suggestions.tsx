import { useId, useRef, useState, type ReactNode } from "react";
import {
  ChevronDownIcon,
  FolderOpenIcon,
  HardDriveIcon,
  ImagesIcon,
  ListChecksIcon,
  type LucideIcon,
  PenLineIcon,
  PinIcon,
  SparklesIcon,
  TvIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { CrossScreenHandoff } from "@/core/ambient";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { AmbientContextRack } from "./intent/ambient-context-rack";
import type {
  DesktopMode,
  DesktopTheme,
  IntentSuggestion,
} from "./intent/intent-surface-helpers";
import type { ProactiveWhisper } from "./proactive-ambient-engine";
import { ProactiveAmbientWhisper } from "./proactive-ambient-whisper";

const starterIcons: Partial<
  Record<IntentSuggestion["icon"]["icon"], LucideIcon>
> = {
  folder: FolderOpenIcon,
  flower: ImagesIcon,
  drive: HardDriveIcon,
  quill: PenLineIcon,
  checklist: ListChecksIcon,
};

function SuggestionIcon({ example }: { example: IntentSuggestion }) {
  const Icon =
    example.source === "pinned"
      ? PinIcon
      : (starterIcons[example.icon.icon] ?? SparklesIcon);
  return <Icon className="size-4" aria-hidden />;
}

function AmbientDisclosure({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="intent-insights"
      onKeyDown={(event) => {
        if (open && event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="intent-insights-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((current) => !current)}
        title={title}
      >
        <span aria-hidden />
        <span className="truncate">{open ? "收起动态" : title}</span>
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
      </button>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

interface IntentDesktopSuggestionsProps {
  mode: DesktopMode;
  theme: DesktopTheme;
  dedupedSuggestions: readonly IntentSuggestion[];
  visibleSuggestionLimit: number;
  onApplyExample: (example: IntentSuggestion) => void;
  onDispatchExample: (example: IntentSuggestion) => void;
  onRemovePinnedIntent: (pinnedId: string) => void;
  onDismissSuggestion?: (suggestion: IntentSuggestion) => void;
  showProactiveWhisper: boolean;
  proactiveWhisper: ProactiveWhisper | null;
  proactiveInsightsRefreshing: boolean;
  onExecuteWhisper: (whisper: ProactiveWhisper) => void;
  onEditWhisper: (whisper: ProactiveWhisper) => void;
  onDismissWhisper: (whisper: ProactiveWhisper) => void;
  onRefreshProactiveInsights?: () => void;
  hasPurePulseTask: boolean;
  ambientContextCards: readonly ProactiveWhisper[];
  onInspectTask: (taskId: string) => void;
  incomingHandoffs?: readonly CrossScreenHandoff[];
  onAcceptHandoff?: (handoff: CrossScreenHandoff) => void;
  onDismissHandoff?: (handoffId: string) => void;
}

export function IntentDesktopSuggestions({
  mode,
  theme,
  dedupedSuggestions,
  visibleSuggestionLimit,
  onApplyExample,
  onDispatchExample,
  onRemovePinnedIntent,
  onDismissSuggestion,
  showProactiveWhisper,
  proactiveWhisper,
  proactiveInsightsRefreshing,
  onExecuteWhisper,
  onEditWhisper,
  onDismissWhisper,
  onRefreshProactiveInsights,
  hasPurePulseTask,
  ambientContextCards,
  onInspectTask,
  incomingHandoffs,
  onAcceptHandoff,
  onDismissHandoff,
}: IntentDesktopSuggestionsProps) {
  const whisper = showProactiveWhisper ? proactiveWhisper : null;
  const cards = mode === "pure" && hasPurePulseTask ? [] : ambientContextCards;
  const insights = (
    <>
      {whisper && (
        <ProactiveAmbientWhisper
          whisper={whisper}
          theme={theme}
          refreshing={proactiveInsightsRefreshing}
          onExecute={onExecuteWhisper}
          onEdit={onEditWhisper}
          onDismiss={onDismissWhisper}
          onRefreshInsights={onRefreshProactiveInsights}
        />
      )}
      {cards.length > 0 && (
        <AmbientContextRack
          cards={cards}
          theme={theme}
          onExecute={onExecuteWhisper}
          onEdit={onEditWhisper}
          onInspectTask={onInspectTask}
          onDismiss={onDismissWhisper}
        />
      )}
    </>
  );
  const lead = whisper ?? cards[0];
  const urgent = [whisper, ...cards].some(
    (item) =>
      item &&
      (item.priority >= 80 ||
        ["handoff", "health", "recovery"].includes(item.category)),
  );
  return (
    <>
      <div
        className="intent-starters mt-3 flex flex-wrap items-center justify-center gap-2"
        role="group"
        aria-label="起步示例"
      >
        {dedupedSuggestions.slice(0, visibleSuggestionLimit).map((example) => (
          <div
            key={example.pinnedId ?? example.ambientId ?? example.label}
            className={cn(
              "intent-starter inline-flex items-center overflow-hidden rounded-full border backdrop-blur-xl transition-all",
              example.source === "pinned"
                ? theme === "theme-white"
                  ? "border-violet-400/50 bg-white/66 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_4px_14px_rgba(109,40,217,0.12)]"
                  : "border-violet-300/35 bg-violet-400/[0.14] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
                : example.source === "ambient"
                  ? theme === "theme-white"
                    ? "border-core/40 bg-white/62 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_4px_14px_rgba(37,99,235,0.12)]"
                    : "border-cyan-300/30 bg-cyan-400/[0.12] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
                  : theme === "theme-white"
                    ? "border-white/65 bg-white/50 text-foreground/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_4px_14px_rgba(12,28,52,0.10)]"
                    : "border-white/14 bg-white/[0.08] text-foreground/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]",
            )}
          >
            <button
              type="button"
              onClick={() => onApplyExample(example)}
              title={`${example.prompt}（点击填入意图框）`}
              className="inline-flex items-center gap-1.5 py-1 pl-2.5 pr-2 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
            >
              <span aria-hidden="true" className="flex shrink-0 items-center">
                {mode === "pure" ? (
                  <SuggestionIcon example={example} />
                ) : (
                  <EchoAppIcon
                    icon={example.icon.icon}
                    variant="square"
                    className="size-4"
                  />
                )}
              </span>
              <span className="intent-label">{example.label}</span>
              {example.badge && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "rounded-full px-1.5 py-0.2 text-micro font-semibold",
                    example.source === "pinned"
                      ? "bg-violet-500/15 text-violet-700 dark:text-violet-200"
                      : "bg-core/15 text-core",
                  )}
                >
                  {example.badge}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onDispatchExample(example)}
              aria-label={`立即执行 ${example.label}`}
              title={`立即执行：${example.label}`}
              className="intent-run inline-flex items-center border-l border-black/10 px-2 py-1 text-micro font-semibold text-core transition-colors hover:bg-core/15 dark:border-white/14"
            >
              <ZapIcon className="size-3" aria-hidden />
            </button>
            {example.source === "pinned" && example.pinnedId && (
              <button
                type="button"
                onClick={() => onRemovePinnedIntent(example.pinnedId!)}
                aria-label={`取消固定 ${example.label}`}
                title="移除该固定工作流"
                className="inline-flex items-center border-l border-black/10 px-1.5 py-1 text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:border-white/14 dark:hover:bg-white/10"
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            )}
            {example.source === "ambient" && onDismissSuggestion && (
              <button
                type="button"
                onClick={() => onDismissSuggestion(example)}
                aria-label={`忽略建议 ${example.label}`}
                title="暂时忽略这条主动提案"
                className="inline-flex items-center border-l border-black/10 px-1.5 py-1 text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:border-white/14 dark:hover:bg-white/10"
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>

      {mode === "pure" && lead && !urgent ? (
        <AmbientDisclosure title={lead.title}>{insights}</AmbientDisclosure>
      ) : mode === "pure" && urgent && whisper ? (
        <>
          <ProactiveAmbientWhisper
            whisper={whisper}
            theme={theme}
            refreshing={proactiveInsightsRefreshing}
            onExecute={onExecuteWhisper}
            onEdit={onEditWhisper}
            onDismiss={onDismissWhisper}
            onRefreshInsights={onRefreshProactiveInsights}
          />
          {cards.length > 0 && (
            <AmbientDisclosure title={`还有 ${cards.length} 项待续接建议`}>
              <AmbientContextRack
                cards={cards}
                theme={theme}
                onExecute={onExecuteWhisper}
                onEdit={onEditWhisper}
                onInspectTask={onInspectTask}
                onDismiss={onDismissWhisper}
              />
            </AmbientDisclosure>
          )}
        </>
      ) : mode === "pure" && urgent && !whisper && cards.length > 1 ? (
        <>
          <AmbientContextRack
            cards={cards.slice(0, 1)}
            theme={theme}
            onExecute={onExecuteWhisper}
            onEdit={onEditWhisper}
            onInspectTask={onInspectTask}
            onDismiss={onDismissWhisper}
          />
          <AmbientDisclosure title={`还有 ${cards.length - 1} 项待续接建议`}>
            <AmbientContextRack
              cards={cards.slice(1)}
              theme={theme}
              onExecute={onExecuteWhisper}
              onEdit={onEditWhisper}
              onInspectTask={onInspectTask}
              onDismiss={onDismissWhisper}
            />
          </AmbientDisclosure>
        </>
      ) : (
        insights
      )}

      {incomingHandoffs && incomingHandoffs.length > 0 && (
        <div
          data-testid="desktop-tv-handoff-banner"
          data-desktop-interactive
          className={cn(
            "mt-3 flex w-full flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-4 py-2.5 text-left text-xs backdrop-blur-xl",
            theme === "theme-white"
              ? "border-white/75 bg-white/72 text-foreground shadow-[0_12px_28px_-10px_rgba(12,28,52,0.18)]"
              : "border-white/16 bg-card/78 text-foreground shadow-[0_14px_32px_-10px_rgba(0,0,0,0.5)]",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <TvIcon className="size-4 shrink-0 text-core" aria-hidden />
            <span className="truncate font-medium">
              {`来自客厅大屏的接力：${incomingHandoffs[0]!.title}`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onAcceptHandoff?.(incomingHandoffs[0]!)}
              className="rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
            >
              继续处理
            </button>
            <button
              type="button"
              onClick={() => onDismissHandoff?.(incomingHandoffs[0]!.id)}
              className="rounded-lg border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
            >
              忽略
            </button>
          </div>
        </div>
      )}
    </>
  );
}
