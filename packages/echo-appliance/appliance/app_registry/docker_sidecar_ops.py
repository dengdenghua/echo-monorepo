"""Privileged sidecar container, volume, network, secret, and NAS helpers for DockerClient."""

from __future__ import annotations

import contextlib
import io
import json
import os
import re
import secrets
import tarfile
from typing import TYPE_CHECKING, Any

import httpx

from appliance.app_registry.docker_hub_ops import _HUB_APP_ID
from appliance.hub.progress import HubProgressCallback, hub_progress

if TYPE_CHECKING:
    from appliance.app_registry.docker_client import DockerClient

_VOLUME_NAME = re.compile(r"^[a-z0-9][a-z0-9_.-]{0,254}$")
_SECRET_FILE_NAME = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
_DATA_COPY_PROVIDER_LABEL = "sh.echo.hub.data-copy-provider"
_NAS_PROVIDER_LABEL = "sh.echo.hub.nas-provider"
_DATA_COPY_SCRIPT = """\
import os
import shutil
import subprocess

destination = "/destination"
if os.environ.get("ECHO_CLEAR_DESTINATION") == "1":
    for entry in os.scandir(destination):
        path = entry.path
        if entry.is_dir(follow_symlinks=False):
            shutil.rmtree(path)
        else:
            os.unlink(path)
subprocess.run(["/bin/cp", "-a", "/source/.", "/destination/"], check=True)
"""
_NAS_DIRECTORY_SCRIPT = """\
import os
import sys

root_fd = os.open("/nas", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
try:
    current_fd = root_fd
    for segment in sys.argv[1].split("/"):
        created = False
        try:
            os.mkdir(segment, mode=0o770, dir_fd=current_fd)
            created = True
        except FileExistsError:
            pass
        next_fd = os.open(
            segment,
            os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
            dir_fd=current_fd,
        )
        if created:
            parent = os.fstat(current_fd)
            os.fchown(next_fd, parent.st_uid, parent.st_gid)
            os.fchmod(next_fd, 0o770)
        if current_fd != root_fd:
            os.close(current_fd)
        current_fd = next_fd
    if current_fd != root_fd:
        os.close(current_fd)
finally:
    os.close(root_fd)
"""


def pull_image_with_progress(
    client: DockerClient,
    image: str,
    progress: HubProgressCallback | None,
) -> None:
    from appliance.app_registry.docker_client import DockerUnavailable

    timeout = httpx.Timeout(
        connect=client._timeout,
        read=None,
        write=client._timeout,
        pool=client._timeout,
    )
    layers: set[str] = set()
    completed: set[str] = set()
    last_reported: tuple[int, int] | None = None
    try:
        with (
            client._client() as http_client,
            http_client.stream(
                "POST",
                "/images/create",
                params={"fromImage": image},
                timeout=timeout,
            ) as response,
        ):
            client._require_success(response, {200})
            for line in response.iter_lines():
                if not line or len(line.encode("utf-8")) > 64 * 1024:
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError as exc:
                    raise DockerUnavailable("Docker image pull returned invalid JSON") from exc
                if not isinstance(event, dict):
                    raise DockerUnavailable("Docker image pull returned an invalid event")
                if event.get("error"):
                    raise DockerUnavailable("Docker image pull failed")
                layer_id = event.get("id")
                status = event.get("status")
                if (
                    isinstance(layer_id, str)
                    and re.fullmatch(r"[0-9a-f]{6,64}", layer_id) is not None
                    and isinstance(status, str)
                ):
                    layers.add(layer_id)
                    if status in {"Already exists", "Pull complete"}:
                        completed.add(layer_id)
                    current_state = (min(len(completed), len(layers)), len(layers))
                    if progress is not None and current_state != last_reported:
                        progress(
                            hub_progress(
                                "pulling",
                                "pulling-image",
                                completed=current_state[0],
                                total=current_state[1],
                                unit="layers",
                            )
                        )
                        last_reported = current_state
    except httpx.HTTPError as exc:
        raise DockerUnavailable("docker control endpoint is unreachable") from exc
    if progress is not None:
        if layers:
            if last_reported != (len(layers), len(layers)):
                progress(
                    hub_progress(
                        "pulling",
                        "pulling-image",
                        completed=len(layers),
                        total=len(layers),
                        unit="layers",
                    )
                )
        else:
            progress(
                hub_progress(
                    "pulling",
                    "pulling-image",
                    completed=1,
                    total=1,
                    unit="images",
                )
            )


