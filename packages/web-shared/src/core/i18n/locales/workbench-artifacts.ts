/**
 * Copy for the workbench's artifacts tab
 * (agent-workbench-panel/artifact-inline-preview.tsx).
 */

export interface WorkbenchArtifactsCopy {
  /** Badge on files produced in the current turn. */
  currentTurn: string;
  previewUnsupported: string;
  /** Above a code/text preview cut to its first 200 KB. */
  previewTruncated: string;
  previewModeVisual: string;
  previewModeSource: string;
  zoomIn: string;
  zoomOut: string;
  zoomReset: string;
  openInNewTab: string;
  downloadToOpenHint: string;
  archiveFileCount: (count: number) => string;
  archiveEmpty: string;
  archiveTooLarge: string;
  archiveParseFailed: string;
}

const zhCN: WorkbenchArtifactsCopy = {
  currentTurn: "本轮",
  previewUnsupported: "此文件类型暂不支持预览",
  previewTruncated: "文件较大，仅显示前 200 KB，完整内容请下载。",
  previewModeVisual: "预览",
  previewModeSource: "源码",
  zoomIn: "放大",
  zoomOut: "缩小",
  zoomReset: "适应窗口",
  openInNewTab: "新窗口打开",
  downloadToOpenHint: "可下载后使用本地应用打开",
  archiveFileCount: (count) => `共 ${count} 个条目`,
  archiveEmpty: "压缩包为空",
  archiveTooLarge: "压缩包超过 64 MB，暂不在线解析目录，请直接下载查看。",
  archiveParseFailed: "无法在线解析此压缩包目录结构，请下载查看。",
};

const enUS: WorkbenchArtifactsCopy = {
  currentTurn: "This turn",
  previewUnsupported: "Preview isn't available for this file type yet",
  previewTruncated:
    "Large file: showing the first 200 KB. Download it for the full content.",
  previewModeVisual: "Preview",
  previewModeSource: "Source",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Fit to view",
  openInNewTab: "Open in new tab",
  downloadToOpenHint: "Download to open with a local app",
  archiveFileCount: (count) => `${count} ${count === 1 ? "entry" : "entries"}`,
  archiveEmpty: "Archive is empty",
  archiveTooLarge: "Archive exceeds 64 MB; download to inspect its contents.",
  archiveParseFailed:
    "Could not parse archive directory online; download to inspect.",
};

const jaJP: WorkbenchArtifactsCopy = {
  currentTurn: "今回",
  previewUnsupported: "このファイル形式はまだプレビューできません",
  previewTruncated:
    "大きなファイルのため先頭 200 KB のみ表示しています。全体はダウンロードしてください。",
  previewModeVisual: "プレビュー",
  previewModeSource: "ソース",
  zoomIn: "拡大",
  zoomOut: "縮小",
  zoomReset: "ウィンドウに合わせる",
  openInNewTab: "新しいタブで開く",
  downloadToOpenHint: "ダウンロードしてローカルアプリで開けます",
  archiveFileCount: (count) => `${count} 件`,
  archiveEmpty: "アーカイブは空です",
  archiveTooLarge:
    "アーカイブが 64 MB を超えているため、ダウンロードして確認してください。",
  archiveParseFailed:
    "アーカイブ一覧を解析できませんでした。ダウンロードして確認してください。",
};

const koKR: WorkbenchArtifactsCopy = {
  currentTurn: "이번 턴",
  previewUnsupported: "이 파일 형식은 아직 미리 볼 수 없습니다",
  previewTruncated:
    "파일이 커서 처음 200KB만 표시합니다. 전체 내용은 다운로드하세요.",
  previewModeVisual: "미리보기",
  previewModeSource: "소스",
  zoomIn: "확대",
  zoomOut: "축소",
  zoomReset: "창에 맞춤",
  openInNewTab: "새 탭에서 열기",
  downloadToOpenHint: "다운로드하여 로컬 앱으로 열 수 있습니다",
  archiveFileCount: (count) => `총 ${count}개 항목`,
  archiveEmpty: "압축 파일이 비어 있습니다",
  archiveTooLarge:
    "압축 파일이 64MB를 초과하여 온라인 목록을 표시할 수 없습니다. 다운로드해 주세요.",
  archiveParseFailed:
    "압축 파일 목록을 해석할 수 없습니다. 다운로드하여 확인해 주세요.",
};

export function workbenchArtifactsCopy(locale: string): WorkbenchArtifactsCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
