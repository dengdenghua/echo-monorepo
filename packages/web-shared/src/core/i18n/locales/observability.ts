import { normalizeLocale, type Locale } from "../locale";

export interface ObservabilityCopy {
  blackboardAdmin: string;
  taskName: (id:string) => string;
  fiveHourWindow: string;
  weeklyLimit: string;
  dayWindow: (days:number) => string;
  hourWindow: (hours:number) => string;
  minuteWindow: (minutes:number) => string;
  resetAt: (time:string) => string;
  fiveHourQuota: string;
  weeklyQuota: string;
  quotaAndAlerts: string;
  rateLimits: string;
  creditsBalance: string;
  liveBalance: string;
  windowQuota: string;
  creditsUnit: string;
  deepSeekHint: string;
  budgetAlerts: string;
  dailySpend: (spent:string,limit:string) => string;
  dailyExceeded: (percent:number) => string;
  usedPercent: (percent:number) => string;
  weeklySpend: (spent:string,limit:string) => string;
  weeklyExceeded: (percent:number) => string;
  contextAdmin: string;
  runningNow: string;
  taskStep: (current:number,total:number) => string;
  openConversation: string;
  developerMode: string;
  developerConsole: string;
  developerPrompt: string;
  openDeveloperConsole: string;
  developerViews: string;
  contextHeading: string;
  contextDetail: string;
  evolutionAdmin: string;
  healthChecking: string;
  attention: string;
  allHealthy: string;
  healthHint: string;
  recheck: string;
  backendService: string;
  checking: string;
  online: string;
  offline: string;
  connectedVersion: (version:string) => string;
  responding: string;
  unreachable: string;
  versionStatus: string;
  restartNeeded: string;
  synced: string;
  versionDrift: string;
  versionsMatch: string;
  updateReady: string;
  modelReadiness: string;
  loading: string;
  readyCount: (count:number) => string;
  notSet: string;
  modelsReady: (count:number) => string;
  configureKey: string;
  manageModels: string;
  configureNow: string;
  selfCheck: string;
  selfChecking: string;
  basicMode: string;
  checksPassed: (passed:number,total:number) => string;
  issueCount: (count:number) => string;
  runtimeHealthy: string;
  checksHealthy: string;
  issues: (items:readonly string[]) => string;
  diagnosticsPrompt: string;
  openDiagnostics: string;
  receiptsAdmin: string;
  savedBudget: string;
  standaloneCalls: string;
  exportedCsv: string;
  timeframe: string;
  budgetAlert: string;
  exportCsv: string;
  refreshUsage: string;
  dailyAlert: string;
  weeklyAlert: string;
  save: string;
  cancel: string;
  totalTokens: string;
  estimatedCost: string;
  averageCost: (amount:string) => string;
  noCalls: string;
  cacheHitRate: string;
  savedCost: (amount:string) => string;
  cacheHint: string;
  modelCalls: string;
  taskCount: (count:number) => string;
  tokenBreakdown: string;
  uncachedInput: string;
  cached: string;
  reasoning: string;
  output: string;
  uncachedLegend: string;
  cacheRead: string;
  usageTrend: string;
  noTrend: string;
  callsUnit: string;
  usageByEngine: string;
  noEngineCalls: string;
  topModels: string;
  noModelUsage: string;
  usageByTask: string;
  sortCost: string;
  sortTokens: string;
  sortRecent: string;
  noUsage: string;
  usageHint: string;
  taskColumn: string;
  engineModel: string;
  tokenColumns: string;
  costColumn: string;
  callsColumn: string;
  lastActive: string;
  tabEvals: string;
  tabEvents: string;
  tabInternals: string;
  tabDiagnostics: string;
  period5h: string;
  periodToday: string;
  period7d: string;
  period30d: string;
  periodAll: string;
  echoNative: string;
  acpEngine: string;
  deepSeekBalance: string;
  blackboardTurn: (id:string) => string;
  exampleAmount: (amount:string) => string;
}

