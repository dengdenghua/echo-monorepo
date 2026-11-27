import type { FileBadgeKind } from "@/core/workspace/desktop-tabs";

import type { Locale } from "../locale";

export interface DesktopDockCopy {
  customizeTitle: string;
  openTabsGroup: string;
  clearOpenTabs: string;
  pinnedAppsGroup: string;
  workbenchAppsGroup: string;
  savedWebGroup: string;
  addTabLabel: string;
  addDialogTitle: string;
  addDialogDescription: string;
  openWebTab: string;
  openFileTab: string;
  closeTab: (title: string) => string;
  pinTab: string;
  unpinTab: string;
  webUrlLabel: string;
  webUrlPlaceholder: string;
  webTitleLabel: string;
  webTitlePlaceholder: string;
  saveToWorkbench: string;
  openNow: string;
  invalidUrl: string;
  filePathLabel: string;
  filePathPlaceholder: string;
  fileTitleLabel: string;
  fileTitlePlaceholder: string;
  browseKnowledge: string;
  invalidPath: string;
  openInDockTab: string;
  closeOtherTabs: string;
  quoteFileInChat: string;
  workspaceFilesHeading: string;
  workspaceFilesLoading: string;
  workspaceFilesEmpty: string;
  fileViewer: {
    title: string;
    refresh: string;
    quoteInChat: string;
    openInSystem: string;
    closeTab: string;
    retry: string;
    previewMode: string;
    sourceMode: string;
    copyContent: string;
    copiedContent: string;
    copyFailed: string;
    loading: string;
    renderingOffice: string;
    binaryTitle: string;
    binaryBody: string;
    notFoundTitle: string;
    notFoundBody: string;
    forbiddenTitle: string;
    forbiddenBody: string;
    tooLargeTitle: string;
    tooLargeBody: string;
    errorTitle: string;
    errorBody: string;
    missingPath: string;
    openDesktopOnly: string;
    typeLabels: Record<FileBadgeKind, string>;
  };
}

const zhCN: DesktopDockCopy = {
  customizeTitle: "自定义加载区",
  openTabsGroup: "已打开的标签",
  clearOpenTabs: "清空标签",
  pinnedAppsGroup: "快捷固定到加载区",
  workbenchAppsGroup: "工作台应用",
  savedWebGroup: "已保存网页",
  addTabLabel: "打开网页或文件标签",
  addDialogTitle: "打开到左侧加载区",
  addDialogDescription: "像钉钉一样，在左侧快速打开和切换文件与网页标签。",
  openWebTab: "网页标签",
  openFileTab: "文件标签",
  closeTab: (title) => `关闭标签 ${title}`,
  pinTab: "固定到加载区",
  unpinTab: "取消固定",
  webUrlLabel: "网页地址",
  webUrlPlaceholder: "例如 https://linear.app 或 github.com",
  webTitleLabel: "显示名称（可选）",
  webTitlePlaceholder: "留空则自动使用域名",
  saveToWorkbench: "同时保存到工作台「自建网页」",
  openNow: "打开标签",
  invalidUrl: "请输入有效的 http/https 网址",
  filePathLabel: "文件路径",
  filePathPlaceholder: "输入工作区或本机路径，例如 docs/方案.docx 或 README.md",
  fileTitleLabel: "显示名称（可选）",
  fileTitlePlaceholder: "留空则自动使用文件名",
  browseKnowledge: "去知识库选择文件",
  invalidPath: "请输入有效文件路径",
  openInDockTab: "在左侧标签打开",
  closeOtherTabs: "关闭其他标签",
  quoteFileInChat: "引用到对话",
  workspaceFilesHeading: "快速选择工作区文件",
  workspaceFilesLoading: "正在扫描工作区文件…",
  workspaceFilesEmpty: "没有匹配的工作区文件，可直接输入路径或去知识库选择",
  fileViewer: {
    title: "文件查看",
    refresh: "刷新",
    quoteInChat: "引用到对话",
    openInSystem: "系统打开",
    closeTab: "关闭标签",
    retry: "重试",
    previewMode: "预览",
    sourceMode: "源码",
    copyContent: "复制",
    copiedContent: "已复制内容",
    copyFailed: "复制失败",
    loading: "正在读取文件内容…",
    renderingOffice: "正在生成文档在线预览…",
    binaryTitle: "暂不支持在线预览",
    binaryBody:
      "该格式暂不支持在线预览，可直接引用到对话让助手解读，或在桌面端用默认应用打开。",
    notFoundTitle: "找不到该文件",
    notFoundBody:
      "路径对应的文件不存在、已被移动，或只是演示示例标签；可在知识库重新选择文件或关闭此标签。",
    forbiddenTitle: "无权访问该文件",
    forbiddenBody:
      "该文件路径不在当前允许访问的工作区或知识库根目录内，请将文件放入工作区或从知识库打开。",
    tooLargeTitle: "文件超出预览限制",
    tooLargeBody:
      "该文件体积超过在线预览上限（24 MB），请在桌面端用系统程序打开或缩小后重试。",
    errorTitle: "暂时无法读取该文件",
    errorBody:
      "读取文件内容时发生异常，请点击重试，或在桌面端用默认应用打开。",
    missingPath: "未指定要查看的文件路径",
    openDesktopOnly: "请在 ECHO AI 桌面端用系统程序打开本机文件",
    typeLabels: {
      pdf: "PDF 文档",
      word: "Word 文档",
      excel: "表格文件",
      ppt: "演示文稿",
      text: "文本文档",
      code: "代码文件",
      image: "图片",
      video: "视频",
      generic: "文件",
    },
  },
};

