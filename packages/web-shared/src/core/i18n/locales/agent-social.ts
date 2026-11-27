import type { AgentSocialMood } from "@/core/agents/social-api";

export interface AgentSocialCopy {
  tabs: {
    home: string;
    moments: string;
    journal: string;
    capabilities: string;
  };
  actions: {
    startChat: string;
    follow: string;
    following: string;
    editStatus: string;
    saveStatus: string;
    cancel: string;
    viewAllSkills: string;
    installFirstHint: string;
  };
  moods: Record<AgentSocialMood, string>;
  home: {
    levelLabel: (level: number) => string;
    followers: string;
    moments: string;
    equippedSkills: string;
    collabTurns: string;
    successRateShort: (percent: number) => string;
    signatureLabel: string;
    statusPlaceholder: string;
    signaturePlaceholder: string;
    squadCircleTitle: string;
    squadCircleHint: string;
    personaAnchorsTitle: string;
    bestForTitle: string;
    boundariesTitle: string;
    personaStoryTitle: string;
    deepLoreToggle: string;
    backgroundLabel: string;
    personalityLabel: string;
    likesLabel: string;
    quirksLabel: string;
    interactionLabel: string;
  };
  moments: {
    scopeAgent: string;
    scopeCircle: string;
    composerPlaceholder: (name: string) => string;
    tagsPlaceholder: string;
    pinLabel: string;
    pinnedBadge: string;
    milestoneBadge: string;
    autoDraft: string;
    autoDrafting: string;
    publish: string;
    publishing: string;
    emptyAgent: string;
    emptyCircle: string;
    like: string;
    comment: string;
    deleteMoment: string;
    commentPlaceholder: string;
    sendComment: string;
    toastPublished: string;
    toastDeleted: string;
  };
  journal: {
    turnsTotal: string;
    successRate: string;
    sessionsCount: string;
    fitnessScore: string;
    driftAlert: string;
    driftSteady: string;
    radarTitle: string;
    radarHint: string;
    newEntryBtn: string;
    titlePlaceholder: string;
    contentPlaceholder: string;
    tagsPlaceholder: string;
    shareToMoments: string;
    saveEntry: string;
    savingEntry: string;
    filterAll: string;
    filterManual: string;
    filterDiary: string;
    filterTrace: string;
    empty: string;
    linkedMomentBadge: string;
    categories: {
      reflection: string;
      milestone: string;
      skill_gain: string;
      collab_note: string;
      diary: string;
      task_trace: string;
    };
    radarDimensions: {
      reliability: string;
      execution: string;
      skillBreadth: string;
      reflection: string;
      socialPresence: string;
      experience: string;
    };
    toastSaved: string;
    toastDeleted: string;
  };
  capabilities: {
    searchPlaceholder: string;
    skillsPreviewTitle: (count: number) => string;
    noMatchingSkills: string;
    noSkillsYet: string;
    notInstalledNotice: string;
    modelSelectAuto: string;
    modelCustomToggle: string;
    modelCustomPlaceholder: string;
  };
  time: {
    justNow: string;
    minutesAgo: (n: number) => string;
    hoursAgo: (n: number) => string;
    daysAgo: (n: number) => string;
  };
}

