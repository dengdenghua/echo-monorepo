import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangleIcon, CheckCircle2Icon, GitBranchIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  applySwarmPatch,
  inspectSwarmPatch,
  listSwarmSessions,
  preflightSwarmPatches,
  type SwarmPatchPreflightResult,
  type SwarmPatchResult,
} from "@/core/swarm/api";
import { AgentDiffPage } from "../agent-workbench-pages";
import type { DiffEntry } from "../agent-workbench-utils";

export function WorkbenchDiffTab({
  threadId,
  entries,
  emptyActions,
}: {
  threadId?: string | null;
  entries: DiffEntry[];
  emptyActions?: ReactNode;
}) {
  const qc = useQueryClient();
  const normalizedThreadId = threadId?.trim() || undefined;
  const [patchPreview, setPatchPreview] = useState<SwarmPatchResult | null>(
    null,
  );
  const [preflightResult, setPreflightResult] =
    useState<SwarmPatchPreflightResult | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ["swarm", "sessions", normalizedThreadId ?? "all"],
    queryFn: () => listSwarmSessions(normalizedThreadId),
    enabled: Boolean(normalizedThreadId),
    staleTime: 4000,
  });

  const activeSession = sessionsQuery.data?.sessions[0];
  const unappliedPatches = useMemo(() => {
    if (!activeSession) return [];
    return Object.values(activeSession.workers).filter(
      (w) => Boolean(w.candidate_patch_hash) && !w.patch_applied,
    );
  }, [activeSession]);

  const preflightMutation = useMutation({
    mutationFn: (sessionId: string) => preflightSwarmPatches(sessionId),
    onSuccess: (res) => setPreflightResult(res),
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "冲突预检失败"),
  });

  const inspectMutation = useMutation({
    mutationFn: (patchHash: string) => inspectSwarmPatch(patchHash),
    onSuccess: (res) => setPatchPreview(res),
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "预览补丁失败"),
  });

  const applyMutation = useMutation({
    mutationFn: (payload: Parameters<typeof applySwarmPatch>[0]) =>
      applySwarmPatch(payload),
    onSuccess: () => {
      setPatchPreview(null);
      void qc.invalidateQueries({ queryKey: ["swarm", "sessions"] });
      toast.success("Worktree 候选补丁已应用");
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "应用补丁失败"),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {unappliedPatches.length > 0 && (
        <section
          className="shrink-0 space-y-2 border-b border-border-subtle bg-muted/25 px-3 py-2.5 text-xs"
          data-testid="diff-worktree-patches"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <GitBranchIcon className="size-3.5 text-primary" />
              <span>蜂群 Worktree 待合入补丁（{unappliedPatches.length}）</span>
            </div>
            {activeSession ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="btn-swarm-patch-preflight"
                disabled={preflightMutation.isPending}
                onClick={() => preflightMutation.mutate(activeSession.session_id)}
                className="h-6 px-2 text-micro"
              >
                <ShieldCheckIcon className="mr-1 size-3 text-primary" />
                {preflightMutation.isPending ? "检测中…" : "冲突预检"}
              </Button>
            ) : null}
          </div>
          {preflightResult ? (
            <div
              data-testid="swarm-preflight-summary"
              className={`rounded border px-2.5 py-2 text-micro ${
                preflightResult.safe_to_batch_apply
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              }`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                {preflightResult.safe_to_batch_apply ? (
                  <CheckCircle2Icon className="size-3.5 shrink-0" />
                ) : (
                  <AlertTriangleIcon className="size-3.5 shrink-0" />
                )}
                <span>
                  {preflightResult.safe_to_batch_apply
                    ? `无文件冲突 · 可按顺序安全合入（${preflightResult.recommended_order.join(" → ")}）`
                    : `检测到 ${preflightResult.conflicts.length} 处文件重叠，建议顺序：${preflightResult.recommended_order.join(" → ")}`}
                </span>
              </div>
              {preflightResult.conflicts.length > 0 ? (
                <ul className="mt-1 space-y-0.5 pl-5 font-mono text-micro">
                  {preflightResult.conflicts.map((c) => (
                    <li key={c.file}>
                      {c.file} ← {c.workers.map((w) => `@${w}`).join(", ")}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {unappliedPatches.map((w) => (
            <div
              key={w.name}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 bg-background px-2.5 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-micro">
                  @{w.name}
                </Badge>
                <span className="truncate font-mono text-micro text-muted-foreground">
                  {w.candidate_patch_hash}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-micro"
                  onClick={() => inspectMutation.mutate(w.candidate_patch_hash!)}
                >
                  预览补丁
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-6 px-2 text-micro"
                  onClick={() =>
                    applyMutation.mutate({ patch_hash: w.candidate_patch_hash! })
                  }
                >
                  应用补丁
                </Button>
              </div>
            </div>
          ))}
          {patchPreview?.diff && (
            <div className="space-y-1 rounded border border-border bg-background p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  {patchPreview.files?.join(", ") || "候选补丁预览"}
                </span>
                {patchPreview.inspection_id && (
                  <Button
                    type="button"
                    size="sm"
                    className="h-6 px-2 text-micro"
                    onClick={() =>
                      applyMutation.mutate({
                        inspection_id: patchPreview.inspection_id,
                      })
                    }
                  >
                    确认应用
                  </Button>
                )}
              </div>
              <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-micro">
                {patchPreview.diff}
              </pre>
            </div>
          )}
        </section>
      )}
      <div className="min-h-0 flex-1 overflow-hidden flex flex-col">
        <AgentDiffPage entries={entries} emptyActions={emptyActions} />
      </div>
    </div>
  );
}
