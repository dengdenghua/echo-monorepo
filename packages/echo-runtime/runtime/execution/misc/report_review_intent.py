"""User-authored stop after public data verification, before Office writes."""

from __future__ import annotations

import hashlib
import re

REVIEW_ZH = "先展示核对结果，等我回复「确认生成文件」再写入。"
RECOVERY_ZH = "允许在此工作区加密暂存已核验文件 30 分钟，重启后重新确认。"
RECOVERY_EN = (
    "Keep verified files encrypted in this workspace for 30 minutes and ask again after restart."
)
REVIEW_EN = (
    "Show the verified results first and wait for me to say “create the files” before writing."
)
_CONFIRM = re.compile(
    r"(?:确认生成文件|create the files)(?: #(?P<code>[a-f0-9]{16}))?[。.!！]?", re.ASCII | re.I
)
_HOLD = re.compile(
    r"(?<=[.!?。！？])\s*(?:"
    r"(?P<zh>先展示核对结果，等我回复「确认生成文件」再写入|先(?:让我|给我)?看(?:一下)?(?:数据|结果)[，,]\s*等我确认后再生成文件)"
    r'|Show the verified results first and wait for me to say (?:“create the files”|"create the files") before writing'
    r"|Show me the (?:data|results) first and wait for my confirmation before creating the files"
    rf")(?:[.。]\s*(?P<local>{re.escape(RECOVERY_ZH[:-1])}|{re.escape(RECOVERY_EN[:-1])}))?[.。]?\s*\Z",
    re.ASCII | re.I,
)
_UNRESOLVED = re.compile(
    r"加密暂存|重启后重新确认|keep verified files encrypted|ask again after restart|"
    r"确认生成文件|等我(?:说|确认|同意|回复|批准)|(?:经|待)(?:我|本人)确认|先(?:给我|让我)?(?:看|展示|预览)(?:一下)?(?:数据|结果|核对)|"
    r"先(?:展示|呈现|确认|核对).{0,16}再(?:生成|写入|导出|创建).{0,6}文件|"
    r"\b(?:wait for (?:me|my|approval)|after (?:my )?(?:approval|confirmation)|"
    r"(?:show|preview) .{0,48}\b(?:before writing|first\b))",
    re.I,
)


def review_key(handle: object) -> str:
    """A per-preview UI correlation key, never a checkpoint or a capability."""
    if not isinstance(handle, str) or not re.fullmatch(r"[a-f0-9]{32}", handle):
        return ""
    return "review." + hashlib.sha256(("echo-review-v1\n" + handle).encode("ascii")).hexdigest()


def preview_code(handle: str, body: str) -> str:
    """Bind a short reply to the exact rendered preview and live handoff."""
    key = review_key(handle)
    if not key or not body:
        return ""
    return hashlib.sha256((key + "\n" + body).encode("utf-8")).hexdigest()[:16]


def confirmation_code(text: str) -> str:
    match = _CONFIRM.fullmatch(str(text or "").strip())
    return (match["code"] or "").lower() if match else ""


def report_confirmation(text: str) -> bool:
    """Only a whole user turn can authorize a matching, displayed report."""
    return bool(_CONFIRM.fullmatch(str(text or "").strip()))


def split_hold(text: str) -> tuple[str, str]:
    """Recognize the final sentence only. Never splice a quoted value or topic."""
    tail = _HOLD.search(text)
    if not tail:
        return text, ""
    hold = REVIEW_ZH if tail["zh"] else REVIEW_EN
    if tail["local"]:
        local = RECOVERY_ZH if tail["zh"] else RECOVERY_EN
        if tail["local"].casefold() != local[:-1].casefold():
            return text, ""
        hold += ("" if tail["zh"] else " ") + local
    return text[: tail.start()].rstrip(), hold


def restart_requested(hold: str) -> bool:
    """Only a complete, user-authored preview-and-recovery suffix can opt in."""
    return hold in (REVIEW_ZH + RECOVERY_ZH, REVIEW_EN + " " + RECOVERY_EN)


def unresolved_hold(text: str) -> bool:
    return bool(_UNRESOLVED.search(text))
