import {
  BatteryChargingIcon,
  BatteryMediumIcon,
  ClipboardIcon,
  Globe2Icon,
  LaptopIcon,
  QrCodeIcon,
  SmartphoneIcon,
  SparklesIcon,
  Trash2Icon,
  UnplugIcon,
  WifiIcon,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import type { DeviceLinkStatus, LinkedDevice } from "@/appliance/device-link";
import { OPEN_EDGE_SUPERHUB_EVENT } from "@/appliance/edge-superhub-drawer";
import { cn } from "@/lib/utils";
import type { EchoBrowserStatus, KvmState } from "./device-link-panel-continuity";
import {
  deviceName,
  timeLabel,
  type PendingAction,
} from "./device-link-panel-types";

export function DeviceCard({
  device,
  onRevoke,
  onOpenPhoneMirror,
}: {
  device: LinkedDevice;
  onRevoke: () => void;
  onOpenPhoneMirror?: (device: LinkedDevice) => void;
}) {
  const DeviceIcon = device.type === "desktop" ? LaptopIcon : SmartphoneIcon;
  return (
    <article className="flex items-center gap-4 rounded-[20px] border border-border bg-card/78 p-4 shadow-[0_10px_30px_rgba(51,65,85,.07)]">
      <span className="relative grid size-12 shrink-0 place-items-center rounded-[16px] bg-primary text-primary-foreground shadow-sm">
        <DeviceIcon className="size-6" />
        <i
          aria-label={device.online ? "在线" : "离线"}
          className={cn(
            "absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-border",
            device.online ? "bg-core" : "bg-muted-foreground/50",
          )}
        />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <strong className="truncate text-[14px] text-foreground">
            {deviceName(device)}
          </strong>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[12px] font-semibold",
              device.online
                ? "bg-core/10 text-core"
                : "bg-muted text-muted-foreground",
            )}
          >
            {device.online ? (device.busy ? "使用中" : "在线") : "离线"}
          </span>
        </div>
        <p className="mt-1 truncate text-[12px] text-muted-foreground">
          {device.platform} · {device.id} · 最近连接{" "}
          {timeLabel(device.lastSeenAt)}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {device.battery !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 text-[12px] text-muted-foreground">
              {device.charging ? (
                <BatteryChargingIcon className="size-3" />
              ) : (
                <BatteryMediumIcon className="size-3" />
              )}
              {device.battery}%
            </span>
          )}
          {device.totalCapabilities > 0 && (
            <span className="rounded-full bg-core/10 px-2 py-1 text-[12px] text-core">
              {device.totalCapabilities} 项设备能力
            </span>
          )}
          {device.currentApp && (
            <span className="max-w-40 truncate rounded-full bg-core/10 px-2 py-1 text-[12px] text-core">
              {device.currentApp}
            </span>
          )}
        </div>
      </div>
      {device.type !== "desktop" && device.online && onOpenPhoneMirror && (
        <button
          type="button"
          aria-label={`多屏协同 ${deviceName(device)}`}
          title="发起多屏协同 (手机镜像)"
          onClick={() => onOpenPhoneMirror(device)}
          className="flex items-center gap-1 rounded-xl bg-core/10 px-2.5 py-1.5 text-xs font-semibold text-core hover:bg-core/10 transition-colors shadow-sm"
        >
          <SmartphoneIcon className="size-3.5" />
          <span>多屏协同</span>
        </button>
      )}
      {device.individuallyRevocable && (
        <button
          type="button"
          aria-label={`移除 ${deviceName(device)}`}
          title="移除设备"
          onClick={onRevoke}
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition hover:bg-breach/10 hover:text-breach"
        >
          <Trash2Icon className="size-4" />
        </button>
      )}
    </article>
  );
}

/** 手机镜像入口的说明：没有手机、手机离线、可以开始三种情况。 */
export function PhoneMirrorNotice({ devices }: { devices: LinkedDevice[] }) {
  const phones = devices.filter((device) => device.type !== "desktop");
  const online = phones.some((device) => device.online);
  const title = !phones.length
    ? "还没有配对的手机"
    : online
      ? "选择一台手机开始镜像"
      : "已配对的手机当前不在线";
  const detail = !phones.length
    ? "手机镜像需要一台已配对的手机。在上方添加设备，用手机扫码加入后即可在这里镜像。"
    : online
      ? "在下方点“多屏协同”，手机画面会在新窗口中打开。"
      : "在手机上打开 Echo Mobile 并连上同一网络，上线后即可在这里开始镜像。";
  return (
    <section
      role="status"
      aria-label="手机镜像"
      className="mt-4 flex items-start gap-3 rounded-2xl bg-card/72 p-4 ring-1 ring-border"
    >
      <SmartphoneIcon
        aria-hidden
        className="mt-0.5 size-5 shrink-0 text-muted-foreground"
      />
      <div>
        <strong className="block text-[13px] text-foreground">{title}</strong>
        <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
          {detail}
        </p>
      </div>
    </section>
  );
}

