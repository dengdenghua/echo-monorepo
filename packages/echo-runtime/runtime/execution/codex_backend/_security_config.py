"""TOML configuration rendering helpers for isolated Codex App Server sidecars."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .security import CodexSidecarContext


def _toml_string(value: str) -> str:
    # JSON basic-string escapes are a compatible subset of TOML basic strings.
    return json.dumps(value, ensure_ascii=False)


def render_codex_config(
    context: CodexSidecarContext,
    *,
    tool_env: Mapping[str, str],
    approval_policy: str,
    permission_profile: str,
    protected_workspace_subpaths: Sequence[str],
    skills_section: str,
) -> str:
    """Render the managed ``config.toml`` for an isolated Codex sidecar."""
    lines = [
        "# Managed by Echo. Do not merge ambient user/project configuration.",
        f"approval_policy = {_toml_string(approval_policy)}",
        f"approvals_reviewer = {_toml_string(context.approval_reviewer)}",
        f"default_permissions = {_toml_string(permission_profile)}",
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
        skills_section,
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
            f"[permissions.{permission_profile}]",
            'description = "Echo brokered Codex sidecar permissions."',
            "",
            f"[permissions.{permission_profile}.workspace_roots]",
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
                for subpath in protected_workspace_subpaths
            ),
            '":tmpdir" = "deny"',
            '":slash_tmp" = "deny"',
            f'{_toml_string(str(context.state_root))} = "deny"',
        ]
    )
    lines.extend(
        [
            f"[permissions.{permission_profile}.filesystem]",
            *filesystem_lines,
            "",
            f"[permissions.{permission_profile}.network]",
            f"enabled = {str(full_access).lower()}",
            "",
            f"[projects.{_toml_string(str(context.workspace))}]",
            'trust_level = "untrusted"',
            "",
        ]
    )
    return "\n".join(lines)
