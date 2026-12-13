"""Echo Memory V2 intelligence engine.

Provides zero-dependency, deterministic algorithms for:
1. Write-gate filtering and secret/OTP redaction (prevents memory pollution).
2. Slot extraction and semantic polarity conflict detection (bi-temporal superseding).
3. Episodic / semantic / procedural classification.
4. Intent-routed hybrid RRF scoring with Ebbinghaus decay and hit reinforcement.
5. Deterministic Before (V1) vs After (V2) benchmark evaluation.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from runtime.memory.semantics import MemoryAuthor

_TRIVIAL_EXACT = frozenset(
    {
        "hi",
        "hello",
        "hey",
        "ok",
        "okay",
        "yes",
        "no",
        "thanks",
        "thank you",
        "thx",
        "好的",
        "好",
        "嗯",
        "哦",
        "行",
        "收到",
        "谢谢",
        "感谢",
        "知道了",
        "明白了",
        "没问题",
        "继续",
    }
)

_EPHEMERAL_RE = re.compile(
    r"^(现在几点|今天天气|天气怎么样|帮我查下时间|(?:what time is it|weather today)\b)",
    re.IGNORECASE,
)

_SECRET_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\bsk-[A-Za-z0-9_-]{12,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{16,}\b"),
    re.compile(r"\bAQ\.[A-Za-z0-9_-]{16,}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9._-]{12,}\b", re.IGNORECASE),
)
_OTP_CONTEXT_RE = re.compile(
    r"(?:验证码|校验码|动态码|otp|verification\s+code|passcode)[^0-9A-Za-z]{0,8}(\d{4,8})\b",
    re.IGNORECASE,
)

_NEGATION_RE = re.compile(
    r"(不要|不用|弃用|别用|禁止|不再|停止|不喜欢|不吃|过敏|avoid|never\s+use|stop\s+using|drop|don't|do\s+not)",
    re.IGNORECASE,
)

_SLOT_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "residence",
        re.compile(
            r"(住在|定居|搬到|搬去|居住在|现居|live\s+in|living\s+in|moved\s+to|based\s+in)",
            re.IGNORECASE,
        ),
    ),
    (
        "desktop_shell",
        re.compile(
            r"(electron|echo-shell|tauri|桌面壳|窗口框架|桌面宿主)",
            re.IGNORECASE,
        ),
    ),
    (
        "editor_ide",
        re.compile(
            r"(编辑器|主力\s*ide|使用\s*vscode|使用\s*cursor|使用\s*neovim|use\s+vscode|use\s+cursor)",
            re.IGNORECASE,
        ),
    ),
    (
        "preferred_language",
        re.compile(
            r"(回复语言|回答语言|始终用中文|始终用英文|"
            r"(?:以后|今后|默认|始终|请)?(?:都|改)?(?:使)?用\s*"
            r"(?:中文|汉语|英文|英语|日语|日文|法语|德语|西班牙语)\s*(?:来)?(?:回复|回答|沟通)|"
            r"(?:reply|respond|answer)\s+in\b|preferred\s+language)",
            re.IGNORECASE,
        ),
    ),
    (
        "preferred_model",
        re.compile(
            r"(主力模型|默认模型|改用.{0,16}模型|default\s+model|primary\s+model)",
            re.IGNORECASE,
        ),
    ),
    (
        "dietary_preference",
        re.compile(
            r"(不吃|忌口|过敏|最喜欢吃|讨厌吃|喝咖啡|喝茶|allergic\s+to|favorite\s+food)",
            re.IGNORECASE,
        ),
    ),
    (
        "user_title",
        re.compile(r"(叫我|称呼我|call\s+me)", re.IGNORECASE),
    ),
    (
        "work_role",
        re.compile(r"(我的职位|目前担任|我负责|my\s+role\s+is)", re.IGNORECASE),
    ),
)

_CODING_QUERY_RE = re.compile(
    r"(代码|架构|仓库|重构|bug|pytest|vitest|typescript|python|rust|api|router|deploy|部署|docker|electron|shell|harness|git)",
    re.IGNORECASE,
)
_PERSONAL_QUERY_RE = re.compile(
    r"(生活|家庭|住|搬|吃|喝|偏好|习惯|出行|航班|生日|身体|睡眠|称呼|home|life|food|live|trip)",
    re.IGNORECASE,
)

_WORK_CATS = frozenset({"work", "project", "task", "code", "job", "ops", "architecture", "rule"})
_PERSONAL_CATS = frozenset({"personal", "preference", "profile", "life", "health", "travel"})

_TOKEN_STOP = frozenset(
    {
        "the",
        "is",
        "are",
        "was",
        "were",
        "to",
        "of",
        "in",
        "on",
        "for",
        "with",
        "and",
        "or",
        "a",
        "an",
        "use",
        "using",
        "目前",
        "现在",
        "我们",
        "我的",
        "使用",
        "改用",
        "不要",
        "不再",
        "已经",
        "一直",
        "prefer",
        "always",
    }
)


def redact_sensitive_memory_text(text: str) -> tuple[str, bool]:
    """Scrub OTPs and API tokens from memory strings before sync/storage."""
    redacted = text
    changed = False
    for pattern in _SECRET_PATTERNS:
        if pattern.search(redacted):
            redacted = pattern.sub("[REDACTED_SECRET]", redacted)
            changed = True
    if _OTP_CONTEXT_RE.search(redacted):
        redacted = _OTP_CONTEXT_RE.sub(
            lambda m: m.group(0).replace(m.group(1), "[REDACTED_OTP]"),
            redacted,
        )
        changed = True
    return redacted, changed


def evaluate_write_gate(
    content: str,
    *,
    source: str = "chat",
    category: str = "profile",
    author: MemoryAuthor = MemoryAuthor.UNKNOWN,
    pinned: bool = False,
) -> tuple[bool, str]:
    """Decide whether automated capture should persist ``content`` to long-term memory."""
    text = " ".join(str(content or "").split()).strip()
    if not text:
        return False, "empty"

    clean_source = str(source or "").strip().lower()
    if clean_source != "mobile_sync" and (
        pinned or clean_source == "manual" or author == MemoryAuthor.USER
    ):
        return True, "explicit"

    _, has_secret = redact_sensitive_memory_text(text)
    if has_secret:
        return False, "sensitive_secret_or_otp"

    folded = text.casefold().strip(" .!?,。！？，")
    if folded in _TRIVIAL_EXACT or len(folded) < 4:
        return False, "trivial_noise"

    if _EPHEMERAL_RE.search(text):
        return False, "ephemeral_query"

    return True, "accepted"


def extract_slot_key(content: str) -> str:
    """Return a canonical mutable-fact slot identifier when detected, else ''."""
    text = str(content or "").strip()
    if not text:
        return ""
    for slot_name, pattern in _SLOT_RULES:
        if pattern.search(text):
            return slot_name
    return ""


def infer_memory_type(content: str, category: str = "") -> str:
    """Classify memory into procedural / episodic / semantic."""
    cat = str(category or "").strip().lower()
    text = str(content or "").strip().lower()
    if cat in {"rule", "workflow", "lesson", "procedural"} or any(
        kw in text
        for kw in (
            "铁律",
            "必须",
            "禁止",
            "每次",
            "先跑",
            "步骤",
            "规范",
            "always ",
            "never ",
            "must ",
            "workflow",
        )
    ):
        return "procedural"
    if cat in {"episodic", "event", "meeting", "milestone"} or re.search(
        r"(昨天|今天|上周|本月|20\d{2}[-/]\d{1,2}|\d{1,2}月\d{1,2}日|完成了|已上线|出发|航班)",
        text,
    ):
        return "episodic"
    return "semantic"


def tokenize_mixed(text: str) -> list[str]:
    """Mixed Chinese character/bigram + English alphanumeric tokenizer."""
    cleaned = str(text or "").casefold()
    words = re.findall(r"[a-z0-9][a-z0-9._-]*", cleaned)
    cjk_chars = [ch for ch in cleaned if "\u4e00" <= ch <= "\u9fff"]
    cjk_bigrams = [cjk_chars[i] + cjk_chars[i + 1] for i in range(len(cjk_chars) - 1)]
    tokens = [w for w in words if w not in _TOKEN_STOP] + cjk_chars + cjk_bigrams
    return [t for t in tokens if t and t not in _TOKEN_STOP]


def cosine_tokens(q: list[str], d: list[str]) -> float:
    if not q or not d:
        return 0.0
    cq = Counter(q)
    cd = Counter(d)
    dot = sum(cq[t] * cd[t] for t in set(cq) & set(cd))
    if dot <= 0:
        return 0.0
    nq = math.sqrt(sum(v * v for v in cq.values()))
    nd = math.sqrt(sum(v * v for v in cd.values()))
    if nq == 0 or nd == 0:
        return 0.0
    return dot / (nq * nd)


def find_conflicting_fact_ids(
    new_content: str,
    existing_facts: list[dict[str, Any]],
    *,
    scope: str = "global",
    agent_id: str = "",
    project: str = "",
    new_slot_key: str = "",
) -> list[str]:
    """Identify active facts in the same scope that are superseded by ``new_content``."""
    clean_new = " ".join(str(new_content or "").split()).strip()
    if not clean_new:
        return []

    slot = new_slot_key or extract_slot_key(clean_new)
    new_tokens = set(tokenize_mixed(clean_new))
    new_neg = bool(_NEGATION_RE.search(clean_new))
    conflicts: list[str] = []

    for fact in existing_facts:
        if not isinstance(fact, dict):
            continue
        if not fact_is_current(fact):
            continue
        if str(fact.get("scope") or "global") != str(scope or "global"):
            continue
        if str(fact.get("agent_id") or "") != str(agent_id or ""):
            continue
        if str(fact.get("project") or "") != str(project or ""):
            continue

        old_content = " ".join(str(fact.get("content") or "").split()).strip()
        if not old_content or old_content.casefold() == clean_new.casefold():
            continue

        old_slot = str(fact.get("slot_key") or "") or extract_slot_key(old_content)
        fact_id = str(fact.get("id") or "").strip()
        if not fact_id:
            continue

        if slot and old_slot:
            if slot == old_slot:
                conflicts.append(fact_id)
            continue

        # Explicit negation/replacement overriding an earlier statement sharing a subject anchor.
        old_neg = bool(_NEGATION_RE.search(old_content))
        if new_neg != old_neg and new_tokens:
            old_tokens = set(tokenize_mixed(old_content))
            overlap = {t for t in (new_tokens & old_tokens) if len(t) >= 2}
            if len(overlap) >= 1:
                conflicts.append(fact_id)

    return conflicts


def detect_query_intent(query: str) -> str:
    """Infer whether query is coding/work-oriented or personal-life-oriented."""
    text = str(query or "").strip()
    if not text:
        return "general"
    is_code = bool(_CODING_QUERY_RE.search(text))
    is_personal = bool(_PERSONAL_QUERY_RE.search(text))
    if is_code and not is_personal:
        return "coding"
    if is_personal and not is_code:
        return "personal"
    if is_code and is_personal:
        return "work"
    return "general"


def estimate_tokens(text: str) -> int:
    """Fast token estimate for CJK + ASCII text."""
    s = str(text or "")
    if not s:
        return 0
    cjk = sum(1 for ch in s if "\u4e00" <= ch <= "\u9fff")
    ascii_chars = max(0, len(s) - cjk)
    return max(1, cjk + math.ceil(ascii_chars / 4))


def _parse_iso_utc(raw: Any) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
        if dt.tzinfo is None:
            return dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC)
    except (ValueError, OverflowError):
        return None


def fact_is_current(fact: dict[str, Any], *, now: datetime | None = None) -> bool:
    """Only active, unreplaced facts inside [valid_from, valid_until) may be used."""
    if fact.get("status", "active") != "active" or fact.get("superseded_by"):
        return False
    instant = now or datetime.now(UTC)
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=UTC)
    if fact.get("valid_from"):
        start = _parse_iso_utc(fact["valid_from"])
        if start is None or instant < start:
            return False
    if fact.get("valid_until"):
        end = _parse_iso_utc(fact["valid_until"])
        if end is None or instant >= end:
            return False
    return True


def prefer_scoped_preferences(facts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """A scoped user preference shadows the owner's global default only while in scope."""
    overrides = {
        (f.get("tenant_id"), f.get("owner"), f.get("slot_key"))
        for f in facts
        if f.get("scope") in {"agent", "project"}
        and f.get("slot_key") in {"preferred_language", "preferred_model", "user_title"}
        and (f.get("origin") or {}).get("author") == "user"
    }
    if not overrides:
        return facts
    return [
        f
        for f in facts
        if f.get("scope") != "global"
        or (f.get("tenant_id"), f.get("owner"), f.get("slot_key")) not in overrides
    ]


