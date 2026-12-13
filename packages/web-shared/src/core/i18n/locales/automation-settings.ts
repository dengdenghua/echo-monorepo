export interface AutomationSettingsCopy {
  capability: {
    sitePermissionsSaved: string;
    extensionVersion: string;
    devBuild: string;
    relayReconnectHelp: string;
    browserSettingSaved: string;
    desktopSettingSaved: string;
    savedRestartCatalog: string;
    savedAddedToCatalog: string;
    savedRemovedFromCatalog: string;
    couldNotSave: string;
    loadingBrowser: string;
    browserTitle: string;
    browserDescription: string;
    allowBrowserActions: string;
    allowBrowserDescription: string;
    extensionConnection: string;
    extensionConnectionDesc: string;
    reconnectExtension: string;
    relayLabel: string;
    online: string;
    reconnecting: string;
    offline: string;
    rememberSitePermissions: string;
    rememberSitePermissionsDesc: string;
    onlyAllowlisted: string;
    onlyAllowlistedDesc: string;
    allowedSites: string;
    blockedSites: string;
    saving: string;
    saveSitePermissions: string;
    openLinksIn: string;
    openLinksInDesc: string;
    linkOpenTargetAria: string;
    externalBrowser: string;
    insideEcho: string;
    localUrlTarget: string;
    localUrlTargetDesc: string;
    loadingDesktop: string;
    permAllowed: string;
    permNotAllowed: string;
    permDesktopOnly: string;
    desktopTitle: string;
    desktopDescription: string;
    allowDesktopActions: string;
    allowDesktopDescription: string;
    macPermissions: string;
    desktopExecutorPermissions: string;
    permissionsAutoRefresh: string;
    permissionsConnectExecutor: string;
    screenRecording: string;
    accessibility: string;
    openSettings: string;
    twoGatesHint: string;
  };
  pluginCard: {
    actions: {
      install: string;
      enable: string;
      disable: string;
      uninstall: string;
    };
    statuses: {
      unavailable: string;
      notInstalled: string;
      enabled: string;
      waitingHost: string;
      disabled: string;
    };
    ariaLabel: string;
    computerControlTitle: string;
    browserControlTitle: string;
    loading: string;
    footerHint: string;
  };
  security: {
    approvalRulesTab: string;
    sandboxExecutionTab: string;
    approvalRulesHeading: string;
    approvalRulesDescription: string;
  };
  diagnostics: {
    checkLabels: Record<string, string>;
    states: Record<string, string>;
    heading: string;
    checking: string;
    checkAgain: string;
    blocked: string;
    readyUnverified: string;
    missingDriverHint: string;
    loadError: string;
  };
  pip: {
    shrinkPreview: string;
    expandPreview: string;
  };
  codexRadar: {
    title: string;
    description: string;
    checking: string;
    checkNow: string;
    bundled: string;
    notBundled: string;
    latestUpstream: string;
    lastChecked: string;
    unavailableHint: string;
    approvedVersion: (version: string) => string;
    availableVersion: (version: string) => string;
    approving: string;
    approveForNextRelease: string;
    upToDate: string;
    checkFailedPrefix: string;
    viewReleaseNotes: string;
  };
}

