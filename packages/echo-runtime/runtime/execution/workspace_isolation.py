"""Role-aware workspace isolation for parallel multi-agent execution.

Read/review/research steps share the caller's workspace at zero cost
(``inherit``).  Writers/coders execute inside an isolated workspace copy
(``share`` via ``git worktree`` sharing object storage, or ``branch`` via an
isolated local clone / copy fallback), landing changes back to ``source_path``
only after explicit verification/QA approval and cleaning up afterwards.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import stat
import subprocess
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, cast
from uuid import uuid4

WorkspaceMode = Literal["inherit", "share", "branch"]
VALID_WORKSPACE_MODES: frozenset[str] = frozenset({"inherit", "share", "branch"})
_READ_ONLY_TASK_TYPES: frozenset[str] = frozenset({"research", "review", "analysis", "design"})
_IGNORED_COPY_DIRS: frozenset[str] = frozenset(
    {".git", "node_modules", ".venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"}
)


def infer_workspace_mode(
    task_type: str | None = None,
    *,
    read_only: bool = False,
    requested: str | None = None,
) -> WorkspaceMode:
    """Resolve the safest minimal workspace mode for a task or worker."""

    if requested:
        normalized = str(requested).strip().lower()
        if normalized in VALID_WORKSPACE_MODES:
            return cast(WorkspaceMode, normalized)
    if read_only:
        return "inherit"
    normalized_type = str(task_type or "").strip().lower()
    if normalized_type in _READ_ONLY_TASK_TYPES:
        return "inherit"
    if normalized_type == "code":
        return "share"
    return "inherit"


@dataclass
class IsolatedWorkspace:
    """Handle representing an acquired workspace for a single worker or task."""

    mode: WorkspaceMode
    source_path: Path
    work_path: Path
    branch_name: str | None = None
    is_git_worktree: bool = False
    is_git_clone: bool = False
    created_at: float = field(default_factory=time.time)
    cleaned_up: bool = False
    _repo_rel_sub: str = ""
    _baseline_hashes: dict[str, str] = field(default_factory=dict, repr=False)


def _git(cwd: Path, *args: str, timeout: float = 30.0) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["git", "-C", str(cwd), *args],
        capture_output=True,
        timeout=timeout,
        check=False,
    )


def _has_valid_git_head(path: Path) -> bool:
    if not (path / ".git").exists():
        # Could still be inside a worktree whose .git is a file or parent repo.
        probe = _git(path, "rev-parse", "--is-inside-work-tree")
        if probe.returncode != 0:
            return False
    head = _git(path, "rev-parse", "--verify", "HEAD")
    return head.returncode == 0


def _git_toplevel(path: Path) -> Path | None:
    proc = _git(path, "rev-parse", "--show-toplevel")
    if proc.returncode != 0:
        return None
    raw = proc.stdout.decode("utf-8", errors="replace").strip()
    return Path(raw).resolve() if raw else None


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _snapshot_tree_hashes(root: Path) -> dict[str, str]:
    snapshot: dict[str, str] = {}
    if not root.exists():
        return snapshot
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in _IGNORED_COPY_DIRS]
        cur = Path(dirpath)
        for fname in filenames:
            fpath = cur / fname
            rel = fpath.relative_to(root).as_posix()
            try:
                snapshot[rel] = _file_sha256(fpath)
            except OSError:
                continue
    return snapshot


def _rmtree_force(path: Path) -> None:
    if not path.exists():
        return

    def _clear_readonly(func: Any, target: str, _exc: Any) -> None:
        try:
            os.chmod(target, stat.S_IWRITE)
            func(target)
        except OSError:  # noqa: BLE001 — best-effort readonly cleanup during rmtree
            pass

    shutil.rmtree(path, onexc=_clear_readonly)


def _copy_workspace_tree(src: Path, dst: Path) -> None:
    shutil.copytree(
        src,
        dst,
        ignore=shutil.ignore_patterns(*_IGNORED_COPY_DIRS),
        dirs_exist_ok=False,
    )


def _safe_slug(worker_id: str) -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in ("-", "_") else "-" for ch in worker_id)
    cleaned = cleaned.strip("-_")[:24]
    return cleaned or "worker"


def _parse_porcelain_z(raw: bytes) -> tuple[list[str], list[str]]:
    """Parse ``git status --porcelain -z -uall`` into (modified_or_added, deleted)."""
    entries = raw.split(b"\0")
    changed: list[str] = []
    deleted: list[str] = []
    i = 0
    while i < len(entries):
        item = entries[i]
        i += 1
        if not item or len(item) < 4:
            continue
        code = item[:2].decode("ascii", errors="replace")
        rel_path = item[3:].decode("utf-8", errors="replace")
        if rel_path.startswith(".git/") or rel_path == ".git":
            if code[0] in ("R", "C") and i < len(entries):
                i += 1
            continue
        if code[0] in ("R", "C") and i < len(entries):
            new_path = entries[i].decode("utf-8", errors="replace")
            i += 1
            deleted.append(rel_path)
            if new_path not in changed:
                changed.append(new_path)
            continue
        if "D" in code:
            if rel_path not in deleted:
                deleted.append(rel_path)
        elif rel_path not in changed:
            changed.append(rel_path)
    return changed, deleted


class WorkspaceIsolator:
    """Creates, inspects, lands, and cleans up isolated worker workspaces."""

    def __init__(self, base_dir: Path | str | None = None) -> None:
        if base_dir is not None:
            self._base_dir = Path(base_dir)
        else:
            from runtime.platform.process.paths import app_paths

            self._base_dir = app_paths().data_dir / "isolated_workspaces"
        self._base_dir.mkdir(parents=True, exist_ok=True)

    @property
    def base_dir(self) -> Path:
        return self._base_dir

    def acquire(
        self,
        source_path: Path | str,
        *,
        worker_id: str = "worker",
        mode: WorkspaceMode = "inherit",
    ) -> IsolatedWorkspace:
        src = Path(source_path).resolve()
        if not src.exists() or not src.is_dir():
            raise FileNotFoundError(f"source workspace does not exist: {src}")
        if mode not in VALID_WORKSPACE_MODES:
            raise ValueError(f"invalid workspace mode: {mode}")

        if mode == "inherit":
            return IsolatedWorkspace(mode="inherit", source_path=src, work_path=src)

        slug = _safe_slug(worker_id)
        token = uuid4().hex[:8]
        work_path = (self._base_dir / f"{slug}-{token}").resolve()
        work_path.parent.mkdir(parents=True, exist_ok=True)

        has_git = _has_valid_git_head(src)
        if mode == "share" and has_git:
            repo_root = _git_toplevel(src) or src
            # Preserve nested subdir when source_path is a subdirectory inside repo_root.
            rel_sub = src.relative_to(repo_root) if src != repo_root else Path(".")
            rel_sub_str = "" if rel_sub == Path(".") else rel_sub.as_posix()
            branch_name = f"echo/work-{slug}-{token}"
            proc = _git(repo_root, "worktree", "add", "-b", branch_name, str(work_path), "HEAD")
            if proc.returncode == 0:
                effective_work = (work_path / rel_sub).resolve()
                return IsolatedWorkspace(
                    mode="share",
                    source_path=src,
                    work_path=effective_work,
                    branch_name=branch_name,
                    is_git_worktree=True,
                    _repo_rel_sub=rel_sub_str,
                )
            _rmtree_force(work_path)

        if mode == "branch" and has_git:
            repo_root = _git_toplevel(src) or src
            rel_sub = src.relative_to(repo_root) if src != repo_root else Path(".")
            rel_sub_str = "" if rel_sub == Path(".") else rel_sub.as_posix()
            clone_proc = subprocess.run(
                ["git", "clone", "--no-hardlinks", "--local", str(repo_root), str(work_path)],
                capture_output=True,
                timeout=60.0,
                check=False,
            )
            if clone_proc.returncode == 0:
                effective_work = (work_path / rel_sub).resolve()
                return IsolatedWorkspace(
                    mode="branch",
                    source_path=src,
                    work_path=effective_work,
                    is_git_clone=True,
                    _repo_rel_sub=rel_sub_str,
                )
            _rmtree_force(work_path)

        # Fallback for non-git dirs or empty repos without commits: clean directory copy.
        _copy_workspace_tree(src, work_path)
        baseline = _snapshot_tree_hashes(work_path)
        return IsolatedWorkspace(
            mode=mode,
            source_path=src,
            work_path=work_path,
            _baseline_hashes=baseline,
        )

    def _diff_paths(self, ws: IsolatedWorkspace) -> tuple[list[str], list[str]]:
        if ws.mode == "inherit":
            return [], []
        if ws.is_git_worktree or ws.is_git_clone:
            proc = _git(ws.work_path, "status", "--porcelain", "-z", "-uall", ".")
            if proc.returncode == 0:
                changed, deleted = _parse_porcelain_z(proc.stdout)
                if ws._repo_rel_sub:
                    prefix = f"{ws._repo_rel_sub}/"
                    changed = [p[len(prefix) :] for p in changed if p.startswith(prefix)]
                    deleted = [p[len(prefix) :] for p in deleted if p.startswith(prefix)]
                return changed, deleted
        current = _snapshot_tree_hashes(ws.work_path)
        changed = sorted(
            rel for rel, digest in current.items() if ws._baseline_hashes.get(rel) != digest
        )
        deleted = sorted(rel for rel in ws._baseline_hashes if rel not in current)
        return changed, deleted

    def changed_files(self, ws: IsolatedWorkspace) -> list[str]:
        changed, deleted = self._diff_paths(ws)
        return sorted(set(changed) | set(deleted))

    def land(self, ws: IsolatedWorkspace) -> dict[str, Any]:
        """Copy verified additions/edits/deletions back to ``ws.source_path``."""
        if ws.mode == "inherit":
            return {"landed": True, "mode": "inherit", "files": [], "deleted": []}
        if ws.cleaned_up:
            raise RuntimeError("cannot land an already released workspace")

        changed, deleted = self._diff_paths(ws)
        src_root = ws.source_path.resolve()
        work_root = ws.work_path.resolve()

        landed_files: list[str] = []
        for rel in changed:
            if rel.startswith(".git/") or rel == ".git":
                continue
            src_file = (work_root / rel).resolve()
            dst_file = (src_root / rel).resolve()
            if src_root not in dst_file.parents:
                raise ValueError(f"refusing path traversal outside source workspace: {rel}")
            if not src_file.exists() or src_file.is_dir():
                continue
            dst_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_file, dst_file)
            landed_files.append(rel)

        removed_files: list[str] = []
        for rel in deleted:
            if rel.startswith(".git/") or rel == ".git":
                continue
            dst_file = (src_root / rel).resolve()
            if src_root not in dst_file.parents:
                continue
            if dst_file.exists() and not dst_file.is_dir():
                dst_file.unlink(missing_ok=True)
                removed_files.append(rel)

        return {
            "landed": True,
            "mode": ws.mode,
            "files": landed_files,
            "deleted": removed_files,
        }

    def release(self, ws: IsolatedWorkspace, *, delete_branch: bool = True) -> None:
        """Tear down an isolated workspace idempotently."""
        if ws.cleaned_up or ws.mode == "inherit":
            ws.cleaned_up = True
            return

        worktree_root = ws.work_path
        if ws._repo_rel_sub:
            for _ in Path(ws._repo_rel_sub).parts:
                worktree_root = worktree_root.parent
        if ws.is_git_worktree:
            repo_root = _git_toplevel(ws.source_path) or ws.source_path
            _git(repo_root, "worktree", "remove", "--force", str(worktree_root))
            _git(repo_root, "worktree", "prune")
            if delete_branch and ws.branch_name:
                _git(repo_root, "branch", "-D", ws.branch_name)

        _rmtree_force(worktree_root)
        ws.cleaned_up = True

    @contextmanager
    def lease(
        self,
        source_path: Path | str,
        *,
        worker_id: str = "worker",
        mode: WorkspaceMode = "inherit",
        auto_land: bool = False,
    ) -> Iterator[IsolatedWorkspace]:
        ws = self.acquire(source_path, worker_id=worker_id, mode=mode)
        try:
            yield ws
            if auto_land:
                self.land(ws)
        finally:
            self.release(ws)
