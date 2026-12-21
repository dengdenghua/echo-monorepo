"""Small, validated delivery choices for a requested Windows presentation.

The planner sees a collection goal and counts only, never site data, local
filenames, COM objects or a free-form execution language.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .research_contract import Finding, Inquiry, ResearchStop, fingerprint, validate_findings
from .review_checklist import CHECKLIST

SHEET = "data.xlsx"
DOCUMENT = "brief.docx"
PDF = "brief.pdf"
DECK = "brief.pptx"
STANDARD = (SHEET, DOCUMENT, PDF)
SLIDES_FIRST = ("sheet", "slides", "writer")
WRITER_FIRST = ("sheet", "writer", "slides")


def printable_cell(value: str) -> str:
    """Represent an exact pair of regional indicators with its two source letters.

    Some Office PDF exporters lose the low surrogate for each symbol. Keep the
    source string intact in the workbook. Never generalize to other emoji/text.
    """
    if len(value) == 2 and all(0x1F1E6 <= ord(c) <= 0x1F1FF for c in value):
        return "旗帜 " + "".join(chr(ord("A") + ord(c) - 0x1F1E6) for c in value)
    return value or "—"


@dataclass(frozen=True)
class Delivery:
    apps: tuple[str, ...]
    focus: str
    review: bool = False
    # Only the host can project these columns, in the same order as
    # the evidence. They travel with the preview and the recovery key.
    rank_fields: tuple[str, ...] = ()
    # Only new original-order table reports get a grid. This choice is
    # sealed in the preview and the recovery key, never taken from a model.
    source_grid: bool = False
    # A receipt predating balanced continuations must keep the exact old grid.
    continuation_keys: bool = False

    @staticmethod
    def source_table(plan: Inquiry) -> bool:
        return (
            plan.entry_table
            and plan.table_only is True
            and plan.kind == "text"
            and plan.order == "first"
            and len(plan.topics) == 1
            and not plan.full_scan
            and not plan.detail_fields
            and not plan.shortlist
        )

    @staticmethod
    def _rank_fields(plan: Inquiry, focus: str) -> tuple[str, ...]:
        if (
            focus != "count"
            or not plan.shortlist
            or plan.kind != "number"
            or plan.table_mode != "column"
            or len(plan.topics) != 1
            or not plan.rank_column
            or plan.order not in ("lowest", "highest")
            or plan.ratio_columns
            or plan.reduction
            or plan.detail_fields
            or plan.annual_columns
            or plan.card_batch
            or not plan.shortlist_basis
            or len(plan.conditions) > 2
            or (
                plan.conditions
                and (not plan.metric_binding or len(plan.shortlist_bounds) != len(plan.conditions))
            )
        ):
            return ()
        return (plan.topics[0], *(field for field, _, _ in plan.conditions), plan.rank_column)

    @staticmethod
    def choices(plan: Inquiry) -> tuple[str, ...]:
        if plan.reduction:
            return ("leader", "samples")
        if plan.table_mode == "comparison":
            if plan.rank_gap:
                return ("gap",)
            return ("overlap", "count")
        if plan.card_batch and plan.shortlist_basis:
            from .shortlist_evidence import valid_basis

            if valid_basis(plan) and plan.shortlist_basis[0] < plan.shortlist_basis[-3]:
                # Both numbers come from the sealed shortlist, never the model.
                return ("count", "coverage")
        if (
            plan.kind == "number"
            and plan.table_mode == "column"
            and len(plan.topics) == 1
            and plan.rank_column
            and plan.order in ("lowest", "highest")
            and plan.shortlist
            and len(plan.shortlist) == 5
            and plan.shortlist[3] in ("site", "page")
            and not (
                plan.card_batch
                or plan.ratio_columns
                or plan.conditions
                or plan.metric_section
                or plan.rank_omitted
            )
            and len(plan.shortlist_basis) == 1
            and all(
                note
                in (
                    "elapsed",
                    "cell_scale",
                    "series_g",
                    "series_kg",
                    "estimates",
                    "tied",
                    "source_rank",
                )
                for note in plan.shortlist_notes
            )
        ):
            from .shortlist_evidence import valid_basis

            if valid_basis(plan):
                return ("leader", "count")
        if plan.kind != "price":
            return ("count",)
        return ("total", plan.order) if plan.order in ("lowest", "highest") else ("total",)

    @classmethod
    def parse(cls, value: object, plan: Inquiry) -> Delivery:
        if (
            not isinstance(value, dict)
            or set(value) != {"apps", "focus"}
            or not isinstance(value["apps"], list)
        ):
            raise ValueError("choose_app_order_and_focus")
        apps = tuple(value["apps"])
        if apps not in (SLIDES_FIRST, WRITER_FIRST):
            raise ValueError("sheet_first_then_writer_and_slides_each_once")
        choices = cls.choices(plan)
        if value["focus"] not in choices:
            raise ValueError("choose_focus_from_" + "_or_".join(choices))
        return cls(
            apps,
            value["focus"],
            rank_fields=cls._rank_fields(plan, value["focus"]),
            source_grid=cls.source_table(plan),
            continuation_keys=cls.source_table(plan),
        )

    @property
    def files(self) -> tuple[str, ...]:
        office = (SHEET, DECK, DOCUMENT, PDF) if self.apps == SLIDES_FIRST else (*STANDARD, DECK)
        return (*office, CHECKLIST) if self.review else office

    @classmethod
    def from_receipt(cls, value: object, plan: Inquiry) -> Delivery:
        if not isinstance(value, dict):
            raise ValueError("choose_app_order_and_focus")
        if "review" in value and value["review"] is not True:
            raise ValueError("invalid_review_scope")
        # Receipts predating ranked layouts retain their original rendering
        # and digest. Never try a second layout on a verification failure.
        original = cls.parse(
            {
                k: v
                for k, v in value.items()
                if k not in ("review", "rank_fields", "source_grid", "continuation_keys")
            },
            plan,
        )
        fields: tuple[str, ...] = ()
        if "rank_fields" in value:
            if not original.rank_fields or value["rank_fields"] != list(original.rank_fields):
                raise ValueError("changed_rank_fields")
            fields = original.rank_fields
        if "source_grid" in value and (
            not original.source_grid or value["source_grid"] is not True
        ):
            raise ValueError("changed_source_grid")
        if "continuation_keys" in value and (
            "source_grid" not in value or value["continuation_keys"] is not True
        ):
            raise ValueError("changed_continuation_keys")
        return cls(
            original.apps,
            original.focus,
            "review" in value,
            fields,
            "source_grid" in value,
            "continuation_keys" in value,
        )

    def data(self) -> dict[str, Any]:
        return {
            "apps": list(self.apps),
            "focus": self.focus,
            **({"review": True} if self.review else {}),
            **({"rank_fields": list(self.rank_fields)} if self.rank_fields else {}),
            **({"source_grid": True} if self.source_grid else {}),
            **({"continuation_keys": True} if self.continuation_keys else {}),
        }

    def check(self, plan: Inquiry) -> None:
        try:
            if (
                type(self.review) is not bool
                or type(self.source_grid) is not bool
                or type(self.continuation_keys) is not bool
            ):
                raise ValueError("invalid_review_scope")
            if (
                not isinstance(self.rank_fields, tuple)
                or Delivery.from_receipt(self.data(), plan) != self
            ):
                raise ValueError("changed_rank_fields")
        except ValueError as exc:
            raise ResearchStop("invalid_delivery_plan", "verification_failed") from exc


def preview_digest(plan: dict[str, Any], evidence: str, delivery: dict[str, Any] | None) -> str:
    return fingerprint([plan, evidence, delivery])


@dataclass(frozen=True, repr=False)
class ReportPreview:
    """Immutable in-process data, never reconstructed from model or chat text."""

    plan: Inquiry
    rows: tuple[Finding, ...]
    delivery: Delivery | None
    digest: str

    @classmethod
    def capture(
        cls, plan: Inquiry, rows: list[Finding], delivery: Delivery | None, evidence: str
    ) -> ReportPreview:
        value = preview_digest(plan.as_dict(), evidence, delivery.data() if delivery else None)
        return cls(plan, tuple(rows), delivery, value)

    def check(self) -> None:
        evidence = validate_findings(self.plan, list(self.rows))
        if self.delivery is not None:
            self.delivery.check(self.plan)
        if self != self.capture(self.plan, list(self.rows), self.delivery, evidence):
            raise ResearchStop("report_preview_changed", "verification_failed")


@dataclass(frozen=True)
class PreviewRevision:
    """One in-memory comparison. Store positions only, never retired source text."""

    changed: int
    previous_positions: tuple[int, ...] = ()
    modified: tuple[int, ...] = ()
    reissued: bool = False
    compared: bool = False

    @classmethod
    def repeat(cls, previous: ReportPreview | None, current: ReportPreview) -> PreviewRevision:
        """Compare displayed rows only when two independent plans agree."""
        renewed = cls(0, reissued=True)
        if not isinstance(previous, ReportPreview) or not isinstance(current, ReportPreview):
            return renewed
        plan = current.plan
        if (
            previous.plan != plan
            or not plan.shortlist
            or plan.table_mode != "column"
            or not plan.rank_column
            or len(plan.topics) != 1
            or plan.pages != 1
            or not current.rows
            or len(previous.rows) != len(current.rows)
            or "linked" in plan.shortlist_notes
        ):
            return renewed
        # Titles and names alone never imply the same table or unit.
        signatures = {
            (row.source, tuple(k for k, _ in row.fields)) for row in (*previous.rows, *current.rows)
        }
        if len(signatures) != 1:
            return renewed
        try:
            previous.check()
            current.check()
        except (ValueError, ResearchStop):
            return renewed
        comparison = cls.between(previous, plan, list(current.rows))
        return cls(
            comparison.changed,
            comparison.previous_positions,
            comparison.modified,
            reissued=True,
            compared=True,
        )

    @staticmethod
    def subject(plan: Inquiry, row: Finding) -> str:
        values = [v for h, v in row.fields if h.casefold() == plan.topics[0].casefold()]
        return values[0] if len(values) == 1 else ""

    @classmethod
    def between(
        cls, previous: ReportPreview, plan: Inquiry, rows: list[Finding]
    ) -> PreviewRevision:
        if len(previous.rows) != len(rows):
            raise ResearchStop("report_preview_changed", "verification_failed")
        changed = sum(a != b for a, b in zip(previous.rows, rows, strict=True))
        if (
            not changed
            or plan.topics != previous.plan.topics
            or "linked" in plan.shortlist_notes + previous.plan.shortlist_notes
        ):
            return cls(changed)
        old = [cls.subject(previous.plan, row) for row in previous.rows]
        new = [cls.subject(plan, row) for row in rows]
        # An alias, case-only rename, or duplicate gives no reliable correspondence.
        if (
            not all(old + new)
            or len(set(old)) != len(old)
            or len(set(new)) != len(new)
            or len({v.casefold() for v in old + new}) != len(set(old + new))
        ):
            return cls(changed)
        ranks = {name: i for i, name in enumerate(old, 1)}
        positions = tuple(ranks.get(v, 0) for v in new)
        modified = tuple(
            i
            for i, pos in enumerate(positions, 1)
            if pos and rows[i - 1].fields != previous.rows[pos - 1].fields
        )
        return cls(changed, positions, modified)
