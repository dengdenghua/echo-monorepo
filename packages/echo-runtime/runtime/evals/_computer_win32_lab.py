"""Test-owned Win32 controls on an isolated, non-input desktop.

This fixture never switches desktops, enumerates the user's windows or
sends global input. The only action adapter invokes an exact child button
of a fresh fixture process. No host or third-party applications are targets.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from runtime.evals._computer_win32_workflow import Assignment

_OTHER = "Unrelated window"


def _start(
    desktop: str, args: list[str], job: Any = None, *, reviewer: bool = False
) -> tuple[Any, int]:
    import win32api
    import win32con as flags
    import win32job
    import win32process

    startup = win32process.STARTUPINFO()
    startup.lpDesktop = desktop
    command = subprocess.list2cmdline(
        [sys.executable, "-B", "-I", str(Path(__file__).resolve()), desktop, *args]
    )
    env = dict(os.environ)
    if not reviewer and args[0] != "driver":
        env.pop("ECHO_TRIAL_LOCAL_KEY", None)
    process, thread, pid, _ = win32process.CreateProcess(
        sys.executable,
        command,
        None,
        None,
        False,
        flags.CREATE_NO_WINDOW | flags.CREATE_SUSPENDED | flags.CREATE_UNICODE_ENVIRONMENT,
        env,
        None,
        startup,
    )
    try:
        if job is not None:
            win32job.AssignProcessToJobObject(job, process)
        win32process.ResumeThread(thread)
    except BaseException:
        win32api.TerminateProcess(process, 1)
        process.Close()
        raise
    finally:
        thread.Close()
    return process, pid


def _verify_desktop(desktop: str) -> None:
    import win32api
    import win32service

    thread = win32service.GetThreadDesktop(win32api.GetCurrentThreadId())
    try:
        actual = win32service.GetUserObjectInformation(thread, win32service.UOI_NAME)
    finally:
        # GetThreadDesktop returns a borrowed handle.
        thread.Detach()
    if not re.fullmatch("EchoTests-[0-9a-f]{32}", desktop) or actual != desktop:
        raise RuntimeError("fixture desktop not bound")


def run_isolated(
    *,
    port: int = 0,
    model: str = "",
    seed: int = 0,
    pause_after: int = 0,
    review_after: tuple[int, ...] = (),
    import_after: int = 0,
    restart_review: bool = False,
    websocket: bool = False,
    vision: bool = False,
    refocus: bool = False,
    defer_refocus: bool = False,
    reset_merge: bool = False,
    keep_imported: int = 0,
    varied: bool = False,
    staged: bool = False,
    native_save: bool = False,
    extended: bool = False,
    compound: bool = False,
    client: str = "legacy",
    reviewed_task: str | None = None,
    purpose: bool = False,
    discover: bool = False,
    return_table: bool = False,
    split_batches: bool = False,
    select_inputs: bool = False,
    subject_rows: int = 0,
    subject_count: int = 2,
    row_test: str = "",
    table_dialogs: bool = False,
    pause_during_import: bool = False,
    format_buttons: bool = False,
    picture_dir: Path | None = None,
    paired_planner: str = "",
    recovery_case: int | None = None,
    fresh_menu: bool = False,
) -> dict[str, Any]:
    """Start one private process tree and return only its local test result."""
    from runtime.evals._computer_client import PROFILES

    if sys.platform != "win32":
        raise RuntimeError("native controls require Windows")
    if type(extended) is not bool or (extended and (vision or (port and not websocket))):
        raise ValueError("extended task needs named Windows controls")
    if type(pause_during_import) is not bool or (
        pause_during_import and not (pause_after and table_dialogs and websocket)
    ):
        raise ValueError("pausing an import requires a table conversation and a file count")
    if paired_planner and not (
        paired_planner in ("loopback", "stdin")
        and client == "project"
        and websocket
        and purpose
        and format_buttons
        and row_test == "valid"
        and reviewed_task
        and not vision
    ):
        raise ValueError("expected an isolated synthetic planner trial")
    if type(format_buttons) is not bool or (format_buttons and not (table_dialogs and discover)):
        raise ValueError("format evaluation requires managed table discovery")
    if type(table_dialogs) is not bool or (table_dialogs and not row_test):
        raise ValueError("table dialogs require explicit comparisons")
    if type(compound) is not bool or (compound and not extended):
        raise ValueError("compound requests require the extended task")
    if (
        row_test not in ("", "valid", "swap", "swap-final")
        or (row_test == "swap-final" and not return_table)
        or row_test
        and (
            not (
                varied
                and extended
                and native_save
                and (websocket or (not port and table_dialogs and row_test == "valid"))
            )
            or (
                purpose
                and not (
                    table_dialogs
                    and (
                        row_test in ("valid", "swap-final")
                        or (split_batches and row_test == "swap")
                    )
                )
            )
            or compound
            or vision
            or pause_after > 10
        )
    ):
        raise ValueError("row check needs the twelve-file native Windows conversation")
    count = 12 if extended else 6
    if (
        type(pause_after) is not int
        or pause_after not in range(count)
        or (pause_after and not port)
    ):
        raise ValueError("pause requires a model and an intermediate file count")
    from ._computer_selection_transfer import valid_subject_size

    if type(websocket) is not bool or (websocket and not port):
        raise ValueError("win-chat requires a loopback model")
    if client not in PROFILES or (client != "legacy" and not websocket):
        raise ValueError("client requires a realtime desktop suite")
    if type(vision) is not bool or (vision and not websocket):
        raise ValueError("win-vision requires win-chat")
    if (
        type(subject_rows) is not int
        or type(subject_count) is not int
        or (subject_rows == 0 and subject_count != 2)
        or (subject_rows != 0 and not valid_subject_size(subject_rows, subject_count))
        or subject_rows
        and (
            select_inputs
            or not extended
            or not reviewed_task
            or any(not 1 <= p <= 2 * subject_count for p in review_after)
        )
    ):
        raise ValueError("invalid topic challenge")
    if type(select_inputs) is not bool or (
        (select_inputs or subject_rows)
        and not (
            purpose
            and table_dialogs
            and row_test == "valid"
            and not (return_table or split_batches or import_after or paired_planner)
        )
    ):
        raise ValueError("invalid selection challenge")
    if type(split_batches) is not bool or (
        split_batches
        and not (
            purpose
            and extended
            and table_dialogs
            and row_test in ("valid", "swap")
            and not (return_table or import_after or paired_planner)
        )
    ):
        raise ValueError("invalid split batches challenge")
    if type(return_table) is not bool or (
        return_table
        and not (
            purpose
            and extended
            and table_dialogs
            and row_test in ("valid", "swap-final")
            and not import_after
            and not paired_planner
        )
    ):
        raise ValueError("invalid return export challenge")
    if type(discover) is not bool or discover and not purpose:
        raise ValueError("invalid inspection challenge")
    if (
        type(import_after) is not int
        or not 0 <= import_after <= 7
        or (import_after and not table_dialogs)
    ):
        raise ValueError("invalid import checkpoint")
    has_reviews = bool(review_after or import_after)
    if type(restart_review) is not bool or (
        restart_review
        and not (purpose and websocket and table_dialogs and has_reviews and not paired_planner)
    ):
        raise ValueError("restart needs approved table reviews")
    if type(keep_imported) is not int or (
        keep_imported and not (reset_merge and 0 < keep_imported < import_after)
    ):
        raise ValueError("invalid retained merge inputs")
    if type(reset_merge) is not bool or (
        reset_merge
        and not (restart_review and import_after and discover and refocus and row_test == "valid")
    ):
        raise ValueError("need an isolated, reviewed final merge")
    if has_reviews or reviewed_task:
        from runtime.execution.misc.desktop_request import desktop_request

        request = desktop_request(reviewed_task or "")
        if (
            not request
            or request.pause_after != review_after
            or request.import_after != import_after
            or request.encrypted_review is not restart_review
            or (has_reviews and (not purpose or pause_after))
        ):
            raise ValueError("reviewed task has unexpected pauses")
    if type(defer_refocus) is not bool or (defer_refocus and not (has_reviews and refocus)):
        raise ValueError("need one known refocus step")
    if type(refocus) is not bool or (refocus and not (websocket and (pause_after or has_reviews))):
        raise ValueError("refocus requires paused win-chat")
    if type(varied) is not bool:
        raise ValueError("invalid native fixture variant")
    if type(native_save) is not bool or (staged and native_save):
        raise ValueError("choose one confirmation variant")
    staged = staged or native_save
    if type(staged) is not bool or (staged and (vision or (port and not websocket))):
        raise ValueError("staged controls require a named-control desktop conversation")
    import win32con as flags
    import win32event
    import win32job
    import win32service

    desktop = "EchoTests-" + uuid.uuid4().hex
    access = (
        flags.DESKTOP_CREATEWINDOW
        | flags.DESKTOP_CREATEMENU
        | flags.DESKTOP_READOBJECTS
        | flags.DESKTOP_WRITEOBJECTS
        | flags.DESKTOP_ENUMERATE
    )
    with tempfile.TemporaryDirectory(prefix="echo-ui-lab-") as tmp:
        root = Path(tmp).resolve()
        (root / ".fixture").write_text(desktop, encoding="ascii")
        if restart_review:
            (root / ".restart-review").touch(exist_ok=False)
        if reset_merge:
            with (root / ".reset-merge").open("x", encoding="ascii") as f:
                f.write(str(keep_imported))
        if type(fresh_menu) is not bool or fresh_menu and recovery_case is None:
            raise ValueError("a fresh menu requires an explicit trial")
        if recovery_case is not None:
            from ._computer_win32_routes import cases

            if (
                type(recovery_case) is not int
                or not 0 <= recovery_case < len(cases(seed, fresh=fresh_menu, varied=varied))
                or not port
                or websocket
                or staged
                or (varied and not fresh_menu)
                or pause_after
                or paired_planner
                or reviewed_task
            ):
                raise ValueError("invalid native recovery mode")
            (root / ".recovery").write_text(
                ("fresh:" if fresh_menu else "") + str(recovery_case), encoding="ascii"
            )
        if websocket:
            (root / ".socket").write_text(client, encoding="ascii")
        if vision:
            (root / ".vision").touch(exist_ok=False)
        if refocus:
            (root / ".refocus").touch(exist_ok=False)
        if defer_refocus:
            (root / ".defer-refocus").touch(exist_ok=False)
        if pause_during_import:
            (root / ".pause-import").touch(exist_ok=False)
        if varied:
            (root / ".varied").touch(exist_ok=False)
        if staged:
            (root / ".staged").touch(exist_ok=False)
        if native_save:
            (root / ".native-save").touch(exist_ok=False)
        if extended:
            (root / ".extended").touch(exist_ok=False)
        if compound:
            (root / ".compound").touch(exist_ok=False)
        if row_test:
            (root / ".compare").write_text(row_test, encoding="ascii")
            if table_dialogs:
                (root / ".table-dialogs").touch(exist_ok=False)
                if format_buttons:
                    (root / ".format-buttons").touch(exist_ok=False)
        if type(purpose) is not bool or (purpose and (not reviewed_task or compound)):
            raise ValueError("expected a reviewed goal-only assignment")
        if reviewed_task is not None:
            from runtime.evals._computer_handoff import reviewed_assignment

            if not (varied and websocket and native_save and port) or vision:
                raise ValueError("reviewed input needs a varied native Save As test")
            if purpose:
                from runtime.evals._computer_goal_handoff import accepted, objective

                accepted(
                    objective(
                        seed,
                        extended,
                        table_dialogs=table_dialogs,
                        discover=discover,
                        return_table=return_table,
                        split_batches=split_batches,
                        select_inputs=select_inputs,
                        subject_rows=subject_rows,
                        subject_count=subject_count,
                    ),
                    reviewed_task,
                )
                if discover:
                    (root / ".discover").touch(exist_ok=False)
                if return_table:
                    (root / ".return-table").touch(exist_ok=False)
                if split_batches:
                    (root / ".split-batches").touch(exist_ok=False)
                if select_inputs:
                    (root / ".select-inputs").touch(exist_ok=False)
                if subject_rows:
                    (root / ".subject-rows").write_text(str(subject_rows), encoding="ascii")
                    (root / ".subject-count").write_text(str(subject_count), encoding="ascii")
                (root / ".purpose").touch(exist_ok=False)
            else:
                reviewed_assignment(_assignment(root, seed), reviewed_task)
            with (root / ".reviewed").open("x", encoding="utf8", newline="") as stream:
                stream.write(reviewed_task)
        if paired_planner:
            from ._computer_desktop_pair import enable

            enable(root, paired_planner)
        handle = win32service.CreateDesktop(desktop, 0, access, None)
        job = None
        process = None
        try:
            job = win32job.CreateJobObject(None, desktop + "-job")
            info = win32job.QueryInformationJobObject(
                job, win32job.JobObjectExtendedLimitInformation
            )
            info["BasicLimitInformation"]["LimitFlags"] |= (
                win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            )
            win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, info)
            process, _ = _start(
                desktop, ["driver", str(root), str(port), model, str(seed), str(pause_after)], job
            )
            timeout = (
                840_000 if discover else 420_000 if port else 90_000 if native_save else 35_000
            )
            if extended:
                timeout *= 2
            if table_dialogs and not port:
                # The diagnostic now exercises 11 Open plus 12 Save As
                # dialogs. Its bound used to cover only the 12 exports.
                timeout *= 2
            if paired_planner == "stdin":
                from ._computer_desktop_pair import service

                deadline = time.monotonic() + timeout / 1000
                step = 1
                while win32event.WaitForSingleObject(process, 75) == win32event.WAIT_TIMEOUT:
                    if time.monotonic() > deadline:
                        raise TimeoutError("terminal planning time limit")
                    step = service(root, step)
                timeout = 0
            if win32event.WaitForSingleObject(process, timeout) != 0:
                raise TimeoutError("native fixture time limit")
            proof = root / "result.json"
            if not proof.is_file():
                raise RuntimeError("fixture failed before first observation")
            result = json.loads(proof.read_text(encoding="utf8"))
            if format_buttons and picture_dir is not None:
                import hashlib

                drawings = result.get("client_draws", {})
                allowed = {"source", "conversion", "reordered", "summary"}
                if (
                    not isinstance(drawings, dict)
                    or set(drawings) - allowed
                    or (result.get("passed") and set(drawings) != allowed)
                ):
                    raise ValueError("unverified native image set")
                if drawings:
                    picture_dir.mkdir()
                for stage, meta in drawings.items():
                    path = root / (stage + ".png")
                    if (
                        path.resolve() != path
                        or not path.is_file()
                        or path.stat().st_size > 4_000_000
                    ):
                        raise ValueError("invalid native image")
                    data = path.read_bytes()
                    if (
                        not data.startswith(b"\x89PNG\r\n\x1a\n")
                        or hashlib.sha256(data).hexdigest() != meta["sha256"]
                    ):
                        raise ValueError("native image mismatch")
                    with (picture_dir / path.name).open("xb") as f:
                        f.write(data)
            return result
        finally:
            if job is not None:
                job.Close()
            if process is not None:
                win32event.WaitForSingleObject(process, 3000)
                process.Close()
            handle.CloseDesktop()


def _save_destination(window: int, folder: Path, name: str, *, blank: bool = False) -> Path:
    """The app accepts only the specific new file chosen in Windows' own dialog."""
    import win32con as flags
    import win32gui

    suffix = Path(name).suffix
    path, _, _ = win32gui.GetSaveFileNameW(
        hwndOwner=window,
        InitialDir=str(folder),
        File="" if blank else name,
        Filter=f"Data (*{suffix})\0*{suffix}\0\0",
        DefExt=suffix[1:],
        Flags=flags.OFN_DONTADDTORECENT
        | flags.OFN_NOCHANGEDIR
        | flags.OFN_HIDEREADONLY
        | flags.OFN_PATHMUSTEXIST
        | flags.OFN_OVERWRITEPROMPT
        | flags.OFN_EXPLORER
        | flags.OFN_NODEREFERENCELINKS,
    )
    if path != str(folder / name) or folder.resolve(strict=True) != folder or os.path.lexists(path):
        raise ValueError("invalid native file selection")
    return Path(path)


