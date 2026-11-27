import type { Locale } from "../locale";

export type EvolutionCandidateFilter =
  | "all"
  | "pending"
  | "shadow"
  | "deployments"
  | "history";

export interface EvolutionWorkbenchCopy {
  header: {
    subtitle: string;
    tabs: {
      overview: string;
      candidates: string;
      experiments: string;
      governance: string;
    };
  };
  overview: {
    sectionLabel: string;
    heroTitle: string;
    heroSubtitleEmpty: string;
    heroSubtitleActive: (count: number) => string;
    agentLabel: string;
    defaultAgentLabel: string;
    runReflect: string;
    reflecting: string;
    moreActions: string;
    runDryPreview: string;
    previewing: string;
    runPropose: string;
    proposing: string;
    refresh: string;
    dismiss: string;
    goReview: string;
    loadErrorTitle: string;
    loadErrorBody: string;
    retry: string;
    statusPill: {
      paused: string;
      drift: string;
      steady: string;
      scored: (score: number, verdict: string) => string;
    };
    steps: {
      observeTitle: string;
      observeUnit: string;
      observeHint: string;
      learnTitle: string;
      learnUnit: string;
      learnHint: (rules: number, memories: number) => string;
      applyTitle: string;
      applyUnit: string;
      applyActiveBadge: (active: number) => string;
      applyHintPending: string;
      applyHintEmpty: string;
    };
    reflectResultTitle: string;
    reflectScore: (score: number) => string;
    reflectNoScore: string;
    reflectAction: (action: string) => string;
    evolveResultTitle: string;
    evolveDryRunTag: string;
    evolveRegisteredTag: string;
    evolveRoundsSummary: (rounds: number, registeredCount: number) => string;
    learnedSectionTitle: string;
    learnedCount: (count: number) => string;
    learnedRulesTitle: string;
    learnedMemoriesTitle: string;
    forget: string;
    forgetConfirmTitle: string;
    forgetRuleDescription: string;
    forgetMemoryDescription: string;
    learnedEmptyTitle: string;
    learnedEmpty: string;
    diagnostics: {
      summary: string;
      tasksBadge: (count: number) => string;
      ledgerBadge: (count: number) => string;
      baselineBadge: (passed: number, total: number) => string;
      telemetryTitle: string;
      guardrailsLabel: string;
      guardrailsShadowOn: string;
      guardrailsShadowOff: string;
      guardrailsPanic: string;
      geneLockLevel: (level: number) => string;
      trajectoriesDetail: (count: number) => string;
    };
    storyTitle: string;
    storyEmpty: string;
    ledgerTitle: string;
    ledgerEmpty: string;
    ledgerUnavailable: string;
    staticBaselineSummary: string;
    staticBaselineNotice: string;
    echoStrandLabel: string;
    codexStrandLabel: string;
    staticVerdictDifferentiated: string;
    staticEstimateNote: string;
    staticParityNote: string;
    verifiedCapabilities: string;
    nextActionsTitle: string;
    noBaselineGaps: string;
    baselineUnavailable: string;
    upstreamUpdatePending: (version: string) => string;
    upstreamSynced: string;
    upstreamUnavailable: string;
    healthStrip: {
      fitnessLabel: string;
      driftLabel: string;
      noScoresYet: string;
      driftClear: string;
      driftDetected: (count: number, severity: string) => string;
      governancePenalty: (penaltyPct: number) => string;
      trendLabels: Record<string, string>;
      verdictLabels: Record<string, string>;
      severityLabels: Record<string, string>;
    };
  };
  candidates: {
    sectionLabel: string;
    title: string;
    subtitle: string;
    filters: Record<EvolutionCandidateFilter, string>;
    geneTypes: Record<string, string>;
    riskLabels: Record<string, string>;
    loading: string;
    loadErrorTitle: string;
    deploymentsErrorTitle: string;
    loadErrorBody: string;
    refreshError: string;
    retry: string;
    emptyAll: string;
    emptyFiltered: string;
    gatePassed: string;
    gateIncomplete: string;
    awaitingRuntime: string;
    waitingLiveTask: string;
    canaryRate: (count: number, rate: string) => string;
    showDetails: string;
    hideDetails: string;
    patchLabel: string;
    proposerLabel: string;
    failuresLabel: string;
    gatesLabel: string;
    riskLabel: (risk: string) => string;
    actions: {
      approveShadow: string;
      reject: string;
      enterCanary: string;
      rollback: string;
    };
    confirms: {
      approveShadowTitle: string;
      approveShadowDescription: string;
      rejectTitle: string;
      rejectDescription: string;
      rollbackTitle: string;
      rollbackDescription: string;
    };
    actionError: string;
    statuses: Record<string, string>;
    canaryPhases: Record<string, string>;
  };
  experiments: {
    sectionLabel: string;
    title: string;
    subtitle: string;
    refresh: string;
    partialErrorTitle: string;
    partialErrorBody: string;
    kpis: {
      paired: string;
      echoWins: string;
      codexWins: string;
      shadowRuns: string;
    };
    launchTitle: string;
    launchSubtitle: string;
    shadowOffNotice: string;
    enableShadow: string;
    enablingShadow: string;
    goalLabel: string;
    goalPlaceholder: string;
    engineLabel: string;
    engineEcho: string;
    engineCodex: string;
    submitShadow: string;
    submittingShadow: string;
    pairsTitle: string;
    pairsEmpty: string;
    pairsUnavailable: string;
    trialLabel: (caseId: string, index: number) => string;
    winnerLabel: (winner: string) => string;
    tieLabel: string;
    shadowTitle: string;
    shadowIsolation: string;
    shadowEmpty: string;
    shadowUnavailable: string;
    ledgerTitle: string;
    ledgerEmpty: string;
    ledgerUnavailable: string;
  };
  ledger: {
    taskCompleted: (goal: string) => string;
    taskExecutionFailed: string;
    errorDetailsHidden: string;
  };
  toasts: {
    reflectCompleted: string;
    reflectFailed: (detail: string) => string;
    evolvePreviewReady: string;
    evolveCandidateCreated: (count: number) => string;
    evolveFailed: (detail: string) => string;
    ruleForgotten: string;
    memoryForgotten: string;
    shadowApproved: string;
    candidateRejected: string;
    canaryStarted: string;
    candidateRolledBack: string;
    shadowEnabled: string;
    shadowQueued: string;
    actionFailed: (detail: string) => string;
  };
  governance: {
    sectionLabel: string;
    loadingModule: string;
    switchesCardTitle: string;
    shadowTitle: string;
    shadowToggleLabel: string;
    shadowDesc: string;
    shadowUnavailable: string;
    shadowEnabledTag: string;
    shadowDisabledTag: string;
    shadowLoadError: string;
    retry: string;
    shadowStatusAutoOn: string;
    shadowStatusManualOnly: string;
    shadowStatusLoading: string;
    shadowStatusOff: string;
    shadowSaveError: string;
    autoTriggerTitle: string;
    autoTriggerToggleLabel: string;
    autoTriggerDesc: string;
    autoTriggerProposeOn: string;
    autoTriggerDryRunOnly: string;
    autoTriggerStandby: string;
    autoTriggerRunNow: string;
    autoTriggerRunning: string;
    autoTriggerMeta: (
      tickCount: number,
      threshold: number,
      intervalSec: number,
    ) => string;
    autoTriggerLastEvolve: (
      agentId: string,
      createdCount: number,
      dryRun: boolean,
    ) => string;
    autoTriggerUnavailable: string;
    autoTriggerSaveError: string;
    autoTriggerBgPolicyOff: string;
    autoTriggerTickSkipped: (reason: string) => string;
    autoTriggerTickDone: (tickCount: number) => string;
    safetyGuarantees: readonly [string, string, string];
    advancedTitle: string;
    advancedSubtitle: string;
    advancedTabs: {
      experiments: string;
      control: string;
      reflex: string;
      runtime: string;
    };
    schedulerSummaryLabel: string;
    runCycleNow: string;
    runningCycle: string;
    learningScopeLabel: string;
    learningScopeModes: {
      local_single_user: string;
      explicit_tenant_scope: string;
      legacy_unscoped_only: string;
    };
  };
  companion: {
    openWorkbench: string;
    growthBanner: string;
  };
}