const zhCN: ObservabilityCopy = {
  blackboardAdmin: "需管理员权限后可查看协作黑板。",
  taskName: (id) => `任务 ${id}`,
  fiveHourWindow: "5 小时滚动窗口",
  weeklyLimit: "每周限额",
  dayWindow: (days) => `${days} 天窗口`,
  hourWindow: (hours) => `${hours} 小时窗口`,
  minuteWindow: (minutes) => `${minutes} 分钟窗口`,
  resetAt: (time) => `${time} 重置`,
  fiveHourQuota: "5 小时额度",
  weeklyQuota: "每周额度",
  quotaAndAlerts: "引擎额度与预算提醒",
  rateLimits: "剩余额度",
  creditsBalance: "积分余额",
  liveBalance: "实时读取当前绑定账号剩余积分，与上方调用消耗联动核对。",
  windowQuota: "窗口额度",
  creditsUnit: "积分",
  deepSeekHint: "来自当前绑定的 DeepSeek API Key 实时余额。",
  budgetAlerts: "自定义预算提醒",
  dailySpend: (spent, limit) => `今日已用 $${spent} / 限额 $${limit}`,
  dailyExceeded: (percent) => `已超出每日预算 (${percent}%)`,
  usedPercent: (percent) => `已消耗 ${percent}%`,
  weeklySpend: (spent, limit) => `近 7 天 $${spent} / 限额 $${limit}`,
  weeklyExceeded: (percent) => `已超出每周预算 (${percent}%)`,
  contextAdmin: "需管理员权限后可查看上下文预算统计。",
  runningNow: "正在执行中的任务",
  taskStep: (current, total) => `第 ${current}/${total} 步`,
  openConversation: "查看对话",
  developerMode: "开发者模式",
  developerConsole: "开发者调试台",
  developerPrompt: "需要查看底层事件流、协作黑板或运行 4 维标杆评测？",
  openDeveloperConsole: "进入开发者调试台",
  developerViews: "开发者调试视图",
  contextHeading: "上下文预算、动作回执与自进化",
  contextDetail: "底层上下文分区占比、外部动作防重回执与自动进化统计。",
  evolutionAdmin: "需管理员权限后可查看自进化摘要。",
  healthChecking: "正在进行系统体检…",
  attention: "有需要注意的项目",
  allHealthy: "系统运行一切正常",
  healthHint: "自动核对后台连接、版本一致性、可用模型与核心能力状态。",
  recheck: "重新体检",
  backendService: "后台服务状态",
  checking: "检查中",
  online: "在线正常",
  offline: "连接异常",
  connectedVersion: (version) => `服务连接稳定，当前版本 v${version}`,
  responding: "后台响应正常，可随时处理任务",
  unreachable: "暂时无法联系后台服务，请确认 Echo 服务正在运行",
  versionStatus: "版本同步状态",
  restartNeeded: "建议重启",
  synced: "版本一致",
  versionDrift: "需更新重启",
  versionsMatch: "页面与后台运行版本保持一致，无需重启",
  updateReady: "检测到新版本待应用，重启 ECHO 后生效",
  modelReadiness: "模型接入状态",
  loading: "读取中",
  readyCount: (count) => `已就绪 (${count})`,
  notSet: "未配置",
  modelsReady: (count) => `已有 ${count} 组可用模型或引擎可立即对话。`,
  configureKey: "尚未接入可用模型，配置 API Key 后即可开始使用。",
  manageModels: "管理模型",
  configureNow: "立即配置",
  selfCheck: "核心能力自检",
  selfChecking: "体检中",
  basicMode: "基础模式",
  checksPassed: (passed, total) => `${passed}/${total} 通过`,
  issueCount: (count) => `${count} 项异常`,
  runtimeHealthy: "核心运行健康状态正常",
  checksHealthy: "记忆、安全防护、工具与任务调度均已自检通过",
  issues: (items) => `异常项：${items.join("；")}`,
  diagnosticsPrompt: "需要排查接口路由、特性开关、不变量或运行 4 维标杆评测？",
  openDiagnostics: "打开开发者诊断",
  receiptsAdmin: "需管理员权限后可查看外部动作回执。",
  savedBudget: "预算提醒已保存",
  standaloneCalls: "零散对话或后台调用",
  exportedCsv: "已导出用量账单 CSV",
  timeframe: "统计时间范围",
  budgetAlert: "预算提醒",
  exportCsv: "导出 CSV",
  refreshUsage: "刷新用量统计",
  dailyAlert: "每日消费提醒上限 ($)",
  weeklyAlert: "每周消费提醒上限 ($)",
  save: "保存",
  cancel: "取消",
  totalTokens: "累计 Token",
  estimatedCost: "估算花费",
  averageCost: (amount) => `均次 ${amount}`,
  noCalls: "暂无调用记录",
  cacheHitRate: "Prompt 缓存命中率",
  savedCost: (amount) => `估算省钱 ${amount}`,
  cacheHint: "缓存可大幅降低重复输入成本",
  modelCalls: "模型调用次数",
  taskCount: (count) => `覆盖 ${count} 个任务`,
  tokenBreakdown: "Token 构成与缓存分布",
  uncachedInput: "普通输入",
  cached: "缓存命中",
  reasoning: "深度推理",
  output: "回复输出",
  uncachedLegend: "普通输入",
  cacheRead: "缓存命中",
  usageTrend: "消耗趋势",
  noTrend: "暂无趋势数据",
  callsUnit: "次调用",
  usageByEngine: "按执行引擎分布",
  noEngineCalls: "暂无引擎调用记录",
  topModels: "按模型消耗排行",
  noModelUsage: "暂无模型消耗数据",
  usageByTask: "高消耗任务明细",
  sortCost: "按花费",
  sortTokens: "按 Token",
  sortRecent: "最近",
  noUsage: "该时间段暂无用量记录",
  usageHint: "发起任意对话或任务后，这里会按任务汇总输入、缓存、输出 Token 与估算花费。",
  taskColumn: "任务名称",
  engineModel: "引擎 / 模型",
  tokenColumns: "输入 / 缓存 / 输出",
  costColumn: "估算花费",
  callsColumn: "调用",
  lastActive: "最近",
  tabEvals: "4 维评测与进化",
  tabEvents: "实时事件与黑板",
  tabInternals: "上下文与动作回执",
  tabDiagnostics: "底层系统诊断",
  period5h: "近 5 小时",
  periodToday: "今日",
  period7d: "近 7 天",
  period30d: "近 30 天",
  periodAll: "全部",
  echoNative: "Echo 原生",
  acpEngine: "ACP 引擎",
  deepSeekBalance: "DeepSeek 账户余额",
  blackboardTurn: (id) => `黑板回合 ${id}`,
  exampleAmount: (amount) => `例如 ${amount}`,
};

