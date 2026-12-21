"""Published tool schemas for independently verified browser and desktop actions."""

from __future__ import annotations

from typing import Any

from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES
from runtime.execution.misc.desktop_rows import MAX_FIELDS

_STRING = {"type": "string", "minLength": 1}
_FILE = {
    "path": {**_STRING, "description": "Relative path under the approved task directory."},
    "columns": {
        "type": "array",
        "items": _STRING,
        "maxItems": 128,
        "description": "CSV, TSV or first visible XLSX sheet header.",
    },
    "required_text": {
        "type": "array",
        "items": {**_STRING, "maxLength": 160},
        "minItems": 1,
        "maxItems": 12,
        "description": "Exact snippets requested by the user in TXT, MD, CSV, TSV, XLSX, DOCX, PPTX or PDF. Matched locally.",
    },
    "min_rows": {
        "type": "integer",
        "minimum": 0,
        "description": "Data rows after the header. On XLSX count visible rows with all requested columns populated.",
    },
    "sha256": {"type": "string", "pattern": "^[0-9a-fA-F]{64}$"},
}
_TARGET = {k: _STRING for k in ("selector", "label", "role", "name")}


def _object(properties: dict[str, Any], *required: str, description: str = "") -> dict[str, Any]:
    return {
        "type": "object",
        "properties": properties,
        "additionalProperties": False,
        **({"required": list(required)} if required else {}),
        **({"description": description} if description else {}),
    }


def browser_task_schema() -> dict[str, Any]:
    """Use a single root object for providers which reject top-level unions."""
    return _object(
        {
            "url": {
                **_STRING,
                "description": "Approved public http(s) page, opened without cookies.",
            },
            "form": _object(
                {
                    "fields": {
                        "type": "object",
                        "minProperties": 1,
                        "maxProperties": 7,
                        "description": "Map exact labels to strings, visible option names or checkbox booleans.",
                        "additionalProperties": {"anyOf": [_STRING, {"type": "boolean"}]},
                    },
                    "order": {
                        "type": "string",
                        "enum": ["adaptive"],
                        "description": "Optional for fields with dependencies. Choose among ready labels and verify every field before a single submit. Omit to preserve supplied order.",
                    },
                    "submit": {
                        **_STRING,
                        "description": "Exact accessible name of the save/submit button.",
                    },
                },
                "fields",
                "submit",
                description="Use form OR steps. A form requires text or file confirmation.",
            ),
            "steps": {
                "type": "array",
                "minItems": 1,
                "maxItems": 8,
                "items": _object(
                    {
                        "action": {"type": "string", "enum": ["click", "fill", "select", "check"]},
                        **_TARGET,
                        "text": _STRING,
                    },
                    "action",
                    description="Use label, role + name, or CSS selector. Fill/select require text (option value).",
                ),
            },
            "expected": _object(
                {
                    "kind": {"type": "string", "enum": ["text", "value", "checked", "file"]},
                    **_TARGET,
                    "equals": {"anyOf": [_STRING, {"type": "boolean"}]},
                    **_FILE,
                },
                "kind",
                description="New DOM state with a target and equals, or new file with a filename in path.",
            ),
            "timeout_ms": {"type": "integer", "minimum": 300, "maximum": 15000},
        },
        "url",
        "expected",
    )


def desktop_loop_schema() -> dict[str, Any]:
    return _object(
        {
            "goal": _STRING,
            "expected": _object(
                {
                    "kind": {"type": "string", "enum": ["file", "files", "window", "uia"]},
                    "files": {
                        "type": "array",
                        "minItems": 2,
                        "maxItems": MAX_DESKTOP_FILES,
                        "items": _object(
                            {
                                **_FILE,
                                "match_rows": _object(
                                    {
                                        "sources": {
                                            "type": "array",
                                            "minItems": 1,
                                            "maxItems": MAX_DESKTOP_FILES - 1,
                                            "uniqueItems": True,
                                            "items": {
                                                "type": "integer",
                                                "minimum": 1,
                                                "maximum": MAX_DESKTOP_FILES,
                                            },
                                        },
                                        "columns": {
                                            "type": "array",
                                            "minItems": 1,
                                            "maxItems": MAX_FIELDS,
                                            "uniqueItems": True,
                                            "items": {**_STRING, "maxLength": 64},
                                        },
                                    },
                                    "sources",
                                    "columns",
                                    description="If requested, compare entire rows in these named columns against the combined rows of one or more other outputs by 1-based index. Order may change, values and duplicate counts may not. Plain tables in CSV, TSV, XLSX, DOCX, PPTX or MD.",
                                ),
                                "after": {
                                    "type": "array",
                                    "maxItems": MAX_DESKTOP_FILES - 1,
                                    "items": {
                                        "type": "integer",
                                        "minimum": 1,
                                        "maximum": MAX_DESKTOP_FILES,
                                    },
                                    "description": "One-based indices of outputs required before this file.",
                                },
                            },
                            "path",
                        ),
                        "description": "Only with kind=files. Include every requested output. Order is planned from the goal and checked dependencies.",
                    },
                    **_FILE,
                    "text": _STRING,
                    "automation_id": _STRING,
                },
                "kind",
                description="For success require a changed file, a new exact foreground window title or a new accessible control named by text.",
            ),
            "screenshot_dir": _STRING,
            "resume": {
                "type": "string",
                "enum": ["last"],
                "description": "Only after the user explicitly asks to continue a paused files job. Reuse its exact goal, expected conditions and workspace. Never replay an uncertain write.",
            },
            "max_iterations": {
                "type": "integer",
                "minimum": 1,
                "maximum": 200,
                "description": "Optional explicit step cap. By default 10 steps, or 10–20 for a multi-file task based on its size.",
            },
            "wait_between_ms": {"type": "integer", "minimum": 0, "maximum": 60000},
            "stop_on_error": {"type": "boolean"},
            "verification_timeout_ms": {"type": "integer", "minimum": 100, "maximum": 10000},
            "guide_only": {
                "type": "boolean",
                "description": "Highlight the target and show an intent overlay on screen without injecting mouse/keyboard input.",
            },
            "uia_fast_path": {
                "type": "boolean",
                "description": "Prefer zero-screenshot text-only UIA planning when foreground controls are accessible.",
            },
            "privacy_mask": {
                "type": "boolean",
                "description": "Request local masking for private controls and pixels. A false value cannot disable host protection.",
            },
        },
        "goal",
    )