const enUS: DesktopDockCopy = {
  customizeTitle: "Custom Dock",
  openTabsGroup: "Open Tabs",
  clearOpenTabs: "Clear tabs",
  pinnedAppsGroup: "Pin to Custom Dock",
  workbenchAppsGroup: "Workbench Apps",
  savedWebGroup: "Saved Websites",
  addTabLabel: "Open webpage or file tab",
  addDialogTitle: "Open in Left Dock",
  addDialogDescription:
    "Pin and switch between documents and web tabs directly from the left rail.",
  openWebTab: "Webpage Tab",
  openFileTab: "File Tab",
  closeTab: (title) => `Close tab ${title}`,
  pinTab: "Pin",
  unpinTab: "Unpin",
  webUrlLabel: "Website URL",
  webUrlPlaceholder: "e.g., https://linear.app or github.com",
  webTitleLabel: "Display name (optional)",
  webTitlePlaceholder: "Uses hostname if empty",
  saveToWorkbench: "Also save to Workbench Websites",
  openNow: "Open Tab",
  invalidUrl: "Enter a valid http or https URL",
  filePathLabel: "File path",
  filePathPlaceholder: "Enter a local or workspace path, e.g. README.md",
  fileTitleLabel: "Display name (optional)",
  fileTitlePlaceholder: "Uses file name if empty",
  browseKnowledge: "Browse in Knowledge",
  invalidPath: "Enter a valid file path",
  openInDockTab: "Open in Left Dock",
  closeOtherTabs: "Close other tabs",
  quoteFileInChat: "Reference in Chat",
  workspaceFilesHeading: "Quick-pick workspace files",
  workspaceFilesLoading: "Scanning workspace files…",
  workspaceFilesEmpty:
    "No matching workspace files. Enter a path or browse Knowledge.",
  fileViewer: {
    title: "File Viewer",
    refresh: "Refresh",
    quoteInChat: "Reference in Chat",
    openInSystem: "Open in App",
    closeTab: "Close Tab",
    retry: "Retry",
    previewMode: "Preview",
    sourceMode: "Source",
    copyContent: "Copy",
    copiedContent: "Copied to clipboard",
    copyFailed: "Copy failed",
    loading: "Loading file contents…",
    renderingOffice: "Generating inline document preview…",
    binaryTitle: "Preview Unavailable",
    binaryBody:
      "Inline preview is not available for this format. Reference it in chat for analysis or open with your desktop app.",
    notFoundTitle: "File Not Found",
    notFoundBody:
      "The file does not exist at this path or may have been moved. Choose a file from Knowledge or close this tab.",
    forbiddenTitle: "Access Restricted",
    forbiddenBody:
      "This path is outside allowed workspace and Knowledge roots. Move the file into a permitted directory or open from Knowledge.",
    tooLargeTitle: "File Too Large to Preview",
    tooLargeBody:
      "This file exceeds the 24 MB inline preview limit. Open it locally with your desktop app instead.",
    errorTitle: "Unable to read this file",
    errorBody:
      "Failed to load the file preview. Try again or open the file in your desktop app.",
    missingPath: "No file path specified",
    openDesktopOnly: "Open local files with system apps in ECHO AI Desktop",
    typeLabels: {
      pdf: "PDF Document",
      word: "Word Document",
      excel: "Spreadsheet",
      ppt: "Presentation",
      text: "Text Document",
      code: "Source File",
      image: "Image",
      video: "Video",
      generic: "File",
    },
  },
};

