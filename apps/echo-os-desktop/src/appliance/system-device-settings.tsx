import { useContext, useEffect, useState } from "react";
import {
  DesktopWallpaperToneContext,
  desktopWallpaperSources,
  getWallpaperAdaptivePalette,
  type DesktopWallpaperVariant,
} from "./desktop-wallpaper";
import {
  BatteryChargingIcon,
  BellIcon,
  BookOpenCheckIcon,
  BluetoothIcon,
  CheckCircle2Icon,
  DownloadIcon,
  LockKeyholeIcon,
  MonitorIcon,
  PaletteIcon,
  RefreshCwIcon,
  SparklesIcon,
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
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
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
    <div className="grid min-h-20 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-b border-border px-4 py-4 last:border-b-0 xl:flex xl:gap-4 xl:px-5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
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
        className="w-full accent-blue-600"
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
  { id: "lakeshore", label: "湖岸晨光" },
  {
    id: "orbit",
    label: "轨道",
  },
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
    return (
      <div className="space-y-4">
        <SettingsCard>
          <div className="p-5">
            <h2 className="text-sm font-semibold">桌面壁纸</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              液态玻璃效果统一采样当前系统壁纸，不再使用独立工作台主题。
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {WALLPAPERS.map((item) => {
                const selected = props.wallpaper === item.id;
                const palette = getWallpaperAdaptivePalette(
                  item.id,
                  wallpaperTone,
                );
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => props.onWallpaperChange?.(item.id)}
                    className={`overflow-hidden rounded-xl border bg-card p-1.5 text-left transition ${
                      selected
                        ? "border-core/40 ring-2 ring-core/30"
                        : "border-border hover:border-core/45 hover:bg-foreground/[0.03]"
                    }`}
                  >
                    <span
                      className="relative block aspect-[16/10] overflow-hidden rounded-lg bg-muted"
                      aria-hidden="true"
                    >
                      {/* The swatch is the wallpaper itself, in the desktop's tone. */}
                      <img
                        className="absolute inset-0 size-full object-cover"
                        src={desktopWallpaperSources(wallpaperTone, item.id).url}
                        alt=""
                        loading="lazy"
                      />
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
                        <CheckCircle2Icon className="size-4 shrink-0 text-core" />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </SettingsCard>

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
