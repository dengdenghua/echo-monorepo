import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import {
  permissionLabel,
} from "@/appliance/sharing/sharing-helpers";
import type { SharingFolderState } from "@/appliance/sharing/use-sharing-folder-state";
import type { SharingProtocolState } from "@/appliance/sharing/use-sharing-protocol-state";
import type { SharingAccountState } from "@/appliance/sharing/use-sharing-account-state";

export function SharingApprovalDialogs({
  folders,
  protocols,
  accounts,
}: {
  folders: SharingFolderState;
  protocols: SharingProtocolState;
  accounts: SharingAccountState;
}) {
  const {
    privilegePlan,
    privilegeApprovalOpen,
    setPrivilegeApprovalOpen,
    folderPlan,
    folderApprovalOpen,
    setFolderApprovalOpen,
    folderDetachPlan,
    folderDetachApprovalOpen,
    setFolderDetachApprovalOpen,
    folderRenamePlan,
    folderRenameApprovalOpen,
    setFolderRenameApprovalOpen,
    folderDeletePlan,
    folderDeleteApprovalOpen,
    setFolderDeleteApprovalOpen,
    confirmPrivilegeChange,
    confirmSharedFolder,
    confirmSharedFolderRename,
    confirmSharedFolderDetach,
    confirmSharedFolderDelete,
  } = folders;
  const {
    editingFolder,
    plan,
    approvalOpen,
    setApprovalOpen,
    editingTimeMachineFolder,
    timeMachinePlan,
    timeMachineApprovalOpen,
    setTimeMachineApprovalOpen,
    editingDlnaFolder,
    dlnaPlan,
    dlnaApprovalOpen,
    setDlnaApprovalOpen,
    webdavPlan,
    webdavApprovalOpen,
    setWebDavApprovalOpen,
    editingNfsFolder,
    nfsPlan,
    nfsApprovalOpen,
    setNfsApprovalOpen,
    nfsRemovePlan,
    nfsRemoveApprovalOpen,
    setNfsRemoveApprovalOpen,
    quotaPlan,
    quotaApprovalOpen,
    setQuotaApprovalOpen,
    confirmSmbChange,
    confirmTimeMachineChange,
    confirmDlnaChange,
    confirmWebDavChange,
    confirmNfsChange,
    confirmNfsRemove,
    confirmQuotaChange,
  } = protocols;
  const {
    groupPlan,
    groupApprovalOpen,
    setGroupApprovalOpen,
    userPlan,
    userApprovalOpen,
    setUserApprovalOpen,
    passwordPlan,
    passwordApprovalOpen,
    setPasswordApprovalOpen,
    echoPassword,
    setEchoPassword,
    echoLinkPlan,
    echoLinkApprovalOpen,
    setEchoLinkApprovalOpen,
    echoLifecycleMember,
    echoLifecyclePlan,
    echoStatusDesired,
    echoStatusApprovalOpen,
    setEchoStatusApprovalOpen,
    echoUnlinkDesired,
    echoUnlinkApprovalOpen,
    setEchoUnlinkApprovalOpen,
    setEchoReplacementPassword,
    setEchoReplacementConfirm,
    echoPasswordDesired,
    echoPasswordApprovalOpen,
    setEchoPasswordApprovalOpen,
    confirmGroup,
    clearUserPreviewSecret,
    confirmUser,
    clearPasswordResetSecret,
    confirmPasswordReset,
    clearEchoLinkSecret,
    confirmEchoLink,
    confirmEchoStatus,
    confirmEchoUnlink,
    confirmEchoPasswordReset,
    setEchoLifecyclePlan,
    setEchoStatusDesired,
    setEchoUnlinkDesired,
    setEchoPasswordDesired,
  } = accounts;
  return (
    <>
      <HighRiskApprovalDialog
        open={echoLinkApprovalOpen && Boolean(echoLinkPlan)}
        title="开通 ECHO 家庭登录"
        description="Echo 只会为这个现有存储成员创建独立的本地登录和 Agent 身份映射；不会读取或复用 NAS / SMB 密码，也不会修改系统账号。"
        targetLabel={
          echoLinkPlan
            ? `${echoLinkPlan.account.displayName} · ${echoLinkPlan.account.username} · ${echoLinkPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认开通 ECHO 登录"
        onCancel={() => {
          setEchoLinkApprovalOpen(false);
          clearEchoLinkSecret();
        }}
        onConfirm={confirmEchoLink}
      />
      <HighRiskApprovalDialog
        open={echoStatusApprovalOpen && Boolean(echoStatusDesired)}
        title={
          echoStatusDesired?.active
            ? "启用 ECHO 家庭登录"
            : "停用 ECHO 家庭登录"
        }
        description={
          echoStatusDesired?.active
            ? "重新开放该成员的 ECHO 登录；之前签发的会话仍保持失效，需要使用现有 ECHO 密码重新登录。"
            : "立即阻止该成员继续登录 Echo，并撤销其现有网页、Bearer 和 WebSocket 会话；不会删除系统账号或 NAS 数据。"
        }
        targetLabel={
          echoLifecyclePlan
            ? `${echoLifecycleMember} · ${echoLifecyclePlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel={
          echoStatusDesired?.active ? "确认启用 Echo" : "确认停用 Echo"
        }
        onCancel={() => {
          setEchoStatusApprovalOpen(false);
          setEchoStatusDesired(null);
          setEchoLifecyclePlan(null);
        }}
        onConfirm={confirmEchoStatus}
      />
      <HighRiskApprovalDialog
        open={echoPasswordApprovalOpen && Boolean(echoPasswordDesired)}
        title="重置 ECHO 家庭登录密码"
        description="只替换该成员的 ECHO 登录密码并立即撤销其现有会话；不会修改或读取 存储面、SMB 密码，密码不会出现在计划、响应或审计中。"
        targetLabel={
          echoLifecyclePlan
            ? `${echoLifecycleMember} · ${echoLifecyclePlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认重置 ECHO 密码"
        onCancel={() => {
          setEchoPasswordApprovalOpen(false);
          setEchoReplacementPassword("");
          setEchoReplacementConfirm("");
          setEchoPasswordDesired(null);
          setEchoLifecyclePlan(null);
        }}
        onConfirm={confirmEchoPasswordReset}
      />
      <HighRiskApprovalDialog
        open={echoUnlinkApprovalOpen && Boolean(echoUnlinkDesired)}
        title="移除 ECHO 家庭登录"
        description="移除已停用成员的 Echo 本地登录和 Agent 身份映射。系统账号、SMB 密码、共享权限及 NAS 文件不会删除；以后可重新开通并设置新的 ECHO 密码。"
        targetLabel={
          echoLifecyclePlan
            ? `${echoLifecycleMember} · ${echoLifecyclePlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认移除 ECHO 登录"
        onCancel={() => {
          setEchoUnlinkApprovalOpen(false);
          setEchoUnlinkDesired(null);
          setEchoLifecyclePlan(null);
        }}
        onConfirm={confirmEchoUnlink}
      />
      <HighRiskApprovalDialog
        open={groupApprovalOpen && Boolean(groupPlan)}
        title="创建 NAS 用户组"
        description="Echo 将创建一个初始成员为空的普通 系统用户组并回读验证；不会修改系统组、已有组或文件权限。失败时只回滚本次尚未使用的新组。"
        targetLabel={
          groupPlan
            ? `${groupPlan.desired.name} · ${groupPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认创建用户组"
        onCancel={() => setGroupApprovalOpen(false)}
        onConfirm={confirmGroup}
      />
      <HighRiskApprovalDialog
        open={userApprovalOpen && Boolean(userPlan)}
        title="创建家庭成员账号"
        description="Echo 将创建禁用命令行登录、无 SSH 密钥和无邮箱的普通存储用户，并加入预览中的普通组。成员密码只用于本次创建，不会出现在计划、响应或审计；取消或失败后会从界面清除。"
        targetLabel={
          userPlan
            ? `${userPlan.desired.displayName} · ${userPlan.desired.name} · ${userPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认创建家庭成员"
        onCancel={() => {
          setUserApprovalOpen(false);
          clearUserPreviewSecret();
        }}
        onConfirm={confirmUser}
      />
      <HighRiskApprovalDialog
        open={passwordApprovalOpen && Boolean(passwordPlan)}
        title="重置家庭成员密码"
        description="Echo 将通过秘密宿主通道替换这个受限存储用户的系统与 SMB 密码，并回读确认账号、用户组、nologin、邮箱和 SSH 边界没有变化。密码一旦被存储面接受便无法自动恢复旧值；结果不确定时请使用新密码重新预览并验证登录。"
        targetLabel={
          passwordPlan
            ? `${passwordPlan.desired.name} · ${passwordPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认重置成员密码"
        onCancel={() => {
          setPasswordApprovalOpen(false);
          clearPasswordResetSecret();
        }}
        onConfirm={confirmPasswordReset}
      />
      <HighRiskApprovalDialog
        open={privilegeApprovalOpen && Boolean(privilegePlan)}
        title="应用共享访问权限"
        description={
          privilegePlan?.safety.filesystemAcl === "accessAndDefaultOnly"
            ? "Echo 只会更新所选共享根目录上该用户或组的访问 ACL 与默认 ACL，不递归修改已有文件或内容。失败时会恢复整份原 ACL 并回读验证。"
            : "Echo 只会更新所选已有用户或组在这个共享文件夹上的共享服务权限，并按需部署 Samba/Rsync 配置；不会修改文件系统 ACL、递归权限或文件内容。失败时会恢复原权限并回读验证。"
        }
        targetLabel={
          privilegePlan
            ? [
                privilegePlan.sharedFolder.name,
                privilegePlan.principal.name,
                `${permissionLabel[privilegePlan.principal.before]} → ${permissionLabel[privilegePlan.principal.after]}`,
                privilegePlan.planId.slice(0, 12),
              ].join(" · ")
            : undefined
        }
        confirmLabel="确认应用权限"
        onCancel={() => setPrivilegeApprovalOpen(false)}
        onConfirm={confirmPrivilegeChange}
      />
      <HighRiskApprovalDialog
        open={folderApprovalOpen && Boolean(folderPlan)}
        title={
          folderPlan?.operation === "update"
            ? "更新共享文件夹备注"
            : "创建共享文件夹"
        }
        description={
          folderPlan?.operation === "update"
            ? "Echo 只会更新已登记共享文件夹的备注，不改名、不移动目录、不修改权限，也不删除目录或其中的数据。"
            : "Echo 将在所选可写卷上按名称创建同名相对目录，固定使用 users 组 2770 权限并回读验证。失败回滚只移除共享配置，不删除目录或其中的数据。"
        }
        targetLabel={
          folderPlan
            ? `${folderPlan.target.label || "未命名卷"} · ${folderPlan.desired.name}/ · ${folderPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel={
          folderPlan?.operation === "update" ? "确认更新备注" : "确认创建"
        }
        onCancel={() => setFolderApprovalOpen(false)}
        onConfirm={confirmSharedFolder}
      />
      <HighRiskApprovalDialog
        open={folderRenameApprovalOpen && Boolean(folderRenamePlan)}
        title="重命名共享文件夹"
        description="Echo 只在同一已挂载可写卷内重命名目录，并保留文件、POSIX ACL 与共享 UUID；若存在 SMB/NFS 规则会拒绝预览。目录或注册表写入失败时会一并回滚。"
        targetLabel={
          folderRenamePlan
            ? `${folderRenamePlan.sharedFolder.name}/ → ${folderRenamePlan.desired.name}/ · ${folderRenamePlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认重命名"
        onCancel={() => setFolderRenameApprovalOpen(false)}
        onConfirm={confirmSharedFolderRename}
      />
      <HighRiskApprovalDialog
        open={folderDetachApprovalOpen && Boolean(folderDetachPlan)}
        title="解除共享文件夹登记"
        description="Echo 只会移除本机共享文件夹注册元数据，不会删除目录、文件或 POSIX ACL。若 SMB、NFS 或 Time Machine 规则仍存在，预览会拒绝本次操作。"
        targetLabel={
          folderDetachPlan
            ? `${folderDetachPlan.sharedFolder.name}/ · 数据保留 · ${folderDetachPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认解除登记"
        onCancel={() => setFolderDetachApprovalOpen(false)}
        onConfirm={confirmSharedFolderDetach}
      />
      <HighRiskApprovalDialog
        open={folderDeleteApprovalOpen && Boolean(folderDeletePlan)}
        title="删除空共享文件夹"
        description="Echo 只会删除已登记、当前已挂载可写、确认为空且没有 SMB/NFS/Time Machine 依赖的目录，并移除对应登记；不会递归删除文件。若目录状态在审批前变化，apply 会拒绝并要求重新预览。"
        targetLabel={
          folderDeletePlan
            ? `${folderDeletePlan.sharedFolder.name}/ · 仅空目录 · ${folderDeletePlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认删除空目录"
        onCancel={() => setFolderDeleteApprovalOpen(false)}
        onConfirm={confirmSharedFolderDelete}
      />
      <HighRiskApprovalDialog
        open={approvalOpen && Boolean(plan)}
        title="应用 SMB 配置"
        description="Echo 将把刚才预览的私有 SMB 期望状态交给本机存储面同步部署，并在失败时尝试恢复原规则。"
        targetLabel={
          editingFolder
            ? `${editingFolder.name} · ${plan?.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认应用"
        onCancel={() => setApprovalOpen(false)}
        onConfirm={confirmSmbChange}
      />
      <HighRiskApprovalDialog
        open={timeMachineApprovalOpen && Boolean(timeMachinePlan)}
        title="应用 Time Machine 配置"
        description="Echo 将重写唯一的受管 Samba include，校验 testparm，重载 smbd 并回读所有者、路径、fruit 模块和空间上限。失败时恢复原配置；停用不删除备份数据。"
        targetLabel={
          editingTimeMachineFolder && timeMachinePlan
            ? `${editingTimeMachineFolder.name} · ${timeMachinePlan.desired.owner} · ${timeMachinePlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认应用 Time Machine"
        onCancel={() => setTimeMachineApprovalOpen(false)}
        onConfirm={confirmTimeMachineChange}
      />
      <HighRiskApprovalDialog
        open={dlnaApprovalOpen && Boolean(dlnaPlan)}
        title="应用 DLNA 只读发布"
        description="Echo 将生成唯一的 ReadyMedia 配置和只读挂载清单，仅向私有 IPv4 局域网开放固定 TCP 8200 / UDP 1900，并回读服务与防火墙状态。失败时恢复原配置；停用不删除媒体数据。"
        targetLabel={
          editingDlnaFolder && dlnaPlan
            ? `${editingDlnaFolder.name} · ${dlnaPlan.desired.mediaType} · ${dlnaPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认应用 DLNA"
        onCancel={() => setDlnaApprovalOpen(false)}
        onConfirm={confirmDlnaChange}
      />
      <HighRiskApprovalDialog
        open={webdavApprovalOpen && Boolean(webdavPlan)}
        title="应用 WebDAV 网关配置"
        description="Echo 将写入唯一的受管发布策略，并按顺序同步逐账号 chroot、回环 SFTP 和 rclone TLS 代理。停用会撤销服务和 bind mount，但不会删除共享数据；失败时恢复原策略与运行态。"
        targetLabel={
          webdavPlan
            ? `${webdavPlan.desired.enabled ? "启用" : "停用"} · ${webdavPlan.publishedShareCount} 个共享 · ${webdavPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认应用 WebDAV"
        onCancel={() => setWebDavApprovalOpen(false)}
        onConfirm={confirmWebDavChange}
      />
      <HighRiskApprovalDialog
        open={quotaApprovalOpen && Boolean(quotaPlan)}
        title="应用文件系统硬配额"
        description="Echo 将把刚才预览的用户或组硬限制交给 本机存储面部署，回读验证失败时会尝试恢复原配额。该限制按文件所有者覆盖本机、SMB 和 NFS。"
        targetLabel={
          quotaPlan
            ? [
                quotaPlan.filesystem.label || "未命名卷",
                quotaPlan.subject.name,
                quotaPlan.planId.slice(0, 12),
              ].join(" · ")
            : undefined
        }
        confirmLabel="确认应用配额"
        onCancel={() => setQuotaApprovalOpen(false)}
        onConfirm={confirmQuotaChange}
      />
      <HighRiskApprovalDialog
        open={nfsApprovalOpen && Boolean(nfsPlan)}
        title="应用 NFS 私网规则"
        description="Echo 将把刚才预览的私网 NFS 规则交给本机存储面同步部署，强制 root_squash 和同步写入；回读验证失败时会尝试恢复原规则。"
        targetLabel={
          editingNfsFolder && nfsPlan
            ? `${editingNfsFolder.name} · ${nfsPlan.desired.clientCidr} · ${nfsPlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认应用 NFS"
        onCancel={() => setNfsApprovalOpen(false)}
        onConfirm={confirmNfsChange}
      />
      <HighRiskApprovalDialog
        open={nfsRemoveApprovalOpen && Boolean(nfsRemovePlan)}
        title="移除 NFS 私网规则"
        description="Echo 只会移除本机生成的 NFS exports 规则并回读 live export table；共享目录、文件和 POSIX ACL 均保留。"
        targetLabel={
          nfsRemovePlan
            ? `${nfsRemovePlan.sharedFolder.name} · ${nfsRemovePlan.desired.clientCidr} · ${nfsRemovePlan.planId.slice(0, 12)}`
            : undefined
        }
        confirmLabel="确认移除 NFS"
        onCancel={() => setNfsRemoveApprovalOpen(false)}
        onConfirm={confirmNfsRemove}
      />
    </>
  );
}
