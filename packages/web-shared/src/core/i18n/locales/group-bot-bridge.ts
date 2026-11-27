export interface GroupBotBridgeCopy {
  triggerLabel: string;
  dialogTitle: string;
  dialogDescription: string;
  presetLabel: string;
  presetCustom: string;
  nameLabel: string;
  namePlaceholder: string;
  grantLabel: string;
  grantFromJoin: string;
  grantSummary: string;
  grantAll: string;
  webhookLabel: string;
  webhookPlaceholder: string;
  webhookHint: string;
  createButton: string;
  creatingButton: string;
  createdBanner: string;
  copyPromptButton: string;
  copyCodeButton: string;
  copiedToast: string;
  pairCodeLabel: string;
  activeListTitle: string;
  emptyList: string;
  loadingList: string;
  statusPending: string;
  statusActive: string;
  statusRevoked: string;
  webhookTag: string;
  revokeButton: string;
  revokedToast: string;
  createFailed: string;
  revokeFailed: string;
  bringAgentsTitle: string;
  bringAgentsHint: string;
  bringAgentsEmpty: string;
  inviteBringAgentHint: string;
  joinedWithAgentsToast: (teamName: string, count: number) => string;
}

const GROUP_BOT_BRIDGE_COPY: Record<
  "zh" | "en" | "ja" | "ko",
  GroupBotBridgeCopy