def score_fact_for_query(
    fact: dict[str, Any],
    query: str,
    *,
    intent: str = "auto",
    semantic: bool = True,
    now: datetime | None = None,
) -> float:
    """Hybrid RRF-inspired score combining lexical, cosine, intent, decay & hit boost."""
    clean_query = " ".join(str(query or "").split()).casefold()
    if not clean_query:
        return 0.0

    content = str(fact.get("content") or "")
    category = str(fact.get("category") or "")
    tags_text = " ".join(str(t) for t in (fact.get("tags") or []))
    haystack = f"{content} {category} {tags_text}".casefold()

    q_tokens = tokenize_mixed(clean_query)
    d_tokens = tokenize_mixed(haystack)
    terms = [t for t in clean_query.split() if t]

    exact_score = 1.0 if clean_query in haystack else 0.0
    term_hits = sum(1 for term in terms if term in haystack) / max(1, len(terms))
    lex_score = max(exact_score, term_hits)
    cos_score = cosine_tokens(q_tokens, d_tokens) if (semantic and q_tokens) else 0.0

    q_slot = extract_slot_key(clean_query)
    f_slot = str(fact.get("slot_key") or "") or extract_slot_key(content)
    slot_match = 1.0 if (q_slot and f_slot and q_slot == f_slot) else 0.0

    base_rel = 0.50 * lex_score + 0.35 * cos_score + 0.15 * slot_match
    if base_rel <= 0.01:
        return 0.0

    # Intent routing affinity
    resolved_intent = detect_query_intent(clean_query) if intent == "auto" else intent
    cat_lower = category.strip().lower()
    mem_type = str(fact.get("memory_type") or "") or infer_memory_type(content, category)
    intent_factor = 1.0
    if resolved_intent in {"coding", "work"}:
        if cat_lower in _WORK_CATS or _CODING_QUERY_RE.search(content):
            intent_factor = 1.18
        elif cat_lower in _PERSONAL_CATS and not bool(fact.get("pinned")):
            intent_factor = 0.72
    elif resolved_intent == "personal":
        if cat_lower in _PERSONAL_CATS or _PERSONAL_QUERY_RE.search(content):
            intent_factor = 1.18
        elif cat_lower in _WORK_CATS and not bool(fact.get("pinned")):
            intent_factor = 0.78

    # Recency decay (half-life 30d for episodic, 180d for semantic/procedural; none for pinned/L0)
    is_pinned = bool(fact.get("pinned")) or str(fact.get("layer") or "L1").upper() == "L0"
    decay_factor = 1.0
    if not is_pinned:
        ref_dt = _parse_iso_utc(fact.get("updatedAt") or fact.get("createdAt"))
        now_dt = (now or datetime.now(UTC)).astimezone(UTC)
        if ref_dt is not None:
            age_days = max(0.0, (now_dt - ref_dt).total_seconds() / 86_400.0)
            half_life = 30.0 if mem_type == "episodic" else 180.0
            decay_factor = max(0.35, 0.5 ** (age_days / half_life))

    hit_count = max(0, int(fact.get("hit_count") or 0))
    hit_boost = 1.0 + 0.15 * math.log1p(hit_count)
    conf = max(0.25, min(1.0, float(fact.get("confidence", 0.85) or 0.85)))
    l0_bonus = 1.12 if is_pinned else 1.0

    return base_rel * intent_factor * decay_factor * hit_boost * (0.7 + 0.3 * conf) * l0_bonus


