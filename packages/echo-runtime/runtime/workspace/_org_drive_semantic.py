"""Hybrid semantic vectorization & chunking for Enterprise Cloud Drive RAG."""

from __future__ import annotations

import hashlib
import math
import re
from array import array

_LOCAL_VEC_MODEL = "local-ngram-v2"
_LOCAL_DIM = 256
_LEX_DIM = 192
_CONCEPT_DIM = 64
_TOKEN_RE = re.compile(r"[a-z0-9_]+|[\u4e00-\u9fff]+")

# Bilingual enterprise synonym clusters so semantic queries match across
# synonyms and Chinese/English phrasing even without a neural embedding daemon.
_CONCEPT_CLUSTERS: dict[str, tuple[str, ...]] = {
    "finance": (
        "finance",
        "financial",
        "budget",
        "cost",
        "expense",
        "revenue",
        "profit",
        "audit",
        "tax",
        "财务",
        "预算",
        "成本",
        "费用",
        "营收",
        "利润",
        "报销",
        "结算",
        "经费",
        "资金",
    ),
    "roadmap": (
        "roadmap",
        "milestone",
        "plan",
        "planning",
        "quarter",
        "q1",
        "q2",
        "q3",
        "q4",
        "okr",
        "goal",
        "strategy",
        "规划",
        "路线图",
        "里程碑",
        "计划",
        "季度",
        "战略",
        "目标",
        "排期",
    ),
    "contract": (
        "contract",
        "agreement",
        "legal",
        "nda",
        "terms",
        "clause",
        "compliance",
        "sla",
        "合同",
        "法务",
        "协议",
        "条款",
        "违约",
        "签署",
        "合规",
        "保密",
    ),
    "security": (
        "security",
        "auth",
        "permission",
        "acl",
        "access",
        "rbac",
        "sso",
        "oauth",
        "token",
        "encrypt",
        "audit",
        "安全",
        "权限",
        "审计",
        "认证",
        "加密",
        "风控",
        "访问",
    ),
    "architecture": (
        "architecture",
        "design",
        "system",
        "api",
        "endpoint",
        "schema",
        "database",
        "infra",
        "deploy",
        "架构",
        "设计",
        "接口",
        "系统",
        "数据库",
        "部署",
        "服务",
        "重构",
    ),
    "onboarding": (
        "onboarding",
        "handbook",
        "guide",
        "policy",
        "sop",
        "manual",
        "wiki",
        "入职",
        "手册",
        "指南",
        "规范",
        "制度",
        "流程",
        "培训",
    ),
    "report": (
        "report",
        "weekly",
        "monthly",
        "summary",
        "review",
        "retro",
        "minutes",
        "周报",
        "月报",
        "汇报",
        "总结",
        "复盘",
        "纪要",
        "听记",
    ),
    "sales": (
        "sales",
        "customer",
        "client",
        "proposal",
        "presales",
        "pitch",
        "pricing",
        "quote",
        "客户",
        "销售",
        "售前",
        "方案",
        "报价",
        "商机",
        "交付",
    ),
    "hr": (
        "hr",
        "recruit",
        "hiring",
        "candidate",
        "interview",
        "performance",
        "kpi",
        "staff",
        "招聘",
        "面试",
        "绩效",
        "考核",
        "人才",
        "员工",
        "考勤",
    ),
    "release": (
        "release",
        "launch",
        "deploy",
        "rollout",
        "version",
        "changelog",
        "hotfix",
        "发布",
        "上线",
        "版本",
        "迭代",
        "变更",
        "运维",
    ),
}

_TERM_TO_CONCEPT: dict[str, list[str]] = {}
_CONCEPT_SLOT: dict[str, int] = {}
for _slot, (_cid, _words) in enumerate(_CONCEPT_CLUSTERS.items()):
    _CONCEPT_SLOT[_cid] = _slot % _CONCEPT_DIM
    for _w in _words:
        _TERM_TO_CONCEPT.setdefault(_w, []).append(_cid)


