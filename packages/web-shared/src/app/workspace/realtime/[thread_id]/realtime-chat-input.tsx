import { useMemo } from "react";

import {
  ChatInputBox,
  type ChatInputBoxProps,
} from "@/components/workspace/chat-input-box";
import type { AgentModeName } from "@/components/workspace/mode-selector";
import type { resolveGroupProjectCapabilityAction } from "@/components/workspace/realtime/group-project-capability";
import {
  TeamModePicker,
  type TeamMode,
} from "@/components/workspace/team-mode-picker";
import type { AutomationTarget } from "@/core/computer/api";
import type { DesignCanvasAgentContext } from "@/core/design/mode-bridge";
import { useCodexPrewarm } from "@/core/execution/codex-prewarm";
import { useOpencodePrewarm } from "@/core/execution/opencode-prewarm";
import type { useThreadWorkLocation } from "@/core/execution/work-location";
import { useI18n } from "@/core/i18n/hooks";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";
import { normalizePermissionMode } from "@/core/permissions";
import type { useExecutionEngine } from "@/core/threads/use-execution-engine";

import type {
  RealtimeSettings,
  RealtimeThread,
  RealtimeTranslations,
  StateSetter,
} from "./realtime-page-types";

/** ChatInputBox props the realtime page forwards without any adaptation. */
type ForwardedChatInputProps = Pick<
  ChatInputBoxProps,
  | "mode"
  | "reasoningEffort"
  | "mentionMembers"
  | "groupTaskStrategy"
  | "onGroupTaskStrategyChange"
  | "workDir"
  | "displayAgent"
  | "onWorkDirChange"
  | "onOpenWorkDirInNewTask"
  | "codeModeUnlocked"
  | "projectDetection"
  | "onProjectAgentModeChange"
  | "onProjectAgentModeUserChange"
  | "onProjectDetectionChange"
  | "onManualOverrideChange"
  | "modeIntentSuggestion"
  | "onAcceptModeIntent"
  | "onDismissModeIntent"
  | "contextTokens"
  | "maxContextTokens"
  | "isCompressingContext"
  | "onCompressContext"
  | "contextSegments"
  | "onModelChange"
  | "onModelSwitchNotice"
  | "onReasoningEffortChange"
  | "onModeChange"
  | "onPermissionModeChange"
  | "onSubmit"
  | "onDeepResearch"
  | "onStop"
  | "isUploading"
>;

type ExecutionSelection = ReturnType<typeof useExecutionEngine>;
type WorkLocationState = ReturnType<typeof useThreadWorkLocation>;

export interface RealtimeChatInputProps extends ForwardedChatInputProps {
  threadId: string;
  thread: RealtimeThread;
  t: RealtimeTranslations;
  composerSeed: string;
  isNewThread: boolean;
  welcomeTeamId: string | null;
  settings: RealtimeSettings;
  embeddedDesignChat: boolean;
  embeddedDesignContext: DesignCanvasAgentContext | null;
  executionSelection: ExecutionSelection;
  selectedExecutionEngine: ExecutionSelection["engine"];
  hasCompletedAgentOutput: boolean;
  isEchoAssistant: boolean;
  isGroupConversation: boolean;
  isProjectCodeMode: boolean;
  canWriteConversation: boolean;
  researchLoading: boolean;
  hasBoundProject: boolean;
  projectCapabilityAction: ReturnType<
    typeof resolveGroupProjectCapabilityAction
  >;
  openProjectWorkbenchForEntity: () => void;
  setPromoteGroupDialogOpen: StateSetter<boolean>;
  recorderPluginEnabled: boolean;
  openTeachRepeatPanel: () => void;
  visibleCollaboratorCount: number;
  teamModeIntent: TeamMode;
  handleTeamModeIntentChange: (mode: TeamMode) => void;
  isSavingRoster: boolean;
  automationTarget: AutomationTarget | null;
  handleAutomationTargetChange: (target: AutomationTarget | null) => void;
  workLocation: WorkLocationState[0];
  setWorkLocation: WorkLocationState[1];
  projectAgentMode: AgentModeName;
  isStopping: boolean;
  handleRetryTask: () => void;
}

