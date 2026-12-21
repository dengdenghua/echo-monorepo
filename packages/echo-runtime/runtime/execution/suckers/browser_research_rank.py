"""Optional loopback-only semantic ranking for the visible names of a large menu.

Vectors may prioritize observations but cannot supply addresses or serve as
evidence. Never load models, call external services, or change global settings.
"""

from __future__ import annotations

import json
import math
import os
import re
from typing import TYPE_CHECKING, Any

from .research_contract import ResearchStop, RunLog

if TYPE_CHECKING:
    import httpx

_CHUNK = 24
_MAX_REPLY_BYTES = 3 * 1024 * 1024
_MAX_DIMENSION = 4096
_BASE = re.compile(r"https?://(?:127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})/v1/?")
_INSTRUCTION = (
    "Given a data column, retrieve subject categories for tables likely to include that field."
)


def _unit(values: Any, dimension: int) -> list[float]:
    if (
        not isinstance(values, list)
        or not 8 <= len(values) <= _MAX_DIMENSION
        or (dimension and len(values) != dimension)
        or not all(type(v) in (int, float) and math.isfinite(v) for v in values)
    ):
        raise ValueError("invalid embedding")
    length = math.hypot(*values)
    if not length or not math.isfinite(length):
        raise ValueError("invalid embedding norm")
    return [v / length for v in values]


def _vectors(payload: Any, size: int, dimension: int) -> list[list[float]]:
    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, list) or len(data) != size:
        raise ValueError("incomplete embedding batch")
    indexed = {}
    for row in data:
        index = row.get("index") if isinstance(row, dict) else None
        if type(index) is not int or not 0 <= index < size or index in indexed:
            raise ValueError("invalid embedding order")
        vector = _unit(row.get("embedding"), dimension)
        indexed[index] = vector
        dimension = len(vector)
    return [indexed[n] for n in range(size)]


def _batch(
    client: httpx.Client, url: str, model: str, texts: list[str], dimension: int, log: RunLog
) -> list[list[float]]:
    log.gate()
    if log.model_calls >= 36:
        raise ResearchStop("planning_budget_exhausted")
    log.model_calls += 1
    body = {"model": model, "input": texts, "encoding_format": "float"}
    with client.stream("POST", url, json=body) as response:
        if (
            response.status_code != 200
            or response.headers.get("Content-Encoding", "identity") != "identity"
        ):
            raise ValueError("no valid embedding response")
        raw = bytearray()
        for part in response.iter_bytes(chunk_size=65536):
            log.gate()
            if len(raw) + len(part) > _MAX_REPLY_BYTES:
                raise ValueError("oversize embedding response")
            raw.extend(part)
    log.gate()
    payload = json.loads(raw)
    vectors = _vectors(payload, len(texts), dimension)
    usage = payload.get("usage")
    count = usage.get("prompt_tokens") if isinstance(usage, dict) else None
    if type(count) is int and 0 <= count <= 65536:
        log.input_tokens += count
    return vectors


def rank_categories(subject: str, labels: list[str], log: RunLog) -> list[str]:
    """Return at most four *existing* names. A failed optional service gives no hints."""
    if os.environ.get("ECHO_COMPUTER_DIRECTORY_EMBEDDINGS") != "1" or not 48 < len(labels) <= 300:
        return []
    base = os.environ.get("ECHO_EMBED_URL", "").strip()
    model = os.environ.get("ECHO_EMBED_MODEL", "").strip()
    match = _BASE.fullmatch(base)
    if (
        not match
        or int(match[1]) > 65535
        or not re.fullmatch(r"[a-zA-Z0-9][\w.:/-]{0,159}", model)
        or not 1 <= len(subject) <= 320
        or len(set(labels)) != len(labels)
        or any(not 1 <= len(label) <= 160 for label in labels)
    ):
        return []
    # Leave enough of the original model-call budget to choose and verify a link.
    texts = [f"Instruct: {_INSTRUCTION}\nQuery: {subject}"]
    texts += [
        f"栏目“{name}”" if re.search(r"[\u4e00-\u9fff]", name) else f"Category: {name}"
        for name in labels
    ]
    if log.model_calls + math.ceil(len(texts) / _CHUNK) > 32:
        return []
    try:
        import httpx
    except ImportError:
        return []

    log.gate()
    headers = {"Accept-Encoding": "identity"}
    if key := os.environ.get("ECHO_EMBED_API_KEY"):
        headers["Authorization"] = "Bearer " + key
    url = base.rstrip("/") + "/embeddings"
    calls_before = log.model_calls
    scores: list[float] = []
    query: list[float] = []
    try:
        with httpx.Client(
            headers=headers, trust_env=False, follow_redirects=False, timeout=5.0
        ) as client:
            for start in range(0, len(texts), _CHUNK):
                chunk = texts[start : start + _CHUNK]
                vectors = _batch(client, url, model, chunk, len(query), log)
                if not query:
                    query = vectors.pop(0)
                scores.extend(sum(a * b for a, b in zip(query, v, strict=True)) for v in vectors)
    except (httpx.HTTPError, OSError, ValueError, OverflowError, RecursionError):
        log.gate()
        log.add("directory_ranking_unavailable", requests=log.model_calls - calls_before)
        return []
    log.gate()
    ranked = sorted(range(len(labels)), key=lambda i: -scores[i])
    # Indistinguishable scores at the cutoff could discard a tied candidate.
    if math.isclose(scores[ranked[3]], scores[ranked[4]], abs_tol=1e-8):
        return []
    log.add("directory_ranking", links=len(labels), requests=log.model_calls - calls_before)
    return [labels[i] for i in ranked[:4]]
