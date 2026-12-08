import { useEffect, useState } from "react";
import {
  CopyIcon,
  Loader2Icon,
  LockKeyholeIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  connectAgentCapability,
  disconnectAgentCapability,
  fetchAgentCapabilityConnectionProfile,
  type AgentCapabilityConnectionProfile,
  type AgentHubAsset,
} from "@/appliance/agent-assets";
import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import { copyTextToClipboard } from "@/core/clipboard";
import {
  OPERATION_LABELS,
  operationDescription,
  operationTargetLabel,
  type PendingAgentOperation,
  type PendingOperation,
  type RevealedCredentials,
} from "./hub-panel-types";

export function AgentConnectionDialog({
  target,
  onClose,
  onChanged,
  onManage,
}: {
  target: AgentHubAsset | null;
  onClose: () => void;
  onChanged: () => void;
  onManage?: (asset: AgentHubAsset) => void;
}) {
  const [profile, setProfile] =
    useState<AgentCapabilityConnectionProfile | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setProfile(null);
    setValues({});
    setError(null);
    if (!target) {
      setLoading(false);
      return () => {
        current = false;
      };
    }
    setLoading(true);
    fetchAgentCapabilityConnectionProfile(target.installId)
      .then((result) => {
        if (current) setProfile(result);
      })
      .catch((reason) => {
        if (current) {
          setError(
            reason instanceof Error ? reason.message : "无法读取账户连接说明",
          );
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [target]);

  if (!target) return null;

  const submit = async () => {
    if (!profile || busy) return;
    const tokens = Object.fromEntries(
      Object.entries(values)
        .map(([key, value]) => [key, value.trim()] as const)
        .filter(([, value]) => value.length > 0),
    );
    const missingRequired = profile.fields.some(
      (field) => field.required && !tokens[field.key],
    );
    if (
      missingRequired ||
      Object.keys(tokens).length < profile.minimumCredentials
    ) {
      setError("请至少填写一项有效凭据");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await connectAgentCapability(target.installId, tokens);
      setValues({});
      toast.success(`${target.name} 已连接到当前用户`);
      onChanged();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "账户连接没有完成");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!profile || busy) return;
    setBusy(true);
    setError(null);
    try {
      await disconnectAgentCapability(target.installId);
      setValues({});
      toast.success(`${target.name} 已断开当前用户账户`);
      onChanged();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "账户断开没有完成");
    } finally {
      setBusy(false);
    }
  };

  const isolationBlocked = profile?.blockers.includes(
    "principal_isolation_unavailable",
  );

  return (
    <div
      data-desktop-interactive
      className="fixed inset-0 z-[155] grid place-items-center bg-scrim/38 p-5 backdrop-blur-[7px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${target.name} 账户连接`}
        className="w-full max-w-[440px] overflow-hidden rounded-[24px] border border-border bg-card/96 text-foreground shadow-[var(--echo-shadow-window)]"
      >
        <header className="flex items-start gap-3 border-b border-border px-6 py-5">
          <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground">
            <LockKeyholeIcon className="size-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold">连接 {target.name}</h2>
            <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
              凭据由 Agent 加密保存，并绑定当前 Echo 用户；Hub 不读取其数据库。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="关闭账户连接"
            className="grid size-8 place-items-center rounded-full bg-muted text-muted-foreground disabled:opacity-40"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="space-y-4 px-6 py-5">
          {loading && (
            <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              正在读取安全连接说明…
            </div>
          )}

          {profile?.connected && (
            <div className="rounded-2xl bg-core/10 px-4 py-3 text-[12px] text-core">
              当前用户已连接；Echo 不会显示或回传已保存的密钥。
            </div>
          )}

          {profile?.mode === "principal_credentials" && !profile.connected && (
            <div className="space-y-3">
              {profile.fields.map((field) => (
                <label key={field.key} className="block">
                  <span className="mb-1.5 block text-[12px] font-medium text-muted-foreground">
                    {field.labelZh}
                    {field.required ? " · 必填" : ""}
                  </span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={values[field.key] || ""}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                    placeholder={`粘贴 ${field.label}`}
                    className="h-10 w-full rounded-xl border border-border bg-card px-3 text-[12px] outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                  />
                </label>
              ))}
              {profile.minimumCredentials > 0 &&
                !profile.fields.some((field) => field.required) && (
                  <p className="text-[12px] leading-4 text-muted-foreground">
                    按服务商提供的凭据类型填写其中一项即可。
                  </p>
                )}
            </div>
          )}

          {profile?.mode === "no_credentials" && !profile.connected && (
            <div className="rounded-2xl bg-core/10 px-4 py-3 text-[12px] text-core">
              这项能力不需要账户密钥，确认后即可为当前用户建立连接。
            </div>
          )}

          {profile?.mode === "agent_managed" && (
            <div className="rounded-2xl bg-warning/10 px-4 py-3 text-[12px] leading-5 text-warning">
              {isolationBlocked
                ? "这项能力使用网页 OAuth、CLI 或模型供应商登录，当前仍是 Agent 进程级会话。为避免家庭成员串号，Echo 暂不直接接管。"
                : "这项账户连接暂时由 Agent 管理。"}
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-breach/10 px-3 py-2 text-[12px] text-breach"
            >
              {error}
            </p>
          )}
        </div>

        <footer className="flex justify-end gap-2 border-t border-border bg-background/80 px-6 py-4">
          {profile?.mode === "agent_managed" ? (
            <button
              type="button"
              onClick={() => onManage?.(target)}
              disabled={!onManage}
              className="h-9 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground disabled:opacity-40"
            >
              前往 Agent 安全登录
            </button>
          ) : profile?.connected ? (
            <button
              type="button"
              onClick={() => void disconnect()}
              disabled={busy}
              className="h-9 rounded-full bg-breach/10 px-4 text-[12px] font-semibold text-breach disabled:opacity-40"
            >
              {busy ? "正在断开…" : "断开当前用户"}
            </button>
          ) : profile?.canConnect ? (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy}
              className="h-9 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground disabled:opacity-40"
            >
              {busy ? "正在验证…" : "保存并连接"}
            </button>
          ) : null}
        </footer>
      </section>
    </div>
  );
}

