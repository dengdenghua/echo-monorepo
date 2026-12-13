"""Persistent dense vector cache & bilingual two-stage reranker for Echo Memory V2.5."""

from __future__ import annotations

import contextlib
import hashlib
import json
import math
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from runtime.memory.hemolymph import embedding_backend
from runtime.memory.users._memory_intelligence import (
    _parse_iso_utc,
    cosine_tokens,
    detect_query_intent,
    extract_slot_key,
    infer_memory_type,
    tokenize_mixed,
)
from runtime.platform.io import atomic_write_json

_CONCEPT_CLUSTERS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "c_database",
        re.compile(
            r"(sqlite|postgres|postgresql|mysql|duckdb|database|\bdb\b|数据库|锁死|库表)",
            re.IGNORECASE,
        ),
    ),
    (
        "c_deploy",
        re.compile(r"(deploy|rollout|release|publish|ci/cd|上线|部署|发布|构建)", re.IGNORECASE),
    ),
    (
        "c_shell",
        re.compile(
            r"(electron|echo-shell|tauri|native\s+shell|桌面壳|宿主|窗口框架)", re.IGNORECASE
        ),
    ),
    (
        "c_residence",
        re.compile(
            r"(live\s+in|living|reside|moved?\s+to|where\s+do\s+i\s+live|city|住在|定居|搬去|搬到|居住|城市)",
            re.IGNORECASE,
        ),
    ),
    (
        "c_diet",
        re.compile(
            r"(diet|allergic|favorite\s+food|eat|drink|忌口|过敏|不吃|香菜|咖啡|奶茶|饮食)",
            re.IGNORECASE,
        ),
    ),
    (
        "c_testing",
        re.compile(
            r"(test|pytest|vitest|unit\s+test|regression|e2e|测试|回归|单测|验收)", re.IGNORECASE
        ),
    ),
    (
        "c_auth",
        re.compile(
            r"(auth|token|secret|api\s*key|password|otp|认证|密钥|令牌|验证码|权限)", re.IGNORECASE
        ),
    ),
    (
        "c_schedule",
        re.compile(
            r"(meeting|schedule|calendar|deadline|friday|周报|会议|日程|例会|待办)", re.IGNORECASE
        ),
    ),
    (
        "c_mobile",
        re.compile(r"(mobile|android|phone|pixel|shizuku|手机|随身|移动端|通知栏)", re.IGNORECASE),
    ),
    (
        "c_cinema",
        re.compile(r"(cinema|movie|video|mpv|ffmpeg|hdr|影院|电影|硬解|播放器)", re.IGNORECASE),
    ),
    (
        "c_git",
        re.compile(r"(\bgit\b|branch|commit|push|merge|rebase|分支|提交|合并)", re.IGNORECASE),
    ),
    (
        "c_perf",
        re.compile(
            r"(latency|memory\s+leak|slow|speed|performance|优化|延迟|性能|卡顿|内存)",
            re.IGNORECASE,
        ),
    ),
    (
        "c_language",
        re.compile(r"(chinese|english|bilingual|language|中文|英文|双语|语言)", re.IGNORECASE),
    ),
    (
        "c_role",
        re.compile(
            r"(owner|manager|lead|role|team|负责|主管|负责人|对接|团队|评审)", re.IGNORECASE
        ),
    ),
    ("c_ide", re.compile(r"(vscode|cursor|neovim|ide|editor|编辑器)", re.IGNORECASE)),
    ("c_model", re.compile(r"(model|llm|deepseek|gemini|gpt|codex|模型|推理)", re.IGNORECASE)),
    ("c_privacy", re.compile(r"(privacy|audit|hmac|encrypt|隐私|审计|脱敏|加密)", re.IGNORECASE)),
    (
        "c_travel",
        re.compile(r"(travel|flight|hotel|airport|trip|出差|航班|机票|酒店|出行)", re.IGNORECASE),
    ),
)

_CODING_AFFINITY_CATS = frozenset(
    {"work", "project", "task", "code", "job", "ops", "architecture", "rule"}
)
_PERSONAL_AFFINITY_CATS = frozenset(
    {"personal", "preference", "profile", "life", "health", "travel"}
)


def extract_concept_anchors(text: str) -> set[str]:
    """Extract language-agnostic concept cluster tags across Chinese and English."""
    raw = str(text or "")
    if not raw.strip():
        return set()
    return {tag for tag, pat in _CONCEPT_CLUSTERS if pat.search(raw)}


