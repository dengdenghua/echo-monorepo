import type { Locale } from "../locale";

export interface BrowserChromeCopy {
  tabMenu: {
    reloadTab: string;
    duplicateTab: string;
    pinToLeftDock: string;
    pinnedToLeftDockToast: (title: string) => string;
    closeOtherTabs: string;
    closeTabsToRight: string;
  };
  webApp: {
    defaultTitle: string;
    invalidTitle: string;
    invalidDesc: string;
    back: string;
    forward: string;
    reload: string;
    addressPlaceholder: string;
    openInAiBrowser: string;
    quoteInChat: string;
    openExternally: string;
    quotePrompt: (title: string, url: string) => string;
  };
  backendPreview: {
    relayStatusTitle: string;
    relayConnected: string;
    relayDisconnected: string;
    fallbackTitle: string;
    fallbackDesc: string;
    retryConnect: string;
    openExternalBrowser: string;
    connectExtension: string;
  };
  sidePanelClose: string;
  aiSessionActive: string;
}

const zhCN: BrowserChromeCopy = {
  tabMenu: {
    reloadTab: "重新加载",
    duplicateTab: "复制标签页",
    pinToLeftDock: "固定到左侧加载区",
    pinnedToLeftDockToast: (title) => `已将「${title}」固定到左侧加载区`,
    closeOtherTabs: "关闭其他标签页",
    closeTabsToRight: "关闭右侧标签页",
  },
  webApp: {
    defaultTitle: "网页应用",
    invalidTitle: "无法打开网页应用",
    invalidDesc: "当前地址无效或不是安全的网页地址。",
    back: "后退",
    forward: "前进",
    reload: "刷新网页",
    addressPlaceholder: "输入网址并按 Enter 访问",
    openInAiBrowser: "在 AI 浏览器中打开",
    quoteInChat: "引用到对话",
    openExternally: "在新窗口打开",
    quotePrompt: (title, url) => `请结合这个网页继续处理：「${title}」 ${url}`,
  },
  backendPreview: {
    relayStatusTitle: "外部浏览器插件",
    relayConnected: "外部 Chrome 插件已连接",
    relayDisconnected: "连接外部 Chrome 插件或管理浏览器目录",
    fallbackTitle: "兼容预览模式暂未获取到真实网页画面",
    fallbackDesc:
      "当前环境通过兼容后端代理访问网页，可重试连接本机浏览器、直接外部打开，或接入 Chrome 扩展插件同步控制。",
    retryConnect: "重试连接",
    openExternalBrowser: "外部浏览器打开",
    connectExtension: "连接外部浏览器插件",
  },
  sidePanelClose: "收起标签工作区",
  aiSessionActive: "浏览器 AI 会话进行中",
};

const enUS: BrowserChromeCopy = {
  tabMenu: {
    reloadTab: "Reload",
    duplicateTab: "Duplicate tab",
    pinToLeftDock: "Pin to left dock",
    pinnedToLeftDockToast: (title) => `Pinned "${title}" to the left dock`,
    closeOtherTabs: "Close other tabs",
    closeTabsToRight: "Close tabs to the right",
  },
  webApp: {
    defaultTitle: "Web App",
    invalidTitle: "Unable to open web app",
    invalidDesc: "This URL is invalid or uses an unsupported scheme.",
    back: "Back",
    forward: "Forward",
    reload: "Reload page",
    addressPlaceholder: "Enter URL and press Enter",
    openInAiBrowser: "Open in AI Browser",
    quoteInChat: "Reference in chat",
    openExternally: "Open in new window",
    quotePrompt: (title, url) => `Please continue working with this page: "${title}" ${url}`,
  },
  backendPreview: {
    relayStatusTitle: "External Browser Extension",
    relayConnected: "External Chrome extension connected",
    relayDisconnected: "Connect external Chrome extension or open folder",
    fallbackTitle: "Live page capture unavailable in compatibility mode",
    fallbackDesc:
      "This session is running in compatibility fallback mode. Retry connecting the local browser, open externally, or link the Chrome extension.",
    retryConnect: "Retry connection",
    openExternalBrowser: "Open externally",
    connectExtension: "Connect browser extension",
  },
  sidePanelClose: "Close tab workspace",
  aiSessionActive: "Active AI assistant session",
};

