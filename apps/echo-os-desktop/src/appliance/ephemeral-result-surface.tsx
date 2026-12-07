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
  parseEphemeralResult,
  type EphemeralSurfaceModel,
} from "@/appliance/ephemeral-result-parser";
import { formatSize } from "@/appliance/files";
import type { EchoTaskProjection } from "@/appliance/task-space";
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
      const selectedOption =
        model.options[selectedOptionIdx] ?? model.options[0];
      return (
        <div className="space-y-3" data-testid="ephemeral-decision-view">
          {model.intro && (
            <p className="text-xs leading-5 text-muted-foreground">
              {model.intro}
            </p>
          )}
          <div className="space-y-2">
            {model.options.map((opt, idx) => {
              const selected = idx === selectedOptionIdx;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedOptionIdx(idx)}
                  className={cn(
                    "flex w-full flex-col gap-2 rounded-2xl border p-3.5 text-left transition-all",
                    selected
                      ? "border-core/50 bg-core/10 shadow-sm"
                      : "border-border/70 bg-foreground/[0.025] hover:border-border hover:bg-foreground/[0.04]",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex size-4 shrink-0 items-center justify-center rounded-full border",
                          selected
                            ? "border-core bg-core text-primary-foreground"
                            : "border-border bg-transparent",
                        )}
                      >
                        {selected && <CheckIcon className="size-3" />}
                      </span>
                      <span className="text-xs font-semibold">{opt.title}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {opt.recommended && (
                        <span className="rounded-full bg-core/15 px-2 py-0.5 text-[10px] font-semibold text-core">
                          推荐方案
                        </span>
                      )}
                      {opt.badge && (
                        <span className="rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] text-muted-foreground">
                          {opt.badge}
                        </span>
                      )}
                      {opt.risk && (
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            opt.risk === "low"
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                              : opt.risk === "medium"
                                ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                : "bg-red-500/15 text-red-600 dark:text-red-300",
                          )}
                        >
                          {opt.risk === "low"
                            ? "低风险"
                            : opt.risk === "medium"
                              ? "中风险"
                              : "高风险"}
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {opt.summary}
                  </p>
                  {(opt.pros?.length || opt.cons?.length) && (
                    <div className="grid grid-cols-1 gap-2 pt-0.5 sm:grid-cols-2">
                      {opt.pros && opt.pros.length > 0 && (
                        <ul className="space-y-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                          {opt.pros.map((pro, pIdx) => (
                            <li key={pIdx}>+ {pro}</li>
                          ))}
                        </ul>
                      )}
                      {opt.cons && opt.cons.length > 0 && (
                        <ul className="space-y-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                          {opt.cons.map((con, cIdx) => (
                            <li key={cIdx}>- {con}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          {selectedOption && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                选择方案后可一键派发执行
              </span>
              <button
                type="button"
                data-testid="ephemeral-decision-proceed"
                onClick={() => {
                  onFollowUp(
                    task,
                    selectedOption.actionPrompt ||
                      `关于「${task.title}」，我确认采用方案「${selectedOption.title}」（${selectedOption.summary}），请直接落地执行。`,
                  );
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                <SparklesIcon className="size-3.5" />
                {selectedOption.actionLabel || "按所选方案执行"}
              </button>
            </div>
          )}
        </div>
      );
    }

    if (model.kind === "metrics") {
      const maxNumeric = Math.max(
        0,
        ...model.items.map((item) =>
          typeof item.numeric === "number" && item.numeric > 0
            ? item.numeric
            : 0,
        ),
      );
      const selectedMetric =
        model.items[selectedMetricIdx] ?? model.items[0];
      return (
        <div className="space-y-3" data-testid="ephemeral-metrics-view">
          {model.intro && (
            <p className="text-xs leading-5 text-muted-foreground">
              {model.intro}
            </p>
          )}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {model.items.map((item, idx) => {
              const selected = idx === selectedMetricIdx;
              const barPct =
                maxNumeric > 0 && typeof item.numeric === "number"
                  ? Math.max(
                      4,
                      Math.min(100, Math.round((item.numeric / maxNumeric) * 100)),
                    )
                  : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedMetricIdx(idx)}
                  className={cn(
                    "flex flex-col gap-1.5 rounded-2xl border p-3 text-left transition-all",
                    selected
                      ? "border-core/45 bg-core/10 shadow-sm"
                      : "border-border/70 bg-foreground/[0.025] hover:border-border hover:bg-foreground/[0.04]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-medium text-muted-foreground">
                      {item.label}
                    </span>
                    {item.delta && (
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                          item.tone === "up"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                            : item.tone === "down"
                              ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                              : "bg-foreground/10 text-muted-foreground",
                        )}
                      >
                        {item.delta}
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-lg font-semibold tracking-tight tabular-nums">
                      {item.value}
                    </span>
                    {item.unit && (
                      <span className="text-[11px] text-muted-foreground">
                        {item.unit}
                      </span>
                    )}
                  </div>
                  {barPct !== null && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                      <div
                        data-testid={`metric-bar-${item.id}`}
                        className="h-full rounded-full bg-core transition-all"
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          {selectedMetric && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                点击任意指标卡即可展开下钻归因
              </span>
              <button
                type="button"
                data-testid="ephemeral-metrics-proceed"
                onClick={() => {
                  onFollowUp(
                    task,
                    `围绕「${task.title}」的指标「${selectedMetric.label}」（${selectedMetric.value}${selectedMetric.unit ?? ""}），请深入归因并给出改进建议。`,
                  );
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                <BarChart3Icon className="size-3.5" />
                深入分析所选指标
              </button>
            </div>
          )}
        </div>
      );
    }

    if (model.kind === "form") {
      const allRequiredFilled = model.fields.every((field) => {
        if (!field.required) return true;
        const val = formValues[field.name];
        if (field.type === "toggle") return true;
        return String(val ?? "").trim().length > 0;
      });
      return (
        <div className="space-y-3" data-testid="ephemeral-form-view">
          {model.intro && (
            <p className="text-xs leading-5 text-muted-foreground">
              {model.intro}
            </p>
          )}
          <div className="space-y-2.5">
            {model.fields.map((field) => {
              const rawVal = formValues[field.name];
              const fieldId = `ephemeral-field-${field.name}`;
              if (field.type === "toggle") {
                const checked = Boolean(rawVal);
                return (
                  <div
                    key={field.name}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-foreground/[0.025] px-3 py-2 text-xs"
                  >
                    <label htmlFor={fieldId} className="font-medium">
                      {field.label}
                      {field.required && (
                        <span className="ml-0.5 text-destructive">*</span>
                      )}
                    </label>
                    <button
                      id={fieldId}
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      aria-label={field.label}
                      onClick={() =>
                        setFormValues((prev) => ({
                          ...prev,
                          [field.name]: !checked,
                        }))
                      }
                      className={cn(
                        "inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors",
                        checked ? "bg-core" : "bg-foreground/20",
                      )}
                    >
                      <span
                        className={cn(
                          "size-4 rounded-full bg-white shadow transition-transform",
                          checked ? "translate-x-4" : "translate-x-0",
                        )}
                      />
                    </button>
                  </div>
                );
              }
              return (
                <div key={field.name} className="space-y-1">
                  <label
                    htmlFor={fieldId}
                    className="block text-[11px] font-medium text-muted-foreground"
                  >
                    {field.label}
                    {field.required && (
                      <span className="ml-0.5 text-destructive">*</span>
                    )}
                  </label>
                  {field.type === "select" ? (
                    <select
                      id={fieldId}
                      value={String(rawVal ?? "")}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [field.name]: e.target.value,
                        }))
                      }
                      className="h-9 w-full rounded-xl border border-border/80 bg-background/80 px-2.5 text-xs outline-none focus:border-core"
                    >
                      {(field.options ?? []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={fieldId}
                      type={field.type === "number" ? "number" : "text"}
                      value={String(rawVal ?? "")}
                      placeholder={field.placeholder}
                      onChange={(e) =>
                        setFormValues((prev) => ({
                          ...prev,
                          [field.name]:
                            field.type === "number"
                              ? e.target.value === ""
                                ? ""
                                : Number(e.target.value)
                              : e.target.value,
                        }))
                      }
                      className="h-9 w-full rounded-xl border border-border/80 bg-background/80 px-3 text-xs outline-none placeholder:text-muted-foreground/70 focus:border-core"
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="ephemeral-form-submit"
              disabled={!allRequiredFilled}
              onClick={() => {
                const lines = model.fields.map((field) => {
                  const v = formValues[field.name];
                  const display =
                    field.type === "toggle"
                      ? Boolean(v)
                        ? "是"
                        : "否"
                      : String(v ?? "").trim() || "（未填）";
                  return `- ${field.label}: ${display}`;
                });
                onFollowUp(
                  task,
                  `围绕「${task.title}」提交交互参数：\n${lines.join("\n")}`,
                );
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              <SlidersHorizontalIcon className="size-3.5" />
              {model.submitLabel}
            </button>
          </div>
        </div>
      );
    }

    if (model.kind === "timeline") {
      const selectedStep =
        model.steps[selectedStepIdx] ?? model.steps[0];
      return (
        <div className="space-y-3" data-testid="ephemeral-timeline-view">
          {model.intro && (
            <p className="text-xs leading-5 text-muted-foreground">
              {model.intro}
            </p>
          )}
          <div className="space-y-1.5">
            {model.steps.map((step, idx) => {
              const selected = idx === selectedStepIdx;
              return (
                <button
                  key={step.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedStepIdx(idx)}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-xl border px-3 py-2 text-left text-xs transition-colors",
                    selected
                      ? "border-core/45 bg-core/10"
                      : "border-border/70 bg-foreground/[0.02] hover:bg-foreground/[0.04]",
                  )}
                >
                  <span
                    className={cn(
                      "mt-1.5 size-2.5 shrink-0 rounded-full",
                      step.status === "done"
                        ? "bg-emerald-500"
                        : step.status === "current"
                          ? "bg-core ring-4 ring-core/20"
                          : step.status === "blocked"
                            ? "bg-amber-500"
                            : "bg-foreground/25",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{step.title}</span>
                      <span className="flex items-center gap-1.5 text-[10px]">
                        {step.time && (
                          <span className="text-muted-foreground">
                            {step.time}
                          </span>
                        )}
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 font-medium",
                            step.status === "done"
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                              : step.status === "current"
                                ? "bg-core/15 text-core"
                                : step.status === "blocked"
                                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                  : "bg-foreground/10 text-muted-foreground",
                          )}
                        >
                          {step.status === "done"
                            ? "已完成"
                            : step.status === "current"
                              ? "当前阶段"
                              : step.status === "blocked"
                                ? "已阻塞"
                                : "待执行"}
                        </span>
                      </span>
                    </span>
                    {step.detail && (
                      <span className="mt-0.5 block text-[11px] leading-5 text-muted-foreground">
                        {step.detail}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {selectedStep && (
            <div className="flex justify-end">
              <button
                type="button"
                data-testid="ephemeral-timeline-proceed"
                onClick={() => {
                  onFollowUp(
                    task,
                    `围绕「${task.title}」的阶段「${selectedStep.title}」${selectedStep.detail ? `（${selectedStep.detail}）` : ""}，请协助推进或细化该阶段任务。`,
                  );
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                <GitCommitHorizontalIcon className="size-3.5" />
                推进所选阶段
              </button>
            </div>
          )}
        </div>
      );
    }

    if (model.kind === "comparison") {
      const chosenRow = model.rows[selectedRowIdx] ?? model.rows[0] ?? [];
      const checkedIndices = model.rows
        .map((_, idx) => idx)
        .filter((idx) => checkedRowsMap[idx]);
      return (
        <div className="space-y-3">
          {model.intro && (
            <p className="text-xs leading-5 text-muted-foreground">
              {model.intro}
            </p>
          )}
          <div className="overflow-x-auto rounded-xl border border-border/70">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border/70 bg-foreground/[0.04]">
                  <th className="w-16 whitespace-nowrap px-2.5 py-2 text-center font-medium text-muted-foreground">
                    选定
                  </th>
                  {model.headers.map((header, i) => (
                    <th key={i} className="px-3 py-2 font-semibold">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {model.rows.map((row, rowIdx) => {
                  const isSelected = rowIdx === selectedRowIdx;
                  const isChecked = Boolean(checkedRowsMap[rowIdx]);
                  return (
                    <tr
                      key={rowIdx}
                      aria-selected={isSelected}
                      onClick={() => setSelectedRowIdx(rowIdx)}
                      className={cn(
                        "cursor-pointer border-b border-border/50 last:border-b-0 transition-colors",
                        isSelected
                          ? "bg-core/10 text-foreground"
                          : "hover:bg-foreground/[0.03]",
                      )}
                    >
                      <td className="px-2.5 py-2 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            data-testid={`comparison-row-check-${rowIdx}`}
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setCheckedRowsMap((prev) => ({
                                ...prev,
                                [rowIdx]: e.target.checked,
                              }))
                            }
                            aria-label={`勾选第 ${rowIdx + 1} 行用于批量处理`}
                            className="size-3.5 accent-core"
                          />
                          <span
                            className={cn(
                              "inline-flex size-4 items-center justify-center rounded-full border",
                              isSelected
                                ? "border-core bg-core text-primary-foreground"
                                : "border-border bg-transparent",
                            )}
                          >
                            {isSelected && <CheckIcon className="size-3" />}
                          </span>
                        </div>
                      </td>
                      {row.map((cell, cellIdx) => (
                        <td
                          key={cellIdx}
                          className={cn(
                            "px-3 py-2",
                            cellIdx === 0 && "font-semibold",
                          )}
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              点击任意行选定最优方案，或勾选多行批量处理
            </span>
            <div className="flex items-center gap-2">
              {checkedIndices.length > 1 && (
                <button
                  type="button"
                  data-testid="ephemeral-comparison-batch"
                  onClick={() => {
                    const summaryRows = checkedIndices
                      .map((idx) =>
                        (model.rows[idx] ?? [])
                          .map((val, cIdx) => `${model.headers[cIdx] || cIdx}: ${val}`)
                          .join(" | "),
                      )
                      .join("\n");
                    onFollowUp(
                      task,
                      `针对「${task.title}」，请批量处理我勾选的 ${checkedIndices.length} 项：\n${summaryRows}`,
                    );
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-core/35 bg-core/10 px-2.5 py-1.5 text-xs font-semibold text-core transition-colors hover:bg-core/20"
                >
                  批量处理所选行 ({checkedIndices.length})
                </button>
              )}
              <button
                type="button"
                data-testid="ephemeral-comparison-proceed"
                onClick={() => {
                  const summaryRow = chosenRow
                    .map((val, idx) => `${model.headers[idx] || idx}: ${val}`)
                    .join(" | ");
                  onFollowUp(
                    task,
                    `针对「${task.title}」的对比结论，我选择：${summaryRow}。请帮我落实下一步操作。`,
                  );
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                <SparklesIcon className="size-3.5" />
                按所选方案继续
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (model.kind === "checklist") {
      const checkedItems = model.items.filter((item) => checkedMap[item.id]);
      return (
        <div className="space-y-3">
          {model.intro && (
            <p className="text-xs leading-5 text-muted-foreground">
              {model.intro}
            </p>
          )}
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              已勾选 {checkedItems.length} / {model.items.length} 项（可点击筛选处理范围）
            </span>
            <button
              type="button"
              onClick={() =>
                void handleCopyText(
                  checkedItems.map((i) => `- ${i.text}`).join("\n") ||
                    model.items.map((i) => `- ${i.text}`).join("\n"),
                  "清单条目已复制",
                )
              }
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-core hover:bg-core/10"
            >
              <CopyIcon className="size-3" />
              复制所选
            </button>
          </div>
          <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
            {model.items.map((item) => {
              const checked = Boolean(checkedMap[item.id]);
              return (
                <label
                  key={item.id}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-xs transition-colors",
                    checked
                      ? "border-core/35 bg-core/8 text-foreground"
                      : "border-border/70 bg-foreground/[0.02] text-muted-foreground hover:text-foreground",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setCheckedMap((prev) => ({
                        ...prev,
                        [item.id]: e.target.checked,
                      }))
                    }
                    className="mt-0.5 size-3.5 rounded border-border accent-core"
                  />
                  <span className="leading-5">{item.text}</span>
                </label>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="ephemeral-checklist-proceed"
              disabled={checkedItems.length === 0}
              onClick={() => {
                const chosen = checkedItems
                  .slice(0, 8)
                  .map((item) => item.text)
                  .join("；");
                onFollowUp(
                  task,
                  `基于「${task.title}」，请执行或细化我勾选的 ${checkedItems.length} 项：${chosen}`,
                );
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              <SparklesIcon className="size-3.5" />
              就已勾选项继续执行 ({checkedItems.length})
            </button>
          </div>
        </div>
      );
    }

    if (model.kind === "artifacts") {
      const picked = model.artifacts.filter(
        (art) => selectedArtifacts[art.resourceId],
      );
      return (
        <div className="space-y-3">
          {model.intro && (
            <p className="text-xs leading-5 text-muted-foreground">
              {model.intro}
            </p>
          )}
          <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
            {model.artifacts.map((art) => {
              const checked = Boolean(selectedArtifacts[art.resourceId]);
              return (
                <div
                  key={art.resourceId}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition-colors",
                    checked
                      ? "border-core/35 bg-core/8"
                      : "border-border/70 bg-foreground/[0.02]",
                  )}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedArtifacts((prev) => ({
                          ...prev,
                          [art.resourceId]: e.target.checked,
                        }))
                      }
                      className="size-3.5 shrink-0 accent-core"
                    />
                    <FileTextIcon className="size-4 shrink-0 text-core" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">
                        {art.name}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {art.relativePath} · {formatSize(art.size)}
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenWorkbench(task, art.resourceId);
                      onClose();
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-medium hover:bg-foreground/[0.06]"
                  >
                    <ExternalLinkIcon className="size-3" />
                    打开
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="ephemeral-artifacts-proceed"
              disabled={picked.length === 0}
              onClick={() => {
                const names = picked.map((a) => a.name).join("、");
                onFollowUp(
                  task,
                  `基于「${task.title}」产出的文件（${names}），请汇总关键内容并给出下一步整理建议`,
                );
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              <SparklesIcon className="size-3.5" />
              继续处理所选产物 ({picked.length})
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-3">
        <div className="space-y-1.5 rounded-xl border border-border/70 bg-foreground/[0.03] p-3">
          {model.bullets.map((bullet, idx) => (
            <div key={idx} className="flex items-start gap-2 text-xs leading-5">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-core" />
              <span>{bullet}</span>
            </div>
          ))}
        </div>
      </div>
    );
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
              <span className="inline-flex items-center gap-1 rounded-full bg-core/12 px-2.5 py-0.5 text-[11px] font-semibold text-core">
                <HeaderIcon className="size-3" />
                瞬态微界面 · {model.kindLabel}
              </span>
              {task.modelName && (
                <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[11px] text-muted-foreground">
                  {task.modelName}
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
              <div className="text-[11px] font-medium text-muted-foreground">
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
              <span className="text-[11px] font-medium text-muted-foreground">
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
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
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
