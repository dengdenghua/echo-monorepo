"""Bounded, source-grounded results shared by the navigator and the Office writer."""

from __future__ import annotations

import hashlib
import json
import re
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from runtime.execution.misc import measurement_limits
from runtime.execution.misc.heading_hint import HeadingHint
from runtime.execution.misc.metric_bounds import binding
from runtime.execution.misc.metric_intent import section_choices, section_name

from . import research_predicates as predicates
from .research_progress import notify_progress
from .research_rows import bound_rows, literal_rows

if TYPE_CHECKING:
    from .browser_research_directory import DirectoryHop


class ResearchStop(Exception):
    """Stable codes only. Do not put URLs, data or provider errors in messages."""

    def __init__(self, code: str, status: str = "unverified", *, matching_tables: int = 0):
        super().__init__(code)
        self.code = code
        self.status = status
        self.matching_tables = (
            matching_tables
            if code == "ambiguous_table_target"
            and type(matching_tables) is int
            and 2 <= matching_tables <= 32
            else 0
        )


def line(text: str, limit: int) -> str:
    """Normalize visible whitespace and remove controls from untrusted page text."""
    cleaned = re.sub(
        r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]", "", text
    )
    return " ".join(cleaned.split())[:limit]


def metadata_headers(keys: tuple[str, ...], *labels: str) -> tuple[str, ...]:
    """Keep every published field verbatim. Disambiguate added report columns only."""
    alternatives = {
        "编号": ("序号", "行号"),
        "序号": ("行号", "行标"),
        "栏目": ("分组", "所属栏目"),
        "来源": ("出处", "来源网址"),
        "搜索词": ("查询词",),
        "主题": ("查询主题",),
        "步骤": ("阅读步骤",),
    }
    used = set(keys)
    result = []
    for label in labels:
        choices = (label, *alternatives.get(label, ()))
        name = next((s for s in choices if s not in used), "")
        if not name:
            # Keep the synthetic reference column short even on a dense page.
            name = next(f"R{i}" for i in range(1, len(used) + 2) if f"R{i}" not in used)
        result.append(name)
        used.add(name)
    return tuple(result)


def fingerprint(value: Any) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


_QUOTED = re.compile(r'["“「《]([^"”」》\n]{1,80})["”」》]')
_NUMERAL = r"(?:[0-9]{1,4}|[一二两三四五六七八九十]{1,3})"
_TOPIC_WORD = r"(?:个\s*(?:栏目|分类|类目|标签|类别)|(?:categories|sections|topics|tags)\b)"
_TOPIC_COUNT = re.compile(rf"(?<![\d.])({_NUMERAL})\s*{_TOPIC_WORD}", re.I)
_COUNTS = re.compile(
    rf"(?:各取|各选|各|每类|每组|前|first\s+|top\s+|lowest\s+|highest\s+|cheapest\s+|priciest\s+)\s*({_NUMERAL})(?![0-9一二两三四五六七八九十]|\s*(?:页|pages?\b|{_TOPIC_WORD}))"
    rf"|(?<![0-9.第])({_NUMERAL})(?=\s*(?:cheapest|most expensive|lowest|highest|条|件|本|行|项|个(?!栏目|分类|类目|标签|类别|数据表|表格)|种))",
    re.I,
)
_LOWEST = re.compile(r"最便宜|最低价|价格最低|从低到高|cheapest|lowest|least expensive", re.I)
_HIGHEST = re.compile(r"最贵|最高价|价格最高|从高到低|most expensive|highest|priciest", re.I)
_TABLE = re.compile(
    r"\btables?\b|表格内|表格中|数据表|表中|(?:首|第一)[个张]表|前\s*" + _NUMERAL + "行", re.I
)
_HERE = re.compile(r"本页|此页|这个页面|这张网页|\bthis page\b", re.I)
_SITE_TABLE = re.compile(
    r"^\s*(?:(?:请\s*)?(?:在|从)(?:站内|本站|该网站|这个网站|该站)上?\s*(?:查找|找到|找出|寻找|找)"
    r"|(?:on|within)\s+this\s+(?:web)?site\s*,?\s*(?:find|locate)\b"
    r"|search\s+this\s+(?:web)?site\s+for\b)",
    re.I,
)
_FIRST_TABLE = re.compile(r"(?:首|第一)[个张](?:数据)?表|\bfirst (?:data )?table\b", re.I)
_KEEP_FIELDS = re.compile(r"保留(?:全部|所有|各|每一)列|\b(?:all|every) columns?\b", re.I)
_DESCENDING = re.compile(r"从大到小|降序|最高|最大|\b(?:largest|descending|greatest)\b", re.I)
_ASCENDING = re.compile(r"从小到大|升序|最低|最小|\b(?:smallest|ascending|least)\b", re.I)
_ROW_COUNT = re.compile(rf"(?<![0-9.])({_NUMERAL})\s*(?:rows?\b|行)", re.I)
# An otherwise identical public page can mark a row for the visitor's
# display size. The reader and the independent grader must see the same
# desktop layout. Both still inspect and compare every visible character.
RESEARCH_WIDTH = 1360
RESEARCH_HEIGHT = 900
MAX_RANK_ROWS = 300
# A single read-only comparison with no joins, pagination, predicates or aggregates.
MAX_SHORTLIST_ROWS = 1024
# Keep the ordinary table and model-count limits unchanged. Only a verified
# one-model-per-column comparison can expose more fields after transposition.
# Each limit includes the identity field. Office adds id, topic and source.
MAX_TABLE_COLUMNS = 23
MAX_MODEL_FIELDS = 40
_PRICE = re.compile(r"价格|单价|售价|金额|\bprices?\b", re.I)
_TARGET_COLUMNS = re.compile(
    r"(?:包含|含有?|带有?|设有)\s*(?:名为\s*)?$|"
    r"\b(?:with|has|having|containing)\s+(?:(?:a|an|the)\s+)?(?:column\s+(?:(?:named|called|headed)\s+)?)?$",
    re.I,
)
_TARGET_CAPTION = re.compile(
    r"(?:表题|标题|表名|题注)(?:为|是|叫作?)\s*$|\b(?:captioned|titled|with (?:the )?caption)\s+$",
    re.I,
)
_PANEL = re.compile(r"选项卡|页签|\btabs?\b", re.I)
_OPEN_TAB = re.compile(
    r"(?:切换到|打开|进入|查看|选中|点击|选择)\s*(?:名为\s*)?$|"
    r"\b(?:switch to|open|select|choose|click|view)\s+(?:the\s+)?$",
    re.I,
)
_PAGE_RANGE = re.compile(
    rf"(?:前\s*({_NUMERAL})\s*页|first\s+(\d+)\s+(?:(?:listing|catalog)\s+)?pages?\b)", re.I
)


def _integer(value: str) -> int:
    if value.isascii():
        return int(value)
    numbers = "零一二三四五六七八九十"
    value = value.replace("两", "二")
    if len(value) == 1:
        return numbers.index(value)
    if "十" in value:
        tens, _, ones = value.partition("十")
        if len(tens) < 2 and len(ones) < 2:
            return numbers.index(tens or "一") * 10 + numbers.index(ones or "零")
    raise ResearchStop("ambiguous_count", "needs_user_takeover")


def _topic_count(task: str) -> int | None:
    counts = {_integer(v) for v in _TOPIC_COUNT.findall(task)}
    if len(counts) > 1:
        raise ResearchStop("ambiguous_topic_count", "needs_user_takeover")
    if counts and not 1 <= next(iter(counts)) <= 6:
        raise ResearchStop("collection_limit", "needs_user_takeover")
    return next(iter(counts), None)


