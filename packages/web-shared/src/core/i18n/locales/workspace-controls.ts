export type PersonalModeKey = "general" | "uxui" | "build" | "research";

export interface WorkspaceControlsCopy {
  reasoningEffort: {
    title: string;
    menuLabel: string;
    efforts: Record<string, string>;
  };
  workdir: {
    webPickerHint: string;
    locked: {
      triggerTitle: string;
      hint: string;
      openFolder: string;
    };
    creativeSpace: string;
    taskWorkspace: string;
  };
  cookbook: {
    title: string;
    subtitle: string;
    detecting: string;
    noOllama: string;
    install: string;
    installed: string;
    pulling: string;
    speedUnit: string;
    estMem: string;
    verdict: Record<string, string>;
    note: string;
    sourceLive: string;
    sourceStatic: string;
  };
  personalMode: Record<PersonalModeKey, { label: string; desc: string }>;
  reach: {
    title: string;
    desc: string;
    healthy: string;
    collections: string;
    clear: string;
    cleared: string;
    failed: string;
  };
}

const zhCN: WorkspaceControlsCopy = {
  reasoningEffort: {
    title: "推理等级",
    menuLabel: "推理",
    efforts: {
      off: "关闭",
      minimal: "极低",
      low: "低",
      medium: "中",
      high: "高",
      xhigh: "超高",
    },
  },
  workdir: {
    webPickerHint:
      "未能打开系统文件夹选择器。你仍可选择最近使用的工作区，或在下方粘贴完整路径。",
    locked: {
      triggerTitle: "当前任务已绑定工作区",
      hint: "当前对话已绑定这个工作区。选择其他工作区会打开一个新任务，避免上下文和权限混在一起。",
      openFolder: "在新任务打开其他工作区",
    },
    creativeSpace: "创作空间",
    taskWorkspace: "任务工作区",
  },
  cookbook: {
    title: "本地模型推荐",
    subtitle: "按你的硬件估算可运行的模型，一键经 Ollama 拉取",
    detecting: "检测硬件中…",
    noOllama: "未检测到 Ollama —— 安装并运行后即可拉取/运行本地模型。",
    install: "拉取",
    installed: "已安装",
    pulling: "拉取中…",
    speedUnit: "tok/s",
    estMem: "约",
    verdict: {
      fits: "可运行",
      tight: "勉强可运行",
      offload: "需 offload（较慢）",
    },
    note: "估算仅供参考；带宽表为人工快照，吞吐为粗略估计。",
    sourceLive: "实时 · HuggingFace 热门",
    sourceStatic: "内置快照（正在获取最新…）",
  },
  personalMode: {
    general: { label: "通用", desc: "日常对话与任务" },
    uxui: { label: "设计", desc: "界面、视觉与画布工作" },
    build: { label: "构建", desc: "在自己工作区造可运行成果" },
    research: { label: "研究", desc: "多源深度调研出报告" },
  },
  reach: {
    title: "多平台采集 (Native Reach)",
    desc: "统一搜索和读取 GitHub、YouTube、B站、Reddit、X、小红书、抖音、头条、豆包与 RSS。",
    healthy: "可用",
    collections: "份采集记录",
    clear: "清理搜索缓存",
    cleared: "搜索缓存已清理",
    failed: "暂时无法读取多平台状态",
  },
};

const enUS: WorkspaceControlsCopy = {
  reasoningEffort: {
    title: "Reasoning effort",
    menuLabel: "Reasoning",
    efforts: {
      off: "Off",
      minimal: "Minimal",
      low: "Low",
      medium: "Medium",
      high: "High",
      xhigh: "Ultra",
    },
  },
  workdir: {
    webPickerHint:
      "The system folder picker could not be opened. Choose a recent workspace or paste its full path below.",
    locked: {
      triggerTitle: "Current task is bound to this workspace",
      hint: "This conversation is bound to its workspace. Choosing another workspace opens a new task so context and permissions stay separate.",
      openFolder: "Open another workspace in a new task",
    },
    creativeSpace: "Creative space",
    taskWorkspace: "Task workspace",
  },
  cookbook: {
    title: "Local model recommendations",
    subtitle: "Models that fit your hardware — pull in one click via Ollama",
    detecting: "Detecting hardware…",
    noOllama:
      "Ollama not detected — install and run it to pull / serve local models.",
    install: "Pull",
    installed: "Installed",
    pulling: "Pulling…",
    speedUnit: "tok/s",
    estMem: "~",
    verdict: {
      fits: "Runs well",
      tight: "Tight fit",
      offload: "Needs offload (slower)",
    },
    note: "Estimates only; bandwidth tables are a snapshot and throughput is approximate.",
    sourceLive: "Live · HuggingFace trending",
    sourceStatic: "Built-in snapshot (fetching latest…)",
  },
  personalMode: {
    general: { label: "General", desc: "Everyday chat and tasks" },
    uxui: { label: "Design", desc: "Interface, visual, and canvas work" },
    build: { label: "Build", desc: "Make runnable artifacts in its own space" },
    research: { label: "Research", desc: "Deep multi-source research report" },
  },
  reach: {
    title: "Multi-platform collection (Native Reach)",
    desc: "Search and read GitHub, YouTube, Bilibili, Reddit, X, Xiaohongshu, Douyin, Toutiao, Doubao and RSS.",
    healthy: "available",
    collections: "collections",
    clear: "Clear search cache",
    cleared: "Search cache cleared",
    failed: "Multi-platform status is unavailable",
  },
};