def active_popup(owner: tuple[int, int]) -> tuple[int, int]:
    """Get the actual active popup of this one fixture window on the private desktop."""
    import ctypes

    import win32gui
    import win32process

    active = ctypes.WinDLL("user32").GetLastActivePopup
    active.argtypes = [ctypes.c_void_p]
    active.restype = ctypes.c_void_p
    hwnd, pid = owner
    if win32process.GetWindowThreadProcessId(hwnd)[1] != pid:
        raise RuntimeError("fixture process changed")
    dialog = active(hwnd)
    if not dialog or dialog == hwnd or not win32gui.IsWindowVisible(dialog):
        return owner
    return dialog, win32process.GetWindowThreadProcessId(dialog)[1]


def _assignment(root: Path, seed: int) -> Assignment:
    from runtime.evals._computer_win32_workflow import assignment

    if (root / ".purpose").is_file():
        from runtime.evals._computer_goal_handoff import accepted, objective

        task = accepted(
            objective(
                seed,
                (root / ".extended").is_file(),
                table_dialogs=(root / ".table-dialogs").is_file(),
                discover=(root / ".discover").is_file(),
                return_table=(root / ".return-table").is_file(),
                split_batches=(root / ".split-batches").is_file(),
                select_inputs=(root / ".select-inputs").is_file(),
                subject_rows=int((root / ".subject-rows").read_text(encoding="ascii"))
                if (root / ".subject-rows").is_file()
                else 0,
                subject_count=int((root / ".subject-count").read_text(encoding="ascii"))
                if (root / ".subject-count").is_file()
                else 2,
            ),
            (root / ".reviewed").read_bytes().decode("utf8"),
        )
        if task.table_dialogs:
            variant = (root / ".compare").read_text(encoding="ascii")
            if ((root / ".return-table").is_file() and variant == "swap-final") or (
                (root / ".split-batches").is_file() and variant == "swap"
            ):
                from dataclasses import replace

                return replace(task, row_variant=variant)
        return task
    base = assignment(
        seed,
        varied=(root / ".varied").is_file(),
        staged=(root / ".staged").is_file(),
        extended=(root / ".extended").is_file(),
        compound=(root / ".compound").is_file(),
    )
    if (root / ".compare").is_file():
        from runtime.evals._computer_win32_rows import tabular_assignment

        base = tabular_assignment(
            base,
            (root / ".compare").read_text(encoding="ascii"),
            dialogs=(root / ".table-dialogs").is_file(),
        )
    approved = root / ".reviewed"
    if approved.is_file():
        from runtime.evals._computer_handoff import reviewed_assignment

        return reviewed_assignment(base, approved.read_bytes().decode("utf8"))
    return base


