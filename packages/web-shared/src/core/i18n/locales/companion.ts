/** Localized copy for the synchronized Echo companion pet (小怪兽 / echo-imp). */

export type CompanionLocaleStatusKey =
  | "idle"
  | "pending"
  | "running"
  | "thinking"
  | "verifying"
  | "repairing"
  | "waiting_approval"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled"
  | "disconnected"
  | "offline"
  | "signed_out"
  | "unknown"
  | "continuityApproval";

export interface CompanionCopy {
  previousRoles: string;
  resultTitle: string;
  receipts: string;
  resumeCheckpoint: string;
  recoveryRequested: string;
  savedCheckpoint: (id: string) => string;
  approvalExpired: string;
  takeOverTask: string;
  takeOverAndResume: string;
  recordedSteps: (n: number) => string;
  nextRoles: string;
  assignTo: string;
  roster: string;
  handoff: string;
  handoffHint: string;
  coordinating: (names: string[], count: number) => string;
  thinking: string;
  roleTags: Record<"eve" | "kane" | "luna" | "raven" | "zero" | "leon" | "shion" | "noah", string>;
  taskStickers: Record<"received" | "awaiting-approval" | "done", string>;
  statusLabels: Record<CompanionLocaleStatusKey, string>;
  wakeLabel: (name: string) => string;
  wakeTitle: (name: string) => string;
  menuAriaLabel: string;
  triggerAriaLabel: (name: string, status: string, meta?: string) => string;
  triggerTitle: (name: string, meta?: string) => string;
  chatWith: (name: string) => string;
  handleContinuity: (count: number) => string;
  switchRole: string;
  executionEngine: string;
  unavailableSuffix: string;
  resetPosition: string;
  resetPosDone: string;
  hideCompanion: string;
  characterAlt: (name: string) => string;
  petOnline: string;
  petHidden: string;
  petWakeHint: string;
  petGreetHint: string;
  settingsTitle: string;
  settingsDesc: string;
  nicknameLabel: string;
  nicknamePlaceholder: string;
  nicknameHint: string;
  visibleLabel: string;
  visibleDesc: string;
  visibleElectronDesc: string;
  resetPosLabel: string;
  openChatLabel: string;
}

const zhCN: CompanionCopy = {
  takeOverTask: "接手已中断的任务",
  takeOverAndResume: "接手并从检查点继续",
  recordedSteps: n => `已记录 ${n} 个执行步骤`,
  resultTitle: "本次任务结果", receipts: "执行回执", resumeCheckpoint: "从检查点继续", recoveryRequested: "已请求继续",
  savedCheckpoint: (id) => `已保存检查点 ${id}`, approvalExpired: "审批已过期",
  previousRoles: "向前浏览角色", nextRoles: "向后浏览角色",
  handoff: "转交/拉群", handoffHint: "转交角色或拉起小组",
  assignTo: "派给", roster: "团队值班表", thinking: "Echo 小怪兽正在思考并调配团队资源…",
  coordinating: (names, count) => `小怪兽正在协调 ${names.join("、")} 并行处理中（${count} 项）…`,
  roleTags: { eve: "办公", kane: "工程", luna: "内容", raven: "自动化", zero: "科研", leon: "管家", shion: "电商", noah: "战略" },
  taskStickers: { received: "接住了", "awaiting-approval": "等你拍板", done: "搞定" },
  statusLabels: {
    idle: "我在，点我聊聊",
    pending: "正在排队",
    running: "正在处理",
    thinking: "正在思考",
    verifying: "正在核验",
    repairing: "正在修复",
    waiting_approval: "需要你确认",
    paused: "任务已暂停",
    completed: "任务已完成",
    failed: "任务未完成",
    cancelled: "任务已停止",
    disconnected: "任务连接已中断",
    offline: "正在重新连接",
    signed_out: "登录后陪你工作",
    unknown: "正在同步状态",
    continuityApproval: "跨设备待确认",
  },
  wakeLabel: (name) => `唤醒 ${name}`,
  wakeTitle: (name) => `唤醒桌面宠物 ${name}`,
  menuAriaLabel: "打开桌宠菜单",
  triggerAriaLabel: (name, status, meta) =>
    `和 ${name} 聊聊，${status}${meta ? `，${meta}` : ""}；可拖动移动`,
  triggerTitle: (name, meta) =>
    `${meta ? `${meta} · ` : ""}点击与 ${name} 对话 · 可拖动 · 右键菜单`,
  chatWith: (name) => `和 ${name} 聊聊`,
  handleContinuity: (count) => `处理跨设备待确认 (${count})`,
  switchRole: "切换角色",
  executionEngine: "执行引擎",
  unavailableSuffix: " (未就绪)",
  resetPosition: "重设宠物位置",
  resetPosDone: "已恢复桌宠默认位置",
  hideCompanion: "收起桌宠",
  characterAlt: (name) => `${name} 小怪兽`,
  petOnline: "桌宠在线",
  petHidden: "桌宠已收起",
  petWakeHint: "桌宠与当前助手同步，点击唤醒",
  petGreetHint: "桌宠与当前助手已同步，点击打个招呼",
  settingsTitle: "桌面宠物（小怪兽）",
  settingsDesc: "当前助手与 AI OS 桌面宠物同源，昵称、形象与实时状态保持同步。",
  nicknameLabel: "宠物昵称",
  nicknamePlaceholder: "Echo",
  nicknameHint: "修改后同步更新助手标题与桌面宠物。",
  visibleLabel: "显示桌面悬浮宠物",
  visibleDesc: "在页面角落显示小怪兽悬浮桌宠，点击随时回到当前助手对话。",
  visibleElectronDesc: "已由桌面客户端托管悬浮桌宠，状态与当前助手实时同步。",
  resetPosLabel: "重置桌宠位置",
  openChatLabel: "进入对话",
};

