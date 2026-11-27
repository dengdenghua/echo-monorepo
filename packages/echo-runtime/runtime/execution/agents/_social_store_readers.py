"""Read-only filesystem & squad-canon readers for ``social_store``."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from runtime.execution.agents.aliases import canonical_agent_id
from runtime.platform.process.utils import parse_jsonc

_SQUAD_DEFAULT_RELATIONS: dict[str, dict[str, str]] = {
    "zero": {
        "kane": "白幽灵副队长 · 工程搭档",
        "eve": "联络协防 · 信任伙伴",
        "leon": "后线总管 · 旧日战友",
        "raven": "远程视野 · 前线搭档",
        "shion": "后勤分发 · 补给后盾",
        "luna": "叙事渗透 · 特别成员",
        "noah": "战略推演 · 概率参谋",
    },
    "kane": {
        "zero": "白幽灵队长 · 优先护卫",
        "eve": "行动协调 · 中枢搭档",
        "leon": "权限后援 · 时序搭档",
        "raven": "现场切入 · 设备协作",
        "noah": "系统分析 · 联合推演",
        "shion": "硬件与供应链协同",
    },
    "eve": {
        "zero": "白幽灵队长 · 信任同伴",
        "kane": "现场执行 · 默契协作",
        "leon": "后线中枢 · 战略后盾",
        "luna": "叙事沟通 · 情绪共鸣",
        "shion": "统筹调度 · 方案搭档",
        "raven": "自动化协同",
    },
    "leon": {
        "zero": "小队队长 · 重建搭档",
        "kane": "硬件执行 · 可靠下属",
        "raven": "亲自培养 · 远程尖兵",
        "eve": "行动协调 · 信任成员",
    },
    "raven": {
        "leon": "引路教官 · 后线联动",
        "zero": "小队队长 · 前哨视野",
        "kane": "硬软协同 · 现场配合",
        "eve": "指令同步 · 协同成员",
    },
    "luna": {
        "zero": "小队队长 · 收留之人",
        "eve": "情绪共鸣 · 协调搭档",
        "shion": "内容商业化搭档",
        "noah": "趋势信号协同",
    },
    "shion": {
        "zero": "小队队长 · 后勤保障",
        "luna": "内容分发 · 增长协同",
        "kane": "工程实现 · 成本核算",
        "eve": "预算与节奏协同",
    },
    "noah": {
        "zero": "战略互信 · 核心搭档",
        "kane": "工程建模 · 数据推演",
        "leon": "风控推演",
        "shion": "商业指标建模",
    },
}

_SQUAD_DEFAULT_COMMENTS: dict[str, tuple[str, str, str]] = {
    "kane": ("zero", "Zero", "撤离链路别忘了留双份，我就在信道里。"),
    "zero": ("kane", "Kane", "外围节点已经校完，你可以随时开始。"),
    "eve": ("zero", "Zero", "有你在整理退路，队伍轻松很多。"),
    "leon": ("raven", "Raven", "外设监控都在线，你安心盯后台就行。"),
    "raven": ("leon", "Leon", "屏幕日志干净，继续保持观察节奏。"),
    "luna": ("eve", "Eve", "节奏感真好，记得留一点留白给读者。"),
    "shion": ("luna", "Luna", "补给比行动早一拍抵达，不愧是紫苑姐。"),
    "noah": ("zero", "Zero", "剩下那 1%，就交给我们自己改写。"),
}

_DIARY_HEADING_RE = re.compile(r"^##\s+(\d{2}:\d{2}(?::\d{2})?)\s*$")


def _read_agent_profile_doc(agent_id: str, agents_root: Path) -> dict[str, Any]:
    canonical = canonical_agent_id(agent_id)
    for candidate in (agent_id, canonical):
        path = agents_root / candidate / "profile.jsonc"
        if path.is_file():
            try:
                parsed = parse_jsonc(path.read_text(encoding="utf-8"))
                if isinstance(parsed, dict):
                    return parsed
            except (OSError, ValueError, TypeError):
                return {}
    return {}


def _agent_display_name(agent_id: str, profile_doc: dict[str, Any]) -> str:
    raw = profile_doc.get("name") or profile_doc.get("display_name")
    return str(raw).strip() if raw else agent_id.capitalize()


def _agent_avatar_url(agent_id: str, agents_root: Path) -> str | None:
    canonical = canonical_agent_id(agent_id)
    for candidate in (agent_id, canonical):
        agent_dir = agents_root / candidate
        for ext in ("png", "webp", "jpg", "jpeg", "svg"):
            if (agent_dir / f"avatar.{ext}").is_file():
                return f"/api/agents/{candidate}/avatar"
    return None


def _read_diary_entries(agent_id: str, agents_root: Path) -> list[dict[str, Any]]:
    canonical = canonical_agent_id(agent_id)
    diary_dir: Path | None = None
    for candidate in (agent_id, canonical):
        cand_dir = agents_root / candidate / "agent-core" / "diary"
        if cand_dir.is_dir():
            diary_dir = cand_dir
            break
    if diary_dir is None:
        return []

    entries: list[dict[str, Any]] = []
    for path in sorted(diary_dir.glob("*.md"), reverse=True):
        date_str = path.stem
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except (OSError, UnicodeDecodeError):
            continue
        blocks: list[tuple[str, list[str]]] = []
        current_time = "09:00:00"
        buf: list[str] = []
        for line in lines:
            match = _DIARY_HEADING_RE.match(line.strip())
            if match:
                if buf and any(item.strip() for item in buf):
                    blocks.append((current_time, buf))
                raw_time = match.group(1)
                current_time = raw_time if len(raw_time) == 8 else f"{raw_time}:00"
                buf = []
            else:
                buf.append(line)
        if buf and any(item.strip() for item in buf):
            blocks.append((current_time, buf))

        for idx, (hms, body_lines) in enumerate(blocks):
            body = "\n".join(body_lines).strip()
            if not body:
                continue
            entries.append(
                {
                    "id": f"diary:{date_str}:{idx}",
                    "agent_id": agent_id,
                    "category": "diary",
                    "title": date_str,
                    "content": body,
                    "tags": ["diary"],
                    "source": "diary",
                    "readonly": True,
                    "linked_moment_id": None,
                    "created_at": f"{date_str}T{hms}",
                }
            )
    return entries


def _turn_entries_from_scores(
    agent_id: str,
    scores: list[Any],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    turns_total = len(scores)
    if turns_total > 0:
        success_count = sum(1 for row in scores if row.score >= 0.8)
        success_rate: float | None = round(success_count / turns_total, 4)
        avg_rounds = round(sum(row.rounds for row in scores) / turns_total, 1)
    else:
        success_rate = None
        avg_rounds = 0.0

    entries: list[dict[str, Any]] = []
    for idx, row in enumerate(scores[:15]):
        entries.append(
            {
                "id": f"score:{row.turn_id or idx}:{row.ts}",
                "agent_id": agent_id,
                "category": "task_trace",
                "title": f"{row.reason} ({int(round(row.score * 100))}%)",
                "content": f"rounds={row.rounds} · tokens={row.input_tokens + row.output_tokens}",
                "tags": [row.reason],
                "source": "turn_score",
                "readonly": True,
                "linked_moment_id": None,
                "created_at": row.ts,
            }
        )
    metrics = {
        "turns_total": turns_total,
        "success_rate": success_rate,
        "avg_rounds": avg_rounds,
    }
    return metrics, entries


def _count_sessions(agent_id: str, agents_root: Path) -> int:
    canonical = canonical_agent_id(agent_id)
    for candidate in (agent_id, canonical):
        sess_dir = agents_root / candidate / "sessions"
        if sess_dir.is_dir():
            try:
                return sum(1 for _ in sess_dir.glob("*.jsonl"))
            except OSError:
                return 0
    return 0


def _build_peers(
    agent_id: str,
    profile_doc: dict[str, Any],
    store: dict[str, Any],
    agents_root: Path,
    peers_snapshot: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    canonical = canonical_agent_id(agent_id)
    char = profile_doc.get("character_profile")
    char_rels = (char.get("relationships") if isinstance(char, dict) else None) or {}
    explicit_relations = {
        canonical_agent_id(str(k).lower()): str(v).strip()
        for k, v in char_rels.items()
        if str(k).strip()
    }
    squad_relations = _SQUAD_DEFAULT_RELATIONS.get(canonical, {})

    candidates: dict[str, dict[str, Any]] = {}
    if peers_snapshot:
        for item in peers_snapshot:
            pid = str(item.get("name") or "").strip()
            if pid and pid != agent_id and pid != "admin":
                candidates[pid] = {
                    "display_name": item.get("display_name") or pid.capitalize(),
                    "avatar_url": item.get("avatar_url"),
                }
    elif agents_root.is_dir():
        for child in sorted(agents_root.iterdir()):
            if child.is_dir() and (child / "profile.jsonc").is_file():
                pid = child.name
                if pid not in (agent_id, canonical, "admin", "_shared", "general"):
                    pdoc = _read_agent_profile_doc(pid, agents_root)
                    candidates[pid] = {
                        "display_name": _agent_display_name(pid, pdoc),
                        "avatar_url": _agent_avatar_url(pid, agents_root),
                    }

    ordered_ids: list[str] = []
    for preferred in [*explicit_relations.keys(), *squad_relations.keys()]:
        if preferred in candidates and preferred not in ordered_ids:
            ordered_ids.append(preferred)
    for pid in candidates:
        if pid not in ordered_ids:
            ordered_ids.append(pid)

    peers: list[dict[str, Any]] = []
    for pid in ordered_ids[:7]:
        pdoc = _read_agent_profile_doc(pid, agents_root)
        char_doc = pdoc.get("character_profile")
        epithet = str(char_doc.get("epithet") or "").strip() if isinstance(char_doc, dict) else ""
        stored_profile = (store.get("profiles") or {}).get(pid) or {}
        relation = explicit_relations.get(pid) or squad_relations.get(pid) or epithet or "协作队友"
        peers.append(
            {
                "agent_id": pid,
                "display_name": candidates[pid]["display_name"],
                "avatar_url": candidates[pid].get("avatar_url")
                or _agent_avatar_url(pid, agents_root),
                "relation": relation,
                "epithet": epithet,
                "mood": str(stored_profile.get("mood") or "focused"),
            }
        )
    return peers
