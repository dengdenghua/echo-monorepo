import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { worktreeCopy } from "@/core/i18n/locales/worktrees";
import { sessionStatusCopy } from "@/core/i18n/locales/session-status";
import { registerSessionStatusMenu } from "@/core/realtime/session-status-menu";
import { artifactDisplayPath } from "@/core/artifacts/utils";
import { getFileIcon, getFileName } from "@/core/utils/files";
import { useOptionalArtifacts } from "./artifacts/context";
import {
  SessionStatusGlyph,
  contextUsage,
  ringColorClass,
} from "./chat-input-box/context-usage-details";

/** The menu lists the first few outputs; the 产物 tab has them all. */
const OUTPUTS_SHOWN = 5;
import {
  SessionContextSection,
  SessionEnvironmentRows,
  hasDistinctSessionEnvironment,
  type SessionContextStatus,
  type SessionEnvironment,
} from "./session-status-sections";
import { SessionEngineQuotaSection } from "./session-engine-quota";
import {
  readSessionStatusRailOpen,
  useSessionStatusRail,
  writeSessionStatusRailOpen,
} from "./session-status-rail-slot";
import { WorktreeDialog } from "./worktree-dialog";
import {
  FileDiffIcon,
  FileTextIcon,
  GitBranchIcon,
  GitForkIcon,
  GlobeIcon,
  ListFilterIcon,
  MonitorIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RoutedWebLink } from "@/components/ui/routed-web-link";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import {
  isPrivateAgentGroundingSource,
  type GroundingSource,
} from "@/core/realtime/items";
import { useGitSummary } from "@/core/workspace/use-git-summary";
import { buildObservedReferenceTabs } from "./agent-workbench-pages";
import type { LiveToolEvent } from "./live-tool-timeline";
import { isFileMutationToolName } from "./tool-name-groups";
import {
  SessionBackgroundTasks,
  useSessionBackgroundTasks,
} from "./session-background-tasks";
import { toWorkBlocks } from "./work-blocks";

import { HeaderActionTooltip, headerActionClass } from "./header-action";

interface Source {
  title: string;
  path?: string;
  url?: string;
}

const DOCKED_ROW_CLASS =
  "flex min-h-8 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

function unwrapToolInputArgs(
  input: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!input) return undefined;
  const nested = input.arguments;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return input;
}

/** Collect created/updated file paths from completed tool events. */
export function extractOutputPathsFromEvents(events: LiveToolEvent[]): string[] {
  const out: string[] = [];
  for (const event of events) {
    if (event.status !== "done") continue;
    const args = unwrapToolInputArgs(event.input);
    const changes = Array.isArray(args?.changes)
      ? args.changes
      : Array.isArray(event.input?.changes)
        ? event.input.changes
        : null;
    if ((event.name === "file_change" || isFileMutationToolName(event.name)) && changes) {
      for (const rawChange of changes) {
        if (!rawChange || typeof rawChange !== "object") continue;
        const change = rawChange as { op?: unknown; path?: unknown };
        if (change.op === "delete") continue;
        if (typeof change.path === "string" && change.path.trim()) {
          out.push(change.path.trim());
        }
      }
      continue;
    }
    if (isFileMutationToolName(event.name) || event.name === "file_change") {
      const candidate =
        args?.path ?? args?.file_path ?? args?.target_file ?? args?.filepath;
      if (typeof candidate === "string" && candidate.trim()) {
        out.push(candidate.trim());
      }
      if (Array.isArray(event.filesTouched)) {
        for (const touched of event.filesTouched) {
          if (typeof touched === "string" && touched.trim()) {
            out.push(touched.trim());
          }
        }
      }
    }
  }
  return out;
}

function StatusSectionHeading({
  inMenu,
  className,
  children,
}: {
  inMenu: boolean;
  className: string;
  children: ReactNode;
}) {
  if (inMenu) {
    return <DropdownMenuLabel className={className}>{children}</DropdownMenuLabel>;
  }
  return <div className={className}>{children}</div>;
}

