import {
  ArrowUpIcon,
  AudioLinesIcon,
  FlagIcon,
  Loader2Icon,
  PaperclipIcon,
  PlayIcon,
  SquareIcon,
  TargetIcon,
} from "lucide-react";
import type { ComponentProps, Dispatch, ReactNode, RefObject, SetStateAction } from "react";

import type { PermissionMode } from "@/core/permissions";
import type {
  ComposerCapabilityRef,
  ComposerCommandMode,
} from "@/core/threads/composer-capability-refs";
import { useI18n } from "@/core/i18n/hooks";
import { workspaceInteractionsCopy } from "@/core/i18n/locales/workspace-interactions";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";
import { cn } from "@/lib/utils";
import type { ChatInputBoxProps } from "../chat-input-box";
import { type PickerModel } from "../model-picker";
import { PermissionIndicator } from "../permission-indicator";
import { PreviewRefreshIndicator } from "../preview-refresh-indicator";
import { ComposerModelControl } from "./ComposerModelControl";
import type { ComputerPlanKind } from "./useComposerComputerPlan";
import { ComposerToolsMenu } from "./ComposerToolsMenu";
import { DesktopModeControl } from "./DesktopModeControl";
import { StreamingSendActions } from "./StreamingSendActions";
import { OPEN_SKYDIVE_MINI_EVENT } from "../realtime/skydive-mini-pill";
import type {
  PendingContextFile,
  WorkspaceFileInjectionDetail,
} from "./helpers";

export interface ComposerFooterProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  contextFileInputRef: RefObject<HTMLInputElement | null>;
  imageInputRef: RefObject<HTMLInputElement | null>;
  handleUploadMaterials: (files: FileList | null) => Promise<void>;
  handleSelectFiles: (files: FileList | null | undefined) => void;
  onCompareFiles?: () => void;
  addPendingImages: (
    files: File[] | FileList | null | undefined,
    options?: { sourceLabel?: string | null },
  ) => void;
  toolsMenuOpen: boolean;
  setToolsMenuOpen: Dispatch<SetStateAction<boolean>>;
  setSkillSearch: Dispatch<SetStateAction<string>>;
  isBusy: boolean;
  isPending: boolean;
  status: ChatInputBoxProps["status"];
  disabled: boolean | undefined;
  toolsMenuTitle: string;
  toolsMenuLabel: string;
  automationTarget: ChatInputBoxProps["automationTarget"];
  onAutomationTargetChange: ChatInputBoxProps["onAutomationTargetChange"];
  capturingAppshot: boolean;
  addCurrentWindowAppshot: () => Promise<void>;
  workDir: string | undefined;
  workspaceLabel: string;
  threadId: string | undefined;
  addPendingWorkspaceFile: (detail: WorkspaceFileInjectionDetail) => void;
  insertCommandModeMarker: (mode: ComposerCommandMode) => void;
  insertBrowserSurface: () => void;
  insertChromeSurface: () => void;
  insertComputerSurface?: () => void;
  onComputerPlan?: (kind: ComputerPlanKind) => void;
  insertGuideSurface?: () => void;
  activeDesktopSurface?: "computer" | "guide" | null;
  onSelectDesktopSurface?: (surface: "computer" | "guide" | null) => void;
  pluginsLoading: boolean;
  pluginsError: unknown;
  enabledPlugins: ComponentProps<typeof ComposerToolsMenu>["enabledPlugins"];
  skillsLoading: boolean;
  skillsError: unknown;
  enabledSkills: ComponentProps<typeof ComposerToolsMenu>["enabledSkills"];
  skillSearch: string;
  insertCapabilityRef: (ref: ComposerCapabilityRef) => void;
  openHubCatalog: (tab: "plugins" | "skills", view?: "installed" | "all") => void;
  isGroupConversation: boolean;
  projectCapabilityEnabled: boolean;
  onProjectCapabilityAction: ChatInputBoxProps["onProjectCapabilityAction"];
  groupTaskStrategy: NonNullable<ChatInputBoxProps["groupTaskStrategy"]>;
  onGroupTaskStrategyChange: ChatInputBoxProps["onGroupTaskStrategyChange"];
  canUseDeepResearch: boolean;
  setResearchConfigOpen: Dispatch<SetStateAction<boolean>>;
  resolvedPermissionMode: PermissionMode;
  onPermissionModeChange: ChatInputBoxProps["onPermissionModeChange"];
  activeLongTaskMode: Extract<ComposerCommandMode, "goal" | "project"> | undefined;
  clearLongTaskMode: () => void;
  responseModeControl: ReactNode;
  executionEngineControl: ReactNode;
  executionEngine: ChatInputBoxProps["executionEngine"];
  executionEngineReady: ChatInputBoxProps["executionEngineReady"];
  onExecutionEngineChange: ChatInputBoxProps["onExecutionEngineChange"];
  modelProfileControl: boolean;
  pickerModels: PickerModel[];
  modelName: string | undefined;
  selectedModelName: string | undefined;
  onModelChange: ChatInputBoxProps["onModelChange"];
  onModelSwitchNotice: ChatInputBoxProps["onModelSwitchNotice"];
  applyNativeModelChange: (name: string) => void;
  reasoningEffort: ChatInputBoxProps["reasoningEffort"];
  onReasoningEffortChange: ChatInputBoxProps["onReasoningEffortChange"];
  hasDraftPayload: boolean;
  submissionBlocked: boolean;
  connectionBlockedLabel: string;
  pendingImages: File[];
  pendingFiles: PendingContextFile[];
  onSubmit: () => void;
  onQueueLater: () => void;
  onStop: ChatInputBoxProps["onStop"];
  onResume: ChatInputBoxProps["onResume"];
  isStopping: boolean;
  isDeepResearchMode: boolean;
  uploadsBusy: boolean;
  uploadsFailed: boolean;
}

