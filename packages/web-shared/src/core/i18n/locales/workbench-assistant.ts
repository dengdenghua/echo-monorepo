import type { Locale } from "@/core/i18n/locale";

export type WorkbenchAppKey =
  | "home"
  | "mail"
  | "projects"
  | "paper-trading"
  | "design"
  | "narrative"
  | "evolution"
  | "intelligence"
  | "community"
  | "web-app"
  | "personal";

export interface WorkbenchQuickChip {
  id: string;
  label: string;
  prompt: string;
}

export interface WorkbenchAssistantCopy {
  triggerLabel: string;
  triggerTooltip: string;
  surfaceLabel: string;
  activeSessionDotLabel: string;
  newChat: string;
  autoMode: string;
  readMode: string;
  autoModeTooltip: string;
  readModeTooltip: string;
  inputPlaceholder: string;
  expandHistory: string;
  collapseHistory: string;
  expandLabel: string;
  collapseLabel: string;
  recentLabel: string;
  quickToolsTooltip: string;
  emptyHint: string;
  thinking: string;
  executingActions: string;
  stop: string;
  confirmTitle: string;
  confirmExecute: string;
  confirmCancel: string;
  actionSuccessLabel: (count: number) => string;
  actionFailedLabel: (error: string) => string;
  maxLoopReached: (max: number) => string;
  sendLabel: string;
  readingContextLabel: string;
  quickActions: Record<WorkbenchAppKey, readonly WorkbenchQuickChip[]>;
}

