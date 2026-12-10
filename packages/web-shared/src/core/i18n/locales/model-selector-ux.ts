/**
 * Localized copy for unified engine switcher, model selector, context budget,
 * and reasoning effort UX.
 */

export interface ModelSelectorUxCopy {
  contextOfficialApiSuffix: string;
  contextEngineInputSuffix: string;
  contextManagedByEngine: string;
  reasoningFollowEngine: string;
  reasoningResetToEngine: string;
  olderModels: string;
  searchPlaceholder: string;
  searchAllPlaceholder: string;
  searchNoResults: string;
  codexContextBudgetRegion: string;
  autoCompactBudget: string;
  followModel: string;
  saveFailed: string;
  codexBudgetHint: string;
  codebuddyControlsHint: string;
  recentModels: string;
  searchMatchesAcrossEngines: (count: number) => string;
  engineStatusReady: string;
  engineStatusNotInstalled: string;
  engineStatusNeedsSetup: string;
  engineStatusInstalling: string;
  engineNotReadyTitle: string;
  installEngineCta: (mb?: number | null) => string;
  connectOrSignInCta: string;
  configureAcpCta: string;
  addCustomModelCta: string;
  refreshStatusCta: string;
  previewOtherEngineHint: (engineName: string) => string;
  reasoningQuickToggleTitle: (label: string) => string;
  switchEngineNotice: (engineName: string, modelLabel: string) => string;
  switchCodexNotice: (modelLabel: string) => string;
  modelCountSummary: (count: number) => string;
  reasoningSupportedLabel: string;
  notSignedIn: string;
  engineUpdateAvailable: (version: string) => string;
  updateNowCta: string;
  updatingCta: string;
  byokSharedSource: string;
  useMyCustomKeyCta: (modelLabel: string) => string;
  addCustomKeyFallbackCta: string;
}

const zhCN: ModelSelectorUxCopy = {
  contextOfficialApiSuffix: "（官方 API 上限）",
  contextEngineInputSuffix: "（输入上限）",
  contextManagedByEngine: "由引擎管理（未上报上限）",
  reasoningFollowEngine: "跟随引擎",
  reasoningResetToEngine: "思考等级跟随引擎",
  olderModels: "旧版模型",
  searchPlaceholder: "搜索模型或提供商",
  searchAllPlaceholder: "跨引擎搜索模型或提供商",
  searchNoResults: "没有匹配的模型",
  codexContextBudgetRegion: "Codex 上下文预算",
  autoCompactBudget: "自动压缩预算",
  followModel: "跟随模型",
  saveFailed: "保存失败，请重试",
  codexBudgetHint: "下次发送生效；实际压缩阈值受模型上限约束，不扩展上下文容量。",
  codebuddyControlsHint:
    "压缩预算不扩展模型上限；思考等级由官方引擎按模型能力应用，下次发送生效。",
  recentModels: "最近使用",
  searchMatchesAcrossEngines: (count) => `跨引擎匹配 ${count} 个模型`,
  engineStatusReady: "已就绪",
  engineStatusNotInstalled: "未安装",
  engineStatusNeedsSetup: "需连接或登录",
  engineStatusInstalling: "安装中",
  engineNotReadyTitle: "当前引擎未就绪，点击查看状态或切换引擎",
  installEngineCta: (mb) => (mb ? `一键安装（约 ${mb} MB）` : "一键安装"),
  connectOrSignInCta: "前往连接 / 登录",
  configureAcpCta: "前往 HUB 配置",
  addCustomModelCta: "添加自定义模型",
  refreshStatusCta: "刷新状态",
  previewOtherEngineHint: (engineName) =>
    `选择 ${engineName} 模型后即可调整其推理与上下文参数`,
  reasoningQuickToggleTitle: (label) => `推理等级：${label}（点击快速切换）`,
  switchEngineNotice: (engineName, modelLabel) =>
    `已切换至 ${engineName} · ${modelLabel}（下轮对话生效）`,
  switchCodexNotice: (modelLabel) =>
    `已切换至 Codex · ${modelLabel}（已同步全局配置）`,
  modelCountSummary: (count) => `${count} 个模型`,
  reasoningSupportedLabel: "支持推理",
  notSignedIn: "未登录",
  engineUpdateAvailable: (version) => `有新版本 v${version}`,
  updateNowCta: "立即更新",
  updatingCta: "更新中…",
  byokSharedSource: "自带 Key",
  useMyCustomKeyCta: (modelLabel) => `改用自定义 Key（Echo · ${modelLabel}）`,
  addCustomKeyFallbackCta: "无会员？添加自定义 API Key",
};

