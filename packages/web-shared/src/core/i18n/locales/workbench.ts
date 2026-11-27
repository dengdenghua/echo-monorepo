import type { Locale } from "../locale";

export type WorkbenchFilter = "all" | "ready" | "business" | "personal" | "web";

export interface WorkbenchStarterTemplate {
  id: string;
  title: string;
  description: string;
  prompt: string;
}

export interface WorkbenchLocalizedApp {
  name: string;
  description: string;
}

export interface WorkbenchCopy {
  title: string;
  subtitle: string;
  navLabel: string;
  overview: string;
  collapseSidebar: string;
  expandSidebar: string;
  backToOverview: string;
  backToChat: string;
  searchPlaceholder: string;
  sidebarSearchPlaceholder: string;
  clearSearch: string;
  summaryLine: (
    readyBusinessCount: number,
    personalCount: number,
    webCount: number,
  ) => string;
  groups: {
    recent: string;
    businessApps: string;
    personalApps: string;
    webApps: string;
    tools: string;
  };
  filters: Record<WorkbenchFilter, string>;
  categories: Record<string, string>;
  localizedApps: Record<string, WorkbenchLocalizedApp>;
  status: {
    builtIn: string;
    installed: string;
    notInstalled: string;
    disabled: string;
    updateAvailable: string;
    needsRepair: string;
    installing: string;
    loading: string;
  };
  actions: {
    open: string;
    view: string;
    install: string;
    createApp: string;
    addWebApp: string;
    manageWebApps: string;
    openInWorkbench: string;
    openInNewTab: string;
    remove: string;
    openHubApps: string;
    openActivity: string;
    refresh: string;
    clearRecent: string;
  };
  dialogs: {
    webTitle: string;
    webDescription: string;
  };
  personalEmpty: {
    title: string;
    description: string;
    templatesHeading: string;
    templates: readonly WorkbenchStarterTemplate[];
  };
  webEmpty: {
    title: string;
    description: string;
    addFirst: string;
  };
  emptySearch: {
    noMatch: (query: string) => string;
    clear: string;
  };
  emptyFilter: {
    noReady: string;
    noItems: string;
    showAll: string;
  };
  stage: {
    loading: string;
    loadError: string;
    retry: string;
    notFoundTitle: string;
    notFoundDescription: string;
    backOverview: string;
    version: (version: string) => string;
  };
  toasts: {
    installed: (name: string) => string;
    installFailed: (detail: string) => string;
  };
  sidebarHints: {
    createFirstApp: string;
    addFirstWeb: string;
    moreInstallable: (count: number) => string;
  };
}

