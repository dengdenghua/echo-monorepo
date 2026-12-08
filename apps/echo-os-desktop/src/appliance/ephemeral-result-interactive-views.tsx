import {
  BarChart3Icon,
  CheckIcon,
  GitCommitHorizontalIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import type { EphemeralSurfaceModel } from "@/appliance/ephemeral-result-parser";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { cn } from "@/lib/utils";

type DecisionModel = Extract<EphemeralSurfaceModel, { kind: "decision" }>;
type MetricsModel = Extract<EphemeralSurfaceModel, { kind: "metrics" }>;
type FormModel = Extract<EphemeralSurfaceModel, { kind: "form" }>;
type TimelineModel = Extract<EphemeralSurfaceModel, { kind: "timeline" }>;

export function EphemeralDecisionView({
  model,
  task,
  selectedOptionIdx,
  onSelectOption,
  onFollowUp,
  onClose,
}: {
  model: DecisionModel;
  task: EchoTaskProjection;
  selectedOptionIdx: number;
  onSelectOption: (idx: number) => void;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onClose: () => void;
}) {
  const selectedOption = model.options[selectedOptionIdx] ?? model.options[0];
  return (
    <div className="space-y-3" data-testid="ephemeral-decision-view">
      {model.intro && (
        <p className="text-xs leading-5 text-muted-foreground">{model.intro}</p>
      )}
      <div className="space-y-2">
        {model.options.map((opt, idx) => {
          const selected = idx === selectedOptionIdx;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelectOption(idx)}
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

export function EphemeralMetricsView({
  model,
  task,
  selectedMetricIdx,
  onSelectMetric,
  onFollowUp,
  onClose,
}: {
  model: MetricsModel;
  task: EchoTaskProjection;
  selectedMetricIdx: number;
  onSelectMetric: (idx: number) => void;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onClose: () => void;
}) {
  const maxNumeric = Math.max(
    0,
    ...model.items.map((item) =>
      typeof item.numeric === "number" && item.numeric > 0 ? item.numeric : 0,
    ),
  );
  const selectedMetric = model.items[selectedMetricIdx] ?? model.items[0];
  return (
    <div className="space-y-3" data-testid="ephemeral-metrics-view">
      {model.intro && (
        <p className="text-xs leading-5 text-muted-foreground">{model.intro}</p>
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
              onClick={() => onSelectMetric(idx)}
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

export function EphemeralFormView({
  model,
  task,
  formValues,
  setFormValues,
  onFollowUp,
  onClose,
}: {
  model: FormModel;
  task: EchoTaskProjection;
  formValues: Record<string, string | number | boolean>;
  setFormValues: Dispatch<
    SetStateAction<Record<string, string | number | boolean>>
  >;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onClose: () => void;
}) {
  const allRequiredFilled = model.fields.every((field) => {
    if (!field.required) return true;
    const val = formValues[field.name];
    if (field.type === "toggle") return true;
    return String(val ?? "").trim().length > 0;
  });
  return (
    <div className="space-y-3" data-testid="ephemeral-form-view">
      {model.intro && (
        <p className="text-xs leading-5 text-muted-foreground">{model.intro}</p>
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

export function EphemeralTimelineView({
  model,
  task,
  selectedStepIdx,
  onSelectStep,
  onFollowUp,
  onClose,
}: {
  model: TimelineModel;
  task: EchoTaskProjection;
  selectedStepIdx: number;
  onSelectStep: (idx: number) => void;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onClose: () => void;
}) {
  const selectedStep = model.steps[selectedStepIdx] ?? model.steps[0];
  return (
    <div className="space-y-3" data-testid="ephemeral-timeline-view">
      {model.intro && (
        <p className="text-xs leading-5 text-muted-foreground">{model.intro}</p>
      )}
      <div className="space-y-1.5">
        {model.steps.map((step, idx) => {
          const selected = idx === selectedStepIdx;
          return (
            <button
              key={step.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelectStep(idx)}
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
                      <span className="text-muted-foreground">{step.time}</span>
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
