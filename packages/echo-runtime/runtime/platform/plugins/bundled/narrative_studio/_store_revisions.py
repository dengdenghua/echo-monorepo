"""Immutable candidate revision history and atomic storage helpers for Narrative Studio."""

from __future__ import annotations

import contextlib
import copy
import hashlib
import json
import os
import re
import tempfile
import unicodedata
from pathlib import Path
from typing import TYPE_CHECKING, Any, TypeVar
from uuid import uuid4

from pydantic import BaseModel

from .models import (
    CandidateRevision,
    Chapter,
    RevisionActorSource,
    RevisionOperation,
    RevisionTargetType,
    Scene,
    utc_now,
)

if TYPE_CHECKING:
    import threading

_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,79}$")
_VERSIONED_COLLECTIONS: dict[str, RevisionTargetType] = {
    "chapters": "chapter",
    "scenes": "scene",
}
T = TypeVar("T", bound=BaseModel)


class NarrativeStoreError(ValueError):
    pass


class NarrativeNotFound(NarrativeStoreError):
    pass


class NarrativeConflict(NarrativeStoreError):
    pass


def _slug(value: str, fallback: str) -> str:
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().lower()
    clean = re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")[:48]
    return clean or fallback


def _new_id(prefix: str, label: str = "") -> str:
    stem = _slug(label, prefix)
    return f"{prefix}-{stem}-{uuid4().hex[:8]}"[:80]


def _validate_id(value: str, label: str = "id") -> str:
    clean = (value or "").strip().lower()
    if not _ID_RE.fullmatch(clean):
        raise NarrativeStoreError(f"invalid {label}: use lowercase letters, digits, '-' or '_'")
    return clean


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2, sort_keys=True)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(temp_name)
        raise


def _request_changes(request: BaseModel) -> dict[str, Any]:
    return {
        key: value for key, value in request.model_dump().items() if key in request.model_fields_set
    }


