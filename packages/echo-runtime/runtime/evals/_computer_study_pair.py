"""Compare planning decisions in an isolated, fixed public trial.

Only the selected planner's data-only JSON calls can go to stdin. The normal
loopback model still has to select the tools in every gateway turn. Neither
wire credentials, the evaluation reference nor any native call is relayed.
"""

from __future__ import annotations

import hashlib
import json
import sys
import time
from typing import Any

from runtime.execution.misc import spoken_recommendation as spoken
from runtime.execution.suckers import browser_metric_bounds as bounds
from runtime.execution.suckers import browser_research_metrics as metrics
from runtime.execution.suckers import browser_research_model as research
from runtime.execution.suckers import browser_study_guide as guide
from runtime.execution.suckers import browser_study_sections as sections
from runtime.execution.suckers import research_shortlist as shortlist
from runtime.execution.suckers import shortlist_duration as elapsed
from runtime.execution.suckers import shortlist_optics as optics
from runtime.execution.suckers import shortlist_preferences as preferences
from runtime.execution.suckers import shortlist_ratio as ratio
from runtime.platform.models.llm import ModelRequest, ModelResponse
from runtime.sensing.model_router.openai_router import OpenAIModelRouter

_GUIDE = {
    name: getattr(guide, name)
    for name in (
        "CONCEPT_PROMPT",
        "_EQUIVALENT",
        "_SINGLE",
        "_OUTCOMES",
        "_IN_CONTEXT",
        "_OBJECT_PHRASE",
        "_EXTEND",
        "_ORDER",
        "_EXACT",
        "_RELATED",
        "_REFERENCE",
        "_BILINGUAL",
        "_TRANSLATED_STEP",
        "_NATIVE",
        "_ALIGN_PART",
        "_AUDIT",
    )
}
_PROMPTS = {
    **_GUIDE,
    **{
        name: getattr(sections, name)
        for name in ("_PICK", "_CHECK", "_PRACTICAL", "_SETUP", "_TUTORIAL_PART", "_FOUNDATION")
    },
}
for _n in range(2, 6):
    _slots = ",".join(f'"{chr(65 + i)}"' for i in range(_n))
    _PROMPTS[f"group_{_n}"] = guide._GROUP.replace("$count", str(_n)).replace("$slots", _slots)


