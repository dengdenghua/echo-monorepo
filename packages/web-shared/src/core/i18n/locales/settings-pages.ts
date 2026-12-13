export interface SettingsPagesCopy {
  dialog: {
    tools: string;
    automationSecurity: string;
    coding: string;
    codingDescription: string;
    browserAutomation: string;
    desktopAutomation: string;
    computerControl: string;
    computerControlDescription: string;
    groupAccount: string;
    groupWorkspace: string;
    groupCapabilities: string;
    groupSystem: string;
    groupAdvanced: string;
  };
  conversation: {
    description: string;
    sendShortcutTitle: string;
    sendShortcutDescription: string;
  };
  account: {
    description: string;
  };
  subscription: {
    description: string;
  };
  general: {
    description: string;
  };
  about: {
    tagline: string;
    technicalInfo: string;
  };
  notification: {
    onlyUnfocusedTitle: string;
    onlyUnfocusedDescription: string;
    recheckPermission: string;
  };
  personalSpace: {
    title: string;
    description: string;
    workspace: string;
    workspaceDescription: string;
    roleFolderDescription: string;
    roleFolderDescriptionCompact: string;
    chooseWorkspace: string;
    clearWorkspace: string;
    noWorkspace: string;
    chooseWorkspaceFailed: string;
    instructions: string;
    instructionsDescription: string;
    placeholder: string;
    count: (count: number) => string;
  };
  privacy: {
    pageDescription: string;
    advancedHeading: string;
    advancedDescription: string;
  };
  resilience: {
    memoryLoadError: string;
    deviceLocal: string;
    deviceCloud: string;
    deviceOffline: string;
  };
  aboutMarkdown: string;
}

const zhCN: SettingsPagesCopy = {
  dialog: {
    tools: "工具与集成",
    automationSecurity: "执行与安全",
    coding: "编码",
    codingDescription: "管理编码工作流、项目连接、执行环境与并行工作树。",
    browserAutomation: "浏览器自动化",
    desktopAutomation: "桌面自动化",
    computerControl: "电脑操控与安全",
    computerControlDescription: "集中管理浏览器接管、桌面键鼠授权以及沙箱与执行审批边界。",
    groupAccount: "账户与方案",
    groupWorkspace: "体验与工作方式",
    groupCapabilities: "能力与安全",
    groupSystem: "支持与诊断",
    groupAdvanced: "高级",
  },
  conversation: {
    description:
      "控制对话里展示多少执行过程，以及聊天文字的阅读尺寸。三档细节只改变呈现，不改变 Agent 的实际执行。",
    sendShortcutTitle: "发送快捷键",
    sendShortcutDescription:
      "Shift + Enter 始终换行；也可选择 Ctrl / ⌘ + Enter 发送。",
  },
  account: {
    description: "管理个人资料、登录方式与账户隐私设置。",
  },
  subscription: {
    description: "查看当前方案、积分额度与账单服务。",
  },
  general: {
    description: "自定义界面主题、配色、壁纸、语言与排版密度。",
  },
  about: {
    tagline: "源于开源，回馈开源 · 采用 Apache License 2.0 开源发布。",
    technicalInfo: "技术信息",
  },
  notification: {
    onlyUnfocusedTitle: "仅在未聚焦时通知",
    onlyUnfocusedDescription:
      "正在查看 ECHO AI 时不弹出系统通知，测试通知除外。",
    recheckPermission: "重新检测通知权限",
  },
  personalSpace: {
    title: "个人空间",
    description: "管理个人空间的默认位置和专属工作规则。",
    workspace: "个人空间文件夹",
    workspaceDescription:
      "选择个人空间任务默认使用的文件夹；临时选择项目时以项目文件夹为准。",
    roleFolderDescription:
      "它只作为根目录；各角色会自动使用以角色名称命名的独立子文件夹，界面统一显示为“个人空间”。",
    roleFolderDescriptionCompact: "选择根目录；角色子文件夹自动按角色命名。",
    chooseWorkspace: "选择文件夹",
    clearWorkspace: "清除个人空间文件夹",
    noWorkspace: "未设置（使用隔离工作区）",
    chooseWorkspaceFailed: "选择文件夹失败，请重试",
    instructions: "自定义工作规则",
    instructionsDescription:
      "这些规则只加入个人空间任务，不影响绑定的项目目录。",
    placeholder:
      "例如：研究时优先中文来源；构建成果统一放进 outputs/；回答保持简洁……",
    count: (count) => `${count}/2000`,
  },
  privacy: {
    pageDescription: "管理个人空间目录、产品身份保护与高级隐私安全策略。",
    advancedHeading: "高级隐私与安全",
    advancedDescription: "目录隔离、外发规则、语义审查与私有搜索。",
  },
  resilience: {
    memoryLoadError: "暂时无法读取记忆，请检查服务状态后重试。",
    deviceLocal: "本地模型可用",
    deviceCloud: "云端可用",
    deviceOffline: "云端不可用",
  },
  aboutMarkdown: `# 关于 ECHO AI

> **源于开源，回馈开源**

ECHO AI 是一个开源的**超级智能体框架**，通过协同**智能体、记忆与安全执行环境**，结合可扩展技能完成复杂工作。

---

## 核心能力

* **技能与工具**：内置并支持扩展编程、研究、自动化等能力。
* **智能体协作**：把复杂工作拆成清晰任务，并汇总各项结果。
* **安全执行**：在受控环境中运行代码和处理文件。
* **上下文管理**：通过隔离与摘要，让长任务始终保持聚焦。
* **长期记忆**：保留有用的偏好、背景和对话历史。

---

## 项目链接

* [GitHub 仓库](https://github.com/dengdenghua/echo-ai)
* [项目主页](https://github.com/dengdenghua/echo-ai)
* [问题反馈](https://github.com/dengdenghua/echo-ai/issues)

## 开源许可

ECHO AI 采用 **Apache License 2.0** 开源发布。

---

## 致谢

感谢所有让 ECHO AI 成为可能的开源项目与贡献者，包括 [React](https://react.dev/)、[Vite](https://vite.dev/)、[FastAPI](https://fastapi.tiangolo.com/)、[shadcn/ui](https://ui.shadcn.com/) 和 [SToneX](https://github.com/stonexer)。

特别感谢 [Daniel Walnut](https://github.com/hetaoBackend/) 与 [Henry Li](https://github.com/magiccube/) 的愿景、热情和长期投入。
`,
};

