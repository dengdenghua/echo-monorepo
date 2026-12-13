import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { useActiveAgentId } from "@/core/agents/active";
import { primaryPersonaAgentIdOrDefault } from "@/core/agents/persona-policy";
import { getAPIClient } from "@/core/api/api-client";
import { isApiErrorStatus } from "@/core/api/request";
import { markThreadBorn, unbornThreadFailure } from "@/core/api/unborn-threads";
import { currentActorScope, getAuthSessionRevision } from "@/core/auth/api";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { downloadTextFile } from "@/core/sharing/download";
import {
  listUploadedFiles,
  uploadFiles,
  type UploadedFileInfo,
} from "@/core/uploads/api";
import {
  comparisonFiles,
  comparisonReport,
  createComparison,
  decideComparison,
  listComparisons,
  MAX_COMPARISON_SIZE,
  prepareComparisonThread,
  type ComparisonDecision,
  type FileComparison,
} from "@/core/uploads/comparisons";

type Failure =
  | "loadError"
  | "uploadError"
  | "createError"
  | "decisionError"
  | "downloadError";
type Action = (signal: AbortSignal, active: () => boolean) => Promise<void>;

function validRecord(record: FileComparison) {
  const digest = (value: unknown) =>
    typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  return (
    typeof record?.id === "string" &&
    !!record.id &&
    typeof record.field === "string" &&
    typeof record.difference === "string" &&
    typeof record.created_at === "string" &&
    Number.isFinite(Date.parse(record.created_at)) &&
    digest(record.fingerprint) &&
    [record.left, record.right].every(
      (source) =>
        typeof source?.name === "string" &&
        typeof source.value === "string" &&
        digest(source.sha256),
    ) &&
    (record.status === "approved"
      ? digest(record.report_sha256)
      : (record.status === "pending" || record.status === "rejected") &&
        record.report_sha256 === null)
  );
}

