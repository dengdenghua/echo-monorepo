"use client";

import {
  CameraIcon,
  CheckCircle2Icon,
  ClipboardCopyIcon,
  FolderOpenIcon,
  GlobeIcon,
  LaptopIcon,
  Loader2Icon,
  MonitorIcon,
  PictureInPicture2Icon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { authHeader } from "@/appliance/auth";
import { getExtensionPath, openExtensionFolder } from "@/core/browser/api";
import {
  captureComputerScreen,
  getComputerStatus,
  type ComputerScreenshot,
  type ComputerStatus,
} from "@/core/computer/api";
import { normalizePermissionMode } from "@/core/permissions";
import {
  getBrowserRelayStatus,
  getDesktopAutomationPermissions,
  openDesktopAutomationPermission,
  subscribeBrowserRelayStatus,
  type BrowserRelayStatus,
  type DesktopAutomationPermissions,
} from "@/core/settings/automation-status-api";
import { useLocalSettings } from "@/core/settings/hooks";
import { cn } from "@/lib/utils";

export interface AutomationSetupDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenBrowser: () => void;
  onOpenComputerConsole: () => void;
  onOpenOperatorPip: () => void;
}

function permissionBadge(status: string | undefined) {
  if (status === "granted") {
    return {
      text: "已授权",
      cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
    };
  }
  if (status === "denied" || status === "restricted") {
    return {
      text: "需系统授权",
      cls: "bg-amber-500/15 text-amber-600 dark:text-amber-300",
    };
  }
  return {
    text: "系统托管",
    cls: "bg-foreground/10 text-muted-foreground",
  };
}

