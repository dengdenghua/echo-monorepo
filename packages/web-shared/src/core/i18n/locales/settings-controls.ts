import { normalizeLocale, type Locale } from "../locale";
import type { VaultCredentialKind } from "../../settings/credential-vault-api";

export interface SettingsControlsCopy {
  credentialVault: string;
  vaultSummary: string;
  companionPositionReset: string;
  companionRefreshed: string;
  companionTitle: string;
  companionWindowDescription: string;
  companionDescription: string;
  showCompanion: string;
  refreshCompanion: string;
  resetCompanion: string;
  handleCopied: (handle: string) => string;
  credentialSaved: (handle: string) => string;
  credentialRemoved: (label: string) => string;
  vaultTitle: string;
  vaultDescription: string;
  addCredential: string;
  credentialLabel: string;
  credentialExample: string;
  credentialKind: string;
  allowedDomain: string;
  credentialUsername: string;
  credentialSecret: string;
  savingCredential: string;
  saveCredential: string;
  storedHandles: (count: number) => string;
  loadingCredentials: string;
  loadCredentialsError: string;
  emptyCredentials: string;
  copyHandle: string;
  removeCredential: (label: string) => string;
  allMemory: string;
  filterMemory: string;
  supersededCount: (count: number) => string;
  pinnedMemory: string;
  superseded: string;
  memoryHits: (count: number) => string;
  unpinRule: string;
  pinRule: string;
  goals: string;
  people: string;
  preferences: string;
  osOnlyUnfocused: string;
  coding: string;
  codingDescription: string;
  companionShown: string;
  companionHidden: string;
  companionEnabled: string;
  companionDisabled: string;
  credentialKinds: Record<VaultCredentialKind, string>;
  pinRuleAria: (preview: string) => string;
  unpinRuleAria: (preview: string) => string;
  loadingSettings: string;
  osIntroduction: string;
}

const zhCN: SettingsControlsCopy = {
  credentialVault: "凭据保险箱",
  vaultSummary: "把密码与 Token 转为受域名约束的 vault:// 句柄，模型不接触明文。",
  companionPositionReset: "已重置小怪兽默认位置",
  companionRefreshed: "已刷新桌面小怪兽状态",
  companionTitle: "桌面小怪兽（伴侣）",
  companionWindowDescription: "管理独立桌面悬浮伴侣窗体与实时状态刷新。",
  companionDescription: "控制界面右下角伴侣是否显示，或将其恢复到默认安全位置。",
  showCompanion: "显示桌面小怪兽（伴侣）",
  refreshCompanion: "刷新小怪兽状态",
  resetCompanion: "重置小怪兽位置",
  handleCopied: (handle) => `已复制句柄 ${handle}`,
  credentialSaved: (handle) => `已加密存入保险箱，引用句柄：${handle}`,
  credentialRemoved: (label) => `已移除凭据「${label}」`,
  vaultTitle: "零明文暴露凭据保险箱（Vault Handle 隔离）",
  vaultDescription: "在对话框中只需提及 `vault://...` 句柄，模型全程看不到明文密码；仅在匹配限定域名时由底层运行时安全注入。",
  addCredential: "新增受保护凭据",
  credentialLabel: "凭据名称",
  credentialExample: "例如：GitHub PAT / 公司内网登录",
  credentialKind: "凭据类型",
  allowedDomain: "限定域名（强烈建议）",
  credentialUsername: "用户名 / 邮箱（可选）",
  credentialSecret: "密码或令牌明文（提交后即加密不可回显）",
  savingCredential: "加密保存中…",
  saveCredential: "加密存入",
  storedHandles: (count) => `已保存句柄（${count}）`,
  loadingCredentials: "正在读取凭据保险箱…",
  loadCredentialsError: "暂时无法读取凭据保险箱",
  emptyCredentials: "暂未存入任何凭据。添加后可通过 vault:// 句柄让助手安全代填或调用接口。",
  copyHandle: "复制句柄",
  removeCredential: (label) => `移除 ${label}`,
  allMemory: "全部记忆",
  filterMemory: "按记忆层级筛选",
  supersededCount: (count) => `已替代 (${count})`,
  pinnedMemory: "L0 铁律",
  superseded: "已被新记忆替代",
  memoryHits: (count) => `引用 ${count} 次`,
  unpinRule: "取消置顶规则",
  pinRule: "设为置顶规则",
  goals: "目标与承诺",
  people: "人物与项目",
  preferences: "长期偏好",
  osOnlyUnfocused: "正在查看 ECHO OS 时不弹出系统通知，测试通知除外。",
  coding: "编码与工作树",
  codingDescription: "管理编码工作流、项目连接、执行环境与并行工作树。",
  companionShown: "已显示桌面小怪兽",
  companionHidden: "已隐藏桌面小怪兽",
  companionEnabled: "已开启桌面悬浮小怪兽",
  companionDisabled: "已关闭桌面悬浮小怪兽",
  credentialKinds: {"login":"网站登录账号","api_token":"API 令牌","header":"请求头密钥","cookie":"会话 Cookie"},
  pinRuleAria: (preview) => `设为置顶规则: ${preview}`,
  unpinRuleAria: (preview) => `取消置顶: ${preview}`,
  loadingSettings: "正在加载设置",
  osIntroduction: "ECHO OS 是面向个人设备与家庭主机的**智能体操作系统**，集成桌面与电视娱乐模式，协同**智能体、记忆与安全执行环境**，结合可扩展技能完成复杂工作。",
};

