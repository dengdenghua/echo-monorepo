import { useEffect, useState, type CSSProperties } from "react";
import {
  AudioLinesIcon,
  BellIcon,
  BluetoothIcon,
  CheckIcon,
  ChevronRightIcon,
  CommandIcon,
  LayersIcon,
  GlobeIcon,
  LaptopIcon,
  MoonIcon,
  SettingsIcon,
  SpeakerIcon,
  SunIcon,
  Volume2Icon,
  VolumeXIcon,
  WifiIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";

interface AudioSinkItem {
  id: number;
  name: string;
  status?: string;
  isDefault?: boolean;
}

import { OPEN_SKYDIVE_MINI_EVENT } from "@/components/workspace/realtime/skydive-mini-pill";
import type { DesktopTheme } from "@/appliance/intent/intent-surface-helpers";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { MacBatteryIcon } from "./mac-battery-icon";
import { cn } from "@/lib/utils";
import type { NativeNotification, SystemControlState } from "@/types/electron";
import { useEscapeToClose } from "./mac-shell-types";

export function MacControlCenter({
  open,
  onClose,
  onOpenSettings,
  onOpenLiquidGlass,
  onOpenSuperDevice,
  focusMode,
  onToggleFocusMode,
  desktopTheme,
  onSelectDesktopTheme,
  systemControls,
  onSetWifiEnabled,
  onSetBluetoothEnabled,
  onSetAudioVolume,
  onToggleAudioMute,
  audioSinks: propAudioSinks,
  onSelectAudioSink,
  onSetDisplayBrightness,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenLiquidGlass?: () => void;
  onOpenSuperDevice?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  desktopTheme?: DesktopTheme;
  onSelectDesktopTheme?: (theme: DesktopTheme) => void;
  systemControls?: SystemControlState | null;
  onSetWifiEnabled?: (enabled: boolean) => Promise<unknown> | unknown;
  onSetBluetoothEnabled?: (enabled: boolean) => Promise<unknown> | unknown;
  onSetAudioVolume?: (percentage: number) => Promise<unknown> | unknown;
  onToggleAudioMute?: (muted: boolean) => Promise<unknown> | unknown;
  audioSinks?: AudioSinkItem[];
  onSelectAudioSink?: (sinkId: number) => Promise<unknown> | unknown;
  onSetDisplayBrightness?: (percentage: number) => Promise<unknown> | unknown;
}) {
  const [previewWifi, setPreviewWifi] = useState(true);
  useEscapeToClose(open, onClose);
  const [previewBluetooth, setPreviewBluetooth] = useState(true);
  const [localFocus, setLocalFocus] = useState(false);
  const focus = typeof focusMode === "boolean" ? focusMode : localFocus;
  const [brightness, setBrightness] = useState(78);
  const [volume, setVolume] = useState(42);
  const [muted, setMuted] = useState(false);
  const [busyControl, setBusyControl] = useState<"wifi" | "bluetooth" | null>(
    null,
  );
  const [echoBrowserStatus, setEchoBrowserStatus] = useState<{
    available?: boolean;
    running?: boolean;
  } | null>(null);
  const [togglingBrowser, setTogglingBrowser] = useState(false);
  const [sinks, setSinks] = useState<AudioSinkItem[]>(propAudioSinks ?? []);
  const [sinksOpen, setSinksOpen] = useState(false);
  const [kvmState, setKvmState] = useState<{
    serverRunning?: boolean;
    serverPort?: number | null;
  } | null>(null);

  useEffect(() => {
    if (Array.isArray(propAudioSinks)) setSinks(propAudioSinks);
  }, [propAudioSinks]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const echo = (
      window as unknown as {
        echo?: {
          echoBrowser?: {
            getStatus?: () => Promise<{ available?: boolean; running?: boolean }>;
          };
          systemControls?: {
            listAudioSinks?: () => Promise<{ ok?: boolean; sinks?: AudioSinkItem[] }>;
          };
          kvm?: {
            getState?: () => Promise<{ serverRunning?: boolean; serverPort?: number | null }>;
          };
        };
      }
    ).echo;
    if (!echo) return;
    let cancelled = false;
    if (echo.echoBrowser?.getStatus) {
      void echo.echoBrowser
        .getStatus()
        .then((res) => {
          if (!cancelled && res) setEchoBrowserStatus(res);
        })
        .catch(() => {});
    }
    if (!propAudioSinks && echo.systemControls?.listAudioSinks) {
      void echo.systemControls
        .listAudioSinks()
        .then((res) => {
          if (!cancelled && res?.ok && Array.isArray(res.sinks)) {
            setSinks(res.sinks);
          }
        })
        .catch(() => {});
    }
    if (echo.kvm?.getState) {
      void echo.kvm
        .getState()
        .then((res) => {
          if (!cancelled && res) setKvmState(res);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [open, propAudioSinks]);

  const selectSink = async (sinkId: number) => {
    setSinks((prev) => prev.map((s) => ({ ...s, isDefault: s.id === sinkId })));
    if (onSelectAudioSink) {
      await onSelectAudioSink(sinkId);
      return;
    }
    const sc = (
      window as unknown as {
        echo?: {
          systemControls?: {
            setDefaultAudioSink?: (
              id: number,
            ) => Promise<{ ok?: boolean; sinks?: AudioSinkItem[] }>;
          };
        };
      }
    ).echo?.systemControls;
    if (sc?.setDefaultAudioSink) {
      const res = await sc.setDefaultAudioSink(sinkId);
      if (res?.ok && Array.isArray(res.sinks)) {
        setSinks(res.sinks);
      }
    }
  };

  const toggleKvm = async () => {
    const kvm = (
      window as unknown as {
        echo?: {
          kvm?: {
            startServer?: (opts?: Record<string, unknown>) => Promise<{
              serverRunning?: boolean;
              serverPort?: number | null;
            }>;
            stopServer?: () => Promise<{ serverRunning?: boolean }>;
          };
        };
      }
    ).echo?.kvm;
    if (!kvm) return;
    const next = kvmState?.serverRunning
      ? await kvm.stopServer?.()
      : await kvm.startServer?.({});
    if (next) setKvmState((prev) => ({ ...prev, ...next }));
  };

  const toggleEchoBrowser = async () => {
    const echoBrowser = (
      window as unknown as {
        echo?: {
          echoBrowser?: {
            launch?: (opts?: { url?: string }) => Promise<{ available?: boolean; running?: boolean }>;
            stop?: () => Promise<{ running?: boolean }>;
          };
        };
      }
    ).echo?.echoBrowser;
    if (!echoBrowser || togglingBrowser) return;
    setTogglingBrowser(true);
    try {
      const next = echoBrowserStatus?.running
        ? await echoBrowser.stop?.()
        : await echoBrowser.launch?.({ url: "about:blank" });
      if (next) setEchoBrowserStatus((prev) => ({ ...prev, ...next }));
    } finally {
      setTogglingBrowser(false);
    }
  };

  useEffect(() => {
    const nativeBrightness = systemControls?.display?.brightness;
    const nativeVolume = systemControls?.audio?.volume;
    const nativeMuted = systemControls?.audio?.muted;
    if (typeof nativeBrightness === "number") {
      setBrightness(nativeBrightness);
    }
    if (typeof nativeVolume === "number") {
      setVolume(nativeVolume);
    }
    if (typeof nativeMuted === "boolean") {
      setMuted(nativeMuted);
    }
  }, [systemControls]);

  const nativeControls = systemControls?.nativeShell === true;
  const wifi = nativeControls
    ? systemControls.wifi.enabled === true
    : previewWifi;
  const bluetooth = nativeControls
    ? systemControls.bluetooth.enabled === true
    : previewBluetooth;
  const wifiUnavailable =
    nativeControls &&
    (!systemControls?.wifi.available || systemControls?.wifi.enabled === null);
  const bluetoothUnavailable =
    nativeControls &&
    (!systemControls?.bluetooth.available ||
      !systemControls?.bluetooth.present ||
      systemControls?.bluetooth.enabled === null);

  const toggleWifi = async () => {
    const next = !wifi;
    if (!nativeControls) {
      setPreviewWifi(next);
      return;
    }
    if (wifiUnavailable || !onSetWifiEnabled) return;
    setBusyControl("wifi");
    try {
      await onSetWifiEnabled(next);
    } finally {
      setBusyControl(null);
    }
  };

  const toggleBluetooth = async () => {
    const next = !bluetooth;
    if (!nativeControls) {
      setPreviewBluetooth(next);
      return;
    }
    if (bluetoothUnavailable || !onSetBluetoothEnabled) return;
    setBusyControl("bluetooth");
    try {
      await onSetBluetoothEnabled(next);
    } finally {
      setBusyControl(null);
    }
  };

  const commitSlider = (kind: "audio" | "display", value: number) => {
    if (!nativeControls) return;
    if (kind === "audio") void onSetAudioVolume?.(value);
    else void onSetDisplayBrightness?.(value);
  };

  const toggleMute = async () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (!nativeControls) return;
    if (onToggleAudioMute) {
      await onToggleAudioMute(nextMuted);
      return;
    }
    const sc = (
      window as unknown as {
        echo?: { systemControls?: { setAudioMuted?: (m: boolean) => Promise<unknown> } };
      }
    ).echo?.systemControls;
    if (sc?.setAudioMuted) {
      await sc.setAudioMuted(nextMuted);
    }
  };

  if (!open) return null;
  return (
    <>
      <button
        className="mac-panel-scrim"
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        aria-label="关闭控制中心"
      />
      <section
        className="mac-control-center"
        data-desktop-interactive
        aria-label="控制中心"
      >
        <div className="mac-control-grid">
          <button
            type="button"
            className="mac-control-network"
            data-liquid-surface="thick"
            disabled={wifiUnavailable || busyControl === "wifi"}
            aria-pressed={wifiUnavailable ? undefined : wifi}
            onClick={() => void toggleWifi()}
          >
            <span className={cn("mac-control-round", wifi && "is-on")}>
              {wifi ? <WifiIcon /> : <WifiOffIcon />}
            </span>
            <span>
              <strong>Wi-Fi</strong>
              <small>
                {wifiUnavailable
                  ? "不可用"
                  : wifi
                    ? systemControls?.wifi.connection || "打开"
                    : "关闭"}
              </small>
            </span>
            <ChevronRightIcon className="ml-auto size-3.5 opacity-40" />
          </button>
          <button
            type="button"
            className="mac-control-network"
            data-liquid-surface="thick"
            disabled={bluetoothUnavailable || busyControl === "bluetooth"}
            aria-pressed={bluetoothUnavailable ? undefined : bluetooth}
            onClick={() => void toggleBluetooth()}
          >
            <span className={cn("mac-control-round", bluetooth && "is-on")}>
              <BluetoothIcon />
            </span>
            <span>
              <strong>蓝牙</strong>
              <small>
                {bluetoothUnavailable ? "不可用" : bluetooth ? "打开" : "关闭"}
              </small>
            </span>
            <ChevronRightIcon className="ml-auto size-3.5 opacity-40" />
          </button>
          <button
            type="button"
            data-testid="control-center-focus-tile"
            className={cn("mac-control-tile", focus && "is-on")}
            data-liquid-surface="thick"
            aria-pressed={focus}
            onClick={() => {
              if (onToggleFocusMode) {
                onToggleFocusMode();
              } else {
                setLocalFocus((value) => !value);
              }
            }}
          >
            <span className="mac-control-round">
              <MoonIcon />
            </span>
            <strong>专注模式</strong>
          </button>
          {onOpenLiquidGlass ? (
            <button
              type="button"
              className="mac-control-tile"
              data-liquid-surface="thick"
              onClick={() => {
                onClose();
                onOpenLiquidGlass();
              }}
              title="调节流光玻璃材质与光泽"
            >
              <span className="mac-control-round">
                <LayersIcon />
              </span>
              <strong>流光玻璃</strong>
            </button>
          ) : (
            <button
              type="button"
              className="mac-control-tile"
              data-liquid-surface="thick"
              onClick={onOpenSettings}
            >
              <span className="mac-control-round">
                <SettingsIcon />
              </span>
              <strong>系统设置</strong>
            </button>
          )}
        </div>
        <label className="mac-control-slider" data-liquid-surface="thick">
          <span>
            <SunIcon className="size-4" />
            显示器
          </span>
          <input
            type="range"
            min="10"
            max="100"
            value={brightness}
            style={
              { "--mac-control-progress": `${brightness}%` } as CSSProperties
            }
            aria-label="显示器亮度"
            disabled={nativeControls && !systemControls.display.available}
            onChange={(event) => setBrightness(Number(event.target.value))}
            onPointerUp={(event) =>
              commitSlider("display", Number(event.currentTarget.value))
            }
            onKeyUp={(event) =>
              commitSlider("display", Number(event.currentTarget.value))
            }
          />
        </label>
        <label className="mac-control-slider" data-liquid-surface="thick">
          <span className="flex w-full items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5">
              <button
                type="button"
                data-testid="control-center-mute-btn"
                aria-label={muted ? "取消静音" : "静音"}
                aria-pressed={muted}
                onClick={(event) => {
                  event.preventDefault();
                  void toggleMute();
                }}
                className="rounded p-0.5 hover:bg-foreground/10"
              >
                {muted ? (
                  <VolumeXIcon className="size-4 text-breach" />
                ) : (
                  <Volume2Icon className="size-4" />
                )}
              </button>
              声音
            </span>
            {sinks.length > 0 && (
              <button
                type="button"
                data-testid="control-center-audio-sinks-toggle"
                aria-expanded={sinksOpen}
                onClick={(event) => {
                  event.preventDefault();
                  setSinksOpen((v) => !v);
                }}
                className="inline-flex max-w-[140px] items-center gap-1 rounded-md px-1.5 py-0.5 text-micro opacity-80 hover:bg-foreground/10"
                title="切换音频输出设备"
              >
                <SpeakerIcon className="size-3 shrink-0" />
                <span className="truncate">
                  {sinks.find((s) => s.isDefault)?.name || sinks[0]?.name}
                </span>
              </button>
            )}
          </span>
          <input
            type="range"
            min="0"
            max="100"
            value={muted ? 0 : volume}
            style={{ "--mac-control-progress": `${muted ? 0 : volume}%` } as CSSProperties}
            aria-label="系统音量"
            disabled={nativeControls && !systemControls.audio.available}
            onChange={(event) => {
              if (muted) setMuted(false);
              setVolume(Number(event.target.value));
            }}
            onPointerUp={(event) =>
              commitSlider("audio", Number(event.currentTarget.value))
            }
            onKeyUp={(event) =>
              commitSlider("audio", Number(event.currentTarget.value))
            }
          />
          {sinksOpen && sinks.length > 0 && (
            <div
              data-testid="control-center-audio-sinks-list"
              className="mt-2 space-y-1 border-t border-border/50 pt-2"
              onClick={(event) => event.preventDefault()}
            >
              {sinks.map((sink) => (
                <button
                  key={sink.id}
                  type="button"
                  data-testid={`control-center-audio-sink-${sink.id}`}
                  onClick={() => void selectSink(sink.id)}
                  style={
                    sink.isDefault
                      ? {
                          backgroundColor:
                            "color-mix(in srgb, var(--echo-wallpaper-accent, var(--core)) 16%, transparent)",
                          color: "var(--echo-wallpaper-accent, var(--core))",
                        }
                      : undefined
                  }
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-micro transition",
                    sink.isDefault
                      ? "bg-core/15 font-medium text-core"
                      : "hover:bg-foreground/10",
                  )}
                >
                  <span className="truncate">{sink.name}</span>
                  {sink.isDefault && <CheckIcon className="size-3 shrink-0" />}
                </button>
              ))}
            </div>
          )}
        </label>
        {onSelectDesktopTheme && (
          <button
            type="button"
            data-testid="control-center-theme-toggle"
            className={cn(
              "mac-control-network mt-1.5 !h-10 w-full !py-1.5 text-left",
              desktopTheme === "theme-dark" && "is-on",
            )}
            data-liquid-surface="thick"
            aria-pressed={desktopTheme === "theme-dark"}
            onClick={() => {
              const next: DesktopTheme =
                desktopTheme === "theme-dark" ? "theme-white" : "theme-dark";
              onSelectDesktopTheme(next);
            }}
          >
            <span
              className={cn(
                "mac-control-round !size-7",
                desktopTheme === "theme-dark" && "is-on",
              )}
            >
              {desktopTheme === "theme-dark" ? (
                <MoonIcon className="!size-3.5" />
              ) : (
                <SunIcon className="!size-3.5" />
              )}
            </span>
            <span className="flex min-w-0 items-baseline gap-2">
              <strong>外观</strong>
              <small className="!mt-0 text-[11px] opacity-75">
                {desktopTheme === "theme-dark"
                  ? "石墨深色"
                  : desktopTheme === "theme-glass"
                    ? "神经玻璃"
                    : "雪白浅色"}
              </small>
            </span>
            <span className="ml-auto text-[11px] opacity-65">
              {desktopTheme === "theme-dark" ? "切至雪白" : "切至石墨深色"}
            </span>
          </button>
        )}
        <button
          type="button"
          data-testid="control-center-voice-pill-tile"
          className="mac-control-network mt-1.5 !h-11 w-full !py-1.5 text-left"
          data-liquid-surface="thick"
          onClick={() => {
            onClose();
            window.dispatchEvent(
              new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, {
                detail: { autoStart: true },
              }),
            );
          }}
        >
          <span
            className="mac-control-round !size-7"
            style={{
              backgroundColor:
                "color-mix(in srgb, var(--echo-wallpaper-accent, var(--core)) 16%, transparent)",
              color: "var(--echo-wallpaper-accent, var(--core))",
            }}
          >
            <AudioLinesIcon className="!size-3.5" />
          </span>
          <span className="flex min-w-0 items-baseline gap-2">
            <strong>悬浮语音球</strong>
            <small className="!mt-0 text-[11px] opacity-75">Alt+V</small>
          </span>
          <ChevronRightIcon className="ml-auto size-3.5 opacity-40" />
        </button>
        <div className="mac-control-footer">
          <span className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <CommandIcon className="size-3.5" />
              {typeof window !== "undefined" &&
              (window as unknown as { echo?: { isEchoShell?: boolean } }).echo
                ?.isEchoShell
                ? "Echo Shell"
                : "ECHO OS"}
            </span>
            {systemControls?.battery?.present &&
              typeof systemControls.battery.percentage === "number" && (
                <span
                  data-testid="control-center-battery"
                  className="inline-flex items-center gap-0.5 text-micro opacity-80"
                >
                  <MacBatteryIcon battery={systemControls.battery} className="size-3.5" />
                  {systemControls.battery.percentage}%
                </span>
              )}
          </span>
          <div className="flex items-center gap-2">
            {kvmState && (
              <button
                type="button"
                data-testid="control-center-kvm-toggle"
                onClick={() => void toggleKvm()}
                className="inline-flex items-center gap-1"
              >
                <LaptopIcon className="size-3" />
                {kvmState.serverRunning ? "KVM 运行中" : "键鼠穿越"}
              </button>
            )}
            {echoBrowserStatus?.available && (
              <button
                type="button"
                data-testid="control-center-echo-browser"
                disabled={togglingBrowser}
                onClick={() => void toggleEchoBrowser()}
                className="inline-flex items-center gap-1"
              >
                <GlobeIcon className="size-3" />
                {echoBrowserStatus.running ? "AI 浏览器运行中" : "AI 浏览器"}
              </button>
            )}
            {onOpenSuperDevice && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSuperDevice();
                }}
              >
                超级终端
              </button>
            )}
            <button type="button" onClick={onOpenSettings}>
              控制中心设置…
            </button>
          </div>
        </div>
      </section>
    </>
  );
}

