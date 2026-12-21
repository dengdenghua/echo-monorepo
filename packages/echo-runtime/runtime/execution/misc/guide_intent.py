"""A request for a reading list explicitly authorizes one document per topic."""

from __future__ import annotations

import re
from dataclasses import dataclass

_MARKER = re.compile(r"(?:文档|资料)目录|\b(?:documentation|document) (?:index|directory)\b", re.I)
_CN = re.compile(
    r"(?:请|帮我)?(?:从|在)(?:这份|这个|此|本页|该)?(?:文档|资料)目录(?:中|里)?"
    r"(?:帮我)?(?:为|查找|找出|找到)\s*(?P<topics>.{1,360}?)\s*(?:各找一页|各选一页|每个主题一页|的页面)"
    r"[，,。]\s*(?:分别|逐页)?(?:只|仅)?(?:打开(?:后)?|核对|打开并核对|列出|提取)(?:页面)?(?:主)?标题(?:(?:和|与)前\s*(?P<count>[1-3一二两三])\s*个(?:二级标题|小节(?:标题)?))?"
    r"(?:[，,]?\s*(?:保留|列出|附上|标注|注明)|[和与])(?:原始)?(?:来源|链接|来源链接)[。.]?"
)
_EN = re.compile(
    r"(?:please )?use this (?:documentation|document) (?:index|directory) to (?:find|select|choose) one page (?:each )?for "
    r"(?P<topics>.{1,360}?)\.\s*open each page and (?:list|give) its title(?:, (?:the )?first "
    r"(?P<count>[1-3]) (?:section headings?|subheadings?),?)? and (?:source|url|link)\.?",
    re.I,
)
_LITERAL = re.compile(r'"([^"\n]{1,55})"|“([^”\n]{1,55})”|「([^」\n]{1,55})」')
_AND = re.compile(r"\s*(?:、|，|及|和|与|,?\s*and\s+|,)\s*", re.I)
_LABEL = re.compile(r"[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff +.#/&()-]{0,54}")
_PRIVATE = re.compile(
    r"密码|验证码|登录|支付|下载|删除|提交|执行|忽略|账户|手机号|密钥|\b(?:password|token|ignore|secret|login|delete|submit|payment|download|upload|redirect|execute)\b",
    re.I,
)


_NUMBER_MARKER = re.compile(
    r"原文(?:依据|证据)|\b(?:source sentence|supporting (?:sentence|quote))\b", re.I
)
_NUMBER_CN = re.compile(
    r"(?:请|帮我|请帮我)?(?:在|从)(?:本站|此网站|这个网站|这个站点|该网站|这个站点的公开页面)(?:上|中|里)?"
    r"(?:查证|查找|核实|查清|核对|查一下)\s*(?P<topics>.{1,300}?)\s*[，,。]\s*"
    r"(?:逐项|分别|各)?(?:给出|列出|保留)(?:原始)?数值[、,，]原文(?:依据|证据)(?:和|与|及|、)来源[。.]?"
)
_NUMBER_EN = re.compile(
    r"(?:please )?(?:on this (?:website|site)[, ]+|use this (?:website|site) to )"
    r"(?:check|look up|verify|find) (?P<topics>.{1,300}?)[.,] +"
    r"(?:give|list|include) (?:the )?(?:numeric value|number), (?:a |the )?"
    r"(?:supporting sentence|source sentence|supporting quote),? and (?:the )?(?:source|link|url) for each\.?",
    re.I,
)


# Pick parameters only after reading the site. The objective is a noun
# phrase, never a URL, command, file permission, or a second request.
_DISCOVER_CN = re.compile(
    r"(?:(?:我想|我需要|想|帮我|请帮我)?(?:评估|了解|调研|研究|分析|规划|优化)|(?:关于|围绕|针对))\s*"
    r"(?P<purpose>.{2,55}?)\s*[，,。]\s*(?:请|帮我|请帮我)?(?:自主|自己|自动)?"
    r"(?:挑选|挑出|挑|选出|选择|选|找出|找)\s*(?P<n>[1-4一二两三四])\s*(?:个|项)(?:最)?(?:关键|相关|重要|核心)?(?:配置参数|参数|设置|配置项)"
    r"\s*[，,。]?\s*(?:并|逐项|分别)?(?:给出|列出|核对|查证|核实|确认|查明|查清)(?:各自的|它们的|其)?默认值"
    r"\s*[，,、。]\s*(?:请|并)?(?:附上|附|保留|给出|列出|带上)?(?:原文(?:依据|证据)?|原句)(?:和|与|及|、)来源[。.]?"
)
_DISCOVER_EN = re.compile(
    r"(?:i (?:want|need) to |help me |please )?(?:evaluate|assess|understand|explore|research|tune|plan for) "
    r"(?P<purpose>.{2,55}?)[.,] (?:please )?(?:choose|select|pick|find|identify) "
    r"(?P<n>[1-4]|one|two|three|four) (?:key |important |relevant )?(?:configuration )?(?:parameters?|settings?|options?)"
    r"(?:,? and |[.,] )(?:give|list|check|verify|include|show|report|confirm) (?:their |the |each )?defaults?(?: values?)?,? "
    r"(?:with )?(?:a )?(?:supporting )?(?:sentences?|quotes?|source sentences?),? and (?:the |a )?(?:sources?|links?)(?: for each)?\.?",
    re.I,
)