const zhCN: WorkbenchCopy = {
  title: "工作台",
  subtitle: "把项目管理、设计画布、模拟炒股、自建应用和常用网页统一收进一个入口",
  navLabel: "工作台导航",
  overview: "工作台总览",
  collapseSidebar: "收起工作台导航",
  expandSidebar: "展开工作台导航",
  backToOverview: "返回工作台",
  backToChat: "返回对话",
  searchPlaceholder: "搜索业务应用、自建应用或网页…",
  sidebarSearchPlaceholder: "筛选应用与网页…",
  clearSearch: "清空搜索",
  summaryLine: (readyBusinessCount, personalCount, webCount) =>
    `${readyBusinessCount} 个可用业务应用 · ${personalCount} 个自建应用 · ${webCount} 个自建网页`,
  groups: {
    recent: "最近使用",
    businessApps: "业务应用",
    personalApps: "自建应用",
    webApps: "自建网页",
    tools: "快捷入口",
  },
  filters: {
    all: "全部",
    business: "业务应用",
    personal: "自建应用",
    web: "自建网页",
    ready: "可用",
  },
  categories: {
    mail: "沟通协同",
    projects: "项目管理",
    "paper-trading": "量化交易",
    design: "创意设计",
    narrative: "内容创作",
    intelligence: "自动化",
    evolution: "系统治理",
    community: "社区发现",
  },
  localizedApps: {
    mail: { name: "邮箱", description: "统一收件箱、邮件总结与智能写作" },
    projects: { name: "项目管理", description: "里程碑、风险与项目协作" },
    "paper-trading": { name: "模拟炒股", description: "策略验证与模拟交易" },
    design: { name: "设计画布", description: "视觉创作、素材编排与设计工作流" },
    narrative: { name: "叙事工坊", description: "角色、世界观、剧情分支与正典协作" },
    intelligence: { name: "自动化", description: "持续跟踪主题与情报" },
    evolution: { name: "自进化", description: "从真实任务中学习、审批候选改进并安全灰度回滚" },
    community: { name: "广场", description: "大家分享的玩法、技能与应用" },
  },
  status: {
    builtIn: "内置",
    installed: "已安装",
    notInstalled: "未安装",
    disabled: "已停用",
    updateAvailable: "可更新",
    needsRepair: "需修复",
    installing: "安装中…",
    loading: "加载中…",
  },
  actions: {
    open: "打开",
    view: "查看",
    install: "安装",
    createApp: "生成应用",
    addWebApp: "添加网页",
    manageWebApps: "管理网页",
    openInWorkbench: "在工作台打开",
    openInNewTab: "新窗口打开",
    remove: "移除",
    openHubApps: "HUB 应用与扩展",
    openActivity: "任务与运行记录",
    refresh: "刷新",
    clearRecent: "清空记录",
  },
  dialogs: {
    webTitle: "添加或管理自建网页",
    webDescription: "将常用网站、本地看板或内部系统放进工作台内直接打开。",
  },
  personalEmpty: {
    title: "还没有自建应用",
    description: "用一句话让 ECHO AI 为你生成可交互的工具页面，直接放在工作台使用。",
    templatesHeading: "从模板快速生成",
    templates: [
      {
        id: "kanban",
        title: "个人项目看板",
        description: "管理任务状态、优先级、截止日期与里程碑进展",
        prompt: "帮我生成一个“个人项目看板”个人应用，支持任务分栏（待办/进行中/已完成）、优先级筛选与本地数据保存。",
      },
      {
        id: "watchlist",
        title: "股票自选复盘台",
        description: "记录关注标的、交易计划、买卖纪律与每日复盘结论",
        prompt: "帮我生成一个“股票自选与交易复盘台”个人应用，支持关注列表、目标价备忘与交易日志复盘。",
      },
      {
        id: "weekly-report",
        title: "周报与日报生成器",
        description: "汇总本周完成事项、阻滞问题与下周计划，一键复制分享",
        prompt: "帮我生成一个“工作周报生成器”个人应用，按完成事项、风险阻滞和下周计划自动排版并支持 Markdown 导出。",
      },
    ],
  },
  webEmpty: {
    title: "还没有添加自建网页",
    description: "把 GitHub、Notion、本地预览服务或内部仪表盘收进工作台，无需来回切窗口。",
    addFirst: "添加第一个网页",
  },
  emptySearch: {
    noMatch: (query) => `未找到与“${query}”匹配的应用或网页。`,
    clear: "清空搜索条件",
  },
  emptyFilter: {
    noReady: "当前暂无可用的此类应用。",
    noItems: "当前分类下暂无项目。",
    showAll: "查看全部项目",
  },
  stage: {
    loading: "正在打开自建应用…",
    loadError: "自建应用加载失败，请重试。",
    retry: "重新加载",
    notFoundTitle: "未找到这个自建应用",
    notFoundDescription: "它可能已被删除或尚未完成部署，可返回工作台总览查看可用应用。",
    backOverview: "返回工作台总览",
    version: (version) => `v${version}`,
  },
  toasts: {
    installed: (name) => `${name}已安装并加入工作台`,
    installFailed: (detail) => `安装失败：${detail}`,
  },
  sidebarHints: {
    createFirstApp: "新建",
    addFirstWeb: "添加",
    moreInstallable: (count) => `更多 (${count})`,
  },
};

