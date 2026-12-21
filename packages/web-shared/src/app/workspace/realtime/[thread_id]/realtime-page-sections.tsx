import type { ComponentProps } from "react";

import { requestAutomationPanelTab } from "@/components/workspace/automation/automation-subscription-panel";
import { computerDraftKey } from "@/core/computer/task-composer";
import type { useCollaborationQueries } from "./use-collaborator-selection";
import {
  type RealtimeChatHeader,
  RealtimeHeaderMemberControl,
} from "./realtime-chat-header";
import { RealtimeChatInput } from "./realtime-chat-input";
import { RealtimeComposerArea } from "./realtime-composer-area";
import type { RealtimeWorkbenchSurface } from "./realtime-secondary-panel";
import type {
  RealtimeApprovalControls,
  RealtimeThread,
  RealtimeToolEvents,
  RealtimeTranslations,
} from "./realtime-page-types";
import type { useEchoAssistantChannels } from "./use-realtime-agent";
import type { useRealtimeCollaborationSetup } from "./use-realtime-collaboration-setup";
import type { useRealtimePageState } from "./use-realtime-page-state";
import type { useRealtimeSessionController } from "./use-realtime-session-controller";
import type { useRealtimeWorkspaceSetup } from "./use-realtime-workspace-setup";

type PageState = ReturnType<typeof useRealtimePageState>;
type CollabState = ReturnType<typeof useRealtimeCollaborationSetup>;
type WorkspaceState = ReturnType<typeof useRealtimeWorkspaceSetup>;
type SessionState = ReturnType<typeof useRealtimeSessionController>;
type CollabQueries = ReturnType<typeof useCollaborationQueries>;

type HeaderMemberControlProps = ComponentProps<
  typeof RealtimeHeaderMemberControl
>;

export function RealtimeHeaderMemberControlSlot({
  privateConversation,
  isEchoAssistant,
  canManageMembers,
  isGroupConversation,
  ...props
}: HeaderMemberControlProps & {
  privateConversation: boolean;
  isEchoAssistant: boolean;
  isGroupConversation: boolean;
}) {
  if (
    privateConversation ||
    isEchoAssistant ||
    (!canManageMembers && !isGroupConversation)
  ) {
    return undefined;
  }
  return (
    <RealtimeHeaderMemberControl
      canManageMembers={canManageMembers}
      {...props}
    />
  );
}

type ComposerAreaProps = Omit<
  ComponentProps<typeof RealtimeComposerArea>,
  "chatInput"
>;
type ChatInputProps = ComponentProps<typeof RealtimeChatInput>;

export function RealtimeComposerSection({
  composerAreaProps,
  chatInputProps,
}: {
  composerAreaProps: ComposerAreaProps;
  chatInputProps: ChatInputProps;
}) {
  return (
    <RealtimeComposerArea
      {...composerAreaProps}
      chatInput={<RealtimeChatInput {...chatInputProps} />}
    />
  );
}