const ZH_CN: WorkbenchAssistantCopy = {
  triggerLabel: "AI 助手",
  triggerTooltip: "打开工作台 AI 助手 (Ctrl/Cmd + J)",
  surfaceLabel: "工作台助手",
  activeSessionDotLabel: "工作台 AI 会话进行中",
  newChat: "新对话",
  autoMode: "AUTO",
  readMode: "READ",
  autoModeTooltip: "允许 AI 直接驱动当前工作台控件与业务能力",
  readModeTooltip: "仅读取当前工作台信息并回答，不执行界面操作",
  inputPlaceholder: "告诉 AI 你想在当前工作台做什么…",
  expandHistory: "展开对话记录",
  collapseHistory: "收起对话记录",
  expandLabel: "展开对话",
  collapseLabel: "收起对话",
  recentLabel: "最近一条",
  quickToolsTooltip: "展开快捷指令与对话历史",
  emptyHint: "我可以读取当前工作台内容，并替你筛选、切换视图、填写草稿或执行安全操作。",
  thinking: "正在思考并协同工作台…",
  executingActions: "正在执行工作台动作…",
  stop: "停止",
  confirmTitle: "敏感操作需要你确认",
  confirmExecute: "确认执行",
  confirmCancel: "取消",
  actionSuccessLabel: (count) => `已执行 ${count} 步工作台操作`,
  actionFailedLabel: (error) => `执行未完成：${error}`,
  maxLoopReached: (max) => `已达到单次连续执行上限（${max} 轮），请指示下一步。`,
  sendLabel: "发送",
  readingContextLabel: "正在读取工作台状态",
  quickActions: {
    home: [
      { id: "overview", label: "盘点工作台", prompt: "帮我总结当前工作台里可用的应用和推荐优先事项。" },
      { id: "open-mail", label: "打开邮箱", prompt: "帮我切换到邮箱并查看最新收件箱。" },
      { id: "open-projects", label: "打开项目管理", prompt: "带我进入项目管理并概览当前进度与风险。" },
    ],
    mail: [
      { id: "mail-summary", label: "总结当前邮件", prompt: "请总结我当前打开的邮件重点和建议回复要点。" },
      { id: "mail-unread", label: "筛选未读邮件", prompt: "帮我切到收件箱并只显示未读邮件。" },
      { id: "mail-reply", label: "起草回复", prompt: "根据当前邮件内容，帮我打开草稿箱/回复框并起草一封专业得体的回复供我审核。" },
      { id: "mail-todos", label: "整理待办", prompt: "阅读当前邮件列表，帮我提炼需要跟进的事项清单与优先级。" },
    ],
    projects: [
      { id: "proj-risks", label: "梳理风险项目", prompt: "分析当前项目管理页面中的逾期与风险项，并给出优先行动建议。" },
      { id: "proj-today", label: "今日待办队列", prompt: "提取「今天要处理」里最关键的里程碑并排出执行顺序。" },
      { id: "proj-report", label: "生成进度简报", prompt: "基于当前可见项目数据，整理一份可直接发给团队的进度周报。" },
    ],
    "paper-trading": [
      { id: "pt-overview", label: "分析持仓与策略", prompt: "总结当前模拟盘账户、持仓收益与风控状态。" },
      { id: "pt-review", label: "复盘近期交易", prompt: "梳理页面上的交易记录与胜率表现，指出需要优化的纪律问题。" },
    ],
    design: [
      { id: "design-critique", label: "视觉走查", prompt: "结合当前设计画布内容，从排版层次、留白和一致性角度给出修改建议。" },
      { id: "design-prompts", label: "生成视觉方向", prompt: "针对当前画布主题，提供 3 组可落地的配色与构图优化方案。" },
    ],
    narrative: [
      { id: "nar-check", label: "正典一致性检查", prompt: "检查当前叙事工坊文本里的角色设定与时间线是否存在冲突。" },
      { id: "nar-expand", label: "延展剧情分支", prompt: "围绕当前章节，推演 3 条不同戏剧张力的后续分支。" },
    ],
    evolution: [
      { id: "evo-candidates", label: "评估候选改进", prompt: "分析当前自进化候选方案的收益、回滚风险与审批建议。" },
      { id: "evo-health", label: "系统演进概览", prompt: "总结近期学习闭环与指标趋势。" },
    ],
    intelligence: [
      { id: "intel-digest", label: "提炼情报摘要", prompt: "把当前自动化追踪面板的重点动态浓缩成 3 分钟决策简报。" },
      { id: "intel-rules", label: "建议追踪主题", prompt: "根据现有情报源，建议还应补充哪些监控关键词或定时频率。" },
    ],
    community: [
      { id: "comm-recommend", label: "推荐高价值能力", prompt: "结合当前广场内容，筛选最值得我试用、安装或让 AI 复刻的技能、插件与小程序。" },
      { id: "comm-search-focus", label: "搜索效率工具", prompt: "在广场里帮我搜索「番茄」或效率类小程序，对比功能并挑一个值得复刻的方案。" },
      { id: "comm-market-skills", label: "挑精选桌面技能", prompt: "切换到广场市场并浏览适合桌面端的技能，总结最实用的 3 个。" },
    ],
    "web-app": [
      { id: "web-summary", label: "总结当前网页", prompt: "总结当前工作台嵌入手册/网页应用的核心内容与可操作要点。" },
      { id: "web-browser", label: "转入 AI 浏览器", prompt: "帮我把当前网页转到 AI 浏览器中打开以执行深度网页操作。" },
    ],
    personal: [
      { id: "app-explain", label: "梳理当前应用", prompt: "分析当前个人应用的状态与下一步可执行操作。" },
    ],
  },
};

