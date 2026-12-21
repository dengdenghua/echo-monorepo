"""Present simple, verified collection results without a second transcription.

Only a complete receipt from a single completed action qualifies. Mixed requests,
custom formatting, analysis and general conversations still use model synthesis.
"""

from __future__ import annotations

import html
import re
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit

from runtime.core.cerebrum.deliverable_rendering import render_deliverables_section
from runtime.execution.misc.computer_evidence import (
    RESEARCH_TOOLS,
    automation_receipt,
    confirmed_reading_topic,
    confirmed_selection_key,
    has_verified_outcome,
)
from runtime.execution.misc.desktop_intent import (
    previous_research_goal,
    reading_reply,
    recent_pair_choices,
    recent_table_choice,
    research_tool_for_goal,
    table_reply,
)
from runtime.execution.misc.detail_intent import catalog_request, detail_request, requests_details
from runtime.execution.misc.guide_intent import reading_list, selection_key, selection_title
from runtime.execution.misc.metric_bounds import is_bound_question, ranking_pages
from runtime.execution.misc.metric_intent import metric_request
from runtime.execution.misc.paired_shortlist import PairPreference, PairQuestion, comparison_request
from runtime.execution.misc.purpose_quantities import mask_weight_qualifier
from runtime.execution.misc.report_review_intent import split_hold
from runtime.execution.misc.shortlist_intent import (
    delegates_measure,
    shortlist_request,
    split_card_scope,
)
from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
from runtime.execution.suckers.research_comparison import NO_MATCH, agrees, overlap, widest_gap
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    aggregate,
    indexed_table,
    split_table_filter,
    without_column_name,
)
from runtime.execution.suckers.research_delivery import PreviewRevision, ReportPreview
from runtime.execution.suckers.research_intent import (
    collection_body,
    comparison_entries,
    public_entry_hint,
    requests_review,
    without_destination,
    without_review,
)
from runtime.execution.suckers.research_predicates import display as filter_text
from runtime.execution.suckers.research_reading import agrees as reading_agrees
from runtime.execution.suckers.research_rows import literal_rows
from runtime.execution.suckers.research_search import agrees as search_agrees
from runtime.execution.suckers.research_search import request as search_request
from runtime.execution.suckers.shortlist_evidence import describe_notes, note_sentence
from runtime.platform.process.scope import resolve_execution_scope

# Only finish a plain records request or the explicit office delivery. Retain
# normal synthesis for tasks that also require interpretation or other work.
_MORE = re.compile(
    r"分析|解读|解释|判断|观点|理由|建议|推荐|评论|趋势|归纳|概括|总结|翻译|为什么|"
    r"怎么|是否|哪一个|区别|推断|算出|计算|换算|评价|回答问题|输出为|格式|不要|不需要|只需|"
    r"另[外做写]|并且|接着|然后再|再(?:给|帮|做|写|加|画|发)|后续|同时|顺便|接下来|"
    r"转(?:成|为|换)|截图|画图|绘图|制图|图表|[线柱饼]图|可视化|邮件|发送|上传|发布|同步|下载|脚本|"
    r"(?<![a-z])(?:JSON|CSV|TSV|Markdown|HTML|SQL)(?![a-z])|"
    r"\b(?:explain|analy[sz]\w*|recommend\w*|interpret|why|judg\w*|suggest\w*|evaluate|"
    r"summar\w*|translate|how|calculate|convert|decide|difference|also|afterwards|"
    r"send|share|post|email|screenshot|download|only|avoid|without|format|respond|"
    r"show me|chart|plot|graph|illustrate|draw|visuali[sz]\w*|then|as well as|"
    r"json|csv|tsv|markdown|html|code|sql)\b",
    re.I,
)


_LOCATION = re.compile(
    r"\b(?:find|locate|visit|open)\s+(?:the\s+)?(?:html|json|csv|tsv|markdown|sql)\s+"
    r"(?:tables?|examples?|tutorial|guide|reference|section|page|chapter|basics)\b",
    re.I,
)


def _preference_text(purpose: str) -> str:
    """The exact data policy can say 'only'. Never mask a second instruction."""
    from runtime.execution.misc.ratio_goal import ratio_goal

    if (rate := ratio_goal(purpose)) and rate.complete_pairs:
        return rate.objective(purpose)
    return mask_weight_qualifier(purpose)


def collection_request(goal: str, context: dict[str, Any]) -> tuple[str, str] | None:
    original = previous_research_goal(goal, context) or goal
    if not original or len(original) > 2400:
        return None
    entries = comparison_entries(original)
    if len(re.findall(r"https?://", original, re.I)) != (2 if entries else 1):
        return None
    name = research_tool_for_goal(original)
    task = re.sub(r"https?://[^\s<>，。！？；、“”]+", " ", original, flags=re.I).strip()
    hold = ""
    if name == "browser_office_report":
        task, hold = split_hold(task)
    # Classify the request without treating a named destination (e.g. an
    # SQL tutorial or a folder called CSV) as an additional deliverable.
    # The unchanged task is still used for the tool and receipt checks.
    content = without_destination(task) if name == "browser_office_report" else task
    if name == "browser_office_report" and requests_review(task):
        content = without_review(content)
    try:
        # A quoted comparison such as where "Code" equals "EUR" describes
        # data. Scan everything outside it for extra work as before.
        content, _ = split_table_filter(content)
        if name == "browser_research" and content == task:
            content = without_column_name(content)
        body = collection_body(task) if name == "browser_office_report" else task
        if (
            name == "browser_office_report"
            and content.startswith(body)
            and (re.search(r'\bcode["”」》]', body, re.I) or literal_rows(body, pair_only=True))
        ):
            # Only the named field can contain a literal "Code" here.
            # Keep all output and delivery instructions in the scan.
            content = without_column_name(body, report=True) + content[len(body) :]
        reading = reading_list(body)
        if reading:
            # This clause has a completely parsed structure. A documentation
            # topic such as "CSV files" cannot request an additional output.
            content = content.replace(body, " ", 1)
        search = search_request(body)
        pair = comparison_request(body) if not search else None
        if bool(pair) != bool(entries):
            return None
        catalog = catalog_request(body)
        detail = detail_request(body)
        metric = (
            pair.metric
            if pair
            else detail.metric
            if detail
            else metric_request(search.task if search else body)
        )
        dual = isinstance(pair, PairPreference)
        shortlist = pair.preference if isinstance(pair, PairPreference) else shortlist_request(body)
        spoken = (
            pair.question
            if isinstance(pair, PairQuestion)
            else direct_question(body)
            if not dual
            else None
        )
        bounded_body, pages = ranking_pages(body.strip())
        if pages > 1 and (spoken or shortlist):
            chosen = spoken or shortlist
            if not chosen or chosen.pages != pages:
                return None
            # Only the fully parsed prefix may contain "only compare".
            # Keep every word of the remaining task and delivery request.
            content = content.replace(body, bounded_body, 1)
            body = bounded_body
        # Invalid unit clauses and extra requests can still contain a
        # number. Never let that number reopen a plain collection route.
        if is_bound_question(split_card_scope(body.strip())[0]) and not (
            (metric and metric.bounds)
            or (spoken and spoken.bounds)
            or (shortlist and shortlist.bounds)
        ):
            return None
        if spoken:
            # A spoken objective alone is read-only. An Office request
            # needs both an explicit handoff and the separate review turn.
            if name != "browser_research" and not (name == "browser_office_report" and hold):
                return None
            if (
                ((pair or entries) and not isinstance(pair, PairQuestion))
                or search
                or reading
                or detail
                or catalog
                or metric
            ):
                return None
            if spoken.bounds:
                from runtime.execution.misc.spoken_recommendation import spoken_bounds

                rest, rules, leading, explore = spoken_bounds(split_card_scope(body.strip())[0])
                if (
                    rest != spoken.text
                    or rules != spoken.bounds
                    or leading != spoken.leading_entity
                    or explore != spoken.site
                ):
                    return None
                content = content.replace(body, rest, 1)
            # Only the recommendation verb is fulfilled by the verified
            # list. Additional deliverables still go through _MORE.
            content = re.sub(r"推荐|\b(?:recommend|suggest)\b", " ", content, count=1, flags=re.I)
            if re.search(r"\bavoid [a-z]+ing too [a-z]+$", spoken.before, re.I):
                content = re.sub(r"\bavoid\b", " ", content, count=1, flags=re.I)
            content = content.replace("同时", " ", 1)
            if spoken.before and not (pair or entries):
                content = content.replace(spoken.before, _preference_text(spoken.before), 1)
        if delegates_measure(body) and (
            not shortlist or ((pair or entries) and not dual) or search
        ):
            return None
        if shortlist:
            # These words describe the intended audience or direction. Only
            # remove them inside the fully parsed purpose, never elsewhere.
            purpose = shortlist.purpose
            text = (
                _preference_text(purpose) if not (pair or entries or spoken or metric) else purpose
            )
            allowed = re.sub(r"同时|\bavoid\b", " ", text, flags=re.I)
            goal_text = body
            if shortlist.bounds:
                from runtime.execution.misc.metric_bounds import filter_scope, split_bounds

                local, explore = filter_scope(split_card_scope(body.strip())[0])
                goal_text, rules = split_bounds(local)
                if explore != shortlist.site or rules != shortlist.bounds:
                    return None
            content = content.replace(body, goal_text.replace(purpose, allowed, 1), 1)
        if detail or catalog:
            content = content.replace(body, " ", 1)
        elif not (reading or search) and requests_details(body):
            return None
    except ResearchStop:
        return None
    if metric and metric.bounds:
        # Restrict "only" to the exact filter introducer. A second request
        # elsewhere in the message must still reach the ordinary checks.
        from runtime.execution.misc.metric_bounds import split_bounds

        content = content.replace(body, split_bounds(" ".join(body.split()))[0], 1)
    if metric and metric.reduction:
        # Remove only supported connective words from the already fully
        # parsed clause. Extra deliverables still go through the usual checks.
        content = re.sub(r"计算平均|\bthen\b", " ", content, flags=re.I)
    if name not in RESEARCH_TOOLS or _MORE.search(
        _LOCATION.sub(
            " ", re.sub(r"\bshow me\b", "show", content, flags=re.I) if metric else content
        )
    ):
        return None
    if name == "browser_research" and re.search(
        r"文件|导出|保存|工作簿|文档|幻灯片|演示文稿|报告|PDF|XLSX?|DOCX?|PPTX?|"
        r"\b(?:export|save|file|workbook|report|presentation)\b",
        content,
        re.I,
    ):
        return None
    if (
        not metric
        and not shortlist
        and not spoken
        and not catalog
        and not reading
        and not re.search(
            r"(?:[0-9一二两三四五六七八九十]+\s*(?:本|条|个|行|项|件|种)|\b\d+\b)", content
        )
    ):
        return None
    if name == "browser_office_report" and not re.search(
        r"(?:用|通过)\s*(?:WPS|Microsoft Office)\s*(?:生成|制作|导出|保存|创建)|"
        r"\bus(?:e|ing)\s+(?:WPS|Microsoft Office)\s+to\s+(?:create|export|save)\b",
        task,
        re.I,
    ):
        return None
    return name, task


