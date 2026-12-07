export interface CustomAcpCopy {
  sectionTitle: string;
  sectionBadge: string;
  sectionHint: string;
  addEngine: string;
  adminOnly: string;
  emptyState: string;
  statusReady: string;
  statusDisabled: string;
  statusUnavailable: string;
  capVision: string;
  capFs: string;
  capTerminal: string;
  discoveredModelsCount: (count: number) => string;
  effortsLabel: (efforts: string[]) => string;
  diagnosticDetails: string;
  probe: string;
  probing: string;
  probeSuccess: (agentName: string, latencyMs?: number) => string;
  probeFailure: (error: string) => string;
  enable: string;
  disable: string;
  edit: string;
  remove: string;
  manage: (name: string) => string;
  deleteConfirm: (name: string) => string;
  savedToast: (name: string) => string;
  deletedToast: (name: string) => string;
  dialogAddTitle: string;
  dialogEditTitle: (name: string) => string;
  dialogDescription: string;
  presetsLabel: string;
  presetCustom: string;
  fieldId: string;
  fieldIdHint: string;
  fieldName: string;
  fieldCommand: string;
  fieldArgs: string;
  fieldArgsHint: string;
  fieldDefaultModel: string;
  fieldDescription: string;
  fieldEnv: string;
  fieldEnvHint: string;
  fieldCapabilities: string;
  cancel: string;
  save: string;
  saving: string;
}

const zhCN: CustomAcpCopy = {
  sectionTitle: "自定义 ACP 引擎",
  sectionBadge: "ACP 协议",
  sectionHint:
    "通过标准 Agent Client Protocol (stdio JSON-RPC 2.0) 接入外部编程代理（如 Claude Code、Gemini CLI 或自建 ACP Agent），由 Echo 统一提供宿主工具、视觉附件与权限审批。",
  addEngine: "添加引擎 (ACP)",
  adminOnly: "由管理员配置",
  emptyState:
    "暂未配置自定义 ACP 引擎。点击右上角「添加 ACP 引擎」，即可快速接入 Claude Code、Gemini CLI 或本地 Echo ACP。",
  statusReady: "已就绪",
  statusDisabled: "已停用",
  statusUnavailable: "未就绪",
  capVision: "视觉多模态",
  capFs: "工作区读写",
  capTerminal: "终端托管",
  discoveredModelsCount: (count) => `已发现 ${count} 个模型`,
  effortsLabel: (efforts) => `推理档位: ${efforts.join("/")}`,
  diagnosticDetails: "查看原始诊断日志",
  probe: "探测握手",
  probing: "握手中…",
  probeSuccess: (agentName, latencyMs) =>
    `握手成功${agentName ? ` · ${agentName}` : ""}${typeof latencyMs === "number" ? ` (${latencyMs} ms)` : ""}`,
  probeFailure: (error) => `握手失败：${error}`,
  enable: "启用",
  disable: "停用",
  edit: "编辑",
  remove: "移除",
  manage: (name) => `管理 ${name}`,
  deleteConfirm: (name) => `已移除自定义 ACP 引擎「${name}」`,
  savedToast: (name) => `已保存自定义 ACP 引擎「${name}」`,
  deletedToast: (name) => `已删除「${name}」`,
  dialogAddTitle: "接入自定义 ACP 引擎",
  dialogEditTitle: (name) => `编辑 ACP 引擎 · ${name}`,
  dialogDescription:
    "配置基于 stdio JSON-RPC 2.0 的 ACP 兼容代理命令。敏感环境变量将以只写方式保存在本机。",
  presetsLabel: "官方 / 常见预设",
  presetCustom: "空白自定义",
  fieldId: "引擎 ID",
  fieldIdHint: "2-48 位小写字母、数字、- 或 _",
  fieldName: "显示名称",
  fieldCommand: "启动命令",
  fieldArgs: "启动参数",
  fieldArgsHint: "空格分隔，每项不含换行",
  fieldDefaultModel: "默认模型",
  fieldDescription: "说明",
  fieldEnv: "环境变量（每行 KEY=VALUE）",
  fieldEnvHint: "保留 *** 表示沿用已保存密钥",
  fieldCapabilities: "授权能力（最小权限原则）",
  cancel: "取消",
  save: "保存引擎",
  saving: "保存中…",
};

