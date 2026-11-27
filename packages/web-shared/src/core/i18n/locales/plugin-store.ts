/**
 * Copy for ECHO AI's bundled add-on plugins in the HUB 应用 tab: plugins that
 * ship with the app but are installed on demand instead of loading at startup.
 */

export interface PluginStoreEntryCopy {
  name: string;
  description: string;
}

export interface PluginStoreCopy {
  sectionTitle: string;
  sectionHint: string;
  openApp: string;
  openAppOf: (plugin: string) => string;
  install: string;
  enable: string;
  disable: string;
  uninstall: string;
  manage: (plugin: string) => string;
  viewDetails: (plugin: string) => string;
  installPlugin: (plugin: string) => string;
  notInstalled: string;
  active: (version: string) => string;
  disabled: string;
  failed: string;
  adminOnly: string;
  installed: (plugin: string) => string;
  unavailable: string;
  /** Short store copy per plugin id; the manifest text is the fallback. */
  plugins: Record<string, PluginStoreEntryCopy>;
}

const zhCN: PluginStoreCopy = {
  sectionTitle: "本地内置插件",
  sectionHint:
    "随 ECHO AI 提供，但不在启动时加载。用到时在这里安装，装好立即可用，重启后保持启用；卸载会保留你的数据。",
  openApp: "打开",
  openAppOf: (plugin) => `打开${plugin}`,
  install: "安装",
  enable: "启用",
  disable: "停用",
  uninstall: "卸载（保留数据）",
  manage: (plugin) => `管理${plugin}`,
  viewDetails: (plugin) => `查看${plugin}详情`,
  installPlugin: (plugin) => `安装${plugin}`,
  notInstalled: "未安装",
  active: (version) => `已安装 · v${version}`,
  disabled: "已停用",
  failed: "已安装，但没能启动",
  adminOnly: "由管理员安装",
  installed: (plugin) => `${plugin}已安装，现在就能用`,
  unavailable: "暂时读不到插件状态",
  plugins: {
    clip_studio: {
      name: "AI 剪辑工坊",
      description: "多轨视频剪辑、字幕与成片导出，设计画布的剪辑节点用它",
    },
    director_stage: {
      name: "3D 导演台",
      description: "角色、场景、机位与运镜预演，设计画布的 3D 节点用它",
    },
    comfyui_bridge: {
      name: "ComfyUI 工作流桥接",
      description: "让智能体读取、修改并运行本机的 ComfyUI 工作流",
    },
    mx2025_viewer: {
      name: "MX技术小筑",
      description: "MX技术小筑本地连接器：对话分组、消息采集与云端同步",
    },
    whale_eye: {
      name: "鲸鱼之眼",
      description: "把截图和图片转成文字描述，让纯文本模型也能看懂",
    },
    github: {
      name: "GitHub",
      description: "用本机 gh 命令行摘要 PR、分诊 issue、创建 PR",
    },
    project_wiki: {
      name: "项目 Wiki 接口",
      description: "向智能体和外部工具提供项目 Wiki 的生成与存储约定",
    },
    knowledge_storage: {
      name: "知识库",
      description: "本地目录授权、中文全文检索、知识图谱与来源引用",
    },
    paper_trading_replica: {
      name: "模拟炒股 · 复刻版",
      description: "仍在打磨的复刻版交易页，使用模拟炒股的行情与交易后端",
    },
    echo_media: {
      name: "Echo 视觉创作（生图 · 生视频）",
      description: "专注生图与生视频的 Echo 官方插件，支持全部执行引擎统一调用",
    },
  },
};

