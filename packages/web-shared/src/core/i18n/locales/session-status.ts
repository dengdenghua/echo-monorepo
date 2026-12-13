/**
 * Copy for the chat header's status menu: where this conversation runs, how
 * full the model context is, and what it has produced
 * (components/workspace/workspace-context-menu.tsx and
 * session-status-sections.tsx), plus the toasts of a manual compression
 * (use-thread-timeline.tsx).
 */

export interface SessionStatusCopy {
  /** The header trigger's name; the menu spans all of these sections. */
  menuTitle: string;
  accountCredits: string;
  desktopWorkBuddy: string;
  readDesktopBalance: string;
  firstDesktopReadHint: string;
  desktopRefreshUnavailable: string;
  balanceRefreshFailed: string;
  balanceReadAt: (time: string) => string;
  claimCredits: string;
  buddyStation: string;
  dailyCredits: (amount: string) => string;
  claimedToday: string;
  claimToday: string;
  openWorkBuddy: string;
  stationPath: string;
  stationInactive: string;
  growthRewards: string;
  claimingCredits: string;
  creditsClaimed: string;
  claimUnconfirmed: string;
  rewardExpired: string;
  noCreditRewards: string;
  rewardsUnavailable: string;
  connectPortal: string;
  portalPending: string;
  lastTaskCharge: string;
  localUsage: string;
  refreshUsage: string;
  usageLoading: string;
  usageUnavailable: string;
  noUsageRecords: string;
  contextRoom: string;
  contextHigh: string;
  compactingNow: string;
  usedPercent: (percent: string, estimated: boolean) => string;
  environment: string;
  workspace: string;
  copyPath: string;
  pathCopied: string;
  location: string;
  folder: string;
  engine: string;
  model: string;
  autoModel: string;
  context: string;
  compress: string;
  compressing: (seconds: number) => string;
  compressHint: string;
  /** The runtime always keeps the latest ``keep`` turns verbatim. */
  compressAfterTurns: (keep: number) => string;
  compressProgressTurns: (turns: number, keep: number) => string;
  /** Context the engine reports beyond what Echo can itemize. */
  engineContext: string;
  /** How much room is left before the runtime compacts by itself. */
  untilAutoCompact: (tokens: string) => string;
  /** The total is a character estimate, not the measured request. */
  estimated: string;
  estimatedHint: string;
  viewAllOutputs: (count: number) => string;
  compressUnavailable: string;
  compressFailed: string;
  /** The runtime keeps the latest ``keep`` turns verbatim, so a short thread has nothing to fold. */
  tooFewTurns: (turns: number, keep: number) => string;
  nothingToCompress: string;
  /** Usage is close to the runtime's auto-compaction trigger. */
  autoCompactSoon: string;
  outputs: string;
  noOutputs: string;
  emptyOutputsShort: string;
  /** Sticky hint when the menu's own scroll area clips more rows below. */
  scrollForMore: string;
  /** The composer ring's link to the header menu. */
  openInPanel: string;
  /** Engine quota & usage block inside the session overview card. */
  engineQuota: string;
  creditsRemaining: string;
  todayUsed: string;
  thisThreadUsed: string;
  viewQuota: string;
  refreshQuota: string;
  quotaRemainingPercent: (percent: number) => string;
  resetsAtShort: (time: string) => string;
  resetCreditsCount: (count: number) => string;
  apiKeyMode: string;
  codexDisconnected: string;
  connectAccount: string;
  cliBalanceNote: string;
  tokenBreakdownTooltip: (
    input: string,
    output: string,
    requests: number,
  ) => string;
  quotaWindowMinutes: (mins: number) => string;
  quotaWindowHours: (hours: number) => string;
  quotaWindowDays: (days: number) => string;
  personalCredits: string;
  aiCredits: string;
  openConsole: string;
  fiveHourWindow: string;
  weeklyWindow: string;
  lastFiveHours: string;
  lastSevenDays: string;
  agyGroupGemini: string;
  agyGroupThirdParty: string;
  codebuddyCreditsNote: string;
  opencodeWindowNote: string;
  dshBalance: string;
  dshBalanceNote: string;
}