export const enUS: SettingsPagesCopy = {
  dialog: {
    tools: "Tools & integrations",
    automationSecurity: "Automation & security",
    coding: "Coding",
    codingDescription:
      "Manage coding workflows, project connections, execution environments, and parallel worktrees.",
    browserAutomation: "Browser automation",
    desktopAutomation: "Desktop automation",
    computerControl: "Computer control & safety",
    computerControlDescription: "Manage browser takeover, desktop input permissions, and execution boundaries in one place.",
    groupAccount: "Account & plan",
    groupWorkspace: "Experience & workflow",
    groupCapabilities: "Capabilities & security",
    groupSystem: "Support & diagnostics",
    groupAdvanced: "Advanced",
  },
  conversation: {
    description:
      "Choose how much execution detail appears in conversations and the reading size of chat text. Detail levels change presentation, not agent behavior.",
    sendShortcutTitle: "Send shortcut",
    sendShortcutDescription: "Shift + Enter always inserts a newline.",
  },
  account: {
    description: "Manage your profile, sign-in methods, and account privacy.",
  },
  subscription: {
    description: "Review your current plan, credits, and billing options.",
  },
  general: {
    description: "Customize theme, palette, wallpaper, language, and layout density.",
  },
  about: {
    tagline: "From Open Source, Back to Open Source · Apache License 2.0.",
    technicalInfo: "Technical info",
  },
  notification: {
    onlyUnfocusedTitle: "Notify only when unfocused",
    onlyUnfocusedDescription:
      "Suppress notifications while viewing Echo, except test notifications.",
    recheckPermission: "Check notification permission again",
  },
  personalSpace: {
    title: "Personal space",
    description:
      "Manage the personal space location and its custom work rules.",
    workspace: "Personal space folder",
    workspaceDescription:
      "Choose the default folder for personal tasks. A selected project folder takes priority.",
    roleFolderDescription:
      "This is the root only. Each role gets a separate child folder named after that role; the UI still shows Personal space.",
    roleFolderDescriptionCompact:
      "Choose the root; role folders are named automatically.",
    chooseWorkspace: "Choose folder",
    clearWorkspace: "Clear personal space folder",
    noWorkspace: "Not set (use isolated workspace)",
    chooseWorkspaceFailed: "Could not choose a folder",
    instructions: "Custom work rules",
    instructionsDescription:
      "These rules apply only to personal space, never to bound projects.",
    placeholder:
      "For example: prefer primary sources; put build outputs in outputs/; keep replies concise…",
    count: (count) => `${count}/2000`,
  },
  privacy: {
    pageDescription: "Manage personal space folder, product identity protection, and safety policies.",
    advancedHeading: "Advanced privacy & safety",
    advancedDescription:
      "Folder isolation, outbound rules, semantic review, and private search.",
  },
  resilience: {
    memoryLoadError:
      "Memory could not be loaded. Check the service status and try again.",
    deviceLocal: "Local model available",
    deviceCloud: "Cloud available",
    deviceOffline: "Cloud unavailable",
  },
  aboutMarkdown: `# About ECHO AI

> **From Open Source, Back to Open Source**

ECHO AI is an open-source **super-agent harness** that coordinates **agents**, **memory**, and **safe execution environments** to complete complex work with extensible skills.

---

## Core features

* **Skills and tools**: Built-in and extensible capabilities for coding, research, automation, and more.
* **Agent collaboration**: Breaks complex work into focused tasks and brings the results back together.
* **Safe execution**: Runs code and works with files in controlled environments.
* **Context management**: Keeps long tasks focused through isolation and summarization.
* **Long-term memory**: Preserves useful preferences, context, and conversation history.

---

## Project links

* [GitHub repository](https://github.com/dengdenghua/echo-ai)
* [Project site](https://github.com/dengdenghua/echo-ai)
* [Report an issue](https://github.com/dengdenghua/echo-ai/issues)

## License

ECHO AI is open source and distributed under the **Apache License 2.0**.

---

## Acknowledgments

Thank you to the open-source projects and contributors who make ECHO AI possible, including [React](https://react.dev/), [Vite](https://vite.dev/), [FastAPI](https://fastapi.tiangolo.com/), [shadcn/ui](https://ui.shadcn.com/), and [SToneX](https://github.com/stonexer).

Special thanks to [Daniel Walnut](https://github.com/hetaoBackend/) and [Henry Li](https://github.com/magiccube/) for their vision and dedication.
`,
};

