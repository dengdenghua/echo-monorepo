import { useCallback, useMemo, type MutableRefObject } from "react";
import type { NavigateFunction } from "react-router-dom";

import type { useArtifacts } from "@/components/workspace/artifacts";
import { usePlanActionHandler } from "@/components/workspace/use-thread-page";
import { useModels } from "@/core/models/hooks";
import { useTasks } from "@/core/tasks/hooks";

import type {
  RealtimeSendMessage,
  RealtimeSettings,
  RealtimeSettingsSetter,
  RealtimeThread,
  RealtimeToolEvents,
  RealtimeTranslations,
} from "./realtime-page-types";
import {
  useAgentDisplayEvents,
  useAgentRunState,
  useLastTurnView,
  useSidebarRunStatus,
} from "./use-agent-run-state";
import { useObservedAutomationTarget } from "./use-automation-target";
import { useDesignThreadBridge } from "./use-embedded-design-chat";
import { useProjectAgentModeHandlers } from "./use-project-agent-mode";
import { useRealtimeCollaborationSetup } from "./use-realtime-collaboration-setup";
import type { useRealtimePageState } from "./use-realtime-page-state";
import {
  useComposerSettingsHandlers,
  useRealtimeSubmit,
} from "./use-realtime-submit";
import type { useRealtimeWorkspaceSetup } from "./use-realtime-workspace-setup";
import { useDeepResearchLauncher } from "./use-research-view-state";
import {
  useArtifactOpenRequests,
  useRightPanelSwitches,
  useWorkbenchPanelOpeners,
} from "./use-right-panel-navigation";
import {
  useContextWindow,
  useConversationTimelineEntries,
  useModelSwitchTimeline,
} from "./use-thread-timeline";
import {
  useConversationTurnSenders,
  useNetworkAuthorizationRegen,
  useNewThreadRoutePromotion,
  usePendingNewSessionSend,
  useRealtimeStopController,
} from "./use-turn-lifecycle";
import {
  useWorkbenchAutoBehaviour,
  useWorkbenchAvailability,
} from "./use-workbench-availability";
import type { useCollaborationQueries } from "./use-collaborator-selection";

type PageState = ReturnType<typeof useRealtimePageState>;
type CollabState = ReturnType<typeof useRealtimeCollaborationSetup>;
type WorkspaceState = ReturnType<typeof useRealtimeWorkspaceSetup>;
type CollaborationQueries = ReturnType<typeof useCollaborationQueries>;
type ArtifactsState = ReturnType<typeof useArtifacts>;

export interface UseRealtimeSessionControllerArgs {
  threadId: string;
  isNewThread: boolean;
  setIsNewThread: (value: boolean) => void;
  onLocalThreadStart: (threadId: string | null) => void;
  activeThreadIdRef: MutableRefObject<string>;
  t: RealtimeTranslations;
  locale: string;
  settings: RealtimeSettings;
  setSettings: RealtimeSettingsSetter;
  models: ReturnType<typeof useModels>["models"];
  navigate: NavigateFunction;
  effectiveAgentId: string;
  isEchoAssistant: boolean;
  thread: RealtimeThread;
  sendMessage: RealtimeSendMessage;
  allToolEvents: RealtimeToolEvents;
  lastTurnToolEvents: RealtimeToolEvents;
  loadedItemIds: string[];
  artifactsState: ArtifactsState;
  pageState: PageState;
  collabQueries: CollaborationQueries;
  collab: CollabState;
  workspace: WorkspaceState;
}

/**
 * Coordinates the live thread session once `useThreadStream` is bound:
 * timeline entries, context window, agent run state, workbench availability
 * and auto-behaviour, submission/stop/deep-research controllers, and panel navigation.
 */