def inspect_container(client: DockerClient, container_id: str) -> dict[str, Any] | None:
    from appliance.app_registry.docker_client import DockerUnavailable

    response = client._request("GET", f"/containers/{container_id}/json")
    if response.status_code == 404:
        return None
    client._require_success(response, {200})
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable("Docker inspect returned invalid JSON") from exc
    if not isinstance(payload, dict):
        raise DockerUnavailable("Docker inspect returned an invalid result")
    return payload


def container_stats(client: DockerClient, container_id: str) -> dict[str, Any]:
    """Read one-shot raw stats inside the privileged sidecar only."""
    from appliance.app_registry.docker_client import DockerUnavailable

    response = client._request(
        "GET",
        f"/containers/{container_id}/stats",
        params={"stream": "false"},
    )
    client._require_success(response, {200})
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable("Docker stats returned invalid JSON") from exc
    if not isinstance(payload, dict):
        raise DockerUnavailable("Docker stats returned an invalid result")
    return payload


def require_volume_name(name: str) -> None:
    from appliance.app_registry.docker_client import DockerUnavailable

    if _VOLUME_NAME.fullmatch(name) is None:
        raise DockerUnavailable("invalid Docker volume name")


def require_network_name(name: str) -> None:
    from appliance.app_registry.docker_client import DockerUnavailable

    if _VOLUME_NAME.fullmatch(name) is None:
        raise DockerUnavailable("invalid Docker network name")


def validate_secret_files(files: dict[str, bytes]) -> None:
    from appliance.app_registry.docker_client import DockerUnavailable

    if not isinstance(files, dict) or not 1 <= len(files) <= 32:
        raise DockerUnavailable("Hub secret file set is invalid")
    for name, content in files.items():
        if (
            _SECRET_FILE_NAME.fullmatch(str(name)) is None
            or not isinstance(content, bytes)
            or not 1 <= len(content) <= 512
            or b"\x00" in content
        ):
            raise DockerUnavailable("Hub secret file is invalid")


def require_nas_relative_path(relative_path: str) -> None:
    from appliance.app_registry.docker_client import DockerUnavailable

    if not isinstance(relative_path, str) or not 1 <= len(relative_path) <= 192:
        raise DockerUnavailable("invalid Hub NAS data path")
    parts = relative_path.split("/")
    if (
        not 1 <= len(parts) <= 4
        or "/".join(parts) != relative_path
        or any(_HUB_APP_ID.fullmatch(part) is None for part in parts)
    ):
        raise DockerUnavailable("invalid Hub NAS data path")


def inspect_volume(client: DockerClient, name: str) -> dict[str, Any] | None:
    from appliance.app_registry.docker_client import DockerUnavailable

    require_volume_name(name)
    response = client._request("GET", f"/volumes/{name}")
    if response.status_code == 404:
        return None
    client._require_success(response, {200})
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable("Docker volume inspect returned invalid JSON") from exc
    if not isinstance(payload, dict):
        raise DockerUnavailable("Docker volume inspect returned an invalid result")
    return payload


def create_volume(client: DockerClient, name: str, *, labels: dict[str, str]) -> bool:
    from appliance.app_registry.docker_client import DockerControlDenied, DockerUnavailable

    require_volume_name(name)
    existing = client._request("GET", f"/volumes/{name}")
    if existing.status_code == 200:
        try:
            payload = existing.json()
        except ValueError as exc:
            raise DockerUnavailable("Docker volume inspect returned invalid JSON") from exc
        existing_labels = payload.get("Labels") if isinstance(payload, dict) else None
        if not isinstance(existing_labels, dict) or any(
            existing_labels.get(key) != value for key, value in labels.items()
        ):
            raise DockerControlDenied(
                "existing Hub data volume does not belong to this verified install plan"
            )
        return False
    if existing.status_code != 404:
        client._require_success(existing, {200})
    response = client._request(
        "POST",
        "/volumes/create",
        json={"Name": name, "Driver": "local", "Labels": labels},
    )
    client._require_success(response, {201})
    return True


