/**
 * Copy for installing execution engines (Codex, OpenCode) from the store:
 * the HUB 应用 「执行引擎」 group and the install row in the composer's
 * engine menu.
 */

export type EngineInstallErrorCode =
  | "download_failed"
  | "disk_full"
  | "busy"
  | "install_failed"
  | "update_failed"
  | "network_timeout"
  | "proxy_error"
  | "registry_etarget"
  | "integrity_mismatch"
  | "verify_failed"
  | "permission_denied"
  | "unsupported_platform";

export type ManagedEngineDescriptionKey =
  | "codex"
  | "opencode"
  | "opencode-v2"
  | "codebuddy"
  | "antigravity"
  | "dsh"
  | "claude-code"
  | "qwen-code"
  | "kimi-code"
  | "pi"
  | "zcode"
  | "hermes"
  | "minimax-code";

export interface EngineStoreCopy {
  sectionTitle: string;
  sectionHint: string;
  descriptions: Record<ManagedEngineDescriptionKey, string>;
  checking: string;
  checkUpdatesNow: string;
  checkingUpdates: string;
  updateAll: (count: number) => string;
  updatesAvailableBadge: (count: number) => string;
  allUpToDate: string;
  upToDate: string;
  updateBadge: (version: string) => string;
  newVersionAvailable: (latest: string, current: string | null) => string;
  systemVersion: (version: string) => string;
  updateEngine: (engine: string) => string;
  checkUpdatesUpToDateToast: string;
  checkUpdatesFoundToast: (count: number) => string;
  checkUpdatesPartialErrorToast: string;
  menuUpdateHint: (version: string) => string;
  pendingActivation: (version: string, tasks: number) => string;
  checkUpdate: string;
  rollbackVersion: (version: string | null) => string;
  install: string;
  update: string;
  uninstall: string;
  manage: (engine: string) => string;
  viewDetails: (engine: string) => string;
  installEngine: (engine: string) => string;
  size: (megabytes: number) => string;
  ready: (version: string) => string;
  bundled: (version: string) => string;
  configured: string;
  system: string;
  notInstalled: string;
  updateAvailable: (version: string) => string;
  unsupported: string;
  downloading: (percent: number, source: string) => string;
  unpacking: string;
  sources: Record<"mirror" | "upstream", string>;
  errors: Record<EngineInstallErrorCode, string>;
  adminOnly: string;
  /** The engine menu's row for an engine this computer does not have yet. */
  menuInstall: (megabytes: number) => string;
  /** The same row after one click: the download starts on the next. */
  menuConfirmInstall: (megabytes: number) => string;
  installed: (engine: string) => string;
  unavailable: string;
  moreAcpEngines: (count: number) => string;
  hideMoreAcpEngines: string;
}

