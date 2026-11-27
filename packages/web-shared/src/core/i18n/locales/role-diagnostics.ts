import type { RequiredConnectionState } from "@/core/agents/required-connections";

export type RoleSkillStatus = "missing" | "disabled" | "unknown" | "registered";

export interface RoleDiagnosticsCopy {
  connections: {
    stateLabels: Record<RequiredConnectionState, string>;
    requiredByRole: string;
    checking: string;
    statusUnavailable: string;
    manageConnection: string;
    externalMcpUnverified: string;
    stillNeedsCall: string;
    checkAgain: string;
    manageDialogTitle: string;
    manageDialogDesc: string;
    loading: string;
  };
  readiness: {
    checkingSkills: string;
    statusUnconfirmed: string;
    someNeedAttention: string;
    allRegistered: string;
    noneConfigured: string;
    stateLabels: Record<RoleSkillStatus, string>;
    connectionsRequired: string;
    resultsAriaLabel: string;
    readError: string;
    scopeDisclaimer: string;
    checkAgain: string;
    manageSkills: string;
  };
  agentCard: {
    capabilityLabels: Record<string, string>;
  };
}

const zhCN: RoleDiagnosticsCopy = {
  connections: {
    stateLabels: {
      missing: "未找到连接器",
      install: "需要安装",
      permissions: "需要确认授权",
      disabled: "尚未启用",
      connect: "需要连接",
      configured: "连接配置正常",
      unknown: "状态待确认",
    },
    requiredByRole: "此角色需要的连接",
    checking: "正在检查连接…",
    statusUnavailable: "连接状态读取失败",
    manageConnection: "管理连接",
    externalMcpUnverified: "外部 MCP 尚未验证，请在插件设置中配置",
    stillNeedsCall: "连接配置正常仍需实际调用验证。",
    checkAgain: "重新检查连接",
    manageDialogTitle: "管理角色连接",
    manageDialogDesc: "完成连接后关闭此窗口，将重新检查角色依赖。",
    loading: "加载中…",
  },
  readiness: {
    checkingSkills: "正在检查角色技能…",
    statusUnconfirmed: "技能状态暂未确认",
    someNeedAttention: "部分技能需要处理",
    allRegistered: "已配置技能注册正常",
    noneConfigured: "未配置额外技能",
    stateLabels: {
      missing: "未注册",
      disabled: "已停用",
      unknown: "待确认",
      registered: "已注册",
    },
    connectionsRequired: "· 含连接依赖",
    resultsAriaLabel: "技能检查结果",
    readError: "暂时无法读取运行状态，请重新检查。",
    scopeDisclaimer:
      "这里只检查技能注册与启用状态；模型连接、工具授权和任务执行结果仍需实际验证。",
    checkAgain: "重新检查",
    manageSkills: "管理技能",
  },
  agentCard: {
    capabilityLabels: {
      web_read: "网页研究",
      browser_read: "浏览分析",
      browser_interact: "网页操作",
      fs_writer: "文档交付",
      git: "代码协作",
      shell: "自动化",
      computer: "桌面操作",
    },
  },
};

const enUS: RoleDiagnosticsCopy = {
  connections: {
    stateLabels: {
      missing: "Connector not found",
      install: "Installation required",
      permissions: "Permission review required",
      disabled: "Not enabled",
      connect: "Connection required",
      configured: "Connection configured",
      unknown: "Status unconfirmed",
    },
    requiredByRole: "Connections required by this role",
    checking: "Checking connections…",
    statusUnavailable: "Connection status unavailable",
    manageConnection: "Manage connection",
    externalMcpUnverified:
      "External MCP unverified; configure it in plugin settings",
    stillNeedsCall:
      "Configured connections still need a real call to verify them.",
    checkAgain: "Check connections again",
    manageDialogTitle: "Manage role connection",
    manageDialogDesc:
      "Close this window after connecting to recheck the role's requirements.",
    loading: "Loading…",
  },
  readiness: {
    checkingSkills: "Checking role skills…",
    statusUnconfirmed: "Skill status unconfirmed",
    someNeedAttention: "Some skills need attention",
    allRegistered: "Configured skills are registered",
    noneConfigured: "No additional skills configured",
    stateLabels: {
      missing: "Not registered",
      disabled: "Disabled",
      unknown: "Unconfirmed",
      registered: "Registered",
    },
    connectionsRequired: "· Connections required",
    resultsAriaLabel: "Skill check results",
    readError: "Runtime status could not be read. Please check again.",
    scopeDisclaimer:
      "This checks skill registration and enablement only. Model access, tool authorization and task execution still need verification.",
    checkAgain: "Check again",
    manageSkills: "Manage skills",
  },
  agentCard: {
    capabilityLabels: {},
  },
};

