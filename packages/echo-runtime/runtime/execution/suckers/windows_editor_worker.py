"""Non-input desktop worker for the one permitted native Markdown preview.

No general-purpose commands, clipboard, coordinates, or foreground keystrokes.
The worker can only preview the single inert document in its fresh profile.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import time
from collections import deque
from contextlib import suppress
from pathlib import Path
from typing import Any


class ReviewError(Exception):
    pass


_CHECK_SIGNATURE = r"""
$ErrorActionPreference='Stop'
$file=Get-Item -LiteralPath $env:ECHO_REVIEW_EDITOR
$sig=Get-AuthenticodeSignature -LiteralPath $file.FullName
if ($sig.Status -ne 'Valid' -or
    $sig.SignerCertificate.GetNameInfo('SimpleName',$false) -ne 'Microsoft Corporation' -or
    $file.VersionInfo.ProductName -ne 'Visual Studio Code') {exit 2}
(Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash
"""


def installed_editors() -> tuple[Path, ...]:
    """Only inspect the two standard locations. The worker checks the signature."""
    paths = []
    for key in ("PROGRAMFILES", "LOCALAPPDATA"):
        value = os.environ.get(key)
        if not value:
            continue
        parent = Path(value)
        if key == "LOCALAPPDATA":
            parent = parent / "Programs"
        app = parent / "Microsoft VS Code" / "Code.exe"
        with suppress(OSError, RuntimeError):
            if app.is_absolute() and app.is_file() and app.resolve() == app:
                paths.append(app)
    return tuple(paths)


def _editor() -> Path:
    # No executable, switch, profile or destination comes from a model or page.
    root = (
        Path(os.environ["SYSTEMROOT"])
        / "System32"
        / "WindowsPowerShell"
        / "v1.0"
        / "powershell.exe"
    )
    for app in installed_editors():
        result = subprocess.run(
            [str(root), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", _CHECK_SIGNATURE],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
            timeout=12,
            check=False,
            cwd=root.parent,
            env={**os.environ, "ECHO_REVIEW_EDITOR": str(app)},
        )
        if result.returncode == 0:
            with app.open("rb") as f:
                if (
                    result.stdout.strip().lower()
                    == hashlib.file_digest(f, "sha256").hexdigest().encode()
                ):
                    return app
    raise ReviewError("editor_unavailable")


def _desktop(tid: int, expected: str) -> None:
    import win32service as service

    desktop = service.GetThreadDesktop(tid)
    try:
        if service.GetUserObjectInformation(desktop, service.UOI_NAME) != expected:
            raise ReviewError("editor_identity_changed")
    finally:
        desktop.Detach()


def _nodes(root: Any) -> list[Any]:
    seen: list[Any] = []
    pending = deque([(root, 0)])
    while pending:
        node, depth = pending.popleft()
        if depth > 38 or len(seen) > 2000:
            raise ReviewError("editor_accessibility_limit")
        seen.append(node)
        children = node.GetChildren()
        if len(children) > 160:
            raise ReviewError("editor_accessibility_limit")
        pending.extend((child, depth + 1) for child in children)
    return seen


def _source(nodes: list[Any], content: str) -> Any:
    # Do not read unrelated panels or contents of the system clipboard.
    edits = [c for c in nodes if c.ControlTypeName == "EditControl" and c.Name == "review.md"]
    targets = [
        c
        for c in nodes
        if c.ControlTypeName == "ButtonControl"
        and re.match(r"^Open Preview to the Side(?: \(|$)", c.Name)
        and c.IsEnabled
        and not c.IsOffscreen
    ]
    if len(edits) != 1 or len(targets) != 1:
        return None
    parent = targets[0].GetParentControl()
    if not parent or parent.ControlTypeName != "ToolBarControl" or parent.Name != "Editor actions":
        return None
    pattern = edits[0].GetValuePattern()
    if not pattern or pattern.Value.replace("\r\n", "\n").rstrip("\n") != content.rstrip("\n"):
        return None
    return targets[0]


def _label(node: Any) -> str:
    names = [c.Name for c in _nodes(node) if c.ControlTypeName == "TextControl" and c.Name]
    return "".join(names)


def _rendered(nodes: list[Any]) -> dict[str, Any] | None:
    """Read only the preview's accessible document, never infer cells from Markdown."""
    tables = [node for node in nodes if node.ControlTypeName == "TableControl"]
    if len(tables) != 1:
        return None
    table = tables[0]
    parent = table.GetParentControl()
    if not parent or parent.ControlTypeName != "DocumentControl":
        return None
    parts = parent.GetChildren()
    if len(parts) < 4 or parts[2].ControlTypeName != "TableControl":
        return None
    title, summary, footer = (_label(parts[i]) for i in (0, 1, 3))
    groups = table.GetChildren()
    if len(groups) != 2:
        return None
    header, body = [g.GetChildren() for g in groups]
    if len(header) != 1 or not 1 <= len(body) <= 30:
        return None
    grid = []
    for i, r in enumerate(header + body):
        cells = r.GetChildren()
        role = "HeaderControl" if not i else "DataItemControl"
        if not 2 <= len(cells) <= 33 or any(c.ControlTypeName != role for c in cells):
            return None
        grid.append([c.Name for c in cells])
    raw = json.dumps([title, summary, grid, footer], ensure_ascii=False, separators=(",", ":"))
    return {
        "rows": len(body),
        "columns": len(grid[0]),
        "render_sha256": hashlib.sha256(raw.encode()).hexdigest(),
    }


def _launch(root: Path, desk: str, editor: Path) -> tuple[Any, int, int]:
    import win32con
    import win32process

    startup = win32process.STARTUPINFO()
    startup.lpDesktop = desk
    args = [
        str(editor),
        "--new-window",
        "--locale=en",
        "--disable-extensions",
        "--disable-gpu",
        "--disable-updates",
        "--skip-welcome",
        "--skip-release-notes",
        "--disable-telemetry",
        "--disable-crash-reporter",
        "--force-renderer-accessibility",
        "--user-data-dir",
        str(root / "profile"),
        "--extensions-dir",
        str(root / "extensions"),
        str(root / "input" / "review.md"),
    ]
    home = root / "home"
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.upper().startswith(("ECHO_", "PYTHON", "_PYI_", "VSCODE", "ELECTRON"))
    }
    env.update(
        USERPROFILE=str(home),
        APPDATA=str(home / "roaming"),
        LOCALAPPDATA=str(home / "local"),
        HOME=str(home),
        TEMP=str(root / "scratch"),
        TMP=str(root / "scratch"),
    )
    process, thread, pid, tid = win32process.CreateProcess(
        str(editor),
        subprocess.list2cmdline(args),
        None,
        None,
        False,
        win32con.CREATE_UNICODE_ENVIRONMENT,
        env,
        str(root / "input"),
        startup,
    )
    thread.Close()
    return process, pid, tid


