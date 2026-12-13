/**
 * Copy for 广场 (the Square): the shared feed and market the phone shows under
 * 广场 · 灵感 / 市场. Wording follows the phone (echo-mobile values-* strings)
 * so both devices feel consistent while giving desktop users AI workflows.
 */

export type SquareTopicKey =
  | "recommend"
  | "automation"
  | "efficiency"
  | "life"
  | "learning"
  | "device";

export type SquareContentKindFilter = "all" | "mini-app" | "post" | "saved";
export type SquareMarketKindKey = "skill" | "plugin" | "app";
export type SquareMarketSortKey = "downloads" | "latest" | "trending";

export interface SquareCopy {
  appName: string;
  sections: { inspiration: string; market: string };
  tabs: { latest: string; hot: string };
  sortGroupLabel: string;
  topics: Record<SquareTopicKey, string>;
  kinds: Record<SquareContentKindFilter, string>;
  kindFilterLabel: string;
  heading: (topic: string | null, hot: boolean) => string;
  searchPlaceholder: string;
  searchLabel: string;
  clearSearch: string;
  searchResults: (query: string) => string;
  searchEmpty: (query: string) => string;
  refresh: string;
  loading: string;
  loadMore: string;
  retry: string;
  offlineTitle: string;
  offlineDesc: string;
  staleNotice: string;
  feedEmpty: string;
  savedEmpty: string;
  kindFilteredEmpty: string;
  untitled: string;
  miniApp: string;
  tutorial: string;
  free: string;
  credits: (count: number) => string;
  likes: (count: number) => string;
  comments: (count: number) => string;
  openAuthor: (name: string) => string;
  save: string;
  saved: string;
  saveLabel: (title: string) => string;
  unsaveLabel: (title: string) => string;
  crossSearch: {
    marketMatches: (count: number) => string;
    viewInMarket: string;
  };
  drafts: {
    title: (count: number) => string;
    note: string;
    remove: string;
    removeLabel: (title: string) => string;
  };
  detail: {
    title: string;
    close: string;
    image: (index: number, total: number) => string;
    forkedFrom: string;
    stats: {
      likes: string;
      favorites: string;
      comments: string;
      views: string;
    };
    accountNote: string;
    appTitle: string;
    appFree: string;
    appPrice: (credits: number) => string;
    appSubscription: (credits: number) => string;
    appPhoneNote: string;
    aiForkApp: string;
    aiUseTutorial: string;
    aiForkPrompt: (title: string, content: string) => string;
    aiTutorialPrompt: (title: string, content: string) => string;
    saveLocal: string;
    savedLocal: string;
    copyContent: string;
    copied: string;
    commentsTitle: (count: number) => string;
    noComments: string;
    commentsFailed: string;
  };
  profile: {
    back: string;
    works: (count: number) => string;
    following: (count: number) => string;
    followers: (count: number) => string;
    noPosts: string;
    loadFailed: string;
    notFound: string;
  };
  market: {
    kinds: Record<SquareMarketKindKey, string>;
    sorts: Record<SquareMarketSortKey, string>;
    all: string;
    filterPlaceholder: string;
    empty: string;
    loadFailed: string;
    loadFailedDesc: string;
    downloads: (count: number) => string;
    phoneAppsNote: string;
    installed: string;
    install: (kind: string) => string;
    installing: string;
    installSuccess: (name: string) => string;
    installFailed: (reason: string) => string;
    aiBuildApp: string;
    aiBuildAppPrompt: (name: string, desc: string) => string;
    aiEvaluateItem: string;
    aiEvaluatePrompt: (kind: string, name: string, desc: string) => string;
    categoryLabels: Record<string, string>;
    details: {
      type: string;
      category: string;
      version: string;
      author: string;
      platforms: string;
      downloads: string;
    };
    platformNames: Record<string, string>;
    openInHub: (kind: string) => string;
    phoneInstallNote: string;
  };
}