const jaJP: SettingsPagesCopy = {
  dialog: {
    tools: "ツールと連携",
    automationSecurity: "自動化とセキュリティ",
    coding: "コーディング",
    codingDescription:
      "コーディングワークフロー、プロジェクト連携、実行環境、並列ワークツリーを管理します。",
    browserAutomation: "ブラウザ自動化",
    desktopAutomation: "デスクトップ自動化",
    computerControl: "コンピュータ操作と安全",
    computerControlDescription: "ブラウザ制御、デスクトップ権限、実行サンドボックスを一元管理します。",
    groupAccount: "アカウントとプラン",
    groupWorkspace: "体験とワークフロー",
    groupCapabilities: "機能とセキュリティ",
    groupSystem: "サポートと診断",
    groupAdvanced: "詳細設定",
  },
  conversation: {
    description:
      "会話に表示する実行過程の詳細度と文字サイズを設定します。表示段階は見た目のみを変更し、エージェントの動作には影響しません。",
    sendShortcutTitle: "送信ショートカット",
    sendShortcutDescription:
      "Shift + Enter は常に改行を挿入します。Ctrl / ⌘ + Enter での送信も選択できます。",
  },
  account: {
    description: "プロフィール、ログイン方法、アカウントのプライバシーを管理します。",
  },
  subscription: {
    description: "現在のプラン、クレジット残高、請求設定を確認します。",
  },
  general: {
    description: "テーマ、配色、壁紙、言語、表示密度をカスタマイズします。",
  },
  about: {
    tagline: "オープンソースから生まれ、オープンソースへ還元する · Apache License 2.0。",
    technicalInfo: "技術情報",
  },
  notification: {
    onlyUnfocusedTitle: "非フォーカス時のみ通知",
    onlyUnfocusedDescription:
      "ECHO AI を閲覧中はシステム通知を表示しません（テスト通知を除く）。",
    recheckPermission: "通知権限を再確認",
  },
  personalSpace: {
    title: "個人スペース",
    description: "個人スペースの場所とカスタム作業ルールを管理します。",
    workspace: "個人スペースフォルダー",
    workspaceDescription:
      "個人タスクの既定フォルダーを選択します。プロジェクトのフォルダーが優先されます。",
    roleFolderDescription:
      "ここはルートのみです。各ロールは名前付きの専用サブフォルダーを使い、画面では個人スペースと表示されます。",
    roleFolderDescriptionCompact:
      "ルートを選択すると、ロール別フォルダーが自動で作成されます。",
    chooseWorkspace: "フォルダーを選択",
    clearWorkspace: "個人スペースフォルダーをクリア",
    noWorkspace: "未設定（分離ワークスペースを使用）",
    chooseWorkspaceFailed: "フォルダーを選択できませんでした",
    instructions: "カスタム作業ルール",
    instructionsDescription:
      "個人スペースだけに適用され、接続済みプロジェクトには影響しません。",
    placeholder:
      "例：一次情報を優先する、成果物は outputs/ に置く、回答は簡潔にする…",
    count: (count) => `${count}/2000`,
  },
  privacy: {
    pageDescription: "個人スペースのフォルダー、製品アイデンティティ保護、安全ポリシーを管理します。",
    advancedHeading: "高度なプライバシーと安全性",
    advancedDescription:
      "フォルダー分離、送信ルール、意味審査、プライベート検索。",
  },
  resilience: {
    memoryLoadError:
      "メモリを読み込めませんでした。サービスの状態を確認して、もう一度お試しください。",
    deviceLocal: "ローカルモデル利用可",
    deviceCloud: "クラウド利用可",
    deviceOffline: "クラウド利用不可",
  },
  aboutMarkdown: `# ECHO AI について

> **オープンソースから生まれ、オープンソースへ還元する**

ECHO AI は、**エージェント、メモリ、安全な実行環境**を連携させ、拡張可能なスキルで複雑な作業を進めるオープンソースの**スーパーエージェント基盤**です。

---

## 主な機能

* **スキルとツール**：コーディング、調査、自動化などの機能を内蔵し、さらに拡張できます。
* **エージェント連携**：複雑な作業を明確なタスクに分け、結果をまとめます。
* **安全な実行**：管理された環境でコードを実行し、ファイルを扱います。
* **コンテキスト管理**：分離と要約により、長いタスクでも焦点を保ちます。
* **長期メモリ**：役立つ設定、背景情報、会話履歴を保持します。

---

## プロジェクトリンク

* [GitHub リポジトリ](https://github.com/dengdenghua/echo-ai)
* [プロジェクトサイト](https://github.com/dengdenghua/echo-ai)
* [問題を報告](https://github.com/dengdenghua/echo-ai/issues)

## ライセンス

ECHO AI は **Apache License 2.0** で公開されています。

---

## 謝辞

ECHO AI を支えるすべてのオープンソースプロジェクトと貢献者に感謝します。特に [React](https://react.dev/)、[Vite](https://vite.dev/)、[FastAPI](https://fastapi.tiangolo.com/)、[shadcn/ui](https://ui.shadcn.com/)、[SToneX](https://github.com/stonexer) に感謝します。

ビジョンと継続的な貢献を寄せてくださった [Daniel Walnut](https://github.com/hetaoBackend/) と [Henry Li](https://github.com/magiccube/) に、心より感謝します。
`,
};