const zhCN: EngineStoreCopy = {
  checking: "正在检查官方稳定版…",
  checkUpdatesNow: "检查更新",
  checkingUpdates: "检查中…",
  updateAll: (count) => `一键更新 (${count})`,
  updatesAvailableBadge: (count) => `有 ${count} 个可更新`,
  allUpToDate: "已是最新",
  upToDate: "已是最新",
  updateBadge: (version) => `新版本 v${version}`,
  newVersionAvailable: (latest, current) =>
    current
      ? `有新版本 v${latest}（当前 v${current}）`
      : `有新版本 v${latest}`,
  systemVersion: (version) => `本机程序 · ${version}`,
  updateEngine: (engine) => `更新${engine}`,
  checkUpdatesUpToDateToast: "所有已安装引擎已是最新稳定版",
  checkUpdatesFoundToast: (count) => `发现 ${count} 个引擎有官方新版本可同步`,
  checkUpdatesPartialErrorToast: "部分引擎版本检查失败，请检查网络连接后重试",
  menuUpdateHint: (version) => `有新版本 v${version} · 可在 HUB 执行引擎更新`,
  checkUpdate: "检查并升级稳定版",
  pendingActivation: (version, tasks) =>
    `v${version} 已就绪 · 等待 ${tasks} 个任务结束后切换`,
  rollbackVersion: (version) =>
    version ? `回退到 v${version}` : "回退（暂无上一版本）",
  sectionTitle: "执行引擎",
  sectionHint:
    "统一管理内置执行引擎与标准 ACP 协议引擎，支持一键安装、独立升级回退、接入外部 ACP Agent 并自动发现模型。",
  descriptions: {
    codebuddy: "腾讯官方 CLI · HY4 与官方模型目录",
    antigravity: "Google 官方 Antigravity CLI (agy) · Gemini 4 / 3.8 模型与原生能力",
    dsh: "DeepSeek 官方 Harness CLI (dsh) · ACP 内核与 DeepSeek V4 / V3.2",
    codex: "OpenAI 的编程智能体，擅长改代码、跑命令",
    opencode:
      "开源编程智能体，可用免费模型（需连接 OpenCode Zen 并填入 API Key）",
    "opencode-v2":
      "OpenCode v2 原生 ACP · 支持 Google AI Ultra（独立月度额度 / Gemini 4）与多平台 OAuth",
    "claude-code": "Anthropic Claude Code · 官方 ACP 适配与 Agent SDK 能力",
    "qwen-code": "阿里通义千问 Qwen Code · 原生 ACP 编程助手",
    "kimi-code": "月之暗面 Kimi Code CLI · 原生 ACP 编码智能体",
    pi: "极简开源编程 Agent (Pi) · 内置 pi-acp，支持 Google AI Ultra 独立额度",
    zcode: "ZCode 编程智能体 · 标准 ACP 服务端桥接",
    hermes: "Nous Research Hermes Agent · 自主进化技能，支持 Google AI Ultra 独立额度",
    "minimax-code":
      "MiniMax 官方开源编码智能体 (mcode) · 原生 ACP 协议，支持 Coding Plan 与 MINIMAX_API_KEY",
  },
  install: "安装",
  update: "更新",
  uninstall: "卸载",
  manage: (engine) => `管理${engine}`,
  viewDetails: (engine) => `查看${engine}详情`,
  installEngine: (engine) => `安装${engine}`,
  size: (megabytes) => `约 ${megabytes} MB`,
  ready: (version) => `已安装 · ${version}`,
  bundled: (version) => `随应用提供 · ${version}`,
  configured: "使用配置里指定的程序",
  system: "使用这台电脑上已有的程序",
  notInstalled: "未安装",
  updateAvailable: (version) => `需要更新到 ${version}`,
  unsupported: "这台电脑的系统暂不支持",
  downloading: (percent, source) => `正在从${source}下载 ${percent}%`,
  unpacking: "正在安装…",
  sources: { mirror: " Echo 镜像", upstream: "官方源" },
  errors: {
    download_failed:
      "下载失败：Echo 镜像和官方源都没有下载到校验一致的安装包，请检查网络后重试。",
    disk_full: "磁盘空间不足，清理一些空间后再试。",
    busy: "引擎正在运行或正在安装，先结束使用它的任务再试。",
    install_failed: "安装没有完成，请重试。",
    update_failed: "检查或更新引擎版本没有完成，请重试。",
    network_timeout: "下载或请求超时，请检查网络连接或代理后重试。",
    proxy_error: "代理连接失败，请检查系统代理/VPN 设置或关闭无效代理后重试。",
    registry_etarget: "官方源尚未同步该新版本元数据，请稍后重试或点击「检查更新」。",
    integrity_mismatch: "安装包校验失败，Echo 已尝试隔离缓存重试；请检查网络后重试。",
    verify_failed: "引擎包已解压，但本地启动自检失败，请尝试重新安装或查看错误详情。",
    permission_denied: "没有写入目标目录的权限，或被安全软件/占用的进程拦截，请关闭占用后重试。",
    unsupported_platform: "这台电脑的系统暂不支持这个引擎。",
  },
  adminOnly: "由管理员安装",
  menuInstall: (megabytes) => `还没安装 · 点击安装（约 ${megabytes} MB）`,
  menuConfirmInstall: (megabytes) => `再点一次开始下载（约 ${megabytes} MB）`,
  installed: (engine) => `${engine} 已安装，可以使用了`,
  unavailable: "暂时读不到引擎状态",
  moreAcpEngines: (count) => `展开其余 ${count} 个社区/ACP 引擎`,
  hideMoreAcpEngines: "收起其余社区/ACP 引擎",
};

