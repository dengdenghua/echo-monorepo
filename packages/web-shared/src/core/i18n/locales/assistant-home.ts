import { normalizeLocale, type Locale } from "../locale";

type Action = readonly [title: string, prompt: string];
type AssistantHomeCopy = {
  greeting: (hour: number) => string;
  intro: string;
  roster: (count: number) => string;
  team: string;
  voice: string;
  screen: string;
  advanced: string;
  patrol: Action;
  parallel: Action;
  manage: Action;
  routing: Action;
};

const copy: Record<Locale, AssistantHomeCopy> = {
  "zh-CN": {
    greeting: (hour) =>
      `${hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好"}，我是 Echo 小怪兽`,
    intro: "告诉我想完成什么，我来跟进。需要你决定时，我会提醒你。",
    roster: (count) => `团队 · ${count} 位成员`,
    team: "查看团队",
    voice: "语音聊聊",
    screen: "看屏协助",
    advanced: "团队设置",
    patrol: [
      "巡检今日日程与消息",
      "巡检我今天未处理的邮件、群消息、日程与项目进度，整理成待确认行动清单。",
    ],
    parallel: [
      "分配团队任务",
      "请把下面的任务分给合适的团队成员并行处理，完成后汇总结果。",
    ],
    manage: [
      "管理角色与模型",
      "列出团队角色、技能和当前模型，帮我检查需要调整的配置。",
    ],
    routing: [
      "设置默认派工路由",
      "帮我配置默认派工路由规则，代码研发优先找 @kane，日程和文档优先找 @eve。",
    ],
  },
  "en-US": {
    greeting: (hour) =>
      `${hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}, I’m Echo`,
    intro: "Tell me what you need. I’ll follow up and flag decisions for you.",
    roster: (count) => `Team · ${count} ${count === 1 ? "member" : "members"}`,
    team: "View team",
    voice: "Voice chat",
    screen: "Screen help",
    advanced: "Team settings",
    patrol: [
      "Review my day",
      "Review today's unread messages, calendar and projects. List the decisions I need to make.",
    ],
    parallel: [
      "Delegate a task",
      "Split this task among suitable team members, run it in parallel and summarize the result.",
    ],
    manage: [
      "Roles and models",
      "List team members, their skills and their models. Suggest any useful adjustments.",
    ],
    routing: [
      "Assignment rules",
      "Help me route coding tasks to @kane and scheduling and document work to @eve by default.",
    ],
  },
  "ja-JP": {
    greeting: (hour) =>
      `${hour < 11 ? "おはようございます" : hour < 18 ? "こんにちは" : "こんばんは"}、Echo です`,
    intro: "やりたいことを教えてください。確認が必要なときにお知らせします。",
    roster: (count) => `チーム · ${count} 人`,
    team: "チームを表示",
    voice: "音声で話す",
    screen: "画面サポート",
    advanced: "チーム設定",
    patrol: [
      "今日の予定と連絡",
      "今日の未読メッセージ、予定、プロジェクトを確認し、判断が必要な項目をまとめてください。",
    ],
    parallel: [
      "チームに依頼",
      "次の作業を適切なメンバーに分担して並行で進め、結果をまとめてください。",
    ],
    manage: [
      "役割とモデル",
      "各メンバーのスキルとモデルを一覧にして改善案を教えてください。",
    ],
    routing: [
      "担当ルール",
      "開発は @kane、予定と文書は @eve が担当するように設定してください。",
    ],
  },
  "ko-KR": {
    greeting: () => "안녕하세요, Echo입니다",
    intro: "할 일을 알려 주세요. 결정이 필요하면 바로 알려드릴게요.",
    roster: (count) => `팀 · ${count}명`,
    team: "팀 보기",
    voice: "음성 대화",
    screen: "화면 도움",
    advanced: "팀 설정",
    patrol: [
      "오늘 일정과 메시지",
      "오늘 미확인 메시지와 일정, 프로젝트를 검토하고 결정이 필요한 항목을 정리해 주세요.",
    ],
    parallel: [
      "팀에 업무 배정",
      "이 업무를 적합한 팀원에게 나눠 병렬로 진행한 뒤 결과를 요약해 주세요.",
    ],
    manage: [
      "역할과 모델",
      "팀원의 역할과 기술, 사용 모델을 정리하고 개선점을 제안해 주세요.",
    ],
    routing: [
      "기본 배정 규칙",
      "코딩은 @kane, 일정과 문서는 @eve 에게 기본 배정해 주세요.",
    ],
  },
};

export function assistantHomeCopy(locale: string) {
  return copy[normalizeLocale(locale)];
}
