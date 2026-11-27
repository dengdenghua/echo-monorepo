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
