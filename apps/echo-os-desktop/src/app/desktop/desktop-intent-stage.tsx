import { lazy, Suspense } from "react";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { isLocalDatabaseRoute } from "@/core/workbench/apps";
import {
  IntentDesktopSurface,
  type DesktopMode,
  type DesktopTheme,
} from "@/appliance/intent-desktop-surface";
import { saveAutomationTarget } from "@/core/automation/target";
import {
  dismissCrossScreenHandoff,
  type CrossScreenHandoff,
} from "@/core/ambient";
import { pushCrossDeviceClipboard } from "@/appliance/super-device-clipboard";
import type { EchoTaskProjectionResponse } from "@/appliance/task-space";
import { MacDesktopIcon } from "@/appliance/shell/mac-shell-core";
import type { MacShellApp } from "@/appliance/shell/mac-shell-types";
import {
  DESKTOP_WORKBENCH_APP,
  stageWorkbenchComposerFiles,
  type DesktopApp,
} from "./desktop-apps-registry";
import type { DesktopAgentSummary, useDesktopApprovals } from "./use-desktop-approvals";
import type { useDesktopWindowActions } from "./use-desktop-window-actions";
import type { useDesktopAppLauncher } from "./use-desktop-app-launcher";
import type { useDesktopSuggestions } from "./use-desktop-suggestions";
import type { useDesktopIntentRunner } from "./use-desktop-intent-runner";

const OPEN_EDGE_SUPERHUB_EVENT = "echo:open-edge-superhub";

const DesktopStartGuide = lazy(() =>
  import("@/appliance/desktop-start-guide").then((m) => ({
    default: m.DesktopStartGuide,
  })),
);

interface DesktopIntentStageProps {
  actor: string;
  userIdentity: string;
  isTvPreview: boolean;
  desktopMode: DesktopMode;
  setDesktopMode: (mode: DesktopMode) => void;
  desktopTheme: DesktopTheme;
  handleSelectDesktopTheme: (theme: DesktopTheme) => void;
  focusMode: boolean;
  taskProjection: EchoTaskProjectionResponse | null;
  taskProjectionError: string | null;
  desktopAgents: DesktopAgentSummary[];
  visibleDesktopApps: readonly DesktopApp[];
  desktopShortcuts: readonly MacShellApp[];
  windowActions: ReturnType<typeof useDesktopWindowActions>;
  appLauncher: ReturnType<typeof useDesktopAppLauncher>;
  suggestionsState: ReturnType<typeof useDesktopSuggestions>;
  approvals: ReturnType<typeof useDesktopApprovals>;
  intentRunner: ReturnType<typeof useDesktopIntentRunner>;
  onOpenTV?: () => void;
  onOpenMissionControl?: () => void;
  onOpenSpotlightWithQuery?: (query: string) => void;
}

