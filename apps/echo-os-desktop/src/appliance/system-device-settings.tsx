import { useContext, useEffect, useRef, useState } from "react";
import {
  compressWallpaperFile,
  type CustomOsWallpaper,
} from "./custom-wallpaper";
import {
  DESKTOP_SCENES,
  LANDSCAPE,
  activeDesktopWallpaper,
  DesktopWallpaperToneContext,
  desktopWallpaperSources,
  desktopWallpaperThumbUrl,
  getWallpaperAdaptivePalette,
  preloadWallpaperImage,
  type DesktopWallpaperVariant,
} from "./desktop-wallpaper";
import type { DesktopTheme } from "./intent-desktop-surface";
import "./echo-scene-gallery.css";
import type { DesktopThemeMode } from "./use-desktop-appearance";
import {
  BatteryChargingIcon,
  BellIcon,
  BookOpenCheckIcon,
  BluetoothIcon,
  CheckCircle2Icon,
  DownloadIcon,
  ImagePlusIcon,
  LockKeyholeIcon,
  MonitorIcon,
  PaletteIcon,
  RefreshCwIcon,
  SparklesIcon,
  SunIcon,
  Trash2Icon,
  TvIcon,
  Volume2Icon,
  WifiIcon,
} from "lucide-react";

import type {
  SystemControlState,
  SystemUpdateCapabilities,
  SystemUpdateStatus,
} from "@/types/electron";
import { CompanionSettingsCard } from "@/components/workspace/settings/companion-settings-card";
import { readCachedDefaultShellMode } from "@/core/appliance/profile";
import {
  chooseShellMode,
  readEffectiveShellMode,
  type ShellMode,
} from "@/core/router/shell-mode";
import { NasAlertDeliveryPanel } from "@/appliance/nas-alert-delivery-panel";
import { NasEmailAlertDeliveryPanel } from "@/appliance/nas-email-alert-delivery-panel";
import {
  downloadDiagnosticBundle,
  fetchServiceHealth,
  type ServiceHealthStatus,
} from "@/appliance/diagnostics";

export type SystemDeviceSettingsSection =
  | "connectivity"
  | "displaySound"
  | "energy"
  | "wallpaper"
  | "notificationsLock"
  | "general";

export const SYSTEM_DEVICE_SETTINGS_ITEMS = [
  { id: "connectivity", label: "连接与设备", icon: WifiIcon },
  { id: "displaySound", label: "显示与声音", icon: MonitorIcon },
  { id: "energy", label: "电池与能耗", icon: BatteryChargingIcon },
  { id: "wallpaper", label: "壁纸与桌面", icon: PaletteIcon },
  { id: "notificationsLock", label: "通知与锁屏", icon: BellIcon },
  { id: "general", label: "通用与更新", icon: RefreshCwIcon },
] as const satisfies ReadonlyArray<{
  id: SystemDeviceSettingsSection;
  label: string;
  icon: typeof WifiIcon;
}>;

type Wallpaper = DesktopWallpaperVariant;

export interface SystemDeviceSettingsProps {
  section: SystemDeviceSettingsSection;
  controls?: SystemControlState | null;
  wallpaper?: Wallpaper;
  notificationCount?: number;
  notificationServiceAvailable?: boolean;
  updateCapabilities?: SystemUpdateCapabilities | null;
  updateStatus?: SystemUpdateStatus | null;
  updateBusy?: boolean;
  lockAvailable?: boolean;
  onSetWifiEnabled?: (enabled: boolean) => Promise<unknown> | unknown;
  onSetBluetoothEnabled?: (enabled: boolean) => Promise<unknown> | unknown;
  onSetAudioVolume?: (percentage: number) => Promise<unknown> | unknown;
  onSetDisplayBrightness?: (percentage: number) => Promise<unknown> | unknown;
  onWallpaperChange?: (wallpaper: Wallpaper) => void;
  customWallpaper?: CustomOsWallpaper | null;
  onCustomWallpaperSelect?: (entry: CustomOsWallpaper) => boolean | void;
  onCustomWallpaperClear?: () => void;
  desktopTheme?: DesktopTheme;
  onDesktopThemeChange?: (theme: DesktopTheme) => void;
  themeMode?: DesktopThemeMode;
  onThemeModeChange?: (mode: DesktopThemeMode) => void;
  onOpenNotifications?: () => void;
  onLock?: () => void;
  onRefreshUpdate?: () => void;
  onApplyUpdate?: () => void;
  onOpenGettingStarted?: () => void;
  onOpenLiquidGlass?: () => void;
  defaultShellMode?: ShellMode;
  onDefaultShellModeChange?: (mode: ShellMode) => void;
}

