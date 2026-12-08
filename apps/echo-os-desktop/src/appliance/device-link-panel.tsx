import { DeviceTaskSection } from "./device-task-panel";
import { PhoneTransferList } from "./phone-transfer-list";
import {
  useDeviceDirectory,
  publishDeviceStatus,
  refreshDeviceDirectory,
} from "./device-directory";
import { useEffect, useMemo, useState } from "react";
import {
  Globe2Icon,
  Link2Icon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  UploadCloudIcon,
} from "lucide-react";

import { requestHighRiskApproval } from "@/appliance/approval";
import {
  createPairingInvitation,
  disableDeviceLink,
  enableDeviceLink,
  revokeLinkedDevice,
  type LinkedDevice,
  type PairingInvitation,
} from "@/appliance/device-link";
import {
  fetchDeviceSyncStatus,
  setDeviceSyncScope,
  type DeviceSyncStatus,
} from "@/appliance/device-sync";
import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import {
  SystemAppFrame,
  useInSystemAppWindow,
  SystemAppTrafficLights,
} from "@/appliance/system-app-window";
import { cn } from "@/lib/utils";
import { useNativeContinuity } from "./device-link-panel-continuity";
import { DevicesSection } from "./device-link-panel-devices";
import {
  PairSection,
  RemoteAccessSection,
  SyncSection,
} from "./device-link-panel-sections";
import {
  deviceName,
  type DeviceLinkSection,
  type PendingAction,
} from "./device-link-panel-types";