_COLLECTION_ALTERNATIVES = frozenset(
    {
        "browser_get",
        "browser_extract",
        "browser_find",
        "browser_state",
        "browser_navigate",
        "todo_write",
        "ask_user",
    }
)


_PROGRESS_ARGS = frozenset({"public_update", "confirmed_fact", "next_action"})


def _bound_arguments(spec: Any, *, saved: bool) -> dict[str, Any] | None:
    """Only accept the closed, host-bound inputs of the current turn."""
    props = spec.input_schema.get("properties", {})
    fixed = {"goal", "url"}
    if saved:
        fixed.add("resume")
    if "compare_url" in props:
        fixed.add("compare_url")
    if spec.name == "browser_office_report":
        fixed |= {"engine", "folder"}
        fixed |= {"slides", "review"}.intersection(props)
    if set(props) - _PROGRESS_ARGS != fixed or not fixed.issubset(
        spec.input_schema.get("required", [])
    ):
        return None
    values = {}
    for key, prop in props.items():
        if key in _PROGRESS_ARGS:
            continue
        options = prop.get("enum") if isinstance(prop, dict) else None
        if not isinstance(options, list) or len(options) != 1:
            return None
        value = options[0]
        if key in ("slides", "review"):
            if value is not True:
                return None
        elif not isinstance(value, str) or not value:
            return None
        values[key] = value
    if (saved and values["resume"] != "last") or ("review" in values and "slides" not in values):
        return None
    return values


def _named_column_read(task: str) -> bool:
    """Only an explicit first-N lookup, never an open-ended navigation request."""
    from runtime.execution.suckers.research_contract import (
        requirements,
        site_table_request,
        split_table_filter,
    )

    try:
        target = site_table_request(task)
        if not target or target[0] != "column" or split_table_filter(task)[1]:
            return False
        req = requirements(task)
    except ResearchStop:
        return False
    count = req.get("per_topic")
    return (
        type(count) is int
        and 1 <= count <= 10
        and req == {"order": "first", "kind": "text", "topics": [target[1]], "per_topic": count}
    )


def _fixed_read(spec: Any, goal: str) -> dict[str, str] | None:
    """A fresh, fully bound, one-site read with no output scope."""
    if (
        spec.name != "browser_research"
        or not isinstance(spec.input_schema, dict)
        or spec.input_schema.get("additionalProperties") is not False
        or not isinstance(spec.input_schema.get("properties"), dict)
        or not isinstance(spec.input_schema.get("required"), list)
    ):
        return None
    args = _bound_arguments(spec, saved=False)
    request = collection_request(goal, {})
    if (
        not args
        or set(args) != {"goal", "url"}
        or not request
        or request != ("browser_research", args["goal"])
        or args["url"] != public_entry_hint(goal)
        or not (
            direct_question(args["goal"])
            or shortlist_request(args["goal"])
            or _named_column_read(args["goal"])
        )
    ):
        return None
    return {"goal": args["goal"], "url": args["url"]}


def _fixed_preview(spec: Any, goal: str) -> dict[str, Any] | None:
    """Re-derive all fields of an initial, non-writing Office preview from this turn."""
    from runtime.execution.suckers.research_intent import bind_research_schema

    if (
        spec.name != "browser_office_report"
        or not split_hold(goal)[1]
        or not isinstance(spec.input_schema, dict)
        or spec.input_schema.get("additionalProperties") is not False
        or not isinstance(spec.input_schema.get("properties"), dict)
        or not isinstance(spec.input_schema.get("required"), list)
    ):
        return None
    request = collection_request(goal, {})
    args = _bound_arguments(spec, saved=False)
    if (
        not args
        or "compare_url" in args
        or not request
        or request[0] != spec.name
        or not split_hold(args["goal"])[1]
        or args["url"] != public_entry_hint(goal)
    ):
        return None
    required = ["url", "goal", "engine", "folder"]
    fresh: dict[str, Any] = {
        "properties": {key: {} for key in (*required, "slides", "review")},
        "required": required,
    }
    bind_research_schema(fresh, spec.name, goal, {})
    props = fresh["properties"]
    if set(props) != set(args) or any(props[k].get("enum") != [v] for k, v in args.items()):
        return None
    return args


def collection_progress(goal: str) -> str:
    """A scoped progress statement that cannot claim delivery."""
    return "我会先核对公开数据。" if not goal.isascii() else "I will check the public data first."


def current_recommendation(spec: Any, goal: str) -> tuple[Any, str] | None:
    """Project the second, native call only after a verified text vote."""
    from runtime.execution.suckers.research_contract import fingerprint

    preview = spec.name == "browser_office_report"
    fixed = _fixed_preview(spec, goal) if preview else _fixed_read(spec, goal)
    if not fixed:
        return None
    column = not preview and _named_column_read(fixed["goal"])
    source = spec.input_schema
    props = {k: v for k, v in source["properties"].items() if k in _PROGRESS_ARGS}
    props["request"] = {
        "type": "string",
        "enum": ["current"],
        "description": "Use the current read-only request exactly as given.",
    }
    schema = {
        **source,
        "properties": props,
        "required": ["request", *(key for key in source["required"] if key in _PROGRESS_ARGS)],
    }
    description = (
        "Read a single public website for the recommendation in the current user message. "
        "The exact URL and question are already bound. Use request='current'. "
        "Do not repeat the URL or goal. No writes or continuation."
    )
    if re.search(r"[\u3400-\u9fff]", goal):
        props["request"]["description"] = (
            '这个字段必须原样填英文字符串 "current"，不要翻译或填入问题。'
        )
        description = (
            '按本轮原始请求只读调研一个公开网站。网址和问题已绑定。必须原样传入 "request":"current"。'
            "只补充要求的进度信息，不能改写目标、保存文件或恢复旧任务。"
        )
    if preview:
        chinese = bool(re.search(r"[\u3400-\u9fff]", goal))
        props["request"] = {
            "type": "string",
            "enum": ["preview"],
            "description": '原样填 "preview"，只展示结果。' if chinese else 'Use "preview" only.',
        }
    if column:
        description = (
            '查找本轮指定列，只读取用户指定的前几行。只传 "request":"current" 和要求的进度。不能写入或续办。'
            if re.search(r"[\u3400-\u9fff]", goal)
            else 'Read the requested first rows of a table with the named column. Use request="current". '
            "The public entry and exact task are already bound. Do not repeat them. No writes or continuation."
        )
    if preview or column:
        # Before the read there can be no fact, link or generated path.
        # Project only the two literal values in this read-only protocol.
        if set(props) - {"request", "public_update"}:
            return None
        if "public_update" in props:
            update = collection_progress(goal)
            original = props["public_update"]
            if (
                not isinstance(original, dict)
                or original.get("type") != "string"
                or set(original) - {"type", "maxLength", "description"}
                or type(original.get("maxLength", 420)) is not int
                or original.get("maxLength", 420) < len(update)
            ):
                return None
            schema["properties"] = {
                "request": props["request"],
                "public_update": {
                    "type": "string",
                    "enum": [update],
                    "description": "Use the exact progress message.",
                },
            }
    if preview:
        description = (
            '只读核对本轮的公开数据并展示预览，等用户另行确认。必须传入 "request":"preview"。'
            "网址、条件和交付范围均已绑定，不能改写、保存文件或恢复旧任务。"
            if chinese
            else 'Show the requested public data preview only. Use request="preview". '
            "All fields are already bound. No writing or continuation."
        )
    projected = spec.model_copy(update={"input_schema": schema, "description": description})
    return projected, fingerprint([goal, spec.name, source])