const enUS: WorkbenchCopy = {
  title: "Workbench",
  subtitle: "Bring business apps, personal AI apps, and custom web tools together in one place",
  navLabel: "Workbench navigation",
  overview: "Overview",
  collapseSidebar: "Collapse workbench sidebar",
  expandSidebar: "Expand workbench sidebar",
  backToOverview: "Back to Workbench",
  backToChat: "Back to Chats",
  searchPlaceholder: "Search business apps, personal apps, or web links…",
  sidebarSearchPlaceholder: "Filter apps & web…",
  clearSearch: "Clear search",
  summaryLine: (readyBusinessCount, personalCount, webCount) =>
    `${readyBusinessCount} ready business apps · ${personalCount} personal apps · ${webCount} web apps`,
  groups: {
    recent: "Recent",
    businessApps: "Business Apps",
    personalApps: "My Apps",
    webApps: "Web Apps",
    tools: "Shortcuts",
  },
  filters: {
    all: "All",
    business: "Business",
    personal: "Personal",
    web: "Web",
    ready: "Ready",
  },
  categories: {
    mail: "Communication",
    projects: "Projects",
    "paper-trading": "Trading",
    design: "Design",
    narrative: "Storytelling",
    intelligence: "Automation",
    evolution: "Governance",
    community: "Community",
  },
  localizedApps: {
    mail: { name: "Mail", description: "Unified inbox, summaries, and smart drafting" },
    projects: { name: "Projects", description: "Milestones, risks, and project collaboration" },
    "paper-trading": { name: "Paper Trading", description: "Strategy backtesting and simulated trading" },
    design: { name: "Design Canvas", description: "Visual creation, assets, and design workflows" },
    narrative: { name: "Narrative Studio", description: "Characters, worldbuilding, plot branches, and canon" },
    intelligence: { name: "Automation", description: "Continuous topic and intelligence tracking" },
    evolution: { name: "Evolution", description: "Learn from live tasks, review candidates, and roll out safely" },
    community: { name: "Square", description: "Playbooks, skills, and apps shared by the community" },
  },
  status: {
    builtIn: "Built-in",
    installed: "Installed",
    notInstalled: "Not installed",
    disabled: "Disabled",
    updateAvailable: "Update",
    needsRepair: "Needs repair",
    installing: "Installing…",
    loading: "Loading…",
  },
  actions: {
    open: "Open",
    view: "View",
    install: "Install",
    createApp: "Create app",
    addWebApp: "Add web app",
    manageWebApps: "Manage web apps",
    openInWorkbench: "Open here",
    openInNewTab: "Open externally",
    remove: "Remove",
    openHubApps: "HUB Apps & Extensions",
    openActivity: "Tasks & Activity",
    refresh: "Refresh",
    clearRecent: "Clear",
  },
  dialogs: {
    webTitle: "Add or manage web apps",
    webDescription: "Pin websites, local dashboards, or internal tools to open inside Workbench.",
  },
  personalEmpty: {
    title: "No personal apps yet",
    description: "Describe the tool you want and ECHO AI will generate an interactive app you can run right here.",
    templatesHeading: "Start from a template",
    templates: [
      {
        id: "kanban",
        title: "Personal Project Board",
        description: "Track statuses, priorities, due dates, and milestones",
        prompt: "Create a Personal Project Board app with Todo/Doing/Done columns, priority tags, and local persistence.",
      },
      {
        id: "watchlist",
        title: "Trading Review & Watchlist",
        description: "Log watchlist tickers, target entries, and daily post-market notes",
        prompt: "Create a Trading Review & Watchlist personal app with ticker notes, price targets, and daily review logs.",
      },
      {
        id: "weekly-report",
        title: "Weekly Status Generator",
        description: "Collect wins, blockers, and next steps into clean Markdown",
        prompt: "Create a Weekly Status Generator app that formats completed work, blockers, and next-week goals into Markdown.",
      },
    ],
  },
  webEmpty: {
    title: "No web apps pinned yet",
    description: "Keep GitHub, Notion, localhost previews, or dashboards one click away inside Workbench.",
    addFirst: "Add your first web app",
  },
  emptySearch: {
    noMatch: (query) => `No apps or web links match “${query}”.`,
    clear: "Clear search",
  },
  emptyFilter: {
    noReady: "No ready items in this category yet.",
    noItems: "No items in this category yet.",
    showAll: "Show all",
  },
  stage: {
    loading: "Opening personal app…",
    loadError: "Could not load this personal app. Please try again.",
    retry: "Retry",
    notFoundTitle: "Personal app not found",
    notFoundDescription: "It may have been removed or is not deployed yet. Return to Workbench overview.",
    backOverview: "Back to Overview",
    version: (version) => `v${version}`,
  },
  toasts: {
    installed: (name) => `${name} installed and added to Workbench`,
    installFailed: (detail) => `Install failed: ${detail}`,
  },
  sidebarHints: {
    createFirstApp: "New",
    addFirstWeb: "Add",
    moreInstallable: (count) => `More (${count})`,
  },
};

