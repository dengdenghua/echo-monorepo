/**
 * Quest Panel — Autonomous task execution UI
 *
 * Displays the Quest Mode pipeline progress:
 *   Analyze -> Plan -> Execute -> Verify -> Report
 *
 * Supports:
 * - Phase stepper with animated transitions
 * - Plan review / approval before execution
 * - Live step-by-step execution progress
 * - Verification results with fix cycle tracking
 * - Final report card
 * - SSE streaming for real-time updates
 */

import { Loader2Icon, RocketIcon, XCircleIcon, XIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import {
  approvePlan,
  cancelQuest,
  rejectPlan,
  startQuest,
  useQuestStream,
} from "./quest-panel-stream";
import {
  ExecutionProgress,
  PhaseStepper,
  PlanReview,
  QuestStartForm,
  ReportCard,
  VerificationResults,
} from "./quest-panel-views";

function PhaseLoadingRow({
  label,
  animated = true,
}: {
  label: string;
  animated?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 px-4 py-6",
        animated && "animate-in fade-in duration-slow",
      )}
    >
      <Loader2Icon className="text-primary size-4 animate-spin" />
      <span className="text-muted-foreground text-sm">{label}</span>
    </div>
  );
}

interface QuestPanelProps {
  open: boolean;
  onClose: () => void;
  className?: string;
  workspacePath?: string;
}

