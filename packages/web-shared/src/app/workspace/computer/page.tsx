import { useCallback } from "react";
import {
  EyeIcon,
  MonitorCheckIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { useI18n } from "@/core/i18n/hooks";

import { ComputerActionSidebar } from "./computer-action-sidebar";
import { ComputerCopilotBar } from "./computer-copilot-bar";
import { ScreenObservationPanel } from "./computer-observation-panel";
import { getHealthLabel } from "./computer-state";
import { ComputerUseV2Panel } from "./computer-use-v2-panel";
import {
  ControlSessionPanel,
  CurrentActionPanel,
  DeviceStatePanel,
  PermissionGuardPanel,
  RuntimeReadinessPanel,
  StatusTile,
} from "./computer-status-panels";
import { useComputerAutomation } from "./use-computer-automation";

export default function ComputerAutomationPage() {
  const { t } = useI18n();
  const tc = useCallback(
    (source: string) => t.workspaceComputer[source] ?? source,
    [t.workspaceComputer],
  );
  const vm = useComputerAutomation(tc);
  const { screen } = vm;

  return (
    <WorkspaceContainer>
      <WorkspaceBody>
        <div className="mx-auto flex size-full max-w-7xl flex-col gap-4 py-2">
          <section className="workspace-panel flex flex-col gap-4 p-5">
            {vm.statusError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-destructive/8 px-3 py-2 text-sm"
              >
                <span className="min-w-0 text-destructive">
                  {vm.statusError}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void vm.refreshStatus()}
                  disabled={vm.busy !== null}
                >
                  {tc("Retry")}
                </Button>
              </div>
            )}
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-lg bg-success text-white shadow-[var(--shadow-xs)]">
                  <MonitorCheckIcon className="size-5" />
                </div>
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">
                    {tc("Computer assistant")}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {tc(
                      "Let the Agent see and operate this computer. Every step is previewed before you confirm it.",
                    )}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={vm.refreshStatus}
                  disabled={vm.busy !== null}
                >
                  <RefreshCwIcon className="size-4" />
                  {tc("Refresh status")}
                </Button>
                <Button
                  onClick={screen.capture}
                  disabled={vm.computerActionDisabled}
                >
                  <EyeIcon className="size-4" />
                  {tc("Capture screen")}
                </Button>
              </div>
            </div>

            <div className="grid gap-3 lg:grid-cols-4">
              <DeviceStatePanel state={vm.deviceState} />
              <PermissionGuardPanel
                hasScreenshot={Boolean(screen.screenshot?.data_url)}
                hasPreview={Boolean(vm.preview)}
                leaseState={vm.leaseState}
                onReleaseLease={vm.releaseLease}
                releaseDisabled={vm.busy !== null}
                previewSecondsLeft={vm.previewSecondsLeft}
              />
              <CurrentActionPanel action={vm.activeAction} />
              <ControlSessionPanel
                evidence={vm.controlEvidence}
                indicator={vm.controlIndicator}
                session={vm.computerControlSession}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
              <StatusTile
                label={tc("Runtime health")}
                value={getHealthLabel(vm.status?.health, vm.status?.ready, tc)}
              />
              <StatusTile
                label={tc("Confirmation mode")}
                value={
                  vm.statusError
                    ? tc("Unavailable")
                    : vm.status?.mode
                      ? tc("Preview, then confirm")
                      : tc("Checking")
                }
              />
              <StatusTile
                label={tc("Screen")}
                value={
                  vm.status?.screen.width
                    ? `${vm.status.screen.width} × ${vm.status.screen.height}`
                    : vm.status?.screen.error || "-"
                }
              />
              <StatusTile
                label={tc("Cursor position")}
                value={
                  vm.status?.screen.cursor_x != null
                    ? `${vm.status.screen.cursor_x}, ${vm.status.screen.cursor_y}`
                    : "-"
                }
              />
              <StatusTile
                label={tc("Computer control")}
                value={
                  vm.status?.pyautogui_available ? tc("Ready") : tc("Not ready")
                }
              />
              <StatusTile
                label={tc("Semantic targeting")}
                value={
                  vm.status?.uia_available
                    ? tc("Ready")
                    : tc("Available with limits")
                }
              />
              <StatusTile
                label={tc("Control lease")}
                value={vm.leaseState.label}
              />
            </div>

            {vm.status && <RuntimeReadinessPanel status={vm.status} />}

            {vm.computerUnavailable && vm.status && (
              <div className="rounded-lg border border-warning/70 bg-warning/5 px-4 py-3 text-sm leading-6 text-warning dark:border-warning/60">
                <div className="flex items-start gap-2">
                  <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <div className="font-medium">
                      {tc("Local runtime is blocked")}
                    </div>
                    <p className="mt-1">
                      {vm.runtimeState.detail ||
                        tc(
                          "The backend is running, but required automation capabilities are not ready. Screenshots, previews, mouse, and keyboard actions are temporarily unavailable.",
                        )}
                    </p>
                    {vm.runtimeState.actions.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {vm.runtimeState.actions.map((action) => (
                          <span
                            key={action}
                            className="rounded-md border border-warning/80 px-2 py-0.5 font-mono text-xs"
                          >
                            {action}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 font-mono text-xs">
                        python -m pip install pyautogui
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>

          <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[1.35fr_0.95fr]">
            <ScreenObservationPanel
              observationMode={screen.observationMode}
              onChangeObservationMode={screen.setObservationMode}
              screenshot={screen.screenshot}
              pcScreenStats={screen.pcScreenStats}
              pcScreenError={screen.pcScreenError}
              liveScreenRunning={screen.liveScreenRunning}
              liveScreenDetail={screen.liveScreenDetail}
              pcStreamIsConnected={screen.pcStream.isConnected}
              pcStreamFrameCount={screen.pcStream.frameCount}
              busy={vm.busy}
              computerUnavailable={vm.computerUnavailable}
              onStartLiveScreen={screen.startLiveScreen}
              onStopLiveScreen={screen.stopLiveScreen}
              liveCanvasFrameRef={screen.liveCanvasFrameRef}
              liveCanvasRef={screen.liveCanvasRef}
              screenshotFrameRef={screen.screenshotFrameRef}
              screenshotImageRef={screen.screenshotImageRef}
              onSelectLiveCanvasPoint={screen.selectLiveCanvasPoint}
              onSelectLiveCanvasCenter={screen.selectLiveCanvasCenter}
              onSelectScreenshotPoint={screen.selectScreenshotPoint}
              onSelectScreenshotCenter={screen.selectScreenshotCenter}
              onMeasureScreenshotImage={screen.measureScreenshotImage}
              cursorPoint={vm.cursorPoint}
              liveCanvasBox={screen.liveCanvasBox}
              screenshotImageBox={screen.screenshotImageBox}
              visualTarget={vm.visualTarget}
            />

            <ComputerActionSidebar
              goal={vm.goal}
              onChangeGoal={vm.setGoal}
              onRunAgentLoopPreview={vm.runAgentLoopPreview}
              onPlanNextActions={vm.planNextActions}
              computerActionDisabled={vm.computerActionDisabled}
              plan={vm.plan}
              highlightedAction={vm.highlightedAction}
              onHighlightAction={vm.setHighlightedAction}
              onAcceptSuggestion={vm.acceptSuggestion}
              selectedPoint={vm.selectedPoint}
              onUseSelectedPoint={vm.useSelectedPoint}
              onPreviewSelectedPoint={vm.previewSelectedPoint}
              visionModels={vm.visionModels}
              visionModelId={vm.visionModelId}
              onChangeVisionModelId={vm.setVisionModelId}
              selectedVisionModel={vm.selectedVisionModel}
              modelsError={vm.modelsError}
              onOpenModelSettings={vm.openModelSettings}
              onAskVisionModel={vm.askVisionModel}
              visionOutput={vm.visionOutput}
              onChangeVisionOutput={vm.setVisionOutput}
              onGroundVisionOutput={vm.groundVisionOutput}
              actionKind={vm.actionKind}
              onChangeActionKind={vm.setActionKind}
              x={vm.x}
              onChangeX={vm.setX}
              y={vm.y}
              onChangeY={vm.setY}
              text={vm.text}
              onChangeText={vm.setText}
              keys={vm.keys}
              onChangeKeys={vm.setKeys}
              waitMs={vm.waitMs}
              onChangeWaitMs={vm.setWaitMs}
              onPreviewAction={vm.previewAction}
              preview={vm.preview}
              previewSecondsLeft={vm.previewSecondsLeft}
              previewExpired={vm.previewExpired}
              leaseBlocked={vm.leaseBlocked}
              leaseState={vm.leaseState}
              onExecutePreview={vm.executePreview}
              logs={vm.logs}
            />
          </div>

          <ComputerCopilotBar />

          <ComputerUseV2Panel currentGoal={vm.goal} />
        </div>
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}
