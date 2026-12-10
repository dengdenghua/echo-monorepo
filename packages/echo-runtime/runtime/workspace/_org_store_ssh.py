"""SSH host / remote workspace binding persistence mixin for OrgStore."""

from __future__ import annotations

import re
import time
from typing import Any
from uuid import uuid4

from runtime.workspace.org import OrgSshBinding

_CONTROL_OR_SPACE_RE = re.compile(r"[\s\x00-\x1f\x7f]")
_UNSET: Any = object()


def _validate_host(host: str) -> str:
    clean = (host or "").strip()
    if not clean or clean.startswith("-") or _CONTROL_OR_SPACE_RE.search(clean):
        raise ValueError("host is invalid")
    return clean


def _validate_username(username: str) -> str:
    clean = (username or "").strip()
    if not clean:
        return ""
    if clean.startswith("-") or _CONTROL_OR_SPACE_RE.search(clean):
        raise ValueError("username is invalid")
    return clean


def _validate_port(port: int | None, *, default: int = 22) -> int:
    value = default if port is None else int(port)
    if value < 1 or value > 65535:
        raise ValueError("port must be between 1 and 65535")
    return value


def _validate_echo_port(port: int | None) -> int | None:
    if port is None or port == 0:
        return None
    value = int(port)
    if value < 1 or value > 65535:
        raise ValueError("echo_port must be between 1 and 65535")
    return value


def _binding_from_row(row: tuple[Any, ...]) -> OrgSshBinding:
    dept = row[8]
    chan = row[9]
    echo_port = row[11]
    return OrgSshBinding(
        id=str(row[0]),
        org_id=str(row[1]),
        name=str(row[2]),
        host=str(row[3]),
        port=int(row[4]),
        username=str(row[5] or ""),
        identity_file=str(row[6] or ""),
        workspace_path=str(row[7] or ""),
        department_id=str(dept) if dept else None,
        channel_id=str(chan) if chan else None,
        is_default=bool(row[10]),
        echo_port=int(echo_port) if echo_port is not None else None,
        last_status=str(row[12] or ""),
        last_detail=str(row[13] or ""),
        last_checked_at=float(row[14] or 0.0),
        created_by=str(row[15] or ""),
        created_at=float(row[16] or 0.0),
        updated_at=float(row[17] or 0.0),
    )


_SELECT_COLS = (
    "id, org_id, name, host, port, username, identity_file, workspace_path, "
    "department_id, channel_id, is_default, echo_port, last_status, last_detail, "
    "last_checked_at, created_by, created_at, updated_at"
)


