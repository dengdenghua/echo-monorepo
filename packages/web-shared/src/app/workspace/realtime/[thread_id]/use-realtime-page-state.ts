import { objectLike } from "@/core/utils/guards";
import {
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import {
  useLocation,
  useNavigate,
  useParams,
  type NavigateFunction,
  type NavigateOptions,
  type To,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { useArtifacts } from "@/components/workspace/artifacts";
import { useModels } from "@/core/models/hooks";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { useThreadSettings } from "@/core/settings";

import type { ThreadRouteState } from "./page-utils";
import { useAutomationTarget } from "./use-automation-target";
import { useEmbeddedDesignChat } from "./use-embedded-design-chat";
import { useProjectAgentModeState } from "./use-project-agent-mode";
import { useRealtimeAgentRoute } from "./use-realtime-agent";
import { useResearchViewState } from "./use-research-view-state";
import { useThreadIdentity, useThreadWorkspace } from "./use-thread-workspace";
import {
  useUtilityPanels,
  useWorkbenchFocusState,
  useWorkbenchSurfaceState,
} from "./use-workbench-surface";

/**
 * Core page-level state, URL/route metadata, workspace/identity queries,
 * and workbench surface/focus state for `RealtimePageContent`.
 */
export function useRealtimePageState({
  threadId,
  isNewThread,
  activeThreadIdRef,
}: {
  threadId: string;
  isNewThread: boolean;
  activeThreadIdRef: MutableRefObject<string>;
}) {
  const artifactsState = useArtifacts();
  const [settings, setSettings] = useThreadSettings(threadId);
  const researchState = useResearchViewState(threadId, activeThreadIdRef);
  const [chatsDrawerOpen, setChatsDrawerOpen] = useState(false);
  const utilityPanels = useUtilityPanels();
  const projectAgentModeState = useProjectAgentModeState();

  const localStartedThreadIdRef = useRef<string | null>(null);
  const threadQueryScope = { threadId, isNewThread, localStartedThreadIdRef };
  const threadWorkspace = useThreadWorkspace(threadQueryScope);
  const automationTargetState = useAutomationTarget(threadId);
  const threadIdentity = useThreadIdentity(threadQueryScope);
  const { models } = useModels();

  const rawNavigate = useNavigate();
  const location = useLocation();
  const navigate: NavigateFunction = useMemo(() => {
    const wrapped: NavigateFunction = (
      toOrDelta: To | number,
      options?: NavigateOptions,
    ) => {
      if (typeof toOrDelta === "number") {
        return rawNavigate(toOrDelta);
      }
      if (typeof toOrDelta === "string") {
        return rawNavigate(
          preserveWorkbenchPresentation(toOrDelta, location.search),
          options,
        );
      }
      return rawNavigate(toOrDelta, options);
    };
    return wrapped;
  }, [location.search, rawNavigate]);

  const workbenchSurface = useWorkbenchSurfaceState({
    threadId,
    isNewThread,
    pathname: location.pathname,
  });

  // Every explicit surface switch hands the one right-hand panel over with
  // the same setters; spread into the hooks that open a surface.
  const workbenchSurfaceSetters = {
    closeSpecialUtilityPanels: utilityPanels.closeSpecialUtilityPanels,
    setArtifactsOpen: artifactsState.setOpen,
    setShowResearch: researchState.setShowResearch,
    setShowAgentPlan: workbenchSurface.setShowAgentPlan,
    setShowResearchHistory: workbenchSurface.setShowResearchHistory,
    setAgentWorkbenchManuallyOpened:
      workbenchSurface.setAgentWorkbenchManuallyOpened,
    setAgentWorkbenchTab: workbenchSurface.setAgentWorkbenchTab,
    setAgentWorkbenchTabTouched: workbenchSurface.setAgentWorkbenchTabTouched,
  };

  const workbenchFocus = useWorkbenchFocusState({
    threadId,
    ...workbenchSurfaceSetters,
  });

  const routeState = useMemo<ThreadRouteState | null>(() => {
    const state = objectLike(location.state);
    if (!state) return null;
    return {
      threadOwnerAgentId:
        typeof state.threadOwnerAgentId === "string"
          ? state.threadOwnerAgentId
          : undefined,
      workspacePath:
        typeof state.workspacePath === "string"
          ? state.workspacePath
          : undefined,
      openProjectWorkbench: state.openProjectWorkbench === true,
      openHumanInviteAfterCreate: state.openHumanInviteAfterCreate === true,
    };
  }, [location.state]);
  const isProjectHomeThread = Boolean(
    threadIdentity.threadIdentityQuery.data?.metadata?.["project_home"] ||
      threadIdentity.threadIdentityQuery.data?.values?.["project_home"],
  );

  const params = useParams<{ agentName?: string }>();
  const qc = useQueryClient();
  const searchParams = useMemo(
    () => new URLSearchParams(location.search),
    [location.search],
  );

  const embeddedDesign = useEmbeddedDesignChat({
    searchParams,
    designCapabilitiesMetadata:
      threadIdentity.threadIdentityQuery.data?.metadata?.design_capabilities,
    setProjectAgentMode: projectAgentModeState.setProjectAgentMode,
  });

  const agentRoute = useRealtimeAgentRoute({
    searchParams,
    agentNameParam: params.agentName,
    pathname: location.pathname,
    isNewThread,
    routeState,
    threadIdentityData: threadIdentity.threadIdentityQuery.data,
  });

  return {
    artifactsState,
    settings,
    setSettings,
    researchState,
    chatsDrawerOpen,
    setChatsDrawerOpen,
    utilityPanels,
    projectAgentModeState,
    localStartedThreadIdRef,
    threadQueryScope,
    threadWorkspace,
    automationTargetState,
    threadIdentity,
    models,
    location,
    navigate,
    workbenchSurface,
    workbenchSurfaceSetters,
    workbenchFocus,
    routeState,
    isProjectHomeThread,
    qc,
    searchParams,
    embeddedDesign,
    agentRoute,
  };
}
