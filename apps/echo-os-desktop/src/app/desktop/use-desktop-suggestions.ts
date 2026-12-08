import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  DEFAULT_INTENT_SUGGESTIONS,
  type IntentSuggestion,
} from "@/appliance/intent-desktop-surface";
import { resolveEchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { useAmbientSuggestions } from "@/hooks/use-ambient-suggestions";
import { useDesktopIntelligence } from "@/appliance/use-desktop-intelligence";
import {
  fetchServiceHealth,
  type ServiceHealthStatus,
} from "@/appliance/diagnostics";
import { useDeviceDirectory } from "@/appliance/device-directory";
import {
  dismissCrossScreenHandoff,
  pushCrossScreenHandoff,
  useCrossScreenHandoffs,
} from "@/core/ambient";
import { loadMCPConfig } from "@/core/mcp/api";
import type { CrossDeviceClipboardItem } from "@/appliance/super-device-clipboard";
import { readIntentHistory } from "@/appliance/intent-history";
import type {
  EchoTaskProjection,
  EchoTaskProjectionResponse,
} from "@/appliance/task-space";
import { countActiveMcpServers } from "./desktop-apps-registry";
import type { DesktopAgentSummary } from "./use-desktop-approvals";

export function useDesktopSuggestions({
  actor,
  isDeviceOperator,
  taskProjection,
  desktopAgents,
  trashCount,
}: {
  actor: string;
  isDeviceOperator: boolean;
  taskProjection: EchoTaskProjectionResponse | null;
  desktopAgents: readonly DesktopAgentSummary[];
  trashCount: number;
}) {
  const { status: deviceDirectoryStatus } = useDeviceDirectory(isDeviceOperator);
  const linkedDevices = useMemo(
    () => deviceDirectoryStatus?.devices ?? [],
    [deviceDirectoryStatus],
  );
  const onlineAndroidDeviceCount = useMemo(
    () =>
      linkedDevices.filter(
        (device) => device.online && device.platform === "android",
      ).length,
    [linkedDevices],
  );

  const [serviceHealth, setServiceHealth] =
    useState<ServiceHealthStatus | null>(null);
  useEffect(() => {
    if (!isDeviceOperator) {
      setServiceHealth(null);
      return;
    }
    let alive = true;
    const probeServices = () => {
      fetchServiceHealth()
        .then((status) => {
          if (alive) setServiceHealth(status);
        })
        .catch(() => {
          if (alive) setServiceHealth(null);
        });
    };
    probeServices();
    const timer = window.setInterval(probeServices, 45_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isDeviceOperator]);

  const [trustedMcpCount, setTrustedMcpCount] = useState(0);
  useEffect(() => {
    let alive = true;
    loadMCPConfig()
      .then((config) => {
        if (alive) setTrustedMcpCount(countActiveMcpServers(config));
      })
      .catch(() => {
        if (alive) setTrustedMcpCount(0);
      });
    return () => {
      alive = false;
    };
  }, []);

  const incomingTvHandoffs = useCrossScreenHandoffs("tv-to-desktop", actor);
  const [memorySentinelOpen, setMemorySentinelOpen] = useState(false);
  const intentInsertTextRef = useRef<((snippet: string) => void) | null>(null);

  const handleHandoffTaskToTV = useCallback(
    (task: EchoTaskProjection) => {
      if (!task.threadId) return;
      pushCrossScreenHandoff(
        {
          direction: "desktop-to-tv",
          threadId: task.threadId,
          title: task.title,
          summary: task.summary,
        },
        actor,
      );
      toast.success("已投送到客厅大屏，切到娱乐模式即可继续");
    },
    [actor],
  );

  const handleDismissTvHandoff = useCallback(
    (handoffId: string) => {
      dismissCrossScreenHandoff(handoffId, actor);
    },
    [actor],
  );

  const {
    bucket: ambientBucket,
    setStatus: setAmbientSuggestionStatus,
    generate: generateAmbientSuggestions,
  } = useAmbientSuggestions(".", {
    locale: "zh-CN",
  });

  const handleAcceptDesktopSuggestion = useCallback(
    (suggestion: IntentSuggestion) => {
      if (suggestion.ambientId) {
        void setAmbientSuggestionStatus(
          suggestion.ambientId,
          "accepted",
        ).catch(() => {});
      }
    },
    [setAmbientSuggestionStatus],
  );

  const handleDismissDesktopSuggestion = useCallback(
    (suggestion: IntentSuggestion) => {
      if (suggestion.ambientId) {
        void setAmbientSuggestionStatus(
          suggestion.ambientId,
          "dismissed",
        ).catch(() => {});
      }
    },
    [setAmbientSuggestionStatus],
  );

  const desktopSuggestions = useMemo(() => {
    const contextual: IntentSuggestion[] = [];
    if (incomingTvHandoffs.length > 0) {
      const handoff = incomingTvHandoffs[0]!;
      contextual.push({
        label: `接力客厅任务 · ${handoff.title}`,
        prompt:
          handoff.prompt ||
          `继续处理从客厅大屏接力过来的任务：${handoff.title}${handoff.summary ? `（${handoff.summary}）` : ""}`,
        icon: { icon: "monitor", tone: "lagoon" },
      });
    }
    if (
      serviceHealth &&
      (serviceHealth.state === "warning" ||
        serviceHealth.state === "critical" ||
        serviceHealth.alerts.total > 0)
    ) {
      contextual.push({
        label: `排查系统服务告警 (${serviceHealth.alerts.total})`,
        prompt: `帮我检查系统服务健康告警（共 ${serviceHealth.alerts.total} 项${serviceHealth.alerts.codes.length > 0 ? `：${serviceHealth.alerts.codes.join(", ")}` : ""}），解释原因并给出恢复建议`,
        icon: { icon: "shield", tone: "amber" },
      });
    }
    if (trashCount > 0) {
      contextual.push({
        label: `清理废纸篓 (${trashCount})`,
        prompt: `帮我检查废纸篓里的 ${trashCount} 个项目，确认哪些可以安全清理`,
        icon: { icon: "trash-full", tone: "graphite" },
      });
    }
    const onlineDevice =
      linkedDevices.find((device) => device.online) ?? linkedDevices[0];
    if (onlineDevice) {
      const deviceName =
        [onlineDevice.brand, onlineDevice.model].filter(Boolean).join(" ") ||
        onlineDevice.id;
      contextual.push({
        label: `协同 ${deviceName}`,
        prompt: `查看已连接设备 ${deviceName} 的状态，并检查最近可同步的照片或文件`,
        icon: { icon: "phone", tone: "ocean" },
      });
    }
    const failedCount = taskProjection?.counts.failed ?? 0;
    if (failedCount > 0) {
      contextual.push({
        label: `排查 ${failedCount} 个失败任务`,
        prompt: `帮我检查最近失败的 ${failedCount} 个任务，总结原因并给出恢复建议`,
        icon: { icon: "pulse", tone: "coral" },
      });
    }
    const ambientSuggestions: IntentSuggestion[] = (
      ambientBucket?.suggestions ?? []
    )
      .filter((item) => item.status === "pending")
      .slice(0, 2)
      .map((item) => ({
        label: item.title,
        prompt: item.prompt,
        icon: resolveEchoEntityIcon({
          id: item.id,
          name: item.title,
          kind: "skill",
        }),
        badge: "AI 提案",
        source: "ambient" as const,
        ambientId: item.id,
      }));
    return [
      ...contextual,
      ...ambientSuggestions,
      ...DEFAULT_INTENT_SUGGESTIONS,
    ];
  }, [
    ambientBucket?.suggestions,
    incomingTvHandoffs,
    linkedDevices,
    serviceHealth,
    taskProjection?.counts.failed,
    trashCount,
  ]);

  const dismissAmbientSuggestion = useCallback(
    (ambientId: string) => setAmbientSuggestionStatus(ambientId, "dismissed"),
    [setAmbientSuggestionStatus],
  );
  const refreshAmbientSuggestions = useCallback(
    () =>
      generateAmbientSuggestions(desktopAgents[0]?.id ?? "general", {
        locale: "zh-CN",
      }),
    [desktopAgents, generateAmbientSuggestions],
  );
  const [stagedHubItems, setStagedHubItems] = useState<
    readonly CrossDeviceClipboardItem[]
  >([]);
  const stagedHubPreview = useMemo(
    () =>
      stagedHubItems
        .slice(0, 3)
        .map((item) => item.fileName || item.text)
        .filter(Boolean)
        .join(" / "),
    [stagedHubItems],
  );
  const recentIntentPrompt = useMemo(
    () => readIntentHistory(actor)[0] ?? null,
    [actor, taskProjection?.counts.active, taskProjection?.counts.completed],
  );

  const intelligence = useDesktopIntelligence({
    actor,
    tasks: taskProjection?.tasks,
    failedCount: taskProjection?.counts.failed ?? 0,
    incomingTvHandoffs,
    serviceHealth,
    trashCount,
    ambientSuggestions: ambientBucket?.suggestions,
    dismissAmbientSuggestion,
    refreshAmbientSuggestions,
    stagedHubCount: stagedHubItems.length,
    stagedHubPreview,
    recentIntentPrompt,
  });

  return {
    onlineAndroidDeviceCount,
    serviceHealth,
    trustedMcpCount,
    incomingTvHandoffs,
    memorySentinelOpen,
    setMemorySentinelOpen,
    intentInsertTextRef,
    handleHandoffTaskToTV,
    handleDismissTvHandoff,
    setAmbientSuggestionStatus,
    handleAcceptDesktopSuggestion,
    handleDismissDesktopSuggestion,
    desktopSuggestions,
    stagedHubItems,
    setStagedHubItems,
    ...intelligence,
  };
}
