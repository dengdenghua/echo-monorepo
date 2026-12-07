import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  Circle,
  ClipboardPaste,
  FileUp,
  Files,
  MonitorSmartphone,
  Pause,
  Play,
  RefreshCw,
  Smartphone,
  Sparkles,
  Square,
  Tv,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { RELAY_CONTEXT_TO_WORKBENCH_EVENT } from "@/appliance/agent-workspace";
import {
  PhoneLiveAvSession,
  type LiveAvStats,
} from "@/appliance/phone-live-av";
import { pushCrossDeviceClipboard } from "@/appliance/super-device-clipboard";
import { dispatchTVCommand } from "@/core/tv/tv-os";
import { refreshDeviceDirectory, useDeviceDirectory } from "./device-directory";
import { enqueuePhoneTransfer, usePhoneTransfers } from "./phone-transfers";
import { PhoneTransferList } from "./phone-transfer-list";
import { RemoteDesktopHost } from "./remote-desktop-host";
import { PhoneKeyboard } from "./phone-keyboard";
import {
  phoneRequest,
  type ExchangeFile,
  type PhoneFrame,
} from "./phone-mirror-api";

type Props = {
  deviceId?: string;
  deviceName?: string;
  onOpenWorkbench?: (route: string, options?: { title?: string }) => void;
  onRelayToWorkbench?: (payload: { prompt: string; title?: string }) => void;
  onOpenDeviceLink?: () => void;
  onClose?: () => void;
};
type FrameRatePreset = "live" | "ultra" | "smooth" | "balanced" | "eco";
const FRAME_INTERVAL_MS: Record<FrameRatePreset, number> = {
  live: 75,
  ultra: 75,
  smooth: 120,
  balanced: 260,
  eco: 450,
};
const QUICK_PHONE_APPS = [
  { label: "微信", pkg: "com.tencent.mm" },
  { label: "钉钉", pkg: "com.alibaba.android.rimet" },
  { label: "飞书", pkg: "com.ss.android.lark" },
  { label: "小红书", pkg: "com.xingin.xhs" },
  { label: "B站", pkg: "tv.danmaku.bili" },
] as const;
const button =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-medium text-foreground transition hover:bg-background disabled:cursor-not-allowed disabled:opacity-40";
const navigationButton = `${button.replace("gap-2", "gap-1").replace("px-3", "px-2")} whitespace-nowrap`;
const sizeLabel = (size: number) =>
  size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KiB`
      : `${(size / 1024 / 1024).toFixed(1)} MiB`;

export function PhoneMirrorApp({
  deviceId,
  deviceName,
  onRelayToWorkbench,
  onOpenDeviceLink,
  onClose,
}: Props) {
  const directory = useDeviceDirectory();
  const devices =
    directory.status?.devices.filter((item) => item.platform === "android") ||
    [];
  const deviceError = directory.error;
  const transfers = usePhoneTransfers();
  const [selected, setSelected] = useState(deviceId || "");
  const [frameError, setFrameError] = useState("");
  const [error, setError] = useState("");
  const [collabNotice, setCollabNotice] = useState("");
  const [frameRate, setFrameRate] = useState<FrameRatePreset>("balanced");
  const frameRateRef = useRef<FrameRatePreset>(frameRate);
  frameRateRef.current = frameRate;
  const frameIntervalRef = useRef(FRAME_INTERVAL_MS.balanced);
  frameIntervalRef.current = FRAME_INTERVAL_MS[frameRate];
  const triggerImmediateFrameRef = useRef<(() => void) | null>(null);
  const [frame, setFrame] = useState<PhoneFrame | null>(null);
  const [liveDims, setLiveDims] = useState<{ width: number; height: number } | null>(null);
  const [liveStats, setLiveStats] = useState<LiveAvStats>({
    fps: 0,
    mode: "connecting",
    audioActive: false,
  });
  const [liveAudioMuted, setLiveAudioMuted] = useState(false);
  const [liveBitrate, setLiveBitrate] = useState<number>(2_400_000);
  const liveCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveSessionRef = useRef<PhoneLiveAvSession | null>(null);
  const [paused, setPaused] = useState(false);
  const [latency, setLatency] = useState(0);
  const [filesOpen, setFilesOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const keyboard = useRef<HTMLTextAreaElement>(null);
  const controlQueue = useRef<
    {
      args: Record<string, unknown>;
      target: string;
      version: number;
      aspect: number;
    }[]
  >([]);
  const [controlling, setControlling] = useState(false);
  const [files, setFiles] = useState<ExchangeFile[]>([]);
  const [totalFiles, setTotalFiles] = useState(0);
  const [fileError, setFileError] = useState("");
  const generation = useRef(0);
  const activeDevice = useRef(selected);
  activeDevice.current = selected;
  const pointer = useRef<{ x: number; y: number; at: number } | null>(null);
  const busyControl = useRef(false);
  const fileRequest = useRef(false);
  const device = devices.find((item) => item.id === selected);
  const online = !!device?.online;
  const activeSurfaceDims = frameRate === "live" ? liveDims ?? frame : frame;
  const isLandscape =
    !!activeSurfaceDims && activeSurfaceDims.width > activeSurfaceDims.height;
  const running = transfers.some(
    (job) =>
      job.deviceId === selected && ["running", "queued"].includes(job.state),
  );

  const refreshDevices = refreshDeviceDirectory;
  useEffect(() => {
    if (!selected && directory.status)
      setSelected(
        deviceId ||
          directory.status.devices.find(
            (item) => item.platform === "android" && item.online,
          )?.id ||
          "",
      );
  }, [selected, deviceId, directory.status]);

  useEffect(() => {
    const version = ++generation.current;
    setFrame(null);
    setLiveDims(null);
    setFiles([]);
    setTotalFiles(0);
    setError("");
    setPaused(false);
    setFrameError("");
    controlQueue.current = [];
    return () => {
      generation.current = version + 1;
      controlQueue.current = [];
    };
  }, [selected]);

  const isLiveMode = frameRate === "live";

  useEffect(() => {
    if (!isLiveMode || !selected || !online || paused || !liveCanvasRef.current) {
      liveSessionRef.current?.close();
      liveSessionRef.current = null;
      return;
    }
    setFrameError("");
    setLiveStats({ fps: 0, mode: "connecting", audioActive: false });
    const session = new PhoneLiveAvSession({
      deviceId: selected,
      canvas: liveCanvasRef.current,
      muted: liveAudioMuted,
      bitrate: liveBitrate,
      onDimensions: (width, height) => setLiveDims({ width, height }),
      onStats: setLiveStats,
      onFallback: (reason) => {
        setCollabNotice(reason);
        setFrameRate("ultra");
      },
    });
    liveSessionRef.current = session;
    return () => {
      session.close();
      if (liveSessionRef.current === session) {
        liveSessionRef.current = null;
      }
    };
  }, [isLiveMode, selected, online, paused]);

  useEffect(() => {
    liveSessionRef.current?.setMuted(liveAudioMuted);
  }, [liveAudioMuted]);

  useEffect(() => {
    liveSessionRef.current?.setBitrate(liveBitrate);
  }, [liveBitrate]);

  useEffect(() => {
    setFrame(null);
    if (isLiveMode || !selected || !online || paused) return;
    setFrameError("");
    const abort = new AbortController();
    let timer: number;
    let inFlight = false;
    let failures = 0;
    const next = async () => {
      if (inFlight || abort.signal.aborted) return;
      inFlight = true;
      const start = performance.now();
      let wait = frameIntervalRef.current;
      try {
        const preset = frameRateRef.current;
        const frameArgs =
          preset === "ultra"
            ? { fast: true, quality: 55 }
            : preset === "smooth"
              ? { fast: true, quality: 48 }
              : {};
        const result = await phoneRequest<PhoneFrame>(
          selected,
          "frame",
          frameArgs,
          abort.signal,
        );
        if (!result.jpeg || result.width <= 0 || result.height <= 0)
          throw new Error("手机未返回有效画面");
        if (!abort.signal.aborted) {
          failures = 0;
          setFrame(result);
          setFrameError("");
          setLatency(Math.round(performance.now() - start));
        }
      } catch (failure) {
        if (!abort.signal.aborted) {
          setFrame(null);
          setFrameError((failure as Error).message);
          failures += 1;
          if (failures >= 3) setPaused(true);
        }
        wait = 2500;
      } finally {
        inFlight = false;
      }
      if (!abort.signal.aborted)
        timer = window.setTimeout(() => void next(), wait);
    };
    triggerImmediateFrameRef.current = () => {
      if (abort.signal.aborted || inFlight) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void next(), 80);
    };
    void next();
    return () => {
      triggerImmediateFrameRef.current = null;
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [isLiveMode, selected, online, paused]);

  const refreshFiles = useCallback(
    async (offset = 0) => {
      if (!selected || !online || fileRequest.current) return;
      const target = selected;
      const version = generation.current;
      fileRequest.current = true;
      try {
        const result = await phoneRequest<{
          files: ExchangeFile[];
          total: number;
        }>(target, "files", { operation: "list", offset });
        if (!Array.isArray(result.files)) throw new Error("手机未返回文件列表");
        if (activeDevice.current !== target || generation.current !== version)
          return;
        setFiles((previous) =>
          offset ? [...previous, ...result.files] : result.files,
        );
        setTotalFiles(result.total);
        setFileError("");
      } catch (failure) {
        if (activeDevice.current === target && generation.current === version)
          setFileError((failure as Error).message);
      } finally {
        fileRequest.current = false;
      }
    },
    [selected, online],
  );
  useEffect(() => {
    void refreshFiles();
  }, [refreshFiles]);
  useEffect(() => {
    // Serial requests; keep a paginated list stable while browsing older entries.
    const timer = window.setInterval(() => {
      if (!document.hidden && files.length <= 50 && !running)
        void refreshFiles();
    }, 4000);
    const surfacePointerHandlers = {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || controlling) return;
      event.preventDefault();
      keyboard.current?.focus({ preventScroll: true });
      const rect = event.currentTarget.getBoundingClientRect();
      pointer.current = {
        x: Math.max(
          0,
          Math.min(1, (event.clientX - rect.left) / rect.width),
        ),
        y: Math.max(
          0,
          Math.min(1, (event.clientY - rect.top) / rect.height),
        ),
        at: performance.now(),
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerCancel: () => {
      pointer.current = null;
    },
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
      const start = pointer.current;
      pointer.current = null;
      if (!start) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const x = Math.max(
        0,
        Math.min(1, (event.clientX - rect.left) / rect.width),
      );
      const y = Math.max(
        0,
        Math.min(1, (event.clientY - rect.top) / rect.height),
      );
      const duration = Math.round(performance.now() - start.at);
      void control(
        Math.hypot(x - start.x, y - start.y) > 0.015
          ? {
              action: "swipe",
              x: start.x,
              y: start.y,
              end_x: x,
              end_y: y,
              duration,
            }
          : { action: "tap", x, y, duration },
      );
    },
  };

  return () => window.clearInterval(timer);
  }, [refreshFiles, files.length, running]);

  const control = async (args: Record<string, unknown>) => {
    if (!activeSurfaceDims || !online || paused) return;
    if (
      controlQueue.current.length >= 128 ||
      (typeof args.text === "string" && args.text.length > 8000)
    ) {
      setError("输入过快或文字过长，请等手机处理后再试");
      return;
    }
    const tail = controlQueue.current.at(-1);
    if (
      args.action === "edit" &&
      args.command === "insert" &&
      tail?.target === selected &&
      tail.version === generation.current &&
      tail.args.action === "edit" &&
      tail.args.command === "insert" &&
      typeof args.text === "string" &&
      typeof tail.args.text === "string" &&
      tail.args.text.length + args.text.length <= 8000
    ) {
      tail.args.text += args.text;
    } else {
      controlQueue.current.push({
        args,
        target: selected,
        version: generation.current,
        aspect: activeSurfaceDims.width / activeSurfaceDims.height,
      });
    }
    if (busyControl.current) return;
    busyControl.current = true;
    setControlling(true);
    setError("");
    try {
      while (controlQueue.current.length) {
        const item = controlQueue.current.shift()!;
        if (
          item.version !== generation.current ||
          item.target !== activeDevice.current
        )
          continue;
        try {
          const result = await phoneRequest<{ applied: boolean }>(
            item.target,
            "control",
            { ...item.args, aspect: item.aspect },
          );
          if (result.applied !== true) throw new Error("手机未确认操作");
          triggerImmediateFrameRef.current?.();
        } catch (failure) {
          if (item.version === generation.current) {
            controlQueue.current = [];
            setError(
              `${(failure as Error).message}。后续输入已停止，请确认手机内容后继续。`,
            );
          }
        }
      }
    } finally {
      busyControl.current = false;
      setControlling(false);
    }
  };

  const resolvedDeviceName =
    (device
      ? [device.brand, device.model].filter(Boolean).join(" ") || device.id
      : deviceName || selected) || "手机";

  const handleRelayToAI = () => {
    const prompt = [
      `我正在电脑上协同操作手机「${resolvedDeviceName}」${frame ? `（分辨率 ${frame.width}×${frame.height}）` : ""}。`,
      files.length > 0
        ? `收发目录中有 ${files.length} 个最近文件（如：${files.slice(0, 3).map((f) => f.name).join("、")}）。`
        : "",
      "请结合手机当前上下文，协助我梳理下一步处理建议或继续跨端任务。",
    ]
      .filter(Boolean)
      .join("\n");
    const payload = {
      title: `手机协同 · ${resolvedDeviceName}`,
      prompt,
    };
    if (onRelayToWorkbench) {
      onRelayToWorkbench(payload);
    } else if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(RELAY_CONTEXT_TO_WORKBENCH_EVENT, { detail: payload }),
      );
    }
    setCollabNotice("已将手机上下文带入 AI 工作台");
  };

  const handlePasteDesktopClipboard = async () => {
    if (!activeSurfaceDims || !online || paused) return;
    try {
      const text = navigator.clipboard?.readText
        ? (await navigator.clipboard.readText()).trim()
        : "";
      if (!text) {
        setCollabNotice("电脑剪贴板为空或浏览器未授权读取");
        return;
      }
      await control({ action: "edit", command: "insert", text });
      void pushCrossDeviceClipboard(text, "ECHO OS", "desktop").catch(() => {});
      setCollabNotice("已将电脑剪贴板粘贴至手机");
    } catch {
      setCollabNotice("无法读取系统剪贴板，请直接用键盘 Ctrl+V 粘贴");
    }
  };

  const handleCastToTV = async () => {
    if (!selected || !online) return;
    try {
      await dispatchTVCommand("cast.phone_mirror", {
        deviceId: selected,
        deviceName: resolvedDeviceName,
        mode: "pip",
      });
      setCollabNotice("已投送至客厅电视画中画");
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "投送到客厅电视失败",
      );
    }
  };

  const startTransfer = (file: File | ExchangeFile, upload: boolean) => {
    if (!selected || !online) {
      setError("手机离线，请连接后再传文件");
      return;
    }
    try {
      enqueuePhoneTransfer(selected, file, upload);
      setFilesOpen(true);
      setError("");
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const surfacePointerHandlers = {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || controlling) return;
      event.preventDefault();
      keyboard.current?.focus({ preventScroll: true });
      const rect = event.currentTarget.getBoundingClientRect();
      pointer.current = {
        x: Math.max(
          0,
          Math.min(1, (event.clientX - rect.left) / rect.width),
        ),
        y: Math.max(
          0,
          Math.min(1, (event.clientY - rect.top) / rect.height),
        ),
        at: performance.now(),
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerCancel: () => {
      pointer.current = null;
    },
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
      const start = pointer.current;
      pointer.current = null;
      if (!start) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const x = Math.max(
        0,
        Math.min(1, (event.clientX - rect.left) / rect.width),
      );
      const y = Math.max(
        0,
        Math.min(1, (event.clientY - rect.top) / rect.height),
      );
      const duration = Math.round(performance.now() - start.at);
      void control(
        Math.hypot(x - start.x, y - start.y) > 0.015
          ? {
              action: "swipe",
              x: start.x,
              y: start.y,
              end_x: x,
              end_y: y,
              duration,
            }
          : { action: "tap", x, y, duration },
      );
    },
  };

  return (
    <div
      data-testid="phone-mirror-container"
      style={{ containerType: "size" }}
      className="flex h-full min-h-0 flex-col bg-[#f5f7fb] text-foreground"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const dropped = event.dataTransfer.files;
        for (const file of dropped) startTransfer(file, true);
      }}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-card/90 px-3 py-2">
        <span className="rounded-2xl bg-primary p-2.5 text-primary-foreground">
          <MonitorSmartphone size={20} />
        </span>
        <div className="min-w-[120px] flex-1">
          <h1 className="text-sm font-semibold">
            手机协同
            {selected && (
              <span
                className="ml-2 font-mono text-[10px] font-normal text-muted-foreground"
                title={selected}
              >
                {selected.slice(-6)}
              </span>
            )}
          </h1>
          <p
            className="mt-0.5 max-w-48 truncate text-xs text-muted-foreground"
            title={selected}
          >
            {device
              ? [device.brand, device.model].filter(Boolean).join(" ") ||
                device.id
              : "连接你的手机"}
          </p>
        </div>
        {!deviceId && (
          <select
            aria-label="选择手机"
            value={selected}
            disabled={running || !!deviceId}
            onChange={(event) => setSelected(event.target.value)}
            className="order-last w-full rounded-xl border border-border bg-card p-2 text-xs"
          >
            {!devices.length && (
              <option value={selected}>
                {deviceName || "尚无已配对 Android 手机"}
              </option>
            )}
            {devices.map((item) => (
              <option key={item.id} value={item.id}>
                {[item.brand, item.model].filter(Boolean).join(" ") || item.id}{" "}
                · {item.online ? "在线" : "离线"} · {item.id}
              </option>
            ))}
          </select>
        )}
        <button
          className={button}
          aria-expanded={filesOpen}
          aria-controls="phone-files"
          onClick={() => setFilesOpen(!filesOpen)}
        >
          <Files size={14} />
          文件{running ? " · 传输中" : totalFiles ? ` · ${totalFiles}` : ""}
        </button>
        <button
          type="button"
          className={button}
          disabled={!selected || !online}
          onClick={handleRelayToAI}
        >
          <Sparkles size={14} />
          带入工作台
        </button>
        <button
          className={button}
          aria-label="刷新设备"
          onClick={() => void refreshDevices()}
        >
          <RefreshCw size={14} />
        </button>
        {onClose && (
          <button
            className={button}
            aria-label="关闭手机协同"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        )}
      </header>
      {deviceError && (
        <p
          role="alert"
          className="bg-warning/10 px-5 py-2 text-xs text-warning"
        >
          {deviceError}
        </p>
      )}
      {dragging && (
        <div className="bg-core/10 px-4 py-2 text-center text-xs text-core">
          松开发送到此手机的 Echo 文件收发目录
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {dragging && online && (
          <div
            data-testid="phone-drop-overlay"
            className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-primary bg-background/85 backdrop-blur-md"
          >
            <FileUp size={30} className="text-primary" />
            <p className="text-sm font-semibold text-foreground">
              松手即传到手机
            </p>
            <p className="text-xs text-muted-foreground">
              文件将自动送达手机 Echo 收发目录
            </p>
          </div>
        )}
        <section className="flex min-w-0 flex-1 flex-col items-center gap-2 overflow-auto p-3">
          <div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-2">
              <i
                className={`size-2 rounded-full ${online ? "bg-core" : "bg-muted-foreground/50"}`}
              />
              {online ? "设备在线" : "等待设备连接"}
            </span>
            <div className="flex items-center gap-2">
              {(frame || frameRate === "live" || online) && (
                <div
                  role="group"
                  aria-label="画面刷新档位"
                  className="inline-flex items-center rounded-lg border border-border bg-card p-0.5 text-[11px]"
                >
                  {(
                    [
                      ["live", "60Hz 音画"],
                      ["ultra", "极速"],
                      ["smooth", "流畅"],
                      ["balanced", "均衡"],
                      ["eco", "省电"],
                    ] as const
                  ).map(([preset, label]) => (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={frameRate === preset}
                      onClick={() => setFrameRate(preset)}
                      className={`rounded-md px-1.5 py-0.5 transition ${
                        frameRate === preset
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {frameRate === "live" && (
                <>
                  <div
                    role="group"
                    aria-label="实时码率档位"
                    className="inline-flex items-center rounded-lg border border-border bg-card p-0.5 text-[11px]"
                  >
                    {(
                      [
                        [1_200_000, "省流"],
                        [2_400_000, "高清"],
                        [4_000_000, "原画"],
                      ] as const
                    ).map(([bps, label]) => (
                      <button
                        key={bps}
                        type="button"
                        aria-pressed={liveBitrate === bps}
                        onClick={() => setLiveBitrate(bps)}
                        className={`rounded-md px-1.5 py-0.5 transition ${
                          liveBitrate === bps
                            ? "bg-sky-500 text-white"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-label={liveAudioMuted ? "开启手机音频" : "静音手机音频"}
                    onClick={() => setLiveAudioMuted((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2 py-0.5 text-[11px] text-foreground hover:bg-muted"
                  >
                    {liveAudioMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    <span>{liveAudioMuted ? "已静音" : "声音开"}</span>
                  </button>
                </>
              )}
              <span>
                {frameRate === "live"
                  ? `${liveStats.fps} fps · ${liveStats.mode === "h264" ? "H.264" : liveStats.mode === "jpeg" ? "Live" : "连接中"}`
                  : frame
                    ? `画面请求 ${latency} ms`
                    : ""}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 flex-1 items-center justify-center">
            {((frame && frameRate !== "live") || (frameRate === "live" && online)) && !paused ? (
              <div
                data-testid="phone-chassis"
                data-orientation={isLandscape ? "landscape" : "portrait"}
                className="inline-flex flex-col items-center rounded-[30px] border border-white/15 bg-zinc-950 p-2.5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)] ring-1 ring-black/40 transition-all duration-300"
              >
                {!isLandscape && (
                  <div
                    aria-hidden
                    className="mb-1.5 h-1.5 w-14 rounded-full bg-white/15"
                  />
                )}
                {frameRate === "live" ? (
                  <canvas
                    ref={liveCanvasRef}
                    data-testid="phone-live-canvas"
                    aria-label="手机 60fps 实时音画流"
                    style={{
                      maxHeight: "max(180px, calc(100cqh - 220px))",
                    }}
                    className="max-w-full touch-none select-none rounded-[20px] bg-scrim"
                    {...surfacePointerHandlers}
                  />
                ) : (
                  <img
                    alt="手机实时画面"
                    draggable={false}
                    src={`data:image/jpeg;base64,${frame!.jpeg}`}
                    style={{
                      maxHeight: "max(180px, calc(100cqh - 220px))",
                    }}
                    className="max-w-full touch-none select-none rounded-[20px] bg-scrim"
                    {...surfacePointerHandlers}
                  />
                )}
                {!isLandscape && (
                  <div
                    aria-hidden
                    className="mt-1.5 h-1 w-20 rounded-full bg-white/25"
                  />
                )}
              </div>
            ) : (
              <div className="max-w-sm rounded-3xl border border-dashed border-border bg-card/60 px-8 py-14 text-center">
                <Smartphone
                  className="mx-auto mb-4 text-muted-foreground"
                  size={36}
                />
                <p className="text-sm font-medium">
                  {frameError
                    ? "暂时无法显示画面"
                    : paused
                      ? "画面已暂停"
                      : !selected
                        ? "先在设备连接中配对手机"
                        : !online
                          ? "手机当前离线"
                          : frameError
                            ? "暂时无法显示画面"
                            : "正在获取手机画面…"}
                </p>
                <p className="mt-3 text-xs leading-6 text-muted-foreground">
                  {frameError ||
                    "真机、Android 模拟器和云手机使用同一入口。连接后，在手机授权屏幕采集与无障碍操作。"}
                </p>
                {onOpenDeviceLink && !online && (
                  <button
                    type="button"
                    className={`${button} mt-4`}
                    onClick={onOpenDeviceLink}
                  >
                    去设备互联扫码配对
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="flex gap-2">
            {(
              [
                { action: "back", name: "返回", icon: ArrowLeft },
                { action: "home", name: "主页", icon: Circle },
                { action: "recents", name: "最近任务", icon: Square },
              ] as const
            ).map(({ action, name, icon: Icon }) => (
              <button
                key={action}
                className={navigationButton}
                disabled={!frame || paused || controlling}
                onClick={() => void control({ action })}
              >
                <Icon size={14} />
                {name}
              </button>
            ))}
            <button
              className={navigationButton}
              disabled={!online}
              onClick={() => {
                controlQueue.current = [];
                setPaused(!paused);
              }}
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
              {paused ? "继续画面" : "暂停画面"}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              className={navigationButton}
              disabled={!frame || paused || controlling}
              onClick={() => void handlePasteDesktopClipboard()}
            >
              <ClipboardPaste size={14} />
              粘贴电脑剪贴板
            </button>
            <button
              type="button"
              className={navigationButton}
              disabled={!selected || !online}
              onClick={() => void handleCastToTV()}
            >
              <Tv size={14} />
              投到电视画中画
            </button>
          </div>
          <div
            data-testid="phone-app-launcher"
            className="flex flex-wrap items-center justify-center gap-1"
          >
            <span className="mr-1 text-[10px] text-muted-foreground">
              应用直达
            </span>
            {QUICK_PHONE_APPS.map((app) => (
              <button
                key={app.pkg}
                type="button"
                disabled={!frame || paused || controlling}
                onClick={() =>
                  void control({ action: "open_app", package: app.pkg })
                }
                className="rounded-lg border border-border/70 bg-card/80 px-2 py-0.5 text-[10px] font-medium text-foreground transition hover:bg-primary/10 hover:text-primary disabled:opacity-40 cursor-pointer"
              >
                {app.label}
              </button>
            ))}
          </div>
          {collabNotice && (
            <p role="status" className="text-xs text-core">
              {collabNotice}
            </p>
          )}
          <PhoneKeyboard
            key={selected}
            ref={keyboard}
            disabled={!frame || paused || !online}
            onEdit={(command, text) =>
              void control(
                command === "back"
                  ? { action: "back" }
                  : {
                      action: "edit",
                      command,
                      ...(text !== undefined ? { text } : {}),
                    },
              )
            }
          />
          {error && (
            <p role="alert" className="text-xs text-breach">
              {error}
            </p>
          )}
          <p className="text-[12px] text-muted-foreground">
            点击操作 · 拖动画面滑动 · 画面随手机方向变化
          </p>
        </section>
        {filesOpen && (
          <aside
            id="phone-files"
            aria-label="文件收发"
            className="absolute inset-y-0 right-0 z-10 w-80 max-w-full overflow-auto border-l border-border bg-card p-4 shadow-xl"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Files size={17} />
              <span className="flex-1">文件收发</span>
              <button
                className={button}
                aria-label="收起文件"
                onClick={() => setFilesOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <p className="mt-2 text-xs leading-6 text-muted-foreground">
              拖入文件发送到手机的 Echo 收发目录。手机上选择文件 → 分享 → Echo
              文件收发，电脑会自动更新列表。
            </p>
            <label
              className={`mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed border-core/30 bg-core/10 p-5 text-xs text-core ${!online ? "opacity-40" : "hover:bg-core/10"}`}
            >
              <FileUp size={24} />
              <span>选择文件或拖到这里</span>
              <span className="text-[12px] text-muted-foreground">
                单文件最大 100 MiB · 校验后完成
              </span>
              <input
                aria-label="发送文件到手机"
                type="file"
                multiple
                className="sr-only"
                disabled={!online}
                onChange={(event) => {
                  for (const file of Array.from(event.target.files || []))
                    startTransfer(file, true);
                  event.target.value = "";
                }}
              />
            </label>
            <PhoneTransferList deviceId={selected} />
            <div className="mb-3 mt-6 flex items-center justify-between">
              <span className="text-xs font-medium">
                手机收发目录 · {totalFiles} 个文件
              </span>
              <button
                className={button}
                disabled={!online}
                aria-label="刷新手机文件"
                onClick={() => void refreshFiles()}
              >
                <RefreshCw size={13} />
              </button>
            </div>
            {fileError && (
              <p role="alert" className="mb-3 text-xs text-breach">
                {fileError}
              </p>
            )}
            {!files.length && (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {online ? "目录暂无文件" : "设备连接后显示文件"}
              </p>
            )}
            {files.map((file) => (
              <div
                key={file.name}
                className="flex items-center gap-2 border-b border-border py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs" title={file.name}>
                    {file.name}
                  </p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    {sizeLabel(file.size)}
                  </p>
                </div>
                <button
                  className={button}
                  aria-label={`下载 ${file.name}`}
                  disabled={!online}
                  onClick={() => void startTransfer(file, false)}
                >
                  <ArrowDownToLine size={14} />
                </button>
              </div>
            ))}
            {files.length < totalFiles && (
              <button
                className={`${button} mt-3`}
                onClick={() => void refreshFiles(files.length)}
              >
                加载更多
              </button>
            )}
          </aside>
        )}
      </div>
      <RemoteDesktopHost deviceId={selected} online={online} />
    </div>
  );
}