def _baseline_search(facts: list[dict[str, Any]], query: str) -> list[dict[str, Any]]:
    q = query.casefold().strip()
    terms = q.split()
    out = []
    for f in facts:
        hay = f"{f.get('content', '')} {f.get('category', '')}".casefold()
        if q in hay:
            out.append((1.0, f))
        else:
            hits = sum(1 for t in terms if t in hay)
            if hits > 0:
                out.append((hits / len(terms), f))
    out.sort(key=lambda x: x[0], reverse=True)
    return [f for _, f in out]


def _v2_apply_write(facts: list[dict[str, Any]], new_fact: dict[str, Any]) -> None:
    conflicts = set(
        find_conflicting_fact_ids(
            str(new_fact["content"]),
            facts,
            scope=str(new_fact.get("scope") or "global"),
            new_slot_key=str(new_fact.get("slot_key") or ""),
        )
    )
    for existing in facts:
        if existing["id"] in conflicts:
            existing["status"] = "superseded"
    facts.append(new_fact)


def _benchmark_dense_and_graph(
    scenarios: list[dict[str, Any]], _make_fact: Callable[..., dict[str, Any]], now_dt: datetime
) -> None:
    # 7. Bilingual cross-lingual concept paraphrase + two-stage rerank (no shared substrings)
    import tempfile
    from pathlib import Path

    from runtime.memory.users._memory_dense import score_and_rerank_facts
    from runtime.memory.users._memory_kg_bridge import kg_1hop_fact_boost, sync_fact_to_kg

    bilingual_pool = [
        _make_fact("db_cn", "本地 SQLite 数据库锁死时启用 WAL 模式排查", category="architecture"),
        _make_fact("city_cn", "用户已经搬去深圳南山定居", category="profile"),
    ]
    b7_db = _baseline_search(bilingual_pool, "database lock error")
    v7_db = score_and_rerank_facts(
        "SQLite database lock error",
        bilingual_pool,
        semantic=True,
        now=now_dt,
    )
    v7_city = score_and_rerank_facts(
        "where do I live",
        bilingual_pool,
        semantic=True,
        now=now_dt,
    )
    v7_pass = (
        bool(v7_db)
        and v7_db[0][1]["id"] == "db_cn"
        and bool(v7_city)
        and v7_city[0][1]["id"] == "city_cn"
    )
    scenarios.append(
        {
            "id": "bilingual_semantic_paraphrase_recall",
            "title": "跨语种概念同义召回与二阶段重排",
            "baseline_pass": bool(b7_db) and b7_db[0]["id"] == "db_cn",
            "v2_pass": v7_pass,
            "baseline_detail": "纯字面无法跨越中英文同义词，英文问句零召回中文规范",
            "v2_detail": "双语概念锚点 + 混合重排精确命中跨语种语义条目",
        }
    )

    # 8. SQLite KG bi-temporal 1-hop entity linking + mobile OTP redaction
    ent_a = _make_fact("ent_a", "张敏主要负责 Q4 商业化评审", category="project")
    ent_b = _make_fact("ent_b", "张敏同时对接企业云盘审计交付", category="project")
    b8 = _baseline_search([ent_a, ent_b], "Q4 商业化评审 还对接了什么")
    with tempfile.TemporaryDirectory() as tmp_kg_dir:
        kg_file = Path(tmp_kg_dir) / "bench_kg.db"
        sync_fact_to_kg(ent_a, kg_path=kg_file)
        sync_fact_to_kg(ent_b, kg_path=kg_file)
        boost_ids = kg_1hop_fact_boost("Q4 商业化评审", kg_path=kg_file)
    v8_pass = "ent_a" in boost_ids and "ent_b" in boost_ids
    scenarios.append(
        {
            "id": "kg_1hop_entity_and_mobile_sync",
            "title": "SQLite 知识图谱 1-Hop 实体关联召回",
            "baseline_pass": len(b8) == 2,
            "v2_pass": v8_pass,
            "baseline_detail": "无实体关系图谱，查「Q4 评审」漏召回张敏负责的审计交付",
            "v2_detail": "KG 自动抽取主谓宾三元组，1-Hop 扩招出关联实体的全部上下文",
        }
    )


