import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  FileTextIcon,
  Loader2Icon,
  PlayIcon,
  RocketIcon,
  SearchIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import {
  getPhaseIndex,
  type QuestPhase,
  type QuestPlan,
  type QuestReport,
  type QuestStepResult,
  type QuestVerification,
} from "./quest-panel-stream";

const PHASES: {
  key: QuestPhase;
  labelKey: "analyze" | "plan" | "execute" | "verify" | "report";
  icon: React.ElementType;
}[] = [
  { key: "analyzing", labelKey: "analyze", icon: SearchIcon },
  { key: "planning", labelKey: "plan", icon: ClipboardCheckIcon },
  { key: "executing", labelKey: "execute", icon: PlayIcon },
  { key: "verifying", labelKey: "verify", icon: ShieldCheckIcon },
  { key: "reporting", labelKey: "report", icon: FileTextIcon },
];

export function PhaseStepper({ currentPhase }: { currentPhase: QuestPhase }) {
  const { t } = useI18n();
  const currentIdx = getPhaseIndex(currentPhase);

  return (
    <div className="flex items-center gap-1 border-b border-border-subtle bg-muted/20 px-4 py-2.5">
      {PHASES.map((phase, i) => {
        const Icon = phase.icon;
        const isActive = Math.floor(currentIdx) === i;
        const isComplete = currentIdx > i;
        const isFuture = currentIdx < i;

        return (
          <div key={phase.key} className="flex items-center">
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-slow",
                isActive && "bg-primary/10 text-primary ring-1 ring-primary/30",
                isComplete && "text-success",
                isFuture && "text-muted-foreground/40",
              )}
            >
              {isActive ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : isComplete ? (
                <CheckCircle2Icon className="size-3.5" />
              ) : (
                <Icon className="size-3.5" />
              )}
              <span className={cn(i > 0 && "hidden sm:inline")}>
                {t.questMode[phase.labelKey]}
              </span>
            </div>
            {i < PHASES.length - 1 && (
              <div
                className={cn(
                  "mx-1 h-px w-4 transition-colors duration-slow",
                  isComplete ? "bg-success dark:bg-success" : "bg-border",
                )}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PlanReview({
  plan,
  onApprove,
  onReject,
}: {
  plan: QuestPlan;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t } = useI18n();
  const [expandedSteps, setExpandedSteps] = useState<Set<string>>(new Set());

  const toggleStep = (stepId: string) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  };

  return (
    <div className="space-y-3 px-4 py-3 animate-in fade-in duration-slow">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold">{t.questMode.executionPlan}</h4>
        <span
          className={cn(
            "rounded-lg px-2 py-0.5 text-xs font-medium",
            plan.total_estimated_complexity === "small" &&
              "bg-success/10 text-success",
            plan.total_estimated_complexity === "medium" &&
              "bg-warning/10 text-warning",
            plan.total_estimated_complexity === "large" &&
              "bg-destructive/10 text-destructive",
          )}
        >
          {plan.total_estimated_complexity} complexity
        </span>
      </div>

      {plan.strategy_notes && (
        <p className="text-muted-foreground text-xs">{plan.strategy_notes}</p>
      )}

      <div className="space-y-1">
        {plan.steps.map((step) => {
          const expanded = expandedSteps.has(step.step_id);
          return (
            <div
              key={step.step_id}
              className="rounded-lg border border-border-default bg-card text-card-foreground"
            >
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent/40"
                onClick={() => toggleStep(step.step_id)}
              >
                {expanded ? (
                  <ChevronDownIcon className="text-muted-foreground size-3" />
                ) : (
                  <ChevronRightIcon className="text-muted-foreground size-3" />
                )}
                <span className="text-muted-foreground font-mono">
                  {step.order}.
                </span>
                <span className="flex-1 font-medium">{step.title}</span>
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 text-xs",
                    step.estimated_complexity === "low" &&
                      "bg-success/10 text-success",
                    step.estimated_complexity === "medium" &&
                      "bg-warning/10 text-warning",
                    step.estimated_complexity === "high" &&
                      "bg-destructive/10 text-destructive",
                  )}
                >
                  {step.estimated_complexity}
                </span>
              </button>
              {expanded && (
                <div className="border-t px-3 py-2">
                  <p className="text-muted-foreground text-xs">
                    {step.description}
                  </p>
                  {step.tool_hint && (
                    <p className="text-muted-foreground mt-1 font-mono text-xs">
                      Tool: {step.tool_hint}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onReject}
          className="rounded-lg border border-border-default px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
        >
          {t.questMode.reject}
        </button>
        <button
          type="button"
          onClick={onApprove}
          className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg px-3 py-1.5 text-xs font-medium shadow-[var(--shadow-xs)] shadow-primary/10 transition-colors"
        >
          {t.questMode.approveExecute}
        </button>
      </div>
    </div>
  );
}

export function ExecutionProgress({
  plan,
  stepResults,
  currentStepIndex,
}: {
  plan: QuestPlan;
  stepResults: QuestStepResult[];
  currentStepIndex: number;
}) {
  const { t } = useI18n();
  const resultMap = useMemo(() => {
    const map = new Map<string, QuestStepResult>();
    for (const r of stepResults) map.set(r.step_id, r);
    return map;
  }, [stepResults]);

  const completedCount = stepResults.filter(
    (r) => r.status === "completed",
  ).length;
  const progress =
    plan.steps.length > 0
      ? Math.round((completedCount / plan.steps.length) * 100)
      : 0;

  return (
    <div className="space-y-2 px-4 py-3 animate-in fade-in duration-slow">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium">
          {t.questMode.execute} ({completedCount}/{plan.steps.length})
        </span>
        <span className="text-muted-foreground">{progress}%</span>
      </div>

      {/* Progress bar */}
      <div className="bg-primary/10 h-1.5 w-full overflow-hidden rounded-lg">
        <div
          className="bg-primary h-full rounded-lg transition-all duration-slow shadow-[var(--shadow-xs)] shadow-primary/20"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="max-h-48 space-y-1 overflow-y-auto">
        {plan.steps.map((step, i) => {
          const result = resultMap.get(step.step_id);
          const isRunning = i === currentStepIndex && !result;
          const isComplete = result?.status === "completed";
          const isFailed = result?.status === "failed";

          return (
            <div
              key={step.step_id}
              className={cn(
                "flex items-start gap-2 rounded-lg px-3 py-2 text-xs transition-colors",
                isRunning && "bg-primary/5 ring-1 ring-primary/10",
              )}
            >
              {isRunning ? (
                <Loader2Icon className="text-primary mt-0.5 size-3.5 animate-spin" />
              ) : isComplete ? (
                <CheckCircle2Icon className="mt-0.5 size-3.5 text-success" />
              ) : isFailed ? (
                <XCircleIcon className="mt-0.5 size-3.5 text-destructive" />
              ) : (
                <div className="mt-0.5 size-3.5 rounded-lg border border-muted-foreground/30" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "truncate font-medium",
                      isComplete && "text-muted-foreground line-through",
                    )}
                  >
                    {step.title}
                  </span>
                  {result?.duration_ms !== undefined &&
                    result.duration_ms > 0 && (
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {result.duration_ms < 1000
                          ? `${result.duration_ms}ms`
                          : `${(result.duration_ms / 1000).toFixed(1)}s`}
                      </span>
                    )}
                </div>
                {result?.output && (
                  <p className="text-muted-foreground mt-0.5 truncate">
                    {result.output}
                  </p>
                )}
                {result?.error && (
                  <p className="mt-0.5 truncate text-destructive">
                    {result.error}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function VerificationResults({
  verification,
}: {
  verification: QuestVerification;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-center gap-2">
        {verification.passed ? (
          <CheckCircle2Icon className="size-4 text-success" />
        ) : (
          <AlertTriangleIcon className="size-4 text-warning" />
        )}
        <h4 className="text-sm font-semibold">
          {verification.passed
            ? t.questMode.verificationPassed
            : t.questMode.verificationIssues}
        </h4>
        {verification.fix_attempts > 0 && (
          <span className="text-muted-foreground text-xs">
            (fix cycle {verification.fix_attempts})
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {verification.tests_run > 0 && (
          <div className="rounded-lg border border-border-default bg-card p-2 text-center">
            <div className="text-sm font-bold">
              {verification.tests_passed}/{verification.tests_run}
            </div>
            <div className="text-muted-foreground text-xs">
              {t.questMode.tests}
            </div>
          </div>
        )}
        {verification.lint_errors > 0 && (
          <div className="rounded-lg border border-warning/30 bg-warning/5 p-2 text-center">
            <div className="text-sm font-bold text-warning">
              {verification.lint_errors}
            </div>
            <div className="text-muted-foreground text-xs">
              {t.questMode.lintErrors}
            </div>
          </div>
        )}
        {verification.type_errors > 0 && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-center">
            <div className="text-sm font-bold text-destructive">
              {verification.type_errors}
            </div>
            <div className="text-muted-foreground text-xs">
              {t.questMode.typeErrors}
            </div>
          </div>
        )}
      </div>

      {verification.requirement_checks.length > 0 && (
        <div className="space-y-1">
          <div className="text-muted-foreground text-xs font-medium uppercase">
            {t.questMode.requirementChecks}
          </div>
          {verification.requirement_checks.map((check, i) => (
            <div key={i} className="flex items-start gap-1.5 text-xs">
              {check.passed ? (
                <CheckCircle2Icon className="mt-0.5 size-3 text-success" />
              ) : (
                <XCircleIcon className="mt-0.5 size-3 text-destructive" />
              )}
              <span>{check.description}</span>
            </div>
          ))}
        </div>
      )}

      {verification.issues_found.length > 0 && (
        <div className="space-y-1">
          <div className="text-muted-foreground text-xs font-medium uppercase">
            {t.questMode.issues}
          </div>
          {verification.issues_found.map((issue, i) => (
            <div
              key={i}
              className="flex items-start gap-1.5 text-xs text-warning"
            >
              <AlertTriangleIcon className="mt-0.5 size-3" />
              <span>{issue}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportCard({ report }: { report: QuestReport }) {
  const { t } = useI18n();
  const isSuccess = report.status === "completed";

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-center gap-2">
        {isSuccess ? (
          <CheckCircle2Icon className="size-5 text-success" />
        ) : (
          <XCircleIcon className="size-5 text-destructive" />
        )}
        <h4 className="text-sm font-semibold">
          {isSuccess ? t.questMode.questCompleted : t.questMode.questFailed}
        </h4>
        <span className="text-muted-foreground text-xs">
          {report.duration_ms < 1000
            ? `${report.duration_ms}ms`
            : `${(report.duration_ms / 1000).toFixed(1)}s`}
        </span>
      </div>

      <p className="text-sm">{report.summary}</p>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg border border-border-default bg-card p-2">
          <div className="font-bold">
            {report.steps_completed}/{report.steps_total}
          </div>
          <div className="text-muted-foreground">
            {t.questMode.stepsCompleted}
          </div>
        </div>
        <div className="rounded-lg border border-border-default bg-card p-2">
          <div className="font-bold">{report.files_changed.length}</div>
          <div className="text-muted-foreground">
            {t.questMode.filesChanged}
          </div>
        </div>
      </div>

      {report.files_changed.length > 0 && (
        <div className="space-y-1">
          <div className="text-muted-foreground text-xs font-medium uppercase">
            {t.questMode.changedFiles}
          </div>
          <div className="max-h-24 overflow-y-auto">
            {report.files_changed.map((f) => (
              <div key={f} className="font-mono text-xs">
                {f}
              </div>
            ))}
          </div>
        </div>
      )}

      {report.remaining_todos.length > 0 && (
        <div className="space-y-1">
          <div className="text-muted-foreground text-xs font-medium uppercase">
            {t.questMode.remainingTodos}
          </div>
          {report.remaining_todos.map((todo, i) => (
            <div
              key={i}
              className="text-muted-foreground flex items-start gap-1.5 text-xs"
            >
              <span className="text-warning">-</span>
              <span>{todo}</span>
            </div>
          ))}
        </div>
      )}

      {report.error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {report.error}
        </div>
      )}
    </div>
  );
}

export function QuestStartForm({
  onStart,
}: {
  onStart: (requirement: string) => void;
}) {
  const { t } = useI18n();
  const [requirement, setRequirement] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSubmit = () => {
    const trimmed = requirement.trim();
    if (!trimmed) return;
    onStart(trimmed);
    setRequirement("");
  };

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-center gap-2">
        <div className="flex size-6 items-center justify-center rounded-lg bg-primary/10">
          <RocketIcon className="text-primary size-3.5" />
        </div>
        <h4 className="text-sm font-semibold">{t.questMode.startQuest}</h4>
      </div>
      <p className="text-muted-foreground text-xs">
        {t.questMode.startDescription}
      </p>
      <textarea
        ref={textareaRef}
        value={requirement}
        onChange={(e) => setRequirement(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            handleSubmit();
          }
        }}
        placeholder="e.g. Add a dark mode toggle to the settings page with persistent preference storage..."
        className="bg-muted/30 text-foreground placeholder:text-muted-foreground/40 min-h-[80px] w-full resize-none rounded-lg border border-border-default px-3 py-2 text-sm outline-none transition-colors focus:border-primary/40 focus:ring-1 focus:ring-primary/30"
        rows={3}
      />
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground/50 text-xs">
          Ctrl+Enter to start
        </span>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!requirement.trim()}
          className={cn(
            "bg-primary text-primary-foreground flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium shadow-[var(--shadow-xs)] shadow-primary/10 transition-colors",
            requirement.trim()
              ? "hover:bg-primary/90"
              : "cursor-not-allowed opacity-50",
          )}
        >
          <RocketIcon className="size-3" />
          {t.questMode.startQuest}
        </button>
      </div>
    </div>
  );
}
