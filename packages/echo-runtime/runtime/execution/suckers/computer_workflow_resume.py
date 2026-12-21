"""One-use desktop progress. No pixels, button references, paths or instructions at rest."""

from __future__ import annotations

import inspect
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from runtime.execution.misc.desktop_intent import (
    is_desktop_continuation,
    requested_missing_count,
    requests_desktop_refocus,
    requests_table_rebuild,
)
from runtime.execution.misc.desktop_request import (
    MAX_DESKTOP_FILES,
    DesktopRequest,
    desktop_request,
    import_review,
    local_review,
    requests_review,
    split_reviews,
)
from runtime.execution.misc.desktop_survey import wants_survey
from runtime.platform.process.scope import resolve_execution_scope
from runtime.platform.process.session import current_session

from .computer_local_review import LocalReview
from .computer_outcome import _file_path
from .computer_table_dialogs import TableCheckpoint, TableDialogs
from .computer_workflow import FileWorkflow
from .research_contract import fingerprint
from .research_intent import host_task


@dataclass(frozen=True)
class _Progress:
    window: str
    order: tuple[int, ...]
    confirmed: dict[int, str]
    prerequisites: dict[int, set[int]]
    model_inputs: dict[int, set[int]]
    proposal: tuple[int, ...]
    mode: str
    decisions: int
    windows: dict[int, frozenset[str]] = field(default_factory=dict)
    new_files: bool = False
    window_set: frozenset[str] = frozenset()
    table: TableCheckpoint | None = None
    survey_commands: dict[int, str] = field(default_factory=dict)
    issued: tuple[int, int] | None = field(default=None, compare=False, repr=False)


@dataclass
class _Slot:
    scope: str
    expires: float
    progress: _Progress | None = None


def _owner_key(session: Any, task: Any) -> str:
    return fingerprint(
        [
            session.actor,
            session.thread_id or session.conversation_id,
            [task.tenant_id, task.actor_id, task.thread_id] if task else None,
        ]
    )


def _scope_key(root: Path, shots: Path, goal: str, expected: dict[str, Any], planner: Any) -> str:
    return fingerprint(
        [
            str(root),
            str(shots),
            goal,
            expected,
            getattr(planner, "model", None),
            getattr(planner, "fast_model", None),
            getattr(planner, "system_provider", None),
            getattr(planner, "enable_privacy_mask", True),
            getattr(planner, "privacy_extra_patterns", []),
        ]
    )


