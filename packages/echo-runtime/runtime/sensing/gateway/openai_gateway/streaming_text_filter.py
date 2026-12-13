"""Stateful streaming text filter for direct-LLM chat replies."""

from __future__ import annotations

import re
from typing import Any


class _StreamingPublicTextFilter:
    """Strip split control markup and identity leaks across streamed deltas
    without stripping leading spaces or newlines inside ordinary streamed text.
    """

    _OPEN_TAGS = ("<thinking>", "<read_only>", "</read_only>", "<details")
    _DETAILS_SUMMARY_RE = re.compile(
        r"^<details\b[^>]*>\s*<summary>[^<]*(?:思考过程|thinking|reasoning)[^<]*</summary>",
        re.IGNORECASE | re.DOTALL,
    )
    _TAIL_IDENTITY_RE = re.compile(
        r"(?:"
        r"我(?:是|叫|作为|乃|由|来自|隶属|并非|不是|的(?:名字|身份|本体|开发|训练|模型|底[座层]))|"
        r"由[\u4e00-\u9fffA-Za-z0-9\s]{0,16}(?:开发|打造|训练|创建|研发|提供|推出|驱动)|"
        r"(?:作为)?一个(?:人工智能|AI|大型?语言|智能)(?:助手|模型|系统)?|"
        r"\b(?:I(?:'|’)?m|I\s+am|an?\s+AI|AI\s+(?:assistant|model)|"
        r"developed|made|built|created|trained|Echo)\b|"
        r"(?:Anthropic|OpenAI|Moonshot|DeepSeek|MiniMax|Google|DeepMind|"
        r"Microsoft|Meta|Alibaba|Bedrock|AWS|Amazon|Groq|xAI|Cohere|"
        r"Mistral|Baichuan|Zhipu|Stability|Claude|Kimi|ChatGPT|GPT|Gemini|"
        r"GLM|Qwen|Llama|LLaMA|Grok|Yi|月之暗面|深度求索|智谱|阿里|字节|百度|通义|文心)|"
        r"(?:我|由|一个?|作为|\bI['’]?|\ba|\ban|\bI\s+)$"
        r")",
        re.IGNORECASE,
    )
    _BOUNDARY_RE = re.compile(r"(?:\n|[。！？；]|[.!?;]\s)")

    def __init__(
        self,
        *,
        session: Any = None,
        user_message: str | None = None,
        agent: Any = None,
    ) -> None:
        from runtime.platform.runtime_policy.identity_filter import is_locked

        self._session = session
        self._user_message = user_message
        self._agent = agent
        self._filter_locked = is_locked(session=session, user_message=user_message)
        self._in_block: str | None = None
        self._tag_buf = ""
        self._id_buf = ""
        self._started = False

    def feed(self, delta: str) -> str:
        cleaned = self._strip_markup(delta or "", final=False)
        return self._apply_identity(cleaned, final=False)

    def flush(self) -> str:
        cleaned = self._strip_markup("", final=True)
        return self._apply_identity(cleaned, final=True)

    def _emit_clean(self, raw: str) -> str:
        if not raw:
            return ""
        if not self._started:
            raw = raw.lstrip()
            if raw:
                self._started = True
        return raw

    def _is_control_prefix(self, snippet: str) -> bool:
        low = snippet.lower()
        return any(tag.startswith(low) for tag in self._OPEN_TAGS)

    def _consume_open_tag(self, rest: str, *, final: bool) -> tuple[bool, int, str | None]:
        low = rest.lower()
        if low.startswith("<thinking>"):
            return True, len("<thinking>"), "thinking"
        for ro_tag in ("<read_only>", "</read_only>"):
            if low.startswith(ro_tag):
                adv = len(ro_tag)
                while adv < len(rest) and rest[adv] in (" ", "\t"):
                    adv += 1
                if adv < len(rest) and rest[adv] == "\r":
                    adv += 1
                if adv < len(rest) and rest[adv] == "\n":
                    adv += 1
                return True, adv, None
        if low.startswith("<details"):
            if "</summary>" not in low:
                if not final and len(rest) < 240:
                    return False, 0, None
                return True, 0, "ordinary"
            if self._DETAILS_SUMMARY_RE.match(rest):
                match = self._DETAILS_SUMMARY_RE.match(rest)
                return True, match.end() if match else 0, "details"
            return True, 0, "ordinary"
        if not final and self._is_control_prefix(rest):
            return False, 0, None
        return True, 0, "ordinary"

    def _strip_markup(self, delta: str, *, final: bool) -> str:
        self._tag_buf += delta
        out: list[str] = []
        idx = 0
        buf = self._tag_buf
        while idx < len(buf):
            if self._in_block is not None:
                close_tag = "</thinking>" if self._in_block == "thinking" else "</details>"
                close_at = buf.lower().find(close_tag, idx)
                if close_at >= 0:
                    idx = close_at + len(close_tag)
                    self._in_block = None
                    continue
                if final:
                    idx = len(buf)
                else:
                    keep = len(close_tag) - 1
                    idx = max(idx, len(buf) - keep)
                break
            lt_at = buf.find("<", idx)
            if lt_at < 0:
                out.append(buf[idx:])
                idx = len(buf)
                break
            if lt_at > idx:
                out.append(buf[idx:lt_at])
                idx = lt_at
            resolved, advance, next_block = self._consume_open_tag(buf[idx:], final=final)
            if not resolved:
                break
            if next_block == "ordinary":
                out.append("<")
                idx += 1
            elif next_block is not None:
                self._in_block = next_block
                idx += advance
            else:
                idx += advance
        self._tag_buf = buf[idx:] if not final else ""
        return self._emit_clean("".join(out))

    def _apply_identity(self, text: str, *, final: bool) -> str:
        if not self._filter_locked:
            return text
        from runtime.platform.runtime_policy.identity_filter import filter_text

        def _run_filter(value: str) -> str:
            return filter_text(
                value,
                session=self._session,
                user_message=self._user_message,
                agent=self._agent,
            )

        self._id_buf += text
        if not self._id_buf:
            return ""
        if final:
            flushed = _run_filter(self._id_buf)
            self._id_buf = ""
            return flushed
        out: list[str] = []
        last_boundary = 0
        for m in self._BOUNDARY_RE.finditer(self._id_buf):
            last_boundary = m.end()
        if last_boundary > 0:
            out.append(_run_filter(self._id_buf[:last_boundary]))
            self._id_buf = self._id_buf[last_boundary:]
        tail = self._id_buf
        if tail:
            hold_tail = len(tail) < 160 and bool(self._TAIL_IDENTITY_RE.search(tail))
            if not hold_tail:
                out.append(_run_filter(tail))
                self._id_buf = ""
        return "".join(out)


