"""Context-pack builder, pipeline stage, review, and canon-commit mixin for Narrative Studio."""

from __future__ import annotations

import copy
import hashlib
import json
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel

from ._store_revisions import (
    NarrativeConflict,
    NarrativeNotFound,
    NarrativeStoreError,
    T,
    _new_id,
    _request_changes,
    _validate_id,
)
from .models import (
    PIPELINE_STAGE_ORDER,
    CanonCommit,
    CanonCommitCreate,
    Chapter,
    ContextPack,
    ContextPackBuildRequest,
    ContextPackUpdate,
    ContextSource,
    Entity,
    Foreshadow,
    NarrativeFact,
    NarrativeProject,
    PipelineRun,
    PipelineRunCreate,
    PipelineRunUpdate,
    PipelineStage,
    PipelineStageSubmit,
    Relationship,
    ReviewRequest,
    ReviewRequestCreate,
    ReviewRequestUpdate,
    ReviewTargetType,
    ReviewVote,
    ReviewVoteCreate,
    ReviewVoteUpdate,
    Scene,
    StateChange,
    StoryArc,
    StoryBranch,
    WorldPack,
    utc_now,
)

if TYPE_CHECKING:
    import threading

_TARGET_COLLECTIONS: dict[ReviewTargetType, tuple[str, type[BaseModel]]] = {
    "world_pack": ("world_packs", WorldPack),
    "branch": ("branches", StoryBranch),
    "story_arc": ("story_arcs", StoryArc),
    "chapter": ("chapters", Chapter),
    "scene": ("scenes", Scene),
    "fact": ("facts", NarrativeFact),
    "state_change": ("state_changes", StateChange),
    "entity": ("entities", Entity),
    "relationship": ("relationships", Relationship),
    "foreshadow": ("foreshadows", Foreshadow),
    "context_pack": ("context_packs", ContextPack),
    "pipeline_run": ("pipeline_runs", PipelineRun),
}


