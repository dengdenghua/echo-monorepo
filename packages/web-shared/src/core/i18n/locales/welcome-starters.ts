import { canonicalAgentId } from "@/core/agents/aliases";

/**
 * Starter prompts under the new-conversation welcome
 * (components/workspace/welcome.tsx). A chip fills the composer; the user
 * finishes the sentence and sends.
 */

export type StarterId = "daily" | "code" | "data" | "doc";

export interface WelcomeStartersCopy {
  /** Group label for screen readers. */
  label: string;
  prompts: Record<StarterId, string>;
}

export interface PersonaStarterItem {
  id: StarterId;
  label: string;
  prompt: string;
}

const zhCN: WelcomeStartersCopy = {
  label: "从一个例子开始",
  prompts: {
    daily: "帮我把下面的内容整理成要点清单，并标出需要跟进的事项：",
    code: "在当前文件夹里帮我实现：",
    data: "分析这份数据，找出关键趋势并画成图表：",
    doc: "帮我起草一份文档，主题是：",
  },
};

const enUS: WelcomeStartersCopy = {
  label: "Start from an example",
  prompts: {
    daily:
      "Turn the following into a list of key points and flag anything that needs follow-up:",
    code: "In the current folder, implement:",
    data: "Analyze this data, find the key trends and chart them:",
    doc: "Draft a document about:",
  },
};

const jaJP: WelcomeStartersCopy = {
  label: "例から始める",
  prompts: {
    daily:
      "次の内容を要点リストにまとめ、フォローが必要な項目に印を付けてください：",
    code: "現在のフォルダで次を実装してください：",
    data: "このデータを分析して主な傾向を見つけ、グラフにしてください：",
    doc: "次のテーマで文書の下書きを作ってください：",
  },
};

const koKR: WelcomeStartersCopy = {
  label: "예시로 시작하기",
  prompts: {
    daily:
      "아래 내용을 핵심 목록으로 정리하고 후속 조치가 필요한 항목을 표시해 주세요:",
    code: "현재 폴더에서 다음을 구현해 주세요:",
    data: "이 데이터를 분석해 주요 추세를 찾고 차트로 그려 주세요:",
    doc: "다음 주제로 문서 초안을 써 주세요:",
  },
};

const PERSONA_STARTERS: Readonly<
  Record<
    string,
    {
      zh: PersonaStarterItem[];
      en: PersonaStarterItem[];
      ja: PersonaStarterItem[];
      ko: PersonaStarterItem[];
    }
  >
