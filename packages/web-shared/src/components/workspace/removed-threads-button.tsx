import { useState } from "react";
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

function RemovedThreads() {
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
  if (isLoading) return <p>正在加载…</p>;
  if (isError)
    return <Button onClick={() => void refetch()}>加载失败，重试</Button>;
  if (!data.length)
    return <p className="text-sm text-muted-foreground">没有已移除的对话</p>;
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
            恢复到列表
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
  const [open, setOpen] = useState(false);
  return (
    <>
      {variant === "corner" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              data-testid="removed-threads-recycle-bin"
              aria-label="回收站 · 已移除的对话"
              className="size-8 rounded-lg text-muted-foreground hover:bg-muted/70 hover:text-foreground"
              onClick={() => setOpen(true)}
            >
              <RecycleBinIcon className="size-[18px]" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">回收站 · 已移除的对话</TooltipContent>
        </Tooltip>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5 text-xs text-muted-foreground"
          onClick={() => setOpen(true)}
        >
          <RecycleBinIcon className="size-4" />
          已移除的对话
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>回收站 · 已移除的对话</DialogTitle>
            <DialogDescription>
              群聊、项目和文件仍然保留。恢复只影响你自己的对话列表。
            </DialogDescription>
          </DialogHeader>
          {open && <RemovedThreads />}
        </DialogContent>
      </Dialog>
    </>
  );
}
