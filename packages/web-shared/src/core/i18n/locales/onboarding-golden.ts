import { normalizeLocale, type Locale } from "../locale";

export const OPEN_ONBOARDING_EVENT = "echo:open-onboarding";

export interface OnboardingGoldenCopy {
  detectedEnginesTitle: (count: number) => string;
  workspaceModeLabel: string;
  personalModeTitle: string;
  personalModeDesc: string;
  teamModeTitle: string;
  teamModeDesc: string;
  pulseSectionTitle: string;
  pulseSectionHint: string;
  pulseSubscribed: string;
  pulsePresets: ReadonlyArray<{ id: string; label: string; query: string }>;
  openGuideAction: string;
  openGuideHint: string;
  reopenGuideButton: string;
  toggleFocusAction: (isFocus: boolean) => string;
}

const ZH_CN: OnboardingGoldenCopy = {
  detectedEnginesTitle: (count) => `已自动探测 ${count} 个就绪本机引擎`,
  workspaceModeLabel: "选择默认工作模式（左侧底栏随时一键切换）",
  personalModeTitle: "个人专注模式",
  personalModeDesc: "精简为小助理、对话与工作台，零干扰专注个人效率",
  teamModeTitle: "团队工作台",
  teamModeDesc: "完整开启组织协同、数字员工池、云盘与全部应用",
  pulseSectionTitle: "订阅 1–2 个 Echo Pulse 每日早报主题（可选）",
  pulseSectionHint: "仅检索你明确点击订阅的主题，绝不扫描私密记忆",
  pulseSubscribed: "已订阅",
  pulsePresets: [
    { id: "ai-agent", label: "AI Agent 进展", query: "AI Agent framework release benchmark" },
    { id: "open-source", label: "开源热榜", query: "GitHub trending developer tools AI" },
    { id: "industry", label: "行业竞品动态", query: "AI desktop assistant productivity launch" },
  ],
  openGuideAction: "新手快速引导",
  openGuideHint: "探测本机引擎、切换个人专注 / 团队工作台，并一键订阅 Echo Pulse 主题。",
  reopenGuideButton: "打开快速引导",
  toggleFocusAction: (isFocus) =>
    isFocus
      ? "切换到团队工作台（展开组织与全部应用）"
      : "切换到个人专注模式（精简左侧栏）",
};

const EN_US: OnboardingGoldenCopy = {
  detectedEnginesTitle: (count) => `${count} local engine${count === 1 ? "" : "s"} detected & ready`,
  workspaceModeLabel: "Choose your workspace layout (toggle anytime from the rail)",
  personalModeTitle: "Personal Focus",
  personalModeDesc: "Calm sidebar focused on Assistant, Chat, and Workbench",
  teamModeTitle: "Team Workbench",
  teamModeDesc: "Full suite with Organizations, HUB, Drive, and custom dock",
  pulseSectionTitle: "Subscribe to Echo Pulse morning briefings (optional)",
  pulseSectionHint: "Searches only topics you explicitly pick—never private memory",
  pulseSubscribed: "Subscribed",
  pulsePresets: [
    { id: "ai-agent", label: "AI Agent Releases", query: "AI Agent framework release benchmark" },
    { id: "open-source", label: "Open Source Radar", query: "GitHub trending developer tools AI" },
    { id: "industry", label: "Product Launches", query: "AI desktop assistant productivity launch" },
  ],
  openGuideAction: "Quick start guide",
  openGuideHint: "Inspect detected local engines, pick Personal Focus vs. Team Workbench, and subscribe Echo Pulse topics.",
  reopenGuideButton: "Open quick start",
  toggleFocusAction: (isFocus) =>
    isFocus
      ? "Switch to Team Workbench (expand Organizations & apps)"
      : "Switch to Personal Focus mode (calm minimal rail)",
};

const JA_JP: OnboardingGoldenCopy = {
  detectedEnginesTitle: (count) => `利用可能なローカルエンジンを ${count} 件検出`,
  workspaceModeLabel: "ワークスペース表示を選択（左バーからいつでも切替可）",
  personalModeTitle: "個人フォーカス",
  personalModeDesc: "アシスタント・チャット・作業台に絞った静かな構成",
  teamModeTitle: "チームワークベンチ",
  teamModeDesc: "組織連携、デジタル社員、クラウドドライブをすべて表示",
  pulseSectionTitle: "Echo Pulse の朝ブリーフィングを購読（任意）",
  pulseSectionHint: "選んだトピックのみを検索し、個人メモリは送信しません",
  pulseSubscribed: "購読済み",
  pulsePresets: [
    { id: "ai-agent", label: "AI エージェント最新動向", query: "AI Agent framework release benchmark" },
    { id: "open-source", label: "オープンソース注目", query: "GitHub trending developer tools AI" },
    { id: "industry", label: "競合・新製品ニュース", query: "AI desktop assistant productivity launch" },
  ],
  openGuideAction: "クイックスタートガイド",
  openGuideHint: "検出済みローカルエンジンの確認、個人/チーム表示切替、Echo Pulse トピック購読を行います。",
  reopenGuideButton: "ガイドを開く",
  toggleFocusAction: (isFocus) =>
    isFocus
      ? "チームワークベンチに切替（組織と全アプリを表示）"
      : "個人フォーカスモードに切替（左バーを簡潔化）",
};

const KO_KR: OnboardingGoldenCopy = {
  detectedEnginesTitle: (count) => `준비된 로컬 엔진 ${count}개 자동 감지됨`,
  workspaceModeLabel: "기본 워크스페이스 모드 선택 (왼쪽 레일에서 언제든 전환)",
  personalModeTitle: "개인 집중 모드",
  personalModeDesc: "어시스턴트·대화·작업대 중심으로 방해 없이 집중",
  teamModeTitle: "팀 워크벤치",
  teamModeDesc: "조직 협업, 디지털 직원, 클라우드 드라이브 전체 표시",
  pulseSectionTitle: "Echo Pulse 아침 브리핑 주제 구독 (선택)",
  pulseSectionHint: "직접 선택한 주제만 검색하며 개인 메모리는 전송하지 않습니다",
  pulseSubscribed: "구독됨",
  pulsePresets: [
    { id: "ai-agent", label: "AI 에이전트 동향", query: "AI Agent framework release benchmark" },
    { id: "open-source", label: "오픈소스 트렌드", query: "GitHub trending developer tools AI" },
    { id: "industry", label: "업계 신제품 소식", query: "AI desktop assistant productivity launch" },
  ],
  openGuideAction: "빠른 시작 가이드",
  openGuideHint: "감지된 로컬 엔진 확인, 개인/팀 모드 전환, Echo Pulse 주제 구독을 다시 설정합니다.",
  reopenGuideButton: "가이드 열기",
  toggleFocusAction: (isFocus) =>
    isFocus
      ? "팀 워크벤치로 전환 (조직 및 전체 앱 펼치기)"
      : "개인 집중 모드로 전환 (왼쪽 레일 간소화)",
};

const COPY_BY_LOCALE: Record<Locale, OnboardingGoldenCopy> = {
  "zh-CN": ZH_CN,
  "en-US": EN_US,
  "ja-JP": JA_JP,
  "ko-KR": KO_KR,
};

export function onboardingGoldenCopy(locale: string): OnboardingGoldenCopy {
  return COPY_BY_LOCALE[normalizeLocale(locale)];
}
