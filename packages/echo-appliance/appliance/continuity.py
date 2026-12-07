"""System-level continuity snapshot, live context graph, and sync bootstrap APIs.

Bridges task execution telemetry, linked devices, service diagnostics, and
user desktop focus/region events into bounded, actor-scoped endpoints:

- ``GET /api/continuity/snapshot``
- ``POST /api/continuity/context``
- ``DELETE /api/continuity/context/{node_id}``
- ``POST /api/continuity/triggers/{trigger_id}/dismiss``
- ``GET /api/sync/bootstrap``
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import threading
import uuid
from datetime import UTC, datetime
from math import isfinite
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator

from appliance.security import ApplianceAuthenticator, resolve_authenticator

CONTINUITY_SCHEMA = "echo.continuity.v1"
SYNC_BOOTSTRAP_SCHEMA = "echo.sync.bootstrap.v1"

_ALLOWED_CONTEXT_KINDS = frozenset(
    {
        "window",
        "file",
        "url",
        "selection",
        "region_capture",
        "voice_intent",
        "superhub",
        "handoff",
    }
)
_ACTIVE_TASK_STATUSES = frozenset({"pending", "running", "verifying", "repairing"})
_FAILED_TASK_STATUSES = frozenset({"failed", "disconnected", "cancelled"})
_MAX_NODES_PER_ACTOR = 32
_MAX_EDGES_PER_ACTOR = 48
_MAX_DISMISSED_TRIGGERS = 40
_TRIGGER_RECENCY_SECONDS = 900.0
_NODE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,95}$")
_TRIGGER_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:/-]{1,127}$")


def _clean_text(value: Any, *, limit: int = 240) -> str:
    raw = str(value or "")
    cleaned = "".join(ch for ch in raw if ord(ch) >= 32 and ord(ch) != 127)
    return cleaned.strip()[:limit]


def _optional_clean_text(value: Any, *, limit: int = 240) -> str | None:
    text = _clean_text(value, limit=limit)
    return text or None


def _iso_now() -> str:
    return datetime.now(UTC).isoformat()


def _parse_timestamp_epoch(raw: Any) -> float | None:
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        return float(raw) if isfinite(float(raw)) else None
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.timestamp()
    except ValueError:
        return None


def _finite_number(value: Any, *, minimum: float = 0.0, maximum: float = 100_000.0) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not isfinite(num):
        return None
    return round(max(minimum, min(maximum, num)), 2)


def _sanitize_region(raw: Any) -> dict[str, float] | None:
    if not isinstance(raw, dict):
        return None
    x = _finite_number(raw.get("x"))
    y = _finite_number(raw.get("y"))
    width = _finite_number(raw.get("width"), minimum=1.0)
    height = _finite_number(raw.get("height"), minimum=1.0)
    if x is None or y is None or width is None or height is None:
        return None
    result: dict[str, float] = {
        "x": x,
        "y": y,
        "width": width,
        "height": height,
    }
    vw = _finite_number(raw.get("viewportWidth"), minimum=1.0)
    vh = _finite_number(raw.get("viewportHeight"), minimum=1.0)
    if vw is not None:
        result["viewportWidth"] = vw
    if vh is not None:
        result["viewportHeight"] = vh
    return result


def _sanitize_metadata(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    cleaned: dict[str, Any] = {}
    for idx, (key, val) in enumerate(raw.items()):
        if idx >= 12:
            break
        clean_key = _clean_text(key, limit=48)
        if not clean_key:
            continue
        if isinstance(val, bool):
            cleaned[clean_key] = val
        elif isinstance(val, (int, float)):
            if isfinite(float(val)):
                cleaned[clean_key] = val
        elif isinstance(val, list):
            cleaned[clean_key] = [
                _clean_text(item, limit=80)
                for item in val[:8]
                if _clean_text(item, limit=80)
            ]
        elif val is not None:
            text_val = _clean_text(val, limit=180)
            if text_val:
                cleaned[clean_key] = text_val
    return cleaned


class ContextNodeCreateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    kind: str = Field(..., min_length=2, max_length=32)
    label: str = Field(..., min_length=1, max_length=160)
    source: str = Field(..., min_length=1, max_length=80)
    summary: str | None = Field(default=None, max_length=400)
    uri: str | None = Field(default=None, max_length=512)
    app_hint: str | None = Field(default=None, alias="appHint", max_length=64)
    region: dict[str, Any] | None = None
    metadata: dict[str, Any] | None = None

    @field_validator("kind", mode="before")
    @classmethod
    def _validate_kind(cls, value: Any) -> str:
        kind = _clean_text(value, limit=32).lower()
        if kind not in _ALLOWED_CONTEXT_KINDS:
            raise ValueError(f"unsupported context node kind: {kind!r}")
        return kind

    @field_validator("label", "source", mode="before")
    @classmethod
    def _validate_required_text(cls, value: Any) -> str:
        text = _clean_text(value, limit=160)
        if not text:
            raise ValueError("field must not be empty")
        return text


class ApplianceContinuityService:
    """Maintains actor-scoped live context graphs and unifies system continuity state."""

    def __init__(
        self,
        data_dir: str | Path,
        *,
        supervisor: Any = None,
        device_link: Any = None,
        agent_assets: Any = None,
        diagnostics: Any = None,
        os_profile: Any = None,
    ) -> None:
        self._data_dir = Path(data_dir)
        self._state_path = self._data_dir / "continuity_context.json"
        self._supervisor = supervisor
        self._device_link = device_link
        self._agent_assets = agent_assets
        self._diagnostics = diagnostics
        self._os_profile = os_profile
        self._lock = threading.RLock()
        self._state: dict[str, Any] = self._load_state()

    def _empty_actor_bucket(self) -> dict[str, Any]:
        return {"nodes": [], "edges": [], "dismissed_triggers": {}}

    def _load_state(self) -> dict[str, Any]:
        try:
            if self._state_path.is_file():
                raw = json.loads(self._state_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and isinstance(raw.get("actors"), dict):
                    return {"schema": 1, "actors": raw["actors"]}
        except (OSError, json.JSONDecodeError, TypeError, ValueError):
            pass
        return {"schema": 1, "actors": {}}

    def _write_state_locked(self) -> None:
        self._data_dir.mkdir(parents=True, exist_ok=True)
        tmp = self._state_path.with_suffix(".tmp")
        payload = json.dumps(self._state, ensure_ascii=True, sort_keys=True, indent=2)
        tmp.write_text(payload, encoding="utf-8")
        with contextlib.suppress(OSError):
            os.chmod(tmp, 0o600)
        os.replace(tmp, self._state_path)
        with contextlib.suppress(OSError):
            os.chmod(self._state_path, 0o600)

    def _actor_bucket_locked(self, actor: str) -> dict[str, Any]:
        actors = self._state.setdefault("actors", {})
        bucket = actors.get(actor)
        if not isinstance(bucket, dict):
            bucket = self._empty_actor_bucket()
            actors[actor] = bucket
        bucket.setdefault("nodes", [])
        bucket.setdefault("edges", [])
        bucket.setdefault("dismissed_triggers", {})
        return bucket

    def record_context(self, actor: str, payload: ContextNodeCreateRequest) -> dict[str, Any]:
        clean_actor = _clean_text(actor, limit=128) or "local:admin"
        now_iso = _iso_now()
        summary = _optional_clean_text(payload.summary, limit=400)
        uri = _optional_clean_text(payload.uri, limit=512)
        app_hint = _optional_clean_text(payload.app_hint, limit=64)
        region = _sanitize_region(payload.region)
        metadata = _sanitize_metadata(payload.metadata)

        with self._lock:
            bucket = self._actor_bucket_locked(clean_actor)
            nodes: list[dict[str, Any]] = list(bucket.get("nodes", []))
            edges: list[dict[str, Any]] = list(bucket.get("edges", []))

            if nodes:
                latest = nodes[0]
                if (
                    latest.get("kind") == payload.kind
                    and latest.get("label") == payload.label
                    and latest.get("uri") == uri
                ):
                    latest["updatedAt"] = now_iso
                    latest["source"] = _clean_text(payload.source, limit=80)
                    if summary is not None:
                        latest["summary"] = summary
                    if app_hint is not None:
                        latest["appHint"] = app_hint
                    if region is not None:
                        latest["region"] = region
                    if metadata:
                        latest["metadata"] = metadata
                    bucket["nodes"] = nodes[:_MAX_NODES_PER_ACTOR]
                    self._write_state_locked()
                    return {
                        "schema": CONTINUITY_SCHEMA,
                        "node": dict(latest),
                        "total_nodes": len(bucket["nodes"]),
                    }

            node_id = f"ctx-{uuid.uuid4().hex[:12]}"
            new_node: dict[str, Any] = {
                "id": node_id,
                "kind": payload.kind,
                "label": _clean_text(payload.label, limit=160),
                "source": _clean_text(payload.source, limit=80),
                "summary": summary,
                "uri": uri,
                "appHint": app_hint,
                "region": region,
                "metadata": metadata,
                "createdAt": now_iso,
                "updatedAt": now_iso,
            }
            if nodes:
                prev_id = str(nodes[0].get("id") or "")
                if prev_id:
                    edges.insert(
                        0,
                        {
                            "fromId": prev_id,
                            "toId": node_id,
                            "relation": "followed_by",
                            "createdAt": now_iso,
                        },
                    )
            nodes.insert(0, new_node)
            trimmed_nodes = nodes[:_MAX_NODES_PER_ACTOR]
            keep_ids = {str(item.get("id") or "") for item in trimmed_nodes}
            trimmed_edges = [
                edge
                for edge in edges[:_MAX_EDGES_PER_ACTOR]
                if edge.get("fromId") in keep_ids and edge.get("toId") in keep_ids
            ]
            bucket["nodes"] = trimmed_nodes
            bucket["edges"] = trimmed_edges
            self._write_state_locked()
            return {
                "schema": CONTINUITY_SCHEMA,
                "node": dict(new_node),
                "total_nodes": len(trimmed_nodes),
            }

    def delete_context(self, actor: str, node_id: str) -> bool:
        clean_actor = _clean_text(actor, limit=128) or "local:admin"
        clean_id = _clean_text(node_id, limit=96)
        if not clean_id or _NODE_ID_RE.fullmatch(clean_id) is None:
            return False
        with self._lock:
            bucket = self._actor_bucket_locked(clean_actor)
            nodes: list[dict[str, Any]] = list(bucket.get("nodes", []))
            remaining = [node for node in nodes if node.get("id") != clean_id]
            if len(remaining) == len(nodes):
                return False
            keep_ids = {str(node.get("id") or "") for node in remaining}
            bucket["nodes"] = remaining
            bucket["edges"] = [
                edge
                for edge in bucket.get("edges", [])
                if edge.get("fromId") in keep_ids and edge.get("toId") in keep_ids
            ]
            self._write_state_locked()
            return True

    def dismiss_trigger(self, actor: str, trigger_id: str) -> dict[str, Any]:
        clean_actor = _clean_text(actor, limit=128) or "local:admin"
        clean_id = _clean_text(trigger_id, limit=128)
        if not clean_id or _TRIGGER_ID_RE.fullmatch(clean_id) is None:
            raise HTTPException(status_code=422, detail="invalid trigger id")
        now_iso = _iso_now()
        with self._lock:
            bucket = self._actor_bucket_locked(clean_actor)
            dismissed: dict[str, str] = dict(bucket.get("dismissed_triggers", {}))
            dismissed[clean_id] = now_iso
            if len(dismissed) > _MAX_DISMISSED_TRIGGERS:
                newest = sorted(dismissed.items(), key=lambda item: item[1], reverse=True)
                dismissed = dict(newest[:_MAX_DISMISSED_TRIGGERS])
            bucket["dismissed_triggers"] = dismissed
            self._write_state_locked()
        return {"dismissed": True, "trigger_id": clean_id, "at": now_iso}

    def _collect_tasks(self, actor: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        store = getattr(self._supervisor, "store", None) if self._supervisor is not None else None
        records: list[Any] = []
        if store is not None and hasattr(store, "list"):
            try:
                records = list(store.list(limit=200, include_unowned=True))
            except Exception:
                records = []

        active_tasks: list[dict[str, Any]] = []
        pending_approvals: list[dict[str, Any]] = []
        failed_tasks: list[dict[str, Any]] = []

        for record in records:
            kind = _clean_text(getattr(record, "kind", "task"), limit=64)
            owner = getattr(record, "owner_id", None)
            if kind == "file_organization" and actor != "local:admin" and owner != actor:
                continue
            task_id = _clean_text(getattr(record, "task_id", ""), limit=96)
            if not task_id:
                continue
            thread_id = _optional_clean_text(getattr(record, "thread_id", None), limit=128)
            status = _clean_text(getattr(record, "status", ""), limit=32).lower()
            metadata = getattr(record, "metadata", None)
            if not isinstance(metadata, dict):
                metadata = {}
            title = _clean_text(
                getattr(record, "title", None) or getattr(record, "goal", None) or "未命名任务",
                limit=100,
            )
            updated_at = _optional_clean_text(
                getattr(record, "updated_at", None) or getattr(record, "started_at", None),
                limit=64,
            )
            agent_name = _clean_text(
                metadata.get("agent_name") or metadata.get("agent_id") or "",
                limit=48,
            )

            if status == "waiting_approval":
                pending_approvals.append(
                    {
                        "approval_id": f"task-apr:{task_id}",
                        "run_id": task_id,
                        "task_id": task_id,
                        "title": title,
                        "action": _clean_text(
                            metadata.get("approval_action") or metadata.get("pending_action") or "",
                            limit=48,
                        ),
                        "reason": _clean_text(
                            metadata.get("approval_reason") or "高敏操作等待您的确认",
                            limit=200,
                        ),
                        "source_device": _clean_text(metadata.get("source_device") or "Echo OS", limit=48),
                        "device_name": _clean_text(metadata.get("device_name") or "本机桌面", limit=48),
                        "route": "/workspace/devices" if metadata.get("source_device") else "/desktop",
                        "updated_at": updated_at,
                    }
                )
            elif status in _ACTIVE_TASK_STATUSES:
                active_tasks.append(
                    {
                        "task_id": task_id,
                        "thread_id": thread_id,
                        "title": title,
                        "status": status,
                        "agent_name": agent_name,
                        "updated_at": updated_at,
                    }
                )
            elif status in _FAILED_TASK_STATUSES:
                failed_tasks.append(
                    {
                        "task_id": task_id,
                        "thread_id": thread_id,
                        "title": title,
                        "status": status,
                        "reason": _optional_clean_text(
                            getattr(record, "terminal_reason", None),
                            limit=180,
                        ),
                        "updated_at": updated_at,
                    }
                )

        return active_tasks[:20], pending_approvals[:12], failed_tasks[:8]

    def _collect_devices(self) -> dict[str, Any]:
        if self._device_link is None or not hasattr(self._device_link, "status"):
            return {"online_devices": 0, "paired_devices": 0, "devices": []}
        try:
            status = self._device_link.status() or {}
        except Exception:
            return {"online_devices": 0, "paired_devices": 0, "devices": []}
        raw_devices = status.get("devices") if isinstance(status.get("devices"), list) else []
        devices: list[dict[str, Any]] = []
        for item in raw_devices[:16]:
            if not isinstance(item, dict):
                continue
            devices.append(
                {
                    "id": _clean_text(item.get("id"), limit=64),
                    "platform": _clean_text(item.get("platform") or "unknown", limit=32),
                    "name": _clean_text(
                        item.get("name")
                        or item.get("model")
                        or item.get("brand")
                        or item.get("id")
                        or "设备",
                        limit=64,
                    ),
                    "online": bool(item.get("online")),
                }
            )
        return {
            "online_devices": int(status.get("onlineDeviceCount") or 0),
            "paired_devices": int(status.get("pairedDeviceCount") or len(devices)),
            "devices": devices,
        }

    def snapshot(self, actor: str) -> dict[str, Any]:
        clean_actor = _clean_text(actor, limit=128) or "local:admin"
        now_ts = datetime.now(UTC).timestamp()
        active_tasks, pending_approvals, failed_tasks = self._collect_tasks(clean_actor)
        device_summary = self._collect_devices()

        with self._lock:
            bucket = self._actor_bucket_locked(clean_actor)
            nodes = [dict(node) for node in bucket.get("nodes", [])[:_MAX_NODES_PER_ACTOR]]
            edges = [dict(edge) for edge in bucket.get("edges", [])[:_MAX_EDGES_PER_ACTOR]]
            dismissed_triggers = dict(bucket.get("dismissed_triggers", {}))

        triggers: list[dict[str, Any]] = []
        if pending_approvals:
            top_apr = pending_approvals[0]
            trigger_id = f"approval:{top_apr['task_id']}"
            if trigger_id not in dismissed_triggers:
                triggers.append(
                    {
                        "id": trigger_id,
                        "kind": "approval_pending",
                        "priority": 96,
                        "eyebrow": "事件自驱 · 审批等待",
                        "title": f"任务等待确认：{top_apr['title']}",
                        "detail": top_apr.get("reason") or "高敏操作需要人工审批确认",
                        "prepared_prompt": f"请展示任务「{top_apr['title']}」的待审批详情并核对风险点",
                        "action_label": "立即审批",
                        "task_id": top_apr["task_id"],
                        "trigger_reason": "检测到高敏执行停留在审批门",
                    }
                )

        if failed_tasks:
            top_fail = failed_tasks[0]
            trigger_id = f"failed:{len(failed_tasks)}:{top_fail['task_id']}"
            if trigger_id not in dismissed_triggers:
                triggers.append(
                    {
                        "id": trigger_id,
                        "kind": "task_recovery",
                        "priority": 86,
                        "eyebrow": "事件自驱 · 异常恢复",
                        "title": f"检测到 {len(failed_tasks)} 个中断或异常任务",
                        "detail": top_fail.get("reason") or f"最近异常任务：{top_fail['title']}",
                        "prepared_prompt": f"请分析任务「{top_fail['title']}」的失败原因，并给出安全的续跑或回滚方案",
                        "action_label": "诊断并恢复",
                        "task_id": top_fail["task_id"],
                        "trigger_reason": "后台任务进入失败或断连状态",
                    }
                )

        for node in nodes:
            if node.get("kind") not in {"region_capture", "superhub", "handoff"}:
                continue
            node_ts = _parse_timestamp_epoch(node.get("updatedAt") or node.get("createdAt"))
            if node_ts is not None and (now_ts - node_ts) > _TRIGGER_RECENCY_SECONDS:
                continue
            trigger_id = f"context:{node['id']}"
            if trigger_id in dismissed_triggers:
                continue
            is_region = node.get("kind") == "region_capture"
            label = str(node.get("label") or "桌面焦点")
            summary = str(node.get("summary") or "").strip()
            triggers.append(
                {
                    "id": trigger_id,
                    "kind": "region_context" if is_region else "context_focus",
                    "priority": 76 if is_region else 68,
                    "eyebrow": "事件自驱 · 屏幕圈选" if is_region else "事件自驱 · 上下文感知",
                    "title": f"刚刚捕获：{label}",
                    "detail": summary[:160] or "可直接基于这段即时上下文生成结构化总结或微界面",
                    "prepared_prompt": (
                        f"基于我刚刚捕获的上下文「{label}」"
                        f"{f'（内容片段：{summary[:240]}）' if summary else ''}，请给出要点拆解与下一步建议"
                    ),
                    "action_label": "处理此上下文",
                    "context_node_id": node["id"],
                    "trigger_reason": "捕获到新的高价值桌面焦点",
                }
            )
            break

        if device_summary["online_devices"] > 0:
            trigger_id = f"devices:online:{device_summary['online_devices']}"
            if trigger_id not in dismissed_triggers:
                online_names = "、".join(
                    item["name"] for item in device_summary["devices"] if item.get("online")
                )[:80]
                triggers.append(
                    {
                        "id": trigger_id,
                        "kind": "device_continuity",
                        "priority": 62,
                        "eyebrow": "事件自驱 · 跨端协同",
                        "title": f"{device_summary['online_devices']} 台关联设备在线协同中",
                        "detail": online_names or "可将当前桌面任务无缝接力或同步至在线设备",
                        "prepared_prompt": "帮我查看当前在线协同设备状态，并推荐可跨端协同的任务",
                        "action_label": "查看协同设备",
                        "trigger_reason": "检测到设备协同链路活跃",
                    }
                )

        triggers.sort(key=lambda item: int(item.get("priority", 0)), reverse=True)
        return {
            "schema": CONTINUITY_SCHEMA,
            "generated_at": _iso_now(),
            "actor": clean_actor,
            "active_tasks": active_tasks,
            "pending_approvals": pending_approvals,
            "failed_tasks": failed_tasks,
            "online_devices": device_summary["online_devices"],
            "paired_devices": device_summary["paired_devices"],
            "devices": device_summary["devices"],
            "context_graph": {
                "nodes": nodes,
                "edges": edges,
            },
            "proactive_triggers": triggers[:8],
        }

    def sync_bootstrap(self, actor: str, *, include_visuals: bool = False) -> dict[str, Any]:
        del actor
        device_summary = self._collect_devices()
        engines: list[dict[str, Any]] = [
            {"id": "auto", "display_name": "自动双轨路由", "available": True},
            {"id": "echo", "display_name": "Echo 原生引擎", "available": True},
        ]
        roles: list[dict[str, Any]] = [
            {"id": "echo", "display_name": "Echo 全能助手", "category": "general", "default_engine": "echo"},
            {"id": "organizer", "display_name": "文件与相册整理师", "category": "files", "default_engine": "echo"},
            {"id": "researcher", "display_name": "调研与文档分析师", "category": "research", "default_engine": "echo"},
            {"id": "coder", "display_name": "系统运维与编程助手", "category": "dev", "default_engine": "echo"},
        ]
        if self._agent_assets is not None and hasattr(self._agent_assets, "catalog"):
            try:
                catalog = self._agent_assets.catalog(kind="plugin")
                items = catalog.get("items") if isinstance(catalog, dict) else None
                if isinstance(items, list):
                    for item in items[:6]:
                        if not isinstance(item, dict) or item.get("state") != "enabled":
                            continue
                        pid = _clean_text(item.get("id") or item.get("plugin"), limit=64)
                        if not pid or any(r["id"] == pid for r in roles):
                            continue
                        roles.append(
                            {
                                "id": pid,
                                "display_name": _clean_text(item.get("name_zh") or item.get("name") or pid, limit=64),
                                "category": _clean_text(item.get("category") or "plugin", limit=32),
                                "default_engine": "echo",
                            }
                        )
            except Exception:
                pass

        profile_name = "workstation"
        if self._os_profile is not None:
            profile_name = _clean_text(getattr(self._os_profile, "profile", "workstation"), limit=32)

        return {
            "schema": SYNC_BOOTSTRAP_SCHEMA,
            "generated_at": _iso_now(),
            "include_visuals": include_visuals,
            "continuity_available": True,
            "profile": profile_name,
            "online_devices": device_summary["online_devices"],
            "default_engine": "echo",
            "engines": engines,
            "roles": roles[:12],
        }


def create_continuity_router(
    service: ApplianceContinuityService,
    *,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    require_auth = resolve_authenticator(
        jwt_secret=jwt_secret,
        authenticator=authenticator,
    ).dependency()
    router = APIRouter(
        prefix="/api/continuity",
        tags=["appliance", "continuity"],
        dependencies=[Depends(require_auth)],
    )

    @router.get("/snapshot")
    def get_snapshot(actor: str = Depends(require_auth)) -> dict[str, Any]:
        return service.snapshot(actor)

    @router.post("/context")
    def post_context(
        payload: ContextNodeCreateRequest,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        return service.record_context(actor, payload)

    @router.delete("/context/{node_id}")
    def delete_context_node(
        node_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        if not service.delete_context(actor, node_id):
            raise HTTPException(status_code=404, detail="context node not found")
        return {"deleted": True, "node_id": node_id}

    @router.post("/triggers/{trigger_id:path}/dismiss")
    def dismiss_proactive_trigger(
        trigger_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        return service.dismiss_trigger(actor, trigger_id)

    return router


def create_sync_bootstrap_router(
    service: ApplianceContinuityService,
    *,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    require_auth = resolve_authenticator(
        jwt_secret=jwt_secret,
        authenticator=authenticator,
    ).dependency()
    router = APIRouter(
        prefix="/api/sync",
        tags=["appliance", "sync"],
        dependencies=[Depends(require_auth)],
    )

    @router.get("/bootstrap")
    def get_sync_bootstrap(
        include_visuals: bool = Query(default=False),
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        return service.sync_bootstrap(actor, include_visuals=include_visuals)

    return router


__all__ = [
    "CONTINUITY_SCHEMA",
    "SYNC_BOOTSTRAP_SCHEMA",
    "ApplianceContinuityService",
    "ContextNodeCreateRequest",
    "create_continuity_router",
    "create_sync_bootstrap_router",
]
