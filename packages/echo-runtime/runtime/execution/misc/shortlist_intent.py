"""One purpose, one freely chosen proxy and a fixed-size public shortlist.

The caller supplies the subject, size and permission to choose the measure.
Neither a regular rank request nor a page may delegate that decision.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any

from .metric_bounds import Rules, filter_scope, has_bound, ranking_pages, split_bounds
from .metric_intent import MetricRequest, section_name, split_section
from .purpose_quantities import (
    comparison_unit,
    matches_proposal,
    mean_dimension,
    mean_preference,
    ordinary_words,
    weight_basis,
    without_basis_marker,
    without_mean_marker,
)
from .ratio_goal import EN_PAIRS, ZH_PAIRS, mentions_ratio, ratio_goal

_DELEGATE_ZH = r"(?:指标(?:由)?你来(?:定|选)|你来(?:定|选)(?:一个)?(?:排名|比较)?指标|自行选择(?:一个)?(?:排名|比较)?指标)"
_DELEGATE_EN = r"(?:you (?:choose|pick|select) (?:the|a) (?:ranking )?(?:metric|criterion)|(?:choose|pick) (?:your own|a suitable) metric)"
ENTITY_CLASSIFIERS = "个座支家条款名位所种辆艘间部本颗台"
_ZH = re.compile(
    rf"(?P<purpose>(?:{re.escape(ZH_PAIRS)})?[\u3400-\u9fff]{{4,48}}|"
    r"更(?:[轻重快慢早晚长短宽窄亮暗]|省电|省油|安静|便宜|轻便|节能|明亮|省时|省水))[，,。]\s*(?:请)?(?:帮我|为我)?(?:挑选|挑|选出|选)\s*"
    rf"(?P<count>10|[1-9一二三四五六七八九十两])\s*[{ENTITY_CLASSIFIERS}]\s*"
    rf"(?P<entity>[\u3400-\u9fff]{{2,12}})[，,。]\s*{_DELEGATE_ZH}[。.！!]?"
)
_EN = re.compile(
    rf"(?P<purpose>(?:{re.escape(EN_PAIRS)})?[a-z][a-z '-]{{5,107}})[.,]\s*(?:please )?(?:shortlist|choose|pick) "
    rf"(?P<count>10|[1-9]) (?P<entity>[a-z]{{2,24}}(?: [a-z]{{2,24}}){{0,2}})[.,]\s*"
    rf"{_DELEGATE_EN}[.!]?",
    re.ASCII | re.I,
)
_DELEGATE = re.compile(_DELEGATE_ZH + "|" + _DELEGATE_EN, re.I | re.ASCII)
# A separate condition, format request, imperative or user-specified score
# must never shrink to a vague proxy. Keep this branch deliberately single goal.
_EXTRA = re.compile(
    r"只看|条件|仅|筛选|或者|和|以及|且|并|兼顾|忽略|按照|排除|以外|除外|必须|不许|至少|至多|"
    r"低于|高于|不少|不多|大于|小于|不含|超过|以上|以下|之间|分别|每个|登录|文件|执行|命令|"
    r"操作|发送|写入|截图|邮件|密码|上传|下载|提交|购买|页面|跳转|另一个|网址|访问|生成|报告|"
    r"平均|合计|分组|总和|降序|升序|去年|明年|[一二两三四五六七八九十百千万]年|"
    r"\b(?:only|where|and|either|both|while|or|than|under|over|below|above|less than|at (?:least|most)|"
    r"top|except|include|filter|ignore|exclude|excluding|instead|using|after|before|between|without|"
    r"for each|by|per|prior|ascending|descending|average|median|sum|login|password|files?|sites?|"
    r"click|instructions?|submit|command|download|save|send|upload|post|run|execute|reports?|install|"
    r"delete|export|wps|code|open|reset|csv|xlsx|pdf|docx|pptx|sql)\b",
    re.I | re.ASCII,
)
_INVALID_ENTITY = re.compile(
    r"的|不|按|种类|最好|最低|最高|来自|"
    r"\b(?:of|from|in|for|on|to|at|most|least|best|worst|the|with|not|that|every)\b",
    re.I | re.ASCII,
)
_FIELD = re.compile(r"[a-z]{3,22}(?:[ -][a-z]{1,22}){0,4}|[\u3400-\u9fff]{2,16}", re.I | re.ASCII)


@dataclass(frozen=True)
class Shortlist:
    purpose: str
    entity: str
    count: int
    site: bool = False
    section: str = ""
    bounds: Rules = ()
    cards: bool = False
    model_tables: bool = False
    pages: int = 1

    @property
    def scope(self) -> str:
        if self.model_tables:
            return "model_tables"
        return "cards" if self.cards else "site" if self.site else "page"

    def _local_prefix(self) -> str:
        prefix = ""
        if self.model_tables:
            prefix = (
                "Combine all model tables on this page. "
                if self.entity.isascii()
                else "合并本页全部型号对照表，"
            )
        elif self.cards:
            prefix = (
                "Compare the cards shown on this page. "
                if self.entity.isascii()
                else "只比较本页显示的卡片，"
            )
        return prefix + self._range_prefix() + self._bound_prefix()

    def _range_prefix(self) -> str:
        if self.pages == 1:
            return ""
        if self.entity.isascii():
            return f"Compare the first {self.pages} pages. "
        return f"比较前 {self.pages} 页，"

    def _bound_prefix(self) -> str:
        if not self.bounds:
            return ""
        english = self.entity.isascii()
        terms = [
            f'"{name}" {op} "{value}"' if op == "=" else f'"{name}" {op} {value}'
            for name, op, value in self.bounds
        ]
        if english:
            return "For rows where " + " and ".join(terms) + ", "
        return "只考虑" + " 且 ".join(terms) + "，"

    def statement(self, classifier: str = "个") -> str:
        if self.entity.isascii():
            prefix = (
                f'In the "{self.section}" section, '
                if self.section
                else "Explore this site. " + self._range_prefix() + self._bound_prefix()
                if self.site
                else self._local_prefix()
            )
            return f"{prefix}{self.purpose}. Shortlist {self.count} {self.entity}. You choose the metric."
        prefix = (
            f"在本页的“{self.section}”部分，"
            if self.section
            else "在站内，" + self._range_prefix() + self._bound_prefix()
            if self.site
            else self._local_prefix()
        )
        return (
            f"{prefix}{self.purpose}，帮我选 {self.count} {classifier}{self.entity}，指标你来定。"
        )

    def propose(self, obj: dict[str, Any]) -> MetricRequest:
        measure, order = obj.get("measure"), obj.get("order")
        ratio = ratio_goal(self.purpose)
        if isinstance(measure, str) and len(measure) <= 46:
            measure = ordinary_words(measure)
        if (
            set(obj) != {"measure", "order"}
            or (self.section != "" and (self.site or not section_name(self.section)))
            or (self.bounds and self.section)
            or (self.cards and (self.site or self.section))
            or (
                self.model_tables
                and (
                    self.site
                    or self.section
                    or self.cards
                    or self.bounds
                    or self.entity.casefold() not in {"models", "型号"}
                )
            )
            or not isinstance(measure, str)
            or len(measure) > 46
            or not _FIELD.fullmatch(measure)
            or (
                _EXTRA.search(
                    without_basis_marker(measure) if comparison_unit(self.purpose) else measure
                )
                and not (mean_preference(self.purpose) and mean_dimension(measure, bare=True))
                # A printed field can itself be named "Average high".
                # Only the proposal accepts this name. The user's goal
                # still cannot request an additional aggregation.
                and not re.fullmatch(
                    r"average (?:(?:high|low)(?: temperature)?|temperature)|平均(?:最高|最低)?(?:气温|温度)",
                    measure,
                    re.I | re.ASCII,
                )
            )
            or measure.casefold()
            in {
                self.entity.casefold(),
                "score",
                "rank",
                "number",
                "value",
                "ranking",
                "data",
                "指标",
                "排名",
                "分数",
                "数值",
            }
            or order not in ("highest", "lowest")
            or (
                (
                    self.scope not in ("page", "site")
                    or bool(self.bounds)
                    or (measure, order) != (ratio.measure, ratio.order)
                )
                if ratio
                else not matches_proposal(self.purpose, measure, order)
            )
        ):
            raise ValueError("one_plain_measure_and_one_order")
        return MetricRequest(
            self.entity,
            measure,
            self.count,
            order == "highest",
            self.site,
            section=self.section,
            bounds=self.bounds,
            purpose=self.purpose,
            pages=self.pages,
        )

    def seal(
        self,
        metric: MetricRequest,
        key: str,
        column: str,
        *,
        notes: tuple[str, ...] = (),
        basis: tuple[int, ...] = (),
        metric_binding: str = "",
        page_cards: bool = False,
        ratio_columns: tuple[str, ...] = (),
    ) -> tuple[str, ...]:
        if page_cards and (self.scope != "page" or self.section):
            raise ValueError("unexpected_card_layout")
        record = (
            self.purpose,
            self.entity,
            metric.measure,
            "page_cards" if page_cards else self.scope,
        )
        evidence: list[object] = [record, metric.token, key, column, *notes]
        if ratio_columns:
            evidence.append({"ratio_columns": ratio_columns})
        if basis:
            evidence.append({"shortlist_basis": basis})
        if metric_binding:
            evidence.append({"metric_binding": metric_binding})
        wire = json.dumps(evidence, ensure_ascii=False)
        return (*record, hashlib.sha256(wire.encode()).hexdigest())


def delegates_measure(text: str) -> bool:
    return isinstance(text, str) and bool(_DELEGATE.search(text))


def split_area(line: str) -> tuple[str, bool]:
    area = re.match(
        r"^(?:在(?:这个网站|本站|站内)(?:查找)?[，,。]\s*|explore this site[.,] )", line, re.I
    )
    if area:
        line = line[area.end() :]
    return line, bool(area)


_CARDS = re.compile(
    r"^(?:(?:只|仅)比较本页(?:当前|已)?显示的卡片[，,。]\s*|compare the cards (?:currently )?shown on this page[.,] )",
    re.I | re.ASCII,
)


def split_card_scope(line: str) -> tuple[str, bool]:
    if m := _CARDS.match(line):
        return line[m.end() :], True
    return line, False


_MODEL_TABLES = re.compile(
    r"^(?:合并本页(?:全部|所有)型号对照表[，,。]\s*|combine all model tables on this page[.,] )",
    re.I | re.ASCII,
)


def split_model_tables(line: str) -> tuple[str, bool]:
    if m := _MODEL_TABLES.match(line):
        return line[m.end() :], True
    return line, False


def shortlist_request(text: str) -> Shortlist | None:
    if not isinstance(text, str) or len(text) > 320 or not delegates_measure(text):
        return None
    clean, pages = ranking_pages(text.strip())
    clean, block = split_model_tables(clean)
    clean, cards = split_card_scope(clean)
    local, prefix = filter_scope(clean)
    if not has_bound(local):
        local, prefix = clean, False
    body, bounds = split_bounds(local)
    if has_bound(local) and (not bounds or clean != " ".join(clean.split())):
        return None
    scoped = split_section(body)
    if not scoped:
        return None
    body, section = scoped
    line, area = split_area(" ".join(body.split()))
    if (area and section) or ((bounds or cards) and (area or section)):
        return None
    if prefix:
        if not bounds or area or section or cards or block:
            return None
        area = True
    match = _ZH.fullmatch(line) or _EN.fullmatch(line)
    if not match:
        return None
    purpose, entity = match["purpose"], match["entity"]
    ratio = ratio_goal(purpose)
    if (ratio and (cards or block or bounds)) or (not ratio and mentions_ratio(purpose)):
        return None
    plain = ratio.filter_words(purpose) if ratio else purpose
    if (
        (pages > 1 and (cards or block or section or ratio or weight_basis(purpose)))
        or purpose != purpose.strip()
        or (
            _EXTRA.search(without_mean_marker(without_basis_marker(plain)))
            and not weight_basis(purpose)
        )
        or mean_preference(plain, entity=entity) == ("", "")
        or (weight_basis(purpose) and (bounds or area or cards or section))
        or (
            block
            and (bounds or area or section or cards or entity.casefold() not in {"models", "型号"})
        )
        or (not ratio and comparison_unit(purpose) is None)
        or _EXTRA.search(entity)
        # 的 is part of the noun 目的地, not a relative clause. Keep
        # checking the entire prefix and any earlier qualification.
        or _INVALID_ENTITY.search(entity.removesuffix("目的地"))
        or delegates_measure(purpose)
    ):
        return None
    s = match["count"]
    count = int(s) if s.isascii() else 2 if s == "两" else "零一二三四五六七八九十".index(s)
    return Shortlist(
        purpose,
        entity,
        count,
        site=area,
        section=section,
        bounds=bounds,
        cards=cards,
        model_tables=block,
        pages=pages,
    )


def purchase_price_preference(note: str) -> bool:
    """Recognize one read-only comparison of acquisition costs.

    'Purchase' is a noun here. Require an entire simple shortlist request,
    with no extra condition, delivery or instruction in either slot.
    """
    if not re.search(r"\bpurchase price\b", note, re.I | re.ASCII):
        return False
    ask = shortlist_request(note)
    return bool(
        ask
        and not (ask.section or ask.site or ask.bounds or ask.cards or ask.model_tables)
        and re.fullmatch(
            r"I (?:prefer|want|need) (?:a |the )?(?:lower|lowest|low) purchase price",
            ask.purpose,
            re.I | re.ASCII,
        )
        and not re.search(
            r"\b(?:purchase|buy|order|pay|checkout|place|book|confirm|bid)\b",
            ask.entity,
            re.I | re.ASCII,
        )
    )
