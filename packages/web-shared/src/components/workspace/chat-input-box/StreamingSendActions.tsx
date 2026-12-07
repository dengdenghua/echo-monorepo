import { useState } from "react";
import { Loader2Icon, SendHorizontalIcon, WifiOffIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { Locale } from "@/core/i18n";
import { useI18n } from "@/core/i18n/hooks";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";

export function ConnectionStatusBanner({
  connectionPhase,
  connectionBlockedLabel,
  onRetryConnection,
}: {
  connectionPhase: string;
  connectionBlockedLabel: string;
  onRetryConnection?: () => Promise<void> | void;
}) {
  const { t } = useI18n();
  const [retryingConnection, setRetryingConnection] = useState(false);
  return (
    <div
      data-testid="chat-connection-status"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn(
        "mx-2 mt-2 flex min-h-7 items-center gap-2 rounded-lg px-2 py-1 text-xs",
        connectionPhase === "recovery_error"
          ? "bg-destructive/8 text-destructive"
          : "bg-muted/50 text-muted-foreground",
      )}
    >
      {connectionPhase === "recovery_error" ? (
        <WifiOffIcon className="size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Loader2Icon className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1">{connectionBlockedLabel}</span>
      {connectionPhase === "recovery_error" && onRetryConnection ? (
        <button
          type="button"
          data-testid="chat-connection-retry"
          disabled={retryingConnection}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current/30 disabled:opacity-60"
          onClick={() => {
            if (retryingConnection) return;
            setRetryingConnection(true);
            void new Promise((resolve) => {
              resolve(onRetryConnection());
            })
              .catch((error: unknown) => {
                toast.error(
                  error instanceof Error ? error.message : t.common.error,
                );
              })
              .finally(() => {
                setRetryingConnection(false);
              });
          }}
        >
          {retryingConnection ? (
            <Loader2Icon className="size-3 animate-spin" aria-hidden="true" />
          ) : null}
          {t.chatInputBox.retryConnection}
        </button>
      ) : null}
    </div>
  );
}

const groupCopy: Record<Locale, { label: string; title: string }> = {
  "en-US": {
    label: "Queue message",
    title: "Send after the current group turn finishes",
  },
  "zh-CN": { label: "排队发送", title: "当前群回复结束后按顺序发送" },
  "ja-JP": {
    label: "送信待ちに追加",
    title: "現在のグループ応答が終わった後に順番に送信",
  },
  "ko-KR": {
    label: "메시지 대기열에 추가",
    title: "현재 그룹 응답이 끝나면 순서대로 전송",
  },
};

export function StreamingSendActions({
  group,
  blocked,
  busy,
  hasAttachments,
  blockedLabel,
  onSubmit,
  onQueueLater,
}: {
  group: boolean;
  blocked: boolean;
  busy: boolean;
  hasAttachments: boolean;
  blockedLabel: string;
  onSubmit: () => void;
  onQueueLater: () => void;
}) {
  const { locale } = useI18n();
  const copy = groupCopy[locale];
  const actions = composerActionsCopy(locale);
  return (
    <>
      {!group && (
        <button
          type="button"
          title={actions.queueLaterHint}
          disabled={busy || blocked || hasAttachments}
          className="flex h-[42px] shrink-0 items-center rounded-lg px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 sm:h-8"
          onClick={onQueueLater}
        >
          {actions.queueLater}
        </button>
      )}
      <button
        type="button"
        onClick={onSubmit}
        data-testid={group ? "chat-queue-button" : "chat-steer-button"}
        disabled={busy || blocked || (!group && hasAttachments)}
        className="flex size-[42px] items-center justify-center rounded-lg bg-foreground text-background transition-all duration-base hover:bg-foreground/90 active:scale-95 disabled:cursor-wait disabled:opacity-70 sm:size-8"
        title={
          blocked
            ? blockedLabel
            : group
              ? copy.title
              : actions.steerNowHint
        }
        aria-label={group ? copy.label : actions.steerNow}
      >
        <SendHorizontalIcon className="size-3.5" aria-hidden="true" />
      </button>
    </>
  );
}