export function DeviceLinkPanel({
  open,
  intent = "devices",
  onClose,
  onOpenPhoneMirror,
}: {
  open: boolean;
  /** 从「手机镜像」打开时先说明有没有可以镜像的手机。 */
  intent?: "devices" | "phone-mirror";
  onClose: () => void;
  onOpenPhoneMirror?: (device: LinkedDevice) => void;
}) {
  const inWindow = useInSystemAppWindow();
  const [section, setSection] = useState<DeviceLinkSection>("devices");
  const directory = useDeviceDirectory(open);
  const status = directory.status;
  const setStatus = publishDeviceStatus;
  const [syncStatus, setSyncStatus] = useState<DeviceSyncStatus | null>(null);
  const [invitation, setInvitation] = useState<PairingInvitation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const continuity = useNativeContinuity();

  const refresh = () => {
    setLoading(true);
    setError(null);
    return Promise.all([
      refreshDeviceDirectory(),
      fetchDeviceSyncStatus().catch(() => null),
    ])
      .then(([, nextSyncStatus]) => {
        setSyncStatus(nextSyncStatus);
      })
      .catch((reason) => {
        setError(
          reason instanceof Error ? reason.message : "无法读取设备连接状态",
        );
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!open) return;
    setSection("devices");
    setInvitation(null);
    setCopied(false);
    void refresh();
    void continuity.refreshNativeContinuity();
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const approvalCopy = useMemo(() => {
    if (!pendingAction) return null;
    if (pendingAction.kind === "enable") {
      return {
        title: "开启局域网设备连接",
        description:
          "Echo 将在局域网开放一个经过配对凭据保护的设备入口，用于连接你的手机或其他终端。",
        target: "仅同一局域网 · 端口 8765",
        confirm: "确认开启",
        destructive: false,
      };
    }
    if (pendingAction.kind === "disable") {
      return {
        title: "关闭设备连接",
        description: "所有当前设备连接会断开，之后需要重新开启才能连接。",
        target: "局域网设备入口",
        confirm: "关闭连接",
        destructive: true,
      };
    }
    if (pendingAction.kind === "pair") {
      return {
        title: "创建配对邀请",
        description:
          "邀请包含设备访问凭据，只应复制到你本人持有的 Echo Mobile。",
        target: "一台新设备",
        confirm: "创建邀请",
        destructive: false,
      };
    }
    if (pendingAction.kind === "sync") {
      const scopeName = pendingAction.scope === "photos" ? "照片" : "文件";
      return {
        title: `${pendingAction.enabled ? "开启" : "关闭"}${scopeName}自动备份`,
        description: pendingAction.enabled
          ? `允许 ${pendingAction.device.name} 使用自己的设备凭据，将${scopeName}写入专属目录。`
          : `停止这台设备的${scopeName}备份；已安全落盘的内容不会删除。`,
        target: pendingAction.device.name,
        confirm: pendingAction.enabled ? "确认开启" : "停止备份",
        destructive: !pendingAction.enabled,
      };
    }
    return {
      title: "移除已配对设备",
      description: "该设备的凭据将立即失效，在线连接也会断开。",
      target: deviceName(pendingAction.device),
      confirm: "移除设备",
      destructive: true,
    };
  }, [pendingAction]);

  const runApprovedAction = async (password: string) => {
    if (!pendingAction) return;
    if (pendingAction.kind === "enable") {
      const approval = await requestHighRiskApproval(
        "device-link.enable",
        "lan",
        password,
      );
      setStatus(await enableDeviceLink(approval.approvalToken));
      setPendingAction(null);
      return;
    }
    if (pendingAction.kind === "disable") {
      const approval = await requestHighRiskApproval(
        "device-link.disable",
        "lan",
        password,
      );
      setStatus(await disableDeviceLink(approval.approvalToken));
      setInvitation(null);
      setPendingAction(null);
      return;
    }
    if (pendingAction.kind === "pair") {
      const approval = await requestHighRiskApproval(
        "device-link.pair",
        "lan",
        password,
      );
      setInvitation(await createPairingInvitation(approval.approvalToken));
      setSection("pair");
      setPendingAction(null);
      return;
    }
    if (pendingAction.kind === "sync") {
      const { device, scope, enabled } = pendingAction;
      const approval = await requestHighRiskApproval(
        `device-sync.${scope}.${enabled ? "enable" : "disable"}`,
        device.id,
        password,
      );
      setSyncStatus(
        await setDeviceSyncScope(
          device.id,
          scope,
          enabled,
          approval.approvalToken,
        ),
      );
      setPendingAction(null);
      return;
    }
    const deviceId = pendingAction.device.id;
    const approval = await requestHighRiskApproval(
      "device-link.device.revoke",
      deviceId,
      password,
    );
    setStatus(await revokeLinkedDevice(deviceId, approval.approvalToken));
    setPendingAction(null);
  };

  if (!open) return null;

  const managed = status?.mode === "echo-managed";
  const active = !!status?.enabled && !!status?.listenerActive;

  return (
    <SystemAppFrame
      label="设备连接"
      onClose={onClose}
      backdropButtonLabel="关闭设备连接"
      overlayClassName="absolute inset-0 z-[82] grid place-items-center bg-scrim/22 px-5 pb-20 pt-10 backdrop-blur-[5px]"
      className="relative flex h-[min(620px,calc(100vh-120px))] w-[min(920px,calc(100vw-34px))] overflow-hidden rounded-[24px] border border-border bg-background/94 text-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-3xl"
      windowClassName="relative flex size-full overflow-hidden bg-background text-foreground"
      trailing={
        <HighRiskApprovalDialog
          open={!!pendingAction}
          title={approvalCopy?.title ?? "确认设备连接操作"}
          description={approvalCopy?.description ?? "请输入管理员密码继续。"}
          targetLabel={approvalCopy?.target}
          confirmLabel={approvalCopy?.confirm}
          destructive={approvalCopy?.destructive}
          onCancel={() => setPendingAction(null)}
          onConfirm={runApprovedAction}
        />
      }
    >
      <aside className="relative w-56 shrink-0 border-r border-border bg-card/44 px-3 py-4">
        <div className="mb-5 flex items-center justify-between px-1">
          <div className="flex gap-2">
            {inWindow ? (
              <span aria-hidden className="block h-3 w-11" />
            ) : (
              <SystemAppTrafficLights closeLabel="关闭" onClose={onClose} />
            )}
          </div>
        </div>
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-card/72 p-3 ring-1 ring-border">
          <span className="grid size-10 place-items-center rounded-[14px] bg-primary text-primary-foreground shadow-sm">
            <Link2Icon className="size-5" />
          </span>
          <span className="min-w-0">
            <strong className="block text-[13px]">设备连接</strong>
            <small className="mt-0.5 block text-[12px] text-muted-foreground">
              {active
                ? `${status?.onlineDeviceCount ?? 0} 台在线`
                : "当前未开启"}
            </small>
          </span>
        </div>
        {(
          [
            ["devices", SmartphoneIcon, "我的设备"],
            ["pair", PlusIcon, "添加设备"],
            ["sync", UploadCloudIcon, "自动备份"],
            ["remote", Globe2Icon, "远程访问"],
          ] as const
        ).map(([id, Icon, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSection(id)}
            className={cn(
              "mt-1 flex h-9 w-full items-center gap-2 rounded-xl px-3 text-left text-[12px] font-medium transition",
              section === id
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-card/70",
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
        <div className="absolute bottom-4 left-3 right-3 rounded-xl bg-card/45 px-3 py-2.5 text-[12px] leading-4 text-muted-foreground ring-1 ring-border">
          <span className="flex items-center gap-1.5 font-semibold text-muted-foreground">
            <ShieldCheckIcon className="size-3.5 text-core" />
            配对凭据受保护
          </span>
          状态页不会显示设备密钥；新增、关闭和移除均需管理员复核。
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto px-7 py-6">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-tight">
              {section === "devices"
                ? "我的设备"
                : section === "pair"
                  ? "添加设备"
                  : section === "sync"
                    ? "自动备份"
                    : "远程访问"}
            </h1>
            <p className="mt-1 text-[12px] text-muted-foreground">
              {section === "remote"
                ? "查看公网连接能力与当前安全边界"
                : section === "sync"
                  ? "按设备分别授权照片与文件，断点续传且不覆盖冲突版本"
                  : "连接手机与其他个人终端"}
            </p>
          </div>
          <button
            type="button"
            aria-label="刷新设备连接状态"
            disabled={loading}
            onClick={() => void refresh()}
            className="grid size-9 place-items-center rounded-full bg-card/72 text-muted-foreground shadow-sm ring-1 ring-border transition hover:bg-card disabled:opacity-50"
          >
            <RefreshCwIcon
              className={cn("size-4", loading && "animate-spin")}
            />
          </button>
        </header>

        {(error || directory.error) && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-breach/10 px-3 py-2.5 text-xs text-breach ring-1 ring-breach/30"
          >
            {error}
          </p>
        )}

        {loading && !status ? (
          <div className="grid min-h-72 place-items-center text-sm text-muted-foreground">
            <span className="flex items-center gap-2">
              <Loader2Icon className="size-5 animate-spin" /> 正在读取设备连接…
            </span>
          </div>
        ) : section === "devices" ? (
          <DevicesSection
            status={status}
            active={active}
            managed={managed}
            intent={intent}
            runtimeLabel={continuity.runtimeLabel}
            clipSyncStatus={continuity.clipSyncStatus}
            echoBrowserStatus={continuity.echoBrowserStatus}
            togglingBrowser={continuity.togglingBrowser}
            autoClipSync={continuity.autoClipSync}
            kvmState={continuity.kvmState}
            showKvmPairing={continuity.showKvmPairing}
            remoteCopiedKey={continuity.remoteCopiedKey}
            kvmPeerInput={continuity.kvmPeerInput}
            kvmPeerHost={continuity.kvmPeerHost}
            kvmPeerPort={continuity.kvmPeerPort}
            kvmPeerToken={continuity.kvmPeerToken}
            kvmPingResult={continuity.kvmPingResult}
            onSetPendingAction={setPendingAction}
            onOpenPhoneMirror={onOpenPhoneMirror}
            onToggleEchoBrowser={continuity.toggleEchoBrowser}
            onToggleLanKvm={continuity.toggleLanKvm}
            onToggleShowKvmPairing={() =>
              continuity.setShowKvmPairing((v) => !v)
            }
            onToggleAutoClipSync={continuity.toggleAutoClipSync}
            onPushUniversalClipboard={continuity.pushUniversalClipboard}
            onCopyRemoteValue={continuity.copyRemoteValue}
            onParsePairingUriInput={continuity.parsePairingUriInput}
            onSetKvmPeerHost={continuity.setKvmPeerHost}
            onSetKvmPeerPort={continuity.setKvmPeerPort}
            onSetKvmPeerToken={continuity.setKvmPeerToken}
            onConnectKvmPeer={continuity.handleConnectKvmPeer}
            onPingKvmPeer={continuity.handlePingKvmPeer}
            onDisconnectKvmPeer={continuity.handleDisconnectKvmPeer}
          />
        ) : section === "pair" ? (
          <PairSection
            active={active}
            managed={managed}
            invitation={invitation}
            copied={copied}
            onSetCopied={setCopied}
            onSetPendingAction={setPendingAction}
          />
        ) : section === "sync" ? (
          <SyncSection
            syncStatus={syncStatus}
            onSetPendingAction={setPendingAction}
          />
        ) : (
          <RemoteAccessSection
            status={status}
            remoteCopiedKey={continuity.remoteCopiedKey}
            onCopyRemoteValue={continuity.copyRemoteValue}
          />
        )}
        {directory.nearby
          .filter(
            (nearby) =>
              !status?.devices.some((device) => device.id === nearby.id),
          )
          .map((device) => (
            <p key={device.id} className="mx-4 rounded-xl border p-3 text-xs">
              {device.name} · 附近待配对 · {device.address}
              <br />
              创建配对邀请并在目标手机确认后连接。
            </p>
          ))}
        <DeviceTaskSection />
        <details className="m-4">
          <summary className="cursor-pointer text-sm">全部文件传输</summary>
          <PhoneTransferList />
        </details>
      </main>
    </SystemAppFrame>
  );
}