const enUS: CompanionCopy = {
  takeOverTask: "Take over interrupted task",
  takeOverAndResume: "Take over and resume from checkpoint",
  recordedSteps: n => `${n} execution steps recorded`,
  resultTitle: "Task result", receipts: "Execution receipts", resumeCheckpoint: "Resume from checkpoint", recoveryRequested: "Resume requested",
  savedCheckpoint: (id) => `Saved checkpoint ${id}`, approvalExpired: "Approval expired",
  previousRoles: "Show previous roles", nextRoles: "Show more roles",
  handoff: "Handoff", handoffHint: "Hand off to a specialist or team",
  assignTo: "Assign to", roster: "Team roster", thinking: "Echo is working on your request…",
  coordinating: (names, count) => `Echo is coordinating ${count} ${count === 1 ? "task" : "tasks"} with ${names.join(", ")}…`,
  roleTags: { eve: "Office", kane: "Engineering", luna: "Content", raven: "Automation", zero: "Research", leon: "Systems", shion: "Commerce", noah: "Strategy" },
  taskStickers: { received: "On it!", "awaiting-approval": "Ready for your approval", done: "All done!" },
  statusLabels: {
    idle: "Here with you — click to chat",
    pending: "Queued",
    running: "Working",
    thinking: "Thinking",
    verifying: "Verifying",
    repairing: "Repairing",
    waiting_approval: "Needs confirmation",
    paused: "Paused",
    completed: "Completed",
    failed: "Needs attention",
    cancelled: "Stopped",
    disconnected: "Connection lost",
    offline: "Reconnecting",
    signed_out: "Sign in to chat",
    unknown: "Syncing status",
    continuityApproval: "Pending device confirmation",
  },
  wakeLabel: (name) => `Wake ${name}`,
  wakeTitle: (name) => `Show desktop pet ${name}`,
  menuAriaLabel: "Open pet menu",
  triggerAriaLabel: (name, status, meta) =>
    `Chat with ${name}, ${status}${meta ? `, ${meta}` : ""}; drag to move`,
  triggerTitle: (name, meta) =>
    `${meta ? `${meta} · ` : ""}Click to chat with ${name} · Drag to move · Right-click menu`,
  chatWith: (name) => `Chat with ${name}`,
  handleContinuity: (count) => `Review device approvals (${count})`,
  switchRole: "Switch role",
  executionEngine: "Execution engine",
  unavailableSuffix: " (unavailable)",
  resetPosition: "Reset pet position",
  resetPosDone: "Pet position reset",
  hideCompanion: "Hide pet",
  characterAlt: (name) => `${name} desktop pet`,
  petOnline: "Pet synced",
  petHidden: "Pet hidden",
  petWakeHint: "Synced with desktop pet — click to show",
  petGreetHint: "Synced with desktop pet — click to say hi",
  settingsTitle: "Desktop Pet (Little Monster)",
  settingsDesc:
    "Echo shares the same pet identity with AI OS — name, avatar, and live state stay synced.",
  nicknameLabel: "Pet nickname",
  nicknamePlaceholder: "Echo",
  nicknameHint: "Updates the assistant header and floating pet together.",
  visibleLabel: "Show floating desktop pet",
  visibleDesc:
    "Keep the floating pet in the workspace; click it anytime to return to Echo.",
  visibleElectronDesc:
    "Managed by the desktop window and synced live with Echo.",
  resetPosLabel: "Reset position",
  openChatLabel: "Open chat",
};