const zhCN: EvolutionWorkbenchCopy = {
  header: {
    subtitle: "AI 会记住你的使用习惯并总结经验，所有能力改动都需要你同意后才生效，随时可撤回",
    tabs: {
      overview: "成长概览",
      candidates: "改进审核",
      experiments: "双引擎对比",
      governance: "开关与设置",
    },
  },
  overview: {
    sectionLabel: "成长概览",
    heroTitle: "AI 成长进度",
    heroSubtitleEmpty: "平时正常使用即可；完成几次任务后点右侧按钮，自动沉淀实用经验。",
    heroSubtitleActive: (count) =>
      `已记住 ${count} 条实用经验，你可以随时查看、遗忘或审核新的改进建议。`,
    agentLabel: "选择助手",
    defaultAgentLabel: "通用助手",
    runReflect: "总结近期经验",
    reflecting: "总结中…",
    moreActions: "更多操作",
    runDryPreview: "预演效果（仅预览）",
    previewing: "预演中…",
    runPropose: "生成改进建议",
    proposing: "生成中…",
    refresh: "刷新状态",
    dismiss: "关闭",
    goReview: "去查看改进审核",
    loadErrorTitle: "部分实时数据暂时无法加载",
    loadErrorBody: "缺失指标将显示为“—”，不会用虚假零值替代。",
    retry: "重试",
    statusPill: {
      paused: "已暂停进化",
      drift: "发现表现波动",
      steady: "运行稳定",
      scored: (score, verdict) => `${score}分 · ${verdict}`,
    },
    steps: {
      observeTitle: "观察日常任务",
      observeUnit: "次任务",
      observeHint: "对话与任务完成后自动记录素材",
      learnTitle: "提炼实用经验",
      learnUnit: "条经验",
      learnHint: (rules, memories) => `${rules} 条避坑规则 · ${memories} 条使用习惯`,
      applyTitle: "审核后安全生效",
      applyUnit: "项待确认",
      applyActiveBadge: (active) => `已生效 ${active}`,
      applyHintPending: "点击前往查看并确认 →",
      applyHintEmpty: "所有改动都需你同意后生效",
    },
    reflectResultTitle: "刚刚总结的反思结论",
    reflectScore: (score) => `表现评分 ${score}/100`,
    reflectNoScore: "暂无足够评分任务",
    reflectAction: (action) => `建议：${action}`,
    evolveResultTitle: "改进建议生成结果",
    evolveDryRunTag: "仅预览（未改动设置）",
    evolveRegisteredTag: "已加入「改进审核」等待确认",
    evolveRoundsSummary: (rounds, registeredCount) =>
      `完成 ${rounds} 轮分析，新增 ${registeredCount} 项待审核建议`,
    learnedSectionTitle: "AI 已经记住的经验",
    learnedCount: (count) => `${count} 条`,
    learnedRulesTitle: "避坑规则",
    learnedMemoriesTitle: "常用习惯与记忆",
    forget: "忘记",
    forgetConfirmTitle: "确认忘记这条经验？",
    forgetRuleDescription: "忘记后，AI 在后续任务中不会再参考这条规则。",
    forgetMemoryDescription: "忘记后，AI 在后续任务中不会再参考这条记忆。",
    learnedEmptyTitle: "还没有记下固定经验",
    learnedEmpty:
      "正常使用几次对话或任务后，点击右上角「总结近期经验」，AI 总结出的避坑要点和偏好会展示在这里。",
    diagnostics: {
      summary: "查看详细运行记录与开发者诊断",
      tasksBadge: (count) => `任务记录 ${count}`,
      ledgerBadge: (count) => `变更记录 ${count}`,
      baselineBadge: (passed, total) => `静态自检 ${passed}/${total}`,
      telemetryTitle: "智能体运行指标",
      guardrailsLabel: "安全状态",
      guardrailsShadowOn: "双引擎复核已开启",
      guardrailsShadowOff: "仅单引擎运行",
      guardrailsPanic: "进化已暂停（熔断中）",
      geneLockLevel: (level) => `权限等级 L${level}`,
      trajectoriesDetail: (count) => `${count} 条历史轨迹`,
    },
    storyTitle: "最近观察到的任务",
    storyEmpty: "暂无任务学习事件，使用几次后会自动记录于此。",
    ledgerTitle: "近期进化变更记录",
    ledgerEmpty: "暂无变更记录。",
    ledgerUnavailable: "变更记录暂时无法加载。",
    staticBaselineSummary: "静态基线自检（开发者参考 · 非真实任务成功率）",
    staticBaselineNotice:
      "以下分数基于源码结构与测试术语的存在性扫描，仅作研发自检参考，不代表真实任务胜率。",
    echoStrandLabel: "行为基因链（静态）",
    codexStrandLabel: "能力基准链（静态）",
    staticVerdictDifferentiated: "结构完整",
    staticEstimateNote: "静态自检估算 · 非任务成功率",
    staticParityNote: "静态基线对齐 · 非实测效果",
    verifiedCapabilities: "自检通过用例",
    nextActionsTitle: "基线补齐建议",
    noBaselineGaps: "当前代码结构基线无明显缺失项。",
    baselineUnavailable: "静态基线自检报告暂不可用。",
    upstreamUpdatePending: (version) => `Codex v${version} 待审核`,
    upstreamSynced: "Codex 上游已同步",
    upstreamUnavailable: "Codex 上游状态暂不可用",
    healthStrip: {
      fitnessLabel: "实时适应度",
      driftLabel: "行为漂移",
      noScoresYet: "暂无评分样本（默认基线 50%）",
      driftClear: "无显著漂移",
      driftDetected: (count, severity) => `检测到 ${count} 项漂移（${severity}）`,
      governancePenalty: (penaltyPct) => `治理扣分 -${penaltyPct}%`,
      trendLabels: {
        improving: "上升",
        stable: "稳定",
        regressing: "下滑",
      },
      verdictLabels: {
        healthy: "健康",
        degraded: "波动",
        unhealthy: "偏弱",
        critical: "告警",
      },
      severityLabels: {
        none: "正常",
        info: "提示",
        warning: "警告",
        critical: "严重",
      },
    },
  },
  candidates: {
    sectionLabel: "改进审核",
    title: "待审核的改进建议",
    subtitle: "AI 发现可优化的提示词、规则或技能后会在这里展示，由你决定是否试用，随时可撤回。",
    filters: {
      all: "全部",
      pending: "待确认",
      shadow: "待试用",
      deployments: "试用与生效中",
      history: "已忽略 / 撤回",
    },
    geneTypes: {
      role: "角色经验",
      prompt: "规划提示",
      skill: "工作流技能",
      routing: "路由策略",
    },
    riskLabels: {
      low: "低风险",
      medium: "中风险",
      high: "高风险",
    },
    loading: "正在读取改进建议…",
    loadErrorTitle: "改进建议暂时无法加载",
    deploymentsErrorTitle: "生效状态暂时无法加载",
    loadErrorBody: "请检查服务连接后重试；不会改变已有建议状态。",
    refreshError: "刷新失败，当前显示的是上次加载的数据。",
    retry: "重试",
    emptyAll:
      "目前没有待审核的改进建议。平时正常使用任务，或在「成长概览」的更多操作中生成建议，都会出现在这里。",
    emptyFiltered: "当前分类下暂无记录。",
    gatePassed: "安全检查已通过",
    gateIncomplete: "待人工确认",
    awaitingRuntime: "仅作记录参考",
    waitingLiveTask: "等待实际使用验证",
    canaryRate: (count, rate) => `已试用 ${count} 次 · 成功率 ${rate}`,
    showDetails: "查看技术详情",
    hideDetails: "收起详情",
    patchLabel: "具体改动内容",
    proposerLabel: "来源",
    failuresLabel: "关联问题",
    gatesLabel: "安全检查项",
    riskLabel: (risk) => `风险 ${risk}`,
    actions: {
      approveShadow: "同意试用",
      reject: "忽略",
      enterCanary: "开始小范围试用",
      rollback: "撤回改动",
    },
    confirms: {
      approveShadowTitle: "同意试用这项改进？",
      approveShadowDescription:
        "确认后可进一步开启 5% 小范围试用，不会立刻改变全局默认行为。",
      rejectTitle: "忽略这项建议？",
      rejectDescription: "忽略后该建议会归档，不会再应用到任务中。",
      rollbackTitle: "撤回这项改动？",
      rollbackDescription: "将立即停止使用该改动，恢复到之前的稳定状态。",
    },
    actionError: "操作未能完成，请稍后重试。",
    statuses: {
      proposed: "待你确认",
      validated: "已通过检查",
      shadow: "待开始试用",
      canary: "小范围试用中",
      promoted: "已正式启用",
      rejected: "已忽略",
      rolled_back: "已撤回",
    },
    canaryPhases: {
      canary_5: "试用 5%",
      canary_25: "试用 25%",
      canary_50: "试用 50%",
      full: "全部启用",
      rolled_back: "已撤回",
    },
  },
  experiments: {
    sectionLabel: "双引擎对比实验",
    title: "双引擎同题对照与只读复核",
    subtitle: "仅展示真实受控实验配对、隔离只读副本的复核任务与变更记录。",
    refresh: "刷新数据",
    partialErrorTitle: "部分实验数据暂时无法加载",
    partialErrorBody: "请稍后重试，已有数据仍可查看。",
    kpis: {
      paired: "受控同题配对",
      echoWins: "Echo 胜出",
      codexWins: "Codex 胜出",
      shadowRuns: "复核次数",
    },
    launchTitle: "发起一次只读复核",
    launchSubtitle: "使用隔离的只读工作区副本对照另一引擎输出，不会修改你的真实文件。",
    shadowOffNotice:
      "双引擎只读复核当前处于关闭状态，发起前需要先开启（开启本身不消耗额度）。",
    enableShadow: "开启只读复核",
    enablingShadow: "开启中…",
    goalLabel: "复核任务目标",
    goalPlaceholder: "例如：检查当前模块边界条件是否完整，并提出更稳健的实现方案",
    engineLabel: "主执行引擎",
    engineEcho: "Echo Native（Codex 复核）",
    engineCodex: "Codex（Echo 复核）",
    submitShadow: "发起只读复核",
    submittingShadow: "排队中…",
    pairsTitle: "同任务双引擎对照",
    pairsEmpty: "暂无受控同题实验记录。",
    pairsUnavailable: "受控实验数据暂时无法加载。",
    trialLabel: (caseId, index) => `${caseId} · 第 ${index + 1} 次`,
    winnerLabel: (winner) => `胜出：${winner}`,
    tieLabel: "平局",
    shadowTitle: "复核记录",
    shadowIsolation: "只读隔离副本",
    shadowEmpty: "暂无复核记录。",
    shadowUnavailable: "复核数据暂时无法加载。",
    ledgerTitle: "进化变更记录",
    ledgerEmpty: "暂无变更记录。",
    ledgerUnavailable: "变更记录暂时无法加载。",
  },
  ledger: {
    taskCompleted: (goal) => `任务完成 · ${goal}`,
    taskExecutionFailed: "任务执行失败",
    errorDetailsHidden: "内部错误详情已收起",
  },
  toasts: {
    reflectCompleted: "已总结最新经验",
    reflectFailed: (detail) => `总结失败：${detail}`,
    evolvePreviewReady: "已完成效果预演（未修改任何设置）",
    evolveCandidateCreated: (count) =>
      count > 0
        ? `已生成 ${count} 项改进建议，可在「改进审核」中查看`
        : "暂未发现需要新增的改进建议",
    evolveFailed: (detail) => `分析运行失败：${detail}`,
    ruleForgotten: "已忘记该条规则",
    memoryForgotten: "已忘记该条记忆",
    shadowApproved: "已同意试用该建议",
    candidateRejected: "已忽略该建议",
    canaryStarted: "已开启 5% 小范围试用",
    candidateRolledBack: "已撤回该改动",
    shadowEnabled: "已开启双引擎只读复核",
    shadowQueued: "已将只读复核加入队列",
    actionFailed: (detail) => `操作失败：${detail}`,
  },
  governance: {
    sectionLabel: "开关与设置",
    loadingModule: "正在加载设置模块",
    switchesCardTitle: "自动学习与安全开关",
    shadowTitle: "双引擎只读复核",
    shadowToggleLabel: "开启或关闭双引擎只读复核",
    shadowDesc:
      "允许在隔离的只读副本中用第二引擎做交叉检查，绝不修改真实文件；开启本身不消耗额度。",
    shadowUnavailable: "状态不可用",
    shadowEnabledTag: "已开启",
    shadowDisabledTag: "已关闭",
    shadowLoadError: "状态暂时无法加载；原有设置没有改变。",
    retry: "重试",
    shadowStatusAutoOn: "已开启手动复核与风险采样，普通任务不会重复运行。",
    shadowStatusManualOnly: "已开启手动复核；仅在你主动发起时才运行，平时零开销。",
    shadowStatusLoading: "正在读取状态…",
    shadowStatusOff: "当前关闭，不会调用第二引擎，也不会产生额外费用。",
    shadowSaveError: "开关设置未保存，请稍后重试。",
    autoTriggerTitle: "自动草拟改进建议",
    autoTriggerToggleLabel: "开启或关闭自动草拟改进建议",
    autoTriggerDesc:
      "发现 AI 表现下滑时自动起草建议；所有建议都需要你确认后才生效，绝不私自改动。",
    autoTriggerProposeOn: "已开启",
    autoTriggerDryRunOnly: "仅预览",
    autoTriggerStandby: "待机中",
    autoTriggerRunNow: "立即检查",
    autoTriggerRunning: "检查中…",
    autoTriggerMeta: (tickCount, threshold, intervalSec) =>
      `已巡检 ${tickCount} 次 · 阈值 ${Math.round(threshold * 100)}% · 间隔 ${intervalSec}s`,
    autoTriggerLastEvolve: (agentId, createdCount, dryRun) =>
      dryRun
        ? `最近运行：${agentId}（仅预览，未生成审核项）`
        : `最近运行：${agentId}（新增 ${createdCount} 项待审核建议）`,
    autoTriggerUnavailable: "自动草拟状态暂不可用。",
    autoTriggerSaveError: "开关设置未保存，请稍后重试。",
    autoTriggerBgPolicyOff:
      "后台模型调用策略未开启（自动巡检待机中）；下方偏好已保存，开启后台模型策略后即可生效。",
    autoTriggerTickSkipped: (reason) =>
      reason === "background_model_policy_disabled"
        ? "未执行检查：当前后台模型调用策略已关闭。"
        : "未执行检查：触发器尚未绑定运行栈。",
    autoTriggerTickDone: (tickCount) => `检查完成 · 累计 ${tickCount} 次`,
    safetyGuarantees: ["只读副本隔离", "人工确认后试用", "一键随时撤回"],
    advancedTitle: "高级与开发者工具",
    advancedSubtitle: "双引擎对照实验、策略与预算、反射规则、后台学习调度",
    advancedTabs: {
      experiments: "双引擎对照实验",
      control: "策略与预算",
      reflex: "反射规则",
      runtime: "后台学习调度",
    },
    schedulerSummaryLabel: "本次调度详情（仅描述学习指标）",
    runCycleNow: "立即运行学习周期",
    runningCycle: "学习中…",
    learningScopeLabel: "学习范围",
    learningScopeModes: {
      local_single_user: "单机本地全轨迹自动学习",
      explicit_tenant_scope: "授权租户隔离学习",
      legacy_unscoped_only: "仅兼容无归属旧轨迹",
    },
  },
  companion: {
    openWorkbench: "打开自进化工作台",
    growthBanner: "在这里查看 AI 记住的经验、审核改进建议并管理安全开关。",
  },
};