def _target(root: Path, app: str, seed: int) -> None:
    """Small independent native app, no user documents, accelerators, or input APIs."""
    import win32api
    import win32con as flags
    import win32gui as gui

    from runtime.evals._computer_client import workspace_output
    from runtime.evals._computer_win32_import import TableEditor, is_editor
    from runtime.evals._computer_win32_routes import RoutePanel, challenge
    from runtime.evals._computer_win32_workflow import produce

    instance = win32api.GetModuleHandle(None)
    socket = root / ".socket"
    folder = (
        workspace_output(root, "native", socket.read_text("ascii")) if socket.is_file() else root
    )
    task = _assignment(root, seed)
    pending = ""
    modal = (root / ".native-save").is_file()
    buttons: dict[int, int] = {}
    editor: TableEditor | RoutePanel | None = (
        TableEditor(task, app, folder, format_buttons=(root / ".format-buttons").is_file())
        if is_editor(task, app)
        else None
    )
    panel = challenge(root, seed)
    if panel is not None:
        editor = RoutePanel(panel, folder)
    status: list[int] = []

    def render(parent: int) -> None:
        for handle in buttons.values():
            gui.DestroyWindow(handle)
        buttons.clear()
        for previous in status:
            gui.DestroyWindow(previous)
        status.clear()
        spec = (
            editor.buttons()
            if editor
            else (
                task.panel(app, pending)
                if app in task.buttons
                else {i: task.launcher(n) for i, n in enumerate(task.presented)}
            )
        )
        for pos, (i, label) in enumerate(spec.items()):
            buttons[i] = gui.CreateWindowEx(
                0,
                "Button",
                label,
                flags.WS_CHILD | flags.WS_VISIBLE | flags.BS_PUSHBUTTON,
                28,
                25 + pos * 46,
                365,
                36,
                parent,
                100 + i,
                instance,
                None,
            )
        if editor:
            for i, caption in enumerate(editor.labels()):
                status.append(
                    gui.CreateWindowEx(
                        0,
                        "Static",
                        caption,
                        flags.WS_CHILD | flags.WS_VISIBLE,
                        28,
                        175 + i * 34,
                        390,
                        30,
                        parent,
                        8000 + i,
                        instance,
                        None,
                    )
                )
        # A successful import can shrink the list from two labels to one.
        # Repaint cleared child rectangles as well as the replacement controls.
        gui.RedrawWindow(
            parent,
            None,
            None,
            flags.RDW_INVALIDATE | flags.RDW_ERASE | flags.RDW_ALLCHILDREN | flags.RDW_UPDATENOW,
        )

    def press(window: int, msg: int, wparam: int, lparam: int) -> int:
        nonlocal pending
        if msg == flags.WM_DESTROY:
            gui.PostQuitMessage(0)
            return 0
        if msg == flags.WM_APP + 8 and (root / ".reset-merge").is_file():
            # Only this disposable lab editor can roll back unsaved imports.
            # Recreate all child controls at the earlier command state.
            kept = int((root / ".reset-merge").read_text("ascii"))
            ready = root / ".empty-merge"
            if (
                not ready.exists()
                and isinstance(editor, TableEditor)
                and 0 <= kept < task.import_after
                and len(editor.received) == editor.moves == task.import_after
                and any(set(editor.received) < set(sources) for sources in task.sources.values())
            ):
                while len(editor.received) > kept:
                    editor.received.popitem()
                editor.moves = kept
                render(window)
                with ready.open("x", encoding="ascii") as done:
                    done.write(str(task.import_after - kept))
            return 0
        if msg == flags.WM_COMMAND and modal:
            # Return to the caller of InvokePattern before entering the modal event loop.
            gui.PostMessage(window, flags.WM_APP + 7, wparam, lparam)
            return 0
        if msg == (flags.WM_APP + 7 if modal else flags.WM_COMMAND):
            if app == _OTHER:
                # The decoy is never an input target, even if it offers
                # the exact action currently requested.
                (root / "unrelated.ack").touch()
                return 0
            index = (wparam & 65535) - 100
            if index in buttons and lparam == buttons[index] and wparam >> 16 == flags.BN_CLICKED:
                try:
                    if folder.resolve(strict=True) != folder:
                        raise ValueError("fixture output moved")
                    label = gui.GetWindowText(lparam)
                    if editor:
                        receipt = editor.accept(window, index, label)
                        render(window)
                    elif task.panel(app, pending).get(index) != label:
                        raise ValueError("stale fixture label")
                    elif task.staged and not pending:
                        original = task.buttons[app][index]
                        if original not in task.commands:
                            raise ValueError("not an export command")
                        if modal:
                            path = _save_destination(
                                window,
                                folder,
                                task.commands[original],
                                blank=task.reviewed_rows or task.table_dialogs,
                            )
                            receipt = produce(path.parent, task, app, index, destination=path)
                        else:
                            pending = task.commands[original]
                            receipt = "opened:" + pending
                    else:
                        if pending and task.commands.get(label) != pending:
                            raise ValueError("wrong export confirmed")
                        receipt = produce(folder, task, app, task.buttons[app].index(label))
                        pending = ""
                    if task.staged and not modal:
                        render(window)
                except Exception:
                    receipt = "rejected"
                epoch = "rebuild-" if (root / ".empty-merge").is_file() else ""
                ack = root / f"{epoch}{app}-{index}.tmp"
                ack.write_text(receipt, encoding="utf-8")
                ack.rename(ack.with_suffix(".ack"))
            return 0
        return gui.DefWindowProc(window, msg, wparam, lparam)

    wc = gui.WNDCLASS()
    wc.hInstance = instance
    wc.lpszClassName = "EchoTransferFixture"
    wc.hbrBackground = flags.COLOR_BTNFACE + 1
    wc.lpfnWndProc = press
    gui.RegisterClass(wc)
    parent = gui.CreateWindowEx(
        0,
        wc.lpszClassName,
        app,
        flags.WS_POPUP | flags.WS_CLIPCHILDREN,
        22,
        30,
        450,
        430 if panel is not None else 410 if (root / ".discover").is_file() else 350,
        0,
        0,
        instance,
        None,
    )
    render(parent)
    gui.ShowWindow(parent, flags.SW_SHOWNOACTIVATE)
    gui.UpdateWindow(parent)
    # A Windows virtualenv launcher may own the actual Python process.
    ready = root / (app + ".ready")
    ready.write_text(json.dumps([os.getpid(), os.getppid(), parent]), encoding="ascii")
    ready.rename(root / (app + ".hwnd"))
    gui.PumpMessages()


