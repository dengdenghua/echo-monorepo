import { DownloadIcon } from "lucide-react";

import { desktopActionHref, revealFileRequest } from "./desktop-actions";
import type {
  OrganizationEntry,
  OrganizationOutcome,
  OrganizationPlan,
  OrganizationPlanList,
  OrganizationResult,
} from "./file-organization";
import {
  buttonClass,
  Evidence,
  reasons,
  reasonText,
  resultTitle,
} from "./file-organization-panel-helpers";

export function FileOrganizationDiscoverySection({
  discovery,
  discoveryBusy,
  discoveryError,
  busy,
  active,
  approvalPlan,
  lookupId,
  onLookupIdChange,
  onDiscover,
  onChoosePlan,
}: {
  discovery: OrganizationPlanList | null;
  discoveryBusy: boolean;
  discoveryError: string | null;
  busy: string | null;
  active: boolean;
  approvalPlan: OrganizationPlan | null;
  lookupId: string;
  onLookupIdChange: (value: string) => void;
  onDiscover: () => void;
  onChoosePlan: (id: string) => void;
}) {
  return (
    <section
      aria-label="最近整理计划"
      className="space-y-2 rounded-xl border border-border p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">此目录的最近计划</h3>
        <button
          type="button"
          className={buttonClass}
          disabled={discoveryBusy}
          onClick={onDiscover}
        >
          刷新计划列表
        </button>
      </div>
      <p className="text-muted-foreground">
        可查看 Agent
        或此前生成的计划。选择计划只读取清单，执行仍需单独确认。
      </p>
      {discoveryBusy && <p role="status">正在读取最近计划…</p>}
      {discoveryError && (
        <p role="alert" className="text-warning">
          {discoveryError}
        </p>
      )}
      {discovery && !discovery.complete && (
        <p className="text-warning">
          仅显示本次可检索范围内的最近记录；未列出的计划可通过完整编号查找。
        </p>
      )}
      {discovery?.plans.length === 0 && (
        <p className="text-muted-foreground">本次未找到可显示的计划。</p>
      )}
      {discovery?.plans.map((item) => (
        <div
          key={item.planId}
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2"
        >
          <div className="min-w-0">
            <p>
              {item.direction === "undo" ? "撤销计划" : "整理计划"} ·{" "}
              {item.state === null
                ? "尚未执行"
                : {
                    running: "正在处理",
                    completed: "已有执行回执",
                    partial: "部分文件已处理",
                    cancelled: "已停止后续处理",
                    failed: "执行失败",
                    uncertain: "结果待核实",
                  }[item.state]}
            </p>
            <p className="break-all text-muted-foreground">{item.planId}</p>
            <p className="text-muted-foreground">
              可处理 {item.summary.ready} · 待确认 {item.summary.needsReview} ·
              冲突 {item.summary.conflicts}
            </p>
          </div>
          <button
            type="button"
            className={buttonClass}
            disabled={!!busy || active || !!approvalPlan}
            onClick={() => onChoosePlan(item.planId)}
            aria-label={`查看${item.direction === "undo" ? "撤销" : "整理"}计划 ${item.planId}`}
          >
            查看计划
          </button>
        </div>
      ))}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onChoosePlan(lookupId.trim());
        }}
      >
        <label className="min-w-0 flex-1">
          完整计划编号
          <input
            className="mt-1 w-full rounded-lg border border-border px-2 py-2"
            value={lookupId}
            onChange={(event) => onLookupIdChange(event.target.value)}
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button
          type="submit"
          className={buttonClass}
          disabled={!!busy || active || !!approvalPlan || !lookupId.trim()}
        >
          按编号查看
        </button>
      </form>
    </section>
  );
}

