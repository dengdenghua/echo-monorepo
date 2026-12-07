import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createLayeredAliasPlugin } from "../../../packages/web-shared/vite-layered-alias.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appSrcDir = path.resolve(__dirname, "../src");
const sharedSrcDir = path.resolve(__dirname, "../../../packages/web-shared/src");

test("createLayeredAliasPlugin emits POSIX forward-slash module IDs on all platforms", () => {
  const plugin = createLayeredAliasPlugin({
    appSrcDir,
    sharedSrcDir,
  });

  const sharedContextId = plugin.resolveId("@/core/i18n/context");
  assert.equal(typeof sharedContextId, "string");
  assert.ok(!sharedContextId.includes("\\"), `Unexpected backslash in ${sharedContextId}`);
  assert.ok(sharedContextId.endsWith("/packages/web-shared/src/core/i18n/context.tsx"));

  const appPageId = plugin.resolveId("@/app/desktop/page");
  assert.equal(typeof appPageId, "string");
  assert.ok(!appPageId.includes("\\"), `Unexpected backslash in ${appPageId}`);
  assert.ok(appPageId.endsWith("/apps/echo-os-desktop/src/app/desktop/page.tsx"));

  const queryId = plugin.resolveId("@/core/i18n/context?raw");
  assert.equal(typeof queryId, "string");
  assert.ok(!queryId.includes("\\"), `Unexpected backslash in ${queryId}`);
  assert.ok(queryId.endsWith("/packages/web-shared/src/core/i18n/context.tsx?raw"));
});