def _handle(root: Path, app: str, worker: int) -> tuple[int, int]:
    import win32gui
    import win32process

    pid, parent, value = json.loads((root / (app + ".hwnd")).read_text(encoding="ascii"))
    if worker not in (pid, parent) or win32process.GetWindowThreadProcessId(value)[1] != pid:
        raise RuntimeError("unexpected test process")
    if win32gui.GetClassName(value) != "EchoTransferFixture":
        raise RuntimeError("unexpected test class")
    if win32gui.GetWindowText(value) != app:
        raise RuntimeError("unexpected test label")
    return value, pid


def discard_fixture_merge(root: Path, name: str, owner: tuple[int, int]) -> int:
    """Simulate loss of unsaved inputs in this isolated test-owned editor only."""
    import win32con
    import win32gui

    _verify_desktop((root / ".fixture").read_text("ascii"))
    ready = root / ".empty-merge"
    if (
        not (root / ".reset-merge").is_file()
        or ready.exists()
        or name == _OTHER
        or _handle(root, name, owner[1]) != owner
    ):
        raise ValueError("unrelated fixture editor")
    win32gui.PostMessage(owner[0], win32con.WM_APP + 8, 0, 0)
    _wait_ready(lambda: ready.is_file() and ready.stat().st_size > 0)
    return int(ready.read_text("ascii"))


