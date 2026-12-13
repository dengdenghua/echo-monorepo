import type { Locale } from "../locale";

interface FirstTaskCopy {
  ready: string;
  setup: string;
  configure: string;
  tryTask: string;
  tasks: Array<{ id: "refactor" | "automation" | "team"; label: string; prompt: string }>;
  unavailable: (engine: string) => string;
  switchHint: string;
  configureHint: string;
  switchModel: string;
  addModel: string;
  settings: string;
  runtimeUnavailable: string;
  timeout: string;
  retry: string;
}

export const FIRST_TASK_COPY: Record<Locale, FirstTaskCopy> = {
  "zh-CN": {
    ready: "模型已就绪，可以开始任务",
    setup: "尚未配置模型，请先选择引擎或添加 API Key",
    configure: "立即配置",
    tryTask: "选一个任务，编辑后发送",
    tasks: [
      { id: "refactor", label: "代码审查与重构", prompt: "请只读审查当前仓库的核心模块，列出最值得修复的三项问题。每项附文件位置、复现方法和回归测试建议，等我确认后再修改。" },
      { id: "automation", label: "桌面与网页自动化", prompt: "请先询问我希望自动化的操作，再给出逐步计划和每步的验证方法。开始执行前等我确认。" },
      { id: "team", label: "多角色交叉核对", prompt: "请让我选择两份资料，请两名智能体分别核对关键数据，列出来源和差异。给我审阅后，再在工作区生成一份可追溯的 Markdown 报告。" },
    ],
    unavailable: (engine) => `${engine} 尚未就绪`,
    switchHint: "可切回已配置的 Echo 模型，或在设置中完成引擎登录。",
    configureHint: "请在模型设置中登录引擎，或添加自己的 API Key。",
    switchModel: "切回 Echo 模型",
    addModel: "添加自定义模型",
    settings: "引擎与模型设置",
    runtimeUnavailable: "运行态数据不可用",
    timeout: "请求超时（10s），运行态服务暂不可用",
    retry: "重试",
  },
  "en-US": {
    ready: "Model ready. You can start a task.",
    setup: "No model configured yet. Choose an engine or add an API key.",
    configure: "Configure",
    tryTask: "Choose a task to edit before sending",
    tasks: [
      { id: "refactor", label: "Review code", prompt: "Review the core modules in this repository. List the top three issues with file locations, reproduction steps and suggested regression tests. Wait for my approval before editing." },
      { id: "automation", label: "Plan an automation", prompt: "Ask which desktop or web task I want to automate. Give me a plan with a check for each step. Wait for my approval before running it." },
      { id: "team", label: "Cross-check two sources", prompt: "Ask me to choose two documents. Have two agents independently check key figures and identify each source and discrepancy. After my review, save a Markdown report with citations in the workspace." },
    ],
    unavailable: (engine) => `${engine} is not ready yet`,
    switchHint: "Switch back to your configured Echo model or sign in via settings.",
    configureHint: "Sign in to the engine in Model Settings or add your own API key.",
    switchModel: "Switch to Echo",
    addModel: "Add model",
    settings: "Model & engine settings",
    runtimeUnavailable: "Unavailable",
    timeout: "Request timed out (10s)",
    retry: "Retry",
  },
  "ja-JP": {
    ready: "モデルの準備ができました。タスクを開始できます。",
    setup: "モデルが未設定です。エンジンを選択するか、API キーを追加してください。",
    configure: "設定する",
    tryTask: "タスクを選び、内容を編集して送信",
    tasks: [
      { id: "refactor", label: "コードレビュー", prompt: "このリポジトリの主要モジュールを確認し、優先度の高い問題を3件、ファイルの場所、再現手順、回帰テスト案とともに挙げてください。変更は私の承認を待ってください。" },
      { id: "automation", label: "自動化の計画", prompt: "デスクトップやウェブで自動化したい操作を私に確認し、各手順の検証方法を含む計画を立ててください。実行前に承認を求めてください。" },
      { id: "team", label: "資料の照合", prompt: "私が選んだ2つの資料の数値を2人のエージェントが個別に検証し、出典と相違点を示してください。私の確認後、出典付きの Markdown レポートをワークスペースに保存してください。" },
    ],
    unavailable: (engine) => `${engine} の準備ができていません`,
    switchHint: "設定済みの Echo モデルに戻すか、設定からエンジンにログインしてください。",
    configureHint: "モデル設定でエンジンにログインするか、API キーを追加してください。",
    switchModel: "Echo モデルに戻す",
    addModel: "モデルを追加",
    settings: "エンジンとモデルの設定",
    runtimeUnavailable: "実行環境の情報を取得できません",
    timeout: "10 秒以内に応答がありませんでした",
    retry: "再試行",
  },
  "ko-KR": {
    ready: "모델이 준비되었습니다. 작업을 시작하세요.",
    setup: "설정된 모델이 없습니다. 엔진을 선택하거나 API 키를 추가하세요.",
    configure: "설정하기",
    tryTask: "작업을 선택하고 내용을 편집한 후 전송하세요",
    tasks: [
      { id: "refactor", label: "코드 검토", prompt: "현재 저장소의 핵심 모듈을 검토하고 우선순위가 높은 문제 세 가지를 파일 위치, 재현 방법, 회귀 테스트 제안과 함께 알려 주세요. 수정하기 전에 제 승인을 기다리세요." },
      { id: "automation", label: "자동화 계획", prompt: "자동화하려는 데스크톱이나 웹 작업을 먼저 물어보세요. 단계별 확인 방법을 포함한 계획을 세우고 실행 전에 제 승인을 기다리세요." },
      { id: "team", label: "두 자료 교차 검증", prompt: "제가 선택한 자료 두 개의 주요 수치를 두 에이전트가 각각 확인하고 출처와 차이를 정리해 주세요. 제가 검토한 뒤 작업 공간에 출처가 포함된 Markdown 보고서를 저장하세요." },
    ],
    unavailable: (engine) => `${engine} 준비가 끝나지 않았습니다`,
    switchHint: "설정된 Echo 모델로 전환하거나 설정에서 엔진에 로그인하세요.",
    configureHint: "모델 설정에서 엔진에 로그인하거나 API 키를 추가하세요.",
    switchModel: "Echo 모델로 전환",
    addModel: "모델 추가",
    settings: "엔진 및 모델 설정",
    runtimeUnavailable: "실행 환경 정보를 불러올 수 없습니다",
    timeout: "10초 이내에 응답이 없어 요청이 만료되었습니다",
    retry: "다시 시도",
  },
};
