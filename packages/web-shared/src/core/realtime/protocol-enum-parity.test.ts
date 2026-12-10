// Audit A-04: the realtime protocol enums in protocol-enums.generated.ts
// mirror the Python StrEnum definitions in packages/echo-runtime/runtime/protocol/items.py.
// Parse the Python StrEnum declarations directly so drift fails CI.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  ITEM_MARKERS,
  ITEM_STATUSES,
  ITEM_TYPES,
  TURN_STATUSES,
} from "./protocol-enums.generated";

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../",
);
const ITEMS_PY_PATH = resolve(
  REPO_ROOT,
  "packages/echo-runtime/runtime/protocol/items.py",
);

function parseStrEnumValues(source: string, className: string): string[] {
  const match = source.match(
    new RegExp(`class ${className}\\(StrEnum\\):\\r?\\n([\\s\\S]*?)(?=\\r?\\n\\r?\\nclass |\\r?\\n# ──|$)`),
  );
  if (!match?.[1]) {
    throw new Error(`StrEnum ${className} not found in ${ITEMS_PY_PATH}`);
  }
  const values: string[] = [];
  for (const line of match[1].split(/\r?\n/)) {
    const entry = line.match(/^\s+[A-Z0-9_]+\s*=\s*"([^"]+)"/);
    if (entry?.[1]) values.push(entry[1]);
  }
  return values;
}

describe("realtime protocol enums are in parity with items.py", () => {
  it("matches every StrEnum value defined in runtime/protocol/items.py", () => {
    const itemsPy = readFileSync(ITEMS_PY_PATH, "utf8");
    expect([...ITEM_STATUSES]).toEqual(parseStrEnumValues(itemsPy, "ItemStatus"));
    expect([...TURN_STATUSES]).toEqual(parseStrEnumValues(itemsPy, "TurnStatus"));
    expect([...ITEM_TYPES]).toEqual(parseStrEnumValues(itemsPy, "ItemType"));
    expect([...ITEM_MARKERS]).toEqual(parseStrEnumValues(itemsPy, "ItemMarker"));
  });
});
