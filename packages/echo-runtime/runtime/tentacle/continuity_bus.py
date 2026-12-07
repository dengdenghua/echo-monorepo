"""Unified cross-device Continuity & Approval/Progress Bus (``echo.continuity.v1``).

Bridges desktop/server orchestration runs (``plan_execute``, ``stall_monitor``,
high-risk approvals, device task handoffs) with Web/OS surfaces and paired Mobile
Tentacles via durable JSON persistence + FastAPI / Tentacle dispatch endpoints.
"""

from __future__ import annotations

import ipaddress
import logging
import socket
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field
from fastapi import APIRouter, HTTPException, Request

from runtime.platform.io import atomic_write_json
from runtime.platform.io.atomic import read_json_with_backup
from runtime.platform.process import paths as _paths

SCHEMA_CONTINUITY = "echo.continuity.v1"
ContinuityKind = Literal[
    "task_progress",
    "approval_request",
    "approval_decision",
    "stall_alert",
    "handoff",
    "airdrop",
    "clipboard_sync",
]

_MAX_EVENTS = 200
_logger = logging.getLogger(__name__)
_GLOBAL_LOCK = threading.RLock()
_GLOBAL_BUS: ContinuityBus | None = None


@dataclass
class ContinuityItem:
    item_id: str
    kind: ContinuityKind
    run_id: str
    title: str
    phase: str = ""
    summary: str = ""
    status: str = "running"
    source_device: str = "desktop"
    target_devices: list[str] = field(default_factory=list)
    risk_level: str = "low"
    approval_id: str = ""
    decided_by: str = ""
    decision_reason: str = ""
    route: str = ""
    stalled_seconds: float = 0.0
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    metadata: dict[str, Any] = field(default_factory=dict)
    schema: str = SCHEMA_CONTINUITY

    def to_dict(self) -> dict[str, Any]:
        return {
            "schema": self.schema,
            "item_id": self.item_id,
            "kind": self.kind,
            "run_id": self.run_id,
            "title": self.title,
            "phase": self.phase,
            "summary": self.summary,
            "status": self.status,
            "source_device": self.source_device,
            "target_devices": list(self.target_devices),
            "risk_level": self.risk_level,
            "approval_id": self.approval_id,
            "decided_by": self.decided_by,
            "decision_reason": self.decision_reason,
            "route": self.route,
            "stalled_seconds": self.stalled_seconds,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "metadata": dict(self.metadata),
        }

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> ContinuityItem:
        return cls(
            item_id=str(raw.get("item_id") or ""),
            kind=raw.get("kind") or "task_progress",
            run_id=str(raw.get("run_id") or ""),
            title=str(raw.get("title") or ""),
            phase=str(raw.get("phase") or ""),
            summary=str(raw.get("summary") or ""),
            status=str(raw.get("status") or "running"),
            source_device=str(raw.get("source_device") or "desktop"),
            target_devices=[str(x) for x in raw.get("target_devices") or [] if isinstance(x, str)],
            risk_level=str(raw.get("risk_level") or "low"),
            approval_id=str(raw.get("approval_id") or ""),
            decided_by=str(raw.get("decided_by") or ""),
            decision_reason=str(raw.get("decision_reason") or ""),
            route=str(raw.get("route") or ""),
            stalled_seconds=float(raw.get("stalled_seconds") or 0.0),
            created_at=float(raw.get("created_at") or time.time()),
            updated_at=float(raw.get("updated_at") or time.time()),
            metadata=dict(raw.get("metadata") or {}),
            schema=str(raw.get("schema") or SCHEMA_CONTINUITY),
        )