const zhCN: SessionStatusCopy = {
  menuTitle: "会话状态",
  accountCredits: "CodeBuddy 账户积分",
  claimCredits: "领取积分",
  buddyStation: "Buddy 加油站",
  desktopWorkBuddy: "本机 WorkBuddy",
  readDesktopBalance: "读取 WorkBuddy 余额",
  firstDesktopReadHint: "在 WorkBuddy 打开头像菜单，然后点「读取 WorkBuddy 余额」。",
  desktopRefreshUnavailable: "未读到新余额，当前显示上次桌面读取的数值。在 WorkBuddy 打开头像菜单，再点刷新。",
  balanceRefreshFailed: "余额刷新失败，显示上次读取的余额。",
  balanceReadAt: (time) => `上次读取 ${time}`,
  dailyCredits: (amount) => `每日可领 ${amount} 积分`,
  claimedToday: "今日已领取",
  claimToday: "领取今日礼包",
  openWorkBuddy: "打开 WorkBuddy",
  stationPath: "在 WorkBuddy 左下角头像菜单中打开「Buddy 加油站」",
  stationInactive: "本期活动未开放",
  growthRewards: "成长任务奖励",
  claimingCredits: "正在领取…",
  creditsClaimed: "积分已领取",
  claimUnconfirmed: "领取结果待确认，请刷新查看",
  rewardExpired: "这笔奖励已不可领取",
  noCreditRewards: "当前没有可领取的任务积分",
  rewardsUnavailable: "暂时无法查询可领积分",
  connectPortal: "连接官网账户",
  portalPending: "请在官网窗口用同一 CodeBuddy 账号登录",
  lastTaskCharge: "上次任务扣分",
  localUsage: "本地用量",
  refreshUsage: "刷新本地用量",
  usageLoading: "正在读取用量…",
  usageUnavailable: "暂时无法读取",
  noUsageRecords: "暂无用量记录",
  contextRoom: "上下文充足",
  contextHigh: "上下文用量较高",
  compactingNow: "正在压缩…",
  usedPercent: (percent, estimated) => `${estimated ? "预计" : ""}已用 ${percent}`,
  environment: "环境",
  workspace: "工作区",
  copyPath: "复制路径",
  pathCopied: "已复制",
  location: "工作位置",
  folder: "文件夹",
  engine: "引擎",
  model: "模型",
  autoModel: "自动",
  context: "上下文",
  compress: "压缩上下文",
  compressing: (seconds) => `正在压缩… ${seconds}s`,
  compressHint:
    "把较早的对话折叠成摘要，最近几轮保持原样。压缩期间可以继续浏览对话。",
  untilAutoCompact: (tokens) => `约 ${tokens} 后自动压缩`,
  engineContext: "引擎指令与工具",
  compressAfterTurns: (keep) =>
    `超过 ${keep} 轮后可压缩，最近 ${keep} 轮始终保留原文`,
  compressProgressTurns: (turns, keep) =>
    `当前 ${turns}/${keep} 轮 · 超过 ${keep} 轮后可压缩`,
  estimated: "估算",
  estimatedHint: "当前引擎不回报实际请求大小，用量按对话字数估算。",
  viewAllOutputs: (count) => `查看全部 ${count} 个`,
  compressUnavailable: "这个对话暂不支持压缩上下文。",
  compressFailed: "压缩上下文失败",
  tooFewTurns: (turns, keep) =>
    `目前只有 ${turns} 轮对话，最近 ${keep} 轮会原样保留，暂时无需压缩。`,
  nothingToCompress: "暂时没有可压缩的内容。",
  autoCompactSoon: "接近上限：用量到约 90% 时会自动压缩较早的对话。",
  outputs: "产出",
  noOutputs: "这次对话还没有产出文件。",
  emptyOutputsShort: "暂无",
  scrollForMore: "向下滚动查看更多",
  openInPanel: "在状态面板查看与压缩",
  engineQuota: "引擎额度",
  creditsRemaining: "剩余积分",
  todayUsed: "今日已用",
  thisThreadUsed: "本对话",
  viewQuota: "查看额度",
  refreshQuota: "刷新额度",
  quotaRemainingPercent: (percent) => `剩余 ${percent}%`,
  resetsAtShort: (time) => `${time} 重置`,
  resetCreditsCount: (count) => `重置额度 ${count}`,
  apiKeyMode: "API Key 模式",
  codexDisconnected: "未连接 Codex 账号",
  connectAccount: "连接账号",
  cliBalanceNote: "官方 CLI 不返回余额，点右上角查看",
  tokenBreakdownTooltip: (input, output, requests) =>
    `输入 ${input} · 输出 ${output} · ${requests} 次请求`,
  quotaWindowMinutes: (mins) => `${mins} 分钟窗口`,
  quotaWindowHours: (hours) => `${hours} 小时窗口`,
  quotaWindowDays: (days) => `${days} 天窗口`,
  personalCredits: "个人积分",
  aiCredits: "AI Credits",
  openConsole: "官网查看",
  fiveHourWindow: "5 小时",
  weeklyWindow: "每周",
  lastFiveHours: "近 5 小时",
  lastSevenDays: "近 7 天",
  agyGroupGemini: "Gemini",
  agyGroupThirdParty: "Claude / GPT",
  codebuddyCreditsNote: "官方 CLI 未开放积分余额接口，请点上方查看",
  opencodeWindowNote: "云端 5h / 周限额请点右上角查看",
  dshBalance: "API 余额",
  dshBalanceNote: "填入 DeepSeek API Key 后自动显示账户余额",
};

