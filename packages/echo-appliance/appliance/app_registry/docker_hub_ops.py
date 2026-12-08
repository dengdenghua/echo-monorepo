"""Hub-app lifecycle and telemetry operations for DockerClient."""

from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Any

import httpx

from appliance.hub.progress import (
    HUB_STREAM_SCHEMA,
    HubProgressCallback,
    validate_hub_progress,
)
from appliance.hub.runtime import validate_hub_runtime

if TYPE_CHECKING:
    from appliance.app_registry.docker_client import DockerClient

_HUB_APP_ID = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
_PLAN_ID = re.compile(r"^[0-9a-f]{64}$")
DOCKER_STORAGE_SCHEMA = "echo.hub.docker-storage.v1"
HUB_MUTATION_TIMEOUT_SECONDS = 3600.0


def read_hub_storage_capacity(client: DockerClient) -> dict[str, Any]:
    """Read the proxy's sanitized Docker data-filesystem capacity contract."""
    from appliance.app_registry.docker_client import DockerUnavailable

    response = client._request("GET", "/hub/storage")
    client._require_success(response, {200})
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable("Docker storage endpoint returned invalid JSON") from exc
    if not isinstance(payload, dict) or set(payload) != {
        "schema",
        "status",
        "totalBytes",
        "freeBytes",
        "usedPercent",
    }:
        raise DockerUnavailable("Docker storage endpoint returned an invalid result")
    status = payload.get("status")
    total = payload.get("totalBytes")
    free = payload.get("freeBytes")
    used_percent = payload.get("usedPercent")
    if payload.get("schema") != DOCKER_STORAGE_SCHEMA or status not in {
        "observed",
        "unavailable",
        "mismatch",
    }:
        raise DockerUnavailable("Docker storage endpoint returned an invalid result")
    if status == "observed":
        if (
            not isinstance(total, int)
            or isinstance(total, bool)
            or total <= 0
            or not isinstance(free, int)
            or isinstance(free, bool)
            or not 0 <= free <= total
            or not isinstance(used_percent, (int, float))
            or isinstance(used_percent, bool)
            or not 0 <= used_percent <= 100
        ):
            raise DockerUnavailable("Docker storage endpoint returned invalid capacity")
    elif total is not None or free is not None or used_percent is not None:
        raise DockerUnavailable("Docker storage endpoint leaked unverified capacity")
    return payload


def read_hub_app_runtime(client: DockerClient, app_id: str) -> dict[str, Any]:
    """Read one catalog-owned app's sanitized sidecar health projection."""
    from appliance.app_registry.docker_client import DockerUnavailable

    if _HUB_APP_ID.fullmatch(app_id) is None:
        raise DockerUnavailable("invalid Hub app id")
    if client._base_url is None:
        # The privileged proxy owns the Unix-socket client itself. Asking
        # Docker Engine for our proxy-only route would always return 404
        # and make every plan-bound lifecycle operation fail closed.
        from appliance.hub.catalog import HubCatalog
        from appliance.hub.runtime import HubRuntimeInspector

        try:
            runtime = HubRuntimeInspector(HubCatalog.load(), client).inspect(app_id)
            return validate_hub_runtime(runtime)
        except (KeyError, OSError, RuntimeError, ValueError) as exc:
            raise DockerUnavailable("Hub runtime inspection is unavailable") from exc
    response = client._request("GET", f"/hub/apps/{app_id}/runtime")
    client._require_success(response, {200})
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable("Hub runtime endpoint returned invalid JSON") from exc
    try:
        return validate_hub_runtime(payload)
    except ValueError as exc:
        raise DockerUnavailable("Hub runtime endpoint returned an invalid result") from exc