const jaJP: CompanionCopy = {
  takeOverTask: "中断したタスクを引き継ぐ",
  takeOverAndResume: "引き継いでチェックポイントから再開",
  recordedSteps: n => `実行記録 ${n} 件`,
  resultTitle: "今回のタスク結果", receipts: "実行記録", resumeCheckpoint: "チェックポイントから再開", recoveryRequested: "再開をリクエストしました",
  savedCheckpoint: (id) => `保存済みチェックポイント ${id}`, approvalExpired: "承認期限が切れました",
  previousRoles: "前の担当者を表示", nextRoles: "次の担当者を表示",
  handoff: "引き継ぎ", handoffHint: "担当者またはチームに引き継ぐ",
  assignTo: "担当", roster: "チーム一覧", thinking: "Echo が依頼に取り組んでいます…",
  coordinating: (names, count) => `Echo が ${names.join("・")} と ${count} 件のタスクを進めています…`,
  roleTags: { eve: "事務", kane: "開発", luna: "制作", raven: "自動化", zero: "研究", leon: "システム", shion: "通販", noah: "戦略" },
  taskStickers: { received: "任せて！", "awaiting-approval": "承認をお願いします", done: "できたよ！" },
  statusLabels: {
    idle: "ここにいるよ、クリックで会話",
    pending: "待機中",
    running: "処理中",
    thinking: "考え中",
    verifying: "検証中",
    repairing: "修復中",
    waiting_approval: "確認が必要です",
    paused: "一時停止中",
    completed: "完了しました",
    failed: "未完了",
    cancelled: "停止しました",
    disconnected: "接続が切れました",
    offline: "再接続中",
    signed_out: "ログインして会話",
    unknown: "状態を同期中",
    continuityApproval: "他デバイス確認待ち",
  },
  wakeLabel: (name) => `${name} を呼び出す`,
  wakeTitle: (name) => `デスクトップペット ${name} を表示`,
  menuAriaLabel: "ペットメニューを開く",
  triggerAriaLabel: (name, status, meta) =>
    `${name} と話す、${status}${meta ? `、${meta}` : ""}；ドラッグで移動`,
  triggerTitle: (name, meta) =>
    `${meta ? `${meta} · ` : ""}クリックで ${name} と会話 · ドラッグで移動 · 右クリックでメニュー`,
  chatWith: (name) => `${name} と話す`,
  handleContinuity: (count) => `デバイス確認を処理 (${count})`,
  switchRole: "ロールを切り替え",
  executionEngine: "実行エンジン",
  unavailableSuffix: " (未準備)",
  resetPosition: "位置をリセット",
  resetPosDone: "ペットの位置をリセットしました",
  hideCompanion: "ペットをしまう",
  characterAlt: (name) => `${name} デスクトップペット`,
  petOnline: "ペット同期中",
  petHidden: "ペット非表示",
  petWakeHint: "アシスタントと同期中・クリックで表示",
  petGreetHint: "アシスタントと同期中・クリックであいさつ",
  settingsTitle: "デスクトップペット（小怪獣）",
  settingsDesc:
    "Echo は AI OS のデスクトップペットと同一の存在です。名前・姿・状態がリアルタイム同期されます。",
  nicknameLabel: "ペットの名前",
  nicknamePlaceholder: "Echo",
  nicknameHint: "アシスタントの見出しとフローティングペットを同時に更新します。",
  visibleLabel: "フローティングペットを表示",
  visibleDesc:
    "ワークスペースにペットを表示し、クリックで Echo との会話へ戻ります。",
  visibleElectronDesc:
    "デスクトップアプリのウィンドウで表示し、状態はリアルタイム同期されます。",
  resetPosLabel: "位置をリセット",
  openChatLabel: "会話を開く",
};

