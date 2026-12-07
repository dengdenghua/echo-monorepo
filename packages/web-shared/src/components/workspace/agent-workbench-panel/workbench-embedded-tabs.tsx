import { PackageIcon } from "lucide-react";
import { lazy, Suspense, type ReactNode } from "react";

import { ToolEffectDetailPanel } from "@/components/workspace/tool-effect-detail-panel";
import { useI18n } from "@/core/i18n/hooks";
import { AgentDiffPage, WorkbenchEmptyPage } from "../agent-workbench-pages";
import type { AgentWorkbenchTabId, DiffEntry } from "../agent-workbench-utils";
import type { LiveToolEvent } from "../live-tool-timeline";
import { ArtifactInlinePreviewEmbedded } from "./artifact-inline-preview";
import type { WorkbenchRosterSeat } from "./helpers";
import {
  ProjectOsTab,
  ProjectOsTabError,
  ProjectOsTabLoading,
} from "./project-os-tab";
import { WorkbenchDiffTab } from "./workbench-diff-tab";

const LazyTerminalPanel = lazy(() =>
  import("@/components/workspace/terminal-panel").then((m) => ({
    default: m.TerminalPanel,
  })),
);

export function WorkbenchEmbeddedTabs({
  selectedEffectKey,
  onClearEffectKey,
  effectiveActiveTab,
  visibleDiffEntries,
  allEvents,
  diffEmptyActions,
  threadId,
  inferredWorkDir,
  workspaceWorkDir,
  browserTabPage,
  runBlocked,
  runSettled,
  isLoading,
  artifactsEmptyActions,
  boundProject,
  projectOsIsError,
  onRefetchProjectOs,
  rosterSeats,
  groupTitle,
  currentThreadTitle,
  onOpenArtifact,
  onInvitePeople,
  onProjectCommand,
  onSelectTab,
  agentKanbanPage,
}: {
  selectedEffectKey: string | null;
  onClearEffectKey: () => void;
  effectiveActiveTab: string;
  visibleDiffEntries: DiffEntry[];
  allEvents?: LiveToolEvent[];
  diffEmptyActions: ReactNode;
  threadId?: string | null;
  inferredWorkDir?: string;
  workspaceWorkDir?: string;
  browserTabPage: ReactNode;
  runBlocked?: boolean;
  runSettled?: boolean;
  isLoading?: boolean;
  artifactsEmptyActions: ReactNode;
  boundProject: Parameters<typeof ProjectOsTab>[0]["state"] | null | undefined;
  projectOsIsError: boolean;
  onRefetchProjectOs: () => void;
  rosterSeats: WorkbenchRosterSeat[];
  groupTitle?: string | null;
  currentThreadTitle?: string | null;
  onOpenArtifact?: (path: string) => void;
  onInvitePeople?: () => void;
  onProjectCommand?: (command: string) => void | Promise<void>;
  onSelectTab?: (tab: AgentWorkbenchTabId) => void;
  agentKanbanPage: ReactNode;
}) {
  const { t } = useI18n();

  if (selectedEffectKey && effectiveActiveTab === "agent") {
    return (
      <ToolEffectDetailPanel
        effectKey={selectedEffectKey}
        onBack={onClearEffectKey}
      />
    );
  }
  if (effectiveActiveTab === "diff") {
    return (
      <WorkbenchDiffTab
        threadId={threadId}
        entries={visibleDiffEntries}
        emptyActions={diffEmptyActions}
      />
    );
  }
  if (effectiveActiveTab === "terminal") {
    return (
      <Suspense
        fallback={
          <div
            className="flex min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground"
            aria-busy="true"
          />
        }
      >
        <LazyTerminalPanel
          sessionId={`agent-workbench-${threadId ?? "local"}`}
          cwd={inferredWorkDir}
          className="min-h-0 flex-1"
        />
      </Suspense>
    );
  }
  if (effectiveActiveTab === "browser") {
    return <>{browserTabPage}</>;
  }
  if (effectiveActiveTab === "artifacts") {
    return threadId ? (
      <ArtifactInlinePreviewEmbedded
        threadId={threadId}
        currentTurnEntries={visibleDiffEntries}
        allEvents={allEvents}
        workDir={workspaceWorkDir}
        runBlocked={runBlocked}
        runSettled={runSettled}
        isLoading={isLoading}
      />
    ) : (
      <WorkbenchEmptyPage
        icon={PackageIcon}
        title={t.conversation.artifactsTitle}
        description={t.conversation.noChangesArtifacts}
        actions={artifactsEmptyActions}
      />
    );
  }
  if (effectiveActiveTab === "project") {
    if (boundProject) {
      return (
        <ProjectOsTab
          state={boundProject}
          rosterSeats={rosterSeats}
          groupTitle={groupTitle}
          currentThreadTitle={currentThreadTitle}
          onOpenArtifact={onOpenArtifact}
          onInvitePeople={onInvitePeople}
          onProjectCommand={onProjectCommand}
          commandBusy={isLoading}
          onRefetch={onRefetchProjectOs}
        />
      );
    }
    if (projectOsIsError) {
      return <ProjectOsTabError onRetry={onRefetchProjectOs} />;
    }
    return <ProjectOsTabLoading />;
  }
  return <>{agentKanbanPage}</>;
}
