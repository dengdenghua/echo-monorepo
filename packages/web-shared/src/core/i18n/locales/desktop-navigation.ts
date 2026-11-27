import { normalizeLocale, type Locale } from "../locale";

const en = {
  apps: "Applications",
  chats: "Chats",
  workbench: "Workbench",
  knowledge: "Knowledge",
  activity: "Activity",
  coreGroup: "Core",
  toolsGroup: "System",
  more: "More apps",
  edit: "Edit",
  done: "Done",
  close: "Close",
  search: "Search or jump to…",
  browser: "Browser",
  files: "Files",
  devices: "Devices & remote",
  organizations: "Organization",
  settings: "Settings",
  add: "Add custom website",
  manage: "Manage apps",
  web: "Websites",
  pin: "Pin",
  unpin: "Unpin",
  pinHint: "Pin your favorite apps. Scroll the navigation bar to see more.",
  navigation: "Projects and chats",
  saved: "Pinned apps are saved on this device.",
};

type DesktopNavCopy = typeof en;

const zh: DesktopNavCopy = {
  apps: "应用导航",
  chats: "对话",
  workbench: "工作台",
  knowledge: "知识库",
  activity: "任务与运行记录",
  coreGroup: "常用入口",
  toolsGroup: "系统工具",
  more: "更多应用",
  edit: "编辑",
  done: "完成",
  close: "关闭",
  search: "搜索或跳转…",
  browser: "浏览器",
  files: "文件",
  devices: "设备与远控",
  organizations: "组织",
  settings: "设置",
  add: "自定义添加",
  manage: "管理应用",
  web: "自定义网页",
  pin: "固定",
  unpin: "取消固定",
  pinHint: "固定常用应用；超出高度时可滚动，不限制为 8 个。",
  navigation: "项目与对话",
  saved: "常用应用已保存在当前设备。",
};

const ja: DesktopNavCopy = {
  ...en,
  apps: "アプリ",
  chats: "チャット",
  workbench: "ワークベンチ",
  knowledge: "ナレッジ",
  activity: "アクティビティ",
  coreGroup: "コア",
  toolsGroup: "システム",
  more: "その他のアプリ",
  edit: "編集",
  done: "完了",
  close: "閉じる",
  search: "検索・移動…",
  browser: "ブラウザー",
  files: "ファイル",
  devices: "デバイス・リモート",
  organizations: "組織",
  settings: "設定",
  add: "ウェブサイトを追加",
  manage: "アプリを管理",
  web: "ウェブサイト",
  pin: "固定",
  unpin: "固定を解除",
  navigation: "プロジェクトとチャット",
};

const ko: DesktopNavCopy = {
  ...en,
  chats: "대화",
  workbench: "워크벤치",
  knowledge: "지식 베이스",
  activity: "작업 및 실행 기록",
  coreGroup: "핵심",
  toolsGroup: "시스템",
};

const copies: Record<Locale, DesktopNavCopy> = {
  "en-US": en,
  "zh-CN": zh,
  "ja-JP": ja,
  "ko-KR": ko,
};

export function desktopCopy(locale: string): DesktopNavCopy {
  return copies[normalizeLocale(locale)];
}