export function useRealtimeSessionController(
  args: UseRealtimeSessionControllerArgs,
) {
  const {
    threadId,
    isNewThread,
    setIsNewThread,
    onLocalThreadStart,
    activeThreadIdRef,
    t,
    locale,
    settings,
    setSettings,
    models,
    navigate,
    effectiveAgentId,
    isEchoAssistant,
    thread,
    sendMessage,
    allToolEvents,
    lastTurnToolEvents,
    loadedItemIds,
    artifactsState,
    pageState,
    collabQueries,
    collab,
    workspace,
  } = args;

  const {
    artifacts,
    open: artifactsOpen,
    select: selectArtifact,
    setArtifacts,
  } = artifactsState;

  const {
    researchState: {
      researchJob,
      researchLoading,
      researchError,
      showResearch,
      setResearchJob,
      setResearchLoading,
      setResearchError,
      setShowResearch,
      researchOperationRef,
    },
    utilityPanels: { showAutomationPanel, setShowAutomationPanel, closeSpecialUtilityPanels },
    projectAgentModeState: {
      projectAgentMode,
      setProjectAgentMode,
      projectDetection,
      setProjectDetection,
      modeManualOverride,
      setModeManualOverride,
      modeIntentSuggestion,
      setModeIntentSuggestion,
    },
    localStartedThreadIdRef,
    automationTargetState: { automationTarget, setAutomationTarget },
    threadIdentity: { threadIdentityQuery, headerThreadTitle },
    workbenchSurface: {
      showResearchHistory,
      setShowResearchHistory,
      showAgentPlan,
      setShowAgentPlan,
      agentWorkbenchTab,
      setAgentWorkbenchTab,
      agentWorkbenchTabTouched,
      setAgentWorkbenchTabTouched,
      agentWorkbenchManuallyOpened,
      setAgentWorkbenchManuallyOpened,
    },
    workbenchSurfaceSetters,
    workbenchFocus,
    embeddedDesign: {
      embeddedDesignChat,
      embeddedDesignStageNodeId,
      embeddedDesignParentOrigin,
    },
    agentRoute: {
      activeAgentId,
      legacyOnDemandThreadOwnerId,
      isAgentRoute,
      isRealtimeRoute,
    },
  } = pageState;

  const { modelSwitchTimelineEntries, handleModelSwitchNotice } =
    useModelSwitchTimeline({
      threadId,
      isNewThread,
      messageCount: thread.messages.length,
    });
  const conversationTimelineEntries = useConversationTimelineEntries({
    collabSessionQuery: collabQueries.collabSessionQuery,
    loadedItemIds,
    messages: thread.messages,
    currentInviteActor: collab.currentInviteActor,
    roomTimelineMessageActions: workspace.roomTimelineMessageActions,
    openProjectWorkbenchForEntity: workspace.openProjectWorkbenchForEntity,
    modelSwitchTimelineEntries,
  });
  const contextWindow = useContextWindow({
    threadId,
    isNewThread,
    thread,
    models,
    modelName: settings.context.model_name,
    t,
  });

  useNewThreadRoutePromotion({
    threadId,
    isNewThread,
    persistedMessageCount: thread.values.messages.length,
    isLoading: thread.isLoading,
    setIsNewThread,
    threadRouteFor: workspace.threadRouteFor,
    stageThreadRoute: workspace.stageThreadRoute,
    commitThreadRoute: workspace.commitThreadRoute,
    localStartedThreadIdRef,
    onLocalThreadStart,
  });

  usePlanActionHandler(sendMessage, threadId);

  const { pendingNetworkRegen, handleAuthorizeNetwork } =
    useNetworkAuthorizationRegen({ threadId, settings, setSettings });

  const {
    previewBlocks,
    lastTurnMessages,
    lastTurnUserInput,
    resultPreviewUrl,
    progressOutline,
  } = useLastTurnView(thread.messages);
  const {
    agentDisplayEvents,
    workbenchDisplayEvents,
    latestWorkspaceFocusTab,
    replayBlocks,
    handleExportReplay,
    latestArtifactFocusPath,
  } = useAgentDisplayEvents({
    thread,
    lastTurnToolEvents,
    allToolEvents,
    lastTurnMessages,
    focusedWorkbenchTurnIndex: workbenchFocus.focusedWorkbenchTurnIndex,
    threadTitle: headerThreadTitle,
    locale,
    t,
  });
  const isAgentWorkflowMode =
    workspace.effectiveMode === "deep" ||
    workspace.effectiveMode === "react" ||
    workspace.effectiveMode === "code";
  const tasks = useTasks("all");
  const latestAutomationEvent = useObservedAutomationTarget({
    lastTurnToolEvents,
    embeddedDesignChat,
    isLoading: thread.isLoading,
    setAutomationTarget,
  });
  const agentRunState = useAgentRunState({
    threadId,
    isLoading: thread.isLoading,
    error: thread.error,
    streamingMessage: thread.streamingMessage,
    lastTurnToolEvents,
    agentDisplayEvents,
    lastTurnMessages,
    tasksData: tasks.data,
  });
  const sidebarThreadId =
    thread.threadId ?? localStartedThreadIdRef.current ?? threadId;

  useDesignThreadBridge({
    embeddedDesignChat,
    embeddedDesignParentOrigin,
    embeddedDesignStageNodeId,
    sidebarThreadId,
    agentRunInterrupted: agentRunState.agentRunInterrupted,
    agentRunFailed: agentRunState.agentRunFailed,
    hasCompletedAgentOutput: agentRunState.hasCompletedAgentOutput,
    sidebarRunState: agentRunState.sidebarRunState,
    lastTurnMessages,
    threadTitle: thread.values?.title,
    resultPreviewUrl,
    finalArtifactEntries: agentRunState.finalArtifactEntries,
  });
  useSidebarRunStatus({
    ...agentRunState,
    sidebarThreadId,
    threadRouteFor: workspace.threadRouteFor,
    thread,
  });

  const workbenchAvailability = useWorkbenchAvailability({
    threadId,
    isNewThread,
    embeddedDesignChat,
    isAgentWorkflowMode,
    isCodingWorkspaceMode: workspace.isCodingWorkspaceMode,
    isRealtimeRoute,
    collaborationEnabled: collab.collaborationEnabled,
    boundProjectData: collabQueries.boundProjectQuery.data,
    agentDisplayEvents,
    hasCompletedAgentOutput: agentRunState.hasCompletedAgentOutput,
    agentRunSettled: agentRunState.agentRunSettled,
    agentRunFailed: agentRunState.agentRunFailed,
    hasPausedOrPendingBackgroundTask:
      agentRunState.hasPausedOrPendingBackgroundTask,
    previewBlocks,
    agentWorkbenchManuallyOpened,
    showResearchHistory,
    showResearch,
    researchJob,
    researchError,
    artifacts,
    messages: thread.messages,
    lastTurnMessages,
  });

  useWorkbenchAutoBehaviour({
    isNewThread,
    isLoading: thread.isLoading,
    canOpenAgentWorkbench: workbenchAvailability.canOpenAgentWorkbench,
    hasRenderableAgentWorkbench:
      workbenchAvailability.hasRenderableAgentWorkbench,
    durableCollaborationEnabled:
      workbenchAvailability.durableCollaborationEnabled,
    showAgentWorkbench: workbenchAvailability.showAgentWorkbench,
    agentWorkbenchManuallyOpened,
    agentWorkbenchTabTouched,
    agentWorkbenchTab,
    agentRunSettled: agentRunState.agentRunSettled,
    hasCurrentTurnAgentResponse:
      workbenchAvailability.hasCurrentTurnAgentResponse,
    settledWorkbenchTurnKey: workbenchAvailability.settledWorkbenchTurnKey,
    artifacts,
    artifactCount: workbenchAvailability.artifactCount,
    artifactsOpen,
    showAgentPlan,
    previewBlocks,
    resultPreviewUrl,
    latestWorkspaceFocusTab,
    latestArtifactFocusPath,
    selectArtifact,
    ...workbenchSurfaceSetters,
  });

  const projectAgentModeHandlers = useProjectAgentModeHandlers({
    threadId,
    sidebarThreadId,
    isNewThread,
    t,
    navigate,
    embeddedDesignChat,
    embeddedDesignParentOrigin,
    effectiveWorkDir: workspace.effectiveWorkDir,
    boundProjectState: workspace.boundProjectState,
    projectAgentMode,
    modeManualOverride,
    setProjectAgentMode,
    setModeManualOverride,
    setModeIntentSuggestion,
  });

  const handleSubmit = useRealtimeSubmit({
    threadId,
    t,
    navigate,
    settings,
    threadIdentityQuery,
    messages: thread.messages,
    readyForMutations: thread.readyForMutations,
    canWriteConversation: collab.canWriteConversation,
    sendMessage,
    markSidebarThreadRunning: workspace.markSidebarThreadRunning,
    activeAgentId,
    legacyOnDemandThreadOwnerId,
    isEchoAssistant,
    isGroupConversation: collab.isGroupConversation,
    isCodingWorkspaceMode: workspace.isCodingWorkspaceMode,
    projectAgentMode,
    modeManualOverride,
    setProjectAgentMode,
    setModeIntentSuggestion,
    setGroupTaskStrategy: collab.setGroupTaskStrategy,
    setReplyTarget: collab.setReplyTarget,
  });

  const turnSenderInput = {
    threadId,
    isLoading: thread.isLoading,
    readyForMutations: thread.readyForMutations,
    sendMessage,
    markSidebarThreadRunning: workspace.markSidebarThreadRunning,
  };
  usePendingNewSessionSend({ ...turnSenderInput, isNewThread });
  const { handleSendFollowUp, handleRetryTask } =
    useConversationTurnSenders({ ...turnSenderInput, thread });
  const composerSettingsHandlers = useComposerSettingsHandlers({
    settings,
    setSettings,
    effectiveMode: workspace.effectiveMode,
    isAgentRoute,
    isCodingWorkspaceMode: workspace.isCodingWorkspaceMode,
    navigate,
    newThreadRouteForMode: workspace.newThreadRouteForMode,
  });

  const handleDeepResearch = useDeepResearchLauncher({
    threadId,
    activeThreadIdRef,
    researchOperationRef,
    effectiveAgentId,
    researchLoading,
    readyForMutations: thread.readyForMutations,
    closeSpecialUtilityPanels,
    setResearchJob,
    setResearchLoading,
    setResearchError,
    setShowResearch,
    setShowAgentPlan,
    setShowResearchHistory,
  });

  const { stop: handleStop, isStopping } = useRealtimeStopController({
    threadId,
    t,
    tasks,
    stopThread: thread.stop,
    isLoading: thread.isLoading,
  });

  const panelOpeners = useWorkbenchPanelOpeners({
    ...workbenchFocus,
    ...workbenchSurfaceSetters,
    threadId,
    isEchoAssistant,
    showResearch,
    researchJob,
    researchError,
    showAutomationPanel,
    showResearchHistory,
    artifactsOpen,
    showAgentPlan,
    showAgentWorkbench: workbenchAvailability.showAgentWorkbench,
    agentWorkbenchTab,
    artifacts,
    setArtifacts,
    selectArtifact,
  });
  const openFinalArtifactPanel = useArtifactOpenRequests({
    threadId,
    openWorkbenchArtifact: panelOpeners.openWorkbenchArtifact,
    finalArtifactEntries: agentRunState.finalArtifactEntries,
  });
  const panelSwitches = useRightPanelSwitches({
    ...workbenchSurfaceSetters,
    effectiveAgentId,
    isEchoAssistant,
    hasResearchPanel: panelOpeners.hasResearchPanel,
    showAgentPlan,
    showAutomationPanel,
    showResearchHistory,
    setShowAutomationPanel,
  });

  const currentAgent = useMemo(
    () => ({
      name: collab.mainPerspectiveAgentId,
      display_name:
        collab.perspectiveDisplayAgent?.display_name ||
        collab.mainPerspectiveAgentId,
      avatar_url:
        collab.perspectiveDisplayAgent?.avatar_url ||
        `/api/agents/${encodeURIComponent(collab.mainPerspectiveAgentId)}/avatar`,
      icon: collab.perspectiveDisplayAgent?.icon || null,
      execution_engine: workspace.selectedExecutionEngine,
    }),
    [
      collab.mainPerspectiveAgentId,
      collab.perspectiveDisplayAgent,
      workspace.selectedExecutionEngine,
    ],
  );

  const handleOpenDiff = useCallback(() => {
    setAgentWorkbenchManuallyOpened(true);
    setAgentWorkbenchTab("diff");
    setAgentWorkbenchTabTouched(true);
  }, [
    setAgentWorkbenchManuallyOpened,
    setAgentWorkbenchTab,
    setAgentWorkbenchTabTouched,
  ]);

  const hasSecondaryPanel =
    (isEchoAssistant && showAutomationPanel) ||
    showResearchHistory ||
    (showResearch && (Boolean(researchJob) || Boolean(researchError))) ||
    showAgentPlan ||
    workbenchAvailability.showAgentWorkbench;

  return {
    handleModelSwitchNotice,
    conversationTimelineEntries,
    ...contextWindow,
    pendingNetworkRegen,
    handleAuthorizeNetwork,
    previewBlocks,
    lastTurnMessages,
    lastTurnUserInput,
    resultPreviewUrl,
    progressOutline,
    agentDisplayEvents,
    workbenchDisplayEvents,
    replayBlocks,
    handleExportReplay,
    latestAutomationEvent,
    ...agentRunState,
    ...workbenchAvailability,
    ...projectAgentModeHandlers,
    handleSubmit,
    handleSendFollowUp,
    handleRetryTask,
    ...composerSettingsHandlers,
    handleDeepResearch,
    handleStop,
    isStopping,
    ...panelOpeners,
    openFinalArtifactPanel,
    ...panelSwitches,
    currentAgent,
    handleOpenDiff,
    hasSecondaryPanel,
  };
}
