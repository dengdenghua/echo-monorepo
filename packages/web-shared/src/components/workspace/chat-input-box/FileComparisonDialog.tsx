import {
  ArrowLeftRightIcon,
  DownloadIcon,
  FileUpIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/core/i18n/hooks";
import { fileComparisonCopy } from "@/core/i18n/locales/file-comparison";
import type { FileComparison } from "@/core/uploads/comparisons";

import { SendReportToTV } from "./SendReportToTV";
import { useFileComparisons } from "./useFileComparisons";

type Props = { threadId: string; isDraft: boolean; onClose: () => void };
type ComparisonState = ReturnType<typeof useFileComparisons>;

const control =
  "mt-1 h-9 w-full min-w-0 truncate rounded-lg border border-input bg-background px-2 text-sm disabled:opacity-60";

export default function FileComparisonDialog({
  threadId,
  isDraft,
  onClose,
}: Props) {
  const { locale } = useI18n();
  const copy = fileComparisonCopy(locale);
  const state = useFileComparisons(threadId, isDraft, copy.threadTitle);
  const picker = useRef<HTMLInputElement>(null);
  const select = (side: "left" | "right") => (
    <label className="min-w-0 text-xs font-medium">
      {copy[side]}
      <select
        className={control}
        data-testid={"comparison-" + side}
        value={state[side]}
        disabled={state.locked}
        onChange={(e) =>
          (side === "left" ? state.setLeft : state.setRight)(e.target.value)
        }
      >
        <option value="">{copy.choose}</option>
        {state.files.map((file) => (
          <option
            key={file.artifact_url}
            value={file.artifact_url}
            disabled={
              state[side === "left" ? "right" : "left"] === file.artifact_url
            }
          >
            {file.filename}
            {state.files.some(
              (other) => other !== file && other.filename === file.filename,
            )
              ? " · " + file.artifact_url.split("/").at(-2)?.slice(-8)
              : ""}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-testid="file-comparison-dialog"
        className="gap-3 p-4 sm:max-w-2xl sm:p-6"
      >
        <DialogHeader className="min-w-0 pr-14 text-left sm:pr-10">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.hint}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 items-center gap-2">
          <input
            type="file"
            ref={picker}
            multiple
            accept=".json,application/json"
            hidden
            disabled={state.locked}
            data-testid="comparison-upload"
            onChange={(event) => {
              const selected = Array.from(event.target.files ?? []);
              event.target.value = "";
              state.upload(selected);
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={state.locked}
            onClick={() => picker.current?.click()}
          >
            <FileUpIcon />
            {copy.upload}
          </Button>
          {state.busy && (
            <LoaderCircleIcon
              role="status"
              aria-label={copy.checking}
              className="size-4 animate-spin"
            />
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={state.busy}
            data-testid="comparison-refresh"
            onClick={() => void state.refresh()}
          >
            <RefreshCwIcon />
            {copy.refresh}
          </Button>
        </div>
        <div className="grid min-w-0 items-end gap-2 sm:grid-cols-[1fr_auto_1fr]">
          {select("left")}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="justify-self-center"
            aria-label={copy.swap}
            title={copy.swap}
            data-testid="comparison-swap"
            disabled={state.locked}
            onClick={() => {
              state.setLeft(state.right);
              state.setRight(state.left);
            }}
          >
            <ArrowLeftRightIcon />
          </Button>
          {select("right")}
        </div>
        <div className="flex min-w-0 items-end gap-2">
          <label className="min-w-0 flex-1 text-xs font-medium">
            {copy.field}
            <input
              data-testid="comparison-field"
              className={control}
              autoComplete="off"
              spellCheck={false}
              value={state.field}
              disabled={state.locked}
              onChange={(e) => state.setField(e.target.value)}
            />
          </label>
          <Button
            type="button"
            data-testid="comparison-create"
            disabled={!state.canCreate}
            onClick={state.create}
          >
            {copy.create}
          </Button>
        </div>
        {state.historyOnly && (
          <p
            role="status"
            data-testid="comparison-history-only"
            className="text-sm"
          >
            {copy.historyOnly}
          </p>
        )}
        {state.error && (
          <p
            role="alert"
            data-testid="comparison-error"
            className="text-sm text-destructive"
          >
            {copy[state.error]}
          </p>
        )}
        {state.records.map((record) => (
          <ComparisonRecord
            key={record.id}
            threadId={threadId}
            record={record}
            state={state}
          />
        ))}
      </DialogContent>
    </Dialog>
  );
}

function ComparisonRecord({
  threadId,
  record,
  state,
}: {
  threadId: string;
  record: FileComparison;
  state: ComparisonState;
}) {
  const { locale } = useI18n();
  const copy = fileComparisonCopy(locale);
  return (
    <article
      className="grid min-w-0 gap-3 rounded-xl border bg-muted/30 p-3 text-sm"
      data-testid="comparison-record"
      data-id={record.id}
      data-status={record.status}
    >
      <header className="flex flex-wrap items-center gap-2">
        <strong className="break-all font-mono">{record.field}</strong>
        <time
          className="text-xs text-muted-foreground"
          dateTime={record.created_at}
        >
          {new Date(record.created_at).toLocaleString(locale)}
        </time>
        <span className="ml-auto rounded-md bg-background px-2 py-1 text-xs font-medium">
          {copy[record.status]}
        </span>
      </header>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        {(["left", "right"] as const).map((side) => (
          <div
            key={side}
            className="min-w-0 space-y-1 rounded-lg border bg-background p-2"
          >
            <p className="break-all text-xs">
              {copy[side]} · <bdi>{record[side].name}</bdi>
            </p>
            <strong
              dir="ltr"
              className="block break-all font-mono text-lg"
              data-testid={"comparison-" + side + "-value"}
            >
              {record[side].value}
            </strong>
            <p className="text-xs text-muted-foreground">SHA-256</p>
            <code
              className="block select-text break-all text-xs"
              data-testid={"comparison-" + side + "-sha256"}
            >
              {record[side].sha256}
            </code>
          </div>
        ))}
      </div>
      <p className="flex flex-wrap justify-between gap-2">
        {copy.difference}
        <strong
          dir="ltr"
          className="break-all font-mono"
          data-testid="comparison-difference"
        >
          {record.difference}
        </strong>
      </p>
      <div className="text-xs">
        <p className="text-muted-foreground">{copy.fingerprint}</p>
        <code
          className="block select-text break-all"
          data-testid="comparison-fingerprint"
        >
          {record.fingerprint}
        </code>
      </div>
      {record.status === "pending" && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="comparison-reject"
            disabled={state.locked}
            onClick={() => state.decide(record, "reject")}
          >
            {copy.reject}
          </Button>
          <Button
            type="button"
            data-testid="comparison-approve"
            disabled={state.locked}
            onClick={() => state.decide(record, "approve")}
          >
            {copy.approve}
          </Button>
        </div>
      )}
      {record.status === "approved" && (
        <div className="flex min-w-0 flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="comparison-download"
            disabled={state.downloadLocked || !record.report_sha256}
            onClick={() => state.download(record)}
          >
            <DownloadIcon />
            {copy.download}
          </Button>
          <SendReportToTV
            thread={threadId}
            record={record}
            disabled={state.locked}
          />
        </div>
      )}
    </article>
  );
}