def create_network(
    client: DockerClient,
    name: str,
    *,
    internal: bool,
    labels: dict[str, str],
) -> bool:
    from appliance.app_registry.docker_client import DockerControlDenied, DockerUnavailable

    require_network_name(name)
    existing = client._request("GET", f"/networks/{name}")
    if existing.status_code == 200:
        try:
            payload = existing.json()
        except ValueError as exc:
            raise DockerUnavailable("Docker network inspect returned invalid JSON") from exc
        existing_labels = payload.get("Labels") if isinstance(payload, dict) else None
        if (
            not isinstance(payload, dict)
            or payload.get("Driver") != "bridge"
            or payload.get("Internal") is not internal
            or not isinstance(existing_labels, dict)
            or any(existing_labels.get(key) != value for key, value in labels.items())
        ):
            raise DockerControlDenied(
                "existing Hub network does not belong to this verified install plan"
            )
        return False
    if existing.status_code != 404:
        client._require_success(existing, {200})
    response = client._request(
        "POST",
        "/networks/create",
        json={
            "Name": name,
            "Driver": "bridge",
            "Internal": internal,
            "Attachable": False,
            "CheckDuplicate": True,
            "Labels": labels,
        },
    )
    client._require_success(response, {201})
    return True


def remove_network(client: DockerClient, name: str) -> None:
    require_network_name(name)
    response = client._request("DELETE", f"/networks/{name}")
    client._require_success(response, {204, 404})


def write_secret_volume(
    client: DockerClient, volume: str, files: dict[str, bytes]
) -> None:
    """Write bounded generated secrets without placing values in container config."""

    require_volume_name(volume)
    validate_secret_files(files)
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w", format=tarfile.USTAR_FORMAT) as output:
        for name, content in sorted(files.items()):
            member = tarfile.TarInfo(name=name)
            member.size = len(content)
            member.mode = 0o444
            member.uid = 0
            member.gid = 0
            member.mtime = 0
            output.addfile(member, io.BytesIO(content))
    helper_id = client._secret_volume_helper(volume)
    try:
        response = client._request(
            "PUT",
            f"/containers/{helper_id}/archive",
            params={"path": "/secrets"},
            headers={"Content-Type": "application/x-tar"},
            content=archive.getvalue(),
        )
        client._require_success(response, {200})
        client._verify_secret_files(helper_id, files)
    finally:
        client.remove_container(helper_id, force=True)


def verify_secret_volume(
    client: DockerClient, volume: str, file_names: tuple[str, ...]
) -> None:
    require_volume_name(volume)
    files = {name: b"x" for name in file_names}
    validate_secret_files(files)
    helper_id = client._secret_volume_helper(volume)
    try:
        client._verify_secret_files(helper_id, files)
    finally:
        client.remove_container(helper_id, force=True)


def ensure_nas_subdirectory(client: DockerClient, relative_path: str) -> str:
    from appliance.app_registry.docker_client import DockerUnavailable

    require_nas_relative_path(relative_path)
    nas_source = client._nas_source()
    helper_id: str | None = None
    try:
        helper_id = client.create_container(
            f"echo-hub-nas-dir-{secrets.token_hex(8)}",
            {
                "Image": client._data_copy_image(),
                "Entrypoint": ["python", "-c"],
                "Cmd": [_NAS_DIRECTORY_SCRIPT, relative_path],
                "Labels": {
                    "sh.echo.hub.managed": "true",
                    "sh.echo.hub.role": "nas-directory-helper",
                    "sh.echo.hide": "1",
                    "sh.echo.control-protected": "true",
                },
                "NetworkDisabled": True,
                "HostConfig": {
                    "Mounts": [
                        {
                            "Type": "bind",
                            "Source": nas_source,
                            "Target": "/nas",
                            "ReadOnly": False,
                            "BindOptions": {"Propagation": "rprivate"},
                        }
                    ],
                    "NetworkMode": "none",
                    "CapDrop": ["ALL"],
                    "CapAdd": ["CHOWN", "DAC_OVERRIDE", "FOWNER"],
                    "SecurityOpt": ["no-new-privileges"],
                    "ReadonlyRootfs": True,
                    "PidsLimit": 16,
                    "Memory": 67108864,
                    "Init": True,
                },
            },
        )
        client.start(helper_id)
        if client.wait_container(helper_id) != 0:
            raise DockerUnavailable("Hub NAS data directory preparation failed")
    finally:
        if helper_id is not None:
            client.remove_container(helper_id, force=True)
    return f"{nas_source.rstrip('/')}/{relative_path}"


