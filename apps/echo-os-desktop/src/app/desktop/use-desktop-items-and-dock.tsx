import { OPEN_DESKTOP_START_GUIDE_EVENT } from "@/appliance/desktop-start-guide";
import { loadPersistedOpenWindows, persistOpenWindows, type PersistedDesktopWindowRef, type WindowGeometry } from "@/appliance/use-desktop-windows";
import { getDesktopWorkAreaSync } from "@/appliance/desktop-screen-bounds";
import { DesktopSystemAppContent } from "@/appliance/desktop-system-app-content";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { findWorkbenchApp } from "@/core/workbench/apps";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { APPROVAL_SESSION_CHANGED, APPROVAL_SESSION_CHANGED_AFTER_SUBMIT, approvalConsentSessionCurrent, approvalDecisionErrorMessage, assertApprovalConsent } from "@/appliance/task-approval-consent";
import { formatAutomationBindingLabel } from "@/appliance/desktop-automation-target-picker";
import { saveAutomationTarget } from "@/core/automation/target";
import type { ProactiveWhisper } from "@/appliance/proactive-ambient-engine";
import { uploadFiles } from "@/core/uploads/api";
import { decideEchoTaskApproval, startEchoTask, type EchoTaskProjection } from "@/appliance/task-space";
import { taskStatusView } from "@/appliance/task-presentation";
import { systemAppForWindow, systemAppWindow, type SystemAppId } from "@/appliance/system-app-window";
import { dispatchWindowTile } from "@/appliance/app-window";
import { desktopAgentDraft } from "@/appliance/desktop-agent-context";
import { type MacSpotlightAgentItem, type MacSpotlightCommandItem, type MacSpotlightTaskItem, type MacSpotlightWindowItem } from "@/appliance/macos-shell";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import { DESKTOP_WORKBENCH_APP, stageWorkbenchComposerFiles } from "./desktop-catalog";

import type { DesktopAppsAndApprovalsState } from "./use-desktop-apps-and-approvals";