const enUS: EngineStoreCopy = {
  checking: "Checking the official stable release…",
  checkUpdatesNow: "Check for updates",
  checkingUpdates: "Checking…",
  updateAll: (count) => `Update all (${count})`,
  updatesAvailableBadge: (count) =>
    `${count} update${count === 1 ? "" : "s"} available`,
  allUpToDate: "Up to date",
  upToDate: "Up to date",
  updateBadge: (version) => `v${version} available`,
  newVersionAvailable: (latest, current) =>
    current
      ? `Update available: v${latest} (current v${current})`
      : `Update available: v${latest}`,
  systemVersion: (version) => `System install · ${version}`,
  updateEngine: (engine) => `Update ${engine}`,
  checkUpdatesUpToDateToast: "All installed engines are up to date",
  checkUpdatesFoundToast: (count) =>
    `Found updates for ${count} engine${count === 1 ? "" : "s"}`,
  checkUpdatesPartialErrorToast:
    "Some engine update checks failed. Check your network and try again.",
  menuUpdateHint: (version) =>
    `Update v${version} available in HUB Execution Engines`,
  checkUpdate: "Check and update",
  pendingActivation: (version, tasks) =>
    `v${version} ready · Waiting for ${tasks} tasks to finish`,
  rollbackVersion: (version) =>
    version ? `Roll back to v${version}` : "Rollback unavailable",
  sectionTitle: "Execution engines",
  sectionHint:
    "Manage built-in and ACP-native execution engines in one place — one-click install, independent updates, rollbacks, and automatic model discovery.",
  descriptions: {
    codebuddy: "Official Tencent CLI · HY4 and official model catalog",
    antigravity: "Official Google Antigravity CLI (agy) · Gemini 4 / 3.8 models & reasoning",
    dsh: "Official DeepSeek Harness CLI (dsh) · ACP kernel with DeepSeek V4 / V3.2",
    codex: "OpenAI's coding agent for editing code and running commands",
    opencode:
      "Open-source coding agent with free models (connect OpenCode Zen and enter an API key)",
    "opencode-v2":
      "OpenCode v2 native ACP · supports Google AI Ultra independent monthly allowance (Gemini 4)",
    "claude-code": "Anthropic Claude Code via official ACP adapter & Agent SDK",
    "qwen-code": "Alibaba Qwen Code CLI · native ACP coding agent",
    "kimi-code": "Moonshot Kimi Code CLI · native ACP coding agent",
    pi: "Minimal open-source coding agent (Pi) with pi-acp and Google AI Ultra quota support",
    zcode: "ZCode coding agent via standard ACP server bridge",
    hermes: "Nous Research Hermes Agent · self-improving skills with Google AI Ultra quota support",
    "minimax-code":
      "Official MiniMax open-source coding agent (mcode) · native ACP with Coding Plan & MINIMAX_API_KEY",
  },
  install: "Install",
  update: "Update",
  uninstall: "Uninstall",
  manage: (engine) => `Manage ${engine}`,
  viewDetails: (engine) => `View ${engine} details`,
  installEngine: (engine) => `Install ${engine}`,
  size: (megabytes) => `About ${megabytes} MB`,
  ready: (version) => `Installed · ${version}`,
  bundled: (version) => `Included with the app · ${version}`,
  configured: "Uses the program set in the configuration",
  system: "Uses the program already on this computer",
  notInstalled: "Not installed",
  updateAvailable: (version) => `Needs an update to ${version}`,
  unsupported: "Not available for this computer's system yet",
  downloading: (percent, source) => `Downloading from ${source} · ${percent}%`,
  unpacking: "Installing…",
  sources: { mirror: "the Echo mirror", upstream: "the official source" },
  errors: {
    download_failed:
      "The download failed: neither the Echo mirror nor the official source delivered a package that matches its checksum. Check the network and try again.",
    disk_full: "Not enough disk space. Free some space and try again.",
    busy: "The engine is running or being installed. Finish the tasks that use it and try again.",
    install_failed: "The installation did not finish. Try again.",
    update_failed: "Checking or updating the engine release did not finish. Try again.",
    network_timeout: "The download or registry request timed out. Check your connection or proxy and try again.",
    proxy_error: "Proxy connection failed. Check your system proxy or VPN settings and try again.",
    registry_etarget: "The official registry has not propagated that version yet. Wait a moment or refresh updates and retry.",
    integrity_mismatch: "Package checksum verification failed. Check your network and try again.",
    verify_failed: "The engine unpacked, but its local launch self-check failed. Reinstall or inspect the error detail.",
    permission_denied: "Permission denied writing to the engine directory, or files are locked by another process. Close running processes and retry.",
    unsupported_platform:
      "This engine is not available for this computer's system yet.",
  },
  adminOnly: "Installed by an admin",
  menuInstall: (megabytes) =>
    `Not installed · click to install (about ${megabytes} MB)`,
  menuConfirmInstall: (megabytes) =>
    `Click again to start the download (about ${megabytes} MB)`,
  installed: (engine) => `${engine} is installed and ready`,
  unavailable: "Engine status is unavailable right now",
  moreAcpEngines: (count) => `Show ${count} more community ACP engines`,
  hideMoreAcpEngines: "Hide community ACP engines",
};