const enUS: ObservabilityCopy = {
  blackboardAdmin: "Administrator permission required to view collaboration blackboards.",
  taskName: (id) => `Task ${id}`,
  fiveHourWindow: "5h rolling window",
  weeklyLimit: "Weekly limit",
  dayWindow: (days) => `${days}d window`,
  hourWindow: (hours) => `${hours}h window`,
  minuteWindow: (minutes) => `${minutes}m window`,
  resetAt: (time) => `Resets ${time}`,
  fiveHourQuota: "5h quota",
  weeklyQuota: "Weekly quota",
  quotaAndAlerts: "Engine Quotas & Budget Alerts",
  rateLimits: "Rate Limits",
  creditsBalance: "Credits",
  liveBalance: "Live balance for your signed-in account.",
  windowQuota: "Quota",
  creditsUnit: "credits",
  deepSeekHint: "Live balance from your DeepSeek API Key.",
  budgetAlerts: "Budget Alerts",
  dailySpend: (spent, limit) => `Today $${spent} / Cap $${limit}`,
  dailyExceeded: (percent) => `Daily cap exceeded (${percent}%)`,
  usedPercent: (percent) => `${percent}% used`,
  weeklySpend: (spent, limit) => `7d $${spent} / Cap $${limit}`,
  weeklyExceeded: (percent) => `Weekly cap exceeded (${percent}%)`,
  contextAdmin: "Administrator permission required to view context budget metrics.",
  runningNow: "Running now",
  taskStep: (current, total) => `Step ${current}/${total}`,
  openConversation: "Open conversation",
  developerMode: "Developer mode",
  developerConsole: "Developer Console",
  developerPrompt: "Want raw event streams, collaboration blackboards, or the 4-pillar benchmark?",
  openDeveloperConsole: "Open Developer Console",
  developerViews: "Developer console views",
  contextHeading: "Context Budget, Action Receipts & Evolution",
  contextDetail: "Low-level context budget partitions, fenced tool receipts, and self-evolution stats.",
  evolutionAdmin: "Administrator permission required to view self-evolution summary.",
  healthChecking: "Checking system health…",
  attention: "Attention needed",
  allHealthy: "All systems healthy",
  healthHint: "Checks backend connectivity, version sync, configured models, and core capabilities.",
  recheck: "Re-check",
  backendService: "Backend service",
  checking: "Checking",
  online: "Online",
  offline: "Offline",
  connectedVersion: (version) => `Connected cleanly (v${version})`,
  responding: "Responding normally",
  unreachable: "Cannot reach Echo backend service",
  versionStatus: "Version alignment",
  restartNeeded: "Restart needed",
  synced: "Synced",
  versionDrift: "Version drift",
  versionsMatch: "Frontend and backend versions match",
  updateReady: "Restart Echo to apply the update",
  modelReadiness: "Model readiness",
  loading: "Loading",
  readyCount: (count) => `Ready (${count})`,
  notSet: "Not set",
  modelsReady: (count) => `${count} configured model(s) ready to answer.`,
  configureKey: "No model configured yet. Add an API Key to start.",
  manageModels: "Manage",
  configureNow: "Configure",
  selfCheck: "Core self-check",
  selfChecking: "Checking",
  basicMode: "Basic",
  checksPassed: (passed, total) => `${passed}/${total} passed`,
  issueCount: (count) => `${count} issue(s)`,
  runtimeHealthy: "Core runtime health is normal",
  checksHealthy: "Memory, safety guards, tools, and scheduler passed",
  issues: (items) => `Issues: ${items.join("; ")}`,
  diagnosticsPrompt: "Need low-level routes, feature flags, invariants, or the 4-pillar benchmark?",
  openDiagnostics: "Open developer diagnostics",
  receiptsAdmin: "Administrator permission required to view external action receipts.",
  savedBudget: "Budget alert saved",
  standaloneCalls: "Standalone calls",
  exportedCsv: "Exported usage CSV",
  timeframe: "Usage timeframe",
  budgetAlert: "Budget alert",
  exportCsv: "Export CSV",
  refreshUsage: "Refresh usage analytics",
  dailyAlert: "Daily spend alert ($)",
  weeklyAlert: "Weekly spend alert ($)",
  save: "Save",
  cancel: "Cancel",
  totalTokens: "Total Tokens",
  estimatedCost: "Estimated Cost",
  averageCost: (amount) => `Avg ${amount}/call`,
  noCalls: "No calls yet",
  cacheHitRate: "Cache Hit Rate",
  savedCost: (amount) => `Saved ~${amount}`,
  cacheHint: "Reuses shared prompt prefixes",
  modelCalls: "Model Calls",
  taskCount: (count) => `Across ${count} task(s)`,
  tokenBreakdown: "Token Breakdown",
  uncachedInput: "Uncached Input",
  cached: "Cached",
  reasoning: "Reasoning",
  output: "Output",
  uncachedLegend: "Uncached input",
  cacheRead: "Cache read",
  usageTrend: "Usage Trend",
  noTrend: "No trend data",
  callsUnit: "calls",
  usageByEngine: "Usage by Engine",
  noEngineCalls: "No engine calls recorded",
  topModels: "Top Models",
  noModelUsage: "No model usage recorded",
  usageByTask: "Usage by Task",
  sortCost: "Cost",
  sortTokens: "Tokens",
  sortRecent: "Recent",
  noUsage: "No usage in this timeframe",
  usageHint: "Start a chat or task to see per-task token breakdown and spend.",
  taskColumn: "Task",
  engineModel: "Engine / Model",
  tokenColumns: "In / Cache / Out",
  costColumn: "Cost",
  callsColumn: "Calls",
  lastActive: "Last",
  tabEvals: "Benchmarks & Evolution",
  tabEvents: "Live Events & Blackboard",
  tabInternals: "Context & Action Receipts",
  tabDiagnostics: "Runtime Diagnostics",
  period5h: "5h",
  periodToday: "Today",
  period7d: "7d",
  period30d: "30d",
  periodAll: "All",
  echoNative: "Echo Native",
  acpEngine: "ACP",
  deepSeekBalance: "DeepSeek balance",
  blackboardTurn: (id) => `Blackboard turn ${id}`,
  exampleAmount: (amount) => `e.g. ${amount}`,
};