def create_container(client: DockerClient, name: str, config: dict[str, Any]) -> str:
    from appliance.app_registry.docker_client import DockerUnavailable

    response = client._request(
        "POST", "/containers/create", params={"name": name}, json=config
    )
    client._require_success(response, {201})
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable("Docker create returned invalid JSON") from exc
    container_id = str(payload.get("Id") or "") if isinstance(payload, dict) else ""
    if not 12 <= len(container_id) <= 64 or re.fullmatch(r"[0-9a-f]+", container_id) is None:
        raise DockerUnavailable("Docker create returned an invalid container id")
    return container_id


def remove_container(client: DockerClient, container_id: str, *, force: bool = False) -> None:
    response = client._request(
        "DELETE",
        f"/containers/{container_id}",
        params={"force": "true" if force else "false", "v": "false"},
    )
    client._require_success(response, {204, 404})


def rename_container(client: DockerClient, container_id: str, name: str) -> None:
    from appliance.app_registry.docker_client import DockerUnavailable

    if re.fullmatch(r"[a-z0-9][a-z0-9_.-]{0,127}", name) is None:
        raise DockerUnavailable("invalid Docker container name")
    response = client._request(
        "POST",
        f"/containers/{container_id}/rename",
        params={"name": name},
    )
    client._require_success(response, {204})


def wait_container(client: DockerClient, container_id: str) -> int:
    from appliance.app_registry.docker_client import DockerUnavailable

    response = client._request(
        "POST",
        f"/containers/{container_id}/wait",
        params={"condition": "not-running"},
        timeout=3600.0,
    )
    client._require_success(response, {200})
    try:
        payload = response.json()
    except ValueError as exc:
        raise DockerUnavailable("Docker wait returned invalid JSON") from exc
    status_code = payload.get("StatusCode") if isinstance(payload, dict) else None
    if not isinstance(status_code, int) or isinstance(status_code, bool):
        raise DockerUnavailable("Docker wait returned an invalid status")
    return status_code


def remove_volume(client: DockerClient, name: str) -> None:
    require_volume_name(name)
    response = client._request(
        "DELETE",
        f"/volumes/{name}",
        params={"force": "false"},
    )
    client._require_success(response, {204, 404})


def secret_volume_helper(client: DockerClient, volume: str) -> str:
    helper_id = client.create_container(
        f"echo-hub-secret-{secrets.token_hex(8)}",
        {
            "Image": client._data_copy_image(),
            "Entrypoint": ["python", "-c"],
            "Cmd": ["import time; time.sleep(300)"],
            "Labels": {
                "sh.echo.hub.managed": "true",
                "sh.echo.hub.role": "secret-volume-helper",
                "sh.echo.hide": "1",
                "sh.echo.control-protected": "true",
            },
            "NetworkDisabled": True,
            "HostConfig": {
                "Mounts": [
                    {
                        "Type": "volume",
                        "Source": volume,
                        "Target": "/secrets",
                        "ReadOnly": False,
                    }
                ],
                "NetworkMode": "none",
                "CapDrop": ["ALL"],
                "SecurityOpt": ["no-new-privileges"],
                "ReadonlyRootfs": True,
                "PidsLimit": 16,
                "Memory": 67108864,
                "Init": True,
            },
        },
    )
    try:
        client.start(helper_id)
    except Exception:
        with contextlib.suppress(Exception):
            client.remove_container(helper_id, force=True)
        raise
    return helper_id


