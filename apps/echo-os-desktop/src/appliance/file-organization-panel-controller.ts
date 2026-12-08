import { useEffect, useRef, useState } from "react";

import { requestHighRiskApproval } from "./approval";
import { downloadFile } from "./files";
import {
  applyOrganizationPlan,
  canApplyOrganizationPlan,
  cancelOrganizationPlan,
  createOrganizationPlan,
  createOrganizationUndoPlan,
  fetchOrganizationPlan,
  fetchOrganizationPlans,
  fetchOrganizationResult,
  isOrganizationPlanId,
  OrganizationApiError,
  type OrganizationPlan,
  type OrganizationPlanList,
  type OrganizationResult,
} from "./file-organization";
import {
  matchesSearch,
  searchText,
  storageKey,
} from "./file-organization-panel-helpers";

export function useFileOrganizationPanelController({
  path,
  onChanged,
}: {
  path: string;
  onChanged?: () => void;
}) {
  const [plan, setPlan] = useState<OrganizationPlan | null>(null);
  const [result, setResult] = useState<OrganizationResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approvalPlan, setApprovalPlan] = useState<OrganizationPlan | null>(
    null,
  );
  const [reconciling, setReconciling] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [filter, setFilter] = useState<"all" | "review">("all");
  const [query, setQuery] = useState("");
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<OrganizationPlanList | null>(null);
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [lookupId, setLookupId] = useState("");
  const discoverySequence = useRef(0);
  const generation = useRef(0);
  const busyRef = useRef<string | null>(null);
  const cancelRef = useRef(false);
  const currentPlan = useRef<OrganizationPlan | null>(null);
  const resultSequence = useRef(0);
  const latestResult = useRef(result);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const discover = async () => {
    const ticket = generation.current;
    const sequence = ++discoverySequence.current;
    setDiscoveryBusy(true);
    setDiscoveryError(null);
    // Do not retain old summaries after a denied or failed refresh.
    setDiscovery(null);
    try {
      const next = await fetchOrganizationPlans(path);
      if (
        generation.current === ticket &&
        discoverySequence.current === sequence
      )
        setDiscovery(next);
    } catch (reason) {
      if (
        generation.current === ticket &&
        discoverySequence.current === sequence
      )
        setDiscoveryError(
          reason instanceof Error ? reason.message : "无法读取最近整理计划",
        );
    } finally {
      if (
        generation.current === ticket &&
        discoverySequence.current === sequence
      )
        setDiscoveryBusy(false);
    }
  };
  const discoverRef = useRef(discover);
  discoverRef.current = discover;

  const remember = (next: OrganizationPlan) => {
    if (next.path !== path)
      throw new OrganizationApiError("保存的计划属于其他目录，请重新预览");
    currentPlan.current = next;
    setPlan(next);
    latestResult.current = next.result ?? null;
    setResult(next.result ?? null);
    setFilter("all");
    setQuery("");
    setPreviewExpanded(false);
    setDownloadBusy(null);
    setLookupId("");
    try {
      localStorage.setItem(storageKey(path), next.planId);
    } catch {
      setError("浏览器无法保存恢复入口，请保持页面打开直到操作结束。");
    }
  };

  useEffect(() => {
    const ticket = ++generation.current;
    busyRef.current = null;
    cancelRef.current = false;
    currentPlan.current = null;
    latestResult.current = null;
    setPlan(null);
    setResult(null);
    setError(null);
    setApprovalPlan(null);
    setReconciling(false);
    setCancelling(false);
    setDownloadBusy(null);
    setFilter("all");
    setQuery("");
    setPreviewExpanded(false);
    setLookupId("");
    void discoverRef.current();
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(storageKey(path));
    } catch {
      /* Service authorization remains authoritative. */
    }
    if (isOrganizationPlanId(saved)) {
      busyRef.current = "loading";
      setBusy("loading");
      void fetchOrganizationPlan(saved)
        .then(async (next) => {
          if (generation.current !== ticket) return;
          if (next.path !== path)
            throw new OrganizationApiError(
              "保存的计划不属于此目录，请重新预览",
            );
          currentPlan.current = next;
          latestResult.current = next.result ?? null;
          setPlan(next);
          setResult(next.result ?? null);
          if (!next.result) {
            try {
              const recovered = await fetchOrganizationResult(next.planId);
              if (generation.current === ticket) {
                if (recovered.direction !== next.direction)
                  throw new OrganizationApiError(
                    "执行记录与计划不一致，请重新读取",
                  );
                latestResult.current = recovered;
                setResult(recovered);
              }
            } catch (reason) {
              if (
                !(
                  reason instanceof OrganizationApiError &&
                  reason.status === 404
                )
              )
                throw reason;
            }
          }
        })
        .catch((reason: unknown) => {
          if (generation.current !== ticket) return;
          currentPlan.current = null;
          latestResult.current = null;
          setPlan(null);
          setResult(null);
          setError(
            reason instanceof Error ? reason.message : "无法恢复上次整理记录",
          );
        })
        .finally(() => {
          if (generation.current === ticket) {
            busyRef.current = null;
            setBusy(null);
          }
        });
    } else setBusy(null);
    return () => {
      generation.current += 1;
      resultSequence.current += 1;
    };
  }, [path]);

  const acceptResult = (next: OrganizationResult, ticket: number) => {
    if (
      generation.current !== ticket ||
      currentPlan.current?.planId !== next.planId
    )
      return;
    if (currentPlan.current.direction !== next.direction)
      throw new OrganizationApiError("执行记录与当前计划不一致，请刷新结果");
    // A delayed apply response must not hide a terminal receipt already read by polling.
    if (next.state === "running" && latestResult.current?.executionComplete)
      return;
    resultSequence.current += 1;
    latestResult.current = next;
    setResult(next);
    setReconciling(next.state === "running");
    setError(null);
    onChangedRef.current?.();
  };

  const readResult = async (missingIsExpected = false) => {
    const selected = currentPlan.current;
    if (!selected) return;
    const ticket = generation.current;
    const sequence = ++resultSequence.current;
    try {
      const next = await fetchOrganizationResult(selected.planId);
      if (
        ticket !== generation.current ||
        sequence !== resultSequence.current ||
        selected.planId !== currentPlan.current?.planId
      )
        return;
      if (selected.direction !== next.direction)
        throw new OrganizationApiError("执行记录与当前计划不一致，请刷新结果");
      if (next.state === "running" && latestResult.current?.executionComplete)
        return;
      latestResult.current = next;
      setResult(next);
      setReconciling(next.state === "running");
      if (next.state !== "running") setError(null);
      if (next.state !== "running") onChangedRef.current?.();
    } catch (reason) {
      if (ticket !== generation.current || sequence !== resultSequence.current)
        return;
      if (
        missingIsExpected &&
        reason instanceof OrganizationApiError &&
        reason.status === 404
      )
        return;
      if (
        reason instanceof OrganizationApiError &&
        [401, 403].includes(reason.status)
      ) {
        currentPlan.current = null;
        latestResult.current = null;
        setPlan(null);
        setResult(null);
        setApprovalPlan(null);
        setReconciling(false);
      }
      setError(reason instanceof Error ? reason.message : "无法读取整理结果");
    }
  };
  const readResultRef = useRef(readResult);
  readResultRef.current = readResult;
  const active =
    busy === "applying" || result?.state === "running" || reconciling;
  const planId = plan?.planId;
  useEffect(() => {
    if (!active || !planId) return;
    let pending = false;
    const timer = window.setInterval(() => {
      if (pending) return;
      pending = true;
      void readResultRef.current().finally(() => {
        pending = false;
      });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [active, planId]);

  const makePlan = async (undo = false) => {
    if (busyRef.current || active) return;
    const selected = currentPlan.current;
    if (undo && !selected) return;
    const ticket = generation.current;
    busyRef.current = "planning";
    setBusy("planning");
    setError(null);
    try {
      const next = undo
        ? await createOrganizationUndoPlan(selected!.planId)
        : await createOrganizationPlan(path);
      if (generation.current !== ticket) return;
      remember(next);
      setReconciling(false);
    } catch (reason) {
      if (generation.current === ticket)
        setError(reason instanceof Error ? reason.message : "无法生成整理预览");
    } finally {
      if (generation.current === ticket) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  };

  const choosePlan = async (id: string) => {
    if (busyRef.current || active || approvalPlan) return;
    if (!isOrganizationPlanId(id)) {
      setError("请输入完整的 64 位计划编号");
      return;
    }
    const ticket = generation.current;
    busyRef.current = "loading";
    setBusy("loading");
    setError(null);
    setReconciling(false);
    currentPlan.current = null;
    latestResult.current = null;
    resultSequence.current += 1;
    setPlan(null);
    setResult(null);
    setQuery("");
    setDownloadBusy(null);
    try {
      let next = await fetchOrganizationPlan(id);
      if (generation.current !== ticket) return;
      if (next.path !== path)
        throw new OrganizationApiError(
          "此计划不属于当前目录，请打开对应目录后查看",
        );
      if (!next.result) {
        try {
          const recovered = await fetchOrganizationResult(id);
          if (recovered.direction !== next.direction)
            throw new OrganizationApiError("执行记录与计划不一致，请重新读取");
          next = { ...next, result: recovered };
        } catch (reason) {
          if (
            !(reason instanceof OrganizationApiError && reason.status === 404)
          )
            throw reason;
        }
      }
      if (generation.current !== ticket) return;
      remember(next);
      setLookupId("");
    } catch (reason) {
      if (generation.current === ticket)
        setError(reason instanceof Error ? reason.message : "无法读取所选计划");
    } finally {
      if (generation.current === ticket) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  };

  const confirm = async (password: string) => {
    const selected = approvalPlan;
    if (
      busyRef.current ||
      !selected ||
      !canApplyOrganizationPlan(selected) ||
      selected.planId !== currentPlan.current?.planId
    )
      return;
    const ticket = generation.current;
    let applying = false;
    busyRef.current = "approval";
    setBusy("approval");
    setError(null);
    try {
      const approval = await requestHighRiskApproval(
        selected.approval.action,
        selected.planId,
        password,
      );
      if (
        generation.current !== ticket ||
        currentPlan.current?.planId !== selected.planId
      )
        return;
      setApprovalPlan(null);
      applying = true;
      busyRef.current = "applying";
      setBusy("applying");
      latestResult.current = null;
      setReconciling(true);
      resultSequence.current += 1;
      const next = await applyOrganizationPlan(
        selected.planId,
        approval.approvalToken,
      );
      acceptResult(next, ticket);
    } catch (reason) {
      if (generation.current !== ticket) return;
      if (!applying) throw reason;
      setError(
        reason instanceof Error ? reason.message : "执行结果待核实，请刷新结果",
      );
      // The server may already have committed a subset; retain the plan ID.
      const rejected =
        reason instanceof OrganizationApiError &&
        reason.status >= 400 &&
        reason.status < 500;
      setReconciling(!rejected);
      void readResultRef.current(rejected);
    } finally {
      if (generation.current === ticket) {
        busyRef.current = null;
        setBusy(null);
      }
    }
  };

  const cancel = async () => {
    const selected = currentPlan.current;
    if (!selected || cancelRef.current) return;
    const ticket = generation.current;
    cancelRef.current = true;
    setCancelling(true);
    try {
      acceptResult(await cancelOrganizationPlan(selected.planId), ticket);
    } catch (reason) {
      if (generation.current === ticket)
        setError(
          reason instanceof Error
            ? reason.message
            : "未能停止后续操作，请刷新结果",
        );
    } finally {
      if (generation.current === ticket) {
        cancelRef.current = false;
        setCancelling(false);
      }
    }
  };

  const download = async (
    actualPath: string,
    id: string,
    targetPlanId: string,
  ) => {
    if (currentPlan.current?.planId !== targetPlanId) return;
    const ticket = generation.current;
    setDownloadBusy(id);
    try {
      await downloadFile(
        actualPath,
        actualPath.split("/").at(-1) || "document",
        undefined,
        { organizationOriginal: { planId: targetPlanId, entryId: id } },
      );
    } catch (reason) {
      if (
        generation.current === ticket &&
        currentPlan.current?.planId === targetPlanId
      )
        setError(reason instanceof Error ? reason.message : "原件下载失败");
    } finally {
      if (
        generation.current === ticket &&
        currentPlan.current?.planId === targetPlanId
      )
        setDownloadBusy(null);
    }
  };

  const exportResult = () => {
    if (!result) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `document-organization-${result.planId.slice(0, 12)}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const canRetry =
    !!result &&
    !active &&
    result.state !== "completed" &&
    result.counts.uncertain === 0 &&
    !result.results.some((row) => row.status === "uncertain") &&
    (result.finalizationPending === true ||
      result.counts.pending + result.counts.conflicts + result.counts.failed >
        0);
  const showApply = !result || canRetry;
  const hasCommitted =
    !!result &&
    (result.counts.moved > 0 ||
      result.results.some((row) => row.committed === true));
  const searchTerms = searchText(query).trim().split(/\s+/).filter(Boolean);
  const searching = searchTerms.length > 0;
  const entries =
    plan?.entries.filter(
      (row) =>
        (filter === "all" || row.status === "needs_review") &&
        matchesSearch(row, searchTerms),
    ) ?? [];
  const planEntries = new Map(
    plan?.planId === result?.planId && plan?.direction === result?.direction
      ? plan?.entries.map((entry) => [entry.entryId, entry])
      : [],
  );
  const outcomes =
    result?.results
      .map((row) => ({ row, entry: planEntries.get(row.entryId) }))
      .filter(({ row, entry }) => matchesSearch(entry ?? row, searchTerms)) ??
    [];

  return {
    plan,
    result,
    busy,
    error,
    approvalPlan,
    setApprovalPlan,
    reconciling,
    cancelling,
    filter,
    setFilter,
    query,
    setQuery,
    previewExpanded,
    setPreviewExpanded,
    downloadBusy,
    discovery,
    discoveryBusy,
    discoveryError,
    lookupId,
    setLookupId,
    active,
    canRetry,
    showApply,
    hasCommitted,
    searching,
    entries,
    outcomes,
    discover,
    readResult,
    makePlan,
    choosePlan,
    confirm,
    cancel,
    download,
    exportResult,
  };
}
