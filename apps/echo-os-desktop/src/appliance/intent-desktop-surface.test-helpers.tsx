import type { ReactElement } from "react";
import { renderWithProviders } from "@/test/harness";
import {
  IntentDesktopSurface,
  type DesktopAgentOption,
} from "./intent-desktop-surface";
import type { EchoTaskProjection } from "./task-space";

export function render(ui: ReactElement) {
  return renderWithProviders(ui, { locale: "zh-CN" });
}

export const NOW = Date.parse("2026-10-08T12:00:00Z");

export function makeTask(
  overrides: Partial<EchoTaskProjection>,
): EchoTaskProjection {
  return {
    id: "task",
    source: "echo-agent",
    threadId: "thread",
    parentTaskId: null,
    kind: "agent",
    title: "任务",
    summary: null,
    status: "running",
    displayStatus: "running",
    progressPercent: null,
    mode: "agent",
    agentId: "general",
    runtimeCapabilityGroups: [],
    capabilityDecisions: [],
    approval: null,
    activity: [],
    startedAt: "2026-10-08T11:00:00Z",
    updatedAt: "2026-10-08T11:30:00Z",
    completedAt: null,
    terminalReason: null,
    latestCheckpointId: null,
    ...overrides,
  };
}

export const AGENTS: DesktopAgentOption[] = [
  { id: "general", name: "Echo", icon: "🐙", description: "通用助理" },
  {
    id: "coder",
    name: "编码助手",
    icon: "💻",
    description: "写代码与修复测试",
  },
];

export const RUNNING = makeTask({
  id: "t-running",
  threadId: "thread-running",
  title: "整理下载文件夹",
  summary: "已归档 42 个文件",
  progressPercent: 40,
  agentId: "general",
  resultArtifacts: [
    {
      resourceId: "res-1",
      area: "final",
      relativePath: "reports/archive.md",
      name: "archive.md",
      size: 10,
      modified: 0,
    },
  ],
});

export const WAITING = makeTask({
  id: "t-waiting",
  threadId: "thread-waiting",
  title: "清理旧的照片索引",
  status: "waiting_approval",
  displayStatus: "waiting_approval",
  agentId: "coder",
  approval: {
    required: true,
    tool: "shell",
    action: "rm",
    reason: "需要删除 3 个缓存目录",
  },
});

export function renderSurface(
  props: Partial<Parameters<typeof IntentDesktopSurface>[0]> = {},
) {
  return render(
    <IntentDesktopSurface
      initialMode="workspace"
      agents={AGENTS}
      tasks={[RUNNING, WAITING]}
      {...props}
    />,
  );
}