const jaJP: RoleDiagnosticsCopy = {
  connections: {
    stateLabels: {
      missing: "コネクタが見つかりません",
      install: "インストールが必要です",
      permissions: "権限の確認が必要です",
      disabled: "無効",
      connect: "接続が必要です",
      configured: "接続設定済み",
      unknown: "状態未確認",
    },
    requiredByRole: "このロールに必要な接続",
    checking: "接続を確認中…",
    statusUnavailable: "接続状態を取得できません",
    manageConnection: "接続を管理",
    externalMcpUnverified:
      "外部 MCP は未検証です。プラグイン設定で構成してください",
    stillNeedsCall: "設定済みでも実際の呼び出しでの検証が必要です。",
    checkAgain: "接続を再確認",
    manageDialogTitle: "ロール接続を管理",
    manageDialogDesc:
      "接続完了後にこのウィンドウを閉じると、ロールの依存関係を再確認します。",
    loading: "読み込み中…",
  },
  readiness: {
    checkingSkills: "ロールのスキルを確認中…",
    statusUnconfirmed: "スキル状態は未確認です",
    someNeedAttention: "一部スキルに対応が必要です",
    allRegistered: "構成済みスキルは登録されています",
    noneConfigured: "追加スキルは構成されていません",
    stateLabels: {
      missing: "未登録",
      disabled: "無効",
      unknown: "未確認",
      registered: "登録済み",
    },
    connectionsRequired: "· 接続依存あり",
    resultsAriaLabel: "スキル確認結果",
    readError: "実行状態を読み取れませんでした。再確認してください。",
    scopeDisclaimer:
      "ここではスキルの登録と有効化のみを確認します。モデル接続・ツール認可・実行結果は別途検証が必要です。",
    checkAgain: "再確認",
    manageSkills: "スキルを管理",
  },
  agentCard: {
    capabilityLabels: {
      web_read: "Web 調査",
      browser_read: "ブラウズ分析",
      browser_interact: "Web 操作",
      fs_writer: "文書作成",
      git: "コード協業",
      shell: "自動化",
      computer: "デスクトップ操作",
    },
  },
};

const koKR: RoleDiagnosticsCopy = {
  connections: {
    stateLabels: {
      missing: "커넥터를 찾을 수 없음",
      install: "설치 필요",
      permissions: "권한 승인 필요",
      disabled: "비활성화됨",
      connect: "연결 필요",
      configured: "연결 구성됨",
      unknown: "상태 확인 필요",
    },
    requiredByRole: "이 역할에 필요한 연결",
    checking: "연결 확인 중…",
    statusUnavailable: "연결 상태를 읽지 못했습니다",
    manageConnection: "연결 관리",
    externalMcpUnverified:
      "외부 MCP가 검증되지 않았습니다. 플러그인 설정에서 구성하세요",
    stillNeedsCall: "연결이 구성되어도 실제 호출로 검증해야 합니다.",
    checkAgain: "연결 다시 확인",
    manageDialogTitle: "역할 연결 관리",
    manageDialogDesc:
      "연결을 마친 뒤 이 창을 닫으면 역할 종속성을 다시 확인합니다.",
    loading: "불러오는 중…",
  },
  readiness: {
    checkingSkills: "역할 스킬 확인 중…",
    statusUnconfirmed: "스킬 상태 미확인",
    someNeedAttention: "일부 스킬 조치가 필요합니다",
    allRegistered: "구성된 스킬이 등록되었습니다",
    noneConfigured: "추가 스킬이 구성되지 않았습니다",
    stateLabels: {
      missing: "미등록",
      disabled: "비활성화됨",
      unknown: "확인 필요",
      registered: "등록됨",
    },
    connectionsRequired: "· 연결 종속성 있음",
    resultsAriaLabel: "스킬 확인 결과",
    readError: "실행 상태를 읽을 수 없습니다. 다시 확인하세요.",
    scopeDisclaimer:
      "여기서는 스킬 등록과 활성화 상태만 확인합니다. 모델 연결, 도구 권한 및 실행 결과는 별도로 검증해야 합니다.",
    checkAgain: "다시 확인",
    manageSkills: "스킬 관리",
  },
  agentCard: {
    capabilityLabels: {
      web_read: "웹 조사",
      browser_read: "브라우징 분석",
      browser_interact: "웹 작업",
      fs_writer: "문서 작성",
      git: "코드 협업",
      shell: "자동화",
      computer: "데스크톱 작업",
    },
  },
};

export function roleDiagnosticsCopy(locale: string): RoleDiagnosticsCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
