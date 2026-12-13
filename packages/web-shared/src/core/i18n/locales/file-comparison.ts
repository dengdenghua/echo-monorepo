const zh = {
  title: "核对文件",
  threadTitle: "文件核对",
  history: "查看核对记录与审批",
  hint: "选择两份会话附件，或上传 JSON 文件，每份不超过 1 MiB。两份文件需有同名的顶层数字字段。",
  upload: "上传 JSON",
  left: "第一份 · 被减数",
  right: "第二份 · 减数",
  choose: "选择附件",
  swap: "交换顺序",
  field: "共同字段名",
  create: "提交核对",
  difference: "差额（第一份减第二份）",
  fingerprint: "审批指纹",
  pending: "待审批",
  approved: "已批准",
  rejected: "已拒绝",
  approve: "批准并生成报告",
  reject: "拒绝",
  download: "下载 Markdown",
  refresh: "刷新",
  checking: "处理中…",
  invalid: "每次请选择一至两份 JSON 文件，每份不超过 1 MiB。",
  loadError: "无法读取本会话的附件或记录，请刷新重试。",
  historyOnly:
    "附件暂时不可用。仍可查看记录和下载已批准的报告。请刷新后再上传或审批。",
  uploadError: "上传失败，请检查文件并重试。",
  unconfirmed: "未收到核对结果。可直接重试，或刷新查看是否已保存。",
  createError: "无法核对。请检查两份文件是否有效，且指定字段均为顶层数字。",
  decisionError: "无法确认审批结果。请刷新后核对当前状态。",
  downloadError: "无法验证或下载报告，请刷新后重试。",
  conflict: "原文件或审批版本已变更。请刷新记录，重新核对后再操作。",
};

type Copy = typeof zh;

const en: Copy = {
  title: "Compare files",
  threadTitle: "File comparison",
  history: "View comparisons and decisions",
  hint: "Choose two attachments from this chat or upload JSON files up to 1 MiB each. Both must contain the same top-level numeric field.",
  upload: "Upload JSON",
  left: "First file",
  right: "Subtract this file",
  choose: "Select attachment",
  swap: "Swap files",
  field: "Shared field name",
  create: "Compare",
  difference: "Difference (first minus second)",
  fingerprint: "Approval fingerprint",
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
  approve: "Approve and generate report",
  reject: "Reject",
  download: "Download Markdown",
  refresh: "Refresh",
  checking: "Working…",
  invalid: "Select one or two JSON files up to 1 MiB each.",
  loadError: "Could not load attachments or comparisons. Refresh to try again.",
  historyOnly:
    "Attachments are temporarily unavailable. You can view history and download approved reports. Refresh before uploading or reviewing files.",
  uploadError: "Upload failed. Check the files and try again.",
  unconfirmed:
    "Comparison not confirmed. Retry or refresh to check whether it was saved.",
  createError:
    "Could not compare. Check that both files are valid and the field is a top-level number in each.",
  decisionError:
    "Could not confirm the decision. Refresh to check the current status.",
  downloadError:
    "Could not verify or download the report. Refresh and try again.",
  conflict:
    "The source files or review version changed. Refresh and review again.",
};

const ja: Copy = {
  title: "ファイルを照合",
  threadTitle: "ファイル照合",
  history: "照合履歴と承認状況を確認",
  hint: "この会話の添付ファイルを2件選ぶか、各1 MiB以下のJSONをアップロードします。両方の最上位に同名の数値フィールドが必要です。",
  upload: "JSONを追加",
  left: "1件目のファイル",
  right: "2件目のファイル（引く値）",
  choose: "添付ファイルを選択",
  swap: "順序を入れ替え",
  field: "共通のフィールド名",
  create: "照合する",
  difference: "差（1件目から2件目を引いた値）",
  fingerprint: "承認対象のフィンガープリント",
  pending: "承認待ち",
  approved: "承認済み",
  rejected: "却下済み",
  approve: "承認してレポートを作成",
  reject: "却下",
  download: "Markdownをダウンロード",
  refresh: "更新",
  checking: "処理中…",
  invalid: "各1 MiB以下のJSONを1件または2件選択してください。",
  loadError: "添付ファイルまたは照合履歴を読み込めません。更新してください。",
  historyOnly:
    "添付ファイルを一時的に利用できません。履歴の閲覧と承認済みレポートのダウンロードは可能です。アップロードや承認の前に更新してください。",
  uploadError: "アップロードできません。ファイルを確認して再試行してください。",
  unconfirmed:
    "照合結果を受信できませんでした。再試行するか、更新して保存状況を確認してください。",
  createError:
    "照合できません。両方のファイルの形式と最上位の数値フィールドを確認してください。",
  decisionError:
    "承認結果を確認できません。更新して現在の状態を確認してください。",
  downloadError:
    "レポートを検証または取得できません。更新して再試行してください。",
  conflict:
    "元ファイルまたは承認対象の版が変わりました。更新して再確認してください。",
};

const ko: Copy = {
  title: "파일 비교",
  threadTitle: "파일 비교",
  history: "비교 기록 및 승인 내역 보기",
  hint: "이 대화의 첨부 파일 두 개를 선택하거나 각각 1 MiB 이하인 JSON 파일을 업로드하세요. 두 파일의 최상위에 이름이 같은 숫자 필드가 있어야 합니다.",
  upload: "JSON 업로드",
  left: "첫 번째 파일",
  right: "두 번째 파일 (뺄 값)",
  choose: "첨부 파일 선택",
  swap: "순서 바꾸기",
  field: "공통 필드 이름",
  create: "비교하기",
  difference: "차이 (첫 번째 값에서 두 번째 값을 뺀 결과)",
  fingerprint: "승인 대상 지문",
  pending: "승인 대기",
  approved: "승인됨",
  rejected: "거부됨",
  approve: "승인 후 보고서 생성",
  reject: "거부",
  download: "Markdown 다운로드",
  refresh: "새로 고침",
  checking: "처리 중…",
  invalid: "각각 1 MiB 이하인 JSON 파일을 한 개 또는 두 개 선택하세요.",
  loadError: "첨부 파일 또는 비교 기록을 불러올 수 없습니다. 새로 고침하세요.",
  historyOnly:
    "일시적으로 첨부 파일을 사용할 수 없습니다. 기록을 보고 승인된 보고서를 다운로드할 수 있습니다. 업로드하거나 승인하려면 새로 고침하세요.",
  uploadError: "업로드할 수 없습니다. 파일을 확인하고 다시 시도하세요.",
  unconfirmed:
    "비교 결과를 받지 못했습니다. 다시 시도하거나 새로 고침하여 저장 여부를 확인하세요.",
  createError:
    "비교할 수 없습니다. 파일 형식과 두 파일의 최상위 숫자 필드를 확인하세요.",
  decisionError:
    "승인 결과를 확인할 수 없습니다. 새로 고침하여 상태를 확인하세요.",
  downloadError:
    "보고서를 검증하거나 다운로드할 수 없습니다. 새로 고침 후 다시 시도하세요.",
  conflict:
    "원본 파일이나 승인 대상 버전이 변경되었습니다. 새로 고침 후 다시 확인하세요.",
};

export function fileComparisonCopy(locale: string): Copy {
  if (locale.startsWith("zh")) return zh;
  if (locale.startsWith("ja")) return ja;
  if (locale.startsWith("ko")) return ko;
  return en;
}