export interface MacActionableNotificationItem {
  id: string;
  appName: string;
  summary: string;
  body?: string;
  updatedAt: string;
  tone?: "core" | "amber" | "rose" | "emerald";
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}

const NOTIFICATION_TONE_DOT: Record<
  NonNullable<MacActionableNotificationItem["tone"]>,
  string
> = {
  core: "bg-sky-400",
  amber: "bg-amber-400",
  rose: "bg-rose-400",
  emerald: "bg-emerald-400",
};

export function MacNotificationCenter({
  open,
  onClose,
  notifications = [],
  actionableItems = [],
  nativeServiceAvailable = false,
  onDismiss,
  onClear,
}: {
  open: boolean;
  onClose: () => void;
  notifications?: NativeNotification[];
  actionableItems?: MacActionableNotificationItem[];
  nativeServiceAvailable?: boolean;
  onDismiss?: (notificationId: number) => void;
  onClear?: () => void;
}) {
  const today = new Date();
  const [viewMonthOffset, setViewMonthOffset] = useState(0);
  useEffect(() => {
    if (!open) setViewMonthOffset(0);
  }, [open]);
  useEscapeToClose(open, onClose);
  const viewDate = new Date(
    today.getFullYear(),
    today.getMonth() + viewMonthOffset,
    1,
  );
  const first = viewDate.getDay();
  const days = new Date(
    viewDate.getFullYear(),
    viewDate.getMonth() + 1,
    0,
  ).getDate();
  if (!open) return null;
  const totalCount = notifications.length + actionableItems.length;
  return (
    <>
      <button
        className="mac-panel-scrim"
        type="button"
        onClick={onClose}
        aria-label="关闭通知中心"
      />
      <aside className="mac-notification-center" data-desktop-interactive>
        <div className="mac-notification-date" data-liquid-surface="thin">
          <span className="mac-notification-day-row">
            <span>周{"日一二三四五六"[today.getDay()]}</span>
            {totalCount > 0 && onClear && (
              <button type="button" onClick={onClear}>
                全部清除
              </button>
            )}
          </span>
          <strong>
            {today.getMonth() + 1}月{today.getDate()}日
          </strong>
        </div>
        <section className="mac-calendar-panel" data-liquid-surface="thick">
          <header>
            <button
              type="button"
              data-testid="calendar-today"
              onClick={() => setViewMonthOffset(0)}
              title={viewMonthOffset === 0 ? "本月" : "回到今天"}
              className="text-left font-semibold hover:opacity-80"
            >
              {viewDate.getFullYear()}年{viewDate.getMonth() + 1}月
            </button>
            <span className="inline-flex items-center gap-2">
              <button
                type="button"
                aria-label="上个月"
                data-testid="calendar-prev-month"
                onClick={() => setViewMonthOffset((m) => m - 1)}
                className="rounded px-1 hover:bg-foreground/10"
              >
                ‹
              </button>
              <button
                type="button"
                aria-label="下个月"
                data-testid="calendar-next-month"
                onClick={() => setViewMonthOffset((m) => m + 1)}
                className="rounded px-1 hover:bg-foreground/10"
              >
                ›
              </button>
            </span>
          </header>
          <div className="mac-calendar-week">
            {"日一二三四五六".split("").map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="mac-calendar-days">
            {Array.from({ length: first }, (_, i) => (
              <span key={`blank-${i}`} />
            ))}
            {Array.from({ length: days }, (_, i) => (
              <span
                key={i + 1}
                className={
                  viewMonthOffset === 0 && i + 1 === today.getDate()
                    ? "is-today"
                    : ""
                }
              >
                {i + 1}
              </span>
            ))}
          </div>
        </section>
        <div className="mac-notification-list" role="list">
          {actionableItems.map((item) => {
            const parsedDate = new Date(item.updatedAt);
            const timeText = Number.isNaN(parsedDate.getTime())
              ? ""
              : new Intl.DateTimeFormat("zh-CN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                }).format(parsedDate);
            return (
              <section
                className="mac-notification-card"
                role="listitem"
                key={item.id}
                data-testid={`notification-card-${item.id}`}
                data-liquid-surface="thick"
              >
                <div className="mac-notification-app">
                  <EchoAppIcon icon="echo-brand" className="mac-notification-mark" />
                  <strong>{item.appName}</strong>
                  {item.tone && (
                    <i
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        NOTIFICATION_TONE_DOT[item.tone],
                      )}
                    />
                  )}
                  <small>{timeText}</small>
                  {item.onDismiss && (
                    <button
                      type="button"
                      className="mac-notification-dismiss"
                      onClick={item.onDismiss}
                      aria-label={`清除 ${item.appName} 通知`}
                    >
                      <XIcon />
                    </button>
                  )}
                </div>
                <p>{item.summary}</p>
                {item.body && <span>{item.body}</span>}
                {item.actionLabel && item.onAction && (
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      data-testid={`notification-action-${item.id}`}
                      onClick={() => {
                        onClose();
                        item.onAction?.();
                      }}
                      className="inline-flex items-center rounded-lg border border-border/60 bg-foreground/[0.06] px-2.5 py-1 text-micro font-medium transition hover:bg-foreground/[0.12] cursor-pointer"
                    >
                      {item.actionLabel}
                    </button>
                  </div>
                )}
              </section>
            );
          })}
          {notifications.map((notification) => (
            <section
              className="mac-notification-card"
              role="listitem"
              key={notification.id}
              data-liquid-surface="thick"
            >
              <div className="mac-notification-app">
                <EchoAppIcon icon="echo-brand" className="mac-notification-mark" />
                <strong>{notification.appName}</strong>
                <small>
                  {new Intl.DateTimeFormat("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  }).format(new Date(notification.updatedAt))}
                </small>
                {onDismiss && (
                  <button
                    type="button"
                    className="mac-notification-dismiss"
                    onClick={() => onDismiss(notification.id)}
                    aria-label={`清除 ${notification.appName} 通知`}
                  >
                    <XIcon />
                  </button>
                )}
              </div>
              {notification.summary && <p>{notification.summary}</p>}
              {notification.body && <span>{notification.body}</span>}
            </section>
          ))}
          {totalCount === 0 && (
            <section
              className="mac-notification-empty"
              role="status"
              data-liquid-surface="thick"
            >
              <BellIcon />
              <strong>暂无未读通知</strong>
              <span>
                {nativeServiceAvailable
                  ? "来自应用、AI 任务与系统服务的实时通知会显示在这里。"
                  : "AI 任务动态、审批提醒与系统通知会实时显示在这里。"}
              </span>
            </section>
          )}
        </div>
      </aside>
    </>
  );
}