const enUS: SessionStatusCopy = {
  menuTitle: "Session status",
  accountCredits: "CodeBuddy account credits",
  claimCredits: "Claim credits",
  buddyStation: "Buddy Station",
  desktopWorkBuddy: "WorkBuddy Desktop",
  readDesktopBalance: "Read WorkBuddy balance",
  firstDesktopReadHint: "Open your profile menu in WorkBuddy, then select “Read WorkBuddy balance” here.",
  desktopRefreshUnavailable: "Couldn’t refresh the balance. Showing the last reading from WorkBuddy Desktop. Open your profile menu in WorkBuddy, then refresh here.",
  balanceRefreshFailed: "Couldn’t refresh. Showing the last known balance.",
  balanceReadAt: (time) => `Last read ${time}`,
  dailyCredits: (amount) => `${amount} credits per day`,
  claimedToday: "Claimed today",
  claimToday: "Claim today’s gift",
  openWorkBuddy: "Open WorkBuddy",
  stationPath: "Open Buddy Station from the profile menu in WorkBuddy",
  stationInactive: "No active check-in campaign",
  growthRewards: "Growth task rewards",
  claimingCredits: "Claiming credits…",
  creditsClaimed: "Credits claimed",
  claimUnconfirmed: "Claim unconfirmed. Refresh to check.",
  rewardExpired: "This reward is no longer available",
  noCreditRewards: "No task credits to claim",
  rewardsUnavailable: "Credit rewards are unavailable",
  connectPortal: "Connect website account",
  portalPending: "Sign in with the same CodeBuddy account in the website window",
  lastTaskCharge: "Last task charge",
  localUsage: "Local usage",
  refreshUsage: "Refresh local usage",
  usageLoading: "Reading usage…",
  usageUnavailable: "Usage unavailable",
  noUsageRecords: "No usage recorded",
  contextRoom: "Context has room",
  contextHigh: "High context usage",
  compactingNow: "Compacting…",
  usedPercent: (percent, estimated) => `${estimated ? "Est. " : ""}${percent} used`,
  environment: "Environment",
  workspace: "Workspace",
  copyPath: "Copy path",
  pathCopied: "Copied",
  location: "Work location",
  folder: "Folder",
  engine: "Engine",
  model: "Model",
  autoModel: "Auto",
  context: "Context",
  compress: "Compress context",
  compressing: (seconds) => `Compressing… ${seconds}s`,
  compressHint:
    "Folds older turns into a summary and keeps the latest ones as they are. You can keep reading while it runs.",
  untilAutoCompact: (tokens) => `Auto-compacts in about ${tokens}`,
  engineContext: "Engine instructions and tools",
  compressAfterTurns: (keep) =>
    `Available after ${keep} turns; the latest ${keep} always stay as they are.`,
  compressProgressTurns: (turns, keep) =>
    `Turn ${turns}/${keep} · Available after ${keep} turns`,
  estimated: "est.",
  estimatedHint:
    "This engine does not report the real request size, so usage is estimated from the text.",
  viewAllOutputs: (count) => `View all ${count}`,
  compressUnavailable:
    "Context compression is not available for this conversation.",
  compressFailed: "Failed to compress context",
  tooFewTurns: (turns, keep) =>
    `Only ${turns} turns so far; the latest ${keep} are always kept, so there is nothing to fold yet.`,
  nothingToCompress: "Nothing to compress yet.",
  autoCompactSoon: "Close to the limit: older turns auto-compact at about 90%.",
  outputs: "Outputs",
  noOutputs: "No files produced in this conversation yet.",
  emptyOutputsShort: "None",
  scrollForMore: "Scroll down for more",
  openInPanel: "View and compress in the status panel",
  engineQuota: "Engine quota",
  creditsRemaining: "Credits left",
  todayUsed: "Used today",
  thisThreadUsed: "This thread",
  viewQuota: "Check quota",
  refreshQuota: "Refresh quota",
  quotaRemainingPercent: (percent) => `${percent}% left`,
  resetsAtShort: (time) => `Resets ${time}`,
  resetCreditsCount: (count) => `Reset credits ${count}`,
  apiKeyMode: "API Key mode",
  codexDisconnected: "Codex account not connected",
  connectAccount: "Connect",
  cliBalanceNote: "CLI has no balance API; open link above",
  tokenBreakdownTooltip: (input, output, requests) =>
    `In ${input} · Out ${output} · ${requests} req`,
  quotaWindowMinutes: (mins) => `${mins}m window`,
  quotaWindowHours: (hours) => `${hours}h window`,
  quotaWindowDays: (days) => `${days}d window`,
  personalCredits: "Personal credits",
  aiCredits: "AI Credits",
  openConsole: "Open console",
  fiveHourWindow: "5h limit",
  weeklyWindow: "Weekly",
  lastFiveHours: "Last 5h",
  lastSevenDays: "Last 7d",
  agyGroupGemini: "Gemini",
  agyGroupThirdParty: "Claude / GPT",
  codebuddyCreditsNote: "CLI has no credits API; check console above",
  opencodeWindowNote: "Check cloud 5h/weekly caps via link above",
  dshBalance: "API balance",
  dshBalanceNote: "Add a DeepSeek API key in Settings to show live balance",
};

