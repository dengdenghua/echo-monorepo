import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranchIcon } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  applySwarmPatch,
  inspectSwarmPatch,
  listSwarmSessions,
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

  const sessionsQuery = useQuery({
    queryKey: ["swarm", "sessions", normalizedThreadId ?? "all"],
    queryFn: () => listSwarmSessions(normalizedThreadId),
    enabled: Boolean(normalizedThreadId),
    staleTime: 4000,
  });

  const unappliedPatches = useMemo(() => {
    const active = sessionsQuery.data?.sessions[0];
    if (!active) return [];
    return Object.values(active.workers).filter(
      (w) => Boolean(w.candidate_patch_hash) && !w.patch_applied,
    );
  }, [sessionsQuery.data]);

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
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <GitBranchIcon className="size-3.5 text-primary" />
            <span>蜂群 Worktree 待合入补丁（{unappliedPatches.length}）</span>
          </div>
          {unappliedPatches.map((w) => (
            <div
              key={w.name}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 bg-background px-2.5 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-[10px]">
                  @{w.name}
                </Badge>
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  {w.candidate_patch_hash}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => inspectMutation.mutate(w.candidate_patch_hash!)}
                >
                  预览补丁
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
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
                    className="h-6 px-2 text-[11px]"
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
              <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-[11px]">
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
