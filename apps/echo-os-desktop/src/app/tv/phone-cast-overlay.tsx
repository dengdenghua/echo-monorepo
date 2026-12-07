import { useEffect, useRef, useState } from "react";
import {
  CornerUpLeft,
  Eye,
  EyeOff,
  Lock,
  Maximize2,
  Minimize2,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useDeviceDirectory } from "@/appliance/device-directory";
import {
  PhoneLiveAvSession,
  type LiveAvStats,
} from "@/appliance/phone-live-av";
import { phoneRequest, type PhoneFrame } from "@/appliance/phone-mirror-api";

const SENSITIVE_APP_PREFIXES = [
  "com.tencent.mm",
  "com.eg.android.AlipayGphone",
  "com.unionpay",
  "com.icbc",
  "com.cmbchina",
  "cmb.pb",
  "com.chinamworld",
  "com.android.mms",
  "com.google.android.apps.messaging",
  "com.onepassword",
  "com.x8bit.bitwarden",
];

function isSensitivePackage(pkg?: string): boolean {
  if (!pkg) return false;
  const lower = pkg.toLowerCase();
  if (
    SENSITIVE_APP_PREFIXES.some((prefix) =>
      lower.startsWith(prefix.toLowerCase()),
    )
  ) {
    return true;
  }
  return (
    lower.includes("bank") ||
    lower.includes("wallet") ||
    lower.includes("pay") ||
    lower.includes("password") ||
    lower.includes("keyguard")
  );
}

type PipCorner = "bottom-right" | "bottom-left" | "top-left" | "top-right";

const PIP_CORNER_CYCLE: PipCorner[] = [
  "bottom-right",
  "bottom-left",
  "top-left",
  "top-right",
];

const PIP_CORNER_CLASS: Record<PipCorner, string> = {
  "bottom-right": "bottom-6 right-6",
  "bottom-left": "bottom-6 left-6",
  "top-left": "top-6 left-6",
  "top-right": "top-6 right-6",
};

