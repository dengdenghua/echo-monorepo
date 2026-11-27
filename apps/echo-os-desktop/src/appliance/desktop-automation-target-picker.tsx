"use client";

import {
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  CrosshairIcon,
  GlobeIcon,
  LaptopIcon,
  Loader2Icon,
  MonitorIcon,
  PictureInPicture2Icon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { getRelayStatus, type RelayStatus } from "@/core/browser/api";
import {
  captureComputerAppshot,
  listComputerTargets,
  type AutomationTarget,
  type ComputerAutomationTarget,
} from "@/core/computer/api";
import { cn } from "@/lib/utils";

export type DesktopAutomationBinding =
  | { kind: "target"; target: AutomationTarget }
  | { kind: "work-computer" }
  | null;

export function formatAutomationBindingLabel(
  binding: DesktopAutomationBinding | undefined,
): string | null {
  if (!binding) return null;
  if (binding.kind === "work-computer") return "Echo 独立电脑";
  const title = binding.target.title?.trim();
  const appName = binding.target.app_name?.trim();
  if (title) return title;
  if (appName) return appName;
  return binding.target.kind === "browser_tab" ? "Chrome 标签页" : "桌面窗口";
}

function targetKey(target: AutomationTarget): string {
  return `${target.kind}:${target.source}:${target.id}`;
}

function dataUrlToImageFile(dataUrl: string, stem: string): File {
  const safeStem =
    stem
      .replace(/[\\/:*?"<>|\s]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "appshot";
  const match = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    return new File([dataUrl], `${safeStem}.png`, { type: "image/png" });
  }
  const mime = match[1] || "image/png";
  const binary = atob(match[2]!);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const ext = mime.split("/")[1]?.replace("jpeg", "jpg") || "png";
  return new File([bytes], `${safeStem}.${ext}`, { type: mime });
}

export function DesktopAutomationTargetPicker({
  value,
  onChange,
  onAttachAppshot,
  onOpenLivePip,
  onOpenComputerConsole,
  onOpenBrowser,
  onOpenAutomationSetup,
  placementMode = "pure",
}: {
  value?: DesktopAutomationBinding;
  onChange: (next: DesktopAutomationBinding) => void;
  onAttachAppshot?: (file: File, target?: AutomationTarget) => void;
  onOpenLivePip?: () => void;
  onOpenComputerConsole?: () => void;
  onOpenBrowser?: () => void;
  onOpenAutomationSetup?: () => void;
  placementMode?: "pure" | "workspace";
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [capturingAppshot, setCapturingAppshot] = useState(false);
  const [relay, setRelay] = useState<RelayStatus | null>(null);
  const [desktopTargets, setDesktopTargets] = useState<
    ComputerAutomationTarget[]
  >([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  const refreshSeqRef = useRef(0);
  openRef.current = open;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    setLoading(true);
    try {
      const [relayResult, desktopResult] = await Promise.allSettled([
        getRelayStatus(),
        listComputerTargets(),
      ]);
      if (!mountedRef.current || !openRef.current || seq !== refreshSeqRef.current) {
        return;
      }
      if (relayResult.status === "fulfilled") {
        setRelay(relayResult.value);
      } else {
        setRelay(null);
      }
      if (desktopResult.status === "fulfilled") {
        setDesktopTargets(desktopResult.value.targets ?? []);
      } else {
        setDesktopTargets([]);
      }
    } finally {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        rootRef.current &&
        !rootRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const browserTarget = useMemo<AutomationTarget | null>(() => {
    const tab = relay?.active_tab;
    if (!relay?.connected || !tab || tab.id == null) return null;
    return {
      kind: "browser_tab",
      source: "browser_relay",
      id: String(tab.id),
      title: tab.title?.trim() || tab.url?.trim() || "Chrome 当前标签页",
      url: tab.url?.trim() || undefined,
      app_name: "Chrome",
    };
  }, [relay]);

  const selectedLabel = formatAutomationBindingLabel(value);
  const selectedKey =
    value?.kind === "target" ? targetKey(value.target) : null;

  const handleCaptureAppshot = async () => {
    if (capturingAppshot) return;
    setCapturingAppshot(true);
    try {
      const snapshot = await captureComputerAppshot();
      const dataUrl = snapshot.screenshot?.data_url;
      if (!dataUrl) {
        toast.error("未能获取当前窗口截图");
        return;
      }
      const target = snapshot.target;
      const file = dataUrlToImageFile(
        dataUrl,
        `appshot-${target?.app_name || target?.title || "window"}`,
      );
      onAttachAppshot?.(file, target);
      if (target) {
        onChange({ kind: "target", target });
      }
      setOpen(false);
      toast.success(
        target?.title
          ? `已捕获窗口「${target.title}」截图与控件结构`
          : "已捕获当前窗口截图与控件结构",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Appshot 截屏感知失败",
      );
    } finally {
      setCapturingAppshot(false);
    }
  };

  return (
    <div ref={rootRef} className="relative flex items-center">
      <button
        type="button"
        data-testid="desktop-automation-target-trigger"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="绑定浏览器标签页、本机桌面窗口或 Echo 独立工作电脑"
        className={cn(
          "inline-flex cursor-pointer select-none items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors active:scale-95",
          value
            ? "bg-cyan-500/12 text-cyan-700 hover:bg-cyan-500/18 dark:text-cyan-300"
            : "text-foreground/75 hover:bg-black/[0.05] hover:text-foreground dark:text-white/78 dark:hover:bg-white/[0.08]",
          open && "ring-1 ring-core/35",
        )}
      >
        {value?.kind === "work-computer" ? (
          <LaptopIcon className="size-3.5 shrink-0" aria-hidden />
        ) : value?.kind === "target" &&
          value.target.kind === "browser_tab" ? (
          <GlobeIcon className="size-3.5 shrink-0" aria-hidden />
        ) : value?.kind === "target" ? (
          <MonitorIcon className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <CrosshairIcon className="size-3.5 shrink-0" aria-hidden />
        )}
        <span className="max-w-28 truncate">
          {selectedLabel ?? "绑定操控目标"}
        </span>
        <ChevronDownIcon
          className={cn(
            "size-3 opacity-70 transition-transform duration-150",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div
          role="menu"
          data-testid="desktop-automation-target-menu"
          aria-label="选择浏览器或桌面操控目标"
          className={cn(
            "absolute left-0 z-50 w-80 overflow-hidden rounded-2xl border p-2 text-left backdrop-blur-2xl",
            placementMode === "workspace"
              ? "top-full mt-2"
              : "bottom-full mb-2",
            "border-border bg-card/95 text-foreground shadow-[var(--echo-shadow-raised)]",
          )}
        >
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              操控目标绑定
            </span>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              aria-label="刷新可操控目标"
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
            >
              {loading ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <RefreshCwIcon className="size-3.5" />
              )}
            </button>
          </div>

          {/* 1. Echo 独立工作电脑 */}
          <div className="mt-1 px-1">
            <p className="px-1.5 py-1 text-[11px] font-medium text-muted-foreground">
              独立隔离电脑（不占个人键鼠）
            </p>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={value?.kind === "work-computer"}
              data-testid="automation-target-work-computer"
              onClick={() => {
                onChange({ kind: "work-computer" });
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left transition-colors",
                value?.kind === "work-computer"
                  ? "bg-core/10 text-core"
                  : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
              )}
            >
              <LaptopIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-semibold">
                  Echo 独立电脑 · Codex 独占工作窗
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  独立渲染与浏览环境，随时支持实况接管
                </span>
              </span>
              {value?.kind === "work-computer" && (
                <CheckIcon className="mt-0.5 size-3.5 shrink-0" />
              )}
            </button>
          </div>

          <div className="my-1.5 h-px bg-border/60" />

          {/* 2. Chrome Browser Relay */}
          <div className="px-1">
            <p className="px-1.5 py-1 text-[11px] font-medium text-muted-foreground">
              浏览器实时接管 (Chrome Relay)
            </p>
            {browserTarget ? (
              <button
                type="button"
                role="menuitemradio"
                aria-checked={selectedKey === targetKey(browserTarget)}
                data-testid="automation-target-browser-tab"
                onClick={() => {
                  onChange({ kind: "target", target: browserTarget });
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left transition-colors",
                  selectedKey === targetKey(browserTarget)
                    ? "bg-core/10 text-core"
                    : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
                )}
              >
                <GlobeIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-semibold">
                    {browserTarget.title}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {browserTarget.url || "Chrome 当前授权标签页"}
                  </span>
                </span>
                {selectedKey === targetKey(browserTarget) && (
                  <CheckIcon className="mt-0.5 size-3.5 shrink-0" />
                )}
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-[11px] text-muted-foreground">
                <span>Chrome 扩展中继未连接</span>
                {onOpenBrowser && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenBrowser();
                    }}
                    className="rounded-lg border border-border/70 px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                  >
                    打开 AI 浏览器
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="my-1.5 h-px bg-border/60" />

          {/* 3. 本机桌面窗口 + Appshot */}
          <div className="px-1">
            <div className="flex items-center justify-between px-1.5 py-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                本机桌面窗口 (UIA / Quartz)
              </span>
              {onAttachAppshot && (
                <button
                  type="button"
                  data-testid="desktop-capture-appshot"
                  disabled={capturingAppshot}
                  onClick={() => void handleCaptureAppshot()}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-core transition-colors hover:bg-core/10 disabled:opacity-50"
                >
                  {capturingAppshot ? (
                    <Loader2Icon className="size-3 animate-spin" />
                  ) : (
                    <CameraIcon className="size-3" />
                  )}
                  截屏感知当前窗口
                </button>
              )}
            </div>
            <div className="max-h-40 space-y-0.5 overflow-y-auto">
              {desktopTargets.length > 0 ? (
                desktopTargets.slice(0, 6).map((target) => {
                  const key = targetKey(target);
                  const checked = selectedKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      onClick={() => {
                        onChange({ kind: "target", target });
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-start gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors",
                        checked
                          ? "bg-core/10 text-core"
                          : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
                      )}
                    >
                      <MonitorIcon
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[12px] font-semibold">
                          <span className="truncate">{target.title}</span>
                          {target.frontmost && (
                            <span className="shrink-0 rounded bg-core/12 px-1 py-0.2 text-[10px] font-medium text-core">
                              前台
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {target.app_name || "桌面窗口"}
                        </span>
                      </span>
                      {checked && (
                        <CheckIcon className="mt-0.5 size-3.5 shrink-0" />
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="px-2 py-1.5 text-[11px] text-muted-foreground">
                  {loading
                    ? "正在扫描在线桌面窗口与浏览器…"
                    : "暂未检测到可绑定的本机窗口"}
                </div>
              )}
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-border/60 pt-2 px-1 text-[11px]">
            <div className="flex items-center gap-1">
              {onOpenLivePip && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenLivePip();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-foreground/85 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <PictureInPicture2Icon className="size-3.5" />
                  实况接管窗
                </button>
              )}
              {onOpenComputerConsole && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenComputerConsole();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-foreground/85 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <MonitorIcon className="size-3.5" />
                  电脑控制台
                </button>
              )}
              {onOpenAutomationSetup && (
                <button
                  type="button"
                  data-testid="picker-open-automation-setup"
                  onClick={() => {
                    setOpen(false);
                    onOpenAutomationSetup();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-foreground/85 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <SlidersHorizontalIcon className="size-3.5" />
                  自动化向导
                </button>
              )}
            </div>
            {value && (
              <button
                type="button"
                data-testid="clear-desktop-automation-target"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
              >
                <XIcon className="size-3" />
                解除绑定
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