export function DevicesSection({
  status,
  active,
  managed,
  intent,
  runtimeLabel,
  clipSyncStatus,
  echoBrowserStatus,
  togglingBrowser,
  autoClipSync,
  kvmState,
  showKvmPairing,
  remoteCopiedKey,
  kvmPeerInput,
  kvmPeerHost,
  kvmPeerPort,
  kvmPeerToken,
  kvmPingResult,
  onSetPendingAction,
  onOpenPhoneMirror,
  onToggleEchoBrowser,
  onToggleLanKvm,
  onToggleShowKvmPairing,
  onToggleAutoClipSync,
  onPushUniversalClipboard,
  onCopyRemoteValue,
  onParsePairingUriInput,
  onSetKvmPeerHost,
  onSetKvmPeerPort,
  onSetKvmPeerToken,
  onConnectKvmPeer,
  onPingKvmPeer,
  onDisconnectKvmPeer,
}: {
  status: DeviceLinkStatus | null;
  active: boolean;
  managed: boolean;
  intent: "devices" | "phone-mirror";
  runtimeLabel: string;
  clipSyncStatus: string | null;
  echoBrowserStatus: EchoBrowserStatus | null;
  togglingBrowser: boolean;
  autoClipSync: boolean;
  kvmState: KvmState | null;
  showKvmPairing: boolean;
  remoteCopiedKey: string | null;
  kvmPeerInput: string;
  kvmPeerHost: string;
  kvmPeerPort: string;
  kvmPeerToken: string;
  kvmPingResult: string | null;
  onSetPendingAction: (action: PendingAction) => void;
  onOpenPhoneMirror?: (device: LinkedDevice) => void;
  onToggleEchoBrowser: () => Promise<void>;
  onToggleLanKvm: () => Promise<void>;
  onToggleShowKvmPairing: () => void;
  onToggleAutoClipSync: () => Promise<void>;
  onPushUniversalClipboard: () => Promise<void>;
  onCopyRemoteValue: (key: string, value: string) => Promise<void>;
  onParsePairingUriInput: (raw: string) => void;
  onSetKvmPeerHost: (value: string) => void;
  onSetKvmPeerPort: (value: string) => void;
  onSetKvmPeerToken: (value: string) => void;
  onConnectKvmPeer: () => Promise<void>;
  onPingKvmPeer: () => Promise<void>;
  onDisconnectKvmPeer: () => Promise<void>;
}) {
  return (
    <>
      <section
        data-echo-theme="graphite"
        className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-gradient-to-br from-[#1b1f25] to-[#0c0e11] p-5 text-foreground shadow-[var(--echo-shadow-raised)]"
      >
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-11 place-items-center rounded-[15px]",
              active ? "bg-core/16" : "bg-card/10",
            )}
          >
            {active ? (
              <WifiIcon className="size-5 text-core" />
            ) : (
              <UnplugIcon className="size-5 text-white/55" />
            )}
          </span>
          <div>
            <strong className="block text-[15px]">
              {active ? "局域网设备入口已开启" : "设备连接尚未开启"}
            </strong>
            <span className="mt-0.5 block text-[12px] text-white/50">
              {active
                ? `${status?.pairedDeviceCount ?? 0} 台已配对 · ${status?.onlineDeviceCount ?? 0} 台在线`
                : "默认不开放网络监听，开启后才能配对设备"}
            </span>
          </div>
        </div>
        {!status?.enabled && managed ? (
          <button
            type="button"
            onClick={() => onSetPendingAction({ kind: "enable" })}
            className="h-9 rounded-full bg-card px-4 text-[12px] font-semibold text-core transition hover:bg-core/10"
          >
            开启连接…
          </button>
        ) : active ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSetPendingAction({ kind: "pair" })}
              className="h-9 rounded-full bg-card px-4 text-[12px] font-semibold text-core transition hover:bg-core/10"
            >
              添加设备…
            </button>
            {status?.canManageListener && (
              <button
                type="button"
                onClick={() => onSetPendingAction({ kind: "disable" })}
                className="h-9 rounded-full bg-card/10 px-3.5 text-[12px] font-semibold text-white/72 transition hover:bg-card/15"
              >
                关闭
              </button>
            )}
          </div>
        ) : null}
      </section>

      {status?.startupError && (
        <p className="mt-3 rounded-xl bg-warning/10 px-3 py-2.5 text-[12px] text-warning ring-1 ring-warning/30">
          设备入口启动失败：{status.startupError}
        </p>
      )}
      {status?.mode === "agent-shared" && (
        <p className="mt-3 rounded-xl bg-signal/10 px-3 py-2.5 text-[12px] leading-4 text-signal ring-1 ring-signal/30">
          当前是开发模式连接：所有设备共用一份配对凭据，暂不能单独撤销某一台。
          正式安装的 ECHO OS 会为每台设备单独签发凭据。
        </p>
      )}

      {intent === "phone-mirror" && (
        <PhoneMirrorNotice devices={status?.devices ?? []} />
      )}

      <section
        data-testid="airdrop-continuity-bar"
        className="echo-glass-specular mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card/65 px-4 py-3 ring-1 ring-border"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            data-testid="desktop-runtime-badge"
            className="inline-flex items-center gap-1.5 rounded-full bg-core/12 px-2.5 py-1 text-[11px] font-semibold text-core ring-1 ring-core/25"
          >
            <LaptopIcon className="size-3.5" />
            {runtimeLabel}
          </span>
          <span className="text-[12px] text-muted-foreground">
            {clipSyncStatus || "跨端隔空剪贴板与 SuperHub 文件互传已就绪"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {echoBrowserStatus?.available && (
            <button
              type="button"
              data-testid="echo-browser-toggle-btn"
              disabled={togglingBrowser}
              onClick={() => void onToggleEchoBrowser()}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium ring-1 transition",
                echoBrowserStatus.running
                  ? "bg-core/15 text-core ring-core/35 hover:bg-core/20"
                  : "bg-card text-foreground ring-border hover:bg-accent",
              )}
            >
              <Globe2Icon className="size-3.5 text-core" />
              {echoBrowserStatus.running
                ? "Chromium 159 运行中 · 停止"
                : "启动 AI 浏览器"}
            </button>
          )}
          {kvmState && (
            <>
              <button
                type="button"
                data-testid="lan-kvm-toggle-btn"
                onClick={() => void onToggleLanKvm()}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium ring-1 transition",
                  kvmState.serverRunning
                    ? "bg-core/15 text-core ring-core/35"
                    : "bg-card text-foreground ring-border hover:bg-accent",
                )}
              >
                {kvmState.serverRunning
                  ? `LAN KVM :${kvmState.serverPort ?? ""} 运行中 · 停止`
                  : "开启跨平台键鼠穿越"}
              </button>
              <button
                type="button"
                data-testid="lan-kvm-pair-open-btn"
                onClick={onToggleShowKvmPairing}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-[11px] font-medium text-foreground ring-1 ring-border transition hover:bg-accent"
              >
                <QrCodeIcon className="size-3.5 text-core" />
                {kvmState.peer
                  ? `已控: ${kvmState.peer.name || kvmState.peer.host}`
                  : "键鼠配对"}
              </button>
            </>
          )}
          <button
            type="button"
            data-testid="toggle-auto-clipboard-btn"
            onClick={() => void onToggleAutoClipSync()}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium ring-1 transition",
              autoClipSync
                ? "bg-core/15 text-core ring-core/35"
                : "bg-card text-foreground ring-border hover:bg-accent",
            )}
          >
            自动同步剪贴板: {autoClipSync ? "开" : "关"}
          </button>
          <button
            type="button"
            data-testid="push-universal-clipboard-btn"
            onClick={() => void onPushUniversalClipboard()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-[11px] font-medium text-foreground ring-1 ring-border transition hover:bg-accent"
          >
            <ClipboardIcon className="size-3.5 text-core" />
            推送本机剪贴板
          </button>
          <button
            type="button"
            data-testid="open-superhub-airdrop-btn"
            onClick={() =>
              window.dispatchEvent(new CustomEvent(OPEN_EDGE_SUPERHUB_EVENT))
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-foreground shadow-sm transition hover:opacity-95"
          >
            <SparklesIcon className="size-3.5" />
            打开 SuperHub 隔空接收站
          </button>
        </div>
      </section>

      {kvmState && (showKvmPairing || kvmState.serverRunning || kvmState.peer) && (
        <section
          data-testid="lan-kvm-pairing-card"
          className="mt-3 grid gap-4 rounded-2xl border border-border bg-card/72 p-4 md:grid-cols-2"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <strong className="text-[13px] font-semibold">本机被控接收端</strong>
              <span className="text-[11px] text-muted-foreground">
                已接收事件 {kvmState.receivedCount ?? 0}
              </span>
            </div>
            {kvmState.serverRunning && kvmState.pairingUri ? (
              <div className="flex items-start gap-3 rounded-xl bg-background/70 p-2.5 ring-1 ring-border/70">
                <div className="shrink-0 rounded-lg bg-white p-1.5">
                  <QRCodeSVG value={kvmState.pairingUri} size={76} />
                </div>
                <div className="min-w-0 flex-1 space-y-1 text-[11px]">
                  <p className="truncate font-mono text-foreground">
                    {kvmState.localAddresses?.[0] || "127.0.0.1"}:
                    {kvmState.serverPort}
                  </p>
                  <p className="truncate font-mono text-muted-foreground">
                    {kvmState.pairingUri}
                  </p>
                  <button
                    type="button"
                    data-testid="lan-kvm-copy-uri-btn"
                    onClick={() =>
                      void onCopyRemoteValue(
                        "kvm-uri",
                        kvmState.pairingUri || "",
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-core/12 px-2 py-0.5 font-medium text-core hover:bg-core/18"
                  >
                    {remoteCopiedKey === "kvm-uri"
                      ? "已复制配对串"
                      : "复制配对 URI"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[12px] text-muted-foreground">
                点击上方“开启跨平台键鼠穿越”生成局域网配对 URI 与二维码，允许另一台 Echo OS 电脑滑屏跨入控制本机键鼠。
              </p>
            )}
          </div>

          <div data-testid="lan-kvm-peer-form" className="space-y-2">
            <div className="flex items-center justify-between">
              <strong className="text-[13px] font-semibold">
                控制另一台电脑（对端）
              </strong>
              {kvmState.peer && (
                <span className="rounded-full bg-core/12 px-2 py-0.5 text-[10px] font-semibold text-core">
                  已配对 {kvmState.peer.host}:{kvmState.peer.port}
                </span>
              )}
            </div>
            <input
              value={kvmPeerInput}
              onChange={(e) => onParsePairingUriInput(e.target.value)}
              placeholder="粘贴 echo-kvm://192.168.x.x:端口?token=..."
              aria-label="对端配对 URI"
              className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-[11px] outline-none focus:border-core"
            />
            <div className="grid grid-cols-3 gap-1.5">
              <input
                value={kvmPeerHost}
                onChange={(e) => onSetKvmPeerHost(e.target.value)}
                placeholder="局域网 IP"
                aria-label="对端 IP"
                className="h-7 rounded-lg border border-border bg-background px-2 text-[11px] outline-none focus:border-core"
              />
              <input
                value={kvmPeerPort}
                onChange={(e) => onSetKvmPeerPort(e.target.value)}
                placeholder="端口"
                aria-label="对端端口"
                className="h-7 rounded-lg border border-border bg-background px-2 text-[11px] outline-none focus:border-core"
              />
              <input
                value={kvmPeerToken}
                onChange={(e) => onSetKvmPeerToken(e.target.value)}
                placeholder="配对 Token"
                aria-label="对端 Token"
                className="h-7 rounded-lg border border-border bg-background px-2 text-[11px] outline-none focus:border-core"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="lan-kvm-connect-peer-btn"
                onClick={() => void onConnectKvmPeer()}
                className="inline-flex h-7 items-center rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground hover:opacity-95"
              >
                连接对端
              </button>
              <button
                type="button"
                data-testid="lan-kvm-ping-peer-btn"
                onClick={() => void onPingKvmPeer()}
                className="inline-flex h-7 items-center rounded-lg border border-border bg-card px-2.5 text-[11px] font-medium hover:bg-accent"
              >
                测试连通
              </button>
              {kvmState.peer && (
                <button
                  type="button"
                  data-testid="lan-kvm-disconnect-peer-btn"
                  onClick={() => void onDisconnectKvmPeer()}
                  className="inline-flex h-7 items-center rounded-lg bg-breach/12 px-2.5 text-[11px] font-medium text-breach hover:bg-breach/20"
                >
                  断开对端
                </button>
              )}
              {kvmPingResult && (
                <span className="text-[11px] text-muted-foreground">
                  {kvmPingResult}
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      <div className="mt-4 space-y-3">
        {status?.devices.length ? (
          status.devices.map((device) => (
            <DeviceCard
              key={device.id}
              device={device}
              onOpenPhoneMirror={onOpenPhoneMirror}
              onRevoke={() => onSetPendingAction({ kind: "revoke", device })}
            />
          ))
        ) : (
          <div className="grid min-h-44 place-items-center rounded-[20px] border border-dashed border-border bg-card/42 px-6 text-center">
            <div>
              <SmartphoneIcon className="mx-auto size-8 text-muted-foreground" />
              <strong className="mt-3 block text-[13px] text-muted-foreground">
                还没有已配对设备
              </strong>
              <p className="mt-1 text-[12px] text-muted-foreground">
                开启连接后，从“添加设备”创建配对邀请。
              </p>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