function SettingsCard({ children }: { children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border/55 bg-card/88 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] backdrop-blur-xl">
      {children}
    </section>
  );
}

function SettingsRow({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof WifiIcon;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="grid min-h-20 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-b border-border/45 px-4 py-4 last:border-b-0 xl:flex xl:gap-4 xl:px-5">
      <span
        className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core"
        style={{
          backgroundColor:
            "color-mix(in srgb, var(--echo-wallpaper-accent, var(--core)) 14%, transparent)",
          color: "var(--echo-wallpaper-accent, var(--core))",
        }}
      >
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block text-sm font-semibold">{title}</strong>
        <small className="mt-1 block text-xs leading-5 text-muted-foreground">
          {description}
        </small>
      </span>
      {children ? (
        <span className="col-span-2 min-w-0 xl:shrink-0">{children}</span>
      ) : null}
    </div>
  );
}

function Toggle({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? "bg-primary" : "bg-foreground/20"
      }`}
    >
      <span
        className={`absolute top-1 size-5 rounded-full bg-card shadow transition ${
          checked ? "left-6" : "left-1"
        }`}
      />
    </button>
  );
}

function ControlSlider({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  disabled?: boolean;
  onCommit?: (value: number) => Promise<unknown> | unknown;
}) {
  const [preview, setPreview] = useState(value);
  useEffect(() => setPreview(value), [value]);
  return (
    <div className="flex w-full min-w-0 items-center gap-3 xl:w-64">
      <input
        aria-label={label}
        className="w-full"
        style={{ accentColor: "var(--echo-wallpaper-accent, #0284c7)" }}
        type="range"
        min={0}
        max={100}
        value={preview}
        disabled={disabled}
        onChange={(event) => setPreview(Number(event.currentTarget.value))}
        onPointerUp={(event) =>
          void onCommit?.(Number(event.currentTarget.value))
        }
        onKeyUp={(event) => void onCommit?.(Number(event.currentTarget.value))}
      />
      <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
        {preview}%
      </span>
    </div>
  );
}

const WALLPAPERS: Array<{
  id: Wallpaper;
  label: string;
}> = [
  ...DESKTOP_SCENES,
  { id: "lakeshore", label: "湖岸晨光" },
  {
    id: "aurora",
    label: "极光",
  },
  {
    id: "sunset",
    label: "日落",
  },
  {
    id: "midnight",
    label: "午夜",
  },
  { id: "daylight", label: "晴空" },
  { id: "ocean-glass", label: "深海蓝" },
  { id: "violet-ribbon", label: "紫色流光" },
  { id: "amber-dusk", label: "暖色暮景" },
];

function updateStateLabel(status?: SystemUpdateStatus | null, native = false) {
  if (!status) return "尚未读取更新状态";
  if (status.state === "ready")
    return `发现新版本${status.version ? ` ${status.version}` : ""}`;
  if (status.state === "checking") return "正在检查更新…";
  if (status.state === "installing") return "正在安装更新…";
  if (status.state === "reboot-required") return "更新已就绪，需要重新启动";
  if (status.state === "failed") return status.error || "更新失败";
  if (status.state === "unavailable")
    return status.error || "当前环境不支持系统更新";
  return native ? "系统已是最新状态" : "当前桌面端已是最新状态（或等待检查更新）";
}

export function SystemDeviceSettings(props: SystemDeviceSettingsProps) {
  const wallpaperTone = useContext(DesktopWallpaperToneContext);
  const wallpaper = activeDesktopWallpaper(props.wallpaper);
  const [shellMode, setShellMode] = useState<ShellMode>(
    () =>
      props.defaultShellMode ??
      readEffectiveShellMode(readCachedDefaultShellMode()),
  );
  useEffect(() => {
    if (props.defaultShellMode) setShellMode(props.defaultShellMode);
  }, [props.defaultShellMode]);
  const updateShellMode = (next: ShellMode) => {
    chooseShellMode(next);
    setShellMode(next);
    props.onDefaultShellModeChange?.(next);
  };
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [diagnosticsMessage, setDiagnosticsMessage] = useState<string | null>(
    null,
  );
  const [diagnosticsError, setDiagnosticsError] = useState(false);
  const [serviceHealth, setServiceHealth] =
    useState<ServiceHealthStatus | null>(null);
  const [serviceHealthBusy, setServiceHealthBusy] = useState(false);
  const [serviceHealthError, setServiceHealthError] = useState<string | null>(
    null,
  );
  const [serviceHealthRefresh, setServiceHealthRefresh] = useState(0);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);
  const [wallpaperUploadBusy, setWallpaperUploadBusy] = useState(false);
  const [wallpaperUploadError, setWallpaperUploadError] = useState<string | null>(
    null,
  );
  const controls = props.controls;
  const native = controls?.nativeShell === true;

  useEffect(() => {
    if (props.section !== "general") return;
    let cancelled = false;
    setServiceHealthBusy(true);
    setServiceHealthError(null);
    void fetchServiceHealth()
      .then((status) => {
        if (!cancelled) setServiceHealth(status);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setServiceHealth(null);
          setServiceHealthError(
            reason instanceof Error
              ? reason.message
              : "无法读取系统服务健康状态",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setServiceHealthBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.section, serviceHealthRefresh]);

  const exportDiagnostics = async () => {
    if (diagnosticsBusy) return;
    setDiagnosticsBusy(true);
    setDiagnosticsMessage(null);
    setDiagnosticsError(false);
    try {
      const filename = await downloadDiagnosticBundle();
      setDiagnosticsMessage(`已下载 ${filename}`);
    } catch (reason) {
      setDiagnosticsError(true);
      setDiagnosticsMessage(
        reason instanceof Error ? reason.message : "无法生成支持诊断包",
      );
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  if (props.section === "connectivity") {
    const wifiAvailable = Boolean(native && controls?.wifi.available);
    const bluetoothAvailable = Boolean(
      native && controls?.bluetooth.available && controls.bluetooth.present,
    );
    return (
      <SettingsCard>
        <SettingsRow
          icon={WifiIcon}
          title="Wi-Fi"
          description={
            wifiAvailable
              ? controls?.wifi.connection || "已打开，当前未连接网络"
              : "仅在 ECHO OS 原生 Linux 会话中可用"
          }
        >
          <Toggle
            label="Wi-Fi"
            checked={controls?.wifi.enabled === true}
            disabled={!wifiAvailable}
            onChange={(enabled) => void props.onSetWifiEnabled?.(enabled)}
          />
        </SettingsRow>
        <SettingsRow
          icon={BluetoothIcon}
          title="蓝牙"
          description={
            bluetoothAvailable
              ? controls?.bluetooth.controller || "蓝牙控制器已就绪"
              : "未检测到可管理的蓝牙控制器"
          }
        >
          <Toggle
            label="蓝牙"
            checked={controls?.bluetooth.enabled === true}
            disabled={!bluetoothAvailable}
            onChange={(enabled) => void props.onSetBluetoothEnabled?.(enabled)}
          />
        </SettingsRow>
      </SettingsCard>
    );
  }

  if (props.section === "displaySound") {
    return (
      <SettingsCard>
        <SettingsRow
          icon={MonitorIcon}
          title="显示器亮度"
          description={
            controls?.display.available
              ? "调节内置显示器亮度"
              : "当前显示器不支持系统亮度控制"
          }
        >
          <ControlSlider
            label="显示器亮度"
            value={controls?.display.brightness ?? 70}
            disabled={!controls?.display.available}
            onCommit={props.onSetDisplayBrightness}
          />
        </SettingsRow>
        <SettingsRow
          icon={Volume2Icon}
          title="系统音量"
          description={
            controls?.audio.available
              ? "调节当前默认音频输出"
              : "当前环境不支持系统音量控制"
          }
        >
          <ControlSlider
            label="系统音量"
            value={controls?.audio.volume ?? 40}
            disabled={!controls?.audio.available}
            onCommit={props.onSetAudioVolume}
          />
        </SettingsRow>
      </SettingsCard>
    );
  }

  if (props.section === "energy") {
    const battery = controls?.battery;
    return (
      <SettingsCard>
        <SettingsRow
          icon={BatteryChargingIcon}
          title="电池状态"
          description={
            battery?.available && battery.present
              ? `${battery.state || "状态未知"} · 剩余 ${battery.percentage ?? "--"}%`
              : "未检测到电池，设备可能正在使用外接电源"
          }
        >
          {battery?.present && typeof battery.percentage === "number" ? (
            <strong className="text-2xl font-semibold tabular-nums text-foreground">
              {battery.percentage}%
            </strong>
          ) : null}
        </SettingsRow>
        <SettingsRow
          icon={CheckCircle2Icon}
          title="节能状态"
          description="系统会跟随 Linux 电源管理策略，减少不必要的后台刷新与动画。"
        />
      </SettingsCard>
    );
  }

  if (props.section === "wallpaper") {
    const activeTheme = props.desktopTheme ?? "theme-white";
    const activeThemeMode = props.themeMode ?? "manual";
    const handleCustomFile = async (
      event: React.ChangeEvent<HTMLInputElement>,
    ) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      setWallpaperUploadBusy(true);
      setWallpaperUploadError(null);
      const res = await compressWallpaperFile(file);
      setWallpaperUploadBusy(false);
      if (!res.ok) {
        setWallpaperUploadError(res.error);
        return;
      }
      if (props.onCustomWallpaperSelect?.(res.wallpaper) === false) {
        setWallpaperUploadError("本机无法保存这张壁纸。请检查浏览器存储空间或换用较小的图片。");
      }
    };

    return (
      <div className="space-y-4">
        <SettingsCard>
          <div className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">桌面壁纸</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  「自然风景」随主题切换沙丘与雾林。「晨昏轮换」按本地时间自动换景。
                </p>
              </div>
              {props.onCustomWallpaperSelect ? (
                <div className="flex items-center gap-2">
                  <input
                    ref={wallpaperInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleCustomFile(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={wallpaperUploadBusy}
                    onClick={() => wallpaperInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-background disabled:opacity-60"
                  >
                    <ImagePlusIcon className="size-3.5" aria-hidden="true" />
                    {wallpaperUploadBusy ? "处理中…" : "上传自定义壁纸"}
                  </button>
                </div>
              ) : null}
            </div>
            {wallpaperUploadError ? (
              <p className="mt-2 text-xs text-destructive" role="alert">
                {wallpaperUploadError}
              </p>
            ) : null}
            <div className="echo-scene-preview" aria-live="polite">
              <img
                alt=""
                key={wallpaper}
                src={desktopWallpaperThumbUrl(wallpaperTone, wallpaper)}
              />
              <span>
                <small>当前壁纸</small>
                <strong>{wallpaper === "custom" ? props.customWallpaper?.label || "自定义壁纸"
                  : WALLPAPERS.find((item) => item.id === wallpaper)?.label}</strong>
                {wallpaper === "daycycle" && <small>05:00 雾林 · 09:00 沙丘 · 17:00 暮湾 · 20:00 星弧</small>}
                {wallpaper === LANDSCAPE.id && <small>浅色 · 玫瑰沙丘　深色 · 雾林</small>}
                {wallpaper === "living" && <small>轻雾会缓慢流动。可在系统中开启减少动态效果。</small>}
              </span>
            </div>
            <div className="echo-scene-gallery mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {WALLPAPERS.map((item) => {
                const selected = wallpaper === item.id;
                const palette = getWallpaperAdaptivePalette(
                  item.id,
                  wallpaperTone,
                );
                const warmFullRes = () =>
                  void preloadWallpaperImage(
                    desktopWallpaperSources(wallpaperTone, item.id).url,
                  );
                const isFlagship5K =
                  item.id !== "daycycle" &&
                  DESKTOP_SCENES.some((scene) => scene.id === item.id);
                return (
                  <button
                    key={item.id}
                    data-scene-id={item.id}
                    type="button"
                    aria-pressed={selected}
                    onPointerDown={warmFullRes}
                    onClick={() => props.onWallpaperChange?.(item.id)}
                    style={
                      selected
                        ? {
                            borderColor:
                              "var(--echo-wallpaper-accent, var(--core))",
                            boxShadow:
                              "0 0 0 2px color-mix(in srgb, var(--echo-wallpaper-accent, var(--core)) 30%, transparent)",
                          }
                        : undefined
                    }
                    className={`overflow-hidden rounded-xl border bg-card/90 p-1.5 text-left transition ${
                      selected
                        ? "border-core/40 ring-2 ring-core/30"
                        : "border-border/60 hover:border-core/45 hover:bg-foreground/[0.03]"
                    }`}
                  >
                    <span
                      className="relative block aspect-[16/10] overflow-hidden rounded-lg bg-muted"
                      aria-hidden="true"
                    >
                      {/* Only load the 480w preview until a wallpaper is chosen. */}
                      <img
                        className="absolute inset-0 size-full object-cover"
                        loading="lazy"
                        src={desktopWallpaperThumbUrl(item.id === LANDSCAPE.id ? "snow" : wallpaperTone, item.id)}
                        alt=""
                        decoding="async"
                      />
                      {item.id === LANDSCAPE.id && (
                        <img className="echo-scene-night absolute inset-0 size-full object-cover"
                          src={desktopWallpaperThumbUrl("graphite", item.id)} alt="" decoding="async" />
                      )}
                      {isFlagship5K && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1.5 top-1.5 rounded-full bg-black/50 px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-white/95 backdrop-blur-md"
                        >
                          5K
                        </span>
                      )}
                    </span>
                    <span className="mt-2 flex items-center justify-between gap-1.5 px-1 text-xs font-medium">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          data-testid={`wallpaper-accent-${item.id}`}
                          className="size-2 shrink-0 rounded-full ring-1 ring-white/25"
                          style={{ backgroundColor: palette.accent }}
                          title={palette.label}
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {selected ? (
                        <CheckCircle2Icon
                          className="size-4 shrink-0 text-core"
                          style={{
                            color: "var(--echo-wallpaper-accent, var(--core))",
                          }}
                        />
                      ) : null}
                    </span>
                  </button>
                );
              })}
              {props.customWallpaper?.url ? (
                <div className="relative">
                  <button
                    type="button"
                    aria-pressed={props.wallpaper === "custom"}
                    onClick={() => props.onWallpaperChange?.("custom")}
                    className={`w-full overflow-hidden rounded-xl border bg-card p-1.5 text-left transition ${
                      props.wallpaper === "custom"
                        ? "border-core/40 ring-2 ring-core/30"
                        : "border-border hover:border-core/45 hover:bg-foreground/[0.03]"
                    }`}
                  >
                    <span
                      className="relative block aspect-[16/10] overflow-hidden rounded-lg bg-muted"
                      aria-hidden="true"
                    >
                      <img
                        className="absolute inset-0 size-full object-cover"
                        src={props.customWallpaper.url}
                        alt=""
                        decoding="async"
                      />
                    </span>
                    <span className="mt-2 flex items-center justify-between gap-1.5 px-1 text-xs font-medium">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          data-testid="wallpaper-accent-custom"
                          className="size-2 shrink-0 rounded-full ring-1 ring-white/25"
                          style={{
                            backgroundColor:
                              getWallpaperAdaptivePalette("custom", wallpaperTone)
                                .accent,
                          }}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {props.customWallpaper.label || "自定义壁纸"}
                        </span>
                      </span>
                      {props.wallpaper === "custom" ? (
                        <CheckCircle2Icon className="size-4 shrink-0 text-core" />
                      ) : null}
                    </span>
                  </button>
                  {props.onCustomWallpaperClear ? (
                    <button
                      type="button"
                      aria-label="移除自定义壁纸"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onCustomWallpaperClear?.();
                      }}
                      className="absolute right-2.5 top-2.5 grid size-6 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75"
                    >
                      <Trash2Icon className="size-3" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </SettingsCard>

        {(props.onDesktopThemeChange || props.onThemeModeChange) ? (
          <SettingsCard>
            {props.onDesktopThemeChange ? (
              <SettingsRow
                icon={PaletteIcon}
                title="桌面主题外观"
                description="切换浅色、神经玻璃或暗夜主题时保留当前壁纸。"
              >
                <div className="inline-flex rounded-lg border border-border bg-background p-1">
                  {(
                    [
                      { id: "theme-white", label: "雪白" },
                      { id: "theme-glass", label: "神经玻璃" },
                      { id: "theme-dark", label: "石墨" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={activeTheme === item.id}
                      onClick={() => props.onDesktopThemeChange?.(item.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        activeTheme === item.id
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </SettingsRow>
            ) : null}
            {props.onThemeModeChange ? (
              <SettingsRow
                icon={SunIcon}
                title="主题自动切换"
                description="支持手动固定、跟随系统深浅色或按日出日落（06:30 / 18:30）自动切换。"
              >
                <div className="inline-flex rounded-lg border border-border bg-background p-1">
                  {(
                    [
                      { id: "manual", label: "手动" },
                      { id: "system", label: "跟随系统" },
                      { id: "schedule", label: "昼夜自动" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={activeThemeMode === item.id}
                      onClick={() => props.onThemeModeChange?.(item.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        activeThemeMode === item.id
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </SettingsRow>
            ) : null}
          </SettingsCard>
        ) : null}

        <SettingsCard>
          {props.onOpenLiquidGlass ? (
            <SettingsRow
              icon={SparklesIcon}
              title="流光玻璃效果"
              description="统一调整桌面与浮窗的透明度、磨砂模糊、折射与着色深度。"
            >
              <button
                type="button"
                onClick={props.onOpenLiquidGlass}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-background"
              >
                <SparklesIcon className="size-3.5" aria-hidden="true" />
                调整流光玻璃
              </button>
            </SettingsRow>
          ) : null}
          <SettingsRow
            icon={TvIcon}
            title="默认启动模式"
            description="选择进入 ECHO OS 时默认打开工作模式桌面，或娱乐模式大屏首页。"
          >
            <div className="inline-flex rounded-lg border border-border bg-background p-1">
              <button
                type="button"
                aria-pressed={shellMode === "desktop"}
                onClick={() => updateShellMode("desktop")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  shellMode === "desktop"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <MonitorIcon className="size-3.5" aria-hidden="true" />
                工作模式
              </button>
              <button
                type="button"
                aria-pressed={shellMode === "tv"}
                onClick={() => updateShellMode("tv")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  shellMode === "tv"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <TvIcon className="size-3.5" aria-hidden="true" />
                娱乐模式
              </button>
            </div>
          </SettingsRow>
        </SettingsCard>

        <CompanionSettingsCard />
      </div>
    );
  }

  if (props.section === "notificationsLock") {
    return (
      <SettingsCard>
        <SettingsRow
          icon={BellIcon}
          title="通知中心"
          description={
            props.notificationServiceAvailable
              ? `当前有 ${props.notificationCount ?? 0} 条系统通知`
              : "原生通知服务当前不可用"
          }
        >
          <button
            type="button"
            disabled={!props.notificationServiceAvailable}
            onClick={props.onOpenNotifications}
            className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-40"
          >
            打开通知中心
          </button>
        </SettingsRow>
        <NasAlertDeliveryPanel />
        <NasEmailAlertDeliveryPanel />
        <SettingsRow
          icon={LockKeyholeIcon}
          title="锁定屏幕"
          description="立即暂停当前桌面会话，返回系统登录界面。"
        >
          <button
            type="button"
            disabled={!props.lockAvailable}
            onClick={props.onLock}
            className="rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/85 disabled:opacity-40"
          >
            立即锁屏
          </button>
        </SettingsRow>
      </SettingsCard>
    );
  }

  const canApply = Boolean(props.updateCapabilities?.apply);
  return (
    <SettingsCard>
      <SettingsRow
        icon={RefreshCwIcon}
        title="系统更新"
        description={updateStateLabel(props.updateStatus, native)}
      >
        <div className="flex gap-2">
          <button
            type="button"
            disabled={props.updateBusy}
            onClick={props.onRefreshUpdate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-40"
          >
            <RefreshCwIcon
              className={`size-3.5 ${props.updateBusy ? "animate-spin" : ""}`}
            />
            检查更新
          </button>
          {props.updateStatus?.state === "ready" ? (
            <button
              type="button"
              disabled={!canApply || props.updateBusy}
              onClick={props.onApplyUpdate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary disabled:opacity-40"
            >
              <DownloadIcon className="size-3.5" />
              安装更新
            </button>
          ) : null}
        </div>
      </SettingsRow>
      <SettingsRow
        icon={CheckCircle2Icon}
        title="ECHO OS"
        description="Agent、文件、存储和自动化能力由同一系统会话统一管理。"
      />
      <SettingsRow
        icon={CheckCircle2Icon}
        title="核心服务健康"
        description={
          serviceHealthBusy
            ? "正在读取固定白名单内的系统服务…"
            : serviceHealthError
              ? serviceHealthError
              : !serviceHealth?.available
                ? "当前环境无法读取 systemd 服务状态"
                : serviceHealth.state === "healthy"
                  ? `${serviceHealth.counts.expected} 个应运行服务状态正常，累计重启 ${serviceHealth.counts.restarts} 次`
                  : `${serviceHealth.alerts.total} 项服务告警，${serviceHealth.counts.failed} 个服务失败`
        }
      >
        <button
          type="button"
          aria-label="刷新系统服务健康"
          disabled={serviceHealthBusy}
          onClick={() => setServiceHealthRefresh((value) => value + 1)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-40"
        >
          <RefreshCwIcon
            className={`size-3.5 ${serviceHealthBusy ? "animate-spin" : ""}`}
          />
          刷新
        </button>
      </SettingsRow>
      <SettingsRow
        icon={BookOpenCheckIcon}
        title="首次使用与支持"
        description="重新查看数据目录、模型连接、执行权限和首个任务的四步引导；只打开设置，不会自动修改或发送。"
      >
        <button
          type="button"
          onClick={props.onOpenGettingStarted}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-40"
        >
          <BookOpenCheckIcon className="size-3.5" />
          打开使用引导
        </button>
      </SettingsRow>
      <SettingsRow
        icon={DownloadIcon}
        title="支持诊断包"
        description="主动导出固定白名单摘要；不包含原始日志、账号、主机/IP、挂载路径、盘序列号、配置或凭据。"
      >
        <div className="max-w-64 text-right">
          <button
            type="button"
            disabled={diagnosticsBusy}
            onClick={() => void exportDiagnostics()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-40"
          >
            <DownloadIcon className="size-3.5" />
            {diagnosticsBusy ? "正在生成…" : "导出诊断包"}
          </button>
          {diagnosticsMessage ? (
            <p
              role={diagnosticsError ? "alert" : "status"}
              className={`mt-1.5 text-[12px] ${diagnosticsError ? "text-breach" : "text-core"}`}
            >
              {diagnosticsMessage}
            </p>
          ) : null}
        </div>
      </SettingsRow>
    </SettingsCard>
  );
}
