/**
 * Copy for the knowledge base workbench (/workspace/storage, /workspace/knowledge,
 * and shared KnowledgeApplicationLayout). Keeping all 4 locales in one typed
 * module prevents inline locale branches across components.
 */

export interface KnowledgeWorkspaceCopy {
  layout: {
    title: string;
    storageTitle: string;
    navigationLabel: string;
    searchNav: string;
    graphNav: string;
    backDesktop: string;
    backChat: string;
    localOnlyHint: string;
  };
  plugin: {
    sectionLabel: string;
    title: string;
    checking: string;
    notInstalled: string;
    disabled: string;
    running: string;
    stopped: string;
    offline: string;
    retry: string;
    installAndEnable: string;
    enable: string;
    disable: string;
    startService: string;
    upgrade: string;
    uninstallKeepData: string;
    onboardingHint: string;
    actionSuccess: {
      install: string;
      enable: string;
      disable: string;
      start: string;
      upgrade: string;
      uninstall: string;
    };
  };
  storage: {
    uninstalledTitle: string;
    uninstalledBody: string;
    disabledTitle: string;
    disabledBody: string;
    openKnowledgeGraph: string;
    appsLoadFailed: string;
    appsServiceDisconnected: string;
    rootFolder: string;
    directoryTimeout: string;
    selectAll: string;
    clearSelection: string;
    clearSearch: string;
    sortByName: string;
    sortByCategory: string;
    viewGrid: string;
    viewList: string;
    manageAppsLink: string;
    privacySaved: (modeLabel: string) => string;
    sourceAdded: string;
    sourceRemoved: string;
    searchAppsPlaceholder: string;
  };
  knowledge: {
    title: string;
    subtitle: string;
    viewLabel: string;
    graphTab: string;
    memoryTab: string;
    wikiTab: string;
    entityCount: (count: number) => string;
    relationshipCount: (count: number) => string;
    resetFilters: string;
    filteredEmptyHint: string;
    clearSearch: string;
  };
}

const zhCN: KnowledgeWorkspaceCopy = {
  layout: {
    title: "知识库",
    storageTitle: "本地数据库",
    navigationLabel: "知识库导航",
    searchNav: "检索",
    graphNav: "知识图谱",
    backDesktop: "返回桌面",
    backChat: "返回对话",
    localOnlyHint: "仅检索已授权的本机目录",
  },
  plugin: {
    sectionLabel: "知识库插件",
    title: "知识库",
    checking: "正在检查",
    notInstalled: "未安装",
    disabled: "已停用",
    running: "运行中",
    stopped: "已停止",
    offline: "离线",
    retry: "重试",
    installAndEnable: "安装知识库插件",
    enable: "启用",
    disable: "停用",
    startService: "启动服务",
    upgrade: "更新组件",
    uninstallKeepData: "卸载并保留数据",
    onboardingHint:
      "首次启用仅在本机建立索引；请添加授权目录。停用不删除文件，重装可恢复原知识库。",
    actionSuccess: {
      install: "知识库已安装并启用",
      enable: "知识库已启用",
      disable: "知识库已停用",
      start: "本地知识库服务已启动",
      upgrade: "知识库组件已更新",
      uninstall: "知识库已卸载（索引与数据已保留）",
    },
  },
  storage: {
    uninstalledTitle: "知识库插件未安装",
    uninstalledBody:
      "安装并启用「知识库」后，可授权本机文件夹、扫描文档并建立全文与图谱索引。你的文件仅保存在本机，不会自动上传。",
    disabledTitle: "知识库插件已停用",
    disabledBody:
      "已保留你原有的目录授权与索引数据。点击上方「启用」即可恢复本地文档扫描与检索。",
    openKnowledgeGraph: "查看知识图谱与记忆",
    appsLoadFailed: "本机应用列表加载失败，请更新知识库组件后刷新。",
    appsServiceDisconnected: "本机应用服务未连接，请重新连接后刷新。",
    rootFolder: "根目录",
    directoryTimeout: "本地服务连接超时，目录尚未读取。请检查连接后重试。",
    selectAll: "全选",
    clearSelection: "取消全选",
    clearSearch: "清空搜索",
    sortByName: "按名称排序",
    sortByCategory: "按分类排序",
    viewGrid: "网格视图",
    viewList: "列表视图",
    manageAppsLink: "前往 HUB 管理应用与插件",
    privacySaved: (modeLabel) => `已切换为${modeLabel}模式`,
    sourceAdded: "授权目录已添加",
    sourceRemoved: "授权目录已移除",
    searchAppsPlaceholder: "筛选 Echo 应用或本机软件…",
  },
  knowledge: {
    title: "知识库",
    subtitle: "实体、关系与本地记忆",
    viewLabel: "知识库视图",
    graphTab: "图谱",
    memoryTab: "记忆",
    wikiTab: "Wiki",
    entityCount: (count) => `${count} 实体`,
    relationshipCount: (count) => `${count} 关系`,
    resetFilters: "重置筛选",
    filteredEmptyHint: "当前筛选条件下没有匹配的记忆，可尝试重置筛选条件。",
    clearSearch: "清除搜索",
  },
};