export function buildComposerSectionProps(args: {
  ownerName?: string;
  threadId: string;
  thread: RealtimeThread;
  isNewThread: boolean;
  mounted: boolean;
  welcomeTeamId: string | null;
  t: RealtimeTranslations;
  isUploading: boolean;
  isEchoAssistant: boolean;
  realtimeApprovals: RealtimeApprovalControls;
  pageState: PageState;
  collabQueries: CollabQueries;
  collab: CollabState;
  workspace: WorkspaceState;
  session: SessionState;
}): {
  composerAreaProps: ComposerAreaProps;
  chatInputProps: ChatInputProps;
} {
  const {
    threadId,
    thread,
    isNewThread,
    mounted,
    welcomeTeamId,
    t,
    isUploading,
    isEchoAssistant,
    realtimeApprovals,
    pageState,
    collabQueries,
    collab,
    workspace,
    session,
  } = args;

  return {
    composerAreaProps: {
      ownerName: args.ownerName,
      threadId,
      thread,
      isNewThread,
      mounted,
      // Route hints and selected IDs arrive before the workspace and roster
      // resolve. Do not mount a personal activity query during that gap.
      showPersonalTasks:
        isNewThread &&
        !pageState.embeddedDesign.embeddedDesignChat &&
        pageState.searchParams.get("mode") !== "skill" &&
        !pageState.agentRoute.hintedWorkspacePath &&
        !pageState.routeState?.openProjectWorkbench &&
        !pageState.isProjectHomeThread &&
        !workspace.isProjectCodeMode &&
        !workspace.boundProjectState &&
        !welcomeTeamId &&
        !collab.isGroupConversation &&
        !collab.hasPersistedCollaboration &&
        collab.teamModeIntent === "chat" &&
        collab.selectedCollaboratorIds.length === 0,
      membershipNotice: collab.membershipNotice,
      setMembershipNotice: collab.setMembershipNotice,
      selectedCollaborators: collab.selectedCollaborators,
      welcomeTeamId,
      handleWelcomeTeamLoaded: collab.handleWelcomeTeamLoaded,
      perspectiveDisplayAgent: collab.perspectiveDisplayAgent,
      mainPerspectiveAgentId: collab.mainPerspectiveAgentId,
      agentDisplayEvents: session.agentDisplayEvents,
      hasCompletedAgentOutput: session.hasCompletedAgentOutput,
      agentRunSettled: session.agentRunSettled,
      agentRunFailed: session.agentRunFailed,
      hasPausedOrPendingBackgroundTask:
        session.hasPausedOrPendingBackgroundTask,
      realtimeApprovals,
      hasPersistedCollaboration: collab.hasPersistedCollaboration,
      collabRoster: collabQueries.collabSessionQuery.data?.roster,
      allTaskCollaboratorAgents: collab.allTaskCollaboratorAgents,
      automationTarget: pageState.automationTargetState.automationTarget,
      latestAutomationEvent: session.latestAutomationEvent,
      replyTarget: collab.replyTarget,
      setReplyTarget: collab.setReplyTarget,
      modelName: pageState.settings.context.model_name,
      selectedExecutionEngine: workspace.selectedExecutionEngine,
      isStopping: session.isStopping,
      handleSubmit: session.handleSubmit,
      onPrefillTemplate: workspace.setComposerSeed,
      teamModeIntent: collab.teamModeIntent,
      onTeamModeIntentChange: collab.handleTeamModeIntentChange,
      isEchoAssistant,
      onOpenArtifact: session.openWorkbenchArtifact,
      onOpenTeamRoster: () => {
        requestAutomationPanelTab("team-roster");
        if (!pageState.utilityPanels.showAutomationPanel) {
          pageState.utilityPanels.setShowAutomationPanel(true);
        }
      },
    },
    chatInputProps: {
      threadId,
      thread,
      t,
      composerSeed: workspace.composerSeed,
      computerDraft: isNewThread
        ? computerDraftKey(pageState.searchParams)
        : undefined,
      isNewThread,
      welcomeTeamId,
      settings: pageState.settings,
      embeddedDesignChat: pageState.embeddedDesign.embeddedDesignChat,
      embeddedDesignContext: pageState.embeddedDesign.embeddedDesignContext,
      executionSelection: workspace.executionSelection,
      selectedExecutionEngine: workspace.selectedExecutionEngine,
      hasCompletedAgentOutput: session.hasCompletedAgentOutput,
      isEchoAssistant,
      isGroupConversation: collab.isGroupConversation,
      isProjectCodeMode: workspace.isProjectCodeMode,
      canWriteConversation: collab.canWriteConversation,
      researchLoading: pageState.researchState.researchLoading,
      hasBoundProject: Boolean(workspace.boundProjectState),
      projectCapabilityAction: collab.projectCapabilityAction,
      openProjectWorkbenchForEntity: workspace.openProjectWorkbenchForEntity,
      setPromoteGroupDialogOpen: collab.setPromoteGroupDialogOpen,
      visibleCollaboratorCount: collab.visibleCollaborationRoster.length,
      teamModeIntent: collab.teamModeIntent,
      handleTeamModeIntentChange: collab.handleTeamModeIntentChange,
      isSavingRoster: collabQueries.replaceCoworkRosterMutation.isPending,
      automationTarget: pageState.automationTargetState.automationTarget,
      handleAutomationTargetChange:
        pageState.automationTargetState.handleAutomationTargetChange,
      workLocation: workspace.workLocation,
      setWorkLocation: workspace.setWorkLocation,
      projectAgentMode: pageState.projectAgentModeState.projectAgentMode,
      isStopping: session.isStopping,
      handleRetryTask: session.handleRetryTask,
      mode: workspace.effectiveMode,
      reasoningEffort: workspace.effectiveReasoningEffort,
      mentionMembers: collab.collaborationMentionMembers,
      groupTaskStrategy: collab.groupTaskStrategy,
      onGroupTaskStrategyChange: collab.setGroupTaskStrategy,
      workDir: workspace.effectiveWorkDir,
      displayAgent: collab.perspectiveComposerAgent,
      onWorkDirChange: pageState.threadWorkspace.handleWorkDirChange,
      onOpenWorkDirInNewTask: workspace.openWorkDirInNewTask,
      codeModeUnlocked: workspace.codeModeUnlocked,
      projectDetection: pageState.projectAgentModeState.projectDetection,
      onProjectAgentModeChange: session.handleProjectAgentModeStateChange,
      onProjectAgentModeUserChange: session.handleProjectAgentModeUserChange,
      onProjectDetectionChange:
        pageState.projectAgentModeState.setProjectDetection,
      onManualOverrideChange:
        pageState.projectAgentModeState.setModeManualOverride,
      modeIntentSuggestion:
        pageState.projectAgentModeState.modeIntentSuggestion,
      onAcceptModeIntent: session.handleAcceptModeIntent,
      onDismissModeIntent: session.handleDismissModeIntent,
      contextTokens: session.contextTokens,
      maxContextTokens: session.maxContextTokens,
      isCompressingContext: session.isCompressingContext,
      onCompressContext: session.handleCompressContext,
      contextSegments: session.contextSegments,
      onModelChange: session.handleModelChange,
      onModelSwitchNotice: session.handleModelSwitchNotice,
      onReasoningEffortChange: session.handleReasoningEffortChange,
      onModeChange: session.handleModeChange,
      onPermissionModeChange: session.handlePermissionModeChange,
      onSubmit: session.handleSubmit,
      onDeepResearch: session.handleDeepResearch,
      onStop: session.handleStop,
      isUploading,
    },
  };
}

