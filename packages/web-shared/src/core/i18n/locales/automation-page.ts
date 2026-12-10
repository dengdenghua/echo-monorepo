import type { Locale } from "../locale";

export interface AutomationPageCopy {
  title: string;
  subtitle: string;
  createButton: string;
  createAgentTitle: string;
  createAgentDesc: string;
  createSubscriptionTitle: string;
  createSubscriptionDesc: string;
  createInChatTitle: string;
  createInChatDesc: string;
  chatDefaultPrompt: string;
  tabs: {
    agentAutomations: string;
    subscriptions: string;
    history: string;
    templates: string;
    panels: string;
  };
}

const zhCN: AutomationPageCopy = {
  title: "自动化",
  subtitle: "定时 Agent 任务、运行收件箱与情报订阅",
  createButton: "新建自动化",
  createAgentTitle: "新建 Agent 自动化",
  createAgentDesc: "按日历或定时周期触发 Agent 执行独立任务",
  createSubscriptionTitle: "新建情报订阅",
  createSubscriptionDesc: "持续追踪主题、RSS 或社区动态并自动推送摘要",
  createInChatTitle: "在对话中创建",
  createInChatDesc: "用自然语言描述需求，让 Echo 直接配置自动化",
  chatDefaultPrompt: "帮我创建一个自动化任务或定时订阅",
  tabs: {
    agentAutomations: "Agent 自动化",
    subscriptions: "情报订阅",
    history: "执行历史",
    templates: "任务模板",
    panels: "面板",
  },
};

const enUS: AutomationPageCopy = {
  title: "Automation",
  subtitle: "Scheduled agent tasks, run inbox, and intelligence feeds",
  createButton: "New Automation",
  createAgentTitle: "New Agent Automation",
  createAgentDesc: "Trigger an autonomous agent task on a recurring schedule",
  createSubscriptionTitle: "New Intelligence Feed",
  createSubscriptionDesc: "Track topics, RSS, and sources with periodic briefings",
  createInChatTitle: "Create in Chat",
  createInChatDesc: "Describe your workflow in natural language to set it up",
  chatDefaultPrompt: "Help me create an automation task or scheduled feed",
  tabs: {
    agentAutomations: "Agent Tasks",
    subscriptions: "Feeds",
    history: "History",
    templates: "Templates",
    panels: "Panels",
  },
};

const jaJP: AutomationPageCopy = {
  title: "自動化",
  subtitle: "定期 Agent タスク・実行受信トレイ・情報フィード",
  createButton: "新規自動化",
  createAgentTitle: "新規 Agent 自動化",
  createAgentDesc: "定期スケジュールで Agent タスクを自動実行",
  createSubscriptionTitle: "新規情報フィード",
  createSubscriptionDesc: "トピックや RSS を継続追跡して要約を配信",
  createInChatTitle: "チャットで作成",
  createInChatDesc: "自然言語で指示して Echo に自動化を作成させる",
  chatDefaultPrompt: "自動化タスクまたは定期フィードを作成してください",
  tabs: {
    agentAutomations: "Agent 自動化",
    subscriptions: "情報フィード",
    history: "実行履歴",
    templates: "テンプレート",
    panels: "パネル",
  },
};

const koKR: AutomationPageCopy = {
  title: "자동화",
  subtitle: "예약된 에이전트 작업, 실행 받은편지함 및 정보 피드",
  createButton: "새 자동화",
  createAgentTitle: "새 에이전트 자동화",
  createAgentDesc: "반복 일정에 따라 에이전트 작업을 자동 실행",
  createSubscriptionTitle: "새 정보 구독",
  createSubscriptionDesc: "주제와 RSS 소스를 추적해 주기적으로 요약 전달",
  createInChatTitle: "채팅으로 만들기",
  createInChatDesc: "자연어로 요청해 Echo가 자동화를 구성하도록 함",
  chatDefaultPrompt: "자동화 작업이나 예약 피드를 만들어 주세요",
  tabs: {
    agentAutomations: "에이전트 자동화",
    subscriptions: "정보 구독",
    history: "실행 기록",
    templates: "템플릿",
    panels: "패널",
  },
};

const COPY: Record<Locale, AutomationPageCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function automationPageCopy(locale: Locale): AutomationPageCopy {
  return COPY[locale] ?? enUS;
}
