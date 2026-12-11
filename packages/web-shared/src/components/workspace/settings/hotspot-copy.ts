import type { Locale } from "@/core/i18n";

export interface HotspotSharingCopy {
  sectionLabel: string;
  title: string;
  subtitle: string;
  modeAriaLabel: string;
  personalModeTitle: string;
  personalModeDescription: string;
  teamModeTitle: string;
  teamModeDescription: string;
  teamAdminOnlyHint: string;
  connect: {
    ariaLabel: string;
    personalHeading: string;
    personalSubheading: string;
    summaryTitle: string;
    summaryHint: string;
    pasteFromClipboard: string;
    pasteSuccess: string;
    pasteInvalid: string;
    pasteClipboardUnsupported: string;
    connectionNameLabel: string;
    defaultConnectionName: string;
    baseUrlLabel: string;
    baseUrlPlaceholder: string;
    tokenLabel: string;
    urlHint: string;
    verifyButton: string;
    busy: string;
    noModelsNotice: string;
    hotspotModelLabel: string;
    addButton: string;
    addedStatus: (name: string) => string;
    routeErrorFallback: string;
    connectFailedFallback: string;
  };
  host: {
    toggleTitle: string;
    collapse: string;
    manage: string;
    statusActive: (port: number) => string;
    statusInactive: string;
    intro: string;
    turnOff: string;
    turnOn: string;
    remoteEngineLabel: string;
    opencodeHint: string;
    addLocalRole: (engineLabel: string) => string;
    colleagueNameLabel: string;
    hoursLabel: string;
    limitLabel: string;
    allowedModelsSummary: (count: number) => string;
    allowedModelsHint: string;
    quotaHint: string;
    createInvite: string;
    invitationTitle: string;
    tokenFieldLabel: string;
    copyCredentials: string;
    copied: string;
    taskUrlPrefix: string;
    baseUrlPrefix: string;
    tunnelHint: (port: number) => string;
    sshCommandLabel: string;
    copySshCommand: string;
    guestPortLabel: string;
    copyCodexConfig: string;
    modelIdLabel: string;
    copyOpenCodeConfig: string;
    configNote: (port: number) => string;
    activeMembersHeading: (count: number) => string;
    historyMembersSummary: (count: number) => string;
    statusValid: string;
    statusExpired: string;
    statusRevoked: string;
    remainingHours: (hours: number) => string;
    remainingMinutes: (minutes: number) => string;
    unrestrictedModels: string;
    allowedModelsTag: (models: string[]) => string;
    renewButton: string;
    revokeButton: string;
    usageSummaryTitle: string;
    usageStatsLine: (total: number, ok: number, tokens: number) => string;
    usageShowRecent: string;
    readStatusFailed: string;
    actionFailed: string;
  };
}