class ContinuityBus:
    """Thread-safe continuity ledger shared by local runtime orchestrators and remote tentacles."""

    schema = SCHEMA_CONTINUITY

    def __init__(self, storage_path: Path | None = None) -> None:
        self._lock = threading.RLock()
        self._storage_path = storage_path
        self._items: dict[str, ContinuityItem] = {}
        self._events: list[dict[str, Any]] = []
        if storage_path is not None:
            self._load()

    def _load(self) -> None:
        if self._storage_path is None or not self._storage_path.exists():
            return
        data = read_json_with_backup(self._storage_path, default=None)
        if not isinstance(data, dict):
            return
        for raw in data.get("items", []):
            if isinstance(raw, dict) and raw.get("item_id"):
                item = ContinuityItem.from_dict(raw)
                self._items[item.item_id] = item
        raw_events = data.get("events", [])
        if isinstance(raw_events, list):
            self._events = [e for e in raw_events if isinstance(e, dict)][-_MAX_EVENTS:]

    def _save(self) -> None:
        if self._storage_path is None:
            return
        self._storage_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "schema": SCHEMA_CONTINUITY,
            "items": [item.to_dict() for item in self._items.values()],
            "events": self._events[-_MAX_EVENTS:],
        }
        atomic_write_json(self._storage_path, payload, mode=0o600, keep_backup=False)

    def _record_event(self, item: ContinuityItem) -> None:
        self._events.append(item.to_dict())
        if len(self._events) > _MAX_EVENTS:
            self._events = self._events[-_MAX_EVENTS:]

    def publish_progress(
        self,
        run_id: str,
        *,
        title: str,
        phase: str,
        summary: str = "",
        status: str = "running",
        source_device: str = "desktop",
        target_devices: list[str] | None = None,
        route: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        item_id = f"progress:{run_id}"
        with self._lock:
            existing = self._items.get(item_id)
            item = ContinuityItem(
                item_id=item_id,
                kind="task_progress",
                run_id=run_id,
                title=title.strip() or run_id,
                phase=phase.strip(),
                summary=summary.strip(),
                status=status.strip() or "running",
                source_device=source_device.strip() or "desktop",
                target_devices=list(target_devices or []),
                risk_level="low",
                route=route.strip(),
                created_at=existing.created_at if existing else now,
                updated_at=now,
                metadata=dict(metadata or {}),
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_airdrop(
        self,
        *,
        source_device: str,
        title: str,
        payload_kind: str = "text",
        text: str = "",
        file_name: str = "",
        blob_url: str = "",
        size_bytes: int = 0,
        target_devices: list[str] | None = None,
        run_id: str = "",
    ) -> ContinuityItem:
        now = time.time()
        resolved_run_id = run_id.strip() or f"airdrop-{uuid4().hex[:8]}"
        item_id = f"airdrop:{uuid4().hex[:12]}"
        summary_text = file_name.strip() or text.strip()[:240]
        with self._lock:
            item = ContinuityItem(
                item_id=item_id,
                kind="airdrop",
                run_id=resolved_run_id,
                title=title.strip() or file_name.strip() or "AirDrop 隔空投送",
                phase="airdrop_received",
                summary=summary_text,
                status="received",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=now,
                updated_at=now,
                metadata={
                    "payload_kind": payload_kind.strip() or "text",
                    "text": text,
                    "file_name": file_name.strip(),
                    "blob_url": blob_url.strip(),
                    "size_bytes": max(0, int(size_bytes)),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_clipboard_sync(
        self,
        *,
        source_device: str,
        text: str,
        kind: str = "text",
        target_devices: list[str] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        item_id = "clipboard:latest"
        cleaned = str(text or "")
        with self._lock:
            existing = self._items.get(item_id)
            item = ContinuityItem(
                item_id=item_id,
                kind="clipboard_sync",
                run_id=f"clip-{int(now * 1000)}",
                title="通用剪贴板同步",
                phase="synced",
                summary=cleaned[:240],
                status="synced",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=existing.created_at if existing else now,
                updated_at=now,
                metadata={
                    "clipboard_kind": kind.strip() or "text",
                    "text": cleaned,
                    "length": len(cleaned),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_stall_alert(
        self,
        run_id: str,
        *,
        title: str,
        summary: str,
        stalled_seconds: float,
        source_device: str = "desktop",
        target_devices: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        item_id = f"stall:{run_id}"
        with self._lock:
            existing = self._items.get(item_id)
            item = ContinuityItem(
                item_id=item_id,
                kind="stall_alert",
                run_id=run_id,
                title=title.strip() or run_id,
                phase="stalled",
                summary=summary.strip(),
                status="stalled",
                source_device=source_device.strip() or "desktop",
                target_devices=list(target_devices or []),
                risk_level="medium",
                stalled_seconds=max(0.0, float(stalled_seconds)),
                created_at=existing.created_at if existing else now,
                updated_at=now,
                metadata=dict(metadata or {}),
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_airdrop(
        self,
        *,
        source_device: str,
        title: str,
        payload_kind: str = "text",
        text: str = "",
        file_name: str = "",
        blob_url: str = "",
        size_bytes: int = 0,
        target_devices: list[str] | None = None,
        run_id: str = "",
    ) -> ContinuityItem:
        now = time.time()
        resolved_run_id = run_id.strip() or f"airdrop-{uuid4().hex[:8]}"
        item_id = f"airdrop:{uuid4().hex[:12]}"
        summary_text = file_name.strip() or text.strip()[:240]
        with self._lock:
            item = ContinuityItem(
                item_id=item_id,
                kind="airdrop",
                run_id=resolved_run_id,
                title=title.strip() or file_name.strip() or "AirDrop 隔空投送",
                phase="airdrop_received",
                summary=summary_text,
                status="received",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=now,
                updated_at=now,
                metadata={
                    "payload_kind": payload_kind.strip() or "text",
                    "text": text,
                    "file_name": file_name.strip(),
                    "blob_url": blob_url.strip(),
                    "size_bytes": max(0, int(size_bytes)),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_clipboard_sync(
        self,
        *,
        source_device: str,
        text: str,
        kind: str = "text",
        target_devices: list[str] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        item_id = "clipboard:latest"
        cleaned = str(text or "")
        with self._lock:
            existing = self._items.get(item_id)
            item = ContinuityItem(
                item_id=item_id,
                kind="clipboard_sync",
                run_id=f"clip-{int(now * 1000)}",
                title="通用剪贴板同步",
                phase="synced",
                summary=cleaned[:240],
                status="synced",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=existing.created_at if existing else now,
                updated_at=now,
                metadata={
                    "clipboard_kind": kind.strip() or "text",
                    "text": cleaned,
                    "length": len(cleaned),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def request_approval(
        self,
        *,
        run_id: str,
        title: str,
        summary: str,
        risk_level: str = "high",
        source_device: str = "desktop",
        target_devices: list[str] | None = None,
        approval_id: str | None = None,
        route: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        resolved_approval_id = (approval_id or f"apr_{uuid4().hex[:12]}").strip()
        item_id = f"approval:{resolved_approval_id}"
        with self._lock:
            item = ContinuityItem(
                item_id=item_id,
                kind="approval_request",
                run_id=run_id,
                title=title.strip() or run_id,
                phase="awaiting_approval",
                summary=summary.strip(),
                status="pending",
                source_device=source_device.strip() or "desktop",
                target_devices=list(target_devices or []),
                risk_level=risk_level.strip() or "high",
                approval_id=resolved_approval_id,
                route=route.strip(),
                created_at=now,
                updated_at=now,
                metadata=dict(metadata or {}),
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_airdrop(
        self,
        *,
        source_device: str,
        title: str,
        payload_kind: str = "text",
        text: str = "",
        file_name: str = "",
        blob_url: str = "",
        size_bytes: int = 0,
        target_devices: list[str] | None = None,
        run_id: str = "",
    ) -> ContinuityItem:
        now = time.time()
        resolved_run_id = run_id.strip() or f"airdrop-{uuid4().hex[:8]}"
        item_id = f"airdrop:{uuid4().hex[:12]}"
        summary_text = file_name.strip() or text.strip()[:240]
        with self._lock:
            item = ContinuityItem(
                item_id=item_id,
                kind="airdrop",
                run_id=resolved_run_id,
                title=title.strip() or file_name.strip() or "AirDrop 隔空投送",
                phase="airdrop_received",
                summary=summary_text,
                status="received",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=now,
                updated_at=now,
                metadata={
                    "payload_kind": payload_kind.strip() or "text",
                    "text": text,
                    "file_name": file_name.strip(),
                    "blob_url": blob_url.strip(),
                    "size_bytes": max(0, int(size_bytes)),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_clipboard_sync(
        self,
        *,
        source_device: str,
        text: str,
        kind: str = "text",
        target_devices: list[str] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        item_id = "clipboard:latest"
        cleaned = str(text or "")
        with self._lock:
            existing = self._items.get(item_id)
            item = ContinuityItem(
                item_id=item_id,
                kind="clipboard_sync",
                run_id=f"clip-{int(now * 1000)}",
                title="通用剪贴板同步",
                phase="synced",
                summary=cleaned[:240],
                status="synced",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=existing.created_at if existing else now,
                updated_at=now,
                metadata={
                    "clipboard_kind": kind.strip() or "text",
                    "text": cleaned,
                    "length": len(cleaned),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def decide_approval(
        self,
        approval_id: str,
        *,
        approved: bool,
        decided_by: str,
        reason: str = "",
    ) -> ContinuityItem:
        key = f"approval:{approval_id.strip()}"
        target_status = "approved" if approved else "denied"
        with self._lock:
            item = self._items.get(key)
            if item is None:
                raise KeyError(f"approval request {approval_id!r} not found")
            if item.status in {"approved", "denied"}:
                if item.status == target_status:
                    return item
                raise ValueError(
                    f"approval request {approval_id!r} already decided as {item.status}"
                )
            now = time.time()
            item.status = target_status
            item.decided_by = decided_by.strip() or "operator"
            item.decision_reason = reason.strip()
            item.updated_at = now

            decision_event = ContinuityItem(
                item_id=f"decision:{approval_id}:{int(now * 1000)}",
                kind="approval_decision",
                run_id=item.run_id,
                title=item.title,
                phase=target_status,
                summary=reason.strip() or item.summary,
                status=target_status,
                source_device=item.source_device,
                target_devices=list(item.target_devices),
                risk_level=item.risk_level,
                approval_id=item.approval_id,
                decided_by=item.decided_by,
                decision_reason=item.decision_reason,
                created_at=now,
                updated_at=now,
                metadata=dict(item.metadata),
            )
            self._record_event(decision_event)
            self._save()
            return item

    def create_handoff(
        self,
        *,
        run_id: str,
        title: str,
        target_device: str,
        source_device: str = "desktop",
        summary: str = "",
        route: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        item_id = f"handoff:{uuid4().hex[:12]}"
        with self._lock:
            item = ContinuityItem(
                item_id=item_id,
                kind="handoff",
                run_id=run_id,
                title=title.strip() or run_id,
                phase="handoff",
                summary=summary.strip(),
                status="handoff_ready",
                source_device=source_device.strip() or "desktop",
                target_devices=[target_device.strip()],
                risk_level="low",
                route=route.strip(),
                created_at=now,
                updated_at=now,
                metadata=dict(metadata or {}),
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_airdrop(
        self,
        *,
        source_device: str,
        title: str,
        payload_kind: str = "text",
        text: str = "",
        file_name: str = "",
        blob_url: str = "",
        size_bytes: int = 0,
        target_devices: list[str] | None = None,
        run_id: str = "",
    ) -> ContinuityItem:
        now = time.time()
        resolved_run_id = run_id.strip() or f"airdrop-{uuid4().hex[:8]}"
        item_id = f"airdrop:{uuid4().hex[:12]}"
        summary_text = file_name.strip() or text.strip()[:240]
        with self._lock:
            item = ContinuityItem(
                item_id=item_id,
                kind="airdrop",
                run_id=resolved_run_id,
                title=title.strip() or file_name.strip() or "AirDrop 隔空投送",
                phase="airdrop_received",
                summary=summary_text,
                status="received",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=now,
                updated_at=now,
                metadata={
                    "payload_kind": payload_kind.strip() or "text",
                    "text": text,
                    "file_name": file_name.strip(),
                    "blob_url": blob_url.strip(),
                    "size_bytes": max(0, int(size_bytes)),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    def publish_clipboard_sync(
        self,
        *,
        source_device: str,
        text: str,
        kind: str = "text",
        target_devices: list[str] | None = None,
    ) -> ContinuityItem:
        now = time.time()
        item_id = "clipboard:latest"
        cleaned = str(text or "")
        with self._lock:
            existing = self._items.get(item_id)
            item = ContinuityItem(
                item_id=item_id,
                kind="clipboard_sync",
                run_id=f"clip-{int(now * 1000)}",
                title="通用剪贴板同步",
                phase="synced",
                summary=cleaned[:240],
                status="synced",
                source_device=source_device.strip() or "desktop",
                target_devices=[str(d).strip() for d in (target_devices or []) if str(d).strip()],
                risk_level="low",
                route="/superhub",
                created_at=existing.created_at if existing else now,
                updated_at=now,
                metadata={
                    "clipboard_kind": kind.strip() or "text",
                    "text": cleaned,
                    "length": len(cleaned),
                },
            )
            self._items[item_id] = item
            self._record_event(item)
            self._save()
            return item

    @staticmethod
    def _visible_to_device(item: ContinuityItem, device_id: str | None) -> bool:
        if not device_id or not item.target_devices:
            return True
        return device_id in item.target_devices or device_id == item.source_device

    def snapshot(self, *, device_id: str | None = None, limit: int = 50) -> dict[str, Any]:
        with self._lock:
            visible = [
                item
                for item in self._items.values()
                if self._visible_to_device(item, device_id)
            ]
            visible.sort(key=lambda item: item.updated_at, reverse=True)
            pending_approvals = [
                i.to_dict()
                for i in visible
                if i.kind == "approval_request" and i.status == "pending"
            ][:limit]
            active_tasks = [
                i.to_dict()
                for i in visible
                if i.kind == "task_progress"
            ][:limit]
            stall_alerts = [
                i.to_dict()
                for i in visible
                if i.kind == "stall_alert"
            ][:limit]
            handoffs = [
                i.to_dict()
                for i in visible
                if i.kind == "handoff"
            ][:limit]
            airdrops = [
                i.to_dict()
                for i in visible
                if i.kind == "airdrop"
            ][:limit]
            clipboard_sync = [
                i.to_dict()
                for i in visible
                if i.kind == "clipboard_sync"
            ][:limit]
            events = list(self._events[-limit:])
            return {
                "schema": SCHEMA_CONTINUITY,
                "pending_approvals": pending_approvals,
                "active_tasks": active_tasks,
                "stall_alerts": stall_alerts,
                "handoffs": handoffs,
                "airdrops": airdrops,
                "clipboard_sync": clipboard_sync,
                "events": events,
            }


def get_continuity_bus(root: Path | None = None) -> ContinuityBus:
    global _GLOBAL_BUS
    with _GLOBAL_LOCK:
        if _GLOBAL_BUS is None:
            storage_path = (root or (_paths.app_paths().data_dir / "tentacle")) / "continuity.json"
            _GLOBAL_BUS = ContinuityBus(storage_path=storage_path)
        return _GLOBAL_BUS


def reset_continuity_bus() -> None:
    global _GLOBAL_BUS
    with _GLOBAL_LOCK:
        _GLOBAL_BUS = None


def emit_plan_execute_phase(
    bus: ContinuityBus,
    *,
    run_id: str,
    title: str,
    phase: str,
    summary: str = "",
    source_device: str = "desktop",
    status: str = "running",
) -> ContinuityItem:
    return bus.publish_progress(
        run_id,
        title=title,
        phase=phase,
        summary=summary,
        status=status,
        source_device=source_device,
    )


def emit_stall_report(
    bus: ContinuityBus,
    *,
    run_id: str,
    title: str,
    stalled_seconds: float,
    reason: str,
    source_device: str = "desktop",
) -> ContinuityItem:
    return bus.publish_stall_alert(
        run_id,
        title=title,
        summary=reason,
        stalled_seconds=stalled_seconds,
        source_device=source_device,
    )


class ContinuityDecisionBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    approved: bool
    reason: str = ""


class ContinuityHandoffBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    run_id: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=240)
    target_device: str = Field(min_length=1, max_length=128)
    source_device: str = Field(default="desktop", max_length=128)
    summary: str = Field(default="", max_length=1000)
    route: str = Field(default="", max_length=256)


class ContinuityAirDropBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    source_device: str = Field(default="desktop", max_length=128)
    title: str = Field(default="", max_length=240)
    payload_kind: str = Field(default="text", max_length=64)
    text: str = Field(default="", max_length=8000)
    file_name: str = Field(default="", max_length=260)
    blob_url: str = Field(default="", max_length=1024)
    size_bytes: int = Field(default=0, ge=0)
    target_devices: list[str] = Field(default_factory=list)
    run_id: str = Field(default="", max_length=128)


class ContinuityClipboardBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    source_device: str = Field(default="desktop", max_length=128)
    text: str = Field(min_length=1, max_length=20000)
    kind: str = Field(default="text", max_length=32)
    target_devices: list[str] = Field(default_factory=list)


def build_lan_discovery_beacon(port: int = 8310) -> dict[str, Any]:
    """Build LAN/mDNS discovery beacon metadata for mobile & peer Echo nodes."""
    hostname = socket.gethostname() or "echo-host"
    lan_ips: list[str] = []
    try:
        for _fam, _type, _proto, _canon, sockaddr in socket.getaddrinfo(
            hostname, None, family=socket.AF_INET
        ):
            ip_str = str(sockaddr[0])
            ip_obj = ipaddress.ip_address(ip_str)
            if not ip_obj.is_loopback and ip_str not in lan_ips:
                lan_ips.append(ip_str)
    except OSError:
        pass
    if not lan_ips:
        lan_ips.append("127.0.0.1")

    primary_ip = lan_ips[0]
    base_url = f"http://{primary_ip}:{int(port)}"
    return {
        "schema": SCHEMA_CONTINUITY,
        "hostname": hostname,
        "service_type": "_echo-os._tcp.local.",
        "instance_name": f"{hostname}._echo-os._tcp.local.",
        "port": int(port),
        "lan_ips": lan_ips,
        "endpoints": {
            "apiBaseUrl": base_url,
            "mobilePwaUrl": f"{base_url}/#/mobile",
            "airdropUrl": f"{base_url}/api/continuity/airdrop",
            "clipboardUrl": f"{base_url}/api/continuity/clipboard",
        },
        "capabilities": ["airdrop", "clipboard_sync", "handoff", "superhub"],
    }


def create_continuity_router(
    *,
    bus_provider: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    router = APIRouter(tags=["continuity"])

    def _bus() -> ContinuityBus:
        return bus_provider() if callable(bus_provider) else get_continuity_bus()

    def _actor(request: Request) -> str:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        return str(getattr(principal, "actor_id", None) or "operator")

    @router.get("/api/continuity/snapshot")
    def continuity_snapshot(request: Request, device_id: str | None = None) -> dict[str, Any]:
        _actor(request)
        return _bus().snapshot(device_id=device_id)

    @router.post("/api/continuity/approvals/{approval_id}/decision")
    def continuity_decide(
        approval_id: str,
        body: ContinuityDecisionBody,
        request: Request,
    ) -> dict[str, Any]:
        actor = _actor(request)
        try:
            item = _bus().decide_approval(
                approval_id,
                approved=body.approved,
                decided_by=actor,
                reason=body.reason,
            )
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        return {"schema": SCHEMA_CONTINUITY, "item": item.to_dict()}

    @router.post("/api/continuity/handoff")
    def continuity_handoff(body: ContinuityHandoffBody, request: Request) -> dict[str, Any]:
        _actor(request)
        item = _bus().create_handoff(
            run_id=body.run_id,
            title=body.title,
            target_device=body.target_device,
            source_device=body.source_device,
            summary=body.summary,
            route=body.route,
        )
        return {"schema": SCHEMA_CONTINUITY, "item": item.to_dict()}

    @router.post("/api/continuity/airdrop")
    def continuity_airdrop(body: ContinuityAirDropBody, request: Request) -> dict[str, Any]:
        _actor(request)
        item = _bus().publish_airdrop(
            source_device=body.source_device,
            title=body.title,
            payload_kind=body.payload_kind,
            text=body.text,
            file_name=body.file_name,
            blob_url=body.blob_url,
            size_bytes=body.size_bytes,
            target_devices=body.target_devices,
            run_id=body.run_id,
        )
        return {"schema": SCHEMA_CONTINUITY, "item": item.to_dict()}

    @router.post("/api/continuity/clipboard")
    def continuity_clipboard(body: ContinuityClipboardBody, request: Request) -> dict[str, Any]:
        _actor(request)
        item = _bus().publish_clipboard_sync(
            source_device=body.source_device,
            text=body.text,
            kind=body.kind,
            target_devices=body.target_devices,
        )
        return {"schema": SCHEMA_CONTINUITY, "item": item.to_dict()}

    @router.get("/api/continuity/discover")
    def continuity_discover(request: Request) -> dict[str, Any]:
        _actor(request)
        url_port = request.url.port or 8310
        return build_lan_discovery_beacon(port=url_port)

    return router


__all__ = [
    "ContinuityBus",
    "ContinuityItem",
    "ContinuityKind",
    "SCHEMA_CONTINUITY",
    "build_lan_discovery_beacon",
    "create_continuity_router",
    "emit_plan_execute_phase",
    "emit_stall_report",
    "get_continuity_bus",
    "reset_continuity_bus",
]