_FILTER_HINT = re.compile(
    r"筛选|过滤|只保留|仅保留|只取|等于|大于|小于|高于|低于|至少|至多|超过|不低于|不高于|"
    r"介于|排除|去重|跳过|[<>=≠≤≥]|\b(?:where|equals|filter(?:ed)?|except|excluding|distinct|"
    r"above|below|between|skip|at (?:least|most)|(?:greater|less|more|smaller|larger|fewer) than|"
    r"exactly|duplicates?|unique|is (?:equal|under|over))\b|(?:\bis\b|为|不足|不满)\s*(?:[+-]?[0-9$£€￥¥]|\x01)",
    re.I,
)


def _table_location(task: str) -> re.Match[str] | None:
    """An explicit range can also locate a table, e.g. 'first table across the first 3 pages'."""
    if here := _HERE.search(task) or _SITE_TABLE.match(task):
        return here
    return _PAGE_RANGE.search(task) if _FIRST_TABLE.search(task) else None


def split_table_filter(goal: str) -> tuple[str, predicates.Conditions]:
    """Bind a single literal, conjunctive clause before table or sort selection."""
    task = _QUOTED.sub(lambda m: " " * len(m[0]), goal)
    if not _TABLE.search(task):
        return goal, ()
    try:
        masked = _KEEP_FIELDS.sub(lambda m: " " * len(m[0]), task)
        remainder, rules = predicates.extract(goal, masked)
    except ValueError as exc:
        raise ResearchStop("unsupported_table_request", "needs_user_takeover") from exc
    left = _QUOTED.sub(" ", remainder)

    # Keep a marker for each quoted token. Erasing both sides of a second
    # abbreviated condition (e.g. '... , "Code" is "A"') would lose the test.
    def marker(match: re.Match[str]) -> str:
        before = remainder[: match.start()]
        return " " if _TARGET_CAPTION.search(before) or _TARGET_COLUMNS.search(before) else "\x01"

    if _FILTER_HINT.search(_KEEP_FIELDS.sub(" ", _QUOTED.sub(marker, remainder))):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    if not rules:
        return goal, ()
    if not (_table_location(left) and _KEEP_FIELDS.search(left)) or re.search(
        r"不(?:要|可|得|用|许|是)|禁止|无需|忽略|不区分|或者|先取|(?:只|仅)(?:看|比较)前|"
        r"\b(?:not|never|avoid|without|don't|or|ignore|within|case.insensitive)\b",
        left,
        re.I,
    ):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    return remainder, rules


def table_target(goal: str) -> tuple[str, str] | None:
    """Recognize an explicitly named table on this page, distinct from menu links."""
    if row_request := bound_rows(goal):
        return ("column", row_request.heading)
    goal, _ = split_table_filter(goal)
    task = _QUOTED.sub(" ", goal)
    if not (_HERE.search(task) or _SITE_TABLE.match(task)) or not _TABLE.search(task):
        return None
    targets: list[tuple[str, str]] = []
    for match in _QUOTED.finditer(goal):
        before, after = goal[: match.start()], goal[match.end() :]
        if _OPEN_TAB.search(before) and re.match(r"\s*(?:选项卡|页签|tab\b)", after, re.I):
            targets.append(("tab", match[1]))
        elif _TARGET_CAPTION.search(before):
            targets.append(("caption", match[1]))
        elif _TARGET_COLUMNS.search(before) and (
            re.match(r"\s*(?:这?一?列|column\b)", after, re.I)
            or re.search(r"\bcolumn\s+(?:(?:named|called|headed)\s+)?$", before, re.I)
        ):
            targets.append(("column", match[1]))
    if _PANEL.search(task) and (
        len(_PANEL.findall(task)) != 1
        or not targets
        or targets[0][0] != "tab"
        or re.search(
            r"不要|禁止|跳过|无需|不(?:要|用|可|准|许|想|能|得)|\b(?:not|never|avoid|don't|without)\b",
            task,
            re.I,
        )
    ):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    if not targets:
        return None
    if (
        len(targets) != 1
        or _FIRST_TABLE.search(task)
        or not _KEEP_FIELDS.search(task)
        or targets[0][1] != line(targets[0][1], 80)
        or re.search(
            r"筛选|过滤|排除|去重|仅取|大于|小于|高于|低于|介于|超过|不少于|不超过|至少|至多|跳过|倒数|"
            r"缺失|空白|[<>=]|\b(?:where|above|below|between|filter|excluding|distinct|missing|"
            r"blank|skip|last|(?:less|greater|more)\s+than|at (?:least|most))\b",
            task,
            re.I,
        )
    ):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    return targets[0]


_LINKED_PAGE = re.compile(
    r"^(?:(?:请\s*)?(?:从(?:目录|入口|首页|网站)?\s*)?(?:找到|进入|打开)(?:名为)?"
    r"|(?:find|open|go to)\s+(?:the\s+)?)\s*"
    + _QUOTED.pattern
    + r"\s*(?:的?页面|页|page\b)\s*[,，。.;；]\s*(.+)$",
    re.I | re.S,
)


def without_column_name(goal: str, *, report: bool = False) -> str:
    """Keep extra instructions visible when scanning for additional deliverables.

    A single parsed header such as "Country Code" is data. Never use this
    projection to authorize a visit, construct tool args, or grade results.
    """
    spans = list(_QUOTED.finditer(goal))
    if len(spans) == 2 and literal_rows(goal, pair_only=True):
        # Only an exact, standalone read can contain these two labels.
        # In a report continue to expose everything except a terminal Code.
        goal = goal.replace("同时", "  ", 1) if "同时" in goal[: spans[0].start()] else goal
        if report:
            for span in reversed(spans):
                if re.fullmatch(r"(?:[A-Za-z0-9]+[ _-]){0,4}code", span[1], re.I):
                    goal = goal[: span.end(1) - 4] + goal[span.end(1) :]
            return goal
        return _QUOTED.sub(" ", goal)
    if len(spans) != 1:
        return goal
    name = spans[0]
    if table_target(goal) != ("column", name[1]):
        return goal
    if report:
        if not re.fullmatch(r"(?:[A-Za-z0-9]+[ _-]){0,4}code", name[1], re.I):
            return goal
        return goal[: name.start(1)] + name[1][:-4] + goal[name.end(1) :]
    return goal[: name.start()] + " " + goal[name.end() :]


def site_table_request(goal: str) -> tuple[str, str] | None:
    """Authorize discovery by a visible heading, without assuming a target page."""
    task = _QUOTED.sub(" ", goal)
    if row_request := bound_rows(goal):
        return ("column", row_request.heading) if row_request.site else None
    if not _SITE_TABLE.match(task) or not _TABLE.search(task):
        return None
    target = table_target(goal)
    if (
        not target
        or target[0] not in ("column", "caption")
        or page_count(goal) != 1
        or _HERE.search(task)
        or len(re.findall(r"数据表|表格|\btables?\b", task, re.I)) > 1
        or re.search(
            r"打开|进入|切换|跳转|返回|全部页面|所有页面|不要|排除|不含|忽略|全站|"
            r"\b(?:all pages|every page|visit|open|go to|switch|not|avoid|without|ignore)\b",
            task,
            re.I,
        )
    ):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    required = requirements(goal)
    if not {"topics", "order", "kind", "per_topic"} <= required.keys():
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    return target


def quoted_sort_heading(clean: str, target: tuple[str, str] | None) -> str:
    """The user's literal sort field after removing filters and the table locator."""
    names = _QUOTED.findall(clean)
    if target:
        if target[1] not in names:
            return ""
        names.remove(target[1])
    return names[0] if len(names) == 1 else ""


def site_columns(goal: str, target: tuple[str, str]) -> tuple[str, ...]:
    """Only explicit heading names can guide discovery or resolve a tie, never cell values."""
    if row_request := bound_rows(goal):
        if target != ("column", row_request.heading):
            raise ResearchStop("unsupported_table_request", "needs_user_takeover")
        return row_request.pair or (row_request.heading,)
    if target[0] != "column":
        return ()
    rest, rules = split_table_filter(goal)
    if target[1] not in _QUOTED.findall(rest):
        return ()
    hints = [target[1]]
    hints.extend(predicates.columns(rules))
    if requirements(goal).get("kind") == "number" and (column := quoted_sort_heading(rest, target)):
        hints.append(column)
    return tuple(dict.fromkeys(hints))