export function HubApprovalDialogs({
  pendingPlan,
  onCancelPlan,
  onConfirmPlan,
  pendingAgentPlan,
  onCancelAgentPlan,
  onConfirmAgentPlan,
}: {
  pendingPlan: PendingOperation | null;
  onCancelPlan: () => void;
  onConfirmPlan: (password: string) => Promise<void>;
  pendingAgentPlan: PendingAgentOperation | null;
  onCancelAgentPlan: () => void;
  onConfirmAgentPlan: (password: string) => Promise<void>;
}) {
  return (
    <>
      <HighRiskApprovalDialog
        open={pendingPlan !== null}
        title={`${
          pendingPlan ? OPERATION_LABELS[pendingPlan.operation] : "操作"
        }“${pendingPlan?.app.nameZh ?? "应用"}”？`}
        description={operationDescription(pendingPlan)}
        targetLabel={operationTargetLabel(pendingPlan)}
        confirmLabel={`确认${
          pendingPlan ? OPERATION_LABELS[pendingPlan.operation] : "操作"
        }`}
        destructive={pendingPlan?.operation === "uninstall"}
        onCancel={onCancelPlan}
        onConfirm={onConfirmPlan}
      />

      <HighRiskApprovalDialog
        open={pendingAgentPlan !== null}
        title={`${
          pendingAgentPlan?.operation === "uninstall"
            ? "卸载"
            : pendingAgentPlan?.operation === "rollback"
              ? "回滚"
              : pendingAgentPlan?.operation === "authorize"
                ? "确认权限并启用"
                : pendingAgentPlan?.asset.lifecycleState === "update_available"
                  ? "更新"
                  : "安装"
        }“${pendingAgentPlan?.asset.name ?? "Agent 能力"}”？`}
        description={
          pendingAgentPlan?.operation === "uninstall"
            ? "将从设备移除能力包及其技能投影；个人授权会一并失效。"
            : pendingAgentPlan?.operation === "rollback"
              ? "将停用当前代并恢复上一份已验证的能力包和权限代际。"
              : pendingAgentPlan?.operation === "authorize"
                ? "将把列出的账户、内容、网络或本机权限授予当前用户；启用前需要再次验证设备管理员密码。"
                : "系统会重新核对发布者签名、版本、依赖和权限声明，再切换能力包。"
        }
        targetLabel={pendingAgentPlan?.plan.planId}
        confirmLabel={
          pendingAgentPlan?.operation === "uninstall"
            ? "确认卸载"
            : pendingAgentPlan?.operation === "rollback"
              ? "确认回滚"
              : pendingAgentPlan?.operation === "authorize"
                ? "确认权限并启用"
                : "确认安装"
        }
        destructive={pendingAgentPlan?.operation === "uninstall"}
        onCancel={onCancelAgentPlan}
        onConfirm={onConfirmAgentPlan}
      />
    </>
  );
}