const koKR: SettingsPagesCopy = {
  dialog: {
    tools: "도구 및 통합",
    automationSecurity: "자동화 및 보안",
    coding: "코딩",
    codingDescription:
      "코딩 워크플로우, 프로젝트 연결, 실행 환경 및 병렬 워크트리를 관리합니다.",
    browserAutomation: "브라우저 자동화",
    desktopAutomation: "데스크톱 자동화",
    computerControl: "컴퓨터 제어 및 보안",
    computerControlDescription: "브라우저 제어, 데스크톱 권한 및 실행 보안 경계를 한곳에서 관리합니다.",
    groupAccount: "계정 및 요금제",
    groupWorkspace: "경험 및 작업 방식",
    groupCapabilities: "기능 및 보안",
    groupSystem: "지원 및 진단",
    groupAdvanced: "고급",
  },
  conversation: {
    description:
      "대화에 표시되는 실행 과정 세부 수준과 채팅 글자 크기를 선택합니다. 표시 단계는 화면 표현만 바꾸며 에이전트 동작은 변경하지 않습니다.",
    sendShortcutTitle: "전송 단축키",
    sendShortcutDescription:
      "Shift + Enter는 항상 줄바꿈을 입력합니다. Ctrl / ⌘ + Enter 전송도 선택할 수 있습니다.",
  },
  account: {
    description: "프로필, 로그인 방식 및 계정 개인정보 설정을 관리합니다.",
  },
  subscription: {
    description: "현재 요금제, 크레딧 및 결제 옵션을 확인합니다.",
  },
  general: {
    description: "테마, 색상, 배경화면, 언어 및 화면 밀도를 설정합니다.",
  },
  about: {
    tagline: "오픈 소스에서 시작해 오픈 소스로 돌려드립니다 · Apache License 2.0.",
    technicalInfo: "기술 정보",
  },
  notification: {
    onlyUnfocusedTitle: "비활성 창일 때만 알림",
    onlyUnfocusedDescription:
      "ECHO AI를 보고 있는 동안에는 테스트 알림을 제외하고 시스템 알림을 띄우지 않습니다.",
    recheckPermission: "알림 권한 다시 확인",
  },
  personalSpace: {
    title: "개인 공간",
    description: "개인 공간 위치와 사용자 지정 작업 규칙을 관리합니다.",
    workspace: "개인 공간 폴더",
    workspaceDescription:
      "개인 작업의 기본 폴더를 선택합니다. 프로젝트 폴더가 우선됩니다.",
    roleFolderDescription:
      "이 폴더는 루트이며 역할마다 역할 이름의 전용 하위 폴더를 사용합니다. 화면에는 개인 공간으로 표시됩니다.",
    roleFolderDescriptionCompact:
      "루트를 선택하면 역할별 폴더 이름이 자동 지정됩니다.",
    chooseWorkspace: "폴더 선택",
    clearWorkspace: "개인 공간 폴더 지우기",
    noWorkspace: "설정 안 함(격리된 작업 공간 사용)",
    chooseWorkspaceFailed: "폴더를 선택할 수 없습니다",
    instructions: "사용자 지정 작업 규칙",
    instructionsDescription:
      "개인 공간에만 적용되며 연결된 프로젝트에는 영향을 주지 않습니다.",
    placeholder:
      "예: 1차 출처 우선, 결과물은 outputs/에 저장, 답변은 간결하게…",
    count: (count) => `${count}/2000`,
  },
  privacy: {
    pageDescription: "개인 공간 폴더, 제품 정체성 보호 및 보안 정책을 관리합니다.",
    advancedHeading: "고급 개인정보 보호 및 보안",
    advancedDescription:
      "폴더 격리, 전송 규칙, 의미 검사 및 비공개 검색.",
  },
  resilience: {
    memoryLoadError:
      "메모리를 불러오지 못했습니다. 서비스 상태를 확인한 뒤 다시 시도해 주세요.",
    deviceLocal: "로컬 모델 사용 가능",
    deviceCloud: "클라우드 사용 가능",
    deviceOffline: "클라우드 사용 불가",
  },
  aboutMarkdown: `# ECHO AI 소개

> **오픈 소스에서 시작해 오픈 소스로 돌려드립니다**

ECHO AI는 **에이전트, 메모리, 안전한 실행 환경**을 조율하고 확장 가능한 스킬로 복잡한 작업을 수행하는 오픈 소스 **슈퍼 에이전트 프레임워크**입니다.

---

## 핵심 기능

* **스킬과 도구**: 코딩, 조사, 자동화 등 기본 기능을 제공하며 계속 확장할 수 있습니다.
* **에이전트 협업**: 복잡한 작업을 명확한 단위로 나누고 결과를 하나로 모읍니다.
* **안전한 실행**: 통제된 환경에서 코드를 실행하고 파일을 다룹니다.
* **컨텍스트 관리**: 격리와 요약을 통해 긴 작업에서도 초점을 유지합니다.
* **장기 메모리**: 유용한 선호도, 배경 정보, 대화 기록을 보존합니다.

---

## 프로젝트 링크

* [GitHub 저장소](https://github.com/dengdenghua/echo-ai)
* [프로젝트 사이트](https://github.com/dengdenghua/echo-ai)
* [문제 신고](https://github.com/dengdenghua/echo-ai/issues)

## 라이선스

ECHO AI는 **Apache License 2.0**으로 공개됩니다.

---

## 감사의 말

ECHO AI를 가능하게 한 모든 오픈 소스 프로젝트와 기여자에게 감사드립니다. 특히 [React](https://react.dev/), [Vite](https://vite.dev/), [FastAPI](https://fastapi.tiangolo.com/), [shadcn/ui](https://ui.shadcn.com/), [SToneX](https://github.com/stonexer)에 감사드립니다.

비전과 꾸준한 헌신을 보여 주신 [Daniel Walnut](https://github.com/hetaoBackend/)과 [Henry Li](https://github.com/magiccube/)에게 특별히 감사드립니다.
`,
};

export function settingsPagesCopy(locale: string): SettingsPagesCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