const jaJP: DesktopDockCopy = {
  ...enUS,
  customizeTitle: "カスタムドック",
  openTabsGroup: "開いているタブ",
  clearOpenTabs: "タブをクリア",
  pinnedAppsGroup: "ドックに固定",
  workbenchAppsGroup: "ワークベンチアプリ",
  savedWebGroup: "保存済みWebサイト",
  addTabLabel: "Webページやファイルタブを開く",
  addDialogTitle: "左ドックで開く",
  addDialogDescription:
    "ファイルやWebページのタブを左サイドバーから素早く切り替えられます。",
  openWebTab: "Webタブ",
  openFileTab: "ファイルタブ",
  closeTab: (title) => `${title} タブを閉じる`,
  pinTab: "固定",
  unpinTab: "固定解除",
  openNow: "タブを開く",
  browseKnowledge: "ナレッジから選択",
  openInDockTab: "左ドックで開く",
  closeOtherTabs: "他のタブを閉じる",
  quoteFileInChat: "チャットで引用",
  workspaceFilesHeading: "ワークスペースファイルを素早く選択",
  workspaceFilesLoading: "ワークスペースファイルをスキャン中…",
  workspaceFilesEmpty:
    "一致するワークスペースファイルがありません。パスを入力するかナレッジから選択してください。",
  fileViewer: {
    ...enUS.fileViewer,
    title: "ファイルビューアー",
    refresh: "更新",
    quoteInChat: "チャットで引用",
    openInSystem: "アプリで開く",
    closeTab: "タブを閉じる",
    retry: "再試行",
    previewMode: "プレビュー",
    sourceMode: "ソース",
    copyContent: "コピー",
    copiedContent: "コピーしました",
    copyFailed: "コピーに失敗しました",
    loading: "ファイルを読み込み中…",
    renderingOffice: "ドキュメントのプレビューを生成中…",
    binaryTitle: "オンラインプレビュー非対応",
    binaryBody:
      "この形式はオンラインプレビューに対応していません。チャットで引用するか、デスクトップアプリで開いてください。",
    notFoundTitle: "ファイルが見つかりません",
    notFoundBody:
      "指定されたファイルは存在しないか移動された可能性があります。ナレッジから選択するか、このタブを閉じてください。",
    forbiddenTitle: "アクセスが制限されています",
    forbiddenBody:
      "このパスは許可されたワークスペースおよびナレッジの範囲外です。",
    tooLargeTitle: "ファイルサイズが上限を超えています",
    tooLargeBody:
      "24 MB を超えるファイルはオンラインプレビューできません。デスクトップアプリで開いてください。",
    errorTitle: "ファイルを読み込めませんでした",
    errorBody:
      "プレビューの読み込みに失敗しました。再試行するか、デスクトップアプリで開いてください。",
    missingPath: "ファイルパスが指定されていません",
    openDesktopOnly: "ローカルファイルは ECHO AI デスクトップ版で開いてください",
  },
};

