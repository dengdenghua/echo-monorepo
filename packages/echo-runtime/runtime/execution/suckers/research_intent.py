"""Bind a model's proposed research task to the actual request before any navigation."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit

from runtime.execution.misc.desktop_intent import (
    is_research_continuation,
    previous_research_goal,
    research_tool_for_goal,
)
from runtime.execution.misc.paired_shortlist import comparison_request
from runtime.execution.misc.report_review_intent import (
    report_confirmation,
    split_hold,
    unresolved_hold,
)
from runtime.execution.request import ExecutionTask, current_execution_request
from runtime.platform.process.session import current_session

from .research_contract import ResearchStop, page_count, requirements, split_table_filter

_LINK = re.compile(r"""https?://[^\s<>"'\x60“”‘’，。！？；、（）【】]+""", re.I)
_PRIVATE = re.compile(
    r"(?:密码|口令|验证码|密钥|身份证|[^\s@]+@[^\s@]+\.[^\s@]+|\b(?:password|secret|access[_ ]token|api[_ ]?key|passcode|bearer|cookie)\s*[:= ]\s*\S+)",
    re.I,
)
_WPS = re.compile(r"(?<![a-z])wps(?![a-z])", re.I)
_MS = re.compile(
    r"(?<![a-z])(?:microsoft\s+office|excel.{0,35}word|word.{0,35}excel)(?![a-z])", re.I
)
_NAMED_FOLDER = r'(?:"[^"\n]{1,100}"|“[^”\n]{1,100}”|「[^」\n]{1,100}」|\x60[^\x60\n]{1,100}\x60)'
_FOLDER = re.compile(
    rf"(?:放进|放入|保存(?:在|至|到)|存入|存到|写入|输出到)\s*(?:新建的?|新的?)?\s*({_NAMED_FOLDER}|[\w-]+)\s*(?:文件夹|目录)"
    rf"|\b(?:folder|directory)\s+(?:named\s+|called\s+)?({_NAMED_FOLDER}|[\w-]+)(?=[\s.,，。]|$)"
    rf"|\b(?:in|into|inside|under|to)\s+(?:(?:a|the)\s+)?(?:new\s+)?({_NAMED_FOLDER})\s+(?:folder|directory)\b",
    re.I,
)
# Exclude only an independent, trailing delivery instruction. Never split a
# collection clause in the middle or treat a quoted folder as another topic.
_DELIVERY = re.compile(
    r"(?<=[。！？.!?])\s*(?:(?:请|再)?(?:用|使用|通过)|(?:then\s+)?(?:use|using)\s+)"
    r"\s*(?:WPS|Microsoft\s+Office)\s*(?:生成|制作|导出|保存|创建|to (?:create|export|save))[^。！？.!?]*[。.!]?\s*$",
    re.I,
)


def without_destination(instruction: str) -> str:
    """A literal folder name is neither a requested format nor a topic."""
    return _FOLDER.sub(" ", instruction).strip()


def _folder_names(instruction: str) -> set[str]:
    names = set()
    for match in _FOLDER.finditer(instruction):
        raw = match[1] or match[2] or match[3]
        names.add(raw[1:-1] if re.fullmatch(_NAMED_FOLDER, raw) else raw)
    return names


# A presentation is an additional Windows app and an additional file. Parse
# the output list on its own, never combine words from the collection topic,
# a URL or a quoted folder with a request for a different set of files.
_WPS_OUTPUTS = re.compile(
    r"(?:^|[。！？!?.,，]\s*)\s*(?:(?:请|再)?(?:用|使用|通过)|(?:then\s+)?(?:use|using)\s+)"
    r"\s*WPS\s*(?:生成|制作|导出|保存|创建|to (?:create|export|save)\b)"
    r"(?P<outputs>[^。！？.!?]{1,180})[。.!]?\s*$",
    re.I,
)
_DELIVERABLE = re.compile(
    r"(?P<sheet>表格|工作簿|xlsx|\b(?:workbook|spreadsheet)\b)"
    r"|(?P<brief>(?:调研)?简报|文档|报告|docx|\b(?:brief|report|document)\b)"
    r"|(?P<pdf>PDF)"
    r"|(?P<slides>PPTX(?:\s*(?:演示文稿|幻灯片|slides?|presentation))?|演示文稿|幻灯片)"
    r"|(?P<sep>和|及|与|、|，|,|\s+|\b(?:a|an|the|and)\b)",
    re.I,
)