const enUS: SettingsControlsCopy = {
  credentialVault: "Credential Vault",
  vaultSummary: "Store scoped secrets as vault:// handles isolated from model prompts.",
  companionPositionReset: "Companion position reset",
  companionRefreshed: "Companion refreshed",
  companionTitle: "Desktop Companion",
  companionWindowDescription: "Manage the floating desktop companion window and refresh its state.",
  companionDescription: "Show or hide the screen companion, or reset it to its default safe spot.",
  showCompanion: "Show Desktop Companion",
  refreshCompanion: "Refresh companion",
  resetCompanion: "Reset companion position",
  handleCopied: (handle) => `Copied handle ${handle}`,
  credentialSaved: (handle) => `Encrypted in vault as ${handle}`,
  credentialRemoved: (label) => `Removed ${label}`,
  vaultTitle: "Zero-Plaintext Credential Vault",
  vaultDescription: "Models only reference `vault://...` handles. Plaintext secrets stay encrypted at rest and are injected strictly on matching domains by the runtime.",
  addCredential: "Add protected credential",
  credentialLabel: "Label",
  credentialExample: "e.g. GitHub PAT",
  credentialKind: "Type",
  allowedDomain: "Allowed domain",
  credentialUsername: "Username / Email (optional)",
  credentialSecret: "Secret / Password",
  savingCredential: "Saving…",
  saveCredential: "Save to Vault",
  storedHandles: (count) => `Stored vault handles (${count})`,
  loadingCredentials: "Loading vault entries…",
  loadCredentialsError: "Failed to load vault entries",
  emptyCredentials: "No credentials stored yet. Add one to reference via vault:// handles.",
  copyHandle: "Copy handle",
  removeCredential: (label) => `Delete ${label}`,
  allMemory: "All",
  filterMemory: "Filter memory tier",
  supersededCount: (count) => `Superseded (${count})`,
  pinnedMemory: "L0 Pinned",
  superseded: "Superseded",
  memoryHits: (count) => `Hits ${count}`,
  unpinRule: "Unpin rule",
  pinRule: "Pin rule",
  goals: "Goals & Commitments",
  people: "People & Projects",
  preferences: "Preferences",
  osOnlyUnfocused: "Suppress notifications while viewing ECHO OS, except test notifications.",
  coding: "Coding",
  codingDescription: "Manage coding workflows, project connections, execution environments, and parallel worktrees.",
  companionShown: "Desktop companion shown",
  companionHidden: "Desktop companion hidden",
  companionEnabled: "Desktop companion enabled",
  companionDisabled: "Desktop companion disabled",
  credentialKinds: {"login":"Web Login","api_token":"API Token","header":"HTTP Header","cookie":"Session Cookie"},
  pinRuleAria: (preview) => `Pin rule: ${preview}`,
  unpinRuleAria: (preview) => `Unpin rule: ${preview}`,
  loadingSettings: "Loading settings",
  osIntroduction: "ECHO OS is an **Agent operating system** for personal devices and home hosts. It combines desktop and TV modes with **agents**, **memory**, and **safe execution environments** to complete complex work with extensible skills.",
};