const ZH_CN: HotspotSharingCopy = {
  sectionLabel: "模型共享",
  title: "模型共享",
  subtitle: "连接同事或团队提供的模型，在自己的 ECHO AI 中使用。",
  modeAriaLabel: "共享方式",
  personalModeTitle: "个人共享",
  personalModeDescription: "连接同事的模型，或分享自己的模型",
  teamModeTitle: "团队模型",
  teamModeDescription: "使用团队统一配置的模型与成员授权",
  teamAdminOnlyHint:
    "团队模型由这台电脑的管理员配置。需要使用时，请让管理员在设置里连接团队网关。",
  connect: {
    ariaLabel: "Echo 模型热点",
    personalHeading: "个人共享",
    personalSubheading:
      "共享模型额度，或连接同事的热点。会话和本地工具继续在各自的 ECHO AI 中运行。",
    summaryTitle: "连接共享模型",
    summaryHint:
      "填写同事提供的模型地址与邀请凭证，或直接粘贴连接资料 JSON，先验证可用模型，再添加。",
    pasteFromClipboard: "粘贴连接资料自动填入",
    pasteSuccess: "已从连接资料中自动填入地址和凭证。",
    pasteInvalid: "未能识别剪贴板中的连接资料，请确认包含模型地址或访问凭证。",
    pasteClipboardUnsupported: "当前环境不支持读取剪贴板，请直接在下方输入框粘贴连接资料。",
    connectionNameLabel: "连接名称",
    defaultConnectionName: "同事的模型",
    baseUrlLabel: "模型地址",
    baseUrlPlaceholder: "https://模型服务地址/v1",
    tokenLabel: "邀请凭证",
    urlHint: "地址须以 /v1 结尾。127.0.0.1 仅用于已在本机建立的隧道，不能直接连接同事电脑。",
    verifyButton: "验证并读取模型",
    busy: "处理中…",
    noModelsNotice: "连接已验证，但暂无可用模型。请联系分享者检查模型授权。",
    hotspotModelLabel: "热点模型",
    addButton: "添加到 ECHO AI 模型列表",
    addedStatus: (name) =>
      `已添加。请在聊天的模型选择器中选择「${name}」。后续可在自定义模型列表修改或删除此连接。`,
    routeErrorFallback: "热点模型路由创建失败",
    connectFailedFallback: "热点连接失败",
  },
  host: {
    toggleTitle: "共享我的模型",
    collapse: "收起",
    manage: "管理",
    statusActive: (port) => `已开启 · 端口 ${port}`,
    statusInactive: "未开启",
    intro:
      "当前共享来源为本机 Codex 套餐。同事可在自己的 ECHO AI 模型设置中连接，也支持其他 Responses 客户端。远程角色可选择 Codex 或 OpenCode。",
    turnOff: "关闭热点",
    turnOn: "开启热点",
    remoteEngineLabel: "远程角色引擎",
    opencodeHint: "OpenCode 角色使用 Zen 的免费模型（需连接 OpenCode Zen 并填入 API Key），仅支持对话任务。",
    addLocalRole: (engineLabel) => `添加本机 ${engineLabel} 为远程角色`,
    colleagueNameLabel: "同事名称",
    hoursLabel: "有效小时",
    limitLabel: "调用次数上限",
    allowedModelsSummary: (count) =>
      count > 0 ? `限制可用模型（已选 ${count} 个）` : "限制可用模型（默认不限）",
    allowedModelsHint: "不勾选则允许访问本机热点支持的所有模型。",
    quotaHint: "每个任务或模型请求计一次；这不是套餐积分。模型执行一个任务可能需要多次请求。",
    createInvite: "创建邀请",
    invitationTitle: "连接资料（凭证仅显示本次，请私下交给受邀同事）",
    tokenFieldLabel: "访问凭证",
    copyCredentials: "复制连接资料",
    copied: "已复制",
    taskUrlPrefix: "任务角色地址：",
    baseUrlPrefix: "模型地址：",
    tunnelHint: (port) =>
      `同事先建立到本机的 SSH ${port} 端口隧道。任务模式在「添加远程角色」填写地址和凭证；模型模式配置自定义 Responses 服务。`,
    sshCommandLabel: "SSH 端口转发命令",
    copySshCommand: "复制 SSH 隧道命令",
    guestPortLabel: "同事端模型隧道端口",
    copyCodexConfig: "复制 Codex 模型配置",
    modelIdLabel: "模型 ID",
    copyOpenCodeConfig: "复制 OpenCode 模型配置",
    configNote: (port) =>
      `配置不含凭证。将邀请凭证放入同事端 ECHO_HOTSPOT_TOKEN 环境变量，合并配置时保留原有模型选择。Codex 配置关闭自动重试；OpenCode 的重试由其客户端控制。这里只修改模型隧道端口，任务角色仍使用 ${port} 端口。`,
    activeMembersHeading: (count) => `有效受邀成员（${count}）`,
    historyMembersSummary: (count) => `历史记录（已过期或已撤销 ${count}）`,
    statusValid: "有效",
    statusExpired: "已过期",
    statusRevoked: "已撤销",
    remainingHours: (hours) => `剩余 ${hours} 小时`,
    remainingMinutes: (minutes) => (minutes <= 1 ? "不足 1 分钟" : `剩余 ${minutes} 分钟`),
    unrestrictedModels: "全模型可用",
    allowedModelsTag: (models) => `限 ${models.join("、")}`,
    renewButton: "续期 +8h/+50次",
    revokeButton: "撤销",
    usageSummaryTitle: "近期调用与 Token 统计",
    usageStatsLine: (total, ok, tokens) =>
      `近期 ${total} 次调用 · 成功/完成 ${ok} 次 · 累计 ${tokens.toLocaleString()} tokens`,
    usageShowRecent: "查看明细",
    readStatusFailed: "无法读取热点状态",
    actionFailed: "热点操作失败",
  },
};

