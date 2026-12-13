/**
 * Copy for the model settings page
 * (components/workspace/settings/model-settings-page.tsx) and the sections
 * it renders from settings/model-settings/.
 */

export interface ModelSettingsPageCopy {
  pageDescription: string;
  tabModels: string;
  tabSources: string;
  overviewTitle: string;
  overviewSubtitle: string;
  currentDefault: string;
  noDefault: string;
  configuredModels: string;
  configuredSummary: (connections: number, models: number) => string;
  accountActiveSummary: (engine: string) => string;
  noCustomSummary: string;
  emptyConnectionsHint: string;
  goToAccountsAndLocal: string;
  connectionsTitle: string;
  connectionsSubtitle: string;
  gateway: string;
  gatewayConnected: string;
  gatewayDisconnected: string;
  gatewayChecking: string;
  gatewayDisconnectedBanner: string;
  addModel: string;
  addApiModel: string;
  scanLocalModels: string;
  addConnection: string;
  primaryModelLabel: string;
  extraModelsTitle: string;
  extraModelsHint: string;
  presetEndpointHint: (url: string) => string;
  viewMoreModels: (count: number) => string;
  groupApiModels: string;
  groupLocalModels: string;
  groupAccounts: string;
  opencodeSubtitle: string;
  statusConnected: string;
  statusSignedIn: string;
  statusVerified: string;
  statusReady: string;
  statusDisconnected: string;
  statusNotSignedIn: string;
  statusNotInstalled: string;
  formAdvancedTitle: string;
  formAdvancedSubtitle: string;
  codexTitle: string;
  codexSubtitle: string;
  visionTitle: string;
  visionSubtitle: string;
  advancedTitle: string;
  advancedSubtitle: string;
  advancedBadge: string;
  sameOriginProxy: string;
  compatDetails: string;
  openCompatDiagnostics: string;
  openGatewayAndCompatDiagnostics: string;
  compatDialogDescription: string;
  compatMatrixTitle: string;
  compatMatrixDescription: string;
  compatProfileCount: (count: number) => string;
  compatProfilesLoading: string;
  compatProfilesUnavailable: string;
  compatScore: (score: string) => string;
  compatFallbacks: (count: number) => string;
  compatNormalize: (values: string) => string;
  compatDrops: (values: string) => string;
  compatRetries: (values: string) => string;
  compatRemaining: (count: number) => string;
  configuredDiagnosticsTitle: string;
  configuredDiagnosticsSubtitle: string;
  connectionToolsTitle: string;
  connectionToolsSubtitle: string;
  localToolsTitle: string;
  localToolsSubtitle: string;
  providerToolsTitle: string;
  providerToolsSubtitle: string;
  deletingDefault: (replacement: string | null) => string;
  deletedAndSwitched: (replacement: string) => string;
  deletedAndReset: string;
  retryLoad: string;
  showAll: string;
  quickEnginesLabel: string;
  echoMediaPluginHint: string;
  echoMediaPluginAction: string;
}

const MODEL_SETTINGS_PAGE_COPY: Record<
  "zh" | "en" | "ja" | "ko",
  ModelSettingsPageCopy
