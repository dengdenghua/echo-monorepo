"""Environment construction and TOML config rendering for the Codex sidecar."""

from __future__ import annotations

import json
import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import TYPE_CHECKING

from .executable_policy import skills_toml

if TYPE_CHECKING:
    from .security import CodexSidecarContext

APPROVAL_POLICY = "on-request"
PERMISSION_PROFILE = "echo-sidecar"
_PROTECTED_WORKSPACE_SUBPATHS = (".git", ".agents", ".codex")


def _toml_string(value: str) -> str:
    # JSON basic-string escapes are a compatible subset of TOML basic strings.
    return json.dumps(value, ensure_ascii=False)


def _build_launch_env(
    host_env: Mapping[str, str],
    *,
    allowlist: Sequence[str],
    codex_home: Path,
    app_home: Path,
    app_tmp: Path,
    sensitive_check,
) -> dict[str, str]:
    allowed = {name.upper() for name in allowlist}
    result: dict[str, str] = {}
    for raw_name, raw_value in host_env.items():
        name = str(raw_name)
        upper = name.upper()
        if upper not in allowed or sensitive_check(upper):
            continue
        result[upper] = str(raw_value)

    if not any(name.upper() == "PATH" for name in result):
        result["PATH"] = os.defpath

    result.update(
        {
            "CODEX_HOME": str(codex_home),
            "HOME": str(app_home),
            "USERPROFILE": str(app_home),
            "TMPDIR": str(app_tmp),
            "TMP": str(app_tmp),
            "TEMP": str(app_tmp),
            "XDG_CACHE_HOME": str(app_home / "cache"),
            "XDG_CONFIG_HOME": str(app_home / "config"),
            "XDG_DATA_HOME": str(app_home / "data"),
            "NO_PROXY": "127.0.0.1,localhost,::1",
            "no_proxy": "127.0.0.1,localhost,::1",
        }
    )
    if os.name == "nt":
        system_root = result.get("SYSTEMROOT") or result.get("WINDIR")
        if system_root:
            result["SYSTEMDRIVE"] = os.path.splitdrive(system_root)[0]
        local_data = app_home / "local-app-data"
        local_data.mkdir(parents=True, exist_ok=True)
        result["LOCALAPPDATA"] = str(local_data)
    return result


def _tool_environment(context: CodexSidecarContext) -> dict[str, str]:
    launch_env = context._launch_env
    path_value = next(
        (value for name, value in launch_env.items() if name.upper() == "PATH"), os.defpath
    )
    tool_env = {
        "PATH": path_value,
        "HOME": str(context.tool_home),
        "USERPROFILE": str(context.tool_home),
        **({"LOCALAPPDATA": str(context.tool_home)} if os.name == "nt" else {}),
        "TMPDIR": str(context.tool_tmp),
        "TMP": str(context.tool_tmp),
        "TEMP": str(context.tool_tmp),
        "XDG_CACHE_HOME": str(context.tool_home / ".cache"),
        "XDG_CONFIG_HOME": str(context.tool_home / ".config"),
        "XDG_DATA_HOME": str(context.tool_home / ".local" / "share"),
    }
    for name, value in launch_env.items():
        upper = name.upper()
        if upper in {
            "LANG",
            "LANGUAGE",
            "LC_ALL",
            "LC_CTYPE",
            "TZ",
            "TERM",
            "COLORTERM",
            "SYSTEMROOT",
            "SYSTEMDRIVE",
            "COMSPEC",
            "PATHEXT",
            "WINDIR",
        }:
            tool_env[name] = value
    return tool_env


