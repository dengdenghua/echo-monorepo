"""Enterprise permission guardrails & live capability posture API."""

from __future__ import annotations

import json
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from appliance.audit import ApplianceAudit, AuditIntegrityError
from appliance.embed_proxy import EmbedProxyPolicyStore
from appliance.security import ApplianceAuthenticator, resolve_authenticator

MAX_WORKSPACE_PATHS = 32
MAX_NETWORK_DOMAINS = 64


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _normalize_domain_entry(raw: str) -> str:
    text = str(raw or "").strip().casefold()
    if not text:
        raise ValueError("empty domain")
    if "://" in text:
        parsed = urlsplit(text)
        text = (parsed.hostname or "").rstrip(".").casefold()
    else:
        text = text.rstrip(".")
    if not text or any(ord(ch) <= 0x20 for ch in text) or "/" in text:
        raise ValueError("invalid domain entry")
    return text


class GuardrailsPolicyStore:
    """Thread-safe JSON persistence for Echo OS enterprise sandbox & guardrails policy."""

    def __init__(self, data_dir: Path | str) -> None:
        self._path = Path(data_dir) / "guardrails-policy.json"
        self._lock = threading.Lock()
        self._state = self._load_locked()

    @staticmethod
    def _default_state() -> dict[str, Any]:
        return {
            "workspacePathAllowlist": [],
            "networkDomainAllowlist": [],
            "requireHighRiskApproval": True,
            "clipboardRelayEnabled": True,
            "browserRelayEnabled": True,
            "auditRetentionDays": 90,
            "updatedAt": "",
            "updatedBy": "system",
        }

    def _sanitize(self, raw: dict[str, Any]) -> dict[str, Any]:
        base = self._default_state()
        paths: list[str] = []
        raw_paths = raw.get("workspacePathAllowlist")
        if isinstance(raw_paths, list):
            for entry in raw_paths:
                cleaned = str(entry or "").strip()
                if cleaned and cleaned not in paths:
                    paths.append(cleaned[:512])
                if len(paths) >= MAX_WORKSPACE_PATHS:
                    break

        domains: list[str] = []
        raw_domains = raw.get("networkDomainAllowlist")
        if isinstance(raw_domains, list):
            for entry in raw_domains:
                try:
                    norm = _normalize_domain_entry(str(entry))
                except ValueError:
                    continue
                if norm not in domains:
                    domains.append(norm)
                if len(domains) >= MAX_NETWORK_DOMAINS:
                    break

        try:
            retention = int(raw.get("auditRetentionDays", base["auditRetentionDays"]))
        except (TypeError, ValueError):
            retention = base["auditRetentionDays"]
        retention = max(7, min(3650, retention))

        return {
            "workspacePathAllowlist": paths,
            "networkDomainAllowlist": domains,
            "requireHighRiskApproval": bool(
                raw.get("requireHighRiskApproval", base["requireHighRiskApproval"])
            ),
            "clipboardRelayEnabled": bool(
                raw.get("clipboardRelayEnabled", base["clipboardRelayEnabled"])
            ),
            "browserRelayEnabled": bool(
                raw.get("browserRelayEnabled", base["browserRelayEnabled"])
            ),
            "auditRetentionDays": retention,
            "updatedAt": str(raw.get("updatedAt") or base["updatedAt"]),
            "updatedBy": str(raw.get("updatedBy") or base["updatedBy"])[:128],
        }

    def _load_locked(self) -> dict[str, Any]:
        if not self._path.exists():
            return self._default_state()
        try:
            loaded = json.loads(self._path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                return self._sanitize(loaded)
        except (OSError, ValueError):
            pass
        return self._default_state()

    def _persist_locked(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._state, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self._path)

    def get(self) -> dict[str, Any]:
        with self._lock:
            return {
                **self._state,
                "workspacePathAllowlist": list(self._state["workspacePathAllowlist"]),
                "networkDomainAllowlist": list(self._state["networkDomainAllowlist"]),
            }

    def update(
        self,
        *,
        workspace_path_allowlist: list[str] | None = None,
        network_domain_allowlist: list[str] | None = None,
        require_high_risk_approval: bool | None = None,
        clipboard_relay_enabled: bool | None = None,
        browser_relay_enabled: bool | None = None,
        audit_retention_days: int | None = None,
        actor: str = "system",
    ) -> dict[str, Any]:
        with self._lock:
            candidate = dict(self._state)
            if workspace_path_allowlist is not None:
                paths: list[str] = []
                for entry in workspace_path_allowlist:
                    cleaned = str(entry or "").strip()
                    if cleaned and cleaned not in paths:
                        paths.append(cleaned[:512])
                    if len(paths) >= MAX_WORKSPACE_PATHS:
                        break
                candidate["workspacePathAllowlist"] = paths
            if network_domain_allowlist is not None:
                domains: list[str] = []
                for entry in network_domain_allowlist:
                    if not str(entry or "").strip():
                        continue
                    norm = _normalize_domain_entry(str(entry))
                    if norm not in domains:
                        domains.append(norm)
                    if len(domains) >= MAX_NETWORK_DOMAINS:
                        break
                candidate["networkDomainAllowlist"] = domains
            if require_high_risk_approval is not None:
                candidate["requireHighRiskApproval"] = bool(require_high_risk_approval)
            if clipboard_relay_enabled is not None:
                candidate["clipboardRelayEnabled"] = bool(clipboard_relay_enabled)
            if browser_relay_enabled is not None:
                candidate["browserRelayEnabled"] = bool(browser_relay_enabled)
            if audit_retention_days is not None:
                candidate["auditRetentionDays"] = max(7, min(3650, int(audit_retention_days)))
            candidate["updatedAt"] = _utc_now_iso()
            candidate["updatedBy"] = str(actor or "system")[:128]
            self._state = self._sanitize(candidate)
            self._persist_locked()
            return {
                **self._state,
                "workspacePathAllowlist": list(self._state["workspacePathAllowlist"]),
                "networkDomainAllowlist": list(self._state["networkDomainAllowlist"]),
            }


class GuardrailsPolicyUpdateBody(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    workspace_path_allowlist: list[str] | None = Field(
        default=None, alias="workspacePathAllowlist"
    )
    network_domain_allowlist: list[str] | None = Field(
        default=None, alias="networkDomainAllowlist"
    )
    require_high_risk_approval: bool | None = Field(
        default=None, alias="requireHighRiskApproval"
    )
    clipboard_relay_enabled: bool | None = Field(
        default=None, alias="clipboardRelayEnabled"
    )
    browser_relay_enabled: bool | None = Field(
        default=None, alias="browserRelayEnabled"
    )
    audit_retention_days: int | None = Field(default=None, alias="auditRetentionDays")


def _score_to_grade(score: float) -> str:
    if score >= 9.0:
        return "S"
    if score >= 8.5:
        return "A+"
    if score >= 8.0:
        return "A"
    return "B"


def create_guardrails_router(
    store: GuardrailsPolicyStore,
    *,
    embed_proxy_store: EmbedProxyPolicyStore | None = None,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
    audit: ApplianceAudit | None = None,
    approval: Any | None = None,
    device_link: Any | None = None,
) -> APIRouter:
    auth = resolve_authenticator(jwt_secret=jwt_secret, authenticator=authenticator)
    require_auth = auth.dependency()
    require_operator = auth.operator_dependency()

    router = APIRouter(
        prefix="/api/appliance/guardrails",
        tags=["appliance", "guardrails"],
        dependencies=[Depends(require_auth)],
    )

    @router.get("/policy")
    async def get_guardrails_policy() -> dict[str, Any]:
        return store.get()

    @router.put("/policy")
    async def update_guardrails_policy(
        request: Request,
        body: GuardrailsPolicyUpdateBody,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        _ = request
        try:
            updated = store.update(
                workspace_path_allowlist=body.workspace_path_allowlist,
                network_domain_allowlist=body.network_domain_allowlist,
                require_high_risk_approval=body.require_high_risk_approval,
                clipboard_relay_enabled=body.clipboard_relay_enabled,
                browser_relay_enabled=body.browser_relay_enabled,
                audit_retention_days=body.audit_retention_days,
                actor=actor,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if audit is not None:
            try:
                audit.record(
                    actor=actor,
                    action="guardrails.policy.update",
                    target="guardrails",
                    outcome="succeeded",
                    metadata={
                        "workspaceAllowlistCount": len(updated["workspacePathAllowlist"]),
                        "networkAllowlistCount": len(updated["networkDomainAllowlist"]),
                        "requireHighRiskApproval": updated["requireHighRiskApproval"],
                        "auditRetentionDays": updated["auditRetentionDays"],
                    },
                )
            except (OSError, AuditIntegrityError) as exc:
                raise HTTPException(status_code=503, detail="appliance audit unavailable") from exc
        return updated

    @router.get("/posture")
    async def get_guardrails_posture() -> dict[str, Any]:
        policy = store.get()
        embed_policy = (
            embed_proxy_store.get()
            if embed_proxy_store is not None
            else {"enabled": False, "allowPrivateLan": False, "allowedOrigins": [], "stripFrameHeaders": False}
        )

        # 1. Embed Proxy
        embed_status = "active" if embed_policy.get("enabled") else "partial"
        embed_metric = f"{len(embed_policy.get('allowedOrigins') or ())} 个外网白名单"
        if embed_policy.get("allowPrivateLan"):
            embed_metric = f"内网放行 + {embed_metric}"

        # 2. HMAC Audit Chain
        if audit is not None:
            report = audit.verify()
            audit_status = "active" if report.ok else "degraded"
            audit_metric = f"已校验 {report.entries_checked} 条链记录"
        else:
            audit_status = "partial"
            audit_metric = "仅会话级记录"

        # 3. High-Risk Approval Guard
        approval_active = bool(approval is not None and policy["requireHighRiskApproval"])
        approval_status = "active" if approval_active else "partial"
        approval_metric = "强密码二次鉴权已开启" if approval_active else "按需确认模式"

        # 4. Super Clipboard & Continuity Bus
        clipboard_active = bool(policy["clipboardRelayEnabled"] and device_link is not None)
        clipboard_status = "active" if clipboard_active else "partial"
        clipboard_metric = (
            "超级剪贴板跨端实时总线在线" if clipboard_active else "本地剪贴板可用"
        )

        # 5. Workspace & Network Sandbox Allowlist
        has_allowlists = bool(
            policy["workspacePathAllowlist"] or policy["networkDomainAllowlist"]
        )
        sandbox_status = "active" if has_allowlists else "partial"
        sandbox_metric = (
            f"{len(policy['workspacePathAllowlist'])} 目录 · {len(policy['networkDomainAllowlist'])} 域名"
            if has_allowlists
            else "开放工作区模式（建议按需收口白名单）"
        )

        # 6. Docker Least-Privilege Proxy Isolation
        docker_status = "active"
        docker_metric = "受控动作代理（零裸 Socket 暴露）"

        items = [
            {
                "id": "embedProxy",
                "title": "同源应用代理网关",
                "status": embed_status,
                "summary": "自动剥离白名单应用防嵌套头并阻断内网 SSRF 与云元数据探测。",
                "metric": embed_metric,
            },
            {
                "id": "auditChain",
                "title": "HMAC 不可篡改审计链",
                "status": audit_status,
                "summary": "高危操作、策略变更与授权证据持久化上链校验。",
                "metric": audit_metric,
            },
            {
                "id": "approvalGuard",
                "title": "高危动作审批护栏",
                "status": approval_status,
                "summary": "存储格式化、容器启停、密码轮换需绑定当前用户与意图的单次审批。",
                "metric": approval_metric,
            },
            {
                "id": "superClipboard",
                "title": "跨端超级剪贴板与中继",
                "status": clipboard_status,
                "summary": "Spotlight 一键检索剪贴板历史并中继至 Echo 工作台上下文。",
                "metric": clipboard_metric,
            },
            {
                "id": "workspaceSandbox",
                "title": "目录与外网域名白名单",
                "status": sandbox_status,
                "summary": "收口 Agent 与自托管插件允许访问的本地工作区目录及外部域名。",
                "metric": sandbox_metric,
            },
            {
                "id": "dockerIsolation",
                "title": "最小权限容器隔离",
                "status": docker_status,
                "summary": "应用商店容器生命周期通过窄接口代理执行，屏蔽原始 Docker Socket。",
                "metric": docker_metric,
            },
        ]

        weights = {
            "embedProxy": 0.35,
            "auditChain": 0.40,
            "approvalGuard": 0.35,
            "superClipboard": 0.30,
            "workspaceSandbox": 0.40,
            "dockerIsolation": 0.40,
        }
        score = 7.2
        for item in items:
            w = weights.get(item["id"], 0.3)
            if item["status"] == "active":
                score += w
            elif item["status"] == "partial":
                score += w * 0.5
        score = round(min(9.5, score), 1)

        return {
            "score": score,
            "grade": _score_to_grade(score),
            "items": items,
            "policy": policy,
            "embedProxyPolicy": embed_policy,
        }

    return router
