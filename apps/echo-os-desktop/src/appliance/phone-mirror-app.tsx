import { useCallback, useEffect, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { RELAY_CONTEXT_TO_WORKBENCH_EVENT } from "@/appliance/agent-workspace";
import {
  PhoneLiveAvSession,
  type LiveAvStats,
} from "@/appliance/phone-live-av";
import { pushCrossDeviceClipboard } from "@/appliance/super-device-clipboard";
import { dispatchTVCommand } from "@/core/tv/tv-os";
import { refreshDeviceDirectory, useDeviceDirectory } from "./device-directory";
import { enqueuePhoneTransfer, usePhoneTransfers } from "./phone-transfers";
import { RemoteDesktopHost } from "./remote-desktop-host";
import {
  phoneRequest,
  type ExchangeFile,
  type PhoneFrame,
} from "./phone-mirror-api";
import {
  FRAME_INTERVAL_MS,
  type FrameRatePreset,
} from "./phone-mirror-constants";
import { PhoneFilesDrawer } from "./phone-files-drawer";
import {
  PhoneMirrorHeader,
  PhoneMirrorStage,
  type SurfacePointerHandlers,
} from "./phone-mirror-stage";

type Props = {
  deviceId?: string;
  deviceName?: string;
  onOpenWorkbench?: (route: string, options?: { title?: string }) => void;
  onRelayToWorkbench?: (payload: { prompt: string; title?: string }) => void;
  onOpenDeviceLink?: () => void;
  onClose?: () => void;
};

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
  const [liveDims, setLiveDims] = useState<{
    width: number;
    height: number;
  } | null>(null);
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
  const activeSurfaceDims = frameRate === "live" ? (liveDims ?? frame) : frame;
  const isLandscape =
    !!activeSurfaceDims && activeSurfaceDims.width > activeSurfaceDims.height;
  const running = transfers.some(
    (job) =>
      job.deviceId === selected && ["running", "queued"].includes(job.state),
  );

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

  const surfacePointerHandlers: SurfacePointerHandlers = {
    onPointerDown: (event) => {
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
    onPointerUp: (event) => {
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
      <PhoneMirrorHeader
        deviceId={deviceId}
        deviceName={deviceName}
        selected={selected}
        device={device}
        devices={devices}
        online={online}
        running={running}
        filesOpen={filesOpen}
        totalFiles={totalFiles}
        onSelectDevice={setSelected}
        onToggleFiles={() => setFilesOpen(!filesOpen)}
        onRelayToAI={handleRelayToAI}
        onRefreshDevices={() => void refreshDeviceDirectory()}
        onClose={onClose}
      />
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
        <PhoneMirrorStage
          selected={selected}
          online={online}
          frame={frame}
          frameRate={frameRate}
          liveBitrate={liveBitrate}
          liveAudioMuted={liveAudioMuted}
          liveStats={liveStats}
          latency={latency}
          paused={paused}
          controlling={controlling}
          isLandscape={isLandscape}
          frameError={frameError}
          collabNotice={collabNotice}
          error={error}
          liveCanvasRef={liveCanvasRef}
          keyboardRef={keyboard}
          surfacePointerHandlers={surfacePointerHandlers}
          onSetFrameRate={setFrameRate}
          onSetLiveBitrate={setLiveBitrate}
          onToggleAudioMuted={() => setLiveAudioMuted((prev) => !prev)}
          onTogglePaused={() => {
            controlQueue.current = [];
            setPaused(!paused);
          }}
          onControl={control}
          onPasteDesktopClipboard={handlePasteDesktopClipboard}
          onCastToTV={handleCastToTV}
          onOpenDeviceLink={onOpenDeviceLink}
        />
        {filesOpen && (
          <PhoneFilesDrawer
            deviceId={selected}
            online={online}
            files={files}
            totalFiles={totalFiles}
            fileError={fileError}
            onClose={() => setFilesOpen(false)}
            onStartTransfer={startTransfer}
            onRefreshFiles={refreshFiles}
          />
        )}
      </div>
      <RemoteDesktopHost deviceId={selected} online={online} />
    </div>
  );
}
