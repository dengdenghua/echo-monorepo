export function modelSourceCopy(locale: string) {
  return locale.startsWith("zh")
    ? {
        official: "CodeBuddy 官方积分",
        antigravityOfficial: "Google Antigravity CLI",
        dshOfficial: "DeepSeek Harness",
        acpOfficial: "自定义 ACP",
        modelSourceLabel: "模型来源",
        codebuddySettingsDescription: "官方账号授权与积分用量",
        antigravitySettingsDescription: "Google Antigravity CLI (agy) 授权与模型目录",
        dshSettingsDescription: "DeepSeek Harness (dsh) API Key / 账号与模型目录",
        subscription: "Codex 订阅",
        api: "Codex API",
        manage: "管理模型与账号",
        failed: "保存模型选择失败，请重试",
        loading: "正在读取模型",
        unavailable: "部分模型来源暂不可用",
        default: "默认模型",
        noModels: "暂无可选模型",
        codexEmpty:
          "Codex 尚未连接账号，登录 ChatGPT 或配置 API Key 后即可使用。",
        opencodeEmpty:
          "OpenCode 尚未配置可用模型，请先连接 OpenCode Zen / Go 或添加自定义模型。",
        codebuddyEmpty:
          "未能读取 CodeBuddy 官方模型，请在“管理模型与账号”中刷新连接。",
        antigravityEmpty:
          "未能读取 Antigravity CLI (agy) 模型，请在下方一键安装或在“管理模型与账号”中检查登录状态。",
        dshEmpty:
          "未能读取 DeepSeek Harness (dsh) 模型，请在下方一键安装或在“管理模型与账号”中配置 API Key。",
        acpEmpty:
          "尚未配置可用的自定义 ACP 引擎，请前往 HUB「应用 → 执行引擎 → 自定义 ACP 引擎」添加并探测连通。",
      }
    : {
        official: "CodeBuddy credits",
        antigravityOfficial: "Google Antigravity CLI",
        dshOfficial: "DeepSeek Harness",
        acpOfficial: "Custom ACP",
        modelSourceLabel: "Model source",
        codebuddySettingsDescription:
          "Official account authorization and credits",
        antigravitySettingsDescription:
          "Google Antigravity CLI (agy) authorization and model catalog",
        dshSettingsDescription:
          "DeepSeek Harness (dsh) API key, account, and model catalog",
        subscription: "Codex subscription",
        api: "Codex API",
        manage: "Manage models and accounts",
        failed: "Could not save this selection. Retry.",
        loading: "Loading models",
        unavailable: "Some model sources are unavailable",
        default: "Default model",
        noModels: "No models available",
        codexEmpty:
          "Codex is not connected yet. Sign in with ChatGPT or add an API key to load models.",
        opencodeEmpty:
          "OpenCode has no models yet. Connect OpenCode Zen / Go or add a custom model.",
        codebuddyEmpty:
          "Could not load CodeBuddy official models. Refresh the connection in Manage models and accounts.",
        antigravityEmpty:
          "Could not load Antigravity CLI (agy) models. Install below or check sign-in in Manage models and accounts.",
        dshEmpty:
          "Could not load DeepSeek Harness (dsh) models. Install below or set a DeepSeek API key in Manage models and accounts.",
        acpEmpty:
          "No enabled custom ACP engines found. Add one under HUB Applications -> Execution engines.",
      };
}