const zhCN: AgentSocialCopy = {
  tabs: {
    home: "主页",
    moments: "朋友圈",
    journal: "成长日志",
    capabilities: "能力配置",
  },
  actions: {
    startChat: "开始对话",
    follow: "关注",
    following: "已关注",
    editStatus: "编辑状态",
    saveStatus: "保存状态",
    cancel: "取消",
    viewAllSkills: "管理完整技能清单",
    installFirstHint: "请先安装该角色能力包，即可配置模型、ARM 工具与私有技能。",
  },
  moods: {
    focused: "专注中",
    chill: "轻松在线",
    inspired: "灵感在线",
    busy: "高频执行",
    resting: "休整待命",
    celebrating: "状态拉满",
  },
  home: {
    levelLabel: (level) => `Lv.${level}`,
    followers: "关注者",
    moments: "动态",
    equippedSkills: "已配技能",
    collabTurns: "协作轮次",
    successRateShort: (percent) => `稳定率 ${percent}%`,
    signatureLabel: "个性签名",
    statusPlaceholder: "此刻状态（如：正在梳理工程边界…）",
    signaturePlaceholder: "一句话写下 TA 的风格签名",
    squadCircleTitle: "小队社交圈",
    squadCircleHint: "点击头像串门查看搭档主页",
    personaAnchorsTitle: "性格锚点",
    bestForTitle: "擅长委托",
    boundariesTitle: "工作边界",
    personaStoryTitle: "角色小传",
    deepLoreToggle: "展开背景档案、性格与互动细节",
    backgroundLabel: "背景档案",
    personalityLabel: "性格特质",
    likesLabel: "偏好清单",
    quirksLabel: "日常细节",
    interactionLabel: "互动风格",
  },
  moments: {
    scopeAgent: "TA 的动态",
    scopeCircle: "小队朋友圈",
    composerPlaceholder: (name) => `以 ${name} 的口吻记一条当下状态或随笔…`,
    tagsPlaceholder: "标签（逗号分隔，可选）",
    pinLabel: "置顶",
    pinnedBadge: "置顶",
    milestoneBadge: "成长里程碑",
    autoDraft: "帮TA写一条",
    autoDrafting: "生成中…",
    publish: "发布动态",
    publishing: "发布中…",
    emptyAgent: "还没有动态，点「帮TA写一条」或亲自记下第一条。",
    emptyCircle: "小队朋友圈暂时安静，发一条动态开个头吧。",
    like: "赞",
    comment: "评论",
    deleteMoment: "删除动态",
    commentPlaceholder: "写一句评论，回车发送…",
    sendComment: "发送",
    toastPublished: "动态已发布",
    toastDeleted: "动态已删除",
  },
  journal: {
    turnsTotal: "协作轮次",
    successRate: "近期稳定率",
    sessionsCount: "历史会话",
    fitnessScore: "综合适应度",
    driftAlert: "需关注波动",
    driftSteady: "表现稳定",
    radarTitle: "六维成长雷达",
    radarHint: "基于本角色真实协作、日志、技能装配与互动数据计算",
    newEntryBtn: "记录成长日志",
    titlePlaceholder: "日志标题（如：摸清项目构建链路）",
    contentPlaceholder: "记录这次学到的经验、避坑点或协作复盘…",
    tagsPlaceholder: "标签（逗号分隔，可选）",
    shareToMoments: "同时分享到朋友圈",
    saveEntry: "保存日志",
    savingEntry: "保存中…",
    filterAll: "全部",
    filterManual: "成长日志",
    filterDiary: "角色日记",
    filterTrace: "任务足迹",
    empty: "暂无成长记录，点击右上角「记录成长日志」开始积累。",
    linkedMomentBadge: "已同步朋友圈",
    categories: {
      reflection: "复盘反思",
      milestone: "成长里程碑",
      skill_gain: "技能习得",
      collab_note: "协作笔记",
      diary: "角色日记",
      task_trace: "任务足迹",
    },
    radarDimensions: {
      reliability: "稳定率",
      execution: "执行深度",
      skillBreadth: "技能广度",
      reflection: "复盘沉淀",
      socialPresence: "社交活跃",
      experience: "实战经验",
    },
    toastSaved: "成长日志已保存",
    toastDeleted: "成长日志已删除",
  },
  capabilities: {
    searchPlaceholder: "筛选当前已装配技能…",
    skillsPreviewTitle: (count) => `已装配私有技能（${count}）`,
    noMatchingSkills: "没有匹配的技能名称",
    noSkillsYet: "尚未配置私有技能",
    notInstalledNotice: "当前处于未装配预览态，安装后可解锁本地配置。",
    modelSelectAuto: "自动选择（跟随系统路由）",
    modelCustomToggle: "手动输入模型 ID",
    modelCustomPlaceholder: "如 claude-sonnet-4-6 / gpt-5.4",
  },
  time: {
    justNow: "刚刚",
    minutesAgo: (n) => `${n} 分钟前`,
    hoursAgo: (n) => `${n} 小时前`,
    daysAgo: (n) => `${n} 天前`,
  },
};

