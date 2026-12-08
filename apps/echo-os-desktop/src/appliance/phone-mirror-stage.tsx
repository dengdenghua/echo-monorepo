import type { PointerEventHandler, RefObject } from "react";
import {
  ArrowLeft,
  Circle,
  ClipboardPaste,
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
import type { LiveAvStats } from "@/appliance/phone-live-av";
import type { useDeviceDirectory } from "./device-directory";
import { PhoneKeyboard } from "./phone-keyboard";
import type { PhoneFrame } from "./phone-mirror-api";
import {
  QUICK_PHONE_APPS,
  mirrorButtonClass,
  mirrorNavigationButtonClass,
  type FrameRatePreset,
} from "./phone-mirror-constants";

type DirectoryDevice = NonNullable<
  ReturnType<typeof useDeviceDirectory>["status"]
>["devices"][number];

export function PhoneMirrorHeader({
  deviceId,
  deviceName,
  selected,
  device,
  devices,
  online,
  running,
  filesOpen,
  totalFiles,
  onSelectDevice,
  onToggleFiles,
  onRelayToAI,
  onRefreshDevices,
  onClose,
}: {
  deviceId?: string;
  deviceName?: string;
  selected: string;
  device?: DirectoryDevice;
  devices: DirectoryDevice[];
  online: boolean;
  running: boolean;
  filesOpen: boolean;
  totalFiles: number;
  onSelectDevice: (id: string) => void;
  onToggleFiles: () => void;
  onRelayToAI: () => void;
  onRefreshDevices: () => void;
  onClose?: () => void;
}) {
  return (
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
          onChange={(event) => onSelectDevice(event.target.value)}
          className="order-last w-full rounded-xl border border-border bg-card p-2 text-xs"
        >
          {!devices.length && (
            <option value={selected}>
              {deviceName || "尚无已配对 Android 手机"}
            </option>
          )}
          {devices.map((item) => (
            <option key={item.id} value={item.id}>
              {[item.brand, item.model].filter(Boolean).join(" ") || item.id} ·{" "}
              {item.online ? "在线" : "离线"} · {item.id}
            </option>
          ))}
        </select>
      )}
      <button
        className={mirrorButtonClass}
        aria-expanded={filesOpen}
        aria-controls="phone-files"
        onClick={onToggleFiles}
      >
        <Files size={14} />
        文件{running ? " · 传输中" : totalFiles ? ` · ${totalFiles}` : ""}
      </button>
      <button
        type="button"
        className={mirrorButtonClass}
        disabled={!selected || !online}
        onClick={onRelayToAI}
      >
        <Sparkles size={14} />
        带入工作台
      </button>
      <button
        className={mirrorButtonClass}
        aria-label="刷新设备"
        onClick={onRefreshDevices}
      >
        <RefreshCw size={14} />
      </button>
      {onClose && (
        <button
          className={mirrorButtonClass}
          aria-label="关闭手机协同"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      )}
    </header>
  );
}

export type SurfacePointerHandlers = {
  onPointerDown: PointerEventHandler<HTMLElement>;
  onPointerCancel: PointerEventHandler<HTMLElement>;
  onPointerUp: PointerEventHandler<HTMLElement>;
};

export function PhoneMirrorStage({
  selected,
  online,
  frame,
  frameRate,
  liveBitrate,
  liveAudioMuted,
  liveStats,
  latency,
  paused,
  controlling,
  isLandscape,
  frameError,
  collabNotice,
  error,
  liveCanvasRef,
  keyboardRef,
  surfacePointerHandlers,
  onSetFrameRate,
  onSetLiveBitrate,
  onToggleAudioMuted,
  onTogglePaused,
  onControl,
  onPasteDesktopClipboard,
  onCastToTV,
  onOpenDeviceLink,
}: {
  selected: string;
  online: boolean;
  frame: PhoneFrame | null;
  frameRate: FrameRatePreset;
  liveBitrate: number;
  liveAudioMuted: boolean;
  liveStats: LiveAvStats;
  latency: number;
  paused: boolean;
  controlling: boolean;
  isLandscape: boolean;
  frameError: string;
  collabNotice: string;
  error: string;
  liveCanvasRef: RefObject<HTMLCanvasElement | null>;
  keyboardRef: RefObject<HTMLTextAreaElement | null>;
  surfacePointerHandlers: SurfacePointerHandlers;
  onSetFrameRate: (preset: FrameRatePreset) => void;
  onSetLiveBitrate: (bitrate: number) => void;
  onToggleAudioMuted: () => void;
  onTogglePaused: () => void;
  onControl: (args: Record<string, unknown>) => Promise<void>;
  onPasteDesktopClipboard: () => Promise<void>;
  onCastToTV: () => Promise<void>;
  onOpenDeviceLink?: () => void;
}) {
  return (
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
                  onClick={() => onSetFrameRate(preset)}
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
                    onClick={() => onSetLiveBitrate(bps)}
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
                onClick={onToggleAudioMuted}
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
        {((frame && frameRate !== "live") || (frameRate === "live" && online)) &&
        !paused ? (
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
                className={`${mirrorButtonClass} mt-4`}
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
            className={mirrorNavigationButtonClass}
            disabled={!frame || paused || controlling}
            onClick={() => void onControl({ action })}
          >
            <Icon size={14} />
            {name}
          </button>
        ))}
        <button
          className={mirrorNavigationButtonClass}
          disabled={!online}
          onClick={onTogglePaused}
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
          {paused ? "继续画面" : "暂停画面"}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          className={mirrorNavigationButtonClass}
          disabled={!frame || paused || controlling}
          onClick={() => void onPasteDesktopClipboard()}
        >
          <ClipboardPaste size={14} />
          粘贴电脑剪贴板
        </button>
        <button
          type="button"
          className={mirrorNavigationButtonClass}
          disabled={!selected || !online}
          onClick={() => void onCastToTV()}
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
              void onControl({ action: "open_app", package: app.pkg })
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
        ref={keyboardRef}
        disabled={!frame || paused || !online}
        onEdit={(command, text) =>
          void onControl(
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
  );
}
