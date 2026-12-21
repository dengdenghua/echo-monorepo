import {
  BookOpenIcon,
  CrosshairIcon,
  FlagIcon,
  LayersIcon,
  ListTodoIcon,
  MapIcon,
  Maximize2Icon,
  Minimize2Icon,
  MonitorIcon,
  PuzzleIcon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import type {
  ClipboardEventHandler,
  Dispatch,
  KeyboardEventHandler,
  RefObject,
  SetStateAction,
} from "react";

import type {
  ComposerCapabilityRef,
  ComposerCommandMode,
} from "@/core/threads/composer-capability-refs";
import { useI18n } from "@/core/i18n/hooks";
import { workbenchUxCopy } from "@/core/i18n/locales/workbench-ux";
import { cn } from "@/lib/utils";

export interface ComposerEditorSectionProps {
  composerRefs: ComposerCapabilityRef[];
  pluginNameById: Map<string, string>;
  onRemoveCapabilityRef: (ref: ComposerCapabilityRef) => void;
  activeComposerMode: ComposerCommandMode | undefined;
  showExpandToggle: boolean;
  editorExpanded: boolean;
  setEditorExpanded: Dispatch<SetStateAction<boolean>>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean | undefined;
  placeholder: string | undefined;
  visibleDraft: string;
  onChangeVisibleDraft: (next: string) => void;
  onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>;
  onPaste: ClipboardEventHandler<HTMLTextAreaElement>;
  quoteText: string;
  onClearQuote: () => void;
}

/**
 * Capability rail + command-mode prefix + expandable textarea + quote strip
 * inside the chat composer card.
 */
export function ComposerEditorSection({
  composerRefs,
  pluginNameById,
  onRemoveCapabilityRef,
  activeComposerMode,
  showExpandToggle,
  editorExpanded,
  setEditorExpanded,
  textareaRef,
  disabled,
  placeholder,
  visibleDraft,
  onChangeVisibleDraft,
  onKeyDown,
  onPaste,
  quoteText,
  onClearQuote,
}: ComposerEditorSectionProps) {
  const { t, locale } = useI18n();
  const uxCopy = workbenchUxCopy(locale);

  return (
    <>
      <div className="flex min-w-0 items-start">
        {composerRefs.length > 0 ? (
          <div
            data-testid="composer-capability-rail"
            className="flex max-w-[45%] shrink-0 items-center gap-1.5 overflow-x-auto pl-3 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {composerRefs.map((ref) => {
              const key = `${ref.type}:${ref.id}`;
              const isPlugin = ref.type === "plugin";
              const isSkill = ref.type === "skill";
              const label = isPlugin
                ? (pluginNameById.get(ref.id) ?? ref.id)
                : isSkill
                  ? ref.id
                  : ref.id === "chrome"
                    ? "Chrome"
                    : ref.id === "computer"
                      ? "同屏共驾"
                      : ref.id === "guide"
                        ? "同屏指引"
                        : "Browser";
              return (
                <span
                  key={key}
                  data-testid={`composer-capability-${ref.type}-${ref.id}`}
                  className="inline-flex h-6 max-w-48 shrink-0 items-center gap-1 rounded-md bg-core/10 px-1.5 text-xs font-semibold text-core"
                >
                  {isPlugin ? (
                    <PuzzleIcon className="size-3.5" />
                  ) : isSkill ? (
                    <BookOpenIcon className="size-3.5" />
                  ) : ref.id === "guide" ? (
                    <CrosshairIcon className="size-3.5" />
                  ) : (
                    <MonitorIcon className="size-3.5" />
                  )}
                  <span className="truncate">{label}</span>
                  <button
                    type="button"
                    className="-mr-0.5 grid size-4 shrink-0 place-items-center rounded-sm opacity-60 transition-opacity hover:bg-current/10 hover:opacity-100"
                    aria-label={t.chatInputBox.removeCapability(label)}
                    onClick={() => onRemoveCapabilityRef(ref)}
                  >
                    <XIcon className="size-3" />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}
        <div className="composer-editor relative min-w-0 flex-1">
          {activeComposerMode ? (
            <span
              data-testid="composer-command-prefix"
              className="pointer-events-none absolute left-3 top-2.5 z-10 inline-flex items-center gap-1 text-sm font-bold leading-snug text-core"
            >
              {activeComposerMode === "project" ? (
                <FlagIcon className="size-4" />
              ) : activeComposerMode === "orchestrator" ? (
                <LayersIcon className="size-4" />
              ) : activeComposerMode === "goal" ? (
                <TargetIcon className="size-4" aria-hidden="true" />
              ) : activeComposerMode === "plan" ? (
                <MapIcon className="size-4" />
              ) : (
                <ListTodoIcon className="size-4" />
              )}
              {activeComposerMode === "project"
                ? "Milestone"
                : activeComposerMode === "orchestrator"
                  ? "Orchestrator"
                  : activeComposerMode === "goal"
                    ? "Goal"
                    : activeComposerMode === "plan"
                      ? "Plan"
                      : "Spec"}
            </span>
          ) : null}
          {showExpandToggle ? (
            <button
              type="button"
              data-testid="composer-expand-toggle"
              aria-pressed={editorExpanded}
              aria-label={
                editorExpanded ? uxCopy.collapseEditor : uxCopy.expandEditor
              }
              title={
                editorExpanded ? uxCopy.collapseEditor : uxCopy.expandEditor
              }
              onClick={() => {
                setEditorExpanded((prev) => !prev);
                window.setTimeout(() => textareaRef.current?.focus(), 0);
              }}
              className="absolute top-2 right-2 z-10 flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              {editorExpanded ? (
                <Minimize2Icon className="size-3.5" aria-hidden="true" />
              ) : (
                <Maximize2Icon className="size-3.5" aria-hidden="true" />
              )}
            </button>
          ) : null}
          <textarea
            data-testid="chat-composer-input"
            ref={textareaRef}
            disabled={Boolean(disabled)}
            placeholder={
              composerRefs.length > 0
                ? ""
                : (placeholder ?? t.inputBox.placeholder)
            }
            aria-label={placeholder ?? t.inputBox.placeholder}
            value={visibleDraft}
            onChange={(e) => onChangeVisibleDraft(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            className={cn(
              "min-h-14 w-full resize-none overflow-y-auto bg-transparent pb-1.5 pt-3.5 text-[15px] leading-relaxed outline-none [field-sizing:content] placeholder:text-muted-foreground disabled:opacity-60",
              editorExpanded ? "min-h-48 max-h-[45vh]" : "max-h-56",
              activeComposerMode === "orchestrator"
                ? "pl-[8.5rem]"
                : activeComposerMode === "project"
                  ? "pl-[7.5rem]"
                  : activeComposerMode
                    ? "pl-[5.25rem]"
                    : composerRefs.length > 0
                      ? "pl-1.5"
                      : "pl-4",
              showExpandToggle ? "pr-9" : "pr-3",
            )}
          />
        </div>
      </div>
      {quoteText && (
        <div
          data-testid="composer-quote"
          className="mx-3 mb-2 flex min-w-0 items-center gap-2 border-l-2 border-muted-foreground/20 pl-2 text-xs text-muted-foreground"
        >
          <span className="min-w-0 flex-1 truncate" title={quoteText}>
            {quoteText}
          </span>
          <button
            type="button"
            data-testid="composer-remove-quote"
            aria-label={t.conversation.removeQuote}
            onClick={onClearQuote}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <XIcon className="size-3" />
          </button>
        </div>
      )}
    </>
  );
}
