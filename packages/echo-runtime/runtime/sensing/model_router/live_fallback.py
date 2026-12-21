"""The self-configured dispatch fallback, kept in step with Settings → 模型.

The dispatcher's fallback answers every request no named route claims, such
as Auto turns. It used to be built once, at startup, from
``custom_models.json``. A model the user then deleted kept answering, with
its old URL and key, until the backend restarted; a first model added later
never became the fallback. This router rebuilds it whenever that file
changes.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable, Iterator
from typing import Any

from runtime.platform.models.llm import ModelRequest, ModelResponse, ModelRouter

_LOG = logging.getLogger("echo.live_fallback")

_TRANSIENT_ERROR_MARKERS = (
    "connecttimeout",
    "connectionerror",
    "unexpected_eof",
    "timed out",
    "network is unreachable",
    "name or service not known",
    "connection refused",
    "remoteprotocolerror",
)
_LOCAL_CACHE_LOCK = threading.Lock()
_LOCAL_CACHE_AT: float = 0.0
_LOCAL_CACHE_ROUTER: ModelRouter | None = None


def _is_transient_connectivity_error(exc: BaseException) -> bool:
    if isinstance(exc, (ConnectionError, TimeoutError, OSError)):
        return True
    text = f"{type(exc).__name__}: {exc}".lower()
    return any(marker in text for marker in _TRANSIENT_ERROR_MARKERS)


def _default_local_ollama_router(ttl_seconds: float = 15.0) -> ModelRouter | None:
    """Lazily probe local Ollama only after a cloud connectivity failure."""
    global _LOCAL_CACHE_AT, _LOCAL_CACHE_ROUTER
    now = time.monotonic()
    with _LOCAL_CACHE_LOCK:
        if _LOCAL_CACHE_AT and (now - _LOCAL_CACHE_AT) < ttl_seconds:
            return _LOCAL_CACHE_ROUTER
    router: ModelRouter | None = None
    try:
        from runtime.sensing.model_router.ollama_router import OllamaModelRouter

        candidate = OllamaModelRouter(auto_detect=True)
        if candidate.is_available():
            models = candidate.list_models()
            chat_models = [
                m.name
                for m in models
                if not any(
                    hint in m.name.lower()
                    for hint in ("embed", "bge", "nomic", "minilm", "gte", "e5")
                )
            ]
            if chat_models:
                candidate.default_model = chat_models[0]
                router = candidate
    except (ImportError, OSError, RuntimeError, ValueError) as exc:
        _LOG.debug("Local Ollama failover probe skipped: %s", exc)
    with _LOCAL_CACHE_LOCK:
        _LOCAL_CACHE_AT = now
        _LOCAL_CACHE_ROUTER = router
    return router


def _clone_for_local(request: ModelRequest, local: ModelRouter) -> ModelRequest:
    local_model = getattr(local, "default_model", None) or request.model
    return request.model_copy(update={"model": local_model})


def _catalog_signature() -> tuple[int, int] | None:
    try:
        from runtime.platform.process.paths import app_paths

        stat = app_paths().custom_models_path.stat()
    except (OSError, ImportError):
        return None
    return (stat.st_mtime_ns, stat.st_size)


def _build(prefer: str | None) -> ModelRouter:
    from runtime.sensing.model_router.models import UnconfiguredModelRouter
    from runtime.sensing.model_router.openai_router import (
        build_fallback_router_from_custom_models,
    )

    return build_fallback_router_from_custom_models(prefer) or UnconfiguredModelRouter()


class LiveCustomModelFallback(ModelRouter):
    """``build_fallback_router_from_custom_models`` that follows the catalog
    and automatically fails over to local Ollama on transient cloud outage."""

    provider_name = "custom"

    def __init__(
        self,
        prefer: str | None = None,
        *,
        build: Callable[[str | None], ModelRouter] = _build,
        signature: Callable[[], object] = _catalog_signature,
        local_fallback: Callable[[], ModelRouter | None] | None = None,
        enable_local_failover: bool = True,
    ) -> None:
        self._prefer = prefer
        self._build = build
        self._signature = signature
        self._local_fallback = (
            local_fallback if local_fallback is not None else _default_local_ollama_router
        )
        self._enable_local_failover = enable_local_failover
        self._lock = threading.Lock()
        self._seen: object = object()
        self._router: ModelRouter | None = None

    def current(self) -> ModelRouter:
        seen = self._signature()
        with self._lock:
            if self._router is None or seen != self._seen:
                self._router = self._build(self._prefer)
                self._seen = seen
            return self._router

    def _resolve_local_router(self, primary: ModelRouter) -> ModelRouter | None:
        if not self._enable_local_failover:
            return None
        try:
            local = self._local_fallback()
        except (OSError, RuntimeError, ValueError) as exc:
            _LOG.debug("Local failover resolver failed: %s", exc)
            return None
        if local is None or local is primary:
            return None
        return local

    @property
    def default_model(self) -> str | None:
        return getattr(self.current(), "default_model", None)

    def __getattr__(self, name: str) -> Any:
        # Capability probes (``supports_*``, ``base_url`` …) read the live
        # router, as they read the static one before.
        if name.startswith("_"):
            raise AttributeError(name)
        return getattr(self.current(), name)

    def call(self, request: ModelRequest) -> ModelResponse:
        primary = self.current()
        try:
            return primary.call(request)
        except Exception as exc:
            if not _is_transient_connectivity_error(exc):
                raise
            local = self._resolve_local_router(primary)
            if local is None:
                raise
            _LOG.warning(
                "Cloud model call failed (%s); failing over to local Ollama",
                type(exc).__name__,
            )
            resp = local.call(_clone_for_local(request, local))
            if hasattr(resp, "model_copy"):
                prov = str(getattr(resp, "provider", "") or "ollama")
                if "local_failover" not in prov:
                    resp = resp.model_copy(update={"provider": f"{prov}:local_failover"})
            return resp

    def call_stream(self, request: ModelRequest) -> Iterator[Any]:
        primary = self.current()
        yielded_any = False
        try:
            for chunk in primary.call_stream(request):
                yielded_any = True
                yield chunk
        except Exception as exc:
            if yielded_any or not _is_transient_connectivity_error(exc):
                raise
            local = self._resolve_local_router(primary)
            if local is None:
                raise
            _LOG.warning(
                "Cloud model stream failed before first chunk (%s); failing over to local Ollama",
                type(exc).__name__,
            )
            yield from local.call_stream(_clone_for_local(request, local))