class _NarrativeRevisionMixin:
    """Revision history, baseline reconstruction, and candidate rollback for ``NarrativeStore``."""

    if TYPE_CHECKING:
        _lock: threading.RLock
        history_max_snapshot_bytes: int
        history_max_revisions_per_record: int
        history_max_entries_per_project: int

        def get_chapter(self, project_id: str, record_id: str) -> Chapter: ...

        def _scene_in_chapter(self, project_id: str, chapter_id: str, scene_id: str) -> Scene: ...

        def _project_dir(self, project_id: str) -> Path: ...

        def _record_path(self, project_id: str, collection: str, record_id: str) -> Path: ...

        def _touch_project(self, project_id: str) -> None: ...

        @staticmethod
        def _read_json(path: Path) -> dict[str, Any]: ...

    def list_chapter_revisions(self, project_id: str, chapter_id: str) -> list[CandidateRevision]:
        current = self.get_chapter(project_id, chapter_id)
        return self._list_candidate_revisions(current, "chapters")

    def get_chapter_revision(
        self, project_id: str, chapter_id: str, revision: int
    ) -> CandidateRevision:
        current = self.get_chapter(project_id, chapter_id)
        return self._get_candidate_revision(current, "chapters", revision)

    def restore_chapter_revision(
        self,
        project_id: str,
        chapter_id: str,
        revision: int,
        *,
        expected_revision: int | None = None,
        actor: str = "local",
        actor_source: RevisionActorSource = "local",
        message: str = "",
    ) -> Chapter:
        with self._lock:
            current = self.get_chapter(project_id, chapter_id)
            return self._restore_candidate_revision(
                current,
                "chapters",
                revision,
                Chapter,
                expected_revision=expected_revision,
                actor=actor,
                actor_source=actor_source,
                message=message,
            )

    def list_scene_revisions(
        self, project_id: str, chapter_id: str, scene_id: str
    ) -> list[CandidateRevision]:
        current = self._scene_in_chapter(project_id, chapter_id, scene_id)
        return self._list_candidate_revisions(current, "scenes")

    def get_scene_revision(
        self,
        project_id: str,
        chapter_id: str,
        scene_id: str,
        revision: int,
    ) -> CandidateRevision:
        current = self._scene_in_chapter(project_id, chapter_id, scene_id)
        return self._get_candidate_revision(current, "scenes", revision)

    def restore_scene_revision(
        self,
        project_id: str,
        chapter_id: str,
        scene_id: str,
        revision: int,
        *,
        expected_revision: int | None = None,
        actor: str = "local",
        actor_source: RevisionActorSource = "local",
        message: str = "",
    ) -> Scene:
        with self._lock:
            current = self._scene_in_chapter(project_id, chapter_id, scene_id)
            return self._restore_candidate_revision(
                current,
                "scenes",
                revision,
                Scene,
                expected_revision=expected_revision,
                actor=actor,
                actor_source=actor_source,
                message=message,
            )

    def _revision_dir(self, project_id: str, collection: str, record_id: str) -> Path:
        if collection not in _VERSIONED_COLLECTIONS:
            raise NarrativeStoreError("record type does not support revision history")
        return (
            self._project_dir(project_id)
            / "revisions"
            / collection
            / _validate_id(record_id, f"{_VERSIONED_COLLECTIONS[collection]} id")
        )

    def _revision_path(
        self,
        project_id: str,
        collection: str,
        record_id: str,
        revision: int,
    ) -> Path:
        if isinstance(revision, bool) or not isinstance(revision, int) or revision < 1:
            raise NarrativeStoreError("revision must be a positive integer")
        return self._revision_dir(project_id, collection, record_id) / f"{revision}.json"

    def _revision_paths(self, project_id: str, collection: str, record_id: str) -> list[Path]:
        directory = self._revision_dir(project_id, collection, record_id)
        if not directory.is_dir():
            return []
        paths = [path for path in directory.glob("*.json") if path.stem.isdigit()]
        return sorted(paths, key=lambda path: int(path.stem))

    def _history_entry_count(self, project_id: str) -> int:
        root = self._project_dir(project_id) / "revisions"
        if not root.is_dir():
            return 0
        return sum(1 for path in root.glob("*/*/*.json") if path.is_file())

    @staticmethod
    def _normalized_actor(actor: str) -> str:
        clean = str(actor or "").strip()
        if not clean:
            clean = "local"
        if len(clean) > 240:
            raise NarrativeStoreError("revision actor exceeds 240 characters")
        return clean

    def _make_candidate_revision(
        self,
        record: T,
        collection: str,
        *,
        operation: RevisionOperation,
        actor: str,
        actor_source: RevisionActorSource,
        message: str = "",
        restored_from_revision: int | None = None,
        history_origin: str = "native",
        reconstructed: bool = False,
    ) -> CandidateRevision:
        target_type = _VERSIONED_COLLECTIONS.get(collection)
        if target_type is None:
            raise NarrativeStoreError("record type does not support revision history")
        snapshot = copy.deepcopy(record.model_dump(mode="json"))
        if snapshot.get("canon_status", "candidate") != "candidate":
            raise NarrativeStoreError("only candidate artifacts may enter revision history")
        canonical = json.dumps(
            snapshot,
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
        if len(canonical) > self.history_max_snapshot_bytes:
            raise NarrativeStoreError(
                "revision snapshot exceeds the configured single-entry byte limit"
            )
        created_at = str(snapshot.get("updated_at") or snapshot.get("created_at") or utc_now())
        return CandidateRevision(
            project_id=str(record.project_id),  # type: ignore[attr-defined]
            target_type=target_type,
            target_id=str(record.id),  # type: ignore[attr-defined]
            revision=int(record.revision),  # type: ignore[attr-defined]
            snapshot=snapshot,
            snapshot_sha256=hashlib.sha256(canonical).hexdigest(),
            snapshot_bytes=len(canonical),
            operation=operation,
            actor=self._normalized_actor(actor),
            actor_source=actor_source,
            message=message,
            restored_from_revision=restored_from_revision,
            history_origin=history_origin,
            reconstructed=reconstructed,
            created_at=created_at,
        )

    def _assert_history_capacity(self, project_id: str, collection: str, record_id: str) -> None:
        if (
            len(self._revision_paths(project_id, collection, record_id))
            >= self.history_max_revisions_per_record
        ):
            raise NarrativeConflict("revision history limit reached for this record")
        if self._history_entry_count(project_id) >= self.history_max_entries_per_project:
            raise NarrativeConflict("revision history limit reached for this project")

    def _validate_revision_record(
        self,
        value: CandidateRevision,
        current: T,
        collection: str,
    ) -> CandidateRevision:
        expected_type = _VERSIONED_COLLECTIONS[collection]
        if (
            value.project_id != str(current.project_id)  # type: ignore[attr-defined]
            or value.target_type != expected_type
            or value.target_id != str(current.id)  # type: ignore[attr-defined]
            or value.revision != int(value.snapshot.get("revision", -1))
            or value.snapshot.get("project_id") != str(current.project_id)  # type: ignore[attr-defined]
            or value.snapshot.get("id") != str(current.id)  # type: ignore[attr-defined]
        ):
            raise NarrativeStoreError("revision snapshot identity does not match its record")
        canonical = json.dumps(
            value.snapshot,
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
        if hashlib.sha256(canonical).hexdigest() != value.snapshot_sha256:
            raise NarrativeStoreError("revision snapshot checksum mismatch")
        if len(canonical) != value.snapshot_bytes:
            raise NarrativeStoreError("revision snapshot size metadata mismatch")
        return value

    def _ensure_revision_baseline(self, current: T, collection: str) -> None:
        path = self._revision_path(
            str(current.project_id),  # type: ignore[attr-defined]
            collection,
            str(current.id),  # type: ignore[attr-defined]
            int(current.revision),  # type: ignore[attr-defined]
        )
        with self._lock:
            if path.is_file():
                value = CandidateRevision.model_validate(self._read_json(path))
                self._validate_revision_record(value, current, collection)
                return
            self._assert_history_capacity(
                str(current.project_id),  # type: ignore[attr-defined]
                collection,
                str(current.id),  # type: ignore[attr-defined]
            )
            baseline = self._make_candidate_revision(
                current,
                collection,
                operation="migrated",
                actor="migration",
                actor_source="local",
                message=(
                    "Legacy baseline reconstructed at the current revision; "
                    "earlier revisions were not available."
                ),
                history_origin="legacy_baseline",
                reconstructed=True,
            )
            _atomic_write_json(path, baseline.model_dump(mode="json"))

    def _create_versioned_record(
        self,
        project_id: str,
        collection: str,
        record: T,
        *,
        actor: str,
        actor_source: RevisionActorSource,
    ) -> T:
        record_path = self._record_path(project_id, collection, str(record.id))  # type: ignore[attr-defined]
        revision_path = self._revision_path(
            project_id,
            collection,
            str(record.id),  # type: ignore[attr-defined]
            int(record.revision),  # type: ignore[attr-defined]
        )
        snapshot = self._make_candidate_revision(
            record,
            collection,
            operation="create",
            actor=actor,
            actor_source=actor_source,
        )
        with self._lock:
            if record_path.exists():
                raise NarrativeConflict(f"{collection} record already exists: {record.id}")  # type: ignore[attr-defined]
            if revision_path.exists():
                raise NarrativeConflict("revision snapshot already exists")
            self._assert_history_capacity(project_id, collection, str(record.id))  # type: ignore[attr-defined]
            _atomic_write_json(revision_path, snapshot.model_dump(mode="json"))
            try:
                _atomic_write_json(record_path, record.model_dump(mode="json"))
            except BaseException:
                with contextlib.suppress(OSError):
                    revision_path.unlink()
                raise
            self._touch_project(project_id)
        return record

    def _persist_versioned_update(
        self,
        current: T,
        updated: T,
        collection: str,
        *,
        operation: RevisionOperation,
        actor: str,
        actor_source: RevisionActorSource,
        message: str = "",
        restored_from_revision: int | None = None,
    ) -> T:
        project_id = str(current.project_id)  # type: ignore[attr-defined]
        record_id = str(current.id)  # type: ignore[attr-defined]
        revision_path = self._revision_path(
            project_id,
            collection,
            record_id,
            int(updated.revision),  # type: ignore[attr-defined]
        )
        snapshot = self._make_candidate_revision(
            updated,
            collection,
            operation=operation,
            actor=actor,
            actor_source=actor_source,
            message=message,
            restored_from_revision=restored_from_revision,
        )
        with self._lock:
            self._ensure_revision_baseline(current, collection)
            if revision_path.exists():
                raise NarrativeConflict("revision snapshot already exists")
            self._assert_history_capacity(project_id, collection, record_id)
            _atomic_write_json(revision_path, snapshot.model_dump(mode="json"))
            try:
                _atomic_write_json(
                    self._record_path(project_id, collection, record_id),
                    updated.model_dump(mode="json"),
                )
            except BaseException:
                with contextlib.suppress(OSError):
                    revision_path.unlink()
                raise
            self._touch_project(project_id)
        return updated

    def _update_versioned_record(
        self,
        current: T,
        collection: str,
        changes: dict[str, Any],
        model: type[T],
        *,
        expected_revision: int | None,
        actor: str,
        actor_source: RevisionActorSource,
    ) -> T:
        if expected_revision is not None and int(current.revision) != int(  # type: ignore[attr-defined]
            expected_revision
        ):
            raise NarrativeConflict(
                f"revision conflict: expected {expected_revision}, current is {current.revision}"  # type: ignore[attr-defined]
            )
        protected = {"id", "project_id", "canon_status", "created_at", "revision"}
        if protected.intersection(changes):
            raise NarrativeStoreError("record identity and canon status are immutable")
        payload = current.model_dump(mode="python")
        payload.update(changes)
        payload["revision"] = int(current.revision) + 1  # type: ignore[attr-defined]
        payload["updated_at"] = utc_now()
        updated = model.model_validate(payload)
        return self._persist_versioned_update(
            current,
            updated,
            collection,
            operation="update",
            actor=actor,
            actor_source=actor_source,
        )

    def _list_candidate_revisions(self, current: T, collection: str) -> list[CandidateRevision]:
        self._ensure_revision_baseline(current, collection)
        rows: list[CandidateRevision] = []
        for path in self._revision_paths(
            str(current.project_id),  # type: ignore[attr-defined]
            collection,
            str(current.id),  # type: ignore[attr-defined]
        ):
            revision = int(path.stem)
            if revision > int(current.revision):  # type: ignore[attr-defined]
                continue
            value = CandidateRevision.model_validate(self._read_json(path))
            rows.append(self._validate_revision_record(value, current, collection))
        return sorted(rows, key=lambda row: row.revision, reverse=True)

    def _get_candidate_revision(
        self,
        current: T,
        collection: str,
        revision: int,
    ) -> CandidateRevision:
        self._ensure_revision_baseline(current, collection)
        if revision > int(current.revision):  # type: ignore[attr-defined]
            raise NarrativeNotFound(f"revision not found: {revision}")
        path = self._revision_path(
            str(current.project_id),  # type: ignore[attr-defined]
            collection,
            str(current.id),  # type: ignore[attr-defined]
            revision,
        )
        if not path.is_file():
            raise NarrativeNotFound(f"revision not found: {revision}")
        value = CandidateRevision.model_validate(self._read_json(path))
        return self._validate_revision_record(value, current, collection)

    def _restore_candidate_revision(
        self,
        current: T,
        collection: str,
        revision: int,
        model: type[T],
        *,
        expected_revision: int | None,
        actor: str,
        actor_source: RevisionActorSource,
        message: str,
    ) -> T:
        if expected_revision is not None and int(current.revision) != expected_revision:  # type: ignore[attr-defined]
            raise NarrativeConflict(
                f"revision conflict: expected {expected_revision}, current is {current.revision}"  # type: ignore[attr-defined]
            )
        source = self._get_candidate_revision(current, collection, revision)
        payload = copy.deepcopy(source.snapshot)
        payload.update(
            {
                "id": str(current.id),  # type: ignore[attr-defined]
                "project_id": str(current.project_id),  # type: ignore[attr-defined]
                "canon_status": "candidate",
                "created_at": str(current.created_at),  # type: ignore[attr-defined]
                "updated_at": utc_now(),
                "revision": int(current.revision) + 1,  # type: ignore[attr-defined]
            }
        )
        if collection == "chapters":
            payload["branch_id"] = str(current.branch_id)  # type: ignore[attr-defined]
        elif collection == "scenes":
            payload["branch_id"] = str(current.branch_id)  # type: ignore[attr-defined]
            payload["chapter_id"] = str(current.chapter_id)  # type: ignore[attr-defined]
        restored = model.model_validate(payload)
        return self._persist_versioned_update(
            current,
            restored,
            collection,
            operation="restore",
            actor=actor,
            actor_source=actor_source,
            message=message,
            restored_from_revision=revision,
        )
