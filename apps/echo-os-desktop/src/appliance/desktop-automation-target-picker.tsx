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
  const [echoBrowserStatus, setEchoBrowserStatus] = useState<{
    available?: boolean;
    running?: boolean;
    pipeName?: string;
    recording?: boolean;
  } | null>(null);
  const [launchingEchoBrowser, setLaunchingEchoBrowser] = useState(false);
  const [echoBrowserTabs, setEchoBrowserTabs] = useState<
    Array<{
      tabId?: number;
      targetId?: string;
      title?: string;
      url?: string;
      active?: boolean;
      taskSpaceId?: number;
      taskSpaceName?: string;
    }>
  >([]);
  const [recordingState, setRecordingState] = useState<{
    id: string;
    name: string;
    steps?: Array<{ index: number; label: string }>;
  } | null>(null);
  const [lastRecordedPrompt, setLastRecordedPrompt] = useState<string | null>(null);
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
      const echoBrowserApi = (
        window as unknown as {
          echo?: {
            echoBrowser?: {
              getStatus?: () => Promise<{ available?: boolean; running?: boolean; pipeName?: string; recording?: boolean }>;
              listTabs?: () => Promise<{
                ok?: boolean;
                tabs?: Array<{
                  tabId?: number;
                  targetId?: string;
                  title?: string;
                  url?: string;
                  active?: boolean;
                  taskSpaceId?: number;
                  taskSpaceName?: string;
                }>;
              }>;
              listRecordings?: () => Promise<{
                ok?: boolean;
                activeRecording?: { id: string; name: string; steps?: Array<{ index: number; label: string }> } | null;
              }>;
            };
          };
        }
      ).echo?.echoBrowser;
      const [relayResult, desktopResult, echoBrowserResult] = await Promise.allSettled([
        getRelayStatus(),
        listComputerTargets(),
        echoBrowserApi?.getStatus?.() ?? Promise.resolve(null),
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
      if (echoBrowserResult.status === "fulfilled") {
        setEchoBrowserStatus(echoBrowserResult.value);
        if (echoBrowserResult.value?.running && echoBrowserApi?.listTabs) {
          void echoBrowserApi
            .listTabs()
            .then((tabRes) => {
              if (mountedRef.current && tabRes?.ok && Array.isArray(tabRes.tabs)) {
                setEchoBrowserTabs(tabRes.tabs);
              }
            })
            .catch(() => {});
        } else {
          setEchoBrowserTabs([]);
        }
        if (echoBrowserApi?.listRecordings) {
          void echoBrowserApi
            .listRecordings()
            .then((recRes) => {
              if (mountedRef.current && recRes?.ok) {
                setRecordingState(recRes.activeRecording ?? null);
              }
            })
            .catch(() => {});
        }
      } else {
        setEchoBrowserStatus(null);
        setEchoBrowserTabs([]);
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
            {echoBrowserStatus?.available && (
              <div
                data-testid="automation-target-echo-chromium"
                className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-core/20 bg-core/6 px-2 py-1.5"
              >
                <button
                  type="button"
                  onClick={async () => {
                    const echoBrowserApi = (
                      window as unknown as {
                        echo?: {
                          echoBrowser?: {
                            launch?: (opts?: { url?: string }) => Promise<{
                              available?: boolean;
                              running?: boolean;
                              pipeName?: string;
                            }>;
                          };
                        };
                      }
                    ).echo?.echoBrowser;
                    let pipeId = echoBrowserStatus.pipeName || "ego-browser-ipc";
                    if (!echoBrowserStatus.running && echoBrowserApi?.launch) {
                      setLaunchingEchoBrowser(true);
                      try {
                        const launched = await echoBrowserApi.launch({ url: "about:blank" });
                        if (launched?.pipeName) pipeId = launched.pipeName;
                        setEchoBrowserStatus((prev) => ({ ...prev, ...launched }));
                      } finally {
                        setLaunchingEchoBrowser(false);
                      }
                    }
                    onChange({
                      kind: "target",
                      target: {
                        kind: "browser_tab",
                        source: "echo_chromium",
                        id: pipeId,
                        title: "Echo Chromium 159 原生浏览器",
                        app_name: "Echo Chromium",
                      },
                    });
                    setOpen(false);
                  }}
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                >
                  <GlobeIcon className="mt-0.5 size-4 shrink-0 text-core" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-semibold text-foreground">
                      Echo Chromium 159 原生引擎
                    </span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {echoBrowserStatus.running
                        ? "Named Pipe 已就绪 · 无 CDP 端口"
                        : "点击一键启动并绑定 TaskSpace"}
                    </span>
                  </span>
                </button>
                {!echoBrowserStatus.running && (
                  <span
                    data-testid="launch-echo-chromium-btn"
                    className="shrink-0 rounded-md bg-core/15 px-1.5 py-0.5 text-[10px] font-medium text-core"
                  >
                    {launchingEchoBrowser ? "启动中…" : "一键启动"}
                  </span>
                )}
              </div>
            )}
            {echoBrowserStatus?.running && echoBrowserTabs.length > 0 && (
              <div className="mt-1 space-y-0.5 pl-2">
                {echoBrowserTabs.slice(0, 5).map((tab, idx) => (
                  <button
                    key={tab.targetId || `${idx}-${tab.url || ""}`}
                    type="button"
                    data-testid={`automation-target-echo-tab-${idx}`}
                    onClick={() => {
                      onChange({
                        kind: "target",
                        target: {
                          kind: "browser_tab",
                          source: "echo_chromium",
                          id: tab.targetId || String(tab.tabId ?? idx),
                          title: tab.title || tab.url || "Echo Chromium 标签页",
                          url: tab.url,
                          app_name: "Echo Chromium",
                        },
                      });
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] hover:bg-core/10"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {tab.title || tab.url || `标签页 ${idx + 1}`}
                    </span>
                    <span className="shrink-0 text-[10px] text-core">
                      {tab.active ? "活动" : "绑定"}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {echoBrowserStatus?.running && (
              <div
                data-testid="echo-browser-demo-recorder"
                className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-border/60 bg-background/60 px-2 py-1.5 text-[10px]"
              >
                <span className="font-medium text-muted-foreground">
                  {recordingState
                    ? `录制中 (${recordingState.steps?.length ?? 0} 步)`
                    : lastRecordedPrompt
                      ? "已导出演示技能"
                      : "演示教学录制"}
                </span>
                <div className="flex items-center gap-1">
                  {!recordingState ? (
                    <button
                      type="button"
                      data-testid="echo-demo-start-btn"
                      onClick={async () => {
                        const api = (
                          window as unknown as {
                            echo?: {
                              echoBrowser?: {
                                startRecording?: (opts?: { name?: string }) => Promise<{
                                  ok?: boolean;
                                  recording?: { id: string; name: string; steps?: Array<{ index: number; label: string }> };
                                }>;
                              };
                            };
                          }
                        ).echo?.echoBrowser;
                        const res = await api?.startRecording?.({ name: "浏览器演示技能" });
                        if (res?.ok && res.recording) {
                          setRecordingState(res.recording);
                          setLastRecordedPrompt(null);
                        }
                      }}
                      className="rounded-md bg-core/12 px-2 py-0.5 font-semibold text-core hover:bg-core/20"
                    >
                      录制演示
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        data-testid="echo-demo-step-btn"
                        onClick={async () => {
                          const api = (
                            window as unknown as {
                              echo?: {
                                echoBrowser?: {
                                  recordStep?: (step: Record<string, unknown>) => Promise<{ ok?: boolean; stepCount?: number }>;
                                };
                              };
                            }
                          ).echo?.echoBrowser;
                          const activeTab = echoBrowserTabs.find((t) => t.active) || echoBrowserTabs[0];
                          const res = await api?.recordStep?.({
                            type: "visit",
                            label: activeTab?.title || "当前标签页动作",
                            url: activeTab?.url || "",
                            targetId: activeTab?.targetId || "",
                          });
                          if (res?.ok) {
                            setRecordingState((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    steps: Array.from({ length: res.stepCount ?? 1 }, (_, i) => ({
                                      index: i + 1,
                                      label: `步骤 ${i + 1}`,
                                    })),
                                  }
                                : prev,
                            );
                          }
                        }}
                        className="rounded-md border border-border px-1.5 py-0.5 font-medium hover:bg-accent"
                      >
                        记录步骤
                      </button>
                      <button
                        type="button"
                        data-testid="echo-demo-stop-btn"
                        onClick={async () => {
                          const api = (
                            window as unknown as {
                              echo?: {
                                echoBrowser?: {
                                  stopRecording?: () => Promise<{
                                    ok?: boolean;
                                    workflow?: { stepCount?: number; replayPrompt?: string };
                                  }>;
                                };
                              };
                            }
                          ).echo?.echoBrowser;
                          const res = await api?.stopRecording?.();
                          if (res?.ok && res.workflow) {
                            setRecordingState(null);
                            if (res.workflow.replayPrompt) {
                              setLastRecordedPrompt(res.workflow.replayPrompt);
                              void navigator.clipboard?.writeText?.(res.workflow.replayPrompt).catch(() => {});
                            }
                            toast.success(`已保存演示技能（${res.workflow.stepCount ?? 0} 步）`);
                          }
                        }}
                        className="rounded-md bg-primary px-1.5 py-0.5 font-semibold text-primary-foreground"
                      >
                        停止并导出
                      </button>
                    </>
                  )}
                </div>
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