const zhCN: SquareCopy = {
  appName: "广场",
  sections: { inspiration: "灵感", market: "市场" },
  tabs: { latest: "最新", hot: "热门" },
  sortGroupLabel: "排序方式",
  topics: {
    recommend: "全部",
    automation: "自动化",
    efficiency: "效率",
    life: "生活",
    learning: "学习",
    device: "设备",
  },
  kinds: {
    all: "全部类型",
    "mini-app": "小程序",
    post: "教程",
    saved: "已收藏",
  },
  kindFilterLabel: "内容筛选",
  heading: (topic, hot) =>
    hot
      ? topic
        ? `热门 · ${topic}`
        : "热门内容"
      : topic
        ? `${topic} 灵感`
        : "正在流行",
  searchPlaceholder: "搜索玩法、教程或插件",
  searchLabel: "搜索广场",
  clearSearch: "清空搜索",
  searchResults: (query) => `搜索：${query}`,
  searchEmpty: (query) => `没有找到和「${query}」相关的灵感内容。`,
  refresh: "刷新",
  loading: "加载中…",
  loadMore: "加载更多",
  retry: "重试",
  offlineTitle: "暂时连不上广场",
  offlineDesc: "请检查网络后重试。连上后会显示大家分享的玩法。",
  staleNotice: "暂时连不上广场，下面是上次同步的内容。",
  feedEmpty: "这里还没有内容。",
  savedEmpty: "还没有本地收藏的灵感，点击卡片右下角书签即可保存。",
  kindFilteredEmpty: "当前筛选下暂无内容，试试切换到其他类型。",
  untitled: "未命名",
  miniApp: "小程序",
  tutorial: "教程",
  free: "免费复刻",
  credits: (count) => `${count} 积分`,
  likes: (count) => `${count} 个赞`,
  comments: (count) => `${count} 条评论`,
  openAuthor: (name) => `查看 ${name} 的主页`,
  save: "收藏",
  saved: "已收藏",
  saveLabel: (title) => `收藏「${title}」到本地`,
  unsaveLabel: (title) => `取消收藏「${title}」`,
  crossSearch: {
    marketMatches: (count) => `市场同步匹配（${count}）`,
    viewInMarket: "去市场查看全部",
  },
  drafts: {
    title: (count) => `本机草稿 ${count}`,
    note: "这些内容只保存在这台设备上，没有发布到广场。",
    remove: "删除",
    removeLabel: (title) => `删除草稿「${title}」`,
  },
  detail: {
    title: "帖子详情",
    close: "关闭",
    image: (index, total) => `第 ${index} 张，共 ${total} 张`,
    forkedFrom: "复刻自另一篇帖子",
    stats: {
      likes: "点赞",
      favorites: "收藏",
      comments: "评论",
      views: "浏览",
    },
    accountNote: "广场账号的公开点赞、同步收藏和发表评论需在手机端登录后使用；桌面端可随时本地收藏或交给 AI 助手复刻。",
    appTitle: "小程序能力",
    appFree: "免费复刻",
    appPrice: (credits) => `手机端复刻需 ${credits} 积分`,
    appSubscription: (credits) => `订阅 ${credits} 积分 / 月`,
    appPhoneNote: "手机端复刻可在 ECHO App 内直接运行；在桌面端可由 AI 助手为你定制生成个人应用。",
    aiForkApp: "让 AI 复刻为桌面应用",
    aiUseTutorial: "交给 AI 助手拆解实战",
    aiForkPrompt: (title, content) =>
      `请参考广场小程序「${title}」的设计说明，为我规划并生成一个适合桌面工作台使用的个人应用版本（保留核心交互，补充桌面端便利体验）。\n\n原始简介：\n${content.slice(0, 600)}`,
    aiTutorialPrompt: (title, content) =>
      `请帮我拆解广场教程「${title}」，列出我在当前工作台可直接落地的步骤与所需技能/配置。\n\n教程正文：\n${content.slice(0, 800)}`,
    saveLocal: "收藏到本地",
    savedLocal: "已收藏到本地",
    copyContent: "复制全文",
    copied: "已复制",
    commentsTitle: (count) => `评论 ${count}`,
    noComments: "还没有评论。",
    commentsFailed: "评论加载失败。",
  },
  profile: {
    back: "返回广场",
    works: (count) => `作品 ${count}`,
    following: (count) => `关注 ${count}`,
    followers: (count) => `粉丝 ${count}`,
    noPosts: "还没有发布作品。",
    loadFailed: "加载用户信息失败",
    notFound: "这个用户不存在或已注销。",
  },
  market: {
    kinds: { skill: "技能", plugin: "插件", app: "应用" },
    sorts: { downloads: "排行", latest: "最新", trending: "趋势" },
    all: "全部",
    filterPlaceholder: "筛选名称或说明",
    empty: "这个分类下还没有内容，晚点再来看看。",
    loadFailed: "列表加载失败",
    loadFailedDesc: "请检查网络连接后重试。",
    downloads: (count) => `${count} 次下载`,
    phoneAppsNote: "这些是手机应用；可用 AI 助手在桌面端复刻相似能力。",
    installed: "已安装",
    install: (kind) => `一键安装${kind}`,
    installing: "正在安装…",
    installSuccess: (name) => `已安装「${name}」，可在 HUB 中管理和启用。`,
    installFailed: (reason) => `安装未完成：${reason}`,
    aiBuildApp: "让 AI 复刻桌面版",
    aiBuildAppPrompt: (name, desc) =>
      `请参考广场市场里的手机应用「${name}」（${desc.slice(0, 400)}），评估并帮我在桌面工作台生成对应的个人应用或快捷工作流。`,
    aiEvaluateItem: "让 AI 助手评估用法",
    aiEvaluatePrompt: (kind, name, desc) =>
      `请分析广场市场里的${kind}「${name}」适合什么场景、与我的工作台是否互补，并给出启用建议。\n\n说明：\n${desc.slice(0, 500)}`,
    categoryLabels: {
      "business & operations": "商业与运营",
      "developer tools": "开发工具",
      productivity: "效率办公",
      "design & creative": "设计与创意",
      creativity: "创意设计",
      creative: "创意设计",
      "data & analytics": "数据分析",
      analytics: "数据分析",
      "research & learning": "研究与学习",
      "education & research": "教育与研究",
      engineering: "工程技术",
      science: "科学研究",
      communication: "沟通协作",
      finance: "财务金融",
      automation: "自动化",
      lifestyle: "生活方式",
      "media & content": "媒体与内容",
      "security & ops": "安全与运维",
      security: "安全合规",
      utilities: "实用工具",
      writing: "写作创作",
      education: "教育学习",
      marketing: "市场营销",
      sales: "销售增长",
      legal: "法务合规",
      hr: "人力资源",
      support: "客户支持",
      health: "健康生活",
      efficiency: "效率工具",
      life: "生活日常",
      learning: "学习成长",
      tools: "实用工具",
    },
    details: {
      type: "类型",
      category: "分类",
      version: "版本",
      author: "作者",
      platforms: "平台",
      downloads: "下载量",
    },
    platformNames: { mobile: "手机", desktop: "桌面" },
    openInHub: (kind) => `在 HUB 中查看${kind}`,
    phoneInstallNote: "这是手机应用，可在手机上的「广场 · 市场」里安装，或点击下方让 AI 在桌面端复刻。",
  },
};