const koKR: DesktopDockCopy = {
  ...enUS,
  customizeTitle: "사용자 지정 도크",
  openTabsGroup: "열린 탭",
  clearOpenTabs: "탭 비우기",
  pinnedAppsGroup: "도크에 고정",
  workbenchAppsGroup: "워크벤치 앱",
  savedWebGroup: "저장된 웹페이지",
  addTabLabel: "웹페이지 또는 파일 탭 열기",
  addDialogTitle: "왼쪽 도크에서 열기",
  addDialogDescription:
    "문서와 웹페이지 탭을 왼쪽 레일에서 바로 전환할 수 있습니다.",
  openWebTab: "웹 탭",
  openFileTab: "파일 탭",
  closeTab: (title) => `${title} 탭 닫기`,
  pinTab: "고정",
  unpinTab: "고정 해제",
  openNow: "탭 열기",
  browseKnowledge: "지식 베이스에서 찾기",
  openInDockTab: "왼쪽 도크에서 열기",
  closeOtherTabs: "다른 탭 닫기",
  quoteFileInChat: "대화에서 인용",
  workspaceFilesHeading: "워크스페이스 파일 빠른 선택",
  workspaceFilesLoading: "워크스페이스 파일 검색 중…",
  workspaceFilesEmpty:
    "일치하는 파일이 없습니다. 경로를 입력하거나 지식 베이스에서 선택하세요.",
  fileViewer: {
    ...enUS.fileViewer,
    title: "파일 뷰어",
    refresh: "새로고침",
    quoteInChat: "대화에서 인용",
    openInSystem: "앱에서 열기",
    closeTab: "탭 닫기",
    retry: "다시 시도",
    previewMode: "미리보기",
    sourceMode: "소스",
    copyContent: "복사",
    copiedContent: "클립보드에 복사되었습니다",
    copyFailed: "복사에 실패했습니다",
    loading: "파일 내용을 불러오는 중…",
    renderingOffice: "문서 미리보기를 생성하는 중…",
    binaryTitle: "온라인 미리보기 미지원",
    binaryBody:
      "이 형식은 온라인 미리보기를 지원하지 않습니다. 대화에 인용하거나 데스크톱 앱으로 여세요.",
    notFoundTitle: "파일을 찾을 수 없습니다",
    notFoundBody:
      "해당 경로에 파일이 없거나 이동되었습니다. 지식 베이스에서 다시 선택하거나 이 탭을 닫으세요.",
    forbiddenTitle: "접근이 제한되었습니다",
    forbiddenBody:
      "허용된 워크스페이스 및 지식 베이스 경로 밖의 파일입니다.",
    tooLargeTitle: "미리보기 크기 제한 초과",
    tooLargeBody:
      "24 MB를 초과하는 파일은 온라인 미리보기를 지원하지 않습니다. 데스크톱 앱에서 여세요.",
    errorTitle: "파일을 읽을 수 없습니다",
    errorBody:
      "미리보기를 불러오지 못했습니다. 다시 시도하거나 데스크톱 앱에서 여세요.",
    missingPath: "파일 경로가 지정되지 않았습니다",
    openDesktopOnly: "로컬 파일은 ECHO AI 데스크톱 앱에서 열 수 있습니다",
  },
};

const COPY_BY_LOCALE: Record<Locale, DesktopDockCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function desktopDockCopy(locale: Locale): DesktopDockCopy {
  return COPY_BY_LOCALE[locale] ?? enUS;
}