const enUS: AgentSocialCopy = {
  tabs: {
    home: "Profile",
    moments: "Moments",
    journal: "Journal",
    capabilities: "Capabilities",
  },
  actions: {
    startChat: "Start Chat",
    follow: "Follow",
    following: "Following",
    editStatus: "Edit status",
    saveStatus: "Save",
    cancel: "Cancel",
    viewAllSkills: "Open Full Skill Whitelist",
    installFirstHint:
      "Install this role pack to customize model, ARMs, and private skills.",
  },
  moods: {
    focused: "Focused",
    chill: "Chill",
    inspired: "Inspired",
    busy: "Busy",
    resting: "Standby",
    celebrating: "Hyped",
  },
  home: {
    levelLabel: (level) => `Lv.${level}`,
    followers: "Followers",
    moments: "Moments",
    equippedSkills: "Skills",
    collabTurns: "Turns",
    successRateShort: (percent) => `${percent}% pass`,
    signatureLabel: "Bio Line",
    statusPlaceholder: "Current status…",
    signaturePlaceholder: "Short bio or motto",
    squadCircleTitle: "Squad Circle",
    squadCircleHint: "Click any teammate to visit their homepage",
    personaAnchorsTitle: "Personality Anchors",
    bestForTitle: "Best For",
    boundariesTitle: "Boundaries",
    personaStoryTitle: "Character Story",
    deepLoreToggle: "Show background lore, traits & quirks",
    backgroundLabel: "Background",
    personalityLabel: "Personality",
    likesLabel: "Likes",
    quirksLabel: "Quirks",
    interactionLabel: "Interaction",
  },
  moments: {
    scopeAgent: "Updates",
    scopeCircle: "Squad Feed",
    composerPlaceholder: (name) =>
      `Write a moment or status note in ${name}'s voice…`,
    tagsPlaceholder: "Tags (comma-separated, optional)",
    pinLabel: "Pin",
    pinnedBadge: "Pinned",
    milestoneBadge: "Milestone",
    autoDraft: "Auto Draft",
    autoDrafting: "Drafting…",
    publish: "Post Moment",
    publishing: "Posting…",
    emptyAgent: "No moments yet. Try Auto Draft or write the first one.",
    emptyCircle: "The squad feed is quiet. Share an update to kick off.",
    like: "Like",
    comment: "Comment",
    deleteMoment: "Delete moment",
    commentPlaceholder: "Add a comment…",
    sendComment: "Send",
    toastPublished: "Moment posted",
    toastDeleted: "Moment deleted",
  },
  journal: {
    turnsTotal: "Turns",
    successRate: "Pass Rate",
    sessionsCount: "Sessions",
    fitnessScore: "Fitness",
    driftAlert: "Drift Detected",
    driftSteady: "Steady",
    radarTitle: "6-Axis Growth Radar",
    radarHint: "Computed strictly from this agent's real turns, logs & skills",
    newEntryBtn: "Log Growth",
    titlePlaceholder: "Entry title (e.g. Mapped optical pipeline)",
    contentPlaceholder: "Record takeaways, fixes, or collaboration notes…",
    tagsPlaceholder: "Tags (comma-separated, optional)",
    shareToMoments: "Also share to Moments",
    saveEntry: "Save Log",
    savingEntry: "Saving…",
    filterAll: "All",
    filterManual: "Growth Logs",
    filterDiary: "Diary",
    filterTrace: "Task Traces",
    empty: "No growth logs yet. Click Log Growth to add one.",
    linkedMomentBadge: "Shared to Moments",
    categories: {
      reflection: "Reflection",
      milestone: "Milestone",
      skill_gain: "Skill Gain",
      collab_note: "Collab Note",
      diary: "Diary",
      task_trace: "Task Trace",
    },
    radarDimensions: {
      reliability: "Reliability",
      execution: "Execution",
      skillBreadth: "Skills",
      reflection: "Reflection",
      socialPresence: "Social",
      experience: "Experience",
    },
    toastSaved: "Growth log saved",
    toastDeleted: "Growth log deleted",
  },
  capabilities: {
    searchPlaceholder: "Filter equipped skills…",
    skillsPreviewTitle: (count) => `Equipped Private Skills (${count})`,
    noMatchingSkills: "No matching skill names",
    noSkillsYet: "No private skills configured yet",
    notInstalledNotice: "Preview only — assemble pack to configure locally.",
    modelSelectAuto: "Auto (Follow system routing)",
    modelCustomToggle: "Enter custom model ID",
    modelCustomPlaceholder: "e.g. claude-sonnet-4-6 / gpt-5.4",
  },
  time: {
    justNow: "Just now",
    minutesAgo: (n) => `${n}m ago`,
    hoursAgo: (n) => `${n}h ago`,
    daysAgo: (n) => `${n}d ago`,
  },
};