const jaJP: EngineStoreCopy = {
  checking: "公式安定版を確認中…",
  checkUpdatesNow: "更新を確認",
  checkingUpdates: "確認中…",
  updateAll: (count) => `すべて更新 (${count})`,
  updatesAvailableBadge: (count) => `${count} 件の更新あり`,
  allUpToDate: "最新です",
  upToDate: "最新",
  updateBadge: (version) => `v${version} 利用可能`,
  newVersionAvailable: (latest, current) =>
    current
      ? `新しいバージョン v${latest}（現在 v${current}）`
      : `新しいバージョン v${latest}`,
  systemVersion: (version) => `ローカル実行ファイル · ${version}`,
  updateEngine: (engine) => `${engine} を更新`,
  checkUpdatesUpToDateToast: "インストール済みのエンジンはすべて最新です",
  checkUpdatesFoundToast: (count) =>
    `${count} 件のエンジンで新しい公式バージョンが見つかりました`,
  checkUpdatesPartialErrorToast:
    "一部のエンジンの更新確認に失敗しました。ネットワークを確認して再試行してください。",
  menuUpdateHint: (version) =>
    `新バージョン v${version} · HUB の実行エンジンから更新できます`,
  checkUpdate: "確認して更新",
  pendingActivation: (version, tasks) =>
    `v${version} 準備完了 · ${tasks} 件のタスク完了待ち`,
  rollbackVersion: (version) =>
    version ? `v${version} に戻す` : "戻せるバージョンなし",
  sectionTitle: "実行エンジン",
  sectionHint:
    "組み込み・ACP 実行エンジンを一括管理できます。ワンクリック導入、個別更新・ロールバックやモデルの自動検出に対応しています。",
  descriptions: {
    codebuddy: "Tencent 公式 CLI · HY4 と公式モデル一覧",
    antigravity: "Google 公式 Antigravity CLI (agy) · Gemini 4 / 3.8 モデル対応",
    dsh: "DeepSeek 公式 Harness CLI (dsh) · ACP カーネルと DeepSeek モデル",
    codex:
      "コードの編集やコマンド実行が得意な OpenAI のコーディングエージェント",
    opencode:
      "無料モデルを使えるオープンソースのコーディングエージェント（OpenCode Zen の接続と API キーが必要）",
    "opencode-v2":
      "OpenCode v2 ネイティブ ACP · Google AI Ultra 独立月間枠（Gemini 4）対応",
    "claude-code": "Anthropic Claude Code · 公式 ACP アダプターと Agent SDK 対応",
    "qwen-code": "Alibaba Qwen Code CLI · ネイティブ ACP コーディングエージェント",
    "kimi-code": "Moonshot Kimi Code CLI · ネイティブ ACP コーディングエージェント",
    pi: "ミニマルな OSS コーディングエージェント (Pi) · pi-acp 同梱",
    zcode: "ZCode コーディングエージェント · 標準 ACP サーバーブリッジ",
    hermes: "Nous Research Hermes Agent · 自己進化スキル＆ACP 対応",
    "minimax-code":
      "MiniMax 公式オープンソース・コーディングエージェント (mcode) · ネイティブ ACP 対応",
  },
  install: "インストール",
  update: "更新",
  uninstall: "アンインストール",
  manage: (engine) => `${engine} を管理`,
  viewDetails: (engine) => `${engine} の詳細を表示`,
  installEngine: (engine) => `${engine} をインストール`,
  size: (megabytes) => `約 ${megabytes} MB`,
  ready: (version) => `インストール済み · ${version}`,
  bundled: (version) => `アプリに同梱 · ${version}`,
  configured: "設定で指定したプログラムを使用",
  system: "このコンピューターにあるプログラムを使用",
  notInstalled: "未インストール",
  updateAvailable: (version) => `${version} への更新が必要です`,
  unsupported: "このコンピューターのシステムにはまだ対応していません",
  downloading: (percent, source) => `${source}からダウンロード中 ${percent}%`,
  unpacking: "インストール中…",
  sources: { mirror: " Echo ミラー", upstream: "公式ソース" },
  errors: {
    download_failed:
      "ダウンロードに失敗しました。Echo ミラーと公式ソースのどちらからもチェックサムが一致するパッケージを取得できませんでした。ネットワークを確認して再試行してください。",
    disk_full:
      "ディスクの空き容量が足りません。空きを作ってから再試行してください。",
    busy: "エンジンが実行中またはインストール中です。使用中のタスクを終えてから再試行してください。",
    install_failed: "インストールが完了しませんでした。再試行してください。",
    update_failed: "更新の確認または適用が完了しませんでした。再試行してください。",
    network_timeout: "ダウンロードまたは通信がタイムアウトしました。ネットワークやプロキシを確認して再試行してください。",
    proxy_error: "プロキシ接続に失敗しました。プロキシ／VPN 設定を確認して再試行してください。",
    registry_etarget: "公式レジストリに該当バージョンがまだ反映されていません。少し待ってから再試行してください。",
    integrity_mismatch: "パッケージの整合性検証に失敗しました。ネットワークを確認して再試行してください。",
    verify_failed: "パッケージは展開されましたが、起動セルフチェックに失敗しました。再インストールしてください。",
    permission_denied: "ディレクトリへの書き込み権限がないか、他プロセスまたはセキュリティソフトがファイルをロックしています。",
    unsupported_platform:
      "このエンジンはこのコンピューターのシステムにまだ対応していません。",
  },
  adminOnly: "管理者がインストール",
  menuInstall: (megabytes) =>
    `未インストール · クリックしてインストール（約 ${megabytes} MB）`,
  menuConfirmInstall: (megabytes) =>
    `もう一度クリックするとダウンロードを開始します（約 ${megabytes} MB）`,
  installed: (engine) => `${engine} をインストールしました。使用できます`,
  unavailable: "エンジンの状態を読み込めません",
  moreAcpEngines: (count) => `他 ${count} 件の ACP エンジンを表示`,
  hideMoreAcpEngines: "ACP エンジン一覧を閉じる",
};

