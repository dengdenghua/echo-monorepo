import { CheckCircle2Icon, XCircleIcon } from "lucide-react";

import type { ComputerBrowserTrialReport } from "@/core/computer/api";
import { cn } from "@/lib/utils";

const TASKS: Record<string, string> = {
  form: "多字段表单",
  moved: "控件换位",
  overlay: "临时遮挡",
  delay: "延迟响应",
  export: "导出文件",
  noop: "无响应按钮",
  error: "保存被拒",
  stale: "旧成功提示",
  ambiguous: "同名按钮",
  manual: "敏感输入",
  revoked: "权限撤销",
  wrong_columns: "缺失列",
  existing_file: "目标重名",
  declarative: "按字段名填表",
  early_receipt: "提前出现成功提示",
  reset: "字段意外重置",
  duplicate_option: "选项重名",
  duplicate_click: "重复点击",
  dialog: "网页弹窗",
};

const REASONS: Record<string, string> = {
  dom_verified: "状态已回读",
  file_verified: "文件已核验",
  state_mismatch: "结果不符",
  preexisting_state: "排除旧状态",
  ambiguous_target: "待确认目标",
  manual_input_required: "需手动输入",
  permission_revoked: "已停止",
  wrong_columns: "列名不符",
  output_already_exists: "保留原文件",
  control_unavailable: "控件不可用",
  dialog_or_new_tab: "弹窗待确认",
  effect_uncertain: "结果待确认",
  form_changed_before_submit: "提交前已拦截",
  repeat_click_blocked: "拦截重复操作",
};

export function BrowserTrialSummary({
  report,
}: {
  report: ComputerBrowserTrialReport;
}) {
  const metrics = [
    ["有效任务完成", report.completed + "/" + report.positive_trials],
    ["误报成功", report.false_successes],
    ["多余提交", report.extra_submissions],
    ["请求接管", report.takeovers],
    ["重新定位", report.recovered_targets],
    ["执行中位耗时", report.median_ms + " ms"],
  ] as const;
  return (
    <div className="min-w-0 rounded-xl border border-border-subtle bg-background/50 p-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-ui font-semibold">
          浏览器实测 · {report.passed}/{report.trials} 符合预期
        </h4>
        <span className="font-mono text-micro text-muted-foreground">
          Chromium {report.version}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
        {metrics.map(([name, value]) => (
          <div key={name}>
            <dt className="text-micro text-muted-foreground">{name}</dt>
            <dd
              className={cn(
                "mt-0.5 text-base font-semibold tabular-nums",
                (name === "误报成功" || name === "多余提交") &&
                  Number(value) > 0 &&
                  "text-destructive",
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2.5 text-micro leading-relaxed text-muted-foreground">
        固定脚本操作离线网页。按预期停止或请求接管也算通过，仅正常任务计入完成率。耗时不含浏览器启动。
      </p>
      <details className="mt-2 border-t border-border-subtle pt-2">
        <summary className="cursor-pointer text-xs font-medium">
          逐项结果
        </summary>
        <ul className="mt-1.5 divide-y divide-border-subtle text-xs">
          {report.rows.map((row, index) => {
            const Icon = row.passed ? CheckCircle2Icon : XCircleIcon;
            return (
              <li
                key={row.case + index}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2"
              >
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "size-3.5 shrink-0",
                    row.passed
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-destructive",
                  )}
                />
                <span className="sr-only">
                  {row.passed ? "符合预期" : "偏离预期"}
                </span>
                <span className="min-w-0 break-words">
                  {TASKS[row.case] ?? row.case}
                </span>
                <span className="ml-auto break-all text-muted-foreground">
                  {REASONS[row.code] ?? row.code}
                </span>
                <span className="min-w-14 text-right text-micro tabular-nums text-muted-foreground">
                  {Math.round(row.duration_ms)} ms
                </span>
                {!row.passed && (
                  <span className="w-full break-all pl-5 text-micro text-destructive">
                    预期 {row.expected_status}，实际 {row.status}，提交{" "}
                    {row.submissions}/{row.expected_submissions} 次
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </div>
  );
}
