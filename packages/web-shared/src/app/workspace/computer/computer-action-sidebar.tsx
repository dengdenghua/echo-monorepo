import {
  CheckCircle2Icon,
  KeyboardIcon,
  ListChecksIcon,
  MousePointerClickIcon,
  PlayIcon,
  ScanSearchIcon,
  ShieldAlertIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ComputerActionPlan, ComputerPreview } from "@/core/computer/api";
import { useI18n } from "@/core/i18n/hooks";
import type { Model } from "@/core/models/types";
import { cn } from "@/lib/utils";

import { MatchedControlSummary } from "./computer-observation-panel";
import { isActionKind } from "./computer-state";
import { CountdownChip } from "./computer-status-panels";
import type {
  ActionKind,
  LeaseState,
  LogItem,
  ScreenPoint,
} from "./computer-types";

export type ComputerActionSidebarProps = {
  goal: string;
  onChangeGoal: (value: string) => void;
  onRunAgentLoopPreview: () => void;
  onPlanNextActions: () => void;
  computerActionDisabled: boolean;
  plan: ComputerActionPlan | null;
  highlightedAction: Record<string, unknown> | null;
  onHighlightAction: (action: Record<string, unknown> | null) => void;
  onAcceptSuggestion: (
    suggestion: ComputerActionPlan["suggestions"][number],
  ) => void;
  selectedPoint: ScreenPoint | null;
  onUseSelectedPoint: (point: ScreenPoint) => void;
  onPreviewSelectedPoint: () => void;
  visionModels: Model[];
  visionModelId: string;
  onChangeVisionModelId: (value: string) => void;
  selectedVisionModel: Model | undefined;
  modelsError: string | null;
  onOpenModelSettings: () => void;
  onAskVisionModel: () => void;
  visionOutput: string;
  onChangeVisionOutput: (value: string) => void;
  onGroundVisionOutput: () => void;
  actionKind: ActionKind;
  onChangeActionKind: (kind: ActionKind) => void;
  x: string;
  onChangeX: (value: string) => void;
  y: string;
  onChangeY: (value: string) => void;
  text: string;
  onChangeText: (value: string) => void;
  keys: string;
  onChangeKeys: (value: string) => void;
  waitMs: string;
  onChangeWaitMs: (value: string) => void;
  onPreviewAction: () => void;
  preview: ComputerPreview | null;
  previewSecondsLeft: number | null;
  previewExpired: boolean;
  leaseBlocked: boolean;
  leaseState: LeaseState;
  onExecutePreview: () => void;
  logs: LogItem[];
};