# Only prompts used by the bounded, public shortlist protocol. All other
# model calls (including tool selection and the gateway) stay on loopback.
_SHORTLIST = {
    "preference": spoken.OUTLINE,
    "quote_again": spoken.REQUOTE,
    "leading_preference": spoken._LEADING_OUTLINE,
    "leading_quote": spoken._LEADING_REQUOTE,
    "topic_first": spoken._TOPIC_FIRST,
    "topic_again": spoken._TOPIC_AGAIN,
    "counted_action": shortlist._COUNTED_EVENT,
    "counted_choice": shortlist._EVENT_CHECK,
    "proposal": shortlist.PURPOSE,
    "elapsed_proposal": elapsed.PROPOSE,
    "elapsed_column": elapsed.SELECT,
    **{
        "measure_" + name.lstrip("_").lower(): getattr(preferences, name)
        for name in (
            "_AREA_PROMPT",
            "_COUNT_PROMPT",
            "_DISTANCE_PROMPT",
            "_TERRAIN_PROMPT",
            "COUNT_MENU",
            "COUNT_ATTRIBUTE",
            "YEAR_PROMPT",
            "YEAR_MENU",
            "YEAR_ATTRIBUTE",
        )
    },
    **{
        "unit_" + unit: shortlist._UNIT_FIELD.replace("UNIT", unit)
        for unit in ("class", "night", "year", "month", "serving")
    },
    "ratio_count": ratio.COUNTS,
    "ratio_count_retry": ratio.RETRY_COUNTS,
    "ratio_proposal": ratio.PROPOSE,
    "ratio_retry": ratio.RETRY,
    "ratio_select": ratio._SELECT,
    "ratio_bind": ratio._BIND,
    "ratio_units": ratio._BIND_UNITS,
    "ratio_raw_counts": ratio._BIND_COUNTS,
    "ratio_check": ratio._RESELECT,
    "clarify_extent": shortlist._EXTENT,
    "recheck_field": shortlist._ENGLISH_FIELDS + shortlist._RECONCILE,
    "collect": research._COLLECT,
    "confirm_headers": research._BOUND_COLLECTION,
    "filter_header": bounds._PICK,
    "product_header": shortlist._PRODUCT_ID,
    "product_name_over_code": shortlist._PRODUCT_WITH_CODE,
    "translate_product_noun": shortlist._TRANSLATE_NOUN,
    "product_translation": shortlist._PRODUCT_TRANSLATION,
    "repeat_model": shortlist._REQUOTED_ZH,
    "ratio_item": ratio.RETRY_EACH,
    "optics_proposal": optics.PROPOSE,
    "optics_menu": optics.MENU,
    "optics_verify": optics.CHECK,
    "menu_return": research._MENU + ' Use {"back":true} to leave a wrong branch.',
    **{
        "proposal_" + unit.replace(" ", "_"): shortlist.REFINE.replace("UNIT", unit)
        for unit in (
            "one item",
            "each class",
            "each night",
            "each serving",
            "each year",
            "each month",
        )
    },
    **{
        name: getattr(shortlist, name)
        for name in (
            "_RECONCILE",
            "_RAIN_MENU",
            "_MEAN",
            "_MEAN_RETRY",
            "_MEAN_MENU",
            "_MEAN_CHECK",
            "_RAIN_PREFERENCE",
            "_RAIN_RETRY",
            "_RAIN_ATTRIBUTE",
            "_RAIN_CONTRAST",
            "_INDEPENDENT",
            "_EXPAND",
            "_PREFERENCE",
            "_BODY_PROPERTY",
            "_BODY_PROPOSE",
            "_BODY_MENU",
            "_YEAR_PROPERTY",
            "_ZH_SPEC",
            "_ZH_SPEC_MENU",
            "_ALTERNATE_NAMES",
            "_ATTRIBUTE",
            "_CONTRAST",
            "_EXPERIENCE",
            "_SPACE",
            "_PHYSICAL",
            "_LOAD_CHOICE",
            "_OBJECT_HEADERS",
            "_OBJECT_CHINESE",
            "_ROW_NOUN",
            "_ROW_TRANSLATION",
        )
    },
    **{
        "words" + name: getattr(metrics, name)
        for name in ("_WORDS", "_RETRY_WORDS", "_ENTITY_ONLY", "_BACK_EN", "_BACK_ZH", "_GLOSSARY")
    },
    **{
        "literal" + name: getattr(bounds, name)
        for name in ("_IN_ENGLISH", "_IN_CHINESE", "_WITH_SUBJECT")
    },
    **{
        "directory" + name: getattr(research, name)
        for name in (
            "_REFERENCE_EN",
            "_REFERENCE_ZH",
            "_CONCEPTS_ZH",
            "_TOPICS_ZH",
            "_TOPICS_EN",
            "_SUBJECT_ZH",
            "_SUBJECT_EN",
            "_FIELD_PAIR_ZH",
            "_FIELD_PAIR_EN",
            "_ENTITY_ZH",
            "_ENTITY_EN",
            "_CATEGORY_ZH",
            "_RELATED_ZH",
            "_CANDIDATES",
            "_DISCLOSE",
            "_SECTION",
            "_CATEGORY",
            "_VISIT",
            "_MENU",
            "_TABLE_DIRECTORY",
            "_PURPOSE_PAGE",
            "_DIR_TARGET",
            "_TABLE_VIEW",
            "_TAB_FIRST_ZH",
            "_TAB_FIRST_EN",
            "_TAB_REFERENCE",
            "_TAB_OTHER_ZH",
            "_TAB_OTHER_EN",
            "_TAB_NUMBER",
            "_TAB_EXACT",
        )
    },
}


_LOOKUP = {
    key: prompt
    for key, prompt in _SHORTLIST.items()
    if (
        key.startswith("directory_")
        and key not in {"directory_TABLE_DIRECTORY", "directory_PURPOSE_PAGE"}
    )
    or key == "collect"
}
_LOOKUP.update(
    directory_VISIT_FIELDS=research._VISIT_FIELDS,
    directory_VISIT_PAIRED_CAPTION=research._VISIT_PAIRED_CAPTION,
    directory_VISIT_RELATED_CAPTION=research._VISIT_RELATED_CAPTION,
    directory_BROWSE_INDEX=research._BROWSE_INDEX,
    directory_CATALOGUE_TITLE=research._CATALOGUE_TITLE,
    directory_SHELF=research._SHELF,
    directory_INDEX_SUBJECT=research._INDEX_SUBJECT,
    directory_SHELF_ID=research._SHELF_ID,
    directory_ENGLISH_EDITION=research._ENGLISH_EDITION,
    directory_ARCHIVE=research._ARCHIVE,
    directory_SECTION_REFERENCE=research._SECTION_REFERENCE,
    directory_NEARBY_TOOLS=research._NEARBY_TOOLS,
    directory_LANGUAGE_MENU=research._LANGUAGE_MENU,
    directory_LOCAL_EDITION=research._LOCAL_EDITION,
    directory_FIELD_CATEGORY=research._FIELD_CATEGORY,
    directory_CHILD_INDEX_ZH=research._CHILD_INDEX_ZH,
    directory_MENU_BACK=research._MENU_BACK,
    directory_MENU_NUMBER=research._MENU_NUMBER,
    directory_ARTICLE_TOPICS=research._ARTICLE_TOPICS,
    directory_ARTICLE_LINK=research._ARTICLE_LINK,
    directory_GUIDE_LINK=research._GUIDE_LINK,
    directory_TABLE_DIRECTORY=research._TABLE_DIRECTORY,
    directory_COLUMN_PAGES=research._COLUMN_PAGES,
    directory_COMPONENT_SUBJECT=research._COMPONENT_SUBJECT,
    directory_VISIT_COMPONENT=research._VISIT_COMPONENT,
    directory_FIELD_SUBJECT=research._FIELD_SUBJECT,
    directory_HEADING_SYNONYM=research._HEADING_SYNONYM,
    directory_MANUAL_CHILD=research._MANUAL_CHILD,
    directory_COLLECTION_LINK=research._COLLECTION_LINK,
    directory_GLOSSARY=research._GLOSSARY,
    directory_INSPECT_INDEX=research._INSPECT_INDEX,
    directory_COLLECTION_TOPIC=research._COLLECTION_TOPIC,
    directory_CHILD_INDEX=research._CHILD_INDEX,
    directory_CHILD_NUMBER=research._CHILD_NUMBER,
    directory_TAB_COLUMN=research._TAB_COLUMN,
    locate_column=research._locate_table("column", ranked=False),
)