def linked_table_request(goal: str) -> tuple[str, str] | None:
    """Split an explicit directory destination from its first-table query."""
    match = _LINKED_PAGE.fullmatch(goal.strip())
    if not match:
        return None
    target, body = match.groups()
    plain = _QUOTED.sub(" ", body)
    if not (_TABLE.search(plain) or "表格" in plain):
        return None
    if (
        not target.isprintable()
        or line(target, 80) != target
        or len(_FIRST_TABLE.findall(plain)) != 1
        or not _KEEP_FIELDS.search(plain)
        or re.search(
            r"打开|进入|找到|切换|返回|跳转|当前页|入口页|首页|\b(?:visit|open|go to|switch|home page)\b",
            plain,
            re.I,
        )
    ):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    # Use the existing first-table grammar, without mistaking a quoted
    # page title for a field, a filter value or a second topic.
    if not _table_location(plain):
        body = ("本页 " if re.search(r"[\u4e00-\u9fff]", plain) else "This page. ") + body
    required = requirements(body)
    if (
        not {"topics", "kind", "order", "per_topic"} <= required.keys()
        or table_target(body)
        or required["kind"] not in ("number", "text")
        or (required["kind"] == "text" and _QUOTED.search(split_table_filter(body)[0]))
        or (page_count(body) > 1 and required["kind"] != "number")
    ):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    return target, body


def requirements(goal: str) -> dict[str, Any]:
    """Keep literal constraints separate from inferences. They are not model suggestions."""
    if row_request := bound_rows(goal):
        return dict(
            topics=[row_request.heading], order="first", kind="text", per_topic=row_request.count
        )
    clean, conditions = split_table_filter(goal)
    result = _unfiltered_requirements(clean)
    if conditions and (
        not (_FIRST_TABLE.search(_QUOTED.sub(" ", clean)) or table_target(clean))
        or "per_topic" not in result
        or "topics" not in result
        or result.get("kind") not in ("text", "number")
        or (result["kind"] == "text" and _QUOTED.search(clean) and not table_target(clean))
    ):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    return result


def _unfiltered_requirements(goal: str) -> dict[str, Any]:
    result: dict[str, Any] = {}
    task = _QUOTED.sub(" ", goal)
    target = table_target(goal)
    if (target or _FIRST_TABLE.search(task)) and (here := _table_location(task)):
        if page_count(task) > 1 and re.search(
            r"每一?页|各页|逐页|分别|分页排序|各取|\b(?:per page|each page|separately|page by page)\b",
            task,
            re.I,
        ):
            raise ResearchStop("unsupported_table_request", "needs_user_takeover")
        low = bool(_LOWEST.search(task) or _ASCENDING.search(task))
        high = bool(_HIGHEST.search(task) or _DESCENDING.search(task))
        if low and high:
            raise ResearchStop("ambiguous_order", "needs_user_takeover")
        if low or high:
            counts = {_integer(v) for v in _ROW_COUNT.findall(task)}
            counts.update(_integer(a or b) for a, b in _COUNTS.findall(task))
            if (
                len(counts) != 1
                or not _KEEP_FIELDS.search(task)
                or re.search(
                    rf"先取|(?:仅|只)(?:取|看|比较|排序)前|前\s*{_NUMERAL}\s*行[^。]{{0,10}}(?:再|后|中|排序|排列)"
                    r"|筛选|大于|小于|高于|低于|介于|超过|排除|去重|缺失|空白|[<>=]"
                    r"|\b(?:where|above|below|between|filter|excluding|unique|distinct|missing|blank"
                    r"|first\s+\d+\s+rows?|(?:less|greater|more)\s+than|at (?:least|most))\b",
                    task,
                    re.I,
                )
            ):
                raise ResearchStop("unsupported_table_request", "needs_user_takeover")
            count = counts.pop()
            if not 1 <= count <= 10:
                raise ResearchStop("collection_limit", "needs_user_takeover")
            return dict(
                topics=[target[1] if target else here[0]],
                per_topic=count,
                kind="number",
                order="lowest" if low else "highest",
            )
    if target:
        if len(_QUOTED.findall(goal)) != 1:
            raise ResearchStop("unsupported_table_request", "needs_user_takeover")
        result.update(topics=[target[1]], order="first", kind="text")
    elif quoted := _QUOTED.findall(goal):
        result["topics"] = list(dict.fromkeys(quoted))
    if "topics" not in result and _FIRST_TABLE.search(task) and (here := _table_location(task)):
        # The task names a literal location, not a page title or a site menu.
        result.update(topics=[here[0]], order="first", kind="text")
    explicit_size = _topic_count(task)
    if explicit_size and "topics" in result and len(result["topics"]) != explicit_size:
        raise ResearchStop("ambiguous_topic_count", "needs_user_takeover")
    counts = {_integer(a or b) for a, b in _COUNTS.findall(_TOPIC_COUNT.sub(" ", task))}
    if len(counts) > 1:
        raise ResearchStop("different_counts_not_supported", "needs_user_takeover")
    if counts:
        result["per_topic"] = counts.pop()
    elif target:
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    size = explicit_size or len(result.get("topics", ())) or 1
    count = result.get("per_topic", 1)
    if size > 6 or not 1 <= count <= 10 or size * count > 30:
        raise ResearchStop("collection_limit", "needs_user_takeover")
    if _LOWEST.search(task) and _HIGHEST.search(task):
        raise ResearchStop("ambiguous_order", "needs_user_takeover")
    if _LOWEST.search(task):
        result["order"] = "lowest"
    if _HIGHEST.search(task):
        result["order"] = "highest"
    if (_PRICE.search(task) or "order" in result) and result.get("order") != "first":
        result["kind"] = "price"
    if _TABLE.search(task):
        result.setdefault("kind", "text")
    return result


def page_count(goal: str) -> int:
    """Only follow a bounded page range explicitly present in the user's request."""
    task = _QUOTED.sub(" ", goal)
    counts = {_integer(a or b) for a, b in _PAGE_RANGE.findall(task)}
    unbounded = re.search(
        r"所有页|全部页|最后一页|全站|所有商品|全目录|翻到末页|遍历所有|第\s*[一二三四五六七八九十0-9]+\s*页"
        r"|(?<![a-z])(?:all pages|every page|entire (?:site|catalog|catalogue)|page\s+\d+)(?![a-z])",
        _PAGE_RANGE.sub(" ", task),
        re.I,
    )
    if unbounded or len(counts) > 1 or any(n not in (1, 2, 3) for n in counts):
        raise ResearchStop("unsupported_page_range", "needs_user_takeover")
    return counts.pop() if counts else 1


def _binding_column(goal: str, columns: tuple[str, ...]) -> str:
    """Bind a numeric operation to one literal, visible, unambiguous header."""
    names = _QUOTED.findall(goal)
    target = table_target(goal)
    if target:
        names.remove(target[1])
        # The table locator is not necessarily the sort field. Search the
        # rest of the request, including an unquoted "by Price" / "按价格".
        goal = _QUOTED.sub(" ", goal)
    matches = [
        h
        for h in columns
        if (len(names) == 1 and h.casefold() == names[0].casefold())
        or (not names and re.search(r"(?<![0-9a-z])" + re.escape(h) + r"(?![0-9a-z])", goal, re.I))
    ]
    if (
        not matches
        and not names
        and target
        and target[0] == "column"
        and not re.search(r"(?:按|根据|以|依照|\b(?:by|of|using|on the basis of)\b)", goal, re.I)
    ):
        # "Find the table containing 'Price' and take the 2 highest rows."
        matches = [h for h in columns if h.lower() == target[1].lower()]
    if len(matches) != 1 or not matches[0] or len(matches[0]) > 100:
        raise ResearchStop("ambiguous_numeric_column", "needs_user_takeover")
    return matches[0]


