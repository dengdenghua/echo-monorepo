import { FileInputIcon } from "lucide-react";
import { useState } from "react";
import { tryInsertDraft } from "@/core/messages/heading-editor";
import { approvalNotice } from "@/core/messages/report-retry";

type DraftResult = ReturnType<typeof tryInsertDraft> | null;

function feedback(result: DraftResult, zh: boolean) {
  switch (result) {
    case "engine":
      return zh
        ? "当前引擎不支持这项调研。请先切换到 Echo，再填回原任务。"
        : "This research needs Echo. Switch to Echo, then restore the request.";
    case "draft":
      return zh
        ? "已有草稿，未覆盖。请先保存草稿，再用空输入框重试。"
        : "Your draft is unchanged. Save it before retrying with an empty editor.";
    case true:
      return zh
        ? "原任务已填入。核对后请手动发送。"
        : "Draft restored. Check it before sending.";
    case false:
      return zh
        ? "未填入。请在当前对话的「通用」模式下，等输入框空闲后重试。"
        : "Use General mode in this thread and try again when the editor is ready.";
    default:
      return zh
        ? "旧确认不会重发。填回原任务后，请手动发送，重新核对数据和文件。"
        : "Restore the request as a draft. Send it to review the data and files again.";
  }
}

export function InterruptedApproval({
  draft,
  thread,
  zh,
}: {
  draft: string | null;
  thread: string | null;
  zh: boolean;
}) {
  const [result, setResult] = useState<DraftResult>(null);
  if (!draft || !thread) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">{approvalNotice(zh)}</p>
    );
  }
  return (
    <div className="mt-2 flex max-w-xl flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 p-3">
      <p
        role="status"
        className="min-w-0 flex-1 basis-52 text-xs leading-5 text-muted-foreground"
      >
        {feedback(result, zh)}
      </p>
      <button
        type="button"
        data-report-restart=""
        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={(event) => {
          if (!event.nativeEvent.isTrusted) return;
          setResult(tryInsertDraft(thread, draft, event.nativeEvent));
        }}
      >
        <FileInputIcon className="size-4" aria-hidden="true" />
        {zh ? "填回原任务" : "Restore request"}
      </button>
    </div>
  );
}