const zhCN: AutomationSettingsCopy = {
  capability: {
    sitePermissionsSaved: "网站权限已保存",
    extensionVersion: "扩展版本",
    devBuild: "开发版",
    relayReconnectHelp:
      "打开 Chrome 扩展页，确认 Echo Browser Relay 已启用；再打开扩展侧栏重连。",
    browserSettingSaved: "浏览器自动化设置已保存",
    desktopSettingSaved: "桌面自动化设置已保存",
    savedRestartCatalog: "设置已保存；重启后端后刷新工具目录",
    savedAddedToCatalog: "已立即加入后续对话的工具目录",
    savedRemovedFromCatalog: "已立即阻止调用并从后续工具目录移除",
    couldNotSave: "保存失败",
    loadingBrowser: "正在读取浏览器能力…",
    browserTitle: "浏览器自动化",
    browserDescription:
      "让 Echo 在你授权的浏览器标签页中查看、点击和输入。连接状态和开关都在这里集中管理。",
    allowBrowserActions: "允许浏览器操作",
    allowBrowserDescription:
      "关闭后，浏览器操作工具不会提供给智能体。",
    extensionConnection: "浏览器扩展连接",
    extensionConnectionDesc: "状态每 2 秒自动更新；断开后 10 秒内会变为离线。",
    reconnectExtension: "重新连接浏览器扩展",
    relayLabel: "Relay",
    online: "在线",
    reconnecting: "重连中",
    offline: "离线",
    rememberSitePermissions: "网站权限记忆",
    rememberSitePermissionsDesc:
      "把授权限定在网站范围。阻止列表始终优先；开启白名单后，未列出的网站不会被自动操作。支持 example.com 与 *.example.com。",
    onlyAllowlisted: "只操作允许的网站",
    onlyAllowlistedDesc: "关闭时采用全局允许，并继续遵守阻止列表。",
    allowedSites: "允许的网站",
    blockedSites: "始终阻止的网站",
    saving: "保存中…",
    saveSitePermissions: "保存网站权限",
    openLinksIn: "链接打开方式",
    openLinksInDesc:
      "用于对话和资料里的普通网页链接；明确标注“外部打开”的按钮不受影响。",
    linkOpenTargetAria: "链接打开方式",
    externalBrowser: "外部浏览器",
    insideEcho: "ECHO AI 应用内",
    localUrlTarget: "本地网址打开方式",
    localUrlTargetDesc: "适用于 localhost、127.0.0.1 和 IPv6 回环地址。",
    loadingDesktop: "正在读取桌面能力…",
    permAllowed: "已允许",
    permNotAllowed: "未允许",
    permDesktopOnly: "仅桌面端可检测",
    desktopTitle: "桌面自动化",
    desktopDescription:
      "让 Echo 读取屏幕并操作本机应用。网页展示连接状态；操作由已连接的桌面执行端完成。",
    allowDesktopActions: "允许桌面操作",
    allowDesktopDescription:
      "关闭后，电脑操控工具不会进入智能体的可用工具目录。长任务豁免和现有审批规则保持不变。",
    macPermissions: "macOS 系统权限",
    desktopExecutorPermissions: "桌面执行端权限",
    permissionsAutoRefresh: "权限改变后会自动刷新。",
    permissionsConnectExecutor:
      "当前页面无法检测系统权限。请先连接当前机器的桌面执行端，再按该执行端的系统指引授权。",
    screenRecording: "屏幕录制",
    accessibility: "辅助功能",
    openSettings: "打开设置",
    twoGatesHint:
      "系统权限与 ECHO AI 总开关是两层控制：两者都就绪时桌面操控才可用。",
  },
  pluginCard: {
    actions: {
      install: "安装并启用",
      enable: "启用插件",
      disable: "停用插件",
      uninstall: "卸载插件",
    },
    statuses: {
      unavailable: "不可用",
      notInstalled: "未安装",
      enabled: "已启用",
      waitingHost: "等待运行条件",
      disabled: "已停用",
    },
    ariaLabel: "自动化插件",
    computerControlTitle: "电脑控制插件",
    browserControlTitle: "浏览器控制插件",
    loading: "加载中…",
    footerHint:
      "停用会撤销新的自动化调用。卸载保留个人数据，可重新安装；启用仍需满足下方授权与连接条件。",
  },
  security: {
    approvalRulesTab: "审批规则",
    sandboxExecutionTab: "沙箱与执行",
    approvalRulesHeading: "执行审批规则",
    approvalRulesDescription:
      "为具体工具设置允许或拒绝规则；浏览器与桌面总开关已移至各自设置页。",
  },
  diagnostics: {
    checkLabels: {
      pyautogui: "鼠标键盘与截图驱动",
      uia: "Windows 控件识别",
      vision: "视觉模型连接",
      desktop_session: "桌面权限与实际操作",
      playwright: "Playwright 驱动",
      electron: "内置浏览器连接",
      relay: "浏览器扩展连接",
      browser_execution: "浏览器运行时与实际操作",
    },
    states: {
      available: "驱动可用",
      unavailable: "驱动缺失或无法加载",
      unsupported: "不适用",
      connected: "已连接",
      disconnected: "未连接",
      configured: "已配置",
      unconfigured: "未配置",
      unverified: "待实际验证",
    },
    heading: "执行条件检查",
    checking: "检查中…",
    checkAgain: "重新检查",
    blocked: "尚不具备执行条件，请检查插件开关和驱动。",
    readyUnverified: "已检测到驱动；尚未验证完整操作。",
    missingDriverHint:
      "缺少驱动时，安装对应插件依赖并重启 ECHO AI 后端；可选驱动无需全部安装。",
    loadError: "无法读取执行条件，请重试或检查后端连接。",
  },
  pip: {
    shrinkPreview: "缩小画面",
    expandPreview: "放大画面",
  },
  codexRadar: {
    title: "Codex 引擎更新雷达",
    description:
      "自动发现 OpenAI 上游版本；批准后仅进入下一次 Echo 发版，不会热替换当前引擎。",
    checking: "检查中",
    checkNow: "检查 Codex 引擎更新",
    bundled: "当前内置",
    notBundled: "未内置",
    latestUpstream: "上游最新",
    lastChecked: "最近检查",
    unavailableHint:
      "此服务形态未内置 Codex 桌面引擎，更新雷达不可用；不影响后端服务。",
    approvedVersion: (v) => `v${v} 已批准，等待随下一版 Echo 发布。`,
    availableVersion: (v) => `发现 v${v}，等待管理员批准。`,
    approving: "批准中",
    approveForNextRelease: "批准纳入下一版本",
    upToDate: "当前已是最新内置版本。",
    checkFailedPrefix: "检查失败：",
    viewReleaseNotes: "查看 OpenAI 官方更新记录",
  },
};