const EN_US: WorkbenchAssistantCopy = {
  triggerLabel: "AI Copilot",
  triggerTooltip: "Toggle Workbench AI Copilot (Ctrl/Cmd + J)",
  surfaceLabel: "Workbench Copilot",
  activeSessionDotLabel: "Workbench AI session active",
  newChat: "New chat",
  autoMode: "AUTO",
  readMode: "READ",
  autoModeTooltip: "Allow AI to drive supported Workbench controls & actions",
  readModeTooltip: "Read context and answer questions without modifying UI",
  inputPlaceholder: "Ask AI to inspect or drive the Workbench…",
  expandHistory: "Expand chat history",
  collapseHistory: "Collapse chat history",
  expandLabel: "Expand",
  collapseLabel: "Collapse",
  recentLabel: "Latest",
  quickToolsTooltip: "Show quick actions & history",
  emptyHint: "I can inspect the active Workbench view, filter items, switch apps, draft replies, and trigger safe actions.",
  thinking: "Thinking & syncing with Workbench…",
  executingActions: "Running Workbench actions…",
  stop: "Stop",
  confirmTitle: "Confirmation required for sensitive action",
  confirmExecute: "Confirm & Run",
  confirmCancel: "Cancel",
  actionSuccessLabel: (count) => `Executed ${count} Workbench action(s)`,
  actionFailedLabel: (error) => `Action interrupted: ${error}`,
  maxLoopReached: (max) => `Reached the ${max}-turn autonomous step limit. Let me know how to proceed.`,
  sendLabel: "Send",
  readingContextLabel: "Reading Workbench state",
  quickActions: {
    home: [
      { id: "overview", label: "Workbench Overview", prompt: "Summarize available Workbench apps and suggest priorities." },
      { id: "open-mail", label: "Open Mail", prompt: "Switch to Mail and inspect my inbox." },
      { id: "open-projects", label: "Open Projects", prompt: "Switch to Projects and review active milestones." },
    ],
    mail: [
      { id: "mail-summary", label: "Summarize Email", prompt: "Summarize the currently opened email and suggest key reply points." },
      { id: "mail-unread", label: "Filter Unread", prompt: "Switch to inbox and filter unread emails only." },
      { id: "mail-reply", label: "Draft Reply", prompt: "Open a reply draft for the selected email and compose a clear response for my review." },
      { id: "mail-todos", label: "Extract Follow-ups", prompt: "Review the visible messages and extract prioritized follow-up items." },
    ],
    projects: [
      { id: "proj-risks", label: "Review Risks", prompt: "Identify overdue or at-risk milestones visible in Projects and recommend next actions." },
      { id: "proj-today", label: "Today Queue", prompt: "Prioritize items in Today's queue." },
      { id: "proj-report", label: "Status Update", prompt: "Draft a concise team status update from current project metrics." },
    ],
    "paper-trading": [
      { id: "pt-overview", label: "Portfolio Analysis", prompt: "Summarize current paper trading positions, PnL, and risk posture." },
      { id: "pt-review", label: "Trade Review", prompt: "Review recent trades and suggest execution improvements." },
    ],
    design: [
      { id: "design-critique", label: "Design Critique", prompt: "Review hierarchy, spacing, and visual consistency on the current design canvas." },
      { id: "design-prompts", label: "Explore Directions", prompt: "Suggest 3 visual polish directions tailored to this canvas." },
    ],
    narrative: [
      { id: "nar-check", label: "Canon Check", prompt: "Check visible narrative content for character or timeline inconsistencies." },
      { id: "nar-expand", label: "Branch Ideas", prompt: "Propose 3 compelling story branches from the current beat." },
    ],
    evolution: [
      { id: "evo-candidates", label: "Evaluate Candidates", prompt: "Assess current evolution candidates for impact, rollback safety, and approval priority." },
      { id: "evo-health", label: "System Health", prompt: "Summarize recent evolution learning metrics." },
    ],
    intelligence: [
      { id: "intel-digest", label: "Briefing Digest", prompt: "Condense visible intelligence items into a 3-minute briefing." },
      { id: "intel-rules", label: "Suggest Topics", prompt: "Suggest additional tracking topics or schedules based on current feeds." },
    ],
    community: [
      { id: "comm-recommend", label: "Top Picks", prompt: "Recommend the most useful plugins, mini apps, or tutorials currently in Square." },
      { id: "comm-search-focus", label: "Find Focus Tools", prompt: "Search Square for Pomodoro or productivity mini apps and recommend one to adapt for desktop." },
      { id: "comm-market-skills", label: "Browse Market Skills", prompt: "Switch to the Square Market skills view and summarize 3 standout desktop skills." },
    ],
    "web-app": [
      { id: "web-summary", label: "Summarize View", prompt: "Summarize the embedded Workbench web view." },
      { id: "web-browser", label: "Open in AI Browser", prompt: "Hand off the current web app URL to AI Browser for deeper automation." },
    ],
    personal: [
      { id: "app-explain", label: "Inspect App", prompt: "Explain what this personal app shows and suggest next steps." },
    ],
  },
};

