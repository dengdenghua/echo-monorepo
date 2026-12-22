"use client";

import {
  BarChart3Icon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderOpenIcon,
  GitCommitHorizontalIcon,
  SendIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TableIcon,
  TvIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  EphemeralArtifactsView,
  EphemeralBriefView,
  EphemeralChecklistView,
  EphemeralComparisonView,
} from "@/appliance/ephemeral-result-collection-views";
import {
  EphemeralDecisionView,
  EphemeralFormView,
  EphemeralMetricsView,
  EphemeralTimelineView,
} from "@/appliance/ephemeral-result-interactive-views";
import {
  parseEphemeralResult,
  type EphemeralSurfaceModel,
} from "@/appliance/ephemeral-result-parser";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { formatTaskModelName } from "@/appliance/task-space-card";
import { cn } from "@/lib/utils";

export interface EphemeralResultSurfaceProps {
  task: EchoTaskProjection | null;
  onClose: () => void;
  onDismiss: (task: EchoTaskProjection) => void;
  onOpenWorkbench: (task: EchoTaskProjection, artifact?: string) => void;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onHandoffToTV?: (task: EchoTaskProjection) => void;
}

function modelIcon(kind: EphemeralSurfaceModel["kind"]) {
  if (kind === "metrics") return BarChart3Icon;
  if (kind === "form") return SlidersHorizontalIcon;
  if (kind === "timeline") return GitCommitHorizontalIcon;
  if (kind === "comparison") return TableIcon;
  if (kind === "artifacts") return FolderOpenIcon;
  return SparklesIcon;
}

