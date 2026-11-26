import { useEffect, useState } from "react";
import { FoldersIcon, Loader2Icon, RefreshCwIcon, ExternalLinkIcon } from "lucide-react";

import { fetchEchoAccounts, type EchoAccountDirectory } from "@/appliance/accounts";
import {
  fetchOmvDlnaStatus,
  fetchOmvFilesystems,
  fetchOmvSharingOverview,
  fetchOmvStatus,
  fetchOmvTimeMachineStatus,
  fetchOmvWebDavStatus,
  type OmvDlnaStatus,
  type OmvFilesystem,
  type OmvSharingOverview,
  type OmvStatus,
  type OmvTimeMachineStatus,
  type OmvWebDavStatus,
} from "@/appliance/omv";
import { SharingAccessEditors } from "@/appliance/sharing/sharing-access-editors";
import { SharingAccountsSection } from "@/appliance/sharing/sharing-accounts-section";
import { SharingApprovalDialogs } from "@/appliance/sharing/sharing-approval-dialogs";
import { SharingFoldersSection } from "@/appliance/sharing/sharing-folders-section";
import { sharingUnavailableGuidance } from "@/appliance/sharing/sharing-helpers";
import { SharingOverviewCards } from "@/appliance/sharing/sharing-overview-cards";
import { SharingServiceEditors } from "@/appliance/sharing/sharing-service-editors";
import { useSharingAccountState } from "@/appliance/sharing/use-sharing-account-state";
import { useSharingFolderState } from "@/appliance/sharing/use-sharing-folder-state";
import { useSharingProtocolState } from "@/appliance/sharing/use-sharing-protocol-state";

export function OmvSharingPanel() {
  const [reloadKey, setReloadKey] = useState(0);
  const [status, setStatus] = useState<OmvStatus | null>(null);
  const [overview, setOverview] = useState<OmvSharingOverview | null>(null);
  const [timeMachine, setTimeMachine] = useState<OmvTimeMachineStatus | null>(null);
  const [dlna, setDlna] = useState<OmvDlnaStatus | null>(null);
  const [webdav, setWebDav] = useState<OmvWebDavStatus | null>(null);
  const [echoAccounts, setEchoAccounts] = useState<EchoAccountDirectory | null>(null);
  const [filesystems, setFilesystems] = useState<OmvFilesystem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const folders = useSharingFolderState({ status, setError, setReloadKey });
  const protocols = useSharingProtocolState({
    status,
    overview,
    filesystems,
    timeMachine,
    dlna,
    webdav,
    setError,
    setReloadKey,
  });
  const accounts = useSharingAccountState({ overview, setError, setReloadKey });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    folders.resetFolderAndPrivilegeState();
    protocols.resetProtocolState();
    accounts.resetAccountState();
    fetchEchoAccounts()
      .then((directory) => {
        if (alive) setEchoAccounts(directory);
      })
      .catch(() => {
        if (alive) setEchoAccounts(null);
      });
    fetchOmvStatus()
      .then(async (nextStatus) => {
        if (!alive) return;
        setStatus(nextStatus);
        if (!nextStatus.available) {
          setOverview(null);
          setFilesystems([]);
          setTimeMachine(null);
          setDlna(null);
          setWebDav(null);
          return;
        }
        const [
          nextOverview,
          nextFilesystems,
          nextTimeMachine,
          nextDlna,
          nextWebDav,
        ] = await Promise.all([
          fetchOmvSharingOverview(),
          fetchOmvFilesystems(),
          nextStatus.capabilities?.includes("smb.time-machine.desired.v1")
            ? fetchOmvTimeMachineStatus()
            : Promise.resolve(null),
          nextStatus.capabilities?.includes("media.dlna-share.desired.v1")
            ? fetchOmvDlnaStatus()
            : Promise.resolve(null),
          nextStatus.capabilities?.includes("sharing.webdav.gateway.desired.v1")
            ? fetchOmvWebDavStatus()
            : Promise.resolve(null),
        ]);
        if (alive) {
          setOverview(nextOverview);
          setFilesystems(nextFilesystems);
          setTimeMachine(nextTimeMachine);
          setDlna(nextDlna);
          setWebDav(nextWebDav);
          protocols.syncQuotaDefaults(nextFilesystems, nextOverview);
          folders.syncFolderMountRef(nextOverview);
        }
      })
      .catch((reason) => {
        if (alive) {
          setOverview(null);
          setFilesystems([]);
          setTimeMachine(null);
          setDlna(null);
          setWebDav(null);
          setError(
            reason instanceof Error ? reason.message : "无法读取共享与用户状态",
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  return (
    <>
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight">
            共享与用户
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            查看 SMB / NFS / Time Machine、NAS 账户和共享权限
          </p>
        </div>
        <button
          type="button"
          onClick={() => setReloadKey((value) => value + 1)}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground shadow-sm transition hover:bg-background disabled:opacity-50"
        >
          <RefreshCwIcon
            className={`size-3.5 ${loading ? "animate-spin" : ""}`}
          />
          刷新
        </button>
      </header>

      <section className="mt-6 flex items-center gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
          {loading ? (
            <Loader2Icon className="size-5 animate-spin" />
          ) : (
            <FoldersIcon className="size-5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">
            {loading
              ? "正在读取存储配置…"
              : status?.available
                ? "存储面为本机原生平面（系统账号 + Samba/ZFS）"
                : "共享管理暂不可用"}
          </h2>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            {!loading && !status?.available
              ? sharingUnavailableGuidance(status)
              : "Echo 展示脱敏概览，可在现有可写卷上安全新建基础共享文件夹，并为其预览和应用简单私有 SMB / NFS / Time Machine 规则、普通家庭账户/组、受限成员密码重置及已有用户/组访问权限；原生登记共享目录还可管理根目录 POSIX ACL。其他账户修改/删除、递归 ACL 和复杂协议配置仍保持关闭。"}
          </p>
        </div>
        {status?.adminUrl && (
          <a
            href={status.adminUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition hover:bg-primary"
          >
            在本机管理
            <ExternalLinkIcon className="size-3.5" />
          </a>
        )}
      </section>

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-breach/10 px-4 py-3 text-xs text-breach"
        >
          {error}
        </p>
      )}

      {!loading && status?.available && !status.adminUrl && (
        <p className="mt-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs text-warning">
          已能查看配置；原生存储面的专用管理入口暂未开通。
        </p>
      )}

      {overview && (
        <>
          <SharingOverviewCards
            overview={overview}
            timeMachine={timeMachine}
            dlna={dlna}
            webdav={webdav}
            beginWebDavControl={protocols.beginWebDavControl}
          />
          <SharingServiceEditors
            overview={overview}
            webdav={webdav}
            protocols={protocols}
          />
          <SharingAccessEditors
            status={status}
            overview={overview}
            folders={folders}
            protocols={protocols}
          />
          <SharingFoldersSection
            status={status}
            overview={overview}
            timeMachine={timeMachine}
            dlna={dlna}
            setReloadKey={setReloadKey}
            folders={folders}
            protocols={protocols}
          />
          <SharingAccountsSection
            status={status}
            overview={overview}
            echoAccounts={echoAccounts}
            accounts={accounts}
          />
        </>
      )}
      <SharingApprovalDialogs
        folders={folders}
        protocols={protocols}
        accounts={accounts}
      />
    </>
  );
}