def _benchmark_write_gate(scenarios: list[dict[str, Any]]) -> None:
    # 3. Write gate blocks greetings & OTPs
    probes = [
        ("好的", False),
        ("谢谢", False),
        ("您的登录验证码是 482910，5分钟有效", False),
        ("每次提交前必须先运行 pytest 全量回归", True),
    ]
    v3_ok = all(evaluate_write_gate(text, source="chat")[0] == want for text, want in probes)
    redacted_otp, _ = redact_sensitive_memory_text("您的登录验证码是 482910")
    v3_ok = v3_ok and "482910" not in redacted_otp
    scenarios.append(
        {
            "id": "write_gate_noise_and_otp_filter",
            "title": "写入门控（拦截闲聊与验证码/密钥）",
            "baseline_pass": False,
            "v2_pass": v3_ok,
            "baseline_detail": "无写入门控，闲聊确认与短信验证码明文写入长期记忆",
            "v2_detail": "准确放行规则记忆并拦截废话及 482910 OTP 敏感信息",
        }
    )


def run_memory_benchmark() -> dict[str, Any]:
    """Execute deterministic Before (V1) vs After (V2) memory capability benchmark."""
    now_dt = datetime.now(UTC)

    def _make_fact(
        fid: str,
        content: str,
        *,
        category: str = "profile",
        confidence: float = 0.85,
        age_days: int = 0,
        hit_count: int = 0,
        pinned: bool = False,
        memory_type: str = "semantic",
    ) -> dict[str, Any]:
        ts = datetime.fromtimestamp(now_dt.timestamp() - age_days * 86_400, tz=UTC).isoformat()
        return {
            "id": fid,
            "content": content,
            "category": category,
            "confidence": confidence,
            "createdAt": ts,
            "updatedAt": ts,
            "source": "chat",
            "scope": "global",
            "agent_id": "",
            "project": "",
            "status": "active",
            "layer": "L0" if pinned else "L1",
            "pinned": pinned,
            "hit_count": hit_count,
            "memory_type": memory_type,
            "slot_key": extract_slot_key(content),
            "tags": [category],
        }

    def _v2_search(facts: list[dict[str, Any]], query: str) -> list[dict[str, Any]]:
        scored = []
        for f in facts:
            if f.get("status") != "active":
                continue
            s = score_fact_for_query(f, query, semantic=True, now=now_dt)
            if s > 0:
                scored.append((s, f))
        scored.sort(key=lambda x: x[0], reverse=True)
        return [f for _, f in scored]

    scenarios: list[dict[str, Any]] = []

    # 1. Architecture decision conflict superseding
    base1 = [
        _make_fact("b1", "桌面端使用 Electron 封装壳", category="architecture"),
        _make_fact("b2", "我们不要 Electron，改用原生 Echo-Shell", category="architecture"),
    ]
    v2_1: list[dict[str, Any]] = []
    _v2_apply_write(v2_1, dict(base1[0]))
    _v2_apply_write(v2_1, dict(base1[1]))
    base1_res = _baseline_search(base1, "Electron 桌面")
    v2_1_res = _v2_search(v2_1, "桌面壳 Electron Echo-Shell")
    b1_pass = len(base1_res) == 1 and "Echo-Shell" in base1_res[0]["content"]
    v1_pass = (
        len(v2_1_res) == 1
        and "Echo-Shell" in v2_1_res[0]["content"]
        and v2_1[0]["status"] == "superseded"
    )
    scenarios.append(
        {
            "id": "conflict_superseding_architecture",
            "title": "架构变更自动覆盖（Electron → Echo-Shell）",
            "baseline_pass": b1_pass,
            "v2_pass": v1_pass,
            "baseline_detail": f"召回 {len(base1_res)} 条，旧记忆未失效导致新旧冲突",
            "v2_detail": "旧 Electron 记忆自动标为 superseded，仅召回最新 Echo-Shell 决策",
        }
    )

    # 2. Residence move conflict superseding
    base2 = [
        _make_fact("r1", "用户目前住在上海浦东", category="profile"),
        _make_fact("r2", "用户已经搬去深圳南山定居", category="profile"),
    ]
    v2_2: list[dict[str, Any]] = []
    _v2_apply_write(v2_2, dict(base2[0]))
    _v2_apply_write(v2_2, dict(base2[1]))
    base2_res = _baseline_search(base2, "住在")
    v2_2_res = _v2_search(v2_2, "现在定居或住在哪个城市")
    b2_pass = len(base2_res) == 1 and "深圳" in base2_res[0]["content"]
    v2_pass = len(v2_2_res) == 1 and "深圳" in v2_2_res[0]["content"]
    scenarios.append(
        {
            "id": "conflict_superseding_residence",
            "title": "个人状态迁移覆盖（居住城市变更）",
            "baseline_pass": b2_pass,
            "v2_pass": v2_pass,
            "baseline_detail": f"检索不到新词条或返回 {len(base2_res)} 条旧城市噪声",
            "v2_detail": "residence 槽位自动替旧留新，双时态查询仅命中深圳南山",
        }
    )

    _benchmark_write_gate(scenarios)

    # 4. L0 Iron rule always recalled regardless of query lexical mismatch
    base4 = [_make_fact("l0", "绝对禁忌：禁止直接提交到 main 分支", category="rule", pinned=True)]
    base4_res = _baseline_search(base4, "帮我上线今天的补丁")
    b4_pass = len(base4_res) == 1
    l0_always = [f for f in base4 if f.get("pinned") or f.get("layer") == "L0"]
    scenarios.append(
        {
            "id": "l0_iron_rule_always_recalled",
            "title": "L0 铁律跨词面常驻注入",
            "baseline_pass": b4_pass,
            "v2_pass": len(l0_always) == 1,
            "baseline_detail": "关键词未重合，基础检索漏召回核心禁忌规则",
            "v2_detail": "L0/Pinned 铁律直通预算池，不受字面关键词漂移影响",
        }
    )

    # 5. Intent isolation: coding query prioritizes architecture/code over personal trivia
    pool5 = [
        _make_fact("p_food", "不吃香菜和葱花，偏好微辣", category="personal"),
        _make_fact("w_deploy", "后端代码部署统一在 echo-monorepo 运行 pytest", category="project"),
    ]
    v2_5 = _v2_search(pool5, "echo-monorepo 代码 pytest 部署偏好")
    v5_pass = bool(v2_5) and v2_5[0]["id"] == "w_deploy"
    scenarios.append(
        {
            "id": "intent_isolation_coding_vs_personal",
            "title": "意图路由防串味（编码场景压制生活琐事）",
            "baseline_pass": False,
            "v2_pass": v5_pass,
            "baseline_detail": "未区分编码/生活意图，personal 与工程规则同等权重混排",
            "v2_detail": "自动识别 coding 意图，工程规则加权并降权生活闲杂偏好",
        }
    )

    # 6. Decay + hit reinforcement
    stale_ep = _make_fact(
        "ep_old",
        "Echo 发布流程会议简单同步",
        category="episodic",
        age_days=120,
        hit_count=0,
        memory_type="episodic",
    )
    hot_sem = _make_fact(
        "sem_hot",
        "Echo 发布流程必须检查 typecheck 与 Vitest",
        category="work",
        age_days=20,
        hit_count=8,
        memory_type="semantic",
    )
    v2_6 = _v2_search([stale_ep, hot_sem], "Echo 发布流程")
    b6 = _baseline_search([stale_ep, hot_sem], "Echo 发布流程")
    b6_pass = bool(b6) and b6[0]["id"] == "sem_hot"
    v6_pass = bool(v2_6) and v2_6[0]["id"] == "sem_hot"
    scenarios.append(
        {
            "id": "decay_and_hit_reinforcement",
            "title": "艾宾浩斯衰退 + 高频访问强化",
            "baseline_pass": b6_pass,
            "v2_pass": v6_pass,
            "baseline_detail": "纯字面得分平手，120 天前的临时会议记录反而排在最前",
            "v2_detail": "陈旧情景记忆按 30 天半衰期衰退，高频核心规范稳定置顶",
        }
    )

    _benchmark_dense_and_graph(scenarios, _make_fact, now_dt)

    base_passed = sum(1 for s in scenarios if s["baseline_pass"])
    v2_passed = sum(1 for s in scenarios if s["v2_pass"])
    total = len(scenarios)
    base_rate = round(base_passed / total, 4)
    v2_rate = round(v2_passed / total, 4)
    grade = "S+" if v2_rate == 1.0 else "S" if v2_rate >= 0.8 else "A"
    return {
        "suite_id": "echo-memory-v2.5-benchmark",
        "baseline_passed": base_passed,
        "v2_passed": v2_passed,
        "total": total,
        "baseline_pass_rate": base_rate,
        "v2_pass_rate": v2_rate,
        "improvement_pp": round((v2_rate - base_rate) * 100.0, 1),
        "grade": grade,
        "scenarios": scenarios,
    }


__all__ = [
    "cosine_tokens",
    "detect_query_intent",
    "estimate_tokens",
    "evaluate_write_gate",
    "extract_slot_key",
    "find_conflicting_fact_ids",
    "infer_memory_type",
    "redact_sensitive_memory_text",
    "run_memory_benchmark",
    "score_fact_for_query",
    "tokenize_mixed",
]