const enUS: PluginStoreCopy = {
  sectionTitle: "Local built-in plugins",
  sectionHint:
    "Included with ECHO AI but not loaded at startup. Install one here when you need it: it is ready right away, stays on after restarts, and uninstalling keeps your data.",
  openApp: "Open",
  openAppOf: (plugin) => `Open ${plugin}`,
  install: "Install",
  enable: "Enable",
  disable: "Disable",
  uninstall: "Uninstall (keep data)",
  manage: (plugin) => `Manage ${plugin}`,
  viewDetails: (plugin) => `View ${plugin} details`,
  installPlugin: (plugin) => `Install ${plugin}`,
  notInstalled: "Not installed",
  active: (version) => `Installed · v${version}`,
  disabled: "Disabled",
  failed: "Installed, but it did not start",
  adminOnly: "Installed by an admin",
  installed: (plugin) => `${plugin} is installed and ready`,
  unavailable: "Plugin status is unavailable right now",
  plugins: {
    clip_studio: {
      name: "AI Clip Studio",
      description:
        "Multi-track video editing, captions and video export; the design canvas's clip node uses it",
    },
    director_stage: {
      name: "3D Director Stage",
      description:
        "Characters, scenes, cameras and shot previews; the design canvas's 3D node uses it",
    },
    comfyui_bridge: {
      name: "ComfyUI Bridge",
      description:
        "Lets agents read, edit and run your local ComfyUI workflows",
    },
    mx2025_viewer: {
      name: "MX技术小筑",
      description:
        "Local connector for the MX技术小筑 site: conversation groups, message capture and cloud sync",
    },
    whale_eye: {
      name: "Whale Eye",
      description:
        "Describes screenshots and images in words so text-only models can use them",
    },
    github: {
      name: "GitHub",
      description:
        "Summarize PRs, triage issues and open PRs with the local gh CLI",
    },
    project_wiki: {
      name: "Project Wiki API",
      description:
        "Gives agents and external tools the project Wiki generation and storage contract",
    },
    knowledge_storage: {
      name: "Knowledge Base",
      description:
        "Authorized local folder indexing, full-text search, knowledge graph and citations",
    },
    paper_trading_replica: {
      name: "Paper Trading · Replica",
      description:
        "A replica trading page, still being polished, on the Paper Trading quote and trading backend",
    },
    echo_media: {
      name: "Echo Media Studio (Image & Video)",
      description:
        "Official Echo image and video generation plugin callable from every execution engine",
    },
  },
};

const jaJP: PluginStoreCopy = {
  sectionTitle: "ローカル内蔵プラグイン",
  sectionHint:
    "ECHO AI に含まれていますが、起動時には読み込みません。必要になったらここでインストールすると、すぐに使え、再起動後も有効のままです。アンインストールしてもデータは残ります。",
  openApp: "開く",
  openAppOf: (plugin) => `${plugin}を開く`,
  install: "インストール",
  enable: "有効にする",
  disable: "無効にする",
  uninstall: "アンインストール（データは保持）",
  manage: (plugin) => `${plugin}を管理`,
  viewDetails: (plugin) => `${plugin}の詳細を表示`,
  installPlugin: (plugin) => `${plugin}をインストール`,
  notInstalled: "未インストール",
  active: (version) => `インストール済み · v${version}`,
  disabled: "無効",
  failed: "インストール済みですが、起動できませんでした",
  adminOnly: "管理者がインストール",
  installed: (plugin) => `${plugin}をインストールしました。すぐに使えます`,
  unavailable: "現在プラグインの状態を読み取れません",
  plugins: {
    clip_studio: {
      name: "AI クリップスタジオ",
      description:
        "マルチトラック動画編集・字幕・動画書き出し。デザインキャンバスのクリップノードが使います",
    },
    director_stage: {
      name: "3D ディレクターステージ",
      description:
        "キャラクター・シーン・カメラとカメラワークの事前検証。デザインキャンバスの 3D ノードが使います",
    },
    comfyui_bridge: {
      name: "ComfyUI ブリッジ",
      description:
        "エージェントがローカルの ComfyUI ワークフローを読み取り・編集・実行できます",
    },
    mx2025_viewer: {
      name: "MX技术小筑",
      description:
        "MX技术小筑 サイトのローカルコネクタ：会話のグループ化、メッセージ収集、クラウド同期",
    },
    whale_eye: {
      name: "ホエールアイ",
      description:
        "スクリーンショットや画像を文章で説明し、テキスト専用モデルでも扱えるようにします",
    },
    github: {
      name: "GitHub",
      description:
        "ローカルの gh CLI で PR の要約、Issue の振り分け、PR の作成を行います",
    },
    project_wiki: {
      name: "プロジェクト Wiki API",
      description:
        "エージェントや外部ツールにプロジェクト Wiki の生成・保存仕様を提供します",
    },
    knowledge_storage: {
      name: "ナレッジベース",
      description:
        "許可フォルダのローカル索引、全文検索、知識グラフと出典引用",
    },
    paper_trading_replica: {
      name: "模擬株取引・レプリカ版",
      description:
        "調整中のレプリカ取引ページ。模擬株取引の相場・取引バックエンドを使います",
    },
    echo_media: {
      name: "Echo メディア制作（画像・動画生成）",
      description:
        "画像・動画生成に特化した Echo 公式プラグイン。すべての実行エンジンから利用できます",
    },
  },
};