const koKR: EngineStoreCopy = {
  checking: "공식 안정 버전 확인 중…",
  checkUpdatesNow: "업데이트 확인",
  checkingUpdates: "확인 중…",
  updateAll: (count) => `모두 업데이트 (${count})`,
  updatesAvailableBadge: (count) => `업데이트 ${count}개`,
  allUpToDate: "최신 상태",
  upToDate: "최신",
  updateBadge: (version) => `v${version} 출시`,
  newVersionAvailable: (latest, current) =>
    current
      ? `새 버전 v${latest} (현재 v${current})`
      : `새 버전 v${latest}`,
  systemVersion: (version) => `시스템 설치 · ${version}`,
  updateEngine: (engine) => `${engine} 업데이트`,
  checkUpdatesUpToDateToast: "설치된 모든 엔진이 최신 안정 버전입니다",
  checkUpdatesFoundToast: (count) =>
    `${count}개 엔진의 새 공식 버전을 찾았습니다`,
  checkUpdatesPartialErrorToast:
    "일부 엔진의 업데이트 확인에 실패했습니다. 네트워크를 확인하고 다시 시도하세요.",
  menuUpdateHint: (version) =>
    `새 버전 v${version} · HUB 실행 엔진에서 업데이트 가능`,
  checkUpdate: "확인 및 업데이트",
  pendingActivation: (version, tasks) =>
    `v${version} 준비 완료 · 작업 ${tasks}개 완료 대기`,
  rollbackVersion: (version) =>
    version ? `v${version}로 되돌리기` : "이전 버전 없음",
  sectionTitle: "실행 엔진",
  sectionHint:
    "내장 및 ACP 실행 엔진을 한곳에서 관리합니다. 원클릭 설치, 개별 업데이트·롤백과 자동 모델 감지를 지원합니다.",
  descriptions: {
    codebuddy: "Tencent 공식 CLI · HY4 및 공식 모델 목록",
    antigravity: "Google 공식 Antigravity CLI (agy) · Gemini 4 / 3.8 모델 및 추론 강도",
    dsh: "DeepSeek 공식 Harness CLI (dsh) · ACP 커널 및 DeepSeek V4 / V3.2",
    codex: "코드 수정과 명령 실행에 강한 OpenAI의 코딩 에이전트",
    opencode:
      "무료 모델을 쓸 수 있는 오픈 소스 코딩 에이전트(OpenCode Zen 연결과 API 키 필요)",
    "opencode-v2":
      "OpenCode v2 네이티브 ACP · Google AI Ultra 독립 월간 할당량(Gemini 4) 지원",
    "claude-code": "Anthropic Claude Code · 공식 ACP 어댑터 및 Agent SDK 지원",
    "qwen-code": "Alibaba Qwen Code CLI · 네이티브 ACP 코딩 에이전트",
    "kimi-code": "Moonshot Kimi Code CLI · 네이티브 ACP 코딩 에이전트",
    pi: "미니멀 오픈 소스 코딩 에이전트 (Pi) · pi-acp 어댑터 내장",
    zcode: "ZCode 코딩 에이전트 · 표준 ACP 서버 브리지",
    hermes: "Nous Research Hermes Agent · 자가 발전 스킬 및 ACP 지원",
    "minimax-code":
      "MiniMax 공식 오픈 소스 코딩 에이전트 (mcode) · 네이티브 ACP 및 MINIMAX_API_KEY 지원",
  },
  install: "설치",
  update: "업데이트",
  uninstall: "제거",
  manage: (engine) => `${engine} 관리`,
  viewDetails: (engine) => `${engine} 상세 보기`,
  installEngine: (engine) => `${engine} 설치`,
  size: (megabytes) => `약 ${megabytes} MB`,
  ready: (version) => `설치됨 · ${version}`,
  bundled: (version) => `앱에 포함 · ${version}`,
  configured: "구성에서 지정한 프로그램 사용",
  system: "이 컴퓨터에 있는 프로그램 사용",
  notInstalled: "설치되지 않음",
  updateAvailable: (version) => `${version}(으)로 업데이트 필요`,
  unsupported: "이 컴퓨터의 시스템은 아직 지원하지 않습니다",
  downloading: (percent, source) => `${source}에서 내려받는 중 ${percent}%`,
  unpacking: "설치하는 중…",
  sources: { mirror: " Echo 미러", upstream: "공식 소스" },
  errors: {
    download_failed:
      "다운로드에 실패했습니다. Echo 미러와 공식 소스 모두에서 체크섬이 일치하는 패키지를 받지 못했습니다. 네트워크를 확인하고 다시 시도하세요.",
    disk_full: "디스크 공간이 부족합니다. 공간을 확보한 뒤 다시 시도하세요.",
    busy: "엔진이 실행 중이거나 설치 중입니다. 사용 중인 작업을 끝낸 뒤 다시 시도하세요.",
    install_failed: "설치를 완료하지 못했습니다. 다시 시도하세요.",
    update_failed: "엔진 버전 확인 또는 업데이트를 완료하지 못했습니다. 다시 시도하세요.",
    network_timeout: "다운로드 또는 요청 시간이 초과되었습니다. 네트워크나 프록시를 확인한 뒤 다시 시도하세요.",
    proxy_error: "프록시 연결에 실패했습니다. 시스템 프록시 또는 VPN 설정을 확인하고 다시 시도하세요.",
    registry_etarget: "공식 레지스트리에 해당 버전이 아직 반영되지 않았습니다. 잠시 후 다시 시도하세요.",
    integrity_mismatch: "패키지 무결성 검사에 실패했습니다. 네트워크를 확인한 뒤 다시 시도하세요.",
    verify_failed: "패키지 압축은 해제되었지만 로컬 실행 자가 점검에 실패했습니다. 다시 설치해 보세요.",
    permission_denied: "대상 폴더 쓰기 권한이 없거나 다른 프로세스가 파일을 잠그고 있습니다. 사용 중인 작업을 닫고 다시 시도하세요.",
    unsupported_platform:
      "이 엔진은 이 컴퓨터의 시스템을 아직 지원하지 않습니다.",
  },
  adminOnly: "관리자가 설치",
  menuInstall: (megabytes) =>
    `설치되지 않음 · 클릭하여 설치(약 ${megabytes} MB)`,
  menuConfirmInstall: (megabytes) =>
    `한 번 더 클릭하면 다운로드를 시작합니다(약 ${megabytes} MB)`,
  installed: (engine) => `${engine}이(가) 설치되어 사용할 수 있습니다`,
  unavailable: "지금은 엔진 상태를 읽을 수 없습니다",
  moreAcpEngines: (count) => `추가 ACP 엔진 ${count}개 보기`,
  hideMoreAcpEngines: "추가 ACP 엔진 접기",
};

export function engineStoreCopy(locale: string): EngineStoreCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
