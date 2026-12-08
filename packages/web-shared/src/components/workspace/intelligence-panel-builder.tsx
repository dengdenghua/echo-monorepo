import {
  ChevronDownIcon,
  ClockIcon,
  Loader2Icon,
  PlusIcon,
  SparklesIcon,
} from "lucide-react";
import { useId, useMemo, type Dispatch, type SetStateAction } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import {
  MONTHDAY_OPTIONS,
  scheduleText,
  type SubscriptionDraft,
} from "./intelligence-panel-types";

export interface IntelligenceSubscriptionBuilderProps {
  builderOpen: boolean;
  onToggleOpen: () => void;
  goal: string;
  onGoalChange: (nextGoal: string) => void;
  onUseExample: (example: string) => void;
  onGenerateDraft: (trimmedGoal: string) => void;
  isGeneratingDraft: boolean;
  draft: SubscriptionDraft | null;
  setDraft: Dispatch<SetStateAction<SubscriptionDraft | null>>;
  draftReady: boolean;
  isCreatingSubscription: boolean;
  onCreateDraft: () => void;
}

export function IntelligenceSubscriptionBuilder({
  builderOpen,
  onToggleOpen,
  goal,
  onGoalChange,
  onUseExample,
  onGenerateDraft,
  isGeneratingDraft,
  draft,
  setDraft,
  draftReady,
  isCreatingSubscription,
  onCreateDraft,
}: IntelligenceSubscriptionBuilderProps) {
  const { t } = useI18n();
  const builderRegionId = useId();
  const goalId = useId();
  const draftNameId = useId();
  const draftKeywordsId = useId();
  const draftCadenceId = useId();
  const draftSourcesId = useId();
  const draftTimeId = useId();
  const draftDayId = useId();
  const draftTimezoneId = useId();
  const draftInstructionsId = useId();

  const cadenceOptions = useMemo(
    () => [
      t.intelligencePanel.cadenceHighFrequency,
      t.intelligencePanel.cadenceDaily,
      t.intelligencePanel.cadenceWeekly,
      t.intelligencePanel.cadenceMonthly,
    ],
    [t],
  );
  const weekdayOptions = useMemo(
    () => [
      { value: "1", label: t.intelligencePanel.weekdayMonday },
      { value: "2", label: t.intelligencePanel.weekdayTuesday },
      { value: "3", label: t.intelligencePanel.weekdayWednesday },
      { value: "4", label: t.intelligencePanel.weekdayThursday },
      { value: "5", label: t.intelligencePanel.weekdayFriday },
      { value: "6", label: t.intelligencePanel.weekdaySaturday },
      { value: "7", label: t.intelligencePanel.weekdaySunday },
    ],
    [t],
  );

  return (
    <section className="rounded-lg border border-border-default bg-card/40">
      <button
        type="button"
        onClick={onToggleOpen}
        aria-expanded={builderOpen}
        aria-controls={builderRegionId}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left"
      >
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <SparklesIcon className="size-3 text-primary/70" />
          {t.intelligence.aiCustomSubscription}
        </div>
        <ChevronDownIcon
          className={cn(
            "size-3.5 text-muted-foreground transition-transform",
            builderOpen && "rotate-180",
          )}
        />
      </button>

      {builderOpen && (
        <div
          id={builderRegionId}
          className="grid gap-2.5 border-t border-border-default px-3 pb-3 pt-2.5 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,0.68fr)]"
        >
          <div className="space-y-2">
            <Label htmlFor={goalId} className="text-xs">
              {t.intelligencePanel.goalLabel}
            </Label>
            <Textarea
              id={goalId}
              value={goal}
              onChange={(event) => onGoalChange(event.target.value)}
              placeholder={t.intelligencePanel.goalPlaceholder}
              className="min-h-24 resize-none bg-background/60 text-sm leading-5"
            />
            <div className="flex flex-wrap gap-2">
              {t.intelligencePanel.examplePrompts.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => onUseExample(example)}
                  aria-label={example}
                  className="rounded-full border border-border-default bg-background/70 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground"
                >
                  {example.slice(0, 18)}...
                </button>
              ))}
            </div>
            <Button
              size="sm"
              className="h-7 gap-1.5 rounded-lg px-3"
              disabled={!goal.trim() || isGeneratingDraft}
              onClick={() => onGenerateDraft(goal.trim())}
            >
              {isGeneratingDraft ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <SparklesIcon className="size-3.5" />
              )}
              {t.intelligence.generateDraft}
            </Button>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/20 p-2.5">
            {draft ? (
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor={draftNameId} className="text-xs">
                    {t.intelligencePanel.subscriptionName}
                  </Label>
                  <Input
                    id={draftNameId}
                    value={draft.display_name}
                    onChange={(event) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              display_name: event.target.value,
                              topic: event.target.value,
                            }
                          : current,
                      )
                    }
                    className="h-7 bg-background/75 text-sm font-medium"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={draftKeywordsId} className="text-xs">
                    {t.intelligencePanel.keywords}
                  </Label>
                  <Input
                    id={draftKeywordsId}
                    value={draft.keywords.join(", ")}
                    onChange={(event) =>
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              keywords: event.target.value
                                .split(/[,，]/)
                                .map((item) => item.trim())
                                .filter(Boolean),
                            }
                          : current,
                      )
                    }
                    className="h-7 bg-background/75 text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={draftCadenceId} className="text-xs">
                      {t.intelligencePanel.cadence}
                    </Label>
                    <Select
                      value={draft.cadence}
                      onValueChange={(value) =>
                        setDraft((current) =>
                          current ? { ...current, cadence: value } : current,
                        )
                      }
                    >
                      <SelectTrigger
                        id={draftCadenceId}
                        className="h-7 w-full bg-background/75 text-xs"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {cadenceOptions.map((option) => (
                          <SelectItem key={option} value={option}>
                            {option}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={draftSourcesId} className="text-xs">
                      {t.intelligencePanel.sources}
                    </Label>
                    <Input
                      id={draftSourcesId}
                      value={draft.sources.join(", ")}
                      onChange={(event) =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                sources: event.target.value
                                  .split(/[,，]/)
                                  .map((item) => item.trim())
                                  .filter(Boolean),
                              }
                            : current,
                        )
                      }
                      className="h-7 bg-background/75 text-xs"
                    />
                  </div>
                </div>
                <div className="grid gap-1.5 md:grid-cols-3">
                  <div className="space-y-1">
                    <Label
                      htmlFor={draftTimeId}
                      className="flex items-center gap-1 text-xs text-muted-foreground"
                    >
                      <ClockIcon className="size-3" />
                      {t.intelligencePanel.runTime}
                    </Label>
                    <Input
                      id={draftTimeId}
                      type="time"
                      value={draft.schedule_time}
                      onChange={(event) =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                schedule_time: event.target.value,
                              }
                            : current,
                        )
                      }
                      disabled={
                        draft.cadence ===
                        t.intelligencePanel.cadenceHighFrequency
                      }
                      className="h-7 bg-background/75 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={draftDayId}
                      className="text-xs text-muted-foreground"
                    >
                      {draft.cadence === t.intelligencePanel.cadenceMonthly
                        ? t.intelligencePanel.monthlyDate
                        : t.intelligencePanel.weeklyDate}
                    </Label>
                    {draft.cadence === t.intelligencePanel.cadenceMonthly ? (
                      <Select
                        value={draft.schedule_day}
                        onValueChange={(value) =>
                          setDraft((current) =>
                            current
                              ? { ...current, schedule_day: value }
                              : current,
                          )
                        }
                      >
                        <SelectTrigger
                          id={draftDayId}
                          className="h-7 w-full bg-background/75 text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MONTHDAY_OPTIONS.map((day) => (
                            <SelectItem key={day} value={day}>
                              {t.intelligencePanel.monthDayLabel(day)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Select
                        value={draft.schedule_day}
                        onValueChange={(value) =>
                          setDraft((current) =>
                            current
                              ? { ...current, schedule_day: value }
                              : current,
                          )
                        }
                        disabled={
                          draft.cadence !== t.intelligencePanel.cadenceWeekly
                        }
                      >
                        <SelectTrigger
                          id={draftDayId}
                          className="h-7 w-full bg-background/75 text-xs"
                        >
                          <SelectValue placeholder="-" />
                        </SelectTrigger>
                        <SelectContent>
                          {weekdayOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={draftTimezoneId}
                      className="text-xs text-muted-foreground"
                    >
                      {t.intelligencePanel.timezone}
                    </Label>
                    <Input
                      id={draftTimezoneId}
                      value={draft.timezone}
                      onChange={(event) =>
                        setDraft((current) =>
                          current
                            ? { ...current, timezone: event.target.value }
                            : current,
                        )
                      }
                      className="h-7 bg-background/75 text-xs"
                    />
                  </div>
                </div>
                <div className="rounded-md border border-border-default bg-background/50 px-2.5 py-1.5 text-xs text-muted-foreground">
                  {t.intelligencePanel.expectedRun(scheduleText(draft, t))}
                </div>
                <div className="space-y-1">
                  <Label htmlFor={draftInstructionsId} className="text-xs">
                    {t.intelligencePanel.instructions}
                  </Label>
                  <Textarea
                    id={draftInstructionsId}
                    value={draft.instructions}
                    onChange={(event) =>
                      setDraft((current) =>
                        current
                          ? { ...current, instructions: event.target.value }
                          : current,
                      )
                    }
                    className="min-h-[4.5rem] resize-none bg-background/75 text-xs leading-5"
                  />
                </div>
                <Button
                  size="sm"
                  className="h-7 w-full gap-1.5 rounded-lg px-3"
                  disabled={!draftReady || isCreatingSubscription}
                  onClick={onCreateDraft}
                >
                  {isCreatingSubscription ? (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  ) : (
                    <PlusIcon className="size-3.5" />
                  )}
                  {t.intelligence.createSubscription}
                </Button>
              </div>
            ) : (
              <div className="flex h-full min-h-32 flex-col justify-center rounded-md border border-dashed border-border-default px-4 py-3 text-sm text-muted-foreground">
                <div className="font-medium text-foreground">
                  {t.intelligence.draftPlaceholder}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
