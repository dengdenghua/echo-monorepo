import { lazy, Suspense, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ListChecksIcon } from "lucide-react";

import { SystemModelStatus } from "@/appliance/system-model-status";
import { useEchoTaskProjection } from "@/appliance/task-space";
import { ShellModeSwitch } from "@/components/retained-shell-routes";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";

const LazyTaskSpacePanel = lazy(() =>
  import("@/appliance/task-space-panel").then((module) => ({
    default: module.TaskSpacePanel,
  })),
);

/**
 * Host status bar and task-space drawer rendered when Echo OS presents the
 * workspace in standalone workbench mode (`?presentation=workbench`).
 */
export function OsWorkbenchStatusBar({
  embeddedInWindow,
  activeAgentId,
  currentSearch,
  variant = "bar",
}: {
  embeddedInWindow: boolean;
  activeAgentId: string;
  currentSearch: string;
  variant?: "bar" | "toolbar";
}) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const embeddedWorkspace =
    searchParams.get("embedded") === "design" ||
    searchParams.get("embedded") === "app";
  const workbenchPresentation =
    !embeddedInWindow &&
    !embeddedWorkspace &&
    searchParams.get("presentation") === "workbench";
  const [taskSpaceOpen, setTaskSpaceOpen] = useState(false);

  const {
    projection: taskProjection,
    loading: taskProjectionLoading,
    error: taskProjectionError,
    refresh: refreshTaskProjection,
    takeover: takeoverTaskProjection,
    resumeExecution: resumeTaskProjection,
    decideApproval: decideTaskApproval,
  } = useEchoTaskProjection(workbenchPresentation);

  if (!workbenchPresentation) return null;

  const taskSpaceTrigger = (
    <button
      type="button"
      aria-label="任务空间"
      title="任务空间"
      onClick={() => setTaskSpaceOpen(true)}
      className="relative inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"
    >
      <ListChecksIcon className="size-3.5" />
      <span className="hidden sm:inline">任务空间</span>
      {(taskProjection?.counts.waitingApproval ?? 0) > 0 && (
        <span className="grid min-w-4 place-items-center rounded-full bg-warning px-1 text-micro font-semibold leading-4 text-background">
          {Math.min(taskProjection!.counts.waitingApproval, 99)}
        </span>
      )}
    </button>
  );

  const systemModelStatus = (
    <SystemModelStatus
      onOpenSettings={() =>
        window.dispatchEvent(
          new CustomEvent("echo:open-settings", {
            detail: { tab: "models" },
          }),
        )
      }
    />
  );

  return (
    <>
      {variant === "toolbar" ? (
        <div
          role="region"
          aria-label="工作台系统状态"
          data-testid="os-workbench-toolbar-actions"
          className="desktop-toolbar-host-actions flex shrink-0 items-center gap-1.5"
        >
          {taskSpaceTrigger}
          {systemModelStatus}
          <span
            aria-hidden="true"
            className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70"
          />
          <ShellModeSwitch />
        </div>
      ) : (
        <header
          aria-label="工作台系统状态"
          className="flex shrink-0 items-center justify-between border-b px-3 py-1.5"
        >
          <ShellModeSwitch />
          <div className="flex items-center gap-1.5">
            {taskSpaceTrigger}
            {systemModelStatus}
          </div>
        </header>
      )}
      {taskSpaceOpen ? (
        <Suspense fallback={null}>
          <LazyTaskSpacePanel
            open={taskSpaceOpen}
            projection={taskProjection}
            loading={taskProjectionLoading}
            error={taskProjectionError}
            onClose={() => setTaskSpaceOpen(false)}
            onRefresh={refreshTaskProjection}
            onTakeover={takeoverTaskProjection}
            onResumeExecution={resumeTaskProjection}
            onApprovalDecision={decideTaskApproval}
            onOpenWorkspace={(task, artifact) => {
              setTaskSpaceOpen(false);
              navigate(
                preserveWorkbenchPresentation(
                  taskWorkspaceRoute({
                    threadId: task?.threadId ?? undefined,
                    agentId: task?.agentId ?? activeAgentId,
                    artifact,
                  }),
                  currentSearch,
                ),
              );
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
