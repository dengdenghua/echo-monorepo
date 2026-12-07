import { GlobeIcon, PackageIcon, TerminalIcon } from "lucide-react";
import { lazy, Suspense, type ReactNode } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { workbenchUxCopy } from "@/core/i18n/locales/workbench-ux";
import { cn } from "@/lib/utils";
import { WorkbenchDiffTab } from "./workbench-diff-tab";

const LazyTerminalPanel = lazy(() =>
  import("../terminal-panel").then((m) => ({ default: m.TerminalPanel })),
);
import { WorkbenchEmptyPage } from "../agent-workbench-pages";
import type { AgentWorkbenchTabId, DiffEntry } from "../agent-workbench-utils";
import { WorkbenchTabHeader, type WorkbenchTab } from "./workbench-tab-header";
import type { AgentRunState } from "../agent-run-status";

export function EmptyShellView({
  mainButton,
  visibleTabs,
  workbenchTabs,
  closedTabs,
  effectiveActiveTab,
  onTabClick,
  onTabClose,
  onRestoreAllTabs,
  hideMainButton = false,
  onClose,
  visibleDiffEntries,
  threadId,
  inferredWorkDir,
  browserTabPage,
  isLoading,
  className,
  machineRail,
}: {
  mainButton: {
    active: boolean;
    label: string;
    onClick: () => void;
    runState: AgentRunState;
    title: string;
  };
  visibleTabs: WorkbenchTab[];
  workbenchTabs: WorkbenchTab[];
  closedTabs: Set<AgentWorkbenchTabId>;
  effectiveActiveTab:
    | "agent"
    | "diff"
    | "terminal"
    | "browser"
    | "artifacts"
    | "design"
    | "project";
  onTabClick: (tabId: AgentWorkbenchTabId) => void;
  onTabClose: (tabId: AgentWorkbenchTabId) => void;
  onRestoreAllTabs?: () => void;
  hideMainButton?: boolean;
  onClose?: () => void;
  visibleDiffEntries: DiffEntry[];
  threadId?: string | null;
  inferredWorkDir?: string;
  browserTabPage: ReactNode;
  isLoading?: boolean;
  className?: string;
  machineRail: ReactNode;
}) {
  const { t, locale } = useI18n();
  const uxCopy = workbenchUxCopy(locale);
  const diffEmptyActions = (
    <>
      <button
        type="button"
        onClick={() => onTabClick("terminal")}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/70"
      >
        <TerminalIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {uxCopy.openTerminal}
      </button>
      <button
        type="button"
        onClick={() => onTabClick("artifacts")}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/70"
      >
        <PackageIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {uxCopy.openArtifacts}
      </button>
    </>
  );
  const artifactsEmptyActions = (
    <>
      <button
        type="button"
        onClick={() => onTabClick("browser")}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/70"
      >
        <GlobeIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {uxCopy.openPreview}
      </button>
      <button
        type="button"
        onClick={() => onTabClick("terminal")}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/70"
      >
        <TerminalIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {uxCopy.openTerminal}
      </button>
    </>
  );
  const emptyEmbeddedPage =
    effectiveActiveTab === "diff" ? (
      <WorkbenchDiffTab
        threadId={threadId}
        entries={visibleDiffEntries}
        emptyActions={diffEmptyActions}
      />
    ) : effectiveActiveTab === "terminal" ? (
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
    ) : effectiveActiveTab === "browser" ? (
      browserTabPage
    ) : effectiveActiveTab === "artifacts" ? (
      <WorkbenchEmptyPage
        icon={PackageIcon}
        title={t.conversation.artifactsTitle}
        description={t.conversation.noChangesArtifacts}
        actions={artifactsEmptyActions}
      />
    ) : (
      <WorkbenchEmptyPage
        title={t.agentWorkbenchPanel.robot}
        description={
          isLoading
            ? t.agentWorkbenchPanel.startingRobotProcess
            : t.agentWorkbenchPanel.noRunningRobotProcess
        }
      />
    );

  return (
    <div
      className={cn(
        "flex size-full min-h-0 flex-col bg-[color:color-mix(in_oklab,var(--muted)_46%,var(--background))]",
        className,
      )}
    >
      <WorkbenchTabHeader
        mainButton={mainButton}
        hideMainButton={hideMainButton}
        visibleTabs={visibleTabs}
        workbenchTabs={workbenchTabs}
        closedTabs={closedTabs}
        effectiveActiveTab={effectiveActiveTab}
        onTabClick={onTabClick}
        onTabClose={onTabClose}
        onRestoreAllTabs={onRestoreAllTabs}
        onClose={onClose}
      />
      <section
        aria-label={t.sidebar.ariaAgentWorkbench}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background/70"
      >
        {emptyEmbeddedPage}
      </section>
      {machineRail}
    </div>
  );
}