class DesktopCheckpoints:
    """One slot per authenticated conversation, scoped to a single skill instance."""

    def __init__(self, planner: Any = None, cancelled: Callable[[], bool] | None = None) -> None:
        self._planner = planner
        self._cancelled = cancelled
        self._slots: dict[str, _Slot] = {}
        self._lock = threading.Lock()

    def preview(self, owner: str, root: Path, job: DesktopRequest, permissions: Any = None) -> int:
        """Only inspect the checkpoint here, never files from the manifest."""
        if not job.resume or not self._planner or (self._cancelled and self._cancelled()):
            return 0
        scope = _scope_key(
            root, root / ".desktop-frames", job.instructions, job.conditions(), self._planner
        )
        with self._lock:
            slot = self._slots.get(owner)
            if not slot and permissions and job.encrypted_review:
                disk = LocalReview.create(
                    root,
                    owner,
                    scope,
                    permissions,
                    job.conditions(),
                    job.pause_after,
                    import_after=job.import_after,
                )
                return len(disk.load().confirmed)
            if (
                not slot
                or slot.scope != scope
                or slot.expires <= time.monotonic()
                or not slot.progress
                or not slot.progress.new_files
            ):
                return 0
            return len(slot.progress.confirmed)

    def claim(
        self,
        owner: str,
        scope: str,
        resume: bool,
        *,
        require_foreground: str = "",
        require_empty: bool = False,
        require_missing: int = 0,
        disk: LocalReview | None = None,
    ) -> tuple[_Slot, _Progress | None]:
        with self._lock:
            now = time.monotonic()
            for key in [k for k, s in self._slots.items() if s.expires <= now]:
                del self._slots[key]
            old = self._slots.get(owner)
            if resume and not old and disk:
                # A durable stop lives in exactly one place. Consume it
                # before restoring outputs or dispatching any input.
                progress: _Progress | None = disk.load(
                    claim=True,
                    foreground=require_foreground,
                    require_empty=require_empty,
                    require_missing=require_missing,
                )
            else:
                if (
                    require_empty
                    or require_missing
                    or (resume and (not old or not old.progress or old.scope != scope))
                ):
                    raise ValueError("desktop checkpoint missing or mismatched")
                progress = old.progress if old and resume else None
            if (
                require_foreground
                and progress
                and progress.new_files
                and progress.window_set
                and progress.window != require_foreground
            ):
                # This user hasn't allowed a focus change. Leave the existing
                # slot and its original expiry untouched. No window contents
                # have been read, no write was attempted and no claim is made.
                raise ValueError("desktop refocus permission required")
            self._slots.pop(owner, None)
            if len(self._slots) >= 32:
                del self._slots[next(iter(self._slots))]
            slot = self._slots[owner] = _Slot(scope, now + 1800)
            return slot, progress

    def close(
        self,
        owner: str,
        slot: _Slot,
        progress: _Progress | None,
        *,
        disk: LocalReview | None = None,
    ) -> bool:
        with self._lock:
            if self._slots.get(owner) is not slot or slot.progress is not None:
                return False
            if not progress:
                del self._slots[owner]
                return False
            if disk:
                del self._slots[owner]
                try:
                    disk.save(progress)
                    return True
                except (ImportError, ValueError, OSError):
                    return False
            slot.progress = progress
            slot.expires = time.monotonic() + 1800
            return True


def saved_desktop_count(registry: Any, job: DesktopRequest) -> int:
    """Preview an explicitly requested live or opted-in local continuation."""
    task, session = host_task(), current_session()
    if (
        not registry
        or not job.resume
        or not session
        or not session.actor
        or not (session.thread_id or session.conversation_id)
        or not task
        or not is_desktop_continuation(task.authorization_intent or task.goal)
    ):
        return 0
    try:
        root = resolve_execution_scope(session).primary_write
        if (
            not root
            or not Path(root).is_absolute()
            or not all(task.permissions.allows_write(Path(root) / name) for name in job.paths)
        ):
            return 0
        skill = registry.get("computer_use_loop")
        store = getattr(inspect.unwrap(skill.handler), "_desktop_checkpoints", None)
        if isinstance(store, DesktopCheckpoints):
            return store.preview(
                _owner_key(session, task), Path(root).resolve(strict=True), job, task.permissions
            )
    except (  # noqa: BLE001 — missing/invalid resume state falls back to 0
        AttributeError,
        KeyError,
        OSError,
        RuntimeError,
        TypeError,
        ValueError,
    ):
        pass
    return 0