> = {
  zh: {
    pageDescription: "管理默认模型、自定义 API 连接、执行引擎账号与本地模型。",
    tabModels: "我的模型",
    tabSources: "账号与本地",
    overviewTitle: "默认模型",
    overviewSubtitle: "新对话默认使用，可在对话中单独切换。",
    currentDefault: "对话默认模型",
    noDefault: "未设置",
    configuredModels: "已接入 API 资源",
    configuredSummary: (connections, models) =>
      `${connections} 个连接 · ${models} 个模型`,
    accountActiveSummary: (engine) =>
      `当前由 ${engine} 提供默认模型 · 未添加自定义 API`,
    noCustomSummary: "尚未添加自定义 API 连接",
    emptyConnectionsHint:
      "可接入 OpenAI、Anthropic、DeepSeek 等 API Key，或在「账号与本地」登录账号或扫描本机模型。",
    goToAccountsAndLocal: "前往账号与本地",
    connectionsTitle: "已连接的服务",
    connectionsSubtitle: "密钥与服务地址在这里统一管理。",
    gateway: "模型网关",
    gatewayConnected: "已连接",
    gatewayDisconnected: "未连接",
    gatewayChecking: "检查中",
    gatewayDisconnectedBanner:
      "模型网关未连接，部分模型配置与测试操作可能不可用。",
    addModel: "添加模型",
    addApiModel: "接入 API 模型",
    scanLocalModels: "扫描本地模型",
    addConnection: "添加连接",
    primaryModelLabel: "模型 ID",
    extraModelsTitle: "备选与高性能模型",
    extraModelsHint: "可选：首项为主模型，末尾为高性能档，中间作为自动回退。",
    presetEndpointHint: (url) => `默认地址：${url}（可在高级选项修改）`,
    viewMoreModels: (count) => `+${count} 个备选`,
    groupApiModels: "API",
    groupLocalModels: "本地",
    groupAccounts: "账号登录",
    opencodeSubtitle: "Zen / Go 连接与 API Key",
    statusConnected: "已连接",
    statusSignedIn: "已登录",
    statusVerified: "已验证",
    statusReady: "可用",
    statusDisconnected: "未连接",
    statusNotSignedIn: "未登录",
    statusNotInstalled: "未安装",
    formAdvancedTitle: "高级选项",
    formAdvancedSubtitle: "显示名称、协议与模型能力",
    codexTitle: "Codex 授权",
    codexSubtitle: "登录与管理 ChatGPT / Codex 账号",
    visionTitle: "本地图片理解",
    visionSubtitle: "管理图片与视频检索模型",
    advancedTitle: "高级设置",
    advancedSubtitle: "连接与网关诊断",
    advancedBadge: "高级",
    sameOriginProxy: "同源代理",
    compatDetails: "查看兼容处理规则",
    openCompatDiagnostics: "查看兼容诊断与规则",
    openGatewayAndCompatDiagnostics: "网关与兼容诊断",
    compatDialogDescription:
      "仅在排查提供方兼容或请求归一化问题时需要查看。",
    compatMatrixTitle: "OpenAI 兼容配置矩阵",
    compatMatrixDescription:
      "内置的 OpenAI 兼容提供方预检矩阵。无需配置 API Key，即可查看请求归一化规则和失败后的兼容重试策略。",
    compatProfileCount: (count) => `${count} 个配置`,
    compatProfilesLoading: "正在加载兼容配置",
    compatProfilesUnavailable: "兼容配置目录暂不可用",
    compatScore: (score) => `兼容分 ${score}`,
    compatFallbacks: (count) => `${count} 次回退`,
    compatNormalize: (values) => `归一化：${values}`,
    compatDrops: (values) => `移除：${values}`,
    compatRetries: (values) => `重试：${values}`,
    compatRemaining: (count) => `后端目录中还有 ${count} 个配置。`,
    configuredDiagnosticsTitle: "已接入连接的兼容详情",
    configuredDiagnosticsSubtitle:
      "仅在排查提供方兼容问题时需要查看，不影响日常选择和使用模型。",
    connectionToolsTitle: "连接与网关诊断",
    connectionToolsSubtitle: "检查网关状态和已接入连接的兼容处理。",
    localToolsTitle: "本地模型推荐",
    localToolsSubtitle: "按当前设备能力查看可运行模型和下载建议。",
    providerToolsTitle: "提供方兼容矩阵",
    providerToolsSubtitle: "查看内置提供方的请求归一化与回退规则。",
    deletingDefault: (replacement) =>
      replacement
        ? `这是当前默认模型。删除后将自动切换到“${replacement}”。`
        : "这是当前默认模型。删除后将恢复为自动选择可用模型。",
    deletedAndSwitched: (replacement) =>
      `模型已删除，默认模型已切换到“${replacement}”。`,
    deletedAndReset: "模型已删除，默认模型已恢复为自动选择。",
    retryLoad: "重新加载",
    showAll: "查看全部",
    quickEnginesLabel: "执行引擎账号与本地 CLI",
    echoMediaPluginHint: "生图、生视频已迁移至官方视觉创作插件",
    echoMediaPluginAction: "配置 Echo 视觉创作",
  },
  en: {
    pageDescription:
      "Manage your default model, custom API connections, execution engine accounts, and local models.",
    tabModels: "My models",
    tabSources: "Accounts & local",
    overviewTitle: "Default model",
    overviewSubtitle:
      "Used for new chats. You can switch models in each conversation.",
    currentDefault: "Chat default model",
    noDefault: "Not set",
    configuredModels: "API model connections",
    configuredSummary: (connections, models) =>
      `${connections} connection${connections === 1 ? "" : "s"} · ${models} model${models === 1 ? "" : "s"}`,
    accountActiveSummary: (engine) =>
      `Default served by ${engine} · No custom API added`,
    noCustomSummary: "No custom API connections yet",
    emptyConnectionsHint:
      "Connect an API key (OpenAI, Anthropic, DeepSeek, etc.), or sign in with an account / scan local models.",
    goToAccountsAndLocal: "Accounts & local",
    connectionsTitle: "Connected services",
    connectionsSubtitle: "Manage keys and service addresses in one place.",
    gateway: "Model gateway",
    gatewayConnected: "Connected",
    gatewayDisconnected: "Disconnected",
    gatewayChecking: "Checking",
    gatewayDisconnectedBanner:
      "Model gateway is disconnected. Some configuration actions may be unavailable.",
    addModel: "Add model",
    addApiModel: "Add API model",
    scanLocalModels: "Scan local models",
    addConnection: "Add connection",
    primaryModelLabel: "Model ID",
    extraModelsTitle: "Fallback & extra models",
    extraModelsHint:
      "Optional: first is primary, last is high-performance tier, middle entries are fallbacks.",
    presetEndpointHint: (url) =>
      `Default endpoint: ${url} (editable in Advanced options)`,
    viewMoreModels: (count) => `+${count} more`,
    groupApiModels: "API",
    groupLocalModels: "Local",
    groupAccounts: "Sign in with an account",
    opencodeSubtitle: "Zen / Go connections and API keys",
    statusConnected: "Connected",
    statusSignedIn: "Signed in",
    statusVerified: "Verified",
    statusReady: "Ready",
    statusDisconnected: "Not connected",
    statusNotSignedIn: "Not signed in",
    statusNotInstalled: "Not installed",
    formAdvancedTitle: "Advanced options",
    formAdvancedSubtitle: "Display name, protocol, and model capabilities",
    codexTitle: "Codex authorization",
    codexSubtitle: "Sign in and manage your ChatGPT / Codex account",
    visionTitle: "Local image understanding",
    visionSubtitle: "Manage the image and video search model",
    advancedTitle: "Advanced settings",
    advancedSubtitle: "Connection and gateway diagnostics",
    advancedBadge: "Advanced",
    sameOriginProxy: "Same-origin proxy",
    compatDetails: "View compatibility rules",
    openCompatDiagnostics: "View compatibility diagnostics & matrix",
    openGatewayAndCompatDiagnostics: "Gateway & compatibility diagnostics",
    compatDialogDescription:
      "Only needed when troubleshooting provider compatibility or request normalization.",
    compatMatrixTitle: "OpenAI-compatible profile matrix",
    compatMatrixDescription:
      "Built-in preflight matrix for OpenAI-compatible providers. Review request normalization and compatibility retries before configuring an API key.",
    compatProfileCount: (count) => `${count} profile${count === 1 ? "" : "s"}`,
    compatProfilesLoading: "Loading compatibility profiles",
    compatProfilesUnavailable: "Compatibility profile catalog unavailable",
    compatScore: (score) => `Compatibility ${score}`,
    compatFallbacks: (count) => `${count} fallback${count === 1 ? "" : "s"}`,
    compatNormalize: (values) => `Normalize: ${values}`,
    compatDrops: (values) => `Remove: ${values}`,
    compatRetries: (values) => `Retry: ${values}`,
    compatRemaining: (count) =>
      `${count} more profile${count === 1 ? "" : "s"} in the backend catalog.`,
    configuredDiagnosticsTitle: "Connection compatibility details",
    configuredDiagnosticsSubtitle:
      "Use these details only when troubleshooting a provider compatibility issue.",
    connectionToolsTitle: "Connections and gateway",
    connectionToolsSubtitle:
      "Inspect gateway health and compatibility handling for configured connections.",
    localToolsTitle: "Local model recommendations",
    localToolsSubtitle:
      "Review models that fit this device and optional download suggestions.",
    providerToolsTitle: "Provider compatibility matrix",
    providerToolsSubtitle:
      "Review built-in request normalization and fallback rules by provider.",
    deletingDefault: (replacement) =>
      replacement
        ? `This is the current default. Deleting it will switch the default to “${replacement}”.`
        : "This is the current default. Deleting it will restore automatic model selection.",
    deletedAndSwitched: (replacement) =>
      `Model deleted. The default is now “${replacement}”.`,
    deletedAndReset:
      "Model deleted. The default has returned to automatic selection.",
    retryLoad: "Reload",
    showAll: "Show all",
    quickEnginesLabel: "Execution engine accounts & local CLIs",
    echoMediaPluginHint: "Image & video generation lives in the official plugin",
    echoMediaPluginAction: "Configure Echo Media",
  },
  ja: {
    pageDescription:
      "既定モデル、カスタム API 接続、実行エンジンアカウント、ローカルモデルを管理します。",
    tabModels: "マイモデル",
    tabSources: "アカウント・ローカル",
    overviewTitle: "既定のモデル",
    overviewSubtitle: "新しい会話で使用します。会話ごとに切り替えられます。",
    currentDefault: "現在の既定",
    noDefault: "未設定",
    configuredModels: "API モデル接続",
    configuredSummary: (connections, models) =>
      `${connections} 接続 · ${models} モデル`,
    accountActiveSummary: (engine) =>
      `既定は ${engine} を使用中 · カスタム API 未追加`,
    noCustomSummary: "カスタム API 接続はまだありません",
    emptyConnectionsHint:
      "OpenAI・Anthropic・DeepSeek などの API キーを接続するか、「アカウント・ローカル」でログイン・スキャンできます。",
    goToAccountsAndLocal: "アカウント・ローカルへ",
    connectionsTitle: "接続済みサービス",
    connectionsSubtitle: "キーとサービスのアドレスをここで一元管理します。",
    gateway: "モデルゲートウェイ",
    gatewayConnected: "接続済み",
    gatewayDisconnected: "未接続",
    gatewayChecking: "確認中",
    gatewayDisconnectedBanner:
      "モデルゲートウェイが未接続のため、一部の操作が利用できない場合があります。",
    addModel: "モデルを追加",
    addApiModel: "API モデルを追加",
    scanLocalModels: "ローカルモデルをスキャン",
    addConnection: "接続を追加",
    primaryModelLabel: "モデル ID",
    extraModelsTitle: "予備・高性能モデル",
    extraModelsHint:
      "任意：先頭が標準、末尾が高性能枠、中間がフォールバックになります。",
    presetEndpointHint: (url) =>
      `既定アドレス：${url}（詳細オプションで変更可）`,
    viewMoreModels: (count) => `他 ${count} 件`,
    groupApiModels: "API",
    groupLocalModels: "ローカル",
    groupAccounts: "アカウントでログイン",
    opencodeSubtitle: "Zen / Go 接続と API キー",
    statusConnected: "接続済み",
    statusSignedIn: "ログイン済み",
    statusVerified: "確認済み",
    statusReady: "利用可能",
    statusDisconnected: "未接続",
    statusNotSignedIn: "未ログイン",
    statusNotInstalled: "未インストール",
    formAdvancedTitle: "詳細オプション",
    formAdvancedSubtitle: "表示名、プロトコル、モデルの機能",
    codexTitle: "Codex 認証",
    codexSubtitle: "ChatGPT / Codex アカウントへのログインと管理",
    visionTitle: "ローカル画像理解",
    visionSubtitle: "画像・動画検索モデルの管理",
    advancedTitle: "詳細設定",
    advancedSubtitle: "接続とゲートウェイ診断",
    advancedBadge: "上級",
    sameOriginProxy: "同一オリジンプロキシ",
    compatDetails: "互換処理ルールを表示",
    openCompatDiagnostics: "互換性診断・ルールを表示",
    openGatewayAndCompatDiagnostics: "ゲートウェイ・互換性診断",
    compatDialogDescription:
      "プロバイダー互換性やリクエスト正規化の調査時のみ確認してください。",
    compatMatrixTitle: "OpenAI 互換プロファイル一覧",
    compatMatrixDescription:
      "OpenAI 互換プロバイダー向けの組み込み事前確認一覧です。API キーを設定する前に、リクエストの正規化と互換リトライを確認できます。",
    compatProfileCount: (count) => `${count} 件のプロファイル`,
    compatProfilesLoading: "互換プロファイルを読み込み中",
    compatProfilesUnavailable: "互換プロファイル一覧を利用できません",
    compatScore: (score) => `互換性 ${score}`,
    compatFallbacks: (count) => `${count} 回のフォールバック`,
    compatNormalize: (values) => `正規化：${values}`,
    compatDrops: (values) => `削除：${values}`,
    compatRetries: (values) => `再試行：${values}`,
    compatRemaining: (count) =>
      `バックエンドの一覧に残り ${count} 件あります。`,
    configuredDiagnosticsTitle: "設定済み接続の互換性詳細",
    configuredDiagnosticsSubtitle:
      "プロバイダー互換性の問題を調査するときだけ確認してください。",
    connectionToolsTitle: "接続とゲートウェイ診断",
    connectionToolsSubtitle:
      "ゲートウェイ状態と接続ごとの互換処理を確認します。",
    localToolsTitle: "ローカルモデルの推奨",
    localToolsSubtitle: "この端末で動作するモデルと取得候補を確認します。",
    providerToolsTitle: "プロバイダー互換マトリクス",
    providerToolsSubtitle: "組み込みの正規化とフォールバック規則を確認します。",
    deletingDefault: (replacement) =>
      replacement
        ? `現在の既定モデルです。削除後は「${replacement}」へ自動的に切り替わります。`
        : "現在の既定モデルです。削除後は利用可能なモデルの自動選択に戻ります。",
    deletedAndSwitched: (replacement) =>
      `モデルを削除し、既定モデルを「${replacement}」に切り替えました。`,
    deletedAndReset: "モデルを削除し、既定モデルを自動選択に戻しました。",
    retryLoad: "再読み込み",
    // Untranslated so far: Japanese and Korean show the English label.
    showAll: "Show all",
    quickEnginesLabel: "実行エンジンのアカウントと CLI",
    echoMediaPluginHint: "画像・動画生成は公式プラグインへ移行されました",
    echoMediaPluginAction: "Echo メディア設定",
  },
  ko: {
    pageDescription:
      "기본 모델, 사용자 지정 API 연결, 실행 엔진 계정 및 로컬 모델을 관리합니다.",
    tabModels: "내 모델",
    tabSources: "계정 및 로컬",
    overviewTitle: "기본 모델",
    overviewSubtitle:
      "새 대화에서 사용합니다. 대화별로 모델을 변경할 수 있습니다.",
    currentDefault: "현재 기본값",
    noDefault: "미설정",
    configuredModels: "API 모델 연결",
    configuredSummary: (connections, models) =>
      `연결 ${connections}개 · 모델 ${models}개`,
    accountActiveSummary: (engine) =>
      `기본 모델은 ${engine} 사용 중 · 사용자 지정 API 미추가`,
    noCustomSummary: "추가된 사용자 지정 API 연결 없음",
    emptyConnectionsHint:
      "OpenAI, Anthropic, DeepSeek 등의 API 키를 추가하거나 '계정 및 로컬'에서 로그인/스캔할 수 있습니다.",
    goToAccountsAndLocal: "계정 및 로컬로 이동",
    connectionsTitle: "연결된 서비스",
    connectionsSubtitle: "키와 서비스 주소를 한곳에서 관리합니다.",
    gateway: "모델 게이트웨이",
    gatewayConnected: "연결됨",
    gatewayDisconnected: "연결 안 됨",
    gatewayChecking: "확인 중",
    gatewayDisconnectedBanner:
      "모델 게이트웨이가 연결되지 않아 일부 설정 작업을 사용할 수 없습니다.",
    addModel: "모델 추가",
    addApiModel: "API 모델 추가",
    scanLocalModels: "로컬 모델 스캔",
    addConnection: "연결 추가",
    primaryModelLabel: "모델 ID",
    extraModelsTitle: "예비 및 고성능 모델",
    extraModelsHint:
      "선택: 첫 항목이 기본, 마지막이 고성능, 중간 항목이 자동 대체입니다.",
    presetEndpointHint: (url) =>
      `기본 주소: ${url} (고급 옵션에서 수정 가능)`,
    viewMoreModels: (count) => `+${count}개 더 보기`,
    groupApiModels: "API",
    groupLocalModels: "로컬",
    groupAccounts: "계정으로 로그인",
    opencodeSubtitle: "Zen / Go 연결 및 API 키",
    statusConnected: "연결됨",
    statusSignedIn: "로그인됨",
    statusVerified: "검증됨",
    statusReady: "사용 가능",
    statusDisconnected: "연결 안 됨",
    statusNotSignedIn: "로그인 안 됨",
    statusNotInstalled: "미설치",
    formAdvancedTitle: "고급 옵션",
    formAdvancedSubtitle: "표시 이름, 프로토콜 및 모델 기능",
    codexTitle: "Codex 인증",
    codexSubtitle: "ChatGPT / Codex 계정 로그인 및 관리",
    visionTitle: "로컬 이미지 이해",
    visionSubtitle: "이미지 및 동영상 검색 모델 관리",
    advancedTitle: "고급 설정",
    advancedSubtitle: "연결 및 게이트웨이 진단",
    advancedBadge: "고급",
    sameOriginProxy: "동일 출처 프록시",
    compatDetails: "호환 처리 규칙 보기",
    openCompatDiagnostics: "호환성 진단 및 규칙 보기",
    openGatewayAndCompatDiagnostics: "게이트웨이 및 호환성 진단",
    compatDialogDescription:
      "제공자 호환성 또는 요청 정규화 문제를 진단할 때만 확인하면 됩니다.",
    compatMatrixTitle: "OpenAI 호환 프로필 목록",
    compatMatrixDescription:
      "OpenAI 호환 제공자를 위한 내장 사전 점검 목록입니다. API 키를 설정하기 전에 요청 정규화와 호환 재시도 규칙을 확인할 수 있습니다.",
    compatProfileCount: (count) => `프로필 ${count}개`,
    compatProfilesLoading: "호환 프로필 불러오는 중",
    compatProfilesUnavailable: "호환 프로필 목록을 사용할 수 없음",
    compatScore: (score) => `호환성 ${score}`,
    compatFallbacks: (count) => `대체 시도 ${count}회`,
    compatNormalize: (values) => `정규화: ${values}`,
    compatDrops: (values) => `제거: ${values}`,
    compatRetries: (values) => `재시도: ${values}`,
    compatRemaining: (count) => `백엔드 목록에 프로필 ${count}개 더 있음.`,
    configuredDiagnosticsTitle: "연결된 모델의 호환성 상세",
    configuredDiagnosticsSubtitle:
      "제공자 호환성 문제를 진단할 때만 확인하면 됩니다.",
    connectionToolsTitle: "연결 및 게이트웨이 진단",
    connectionToolsSubtitle: "게이트웨이 상태와 연결별 호환 처리를 확인합니다.",
    localToolsTitle: "로컬 모델 추천",
    localToolsSubtitle:
      "이 기기에서 실행 가능한 모델과 다운로드 제안을 확인합니다.",
    providerToolsTitle: "제공자 호환성 매트릭스",
    providerToolsSubtitle: "내장 요청 정규화와 대체 규칙을 확인합니다.",
    deletingDefault: (replacement) =>
      replacement
        ? `현재 기본 모델입니다. 삭제하면 기본 모델이 “${replacement}”(으)로 자동 전환됩니다.`
        : "현재 기본 모델입니다. 삭제하면 사용 가능한 모델 자동 선택으로 돌아갑니다.",
    deletedAndSwitched: (replacement) =>
      `모델을 삭제했고 기본 모델을 “${replacement}”(으)로 전환했습니다.`,
    deletedAndReset: "모델을 삭제했고 기본 모델을 자동 선택으로 되돌렸습니다.",
    retryLoad: "다시 불러오기",
    showAll: "Show all",
    quickEnginesLabel: "실행 엔진 계정 및 로컬 CLI",
    echoMediaPluginHint: "이미지·동영상 생성은 공식 플러그인으로 분리되었습니다",
    echoMediaPluginAction: "Echo 미디어 설정",
  },
};

export function modelSettingsPageCopy(locale: string): ModelSettingsPageCopy {
  const lang = (locale || "en").slice(0, 2).toLowerCase();
  if (lang === "zh") return MODEL_SETTINGS_PAGE_COPY.zh;
  if (lang === "ja") return MODEL_SETTINGS_PAGE_COPY.ja;
  if (lang === "ko") return MODEL_SETTINGS_PAGE_COPY.ko;
  return MODEL_SETTINGS_PAGE_COPY.en;
}
