export interface WorkspaceDialogsCopy {
  common: {
    close: string;
  };
  executionNodes: {
    statuses: Record<string, string>;
    title: string;
    subtitle: string;
    scopeNote: string;
    sharedProjectLabel: string;
    chooseProject: string;
    noDeviceForProject: string;
    online: string;
    offlineQueueAvailable: string;
    roleLabel: string;
    chooseAvailableRole: string;
    taskInstructionsLabel: string;
    taskInstructionsPlaceholder: string;
    taskSavedNote: string;
    submitBackgroundTask: string;
    pinnedFiles: (count: number) => string;
    excludedEntries: (count: number) => string;
    attempts: string;
    resume: string;
    pause: string;
    cancelTask: string;
    download: string;
    deliveryApplied: string;
    applyDeliveryToProject: string;
    engineHistoryTitle: string;
    engineHistoryDesc: string;
    finished: string;
    stopExecution: string;
  };
  sharedSpaces: {
    title: string;
    subtitle: string;
    runtimeNote: string;
    previewSync: string;
    detach: string;
    syncCompleted: string;
    pendingChanges: string;
    localToShared: string;
    sharedToLocal: string;
    conflictPreserved: string;
    noEligibleChanges: string;
    excludedSummaryTitle: string;
    syncNonConflicting: string;
    attachSharedSpace: string;
    chooseConnectedDirectory: string;
    connectSharedDirectory: string;
    runTaskOnAnotherDevice: string;
  };
  approvalDialog: {
    acceptanceDesc: string;
    budgetDesc: string;
    defaultDesc: string;
    roleSources: Record<string, string>;
    stages: string;
    preparingRoles: string;
  };
}

const zhCN: WorkspaceDialogsCopy = {
  common: {
    close: "关闭",
  },
  executionNodes: {
    statuses: {
      queued: "排队",
      running: "执行中",
      waiting: "已暂停",
      interrupted: "等待接续",
      completed: "已交付",
      failed: "失败",
      cancelled: "已取消",
    },
    title: "设备上的后台任务",
    subtitle:
      "选择已接入的 ECHO AI 设备处理项目文件。任务保存在服务端，关闭窗口不会取消；选多台设备可在掉线后接续。",
    scopeNote:
      "当前入口用于文件读取、生成与编辑。提交会固定控制端项目文件的当前版本，接管和重试继续使用此版本；之后的修改需另建任务。控制端须能访问项目目录，并与至少一台执行设备保持在线。交付可下载或应用，原文件已改变时会保留冲突。",
    sharedProjectLabel: "共享项目",
    chooseProject: "选择项目",
    noDeviceForProject:
      "暂无设备提供这个项目。请在运行 ECHO AI 的设备上配置执行节点及该项目目录映射。",
    online: "在线",
    offlineQueueAvailable: "离线，可排队",
    roleLabel: "执行角色",
    chooseAvailableRole: "选择共同可用的角色",
    taskInstructionsLabel: "任务要求",
    taskInstructionsPlaceholder: "要处理哪些文件，交付什么结果…",
    taskSavedNote: "任务已保存，可关闭窗口。执行设备会领取并返回交付。",
    submitBackgroundTask: "提交后台任务",
    pinnedFiles: (count) =>
      `已固定提交时的 ${count} 个文件；接管继续使用此版本。`,
    excludedEntries: (count) => ` ${count} 项凭证、依赖或链接等已排除。`,
    attempts: "执行次数",
    resume: "接续",
    pause: "暂停",
    cancelTask: "取消任务",
    download: "下载",
    deliveryApplied: "交付已应用到共享项目。",
    applyDeliveryToProject: "应用交付到项目",
    engineHistoryTitle: "各引擎执行记录",
    engineHistoryDesc:
      "记录本地与设备上的引擎调用。执行结束只表示调用完成，交付是否合格仍需核验。",
    finished: "执行结束",
    stopExecution: "停止执行",
  },
  sharedSpaces: {
    title: "共享空间与同步",
    subtitle:
      "保留当前项目目录，追加共享目录作为同步目标。先预览，再双向同步；不传播删除，冲突文件不会被覆盖。",
    runtimeNote:
      "两边目录都须在当前 ECHO AI 执行设备上可访问。直接选择共享目录作为项目时，无须这一步复制同步。",
    previewSync: "预览同步",
    detach: "移除关联",
    syncCompleted: "本次同步完成",
    pendingChanges: "待同步差异",
    localToShared: "本地 → 共享",
    sharedToLocal: "共享 → 本地",
    conflictPreserved: "冲突，已保留",
    noEligibleChanges: "没有可自动同步的改动",
    excludedSummaryTitle: "已排除的依赖、配置和链接文件",
    syncNonConflicting: "同步无冲突文件",
    attachSharedSpace: "追加共享空间",
    chooseConnectedDirectory: "选择已接入的目录…",
    connectSharedDirectory: "接入共享目录",
    runTaskOnAnotherDevice: "在其他设备执行任务",
  },
  approvalDialog: {
    acceptanceDesc:
      "请对照验收标准审阅交付内容。批准仅记录本阶段验收，不自动启动下一阶段。",
    budgetDesc:
      "请核对费用上限。批准仅调整预算策略，不启动执行或付款。",
    defaultDesc:
      "请审阅方案后决定。只有你批准后，系统才会添加候选角色或推进对应阶段。",
    roleSources: {
      existing: "已有角色",
      hub: "从 HUB 添加",
      new: "待创建角色",
      human: "真人建议",
      supplier: "供应商建议",
    },
    stages: "参与阶段",
    preparingRoles: "正在准备角色…",
  },
};