/**
 * The realtime composer: adapts conversation state (connection, group,
 * Design Canvas embedding, project capability) to the shared ChatInputBox.
 */
export function RealtimeChatInput({
  threadId,
  thread,
  t,
  composerSeed,
  isNewThread,
  welcomeTeamId,
  settings,
  embeddedDesignChat,
  embeddedDesignContext,
  executionSelection,
  selectedExecutionEngine,
  hasCompletedAgentOutput,
  isEchoAssistant,
  isGroupConversation,
  isProjectCodeMode,
  canWriteConversation,
  researchLoading,
  hasBoundProject,
  projectCapabilityAction,
  openProjectWorkbenchForEntity,
  setPromoteGroupDialogOpen,
  recorderPluginEnabled,
  openTeachRepeatPanel,
  visibleCollaboratorCount,
  teamModeIntent,
  handleTeamModeIntentChange,
  isSavingRoster,
  automationTarget,
  handleAutomationTargetChange,
  workLocation,
  setWorkLocation,
  projectAgentMode,
  isStopping,
  handleRetryTask,
  ...forwarded
}: RealtimeChatInputProps) {
  useOpencodePrewarm(
    selectedExecutionEngine,
    settings.context.model_name,
    canWriteConversation,
  );
  useCodexPrewarm(selectedExecutionEngine, canWriteConversation);

  const onProjectCapabilityAction = useMemo<
    ChatInputBoxProps["onProjectCapabilityAction"]
  >(() => {
    if (projectCapabilityAction === "open") {
      return () => openProjectWorkbenchForEntity();
    }
    if (projectCapabilityAction === "create") {
      return () => setPromoteGroupDialogOpen(true);
    }
    return undefined;
  }, [
    projectCapabilityAction,
    openProjectWorkbenchForEntity,
    setPromoteGroupDialogOpen,
  ]);

  const onSwitchPanel = useMemo<ChatInputBoxProps["onSwitchPanel"]>(() => {
    if (!recorderPluginEnabled) return undefined;
    return (panel) => {
      if (panel === "teach-repeat") {
        openTeachRepeatPanel();
      }
    };
  }, [recorderPluginEnabled, openTeachRepeatPanel]);

  const workLocationProp = useMemo<ChatInputBoxProps["workLocation"]>(() => {
    if (embeddedDesignChat || isGroupConversation) return undefined;
    return { value: workLocation, onChange: setWorkLocation };
  }, [embeddedDesignChat, isGroupConversation, workLocation, setWorkLocation]);

  const responseModeControl = useMemo<
    ChatInputBoxProps["responseModeControl"]
  >(() => {
    if (
      embeddedDesignChat ||
      !isGroupConversation ||
      visibleCollaboratorCount <= 1
    ) {
      return undefined;
    }
    return (
      <RealtimeResponseModeControl
        t={t}
        teamModeIntent={teamModeIntent}
        onChange={handleTeamModeIntentChange}
        disabled={thread.isLoading || isSavingRoster}
        visibleCollaboratorCount={visibleCollaboratorCount}
      />
    );
  }, [
    embeddedDesignChat,
    isGroupConversation,
    visibleCollaboratorCount,
    t,
    teamModeIntent,
    handleTeamModeIntentChange,
    thread.isLoading,
    isSavingRoster,
  ]);

  const statusTrailing = useMemo<ChatInputBoxProps["statusTrailing"]>(() => {
    if (!embeddedDesignChat) return undefined;
    return (
      <DesignCanvasContextStatus embeddedDesignContext={embeddedDesignContext} />
    );
  }, [embeddedDesignChat, embeddedDesignContext]);

  return (
    <ChatInputBox
      {...forwarded}
      key={composerSeed || "empty-composer"}
      status={
        thread.error && !hasCompletedAgentOutput
          ? "error"
          : thread.isLoading
            ? "streaming"
            : "ready"
      }
      readyForMutations={thread.readyForMutations}
      connectionPhase={thread.connectionPhase}
      onRetryConnection={thread.refresh}
      modelName={settings.context.model_name}
      // Keep one selector, but project model ownership by
      // engine: Codex roles use the server-owned profile;
      // native roles serialize the thread's model source.
      modelProfileControl={!embeddedDesignChat}
      executionEngine={selectedExecutionEngine}
      onExecutionEngineChange={
        !embeddedDesignChat ? executionSelection.setPreference : undefined
      }
      executionEngineReady={executionSelection.engineReady}
      threadId={threadId}
      draftStorageKey={
        isNewThread
          ? welcomeTeamId
            ? `team:${welcomeTeamId}`
            : "__new__"
          : threadId
      }
      isGroupConversation={isGroupConversation}
      projectCapabilityEnabled={hasBoundProject}
      onProjectCapabilityAction={onProjectCapabilityAction}
      onSwitchPanel={onSwitchPanel}
      responseModeControl={responseModeControl}
      statusTrailing={statusTrailing}
      automationTarget={embeddedDesignChat ? null : automationTarget}
      onAutomationTargetChange={
        embeddedDesignChat ? undefined : handleAutomationTargetChange
      }
      disabled={researchLoading || !canWriteConversation}
      showWorkDirSelector={!embeddedDesignChat}
      workLocation={workLocationProp}
      showModeSelector
      lockWorkDirToThread={!isNewThread}
      // The embedded Design Canvas is a distinct surface,
      // so seed the shared mode chip from the route on the
      // very first render. Waiting for the hydration
      // effect would briefly paint General and then
      // switch to Design, which looks like a third mode
      // flicker to the user.
      projectAgentMode={embeddedDesignChat ? "uxui" : projectAgentMode}
      permissionMode={normalizePermissionMode(settings.context.permission_mode)}
      allowAgentModes={!embeddedDesignChat}
      onResume={
        !thread.isLoading &&
        !isStopping &&
        (thread.lastTurnStatus === "interrupted" ||
          thread.lastTurnStatus === "failed")
          ? handleRetryTask
          : undefined
      }
      isStopping={isStopping}
      autoFocus={isNewThread}
      defaultValue={composerSeed}
      placeholder={
        !canWriteConversation
          ? t.teamMembers.viewerDesc
          : isEchoAssistant
            ? t.realtime.composer.placeholderEcho
            : isProjectCodeMode
              ? t.realtime.composer.placeholderCode
              : isNewThread
                ? t.realtime.composer.placeholderNew
                : undefined
      }
      className={
        isNewThread ? "border-border-subtle bg-card/90 shadow-none" : undefined
      }
    />
  );
}

