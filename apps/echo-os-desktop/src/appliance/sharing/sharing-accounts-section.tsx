import {
  KeyRoundIcon,
  Loader2Icon,
  ShieldCheckIcon,
  UserPlusIcon,
  UserRoundIcon,
  UsersRoundIcon,
} from "lucide-react";
import type {
  EchoAccountDirectory,
} from "@/appliance/accounts";
import type {
  OmvSharingOverview,
  OmvStatus,
} from "@/appliance/omv";
import type { SharingAccountState } from "@/appliance/sharing/use-sharing-account-state";

export function SharingAccountsSection({
  status,
  overview,
  echoAccounts,
  accounts,
}: {
  status: OmvStatus | null;
  overview: OmvSharingOverview;
  echoAccounts: EchoAccountDirectory | null;
  accounts: SharingAccountState;
}) {
  const {
    accountMode,
    setAccountMode,
    groupName,
    setGroupName,
    groupComment,
    setGroupComment,
    groupPlan,
    groupPlanning,
    setGroupApprovalOpen,
    userName,
    setUserName,
    userDisplayName,
    setUserDisplayName,
    userPassword,
    setUserPassword,
    userPasswordConfirm,
    setUserPasswordConfirm,
    userGroups,
    setUserGroups,
    userPlan,
    userPlanning,
    setUserApprovalOpen,
    passwordUserName,
    passwordPlan,
    passwordPlanning,
    replacementPassword,
    setReplacementPassword,
    replacementPasswordConfirm,
    setReplacementPasswordConfirm,
    setPasswordApprovalOpen,
    echoMemberName,
    echoDisplayName,
    setEchoDisplayName,
    echoPassword,
    setEchoPassword,
    echoPasswordConfirm,
    setEchoPasswordConfirm,
    echoLinkPlan,
    echoLinkPlanning,
    setEchoLinkApprovalOpen,
    echoLifecycleMember,
    echoLifecyclePlan,
    echoLifecyclePlanning,
    echoReplacementPassword,
    setEchoReplacementPassword,
    echoReplacementConfirm,
    setEchoReplacementConfirm,
    setEchoPasswordApprovalOpen,
    clearGroupPreview,
    previewGroup,
    clearUserPreviewSecret,
    closeUserEditor,
    previewUser,
    clearPasswordResetSecret,
    closePasswordReset,
    beginPasswordReset,
    previewPasswordReset,
    clearEchoLinkSecret,
    beginEchoLink,
    closeEchoLink,
    previewEchoLink,
    beginEchoPasswordReset,
    previewEchoPasswordReset,
    previewEchoStatus,
    previewEchoUnlink,
    selectableUserGroups,
    setPasswordDesired,
    setPasswordPlan,
    setUserDesired,
    setUserPlan,
    setEchoLinkPlan,
    setEchoLifecyclePlan,
  } = accounts;
  return (
    <>
          <section className="mt-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold">
                  <UsersRoundIcon className="size-4 text-core" />
                  家庭成员与用户组
                </h2>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  {overview.users.length} 位成员 · {overview.groups.length} 个组
                </p>
              </div>
              <div className="flex items-center gap-2">
                {status?.capabilities?.includes("account.group.create.v1") && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMode("group");
                      clearGroupPreview();
                      clearUserPreviewSecret();
                      clearPasswordResetSecret();
                      clearEchoLinkSecret();
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-core/30 bg-core/10 px-3 text-[12px] font-medium text-core transition hover:bg-core/10"
                  >
                    <UsersRoundIcon className="size-3.5" />
                    新建用户组
                  </button>
                )}
                {status?.capabilities?.includes("account.user.create.v1") && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMode("user");
                      clearGroupPreview();
                      clearUserPreviewSecret();
                      clearPasswordResetSecret();
                      clearEchoLinkSecret();
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground transition hover:bg-primary"
                  >
                    <UserPlusIcon className="size-3.5" />
                    添加家庭成员
                  </button>
                )}
              </div>
            </div>

            {accountMode === "group" && (
              <div className="mb-4 rounded-xl border border-core/30 bg-core/10 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-xs text-foreground">
                      创建空用户组
                    </strong>
                    <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      只创建普通
                      用户组，初始成员为空；不允许系统组、修改或删除已有组。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMode(null);
                      clearGroupPreview();
                    }}
                    className="text-[12px] text-muted-foreground hover:text-foreground"
                  >
                    关闭
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    用户组名称
                    <input
                      value={groupName}
                      maxLength={32}
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => {
                        setGroupName(event.currentTarget.value);
                        clearGroupPreview();
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      placeholder="例如 family"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    用户组备注
                    <input
                      value={groupComment}
                      maxLength={65}
                      onChange={(event) => {
                        setGroupComment(event.currentTarget.value);
                        clearGroupPreview();
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      placeholder="例如 家庭成员"
                    />
                  </label>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void previewGroup()}
                    disabled={groupPlanning || !groupName.trim()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                  >
                    {groupPlanning && (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    )}
                    {groupPlanning ? "正在预览…" : "预览用户组创建"}
                  </button>
                  <span className="text-[12px] text-muted-foreground">
                    预览不会修改系统配置
                  </span>
                </div>
                {groupPlan && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-core/30 bg-card p-3">
                    <div>
                      <strong className="block text-xs text-foreground">
                        {groupPlan.operation === "none"
                          ? `用户组 ${groupPlan.desired.name} 已存在`
                          : `将创建空用户组 ${groupPlan.desired.name}`}
                      </strong>
                      <span className="mt-1 block text-[12px] text-muted-foreground">
                        {groupPlan.operation === "none"
                          ? "未修改已有组"
                          : "系统组不可选 · 不修改已有组 · 创建后回读验证"}
                      </span>
                    </div>
                    {groupPlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setGroupApprovalOpen(true)}
                        className="h-8 shrink-0 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并创建组
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {accountMode === "user" && (
              <div className="mb-4 rounded-xl border border-core/30 bg-core/10 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-xs text-foreground">
                      添加家庭成员账号
                    </strong>
                    <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      新账号禁用命令行登录和 SSH
                      密钥，不设置邮箱；成员密码只用于本次创建，不写入浏览器存储、计划结果或审计。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeUserEditor}
                    className="text-[12px] text-muted-foreground hover:text-foreground"
                  >
                    关闭
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    成员账号
                    <input
                      value={userName}
                      maxLength={32}
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => {
                        setUserName(event.currentTarget.value);
                        setUserPlan(null);
                        setUserDesired(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      placeholder="例如 mother"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    显示名称
                    <input
                      value={userDisplayName}
                      maxLength={65}
                      autoComplete="off"
                      onChange={(event) => {
                        setUserDisplayName(event.currentTarget.value);
                        setUserPlan(null);
                        setUserDesired(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      placeholder="例如 妈妈"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    成员密码
                    <input
                      type="password"
                      value={userPassword}
                      minLength={12}
                      maxLength={128}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setUserPassword(event.currentTarget.value);
                        setUserPlan(null);
                        setUserDesired(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      placeholder="至少 12 位强密码"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    确认成员密码
                    <input
                      type="password"
                      value={userPasswordConfirm}
                      minLength={12}
                      maxLength={128}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setUserPasswordConfirm(event.currentTarget.value);
                        setUserPlan(null);
                        setUserDesired(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    />
                  </label>
                </div>
                {selectableUserGroups.length > 0 && (
                  <fieldset className="mt-3 rounded-xl border border-core/30 bg-card p-3">
                    <legend className="px-1 text-[12px] font-medium text-muted-foreground">
                      加入用户组
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {selectableUserGroups.map((name) => (
                        <label
                          key={name}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-background px-2.5 py-1.5 text-[12px] text-muted-foreground"
                        >
                          <input
                            type="checkbox"
                            checked={userGroups.includes(name)}
                            onChange={(event) => {
                              const checked = event.currentTarget.checked;
                              setUserGroups((current) =>
                                checked
                                  ? [...current, name].sort()
                                  : current.filter((entry) => entry !== name),
                              );
                              setUserPlan(null);
                              setUserDesired(null);
                            }}
                          />
                          {name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void previewUser()}
                    disabled={
                      userPlanning ||
                      !userName.trim() ||
                      !userDisplayName.trim() ||
                      !userPassword ||
                      !userPasswordConfirm
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                  >
                    {userPlanning && (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    )}
                    {userPlanning ? "正在预览…" : "预览成员创建"}
                  </button>
                  <span className="text-[12px] text-muted-foreground">
                    系统自动 home 开启时会安全拒绝
                  </span>
                </div>
                {userPlan && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-core/30 bg-card p-3">
                    <div>
                      <strong className="block text-xs text-foreground">
                        {userPlan.operation === "none"
                          ? `成员 ${userPlan.desired.displayName}（${userPlan.desired.name}）已存在`
                          : `将创建家庭成员 ${userPlan.desired.displayName}（${userPlan.desired.name}）`}
                      </strong>
                      <span className="mt-1 block text-[12px] text-muted-foreground">
                        {userPlan.operation === "none"
                          ? "未修改已有成员"
                          : "无命令行登录 · 无 SSH 密钥 · 密码已绑定计划且不会回传"}
                      </span>
                    </div>
                    {userPlan.requiresApproval && (
                      <button
                        type="button"
                        onClick={() => setUserApprovalOpen(true)}
                        className="h-8 shrink-0 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                      >
                        管理员确认并创建成员
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            {accountMode === "echo" && (
              <div className="mb-4 rounded-xl border border-core/30 bg-core/10 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-xs text-foreground">
                      开通 ECHO 登录 · {echoMemberName}
                    </strong>
                    <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      仅把这个已存在的 存储成员映射为 ECHO 家庭账号。ECHO
                      使用独立密码，不读取或复用 NAS 密码，也不会访问 Agent /
                      系统私有数据库。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeEchoLink}
                    className="text-[12px] text-muted-foreground hover:text-foreground"
                  >
                    关闭
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    显示名称
                    <input
                      value={echoDisplayName}
                      maxLength={64}
                      autoComplete="off"
                      onChange={(event) => {
                        setEchoDisplayName(event.currentTarget.value);
                        setEchoLinkPlan(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    Echo 用户名
                    <input
                      value={echoMemberName}
                      readOnly
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-background px-3 text-xs text-muted-foreground outline-none"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    独立 ECHO 密码
                    <input
                      type="password"
                      value={echoPassword}
                      minLength={12}
                      maxLength={72}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setEchoPassword(event.currentTarget.value);
                        setEchoLinkPlan(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                      placeholder="不要与 NAS / SMB 密码相同"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    确认 ECHO 密码
                    <input
                      type="password"
                      value={echoPasswordConfirm}
                      minLength={12}
                      maxLength={72}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setEchoPasswordConfirm(event.currentTarget.value);
                        setEchoLinkPlan(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    />
                  </label>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void previewEchoLink()}
                    disabled={
                      echoLinkPlanning ||
                      !echoDisplayName.trim() ||
                      !echoPassword ||
                      !echoPasswordConfirm
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                  >
                    {echoLinkPlanning && (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    )}
                    {echoLinkPlanning ? "正在预览…" : "预览登录开通"}
                  </button>
                  <span className="text-[12px] text-muted-foreground">
                    开通后可在锁屏页输入成员用户名
                  </span>
                </div>
                {echoLinkPlan && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-core/30 bg-card p-3">
                    <div>
                      <strong className="block text-xs text-foreground">
                        将为 {echoLinkPlan.account.displayName} 开通 ECHO 登录
                      </strong>
                      <span className="mt-1 block text-[12px] text-muted-foreground">
                        独立登录 · 独立 Agent 身份 · 关联系统用户{" "}
                        {echoMemberName}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEchoLinkApprovalOpen(true)}
                      className="h-8 shrink-0 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                    >
                      管理员确认并开通
                    </button>
                  </div>
                )}
              </div>
            )}
            {accountMode === "echoPassword" && (
              <div className="mb-4 rounded-xl border border-core/30 bg-core/10 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-xs text-foreground">
                      重置 ECHO 登录密码 · {echoLifecycleMember}
                    </strong>
                    <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      只修改 ECHO 登录密码，不修改 NAS / SMB
                      密码。成功后该成员现有网页和 WebSocket 会话会立即失效。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMode(null);
                      setEchoReplacementPassword("");
                      setEchoReplacementConfirm("");
                      setEchoLifecyclePlan(null);
                    }}
                    className="text-[12px] text-muted-foreground hover:text-foreground"
                  >
                    关闭
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    新 ECHO 密码
                    <input
                      aria-label="新 ECHO 密码"
                      type="password"
                      value={echoReplacementPassword}
                      minLength={12}
                      maxLength={72}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setEchoReplacementPassword(event.currentTarget.value);
                        setEchoLifecyclePlan(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    确认新 ECHO 密码
                    <input
                      aria-label="确认新 ECHO 密码"
                      type="password"
                      value={echoReplacementConfirm}
                      minLength={12}
                      maxLength={72}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setEchoReplacementConfirm(event.currentTarget.value);
                        setEchoLifecyclePlan(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-core/30 bg-card px-3 text-xs outline-none focus:border-core/30"
                    />
                  </label>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void previewEchoPasswordReset()}
                    disabled={
                      echoLifecyclePlanning ||
                      !echoReplacementPassword ||
                      !echoReplacementConfirm
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
                  >
                    {echoLifecyclePlanning ? "正在预览…" : "预览 ECHO 密码重置"}
                  </button>
                  {echoLifecyclePlan?.operation === "resetMemberPassword" && (
                    <button
                      type="button"
                      onClick={() => setEchoPasswordApprovalOpen(true)}
                      className="h-9 rounded-xl bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                    >
                      管理员确认并重置
                    </button>
                  )}
                </div>
              </div>
            )}
            {accountMode === "password" && (
              <div className="mb-4 rounded-xl border border-warning/30 bg-warning/10 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-xs text-foreground">
                      重置成员密码 · {passwordUserName}
                    </strong>
                    <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      仅允许仍保持禁用命令行登录、无邮箱和无 SSH
                      密钥的受限家庭成员。新密码会绑定本次计划并经秘密宿主通道发送，不写入浏览器存储、响应或审计。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closePasswordReset}
                    className="text-[12px] text-muted-foreground hover:text-foreground"
                  >
                    关闭
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    新密码
                    <input
                      type="password"
                      value={replacementPassword}
                      minLength={12}
                      maxLength={128}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setReplacementPassword(event.currentTarget.value);
                        setPasswordDesired(null);
                        setPasswordPlan(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-warning/30 bg-card px-3 text-xs outline-none focus:border-warning/30"
                      placeholder="至少 12 位强密码"
                    />
                  </label>
                  <label className="text-[12px] font-medium text-muted-foreground">
                    确认新密码
                    <input
                      type="password"
                      value={replacementPasswordConfirm}
                      minLength={12}
                      maxLength={128}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setReplacementPasswordConfirm(
                          event.currentTarget.value,
                        );
                        setPasswordDesired(null);
                        setPasswordPlan(null);
                      }}
                      className="mt-1.5 h-9 w-full rounded-xl border border-warning/30 bg-card px-3 text-xs outline-none focus:border-warning/30"
                    />
                  </label>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void previewPasswordReset()}
                    disabled={
                      passwordPlanning ||
                      !replacementPassword ||
                      !replacementPasswordConfirm
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-warning px-4 text-xs font-medium text-primary-foreground transition hover:bg-warning disabled:opacity-50"
                  >
                    {passwordPlanning && (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    )}
                    {passwordPlanning ? "正在预览…" : "预览密码重置"}
                  </button>
                  <span className="text-[12px] text-muted-foreground">
                    密码变更成功后无法由 Echo 自动恢复旧密码
                  </span>
                </div>
                {passwordPlan && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-warning/30 bg-card p-3">
                    <div>
                      <strong className="block text-xs text-foreground">
                        将替换 {passwordPlan.desired.name} 的 SMB / NAS 密码
                      </strong>
                      <span className="mt-1 block text-[12px] text-muted-foreground">
                        账号属性保持并回读验证 · 新密码已绑定计划且不会回传
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPasswordApprovalOpen(true)}
                      className="h-8 shrink-0 rounded-lg bg-warning px-3 text-[12px] font-medium text-primary-foreground hover:bg-warning"
                    >
                      管理员确认并重置
                    </button>
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {overview.users.map((user) => {
                const echoAccount = echoAccounts?.accounts.find(
                  (account) => account.omvUsername === user.name,
                );
                return (
                  <article
                    key={user.uid}
                    className="flex items-center gap-2.5 rounded-xl bg-background p-3"
                  >
                    <span className="grid size-8 place-items-center rounded-full bg-core/10 text-core">
                      <UserRoundIcon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-xs">
                        {user.name}
                      </strong>
                      <small className="block truncate text-[12px] text-muted-foreground">
                        {user.comment || `UID ${user.uid}`} ·{" "}
                        {user.groups.join(", ") || "无附加组"}
                      </small>
                    </span>
                    {echoAccount ? (
                      <>
                        <span
                          className={`shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium ${
                            echoAccount.active
                              ? "bg-core/10 text-core"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {echoAccount.active ? "ECHO 已启用" : "ECHO 已停用"}
                        </span>
                        {echoAccounts?.canManage && (
                          <>
                            <button
                              type="button"
                              disabled={echoLifecyclePlanning}
                              onClick={() =>
                                void previewEchoStatus(
                                  echoAccount.username,
                                  !echoAccount.active,
                                )
                              }
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-[12px] font-medium text-foreground hover:bg-background disabled:opacity-50"
                            >
                              {echoAccount.active ? "停用 Echo" : "启用 Echo"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                beginEchoPasswordReset(echoAccount.username)
                              }
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-core/30 bg-card px-2 py-1 text-[12px] font-medium text-core hover:bg-core/10"
                            >
                              <KeyRoundIcon className="size-3" />
                              重置 ECHO 密码
                            </button>
                            {!echoAccount.active && (
                              <button
                                type="button"
                                disabled={echoLifecyclePlanning}
                                onClick={() =>
                                  void previewEchoUnlink(echoAccount.username)
                                }
                                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-breach/30 bg-card px-2 py-1 text-[12px] font-medium text-breach hover:bg-breach/10 disabled:opacity-50"
                              >
                                移除 ECHO 登录
                              </button>
                            )}
                          </>
                        )}
                      </>
                    ) : (
                      echoAccounts?.canManage && (
                        <button
                          type="button"
                          onClick={() =>
                            beginEchoLink(user.name, user.comment || user.name)
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-core/30 bg-card px-2 py-1 text-[12px] font-medium text-core hover:bg-core/10"
                        >
                          <ShieldCheckIcon className="size-3" />
                          开通 ECHO
                        </button>
                      )
                    )}
                    {status?.capabilities?.includes(
                      "account.user.password.reset.v1",
                    ) && (
                      <button
                        type="button"
                        onClick={() => beginPasswordReset(user.name)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-warning/30 bg-card px-2 py-1 text-[12px] font-medium text-warning hover:bg-warning/10"
                      >
                        <KeyRoundIcon className="size-3" />
                        重置密码
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
    </>
  );
}