def bind_recommendation(call: Any, specs: list[Any], goal: str, binding: str) -> Any | None:
    """Resolve one exact reference. A conflicting or incomplete call runs nothing."""
    from runtime.execution.suckers.research_contract import fingerprint

    args = call.input
    preview = call.name == "browser_office_report"
    if (
        not binding
        or call.name not in RESEARCH_TOOLS
        or call.arguments_error is not None
        or not isinstance(args, dict)
        or args.get("request") != ("preview" if preview else "current")
        or set(args) - _PROGRESS_ARGS != {"request"}
    ):
        return None
    matches = [s for s in specs if s.name == call.name]
    if len(matches) != 1:
        return None
    spec = matches[0]
    if binding != fingerprint([goal, spec.name, spec.input_schema]):
        return None
    fixed = _fixed_preview(spec, goal) if preview else _fixed_read(spec, goal)
    if not fixed:
        return None
    progress = {k: v for k, v in args.items() if k in _PROGRESS_ARGS}
    if preview or _named_column_read(fixed["goal"]):
        projected = current_recommendation(spec, goal)
        if not projected or projected[1] != binding:
            return None
        if progress and progress != {"public_update": collection_progress(goal)}:
            return None
    if not set(progress) <= set(spec.input_schema["properties"]) or not set(
        spec.input_schema["required"]
    ) <= set(progress) | set(fixed):
        return None
    return call.model_copy(update={"input": {**fixed, **progress}})


def _saved_arguments(spec: Any) -> dict[str, Any] | None:
    return _bound_arguments(spec, saved=True)


def bind_collection_instruction(call: Any, specs: list[Any], goal: str) -> Any:
    """Keep host-bound instructions identical at execution and receipt checking.

    The service rechecks the original user text. Only replace a paraphrase when
    every other input already agrees with a single, fully bound direct request.
    Never repair a URL, missing argument, output scope, or saved-task reference.
    """
    args = call.input
    if (
        call.arguments_error is not None
        or not isinstance(args, dict)
        or "resume" in args
        or not isinstance(args.get("goal"), str)
        or not args["goal"].strip()
        or len(args["goal"]) > 1500
    ):
        return call
    spec = next((s for s in specs if s.name == call.name), None)
    request = collection_request(goal, {})
    if not spec or not request or request[0] != call.name:
        return call
    fixed = _bound_arguments(spec, saved=False)
    if not fixed or set(args) - _PROGRESS_ARGS != set(fixed):
        return call
    if any(type(args[k]) is not type(v) or args[k] != v for k, v in fixed.items() if k != "goal"):
        return call
    body = collection_body(request[1]) if call.name == "browser_office_report" else request[1]
    if call.name == "browser_office_report" and (hold := split_hold(goal)[1]):
        body += " " + hold
    pair = comparison_entries(goal)
    if pair:
        if (fixed["url"], fixed.get("compare_url")) != pair:
            return call
    elif "compare_url" in fixed or fixed["url"] != public_entry_hint(goal):
        return call
    if fixed["goal"] != body or args["goal"] == body:
        return call
    return call.model_copy(update={"input": {**args, "goal": body}})


def _current_pair(spec: Any, goal: str) -> tuple[str, str] | None:
    """Only a live, two-URL user request and two already fixed fields qualify."""
    if spec.name not in RESEARCH_TOOLS or research_tool_for_goal(goal) != spec.name:
        return None
    schema = getattr(spec, "input_schema", None)
    if not isinstance(schema, dict):
        return None
    props = schema.get("properties", {})
    if (
        "sources" in props
        or "resume" in props
        or not {"url", "compare_url"}.issubset(schema.get("required", []))
    ):
        return None
    pair = comparison_entries(goal)
    if not pair:
        return None
    for key, url in zip(("url", "compare_url"), pair, strict=True):
        if not isinstance(props.get(key), dict) or props[key].get("enum") != [url]:
            return None
    return pair


def _paired_spec(spec: Any) -> Any:
    # No model copy of a long address, no implicit second URL. Other
    # arguments, output grants and the complete registered skill stay intact.
    source = spec.input_schema
    remove = {"url", "compare_url"}
    properties = {k: v for k, v in source["properties"].items() if k not in remove}
    properties["sources"] = {
        "type": "string",
        "enum": ["both"],
        "description": "Use both explicit pages in the user's order, one separate browser per page.",
    }
    schema = {
        **source,
        "properties": properties,
        "required": ["sources", *(k for k in source["required"] if k not in remove)],
    }
    info = "Compare two rankings by name. Use sources='both' to compare the two requested URLs. "
    return spec.model_copy(update={"description": info + spec.description, "input_schema": schema})


def bind_current_pair(call: Any, specs: list[Any], goal: str) -> Any:
    """Resolve an explicit reference to the two current addresses before dispatch."""
    args = call.input
    if (
        call.arguments_error is not None
        or not isinstance(args, dict)
        or args.get("sources") != "both"
        or {"url", "compare_url", "resume"}.intersection(args)
    ):
        return call
    spec = next((s for s in specs if s.name == call.name), None)
    if not spec or not (pair := _current_pair(spec, goal)):
        return call
    fixed = {k: v for k, v in args.items() if k != "sources"}
    return call.model_copy(update={"input": {**fixed, "url": pair[0], "compare_url": pair[1]}})


def first_collection_tools(
    goal: str, context: dict[str, Any], specs: list[Any], *, registry: Any = None
) -> list[Any]:
    """Shortlist already permitted first actions only for a simple collection.

    Keep ordinary reads for individual sites. Only a confirmed continuation can refer
    to an immutable task instead of reconstructing the action from history.
    A subsequent round still gets the complete authorized catalog.
    """
    if not any(s.name in RESEARCH_TOOLS for s in specs):
        return specs
    request = collection_request(goal, context)
    if not request or not any(s.name == request[0] for s in specs):
        return specs
    if registry is not None and previous_research_goal(goal, context):
        from runtime.execution.suckers.research_skills import resume_progress

        matching = next(s for s in specs if s.name == request[0])
        progress = resume_progress(registry, matching)
        if progress and _saved_arguments(matching) is not None:
            groups, pages = progress
            # A new browser_state call cannot inspect the private context
            # closed at interruption. No extra tool or capability is added.
            description = (
                f"Resume the interrupted task. Saved progress: {groups} sections, {pages} source pages. "
                "Use only resume='last'. The server restores the original task and its exact "
                "scope. Do not repeat the URL, goal, destination or formats. "
                "The isolated browser was closed. This tool rechecks every saved page before continuing. "
            )
            if progress == (0, 0) and table_reply(goal):
                description = (
                    "Continue a pending table request with the user's selected section. "
                    "Use only resume='last'. The host checks the original task, exact choice and table headings again."
                )
            if progress == (0, 0) and reading_reply(goal):
                description = (
                    "Continue a verified pending documentation request with the user's selected "
                    "title. Use only resume='last'. The host binds the original request and choice "
                    "and reopens the index to confirm that the links have not changed."
                )
            source = matching.input_schema
            keep = _PROGRESS_ARGS | {"resume"}
            schema = {
                **source,
                "properties": {k: v for k, v in source["properties"].items() if k in keep},
                "required": [k for k in source["required"] if k in keep],
            }
            return [
                matching.model_copy(update={"description": description, "input_schema": schema}),
                *(s for s in specs if s.name in ("todo_write", "ask_user")),
            ]
    matching = next(s for s in specs if s.name == request[0])
    if _current_pair(matching, goal):
        # A single browser_navigate cannot maintain two isolated readings.
        # Only narrow a first turn whose ordered pair is already bound by
        # the host. A general two-link request keeps the complete catalogue.
        return [
            _paired_spec(matching),
            *(s for s in specs if s.name in ("todo_write", "ask_user")),
        ]
    if len(specs) <= 8:
        return specs
    subset = [s for s in specs if s.name == request[0] or s.name in _COLLECTION_ALTERNATIVES]
    if not any(s.name.startswith("browser_") and s.name != request[0] for s in subset):
        return specs
    return subset