export function DesktopIntentStage({
  actor,
  userIdentity,
  isTvPreview,
  desktopMode,
  setDesktopMode,
  desktopTheme,
  handleSelectDesktopTheme,
  focusMode,
  taskProjection,
  taskProjectionError,
  desktopAgents,
  visibleDesktopApps,
  desktopShortcuts,
  windowActions,
  appLauncher,
  suggestionsState,
  approvals,
  intentRunner,
  onOpenTV,
  onOpenMissionControl,
  onOpenSpotlightWithQuery,
}: DesktopIntentStageProps) {
  return (
    <div className="relative z-10 min-h-0 flex-1 pt-[var(--mac-menu-height)]">
      <IntentDesktopSurface
        onOpenPhoneMirror={appLauncher.openPhoneMirror}
        mode={desktopMode}
        onModeChange={setDesktopMode}
        theme={desktopTheme}
        onThemeChange={handleSelectDesktopTheme}
        hideTopControlBar={true}
        suppressBackgroundSurface={
          desktopMode === "workspace" &&
          (windowActions.hasForegroundWindow || focusMode)
        }
        onQuickOfficeLayout={windowActions.applyOfficeLayoutPreset}
        tasks={taskProjection?.tasks ?? (taskProjectionError ? [] : undefined)}
        tasksAvailable={
          taskProjection ? taskProjection.available : !taskProjectionError
        }
        agents={desktopAgents}
        suggestions={suggestionsState.desktopSuggestions}
        onExecuteInstantAction={intentRunner.executeInstantDesktopAction}
        onAcceptSuggestion={suggestionsState.handleAcceptDesktopSuggestion}
        onDismissSuggestion={suggestionsState.handleDismissDesktopSuggestion}
        trustedMcpCount={suggestionsState.trustedMcpCount}
        onlineAndroidDeviceCount={suggestionsState.onlineAndroidDeviceCount}
        onOpenMemorySentinel={() =>
          suggestionsState.setMemorySentinelOpen(true)
        }
        onHandoffTaskToTV={suggestionsState.handleHandoffTaskToTV}
        incomingHandoffs={suggestionsState.incomingTvHandoffs}
        onAcceptHandoff={(handoff: CrossScreenHandoff) => {
          dismissCrossScreenHandoff(handoff.id, actor);
          if (handoff.threadId) {
            windowActions.openWorkspace(
              taskWorkspaceRoute({
                threadId: handoff.threadId,
              }),
              { title: `接力 · ${handoff.title}` },
            );
            return;
          }
          appLauncher.openApp(
            DESKTOP_WORKBENCH_APP,
            taskWorkspaceRoute({
              prompt: handoff.prompt || handoff.summary || handoff.title,
            }),
          );
        }}
        onDismissHandoff={suggestionsState.handleDismissTvHandoff}
        exposeInsertTextRef={suggestionsState.intentInsertTextRef}
        onOpenTask={windowActions.openTaskThread}
        onOpenTaskSpace={windowActions.openTaskSpace}
        onRequestApprovalDecision={
          approvals.handleRequestDesktopApprovalDecision
        }
        onOpenWorkbench={(prompt, agentId, files) => {
          saveAutomationTarget("new", intentRunner.boundAutomationTarget);
          if (files && files.length > 0) {
            void stageWorkbenchComposerFiles(files).finally(() => {
              appLauncher.openApp(
                DESKTOP_WORKBENCH_APP,
                taskWorkspaceRoute({ prompt, agentId }),
              );
            });
            return;
          }
          appLauncher.openApp(
            DESKTOP_WORKBENCH_APP,
            taskWorkspaceRoute({ prompt, agentId }),
          );
        }}
        onDispatchIntent={intentRunner.dispatchDesktopIntent}
        automationBinding={intentRunner.desktopAutomationBinding}
        onAutomationBindingChange={intentRunner.handleAutomationBindingChange}
        onOpenOperatorPip={() => intentRunner.setOperatorPipOpen(true)}
        onOpenAutomationSetup={() => intentRunner.setAutomationSetupOpen(true)}
        proactiveWhisper={suggestionsState.proactiveWhisper}
        ambientContextCards={suggestionsState.ambientContextCards}
        stagedHubCount={suggestionsState.stagedHubItems.length}
        onOpenSuperHub={() =>
          window.dispatchEvent(new Event(OPEN_EDGE_SUPERHUB_EVENT))
        }
        proactiveInsightsRefreshing={suggestionsState.refreshingInsights}
        onExecuteProactiveWhisper={intentRunner.handleExecuteProactiveWhisper}
        onDismissProactiveWhisper={
          suggestionsState.handleDismissProactiveWhisper
        }
        onRefreshProactiveInsights={
          suggestionsState.handleRefreshProactiveInsights
        }
        ephemeralReadyTask={suggestionsState.ephemeralReadyTask}
        onOpenEphemeralResult={(task) =>
          suggestionsState.setEphemeralResultTask(task)
        }
        onDismissEphemeralResult={suggestionsState.handleDismissEphemeralTask}
        contextNodes={suggestionsState.contextNodes}
        onDismissContextNode={(nodeId) => {
          void suggestionsState.removeDesktopContextNode(nodeId);
        }}
        onRecordContextNode={(input) => {
          void suggestionsState.recordDesktopContext(input);
        }}
        onStageRegionToSuperHub={(capture) => {
          const payload = [capture.appHint, capture.textSnippet]
            .filter(Boolean)
            .join(" · ");
          if (payload) {
            void pushCrossDeviceClipboard(
              payload,
              "ECHO OS 屏幕圈选",
              "desktop",
              { kind: "text" },
            ).catch(() => {});
          }
        }}
        onOpenLocalEphemeral={(task) =>
          suggestionsState.setEphemeralResultTask(task)
        }
        onOpenBrowser={() => {
          setDesktopMode("workspace");
          windowActions.openBrowser();
        }}
        onOpenApp={(appId) => {
          const app = visibleDesktopApps.find((entry) => entry.route === appId);
          if (app) appLauncher.openApp(app);
        }}
      >
        {!isTvPreview && (
          <Suspense fallback={null}>
            <DesktopStartGuide
              identity={userIdentity}
              completedTasks={taskProjection?.counts.completed ?? 0}
              modelReady={desktopAgents.length > 0}
              onStorage={() => appLauncher.openSystemSettingsSection("sharing")}
              onModel={() => appLauncher.openSystemAgentSettings("models")}
              onPermissions={() =>
                appLauncher.openSystemAgentSettings("computerControl")
              }
              onStart={(prompt) =>
                appLauncher.openApp(
                  DESKTOP_WORKBENCH_APP,
                  taskWorkspaceRoute({ prompt }),
                )
              }
              onResults={() => windowActions.setTaskSpaceOpen(true)}
              onDatabase={() => {
                const app = visibleDesktopApps.find((entry) =>
                  isLocalDatabaseRoute(entry.route),
                );
                if (app) appLauncher.openApp(app);
              }}
              onApps={appLauncher.openAppStore}
              onOpenOrgCollab={() =>
                windowActions.applyOfficeLayoutPreset("org-collab")
              }
              onOpenGuardrails={() =>
                appLauncher.openSystemSettingsSection("guardrails")
              }
              onOpenTV={onOpenTV}
              onOpenMissionControl={onOpenMissionControl}
              onOpenSpotlightWithQuery={onOpenSpotlightWithQuery}
            />
          </Suspense>
        )}
        {desktopMode !== "pure" && !focusMode && (
          <div className="mac-desktop-icons">
            {desktopShortcuts.map((app) => (
              <MacDesktopIcon key={app.id} app={app} />
            ))}
          </div>
        )}
      </IntentDesktopSurface>
    </div>
  );
}
