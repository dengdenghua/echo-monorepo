import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  RETIRED_PET_PUBLIC_ASSETS,
  WEB_BUILD_DEDUPLICATED_PET_ASSETS,
} from "./config/public-asset-dedup";

const frontendRoot = path.dirname(fileURLToPath(import.meta.url));

describe("web build pet-asset deduplication", () => {
  it("keeps legacy heavy 3D pet authoring binaries retired from public/assets", () => {
    expect(WEB_BUILD_DEDUPLICATED_PET_ASSETS).toHaveLength(0);
    for (const relPath of RETIRED_PET_PUBLIC_ASSETS) {
      const publicCopy = path.resolve(frontendRoot, "public", relPath);
      expect(fs.existsSync(publicCopy)).toBe(false);
    }
  });
});
