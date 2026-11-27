import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import {
  resolveFrontendSource,
  resolveFrontendSrcRoots,
} from "@/test/resolve-source";

/**
 * Accessibility + theme-layering gates.
 *
 * Why this exists: three real defects shipped to production because nothing
 * machine-checked them —
 *   1. Landing footer text at 3.49:1 (below WCAG AA 4.5:1).
 *   2. Feature captions rendered at 8px.
 *   3. An unlayered `html, body { background: … }` rule in index.html silently
 *      overrode `@layer base`, pinning html/body to white even in dark mode.
 *
 * The hard assertions below lock the fixes. The ratchets (`BASELINE_*`) cover
 * debt that is too large to clear in one pass: the only legal direction is
 * down, so any new violation turns CI red.
 */
// Normalize line endings so multi-line selectors match on CRLF checkouts too.
const readCss = (path: string) =>
  readFileSync(resolveFrontendSource(path), "utf8").replace(/\r\n/g, "\n");
const globalsCss = readCss("src/styles/globals.css");
const echoTokensCss = readCss("src/styles/echo-tokens.css");
const loginCss = readFileSync(
  resolveFrontendSource("src/app/login/login.css"),
  "utf8",
);
const indexHtml = readFileSync(resolveFrontendSource("index.html"), "utf8");