const jaJP: ObservabilityCopy = {
  blackboardAdmin: "共同作業ボードの表示には管理者権限が必要です。",
  taskName: (id) => `タスク ${id}`,
  fiveHourWindow: "直近5時間の移動枠",
  weeklyLimit: "週間上限",
  dayWindow: (days) => `${days}日間の集計枠`,
  hourWindow: (hours) => `${hours}時間の集計枠`,
  minuteWindow: (minutes) => `${minutes}分間の集計枠`,
  resetAt: (time) => `${time} にリセット`,
  fiveHourQuota: "5時間の利用枠",
  weeklyQuota: "週間利用枠",
  quotaAndAlerts: "エンジンの利用枠と予算アラート",
  rateLimits: "残りの利用枠",
  creditsBalance: "クレジット残高",
  liveBalance: "ログイン中のアカウントの残高をリアルタイムで表示します。",
  windowQuota: "期間別の利用枠",
  creditsUnit: "クレジット",
  deepSeekHint: "登録済みの DeepSeek API キーで取得した現在の残高です。",
  budgetAlerts: "予算アラートの設定",
  dailySpend: (spent, limit) => `本日 $${spent} / 上限 $${limit}`,
  dailyExceeded: (percent) => `1日の予算を超過（${percent}%）`,
  usedPercent: (percent) => `${percent}% 使用済み`,
  weeklySpend: (spent, limit) => `過去7日間 $${spent} / 上限 $${limit}`,
  weeklyExceeded: (percent) => `週間予算を超過（${percent}%）`,
  contextAdmin: "コンテキスト予算の統計を表示するには管理者権限が必要です。",
  runningNow: "実行中のタスク",
  taskStep: (current, total) => `ステップ ${current}/${total}`,
  openConversation: "会話を開く",
  developerMode: "開発者モード",
  developerConsole: "開発者コンソール",
  developerPrompt: "イベントストリームや共同作業ボードを確認したり、4項目のベンチマークを実行したりしますか？",
  openDeveloperConsole: "開発者コンソールを開く",
  developerViews: "開発者コンソールの表示切替",
  contextHeading: "コンテキスト予算、操作記録、自己改善",
  contextDetail: "コンテキスト予算の内訳、外部操作の重複を防ぐ記録、自己改善の統計を表示します。",
  evolutionAdmin: "自己改善の概要を表示するには管理者権限が必要です。",
  healthChecking: "システムの状態を確認しています…",
  attention: "確認が必要な項目があります",
  allHealthy: "すべて正常です",
  healthHint: "バックエンドへの接続、バージョンの一致、利用可能なモデル、主要機能を自動で確認します。",
  recheck: "再確認",
  backendService: "バックエンドサービス",
  checking: "確認中",
  online: "オンライン",
  offline: "接続できません",
  connectedVersion: (version) => `接続は安定しています（v${version}）`,
  responding: "正常に応答しています",
  unreachable: "バックエンドに接続できません。Echo サービスが起動しているか確認してください。",
  versionStatus: "バージョンの整合性",
  restartNeeded: "再起動が必要です",
  synced: "一致",
  versionDrift: "バージョンの不一致",
  versionsMatch: "フロントエンドとバックエンドのバージョンは一致しています",
  updateReady: "更新の適用には Echo を再起動してください",
  modelReadiness: "モデルの接続状況",
  loading: "読み込み中",
  readyCount: (count) => `利用可能（${count}）`,
  notSet: "未設定",
  modelsReady: (count) => `${count} 件のモデルまたはエンジンで会話を開始できます。`,
  configureKey: "利用可能なモデルがありません。API キーを設定して開始してください。",
  manageModels: "モデルを管理",
  configureNow: "今すぐ設定",
  selfCheck: "主要機能の自己診断",
  selfChecking: "診断中",
  basicMode: "基本モード",
  checksPassed: (passed, total) => `${passed}/${total} 件合格`,
  issueCount: (count) => `問題 ${count} 件`,
  runtimeHealthy: "コアランタイムは正常です",
  checksHealthy: "メモリ、安全機能、ツール、スケジューラーの診断に合格しました",
  issues: (items) => `問題点　${items.join("、")}`,
  diagnosticsPrompt: "ルート、機能フラグ、不変条件の確認や、4項目のベンチマークの実行が必要ですか？",
  openDiagnostics: "開発者向け診断を開く",
  receiptsAdmin: "外部操作の記録を表示するには管理者権限が必要です。",
  savedBudget: "予算アラートを保存しました",
  standaloneCalls: "単独の会話やバックグラウンド呼び出し",
  exportedCsv: "使用量の CSV をエクスポートしました",
  timeframe: "使用量の集計期間",
  budgetAlert: "予算アラート",
  exportCsv: "CSV をエクスポート",
  refreshUsage: "使用量を更新",
  dailyAlert: "1日の費用アラート上限 ($)",
  weeklyAlert: "週間費用アラート上限 ($)",
  save: "保存",
  cancel: "キャンセル",
  totalTokens: "合計トークン数",
  estimatedCost: "推定費用",
  averageCost: (amount) => `呼び出しあたり平均 ${amount}`,
  noCalls: "呼び出しはまだありません",
  cacheHitRate: "キャッシュヒット率",
  savedCost: (amount) => `約${amount} を節約`,
  cacheHint: "共通のプロンプトの先頭部分を再利用します",
  modelCalls: "モデル呼び出し回数",
  taskCount: (count) => `対象タスク ${count} 件`,
  tokenBreakdown: "トークンとキャッシュの内訳",
  uncachedInput: "未キャッシュの入力",
  cached: "キャッシュヒット",
  reasoning: "推論",
  output: "出力",
  uncachedLegend: "未キャッシュの入力",
  cacheRead: "キャッシュ読み取り",
  usageTrend: "使用量の推移",
  noTrend: "推移データがありません",
  callsUnit: "回の呼び出し",
  usageByEngine: "エンジン別の使用量",
  noEngineCalls: "エンジンの呼び出し記録がありません",
  topModels: "使用量の多いモデル",
  noModelUsage: "モデルの使用記録がありません",
  usageByTask: "タスク別の使用量",
  sortCost: "費用順",
  sortTokens: "トークン数順",
  sortRecent: "新しい順",
  noUsage: "この期間の使用記録はありません",
  usageHint: "会話やタスクを開始すると、タスク別のトークン内訳と推定費用が表示されます。",
  taskColumn: "タスク名",
  engineModel: "エンジン / モデル",
  tokenColumns: "入力 / キャッシュ / 出力",
  costColumn: "推定費用",
  callsColumn: "呼び出し",
  lastActive: "最終利用",
  tabEvals: "ベンチマークと改善",
  tabEvents: "ライブイベントと共同作業ボード",
  tabInternals: "コンテキストと操作記録",
  tabDiagnostics: "ランタイム診断",
  period5h: "過去5時間",
  periodToday: "今日",
  period7d: "過去7日間",
  period30d: "過去30日間",
  periodAll: "全期間",
  echoNative: "Echo ネイティブ",
  acpEngine: "ACP エンジン",
  deepSeekBalance: "DeepSeek の残高",
  blackboardTurn: (id) => `共同作業ボードのターン ${id}`,
  exampleAmount: (amount) => `例 ${amount}`,
};