export function ComputerActionSidebar({
  goal,
  onChangeGoal,
  onRunAgentLoopPreview,
  onPlanNextActions,
  computerActionDisabled,
  plan,
  highlightedAction,
  onHighlightAction,
  onAcceptSuggestion,
  selectedPoint,
  onUseSelectedPoint,
  onPreviewSelectedPoint,
  visionModels,
  visionModelId,
  onChangeVisionModelId,
  selectedVisionModel,
  modelsError,
  onOpenModelSettings,
  onAskVisionModel,
  visionOutput,
  onChangeVisionOutput,
  onGroundVisionOutput,
  actionKind,
  onChangeActionKind,
  x,
  onChangeX,
  y,
  onChangeY,
  text,
  onChangeText,
  keys,
  onChangeKeys,
  waitMs,
  onChangeWaitMs,
  onPreviewAction,
  preview,
  previewSecondsLeft,
  previewExpired,
  leaseBlocked,
  leaseState,
  onExecutePreview,
  logs,
}: ComputerActionSidebarProps) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;

  return (
    <aside className="flex min-h-0 flex-col gap-4">
      <section className="workspace-panel p-4">
        <div className="mb-3 flex items-center gap-2">
          <ListChecksIcon className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">{tc("Task plan")}</h2>
        </div>
        <div className="flex flex-col gap-3">
          <Textarea
            value={goal}
            onChange={(e) => onChangeGoal(e.target.value)}
            placeholder={tc(
              "For example: open Edge and visit https://gemini.google.com",
            )}
            className="min-h-20"
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button
              onClick={onRunAgentLoopPreview}
              disabled={computerActionDisabled || !goal.trim()}
            >
              <PlayIcon className="size-4" />
              {tc("Preview agent loop")}
            </Button>
            <Button
              variant="outline"
              onClick={onPlanNextActions}
              disabled={computerActionDisabled}
            >
              <ListChecksIcon className="size-4" />
              {tc("Observe and plan next step")}
            </Button>
          </div>
          {plan?.suggestions.length ? (
            <div className="flex max-h-56 flex-col gap-2 overflow-y-auto pr-1">
              {plan.suggestions.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    "rounded-lg border border-border bg-background/70 p-3 transition-colors",
                    highlightedAction === item.action &&
                      "border-success/40 bg-success/5 dark:border-success/70",
                  )}
                  onMouseEnter={() => onHighlightAction(item.action)}
                  onMouseLeave={() => onHighlightAction(null)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold">{item.title}</div>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        {item.rationale}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onAcceptSuggestion(item)}
                    >
                      {tc("Add for confirmation")}
                    </Button>
                  </div>
                  <pre className="mt-2 max-h-24 overflow-auto rounded-lg bg-black/5 p-2 text-xs dark:bg-white/10">
                    {JSON.stringify(item.action, null, 2)}
                  </pre>
                  <MatchedControlSummary action={item.action} />
                </div>
              ))}
            </div>
          ) : null}
          {selectedPoint && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button
                variant="outline"
                onClick={() => onUseSelectedPoint(selectedPoint)}
              >
                <MousePointerClickIcon className="size-4" />
                {tc("Use selected point")}
              </Button>
              <Button
                onClick={onPreviewSelectedPoint}
                disabled={computerActionDisabled}
              >
                <ShieldAlertIcon className="size-4" />
                {tc("Add for confirmation")}
              </Button>
            </div>
          )}
        </div>
      </section>

      <section className="workspace-panel p-4">
        <div className="mb-3 flex items-center gap-2">
          <ScanSearchIcon className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">{tc("Vision output")}</h2>
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:grid sm:grid-cols-[1fr_auto]">
            {visionModels.length > 0 ? (
              <Select
                value={visionModelId}
                onValueChange={onChangeVisionModelId}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={tc("Select a vision model")} />
                </SelectTrigger>
                <SelectContent>
                  {visionModels.map((model) => (
                    <SelectItem key={model.id} value={model.id}>
                      {model.display_name || model.name || model.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                value={visionModelId}
                onChange={(e) => onChangeVisionModelId(e.target.value)}
                placeholder={tc("Vision model ID, for example glm-vision")}
              />
            )}
            <Button
              onClick={onAskVisionModel}
              disabled={
                computerActionDisabled || !goal.trim() || !visionModelId.trim()
              }
            >
              <ScanSearchIcon className="size-4" />
              {tc("Run model")}
            </Button>
          </div>
          {visionModels.length > 0 ? (
            <div className="flex items-center justify-between rounded-lg border border-border bg-background/70 px-3 py-2 text-xs text-muted-foreground">
              <span>
                {tc("Current: ")}
                {selectedVisionModel?.display_name ||
                  selectedVisionModel?.name ||
                  visionModelId}
              </span>
              <span>
                {visionModels.length} {tc("vision models")}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs leading-5 text-warning dark:border-warning/60">
              <span>
                {modelsError
                  ? tc(
                      "Could not load the model list. You can enter a model ID manually.",
                    )
                  : tc(
                      "No model is marked supports_vision. Enable vision for a custom model in Settings.",
                    )}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={onOpenModelSettings}
              >
                {tc("Open model settings")}
              </Button>
            </div>
          )}
          <p className="text-xs leading-5 text-muted-foreground">
            {tc(
              "The current screenshot is sent to the selected vision model. Returned actions still require confirmation.",
            )}
          </p>
          <Textarea
            value={visionOutput}
            onChange={(e) => onChangeVisionOutput(e.target.value)}
            placeholder='{"action":"click","x":420,"y":320,"button":"left"}'
            className="min-h-24 font-mono text-xs"
          />
          <Button
            variant="outline"
            onClick={onGroundVisionOutput}
            disabled={computerActionDisabled || !visionOutput.trim()}
          >
            <ScanSearchIcon className="size-4" />
            {tc("Parse and add candidates")}
          </Button>
        </div>
      </section>

      <section className="workspace-panel p-4">
        <div className="mb-3 flex items-center gap-2">
          <KeyboardIcon className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">{tc("Action preview")}</h2>
        </div>
        <div className="flex flex-col gap-3">
          <Select
            value={actionKind}
            onValueChange={(value) => {
              if (isActionKind(value)) onChangeActionKind(value);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="click">{tc("Click point")}</SelectItem>
              <SelectItem value="move">{tc("Move cursor")}</SelectItem>
              <SelectItem value="type">{tc("Type text")}</SelectItem>
              <SelectItem value="key">{tc("Keyboard shortcut")}</SelectItem>
              <SelectItem value="wait">{tc("Wait")}</SelectItem>
            </SelectContent>
          </Select>

          {(actionKind === "click" || actionKind === "move") && (
            <div className="grid grid-cols-2 gap-2">
              <Input
                value={x}
                onChange={(e) => onChangeX(e.target.value)}
                placeholder="x"
              />
              <Input
                value={y}
                onChange={(e) => onChangeY(e.target.value)}
                placeholder="y"
              />
            </div>
          )}
          {actionKind === "type" && (
            <Textarea
              value={text}
              onChange={(e) => onChangeText(e.target.value)}
              placeholder={tc("Text to type into the focused control")}
              className="min-h-24"
            />
          )}
          {actionKind === "key" && (
            <Input
              value={keys}
              onChange={(e) => onChangeKeys(e.target.value)}
              placeholder={tc("ctrl+l or enter")}
            />
          )}
          {actionKind === "wait" && (
            <Input
              value={waitMs}
              onChange={(e) => onChangeWaitMs(e.target.value)}
              placeholder={tc("Milliseconds")}
            />
          )}

          <Button onClick={onPreviewAction} disabled={computerActionDisabled}>
            <ShieldAlertIcon className="size-4" />
            {tc("Generate confirmation")}
          </Button>
        </div>
      </section>

      <section className="workspace-panel p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{tc("Confirmation queue")}</h2>
          {preview && previewSecondsLeft !== null ? (
            <CountdownChip secondsLeft={previewSecondsLeft} />
          ) : null}
        </div>
        {preview ? (
          <div className="flex flex-col gap-3">
            <div
              className={cn(
                "rounded-lg border p-3 text-sm",
                preview.risk.level === "high"
                  ? "border-warning/40 bg-warning/5 text-warning"
                  : "border-border bg-background",
              )}
            >
              <div className="font-semibold">
                {tc("Risk: ")}
                {preview.risk.level}
              </div>
              <p className="mt-1 leading-6">{preview.risk.reason}</p>
              <pre className="mt-2 overflow-auto rounded-lg bg-black/5 p-2 text-xs dark:bg-white/10">
                {JSON.stringify(preview.action, null, 2)}
              </pre>
              <MatchedControlSummary action={preview.action} />
              {leaseBlocked ? (
                <div className="mt-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-xs leading-5 text-warning dark:border-warning/60">
                  {leaseState.detail}
                </div>
              ) : null}
            </div>
            <Button
              onClick={onExecutePreview}
              disabled={
                computerActionDisabled || previewExpired || leaseBlocked
              }
            >
              <PlayIcon className="size-4" />
              {tc("Confirm and run")}
            </Button>
          </div>
        ) : (
          <p className="text-sm leading-6 text-muted-foreground">
            {tc(
              "Mouse and keyboard actions awaiting confirmation appear here. Nothing touches the system before confirmation.",
            )}
          </p>
        )}
      </section>

      <section className="workspace-panel min-h-0 flex-1 p-4">
        <h2 className="mb-3 text-sm font-semibold">{tc("Activity log")}</h2>
        <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
          {logs.length === 0 ? (
            <Empty className="gap-3 border-0 bg-transparent p-4 shadow-none">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ListChecksIcon />
                </EmptyMedia>
                <EmptyTitle className="text-sm">
                  {tc("No activity yet")}
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            logs.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-border bg-background/70 p-3"
              >
                <div className="flex items-center gap-2 text-sm font-medium">
                  <CheckCircle2Icon
                    className={cn(
                      "size-4",
                      item.tone === "ok" && "text-success",
                      item.tone === "warn" && "text-warning",
                      item.tone === "error" && "text-destructive",
                    )}
                  />
                  {item.title}
                </div>
                {item.detail && (
                  <p className="mt-1 break-words text-xs leading-5 text-muted-foreground">
                    {item.detail}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </aside>
  );
}