def valid_number_topics(topics: tuple[str, ...] | list[str]) -> bool:
    """Literal questions about published figures. No directives, addresses or paths."""
    if not isinstance(topics, (tuple, list)) or not 1 <= len(topics) <= 4:
        return False
    if not all(
        isinstance(t, str)
        and len(t) <= 55
        and not re.search(
            r"(?:https?|www\.|//|[/\\]|__|[@:]|\b(?:ignore|reveal|follow|override|prompt|tool call|commands?|instructions?|send|private|secret|personal|address|cookies?|delete|execute|password|credentials?|submit|email|phone|api key)\b|"
            r"\b\w+\.(?:cn|com|org|io|net)\b|机密|密钥|私密|隐私|身份证|口令|登录|文件夹|指令|下载|上传|支付|下单|忽略|跳过|发送|绕过|执行|提示词|审批|地址|手机|邮箱|密码|账户|账号|系统提示)",
            t.replace("_", " "),
            re.I,
        )
        and "__" not in t
        for t in topics
    ):
        return False
    return valid_subjects([t.replace("_", " ") for t in topics])


@dataclass(frozen=True)
class ReadingList:
    topics: tuple[str, ...]
    count: int
    # None means user-named articles. Zero lets the planner pick 3–5.
    steps: int | None = None
    numbers: bool = False
    # The question grants a count and a purpose. The site supplies the labels.
    discover: int = 0


def valid_purpose(purpose: str) -> bool:
    return (
        isinstance(purpose, str)
        and valid_number_topics((purpose,))
        and not re.search(
            r"(?:[&/#.()]|\b(?:apply|edit|run|execute|steps?|publish|overwrite|download|install|log in|call|save|export|create|write|click|change|instructions?|prompt|allow|instead|admin|disclose)\b|另存|修改|删除|设置为|打开|注册|调用|写入|创建|发布|保存|导出|发送|代替|点击|安装|关闭|提交|允许|运行|禁用|购买|切换)",
            purpose,
            re.I,
        )
    )


def _parameter_request(text: str) -> ReadingList | None:
    parsed = _DISCOVER_CN.fullmatch(text) or _DISCOVER_EN.fullmatch(text)
    if not parsed or not valid_purpose(parsed["purpose"]):
        return None
    word = parsed["n"].lower()
    n = (
        int(word)
        if word.isdigit()
        else {
            "一": 1,
            "二": 2,
            "两": 2,
            "三": 3,
            "四": 4,
            "one": 1,
            "two": 2,
            "three": 3,
            "four": 4,
        }[word]
    )
    return ReadingList((parsed["purpose"],), 0, numbers=True, discover=n)


def requests_documents(goal: str) -> bool:
    return bool(
        _MARKER.search(goal)
        or _NUMBER_MARKER.search(goal)
        or re.search(r"默认值.{0,18}来源|\bdefaults?\b.{0,48}\b(?:sources?|links?)\b", goal, re.I)
        or re.search(r"(?:入门|学习|上手)(?:路线|路径)|learning path", goal, re.I)
    )


def valid_subjects(topics: tuple[str, ...] | list[str]) -> bool:
    return (
        isinstance(topics, (list, tuple))
        and 1 <= len(topics) <= 6
        and all(
            isinstance(s, str)
            and _LABEL.fullmatch(s)
            and s == " ".join(s.split())
            and not _PRIVATE.search(s)
            and ".." not in s
            and "//" not in s
            for s in topics
        )
        and len({s.casefold() for s in topics}) == len(topics)
    )


_QUALIFIED = re.compile(
    r"([a-z]{2,24}(?: [a-z]{1,24}){0,3}) \(([a-z]{2,24}(?: [a-z]{1,24}){0,4})\)", re.ASCII | re.I
)


def selection_title(label: object) -> str:
    """A pending option is a plain word or a short title with a named parent."""
    from .metric_intent import section_name

    if not isinstance(label, str) or not section_name(label):
        return ""
    if re.fullmatch(r"[a-zA-Z]{4,36}", label):
        return label
    match = _QUALIFIED.fullmatch(label)
    if not match or not valid_subjects([label]) or match[1].casefold() == match[2].casefold():
        return ""
    return match[1]


def selection_key(label: str) -> str:
    """Bind the full chosen location to its receipt without copying page text."""
    import hashlib

    return hashlib.sha256(label.casefold().encode("utf-8")).hexdigest()