const enUS: AutomationSettingsCopy = {
  capability: {
    sitePermissionsSaved: "Site permissions saved",
    extensionVersion: "Extension version",
    devBuild: "Dev",
    relayReconnectHelp:
      "Enable Echo Browser Relay in Chrome extensions, then open its side panel to reconnect.",
    browserSettingSaved: "Browser automation setting saved",
    desktopSettingSaved: "Desktop automation setting saved",
    savedRestartCatalog: "Saved; restart the backend to refresh the tool catalog",
    savedAddedToCatalog:
      "Added to the tool catalog for subsequent conversations",
    savedRemovedFromCatalog:
      "Calls are blocked and removed from subsequent tool catalogs",
    couldNotSave: "Could not save setting",
    loadingBrowser: "Loading browser capability…",
    browserTitle: "Browser automation",
    browserDescription:
      "Let Echo inspect, click, and type in browser tabs you authorize. Manage access and connection status here.",
    allowBrowserActions: "Allow browser actions",
    allowBrowserDescription:
      "When off, browser automation tools are not provided to agents.",
    extensionConnection: "Browser extension connection",
    extensionConnectionDesc:
      "Refreshes every 2 seconds and turns offline within 10 seconds of disconnecting.",
    reconnectExtension: "Reconnect browser extension",
    relayLabel: "Relay",
    online: "Online",
    reconnecting: "Reconnecting",
    offline: "Offline",
    rememberSitePermissions: "Remember site permissions",
    rememberSitePermissionsDesc:
      "Scope automation permission to websites. The block list always wins; allowlist mode prevents automation on unlisted sites. Supports example.com and *.example.com.",
    onlyAllowlisted: "Only automate allowed sites",
    onlyAllowlistedDesc:
      "When off, global access is allowed except for blocked sites.",
    allowedSites: "Allowed sites",
    blockedSites: "Always blocked sites",
    saving: "Saving…",
    saveSitePermissions: "Save site permissions",
    openLinksIn: "Open links in",
    openLinksInDesc:
      "Applies to regular web links in conversations and sources. Explicit external-open actions are unchanged.",
    linkOpenTargetAria: "Link open target",
    externalBrowser: "External browser",
    insideEcho: "Inside ECHO AI",
    localUrlTarget: "Local URL target",
    localUrlTargetDesc: "Applies to localhost and loopback addresses.",
    loadingDesktop: "Loading desktop capability…",
    permAllowed: "Allowed",
    permNotAllowed: "Not allowed",
    permDesktopOnly: "Desktop app only",
    desktopTitle: "Desktop automation",
    desktopDescription:
      "Let Echo read the screen and operate local apps. The connected desktop executor performs native permission checks.",
    allowDesktopActions: "Allow desktop actions",
    allowDesktopDescription:
      "When off, computer-use tools are removed from the agent tool catalog. Existing approvals remain unchanged.",
    macPermissions: "macOS permissions",
    desktopExecutorPermissions: "Desktop executor permissions",
    permissionsAutoRefresh: "Permission changes refresh automatically.",
    permissionsConnectExecutor:
      "Connect this machine’s desktop executor to inspect its native permissions.",
    screenRecording: "Screen recording",
    accessibility: "Accessibility",
    openSettings: "Open settings",
    twoGatesHint:
      "System permissions and the Echo capability switch are separate gates; both must be ready.",
  },
  pluginCard: {
    actions: {
      install: "Install and enable",
      enable: "Enable plugin",
      disable: "Disable plugin",
      uninstall: "Uninstall plugin",
    },
    statuses: {
      unavailable: "Unavailable",
      notInstalled: "Not installed",
      enabled: "Enabled",
      waitingHost: "Waiting for host availability",
      disabled: "Disabled",
    },
    ariaLabel: "Automation plugin",
    computerControlTitle: "Computer control plugin",
    browserControlTitle: "Browser control plugin",
    loading: "Loading…",
    footerHint:
      "Disabling revokes new automation calls. Uninstall keeps personal data for reinstall. Access and connection requirements below still apply.",
  },
  security: {
    approvalRulesTab: "Approval rules",
    sandboxExecutionTab: "Sandbox & execution",
    approvalRulesHeading: "Execution approval rules",
    approvalRulesDescription:
      "Allow or deny specific tools. Browser and desktop capability switches now live in their own settings pages.",
  },
  diagnostics: {
    checkLabels: {
      pyautogui: "Mouse, keyboard and capture driver",
      uia: "Windows UI Automation",
      vision: "Vision model configuration",
      desktop_session: "Desktop permissions and execution",
      playwright: "Playwright driver",
      electron: "Built-in browser connection",
      relay: "Browser extension connection",
      browser_execution: "Browser runtime and execution",
    },
    states: {
      available: "Driver available",
      unavailable: "Driver missing or unable to load",
      unsupported: "Not applicable",
      connected: "Connected",
      disconnected: "Disconnected",
      configured: "Configured",
      unconfigured: "Not configured",
      unverified: "Not yet verified",
    },
    heading: "Execution prerequisites",
    checking: "Checking…",
    checkAgain: "Check again",
    blocked: "Execution is blocked. Check plugin access and drivers.",
    readyUnverified:
      "Driver detected; end-to-end operation has not been verified.",
    missingDriverHint:
      "Install the relevant plugin dependencies and restart the Echo backend. Alternative drivers are optional.",
    loadError:
      "Unable to check prerequisites. Retry or check the backend connection.",
  },
  pip: {
    shrinkPreview: "Shrink preview",
    expandPreview: "Expand preview",
  },
  codexRadar: {
    title: "Codex engine update radar",
    description:
      "Detects OpenAI upstream releases. Approval only queues a version for the next Echo release; it never hot-swaps the running engine.",
    checking: "Checking",
    checkNow: "Check now",
    bundled: "Bundled",
    notBundled: "Not bundled",
    latestUpstream: "Latest upstream",
    lastChecked: "Last checked",
    unavailableHint:
      "This service distribution does not bundle the Codex desktop engine, so the update radar is unavailable. Backend service is unaffected.",
    approvedVersion: (v) =>
      `v${v} is approved for the next Echo release.`,
    availableVersion: (v) =>
      `v${v} is available and awaiting approval.`,
    approving: "Approving",
    approveForNextRelease: "Approve for next release",
    upToDate: "The bundled engine is up to date.",
    checkFailedPrefix: "Check failed: ",
    viewReleaseNotes: "View OpenAI release notes",
  },
};

