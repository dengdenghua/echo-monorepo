import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PinIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { writeCoworkBlackboard } from "@/core/cowork/api";
import { coworkQueryKeys, useCoworkGroup } from "@/core/cowork/hooks";

export function CoordinationBlackboardPanel({
  threadId,
  canWrite,
}: {
  threadId: string;
  canWrite: boolean;
}) {
  const client = useQueryClient();
  const group = useCoworkGroup(threadId);
  const [boardKey, setBoardKey] = useState("");
  const [boardVal, setBoardVal] = useState("");

  const rawBoard = group.data?.blackboard ?? {};
  const entries = Object.entries(rawBoard).filter(
    ([key]) => key !== "_shared_canvas_v1",
  );

  const write = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      writeCoworkBlackboard(threadId, key, value),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: coworkQueryKeys.group(threadId) });
      setBoardKey("");
      setBoardVal("");
    },
  });

  return (
    <div className="space-y-2.5 text-xs" data-testid="coordination-blackboard-panel">
      <p className="text-muted-foreground">
        共享黑板用于保存全员共识、硬约束和关键前提，所有后续子任务都会同步读取。
      </p>
      {entries.length === 0 ? (
        <p className="rounded border border-dashed p-3 text-center text-muted-foreground">
          还没有写入共识或约束条件。
        </p>
      ) : (
        <ul className="space-y-1.5">
          {entries.map(([k, val]) => {
            const text =
              typeof val === "string"
                ? val
                : typeof val === "object" && val !== null && "value" in val
                  ? String(val.value ?? "")
                  : JSON.stringify(val);
            return (
              <li key={k} className="rounded border border-border/60 bg-muted/20 p-2">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <PinIcon className="size-3 text-primary" aria-hidden="true" />
                  <span>{k}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                  {text}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {canWrite && (
        <form
          className="flex flex-wrap gap-1.5 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!boardKey.trim() || !boardVal.trim()) return;
            write.mutate({ key: boardKey.trim(), value: boardVal.trim() });
          }}
        >
          <input
            type="text"
            aria-label="共识键名"
            value={boardKey}
            onChange={(e) => setBoardKey(e.target.value)}
            placeholder="项名称（如：预算上限）"
            className="w-32 rounded border bg-background px-2 py-1"
          />
          <input
            type="text"
            aria-label="共识内容"
            value={boardVal}
            onChange={(e) => setBoardVal(e.target.value)}
            placeholder="具体约束或共识结论"
            className="min-w-0 flex-1 rounded border bg-background px-2 py-1"
          />
          <button
            type="submit"
            disabled={write.isPending || !boardKey.trim() || !boardVal.trim()}
            className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-primary-foreground disabled:opacity-50"
          >
            <PlusIcon className="size-3" />
            写入黑板
          </button>
        </form>
      )}
      {write.isError && (
        <p role="alert" className="text-destructive">
          {write.error.message}
        </p>
      )}
    </div>
  );
}