export function codeBuddyConnectionCopy(locale: string) {
  return locale.startsWith("zh")
    ? {
        description:
          "使用 CodeBuddy 中国站官方账号与积分。Echo 通过官方 ACP 协议发起浏览器授权，不触碰账号密码或令牌。",
        authorization: "官方账号授权",
        checking: "正在检测 CLI 与授权状态…",
        unavailable: "无法读取连接状态",
        detected: "已检测到官方 CLI",
        signedInAs: (name: string, enterprise?: string | null) =>
          `已登录：${name}${enterprise ? `（${enterprise}）` : ""}`,
        personalAccount: "CodeBuddy 官方账号",
        notSignedIn: "尚未登录 CodeBuddy 官方账号，点击下方按钮即可打开浏览器完成授权。",
        callFailed: "最近调用失败，请检查授权与用量",
        loginHint: "尚未检测到本机授权，可点击“登录 / 重新授权”一键拉起浏览器登录。",
        opening: "正在拉起授权…",
        signIn: "登录 / 重新授权",
        reauthorize: "重新授权",
        openAuthPage: "打开授权页面",
        cancelSignIn: "取消授权",
        cancelling: "正在取消…",
        refresh: "刷新连接状态",
        browserLoginPending:
          "已拉起官方浏览器授权，请在打开的页面中完成登录，完成后状态会自动更新…",
        acpFlowNote:
          "通过官方 CodeBuddy ACP 协议完成浏览器 OAuth 授权并同步登录态，不读取或转存原始令牌。",
        terminalFallback: "终端 /login（备用）",
        loginOpened:
          "已打开官方 CLI。在终端输入 /login，选择中国站完成登录后回到此处，状态会自动刷新。",
        loginOpenedCopied:
          "已打开官方 CLI，并已复制 /login。切到终端粘贴并输入 /login，选择中国站完成登录后回到此处，状态会自动刷新。",
        copyCommand: "复制 /login",
        copiedCommand: "已复制 /login",
        autoRefreshing: "等待授权中，切回页面后会自动刷新连接状态…",
        cliFlowNote:
          "如浏览器未能自动打开，可使用终端 /login 备用方式在本机 CLI 完成中国站登录。",
        loginFailed: "无法发起 CodeBuddy 授权",
        adminHint: "本机账号授权由实例管理员管理。",
        platformHint:
          "请先安装官方 CodeBuddy CLI 后再发起授权。",
        creditsTitle: "剩余积分与套餐",
        creditsDescription:
          "在官方个人中心查看可用积分、套餐额度和消耗明细。当前 Echo 接入未同步积分余额，不会把 Token 数当成剩余积分。",
        viewCredits: "查看剩余积分",
        signInGuide: "官方登录说明",
        verified: (model?: string | null) =>
          `最近调用通过${model ? ` · ${model}` : ""}`,
        modelCount: (count: number | string) => `可选官方模型：${count} 个`,
      }
    : {
        description:
          "Uses the official CodeBuddy China account and credits. Echo initiates browser OAuth via the official ACP protocol without handling credentials or tokens.",
        authorization: "Account authorization",
        checking: "Checking CLI and sign-in status…",
        unavailable: "Connection status unavailable",
        detected: "Official CLI detected",
        signedInAs: (name: string, enterprise?: string | null) =>
          `Signed in as ${name}${enterprise ? ` (${enterprise})` : ""}`,
        personalAccount: "CodeBuddy account",
        notSignedIn: "Not signed in to CodeBuddy yet. Click below to authorize in your browser.",
        callFailed: "Recent call failed; check login and usage",
        loginHint:
          "No active session detected yet. Click Sign in to authorize in your browser.",
        opening: "Starting sign-in…",
        signIn: "Sign in / Reauthorize",
        reauthorize: "Reauthorize",
        openAuthPage: "Open sign-in page",
        cancelSignIn: "Cancel sign-in",
        cancelling: "Cancelling…",
        refresh: "Refresh connection",
        browserLoginPending:
          "Browser authorization started. Complete sign-in in the opened browser tab; status updates automatically…",
        acpFlowNote:
          "Uses the official CodeBuddy ACP OAuth flow and never extracts or stores your raw tokens.",
        terminalFallback: "Terminal /login (fallback)",
        loginOpened:
          "The official CLI is open. Enter /login, choose the Chinese site, then return here; status refreshes automatically.",
        loginOpenedCopied:
          "The official CLI is open and /login is copied. Paste and enter /login in the terminal, choose the Chinese site, then return here; status refreshes automatically.",
        copyCommand: "Copy /login",
        copiedCommand: "Copied /login",
        autoRefreshing:
          "Waiting for sign-in; status refreshes automatically when you return…",
        cliFlowNote:
          "If your browser did not open automatically, you can fall back to terminal /login.",
        loginFailed: "Could not start CodeBuddy authorization",
        adminHint: "The instance administrator manages the machine account.",
        platformHint:
          "Install the official CodeBuddy CLI first to authorize.",
        creditsTitle: "Remaining credits and plan",
        creditsDescription:
          "View credits, plan allowances and usage history in the official account center. Echo does not currently sync the balance or estimate credits from token counts.",
        viewCredits: "View remaining credits",
        signInGuide: "Official sign-in guide",
        verified: (model?: string | null) =>
          `Recent call verified${model ? ` · ${model}` : ""}`,
        modelCount: (count: number | string) => `Official models: ${count}`,
      };
}

