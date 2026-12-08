import { Loader2Icon, RefreshCwIcon, XIcon } from "lucide-react";

import { HighRiskApprovalDialog } from "./high-risk-approval-dialog";
import { canApplyOrganizationPlan } from "./file-organization";
import { useFileOrganizationPanelController } from "./file-organization-panel-controller";
import { buttonClass, primaryClass } from "./file-organization-panel-helpers";
import {
  FileOrganizationDiscoverySection,
  FileOrganizationPreviewSection,
  FileOrganizationResultSection,
} from "./file-organization-panel-sections";

export function FileOrganizationPanel({
  path,
  onClose,
  onChanged,
  onOpenTask,
  onReveal,
}: {
  path: string;
  onClose: () => void;
  onChanged?: () => void;
  onOpenTask?: (taskId: string) => void;
  onReveal?: (path: string) => void;
}) {
  const {
    plan,
    result,
    busy,
    error,
    approvalPlan,
    setApprovalPlan,
    reconciling,
    cancelling,
    filter,
    setFilter,
    query,
    setQuery,
    previewExpanded,
    setPreviewExpanded,
    downloadBusy,
    discovery,
    discoveryBusy,
    discoveryError,
    lookupId,
    setLookupId,
    active,
    canRetry,
    showApply,
    hasCommitted,
    searching,
    entries,
    outcomes,
    discover,
    readResult,
    makePlan,
    choosePlan,
    confirm,
    cancel,
    download,
    exportResult,
  } = useFileOrganizationPanelController({ path, onChanged });

  return (
    <div
      className="fixed inset-0 z-[130] grid place-items-center bg-scrim/30 p-5 backdrop-blur-sm"
      data-desktop-interactive
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="按年月整理文档"
        className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-border bg-card text-foreground shadow-2xl"
      >
        <header className="flex items-start justify-between border-b p-5">
          <div>
            <h2 className="text-lg font-semibold">
              {plan?.direction === "undo"
                ? "预览撤销文件整理"
                : "按年月整理文档"}
            </h2>
            <p className="mt-1 break-all text-sm text-muted-foreground">
              目录：{path || "NAS 根目录"}
            </p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              根据明确的开票日期整理文件。不确定的文件保留原位；同名文件不会被覆盖。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭整理面板"
            className="rounded-lg p-2 hover:bg-muted"
            onClick={onClose}
          >
            <XIcon className="size-4" />
          </button>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto p-5">
          {busy && (
            <p
              role="status"
              className="flex items-center gap-2 text-sm text-core"
            >
              <Loader2Icon className="size-4 animate-spin" />
              {busy === "planning"
                ? "正在只读扫描并生成预览…"
                : busy === "applying"
                  ? "正在处理文件，可以停止后续项目或稍后回来查看结果。"
                  : busy === "approval"
                    ? "正在复核操作权限…"
                    : "正在读取整理记录…"}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-warning/10 p-3 text-sm text-warning"
            >
              {error}
            </p>
          )}
          <FileOrganizationDiscoverySection
            discovery={discovery}
            discoveryBusy={discoveryBusy}
            discoveryError={discoveryError}
            busy={busy}
            active={active}
            approvalPlan={approvalPlan}
            lookupId={lookupId}
            onLookupIdChange={setLookupId}
            onDiscover={() => void discover()}
            onChoosePlan={(id) => void choosePlan(id)}
          />
          {reconciling && !busy && result?.state !== "running" && (
            <p role="status" className="text-sm text-warning">
              尚未取得完整执行回执，正在核实结果。请勿重复提交。
            </p>
          )}
          {!plan && !busy && (
            <p className="text-sm text-muted-foreground">
              先查看变更清单。生成预览不会移动文件。
            </p>
          )}
          {plan && (
            <FileOrganizationPreviewSection
              plan={plan}
              result={result}
              query={query}
              onQueryChange={setQuery}
              filter={filter}
              onFilterChange={setFilter}
              previewExpanded={previewExpanded}
              onPreviewExpandedChange={setPreviewExpanded}
              entries={entries}
              searching={searching}
            />
          )}
          {result && (
            <FileOrganizationResultSection
              result={result}
              outcomes={outcomes}
              searching={searching}
              downloadBusy={downloadBusy}
              onDownload={(actualPath, id, planId) =>
                void download(actualPath, id, planId)
              }
              onReveal={onReveal}
              onOpenTask={onOpenTask}
            />
          )}
        </div>
        <footer className="flex flex-wrap gap-2 border-t p-4">
          <button
            type="button"
            className={buttonClass}
            disabled={!!busy || active}
            onClick={() => void makePlan()}
          >
            {plan ? "重新预览此目录" : "生成整理预览"}
          </button>
          {plan && showApply && (
            <button
              type="button"
              className={primaryClass}
              disabled={!!busy || active || !canApplyOrganizationPlan(plan)}
              onClick={() => setApprovalPlan(plan)}
            >
              {result?.finalizationPending && canRetry
                ? "重新审批补齐记录"
                : plan.direction === "undo"
                  ? "确认撤销计划"
                  : canRetry
                    ? "重试未完成项"
                    : "确认整理计划"}
            </button>
          )}
          {plan && (
            <button
              type="button"
              className={buttonClass}
              disabled={busy === "loading" || busy === "planning"}
              onClick={() => void readResult()}
            >
              <RefreshCwIcon className="mr-1 inline size-3" />
              刷新结果
            </button>
          )}
          {active && (
            <button
              type="button"
              className={buttonClass}
              disabled={cancelling}
              onClick={() => void cancel()}
            >
              {cancelling ? "正在请求停止…" : "停止后续处理"}
            </button>
          )}
          {plan?.direction === "apply" && hasCommitted && (
            <button
              type="button"
              className={buttonClass}
              disabled={!!busy || active}
              onClick={() => void makePlan(true)}
            >
              预览撤销本次操作
            </button>
          )}
          {result && (
            <button
              type="button"
              className={buttonClass}
              onClick={exportResult}
            >
              下载结果清单
            </button>
          )}
        </footer>
      </section>
      <HighRiskApprovalDialog
        open={approvalPlan !== null}
        title={
          approvalPlan?.direction === "undo"
            ? "确认恢复这些文件的位置？"
            : "确认按预览整理文件？"
        }
        description={
          result?.finalizationPending && canRetry
            ? "重新批准整份计划以补齐任务或审计记录；列表查找和筛选不改变审批范围，已提交的文件不会再次移动。"
            : `批准整份计划中可执行的 ${approvalPlan?.summary.ready ?? 0} 个文件，不限于当前查找或筛选显示的项目；待确认和冲突项不会被强行移动。执行前会再次检查文件与目录权限。`
        }
        targetLabel={path || "NAS 根目录"}
        confirmLabel={
          approvalPlan?.direction === "undo" ? "执行撤销" : "开始整理"
        }
        onCancel={() => setApprovalPlan(null)}
        onConfirm={confirm}
      />
    </div>
  );
}
