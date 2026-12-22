import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { chooseShellMode } from "@/core/router/shell-mode";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import {
  persistDesktopMode,
  type DesktopMode,
  type DesktopTheme,
} from "@/appliance/intent-desktop-surface";
import type { InstantDesktopAction } from "@/appliance/intent-actions";
import {
  formatAutomationBindingLabel,
  type DesktopAutomationBinding,
} from "@/appliance/desktop-automation-target-picker";
import {
  loadAutomationTarget,
  saveAutomationTarget,
} from "@/core/automation/target";
import { parseEphemeralResult } from "@/appliance/ephemeral-result-parser";
import type { ProactiveWhisper } from "@/appliance/proactive-ambient-engine";
import { uploadFiles } from "@/core/uploads/api";
import type { DesktopOverlayKey } from "@/appliance/use-desktop-overlays";
import type { AccountSecuritySection } from "@/appliance/account-security-panel";
import type { OfficeLayoutPreset } from "@/appliance/shell/mac-shell-types";
import {
  startEchoTask,
  type EchoTaskProjection,
  type EchoTaskProjectionResponse,
} from "@/appliance/task-space";
import {
  DESKTOP_WORKBENCH_APP,
  stageWorkbenchComposerFiles,
  type DesktopApp,
} from "./desktop-apps-registry";

const DOCK_FILE_DROP_SPECS: Record<
  string,
  { label: string; buildPrompt: (names: string, count: number) => string }
> = {
  "/photos": {
    label: "识别并归档到家庭相册",
    buildPrompt: (names) =>
      `请识别这些媒体文件（${names}）的关键信息并给出家庭相册归档建议`,
  },
  "/tv": {
    label: "在客厅大屏分析或预览",
    buildPrompt: (names) =>
      `请分析这些媒体文件（${names}）并准备客厅大屏预览或摘要`,
  },
  "/workspace/knowledge": {
    label: "存入知识库索引",
    buildPrompt: (names) =>
      `请阅读 ${names}，整理结构化摘要与标签并存入知识库`,
  },
  "/browser": {
    label: "AI 浏览器查证与摘要",
    buildPrompt: (names) =>
      `请解析 ${names} 中的链接与关键主题，结合联网检索给出结论`,
  },
  "/workspace/realtime/new": {
    label: "交给 Echo 工作台处理",
    buildPrompt: (names, count) =>
      `请读取并分析这 ${count} 个附件（${names}），提炼核心信息并执行`,
  },
};

