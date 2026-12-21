"""Visibility checks for the generated, text-only Office report pages.

Use the same page stream as text extraction. Inspect every text-showing
operation, including multiple positions coalesced into one extracted line.
This is a conservative geometry check, not a general-purpose PDF renderer.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from math import hypot, isfinite
from typing import Any

from .research_contract import ResearchStop

_Box = tuple[float, float, float, float]
_END_PATH = {b"n", b"S", b"s", b"f", b"F", b"f*", b"B", b"B*", b"b", b"b*"}


def _require(ok: bool, code: str = "pdf_text_layout") -> None:
    if not ok:
        raise ResearchStop(code, "verification_failed")


def _intersect(a: _Box, b: _Box) -> _Box:
    return max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])


def _vector(c: list[float], x: float, y: float) -> tuple[float, float]:
    return c[0] * x + c[2] * y, c[1] * x + c[3] * y


def _rectangle(c: list[float], args: list[Any]) -> _Box:
    x, y, w, h = map(float, args)
    corners = [_vector(c, a, b) for a in (x, x + w) for b in (y, y + h)]
    xs, ys = zip(*corners, strict=True)
    return min(xs) + c[4], min(ys) + c[5], max(xs) + c[4], max(ys) + c[5]


@dataclass(slots=True)
class _Paint:
    clip: _Box | None
    size: float = 0
    rise: float = 0
    horizontal: float = 1
    mode: float = 0
    fill: float = 1
    stroke: float = 1

    def check(self, c: list[float], m: list[float], unit: float) -> None:
        visible = (
            self.mode in (0, 2)
            and 0 < self.fill <= 1
            or self.mode in (1, 2)
            and 0 < self.stroke <= 1
        )
        _require(visible, "pdf_invisible_text")
        if self.clip is None:
            raise ResearchStop("pdf_clip_unverified", "verification_failed")
        # Map the baseline and the vertical and horizontal font vectors
        # through both matrices. WPS commonly uses 0.05 scaling and flips Y.
        dx, dy = _vector(c, m[0], m[1])
        vx, vy = _vector(c, m[2], m[3])
        x, y = _vector(c, m[4], m[5])
        x += c[4] + vx * self.rise
        y += c[5] + vy * self.rise
        length = hypot(dx, dy)
        _require(isfinite(length) and length > 0, "pdf_tiny_text")
        width = length * self.size * self.horizontal
        # The vertical span perpendicular to the baseline catches text
        # flattened by skew even if both vector lengths are large.
        height = abs(dx * vy - dy * vx) * self.size / length
        _require(all(isfinite(v) for v in (x, y, width, height)))
        # Even the smallest captions use 8pt in these templates. Permit
        # normal font substitution while disallowing collapsed text.
        _require(min(width, height) * unit >= 4, "pdf_tiny_text")
        left, bottom, right, top = self.clip
        _require(
            left <= x and x + 0.125 * width <= right and bottom <= y and y + 0.5 * height <= top,
            "pdf_text_outside_page",
        )


def report_page_text(page: Any) -> str:
    """Check the actual printable viewport and local rectangular text clips."""

    def bounds(box: Any) -> _Box:
        a, b, c, d = map(float, box)
        _require(all(isfinite(v) for v in (a, b, c, d)) and a < c and b < d)
        return a, b, c, d

    unit = float(page.user_unit)
    _require(isfinite(unit) and unit > 0)
    state = _Paint(_intersect(bounds(page.mediabox), bounds(page.cropbox)))
    resources = page["/Resources"]
    stack: list[_Paint] = []
    rect: _Box | None = None
    complex_path = False
    checked = 0

    def observe(op: bytes, args: list[Any], c: list[float], m: list[float]) -> None:
        nonlocal state, rect, complex_path, checked
        if op == b"q":
            stack.append(replace(state))
        elif op == b"Q":
            _require(bool(stack))
            state = stack.pop()
        elif op == b"re":
            complex_path |= rect is not None or bool(c[1] or c[2])
            rect = _rectangle(c, args)
        elif op in (b"m", b"l", b"c", b"v", b"y"):
            complex_path = True
        elif op in (b"W", b"W*"):
            # Unknown paths may clip arbitrary glyphs. A later restore
            # still reinstates the previous clip for subsequent text.
            state.clip = (
                _intersect(state.clip, rect) if state.clip and rect and not complex_path else None
            )
        elif op in _END_PATH:
            rect = None
            complex_path = False
        elif op == b"gs":
            style = resources["/ExtGState"][args[0]]
            state.fill = float(style.get("/ca", state.fill))
            state.stroke = float(style.get("/CA", state.stroke))
        elif op == b"Tf":
            state.size = float(args[1])
        elif op == b"Tr":
            state.mode = float(args[0])
        elif op == b"Ts":
            state.rise = float(args[0])
        elif op == b"Tz":
            state.horizontal = float(args[0]) / 100
        elif op in (b"Tj", b"TJ", b"'", b'"'):
            state.check(c, m, unit)
            checked += 1

    try:
        text = str(page.extract_text(visitor_operand_before=observe))
    except (IndexError, TypeError, KeyError, ValueError, OverflowError) as exc:
        raise ResearchStop("pdf_text_layout", "verification_failed") from exc
    _require(not stack and (checked > 0 or not text.strip()))
    return text
