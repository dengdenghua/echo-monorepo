"""Native Windows Restricted-Token + Low-Integrity wrapper process.

Applies kernel-enforced Mandatory Integrity Control (Low Integrity Level
``S-1-16-4096``), strips elevated privileges via ``CreateRestrictedToken``,
attaches the suspended child to a :class:`WindowsJob` (process tree + UI
isolation + memory/process caps), and waits for completion.

Run as::

    python -m runtime.safety.sandboxing._win_restricted_wrapper -- <cmd...>

Reads JSON parameters from ``ECHO_WIN_RESTRICTED_SPEC`` (then deletes the
variable from the child environment).
"""

from __future__ import annotations

import ctypes
import json
import os
import shutil
import subprocess
import sys
from ctypes import wintypes
from dataclasses import dataclass
from typing import Any

from runtime.platform.process.win_job import CREATE_SUSPENDED, JobLimits, WindowsJob

SPEC_ENV = "ECHO_WIN_RESTRICTED_SPEC"

_DISABLE_MAX_PRIVILEGE = 0x1
_SE_GROUP_INTEGRITY = 0x00000020
_TOKEN_INTEGRITY_LEVEL = 25
_TOKEN_RIGHTS = 0x0001 | 0x0002 | 0x0008 | 0x0080 | 0x0100
_LOW_INTEGRITY_SID = "S-1-16-4096"
_LOW_LABEL_SDDL = "S:(ML;OICI;NW;;;LW)"

_SE_FILE_OBJECT = 1
_LABEL_SECURITY_INFORMATION = 0x00000010
_SDDL_REVISION_1 = 1

_STARTF_USESTDHANDLES = 0x00000100
_CREATE_NO_WINDOW = 0x08000000
_HANDLE_FLAG_INHERIT = 0x00000001
_STD_INPUT_HANDLE = -10
_STD_OUTPUT_HANDLE = -11
_STD_ERROR_HANDLE = -12
_INFINITE = 0xFFFFFFFF


@dataclass(frozen=True)
class RestrictedSpec:
    """Serialization contract between ``WindowsRestrictedBackend`` and wrapper."""

    write_paths: tuple[str, ...]
    cwd: str
    mode: str = "workspace-write"
    max_memory_bytes: int | None = None
    active_processes: int = 64
    restrict_ui: bool = True


def encode_spec(spec: RestrictedSpec) -> str:
    """Encode ``RestrictedSpec`` as compact JSON for ``ECHO_WIN_RESTRICTED_SPEC``."""
    return json.dumps(
        {
            "write_paths": list(spec.write_paths),
            "cwd": spec.cwd,
            "mode": spec.mode,
            "max_memory_bytes": spec.max_memory_bytes,
            "active_processes": spec.active_processes,
            "restrict_ui": spec.restrict_ui,
        }
    )


def decode_spec(raw: str) -> RestrictedSpec:
    """Decode JSON from ``ECHO_WIN_RESTRICTED_SPEC`` into ``RestrictedSpec``."""
    data = json.loads(raw)
    return RestrictedSpec(
        write_paths=tuple(str(p) for p in data.get("write_paths", ())),
        cwd=str(data.get("cwd") or os.getcwd()),
        mode=str(data.get("mode") or "workspace-write"),
        max_memory_bytes=data.get("max_memory_bytes"),
        active_processes=int(data.get("active_processes") or 64),
        restrict_ui=bool(data.get("restrict_ui", True)),
    )


class _SidAndAttributes(ctypes.Structure):
    _fields_ = [("Sid", ctypes.c_void_p), ("Attributes", wintypes.DWORD)]


class _TokenMandatoryLabel(ctypes.Structure):
    _fields_ = [("Label", _SidAndAttributes)]


class _StartupInfoW(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("dwX", wintypes.DWORD),
        ("dwY", wintypes.DWORD),
        ("dwXSize", wintypes.DWORD),
        ("dwYSize", wintypes.DWORD),
        ("dwXCountChars", wintypes.DWORD),
        ("dwYCountChars", wintypes.DWORD),
        ("dwFillAttribute", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.c_void_p),
        ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE),
        ("hStdError", wintypes.HANDLE),
    ]