@dataclass
class DesktopTurn:
    store: DesktopCheckpoints
    resume: bool = False
    _owner: str = field(default="", init=False)
    _slot: _Slot | None = field(default=None, init=False)
    _pending: _Progress | None = field(default=None, init=False)
    _resumed: int = field(default=0, init=False)
    _check_destination: bool = field(default=False, init=False)
    _new_files: bool = field(default=False, init=False)
    pauses: tuple[int, ...] = field(default=(), init=False)
    import_after: int = field(default=0, init=False)
    refocus: str = field(default="", init=False, repr=False)
    table: TableCheckpoint | None = field(default=None, init=False, repr=False)
    _disk: LocalReview | None = field(default=None, init=False, repr=False)
    _merge: _Progress | None = field(default=None, init=False, repr=False)
    _rebuild: bool = field(default=False, init=False, repr=False)

    def original_window(
        self, options: dict[str, tuple[int, int]]
    ) -> tuple[str, tuple[int, int]] | None:
        """One exact reactivation, only after restoring the saved file and window set."""
        digest, self.refocus = self.refocus, ""
        matches = [(k, v) for k, v in options.items() if fingerprint(v) == digest]
        return matches[0] if len(matches) == 1 else None

    def restore(
        self,
        expected: dict[str, Any],
        root: Path,
        shots: Path,
        goal: str,
        planner: Any,
        foreground: tuple[int, int] | None,
        cancelled: Callable[[], bool],
        wait: Callable[[float], bool],
    ) -> FileWorkflow | None:
        session = current_session()
        task = host_task()
        # The plugin must still be enabled and this invocation must still
        # have its ordinary write grant. A checkpoint conveys no permission.
        allowed = bool(
            session
            and session.actor
            and (session.thread_id or session.conversation_id)
            and foreground
        )
        if task is not None:
            requested = is_desktop_continuation(task.authorization_intent or task.goal)
            if self.resume != requested:
                raise ValueError(
                    "desktop continuation requires an explicit request and matching resume"
                )
            files = expected.get("files")
            if not (
                isinstance(files, list)
                and 2 <= len(files) <= MAX_DESKTOP_FILES
                and all(
                    isinstance(spec, dict)
                    and isinstance(spec.get("path"), str)
                    and task.permissions.allows_write(_file_path(root, spec["path"]))
                    for spec in files
                )
            ):
                raise ValueError("desktop output is outside the authorized task scope")
            job = desktop_request(task.authorization_intent or task.goal)
            if not job and wants_survey(task.authorization_intent or task.goal):
                raise ValueError("invalid Windows inspection scope")
            if not job and requests_review(task.authorization_intent or task.goal):
                raise ValueError("invalid desktop pause instruction")
            if job:
                if goal != job.instructions or expected != job.conditions():
                    raise ValueError("desktop request does not match the declared outputs")
                if any(_file_path(root, name).exists() for name in job.paths):
                    raise ValueError("a requested new file already exists")
                self._new_files = True
        files = expected.get("files")
        _, self.pauses = split_reviews(goal, len(files) if isinstance(files, list) else 0)
        self.import_after = import_review(goal)
        if wants_survey(goal) and (
            not allowed or task is None or not (self._new_files or self.resume)
        ):
            raise ValueError("window inspection requires an authorized new-file task")
        if self.requested_review and (
            not allowed or task is None or not (self._new_files or self.resume)
        ):
            raise ValueError("desktop pause requires an authorized new-file task")
        if not allowed or not session:
            if self.resume:
                raise ValueError("desktop resume context unavailable")
            return None
        self._owner = _owner_key(session, task)
        scope = _scope_key(root, shots, goal, expected, planner)
        if local_review(goal):
            if not self.requested_review or not task or not (self._new_files or self.resume):
                raise ValueError("local recovery requires authorized Windows outputs")
            self._disk = LocalReview.create(
                root,
                self._owner,
                scope,
                task.permissions,
                expected,
                self.pauses,
                import_after=self.import_after,
            )
        refocus_allowed = bool(
            task and requests_desktop_refocus(task.authorization_intent or task.goal)
        )
        grant = (task.authorization_intent or task.goal) if task else ""
        self._rebuild = requests_table_rebuild(grant)
        missing = requested_missing_count(grant)
        if self._rebuild and not (self.resume and self.import_after and self._disk):
            raise ValueError("desktop checkpoint missing or mismatched")
        self._slot, saved = self.store.claim(
            self._owner,
            scope,
            self.resume,
            disk=self._disk,
            require_empty=self._rebuild and not missing,
            require_missing=missing,
            require_foreground=fingerprint(foreground)
            if task and self.resume and not refocus_allowed
            else "",
        )
        if not saved:
            return None
        if self.requested_review and not saved.new_files:
            raise ValueError("desktop pause requires an authorized new-file task")
        if saved.window != fingerprint(foreground):
            if not (saved.new_files and saved.window_set and refocus_allowed):
                raise ValueError("desktop foreground changed before resume")
            self.refocus = saved.window
        flow = FileWorkflow.bind(expected, root, confirmed=saved.confirmed)
        flow.goal = goal
        flow.order, flow.mode, flow.decisions = saved.order, saved.mode, saved.decisions
        flow.prerequisites, flow.model_inputs = saved.prerequisites, saved.model_inputs
        flow.proposal = saved.proposal
        flow.confirmed = saved.confirmed.copy()
        flow.saved_windows = saved.windows.copy()
        flow.survey_commands = saved.survey_commands.copy()
        flow.window_set = saved.window_set
        for i in flow.order:
            if cancelled():
                raise ValueError("desktop resume cancelled")
            probe = flow.outputs[i - 1].probe
            if i in saved.confirmed:
                state = probe.check(wait=wait, cancelled=cancelled, timeout_ms=300)
                if not state.verified or state.details.get("sha256") != saved.confirmed[i]:
                    raise ValueError("confirmed output changed before resume")
            elif probe.observe().code != "file_missing":
                raise ValueError("pending output already exists before resume")
        before = len(flow.confirmed)
        if flow.advance(wait, cancelled) != "pending" or len(flow.confirmed) != before:
            raise ValueError("desktop checkpoint no longer matches")
        self._resumed = before
        self.table = saved.table
        if (
            self._disk
            and saved.table
            and saved.table.blank
            and saved.issued
            and self._milestone(saved)
        ):
            self._merge = saved
        elif self._rebuild:
            raise ValueError("desktop checkpoint missing or mismatched")
        self._new_files = saved.new_files
        self._check_destination = True
        return flow

    @property
    def requested_review(self) -> bool:
        return bool(self.pauses or self.import_after)

    def _milestone(self, progress: _Progress) -> bool:
        count = len(progress.confirmed)
        if progress.table is None:
            return count in self.pauses
        if not self.import_after or count != len(progress.order) - 1:
            return False
        target = progress.order[-1]
        inputs = progress.prerequisites.get(target, set())
        return (
            len(progress.table.positions) == self.import_after < len(inputs)
            and len(set(progress.table.positions)) == self.import_after
            and set(progress.table.positions) <= inputs <= progress.confirmed.keys()
        )

    def check_merge(
        self,
        tables: TableDialogs,
        options: dict[str, tuple[int, int]],
        controls: list[dict[str, Any]],
        cancelled: Callable[[], bool],
    ) -> bool:
        """Check once before a window survey. True means pause without importing."""
        saved, self._merge = self._merge, None
        if not saved:
            return False
        mark = saved.table
        flow = tables.flow
        if (
            not mark
            or tables.mark != mark
            or fingerprint(flow.active_window) != saved.window
            or not flow.inputs_unchanged(cancelled)
            or not self.ready_to_write(flow)
            or cancelled()
        ):
            raise ValueError("unverified merge owner")
        retained = tables.retained_inputs(options, controls)
        if retained is None:
            return False
        if self._rebuild:
            tables.begin_rebuild(retained, controls)
            return False
        # Report the loss under the previous deadline. Plain continuation
        # has no authority to repeat an import or change the reviewed set.
        self._pending = replace(saved, table=replace(mark, emptied=not retained, retained=retained))
        return True

    def review_imported(self, mark: TableCheckpoint | None) -> bool:
        return bool(
            mark
            and self._pending
            and self._pending.table == mark
            and self._milestone(self._pending)
        )

    def track_creations(self, flow: FileWorkflow) -> None:
        if self._new_files:
            flow.started = set(flow.confirmed)

    def ready_to_write(self, flow: FileWorkflow) -> bool:
        if flow.started is not None:
            # Refuse a new file at *any* still-unstarted destination, even
            # if the intended input could create more than one output.
            return all(
                i in flow.started or flow.outputs[i - 1].probe.observe().code == "file_missing"
                for i in flow.order
            )
        if not self._check_destination:
            return True
        # Bind the first new effect to the empty, rechecked destination.
        # A multi-step editor may legitimately create a draft after it.
        for i in flow.order:
            if i not in flow.confirmed:
                return flow.outputs[i - 1].probe.observe().code == "file_missing"
        return False

    def boundary(
        self,
        flow: FileWorkflow,
        foreground: tuple[int, int] | None,
        *,
        table: TableCheckpoint | None = None,
    ) -> bool:
        self._pending = None
        self._check_destination = self._new_files
        if not self._slot or not foreground or not 0 < len(flow.confirmed) < len(flow.outputs):
            return False
        if set(flow.confirmed) != set(flow.order[: len(flow.confirmed)]):
            return False
        try:
            for i in flow.order[len(flow.confirmed) :]:
                if flow.outputs[i - 1].probe.observe().code != "file_missing":
                    return False
        except (OSError, RuntimeError, ValueError):
            return False
        self._pending = _Progress(
            fingerprint(foreground),
            flow.order,
            flow.confirmed.copy(),
            flow.prerequisites,
            flow.model_inputs,
            flow.proposal,
            flow.mode,
            flow.decisions,
            flow.window_receipts(),
            self._new_files,
            flow.window_set,
            table,
            {i: digest for i, digest in flow.survey_commands.items() if i not in flow.confirmed},
        )
        return True

    def before_input(self, *, writing: bool = False) -> None:
        # Do not offer replay of a write without a completed postcondition.
        self._pending = None
        if writing:
            self._check_destination = False

    def _valid_merge_review(self, progress: _Progress) -> bool:
        previous, current = self.table, progress.table
        if not (self._disk and previous and current and previous.blank):
            return False
        # A normal review may only report missing inputs here. A grant to
        # reimport must instead reach a new, fully loaded review of the
        # same subset. The order of those inputs can be planned anew.
        if not self._rebuild:
            return (
                current.needs_rebuild
                and (not previous.needs_rebuild or current == previous)
                and current == replace(previous, emptied=current.emptied, retained=current.retained)
            )
        kept = previous.retained
        return (
            previous.needs_rebuild
            and not current.needs_rebuild
            and current.blank == previous.blank
            and set(current.positions) == set(previous.positions)
            and current.positions[:kept] == previous.positions[:kept]
            and current.snapshots[:kept] == previous.snapshots[:kept]
        )

    def finish(self, result: dict[str, Any]) -> dict[str, Any]:
        if self._resumed:
            result["resumed_files"] = self._resumed
        if self._slot:
            keep = result.get("status") in (
                "cancelled",
                "needs_user_takeover",
                "max_iterations",
                "stuck",
                "planner_gave_up",
            )
            progress = self._pending if keep and not result.get("steering_applied") else None
            review = result.get("reason") == "desktop_review_pause"
            # Never downgrade a partially rebuilt or empty merge to an
            # in-memory slot an ordinary continuation could finish.
            if (
                progress
                and (self._rebuild or (progress.table and progress.table.needs_rebuild))
                and (
                    not review
                    or result.get("status") != "needs_user_takeover"
                    or not self._valid_merge_review(progress)
                )
            ):
                progress = None
            if review and progress and not self._milestone(progress):
                progress = None
            durable = self._disk if progress and review else None
            if self.store.close(self._owner, self._slot, progress, disk=durable) and progress:
                if durable:
                    result["encrypted_review"] = True
                result.update(resume="last", verified_files=len(progress.confirmed))
                if review:
                    result["total_files"] = len(progress.order)
                    if mark := progress.table:
                        if mark.needs_rebuild:
                            result["review_missing"] = len(mark.positions) - mark.retained
                            if mark.retained:
                                result["review_retained"] = mark.retained
                        else:
                            result["review_imported"] = len(mark.positions)
                    if progress.new_files and progress.window_set:
                        result["can_refocus"] = True
        if result.get("reason") == "desktop_review_pause" and "total_files" not in result:
            result["reason"] = "desktop_review_unavailable"
        return result