const enUS: WorkspaceDialogsCopy = {
  common: {
    close: "Close",
  },
  executionNodes: {
    statuses: {},
    title: "Background tasks on devices",
    subtitle:
      "Process project files on connected Echo devices. Closing this window keeps tasks running. Select multiple devices for recovery.",
    scopeNote:
      "For file reading, generation and editing. Submission freezes the controller's current project files; recovery uses that same version. Later edits need a new task. The controller must have project access and stay online with an execution device. Download or apply deliveries; changed originals are preserved.",
    sharedProjectLabel: "Shared project",
    chooseProject: "Choose project",
    noDeviceForProject:
      "No device offers this project. Configure an execution node with this workspace mapping.",
    online: "Online",
    offlineQueueAvailable: "Offline, queue available",
    roleLabel: "Role",
    chooseAvailableRole: "Choose an available role",
    taskInstructionsLabel: "Task instructions",
    taskInstructionsPlaceholder: "Files to process and expected output…",
    taskSavedNote: "Task saved. You can close this window; a device will claim it.",
    submitBackgroundTask: "Submit background task",
    pinnedFiles: (count) =>
      `Pinned ${count} submitted files; recovery uses the same version.`,
    excludedEntries: (count) =>
      ` ${count} credential, dependency or linked entries excluded.`,
    attempts: "Attempts",
    resume: "Resume",
    pause: "Pause",
    cancelTask: "Cancel task",
    download: "Download",
    deliveryApplied: "Delivery applied to the shared project.",
    applyDeliveryToProject: "Apply delivery to project",
    engineHistoryTitle: "Engine execution history",
    engineHistoryDesc:
      "Engine invocations on this service. A finished invocation does not certify its deliverables.",
    finished: "Finished",
    stopExecution: "Stop execution",
  },
  sharedSpaces: {
    title: "Shared spaces & sync",
    subtitle:
      "Keep this project's directory and attach sync destinations. Preview before two-way sync. Deletions are not propagated; conflicts are not overwritten.",
    runtimeNote:
      "Both directories must be accessible on the connected Echo runtime. Projects opened directly on a shared mount need no copy sync.",
    previewSync: "Preview sync",
    detach: "Detach",
    syncCompleted: "Sync completed",
    pendingChanges: "Pending changes",
    localToShared: "Local → shared",
    sharedToLocal: "Shared → local",
    conflictPreserved: "Conflict, preserved",
    noEligibleChanges: "No changes eligible for automatic sync",
    excludedSummaryTitle: "Excluded dependencies, configuration and links",
    syncNonConflicting: "Sync non-conflicting files",
    attachSharedSpace: "Attach shared space",
    chooseConnectedDirectory: "Choose a connected directory…",
    connectSharedDirectory: "Connect shared directory",
    runTaskOnAnotherDevice: "Run a task on another device",
  },
  approvalDialog: {
    acceptanceDesc:
      "Review the deliverables against the acceptance criteria. Approval records acceptance only; it does not start the next stage.",
    budgetDesc:
      "Review the spending limit. Approval changes the budget policy only; it does not start execution or make a payment.",
    defaultDesc:
      "Review before deciding. Candidate roles are added or the requested stage advances only after approval.",
    roleSources: {
      existing: "Existing role",
      hub: "Add from HUB",
      new: "Create role",
      human: "Human proposal",
      supplier: "Supplier proposal",
    },
    stages: "Stages",
    preparingRoles: "Preparing roles…",
  },
};

