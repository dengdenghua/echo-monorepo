/**
 * Localized copy for global chat composer & right workbench UX enhancements.
 */

export interface WorkbenchUxCopy {
  resetWidthHint: string;
  restoreAllTabs: string;
  openPreview: string;
  openTerminal: string;
  openArtifacts: string;
  quickAttachFile: string;
  quickUploadImage: string;
  quickMentionFile: string;
  quickSlashSkill: string;
  expandEditor: string;
  collapseEditor: string;
  sendShortcutHint: string;
  noArtifactsTitle: string;
  noArtifactsHint: string;
}

const zhCN: WorkbenchUxCopy = {
  resetWidthHint: "双击还原默认宽度",
  restoreAllTabs: "恢复全部标签",
  openPreview: "打开预览",
  openTerminal: "打开终端",
  openArtifacts: "查看产物",
  quickAttachFile: "上传文件",
  quickUploadImage: "上传图片",
  quickMentionFile: "引用文件 (@)",
  quickSlashSkill: "调用命令或技能 (/)",
  expandEditor: "展开编辑区",
  collapseEditor: "收起编辑区",
  sendShortcutHint: "Enter 发送 · Shift+Enter 换行",
  noArtifactsTitle: "暂无产物",
  noArtifactsHint: "生成文件后会显示在这里",
};

const enUS: WorkbenchUxCopy = {
  resetWidthHint: "Double-click to reset width",
  restoreAllTabs: "Restore all tabs",
  openPreview: "Open preview",
  openTerminal: "Open terminal",
  openArtifacts: "View artifacts",
  quickAttachFile: "Attach file",
  quickUploadImage: "Upload image",
  quickMentionFile: "Reference file (@)",
  quickSlashSkill: "Run command or skill (/)",
  expandEditor: "Expand editor",
  collapseEditor: "Collapse editor",
  sendShortcutHint: "Enter to send · Shift+Enter for newline",
  noArtifactsTitle: "No artifacts yet",
  noArtifactsHint: "Generated files will appear here",
};

const jaJP: WorkbenchUxCopy = {
  resetWidthHint: "ダブルクリックで幅をリセット",
  restoreAllTabs: "すべてのタブを復元",
  openPreview: "プレビューを開く",
  openTerminal: "ターミナルを開く",
  openArtifacts: "成果物を見る",
  quickAttachFile: "ファイルを添付",
  quickUploadImage: "画像をアップロード",
  quickMentionFile: "ファイルを参照 (@)",
  quickSlashSkill: "コマンド / スキル (/)",
  expandEditor: "エディタを拡大",
  collapseEditor: "エディタを縮小",
  sendShortcutHint: "Enter で送信 · Shift+Enter で改行",
  noArtifactsTitle: "成果物はまだありません",
  noArtifactsHint: "生成されたファイルがここに表示されます",
};

const koKR: WorkbenchUxCopy = {
  resetWidthHint: "더블 클릭하여 기본 너비 복원",
  restoreAllTabs: "모든 탭 복원",
  openPreview: "미리보기 열기",
  openTerminal: "터미널 열기",
  openArtifacts: "산출물 보기",
  quickAttachFile: "파일 첨부",
  quickUploadImage: "이미지 업로드",
  quickMentionFile: "파일 참조 (@)",
  quickSlashSkill: "명령 또는 스킬 (/)",
  expandEditor: "입력창 펼치기",
  collapseEditor: "입력창 접기",
  sendShortcutHint: "Enter 전송 · Shift+Enter 줄바꿈",
  noArtifactsTitle: "산출물이 없습니다",
  noArtifactsHint: "생성된 파일이 여기에 표시됩니다",
};

export function workbenchUxCopy(locale: string): WorkbenchUxCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
