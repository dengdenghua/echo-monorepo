import {
  BookOpenIcon,
  CrosshairIcon,
  FileDiffIcon,
  ExternalLinkIcon,
  FileIcon,
  FlagIcon,
  FolderKanbanIcon,
  GlobeIcon,
  ImageIcon,
  LayersIcon,
  ListChecksIcon,
  ListTreeIcon,
  ListTodoIcon,
  Loader2Icon,
  MapIcon,
  MonitorIcon,
  MonitorUpIcon,
  PaperclipIcon,
  PlusIcon,
  PuzzleIcon,
  SearchIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  TargetIcon,
  ZapIcon,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AutomationTarget } from "@/core/computer/api";
import { useI18n } from "@/core/i18n/hooks";
import { fileComparisonCopy } from "@/core/i18n/locales/file-comparison";
import type { PluginInfo } from "@/core/plugins/types";
import type { Skill } from "@/core/skills";
import type {
  ComposerCapabilityRef,
  ComposerCommandMode,
} from "@/core/threads/composer-capability-refs";

import { AutomationTargetControl } from "./AutomationTargetControl";
import { ASSISTANT_CAPTURE_SCREEN_EVENT } from "../realtime/echo-live-companion-controls";
import { FileTree } from "../file-tree";
import type { WorkspaceFileInjectionDetail } from "./helpers";
import type { ComputerPlanKind } from "./useComposerComputerPlan";

export interface ComposerToolsMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  toolsMenuTitle: string;
  toolsMenuLabel: string;
  automationTarget?: AutomationTarget | null;
  onAutomationTargetChange?: (target: AutomationTarget | null) => void;
  capturingAppshot: boolean;
  onAddCurrentWindowAppshot: () => void;
  onTriggerUploadImages: () => void;
  onTriggerUploadDeviceFiles: () => void;
  onCompareFiles?: () => void;
  workDir?: string;
  workspaceLabel: string;
  threadId?: string;
  onSelectWorkspaceFile: (detail: WorkspaceFileInjectionDetail) => void;
  onInsertCommandMode: (mode: ComposerCommandMode) => void;
  onInsertBrowserSurface: () => void;
  onInsertChromeSurface: () => void;
  onInsertComputerSurface?: () => void;
  onComputerPlan?: (kind: ComputerPlanKind) => void;
  onInsertGuideSurface?: () => void;
  pluginsLoading: boolean;
  pluginsError: unknown;
  enabledPlugins: PluginInfo[];
  skillsLoading: boolean;
  skillsError: unknown;
  enabledSkills: Skill[];
  skillSearch: string;
  onSkillSearchChange: (value: string) => void;
  onInsertCapabilityRef: (ref: ComposerCapabilityRef) => void;
  onOpenHubCatalog: (
    tab: "plugins" | "skills",
    view?: "installed" | "all",
  ) => void;
  isGroupConversation: boolean;
  projectCapabilityEnabled: boolean;
  onProjectCapabilityAction?: () => void;
  groupTaskStrategy: string;
  onClearGroupTaskStrategy?: () => void;
  canUseDeepResearch: boolean;
  onToggleResearchConfig: () => void;
}