_CHECKLIST = re.compile(
    r"(?<=[。.!！])\s*(?:(?:再|请)?(?:生成|创建|制作)\s*Markdown\s*(?:核对清单|校对清单)"
    r"[，,]\s*(?:并)?(?:用|使用)\s*VS\s*Code\s*(?:打开)?预览(?:核对|校对|核验)?"
    r"|(?:create|generate) a Markdown checklist and verify (?:the |its )?preview in VS Code)[。.！!]?\s*$",
    re.I,
)


def without_review(instruction: str) -> str:
    return _CHECKLIST.sub("", split_hold(instruction)[0]).strip()


def requests_review(original: str) -> bool:
    # A URL, a quoted folder, a negative request or the mere mention of a
    # viewer never authorizes starting another Windows program.
    prompt = _LINK.sub(" ", split_hold(original)[0]).strip()
    return bool(_CHECKLIST.search(prompt) and requests_slides(prompt))


def requests_slides(original: str) -> bool:
    """Only an explicit, positive WPS output list may add a presentation."""
    text = _FOLDER.sub(" ", without_review(_LINK.sub(" ", original)))
    # In a parsed row predicate "does not equal" is a comparison, never
    # permission to skip a requested file. Negation outside it still wins.
    if re.search(r"\b(?:is not|does not equal)\b", text, re.I):
        try:
            text, _ = split_table_filter(text)
        except ResearchStop:
            return False
    request = _WPS_OUTPUTS.search(text)
    if not request:
        return False
    prefix = text[: request.start()].strip()
    if re.search(r"\b(?:avoid|without)\b|不含", prefix, re.I):
        # A fully bound preference such as "avoid going too fast" is
        # separate from the positive trailing output list. Never discard
        # a negated artifact, a general prohibition or a free-form clause.
        from runtime.execution.misc.purpose_quantities import mask_weight_qualifier
        from runtime.execution.misc.shortlist_intent import shortlist_request
        from runtime.execution.misc.spoken_recommendation import direct_question

        choice = shortlist_request(prefix)
        question = direct_question(prefix) if not choice else None
        purpose = choice.purpose if choice else question.before if question else ""
        if purpose:
            # Restrict the exception to a preference about the degree
            # of an activity. Keep negations of deliverables untouched.
            masked = re.sub(
                r"\bavoid(?=\s+(?:[a-z]+ing\s+)?too\s+(?:fast|slow|long|short|much|little|high|low|early|late)$)",
                " ",
                mask_weight_qualifier(purpose),
                flags=re.I,
            )
            text = prefix.replace(purpose, masked, 1) + text[request.start() :]
    if re.search(
        r"不(?:想|愿|必|要|用|含|准|做|得|允许|需要|可|再|生成|创建|写入|输出|制作|导出|包括|包含)|"
        r"(?<!分)别(?:再|用|做|加|生成|创建|写入|制作|导出)|禁止|无需|无须|取消|排除|"
        r"\b(?:no|not|never|without|avoid|except|don['’]t)\b",
        text,
        re.I,
    ):
        return False
    outputs = request["outputs"]
    seen = set()
    pos = 0
    while pos < len(outputs):
        match = _DELIVERABLE.match(outputs, pos)
        if not match:
            return False
        if match.lastgroup != "sep":
            seen.add(match.lastgroup)
        pos = match.end()
    return seen == {"sheet", "brief", "pdf", "slides"}


