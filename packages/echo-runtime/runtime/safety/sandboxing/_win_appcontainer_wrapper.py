"""Native Windows AppContainer full-isolation wrapper process.

Runs child processes inside a zero-capability (or explicit network-capable)
Windows AppContainer security boundary, enforcing kernel-level isolation for:

  * **Filesystem writes**: allowed only on workspace & explicit write roots
  * **Filesystem reads**: host user profile / outside files denied by kernel
  * **Network sockets**: blocked (``WSAEACCES 10013``) when ``allow_network=False``
  * **Process tree / UI / Memory**: bounded via :class:`WindowsJob`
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
from pathlib import Path
from typing import Any

from runtime.platform.process.win_job import CREATE_SUSPENDED, JobLimits, WindowsJob

SPEC_ENV = "ECHO_WIN_APPCONTAINER_SPEC"
_PROFILE_NAME = "Echo.Sandbox.AppContainer.v1"

_PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x00020009
_EXTENDED_STARTUPINFO_PRESENT = 0x00080000
_CREATE_NO_WINDOW = 0x08000000
_STARTF_USESTDHANDLES = 0x00000100
_HANDLE_FLAG_INHERIT = 0x00000001
_SE_GROUP_ENABLED = 0x00000004
_STD_INPUT_HANDLE = -10
_STD_OUTPUT_HANDLE = -11
_STD_ERROR_HANDLE = -12
_INFINITE = 0xFFFFFFFF

_CAPABILITY_NETWORK_SIDS = ("S-1-15-3-1", "S-1-15-3-3")


@dataclass(frozen=True)
class AppContainerSpec:
    """Serialization contract between ``WindowsAppContainerBackend`` and wrapper."""

    workspace: str
    write_paths: tuple[str, ...]
    read_paths: tuple[str, ...]
    cwd: str
    mode: str = "workspace-write"
    allow_network: bool = False
    max_memory_bytes: int | None = None
    active_processes: int = 64
    restrict_ui: bool = True


def encode_spec(spec: AppContainerSpec) -> str:
    """Serialize ``AppContainerSpec`` to JSON for ``ECHO_WIN_APPCONTAINER_SPEC``."""
    return json.dumps(
        {
            "workspace": spec.workspace,
            "write_paths": list(spec.write_paths),
            "read_paths": list(spec.read_paths),
            "cwd": spec.cwd,
            "mode": spec.mode,
            "allow_network": spec.allow_network,
            "max_memory_bytes": spec.max_memory_bytes,
            "active_processes": spec.active_processes,
            "restrict_ui": spec.restrict_ui,
        }
    )


def decode_spec(raw: str) -> AppContainerSpec:
    """Deserialize JSON spec from ``ECHO_WIN_APPCONTAINER_SPEC``."""
    data = json.loads(raw)
    return AppContainerSpec(
        workspace=str(data["workspace"]),
        write_paths=tuple(str(p) for p in data.get("write_paths", ())),
        read_paths=tuple(str(p) for p in data.get("read_paths", ())),
        cwd=str(data.get("cwd") or data["workspace"]),
        mode=str(data.get("mode") or "workspace-write"),
        allow_network=bool(data.get("allow_network", False)),
        max_memory_bytes=data.get("max_memory_bytes"),
        active_processes=int(data.get("active_processes") or 64),
        restrict_ui=bool(data.get("restrict_ui", True)),
    )


class _SidAndAttributes(ctypes.Structure):
    _fields_ = [("Sid", ctypes.c_void_p), ("Attributes", wintypes.DWORD)]


class _SecurityCapabilities(ctypes.Structure):
    _fields_ = [
        ("AppContainerSid", ctypes.c_void_p),
        ("Capabilities", ctypes.c_void_p),
        ("CapabilityCount", wintypes.DWORD),
        ("Reserved", wintypes.DWORD),
    ]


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


class _StartupInfoExW(ctypes.Structure):
    _fields_ = [("StartupInfo", _StartupInfoW), ("lpAttributeList", ctypes.c_void_p)]


class _ProcessInformation(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


def _win_apis() -> tuple[Any, Any, Any]:
    userenv = ctypes.WinDLL("userenv", use_last_error=True)
    adv = ctypes.WinDLL("advapi32", use_last_error=True)
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    userenv.CreateAppContainerProfile.argtypes = [
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    userenv.CreateAppContainerProfile.restype = ctypes.c_long
    userenv.DeriveAppContainerSidFromAppContainerName.argtypes = [
        wintypes.LPCWSTR,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    userenv.DeriveAppContainerSidFromAppContainerName.restype = ctypes.c_long

    adv.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.LPWSTR)]
    adv.ConvertSidToStringSidW.restype = wintypes.BOOL
    adv.ConvertStringSidToSidW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_void_p)]
    adv.ConvertStringSidToSidW.restype = wintypes.BOOL
    adv.FreeSid.argtypes = [ctypes.c_void_p]

    k32.LocalFree.argtypes = [ctypes.c_void_p]
    k32.GetStdHandle.argtypes = [wintypes.DWORD]
    k32.GetStdHandle.restype = wintypes.HANDLE
    k32.SetHandleInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD]
    k32.SetHandleInformation.restype = wintypes.BOOL
    k32.InitializeProcThreadAttributeList.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_size_t),
    ]
    k32.InitializeProcThreadAttributeList.restype = wintypes.BOOL
    k32.UpdateProcThreadAttribute.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_size_t,
        ctypes.c_void_p,
        ctypes.c_size_t,
        ctypes.c_void_p,
        ctypes.c_void_p,
    ]
    k32.UpdateProcThreadAttribute.restype = wintypes.BOOL
    k32.DeleteProcThreadAttributeList.argtypes = [ctypes.c_void_p]
    k32.CreateProcessW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.LPWSTR,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.BOOL,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.LPCWSTR,
        ctypes.POINTER(_StartupInfoExW),
        ctypes.POINTER(_ProcessInformation),
    ]
    k32.CreateProcessW.restype = wintypes.BOOL
    k32.ResumeThread.argtypes = [wintypes.HANDLE]
    k32.ResumeThread.restype = wintypes.DWORD
    k32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    k32.WaitForSingleObject.restype = wintypes.DWORD
    k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    k32.GetExitCodeProcess.restype = wintypes.BOOL
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    k32.CloseHandle.restype = wintypes.BOOL
    return userenv, adv, k32


def win_appcontainer_primitives_ready() -> bool:
    """Return True on win32 when AppContainer userenv/kernel32 APIs load."""
    if sys.platform != "win32":
        return False
    try:
        userenv, _adv, k32 = _win_apis()
        return hasattr(userenv, "CreateAppContainerProfile") and hasattr(
            k32, "InitializeProcThreadAttributeList"
        )
    except OSError:
        return False


def _ensure_profile_sid(userenv: Any, adv: Any, k32: Any) -> tuple[ctypes.c_void_p, str]:
    sid = ctypes.c_void_p()
    hr = userenv.CreateAppContainerProfile(
        _PROFILE_NAME,
        "Echo Sandbox",
        "Echo Isolated Agent Sandbox",
        None,
        0,
        ctypes.byref(sid),
    )
    if hr != 0:
        hr2 = userenv.DeriveAppContainerSidFromAppContainerName(_PROFILE_NAME, ctypes.byref(sid))
        if hr2 != 0 or not sid.value:
            raise OSError(hr2, "DeriveAppContainerSidFromAppContainerName")
    sptr = wintypes.LPWSTR()
    if not adv.ConvertSidToStringSidW(sid, ctypes.byref(sptr)):
        adv.FreeSid(sid)
        raise OSError(ctypes.get_last_error(), "ConvertSidToStringSidW")
    try:
        return sid, str(sptr.value)
    finally:
        k32.LocalFree(sptr)


def _icacls_grant(icacls: str, path: str, sid_str: str, perm: str) -> None:
    if os.path.exists(path):
        subprocess.run(  # noqa: S603
            [icacls, path, "/grant", f"*{sid_str}:(OI)(CI){perm}"],
            capture_output=True,
            check=False,
        )


def _icacls_remove(icacls: str, path: str, sid_str: str) -> None:
    if os.path.exists(path):
        subprocess.run(  # noqa: S603
            [icacls, path, "/remove:g", f"*{sid_str}"],
            capture_output=True,
            check=False,
        )


def _cache_file() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    return base / "echo" / "sandbox" / "ac_rx_cache.json"


def _ensure_runtime_rx(icacls: str, sid_str: str, read_paths: tuple[str, ...]) -> None:
    cache_path = _cache_file()
    cached: dict[str, list[str]] = {}
    if cache_path.is_file():
        try:
            loaded = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                cached = loaded
        except (OSError, ValueError):
            cached = {}
    granted = set(cached.get(sid_str, ()))
    missing = [p for p in read_paths if p not in granted and os.path.exists(p)]
    if not missing:
        return
    for p in missing:
        _icacls_grant(icacls, p, sid_str, "RX")
        granted.add(p)
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cached[sid_str] = sorted(granted)
        cache_path.write_text(json.dumps(cached), encoding="utf-8")
    except OSError:  # noqa: BLE001 — AppContainer ACL grant cache persistence is best-effort
        pass


def _build_network_capabilities(
    allow_network: bool, adv: Any
) -> tuple[Any, int, list[ctypes.c_void_p]]:
    if not allow_network:
        return None, 0, []
    cap_sids: list[ctypes.c_void_p] = []
    arr = (_SidAndAttributes * len(_CAPABILITY_NETWORK_SIDS))()
    for idx, sddl in enumerate(_CAPABILITY_NETWORK_SIDS):
        csid = ctypes.c_void_p()
        if not adv.ConvertStringSidToSidW(sddl, ctypes.byref(csid)):
            raise OSError(ctypes.get_last_error(), f"ConvertStringSidToSidW({sddl})")
        cap_sids.append(csid)
        arr[idx] = _SidAndAttributes(csid, _SE_GROUP_ENABLED)
    return arr, len(_CAPABILITY_NETWORK_SIDS), cap_sids


def _prepare_startup_info(k32: Any, sec_caps: _SecurityCapabilities) -> tuple[_StartupInfoExW, Any]:
    size = ctypes.c_size_t(0)
    k32.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(size))
    attr_buf = ctypes.create_string_buffer(size.value)
    if not k32.InitializeProcThreadAttributeList(attr_buf, 1, 0, ctypes.byref(size)):
        raise OSError(ctypes.get_last_error(), "InitializeProcThreadAttributeList")
    if not k32.UpdateProcThreadAttribute(
        attr_buf,
        0,
        _PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
        ctypes.byref(sec_caps),
        ctypes.sizeof(sec_caps),
        None,
        None,
    ):
        k32.DeleteProcThreadAttributeList(attr_buf)
        raise OSError(ctypes.get_last_error(), "UpdateProcThreadAttribute")

    si = _StartupInfoExW()
    si.StartupInfo.cb = ctypes.sizeof(si)
    si.StartupInfo.lpDesktop = ""
    si.StartupInfo.dwFlags = _STARTF_USESTDHANDLES
    si.lpAttributeList = ctypes.addressof(attr_buf)
    invalid = ctypes.c_void_p(-1).value
    for attr, std_id in (
        ("hStdInput", _STD_INPUT_HANDLE),
        ("hStdOutput", _STD_OUTPUT_HANDLE),
        ("hStdError", _STD_ERROR_HANDLE),
    ):
        handle = k32.GetStdHandle(std_id)
        if handle and handle != invalid:
            k32.SetHandleInformation(handle, _HANDLE_FLAG_INHERIT, _HANDLE_FLAG_INHERIT)
            setattr(si.StartupInfo, attr, handle)
    return si, attr_buf


def run_appcontainer_child(cmd: list[str], spec: AppContainerSpec) -> int:
    """Spawn ``cmd`` inside Windows AppContainer + Job Object and return exit code."""
    if not cmd:
        raise ValueError("empty command")
    icacls = shutil.which("icacls")
    if not icacls:
        raise RuntimeError("icacls is required to scope AppContainer permissions")
    userenv, adv, k32 = _win_apis()
    sid, sid_str = _ensure_profile_sid(userenv, adv, k32)
    cap_sids: list[ctypes.c_void_p] = []
    temp_acls: list[str] = []
    try:
        _ensure_runtime_rx(icacls, sid_str, spec.read_paths)
        if spec.mode == "read-only":
            _icacls_grant(icacls, spec.workspace, sid_str, "RX")
            temp_acls.append(spec.workspace)
            for wp in spec.write_paths:
                if os.path.abspath(wp) != os.path.abspath(spec.workspace):
                    _icacls_grant(icacls, wp, sid_str, "F")
                    temp_acls.append(wp)
        else:
            for wp in spec.write_paths:
                _icacls_grant(icacls, wp, sid_str, "F")
                temp_acls.append(wp)

        caps_arr, cap_count, cap_sids = _build_network_capabilities(spec.allow_network, adv)
        sec_caps = _SecurityCapabilities(
            AppContainerSid=sid,
            Capabilities=ctypes.cast(caps_arr, ctypes.c_void_p) if caps_arr is not None else None,
            CapabilityCount=cap_count,
            Reserved=0,
        )
        si, attr_buf = _prepare_startup_info(k32, sec_caps)
        job = WindowsJob(
            JobLimits(
                kill_on_close=True,
                job_memory_bytes=spec.max_memory_bytes,
                active_processes=spec.active_processes,
                restrict_ui=spec.restrict_ui,
            )
        )
        pi = _ProcessInformation()
        cflags = _EXTENDED_STARTUPINFO_PRESENT | _CREATE_NO_WINDOW | CREATE_SUSPENDED
        try:
            ok = k32.CreateProcessW(
                None,
                subprocess.list2cmdline(cmd),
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
                raise OSError(ctypes.get_last_error(), f"CreateProcessW(AppContainer:{cmd[0]})")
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
            k32.DeleteProcThreadAttributeList(attr_buf)
    finally:
        for path in dict.fromkeys(temp_acls):
            _icacls_remove(icacls, path, sid_str)
        for csid in cap_sids:
            k32.LocalFree(csid)
        adv.FreeSid(sid)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    cmd = args[args.index("--") + 1 :] if "--" in args else args
    raw_spec = os.environ.pop(SPEC_ENV, "")
    if not raw_spec:
        print(f"missing {SPEC_ENV}", file=sys.stderr)
        return 125
    return run_appcontainer_child(cmd, decode_spec(raw_spec))


if __name__ == "__main__":
    raise SystemExit(main())