const EN_US: HotspotSharingCopy = {
  sectionLabel: "Model Sharing",
  title: "Model Sharing",
  subtitle: "Connect models shared by teammates or share your local Codex subscription.",
  modeAriaLabel: "Sharing mode",
  personalModeTitle: "Personal Hotspot",
  personalModeDescription: "Connect to a teammate's model or share your own",
  teamModeTitle: "Team Models",
  teamModeDescription: "Use centrally configured team models and member grants",
  teamAdminOnlyHint:
    "Team models are managed by this computer's administrator. Ask your admin to connect the team gateway in Settings.",
  connect: {
    ariaLabel: "Echo Model Hotspot",
    personalHeading: "Personal Hotspot",
    personalSubheading:
      "Share model quota or connect to a colleague's hotspot. Conversations and local tools stay inside each user's ECHO AI.",
    summaryTitle: "Connect shared model",
    summaryHint:
      "Enter the model URL and invitation token from a colleague, or paste the invitation JSON directly to verify and add.",
    pasteFromClipboard: "Paste invitation JSON",
    pasteSuccess: "Filled URL and invitation token from pasted data.",
    pasteInvalid: "Could not recognize invitation details in clipboard.",
    pasteClipboardUnsupported: "Clipboard read unavailable here; paste invitation JSON directly into the field below.",
    connectionNameLabel: "Connection name",
    defaultConnectionName: "Teammate Model",
    baseUrlLabel: "Model URL",
    baseUrlPlaceholder: "https://model-host/v1",
    tokenLabel: "Invitation token",
    urlHint: "URL must end with /v1. 127.0.0.1 only works over an established local SSH tunnel.",
    verifyButton: "Verify & load models",
    busy: "Working…",
    noModelsNotice: "Connected, but no models are currently authorized for this invitation.",
    hotspotModelLabel: "Hotspot model",
    addButton: "Add to ECHO AI models",
    addedStatus: (name) =>
      `Added. Select "${name}" in the chat model picker. You can edit or remove it in custom models later.`,
    routeErrorFallback: "Failed to create hotspot model route",
    connectFailedFallback: "Hotspot connection failed",
  },
  host: {
    toggleTitle: "Share my model",
    collapse: "Collapse",
    manage: "Manage",
    statusActive: (port) => `Active · Port ${port}`,
    statusInactive: "Off",
    intro:
      "Sharing uses your local Codex subscription. Teammates can connect from their ECHO AI model settings or other Responses clients.",
    turnOff: "Stop hotspot",
    turnOn: "Start hotspot",
    remoteEngineLabel: "Remote role engine",
    opencodeHint: "OpenCode roles use Zen free models (requires OpenCode Zen API Key) for conversation tasks only.",
    addLocalRole: (engineLabel) => `Add local ${engineLabel} as remote role`,
    colleagueNameLabel: "Teammate name",
    hoursLabel: "Valid hours",
    limitLabel: "Request limit",
    allowedModelsSummary: (count) =>
      count > 0 ? `Restrict models (${count} selected)` : "Restrict models (all allowed)",
    allowedModelsHint: "Leave unchecked to allow every model exposed by this hotspot.",
    quotaHint: "Each task or model request counts once; one agent task may issue multiple requests.",
    createInvite: "Create invitation",
    invitationTitle: "Connection details (token shown once — share privately)",
    tokenFieldLabel: "Access token",
    copyCredentials: "Copy credentials",
    copied: "Copied",
    taskUrlPrefix: "Task URL: ",
    baseUrlPrefix: "Responses URL: ",
    tunnelHint: (port) =>
      `Open an SSH tunnel to port ${port} on this machine first, then configure custom Responses or remote role.`,
    sshCommandLabel: "SSH tunnel command",
    copySshCommand: "Copy SSH command",
    guestPortLabel: "Guest tunnel port",
    copyCodexConfig: "Copy Codex config",
    modelIdLabel: "Model ID",
    copyOpenCodeConfig: "Copy OpenCode config",
    configNote: (port) =>
      `Configs exclude secrets; set ECHO_HOTSPOT_TOKEN on the guest machine. Remote role stays on port ${port}.`,
    activeMembersHeading: (count) => `Active invitations (${count})`,
    historyMembersSummary: (count) => `History (expired or revoked ${count})`,
    statusValid: "Active",
    statusExpired: "Expired",
    statusRevoked: "Revoked",
    remainingHours: (hours) => `${hours}h left`,
    remainingMinutes: (minutes) => (minutes <= 1 ? "< 1m left" : `${minutes}m left`),
    unrestrictedModels: "All models",
    allowedModelsTag: (models) => `Models: ${models.join(", ")}`,
    renewButton: "Extend +8h/+50",
    revokeButton: "Revoke",
    usageSummaryTitle: "Recent calls & tokens",
    usageStatsLine: (total, ok, tokens) =>
      `${total} recent calls · ${ok} completed · ${tokens.toLocaleString()} tokens`,
    usageShowRecent: "Details",
    readStatusFailed: "Unable to read hotspot status",
    actionFailed: "Hotspot action failed",
  },
};