const JA_JP: WorkbenchAssistantCopy = {
  ...EN_US,
  triggerLabel: "AI アシスタント",
  triggerTooltip: "ワークベンチ AI アシスタント (Ctrl/Cmd + J)",
  surfaceLabel: "ワークベンチアシスタント",
  activeSessionDotLabel: "AI セッション実行中",
  newChat: "新しいチャット",
  autoModeTooltip: "AI がワークベンチ画面と操作を直接実行できます",
  readModeTooltip: "画面内容の読み取りと回答のみ行います",
  inputPlaceholder: "現在のワークベンチで AI に依頼したいこと…",
  expandHistory: "会話履歴を展開",
  collapseHistory: "会話履歴を閉じる",
  expandLabel: "展開",
  collapseLabel: "折りたたむ",
  recentLabel: "最新",
  quickToolsTooltip: "クイック操作と履歴を表示",
  emptyHint: "ワークベンチの内容を読み取り、絞り込みやアプリ切替、下書き作成などを代行できます。",
  thinking: "思考してワークベンチと連携中…",
  executingActions: "ワークベンチ操作を実行中…",
  stop: "停止",
  confirmTitle: "重要な操作の確認が必要です",
  confirmExecute: "承認して実行",
  confirmCancel: "キャンセル",
  actionSuccessLabel: (count) => `${count} 件のワークベンチ操作を実行しました`,
  actionFailedLabel: (error) => `実行中断: ${error}`,
  maxLoopReached: (max) => `連続実行の上限（${max} 回）に達しました。次の指示を入力してください。`,
  sendLabel: "送信",
  readingContextLabel: "ワークベンチ状態を読み取り中",
};

const KO_KR: WorkbenchAssistantCopy = {
  ...EN_US,
  triggerLabel: "AI 어시스턴트",
  triggerTooltip: "워크벤치 AI 어시스턴트 열기 (Ctrl/Cmd + J)",
  surfaceLabel: "워크벤치 어시스턴트",
  activeSessionDotLabel: "워크벤치 AI 세션 활성",
  newChat: "새 대화",
  autoModeTooltip: "AI가 워크벤치 UI와 기능을 직접 제어하도록 허용",
  readModeTooltip: "화면 읽기 및 질의응답만 수행",
  inputPlaceholder: "현재 워크벤치에서 AI에게 시킬 작업을 입력하세요…",
  expandHistory: "대화 기록 펼치기",
  collapseHistory: "대화 기록 접기",
  expandLabel: "펼치기",
  collapseLabel: "접기",
  recentLabel: "최근",
  quickToolsTooltip: "빠른 작업 및 대화 기록 보기",
  emptyHint: "현재 워크벤치 화면을 읽고 필터링, 앱 전환, 초안 작성 및 안전한 작업을 직접 실행할 수 있습니다.",
  thinking: "생각하고 워크벤치와 연동하는 중…",
  executingActions: "워크벤치 동작 실행 중…",
  stop: "중지",
  confirmTitle: "중요 작업 확인 필요",
  confirmExecute: "확인 후 실행",
  confirmCancel: "취소",
  actionSuccessLabel: (count) => `워크벤치 작업 ${count}단계 실행 완료`,
  actionFailedLabel: (error) => `실행 중단: ${error}`,
  maxLoopReached: (max) => `단일 연속 실행 한도(${max}회)에 도달했습니다. 다음 지시를 입력해 주세요.`,
  sendLabel: "전송",
  readingContextLabel: "워크벤치 상태 읽는 중",
};

const COPY_BY_LOCALE: Record<Locale, WorkbenchAssistantCopy> = {
  "zh-CN": ZH_CN,
  "en-US": EN_US,
  "ja-JP": JA_JP,
  "ko-KR": KO_KR,
};

export function getWorkbenchAssistantCopy(
  locale: Locale,
): WorkbenchAssistantCopy {
  return COPY_BY_LOCALE[locale];
}
