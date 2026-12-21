"""A read-only first model pass over an already permitted automation catalog.

The decision carries no arguments, URL, output path or grant. The caller
must use the original goal and original ToolSpec for parameter generation,
then enforce its normal execution boundary before any action.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from runtime.execution.misc.computer_evidence import RESEARCH_TOOLS
from runtime.execution.suckers.computer_decision import complete_decision
from runtime.platform.models.llm import Message, ModelRequest, ModelRouter, ToolSpec
from runtime.safety.privacy import require_local_router

# Static descriptions of outputs, independent of the request or its domain.
# Two operations previously both looked like "extract" to small models.
# Separate CSS matches on an agent page from the main text of an active tab.
_LABELS = {
    "browser_extract": "browser_css_selector",
    "live_browser_extract": "live_browser_main_text",
}
_WORKFLOWS = frozenset(
    {"browser_research", "browser_office_report", "computer_use_loop", "browser_verified_task"}
)
_OUTPUTS = {
    "browser_office_report": "多步交付 | XLSX + DOCX + PDF via WPS / Office | Collect at URL then save office files to folder",
    "browser_research": "结构化数据 | 提取表格行和列、采集多个网页栏目、整理商品和价格，返回结果。Structured data in chat: selected rows, tables, lists, ranked entries.",
    "browser_find": "Single step | literal keyword snippets; cannot collect data, table rows or records",
    "browser_verified_task": "Multi-step | web form submission or UI interaction with known controls",
    "browser_extract": "通过 CSS 选择器匹配 | CSS selector only",
    "browser_screenshot": "Screenshot of browser page",
    "browser_get": "Full page text and title from URL | 网页标题和完整正文",
    "browser_navigate": "Final URL and HTTP status only",
    "browser_click": "Single step | click one CSS selector and end without extracting any data",
    "computer_list_windows": "List open OS windows and their titles | 电脑上所有顶层窗口、应用清单",
    "computer_use_loop": "General desktop workflow: mouse and keyboard actions with visual feedback and verification.",
}

_SELECT = (
    "Classify the user's intended final deliverable. Consider the LAST sentence, not just the first verb. \n"
    "When a user asks to find, compare or return a collection (e.g., product records or rows), the deliverable is structured data. When they also request output files, the deliverable is files. Single browser actions can only deliver one simple result. \n"
    'Choose ONLY the tool that returns that deliverable. Never execute or provide parameters. Respond with exactly {"tool":"exact_name"} or {"tool":null} for unsupported.'
)
_CLASSIFY = (
    "\nWhich ONE catalog tool returns the requested result? Multi-step tasks require end-to-end tools. "
    "Read the last sentence: if files are requested the tool must create files. "
    "If the result is selected rows or records pick structured data in chat. "
    "Full text with title is not CSS. "
    "CSS matching requires an actual selector. "
    '需要多条数据、列表、表格行、比价时要能返回结构化数据或文档，不能只打开或点击。Only respond with {"tool":"exact_name"}.'
)


_CHECK_RECORDS = """Decide only what the customer wants as the FINAL output. Read to the end, including any instruction after finding a page or searching an index.
If they ask to extract table rows or a list of data with values, compare items, or rank records, return {"records":true}. Finding the right page first does not change the answer.
For a title, URL, status, click, screenshot, CSS selector match, literal keyword snippets or full text alone, return {"records":false}.
先找到网页或栏目、再取前几行或保留表格列，也要返回 true。只找关键词、查看网页或按 CSS 取文本，返回 false。
Do not act. Output only the JSON object with a boolean."""
_READ_STEPS = frozenset({"browser_get", "browser_find", "browser_extract", "browser_navigate"})


@dataclass(frozen=True)
class AutomationChoice:
    name: str | None
    input_tokens: int
    output_tokens: int
    reviewed_step: str | None = None

    @property
    def model_calls(self) -> int:
        return 2 if self.reviewed_step else 1


def compact_catalog(specs: Sequence[ToolSpec]) -> list[list[str]]:
    """One entry per permitted tool, independent of user text, URL or supplied examples."""
    names = {s.name for s in specs}
    labels = {_LABELS.get(n, n) for n in names}
    if not specs or len(names) != len(specs) or len(labels) != len(specs) or len(names) > 96:
        raise ValueError("invalid_automation_catalog")
    return [
        [_LABELS.get(s.name, s.name), _OUTPUTS.get(s.name, " ".join(s.description.split())[:64])]
        for s in sorted(specs, key=lambda item: (item.name in _WORKFLOWS, item.name))
    ]


def _unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate_key")
    return obj


def classification_request(
    model: str, specs: Sequence[ToolSpec], prompt: str, *, system_provider: str = "openai"
) -> ModelRequest:
    """A text-only catalogue vote has neither tools nor execution parameters."""
    if not prompt.strip() or len(prompt) > 3000:
        raise ValueError("automation_plan_unavailable")
    candidates = compact_catalog(specs)
    return ModelRequest(
        model=model,
        system_provider=system_provider,
        temperature=0.0,
        max_tokens=64,
        messages=[
            Message(
                role="system",
                content=_SELECT
                + "\nCatalog\n"
                + json.dumps(candidates, ensure_ascii=False, separators=(",", ":")),
            ),
            Message(
                role="user",
                content=json.dumps({"customer_request": prompt}, ensure_ascii=False) + _CLASSIFY,
            ),
        ],
    )


def classified_tool(specs: Sequence[ToolSpec], text: str) -> str | None:
    by_label = {_LABELS.get(s.name, s.name): s.name for s in specs}
    if len(by_label) != len(specs) or not isinstance(text, str) or len(text) > 1024:
        return None
    try:
        value = json.loads(text, object_pairs_hook=_unique_object)
    except (ValueError, TypeError, RecursionError):
        return None
    if not isinstance(value, dict) or set(value) != {"tool"} or not isinstance(value["tool"], str):
        return None
    return by_label.get(value["tool"])


def choose_automation_tool(
    router: ModelRouter,
    model: str,
    specs: Sequence[ToolSpec],
    prompt: str,
    *,
    system_provider: str = "openai",
    cancelled: Callable[[], bool] = lambda: False,
    review_read: bool = False,
) -> AutomationChoice:
    if cancelled():
        raise ValueError("automation_plan_unavailable")
    request = classification_request(model, specs, prompt, system_provider=system_provider)
    require_local_router(router, model)
    response = router.call(request)
    if cancelled():
        raise ValueError("automation_plan_cancelled")
    name = classified_tool(specs, response.text) if complete_decision(response) else None
    if not (
        review_read and name in _READ_STEPS and any(s.name == "browser_research" for s in specs)
    ):
        return AutomationChoice(name, response.input_tokens, response.output_tokens)

    # A single browser read may be only a prerequisite for a collection.
    # Check the output contract separately. The only alternative is another
    # read-only tool, never a write, a live tab or a desktop action.
    require_local_router(router, model)
    check = router.call(
        ModelRequest(
            model=model,
            system_provider=system_provider,
            temperature=0.0,
            max_tokens=24,
            messages=[
                Message(role="system", content=_CHECK_RECORDS),
                Message(role="user", content=json.dumps({"request": prompt}, ensure_ascii=False)),
            ],
        )
    )
    if cancelled():
        raise ValueError("automation_plan_cancelled")
    reviewed = None
    if complete_decision(check):
        try:
            answer = json.loads(check.text, object_pairs_hook=_unique_object)
        except (ValueError, TypeError, RecursionError):
            answer = None
        if (
            isinstance(answer, dict)
            and set(answer) == {"records"}
            and type(answer["records"]) is bool
        ):
            reviewed = "browser_research" if answer["records"] else name
    return AutomationChoice(
        reviewed,
        response.input_tokens + check.input_tokens,
        response.output_tokens + check.output_tokens,
        name,
    )


def argument_request(
    model: str,
    specs: Sequence[ToolSpec],
    choice: AutomationChoice,
    prompt: str,
    *,
    system_provider: str = "openai",
    previous: str = "",
) -> ModelRequest:
    """Return an optional native-call request. Its answer is an untrusted proposal."""
    selected = [s for s in specs if s.name == choice.name]
    if not choice.name or len(selected) != 1 or not prompt.strip():
        raise ValueError("no_automation_choice")
    if choice.name in RESEARCH_TOOLS:
        from runtime.execution.suckers.research_intent import bind_presentation_scope

        # Separate the two mutually exclusive protocols. Do not prefill the
        # URL, task wording, office suite or output path in either protocol.
        spec = selected[0].model_copy(deep=True)
        props = spec.input_schema.get("properties", {})
        if not previous:
            props.pop("resume", None)
        elif isinstance(props.get("resume"), dict):
            props["resume"]["enum"] = ["last"]
            required = spec.input_schema.setdefault("required", [])
            if "resume" not in required:
                required.append("resume")
        bind_presentation_scope(spec.input_schema, previous or prompt)
        selected = [spec]
    system = (
        "Propose a single call to the function you selected only if it matches the complete task. "
        "Use the user's exact URL and literal argument values. Copy the original task wording into "
        "goal, excluding the URL and any file delivery instructions. Preserve all numbers, names, "
        "punctuation and ordering. Omit optional parameters unless requested. "
        "Do not invent missing inputs. If the tool does not fit, decline."
    )
    history = []
    if previous:
        system += " This is an interrupted task. Reuse the original inputs, adding resume='last' if supported."
        if choice.name in RESEARCH_TOOLS and "resume" in props:
            system += (
                " Treat the original request as two parts: (A) public collection, (B) local delivery."
                " goal must match (A) verbatim excluding URL. Never translate or include (B)."
                " Set resume to last."
            )
        history = [
            Message(role="user", content=previous),
            Message(role="assistant", content="操作已中断，已有核验记录，尚未交付。"),
        ]
    return ModelRequest(
        model=model,
        system_provider=system_provider,
        temperature=0.0,
        max_tokens=512,
        messages=[
            Message(role="system", content=system),
            *history,
            Message(role="user", content=prompt),
        ],
        tools=selected,
    )