const enUS: KnowledgeWorkspaceCopy = {
  layout: {
    title: "Knowledge Base",
    storageTitle: "Local Database",
    navigationLabel: "Knowledge navigation",
    searchNav: "Search",
    graphNav: "Knowledge graph",
    backDesktop: "Desktop",
    backChat: "Back to chat",
    localOnlyHint: "Search authorized local folders only",
  },
  plugin: {
    sectionLabel: "Knowledge base plugin",
    title: "Knowledge Base",
    checking: "Checking",
    notInstalled: "Not installed",
    disabled: "Disabled",
    running: "Running",
    stopped: "Stopped",
    offline: "Offline",
    retry: "Retry",
    installAndEnable: "Install Knowledge Base plugin",
    enable: "Enable",
    disable: "Disable",
    startService: "Start service",
    upgrade: "Upgrade",
    uninstallKeepData: "Uninstall (keep data)",
    onboardingHint:
      "Indexing stays strictly local on this device after activation. Disabling or uninstalling preserves your files and index.",
    actionSuccess: {
      install: "Knowledge Base installed and enabled",
      enable: "Knowledge Base enabled",
      disable: "Knowledge Base disabled",
      start: "Knowledge service started",
      upgrade: "Knowledge component updated",
      uninstall: "Knowledge Base uninstalled (data kept)",
    },
  },
  storage: {
    uninstalledTitle: "Knowledge Base plugin is not installed",
    uninstalledBody:
      "Install and enable Knowledge Base to authorize local folders, scan files, and search content locally without uploading originals.",
    disabledTitle: "Knowledge Base plugin is disabled",
    disabledBody:
      "Your authorized folders and local index are intact. Click Enable above to resume local scanning and search.",
    openKnowledgeGraph: "Open graph & memory",
    appsLoadFailed:
      "Failed to load local applications. Update Knowledge Base and refresh.",
    appsServiceDisconnected:
      "Local applications service is disconnected. Reconnect and refresh.",
    rootFolder: "Root",
    directoryTimeout:
      "Local storage service timed out before reading the folder. Reconnect and retry.",
    selectAll: "Select all",
    clearSelection: "Clear selection",
    clearSearch: "Clear search",
    sortByName: "Sort by name",
    sortByCategory: "Sort by category",
    viewGrid: "Grid view",
    viewList: "List view",
    manageAppsLink: "Manage apps & plugins in HUB",
    privacySaved: (modeLabel) => `Switched to ${modeLabel} mode`,
    sourceAdded: "Authorized folder added",
    sourceRemoved: "Authorized folder removed",
    searchAppsPlaceholder: "Filter Echo apps or local software…",
  },
  knowledge: {
    title: "Knowledge Base",
    subtitle: "Entities, relationships & local memory",
    viewLabel: "Knowledge base views",
    graphTab: "Graph",
    memoryTab: "Memory",
    wikiTab: "Wiki",
    entityCount: (count) => `${count} ${count === 1 ? "entity" : "entities"}`,
    relationshipCount: (count) =>
      `${count} ${count === 1 ? "relation" : "relations"}`,
    resetFilters: "Reset filters",
    filteredEmptyHint:
      "No memory assets match the active filters. Try clearing them.",
    clearSearch: "Clear search",
  },
};