def _content_hash(text: str) -> str:
    return hashlib.sha256(text.strip().encode("utf-8")).hexdigest()[:24]


def _cosine_dense(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    if dot <= 0.0:
        return 0.0
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (na * nb)))


def load_vector_cache(cache_path: Path | None) -> dict[str, Any]:
    if cache_path is None or not cache_path.is_file():
        return {"model": "", "vectors": {}}
    try:
        raw = json.loads(cache_path.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and isinstance(raw.get("vectors"), dict):
            return raw
    except (OSError, ValueError):
        return {"model": "", "vectors": {}}
    return {"model": "", "vectors": {}}


def save_vector_cache(cache_path: Path | None, payload: dict[str, Any]) -> None:
    if cache_path is None:
        return
    with contextlib.suppress(OSError):
        atomic_write_json(cache_path, payload)


def _resolve_dense_scores(
    query: str,
    facts: list[dict[str, Any]],
    *,
    vector_cache_path: Path | None,
) -> tuple[dict[str, float], bool]:
    """Return ``({fact_id: cosine}, used_dense)`` incrementally caching fact embeddings."""
    if not facts:
        return {}, False

    model_name = embedding_backend.embed_model()
    cache = load_vector_cache(vector_cache_path)
    if cache.get("model") != model_name:
        cache = {"model": model_name, "vectors": {}}
    vectors_map: dict[str, list[float]] = cache["vectors"]

    missing: list[tuple[str, str]] = []
    for fact in facts:
        content = str(fact.get("content") or "").strip()
        if not content:
            continue
        h = _content_hash(content)
        if h not in vectors_map:
            missing.append((h, content))

    texts_to_embed = [query] + [text for _, text in missing]
    try:
        embedded = embedding_backend.embed_texts(texts_to_embed)
    except Exception:  # noqa: BLE001 — fallback cleanly to concept/lexical
        embedded = None

    if not embedded or len(embedded) != len(texts_to_embed):
        return {}, False

    query_vec = embedded[0]
    if missing:
        for (h, _), vec in zip(missing, embedded[1:], strict=False):
            vectors_map[h] = [round(float(x), 6) for x in vec]
        save_vector_cache(vector_cache_path, cache)

    scores: dict[str, float] = {}
    for fact in facts:
        fid = str(fact.get("id") or "")
        content = str(fact.get("content") or "").strip()
        vec = vectors_map.get(_content_hash(content))
        if fid and isinstance(vec, list):
            scores[fid] = _cosine_dense(query_vec, vec)
    return scores, True


def score_and_rerank_facts(
    query: str,
    facts: list[dict[str, Any]],
    *,
    vector_cache_path: Path | None = None,
    kg_boost_ids: set[str] | None = None,
    intent: str = "auto",
    semantic: bool = True,
    now: datetime | None = None,
) -> list[tuple[float, dict[str, Any]]]:
    """Two-stage hybrid retrieval + cross-feature reranker."""
    clean_query = " ".join(str(query or "").split()).casefold()
    if not clean_query or not facts:
        return []

    dense_scores: dict[str, float] = {}
    used_dense = False
    if semantic:
        dense_scores, used_dense = _resolve_dense_scores(
            clean_query,
            facts,
            vector_cache_path=vector_cache_path,
        )

    q_tokens = tokenize_mixed(clean_query) if semantic else []
    q_concepts = extract_concept_anchors(clean_query) if semantic else set()
    q_slot = extract_slot_key(clean_query) if semantic else ""
    terms = [t for t in clean_query.split() if t]
    kg_ids = kg_boost_ids or set()
    resolved_intent = detect_query_intent(clean_query) if intent == "auto" else intent
    now_dt = (now or datetime.now(UTC)).astimezone(UTC)

    scored: list[tuple[float, dict[str, Any]]] = []
    for fact in facts:
        if not isinstance(fact, dict):
            continue
        fid = str(fact.get("id") or "")
        content = str(fact.get("content") or "")
        category = str(fact.get("category") or "")
        tags_text = " ".join(str(t) for t in (fact.get("tags") or []))
        haystack = f"{content} {category} {tags_text}".casefold()

        exact_score = 1.0 if clean_query in haystack else 0.0
        term_hits = sum(1 for term in terms if term in haystack) / max(1, len(terms))
        lex_score = max(exact_score, term_hits)

        if not semantic:
            if lex_score <= 0.0:
                continue
            scored.append((lex_score, fact))
            continue

        d_tokens = tokenize_mixed(haystack)
        cos_score = cosine_tokens(q_tokens, d_tokens) if q_tokens else 0.0

        f_concepts = extract_concept_anchors(haystack)
        if q_concepts and f_concepts:
            inter = len(q_concepts & f_concepts)
            concept_score = inter / max(1, len(q_concepts))
        else:
            concept_score = 0.0

        f_slot = str(fact.get("slot_key") or "") or extract_slot_key(content)
        slot_match = 1.0 if (q_slot and f_slot and q_slot == f_slot) else 0.0
        dense_cos = dense_scores.get(fid, 0.0) if used_dense else 0.0
        kg_hit = 1.0 if fid in kg_ids else 0.0

        if used_dense:
            stage1 = (
                0.32 * dense_cos
                + 0.30 * lex_score
                + 0.16 * cos_score
                + 0.12 * concept_score
                + 0.10 * max(slot_match, kg_hit)
            )
        else:
            stage1 = (
                0.38 * lex_score
                + 0.24 * cos_score
                + 0.22 * concept_score
                + 0.16 * max(slot_match, kg_hit)
            )

        if stage1 <= 0.01:
            continue

        # Stage 2 reranking multipliers: intent routing, Ebbinghaus decay, hit boost, L0 bonus
        cat_lower = category.strip().lower()
        mem_type = str(fact.get("memory_type") or "") or infer_memory_type(content, category)
        intent_factor = 1.0
        if resolved_intent in {"coding", "work"}:
            if cat_lower in _CODING_AFFINITY_CATS or extract_concept_anchors(content) & {
                "c_database",
                "c_deploy",
                "c_shell",
                "c_testing",
                "c_git",
                "c_ide",
            }:
                intent_factor = 1.18
            elif cat_lower in _PERSONAL_AFFINITY_CATS and not bool(fact.get("pinned")):
                intent_factor = 0.72
        elif resolved_intent == "personal":
            if cat_lower in _PERSONAL_AFFINITY_CATS or extract_concept_anchors(content) & {
                "c_residence",
                "c_diet",
                "c_travel",
                "c_mobile",
            }:
                intent_factor = 1.18
            elif cat_lower in _CODING_AFFINITY_CATS and not bool(fact.get("pinned")):
                intent_factor = 0.78

        is_pinned = bool(fact.get("pinned")) or str(fact.get("layer") or "L1").upper() == "L0"
        decay_factor = 1.0
        if not is_pinned:
            ref_dt = _parse_iso_utc(fact.get("updatedAt") or fact.get("createdAt"))
            if ref_dt is not None:
                age_days = max(0.0, (now_dt - ref_dt).total_seconds() / 86_400.0)
                half_life = 30.0 if mem_type == "episodic" else 180.0
                decay_factor = max(0.35, 0.5 ** (age_days / half_life))

        hit_count = max(0, int(fact.get("hit_count") or 0))
        hit_boost = 1.0 + 0.15 * math.log1p(hit_count)
        conf = max(0.25, min(1.0, float(fact.get("confidence", 0.85) or 0.85)))
        l0_bonus = 1.12 if is_pinned else 1.0
        kg_rerank_bonus = 1.10 if kg_hit > 0 else 1.0

        final_score = (
            stage1
            * intent_factor
            * decay_factor
            * hit_boost
            * (0.7 + 0.3 * conf)
            * l0_bonus
            * kg_rerank_bonus
        )
        scored.append((final_score, fact))

    scored.sort(key=lambda item: item[0], reverse=True)
    return scored


def memory_embedding_status(
    facts: list[dict[str, Any]],
    vector_cache_path: Path | None,
) -> dict[str, Any]:
    info = embedding_backend.backend_info()
    dense_ready = embedding_backend.available()
    cache = load_vector_cache(vector_cache_path)
    vectors_map = cache.get("vectors") if isinstance(cache.get("vectors"), dict) else {}
    active_facts = [
        f for f in facts if isinstance(f, dict) and str(f.get("status") or "active") == "active"
    ]
    cached_count = sum(
        1 for f in active_facts if _content_hash(str(f.get("content") or "")) in vectors_map
    )
    return {
        "dense_available": dense_ready,
        "mode": "dense+bilingual_rerank" if dense_ready else "bilingual_concept+hybrid_rerank",
        "backend": info,
        "cached_vectors": cached_count,
        "active_facts": len(active_facts),
    }


__all__ = [
    "extract_concept_anchors",
    "load_vector_cache",
    "memory_embedding_status",
    "save_vector_cache",
    "score_and_rerank_facts",
]