const koKR: PluginStoreCopy = {
  sectionTitle: "로컬 내장 플러그인",
  sectionHint:
    "ECHO AI에 포함되어 있지만 시작할 때는 불러오지 않습니다. 필요할 때 여기서 설치하면 바로 쓸 수 있고 다시 시작해도 켜져 있습니다. 제거해도 데이터는 남습니다.",
  openApp: "열기",
  openAppOf: (plugin) => `${plugin} 열기`,
  install: "설치",
  enable: "사용",
  disable: "사용 중지",
  uninstall: "제거(데이터 유지)",
  manage: (plugin) => `${plugin} 관리`,
  viewDetails: (plugin) => `${plugin} 상세 보기`,
  installPlugin: (plugin) => `${plugin} 설치`,
  notInstalled: "설치되지 않음",
  active: (version) => `설치됨 · v${version}`,
  disabled: "사용 중지됨",
  failed: "설치했지만 시작하지 못했습니다",
  adminOnly: "관리자가 설치",
  installed: (plugin) => `${plugin}을(를) 설치했습니다. 바로 쓸 수 있습니다`,
  unavailable: "지금은 플러그인 상태를 읽을 수 없습니다",
  plugins: {
    clip_studio: {
      name: "AI 클립 스튜디오",
      description:
        "멀티트랙 영상 편집, 자막, 영상 내보내기. 디자인 캔버스의 클립 노드가 사용합니다",
    },
    director_stage: {
      name: "3D 디렉터 스테이지",
      description:
        "캐릭터, 장면, 카메라와 카메라 워크 미리보기. 디자인 캔버스의 3D 노드가 사용합니다",
    },
    comfyui_bridge: {
      name: "ComfyUI 브리지",
      description:
        "에이전트가 로컬 ComfyUI 워크플로를 읽고 수정하고 실행할 수 있게 합니다",
    },
    mx2025_viewer: {
      name: "MX技术小筑",
      description:
        "MX技术小筑 사이트용 로컬 커넥터: 대화 그룹, 메시지 수집, 클라우드 동기화",
    },
    whale_eye: {
      name: "웨일 아이",
      description:
        "스크린샷과 이미지를 글로 설명해 텍스트 전용 모델도 쓸 수 있게 합니다",
    },
    github: {
      name: "GitHub",
      description: "로컬 gh CLI로 PR 요약, 이슈 분류, PR 생성을 합니다",
    },
    project_wiki: {
      name: "프로젝트 위키 API",
      description:
        "에이전트와 외부 도구에 프로젝트 위키 생성·저장 규약을 제공합니다",
    },
    knowledge_storage: {
      name: "지식 베이스",
      description:
        "허용된 로컬 폴더 색인, 전문 검색, 지식 그래프 및 출처 인용",
    },
    paper_trading_replica: {
      name: "모의 주식 · 복각판",
      description:
        "다듬는 중인 복각판 거래 화면. 모의 주식의 시세·거래 백엔드를 사용합니다",
    },
    echo_media: {
      name: "Echo 미디어 스튜디오 (이미지 · 동영상 생성)",
      description:
        "이미지·동영상 생성에 특화된 Echo 공식 플러그인. 모든 실행 엔진에서 호출할 수 있습니다",
    },
  },
};