export function useDesktopItemsAndDock(prev: DesktopAppsAndApprovalsState) {
  const { user, onSignedOut, setOverlay, nativeNotifications, notificationServiceAvailable, accountSecuritySection, agentSettingsSection, isDeviceOperator, workbenchAvailability, visibleDesktopApps, taskProjection, taskProjectionLoading, taskProjectionError, refreshTaskProjection, takeoverTaskProjection, resumeTaskProjection, decideTaskApproval, rerunTaskProjection, desktopAgents, taskSpaceFocus, actor, desktopAutomationBinding, setOperatorPipOpen, activeAutomationThreadId, setActiveAutomationThreadId, desktopMode, setDesktopMode, focusMode, toggleFocusMode, windows, minimized, focusedWin, geometries, windowStack, openWindow, restoreWindow, openWorkspace, updateWindowGeometry, applyOfficeLayoutPreset, closeSystemAppRef, setFileManagerOpen, setPhotosOpen, setTaskSpaceOpen, setDecisionInboxOpen, setShowWidget, accountSecurityOpen, setAccountSecurityOpen, settingsBusy, setSettingsBusy, setBrowserOpen, browserSearchRequest, setBrowserSearchRequest, openBrowser, photoSearchRequest, setPhotoSearchRequest, fileOpenRequest, fileOpenTrash, setFileOpenTrash, setAmbientSuggestionStatus, desktopApprovalConsent, setDesktopApprovalConsent, setDesktopApprovalBusy, desktopApprovalBusyRef, desktopMountedRef, desktopTheme, handleToggleDesktopTheme, wallpaper, setWallpaper, setStorageCenterOpen, setDeviceLinkOpen, deviceLinkIntent, setHubOpen, openFiles, openLiquidGlass, openStorageSettings, systemControls, availableSystemActions, applySystemControl, lockScreen, systemUpdateCapabilities, systemUpdateStatus, systemUpdateBusy, refreshSystemUpdate, applySystemUpdate, relayContextToWorkbench, openPhoneMirror, openApp, refreshApplianceApps, openNativeApp, nativeFileManagerApp, openFinder, openHubApplianceApp, openTaskSpace } = prev;
const confirmDesktopApproval = async () => {
    if (!desktopApprovalConsent || desktopApprovalBusyRef.current) return;
    const consent = desktopApprovalConsent;
    desktopApprovalBusyRef.current = true;
    setDesktopApprovalBusy(true);
    try {
      const version = assertApprovalConsent(
        consent,
        taskProjection?.tasks ?? [],
      );
      await decideEchoTaskApproval(
        consent.task.id,
        consent.approved,
        `设备管理员从桌面${consent.approved ? "批准" : "拒绝"}任务操作`,
        version,
      );
      refreshTaskProjection();
      if (!desktopMountedRef.current) return;
      if (approvalConsentSessionCurrent(consent)) {
        toast.success(consent.approved ? "操作已批准" : "操作已拒绝");
      } else {
        toast.error(APPROVAL_SESSION_CHANGED_AFTER_SUBMIT);
      }
    } catch (reason) {
      if (desktopMountedRef.current) {
        toast.error(
          !approvalConsentSessionCurrent(consent)
            ? APPROVAL_SESSION_CHANGED
            : reason instanceof Error
              ? approvalDecisionErrorMessage(reason.message)
              : "无法提交审批决定",
        );
      }
    } finally {
      desktopApprovalBusyRef.current = false;
      if (desktopMountedRef.current) {
        setDesktopApprovalBusy(false);
        setDesktopApprovalConsent(null);
      }
    }
  };

  const openTaskThread = (task: EchoTaskProjection, artifact?: string) => {
    if (!task.threadId) {
      openTaskSpace(task.id);
      return;
    }
    openWorkspace(
      taskWorkspaceRoute({
        threadId: task.threadId,
        agentId: task.agentId,
        artifact,
      }),
      { title: `任务 · ${task.title}` },
    );
  };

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
      commands.push(
        {
          id: "tile-left",
          label: "当前窗口左半屏",
          subtitle: "将当前焦点窗口贴靠左侧工作区",
          shortcut: isMac ? "⌥←" : "Alt+←",
          keywords: "tile left 左半屏 分屏",
          onRun: () => {
            dispatchWindowTile(focusedWin, "left");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-right",
          label: "当前窗口右半屏",
          subtitle: "将当前焦点窗口贴靠右侧工作区",
          shortcut: isMac ? "⌥→" : "Alt+→",
          keywords: "tile right 右半屏 分屏",
          onRun: () => {
            dispatchWindowTile(focusedWin, "right");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-max",
          label: "当前窗口最大化 / 还原",
          subtitle: "切换当前焦点窗口最大化尺寸",
          shortcut: isMac ? "⌥↑" : "Alt+↑",
          keywords: "maximize restore 最大化 还原",
          onRun: () => {
            dispatchWindowTile(focusedWin, "maximize");
            playSystemSound("snap");
          },
        },
      );
    }
    commands.push(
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
    openBrowser,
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
    [desktopAgents],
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
    [desktopAgents, taskProjection?.tasks],
  );

  // 系统应用的关闭收尾：窗口红绿灯和应用内部的关闭入口走同一条路径。
  const closeFilesApp = () => {
    setFileManagerOpen(false);
    setFileOpenTrash(false);
  };
  const closePhotosApp = () => {
    setPhotosOpen(false);
    setPhotoSearchRequest(null);
  };
  const closeSystemApp = useCallback(
    (app: SystemAppId) => {
      if (app === "files") closeFilesApp();
      else if (app === "photos") closePhotosApp();
      else if (app === "hub") setHubOpen(false);
      else if (app === "storage-center") setStorageCenterOpen(false);
      else if (app === "device-link") setDeviceLinkOpen(false);
      else if (app === "activity-monitor") setShowWidget(false);
      else if (app === "decision-inbox") setDecisionInboxOpen(false);
      else if (app === "settings") {
        if (settingsBusy) return;
        setAccountSecurityOpen(false);
      } else if (app === "browser") {
        setBrowserSearchRequest(null);
        setBrowserOpen(false);
      } else setTaskSpaceOpen(false);
    },
    [
      closeFilesApp,
      closePhotosApp,
      setAccountSecurityOpen,
      setBrowserOpen,
      setDecisionInboxOpen,
      setDeviceLinkOpen,
      setHubOpen,
      setShowWidget,
      setStorageCenterOpen,
      setTaskSpaceOpen,
      settingsBusy,
    ],
  );
  closeSystemAppRef.current = closeSystemApp;

  // 多窗口现场持久化：刷新后在多窗口模式下自动恢复上次打开的窗口组合。
  const restoredWindowsActorRef = useRef<string | null>(null);
  useEffect(() => {
    if (restoredWindowsActorRef.current === actor) return;
    if (desktopMode !== "workspace") {
      restoredWindowsActorRef.current = actor;
      return;
    }
    restoredWindowsActorRef.current = actor;
    if (windows.length > 0) return;
    const saved = loadPersistedOpenWindows(actor);
    for (const entry of saved) {
      if (entry.kind === "workspace") {
        openWorkspace(entry.route, { title: entry.title });
      } else {
        openWindow(systemAppWindow(entry.app));
      }
    }
  }, [actor, desktopMode, openWindow, openWorkspace, windows.length]);

  useEffect(() => {
    if (restoredWindowsActorRef.current !== actor) return;
    if (desktopMode !== "workspace") return;
    const PERSISTABLE_APPS = new Set([
      "browser",
      "files",
      "photos",
      "task-space",
      "hub",
      "storage-center",
      "activity-monitor",
    ]);
    const refs: PersistedDesktopWindowRef[] = [];
    for (const win of windows) {
      if (win.workspaceRoute) {
        refs.push({
          kind: "workspace",
          route: win.workspaceRoute,
          title: win.title,
        });
        continue;
      }
      const sys = systemAppForWindow(win.id);
      if (sys && PERSISTABLE_APPS.has(sys)) {
        refs.push({
          kind: "system",
          app: sys as Extract<PersistedDesktopWindowRef, { kind: "system" }>["app"],
        });
      }
    }
    persistOpenWindows(actor, refs);
  }, [actor, desktopMode, windows]);

  // 检测左右并排分屏，在缝隙提供可拖拽调节比例的分隔条。
  const pairedSplitWindows = useMemo(() => {
    if (desktopMode !== "workspace") return null;
    const area = getDesktopWorkAreaSync();
    const candidates = windows
      .filter((win) => !minimized.has(win.id))
      .map((win) => ({ win, geom: geometries?.[win.id] }))
      .filter(
        (entry): entry is { win: (typeof windows)[number]; geom: WindowGeometry } =>
          Boolean(entry.geom && !entry.geom.maximized),
      )
      .sort((a, b) => a.geom.x - b.geom.x);
    if (candidates.length < 2) return null;
    for (let i = 0; i < candidates.length - 1; i++) {
      const left = candidates[i]!;
      const right = candidates[i + 1]!;
      const seamGap = Math.abs(right.geom.x - (left.geom.x + left.geom.w));
      const minH = Math.max(300, area.height * 0.65);
      if (
        left.geom.x <= area.x + 20 &&
        seamGap <= 20 &&
        left.geom.h >= minH &&
        right.geom.h >= minH &&
        left.geom.w + right.geom.w >= area.width - 48
      ) {
        return { left, right };
      }
    }
    return null;
  }, [desktopMode, geometries, minimized, windows]);

  const handleSplitDividerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!pairedSplitWindows || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const area = getDesktopWorkAreaSync();
      const { left, right } = pairedSplitWindows;
      const rightEnd = right.geom.x + right.geom.w;
      const startX = event.clientX;
      const origSeam = left.geom.x + left.geom.w + 2;
      const minSplit = area.x + 380;
      const maxSplit = area.x + area.width - 380;

      const onMove = (moveEvent: PointerEvent) => {
        const nextSeam = Math.min(
          maxSplit,
          Math.max(minSplit, origSeam + (moveEvent.clientX - startX)),
        );
        updateWindowGeometry(left.win.id, {
          ...left.geom,
          w: Math.round(nextSeam - left.geom.x - 2),
          maximized: false,
        });
        updateWindowGeometry(right.win.id, {
          ...right.geom,
          x: Math.round(nextSeam + 2),
          w: Math.round(rightEnd - (nextSeam + 2)),
          maximized: false,
        });
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [pairedSplitWindows, updateWindowGeometry],
  );

  // 系统应用窗口的内容每次渲染时按当前状态生成，打开请求（定位到某个文件、
  // 搜索某张照片）才能送达已经打开的窗口。
  const renderSystemApp = (app: SystemAppId) => (
    <DesktopSystemAppContent
      app={app}
      user={user}
      isDeviceOperator={isDeviceOperator}
      openWorkspace={openWorkspace}
      browser={{
        active:
          focusedWin === "system:browser" &&
          !minimized.has("system:browser"),
        searchRequest: browserSearchRequest,
      }}
      settings={{
        open: accountSecurityOpen,
        section: accountSecuritySection,
        agentSection: agentSettingsSection,
        onBusyChange: setSettingsBusy,
        onClose: () => setAccountSecurityOpen(false),
        onSessionEnded: (message) => {
          onSignedOut();
          toast.success(message);
        },
        systemDeviceSettings: {
          controls: systemControls,
          wallpaper,
          notificationCount: nativeNotifications.length,
          notificationServiceAvailable,
          updateCapabilities: systemUpdateCapabilities,
          updateStatus: systemUpdateStatus,
          updateBusy: systemUpdateBusy,
          lockAvailable: availableSystemActions.lock,
          onSetWifiEnabled: (enabled) =>
            applySystemControl("Wi-Fi", () =>
              window.echo!.systemControls!.setWifiEnabled(enabled),
            ),
          onSetBluetoothEnabled: (enabled) =>
            applySystemControl("蓝牙", () =>
              window.echo!.systemControls!.setBluetoothEnabled(enabled),
            ),
          onSetAudioVolume: (percentage) =>
            applySystemControl("音量", () =>
              window.echo!.systemControls!.setAudioVolume(percentage),
            ),
          onSetDisplayBrightness: (percentage) =>
            applySystemControl("显示器亮度", () =>
              window.echo!.systemControls!.setDisplayBrightness(percentage),
            ),
          onWallpaperChange: setWallpaper,
          onOpenLiquidGlass: () => {
            setAccountSecurityOpen(false);
            openLiquidGlass();
          },
          onOpenNotifications: () => {
            setAccountSecurityOpen(false);
            setOverlay("notifications", true);
          },
          onLock: () => void lockScreen(),
          onRefreshUpdate: () => void refreshSystemUpdate(),
          onApplyUpdate: () => void applySystemUpdate(),
          onOpenGettingStarted: () => {
            setAccountSecurityOpen(false);
            window.dispatchEvent(new Event(OPEN_DESKTOP_START_GUIDE_EVENT));
          },
        },
      }}
      activityMonitor={{
        visible: !minimized.has("system:activity-monitor"),
        onClose: () => setShowWidget(false),
      }}
      files={{
        initialShowTrash: fileOpenTrash,
        openRequest: fileOpenRequest,
        onClose: closeFilesApp,
        onAskAgent: (context) => {
          relayContextToWorkbench({
            prompt: desktopAgentDraft(context),
            source: "files",
          });
        },
        onOpenSystemFiles: nativeFileManagerApp
          ? () => {
              closeFilesApp();
              openNativeApp(nativeFileManagerApp);
            }
          : undefined,
        onOpenSettings: () => {
          closeFilesApp();
          openStorageSettings();
        },
      }}
      photos={{
        searchRequest: photoSearchRequest,
        onClose: closePhotosApp,
      }}
      hub={{
        onClose: () => setHubOpen(false),
        onAppsChanged: refreshApplianceApps,
        onOpenDeviceApp: (hubApp) => void openHubApplianceApp(hubApp),
        onOpenSystemApp: (route) => {
          const registeredApp = findWorkbenchApp(route);
          if (
            registeredApp?.delivery === "remote" &&
            workbenchAvailability?.get(registeredApp.moduleId) !== true
          ) {
            toast.info("应用状态尚未就绪，请刷新应用中心后重试。");
            return;
          }
          setHubOpen(false);
          const matchedApp = visibleDesktopApps.find(
            (entry) => entry.route.split("?")[0] === route.split("?")[0],
          );
          if (matchedApp) openApp(matchedApp, route);
          else
            openWorkspace(
              `${route}${route.includes("?") ? "&" : "?"}embedded=app`,
              {
                title: findWorkbenchApp(route)?.name ?? "应用",
              },
            );
        },
      }}
      storageCenter={{
        onClose: () => setStorageCenterOpen(false),
        onOpenFiles: () => {
          setStorageCenterOpen(false);
          openFiles();
        },
      }}
      deviceLink={{
        intent: deviceLinkIntent,
        onClose: () => setDeviceLinkOpen(false),
        onOpenPhoneMirror: openPhoneMirror,
      }}
      taskSpace={{
        focusTaskRequest: taskSpaceFocus,
        projection: taskProjection,
        loading: taskProjectionLoading,
        error: taskProjectionError,
        onClose: () => setTaskSpaceOpen(false),
        onRefresh: refreshTaskProjection,
        onTakeover: takeoverTaskProjection,
        onResumeExecution: resumeTaskProjection,
        onApprovalDecision: decideTaskApproval,
        onRerun: (task) => rerunTaskProjection(task.id),
        onOpenDefaultWorkbench: () => openApp(DESKTOP_WORKBENCH_APP),
      }}
      decisionInbox={{
        onClose: () => setDecisionInboxOpen(false),
        onDecision: decideTaskApproval,
        onRerun: (task) => rerunTaskProjection(task.id),
        onOpenTask: (task) => openTaskSpace(task.id),
      }}
    />
  );

  const boundAutomationTarget =
    desktopAutomationBinding?.kind === "target"
      ? desktopAutomationBinding.target
      : null;
  const useWorkComputerForDispatch =
    desktopAutomationBinding?.kind === "work-computer";
  const boundAutomationTargetLabel = formatAutomationBindingLabel(
    desktopAutomationBinding,
  );
  const activeAutomationTask =
    taskProjection?.tasks.find(
      (task) =>
        (activeAutomationThreadId &&
          task.threadId === activeAutomationThreadId) ||
        (task.status === "running" &&
          /(?:browser|computer|uia|echo_computer)/i.test(
            task.runtimeCapabilityGroups.join(" "),
          )),
    ) ?? null;

  const openComputerConsole = () => {
    setDesktopMode("workspace");
    openWorkspace("/workspace/computer", { title: "电脑自动化控制台" });
  };

  const dispatchDesktopIntent = (
    prompt: string,
    agentId?: string,
    files?: File[],
  ) =>
    // 后台启动，不开工作台窗口。需要授权的操作由服务端挂起，停在
    // 任务空间等用户决定，不会因为没人看着而被超时拒绝。
    startEchoTask(
      prompt,
      agentId,
      useWorkComputerForDispatch,
      undefined,
      undefined,
      undefined,
      boundAutomationTarget,
    ).then(
      async (result) => {
        if (files && files.length > 0) {
          try {
            await uploadFiles(result.thread_id, files);
          } catch {
            toast.warning("任务已启动，但部分附件上传失败");
          }
        }
        if (boundAutomationTarget || useWorkComputerForDispatch) {
          saveAutomationTarget(result.thread_id, boundAutomationTarget);
          setActiveAutomationThreadId(result.thread_id);
          setOperatorPipOpen(true);
        }
        // 任务登记后尽快出现在桌面和任务轨上，不必等下一轮轮询。
        refreshTaskProjection();
        window.setTimeout(refreshTaskProjection, 2_000);
        return true;
      },
      async (error: unknown) => {
        toast.error(error instanceof Error ? error.message : "无法启动任务", {
          description: "已在工作台里保留草稿，检查后可以手动发送。",
        });
        if (files && files.length > 0) {
          await stageWorkbenchComposerFiles(files);
        }
        openApp(
          DESKTOP_WORKBENCH_APP,
          taskWorkspaceRoute({ prompt, agentId }),
        );
        return false;
      },
    );

  const handleExecuteProactiveWhisper = (whisper: ProactiveWhisper) => {
    if (whisper.ambientId) {
      void setAmbientSuggestionStatus(whisper.ambientId, "accepted").catch(
        () => {},
      );
    }
    void dispatchDesktopIntent(whisper.preparedPrompt);
  };

  const getDockFileDropConfig = (route: string) => {
    const summarizeNames = (files: File[]) =>
      files
        .slice(0, 3)
        .map((file) => file.name)
        .join("、");
    switch (route) {
      case "/photos":
        return {
          label: "识别并归档到家庭相册",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请识别这些媒体文件（${summarizeNames(files)}）的关键信息并给出家庭相册归档建议`,
              undefined,
              files,
            );
          },
        };
      case "/tv":
        return {
          label: "在客厅大屏分析或预览",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请分析这些媒体文件（${summarizeNames(files)}）并准备客厅大屏预览或摘要`,
              undefined,
              files,
            );
          },
        };
      case "/workspace/knowledge":
        return {
          label: "存入知识库索引",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请阅读 ${summarizeNames(files)}，整理结构化摘要与标签并存入知识库`,
              undefined,
              files,
            );
          },
        };
      case "/browser":
        return {
          label: "AI 浏览器查证与摘要",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请解析 ${summarizeNames(files)} 中的链接与关键主题，结合联网检索给出结论`,
              undefined,
              files,
            );
          },
        };
      case "/workspace/realtime/new":
        return {
          label: "交给 Echo 工作台处理",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请读取并分析这 ${files.length} 个附件（${summarizeNames(files)}），提炼核心信息并执行`,
              undefined,
              files,
            );
          },
        };
      default:
        return null;
    }
  };

  // 雪白桌面换用雪白壁纸；石墨与神经玻璃共用石墨壁纸。
  const wallpaperTone: "snow" | "graphite" = desktopTheme === "theme-white" ? "snow" : "graphite";
  return { ...prev, confirmDesktopApproval, openTaskThread, spotlightWindows, spotlightCommands, spotlightAgents, spotlightTasks, closeFilesApp, closePhotosApp, closeSystemApp, restoredWindowsActorRef, pairedSplitWindows, handleSplitDividerPointerDown, renderSystemApp, boundAutomationTarget, useWorkComputerForDispatch, boundAutomationTargetLabel, activeAutomationTask, openComputerConsole, dispatchDesktopIntent, handleExecuteProactiveWhisper, getDockFileDropConfig, wallpaperTone };
}
export type DesktopShellState = ReturnType<typeof useDesktopItemsAndDock>;