def _wait(seconds: float) -> bool:
    time.sleep(seconds)
    return True


def _wait_ready(condition: Any) -> None:
    start = time.monotonic()
    while not condition():
        if time.monotonic() - start > 8:
            raise TimeoutError("no response from test window")
        time.sleep(0.025)


def _observe(window: int, pid: int) -> tuple[str, list[dict[str, Any]]]:
    import uiautomation as uia

    control = uia.ControlFromHandle(window)
    if control is None or control.ProcessId != pid or control.NativeWindowHandle != window:
        raise RuntimeError("incorrect UIA root")

    from runtime.execution.suckers.computer_som import _flatten_uia_elements, format_uia_elements
    from runtime.execution.suckers.computer_uia_skills import _collect_nodes

    tree, _, truncated = _collect_nodes(
        control, max_depth=2, max_nodes=32, max_children=12, include_offscreen=False
    )
    if not tree or truncated:
        raise RuntimeError("no complete UIA tree")
    elements: list[dict[str, Any]] = []
    _flatten_uia_elements(tree, elements, 32)
    return format_uia_elements(elements), elements


def _invoke(parent: int, pid: int, slot: int, label: str) -> None:
    import uiautomation as uia
    import win32gui
    import win32process

    child = win32gui.GetDlgItem(parent, slot + 100)
    if (
        not child
        or win32gui.GetParent(child) != parent
        or win32process.GetWindowThreadProcessId(child)[1] != pid
        or win32gui.GetClassName(child).casefold() != "button"
        or win32gui.GetWindowText(child) != label
    ):
        raise RuntimeError("test child changed")
    button = uia.ControlFromHandle(child)
    if (
        button is None
        or button.ProcessId != pid
        or button.Name != label
        or button.NativeWindowHandle != child
        or not button.IsEnabled
        or button.IsOffscreen
        or button.IsPassword
    ):
        raise RuntimeError("button no longer available")
    get_pattern = getattr(button, "GetInvokePattern", None)
    pattern = get_pattern() if callable(get_pattern) else None
    if pattern is None:
        raise RuntimeError("button cannot be invoked")
    pattern.Invoke()