def bind_saved_collection(call: Any, specs: list[Any], registry: Any) -> Any:
    """Resolve an exact continuation reference. Do not repair conflicting arguments.

    The full call must still pass the same protocol, audit, effect, permission
    and one-use checkpoint checks as a call that copied the goal by hand.
    """
    from runtime.execution.suckers.research_skills import resume_progress

    args = call.input
    if (
        call.name not in RESEARCH_TOOLS
        or call.arguments_error is not None
        or "goal" in args
        or args.get("resume") != "last"
    ):
        return call
    spec = next((s for s in specs if s.name == call.name), None)
    if not spec or not resume_progress(registry, spec):
        return call
    saved = _saved_arguments(spec)
    if saved is None:
        return call
    # Preserve the previous complete form for existing callers. Partial
    # combinations of old and new schemas are ambiguous and fail closed.
    supplied = set(args) - _PROGRESS_ARGS
    if supplied not in ({"resume"}, set(saved) - {"goal"}):
        return call
    for name in supplied:
        if type(saved[name]) is not type(args[name]) or saved[name] != args[name]:
            return call
    return call.model_copy(update={"input": {**saved, **args}})


def _cell(value: str) -> str:
    # Treat all page strings as data, including table pipes, image syntax,
    # literal markup and Unicode directional overrides.
    value = re.sub("[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]", " ", value)
    value = html.escape(value, quote=False)
    return re.sub(r"[\\|\x60*_\[\]!~$]", lambda m: f"&#{ord(m[0])};", value)


def _source(url: str, label: str) -> str:
    target = quote(url, safe=":/?=&%+-._~,@;")
    return f"[citation:{label}]({target})"


