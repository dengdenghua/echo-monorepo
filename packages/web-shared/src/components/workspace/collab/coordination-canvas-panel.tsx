import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileCheck2Icon, GitCompareIcon, PencilIcon, SaveIcon, Wand2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  coordinationRequest,
  type CoordinationCanvas,
} from "@/core/cowork/coordination";
import { useChatRehypePlugins } from "@/core/rehype";
import { MarkdownContent } from "../messages/markdown-content";

export function CoordinationCanvasPanel({
  threadId,
  members,
  canWrite,
  runnerEnabled,
  onSwitchToTasks,
}: {
  threadId: string;
  members: { id: string; name: string }[];
  canWrite: boolean;
  runnerEnabled: boolean;
  onSwitchToTasks: () => void;
}) {
  const client = useQueryClient();
  const rehypePlugins = useChatRehypePlugins({ splitWords: false });
  const key = ["coordination-canvas", threadId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => coordinationRequest<CoordinationCanvas>(threadId, "/canvas"),
    enabled: threadId !== "new",
  });

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("协作共享画布");
  const [content, setContent] = useState("");
  const [selectedVer, setSelectedVer] = useState<number | "current">("current");
  const [reviseMember, setReviseMember] = useState(members[0]?.id ?? "");
  const [reviseSelection, setReviseSelection] = useState("");
  const [reviseNote, setReviseNote] = useState("");

  useEffect(() => {
    if (!query.data) return;
    setTitle(query.data.title || "协作共享画布");
    setContent(query.data.content || "");
  }, [query.data]);

  const mutate = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      coordinationRequest<CoordinationCanvas & { task?: unknown }>(
        threadId,
        "/canvas",
        body,
      ),
    onSuccess: (_res, variables) => {
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ["coordination", threadId] });
      if (variables.action === "save" || variables.action === "merge_delivered") {
        setEditing(false);
        setSelectedVer("current");
      }
      if (variables.action === "revise") {
        setReviseSelection("");
        setReviseNote("");
        onSwitchToTasks();
      }
    },
  });

  const canvas = query.data;
  const history = canvas?.history ?? [];
  const viewedContent =
    selectedVer === "current"
      ? content
      : history.find((h) => h.version === selectedVer)?.content ?? content;

  return (
    <div className="space-y-2.5 text-xs" data-testid="coordination-canvas-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-medium text-foreground">{title}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            v{canvas?.version ?? 0}
          </span>
          {history.length > 0 && (
            <select
              aria-label="画布版本对比"
              className="rounded border bg-background px-1.5 py-0.5 text-xs"
              value={String(selectedVer)}
              onChange={(e) => {
                const raw = e.target.value;
                setSelectedVer(raw === "current" ? "current" : Number(raw));
              }}
            >
              <option value="current">当前版本 (v{canvas?.version ?? 0})</option>
              {[...history].reverse().map((rev) => (
                <option key={rev.version} value={String(rev.version)}>
                  v{rev.version} · {rev.note || "历史版本"}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canWrite && (
            <>
              <button
                type="button"
                disabled={mutate.isPending}
                onClick={() =>
                  mutate.mutate({ action: "merge_delivered", title })
                }
                className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-muted"
              >
                <FileCheck2Icon className="size-3" />
                汇总已交付到画布
              </button>
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-muted"
              >
                <PencilIcon className="size-3" />
                {editing ? "预览" : "编辑"}
              </button>
            </>
          )}
        </div>
      </div>

      {editing ? (
        <div className="space-y-2">
          <input
            type="text"
            aria-label="画布标题"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded border bg-background px-2 py-1"
          />
          <textarea
            rows={7}
            aria-label="画布正文"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="w-full resize-y rounded border bg-background p-2 font-mono text-xs"
          />
          <button
            type="button"
            disabled={mutate.isPending}
            onClick={() => mutate.mutate({ action: "save", title, content })}
            className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-primary-foreground"
          >
            <SaveIcon className="size-3" />
            保存新版本
          </button>
        </div>
      ) : viewedContent.trim() ? (
        <div className="max-h-56 overflow-auto rounded border border-border/60 bg-muted/20 p-2.5">
          {selectedVer !== "current" && (
            <p className="mb-1.5 flex items-center gap-1 text-xs text-warning">
              <GitCompareIcon className="size-3" />
              正在查看历史版本 v{selectedVer}
            </p>
          )}
          <MarkdownContent
            content={viewedContent}
            isLoading={false}
            rehypePlugins={rehypePlugins}
            className="text-xs"
          />
        </div>
      ) : (
        <p className="rounded border border-dashed p-3 text-center text-muted-foreground">
          共享画布暂为空。可点击「汇总已交付到画布」把多个成员的结果合稿成一份文档。
        </p>
      )}

      {canWrite && runnerEnabled && members.length > 0 && viewedContent.trim() && (
        <form
          className="space-y-1.5 rounded border border-border/50 bg-background p-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reviseNote.trim() || !reviseMember) return;
            mutate.mutate({
              action: "revise",
              member_id: reviseMember,
              selection: reviseSelection,
              instruction: reviseNote.trim(),
            });
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-medium">
              <Wand2Icon className="size-3 text-primary" />
              局部指派修订
            </span>
            <select
              aria-label="修订成员"
              value={reviseMember}
              onChange={(e) => setReviseMember(e.target.value)}
              className="rounded border bg-background px-1.5 py-0.5"
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            aria-label="指定修订段落"
            value={reviseSelection}
            onChange={(e) => setReviseSelection(e.target.value)}
            placeholder="可选：粘贴需要局部修改的原文段落（留空则按整体节选）"
            className="w-full rounded border bg-background px-2 py-1"
          />
          <div className="flex gap-1.5">
            <input
              type="text"
              aria-label="修订要求"
              value={reviseNote}
              onChange={(e) => setReviseNote(e.target.value)}
              placeholder="输入局部修改指令，例如：补全实际流明数据并精简为三点"
              className="min-w-0 flex-1 rounded border bg-background px-2 py-1"
            />
            <button
              type="submit"
              disabled={mutate.isPending || !reviseNote.trim()}
              className="rounded bg-primary px-2.5 py-1 text-primary-foreground disabled:opacity-50"
            >
              指派修订
            </button>
          </div>
        </form>
      )}

      {mutate.isError && (
        <p role="alert" className="text-destructive">
          {mutate.error.message}
        </p>
      )}
    </div>
  );
}
