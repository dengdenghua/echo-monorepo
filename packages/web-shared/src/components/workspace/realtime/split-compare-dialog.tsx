import {
  CheckIcon,
  Columns2Icon,
  CopyIcon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
  TrophyIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getToken } from "@/core/auth/api";
import { copyTextToClipboard } from "@/core/clipboard";
import { getBackendBaseURL } from "@/core/config";
import { useI18n } from "@/core/i18n/hooks";
import { useModels } from "@/core/models/hooks";
import { cn } from "@/lib/utils";

import { MarkdownContent } from "../messages/markdown-content";

export const OPEN_SPLIT_COMPARE_EVENT = "echo:open-split-compare";
export const ADOPT_COMPARE_WINNER_EVENT = "echo:adopt-compare-winner";

export interface CompareTargetOption {
  id: string;
  label: string;
  model: string;
  engine?: string;
}

interface CompareColumnState {
  id: string;
  targetId: string;
  status: "idle" | "streaming" | "done" | "error";
  content: string;
  reasoning: string;
  error: string | null;
  startedAt: number | null;
  ttftMs: number | null;
  elapsedMs: number;
}

const COMPARE_COPY = {
  "zh-CN": {
    title: "多模型 / 多引擎同屏对比",
    subtitle: "一问多答 · 并发流式对比首字延迟、速度与回答质量，一键采纳最佳答案",
    promptPlaceholder: "输入一个问题或指令，同时发给下方所有模型/引擎对比…",
    runAll: "同时运行",
    stopAll: "全部停止",
    addColumn: "添加对比列",
    streaming: "生成中",
    done: "完成",
    error: "失败",
    idle: "待运行",
    ttft: "首字",
    elapsed: "用时",
    chars: "字",
    copy: "复制",
    copied: "已复制",
    adopt: "采纳为胜出答案",
    adoptedToast: "已采纳该回答，可直接继续追问",
    thinking: "思考过程",
    emptyColumnHint: "点击「同时运行」后将在此实时流式输出",
    removeColumn: "移除该列",
  },
  "en-US": {
    title: "Multi-Model / Engine Split Compare",
    subtitle:
      "Send one prompt to 2–4 models or engines concurrently, compare latency & quality side-by-side, and adopt the winner.",
    promptPlaceholder: "Enter a prompt to run across all selected models/engines…",
    runAll: "Run All",
    stopAll: "Stop All",
    addColumn: "Add Column",
    streaming: "Streaming",
    done: "Done",
    error: "Error",
    idle: "Ready",
    ttft: "TTFT",
    elapsed: "Time",
    chars: "ch",
    copy: "Copy",
    copied: "Copied",
    adopt: "Adopt Winner",
    adoptedToast: "Winner adopted — ready to continue in chat",
    thinking: "Reasoning",
    emptyColumnHint: 'Click "Run All" to stream output here',
    removeColumn: "Remove column",
  },
  "ja-JP": {
    title: "マルチモデル / エンジン並列比較",
    subtitle: "1つのプロンプトを複数モデルに同時送信し、応答速度と品質を比較してベスト回答を採用",
    promptPlaceholder: "全モデルで比較するプロンプトを入力…",
    runAll: "一括実行",
    stopAll: "すべて停止",
    addColumn: "列を追加",
    streaming: "生成中",
    done: "完了",
    error: "エラー",
    idle: "待機中",
    ttft: "初回",
    elapsed: "時間",
    chars: "文字",
    copy: "コピー",
    copied: "コピー済み",
    adopt: "ベスト回答を採用",
    adoptedToast: "ベスト回答を採用しました",
    thinking: "思考プロセス",
    emptyColumnHint: "「一括実行」でリアルタイム比較が始まります",
    removeColumn: "列を削除",
  },
  "ko-KR": {
    title: "멀티 모델 / 엔진 분할 비교",
    subtitle: "하나의 프롬프트를 2~4개 모델/엔진에 동시 스트리밍하여 품질과 속도를 비교합니다",
    promptPlaceholder: "선택된 모든 모델/엔진에서 비교할 프롬프트를 입력하세요…",
    runAll: "모두 실행",
    stopAll: "모두 중지",
    addColumn: "열 추가",
    streaming: "생성 중",
    done: "완료",
    error: "오류",
    idle: "대기",
    ttft: "첫 토큰",
    elapsed: "시간",
    chars: "자",
    copy: "복사",
    copied: "복사됨",
    adopt: "우승 답변 채택",
    adoptedToast: "우승 답변이 채택되었습니다",
    thinking: "추론 과정",
    emptyColumnHint: '"모두 실행"을 누르면 실시간으로 스트리밍됩니다',
    removeColumn: "열 제거",
  },
} as const;

