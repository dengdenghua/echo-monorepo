import { FileDiffIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { Button } from "@/components/ui/button";
import { currentActorScope } from "@/core/auth/api";
import { useI18n } from "@/core/i18n/hooks";
import { fileComparisonCopy } from "@/core/i18n/locales/file-comparison";

const FileComparisonDialog = lazy(
  () => import("../chat-input-box/FileComparisonDialog"),
);

function ComparisonEntry({
  threadId,
  initialOpen,
}: {
  threadId: string;
  initialOpen: boolean;
}) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(initialOpen);
  return (
    <div className="flex min-h-[38vh] items-center justify-center">
      <Button
        variant="outline"
        data-testid="comparison-resume"
        onClick={() => setOpen(true)}
      >
        <FileDiffIcon />
        {fileComparisonCopy(locale).history}
      </Button>
      {open && (
        <Suspense fallback={null}>
          <FileComparisonDialog
            threadId={threadId}
            isDraft={false}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export function ConversationEmptyState({
  isGroupConversation,
  comparisonThread,
  openComparison = false,
  hasError,
  onRetry,
}: {
  isGroupConversation: boolean;
  comparisonThread?: string;
  openComparison?: boolean;
  hasError: boolean;
  onRetry: () => void;
}) {
  const { t } = useI18n();

  if (comparisonThread && !isGroupConversation && !hasError)
    return (
      <ComparisonEntry
        key={JSON.stringify([currentActorScope(), comparisonThread])}
        threadId={comparisonThread}
        initialOpen={openComparison}
      />
    );

  return (
    <div
      className="mx-auto flex min-h-[clamp(12rem,38vh,22rem)] w-full max-w-sm flex-col items-center justify-center gap-1.5 px-4 text-center"
      role="status"
      data-testid="conversation-empty-state"
    >
      <span className="text-sm font-medium text-foreground/80">
        {t.conversation.noMessages}
      </span>
      <span className="text-xs leading-5 text-muted-foreground">
        {isGroupConversation
          ? t.teamInput.placeholder
          : t.conversation.startConversation}
      </span>
      {hasError ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 text-xs font-medium text-foreground/75 underline-offset-4 hover:text-foreground hover:underline"
        >
          {t.conversation.retry}
        </button>
      ) : null}
    </div>
  );
}