const jaJP: WorkspaceControlsCopy = {
  reasoningEffort: {
    title: "推論レベル",
    menuLabel: "推論",
    efforts: {
      off: "オフ",
      minimal: "最小",
      low: "低",
      medium: "中",
      high: "高",
      xhigh: "最高",
    },
  },
  workdir: {
    webPickerHint:
      "システムのフォルダ選択を開けませんでした。最近のワークスペースを選ぶか、完全なパスを貼り付けてください。",
    locked: {
      triggerTitle: "このタスクは現在のワークスペースに固定されています",
      hint: "この会話は現在のワークスペースに固定されています。別のワークスペースは新しいタスクで開き、文脈と権限を分けます。",
      openFolder: "別のワークスペースを新しいタスクで開く",
    },
    creativeSpace: "クリエイティブ空間",
    taskWorkspace: "タスクのワークスペース",
  },
  cookbook: {
    title: "ローカルモデル推奨",
    subtitle: "お使いのハードウェアで動作可能なモデルを Ollama でワンクリック取得",
    detecting: "ハードウェアを検出中…",
    noOllama:
      "Ollama が見つかりません。インストールして起動するとローカルモデルを取得・実行できます。",
    install: "取得",
    installed: "インストール済み",
    pulling: "取得中…",
    speedUnit: "tok/s",
    estMem: "約",
    verdict: {
      fits: "快適に動作",
      tight: "ぎりぎり動作",
      offload: "オフロード必要（低速）",
    },
    note: "推定値であり目安です。帯域表はスナップショット、速度は概算です。",
    sourceLive: "ライブ · HuggingFace 人気",
    sourceStatic: "内蔵スナップショット（最新を取得中…）",
  },
  personalMode: {
    general: { label: "汎用", desc: "日常の対話とタスク" },
    uxui: { label: "デザイン", desc: "UI・ビジュアル・キャンバス作業" },
    build: { label: "構築", desc: "自分の作業領域で動く成果物を作る" },
    research: { label: "研究", desc: "多ソースの深いリサーチ報告" },
  },
  reach: {
    title: "マルチプラットフォーム収集 (Native Reach)",
    desc: "GitHub、YouTube、Bilibili、Reddit、X、小紅書、抖音、Toutiao、Doubao、RSS を横断検索・取得します。",
    healthy: "利用可能",
    collections: "件の収集記録",
    clear: "検索キャッシュをクリア",
    cleared: "検索キャッシュをクリアしました",
    failed: "マルチプラットフォームの状態を取得できません",
  },
};

const koKR: WorkspaceControlsCopy = {
  reasoningEffort: {
    title: "추론 수준",
    menuLabel: "추론",
    efforts: {
      off: "끄기",
      minimal: "최소",
      low: "낮음",
      medium: "보통",
      high: "높음",
      xhigh: "최대",
    },
  },
  workdir: {
    webPickerHint:
      "시스템 폴더 선택기를 열 수 없습니다. 최근 작업 공간을 선택하거나 전체 경로를 붙여넣으세요.",
    locked: {
      triggerTitle: "현재 작업은 이 작업 공간에 고정되어 있습니다",
      hint: "이 대화는 현재 작업 공간에 고정되어 있습니다. 다른 작업 공간은 새 작업으로 열어 컨텍스트와 권한을 분리합니다.",
      openFolder: "다른 작업 공간을 새 작업으로 열기",
    },
    creativeSpace: "창작 공간",
    taskWorkspace: "작업 공간",
  },
  cookbook: {
    title: "로컬 모델 추천",
    subtitle: "하드웨어에 맞는 모델을 Ollama로 원클릭 다운로드",
    detecting: "하드웨어 감지 중…",
    noOllama:
      "Ollama가 감지되지 않았습니다. 설치 후 실행하면 로컬 모델을 받아 실행할 수 있습니다.",
    install: "받기",
    installed: "설치됨",
    pulling: "받는 중…",
    speedUnit: "tok/s",
    estMem: "약",
    verdict: {
      fits: "원활히 실행",
      tight: "여유 적음",
      offload: "오프로드 필요(느림)",
    },
    note: "추정치이며 참고용입니다. 대역폭 표와 처리량은 근사치입니다.",
    sourceLive: "실시간 · HuggingFace 인기",
    sourceStatic: "내장 스냅샷(최신 확인 중…)",
  },
  personalMode: {
    general: { label: "일반", desc: "일상 대화와 작업" },
    uxui: { label: "디자인", desc: "UI·비주얼·캔버스 작업" },
    build: { label: "빌드", desc: "자체 작업 공간에서 산출물 생성" },
    research: { label: "리서치", desc: "다중 소스 심층 리서치 보고서" },
  },
  reach: {
    title: "멀티 플랫폼 수집 (Native Reach)",
    desc: "GitHub, YouTube, Bilibili, Reddit, X, 샤오홍슈, 더우인, 토우탸오, 더우바오 및 RSS를 통합 검색·읽기합니다.",
    healthy: "사용 가능",
    collections: "개 수집 기록",
    clear: "검색 캐시 지우기",
    cleared: "검색 캐시를 지웠습니다",
    failed: "멀티 플랫폼 상태를 읽을 수 없습니다",
  },
};

export function workspaceControlsCopy(locale: string): WorkspaceControlsCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
