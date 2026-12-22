import { useCallback, useMemo, useState } from "react";
import type { DesktopWindow } from "@/appliance/app-window";
import { dispatchWindowTile } from "@/appliance/app-window";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import type { DesktopMode, DesktopTheme } from "@/appliance/intent-desktop-surface";
import type { DesktopOverlayKey } from "@/appliance/use-desktop-overlays";
import type { OfficeLayoutPreset } from "@/appliance/shell/mac-shell-types";
import type { DesktopSpace } from "@/appliance/use-desktop-spaces";
import type {
  MacSpotlightAgentItem,
  MacSpotlightCommandItem,
  MacSpotlightTaskItem,
  MacSpotlightWindowItem,
} from "@/appliance/shell/mac-spotlight";
import type {
  EchoTaskProjection,
  EchoTaskProjectionResponse,
} from "@/appliance/task-space";
import { taskStatusView } from "@/appliance/task-presentation";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import {
  DESKTOP_WORKBENCH_APP,
  type DesktopApp,
} from "./desktop-apps-registry";
import type { DesktopAgentSummary } from "./use-desktop-approvals";

const TILE_COMMAND_SPECS: ReadonlyArray<{
  id: string;
  mode: Parameters<typeof dispatchWindowTile>[1];
  label: string;
  subtitle: string;
  shortcutMac: string;
  shortcutOther: string;
  keywords: string;
}> = [
  {
    id: "tile-left",
    mode: "left",
    label: "当前窗口左半屏",
    subtitle: "将当前焦点窗口贴靠左侧工作区",
    shortcutMac: "⌥← / ⌥⇧←",
    shortcutOther: "Alt+← / Alt+Shift+←",
    keywords: "tile left 左半屏 分屏",
  },
  {
    id: "tile-right",
    mode: "right",
    label: "当前窗口右半屏",
    subtitle: "将当前焦点窗口贴靠右侧工作区",
    shortcutMac: "⌥→ / ⌥⇧→",
    shortcutOther: "Alt+→ / Alt+Shift+→",
    keywords: "tile right 右半屏 分屏",
  },
  {
    id: "tile-maximize-quick",
    mode: "maximize",
    label: "当前窗口铺满工作区",
    subtitle: "一键最大化当前焦点窗口（留出 Dock 安全区）",
    shortcutMac: "⌥↑ / ⌥⇧↑",
    shortcutOther: "Alt+↑ / Alt+Shift+↑",
    keywords: "tile maximize 最大化 铺满 全屏",
  },
  {
    id: "tile-center-restore",
    mode: "center",
    label: "当前窗口居中恢复",
    subtitle: "将当前焦点窗口居中复位到黄金比例尺寸",
    shortcutMac: "⌥⇧↓",
    shortcutOther: "Alt+Shift+↓",
    keywords: "tile center restore 居中 复位 恢复",
  },
  {
    id: "tile-max",
    mode: "maximize",
    label: "当前窗口最大化 / 还原",
    subtitle: "切换当前焦点窗口最大化尺寸",
    shortcutMac: "⌥↑",
    shortcutOther: "Alt+↑",
    keywords: "maximize restore 最大化 还原",
  },
  {
    id: "tile-center",
    mode: "center",
    label: "当前窗口黄金比例居中",
    subtitle: "以 80% 黄金工作区尺寸居中排列",
    shortcutMac: "Ctrl+Alt+C",
    shortcutOther: "Ctrl+Alt+C",
    keywords: "tile center 居中 窗口 排布",
  },
  {
    id: "tile-top",
    mode: "top",
    label: "当前窗口上半屏",
    subtitle: "将当前焦点窗口贴靠上方工作区",
    shortcutMac: "Ctrl+Alt+↑",
    shortcutOther: "Ctrl+Alt+↑",
    keywords: "tile top 上半屏 分屏",
  },
  {
    id: "tile-bottom",
    mode: "bottom",
    label: "当前窗口下半屏",
    subtitle: "将当前焦点窗口贴靠下方工作区",
    shortcutMac: "Ctrl+Alt+↓",
    shortcutOther: "Ctrl+Alt+↓",
    keywords: "tile bottom 下半屏 分屏",
  },
  {
    id: "tile-top-left",
    mode: "top-left",
    label: "当前窗口左上四分之一屏",
    subtitle: "Sequoia 四象限布局（左上角）",
    shortcutMac: "Ctrl+Alt+U",
    shortcutOther: "Ctrl+Alt+U",
    keywords: "tile top-left 左上 四分屏 象限",
  },
  {
    id: "tile-top-right",
    mode: "top-right",
    label: "当前窗口右上四分之一屏",
    subtitle: "Sequoia 四象限布局（右上角）",
    shortcutMac: "Ctrl+Alt+I",
    shortcutOther: "Ctrl+Alt+I",
    keywords: "tile top-right 右上 四分屏 象限",
  },
  {
    id: "tile-bottom-left",
    mode: "bottom-left",
    label: "当前窗口左下四分之一屏",
    subtitle: "Sequoia 四象限布局（左下角）",
    shortcutMac: "Ctrl+Alt+J",
    shortcutOther: "Ctrl+Alt+J",
    keywords: "tile bottom-left 左下 四分屏 象限",
  },
  {
    id: "tile-bottom-right",
    mode: "bottom-right",
    label: "当前窗口右下四分之一屏",
    subtitle: "Sequoia 四象限布局（右下角）",
    shortcutMac: "Ctrl+Alt+K",
    shortcutOther: "Ctrl+Alt+K",
    keywords: "tile bottom-right 右下 四分屏 象限",
  },
];

