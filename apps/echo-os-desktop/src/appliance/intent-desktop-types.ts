import type { MutableRefObject, ReactNode } from "react";
import type { CrossScreenHandoff } from "@/core/ambient";
import type { DesktopAutomationBinding } from "./desktop-automation-target-picker";
import type { InstantDesktopAction } from "./intent-actions";
import type { LinkedDevice } from "./device-link";
import type { ProactiveWhisper } from "./proactive-ambient-engine";
import type { EchoTaskProjection } from "./task-space";
import type {
  DesktopAgentOption,
  DesktopMode,
  DesktopTheme,
  IntentSuggestion,
} from "./intent/intent-surface-helpers";
import type { ScreenRegionCapture } from "./intent/screen-region-pointer";
import type { ContextGraphNode, RecordContextNodeInput } from "./context-graph";

export interface IntentDesktopSurfaceProps {
  initialMode?: DesktopMode;
  initialTheme?: DesktopTheme;
  mode?: DesktopMode;
  onModeChange?: (mode: DesktopMode) => void;
  theme?: DesktopTheme;
  onThemeChange?: (theme: DesktopTheme) => void;
  hideTopControlBar?: boolean;
  /** 打开工作台并带上意图草稿；agentId 缺省时由工作台使用默认 Agent。 */
  onOpenWorkbench?: (prompt?: string, agentId?: string, files?: File[]) => void;
  /**
   * 把意图直接交给 Agent 在后台执行（不打开工作台窗口）。任务被接受时
   * resolve 为 true；为 false 表示调用方已经提示过失败并接管了草稿。
   * 未提供时，提交意图退化为只在工作台里准备草稿。
   */
  onDispatchIntent?: (
    prompt: string,
    agentId?: string,
    files?: File[],
    engine?: import("@/core/realtime/execution-policy").ExecutionEnginePreference,
  ) => Promise<boolean>;
  onOpenApp?: (appId: string) => void;
  onOpenPhoneMirror?: (device: LinkedDevice) => void;
  /** 任务投影；undefined 表示尚未加载。 */
  tasks?: readonly EchoTaskProjection[];
  /** 任务服务明确不可用时为 false。 */
  tasksAvailable?: boolean;
  agents?: readonly DesktopAgentOption[];
  /** 在工作台中打开任务所在的会话；artifact 为要定位的产物 resourceId。 */
  onOpenTask?: (task: EchoTaskProjection, artifact?: string) => void;
  /** 打开任务空间；带 taskId 时展开该任务的详情（审批、接管、恢复都在那里）。 */
  onOpenTaskSpace?: (taskId?: string) => void;
  /** 在桌面上直接发起经过会话核验的批准或拒绝确认。 */
  onRequestApprovalDecision?: (
    task: EchoTaskProjection,
    approved: boolean,
  ) => void;
  /** 可选真实上下文起步建议；缺省时回退到默认起步意图。 */
  suggestions?: readonly IntentSuggestion[];
  /** 已启用受信任 MCP 节点数（用于 OSTA HMAF 双轨路由判定）。 */
  trustedMcpCount?: number;
  /** 在线 Android 设备数（用于设备 GUI 触手兜底判定）。 */
  onlineAndroidDeviceCount?: number;
  /** 打开双层白盒记忆与 Muse Sentinel 守卫抽屉。 */
  onOpenMemorySentinel?: () => void;
  /** 将桌面会话显式投送到客厅大屏继续。 */
  onHandoffTaskToTV?: (task: EchoTaskProjection) => void;
  /** 来自客厅大屏接力回桌面的待处理任务列表。 */
  incomingHandoffs?: readonly CrossScreenHandoff[];
  onAcceptHandoff?: (handoff: CrossScreenHandoff) => void;
  onDismissHandoff?: (handoffId: string) => void;
  /** 供外部（如 Sentinel 代理凭证面板）向意图框追加 `@cred://...` 并聚焦。 */
  exposeInsertTextRef?: MutableRefObject<((snippet: string) => void) | null>;
  /** 瞬时直达系统动作执行器；返回 true 表示已完成响应，无需转交 Agent。 */
  onExecuteInstantAction?: (action: InstantDesktopAction) => boolean | void;
  /** 主动情境提案点击直接执行 / 忽略时的回调。 */
  onAcceptSuggestion?: (suggestion: IntentSuggestion) => void;
  onDismissSuggestion?: (suggestion: IntentSuggestion) => void;
  automationBinding?: DesktopAutomationBinding;
  onAutomationBindingChange?: (binding: DesktopAutomationBinding) => void;
  onOpenOperatorPip?: () => void;
  onOpenComputerConsole?: () => void;
  onOpenBrowser?: () => void;
  proactiveWhisper?: ProactiveWhisper | null;
  ambientContextCards?: readonly ProactiveWhisper[];
  stagedHubCount?: number;
  onOpenSuperHub?: () => void;
  proactiveInsightsRefreshing?: boolean;
  onExecuteProactiveWhisper?: (whisper: ProactiveWhisper) => void;
  onDismissProactiveWhisper?: (whisper: ProactiveWhisper) => void;
  onRefreshProactiveInsights?: () => void;
  ephemeralReadyTask?: EchoTaskProjection | null;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
  onDismissEphemeralResult?: (taskId: string) => void;
  contextNodes?: readonly ContextGraphNode[];
  onDismissContextNode?: (nodeId: string) => void;
  onRecordContextNode?: (input: RecordContextNodeInput) => void;
  onStageRegionToSuperHub?: (capture: ScreenRegionCapture) => void;
  onOpenLocalEphemeral?: (task: EchoTaskProjection) => void;
  onOpenAutomationSetup?: () => void;
  /** 工作台模式有前景窗口或专注模式开启时，自动退隐背景浮层与任务卡片避免透底干扰。 */
  suppressBackgroundSurface?: boolean;
  /** 纯净态直达办公布局预设（编程双栏 / 调研双栏 / 极简专注）。 */
  onQuickOfficeLayout?: (preset: "coding" | "research" | "focus") => void;
  children?: ReactNode;
  className?: string;
}
