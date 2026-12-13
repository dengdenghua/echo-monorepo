"""SQLite Knowledge Graph bi-temporal sync & 1-hop entity recall bridge."""

from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from runtime.memory.knowledge_graph.kg import KnowledgeGraph
from runtime.memory.knowledge_graph.sqlite_kg import SqliteKnowledgeGraph
from runtime.memory.knowledge_graph.triple import Triple
from runtime.memory.users._memory_dense import extract_concept_anchors
from runtime.memory.users._memory_intelligence import extract_slot_key, tokenize_mixed
from runtime.platform.models import Source

_KG_MULTI_VALUED = set(KnowledgeGraph.DEFAULT_MULTI_VALUED) | {"manages", "owns"}

_ENTITY_REL_RE = re.compile(
    r"^([^\s，,。：:]{2,12}?)(?:主要|目前|同时|也|还|并)*(?:负责|对接|管理|主导|维护|使用)(.{2,60})$"
)


def fact_to_triple_fields(fact: dict[str, Any]) -> tuple[str, str, str]:
    """Derive a structured (subject, predicate, object) triple from a memory fact."""
    content = " ".join(str(fact.get("content") or "").split()).strip()
    slot_key = str(fact.get("slot_key") or "") or extract_slot_key(content)
    category = str(fact.get("category") or "context").strip() or "context"
    scope = str(fact.get("scope") or "global").strip()
    project = str(fact.get("project") or "").strip()
    agent_id = str(fact.get("agent_id") or "").strip()

    if slot_key:
        subject = f"project:{project}" if project else "user"
        return subject, slot_key, content[:160]

    m = _ENTITY_REL_RE.match(content)
    if m:
        subj = m.group(1).strip()
        obj = m.group(2).strip(" 。.,")
        if subj and obj:
            return subj, "manages", obj[:160]

    subject = (
        f"project:{project}"
        if scope == "project" and project
        else f"agent:{agent_id}"
        if scope == "agent" and agent_id
        else "user"
    )
    return subject, category, content[:160]


def sync_fact_to_kg(fact: dict[str, Any], *, kg_path: Path) -> bool:
    """Persist ``fact`` into ``SqliteKnowledgeGraph`` with monotonic timestamps."""
    fact_id = str(fact.get("id") or "").strip()
    if not fact_id or str(fact.get("status") or "active") != "active":
        return False
    subject, predicate, obj = fact_to_triple_fields(fact)
    if not subject or not predicate or not obj:
        return False
    conf = max(0.0, min(1.0, float(fact.get("confidence", 0.85) or 0.85)))

    with SqliteKnowledgeGraph(kg_path, multi_valued_predicates=_KG_MULTI_VALUED) as kg:
        now = datetime.now(UTC)
        max_existing_ts = max((t.ts for t in kg._index.values()), default=None)
        if max_existing_ts is not None and now <= max_existing_ts:
            now = max_existing_ts + timedelta(microseconds=10)
        triple = Triple(
            subject=subject,
            predicate=predicate,
            object=obj,
            confidence=max(conf, 0.85),
            source=Source(source_id=fact_id, source_type="user", trust_score=conf),
            ts=now,
            valid_from=now,
        )
        kg.add(triple)
    return True


def kg_1hop_fact_boost(
    query: str,
    *,
    kg_path: Path,
) -> set[str]:
    """Return active fact IDs matched directly or via 1-hop shared-subject triples."""
    if not kg_path.is_file():
        return set()
    q_tokens = {t for t in tokenize_mixed(query) if len(t) >= 2}
    q_concepts = extract_concept_anchors(query)
    if not q_tokens and not q_concepts:
        return set()

    matched_subjects: set[str] = set()
    matched_fact_ids: set[str] = set()

    with SqliteKnowledgeGraph(kg_path, multi_valued_predicates=_KG_MULTI_VALUED) as kg:
        active_triples = [t for t in kg._index.values() if t.status == "active"]
        for t in active_triples:
            triple_text = f"{t.subject} {t.predicate} {t.object}"
            t_tokens = {tok for tok in tokenize_mixed(triple_text) if len(tok) >= 2}
            t_concepts = extract_concept_anchors(triple_text)
            if (q_tokens & t_tokens) or (q_concepts & t_concepts):
                matched_fact_ids.add(t.source.source_id)
                matched_subjects.add(t.subject)

        # 1-hop expansion along entity subjects (excluding catch-all generic bucket "user")
        entity_subjects = {s for s in matched_subjects if s != "user"}
        if entity_subjects:
            for t in active_triples:
                if t.subject in entity_subjects:
                    matched_fact_ids.add(t.source.source_id)

    return matched_fact_ids


def forget_fact_ids(fact_ids: set[str], *, kg_path: Path) -> None:
    """Delete derived triples for withdrawn facts, including their inactive versions."""
    if not fact_ids or not kg_path.is_file():
        return
    with closing(sqlite3.connect(kg_path)) as connection, connection:
        connection.execute(
            "DELETE FROM triples WHERE json_extract(source_json, '$.source_id') IN "
            "(SELECT value FROM json_each(?))",
            (json.dumps(sorted(fact_ids)),),
        )


def kg_stats(kg_path: Path) -> dict[str, int]:
    if not kg_path.is_file():
        return {"total_triples": 0, "active_triples": 0, "superseded_triples": 0}
    with SqliteKnowledgeGraph(kg_path, multi_valued_predicates=_KG_MULTI_VALUED) as kg:
        triples = list(kg._index.values())
        active = sum(1 for t in triples if t.status == "active")
        superseded = sum(1 for t in triples if t.status == "superseded")
        return {
            "total_triples": len(triples),
            "active_triples": active,
            "superseded_triples": superseded,
        }


__all__ = [
    "fact_to_triple_fields",
    "forget_fact_ids",
    "kg_1hop_fact_boost",
    "kg_stats",
    "sync_fact_to_kg",
]