const koKR: ObservabilityCopy = {
  blackboardAdmin: "협업 게시판을 보려면 관리자 권한이 필요합니다.",
  taskName: (id) => `작업 ${id}`,
  fiveHourWindow: "최근 5시간 이동 구간",
  weeklyLimit: "주간 한도",
  dayWindow: (days) => `${days}일 구간`,
  hourWindow: (hours) => `${hours}시간 구간`,
  minuteWindow: (minutes) => `${minutes}분 구간`,
  resetAt: (time) => `${time}에 초기화`,
  fiveHourQuota: "5시간 한도",
  weeklyQuota: "주간 사용 한도",
  quotaAndAlerts: "엔진 사용 한도와 예산 알림",
  rateLimits: "남은 사용 한도",
  creditsBalance: "크레딧 잔액",
  liveBalance: "로그인한 계정의 실시간 잔액입니다.",
  windowQuota: "기간별 사용 한도",
  creditsUnit: "크레딧",
  deepSeekHint: "연결된 DeepSeek API 키로 확인한 실시간 잔액입니다.",
  budgetAlerts: "맞춤 예산 알림",
  dailySpend: (spent, limit) => `오늘 $${spent} / 한도 $${limit}`,
  dailyExceeded: (percent) => `일일 예산 초과(${percent}%)`,
  usedPercent: (percent) => `${percent}% 사용`,
  weeklySpend: (spent, limit) => `최근 7일 $${spent} / 한도 $${limit}`,
  weeklyExceeded: (percent) => `주간 예산 초과(${percent}%)`,
  contextAdmin: "컨텍스트 예산 통계를 보려면 관리자 권한이 필요합니다.",
  runningNow: "실행 중인 작업",
  taskStep: (current, total) => `단계 ${current}/${total}`,
  openConversation: "대화 열기",
  developerMode: "개발자 모드",
  developerConsole: "개발자 콘솔",
  developerPrompt: "이벤트 스트림이나 협업 게시판을 확인하거나 4개 영역의 벤치마크를 실행할까요?",
  openDeveloperConsole: "개발자 콘솔 열기",
  developerViews: "개발자 콘솔 보기",
  contextHeading: "컨텍스트 예산, 작업 기록 및 자기 개선",
  contextDetail: "컨텍스트 예산 배분, 외부 작업 중복 방지 기록, 자기 개선 통계를 확인합니다.",
  evolutionAdmin: "자기 개선 요약을 보려면 관리자 권한이 필요합니다.",
  healthChecking: "시스템 상태를 확인하는 중…",
  attention: "확인이 필요한 항목이 있습니다",
  allHealthy: "모든 시스템이 정상입니다",
  healthHint: "백엔드 연결, 버전 일치 여부, 사용 가능한 모델과 핵심 기능을 자동으로 확인합니다.",
  recheck: "다시 확인",
  backendService: "백엔드 서비스",
  checking: "확인 중",
  online: "온라인",
  offline: "연결 오류",
  connectedVersion: (version) => `연결이 안정적입니다(v${version})`,
  responding: "정상적으로 응답하고 있습니다",
  unreachable: "백엔드에 연결할 수 없습니다. Echo 서비스가 실행 중인지 확인하세요.",
  versionStatus: "버전 일치 상태",
  restartNeeded: "다시 시작 필요",
  synced: "일치",
  versionDrift: "버전 불일치",
  versionsMatch: "프런트엔드와 백엔드 버전이 일치합니다",
  updateReady: "업데이트를 적용하려면 Echo를 다시 시작하세요",
  modelReadiness: "모델 연결 상태",
  loading: "불러오는 중",
  readyCount: (count) => `사용 가능(${count})`,
  notSet: "미설정",
  modelsReady: (count) => `모델 또는 엔진 ${count}개로 바로 대화를 시작할 수 있습니다.`,
  configureKey: "아직 연결된 모델이 없습니다. API 키를 설정해 시작하세요.",
  manageModels: "모델 관리",
  configureNow: "지금 설정",
  selfCheck: "핵심 기능 자가 진단",
  selfChecking: "진단 중",
  basicMode: "기본 모드",
  checksPassed: (passed, total) => `${passed}/${total}개 통과`,
  issueCount: (count) => `문제 ${count}건`,
  runtimeHealthy: "핵심 런타임이 정상입니다",
  checksHealthy: "메모리, 안전장치, 도구, 스케줄러가 모두 진단을 통과했습니다",
  issues: (items) => `문제 항목  ${items.join(", ")}`,
  diagnosticsPrompt: "라우트, 기능 플래그, 불변 조건을 확인하거나 4개 영역의 벤치마크를 실행할까요?",
  openDiagnostics: "개발자 진단 열기",
  receiptsAdmin: "외부 작업 기록을 보려면 관리자 권한이 필요합니다.",
  savedBudget: "예산 알림을 저장했습니다",
  standaloneCalls: "개별 대화 또는 백그라운드 호출",
  exportedCsv: "사용량 CSV를 내보냈습니다",
  timeframe: "사용량 집계 기간",
  budgetAlert: "예산 알림",
  exportCsv: "CSV 내보내기",
  refreshUsage: "사용량 새로고침",
  dailyAlert: "일일 지출 알림 한도 ($)",
  weeklyAlert: "주간 지출 알림 한도 ($)",
  save: "저장",
  cancel: "취소",
  totalTokens: "총 토큰 수",
  estimatedCost: "예상 비용",
  averageCost: (amount) => `호출당 평균 ${amount}`,
  noCalls: "아직 호출 기록이 없습니다",
  cacheHitRate: "캐시 적중률",
  savedCost: (amount) => `약 ${amount} 절감`,
  cacheHint: "공통 프롬프트 접두사를 재사용합니다",
  modelCalls: "모델 호출 횟수",
  taskCount: (count) => `작업 ${count}개`,
  tokenBreakdown: "토큰 구성과 캐시 분포",
  uncachedInput: "캐시되지 않은 입력",
  cached: "캐시 적중",
  reasoning: "추론",
  output: "출력",
  uncachedLegend: "캐시되지 않은 입력",
  cacheRead: "캐시 읽기",
  usageTrend: "사용량 추이",
  noTrend: "추이 데이터가 없습니다",
  callsUnit: "회 호출",
  usageByEngine: "엔진별 사용량",
  noEngineCalls: "엔진 호출 기록이 없습니다",
  topModels: "사용량 상위 모델",
  noModelUsage: "모델 사용 기록이 없습니다",
  usageByTask: "작업별 사용량",
  sortCost: "비용순",
  sortTokens: "토큰 수순",
  sortRecent: "최근순",
  noUsage: "이 기간에 사용 기록이 없습니다",
  usageHint: "대화나 작업을 시작하면 작업별 토큰 내역과 예상 비용을 확인할 수 있습니다.",
  taskColumn: "작업 이름",
  engineModel: "엔진 / 모델",
  tokenColumns: "입력 / 캐시 / 출력",
  costColumn: "예상 비용",
  callsColumn: "호출",
  lastActive: "최근 사용",
  tabEvals: "벤치마크 및 개선",
  tabEvents: "실시간 이벤트 및 협업 게시판",
  tabInternals: "컨텍스트 및 작업 기록",
  tabDiagnostics: "런타임 진단",
  period5h: "최근 5시간",
  periodToday: "오늘",
  period7d: "최근 7일",
  period30d: "최근 30일",
  periodAll: "전체",
  echoNative: "Echo 기본",
  acpEngine: "ACP 엔진",
  deepSeekBalance: "DeepSeek 계정 잔액",
  blackboardTurn: (id) => `협업 게시판 턴 ${id}`,
  exampleAmount: (amount) => `예시 ${amount}`,
};

const messages: Record<Locale, ObservabilityCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function observabilityCopy(locale: string): ObservabilityCopy {
  return messages[normalizeLocale(locale)];
}
