"""Atomic, project-isolated JSON storage and governance for Narrative Studio."""

from __future__ import annotations

import copy
import json
import os
import threading
from pathlib import Path
from typing import Any
from uuid import uuid4

from ._store_context import (  # noqa: F401
    _TARGET_COLLECTIONS,
    _NarrativeContextGovernanceMixin,
)
from ._store_revisions import (  # noqa: F401
    _ID_RE,
    _VERSIONED_COLLECTIONS,
    NarrativeConflict,
    NarrativeNotFound,
    NarrativeStoreError,
    T,
    _atomic_write_json,
    _NarrativeRevisionMixin,
    _new_id,
    _request_changes,
    _slug,
    _validate_id,
)
from .models import (
    BranchCreate,
    CanonCommit,
    Chapter,
    ChapterCreate,
    ChapterUpdate,
    ContextPack,
    Entity,
    EntityCreate,
    EntityUpdate,
    FactCreate,
    Foreshadow,
    ForeshadowCreate,
    ForeshadowUpdate,
    GovernancePolicy,
    NarrativeFact,
    NarrativeProject,
    PipelineRun,
    ProjectCreate,
    ProjectUpdate,
    Relationship,
    RelationshipCreate,
    RelationshipUpdate,
    ReviewRequest,
    ReviewVote,
    RevisionActorSource,
    Scene,
    SceneCreate,
    SceneUpdate,
    StateChange,
    StateChangeCreate,
    StoryArc,
    StoryArcCreate,
    StoryArcUpdate,
    StoryBranch,
    WorldPack,
    WorldPackCreate,
    WorldResource,
    utc_now,
)

_V2_SCHEMA = "echo.narrative-studio.project.v2"
_BASE_COLLECTIONS = (
    "world_packs",
    "branches",
    "chapters",
    "scenes",
    "facts",
    "state_changes",
)
_V2_COLLECTIONS = (
    "story_arcs",
    "entities",
    "relationships",
    "foreshadows",
    "context_packs",
    "pipeline_runs",
    "review_requests",
    "review_votes",
    "canon_commits",
)
_COLLECTIONS = (*_BASE_COLLECTIONS, *_V2_COLLECTIONS)


