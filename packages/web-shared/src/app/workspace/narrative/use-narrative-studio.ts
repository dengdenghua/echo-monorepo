import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  commitCanonReview,
  createBranch,
  createChapter,
  createContextPack,
  createNarrativeProject,
  createPipelineRun,
  createReviewRequest,
  createScene,
  getNarrativeStatus,
  importEchoUniverse,
  listNarrativeProjects,
  loadNarrativeExtensions,
  loadNarrativeWorkspace,
  submitPipelineStage,
  updateChapter,
  updateScene,
  voteReviewRequest,
  type NarrativeBranch,
  type NarrativeContextPack,
  type NarrativeExtensions,
  type NarrativePipelineRun,
  type NarrativeProject,
  type NarrativeReviewRequest,
  type NarrativeStudioStatus,
  type NarrativeWorkspace,
} from "./api";
import {
  buildStoryVolumes,
  nextChapterOrdinal,
  nextSceneOrdinal,
} from "./story-model";
import type {
  InspectorTab,
  NarrativeAgentCandidate,
  NarrativeAgentMessage,
} from "./studio-panels";
import {
  type CreateMode,
  errorMessage,
  type GovernanceAction,
} from "./studio-primitives";

export function useNarrativeStudio() {
  const [status, setStatus] = useState<NarrativeStudioStatus | null>(null);
  const [projects, setProjects] = useState<NarrativeProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState("");
  const [workspace, setWorkspace] = useState<NarrativeWorkspace | null>(null);
  const [extensions, setExtensions] = useState<NarrativeExtensions | null>(
    null,
  );
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [selectedChapterId, setSelectedChapterId] = useState("");
  const [selectedSceneId, setSelectedSceneId] = useState("");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("world");
  const [createMode, setCreateMode] = useState<CreateMode>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [loadingExtensions, setLoadingExtensions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionKey, setActionKey] = useState("");
  const [agentActionKey, setAgentActionKey] = useState("");
  const [agentCandidate, setAgentCandidate] =
    useState<NarrativeAgentCandidate | null>(null);
  const [agentMessage, setAgentMessage] =
    useState<NarrativeAgentMessage | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeContextPack, setActiveContextPack] =
    useState<NarrativeContextPack | null>(null);
  const [commitReview, setCommitReview] =
    useState<NarrativeReviewRequest | null>(null);
  const [governanceAction, setGovernanceAction] =
    useState<GovernanceAction | null>(null);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const agentAbortRef = useRef<AbortController | null>(null);
  const agentExecutionRef = useRef(0);

  const [projectTitle, setProjectTitle] = useState("");
  const [projectPremise, setProjectPremise] = useState("");
  const [projectLanguage, setProjectLanguage] = useState("zh");
  const [branchName, setBranchName] = useState("");
  const [branchPurpose, setBranchPurpose] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newSummary, setNewSummary] = useState("");

  const [draftTitle, setDraftTitle] = useState("");
  const [draftSummary, setDraftSummary] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftGoal, setDraftGoal] = useState("");
  const [draftConflict, setDraftConflict] = useState("");
  const [draftOutcome, setDraftOutcome] = useState("");

  const refreshProjects = useCallback(async (preferredId?: string) => {
    setLoadingProjects(true);
    setError("");
    try {
      const rows = await listNarrativeProjects();
      setProjects(rows);
      setActiveProjectId((current) => {
        const candidate = preferredId || current;
        return rows.some((project) => project.id === candidate)
          ? candidate
          : (rows[0]?.id ?? "");
      });
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  const refreshWorkspace = useCallback(async (projectId: string) => {
    if (!projectId) {
      setWorkspace(null);
      return;
    }
    setLoadingWorkspace(true);
    setError("");
    try {
      const next = await loadNarrativeWorkspace(projectId);
      setWorkspace(next);
      setSelectedBranchId((current) => {
        if (next.branches.some((branch) => branch.id === current))
          return current;
        return (
          next.project.default_branch_id ||
          next.branches.find((branch) => branch.id === "main")?.id ||
          next.branches[0]?.id ||
          ""
        );
      });
    } catch (nextError) {
      setWorkspace(null);
      setError(errorMessage(nextError));
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const refreshExtensions = useCallback(async (projectId: string) => {
    if (!projectId) {
      setExtensions(null);
      return;
    }
    setLoadingExtensions(true);
    try {
      const next = await loadNarrativeExtensions(projectId);
      setExtensions(next);
    } catch (nextError) {
      setExtensions({
        arcs: [],
        entities: [],
        relationships: [],
        foreshadows: [],
        contextPacks: [],
        pipelineRuns: [],
        reviewRequests: [],
        canonCommits: [],
        warnings: [errorMessage(nextError)],
      });
    } finally {
      setLoadingExtensions(false);
    }
  }, []);

  useEffect(() => {
    void refreshProjects();
    void getNarrativeStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, [refreshProjects]);

  useEffect(() => {
    void refreshWorkspace(activeProjectId);
    setExtensions(null);
    setActiveContextPack(null);
    void refreshExtensions(activeProjectId);
  }, [activeProjectId, refreshExtensions, refreshWorkspace]);

  useEffect(() => {
    agentExecutionRef.current += 1;
    agentAbortRef.current?.abort();
    agentAbortRef.current = null;
    setAgentActionKey("");
    setAgentCandidate(null);
    setAgentMessage(null);
  }, [activeProjectId, selectedChapterId, selectedSceneId]);

  useEffect(
    () => () => {
      agentAbortRef.current?.abort();
    },
    [],
  );

  const branchChapters = useMemo(
    () =>
      workspace?.chapters
        .filter((chapter) => chapter.branch_id === selectedBranchId)
        .sort((left, right) => left.ordinal - right.ordinal) ?? [],
    [selectedBranchId, workspace?.chapters],
  );

  useEffect(() => {
    if (!branchChapters.some((chapter) => chapter.id === selectedChapterId)) {
      setSelectedChapterId(branchChapters[0]?.id ?? "");
      setSelectedSceneId("");
    }
  }, [branchChapters, selectedChapterId]);

  const selectedChapter = useMemo(
    () =>
      workspace?.chapters.find((chapter) => chapter.id === selectedChapterId) ??
      null,
    [selectedChapterId, workspace?.chapters],
  );
  const selectedScene = useMemo(
    () =>
      workspace?.scenes.find((scene) => scene.id === selectedSceneId) ?? null,
    [selectedSceneId, workspace?.scenes],
  );

  useEffect(() => {
    const packs = extensions?.contextPacks ?? [];
    const matching = packs.filter(
      (pack) =>
        pack.chapter_id === selectedChapterId &&
        (!selectedSceneId ||
          !pack.scene_id ||
          pack.scene_id === selectedSceneId),
    );
    setActiveContextPack(
      (current) =>
        matching.at(-1) ??
        (current?.chapter_id === selectedChapterId &&
        (!selectedSceneId ||
          !current.scene_id ||
          current.scene_id === selectedSceneId)
          ? current
          : null),
    );
  }, [extensions?.contextPacks, selectedChapterId, selectedSceneId]);

  useEffect(() => {
    const source = selectedScene || selectedChapter;
    setDraftTitle(source?.title ?? "");
    setDraftBody(source?.body ?? "");
    setDraftSummary(
      selectedChapter && !selectedScene ? selectedChapter.summary : "",
    );
    setDraftGoal(selectedScene?.goal ?? "");
    setDraftConflict(selectedScene?.conflict ?? "");
    setDraftOutcome(selectedScene?.outcome ?? "");
  }, [selectedChapter, selectedScene]);

  const volumes = useMemo(
    () =>
      buildStoryVolumes(
        workspace?.chapters ?? [],
        workspace?.scenes ?? [],
        selectedBranchId,
      ),
    [selectedBranchId, workspace?.chapters, workspace?.scenes],
  );

  const editorDirty = selectedScene
    ? draftTitle !== selectedScene.title ||
      draftBody !== selectedScene.body ||
      draftGoal !== selectedScene.goal ||
      draftConflict !== selectedScene.conflict ||
      draftOutcome !== selectedScene.outcome
    : selectedChapter
      ? draftTitle !== selectedChapter.title ||
        draftBody !== selectedChapter.body ||
        draftSummary !== selectedChapter.summary
      : false;

  async function saveEditor() {
    if (!workspace || !selectedChapter) return;
    setSaving(true);
    setError("");
    try {
      if (selectedScene) {
        await updateScene(
          workspace.project.id,
          selectedChapter.id,
          selectedScene.id,
          {
            title: draftTitle,
            goal: draftGoal,
            conflict: draftConflict,
            outcome: draftOutcome,
            body: draftBody,
          },
        );
      } else {
        await updateChapter(workspace.project.id, selectedChapter.id, {
          title: draftTitle,
          summary: draftSummary,
          body: draftBody,
        });
      }
      await refreshWorkspace(workspace.project.id);
      setNotice("候选稿已保存");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setSaving(false);
    }
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createMode) return;
    setBusy(true);
    setError("");
    try {
      if (createMode === "project") {
        const created = await createNarrativeProject({
          title: projectTitle.trim(),
          premise: projectPremise.trim(),
          language: projectLanguage,
        });
        await refreshProjects(created.id);
        setNotice("项目已创建，默认 main 候选分支已就绪");
      } else if (workspace && createMode === "branch") {
        const created = await createBranch(workspace.project.id, {
          name: branchName.trim(),
          purpose: branchPurpose.trim(),
          base_branch_id: selectedBranchId || undefined,
        });
        await refreshWorkspace(workspace.project.id);
        setSelectedBranchId(created.id);
        setNotice("候选分支已创建");
      } else if (workspace && createMode === "chapter" && selectedBranchId) {
        const created = await createChapter(workspace.project.id, {
          branch_id: selectedBranchId,
          ordinal: nextChapterOrdinal(workspace.chapters, selectedBranchId),
          title: newTitle.trim(),
          summary: newSummary.trim(),
          body: "",
        });
        await refreshWorkspace(workspace.project.id);
        setSelectedChapterId(created.id);
        setSelectedSceneId("");
        setNotice("候选章节已创建");
      } else if (workspace && createMode === "scene" && selectedChapter) {
        const created = await createScene(
          workspace.project.id,
          selectedChapter.id,
          {
            branch_id: selectedChapter.branch_id,
            ordinal: nextSceneOrdinal(workspace.scenes, selectedChapter.id),
            title: newTitle.trim(),
            goal: newSummary.trim(),
            body: "",
          },
        );
        await refreshWorkspace(workspace.project.id);
        setSelectedSceneId(created.id);
        setNotice("候选场景已创建");
      }
      setCreateMode(null);
      setProjectTitle("");
      setProjectPremise("");
      setBranchName("");
      setBranchPurpose("");
      setNewTitle("");
      setNewSummary("");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setBusy(false);
    }
  }

  async function importEcho() {
    if (!workspace) return;
    setBusy(true);
    setError("");
    try {
      const result = await importEchoUniverse(workspace.project.id, {
        pack_name: "ECHO Universe",
        include_content: true,
      });
      if (result.imported) {
        await refreshWorkspace(workspace.project.id);
        await refreshExtensions(workspace.project.id);
        setInspectorTab("world");
        setNotice(`已导入 ${result.inventory.total_files} 份 ECHO 资料`);
      } else {
        setError(result.reason || "未找到可导入的 ECHO 世界资料");
      }
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setBusy(false);
    }
  }

  async function buildContextPack(tokenBudget: number) {
    if (!workspace || !selectedChapter) return;
    setActionKey("context:build");
    setError("");
    try {
      const created = await createContextPack(workspace.project.id, {
        branch_id: selectedChapter.branch_id,
        chapter_id: selectedChapter.id,
        scene_id: selectedScene?.id,
        token_budget: tokenBudget,
        max_chars: tokenBudget * 4,
        max_items: 48,
        query: selectedScene?.goal || selectedChapter.summary || draftTitle,
      });
      setActiveContextPack(created);
      await refreshExtensions(workspace.project.id);
      setInspectorTab("continuity");
      setNotice(
        `上下文包已构建：${created.sources.length} 个来源，约 ${created.token_count.toLocaleString()} tokens`,
      );
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setActionKey("");
    }
  }

  async function startPipeline() {
    if (!workspace || !selectedChapter) return;
    setActionKey("pipeline:create");
    setError("");
    try {
      await createPipelineRun(workspace.project.id, {
        branch_id: selectedChapter.branch_id,
        chapter_id: selectedChapter.id,
        scene_id: selectedScene?.id,
        context_pack_id: activeContextPack?.id,
        objective: selectedScene?.goal || selectedChapter.summary || draftTitle,
      });
      await refreshExtensions(workspace.project.id);
      setInspectorTab("pipeline");
      setNotice("创作流水线已创建，等待第一阶段提交");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setActionKey("");
    }
  }

  async function submitStage(run: NarrativePipelineRun, stageId: string) {
    if (!workspace || !selectedChapter) return;
    const key = `stage:${run.id}:${stageId}`;
    setActionKey(key);
    setError("");
    try {
      await submitPipelineStage(workspace.project.id, run.id, stageId, {
        actor: "human-editor",
        output: {
          target_type: selectedScene ? "scene" : "chapter",
          target_id: selectedScene?.id || selectedChapter.id,
          title: draftTitle,
          body: draftBody,
          summary: selectedScene ? undefined : draftSummary,
          context_pack_id: activeContextPack?.id,
        },
        notes: "由叙事工坊人工提交当前候选稿快照",
      });
      await refreshExtensions(workspace.project.id);
      setNotice("阶段产物已真实提交");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setActionKey("");
    }
  }

  function cancelAgentStage() {
    agentAbortRef.current?.abort();
  }

  async function submitAgentCandidate(candidate: NarrativeAgentCandidate) {
    if (!workspace || !selectedChapter) return;
    const key = `stage:${candidate.runId}:${candidate.stageId}`;
    setActionKey(key);
    setError("");
    try {
      await submitPipelineStage(
        workspace.project.id,
        candidate.runId,
        candidate.stageId,
        {
          actor: "human-editor",
          output: candidate.output,
          notes:
            "人工审阅后显式提交的 AI 候选产物；生成阶段本身未自动推进流水线",
        },
      );
      setAgentCandidate(null);
      setAgentMessage(null);
      await refreshExtensions(workspace.project.id);
      setNotice("AI 候选产物已由人工显式提交，流水线已推进");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setActionKey("");
    }
  }

  async function submitReview() {
    if (!workspace || !selectedChapter) return;
    const target = selectedScene || selectedChapter;
    setActionKey("review:create");
    setError("");
    try {
      await createReviewRequest(workspace.project.id, {
        target_type: selectedScene ? "scene" : "chapter",
        target_id: target.id,
        branch_id: selectedChapter.branch_id,
        chapter_id: selectedChapter.id,
        revision: 1,
        title: `${target.title} · 正典审核`,
        summary:
          (selectedScene
            ? [
                selectedScene.goal,
                selectedScene.conflict,
                selectedScene.outcome,
              ]
                .filter(Boolean)
                .join("；")
            : selectedChapter.summary) || "请审核当前候选修订与连续性状态。",
        blocking: false,
        requested_by: "human-editor",
      });
      await refreshExtensions(workspace.project.id);
      setInspectorTab("canon");
      setGovernanceAction(null);
      setNotice("正典审核请求已提交，尚未进入正典");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setActionKey("");
    }
  }

  async function castReviewVote(
    review: NarrativeReviewRequest,
    decision: "approve" | "reject" | "abstain",
  ) {
    if (!workspace) return;
    const key = `vote:${review.id}:${decision}`;
    setActionKey(key);
    setError("");
    try {
      await voteReviewRequest(workspace.project.id, review.id, {
        actor: "human-editor",
        decision,
        rationale:
          decision === "approve"
            ? "人工编辑确认当前候选修订可继续治理流程"
            : "人工编辑要求继续修订",
      });
      await refreshExtensions(workspace.project.id);
      setGovernanceAction(null);
      setNotice(decision === "approve" ? "赞成票已记录" : "反对票已记录");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setActionKey("");
    }
  }

  async function confirmCanonCommit(actor: string, rationale: string) {
    if (!workspace || !commitReview) return;
    setActionKey(`commit:${commitReview.id}`);
    setError("");
    try {
      await commitCanonReview(workspace.project.id, commitReview.id, {
        actor,
        rationale,
        confirm: true,
      });
      await refreshExtensions(workspace.project.id);
      setCommitReview(null);
      setNotice("正典提交已由服务端确认并记录");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setActionKey("");
    }
  }

  const activeBranch: NarrativeBranch | undefined = workspace?.branches.find(
    (branch) => branch.id === selectedBranchId,
  );

  return {
    status,
    projects,
    activeProjectId,
    setActiveProjectId,
    workspace,
    extensions,
    selectedBranchId,
    setSelectedBranchId,
    selectedChapterId,
    setSelectedChapterId,
    selectedSceneId,
    setSelectedSceneId,
    inspectorTab,
    setInspectorTab,
    createMode,
    setCreateMode,
    loadingProjects,
    loadingWorkspace,
    loadingExtensions,
    busy,
    saving,
    actionKey,
    agentActionKey,
    setAgentActionKey,
    agentCandidate,
    setAgentCandidate,
    agentMessage,
    setAgentMessage,
    error,
    setError,
    notice,
    setNotice,
    activeContextPack,
    commitReview,
    setCommitReview,
    governanceAction,
    setGovernanceAction,
    integrationsOpen,
    setIntegrationsOpen,
    agentAbortRef,
    agentExecutionRef,
    projectTitle,
    setProjectTitle,
    projectPremise,
    setProjectPremise,
    projectLanguage,
    setProjectLanguage,
    branchName,
    setBranchName,
    branchPurpose,
    setBranchPurpose,
    newTitle,
    setNewTitle,
    newSummary,
    setNewSummary,
    draftTitle,
    setDraftTitle,
    draftSummary,
    setDraftSummary,
    draftBody,
    setDraftBody,
    draftGoal,
    setDraftGoal,
    draftConflict,
    setDraftConflict,
    draftOutcome,
    setDraftOutcome,
    selectedChapter,
    selectedScene,
    volumes,
    editorDirty,
    activeBranch,
    refreshWorkspace,
    refreshExtensions,
    saveEditor,
    submitCreate,
    importEcho,
    buildContextPack,
    startPipeline,
    submitStage,
    cancelAgentStage,
    submitAgentCandidate,
    submitReview,
    castReviewVote,
    confirmCanonCommit,
  };
}
