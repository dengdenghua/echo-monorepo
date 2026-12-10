"""WSL2 Linux hard sandbox backend (bwrap / Landlock inside WSL2)."""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING

from runtime.safety.sandboxing._landlock_wrapper import LANDLOCK_WRAPPER
from runtime.safety.sandboxing.sandbox_backends import SandboxViolation

if TYPE_CHECKING:
    from runtime.safety.sandboxing.sandbox import SandboxEnforcement, SandboxPolicy

_DISABLE_ENV = "ECHO_WSL2_SANDBOX"
_DISABLED_VALUES = frozenset({"0", "false", "off", "no"})
_DRIVE_RE = re.compile(r"^([A-Za-z]):[\\/](.*)$")


def windows_path_to_wsl(path: Path | str) -> str:
    """Convert a Windows drive path ``E:\\foo\\bar`` to ``/mnt/e/foo/bar``."""
    raw = str(path)
    match = _DRIVE_RE.match(raw)
    if not match:
        return raw.replace("\\", "/")
    drive = match.group(1).lower()
    tail = match.group(2).replace("\\", "/").lstrip("/")
    return f"/mnt/{drive}/{tail}" if tail else f"/mnt/{drive}"


_WSL_RUNNER = r"""
import json, os, shutil, sys
spec = json.loads(os.environ.pop("ECHO_WSL2_SPEC"))
cmd = spec["cmd"]
write_paths = spec["write_paths"]
allow_net = bool(spec.get("allow_network", False))
bwrap = shutil.which("bwrap")
if bwrap:
    args = [bwrap, "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--die-with-parent"]
    if not allow_net:
        args.append("--unshare-net")
    for wp in write_paths:
        if os.path.exists(wp):
            args.extend(["--bind", wp, wp])
    args.extend(["--", *cmd])
    os.execv(bwrap, args)
os.environ["ECHO_LANDLOCK_SPEC"] = json.dumps({"write_paths": write_paths})
exec(compile(spec["landlock_wrapper"], "<landlock>", "exec"), {"__name__": "__main__", "sys": type("S", (), {"argv": ["wrapper", "--", *cmd]})()})
"""


@dataclass(frozen=True)
class Wsl2SandboxBackend:
    """Execute commands confined inside WSL2 using bwrap or Linux Landlock."""

    distro: str | None = None

    def enforcement(self, policy: SandboxPolicy) -> SandboxEnforcement:
        return "full"

    @staticmethod
    def available() -> bool:
        if sys.platform != "win32":
            return False
        if os.environ.get(_DISABLE_ENV, "").strip().lower() in _DISABLED_VALUES:
            return False
        return shutil.which("wsl.exe") is not None

    def _effective_distro(self) -> str | None:
        raw = self.distro or os.environ.get("ECHO_WSL2_DISTRO") or ""
        clean = raw.strip()
        return clean or None

    def transform(
        self,
        argv: list[str],
        env: dict[str, str],
        cwd: Path,
        policy: SandboxPolicy,
    ) -> tuple[list[str], dict[str, str], Path]:
        workspace = policy.workspace.expanduser().resolve(strict=False)
        run_cwd = cwd.expanduser().resolve(strict=False)
        try:
            run_cwd.relative_to(workspace)
        except ValueError as exc:
            raise SandboxViolation(f"cwd {run_cwd} escapes workspace {workspace}") from exc

        wsl_exe = shutil.which("wsl.exe") or "wsl.exe"
        wsl_workspace = windows_path_to_wsl(workspace)
        wsl_cwd = str(PurePosixPath(windows_path_to_wsl(run_cwd)))
        write_paths = [
            windows_path_to_wsl(p.resolve(strict=False)) for p in policy.additional_write_roots
        ]
        if policy.mode != "read-only":
            write_paths.append(wsl_workspace)

        spec_payload = json.dumps(
            {
                "cmd": argv,
                "write_paths": write_paths,
                "allow_network": policy.allow_network,
                "landlock_wrapper": LANDLOCK_WRAPPER,
            }
        )
        wrapped_env = dict(env)
        wrapped_env["ECHO_WSL2_SPEC"] = spec_payload
        existing_wslenv = wrapped_env.get("WSLENV", "")
        if "ECHO_WSL2_SPEC/u" not in existing_wslenv:
            wrapped_env["WSLENV"] = (
                f"{existing_wslenv}:ECHO_WSL2_SPEC/u" if existing_wslenv else "ECHO_WSL2_SPEC/u"
            )

        out_cmd: list[str] = [wsl_exe]
        distro = self._effective_distro()
        if distro:
            out_cmd.extend(["-d", distro])
        out_cmd.extend(["--cd", wsl_cwd, "--", "python3", "-c", _WSL_RUNNER])
        return out_cmd, wrapped_env, run_cwd


__all__ = ["Wsl2SandboxBackend", "windows_path_to_wsl"]