export function AutomationSetupDrawer({
  open,
  onClose,
  onOpenBrowser,
  onOpenComputerConsole,
  onOpenOperatorPip,
}: AutomationSetupDrawerProps) {
  const [settings, setSettings] = useLocalSettings();
  const [checking, setChecking] = useState(false);
  const [computerStatus, setComputerStatus] = useState<ComputerStatus | null>(
    null,
  );
  const [permissions, setPermissions] =
    useState<DesktopAutomationPermissions | null>(null);
  const [relayStatus, setRelayStatus] = useState<BrowserRelayStatus | null>(
    null,
  );
  const [extensionPath, setExtensionPath] = useState("");
  const [workComputerAvailable, setWorkComputerAvailable] = useState<
    boolean | null
  >(null);
  const [testingScreen, setTestingScreen] = useState(false);
  const [testShot, setTestShot] = useState<ComputerScreenshot | null>(null);

  const runDiagnostics = useCallback(async () => {
    setChecking(true);
    try {
      const [compRes, permRes, relayRes, extRes, workRes] =
        await Promise.allSettled([
          getComputerStatus(),
          getDesktopAutomationPermissions(),
          getBrowserRelayStatus(),
          getExtensionPath(),
          typeof fetch === "function"
            ? fetch("/api/work-computer/status", { headers: authHeader() })
            : Promise.resolve(null),
        ]);

      if (compRes.status === "fulfilled") setComputerStatus(compRes.value);
      if (permRes.status === "fulfilled") setPermissions(permRes.value);
      if (relayRes.status === "fulfilled") setRelayStatus(relayRes.value);
      if (extRes.status === "fulfilled" && extRes.value.path) {
        setExtensionPath(extRes.value.path);
      } else if (
        relayRes.status === "fulfilled" &&
        relayRes.value.extension_path
      ) {
        setExtensionPath(relayRes.value.extension_path);
      }

      if (workRes.status === "fulfilled" && workRes.value) {
        setWorkComputerAvailable(
          workRes.value.ok &&
            workRes.value.status !== 404 &&
            workRes.value.status !== 501 &&
            workRes.value.status !== 503,
        );
      } else {
        setWorkComputerAvailable(false);
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void runDiagnostics();
    let unsubscribe = () => {};
    try {
      unsubscribe = subscribeBrowserRelayStatus((status) => {
        setRelayStatus(status);
      });
    } catch {
      // HTTP check remains active if WebSocket setup fails cleanly.
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, open, runDiagnostics]);

  if (!open) return null;

  const desktopReady = Boolean(
    (computerStatus?.ready ||
      computerStatus?.pyautogui_available ||
      computerStatus?.uia_available) &&
      (!permissions?.supported ||
        (permissions.screenRecording === "granted" &&
          permissions.accessibility === "granted")),
  );
  const relayReady = Boolean(relayStatus?.connected);
  const readyCount =
    (desktopReady ? 1 : 0) +
    (relayReady ? 1 : 0) +
    (workComputerAvailable ? 1 : 0);

  const currentPermissionMode = normalizePermissionMode(
    settings.context.permission_mode,
  );
  const effectiveExtPath =
    extensionPath ||
    relayStatus?.extension_path ||
    "extensions/echo-browser-relay";

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      toast.success(label);
    } catch {
      toast.error("无法访问剪贴板，请手动复制");
    }
  };

  const handleOpenExtensionDir = async () => {
    try {
      const res = await openExtensionFolder();
      if (res.opened) {
        toast.success("已打开 Chrome 扩展目录", {
          description: res.path,
        });
      } else {
        toast.info(`扩展目录位于：${res.path}`);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "无法打开扩展目录",
      );
    }
  };

  const handleVerifyScreen = async () => {
    if (testingScreen) return;
    setTestingScreen(true);
    try {
      const shot = await captureComputerScreen();
      setTestShot(shot);
      if (shot.ok && shot.data_url) {
        toast.success("本机屏幕感知验证成功");
      } else {
        toast.warning(shot.error || "未能捕获屏幕画面");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "截屏验证失败");
    } finally {
      setTestingScreen(false);
    }
  };

  return (
    <div
      data-desktop-interactive
      className="fixed inset-0 z-[130] flex justify-end bg-black/35 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="自动化零配置开箱向导"
        data-testid="automation-setup-drawer"
        className="flex h-full w-full max-w-lg flex-col border-l border-white/25 bg-card/95 text-foreground shadow-2xl backdrop-blur-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border/60 px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-core/12 px-2.5 py-0.5 text-[11px] font-semibold text-core">
                <SparklesIcon className="size-3" />
                零配置开箱向导
              </span>
              <span
                data-testid="setup-readiness-score"
                className="rounded-full bg-foreground/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground"
              >
                {readyCount} / 3 项外部能力就绪 · 内置浏览器始终可用
              </span>
            </div>
            <h2 className="mt-1.5 text-base font-semibold tracking-tight">
              浏览器与桌面自动化体检与配对
            </h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={checking}
              onClick={() => void runDiagnostics()}
              aria-label="重新检测自动化就绪状态"
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-45"
            >
              <RefreshCwIcon
                className={cn("size-4", checking && "animate-spin")}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭开箱向导"
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <XIcon className="size-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* Step 1: 本机桌面与系统辅助功能权限 */}
          <div className="space-y-2.5 rounded-2xl border border-border/70 bg-foreground/[0.025] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <MonitorIcon className="size-4 text-core" />
                <span>1. 本机桌面操控与辅助功能权限</span>
              </div>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                  desktopReady
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                    : "bg-amber-500/15 text-amber-600 dark:text-amber-300",
                )}
              >
                {desktopReady && <CheckCircle2Icon className="size-3" />}
                {desktopReady ? "已就绪" : "待完善"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl border border-border/60 bg-background/50 px-2.5 py-2">
                <div className="text-muted-foreground">语义控件树 (UIA)</div>
                <div className="mt-0.5 font-semibold">
                  {computerStatus?.uia_available ? "可用 · 精准定位" : "未启用"}
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-background/50 px-2.5 py-2">
                <div className="text-muted-foreground">屏幕分辨率 / 键鼠</div>
                <div className="mt-0.5 font-semibold">
                  {computerStatus?.screen?.width
                    ? `${computerStatus.screen.width}×${computerStatus.screen.height}`
                    : computerStatus?.pyautogui_available
                      ? "键鼠已就绪"
                      : "待连接运行时"}
                </div>
              </div>
            </div>

            {permissions?.supported && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-background/40 p-2.5 text-[11px]">
                <span className="font-medium text-muted-foreground">
                  系统权限 ({permissions.platform})：
                </span>
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 font-medium",
                    permissionBadge(permissions.screenRecording).cls,
                  )}
                >
                  屏幕录制 {permissionBadge(permissions.screenRecording).text}
                </span>
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 font-medium",
                    permissionBadge(permissions.accessibility).cls,
                  )}
                >
                  辅助功能 {permissionBadge(permissions.accessibility).text}
                </span>
                {permissions.screenRecording !== "granted" && (
                  <button
                    type="button"
                    data-testid="setup-open-screen-perm"
                    onClick={() => {
                      void openDesktopAutomationPermission("screen-recording");
                      toast.info("已在系统设置中打开屏幕录制权限页");
                    }}
                    className="rounded-lg bg-primary px-2 py-1 font-medium text-primary-foreground"
                  >
                    开启屏幕录制权限
                  </button>
                )}
                {permissions.accessibility !== "granted" && (
                  <button
                    type="button"
                    data-testid="setup-open-access-perm"
                    onClick={() => {
                      void openDesktopAutomationPermission("accessibility");
                      toast.info("已在系统设置中打开辅助功能权限页");
                    }}
                    className="rounded-lg border border-border px-2 py-1 font-medium hover:bg-foreground/[0.06]"
                  >
                    开启辅助功能权限
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                高危输入强制走“截图红框预演 → 确认 → 执行”协议
              </span>
              <button
                type="button"
                data-testid="setup-test-screen-btn"
                disabled={testingScreen}
                onClick={() => void handleVerifyScreen()}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-foreground/[0.06] disabled:opacity-50"
              >
                {testingScreen ? (
                  <Loader2Icon className="size-3 animate-spin" />
                ) : (
                  <CameraIcon className="size-3" />
                )}
                验证截屏感知
              </button>
            </div>

            {testShot?.data_url && (
              <div className="overflow-hidden rounded-xl border border-emerald-500/35 bg-neutral-950/90">
                <img
                  src={testShot.data_url}
                  alt="桌面截屏验证画面"
                  className="aspect-video w-full object-contain"
                />
              </div>
            )}
          </div>

          {/* Step 2: Chrome 浏览器实时接管 (Browser Relay) */}
          <div className="space-y-2.5 rounded-2xl border border-border/70 bg-foreground/[0.025] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <GlobeIcon className="size-4 text-core" />
                <span>2. Chrome 浏览器实时接管 (Browser Relay)</span>
              </div>
              <span
                data-testid="setup-relay-badge"
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                  relayReady
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                    : "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300",
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    relayReady
                      ? "bg-emerald-500"
                      : "animate-pulse bg-cyan-400",
                  )}
                />
                {relayReady
                  ? `已连接 · v${relayStatus?.extension_version || "1.0"}`
                  : "等待配对 · 实时监听中"}
              </span>
            </div>

            {relayReady ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-200">
                扩展已实时握手
                {relayStatus?.active_tab?.title
                  ? `，当前聚焦标签页：「${relayStatus.active_tab.title}」`
                  : "，可在意图框直接绑定已登录标签页进行操作。"}
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] leading-5 text-muted-foreground">
                  30 秒完成 Chrome 已登录标签页接入：打开扩展管理页开启「开发者模式」，加载已解压目录后，此处将自动变绿。
                </p>
                <div className="rounded-xl border border-border/60 bg-background/50 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                  <span className="block truncate" title={effectiveExtPath}>
                    {effectiveExtPath}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="setup-open-ext-folder"
                    onClick={() => void handleOpenExtensionDir()}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    <FolderOpenIcon className="size-3.5" />
                    一键打开扩展目录
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(effectiveExtPath, "扩展目录路径已复制")
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-foreground/[0.06]"
                  >
                    <ClipboardCopyIcon className="size-3.5" />
                    复制路径
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        "chrome://extensions",
                        "已复制 chrome://extensions，请在 Chrome 地址栏粘贴打开",
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-foreground/[0.06]"
                  >
                    复制 chrome://extensions
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBrowser();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium text-core hover:bg-core/10"
                  >
                    改用内置 AI 浏览器（零安装）
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Step 3: 隔离沙箱与默认审批策略 */}
          <div className="space-y-2.5 rounded-2xl border border-border/70 bg-foreground/[0.025] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldCheckIcon className="size-4 text-core" />
                <span>3. 隔离环境与默认审批护栏</span>
              </div>
              <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {workComputerAvailable
                  ? "Echo 独立电脑可用"
                  : "本机/内置沙箱模式"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/40 px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <LaptopIcon className="size-3.5 text-core" />
                独立 Linux 隔离工作电脑
              </span>
              <span className="font-medium">
                {workComputerAvailable
                  ? "就绪（不占个人键鼠）"
                  : "当前宿主机未启用（可用内置 AI 浏览器 + UIA）"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/40 px-3 py-2 text-[11px]">
              <span className="font-medium">默认自动化授权策略</span>
              <div className="flex items-center gap-1 rounded-lg bg-foreground/[0.06] p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setSettings("context", { permission_mode: "default" })
                  }
                  className={cn(
                    "rounded-md px-2 py-1 font-medium transition-colors",
                    currentPermissionMode === "default"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  询问审批（推荐）
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSettings("context", { permission_mode: "acceptEdits" })
                  }
                  className={cn(
                    "rounded-md px-2 py-1 font-medium transition-colors",
                    currentPermissionMode === "acceptEdits"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  常规自动放行
                </button>
              </div>
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-border/60 px-5 py-3 text-xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenOperatorPip();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-medium hover:bg-foreground/[0.06]"
            >
              <PictureInPicture2Icon className="size-3.5 text-core" />
              打开实况接管窗
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenComputerConsole();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 font-medium hover:bg-foreground/[0.06]"
            >
              <MonitorIcon className="size-3.5" />
              电脑控制台
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-primary px-3.5 py-1.5 font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            完成
          </button>
        </footer>
      </section>
    </div>
  );
}
