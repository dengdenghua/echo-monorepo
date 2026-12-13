import { RefreshCwIcon, TvIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { isApiErrorStatus } from "@/core/api/request";
import { useI18n } from "@/core/i18n/hooks";
import { reportHandoffCopy } from "@/core/i18n/locales/report-handoff";
import type { FileComparison } from "@/core/uploads/comparisons";
import {
  listReportDeliveries,
  sendReport,
  type ReportHandoff,
} from "@/core/uploads/report-handoffs";
import { reportReceiverLink } from "@/core/uploads/report-receiver";
import { useReportHandoffs } from "@/core/uploads/use-report-handoffs";

type Props = { thread: string; record: FileComparison; disabled: boolean };

export function SendReportToTV(props: Props) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  if (props.record.status !== "approved" || !props.record.report_sha256)
    return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        data-testid="comparison-send-tv"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        <TvIcon /> {reportHandoffCopy(locale).sendTV}
      </Button>
      {open && <SendPanel key={props.record.id} {...props} />}
    </>
  );
}

function SendPanel({ thread, record, disabled }: Props) {
  const { locale } = useI18n();
  const copy = reportHandoffCopy(locale);
  const list = useCallback(
    (signal: AbortSignal) => listReportDeliveries(thread, record, signal),
    [thread, record],
  );
  const history = useReportHandoffs(list);
  const receiver = reportReceiverLink();
  const [input, setInput] = useState("");
  const [error, setError] = useState<"invalid" | "sendFailed" | null>(null);
  const retry = useRef<{ code: string; id: string } | null>(null);
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  const valid = /^[A-F0-9]{12}$/.test(code);
  if (history.expired) return <p role="alert">{copy.signIn}</p>;

  function submit() {
    if (disabled || !valid) return;
    setError(null);
    void history.run(
      (signal) => {
        if (retry.current?.code !== code)
          retry.current = { code, id: crypto.randomUUID() };
        return sendReport(thread, record, code, retry.current.id, signal);
      },
      (result) => {
        retry.current = null;
        setInput("");
        history.record(result);
      },
      (err) =>
        setError(
          isApiErrorStatus(err, 400, 404, 409, 422) ? "invalid" : "sendFailed",
        ),
    );
  }

  function receipt(row: ReportHandoff, latest = false) {
    const when = row.acknowledged_at ?? row.created_at;
    return (
      <p
        key={row.id}
        data-testid={latest ? "comparison-tv-status" : undefined}
        data-status={row.status === "acknowledged" ? "confirmed" : "sent"}
        data-id={row.id}
        className="flex flex-wrap items-center justify-between gap-1 text-xs"
      >
        <strong>{copy[row.status]}</strong>
        <time dateTime={when}>{new Date(when).toLocaleString(locale)}</time>
      </p>
    );
  }

  return (
    <section className="grid min-w-0 basis-full gap-2 border-t pt-3">
      <p className="text-xs text-muted-foreground">
        {receiver
          ? receiver.local
            ? copy.localOnly
            : copy.onDevice
          : copy.how}
      </p>
      {receiver && (
        <code
          dir="ltr"
          className="select-all rounded-lg bg-muted px-2 py-1.5 text-xs [overflow-wrap:anywhere]"
          data-testid="comparison-tv-address"
        >
          {receiver.url}
        </code>
      )}
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs font-medium">
          {copy.code}
          <input
            data-testid="comparison-tv-code"
            className="mt-1 block h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 font-mono text-sm uppercase"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            value={input}
            disabled={disabled || history.busy}
            onChange={(event) => {
              setInput(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
          />
        </label>
        <Button
          type="button"
          data-testid="comparison-tv-send"
          onClick={submit}
          disabled={disabled || !valid || history.busy}
        >
          {copy.send}
        </Button>
        <Button
          type="button"
          data-testid="comparison-tv-refresh"
          size="icon"
          aria-label={copy.refresh}
          variant="ghost"
          onClick={() => void history.refresh()}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <div aria-live="polite">
        {history.items[0] && receipt(history.items[0], true)}
        {history.unavailable && (
          <p className="text-xs text-muted-foreground">{copy.stale}</p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {copy[error]}
          </p>
        )}
      </div>
      {history.items.length > 1 && (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {copy.history}
          </summary>
          {history.items.slice(1).map((row) => receipt(row))}
        </details>
      )}
    </section>
  );
}
