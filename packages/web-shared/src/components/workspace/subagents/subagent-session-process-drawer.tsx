import { useState } from "react";
import { BotIcon, SendIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { SubagentSessionDetail } from "@/core/subagents/api";

interface SubagentSessionProcessDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: SubagentSessionDetail["session"] | null | undefined;
  isSending: boolean;
  onContinue: (sessionId: string, prompt: string) => void;
}

export function SubagentSessionProcessDrawer({
  open,
  onOpenChange,
  session,
  isSending,
  onContinue,
}: SubagentSessionProcessDrawerProps) {
  const [prompt, setPrompt] = useState("");

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 sm:max-w-2xl"
        data-testid="subagent-session-process-drawer"
      >
        {session ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <SheetHeader className="border-b border-border pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <BotIcon className="size-4 text-primary" />
                <SheetTitle className="font-mono text-base">
                  {session.agent_id}
                </SheetTitle>
                <Badge variant="outline" className="text-xs">
                  {session.turns.length} 轮对话
                </Badge>
                {session.checkpoint && (
                  <Badge variant="secondary" className="text-xs">
                    已压缩至第 {session.checkpoint.through_turn} 轮
                  </Badge>
                )}
              </div>
              <SheetDescription className="font-mono text-xs">
                独立子会话：{session.session_id}
              </SheetDescription>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
              {session.checkpoint?.summary && (
                <section className="rounded-md border border-border/70 bg-muted/30 p-3 space-y-1">
                  <span className="font-semibold text-foreground">
                    上下文压缩摘要
                  </span>
                  <p className="whitespace-pre-wrap break-words text-muted-foreground">
                    {session.checkpoint.summary}
                  </p>
                </section>
              )}

              {session.turns.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  暂无历史轮次记录。
                </p>
              ) : (
                session.turns.map((turn, idx) => (
                  <article
                    key={idx}
                    className="rounded-lg border border-border/70 bg-card p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        Q{idx + 1} · {turn.rounds} 步
                      </span>
                      <Badge
                        variant={turn.success ? "secondary" : "destructive"}
                        className="text-[10px]"
                      >
                        {turn.success ? "完成" : "失败"}
                      </Badge>
                    </div>
                    <p className="whitespace-pre-wrap break-words rounded bg-muted/40 p-2 font-medium text-foreground">
                      {turn.prompt}
                    </p>
                    <div className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">
                      {turn.output || turn.error}
                    </div>
                  </article>
                ))
              )}

              {session.reports.length > 0 && (
                <section className="space-y-1.5 pt-2">
                  <span className="font-semibold text-foreground">
                    阶段回执（{session.reports.length}）
                  </span>
                  {session.reports.map((report, idx) => (
                    <div
                      key={idx}
                      className="rounded border border-border/60 bg-muted/20 p-2 text-muted-foreground"
                    >
                      <span className="mr-1.5 font-mono text-[10px] uppercase text-foreground">
                        [{report.delivery}]
                      </span>
                      {report.content}
                    </div>
                  ))}
                </section>
              )}
            </div>

            <form
              className="flex gap-2 border-t border-border bg-background p-3"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = prompt.trim();
                if (!trimmed || isSending) return;
                onContinue(session.session_id, trimmed);
                setPrompt("");
              }}
            >
              <Input
                aria-label="独立视图续聊输入"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={`继续向 ${session.agent_id} 独立会话追问…`}
                className="h-8 text-xs"
              />
              <Button
                type="submit"
                size="sm"
                className="h-8 shrink-0 px-3 text-xs"
                disabled={isSending || !prompt.trim()}
              >
                <SendIcon className="mr-1 size-3" />
                继续执行
              </Button>
            </form>
          </div>
        ) : (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Subagent 独立子会话</SheetTitle>
              <SheetDescription>正在加载子会话记录</SheetDescription>
            </SheetHeader>
            <div className="p-6 text-xs text-muted-foreground">
              正在加载 Subagent 独立会话记录…
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
