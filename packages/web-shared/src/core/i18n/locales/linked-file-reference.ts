/**
 * Copy for file chips in answers and their read dialog
 * (components/workspace/messages/linked-file-reference.tsx).
 */

export interface LinkedFileReferenceCopy {
  /** Shown when the workspace read failed but the conversation produced a
   * file with the same name. */
  openInArtifacts: string;
}

const zhCN: LinkedFileReferenceCopy = {
  openInArtifacts: "在产物中打开",
};

const enUS: LinkedFileReferenceCopy = {
  openInArtifacts: "Open in Artifacts",
};

const jaJP: LinkedFileReferenceCopy = {
  openInArtifacts: "アーティファクトで開く",
};

const koKR: LinkedFileReferenceCopy = {
  openInArtifacts: "아티팩트에서 열기",
};

export function linkedFileReferenceCopy(
  locale: string,
): LinkedFileReferenceCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}

export interface FileReferencePreviewCopy {
  retry: string;
  downloadHint: string;
  downloadFile: string;
  loading: string;
  showingFirstLines: string;
  commentOnSelection: string;
  referenceFile: string;
  media: {
    dragHint: string;
    pageToReference: string;
    goToPage: string;
    pdfSyncNote: string;
    referenceRegion: string;
    referenceImage: string;
    referencePage: string;
    clearSelection: string;
  };
}

const previewZhCN: FileReferencePreviewCopy = {
  retry: "重新读取",
  downloadHint: "此文件可下载后打开。",
  downloadFile: "下载文件",
  loading: "正在读取",
  showingFirstLines: "显示前 5000 行",
  commentOnSelection: "引用选中内容提修改意见",
  referenceFile: "引用此文件",
  media: {
    dragHint: "在图片上拖动框选，或直接引用整张图片。",
    pageToReference: "引用页码",
    goToPage: "定位",
    pdfSyncNote: "请填写要引用的页码；PDF 阅读器内翻页不会同步此输入框。",
    referenceRegion: "引用选中区域",
    referenceImage: "引用图片",
    referencePage: "引用此页",
    clearSelection: "清除框选",
  },
};

const previewEnUS: FileReferencePreviewCopy = {
  retry: "Retry",
  downloadHint: "Download this file to open it.",
  downloadFile: "Download file",
  loading: "Loading",
  showingFirstLines: "Showing the first 5000 lines",
  commentOnSelection: "Comment on selection",
  referenceFile: "Reference this file",
  media: {
    dragHint: "Drag to select a region, or reference the whole image.",
    pageToReference: "Page to reference",
    goToPage: "Go to page",
    pdfSyncNote:
      "Enter the page to reference; scrolling inside the PDF viewer does not update this field.",
    referenceRegion: "Reference selected region",
    referenceImage: "Reference image",
    referencePage: "Reference page",
    clearSelection: "Clear selection",
  },
};

const previewJaJP: FileReferencePreviewCopy = {
  retry: "再読み込み",
  downloadHint: "このファイルはダウンロードしてから開けます。",
  downloadFile: "ファイルをダウンロード",
  loading: "読み込み中",
  showingFirstLines: "最初の 5000 行を表示中",
  commentOnSelection: "選択箇所に修正コメントを付ける",
  referenceFile: "このファイルを参照",
  media: {
    dragHint: "画像上でドラッグして範囲選択するか、画像全体を参照します。",
    pageToReference: "参照ページ番号",
    goToPage: "移動",
    pdfSyncNote:
      "参照したいページ番号を入力してください。PDF ビューア内のスクロールはこの入力欄に連動しません。",
    referenceRegion: "選択範囲を参照",
    referenceImage: "画像を参照",
    referencePage: "このページを参照",
    clearSelection: "選択を解除",
  },
};

const previewKoKR: FileReferencePreviewCopy = {
  retry: "다시 읽기",
  downloadHint: "이 파일은 다운로드한 뒤 열 수 있습니다.",
  downloadFile: "파일 다운로드",
  loading: "읽는 중",
  showingFirstLines: "처음 5000줄 표시 중",
  commentOnSelection: "선택 영역에 수정 의견 달기",
  referenceFile: "이 파일 참조",
  media: {
    dragHint: "이미지에서 드래그해 영역을 선택하거나 전체 이미지를 참조하세요.",
    pageToReference: "참조 페이지 번호",
    goToPage: "이동",
    pdfSyncNote:
      "참조할 페이지 번호를 입력하세요. PDF 뷰어 내부 스크롤은 이 입력란과 동기화되지 않습니다.",
    referenceRegion: "선택 영역 참조",
    referenceImage: "이미지 참조",
    referencePage: "이 페이지 참조",
    clearSelection: "선택 해제",
  },
};

export function fileReferencePreviewCopy(
  localeOrZh?: string | boolean,
): FileReferencePreviewCopy {
  if (typeof localeOrZh === "boolean") {
    return localeOrZh ? previewZhCN : previewEnUS;
  }
  const locale = localeOrZh ?? "en-US";
  if (locale.startsWith("zh")) return previewZhCN;
  if (locale.startsWith("ja")) return previewJaJP;
  if (locale.startsWith("ko")) return previewKoKR;
  return previewEnUS;
}
