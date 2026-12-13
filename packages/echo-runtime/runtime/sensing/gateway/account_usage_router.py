from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from math import ceil
from sqlite3 import Error as SQLiteError
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from runtime.safety.auth.scope import scope_from_request


def _envelope(data: Any) -> dict[str, Any]:
    return {"success": True, "data": data, "error": None, "meta": {}}


def _money(value: float) -> str:
    text = f"{max(0.0, value):.6f}".rstrip("0").rstrip(".")
    return text or "0"


def _iso(value: datetime | None) -> str:
    if value is None:
        value = datetime.now(UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _month_window(now: datetime | None = None) -> tuple[datetime, datetime]:
    current = (now or datetime.now(UTC)).astimezone(UTC)
    start = current.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    if start.month == 12:
        end = start.replace(year=start.year + 1, month=1)
    else:
        end = start.replace(month=start.month + 1)
    return start, end


def _period_window(period: str | None) -> tuple[str, datetime | None, datetime | None]:
    normalized = (period or "month").strip().lower()
    now = datetime.now(UTC)
    if normalized in {"all", "lifetime"}:
        return "all", None, None
    if normalized in {"day", "today"}:
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        return "day", start, start + timedelta(days=1)
    if normalized in {"week", "7d"}:
        start = now - timedelta(days=7)
        return "week", start, now
    start, end = _month_window(now)
    return "month", start, end


def _engine_for_model(model: str | None) -> str:
    normalized = (model or "").strip().lower()
    for engine in ("antigravity", "codebuddy", "dsh", "acp", "opencode", "codex"):
        if normalized == engine or normalized.startswith(f"{engine}/"):
            return engine
    return "echo"


_SUPPORTED_ENGINES = frozenset(
    {"echo", "codex", "opencode", "codebuddy", "antigravity", "dsh", "acp"}
)


def _aware_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    aware = value.replace(tzinfo=UTC) if value.tzinfo is None else value
    return aware.astimezone(UTC)


def _account_tokens(journal: Any, scope: Any, *, include_codebuddy: bool = True) -> list:
    events = list(journal.read_by_type("token_usage", scope=scope))
    store = getattr(journal, "codebuddy_usage", None)
    return store.merge(events, scope) if include_codebuddy and store is not None else events


def _aggregate_engine_buckets(
    journal: Any,
    *,
    engine: str,
    thread_id: str | None,
    scope: Any,
) -> dict[str, dict[str, Any]]:
    try:
        token_events = _account_tokens(journal, scope, include_codebuddy=engine == "codebuddy")
    except (SQLiteError, OSError, ImportError, AttributeError, TypeError, ValueError) as exc:
        raise HTTPException(503, "local usage journal unavailable") from exc

    now_utc = datetime.now(UTC)
    today_local = now_utc.astimezone().date()
    cutoff_5h = now_utc - timedelta(hours=5)
    cutoff_7d = now_utc - timedelta(days=7)

    def empty_acc() -> dict[str, Any]:
        return {"in": 0, "out": 0, "req": 0, "cost": 0.0}

    def add(acc: dict[str, Any], in_tok: int, out_tok: int, cost: float) -> None:
        acc["in"] += in_tok
        acc["out"] += out_tok
        acc["req"] += 1
        acc["cost"] += cost

    today_acc = empty_acc()
    last_5h_acc = empty_acc()
    last_7d_acc = empty_acc()
    thread_acc = empty_acc()
    target_thread = (thread_id or "").strip()
    latest_receipt_at = None
    latest_charge = None

    for ev in token_events:
        if _engine_for_model(getattr(ev, "model", None)) != engine:
            continue
        in_tok = max(0, int(getattr(ev, "input_tokens", 0) or 0))
        out_tok = max(0, int(getattr(ev, "output_tokens", 0) or 0))
        cost = max(0.0, float(getattr(ev, "cost_usd", 0.0) or 0.0))
        ts_utc = _aware_utc(getattr(ev, "ts", None))
        if ts_utc is not None:
            if ts_utc.astimezone().date() == today_local:
                add(today_acc, in_tok, out_tok, cost)
            if ts_utc >= cutoff_5h:
                add(last_5h_acc, in_tok, out_tok, cost)
            if ts_utc >= cutoff_7d:
                add(last_7d_acc, in_tok, out_tok, cost)
        ev_conv = str(getattr(ev, "conversation_id", None) or "").strip()
        ev_sess = str(getattr(ev, "session_id", None) or "").strip()
        if target_thread and (ev_conv == target_thread or ev_sess == target_thread):
            add(thread_acc, in_tok, out_tok, cost)
            if ts_utc is not None and (latest_receipt_at is None or ts_utc > latest_receipt_at):
                latest_receipt_at = ts_utc
                latest_charge = getattr(ev, "charged_credits", None)

    def serialize(acc: dict[str, Any]) -> dict[str, Any]:
        return {
            "input_tokens": acc["in"],
            "output_tokens": acc["out"],
            "total_tokens": acc["in"] + acc["out"],
            "requests": acc["req"],
            "cost_usd": _money(float(acc["cost"])),
        }

    return {
        "today": serialize(today_acc),
        "last_5h": serialize(last_5h_acc),
        "last_7d": serialize(last_7d_acc),
        "thread": {
            **serialize(thread_acc),
            **({"last_charge_credits": latest_charge} if engine == "codebuddy" else {}),
        },
    }


def _in_window(
    value: datetime | None,
    start: datetime | None,
    end: datetime | None,
) -> bool:
    if value is None:
        return True
    current = value.astimezone(UTC)
    if start is not None and current < start:
        return False
    return not (end is not None and current >= end)


@dataclass(frozen=True)
class _UsageRow:
    event_id: str
    event_type: str
    cost: float
    tokens_input: int
    tokens_output: int
    created_at: datetime | None
    tokens_cached: int = 0
    tokens_thinking: int = 0
    model: str | None = None
    product: str | None = None
    source: str | None = None
    metadata: dict[str, Any] | None = None

    @property
    def total_tokens(self) -> int:
        return self.tokens_input + self.tokens_output


def _event_id(ev: Any) -> str:
    return str(getattr(ev, "event_id", "") or "")


def _usage_rows(
    journal: Any,
    *,
    start: datetime | None = None,
    end: datetime | None = None,
    scope: Any = None,
) -> list[_UsageRow]:
    rows: list[_UsageRow] = []

    try:
        token_events = _account_tokens(journal, scope)
    except SQLiteError as exc:
        raise HTTPException(503, "local usage receipts unavailable") from exc
    except (OSError, ImportError, AttributeError, TypeError, ValueError):
        token_events = []
    for ev in token_events:
        if not _in_window(getattr(ev, "ts", None), start, end):
            continue
        input_tokens = int(getattr(ev, "input_tokens", 0) or 0)
        output_tokens = int(getattr(ev, "output_tokens", 0) or 0)
        cached_tokens = int(getattr(ev, "cached_tokens", 0) or 0)
        thinking_tokens = int(getattr(ev, "thinking_tokens", 0) or 0)
        rows.append(
            _UsageRow(
                event_id=_event_id(ev),
                event_type="completion",
                cost=float(getattr(ev, "cost_usd", 0.0) or 0.0),
                tokens_input=max(0, input_tokens),
                tokens_output=max(0, output_tokens),
                tokens_cached=max(0, cached_tokens),
                tokens_thinking=max(0, thinking_tokens),
                model=str(getattr(ev, "model", "") or "") or None,
                product="chat",
                source="journal:token_usage",
                created_at=getattr(ev, "ts", None),
                metadata={
                    "task_id": str(getattr(ev, "task_id", "") or ""),
                    "iteration": int(getattr(ev, "iteration", 0) or 0),
                    "conversation_id": getattr(ev, "conversation_id", None),
                    "session_id": str(getattr(ev, "session_id", "") or ""),
                    "agent_id": getattr(ev, "agent_id", None),
                },
            )
        )

    try:
        budget_events = list(journal.read_by_type("budget_commit", scope=scope))
    except (OSError, ImportError, AttributeError, TypeError, ValueError):
        budget_events = []
    for ev in budget_events:
        if not _in_window(getattr(ev, "ts", None), start, end):
            continue
        cost = getattr(ev, "cost", None)
        input_tokens = int(getattr(cost, "tokens_in", 0) or 0)
        output_tokens = int(getattr(cost, "tokens_out", 0) or 0)
        rows.append(
            _UsageRow(
                event_id=_event_id(ev),
                event_type="agent_run",
                cost=float(getattr(cost, "usd", 0.0) or 0.0),
                tokens_input=max(0, input_tokens),
                tokens_output=max(0, output_tokens),
                product="agent",
                source="journal:budget_commit",
                created_at=getattr(ev, "ts", None),
                metadata={
                    "task_id": str(getattr(ev, "task_id", "") or ""),
                    "actor": getattr(ev, "actor", None),
                    "reason": getattr(ev, "reason", ""),
                },
            )
        )

    return sorted(
        rows, key=lambda row: row.created_at or datetime.min.replace(tzinfo=UTC), reverse=True
    )


def _summary(rows: list[_UsageRow], period: str, *, user_id: str = "local") -> dict[str, Any]:
    by_model: dict[str, dict[str, Any]] = {}
    by_event_type: dict[str, int] = {}
    total_cost = 0.0
    total_tokens = 0

    for row in rows:
        total_cost += row.cost
        total_tokens += row.total_tokens
        by_event_type[row.event_type] = by_event_type.get(row.event_type, 0) + 1
        if row.model:
            model_entry = by_model.setdefault(row.model, {"count": 0, "_cost": 0.0})
            model_entry["count"] += 1
            model_entry["_cost"] += row.cost

    rendered_by_model = {
        model: {"count": int(data["count"]), "cost": _money(float(data["_cost"]))}
        for model, data in by_model.items()
    }
    most_used_model = None
    if rendered_by_model:
        most_used_model = max(
            rendered_by_model.items(),
            key=lambda item: (item[1]["count"], item[0]),
        )[0]

    return {
        "user_id": user_id,
        "period": period,
        "total_cost": _money(total_cost),
        "total_requests": len(rows),
        "total_tokens": total_tokens,
        "by_model": rendered_by_model,
        "by_event_type": by_event_type,
        "most_used_model": most_used_model,
    }


def _analytics_window(
    period: str | None, *, now_utc: datetime | None = None
) -> tuple[str, datetime | None, datetime | None]:
    normalized = (period or "7d").strip().lower()
    now = (now_utc or datetime.now(UTC)).astimezone(UTC)
    if normalized in {"5h", "five_hours"}:
        return "5h", now - timedelta(hours=5), now
    if normalized in {"today", "day"}:
        local_start = now.astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
        return "today", local_start.astimezone(UTC), now
    if normalized in {"30d", "month"}:
        return "30d", now - timedelta(days=30), now
    if normalized in {"all", "lifetime"}:
        return "all", None, None
    return "7d", now - timedelta(days=7), now


def _build_trend_buckets(
    rows: list[_UsageRow],
    *,
    period: str,
    now_local: datetime,
) -> list[dict[str, Any]]:
    def empty_bucket(key: str, label: str) -> dict[str, Any]:
        return {
            "key": key,
            "label": label,
            "input_tokens": 0,
            "cached_tokens": 0,
            "thinking_tokens": 0,
            "output_tokens": 0,
            "total_tokens": 0,
            "cost_usd": 0.0,
            "requests": 0,
        }

    buckets: dict[str, dict[str, Any]] = {}
    now_utc = now_local.astimezone(UTC)
    # Rolling totals start partway through a calendar hour/day. Anchor the
    # chart to the same instant and use elapsed UTC time across DST changes.
    rolling = period in {"5h", "7d", "30d"}
    step = timedelta(hours=1) if period == "5h" else timedelta(days=1)
    count = {"5h": 5, "7d": 7, "30d": 30}.get(period, 0)
    start = now_utc - count * step
    if rolling:
        for index in range(count):
            instant = start + index * step
            key = instant.isoformat(timespec="minutes")
            label = instant.astimezone().strftime("%H:%M" if period == "5h" else "%m-%d")
            buckets[key] = empty_bucket(key, label)
    elif period == "today":
        start_hour = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
        hour_count = max(6, now_local.hour + 1)
        for hr in range(hour_count):
            dt = start_hour + timedelta(hours=hr)
            key = dt.strftime("%Y-%m-%dT%H")
            buckets[key] = empty_bucket(key, dt.strftime("%H:00"))
    else:
        dates = sorted(
            {
                timestamp.astimezone().date()
                for r in rows
                if (timestamp := _aware_utc(r.created_at)) is not None
            }
        )[-14:]
        if not dates:
            dates = [now_local.date()]
        for d in dates:
            key = d.isoformat()
            buckets[key] = empty_bucket(key, d.strftime("%m-%d"))

    ordered = list(buckets.values())
    for row in rows:
        ts_utc = _aware_utc(row.created_at)
        if rolling:
            index = (ts_utc - start) // step if ts_utc is not None else count - 1
            if not 0 <= index < count:
                continue
            b = ordered[index]
        else:
            local_dt = ts_utc.astimezone() if ts_utc is not None else now_local
            key = (
                local_dt.strftime("%Y-%m-%dT%H")
                if period == "today"
                else local_dt.date().isoformat()
            )
            if key not in buckets:
                continue
            b = buckets[key]
        cached = min(row.tokens_cached, row.tokens_input)
        thinking = min(row.tokens_thinking, row.tokens_output)
        b["input_tokens"] += row.tokens_input
        b["cached_tokens"] += cached
        b["thinking_tokens"] += thinking
        b["output_tokens"] += row.tokens_output
        b["total_tokens"] += row.total_tokens
        b["cost_usd"] = round(b["cost_usd"] + row.cost, 6)
        b["requests"] += 1

    return ordered


def _rank_usage_groups(
    by_engine_acc: dict[str, dict[str, Any]],
    by_model_acc: dict[tuple[str, str], dict[str, Any]],
    by_task_acc: dict[str, dict[str, Any]],
    total_tokens: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    by_engine = sorted(
        by_engine_acc.values(),
        key=lambda item: (item["total_tokens"], item["cost_usd"]),
        reverse=True,
    )
    for item in by_engine:
        item["share_pct"] = (
            round((item["total_tokens"] / total_tokens) * 100.0, 1) if total_tokens > 0 else 0.0
        )

    by_model = sorted(
        by_model_acc.values(),
        key=lambda item: (item["total_tokens"], item["cost_usd"]),
        reverse=True,
    )[:12]
    for item in by_model:
        item["avg_cost_usd"] = (
            round(item["cost_usd"] / item["requests"], 6) if item["requests"] > 0 else 0.0
        )
        item["share_pct"] = (
            round((item["total_tokens"] / total_tokens) * 100.0, 1) if total_tokens > 0 else 0.0
        )

    by_task = sorted(
        by_task_acc.values(),
        key=lambda item: (item["cost_usd"], item["total_tokens"], item["last_ts"] or ""),
        reverse=True,
    )[:30]
    for item in by_task:
        item["cache_hit_rate"] = (
            round(item["cached_tokens"] / item["input_tokens"], 4)
            if item["input_tokens"] > 0
            else 0.0
        )
    return by_engine, by_model, by_task


def _usage_insights(
    total_in: int,
    total_cost: float,
    cache_hit_rate: float,
    estimated_cache_savings_usd: float,
    by_model: list[dict[str, Any]],
) -> list[dict[str, str]]:
    insights: list[dict[str, str]] = []
    if total_in >= 10_000 and cache_hit_rate >= 0.4:
        insights.append(
            {
                "kind": "good",
                "code": "cache_efficient",
                "title": "Prompt 缓存复用表现优秀",
                "detail": f"缓存命中率达 {round(cache_hit_rate * 100, 1)}%，估算节省约 ${estimated_cache_savings_usd:.4f}。",
            }
        )
    elif total_in >= 20_000 and cache_hit_rate < 0.2:
        insights.append(
            {
                "kind": "tip",
                "code": "low_cache_hit",
                "title": "上下文缓存命中偏低",
                "detail": "长对话频繁更换提示前缀或模型会降低缓存复用；建议保持系统指令稳定并适时开启自动压缩。",
            }
        )
    if len(by_model) >= 2 and total_cost >= 0.05:
        top_model = max(by_model, key=lambda m: m["cost_usd"])
        top_share = top_model["cost_usd"] / total_cost
        if top_share >= 0.8:
            insights.append(
                {
                    "kind": "tip",
                    "code": "top_model_share",
                    "title": f"{top_model['model']} 占用了大部分花费",
                    "detail": f"该模型占当前周期花费的 {round(top_share * 100, 1)}%；日常轻量任务可切换性价比更高的模型。",
                }
            )
    return insights


def _build_usage_analytics(
    journal: Any,
    *,
    period: str,
    scope: Any = None,
    user_id: str = "local",
) -> dict[str, Any]:
    now_utc = datetime.now(UTC)
    normalized_period, win_start, win_end = _analytics_window(period, now_utc=now_utc)
    now_local = now_utc.astimezone()
    all_rows = _usage_rows(journal, scope=scope)

    def summarize_window(w_period: str) -> dict[str, Any]:
        _, s, e = _analytics_window(w_period, now_utc=now_utc)
        matched = [r for r in all_rows if _in_window(_aware_utc(r.created_at), s, e)]
        return {
            "total_tokens": sum(r.total_tokens for r in matched),
            "cost_usd": round(sum(r.cost for r in matched), 6),
            "requests": len(matched),
        }

    windows = {key: summarize_window(key) for key in ("5h", "today", "7d", "30d")}
    filtered = [r for r in all_rows if _in_window(_aware_utc(r.created_at), win_start, win_end)]

    total_in = 0
    total_out = 0
    total_cached = 0
    total_thinking = 0
    total_cost = 0.0
    by_engine_acc: dict[str, dict[str, Any]] = {}
    by_model_acc: dict[tuple[str, str], dict[str, Any]] = {}
    by_task_acc: dict[str, dict[str, Any]] = {}

    for row in filtered:
        cached = min(row.tokens_cached, row.tokens_input)
        thinking = min(row.tokens_thinking, row.tokens_output)
        total_in += row.tokens_input
        total_out += row.tokens_output
        total_cached += cached
        total_thinking += thinking
        total_cost += row.cost

        engine = _engine_for_model(row.model)
        eng_entry = by_engine_acc.setdefault(
            engine,
            {
                "engine": engine,
                "requests": 0,
                "input_tokens": 0,
                "cached_tokens": 0,
                "thinking_tokens": 0,
                "output_tokens": 0,
                "total_tokens": 0,
                "cost_usd": 0.0,
            },
        )
        eng_entry["requests"] += 1
        eng_entry["input_tokens"] += row.tokens_input
        eng_entry["cached_tokens"] += cached
        eng_entry["thinking_tokens"] += thinking
        eng_entry["output_tokens"] += row.tokens_output
        eng_entry["total_tokens"] += row.total_tokens
        eng_entry["cost_usd"] = round(eng_entry["cost_usd"] + row.cost, 6)

        model_name = row.model or (engine if engine != "echo" else "unknown")
        mod_key = (model_name, engine)
        mod_entry = by_model_acc.setdefault(
            mod_key,
            {
                "model": model_name,
                "engine": engine,
                "requests": 0,
                "input_tokens": 0,
                "cached_tokens": 0,
                "thinking_tokens": 0,
                "output_tokens": 0,
                "total_tokens": 0,
                "cost_usd": 0.0,
            },
        )
        mod_entry["requests"] += 1
        mod_entry["input_tokens"] += row.tokens_input
        mod_entry["cached_tokens"] += cached
        mod_entry["thinking_tokens"] += thinking
        mod_entry["output_tokens"] += row.tokens_output
        mod_entry["total_tokens"] += row.total_tokens
        mod_entry["cost_usd"] = round(mod_entry["cost_usd"] + row.cost, 6)

        meta = row.metadata or {}
        tid = (
            str(meta.get("task_id") or "").strip()
            or str(meta.get("conversation_id") or "").strip()
            or str(meta.get("session_id") or "").strip()
            or "(unbound)"
        )
        thread_id = (
            str(meta.get("conversation_id") or "").strip()
            or str(meta.get("session_id") or "").strip()
            or None
        )
        ts_iso = _iso(row.created_at) if row.created_at else None
        t_entry = by_task_acc.setdefault(
            tid,
            {
                "task_id": tid,
                "thread_id": thread_id,
                "engine": engine,
                "model": model_name,
                "requests": 0,
                "input_tokens": 0,
                "cached_tokens": 0,
                "thinking_tokens": 0,
                "output_tokens": 0,
                "total_tokens": 0,
                "cost_usd": 0.0,
                "last_ts": ts_iso,
            },
        )
        if not t_entry["thread_id"] and thread_id:
            t_entry["thread_id"] = thread_id
        t_entry["requests"] += 1
        t_entry["input_tokens"] += row.tokens_input
        t_entry["cached_tokens"] += cached
        t_entry["thinking_tokens"] += thinking
        t_entry["output_tokens"] += row.tokens_output
        t_entry["total_tokens"] += row.total_tokens
        t_entry["cost_usd"] = round(t_entry["cost_usd"] + row.cost, 6)
        if ts_iso and (t_entry["last_ts"] is None or ts_iso > t_entry["last_ts"]):
            t_entry["last_ts"] = ts_iso

    total_tokens = total_in + total_out
    req_count = len(filtered)
    cache_hit_rate = round(total_cached / total_in, 4) if total_in > 0 else 0.0
    estimated_cache_savings_usd = (
        round(
            total_cost
            * (total_in / max(1, total_tokens))
            * (total_cached / max(1, total_in))
            * 0.75,
            6,
        )
        if total_cached > 0 and total_cost > 0 and total_in > 0
        else 0.0
    )

    by_engine, by_model, by_task = _rank_usage_groups(
        by_engine_acc, by_model_acc, by_task_acc, total_tokens
    )

    insights = _usage_insights(
        total_in, total_cost, cache_hit_rate, estimated_cache_savings_usd, by_model
    )

    return {
        "user_id": user_id,
        "period": normalized_period,
        "totals": {
            "input_tokens": total_in,
            "uncached_input_tokens": max(0, total_in - total_cached),
            "cached_tokens": total_cached,
            "thinking_tokens": total_thinking,
            "output_tokens": total_out,
            "total_tokens": total_tokens,
            "total_cost_usd": round(total_cost, 6),
            "cache_hit_rate": cache_hit_rate,
            "estimated_cache_savings_usd": estimated_cache_savings_usd,
            "total_requests": req_count,
            "task_count": len(by_task_acc),
            "avg_tokens_per_request": round(total_tokens / req_count, 1) if req_count else 0.0,
            "avg_cost_per_request": round(total_cost / req_count, 6) if req_count else 0.0,
        },
        "windows": windows,
        "trend": _build_trend_buckets(filtered, period=normalized_period, now_local=now_local),
        "by_engine": by_engine,
        "by_model": by_model,
        "by_task": by_task,
        "insights": insights[:3],
    }


def create_account_usage_router(
    *,
    journal: Any,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    def _auth_dep(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        if require_auth and principal is None:
            raise HTTPException(401, "authentication required")
        request.state.usage_scope = scope_from_request(request)
        request.state.usage_actor = principal.actor_id if principal is not None else "local"

    router = APIRouter(tags=["account", "usage"], dependencies=[Depends(_auth_dep)])

    @router.get("/api/account/usage")
    def account_usage(request: Request) -> dict[str, Any]:
        period_start, period_end = _month_window()
        rows = _usage_rows(
            journal,
            start=period_start,
            end=period_end,
            scope=getattr(request.state, "usage_scope", None),
        )
        total_tokens = sum(row.total_tokens for row in rows)
        total_cost = sum(row.cost for row in rows)
        return _envelope(
            {
                "user_id": getattr(request.state, "usage_actor", "local"),
                "plan_id": "local",
                "period_start": _iso(period_start),
                "period_end": _iso(period_end),
                "requests_used": len(rows),
                "requests_limit": 0,
                "tokens_used": total_tokens,
                "tokens_limit": 0,
                "cost_incurred": _money(total_cost),
                "bonus_used": "0",
                "requests_remaining": 0,
                "usage_percentage": 0,
            }
        )

    @router.get("/api/account/usage/summary")
    def account_usage_summary(
        request: Request,
        period: str = Query(default="month"),
    ) -> dict[str, Any]:
        normalized, start, end = _period_window(period)
        return _envelope(
            _summary(
                _usage_rows(
                    journal,
                    start=start,
                    end=end,
                    scope=getattr(request.state, "usage_scope", None),
                ),
                normalized,
                user_id=getattr(request.state, "usage_actor", "local"),
            )
        )

    @router.get("/api/account/usage/analytics")
    def account_usage_analytics(
        request: Request,
        period: str = Query(default="7d"),
    ) -> dict[str, Any]:
        return _envelope(
            _build_usage_analytics(
                journal,
                period=period,
                scope=getattr(request.state, "usage_scope", None),
                user_id=getattr(request.state, "usage_actor", "local"),
            )
        )

    @router.get("/api/account/usage/engine-summary")
    def account_engine_usage_summary(
        request: Request,
        engine: str = Query(default="echo"),
        thread_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        normalized_engine = engine.strip().lower()
        if normalized_engine not in _SUPPORTED_ENGINES:
            raise HTTPException(400, "unsupported engine")
        buckets = _aggregate_engine_buckets(
            journal,
            engine=normalized_engine,
            thread_id=thread_id,
            scope=getattr(request.state, "usage_scope", None),
        )
        return _envelope(
            {
                "engine": normalized_engine,
                **buckets,
            }
        )

    @router.get("/api/account/usage/events")
    def account_usage_events(
        request: Request,
        limit: int = Query(default=20, ge=1, le=200),
        page: int = Query(default=1, ge=1),
        event_type: str | None = Query(default=None),
        period: str = Query(default="month"),
    ) -> dict[str, Any]:
        _normalized, start, end = _period_window(period)
        rows = _usage_rows(
            journal,
            start=start,
            end=end,
            scope=getattr(request.state, "usage_scope", None),
        )
        if event_type:
            rows = [row for row in rows if row.event_type == event_type]
        total = len(rows)
        offset = (page - 1) * limit
        selected = rows[offset : offset + limit]
        return _envelope(
            {
                "data": [
                    {
                        "event_id": row.event_id,
                        "user_id": getattr(request.state, "usage_actor", "local"),
                        "event_type": row.event_type,
                        "product": row.product,
                        "model": row.model,
                        "cost": _money(row.cost),
                        "tokens_input": row.tokens_input,
                        "tokens_output": row.tokens_output,
                        "metadata": row.metadata or {},
                        "source": row.source,
                        "created_at": _iso(row.created_at),
                    }
                    for row in selected
                ],
                "pagination": {
                    "total": total,
                    "page": page,
                    "page_size": limit,
                    "total_pages": ceil(total / limit) if total else 0,
                },
            }
        )

    @router.get("/api/account/billing")
    def account_billing_summary(request: Request) -> dict[str, Any]:
        period_start, period_end = _month_window()
        rows = _usage_rows(
            journal,
            start=period_start,
            end=period_end,
            scope=getattr(request.state, "usage_scope", None),
        )
        current_period_cost = _money(sum(row.cost for row in rows))
        return _envelope(
            {
                "user_id": getattr(request.state, "usage_actor", "local"),
                "current_balance": "0",
                "bonus_balance": "0",
                "current_period_cost": current_period_cost,
                "last_invoice_date": None,
                "last_invoice_amount": None,
                "next_billing_date": None,
            }
        )

    @router.get("/api/account/billing/history")
    def account_billing_history(
        limit: int = Query(default=20, ge=1, le=200),
        page: int = Query(default=1, ge=1),
    ) -> dict[str, Any]:
        return _envelope(
            {
                "data": [],
                "pagination": {
                    "total": 0,
                    "page": page,
                    "page_size": limit,
                    "total_pages": 0,
                },
            }
        )

    return router


__all__ = ["create_account_usage_router"]