const enUS: EvolutionWorkbenchCopy = {
  header: {
    subtitle:
      "AI learns from everyday tasks and saves useful habits; every behavior change awaits your approval and can be undone anytime.",
    tabs: {
      overview: "Growth",
      candidates: "Review",
      experiments: "Compare",
      governance: "Settings",
    },
  },
  overview: {
    sectionLabel: "Growth overview",
    heroTitle: "AI Growth Progress",
    heroSubtitleEmpty:
      "Just use your assistant normally, then summarize recent experience anytime.",
    heroSubtitleActive: (count) =>
      `Remembered ${count} useful rule(s) & habit(s). You can forget any item or review suggested improvements anytime.`,
    agentLabel: "Assistant",
    defaultAgentLabel: "General Assistant",
    runReflect: "Summarize Experience",
    reflecting: "Summarizing…",
    moreActions: "More",
    runDryPreview: "Preview Only",
    previewing: "Previewing…",
    runPropose: "Suggest Improvements",
    proposing: "Analyzing…",
    refresh: "Refresh",
    dismiss: "Dismiss",
    goReview: "Open Review",
    loadErrorTitle: "Some live data is temporarily unavailable",
    loadErrorBody: "Missing values show as “—” instead of fake zeros.",
    retry: "Retry",
    statusPill: {
      paused: "Paused",
      drift: "Needs attention",
      steady: "Running smoothly",
      scored: (score, verdict) => `${score} pts · ${verdict}`,
    },
    steps: {
      observeTitle: "Observe Tasks",
      observeUnit: "tasks",
      observeHint: "Collected automatically as you work",
      learnTitle: "Distill Lessons",
      learnUnit: "items",
      learnHint: (rules, memories) => `${rules} rules · ${memories} habits`,
      applyTitle: "Approve & Apply",
      applyUnit: "pending",
      applyActiveBadge: (active) => `${active} active`,
      applyHintPending: "Click to review and approve →",
      applyHintEmpty: "Nothing changes without your OK",
    },
    reflectResultTitle: "Latest Summary",
    reflectScore: (score) => `Score ${score}/100`,
    reflectNoScore: "Not enough scored tasks yet",
    reflectAction: (action) => `Suggestion: ${action}`,
    evolveResultTitle: "Improvement Analysis",
    evolveDryRunTag: "Preview only (no changes saved)",
    evolveRegisteredTag: "Added to Review queue",
    evolveRoundsSummary: (rounds, registeredCount) =>
      `Completed ${rounds} round(s), added ${registeredCount} suggestion(s) for review`,
    learnedSectionTitle: "What AI Has Learned",
    learnedCount: (count) => `${count} items`,
    learnedRulesTitle: "Guardrail Rules",
    learnedMemoriesTitle: "Habits & Memories",
    forget: "Forget",
    forgetConfirmTitle: "Forget this learned item?",
    forgetRuleDescription: "Future tasks will no longer use this rule.",
    forgetMemoryDescription: "Future tasks will no longer receive this memory.",
    learnedEmptyTitle: "No saved lessons yet",
    learnedEmpty:
      "After a few tasks or conversations, click Summarize Experience to see helpful rules and preferences here.",
    diagnostics: {
      summary: "View detailed activity logs & developer diagnostics",
      tasksBadge: (count) => `${count} tasks`,
      ledgerBadge: (count) => `${count} records`,
      baselineBadge: (passed, total) => `Static check ${passed}/${total}`,
      telemetryTitle: "Agent telemetry",
      guardrailsLabel: "Safety state",
      guardrailsShadowOn: "Shadow review ON",
      guardrailsShadowOff: "Single-engine mode",
      guardrailsPanic: "Evolution paused",
      geneLockLevel: (level) => `Permission L${level}`,
      trajectoriesDetail: (count) => `${count} recorded trajectories`,
    },
    storyTitle: "Recent Task Observations",
    storyEmpty: "No observed task events yet.",
    ledgerTitle: "Recent Change Ledger",
    ledgerEmpty: "No evolution records yet.",
    ledgerUnavailable: "Evolution ledger is temporarily unavailable.",
    staticBaselineSummary: "Developer Static Self-Check (not live task success rate)",
    staticBaselineNotice:
      "Computed from static repository checks for engineering diagnostics, not real user performance.",
    echoStrandLabel: "Behavior Gene Strand (Static)",
    codexStrandLabel: "Capability Baseline (Static)",
    staticVerdictDifferentiated: "Differentiated",
    staticEstimateNote: "Static check · not live success rate",
    staticParityNote: "Static parity · not measured performance",
    verifiedCapabilities: "Verified checks",
    nextActionsTitle: "Static Baseline Next Actions",
    noBaselineGaps: "No missing baseline structure detected.",
    baselineUnavailable: "Static baseline report is unavailable.",
    upstreamUpdatePending: (version) => `Codex v${version} pending review`,
    upstreamSynced: "Codex upstream synced",
    upstreamUnavailable: "Codex upstream status unavailable",
    healthStrip: {
      fitnessLabel: "Live Fitness",
      driftLabel: "Behavior Drift",
      noScoresYet: "No scored turns yet",
      driftClear: "No significant drift",
      driftDetected: (count, severity) =>
        `${count} drift signal(s) (${severity})`,
      governancePenalty: (penaltyPct) => `Governance -${penaltyPct}%`,
      trendLabels: {
        improving: "Improving",
        stable: "Stable",
        regressing: "Regressing",
      },
      verdictLabels: {
        healthy: "Healthy",
        degraded: "Degraded",
        unhealthy: "Weak",
        critical: "Critical",
      },
      severityLabels: {
        none: "None",
        info: "Info",
        warning: "Warning",
        critical: "Critical",
      },
    },
  },
  candidates: {
    sectionLabel: "Improvement Review",
    title: "Suggested Improvements",
    subtitle:
      "Review prompt, rule, or skill improvements before trying them out; you can undo any change anytime.",
    filters: {
      all: "All",
      pending: "Pending",
      shadow: "Ready to Try",
      deployments: "Active & Trial",
      history: "Dismissed / Undone",
    },
    geneTypes: {
      role: "Role Lesson",
      prompt: "Prompt Tip",
      skill: "Workflow Skill",
      routing: "Routing Rule",
    },
    riskLabels: {
      low: "Low risk",
      medium: "Medium risk",
      high: "High risk",
    },
    loading: "Loading suggestions…",
    loadErrorTitle: "Unable to load suggestions",
    deploymentsErrorTitle: "Unable to load active status",
    loadErrorBody: "Check service connectivity and retry; nothing was changed.",
    refreshError: "Refresh failed; showing previously loaded items.",
    retry: "Retry",
    emptyAll:
      "No improvement suggestions yet. Use your assistant normally or generate suggestions from Growth.",
    emptyFiltered: "No suggestions match this filter.",
    gatePassed: "Checks passed",
    gateIncomplete: "Needs review",
    awaitingRuntime: "Record only",
    waitingLiveTask: "Awaiting live usage",
    canaryRate: (count, rate) => `${count} trials · ${rate} success`,
    showDetails: "Technical details",
    hideDetails: "Hide details",
    patchLabel: "Proposed Change",
    proposerLabel: "Source",
    failuresLabel: "Related Issues",
    gatesLabel: "Safety Checks",
    riskLabel: (risk) => `Risk: ${risk}`,
    actions: {
      approveShadow: "Approve Trial",
      reject: "Ignore",
      enterCanary: "Start 5% Trial",
      rollback: "Undo Change",
    },
    confirms: {
      approveShadowTitle: "Approve this improvement for trial?",
      approveShadowDescription:
        "Marks this change ready for an optional 5% trial without altering defaults immediately.",
      rejectTitle: "Ignore this suggestion?",
      rejectDescription: "Archives the suggestion so it will not be applied.",
      rollbackTitle: "Undo this change?",
      rollbackDescription:
        "Stops using this change immediately and restores the previous baseline.",
    },
    actionError: "Action failed. Please try again.",
    statuses: {
      proposed: "Needs your approval",
      validated: "Checks passed",
      shadow: "Ready for trial",
      canary: "Small trial active",
      promoted: "Active",
      rejected: "Ignored",
      rolled_back: "Undone",
    },
    canaryPhases: {
      canary_5: "5% trial",
      canary_25: "25% trial",
      canary_50: "50% trial",
      full: "100% active",
      rolled_back: "Undone",
    },
  },
  experiments: {
    sectionLabel: "Dual-Engine Experiments",
    title: "Controlled Comparisons & Read-Only Shadow Reviews",
    subtitle:
      "Controlled same-task pairs, isolated read-only shadow reviews, and traceable ledger records.",
    refresh: "Refresh",
    partialErrorTitle: "Some experiment data failed to load",
    partialErrorBody: "Retry in a moment; existing data remains visible.",
    kpis: {
      paired: "Controlled Pairs",
      echoWins: "Echo Wins",
      codexWins: "Codex Wins",
      shadowRuns: "Shadow Reviews",
    },
    launchTitle: "Queue a Read-Only Shadow Review",
    launchSubtitle:
      "Runs the secondary engine on a read-only workspace snapshot without mutating live files.",
    shadowOffNotice:
      "Shadow protection is currently OFF. Enable it first to queue a review (enabling incurs no cost).",
    enableShadow: "Enable Shadow Protection",
    enablingShadow: "Enabling…",
    goalLabel: "Review goal",
    goalPlaceholder:
      "e.g., Audit edge-case handling in current module and propose safer checks",
    engineLabel: "Primary engine",
    engineEcho: "Echo Native (shadowed by Codex)",
    engineCodex: "Codex (shadowed by Echo)",
    submitShadow: "Queue Shadow Review",
    submittingShadow: "Queuing…",
    pairsTitle: "Controlled Task Comparisons",
    pairsEmpty: "No controlled task pairs yet.",
    pairsUnavailable: "Controlled experiment data unavailable.",
    trialLabel: (caseId, index) => `${caseId} · Trial ${index + 1}`,
    winnerLabel: (winner) => `Winner: ${winner}`,
    tieLabel: "Tie",
    shadowTitle: "Shadow Review Runs",
    shadowIsolation: "Read-only isolated snapshot",
    shadowEmpty: "No shadow review runs yet.",
    shadowUnavailable: "Shadow review data unavailable.",
    ledgerTitle: "Evolution Ledger",
    ledgerEmpty: "No evolution ledger records yet.",
    ledgerUnavailable: "Evolution ledger is unavailable.",
  },
  ledger: {
    taskCompleted: (goal) => `Task completed · ${goal}`,
    taskExecutionFailed: "Task execution failed",
    errorDetailsHidden: "internal error details hidden",
  },
  toasts: {
    reflectCompleted: "Experience summary completed",
    reflectFailed: (detail) => `Summary failed: ${detail}`,
    evolvePreviewReady: "Preview completed (no changes saved)",
    evolveCandidateCreated: (count) =>
      count > 0
        ? `Added ${count} suggestion(s) in Review`
        : "No new improvement suggestions needed right now",
    evolveFailed: (detail) => `Analysis failed: ${detail}`,
    ruleForgotten: "Rule forgotten",
    memoryForgotten: "Memory forgotten",
    shadowApproved: "Approved for trial",
    candidateRejected: "Suggestion ignored",
    canaryStarted: "Started 5% trial",
    candidateRolledBack: "Change undone",
    shadowEnabled: "Read-only shadow review enabled",
    shadowQueued: "Shadow review queued",
    actionFailed: (detail) => `Action failed: ${detail}`,
  },
  governance: {
    sectionLabel: "Settings & Safety",
    loadingModule: "Loading settings module",
    switchesCardTitle: "Automation & Safety Switches",
    shadowTitle: "Dual-Engine Read-Only Review",
    shadowToggleLabel: "Toggle dual-engine read-only review",
    shadowDesc:
      "Lets a second engine double-check outputs on a read-only workspace copy without modifying your files.",
    shadowUnavailable: "Unavailable",
    shadowEnabledTag: "On",
    shadowDisabledTag: "Off",
    shadowLoadError:
      "Status is temporarily unavailable; existing settings were unchanged.",
    retry: "Retry",
    shadowStatusAutoOn:
      "Manual review and risk sampling enabled; ordinary tasks still run on one engine.",
    shadowStatusManualOnly:
      "Manual review enabled; only runs when you trigger one, zero background cost.",
    shadowStatusLoading: "Checking status…",
    shadowStatusOff: "Currently off; no second engine runs and no extra quota is used.",
    shadowSaveError: "Failed to save switch state. Please retry.",
    autoTriggerTitle: "Auto-Draft Improvement Suggestions",
    autoTriggerToggleLabel: "Toggle auto-draft improvement suggestions",
    autoTriggerDesc:
      "Automatically drafts suggestions when performance dips; nothing applies until you approve.",
    autoTriggerProposeOn: "On",
    autoTriggerDryRunOnly: "Preview only",
    autoTriggerStandby: "Standby",
    autoTriggerRunNow: "Check Now",
    autoTriggerRunning: "Checking…",
    autoTriggerMeta: (tickCount, threshold, intervalSec) =>
      `${tickCount} check(s) · threshold ${Math.round(threshold * 100)}% · every ${intervalSec}s`,
    autoTriggerLastEvolve: (agentId, createdCount, dryRun) =>
      dryRun
        ? `Last run: ${agentId} (preview only)`
        : `Last run: ${agentId} (${createdCount} suggestion(s) queued)`,
    autoTriggerUnavailable: "Auto-draft status is temporarily unavailable.",
    autoTriggerSaveError: "Failed to save switch state. Please retry.",
    autoTriggerBgPolicyOff:
      "Background model policy is off (auto-check on standby); your preference is saved and activates once allowed.",
    autoTriggerTickSkipped: (reason) =>
      reason === "background_model_policy_disabled"
        ? "Check skipped: background model calls are disabled by policy."
        : "Check skipped: trigger is not bound to an active runtime stack.",
    autoTriggerTickDone: (tickCount) => `Check completed · ${tickCount} total`,
    safetyGuarantees: [
      "Read-only isolation",
      "Approval required",
      "Undo anytime",
    ],
    advancedTitle: "Advanced & Developer Tools",
    advancedSubtitle:
      "Dual-engine experiments, policy & budgets, reflex rules, background scheduler",
    advancedTabs: {
      experiments: "Dual-Engine Experiments",
      control: "Policy & Budget",
      reflex: "Reflex Rules",
      runtime: "Scheduler",
    },
    schedulerSummaryLabel: "Latest tick details (learning metrics only)",
    runCycleNow: "Run Learning Cycle",
    runningCycle: "Running…",
    learningScopeLabel: "Learning scope",
    learningScopeModes: {
      local_single_user: "Local single-user learning",
      explicit_tenant_scope: "Scoped tenant learning",
      legacy_unscoped_only: "Legacy unscoped only",
    },
  },
  companion: {
    openWorkbench: "Open Self-Evolution",
    growthBanner:
      "View learned habits, approve improvement suggestions, and manage safety switches.",
  },
};

