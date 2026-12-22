import { WORKBENCH_BUILTIN_APPS } from "@/core/workbench/apps";
import {
  ActivityIcon,
  BookUserIcon,
  BotIcon,
  BoxesIcon,
  BrainCircuitIcon,
  CableIcon,
  GlobeIcon,
  KeyboardIcon,
  LayersIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  MonitorSmartphoneIcon,
  PlugIcon,
  RocketIcon,
  SettingsIcon,
  SparklesIcon,
  StoreIcon,
  UsersIcon,
  ZapIcon,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { emitOpenSettings, useEvent } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import { ORG_COPY } from "@/core/organizations/copy";
import { creationCopy } from "@/core/i18n/locales/asset-creation";
import {
  onboardingGoldenCopy,
  OPEN_ONBOARDING_EVENT,
} from "@/core/i18n/locales/onboarding-golden";
import { useWorkspaceFocusView } from "@/core/settings/workspace-view-mode";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { desktopCopy } from "@/core/workspace/desktop-navigation";
import { BROWSER_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import { isWorkbenchApplication, WORKBENCH_HOME_ROUTE } from "@/core/workspace/workbench-application";
import { useThreads } from "@/core/threads/hooks";
import { pathOfThread, titleOfThread } from "@/core/threads/utils";
import { useGlobalShortcuts } from "@/hooks/use-global-shortcuts";
import { useWorkspaceWindowFocused } from "./embedded-window-bridge";

export function CommandPalette({
  embeddedInWindow = false,
  openSignal = 0,
}: {
  embeddedInWindow?: boolean;
  openSignal?: number;
} = {}) {
  const { t, locale } = useI18n();
  const goldenCopy = onboardingGoldenCopy(locale);
  const { focusView, toggleFocusView } = useWorkspaceFocusView();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const windowFocused = useWorkspaceWindowFocused();
  const [open, setOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [isMac, setIsMac] = useState(false);
  const [mounted, setMounted] = useState(false);
  const { data: recentThreads } = useThreads({
    limit: 40,
    sortBy: "updated_at",
    sortOrder: "desc",
    select: ["thread_id", "updated_at", "values"],
  });
  const searchableThreads = useMemo(
    () =>
      (recentThreads ?? [])
        .map((thread) => {
          const id = thread.thread_id;
          if (!id) return null;
          const title = titleOfThread(thread) || id;
          return {
            id,
            title,
            path: pathOfThread(id),
          };
        })
        .filter(
          (item): item is { id: string; title: string; path: string } =>
            item !== null,
        ),
    [recentThreads],
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (openSignal > 0) {
      setOpen(true);
    }
  }, [openSignal]);

  const handleNewChat = useCallback(() => {
    void navigate(
      preserveWorkbenchPresentation("/workspace/realtime/new", search),
    );
    setOpen(false);
  }, [navigate, search]);

  const handleOpenSettings = useCallback(() => {
    setOpen(false);
    if (isWorkbenchApplication(pathname) || pathname === "/browser" || pathname === "/workspace/browser") {
      void navigate(
        preserveWorkbenchPresentation("/workspace/settings", search),
      );
    } else {
      emitOpenSettings();
    }
  }, [navigate, pathname, search]);

  const handleShowShortcuts = useCallback(() => {
    setOpen(false);
    setShortcutsOpen(true);
  }, []);

  const handleOpenOnboarding = useCallback(() => {
    setOpen(false);
    window.dispatchEvent(new Event(OPEN_ONBOARDING_EVENT));
  }, []);

  const handleToggleWorkspaceMode = useCallback(() => {
    toggleFocusView();
    setOpen(false);
  }, [toggleFocusView]);

  const shortcuts = useMemo(
    () =>
      windowFocused
        ? [
            ...(embeddedInWindow
              ? []
              : [{ key: "k", meta: true, action: () => setOpen((o) => !o) }]),
            { key: "n", meta: true, shift: true, action: handleNewChat },
            { key: ",", meta: true, action: handleOpenSettings },
            { key: "/", meta: true, action: handleShowShortcuts },
          ]
        : [],
    [
      embeddedInWindow,
      handleNewChat,
      handleOpenSettings,
      handleShowShortcuts,
      windowFocused,
    ],
  );

  useGlobalShortcuts(shortcuts);

  useEvent(
    "ui:command-palette",
    () => {
      if (windowFocused) setOpen((o) => !o);
    },
    [windowFocused],
  );

  // Listen for Ctrl+Shift+P / command palette trigger dispatched via window
  useEffect(() => {
    if (!windowFocused) return;
    const handler = () => setOpen((o) => !o);
    window.addEventListener("echo:command-palette", handler);
    return () => window.removeEventListener("echo:command-palette", handler);
  }, [windowFocused]);

  useEffect(() => {
    setIsMac(navigator.userAgent.includes("Mac"));
  }, []);
  const metaKey = isMac ? "⌘" : "Ctrl+";
  const shiftKey = isMac ? "⇧" : "Shift+";

  // Workspace pages exposed to command-palette search. Each entry
  // ships an icon and a list of keywords so users can hop directly
  // to a route by typing either its label, its path segment, or a
  // related term (e.g. "monitor" finds Observability). Rendered as
  // a single CommandGroup below the actions group; the underlying
  // cmdk library filters both groups from the same input value.
  const handleNavigate = useCallback(
    (to: string) => {
      void navigate(preserveWorkbenchPresentation(to, search));
      setOpen(false);
    },
    [navigate, search],
  );
  const PAGE_ITEMS = useMemo(
    () => [
      {
        id: "workbench",
        to: WORKBENCH_HOME_ROUTE,
        label: desktopCopy(locale).workbench,
        icon: LayoutGridIcon,
        keywords:
          "workbench workspace apps projects design paper trading web 工作台 自建网页 项目 设计 炒股 应用",
      },
      {
        id: "organizations",
        to: "/workspace/organizations",
        label: ORG_COPY[locale].title,
        icon: BookUserIcon,
        keywords:
          "organization org contacts directory department member team invite 组织 通讯录 架构 成员 部门 团队 邀请",
      },
      {
        id: "org-agents",
        to: "/workspace/organizations?view=agents",
        label: `${ORG_COPY[locale].title} · ${ORG_COPY[locale].aiMembers}`,
        icon: BotIcon,
        keywords:
          "agents roles ai digital employees members smart team a2a 智能体 数字员工 角色 专家 智能组队",
      },
      {
        id: "org-teams",
        to: "/workspace/organizations?view=teams",
        label: `${ORG_COPY[locale].title} · ${ORG_COPY[locale].teams}`,
        icon: UsersIcon,
        keywords:
          "teams project group collaboration 团队 项目群 协作",
      },
      {
        id: "devices",
        to: "/workspace/devices",
        label: desktopCopy(locale).devices,
        icon: MonitorSmartphoneIcon,
        keywords:
          "devices phone mobile mirror transfer remote control 设备互联 设备与远控 手机 同屏 文件 电脑 虚拟",
      },
      {
        id: "intelligence",
        to: "/workspace/intelligence?surface=chat",
        label: t.sidebar.navIntelligence,
        icon: ZapIcon,
        keywords:
          "automation cron schedule intelligence inbox feeds 自动化 定时任务 运行收件箱 情报 订阅",
      },
      ...WORKBENCH_BUILTIN_APPS.map((app) => ({
        id: app.id,
        to: app.workspaceRoute,
        label: app.name,
        icon: BoxesIcon,
        keywords: `${app.id} ${app.description}`,
      })),

      {
        id: "skills",
        to: "/workspace/agents?surface=chat&tab=skills",
        label: `${t.sidebar.navHR} · ${t.plugins.tabSkillMarket}`,
        icon: SparklesIcon,
        keywords: "skill",
      },
      {
        id: "plugins",
        to: "/workspace/agents?surface=chat&tab=plugins",
        label: `${t.sidebar.navHR} · ${creationCopy(locale).plugins}`,
        icon: BoxesIcon,
        keywords: "skill pack meta workflow template plugin",
      },
      {
        id: "hub",
        to: "/workspace/agents?surface=chat",
        label: t.sidebar.navHR,
        icon: StoreIcon,
        keywords: "hub apps plugins skills market store shop asset center 应用 插件 技能 商店",
      },
      {
        id: "channels",
        to: "/workspace/realtime/echo-assistant?agent=echo&assistantPanel=channels",
        label: t.channels.title,
        icon: CableIcon,
        keywords: "channel connector messaging",
      },
      {
        id: "mcp",
        to: "/workspace/settings?section=tools",
        label: t.sidebar.navMcp,
        icon: PlugIcon,
        keywords: "mcp integration",
      },
      {
        id: "observability",
        to: "/workspace/observability",
        label: t.observabilityPage.pageTitle,
        icon: ActivityIcon,
        keywords: "observability monitoring health",
      },

      {
        id: "knowledge",
        to: "/workspace/knowledge",
        label: t.sidebar.navKnowledgeGraph,
        icon: BrainCircuitIcon,
        keywords: "knowledge base memory wiki files",
      },
      {
        id: "browser",
        to: BROWSER_WORKSPACE_ROUTE,
        label: t.sidebar.navBrowserSurface,
        icon: GlobeIcon,
        keywords: "browser ai tabs history bookmarks copilot",
      },
    ],
    [t, locale],
  );

  if (!mounted) return null;

  return (
    <>
      {open && (
        <CommandDialog
          open={open}
          onOpenChange={setOpen}
          title={t.shortcuts.openCommandPalette}
          description={t.shortcuts.commandPaletteDescription}
          className="top-[min(18vh,160px)] translate-y-0"
        >
          <CommandInput placeholder={t.shortcuts.searchActions} />
          <CommandList className="h-[min(300px,60dvh)] pb-1.5 scroll-pb-1.5 [mask-image:linear-gradient(to_bottom,black_calc(100%-20px),transparent)]">
            <CommandEmpty>{t.shortcuts.noResults}</CommandEmpty>
            <CommandGroup heading={t.shortcuts.actions}>
              <CommandItem onSelect={handleNewChat}>
                <MessageSquarePlusIcon className="mr-2 h-4 w-4" />
                {t.sidebar.newChat}
                <CommandShortcut>
                  {metaKey}
                  {shiftKey}N
                </CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={handleOpenSettings}>
                <SettingsIcon className="mr-2 h-4 w-4" />
                {t.common.settings}
                <CommandShortcut>{metaKey},</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={handleShowShortcuts}>
                <KeyboardIcon className="mr-2 h-4 w-4" />
                {t.shortcuts.keyboardShortcuts}
                <CommandShortcut>{metaKey}/</CommandShortcut>
              </CommandItem>
              <CommandItem
                data-testid="command-palette-toggle-focus"
                value={`${goldenCopy.toggleFocusAction(focusView)} focus personal team workspace mode 个人专注 团队工作台`}
                onSelect={handleToggleWorkspaceMode}
              >
                <LayersIcon className="mr-2 h-4 w-4" />
                {goldenCopy.toggleFocusAction(focusView)}
              </CommandItem>
              <CommandItem
                data-testid="command-palette-open-onboarding"
                value={`${goldenCopy.openGuideAction} onboarding quick start 新手引导 快速上手`}
                onSelect={handleOpenOnboarding}
              >
                <RocketIcon className="mr-2 h-4 w-4" />
                {goldenCopy.openGuideAction}
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading={t.shortcuts.pages}>
              {PAGE_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <CommandItem
                    key={item.id}
                    value={`${item.label} ${item.to} ${item.keywords}`}
                    onSelect={() => handleNavigate(item.to)}
                  >
                    <Icon className="mr-2 h-4 w-4" />
                    {item.label}
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {searchableThreads.length > 0 && (
              <CommandGroup
                heading={locale.startsWith("zh") ? "历史对话" : "Recent Chats"}
              >
                {searchableThreads.map((thread) => (
                  <CommandItem
                    key={`thread:${thread.id}`}
                    data-testid={`command-palette-thread-${thread.id}`}
                    value={`${thread.title} ${thread.id}`}
                    onSelect={() => handleNavigate(thread.path)}
                  >
                    <MessageSquareIcon className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{thread.title}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </CommandDialog>
      )}

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t.shortcuts.keyboardShortcuts}</DialogTitle>
            <DialogDescription>
              {t.shortcuts.keyboardShortcutsDescription}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {[
              ...(embeddedInWindow
                ? []
                : [{ keys: `${metaKey}K`, label: t.shortcuts.openCommandPalette }]),
              {
                keys: `${metaKey}${shiftKey}P`,
                label: t.shortcuts.openCommandPalette,
              },
              { keys: `${metaKey}${shiftKey}N`, label: t.sidebar.newChat },
              { keys: `${metaKey}B`, label: t.shortcuts.toggleSidebar },
              { keys: `${metaKey}J`, label: t.shortcuts.focusChatInput },
              { keys: `${metaKey}\\`, label: t.shortcuts.toggleRightPanel },
              { keys: `${metaKey},`, label: t.common.settings },
              {
                keys: `${metaKey}/`,
                label: t.shortcuts.keyboardShortcuts,
              },
            ].map(({ keys, label }) => (
              <div key={keys} className="flex items-center justify-between">
                <span className="text-muted-foreground">{label}</span>
                <kbd className="bg-muted text-muted-foreground rounded px-2 py-0.5 font-mono text-xs">
                  {keys}
                </kbd>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