const jaJP: SettingsControlsCopy = {
  credentialVault: "認証情報の保管庫",
  vaultSummary: "パスワードやトークンをドメイン限定の vault:// ハンドルで管理し、モデルに平文を渡しません。",
  companionPositionReset: "コンパニオンの位置を初期化しました",
  companionRefreshed: "コンパニオンの状態を更新しました",
  companionTitle: "デスクトップコンパニオン",
  companionWindowDescription: "独立したフローティングウィンドウを管理し、コンパニオンの状態を更新します。",
  companionDescription: "画面右下のコンパニオンの表示を切り替えたり、既定の位置に戻したりします。",
  showCompanion: "デスクトップコンパニオンを表示",
  refreshCompanion: "コンパニオンの状態を更新",
  resetCompanion: "コンパニオンの位置をリセット",
  handleCopied: (handle) => `ハンドル ${handle} をコピーしました`,
  credentialSaved: (handle) => `保管庫に暗号化して保存しました。ハンドルは ${handle} です。`,
  credentialRemoved: (label) => `認証情報「${label}」を削除しました`,
  vaultTitle: "平文を公開しない認証情報保管庫",
  vaultDescription: "チャットでは `vault://...` ハンドルだけを指定します。パスワードは暗号化して保存され、モデルには渡らず、一致するドメインでのみランタイムが入力します。",
  addCredential: "保護する認証情報を追加",
  credentialLabel: "認証情報の名前",
  credentialExample: "例：GitHub PAT、社内サイト用アカウント",
  credentialKind: "認証情報の種類",
  allowedDomain: "許可するドメイン（指定を強く推奨）",
  credentialUsername: "ユーザー名 / メール（任意）",
  credentialSecret: "パスワードまたはトークン（保存後は再表示不可）",
  savingCredential: "暗号化して保存中…",
  saveCredential: "保管庫に保存",
  storedHandles: (count) => `保存済みのハンドル（${count}）`,
  loadingCredentials: "認証情報を読み込み中…",
  loadCredentialsError: "認証情報を読み込めません",
  emptyCredentials: "認証情報はまだありません。追加すると vault:// ハンドルを使って安全に自動入力や API 呼び出しを行えます。",
  copyHandle: "ハンドルをコピー",
  removeCredential: (label) => `${label} を削除`,
  allMemory: "すべての記憶",
  filterMemory: "記憶の分類で絞り込む",
  supersededCount: (count) => `置き換え済み（${count}）`,
  pinnedMemory: "L0 固定ルール",
  superseded: "新しい記憶に置き換え済み",
  memoryHits: (count) => `参照 ${count} 回`,
  unpinRule: "ルールの固定を解除",
  pinRule: "ルールを固定",
  goals: "目標と約束",
  people: "人物とプロジェクト",
  preferences: "長期的な好み",
  osOnlyUnfocused: "ECHO OS を表示中は、テスト通知を除いてシステム通知を表示しません。",
  coding: "コーディングとワークツリー",
  codingDescription: "コーディングの手順、プロジェクト接続、実行環境、並行作業用ワークツリーを管理します。",
  companionShown: "コンパニオンを表示しました",
  companionHidden: "コンパニオンを非表示にしました",
  companionEnabled: "デスクトップコンパニオンを有効にしました",
  companionDisabled: "デスクトップコンパニオンを無効にしました",
  credentialKinds: {"login":"ウェブサイトのログイン情報","api_token":"API トークン","header":"HTTP ヘッダー","cookie":"セッション Cookie"},
  pinRuleAria: (preview) => `ルールを固定：${preview}`,
  unpinRuleAria: (preview) => `ルールの固定を解除：${preview}`,
  loadingSettings: "設定を読み込み中",
  osIntroduction: "ECHO OS は個人デバイスとホームサーバー向けの**エージェント OS** です。デスクトップと TV モードに加え、**エージェント、メモリ、安全な実行環境**を連携させ、拡張可能なスキルで複雑な作業を進めます。",
};