class _NarrativeContextGovernanceMixin:
    """Context assembly, pipeline stage submission, review voting, and canon commits."""

    if TYPE_CHECKING:
        _lock: threading.RLock
        context_max_chars: int
        context_max_items: int

        def _require_project(self, project_id: str) -> NarrativeProject: ...

        def get_project(self, project_id: str) -> NarrativeProject: ...

        def get_branch(self, project_id: str, record_id: str) -> StoryBranch: ...

        def get_chapter(self, project_id: str, record_id: str) -> Chapter: ...

        def _chapter_in_branch(
            self, project_id: str, chapter_id: str | None, branch_id: str
        ) -> str | None: ...

        def get_context_pack(self, project_id: str, record_id: str) -> ContextPack: ...

        def get_pipeline_run(self, project_id: str, record_id: str) -> PipelineRun: ...

        def get_review_request(self, project_id: str, record_id: str) -> ReviewRequest: ...

        def get_review_vote(self, project_id: str, record_id: str) -> ReviewVote: ...

        def list_world_packs(self, project_id: str) -> list[WorldPack]: ...

        def list_story_arcs(
            self, project_id: str, branch_id: str | None = None
        ) -> list[StoryArc]: ...

        def list_facts(
            self, project_id: str, branch_id: str | None = None
        ) -> list[NarrativeFact]: ...

        def list_entities(self, project_id: str, branch_id: str | None = None) -> list[Entity]: ...

        def list_relationships(
            self, project_id: str, branch_id: str | None = None
        ) -> list[Relationship]: ...

        def list_foreshadows(
            self, project_id: str, branch_id: str | None = None
        ) -> list[Foreshadow]: ...

        def list_chapters(self, project_id: str, branch_id: str | None = None) -> list[Chapter]: ...

        def list_state_changes(
            self, project_id: str, branch_id: str | None = None
        ) -> list[StateChange]: ...

        def list_review_votes(self, project_id: str, review_id: str) -> list[ReviewVote]: ...

        def list_review_requests(self, project_id: str) -> list[ReviewRequest]: ...

        def list_canon_commits(self, project_id: str) -> list[CanonCommit]: ...

        def _create_record(self, project_id: str, collection: str, record: T) -> T: ...

        def _update_record(
            self, current: T, collection: str, changes: dict[str, Any], model: type[T]
        ) -> T: ...

        def _get_record(
            self, project_id: str, collection: str, record_id: str, model: type[T]
        ) -> T: ...

    def build_context_pack(self, project_id: str, data: ContextPackBuildRequest) -> ContextPack:
        pid = self._require_project(project_id).id
        branch = self.get_branch(pid, data.branch_id)
        target = self.get_chapter(pid, data.target_chapter_id) if data.target_chapter_id else None
        if target and target.branch_id != branch.id:
            raise NarrativeStoreError("context target chapter belongs to another branch")
        max_chars = min(data.max_chars or self.context_max_chars, self.context_max_chars)
        max_items = min(data.max_items or self.context_max_items, self.context_max_items)
        candidates = self._context_candidates(pid, branch.id, target)
        sources: list[ContextSource] = []
        blocks: list[str] = []
        used = 0
        any_source_truncated = False
        for kind, ref, title, raw_content in candidates:
            if len(sources) >= max_items:
                break
            content = str(raw_content).strip()
            if not content:
                continue
            separator = "\n\n" if blocks else ""
            header = f"[{ref}] {title}\n"
            remaining = max_chars - used - len(separator) - len(header)
            if remaining <= 0:
                break
            excerpt = content[:remaining]
            source_truncated = len(excerpt) < len(content)
            block = f"{header}{excerpt}"
            blocks.append(block)
            used += len(separator) + len(block)
            sources.append(
                ContextSource(
                    ref=ref,
                    kind=kind,
                    title=title,
                    content=excerpt,
                    char_count=len(excerpt),
                    truncated=source_truncated,
                )
            )
            any_source_truncated = any_source_truncated or source_truncated
            if used >= max_chars:
                break
        content = "\n\n".join(blocks)
        omitted_count = max(0, len(candidates) - len(sources))
        record = ContextPack(
            id=(
                _validate_id(data.id, "context pack id")
                if data.id
                else _new_id("context", data.label or branch.name)
            ),
            project_id=pid,
            branch_id=branch.id,
            target_chapter_id=target.id if target else None,
            label=data.label,
            max_chars=max_chars,
            max_items=max_items,
            total_chars=len(content),
            estimated_tokens=(len(content) + 3) // 4,
            omitted_count=omitted_count,
            sources=sources,
            content=content,
            truncated=any_source_truncated or omitted_count > 0,
        )
        return self._create_record(pid, "context_packs", record)

    def update_context_pack(
        self, project_id: str, record_id: str, data: ContextPackUpdate
    ) -> ContextPack:
        return self._update_record(
            self.get_context_pack(project_id, record_id),
            "context_packs",
            _request_changes(data),
            ContextPack,
        )

    def _context_candidates(
        self, project_id: str, branch_id: str, target: Chapter | None
    ) -> list[tuple[str, str, str, str]]:
        rows: list[tuple[str, str, str, str]] = []
        for pack in self.list_world_packs(project_id):
            if pack.summary:
                rows.append(("world_pack", f"world_pack:{pack.id}", pack.name, pack.summary))
            for resource in pack.resources:
                text = resource.excerpt or f"{resource.category}: {resource.relative_path}"
                rows.append(
                    (
                        "world_resource",
                        f"world_pack:{pack.id}/resource:{resource.relative_path}",
                        resource.relative_path,
                        text,
                    )
                )
        for arc in self.list_story_arcs(project_id, branch_id):
            content = "\n".join([arc.summary, *arc.beats]).strip()
            rows.append(("story_arc", f"story_arc:{arc.id}@r{arc.revision}", arc.name, content))
        for fact in self.list_facts(project_id, branch_id):
            rows.append(
                (
                    "fact",
                    f"fact:{fact.id}@r{fact.revision}",
                    fact.subject,
                    f"{fact.subject} — {fact.predicate} — {fact.object}",
                )
            )
        for entity in self.list_entities(project_id, branch_id):
            attributes = json.dumps(entity.attributes, ensure_ascii=False, sort_keys=True)
            text = "\n".join(
                value for value in (entity.summary, attributes) if value and value != "{}"
            )
            rows.append(("entity", f"entity:{entity.id}@r{entity.revision}", entity.name, text))
        for relation in self.list_relationships(project_id, branch_id):
            text = f"{relation.from_entity_id} — {relation.kind} — {relation.to_entity_id}"
            if relation.summary:
                text += f"\n{relation.summary}"
            rows.append(
                (
                    "relationship",
                    f"relationship:{relation.id}@r{relation.revision}",
                    relation.kind,
                    text,
                )
            )
        for item in self.list_foreshadows(project_id, branch_id):
            text = f"Setup: {item.setup}\nPayoff: {item.intended_payoff}\nStatus: {item.status}"
            rows.append(
                (
                    "foreshadow",
                    f"foreshadow:{item.id}@r{item.revision}",
                    item.title,
                    text,
                )
            )
        chapters = self.list_chapters(project_id, branch_id)
        if target:
            chapters = [chapter for chapter in chapters if chapter.ordinal < target.ordinal]
        for chapter in chapters:
            text = "\n".join(value for value in (chapter.summary, chapter.body) if value)
            rows.append(
                (
                    "previous_chapter",
                    f"chapter:{chapter.id}@r{chapter.revision}",
                    f"{chapter.ordinal}. {chapter.title}",
                    text,
                )
            )
        for change in self.list_state_changes(project_id, branch_id):
            text = (
                f"{change.entity_id}.{change.field}: "
                f"{json.dumps(change.before, ensure_ascii=False)} -> "
                f"{json.dumps(change.after, ensure_ascii=False)}"
            )
            if change.reason:
                text += f"\n{change.reason}"
            rows.append(
                (
                    "branch_state",
                    f"state_change:{change.id}@r{change.revision}",
                    f"{change.entity_id}.{change.field}",
                    text,
                )
            )
        return rows

    def create_pipeline_run(self, project_id: str, data: PipelineRunCreate) -> PipelineRun:
        pid = self._require_project(project_id).id
        branch = self.get_branch(pid, data.branch_id)
        chapter_id = self._chapter_in_branch(pid, data.chapter_id, branch.id)
        context_pack_id = None
        if data.context_pack_id:
            pack = self.get_context_pack(pid, data.context_pack_id)
            if pack.branch_id != branch.id:
                raise NarrativeStoreError("pipeline context pack belongs to another branch")
            context_pack_id = pack.id
        stages = [
            PipelineStage(id=name, name=name, ordinal=index)
            for index, name in enumerate(PIPELINE_STAGE_ORDER, start=1)
        ]
        record = PipelineRun(
            id=(
                _validate_id(data.id, "pipeline run id")
                if data.id
                else _new_id("pipeline", data.goal)
            ),
            project_id=pid,
            branch_id=branch.id,
            chapter_id=chapter_id,
            context_pack_id=context_pack_id,
            goal=data.goal,
            stages=stages,
        )
        return self._create_record(pid, "pipeline_runs", record)

    def update_pipeline_run(
        self, project_id: str, run_id: str, data: PipelineRunUpdate
    ) -> PipelineRun:
        current = self.get_pipeline_run(project_id, run_id)
        if current.status == "complete":
            raise NarrativeConflict("completed pipeline runs are immutable")
        if current.status == "active" and data.status == "active":
            return current
        return self._update_record(
            current,
            "pipeline_runs",
            {"status": data.status},
            PipelineRun,
        )

    def submit_pipeline_stage(
        self,
        project_id: str,
        run_id: str,
        stage_name: str,
        data: PipelineStageSubmit,
    ) -> PipelineRun:
        with self._lock:
            current = self.get_pipeline_run(project_id, run_id)
            if current.status != "active":
                raise NarrativeConflict("pipeline run is not active")
            if current.current_stage != stage_name:
                raise NarrativeConflict(
                    f"pipeline expects stage {current.current_stage}, not {stage_name}"
                )
            stages = [stage.model_copy(deep=True) for stage in current.stages]
            target = next((stage for stage in stages if stage.id == stage_name), None)
            if target is None:
                raise NarrativeStoreError(f"unknown pipeline stage: {stage_name}")
            if target.status == "submitted":
                raise NarrativeConflict(f"pipeline stage already submitted: {stage_name}")
            target.status = "submitted"
            target.output = data.output
            target.source_refs = data.source_refs
            target.submitted_by = data.submitted_by
            target.submitted_at = utc_now()
            target.updated_at = target.submitted_at
            next_index = target.ordinal
            next_stage = (
                PIPELINE_STAGE_ORDER[next_index] if next_index < len(PIPELINE_STAGE_ORDER) else None
            )
            status = "active" if next_stage else "complete"
            return self._update_record(
                current,
                "pipeline_runs",
                {"stages": stages, "current_stage": next_stage, "status": status},
                PipelineRun,
            )

    def create_review_request(
        self, project_id: str, data: ReviewRequestCreate, *, actor_source: str
    ) -> ReviewRequest:
        pid = self._require_project(project_id).id
        target = self.get_candidate(project_id, data.target_type, data.target_id)
        record = ReviewRequest(
            id=(
                _validate_id(data.id, "review request id")
                if data.id
                else _new_id("review", data.title)
            ),
            project_id=pid,
            target_type=data.target_type,
            target_id=str(target.id),
            target_revision=int(target.revision),
            title=data.title,
            summary=data.summary,
            blocking=data.blocking,
            requested_by=data.requested_by,
            actor_source=actor_source,
        )
        return self._create_record(pid, "review_requests", record)

    def update_review_request(
        self, project_id: str, review_id: str, data: ReviewRequestUpdate
    ) -> ReviewRequest:
        current = self.get_review_request(project_id, review_id)
        if data.status == "resolved" and not data.resolution.strip():
            raise NarrativeStoreError("resolving a review requires a resolution")
        return self._update_record(
            current,
            "review_requests",
            data.model_dump(),
            ReviewRequest,
        )

    def create_review_vote(
        self,
        project_id: str,
        review_id: str,
        data: ReviewVoteCreate,
        *,
        actor_source: str,
    ) -> ReviewVote:
        with self._lock:
            pid = self._require_project(project_id).id
            review = self.get_review_request(pid, review_id)
            voter_key = data.voter_id.strip().casefold()
            for vote in self.list_review_votes(pid, review.id):
                if vote.voter_id.strip().casefold() == voter_key:
                    raise NarrativeConflict("review voter has already voted")
            record = ReviewVote(
                id=_new_id("vote", data.voter_id),
                project_id=pid,
                review_request_id=review.id,
                voter_id=data.voter_id,
                decision=data.decision,
                rationale=data.rationale,
                actor_source=actor_source,
            )
            return self._create_record(pid, "review_votes", record)

    def update_review_vote(
        self,
        project_id: str,
        review_id: str,
        vote_id: str,
        data: ReviewVoteUpdate,
    ) -> ReviewVote:
        current = self.get_review_vote(project_id, vote_id)
        if current.review_request_id != _validate_id(review_id, "review request id"):
            raise NarrativeNotFound("vote not found in review request")
        return self._update_record(
            current,
            "review_votes",
            data.model_dump(),
            ReviewVote,
        )

    def review_detail(self, project_id: str, review_id: str) -> dict[str, Any]:
        project = self.get_project(project_id)
        review = self.get_review_request(project.id, review_id)
        votes = self.list_review_votes(project.id, review.id)
        approve = sum(vote.decision == "approve" for vote in votes)
        reject = sum(vote.decision == "reject" for vote in votes)
        abstain = sum(vote.decision == "abstain" for vote in votes)
        decisive = approve + reject
        approval_ratio = approve / decisive if decisive else 0.0
        blockers = [
            row
            for row in self.list_review_requests(project.id)
            if row.target_type == review.target_type
            and row.target_id == review.target_id
            and row.blocking
            and row.status == "open"
        ]
        return {
            **review.model_dump(mode="json"),
            "votes": [vote.model_dump(mode="json") for vote in votes],
            "vote_counts": {
                "approve": approve,
                "reject": reject,
                "abstain": abstain,
                "total": len(votes),
            },
            "quorum_required": project.governance.review_quorum,
            "quorum_received": len(votes),
            "approval_ratio_required": project.governance.approval_ratio,
            "approval_ratio": approval_ratio,
            "blockers": [blocker.model_dump(mode="json") for blocker in blockers],
        }

    def list_review_details(self, project_id: str) -> list[dict[str, Any]]:
        return [
            self.review_detail(project_id, review.id)
            for review in self.list_review_requests(project_id)
        ]

    def create_canon_commit(
        self,
        project_id: str,
        data: CanonCommitCreate,
        *,
        actor_source: str,
    ) -> CanonCommit:
        with self._lock:
            return self._create_canon_commit_locked(
                project_id,
                data,
                actor_source=actor_source,
            )

    def _create_canon_commit_locked(
        self,
        project_id: str,
        data: CanonCommitCreate,
        *,
        actor_source: str,
    ) -> CanonCommit:
        if not data.confirm:
            raise NarrativeStoreError("canon commit requires confirm=true")
        project = self.get_project(project_id)
        review = self.get_review_request(project.id, data.review_request_id)
        detail = self.review_detail(project.id, review.id)
        if detail["quorum_received"] < detail["quorum_required"]:
            raise NarrativeConflict("review quorum has not been reached")
        if detail["approval_ratio"] < detail["approval_ratio_required"]:
            raise NarrativeConflict("review approval ratio has not been reached")
        if detail["blockers"]:
            raise NarrativeConflict("unresolved blocking reviews prevent canon commit")
        target = self.get_candidate(project.id, review.target_type, review.target_id)
        if int(target.revision) != review.target_revision:
            raise NarrativeConflict("candidate changed after review was requested")
        for existing in self.list_canon_commits(project.id):
            if existing.review_request_id == review.id:
                raise NarrativeConflict("review already has a canon commit")
        snapshot = copy.deepcopy(target.model_dump(mode="json"))
        canonical_json = json.dumps(
            snapshot,
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        )
        commit = CanonCommit(
            id=_new_id("canon", review.target_id),
            project_id=project.id,
            review_request_id=review.id,
            target_type=review.target_type,
            target_id=review.target_id,
            target_revision=review.target_revision,
            snapshot=snapshot,
            snapshot_sha256=hashlib.sha256(canonical_json.encode("utf-8")).hexdigest(),
            governance={
                "review_quorum": detail["quorum_required"],
                "quorum_received": detail["quorum_received"],
                "approval_ratio_required": detail["approval_ratio_required"],
                "approval_ratio": detail["approval_ratio"],
                "vote_counts": detail["vote_counts"],
                "actor_source": actor_source,
            },
            committed_by=data.committed_by,
            message=data.message,
            actor_source=actor_source,
        )
        return self._create_record(project.id, "canon_commits", commit)

    def get_candidate(self, project_id: str, target_type: ReviewTargetType, target_id: str) -> Any:
        collection, model = _TARGET_COLLECTIONS[target_type]
        return self._get_record(project_id, collection, target_id, model)