export function FileOrganizationPreviewSection({
  plan,
  result,
  query,
  onQueryChange,
  filter,
  onFilterChange,
  previewExpanded,
  onPreviewExpandedChange,
  entries,
  searching,
}: {
  plan: OrganizationPlan;
  result: OrganizationResult | null;
  query: string;
  onQueryChange: (value: string) => void;
  filter: "all" | "review";
  onFilterChange: (value: "all" | "review") => void;
  previewExpanded: boolean;
  onPreviewExpandedChange: (value: boolean) => void;
  entries: OrganizationEntry[];
  searching: boolean;
}) {
  return (
    <>
      {plan.direction === "undo" && (
        <p className="text-sm text-muted-foreground">
          撤销仅恢复文件原位置，整理时创建的空年月目录会保留。
        </p>
      )}
      <section
        aria-label="本计划文件查找"
        className="space-y-2 rounded-xl border border-border p-3 text-xs"
      >
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">
            在本计划中查找
            <input
              type="search"
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm"
              placeholder="文件名、开票日期或金额"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <button
            type="button"
            className={buttonClass}
            disabled={!query}
            onClick={() => onQueryChange("")}
          >
            清空查找
          </button>
        </div>
        <p className="text-muted-foreground">
          只查本计划已加载的文件名、开票日期和金额，不搜索其他计划或全盘文件。
          日期与金额依据来自生成此计划时的识别记录。
        </p>
        <p className="text-muted-foreground">
          审批针对整份计划中的 {plan.summary.ready}{" "}
          个可执行文件，查找和筛选不改变执行范围。
        </p>
      </section>
      <div className="flex flex-wrap gap-2 text-xs">
        <span>共扫描 {plan.summary.scanned} 个文件</span>
        <span>· 可处理 {plan.summary.ready}</span>
        <button
          type="button"
          onClick={() => onFilterChange(filter === "all" ? "review" : "all")}
          className="font-medium text-warning underline"
        >
          待确认 {plan.summary.needsReview} 个
        </button>
        <span>· 已归档 {plan.summary.alreadyOrganized}</span>
        <span>· 冲突 {plan.summary.conflicts}</span>
        <span>· 不支持 {plan.summary.unsupported}</span>
        {filter === "review" && (
          <button
            type="button"
            onClick={() => {
              onFilterChange("all");
              onPreviewExpandedChange(true);
            }}
            className="text-core underline"
          >
            显示全部文件
          </button>
        )}
        {result && filter === "all" && (
          <button
            type="button"
            className="text-core underline"
            onClick={() => onPreviewExpandedChange(!previewExpanded)}
          >
            {previewExpanded ? "收起预览清单" : "查看全部预览清单"}
          </button>
        )}
      </div>
      {(!plan.scanComplete || plan.blockers.length > 0) && (
        <p
          role="alert"
          className="rounded-lg bg-warning/10 p-3 text-sm text-warning"
        >
          目录检查未通过，不能执行。请检查目录权限、文件状态后重新预览。
          {plan.blockers
            .map((reason) => reasons[reason])
            .filter(Boolean)
            .join("；")}
        </p>
      )}
      {(!result || filter === "review" || previewExpanded) && (
        <section aria-label="文件整理预览" className="space-y-2">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            预览清单：显示 {entries.length} / {plan.entries.length} 项
            {filter === "review" && "（仅待确认）"}
          </p>
          <div className="divide-y rounded-xl border border-border">
            {entries.map((entry) => (
              <article key={entry.entryId} className="space-y-1 p-3 text-xs">
                <p className="break-all font-medium">{entry.source}</p>
                <p className="break-all">
                  {entry.status === "ready" && entry.target
                    ? `拟移动至：${entry.target}`
                    : reasonText(
                        entry.reason,
                        entry.status === "already_organized"
                          ? "已归档，保持原位"
                          : entry.status === "unsupported"
                            ? "暂不支持此文件，保持原位"
                            : entry.status === "conflict"
                              ? "存在冲突，保持原位"
                              : "日期待确认，保持原位",
                      )}
                </p>
                <Evidence entry={entry} />
              </article>
            ))}
            {entries.length === 0 && (
              <p className="p-3 text-xs text-muted-foreground">
                {searching
                  ? filter === "review"
                    ? "本计划的待确认文件中没有匹配项"
                    : "本计划的预览清单中没有匹配文件"
                  : filter === "review"
                    ? "没有待确认文件"
                    : "此目录没有可整理文件"}
              </p>
            )}
          </div>
        </section>
      )}
    </>
  );
}