const enUS: CustomAcpCopy = {
  sectionTitle: "Custom ACP engines",
  sectionBadge: "ACP",
  sectionHint:
    "Connect external stdio JSON-RPC 2.0 ACP agents (Claude Code, Gemini CLI, or custom harnesses) with Echo-managed host tools, image blocks, and approvals.",
  addEngine: "Add engine (ACP)",
  adminOnly: "Configured by admin",
  emptyState:
    "No custom ACP engines registered yet. Click Add ACP engine to connect Claude Code, Gemini CLI, or a local Echo ACP endpoint.",
  statusReady: "Ready",
  statusDisabled: "Disabled",
  statusUnavailable: "Unavailable",
  capVision: "Vision",
  capFs: "Workspace FS",
  capTerminal: "Terminal",
  discoveredModelsCount: (count) => `${count} model(s) discovered`,
  effortsLabel: (efforts) => `Effort: ${efforts.join("/")}`,
  diagnosticDetails: "Diagnostic details",
  probe: "Probe handshake",
  probing: "Probing…",
  probeSuccess: (agentName, latencyMs) =>
    `Handshake OK${agentName ? ` · ${agentName}` : ""}${typeof latencyMs === "number" ? ` (${latencyMs} ms)` : ""}`,
  probeFailure: (error) => `Handshake failed: ${error}`,
  enable: "Enable",
  disable: "Disable",
  edit: "Edit",
  remove: "Remove",
  manage: (name) => `Manage ${name}`,
  deleteConfirm: (name) => `Removed custom ACP engine ${name}`,
  savedToast: (name) => `Saved custom ACP engine ${name}`,
  deletedToast: (name) => `Deleted ${name}`,
  dialogAddTitle: "Add custom ACP engine",
  dialogEditTitle: (name) => `Edit ACP engine · ${name}`,
  dialogDescription:
    "Configure a stdio JSON-RPC 2.0 ACP agent command. Secret environment values remain masked after saving.",
  presetsLabel: "Presets",
  presetCustom: "Custom command",
  fieldId: "Engine ID",
  fieldIdHint: "2-48 lowercase letters, digits, - or _",
  fieldName: "Display name",
  fieldCommand: "Command",
  fieldArgs: "Arguments",
  fieldArgsHint: "Space-separated arguments",
  fieldDefaultModel: "Default model",
  fieldDescription: "Description",
  fieldEnv: "Environment variables (KEY=VALUE per line)",
  fieldEnvHint: "Leave *** unchanged to preserve stored secrets",
  fieldCapabilities: "Opt-in ACP client capabilities",
  cancel: "Cancel",
  save: "Save engine",
  saving: "Saving…",
};

const jaJP: CustomAcpCopy = {
  ...enUS,
  sectionTitle: "カスタム ACP エンジン",
  sectionBadge: "ACP",
  addEngine: "エンジンを追加 (ACP)",
  adminOnly: "管理者が設定",
  statusReady: "準備完了",
  statusDisabled: "無効",
  statusUnavailable: "利用不可",
  probe: "接続確認",
  probing: "確認中…",
  manage: (name) => `${name} を管理`,
  cancel: "キャンセル",
  save: "保存",
  saving: "保存中…",
};

const koKR: CustomAcpCopy = {
  ...enUS,
  sectionTitle: "사용자 정의 ACP 엔진",
  sectionBadge: "ACP",
  addEngine: "엔진 추가 (ACP)",
  adminOnly: "관리자가 구성",
  statusReady: "준비됨",
  statusDisabled: "비활성",
  statusUnavailable: "사용 불가",
  probe: "핸드셰이크 테스트",
  probing: "테스트 중…",
  manage: (name) => `${name} 관리`,
  cancel: "취소",
  save: "저장",
  saving: "저장 중…",
};

export function customAcpCopy(locale: string): CustomAcpCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
