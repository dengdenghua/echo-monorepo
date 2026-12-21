from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from runtime.platform.plugins.codex_discovery import (
    _string,
    is_sensitive_plugin_asset_path,
    public_plugin_asset_paths,
)


def read_plugin_json(path: Path) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def plugin_runtime_profile(plugin_dir: Path, manifest: dict[str, Any]) -> dict[str, Any]:
    skills = _plugin_skill_entries(plugin_dir)
    apps = _plugin_app_entries(plugin_dir, manifest)
    mcp_servers = _plugin_mcp_entries(plugin_dir, manifest)
    commands = _plugin_command_entries(plugin_dir)
    capabilities = _plugin_capability_entries(manifest)
    return {
        "schema": "echo.codex_plugin_runtime.v1",
        "surfaces": {
            "capabilities": len(capabilities),
            "skills": len(skills),
            "apps": len(apps),
            "mcp_servers": len(mcp_servers),
            "commands": len(commands),
        },
        "capabilities": capabilities,
        "skills": skills,
        "apps": apps,
        "mcp_servers": mcp_servers,
        "commands": commands,
        "call_order": _plugin_call_order(
            has_mcp=bool(mcp_servers),
            has_apps=bool(apps),
            has_skills=bool(skills),
            has_commands=bool(commands),
        ),
    }


def register_plugin_runtime_routes(
    router: APIRouter,
    *,
    discover_fn: Callable[[], list[dict[str, Any]]],
    plugin_dirs_fn: Callable[[], Mapping[str, Path]],
) -> None:
    @router.get("/api/plugins/{plugin_id}/smoke")
    def _plugin_smoke(plugin_id: str) -> dict[str, Any]:
        for plugin in discover_fn():
            if plugin["id"] == plugin_id:
                smoke = plugin.get("smoke")
                if isinstance(smoke, dict):
                    return smoke
                raise HTTPException(status_code=404, detail="plugin smoke not found")
        raise HTTPException(status_code=404, detail="plugin not found")

    @router.get("/api/plugins/{plugin_id}/runtime")
    def _plugin_runtime(plugin_id: str) -> dict[str, Any]:
        for plugin in discover_fn():
            if plugin["id"] != plugin_id:
                continue
            plugin_dir = Path(_string(plugin.get("path"))).resolve()
            manifest = read_plugin_json(plugin_dir / ".codex-plugin" / "plugin.json") or {}
            runtime = plugin_runtime_profile(plugin_dir, manifest)
            runtime["plugin_id"] = plugin["id"]
            runtime["plugin_name"] = plugin["name"]
            return runtime
        raise HTTPException(status_code=404, detail="plugin not found")

    @router.get("/api/plugins/{plugin_id}/assets/{asset_path:path}")
    def _plugin_asset(plugin_id: str, asset_path: str) -> FileResponse:
        located = plugin_dirs_fn().get(plugin_id)
        if located is None:
            raise HTTPException(status_code=404, detail="plugin not found")
        plugin_dir = located.resolve()
        requested = Path(asset_path)
        if requested.is_absolute() or ".." in requested.parts:
            raise HTTPException(status_code=404, detail="asset not found")
        if is_sensitive_plugin_asset_path(requested):
            raise HTTPException(status_code=404, detail="asset not found")
        manifest = read_plugin_json(plugin_dir / ".codex-plugin" / "plugin.json") or {}
        public_paths = public_plugin_asset_paths(plugin_dir, manifest)
        is_public = requested.as_posix() in public_paths
        is_private_static_asset = bool(requested.parts) and (
            requested.parts[0].casefold() == "assets"
        )
        if not is_public and not is_private_static_asset:
            raise HTTPException(status_code=404, detail="asset not found")
        candidate = (plugin_dir / requested).resolve()
        try:
            candidate.relative_to(plugin_dir)
        except ValueError:
            raise HTTPException(status_code=404, detail="asset not found") from None
        if not candidate.is_file():
            raise HTTPException(status_code=404, detail="asset not found")
        return FileResponse(
            candidate,
            headers={
                "Content-Security-Policy": "default-src 'none'; sandbox",
                "Cross-Origin-Resource-Policy": "same-origin",
                "X-Content-Type-Options": "nosniff",
            },
        )