export function FileOrganizationResultSection({
  result,
  outcomes,
  searching,
  downloadBusy,
  onDownload,
  onReveal,
  onOpenTask,
}: {
  result: OrganizationResult;
  outcomes: Array<{ row: OrganizationOutcome; entry?: OrganizationEntry }>;
  searching: boolean;
  downloadBusy: string | null;
  onDownload: (actualPath: string, id: string, planId: string) => void;
  onReveal?: (path: string) => void;
  onOpenTask?: (taskId: string) => void;
}) {
  return (
    <section aria-label="文件整理结果" className="space-y-3">
      <h3 className="font-semibold">{resultTitle(result)}</h3>
      {result.finalizationPending &&
        !result.counts.uncertain &&
        !result.results.some((row) => row.status === "uncertain") && (
          <p className="text-sm text-warning">
            文件结果已核实，任务或审计记录尚未完成；重新审批补齐记录，已提交文件不会重复移动。
          </p>
        )}
      <p className="text-sm">
        {result.direction === "undo" ? "已恢复" : "已移动"}{" "}
        {result.counts.moved} · 冲突 {result.counts.conflicts} · 失败{" "}
        {result.counts.failed} · 待处理 {result.counts.pending} · 待核实{" "}
        {result.counts.uncertain} · 跳过 {result.counts.skipped}
      </p>
      {result.reviewCount > 0 && (
        <p className="text-sm text-warning">
          仍有 {result.reviewCount} 个文件需要确认，未按猜测移动。
        </p>
      )}
      {result.state === "cancelled" && (
        <p className="text-sm text-muted-foreground">
          已完成的移动保留；如需恢复原位置，请另行预览撤销。
        </p>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        执行结果：显示 {outcomes.length} / {result.results.length} 项
      </p>
      <div className="divide-y rounded-xl border border-border">
        {outcomes.map(({ row, entry }) => (
          <article key={row.entryId} className="space-y-1 p-3 text-xs">
            <p className="break-all font-medium">{row.source}</p>
            <p>
              {reasonText(
                row.reason,
                {
                  moved:
                    result.direction === "undo" ? "已恢复原位置" : "已移动",
                  conflict: "存在冲突，未完成",
                  failed: "处理失败",
                  pending: "尚未处理",
                  skipped: "已跳过",
                  uncertain: "当前位置待核实，请勿重复移动",
                }[row.status],
              )}
            </p>
            {row.target && (
              <p className="break-all text-muted-foreground">
                计划位置：{row.target}
              </p>
            )}
            {entry && <Evidence entry={entry} />}
            {row.actualPath && revealFileRequest(row.actualPath) && (
              <a
                className="mr-3 inline-flex text-core underline"
                href={desktopActionHref({
                  type: "files.reveal",
                  path: row.actualPath,
                })}
                onClick={(event) => {
                  if (
                    !onReveal ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return;
                  event.preventDefault();
                  onReveal(row.actualPath!);
                }}
              >
                在文件夹中显示
              </a>
            )}
            {row.actualPath ? (
              <button
                type="button"
                disabled={downloadBusy !== null}
                className="inline-flex items-center gap-1 text-core underline"
                onClick={() =>
                  onDownload(row.actualPath!, row.entryId, result.planId)
                }
              >
                <DownloadIcon className="size-3" />
                下载原件
              </button>
            ) : (
              <p className="text-warning">尚未核实可读取的位置</p>
            )}
            {row.recoveryPaths.map((recovery) => (
              <p key={recovery} className="break-all text-warning">
                保留的恢复副本：{recovery}
              </p>
            ))}
          </article>
        ))}
        {outcomes.length === 0 && (
          <p className="p-3 text-xs text-muted-foreground">
            {searching
              ? "本计划的执行结果中没有匹配文件，可查看预览清单中的待确认项目"
              : "尚无逐项执行结果"}
          </p>
        )}
      </div>
      {result.taskId && (
        <details className="text-xs text-muted-foreground">
          <summary>任务记录</summary>
          <p className="break-all">{result.taskId}</p>
          {onOpenTask && (
            <button
              type="button"
              onClick={() => onOpenTask(result.taskId!)}
              className="text-core underline"
            >
              在任务空间查看
            </button>
          )}
        </details>
      )}
    </section>
  );
}