class _ProcessInformation(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


def _win_apis() -> tuple[Any, Any]:
    adv = ctypes.WinDLL("advapi32", use_last_error=True)
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    k32.GetCurrentProcess.restype = wintypes.HANDLE
    k32.GetStdHandle.argtypes = [wintypes.DWORD]
    k32.GetStdHandle.restype = wintypes.HANDLE
    k32.SetHandleInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD]
    k32.SetHandleInformation.restype = wintypes.BOOL
    k32.ResumeThread.argtypes = [wintypes.HANDLE]
    k32.ResumeThread.restype = wintypes.DWORD
    k32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    k32.WaitForSingleObject.restype = wintypes.DWORD
    k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    k32.GetExitCodeProcess.restype = wintypes.BOOL
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    k32.CloseHandle.restype = wintypes.BOOL
    k32.LocalFree.argtypes = [ctypes.c_void_p]

    adv.OpenProcessToken.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    adv.OpenProcessToken.restype = wintypes.BOOL
    adv.CreateRestrictedToken.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    adv.CreateRestrictedToken.restype = wintypes.BOOL
    adv.ConvertStringSidToSidW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_void_p)]
    adv.ConvertStringSidToSidW.restype = wintypes.BOOL
    adv.SetTokenInformation.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    adv.SetTokenInformation.restype = wintypes.BOOL
    adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(wintypes.DWORD),
    ]
    adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL
    adv.GetSecurityDescriptorSacl.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.BOOL),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(wintypes.BOOL),
    ]
    adv.GetSecurityDescriptorSacl.restype = wintypes.BOOL
    adv.SetNamedSecurityInfoW.argtypes = [
        wintypes.LPWSTR,
        ctypes.c_int,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
    ]
    adv.SetNamedSecurityInfoW.restype = wintypes.DWORD
    adv.CreateProcessAsUserW.argtypes = [
        wintypes.HANDLE,
        wintypes.LPCWSTR,
        wintypes.LPWSTR,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.BOOL,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.LPCWSTR,
        ctypes.POINTER(_StartupInfoW),
        ctypes.POINTER(_ProcessInformation),
    ]
    adv.CreateProcessAsUserW.restype = wintypes.BOOL
    return adv, k32


def win_restricted_primitives_ready() -> bool:
    """Return True on win32 when advapi32 restricted-token APIs load."""
    if sys.platform != "win32":
        return False
    try:
        adv, _k32 = _win_apis()
        return all(
            hasattr(adv, symbol)
            for symbol in (
                "OpenProcessToken",
                "CreateRestrictedToken",
                "SetTokenInformation",
                "CreateProcessAsUserW",
            )
        )
    except OSError:
        return False


def _apply_low_integrity_label(path: str, adv: Any, k32: Any) -> None:
    """Mark ``path`` (and inherited children) writable by Low-IL tokens."""
    if not os.path.exists(path):
        return
    sd = ctypes.c_void_p()
    sd_size = wintypes.DWORD()
    if adv.ConvertStringSecurityDescriptorToSecurityDescriptorW(
        _LOW_LABEL_SDDL, _SDDL_REVISION_1, ctypes.byref(sd), ctypes.byref(sd_size)
    ):
        try:
            present = wintypes.BOOL()
            defaulted = wintypes.BOOL()
            sacl = ctypes.c_void_p()
            if (
                adv.GetSecurityDescriptorSacl(
                    sd, ctypes.byref(present), ctypes.byref(sacl), ctypes.byref(defaulted)
                )
                and present.value
            ):
                err = adv.SetNamedSecurityInfoW(
                    path, _SE_FILE_OBJECT, _LABEL_SECURITY_INFORMATION, None, None, None, sacl
                )
                if err == 0:
                    return
        finally:
            k32.LocalFree(sd)
    icacls = shutil.which("icacls")
    if icacls:
        subprocess.run(  # noqa: S603
            [icacls, path, "/setintegritylevel", "(OI)(CI)Low"],
            capture_output=True,
            check=False,
        )