@dataclass(frozen=True)
class Inquiry:
    topics: tuple[str, ...]
    per_topic: int
    kind: str
    order: str
    table_only: bool = False
    pages: int = 1
    table_mode: str = ""
    rank_column: str = ""
    rank_omitted: int = 0
    filter_column: str = ""
    filter_value: str = ""

    filters: predicates.Conditions = ()
    metric_goal: str = ""
    metric_section: str = ""
    rank_gap: bool = False
    reduction: str = ""
    audit_sections: tuple[str, ...] = ()
    profiles: bool = False
    # Search receipts bind the entry, GET key and optional entity heading.
    search: tuple[str, ...] = ()
    guide_entry: str = ""
    guide_sections: int = 0
    annual_columns: tuple[str, ...] = ()
    detail_fields: tuple[str, ...] = ()
    guide_goal: str = ""
    guide_numbers: bool = False
    guide_purpose: str = ""
    metric_binding: str = ""
    shortlist: tuple[str, ...] = ()
    shortlist_notes: tuple[str, ...] = ()
    shortlist_basis: tuple[int, ...] = ()
    # Original labels may differ from the observed, translated headings in filters.
    shortlist_bounds: predicates.Conditions = ()
    # Complete single-page decisions for a delegated, two-source task.
    comparison_basis: tuple[dict[str, Any], ...] = ()
    peer_digest: str = ""
    site_entries: tuple[str, ...] = ()
    # Ordered raw operands, only when the goal specifies an equal basis.
    ratio_columns: tuple[str, ...] = ()
    # Ordered source of every requested page. Winners may come from
    # just one later page and do not prove which earlier pages were read.
    shortlist_sources: tuple[str, ...] = ()
    # Independent of sort/filter fields. A single lookup can require both
    # of these literal headings on one and the same table.
    required_columns: tuple[str, ...] = ()
    across_sections: bool = False
    lookup_section: str = ""
    lookup_catalogue: str = ""

    @property
    def model_columns(self) -> bool:
        return bool(
            self.shortlist
            and self.table_mode == "column"
            and isinstance(self.shortlist_notes, (tuple, list))
            and "model_columns" in self.shortlist_notes
        )

    @property
    def card_batch(self) -> bool:
        """The method must stay bound to the original scope through replay."""
        return len(self.shortlist) == 5 and self.shortlist[3] in ("cards", "page_cards")

    @property
    def conditions(self) -> predicates.Conditions:
        try:
            rules = predicates.checked(self.filters)
            if self.filter_column != "" or self.filter_value != "":
                if rules:
                    raise ValueError("duplicate_filter_representation")
                return predicates.checked(((self.filter_column, "=", self.filter_value),))
            return rules
        except ValueError as exc:
            raise ResearchStop("invalid_filter", "verification_failed") from exc

    @property
    def filter_columns(self) -> tuple[str, ...]:
        return predicates.columns(self.conditions)

    @property
    def filter_label(self) -> str:
        return predicates.display(self.conditions)

    @property
    def full_scan(self) -> bool:
        return bool(self.rank_column or self.conditions)

    def as_dict(self) -> dict[str, Any]:
        """Keep the previous receipt format for tasks with no filter."""
        data = asdict(self)
        if self.required_columns in ((), []):
            data.pop("required_columns")
        if self.across_sections is False:
            data.pop("across_sections")
        if self.lookup_section == "" and self.lookup_catalogue == "":
            data.pop("lookup_section")
            data.pop("lookup_catalogue")
        if self.ratio_columns == ():
            data.pop("ratio_columns")
        if self.site_entries == ():
            data.pop("site_entries")
        if self.peer_digest == "":
            data.pop("peer_digest")
        if self.comparison_basis == ():
            data.pop("comparison_basis")
        if self.shortlist == ():
            data.pop("shortlist")
        if self.shortlist_notes == ():
            data.pop("shortlist_notes")
        if self.shortlist_basis == ():
            data.pop("shortlist_basis")
        if self.shortlist_bounds == ():
            data.pop("shortlist_bounds")
        if self.shortlist_sources == ():
            data.pop("shortlist_sources")
        if not self.metric_binding:
            data.pop("metric_binding")
        if not self.metric_goal:
            data.pop("metric_goal")
        if not self.metric_section:
            data.pop("metric_section")
        if self.rank_gap is False:
            data.pop("rank_gap")
        if self.reduction == "":
            data.pop("reduction")
        if self.detail_fields == ():
            data.pop("detail_fields")
        if self.annual_columns in ((), []):
            data.pop("annual_columns")
        if self.audit_sections == ():
            data.pop("audit_sections")
        if self.profiles is False:
            data.pop("profiles")
        if self.search == ():
            data.pop("search")
        if self.guide_purpose == "":
            data.pop("guide_purpose")
        if self.guide_numbers is False:
            data.pop("guide_numbers")
        if self.guide_goal == "":
            data.pop("guide_goal")
        if self.guide_entry == "" and self.guide_sections == 0:
            data.pop("guide_entry")
            data.pop("guide_sections")
        if not self.filters:
            data.pop("filters")
        if not self.filter_column and not self.filter_value:
            data.pop("filter_column")
            data.pop("filter_value")
        return data

    @property
    def entry_table(self) -> bool:
        return self.table_mode in ("entry", "column", "caption", "tab")

    @property
    def target(self) -> tuple[str, str] | None:
        if self.table_mode in ("column", "caption", "tab"):
            return self.table_mode, self.topics[0]
        return None

    @classmethod
    def from_plan(cls, data: Any, goal: str, *, columns: tuple[str, ...] = ()) -> Inquiry:
        fixed = requirements(goal)
        goal, rules = split_table_filter(goal)
        ranking = fixed.get("kind") == "number"
        keys = {"topics", "per_topic", "kind", "order"}
        bound: dict[str, str] = {}
        for requested in predicates.columns(rules):
            choices = [h for h in columns if h.casefold() == requested.casefold()]
            if len(choices) != 1 or line(choices[0], 80) != choices[0]:
                raise ResearchStop("ambiguous_filter_column", "needs_user_takeover")
            bound[requested] = choices[0]
        if bound:
            keys.add("filter_column" if len(bound) == 1 else "filter_columns")
        if ranking:
            keys.add("rank_column")
        if not isinstance(data, dict) or set(data) != keys:
            raise ValueError("plan_shape")
        if bound:
            # A stylesheet can capitalize all headings. The binding above
            # requires one unique live heading. Keep its exact visible spelling
            # in the receipt regardless of which case the planner copied.
            selected = [data["filter_column"]] if len(bound) == 1 else data["filter_columns"]
            if (
                not isinstance(selected, list)
                or not all(isinstance(v, str) for v in selected)
                or [v.casefold() for v in selected] != [v.casefold() for v in bound.values()]
            ):
                raise ValueError("copy_the_exact_filter_column")
        filters = tuple((bound[name], op, value) for name, op, value in rules)
        filter_column = filter_value = ""
        if len(filters) == 1 and filters[0][1] == "=":
            filter_column, _, filter_value = filters[0]
            filters = ()
        column = _binding_column(goal, columns) if ranking else ""
        if ranking and (
            not isinstance(data["rank_column"], str)
            or data["rank_column"].casefold() != column.casefold()
        ):
            raise ValueError("copy_the_single_requested_visible_column")
        topics = data["topics"]
        count = data["per_topic"]
        if (
            not isinstance(topics, list)
            or not 1 <= len(topics) <= 6
            or type(count) is not int
            or not 1 <= count <= 10
            or count * len(topics) > 30
            or data["kind"] not in (("number",) if ranking else ("price", "text"))
            or data["order"] not in ("first", "lowest", "highest")
            or (data["kind"] == "text" and data["order"] != "first")
        ):
            raise ValueError("invalid_collection_plan")
        if not all(
            isinstance(t, str)
            and 0 < len(t) <= 80
            and t == line(t, 80)
            and t.casefold() in goal.casefold()
            for t in topics
        ):
            raise ValueError("copy_topic_names_from_goal")
        unique = {t.casefold() for t in topics}
        if len(unique) != len(topics):
            raise ValueError("duplicate_topic")
        if (needed := _topic_count(_QUOTED.sub(" ", goal))) and len(topics) != needed:
            raise ValueError(f"include_all_{needed}_requested_topics")
        if "topics" in fixed and fixed["topics"] != topics:
            raise ValueError("include_every_quoted_topic")
        if "per_topic" in fixed and fixed["per_topic"] != count:
            raise ValueError(f"per_topic_must_be_{fixed['per_topic']}")
        if any(data[k] != v for k, v in fixed.items()):
            raise ValueError("honor_required_kind_and_order")
        mode = ""
        task = _QUOTED.sub(" ", goal)
        pages = page_count(goal)
        if target := table_target(goal):
            mode = target[0]
        elif ranking or (
            not _QUOTED.search(goal) and _table_location(task) and _FIRST_TABLE.search(task)
        ):
            mode = "entry"
        elif _KEEP_FIELDS.search(task) and _TABLE.search(task):
            mode = "first" if _FIRST_TABLE.search(task) else "unique"
        if mode and (
            (pages != 1 and not (mode == "entry" and ranking))
            or len(topics) != 1
            or (not ranking and (data["order"] != "first" or data["kind"] != "text"))
        ):
            raise ResearchStop("unsupported_table_request", "needs_user_takeover")
        lookup = bound_rows(goal)
        if lookup and any(
            sum(visible.lower() == name.lower() for visible in columns) != 1
            for name in (lookup.pair or (lookup.heading,))
        ):
            raise ResearchStop("ambiguous_table_target", "needs_user_takeover")
        return cls(
            tuple(topics),
            count,
            data["kind"],
            data["order"],
            bool(lookup or _TABLE.search(goal)),
            pages,
            mode,
            column,
            filter_column=filter_column,
            filter_value=filter_value,
            filters=filters,
            required_columns=lookup.pair if lookup else (),
            across_sections=bool(lookup and lookup.across_sections),
        )


