import { GitBranchIcon, Loader2Icon, PlayIcon } from "lucide-react";

import type { EchoTaskProjection } from "@/appliance/task-space";

export function TakeoverConfirmDialog({
  task,
  busy,
  onCancel,
  onConfirm,
}: {
  task: EchoTaskProjection;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="absolute inset-0 z-30 grid place-items-center bg-scrim/30 p-5 backdrop-blur-sm">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-label="确认接管任务"
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-breach/10 text-breach">
            <GitBranchIcon className="size-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              接管这个中断任务？
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Echo 将让当前 Agent worker 重新取得“
              {task.title}
              ”的租约。这个动作不会自动执行任务；接管后仍需回到原任务确认并继续。
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground hover:bg-background"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-breach px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-breach disabled:cursor-wait disabled:opacity-60"
          >
            {busy && <Loader2Icon className="size-3.5 animate-spin" />}
            确认接管
          </button>
        </div>
      </section>
    </div>
  );
}

export function ResumeConfirmDialog({
  task,
  busy,
  onCancel,
  onConfirm,
}: {
  task: EchoTaskProjection;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="absolute inset-0 z-30 grid place-items-center bg-scrim/30 p-5 backdrop-blur-sm">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-label="确认恢复任务执行"
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
            <PlayIcon className="size-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              从 Agent 检查点继续？
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Echo 将在原线程恢复“{task.title}
              ”，随后打开原任务查看实时进度。新的系统操作仍会按原规则等待人工确认，不会自动批准。
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground hover:bg-background"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary disabled:cursor-wait disabled:opacity-60"
          >
            {busy && <Loader2Icon className="size-3.5 animate-spin" />}
            确认恢复
          </button>
        </div>
      </section>
    </div>
  );
}