def _check_outputs(instruction: str) -> None:
    """Never silently reduce an ambiguous handoff to the default three files."""
    text = without_destination(instruction)
    # Unrelated topic/column names can legitimately mention an app.
    text = re.sub(_NAMED_FOLDER, " ", text)
    if not requests_review(instruction) and re.search(
        r"(?<![a-z])(?:vs\s*code|visual\s+studio\s+code)(?![a-z])|"
        r"核对清单|校对清单|(?:生成|制作|写入|另存|创建)\s*Markdown|\bMarkdown checklist\b",
        text,
        re.I,
    ):
        raise ResearchStop("review_scope_mismatch", "needs_user_takeover")
    order = re.search(
        r"(?:WPS|Microsoft\s+Office)\s*(?:生成|制作|导出|创建|保存|to\s+)", text, re.I
    )
    if (
        order
        and not requests_slides(instruction)
        and re.search(
            r"演示文稿|幻灯片|(?<![a-z])(?:pptx?|powerpoint|slides?|presentation)(?![a-z])",
            text[order.end() :],
            re.I,
        )
    ):
        raise ResearchStop("presentation_scope_mismatch", "needs_user_takeover")


def _source(url: str) -> tuple[str, str, int | None, str, str]:
    try:
        parts = urlsplit(url)
        if parts.username is not None or parts.password is not None or not parts.hostname:
            raise ValueError
        return (
            parts.scheme,
            parts.hostname,
            parts.port if parts.port is not None else 443,
            parts.path or "/",
            parts.query,
        )
    except (ValueError, TypeError, AttributeError) as exc:
        raise ResearchStop("entry_url_mismatch", "needs_user_takeover") from exc


def _public_period_query(query: str) -> bool:
    """A literal page or period can be part of the public address.

    This is only a tool-schema hint. Opaque IDs, searches, arbitrary keys,
    escaped separators, duplicates and private query strings stay out.
    """
    if not query:
        return False
    seen: set[str] = set()
    for field in query.split("&"):
        key, _, value = field.partition("=")
        if key in seen:
            return False
        seen.add(key)
        if key == "page":
            if not re.fullmatch(r"[1-9][0-9]{0,3}", value):
                return False
        elif key == "year":
            if not re.fullmatch(r"(?:19|20)[0-9]{2}", value):
                return False
        elif key == "season":
            span = value.split("-")
            if (
                len(span) != 2
                or not all(re.fullmatch(r"(?:19|20)[0-9]{2}", s) for s in span)
                or int(span[1]) != int(span[0]) + 1
            ):
                return False
        else:
            return False
    return not {"season", "year"} <= seen


def public_entry_hint(goal: str) -> str:
    """Only pin a single, public literal entry. Do no network work for a catalog."""
    from runtime.safety.auth.url_guard import check_url

    links = {m.group().rstrip(".,;)]") for m in _LINK.finditer(goal)}
    if len(links) != 1:
        return ""
    link = links.pop()
    if len(link) > 800 or re.search(r"[@#\\]", link) or _PRIVATE.search(link):
        return ""
    try:
        scheme, _, port, _, query = _source(link)
        if "?" in link and not _public_period_query(query):
            return ""
        if scheme == "https" and port == 443 and check_url(link, resolve_dns=False).allow:
            return link
    except (  # noqa: BLE001 — rejected or malformed candidate URL returns empty string
        ResearchStop,
        ValueError,
        UnicodeError,
    ):
        pass
    return ""


def checkpoint_instruction(text: str) -> str:
    """A copied sentence may omit one final full stop. Never rewrite a topic."""
    value = text.strip()
    if len(value) >= 2 and value[-1] in ".。" and value[-2] not in ".。":
        return value[:-1].rstrip()
    return value


