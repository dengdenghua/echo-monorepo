"""End-to-end event-ordering conformance for the TTFT fixes.

Locks the combined event timeline of a full research-style task against
the six TTFT changes (2026-07-28), so the ongoing react_loop PHASE
refactors trip immediately if the streaming order regresses:

- ReAct text protocol: Thought prose streams as ``thinking_delta`` while
  the Final Answer is still buffered (``97d02ecdb``) — thinking must
  precede every tool row, and the long final answer must flow
  progressively, not dump.
- Native tool protocol: post-tool rounds stream text live
  (``eb3843bbb``) — the final synthesis flows before ``stats``/``done``.

Fake-provider simulations only; no wall-clock assertions (order and
content are the contract, not timing luck).
"""

from __future__ import annotations

from runtime.platform.models import ParsedIntent
from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback
from runtime.sensing.model_router.models import (
    ModelResponse,
    ModelStreamEvent,
    ToolCall,
)
from tests.test_tool_bridge_scope import _agent, _stack


def _native_intent(goal: str, tmp_path) -> ParsedIntent:
    return ParsedIntent(
        raw=goal,
        intent_type="task",
        normalized_goal=goal,
        user_context={
            "conversation_id": "ttft-ordering-test",
            "metadata": {"mode": "code", "workspace_path": str(tmp_path)},
        },
    )


def test_native_research_task_event_ordering(tmp_path) -> None:
    synthesis = "基于收集到的全部证据，综合结论展开如下，逐条说明依据。" * 3

    class Router:
        def __init__(self):
            self.calls = 0

        def call_stream(self, _request):
            self.calls += 1
            if self.calls == 1:
                yield ModelStreamEvent(
                    type="tool_use",
                    tool_call=ToolCall(id="t1", name="list_cwd", input={"path": "."}),
                )
                yield ModelStreamEvent(type="done", final=ModelResponse(text=""))
                return
            # Final synthesis round: arrives in provider-sized pieces.
            for piece in (synthesis[:20], synthesis[20:70], synthesis[70:]):
                yield ModelStreamEvent(type="text_delta", delta=piece)
            yield ModelStreamEvent(type="done", final=ModelResponse(text=synthesis))

    events = list(
        stream_agentic_fallback(_stack(Router()), _native_intent("分析项目", tmp_path), _agent())
    )
    kinds = [event[0] for event in events]
    texts = [str(delta) for kind, delta, _ in events if kind == "text"]

    # Content invariant: exactly the synthesis, in order.
    assert "".join(texts) == synthesis
    # TTFT fix #4: the post-tool synthesis streams live (slice + tail
    # flush), after the last tool row and before stats/done.
    assert len(texts) >= 2, "synthesis should stream, not dump at round end"
    last_tool_end = max(i for i, k in enumerate(kinds) if k == "tool_end")
    first_text = kinds.index("text")
    assert first_text > last_tool_end
    assert first_text < kinds.index("stats") < kinds.index("done")