function compareCopy(locale: string) {
  if (locale.startsWith("zh")) return COMPARE_COPY["zh-CN"];
  if (locale.startsWith("ja")) return COMPARE_COPY["ja-JP"];
  if (locale.startsWith("ko")) return COMPARE_COPY["ko-KR"];
  return COMPARE_COPY["en-US"];
}

/** Parse one OpenAI-compatible SSE `data:` line into content & reasoning deltas. */
export function parseOpenAiSseDelta(line: string): {
  done?: boolean;
  content?: string;
  reasoning?: string;
} | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload) return null;
  if (payload === "[DONE]") return { done: true };
  try {
    const json = JSON.parse(payload) as {
      choices?: Array<{
        delta?: {
          content?: string;
          reasoning_content?: string;
          reasoning?: string;
        };
        message?: {
          content?: string;
          reasoning_content?: string;
        };
      }>;
    };
    const choice = json.choices?.[0];
    if (!choice) return null;
    const content = choice.delta?.content ?? choice.message?.content ?? "";
    const reasoning =
      choice.delta?.reasoning_content ??
      choice.delta?.reasoning ??
      choice.message?.reasoning_content ??
      "";
    if (!content && !reasoning) return null;
    return { content: content || undefined, reasoning: reasoning || undefined };
  } catch {
    return null;
  }
}

const BUILTIN_ENGINE_TARGETS: CompareTargetOption[] = [
  { id: "engine:echo", label: "Echo Default", model: "echo-ai", engine: "echo" },
  { id: "engine:codex", label: "Codex Engine", model: "echo-ai", engine: "codex" },
  { id: "engine:opencode", label: "OpenCode Engine", model: "echo-ai", engine: "opencode" },
  { id: "engine:antigravity", label: "Antigravity Engine", model: "echo-ai", engine: "antigravity" },
];