const koKR: SettingsControlsCopy = {
  credentialVault: "자격 증명 보관함",
  vaultSummary: "비밀번호와 토큰을 도메인이 제한된 vault:// 핸들로 저장하여 모델에 원문을 노출하지 않습니다.",
  companionPositionReset: "동반자의 위치를 초기화했습니다",
  companionRefreshed: "동반자 상태를 새로 고쳤습니다",
  companionTitle: "데스크톱 동반자",
  companionWindowDescription: "데스크톱에 떠 있는 동반자 창을 관리하고 상태를 새로 고칩니다.",
  companionDescription: "화면 오른쪽 아래의 동반자를 표시하거나 숨기고 위치를 기본값으로 되돌립니다.",
  showCompanion: "데스크톱 동반자 표시",
  refreshCompanion: "동반자 상태 새로 고침",
  resetCompanion: "동반자 위치 초기화",
  handleCopied: (handle) => `핸들 ${handle}을 복사했습니다`,
  credentialSaved: (handle) => `보관함에 암호화하여 저장했습니다. 참조 핸들은 ${handle}입니다.`,
  credentialRemoved: (label) => `자격 증명 ‘${label}’을 삭제했습니다`,
  vaultTitle: "원문을 노출하지 않는 자격 증명 보관함",
  vaultDescription: "채팅에서 `vault://...` 핸들만 사용하세요. 비밀번호는 암호화하여 저장하며 모델에는 노출되지 않습니다. 런타임이 일치하는 도메인에서만 입력합니다.",
  addCredential: "보호할 자격 증명 추가",
  credentialLabel: "자격 증명 이름",
  credentialExample: "예: GitHub PAT, 사내망 로그인",
  credentialKind: "자격 증명 유형",
  allowedDomain: "허용할 도메인(설정 권장)",
  credentialUsername: "사용자 이름 / 이메일(선택)",
  credentialSecret: "비밀번호 또는 토큰(저장 후 다시 볼 수 없음)",
  savingCredential: "암호화하여 저장 중…",
  saveCredential: "보관함에 저장",
  storedHandles: (count) => `저장된 핸들(${count}개)`,
  loadingCredentials: "자격 증명 불러오는 중…",
  loadCredentialsError: "자격 증명을 불러오지 못했습니다",
  emptyCredentials: "저장된 자격 증명이 없습니다. 추가하면 vault:// 핸들을 사용해 안전하게 자동 입력하거나 API를 호출할 수 있습니다.",
  copyHandle: "핸들 복사",
  removeCredential: (label) => `${label} 삭제`,
  allMemory: "모든 기억",
  filterMemory: "기억 분류별 필터",
  supersededCount: (count) => `대체됨(${count}개)`,
  pinnedMemory: "L0 고정 규칙",
  superseded: "새 기억으로 대체됨",
  memoryHits: (count) => `참조 ${count}회`,
  unpinRule: "규칙 고정 해제",
  pinRule: "규칙 고정",
  goals: "목표와 약속",
  people: "인물 및 프로젝트",
  preferences: "장기 선호 사항",
  osOnlyUnfocused: "ECHO OS를 보는 동안에는 테스트 알림을 제외한 시스템 알림을 표시하지 않습니다.",
  coding: "코딩 및 작업 트리",
  codingDescription: "코딩 절차, 프로젝트 연결, 실행 환경 및 병렬 작업 트리를 관리합니다.",
  companionShown: "데스크톱 동반자를 표시했습니다",
  companionHidden: "데스크톱 동반자를 숨겼습니다",
  companionEnabled: "데스크톱 동반자를 켰습니다",
  companionDisabled: "데스크톱 동반자를 껐습니다",
  credentialKinds: {"login":"웹사이트 로그인","api_token":"API 토큰","header":"HTTP 헤더","cookie":"세션 쿠키"},
  pinRuleAria: (preview) => `규칙 고정: ${preview}`,
  unpinRuleAria: (preview) => `규칙 고정 해제: ${preview}`,
  loadingSettings: "설정 불러오는 중",
  osIntroduction: "ECHO OS는 개인 기기와 홈 서버를 위한 **에이전트 운영체제**입니다. 데스크톱과 TV 모드를 통합하고 **에이전트, 메모리, 안전한 실행 환경**을 조율하여 확장 가능한 스킬로 복잡한 작업을 수행합니다.",
};

const messages: Record<Locale, SettingsControlsCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function settingsControlsCopy(locale: string): SettingsControlsCopy {
  return messages[normalizeLocale(locale)];
}