const jaJP: EvolutionWorkbenchCopy = {
  ...enUS,
  header: {
    subtitle:
      "AI が日々の利用から学んだコツを記録します。変更はすべて承認後に適用され、いつでも元に戻せます。",
    tabs: {
      overview: "成長",
      candidates: "承認レビュー",
      experiments: "比較実験",
      governance: "設定と安全",
    },
  },
  overview: {
    ...enUS.overview,
    sectionLabel: "成長サマリー",
    heroTitle: "AI 成長ステータス",
    heroSubtitleEmpty:
      "普段どおりタスクを進めたあと、右上のボタンで最近の経験をまとめられます。",
    heroSubtitleActive: (count) =>
      `${count} 件の経験を記憶しています。いつでも確認・忘却・改善の承認ができます。`,
    agentLabel: "対象アシスタント",
    defaultAgentLabel: "汎用アシスタント",
    runReflect: "最近の経験をまとめる",
    reflecting: "まとめ中…",
    moreActions: "その他",
    runDryPreview: "プレビューのみ",
    previewing: "試行中…",
    runPropose: "改善案を作成",
    proposing: "作成中…",
    refresh: "更新",
    dismiss: "閉じる",
    goReview: "承認レビューへ",
    statusPill: {
      paused: "一時停止中",
      drift: "変化を検出",
      steady: "安定稼働中",
      scored: (score, verdict) => `${score}点 · ${verdict}`,
    },
    steps: {
      observeTitle: "日々のタスク観察",
      observeUnit: "件",
      observeHint: "作業後に自動で記録されます",
      learnTitle: "実用的な経験の整理",
      learnUnit: "件",
      learnHint: (rules, memories) => `ルール ${rules} 件 · 習慣 ${memories} 件`,
      applyTitle: "承認後に安全適用",
      applyUnit: "件待ち",
      applyActiveBadge: (active) => `適用中 ${active}`,
      applyHintPending: "クリックして確認・承認 →",
      applyHintEmpty: "無断で設定が変わることはありません",
    },
    learnedSectionTitle: "AI が覚えた経験",
    learnedCount: (count) => `${count} 件`,
    learnedRulesTitle: "注意点ルール",
    learnedMemoriesTitle: "よく使う習慣・記憶",
    forget: "忘れる",
    forgetConfirmTitle: "この経験を忘れますか？",
    learnedEmptyTitle: "まだ記録された経験がありません",
    learnedEmpty:
      "何度か会話や作業を行ったあと「最近の経験をまとめる」を押すと、ここに整理されます。",
    diagnostics: {
      ...enUS.overview.diagnostics,
      summary: "詳細ログと開発者向け診断を表示",
      tasksBadge: (count) => `タスク ${count}`,
      ledgerBadge: (count) => `変更履歴 ${count}`,
      baselineBadge: (passed, total) => `静的検査 ${passed}/${total}`,
    },
  },
  candidates: {
    ...enUS.candidates,
    sectionLabel: "承認レビュー",
    title: "改善提案の確認",
    subtitle: "プロンプトやスキルの改善案を確認して試行できます。いつでも取り消せます。",
    filters: {
      all: "すべて",
      pending: "承認待ち",
      shadow: "試行準備完了",
      deployments: "試行・適用中",
      history: "見送り・取消済み",
    },
    showDetails: "技術詳細を見る",
    hideDetails: "詳細を隠す",
    actions: {
      approveShadow: "試行を許可",
      reject: "見送る",
      enterCanary: "小規模試行を開始",
      rollback: "元に戻す",
    },
    retry: "再試行",
  },
  governance: {
    ...enUS.governance,
    sectionLabel: "設定と安全",
    switchesCardTitle: "自動学習と安全スイッチ",
    shadowTitle: "デュアルエンジン読み取り専用検証",
    shadowToggleLabel: "デュアルエンジン読み取り専用検証を切り替え",
    autoTriggerTitle: "改善案の自動下書き",
    autoTriggerToggleLabel: "改善案の自動下書きを切り替え",
    autoTriggerProposeOn: "オン",
    autoTriggerDryRunOnly: "プレビューのみ",
    autoTriggerStandby: "待機中",
    autoTriggerRunNow: "今すぐチェック",
    autoTriggerRunning: "確認中…",
    retry: "再試行",
    safetyGuarantees: ["読み取り専用隔離", "承認後に試行", "いつでも取消可能"],
    advancedTitle: "詳細・開発者ツール",
    advancedSubtitle: "比較実験、予算ポリシー、反射ルール、学習スケジューラ",
    advancedTabs: {
      experiments: "比較実験",
      control: "ポリシーと予算",
      reflex: "反射ルール",
      runtime: "学習スケジュール",
    },
    runCycleNow: "学習サイクルを実行",
    runningCycle: "実行中…",
    autoTriggerBgPolicyOff:
      "バックグラウンドモデル呼び出しが無効のため自動巡回は待機中です（設定は保存されます）。",
    autoTriggerTickSkipped: (reason) =>
      reason === "background_model_policy_disabled"
        ? "チェックをスキップしました：バックグラウンドモデルが無効です。"
        : "チェックをスキップしました：ランタイム未接続です。",
    autoTriggerTickDone: (tickCount) => `チェック完了 · 合計 ${tickCount} 回`,
  },
  companion: {
    openWorkbench: "自己進化を開く",
    growthBanner: "記憶した経験の確認、改善案の承認、安全スイッチを管理します。",
  },
};

