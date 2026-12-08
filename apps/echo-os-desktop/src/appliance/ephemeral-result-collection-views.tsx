import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  SparklesIcon,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import type { EphemeralSurfaceModel } from "@/appliance/ephemeral-result-parser";
import { formatSize } from "@/appliance/files";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { cn } from "@/lib/utils";

type ComparisonModel = Extract<EphemeralSurfaceModel, { kind: "comparison" }>;
type ChecklistModel = Extract<EphemeralSurfaceModel, { kind: "checklist" }>;
type ArtifactsModel = Extract<EphemeralSurfaceModel, { kind: "artifacts" }>;
type BriefModel = Extract<EphemeralSurfaceModel, { kind: "brief" }>;

export function EphemeralComparisonView({
  model,
  task,
  selectedRowIdx,
  onSelectRow,
  checkedRowsMap,
  setCheckedRowsMap,
  onFollowUp,
  onClose,
}: {
  model: ComparisonModel;
  task: EchoTaskProjection;
  selectedRowIdx: number;
  onSelectRow: (idx: number) => void;
  checkedRowsMap: Record<number, boolean>;
  setCheckedRowsMap: Dispatch<SetStateAction<Record<number, boolean>>>;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onClose: () => void;
}) {
  const chosenRow = model.rows[selectedRowIdx] ?? model.rows[0] ?? [];
  const checkedIndices = model.rows
    .map((_, idx) => idx)
    .filter((idx) => checkedRowsMap[idx]);
  return (
    <div className="space-y-3">
      {model.intro && (
        <p className="text-xs leading-5 text-muted-foreground">{model.intro}</p>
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
                  onClick={() => onSelectRow(rowIdx)}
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

export function EphemeralChecklistView({
  model,
  task,
  checkedMap,
  setCheckedMap,
  onCopyText,
  onFollowUp,
  onClose,
}: {
  model: ChecklistModel;
  task: EchoTaskProjection;
  checkedMap: Record<string, boolean>;
  setCheckedMap: Dispatch<SetStateAction<Record<string, boolean>>>;
  onCopyText: (content: string, label?: string) => Promise<void>;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onClose: () => void;
}) {
  const checkedItems = model.items.filter((item) => checkedMap[item.id]);
  return (
    <div className="space-y-3">
      {model.intro && (
        <p className="text-xs leading-5 text-muted-foreground">{model.intro}</p>
      )}
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>
          已勾选 {checkedItems.length} / {model.items.length} 项（可点击筛选处理范围）
        </span>
        <button
          type="button"
          onClick={() =>
            void onCopyText(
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

export function EphemeralArtifactsView({
  model,
  task,
  selectedArtifacts,
  setSelectedArtifacts,
  onOpenWorkbench,
  onFollowUp,
  onClose,
}: {
  model: ArtifactsModel;
  task: EchoTaskProjection;
  selectedArtifacts: Record<string, boolean>;
  setSelectedArtifacts: Dispatch<SetStateAction<Record<string, boolean>>>;
  onOpenWorkbench: (task: EchoTaskProjection, artifact?: string) => void;
  onFollowUp: (task: EchoTaskProjection, prompt: string) => void;
  onClose: () => void;
}) {
  const picked = model.artifacts.filter(
    (art) => selectedArtifacts[art.resourceId],
  );
  return (
    <div className="space-y-3">
      {model.intro && (
        <p className="text-xs leading-5 text-muted-foreground">{model.intro}</p>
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

export function EphemeralBriefView({ model }: { model: BriefModel }) {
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
}
