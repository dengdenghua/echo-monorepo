import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";

import { requestHighRiskApproval } from "@/appliance/approval";
import {
  applyPhotoIndex,
  cancelPhotoIndexJob,
  createPhotoIndexPlan,
  fetchPhotoLibrary,
  fetchPhotoStatus,
  pausePhotoIndexJob,
  PhotoIndexConflictError,
  resumePhotoIndexJob,
  searchPhotos,
  type PhotoIndexJob,
  type PhotoIndexPlan,
  type PhotoItem,
  type PhotoLibrary,
  type PhotoStatus,
} from "@/appliance/photos";
import {
  cleanupImpact,
  indexFailureMessage,
  indexJobActive,
} from "./photos-panel-helpers";

export function usePhotosPanelController({
  open,
  inWindow,
  searchRequest,
  onClose,
}: {
  open: boolean;
  inWindow: boolean;
  searchRequest?: { query: string; selectedPath?: string } | null;
  onClose: () => void;
}) {
  const [library, setLibrary] = useState<PhotoLibrary | null>(null);
  const [status, setStatus] = useState<PhotoStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchMode, setSearchMode] = useState<"semantic" | "filename" | null>(
    null,
  );
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [includeFaces, setIncludeFaces] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [pausePending, setPausePending] = useState(false);
  const [resumePending, setResumePending] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<PhotoIndexPlan | null>(null);
  const [selected, setSelected] = useState<PhotoItem | null>(null);
  // Closing invalidates all work. View and status requests have separate
  // generations so polling can update job facts without replacing a query.
  const session = useRef(0);
  const viewRequest = useRef(0);
  const statusRequest = useRef(0);
  const activeSearch = useRef<string | null>(null);
  const displayedView = useRef<{
    query: string | null;
    mode: "semantic" | "filename" | null;
  }>({ query: null, mode: null });
  const pagePending = useRef(false);
  const manageAllowed = useRef(true);
  const cancellationAllowed = useRef(false);
  const observedJob = useRef<PhotoIndexJob | null>(null);
  const cancelRequest = useRef<object | null>(null);
  const pauseRequest = useRef<object | null>(null);
  const resumeRequest = useRef<object | null>(null);
  const terminalNotice = useRef<string | null>(null);
  const readiness = status?.index.readiness;
  const canManage = status?.index.canManage !== false;
  const canCancel = status?.index.canManage === true;
  const canCleanup = canManage && status?.index.cleanupAvailable === true;
  const pendingCleanupImpact = cleanupImpact(pendingPlan);
  const job = canManage ? status?.job : undefined;
  const jobActive = indexJobActive(job?.state);
  const semanticAvailable =
    readiness?.semantic.available ?? status?.index.backendAvailable ?? false;
  const facesAvailable = readiness?.faces.available ?? semanticAvailable;
  const previewAvailable = readiness?.previewAvailable ?? true;
  const secureReaderUnavailable =
    readiness?.semantic.missingDependencies.includes("secure-file-access") ??
    false;
  const modelLoadFailed =
    readiness?.semantic.state === "load-failed" ||
    readiness?.faces.state === "load-failed";
  const modelLoading =
    readiness?.semantic.state === "loading" ||
    readiness?.faces.state === "loading";

  const readStatus = useCallback(async () => {
    const currentSession = session.current;
    const request = ++statusRequest.current;
    const current = () =>
      currentSession === session.current && request === statusRequest.current;
    try {
      const next = await fetchPhotoStatus();
      if (!current()) return null;
      manageAllowed.current = next.index.canManage !== false;
      cancellationAllowed.current = next.index.canManage === true;
      observedJob.current = next.job;
      setStatus(next);
      return next;
    } catch (reason) {
      if (current()) throw reason;
      return null;
    }
  }, []);

  const refresh = useCallback(
    async (clearQuery = true, withStatus = true) => {
      const currentSession = session.current;
      const request = ++viewRequest.current;
      const current = () =>
        currentSession === session.current && request === viewRequest.current;
      activeSearch.current = null;
      pagePending.current = false;
      if (clearQuery) setQuery("");
      setLoading(true);
      setSearching(false);
      setLoadingMore(false);
      setSearchMode(null);
      setError(null);
      try {
        const [nextLibrary] = await Promise.all([
          fetchPhotoLibrary(),
          withStatus ? readStatus() : Promise.resolve(null),
        ]);
        if (!current()) return;
        displayedView.current = { query: null, mode: null };
        setLibrary(nextLibrary);
      } catch (reason) {
        if (current())
          setError(
            reason instanceof Error ? reason.message : "照片库暂时不可用",
          );
      } finally {
        if (current()) setLoading(false);
      }
    },
    [readStatus],
  );

  const reportJobResult = useCallback(
    (next: PhotoIndexJob, currentView: number) => {
      if (!manageAllowed.current || indexJobActive(next.state)) return;
      const notice = `${next.jobId}:${next.state}`;
      if (terminalNotice.current === notice) return;
      terminalNotice.current = notice;
      if (next.state === "succeeded") {
        toast.success(
          next.cleanupOnly
            ? "旧照片索引已清理，原图未被删除"
            : "照片智能索引已建立",
        );
        if (
          activeSearch.current === null &&
          currentView === viewRequest.current &&
          !pagePending.current
        )
          void refresh(false, false);
      } else if (next.state === "failed") {
        toast.error(
          indexFailureMessage(
            next.error,
            next.result?.partial,
            next.cleanupOnly,
          ),
        );
      }
    },
    [refresh],
  );

  useEffect(() => {
    if (!open) return;
    session.current += 1;
    displayedView.current = { query: null, mode: null };
    manageAllowed.current = true;
    cancellationAllowed.current = false;
    observedJob.current = null;
    cancelRequest.current = null;
    pauseRequest.current = null;
    resumeRequest.current = null;
    terminalNotice.current = null;
    setLibrary(null);
    setStatus(null);
    setSelected(null);
    setPendingPlan(null);
    setPlanning(false);
    setCancelPending(false);
    setPausePending(false);
    setResumePending(false);
    setCancelError(null);
    void refresh();
    return () => {
      session.current += 1;
    };
  }, [open, refresh]);

  useEffect(() => {
    if (!facesAvailable || !canManage || canCleanup) setIncludeFaces(false);
    if (!canManage) setPendingPlan(null);
  }, [facesAvailable, canManage, canCleanup]);

  useEffect(() => {
    if (!open || !jobActive) return;
    let disposed = false;
    let pending = false;
    const timer = window.setInterval(() => {
      if (pending) return;
      pending = true;
      const currentView = viewRequest.current;
      readStatus()
        .then((next) => {
          if (disposed || !next) return;
          reportJobResult(next.job, currentView);
        })
        .catch(() => undefined)
        .finally(() => {
          pending = false;
        });
    }, 2_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [open, jobActive, job?.state, job?.jobId, readStatus, reportJobResult]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (selected) setSelected(null);
      // 窗口形态下 Esc 不关闭整个应用，与其他桌面窗口一致。
      else if (!pendingPlan && !inWindow) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inWindow, onClose, open, pendingPlan, selected]);

  const photos = library?.items ?? [];
  const indexedPercent = useMemo(() => {
    const total = status?.library.imageCount ?? 0;
    if (!total) return 0;
    return Math.min(
      100,
      Math.round(((status?.index.indexed ?? 0) / total) * 100),
    );
  }, [status]);

  const runSearch = useCallback(
    async (value: string) => {
      if (!value) {
        await refresh();
        return;
      }
      const currentSession = session.current;
      const request = ++viewRequest.current;
      const current = () =>
        currentSession === session.current && request === viewRequest.current;
      activeSearch.current = value;
      pagePending.current = false;
      setLoading(false);
      setLoadingMore(false);
      setSearching(true);
      setSearchMode(displayedView.current.mode);
      setError(null);
      try {
        const result = await searchPhotos(value);
        if (!current()) return;
        displayedView.current = { query: value, mode: result.mode };
        setLibrary({
          schema: "echo.photos.library.v1",
          total: result.total,
          offset: 0,
          limit: 50,
          scanTruncated: false,
          unsafeLinksSkipped: status?.library.unsafeLinksSkipped ?? 0,
          items: result.items,
        });
        setSearchMode(result.mode);
      } catch (reason) {
        if (current()) {
          activeSearch.current = displayedView.current.query;
          setSearchMode(displayedView.current.mode);
          toast.error(
            reason instanceof Error ? reason.message : "照片搜索失败",
          );
        }
      } finally {
        if (current()) {
          setSearching(false);
          // Search can be the first model load attempt. Observe its outcome without
          // replacing results, including a valid filename fallback after load failure.
          void readStatus().catch(() => undefined);
        }
      }
    },
    [refresh, readStatus, status?.library.unsafeLinksSkipped],
  );

  const consumedSearch = useRef<object | null>(null);
  const pendingReveal = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      consumedSearch.current = null;
      pendingReveal.current = null;
      return;
    }
    if (!searchRequest || consumedSearch.current === searchRequest) return;
    consumedSearch.current = searchRequest;
    setQuery(searchRequest.query);
    setSelected(null);
    setLibrary(null);
    pendingReveal.current = searchRequest.selectedPath ?? null;
    void runSearch(searchRequest.query);
  }, [open, searchRequest, runSearch]);

  useEffect(() => {
    if (!open || !library || !pendingReveal.current) return;
    const photo = library.items.find(
      (item) => item.path === pendingReveal.current,
    );
    pendingReveal.current = null;
    if (photo) setSelected(photo);
    else
      setError(
        "已恢复相册视图，但当前结果中没有这张照片，可能已移动或不在当前页。",
      );
  }, [open, library]);

  const submitSearch = async (event: FormEvent) => {
    event.preventDefault();
    await runSearch(query.trim());
  };

  const beginIndex = async () => {
    if (
      planning ||
      jobActive ||
      cancelPending ||
      (!semanticAvailable && !canCleanup) ||
      !canManage
    )
      return;
    setPlanning(true);
    const currentSession = session.current;
    try {
      const plan = await createPhotoIndexPlan(
        !canCleanup && includeFaces && facesAvailable,
      );
      if (currentSession !== session.current || !manageAllowed.current) return;
      if (!plan.ready) {
        toast.error(plan.blockers[0]?.message || "智能索引暂不可用");
        void readStatus().catch(() => undefined);
        return;
      }
      if (plan.cleanupOnly && !cleanupImpact(plan)) {
        toast.error("无法确认受影响的索引条目，请刷新后重新预览。");
        return;
      }
      setPendingPlan(plan);
    } catch (reason) {
      if (currentSession === session.current)
        toast.error(
          reason instanceof Error ? reason.message : "无法检查索引计划",
        );
    } finally {
      if (currentSession === session.current) setPlanning(false);
    }
  };

  const confirmIndex = async (password: string) => {
    if (!pendingPlan || !canManage) return;
    const currentSession = session.current;
    const plan = pendingPlan;
    try {
      const approval = await requestHighRiskApproval(
        "photos.index.build",
        plan.planId,
        password,
      );
      if (currentSession !== session.current || !manageAllowed.current) return;
      const result = await applyPhotoIndex(
        plan.planId,
        plan.includeFaces,
        approval.approvalToken,
      );
      if (currentSession !== session.current) return;
      // An earlier status request must not replace the newly accepted job.
      statusRequest.current += 1;
      observedJob.current = result.job;
      setCancelError(null);
      setPendingPlan(null);
      setStatus((current) =>
        current ? { ...current, job: result.job } : current,
      );
      toast.success(
        plan.cleanupOnly
          ? "已在设备后台开始清理旧索引，原图不会被删除"
          : "已在设备后台开始建立索引",
      );
    } catch (reason) {
      if (currentSession !== session.current) return;
      if (reason instanceof PhotoIndexConflictError) {
        setPendingPlan(null);
        toast.error(`${reason.message}。请重新预览索引计划后再确认。`);
        void readStatus().catch(() => undefined);
        return;
      }
      throw reason;
    }
  };

  const cancelIndex = async () => {
    const currentJob = observedJob.current;
    if (
      !cancellationAllowed.current ||
      !currentJob?.jobId ||
      !["running", "pausing", "paused"].includes(currentJob.state) ||
      cancelRequest.current ||
      pauseRequest.current ||
      resumeRequest.current
    )
      return;
    const currentSession = session.current;
    const jobId = currentJob.jobId;
    const request = {};
    const current = () =>
      currentSession === session.current && cancelRequest.current === request;
    cancelRequest.current = request;
    // Invalidate a status read begun before this user action. Polling continues.
    statusRequest.current += 1;
    setCancelPending(true);
    setCancelError(null);
    const currentView = viewRequest.current;
    try {
      const result = await cancelPhotoIndexJob(jobId);
      if (!current() || !cancellationAllowed.current) return;
      const latest = observedJob.current;
      if (latest?.jobId !== jobId || result.job.jobId !== jobId) return;
      // A slow cancellation response must not regress an observed completion.
      if (!indexJobActive(latest.state) && indexJobActive(result.job.state))
        return;
      statusRequest.current += 1;
      observedJob.current = result.job;
      setStatus((value) => (value ? { ...value, job: result.job } : value));
      reportJobResult(result.job, currentView);
      if (!indexJobActive(result.job.state))
        void readStatus().catch(() => undefined);
    } catch (reason) {
      if (current() && cancellationAllowed.current) {
        const message =
          reason instanceof Error
            ? reason.message
            : "未能停止索引，请刷新任务状态后重试";
        setCancelError(message);
        toast.error(message);
        void readStatus().catch(() => undefined);
      }
    } finally {
      if (current()) {
        cancelRequest.current = null;
        setCancelPending(false);
      }
    }
  };

  const pauseIndex = async () => {
    const currentJob = observedJob.current;
    if (
      !cancellationAllowed.current ||
      !currentJob?.jobId ||
      currentJob.state !== "running" ||
      pauseRequest.current ||
      cancelRequest.current
    )
      return;
    const currentSession = session.current;
    const jobId = currentJob.jobId;
    const request = {};
    const current = () =>
      currentSession === session.current && pauseRequest.current === request;
    pauseRequest.current = request;
    statusRequest.current += 1;
    setPausePending(true);
    setCancelError(null);
    try {
      const result = await pausePhotoIndexJob(jobId);
      if (!current() || !cancellationAllowed.current) return;
      const latest = observedJob.current;
      if (latest?.jobId !== jobId || result.job.jobId !== jobId) return;
      if (!indexJobActive(latest.state) && indexJobActive(result.job.state))
        return;
      statusRequest.current += 1;
      observedJob.current = result.job;
      setStatus((value) => (value ? { ...value, job: result.job } : value));
    } catch (reason) {
      if (current() && cancellationAllowed.current) {
        const message =
          reason instanceof Error
            ? reason.message
            : "未能暂停索引，请刷新任务状态后重试";
        setCancelError(message);
        toast.error(message);
        void readStatus().catch(() => undefined);
      }
    } finally {
      if (current()) {
        pauseRequest.current = null;
        setPausePending(false);
      }
    }
  };

  const resumeIndex = async () => {
    const currentJob = observedJob.current;
    if (
      !cancellationAllowed.current ||
      !currentJob?.jobId ||
      currentJob.state !== "paused" ||
      resumeRequest.current ||
      cancelRequest.current ||
      pauseRequest.current
    )
      return;
    const currentSession = session.current;
    const jobId = currentJob.jobId;
    const request = {};
    const current = () =>
      currentSession === session.current && resumeRequest.current === request;
    resumeRequest.current = request;
    statusRequest.current += 1;
    setResumePending(true);
    setCancelError(null);
    try {
      const result = await resumePhotoIndexJob(jobId);
      if (!current() || !cancellationAllowed.current) return;
      const latest = observedJob.current;
      if (latest?.jobId !== jobId || result.job.jobId !== jobId) return;
      statusRequest.current += 1;
      observedJob.current = result.job;
      setStatus((value) => (value ? { ...value, job: result.job } : value));
    } catch (reason) {
      if (current() && cancellationAllowed.current) {
        const message =
          reason instanceof Error
            ? reason.message
            : "未能恢复索引，请刷新任务状态后重试";
        setCancelError(message);
        toast.error(message);
        void readStatus().catch(() => undefined);
      }
    } finally {
      if (current()) {
        resumeRequest.current = null;
        setResumePending(false);
      }
    }
  };

  const loadMore = async () => {
    if (
      !library ||
      pagePending.current ||
      loading ||
      searching ||
      activeSearch.current !== null
    )
      return;
    const currentSession = session.current;
    const request = viewRequest.current;
    const current = () =>
      currentSession === session.current && request === viewRequest.current;
    pagePending.current = true;
    setLoadingMore(true);
    try {
      const next = await fetchPhotoLibrary("", library.items.length, 120);
      if (!current()) return;
      setLibrary((previous) => {
        if (!current()) return previous;
        if (!previous) return next;
        const known = new Set(previous.items.map((item) => item.path));
        return {
          ...next,
          offset: 0,
          items: [
            ...previous.items,
            ...next.items.filter((item) => !known.has(item.path)),
          ],
        };
      });
    } catch (reason) {
      if (current())
        toast.error(
          reason instanceof Error ? reason.message : "更多照片读取失败",
        );
    } finally {
      if (current()) {
        pagePending.current = false;
        setLoadingMore(false);
      }
    }
  };

  return {
    library,
    status,
    loading,
    error,
    query,
    setQuery,
    searchMode,
    searching,
    loadingMore,
    includeFaces,
    setIncludeFaces,
    planning,
    cancelPending,
    pausePending,
    resumePending,
    cancelError,
    pendingPlan,
    setPendingPlan,
    selected,
    setSelected,
    displayedQuery: displayedView.current.query ?? "",
    readiness,
    canManage,
    canCancel,
    canCleanup,
    pendingCleanupImpact,
    job,
    jobActive,
    semanticAvailable,
    facesAvailable,
    previewAvailable,
    secureReaderUnavailable,
    modelLoadFailed,
    modelLoading,
    photos,
    indexedPercent,
    refresh,
    submitSearch,
    beginIndex,
    confirmIndex,
    cancelIndex,
    pauseIndex,
    resumeIndex,
    loadMore,
  };
}