export function SplitCompareDialog({
  open,
  onOpenChange,
  initialPrompt = "",
  threadId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialPrompt?: string;
  threadId?: string | null;
}) {
  const { locale } = useI18n();
  const copy = compareCopy(locale);
  const { models } = useModels({ enabled: open });

  const modelsSignature = models
    .map((m) => `${m.name}:${m.display_name ?? ""}`)
    .join("|");

  const targetOptions = useMemo<CompareTargetOption[]>(() => {
    const modelTargets: CompareTargetOption[] = models
      .filter((m) => Boolean(m.name))
      .map((m) => ({
        id: `model:${m.name}`,
        label: m.display_name || m.name,
        model: m.name,
      }));
    return [...modelTargets, ...BUILTIN_ENGINE_TARGETS];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelsSignature]);

  const [prompt, setPrompt] = useState(initialPrompt);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [winnerId, setWinnerId] = useState<string | null>(null);
  const [columns, setColumns] = useState<CompareColumnState[]>(() => [
    {
      id: "col-1",
      targetId: BUILTIN_ENGINE_TARGETS[0]!.id,
      status: "idle",
      content: "",
      reasoning: "",
      error: null,
      startedAt: null,
      ttftMs: null,
      elapsedMs: 0,
    },
    {
      id: "col-2",
      targetId: BUILTIN_ENGINE_TARGETS[1]!.id,
      status: "idle",
      content: "",
      reasoning: "",
      error: null,
      startedAt: null,
      ttftMs: null,
      elapsedMs: 0,
    },
  ]);

  const abortRefs = useRef<Map<string, AbortController>>(new Map());

  useEffect(() => {
    if (open && initialPrompt.trim()) {
      setPrompt(initialPrompt);
    }
  }, [open, initialPrompt]);

  // Auto-seed default columns with first 2 configured models when available
  useEffect(() => {
    if (!open || targetOptions.length < 2) return;
    setColumns((prev) => {
      const validIds = new Set(targetOptions.map((o) => o.id));
      const allBuiltin = prev.every((c) => c.targetId.startsWith("engine:"));
      const hasRealModels = targetOptions.some((o) => o.id.startsWith("model:"));
      if (allBuiltin && hasRealModels && prev.every((c) => c.status === "idle")) {
        return prev.map((col, idx) => ({
          ...col,
          targetId: targetOptions[idx % targetOptions.length]!.id,
        }));
      }
      const needsFix = prev.some((col) => !validIds.has(col.targetId));
      if (!needsFix) return prev;
      return prev.map((col, idx) =>
        validIds.has(col.targetId)
          ? col
          : { ...col, targetId: targetOptions[idx % targetOptions.length]!.id },
      );
    });
  }, [open, targetOptions]);

  const stopAll = useCallback(() => {
    for (const controller of abortRefs.current.values()) {
      controller.abort();
    }
    abortRefs.current.clear();
    setColumns((prev) =>
      prev.map((c) =>
        c.status === "streaming" ? { ...c, status: "done" } : c,
      ),
    );
  }, []);

  useEffect(() => {
    if (!open) {
      stopAll();
    }
  }, [open, stopAll]);

  const anyStreaming = columns.some((c) => c.status === "streaming");

  const runColumn = useCallback(
    async (colId: string, target: CompareTargetOption, text: string) => {
      abortRefs.current.get(colId)?.abort();
      const controller = new AbortController();
      abortRefs.current.set(colId, controller);
      const startedAt = Date.now();

      setColumns((prev) =>
        prev.map((c) =>
          c.id === colId
            ? {
                ...c,
                status: "streaming",
                content: "",
                reasoning: "",
                error: null,
                startedAt,
                ttftMs: null,
                elapsedMs: 0,
              }
            : c,
        ),
      );

      try {
        const token = getToken();
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        };
        if (token) headers.Authorization = `Bearer ${token}`;

        const base = getBackendBaseURL().replace(/\/+$/, "");
        const body: Record<string, unknown> = {
          model: target.model,
          messages: [{ role: "user", content: text }],
          stream: true,
        };
        if (target.engine) {
          body.context = {
            execution_engine: target.engine,
            execution_engine_preference: target.engine,
            interaction_mode: "chat",
          };
        }

        const response = await fetch(`${base}/v1/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.includes("text/event-stream") || !response.body) {
          const json = (await response.json()) as {
            choices?: Array<{
              message?: { content?: string; reasoning_content?: string };
            }>;
          };
          const fullContent = json.choices?.[0]?.message?.content ?? "";
          const fullReasoning =
            json.choices?.[0]?.message?.reasoning_content ?? "";
          const now = Date.now();
          setColumns((prev) =>
            prev.map((c) =>
              c.id === colId
                ? {
                    ...c,
                    status: "done",
                    content: fullContent,
                    reasoning: fullReasoning,
                    ttftMs: now - startedAt,
                    elapsedMs: now - startedAt,
                  }
                : c,
            ),
          );
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let accContent = "";
        let accReasoning = "";
        let firstTokenMs: number | null = null;
        let lastPaint = 0;

        const flush = (force = false) => {
          const now = Date.now();
          if (!force && now - lastPaint < 48) return;
          lastPaint = now;
          const snapContent = accContent;
          const snapReasoning = accReasoning;
          const snapTtft = firstTokenMs;
          setColumns((prev) =>
            prev.map((c) =>
              c.id === colId
                ? {
                    ...c,
                    content: snapContent,
                    reasoning: snapReasoning,
                    ttftMs: snapTtft,
                    elapsedMs: now - startedAt,
                  }
                : c,
            ),
          );
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl = buffer.indexOf("\n");
          while (nl !== -1) {
            const line = buffer.slice(0, nl);
            buffer = buffer.slice(nl + 1);
            const delta = parseOpenAiSseDelta(line);
            if (delta?.done) break;
            if (delta?.content) {
              if (firstTokenMs === null) firstTokenMs = Date.now() - startedAt;
              accContent += delta.content;
              flush();
            }
            if (delta?.reasoning) {
              if (firstTokenMs === null) firstTokenMs = Date.now() - startedAt;
              accReasoning += delta.reasoning;
              flush();
            }
            nl = buffer.indexOf("\n");
          }
        }
        flush(true);
        setColumns((prev) =>
          prev.map((c) =>
            c.id === colId
              ? { ...c, status: "done", elapsedMs: Date.now() - startedAt }
              : c,
          ),
        );
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          setColumns((prev) =>
            prev.map((c) =>
              c.id === colId
                ? { ...c, status: "done", elapsedMs: Date.now() - startedAt }
                : c,
            ),
          );
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        setColumns((prev) =>
          prev.map((c) =>
            c.id === colId
              ? {
                  ...c,
                  status: "error",
                  error: message,
                  elapsedMs: Date.now() - startedAt,
                }
              : c,
          ),
        );
      } finally {
        abortRefs.current.delete(colId);
      }
    },
    [],
  );

  const handleRunAll = () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    setWinnerId(null);
    for (const col of columns) {
      const target =
        targetOptions.find((o) => o.id === col.targetId) ?? targetOptions[0]!;
      void runColumn(col.id, target, trimmed);
    }
  };

  const handleAddColumn = () => {
    if (columns.length >= 4) return;
    const used = new Set(columns.map((c) => c.targetId));
    const nextOption =
      targetOptions.find((o) => !used.has(o.id)) ?? targetOptions[0]!;
    setColumns((prev) => [
      ...prev,
      {
        id: `col-${Date.now()}`,
        targetId: nextOption.id,
        status: "idle",
        content: "",
        reasoning: "",
        error: null,
        startedAt: null,
        ttftMs: null,
        elapsedMs: 0,
      },
    ]);
  };

  const handleAdopt = (col: CompareColumnState) => {
    const target = targetOptions.find((o) => o.id === col.targetId);
    setWinnerId(col.id);
    window.dispatchEvent(
      new CustomEvent(ADOPT_COMPARE_WINNER_EVENT, {
        detail: {
          threadId,
          prompt: prompt.trim(),
          answer: col.content,
          modelLabel: target?.label ?? col.targetId,
        },
      }),
    );
    window.dispatchEvent(
      new CustomEvent("echo:quote-message", {
        detail: {
          threadId,
          text: `[${target?.label ?? col.targetId}]\n${col.content}`,
        },
      }),
    );
    toast.success(copy.adoptedToast);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="split-compare-dialog"
        className="flex h-[86vh] w-[94vw] max-w-6xl flex-col gap-3 overflow-hidden p-4 sm:p-5"
      >
        <DialogHeader className="shrink-0 space-y-1">
          <div className="flex items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Columns2Icon className="text-primary size-4" />
              {copy.title}
            </DialogTitle>
            {columns.length < 4 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 text-xs"
                onClick={handleAddColumn}
              >
                <PlusIcon className="size-3.5" />
                {copy.addColumn}
              </Button>
            ) : null}
          </div>
          <DialogDescription className="text-xs">
            {copy.subtitle}
          </DialogDescription>
        </DialogHeader>

        {/* Shared prompt bar */}
        <div className="flex shrink-0 items-end gap-2 rounded-xl border bg-muted/25 p-2.5">
          <textarea
            data-testid="split-compare-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                handleRunAll();
              }
            }}
            rows={2}
            placeholder={copy.promptPlaceholder}
            className="min-h-[44px] flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {anyStreaming ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="h-9 shrink-0 gap-1.5"
              onClick={stopAll}
            >
              <SquareIcon className="size-3.5" />
              {copy.stopAll}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-9 shrink-0 gap-1.5"
              disabled={!prompt.trim()}
              onClick={handleRunAll}
            >
              <PlayIcon className="size-3.5" />
              {copy.runAll}
            </Button>
          )}
        </div>

        {/* Concurrent side-by-side columns */}
        <div
          className={cn(
            "grid min-h-0 flex-1 gap-3 overflow-hidden",
            columns.length === 2
              ? "grid-cols-1 md:grid-cols-2"
              : columns.length === 3
                ? "grid-cols-1 md:grid-cols-3"
                : "grid-cols-1 md:grid-cols-2 xl:grid-cols-4",
          )}
        >
          {columns.map((col) => {
            const isWinner = winnerId === col.id;
            return (
              <div
                key={col.id}
                data-testid="split-compare-column"
                className={cn(
                  "flex min-h-0 flex-col overflow-hidden rounded-xl border bg-background",
                  isWinner && "border-primary ring-1 ring-primary/30",
                )}
              >
                {/* Column header: selector + metrics + remove */}
                <div className="flex shrink-0 items-center justify-between gap-1.5 border-b bg-muted/35 px-2.5 py-2">
                  <select
                    aria-label="Model selector"
                    value={col.targetId}
                    disabled={col.status === "streaming"}
                    onChange={(e) =>
                      setColumns((prev) =>
                        prev.map((c) =>
                          c.id === col.id ? { ...c, targetId: e.target.value } : c,
                        ),
                      )
                    }
                    className="bg-background min-w-0 flex-1 truncate rounded-md border px-2 py-1 text-xs font-medium outline-none"
                  >
                    {targetOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {columns.length > 2 ? (
                    <button
                      type="button"
                      title={copy.removeColumn}
                      aria-label={copy.removeColumn}
                      onClick={() => {
                        abortRefs.current.get(col.id)?.abort();
                        setColumns((prev) => prev.filter((c) => c.id !== col.id));
                      }}
                      className="text-muted-foreground hover:text-destructive inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted"
                    >
                      <Trash2Icon className="size-3.5" />
                    </button>
                  ) : null}
                </div>

                {/* Live telemetry bar */}
                <div className="text-muted-foreground flex shrink-0 items-center justify-between border-b px-2.5 py-1 font-mono text-[11px]">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        col.status === "streaming"
                          ? "bg-primary animate-pulse"
                          : col.status === "done"
                            ? "bg-emerald-500"
                            : col.status === "error"
                              ? "bg-destructive"
                              : "bg-muted-foreground/40",
                      )}
                    />
                    <span>{copy[col.status]}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    {col.ttftMs != null ? (
                      <span>
                        {copy.ttft} {col.ttftMs}ms
                      </span>
                    ) : null}
                    {col.elapsedMs > 0 ? (
                      <span>{(col.elapsedMs / 1000).toFixed(1)}s</span>
                    ) : null}
                    {col.content.length > 0 ? (
                      <span>
                        {col.content.length}
                        {copy.chars}
                      </span>
                    ) : null}
                  </span>
                </div>

                {/* Output area */}
                <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
                  {col.reasoning ? (
                    <details className="mb-2.5 rounded-lg border bg-muted/25 px-2.5 py-1.5 text-xs">
                      <summary className="text-muted-foreground cursor-pointer font-medium select-none">
                        <SparklesIcon className="mr-1 inline size-3" />
                        {copy.thinking}
                      </summary>
                      <p className="text-muted-foreground mt-1.5 whitespace-pre-wrap leading-relaxed">
                        {col.reasoning}
                      </p>
                    </details>
                  ) : null}

                  {col.error ? (
                    <div className="bg-destructive/10 text-destructive flex items-center gap-1.5 rounded-lg p-2.5 text-xs">
                      <XIcon className="size-3.5 shrink-0" />
                      <span className="break-all">{col.error}</span>
                    </div>
                  ) : col.content ? (
                    <MarkdownContent
                      content={col.content}
                      isLoading={col.status === "streaming"}
                      chatFontSize="small"
                    />
                  ) : (
                    <div className="text-muted-foreground/70 flex h-full items-center justify-center text-center text-xs">
                      {copy.emptyColumnHint}
                    </div>
                  )}
                </div>

                {/* Column footer actions */}
                {col.content && col.status !== "streaming" ? (
                  <div className="flex shrink-0 items-center justify-between gap-1.5 border-t bg-muted/20 px-2.5 py-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => {
                        void copyTextToClipboard(col.content).then(() => {
                          setCopiedId(col.id);
                          window.setTimeout(() => setCopiedId(null), 1600);
                        });
                      }}
                    >
                      {copiedId === col.id ? (
                        <CheckIcon className="size-3 text-emerald-500" />
                      ) : (
                        <CopyIcon className="size-3" />
                      )}
                      {copiedId === col.id ? copy.copied : copy.copy}
                    </Button>
                    <Button
                      type="button"
                      variant={isWinner ? "default" : "secondary"}
                      size="sm"
                      className="h-7 gap-1 px-2.5 text-xs"
                      onClick={() => handleAdopt(col)}
                    >
                      <TrophyIcon className="size-3" />
                      {copy.adopt}
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