> = {
  kane: {
    zh: [
      { id: "code", label: "代码实现", prompt: "在当前工作区中实现并验证：" },
      { id: "daily", label: "排查定位", prompt: "帮我排查下面报错或异常的根因，并给出最小修复方案：" },
      { id: "data", label: "代码审查", prompt: "审查当前改动，重点指出边界条件、性能与安全风险：" },
      { id: "doc", label: "架构重构", prompt: "梳理这段模块的职责边界，并给出可落地的重构方案：" },
    ],
    en: [
      { id: "code", label: "Implement", prompt: "Implement and verify in the current workspace:" },
      { id: "daily", label: "Debug issue", prompt: "Trace the root cause of this error and propose a minimal fix:" },
      { id: "data", label: "Code review", prompt: "Review the current changes for edge cases, performance, and safety risks:" },
      { id: "doc", label: "Refactor plan", prompt: "Audit this module's boundaries and propose an actionable refactor plan:" },
    ],
    ja: [
      { id: "code", label: "コード実装", prompt: "現在のワークスペースで実装と検証を行ってください：" },
      { id: "daily", label: "原因調査", prompt: "このエラーの根本原因を特定し、最小限の修正案を出してください：" },
      { id: "data", label: "コードレビュー", prompt: "現在の変更について境界条件・性能・安全性の観点でレビューしてください：" },
      { id: "doc", label: "設計リファクタ", prompt: "このモジュールの責務を整理し、現実的なリファクタ案を提案してください：" },
    ],
    ko: [
      { id: "code", label: "코드 구현", prompt: "현재 워크스페이스에서 다음 기능을 구현하고 검증해 주세요:" },
      { id: "daily", label: "버그 추적", prompt: "이 오류의 근본 원인을 분석하고 최소 수정 방안을 제안해 주세요:" },
      { id: "data", label: "코드 리뷰", prompt: "현재 변경 사항의 예외 처리, 성능 및 보안 위험을 점검해 주세요:" },
      { id: "doc", label: "리팩토링", prompt: "이 모듈의 역할을 정리하고 실행 가능한 리팩토링 계획을 세워 주세요:" },
    ],
  },
  raven: {
    zh: [
      { id: "code", label: "网页操控", prompt: "打开目标页面并按步骤完成以下操作：" },
      { id: "data", label: "信息采集", prompt: "浏览以下网页并整理提取核心数据为结构化表格：" },
      { id: "daily", label: "流程自动化", prompt: "帮我编排一个可复用的自动填表或巡检流程：" },
      { id: "doc", label: "页面走查", prompt: "检查当前应用页面的交互流畅度、报错与布局问题：" },
    ],
    en: [
      { id: "code", label: "Web action", prompt: "Open the target page and complete these steps:" },
      { id: "data", label: "Extract data", prompt: "Browse these pages and summarize the key data into a table:" },
      { id: "daily", label: "Automate flow", prompt: "Build a repeatable browser automation workflow for:" },
      { id: "doc", label: "UI audit", prompt: "Inspect the current web app for console errors and layout issues:" },
    ],
    ja: [
      { id: "code", label: "Web操作", prompt: "対象ページを開き、次の手順を自動で実行してください：" },
      { id: "data", label: "情報収集", prompt: "以下のページから重要データを抽出して表にまとめてください：" },
      { id: "daily", label: "自動化フロー", prompt: "再利用可能なブラウザ自動化フローを作成してください：" },
      { id: "doc", label: "UI点検", prompt: "現在のアプリ画面についてエラーや表示崩れを確認してください：" },
    ],
    ko: [
      { id: "code", label: "웹 제어", prompt: "대상 페이지를 열고 다음 단계를 자동으로 수행해 주세요:" },
      { id: "data", label: "정보 수집", prompt: "다음 웹페이지를 탐색해 핵심 데이터를 표로 정리해 주세요:" },
      { id: "daily", label: "흐름 자동화", prompt: "재사용 가능한 브라우저 자동화 워크플로를 만들어 주세요:" },
      { id: "doc", label: "화면 점검", prompt: "현재 웹 앱의 콘솔 오류와 레이아웃 문제를 점검해 주세요:" },
    ],
  },
  luna: {
    zh: [
      { id: "doc", label: "选题策划", prompt: "围绕当前产品和目标受众，策划一组高转化选题方向：" },
      { id: "daily", label: "爆款文案", prompt: "帮我撰写一套适配多平台的推广文案，核心卖点是：" },
      { id: "data", label: "增长复盘", prompt: "分析这组投放或转化数据，找出瓶颈与下一步优化动作：" },
      { id: "code", label: "竞品洞察", prompt: "调研这几个同类产品的定位、传播话术和差异化策略：" },
    ],
    en: [
      { id: "doc", label: "Campaign ideas", prompt: "Brainstorm high-converting campaign angles for:" },
      { id: "daily", label: "Launch copy", prompt: "Draft multi-channel launch copy highlighting:" },
      { id: "data", label: "Growth audit", prompt: "Analyze this funnel data to find bottlenecks and next experiments:" },
      { id: "code", label: "Competitor brief", prompt: "Compare positioning, messaging, and differentiation across:" },
    ],
    ja: [
      { id: "doc", label: "企画立案", prompt: "ターゲット層向けに成果につながる企画案を提案してください：" },
      { id: "daily", label: "訴求コピー", prompt: "次の強みを伝えるマルチチャネル向けコピーを作成してください：" },
      { id: "data", label: "グロース分析", prompt: "このファネル数値を分析し、ボトルネックと改善施策を挙げてください：" },
      { id: "code", label: "競合調査", prompt: "競合製品のポジショニングと訴求の違いを比較整理してください：" },
    ],
    ko: [
      { id: "doc", label: "콘텐츠 기획", prompt: "타겟 고객에게 반응이 높은 캠페인 주제를 기획해 주세요:" },
      { id: "daily", label: "홍보 카피", prompt: "다음 핵심 강점을 살린 채널별 홍보 문구를 작성해 주세요:" },
      { id: "data", label: "성장 회고", prompt: "이 전환 데이터를 분석해 병목 구간과 개선 액션을 찾아 주세요:" },
      { id: "code", label: "경쟁사 분석", prompt: "경쟁 제품들의 포지셔닝과 메시지 차별점을 비교해 주세요:" },
    ],
  },
  shion: {
    zh: [
      { id: "data", label: "经营诊断", prompt: "分析这份店铺或商品销售数据，定位转化与毛利优化点：" },
      { id: "doc", label: "商品详情", prompt: "为这款商品策划主图卖点、详情页结构与买点文案：" },
      { id: "daily", label: "活动排期", prompt: "制定接下来的大促备货、定价阶梯与节奏清单：" },
      { id: "code", label: "履约巡检", prompt: "梳理当前库存周转与售后高频问题，给出改进建议：" },
    ],
    en: [
      { id: "data", label: "Store audit", prompt: "Analyze these store sales metrics to improve conversion and margin:" },
      { id: "doc", label: "Product listing", prompt: "Draft hero selling points and listing structure for:" },
      { id: "daily", label: "Promo checklist", prompt: "Plan inventory, pricing tiers, and timeline for:" },
      { id: "code", label: "Ops review", prompt: "Review stock turnover and fulfillment bottlenecks for:" },
    ],
    ja: [
      { id: "data", label: "売上診断", prompt: "この店舗・商品データを分析し、転換率と粗利の改善点を挙げてください：" },
      { id: "doc", label: "商品ページ", prompt: "この商品の訴求ポイントと商品ページ構成を作成してください：" },
      { id: "daily", label: "販促計画", prompt: "次回セールの在庫・価格設計・スケジュールを整理してください：" },
      { id: "code", label: "物流点検", prompt: "在庫回転と配送・CSの課題を確認し改善案を提案してください：" },
    ],
    ko: [
      { id: "data", label: "매출 진단", prompt: "이 스토어 및 상품 데이터를 분석해 전환율과 마진 개선점을 찾아 주세요:" },
      { id: "doc", label: "상세페이지", prompt: "이 상품의 핵심 소구점과 상세페이지 구성을 기획해 주세요:" },
      { id: "daily", label: "프로모션 일정", prompt: "다가오는 프로모션의 재고·가격·운영 체크리스트를 만들어 주세요:" },
      { id: "code", label: "물류 점검", prompt: "현재 재고 회전율과 CS 이슈를 정리하고 개선안을 제안해 주세요:" },
    ],
  },
  noah: {
    zh: [
      { id: "data", label: "标的研究", prompt: "深度研究以下标的的基本面、关键催化剂与主要风险：" },
      { id: "doc", label: "市场简报", prompt: "整理今日重点市场动态，并提炼最值得跟踪的信号：" },
      { id: "daily", label: "事件跟踪", prompt: "跟踪并梳理以下宏观或行业事件的传导路径与影响：" },
      { id: "code", label: "数据测算", prompt: "对比测算不同情景假设下的收益与回撤区间：" },
    ],
    en: [
      { id: "data", label: "Asset research", prompt: "Research fundamentals, catalysts, and key risks for:" },
      { id: "doc", label: "Market brief", prompt: "Summarize key market moves and signals worth tracking for:" },
      { id: "daily", label: "Event tracker", prompt: "Map the transmission path and impact of:" },
      { id: "code", label: "Scenario check", prompt: "Compare upside and drawdown scenarios for:" },
    ],
    ja: [
      { id: "data", label: "銘柄調査", prompt: "次の対象のファンダメンタルズ・材料・主要リスクを調査してください：" },
      { id: "doc", label: "市場ブリーフ", prompt: "注目すべき市場動向とシグナルを簡潔にまとめてください：" },
      { id: "daily", label: "イベント追跡", prompt: "次のマクロ・業界イベントの波及経路を整理してください：" },
      { id: "code", label: "シナリオ試算", prompt: "複数シナリオにおける期待値と下振れ幅を比較してください：" },
    ],
    ko: [
      { id: "data", label: "종목 리서치", prompt: "다음 대상의 펀더멘털, 모멘텀 및 주요 리스크를 분석해 주세요:" },
      { id: "doc", label: "시장 브리프", prompt: "주요 시장 흐름과 추적할 시그널을 요약해 주세요:" },
      { id: "daily", label: "이슈 추적", prompt: "다음 거시·산업 이벤트의 파급 경로와 영향을 정리해 주세요:" },
      { id: "code", label: "시나리오 비교", prompt: "다양한 가정별 기대 수익과 손실 구간을 비교 분석해 주세요:" },
    ],
  },
  zero: {
    zh: [
      { id: "doc", label: "脚本分镜", prompt: "根据这个创意主题，编写镜头脚本、画面描述与旁白节奏：" },
      { id: "daily", label: "视觉提示词", prompt: "为这组画面角色与场景生成统一画风的可控提示词：" },
      { id: "code", label: "素材串联", prompt: "将现有分镜素材整理为完整的成片制作清单与节奏表：" },
      { id: "data", label: "成片审片", prompt: "从叙事连贯性、节奏和音画匹配角度评审当前版本：" },
    ],
    en: [
      { id: "doc", label: "Storyboard", prompt: "Write a shot-by-shot script and pacing guide for:" },
      { id: "daily", label: "Visual prompts", prompt: "Generate style-consistent image/video prompts for:" },
      { id: "code", label: "Production plan", prompt: "Organize scenes, assets, and edit cues into a cut list for:" },
      { id: "data", label: "Cut review", prompt: "Review narrative pacing and audio-visual continuity for:" },
    ],
    ja: [
      { id: "doc", label: "絵コンテ台本", prompt: "このテーマでカット割り台本と映像・ナレーション構成を作成してください：" },
      { id: "daily", label: "映像プロンプト", prompt: "画風を統一したキャラクター・背景プロンプトを作成してください：" },
      { id: "code", label: "制作進行表", prompt: "既存素材をもとに編集キューと完成までの制作表を整理してください：" },
      { id: "data", label: "映像チェック", prompt: "物語の流れ・テンポ・音と映像の一体感の観点で評価してください：" },
    ],
    ko: [
      { id: "doc", label: "스토리보드", prompt: "이 주제로 컷별 콘티와 화면·내레이션 구성을 작성해 주세요:" },
      { id: "daily", label: "비주얼 프롬프트", prompt: "일관된 화풍을 유지하는 캐릭터·장면 프롬프트를 작성해 주세요:" },
      { id: "code", label: "제작 큐시트", prompt: "기존 소스를 바탕으로 편집 큐시트와 제작 일정을 정리해 주세요:" },
      { id: "data", label: "편집 리뷰", prompt: "서사 흐름, 템포, 오디오·영상 합 관점에서 현재 버전을 리뷰해 주세요:" },
    ],
  },
};

export function welcomeStartersCopy(locale: string): WelcomeStartersCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}

export function personaWelcomeStarters(
  locale: string,
  agentId?: string | null,
): PersonaStarterItem[] | null {
  const normalized = agentId ? canonicalAgentId(agentId.trim()) : "";
  if (!normalized || normalized === "echo" || normalized === "eve") {
    return null;
  }
  const bucket = PERSONA_STARTERS[normalized];
  if (!bucket) return null;
  if (locale.startsWith("zh")) return bucket.zh;
  if (locale.startsWith("ja")) return bucket.ja;
  if (locale.startsWith("ko")) return bucket.ko;
  return bucket.en;
}