const jaJP: WorkspaceDialogsCopy = {
  common: {
    close: "閉じる",
  },
  executionNodes: {
    statuses: {
      queued: "待機中",
      running: "実行中",
      waiting: "一時停止",
      interrupted: "再開待ち",
      completed: "完了",
      failed: "失敗",
      cancelled: "キャンセル済み",
    },
    title: "デバイス上のバックグラウンドタスク",
    subtitle:
      "接続済みの Echo デバイスでプロジェクトファイルを処理します。ウィンドウを閉じてもタスクは継続され、複数台選択すると切断後に引き継げます。",
    scopeNote:
      "ファイルの読み取り・生成・編集用です。送信時にコントローラー側の現在バージョンが固定され、引き継ぎや再試行でも同じバージョンを使用します。その後の変更には新しいタスクが必要です。",
    sharedProjectLabel: "共有プロジェクト",
    chooseProject: "プロジェクトを選択",
    noDeviceForProject:
      "このプロジェクトを提供しているデバイスはありません。実行ノードにディレクトリマッピングを設定してください。",
    online: "オンライン",
    offlineQueueAvailable: "オフライン（キュー可）",
    roleLabel: "実行ロール",
    chooseAvailableRole: "利用可能なロールを選択",
    taskInstructionsLabel: "タスク指示",
    taskInstructionsPlaceholder: "処理するファイルと期待する成果物…",
    taskSavedNote:
      "タスクを保存しました。ウィンドウを閉じても実行デバイスが処理を進めます。",
    submitBackgroundTask: "バックグラウンドタスクを送信",
    pinnedFiles: (count) =>
      `送信時の ${count} 件のファイルを固定しました。引き継ぎ時もこのバージョンを使用します。`,
    excludedEntries: (count) =>
      ` ${count} 件の認証情報・依存関係・リンク等は除外されました。`,
    attempts: "試行回数",
    resume: "再開",
    pause: "一時停止",
    cancelTask: "タスクをキャンセル",
    download: "ダウンロード",
    deliveryApplied: "成果物を共有プロジェクトに適用しました。",
    applyDeliveryToProject: "成果物をプロジェクトに適用",
    engineHistoryTitle: "エンジン実行履歴",
    engineHistoryDesc:
      "このサービスでのエンジン呼び出し履歴です。完了は成果物の妥当性を保証しません。",
    finished: "完了",
    stopExecution: "実行を停止",
  },
  sharedSpaces: {
    title: "共有スペースと同期",
    subtitle:
      "現在のプロジェクトディレクトリを保持したまま同期先を追加します。プレビュー後に双方向同期し、削除の伝播や競合ファイルの上書きは行いません。",
    runtimeNote:
      "双方のディレクトリが接続中の Echo ランタイムからアクセス可能である必要があります。共有マウントを直接開いている場合は同期不要です。",
    previewSync: "同期をプレビュー",
    detach: "関連付けを解除",
    syncCompleted: "同期完了",
    pendingChanges: "保留中の変更",
    localToShared: "ローカル → 共有",
    sharedToLocal: "共有 → ローカル",
    conflictPreserved: "競合（保持済み）",
    noEligibleChanges: "自動同期できる変更はありません",
    excludedSummaryTitle: "除外された依存関係・設定・リンクファイル",
    syncNonConflicting: "競合のないファイルを同期",
    attachSharedSpace: "共有スペースを追加",
    chooseConnectedDirectory: "接続済みディレクトリを選択…",
    connectSharedDirectory: "共有ディレクトリを接続",
    runTaskOnAnotherDevice: "別デバイスでタスクを実行",
  },
  approvalDialog: {
    acceptanceDesc:
      "検収基準に沿って成果物を確認してください。承認はこの段階の検収のみを記録し、次の段階は自動開始しません。",
    budgetDesc:
      "上限金額を確認してください。承認は予算ポリシーのみを変更し、実行や支払いは開始しません。",
    defaultDesc:
      "内容を確認して判断してください。承認後にのみ候補ロールの追加や段階の進行が行われます。",
    roleSources: {
      existing: "既存ロール",
      hub: "HUB から追加",
      new: "新規ロール作成",
      human: "人的提案",
      supplier: "サプライヤー提案",
    },
    stages: "参加フェーズ",
    preparingRoles: "ロールを準備中…",
  },
};