const koKR: CompanionCopy = {
  takeOverTask: "중단된 작업 인계받기",
  takeOverAndResume: "작업을 인계받고 체크포인트에서 재개",
  recordedSteps: n => `실행 단계 ${n}개 기록됨`,
  resultTitle: "이번 작업 결과", receipts: "실행 기록", resumeCheckpoint: "체크포인트에서 계속", recoveryRequested: "재개 요청 완료",
  savedCheckpoint: (id) => `저장된 체크포인트 ${id}`, approvalExpired: "승인 기한 만료",
  previousRoles: "이전 담당자 보기", nextRoles: "다음 담당자 보기",
  handoff: "인계", handoffHint: "담당자 또는 팀에 인계하기",
  assignTo: "담당자", roster: "팀 명단", thinking: "Echo가 요청을 처리하고 있어요…",
  coordinating: (names, count) => `Echo가 ${names.join(", ")} 팀원과 작업 ${count}건을 진행하고 있어요…`,
  roleTags: { eve: "사무", kane: "엔지니어링", luna: "콘텐츠", raven: "자동화", zero: "연구", leon: "시스템", shion: "커머스", noah: "전략" },
  taskStickers: { received: "맡겨 주세요!", "awaiting-approval": "승인해 주세요", done: "다 됐어요!" },
  statusLabels: {
    idle: "여기 있어요, 눌러서 대화하기",
    pending: "대기 중",
    running: "작업 중",
    thinking: "생각 중",
    verifying: "검증 중",
    repairing: "복구 중",
    waiting_approval: "확인 필요",
    paused: "일시 정지됨",
    completed: "완료됨",
    failed: "완료되지 않음",
    cancelled: "중단됨",
    disconnected: "연결 끊김",
    offline: "다시 연결 중",
    signed_out: "로그인 후 대화하기",
    unknown: "상태 동기화 중",
    continuityApproval: "기기 간 확인 대기",
  },
  wakeLabel: (name) => `${name} 부르기`,
  wakeTitle: (name) => `데스크톱 펫 ${name} 표시`,
  menuAriaLabel: "펫 메뉴 열기",
  triggerAriaLabel: (name, status, meta) =>
    `${name}와 대화, ${status}${meta ? `, ${meta}` : ""}; 드래그하여 이동`,
  triggerTitle: (name, meta) =>
    `${meta ? `${meta} · ` : ""}클릭해 ${name}와 대화 · 드래그 이동 · 우클릭 메뉴`,
  chatWith: (name) => `${name}와 대화하기`,
  handleContinuity: (count) => `기기 확인 처리 (${count})`,
  switchRole: "역할 전환",
  executionEngine: "실행 엔진",
  unavailableSuffix: " (준비되지 않음)",
  resetPosition: "위치 초기화",
  resetPosDone: "펫 위치를 초기화했어요",
  hideCompanion: "펫 숨기기",
  characterAlt: (name) => `${name} 데스크톱 펫`,
  petOnline: "펫 동기화됨",
  petHidden: "펫 숨김",
  petWakeHint: "어시스턴트와 동기화됨 · 클릭해 표시",
  petGreetHint: "어시스턴트와 동기화됨 · 클릭해 인사",
  settingsTitle: "데스크톱 펫 (꼬마 몬스터)",
  settingsDesc:
    "Echo는 AI OS 데스크톱 펫과 같은 존재로, 이름·모습·실시간 상태가 동기화됩니다.",
  nicknameLabel: "펫 별명",
  nicknamePlaceholder: "Echo",
  nicknameHint: "어시스턴트 제목과 플로팅 펫 이름을 함께 바꿉니다.",
  visibleLabel: "플로팅 데스크톱 펫 표시",
  visibleDesc:
    "작업 공간에 펫을 띄워 두고 클릭하면 언제든 Echo 대화로 돌아옵니다.",
  visibleElectronDesc:
    "데스크톱 앱 창에서 관리되며 실시간 상태가 동기화됩니다.",
  resetPosLabel: "위치 초기화",
  openChatLabel: "대화 열기",
};

export function companionCopy(locale: string): CompanionCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}

export function statusLabelFor(
  copy: CompanionCopy,
  status: string,
  phase?: "thinking" | "working",
): string {
  if (status === "running" && phase === "thinking") {
    return copy.statusLabels.thinking;
  }
  switch (status) {
    case "pending":
    case "running":
    case "thinking":
    case "verifying":
    case "repairing":
    case "waiting_approval":
    case "paused":
    case "completed":
    case "failed":
    case "cancelled":
    case "disconnected":
    case "offline":
    case "signed_out":
    case "unknown":
    case "idle":
      return copy.statusLabels[status];
    default:
      return copy.statusLabels.idle;
  }
}
