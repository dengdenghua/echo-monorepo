import { normalizeLocale, type Locale } from "../locale";

export interface WorkspacePlaybookCopy {
  playbookDefault: string;
  playbookRecurring: (name: string) => string;
  automationSaved: (name: string) => string;
  playbookTitle: string;
  playbookDescription: string;
  playbookName: string;
  playbookSchedule: string;
  outputs: string;
  createSkill: string;
  savingAutomation: string;
  saveAutomation: string;
  drives: string;
  selectFolder: string;
  backToDrives: string;
  browseFolders: string;
  home: string;
  dailyMorning: string;
  weeklyMonday: string;
  weeklyFriday: string;
  automationPrompt: (outputs: readonly string[]) => string;
  skillPrompt: (name: string, outputs: readonly string[]) => string;
}

const zhCN: WorkspacePlaybookCopy = {
  playbookDefault: "我的自动流程",
  playbookRecurring: (name) => `定期执行 · ${name}`,
  automationSaved: (name) => `已沉淀为自动任务「${name}」`,
  playbookTitle: "沉淀为可复用流程",
  playbookDescription: "把本次成功交付一键保存为定时自动任务，或提炼成后续随时调用的 Skill。",
  playbookName: "流程 / 技能名称",
  playbookSchedule: "定时巡检频率",
  outputs: "关联成果：",
  createSkill: "提炼为 Skill",
  savingAutomation: "保存中…",
  saveAutomation: "存为定时任务",
  drives: "盘符与常用目录",
  selectFolder: "选择当前目录",
  backToDrives: "返回盘符与常用目录",
  browseFolders: "浏览本机目录…",
  home: "首页",
  dailyMorning: "每天 09:00",
  weeklyMonday: "每周一 09:00",
  weeklyFriday: "每周五 17:00",
  automationPrompt: (outputs) => `复刻本次任务产出的标准流程，自动汇总最新进展并更新成果文件（参考产物：${outputs.join("、") || "当前工作成果"}）。`,
  skillPrompt: (name, outputs) => `请把刚才完成的工作沉淀为一个可复用 Skill（名称建议：${name}），参考本次产物：${outputs.join("、") || "对话产物"}，明确触发场景、输入参数与执行步骤：`,
};

const enUS: WorkspacePlaybookCopy = {
  playbookDefault: "Automated Workflow",
  playbookRecurring: (name) => `Recurring · ${name}`,
  automationSaved: (name) => `Saved automation "${name}"`,
  playbookTitle: "Distill into Reusable Playbook",
  playbookDescription: "Turn this completed result into a recurring automation or reusable skill.",
  playbookName: "Playbook / Skill name",
  playbookSchedule: "Automation schedule",
  outputs: "Outputs: ",
  createSkill: "Create Skill",
  savingAutomation: "Saving…",
  saveAutomation: "Save Automation",
  drives: "Drives & shortcuts",
  selectFolder: "Select folder",
  backToDrives: "Drives & shortcuts",
  browseFolders: "Browse folders…",
  home: "Home",
  dailyMorning: "Daily 09:00",
  weeklyMonday: "Weekly Mon 09:00",
  weeklyFriday: "Weekly Fri 17:00",
  automationPrompt: (outputs) => `Repeat this completed workflow and update deliverables (${outputs.join(", ") || "latest outputs"}).`,
  skillPrompt: (name, outputs) => `Distill this completed workflow into a reusable Skill named "${name}" referencing ${outputs.join(", ") || "recent deliverables"}:`,
};

const jaJP: WorkspacePlaybookCopy = {
  playbookDefault: "自動ワークフロー",
  playbookRecurring: (name) => `定期実行 · ${name}`,
  automationSaved: (name) => `自動タスク「${name}」を保存しました`,
  playbookTitle: "再利用できる手順として保存",
  playbookDescription: "今回の成果を定期実行する自動タスクとして保存したり、再利用できるスキルに変換したりできます。",
  playbookName: "手順名 / スキル名",
  playbookSchedule: "実行スケジュール",
  outputs: "関連する成果物：",
  createSkill: "スキルを作成",
  savingAutomation: "保存中…",
  saveAutomation: "自動タスクとして保存",
  drives: "ドライブとよく使うフォルダー",
  selectFolder: "このフォルダーを選択",
  backToDrives: "ドライブとよく使うフォルダーに戻る",
  browseFolders: "ローカルフォルダーを参照…",
  home: "ホーム",
  dailyMorning: "毎日 09:00",
  weeklyMonday: "毎週月曜日 09:00",
  weeklyFriday: "毎週金曜日 17:00",
  automationPrompt: (outputs) => `完了した作業の手順を繰り返し、最新の進捗をまとめて成果物を更新してください（参照：${outputs.join("、") || "直近の成果物"}）。`,
  skillPrompt: (name, outputs) => `完了した作業を「${name}」という再利用可能なスキルにまとめてください。${outputs.join("、") || "直近の成果物"}を参考に、実行条件、入力パラメーター、手順を明記してください。`,
};

const koKR: WorkspacePlaybookCopy = {
  playbookDefault: "자동 워크플로",
  playbookRecurring: (name) => `정기 실행 · ${name}`,
  automationSaved: (name) => `자동화 작업 ‘${name}’을 저장했습니다`,
  playbookTitle: "다시 사용할 작업 절차로 저장",
  playbookDescription: "이번 작업을 정기적으로 실행할 자동화 작업이나 다시 사용할 스킬로 저장합니다.",
  playbookName: "작업 절차 / 스킬 이름",
  playbookSchedule: "자동 실행 일정",
  outputs: "관련 결과물: ",
  createSkill: "스킬 만들기",
  savingAutomation: "저장 중…",
  saveAutomation: "자동화 작업 저장",
  drives: "드라이브 및 자주 쓰는 폴더",
  selectFolder: "현재 폴더 선택",
  backToDrives: "드라이브 및 자주 쓰는 폴더로 돌아가기",
  browseFolders: "이 컴퓨터의 폴더 찾아보기…",
  home: "홈",
  dailyMorning: "매일 09:00",
  weeklyMonday: "매주 월요일 09:00",
  weeklyFriday: "매주 금요일 17:00",
  automationPrompt: (outputs) => `완료한 작업 절차를 반복하고 최신 진행 상황을 요약하여 결과물을 업데이트하세요(참조: ${outputs.join(", ") || "최근 작업 결과"}).`,
  skillPrompt: (name, outputs) => `방금 완료한 작업을 ‘${name}’이라는 재사용 가능한 스킬로 만드세요. ${outputs.join(", ") || "최근 결과물"}을 참고하여 실행 조건, 입력 매개변수와 실행 단계를 명시하세요.`,
};

const messages: Record<Locale, WorkspacePlaybookCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function workspacePlaybookCopy(locale: string): WorkspacePlaybookCopy {
  return messages[normalizeLocale(locale)];
}