export function QuestPanel({
  open,
  onClose,
  className,
  workspacePath,
}: QuestPanelProps) {
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [questId, setQuestId] = useState<string | null>(null);
  const quest = useQuestStream(questId);

  const handleStart = useCallback(
    async (requirement: string) => {
      try {
        const result = await startQuest(requirement, {
          workspacePath,
        });
        setQuestId(result.quest_id);
      } catch (err) {
        swallow(err);
        toast.error(t.questMode.startFailed);
      }
    },
    [workspacePath, t.questMode.startFailed],
  );

  const handleApprove = useCallback(async () => {
    if (!questId) return;
    try {
      await approvePlan(questId);
    } catch (err) {
      swallow(err);
      toast.error(t.questMode.approveFailed);
    }
  }, [questId, t.questMode.approveFailed]);

  const handleReject = useCallback(async () => {
    if (!questId) return;
    if (
      !(await confirm({
        title: t.questMode.rejectConfirmTitle,
        description: t.questMode.rejectConfirmDescription,
        confirmLabel: t.questMode.reject,
      }))
    )
      return;
    try {
      await rejectPlan(questId);
      setQuestId(null);
    } catch (err) {
      swallow(err);
      toast.error(t.questMode.rejectFailed);
    }
  }, [
    questId,
    confirm,
    t.questMode.rejectConfirmTitle,
    t.questMode.rejectConfirmDescription,
    t.questMode.reject,
    t.questMode.rejectFailed,
  ]);

  const handleCancel = useCallback(async () => {
    if (!questId) return;
    if (
      !(await confirm({
        title: t.questMode.cancelConfirmTitle,
        description: t.questMode.cancelConfirmDescription,
        confirmLabel: t.questMode.cancelConfirmLabel,
      }))
    )
      return;
    try {
      await cancelQuest(questId);
      setQuestId(null);
    } catch (err) {
      swallow(err);
      toast.error(t.questMode.cancelFailed);
    }
  }, [
    questId,
    confirm,
    t.questMode.cancelConfirmTitle,
    t.questMode.cancelConfirmDescription,
    t.questMode.cancelConfirmLabel,
    t.questMode.cancelFailed,
  ]);

  const handleNewQuest = useCallback(() => {
    setQuestId(null);
  }, []);

  if (!open) return null;

  const isActive =
    questId !== null &&
    quest.phase !== "completed" &&
    quest.phase !== "failed" &&
    quest.phase !== "cancelled";

  return (
    <div
      className={cn(
        "bg-popover text-popover-foreground w-96 overflow-hidden rounded-lg border border-border-default shadow-sm",
        className,
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border-default px-4 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex size-6 items-center justify-center rounded-lg bg-primary/10">
            <RocketIcon className="text-primary size-3.5" />
          </div>
          <span className="text-sm font-semibold">{t.questMode.title}</span>
          {isActive && (
            <span className="bg-primary/10 text-primary rounded-lg px-1.5 py-0.5 text-xs font-medium">
              {t.questMode.active}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {isActive && (
            <button
              type="button"
              onClick={handleCancel}
              aria-label="Cancel quest"
              className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              title="Cancel quest"
            >
              <XCircleIcon className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="max-h-[500px] overflow-y-auto">
        {!questId ? (
          <QuestStartForm onStart={handleStart} />
        ) : (
          <>
            {/* Phase stepper */}
            <PhaseStepper currentPhase={quest.phase} />

            {/* Phase-specific content */}
            {quest.phase === "analyzing" && (
              <PhaseLoadingRow label={t.questMode.analyzing} />
            )}

            {quest.phase === "planning" && (
              <PhaseLoadingRow label={t.questMode.generatingPlan} />
            )}

            {quest.phase === "awaiting_approval" && quest.plan && (
              <PlanReview
                plan={quest.plan}
                onApprove={handleApprove}
                onReject={handleReject}
              />
            )}

            {quest.phase === "executing" && quest.plan && (
              <ExecutionProgress
                plan={quest.plan}
                stepResults={quest.stepResults}
                currentStepIndex={quest.currentStepIndex}
              />
            )}

            {quest.phase === "verifying" && (
              <div className="space-y-2 animate-in fade-in duration-slow">
                {quest.verification ? (
                  <VerificationResults verification={quest.verification} />
                ) : (
                  <PhaseLoadingRow
                    label={t.questMode.verifyingResults}
                    animated={false}
                  />
                )}
              </div>
            )}

            {quest.phase === "reporting" && (
              <PhaseLoadingRow label={t.questMode.generatingReport} />
            )}

            {(quest.phase === "completed" || quest.phase === "failed") && (
              <div className="space-y-2 animate-in fade-in duration-slow">
                {quest.verification && (
                  <VerificationResults verification={quest.verification} />
                )}
                {quest.report && <ReportCard report={quest.report} />}
                {quest.error && !quest.report && (
                  <div className="px-4 py-2">
                    <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                      {quest.error}
                    </div>
                  </div>
                )}
                <div className="flex justify-center px-4 pb-3 pt-1">
                  <button
                    type="button"
                    onClick={handleNewQuest}
                    className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium shadow-[var(--shadow-xs)] shadow-primary/10 transition-colors"
                  >
                    <RocketIcon className="size-3" />
                    {t.questMode.newQuest}
                  </button>
                </div>
              </div>
            )}

            {quest.phase === "cancelled" && (
              <div className="space-y-2 px-4 py-6 text-center animate-in fade-in duration-slow">
                <div className="mx-auto flex size-12 items-center justify-center rounded-lg bg-muted/50">
                  <XCircleIcon className="text-muted-foreground size-6" />
                </div>
                <p className="text-muted-foreground text-sm">
                  {t.questMode.cancelled}
                </p>
                <button
                  type="button"
                  onClick={handleNewQuest}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg px-4 py-1.5 text-xs font-medium shadow-[var(--shadow-xs)] shadow-primary/10 transition-colors"
                >
                  {t.questMode.startNewQuest}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {confirmDialog}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quest Button (floating trigger)
// ---------------------------------------------------------------------------

interface QuestButtonProps {
  onClick: () => void;
  isActive: boolean;
  className?: string;
}

export function QuestButton({
  onClick,
  isActive,
  className,
}: QuestButtonProps) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium shadow-[var(--shadow-xs)] transition-colors transition-shadow duration-base",
        isActive
          ? "bg-primary text-primary-foreground border-primary/60 shadow-primary/10"
          : "bg-background/80 text-muted-foreground hover:bg-muted/50 hover:text-foreground border-border-default",
        className,
      )}
    >
      <RocketIcon className="size-3.5" />
      {t.questMode.quest}
    </button>
  );
}
