import { ChevronLeft, RefreshCw, X } from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import { I18nContext } from "@/core/i18n/context";
import { reportHandoffCopy } from "@/core/i18n/locales/report-handoff";
import {
  confirmIncomingReport,
  issueReportCode,
  listIncomingReports,
  openIncomingReport,
  type ReportHandoff,
} from "@/core/uploads/report-handoffs";
import { useReportHandoffs } from "@/core/uploads/use-report-handoffs";

import "./report-inbox.css";

type Pairing = Awaited<ReturnType<typeof issueReportCode>>;
type Viewer = { item: ReportHandoff; text: string };

// Keep the original decimal strings. Unknown templates still display in full.
function ResultLine({ item, text }: Viewer) {
  const [title, meta, a, b, result, extra] = text.split("\n\n");
  if (
    title !== "# File comparison" ||
    !meta ||
    !a ||
    !b ||
    !result ||
    extra !== undefined
  )
    return null;
  const field = /^    Field = (.+)\n/.exec(meta)?.[1];
  if (
    !field ||
    !meta.endsWith(
      "\n    Review = " +
        item.comparison_id +
        "\n    Approved fingerprint = " +
        item.fingerprint,
    )
  )
    return null;
  const value =
    /\n    Value = (-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\n    SHA-256 = [a-f0-9]{64}$/;
  const left = a.startsWith("    A = ") && value.exec(a)?.[1];
  const right = b.startsWith("    B = ") && value.exec(b)?.[1];
  const delta = /^    A - B = (-?\d+(?:\.\d+)?)\n$/.exec(result)?.[1];
  if (!left || !right || !delta) return null;
  return (
    <div className="tv-report-result" data-testid="tv-report-result" dir="ltr">
      <bdi>{field}</bdi>
      <span>A = {left}</span>
      <span>B = {right}</span>
      <strong>A − B = {delta}</strong>
    </div>
  );
}

export function ReportInbox({
  onClose,
  dialogRef,
}: {
  onClose: () => void;
  dialogRef: RefObject<HTMLElement | null>;
}) {
  const locale = useContext(I18nContext)?.locale ?? "zh-CN";
  const copy = reportHandoffCopy(locale);
  const content = useRef<HTMLPreElement>(null);
  const { items, busy, run, record, expired, unavailable, refresh } =
    useReportHandoffs(listIncomingReports);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [error, setError] = useState<
    "verifyFailed" | "confirmFailed" | "codeFailed" | null
  >(null);
  const active =
    viewer &&
    items.find(
      (row) =>
        row.id === viewer.item.id &&
        row.thread_id === viewer.item.thread_id &&
        row.comparison_id === viewer.item.comparison_id &&
        row.report_sha256 === viewer.item.report_sha256 &&
        row.fingerprint === viewer.item.fingerprint,
    );
  const issue = useCallback(() => {
    setPairing(null);
    setError(null);
    void run(issueReportCode, setPairing, () => setError("codeFailed"));
  }, [run]);
  useEffect(() => {
    // Issue one code per explicit opening, even in Strict Mode.
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) issue();
    });
    return () => {
      mounted = false;
    };
  }, [issue]);
  // Both times come from the server. Each login has one live ten-minute
  // code, so a receipt created since issuance consumes that code.
  const consumed =
    pairing &&
    items.some(
      (row) =>
        Date.parse(row.created_at) >= Date.parse(pairing.expires_at) - 600_000,
    );
  useEffect(() => {
    if (!pairing) return;
    if (consumed) {
      setPairing(null);
      return;
    }
    const timer = window.setTimeout(
      () => {
        setPairing(null);
        setError("codeFailed");
      },
      Math.max(0, Date.parse(pairing.expires_at) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [pairing, consumed]);

  const visibility = useRef(0);
  useEffect(() => {
    const obscure = () => {
      if (!document.hidden) return;
      visibility.current++;
      setViewer(null);
    };
    document.addEventListener("visibilitychange", obscure);
    return () => document.removeEventListener("visibilitychange", obscure);
  }, []);
  // An acknowledgement replaces the focused button, and Back replaces
  // the entire reader. Restore a usable target for keyboard-only displays.
  const reading = !!active && !expired;
  const acknowledged = !!active && active.status === "acknowledged";
  useLayoutEffect(() => {
    if (document.hidden) return;
    if (reading && !acknowledged) {
      content.current?.focus();
    } else if (reading) {
      dialogRef.current?.querySelector<HTMLElement>("[data-tv-back]")?.focus();
    } else if (document.activeElement === document.body) {
      dialogRef.current
        ?.querySelector<HTMLElement>("[data-tv-initial]")
        ?.focus();
    }
  }, [reading, acknowledged, dialogRef]);

  function open(item: ReportHandoff) {
    const generation = visibility.current;
    setError(null);
    void run(
      (signal) => openIncomingReport(item, signal),
      (text) => {
        if (!document.hidden && visibility.current === generation)
          setViewer({ item, text });
      },
      () => setError("verifyFailed"),
    );
  }
  function confirm() {
    if (
      !active ||
      active.status !== "sent" ||
      !content.current ||
      document.hidden ||
      content.current.closest("[hidden],[inert],[aria-hidden=true]")
    )
      return;
    setError(null);
    void run(
      (signal) => confirmIncomingReport(active, signal),
      record,
      () => setError("confirmFailed"),
    );
  }

  return (
    <div className="tv-dialog-backdrop tv-report-backdrop">
      <section
        data-tv-dialog
        role="dialog"
        aria-modal="true"
        aria-label={copy.receive}
        ref={dialogRef}
        className="tv-report-inbox"
        data-testid="tv-report-dialog"
      >
        <header>
          <h2>{copy.receive}</h2>
          <button
            type="button"
            data-tv-focus
            aria-label={copy.refresh}
            title={copy.refresh}
            data-testid="tv-report-refresh"
            onClick={() => void refresh()}
            disabled={expired}
          >
            <RefreshCw aria-hidden />
          </button>
          <button
            type="button"
            data-tv-focus
            data-tv-back={!active || undefined}
            data-tv-initial={!active || undefined}
            data-testid="tv-report-close"
            aria-label={copy.close}
            onClick={onClose}
          >
            <X aria-hidden />
          </button>
        </header>
        {expired ? (
          <p role="alert">{copy.signIn}</p>
        ) : (
          <>
            {unavailable && <p role="status">{copy.stale}</p>}
            {error && (error !== "codeFailed" || !active) && (
              <p role="alert">{copy[error]}</p>
            )}
            {viewer && active ? (
              <>
                <ResultLine {...viewer} />
                <p className="tv-report-hash">
                  {copy.verify} · <code>{active.report_sha256}</code>
                </p>
                <pre
                  data-testid="tv-report-content"
                  data-tv-focus
                  data-tv-scroll
                  tabIndex={0}
                  ref={content}
                  dir="ltr"
                >
                  {viewer.text}
                </pre>
                <footer>
                  <button
                    type="button"
                    data-tv-focus
                    data-tv-back
                    data-testid="tv-report-back"
                    onClick={() => {
                      setViewer(null);
                      setError(null);
                    }}
                  >
                    <ChevronLeft aria-hidden /> {copy.back}
                  </button>
                  {active.status === "acknowledged" ? (
                    <strong role="status" data-testid="tv-report-confirmed">
                      {copy.confirmed}
                    </strong>
                  ) : (
                    <button
                      type="button"
                      data-tv-focus
                      data-testid="tv-report-confirm"
                      disabled={busy}
                      onClick={confirm}
                    >
                      {copy.confirm}
                    </button>
                  )}
                </footer>
              </>
            ) : (
              <>
                {pairing && !consumed && <p>{copy.instructions}</p>}
                <div className="tv-report-pair">
                  {pairing && !consumed && (
                    <div>
                      <code data-testid="tv-report-code" dir="ltr">
                        {pairing.code}
                      </code>
                      <p>
                        {copy.until}{" "}
                        <time dateTime={pairing.expires_at}>
                          {new Date(pairing.expires_at).toLocaleTimeString(
                            locale,
                          )}
                        </time>
                      </p>
                    </div>
                  )}
                  <button
                    type="button"
                    data-tv-focus
                    data-testid="tv-report-renew"
                    disabled={busy}
                    onClick={issue}
                  >
                    {copy.renew}
                  </button>
                </div>
                <h3>{copy.inbox}</h3>
                {!items.length && !unavailable && (
                  <p role="status">{copy.empty}</p>
                )}
                {items.map((item) => (
                  <article
                    key={item.id}
                    data-testid="tv-report-item"
                    data-id={item.id}
                    data-status={item.status}
                  >
                    <div>
                      <time dateTime={item.created_at}>
                        {new Date(item.created_at).toLocaleString(locale)}
                      </time>
                      <p>
                        {item.status === "sent" ? copy.pending : copy.confirmed}{" "}
                        · <code>{item.report_sha256.slice(0, 12)}</code>
                      </p>
                    </div>
                    <button
                      type="button"
                      data-tv-focus
                      data-testid="tv-report-open"
                      disabled={busy}
                      onClick={() => open(item)}
                    >
                      {copy.open}
                    </button>
                  </article>
                ))}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
