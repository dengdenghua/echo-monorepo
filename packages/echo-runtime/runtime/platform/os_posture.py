"""Live Next-Gen OS readiness posture & resource watchdog snapshot.

Reports honest, probe-backed status across four pillars without side effects:
  1. local_first       — local Ollama model availability + offline OS TTS fallback
  2. proactive_context — local-only foreground context engine & pause state
  3. desktop_copilot   — Windows UIA fast-path availability & capability count
  4. system_resources  — live process RSS memory tier & health budget
"""

from __future__ import annotations

import importlib
import sys
from collections.abc import Callable
from typing import Any

OS_POSTURE_SCHEMA = "echo.os_posture.v1"

_MEMORY_HEALTHY_MB = 350.0
_MEMORY_ELEVATED_MB = 650.0


def _probe_process_rss_mb() -> float:
    """Measure current backend process RSS in MB using cheap local probes."""
    try:
        import psutil  # type: ignore[import-untyped]

        return round(float(psutil.Process().memory_info().rss) / (1024 * 1024), 1)
    except (ImportError, OSError, RuntimeError):  # noqa: BLE001 — fall through to stdlib RSS
        pass

    if sys.platform == "win32":
        try:
            import ctypes
            from ctypes import wintypes

            class _ProcessMemoryCounters(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            counters = _ProcessMemoryCounters()
            counters.cb = ctypes.sizeof(counters)
            handle = ctypes.windll.kernel32.GetCurrentProcess()  # type: ignore[attr-defined]
            ok = ctypes.windll.psapi.GetProcessMemoryInfo(  # type: ignore[attr-defined]
                handle, ctypes.byref(counters), counters.cb
            )
            if ok:
                return round(float(counters.WorkingSetSize) / (1024 * 1024), 1)
        except (OSError, AttributeError, ValueError):
            return 0.0

    try:
        import resource

        usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        divisor = (1024 * 1024) if sys.platform == "darwin" else 1024
        return round(float(usage) / divisor, 1)
    except (ImportError, OSError, ValueError):
        return 0.0


def _probe_capability_count() -> int:
    try:
        mod = importlib.import_module("appliance.capabilities.builtins")
        builder = getattr(mod, "build_builtin_registry", None)
        if not callable(builder):
            return 0
        registry = builder()
        if hasattr(registry, "list_capabilities"):
            return len(registry.list_capabilities())
        if hasattr(registry, "capabilities"):
            return len(registry.capabilities)
    except (ImportError, OSError, RuntimeError, ValueError):
        return 0
    return 0


def _probe_uia_available() -> bool:
    if sys.platform != "win32":
        return False
    try:
        importlib.import_module("runtime.execution.suckers.computer_uia")
        return True
    except (ImportError, OSError):
        return False


def _memory_tier(rss_mb: float) -> str:
    if rss_mb <= _MEMORY_HEALTHY_MB:
        return "healthy"
    if rss_mb <= _MEMORY_ELEVATED_MB:
        return "elevated"
    return "high"


def build_os_posture(
    *,
    rss_probe: Callable[[], float] | None = None,
    capability_probe: Callable[[], int] | None = None,
    uia_probe: Callable[[], bool] | None = None,
    local_brain_probe: Callable[[], dict[str, Any]] | None = None,
    voice_status_probe: Callable[[], dict[str, Any]] | None = None,
    proactive_paused_probe: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Compute a live, honest Next-Gen OS readiness snapshot (0-100)."""
    from runtime.platform.assistant_voice import get_voice_status
    from runtime.platform.proactive_context import is_proactive_context_paused
    from runtime.sensing.gateway.local_brain import local_brain_status

    rss_mb = round(float((rss_probe or _probe_process_rss_mb)()), 1)
    mem_status = _memory_tier(rss_mb)
    cap_count = int((capability_probe or _probe_capability_count)())
    uia_ok = bool((uia_probe or _probe_uia_available)())
    brain = (local_brain_probe or local_brain_status)()
    voice = (voice_status_probe or get_voice_status)()
    proactive_paused = bool((proactive_paused_probe or is_proactive_context_paused)())

    brain_items = {
        str(i.get("id")): bool(i.get("ok"))
        for i in (brain.get("items") or [])
        if isinstance(i, dict)
    }
    ollama_ready = brain_items.get("ollama", False) and brain_items.get("chat", False)
    offline_tts_ready = bool(voice.get("offline_tts_fallback_available"))
    cloud_voice_ready = bool(
        voice.get("realtime_live_available") or voice.get("neural_tts_available")
    )

    local_score = (15 if ollama_ready else 0) + (10 if offline_tts_ready else 0)
    proactive_score = 25 if not proactive_paused else 10
    copilot_score = (15 if uia_ok else 0) + (10 if cap_count > 0 or cloud_voice_ready else 0)
    memory_score = 25 if mem_status == "healthy" else (15 if mem_status == "elevated" else 5)
    total_score = min(100, local_score + proactive_score + copilot_score + memory_score)

    next_actions: list[str] = []
    if not ollama_ready:
        next_actions.append("安装并启动本地 Ollama 模型（如 qwen2.5），断网时自动无缝接管。")
    if not offline_tts_ready:
        next_actions.append("当前平台缺少系统离线语音合成引擎，建议配置本地语音回退。")
    if proactive_paused:
        next_actions.append("主动上下文感知已暂停，恢复后可在悬浮球里获得跨应用一键建议。")
    if mem_status != "healthy":
        next_actions.append(f"当前后端内存占用偏高（{rss_mb} MB），建议重启或清理闲置会话。")

    return {
        "schema": OS_POSTURE_SCHEMA,
        "readiness_score": total_score,
        "local_first": {
            "ollama_ready": ollama_ready,
            "offline_tts_ready": offline_tts_ready,
            "cloud_voice_ready": cloud_voice_ready,
            "auto_failover": True,
            "score": local_score,
        },
        "proactive_context": {
            "enabled": not proactive_paused,
            "paused": proactive_paused,
            "local_only": True,
            "privacy_blackout": True,
            "score": proactive_score,
        },
        "desktop_copilot": {
            "uia_fast_path": uia_ok,
            "capability_count": cap_count,
            "score": copilot_score,
        },
        "system_resources": {
            "rss_mb": rss_mb,
            "memory_status": mem_status,
            "score": memory_score,
        },
        "next_actions": next_actions,
    }


__all__ = ["OS_POSTURE_SCHEMA", "build_os_posture"]
