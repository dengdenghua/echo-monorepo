"""Official host deployment presets and curated feature-pack definitions.

Provides a single backend SSOT for organizing Echo AI and Echo OS capabilities
into:

* core host primitives (kept always-on),
* curated optional feature packs (on-demand install via HUB),
* OS feature packs (TV cinema, NAS appliance, Device Link, Desktop UIA), and
* the separated pro-engineering plugin channel (Optics / CAD / EDA).
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from typing import Any, Literal

PackTier = Literal["core", "optional", "os_feature_pack", "pro_engineering"]


@dataclass(frozen=True)
class FeaturePack:
    """Logical bundle of optional runtime plugins, workbenches, or OS modules."""

    id: str
    name: str
    description: str
    tier: PackTier
    runtime_plugins: tuple[str, ...] = ()
    workbench_apps: tuple[str, ...] = ()
    codex_plugins: tuple[str, ...] = ()
    os_capabilities: tuple[str, ...] = ()
    requires_elevated_permissions: bool = False

    def to_dict(
        self,
        *,
        discovered: dict[str, dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        installed_runtime: list[str] = []
        available_runtime: list[str] = []
        for pid in self.runtime_plugins:
            state = (discovered or {}).get(pid)
            if state is not None and bool(state.get("installed")) and bool(state.get("enabled")):
                installed_runtime.append(pid)
            else:
                available_runtime.append(pid)

        total_runtime = len(self.runtime_plugins)
        if total_runtime == 0:
            status = "host_managed"
        elif len(installed_runtime) == total_runtime:
            status = "installed"
        elif installed_runtime:
            status = "partial"
        else:
            status = "available"

        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "tier": self.tier,
            "runtime_plugins": list(self.runtime_plugins),
            "workbench_apps": list(self.workbench_apps),
            "codex_plugins": list(self.codex_plugins),
            "os_capabilities": list(self.os_capabilities),
            "requires_elevated_permissions": self.requires_elevated_permissions,
            "installed_runtime_plugins": installed_runtime,
            "available_runtime_plugins": available_runtime,
            "total_runtime_plugins": total_runtime,
            "status": status,
        }


@dataclass(frozen=True)
class HostPreset:
    """Official host preset tailoring default packs to a deployment target."""

    id: str
    name: str
    description: str
    target_hosts: tuple[str, ...]
    core_plugins: tuple[str, ...]
    recommended_packs: tuple[str, ...]
    optional_packs: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "target_hosts": list(self.target_hosts),
            "core_plugins": list(self.core_plugins),
            "recommended_packs": list(self.recommended_packs),
            "optional_packs": list(self.optional_packs),
        }


FEATURE_PACKS: dict[str, FeaturePack] = {
    "knowledge_local": FeaturePack(
        id="knowledge_local",
        name="本地知识库",
        description="本地目录授权、中文全文检索与来源引用",
        tier="optional",
        runtime_plugins=("knowledge_storage",),
    ),
    "office_suite": FeaturePack(
        id="office_suite",
        name="办公文档套件",
        description="Word、PDF、PPT、Excel 本地生成与原位编辑",
        tier="optional",
        runtime_plugins=("documents", "pdf", "presentations", "spreadsheets"),
    ),
    "aigc_studio": FeaturePack(
        id="aigc_studio",
        name="AIGC 与影视创作套件",
        description="多轨剪辑、3D 导演台、ComfyUI、叙事工坊、设计画布与媒体生成",
        tier="optional",
        runtime_plugins=(
            "clip_studio",
            "director_stage",
            "comfyui_bridge",
            "narrative_studio",
            "echo_media",
        ),
        workbench_apps=("design", "narrative_studio"),
    ),
    "dev_tools": FeaturePack(
        id="dev_tools",
        name="开发者工具包",
        description="GitHub 集成与项目 Wiki 自动生成",
        tier="optional",
        runtime_plugins=("github", "project_wiki"),
    ),
    "vision_guard": FeaturePack(
        id="vision_guard",
        name="纯文本模型视觉补丁",
        description="鲸鱼之眼截图/图像转述，适合纯文本模型",
        tier="optional",
        runtime_plugins=("whale_eye",),
    ),
    "desktop_automation": FeaturePack(
        id="desktop_automation",
        name="桌面键鼠自动化",
        description="高权限 UIA 与键鼠视觉接管，按需显式授权",
        tier="os_feature_pack",
        runtime_plugins=("computer_control",),
        requires_elevated_permissions=True,
    ),
    "tv_cinema": FeaturePack(
        id="tv_cinema",
        name="客厅影院（TV 模式）",
        description="10-foot 遥控器大屏影院与客厅语音助手",
        tier="os_feature_pack",
        os_capabilities=("tv_os", "cinema"),
    ),
    "nas_appliance": FeaturePack(
        id="nas_appliance",
        name="NAS 与硬件阵列运维",
        description="MDRAID / OMV / SMB 磁盘阵列与家用硬件存储管理",
        tier="os_feature_pack",
        os_capabilities=("nas", "mdraid", "omv"),
    ),
    "device_link": FeaturePack(
        id="device_link",
        name="手机多屏协同",
        description="Android / iOS 配对、镜像投屏与远程设备互联",
        tier="os_feature_pack",
        codex_plugins=("echo-android", "echo-ios", "echo-recorder"),
        os_capabilities=("devices", "phone_mirror"),
    ),
    "pro_engineering": FeaturePack(
        id="pro_engineering",
        name="专业工程插件源（光学 / CAD / EDA）",
        description="Zemax / LightTools / KiCad / SolidWorks / Blender 等专业垂类工具",
        tier="pro_engineering",
        codex_plugins=(
            "zemax-control",
            "lighttools-control",
            "lens-toolkit",
            "optics-workbench",
            "projection-optics",
            "kicad-control",
            "solidworks-control",
            "blender-control",
        ),
    ),
}

HOST_PRESETS: dict[str, HostPreset] = {
    "echo_ai_lite": HostPreset(
        id="echo_ai_lite",
        name="Echo AI 轻量版",
        description="PC 通用 AI 工作台：对话、浏览器与本地办公知识库",
        target_hosts=("echo-ai-web", "echo-ai-desktop"),
        core_plugins=("browser_control",),
        recommended_packs=("knowledge_local", "office_suite"),
        optional_packs=("dev_tools", "aigc_studio", "desktop_automation", "vision_guard"),
    ),
    "echo_os_desktop": HostPreset(
        id="echo_os_desktop",
        name="Echo OS 办公桌面版",
        description="桌面多窗口 AI OS：工作台、浏览器与办公文档",
        target_hosts=("echo-os-windows", "echo-os-macos"),
        core_plugins=("browser_control",),
        recommended_packs=("knowledge_local", "office_suite"),
        optional_packs=(
            "device_link",
            "desktop_automation",
            "dev_tools",
            "aigc_studio",
            "tv_cinema",
        ),
    ),
    "echo_os_home_hub": HostPreset(
        id="echo_os_home_hub",
        name="Echo OS 家庭主机版",
        description="Linux / RK3588 一体机：客厅影院、NAS 存储与本地知识库",
        target_hosts=("echo-os-linux", "echo-os-rk3588"),
        core_plugins=("browser_control",),
        recommended_packs=("knowledge_local", "tv_cinema", "nas_appliance"),
        optional_packs=("device_link", "office_suite", "aigc_studio"),
    ),
}


def resolve_default_preset_id(
    *,
    is_appliance: bool | None = None,
    platform_name: str | None = None,
) -> str:
    """Resolve the default host preset from explicit env override or host shape."""

    explicit = os.environ.get("ECHO_HOST_PRESET", "").strip()
    if explicit in HOST_PRESETS:
        return explicit

    appliance = (os.environ.get("ECHO_APPLIANCE") == "1") if is_appliance is None else is_appliance
    plat = sys.platform if platform_name is None else platform_name
    if appliance and plat.startswith("linux"):
        return "echo_os_home_hub"
    if appliance:
        return "echo_os_desktop"
    return "echo_ai_lite"


def _discover_by_id(hub: Any) -> dict[str, dict[str, Any]]:
    if hub is None or not callable(getattr(hub, "discover", None)):
        return {}
    return {
        str(item["id"]): dict(item)
        for item in hub.discover()
        if isinstance(item, dict) and item.get("id")
    }


def _supports_factory_install(hub: Any, plugin_id: str) -> bool:
    store = getattr(hub, "_activation_store", None)
    return bool(
        store is not None
        and callable(getattr(store, "is_factory", None))
        and store.is_factory(plugin_id)
    )


def list_presets_payload(
    hub: Any = None,
    *,
    include_pro_engineering: bool = False,
) -> dict[str, Any]:
    """Return host presets and optional feature packs enriched with live install state."""

    discovered = _discover_by_id(hub)
    packs = [
        pack.to_dict(discovered=discovered)
        for pack in FEATURE_PACKS.values()
        if include_pro_engineering or pack.tier != "pro_engineering"
    ]
    return {
        "default_preset": resolve_default_preset_id(),
        "presets": [preset.to_dict() for preset in HOST_PRESETS.values()],
        "packs": packs,
    }


def apply_feature_pack(
    hub: Any,
    pack_id: str,
    *,
    action: Literal["install", "uninstall"] = "install",
) -> dict[str, Any]:
    """Install/enable or disable/uninstall every runtime plugin in a feature pack."""

    pack = FEATURE_PACKS.get(pack_id)
    if pack is None:
        raise KeyError(f"Unknown feature pack: {pack_id}")
    if action not in {"install", "uninstall"}:
        raise ValueError(f"Unsupported pack action: {action}")

    discovered = _discover_by_id(hub)
    changed: list[str] = []
    unchanged: list[str] = []
    skipped: list[dict[str, str]] = []
    errors: list[dict[str, str]] = []

    for pid in pack.runtime_plugins:
        item = discovered.get(pid)
        if item is None:
            skipped.append({"plugin_id": pid, "reason": "not_discovered"})
            continue

        is_optional = bool(item.get("optional"))
        is_factory = _supports_factory_install(hub, pid)
        installed = bool(item.get("installed"))
        enabled = bool(item.get("enabled"))
        bundled = bool(item.get("bundled"))

        try:
            if action == "install":
                if not installed:
                    if is_factory:
                        hub.install_plugin(pid, enabled=True)
                        changed.append(pid)
                    else:
                        skipped.append({"plugin_id": pid, "reason": "not_factory_installable"})
                elif not enabled:
                    if is_factory or not bundled:
                        hub.enable_plugin(pid)
                        changed.append(pid)
                    else:
                        skipped.append({"plugin_id": pid, "reason": "always_on_or_manual"})
                else:
                    unchanged.append(pid)
            else:
                if installed and is_optional:
                    hub.uninstall_plugin(pid)
                    changed.append(pid)
                elif installed and enabled and (is_factory or not bundled):
                    hub.disable_plugin(pid)
                    changed.append(pid)
                elif not installed or not enabled:
                    unchanged.append(pid)
                else:
                    skipped.append({"plugin_id": pid, "reason": "bundled_always_on"})
        except Exception as exc:  # noqa: BLE001 — aggregate partial failures explicitly
            errors.append({"plugin_id": pid, "error": str(exc)})

    refreshed = _discover_by_id(hub)
    return {
        "pack_id": pack_id,
        "action": action,
        "changed": changed,
        "unchanged": unchanged,
        "skipped": skipped,
        "errors": errors,
        "pack": pack.to_dict(discovered=refreshed),
    }


def apply_preset(hub: Any, preset_id: str) -> dict[str, Any]:
    """Install/enable all runtime plugins required by a host preset's recommended packs."""

    preset = HOST_PRESETS.get(preset_id)
    if preset is None:
        raise KeyError(f"Unknown host preset: {preset_id}")

    changed: list[str] = []
    unchanged: list[str] = []
    skipped: list[dict[str, str]] = []
    errors: list[dict[str, str]] = []
    packs_applied: list[dict[str, Any]] = []

    for pack_id in preset.recommended_packs:
        pack = FEATURE_PACKS.get(pack_id)
        if pack is None:
            continue
        if not pack.runtime_plugins:
            packs_applied.append(pack.to_dict(discovered=_discover_by_id(hub)))
            continue
        result = apply_feature_pack(hub, pack_id, action="install")
        changed.extend(result["changed"])
        unchanged.extend(result["unchanged"])
        skipped.extend(result["skipped"])
        errors.extend(result["errors"])
        packs_applied.append(result["pack"])

    return {
        "preset_id": preset_id,
        "preset": preset.to_dict(),
        "packs": packs_applied,
        "changed": changed,
        "unchanged": unchanged,
        "skipped": skipped,
        "errors": errors,
    }


__all__ = [
    "FEATURE_PACKS",
    "FeaturePack",
    "HOST_PRESETS",
    "HostPreset",
    "PackTier",
    "apply_feature_pack",
    "apply_preset",
    "list_presets_payload",
    "resolve_default_preset_id",
]
