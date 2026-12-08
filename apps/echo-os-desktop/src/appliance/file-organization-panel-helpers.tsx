import type { OrganizationEntry, OrganizationResult } from "./file-organization";

export const storageKey = (path: string) =>
  `echo:files:organization:last:${encodeURIComponent(path)}`;

export const buttonClass =
  "rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium disabled:opacity-50";

export const primaryClass =
  "rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50";

export const reasons: Record<string, string> = {
  extraction_timed_out: "文字解析超过时间限制，请检查文件或拆分后重试",
  extraction_resource_limited: "文字解析达到资源限制，保留原件待确认",
  extraction_worker_failed: "文字解析进程未正常完成，保留原件待确认",
  extraction_cancelled: "服务已停止本次解析，请重新预览",
  scan_time_limit: "本次预览已达到时间限制，请缩小目录范围后重新预览",
  scan_cancelled: "服务已停止本次预览，不能执行未完成的计划",
  unsupported_format: "暂不支持此格式",
  extraction_unavailable: "文字提取暂不可用",
  no_text: "未取得可用文字，请提供含文字的文件或先完成文字识别后重试",
  text_truncated: "内容未读取完整，暂不判断日期",
  encoding_uncertain: "文字编码无法确定",
  not_invoice: "未确认这是发票",
  no_invoice_date: "未找到明确的开票日期",
  invalid_invoice_date: "开票日期无效",
  ambiguous_invoice_date: "开票日期含义不明确",
  conflicting_invoice_dates: "发现多个不同的开票日期",
  destination_exists: "目标已有同名文件，未覆盖",
  source_changed: "原文件已变化，请重新预览",
  source_missing: "原文件已不存在，请检查结果中的实际位置",
  already_organized: "已在对应年月目录中，无需移动",
  scan_incomplete: "目录未扫描完整，不能执行此计划",
  permission_denied: "没有所需的文件访问权限",
  recovery_required: "请先检查保留的恢复副本，勿重复移动",
};

export const reasonText = (reason: string | null, fallback: string) =>
  reason ? (reasons[reason] ?? fallback) : fallback;

function evidenceCandidates(raw: unknown) {
  return Array.isArray(raw)
    ? raw
        .slice(0, 8)
        .filter(
          (value): value is Record<string, unknown> =>
            !!value && typeof value === "object",
        )
    : [];
}

export function Evidence({ entry }: { entry: OrganizationEntry }) {
  const groups = [
    {
      label: "查看日期依据",
      rows: evidenceCandidates(entry.evidence?.dateCandidates),
    },
    {
      label: "查看金额依据",
      rows: evidenceCandidates(entry.evidence?.amountCandidates),
    },
  ];
  return (
    <>
      {entry.date && <p>开票日期：{entry.date}</p>}
      {entry.amount && (
        <p>
          金额：{entry.amount} {entry.currency}
        </p>
      )}
      {groups
        .filter((group) => group.rows.length > 0)
        .map((group) => (
          <details key={group.label} className="mt-1">
            <summary className="cursor-pointer">{group.label}</summary>
            {group.rows.map((candidate, index) => (
              <p key={index} className="mt-1 break-words text-muted-foreground">
                {typeof candidate.label === "string" &&
                  candidate.label.slice(0, 40)}
                ：
                {typeof candidate.snippet === "string"
                  ? candidate.snippet.slice(0, 100)
                  : typeof candidate.value === "string"
                    ? candidate.value
                    : "待确认"}
              </p>
            ))}
          </details>
        ))}
    </>
  );
}

export const searchText = (value: string) => value.normalize("NFKC").toLowerCase();

export function matchesSearch(
  entry: Pick<OrganizationEntry, "source" | "target"> &
    Partial<Pick<OrganizationEntry, "date" | "amount" | "currency">>,
  terms: string[],
) {
  const fields = [
    entry.source.split(/[\\/]/).at(-1),
    entry.target?.split(/[\\/]/).at(-1),
    entry.date,
    entry.amount,
    entry.currency,
  ]
    .filter((value): value is string => !!value)
    .map(searchText);
  return terms.every((term) => {
    const numeric = /^\d[\d,.]*$/.test(term);
    return fields.some((value) =>
      (numeric ? value.replaceAll(",", "") : value).includes(
        numeric ? term.replaceAll(",", "") : term,
      ),
    );
  });
}

export function resultTitle(result: OrganizationResult) {
  const counts = result.counts;
  if (result.state === "running") return "正在处理文件";
  if (result.state === "cancelled") return "已停止后续处理";
  if (
    result.finalizationPending &&
    !counts.uncertain &&
    !result.results.some((row) => row.status === "uncertain")
  )
    return "文件已处理，记录尚未完成";
  if (
    result.state === "uncertain" ||
    counts.uncertain ||
    result.results.some((row) => row.status === "uncertain")
  )
    return "部分结果待核实";
  if (
    result.state === "completed" &&
    result.executionComplete &&
    result.auditRecorded !== false &&
    result.taskRecorded !== false &&
    result.receiptRecorded !== false &&
    !counts.conflicts &&
    !counts.failed &&
    !counts.pending &&
    !result.results.some((row) =>
      ["conflict", "failed", "pending"].includes(row.status),
    )
  ) {
    return result.reviewCount > 0
      ? "可确认的文件已处理，其余文件待确认"
      : result.direction === "undo"
        ? "本次撤销已完成"
        : "本次整理已完成";
  }
  return counts.moved || result.results.some((row) => row.committed === true)
    ? "部分文件已处理"
    : "本次操作尚未完成";
}