def run_hub_mutation(
    client: DockerClient,
    operation: str,
    noun: str,
    app_id: str,
    *,
    plan_id: str,
    catalog_digest: str,
    allowed_codes: set[int],
    identity_label: str,
) -> dict[str, Any]:
    from appliance.app_registry.docker_client import DockerUnavailable

    if _HUB_APP_ID.fullmatch(app_id) is None:
        raise DockerUnavailable("invalid Hub app id")
    if _PLAN_ID.fullmatch(plan_id) is None or _PLAN_ID.fullmatch(catalog_digest) is None:
        raise DockerUnavailable(identity_label)
    response = client._request(
        "POST",
        f"/hub/apps/{app_id}/{operation}",
        json={"planId": plan_id, "catalogDigest": catalog_digest},
        timeout=HUB_MUTATION_TIMEOUT_SECONDS,
    )
    client._require_success(response, allowed_codes)
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable(f"Hub {noun} returned invalid JSON") from exc
    if (
        not isinstance(payload, dict)
        or payload.get("schema") != f"echo.hub.{operation}-result.v1"
    ):
        raise DockerUnavailable(f"Hub {noun} returned an invalid result")
    return payload


def stream_hub_app(
    client: DockerClient,
    operation: str,
    app_id: str,
    *,
    plan_id: str,
    catalog_digest: str,
    progress: HubProgressCallback,
) -> dict[str, Any]:
    from appliance.app_registry.docker_client import (
        DockerConflict,
        DockerControlDenied,
        DockerUnavailable,
    )

    if operation not in {"install", "update", "uninstall", "start", "stop", "restart"}:
        raise DockerUnavailable("invalid Hub operation")
    if _HUB_APP_ID.fullmatch(app_id) is None:
        raise DockerUnavailable("invalid Hub app id")
    if _PLAN_ID.fullmatch(plan_id) is None or _PLAN_ID.fullmatch(catalog_digest) is None:
        raise DockerUnavailable("invalid Hub operation identity")
    timeout = httpx.Timeout(
        connect=client._timeout,
        read=None,
        write=client._timeout,
        pool=client._timeout,
    )
    expected_schema = f"echo.hub.{operation}-result.v1"
    result: dict[str, Any] | None = None
    try:
        with (
            client._client() as http_client,
            http_client.stream(
                "POST",
                f"/hub/apps/{app_id}/{operation}/stream",
                json={"planId": plan_id, "catalogDigest": catalog_digest},
                timeout=timeout,
            ) as response,
        ):
            client._require_success(response, {200})
            for line in response.iter_lines():
                if not line or len(line.encode("utf-8")) > 256 * 1024:
                    continue
                try:
                    envelope = json.loads(line)
                except json.JSONDecodeError as exc:
                    raise DockerUnavailable(
                        "Hub operation stream returned invalid JSON"
                    ) from exc
                if (
                    not isinstance(envelope, dict)
                    or envelope.get("schema") != HUB_STREAM_SCHEMA
                ):
                    raise DockerUnavailable("Hub operation stream returned an invalid event")
                event_type = envelope.get("type")
                if event_type == "progress" and set(envelope) == {
                    "schema",
                    "type",
                    "progress",
                }:
                    progress(validate_hub_progress(envelope.get("progress")))
                elif event_type == "result" and set(envelope) == {
                    "schema",
                    "type",
                    "result",
                }:
                    candidate = envelope.get("result")
                    if (
                        not isinstance(candidate, dict)
                        or candidate.get("schema") != expected_schema
                    ):
                        raise DockerUnavailable(
                            "Hub operation stream returned an invalid result"
                        )
                    result = candidate
                elif event_type == "error" and set(envelope) == {
                    "schema",
                    "type",
                    "code",
                }:
                    code = envelope.get("code")
                    if code == "CONFLICT":
                        raise DockerConflict(
                            "verified Docker operation conflicts with current engine state"
                        )
                    if code == "DENIED":
                        raise DockerControlDenied("Hub operation was denied")
                    raise DockerUnavailable("Hub installer is unavailable")
                else:
                    raise DockerUnavailable("Hub operation stream returned an invalid event")
    except httpx.HTTPError as exc:
        raise DockerUnavailable("docker control endpoint is unreachable") from exc
    if result is None:
        raise DockerUnavailable("Hub operation stream ended before its result")
    return result