def _observe(process: Any, pid: int, tid: int, desk: str, content: str) -> dict[str, Any]:
    import pywintypes
    import win32api
    import win32event
    import win32gui
    import win32process

    def window() -> int:
        _desktop(win32api.GetCurrentThreadId(), desk)
        if win32event.WaitForSingleObject(process, 0) == 0:
            raise ReviewError("editor_closed")
        try:
            _desktop(tid, desk)
        except pywintypes.error:
            # A newborn process may not have initialized its USER queue.
            # During startup retry the identity check without enumerating.
            return 0
        handles = []

        def visit(hwnd: int, _arg: Any) -> bool:
            if (
                tuple(win32process.GetWindowThreadProcessId(hwnd)) == (tid, pid)
                and win32gui.IsWindowVisible(hwnd)
                and win32gui.GetClassName(hwnd).startswith("Chrome_WidgetWin")
                and "review.md" in win32gui.GetWindowText(hwnd)
            ):
                handles.append(hwnd)
            return True

        win32gui.EnumThreadWindows(tid, visit, None)
        return handles[0] if len(handles) == 1 else 0

    started = time.monotonic()
    while not (hwnd := window()):
        if time.monotonic() - started > 19:
            raise ReviewError("editor_window_missing")
        time.sleep(0.17)

    import uiautomation as uia
    from comtypes import COMError

    # Retain the window provider and the complete live tree until dispatch.
    # Releasing a transient Chrome accessibility root can invalidate its
    # descendants even while the native HWND stays unchanged.
    # Electron exposes the outer HWND before the renderer's accessibility
    # provider is ready. Attaching to the bootstrap document can leave
    # stale Invoke providers even after the visible title has changed.
    time.sleep(2.1)
    if window() != hwnd:
        raise ReviewError("editor_identity_changed")
    root = uia.ControlFromHandle(hwnd)

    def scan() -> list[Any]:
        if window() != hwnd:
            raise ReviewError("editor_identity_changed")
        return _nodes(root)

    previous = None
    while time.monotonic() - started < 25:
        try:
            controls = scan()
            button = _source(controls, content)
            identity = tuple(button.GetRuntimeId()) if button else ()
        except COMError:
            previous = None
            time.sleep(0.2)
            continue
        if identity and previous == identity:
            action = button.GetInvokePattern()
            if window() != hwnd:
                raise ReviewError("editor_identity_changed")
            if not action:
                time.sleep(0.25)
                continue
            # Dispatch once, only through the button in the bound window.
            # The toolbar can disappear during dispatch. Never repeat an
            # uncertain invocation. Require a full preview readback.
            with suppress(COMError):
                action.Invoke(0.1)
            break
        previous = identity
        time.sleep(0.25)
    else:
        raise ReviewError("editor_source_unverified")
    expires = time.monotonic() + 10
    captured = None
    while time.monotonic() < expires:
        try:
            value = _rendered(scan())
        except COMError:
            value = None
        if value and value == captured and window() == hwnd:
            return value
        captured = value
        time.sleep(0.24)
    raise ReviewError("editor_preview_unverified")