const enUS: ModelSelectorUxCopy = {
  contextOfficialApiSuffix: " (official API limit)",
  contextEngineInputSuffix: " (input limit)",
  contextManagedByEngine: "Managed by engine (unreported)",
  reasoningFollowEngine: "Follow engine",
  reasoningResetToEngine: "Reset effort to engine default",
  olderModels: "Older models",
  searchPlaceholder: "Search models or providers",
  searchAllPlaceholder: "Search models or providers across engines",
  searchNoResults: "No matching models",
  codexContextBudgetRegion: "Codex context budget",
  autoCompactBudget: "Auto-compact budget",
  followModel: "Follow model",
  saveFailed: "Save failed, please try again",
  codexBudgetHint:
    "Applies on next send; actual compaction threshold is capped by the model limit and does not expand context.",
  codebuddyControlsHint:
    "Compaction budget does not extend the model limit; reasoning effort applies per model capability on next send.",
  recentModels: "Recent",
  searchMatchesAcrossEngines: (count) =>
    `${count} matching ${count === 1 ? "model" : "models"} across engines`,
  engineStatusReady: "Ready",
  engineStatusNotInstalled: "Not installed",
  engineStatusNeedsSetup: "Needs setup or sign-in",
  engineStatusInstalling: "Installing",
  engineNotReadyTitle:
    "Current engine is not ready; click to check status or switch engines",
  installEngineCta: (mb) => (mb ? `Install (~${mb} MB)` : "Install engine"),
  connectOrSignInCta: "Connect / Sign in",
  configureAcpCta: "Configure in HUB",
  addCustomModelCta: "Add custom model",
  refreshStatusCta: "Refresh status",
  previewOtherEngineHint: (engineName) =>
    `Select a ${engineName} model to configure its reasoning and context options`,
  reasoningQuickToggleTitle: (label) =>
    `Reasoning effort: ${label} (click to cycle)`,
  switchEngineNotice: (engineName, modelLabel) =>
    `Switched to ${engineName} · ${modelLabel} (applies next turn)`,
  switchCodexNotice: (modelLabel) =>
    `Switched to Codex · ${modelLabel} (global profile updated)`,
  modelCountSummary: (count) =>
    `${count} ${count === 1 ? "model" : "models"}`,
  reasoningSupportedLabel: "Supports reasoning",
  notSignedIn: "Sign in",
  engineUpdateAvailable: (version) => `Update v${version} available`,
  updateNowCta: "Update now",
  updatingCta: "Updating…",
  byokSharedSource: "Custom Key",
  useMyCustomKeyCta: (modelLabel) => `Use custom key (Echo · ${modelLabel})`,
  addCustomKeyFallbackCta: "No subscription? Add custom API key",
};

const jaJP: ModelSelectorUxCopy = {
  contextOfficialApiSuffix: "（公式 API 上限）",
  contextEngineInputSuffix: "（入力上限）",
  contextManagedByEngine: "エンジン管理（上限未報告）",
  reasoningFollowEngine: "エンジンに従う",
  reasoningResetToEngine: "推論レベルをエンジン既定に戻す",
  olderModels: "旧バージョン",
  searchPlaceholder: "モデルやプロバイダーを検索",
  searchAllPlaceholder: "全エンジンからモデルやプロバイダーを検索",
  searchNoResults: "一致するモデルがありません",
  codexContextBudgetRegion: "Codex コンテキスト予算",
  autoCompactBudget: "自動圧縮予算",
  followModel: "モデルに従う",
  saveFailed: "保存に失敗しました。再試行してください",
  codexBudgetHint:
    "次回送信時から有効。実際の圧縮しきい値はモデル上限に制約され、コンテキスト容量は拡張されません。",
  codebuddyControlsHint:
    "圧縮予算はモデル上限を拡張しません。推論レベルはモデル能力に応じて次回送信時から適用されます。",
  recentModels: "最近使用",
  searchMatchesAcrossEngines: (count) =>
    `全エンジンで ${count} 件のモデルが一致`,
  engineStatusReady: "準備完了",
  engineStatusNotInstalled: "未インストール",
  engineStatusNeedsSetup: "接続またはログインが必要",
  engineStatusInstalling: "インストール中",
  engineNotReadyTitle:
    "現在のエンジンは未準備です。クリックして状態確認または切替",
  installEngineCta: (mb) =>
    mb ? `ワンクリック導入（約 ${mb} MB）` : "ワンクリック導入",
  connectOrSignInCta: "接続 / ログインへ",
  configureAcpCta: "HUB で設定",
  addCustomModelCta: "カスタムモデルを追加",
  refreshStatusCta: "状態を更新",
  previewOtherEngineHint: (engineName) =>
    `${engineName} のモデルを選択すると推論・コンテキスト設定を調整できます`,
  reasoningQuickToggleTitle: (label) =>
    `推論レベル：${label}（クリックで切替）`,
  switchEngineNotice: (engineName, modelLabel) =>
    `${engineName} · ${modelLabel} に切り替えました（次回送信から有効）`,
  switchCodexNotice: (modelLabel) =>
    `Codex · ${modelLabel} に切り替えました（グローバル設定に同期）`,
  modelCountSummary: (count) => `${count} 個のモデル`,
  reasoningSupportedLabel: "推論対応",
  notSignedIn: "未ログイン",
  engineUpdateAvailable: (version) => `新バージョン v${version}`,
  updateNowCta: "今すぐ更新",
  updatingCta: "更新中…",
  byokSharedSource: "独自 Key",
  useMyCustomKeyCta: (modelLabel) => `独自 Key に切替（Echo · ${modelLabel}）`,
  addCustomKeyFallbackCta: "サブスク不要で独自 API Key を追加",
};

