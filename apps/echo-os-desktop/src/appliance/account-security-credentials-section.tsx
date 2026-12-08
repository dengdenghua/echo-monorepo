import {
  KeyRoundIcon,
  Loader2Icon,
  LockKeyholeIcon,
  LogOutIcon,
  ShieldCheckIcon,
} from "lucide-react";

import {
  SECURITY_INPUT_CLASS,
  SECURITY_MONO_INPUT_CLASS,
  SECURITY_PRIMARY_BUTTON_CLASS,
} from "./account-security-constants";
import type {
  AdministratorTotpEnrollment,
  AdministratorTotpStatus,
} from "@/appliance/account-security";
import { OWNER_PASSWORD_MIN_CHARACTERS } from "@/appliance/owner-setup";

export function AccountSecurityCredentialsSection({
  currentPasswordId,
  newPasswordId,
  confirmationId,
  currentPassword,
  onCurrentPasswordChange,
  newPassword,
  onNewPasswordChange,
  confirmation,
  onConfirmationChange,
  busy,
  error,
  onRotatePassword,
  totpStatus,
  totpEnrollment,
  totpPassword,
  onTotpPasswordChange,
  totpFactor,
  onTotpFactorChange,
  totpBusy,
  totpError,
  onBeginTotp,
  onConfirmTotp,
  onDisableTotp,
  onOpenRevoke,
}: {
  currentPasswordId: string;
  newPasswordId: string;
  confirmationId: string;
  currentPassword: string;
  onCurrentPasswordChange: (value: string) => void;
  newPassword: string;
  onNewPasswordChange: (value: string) => void;
  confirmation: string;
  onConfirmationChange: (value: string) => void;
  busy: boolean;
  error: string | null;
  onRotatePassword: () => Promise<void>;
  totpStatus: AdministratorTotpStatus | null;
  totpEnrollment: AdministratorTotpEnrollment | null;
  totpPassword: string;
  onTotpPasswordChange: (value: string) => void;
  totpFactor: string;
  onTotpFactorChange: (value: string) => void;
  totpBusy: boolean;
  totpError: string | null;
  onBeginTotp: () => Promise<void>;
  onConfirmTotp: () => Promise<void>;
  onDisableTotp: () => Promise<void>;
  onOpenRevoke: () => void;
}) {
  return (
    <>
      <header>
        <h1 className="text-[24px] font-semibold tracking-tight">账户与安全</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          管理 ECHO OS 设备密码和已登录会话
        </p>
      </header>

      <section className="mt-6 overflow-hidden rounded-2xl border border-border bg-card shadow-sm dark:border-white/[0.11]">
        <div className="flex gap-4 border-b border-border p-5 dark:border-white/[0.09]">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
            <KeyRoundIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold">更改管理员密码</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              更新后会退出全部设备，旧密码、旧会话和未使用的操作授权立即失效。
            </p>
          </div>
        </div>
        <form
          className="space-y-3 p-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void onRotatePassword();
          }}
        >
          <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
            <span>当前密码</span>
            <input
              id={currentPasswordId}
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              disabled={busy}
              onChange={(event) =>
                onCurrentPasswordChange(event.currentTarget.value)
              }
              className={SECURITY_INPUT_CLASS}
            />
          </label>
          <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
            <span>新密码</span>
            <input
              id={newPasswordId}
              type="password"
              placeholder={`至少 ${OWNER_PASSWORD_MIN_CHARACTERS} 个字符`}
              autoComplete="new-password"
              value={newPassword}
              disabled={busy}
              onChange={(event) =>
                onNewPasswordChange(event.currentTarget.value)
              }
              className={SECURITY_INPUT_CLASS}
            />
          </label>
          <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
            <span>确认新密码</span>
            <input
              id={confirmationId}
              type="password"
              autoComplete="new-password"
              value={confirmation}
              disabled={busy}
              onChange={(event) =>
                onConfirmationChange(event.currentTarget.value)
              }
              className={SECURITY_INPUT_CLASS}
            />
          </label>
          {error && (
            <p role="alert" className="text-xs text-breach sm:ml-[131px]">
              {error}
            </p>
          )}
          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={
                busy || !currentPassword || !newPassword || !confirmation
              }
              className={SECURITY_PRIMARY_BUTTON_CLASS}
            >
              {busy && <Loader2Icon className="size-3.5 animate-spin" />}
              {busy ? "正在更新…" : "更新密码"}
            </button>
          </div>
        </form>
      </section>

      <section className="mt-4 overflow-hidden rounded-2xl border border-border bg-card shadow-sm dark:border-white/[0.11]">
        <div className="flex gap-4 border-b border-border p-5 dark:border-white/[0.09]">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
            <ShieldCheckIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold">管理员动态验证码</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {totpStatus?.enabled
                ? `已启用；还可使用 ${totpStatus.recoveryCodesRemaining} 个一次性恢复码。`
                : "使用兼容 TOTP 的验证器，为管理员密码增加第二道登录保护。"}
            </p>
          </div>
        </div>

        <div className="space-y-3 p-5">
          {totpEnrollment ? (
            <>
              <p className="text-xs leading-5 text-muted-foreground">
                在验证器中扫描/打开下方 URI，或手动输入密钥。先离线保存恢复码，再输入
                6 位验证码完成启用。
              </p>
              <div className="rounded-xl bg-background p-3 font-mono text-[12px] text-foreground ring-1 ring-border">
                <p className="break-all">密钥：{totpEnrollment.secret}</p>
                <p className="mt-2 break-all text-muted-foreground">
                  {totpEnrollment.otpauthUri}
                </p>
              </div>
              <div>
                <strong className="text-xs text-foreground">
                  一次性恢复码（离开后不再显示）
                </strong>
                <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-warning/10 p-3 font-mono text-xs text-warning ring-1 ring-warning/30">
                  {totpEnrollment.recoveryCodes.map((code) => (
                    <span key={code}>{code}</span>
                  ))}
                </div>
              </div>
              <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                <span>6 位验证码</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label="6 位动态验证码"
                  maxLength={6}
                  value={totpFactor}
                  disabled={totpBusy}
                  onChange={(event) =>
                    onTotpFactorChange(event.currentTarget.value)
                  }
                  className={SECURITY_MONO_INPUT_CLASS}
                />
              </label>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={totpBusy || !/^\d{6}$/.test(totpFactor)}
                  onClick={() => void onConfirmTotp()}
                  className={SECURITY_PRIMARY_BUTTON_CLASS}
                >
                  启用并退出旧会话
                </button>
              </div>
            </>
          ) : totpStatus?.enabled ? (
            <>
              <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                <span>管理员密码</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  aria-label="关闭动态验证码的管理员密码"
                  value={totpPassword}
                  disabled={totpBusy}
                  onChange={(event) =>
                    onTotpPasswordChange(event.currentTarget.value)
                  }
                  className={SECURITY_INPUT_CLASS}
                />
              </label>
              <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                <span>验证码/恢复码</span>
                <input
                  type="text"
                  autoComplete="one-time-code"
                  aria-label="关闭动态验证码的验证码或恢复码"
                  value={totpFactor}
                  disabled={totpBusy}
                  onChange={(event) =>
                    onTotpFactorChange(event.currentTarget.value)
                  }
                  className={SECURITY_MONO_INPUT_CLASS}
                />
              </label>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={totpBusy || !totpPassword || !totpFactor.trim()}
                  onClick={() => void onDisableTotp()}
                  className="h-9 rounded-lg border border-breach/30 bg-breach/10 px-4 text-[13px] font-medium text-breach transition hover:bg-breach/15 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  关闭动态验证码…
                </button>
              </div>
            </>
          ) : totpStatus ? (
            <>
              <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                <span>管理员密码</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  aria-label="启用动态验证码的管理员密码"
                  value={totpPassword}
                  disabled={totpBusy}
                  onChange={(event) =>
                    onTotpPasswordChange(event.currentTarget.value)
                  }
                  className={SECURITY_INPUT_CLASS}
                />
              </label>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={totpBusy || !totpPassword}
                  onClick={() => void onBeginTotp()}
                  className={SECURITY_PRIMARY_BUTTON_CLASS}
                >
                  设置动态验证码…
                </button>
              </div>
            </>
          ) : !totpError ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              正在读取安全状态…
            </p>
          ) : null}
          {totpError && (
            <p role="alert" className="text-xs text-breach">
              {totpError}
            </p>
          )}
        </div>
      </section>

      <section className="mt-4 flex items-center gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm dark:border-white/[0.11]">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-breach/10 text-breach">
          <LogOutIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">退出所有登录</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            让浏览器、Agent 工作台和实时连接中的现有登录全部失效。
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenRevoke}
          className="h-9 shrink-0 rounded-lg border border-breach/30 bg-breach/10 px-3.5 text-[13px] font-medium text-breach transition hover:bg-breach/10"
        >
          全部退出…
        </button>
      </section>

      <p className="mt-4 flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <LockKeyholeIcon className="size-3.5" />
        密码只发送到当前 ECHO OS 设备，不会保存在浏览器中。
      </p>
    </>
  );
}