function StatusActionRow({
  inMenu,
  menuRowClass,
  title,
  disabled,
  onAction,
  keepMenuOpen = false,
  children,
}: {
  inMenu: boolean;
  menuRowClass: string;
  title?: string;
  disabled?: boolean;
  onAction: () => void;
  keepMenuOpen?: boolean;
  children: ReactNode;
}) {
  if (inMenu) {
    return (
      <DropdownMenuItem
        className={menuRowClass}
        title={title}
        disabled={disabled}
        onSelect={(event) => {
          if (keepMenuOpen) event.preventDefault();
          onAction();
        }}
      >
        {children}
      </DropdownMenuItem>
    );
  }
  return (
    <button
      type="button"
      className={DOCKED_ROW_CLASS}
      title={title}
      disabled={disabled}
      onClick={onAction}
    >
      {children}
    </button>
  );
}

/**
 * Sticky footer that tells the reader the menu still has rows below.
 *
 * The menu body scrolls inside Radix's available-height clamp, so a long
 * 产出/来源 tail otherwise just looks like it ends. The hint hides itself
 * once the reader reaches the bottom.
 *
 * It lives inside the menu body instead of the menu component so the scroll
 * container is guaranteed to exist when this mounts: the menu's own open
 * effect runs before Radix has committed the portal content, so a ref there
 * is still null. The element always renders (hidden when idle) because
 * ``closest`` needs an anchor inside the scroller.
 */
function SessionStatusScrollHint({ label }: { label: string }) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"hidden" | "more" | "bottom">("hidden");
  useEffect(() => {
    const scroller = anchorRef.current?.closest<HTMLElement>(
      '[data-slot="dropdown-menu-content"], [data-slot="session-status-floating-body"]',
    );
    if (!scroller) return;
    const measure = () => {
      const overflow = scroller.scrollHeight > scroller.clientHeight + 4;
      const bottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 8;
      setState(!overflow ? "hidden" : bottom ? "bottom" : "more");
    };
    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, []);
  return (
    <div
      ref={anchorRef}
      data-testid="session-status-scroll-hint"
      data-state={state}
      className={cn(
        "pointer-events-none sticky bottom-0 -mx-3 -mb-3 mt-1 bg-gradient-to-t from-popover via-popover to-transparent px-3 pt-6 pb-2 text-center text-xs text-muted-foreground",
        state !== "more" && "hidden",
      )}
    >
      {state === "more" ? label : null}
    </div>
  );
}

export interface WorkspaceContextMenuProps {
  workDir?: string | null;
  events: LiveToolEvent[];
  /** Full-thread tool events so 产出 keeps deliverables from earlier turns. */
  allEvents?: LiveToolEvent[];
  userInput?: {
    uploadedFiles: Array<{ filename: string; path: string }>;
    attachments: Array<{ filename: string }>;
  } | null;
  groundingSources?: GroundingSource[];
  onOpenDiff: () => void;
  onOpenFile: (path: string) => void;
  /** Lists this conversation's paused tasks under 后台任务. */
  threadId?: string;
  /** Opens the workbench's 产物 tab with every output. */
  onOpenAllOutputs?: () => void;
  /** Where the conversation runs; rows lead the 环境 section. */
  environment?: SessionEnvironment;
  /** Context usage and manual compression. While given, the composer's
   * context ring links here instead of compressing by itself. */
  context?: SessionContextStatus;
}

/**
 * The chat header's status menu (三横): 环境, 上下文, 产出 and 来源. A transient
 * menu; it never restores the old floating-card state.
 */