const koKR: ModelSelectorUxCopy = {
  contextOfficialApiSuffix: " (공식 API 한도)",
  contextEngineInputSuffix: " (입력 한도)",
  contextManagedByEngine: "엔진 관리 (상한 미보고)",
  reasoningFollowEngine: "엔진 설정 따름",
  reasoningResetToEngine: "추론 강도를 엔진 기본값으로 재설정",
  olderModels: "이전 모델",
  searchPlaceholder: "모델 또는 제공업체 검색",
  searchAllPlaceholder: "전체 엔진에서 모델 또는 제공업체 검색",
  searchNoResults: "일치하는 모델이 없습니다",
  codexContextBudgetRegion: "Codex 컨텍스트 예산",
  autoCompactBudget: "자동 압축 예산",
  followModel: "모델 따름",
  saveFailed: "저장에 실패했습니다. 다시 시도해 주세요",
  codexBudgetHint:
    "다음 전송부터 적용되며, 실제 압축 임계값은 모델 상한에 의해 제한됩니다.",
  codebuddyControlsHint:
    "압축 예산은 모델 상한을 늘리지 않으며, 추론 강도는 다음 전송부터 모델 성능에 맞춰 적용됩니다.",
  recentModels: "최근 사용",
  searchMatchesAcrossEngines: (count) => `전체 엔진에서 ${count}개 모델 일치`,
  engineStatusReady: "준비됨",
  engineStatusNotInstalled: "미설치",
  engineStatusNeedsSetup: "연결 또는 로그인 필요",
  engineStatusInstalling: "설치 중",
  engineNotReadyTitle:
    "현재 엔진이 준비되지 않았습니다. 클릭하여 상태를 확인하거나 전환하세요",
  installEngineCta: (mb) =>
    mb ? `원클릭 설치(약 ${mb} MB)` : "원클릭 설치",
  connectOrSignInCta: "연결 / 로그인 이동",
  configureAcpCta: "HUB에서 설정",
  addCustomModelCta: "사용자 지정 모델 추가",
  refreshStatusCta: "상태 새로고침",
  previewOtherEngineHint: (engineName) =>
    `${engineName} 모델을 선택하면 추론 및 컨텍스트 옵션을 조정할 수 있습니다`,
  reasoningQuickToggleTitle: (label) =>
    `추론 강도: ${label} (클릭하여 전환)`,
  switchEngineNotice: (engineName, modelLabel) =>
    `${engineName} · ${modelLabel}(으)로 전환됨 (다음 대화부터 적용)`,
  switchCodexNotice: (modelLabel) =>
    `Codex · ${modelLabel}(으)로 전환됨 (전역 프로필 동기화)`,
  modelCountSummary: (count) => `모델 ${count}개`,
  reasoningSupportedLabel: "추론 지원",
  notSignedIn: "로그인 필요",
  engineUpdateAvailable: (version) => `새 버전 v${version} 있음`,
  updateNowCta: "지금 업데이트",
  updatingCta: "업데이트 중…",
  byokSharedSource: "직접 입력 Key",
  useMyCustomKeyCta: (modelLabel) => `직접 입력 Key 사용 (Echo · ${modelLabel})`,
  addCustomKeyFallbackCta: "구독 없이 API Key 추가",
};

export function modelSelectorUxCopy(locale: string): ModelSelectorUxCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