@dataclass(frozen=True)
class Finding:
    topic: str
    name: str
    detail: str
    source: str
    amount: str = ""
    unit: str = ""
    fields: tuple[tuple[str, str], ...] = ()

    def as_dict(self) -> dict[str, Any]:
        data = asdict(self)
        if not self.fields:
            data.pop("fields")
        return data


def table_row(
    topic: str, columns: list[str], cells: list[str], source: str, *, model_columns: bool = False
) -> Finding:
    """Keep empty and duplicate cells in position. A display string alone loses them."""
    if (
        not 1 <= len(columns) <= (MAX_MODEL_FIELDS if model_columns else MAX_TABLE_COLUMNS)
        or len(columns) != len(cells)
        or not all(isinstance(h, str) and h and line(h, 100) == h for h in columns)
        or not all(isinstance(v, str) and line(v, 600) == v for v in cells)
        or not any(cells)
    ):
        raise ResearchStop("invalid_table_shape", "needs_user_takeover")
    detail = " ".join(c for c in cells if c)
    if len(detail) > 1400:
        raise ResearchStop("invalid_table_shape", "needs_user_takeover")
    return Finding(
        topic,
        next(c for c in cells if c)[:240].strip(),
        detail,
        source,
        fields=tuple(zip(columns, cells, strict=True)),
    )


def filter_rows(rows: list[Finding], plan: Inquiry) -> list[Finding]:
    return filter_with_omissions(rows, plan)[0]


def filter_with_omissions(rows: list[Finding], plan: Inquiry) -> tuple[list[Finding], int]:
    """Keep exact matches. Count otherwise eligible rows missing a numeric input once."""
    if len(rows) > (MAX_SHORTLIST_ROWS if plan.shortlist else MAX_RANK_ROWS):
        raise ResearchStop("table_scan_limit", "needs_user_takeover")
    rules = plan.conditions
    kept = []
    omitted = 0
    for row in rows:
        keep = True
        missing = False
        for name, op, value in rules:
            matches = [(k, v) for k, v in row.fields if k.casefold() == name.casefold()]
            if len(matches) != 1 or matches[0][0] != name:
                raise ResearchStop("ambiguous_filter_column", "needs_user_takeover")
            try:
                if (
                    op not in ("=", "!=")
                    and measurement_limits.dimension(name, value)
                    and (
                        not plan.metric_binding
                        or measurement_limits.matching_field(
                            name, value, [k for k, _ in row.fields]
                        )
                        != name
                    )
                ):
                    raise ValueError("ambiguous_filter_column")
                # Validate every referenced cell, even after another condition
                # ruled out the row. Reordering conditions cannot mask bad units.
                if op not in ("=", "!=") and (
                    matches[0][1] in ("–", "—") or (plan.card_batch and matches[0][1] == "-")
                ):
                    missing = True
                elif not predicates.accepts(matches[0][1], op, value, column=name):
                    keep = False
            except ValueError as exc:
                raise ResearchStop(str(exc), "needs_user_takeover") from exc
        if keep and missing:
            omitted += 1
        elif keep:
            kept.append(row)
    return kept, omitted


def missing_measurement(value: str, *, indicative: bool = False) -> bool:
    """Only explicit no-value markers. A question mark, an estimate or
    a zero is not an assertion that a figure has not been published.
    """
    return value in ("–", "—") or (
        indicative and value.casefold() in ("not published", "未公布", "未公开")
    )


def _unreported_dimensions(row: Finding, column: str, body_axis: str) -> bool:
    """Only a joint absence, never a lone minus sign, can omit a body size."""
    if body_axis not in ("length", "width", "height"):
        return False
    match = re.fullmatch(r"(length|width|height) \((mm|cm|m|in|ft)\)", column.casefold())
    if not match or match[1] != body_axis:
        return False
    expected = {f"{item} ({match[2]})" for item in ("length", "width", "height")}
    cells = [(k.casefold(), v) for k, v in row.fields if k.casefold() in expected]
    return len(cells) == 3 and set(cells) == {(name, "-") for name in expected}


