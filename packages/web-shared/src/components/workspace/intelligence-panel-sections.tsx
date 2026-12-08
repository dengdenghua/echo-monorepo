import {
  ArrowRightIcon,
  Loader2Icon,
  NewspaperIcon,
  PlusIcon,
  RadarIcon,
  RefreshCwIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import {
  fmtDate,
  reportDateParts,
  reportHeadline,
  reportKey,
  reportPreview,
  reportTopic,
  scheduleText,
  type IntelligenceReport,
  type IntelligenceSubscription,
} from "./intelligence-panel-types";

export function ReportCover({
  label,
  compact = false,
}: {
  label: string;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      data-echo-theme="graphite"
      className={cn(
        "relative isolate overflow-hidden rounded-lg border border-border bg-background text-foreground shadow-[var(--shadow-xs)]",
        compact ? "h-20" : "h-36",
      )}
    >
      <div className="absolute inset-0 opacity-35 [background-image:linear-gradient(var(--echo-line-strong)_1px,transparent_1px),linear-gradient(90deg,var(--echo-line-strong)_1px,transparent_1px)] [background-size:28px_28px]" />
      <div className="absolute left-2 top-2 rounded-md bg-card/80 px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
        {t.intelligencePanel.aiGenerated}
      </div>
      <div className="absolute bottom-2 left-2 right-2 line-clamp-2 text-xs font-semibold leading-5">
        {label}
      </div>
    </div>
  );
}

function ReportTimelineItem({
  report,
  index,
  selected,
  fallback,
  onSelect,
}: {
  report: IntelligenceReport;
  index: number;
  selected: boolean;
  fallback: string;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const date = reportDateParts(report.created_at, t);
  const headline = reportHeadline(report, fallback);
  const topic = reportTopic(report, fallback);
  const preview = reportPreview(report);
  const first = index === 0;
  return (
    <div className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-2.5">
      <div className="relative flex flex-col items-center pt-1 text-center">
        <div className="text-base font-semibold leading-none text-foreground">
          {date.time}
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
          {date.shortDate}
        </div>
        <span className="mt-2 size-2.5 rounded-full bg-foreground" />
        <span className="mt-1 h-full min-h-10 w-px bg-border" />
      </div>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "group rounded-lg border p-2.5 text-left transition-colors",
          selected
            ? "border-primary/35 bg-primary/5"
            : "border-border-default bg-card/70 hover:border-border hover:bg-card",
        )}
      >
        <div
          className={cn(
            "grid gap-2.5",
            first
              ? "md:grid-cols-[10rem_minmax(0,1fr)]"
              : "grid-cols-[4.8rem_minmax(0,1fr)]",
          )}
        >
          <ReportCover label={topic} compact={!first} />
          <div className="min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div
                  className={cn(
                    "line-clamp-2 font-semibold leading-6",
                    first ? "text-base" : "text-sm",
                  )}
                >
                  {headline}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>
                    {date.monthDay} {date.weekday}
                  </span>
                  {typeof report.items_analyzed === "number" && (
                    <span>
                      {t.intelligencePanel.itemsCount(report.items_analyzed)}
                    </span>
                  )}
                  {typeof report.skills_created === "number" && (
                    <span>
                      {t.intelligencePanel.skillsCount(report.skills_created)}
                    </span>
                  )}
                </div>
              </div>
              <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-muted px-2 text-xs text-muted-foreground transition-colors group-hover:text-foreground">
                {t.intelligencePanel.view}
                <ArrowRightIcon className="size-3" />
              </span>
            </div>
            {preview && (
              <p
                className={cn(
                  "mt-2 text-xs leading-5 text-muted-foreground",
                  first ? "line-clamp-3" : "line-clamp-2",
                )}
              >
                {preview}
              </p>
            )}
          </div>
        </div>
      </button>
    </div>
  );
}

export interface IntelligenceSubscriptionsSectionProps {
  subscriptions: IntelligenceSubscription[];
  reports: IntelligenceReport[];
  enabledCount: number;
  selectedReport: IntelligenceReport | null;
  selectedReportKey: string | null;
  isRunningAll: boolean;
  isRunningAny: boolean;
  runningSubscriptionId: string | null | undefined;
  isUpdatingAny: boolean;
  updatingSubscriptionId: string | null | undefined;
  isDeletingAny: boolean;
  deletingSubscriptionId: string | null | undefined;
  onRunAll: () => void;
  onOpenBuilder: () => void;
  onUseExample: (example: string) => void;
  onSelectReportId: (reportId: string | null) => void;
  onRunSubscription: (id: string) => void;
  onToggleSubscription: (id: string, enabled: boolean) => void;
  onRequestDelete: (target: { id: string; title: string }) => void;
}