const jaJP: KnowledgeWorkspaceCopy = {
  layout: {
    title: "ナレッジベース",
    storageTitle: "ローカルデータベース",
    navigationLabel: "ナレッジナビゲーション",
    searchNav: "検索",
    graphNav: "知識グラフ",
    backDesktop: "デスクトップ",
    backChat: "チャットに戻る",
    localOnlyHint: "許可されたローカルフォルダのみを検索します",
  },
  plugin: {
    sectionLabel: "ナレッジベースプラグイン",
    title: "ナレッジベース",
    checking: "確認中",
    notInstalled: "未インストール",
    disabled: "無効",
    running: "実行中",
    stopped: "停止中",
    offline: "オフライン",
    retry: "再試行",
    installAndEnable: "インストールして有効化",
    enable: "有効化",
    disable: "無効化",
    startService: "サービス開始",
    upgrade: "更新",
    uninstallKeepData: "アンインストール（データ保持）",
    onboardingHint:
      "有効化後、索引作成はこの PC 内で完結します。無効化や削除を行っても元ファイルとデータは保持されます。",
    actionSuccess: {
      install: "ナレッジベースをインストールして有効化しました",
      enable: "ナレッジベースを有効化しました",
      disable: "ナレッジベースを無効化しました",
      start: "ローカルナレッジサービスを開始しました",
      upgrade: "ナレッジベースを更新しました",
      uninstall: "ナレッジベースをアンインストールしました（データは保持）",
    },
  },
  storage: {
    uninstalledTitle: "ナレッジベースは未インストールです",
    uninstalledBody:
      "インストールして有効化すると、ローカルフォルダの許可設定や文書スキャン・全文検索が使えます。",
    disabledTitle: "ナレッジベースは無効になっています",
    disabledBody:
      "既存のフォルダ許可と索引データは保持されています。上の「有効化」を押すと再開します。",
    openKnowledgeGraph: "知識グラフ・記憶を開く",
    appsLoadFailed:
      "ローカルアプリ一覧の読み込みに失敗しました。更新して再読み込みしてください。",
    appsServiceDisconnected:
      "ローカルアプリサービスに接続されていません。再接続してください。",
    rootFolder: "ルート",
    directoryTimeout:
      "ローカルサービスがタイムアウトしました。接続を確認して再試行してください。",
    selectAll: "すべて選択",
    clearSelection: "選択を解除",
    clearSearch: "検索をクリア",
    sortByName: "名前順で並べ替え",
    sortByCategory: "分類順で並べ替え",
    viewGrid: "グリッド表示",
    viewList: "リスト表示",
    manageAppsLink: "HUB でアプリとプラグインを管理",
    privacySaved: (modeLabel) => `${modeLabel}モードに切り替えました`,
    sourceAdded: "許可フォルダを追加しました",
    sourceRemoved: "許可フォルダを削除しました",
    searchAppsPlaceholder: "Echo アプリやローカルソフトを絞り込み…",
  },
  knowledge: {
    title: "ナレッジベース",
    subtitle: "エンティティ・関係・ローカル記憶",
    viewLabel: "ナレッジベース表示",
    graphTab: "グラフ",
    memoryTab: "記憶",
    wikiTab: "Wiki",
    entityCount: (count) => `${count} エンティティ`,
    relationshipCount: (count) => `${count} 関係`,
    resetFilters: "絞り込みをリセット",
    filteredEmptyHint:
      "現在の絞り込み条件に一致する記憶がありません。条件をリセットしてください。",
    clearSearch: "検索をクリア",
  },
};