export function EphemeralResultSurface({
  task,
  onClose,
  onDismiss,
  onOpenWorkbench,
  onFollowUp,
  onHandoffToTV,
}: EphemeralResultSurfaceProps) {
  const model = useMemo(
    () => (task ? parseEphemeralResult(task) : null),
    [task],
  );
  const [selectedRowIdx, setSelectedRowIdx] = useState<number>(0);
  const [selectedOptionIdx, setSelectedOptionIdx] = useState<number>(0);
  const [checkedRowsMap, setCheckedRowsMap] = useState<Record<number, boolean>>(
    {},
  );
  const [selectedMetricIdx, setSelectedMetricIdx] = useState<number>(0);
  const [selectedStepIdx, setSelectedStepIdx] = useState<number>(0);
  const [formValues, setFormValues] = useState<
    Record<string, string | number | boolean>
  >({});
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [selectedArtifacts, setSelectedArtifacts] = useState<
    Record<string, boolean>
  >({});
  const [followUpDraft, setFollowUpDraft] = useState("");

  useEffect(() => {
    setSelectedRowIdx(0);
    setSelectedOptionIdx(0);
    setCheckedRowsMap({});
    setSelectedMetricIdx(0);
    setSelectedStepIdx(0);
    setFollowUpDraft("");
    if (!model) {
      setFormValues({});
      setCheckedMap({});
      setSelectedArtifacts({});
      return;
    }
    if (model.kind === "form") {
      const nextForm: Record<string, string | number | boolean> = {};
      for (const field of model.fields) {
        if (field.defaultValue !== undefined) {
          nextForm[field.name] = field.defaultValue;
        } else if (field.type === "toggle") {
          nextForm[field.name] = false;
        } else if (field.type === "select") {
          nextForm[field.name] = field.options?.[0] ?? "";
        } else {
          nextForm[field.name] = "";
        }
      }
      setFormValues(nextForm);
    } else {
      setFormValues({});
    }
    if (model.kind === "decision") {
      const recIdx = model.options.findIndex((opt) => opt.recommended);
      setSelectedOptionIdx(recIdx >= 0 ? recIdx : 0);
    }
    if (model.kind === "timeline") {
      const currentIdx = model.steps.findIndex(
        (step) => step.status === "current",
      );
      setSelectedStepIdx(currentIdx >= 0 ? currentIdx : 0);
    }
    if (model.kind === "checklist") {
      const next: Record<string, boolean> = {};
      for (const item of model.items) {
        next[item.id] = item.checked;
      }
      setCheckedMap(next);
    }
    if (model.artifacts.length > 0) {
      const nextArts: Record<string, boolean> = {};
      for (const art of model.artifacts) {
        nextArts[art.resourceId] = true;
      }
      setSelectedArtifacts(nextArts);
    }
  }, [model]);

  useEffect(() => {
    if (!task) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, task]);

  if (!task || !model) return null;

  const HeaderIcon = modelIcon(model.kind);

  const handleCopyText = async (content: string, label = "内容已复制") => {
    try {
      await navigator.clipboard?.writeText(content);
      toast.success(label);
    } catch {
      toast.error("无法访问剪贴板");
    }
  };

  const handleRunCustomFollowUp = () => {
    const clean = followUpDraft.trim();
    if (!clean) return;
    onFollowUp(task, `围绕「${task.title}」的当前结果，继续执行：${clean}`);
    setFollowUpDraft("");
    onClose();
  };

  const renderBody = () => {
    if (model.kind === "decision") {
      return (
        <EphemeralDecisionView
          model={model}
          task={task}
          selectedOptionIdx={selectedOptionIdx}
          onSelectOption={setSelectedOptionIdx}
          onFollowUp={onFollowUp}
          onClose={onClose}
        />
      );
    }
    if (model.kind === "metrics") {
      return (
        <EphemeralMetricsView
          model={model}
          task={task}
          selectedMetricIdx={selectedMetricIdx}
          onSelectMetric={setSelectedMetricIdx}
          onFollowUp={onFollowUp}
          onClose={onClose}
        />
      );
    }
    if (model.kind === "form") {
      return (
        <EphemeralFormView
          model={model}
          task={task}
          formValues={formValues}
          setFormValues={setFormValues}
          onFollowUp={onFollowUp}
          onClose={onClose}
        />
      );
    }
    if (model.kind === "timeline") {
      return (
        <EphemeralTimelineView
          model={model}
          task={task}
          selectedStepIdx={selectedStepIdx}
          onSelectStep={setSelectedStepIdx}
          onFollowUp={onFollowUp}
          onClose={onClose}
        />
      );
    }
    if (model.kind === "comparison") {
      return (
        <EphemeralComparisonView
          model={model}
          task={task}
          selectedRowIdx={selectedRowIdx}
          onSelectRow={setSelectedRowIdx}
          checkedRowsMap={checkedRowsMap}
          setCheckedRowsMap={setCheckedRowsMap}
          onFollowUp={onFollowUp}
          onClose={onClose}
        />
      );
    }
    if (model.kind === "checklist") {
      return (
        <EphemeralChecklistView
          model={model}
          task={task}
          checkedMap={checkedMap}
          setCheckedMap={setCheckedMap}
          onCopyText={handleCopyText}
          onFollowUp={onFollowUp}
          onClose={onClose}
        />
      );
    }
    if (model.kind === "artifacts") {
      return (
        <EphemeralArtifactsView
          model={model}
          task={task}
          selectedArtifacts={selectedArtifacts}
          setSelectedArtifacts={setSelectedArtifacts}
          onOpenWorkbench={onOpenWorkbench}
          onFollowUp={onFollowUp}
          onClose={onClose}
        />
      );
    }
    return <EphemeralBriefView model={model} />;
  };

  return (
    <div
      data-desktop-interactive
      className="fixed inset-0 z-[130] grid place-items-center bg-black/35 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`瞬态结果 · ${task.title}`}
        data-testid="ephemeral-result-surface"
        className="echo-ephemeral-canvas-dialog flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/25 bg-card/95 text-foreground shadow-2xl backdrop-blur-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border/60 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-core/12 px-2.5 py-0.5 text-micro font-semibold text-core">
                <HeaderIcon className="size-3" />
                瞬态微界面 · {model.kindLabel}
              </span>
              {formatTaskModelName(task.modelName) && (
                <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-micro text-muted-foreground">
                  {formatTaskModelName(task.modelName)}
                </span>
              )}
            </div>
            <h2 className="mt-1.5 truncate text-base font-semibold tracking-tight">
              {(model.kind === "decision" ||
                model.kind === "metrics" ||
                model.kind === "form" ||
                model.kind === "timeline") &&
              model.title
                ? model.title
                : task.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="暂时收起微界面"
            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {renderBody()}

          {model.kind !== "artifacts" && model.artifacts.length > 0 && (
            <div className="space-y-1.5 border-t border-border/50 pt-3">
              <div className="text-micro font-medium text-muted-foreground">
                关联产物文件 ({model.artifacts.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {model.artifacts.slice(0, 4).map((art) => (
                  <button
                    key={art.resourceId}
                    type="button"
                    onClick={() => {
                      onOpenWorkbench(task, art.resourceId);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-foreground/[0.03] px-2.5 py-1 text-xs transition-colors hover:bg-foreground/[0.08]"
                  >
                    <FileTextIcon className="size-3.5 text-core" />
                    <span className="max-w-48 truncate">{art.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {model.quickActions && model.quickActions.length > 0 && (
            <div
              data-testid="ephemeral-quick-actions"
              className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-3"
            >
              <span className="text-micro font-medium text-muted-foreground">
                一键直达：
              </span>
              {model.quickActions.map((qa) => (
                <button
                  key={qa.id}
                  type="button"
                  data-testid={`ephemeral-qa-${qa.id}`}
                  onClick={() => {
                    onFollowUp(task, qa.prompt);
                    onClose();
                  }}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    qa.tone === "primary"
                      ? "border-core/40 bg-core/15 text-core hover:bg-core/25"
                      : qa.tone === "danger"
                        ? "border-red-500/35 bg-red-500/10 text-red-600 hover:bg-red-500/20 dark:text-red-300"
                        : "border-border/80 bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]",
                  )}
                >
                  {qa.label}
                </button>
              ))}
            </div>
          )}

          {/* 原位微调追问条 */}
          <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-foreground/[0.03] px-3 py-1.5">
            <input
              type="text"
              value={followUpDraft}
              onChange={(e) => setFollowUpDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleRunCustomFollowUp();
                }
              }}
              placeholder="针对此结果直接补充一句追问或操作（无需打开工作台）…"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              disabled={!followUpDraft.trim()}
              onClick={handleRunCustomFollowUp}
              aria-label="发送原位追问"
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-micro font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <SendIcon className="size-3" />
              继续
            </button>
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-foreground/[0.02] px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                void handleCopyText(task.summary?.trim() || task.title, "结果摘要已复制")
              }
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <CopyIcon className="size-3.5" />
              复制摘要
            </button>
            {task.threadId && onHandoffToTV && (
              <button
                type="button"
                onClick={() => {
                  onHandoffToTV(task);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <TvIcon className="size-3.5" />
                投送到客厅
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onOpenWorkbench(task);
                onClose();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <ExternalLinkIcon className="size-3.5" />
              在工作台展开
            </button>
          </div>

          <button
            type="button"
            data-testid="ephemeral-dismiss-btn"
            onClick={() => {
              onDismiss(task);
              onClose();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-foreground/[0.06] px-3 py-1.5 font-semibold text-foreground transition-colors hover:bg-foreground/[0.12]"
          >
            <CheckIcon className="size-3.5" />
            阅后即散
          </button>
        </footer>
      </section>
    </div>
  );
}