def numeric_rows(
    rows: list[Finding],
    column: str,
    *,
    indicative: bool = False,
    weather: str = "",
    monthly: bool = False,
    cards: bool = False,
    body_axis: str = "",
    model_columns: bool = False,
) -> list[tuple[Decimal, Finding]]:
    """Keep observed missing rows in the page proof and out of the ranking."""
    if len(rows) > (MAX_SHORTLIST_ROWS if indicative else MAX_RANK_ROWS):
        raise ResearchStop("table_scan_limit", "needs_user_takeover")
    if indicative and not (weather or monthly or cards or body_axis or model_columns):
        from .shortlist_scales import printed_column

        if (physical_values := printed_column(rows, column)) is not None:
            return physical_values
    values = []
    units = set()
    missing_units: set[str] = set()
    for row in rows:
        matched = [(key, c) for key, c in row.fields if key.casefold() == column.casefold()]
        if len(matched) != 1 or matched[0][0] != column:
            raise ResearchStop("ambiguous_numeric_column", "needs_user_takeover")
        raw = matched[0][1]
        if missing_measurement(raw, indicative=indicative) or (
            indicative
            and not (cards or monthly or weather or model_columns)
            and raw == "-"
            and _unreported_dimensions(row, column, body_axis)
        ):
            continue
        # A bare m is ambiguous in the general scalar parser. Only an
        # explicit body-dimension request for this exact axis may use it.
        if (
            indicative
            and body_axis in ("length", "width", "height", "depth")
            and column.casefold() in (body_axis, "overall " + body_axis)
        ):
            physical = re.fullmatch(r"((?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,6})?) m", raw)
            if physical:
                values.append((Decimal(physical[1]), row))
                units.add("m")
                continue
        if cards and indicative:
            if raw == "-":
                continue
            # A separate dash may be followed by the printed length
            # unit. Require the same explicit unit in every actual value.
            if re.fullmatch(
                r"(?:overall )?(?:length|width|height|depth)|长度|高度|宽度|深度", column, re.I
            ):
                distance = re.fullmatch(r"(-|[0-9]{1,9}(?:\.[0-9]{1,6})?) (m|mm|cm|km|ft|in)", raw)
                if distance:
                    if distance[1] == "-":
                        missing_units.add(distance[2])
                    else:
                        values.append((Decimal(distance[1]), row))
                        units.add(distance[2])
                    continue
        try:
            if indicative and model_columns:
                from .shortlist_specs import value as parse_grid

                number, unit = parse_grid(raw, column)
            else:
                parse = predicates.proposal_value if indicative else predicates.ranking_value
                number, unit = parse(raw, column)
            if weather:
                predicates.check_weather(matched[0][1], number, unit, weather, monthly)
        except ValueError as exc:
            raise ResearchStop("non_numeric_column", "needs_user_takeover") from exc
        units.add(unit)
        values.append((number, row))
    if missing_units and units != missing_units:
        raise ResearchStop("mixed_numeric_units", "needs_user_takeover")
    if units == {"g (oz)"}:
        from .shortlist_cells import verify_mass_order

        verify_mass_order(values, column)
    if units == {"m² (ft²)"}:
        from .shortlist_cells import verify_area_order

        verify_area_order(values, column)
    if len(units) > 1:
        raise ResearchStop("mixed_numeric_units", "needs_user_takeover")
    if indicative and units:
        from runtime.execution.misc.purpose_quantities import capacity_type

        from .shortlist_scales import plain_mass_heading

        # A printed weight without parentheses still describes a physical
        # mass. This notation currently accepts plain positive scalars only.
        if plain_mass_heading(column) and (units != {""} or any(v <= 0 for v, _ in values)):
            raise ResearchStop("measure_unit_mismatch", "needs_user_takeover")
        if capacity_type(column) and (
            units != {""} or any(v < 0 or v != v.to_integral_value() for v, _ in values)
        ):
            raise ResearchStop("measure_unit_mismatch", "needs_user_takeover")
        from .shortlist_cells import supports_symbol

        if not supports_symbol(column, next(iter(units))):
            raise ResearchStop("measure_unit_mismatch", "needs_user_takeover")
    return values


_SUMMARY_SUBJECTS = frozenset(
    {
        "total",
        "grand total",
        "subtotal",
        "all countries",
        "world",
        "world total",
        "global total",
        "合计",
        "小计",
        "总计",
        "总和",
        "全球",
        "全球总计",
        "全世界",
    }
)


def _summary_label(value: str) -> bool:
    label = " ".join(value.casefold().split())
    return label in _SUMMARY_SUBJECTS or label.endswith(
        (" total", " subtotal", "合计", "小计", "总计")
    )


def includes_summary_row(plan: Inquiry, rows: list[Finding]) -> bool:
    """Look only at the explicitly named subject, never guess from numbers."""
    if not plan.rank_column or plan.table_mode != "column":
        return False
    return any(
        _summary_label(v)
        for row in rows
        for k, v in row.fields
        if k.casefold() == plan.topics[0].casefold()
    )


def check_entities(
    plan: Inquiry, rows: list[Finding], *, comparison_duplicates: set[str] | None = None
) -> None:
    """Keep normal rankings strict. Pairing must check both pools against both selections."""
    if includes_summary_row(plan, rows):
        raise ResearchStop("metric_summary_row", "needs_user_takeover")
    seen: set[str] = set()
    for row in rows:
        values = [v for h, v in row.fields if h.casefold() == plan.topics[0].casefold()]
        if len(values) != 1 or values[0].strip() in ("", "–", "—", "-"):
            raise ResearchStop("metric_entity_not_unique", "needs_user_takeover")
        if values[0].casefold() in seen:
            if comparison_duplicates is None:
                raise ResearchStop("metric_entity_not_unique", "needs_user_takeover")
            comparison_duplicates.add(fingerprint(values[0].casefold()))
        seen.add(values[0].casefold())