export function useDesktopIntentRunner({
  isDeviceOperator,
  taskProjection,
  refreshTaskProjection,
  ephemeralReadyTask,
  setEphemeralResultTask,
  setAmbientSuggestionStatus,
  setDesktopMode,
  setOverlay,
  setPhotosOpen,
  setPhotoSearchRequest,
  setHubOpen,
  setTaskSpaceOpen,
  openWorkspace,
  openSystemSettingsSection,
  openFinder,
  openBrowser,
  handleSelectDesktopTheme,
  applyOfficeLayoutPreset,
  openApp,
}: {
  isDeviceOperator: boolean;
  taskProjection: EchoTaskProjectionResponse | null;
  refreshTaskProjection: () => void;
  ephemeralReadyTask: EchoTaskProjection | null;
  setEphemeralResultTask: (task: EchoTaskProjection | null) => void;
  setAmbientSuggestionStatus: (
    id: string,
    status: "accepted" | "dismissed",
  ) => Promise<unknown>;
  setDesktopMode: (mode: DesktopMode) => void;
  setOverlay: (name: DesktopOverlayKey, value: boolean) => void;
  setPhotosOpen: (open: boolean) => void;
  setPhotoSearchRequest: (
    req: { query: string; selectedPath?: string } | null,
  ) => void;
  setHubOpen: (open: boolean) => void;
  setTaskSpaceOpen: (open: boolean) => void;
  openWorkspace: (route: string, options?: { title?: string }) => void;
  openSystemSettingsSection: (section: AccountSecuritySection) => void;
  openFinder: () => void;
  openBrowser: (query?: string) => void;
  handleSelectDesktopTheme: (theme: DesktopTheme) => void;
  applyOfficeLayoutPreset: (preset: OfficeLayoutPreset) => void;
  openApp: (app: DesktopApp, routeOverride?: string) => void;
}) {
  const navigate = useNavigate();
  const [desktopAutomationBinding, setDesktopAutomationBinding] =
    useState<DesktopAutomationBinding>(() => {
      const saved = loadAutomationTarget("new");
      return saved ? { kind: "target", target: saved } : null;
    });
  const [operatorPipOpen, setOperatorPipOpen] = useState(false);
  const [automationSetupOpen, setAutomationSetupOpen] = useState(false);
  const [activeAutomationThreadId, setActiveAutomationThreadId] = useState<
    string | null
  >(null);

  const handleAutomationBindingChange = useCallback(
    (next: DesktopAutomationBinding) => {
      setDesktopAutomationBinding(next);
      saveAutomationTarget(
        "new",
        next?.kind === "target" ? next.target : null,
      );
    },
    [],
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

  const dispatchDesktopIntent = useCallback(
    (
      prompt: string,
      agentId?: string,
      files?: File[],
      engine?: import("@/core/realtime/execution-policy").ExecutionEnginePreference,
    ) =>
      // 后台启动，不开工作台窗口。需要授权的操作由服务端挂起，停在
      // 任务空间等用户决定，不会因为没人看着而被超时拒绝。
      startEchoTask(
        prompt,
        agentId,
        useWorkComputerForDispatch,
        engine,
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
      ),
    [
      boundAutomationTarget,
      openApp,
      refreshTaskProjection,
      useWorkComputerForDispatch,
    ],
  );

  const handleExecuteProactiveWhisper = useCallback(
    (whisper: ProactiveWhisper) => {
      if (whisper.ambientId) {
        void setAmbientSuggestionStatus(whisper.ambientId, "accepted").catch(
          () => {},
        );
      }
      void dispatchDesktopIntent(whisper.preparedPrompt);
    },
    [dispatchDesktopIntent, setAmbientSuggestionStatus],
  );

  const executeInstantDesktopAction = useCallback(
    (action: InstantDesktopAction): boolean => {
      switch (action.kind) {
        case "open-tv":
          navigate(chooseShellMode("tv"));
          return true;
        case "open-settings":
          setDesktopMode("workspace");
          openSystemSettingsSection(
            action.settingsSection ??
              (isDeviceOperator ? "account" : "appearance"),
          );
          return true;
        case "open-finder":
          setDesktopMode("workspace");
          openFinder();
          return true;
        case "open-photos":
          setDesktopMode("workspace");
          setPhotosOpen(true);
          return true;
        case "search-photos":
          setDesktopMode("workspace");
          if (action.payload) {
            setPhotoSearchRequest({ query: action.payload });
          }
          setPhotosOpen(true);
          return true;
        case "open-hub":
          setDesktopMode("workspace");
          setHubOpen(true);
          return true;
        case "open-browser":
          setDesktopMode("workspace");
          openBrowser();
          return true;
        case "search-browser":
        case "open-url":
          setDesktopMode("workspace");
          openBrowser(action.payload);
          return true;
        case "open-launchpad":
          setOverlay("launchpad", true);
          return true;
        case "theme-dark":
          handleSelectDesktopTheme("theme-glass");
          return true;
        case "theme-light":
          handleSelectDesktopTheme("theme-white");
          return true;
        case "open-workspace-mode":
          persistDesktopMode("workspace");
          setDesktopMode("workspace");
          toast.success("已展开多窗口任务视图");
          return true;
        case "layout-coding":
          applyOfficeLayoutPreset("coding");
          return true;
        case "layout-research":
          applyOfficeLayoutPreset("research");
          return true;
        case "layout-focus":
          applyOfficeLayoutPreset("focus");
          return true;
        case "open-computer-console":
          setDesktopMode("workspace");
          openWorkspace("/workspace/computer", { title: "电脑自动化控制台" });
          return true;
        case "open-automation-setup":
          setAutomationSetupOpen(true);
          return true;
        case "open-latest-result": {
          const ready =
            ephemeralReadyTask ??
            taskProjection?.tasks.find(
              (task) =>
                task.displayStatus === "completed" &&
                Boolean(parseEphemeralResult(task)),
            ) ??
            null;
          if (ready) {
            setEphemeralResultTask(ready);
          } else {
            setTaskSpaceOpen(true);
          }
          return true;
        }
        default:
          return false;
      }
    },
    [
      applyOfficeLayoutPreset,
      ephemeralReadyTask,
      handleSelectDesktopTheme,
      isDeviceOperator,
      navigate,
      openBrowser,
      openFinder,
      openSystemSettingsSection,
      openWorkspace,
      setDesktopMode,
      setEphemeralResultTask,
      setHubOpen,
      setOverlay,
      setPhotoSearchRequest,
      setPhotosOpen,
      setTaskSpaceOpen,
      taskProjection?.tasks,
    ],
  );

  const getDockFileDropConfig = useCallback(
    (route: string) => {
      const spec = DOCK_FILE_DROP_SPECS[route];
      if (!spec) return null;
      return {
        label: spec.label,
        onDrop: (files: File[]) => {
          const names = files
            .slice(0, 3)
            .map((file) => file.name)
            .join("、");
          void dispatchDesktopIntent(
            spec.buildPrompt(names, files.length),
            undefined,
            files,
          );
        },
      };
    },
    [dispatchDesktopIntent],
  );

  return {
    desktopAutomationBinding,
    handleAutomationBindingChange,
    operatorPipOpen,
    setOperatorPipOpen,
    automationSetupOpen,
    setAutomationSetupOpen,
    activeAutomationThreadId,
    boundAutomationTarget,
    boundAutomationTargetLabel,
    activeAutomationTask,
    dispatchDesktopIntent,
    handleExecuteProactiveWhisper,
    executeInstantDesktopAction,
    getDockFileDropConfig,
  };
}