export function HubRevealedCredentialsDialog({
  revealedCredentials,
  onClose,
}: {
  revealedCredentials: RevealedCredentials | null;
  onClose: () => void;
}) {
  if (!revealedCredentials) return null;
  return (
    <div
      className="fixed inset-0 z-[160] grid place-items-center bg-scrim/44 p-5 backdrop-blur-[8px]"
      data-desktop-interactive
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${revealedCredentials.appName} 初始凭据`}
        className="w-full max-w-[470px] overflow-hidden rounded-[24px] border border-border bg-card/96 text-foreground shadow-[var(--echo-shadow-window)]"
      >
        <div className="px-6 pb-4 pt-6">
          <div className="grid size-11 place-items-center rounded-2xl bg-warning/10 text-warning">
            <ShieldCheckIcon className="size-5" />
          </div>
          <h2 className="mt-4 text-lg font-semibold">
            保存 {revealedCredentials.appName} 初始凭据
          </h2>
          <p className="mt-1.5 text-[13px] leading-5 text-muted-foreground">
            这些密码只显示这一次。关闭后 Echo
            只保留受保护的容器密钥卷，无法再次回显。
          </p>
          {"admin-password" in revealedCredentials.secrets && (
            <p className="mt-3 rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
              管理员账号：
              <span className="font-mono font-semibold">admin</span>
            </p>
          )}
          <div className="mt-3 space-y-2">
            {Object.entries(revealedCredentials.secrets).map(
              ([name, value]) => {
                const label = name === "admin-password" ? "管理员密码" : name;
                return (
                  <div
                    key={name}
                    className="rounded-xl border border-border bg-background px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-muted-foreground">
                          {label}
                        </div>
                        <code className="mt-1 block select-all break-all text-[12px] text-foreground">
                          {value}
                        </code>
                      </div>
                      <button
                        type="button"
                        aria-label={`复制 ${label}`}
                        onClick={() => {
                          void copyTextToClipboard(value)
                            .then(() => toast.success(`${label}已复制`))
                            .catch(() => toast.error(`${label}复制失败`));
                        }}
                        className="grid size-9 shrink-0 place-items-center rounded-full bg-card text-muted-foreground shadow-sm transition hover:text-core"
                      >
                        <CopyIcon className="size-4" />
                      </button>
                    </div>
                  </div>
                );
              },
            )}
          </div>
        </div>
        <div className="border-t border-border bg-background/80 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-10 w-full rounded-full bg-primary text-sm font-semibold text-primary-foreground transition hover:bg-primary"
          >
            我已保存，关闭
          </button>
        </div>
      </section>
    </div>
  );
}