export function IntelligenceSubscriptionsSection({
  subscriptions,
  reports,
  enabledCount,
  selectedReport,
  selectedReportKey,
  isRunningAll,
  isRunningAny,
  runningSubscriptionId,
  isUpdatingAny,
  updatingSubscriptionId,
  isDeletingAny,
  deletingSubscriptionId,
  onRunAll,
  onOpenBuilder,
  onUseExample,
  onSelectReportId,
  onRunSubscription,
  onToggleSubscription,
  onRequestDelete,
}: IntelligenceSubscriptionsSectionProps) {
  const { locale, t } = useI18n();

  return (
    <section className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-col items-stretch justify-between gap-3 md:flex-row md:items-center">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <RadarIcon className="size-4 text-primary" />
            {t.intelligence.subscriptionsHeader}
          </div>
          <div className="text-xs text-muted-foreground">
            {enabledCount} {t.intelligence.enabledTopics}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 rounded-lg px-3"
            disabled={enabledCount === 0 || isRunningAll}
            onClick={onRunAll}
          >
            {isRunningAll ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <RefreshCwIcon className="size-3.5" />
            )}
            {t.intelligence.runAll}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 rounded-lg px-3"
            onClick={onOpenBuilder}
          >
            <PlusIcon className="size-3.5" />
            {t.intelligence.addSubscription}
          </Button>
        </div>
      </div>

      {subscriptions.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border-default bg-card/50 p-4">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <RadarIcon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">
                {t.intelligencePanel.noSubscriptionsYet}
              </div>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                {t.intelligence.noSubscriptionsHint(
                  t.intelligence.exampleKeyword,
                )}
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {t.intelligencePanel.examplePrompts.slice(0, 3).map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => onUseExample(example)}
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border-default bg-background/70 px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-foreground"
              >
                <SparklesIcon className="size-3 shrink-0 text-primary/70" />
                <span className="truncate">{example}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {subscriptions.map((item, index) => {
            const enabled = item.enabled !== false;
            const title = item.display_name || item.topic;
            const reportCount = reports.filter(
              (report) =>
                report.topic === item.topic || report.title === title,
            ).length;
            return (
              <div
                key={item.id}
                className={cn(
                  "w-full rounded-lg border px-3 py-2.5 transition-colors",
                  selectedReportKey &&
                    (selectedReport?.topic === item.topic ||
                      selectedReport?.title === title)
                    ? "border-primary/30 bg-primary/5"
                    : "border-border-default bg-card/60 hover:border-border hover:bg-card",
                )}
              >
                <div className="flex flex-col gap-2.5 md:flex-row md:items-start">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    aria-label={t.intelligence.selectSubscription(title)}
                    onClick={() => {
                      const matched = reports.find(
                        (report) =>
                          report.topic === item.topic || report.title === title,
                      );
                      onSelectReportId(matched?.id ?? null);
                    }}
                  >
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/80 text-xs font-semibold text-foreground">
                      {String(index + 1).padStart(2, "0")}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <div className="truncate text-sm font-medium">
                          {title}
                        </div>
                        <Badge
                          variant={enabled ? "secondary" : "outline"}
                          className="rounded-full px-2 py-0.5 text-xs"
                        >
                          {enabled
                            ? t.intelligence.enabled
                            : t.intelligence.disabled}
                        </Badge>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          {t.intelligence.keywordsPrefix}{" "}
                          {(item.keywords?.length
                            ? item.keywords
                            : [item.topic]
                          )
                            .filter(Boolean)
                            .join(", ")}
                        </span>
                        <span>{scheduleText(item, t)}</span>
                        <span>
                          {reportCount} {t.intelligence.reports}
                        </span>
                        <span>
                          {item.last_run
                            ? t.intelligence.lastRunPrefix(
                                fmtDate(item.last_run, locale),
                              )
                            : t.intelligence.neverRun}
                        </span>
                      </div>
                      {item.instructions && (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-muted-foreground/80">
                          {item.instructions}
                        </p>
                      )}
                    </div>
                  </button>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 rounded-lg p-0 text-muted-foreground hover:bg-muted hover:text-foreground"
                      disabled={!enabled || isRunningAny}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRunSubscription(item.id);
                      }}
                      title={t.intelligence.runNow}
                      aria-label={t.intelligence.runSubscription(title)}
                    >
                      {runningSubscriptionId === item.id ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCwIcon className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(
                        "h-7 rounded-lg px-2 text-xs",
                        enabled
                          ? "border-success/30 text-success"
                          : "text-muted-foreground",
                      )}
                      disabled={isUpdatingAny}
                      onClick={(event) => {
                        event.stopPropagation();
                        onToggleSubscription(item.id, !enabled);
                      }}
                      aria-label={
                        enabled
                          ? t.intelligence.disableSubscription(title)
                          : t.intelligence.enableSubscription(title)
                      }
                    >
                      {updatingSubscriptionId === item.id ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : enabled ? (
                        t.intelligence.enabled
                      ) : (
                        t.intelligence.disabled
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 rounded-lg p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      disabled={isDeletingAny}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRequestDelete({ id: item.id, title });
                      }}
                      title={t.intelligence.deleteSubscription}
                      aria-label={t.intelligence.deleteSubscriptionNamed(title)}
                    >
                      {deletingSubscriptionId === item.id ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2Icon className="size-3.5" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function IntelligenceReportsSection({
  reports,
  enabledCount,
  selectedReportKey,
  isRunningAll,
  onRunAll,
  onSelectReportKey,
}: {
  reports: IntelligenceReport[];
  enabledCount: number;
  selectedReportKey: string | null;
  isRunningAll: boolean;
  onRunAll: () => void;
  onSelectReportKey: (key: string) => void;
}) {
  const { t } = useI18n();

  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-border-default bg-card/60">
      <div className="flex items-center justify-between gap-3 border-b border-border-default px-3 py-2.5">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <NewspaperIcon className="size-4 text-primary" />
            {t.intelligencePanel.latestUpdates}
          </div>
          <div className="text-xs text-muted-foreground">
            {reports.length} {t.intelligence.reports} ·{" "}
            {t.intelligencePanel.sortedBySubscriptionPush}
          </div>
        </div>
        <Badge variant="secondary" className="rounded-md px-2 py-0.5 text-xs">
          {t.intelligencePanel.newsFeed}
        </Badge>
      </div>

      {reports.length === 0 ? (
        <div className="m-3 rounded-lg border border-dashed border-border-default bg-background/45 p-4">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <NewspaperIcon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">
                {t.intelligencePanel.noReportsYet}
              </div>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {t.intelligence.noReportsHint}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="mt-3 h-7 gap-1.5 rounded-lg px-3"
            disabled={enabledCount === 0 || isRunningAll}
            onClick={onRunAll}
          >
            {isRunningAll ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <RefreshCwIcon className="size-3.5" />
            )}
            {t.intelligence.runAll}
          </Button>
        </div>
      ) : (
        <div className="space-y-2.5 px-3 py-3">
          <div className="rounded-lg border border-border-default bg-background/55 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {t.intelligencePanel.trackingNow}
            </span>
            <span className="mx-2 text-border">/</span>
            {t.intelligencePanel.reportTimelineHint}
          </div>
          {reports.slice(0, 8).map((report, index) => {
            const key = reportKey(report, index);
            return (
              <ReportTimelineItem
                key={key}
                report={report}
                index={index}
                selected={key === selectedReportKey}
                fallback={t.intelligence.topicReport}
                onSelect={() => onSelectReportKey(key)}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}

export function IntelligenceDeleteDialog({
  subscriptionToDelete,
  isPending,
  onClose,
  onConfirmDelete,
}: {
  subscriptionToDelete: { id: string; title: string } | null;
  isPending: boolean;
  onClose: () => void;
  onConfirmDelete: (id: string) => void;
}) {
  const { t } = useI18n();

  return (
    <Dialog
      open={subscriptionToDelete !== null}
      onOpenChange={(open) => {
        if (!open && !isPending) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="w-[min(360px,calc(100vw-2rem))] gap-3 rounded-lg p-4 shadow-xl sm:max-w-[360px]"
      >
        <DialogHeader className="gap-1 text-left">
          <DialogTitle className="text-base">
            {t.intelligence.deleteConfirmTitle}
          </DialogTitle>
          <DialogDescription className="text-caption leading-5">
            {subscriptionToDelete
              ? t.intelligence.deleteConfirmDescription(
                  subscriptionToDelete.title,
                )
              : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isPending}
            onClick={onClose}
          >
            {t.common.cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={isPending}
            onClick={() => {
              if (subscriptionToDelete) {
                onConfirmDelete(subscriptionToDelete.id);
              }
            }}
          >
            {isPending ? (
              <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <Trash2Icon className="mr-1.5 size-3.5" />
            )}
            {t.common.delete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