export interface EchoMediaConfigCopy {
  sectionTitle: string;
  sectionHint: string;
  imageStatus: string;
  videoStatus: string;
  ready: string;
  needsSetup: string;
  envDetected: (providers: string) => string;
  octLinked: (email: string) => string;
  octUnlinked: string;
  octExpired: string;
  octCredits: (credits: number) => string;
  octAutoKeyNote: string;
  providerLabel: string;
  providers: {
    auto: string;
    echo_account: string;
    echo_gateway: string;
    volcano: string;
    agnes: string;
    openai: string;
  };
  baseUrlLabel: string;
  apiKeyLabel: string;
  apiKeyKeepHint: (hint: string) => string;
  apiKeyPlaceholder: string;
  clearApiKey: string;
  imageModelLabel: string;
  videoModelLabel: string;
  presetsLabel: string;
  testConnection: string;
  testing: string;
  testSuccess: (modelsFound: number, latencyMs: number) => string;
  testFailed: (reason: string) => string;
  save: string;
  saving: string;
  saved: string;
  loadFailed: string;
  saveFailed: string;
}

const echoMediaZhCN: EchoMediaConfigCopy = {
  sectionTitle: "生图与生视频服务配置",
  sectionHint:
    "配置后，CodeBuddy、AGY、DSH、Codex 与 OpenCode 均可通过原生工具生成图片与视频。",
  imageStatus: "生图能力",
  videoStatus: "生视频能力",
  ready: "已就绪",
  needsSetup: "待配置",
  envDetected: (providers) => `检测到服务端环境变量：${providers}`,
  octLinked: (email) =>
    email ? `已登录 Echo 账号：${email}` : "已登录 Echo 账号（可用积分）",
  octUnlinked: "未登录 Echo 账号，可在左下角登录或在下方填写第三方网关 Key",
  octExpired: "Echo 账号登录态已失效，请重新登录后使用积分生图生视频",
  octCredits: (credits) => `剩余积分：${credits}`,
  octAutoKeyNote: "当前使用已登录 Echo 账号积分自动鉴权，无需手动填写 API Key。",
  providerLabel: "服务提供方",
  providers: {
    auto: "自动选择（Echo 账号 / 网关 / 环境变量优先）",
    echo_account: "Echo 账号积分直连（推荐）",
    echo_gateway: "Echo 媒体网关（OpenAI Images / Videos 兼容）",
    volcano: "火山方舟（Seedream / Seedance）",
    agnes: "Agnes AI 网关",
    openai: "OpenAI 兼容生图网关",
  },
  baseUrlLabel: "网关地址（Base URL）",
  apiKeyLabel: "API Key",
  apiKeyKeepHint: (hint) =>
    hint ? `已保存（${hint}，留空保持不变）` : "已保存（留空保持不变）",
  apiKeyPlaceholder: "输入新的 API Key（仅服务端保存）",
  clearApiKey: "清除密钥",
  imageModelLabel: "默认生图模型",
  videoModelLabel: "默认生视频模型",
  presetsLabel: "推荐预设",
  testConnection: "测试连接",
  testing: "测试中…",
  testSuccess: (modelsFound, latencyMs) =>
    modelsFound > 0
      ? `连接成功（${latencyMs}ms · 发现 ${modelsFound} 个可用模型）`
      : `连接成功（${latencyMs}ms）`,
  testFailed: (reason) => `连接测试失败：${reason}`,
  save: "保存媒体配置",
  saving: "保存中…",
  saved: "Echo 视觉创作配置已保存",
  loadFailed: "暂时无法读取媒体插件配置",
  saveFailed: "保存失败，请检查配置格式",
};

