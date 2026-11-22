"""Generate or verify cross-platform Echo Liquid Glass icon spec artifacts.

Single source of truth: ``design-tokens/echo-icons.json``.

Generates deterministic TypeScript and Kotlin constants consumed by:
- ``packages/web-shared/src/core/icons/echo-entity-icon-spec.generated.ts``
- ``../echo-ai/frontend/src/core/icons/echo-entity-icon-spec.generated.ts``
- ``../echo-mobile/app/src/main/java/com/apk/claw/android/ui/compose/component/EchoGlassIconSpec.generated.kt``
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

MONOREPO_ROOT = Path(__file__).resolve().parent.parent
SPEC_PATH = MONOREPO_ROOT / "design-tokens" / "echo-icons.json"

MONOREPO_TS_OUT = (
    MONOREPO_ROOT
    / "packages"
    / "web-shared"
    / "src"
    / "core"
    / "icons"
    / "echo-entity-icon-spec.generated.ts"
)
ECHO_AI_TS_OUT = (
    MONOREPO_ROOT.parent
    / "echo-ai"
    / "frontend"
    / "src"
    / "core"
    / "icons"
    / "echo-entity-icon-spec.generated.ts"
)
ECHO_MOBILE_KT_OUT = (
    MONOREPO_ROOT.parent
    / "echo-mobile"
    / "app"
    / "src"
    / "main"
    / "java"
    / "com"
    / "apk"
    / "claw"
    / "android"
    / "ui"
    / "compose"
    / "component"
    / "EchoGlassIconSpec.generated.kt"
)

HEADER_BANNER = "AUTO-GENERATED FILE - DO NOT EDIT BY HAND. Run: uv run python scripts/sync_echo_icons.py --generate"


def _load_spec(path: Path = SPEC_PATH) -> dict[str, Any]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if raw.get("schema") != "echo.icons.v1":
        raise ValueError(f"Unsupported icon token schema: {raw.get('schema')!r}")
    icon_ids = set(raw["iconIds"])
    tones = set(raw["tones"])
    for key, spec in raw["exactEntityIcons"].items():
        if spec["icon"] not in icon_ids or spec["tone"] not in tones:
            raise ValueError(f"Invalid exactEntityIcons[{key!r}]: {spec!r}")
    for rule in raw["semanticRules"]:
        if rule["icon"] not in icon_ids or rule["tone"] not in tones:
            raise ValueError(f"Invalid semanticRules entry: {rule!r}")
        re.compile(rule["pattern"])
    for kind, spec in raw["kindDefaults"].items():
        if spec["icon"] not in icon_ids or spec["tone"] not in tones:
            raise ValueError(f"Invalid kindDefaults[{kind!r}]: {spec!r}")
    return raw


def _escape_ts_regex(pattern: str) -> str:
    return pattern.replace("/", "\\/")


def _render_typescript(spec: dict[str, Any]) -> str:
    lines: list[str] = [
        f"// {HEADER_BANNER}",
        'import type { EchoGlassIconId, EchoGlassTone } from "./echo-glass-icons";',
        "",
        "export interface GeneratedEntityIconSpec {",
        "  icon: EchoGlassIconId;",
        "  tone: EchoGlassTone;",
        "}",
        "",
        "export const ECHO_GLASS_TONE_PALETTES: Record<",
        "  EchoGlassTone,",
        "  { stops: readonly [string, string, string]; shadow: string }",
        "> = {",
    ]
    for tone, palette in spec["tones"].items():
        s0, s1, s2 = palette["stops"]
        sh = palette["shadow"]
        lines.append(
            f'  {tone}: {{ stops: ["{s0}", "{s1}", "{s2}"], shadow: "{sh}" }},'
        )
    lines.extend([
        "};",
        "",
        "export const EXACT_ENTITY_ICONS: Readonly<Record<string, GeneratedEntityIconSpec>> = {",
    ])
    for entity_id, entry in spec["exactEntityIcons"].items():
        lines.append(
            f'  {json.dumps(entity_id)}: {{ icon: {json.dumps(entry["icon"])}, tone: {json.dumps(entry["tone"])} }},'
        )
    lines.extend([
        "};",
        "",
        "export const SEMANTIC_ICON_RULES: ReadonlyArray<{",
        "  match: RegExp;",
        "  spec: GeneratedEntityIconSpec;",
        "}> = [",
    ])
    for rule in spec["semanticRules"]:
        escaped_pat = _escape_ts_regex(rule["pattern"])
        lines.append("  {")
        lines.append(f"    match: /{escaped_pat}/i,")
        lines.append(
            f'    spec: {{ icon: {json.dumps(rule["icon"])}, tone: {json.dumps(rule["tone"])} }},'
        )
        lines.append("  },")
    lines.extend([
        "];",
        "",
        "export const KIND_DEFAULT_ICONS: Readonly<Record<string, GeneratedEntityIconSpec>> = {",
    ])
    for kind, entry in spec["kindDefaults"].items():
        lines.append(
            f'  {json.dumps(kind)}: {{ icon: {json.dumps(entry["icon"])}, tone: {json.dumps(entry["tone"])} }},'
        )
    lines.append("};")
    lines.append("")
    return "\n".join(lines)


def _hex_to_argb_long(hex_color: str) -> str:
    clean = hex_color.lstrip("#").upper()
    if len(clean) != 6:
        raise ValueError(f"Expected 6-digit hex color, got {hex_color!r}")
    return f"0xFF{clean}"


def _escape_kt_string(text: str) -> str:
    return text.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$")


def _render_kotlin(spec: dict[str, Any]) -> str:
    lines: list[str] = [
        f"// {HEADER_BANNER}",
        "package com.apk.claw.android.ui.compose.component",
        "",
        "internal data class GeneratedTonePalette(",
        "    val topArgb: Long,",
        "    val midArgb: Long,",
        "    val bottomArgb: Long,",
        "    val shadowArgb: Long,",
        ")",
        "",
        "internal data class GeneratedKeyTone(",
        "    val key: String,",
        "    val toneId: String,",
        ")",
        "",
        "internal object EchoGlassIconSpec {",
        "    val tonePalettes: Map<String, GeneratedTonePalette> = mapOf(",
    ]
    for tone, palette in spec["tones"].items():
        s0, s1, s2 = (_hex_to_argb_long(c) for c in palette["stops"])
        sh = _hex_to_argb_long(palette["shadow"])
        lines.append(
            f'        "{tone}" to GeneratedTonePalette({s0}, {s1}, {s2}, {sh}),'
        )
    lines.extend([
        "    )",
        "",
        "    val exactEntityIcons: Map<String, GeneratedKeyTone> = mapOf(",
    ])
    for entity_id, entry in spec["exactEntityIcons"].items():
        lines.append(
            f'        "{_escape_kt_string(entity_id)}" to GeneratedKeyTone("{_escape_kt_string(entry["icon"])}", "{entry["tone"]}"),'
        )
    lines.extend([
        "    )",
        "",
        "    val semanticRules: List<Pair<Regex, GeneratedKeyTone>> = listOf(",
    ])
    for rule in spec["semanticRules"]:
        pat = _escape_kt_string(rule["pattern"])
        lines.append(
            f'        Regex("{pat}", RegexOption.IGNORE_CASE) to GeneratedKeyTone("{_escape_kt_string(rule["icon"])}", "{rule["tone"]}"),'
        )
    lines.extend([
        "    )",
        "",
        "    val kindDefaults: Map<String, GeneratedKeyTone> = mapOf(",
    ])
    for kind, entry in spec["kindDefaults"].items():
        lines.append(
            f'        "{_escape_kt_string(kind)}" to GeneratedKeyTone("{_escape_kt_string(entry["icon"])}", "{entry["tone"]}"),'
        )
    lines.extend([
        "    )",
        "}",
        "",
    ])
    return "\n".join(lines)


def _targets(include_siblings: bool) -> list[tuple[Path, str]]:
    spec = _load_spec()
    ts_content = _render_typescript(spec)
    kt_content = _render_kotlin(spec)
    items: list[tuple[Path, str]] = [(MONOREPO_TS_OUT, ts_content)]
    if include_siblings:
        if ECHO_AI_TS_OUT.parent.parent.parent.is_dir():
            items.append((ECHO_AI_TS_OUT, ts_content))
        if ECHO_MOBILE_KT_OUT.parent.is_dir():
            items.append((ECHO_MOBILE_KT_OUT, kt_content))
    return items


def run(*, generate: bool, check: bool, include_siblings: bool) -> int:
    targets = _targets(include_siblings=include_siblings)
    drifted: list[Path] = []
    for path, content in targets:
        existing = path.read_text(encoding="utf-8") if path.is_file() else None
        if existing != content:
            if generate:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(content.encode("utf-8"))
                print(f"GENERATED {path}")
            else:
                drifted.append(path)
        else:
            print(f"IN_SYNC   {path}")
    if check and not generate and drifted:
        print("ECHO ICON SPEC DRIFT DETECTED:", file=sys.stderr)
        for path in drifted:
            print(f"  - {path}", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--generate", action="store_true", help="Write generated icon spec files")
    parser.add_argument("--check", action="store_true", help="Fail if generated files differ")
    parser.add_argument(
        "--monorepo-only",
        action="store_true",
        help="Only target echo-monorepo instead of sibling echo-ai and echo-mobile repos",
    )
    args = parser.parse_args(argv)
    if not args.generate and not args.check:
        args.check = True
    return run(
        generate=args.generate,
        check=args.check,
        include_siblings=not args.monorepo_only,
    )


if __name__ == "__main__":
    raise SystemExit(main())
