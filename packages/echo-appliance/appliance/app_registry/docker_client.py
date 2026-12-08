"""Docker Engine API 的最小客户端(unix socket / TCP)。

刻意不引入 docker-py:启动器只需要 list/start/stop 三个调用,
httpx(runtime 既有依赖)走 UDS 即可,少一个重型依赖。
"""

from __future__ import annotations

import os
import re
import stat
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urlsplit

import httpx

from appliance.app_registry.docker_hub_ops import (
    _HUB_APP_ID,
    _PLAN_ID,
    DOCKER_STORAGE_SCHEMA,
    HUB_MUTATION_TIMEOUT_SECONDS,
    read_hub_app_runtime,
    read_hub_storage_capacity,
    run_hub_mutation,
    stream_hub_app,
)
from appliance.app_registry.docker_sidecar_ops import (
    _DATA_COPY_PROVIDER_LABEL,
    _DATA_COPY_SCRIPT,
    _NAS_DIRECTORY_SCRIPT,
    _NAS_PROVIDER_LABEL,
    _SECRET_FILE_NAME,
    _VOLUME_NAME,
    container_stats as _sidecar_container_stats,
    copy_volume as _sidecar_copy_volume,
    create_container as _sidecar_create_container,
    create_network as _sidecar_create_network,
    create_volume as _sidecar_create_volume,
    data_copy_image as _sidecar_data_copy_image,
    ensure_nas_subdirectory as _sidecar_ensure_nas_subdirectory,
    inspect_container as _sidecar_inspect_container,
    inspect_volume as _sidecar_inspect_volume,
    nas_source as _sidecar_nas_source,
    pull_image_with_progress as _sidecar_pull_image_with_progress,
    remove_container as _sidecar_remove_container,
    remove_network as _sidecar_remove_network,
    remove_volume as _sidecar_remove_volume,
    rename_container as _sidecar_rename_container,
    require_nas_relative_path as _sidecar_require_nas_relative_path,
    require_network_name as _sidecar_require_network_name,
    require_volume_name as _sidecar_require_volume_name,
    secret_volume_helper as _sidecar_secret_volume_helper,
    validate_secret_files as _sidecar_validate_secret_files,
    verify_secret_files as _sidecar_verify_secret_files,
    verify_secret_volume as _sidecar_verify_secret_volume,
    wait_container as _sidecar_wait_container,
    write_secret_volume as _sidecar_write_secret_volume,
)
from appliance.hub.progress import HubProgressCallback

DEFAULT_SOCKET = "/var/run/docker.sock"
DOCKER_PROXY_CREDENTIAL = "echo.docker-proxy-token"
DOCKER_STOP_TIMEOUT_SECONDS = 120.0


class DockerUnavailable(RuntimeError):
    """Docker socket 不存在或 Engine API 不可达。"""


class DockerControlDenied(DockerUnavailable):
    """The narrow proxy refused control of a protected appliance container."""


class DockerConflict(DockerUnavailable):
    """The verified Docker operation no longer matches current engine state."""


def _validate_proxy_token(value: str) -> str:
    token = value.strip()
    if token and not 32 <= len(token) <= 512:
        raise DockerUnavailable("ECHO_DOCKER_PROXY_TOKEN must contain 32-512 characters")
    if token and re.fullmatch(r"[A-Za-z0-9._~-]+", token) is None:
        raise DockerUnavailable("ECHO_DOCKER_PROXY_TOKEN contains unsafe characters")
    return token


def configured_proxy_token(explicit: str | None = None) -> str:
    """Load the proxy secret from an explicit value, environment, or systemd credential.

    Raw Echo OS uses ``LoadCredential`` so the per-device secret never appears
    in a unit file or process argument. Compose keeps its existing environment
    contract. Explicit values remain useful for the proxy's tests and callers.
    """

    if explicit is not None:
        return _validate_proxy_token(str(explicit))
    environment_token = os.environ.get("ECHO_DOCKER_PROXY_TOKEN", "")
    if environment_token.strip():
        return _validate_proxy_token(environment_token)

    raw_directory = os.environ.get("CREDENTIALS_DIRECTORY", "").strip()
    if not raw_directory:
        return ""
    directory = Path(raw_directory)
    if not directory.is_absolute() or directory.is_symlink() or not directory.is_dir():
        raise DockerUnavailable("Docker proxy credentials directory is unsafe")
    credential = directory / DOCKER_PROXY_CREDENTIAL
    try:
        info = credential.lstat()
    except FileNotFoundError:
        return ""
    if (
        credential.is_symlink()
        or not stat.S_ISREG(info.st_mode)
        or info.st_mode & 0o022
        or not 32 <= info.st_size <= 512
    ):
        raise DockerUnavailable("Docker proxy credential is unsafe")
    try:
        token = credential.read_bytes().decode("ascii")
    except (OSError, UnicodeDecodeError) as exc:
        raise DockerUnavailable("Docker proxy credential cannot be read") from exc
    return _validate_proxy_token(token)