const echoMediaEnUS: EchoMediaConfigCopy = {
  sectionTitle: "Image & Video Service Settings",
  sectionHint:
    "Once configured, CodeBuddy, AGY, DSH, Codex, and OpenCode can all generate images and videos natively.",
  imageStatus: "Image Gen",
  videoStatus: "Video Gen",
  ready: "Ready",
  needsSetup: "Needs setup",
  envDetected: (providers) => `Detected server env providers: ${providers}`,
  octLinked: (email) =>
    email ? `Signed into Echo account: ${email}` : "Signed into Echo account",
  octUnlinked: "Not signed into Echo; sign in or enter a third-party gateway key below",
  octExpired: "Echo session expired; sign in again to use account credits",
  octCredits: (credits) => `Credits: ${credits}`,
  octAutoKeyNote: "Uses your signed-in Echo account credits automatically — no manual API key required.",
  providerLabel: "Provider",
  providers: {
    auto: "Auto (Echo account / Gateway / Env first)",
    echo_account: "Echo Account Credits (Recommended)",
    echo_gateway: "Echo Media Gateway (OpenAI Images / Videos compat)",
    volcano: "Volcano Ark (Seedream / Seedance)",
    agnes: "Agnes AI Gateway",
    openai: "OpenAI-compatible Image API",
  },
  baseUrlLabel: "Gateway Base URL",
  apiKeyLabel: "API Key",
  apiKeyKeepHint: (hint) =>
    hint ? `Saved (${hint}, leave blank to keep)` : "Saved (leave blank to keep)",
  apiKeyPlaceholder: "Enter a new API key (stored server-side only)",
  clearApiKey: "Clear key",
  imageModelLabel: "Default image model",
  videoModelLabel: "Default video model",
  presetsLabel: "Presets",
  testConnection: "Test connection",
  testing: "Testing…",
  testSuccess: (modelsFound, latencyMs) =>
    modelsFound > 0
      ? `Connected (${latencyMs}ms · ${modelsFound} models available)`
      : `Connected (${latencyMs}ms)`,
  testFailed: (reason) => `Connection check failed: ${reason}`,
  save: "Save media settings",
  saving: "Saving…",
  saved: "Echo Media Studio settings saved",
  loadFailed: "Unable to load media plugin settings right now",
  saveFailed: "Failed to save media plugin settings",
};

const echoMediaJaJP: EchoMediaConfigCopy = {
  sectionTitle: "画像・動画生成サービス設定",
  sectionHint:
    "設定すると、CodeBuddy / AGY / DSH / Codex / OpenCode のすべてから画像・動画を生成できます。",
  imageStatus: "画像生成",
  videoStatus: "動画生成",
  ready: "準備完了",
  needsSetup: "要設定",
  envDetected: (providers) => `環境変数で検出済み：${providers}`,
  octLinked: (email) =>
    email ? `Echo アカウント連携済み：${email}` : "Echo アカウント連携済み",
  octUnlinked: "Echo アカウント未ログインです。ログインするか下の外部ゲートウェイを設定してください",
  octExpired: "Echo アカウントのセッションが期限切れです。再ログインしてください",
  octCredits: (credits) => `残高クレジット：${credits}`,
  octAutoKeyNote: "ログイン中の Echo アカウントクレジットで自動認証されるため、API Key の入力は不要です。",
  providerLabel: "プロバイダー",
  providers: {
    auto: "自動（Echo アカウント / ゲートウェイ / 環境変数優先）",
    echo_account: "Echo アカウントクレジット直結（推奨）",
    echo_gateway: "Echo メディアゲートウェイ（Images / Videos 互換）",
    volcano: "Volcano Ark（Seedream / Seedance）",
    agnes: "Agnes AI ゲートウェイ",
    openai: "OpenAI 互換画像 API",
  },
  baseUrlLabel: "ゲートウェイ Base URL",
  apiKeyLabel: "API Key",
  apiKeyKeepHint: (hint) =>
    hint ? `保存済み（${hint}、空欄で維持）` : "保存済み（空欄で維持）",
  apiKeyPlaceholder: "新しい API Key を入力（サーバー側のみ保存）",
  clearApiKey: "キーを削除",
  imageModelLabel: "既定の画像モデル",
  videoModelLabel: "既定の動画モデル",
  presetsLabel: "おすすめプリセット",
  testConnection: "接続テスト",
  testing: "テスト中…",
  testSuccess: (modelsFound, latencyMs) =>
    modelsFound > 0
      ? `接続成功（${latencyMs}ms · ${modelsFound} モデル利用可能）`
      : `接続成功（${latencyMs}ms）`,
  testFailed: (reason) => `接続テスト失敗：${reason}`,
  save: "設定を保存",
  saving: "保存中…",
  saved: "Echo メディア制作の設定を保存しました",
  loadFailed: "プラグイン設定を読み込めませんでした",
  saveFailed: "設定の保存に失敗しました",
};