const jaJP: AutomationSettingsCopy = {
  capability: {
    sitePermissionsSaved: "サイト権限を保存しました",
    extensionVersion: "拡張機能バージョン",
    devBuild: "開発版",
    relayReconnectHelp:
      "Chrome の拡張機能ページで Echo Browser Relay が有効になっていることを確認し、サイドパネルから再接続してください。",
    browserSettingSaved: "ブラウザ自動化設定を保存しました",
    desktopSettingSaved: "デスクトップ自動化設定を保存しました",
    savedRestartCatalog:
      "保存しました。ツール一覧を更新するにはバックエンドを再起動してください",
    savedAddedToCatalog:
      "以降の会話のツール一覧に即座に追加されました",
    savedRemovedFromCatalog:
      "呼び出しをブロックし、以降のツール一覧から削除しました",
    couldNotSave: "設定を保存できませんでした",
    loadingBrowser: "ブラウザ機能を読み込み中…",
    browserTitle: "ブラウザ自動化",
    browserDescription:
      "許可されたブラウザタブでの閲覧・クリック・入力を Echo に許可します。接続状態とスイッチをここで一括管理します。",
    allowBrowserActions: "ブラウザ操作を許可",
    allowBrowserDescription:
      "オフにすると、ブラウザ操作ツールはエージェントに提供されなくなります。",
    extensionConnection: "ブラウザ拡張機能の接続",
    extensionConnectionDesc:
      "状態は 2 秒ごとに自動更新され、切断後 10 秒以内にオフラインになります。",
    reconnectExtension: "ブラウザ拡張機能に再接続",
    relayLabel: "リレー",
    online: "オンライン",
    reconnecting: "再接続中",
    offline: "オフライン",
    rememberSitePermissions: "サイト権限の記憶",
    rememberSitePermissionsDesc:
      "自動操作の権限をウェブサイト単位に制限します。ブロックリストが常に優先され、許可リスト有効時は未登録サイトを自動操作しません。example.com と *.example.com に対応。",
    onlyAllowlisted: "許可リストのサイトのみ操作",
    onlyAllowlistedDesc:
      "オフの場合、ブロックされたサイトを除いてグローバルにアクセスを許可します。",
    allowedSites: "許可するサイト",
    blockedSites: "常にブロックするサイト",
    saving: "保存中…",
    saveSitePermissions: "サイト権限を保存",
    openLinksIn: "リンクの開き方",
    openLinksInDesc:
      "会話や資料内の通常の Web リンクに適用されます。「外部で開く」ボタンの動作は変わりません。",
    linkOpenTargetAria: "リンクを開く対象",
    externalBrowser: "外部ブラウザ",
    insideEcho: "ECHO AI アプリ内",
    localUrlTarget: "ローカル URL の開き方",
    localUrlTargetDesc:
      "localhost、127.0.0.1、および IPv6 ループバックアドレスに適用されます。",
    loadingDesktop: "デスクトップ機能を読み込み中…",
    permAllowed: "許可済み",
    permNotAllowed: "未許可",
    permDesktopOnly: "デスクトップ版のみ検出可能",
    desktopTitle: "デスクトップ自動化",
    desktopDescription:
      "画面の読み取りとローカルアプリの操作を Echo に許可します。ネイティブ権限の検証は接続中のデスクトップ実行側が行います。",
    allowDesktopActions: "デスクトップ操作を許可",
    allowDesktopDescription:
      "オフにすると、PC 操作ツールがエージェントのツール一覧から除外されます。既存の承認ルールは維持されます。",
    macPermissions: "macOS システム権限",
    desktopExecutorPermissions: "デスクトップ実行側の権限",
    permissionsAutoRefresh: "権限の変更は自動的に更新されます。",
    permissionsConnectExecutor:
      "ネイティブ権限を確認するには、このマシンのデスクトップ実行側を接続してください。",
    screenRecording: "画面収録",
    accessibility: "アクセシビリティ",
    openSettings: "設定を開く",
    twoGatesHint:
      "OS 権限と Echo 機能スイッチの二段階ゲートがあり、両方が有効な場合のみ PC 操作を利用できます。",
  },
  pluginCard: {
    actions: {
      install: "インストールして有効化",
      enable: "プラグインを有効化",
      disable: "プラグインを無効化",
      uninstall: "プラグインをアンインストール",
    },
    statuses: {
      unavailable: "利用不可",
      notInstalled: "未インストール",
      enabled: "有効",
      waitingHost: "ホストの起動待機中",
      disabled: "無効",
    },
    ariaLabel: "自動化プラグイン",
    computerControlTitle: "PC 操作プラグイン",
    browserControlTitle: "ブラウザ操作プラグイン",
    loading: "読み込み中…",
    footerHint:
      "無効にすると新しい自動化呼び出しが取り消されます。アンインストール時も個人データは保持され、有効化には下の権限・接続条件が必要です。",
  },
  security: {
    approvalRulesTab: "承認ルール",
    sandboxExecutionTab: "サンドボックスと実行",
    approvalRulesHeading: "実行承認ルール",
    approvalRulesDescription:
      "個別ツールの許可・拒否ルールを設定します。ブラウザおよびデスクトップのスイッチは各設定ページへ移動しました。",
  },
  diagnostics: {
    checkLabels: {
      pyautogui: "マウス・キーボード・画面キャプチャ駆動",
      uia: "Windows UI オートメーション",
      vision: "ビジョンモデル設定",
      desktop_session: "デスクトップ権限と実操作",
      playwright: "Playwright ドライバ",
      electron: "内蔵ブラウザ接続",
      relay: "ブラウザ拡張接続",
      browser_execution: "ブラウザランタイムと実操作",
    },
    states: {
      available: "利用可能",
      unavailable: "ドライバ不足または読み込み不可",
      unsupported: "対象外",
      connected: "接続済み",
      disconnected: "未接続",
      configured: "設定済み",
      unconfigured: "未設定",
      unverified: "未検証",
    },
    heading: "実行前提条件チェック",
    checking: "確認中…",
    checkAgain: "再確認",
    blocked: "実行条件を満たしていません。プラグイン設定とドライバを確認してください。",
    readyUnverified: "ドライバを検出しました。エンドツーエンド動作は未検証です。",
    missingDriverHint:
      "不足しているドライバがある場合は、該当プラグインの依存関係をインストールしてバックエンドを再起動してください。",
    loadError: "前提条件を読み込めませんでした。バックエンド接続を確認してください。",
  },
  pip: {
    shrinkPreview: "プレビューを縮小",
    expandPreview: "プレビューを拡大",
  },
  codexRadar: {
    title: "Codex エンジン更新レーダー",
    description:
      "OpenAI 上流のリリースを検出します。承認すると次期 Echo リリースに組み込まれ、実行中のエンジンを即時置換することはありません。",
    checking: "確認中",
    checkNow: "今すぐ確認",
    bundled: "同梱済み",
    notBundled: "未同梱",
    latestUpstream: "最新の上流版",
    lastChecked: "最終確認",
    unavailableHint:
      "この配布形態には Codex デスクトップエンジンが同梱されていないため利用できません。バックエンドへの影響はありません。",
    approvedVersion: (v) =>
      `v${v} は次回 Echo リリース向けに承認済みです。`,
    availableVersion: (v) => `v${v} が利用可能で承認待ちです。`,
    approving: "承認中",
    approveForNextRelease: "次回リリースに承認",
    upToDate: "同梱エンジンは最新です。",
    checkFailedPrefix: "確認失敗: ",
    viewReleaseNotes: "OpenAI リリースノートを表示",
  },
};