def _plugin_capability_entries(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    raw_interface = manifest.get("interface")
    interface = raw_interface if isinstance(raw_interface, dict) else {}
    raw = interface.get("capabilities")
    if not isinstance(raw, list):
        return []
    entries: list[dict[str, Any]] = []
    for item in raw:
        if isinstance(item, dict):
            entries.append(
                {
                    "name": _string(item.get("name") or item.get("type"), "capability"),
                    "type": _string(item.get("type"), "codex"),
                    "description": _string(item.get("description")),
                }
            )
        elif isinstance(item, str) and item.strip():
            entries.append({"name": item.strip(), "type": "codex", "description": ""})
    return entries


def _plugin_skill_entries(plugin_dir: Path) -> list[dict[str, Any]]:
    skills_dir = plugin_dir / "skills"
    if not skills_dir.is_dir():
        return []
    entries: list[dict[str, Any]] = []
    for skill_path in sorted(skills_dir.glob("*/SKILL.md")):
        skill_dir = skill_path.parent
        description = _first_markdown_paragraph(skill_path)
        entries.append(
            {
                "id": skill_dir.name,
                "name": skill_dir.name.replace("-", " ").title(),
                "path": str(skill_path),
                "description": description,
                "scope": "plugin",
            }
        )
    return entries


def _plugin_app_entries(plugin_dir: Path, manifest: dict[str, Any]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    raw_apps = manifest.get("apps")
    if isinstance(raw_apps, list):
        for item in raw_apps:
            if isinstance(item, dict):
                entries.append(
                    {
                        "id": _string(item.get("id") or item.get("name"), "app"),
                        "name": _string(item.get("name") or item.get("title"), "App"),
                        "description": _string(item.get("description")),
                        "source": "manifest",
                    }
                )
            elif isinstance(item, str) and item.strip():
                entries.append(
                    {
                        "id": item.strip(),
                        "name": item.strip(),
                        "description": "",
                        "source": "manifest",
                    }
                )
    for name in (".app.json", "echo-app.jsonc", "app.json"):
        path = plugin_dir / name
        if path.is_file():
            app = read_plugin_json(path) or {}
            entries.append(
                {
                    "id": _string(app.get("id") or app.get("name"), path.stem),
                    "name": _string(app.get("name") or app.get("title"), path.stem),
                    "description": _string(app.get("description")),
                    "source": name,
                }
            )
    return _dedupe_by_id(entries)


def _plugin_mcp_entries(plugin_dir: Path, manifest: dict[str, Any]) -> list[dict[str, Any]]:
    raw_servers: dict[str, Any] = {}
    manifest_servers = manifest.get("mcpServers")
    if isinstance(manifest_servers, dict):
        raw_servers.update(manifest_servers)
    mcp_manifest = read_plugin_json(plugin_dir / ".mcp.json") or {}
    file_servers = mcp_manifest.get("mcpServers")
    if isinstance(file_servers, dict):
        raw_servers.update(file_servers)

    entries: list[dict[str, Any]] = []
    for name, raw_entry in sorted(raw_servers.items()):
        if not isinstance(raw_entry, dict):
            continue
        cwd = _string(raw_entry.get("cwd"))
        resolved_cwd = (
            str((plugin_dir / cwd).resolve()) if cwd and not Path(cwd).is_absolute() else cwd
        )
        raw_env = raw_entry.get("env")
        env = raw_env if isinstance(raw_env, dict) else {}
        entries.append(
            {
                "name": _string(name, "mcp"),
                "type": _string(
                    raw_entry.get("type"), "stdio" if raw_entry.get("command") else "http"
                ),
                "title": _string(raw_entry.get("title")),
                "description": _string(raw_entry.get("description") or raw_entry.get("note")),
                "command": _string(raw_entry.get("command")),
                "args": raw_entry.get("args") if isinstance(raw_entry.get("args"), list) else [],
                "cwd": resolved_cwd or str(plugin_dir),
                "url": _string(raw_entry.get("url")),
                "env_keys": sorted(str(key) for key in env),
                "enabled": False,
                "scope": "plugin",
            }
        )
    return entries


def _plugin_command_entries(plugin_dir: Path) -> list[dict[str, Any]]:
    commands_dir = plugin_dir / "commands"
    if not commands_dir.is_dir():
        return []
    entries: list[dict[str, Any]] = []
    for path in sorted(item for item in commands_dir.iterdir() if item.is_file()):
        entries.append(
            {
                "id": path.stem,
                "name": path.stem.replace("-", " ").title(),
                "path": str(path),
                "executable": path.stat().st_mode & 0o111 != 0,
            }
        )
    return entries


def _first_markdown_paragraph(path: Path) -> str:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError):
        return ""
    paragraph: list[str] = []
    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#"):
            if paragraph:
                break
            continue
        if line.startswith("- ") or line.startswith("* "):
            continue
        paragraph.append(line)
        if len(" ".join(paragraph)) > 240:
            break
    return " ".join(paragraph)[:280]


def _dedupe_by_id(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for entry in entries:
        out[_string(entry.get("id") or entry.get("name"), "item")] = entry
    return list(out.values())


def _plugin_call_order(
    *,
    has_mcp: bool,
    has_apps: bool,
    has_skills: bool,
    has_commands: bool,
) -> list[str]:
    order: list[str] = []
    if has_mcp:
        order.append("mcp_tool")
    if has_apps:
        order.append("app_entry")
    if has_commands:
        order.append("command")
    if has_skills:
        order.append("plugin_skill_context")
    return order