class NarrativeStore(_NarrativeContextGovernanceMixin, _NarrativeRevisionMixin):
    """One directory per story project; every record is an atomic JSON file."""

    def __init__(
        self,
        data_dir: Path | str,
        *,
        default_review_quorum: int = 2,
        default_approval_ratio: float = 0.67,
        context_max_chars: int = 60_000,
        context_max_items: int = 200,
        history_max_snapshot_bytes: int = 16 * 1024 * 1024,
        history_max_revisions_per_record: int = 500,
        history_max_entries_per_project: int = 20_000,
    ) -> None:
        self.data_dir = Path(data_dir).expanduser().resolve()
        self.projects_dir = self.data_dir / "projects"
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self.default_governance = GovernancePolicy(
            review_quorum=default_review_quorum,
            approval_ratio=default_approval_ratio,
        )
        self.context_max_chars = max(256, int(context_max_chars))
        self.context_max_items = max(1, int(context_max_items))
        self.history_max_snapshot_bytes = max(1024, int(history_max_snapshot_bytes))
        self.history_max_revisions_per_record = max(1, int(history_max_revisions_per_record))
        self.history_max_entries_per_project = max(1, int(history_max_entries_per_project))
        self._lock = threading.RLock()

    # -- Project lifecycle and v1 -> v2 migration ---------------------------------

    def create_project(self, data: ProjectCreate) -> NarrativeProject:
        project_id = (
            _validate_id(data.id, "project id") if data.id else _new_id("project", data.title)
        )
        branch_id = "main"
        governance = self.default_governance.model_copy(
            update={
                "review_quorum": data.review_quorum or self.default_governance.review_quorum,
                "approval_ratio": data.approval_ratio or self.default_governance.approval_ratio,
            }
        )
        project = NarrativeProject(
            id=project_id,
            title=data.title,
            premise=data.premise,
            language=data.language,
            default_branch_id=branch_id,
            governance=governance,
        )
        project_dir = self._project_dir(project_id)
        with self._lock:
            if project_dir.exists():
                raise NarrativeConflict(f"project already exists: {project_id}")
            staging = self.projects_dir / f".{project_id}.{uuid4().hex}.tmp"
            try:
                for collection in _COLLECTIONS:
                    (staging / collection).mkdir(parents=True, exist_ok=True)
                (staging / "revisions" / "chapters").mkdir(parents=True, exist_ok=True)
                (staging / "revisions" / "scenes").mkdir(parents=True, exist_ok=True)
                _atomic_write_json(staging / "project.json", project.model_dump(mode="json"))
                main = StoryBranch(
                    id=branch_id,
                    project_id=project_id,
                    name="Main candidate branch",
                    purpose="Default non-canonical writing branch",
                )
                _atomic_write_json(
                    staging / "branches" / f"{branch_id}.json", main.model_dump(mode="json")
                )
                os.replace(staging, project_dir)
            except BaseException:
                if staging.exists():
                    import shutil

                    shutil.rmtree(staging, ignore_errors=True)
                raise
        return project

    def list_projects(self) -> list[NarrativeProject]:
        rows: list[NarrativeProject] = []
        with self._lock:
            for path in sorted(self.projects_dir.glob("*/project.json")):
                try:
                    rows.append(self._load_project(path, persist_migration=True))
                except (OSError, ValueError, TypeError):
                    continue
        return sorted(rows, key=lambda row: (row.updated_at, row.id), reverse=True)

    def get_project(self, project_id: str) -> NarrativeProject:
        path = self._project_dir(project_id) / "project.json"
        if not path.is_file():
            raise NarrativeNotFound(f"project not found: {project_id}")
        with self._lock:
            return self._load_project(path, persist_migration=True)

    def update_project(self, project_id: str, data: ProjectUpdate) -> NarrativeProject:
        current = self.get_project(project_id)
        changes = _request_changes(data)
        governance = current.governance
        if "review_quorum" in changes or "approval_ratio" in changes:
            governance = governance.model_copy(
                update={
                    "review_quorum": changes.pop("review_quorum", governance.review_quorum),
                    "approval_ratio": changes.pop("approval_ratio", governance.approval_ratio),
                }
            )
            changes["governance"] = governance
        changes["updated_at"] = utc_now()
        updated = NarrativeProject.model_validate({**current.model_dump(mode="python"), **changes})
        with self._lock:
            _atomic_write_json(
                self._project_dir(current.id) / "project.json",
                updated.model_dump(mode="json"),
            )
        return updated

    def project_detail(self, project_id: str) -> dict[str, Any]:
        project = self.get_project(project_id)
        # Keep the v1 `counts` response stable for existing clients. New clients
        # get every v2 collection in the additive `extended_counts` field.
        base_counts = {
            name: len(self._record_paths(project.id, name)) for name in _BASE_COLLECTIONS
        }
        extended = {name: len(self._record_paths(project.id, name)) for name in _COLLECTIONS}
        return {
            "project": project.model_dump(mode="json"),
            "counts": base_counts,
            "extended_counts": extended,
        }

    def _load_project(self, path: Path, *, persist_migration: bool) -> NarrativeProject:
        payload = self._read_json(path)
        original_schema = str(payload.get("schema_version") or "pre-v1")
        if original_schema in {"pre-v1", "echo.narrative-studio.project.v1"}:
            payload = copy.deepcopy(payload)
            payload["schema_version"] = _V2_SCHEMA
            payload["migrated_from"] = original_schema
            payload.setdefault("governance", self.default_governance.model_dump(mode="json"))
            project = NarrativeProject.model_validate(payload)
            if persist_migration:
                _atomic_write_json(path, project.model_dump(mode="json"))
            return project
        return NarrativeProject.model_validate(payload)

    # -- v1 candidate records -------------------------------------------------------

    def create_world_pack(self, project_id: str, data: WorldPackCreate) -> WorldPack:
        pid = self._require_project(project_id).id
        record = WorldPack(
            id=_validate_id(data.id, "world pack id") if data.id else _new_id("pack", data.name),
            project_id=pid,
            name=data.name,
            summary=data.summary,
            resources=data.resources,
            metadata=data.metadata,
        )
        return self._create_record(pid, "world_packs", record)

    def create_imported_world_pack(
        self,
        project_id: str,
        *,
        name: str,
        source_root: str,
        resources: list[WorldResource],
        metadata: dict[str, Any],
    ) -> WorldPack:
        pid = self._require_project(project_id).id
        record = WorldPack(
            id=_new_id("pack", name),
            project_id=pid,
            name=name,
            summary=f"Candidate import ({len(resources)} text resources).",
            source_kind="echo-universe-engine",
            source_root=source_root,
            resources=resources,
            metadata=metadata,
        )
        return self._create_record(pid, "world_packs", record)

    def create_branch(self, project_id: str, data: BranchCreate) -> StoryBranch:
        pid = self._require_project(project_id).id
        if data.base_branch_id:
            self.get_branch(pid, data.base_branch_id)
        record = StoryBranch(
            id=_validate_id(data.id, "branch id") if data.id else _new_id("branch", data.name),
            project_id=pid,
            name=data.name,
            base_branch_id=data.base_branch_id,
            purpose=data.purpose,
        )
        return self._create_record(pid, "branches", record)

    def create_chapter(
        self,
        project_id: str,
        data: ChapterCreate,
        *,
        actor: str = "local",
        actor_source: RevisionActorSource = "local",
    ) -> Chapter:
        pid = self._require_project(project_id).id
        branch = self.get_branch(pid, data.branch_id)
        record = Chapter(
            id=_validate_id(data.id, "chapter id") if data.id else _new_id("chapter", data.title),
            project_id=pid,
            branch_id=branch.id,
            ordinal=data.ordinal,
            title=data.title,
            summary=data.summary,
            body=data.body,
            status=data.status,
        )
        return self._create_versioned_record(
            pid,
            "chapters",
            record,
            actor=actor,
            actor_source=actor_source,
        )

    def update_chapter(
        self,
        project_id: str,
        chapter_id: str,
        data: ChapterUpdate,
        *,
        expected_revision: int | None = None,
        actor: str = "local",
        actor_source: RevisionActorSource = "local",
    ) -> Chapter:
        changes = _request_changes(data)
        body_expected = changes.pop("expected_revision", None)
        expected = expected_revision if expected_revision is not None else body_expected
        with self._lock:
            current = self.get_chapter(project_id, chapter_id)
            return self._update_versioned_record(
                current,
                "chapters",
                changes,
                Chapter,
                expected_revision=expected,
                actor=actor,
                actor_source=actor_source,
            )

    def create_scene(
        self,
        project_id: str,
        chapter_id: str,
        data: SceneCreate,
        *,
        actor: str = "local",
        actor_source: RevisionActorSource = "local",
    ) -> Scene:
        pid = self._require_project(project_id).id
        chapter = self.get_chapter(pid, chapter_id)
        if chapter.branch_id != _validate_id(data.branch_id, "branch id"):
            raise NarrativeStoreError("scene branch must match its chapter branch")
        if data.pov_character_id:
            entity = self.get_entity(pid, data.pov_character_id)
            if entity.kind != "character":
                raise NarrativeStoreError("scene point of view must reference a character")
        record = Scene(
            id=_validate_id(data.id, "scene id") if data.id else _new_id("scene", data.title),
            project_id=pid,
            branch_id=chapter.branch_id,
            chapter_id=chapter.id,
            ordinal=data.ordinal,
            title=data.title,
            goal=data.goal,
            conflict=data.conflict,
            outcome=data.outcome,
            pov_character_id=data.pov_character_id,
            body=data.body,
            status=data.status,
        )
        return self._create_versioned_record(
            pid,
            "scenes",
            record,
            actor=actor,
            actor_source=actor_source,
        )

    def update_scene(
        self,
        project_id: str,
        chapter_id: str,
        scene_id: str,
        data: SceneUpdate,
        *,
        expected_revision: int | None = None,
        actor: str = "local",
        actor_source: RevisionActorSource = "local",
    ) -> Scene:
        changes = _request_changes(data)
        body_expected = changes.pop("expected_revision", None)
        expected = expected_revision if expected_revision is not None else body_expected
        with self._lock:
            current = self.get_scene(project_id, scene_id)
            if current.chapter_id != _validate_id(chapter_id, "chapter id"):
                raise NarrativeNotFound("scene not found in chapter")
            if changes.get("pov_character_id"):
                entity = self.get_entity(project_id, str(changes["pov_character_id"]))
                if entity.kind != "character":
                    raise NarrativeStoreError("scene point of view must reference a character")
            return self._update_versioned_record(
                current,
                "scenes",
                changes,
                Scene,
                expected_revision=expected,
                actor=actor,
                actor_source=actor_source,
            )

    def create_fact(self, project_id: str, data: FactCreate) -> NarrativeFact:
        pid = self._require_project(project_id).id
        branch_id = self._optional_branch(pid, data.branch_id)
        if data.scope != "world" and branch_id is None:
            raise NarrativeStoreError("non-world facts require branch_id")
        record = NarrativeFact(
            id=_validate_id(data.id, "fact id") if data.id else _new_id("fact", data.subject),
            project_id=pid,
            branch_id=branch_id,
            subject=data.subject,
            predicate=data.predicate,
            object=data.object,
            scope=data.scope,
            source_refs=data.source_refs,
            confidence=data.confidence,
        )
        return self._create_record(pid, "facts", record)

    def create_state_change(self, project_id: str, data: StateChangeCreate) -> StateChange:
        pid = self._require_project(project_id).id
        branch = self.get_branch(pid, data.branch_id)
        chapter_id = None
        scene_id = None
        if data.chapter_id:
            chapter = self.get_chapter(pid, data.chapter_id)
            if chapter.branch_id != branch.id:
                raise NarrativeStoreError("state change chapter belongs to another branch")
            chapter_id = chapter.id
        if data.scene_id:
            scene = self.get_scene(pid, data.scene_id)
            if scene.branch_id != branch.id:
                raise NarrativeStoreError("state change scene belongs to another branch")
            if chapter_id and scene.chapter_id != chapter_id:
                raise NarrativeStoreError("state change scene belongs to another chapter")
            chapter_id = chapter_id or scene.chapter_id
            scene_id = scene.id
        record = StateChange(
            id=(
                _validate_id(data.id, "state change id")
                if data.id
                else _new_id("change", f"{data.entity_id}-{data.field}")
            ),
            project_id=pid,
            branch_id=branch.id,
            chapter_id=chapter_id,
            scene_id=scene_id,
            entity_id=data.entity_id,
            field=data.field,
            before=data.before,
            after=data.after,
            reason=data.reason,
            source_refs=data.source_refs,
        )
        return self._create_record(pid, "state_changes", record)

    # -- Structured world model ------------------------------------------------------

    def create_story_arc(self, project_id: str, data: StoryArcCreate) -> StoryArc:
        pid = self._require_project(project_id).id
        branch = self.get_branch(pid, data.branch_id)
        self._validate_arc_range(data.start_chapter_ordinal, data.end_chapter_ordinal)
        record = StoryArc(
            id=_validate_id(data.id, "story arc id") if data.id else _new_id("arc", data.name),
            project_id=pid,
            branch_id=branch.id,
            name=data.name,
            summary=data.summary,
            start_chapter_ordinal=data.start_chapter_ordinal,
            end_chapter_ordinal=data.end_chapter_ordinal,
            beats=data.beats,
            status=data.status,
        )
        return self._create_record(pid, "story_arcs", record)

    def update_story_arc(self, project_id: str, record_id: str, data: StoryArcUpdate) -> StoryArc:
        current = self.get_story_arc(project_id, record_id)
        changes = _request_changes(data)
        start = changes.get("start_chapter_ordinal", current.start_chapter_ordinal)
        end = changes.get("end_chapter_ordinal", current.end_chapter_ordinal)
        self._validate_arc_range(start, end)
        return self._update_record(current, "story_arcs", changes, StoryArc)

    def create_entity(self, project_id: str, data: EntityCreate) -> Entity:
        pid = self._require_project(project_id).id
        branch_id = self._optional_branch(pid, data.branch_id)
        record = Entity(
            id=_validate_id(data.id, "entity id") if data.id else _new_id("entity", data.name),
            project_id=pid,
            branch_id=branch_id,
            kind=data.kind,
            name=data.name,
            summary=data.summary,
            aliases=data.aliases,
            attributes=data.attributes,
            source_refs=data.source_refs,
        )
        return self._create_record(pid, "entities", record)

    def update_entity(self, project_id: str, record_id: str, data: EntityUpdate) -> Entity:
        return self._update_record(
            self.get_entity(project_id, record_id),
            "entities",
            _request_changes(data),
            Entity,
        )

    def create_relationship(self, project_id: str, data: RelationshipCreate) -> Relationship:
        pid = self._require_project(project_id).id
        branch_id = self._optional_branch(pid, data.branch_id)
        from_entity = self.get_entity(pid, data.from_entity_id)
        to_entity = self.get_entity(pid, data.to_entity_id)
        record = Relationship(
            id=(
                _validate_id(data.id, "relationship id")
                if data.id
                else _new_id("relation", f"{from_entity.name}-{to_entity.name}")
            ),
            project_id=pid,
            branch_id=branch_id,
            from_entity_id=from_entity.id,
            to_entity_id=to_entity.id,
            kind=data.kind,
            summary=data.summary,
            bidirectional=data.bidirectional,
            attributes=data.attributes,
            source_refs=data.source_refs,
        )
        return self._create_record(pid, "relationships", record)

    def update_relationship(
        self, project_id: str, record_id: str, data: RelationshipUpdate
    ) -> Relationship:
        return self._update_record(
            self.get_relationship(project_id, record_id),
            "relationships",
            _request_changes(data),
            Relationship,
        )

    def create_foreshadow(self, project_id: str, data: ForeshadowCreate) -> Foreshadow:
        pid = self._require_project(project_id).id
        branch = self.get_branch(pid, data.branch_id)
        setup_id = self._chapter_in_branch(pid, data.setup_chapter_id, branch.id)
        payoff_id = self._chapter_in_branch(pid, data.payoff_chapter_id, branch.id)
        record = Foreshadow(
            id=(
                _validate_id(data.id, "foreshadow id")
                if data.id
                else _new_id("foreshadow", data.title)
            ),
            project_id=pid,
            branch_id=branch.id,
            title=data.title,
            setup=data.setup,
            intended_payoff=data.intended_payoff,
            setup_chapter_id=setup_id,
            payoff_chapter_id=payoff_id,
            status=data.status,
            source_refs=data.source_refs,
        )
        return self._create_record(pid, "foreshadows", record)

    def update_foreshadow(
        self, project_id: str, record_id: str, data: ForeshadowUpdate
    ) -> Foreshadow:
        current = self.get_foreshadow(project_id, record_id)
        changes = _request_changes(data)
        if "payoff_chapter_id" in changes:
            changes["payoff_chapter_id"] = self._chapter_in_branch(
                project_id, changes["payoff_chapter_id"], current.branch_id
            )
        return self._update_record(current, "foreshadows", changes, Foreshadow)

    # -- Listing and lookup -----------------------------------------------------------

    def list_world_packs(self, project_id: str) -> list[WorldPack]:
        return self._list_records(project_id, "world_packs", WorldPack)

    def list_branches(self, project_id: str) -> list[StoryBranch]:
        return self._list_records(project_id, "branches", StoryBranch)

    def list_chapters(self, project_id: str, branch_id: str | None = None) -> list[Chapter]:
        rows = self._list_records(project_id, "chapters", Chapter)
        if branch_id:
            clean = _validate_id(branch_id, "branch id")
            rows = [row for row in rows if row.branch_id == clean]
        return sorted(rows, key=lambda row: (row.ordinal, row.id))

    def list_scenes(self, project_id: str, chapter_id: str | None = None) -> list[Scene]:
        rows = self._list_records(project_id, "scenes", Scene)
        if chapter_id:
            clean = _validate_id(chapter_id, "chapter id")
            rows = [row for row in rows if row.chapter_id == clean]
        return sorted(rows, key=lambda row: (row.ordinal, row.id))

    def list_facts(self, project_id: str, branch_id: str | None = None) -> list[NarrativeFact]:
        rows = self._list_records(project_id, "facts", NarrativeFact)
        if branch_id:
            clean = _validate_id(branch_id, "branch id")
            rows = [row for row in rows if row.branch_id in (None, clean)]
        return rows

    def list_state_changes(
        self, project_id: str, branch_id: str | None = None
    ) -> list[StateChange]:
        rows = self._list_records(project_id, "state_changes", StateChange)
        if branch_id:
            clean = _validate_id(branch_id, "branch id")
            rows = [row for row in rows if row.branch_id == clean]
        return rows

    def list_story_arcs(self, project_id: str, branch_id: str | None = None) -> list[StoryArc]:
        rows = self._list_records(project_id, "story_arcs", StoryArc)
        return self._filter_branch(rows, branch_id, include_global=False)

    def list_entities(self, project_id: str, branch_id: str | None = None) -> list[Entity]:
        rows = self._list_records(project_id, "entities", Entity)
        return self._filter_branch(rows, branch_id, include_global=True)

    def list_relationships(
        self, project_id: str, branch_id: str | None = None
    ) -> list[Relationship]:
        rows = self._list_records(project_id, "relationships", Relationship)
        return self._filter_branch(rows, branch_id, include_global=True)

    def list_foreshadows(self, project_id: str, branch_id: str | None = None) -> list[Foreshadow]:
        rows = self._list_records(project_id, "foreshadows", Foreshadow)
        return self._filter_branch(rows, branch_id, include_global=False)

    def list_context_packs(self, project_id: str) -> list[ContextPack]:
        return self._list_records(project_id, "context_packs", ContextPack)

    def list_pipeline_runs(self, project_id: str) -> list[PipelineRun]:
        return self._list_records(project_id, "pipeline_runs", PipelineRun)

    def list_review_requests(self, project_id: str) -> list[ReviewRequest]:
        return self._list_records(project_id, "review_requests", ReviewRequest)

    def list_review_votes(self, project_id: str, review_id: str) -> list[ReviewVote]:
        clean = _validate_id(review_id, "review request id")
        rows = self._list_records(project_id, "review_votes", ReviewVote)
        return [row for row in rows if row.review_request_id == clean]

    def list_canon_commits(self, project_id: str) -> list[CanonCommit]:
        return self._list_records(project_id, "canon_commits", CanonCommit)

    def get_branch(self, project_id: str, record_id: str) -> StoryBranch:
        return self._get_record(project_id, "branches", record_id, StoryBranch)

    def get_chapter(self, project_id: str, record_id: str) -> Chapter:
        return self._get_record(project_id, "chapters", record_id, Chapter)

    def get_scene(self, project_id: str, record_id: str) -> Scene:
        return self._get_record(project_id, "scenes", record_id, Scene)

    def get_scene_in_chapter(self, project_id: str, chapter_id: str, scene_id: str) -> Scene:
        return self._scene_in_chapter(project_id, chapter_id, scene_id)

    def get_story_arc(self, project_id: str, record_id: str) -> StoryArc:
        return self._get_record(project_id, "story_arcs", record_id, StoryArc)

    def get_entity(self, project_id: str, record_id: str) -> Entity:
        return self._get_record(project_id, "entities", record_id, Entity)

    def get_relationship(self, project_id: str, record_id: str) -> Relationship:
        return self._get_record(project_id, "relationships", record_id, Relationship)

    def get_foreshadow(self, project_id: str, record_id: str) -> Foreshadow:
        return self._get_record(project_id, "foreshadows", record_id, Foreshadow)

    def get_context_pack(self, project_id: str, record_id: str) -> ContextPack:
        return self._get_record(project_id, "context_packs", record_id, ContextPack)

    def get_pipeline_run(self, project_id: str, record_id: str) -> PipelineRun:
        return self._get_record(project_id, "pipeline_runs", record_id, PipelineRun)

    def get_review_request(self, project_id: str, record_id: str) -> ReviewRequest:
        return self._get_record(project_id, "review_requests", record_id, ReviewRequest)

    def get_review_vote(self, project_id: str, record_id: str) -> ReviewVote:
        return self._get_record(project_id, "review_votes", record_id, ReviewVote)

    def get_canon_commit(self, project_id: str, record_id: str) -> CanonCommit:
        return self._get_record(project_id, "canon_commits", record_id, CanonCommit)

    # -- Internal invariants ----------------------------------------------------------

    def _optional_branch(self, project_id: str, branch_id: str | None) -> str | None:
        return self.get_branch(project_id, branch_id).id if branch_id else None

    def _chapter_in_branch(
        self, project_id: str, chapter_id: str | None, branch_id: str
    ) -> str | None:
        if not chapter_id:
            return None
        chapter = self.get_chapter(project_id, chapter_id)
        if chapter.branch_id != branch_id:
            raise NarrativeStoreError("chapter belongs to another branch")
        return chapter.id

    @staticmethod
    def _validate_arc_range(start: int | None, end: int | None) -> None:
        if start is not None and end is not None and end < start:
            raise NarrativeStoreError("story arc end must not precede its start")

    @staticmethod
    def _filter_branch(rows: list[T], branch_id: str | None, *, include_global: bool) -> list[T]:
        if not branch_id:
            return rows
        clean = _validate_id(branch_id, "branch id")
        accepted = (None, clean) if include_global else (clean,)
        return [row for row in rows if getattr(row, "branch_id", None) in accepted]

    def _require_project(self, project_id: str) -> NarrativeProject:
        return self.get_project(project_id)

    def _project_dir(self, project_id: str) -> Path:
        return self.projects_dir / _validate_id(project_id, "project id")

    def _record_path(self, project_id: str, collection: str, record_id: str) -> Path:
        if collection not in _COLLECTIONS:
            raise NarrativeStoreError("unknown collection")
        return self._project_dir(project_id) / collection / f"{_validate_id(record_id)}.json"

    def _record_paths(self, project_id: str, collection: str) -> list[Path]:
        if collection not in _COLLECTIONS:
            raise NarrativeStoreError("unknown collection")
        directory = self._project_dir(project_id) / collection
        return sorted(directory.glob("*.json")) if directory.is_dir() else []

    def _scene_in_chapter(self, project_id: str, chapter_id: str, scene_id: str) -> Scene:
        scene = self.get_scene(project_id, scene_id)
        if scene.chapter_id != _validate_id(chapter_id, "chapter id"):
            raise NarrativeNotFound("scene not found in chapter")
        return scene

    def _create_record(self, project_id: str, collection: str, record: T) -> T:
        path = self._record_path(project_id, collection, str(record.id))  # type: ignore[attr-defined]
        with self._lock:
            if path.exists():
                raise NarrativeConflict(f"{collection} record already exists: {record.id}")  # type: ignore[attr-defined]
            _atomic_write_json(path, record.model_dump(mode="json"))
            self._touch_project(project_id)
        return record

    def _update_record(
        self, current: T, collection: str, changes: dict[str, Any], model: type[T]
    ) -> T:
        protected = {"id", "project_id", "canon_status", "created_at", "revision"}
        if protected.intersection(changes):
            raise NarrativeStoreError("record identity and canon status are immutable")
        payload = current.model_dump(mode="python")
        payload.update(changes)
        payload["revision"] = int(current.revision) + 1  # type: ignore[attr-defined]
        payload["updated_at"] = utc_now()
        updated = model.model_validate(payload)
        with self._lock:
            _atomic_write_json(
                self._record_path(
                    str(current.project_id),  # type: ignore[attr-defined]
                    collection,
                    str(current.id),  # type: ignore[attr-defined]
                ),
                updated.model_dump(mode="json"),
            )
            self._touch_project(str(current.project_id))  # type: ignore[attr-defined]
        return updated

    def _get_record(self, project_id: str, collection: str, record_id: str, model: type[T]) -> T:
        self._require_project(project_id)
        path = self._record_path(project_id, collection, record_id)
        if not path.is_file():
            raise NarrativeNotFound(f"{collection} record not found: {record_id}")
        record = model.model_validate(self._read_json(path))
        if collection in _VERSIONED_COLLECTIONS:
            self._ensure_revision_baseline(record, collection)
        return record

    def _list_records(self, project_id: str, collection: str, model: type[T]) -> list[T]:
        self._require_project(project_id)
        rows = [
            model.model_validate(self._read_json(path))
            for path in self._record_paths(project_id, collection)
        ]
        if collection in _VERSIONED_COLLECTIONS:
            for record in rows:
                self._ensure_revision_baseline(record, collection)
        return rows

    def _touch_project(self, project_id: str) -> None:
        path = self._project_dir(project_id) / "project.json"
        project = self._load_project(path, persist_migration=False)
        updated = project.model_copy(update={"updated_at": utc_now()})
        _atomic_write_json(path, updated.model_dump(mode="json"))

    @staticmethod
    def _read_json(path: Path) -> dict[str, Any]:
        value = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(value, dict):
            raise NarrativeStoreError(f"invalid record: {path.name}")
        return value


__all__ = [
    "NarrativeConflict",
    "NarrativeNotFound",
    "NarrativeStore",
    "NarrativeStoreError",
]