/**
 * Hidden file inputs plus the bottom composer toolbar: tools menu, attach
 * button, permission indicator, runtime/model controls, and send/stop/resume.
 */
export function ComposerFooter({
  fileInputRef,
  contextFileInputRef,
  imageInputRef,
  handleUploadMaterials,
  handleSelectFiles,
  onCompareFiles,
  addPendingImages,
  toolsMenuOpen,
  setToolsMenuOpen,
  setSkillSearch,
  isBusy,
  isPending,
  status,
  disabled,
  toolsMenuTitle,
  toolsMenuLabel,
  automationTarget,
  onAutomationTargetChange,
  capturingAppshot,
  addCurrentWindowAppshot,
  workDir,
  workspaceLabel,
  threadId,
  addPendingWorkspaceFile,
  insertCommandModeMarker,
  insertBrowserSurface,
  insertChromeSurface,
  insertComputerSurface,
  onComputerPlan,
  insertGuideSurface,
  activeDesktopSurface,
  onSelectDesktopSurface,
  pluginsLoading,
  pluginsError,
  enabledPlugins,
  skillsLoading,
  skillsError,
  enabledSkills,
  skillSearch,
  insertCapabilityRef,
  openHubCatalog,
  isGroupConversation,
  projectCapabilityEnabled,
  onProjectCapabilityAction,
  groupTaskStrategy,
  onGroupTaskStrategyChange,
  canUseDeepResearch,
  setResearchConfigOpen,
  resolvedPermissionMode,
  onPermissionModeChange,
  activeLongTaskMode,
  clearLongTaskMode,
  responseModeControl,
  executionEngineControl,
  executionEngine,
  executionEngineReady,
  onExecutionEngineChange,
  modelProfileControl,
  pickerModels,
  modelName,
  selectedModelName,
  onModelChange,
  onModelSwitchNotice,
  applyNativeModelChange,
  reasoningEffort,
  onReasoningEffortChange,
  hasDraftPayload,
  submissionBlocked,
  connectionBlockedLabel,
  pendingImages,
  pendingFiles,
  onSubmit,
  onQueueLater,
  onStop,
  onResume,
  isStopping,
  isDeepResearchMode,
  uploadsBusy,
  uploadsFailed,
}: ComposerFooterProps) {
  const { t, locale } = useI18n();
  const { attachFiles } = workspaceInteractionsCopy(locale);
  const sendLabel = t.chatInputBox.send;
  const stopLabel = t.chatInputBox.stop;
  const activeStopLabel = isStopping ? t.chatInputBox.stopping : stopLabel;
  const hasAnyPayload =
    hasDraftPayload || pendingImages.length > 0 || pendingFiles.length > 0;
  const voiceIsPrimary =
    !hasAnyPayload && status !== "streaming" && !onResume;
  const isZh = locale.toLowerCase().startsWith("zh");
  const voiceLabel = isZh ? "实时语音对话 (Alt+V)" : "Live voice (Alt+V)";

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void handleUploadMaterials(event.target.files)}
      />
      <input
        ref={contextFileInputRef}
        data-testid="chat-device-file-input"
        type="file"
        multiple
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          handleSelectFiles(event.target.files);
          if (contextFileInputRef.current) {
            contextFileInputRef.current.value = "";
          }
        }}
      />
      <input
        ref={imageInputRef}
        data-testid="chat-image-input"
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          addPendingImages(event.target.files);
          if (imageInputRef.current) imageInputRef.current.value = "";
        }}
      />
      <div className="composer-footer flex min-h-10 flex-wrap items-center justify-between gap-1 px-2.5 pb-2.5 pt-1 sm:gap-2">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-0.5">
          <ComposerToolsMenu
            open={toolsMenuOpen}
            onOpenChange={(open) => {
              setToolsMenuOpen(open);
              if (!open) setSkillSearch("");
            }}
            disabled={isBusy || status === "streaming"}
            toolsMenuTitle={toolsMenuTitle}
            toolsMenuLabel={toolsMenuLabel}
            automationTarget={automationTarget}
            onAutomationTargetChange={onAutomationTargetChange}
            capturingAppshot={capturingAppshot}
            onAddCurrentWindowAppshot={() => void addCurrentWindowAppshot()}
            onTriggerUploadImages={() => imageInputRef.current?.click()}
            onCompareFiles={onCompareFiles}
            onTriggerUploadDeviceFiles={() =>
              contextFileInputRef.current?.click()
            }
            workDir={workDir}
            workspaceLabel={workspaceLabel}
            threadId={threadId}
            onSelectWorkspaceFile={addPendingWorkspaceFile}
            onInsertCommandMode={insertCommandModeMarker}
            onInsertBrowserSurface={insertBrowserSurface}
            onInsertChromeSurface={insertChromeSurface}
            onInsertComputerSurface={insertComputerSurface}
            onComputerPlan={onComputerPlan}
            onInsertGuideSurface={insertGuideSurface}
            pluginsLoading={pluginsLoading}
            pluginsError={pluginsError}
            enabledPlugins={enabledPlugins}
            skillsLoading={skillsLoading}
            skillsError={skillsError}
            enabledSkills={enabledSkills}
            skillSearch={skillSearch}
            onSkillSearchChange={setSkillSearch}
            onInsertCapabilityRef={insertCapabilityRef}
            onOpenHubCatalog={openHubCatalog}
            isGroupConversation={isGroupConversation}
            projectCapabilityEnabled={projectCapabilityEnabled}
            onProjectCapabilityAction={onProjectCapabilityAction}
            groupTaskStrategy={groupTaskStrategy}
            onClearGroupTaskStrategy={() => onGroupTaskStrategyChange?.("auto")}
            canUseDeepResearch={canUseDeepResearch}
            onToggleResearchConfig={() =>
              setResearchConfigOpen((open) => !open)
            }
          />
          <div className="composer-footer__secondary contents">
            <button
              type="button"
              data-testid="composer-quick-attach"
              disabled={
                Boolean(disabled) ||
                (status === "streaming" && !isGroupConversation)
              }
              onClick={() => contextFileInputRef.current?.click()}
              title={attachFiles}
              aria-label={attachFiles}
              className="flex size-[42px] shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-70 outline-none transition-all duration-150 hover:bg-muted/60 hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-40 sm:size-7"
            >
              <PaperclipIcon className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="composer-footer__secondary contents">
            <PreviewRefreshIndicator />
          </div>
          {!isGroupConversation && onSelectDesktopSurface && (
            <div className="composer-footer__secondary contents">
              <DesktopModeControl
                activeSurface={activeDesktopSurface ?? null}
                onSelectSurface={onSelectDesktopSurface}
                disabled={Boolean(disabled) || status === "streaming"}
              />
            </div>
          )}
          {(!isGroupConversation || resolvedPermissionMode !== "default") && (
            <div
              className={cn(
                "composer-footer__secondary inline-flex shrink-0 items-center",
                resolvedPermissionMode === "default" &&
                  "opacity-55 transition-opacity hover:opacity-100 focus-within:opacity-100",
              )}
            >
              <PermissionIndicator
                mode={resolvedPermissionMode}
                activeTask={status === "streaming" || status === "submitted"}
                onModeChange={(nextMode) => onPermissionModeChange?.(nextMode)}
                disabled={disabled || status === "streaming"}
                compact
              />
            </div>
          )}
          {activeLongTaskMode ? (
            <button
              type="button"
              data-testid="composer-long-task-indicator"
              onClick={clearLongTaskMode}
              className="flex size-[42px] shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/35 sm:size-8"
              title={
                activeLongTaskMode === "goal"
                  ? composerActionsCopy(locale).goalModeExit
                  : composerActionsCopy(locale).milestoneModeExit
              }
              aria-label={
                activeLongTaskMode === "goal"
                  ? composerActionsCopy(locale).goalModeExit
                  : composerActionsCopy(locale).milestoneModeExit
              }
            >
              {activeLongTaskMode === "goal" ? (
                <TargetIcon className="size-4" aria-hidden="true" />
              ) : (
                <FlagIcon className="size-4" />
              )}
            </button>
          ) : null}
        </div>
        <div className="ml-auto flex min-w-0 shrink-0 items-center justify-end gap-1">
          {responseModeControl ? (
            <div className="composer-footer__response contents">
              {responseModeControl}
            </div>
          ) : null}
          <div
            data-testid="composer-runtime-controls"
            // Engine and model read as one segmented control: two "自动"s side by side looked like duplicates.
            className={cn(
              "flex min-w-0 max-w-[min(66vw,26rem)] items-center",
              executionEngineControl && "rounded-lg",
            )}
          >
            {executionEngineControl}
            {executionEngineControl ? (
              <span
                className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70"
                aria-hidden="true"
              />
            ) : null}
            <ComposerModelControl
              key={threadId}
              onExecutionEngineChange={onExecutionEngineChange}
              executionEngine={executionEngine}
              executionEngineReady={executionEngineReady}
              modelProfileControl={modelProfileControl}
              models={pickerModels}
              disabled={disabled || status === "streaming"}
              modelName={modelName}
              selectedValue={selectedModelName}
              onModelChange={onModelChange}
              onModelSwitchNotice={onModelSwitchNotice}
              onNativeModelChange={applyNativeModelChange}
              reasoningEffort={reasoningEffort}
              onReasoningEffortChange={onReasoningEffortChange}
            />
          </div>
          <button
            type="button"
            data-testid="composer-voice-orb"
            disabled={Boolean(disabled)}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, {
                  detail: { autoStart: true },
                }),
              )
            }
            title={voiceLabel}
            aria-label={voiceLabel}
            className={cn(
              "flex size-[42px] shrink-0 items-center justify-center rounded-full transition-all duration-base active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-40 sm:size-8",
              voiceIsPrimary
                ? "bg-foreground text-background shadow-xs hover:bg-foreground/90"
                : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
          >
            <AudioLinesIcon className="size-4" aria-hidden="true" />
          </button>
          {status === "streaming" && hasDraftPayload ? (
            <>
              <StreamingSendActions
                group={isGroupConversation}
                busy={isBusy}
                blocked={submissionBlocked}
                blockedLabel={connectionBlockedLabel}
                hasAttachments={
                  pendingImages.length > 0 || pendingFiles.length > 0
                }
                onSubmit={onSubmit}
                onQueueLater={onQueueLater}
              />
              <button
                type="button"
                onClick={onStop}
                disabled={isStopping}
                aria-busy={isStopping}
                className="flex size-[42px] items-center justify-center rounded-full border border-border bg-muted/60 text-muted-foreground transition-all duration-base hover:border-destructive/25 hover:bg-destructive/10 hover:text-destructive active:scale-95 disabled:cursor-wait disabled:opacity-70 sm:size-8"
                title={activeStopLabel}
                aria-label={activeStopLabel}
              >
                {isStopping ? (
                  <Loader2Icon
                    className="size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <SquareIcon
                    className="size-3"
                    fill="currentColor"
                    aria-hidden="true"
                  />
                )}
              </button>
            </>
          ) : status === "streaming" ? (
            <button
              type="button"
              onClick={onStop}
              disabled={isStopping}
              aria-busy={isStopping}
              className="flex size-[42px] items-center justify-center rounded-full border border-border bg-muted/60 text-muted-foreground transition-all duration-base hover:border-destructive/25 hover:bg-destructive/10 hover:text-destructive active:scale-95 disabled:cursor-wait disabled:opacity-70 sm:size-8"
              title={activeStopLabel}
              aria-label={activeStopLabel}
            >
              {isStopping ? (
                <Loader2Icon
                  className="size-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <SquareIcon
                  className="size-3"
                  fill="currentColor"
                  aria-hidden="true"
                />
              )}
            </button>
          ) : onResume && !hasAnyPayload ? (
            <button
              type="button"
              data-testid="chat-resume-button"
              onClick={onResume}
              disabled={isBusy || submissionBlocked || isStopping}
              className="flex h-[42px] items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-medium text-background transition-all duration-base hover:bg-foreground/90 active:scale-95 disabled:opacity-50 sm:h-8 sm:px-3"
              title={composerActionsCopy(locale).resumeHint}
            >
              <PlayIcon className="size-3" fill="currentColor" aria-hidden="true" />
              {composerActionsCopy(locale).resume}
            </button>
          ) : (
            <button
              type="button"
              onClick={onSubmit}
              data-testid="chat-send-button"
              disabled={!hasAnyPayload || isBusy || submissionBlocked}
              className={cn(
                "flex size-[42px] items-center justify-center rounded-full transition-all duration-base sm:size-8",
                isDeepResearchMode
                  ? "bg-primary text-primary-foreground hover:bg-primary/90 active:scale-95"
                  : "bg-foreground text-background hover:bg-foreground/90 active:scale-95",
                voiceIsPrimary
                  ? "disabled:bg-transparent disabled:text-muted-foreground/45 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  : "disabled:bg-transparent disabled:text-muted-foreground disabled:cursor-not-allowed disabled:hover:bg-muted/60 disabled:hover:text-muted-foreground",
              )}
              // A disabled send button should say why it is disabled.
              title={
                uploadsBusy
                  ? t.uploads.waitingForUpload
                  : uploadsFailed
                    ? t.uploads.uploadFailed
                    : submissionBlocked
                      ? connectionBlockedLabel
                      : sendLabel
              }
              aria-label={sendLabel}
              aria-busy={isPending}
            >
              {isPending ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <ArrowUpIcon className="size-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