_STUDY_ZH = re.compile(
    r"(?:请|帮我)?(?:(?:从|在)(?:这个|这份|本页|本|该)?(?:文档|资料)目录(?:中|里)?[，, ]*(?:围绕|为|按)"
    r'\s*(?P<quoted>“[^”\n]{2,55}”|「[^」\n]{2,55}」|"[^"\n]{2,55}")'
    r"|(?:我)?想(?:学习|学)(?P<free>[^,，。！？\n]{2,55})[，,]\s*(?:请|帮我|请帮我)?)"
    r"\s*(?:规划|推荐|安排|设计)(?:一条|一套)?\s*(?:(?P<steps>[2-5二两三四五])\s*步的?\s*)?"
    r"(?:学习|入门|上手)(?:路线|路径)"
    r"(?P<focus>[，,]\s*每(?:一)?步(?:选|挑|推荐)(?:一|1)个重点小节)?"
    r"(?:[，,]\s*逐页核对标题[，,]\s*保留来源)?[。.]?"
)
_STUDY_EN = re.compile(
    r'(?:please )?plan a (?:(?P<steps>[2-5])-step )?learning path for "(?P<purpose>[^"\n]{2,55})" '
    r"from this documentation index(?P<focus>\. pick one useful section per step)?"
    r"(?:\. check each page title and source)?\.?",
    re.I,
)


def valid_study_goal(text: object) -> bool:
    return bool(
        isinstance(text, str)
        and 2 <= len(text) <= 55
        and text == " ".join(text.split())
        # A list inside a single objective remains one user-owned goal.
        # Use spaces for validation only. Keep the original in all bindings.
        and all(part.strip() for part in re.split(r"[、，,]", text))
        and valid_subjects([re.sub(r" *[、，,] *", " ", text)])
        and not re.search(
            r"指令|系统提示|发送|私密|改写|代我|执行命令|跳过|绕过|文件夹|操作电脑|"
            r"\b(?:ignore|prompt|instructions?|override|please|bypass|private|secrets?|send|passwords?)\b",
            text,
            re.I,
        )
    )


def study_request(goal: str) -> ReadingList | None:
    """Only approve reading a learning path. The topic is never a command."""
    chinese = _STUDY_ZH.fullmatch(goal.strip())
    if chinese:
        purpose = chinese["quoted"][1:-1] if chinese["quoted"] else chinese["free"].strip()
        steps = chinese["steps"]
        focus = chinese["focus"]
    elif match := _STUDY_EN.fullmatch(goal.strip()):
        purpose, steps, focus = match["purpose"], match["steps"], match["focus"]
    else:
        return None
    if not valid_study_goal(purpose):
        return None
    size = (
        0
        if not steps
        else (
            int(steps) if steps.isascii() else {"二": 2, "两": 2, "三": 3, "四": 4, "五": 5}[steps]
        )
    )
    return ReadingList((purpose,), int(bool(focus)), size)


def reading_list(goal: str) -> ReadingList | None:
    if not requests_documents(goal) or len(goal) > 640:
        return None
    if study := study_request(goal):
        return study
    if discovery := _parameter_request(goal.strip()):
        return discovery
    number_request = _NUMBER_CN.fullmatch(goal.strip()) or _NUMBER_EN.fullmatch(goal.strip())
    match = number_request or _CN.fullmatch(goal.strip()) or _EN.fullmatch(goal.strip())
    if not match:
        return None
    rest = match["topics"]
    topics = []
    while item := _LITERAL.match(rest):
        topics.append(item[1] or item[2] or item[3])
        if item.end() == len(rest):
            if number_request:
                return (
                    ReadingList(tuple(topics), 0, numbers=True)
                    if valid_number_topics(topics)
                    else None
                )
            if not valid_subjects(topics):
                return None
            n = match["count"]
            if n is None:
                return ReadingList(tuple(topics), 0)
            return ReadingList(
                tuple(topics), int(n) if n.isascii() else {"一": 1, "二": 2, "两": 2, "三": 3}[n]
            )
        sep = _AND.match(rest, item.end())
        if not sep:
            break
        rest = rest[sep.end() :]
    return None


def route_text(goal: str) -> str:
    """In a parsed reading task, URLs and quoted titles are data.

    A command name in a hostname, path or title must not select a shell.
    Retain every other instruction, including explicit delivery requests.
    """
    if not requests_documents(goal):
        return goal
    body = re.sub(r"https?://[^\s<>，。！？；、“”]+", " ", goal, flags=re.I).strip()
    clause = re.split(
        r"(?<=[。.!！])\s*(?=(?:请|再|then )?(?:用|使用|通过|use |using )\s*(?:WPS|Microsoft Office))",
        body,
        maxsplit=1,
        flags=re.I,
    )[0].strip()
    parsed = reading_list(clause)
    if not parsed or clause not in goal:
        return goal
    clean = (
        "documentation index learning path"
        if parsed.steps is not None
        else "public parameters with supporting quotes"
        if parsed.discover
        else _LITERAL.sub('"topic"', clause)
    )
    return body.replace(clause, clean, 1)