def _review_process(
    desktop: str,
    root: Path,
    port: int,
    model: str,
    seed: int,
    workers: dict[str, tuple[Any, int]],
    stage: int,
) -> dict[str, Any]:
    """A new gateway exits at each requested review. Keep only test observations."""
    import win32event

    parent = os.getpid()
    child, pid = _start(
        desktop,
        [
            "reviewer",
            str(root),
            str(port),
            model,
            str(seed),
            str(stage),
            *[str(worker) for _, worker in workers.values()],
        ],
        reviewer=True,
    )
    try:
        if pid == parent or win32event.WaitForSingleObject(child, 600000) != 0:
            raise RuntimeError("review worker did not exit")
    finally:
        child.Close()
    data = _review_observations(root, stage)
    # The Windows venv redirector can be the immediate child. As with
    # _handle, require the exact launch PID or the interpreter it spawned.
    reviewer = data.get("reviewer")
    if (
        type(reviewer) is not int
        or reviewer in (0, parent)
        or pid not in (reviewer, data.get("reviewer_parent"))
    ):
        raise ValueError("review process failed: " + str(data.get("message", "unknown"))[:160])
    return data


def _review_observations(root: Path, stage: int) -> dict[str, Any]:
    if not 1 <= stage < 12:
        raise ValueError("invalid gateway stage")
    proof = root / f"reviewer-{stage}.json"
    if proof.is_symlink() or not proof.is_file() or not 0 < proof.stat().st_size <= 2_000_000:
        raise ValueError("missing gateway evidence")
    state = json.loads(proof.read_text("utf-8"))
    if not isinstance(state, dict):
        raise ValueError("invalid gateway observations")
    return state