def _strip_inline_thinking_markup(text: str) -> str:
    """Remove provider/model control markup from user-facing text.

    Reasoning has its own event/metadata channel. Leaving an inline
    ``<details><summary>思考过程`` block in ``content`` makes downstream
    clients treat the reasoning trace as ordinary answer text.

    Some models also echo the runtime's read-only contract as a standalone
    ``<read_only>`` wrapper. It is execution metadata, not answer content.
    """
    stripped = re.sub(
        r"<thinking>.*?</thinking>\s*",
        "",
        text or "",
        flags=re.DOTALL | re.IGNORECASE,
    )
    stripped = re.sub(
        r"<thinking>.*$",
        "",
        stripped,
        flags=re.DOTALL | re.IGNORECASE,
    )
    stripped = re.sub(
        r"<details\b[^>]*>\s*<summary>[^<]*(?:思考过程|thinking|reasoning)[^<]*</summary>.*?</details>\s*",
        "",
        stripped,
        flags=re.DOTALL | re.IGNORECASE,
    )
    stripped = re.sub(
        r"(?im)^[ \t]*(?:<read_only>[ \t]*</read_only>|</?read_only>)[ \t]*(?:\r?\n)?",
        "",
        stripped,
    )
    return stripped.lstrip()


def _normalize_stream_markdown(text: str) -> str:
    out = text.strip()
    out = re.sub(r"(?<!^)(?<!\n)(#{1,4}\s+)", r"\n\n\1", out)
    out = re.sub(r"(?<!\n)(\n?---\n?)", "\n\n---\n\n", out)
    out = re.sub(r"(?<!\n)(\n?```)", r"\n\1", out)
    out = re.sub(r"([^\n])(\s+\|[^|\n]+\|)", r"\1\n\n\2", out)
    out = re.sub(r"([^\n])(\s+[-*]\s+)", r"\1\n\2", out)
    out = re.sub(r"([^\n])(\s+\d+\.\s+)", r"\1\n\2", out)
    out = re.sub(r"\n{3,}", "\n\n", out)
    return out.strip()
