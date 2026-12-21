"""Opt-in Windows UIA survey. Never fall back to pixels or a guessed application."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from runtime.execution.misc.desktop_survey import survey_titles

from .computer_som import normalize_grounder_action
from .computer_survey_decisions import choose_export, inspection_order, match_files
from .computer_table_dialogs import TableDialogs, format_fingerprint, table_formats
from .computer_use_guard import control_identity
from .computer_workflow import FileWorkflow

Controls = list[dict[str, Any]]
Windows = dict[str, tuple[int, int]]
Cancel = Callable[[], bool]


class InspectionFailure(ValueError):
    """Only local, fixed failure codes may reach the conversation."""

    def __init__(self, code: str):
        self.code = (
            code
            if code
            in {
                "desktop_survey_incomplete",
                "desktop_survey_ambiguous",
                "desktop_survey_missing",
                "desktop_survey_changed",
                "desktop_survey_undecided",
            }
            else "desktop_survey_incomplete"
        )
        super().__init__(self.code)


@dataclass
class WindowSurvey:
    flow: FileWorkflow
    names: tuple[str, ...]
    tables: TableDialogs | None
    route: list[str] = field(default_factory=list)
    offers: dict[str, dict[str, str]] = field(default_factory=dict)
    owners: dict[str, str] = field(default_factory=dict)
    chosen: str = ""

    @classmethod
    def begin(cls, flow: FileWorkflow, tables: TableDialogs | None) -> WindowSurvey | None:
        names = survey_titles(flow.goal)
        if not names:
            return None
        if flow.mode != "model" or flow.started is None:
            raise ValueError("inspection needs a model plan for newly authorized files")
        return cls(flow, names, tables)

    def _pending(self) -> tuple[str, ...]:
        return tuple(
            self.flow.outputs[i - 1].path for i in self.flow.order if i not in self.flow.confirmed
        )

    def _title(self, options: Windows) -> str:
        if set(options) != set(self.names) or not self.flow.check_windows(options):
            raise InspectionFailure("desktop_survey_changed")
        return next((name for name in self.names if options[name] == self.flow.active_window), "")

    def _controls(self, controls: Controls) -> tuple[dict[str, str], dict[str, dict[str, Any]]]:
        if not controls or any(c.get("is_password") for c in controls):
            raise InspectionFailure("desktop_survey_incomplete")
        pending = self._pending()
        declared = {p.casefold(): p for p in pending}
        incoming = (
            {self.flow.outputs[i - 1].path for i in self.flow.row_rules} if self.tables else set()
        )
        choices: dict[str, str] = {}
        buttons = {}
        for c in controls:
            if c.get("control_type") not in ("Button", "ButtonControl"):
                continue
            key, dialog = self.flow._output_command({**c, "enabled": True, "offscreen": False})
            if key not in declared:
                continue
            path = declared[key]
            if path in choices:
                raise InspectionFailure("desktop_survey_ambiguous")
            if (
                path in incoming
                or (self.tables and not dialog)
                or not c.get("automation_id")
                or not c.get("enabled", True)
                or c.get("offscreen")
                or len(str(c.get("name", ""))) >= 60
                or type(c.get("index")) is not int
                or sum(other.get("index") == c["index"] for other in controls) != 1
            ):
                raise InspectionFailure("desktop_survey_incomplete")
            choices[path] = "dialog" if dialog else "direct"
            buttons[path] = c
        # Exact export buttons must retain their semantic identity even
        # across a pause or a visit to another app. Coordinates and order
        # may change. Generic import dialogs use their own inventory seal.
        for i in self.flow.order:
            name = self.flow.outputs[i - 1].path
            if name not in buttons:
                continue
            digest = control_identity(buttons[name])
            if not self.owners and any(name in paths for paths in self.offers.values()):
                raise InspectionFailure("desktop_survey_ambiguous")
            if self.flow.confirmed or self.owners:
                if self.flow.survey_commands.get(i) != digest:
                    raise InspectionFailure("desktop_survey_changed")
            else:
                self.flow.survey_commands[i] = digest
        if self.tables and (kinds := table_formats(controls)):
            if choices:
                raise InspectionFailure("desktop_survey_ambiguous")
            digest = format_fingerprint(controls)
            for i in self.flow.order:
                if i in self.flow.confirmed:
                    continue
                path = self.flow.outputs[i - 1].path
                kind = path.rpartition(".")[2].casefold()
                if path not in incoming or kind not in kinds:
                    continue
                if not self.owners and any(path in paths for paths in self.offers.values()):
                    raise InspectionFailure("desktop_survey_ambiguous")
                if self.flow.confirmed or self.owners:
                    if self.flow.survey_commands.get(i, "") != digest:
                        raise InspectionFailure("desktop_survey_changed")
                elif digest:
                    self.flow.survey_commands[i] = digest
                choices[path] = kind
        return choices, buttons

    def _confirm(self, planner: Any, options: Windows, cancelled: Cancel) -> None:
        pending = self._pending()
        for i in self.flow.order:
            if i in self.flow.confirmed:
                continue
            path = self.flow.outputs[i - 1].path
            receipts = frozenset(
                self.flow._window_digest(t, options[t])
                for t, paths in self.offers.items()
                if path in paths
            )
            if not receipts:
                raise InspectionFailure("desktop_survey_missing")
            if len(receipts) != 1:
                raise InspectionFailure("desktop_survey_ambiguous")
            if self.flow.confirmed and self.flow.saved_windows.get(i) != receipts:
                raise InspectionFailure("desktop_survey_changed")
        try:
            self.owners = match_files(planner, self.names, self.offers, pending, cancelled)
        except ValueError as exc:
            raise InspectionFailure("desktop_survey_undecided") from exc
        # Preserve only hashes at checkpoints. A new turn must inspect again
        # before even the first write and match every remaining destination.
        self.flow.button_windows = {
            t: (options[t], frozenset(path.casefold() for path in paths))
            for t, paths in self.offers.items()
        }

    def _stable(self, title: str, paths: dict[str, str]) -> bool:
        pending = set(self._pending())
        return title in self.offers and paths == {
            p: k for p, k in self.offers[title].items() if p in pending
        }

    def _focus(self, planner: Any, options: Windows, title: str) -> dict[str, Any]:
        return planner.select_output_window(self.flow, options, selected=title)

    def inspect(
        self, planner: Any, options: Windows, controls: Controls, cancelled: Cancel
    ) -> dict[str, Any]:
        self.chosen = ""
        active = self._title(options)
        if not self.owners:
            if not self.route and not self.offers:
                self.route = inspection_order(planner, self.names, active, cancelled)
            if not active and not self.offers and not controls:
                return self._focus(planner, options, self.route[0])
            if not active or not self.route or self.route[0] != active:
                raise InspectionFailure("desktop_survey_changed")
            if self.tables and self.tables.loaded and not self.offers:
                self.tables.inspect_loaded(options[active], active, controls)
            paths, buttons = self._controls(controls)
            self.offers[active] = paths
            self.route.pop(0)
            if self.route:
                return self._focus(planner, options, self.route[0])
            self._confirm(planner, options, cancelled)
        else:
            paths, buttons = self._controls(controls)
            if not self._stable(active, paths):
                raise InspectionFailure("desktop_survey_changed")
        dest = self.flow.current_output
        title = self.owners[dest]
        if title != self.flow.recalled_window(options):
            raise InspectionFailure("desktop_survey_changed")
        if title != active:
            return self._focus(planner, options, title)
        if self.tables and self.tables.inputs():
            return self.tables.plan(planner, options, controls, cancelled, surveyed=title)
        try:
            key = choose_export(planner, list(buttons), dest, cancelled)
        except ValueError as exc:
            raise InspectionFailure("desktop_survey_undecided") from exc
        button = buttons[key]
        self.chosen = control_identity(button)
        action = normalize_grounder_action(
            {"action": "click_element", "element_id": button["index"]},
            screen_width=0,
            screen_height=0,
            elements=controls,
        )
        if action.get("action") != "click" or action.get("_control_identity") != self.chosen:
            raise ValueError("unverified export button")
        return action

    def permits(self, options: Windows, action: dict[str, Any], controls: Controls) -> bool:
        title = self._title(options)
        dest = self.flow.current_output
        if (
            not title
            or self.owners.get(dest) != title
            or action.get("action") != "click"
            or action.get("button", "left") != "left"
            or action.get("clicks", 1) != 1
            or title != self.flow.recalled_window(options)
        ):
            return False
        paths, buttons = self._controls(controls)
        if not self._stable(title, paths) or dest not in paths:
            return False
        if self.tables and self.tables.inputs():
            # The table state machine additionally verifies source rows,
            # import state and the actual Open/Save control at dispatch.
            return self.tables.title == title and self.tables.target == dest
        button = buttons.get(dest)
        return bool(
            button
            and self.chosen
            and control_identity(button) == self.chosen == action.get("_control_identity")
            and button.get("center") == {"x": action.get("x"), "y": action.get("y")}
        )
