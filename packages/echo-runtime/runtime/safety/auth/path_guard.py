from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path

_SENSITIVE_HOME_SUFFIXES = (
    ".ssh",
    ".aws",
    ".gcp",
    ".kube",
    ".docker",
    ".gnupg",
    ".config/gh",  # GitHub CLI
    ".netrc",
    ".pgpass",
)

_SENSITIVE_ABS_PREFIXES_UNIX = (
    "/etc/passwd",
    "/etc/shadow",
    "/etc/sudoers",
    "/root",
    "/proc/self/environ",
    "/sys/class/",
    "/var/log/auth",
)

_DOS_DEVICE_NAMES = frozenset(
    {
        "con",
        "prn",
        "aux",
        "nul",
        "com1",
        "com2",
        "com3",
        "com4",
        "com5",
        "com6",
        "com7",
        "com8",
        "com9",
        "lpt1",
        "lpt2",
        "lpt3",
        "lpt4",
        "lpt5",
        "lpt6",
        "lpt7",
        "lpt8",
        "lpt9",
    }
)


@dataclass(frozen=True)
class PathVerdict:
    allow: bool
    path: str
    resolved: str | None = None
    reason: str = ""


def normalize_scoped_relative_path(path: str | Path, scope_root: str | Path) -> Path:
    """Strip an accidentally repeated multi-part scope prefix.

    Tool results often expose paths relative to a workspace root (for example
    ``output/final/report.jsonl``) while the next tool is already rooted at
    ``.../output/final``. Joining them literally creates
    ``output/final/output/final``. Treat a repeated suffix of two or more path
    components as the same root, never as a nested directory.
    """
    candidate = Path(path)
    if candidate.is_absolute():
        return candidate
    root = Path(scope_root).expanduser().resolve(strict=False)
    parts = candidate.parts
    max_prefix = min(4, len(parts), len(root.parts))
    for size in range(max_prefix, 1, -1):
        if tuple(parts[:size]) != tuple(root.parts[-size:]):
            continue
        remainder = parts[size:]
        return Path(*remainder) if remainder else Path(".")
    return candidate


def normalize_windows_path_str(raw: str) -> str:
    """Strip Windows Win32 extended/device prefixes while preserving UNC servers."""
    if sys.platform != "win32" and os.name != "nt":
        return raw
    text = raw
    upper = text.upper()
    if upper.startswith(("\\\\?\\UNC\\", "//?/UNC/", "\\??\\UNC\\")):
        return "\\\\" + text[8:]
    if upper.startswith(("\\\\?\\", "//?/", "\\??\\")):
        return text[4:]
    return text


def windows_ntfs_ads_violation(raw: str) -> str | None:
    """Detect NTFS Alternate Data Streams (e.g. ``.env::$DATA``, ``foo:bar``)."""
    if sys.platform != "win32" and os.name != "nt":
        return None
    text = normalize_windows_path_str(raw)
    slash_norm = text.replace("\\", "/")
    if len(slash_norm) >= 2 and slash_norm[1] == ":" and slash_norm[0].isalpha():
        remainder = slash_norm[2:]
    elif slash_norm.startswith("//"):
        parts = [p for p in slash_norm.lstrip("/").split("/", 2)]
        remainder = parts[2] if len(parts) > 2 else ""
    else:
        remainder = slash_norm
    for segment in remainder.split("/"):
        if ":" in segment:
            return "ntfs_alternate_data_stream"
    return None


def strip_windows_trailing_ambiguity(path_str: str) -> str:
    """Normalize Win32 trailing dots/spaces on segments (e.g. ``.env.`` -> ``.env``)."""
    if sys.platform != "win32" and os.name != "nt":
        return path_str
    parts = path_str.replace("\\", "/").split("/")
    cleaned = [
        part
        if part in ("", ".", "..") or (len(part) == 2 and part[1] == ":")
        else part.rstrip(". ")
        for part in parts
    ]
    sep = "\\" if "\\" in path_str and "/" not in path_str else os.sep
    if path_str.startswith("\\\\"):
        return "\\\\" + "\\".join(cleaned[2:])
    joined = sep.join(cleaned)
    if len(joined) == 2 and joined[1] == ":" and path_str[2:3] in ("\\", "/"):
        return joined + sep
    return joined


def resolve_canonical_path(raw: str | Path) -> Path:
    """Resolve ``raw`` and normalize Windows extended-length prefixes."""
    cleaned = normalize_windows_path_str(str(raw))
    resolved = Path(cleaned).resolve(strict=False)
    if sys.platform == "win32" or os.name == "nt":
        normalized = normalize_windows_path_str(str(resolved))
        if normalized != str(resolved):
            return Path(normalized)
    return resolved