def chunk_text(
    text: str,
    *,
    chunk_size: int = 560,
    overlap: int = 100,
    max_chunks: int = 40,
) -> list[str]:
    """Split text into overlapping semantic passages capped at ``max_chunks``."""
    clean = (text or "").strip()
    if not clean:
        return []
    if len(clean) <= chunk_size:
        return [clean]

    step = max(80, chunk_size - overlap)
    chunks: list[str] = []
    pos = 0
    total = len(clean)
    while pos < total and len(chunks) < max_chunks:
        end = min(total, pos + chunk_size)
        if end < total:
            # Prefer snapping to nearest newline or space near window tail.
            snap = clean.rfind("\n", pos + step // 2, end)
            if snap < 0:
                snap = clean.rfind(" ", pos + step // 2, end)
            if snap > pos:
                end = snap
        piece = clean[pos:end].strip()
        if piece:
            chunks.append(piece)
        if end >= total:
            break
        pos = max(pos + 1, end - overlap)
    return chunks


def _l2_normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-12:
        return vec
    inv = 1.0 / norm
    return [v * inv for v in vec]


def pack_vector(vec: list[float]) -> bytes:
    """Pack a float vector compactly as IEEE-754 float32 bytes."""
    arr = array("f", vec)
    return arr.tobytes()


def cosine_similarity_blobs(a: bytes, b: bytes) -> float:
    """Compute cosine similarity between two packed float32 vectors."""
    if not a or not b or len(a) != len(b):
        return 0.0
    va = array("f")
    vb = array("f")
    va.frombytes(a)
    vb.frombytes(b)
    dot = 0.0
    na = 0.0
    nb = 0.0
    for x, y in zip(va, vb, strict=True):
        dot += x * y
        na += x * x
        nb += y * y
    denom = math.sqrt(na) * math.sqrt(nb)
    return float(dot / denom) if denom > 1e-12 else 0.0


def _project_feature(vec: list[float], feature: str, weight: float, dim: int) -> None:
    digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
    bucket = int.from_bytes(digest[:4], "little") % dim
    sign = 1.0 if (digest[4] & 1) == 0 else -1.0
    vec[bucket] += sign * weight


def local_semantic_vector(text: str, *, dim: int = _LOCAL_DIM) -> list[float]:
    """Generate a dual-subspace (lexical + length-invariant concept) semantic vector."""
    lex_dim = _LEX_DIM if dim == _LOCAL_DIM else max(32, (dim * 3) // 4)
    concept_dim = dim - lex_dim
    lex_vec = [0.0] * lex_dim
    concept_counts: dict[str, int] = {}

    lowered = (text or "").lower()
    if not lowered.strip():
        return [0.0] * dim

    tokens = _TOKEN_RE.findall(lowered)

    for idx, tok in enumerate(tokens):
        if tok.isascii():
            _project_feature(lex_vec, f"w:{tok}", 1.2, lex_dim)
            if idx + 1 < len(tokens) and tokens[idx + 1].isascii():
                _project_feature(lex_vec, f"wb:{tok}_{tokens[idx + 1]}", 0.9, lex_dim)
            for cid in _TERM_TO_CONCEPT.get(tok, ()):
                concept_counts[cid] = concept_counts.get(cid, 0) + 1
        else:
            for ch in tok:
                _project_feature(lex_vec, f"cjk1:{ch}", 0.7, lex_dim)
            for i in range(len(tok) - 1):
                bg = tok[i : i + 2]
                _project_feature(lex_vec, f"cjk2:{bg}", 1.4, lex_dim)
                for cid in _TERM_TO_CONCEPT.get(bg, ()):
                    concept_counts[cid] = concept_counts.get(cid, 0) + 1
            for i in range(len(tok) - 2):
                tg = tok[i : i + 3]
                _project_feature(lex_vec, f"cjk3:{tg}", 1.5, lex_dim)
                for cid in _TERM_TO_CONCEPT.get(tg, ()):
                    concept_counts[cid] = concept_counts.get(cid, 0) + 1

    # Also catch compound terms inside strings without word boundaries
    for term, cids in _TERM_TO_CONCEPT.items():
        if len(term) >= 2 and term in lowered:
            for cid in cids:
                if cid not in concept_counts:
                    concept_counts[cid] = 1

    lex_normed = _l2_normalize(lex_vec)
    concept_vec = [0.0] * concept_dim
    for cid, count in concept_counts.items():
        slot = _CONCEPT_SLOT.get(cid, hash(cid) % concept_dim)
        concept_vec[slot] += math.sqrt(float(count))
    concept_normed = _l2_normalize(concept_vec)

    if concept_counts:
        combined = [v * 0.72 for v in lex_normed] + [v * 0.69 for v in concept_normed]
    else:
        combined = lex_normed + [0.0] * concept_dim
    return _l2_normalize(combined)


def embed_texts_hybrid(texts: list[str], *, prefer_neural: bool = True) -> tuple[str, list[bytes]]:
    """Embed texts using neural backend if active, else deterministic bilingual local vectors."""
    if not texts:
        return _LOCAL_VEC_MODEL, []
    if prefer_neural:
        try:
            from runtime.memory.hemolymph import embedding_backend

            if embedding_backend.available():
                vecs = embedding_backend.embed_texts(texts)
                if vecs and len(vecs) == len(texts):
                    model_id = f"embed:{embedding_backend.embed_model()}"
                    return model_id, [pack_vector(_l2_normalize(list(v))) for v in vecs]
        except Exception:  # noqa: BLE001
            pass
    return _LOCAL_VEC_MODEL, [pack_vector(local_semantic_vector(t)) for t in texts]


def embed_query_for_model(query: str, vec_model: str) -> bytes | None:
    """Embed a query matching ``vec_model`` so vector cosine stays valid."""
    if not vec_model or vec_model.startswith("local-ngram-"):
        return pack_vector(local_semantic_vector(query))
    if vec_model.startswith("embed:"):
        try:
            from runtime.memory.hemolymph import embedding_backend

            target_model = vec_model.split(":", 1)[1]
            if embedding_backend.available() and embedding_backend.embed_model() == target_model:
                vecs = embedding_backend.embed_texts([query])
                if vecs:
                    return pack_vector(_l2_normalize(list(vecs[0])))
        except Exception:  # noqa: BLE001
            return None
    return None


__all__ = [
    "chunk_text",
    "cosine_similarity_blobs",
    "embed_query_for_model",
    "embed_texts_hybrid",
    "local_semantic_vector",
    "pack_vector",
]
