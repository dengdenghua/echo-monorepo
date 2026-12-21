"""Run a verified editor in one disposable, non-input Windows desktop."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

from .research_contract import ResearchStop, RunLog
from .review_checklist import CHECKLIST, ReviewSheet

_SETTINGS = {
    "telemetry.telemetryLevel": "off",
    "telemetry.enableTelemetry": False,
    "update.mode": "none",
    "workbench.startupEditor": "none",
    "extensions.autoCheckUpdates": False,
    "extensions.autoUpdate": False,
    "workbench.tips.enabled": False,
    "git.enabled": False,
    "editor.accessibilitySupport": "on",
    "window.restoreWindows": "none",
    "workbench.enableExperiments": False,
    "editor.minimap.enabled": False,
    "breadcrumbs.enabled": False,
    "files.autoSave": "off",
    "window.menuBarVisibility": "visible",
    "workbench.editor.enablePreview": False,
}
_ENV = frozenset(
    {
        "COMSPEC",
        "SYSTEMROOT",
        "SYSTEMDRIVE",
        "WINDIR",
        "PATH",
        "PROCESSOR_ARCHITECTURE",
        "PATHEXT",
        "OS",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "COMMONPROGRAMFILES",
        "NUMBER_OF_PROCESSORS",
        "COMPUTERNAME",
        "USERDOMAIN",
        "USERNAME",
        "HOMEDRIVE",
        "USERPROFILE",
        "PYTHONUTF8",
        "LOCALAPPDATA",
        "APPDATA",
    }
)


def _worker(root: Path, env: dict[str, str], log: RunLog) -> dict[str, Any]:
    import win32api
    import win32con as flags
    import win32event
    import win32job
    import win32process
    import win32service

    # The worker has no input desktop or history. Neither process receives
    # a credential, URL, prompt, or caller-supplied executable argument.
    cmd = [sys.executable]
    if getattr(sys, "frozen", False):
        cmd.append("--echo-markdown-review")
        env.update({k: v for k, v in os.environ.items() if k.startswith("_PYI_")})
    else:
        cmd.extend(
            [
                "-I",
                "-B",
                str(Path(__file__).with_name("windows_editor_worker.py").resolve(strict=True)),
            ]
        )
    access = (
        flags.DESKTOP_CREATEWINDOW
        | flags.DESKTOP_CREATEMENU
        | flags.DESKTOP_READOBJECTS
        | flags.DESKTOP_WRITEOBJECTS
        | flags.DESKTOP_ENUMERATE
    )
    startup = win32process.STARTUPINFO()
    startup.lpDesktop = root.name
    log.gate()
    desk = win32service.CreateDesktop(root.name, 0, access, None)
    job = None
    process = None
    try:
        job = win32job.CreateJobObject(None, root.name + "-job")
        kind = win32job.JobObjectExtendedLimitInformation
        info = win32job.QueryInformationJobObject(job, kind)
        info["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        win32job.SetInformationJobObject(job, kind, info)
        process, thread, _, _ = win32process.CreateProcess(
            sys.executable,
            subprocess.list2cmdline(cmd),
            None,
            None,
            False,
            flags.CREATE_NO_WINDOW | flags.CREATE_SUSPENDED | flags.CREATE_UNICODE_ENVIRONMENT,
            env,
            str(root),
            startup,
        )
        try:
            win32job.AssignProcessToJobObject(job, process)
            win32process.ResumeThread(thread)
        except BaseException:
            win32api.TerminateProcess(process, 1)
            raise
        finally:
            thread.Close()
        expiry = time.monotonic() + 45
        while win32event.WaitForSingleObject(process, 90) != 0:
            log.gate()
            if time.monotonic() >= expiry:
                raise ResearchStop("editor_preview_unverified", "needs_user_takeover")
        log.gate()
        proof = root / "preview.json"
        if (
            win32process.GetExitCodeProcess(process) != 0
            or not proof.is_file()
            or proof.resolve() != proof
            or proof.stat().st_size > 1024
        ):
            raise ResearchStop("editor_preview_unverified", "verification_failed")
        observed = json.loads(proof.read_bytes())
        if not isinstance(observed, dict):
            raise ResearchStop("editor_preview_unverified", "verification_failed")
        return observed
    finally:
        if job is not None:
            job.Close()
        if process is not None:
            win32event.WaitForSingleObject(process, 2000)
            process.Close()
        desk.CloseDesktop()


def _scratch() -> Path:
    """Reserve room for the editor's own nested cache and preview files."""
    # A long project-scoped TEMP can allow the editor to open the source
    # while preventing its built-in preview from loading. Keep all artefacts
    # in an existing local temporary directory. The destination never moves.
    bases = [Path(tempfile.gettempdir())]
    bases.extend(Path(os.environ[k]) for k in ("TEMP", "TMP") if os.environ.get(k))
    if os.environ.get("LOCALAPPDATA"):
        bases.append(Path(os.environ["LOCALAPPDATA"]) / "Temp")
    for base in dict.fromkeys(bases):
        if not base.is_absolute() or base.drive.startswith("\\\\"):
            continue
        try:
            local = base.resolve(strict=True)
            path = local / ("EchoReview-" + uuid.uuid4().hex)
            if local.drive.startswith("\\\\") or len(str(path).encode("utf-16le")) > 250:
                continue
            path.mkdir(mode=0o700)
        except OSError:
            continue
        return path
    raise ResearchStop("editor_unavailable", "needs_user_takeover")