def worker_main() -> int:
    if sys.platform != "win32":
        return 2
    import win32api
    import win32job

    desk = os.environ.get("ECHO_REVIEW_DESKTOP", "")
    root = Path.cwd()
    if (
        not re.fullmatch("EchoReview-[0-9a-f]{32}", desk)
        or root.name != desk
        or root.resolve() != root
    ):
        return 2
    try:
        _desktop(win32api.GetCurrentThreadId(), desk)
        job = win32job.OpenJobObject(0x0004, False, desk + "-job")  # JOB_OBJECT_QUERY
        try:
            if not win32job.IsProcessInJob(win32api.GetCurrentProcess(), job):
                return 2
        finally:
            job.Close()
        document = root / "input" / "review.md"
        if document.resolve() != document or not 0 < document.stat().st_size <= 32768:
            raise ReviewError("review_content_mismatch")
        raw = document.read_bytes()
        if (
            len(raw) > 32768
            or not raw.startswith("# 数据核对清单\n\n".encode())
            or any(c in raw for c in b"[]<>!:\\`")
            or list(document.parent.iterdir()) != [document]
            or hashlib.sha256(raw).hexdigest() != os.environ.get("ECHO_REVIEW_DIGEST")
        ):
            raise ReviewError("review_content_mismatch")
        process, pid, tid = _launch(root, desk, _editor())
        try:
            proof = _observe(process, pid, tid, desk, raw.decode("utf-8"))
            proof.update(viewer="vscode-uia", file_sha256=hashlib.sha256(raw).hexdigest())
        finally:
            process.Close()
    except ReviewError as e:
        proof = {"error": str(e)}
    except Exception:
        proof = {"error": "editor_unavailable"}
    with (root / "preview.json").open("x", encoding="utf8") as fh:
        json.dump(proof, fh)
    return 0


if __name__ == "__main__":
    raise SystemExit(worker_main())