def validate_findings(inquiry: Inquiry, rows: list[Finding]) -> str:
    if type(inquiry.across_sections) is not bool:
        raise ResearchStop("invalid_collection_plan", "verification_failed")
    if (inquiry.across_sections or inquiry.required_columns not in ((), [])) and (
        inquiry.table_mode != "column"
        or inquiry.table_only is not True
        or inquiry.pages != 1
        or inquiry.order != "first"
        or inquiry.kind != "text"
        or inquiry.full_scan
        or inquiry.annual_columns
        or inquiry.shortlist
        or inquiry.metric_goal
        or inquiry.detail_fields
    ):
        raise ResearchStop("invalid_collection_plan", "verification_failed")
    if (inquiry.lookup_section != "" or inquiry.lookup_catalogue != "") and (
        not inquiry.required_columns
        or not section_name(inquiry.lookup_section)
        or not isinstance(inquiry.lookup_catalogue, str)
        or not re.fullmatch(r"[a-f0-9]{64}", inquiry.lookup_catalogue)
    ):
        raise ResearchStop("invalid_collection_plan", "verification_failed")
    if inquiry.required_columns not in ((), []):
        names = inquiry.required_columns
        if (
            not isinstance(names, (tuple, list))
            or len(names) != 2
            or any(
                not isinstance(name, str) or not name or line(name, 64) != name for name in names
            )
            or names[0].casefold() == names[1].casefold()
            or inquiry.topics not in ((names[0],), [names[0]])
        ):
            raise ResearchStop("invalid_collection_plan", "verification_failed")
    if inquiry.site_entries != () and (
        inquiry.table_mode != "comparison" or not inquiry.comparison_basis
    ):
        raise ResearchStop("comparison_mismatch", "verification_failed")
    if not isinstance(inquiry.peer_digest, str) or (
        inquiry.peer_digest and (inquiry.table_mode != "comparison" or not inquiry.comparison_basis)
    ):
        raise ResearchStop("comparison_mismatch", "verification_failed")
    if inquiry.comparison_basis != () and inquiry.table_mode != "comparison":
        raise ResearchStop("evidence_mismatch")
    if inquiry.shortlist and inquiry.pages != 1:
        from .browser_research import verify_rank_sources

        verify_rank_sources(inquiry, rows)
    elif inquiry.shortlist_sources != ():
        raise ResearchStop("evidence_mismatch")
    if inquiry.shortlist != ():
        from .research_shortlist import check_shortlist

        check_shortlist(inquiry)
    elif (
        inquiry.shortlist_notes != ()
        or inquiry.shortlist_basis != ()
        or inquiry.shortlist_bounds != ()
        or inquiry.ratio_columns != ()
    ):
        raise ResearchStop("evidence_mismatch")
    if inquiry.metric_binding != "" and (
        not isinstance(inquiry.metric_goal, str)
        or not inquiry.metric_goal
        or not isinstance(inquiry.metric_binding, str)
        or inquiry.table_mode != "column"
        or inquiry.metric_section
        or inquiry.reduction
        or inquiry.detail_fields
        or inquiry.audit_sections
        or inquiry.annual_columns
        or (inquiry.pages != 1 and not inquiry.shortlist)
        or inquiry.filter_column
        or inquiry.filter_value
        or not isinstance(inquiry.topics, (tuple, list))
        or not 1 <= len(inquiry.conditions) <= 2
        or len(inquiry.filter_columns) != len(inquiry.conditions)
        or any(
            name in (*inquiry.topics, inquiry.rank_column) or op == "!="
            for name, op, _ in inquiry.conditions
        )
        or inquiry.metric_binding != binding(inquiry.metric_goal, inquiry.conditions)
    ):
        raise ResearchStop("invalid_collection_plan")
    if (inquiry.detail_fields != () and inquiry.table_mode not in ("column", "catalog")) or (
        inquiry.table_mode == "catalog" and not inquiry.detail_fields
    ):
        raise ResearchStop("invalid_collection_plan")
    if inquiry.annual_columns not in ((), []) and (
        not isinstance(inquiry.annual_columns, (tuple, list))
        or len(inquiry.annual_columns) != 2
        or inquiry.table_mode != "column"
    ):
        raise ResearchStop("invalid_collection_plan")
    if inquiry.table_mode == "reading":
        from .research_reading import validate_reading

        return validate_reading(inquiry, rows)
    if (
        inquiry.guide_entry != ""
        or inquiry.guide_goal != ""
        or inquiry.guide_numbers is not False
        or inquiry.guide_purpose != ""
        or type(inquiry.guide_sections) is not int
        or inquiry.guide_sections != 0
    ):
        raise ResearchStop("invalid_collection_plan")
    if inquiry.table_mode == "search":
        from .research_search import validate_search

        return validate_search(inquiry, rows)
    if inquiry.search != ():
        raise ResearchStop("invalid_collection_plan")
    if inquiry.audit_sections != ():
        from .research_coverage import has_period

        if (
            inquiry.metric_section
            or not section_choices(inquiry.audit_sections, 2)
            or inquiry.table_mode != "column"
            or not inquiry.metric_goal
            or inquiry.pages != 1
            or inquiry.conditions
            or not (inquiry.reduction or has_period(inquiry.rank_column))
        ):
            raise ResearchStop("invalid_collection_plan")
    if inquiry.reduction not in ("", "sum", "mean") or (
        inquiry.reduction
        and (
            inquiry.table_mode != "column"
            or not inquiry.metric_goal
            or inquiry.rank_omitted
            or inquiry.pages != 1
        )
    ):
        raise ResearchStop("invalid_collection_plan")
    if inquiry.table_mode == "comparison":
        # Each side must still pass the ordinary single-origin checks.
        from .research_comparison import validate_comparison

        return validate_comparison(inquiry, rows)
    if (
        not isinstance(inquiry.topics, (tuple, list))
        or not 1 <= len(inquiry.topics) <= 6
        or not all(isinstance(t, str) and t and line(t, 80) == t for t in inquiry.topics)
        or len({t.casefold() for t in inquiry.topics}) != len(inquiry.topics)
        or type(inquiry.per_topic) is not int
        or not 1 <= inquiry.per_topic <= 10
        or type(inquiry.table_only) is not bool
        or not all(
            isinstance(v, str) and v == line(v, 80)
            for v in (inquiry.filter_column, inquiry.filter_value)
        )
        or bool(inquiry.filter_column) != bool(inquiry.filter_value)
        or (inquiry.conditions and not inquiry.entry_table)
        or not isinstance(inquiry.rank_column, str)
        or not isinstance(inquiry.metric_goal, str)
        or inquiry.rank_gap is not False
        or inquiry.profiles is not False
        or (
            inquiry.metric_section != ""
            and (not inquiry.metric_goal or not section_name(inquiry.metric_section))
        )
        or (
            inquiry.metric_goal
            and (
                not re.fullmatch(r"[0-9a-f]{64}", inquiry.metric_goal)
                or inquiry.table_mode != "column"
                or inquiry.kind != "number"
                or (inquiry.conditions and not inquiry.metric_binding)
                or inquiry.topics[0].casefold() == inquiry.rank_column.casefold()
            )
        )
        or type(inquiry.rank_omitted) is not int
        or not 0
        <= inquiry.rank_omitted
        <= (MAX_SHORTLIST_ROWS if inquiry.shortlist else MAX_RANK_ROWS) - inquiry.per_topic
        or (inquiry.kind != "number" and inquiry.rank_column != "")
        or (
            inquiry.rank_omitted
            and inquiry.kind != "number"
            and not any(op not in ("=", "!=") for _, op, _ in inquiry.conditions)
        )
        or (
            inquiry.kind == "number"
            and (
                (not inquiry.entry_table and inquiry.table_mode != "catalog")
                or not inquiry.rank_column
                or inquiry.rank_column != line(inquiry.rank_column, 100)
                or inquiry.order not in ("highest", "lowest")
            )
        )
        or inquiry.table_mode
        not in ("", "entry", "unique", "first", "column", "caption", "tab", "catalog")
        or (
            inquiry.table_mode
            and (
                not inquiry.table_only
                or (
                    inquiry.pages != 1
                    and not (
                        (inquiry.table_mode in ("entry", "catalog") or inquiry.shortlist)
                        and inquiry.kind == "number"
                    )
                )
                or len(inquiry.topics) != 1
                or (
                    inquiry.kind != "number"
                    and (inquiry.kind != "text" or inquiry.order != "first")
                )
            )
        )
        or type(inquiry.pages) is not int
        or not 1 <= inquiry.pages <= 3
        or inquiry.kind not in ("price", "text", "number")
        or inquiry.order not in ("first", "lowest", "highest")
        or (inquiry.kind == "text" and inquiry.order != "first")
        or len(rows) > 30
    ):
        raise ResearchStop("invalid_collection_plan")
    if len(rows) != len(inquiry.topics) * inquiry.per_topic:
        raise ResearchStop("incomplete_results")
    from runtime.safety.auth.url_guard import check_url

    origins = set()
    columns = None
    for row in rows:
        if (
            not all(
                isinstance(v, str)
                for v in (row.topic, row.name, row.detail, row.source, row.amount, row.unit)
            )
            or not isinstance(row.fields, (tuple, list))
            or bool(row.fields) != bool(inquiry.table_mode)
            or not row.name
            or row.name != line(row.name, 240)
            or row.detail != line(row.detail, 1400)
            or not row.source.startswith("https://")
            or len(row.source) > 800
            or not check_url(row.source, resolve_dns=False).allow
        ):
            raise ResearchStop("invalid_record")
        if row.fields:
            if not all(isinstance(item, (list, tuple)) and len(item) == 2 for item in row.fields):
                raise ResearchStop("invalid_table_shape")
            heads = [item[0] for item in row.fields]
            normalized = table_row(
                row.topic,
                heads,
                [item[1] for item in row.fields],
                row.source,
                model_columns=inquiry.model_columns,
            )
            if inquiry.table_mode == "column" and any(
                sum(h.lower() == name.lower() for h in heads) != 1
                for name in (inquiry.required_columns or (inquiry.topics[0],))
            ):
                raise ResearchStop("table_target_changed", "verification_failed")
            if (columns is not None and columns != heads) or (row.name, row.detail) != (
                normalized.name,
                normalized.detail,
            ):
                raise ResearchStop("invalid_table_shape")
            columns = heads
        src = urlsplit(row.source)
        if src.username is not None or src.port not in (None, 443) or src.fragment:
            raise ResearchStop("invalid_record_source")
        origins.add(src.netloc)
    if len(origins) != 1:
        raise ResearchStop("inconsistent_origins")
    for k, topic in enumerate(inquiry.topics):
        section = rows[k * inquiry.per_topic : (k + 1) * inquiry.per_topic]
        if (
            any(r.topic != topic or not r.name or not r.source for r in section)
            or len({r.source for r in section}) > inquiry.pages
            or len({(r.name, r.detail, r.amount, fingerprint(r.fields)) for r in section})
            != len(section)
        ):
            raise ResearchStop("evidence_mismatch")
    if inquiry.conditions and filter_rows(rows, inquiry) != rows:
        raise ResearchStop("incorrect_filter_result", "verification_failed")
    if inquiry.metric_goal:
        check_entities(inquiry, rows)
    if inquiry.shortlist:
        from .shortlist_evidence import verify_notes

        verify_notes(inquiry, rows)
    if inquiry.detail_fields != ():
        from .research_detail import check_facts

        check_facts(inquiry, rows)
    if inquiry.annual_columns:
        from .research_annual_change import verify_change

        verify_change(inquiry, rows)
    if inquiry.reduction:
        from .research_grouping import verify_groups

        verify_groups(inquiry, rows)
    if inquiry.kind == "price":
        if len({r.unit for r in rows}) != 1 or any(
            not re.fullmatch(r"(?:[A-Z]{3}|[$￥¥])", r.unit)
            or not re.fullmatch(r"\d{1,10}\.\d{2}", r.amount)
            for r in rows
        ):
            raise ResearchStop("inconsistent_currency_or_amount")
        if inquiry.order != "first":
            for start in range(0, len(rows), inquiry.per_topic):
                prices = [Decimal(r.amount) for r in rows[start : start + inquiry.per_topic]]
                if prices != sorted(prices, reverse=inquiry.order == "highest"):
                    raise ResearchStop("incorrect_price_order")
    elif any(r.amount or r.unit for r in rows):
        raise ResearchStop("unexpected_amount")
    if inquiry.shortlist:
        from .shortlist_evidence import ranking

        ordered, alternatives, _ = ranking(inquiry, rows, retained=True)
        if alternatives and "alternatives" not in inquiry.shortlist_notes:
            raise ResearchStop("evidence_mismatch")
        if rows != ordered:
            raise ResearchStop("incorrect_numeric_order")
    elif inquiry.kind == "number":
        values = [v for v, _ in numeric_rows(rows, inquiry.rank_column)]
        if len(values) != len(rows) or values != sorted(values, reverse=inquiry.order == "highest"):
            raise ResearchStop("incorrect_numeric_order")
    return fingerprint([r.as_dict() for r in rows])


