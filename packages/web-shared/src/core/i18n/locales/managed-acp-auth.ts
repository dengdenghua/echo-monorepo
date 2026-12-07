export interface ManagedAcpAuthCopy {
  sectionTitle: string;
  sectionHint: string;
  statusAuthenticatedOAuth: string;
  statusAuthenticatedKey: string;
  statusAuthenticatedEnv: string;
  statusUnauthenticated: string;
  refreshStatus: string;
  oauthLoginBtn: string;
  oauthLaunching: string;
  oauthNotSupported: string;
  apiKeyLabel: (envVar: string) => string;
  apiKeySavedBadge: (masked: string) => string;
  apiKeySaveBtn: string;
  apiKeyUpdateBtn: string;
  apiKeyClearBtn: string;
  apiKeySavedToast: string;
  apiKeyClearedToast: string;
  apiKeyEmptyError: string;
  sourceLabel: string;
  rowAuthReadyOAuth: string;
  rowAuthReadyKey: string;
  rowAuthMissing: string;
  menuAuthAction: string;
  adminOnlyHint: string;
}

const zhCN: ManagedAcpAuthCopy = {
  sectionTitle: "账号与认证",
  sectionHint: "支持走官方订阅账号直登，或配置环境变量密钥。",
  statusAuthenticatedOAuth: "已通过官方账号登录",
  statusAuthenticatedKey: "已配置 API 密钥",
  statusAuthenticatedEnv: "已检测到系统环境变量",
  statusUnauthenticated: "未登录 / 未配置密钥",
  refreshStatus: "刷新状态",
  oauthLoginBtn: "打开官方账号登录",
  oauthLaunching: "正在打开登录终端…",
  oauthNotSupported: "该引擎仅支持 API 密钥认证",
  apiKeyLabel: (envVar) => `API 密钥（${envVar}）`,
  apiKeySavedBadge: (masked) => `当前已保存：${masked}`,
  apiKeySaveBtn: "保存密钥",
  apiKeyUpdateBtn: "更新密钥",
  apiKeyClearBtn: "清除密钥",
  apiKeySavedToast: "API 密钥已保存",
  apiKeyClearedToast: "已清除已保存的 API 密钥",
  apiKeyEmptyError: "请输入有效的 API 密钥",
  sourceLabel: "凭据来源",
  rowAuthReadyOAuth: "已登录官方账号",
  rowAuthReadyKey: "已配置密钥",
  rowAuthMissing: "待登录/配密钥",
  menuAuthAction: "账号与登录",
  adminOnlyHint: "仅本机管理员可修改认证配置。",
};

const enUS: ManagedAcpAuthCopy = {
  sectionTitle: "Account & Authentication",
  sectionHint: "Sign in with an official subscription account or configure an API key.",
  statusAuthenticatedOAuth: "Signed in with official account",
  statusAuthenticatedKey: "API key configured",
  statusAuthenticatedEnv: "Detected from environment",
  statusUnauthenticated: "Not signed in",
  refreshStatus: "Refresh",
  oauthLoginBtn: "Sign in with official account",
  oauthLaunching: "Opening login terminal…",
  oauthNotSupported: "API key only for this engine",
  apiKeyLabel: (envVar) => `API key (${envVar})`,
  apiKeySavedBadge: (masked) => `Saved: ${masked}`,
  apiKeySaveBtn: "Save key",
  apiKeyUpdateBtn: "Update key",
  apiKeyClearBtn: "Clear key",
  apiKeySavedToast: "API key saved",
  apiKeyClearedToast: "Saved API key cleared",
  apiKeyEmptyError: "Please enter a valid API key",
  sourceLabel: "Credential source",
  rowAuthReadyOAuth: "Account linked",
  rowAuthReadyKey: "Key saved",
  rowAuthMissing: "Needs auth",
  menuAuthAction: "Account & login",
  adminOnlyHint: "Only local administrators can update authentication settings.",
};

const jaJP: ManagedAcpAuthCopy = {
  sectionTitle: "アカウントと認証",
  sectionHint: "公式サブスクリプションアカウントでログインするか、API キーを設定します。",
  statusAuthenticatedOAuth: "公式アカウントでログイン済み",
  statusAuthenticatedKey: "API キー設定済み",
  statusAuthenticatedEnv: "環境変数から検出済み",
  statusUnauthenticated: "未ログイン / 未設定",
  refreshStatus: "状態を更新",
  oauthLoginBtn: "公式アカウントでログイン",
  oauthLaunching: "ログイン端末を起動中…",
  oauthNotSupported: "このエンジンは API キー認証のみ対応しています",
  apiKeyLabel: (envVar) => `API キー (${envVar})`,
  apiKeySavedBadge: (masked) => `保存済み: ${masked}`,
  apiKeySaveBtn: "キーを保存",
  apiKeyUpdateBtn: "キーを更新",
  apiKeyClearBtn: "キーを削除",
  apiKeySavedToast: "API キーを保存しました",
  apiKeyClearedToast: "保存済みの API キーを削除しました",
  apiKeyEmptyError: "有効な API キーを入力してください",
  sourceLabel: "認証元",
  rowAuthReadyOAuth: "ログイン済み",
  rowAuthReadyKey: "キー設定済み",
  rowAuthMissing: "未認証",
  menuAuthAction: "アカウントとログイン",
  adminOnlyHint: "認証設定を変更できるのはローカル管理者のみです。",
};

const koKR: ManagedAcpAuthCopy = {
  sectionTitle: "계정 및 인증",
  sectionHint: "공식 구독 계정으로 로그인하거나 API 키를 설정하세요.",
  statusAuthenticatedOAuth: "공식 계정 로그인됨",
  statusAuthenticatedKey: "API 키 설정됨",
  statusAuthenticatedEnv: "환경 변수에서 감지됨",
  statusUnauthenticated: "로그인/키 미설정",
  refreshStatus: "새로고침",
  oauthLoginBtn: "공식 계정으로 로그인",
  oauthLaunching: "로그인 터미널 여는 중…",
  oauthNotSupported: "이 엔진은 API 키 인증만 지원합니다",
  apiKeyLabel: (envVar) => `API 키 (${envVar})`,
  apiKeySavedBadge: (masked) => `저장됨: ${masked}`,
  apiKeySaveBtn: "키 저장",
  apiKeyUpdateBtn: "키 업데이트",
  apiKeyClearBtn: "키 삭제",
  apiKeySavedToast: "API 키가 저장되었습니다",
  apiKeyClearedToast: "저장된 API 키를 삭제했습니다",
  apiKeyEmptyError: "유효한 API 키를 입력하세요",
  sourceLabel: "인증 출처",
  rowAuthReadyOAuth: "계정 연동됨",
  rowAuthReadyKey: "키 설정됨",
  rowAuthMissing: "인증 필요",
  menuAuthAction: "계정 및 로그인",
  adminOnlyHint: "로컬 관리자만 인증 설정을 변경할 수 있습니다.",
};

export function managedAcpAuthCopy(locale: string): ManagedAcpAuthCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}
