import { useState } from "react";
import { ApplianceLogin } from "@/appliance/login";
import { MacDesktopWallpaperArtwork } from "@/appliance/shell/mac-app-icon";
import { MacSystemActionDialog } from "@/appliance/shell/mac-system-action-dialog";
import { useSystemControls } from "@/appliance/use-system-controls";
import { EchoMark } from "@/components/brand/echo-mark";
import { hasDesktopOwnerLogin } from "@/core/auth/api";
import { isPackagedShell } from "@/core/backend/desktop-shell";
import { useI18n } from "@/core/i18n/hooks";
import type { Locale } from "@/core/i18n/locale";
import { useAuth } from "@/providers/AuthProvider";

export function usesDesktopOwnerLogin(
  applianceAuthRequired: boolean | null,
  authEnabled: boolean | undefined,
) {
  if (applianceAuthRequired !== false || authEnabled !== true) return false;
  if (!isPackagedShell() || !hasDesktopOwnerLogin()) return false;
  // Only the host can prove ownership of the backend process at this address.
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(
    window.echo?.backendBaseURL ?? "",
  )?.[1];
  return !!port && Number(port) <= 65535;
}

const ownerLoginLabel = {
  "zh-CN": "以本机账户继续",
  "en-US": "Continue with local account",
  "ja-JP": "この端末のアカウントで続行",
  "ko-KR": "이 기기의 계정으로 계속",
} satisfies Record<Locale, string>;

export function DesktopOwnerLoginGate() {
  const { desktopLogin } = useAuth();
  const { locale, t } = useI18n();
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
  const signIn = async () => {
    if (state === "pending") return;
    setState("pending");
    try {
      await desktopLogin();
    } catch {
      setState("failed");
    }
  };
  return (
    <main
      data-echo-theme="graphite"
      className="macos-desktop-root mac-login-screen relative h-screen overflow-hidden bg-transparent text-white"
    >
      <div aria-hidden className="desktop-wallpaper absolute inset-0 z-0">
        <MacDesktopWallpaperArtwork />
      </div>
      <div className="mac-login-vignette" />
      <section className="mac-login-form">
        <div className="mac-login-avatar">
          <EchoMark tone="light" />
        </div>
        <h1>ECHO OS</h1>
        <button
          type="button"
          data-testid="desktop-owner-login"
          disabled={state === "pending"}
          onClick={() => void signIn()}
          className="mt-3 rounded-full border border-border bg-card/15 px-5 py-2 text-sm font-medium text-white transition hover:bg-card/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border disabled:opacity-60"
        >
          {state === "pending" ? t.auth.loggingIn : ownerLoginLabel[locale]}
        </button>
        {state === "failed" && (
          <p role="alert" className="mac-login-error">
            {t.auth.errors.loginFailed}
          </p>
        )}
      </section>
    </main>
  );
}

/** Dock 图标右上角的待审批数。 */
export function ApprovalCountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full border border-white/80 bg-amber-500 px-1 text-[9px] font-semibold leading-4 text-white shadow-sm">
      {Math.min(count, 99)}
    </span>
  );
}

export function DesktopLoginGate({
  onSuccess,
  passwordRequired = true,
}: {
  onSuccess: () => void;
  passwordRequired?: boolean;
}) {
  const {
    availableSystemActions,
    pendingSystemAction,
    systemActionBusy,
    systemActionError,
    requestSystemAction,
    cancelSystemAction,
    confirmSystemAction,
    webSession,
  } = useSystemControls();

  return (
    <>
      <ApplianceLogin
        onSuccess={onSuccess}
        passwordRequired={passwordRequired}
        systemCapabilities={availableSystemActions}
        onSystemAction={requestSystemAction}
      />
      <MacSystemActionDialog
        action={pendingSystemAction}
        busy={systemActionBusy}
        error={systemActionError}
        onCancel={cancelSystemAction}
        onConfirm={() => void confirmSystemAction()}
        webSession={webSession}
      />
    </>
  );
}