def record_index(rows: list[Finding], *, details_are_hashes: bool = False) -> dict[str, Any]:
    """Lossless item names and amounts, deduplicated sources. Excerpts stay in the raw result."""
    if rows and rows[0].fields:
        sources = list(dict.fromkeys(r.source for r in rows))
        return {
            **(
                {"source": sources[0]}
                if len(sources) == 1
                else {"sources": sources, "source_ids": [sources.index(r.source) for r in rows]}
            ),
            "headings": [k for k, _ in rows[0].fields],
            "values": [[v for _, v in row.fields] for row in rows],
        }
    sources = list(dict.fromkeys(r.source for r in rows))
    result: dict[str, Any] = {
        "sources": sources,
        "columns": ["name", "amount", "unit", "source_index"],
        "items": [[r.name, r.amount, r.unit, sources.index(r.source)] for r in rows],
    }
    # A team can occur once per season, or a book once per edition. Retain
    # a discriminator if removing the excerpts would make two records equal.
    if len({(r.topic, r.name, r.amount) for r in rows}) != len(rows):
        result["detail_sha256"] = [
            r.detail if details_are_hashes else fingerprint(r.detail) for r in rows
        ]
    return result


def index_digest(plan: dict[str, Any], details: dict[str, Any], index: dict[str, Any]) -> str:
    return fingerprint([plan, {k: v for k, v in details.items() if k != "index_sha256"}, index])


def indexed_table(plan: Inquiry, index: dict[str, Any]) -> list[Finding]:
    paired = plan.table_mode == "comparison"
    grouped = plan.table_mode in ("search", "reading")
    size = 2 if paired else len(plan.topics) if grouped else 1
    entries = index.get("values")
    if (
        not plan.table_mode
        or len(plan.topics) != size
        or type(plan.per_topic) is not int
        or not 1 <= plan.per_topic <= 10
        or not isinstance(index.get("headings"), list)
        or not isinstance(entries, list)
        or len(entries) != plan.per_topic * size
        or not all(isinstance(row, list) for row in entries)
    ):
        raise ResearchStop("invalid_table_index")
    if (
        not paired
        and set(index) == {"source", "headings", "values"}
        and isinstance(index["source"], str)
    ):
        sequence = [index["source"]] * len(entries)
    else:
        sources, ids = index.get("sources"), index.get("source_ids")
        if (
            set(index) != {"sources", "source_ids", "headings", "values"}
            or not isinstance(sources, list)
            or not 2 <= len(sources) <= (2 if paired else 9 if grouped else 3)
            or not all(isinstance(s, str) for s in sources)
            or not isinstance(ids, list)
            or len(ids) != len(entries)
            or not all(type(i) is int and 0 <= i < len(sources) for i in ids)
        ):
            raise ResearchStop("invalid_table_index")
        sequence = [sources[i] for i in ids]
        if list(dict.fromkeys(sequence)) != sources:
            raise ResearchStop("invalid_table_index")
    return [
        table_row(
            plan.topics[i // plan.per_topic],
            index["headings"],
            row,
            sequence[i],
            model_columns=plan.model_columns,
        )
        for i, row in enumerate(entries)
    ]


def aggregate(rows: list[Finding]) -> str:
    if not rows[0].amount:
        return str(len(rows))
    return f"{sum(Decimal(r.amount) for r in rows):.2f}"


@dataclass(frozen=True, repr=False)
class TableDecision:
    label: str
    catalogue: str
    source: str = ""
    prior: TableDecision | None = None
    first_digest: str = ""
    intent_digest: str = ""
    # None denotes a single-page task. An empty path denotes a confirmed
    # table at the original entry of an explicitly delegated site search.
    site_route: tuple[DirectoryHop, ...] | None = None


@dataclass(frozen=True, repr=False)
class ReadingDecision:
    index: int
    label: str
    catalogue: str


@dataclass
class RunLog:
    revoked: Callable[[], bool]
    budget: float = 210.0
    started: float = field(default_factory=time.monotonic)
    events: list[dict[str, Any]] = field(default_factory=list)
    model_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    request_budget_exhausted: bool = False
    # Page-wide stop for the current operation, including queued fetches.
    blocked_asset_status: int = 0
    # Granted only for the first live confirmation, never for later handoffs.
    allow_preview_refresh: bool = False
    # Never persist a partial result while the entry requires a fresh read.
    entry_reload_pending: bool = False
    # Scoped to one run. Recomputed from the entire page on resume, never sent to the model.
    comparison_duplicates: set[str] | None = field(default=None, repr=False)
    # Ephemeral, opt-in scratch space for exactly one page. Only hashed names
    # and already public numeric cells. Never sent to a model or saved.
    peer_table: tuple[tuple[str, str], ...] | None = field(default=None, repr=False)
    table_sections: list[str] = field(default_factory=list)
    possible_sections: list[str] = field(default_factory=list, repr=False)
    table_options: list[str] = field(default_factory=list, repr=False)
    table_catalogue: str = field(default="", repr=False)
    table_route: tuple[DirectoryHop, ...] | None = field(default=None, repr=False)
    table_source: str = ""
    table_intent_digest: str = field(default="", repr=False)
    reading_choices: list[str] = field(default_factory=list)
    reading_index: int = -1
    reading_catalogue: str = field(default="", repr=False)
    heading_hint: HeadingHint = field(default_factory=HeadingHint, repr=False)

    @property
    def elapsed(self) -> int:
        return round(1000 * (time.monotonic() - self.started))

    def gate(self) -> None:
        try:
            cancelled = self.revoked()
        except Exception:
            cancelled = True
        if cancelled:
            raise ResearchStop("permission_revoked", "cancelled")
        if self.blocked_asset_status:
            reason = {
                401: "source_requires_login",
                403: "source_access_denied",
                429: "source_rate_limited",
            }.get(self.blocked_asset_status, "source_unavailable")
            raise ResearchStop(reason, "needs_user_takeover")
        if self.request_budget_exhausted:
            raise ResearchStop("request_budget_exhausted")
        if self.elapsed >= self.budget * 1000:
            raise ResearchStop("time_budget_exhausted")

    def add(self, action: str, **facts: Any) -> None:
        at_ms = self.elapsed
        self.events.append({"action": action, "at_ms": at_ms, **facts})
        notify_progress(action, at_ms, facts)