export function useDesktopSpotlight({
  visibleDesktopApps,
  windows,
  minimized,
  focusedWin,
  windowStack,
  restoreWindow,
  setOverlay,
  chooseAppPresentation,
  openApp,
  openBrowser,
  openFinder,
  openTaskThread,
  setDesktopMode,
  applyOfficeLayoutPreset,
  focusMode,
  toggleFocusMode,
  desktopTheme,
  handleToggleDesktopTheme,
  desktopAgents,
  taskProjection,
  spaces,
  onCreateSpace,
  onSwitchSpace,
  onOpenGuardrails,
  onOpenSettingsSection,
  onAutoTile,
}: {
  visibleDesktopApps: readonly DesktopApp[];
  windows: readonly DesktopWindow[];
  minimized: ReadonlySet<string>;
  focusedWin: string | null;
  windowStack: readonly string[];
  restoreWindow: (id: string) => void;
  setOverlay: (name: DesktopOverlayKey, value: boolean) => void;
  chooseAppPresentation: (app: DesktopApp, options?: { ask?: boolean }) => void;
  openApp: (app: DesktopApp, routeOverride?: string) => void;
  openBrowser: (query?: string) => void;
  openFinder: () => void;
  openTaskThread: (task: EchoTaskProjection, artifact?: string) => void;
  setDesktopMode: (mode: DesktopMode) => void;
  applyOfficeLayoutPreset: (preset: OfficeLayoutPreset) => void;
  focusMode: boolean;
  toggleFocusMode: () => void;
  desktopTheme: DesktopTheme;
  handleToggleDesktopTheme: () => void;
  desktopAgents: readonly DesktopAgentSummary[];
  taskProjection: EchoTaskProjectionResponse | null;
  spaces?: readonly DesktopSpace[];
  onCreateSpace?: () => void;
  onSwitchSpace?: (spaceId: string) => void;
  onOpenGuardrails?: () => void;
  onOpenSettingsSection?: (
    section: "wallpaper" | "models" | "appearance",
  ) => void;
  onAutoTile?: () => void;
}) {
  const [query, setQuery] = useState("");

  const submit = useCallback(() => {
    const value = query.trim().toLowerCase();
    if (!value) return;
    const app = visibleDesktopApps.find((item) => {
      const haystack = `${item.name} ${item.subtitle}`.toLowerCase();
      return (
        haystack.includes(value) || value.includes(item.name.toLowerCase())
      );
    });
    if (app) {
      setOverlay("spotlight", false);
      chooseAppPresentation(app);
      return;
    }
    setOverlay("spotlight", false);
    openBrowser(query.trim());
  }, [chooseAppPresentation, openBrowser, query, setOverlay, visibleDesktopApps]);

  const spotlightWindows = useMemo<MacSpotlightWindowItem[]>(() => {
    const byId = new Map(windows.map((entry) => [entry.id, entry]));
    const orderedIds = [
      ...[...windowStack].reverse().filter((id) => byId.has(id)),
      ...windows
        .map((entry) => entry.id)
        .filter((id) => !windowStack.includes(id)),
    ];
    return orderedIds.map((id) => {
      const win = byId.get(id)!;
      return {
        id: win.id,
        title: win.title,
        subtitle: win.workspaceRoute || win.url,
        minimized: minimized.has(win.id),
        focused: focusedWin === win.id && !minimized.has(win.id),
        onFocus: () => {
          restoreWindow(win.id);
          playSystemSound("snap");
        },
      };
    });
  }, [focusedWin, minimized, restoreWindow, windowStack, windows]);

  const spotlightCommands = useMemo<MacSpotlightCommandItem[]>(() => {
    const isMac =
      typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const commands: MacSpotlightCommandItem[] = [
      {
        id: "preset-coding",
        label: "编程双栏（工作台 + 浏览器）",
        subtitle: "左侧工作台、右侧 AI 浏览器并排协作",
        keywords: "coding split 编程 双栏 布局",
        onRun: () => applyOfficeLayoutPreset("coding"),
      },
      {
        id: "preset-research",
        label: "调研双栏（工作台 + 文件）",
        subtitle: "左侧工作台、右侧文件管理器联动对照",
        keywords: "research split 调研 双栏 文件 布局",
        onRun: () => applyOfficeLayoutPreset("research"),
      },
      {
        id: "preset-org-collab",
        label: "企业协作双栏（工作台 + 组织云盘）",
        subtitle: "左侧 AI 工作台、右侧企业组织与混合 RAG 云盘",
        keywords: "org drive collab 企业 协作 组织 云盘 审计",
        onRun: () => applyOfficeLayoutPreset("org-collab"),
      },
      ...(onCreateSpace
        ? [
            {
              id: "space-new",
              label: "新建虚拟桌面空间",
              subtitle: "创建一个新的独立多窗口工作空间",
              keywords: "space desktop virtual 新建 虚拟桌面 空间",
              onRun: onCreateSpace,
            },
          ]
        : []),
      ...((spaces && spaces.length > 1 && onSwitchSpace
        ? spaces.map((sp) => ({
            id: `space-switch-${sp.id}`,
            label: `切换到 ${sp.name}`,
            subtitle: "切换虚拟桌面多窗口工作区",
            keywords: `space switch 切换 ${sp.name}`,
            onRun: () => onSwitchSpace(sp.id),
          }))
        : []) as MacSpotlightCommandItem[]),
      {
        id: "preset-phone-collab",
        label: "手机协同双栏（工作台 + 手机）",
        subtitle: "左侧 AI 工作台、右侧手机镜像与文件拖拽协同",
        keywords: "phone mirror collab 手机协同 多屏协同 镜像",
        onRun: () => applyOfficeLayoutPreset("phone-collab"),
      },
      {
        id: "preset-focus",
        label: "极简专注（全屏工作台）",
        subtitle: "开启专注办公模式并最大化工作台",
        keywords: "focus maximize 极简 专注 全屏",
        onRun: () => applyOfficeLayoutPreset("focus"),
      },
      {
        id: "toggle-focus",
        label: focusMode ? "退出专注办公模式" : "开启专注办公模式",
        subtitle: "隐藏桌面图标、背景卡片与桌面宠物",
        shortcut: isMac ? "⌥⇧F" : "Alt+Shift+F",
        keywords: "focus 专注 办公 隐藏",
        onRun: toggleFocusMode,
      },
    ];
    if (focusedWin) {
      for (const spec of TILE_COMMAND_SPECS) {
        commands.push({
          id: spec.id,
          label: spec.label,
          subtitle: spec.subtitle,
          shortcut: isMac ? spec.shortcutMac : spec.shortcutOther,
          keywords: spec.keywords,
          onRun: () => {
            dispatchWindowTile(focusedWin, spec.mode);
            playSystemSound("snap");
          },
        });
      }
    }
    commands.push(
      ...(onOpenSettingsSection
        ? [
            {
              id: "open-settings-wallpaper",
              label: "外观与壁纸",
              subtitle: "切换 5K 桌面壁纸、主题外观与自动昼夜切换",
              keywords: "wallpaper theme appearance 5K 壁纸 外观 主题 浅色 深色 桌面",
              onRun: () => onOpenSettingsSection("wallpaper"),
            },
            {
              id: "open-settings-models",
              label: "模型与执行引擎",
              subtitle: "管理 Echo、AGY、Codex 等模型连接与 API Key",
              keywords: "model engine agy codex gemini api key 模型 引擎 额度",
              onRun: () => onOpenSettingsSection("models"),
            },
            {
              id: "open-settings",
              label: "系统设置",
              subtitle: "网络、显示与声音、外观与壁纸、账号与更新",
              keywords: "settings preferences system 系统 设置 偏好 声音 亮度",
              onRun: () => onOpenSettingsSection("appearance"),
            },
          ]
        : []),
      {
        id: "open-workbench",
        label: "新建工作台对话",
        subtitle: "打开独立 Agent 工作台开启新线程",
        keywords: "workbench new chat 工作台 对话",
        onRun: () => openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({})),
      },
      {
        id: "open-browser",
        label: "打开 AI 浏览器",
        subtitle: "在多窗口工作台打开内建浏览器",
        keywords: "browser 浏览器 网页",
        onRun: () => {
          setDesktopMode("workspace");
          openBrowser();
        },
      },
      {
        id: "open-files",
        label: "打开文件管理器",
        subtitle: "浏览 NAS 与本地文件并可带入工作台",
        keywords: "files finder 文件 管理器",
        onRun: openFinder,
      },
      {
        id: "open-start-guide",
        label: "3 分钟开箱场景向导 & 样例体验包",
        subtitle: "切换企业/家庭模式，一键生成云盘样例文档体验语义检索",
        keywords: "start guide onboarding demo seed 新手引导 开箱 样例",
        onRun: () =>
          window.dispatchEvent(new Event("echo:open-desktop-start-guide")),
      },
      ...(onOpenGuardrails
        ? [
            {
              id: "open-guardrails",
              label: "系统权限与生态护栏",
              subtitle: "管理 Echo-Shell 态势、同源代理网关与企业沙箱白名单",
              keywords: "guardrails proxy sandbox 权限 护栏 代理 白名单 沙箱",
              onRun: onOpenGuardrails,
            },
          ]
        : []),
      ...(onAutoTile
        ? [
            {
              id: "auto-tile-space",
              label: "智能平铺当前桌面窗口",
              subtitle: "按当前虚拟空间活跃窗口数量自动布局并避让 Dock",
              keywords: "tile layout auto snap 平铺 自动 布局 分屏",
              onRun: onAutoTile,
            },
          ]
        : []),
      {
        id: "toggle-theme",
        label:
          desktopTheme === "theme-white"
            ? "切换石墨深色主题"
            : "切换液态白昼主题",
        subtitle: "切换 Echo OS 桌面与窗口液态玻璃外观",
        keywords: "theme dark light 石墨 深色 浅色 主题",
        onRun: handleToggleDesktopTheme,
      },
    );
    return commands;
  }, [
    applyOfficeLayoutPreset,
    desktopTheme,
    focusMode,
    focusedWin,
    handleToggleDesktopTheme,
    openApp,
    openBrowser,
    openFinder,
    onAutoTile,
    onCreateSpace,
    onOpenGuardrails,
    onOpenSettingsSection,
    onSwitchSpace,
    setDesktopMode,
    spaces,
    toggleFocusMode,
  ]);

  const spotlightAgents = useMemo<MacSpotlightAgentItem[]>(
    () =>
      desktopAgents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        avatarUrl: agent.avatarUrl,
        onSelect: () =>
          openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({ agentId: agent.id })),
      })),
    [desktopAgents, openApp],
  );

  const spotlightTasks = useMemo<MacSpotlightTaskItem[]>(
    () =>
      (taskProjection?.tasks ?? []).slice(0, 6).map((task) => ({
        id: task.id,
        title: task.title,
        statusLabel: taskStatusView(task).label,
        agentName:
          desktopAgents.find((agent) => agent.id === task.agentId)?.name ??
          task.agentId ??
          undefined,
        onOpen: () => openTaskThread(task),
      })),
    [desktopAgents, openTaskThread, taskProjection?.tasks],
  );

  return {
    query,
    setQuery,
    submit,
    spotlightWindows,
    spotlightCommands,
    spotlightAgents,
    spotlightTasks,
  };
}