export function antigravityConnectionCopy(locale: string) {
  return locale.startsWith("zh")
    ? {
        description:
          "使用 Google 官方 Antigravity CLI（agy）。本机安装并完成 Google 账号登录或配置 GEMINI_API_KEY 后，即可调用 Gemini 4 / 3.8 等模型，工具与审批由 Echo 宿主统一托管。",
        authorization: "本机授权",
        checking: "正在检测 CLI…",
        unavailable: "无法读取连接状态",
        detected: "已检测到 Antigravity CLI (agy)",
        signedInDetected: "已检测到本机 Antigravity 授权配置",
        notSignedIn: "尚未检测到 Antigravity 授权，点击下方按钮完成 Google 登录。",
        autoRefreshing: "等待授权中，完成登录后状态会自动刷新…",
        authHintOAuth: (account?: string | null) =>
          account
            ? `已通过 Google OAuth 登录：${account}`
            : "已通过 Google OAuth 登录 Antigravity CLI。",
        authHintNotSignedIn:
          "本机 agy 尚未登录 Google 账号；点击下方按钮将直接打开系统浏览器完成授权。",
        authHintConfigured:
          "当前检测到本机 Antigravity CLI 配置（~/.gemini/antigravity-cli/settings.json）。",
        authHintApiKey: "当前检测到环境变量 GEMINI_API_KEY 或 Gemini 提供方配置。",
        authHintUnknown:
          "授权是否有效，以实际调用为准；若尚未登录，可点击下方按钮在浏览器完成 Google 账号登录。",
        callFailed: "最近调用失败，请检查 Antigravity 登录状态、配额或网络代理",
        opening: "正在打开…",
        signIn: "登录 / 重新授权",
        refresh: "刷新连接状态",
        loginOpened:
          "已拉起系统浏览器进行 Google 账号授权，完成登录后状态会自动刷新。",
        loginFailed: "无法打开登录窗口",
        adminHint: "本机账号授权由实例管理员管理。",
        platformHint:
          "此平台暂不支持从 Echo 打开登录窗口，请直接在终端运行 agy 完成登录。",
        docsTitle: "安装与使用说明",
        docsDescription:
          "支持 Google 账号登录或 GEMINI_API_KEY。Echo 仅通过独立工作目录与宿主 MCP 隔离调用 agy，不读取或转存你的凭据。",
        openDocs: "Antigravity CLI 文档",
        openSite: "Antigravity 官网",
        verified: (model?: string | null) =>
          `最近调用通过${model ? ` · ${model}` : ""}`,
        modelCount: (count: number | string) => `可用模型：${count} 个`,
      }
    : {
        description:
          "Uses Google's official Antigravity CLI (agy). Echo runs the local CLI with host-managed tools and approvals once signed in or configured with GEMINI_API_KEY.",
        authorization: "Local authorization",
        checking: "Checking CLI…",
        unavailable: "Connection status unavailable",
        detected: "Antigravity CLI (agy) detected",
        signedInDetected: "Local Antigravity authorization detected",
        notSignedIn:
          "No Antigravity authorization detected yet. Sign in with Google below.",
        autoRefreshing:
          "Waiting for sign-in; status refreshes automatically when you finish…",
        authHintOAuth: (account?: string | null) =>
          account
            ? `Signed in via Google OAuth (${account}).`
            : "Signed in to Antigravity CLI via Google OAuth.",
        authHintNotSignedIn:
          "No active Google session detected on this machine; click below to sign in via your browser.",
        authHintConfigured:
          "Detected local Antigravity CLI config (~/.gemini/antigravity-cli/settings.json).",
        authHintApiKey:
          "Detected GEMINI_API_KEY or Gemini provider configuration.",
        authHintUnknown:
          "Login validity is confirmed on first call; click below or run agy login in your terminal to sign in.",
        callFailed:
          "Recent call failed; check Antigravity auth, quota, or proxy settings",
        opening: "Opening…",
        signIn: "Sign in / Reauthorize",
        refresh: "Refresh connection",
        loginOpened:
          "Opened your system browser for Google OAuth sign-in. Status refreshes automatically once completed.",
        loginFailed: "Could not open the login window",
        adminHint: "The instance administrator manages the machine account.",
        platformHint:
          "Run agy directly in your terminal on this platform to sign in.",
        docsTitle: "Setup & credentials",
        docsDescription:
          "Supports Google account login or GEMINI_API_KEY. Echo isolates agy runs and never extracts or stores your credentials.",
        openDocs: "Antigravity CLI reference",
        openSite: "Google Antigravity",
        verified: (model?: string | null) =>
          `Recent call verified${model ? ` · ${model}` : ""}`,
        modelCount: (count: number | string) => `Available models: ${count}`,
      };
}