export function buildWorkbenchSurfaceProps(args: {
  threadId: string;
  thread: RealtimeThread;
  effectiveAgentId: string;
  allToolEvents: RealtimeToolEvents;
  pageState: PageState;
  collab: CollabState;
  session: SessionState;
}): ComponentProps<typeof RealtimeWorkbenchSurface> {
  const {
    threadId,
    thread,
    effectiveAgentId,
    allToolEvents,
    pageState,
    collab,
    session,
  } = args;
  const { workbenchFocus, workbenchSurface } = pageState;
  return {
    threadId,
    thread,
    agentWorkbenchTab: workbenchSurface.agentWorkbenchTab,
    effectiveAgentId,
    workbenchDisplayEvents: session.workbenchDisplayEvents,
    allToolEvents,
    progressOutline: session.progressOutline,
    lastTurnUserInput: session.lastTurnUserInput,
    focusedWorkbenchTurnIndex: workbenchFocus.focusedWorkbenchTurnIndex,
    focusedWorkbenchAgentId: workbenchFocus.focusedWorkbenchAgentId,
    focusedWorkbenchAgentView: workbenchFocus.focusedWorkbenchAgentView,
    focusedWorkbenchAgentSnapshot: workbenchFocus.focusedWorkbenchAgentSnapshot,
    focusedWorkbenchAgentNonce: workbenchFocus.focusedWorkbenchAgentNonce,
    focusedWorkbenchEventId: workbenchFocus.focusedWorkbenchEventId,
    focusedWorkbenchEventKind: workbenchFocus.focusedWorkbenchEventKind,
    focusedWorkbenchEventView: workbenchFocus.focusedWorkbenchEventView,
    focusedWorkbenchEventNonce: workbenchFocus.focusedWorkbenchEventNonce,
    focusedWorkbenchProcessEvent: workbenchFocus.focusedWorkbenchProcessEvent,
    focusedWorkbenchEffectKey: workbenchFocus.focusedWorkbenchEffectKey,
    hasCompletedAgentOutput: session.hasCompletedAgentOutput,
    agentRunSettled: session.agentRunSettled,
    agentRunFailed: session.agentRunFailed,
    agentRunInterrupted: session.agentRunInterrupted,
    agentRunBlocked: session.agentRunBlocked,
    hasPausedOrPendingBackgroundTask: session.hasPausedOrPendingBackgroundTask,
    workDir: pageState.threadWorkspace.workDir,
    previewBlocks: session.previewBlocks,
    resultPreviewUrl: session.resultPreviewUrl,
    perspectiveDisplayAgent: collab.perspectiveDisplayAgent,
    mainPerspectiveAgentId: collab.mainPerspectiveAgentId,
    contextTokens: session.contextTokens,
    maxContextTokens: session.maxContextTokens,
    isCompressingContext: session.isCompressingContext,
    handleCompressContext: session.handleCompressContext,
    collaborationRosterSeats: collab.collaborationRosterSeats,
    isGroupConversation: collab.isGroupConversation,
    collaborationTeamName: collab.collaborationTeamName,
    headerThreadTitle: pageState.threadIdentity.headerThreadTitle,
    onProjectCommand: session.handleSendFollowUp,
    canManageHumanInvites: collab.canManageHumanInvites,
    handleOpenHumanInvite: collab.handleOpenHumanInvite,
    closeAgentWorkbenchPanel: session.closeAgentWorkbenchPanel,
    selectAgentWorkbenchTab: session.selectAgentWorkbenchTab,
    openWorkbenchArtifact: session.openWorkbenchArtifact,
    onInspectAgentChange: workbenchFocus.setInspectedWorkbenchAgentId,
  };
}