type Rgb = [number, number, number];

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgb): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function parseHex(value: string): Rgb {
  const hex = value.trim().replace(/^#/, "");
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

/** Extract every declaration block that follows a top-level selector. */
function blocksAfter(source: string, selector: string): string[] {
  const blocks: string[] = [];
  let at = source.indexOf(selector);
  while (at >= 0) {
    const start = source.indexOf("{", at);
    if (start < 0) break;
    let depth = 0;
    let end = -1;
    for (let i = start; i < source.length; i += 1) {
      if (source[i] === "{") depth += 1;
      if (source[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) break;
    blocks.push(source.slice(start + 1, end));
    at = source.indexOf(selector, end);
  }
  return blocks;
}

function blockAfter(source: string, selector: string): string {
  return blocksAfter(source, selector)[0] ?? "";
}

function token(block: string, name: string): string | null {
  const match = block.match(new RegExp(`${name}:\\s*([^;]+);`));
  return match ? match[1].trim() : null;
}

// The ECHO palette maps the theme variables onto the family tokens in
// echo-tokens.css (`--background: var(--echo-surface)`). One level of
// var(--echo-*) indirection is resolved against the matching scheme block;
// anything else that is not a literal hex color cannot be checked statically.
function literalColor(
  block: string,
  name: string,
  echoBlock?: string,
): Rgb | null {
  let raw = token(block, name);
  const ref = raw?.match(/^var\((--echo-[a-z-]+)\)$/);
  if (ref && echoBlock) raw = token(echoBlock, ref[1]);
  if (!raw) return null;
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? parseHex(raw) : null;
}

// The ECHO palette declares one mapping block on every scheme scope
// (`:root, .dark, [data-echo-theme]`); the light and dark checks read the
// same block and resolve it against the Snow and Graphite token values.
const echoMappingSelector = "\n:root,\n.dark,\n[data-echo-theme] {";
const lightBlock = blockAfter(globalsCss, echoMappingSelector);
const darkBlock = blockAfter(globalsCss, echoMappingSelector);
const echoSnowBlock = blockAfter(echoTokensCss, "\n:root {");
const echoGraphiteBlock = blockAfter(
  echoTokensCss,
  '[data-echo-theme="graphite"] {',
);

// The landing shell always renders on ECHO Graphite, so every literal text
// color in login.css is measured against its ground and raised card surface.
const SHELL_BG: Rgb = [9, 10, 12];
const CARD_BG: Rgb = [23, 26, 31];

describe("theme token contrast (WCAG AA)", () => {
  const CURATED_PALETTES = ["ocean", "forest", "amber", "violet", "rose"] as const;

  it("resolves the light, dark, ECHO, and curated palette token blocks", () => {
    expect(lightBlock.length).toBeGreaterThan(0);
    expect(darkBlock.length).toBeGreaterThan(0);
    expect(echoSnowBlock).toContain("--echo-ground");
    expect(echoGraphiteBlock).toContain("--echo-ground");
    for (const id of CURATED_PALETTES) {
      expect(blockAfter(echoTokensCss, `:root[data-theme="${id}"],`)).toContain(
        "--echo-ground",
      );
      expect(blockAfter(echoTokensCss, `.dark[data-theme="${id}"],`)).toContain(
        "--echo-ground",
      );
    }
  });

  const pairs: Array<[string, string, string, number]> = [
    ["--foreground", "--background", "body text", 4.5],
    ["--muted-foreground", "--background", "muted text", 4.5],
    ["--muted-foreground", "--card", "muted text on card", 4.5],
    ["--card-foreground", "--card", "card text", 4.5],
    ["--primary-foreground", "--primary", "primary button label", 4.5],
    ["--sidebar-foreground", "--sidebar", "sidebar text", 4.5],
  ];

  for (const [fg, bg, label, min] of pairs) {
    it(`light theme: ${label} >= ${min}:1`, () => {
      const a = literalColor(lightBlock, fg, echoSnowBlock);
      const b = literalColor(lightBlock, bg, echoSnowBlock);
      expect(a, `${fg} must be a literal hex color`).not.toBeNull();
      expect(b, `${bg} must be a literal hex color`).not.toBeNull();
      expect(contrast(a!, b!)).toBeGreaterThanOrEqual(min);
    });

    it(`dark theme: ${label} >= ${min}:1`, () => {
      const a = literalColor(darkBlock, fg, echoGraphiteBlock);
      const b = literalColor(darkBlock, bg, echoGraphiteBlock);
      expect(a, `${fg} must be a literal hex color`).not.toBeNull();
      expect(b, `${bg} must be a literal hex color`).not.toBeNull();
      expect(contrast(a!, b!)).toBeGreaterThanOrEqual(min);
    });
  }

  for (const id of CURATED_PALETTES) {
    const paletteLight = blockAfter(echoTokensCss, `:root[data-theme="${id}"],`);
    const paletteDark = blockAfter(echoTokensCss, `.dark[data-theme="${id}"],`);

    for (const [fg, bg, label, min] of pairs) {
      it(`palette ${id} light: ${label} >= ${min}:1`, () => {
        const a = literalColor(lightBlock, fg, paletteLight);
        const b = literalColor(lightBlock, bg, paletteLight);
        expect(a, `${id} light ${fg}`).not.toBeNull();
        expect(b, `${id} light ${bg}`).not.toBeNull();
        expect(contrast(a!, b!)).toBeGreaterThanOrEqual(min);
      });

      it(`palette ${id} dark: ${label} >= ${min}:1`, () => {
        const a = literalColor(darkBlock, fg, paletteDark);
        const b = literalColor(darkBlock, bg, paletteDark);
        expect(a, `${id} dark ${fg}`).not.toBeNull();
        expect(b, `${id} dark ${bg}`).not.toBeNull();
        expect(contrast(a!, b!)).toBeGreaterThanOrEqual(min);
      });
    }
  }
});

describe("landing page text contrast", () => {
  it("never paints a hex text color below AA on the brand surfaces", () => {
    const offenders: string[] = [];
    const re = /color:\s*(#[0-9a-fA-F]{6})\s*;/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(loginCss)) !== null) {
      const color = parseHex(match[1]);
      const worst = Math.min(
        contrast(color, SHELL_BG),
        contrast(color, CARD_BG),
      );
      if (worst < 4.5) {
        offenders.push(`${match[1]} (${worst.toFixed(2)}:1)`);
      }
    }
    expect(
      offenders,
      `sub-AA text colors on the landing page: ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("keeps the four feature captions at a readable size", () => {
    // The selector is declared twice (a shared `display: block` rule and the
    // caption styling), so inspect every block that sets a font-size.
    const sizes = blocksAfter(loginCss, ".echo-login-continuum small {")
      .map((block) => token(block, "font-size"))
      .filter((value): value is string => Boolean(value))
      .map((value) => Number.parseFloat(value));
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) {
      expect(size).toBeGreaterThanOrEqual(12);
    }
  });
});

describe("theme layering", () => {
  it("scopes the startup background so it cannot outrank the app theme", () => {
    // An unlayered `html, body { background: … }` beats @layer base and
    // pinned dark mode to white, so the splash may only paint before the
    // theme provider puts .light/.dark on <html>. Any rule that paints the
    // startup background on a *bare* html/body selector is a regression.
    const rules = indexHtml.matchAll(/([^{}]+)\{([^{}]*)\}/g);
    const offenders: string[] = [];
    for (const [, selector, body] of rules) {
      if (!body.includes("--startup-background")) continue;
      // Comments must be stripped first: a leading `/* … */ html,` would
      // otherwise never compare equal to the bare `html` we are hunting.
      const bare = selector
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part === "html" || part === "body");
      if (bare.length > 0) {
        offenders.push(selector.trim().replace(/\s+/g, " "));
      }
    }
    expect(
      offenders,
      `startup background painted on an unscoped shell selector: ${offenders.join(" | ")}`,
    ).toEqual([]);
  });

  it("defines the theme background token in both schemes", () => {
    expect(
      literalColor(lightBlock, "--background", echoSnowBlock),
    ).not.toBeNull();
    expect(
      literalColor(darkBlock, "--background", echoGraphiteBlock),
    ).not.toBeNull();
  });
});

describe("contrast debt ratchet", () => {
  // `text-muted-foreground/<80>` composites below 4.5:1 in dark mode
  // (e.g. /60 measures ~3.3:1, /40 ~1.5:1). All 381 historical debt occurrences
  // across src/ have been cleared to standard tokens. The baseline is locked at 0.
  const BASELINE_MUTED_OPACITY_BELOW_80 = 0;

  // The scan reads ~20 MB across 1,400+ files synchronously (generated
  // openapi types, four locale bundles, design canvas); a cold page cache
  // can push it past the 15 s default, so allow for disk, not logic.
  it("never adds another sub-AA muted-foreground opacity modifier", () => {
    const re = /text-muted-foreground\/(?:[0-7]\d|\d)\b/g;
    let total = 0;
    function scanDir(dir: string) {
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(full);
        } else if (/\.(tsx?|css)$/.test(entry.name)) {
          const content = readFileSync(full, "utf8");
          total += (content.match(re) ?? []).length;
        }
      }
    }
    for (const srcDir of resolveFrontendSrcRoots()) scanDir(srcDir);
    expect(total).toBeLessThanOrEqual(BASELINE_MUTED_OPACITY_BELOW_80);
  }, 120_000);
});

describe("type size floor", () => {
  // 133 places used 7–9px text (mostly the design canvas and project
  // workbench); all were raised to the `text-micro` token on 2026-10-10,
  // and the whole micro ladder resolves to the 12px ECHO floor since
  // 2026-10-13. Nothing in src/ may go below 10px again.
  it("never sets text smaller than 10px", () => {
    // text-[Npx] with N < 10 (decimals allowed), or the 8/9px tokens.
    const re = /\btext-\[(?:[0-9](?:\.\d+)?|\.\d+)px\]|\btext-[23]xs\b/g;
    const hits: string[] = [];
    function scanDir(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) scanDir(full);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
          const found = readFileSync(full, "utf8").match(re);
          if (found) hits.push(`${full}: ${found.join(", ")}`);
        }
      }
    }
    for (const srcDir of resolveFrontendSrcRoots()) scanDir(srcDir);
    expect(hits).toEqual([]);
  }, 120_000);

  // 396 hard-coded 10/11px sizes became `text-xs` (12px) on 2026-10-13.
  // The ones left are numerals in tiny count badges, kbd hints, zoom/angle
  // readouts and mono telemetry. Anything that can hold Chinese or prose
  // uses text-xs or larger; this ratchet only goes down.
  const BASELINE_10_11PX = 23;
  it("keeps 10–11px text to numerals, kbd hints and mono telemetry", () => {
    const re = /\btext-\[(?:10|11)(?:\.\d+)?px\]/g;
    let total = 0;
    function scanDir(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) scanDir(full);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
          total += (readFileSync(full, "utf8").match(re) ?? []).length;
        }
      }
    }
    for (const srcDir of resolveFrontendSrcRoots()) scanDir(srcDir);
    expect(total).toBeLessThanOrEqual(BASELINE_10_11PX);
  }, 120_000);
});

describe("header icon hit area", () => {
  // The chat header's icon buttons are 32px tall on desktop (sm:h-8) so the
  // row stays dense, which is below the 44px touch guideline. A vertical
  // pseudo-element extension restores a 44px target without touching the
  // visual box or overlapping the 2px gap between neighbours.
  const HEADER_BUTTON_FILES = [
    "src/components/workspace/workspace-context-menu.tsx",
    "src/components/workspace/share-menu.tsx",
    "src/components/workspace/realtime/right-panel-menu.tsx",
  ];

  it("extends the icon buttons to a 44px target", () => {
    const hitAreaBlock = blockAfter(
      globalsCss,
      "\n  .header-icon-hit-area::after {",
    );
    expect(hitAreaBlock.length).toBeGreaterThan(0);
    expect(token(hitAreaBlock, "height")).toBe("44px");
  });

  it("keeps every header icon button on the shared hit-area class", () => {
    expect(
      readFileSync(
        resolveFrontendSource("src/components/workspace/header-action.tsx"),
        "utf8",
      ),
    ).toContain("header-icon-hit-area");
    const missing: string[] = [];
    for (const file of HEADER_BUTTON_FILES) {
      const source = readFileSync(resolveFrontendSource(file), "utf8");
      if (!source.includes("headerActionClass")) missing.push(file);
    }
    expect(
      missing,
      `header icon buttons without the 44px hit area: ${missing.join(", ")}`,
    ).toEqual([]);
  });
});

describe("session status glyph", () => {
  // The header mark was a fill-level dial for a while, and it shipped two
  // defects that way: at 0% the round line cap drew a lone dot floating on the
  // track, and 30px is too small to read a level from. It is now a fixed
  // bulleted-list mark — two rows of ring + rule — with the level living in the
  // tooltip and the popover. These assertions keep it from drifting back to a
  // dial, and keep the level out of the icon itself.
  const source = readFileSync(
    resolveFrontendSource(
      "src/components/workspace/chat-input-box/context-usage-details.tsx",
    ),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const glyphStart = source.indexOf("export function SessionStatusGlyph(");
  // Stop at the next top-level export so assertions cannot reach into the
  // components below, which legitimately carry inline styles.
  const glyphEnd = source.indexOf("\nexport ", glyphStart + 1);
  const glyph = source.slice(glyphStart, glyphEnd > glyphStart ? glyphEnd : undefined);

  it("draws two rings paired with two rules, not an arc or a ring", () => {
    expect(glyph.length).toBeGreaterThan(0);
    expect((glyph.match(/<circle /g) ?? []).length).toBe(2);
    expect((glyph.match(/strokeLinecap="round"/g) ?? []).length).toBe(1);
    // A dash pattern or a dash offset is how a dial is drawn; a list mark has
    // neither.
    expect(glyph).not.toMatch(/strokeDasharray|stroke-dasharray|strokeDashoffset/);
    // Nor a sweeping arc path.
    expect(glyph).not.toMatch(/\bA[\d.]/);
  });

  it("renders the same mark whatever the context window holds", () => {
    // The level must not reach the glyph: no progress prop, no width style.
    expect(glyph).not.toMatch(/progress/);
    expect(glyph).not.toMatch(/style=\{\{/);
  });

  it("keeps the header button on the static glyph", () => {
    const menu = readFileSync(
      resolveFrontendSource("src/components/workspace/workspace-context-menu.tsx"),
      "utf8",
    );
    expect(menu).toContain("SessionStatusGlyph");
    // The old meter call in the trigger is the regression this guards.
    expect(menu).not.toContain("ContextMeter");
  });
});

describe("share affordance icon", () => {
  // The conversation toolbar distinguishes sharing from opening an external
  // window. Existing publish/broadcast surfaces retain their outbound mark.
  const SHARE_ICON = "SquareArrowOutUpRightIcon";
  const SHARE_FILES = [
    "src/components/workspace/share-menu.tsx",
    "src/components/workspace/recent-chat-list.tsx",
    "src/components/workspace/messages/project-collaboration-landmark.tsx",
    "src/components/workspace/messages/inline-subagent-card-expansion.tsx",
    "src/components/workspace/agent-workbench-panel/subagent-process-view.tsx",
  ];

  it("distinguishes the toolbar share action from outbound actions", () => {
    const missing: string[] = [];
    const stale: string[] = [];
    for (const file of SHARE_FILES) {
      const source = readFileSync(resolveFrontendSource(file), "utf8");
      const expected = file.endsWith("/share-menu.tsx") ? "Share2Icon" : SHARE_ICON;
      if (!source.includes(expected)) missing.push(file);
      // Match the import specifier and the JSX tag, not prose: the comment
      // explaining the switch names the old icon on purpose.
      const usesOldIcon =
        /import[\s\S]*?\bShare2\b[,\s}]/.test(source) || /<Share2\b/.test(source);
      if (usesOldIcon) stale.push(file);
    }
    expect(
      missing,
      `share sites without ${SHARE_ICON}: ${missing.join(", ")}`,
    ).toEqual([]);
    expect(
      stale,
      `share sites still on the Share2 node graph: ${stale.join(", ")}`,
    ).toEqual([]);
  });

  it("keeps the 44px target on the header share button", () => {
    const source = readFileSync(
      resolveFrontendSource("src/components/workspace/share-menu.tsx"),
      "utf8",
    );
    expect(source).toContain("headerActionClass");
  });
});

describe("context meter segments", () => {
  // Each segment used to be floored at 0.6% of the track so it stayed
  // visible. On a 321px track that put a lone 2px speck next to the left cap
  // for a segment holding a handful of tokens — the same "dot floating on the
  // track" defect the header dial had. The rows below the bar carry the exact
  // counts, so a sliver is allowed to round away.
  const source = readFileSync(
    resolveFrontendSource(
      "src/components/workspace/chat-input-box/context-usage-details.tsx",
    ),
    "utf8",
  ).replace(/\r\n/g, "\n");

  it("draws each segment at its true share, with no minimum width", () => {
    expect(source).toContain("style={{ width: `${segPct}%` }}");
    expect(source).not.toMatch(/Math\.max\(segPct/);
    // The free-space/empty fallback may stay a plain percentage.
    expect(source).toContain("style={{ width: `${percentage}%` }}");
  });
});