const jaJP: SessionStatusCopy = {
  menuTitle: "セッションの状態",
  accountCredits: "CodeBuddy アカウントのクレジット",
  claimCredits: "クレジットを受け取る",
  buddyStation: "Buddy ステーション",
  desktopWorkBuddy: "この端末の WorkBuddy",
  readDesktopBalance: "WorkBuddy の残高を読み取る",
  firstDesktopReadHint: "WorkBuddy のプロフィールメニューを開き、ここで「WorkBuddy の残高を読み取る」を選んでください。",
  desktopRefreshUnavailable: "残高を更新できませんでした。デスクトップ版で前回取得した値を表示しています。WorkBuddy のプロフィールメニューを開き、ここで更新してください。",
  balanceRefreshFailed: "残高を更新できませんでした。前回取得した残高を表示しています。",
  balanceReadAt: (time) => `最終取得 ${time}`,
  dailyCredits: (amount) => `毎日 ${amount} クレジット`,
  claimedToday: "本日受け取り済み",
  claimToday: "本日のギフトを受け取る",
  openWorkBuddy: "WorkBuddy を開く",
  stationPath: "WorkBuddy のプロフィールから Buddy ステーションを開いてください",
  stationInactive: "現在開催されていません",
  growthRewards: "成長タスクの報酬",
  claimingCredits: "受け取り中…",
  creditsClaimed: "クレジットを受け取りました",
  claimUnconfirmed: "受け取り結果を確認できません。更新してください",
  rewardExpired: "この報酬は受け取れません",
  noCreditRewards: "受け取れるタスク報酬はありません",
  rewardsUnavailable: "報酬を取得できません",
  connectPortal: "公式アカウントを接続",
  portalPending: "公式サイトのウィンドウで同じ CodeBuddy アカウントにログインしてください",
  lastTaskCharge: "前回の消費クレジット",
  localUsage: "ローカル使用量",
  refreshUsage: "ローカル使用量を更新",
  usageLoading: "使用量を取得中…",
  usageUnavailable: "使用量を取得できません",
  noUsageRecords: "使用記録なし",
  contextRoom: "コンテキストに余裕あり",
  contextHigh: "コンテキスト使用量が高め",
  compactingNow: "圧縮中…",
  usedPercent: (percent, estimated) => `${estimated ? "推定 " : ""}${percent} 使用`,
  environment: "環境",
  workspace: "ワークスペース",
  copyPath: "パスをコピー",
  pathCopied: "コピー済み",
  location: "作業場所",
  folder: "フォルダ",
  engine: "エンジン",
  model: "モデル",
  autoModel: "自動",
  context: "コンテキスト",
  compress: "コンテキストを圧縮",
  compressing: (seconds) => `圧縮中… ${seconds}s`,
  compressHint:
    "古いやり取りを要約にまとめ、直近の数ターンはそのまま残します。圧縮中も会話を閲覧できます。",
  untilAutoCompact: (tokens) => `あと約 ${tokens} で自動圧縮`,
  engineContext: "エンジンの指示とツール",
  compressAfterTurns: (keep) =>
    `${keep} ターンを超えると圧縮できます。直近 ${keep} ターンは常にそのまま残ります。`,
  compressProgressTurns: (turns, keep) =>
    `現在 ${turns}/${keep} ターン · ${keep} ターン超で圧縮可能`,
  estimated: "推定",
  estimatedHint:
    "このエンジンは実際のリクエストサイズを報告しないため、使用量はテキスト量から推定しています。",
  viewAllOutputs: (count) => `すべて表示（${count}）`,
  compressUnavailable: "この会話ではコンテキストを圧縮できません。",
  compressFailed: "コンテキストの圧縮に失敗しました",
  tooFewTurns: (turns, keep) =>
    `まだ ${turns} ターンです。直近 ${keep} ターンはそのまま残すため、圧縮するものはありません。`,
  nothingToCompress: "まだ圧縮できる内容はありません。",
  autoCompactSoon:
    "上限が近づいています：約 90% で古いやり取りを自動圧縮します。",
  outputs: "成果物",
  noOutputs: "この会話ではまだファイルが作成されていません。",
  emptyOutputsShort: "なし",
  scrollForMore: "下にスクロールして続きを表示",
  openInPanel: "ステータスパネルで確認・圧縮",
  engineQuota: "エンジン残高",
  creditsRemaining: "残りクレジット",
  todayUsed: "今日の使用量",
  thisThreadUsed: "この会話",
  viewQuota: "残高を確認",
  refreshQuota: "残高を更新",
  quotaRemainingPercent: (percent) => `残り ${percent}%`,
  resetsAtShort: (time) => `${time} リセット`,
  resetCreditsCount: (count) => `リセット枠 ${count}`,
  apiKeyMode: "API Key モード",
  codexDisconnected: "Codex 未接続",
  connectAccount: "接続",
  cliBalanceNote: "CLI は残高未提供・右上から確認",
  tokenBreakdownTooltip: (input, output, requests) =>
    `入力 ${input} · 出力 ${output} · ${requests} 回`,
  quotaWindowMinutes: (mins) => `${mins}分枠`,
  quotaWindowHours: (hours) => `${hours}時間枠`,
  quotaWindowDays: (days) => `${days}日枠`,
  personalCredits: "個人クレジット",
  aiCredits: "AI Credits",
  openConsole: "公式サイト",
  fiveHourWindow: "5時間",
  weeklyWindow: "週間",
  lastFiveHours: "直近 5 時間",
  lastSevenDays: "直近 7 日",
  agyGroupGemini: "Gemini",
  agyGroupThirdParty: "Claude / GPT",
  codebuddyCreditsNote: "CLI は残高未公開のため公式サイトで確認",
  opencodeWindowNote: "クラウドの 5h/週間上限は右上から確認",
  dshBalance: "API 残高",
  dshBalanceNote: "設定で DeepSeek API キーを設定すると残高が表示されます",
};