const enUS: SquareCopy = {
  appName: "Square",
  sections: { inspiration: "Inspiration", market: "Market" },
  tabs: { latest: "Latest", hot: "Hot" },
  sortGroupLabel: "Sort order",
  topics: {
    recommend: "All",
    automation: "Automation",
    efficiency: "Efficiency",
    life: "Lifestyle",
    learning: "Learning",
    device: "Device",
  },
  kinds: {
    all: "All",
    "mini-app": "Mini apps",
    post: "Tutorials",
    saved: "Saved",
  },
  kindFilterLabel: "Content filter",
  heading: (topic, hot) =>
    hot
      ? topic
        ? `Hot · ${topic}`
        : "Hot posts"
      : topic
        ? `${topic} inspiration`
        : "Trending now",
  searchPlaceholder: "Search ideas, tutorials, skills, plugins, or apps",
  searchLabel: "Search the Square",
  clearSearch: "Clear search",
  searchResults: (query) => `Search: ${query}`,
  searchEmpty: (query) => `Nothing in Inspiration matches “${query}”.`,
  refresh: "Refresh",
  loading: "Loading…",
  loadMore: "Load more",
  retry: "Retry",
  offlineTitle: "Can't reach the Square",
  offlineDesc:
    "Check your network and try again. Ideas people share show up here once you're connected.",
  staleNotice: "Can't reach the Square. Showing what was last synced.",
  feedEmpty: "Nothing here yet.",
  savedEmpty: "No saved items yet. Click the bookmark button on any card to keep it locally.",
  kindFilteredEmpty: "No items match this filter.",
  untitled: "Untitled",
  miniApp: "Mini app",
  tutorial: "Tutorial",
  free: "Free to fork",
  credits: (count) => `${count} credits`,
  likes: (count) => `${count} likes`,
  comments: (count) => `${count} comments`,
  openAuthor: (name) => `Open ${name}'s profile`,
  save: "Save",
  saved: "Saved",
  saveLabel: (title) => `Save “${title}” locally`,
  unsaveLabel: (title) => `Remove “${title}” from saved`,
  crossSearch: {
    marketMatches: (count) => `Market matches (${count})`,
    viewInMarket: "View all in Market",
  },
  drafts: {
    title: (count) => `Drafts on this device ${count}`,
    note: "These are saved on this device only. They were never published to the Square.",
    remove: "Delete",
    removeLabel: (title) => `Delete draft “${title}”`,
  },
  detail: {
    title: "Post detail",
    close: "Close",
    image: (index, total) => `Image ${index} of ${total}`,
    forkedFrom: "Forked from another post",
    stats: {
      likes: "Likes",
      favorites: "Saves",
      comments: "Comments",
      views: "Views",
    },
    accountNote:
      "Liking, cloud saving, commenting and following require signing in on your phone; on desktop you can bookmark locally or ask AI Copilot to replicate.",
    appTitle: "Mini app",
    appFree: "Free to fork",
    appPrice: (credits) => `Fork on phone for ${credits} credits`,
    appSubscription: (credits) => `Subscribe for ${credits} credits / month`,
    appPhoneNote: "Fork on your phone in ECHO, or ask AI Copilot to build a desktop personal app.",
    aiForkApp: "Build on desktop with AI",
    aiUseTutorial: "Apply with AI Copilot",
    aiForkPrompt: (title, content) =>
      `Design and create a desktop personal-app adaptation of the Square mini app "${title}".\n\nOriginal description:\n${content.slice(0, 600)}`,
    aiTutorialPrompt: (title, content) =>
      `Break down the Square tutorial "${title}" into actionable steps for my current workspace.\n\nContent:\n${content.slice(0, 800)}`,
    saveLocal: "Save locally",
    savedLocal: "Saved locally",
    copyContent: "Copy text",
    copied: "Copied",
    commentsTitle: (count) => `Comments ${count}`,
    noComments: "No comments yet.",
    commentsFailed: "Couldn't load comments.",
  },
  profile: {
    back: "Back to the Square",
    works: (count) => `Works ${count}`,
    following: (count) => `Following ${count}`,
    followers: (count) => `Followers ${count}`,
    noPosts: "No works published yet.",
    loadFailed: "Couldn't load this profile",
    notFound: "This user doesn't exist or has left.",
  },
  market: {
    kinds: { skill: "Skill", plugin: "Plugin", app: "App" },
    sorts: { downloads: "Ranking", latest: "Latest", trending: "Trending" },
    all: "All",
    filterPlaceholder: "Filter by name or description",
    empty: "Nothing in this category yet, check back later.",
    loadFailed: "Couldn't load this list",
    loadFailedDesc: "Check your network connection and try again.",
    downloads: (count) => `${count} downloads`,
    phoneAppsNote:
      "These are phone apps. Install on your phone or ask AI to recreate a desktop version.",
    installed: "Installed",
    install: (kind) => `Install ${kind.toLowerCase()}`,
    installing: "Installing…",
    installSuccess: (name) => `Installed “${name}”.`,
    installFailed: (reason) => `Install failed: ${reason}`,
    aiBuildApp: "Recreate desktop version with AI",
    aiBuildAppPrompt: (name, desc) =>
      `Reference the Square Market app "${name}" (${desc.slice(0, 400)}) and help me build a desktop version.`,
    aiEvaluateItem: "Ask AI how to use",
    aiEvaluatePrompt: (kind, name, desc) =>
      `Evaluate this ${kind.toLowerCase()} "${name}" for my workflow and how I should configure it.\n\nDescription:\n${desc.slice(0, 500)}`,
    categoryLabels: {},
    details: {
      type: "Type",
      category: "Category",
      version: "Version",
      author: "Author",
      platforms: "Platforms",
      downloads: "Downloads",
    },
    platformNames: { mobile: "Phone", desktop: "Desktop" },
    openInHub: (kind) => `Find ${kind.toLowerCase()}s in HUB`,
    phoneInstallNote:
      "This is a phone app. Install it from Square · Market on your phone or ask AI below to adapt it for desktop.",
  },
};