const koKR: WorkspaceDialogsCopy = {
  common: {
    close: "닫기",
  },
  executionNodes: {
    statuses: {
      queued: "대기 중",
      running: "실행 중",
      waiting: "일시 중지",
      interrupted: "재개 대기",
      completed: "전달 완료",
      failed: "실패",
      cancelled: "취소됨",
    },
    title: "기기의 백그라운드 작업",
    subtitle:
      "연결된 Echo 기기에서 프로젝트 파일을 처리합니다. 창을 닫아도 작업은 유지되며 여러 기기를 선택하면 연결 끊김 후 인계할 수 있습니다.",
    scopeNote:
      "파일 읽기, 생성 및 편집용입니다. 제출 시 현재 프로젝트 파일 버전이 고정되며 인계 및 재시도에도 동일 버전을 사용합니다. 이후 수정은 새 작업이 필요합니다.",
    sharedProjectLabel: "공유 프로젝트",
    chooseProject: "프로젝트 선택",
    noDeviceForProject:
      "이 프로젝트를 제공하는 기기가 없습니다. 실행 노드에서 해당 작업 공간 매핑을 설정하세요.",
    online: "온라인",
    offlineQueueAvailable: "오프라인, 대기열 가능",
    roleLabel: "실행 역할",
    chooseAvailableRole: "사용 가능한 역할 선택",
    taskInstructionsLabel: "작업 지시",
    taskInstructionsPlaceholder: "처리할 파일과 기대 결과…",
    taskSavedNote:
      "작업이 저장되었습니다. 창을 닫아도 실행 기기가 작업을 가져가 처리합니다.",
    submitBackgroundTask: "백그라운드 작업 제출",
    pinnedFiles: (count) =>
      `제출 시점의 파일 ${count}개를 고정했습니다. 인계 시에도 이 버전을 사용합니다.`,
    excludedEntries: (count) =>
      ` 인증 정보, 종속성 또는 링크 등 ${count}개 항목은 제외되었습니다.`,
    attempts: "시도 횟수",
    resume: "재개",
    pause: "일시 중지",
    cancelTask: "작업 취소",
    download: "다운로드",
    deliveryApplied: "결과물을 공유 프로젝트에 적용했습니다.",
    applyDeliveryToProject: "결과물을 프로젝트에 적용",
    engineHistoryTitle: "엔진 실행 기록",
    engineHistoryDesc:
      "이 서비스에서의 엔진 호출 기록입니다. 종료는 호출 완료만 의미하며 결과물 검증을 대체하지 않습니다.",
    finished: "완료",
    stopExecution: "실행 중지",
  },
  sharedSpaces: {
    title: "공유 공간 및 동기화",
    subtitle:
      "현재 프로젝트 디렉터리를 유지한 채 동기화 대상을 연결합니다. 미리보기 후 양방향 동기화하며 삭제 전파와 충돌 덮어쓰기를 하지 않습니다.",
    runtimeNote:
      "양쪽 디렉터리 모두 연결된 Echo 런타임에서 접근 가능해야 합니다. 공유 마운트를 직접 프로젝트로 열면 복사 동기화가 필요 없습니다.",
    previewSync: "동기화 미리보기",
    detach: "연결 해제",
    syncCompleted: "동기화 완료",
    pendingChanges: "대기 중인 변경",
    localToShared: "로컬 → 공유",
    sharedToLocal: "공유 → 로컬",
    conflictPreserved: "충돌, 보존됨",
    noEligibleChanges: "자동 동기화 가능한 변경 사항이 없습니다",
    excludedSummaryTitle: "제외된 종속성, 설정 및 링크 파일",
    syncNonConflicting: "충돌 없는 파일 동기화",
    attachSharedSpace: "공유 공간 연결",
    chooseConnectedDirectory: "연결된 디렉터리 선택…",
    connectSharedDirectory: "공유 디렉터리 연결",
    runTaskOnAnotherDevice: "다른 기기에서 작업 실행",
  },
  approvalDialog: {
    acceptanceDesc:
      "검수 기준에 맞춰 결과물을 검토하세요. 승인은 이번 단계 검수만 기록하며 다음 단계를 자동으로 시작하지 않습니다.",
    budgetDesc:
      "비용 상한을 확인하세요. 승인은 예산 정책만 변경하며 실행이나 결제를 시작하지 않습니다.",
    defaultDesc:
      "결정 전 내용을 검토하세요. 승인한 후에만 후보 역할 추가 또는 해당 단계 진행이 이루어집니다.",
    roleSources: {
      existing: "기존 역할",
      hub: "HUB에서 추가",
      new: "새 역할 생성",
      human: "사람 제안",
      supplier: "공급자 제안",
    },
    stages: "참여 단계",
    preparingRoles: "역할 준비 중…",
  },
};

export function workspaceDialogsCopy(locale: string): WorkspaceDialogsCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