export function TVPhoneCastOverlay({
  deviceId,
  deviceName,
  mode,
  remotePrivacyActive = false,
  remotePrivacyApp = "",
  onToggleMode,
  onClose,
}: {
  deviceId: string;
  deviceName: string;
  mode: "pip" | "full";
  remotePrivacyActive?: boolean;
  remotePrivacyApp?: string;
  onToggleMode: () => void;
  onClose: () => void;
}) {
  const [frame, setFrame] = useState<PhoneFrame | null>(null);
  const [liveDims, setLiveDims] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [liveActive, setLiveActive] = useState(
    () => typeof WebSocket !== "undefined",
  );
  const [liveStats, setLiveStats] = useState<LiveAvStats>({
    fps: 0,
    mode: "connecting",
    audioActive: false,
  });
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const [corner, setCorner] = useState<PipCorner>("bottom-right");
  const [manualOverride, setManualOverride] = useState<"on" | "off" | null>(
    null,
  );
  const liveCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveSessionRef = useRef<PhoneLiveAvSession | null>(null);
  const directory = useDeviceDirectory();
  const currentApp =
    directory.status?.devices.find((item) => item.id === deviceId)?.currentApp ||
    "";
  const autoSensitive = remotePrivacyActive || isSensitivePackage(currentApp);
  const privacyShield =
    manualOverride === "on"
      ? true
      : manualOverride === "off"
        ? false
        : autoSensitive;
  const liveReady = liveActive && liveDims !== null;

  useEffect(() => {
    setManualOverride(null);
  }, [remotePrivacyActive, currentApp]);

  const toggleManualPrivacy = () => {
    setManualOverride(privacyShield ? "off" : "on");
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "m" || event.key === "M") {
        setMuted((prev) => !prev);
      }
      if (event.key === "p" || event.key === "P") {
        setManualOverride((prev) => {
          const current =
            prev === "on" ? true : prev === "off" ? false : autoSensitive;
          return current ? "off" : "on";
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, autoSensitive]);

  useEffect(() => {
    setLiveDims(null);
    setLiveActive(typeof WebSocket !== "undefined");
  }, [deviceId]);

  useEffect(() => {
    if (!deviceId || !liveActive || !liveCanvasRef.current) {
      liveSessionRef.current?.close();
      liveSessionRef.current = null;
      return;
    }
    const session = new PhoneLiveAvSession({
      deviceId,
      canvas: liveCanvasRef.current,
      muted,
      onDimensions: (width, height) => {
        setLiveDims({ width, height });
        setError("");
      },
      onStats: setLiveStats,
      onFallback: () => {
        setLiveActive(false);
        setLiveDims(null);
      },
    });
    liveSessionRef.current = session;
    return () => {
      session.close();
      if (liveSessionRef.current === session) {
        liveSessionRef.current = null;
      }
    };
  }, [deviceId, liveActive]);

  useEffect(() => {
    liveSessionRef.current?.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    if (!deviceId || liveReady) return;
    const abort = new AbortController();
    let timer: number;
    const poll = async () => {
      try {
        const next = await phoneRequest<PhoneFrame>(
          deviceId,
          "frame",
          { fast: true },
          abort.signal,
        );
        if (!abort.signal.aborted && next.jpeg) {
          setFrame(next);
          setError("");
        }
      } catch (failure) {
        if (!abort.signal.aborted) {
          setError(
            failure instanceof Error ? failure.message : "等待手机画面连接…",
          );
        }
      }
      if (!abort.signal.aborted) {
        timer = window.setTimeout(() => void poll(), 120);
      }
    };
    void poll();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [deviceId, liveReady]);

  const activeDims = liveReady ? liveDims : frame;
  const isLandscape = !!activeDims && activeDims.width > activeDims.height;
  const cycleCorner = () => {
    const idx = PIP_CORNER_CYCLE.indexOf(corner);
    setCorner(
      PIP_CORNER_CYCLE[(idx + 1) % PIP_CORNER_CYCLE.length] ?? "bottom-right",
    );
  };

  const mediaClass = `${
    mode === "full"
      ? "max-h-[calc(100vh-160px)] max-w-full rounded-xl object-contain"
      : "max-h-[340px] max-w-full rounded-xl object-contain"
  } transition duration-300 ${
    privacyShield ? "scale-105 brightness-50 blur-2xl" : ""
  }`;

  return (
    <aside
      aria-label="电视手机投屏画面"
      data-testid="tv-phone-cast-overlay"
      data-corner={mode === "pip" ? corner : "full"}
      className={
        mode === "full"
          ? "fixed inset-6 z-50 flex flex-col items-center justify-center rounded-3xl border border-white/20 bg-slate-950/92 p-5 text-white shadow-2xl backdrop-blur-2xl transition-all duration-300"
          : `fixed ${PIP_CORNER_CLASS[corner]} z-50 flex ${isLandscape ? "w-[420px]" : "w-[280px]"} flex-col rounded-2xl border border-white/20 bg-slate-950/90 p-3 text-white shadow-2xl backdrop-blur-2xl transition-all duration-300`
      }
    >
      <div className="mb-2 flex w-full items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold">
          <span
            aria-hidden
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400"
          />
          <Smartphone size={14} className="shrink-0 text-sky-400" />
          <span className="truncate">{deviceName || "手机投屏"}</span>
          <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-px text-[10px] font-medium text-emerald-300">
            {liveReady ? `${liveStats.fps || 60}Hz 音画` : "实时投屏"}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-tv-focus
            data-testid="tv-cast-audio-toggle"
            aria-pressed={!muted}
            aria-label={muted ? "开启投屏声音" : "静音投屏声音"}
            onClick={() => setMuted((prev) => !prev)}
            className={`grid size-7 place-items-center rounded-lg text-white transition ${
              muted
                ? "bg-white/10 text-white/60 hover:bg-white/20"
                : "bg-sky-500/75 hover:bg-sky-500"
            }`}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
          <button
            type="button"
            data-tv-focus
            data-testid="tv-cast-privacy-toggle"
            aria-pressed={privacyShield}
            aria-label={privacyShield ? "关闭隐私遮罩" : "开启隐私遮罩"}
            onClick={toggleManualPrivacy}
            className={`grid size-7 place-items-center rounded-lg text-white transition ${
              privacyShield
                ? "bg-amber-500/80 hover:bg-amber-500"
                : "bg-white/10 hover:bg-white/20"
            }`}
          >
            {privacyShield ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
          {mode === "pip" && (
            <button
              type="button"
              data-tv-focus
              aria-label="切换停靠角落"
              onClick={cycleCorner}
              className="grid size-7 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
            >
              <CornerUpLeft size={14} />
            </button>
          )}
          <button
            type="button"
            data-tv-focus
            aria-label={mode === "full" ? "切为画中画" : "全屏投屏"}
            onClick={onToggleMode}
            className="grid size-7 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            {mode === "full" ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            data-tv-focus
            aria-label="关闭手机投屏"
            onClick={onClose}
            className="grid size-7 place-items-center rounded-lg bg-white/10 text-white hover:bg-rose-500/70"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-xl bg-black/60 p-1">
        {liveActive && (
          <canvas
            ref={liveCanvasRef}
            data-testid="tv-cast-live-canvas"
            aria-label="手机 60fps 客厅投屏画面"
            className={`${mediaClass} ${liveReady ? "block" : "hidden"}`}
          />
        )}
        {!liveReady &&
          (frame ? (
            <img
              src={`data:image/jpeg;base64,${frame.jpeg}`}
              alt="手机投屏画面"
              className={mediaClass}
            />
          ) : (
            <div className="px-4 py-10 text-center text-xs text-white/70">
              {error || "正在接入手机实时画面…"}
            </div>
          ))}
        {privacyShield && (
          <div
            data-testid="tv-cast-privacy-shield"
            className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-slate-950/60 p-4 text-center backdrop-blur-md"
          >
            <Lock size={22} className="text-amber-400" />
            <p className="text-xs font-semibold text-white">
              {autoSensitive
                ? `已自动隐藏敏感应用${remotePrivacyApp ? `（${remotePrivacyApp}）` : ""}`
                : "隐私保护已开启"}
            </p>
            <p className="text-[10px] text-white/70">
              消息与支付仅手机可见（按 P 恢复）
            </p>
          </div>
        )}
      </div>

      <p className="mt-2 text-center text-[10px] text-white/55">
        OK 全屏/画中画 · M 静音 · P 隐私遮罩 · Esc/返回 关闭投屏
      </p>
    </aside>
  );
}