const jaJP: SquareCopy = {
  appName: "広場",
  sections: { inspiration: "インスピレーション", market: "マーケット" },
  tabs: { latest: "最新", hot: "人気" },
  sortGroupLabel: "並び替え",
  topics: {
    recommend: "すべて",
    automation: "自動化",
    efficiency: "効率",
    life: "ライフスタイル",
    learning: "学習",
    device: "デバイス",
  },
  kinds: {
    all: "すべて",
    "mini-app": "ミニアプリ",
    post: "チュートリアル",
    saved: "保存済み",
  },
  kindFilterLabel: "コンテンツ絞り込み",
  heading: (topic, hot) =>
    hot
      ? topic
        ? `人気 · ${topic}`
        : "人気の投稿"
      : topic
        ? `${topic} インスピレーション`
        : "流行中",
  searchPlaceholder: "遊び方・チュートリアル・スキル・プラグインを検索",
  searchLabel: "広場を検索",
  clearSearch: "検索をクリア",
  searchResults: (query) => `検索：${query}`,
  searchEmpty: (query) => `「${query}」に一致する内容はありません。`,
  refresh: "更新",
  loading: "読み込み中…",
  loadMore: "さらに読み込む",
  retry: "再試行",
  offlineTitle: "広場に接続できません",
  offlineDesc:
    "ネットワークを確認して、もう一度お試しください。接続すると、みんなが共有したアイデアがここに表示されます。",
  staleNotice: "広場に接続できません。前回同期した内容を表示しています。",
  feedEmpty: "まだ何もありません。",
  savedEmpty: "保存した項目はまだありません。カードのブックマークからローカル保存できます。",
  kindFilteredEmpty: "条件に一致する項目がありません。",
  untitled: "無題",
  miniApp: "ミニアプリ",
  tutorial: "チュートリアル",
  free: "無料でフォーク",
  credits: (count) => `${count} クレジット`,
  likes: (count) => `いいね ${count}`,
  comments: (count) => `コメント ${count}`,
  openAuthor: (name) => `${name} のページを開く`,
  save: "保存",
  saved: "保存済み",
  saveLabel: (title) => `「${title}」をローカル保存`,
  unsaveLabel: (title) => `「${title}」の保存を解除`,
  crossSearch: {
    marketMatches: (count) => `マーケットの一致 (${count})`,
    viewInMarket: "マーケットですべて見る",
  },
  drafts: {
    title: (count) => `この端末の下書き ${count}`,
    note: "この端末にだけ保存されています。広場には公開されていません。",
    remove: "削除",
    removeLabel: (title) => `下書き「${title}」を削除`,
  },
  detail: {
    title: "投稿の詳細",
    close: "閉じる",
    image: (index, total) => `${total} 枚中 ${index} 枚目`,
    forkedFrom: "別の投稿からフォーク",
    stats: {
      likes: "いいね",
      favorites: "保存",
      comments: "コメント",
      views: "閲覧",
    },
    accountNote:
      "いいね・クラウド保存・コメント・フォローはスマートフォンでのサインインが必要です。デスクトップではローカル保存や AI 複製が使えます。",
    appTitle: "ミニアプリ",
    appFree: "無料でフォーク",
    appPrice: (credits) => `フォークに ${credits} クレジット`,
    appSubscription: (credits) => `月額 ${credits} クレジットで購読`,
    appPhoneNote: "フォークと試用はスマートフォンの ECHO で行います。デスクトップでは AI アシスタントで再現できます。",
    aiForkApp: "AI でデスクトップ版を作成",
    aiUseTutorial: "AI に手順を整理してもらう",
    aiForkPrompt: (title, content) =>
      `広場のミニアプリ「${title}」を参考に、デスクトップで使える個人アプリ構成を提案・作成してください。\n\n元の説明：\n${content.slice(0, 600)}`,
    aiTutorialPrompt: (title, content) =>
      `広場のチュートリアル「${title}」を現在のワークスペースで実践できるように手順を整理してください。\n\n本文：\n${content.slice(0, 800)}`,
    saveLocal: "ローカル保存",
    savedLocal: "保存済み",
    copyContent: "全文コピー",
    copied: "コピーしました",
    commentsTitle: (count) => `コメント ${count}`,
    noComments: "まだコメントがありません。",
    commentsFailed: "コメントを読み込めませんでした。",
  },
  profile: {
    back: "広場に戻る",
    works: (count) => `作品 ${count}`,
    following: (count) => `フォロー中 ${count}`,
    followers: (count) => `フォロワー ${count}`,
    noPosts: "まだ作品がありません。",
    loadFailed: "ユーザー情報を読み込めませんでした",
    notFound: "このユーザーは存在しないか、退会しています。",
  },
  market: {
    kinds: { skill: "スキル", plugin: "プラグイン", app: "アプリ" },
    sorts: { downloads: "ランキング", latest: "最新", trending: "トレンド" },
    all: "すべて",
    filterPlaceholder: "名前や説明で絞り込む",
    empty: "このカテゴリーにはまだ何もありません。",
    loadFailed: "一覧を読み込めませんでした",
    loadFailedDesc: "ネットワーク接続を確認して、もう一度お試しください。",
    downloads: (count) => `${count} ダウンロード`,
    phoneAppsNote:
      "スマートフォン用のアプリです。AI でデスクトップ向けに再現することもできます。",
    installed: "インストール済み",
    install: (kind) => `${kind}をインストール`,
    installing: "インストール中…",
    installSuccess: (name) => `「${name}」をインストールしました。`,
    installFailed: (reason) => `インストール失敗：${reason}`,
    aiBuildApp: "AI でデスクトップ版を作成",
    aiBuildAppPrompt: (name, desc) =>
      `マーケットのアプリ「${name}」（${desc.slice(0, 400)}）を参考に、デスクトップ版を作成してください。`,
    aiEvaluateItem: "AI に活用法を相談",
    aiEvaluatePrompt: (kind, name, desc) =>
      `${kind}「${name}」の活用シーンと設定方法を教えてください。\n\n説明：\n${desc.slice(0, 500)}`,
    categoryLabels: {
      "business & operations": "ビジネス・運用",
      "developer tools": "開発ツール",
      productivity: "生産性向上",
      "design & creative": "デザイン・クリエイティブ",
      creativity: "クリエイティブ",
      creative: "クリエイティブ",
      "data & analytics": "データ分析",
      analytics: "データ分析",
      "research & learning": "研究・学習",
      "education & research": "教育・研究",
      engineering: "エンジニアリング",
      science: "サイエンス",
      communication: "コミュニケーション",
      finance: "ファイナンス",
      automation: "自動化",
      lifestyle: "ライフスタイル",
      "media & content": "メディア・コンテンツ",
      "security & ops": "セキュリティ・運用",
      security: "セキュリティ",
      utilities: "ユーティリティ",
      writing: "ライティング",
      education: "教育・学習",
      marketing: "マーケティング",
      sales: "営業・グロース",
      legal: "法務・コンプライアンス",
      hr: "人事",
      support: "サポート",
      health: "ヘルスケア",
      efficiency: "効率化",
      life: "生活",
      learning: "学習",
      tools: "ツール",
    },
    details: {
      type: "種類",
      category: "カテゴリー",
      version: "バージョン",
      author: "作成者",
      platforms: "プラットフォーム",
      downloads: "ダウンロード数",
    },
    platformNames: { mobile: "スマートフォン", desktop: "デスクトップ" },
    openInHub: (kind) => `HUB で${kind}を探す`,
    phoneInstallNote:
      "スマートフォン用のアプリです。スマートフォンの「広場 · マーケット」からインストールするか、下のボタンから AI でデスクトップ版を作成できます。",
  },
};