export function WorkspaceContextMenu({
  workDir,
  events,
  allEvents,
  userInput,
  groundingSources = [],
  onOpenDiff,
  onOpenFile,
  environment,
  context,
  onOpenAllOutputs,
  threadId,
}: WorkspaceContextMenuProps) {
  const { t, locale } = useI18n();
  const copy = sessionStatusCopy(locale);
  const rail = useSessionStatusRail();
  const [open, setOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState(() => readSessionStatusRailOpen());
  const canDock = Boolean(rail?.canDock && (context || environment));
  const shouldDock = canDock && dockOpen;
  const panelVisible = open || shouldDock;
  // Pin the popover's right edge to the viewport's right edge instead of to
  // the trigger: the trigger sits mid-cluster (share left, workbench right),
  // so plain align="end" leaves the card floating inboard of the window edge.
  // The measured gap (trigger right → viewport right) is handed to Radix as a
  // negative alignOffset; for align="end" a negative offset extends past the
  // anchor toward the viewport edge (verified against the rendered rect in
  // the dev preview: wrapper right lands within the shadow radius of the
  // viewport edge at any window width).
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [alignOffset, setAlignOffset] = useState(0);
  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setAlignOffset(-(window.innerWidth - rect.right));
    setOpen(true);
  };
  const setRailActive = rail?.setActive;
  useEffect(() => {
    if (!setRailActive) return;
    setRailActive(shouldDock);
    return () => setRailActive(false);
  }, [setRailActive, shouldDock]);
  useEffect(() => {
    if (canDock && open) setOpen(false);
  }, [canDock, open]);
  const contextArtifacts = useOptionalArtifacts()?.artifacts;
  const outputs = useMemo(() => {
    const merged: string[] = [];
    const seen = new Set<string>();
    const append = (rawPath: string) => {
      const trimmed = rawPath.trim();
      if (!trimmed) return;
      const key = trimmed.replace(/\\/g, "/");
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(trimmed);
    };
    for (const file of contextArtifacts ?? []) append(file);
    for (const file of extractOutputPathsFromEvents(allEvents ?? events)) append(file);
    return merged;
  }, [contextArtifacts, events, allEvents]);
  const backgroundRows = useSessionBackgroundTasks(
    context || environment ? threadId : undefined,
    events,
  );
  const ownsCompression = Boolean(context?.onCompressContext);
  useEffect(
    () =>
      ownsCompression
        ? registerSessionStatusMenu(() => {
            if (canDock) {
              setDockOpen(true);
              writeSessionStatusRailOpen(true);
            } else {
              openMenu();
            }
          })
        : undefined,
    [ownsCompression, canDock],
  );
  const [worktreesOpen, setWorktreesOpen] = useState(false);
  const navigate = useNavigate();
  const { summary, error, isLoading, refresh } = useGitSummary(workDir, {
    enabled: panelVisible,
  });
  const sources = useMemo(() => {
    if (!panelVisible) return [];
    const items: Source[] = [
      ...(userInput?.uploadedFiles ?? []).map((file) => ({
        title: file.filename,
        path: file.path,
      })),
      ...(userInput?.attachments ?? []).map((file) => ({
        title: file.filename,
      })),
      ...groundingSources
        .filter((source) => !isPrivateAgentGroundingSource(source))
        .map((source) =>
          /^https?:\/\//i.test(source.path)
            ? { title: source.title, url: source.path }
            : { title: source.title, path: source.path },
        ),
      ...buildObservedReferenceTabs(toWorkBlocks(events), t).flatMap((tab) =>
        tab.items.map((item) => ({ title: item.title, url: item.url, path: item.path })),
      ),
    ];
    const seen = new Set<string>();
    const fileNames = new Set<string>();
    return items.filter((item) => {
      const key = item.url || item.path || item.title;
      if (
        !key ||
        seen.has(key) ||
        (!item.url && !item.path && fileNames.has(item.title))
      )
        return false;
      seen.add(key);
      if (!item.url) fileNames.add(item.title);
      return true;
    });
  }, [panelVisible, userInput, groundingSources, events, t]);
  const hasRepository = !!(
    summary?.branch ||
    summary?.detached ||
    summary?.changedFiles
  );
  const format = (value: number) => value.toLocaleString(locale);
  const rowClass = "min-h-8 gap-2.5 rounded-lg px-2 text-xs";
  const sectionLabelClass =
    "px-1 pb-1.5 text-xs font-medium tracking-wide text-muted-foreground/85";
  const sectionDividerClass = "mt-2.5 border-t border-border/50 pt-2.5";
  const showEnvironmentRows = hasDistinctSessionEnvironment(environment);
  const hasEnvironmentSection = Boolean(showEnvironmentRows || workDir);
  const hasContextOrEnv = Boolean(context || environment);
  const hasPrecedingBeforeContext = Boolean(hasEnvironmentSection || environment);
  const hasPrecedingBeforeTasks = Boolean(hasEnvironmentSection || environment || context);
  const hasPrecedingBeforeSources = Boolean(
    hasPrecedingBeforeTasks || backgroundRows.length > 0,
  );
  const menuTitle = context || environment ? copy.menuTitle : t.workspaceNote.menuTitle;
  const usage = contextUsage(
    context?.contextTokens ?? 0,
    context?.maxContextTokens ?? 0,
  );

  const contextHint = context
    ? `${copy.context} · ${usage.summary}${context.measured ? "" : ` · ${copy.estimated}`} · ${menuTitle}`
    : menuTitle;

  const triggerGlyph = context ? (
    <span
      className={cn(
        "flex items-center gap-1",
        ringColorClass(usage.progress),
      )}
    >
      <SessionStatusGlyph />
    </span>
  ) : (
    <ListFilterIcon className="size-4" />
  );

  const floatingCloseButton = (
    <button
      type="button"
      aria-label={t.common.close}
      title={t.common.close}
      onClick={() => {
        setDockOpen(false);
        writeSessionStatusRailOpen(false);
      }}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <XIcon className="size-3" aria-hidden="true" />
    </button>
  );

  const renderStatusBody = (inMenu: boolean) => (
    <>
      {hasEnvironmentSection ? (
        <StatusSectionHeading
          inMenu={inMenu}
          className={cn(
            sectionLabelClass,
            !inMenu && "flex items-center justify-between gap-2",
          )}
        >
          <span>
            {environment ? copy.environment : t.workspaceNote.environmentSection}
          </span>
          {!inMenu ? floatingCloseButton : null}
        </StatusSectionHeading>
      ) : !inMenu ? (
        <div className="mb-1 flex justify-end px-1">{floatingCloseButton}</div>
      ) : null}
      {showEnvironmentRows && environment && (
        <SessionEnvironmentRows environment={environment} />
      )}
      {workDir && (
        <>
          {hasRepository && summary && (
            <StatusActionRow
              inMenu={inMenu}
              menuRowClass={rowClass}
              onAction={() => setWorktreesOpen(true)}
            >
              <GitForkIcon className="size-3.5" />
              <span>{worktreeCopy(locale).title}</span>
            </StatusActionRow>
          )}
          {hasRepository && summary && (
            <StatusActionRow
              inMenu={inMenu}
              menuRowClass={rowClass}
              onAction={onOpenDiff}
            >
              <FileDiffIcon className="size-3.5" />
              <span>{t.workspaceNote.changesLabel}</span>
              <span className="ml-auto flex gap-1 font-mono text-xs tabular-nums">
                {summary.changedFiles ? (
                  <>
                    <span className="text-core">
                      +{format(summary.added)}
                    </span>
                    <span className="text-breach">
                      -{format(summary.removed)}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {t.workspaceNote.clean}
                  </span>
                )}
              </span>
            </StatusActionRow>
          )}
          {/* 工作位置 already says 本地; only a worktree adds something. */}
          {(!environment || summary?.worktree) && (
            <div
              className="flex min-h-8 items-center gap-2.5 px-2 text-xs"
              title={workDir}
            >
              {summary?.worktree ? (
                <GitForkIcon className="size-3.5 text-muted-foreground" />
              ) : (
                <MonitorIcon className="size-3.5 text-muted-foreground" />
              )}
              <span>
                {summary?.worktree
                  ? t.workspaceNote.worktreeEnv
                  : t.workspaceNote.localEnv}
              </span>
            </div>
          )}
          {hasRepository && summary && (
            <div
              className="flex min-h-8 items-center gap-2.5 rounded-lg bg-muted/55 px-2 text-xs"
              title={summary.branch || t.workspaceNote.detachedHead}
            >
              <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">
                {summary.branch || t.workspaceNote.detachedHead}
              </span>
            </div>
          )}
          {isLoading && (
            <p
              className="px-2 py-1 text-xs text-muted-foreground"
              role="status"
            >
              {t.common.loading}
            </p>
          )}
          {error && (
            <StatusActionRow
              inMenu={inMenu}
              menuRowClass={rowClass}
              keepMenuOpen
              onAction={() => {
                void refresh();
              }}
            >
              <RefreshCwIcon className="size-3.5" />
              <span>{t.workspaceNote.refresh}</span>
              <span className="sr-only">
                {t.workspaceNote.unavailableFresh}
              </span>
            </StatusActionRow>
          )}
          {summary?.diffError && (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t.workspaceNote.diffUnavailable}
            </p>
          )}
          {!!summary?.untrackedFiles && (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t.workspaceNote.trackedOnly}
            </p>
          )}
        </>
      )}
      {environment && (
        <div className={hasEnvironmentSection ? sectionDividerClass : undefined}>
          <SessionEngineQuotaSection
            engine={environment.engine}
            modelLabel={environment.modelLabel}
            threadId={threadId}
            turnCount={context?.turnCount ?? 0}
            enabled={panelVisible}
            sectionLabelClass={sectionLabelClass}
          />
        </div>
      )}
      {context && (
        <div className={hasPrecedingBeforeContext ? sectionDividerClass : undefined}>
          <StatusSectionHeading
            inMenu={inMenu}
            className={`${sectionLabelClass} flex items-center justify-between gap-2`}
          >
            {copy.context}
            <span className="flex items-center gap-1.5">
              {!context.measured && (
                <HeaderActionTooltip label={copy.estimatedHint}>
                  <span
                    title={copy.estimatedHint}
                    className="cursor-help rounded border border-border-default px-1 text-micro leading-4 text-muted-foreground"
                  >
                    {copy.estimated}
                  </span>
                </HeaderActionTooltip>
              )}
              <span className="font-mono tabular-nums text-foreground/85">
                {usage.summary}
              </span>
            </span>
          </StatusSectionHeading>
          <SessionContextSection status={context} inMenu={inMenu} />
        </div>
      )}
      {hasContextOrEnv && (
        <div className={sectionDividerClass}>
          {outputs.length === 0 ? (
            <div className="flex items-center justify-between gap-3 px-1.5 py-0.5 text-xs">
              <span className="text-xs font-medium tracking-wide text-muted-foreground/85">
                {copy.outputs}
              </span>
              <span className="text-muted-foreground">
                {copy.emptyOutputsShort}
              </span>
            </div>
          ) : (
            <>
              <StatusSectionHeading inMenu={inMenu} className={sectionLabelClass}>
                {copy.outputs}
                <span className="ml-1.5 font-mono tabular-nums">
                  {outputs.length}
                </span>
              </StatusSectionHeading>
              {outputs.slice(0, OUTPUTS_SHOWN).map((file) => {
                const displayPath = artifactDisplayPath(file);
                return (
                  <StatusActionRow
                    key={file}
                    inMenu={inMenu}
                    menuRowClass={rowClass}
                    title={displayPath}
                    onAction={() => onOpenFile(file)}
                  >
                    <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
                      {getFileIcon(displayPath, "size-3.5")}
                    </span>
                    <span className="truncate">{getFileName(displayPath)}</span>
                  </StatusActionRow>
                );
              })}
              {outputs.length > OUTPUTS_SHOWN && onOpenAllOutputs && (
                <StatusActionRow
                  inMenu={inMenu}
                  menuRowClass={`${rowClass} text-muted-foreground`}
                  onAction={onOpenAllOutputs}
                >
                  <span className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{copy.viewAllOutputs(outputs.length)}</span>
                </StatusActionRow>
              )}
            </>
          )}
        </div>
      )}
      {backgroundRows.length > 0 && (
        <div className={hasPrecedingBeforeTasks ? sectionDividerClass : undefined}>
          <SessionBackgroundTasks
            rows={backgroundRows}
            labelClassName={sectionLabelClass}
            inMenu={inMenu}
          />
        </div>
      )}
      {/* With the status sections above, an empty 来源 is just noise. */}
      {(sources.length > 0 || !hasContextOrEnv) && (
        <div className={hasPrecedingBeforeSources ? sectionDividerClass : undefined}>
          <StatusSectionHeading inMenu={inMenu} className={sectionLabelClass}>
            {t.workspaceNote.sourcesTitle}
          </StatusSectionHeading>
          {sources.length === 0 && !hasContextOrEnv && (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              {t.agentWorkbenchPages.noSources}
            </p>
          )}
          {sources.map((source, index) =>
            source.url && /^https?:\/\//i.test(source.url) ? (
              inMenu ? (
                <DropdownMenuItem
                  key={`${source.url}:${index}`}
                  className={rowClass}
                  asChild
                >
                  <RoutedWebLink href={source.url} title={source.title}>
                    <GlobeIcon className="size-3.5" />
                    <span className="truncate">{source.title}</span>
                  </RoutedWebLink>
                </DropdownMenuItem>
              ) : (
                <RoutedWebLink
                  key={`${source.url}:${index}`}
                  href={source.url}
                  title={source.title}
                  className={DOCKED_ROW_CLASS}
                >
                  <GlobeIcon className="size-3.5 shrink-0" />
                  <span className="truncate">{source.title}</span>
                </RoutedWebLink>
              )
            ) : (
              <StatusActionRow
                key={`${source.path || source.title}:${index}`}
                inMenu={inMenu}
                menuRowClass={rowClass}
                title={source.title}
                disabled={!source.path}
                onAction={() => {
                  if (source.path) onOpenFile(source.path);
                }}
              >
                <FileTextIcon className="size-3.5 shrink-0" />
                <span className="truncate">{source.title}</span>
              </StatusActionRow>
            ),
          )}
        </div>
      )}
    </>
  );

  return (
    <>
      {canDock ? (
        <>
          <HeaderActionTooltip label={contextHint}>
            <button
              type="button"
              ref={triggerRef}
              data-slot="workspace-context-trigger"
              aria-label={menuTitle}
              aria-pressed={dockOpen}
              data-state={dockOpen ? "open" : "closed"}
              onClick={() => {
                const next = !dockOpen;
                setDockOpen(next);
                writeSessionStatusRailOpen(next);
              }}
              className={cn(
                headerActionClass,
                dockOpen && "bg-muted/60 text-foreground",
              )}
            >
              {triggerGlyph}
            </button>
          </HeaderActionTooltip>
          {shouldDock && rail?.slotEl
            ? createPortal(
                <>
                  {renderStatusBody(false)}
                  <SessionStatusScrollHint label={copy.scrollForMore} />
                </>,
                rail.slotEl,
              )
            : null}
        </>
      ) : (
        <DropdownMenu
          modal={false}
          open={open}
          onOpenChange={(next) => {
            if (next) openMenu();
            else setOpen(false);
          }}
        >
          <HeaderActionTooltip label={contextHint}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                ref={triggerRef}
                data-slot="workspace-context-trigger"
                aria-label={menuTitle}
                className={headerActionClass}
              >
                {triggerGlyph}
              </button>
            </DropdownMenuTrigger>
          </HeaderActionTooltip>
          <DropdownMenuContent
            align="end"
            alignOffset={alignOffset}
            side="bottom"
            sideOffset={10}
            collisionPadding={0}
            aria-label={menuTitle}
            className="max-h-[min(40rem,var(--radix-dropdown-menu-content-available-height))] w-[calc(100vw-16px)] sm:w-[256px] rounded-2xl border-border-subtle bg-popover p-3 shadow-[0_4px_20px_rgb(0_0_0/0.08)] dark:shadow-[0_4px_20px_rgb(0_0_0/0.3)]"
          >
            {renderStatusBody(true)}
            <SessionStatusScrollHint label={copy.scrollForMore} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <WorktreeDialog
        open={worktreesOpen}
        onOpenChange={setWorktreesOpen}
        projectPath={workDir ?? ""}
        onOpenTask={(workspacePath) => {
          void navigate(taskWorkspaceRoute({ workspacePath }));
        }}
      />
    </>
  );
}