def _isolated(sheet: ReviewSheet, log: RunLog) -> dict[str, Any]:
    env = {k: v for k, v in os.environ.items() if k.upper() in _ENV}
    log.gate()
    payload = sheet.text().encode("utf-8")
    root = _scratch()
    try:
        for folder in (
            "scratch",
            "home/roaming",
            "home/local",
            "input",
            "profile/User",
            "extensions",
        ):
            (root / folder).mkdir(parents=True)
        (root / "profile/User/settings.json").write_text(json.dumps(_SETTINGS), encoding="utf8")
        file = root / "input" / CHECKLIST
        file.write_bytes(payload)
        env.update(
            TEMP=str(root / "scratch"),
            TMP=str(root / "scratch"),
            ECHO_REVIEW_DESKTOP=root.name,
            ECHO_REVIEW_DIGEST=hashlib.sha256(payload).hexdigest(),
        )
        proof = _worker(root, env, log)
        if file.resolve() != file or file.read_bytes() != payload:
            raise ResearchStop("review_content_mismatch", "verification_failed")
        return proof
    finally:
        # Win32 may hold an empty profile lock for a moment after job close.
        for delay in (0.0, 0.1, 0.25, 0.5, 1.0):
            if delay:
                time.sleep(delay)
            if not root.exists():
                break
            if root.resolve() != root:
                raise ResearchStop("editor_cleanup_failed", "verification_failed")
            try:
                shutil.rmtree(root)
            except OSError:
                continue
            break
        if root.exists():
            raise ResearchStop("editor_cleanup_failed", "verification_failed")


def write_review(stage: Path, sheet: ReviewSheet, log: RunLog) -> None:
    if sys.platform != "win32":
        raise ResearchStop("editor_unavailable", "needs_user_takeover")
    expected = sheet.proof()
    log.add("start_editor_review", rows=len(sheet.rows))
    try:
        observed = _isolated(sheet, log)
    except ResearchStop:
        raise
    except Exception as e:
        raise ResearchStop("editor_unavailable", "needs_user_takeover") from e
    log.gate()
    if observed.get("error") in {
        "editor_accessibility_limit",
        "editor_closed",
        "editor_window_missing",
        "editor_preview_unverified",
        "editor_identity_changed",
        "editor_source_unverified",
        "editor_unavailable",
    }:
        raise ResearchStop(observed["error"], "needs_user_takeover")
    if not sheet.verifies(observed, {CHECKLIST: expected["file_sha256"]}):
        raise ResearchStop("review_content_mismatch", "verification_failed")
    with (stage / CHECKLIST).open("xb") as file:
        file.write(sheet.text().encode("utf8"))
    log.add("editor_preview_checked", rows=len(sheet.rows), columns=len(sheet.headers))
