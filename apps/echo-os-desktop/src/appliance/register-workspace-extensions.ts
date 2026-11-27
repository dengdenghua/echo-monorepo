import { NasAlertNotifications } from "@/appliance/nas-alert-notifications";
import { OsWorkbenchStatusBar } from "@/appliance/os-workbench-status-bar";
import { useAgentPhotoResults } from "@/appliance/use-agent-photo-results";
import { StandaloneAppDirectory } from "@/components/store/standalone-app-directory";
import { TaskApprovalBanner } from "@/components/workspace/agent-workbench-panel/task-approval-banner";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline";
import {
  registerHubStandaloneAppsSection,
  registerRealtimeToolEventObserver,
  registerWorkbenchHeaderBanner,
  registerWorkbenchStatusBar,
  registerWorkspaceDesktopHref,
  registerWorkspaceNotificationHost,
} from "@/core/workspace/host-extensions";

function AgentPhotoResultsObserver({
  events,
}: {
  events: readonly LiveToolEvent[];
}) {
  useAgentPhotoResults(events);
  return null;
}

/**
 * Registers all Echo OS host extensions into `@echo/web-shared` slots so
 * workspace layouts, HUB, and thread pages remain unified without forks.
 */
export function registerOsWorkspaceExtensions(): void {
  registerWorkbenchHeaderBanner(TaskApprovalBanner);
  registerHubStandaloneAppsSection(StandaloneAppDirectory);
  registerRealtimeToolEventObserver(AgentPhotoResultsObserver);
  registerWorkspaceNotificationHost(NasAlertNotifications);
  registerWorkbenchStatusBar(OsWorkbenchStatusBar);
  registerWorkspaceDesktopHref("/desktop");
}