export function buildChatHeaderSharedProps(args: {
  threadId: string;
  thread: RealtimeThread;
  isNewThread: boolean;
  isEchoAssistant: boolean;
  privateConversation: boolean;
  initialPrompt: string;
  connectedChannels: ReturnType<typeof useEchoAssistantChannels>;
  pageState: PageState;
  collabQueries: CollabQueries;
  collab: CollabState;
  workspace: WorkspaceState;
  session: SessionState;
}): Omit<
  ComponentProps<typeof RealtimeChatHeader>,
  | "headerMemberControl"
  | "headerProjectStatus"
  | "rightPanelMenu"
  | "allToolEvents"
> {
  const {
    threadId,
    thread,
    isNewThread,
    isEchoAssistant,
    privateConversation,
    initialPrompt,
    connectedChannels,
    pageState,
    collabQueries,
    collab,
    workspace,
    session,
  } = args;
  return {
    threadId,
    thread,
    isNewThread,
    embeddedDesignChat: pageState.embeddedDesign.embeddedDesignChat,
    isEchoAssistant,
    privateConversation,
    isGroupConversation: collab.isGroupConversation,
    perspectiveDisplayAgent: collab.perspectiveDisplayAgent,
    mainPerspectiveAgentId: collab.mainPerspectiveAgentId,
    headerThreadTitle: pageState.threadIdentity.headerThreadTitle,
    initialPrompt,
    collaborationTeamName: collab.collaborationTeamName,
    setChatsDrawerOpen: pageState.setChatsDrawerOpen,
    boundProjectState: workspace.boundProjectState,
    boundProjectQuery: collabQueries.boundProjectQuery,
    openProjectWorkbenchForEntity: workspace.openProjectWorkbenchForEntity,
    canPromoteGroupToProject: collab.canPromoteGroupToProject,
    promoteGroupDialogOpen: collab.promoteGroupDialogOpen,
    setPromoteGroupDialogOpen: collab.setPromoteGroupDialogOpen,
    projectDetachDialog: collabQueries.projectDetachDialog,
    replayBlocks: session.replayBlocks,
    handleExportReplay: session.handleExportReplay,
    isProjectCodeMode: workspace.isProjectCodeMode,
    effectiveWorkDir: workspace.effectiveWorkDir,
    agentDisplayEvents: session.agentDisplayEvents,
    lastTurnUserInput: session.lastTurnUserInput,
    onOpenDiff: session.handleOpenDiff,
    openWorkbenchArtifact: session.openWorkbenchArtifact,
    openArtifactsPanel: session.openArtifactsPanel,
    workLocation: workspace.workLocation,
    executionSelection: workspace.executionSelection,
    sessionContext: session.sessionContext,
    connectedChannels,
    showAutomationPanel: pageState.utilityPanels.showAutomationPanel,
    toggleAutomationPanel: pageState.utilityPanels.toggleAutomationPanel,
  };
}
