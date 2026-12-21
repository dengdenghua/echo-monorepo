"""Tenant-owned MCP declarations shared by Settings and portable vaults."""

from __future__ import annotations

import hashlib
import json
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from runtime.platform.capabilities.tenant_context import use_capability_scope


class McpConfigPartition:
    """Keep the existing state dictionary stable for the health endpoint.

    Only declarations survive a restart. Active clients and trust approvals
    have separate lifecycles and are never created by restoring this file.
    """

    def __init__(self, state: dict[str, Any], root: Path | None = None) -> None:
        self.state = state
        self.root = root
        self.lock = threading.RLock()
        if root is not None and (root / "credentials.v1.json").is_file():
            from runtime.platform.connectors.credential_store import CredentialStore

            # The directory is already partitioned by the authenticated tenant.
            # Do not repartition by whichever operator is handling this request.
            with use_capability_scope(None):
                raw = CredentialStore(root).get_secret("runtime-mcp", "servers")
            if raw is None:
                raise RuntimeError("MCP configuration could not be decrypted")
            servers = json.loads(raw)
            if not isinstance(servers, dict) or not all(
                isinstance(v, dict) for v in servers.values()
            ):
                raise ValueError("Invalid persisted MCP configuration")
            # Explicit startup declarations take precedence over saved settings.
            self.state["mcp_servers"] = {**servers, **state.get("mcp_servers", {})}

    def replace(self, servers: dict[str, Any]) -> None:
        with self.lock:
            if self.root is not None:
                from runtime.platform.connectors.credential_store import CredentialStore

                with use_capability_scope(None):
                    CredentialStore(self.root).set_secret(
                        "runtime-mcp", "servers", json.dumps(servers, ensure_ascii=False)
                    )
            self.state["mcp_servers"] = servers


def config_partitions(
    initial: dict[str, Any], root: Path | None
) -> Callable[[str | None], McpConfigPartition]:
    """A standalone router stays in memory unless the host provides a directory."""
    partitions: dict[str | None, McpConfigPartition] = {}
    lock = threading.Lock()

    def resolve(tenant_id: str | None) -> McpConfigPartition:
        with lock:
            if tenant_id not in partitions:
                key = hashlib.sha256(tenant_id.encode()).hexdigest() if tenant_id else "local"
                partitions[tenant_id] = McpConfigPartition(
                    initial if tenant_id is None else {"mcp_servers": {}},
                    root / key if root is not None else None,
                )
            return partitions[tenant_id]

    return resolve