const echoMediaKoKR: EchoMediaConfigCopy = {
  sectionTitle: "이미지 · 동영상 생성 서비스 설정",
  sectionHint:
    "설정하면 CodeBuddy, AGY, DSH, Codex, OpenCode 모두 기본 도구로 이미지와 동영상을 생성할 수 있습니다.",
  imageStatus: "이미지 생성",
  videoStatus: "동영상 생성",
  ready: "준비됨",
  needsSetup: "설정 필요",
  envDetected: (providers) => `서버 환경 변수 감지됨: ${providers}`,
  octLinked: (email) =>
    email ? `Echo 계정 연결됨: ${email}` : "Echo 계정 연결됨",
  octUnlinked: "Echo 계정에 로그인되어 있지 않습니다. 로그인하거나 아래 게이트웨이 키를 입력하세요",
  octExpired: "Echo 계정 세션이 만료되었습니다. 다시 로그인해 주세요",
  octCredits: (credits) => `남은 크레딧: ${credits}`,
  octAutoKeyNote: "로그인된 Echo 계정 크레딧으로 자동 인증되므로 별도 API Key가 필요하지 않습니다.",
  providerLabel: "서비스 제공자",
  providers: {
    auto: "자동 (Echo 계정 / 게이트웨이 / 환경 변수 우선)",
    echo_account: "Echo 계정 크레딧 직결 (추천)",
    echo_gateway: "Echo 미디어 게이트웨이 (Images / Videos 호환)",
    volcano: "Volcano Ark (Seedream / Seedance)",
    agnes: "Agnes AI 게이트웨이",
    openai: "OpenAI 호환 이미지 API",
  },
  baseUrlLabel: "게이트웨이 Base URL",
  apiKeyLabel: "API Key",
  apiKeyKeepHint: (hint) =>
    hint ? `저장됨 (${hint}, 비워두면 유지)` : "저장됨 (비워두면 유지)",
  apiKeyPlaceholder: "새 API Key 입력 (서버에만 저장됨)",
  clearApiKey: "키 삭제",
  imageModelLabel: "기본 이미지 모델",
  videoModelLabel: "기본 동영상 모델",
  presetsLabel: "추천 프리셋",
  testConnection: "연결 테스트",
  testing: "테스트 중…",
  testSuccess: (modelsFound, latencyMs) =>
    modelsFound > 0
      ? `연결 성공 (${latencyMs}ms · 모델 ${modelsFound}개)`
      : `연결 성공 (${latencyMs}ms)`,
  testFailed: (reason) => `연결 테스트 실패: ${reason}`,
  save: "설정 저장",
  saving: "저장 중…",
  saved: "Echo 미디어 스튜디오 설정을 저장했습니다",
  loadFailed: "미디어 플러그인 설정을 불러올 수 없습니다",
  saveFailed: "설정 저장에 실패했습니다",
};

export function echoMediaConfigCopy(locale: string): EchoMediaConfigCopy {
  if (locale.startsWith("zh")) return echoMediaZhCN;
  if (locale.startsWith("ja")) return echoMediaJaJP;
  if (locale.startsWith("ko")) return echoMediaKoKR;
  return echoMediaEnUS;
}

function resolveHostBrand(brand?: string): string {
  if (brand?.trim()) return brand.trim();
  if (typeof document !== "undefined") {
    const host = document.documentElement?.dataset?.echoBrand?.trim();
    if (host) return host;
  }
  return "ECHO AI";
}

export function pluginStoreCopy(
  locale: string,
  brand?: string,
): PluginStoreCopy {
  const base = locale.startsWith("zh")
    ? zhCN
    : locale.startsWith("ja")
      ? jaJP
      : locale.startsWith("ko")
        ? koKR
        : enUS;
  const resolvedBrand = resolveHostBrand(brand);
  if (resolvedBrand === "ECHO AI") return base;
  return {
    ...base,
    sectionHint: base.sectionHint.replace("ECHO AI", resolvedBrand),
  };
}