class _OrgSshMixin:
    """CRUD and health tracking for organization SSH bindings."""

    def _validate_ssh_scope(
        self,
        conn: Any,
        org_id: str,
        department_id: str | None,
        channel_id: str | None,
    ) -> tuple[str | None, str | None]:
        clean_dept = (department_id or "").strip() or None
        clean_chan = (channel_id or "").strip() or None
        if clean_dept:
            row = conn.execute(
                "SELECT 1 FROM departments WHERE id=? AND org_id=?",
                (clean_dept, org_id),
            ).fetchone()
            if not row:
                raise ValueError(f"department {clean_dept!r} not in org {org_id!r}")
        if clean_chan:
            row = conn.execute(
                "SELECT 1 FROM channels WHERE id=? AND org_id=?",
                (clean_chan, org_id),
            ).fetchone()
            if not row:
                raise ValueError(f"channel {clean_chan!r} not in org {org_id!r}")
        return clean_dept, clean_chan

    def create_org_ssh_binding(
        self,
        org_id: str,
        *,
        name: str,
        host: str,
        port: int = 22,
        username: str = "",
        identity_file: str = "",
        workspace_path: str = "",
        department_id: str | None = None,
        channel_id: str | None = None,
        is_default: bool = False,
        echo_port: int | None = None,
        created_by: str = "",
        binding_id: str | None = None,
    ) -> OrgSshBinding:
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("name is required")
        clean_host = _validate_host(host)
        clean_port = _validate_port(port)
        clean_user = _validate_username(username)
        clean_identity = (identity_file or "").strip()
        clean_workspace = (workspace_path or "").strip()
        clean_echo_port = _validate_echo_port(echo_port)
        now = time.time()
        bid = binding_id or f"ssh_{uuid4().hex[:12]}"

        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            self._require_exists(conn, "organizations", "id", org_id)  # type: ignore[attr-defined]
            clean_dept, clean_chan = self._validate_ssh_scope(
                conn, org_id, department_id, channel_id
            )
            if is_default:
                conn.execute(
                    "UPDATE org_ssh_bindings SET is_default=0 WHERE org_id=?",
                    (org_id,),
                )
            conn.execute(
                f"INSERT INTO org_ssh_bindings ({_SELECT_COLS}) "  # nosec B608
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', 0.0, ?, ?, ?)",
                (
                    bid,
                    org_id,
                    clean_name,
                    clean_host,
                    clean_port,
                    clean_user,
                    clean_identity,
                    clean_workspace,
                    clean_dept,
                    clean_chan,
                    1 if is_default else 0,
                    clean_echo_port,
                    created_by,
                    now,
                    now,
                ),
            )
            row = conn.execute(
                f"SELECT {_SELECT_COLS} FROM org_ssh_bindings WHERE id=? AND org_id=?",  # nosec B608
                (bid, org_id),
            ).fetchone()
        assert row is not None
        return _binding_from_row(row)

    def list_org_ssh_bindings(self, org_id: str) -> list[OrgSshBinding]:
        if not org_id:
            return []
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            rows = conn.execute(
                f"SELECT {_SELECT_COLS} FROM org_ssh_bindings WHERE org_id=? "  # nosec B608
                "ORDER BY is_default DESC, created_at ASC, id ASC",
                (org_id,),
            ).fetchall()
        return [_binding_from_row(r) for r in rows]

    def get_org_ssh_binding(self, org_id: str, binding_id: str) -> OrgSshBinding | None:
        if not org_id or not binding_id:
            return None
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            row = conn.execute(
                f"SELECT {_SELECT_COLS} FROM org_ssh_bindings WHERE id=? AND org_id=?",  # nosec B608
                (binding_id, org_id),
            ).fetchone()
        return _binding_from_row(row) if row else None

    def update_org_ssh_binding(
        self,
        org_id: str,
        binding_id: str,
        *,
        name: Any = _UNSET,
        host: Any = _UNSET,
        port: Any = _UNSET,
        username: Any = _UNSET,
        identity_file: Any = _UNSET,
        workspace_path: Any = _UNSET,
        department_id: Any = _UNSET,
        channel_id: Any = _UNSET,
        is_default: Any = _UNSET,
        echo_port: Any = _UNSET,
    ) -> OrgSshBinding | None:
        if not org_id or not binding_id:
            return None
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            current_row = conn.execute(
                f"SELECT {_SELECT_COLS} FROM org_ssh_bindings WHERE id=? AND org_id=?",  # nosec B608
                (binding_id, org_id),
            ).fetchone()
            if not current_row:
                return None
            cur_obj = _binding_from_row(current_row)

            next_name = cur_obj.name if name is _UNSET else str(name or "").strip()
            if not next_name:
                raise ValueError("name is required")
            next_host = cur_obj.host if host is _UNSET else _validate_host(str(host or ""))
            next_port = cur_obj.port if port is _UNSET else _validate_port(port)
            next_user = (
                cur_obj.username
                if username is _UNSET
                else _validate_username(str(username or ""))
            )
            next_identity = (
                cur_obj.identity_file
                if identity_file is _UNSET
                else str(identity_file or "").strip()
            )
            next_workspace = (
                cur_obj.workspace_path
                if workspace_path is _UNSET
                else str(workspace_path or "").strip()
            )
            next_dept = (
                cur_obj.department_id
                if department_id is _UNSET
                else (str(department_id).strip() or None if department_id else None)
            )
            next_chan = (
                cur_obj.channel_id
                if channel_id is _UNSET
                else (str(channel_id).strip() or None if channel_id else None)
            )
            next_dept, next_chan = self._validate_ssh_scope(
                conn, org_id, next_dept, next_chan
            )
            next_default = cur_obj.is_default if is_default is _UNSET else bool(is_default)
            next_echo_port = (
                cur_obj.echo_port
                if echo_port is _UNSET
                else _validate_echo_port(echo_port)
            )
            now = time.time()
            if next_default:
                conn.execute(
                    "UPDATE org_ssh_bindings SET is_default=0 WHERE org_id=?",
                    (org_id,),
                )
            conn.execute(
                "UPDATE org_ssh_bindings SET "
                "name=?, host=?, port=?, username=?, identity_file=?, workspace_path=?, "
                "department_id=?, channel_id=?, is_default=?, echo_port=?, updated_at=? "
                "WHERE id=? AND org_id=?",
                (
                    next_name,
                    next_host,
                    next_port,
                    next_user,
                    next_identity,
                    next_workspace,
                    next_dept,
                    next_chan,
                    1 if next_default else 0,
                    next_echo_port,
                    now,
                    binding_id,
                    org_id,
                ),
            )
            row = conn.execute(
                f"SELECT {_SELECT_COLS} FROM org_ssh_bindings WHERE id=? AND org_id=?",  # nosec B608
                (binding_id, org_id),
            ).fetchone()
        return _binding_from_row(row) if row else None

    def record_org_ssh_health(
        self,
        org_id: str,
        binding_id: str,
        *,
        status: str,
        detail: str,
    ) -> OrgSshBinding | None:
        if not org_id or not binding_id:
            return None
        now = time.time()
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            cur = conn.execute(
                "UPDATE org_ssh_bindings SET last_status=?, last_detail=?, last_checked_at=?, updated_at=? "
                "WHERE id=? AND org_id=?",
                (status[:32], detail[:500], now, now, binding_id, org_id),
            )
            if cur.rowcount == 0:
                return None
            row = conn.execute(
                f"SELECT {_SELECT_COLS} FROM org_ssh_bindings WHERE id=? AND org_id=?",  # nosec B608
                (binding_id, org_id),
            ).fetchone()
        return _binding_from_row(row) if row else None

    def delete_org_ssh_binding(self, org_id: str, binding_id: str) -> bool:
        if not org_id or not binding_id:
            return False
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            cur = conn.execute(
                "DELETE FROM org_ssh_bindings WHERE id=? AND org_id=?",
                (binding_id, org_id),
            )
        return cur.rowcount > 0
