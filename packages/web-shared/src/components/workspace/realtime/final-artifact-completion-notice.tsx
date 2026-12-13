/**
 * FinalArtifactCompletionNotice — extracted from `workspace/realtime/[thread_id]/page.tsx`
 * (P3 decomposition). Includes one-click Playbook/Skill distillation.
 */
import { useState } from "react";
import { FileTextIcon, SparklesIcon } from "lucide-react";

import type { DiffEntry } from "@/components/workspace/agent-workbench-utils";
import { useI18n } from "@/core/i18n/hooks";
import { workspaceInteractionsCopy } from "@/core/i18n/locales/workspace-interactions";
import { PlaybookDistillDialog } from "./playbook-distill-dialog";

export function FinalArtifactCompletionNotice({
  entries,
  onOpen,
}: {
  entries: DiffEntry[];
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const [distillOpen, setDistillOpen] = useState(false);
  const first = entries[0];
  if (!first) return null;
  const extraCount = Math.max(0, entries.length - 1);
  return (
    <>
      <div className="mx-auto my-3 flex w-full max-w-3xl items-center gap-2 rounded-md border border-success/25 bg-success/10 px-3 py-2 text-xs text-success">
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-center gap-2 text-left transition-opacity hover:opacity-90"
        >
          <FileTextIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              {t.realtime.finalArtifact.generated}
            </span>
            <span className="ml-2 font-mono text-xs text-success/80">
              {first.path || first.title}
            </span>
            {extraCount > 0 && (
              <span className="ml-2 text-success/80">+{extraCount}</span>
            )}
          </span>
          <span className="shrink-0 text-xs text-success/75">
            {t.realtime.finalArtifact.view}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setDistillOpen(true)}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-success/30 bg-background/75 px-2 py-1 text-micro font-medium text-foreground transition hover:bg-background"
        >
          <SparklesIcon className="size-3 text-success" aria-hidden="true" />
          <span>{workspaceInteractionsCopy(locale).savePlaybook}</span>
        </button>
      </div>
      <PlaybookDistillDialog
        open={distillOpen}
        onOpenChange={setDistillOpen}
        entries={entries}
      />
    </>
  );
}