const koKR: EvolutionWorkbenchCopy = {
  ...enUS,
  header: {
    subtitle:
      "AI가 일상 작업에서 유용한 습관과 규칙을 배웁니다. 모든 변경은 승인 후 적용되며 언제든 되돌릴 수 있습니다.",
    tabs: {
      overview: "성장",
      candidates: "개선 승인",
      experiments: "비교 실험",
      governance: "설정 및 안전",
    },
  },
  overview: {
    ...enUS.overview,
    sectionLabel: "성장 개요",
    heroTitle: "AI 성장 현황",
    heroSubtitleEmpty:
      "평소처럼 작업을 진행한 뒤 오른쪽 버튼으로 최근 경험을 정리해 보세요.",
    heroSubtitleActive: (count) =>
      `${count}개의 실용적인 경험을 기억했습니다. 언제든 확인, 삭제 또는 개선 제안을 승인할 수 있습니다.`,
    agentLabel: "어시스턴트",
    defaultAgentLabel: "기본 어시스턴트",
    runReflect: "최근 경험 정리",
    reflecting: "정리 중…",
    moreActions: "더보기",
    runDryPreview: "미리보기만 실행",
    previewing: "미리보기 중…",
    runPropose: "개선 제안 만들기",
    proposing: "생성 중…",
    refresh: "새로 고침",
    dismiss: "닫기",
    goReview: "개선 승인으로 이동",
    statusPill: {
      paused: "일시정지됨",
      drift: "변화 감지됨",
      steady: "안정적",
      scored: (score, verdict) => `${score}점 · ${verdict}`,
    },
    steps: {
      observeTitle: "작업 관찰",
      observeUnit: "건",
      observeHint: "작업 완료 후 자동으로 기록됩니다",
      learnTitle: "핵심 경험 정리",
      learnUnit: "개",
      learnHint: (rules, memories) => `규칙 ${rules}개 · 습관 ${memories}개`,
      applyTitle: "확인 후 안전 적용",
      applyUnit: "건 대기",
      applyActiveBadge: (active) => `적용 중 ${active}`,
      applyHintPending: "클릭하여 검토 및 승인 →",
      applyHintEmpty: "승인 없이는 설정이 바뀌지 않습니다",
    },
    learnedSectionTitle: "AI가 기억한 경험",
    learnedCount: (count) => `${count}개`,
    learnedRulesTitle: "주의 규칙",
    learnedMemoriesTitle: "자주 쓰는 습관·기억",
    forget: "잊기",
    forgetConfirmTitle: "이 경험을 잊으시겠습니까?",
    learnedEmptyTitle: "아직 저장된 경험이 없습니다",
    learnedEmpty:
      "대화와 작업을 몇 번 진행한 뒤 '최근 경험 정리'를 누르면 핵심 규칙이 여기에 표시됩니다.",
    diagnostics: {
      ...enUS.overview.diagnostics,
      summary: "상세 작업 기록 및 개발자 진단 보기",
      tasksBadge: (count) => `작업 ${count}`,
      ledgerBadge: (count) => `변경 기록 ${count}`,
      baselineBadge: (passed, total) => `정적 검사 ${passed}/${total}`,
    },
  },
  candidates: {
    ...enUS.candidates,
    sectionLabel: "개선 승인",
    title: "개선 제안 검토",
    subtitle: "프롬프트·규칙·스킬 개선 제안을 확인하고 시험 적용하며 언제든 되돌릴 수 있습니다.",
    filters: {
      all: "전체",
      pending: "승인 대기",
      shadow: "시험 준비",
      deployments: "시험·적용 중",
      history: "무시·되돌림",
    },
    showDetails: "기술 세부정보",
    hideDetails: "세부정보 숨기기",
    actions: {
      approveShadow: "시험 승인",
      reject: "무시",
      enterCanary: "소규모 시험 시작",
      rollback: "변경 되돌리기",
    },
    retry: "다시 시도",
  },
  governance: {
    ...enUS.governance,
    sectionLabel: "설정 및 안전",
    switchesCardTitle: "자동 학습 및 안전 스위치",
    shadowTitle: "이중 엔진 읽기 전용 검증",
    shadowToggleLabel: "이중 엔진 읽기 전용 검증 전환",
    autoTriggerTitle: "개선 제안 자동 초안",
    autoTriggerToggleLabel: "개선 제안 자동 초안 전환",
    autoTriggerProposeOn: "켜짐",
    autoTriggerDryRunOnly: "미리보기",
    autoTriggerStandby: "대기 중",
    autoTriggerRunNow: "지금 확인",
    autoTriggerRunning: "확인 중…",
    retry: "다시 시도",
    safetyGuarantees: ["읽기 전용 격리", "승인 후 적용", "언제든 되돌리기"],
    advancedTitle: "고급 및 개발자 도구",
    advancedSubtitle: "이중 엔진 비교 실험, 정책 및 예산, 반사 규칙, 학습 스케줄러",
    advancedTabs: {
      experiments: "비교 실험",
      control: "정책 및 예산",
      reflex: "반사 규칙",
      runtime: "학습 스케줄",
    },
    runCycleNow: "학습 주기 실행",
    runningCycle: "실행 중…",
    autoTriggerBgPolicyOff:
      "백그라운드 모델 호출 정책이 꺼져 있어 자동 점검이 대기 중입니다(설정은 저장됨).",
    autoTriggerTickSkipped: (reason) =>
      reason === "background_model_policy_disabled"
        ? "점검 건너뜀: 백그라운드 모델 호출이 비활성화되어 있습니다."
        : "점검 건너뜀: 런타임 스택에 연결되지 않았습니다.",
    autoTriggerTickDone: (tickCount) => `점검 완료 · 총 ${tickCount}회`,
  },
  companion: {
    openWorkbench: "자가진화 열기",
    growthBanner: "기억한 경험 확인, 개선 제안 승인, 안전 스위치를 관리합니다.",
  },
};

const COPY_BY_LOCALE: Record<Locale, EvolutionWorkbenchCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function evolutionWorkbenchCopy(locale: Locale): EvolutionWorkbenchCopy {
  return COPY_BY_LOCALE[locale] ?? enUS;
}