export function useFileComparisons(
  threadId: string,
  isDraft: boolean,
  title: string,
) {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const agent = primaryPersonaAgentIdOrDefault(useActiveAgentId());
  const [owner] = useState(() => ({
    actor: currentActorScope(),
    session: getAuthSessionRevision(),
  }));
  const [files, setFiles] = useState<UploadedFileInfo[]>([]);
  const [records, setRecords] = useState<FileComparison[]>([]);
  const [historyOnly, setHistoryOnly] = useState(false);
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [field, setField] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<
    Failure | "conflict" | "invalid" | "unconfirmed" | null
  >(null);
  const flight = useRef<AbortController | null>(null);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const run = useCallback(
    async (failure: Failure, action: Action) => {
      if (flight.current) return;
      const request = new AbortController();
      const active = () =>
        !request.signal.aborted &&
        owner.actor === currentActorScope() &&
        owner.session === getAuthSessionRevision();
      function clearPrivateState() {
        setRecords([]);
        setFiles([]);
        setLeft("");
        setRight("");
        setField("");
        setHistoryOnly(false);
        setError("loadError");
      }
      if (!active()) return clearPrivateState();
      flight.current = request;
      setBusy(true);
      setError(null);
      try {
        await action(request.signal, active);
      } catch (e) {
        if (!active()) return;
        if (isApiErrorStatus(e, 401, 403)) clearPrivateState();
        else if (isApiErrorStatus(e, 409)) setError("conflict");
        else if (
          failure === "createError" &&
          !isApiErrorStatus(e, 400, 413, 422)
        )
          setError("unconfirmed");
        else setError(failure);
      } finally {
        if (flight.current === request) {
          flight.current = null;
          if (!active()) clearPrivateState();
          setBusy(false);
        }
      }
    },
    [owner],
  );

  const refresh = useCallback(
    () =>
      run("loadError", async (signal, active) => {
        setFiles([]);
        setRecords([]);
        setHistoryOnly(false);
        setLeft("");
        setRight("");
        // An empty /new draft (or the fixed assistant before its first turn)
        // has no remote state. Do not treat a failed list request as empty.
        if (
          unbornThreadFailure(
            "GET",
            "/api/threads/" + encodeURIComponent(threadId),
          )
        )
          return;
        if (isDraft) {
          const draft = await getAPIClient().threads.exists(threadId);
          if (!active() || !draft.exists) return;
        }
        const [uploads, history] = await Promise.allSettled([
          listUploadedFiles(threadId, signal),
          listComparisons(threadId, signal),
        ]);
        if (!active()) return;
        if (history.status === "rejected") throw history.reason;
        const { items } = history.value;
        if (
          !Array.isArray(items) ||
          !items.every(validRecord) ||
          new Set(items.map((item) => item.id)).size !== items.length
        )
          throw new Error("Invalid comparison history");
        // A fresh, authorized review journal is independent of attachment
        // storage. Never recover from access errors or an invalid response.
        if (uploads.status === "rejected") {
          const cause: unknown = uploads.reason;
          if (
            !(cause instanceof TypeError) &&
            !isApiErrorStatus(cause, 408, 429, 500, 502, 503, 504)
          )
            throw cause;
          setHistoryOnly(true);
          setRecords(items);
          return;
        }
        const available = comparisonFiles(threadId, uploads.value.files);
        setFiles(available);
        setRecords(items);
        if (available.length === 2) {
          setLeft(available[0]!.artifact_url);
          setRight(available[1]!.artifact_url);
        }
      }),
    [isDraft, run, threadId],
  );

  useLayoutEffect(() => {
    void refresh();
    return () => {
      flight.current?.abort();
      flight.current = null;
    };
  }, [refresh]);

  function upload(selected: File[]) {
    if (locked || !selected.length) return;
    if (
      selected.length > 2 ||
      selected.some(
        (f) => !/\.json$/i.test(f.name) || f.size > MAX_COMPARISON_SIZE,
      )
    ) {
      setError("invalid");
      return;
    }
    void run("uploadError", async (signal, active) => {
      const result = await uploadFiles(threadId, selected, signal);
      if (!active()) return;
      const added = comparisonFiles(threadId, result.files);
      if (!result.success || added.length !== selected.length)
        throw new Error("Upload incomplete");
      markThreadBorn(threadId);
      setFiles((previous) => [...added, ...previous]);
      if (added.length === 2 || !left) setLeft(added[0]!.artifact_url);
      if (added.length === 2) setRight(added[1]!.artifact_url);
      else if (left) setRight(added[0]!.artifact_url);
    });
  }

  const downloadLocked =
    busy ||
    error === "conflict" ||
    error === "decisionError" ||
    error === "loadError";
  const locked = downloadLocked || historyOnly;
  const canCreate =
    !locked &&
    !!left &&
    !!right &&
    left !== right &&
    !!field.trim() &&
    Array.from(field).length <= 64 &&
    !/\p{Cc}/u.test(field);

  function create() {
    if (!canCreate) return;
    void run("createError", async (signal, active) => {
      // Reuse the idempotency key if the server committed but the response
      // was lost. A new input or a confirmed result starts a new request.
      const key = JSON.stringify([left, right, field]);
      if (retry.current?.key !== key)
        retry.current = { key, id: crypto.randomUUID() };
      const client_id = retry.current.id;
      if (isDraft) {
        await prepareComparisonThread(
          threadId,
          title + " · " + field,
          agent,
          active,
        );
        if (!active()) return;
      }
      const record = await createComparison(
        threadId,
        { client_id, left, right, field },
        signal,
      );
      if (!active()) return;
      retry.current = null;
      setRecords((rows) => [
        record,
        ...rows.filter((row) => row.id !== record.id),
      ]);
      setLeft("");
      setRight("");
      setField("");
      void cache.invalidateQueries({ queryKey: ["threads", "search"] });
      if (isDraft)
        void navigate(taskWorkspaceRoute({ threadId, agentId: agent }), {
          replace: true,
          state: { showFileComparison: threadId },
        });
    });
  }

  function decide(record: FileComparison, decision: ComparisonDecision) {
    if (locked || record.status !== "pending") return;
    void run("decisionError", async (signal, active) => {
      const updated = await decideComparison(
        threadId,
        record,
        decision,
        signal,
      );
      if (!active()) return;
      if (
        updated.id !== record.id ||
        updated.fingerprint !== record.fingerprint ||
        updated.status !== (decision === "approve" ? "approved" : "rejected")
      )
        throw new Error("Comparison changed");
      setRecords((rows) =>
        rows.map((item) => (item.id === record.id ? updated : item)),
      );
    });
  }

  function download(record: FileComparison) {
    if (downloadLocked || record.status !== "approved" || !record.report_sha256)
      return;
    void run("downloadError", async (signal, active) => {
      const report = await comparisonReport(threadId, record, signal);
      if (active())
        downloadTextFile(report.markdown, report.filename, "text/markdown");
    });
  }

  return {
    files,
    records,
    left,
    setLeft,
    right,
    setRight,
    field,
    setField,
    error,
    busy,
    historyOnly,
    downloadLocked,
    locked,
    canCreate,
    upload,
    refresh,
    create,
    decide,
    download,
  };
}