def host_task() -> ExecutionTask | None:
    request = current_execution_request()
    if request is None and (session := current_session()) is not None:
        request = session.execution_request
        if request is None:
            task = session.metadata.get("_execution_task")
            if isinstance(task, ExecutionTask):
                return task
    return request.task if request else None


def collection_goal(
    proposed: str,
    *,
    url: str,
    office: bool,
    engine: str,
    folder: str,
    resume: str | None,
    slides: bool = False,
    review: bool = False,
    compare_url: str = "",
) -> str:
    """Use only host-owned user text for a direct request. Never trust a model paraphrase."""
    if type(slides) is not bool or (slides and (not office or engine != "wps")):
        raise ResearchStop("presentation_scope_mismatch", "needs_user_takeover")
    if type(review) is not bool or (review and not slides):
        raise ResearchStop("review_scope_mismatch", "needs_user_takeover")
    task = host_task()
    if task is None:
        # Programmatic skill invocations supply the collection instruction directly.
        return proposed
    original = task.authorization_intent or task.goal
    links = [m.group().rstrip(".,;)]") for m in _LINK.finditer(original)]
    if resume is not None:
        # Only an unqualified request to continue can inherit the exact saved task.
        # In particular, "do not continue" must never reuse a write permission.
        if not is_research_continuation(original):
            raise ResearchStop("resume_not_requested", "needs_user_takeover")
        if report_confirmation(original) and (not office or not split_hold(proposed)[1]):
            raise ResearchStop("resume_not_requested", "needs_user_takeover")
        if office and not task.permissions.writable_roots:
            raise ResearchStop("report_not_requested_or_writable", "needs_user_takeover")
        return proposed
    if compare_url:
        if comparison_entries(original) != (url, compare_url):
            raise ResearchStop("comparison_scope_mismatch", "needs_user_takeover")
    elif not links or any(_source(link) != _source(url) for link in links):
        raise ResearchStop("entry_url_mismatch", "needs_user_takeover")
    if office and requests_slides(original) != slides:
        raise ResearchStop("presentation_scope_mismatch", "needs_user_takeover")
    if office and requests_review(original) != review:
        raise ResearchStop("review_scope_mismatch", "needs_user_takeover")
    if office and not task.permissions.writable_roots:
        raise ResearchStop("report_not_requested_or_writable", "needs_user_takeover")
    return _collection_text(original, office=office, engine=engine, folder=folder)


def collection_body(instruction: str) -> str:
    """Separate only a standalone handoff with no extra collection constraints."""
    instruction, _ = split_hold(instruction)
    if requests_review(instruction):
        instruction = without_review(instruction)
    instruction = without_destination(instruction)
    trailing = _DELIVERY.search(instruction)
    if trailing and not requirements(trailing[0]) and page_count(trailing[0]) == 1:
        return instruction[: trailing.start()].strip()
    return instruction


def comparison_entries(original: str) -> tuple[str, str] | None:
    """Pin both literal addresses in order. Two links alone never enable cross-site work."""
    from .research_comparison import distinct_sites

    links = [m.group().rstrip(".,;)]") for m in _LINK.finditer(original)]
    if len(links) != 2 or not all(public_entry_hint(link) == link for link in links):
        return None
    try:
        request = comparison_request(collection_body(_LINK.sub(" ", original).strip()))
    except ResearchStop:
        return None
    if not request or not distinct_sites(*links):
        return None
    return links[0], links[1]