const koKR: AutomationSettingsCopy = {
  capability: {
    sitePermissionsSaved: "사이트 권한이 저장되었습니다",
    extensionVersion: "확장 프로그램 버전",
    devBuild: "개발 버전",
    relayReconnectHelp:
      "Chrome 확장 프로그램에서 Echo Browser Relay를 켠 뒤 사이드 패널을 열어 다시 연결하세요.",
    browserSettingSaved: "브라우저 자동화 설정이 저장되었습니다",
    desktopSettingSaved: "데스크톱 자동화 설정이 저장되었습니다",
    savedRestartCatalog:
      "저장되었습니다. 도구 카탈로그를 새로고침하려면 백엔드를 재시작하세요",
    savedAddedToCatalog: "이후 대화의 도구 카탈로그에 즉시 추가되었습니다",
    savedRemovedFromCatalog:
      "호출이 차단되고 이후 도구 카탈로그에서 제거되었습니다",
    couldNotSave: "설정을 저장할 수 없습니다",
    loadingBrowser: "브라우저 기능을 불러오는 중…",
    browserTitle: "브라우저 자동화",
    browserDescription:
      "승인한 브라우저 탭에서 Echo가 조회, 클릭 및 입력을 수행하도록 합니다. 연결 상태와 스위치를 여기서 관리하세요.",
    allowBrowserActions: "브라우저 작업 허용",
    allowBrowserDescription:
      "끄면 브라우저 제어 도구가 에이전트에 제공되지 않습니다.",
    extensionConnection: "브라우저 확장 연결",
    extensionConnectionDesc:
      "2초마다 상태를 새로고침하며 연결 해제 시 10초 이내에 오프라인으로 표시됩니다.",
    reconnectExtension: "브라우저 확장 다시 연결",
    relayLabel: "릴레이",
    online: "온라인",
    reconnecting: "다시 연결 중",
    offline: "오프라인",
    rememberSitePermissions: "사이트 권한 기억",
    rememberSitePermissionsDesc:
      "자동화 권한을 웹사이트 단위로 제한합니다. 차단 목록이 항상 우선하며 허용 목록 사용 시 미등록 사이트는 자동화되지 않습니다. example.com 및 *.example.com 지원.",
    onlyAllowlisted: "허용된 사이트만 자동화",
    onlyAllowlistedDesc:
      "끄면 차단된 사이트를 제외한 모든 사이트에 전역 접근이 허용됩니다.",
    allowedSites: "허용된 사이트",
    blockedSites: "항상 차단할 사이트",
    saving: "저장 중…",
    saveSitePermissions: "사이트 권한 저장",
    openLinksIn: "링크 여는 방식",
    openLinksInDesc:
      "대화 및 자료의 일반 웹 링크에 적용됩니다. 명시적인 외부 열기 동작은 변경되지 않습니다.",
    linkOpenTargetAria: "링크 열기 대상",
    externalBrowser: "외부 브라우저",
    insideEcho: "ECHO AI 앱 내부",
    localUrlTarget: "로컬 URL 대상",
    localUrlTargetDesc: "localhost 및 루프백 주소에 적용됩니다.",
    loadingDesktop: "데스크톱 기능을 불러오는 중…",
    permAllowed: "허용됨",
    permNotAllowed: "허용 안 됨",
    permDesktopOnly: "데스크톱 앱에서만 감지 가능",
    desktopTitle: "데스크톱 자동화",
    desktopDescription:
      "Echo가 화면을 읽고 로컬 앱을 제어하도록 합니다. 네이티브 권한 확인은 연결된 데스크톱 실행기가 처리합니다.",
    allowDesktopActions: "데스크톱 작업 허용",
    allowDesktopDescription:
      "끄면 컴퓨터 제어 도구가 에이전트 도구 카탈로그에서 제외됩니다. 기존 승인 규칙은 유지됩니다.",
    macPermissions: "macOS 권한",
    desktopExecutorPermissions: "데스크톱 실행기 권한",
    permissionsAutoRefresh: "권한 변경 사항은 자동으로 새로고침됩니다.",
    permissionsConnectExecutor:
      "네이티브 권한을 확인하려면 이 컴퓨터의 데스크톱 실행기를 연결하세요.",
    screenRecording: "화면 기록",
    accessibility: "손쉬운 사용",
    openSettings: "설정 열기",
    twoGatesHint:
      "시스템 권한과 Echo 기능 스위치는 별개의 두 관문이며 모두 준비되어야 사용할 수 있습니다.",
  },
  pluginCard: {
    actions: {
      install: "설치 및 활성화",
      enable: "플러그인 활성화",
      disable: "플러그인 비활성화",
      uninstall: "플러그인 제거",
    },
    statuses: {
      unavailable: "사용 불가",
      notInstalled: "설치되지 않음",
      enabled: "활성화됨",
      waitingHost: "호스트 준비 대기 중",
      disabled: "비활성화됨",
    },
    ariaLabel: "자동화 플러그인",
    computerControlTitle: "컴퓨터 제어 플러그인",
    browserControlTitle: "브라우저 제어 플러그인",
    loading: "불러오는 중…",
    footerHint:
      "비활성화하면 새로운 자동화 호출이 취소됩니다. 제거해도 개인 데이터는 유지되며, 아래 권한과 연결 조건이 충족되어야 동작합니다.",
  },
  security: {
    approvalRulesTab: "승인 규칙",
    sandboxExecutionTab: "샌드박스 및 실행",
    approvalRulesHeading: "실행 승인 규칙",
    approvalRulesDescription:
      "개별 도구의 허용 또는 거부 규칙을 설정합니다. 브라우저와 데스크톱 스위치는 각 설정 페이지로 이동했습니다.",
  },
  diagnostics: {
    checkLabels: {
      pyautogui: "마우스·키보드 및 화면 캡처 드라이버",
      uia: "Windows UI 자동화",
      vision: "비전 모델 설정",
      desktop_session: "데스크톱 권한 및 실행",
      playwright: "Playwright 드라이버",
      electron: "내장 브라우저 연결",
      relay: "브라우저 확장 연결",
      browser_execution: "브라우저 런타임 및 실행",
    },
    states: {
      available: "드라이버 사용 가능",
      unavailable: "드라이버 누락 또는 로드 실패",
      unsupported: "해당 없음",
      connected: "연결됨",
      disconnected: "연결 끊김",
      configured: "구성됨",
      unconfigured: "구성되지 않음",
      unverified: "미검증",
    },
    heading: "실행 전제 조건 확인",
    checking: "확인 중…",
    checkAgain: "다시 확인",
    blocked: "실행이 차단되었습니다. 플러그인 접근 권한과 드라이버를 확인하세요.",
    readyUnverified:
      "드라이버가 감지되었으나 전체 동작은 아직 검증되지 않았습니다.",
    missingDriverHint:
      "드라이버가 부족한 경우 관련 플러그인 종속성을 설치하고 Echo 백엔드를 재시작하세요.",
    loadError:
      "전제 조건을 확인할 수 없습니다. 다시 시도하거나 백엔드 연결을 확인하세요.",
  },
  pip: {
    shrinkPreview: "미리보기 축소",
    expandPreview: "미리보기 확대",
  },
  codexRadar: {
    title: "Codex 엔진 업데이트 레이더",
    description:
      "OpenAI 업스트림 릴리스를 감지합니다. 승인 시 다음 Echo 릴리스에 반영되며 실행 중인 엔진을 즉시 교체하지는 않습니다.",
    checking: "확인 중",
    checkNow: "지금 확인",
    bundled: "번들 포함",
    notBundled: "번들 미포함",
    latestUpstream: "최신 업스트림",
    lastChecked: "최근 확인",
    unavailableHint:
      "이 배포본에는 Codex 데스크톱 엔진이 번들되어 있지 않아 업데이트 레이더를 사용할 수 없습니다. 백엔드 서비스는 정상 동작합니다.",
    approvedVersion: (v) =>
      `v${v} 버전이 다음 Echo 릴리스 포함 대상으로 승인되었습니다.`,
    availableVersion: (v) =>
      `v${v} 버전을 사용할 수 있으며 승인을 기다리고 있습니다.`,
    approving: "승인 중",
    approveForNextRelease: "다음 릴리스에 승인",
    upToDate: "번들된 엔진이 최신 상태입니다.",
    checkFailedPrefix: "확인 실패: ",
    viewReleaseNotes: "OpenAI 릴리스 노트 보기",
  },
};

export function automationSettingsCopy(locale: string): AutomationSettingsCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