def check_path(
    path: str | Path,
    *,
    sandbox_dir: str | Path | None = None,
    allow_sensitive: bool = False,
    must_exist: bool = False,
) -> PathVerdict:
    p_in = str(path)
    if not p_in:
        return PathVerdict(False, p_in, reason="empty_path")

    ads_reason = windows_ntfs_ads_violation(p_in)
    if ads_reason:
        return PathVerdict(False, p_in, reason=ads_reason)

    p_clean = normalize_windows_path_str(p_in)
    if (sys.platform == "win32" or os.name == "nt") and _has_dos_device(p_clean):
        return PathVerdict(False, p_in, reason="dos_device_name")

    try:
        if sandbox_dir is not None and not Path(p_clean).is_absolute():
            base = resolve_canonical_path(sandbox_dir)
            normalized = normalize_scoped_relative_path(p_clean, base)
            resolved = resolve_canonical_path(base / normalized)
        else:
            resolved = resolve_canonical_path(p_clean)
    except (OSError, RuntimeError) as e:
        return PathVerdict(False, p_in, reason=f"resolve_error: {e}")

    resolved_str = str(resolved)

    if sandbox_dir is not None:
        try:
            base = resolve_canonical_path(sandbox_dir)
            resolved.relative_to(base)
        except ValueError:
            # Oversized tool results live in a private session-scoped spill
            # directory outside the project. Permit only the exact artifact
            # capability created for this active session; every other external
            # path remains blocked by the workspace boundary.
            try:
                from runtime.execution.tool_engine.tool_output_spill import (
                    is_current_session_spill_path,
                )

                is_owned_spill = is_current_session_spill_path(resolved)
            except (ImportError, OSError, RuntimeError):
                is_owned_spill = False
            if not is_owned_spill:
                return PathVerdict(
                    False,
                    p_in,
                    resolved=resolved_str,
                    reason=(
                        f"escapes_sandbox: not under {base}. "
                        f"该路径不在当前任务获准的工作区内，无法访问。"
                        f"这是工作区授权边界，不代表执行沙箱已开启。"
                        f"可操作建议：1) 确认路径是否正确；"
                        f"2) 切换到 project workspace 模式以扩大工作区范围；"
                        f"3) 使用 CLI code 模式（python -m runtime.cli code --cwd <项目根目录>）运行任务。"
                    ),
                )

    if not allow_sensitive:
        reason = _check_sensitive(resolved, original=p_in)
        if reason:
            return PathVerdict(
                False,
                p_in,
                resolved=resolved_str,
                reason=reason,
            )

        # User-defined denylist (Marvis-style "不可读取文件夹"). Applies
        # even inside the sandbox — a sandbox says "this is the work
        # area" but the denylist says "but not these spots inside it
        # either". Includes shipped defaults, user-saved list, and any
        # per-turn additions pushed via ``push_turn_denylist`` (used by
        # the sub-agent bridge for ad-hoc restrictions like "researcher,
        # don't touch .env this turn").
        #
        # Only enforced when ``allow_sensitive`` is False; the explicit
        # opt-in flag is the single override point so admin/audit
        # callers can still reach denied paths intentionally.
        try:
            from runtime.safety.auth.path_denylist import is_blocked

            blocked, prefix = is_blocked(resolved)
            if blocked:
                return PathVerdict(
                    False,
                    p_in,
                    resolved=resolved_str,
                    reason=f"denylist_blocked: {prefix}",
                )
        except ImportError:  # noqa: BLE001 — denylist is optional, skip if missing
            pass

    # 5. must_exist
    if must_exist and not resolved.exists():
        return PathVerdict(
            False,
            p_in,
            resolved=resolved_str,
            reason="not_found",
        )

    return PathVerdict(True, p_in, resolved=resolved_str)


def is_safe_path(
    path: str | Path,
    *,
    sandbox_dir: str | Path | None = None,
    allow_sensitive: bool = False,
) -> bool:
    return check_path(
        path,
        sandbox_dir=sandbox_dir,
        allow_sensitive=allow_sensitive,
    ).allow


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


def _has_dos_device(path_str: str) -> bool:
    normalized = path_str.replace("\\", "/").lower()
    for part in normalized.split("/"):
        if not part:
            continue
        stem = part.split(".")[0]  # con.txt → con
        if stem in _DOS_DEVICE_NAMES:
            return True
    return False


def _abs_match_candidates(resolved_norm: str, original: str) -> list[str]:
    """Normalized path variants to match against absolute-prefix denylists.

    Denylist prefixes are written against canonical Unix locations
    (``/etc/...``), but on macOS ``/etc``, ``/var`` and ``/tmp`` are
    symlinks into ``/private``, so the resolved path no longer carries
    the ``/etc`` prefix. Match both sides: the realpath (with and
    without a leading ``/private``) and the pre-resolution input.
    Extra candidates can only add denials, never relax them.
    """
    candidates = [resolved_norm]
    if resolved_norm.startswith("/private/"):
        candidates.append(resolved_norm[len("/private") :])
    if original:
        in_norm = os.path.normpath(original).replace("\\", "/").lower()
        if in_norm.startswith("/"):
            candidates.append(in_norm)
    return candidates


def _check_sensitive(resolved: Path, original: str = "") -> str:
    rs = str(resolved)
    rs_norm = rs.replace("\\", "/").lower()

    for cand in _abs_match_candidates(rs_norm, original):
        for pref in _SENSITIVE_ABS_PREFIXES_UNIX:
            if cand.startswith(pref.lower()):
                return f"sensitive_abs_path: {pref}"

    try:
        home = resolve_canonical_path(os.path.expanduser("~"))
    except (OSError, RuntimeError):
        home = None

    if home is not None:
        canonical_resolved = Path(strip_windows_trailing_ambiguity(str(resolved)))
        try:
            rel = canonical_resolved.relative_to(home)
        except ValueError:
            rel = None
        if rel is not None:
            rel_str = str(rel).replace("\\", "/").lower()
            for suf in _SENSITIVE_HOME_SUFFIXES:
                if rel_str == suf.lower() or rel_str.startswith(suf.lower() + "/"):
                    return f"sensitive_home_path: ~/{suf}"

    return ""