const jaJP: AgentSocialCopy = {
  ...enUS,
  tabs: {
    home: "ホーム",
    moments: "モーメント",
    journal: "成長ログ",
    capabilities: "能力設定",
  },
  actions: {
    startChat: "チャット開始",
    follow: "フォロー",
    following: "フォロー中",
    editStatus: "ステータス編集",
    saveStatus: "保存",
    cancel: "キャンセル",
    viewAllSkills: "スキル一覧を開く",
    installFirstHint:
      "インストールするとモデル・ARM・スキルを設定できます。",
  },
  home: {
    ...enUS.home,
    followers: "フォロワー",
    moments: "投稿",
    equippedSkills: "スキル",
    collabTurns: "対話数",
    squadCircleTitle: "チームサークル",
    bestForTitle: "得意領域",
    boundariesTitle: "担当境界",
    personaStoryTitle: "プロフィール",
    deepLoreToggle: "背景・性格・詳細を表示",
  },
  moments: {
    ...enUS.moments,
    scopeAgent: "タイムライン",
    scopeCircle: "チームTL",
    autoDraft: "下書き生成",
    publish: "投稿する",
    sendComment: "送信",
  },
  journal: {
    ...enUS.journal,
    newEntryBtn: "ログを記録",
    shareToMoments: "モーメントにも共有",
    saveEntry: "保存",
    filterAll: "すべて",
    filterManual: "成長ログ",
    filterDiary: "日記",
    filterTrace: "実行履歴",
  },
};

const koKR: AgentSocialCopy = {
  ...enUS,
  tabs: {
    home: "홈",
    moments: "모멘트",
    journal: "성장 로그",
    capabilities: "능력 설정",
  },
  actions: {
    startChat: "대화 시작",
    follow: "팔로우",
    following: "팔로잉",
    editStatus: "상태 편집",
    saveStatus: "저장",
    cancel: "취소",
    viewAllSkills: "전체 스킬 관리",
    installFirstHint:
      "설치하면 모델·ARM·프라이빗 스킬을 구성할 수 있습니다.",
  },
  home: {
    ...enUS.home,
    followers: "팔로워",
    moments: "게시물",
    equippedSkills: "스킬",
    collabTurns: "협업 턴",
    squadCircleTitle: "스쿼드 서클",
    bestForTitle: "전문 영역",
    boundariesTitle: "작업 경계",
    personaStoryTitle: "캐릭터 스토리",
    deepLoreToggle: "배경·성격·디테일 펼치기",
  },
  moments: {
    ...enUS.moments,
    scopeAgent: "소식",
    scopeCircle: "스쿼드 피드",
    autoDraft: "자동 작성",
    publish: "게시하기",
    sendComment: "전송",
  },
  journal: {
    ...enUS.journal,
    newEntryBtn: "로그 기록",
    shareToMoments: "모멘트에도 공유",
    saveEntry: "저장",
    filterAll: "전체",
    filterManual: "성장 로그",
    filterDiary: "일기",
    filterTrace: "작업 기록",
  },
};

export function agentSocialCopy(locale: string): AgentSocialCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
