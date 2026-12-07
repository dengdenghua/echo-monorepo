import { useEffect, useMemo, useState } from "react";
import {
  ActivityIcon,
  CpuIcon,
  GitBranchIcon,
  OctagonXIcon,
  RefreshCwIcon,
  SendIcon,
} from "lucide-react";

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
import type { SwarmBoardMessage, SwarmWorkerState } from "@/core/swarm/api";

interface SwarmWorkerProcessDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionTitle: string;
  worker: SwarmWorkerState | null;
  messages: SwarmBoardMessage[];
  statusLabel: string;
  statusVariant: "default" | "secondary" | "destructive" | "outline";
  onSteer: (workerName: string, instruction: string) => void;
  onSwitchModel: (workerName: string, model: string) => void;
  onRetry: (workerName: string) => void;
  onKill: (workerName: string) => void;
}

export function SwarmWorkerProcessDrawer({
  open,
  onOpenChange,
  sessionTitle,
  worker,
  messages,
  statusLabel,
  statusVariant,
  onSteer,
  onSwitchModel,
  onRetry,
  onKill,
}: SwarmWorkerProcessDrawerProps) {
  const [steerText, setSteerText] = useState("");
  const [modelText, setModelText] = useState("");

  useEffect(() => {
    setSteerText("");
    setModelText(worker?.model ?? "");
  }, [worker?.name, worker?.model]);

  const workerTimeline = useMemo(() => {
    if (!worker) return [];
    const targetTag = `@${worker.name}`;
    return messages.filter(
      (msg) =>
        msg.sender === worker.name ||
        msg.mentions.includes(worker.name) ||
        msg.content.includes(targetTag),
    );
  }, [messages, worker]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 sm:max-w-xl"
        data-testid="swarm-worker-process-drawer"
      >
        {worker && (
          <div className="flex min-h-0 flex-1 flex-col">
            <SheetHeader className="border-b border-border pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <ActivityIcon className="size-4 text-primary" />
                <SheetTitle className="font-mono text-base">
                  @{worker.name}
                </SheetTitle>
                <Badge variant={statusVariant} className="text-xs">
                  {statusLabel}
                </Badge>
                <Badge variant="outline" className="text-xs">
                  {worker.role}
                </Badge>
                {worker.model && (
                  <Badge variant="secondary" className="font-mono text-xs">
                    <CpuIcon className="mr-1 size-3" />
                    {worker.model}
                  </Badge>
                )}
              </div>
              <SheetDescription className="text-xs">
                所属 Swarm：{sessionTitle}
                {worker.workspace_mode === "worktree"
                  ? ` · Git Worktree 隔离${worker.worktree_path ? ` (${worker.worktree_path})` : ""}`
                  : " · 共享工作区 (inherit)"}
              </SheetDescription>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              <section className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    任务 Brief
                  </span>
                  <div className="flex items-center gap-1.5">
                    {worker.workspace_mode === "worktree" && (
                      <Badge variant="outline" className="text-[10px]">
                        <GitBranchIcon className="mr-1 size-3" />
                        Worktree
                      </Badge>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-xs"
                      onClick={() => onRetry(worker.name)}
                    >
                      <RefreshCwIcon className="mr-1 size-3" />
                      重试
                    </Button>
                    {worker.status !== "cancelled" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        className="h-6 px-2 text-xs"
                        onClick={() => onKill(worker.name)}
                      >
                        <OctagonXIcon className="mr-1 size-3" />
                        终止
                      </Button>
                    )}
                  </div>
                </div>
                <p className="rounded-md border border-border/70 bg-muted/25 p-2.5 leading-relaxed text-foreground">
                  {worker.brief}
                </p>
              </section>

              {worker.error && (
                <section className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
                  错误：{worker.error}
                </section>
              )}

              {worker.result_preview && (
                <section className="space-y-1">
                  <span className="font-semibold text-foreground">
                    输出摘要
                  </span>
                  <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border/70 bg-muted/35 p-2.5 font-mono text-[11px]">
                    {worker.result_preview}
                  </pre>
                </section>
              )}

              {worker.steering_notes.length > 0 && (
                <section className="space-y-1">
                  <span className="font-semibold text-foreground">
                    已下发纠偏记录（{worker.steering_notes.length}）
                  </span>
                  <ul className="space-y-1">
                    {worker.steering_notes.map((note, idx) => (
                      <li
                        key={idx}
                        className="rounded border border-border/60 bg-muted/20 px-2.5 py-1.5"
                      >
                        {note}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="space-y-1.5">
                <span className="font-semibold text-foreground">
                  独立留言板动态（{workerTimeline.length}）
                </span>
                {workerTimeline.length === 0 ? (
                  <p className="rounded border border-dashed border-border p-4 text-center text-muted-foreground">
                    暂无与 @{worker.name} 相关的独立动态。
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {workerTimeline.map((msg) => (
                      <div
                        key={msg.id}
                        className="rounded-md border border-border/70 bg-muted/20 p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono font-semibold text-foreground">
                            {msg.sender}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {msg.kind}
                          </Badge>
                        </div>
                        <p className="whitespace-pre-wrap break-words text-muted-foreground">
                          {msg.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <div className="space-y-2 border-t border-border bg-background p-3">
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = steerText.trim();
                  if (!trimmed) return;
                  onSteer(worker.name, trimmed);
                  setSteerText("");
                }}
              >
                <Input
                  aria-label={`抽屉纠偏 ${worker.name}`}
                  value={steerText}
                  onChange={(e) => setSteerText(e.target.value)}
                  placeholder={`向 @${worker.name} 发送原地纠偏指令…`}
                  className="h-8 text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 shrink-0 px-3 text-xs"
                  disabled={!steerText.trim()}
                >
                  <SendIcon className="mr-1 size-3" />
                  发送纠偏
                </Button>
              </form>
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = modelText.trim();
                  if (!trimmed) return;
                  onSwitchModel(worker.name, trimmed);
                }}
              >
                <Input
                  aria-label={`抽屉切模型 ${worker.name}`}
                  value={modelText}
                  onChange={(e) => setModelText(e.target.value)}
                  placeholder="热切换模型 ID…"
                  className="h-7 font-mono text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 px-2.5 text-xs"
                  disabled={!modelText.trim()}
                >
                  热切模型
                </Button>
              </form>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