def _records(report: dict[str, Any], plan: Inquiry) -> list[Finding]:
    if report.get("records"):
        return [Finding(**row) for row in report["records"]]
    index = report["record_index"]
    if plan.table_mode:
        return indexed_table(plan, index)
    if plan.kind != "price":
        return []
    return [
        Finding(plan.topics[i // plan.per_topic], name, "", index["sources"][source], amount, unit)
        for i, (name, amount, unit, source) in enumerate(index["items"])
    ]


def _table(headings: list[str], body: list[list[str]]) -> str:
    return "\n".join(
        "| " + " | ".join(row) + " |" for row in [headings, ["---"] * len(headings), *body]
    )


def _listing(rows: list[Finding], plan: Inquiry, zh: bool, *, review: bool = False) -> str:
    sources = list(dict.fromkeys(r.source for r in rows))
    lead = _summary(rows, plan, zh, review=review)
    if rows[0].fields:
        headings = [_cell(k) for k, _ in rows[0].fields]
        body = [[_cell(v) for _, v in row.fields] for row in rows]
        # Keep the criterion beside the name during approval, especially on
        # phones. The preview digest covers this presentation. Neither the
        # evidence, the original records nor their office order is modified.
        if review and plan.shortlist and plan.table_mode == "column" and plan.rank_column:
            # Many sites put a serial number or their own rank first.
            # The verified subject heading identifies the actual item.
            keys = [h.casefold() for h, _ in rows[0].fields]
            subject = plan.topics[0].casefold() if len(plan.topics) == 1 else ""
            criterion = plan.rank_column.casefold()
            if (
                subject
                and subject != criterion
                and keys.count(subject) == keys.count(criterion) == 1
            ):
                # For a computed field the very next two columns let the
                # reviewer reproduce it, including on a narrow viewport.
                leading = [keys.index(subject), keys.index(criterion)]
                for operand in plan.ratio_columns:
                    label = operand.casefold()
                    if keys.count(label) != 1 or keys.index(label) in leading:
                        raise ValueError("invalid_ratio_preview")
                    leading.append(keys.index(label))
                # Keep the cells used by hard limits next to the ranked
                # value. This affects only the signed preview.
                for condition in plan.filter_columns:
                    key = condition.casefold()
                    if keys.count(key) != 1 or keys.index(key) in leading:
                        raise ValueError("invalid_filter_preview")
                    leading.append(keys.index(key))
                order = [*leading, *(i for i in range(len(keys)) if i not in leading)]
                for line in [headings, *body]:
                    line[:] = [line[i] for i in order]
        elif review and plan.required_columns:
            # The approved report retains the published order. Put the
            # requested pair first only in the signed review, so neither
            # field needs horizontal scrolling on an ordinary narrow pane.
            keys = [name.lower() for name, _ in rows[0].fields]
            pair = [name.lower() for name in plan.required_columns]
            if len(pair) != 2 or len(set(pair)) != 2 or any(keys.count(k) != 1 for k in pair):
                raise ValueError("invalid_lookup_preview")
            if keys[:2] != pair:
                order = [
                    *(keys.index(k) for k in pair),
                    *(i for i, k in enumerate(keys) if k not in pair),
                ]
                for line in [headings, *body]:
                    line[:] = [line[i] for i in order]
                lead += (
                    "预览先列出你指定的两列，文件保留原列序。"
                    if zh
                    else " Your two requested columns appear first in this preview. Files keep the original order."
                )
        if plan.table_mode in ("reading", "search"):
            if plan.table_mode == "reading":
                if not zh:
                    headings = [
                        "Index entry",
                        "Page title",
                        *(
                            ("Suggested section",)
                            if plan.guide_goal and plan.guide_sections
                            else (f"Section {i + 1}" for i in range(plan.guide_sections))
                        ),
                        *(("Published value", "Supporting text") if plan.guide_numbers else ()),
                    ]
                category = (
                    ("步骤" if zh else "Step") if plan.guide_goal else ("主题" if zh else "Topic")
                )
                headings.insert(0, category)
            else:
                headings.insert(0, "搜索词" if zh else "Search term")
            for i, (cells, item) in enumerate(zip(body, rows, strict=True), 1):
                cells.insert(0, str(i) if plan.guide_goal and not zh else _cell(item.topic))
        if plan.detail_fields:
            if not zh:
                headings[-1] = "Detail page"
            for i, (cells, row) in enumerate(zip(body, rows, strict=True), 1):
                cells[-1] = _source(row.fields[-1][1], str(i))
        if not zh and plan.annual_columns:
            headings[3:] = ["Net change", "Source row"]
        if not zh and plan.reduction:
            headings[2:] = ["Method", "Rows", "Source row numbers", "Original values"]
            for line in body:
                line[2] = plan.reduction
        if not zh and plan.table_mode == "comparison":
            headings = [
                "Name",
                "Value",
                "List",
                "Position",
                "Other position",
                "Name field",
                "Measure",
                *(["Rank gap"] if plan.rank_gap else []),
                *(["Original name", "Link text", "Profile"] if plan.profiles else []),
                *(
                    ["Other unit field", "Other published value"]
                    if "另一单位列" in headings
                    else []
                ),
                *(["Source rank field", "Source rank"] if "原表排名列" in headings else []),
                *(["Other full rank", "Other raw value"] if plan.peer_digest else []),
            ]
            for line in body:
                if line[4] == NO_MATCH:
                    line[4] = "Not in other shortlist"
    else:
        headings = ["栏目", "条目"] if zh else ["Section", "Item"]
        body = [[_cell(r.topic), _cell(r.name)] for r in rows]
        if rows[0].amount:
            headings.append("价格" if zh else "Price")
            for line, r in zip(body, rows, strict=True):
                line.append(f"{_cell(r.unit)} {r.amount}")
        elif any(r.detail and r.detail != r.name for r in rows):
            headings.append("原文摘录" if zh else "Excerpt")
            for line, r in zip(body, rows, strict=True):
                line.append(_cell(r.detail))
    if len(sources) == 1:
        lead += " " + _source(sources[0], urlsplit(sources[0]).hostname or "Source")
    else:
        headings.append("来源" if zh else "Source")
        for line, r in zip(body, rows, strict=True):
            line.append(_source(r.source, str(sources.index(r.source) + 1)))
    return lead + "\n\n" + _table(headings, body)


def _comparison_legend(
    rows: list[Finding], plan: Inquiry, zh: bool, sides: tuple[Inquiry, ...]
) -> str:
    """Identify each list on narrow displays without scrolling to the source column."""
    if len(rows) != 2 * plan.per_topic:
        raise ResearchStop("evidence_mismatch", "verification_failed")
    lines = []
    for index, letter in enumerate("AB"):
        group = rows[index * plan.per_topic : (index + 1) * plan.per_topic]
        if len(group) != plan.per_topic or not group:
            raise ResearchStop("evidence_mismatch", "verification_failed")
        source = group[0].source
        field = dict(group[0].fields).get("指标列")
        if not field or any(
            row.source != source
            or dict(row.fields).get("榜单") != letter
            or dict(row.fields).get("指标列") != field
            for row in group
        ):
            raise ResearchStop("evidence_mismatch", "verification_failed")
        # Use the checked data page, never an inferred city, a page title
        # or the directory address that started the search.
        domain = urlsplit(source).hostname
        if not domain:
            raise ResearchStop("evidence_mismatch", "verification_failed")
        label = f"**{letter}** {_source(source, domain)} · {_cell(field)}"
        if sides:
            side = sides[index]
            if side.rank_column != field:
                raise ResearchStop("evidence_mismatch", "verification_failed")
            if side.metric_section:
                label += f" · {_cell(side.metric_section)}"
            label += "  \n" + _cell(describe_notes(side, chinese=zh)) + ("。" if zh else "")
        lines.append(label)
    return "\n\n".join(lines)


def _summary(rows: list[Finding], plan: Inquiry, zh: bool, *, review: bool = False) -> str:
    from runtime.execution.misc.purpose_quantities import capacity_proxy
    from runtime.execution.suckers import shortlist_optics
    from runtime.execution.suckers.research_contract import includes_summary_row

    if (
        review
        and plan.ratio_columns
        and plan.shortlist_basis
        and not (plan.conditions or plan.detail_fields or plan.card_batch)
    ):
        section = _cell(plan.metric_section) if plan.metric_section else ""
        metric = _cell(plan.rank_column)
        count = plan.shortlist_basis[0]
        if zh:
            direction = "最高" if plan.order == "highest" else "最低"
            lead = f"「{section}」中，" if section else ""
            lead += (
                f"从 {count} 项中选出 {metric} {direction}的 {plan.per_topic} 项，按未舍入值排序。"
            )
        else:
            direction = "Highest" if plan.order == "highest" else "Lowest"
            lead = f"Section “{section}” · " if section else ""
            lead += f"{direction} {plan.per_topic} of {count} by {metric}, ranked before rounding."
        lead += "  \n" + _cell(describe_notes(plan, chinese=zh, review=True)) + ("。" if zh else "")
        if includes_summary_row(plan, rows):
            lead += "结果中含疑似汇总行。" if zh else " The selection may include a summary row."
        return lead

    # The approval table already puts the subject and rank first. Keep
    # literal limits (including conversions) in the text above the fold.
    # Anything needing a special caveat retains its full explanation.
    if (
        review
        and plan.table_mode == "column"
        and plan.shortlist
        and plan.conditions
        and len(plan.shortlist_basis) == 1
        and not (
            plan.detail_fields
            or plan.ratio_columns
            or plan.card_batch
            or plan.metric_section
            or plan.shortlist_notes
            or rows[0].amount
            or capacity_proxy(plan.shortlist[0], plan.rank_column)
        )
    ):
        count = plan.shortlist_basis[0]
        purpose, metric = _cell(plan.shortlist[0]), _cell(plan.rank_column)
        limits = _cell(filter_text(plan.conditions, chinese=zh, quote=zh))
        if zh:
            direction = "从高到低" if plan.order == "highest" else "从低到高"
            prefix = f"合并前 {plan.pages} 页，" if plan.pages > 1 else ""
            lead = f"{prefix}{limits}，共 {count} 条可比较。  \n"
            lead += f"根据「{purpose}」，仅按 {metric} {direction}取前 {plan.per_topic} 条。"
            if plan.rank_omitted:
                lead += f"另有 {plan.rank_omitted} 行缺少数值，未计入比较。"
            if includes_summary_row(plan, rows):
                lead += "结果中含疑似汇总行。"
        else:
            direction = "highest" if plan.order == "highest" else "lowest"
            entries = "entry" if count == 1 else "entries"
            prefix = f"Across the first {plan.pages} pages, " if plan.pages > 1 else ""
            lead = f"{prefix}{count} comparable {entries} where {limits}.  \n"
            pick = (
                f"{plan.per_topic} {direction} values"
                if plan.per_topic > 1
                else f"{direction} value"
            )
            lead += f"For “{purpose}”, I took the {pick} of {metric}."
            if plan.rank_omitted:
                noun = "row" if plan.rank_omitted == 1 else "rows"
                lead += f" I excluded {plan.rank_omitted} {noun} with missing values."
            if includes_summary_row(plan, rows):
                lead += " The selection may include a summary row."
        if caveat := shortlist_optics.qualification(plan, zh):
            lead += caveat + "。" if zh else " " + caveat
        return lead

    if plan.card_batch and plan.shortlist_basis:
        purpose = _cell(plan.shortlist[0])
        metric = _cell(plan.rank_column)
        comparable = plan.shortlist_basis[0]
        _, eligible, unknown = plan.shortlist_basis[-3:]
        missing = eligible - comparable
        if zh:
            order = "从高到低" if plan.order == "highest" else "从低到高"
            limit = (
                f"在满足「{_cell(filter_text(plan.conditions, quote=True))}」的卡片中，"
                if plan.conditions
                else ""
            )
            lead = f"针对「{purpose}」，{limit}按 {metric} {order}排列。"
            if unknown:
                lead += f"{unknown} 项缺少筛选值。"
            if missing:
                lead += f"{missing} 项缺少排名值。"
            return lead + "\n\n" + note_sentence(plan)
        order = "highest to lowest" if plan.order == "highest" else "lowest to highest"
        limit = (
            f" where {_cell(filter_text(plan.conditions, chinese=False))}"
            if plan.conditions
            else ""
        )
        lead = f"For “{purpose}”, I ranked the cards{limit} by {metric}, {order}."
        if unknown:
            lead += f" I excluded {unknown} for a missing filter value."
        if missing:
            lead += f" I excluded {missing} for a missing ranking value."
        return lead + "\n\n" + describe_notes(plan, chinese=False)

    if plan.annual_columns:
        old, new = map(_cell, plan.annual_columns)
        if zh:
            direction = "净增" if plan.order == "highest" else "净减"
            return f"按{direction}量取前 {len(rows)} 项。净变化 = {new} − {old}。原表数据行从 1 开始，变化相同按原表顺序排列。"
        direction = "increases" if plan.order == "highest" else "decreases"
        return f"The {len(rows)} largest {direction}. Net change = {new} − {old}. Source rows start at 1 and break ties."
    if plan.reduction:
        from runtime.execution.suckers.research_grouping import method

        key, field = _cell(plan.topics[0]), _cell(plan.rank_column)
        who, score = (_cell(v) for _, v in rows[0].fields[:2])
        if zh:
            direction = "最高" if plan.order == "highest" else "最低"
            text = f"按「{key}」分组，取「{field}」{method(plan)}{direction}的 {len(rows)} 组。"
            text += f"排在首位的是 {who}，{method(plan)}为 {score}。"
            if plan.audit_sections:
                text += f"用「{_cell(plan.audit_sections[0])}」的明细与「{_cell(plan.audit_sections[1])}」逐组核对，全部一致。"
            elif plan.metric_section:
                text += f"明细来自「{_cell(plan.metric_section)}」。"
            text += "原表行号从首条数据算起，同值按首次出现顺序排列。"
            return text + ("均值先排名，再显示至多四位小数。" if plan.reduction == "mean" else "")
        direction = "highest" if plan.order == "highest" else "lowest"
        text = f"Grouped by {key}. Kept the {len(rows)} groups with the {direction} {plan.reduction} of {field}. "
        text += f"First is {who} with {score}. Source row 1 is the first data row. Ties follow source order."
        if plan.audit_sections:
            text += f" Every group from {_cell(plan.audit_sections[0])} matched {_cell(plan.audit_sections[1])}."
        elif plan.metric_section:
            text += f" Source section {_cell(plan.metric_section)}."
        return text + (
            " Means are rounded to four decimal places after ranking."
            if plan.reduction == "mean"
            else ""
        )

    if plan.table_mode == "reading":
        if plan.guide_purpose:
            purpose = _cell(plan.guide_purpose)
            return (
                f"围绕「{purpose}」，我从文档中选了 {len(rows)} 个相关参数，逐项核对了默认值。单位和适用条件见原文。"
                if zh
                else f"For {purpose}, I chose {len(rows)} related parameters from the documentation and checked their defaults. See the supporting text for units and conditions."
            )
        if plan.guide_numbers:
            return (
                f"已核对 {len(rows)} 项公开数值。单位和适用条件见原文依据。"
                if zh
                else f"I checked {len(rows)} published values. See the supporting text for units and conditions."
            )
        if plan.guide_goal:
            objective = _cell(plan.guide_goal)
            if plan.guide_sections:
                return (
                    f"想学「{objective}」，建议按下面 {len(rows)} 步阅读。每一步都选了一节重点，列出的是网页上的小节原名，方便在原文里查找。"
                    if zh
                    else f"Here’s a {len(rows)}-step reading path for {objective}. Each recommended section uses its original heading so you can find it on the linked page."
                )
            return (
                f"想学「{objective}」，建议按下面 {len(rows)} 步阅读。标题和来源已逐页核对，顺序由 Echo 推荐。"
                if zh
                else f"Suggested {len(rows)}-step learning path for {objective}. I checked each page title and source. The reading order is a recommendation."
            )
        if plan.guide_sections == 0:
            return (
                f"已打开目录中的 {len(rows)} 篇文档，核对了每篇的标题和来源。"
                if zh
                else f"Checked the title and source of each of the {len(rows)} linked pages."
            )
        return (
            f"已从目录逐页核对 {len(rows)} 个主题的页面标题和前 {plan.guide_sections} 个小节标题。"
            if zh
            else f"Checked {len(rows)} linked pages and the first {plan.guide_sections} section headings of each."
        )
    if plan.table_mode == "comparison":
        n = plan.per_topic
        same = overlap(rows)
        if zh:
            lead = f"两张榜单各取前 {n} 项，{same} 个名称完全相同。各榜独立排名，同值沿用原顺序。"
            if plan.rank_omitted:
                lead += f"两表共略过 {plan.rank_omitted} 个缺失值。"
        else:
            lead = (
                f"Compared {n} entries per list. Found {same} exact name matches. "
                "Each list is ranked separately. Ties follow source order."
            )
            if plan.rank_omitted:
                lead += f" Omitted {plan.rank_omitted} missing values across both lists."
        if plan.site_entries:
            lead += (
                "已分别从两个指定入口找到数据页。"
                if zh
                else " I found one data table on each site."
            )
        sides: tuple[Inquiry, ...] = ()
        if plan.comparison_basis:
            from runtime.execution.suckers.comparison_evidence import read_choices

            comparison, a, b = read_choices(plan)
            sides = (a, b)
            if zh:
                direction = "从高到低" if plan.order == "highest" else "从低到高"
                lead = f"按「{_cell(comparison.purpose)}」{direction}排序。" + lead
            else:
                direction = "highest first" if plan.order == "highest" else "lowest first"
                lead = (
                    f"I ranked the results for “{_cell(comparison.purpose)}” {direction}. " + lead
                )
        if plan.peer_digest:
            from runtime.execution.suckers.comparison_lookup import summary

            lead += ("" if zh else " ") + summary(rows, chinese=zh)
        from runtime.execution.suckers.research_comparison import separator_notice

        if notice := separator_notice(rows, chinese=zh):
            lead += ("" if zh else " ") + notice
        if plan.profiles:
            lead += (
                f"已用榜单 A 的 {n} 个资料页逐个核对全名，保留名称原文和链接。"
                if zh
                else f" Verified {n} full names using list A's own profile pages. Original labels and links are retained."
            )
        if plan.rank_gap:
            gap, matches = widest_gap(rows)
            if gap is None:
                lead += (
                    "没有同名入选项，无法计算名次差。"
                    if zh
                    else " No shared entries, so the rank gap is undefined."
                )
            else:
                subjects = [
                    f"{_cell(row.fields[0][1])} (A {row.fields[3][1]}, B {row.fields[4][1]})"
                    for row in matches
                ]
                if zh:
                    lead += f"最大名次差为 {gap} 位，对应" + "、".join(subjects) + "。"
                    lead += "这里比较两个榜单的位置，不代表随时间的变化。"
                else:
                    lead += (
                        f" The largest absolute rank gap is {gap} for " + ", ".join(subjects) + "."
                    )
                    lead += " This compares the two lists and says nothing about change over time."
        return lead + "\n\n" + _comparison_legend(rows, plan, zh, sides)

    if zh:
        lead = "" if review else f"已核对 {len(rows)} 条记录。"
        if plan.detail_fields:
            lead += f"已逐一打开 {len(rows)} 个详情页，核对页面标题和{'、'.join(_cell(k) for k in plan.detail_fields)}。"
        if plan.table_mode == "search":
            lead += f"按 {len(plan.topics)} 个搜索词分别排名，每组取前 {plan.per_topic} 行。"
        if plan.table_mode == "catalog":
            lead += (
                f"比较了「{_cell(plan.topics[0])}」栏目第 1 至 {plan.pages} 页的标价。"
                if plan.pages > 1
                else f"比较了「{_cell(plan.topics[0])}」栏目当前页的标价。"
            )
        elif plan.pages > 1 and plan.table_mode and not plan.shortlist:
            lead += f"已合并表格前 {plan.pages} 页的数据。"
        elif plan.pages > 1 and not plan.shortlist:
            lead += f"共查阅 {len(plan.topics)} 个栏目，每栏 {plan.pages} 页。"
        if plan.conditions:
            lead += f"仅保留{_cell(filter_text(plan.conditions, quote=True))}的行。"
        if plan.shortlist:
            lead += (
                f"针对「{_cell(plan.shortlist[0])}」，我选用 {_cell(plan.rank_column)} 作单项参考。"
                + note_sentence(plan)
            )
        if plan.metric_goal:
            if plan.metric_section:
                lead += f"选取「{_cell(plan.metric_section)}」章节。"
            elif plan.audit_sections:
                broad, extra = map(_cell, plan.audit_sections)
                lead += f"采用「{broad}」的完整榜单，已逐项核对「{extra}」中的名称与各年数值。"
            lead += f"用「{_cell(plan.search[2] if plan.search else plan.topics[0])}」列识别对象。"
        if plan.rank_column:
            order = "降序" if plan.order == "highest" else "升序"
            lead += f"按 {_cell(plan.rank_column)} 列{order}排列。"
            if includes_summary_row(plan, rows):
                lead += "按原表行排名，结果中含疑似汇总行。"
        if plan.rank_omitted and not plan.ratio_columns:
            if plan.shortlist:
                lead += f"另有 {plan.rank_omitted} 行缺少数值，未计入比较。"
            else:
                lead += f"另有 {plan.rank_omitted} 行用长横线标记缺失值，未计入数值比较。"
        if rows[0].amount:
            lead += f"入选合计 {_cell(rows[0].unit)} {aggregate(rows)}。"
    else:
        lead = (
            ""
            if review
            else "Verified 1 record."
            if len(rows) == 1
            else f"Verified {len(rows)} records."
        )
        if plan.detail_fields:
            lead += f" Checked the title and {', '.join(_cell(k) for k in plan.detail_fields)} on each linked detail page."
        if plan.table_mode == "search":
            lead += f" Ranked {len(plan.topics)} search queries separately and kept {plan.per_topic} rows per query."
        if plan.table_mode == "catalog":
            lead += (
                f" Compared listed prices in {_cell(plan.topics[0])} across the first {plan.pages} pages."
                if plan.pages > 1
                else f" Compared listed prices on the current page of {_cell(plan.topics[0])}."
            )
        elif plan.pages > 1 and plan.table_mode and not plan.shortlist:
            lead += f" Combined the first {plan.pages} pages of the table."
        elif plan.pages > 1 and not plan.shortlist:
            lead += f" Checked {plan.pages} pages per section across {len(plan.topics)} sections."
        if plan.conditions:
            lead += f" Kept only rows where {_cell(filter_text(plan.conditions, chinese=False))}."
        if plan.shortlist:
            lead += f" For “{_cell(plan.shortlist[0])}”, I used {_cell(plan.rank_column)} as a single proxy."
            if plan.shortlist_notes or plan.shortlist_basis:
                lead += " " + describe_notes(plan, chinese=False)
        if plan.metric_goal:
            if plan.metric_section:
                lead += f' Used the "{_cell(plan.metric_section)}" section.'
            elif plan.audit_sections:
                broad, extra = map(_cell, plan.audit_sections)
                lead += f' Used the full table in "{broad}". The names and annual values in "{extra}" all matched.'
            lead += f" Identified entries by {_cell(plan.search[2] if plan.search else plan.topics[0])}."
        if plan.rank_column:
            order = "descending" if plan.order == "highest" else "ascending"
            lead += f" Sorted by {_cell(plan.rank_column)} in {order} order."
            if includes_summary_row(plan, rows):
                lead += " The ranked rows include a possible total from the original table."
        if plan.rank_omitted and not plan.ratio_columns:
            if plan.shortlist:
                lead += f" I excluded {plan.rank_omitted} rows with missing values."
            else:
                lead += f" Excluded {plan.rank_omitted} rows marked with a dash."
        if rows[0].amount:
            lead += f" Selected total is {_cell(rows[0].unit)} {aggregate(rows)}."
    if plan.lookup_section:
        label = _cell(plan.lookup_section)
        lead += (
            f"已按你的选择核对「{label}」。" if zh else f' Checked the selected section "{label}".'
        )
    return lead


def _file_links(session: Any, details: dict[str, Any]) -> str:
    """Resolve just the verified file set in this turn's granted output directory."""
    from runtime.execution.suckers.windows_report_check import file_digest

    scope = resolve_execution_scope(session)
    root = scope.primary_write
    if root is None or not Path(root).is_absolute():
        raise ResearchStop("report_location_unavailable", "verification_failed")
    folder = Path(root).resolve(strict=True) / details["folder"]
    if (
        folder.resolve(strict=True) != folder
        or folder.is_symlink()
        or not scope.allows_write(folder)
    ):
        raise ResearchStop("report_changed", "verification_failed")
    paths = []
    for name, digest in details["files"].items():
        path = folder / name
        if (
            not scope.allows_read(path)
            or not scope.allows_write(path)
            or path.resolve(strict=True) != path
            or path.is_symlink()
            or file_digest(path) != digest
        ):
            raise ResearchStop("report_changed", "verification_failed")
        paths.append(path)
    return render_deliverables_section(paths)


def _revision_details(snapshot: ReportPreview, revision: PreviewRevision, zh: bool) -> str:
    """Summarize only unambiguous changes. All labels come from the latest preview."""
    positions = revision.previous_positions
    if not positions or len(positions) != len(snapshot.rows):
        return ""

    def label(i: int) -> str:
        name = revision.subject(snapshot.plan, snapshot.rows[i - 1])
        if re.fullmatch(r"[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff -]{0,22}", name):
            return _cell(name)
        return ""

    def current(i: int) -> str:
        rank = f"第 {i} 名" if zh else f"#{i}"
        name = label(i)
        if not name:
            return rank
        return f"{name}（{rank}）" if zh else f"{name} ({rank})"

    def move(i: int, old: int) -> str:
        name = label(i)
        return f"{name} {old} → {i}" if name else f"#{old} → #{i}"

    lines: list[str] = []

    def add(title: str, values: list[str]) -> None:
        if not values:
            return
        count = len(values) - 3
        more = (f" 等 {len(values)} 项" if zh else f" (+{count})") if count > 0 else ""
        lines.append(f"**{title}**　" + " · ".join(values[:3]) + more)

    add("新入选" if zh else "New", [current(i) for i, old in enumerate(positions, 1) if not old])
    add(
        "退出" if zh else "Dropped",
        [
            f"原第 {i} 名" if zh else f"previously #{i}"
            for i in range(1, len(positions) + 1)
            if i not in positions
        ],
    )
    add(
        "名次变化" if zh else "Rank changes",
        [move(i, old) for i, old in enumerate(positions, 1) if old and old != i],
    )
    add("记录更新" if zh else "Updated data", [current(i) for i in revision.modified])
    return "\n\n" + "  \n".join(lines) if lines else ""


def review_before_writing(
    goal: str,
    context: dict[str, Any],
    call: Any,
    output: Any,
    specs: list[Any],
    registry: Any,
) -> str:
    """Render verified host-held data only. Page text never supplies a confirmation."""
    from runtime.execution.suckers.research_skills import render_report_review
    from runtime.safety.approval.cancellation import current_cancellation_token

    name = "browser_office_report"
    original = previous_research_goal(goal, context) or goal
    request = collection_request(goal, context)
    receipt = automation_receipt(output)
    spec = next((s for s in specs if s.name == name), None)
    hold = split_hold(original)[1]
    if (
        not hold
        or not spec
        or not request
        or request[0] != name
        or call.name != name
        or not isinstance(call.input, dict)
        or receipt.get("status") != "needs_user_takeover"
        or receipt.get("reason") != "report_review_pause"
        or not isinstance(receipt.get("resume"), str)
    ):
        return ""
    saved = bool(previous_research_goal(goal, context))
    args = _bound_arguments(spec, saved=saved)
    if (
        not args
        or args["goal"] != collection_body(request[1]) + " " + hold
        or call.input.keys() - _PROGRESS_ARGS != set(args)
        or any(type(call.input[k]) is not type(v) or call.input[k] != v for k, v in args.items())
    ):
        return ""
    zh = bool(re.search(r"[\u4e00-\u9fff]", original))

    def render(snapshot: ReportPreview, revision: PreviewRevision | None) -> str:
        if current_cancellation_token().is_cancelled:
            return ""
        deck = snapshot.delivery
        stages = (deck.apps if deck else ("sheet", "writer")) + (
            ("preview",) if deck and deck.review else ()
        )
        labels = {
            "sheet": "表格" if zh else "Spreadsheet",
            "writer": "文字与 PDF" if zh else "Document and PDF",
            "slides": "演示" if zh else "Presentation",
            "preview": "VS Code 校对" if zh else "VS Code review",
        }
        order = " → ".join(labels[step] for step in stages)
        engine = "WPS" if args["engine"] == "wps" else "Microsoft Office"
        folder = _cell(args["folder"])
        count = len(snapshot.rows)
        title = (
            f"已核对 {count} 条记录，尚未生成文件。"
            if zh
            else "Checked 1 record. No files created yet."
            if count == 1
            else f"Checked {count} records. No files created yet."
        )
        plan = (
            f"确认后用 {engine} 写入新文件夹「{folder}」。"
            if zh
            else f"After confirmation, use {engine} in a new folder “{folder}”."
        )
        prompt = (
            "核对数据和来源后，请在 30 分钟内回复「确认生成文件」。"
            if zh
            else "Review the data and sources. Reply “create the files” in this chat within 30 minutes."
        )
        if revision is not None:
            changed = revision.changed
            if zh:
                change = (
                    f"与上一版相比，有 {changed} 行内容或顺序变化。"
                    if changed
                    else "本次入选的记录和顺序未变。"
                )
                title += (
                    "\n\n已按原任务重新核对，上一版核对码已失效。请以本次预览为准。"
                    if revision.reissued
                    else "\n\n来源表已更新，原确认已失效。" + change
                )
                prompt = "请核对新版，在 30 分钟内点击确认按钮，或回复「确认生成文件 #核对码」。"
            else:
                change = (
                    f"{changed} of the displayed rows changed in content or position."
                    if changed
                    else "The selected rows and their order are unchanged."
                )
                title += (
                    "\n\nChecked the original request again. The previous review ID has expired. Review these results."
                    if revision.reissued
                    else "\n\nThe source changed. Your previous approval has expired. " + change
                )
                prompt = "Review the update, then click the button or reply “create the files #Review ID” within 30 minutes."
            if revision.reissued and revision.compared:
                title += "\n\n" + change
            title += _revision_details(snapshot, revision, zh)
        from runtime.execution.misc.report_review_intent import restart_requested

        if deck and snapshot.plan.shortlist and deck.focus == "leader":
            plan += (
                "演示封面会显示按所选指标排在首位的条目和原表数值。"
                if zh
                else " The presentation will highlight the first item by this measure and its original value."
            )
        if deck and snapshot.plan.card_batch:
            if deck.focus == "coverage":
                n = snapshot.plan.shortlist_basis
                plan += (
                    f"演示封面突出本页可比较的范围（{n[0]} / {n[-3]}）。"
                    if zh
                    else f" The slide cover will show how many cards could be compared ({n[0]} of {n[-3]})."
                )
            else:
                plan += (
                    "演示封面突出入选数量。"
                    if zh
                    else " The slide cover will show the number selected."
                )
        if restart_requested(hold):
            plan += (
                "确认后会在此工作区加密暂存已核验文件，30 分钟内可恢复。服务重启后，请在本对话重发原任务，核对新预览并重新确认。"
                if zh
                else " After confirmation, verified files are cached encrypted in this workspace for 30 minutes. After a restart, resubmit this task in this chat and confirm the new preview."
            )
        # The review title already states the verified total. Keep the exact
        # sources and table. Bind the approval code to this final wording.
        listing = _listing(list(snapshot.rows), snapshot.plan, zh, review=True).lstrip()
        return f"{title}\n\n{listing}\n\n{plan}\n\n{order}\n\n{prompt}"

    try:
        return render_report_review(registry, spec, receipt["resume"], render)
    except (KeyError, ResearchStop, TypeError, ValueError):
        return ""


def heading_guidance(goal: str, call: Any, output: Any) -> dict[str, Any] | None:
    """Display a hint only for this exact question. It never grants a resume."""
    from runtime.execution.misc.heading_hint import checked_hint

    data = automation_receipt(output)
    hint = checked_hint(data)
    if not hint or not isinstance(call.input, dict):
        return None
    args = call.input
    request = collection_request(goal, {})
    if (
        not request
        or call.name != request[0]
        or args.get("url") != public_entry_hint(goal)
        or args.get("resume")
        or args.get("compare_url")
        or not isinstance(args.get("goal"), str)
    ):
        return None
    question = request[1]
    issued = args["goal"]
    if call.name == "browser_office_report":
        question = collection_body(question)
        issued = split_hold(issued)[0]
    if issued != question:
        return None
    lookup = literal_rows(question, pair_only=True)
    return data if lookup and list(lookup.pair) == hint[0] else None


def verified_answer(
    *,
    goal: str,
    context: dict[str, Any],
    name: str,
    args: dict[str, Any],
    output: Any,
    session: Any,
) -> str:
    """Never trust a tool name, model text or progress counts alone."""
    request = collection_request(goal, context)
    if not request or name != request[0] or not has_verified_outcome(name, output):
        return ""
    report = automation_receipt(output)
    details = report["verification"]["details"]
    plan = Inquiry(**report["plan"])
    # A valid receipt for different bounds cannot answer this user's request.
    original = without_destination(request[1]) if name == "browser_office_report" else request[1]
    try:
        body = collection_body(request[1]) if name == "browser_office_report" else request[1]
        from runtime.execution.suckers.research_comparison import matches_call

        reading = reading_list(body)
        if bool(reading) != (plan.table_mode == "reading") or (
            reading
            and (
                not reading_agrees(reading, plan, args.get("url", ""))
                or not reading_agrees(
                    reading, plan, public_entry_hint(previous_research_goal(goal, context) or goal)
                )
            )
        ):
            return ""
        search = search_request(body)
        if bool(search) != (plan.table_mode == "search") or (
            search
            and (
                not search_agrees(search, plan, args.get("url", ""))
                or not search_agrees(
                    search, plan, public_entry_hint(previous_research_goal(goal, context) or goal)
                )
            )
        ):
            return ""
        pair = comparison_request(body) if not search else None
        if isinstance(pair, PairQuestion):
            if name != "browser_research" and not (
                split_hold(args.get("goal", ""))[1] and matches_call(args, report)
            ):
                return ""
            pair = pair.recover(plan.comparison_basis)
            if not pair:
                return ""
        catalog = catalog_request(body)
        detail = detail_request(body)
        metric = (
            pair.metric
            if pair
            else detail.metric
            if detail
            else metric_request(search.task if search else body)
        )
        from runtime.execution.suckers.research_table_choice import selected_pair, selected_request

        section = recent_table_choice(goal, context)
        selected_sides = recent_pair_choices(goal, context)
        paired_selection = isinstance(pair, PairPreference) and bool(section)
        if any(selected_sides) != paired_selection:
            return ""
        if bool(section) != ("confirmed_table_sha256" in details) or (
            section
            and (
                args.get("resume") != "last"
                or not matches_call(args, report)
                or search
                or detail
                or catalog
                or reading
                or (
                    not paired_selection
                    and (
                        pair
                        or section.casefold()
                        != (plan.metric_section or plan.lookup_section).casefold()
                    )
                )
            )
        ):
            return ""
        spoken = direct_question(body) if not pair else None
        if (
            spoken
            and name != "browser_research"
            and not (split_hold(args.get("goal", ""))[1] and matches_call(args, report))
        ):
            return ""
        if isinstance(pair, PairPreference):
            from runtime.execution.suckers.comparison_evidence import read_choices

            if search or detail or catalog or reading:
                return ""
            if paired_selection:
                pair = selected_pair(pair, body, plan, details, args)
                if tuple(s.casefold() for s in selected_sides) != tuple(
                    s.casefold() for s in pair.sections
                ):
                    return ""
            metric = read_choices(plan, pair)[0]
        elif plan.comparison_basis != ():
            return ""
        elif delegates_measure(body) or plan.shortlist != () or spoken:
            from runtime.execution.suckers.research_shortlist import check_shortlist

            shortlist = from_seal(spoken, plan.shortlist) if spoken else shortlist_request(body)
            if not shortlist or search or pair or detail or catalog:
                return ""
            shortlist = selected_request(shortlist, body, plan, details, args)
            metric = check_shortlist(plan, shortlist)
        elif plan.lookup_section:
            if not section or metric:
                return ""
        elif section:
            if not metric:
                return ""
            metric = selected_request(metric, body, plan, details, args)
        if catalog:
            from runtime.execution.suckers.research_catalog import agrees as catalog_agrees

            if not catalog_agrees(catalog, plan):
                return ""
        elif plan.table_mode == "catalog" or tuple(plan.detail_fields) != (
            detail.fields if detail else ()
        ):
            return ""
        from runtime.execution.suckers.research_annual_change import agrees as change_agrees

        if (
            bool(pair) != (plan.table_mode == "comparison")
            or (metric.token if metric else "") != plan.metric_goal
            or (metric.section if metric else "") != plan.metric_section
            or (metric.reduction if metric else "") != plan.reduction
            or (metric and not metric.agrees_with_bounds(plan.conditions, plan.metric_binding))
            or (not metric and plan.metric_binding)
            or (metric and (plan.per_topic != metric.count or plan.order != metric.order))
            or not change_agrees(metric, plan.as_dict())
            or (
                metric
                and not metric.start_year
                and not pair
                and not plan.shortlist  # check_shortlist already checked the exact pairing
                and not metric.compatible_heading(plan.rank_column)
            )
        ):
            return ""
        if not (metric and metric.bounds):
            _, expected = split_table_filter(search.task if search else original)
            if [(n.casefold(), op, v) for n, op, v in expected] != [
                (n.casefold(), op, v) for n, op, v in plan.conditions
            ]:
                return ""
    except ResearchStop:
        return ""
    rows = _records(report, plan)
    if not rows or len(rows) != details["rows"]:
        return ""
    if catalog:
        from runtime.execution.suckers.research_catalog import matches_sources

        try:
            if not matches_sources(args.get("url", ""), rows) or not matches_sources(
                public_entry_hint(previous_research_goal(goal, context) or goal), rows
            ):
                return ""
        except (ResearchStop, ValueError, TypeError):
            return ""
    if selected := reading_reply(goal):
        if not reading or args.get("resume") != "last":
            return ""
        confirmed = confirmed_reading_topic(report)
        if confirmed is None:
            return ""
        idx = confirmed - 1
        if (
            not 0 <= idx < len(rows)
            or not rows[idx].fields
            or rows[idx].fields[0][1].casefold() != selection_title(selected).casefold()
            or confirmed_selection_key(report) != selection_key(selected)
        ):
            return ""
    if pair:
        entries = comparison_entries(previous_research_goal(goal, context) or goal)
        if not entries or (args.get("url"), args.get("compare_url")) != entries:
            return ""
        try:
            if not agrees(pair, plan, rows, *entries):
                return ""
        except ResearchStop:
            return ""
    language = bool(re.search(r"[\u4e00-\u9fff]", request[1]))
    if name == "browser_research":
        return _listing(rows, plan, language)

    if (
        args.get("folder") != details["folder"]
        or bool(split_hold(previous_research_goal(goal, context) or goal)[1])
        != ("confirmed_preview_sha256" in details)
        or args.get("slides", False) is not ("delivery" in details)
        or args.get("review", False) is not ("editor_review" in details)
        or requests_review(request[1]) != ("editor_review" in details)
        or "sandbox_dir" in args
    ):
        raise ResearchStop("report_location_unavailable", "verification_failed")
    try:
        links = _file_links(session, details)
    except (OSError, ValueError, RuntimeError) as exc:
        raise ResearchStop("report_changed", "verification_failed") from exc
    formats = "XLSX、DOCX、PDF" if language else "XLSX, DOCX, PDF"
    if "delivery" in details:
        formats += " 和 PPTX" if language else " and PPTX"
    lead = _summary(rows, plan, language)
    if pair:
        lead += "\n\n"
    lead += f"已生成并核验 {formats}。" if language else f" Verified the {formats} files."
    if "editor_review" in details:
        lead += (
            f"已用 VS Code 预览 Markdown 清单，逐格核对了 {len(rows)} 行数据。"
            if language
            else f" Verified all cells in the {len(rows)}-row Markdown checklist in VS Code preview."
        )
    if not pair:
        source = rows[0].source
        lead += " " + _source(source, urlsplit(source).hostname or "Source")
    return lead + "\n\n" + links
