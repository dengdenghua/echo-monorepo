import { LogOut, MonitorDown } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { getAuthSessionRevision } from "@/core/auth/api";
import { useI18n } from "@/core/i18n/hooks";
import { reportHandoffCopy } from "@/core/i18n/locales/report-handoff";
import { reportReceiverLink } from "@/core/uploads/report-receiver";
import { useAuth } from "@/providers/AuthProvider";

import { ReportInbox } from "./report-inbox";
import "./receive-report-page.css";

function navigate(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey)
    return;
  const root = event.currentTarget;
  if (["Escape", "Backspace", "BrowserBack", "GoBack"].includes(event.key)) {
    const back = root.querySelector<HTMLButtonElement>("[data-tv-back]");
    if (back) {
      event.preventDefault();
      back.click();
    }
    return;
  }
  const forward = ["ArrowDown", "ArrowRight"].includes(event.key);
  if (!forward && !["ArrowUp", "ArrowLeft", "Tab"].includes(event.key)) return;
  const current = document.activeElement;
  if (
    current instanceof HTMLElement &&
    current.hasAttribute("data-tv-scroll") &&
    ((event.key === "ArrowUp" && current.scrollTop > 0) ||
      (event.key === "ArrowDown" &&
        current.scrollTop + current.clientHeight < current.scrollHeight - 1))
  )
    return;
  const controls = Array.from(
    root.querySelectorAll<HTMLElement>("[data-tv-focus]"),
  ).filter((el) => !el.matches(":disabled"));
  if (!controls.length) return;
  const index = controls.findIndex((el) => el === current);
  const next = forward || (event.key === "Tab" && !event.shiftKey);
  event.preventDefault();
  controls[
    (index + (next ? 1 : -1) + controls.length) % controls.length
  ]?.focus();
}

// A shared link carries no account or report identifier. Login and showing
// the inbox are separate actions, even on a previously signed-in display.
export default function ReceiveReportPage() {
  const { isAuthenticated, user, authStatus } = useAuth();
  const link = reportReceiverLink();
  const enabled =
    isAuthenticated &&
    !!user &&
    !user.is_account_free &&
    authStatus?.enabled === true &&
    !!link;
  // Never carry an open display across login, account or service changes.
  const scope = JSON.stringify([
    enabled,
    getAuthSessionRevision(),
    user?.actor_id,
    user?.user_id,
    link?.url,
  ]);
  return <Display key={scope} enabled={enabled} />;
}

function Display({ enabled }: { enabled: boolean }) {
  const { isAuthenticated, user, logout } = useAuth();
  const { locale } = useI18n();
  const copy = reportHandoffCopy(locale);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const enter = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const viewing = enabled && open;
  useLayoutEffect(() => {
    if (viewing)
      dialog.current?.querySelector<HTMLElement>("[data-tv-initial]")?.focus();
    else enter.current?.focus();
  }, [viewing]);
  useEffect(() => {
    const hide = () => setOpen(false);
    const change = () => {
      if (document.hidden) hide();
    };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", change);
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", change);
    };
  }, []);

  async function leave() {
    setFailed(false);
    setLeaving(true);
    try {
      await logout();
    } catch {
      setFailed(true);
    } finally {
      setLeaving(false);
    }
  }

  return (
    <main className="report-display" onKeyDown={navigate}>
      {viewing ? (
        <ReportInbox dialogRef={dialog} onClose={() => setOpen(false)} />
      ) : (
        <section className="report-welcome">
          <MonitorDown aria-hidden size={40} />
          <h1>{copy.receive}</h1>
          <p>{enabled ? copy.privacy : copy.loginRequired}</p>
          {failed && <p role="alert">{copy.logoutFailed}</p>}
          <div>
            {enabled && (
              <button
                type="button"
                data-tv-focus
                ref={enter}
                data-testid="tv-report-receive"
                disabled={leaving}
                onClick={() => setOpen(true)}
              >
                {copy.receive}
              </button>
            )}
            {isAuthenticated && !user?.is_account_free && (
              <button
                type="button"
                disabled={leaving}
                data-tv-focus
                onClick={() => void leave()}
              >
                <LogOut aria-hidden size={20} /> {copy.signOut}
              </button>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