def _normalized_base_url(value: str | None) -> str | None:
    configured = str(value or "").strip()
    if not configured:
        return None
    parsed = urlsplit(configured)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
    ):
        raise DockerUnavailable(
            "ECHO_DOCKER_HOST must be an http(s) origin without credentials or a path"
        )
    return configured.rstrip("/")


class DockerClient:
    """同步客户端;FastAPI 路由经 anyio 线程池调用,不阻塞事件循环。

    ``base_url`` / ``ECHO_DOCKER_HOST`` 指定时走受限 HTTP 控制代理；否则走
    unix socket（仅供代理进程和显式本地开发，可用 ``ECHO_DOCKER_SOCK`` 覆盖）。
    """

    def __init__(
        self,
        socket_path: str | None = None,
        base_url: str | None = None,
        timeout: float = 5.0,
        allow_direct_socket: bool | None = None,
        proxy_token: str | None = None,
    ) -> None:
        self._socket_path = socket_path or os.environ.get("ECHO_DOCKER_SOCK") or DEFAULT_SOCKET
        configured_base = base_url if base_url is not None else os.environ.get("ECHO_DOCKER_HOST")
        self._base_url = _normalized_base_url(configured_base)
        self._timeout = timeout
        self._proxy_token = configured_proxy_token(proxy_token)
        self._allow_direct_socket = (
            os.environ.get("ECHO_APPLIANCE") != "1"
            if allow_direct_socket is None
            else allow_direct_socket
        )

    def _client(self) -> httpx.Client:
        if self._base_url:
            headers = {"X-Echo-Proxy-Token": self._proxy_token} if self._proxy_token else None
            return httpx.Client(
                base_url=self._base_url,
                timeout=self._timeout,
                headers=headers,
            )
        if not self._allow_direct_socket:
            raise DockerUnavailable(
                "direct Docker socket access is disabled in appliance mode; "
                "configure ECHO_DOCKER_HOST"
            )
        if not os.path.exists(self._socket_path):
            raise DockerUnavailable(f"docker socket not found: {self._socket_path}")
        transport = httpx.HTTPTransport(uds=self._socket_path)
        return httpx.Client(transport=transport, base_url="http://docker", timeout=self._timeout)

    def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        try:
            with self._client() as client:
                response = client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise DockerUnavailable("docker control endpoint is unreachable") from exc
        return response

    @staticmethod
    def _require_success(response: httpx.Response, allowed: set[int]) -> None:
        if response.status_code in allowed:
            return
        if response.status_code == 403:
            raise DockerControlDenied("protected appliance container cannot be controlled")
        if response.status_code == 409:
            raise DockerConflict("verified Docker operation conflicts with current engine state")
        raise DockerUnavailable(f"docker control endpoint returned HTTP {response.status_code}")

    def ping(self) -> bool:
        try:
            return self._request("GET", "/_ping").status_code == 200
        except DockerUnavailable:
            return False

    def list_containers(self, include_stopped: bool = True) -> list[dict[str, Any]]:
        response = self._request(
            "GET",
            "/containers/json",
            params={"all": "true" if include_stopped else "false"},
        )
        self._require_success(response, {200})
        try:
            payload = response.json()
        except ValueError as exc:
            raise DockerUnavailable("docker control endpoint returned invalid JSON") from exc
        if not isinstance(payload, list):
            raise DockerUnavailable("unexpected /containers/json payload")
        return payload

    def hub_storage_capacity(self) -> dict[str, Any]:
        return read_hub_storage_capacity(self)

    def hub_app_runtime(self, app_id: str) -> dict[str, Any]:
        return read_hub_app_runtime(self, app_id)

    def docker_root_dir(self) -> str:
        """Read DockerRootDir for the privileged proxy's local consistency check only."""

        response = self._request("GET", "/info")
        self._require_success(response, {200})
        try:
            payload = response.json()
        except ValueError as exc:
            raise DockerUnavailable("Docker info returned invalid JSON") from exc
        raw = payload.get("DockerRootDir") if isinstance(payload, dict) else None
        if not isinstance(raw, str) or not 1 <= len(raw) <= 512 or "\x00" in raw:
            raise DockerUnavailable("Docker info omitted its data root")
        path = PurePosixPath(raw)
        if not path.is_absolute() or ".." in path.parts or str(path) != raw or raw == "/":
            raise DockerUnavailable("Docker info returned an unsafe data root")
        return raw

    def start(self, container_id: str) -> None:
        response = self._request("POST", f"/containers/{container_id}/start")
        # 304 = already started — treat as success for launcher purposes.
        self._require_success(response, {204, 304})

    def stop(self, container_id: str) -> None:
        response = self._request(
            "POST",
            f"/containers/{container_id}/stop",
            timeout=DOCKER_STOP_TIMEOUT_SECONDS,
        )
        self._require_success(response, {204, 304})

    def install_hub_app(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
    ) -> dict[str, Any]:
        """Ask the bounded proxy to install one catalog-defined Hub app.

        The payload contains identities only.  Image, ports, volumes and
        environment are independently resolved by the privileged proxy from
        its own trusted catalog; callers cannot submit Docker configuration.
        """

        return run_hub_mutation(
            self,
            "install",
            "installer",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            allowed_codes={200, 201},
            identity_label="invalid Hub install identity",
        )

    def install_hub_app_with_progress(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
        progress: HubProgressCallback,
    ) -> dict[str, Any]:
        return self._stream_hub_app(
            "install",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            progress=progress,
        )

    def uninstall_hub_app(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
    ) -> dict[str, Any]:
        """Remove one verified Hub container while retaining all data volumes."""

        return run_hub_mutation(
            self,
            "uninstall",
            "uninstaller",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            allowed_codes={200},
            identity_label="invalid Hub uninstall identity",
        )

    def uninstall_hub_app_with_progress(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
        progress: HubProgressCallback,
    ) -> dict[str, Any]:
        return self._stream_hub_app(
            "uninstall",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            progress=progress,
        )

    def update_hub_app(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
    ) -> dict[str, Any]:
        """Replace one verified Hub container while retaining its data volumes."""

        return run_hub_mutation(
            self,
            "update",
            "updater",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            allowed_codes={200},
            identity_label="invalid Hub update identity",
        )

    def update_hub_app_with_progress(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
        progress: HubProgressCallback,
    ) -> dict[str, Any]:
        return self._stream_hub_app(
            "update",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            progress=progress,
        )

    def _control_hub_app(
        self,
        operation: str,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
    ) -> dict[str, Any]:
        if operation not in {"start", "stop", "restart"}:
            raise DockerUnavailable("invalid Hub control operation")
        return run_hub_mutation(
            self,
            operation,
            "controller",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            allowed_codes={200},
            identity_label="invalid Hub control identity",
        )

    def start_hub_app(self, app_id: str, *, plan_id: str, catalog_digest: str) -> dict[str, Any]:
        return self._control_hub_app(
            "start", app_id, plan_id=plan_id, catalog_digest=catalog_digest
        )

    def stop_hub_app(self, app_id: str, *, plan_id: str, catalog_digest: str) -> dict[str, Any]:
        return self._control_hub_app("stop", app_id, plan_id=plan_id, catalog_digest=catalog_digest)

    def restart_hub_app(self, app_id: str, *, plan_id: str, catalog_digest: str) -> dict[str, Any]:
        return self._control_hub_app(
            "restart", app_id, plan_id=plan_id, catalog_digest=catalog_digest
        )

    def start_hub_app_with_progress(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
        progress: HubProgressCallback,
    ) -> dict[str, Any]:
        return self._stream_hub_app(
            "start",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            progress=progress,
        )

    def stop_hub_app_with_progress(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
        progress: HubProgressCallback,
    ) -> dict[str, Any]:
        return self._stream_hub_app(
            "stop",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            progress=progress,
        )

    def restart_hub_app_with_progress(
        self,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
        progress: HubProgressCallback,
    ) -> dict[str, Any]:
        return self._stream_hub_app(
            "restart",
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            progress=progress,
        )

    def _stream_hub_app(
        self,
        operation: str,
        app_id: str,
        *,
        plan_id: str,
        catalog_digest: str,
        progress: HubProgressCallback,
    ) -> dict[str, Any]:
        return stream_hub_app(
            self,
            operation,
            app_id,
            plan_id=plan_id,
            catalog_digest=catalog_digest,
            progress=progress,
        )

    # The methods below are used only by the privileged, catalog-verifying
    # sidecar.  They are not forwarded as HTTP routes to the main Echo process.
    def pull_image(self, image: str) -> None:
        self.pull_image_with_progress(image, None)

    def pull_image_with_progress(
        self,
        image: str,
        progress: HubProgressCallback | None,
    ) -> None:
        _sidecar_pull_image_with_progress(self, image, progress)

    def inspect_container(self, container_id: str) -> dict[str, Any] | None:
        return _sidecar_inspect_container(self, container_id)

    def container_stats(self, container_id: str) -> dict[str, Any]:
        return _sidecar_container_stats(self, container_id)

    def inspect_volume(self, name: str) -> dict[str, Any] | None:
        return _sidecar_inspect_volume(self, name)

    def create_volume(self, name: str, *, labels: dict[str, str]) -> bool:
        return _sidecar_create_volume(self, name, labels=labels)

    def create_network(
        self,
        name: str,
        *,
        internal: bool,
        labels: dict[str, str],
    ) -> bool:
        return _sidecar_create_network(self, name, internal=internal, labels=labels)

    def remove_network(self, name: str) -> None:
        _sidecar_remove_network(self, name)

    def write_secret_volume(self, volume: str, files: dict[str, bytes]) -> None:
        _sidecar_write_secret_volume(self, volume, files)

    def verify_secret_volume(self, volume: str, file_names: tuple[str, ...]) -> None:
        _sidecar_verify_secret_volume(self, volume, file_names)

    def ensure_nas_subdirectory(self, relative_path: str) -> str:
        return _sidecar_ensure_nas_subdirectory(self, relative_path)

    def create_container(self, name: str, config: dict[str, Any]) -> str:
        return _sidecar_create_container(self, name, config)

    def remove_container(self, container_id: str, *, force: bool = False) -> None:
        _sidecar_remove_container(self, container_id, force=force)

    def rename_container(self, container_id: str, name: str) -> None:
        _sidecar_rename_container(self, container_id, name)

    def wait_container(self, container_id: str) -> int:
        return _sidecar_wait_container(self, container_id)

    def remove_volume(self, name: str) -> None:
        _sidecar_remove_volume(self, name)

    def snapshot_volume(
        self,
        source: str,
        backup: str,
        *,
        labels: dict[str, str],
    ) -> None:
        self._require_volume_name(source)
        self._require_volume_name(backup)
        self.create_volume(backup, labels=labels)
        self._copy_volume(source, backup, clear_destination=True)

    def restore_volume(self, backup: str, destination: str) -> None:
        self._require_volume_name(backup)
        self._require_volume_name(destination)
        self._copy_volume(backup, destination, clear_destination=True)

    @staticmethod
    def _require_volume_name(name: str) -> None:
        _sidecar_require_volume_name(name)

    @staticmethod
    def _require_network_name(name: str) -> None:
        _sidecar_require_network_name(name)

    @staticmethod
    def _validate_secret_files(files: dict[str, bytes]) -> None:
        _sidecar_validate_secret_files(files)

    def _secret_volume_helper(self, volume: str) -> str:
        return _sidecar_secret_volume_helper(self, volume)

    def _verify_secret_files(self, helper_id: str, files: dict[str, bytes]) -> None:
        _sidecar_verify_secret_files(self, helper_id, files)

    def _data_copy_image(self) -> str:
        return _sidecar_data_copy_image(self)

    def _nas_source(self) -> str:
        return _sidecar_nas_source(self)

    @staticmethod
    def _require_nas_relative_path(relative_path: str) -> None:
        _sidecar_require_nas_relative_path(relative_path)

    def _copy_volume(
        self,
        source: str,
        destination: str,
        *,
        clear_destination: bool,
    ) -> None:
        _sidecar_copy_volume(self, source, destination, clear_destination=clear_destination)