const JA_JP: HotspotSharingCopy = {
  ...EN_US,
  sectionLabel: "モデル共有",
  title: "モデル共有",
  subtitle: "同僚やチームが共有するモデルに接続し、自分の ECHO AI で利用できます。",
  modeAriaLabel: "共有方法",
  personalModeTitle: "個人共有",
  personalModeDescription: "同僚のモデルに接続、または自分のモデルを共有",
  teamModeTitle: "チームモデル",
  teamModeDescription: "チーム管理のモデルとメンバー権限を使用",
  teamAdminOnlyHint:
    "チームモデルは管理者のみ設定できます。利用するには管理者にゲートウェイ接続を依頼してください。",
};

const KO_KR: HotspotSharingCopy = {
  ...EN_US,
  sectionLabel: "모델 공유",
  title: "모델 공유",
  subtitle: "동료나 팀이 공유한 모델에 연결해 내 ECHO AI에서 사용합니다.",
  modeAriaLabel: "공유 방식",
  personalModeTitle: "개인 공유",
  personalModeDescription: "동료 모델에 연결하거나 내 모델 공유",
  teamModeTitle: "팀 모델",
  teamModeDescription: "팀에서 통합 관리하는 모델과 멤버 권한 사용",
  teamAdminOnlyHint:
    "팀 모델은 이 컴퓨터의 관리자가 구성합니다. 사용하려면 관리자에게 팀 게이트웨이 연결을 요청하세요.",
};

const COPY_BY_LOCALE: Record<Locale, HotspotSharingCopy> = {
  "zh-CN": ZH_CN,
  "en-US": EN_US,
  "ja-JP": JA_JP,
  "ko-KR": KO_KR,
};

export function hotspotSharingCopy(locale: Locale): HotspotSharingCopy {
  return COPY_BY_LOCALE[locale] ?? ZH_CN;
}
