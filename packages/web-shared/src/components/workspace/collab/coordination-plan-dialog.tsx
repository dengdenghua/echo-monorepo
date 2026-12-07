import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  coordinationRequest,
  type CoordinationPlanDraftItem,
} from "@/core/cowork/coordination";

export function CoordinationPlanDialog({
  open,
  onOpenChange,
  threadId,
  members,
  runnerEnabled,
  canWrite,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadId: string;
  members: { id: string; name: string }[];
  runnerEnabled: boolean;
  canWrite: boolean;
}) {
  const client = useQueryClient();
  const [goal, setGoal] = useState("");
  const [items, setItems] = useState<CoordinationPlanDraftItem[]>([]);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const draft = useMutation({
    mutationFn: (text: string) =>
      coordinationRequest<{ goal: string; items: CoordinationPlanDraftItem[] }>(
        threadId,
        "/plan/draft",
        { goal: text },
      ),
    onSuccess: (res) => {
      setItems(res.items ?? []);
      setRequestId(crypto.randomUUID());
    },
  });

  const dispatch = useMutation({
    mutationFn: () =>
      coordinationRequest<{ tasks: unknown[] }>(threadId, "/plan/dispatch", {
        request_id: requestId,
        items,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["coordination", threadId] });
      setGoal("");
      setItems([]);
      onOpenChange(false);
    },
  });

  const errorMessage =
    (draft.isError ? draft.error.message : "") ||
    (dispatch.isError ? dispatch.error.message : "");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="max-w-2xl">
        <DialogTitle className="flex items-center gap-1.5">
          <SparklesIcon className="size-4 text-primary" aria-hidden="true" />
          智能分工 · 人机共规划
        </DialogTitle>
        <DialogDescription>
          先由系统按正交视角拆解并行子任务与依赖汇总节点，你可以直接改派成员或调整要求后再一键启动。
        </DialogDescription>
        <div className="space-y-3 text-xs">
          <div className="flex gap-2">
            <input
              type="text"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="输入总体目标，例如：对比三色激光与混光投影并输出选型建议"
              aria-label="分工总体目标"
              className="min-w-0 flex-1 rounded-md border bg-background px-2.5 py-1.5"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!goal.trim() || draft.isPending || !canWrite}
              onClick={() => draft.mutate(goal.trim())}
            >
              {draft.isPending ? "拆解中…" : "生成分工草案"}
            </Button>
          </div>

          {items.length > 0 && (
            <div className="max-h-72 space-y-2 overflow-auto pr-1">
              {items.map((item, idx) => (
                <div
                  key={item.temp_id}
                  className="space-y-1.5 rounded-md border p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {item.temp_id}
                    </span>
                    <select
                      aria-label={`${item.temp_id} 执行成员`}
                      className="rounded border bg-background px-1.5 py-1 text-xs"
                      value={item.assignee}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, assignee: e.target.value } : row,
                          ),
                        )
                      }
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    {item.depends_on.length > 0 && (
                      <span className="text-xs text-muted-foreground">
                        依赖：{item.depends_on.join("、")}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`删除 ${item.temp_id}`}
                      onClick={() =>
                        setItems((prev) =>
                          prev
                            .filter((_, i) => i !== idx)
                            .map((row) => ({
                              ...row,
                              depends_on: row.depends_on.filter(
                                (d) => d !== item.temp_id,
                              ),
                            })),
                        )
                      }
                      className="ml-auto text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    aria-label={`${item.temp_id} 任务内容`}
                    value={item.prompt}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, prompt: e.target.value } : row,
                        ),
                      )
                    }
                    className="w-full resize-y rounded border bg-background p-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
          )}

          {errorMessage && (
            <p role="alert" className="text-destructive">
              {errorMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                setItems((prev) => [
                  ...prev,
                  {
                    temp_id: `step-${prev.length + 1}`,
                    assignee: members[0]?.id ?? "",
                    prompt: goal.trim() || "补充子任务要求",
                    depends_on: [],
                  },
                ])
              }
              disabled={!members.length}
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
            >
              <PlusIcon className="size-3" />
              添加子任务
            </button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                关闭
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  !items.length ||
                  items.some((i) => !i.prompt.trim() || !i.assignee) ||
                  dispatch.isPending ||
                  !runnerEnabled ||
                  !canWrite
                }
                onClick={() => dispatch.mutate()}
              >
                {dispatch.isPending
                  ? "启动中…"
                  : `确认并行启动 (${items.length})`}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