const koKR: KnowledgeWorkspaceCopy = {
  layout: {
    title: "지식 베이스",
    storageTitle: "로컬 데이터베이스",
    navigationLabel: "지식 탐색",
    searchNav: "검색",
    graphNav: "지식 그래프",
    backDesktop: "바탕화면",
    backChat: "채팅으로 돌아가기",
    localOnlyHint: "허용된 로컬 폴더만 검색합니다",
  },
  plugin: {
    sectionLabel: "지식 베이스 플러그인",
    title: "지식 베이스",
    checking: "확인 중",
    notInstalled: "설치되지 않음",
    disabled: "사용 중지됨",
    running: "실행 중",
    stopped: "중지됨",
    offline: "오프라인",
    retry: "다시 시도",
    installAndEnable: "설치 및 사용",
    enable: "사용",
    disable: "사용 중지",
    startService: "서비스 시작",
    upgrade: "업데이트",
    uninstallKeepData: "제거(데이터 유지)",
    onboardingHint:
      "활성화 후 색인은 이 컴퓨터 내에서만 생성됩니다. 중지하거나 제거해도 데이터는 보존됩니다.",
    actionSuccess: {
      install: "지식 베이스를 설치하고 사용 설정했습니다",
      enable: "지식 베이스를 사용 설정했습니다",
      disable: "지식 베이스를 사용 중지했습니다",
      start: "로컬 지식 서비스를 시작했습니다",
      upgrade: "지식 베이스 구성 요소를 업데이트했습니다",
      uninstall: "지식 베이스를 제거했습니다(데이터 유지)",
    },
  },
  storage: {
    uninstalledTitle: "지식 베이스 플러그인이 설치되어 있지 않습니다",
    uninstalledBody:
      "설치하고 활성화하면 로컬 폴더 권한 부여, 문서 스캔 및 전문 검색을 사용할 수 있습니다.",
    disabledTitle: "지식 베이스 플러그인이 중지되어 있습니다",
    disabledBody:
      "기존 폴더 권한과 색인 데이터는 유지됩니다. 위에서 ‘사용’을 누르면 재개됩니다.",
    openKnowledgeGraph: "지식 그래프 및 메모리 열기",
    appsLoadFailed:
      "로컬 앱 목록을 불러오지 못했습니다. 업데이트 후 새로고침하세요.",
    appsServiceDisconnected:
      "로컬 앱 서비스에 연결되어 있지 않습니다. 다시 연결한 후 새로고침하세요.",
    rootFolder: "루트",
    directoryTimeout:
      "로컬 스토리지 서비스 응답 시간이 초과되었습니다. 다시 시도하세요.",
    selectAll: "전체 선택",
    clearSelection: "선택 해제",
    clearSearch: "검색 지우기",
    sortByName: "이름순 정렬",
    sortByCategory: "분류순 정렬",
    viewGrid: "그리드 보기",
    viewList: "목록 보기",
    manageAppsLink: "HUB에서 앱 및 플러그인 관리",
    privacySaved: (modeLabel) => `${modeLabel} 모드로 전환했습니다`,
    sourceAdded: "허용 폴더를 추가했습니다",
    sourceRemoved: "허용 폴더를 제거했습니다",
    searchAppsPlaceholder: "Echo 앱 또는 로컬 소프트웨어 필터링…",
  },
  knowledge: {
    title: "지식 베이스",
    subtitle: "엔티티, 관계 및 로컬 메모리",
    viewLabel: "지식 베이스 보기",
    graphTab: "그래프",
    memoryTab: "메모리",
    wikiTab: "Wiki",
    entityCount: (count) => `${count} 엔티티`,
    relationshipCount: (count) => `${count} 관계`,
    resetFilters: "필터 재설정",
    filteredEmptyHint:
      "현재 필터 조건과 일치하는 메모리가 없습니다. 필터를 재설정해 보세요.",
    clearSearch: "검색 지우기",
  },
};

export function knowledgeWorkspaceCopy(locale: string): KnowledgeWorkspaceCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
