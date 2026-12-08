import { ApplianceLogin } from "@/appliance/login";
import { MacSystemActionDialog } from "@/appliance/shell/mac-system-action-dialog";
import { useSystemControls } from "@/appliance/use-system-controls";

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
