"""OS runtime profile (full vs tv-lite) and on-demand component registry.

``ECHO_OS_PROFILE=tv-lite`` boots Echo OS into a lightweight TV-first factory
configuration where heavy desktop/workstation, private computer session, local
knowledge index, extra media codecs, and official CLI AI engines remain
on-demand components rather than pre-installed runtime dependencies.
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException

from appliance.audit import ApplianceAudit
from appliance.security import ApplianceAuthenticator, resolve_authenticator

OSProfileName = Literal["full", "tv-lite"]
ShellModeName = Literal["desktop", "tv"]
ComponentStatus = Literal["not_installed", "installing", "installed", "error"]

_STATE_FILENAME = "os-components.json"


@dataclass(frozen=True)
class ComponentSpec:
    id: str
    name: str
    description: str
    tier: Literal[1, 2]
    estimated_mb: int
    optional_extra: str | None = None

    def to_dict(
        self,
        *,
        status: ComponentStatus,
        installed_at: float | None = None,
        error: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "tier": self.tier,
            "estimatedMb": self.estimated_mb,
            "status": status,
            "installed": status == "installed",
        }
        if self.optional_extra is not None:
            payload["optionalExtra"] = self.optional_extra
        if installed_at is not None:
            payload["installedAt"] = installed_at
        if error is not None:
            payload["error"] = error
        return payload


BUILTIN_COMPONENTS: tuple[ComponentSpec, ...] = (
    ComponentSpec(
        id="desktop-env",
        name="办公模式与桌面工作台",
        description="提供完整桌面窗口、多 Agent 工作台与文档处理环境，按需下载安装。",
        tier=2,
        estimated_mb=180,
        optional_extra="desktop-core",
    ),
    ComponentSpec(
        id="computer-session",
        name="Echo 的电脑",
        description="按需启停的独立私有显示会话（浏览器、工作笔记、终端与文件管理器），支持人工接管锁。",
        tier=2,
        estimated_mb=120,
    ),
    ComponentSpec(
        id="knowledge-pack",
        name="本地知识库索引",
        description="本地文档解析与语义检索能力，数据始终保留在本机。",
        tier=1,
        estimated_mb=45,
        optional_extra="docs-extra",
    ),
    ComponentSpec(
        id="media-codecs",
        name="高级媒体与 HEIC 解码",
        description="提供 HEIC/HEIF 照片缩略图与高级视频转码/剪辑能力。",
        tier=1,
        estimated_mb=35,
        optional_extra="media-extra",
    ),
    ComponentSpec(
        id="ai-engine",
        name="官方 AI CLI 引擎",
        description="按需下载并校验官方 Codex / CodeBuddy 引擎，登录凭证仅保存在本机。",
        tier=1,
        estimated_mb=60,
    ),
)

_COMPONENTS_BY_ID: dict[str, ComponentSpec] = {c.id: c for c in BUILTIN_COMPONENTS}


def resolve_os_profile(raw: str | None = None) -> OSProfileName:
    value = (raw if raw is not None else os.environ.get("ECHO_OS_PROFILE", "")).strip().lower()
    if value in ("tv-lite", "tv_lite", "tv"):
        return "tv-lite"
    return "full"


class OSProfileService:
    """Tracks the active OS profile and on-demand component installation state."""

    def __init__(
        self,
        data_dir: str | Path,
        *,
        profile: OSProfileName | None = None,
        installer_hook: Callable[[ComponentSpec], None] | None = None,
    ) -> None:
        self._data_dir = Path(data_dir)
        self._state_path = self._data_dir / _STATE_FILENAME
        self._profile: OSProfileName = profile or resolve_os_profile()
        self._installer_hook = installer_hook
        self._lock = threading.Lock()
        self._overrides: dict[str, dict[str, Any]] = self._load_state()

    @property
    def profile(self) -> OSProfileName:
        return self._profile

    @property
    def default_shell_mode(self) -> ShellModeName:
        return "tv" if self._profile == "tv-lite" else "desktop"

    def _load_state(self) -> dict[str, dict[str, Any]]:
        if not self._state_path.is_file():
            return {}
        try:
            raw = json.loads(self._state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        if not isinstance(raw, dict):
            return {}
        components = raw.get("components")
        if not isinstance(components, dict):
            return {}
        cleaned: dict[str, dict[str, Any]] = {}
        for cid, entry in components.items():
            if cid in _COMPONENTS_BY_ID and isinstance(entry, dict):
                status = entry.get("status")
                if status in ("not_installed", "installed", "error"):
                    cleaned[cid] = {
                        "status": status,
                        "installedAt": entry.get("installedAt"),
                        "error": entry.get("error"),
                    }
        return cleaned

    def _save_state(self) -> None:
        self._data_dir.mkdir(parents=True, exist_ok=True)
        payload = {
            "schema": 1,
            "profile": self._profile,
            "components": self._overrides,
        }
        tmp = self._state_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, self._state_path)

    def _default_status(self) -> ComponentStatus:
        return "not_installed" if self._profile == "tv-lite" else "installed"

    def is_installed(self, component_id: str) -> bool:
        with self._lock:
            entry = self._overrides.get(component_id)
            if entry is not None:
                return entry.get("status") == "installed"
            return self._default_status() == "installed"

    def list_components(self) -> list[dict[str, Any]]:
        with self._lock:
            result: list[dict[str, Any]] = []
            for spec in BUILTIN_COMPONENTS:
                entry = self._overrides.get(spec.id)
                if entry is not None:
                    status: ComponentStatus = entry["status"]
                    installed_at = entry.get("installedAt")
                    error = entry.get("error")
                else:
                    status = self._default_status()
                    installed_at = None
                    error = None
                result.append(spec.to_dict(status=status, installed_at=installed_at, error=error))
            return result

    def summary(self) -> dict[str, Any]:
        return {
            "profile": self._profile,
            "defaultShellMode": self.default_shell_mode,
            "components": self.list_components(),
        }

    def install(self, component_id: str) -> dict[str, Any]:
        spec = _COMPONENTS_BY_ID.get(component_id)
        if spec is None:
            raise KeyError(component_id)
        if self._installer_hook is not None:
            try:
                self._installer_hook(spec)
            except Exception as exc:
                with self._lock:
                    self._overrides[component_id] = {
                        "status": "error",
                        "installedAt": None,
                        "error": str(exc),
                    }
                    self._save_state()
                raise
        now = time.time()
        with self._lock:
            self._overrides[component_id] = {
                "status": "installed",
                "installedAt": now,
                "error": None,
            }
            self._save_state()
        return spec.to_dict(status="installed", installed_at=now)

    def uninstall(self, component_id: str) -> dict[str, Any]:
        spec = _COMPONENTS_BY_ID.get(component_id)
        if spec is None:
            raise KeyError(component_id)
        with self._lock:
            self._overrides[component_id] = {
                "status": "not_installed",
                "installedAt": None,
                "error": None,
            }
            self._save_state()
        return spec.to_dict(status="not_installed")


def create_profile_router(
    service: OSProfileService,
    *,
    jwt_secret: str | None = None,
    audit: ApplianceAudit | None = None,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    auth = resolve_authenticator(jwt_secret=jwt_secret, authenticator=authenticator)
    require_auth = auth.dependency()
    router = APIRouter(prefix="/api/appliance", tags=["appliance", "profile"])

    @router.get("/profile")
    def get_profile() -> dict[str, Any]:
        return service.summary()

    @router.get("/components")
    def list_components(_actor: str = Depends(require_auth)) -> dict[str, Any]:
        return service.summary()

    @router.post("/components/{component_id}/install")
    def install_component(
        component_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            component = service.install(component_id)
        except KeyError as exc:
            raise HTTPException(
                status_code=404, detail=f"unknown component: {component_id}"
            ) from exc
        except Exception as exc:
            if audit is not None:
                audit.record(
                    actor=actor,
                    action="component.install",
                    target=component_id,
                    outcome="error",
                    metadata={"error": str(exc)},
                )
            raise HTTPException(status_code=500, detail=f"component install failed: {exc}") from exc
        if audit is not None:
            audit.record(
                actor=actor,
                action="component.install",
                target=component_id,
                outcome="installed",
            )
        return {"component": component, "profile": service.profile}

    @router.delete("/components/{component_id}")
    def uninstall_component(
        component_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            component = service.uninstall(component_id)
        except KeyError as exc:
            raise HTTPException(
                status_code=404, detail=f"unknown component: {component_id}"
            ) from exc
        if audit is not None:
            audit.record(
                actor=actor,
                action="component.uninstall",
                target=component_id,
                outcome="uninstalled",
                metadata={"userDataPreserved": True},
            )
        return {
            "component": component,
            "profile": service.profile,
            "userDataPreserved": True,
        }

    return router