def _reviewer(
    root: Path, port: int, model: str, seed: int, stage: int, workers: list[str]
) -> dict[str, Any]:
    import httpx

    from runtime.evals._computer_client import client_profile
    from runtime.evals._computer_win32_workflow import run_native_task
    from runtime.execution.suckers.computer_window_controls import window_commands
    from runtime.sensing.model_router.openai_router import OpenAIModelRouter

    task = _assignment(root, seed)
    if not task.table_dialogs or not (root / ".restart-review").is_file():
        raise ValueError("a reviewed table fixture is required")
    apps = (*task.buttons, _OTHER)
    windows = {
        name: _handle(root, name, int(worker)) for name, worker in zip(apps, workers, strict=True)
    }

    def inspect(hwnd: int, pid: int) -> tuple[str, list[dict[str, Any]]]:
        return window_commands((hwnd, pid), lambda: (hwnd, pid), tables=True)

    with (
        client_profile((root / ".socket").read_text("ascii")),
        httpx.Client(trust_env=False, timeout=45, follow_redirects=False) as client,
    ):
        router = OpenAIModelRouter(
            base_url=f"http://127.0.0.1:{port}/v1",
            default_model=model,
            api_key=os.environ.get("ECHO_TRIAL_LOCAL_KEY") or "local",
            timeout_seconds=45,
            client=client,
        )
        data = run_native_task(
            task,
            root,
            router,
            model,
            windows,
            inspect if (root / ".discover").is_file() else _observe,
            _invoke,
            _wait_ready,
            websocket=True,
            exit_review=stage,
            previous=_review_observations(root, stage - 1) if stage > 1 else None,
        )
        return {"reviewer": os.getpid(), "reviewer_parent": os.getppid(), **data}


def _driver(
    desktop: str, root: Path, port: int, model: str, seed: int, pause_after: int
) -> dict[str, Any]:
    import win32con
    import win32event
    import win32gui

    from runtime.evals._computer_client import client_profile
    from runtime.evals._computer_win32_import import TableEditor, is_editor
    from runtime.evals._computer_win32_workflow import run_native_task
    from runtime.execution.suckers.computer_window_controls import window_commands

    task = _assignment(root, seed)
    spec = task.buttons
    modal = (root / ".native-save").is_file()
    workers: dict[str, tuple[Any, int]] = {}
    try:
        from runtime.evals._computer_win32_routes import RoutePanel, challenge, run_menu

        menu = challenge(root, seed)
        apps = (*spec, _OTHER) if (root / ".socket").is_file() else tuple(spec)
        if menu is not None:
            apps = apps[:1]
        for app in apps:
            workers[app] = _start(desktop, [app, str(root), str(seed)])
        _wait_ready(lambda: all((root / (app + ".hwnd")).exists() for app in workers))
        windows = {}
        for app, (_, worker) in workers.items():
            window, pid = _handle(root, app, worker)
            if app == _OTHER:
                windows[app] = (window, pid)
                continue
            _, controls = _observe(window, pid)
            names = [e["name"] for e in controls if e["control_type"] == "Button"]
            expected = task.panel(app)
            if menu is not None:
                expected = RoutePanel(menu, root).buttons()
            if is_editor(task, app):
                editor = TableEditor(
                    task, app, root, format_buttons=(root / ".format-buttons").is_file()
                )
                expected = editor.buttons()
                if [e["name"] for e in controls if e["control_type"] == "Text"] != editor.labels():
                    raise RuntimeError("unexpected initial editor state")
            if sorted(names) != sorted(expected.values()):
                raise RuntimeError(
                    "unexpected accessible controls "
                    + app
                    + " "
                    + str([(e["control_type"], e["enabled"], e["offscreen"]) for e in controls])
                )
            windows[app] = (window, pid)
        if len({pid for _, pid in windows.values()}) != len(apps):
            raise RuntimeError("independent processes required")
        if not port:
            # A deterministic smoke check isolates platform failures from
            # planner quality and is never counted as a model result.
            import hashlib
            from functools import partial

            from runtime.execution.suckers.computer_window_frame import WindowFrame

            # The three real windows overlap at identical screen coordinates.
            # A screenshot of the desktop would give three identical images.
            frames: set[bytes] = set()
            for title, identity in windows.items():
                target = WindowFrame.locate(identity, title)
                image = root / f"{title}.png"
                target.save(image, partial(_handle, root, title, workers[title][1]), lambda: False)
                frames.add(hashlib.sha256(image.read_bytes()).digest())
            if len(frames) != len(windows):
                raise RuntimeError("window draw did not distinguish the three clients")
            imports = 0
            for name in task.expected:
                label = task.command_for(name)
                app = next(app for app in spec if label in spec[app])
                slot = spec[app].index(label)
                if is_editor(task, app):
                    from runtime.evals._computer_win32_import import smoke_editor

                    imports += smoke_editor(task, app, root, windows[app], name)
                    continue
                if modal:
                    from runtime.execution.suckers.computer_save_dialog import (
                        Export,
                        complete_save_as,
                    )

                    owner = windows[app]
                    _invoke(*owner, slot, task.launcher(name))
                    foreground = partial(active_popup, owner)
                    _wait_ready(lambda owner=owner: active_popup(owner) != owner)
                    time.sleep(0.25)
                    if not complete_save_as(
                        Export(owner, app, root, name),
                        foreground(),
                        foreground,
                        lambda: True,
                        _wait,
                    ):
                        raise RuntimeError("native dialog did not confirm")
                    ack = root / f"{app}-{slot}.ack"
                    _wait_ready(ack.is_file)
                    if ack.read_text("utf-8") != name:
                        raise RuntimeError("unexpected save destination")
                    continue
                if task.staged:
                    _invoke(*windows[app], slot, task.launcher(name))
                    ack = root / f"{app}-{slot}.ack"
                    _wait_ready(ack.is_file)
                    if ack.read_text("utf-8") != "opened:" + name or (root / name).exists():
                        raise RuntimeError("invalid opening receipt")
                    _, changed = _observe(*windows[app])
                    panel = task.panel(app, name)
                    live = {
                        int(c["automation_id"]) - 100: c["name"]
                        for c in changed
                        if c["control_type"] == "Button"
                    }
                    if panel != live:
                        raise RuntimeError("stale confirmation controls")
                    slot = next(i for i, text in panel.items() if text == label)
                _invoke(*windows[app], slot, label)
                _wait_ready((root / f"{app}-{slot}.ack").is_file)
            matches = sum((root / n).read_bytes() == v for n, v in task.expected.items())
            return {
                "isolated": True,
                "windows": len(windows),
                "client_images": len(frames),
                "files_verified": matches,
                **({"native_dialogs": matches} if modal else {}),
                **({"native_imports": imports} if task.table_dialogs else {}),
                "model_calls": 0,
                "passed": matches == len(task.expected),
            }
        prior = None
        if (root / ".restart-review").is_file():
            points = task.review_points
            if not points:
                raise ValueError("missing requested review")
            for stage, point in enumerate(points, 1):
                prior = _review_process(desktop, root, port, model, seed, workers, stage)
                # A rejected turn is an observed failure, not a checkpoint.
                # Keep its existing redacted model audit, and never use the
                # partial result as input for another gateway.
                if prior.get("passed") is False:
                    return {**prior, "failed_review": stage, "requested_files": point}
                if prior.get("stage") != stage or prior["stop"].get("verified_files") != point:
                    raise ValueError("gateway exited at a different review point")
        import httpx

        from runtime.sensing.model_router.openai_router import OpenAIModelRouter

        socket = root / ".socket"
        with (
            client_profile(socket.read_text("ascii") if socket.is_file() else "legacy"),
            httpx.Client(trust_env=False, timeout=45, follow_redirects=False) as client,
        ):
            router = OpenAIModelRouter(
                base_url=f"http://127.0.0.1:{port}/v1",
                default_model=model,
                api_key=os.environ.get("ECHO_TRIAL_LOCAL_KEY") or "local",
                timeout_seconds=45,
                client=client,
            )

            def inspect(hwnd: int, process_id: int) -> tuple[str, list[dict[str, Any]]]:
                # This desktop uses routed focus. Read the very same bounded
                # HWND tree as the installed application, including late buttons.
                identity = hwnd, process_id
                return window_commands(identity, lambda: identity, tables=task.table_dialogs)

            if menu is not None:
                return run_menu(root, apps[0], windows[apps[0]], menu, router, model)
            return run_native_task(
                task,
                root,
                router,
                model,
                windows,
                inspect if (root / ".discover").is_file() else _observe,
                _invoke,
                _wait_ready,
                pause_after=pause_after,
                websocket=socket.is_file(),
                vision=(root / ".vision").is_file(),
                previous=prior,
            )
    finally:
        for app, (process, pid) in workers.items():
            try:
                if (
                    win32event.WaitForSingleObject(process, 0) != 0
                    and (root / (app + ".hwnd")).exists()
                ):
                    window, _ = _handle(root, app, pid)
                    win32gui.PostMessage(window, win32con.WM_CLOSE, 0, 0)
                    win32event.WaitForSingleObject(process, 1000)
            finally:
                process.Close()


