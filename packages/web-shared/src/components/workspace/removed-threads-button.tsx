import { useState } from "react";
import { useI18n } from "@/core/i18n/hooks";
import type { Locale } from "@/core/i18n";
import { useThreadListVisibility, useThreads } from "@/core/threads/hooks";
import { deriveThreadTitle } from "@/core/threads/sidebar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface RemovedThreadsCopy {
  title: string;
  shortLabel: string;
  defaultLabel: string;
  loading: string;
  retry: string;
  empty: string;
  restore: string;
  description: string;
}

const REMOVED_THREADS_COPY: Record<Locale, RemovedThreadsCopy> = {
  "zh-CN": {
    title: "回收站 · 已移除的对话",
    shortLabel: "回收站",
    defaultLabel: "已移除的对话",
    loading: "正在加载…",
    retry: "加载失败，重试",
    empty: "没有已移除的对话",
    restore: "恢复到列表",
    description: "群聊、项目和文件仍然保留。恢复只影响你自己的对话列表。",
  },
  "en-US": {
    title: "Trash · Removed chats",
    shortLabel: "Trash",
    defaultLabel: "Removed chats",
    loading: "Loading…",
    retry: "Failed to load, retry",
    empty: "No removed chats",
    restore: "Restore",
    description:
      "Group chats, projects, and files are preserved. Restoring only affects your own chat list.",
  },
  "ja-JP": {
    title: "ゴミ箱 · 削除済みのチャット",
    shortLabel: "ゴミ箱",
    defaultLabel: "削除済みのチャット",
    loading: "読み込み中…",
    retry: "読み込みに失敗しました。再試行",
    empty: "削除済みのチャットはありません",
    restore: "リストに戻す",
    description:
      "グループチャット、プロジェクト、ファイルは保持されます。復元は自分のチャット一覧のみに反映されます。",
  },
  "ko-KR": {
    title: "휴지통 · 제거된 대화",
    shortLabel: "휴지통",
    defaultLabel: "제거된 대화",
    loading: "불러오는 중…",
    retry: "불러오기 실패, 다시 시도",
    empty: "제거된 대화가 없습니다",
    restore: "목록으로 복원",
    description:
      "그룹 채팅, 프로젝트, 파일은 그대로 유지됩니다. 복원은 내 대화 목록에만 적용됩니다.",
  },
};

function RemovedThreads({ copy }: { copy: RemovedThreadsCopy }) {
  const {
    data = [],
    isLoading,
    isError,
    refetch,
  } = useThreads({
    hidden_only: true,
    limit: 200,
    select: ["thread_id", "values.title", "values.sidebar_title_source", "metadata", "updated_at"],
  });
  const restore = useThreadListVisibility();
  if (isLoading) return <p>{copy.loading}</p>;
  if (isError)
    return <Button onClick={() => void refetch()}>{copy.retry}</Button>;
  if (!data.length)
    return <p className="text-sm text-muted-foreground">{copy.empty}</p>;
  return (
    <ul className="max-h-[50vh] overflow-y-auto">
      {data.map((thread) => (
        <li key={thread.thread_id} className="flex items-center gap-3 py-2">
          <span className="min-w-0 flex-1 truncate">
            {deriveThreadTitle(thread)}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={restore.isPending}
            onClick={() =>
              restore.mutate({ threadId: thread.thread_id, hidden: false })
            }
          >
            {copy.restore}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function RecycleBinIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M3 6h18" />
      <path d="M5 6l1.1 13.4a2 2 0 0 0 2 1.85h7.8a2 2 0 0 0 2-1.85L19 6" />
      <path d="M9 12.6a3.2 3.2 0 0 1 5.7-0.5" />
      <path d="M15.1 10.3v2h-2" />
      <path d="M15 15a3.2 3.2 0 0 1-5.7 0.5" />
      <path d="M8.9 17.3v-2h2" />
    </svg>
  );
}

export function RemovedThreadsButton({
  variant = "default",
}: {
  variant?: "default" | "corner";
} = {}) {
  const { locale } = useI18n();
  const copy = REMOVED_THREADS_COPY[locale] ?? REMOVED_THREADS_COPY["en-US"];
  const [open, setOpen] = useState(false);
  return (
    <>
      {variant === "corner" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              data-testid="removed-threads-recycle-bin"
              aria-label={copy.title}
              className="h-7 gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted/70 hover:text-foreground group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:px-0"
              onClick={() => setOpen(true)}
            >
              <RecycleBinIcon className="size-4 shrink-0" />
              <span className="truncate group-data-[collapsible=icon]:hidden">
                {copy.shortLabel}
              </span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{copy.title}</TooltipContent>
        </Tooltip>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5 text-xs text-muted-foreground"
          onClick={() => setOpen(true)}
        >
          <RecycleBinIcon className="size-4" />
          {copy.defaultLabel}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.description}</DialogDescription>
          </DialogHeader>
          {open && <RemovedThreads copy={copy} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