export function dshConnectionCopy(locale: string) {
  return locale.startsWith("zh")
    ? {
        description:
          "使用 DeepSeek 官方开源智能体运行时（dsh --profile acp）。支持 DeepSeek API Key 或 DSH 官方账号登录，工具与审批由 Echo 宿主统一托管。",
        authorization: "API Key 与本机授权",
        checking: "正在检测 DSH 运行时…",
        unavailable: "无法读取 DSH 连接状态",
        detected: "DeepSeek Harness (dsh) 已就绪",
        signedInDetected: "DeepSeek Harness 已配置凭据",
        notSignedIn: "尚未配置 DeepSeek 凭据，可填入 API Key 或打开网页登录。",
        autoRefreshing: "等待登录中，完成后状态会自动刷新…",
        authEchoStore: (masked?: string | null) =>
          `已保存 Echo 隔离 DeepSeek API Key（${masked || "已配置"}）。`,
        authEchoCustomModel: (masked?: string | null) =>
          `已自动复用 Echo 模型目录中的 DeepSeek API Key（${masked || "已配置"}）。`,
        authEnv: (masked?: string | null) =>
          `已检测到环境变量 DEEPSEEK_API_KEY（${masked || "已配置"}）。`,
        authDshYaml: (masked?: string | null) =>
          `已检测到 ~/.dsh/.credentials.yaml 中的 DeepSeek API Key（${masked || "已配置"}）。`,
        authAccount: "已检测到本机 DeepSeek Harness 账号配置。",
        authNone: "尚未配置 DeepSeek API Key 或本机登录账号；在下方填入 Key 即可调用 deepseek-chat / deepseek-reasoner。",
        apiKeyLabel: "DeepSeek API Key",
        apiKeyPlaceholder: "sk-...（仅写入本机隔离凭据，不回显原文）",
        saveKey: "保存 Key",
        savingKey: "保存中…",
        clearKey: "清除",
        keySaved: "DeepSeek API Key 已保存",
        keyCleared: "已清除保存的 DeepSeek API Key",
        opening: "正在打开…",
        signIn: "打开 DSH 网页登录",
        refresh: "刷新连接状态",
        loginOpened:
          "已打开 DeepSeek Harness 登录窗口。完成登录后状态会自动刷新。",
        loginFailed: "无法打开 DeepSeek Harness 登录窗口",
        adminHint: "本机引擎凭据与授权由实例管理员管理。",
        platformHint:
          "此平台暂不支持从 Echo 打开登录窗口，可直接在终端运行 dsh web 或在左侧填入 API Key。",
        docsTitle: "凭据说明与控制台",
        docsDescription:
          "可在 DeepSeek 开放平台获取 API Key，或在 DSH 网页端登录官方账号使用 deepseek-v4-flash / deepseek-v4-pro。",
        openKeysPage: "获取 DeepSeek API Key",
        openRepo: "DeepSeek Harness (GitHub)",
        verified: (model?: string | null) =>
          `最近调用通过${model ? ` · ${model}` : ""}`,
        callFailed: "最近调用失败，请检查 DeepSeek API Key、余额或网络",
        modelCount: (count: number | string) => `可用模型：${count} 个`,
      }
    : {
        description:
          "Uses the official DeepSeek Harness runtime (dsh --profile acp). Supports a DeepSeek API key or local DSH account sign-in with Echo host-managed tools and approvals.",
        authorization: "API Key & local authorization",
        checking: "Checking DSH runtime…",
        unavailable: "DSH status unavailable",
        detected: "DeepSeek Harness (dsh) ready",
        signedInDetected: "DeepSeek Harness credentials configured",
        notSignedIn:
          "No DeepSeek credentials yet. Save an API key or open the web sign-in.",
        autoRefreshing:
          "Waiting for sign-in; status refreshes automatically when you finish…",
        authEchoStore: (masked?: string | null) =>
          `Using saved isolated DeepSeek API key (${masked || "configured"}).`,
        authEchoCustomModel: (masked?: string | null) =>
          `Automatically reusing DeepSeek API key from Echo's model catalog (${masked || "configured"}).`,
        authEnv: (masked?: string | null) =>
          `Detected DEEPSEEK_API_KEY in environment (${masked || "configured"}).`,
        authDshYaml: (masked?: string | null) =>
          `Detected DEEPSEEK_API_KEY in ~/.dsh/.credentials.yaml (${masked || "configured"}).`,
        authAccount: "Detected local DeepSeek Harness account state.",
        authNone:
          "No DeepSeek API key or local sign-in detected yet. Save an API key below to run deepseek-chat or deepseek-reasoner.",
        apiKeyLabel: "DeepSeek API Key",
        apiKeyPlaceholder: "sk-... (stored locally, write-only)",
        saveKey: "Save key",
        savingKey: "Saving…",
        clearKey: "Clear",
        keySaved: "DeepSeek API key saved",
        keyCleared: "Saved DeepSeek API key cleared",
        opening: "Opening…",
        signIn: "Open DSH web login",
        refresh: "Refresh connection",
        loginOpened:
          "DeepSeek Harness login is open. Complete sign-in there; status refreshes automatically.",
        loginFailed: "Could not open the login window",
        adminHint: "The instance administrator manages machine engine credentials.",
        platformHint:
          "Run `dsh web` in your terminal to sign in, or save a DeepSeek API key on the left.",
        docsTitle: "Credentials & console",
        docsDescription:
          "Create an API key in the DeepSeek Platform console, or sign in with your DeepSeek account for deepseek-v4-flash / deepseek-v4-pro.",
        openKeysPage: "Get DeepSeek API Key",
        openRepo: "DeepSeek Harness (GitHub)",
        verified: (model?: string | null) =>
          `Recent call verified${model ? ` · ${model}` : ""}`,
        callFailed: "Recent call failed; check API key, balance, or network",
        modelCount: (count: number | string) => `Available models: ${count}`,
      };
}