def _create_low_integrity_token(adv: Any, k32: Any) -> wintypes.HANDLE:
    tok = wintypes.HANDLE()
    if not adv.OpenProcessToken(k32.GetCurrentProcess(), _TOKEN_RIGHTS, ctypes.byref(tok)):
        raise OSError(ctypes.get_last_error(), "OpenProcessToken")
    rtok = wintypes.HANDLE()
    low_sid = ctypes.c_void_p()
    try:
        if not adv.CreateRestrictedToken(
            tok, _DISABLE_MAX_PRIVILEGE, 0, None, 0, None, 0, None, ctypes.byref(rtok)
        ):
            raise OSError(ctypes.get_last_error(), "CreateRestrictedToken")
        if not adv.ConvertStringSidToSidW(_LOW_INTEGRITY_SID, ctypes.byref(low_sid)):
            raise OSError(ctypes.get_last_error(), "ConvertStringSidToSidW")
        tml = _TokenMandatoryLabel(_SidAndAttributes(low_sid, _SE_GROUP_INTEGRITY))
        if not adv.SetTokenInformation(
            rtok, _TOKEN_INTEGRITY_LEVEL, ctypes.byref(tml), ctypes.sizeof(tml)
        ):
            raise OSError(ctypes.get_last_error(), "SetTokenInformation(LowIL)")
        return rtok
    except Exception:
        if rtok.value:
            k32.CloseHandle(rtok)
        raise
    finally:
        if low_sid.value:
            k32.LocalFree(low_sid)
        k32.CloseHandle(tok)


def _prepare_startup_info(k32: Any) -> _StartupInfoW:
    si = _StartupInfoW()
    si.cb = ctypes.sizeof(si)
    # Empty desktop avoids access-denied desktop initialization errors (0xC0000142) under Low IL.
    si.lpDesktop = ""
    si.dwFlags = _STARTF_USESTDHANDLES
    invalid = ctypes.c_void_p(-1).value
    for attr, std_id in (
        ("hStdInput", _STD_INPUT_HANDLE),
        ("hStdOutput", _STD_OUTPUT_HANDLE),
        ("hStdError", _STD_ERROR_HANDLE),
    ):
        handle = k32.GetStdHandle(std_id)
        if handle and handle != invalid:
            k32.SetHandleInformation(handle, _HANDLE_FLAG_INHERIT, _HANDLE_FLAG_INHERIT)
            setattr(si, attr, handle)
    return si


def run_restricted_child(cmd: list[str], spec: RestrictedSpec) -> int:
    """Spawn ``cmd`` inside a Low-IL restricted token + Job Object and return its exit code."""
    if not cmd:
        raise ValueError("empty command")
    adv, k32 = _win_apis()
    for path in spec.write_paths:
        _apply_low_integrity_label(path, adv, k32)

    rtok = _create_low_integrity_token(adv, k32)
    job = WindowsJob(
        JobLimits(
            kill_on_close=True,
            job_memory_bytes=spec.max_memory_bytes,
            active_processes=spec.active_processes,
            restrict_ui=spec.restrict_ui,
        )
    )
    pi = _ProcessInformation()
    si = _prepare_startup_info(k32)
    cflags = _CREATE_NO_WINDOW | CREATE_SUSPENDED
    cmdline = subprocess.list2cmdline(cmd)
    try:
        ok = adv.CreateProcessAsUserW(
            rtok,
            None,
            cmdline,
            None,
            None,
            True,
            cflags,
            None,
            spec.cwd,
            ctypes.byref(si),
            ctypes.byref(pi),
        )
        if not ok:
            raise OSError(ctypes.get_last_error(), f"CreateProcessAsUserW({cmd[0]})")
        try:
            if not job.assign_process(int(pi.dwProcessId)):
                job.close()
            if k32.ResumeThread(pi.hThread) == 0xFFFFFFFF:
                raise OSError(ctypes.get_last_error(), "ResumeThread")
            k32.WaitForSingleObject(pi.hProcess, _INFINITE)
            ec = wintypes.DWORD()
            k32.GetExitCodeProcess(pi.hProcess, ctypes.byref(ec))
            return int(ec.value)
        finally:
            k32.CloseHandle(pi.hThread)
            k32.CloseHandle(pi.hProcess)
    finally:
        job.close()
        k32.CloseHandle(rtok)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    cmd = args[args.index("--") + 1 :] if "--" in args else args
    raw_spec = os.environ.pop(SPEC_ENV, "")
    if not raw_spec:
        print(f"missing {SPEC_ENV}", file=sys.stderr)
        return 125
    spec = decode_spec(raw_spec)
    return run_restricted_child(cmd, spec)


if __name__ == "__main__":
    raise SystemExit(main())