> = {
  zh: {
    triggerLabel: "连接外部 Bot",
    dialogTitle: "连接外部 Bot（Grok Bot / Claude / OpenClaw）",
    dialogDescription:
      "生成一次性入群配对指令。把指令发给外部 Bot，对方按协议配对后即可作为 @点名 成员加入当前群聊，并受历史权限边界隔离。",
    presetLabel: "快捷模板",
    presetCustom: "自定义 Bot",
    nameLabel: "Bot 名称",
    namePlaceholder: "例如：Grok Bot",
    grantLabel: "历史上下文权限",
    grantFromJoin: "仅入群后（推荐，不泄露过往对话）",
    grantSummary: "仅授权摘要",
    grantAll: "全部历史消息",
    webhookLabel: "Webhook 回调地址（可选）",
    webhookPlaceholder: "https://your-bot.example/echo-webhook",
    webhookHint:
      "留空则采用拉取模式（Bot 定期调用 /api/bot-bridge/messages）；填写后每次 @点名 会即时推送签名事件。",
    createButton: "生成入群指令",
    creatingButton: "生成中…",
    createdBanner: "已生成配对指令，复制下方内容发给你的外部 Bot：",
    copyPromptButton: "复制完整指令",
    copyCodeButton: "仅复制配对码",
    copiedToast: "已复制到剪贴板",
    pairCodeLabel: "一次性配对码",
    activeListTitle: "当前群内的外部 Bot",
    emptyList: "暂未连接外部 Bot。",
    loadingList: "正在加载外部 Bot…",
    statusPending: "待配对",
    statusActive: "已连接",
    statusRevoked: "已断开",
    webhookTag: "Webhook",
    revokeButton: "断开",
    revokedToast: "已断开外部 Bot",
    createFailed: "生成外部 Bot 指令失败",
    revokeFailed: "断开外部 Bot 失败",
    bringAgentsTitle: "顺带带上我的 AI 进群（可选）",
    bringAgentsHint:
      "选中后将以「仅入群后可见（from_join）」权限随你一起加入协作，最多选 3 位。",
    bringAgentsEmpty: "暂无可用的个人 AI",
    inviteBringAgentHint:
      "受邀的正式成员可在加入页顺带带上自己的 AI 助手共同协作。",
    joinedWithAgentsToast: (teamName, count) =>
      `已加入「${teamName}」，并同步带入 ${count} 位 AI 助手`,
  },
  en: {
    triggerLabel: "Connect external bot",
    dialogTitle: "Connect External Bot (Grok Bot / Claude / OpenClaw)",
    dialogDescription:
      "Issue a single-use pairing instruction. Paste it to your external bot so it can join this group via @mention under explicit ContextGrant isolation.",
    presetLabel: "Quick presets",
    presetCustom: "Custom bot",
    nameLabel: "Bot name",
    namePlaceholder: "e.g. Grok Bot",
    grantLabel: "History access scope",
    grantFromJoin: "From join onward (recommended)",
    grantSummary: "Authorized summary only",
    grantAll: "Full thread history",
    webhookLabel: "Webhook URL (optional)",
    webhookPlaceholder: "https://your-bot.example/echo-webhook",
    webhookHint:
      "Leave empty for pull mode (/api/bot-bridge/messages), or set an HTTPS endpoint to push signed @mention wake-ups.",
    createButton: "Generate pairing prompt",
    creatingButton: "Generating…",
    createdBanner: "Pairing instruction ready — send this prompt to your bot:",
    copyPromptButton: "Copy full prompt",
    copyCodeButton: "Copy code only",
    copiedToast: "Copied to clipboard",
    pairCodeLabel: "Single-use code",
    activeListTitle: "External bots in this thread",
    emptyList: "No external bots connected yet.",
    loadingList: "Loading external bots…",
    statusPending: "Pending pair",
    statusActive: "Connected",
    statusRevoked: "Revoked",
    webhookTag: "Webhook",
    revokeButton: "Disconnect",
    revokedToast: "Disconnected external bot",
    createFailed: "Could not create bot bridge",
    revokeFailed: "Could not disconnect bot bridge",
    bringAgentsTitle: "Bring my AI assistants along (optional)",
    bringAgentsHint:
      "Selected assistants join with from-join history scope (max 3).",
    bringAgentsEmpty: "No personal AI assistants available",
    inviteBringAgentHint:
      "Invited members can also bring their own AI assistants when joining.",
    joinedWithAgentsToast: (teamName, count) =>
      `Joined "${teamName}" with ${count} AI assistant(s)`,
  },
  ja: {
    triggerLabel: "外部 Bot を接続",
    dialogTitle: "外部 Bot を接続（Grok Bot / Claude / OpenClaw）",
    dialogDescription:
      "使い捨てのペアリング指示を生成します。外部 Bot に送信すると、ContextGrant で履歴範囲を制限したまま @メンション メンバーとして参加できます。",
    presetLabel: "プリセット",
    presetCustom: "カスタム Bot",
    nameLabel: "Bot 名",
    namePlaceholder: "例：Grok Bot",
    grantLabel: "履歴閲覧権限",
    grantFromJoin: "参加後のみ（推奨）",
    grantSummary: "要約のみ許可",
    grantAll: "すべての履歴",
    webhookLabel: "Webhook URL（任意）",
    webhookPlaceholder: "https://your-bot.example/echo-webhook",
    webhookHint:
      "空欄の場合はポーリング型、入力すると @メンション 時に署名付き Webhook を送信します。",
    createButton: "接続指示を作成",
    creatingButton: "作成中…",
    createdBanner: "接続指示が作成されました。外部 Bot に送信してください：",
    copyPromptButton: "指示をコピー",
    copyCodeButton: "コードのみコピー",
    copiedToast: "クリップボードにコピーしました",
    pairCodeLabel: "ワンタイムコード",
    activeListTitle: "このグループの外部 Bot",
    emptyList: "接続済みの外部 Bot はありません。",
    loadingList: "読み込み中…",
    statusPending: "ペアリング待ち",
    statusActive: "接続済み",
    statusRevoked: "切断済み",
    webhookTag: "Webhook",
    revokeButton: "切断",
    revokedToast: "外部 Bot を切断しました",
    createFailed: "接続指示の作成に失敗しました",
    revokeFailed: "切断に失敗しました",
    bringAgentsTitle: "自分の AI も一緒に参加させる（任意）",
    bringAgentsHint:
      "選択した AI は「参加後から閲覧可能（from_join）」権限で参加します（最大 3 件）。",
    bringAgentsEmpty: "利用可能な AI がありません",
    inviteBringAgentHint:
      "招待されたメンバーは参加時に自分の AI アシスタントも帯同できます。",
    joinedWithAgentsToast: (teamName, count) =>
      `「${teamName}」に参加し、${count} 体の AI を追加しました`,
  },
  ko: {
    triggerLabel: "외부 Bot 연결",
    dialogTitle: "외부 Bot 연결 (Grok Bot / Claude / OpenClaw)",
    dialogDescription:
      "일회용 페어링 지침을 생성합니다. 외부 Bot에 전달하면 ContextGrant 기록 격리를 유지한 채 @멘션 멤버로 참여합니다.",
    presetLabel: "빠른 프리셋",
    presetCustom: "사용자 지정 Bot",
    nameLabel: "Bot 이름",
    namePlaceholder: "예: Grok Bot",
    grantLabel: "대화 기록 권한",
    grantFromJoin: "참여 이후만 (권장)",
    grantSummary: "승인된 요약만",
    grantAll: "전체 기록",
    webhookLabel: "Webhook URL (선택)",
    webhookPlaceholder: "https://your-bot.example/echo-webhook",
    webhookHint:
      "비워 두면 폴링 모드로 동작하며, 입력 시 @멘션마다 서명된 웹훅을 전송합니다.",
    createButton: "연결 지침 생성",
    creatingButton: "생성 중…",
    createdBanner: "지침이 생성되었습니다. 외부 Bot에 아래 내용을 전달하세요:",
    copyPromptButton: "전체 지침 복사",
    copyCodeButton: "코드만 복사",
    copiedToast: "클립보드에 복사되었습니다",
    pairCodeLabel: "일회용 코드",
    activeListTitle: "이 그룹의 외부 Bot",
    emptyList: "연결된 외부 Bot이 없습니다.",
    loadingList: "불러오는 중…",
    statusPending: "페어링 대기",
    statusActive: "연결됨",
    statusRevoked: "연결 해제됨",
    webhookTag: "Webhook",
    revokeButton: "연결 해제",
    revokedToast: "외부 Bot 연결을 해제했습니다",
    createFailed: "연결 지침 생성 실패",
    revokeFailed: "연결 해제 실패",
    bringAgentsTitle: "내 AI도 함께 데려가기 (선택)",
    bringAgentsHint:
      "선택한 AI는 '참여 이후만 보기(from_join)' 권한으로 함께 합류합니다(최대 3개).",
    bringAgentsEmpty: "사용 가능한 개인 AI 없음",
    inviteBringAgentHint:
      "초대받은 멤버는 참여 페이지에서 자신의 AI 어시스턴트도 함께 데려올 수 있습니다.",
    joinedWithAgentsToast: (teamName, count) =>
      `"${teamName}"에 참여하고 AI ${count}개를 함께 추가했습니다`,
  },
};

export function groupBotBridgeCopy(locale: string): GroupBotBridgeCopy {
  const code = (locale || "en").slice(0, 2).toLowerCase();
  if (code === "zh") return GROUP_BOT_BRIDGE_COPY.zh;
  if (code === "ja") return GROUP_BOT_BRIDGE_COPY.ja;
  if (code === "ko") return GROUP_BOT_BRIDGE_COPY.ko;
  return GROUP_BOT_BRIDGE_COPY.en;
}