const jaJP: WorkbenchCopy = {
  ...enUS,
  title: "ワークベンチ",
  subtitle: "業務アプリ・自作アプリ・Web アプリを 1 つの作業台に集約",
  navLabel: "ワークベンチナビゲーション",
  overview: "概要",
  collapseSidebar: "ナビゲーションを折りたたむ",
  expandSidebar: "ナビゲーションを展開",
  backToOverview: "ワークベンチへ戻る",
  backToChat: "チャットに戻る",
  searchPlaceholder: "業務アプリ・自作アプリ・Web を検索…",
  sidebarSearchPlaceholder: "アプリや Web を絞り込む…",
  clearSearch: "検索をクリア",
  summaryLine: (readyBusinessCount, personalCount, webCount) =>
    `利用可能な業務アプリ ${readyBusinessCount} ・ 自作アプリ ${personalCount} ・ Web ${webCount}`,
  groups: {
    recent: "最近使用",
    businessApps: "業務アプリ",
    personalApps: "自作アプリ",
    webApps: "Web アプリ",
    tools: "ショートカット",
  },
  filters: {
    all: "すべて",
    business: "業務アプリ",
    personal: "自作アプリ",
    web: "Web アプリ",
    ready: "利用可能",
  },
  actions: {
    ...enUS.actions,
    open: "開く",
    view: "表示",
    install: "インストール",
    createApp: "アプリを作成",
    addWebApp: "Web を追加",
    manageWebApps: "Web を管理",
    remove: "削除",
    openHubApps: "HUB アプリと拡張機能",
    openActivity: "タスクと実行履歴",
    refresh: "更新",
    clearRecent: "クリア",
  },
  stage: {
    ...enUS.stage,
    loading: "自作アプリを読み込み中…",
    loadError: "自作アプリを読み込めませんでした。再試行してください。",
    retry: "再試行",
    notFoundTitle: "自作アプリが見つかりません",
    notFoundDescription: "削除されたか未デプロイの可能性があります。概要へ戻って確認してください。",
    backOverview: "概要へ戻る",
  },
  sidebarHints: {
    ...enUS.sidebarHints,
    moreInstallable: (count) => `未インストール (${count})`,
  },
};

const koKR: WorkbenchCopy = {
  ...enUS,
  title: "워크벤치",
  subtitle: "업무 앱, 개인 제작 앱, 웹 도구를 하나의 작업 공간으로 통합",
  navLabel: "워크벤치 탐색",
  overview: "전체 보기",
  collapseSidebar: "사이드바 접기",
  expandSidebar: "사이드바 펼치기",
  backToOverview: "워크벤치로 돌아가기",
  backToChat: "채팅으로 돌아가기",
  searchPlaceholder: "업무 앱, 내 앱, 웹 링크 검색…",
  sidebarSearchPlaceholder: "앱 및 웹 필터링…",
  clearSearch: "검색 지우기",
  summaryLine: (readyBusinessCount, personalCount, webCount) =>
    `사용 가능한 업무 앱 ${readyBusinessCount} · 내 앱 ${personalCount} · 웹 ${webCount}`,
  groups: {
    recent: "최근 사용",
    businessApps: "업무 앱",
    personalApps: "내 앱",
    webApps: "웹 앱",
    tools: "바로가기",
  },
  filters: {
    all: "전체",
    business: "업무 앱",
    personal: "내 앱",
    web: "웹 앱",
    ready: "사용 가능",
  },
  actions: {
    ...enUS.actions,
    open: "열기",
    view: "보기",
    install: "설치",
    createApp: "앱 만들기",
    addWebApp: "웹 추가",
    manageWebApps: "웹 관리",
    remove: "제거",
    openHubApps: "HUB 앱 및 확장",
    openActivity: "작업 및 실행 기록",
    refresh: "새로 고침",
    clearRecent: "지우기",
  },
  stage: {
    ...enUS.stage,
    loading: "내 앱을 여는 중…",
    loadError: "내 앱을 불러오지 못했습니다. 다시 시도해 주세요.",
    retry: "다시 시도",
    notFoundTitle: "내 앱을 찾을 수 없습니다",
    notFoundDescription: "삭제되었거나 아직 배포되지 않았을 수 있습니다. 전체 보기로 돌아가세요.",
    backOverview: "전체 보기로 돌아가기",
  },
  sidebarHints: {
    ...enUS.sidebarHints,
    moreInstallable: (count) => `설치 가능 (${count})`,
  },
};

const WORKBENCH_COPY: Record<Locale, WorkbenchCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function workbenchCopy(locale: Locale): WorkbenchCopy {
  return WORKBENCH_COPY[locale] ?? enUS;
}