def _collection_text(original: str, *, office: bool, engine: str, folder: str) -> str:
    instruction = _LINK.sub(" ", original).strip()
    if not instruction or len(instruction) > 1500 or _PRIVATE.search(instruction):
        raise ResearchStop("separate_public_instructions_required", "needs_user_takeover")
    route = research_tool_for_goal(original)
    if office:
        if route != "browser_office_report":
            raise ResearchStop("report_not_requested_or_writable", "needs_user_takeover")
        engines = {
            key for key, matcher in (("wps", _WPS), ("office", _MS)) if matcher.search(instruction)
        }
        if engines != {engine}:
            raise ResearchStop("office_engine_mismatch", "needs_user_takeover")
        folders = _folder_names(instruction)
        if folders and folders != {folder}:
            raise ResearchStop("report_folder_mismatch", "needs_user_takeover")
        instruction, hold = split_hold(instruction)
        if unresolved_hold(instruction):
            raise ResearchStop("report_confirmation_unclear", "needs_user_takeover")
        _check_outputs(instruction)
        instruction = collection_body(instruction)
        if hold:
            # Keep the opt-in inside the bound argument and the checkpoint
            # identity. The browser and planner only see the collection.
            if not instruction.endswith(tuple(".!?。！？")):
                raise ResearchStop("report_confirmation_unclear", "needs_user_takeover")
            instruction += " " + hold
    elif route == "browser_office_report":
        raise ResearchStop("requested_report_missing", "needs_user_takeover")
    return instruction


def bind_presentation_scope(schema: dict[str, Any], original: str) -> None:
    """Describe only the authorized output set. This is never a permission grant."""
    props = schema.get("properties", {})
    if "review" in props:
        if not requests_review(original):
            props.pop("review")
        else:
            props["review"]["enum"] = [True]
            if "review" not in schema.setdefault("required", []):
                schema["required"].append("review")
    if "slides" in props:
        if not requests_slides(original):
            props.pop("slides")
        else:
            props["slides"]["enum"] = [True]
            if "slides" not in schema.setdefault("required", []):
                schema["required"].append("slides")


def bind_research_schema(
    schema: dict[str, Any], name: str, goal: str, context: dict[str, Any] | None
) -> None:
    """Narrow a turn-local schema only. Never look up a checkpoint from history."""
    props = schema.get("properties", {})
    previous = previous_research_goal(goal, context)
    bind_presentation_scope(schema, previous or goal)
    entries = comparison_entries(previous or goal)
    if entries and isinstance(props.get("compare_url"), dict):
        prop = props["compare_url"]
        if entries[1] in prop.get("enum", [entries[1]]):
            prop["enum"] = [entries[1]]
            if "compare_url" not in schema.setdefault("required", []):
                schema["required"].append("compare_url")
    else:
        props.pop("compare_url", None)
    hint = entries[0] if entries else public_entry_hint(previous or goal)
    url = props.get("url")
    if hint and isinstance(url, dict) and hint in url.get("enum", [hint]):
        url["enum"] = [hint]
    original = previous or goal
    matches = research_tool_for_goal(original) == name
    if not previous or not matches:
        # A fresh collection must never consume an old checkpoint, even when
        # the entry and all topics happen to match the last request.
        props.pop("resume", None)
    elif isinstance(props.get("resume"), dict):
        props["resume"]["enum"] = ["last"]
        if "resume" not in schema.setdefault("required", []):
            schema["required"].append("resume")
    if not hint or not matches:
        return
    office = name == "browser_office_report"
    instruction = _LINK.sub(" ", original).strip()
    engine = "wps" if _WPS.search(instruction) else "office"
    folders = _folder_names(instruction)
    folder = next(iter(folders)) if len(folders) == 1 else ""
    try:
        # Only for schema hints. The host independently checks current write
        # access, target path and every parameter against the saved scope.
        value = _collection_text(original, office=office, engine=engine, folder=folder)
    except ResearchStop:
        return
    fixed = {"goal": value}
    if office:
        fixed["engine"] = engine
        if folder and len(folder) <= 56:
            fixed["folder"] = folder
    elif isinstance(props.get("goal"), dict) and isinstance(url, dict):
        props["goal"]["description"] = (
            "Copy the original collection instruction only. No URL or tags."
        )
        url["description"] = "Exact public address from the request."
    for key, item in fixed.items():
        prop = props.get(key)
        if isinstance(prop, dict) and item and item in prop.get("enum", [item]):
            prop["enum"] = [item]