def _render_codex_config(context: CodexSidecarContext) -> str:
    tool_env = _tool_environment(context)
    lines = [
        "# Managed by Echo. Do not merge ambient user/project configuration.",
        f"approval_policy = {_toml_string(APPROVAL_POLICY)}",
        f"approvals_reviewer = {_toml_string(context.approval_reviewer)}",
        f"default_permissions = {_toml_string(PERMISSION_PROFILE)}",
        "allow_login_shell = false",
        'web_search = "disabled"',
        "check_for_update_on_startup = false",
        'cli_auth_credentials_store = "file"',
        'file_opener = "none"',
        f"sqlite_home = {_toml_string(str(context.codex_home / 'sqlite'))}",
        "notify = []",
        "mcp_servers = {}",
        "plugins = {}",
        "marketplaces = {}",
        skills_toml(context.host_skills_isolated),
        "agents = { enabled = false }",
        "tool_suggest = { discoverables = [], disabled_tools = [] }",
        "",
        "[feedback]",
        "enabled = false",
        "",
        "[analytics]",
        "enabled = false",
        "",
        "[shell_environment_policy]",
        'inherit = "none"',
        "ignore_default_excludes = false",
        "experimental_use_profile = false",
        "",
        "[shell_environment_policy.set]",
    ]
    if context.provider_profile is not None:
        profile = context.provider_profile
        lines[1:1] = [
            f"model = {_toml_string(profile.model)}",
            f"model_provider = {_toml_string(profile.provider_id)}",
        ]
    for name, value in sorted(tool_env.items(), key=lambda item: item[0].upper()):
        lines.append(f"{_toml_string(name)} = {_toml_string(value)}")

    if context.provider_profile is not None:
        profile = context.provider_profile
        lines.extend(
            [
                "",
                f"[model_providers.{profile.provider_id}]",
                f"name = {_toml_string(profile.name)}",
                f"base_url = {_toml_string(profile.base_url)}",
                f"wire_api = {_toml_string(profile.wire_api)}",
                f"requires_openai_auth = {str(profile.requires_openai_auth).lower()}",
            ]
        )
        if profile.auth_env_key is not None:
            lines.append(f"env_key = {_toml_string(profile.auth_env_key)}")

    lines.extend(
        [
            "",
            "[apps._default]",
            "enabled = false",
            "destructive_enabled = false",
            "open_world_enabled = false",
            *(
                (
                    f'approvals_reviewer = "{context.approval_reviewer}"',
                    'default_tools_approval_mode = "prompt"',
                )
                if context.selected_app_ids
                else ()
            ),
            "",
            "[features]",
            *(("prefer_mxc = true",) if context.prefer_mxc else ()),
            *[
                f"{name} = {str(bool(context.selected_app_ids) if name == 'apps' else False).lower()}"
                for name in context.locked_off_features
            ],
            "",
            f"[permissions.{PERMISSION_PROFILE}]",
            'description = "Echo brokered Codex sidecar permissions."',
            "",
            f"[permissions.{PERMISSION_PROFILE}.workspace_roots]",
            f"{_toml_string(str(context.workspace))} = true",
            f"{_toml_string(str(context.scratch_root))} = true",
            "",
        ]
    )
    full_access = context.sandbox_mode == "danger-full-access"
    workspace_access = "read" if context.sandbox_mode == "read-only" else "write"
    for app_id in context.selected_app_ids:
        lines.extend(
            [
                "",
                f"[apps.{_toml_string(app_id)}]",
                "enabled = true",
                "destructive_enabled = false",
                "open_world_enabled = false",
                f'approvals_reviewer = "{context.approval_reviewer}"',
                'default_tools_approval_mode = "prompt"',
            ]
        )
    filesystem_lines = (
        [
            '":minimal" = "read"',
            '":root" = "write"',
            f'{_toml_string(str(context.scratch_root))} = "write"',
            f'{_toml_string(str(context.state_root))} = "deny"',
        ]
        if full_access
        else [
            '":minimal" = "read"',
            f'{_toml_string(str(context.workspace))} = "{workspace_access}"',
            f'{_toml_string(str(context.scratch_root))} = "write"',
            *(
                f'{_toml_string(str(context.workspace / subpath))} = "read"'
                for subpath in _PROTECTED_WORKSPACE_SUBPATHS
            ),
            '":tmpdir" = "deny"',
            '":slash_tmp" = "deny"',
            f'{_toml_string(str(context.state_root))} = "deny"',
        ]
    )
    lines.extend(
        [
            f"[permissions.{PERMISSION_PROFILE}.filesystem]",
            *filesystem_lines,
            "",
            f"[permissions.{PERMISSION_PROFILE}.network]",
            f"enabled = {str(full_access).lower()}",
            "",
            f"[projects.{_toml_string(str(context.workspace))}]",
            'trust_level = "untrusted"',
            "",
        ]
    )
    return "\n".join(lines)
