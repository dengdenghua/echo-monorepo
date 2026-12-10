from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from runtime.execution.workspace_isolation import (
    WorkspaceIsolator,
    infer_workspace_mode,
)


def _init_git_repo(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "-C", str(repo), "init"], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo), "config", "user.email", "test@echo.local"],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        ["git", "-C", str(repo), "config", "user.name", "Echo Test"],
        check=True,
        capture_output=True,
    )
    (repo / "README.md").write_text("hello\n", encoding="utf-8")
    (repo / "keep.txt").write_text("original\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo), "add", "."], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo), "commit", "-m", "init"],
        check=True,
        capture_output=True,
    )


def test_infer_workspace_mode_routes_read_vs_write_roles() -> None:
    assert infer_workspace_mode("research") == "inherit"
    assert infer_workspace_mode("review") == "inherit"
    assert infer_workspace_mode("design") == "inherit"
    assert infer_workspace_mode("analysis") == "inherit"
    assert infer_workspace_mode("code") == "share"
    assert infer_workspace_mode("code", read_only=True) == "inherit"
    assert infer_workspace_mode("research", requested="branch") == "branch"
    assert infer_workspace_mode("code", requested="inherit") == "inherit"


def test_inherit_mode_uses_source_path_without_cleanup(tmp_path: Path) -> None:
    src = tmp_path / "src"
    src.mkdir()
    target = src / "data.txt"
    target.write_text("intact", encoding="utf-8")

    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")
    ws = isolator.acquire(src, worker_id="reviewer", mode="inherit")
    assert ws.work_path == src.resolve()
    assert isolator.changed_files(ws) == []

    isolator.release(ws)
    assert ws.cleaned_up is True
    assert target.read_text(encoding="utf-8") == "intact"


def test_non_git_copy_isolation_lands_edits_and_deletions_only_on_land(tmp_path: Path) -> None:
    src = tmp_path / "src"
    src.mkdir()
    (src / "a.txt").write_text("v1", encoding="utf-8")
    (src / "obsolete.txt").write_text("remove me", encoding="utf-8")

    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")
    ws = isolator.acquire(src, worker_id="coder-1", mode="share")
    assert ws.work_path != src.resolve()
    assert ws.is_git_worktree is False

    # Mutate isolated copy: source must stay untouched until land().
    (ws.work_path / "a.txt").write_text("v2", encoding="utf-8")
    (ws.work_path / "new.txt").write_text("created", encoding="utf-8")
    (ws.work_path / "obsolete.txt").unlink()

    assert (src / "a.txt").read_text(encoding="utf-8") == "v1"
    assert not (src / "new.txt").exists()
    assert (src / "obsolete.txt").exists()
    assert isolator.changed_files(ws) == ["a.txt", "new.txt", "obsolete.txt"]

    report = isolator.land(ws)
    assert report["landed"] is True
    assert set(report["files"]) == {"a.txt", "new.txt"}
    assert report["deleted"] == ["obsolete.txt"]

    assert (src / "a.txt").read_text(encoding="utf-8") == "v2"
    assert (src / "new.txt").read_text(encoding="utf-8") == "created"
    assert not (src / "obsolete.txt").exists()

    work_dir = ws.work_path
    isolator.release(ws)
    isolator.release(ws)  # Idempotent release
    assert ws.cleaned_up is True
    assert not work_dir.exists()


def test_lease_does_not_land_when_exception_raised(tmp_path: Path) -> None:
    src = tmp_path / "src"
    src.mkdir()
    (src / "app.py").write_text("good\n", encoding="utf-8")
    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")

    captured_work: Path | None = None
    with (
        pytest.raises(RuntimeError, match="qa rejected"),
        isolator.lease(
            src,
            worker_id="coder",
            mode="branch",
            auto_land=True,
        ) as ws,
    ):
        captured_work = ws.work_path
        (ws.work_path / "app.py").write_text("broken\n", encoding="utf-8")
        raise RuntimeError("qa rejected")

    assert (src / "app.py").read_text(encoding="utf-8") == "good\n"
    assert captured_work is not None and not captured_work.exists()


def test_git_worktree_share_and_branch_clone_lifecycle(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    sub = repo / "packages" / "mod"
    _init_git_repo(repo)
    sub.mkdir(parents=True)
    (sub / "index.py").write_text("x = 1\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo), "add", "."], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo), "commit", "-m", "add subdir"],
        check=True,
        capture_output=True,
    )

    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")

    # 1. Share mode (git worktree on a nested subdir source_path)
    ws_share = isolator.acquire(sub, worker_id="coder/a", mode="share")
    assert ws_share.is_git_worktree is True
    assert ws_share.branch_name is not None
    branch_name = ws_share.branch_name
    (ws_share.work_path / "index.py").write_text("x = 2\n", encoding="utf-8")
    assert (sub / "index.py").read_text(encoding="utf-8") == "x = 1\n"

    landed = isolator.land(ws_share)
    assert "index.py" in landed["files"]
    assert (sub / "index.py").read_text(encoding="utf-8") == "x = 2\n"

    isolator.release(ws_share)
    assert not ws_share.work_path.exists()
    wt_list = subprocess.run(
        ["git", "-C", str(repo), "worktree", "list"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    assert branch_name not in wt_list
    branches = subprocess.run(
        ["git", "-C", str(repo), "branch", "--list", branch_name],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    assert branches == ""

    # 2. Branch mode (isolated --local clone)
    ws_branch = isolator.acquire(repo, worker_id="branch-worker", mode="branch")
    assert ws_branch.is_git_clone is True
    (ws_branch.work_path / "keep.txt").write_text("updated via clone\n", encoding="utf-8")
    isolator.land(ws_branch)
    assert (repo / "keep.txt").read_text(encoding="utf-8") == "updated via clone\n"
    clone_dir = ws_branch.work_path
    isolator.release(ws_branch)
    assert not clone_dir.exists()