/** Extracted "+" insertion/capability menu for ChatComposer. */
export function ComposerToolsMenu({
  open,
  onOpenChange,
  disabled,
  toolsMenuTitle,
  toolsMenuLabel,
  automationTarget,
  onAutomationTargetChange,
  capturingAppshot,
  onAddCurrentWindowAppshot,
  onTriggerUploadImages,
  onTriggerUploadDeviceFiles,
  onCompareFiles,
  workDir,
  workspaceLabel,
  threadId,
  onSelectWorkspaceFile,
  onInsertCommandMode,
  onInsertBrowserSurface,
  onInsertChromeSurface,
  onInsertComputerSurface,
  onComputerPlan,
  onInsertGuideSurface,
  pluginsLoading,
  pluginsError,
  enabledPlugins,
  skillsLoading,
  skillsError,
  enabledSkills,
  skillSearch,
  onSkillSearchChange,
  onInsertCapabilityRef,
  onOpenHubCatalog,
  isGroupConversation,
  projectCapabilityEnabled,
  onProjectCapabilityAction,
  groupTaskStrategy,
  onClearGroupTaskStrategy,
  canUseDeepResearch,
  onToggleResearchConfig,
}: ComposerToolsMenuProps) {
  const { t, locale } = useI18n();

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="chat-tools-trigger"
          disabled={disabled}
          className="relative flex size-[42px] items-center justify-center rounded-full text-muted-foreground outline-none transition-all duration-base hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-45 sm:size-8 active:scale-95"
          title={toolsMenuTitle}
          aria-label={toolsMenuLabel}
        >
          <PlusIcon className="size-4" />
          {automationTarget ? (
            <span
              data-testid="automation-target-active-indicator"
              className="absolute top-1 right-1 size-1.5 rounded-full bg-primary ring-2 ring-background sm:top-0.5 sm:right-0.5"
            />
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        data-testid="chat-tools-menu"
        align="start"
        side="top"
        sideOffset={8}
        aria-label={toolsMenuLabel}
        className="w-60 rounded-lg border-border-default p-1.5 shadow-[var(--shadow-xs)]"
      >
        <DropdownMenuItem
          data-testid="chat-upload-device-files"
          onSelect={onTriggerUploadDeviceFiles}
          className="gap-2 rounded-lg text-sm"
        >
          <PaperclipIcon className="size-4" />
          {t.chatInputBox.uploadDeviceFiles}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid="chat-upload-images"
          onSelect={onTriggerUploadImages}
          className="gap-2 rounded-lg text-sm"
        >
          <ImageIcon className="size-4" />
          {t.chatInputBox.uploadImages}
        </DropdownMenuItem>
        {!isGroupConversation && (
          <DropdownMenuItem
            data-testid="chat-capture-screen"
            onSelect={() =>
              window.dispatchEvent(new Event(ASSISTANT_CAPTURE_SCREEN_EVENT))
            }
            className="gap-2 rounded-lg text-sm"
          >
            <MonitorUpIcon className="size-4" />
            {locale.toLowerCase().startsWith("zh") ? "看屏协助" : "Share screen"}
          </DropdownMenuItem>
        )}
        {onCompareFiles && !isGroupConversation && (
          <DropdownMenuItem
            data-testid="chat-compare-files"
            onSelect={onCompareFiles}
            className="gap-2 rounded-lg text-sm"
          >
            <FileDiffIcon className="size-4" />
            {fileComparisonCopy(locale).title}
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid="chat-project-files-submenu"
            className="gap-2 rounded-lg text-sm"
          >
            <FileIcon className="size-4" />
            <span className="min-w-0 flex-1 truncate">
              {workspaceLabel
                ? t.chatInputBox.workspaceFiles(workspaceLabel)
                : t.chatInputBox.projectFiles}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-80 overflow-hidden p-1.5">
            {workDir?.trim() ? (
              <>
                <DropdownMenuLabel className="px-2 py-1 text-xs text-muted-foreground">
                  {workspaceLabel}
                </DropdownMenuLabel>
                <FileTree
                  workDir={workDir.trim()}
                  threadId={threadId}
                  className="max-h-72 overflow-y-auto rounded-lg border border-border-subtle bg-muted/10"
                  onFileClick={(path) => {
                    onSelectWorkspaceFile({
                      path,
                      workDir: workDir.trim(),
                      threadId,
                      sourceLabel: workspaceLabel,
                    });
                    onOpenChange(false);
                  }}
                />
              </>
            ) : (
              <DropdownMenuLabel className="px-2 py-2 text-xs font-normal text-muted-foreground">
                {t.chatInputBox.noWorkspaceFiles}
              </DropdownMenuLabel>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {onComputerPlan && (
          <>
            <DropdownMenuItem
              data-testid="chat-plan-web-research"
              onSelect={() => onComputerPlan("research")}
              className="gap-2 rounded-lg text-sm"
            >
              <GlobeIcon className="size-4" aria-hidden="true" />
              {locale === "zh-CN" ? "拟调研计划" : "Plan web research"}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-plan-desktop"
              onSelect={() => onComputerPlan("desktop")}
              className="gap-2 rounded-lg text-sm"
            >
              <ListTreeIcon className="size-4" aria-hidden="true" />
              {locale === "zh-CN" ? "拟文件计划" : "Plan desktop files"}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-plan-form"
              onSelect={() => onComputerPlan("form")}
              className="gap-2 rounded-lg text-sm"
            >
              <ListChecksIcon className="size-4" aria-hidden="true" />
              {locale === "zh-CN" ? "联动填表" : "Plan form entry"}
            </DropdownMenuItem>
          </>
        )}
        {onAutomationTargetChange ? (
          <AutomationTargetControl
            placement="submenu"
            value={automationTarget}
            onChange={onAutomationTargetChange}
            onAddCurrentWindow={onAddCurrentWindowAppshot}
            capturingCurrentWindow={capturingAppshot}
            disabled={disabled}
          />
        ) : (
          <DropdownMenuItem
            data-testid="chat-add-appshot"
            disabled={capturingAppshot}
            onSelect={onAddCurrentWindowAppshot}
            className="gap-2 rounded-lg text-sm"
          >
            {capturingAppshot ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <MonitorIcon className="size-4" />
            )}
            {capturingAppshot
              ? t.chatInputBox.capturingAppshot
              : t.chatInputBox.addAppshot}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid="chat-commands-submenu"
            className="gap-2 rounded-lg text-sm"
          >
            <ZapIcon className="size-4" />
            {t.chatInputBox.commands}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56 p-1.5">
            <DropdownMenuItem
              data-testid="chat-insert-codex-spec"
              onSelect={() => onInsertCommandMode("spec")}
              className="gap-2 rounded-lg text-sm"
            >
              <ListTodoIcon className="size-4" />
              Spec
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-insert-codex-plan"
              onSelect={() => onInsertCommandMode("plan")}
              className="gap-2 rounded-lg text-sm"
            >
              <MapIcon className="size-4" />
              Plan
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-insert-codex-goal"
              onSelect={() => onInsertCommandMode("goal")}
              className="gap-2 rounded-lg text-sm"
            >
              <TargetIcon className="size-4 opacity-70" aria-hidden="true" />
              Goal
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-insert-project-mode"
              onSelect={() => onInsertCommandMode("project")}
              className="gap-2 rounded-lg text-sm"
            >
              <FlagIcon className="size-4" />
              Milestone
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-insert-orchestrator-mode"
              onSelect={() => onInsertCommandMode("orchestrator")}
              className="gap-2 rounded-lg text-sm"
            >
              <LayersIcon className="size-4" />
              Orchestrator
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-insert-browser-surface"
              onSelect={onInsertBrowserSurface}
              className="gap-2 rounded-lg text-sm"
            >
              <MonitorIcon className="size-4" />
              Browser
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-insert-chrome-surface"
              onSelect={onInsertChromeSurface}
              className="gap-2 rounded-lg text-sm"
            >
              <MonitorIcon className="size-4" />
              Chrome
            </DropdownMenuItem>
            {onInsertComputerSurface && (
              <DropdownMenuItem
                data-testid="chat-insert-computer-surface"
                onSelect={onInsertComputerSurface}
                className="gap-2 rounded-lg text-sm"
              >
                <MonitorIcon className="size-4" />
                同屏共驾
              </DropdownMenuItem>
            )}
            {onInsertGuideSurface && (
              <DropdownMenuItem
                data-testid="chat-insert-guide-surface"
                onSelect={onInsertGuideSurface}
                className="gap-2 rounded-lg text-sm"
              >
                <CrosshairIcon className="size-4" />
                同屏指引（仅画框）
              </DropdownMenuItem>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid="chat-plugins-submenu"
            className="gap-2 rounded-lg text-sm"
          >
            <PuzzleIcon className="size-4" />
            {t.chatInputBox.plugins}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-[min(70vh,32rem)] w-80 overflow-y-auto p-1.5">
            <DropdownMenuLabel className="px-2 py-1 text-xs text-muted-foreground">
              {t.chatInputBox.availablePlugins}
            </DropdownMenuLabel>
            {pluginsLoading ? (
              <DropdownMenuItem disabled>
                <Loader2Icon className="size-4 animate-spin" />
                {t.common.loading}
              </DropdownMenuItem>
            ) : pluginsError ? (
              <DropdownMenuItem disabled>
                {t.chatInputBox.capabilityLoadFailed}
              </DropdownMenuItem>
            ) : enabledPlugins.length === 0 ? (
              <DropdownMenuItem disabled>
                {t.chatInputBox.noAvailablePlugins}
              </DropdownMenuItem>
            ) : (
              enabledPlugins.map((plugin) => (
                <DropdownMenuItem
                  key={plugin.id}
                  data-testid={`chat-plugin-${plugin.id}`}
                  onSelect={() =>
                    onInsertCapabilityRef({
                      type: "plugin",
                      id: plugin.id,
                    })
                  }
                  className="items-start gap-2 rounded-lg py-2 text-sm"
                >
                  <PuzzleIcon className="mt-0.5 size-4 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {plugin.name}
                    </span>
                    {plugin.description ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {plugin.description}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-testid="chat-manage-plugins"
              onSelect={() => onOpenHubCatalog("plugins", "installed")}
              className="gap-2 rounded-lg text-sm"
            >
              <Settings2Icon className="size-4" />
              {t.chatInputBox.managePlugins}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="chat-explore-plugins"
              onSelect={() => onOpenHubCatalog("plugins", "all")}
              className="gap-2 rounded-lg text-sm"
            >
              <ExternalLinkIcon className="size-4" />
              {t.chatInputBox.explorePlugins}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid="chat-skills-submenu"
            className="gap-2 rounded-lg text-sm"
          >
            <BookOpenIcon className="size-4" />
            {t.chatInputBox.skills}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-[min(72vh,36rem)] w-96 overflow-y-auto p-1.5">
            <div className="sticky top-0 z-10 bg-popover px-1 pb-1">
              <div className="flex h-9 items-center gap-2 rounded-lg border border-border-default bg-background px-2">
                <SearchIcon className="size-4 text-muted-foreground" />
                <input
                  data-testid="chat-skill-search"
                  value={skillSearch}
                  onChange={(event) => onSkillSearchChange(event.target.value)}
                  onKeyDown={(event) => event.stopPropagation()}
                  placeholder={t.chatInputBox.searchSkills}
                  aria-label={t.chatInputBox.searchSkills}
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>
            {skillsLoading ? (
              <DropdownMenuItem disabled>
                <Loader2Icon className="size-4 animate-spin" />
                {t.common.loading}
              </DropdownMenuItem>
            ) : skillsError ? (
              <DropdownMenuItem disabled>
                {t.chatInputBox.capabilityLoadFailed}
              </DropdownMenuItem>
            ) : enabledSkills.length === 0 ? (
              <DropdownMenuItem disabled>
                {t.chatInputBox.noAvailableSkills}
              </DropdownMenuItem>
            ) : (
              enabledSkills.map((skill) => (
                <DropdownMenuItem
                  key={skill.name}
                  data-testid={`chat-skill-${skill.name}`}
                  onSelect={() =>
                    onInsertCapabilityRef({
                      type: "skill",
                      id: skill.name,
                    })
                  }
                  className="items-start gap-2 rounded-lg py-2 text-sm"
                >
                  <BookOpenIcon className="mt-0.5 size-4 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {skill.name}
                    </span>
                    {skill.description ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {skill.description}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-testid="chat-manage-skills"
              onSelect={() => onOpenHubCatalog("skills")}
              className="gap-2 rounded-lg text-sm"
            >
              <Settings2Icon className="size-4" />
              {t.chatInputBox.manageSkills}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {(isGroupConversation || canUseDeepResearch) && (
          <DropdownMenuSeparator />
        )}
        {isGroupConversation && onProjectCapabilityAction ? (
          <DropdownMenuItem
            data-testid="group-project-capability-action"
            onSelect={onProjectCapabilityAction}
            className="gap-2 rounded-lg text-sm"
          >
            <FolderKanbanIcon className="size-4" />
            {projectCapabilityEnabled
              ? t.projectCapability.openWorkbench
              : t.projectCapability.startPlan}
          </DropdownMenuItem>
        ) : null}
        {isGroupConversation &&
        groupTaskStrategy !== "auto" &&
        onClearGroupTaskStrategy ? (
          <DropdownMenuItem
            data-testid="group-task-clear-action"
            onSelect={onClearGroupTaskStrategy}
            className="gap-2 rounded-lg text-sm"
          >
            <ListTodoIcon className="size-4" />
            {t.chatInputBox.groupTaskClear}
          </DropdownMenuItem>
        ) : null}
        {canUseDeepResearch ? (
          <DropdownMenuItem
            onSelect={onToggleResearchConfig}
            className="gap-2 rounded-lg text-sm"
          >
            <SlidersHorizontalIcon className="size-4" />
            {t.chatInputBox.deepResearchConfig}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