function RealtimeResponseModeControl({
  t,
  teamModeIntent,
  onChange,
  disabled,
  visibleCollaboratorCount,
}: {
  t: RealtimeTranslations;
  teamModeIntent: TeamMode;
  onChange: (mode: TeamMode) => void;
  disabled: boolean;
  visibleCollaboratorCount: number;
}) {
  return (
    <TeamModePicker
      value={teamModeIntent}
      onChange={onChange}
      ariaLabel={t.chatInputBox.responseMode}
      compact
      disabled={disabled}
      disabledModes={visibleCollaboratorCount <= 1 ? ["cluster", "swarm"] : []}
      disabledReason={t.chatInputBox.responseModeTeamRequired}
    />
  );
}

function DesignCanvasContextStatus({
  embeddedDesignContext,
}: {
  embeddedDesignContext: DesignCanvasAgentContext | null;
}) {
  const copy = composerActionsCopy(useI18n().locale);
  return (
    <span
      data-testid="design-canvas-context-status"
      className="whitespace-nowrap text-xs text-core"
    >
      {embeddedDesignContext
        ? embeddedDesignContext.selected_node_ids.length > 0
          ? copy.canvasSelected(embeddedDesignContext.selected_node_ids.length)
          : copy.canvasConnected
        : copy.canvasConnecting}
    </span>
  );
}