def _main() -> None:
    desktop, role, directory, *args = sys.argv[1:]
    root = Path(directory).resolve()
    if (
        not root.name.startswith("echo-ui-lab-")
        or root.parent != Path(tempfile.gettempdir()).resolve()
        or (root / ".fixture").read_text(encoding="ascii") != desktop
    ):
        raise ValueError("fresh native fixture required")
    workers: set[str] = set()
    try:
        _verify_desktop(desktop)
        sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
        if role == "reviewer":
            result = _reviewer(root, int(args[0]), args[1], int(args[2]), int(args[3]), args[4:])
        elif role != "driver":
            workers = set(_assignment(root, int(args[0])).buttons)
            if (root / ".socket").is_file():
                workers.add(_OTHER)
            if role not in workers:
                raise ValueError("unknown role")
            _target(root, role, int(args[0]))
            return
        else:
            result = _driver(desktop, root, int(args[0]), args[1], int(args[2]), int(args[3]))
    except Exception as exc:
        import traceback

        result = {
            "passed": False,
            "failure": type(exc).__name__,
            "message": str(exc)[:280],
            "line": traceback.extract_tb(exc.__traceback__)[-1].lineno,
        }
    if role in {"driver", "reviewer"} or role in workers:
        name = (
            "result"
            if role == "driver"
            else f"reviewer-{int(args[3])}"
            if role == "reviewer"
            else role
        )
        with (root / (name + ".json")).open("x", encoding="utf8") as out:
            json.dump(result, out, ensure_ascii=False)


if __name__ == "__main__":
    _main()