const jaJP: BrowserChromeCopy = {
  tabMenu: {
    reloadTab: "再読み込み",
    duplicateTab: "タブを複製",
    pinToLeftDock: "左ドックに固定",
    pinnedToLeftDockToast: (title) => `「${title}」を左ドックに固定しました`,
    closeOtherTabs: "他のタブを閉じる",
    closeTabsToRight: "右側のタブを閉じる",
  },
  webApp: {
    defaultTitle: "Web アプリ",
    invalidTitle: "Web アプリを開けません",
    invalidDesc: "URL が無効か、安全なアドレスではありません。",
    back: "戻る",
    forward: "進む",
    reload: "ページを更新",
    addressPlaceholder: "URL を入力して Enter で移動",
    openInAiBrowser: "AI ブラウザで開く",
    quoteInChat: "チャットで参照",
    openExternally: "新しいウィンドウで開く",
    quotePrompt: (title, url) => `このページを参照して作業を続けてください：「${title}」 ${url}`,
  },
  backendPreview: {
    relayStatusTitle: "外部ブラウザ拡張機能",
    relayConnected: "外部 Chrome 拡張機能が接続されました",
    relayDisconnected: "外部 Chrome 拡張機能を接続またはフォルダを開く",
    fallbackTitle: "互換モードでは実ページの画面を取得できませんでした",
    fallbackDesc:
      "現在互換バックエンドで動作しています。再接続を試すか、外部ブラウザで開くか、Chrome 拡張機能を接続してください。",
    retryConnect: "再接続",
    openExternalBrowser: "外部ブラウザで開く",
    connectExtension: "拡張機能を接続",
  },
  sidePanelClose: "タブワークスペースを閉じる",
  aiSessionActive: "AI アシスタントのセッションが進行中",
};

const koKR: BrowserChromeCopy = {
  tabMenu: {
    reloadTab: "새로고침",
    duplicateTab: "탭 복제",
    pinToLeftDock: "왼쪽 독에 고정",
    pinnedToLeftDockToast: (title) => `"${title}"을(를) 왼쪽 독에 고정했습니다`,
    closeOtherTabs: "다른 탭 닫기",
    closeTabsToRight: "오른쪽 탭 닫기",
  },
  webApp: {
    defaultTitle: "웹 앱",
    invalidTitle: "웹 앱을 열 수 없습니다",
    invalidDesc: "주소가 잘못되었거나 지원하지 않는 형식입니다.",
    back: "뒤로",
    forward: "앞으로",
    reload: "페이지 새로고침",
    addressPlaceholder: "URL을 입력하고 Enter 키를 누르세요",
    openInAiBrowser: "AI 브라우저에서 열기",
    quoteInChat: "대화에 참조",
    openExternally: "새 창에서 열기",
    quotePrompt: (title, url) => `이 페이지를 참조해 작업을 이어가 주세요: "${title}" ${url}`,
  },
  backendPreview: {
    relayStatusTitle: "외부 브라우저 확장 프로그램",
    relayConnected: "외부 Chrome 확장 프로그램이 연결되었습니다",
    relayDisconnected: "외부 Chrome 확장 프로그램 연결 또는 폴더 열기",
    fallbackTitle: "호환 모드에서 실제 웹 화면을 가져올 수 없습니다",
    fallbackDesc:
      "현재 호환 백엔드 프록시로 실행 중입니다. 다시 연결하거나 외부 브라우저로 열거나 Chrome 확장 프로그램을 연결하세요.",
    retryConnect: "다시 연결",
    openExternalBrowser: "외부 브라우저로 열기",
    connectExtension: "확장 프로그램 연결",
  },
  sidePanelClose: "탭 작업 공간 닫기",
  aiSessionActive: "AI 어시스턴트 세션 활성",
};

const COPY_BY_LOCALE: Record<Locale, BrowserChromeCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function browserChromeCopy(locale: Locale): BrowserChromeCopy {
  return COPY_BY_LOCALE[locale] ?? enUS;
}
