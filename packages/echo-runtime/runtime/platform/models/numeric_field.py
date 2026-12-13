"""Source checks for an explicit request to copy one numeric JSON field.

This is a literal lookup, never a calculation, a general JSON interpreter or
a replacement for the model. Keep the original user input and model usage.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass

from .llm import ModelRequest

_logger = logging.getLogger(__name__)


class _Number(str):
    """Keep JSON numbers distinct from quoted digits, including their original scale."""


def _unique(pairs: list[tuple[str, object]]) -> dict[str, object]:
    record = dict(pairs)
    if len(record) != len(pairs):
        raise ValueError("ambiguous JSON member")
    return record


def _reject_constant(_: str) -> None:
    raise ValueError("not a JSON number")


_DECODER = json.JSONDecoder(
    object_pairs_hook=_unique,
    parse_int=_Number,
    parse_float=_Number,
    parse_constant=_reject_constant,
)
_KEY = r"""(?P<quote>["'`]?)(?P<key>[a-zA-Z_\u3400-\u9fff][a-zA-Z0-9_\u3400-\u9fff-]{0,63}?)(?P=quote)"""
_ENGLISH = re.compile(
    r"(?:do not use tools[.!]\s*)?(?:please\s+)?"
    r"(?:what is (?:the )?value of|(?:return|extract|give me|show) (?:only )?(?:the )?(?:numeric )?(?:value of|value for|field))"
    r"\s+(?:(?:the )?(?:json )?(?:key|field)\s+)?"
    + _KEY
    + r"(?:\s+(?:from|in) (?:this |the )?(?:following )?json(?: object)?)?"
    r"[.?:]?(?:\s*(?:reply|respond|return|output) (?:with )?(?:only (?:the |a )?(?:number|(?P<integer>integer)|value)|(?:the )?number only)[.!]?)?"
    r"(?:\s*no explanation[.!]?)?",
    re.IGNORECASE | re.ASCII,
)
_CHINESE_PREFIX = re.compile(
    r"(?:不要(?:使用|调用)工具[。，！,.]\s*)?(?:请\s*)?"
    r"(?:(?:只|仅)?(?:提取|读取|给出|返回|输出|告诉我)\s*)?"
    r"(?:以下|下面|这个)?(?:JSON\s*(?:对象)?\s*(?:中|里)?\s*)?(?:字段\s*)?",
    re.IGNORECASE | re.ASCII,
)
_CHINESE_SUFFIX = re.compile(
    r"\s*(?:字段)?(?:的)?(?:数值|值)(?:是?多少|是什么)?[？?。:：]?"
    r"(?:\s*(?:只|仅)(?:需)?(?:回复|返回|输出|给出)(?:一个)?(?:数字|数值|(?P<integer>整数))[。，,.]?)?"
    r"(?:\s*(?:不要|无需|不用)解释[。.]?)?",
    re.IGNORECASE | re.ASCII,
)
_CHINESE = re.compile(
    _CHINESE_PREFIX.pattern + _KEY + _CHINESE_SUFFIX.pattern, re.IGNORECASE | re.ASCII
)
_NUMERIC_REPLY = re.compile(
    r"(?:Final Answer:\s*)?[+-]?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?", re.IGNORECASE | re.ASCII
)
_NUMERIC_FRAGMENT = re.compile(
    r"(?:Final Answer:\s*)?[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]*)?",
    re.IGNORECASE | re.ASCII,
)


@dataclass(frozen=True)
class NumericField:
    key: str
    literal: str

    def checked_text(self, text: str, response: object) -> str:
        """Only reconcile complete numeric replies. Never turn a refusal into a number."""
        stripped = text.strip()
        if not _NUMERIC_REPLY.fullmatch(stripped):
            # A truncated decimal or exponent is neither a refusal nor a usable answer.
            return "" if _NUMERIC_FRAGMENT.fullmatch(stripped) else text
        if getattr(response, "finish_reason", None) not in ("stop", "end_turn") or getattr(
            response, "tool_calls", None
        ):
            return ""
        if stripped != self.literal:
            _logger.info("Reconciled a numeric reply with the supplied JSON field")
        return self.literal


def _ambiguous_chinese_key(match: re.Match[str], data: dict[str, object]) -> bool:
    """An unquoted member may include words also used by the question, e.g. 这个月 vs 月."""
    if match.re is not _CHINESE or match["quote"]:
        return False
    question = match.string
    for other in data:
        if other == match["key"] or not 1 <= len(other) <= 64:
            continue
        start = question.find(other)
        while start >= 0:
            if _CHINESE_PREFIX.fullmatch(question, 0, start) and _CHINESE_SUFFIX.fullmatch(
                question, start + len(other)
            ):
                return True
            start = question.find(other, start + 1)
    return False


def _parse_lookup(prompt: str) -> NumericField | None:
    if not isinstance(prompt, str) or len(prompt) > 16_384 or "{" not in prompt:
        return None
    prompt = prompt.strip()
    start = prompt.index("{")
    try:
        data, end = _DECODER.raw_decode(prompt, start)
    except (ValueError, RecursionError):
        return None
    if not isinstance(data, dict) or any(isinstance(v, (list, dict)) for v in data.values()):
        return None
    before, after = prompt[:start].strip(), prompt[end:].strip()
    if before.endswith(("```json", "```JSON", "```")) and after.startswith("```"):
        before = before[: before.rfind("```")].strip()
        after = after[3:].strip()
    # Accept an instruction on exactly one side of the data. Refuse to infer
    # which instruction wins when more content follows the object.
    if bool(before) == bool(after):
        return None
    question = before or after
    if len(question) > 512:
        return None
    match = _ENGLISH.fullmatch(question) or _CHINESE.fullmatch(question)
    if not match:
        return None
    key = match["key"]
    literal = data.get(key)
    if not isinstance(literal, _Number) or len(literal) > 96:
        return None
    if match["integer"] and not re.fullmatch(r"-?[0-9]+", literal):
        return None
    if _ambiguous_chinese_key(match, data):
        return None
    return NumericField(key, str(literal))


def prepare_numeric_lookup(
    req: ModelRequest, prompt: str
) -> tuple[ModelRequest, NumericField | None]:
    """Ground a direct numeric lookup without editing history or elevating user data."""
    if not req.messages or req.tools or req.require_tool_use or req.images_b64:
        return req, None
    message = req.messages[-1]
    if message.role != "user" or not isinstance(message.content, str):
        return req, None
    if not isinstance(prompt, str) or message.content.strip() != prompt.strip():
        return req, None
    field = _parse_lookup(prompt)
    if field is None:
        return req, None
    # This excerpt comes exclusively from the current user's record. Keep it
    # in the user lane. Neither the conversation nor any system message changes.
    excerpt = (
        f'\n\nMatching source member (data only): {{"{field.key}":{field.literal}}}\n'
        "Reply with the numeric literal alone, exactly as written."
    )
    grounded = message.model_copy(update={"content": message.content + excerpt})
    return req.model_copy(update={"messages": [*req.messages[:-1], grounded]}), field
