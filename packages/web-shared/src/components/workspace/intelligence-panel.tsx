import { BellRingIcon, RefreshCwIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { BrandLoadingPanel } from "@/components/brand/brand-progress";
import { Button } from "@/components/ui/button";
import { RoutedWebLink } from "@/components/ui/routed-web-link";
import { useI18n } from "@/core/i18n/hooks";

import { IntelligenceSubscriptionBuilder } from "./intelligence-panel-builder";
import {
  IntelligenceDeleteDialog,
  IntelligenceReportsSection,
  IntelligenceSubscriptionsSection,
  ReportCover,
} from "./intelligence-panel-sections";
import {
  apiFetch,
  articleContent,
  EMPTY_REPORTS,
  EMPTY_SUBSCRIPTIONS,
  fmtDate,
  inferScheduleFromGoal,
  normalizeDraft,
  reportDateParts,
  reportKey,
  reportsKey,
  reportTopic,
  stripMd,
  subscriptionsKey,
  type CreateSubscriptionPayload,
  type IntelligenceReport,
  type IntelligenceSubscription,
  type SubscriptionDraft,
} from "./intelligence-panel-types";
import { MarkdownContent } from "./messages/markdown-content";

export function IntelligencePanel() {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const [goal, setGoal] = useState("");
  const [draft, setDraft] = useState<SubscriptionDraft | null>(null);
  const [builderOpen, setBuilderOpen] = useState(true);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [subscriptionToDelete, setSubscriptionToDelete] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const subscriptionsQuery = useQuery({
    queryKey: subscriptionsKey,
    queryFn: async () => {
      const data = await apiFetch<{
        subscriptions?: IntelligenceSubscription[];
      }>("/api/intelligence/subscriptions");
      return data.subscriptions ?? [];
    },
  });

  const reportsQuery = useQuery({
    queryKey: reportsKey,
    queryFn: async () => {
      const data = await apiFetch<{ reports?: IntelligenceReport[] }>(
        "/api/intelligence/reports",
      );
      return data.reports ?? [];
    },
  });

  const createSubscription = useMutation({
    mutationFn: (payload: CreateSubscriptionPayload) =>
      apiFetch<IntelligenceSubscription>("/api/intelligence/subscriptions", {
        method: "post",
        body: {
          topic: payload.topic,
          display_name: payload.display_name ?? payload.topic,
          keywords: payload.keywords?.length
            ? payload.keywords
            : [payload.topic],
          cadence: payload.cadence,
          schedule_time: payload.schedule_time,
          schedule_day: payload.schedule_day,
          timezone: payload.timezone,
          instructions: payload.instructions,
          sources: payload.sources,
          enabled: true,
        },
      }),
    onSuccess: () => {
      setGoal("");
      setDraft(null);
      setBuilderOpen(false);
      toast.success(t.intelligence.subscriptionAdded);
      void queryClient.invalidateQueries({ queryKey: subscriptionsKey });
    },
    onError: () => {
      toast.error(t.intelligence.addFailed);
    },
  });

  const draftSubscription = useMutation({
    mutationFn: (nextGoal: string) =>
      apiFetch<{ draft: SubscriptionDraft }>(
        "/api/intelligence/subscriptions/draft",
        {
          method: "post",
          body: { goal: nextGoal },
        },
      ),
    onSuccess: (data, nextGoal) =>
      setDraft(
        normalizeDraft(
          {
            ...data.draft,
            ...inferScheduleFromGoal(nextGoal, t),
          },
          t.intelligencePanel.cadenceDaily,
        ),
      ),
    onError: () => toast.error(t.intelligence.addFailed),
  });

  const updateSubscription = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiFetch<IntelligenceSubscription>(
        `/api/intelligence/subscriptions/${encodeURIComponent(id)}`,
        {
          method: "patch",
          body: { enabled },
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: subscriptionsKey });
    },
    onError: () => toast.error(t.intelligence.updateFailed),
  });

  const deleteSubscription = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean; id: string }>(
        `/api/intelligence/subscriptions/${encodeURIComponent(id)}`,
        { method: "delete" },
      ),
    onSuccess: () => {
      toast.success(t.intelligence.subscriptionDeleted);
      void queryClient.invalidateQueries({ queryKey: subscriptionsKey });
      setSubscriptionToDelete(null);
    },
    onError: () => toast.error(t.intelligence.deleteFailed),
  });

  const runSubscription = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{
        ok: boolean;
        subscription: IntelligenceSubscription;
        report: IntelligenceReport;
      }>(`/api/intelligence/subscriptions/${encodeURIComponent(id)}/run`, {
        method: "post",
        body: {},
      }),
    onSuccess: (data) => {
      toast.success(
        t.intelligence.reportGenerated(data.report.items_analyzed ?? 0),
      );
      void queryClient.invalidateQueries({ queryKey: subscriptionsKey });
      void queryClient.invalidateQueries({ queryKey: reportsKey });
      if (data.report.id) setSelectedReportId(data.report.id);
    },
    onError: () => toast.error(t.intelligence.runSubscriptionFailed),
  });

  const runAllSubscriptions = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; reports_count: number }>(
        "/api/intelligence/run",
        {
          method: "post",
          body: {},
        },
      ),
    onSuccess: (data) => {
      toast.success(t.intelligence.reportsGenerated(data.reports_count));
      void queryClient.invalidateQueries({ queryKey: subscriptionsKey });
      void queryClient.invalidateQueries({ queryKey: reportsKey });
    },
    onError: () => toast.error(t.intelligence.runAllSubscriptionsFailed),
  });

  const subscriptions = subscriptionsQuery.data ?? EMPTY_SUBSCRIPTIONS;
  const reports = reportsQuery.data ?? EMPTY_REPORTS;
  const loading = subscriptionsQuery.isLoading || reportsQuery.isLoading;
  const loadError = subscriptionsQuery.isError || reportsQuery.isError;
  const enabledCount = subscriptions.filter(
    (item) => item.enabled !== false,
  ).length;
  const runningSubscriptionId = runSubscription.isPending
    ? runSubscription.variables
    : null;
  const updatingSubscriptionId = updateSubscription.isPending
    ? updateSubscription.variables?.id
    : null;
  const deletingSubscriptionId = deleteSubscription.isPending
    ? deleteSubscription.variables
    : null;
  const draftReady = Boolean(
    draft?.topic.trim() &&
    draft.display_name.trim() &&
    draft.keywords.length > 0 &&
    draft.timezone.trim(),
  );

  useEffect(() => {
    if (loading || loadError || subscriptions.length > 0) return;
    setBuilderOpen(true);
  }, [loadError, loading, subscriptions.length]);

  const selectedReport = useMemo(() => {
    if (!reports.length) return null;
    return (
      reports.find((report, index) => {
        return reportKey(report, index) === selectedReportId;
      }) ??
      reports[0] ??
      null
    );
  }, [reports, selectedReportId]);

  const selectedReportKey = selectedReport
    ? reportKey(selectedReport, reports.indexOf(selectedReport))
    : null;

  const reportBody = useMemo(() => {
    if (!selectedReport) return "";
    return articleContent(selectedReport, t);
  }, [selectedReport, t]);

  const handleCreateDraft = () => {
    if (!draft) return;
    createSubscription.mutate(draft);
  };

  const handleUseExample = (example: string) => {
    setGoal(example);
    setDraft(null);
    setBuilderOpen(true);
  };

  if (loading) {
    return <BrandLoadingPanel label={t.common.loading} className="min-h-64" />;
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="flex flex-col items-start justify-between gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive sm:flex-row sm:items-center"
      >
        <span>{t.intelligence.loadFailed}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void subscriptionsQuery.refetch();
            void reportsQuery.refetch();
          }}
        >
          <RefreshCwIcon className="mr-1.5 size-3.5" />
          {t.intelligence.retry}
        </Button>
      </div>
    );
  }

  return (
    <div data-testid="intelligence-panel" className="space-y-3.5">
      <IntelligenceSubscriptionBuilder
        builderOpen={builderOpen}
        onToggleOpen={() => setBuilderOpen((value) => !value)}
        goal={goal}
        onGoalChange={setGoal}
        onUseExample={handleUseExample}
        onGenerateDraft={(trimmedGoal) => draftSubscription.mutate(trimmedGoal)}
        isGeneratingDraft={draftSubscription.isPending}
        draft={draft}
        setDraft={setDraft}
        draftReady={draftReady}
        isCreatingSubscription={createSubscription.isPending}
        onCreateDraft={handleCreateDraft}
      />

      <div className="grid gap-3.5 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
        <IntelligenceSubscriptionsSection
          subscriptions={subscriptions}
          reports={reports}
          enabledCount={enabledCount}
          selectedReport={selectedReport}
          selectedReportKey={selectedReportKey}
          isRunningAll={runAllSubscriptions.isPending}
          isRunningAny={runSubscription.isPending}
          runningSubscriptionId={runningSubscriptionId}
          isUpdatingAny={updateSubscription.isPending}
          updatingSubscriptionId={updatingSubscriptionId}
          isDeletingAny={deleteSubscription.isPending}
          deletingSubscriptionId={deletingSubscriptionId}
          onRunAll={() => runAllSubscriptions.mutate()}
          onOpenBuilder={() => setBuilderOpen(true)}
          onUseExample={handleUseExample}
          onSelectReportId={setSelectedReportId}
          onRunSubscription={(id) => runSubscription.mutate(id)}
          onToggleSubscription={(id, enabled) =>
            updateSubscription.mutate({ id, enabled })
          }
          onRequestDelete={setSubscriptionToDelete}
        />

        <IntelligenceReportsSection
          reports={reports}
          enabledCount={enabledCount}
          selectedReportKey={selectedReportKey}
          isRunningAll={runAllSubscriptions.isPending}
          onRunAll={() => runAllSubscriptions.mutate()}
          onSelectReportKey={setSelectedReportId}
        />
      </div>

      {selectedReport && (
        <section className="overflow-hidden rounded-4xl border border-border-default bg-card/70">
          <div className="border-b border-border-default bg-background/40 px-4 py-4">
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border-default bg-background/70 px-2.5 py-1 text-foreground">
                    <BellRingIcon className="size-3.5 text-primary" />
                    {t.intelligencePanel.subscriptionTopic}
                  </span>
                  <span>
                    {selectedReport.topic || t.intelligence.topicReport}
                  </span>
                  {selectedReport.created_at && (
                    <span>{fmtDate(selectedReport.created_at, locale)}</span>
                  )}
                  {typeof selectedReport.items_analyzed === "number" && (
                    <span>
                      {t.intelligence.itemsCount(selectedReport.items_analyzed)}
                    </span>
                  )}
                </div>
                <div className="text-2xl font-semibold leading-tight">
                  {selectedReport.title ||
                    selectedReport.topic ||
                    t.intelligence.topicReport}
                </div>
                {selectedReport.summary && (
                  <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
                    {stripMd(selectedReport.summary)}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs uppercase tracking-wide text-muted-foreground">
                  <span>{t.intelligencePanel.todayPush}</span>
                  <span>
                    {reportDateParts(selectedReport.created_at, t).monthDay}
                  </span>
                </div>
                <ReportCover
                  label={reportTopic(
                    selectedReport,
                    t.intelligence.topicReport,
                  )}
                />
              </div>
            </div>
          </div>

          <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.42fr)]">
            <article className="min-w-0 border-b border-border-default bg-background/70 px-4 py-5 lg:border-b-0 lg:border-r lg:border-border-default">
              <div className="prose prose-sm max-w-none prose-headings:scroll-mt-24 prose-p:leading-7 prose-li:leading-7 prose-a:text-primary">
                {reportBody ? (
                  <MarkdownContent
                    content={reportBody}
                    isLoading={false}
                    rehypePlugins={[]}
                    chatFontSize="medium"
                    className="text-sm"
                  />
                ) : (
                  <div className="text-sm text-muted-foreground">
                    {t.intelligence.noReportsHint}
                  </div>
                )}
              </div>
            </article>

            <aside className="space-y-4 bg-muted/15 px-4 py-5">
              {Array.isArray(selectedReport.findings) &&
                selectedReport.findings.length > 0 && (
                  <div>
                    <div className="mb-2 text-sm font-medium">
                      {t.intelligence.repoSpotlights}
                    </div>
                    <div className="space-y-2">
                      {selectedReport.findings
                        .slice(0, 5)
                        .map((finding, findingIndex) => (
                          <div
                            key={`${selectedReportKey}-finding-${findingIndex}`}
                            className="rounded-lg border border-border-default bg-background/80 px-3 py-2 text-sm leading-6"
                          >
                            {stripMd(finding)}
                          </div>
                        ))}
                    </div>
                  </div>
                )}

              {Array.isArray(selectedReport.items) &&
                selectedReport.items.length > 0 && (
                  <div>
                    <div className="mb-2 text-sm font-medium">
                      {t.intelligence.source}
                    </div>
                    <div className="space-y-2">
                      {selectedReport.items
                        .slice(0, 6)
                        .map((source, sourceIndex) => (
                          <div
                            key={
                              source.id ??
                              `${selectedReportKey}-source-${sourceIndex}`
                            }
                            className="rounded-lg border border-border-default bg-background/80 p-3"
                          >
                            <div className="flex items-center gap-2">
                              <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                                {source.source ?? t.intelligence.web}
                              </span>
                              {source.url ? (
                                <RoutedWebLink
                                  href={source.url}
                                  openTargetSource="intelligence-source"
                                  className="truncate text-sm font-medium text-foreground hover:underline"
                                >
                                  {source.title || source.url}
                                </RoutedWebLink>
                              ) : (
                                <span className="truncate text-sm font-medium text-foreground">
                                  {source.title}
                                </span>
                              )}
                            </div>
                            {source.snippet && (
                              <p className="mt-2 line-clamp-3 text-xs leading-5 text-muted-foreground">
                                {stripMd(source.snippet)}
                              </p>
                            )}
                          </div>
                        ))}
                    </div>
                  </div>
                )}
            </aside>
          </div>
        </section>
      )}

      <IntelligenceDeleteDialog
        subscriptionToDelete={subscriptionToDelete}
        isPending={deleteSubscription.isPending}
        onClose={() => setSubscriptionToDelete(null)}
        onConfirmDelete={(id) => deleteSubscription.mutate(id)}
      />
    </div>
  );
}
