import {
  CheckIcon,
  ClipboardIcon,
  ExternalLinkIcon,
  FileIcon,
  Globe2Icon,
  ImagesIcon,
  Link2Icon,
  LockKeyholeIcon,
  QrCodeIcon,
  RouterIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  UploadCloudIcon,
  WifiIcon,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import type {
  DeviceLinkStatus,
  PairingInvitation,
} from "@/appliance/device-link";
import type { DeviceSyncStatus } from "@/appliance/device-sync";
import { cn } from "@/lib/utils";
import {
  bytesLabel,
  timeLabel,
  type PendingAction,
} from "./device-link-panel-types";

export function PairSection({
  active,
  managed,
  invitation,
  copied,
  onSetCopied,
  onSetPendingAction,
}: {
  active: boolean;
  managed: boolean;
  invitation: PairingInvitation | null;
  copied: boolean;
  onSetCopied: (next: boolean) => void;
  onSetPendingAction: (action: PendingAction) => void;
}) {
  return (
    <div className="mt-5">
      {!active ? (
        <section className="rounded-[22px] bg-card/72 p-6 text-center ring-1 ring-border">
          <RouterIcon className="mx-auto size-9 text-muted-foreground" />
          <h2 className="mt-3 text-[15px] font-semibold">
            先开启局域网设备连接
          </h2>
          <p className="mx-auto mt-1 max-w-sm text-[12px] leading-5 text-muted-foreground">
            Echo 默认不开放额外端口。开启后，手机才能在同一 Wi-Fi
            中找到这台设备。
          </p>
          {managed && (
            <button
              type="button"
              onClick={() => onSetPendingAction({ kind: "enable" })}
              className="mt-4 h-9 rounded-full bg-primary px-5 text-[12px] font-semibold text-primary-foreground hover:bg-primary"
            >
              开启连接…
            </button>
          )}
        </section>
      ) : invitation ? (
        <section className="rounded-[22px] bg-card/78 p-6 shadow-sm ring-1 ring-border">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-[14px] bg-core/10 text-core">
              <CheckIcon className="size-5" />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold">配对邀请已创建</h2>
              <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                在 Echo Mobile 的“连接设备”中粘贴以下链接。
                {invitation.expiresAt
                  ? " 邀请将在 5 分钟后失效；首次连接后只绑定该设备。"
                  : " 当前是开发模式连接，链接使用共享设备凭据。"}
              </p>
            </div>
          </div>
          <div className="mt-5 rounded-[16px] bg-primary p-4 text-primary-foreground shadow-inner">
            <code className="block break-all text-[12px] leading-5 text-white/72">
              {invitation.connectString}
            </code>
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
              <span className="text-[12px] text-white/35">
                {invitation.credentialMode === "per-device"
                  ? `有效至 ${timeLabel(invitation.expiresAt)}`
                  : "共享凭据 · 仅开发兼容模式"}
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(invitation.connectString)
                    .then(() => {
                      onSetCopied(true);
                      window.setTimeout(() => onSetCopied(false), 1_500);
                    });
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card/12 px-3 text-[12px] font-semibold text-white transition hover:bg-card/18"
              >
                {copied ? (
                  <CheckIcon className="size-3.5" />
                ) : (
                  <ClipboardIcon className="size-3.5" />
                )}
                {copied ? "已复制" : "复制配对链接"}
              </button>
            </div>
          </div>
          <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-4 text-muted-foreground">
            <LockKeyholeIcon className="mt-0.5 size-3.5 shrink-0" />
            <span>
              配对链接包含设备凭据，请勿发送到群聊或公开网络。状态页与日志不会记录该链接。
              {invitation.deviceSync
                ? ` 自动备份入口已一并配置（${
                    invitation.deviceSync.transport === "tailnet-https"
                      ? "Tailscale 私网 HTTPS"
                      : "可信局域网"
                  }）。`
                : " 当前共享凭据模式不提供自动备份。"}
            </span>
          </p>
        </section>
      ) : (
        <section className="rounded-[22px] bg-card/72 p-6 text-center ring-1 ring-border">
          <Link2Icon className="mx-auto size-9 text-core" />
          <h2 className="mt-3 text-[15px] font-semibold">连接一台新设备</h2>
          <p className="mx-auto mt-1 max-w-md text-[12px] leading-5 text-muted-foreground">
            创建短时配对邀请。原生 Echo
            模式下，邀请只会绑定首次使用它的设备，之后可单独撤销。
          </p>
          <button
            type="button"
            onClick={() => onSetPendingAction({ kind: "pair" })}
            className="mt-4 h-9 rounded-full bg-primary px-5 text-[12px] font-semibold text-primary-foreground hover:bg-primary"
          >
            创建配对邀请…
          </button>
        </section>
      )}
    </div>
  );
}

export function SyncSection({
  syncStatus,
  onSetPendingAction,
}: {
  syncStatus: DeviceSyncStatus | null;
  onSetPendingAction: (action: PendingAction) => void;
}) {
  return (
    <div className="mt-5 space-y-4">
      <section
        data-echo-theme="graphite"
        className="rounded-[22px] bg-gradient-to-br from-[#1b1f25] to-[#0c0e11] p-5 text-foreground shadow-[0_18px_50px_rgba(0,0,0,.28)]"
      >
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-[16px] bg-card/14">
            <UploadCloudIcon className="size-6" />
          </span>
          <div>
            <span className="rounded-full bg-core/20 px-2.5 py-1 text-[12px] font-semibold text-core">
              服务端同步已就绪
            </span>
            <h2 className="mt-3 text-[18px] font-semibold">
              每台设备、每类内容单独授权
            </h2>
            <p className="mt-1 max-w-lg text-[12px] leading-5 text-white/62">
              手机凭据只可写入自己的备份目录。传输中断会从已保存位置继续；同名但内容不同的文件保留两份，不静默覆盖。
            </p>
          </div>
        </div>
      </section>

      {!syncStatus ? (
        <section className="rounded-[20px] bg-card/72 p-5 text-center ring-1 ring-border">
          <UploadCloudIcon className="mx-auto size-8 text-muted-foreground" />
          <strong className="mt-3 block text-[13px] text-muted-foreground">
            自动备份服务暂不可用
          </strong>
          <p className="mt-1 text-[12px] text-muted-foreground">
            请确认文件存储已经挂载，然后刷新状态。
          </p>
        </section>
      ) : !syncStatus.available ? (
        <section className="rounded-[20px] bg-warning/10 p-5 ring-1 ring-warning/30">
          <strong className="text-[13px] text-warning">
            开发模式连接下不能开启自动备份
          </strong>
          <p className="mt-1 text-[12px] leading-5 text-warning">
            共享凭据无法判断是哪台手机，也不能单独撤销。原生 Echo
            的一机一凭据模式才会开放写入。
          </p>
        </section>
      ) : syncStatus.devices.length ? (
        syncStatus.devices.map((device) => (
          <section
            key={device.id}
            className="rounded-[20px] bg-card/78 p-4 shadow-[0_10px_30px_rgba(51,65,85,.06)] ring-1 ring-border"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-[13px] bg-core/10 text-core">
                  <SmartphoneIcon className="size-4.5" />
                </span>
                <span className="min-w-0">
                  <strong className="block truncate text-[13px]">
                    {device.name}
                  </strong>
                  <small className="block truncate text-[12px] text-muted-foreground">
                    {device.id}
                  </small>
                </span>
              </div>
              <span
                className={cn(
                  "rounded-full px-2 py-1 text-[12px] font-semibold",
                  device.online
                    ? "bg-core/10 text-core"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {device.online ? "在线" : "离线可续传"}
              </span>
            </div>
            <div className="divide-y divide-border">
              {(
                [
                  ["photos", ImagesIcon, "照片", "相机照片与图片"],
                  ["files", FileIcon, "文件", "文档与其他文件"],
                ] as const
              ).map(([scope, Icon, label, description]) => {
                const enabled = device.grants[scope];
                const summary = device.summary[scope];
                return (
                  <div
                    key={scope}
                    className="flex items-center gap-3 py-3 first:pt-3 last:pb-0"
                  >
                    <span
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-xl",
                        scope === "photos"
                          ? "bg-breach/10 text-breach"
                          : "bg-warning/10 text-warning",
                      )}
                    >
                      <Icon className="size-4.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <strong className="text-[12px]">{label}</strong>
                        {summary.conflicts > 0 && (
                          <span className="rounded-full bg-warning/10 px-2 py-0.5 text-[12px] font-semibold text-warning">
                            {summary.conflicts} 个冲突已保留
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[12px] text-muted-foreground">
                        {enabled
                          ? `${summary.committed} 项 · ${bytesLabel(summary.bytes)}${summary.uploading ? ` · ${summary.uploading} 项续传中` : ""}`
                          : description}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`${enabled ? "关闭" : "开启"}${label}备份：${device.name}`}
                      onClick={() =>
                        onSetPendingAction({
                          kind: "sync",
                          device,
                          scope,
                          enabled: !enabled,
                        })
                      }
                      className={cn(
                        "h-8 rounded-full px-3 text-[12px] font-semibold transition",
                        enabled
                          ? "bg-core/10 text-core hover:bg-core/10"
                          : "bg-primary text-primary-foreground hover:bg-primary",
                      )}
                    >
                      {enabled ? "已开启" : "开启…"}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      ) : (
        <section className="rounded-[20px] border border-dashed border-border bg-card/42 p-6 text-center">
          <SmartphoneIcon className="mx-auto size-8 text-muted-foreground" />
          <strong className="mt-3 block text-[13px] text-muted-foreground">
            配对设备后再开启备份
          </strong>
          <p className="mt-1 text-[12px] text-muted-foreground">
            只有原生一机一凭据的设备才会出现在这里。
          </p>
        </section>
      )}

      <p className="flex items-start gap-1.5 px-1 text-[12px] leading-4 text-muted-foreground">
        <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0 text-core" />
        Echo 只保存自己的同步账本，不直接读写 Agent
        私有数据库。照片完成后会自动出现在照片库；移动端需使用本版本同步协议。
      </p>
    </div>
  );
}

export function RemoteAccessSection({
  status,
  remoteCopiedKey,
  onCopyRemoteValue,
}: {
  status: DeviceLinkStatus | null;
  remoteCopiedKey: string | null;
  onCopyRemoteValue: (key: string, value: string) => Promise<void>;
}) {
  const remote = status?.remoteAccess;
  const remoteConnected = !!remote?.available;
  return (
    <div className="mt-5 space-y-4">
      <section
        data-echo-theme="graphite"
        className="rounded-[22px] bg-gradient-to-br from-[#1b1f25] to-[#0c0e11] p-6 text-foreground shadow-[var(--echo-shadow-raised)]"
      >
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-[16px] bg-card/10">
            <Globe2Icon className="size-6 text-core" />
          </span>
          <div className="min-w-0 flex-1">
            <span
              className={cn(
                "rounded-full px-2.5 py-1 text-[12px] font-semibold",
                remoteConnected
                  ? "bg-core/20 text-core"
                  : remote?.configured
                    ? "bg-core/20 text-core"
                    : "bg-warning/20 text-warning",
              )}
            >
              {remoteConnected
                ? "私网已连接"
                : remote?.configured
                  ? "正在连接"
                  : "尚未配置"}
            </span>
            <h2 className="mt-3 text-[18px] font-semibold">
              {remoteConnected
                ? "已可从个人私网访问 Echo"
                : remote?.configured
                  ? `正在等待 ${remote?.provider === "wireguard" ? "WireGuard" : "Tailscale"} 完成授权`
                  : "当前只支持同一局域网"}
            </h2>
            <p className="mt-1 max-w-lg text-[12px] leading-5 text-white/55">
              {remoteConnected
                ? remote?.provider === "wireguard"
                  ? "Echo 桌面通过原生 WireGuard 加密隧道提供访问，不开放公网匿名入口。"
                  : "Echo 桌面通过 Tailscale 的 WireGuard 私网和 HTTPS 提供访问，不开放公网匿名入口。"
                : remote?.configured
                  ? `安全网关已经配置，但尚未取得可用的私网地址。请检查 ${remote?.provider === "wireguard" ? "WireGuard 隧道" : "Tailscale 授权"}和网络连接。`
                  : "Echo 还没有启用私有网络或云中继，因此外网下不会暴露这台设备，也不会把局域网连接误报成“远程访问”。"}
            </p>
            {remoteConnected && remote?.endpoint && (
              <a
                href={remote.endpoint}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-full bg-card px-4 text-[12px] font-semibold text-core transition hover:bg-core/10"
              >
                打开远程地址
                <ExternalLinkIcon className="size-3.5" />
              </a>
            )}
          </div>
        </div>
      </section>
      {remoteConnected && remote?.endpoint && (
        <section
          data-testid="remote-access-qr-card"
          className="flex flex-col gap-4 rounded-[20px] border border-border bg-card/85 p-5 sm:flex-row sm:items-center"
        >
          <div className="shrink-0 rounded-2xl border border-border/80 bg-white p-2.5 shadow-sm">
            <QRCodeSVG
              value={`${remote.endpoint.replace(/\/+$/, "")}/#/mobile`}
              size={108}
              bgColor="#ffffff"
              fgColor="#111827"
              includeMargin={false}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex items-center gap-2">
              <QrCodeIcon className="size-4 text-core" />
              <strong className="text-[13px] font-semibold text-foreground">
                手机端轻量入口 & WebDAV 无感相册同步
              </strong>
              {remote?.mode === "native" && (
                <span className="rounded-full bg-core/15 px-2 py-0.5 text-[10px] font-semibold text-core">
                  原生系统网关
                </span>
              )}
            </div>
            <div className="space-y-1.5 text-[12px]">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-1.5">
                <span className="truncate font-mono text-[11px] text-foreground">
                  手机 PWA: {`${remote.endpoint.replace(/\/+$/, "")}/#/mobile`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void onCopyRemoteValue(
                      "pwa",
                      `${remote.endpoint?.replace(/\/+$/, "")}/#/mobile`,
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-background px-2 py-1 text-[11px] font-medium text-foreground ring-1 ring-border hover:bg-muted cursor-pointer"
                >
                  {remoteCopiedKey === "pwa" ? (
                    <CheckIcon className="size-3 text-core" />
                  ) : (
                    <ClipboardIcon className="size-3" />
                  )}
                  {remoteCopiedKey === "pwa" ? "已复制" : "复制地址"}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-1.5">
                <span className="truncate font-mono text-[11px] text-foreground">
                  WebDAV: {`${remote.endpoint.replace(/\/+$/, "")}/webdav`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void onCopyRemoteValue(
                      "webdav",
                      `${remote.endpoint?.replace(/\/+$/, "")}/webdav`,
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-background px-2 py-1 text-[11px] font-medium text-foreground ring-1 ring-border hover:bg-muted cursor-pointer"
                >
                  {remoteCopiedKey === "webdav" ? (
                    <CheckIcon className="size-3 text-core" />
                  ) : (
                    <ClipboardIcon className="size-3" />
                  )}
                  {remoteCopiedKey === "webdav" ? "已复制" : "复制地址"}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
      {!remoteConnected && !remote?.configured && (
        <section
          data-testid="remote-access-quickstart"
          className="rounded-[18px] border border-border bg-card/80 p-4 space-y-2.5"
        >
          <div className="flex items-center gap-2">
            <QrCodeIcon className="size-4 text-core" />
            <strong className="text-[13px] font-semibold text-foreground">
              一分钟开启原生远程接入（WireGuard 扫码 / Tailscale）
            </strong>
          </div>
          <p className="text-[12px] text-muted-foreground">
            无需公网暴露，在主机终端运行以下任一一行命令即可启用安全私网与手机扫码入口：
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-1.5">
              <code className="truncate text-[11px] text-foreground">
                sudo echo-remote-gateway init-wireguard --endpoint &lt;域名:51820&gt; --client-name phone --qr
              </code>
              <button
                type="button"
                onClick={() =>
                  void onCopyRemoteValue(
                    "cmd-wg",
                    "sudo echo-remote-gateway init-wireguard --endpoint <域名:51820> --client-name phone --qr",
                  )
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-background px-2 py-1 text-[11px] font-medium text-foreground ring-1 ring-border hover:bg-muted cursor-pointer"
              >
                {remoteCopiedKey === "cmd-wg" ? "已复制" : "复制 WireGuard"}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-1.5">
              <code className="truncate text-[11px] text-foreground">
                sudo echo-remote-gateway enable-tailscale --hostname &lt;主机名&gt;.ts.net
              </code>
              <button
                type="button"
                onClick={() =>
                  void onCopyRemoteValue(
                    "cmd-ts",
                    "sudo echo-remote-gateway enable-tailscale --hostname <主机名>.ts.net",
                  )
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-background px-2 py-1 text-[11px] font-medium text-foreground ring-1 ring-border hover:bg-muted cursor-pointer"
              >
                {remoteCopiedKey === "cmd-ts" ? "已复制" : "复制 Tailscale"}
              </button>
            </div>
          </div>
        </section>
      )}
      <section className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-[18px] bg-card/75 p-4 ring-1 ring-border">
          <span className="grid size-9 place-items-center rounded-xl bg-core/10 text-core">
            <ShieldCheckIcon className="size-4.5" />
          </span>
          <strong className="mt-3 block text-[13px]">
            {remoteConnected ? "远程网页已经具备" : "现在已经具备"}
          </strong>
          <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
            {remoteConnected
              ? "桌面、文件管理和照片页面可通过个人 Tailnet 加密访问；入口仍受 ECHO 登录、Origin 防护和管理员审批保护。"
              : "管理员复核、短时邀请、一机一凭据、单设备撤销，以及每台设备的在线状态和能力上报。"}
          </p>
        </article>
        <article className="rounded-[18px] bg-card/75 p-4 ring-1 ring-border">
          <span className="grid size-9 place-items-center rounded-xl bg-core/10 text-core">
            <RouterIcon className="size-4.5" />
          </span>
          <strong className="mt-3 block text-[13px]">
            {remoteConnected ? "仍然保持边界" : "下一步还要补"}
          </strong>
          <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
            {remoteConnected
              ? remote?.features.fileSync && remote.features.photoSync
                ? "手机控制端口仍只在局域网开放；已授权设备可通过 Tailnet HTTPS 断点备份文件与照片。"
                : "手机控制端口仍只在局域网开放；当前远程网关还未挂载设备备份接口。"
              : "Tailscale 私网或受控中继、HTTPS、外网可达性检测，以及文件与照片的断点同步。"}
          </p>
        </article>
      </section>
      <p className="flex items-center gap-1.5 px-1 text-[12px] text-muted-foreground">
        <WifiIcon className="size-3.5" />
        {remoteConnected
          ? "远程桌面：WireGuard + HTTPS · 设备配对：局域网凭据认证"
          : `设备配对：${status?.transport.protocol ?? "websocket"} · 凭据认证 · ${status?.transport.encrypted ? "已加密" : "局域网未加密"}`}
      </p>
    </div>
  );
}