const koKR: SquareCopy = {
  appName: "광장",
  sections: { inspiration: "영감", market: "마켓" },
  tabs: { latest: "최신", hot: "인기" },
  sortGroupLabel: "정렬 기준",
  topics: {
    recommend: "전체",
    automation: "자동화",
    efficiency: "효율",
    life: "라이프스타일",
    learning: "학습",
    device: "기기",
  },
  kinds: {
    all: "전체",
    "mini-app": "미니 앱",
    post: "튜토리얼",
    saved: "저장됨",
  },
  kindFilterLabel: "콘텐츠 필터",
  heading: (topic, hot) =>
    hot
      ? topic
        ? `인기 · ${topic}`
        : "인기 게시물"
      : topic
        ? `${topic} 영감`
        : "현재 트렌드",
  searchPlaceholder: "아이디어, 튜토리얼, 스킬, 플러그인 검색",
  searchLabel: "광장 검색",
  clearSearch: "검색 지우기",
  searchResults: (query) => `검색: ${query}`,
  searchEmpty: (query) => `“${query}”와 일치하는 내용이 없습니다.`,
  refresh: "새로고침",
  loading: "로드 중…",
  loadMore: "더 보기",
  retry: "다시 시도",
  offlineTitle: "광장에 연결할 수 없습니다",
  offlineDesc:
    "네트워크를 확인한 뒤 다시 시도하세요. 연결되면 사람들이 공유한 아이디어가 여기에 표시됩니다.",
  staleNotice:
    "광장에 연결할 수 없습니다. 마지막으로 동기화한 내용을 표시합니다.",
  feedEmpty: "아직 내용이 없습니다.",
  savedEmpty: "아직 저장한 항목이 없습니다. 카드의 북마크 버튼을 눌러 로컬에 저장하세요.",
  kindFilteredEmpty: "선택한 필터에 해당하는 항목이 없습니다.",
  untitled: "제목 없음",
  miniApp: "미니 앱",
  tutorial: "튜토리얼",
  free: "무료 포크",
  credits: (count) => `${count} 크레딧`,
  likes: (count) => `좋아요 ${count}`,
  comments: (count) => `댓글 ${count}`,
  openAuthor: (name) => `${name}의 프로필 열기`,
  save: "저장",
  saved: "저장됨",
  saveLabel: (title) => `“${title}” 로컬 저장`,
  unsaveLabel: (title) => `“${title}” 저장 해제`,
  crossSearch: {
    marketMatches: (count) => `마켓 일치 항목 (${count})`,
    viewInMarket: "마켓에서 모두 보기",
  },
  drafts: {
    title: (count) => `이 기기의 초안 ${count}`,
    note: "이 기기에만 저장되어 있으며 광장에 게시되지 않았습니다.",
    remove: "삭제",
    removeLabel: (title) => `초안 “${title}” 삭제`,
  },
  detail: {
    title: "게시물 상세",
    close: "닫기",
    image: (index, total) => `${total}장 중 ${index}번째`,
    forkedFrom: "다른 게시물에서 포크함",
    stats: {
      likes: "좋아요",
      favorites: "저장",
      comments: "댓글",
      views: "조회",
    },
    accountNote:
      "좋아요, 클라우드 저장, 댓글, 팔로우는 휴대폰 로그인 후 사용할 수 있으며, 데스크톱에서는 로컬 저장이나 AI 복제를 바로 실행할 수 있습니다.",
    appTitle: "미니 앱",
    appFree: "무료 포크",
    appPrice: (credits) => `포크하려면 ${credits} 크레딧`,
    appSubscription: (credits) => `월 ${credits} 크레딧 구독`,
    appPhoneNote: "포크와 체험은 휴대폰의 ECHO에서 진행하며, 데스크톱에서는 AI 도우미로 구현할 수 있습니다.",
    aiForkApp: "AI로 데스크톱 앱 만들기",
    aiUseTutorial: "AI 도우미로 단계 정리하기",
    aiForkPrompt: (title, content) =>
      `광장의 미니 앱 “${title}”을 참고해 데스크톱 워크벤치용 개인 앱을 설계·생성해 주세요.\n\n원본 설명:\n${content.slice(0, 600)}`,
    aiTutorialPrompt: (title, content) =>
      `광장 튜토리얼 “${title}”을 현재 워크벤치에서 바로 적용할 수 있도록 단계별로 정리해 주세요.\n\n본문:\n${content.slice(0, 800)}`,
    saveLocal: "로컬에 저장",
    savedLocal: "로컬에 저장됨",
    copyContent: "본문 복사",
    copied: "복사됨",
    commentsTitle: (count) => `댓글 ${count}`,
    noComments: "아직 댓글이 없습니다.",
    commentsFailed: "댓글을 불러오지 못했습니다.",
  },
  profile: {
    back: "광장으로 돌아가기",
    works: (count) => `작품 ${count}`,
    following: (count) => `팔로잉 ${count}`,
    followers: (count) => `팔로워 ${count}`,
    noPosts: "아직 게시한 작품이 없습니다.",
    loadFailed: "사용자 정보를 불러오지 못했습니다",
    notFound: "존재하지 않거나 탈퇴한 사용자입니다.",
  },
  market: {
    kinds: { skill: "스킬", plugin: "플러그인", app: "앱" },
    sorts: { downloads: "순위", latest: "최신", trending: "트렌딩" },
    all: "전체",
    filterPlaceholder: "이름이나 설명으로 필터",
    empty: "이 카테고리에 아직 아무것도 없습니다. 나중에 다시 확인하세요.",
    loadFailed: "목록을 불러오지 못했습니다",
    loadFailedDesc: "네트워크 연결을 확인한 뒤 다시 시도하세요.",
    downloads: (count) => `다운로드 ${count}회`,
    phoneAppsNote: "휴대폰 앱입니다. AI 도우미를 통해 데스크톱 버전으로 재구성할 수 있습니다.",
    installed: "설치됨",
    install: (kind) => `${kind} 원클릭 설치`,
    installing: "설치 중…",
    installSuccess: (name) => `“${name}” 설치 완료.`,
    installFailed: (reason) => `설치 실패: ${reason}`,
    aiBuildApp: "AI로 데스크톱 버전 만들기",
    aiBuildAppPrompt: (name, desc) =>
      `광장 마켓 앱 “${name}” (${desc.slice(0, 400)})을 참고해 데스크톱용 개인 앱을 만들어 주세요.`,
    aiEvaluateItem: "AI에게 활용법 물어보기",
    aiEvaluatePrompt: (kind, name, desc) =>
      `마켓의 ${kind} “${name}”이 어떤 작업에 적합한지 분석하고 활용 방법을 제안해 주세요.\n\n설명:\n${desc.slice(0, 500)}`,
    categoryLabels: {
      "business & operations": "비즈니스·운영",
      "developer tools": "개발 도구",
      productivity: "생산성",
      "design & creative": "디자인·크리에이티브",
      creativity: "크리에이티브",
      creative: "크리에이티브",
      "data & analytics": "데이터 분석",
      analytics: "데이터 분석",
      "research & learning": "연구·학습",
      "education & research": "교육·연구",
      engineering: "엔지니어링",
      science: "과학",
      communication: "커뮤니케이션",
      finance: "금융·재무",
      automation: "자동화",
      lifestyle: "라이프스타일",
      "media & content": "미디어·콘텐츠",
      "security & ops": "보안·운영",
      security: "보안",
      utilities: "유틸리티",
      writing: "글쓰기",
      education: "교육",
      marketing: "마케팅",
      sales: "영업",
      legal: "법무",
      hr: "인사",
      support: "고객 지원",
      health: "건강",
      efficiency: "효율",
      life: "생활",
      learning: "학습",
      tools: "도구",
    },
    details: {
      type: "유형",
      category: "카테고리",
      version: "버전",
      author: "작성자",
      platforms: "플랫폼",
      downloads: "다운로드",
    },
    platformNames: { mobile: "휴대폰", desktop: "데스크톱" },
    openInHub: (kind) => `HUB에서 ${kind} 찾기`,
    phoneInstallNote:
      "휴대폰 앱입니다. 휴대폰의 「광장 · 마켓」에서 설치하거나 아래 버튼으로 AI에게 데스크톱 버전을 요청하세요.",
  },
};

export function squareCopy(locale: string): SquareCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