def verify_secret_files(
    client: DockerClient, helper_id: str, files: dict[str, bytes]
) -> None:
    for name in files:
        response = client._request(
            "HEAD",
            f"/containers/{helper_id}/archive",
            params={"path": f"/secrets/{name}"},
        )
        client._require_success(response, {200})


def data_copy_image(client: DockerClient) -> str:
    from appliance.app_registry.docker_client import DockerUnavailable

    own_id = str(os.environ.get("HOSTNAME") or "").strip().lower()
    if re.fullmatch(r"[0-9a-f]{12,64}", own_id) is None:
        raise DockerUnavailable("Hub data-copy provider identity is unavailable")
    for container in client.list_containers(include_stopped=True):
        container_id = str(container.get("Id") or "").lower()
        labels = container.get("Labels") or {}
        names = container.get("Names") or []
        image_id = str(container.get("ImageID") or "").lower()
        if (
            isinstance(labels, dict)
            and isinstance(names, list)
            and container_id.startswith(own_id)
            and labels.get(_DATA_COPY_PROVIDER_LABEL) == "true"
            and labels.get("sh.echo.control-protected") == "true"
            and "/echo-docker-control" in names
            and re.fullmatch(r"sha256:[0-9a-f]{64}", image_id) is not None
        ):
            return image_id
    raise DockerUnavailable("trusted Hub data-copy provider is unavailable")


def nas_source(client: DockerClient) -> str:
    from appliance.app_registry.docker_client import DockerUnavailable

    providers: list[str] = []
    for container in client.list_containers(include_stopped=True):
        labels = container.get("Labels") or {}
        names = container.get("Names") or []
        if (
            not isinstance(labels, dict)
            or not isinstance(names, list)
            or labels.get(_NAS_PROVIDER_LABEL) != "true"
            or labels.get("sh.echo.control-protected") != "true"
            or "/echo-os" not in names
        ):
            continue
        mounts = [
            mount
            for mount in container.get("Mounts") or []
            if isinstance(mount, dict) and mount.get("Destination") == "/data/nas"
        ]
        if len(mounts) != 1 or mounts[0].get("Type") != "bind":
            continue
        source = str(mounts[0].get("Source") or "")
        if source.startswith("/") and source != "/" and "\x00" not in source:
            providers.append(source.rstrip("/"))
    if len(providers) != 1:
        raise DockerUnavailable("trusted Hub NAS data provider is unavailable")
    return providers[0]


def copy_volume(
    client: DockerClient,
    source: str,
    destination: str,
    *,
    clear_destination: bool,
) -> None:
    from appliance.app_registry.docker_client import DockerUnavailable

    helper_id: str | None = None
    try:
        helper_id = client.create_container(
            f"echo-hub-copy-{secrets.token_hex(8)}",
            {
                "Image": client._data_copy_image(),
                "Entrypoint": ["python", "-c"],
                "Cmd": [_DATA_COPY_SCRIPT],
                "Env": [f"ECHO_CLEAR_DESTINATION={'1' if clear_destination else '0'}"],
                "Labels": {
                    "sh.echo.hub.managed": "true",
                    "sh.echo.hub.role": "data-copy-helper",
                    "sh.echo.hide": "1",
                    "sh.echo.control-protected": "true",
                },
                "NetworkDisabled": True,
                "HostConfig": {
                    "Mounts": [
                        {
                            "Type": "volume",
                            "Source": source,
                            "Target": "/source",
                            "ReadOnly": True,
                        },
                        {
                            "Type": "volume",
                            "Source": destination,
                            "Target": "/destination",
                            "ReadOnly": False,
                        },
                    ],
                    "NetworkMode": "none",
                    "CapDrop": ["ALL"],
                    "CapAdd": ["CHOWN", "DAC_OVERRIDE", "FOWNER"],
                    "SecurityOpt": ["no-new-privileges"],
                    "ReadonlyRootfs": True,
                    "PidsLimit": 64,
                    "Memory": 268435456,
                    "Init": True,
                },
            },
        )
        client.start(helper_id)
        if client.wait_container(helper_id) != 0:
            raise DockerUnavailable("Hub data volume copy failed")
    finally:
        if helper_id is not None:
            client.remove_container(helper_id, force=True)