def pair_kind(cases: tuple[str, ...]) -> str:
    """Return a protocol only for an individual, compiled-in public case."""
    from ._research_grade import (
        PUBLIC_CHAT_CASES,
        PUBLIC_COLUMN_ROUTES,
        PUBLIC_RECOMMENDATIONS,
        PUBLIC_SECTIONS,
        SPOKEN_PAIRS,
    )

    if len(cases) == 1:
        if any(c.key == cases[0] for c in PUBLIC_COLUMN_ROUTES):
            return "lookup"
        if any(c.key == cases[0] for c in PUBLIC_SECTIONS):
            return "study"
        if any(
            c.key == cases[0] for c in PUBLIC_RECOMMENDATIONS + PUBLIC_CHAT_CASES + SPOKEN_PAIRS
        ):
            return "recommendation"
    return ""


def _stage(request: ModelRequest, protocol: str) -> str:
    if (
        request.tools
        or request.images_b64
        or request.require_tool_use
        or len(request.messages) != 2
        or [m.role for m in request.messages] != ["system", "user"]
        or any(not isinstance(m.content, str) for m in request.messages)
    ):
        return ""
    prompt = request.messages[0].content
    if not isinstance(prompt, str):
        return ""
    if protocol == "lookup":
        return next((key for key, value in _LOOKUP.items() if value == prompt), "")
    if prompt in (research._DELIVERY, research._DELIVERY_CARDS):
        return "delivery"
    allowed = _SHORTLIST if protocol == "recommendation" else _PROMPTS
    return next((key for key, value in allowed.items() if value == prompt), "")


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf8")).hexdigest()


class StudyPairRouter(OpenAIModelRouter):
    """Select the comparison input only inside the explicit test command."""

    def __init__(self, *, terminal: bool = False, protocol: str = "study", **kwargs: Any) -> None:
        if protocol not in ("study", "recommendation", "lookup"):
            raise ValueError("no fixed public planner case")
        self.protocol = protocol
        super().__init__(**kwargs)
        self.terminal = terminal
        self.turns: list[dict[str, Any]] = []

    def call(self, request: ModelRequest) -> ModelResponse:
        stage = _stage(request, self.protocol)
        if not stage:
            return super().call(request)
        instruction, data = (str(m.content) for m in request.messages)
        payload = json.loads(data)
        if not isinstance(payload, dict):
            raise ValueError("expected the planner object")
        question = json.dumps(
            {
                "stage": stage,
                "instruction": instruction,
                "data": payload,
                "budget": request.max_tokens,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        start = time.perf_counter()
        if self.terminal:
            if len(question) > 16000 or any(0x7F <= ord(c) <= 0x9F for c in question):
                raise ValueError("comparison input exceeds limit")
            print("study-input " + question, flush=True)
            line = sys.stdin.readline(4097)
            if line and not line.endswith("\n"):
                raise ValueError("incomplete comparison reply")
            if not line or len(line) > 4096:
                raise ValueError("one bounded line required")
            # Pass through invalid proposals too. Only the real planner can retry.
            answer = ModelResponse(text=line.strip())
        else:
            answer = super().call(request)
        self.turns.append(
            {
                "stage": stage,
                "question_sha256": _digest(question),
                "answer_sha256": _digest(answer.text),
                "duration_ms": round((time.perf_counter() - start) * 1000),
            }
        )
        return answer

    def summary(self, item: dict[str, Any]) -> dict[str, Any]:
        selection = (item.get("native") or {}).get("selection_calls")
        totals = item.get("model_calls")
        complete = bool(
            self.turns
            and type(selection) is int
            and selection > 0
            and type(totals) is int
            and totals == len(self.turns) + selection
        )
        return {
            "planner": "stdin" if self.terminal else "loopback",
            "protocol": self.protocol,
            "complete": complete,
            "decisions": self.turns,
        }