const koKR: SessionStatusCopy = {
  menuTitle: "세션 상태",
  accountCredits: "CodeBuddy 계정 크레딧",
  claimCredits: "크레딧 받기",
  buddyStation: "Buddy 충전소",
  desktopWorkBuddy: "이 기기의 WorkBuddy",
  readDesktopBalance: "WorkBuddy 잔액 읽기",
  firstDesktopReadHint: "WorkBuddy에서 프로필 메뉴를 연 다음 여기에서 ‘WorkBuddy 잔액 읽기’를 선택하세요.",
  desktopRefreshUnavailable: "잔액을 새로 읽지 못했습니다. WorkBuddy 데스크톱에서 마지막으로 읽은 값을 표시합니다. WorkBuddy에서 프로필 메뉴를 연 다음 여기에서 새로 고침하세요.",
  balanceRefreshFailed: "잔액을 새로 고치지 못했습니다. 마지막으로 확인한 잔액을 표시합니다.",
  balanceReadAt: (time) => `마지막 조회 ${time}`,
  dailyCredits: (amount) => `매일 ${amount} 크레딧`,
  claimedToday: "오늘 수령 완료",
  claimToday: "오늘의 선물 받기",
  openWorkBuddy: "WorkBuddy 열기",
  stationPath: "WorkBuddy 프로필 메뉴에서 Buddy 충전소를 여세요",
  stationInactive: "진행 중인 출석 이벤트가 없습니다",
  growthRewards: "성장 과제 보상",
  claimingCredits: "크레딧 받는 중…",
  creditsClaimed: "크레딧을 받았습니다",
  claimUnconfirmed: "수령 결과를 확인하려면 새로 고침하세요",
  rewardExpired: "더 이상 받을 수 없는 보상입니다",
  noCreditRewards: "받을 수 있는 작업 크레딧이 없습니다",
  rewardsUnavailable: "받을 수 있는 크레딧을 확인할 수 없습니다",
  connectPortal: "공식 계정 연결",
  portalPending: "공식 사이트 창에서 동일한 CodeBuddy 계정으로 로그인하세요",
  lastTaskCharge: "지난 작업 사용 크레딧",
  localUsage: "로컬 사용량",
  refreshUsage: "로컬 사용량 새로고침",
  usageLoading: "사용량을 읽는 중…",
  usageUnavailable: "사용량을 불러올 수 없음",
  noUsageRecords: "사용 기록 없음",
  contextRoom: "컨텍스트 여유 있음",
  contextHigh: "컨텍스트 사용량 높음",
  compactingNow: "압축 중…",
  usedPercent: (percent, estimated) => `${estimated ? "예상 " : ""}${percent} 사용`,
  environment: "환경",
  workspace: "작업 공간",
  copyPath: "경로 복사",
  pathCopied: "복사됨",
  location: "작업 위치",
  folder: "폴더",
  engine: "엔진",
  model: "모델",
  autoModel: "자동",
  context: "컨텍스트",
  compress: "컨텍스트 압축",
  compressing: (seconds) => `압축 중… ${seconds}s`,
  compressHint:
    "이전 대화를 요약으로 접고 최근 몇 턴은 그대로 둡니다. 압축 중에도 대화를 볼 수 있습니다.",
  untilAutoCompact: (tokens) => `약 ${tokens} 후 자동 압축`,
  engineContext: "엔진 지시와 도구",
  compressAfterTurns: (keep) =>
    `${keep}턴을 넘으면 압축할 수 있습니다. 최근 ${keep}턴은 항상 그대로 둡니다.`,
  compressProgressTurns: (turns, keep) =>
    `현재 ${turns}/${keep}턴 · ${keep}턴 초과 시 압축 가능`,
  estimated: "추정",
  estimatedHint:
    "이 엔진은 실제 요청 크기를 알려 주지 않아 사용량을 텍스트 양으로 추정합니다.",
  viewAllOutputs: (count) => `모두 보기 (${count})`,
  compressUnavailable: "이 대화에서는 컨텍스트를 압축할 수 없습니다.",
  compressFailed: "컨텍스트 압축에 실패했습니다",
  tooFewTurns: (turns, keep) =>
    `아직 ${turns}턴뿐입니다. 최근 ${keep}턴은 그대로 두므로 압축할 내용이 없습니다.`,
  nothingToCompress: "아직 압축할 내용이 없습니다.",
  autoCompactSoon:
    "한도에 가까워졌습니다: 약 90%에서 이전 대화를 자동 압축합니다.",
  outputs: "산출물",
  noOutputs: "이 대화에서 아직 만든 파일이 없습니다.",
  emptyOutputsShort: "없음",
  scrollForMore: "아래로 스크롤하여 더 보기",
  openInPanel: "상태 패널에서 보기·압축",
  engineQuota: "엔진 한도",
  creditsRemaining: "남은 크레딧",
  todayUsed: "오늘 사용량",
  thisThreadUsed: "이 대화",
  viewQuota: "한도 확인",
  refreshQuota: "한도 새로고침",
  quotaRemainingPercent: (percent) => `${percent}% 남음`,
  resetsAtShort: (time) => `${time} 초기화`,
  resetCreditsCount: (count) => `초기화 크레딧 ${count}`,
  apiKeyMode: "API Key 모드",
  codexDisconnected: "Codex 계정 미연결",
  connectAccount: "연결",
  cliBalanceNote: "CLI 잔액 미제공 · 우상단에서 확인",
  tokenBreakdownTooltip: (input, output, requests) =>
    `입력 ${input} · 출력 ${output} · ${requests}회 요청`,
  quotaWindowMinutes: (mins) => `${mins}분 창`,
  quotaWindowHours: (hours) => `${hours}시간 창`,
  quotaWindowDays: (days) => `${days}일 창`,
  personalCredits: "개인 크레딧",
  aiCredits: "AI Credits",
  openConsole: "콘솔 열기",
  fiveHourWindow: "5시간",
  weeklyWindow: "주간",
  lastFiveHours: "최근 5시간",
  lastSevenDays: "최근 7일",
  agyGroupGemini: "Gemini",
  agyGroupThirdParty: "Claude / GPT",
  codebuddyCreditsNote: "CLI는 크레딧 조회 미지원 · 콘솔에서 확인",
  opencodeWindowNote: "클라우드 5h/주간 한도는 우상단에서 확인",
  dshBalance: "API 잔액",
  dshBalanceNote: "설정에서 DeepSeek API 키를 저장하면 잔액이 표시됩니다",
};

export function sessionStatusCopy(locale: string): SessionStatusCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
