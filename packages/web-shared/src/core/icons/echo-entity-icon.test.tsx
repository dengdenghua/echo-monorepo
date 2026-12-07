import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EchoAppIcon } from "./echo-app-icons";
import {
  EchoEntityIcon,
  ECHO_GLASS_TONE_PALETTES,
  resolveEchoEntityIcon,
} from "./echo-entity-icon";
import {
  ECHO_GLASS_TONES,
  echoGlassIconForApp,
} from "./echo-glass-icons";
import { resolveRichEntityIcon } from "./rich-entity-icon-catalog";

describe("EchoEntityIcon & resolver", () => {
  it("registers all 8 workbench built-ins including mail", () => {
    expect(echoGlassIconForApp("echo:/workspace/mail")).toEqual({
      icon: "mail",
      tone: "ocean",
    });
    expect(resolveEchoEntityIcon({ id: "local-database", kind: "app" })).toEqual({
      icon: "database",
      tone: "lagoon",
    });
    expect(resolveEchoEntityIcon({ id: "mail", kind: "app" })).toEqual({
      icon: "mail",
      tone: "ocean",
    });
    expect(resolveEchoEntityIcon({ id: "projects", kind: "app" })).toEqual({
      icon: "kanban",
      tone: "violet",
    });
    expect(resolveEchoEntityIcon({ id: "design", kind: "app" })).toEqual({
      icon: "pen",
      tone: "coral",
    });
    expect(resolveEchoEntityIcon({ id: "narrative", kind: "app" })).toEqual({
      icon: "quill",
      tone: "amber",
    });
    expect(resolveEchoEntityIcon({ id: "intelligence", kind: "app" })).toEqual({
      icon: "bolt",
      tone: "amber",
    });
    expect(resolveEchoEntityIcon({ id: "community", kind: "app" })).toEqual({
      icon: "people",
      tone: "ocean",
    });
  });

  it("resolves bundled plugins and hub iconKeys accurately", () => {
    expect(resolveEchoEntityIcon({ id: "knowledge_storage" })).toEqual({
      icon: "database",
      tone: "lagoon",
    });
    expect(resolveEchoEntityIcon({ id: "clip_studio" })).toEqual({
      icon: "play-file",
      tone: "coral",
    });
    expect(resolveEchoEntityIcon({ id: "director_stage" })).toEqual({
      icon: "play",
      tone: "coral",
    });
    expect(resolveEchoEntityIcon({ id: "comfyui_bridge" })).toEqual({
      icon: "bolt",
      tone: "violet",
    });
    expect(resolveEchoEntityIcon({ id: "whale_eye" })).toEqual({
      icon: "search",
      tone: "lagoon",
    });
    expect(resolveEchoEntityIcon({ id: "github" })).toEqual({
      icon: "terminal",
      tone: "graphite",
    });
    expect(resolveEchoEntityIcon({ id: "project_wiki" })).toEqual({
      icon: "book",
      tone: "lagoon",
    });
  });

  it("maps all 14 semantic categories consistently across English and Chinese inputs", () => {
    const cases = [
      [{ name: "企业邮箱助手" }, "mail", "ocean"],
      [{ name: "Contract Security Audit" }, "shield", "amber"],
      [{ name: "短剧剪辑配音" }, "play", "coral"],
      [{ name: "Seedream 海报生成" }, "picture", "amber"],
      [{ name: "SQLite 数据库备份" }, "database", "lagoon"],
      [{ name: "Westock 股票财务分析" }, "chart", "lagoon"],
      [{ name: "Playwright 网页爬虫" }, "globe", "lagoon"],
      [{ name: "Academic Paper Writer" }, "book", "lagoon"],
      [{ name: "Figma 视觉设计" }, "pen", "coral"],
      [{ name: "Sprint Kanban Planner" }, "kanban", "violet"],
      [{ name: "n8n 自动化工作流" }, "bolt", "amber"],
      [{ name: "Docker DevOps Terminal" }, "terminal", "graphite"],
      [{ name: "Feishu Team Messaging" }, "people", "ocean"],
      [{ name: "Multi-Agent Swarm" }, "echo-brand", "brand"],
    ] as const;

    for (const [input, expectedIcon, expectedTone] of cases) {
      expect(resolveEchoEntityIcon(input)).toEqual({
        icon: expectedIcon,
        tone: expectedTone,
      });
    }
  });

  it("provides distinct kind defaults without using raw emoji", () => {
    expect(resolveEchoEntityIcon({ name: "xyz", kind: "plugin" })).toEqual({
      icon: "puzzle",
      tone: "violet",
    });
    expect(resolveEchoEntityIcon({ name: "xyz", kind: "skill" })).toEqual({
      icon: "bolt",
      tone: "brand",
    });
    expect(resolveEchoEntityIcon({ name: "xyz", kind: "app" })).toEqual({
      icon: "grid",
      tone: "ocean",
    });
    expect(resolveEchoEntityIcon({ name: "xyz", kind: "engine" })).toEqual({
      icon: "terminal",
      tone: "graphite",
    });
    expect(resolveEchoEntityIcon({ name: "xyz", kind: "agent" })).toEqual({
      icon: "echo-brand",
      tone: "brand",
    });
  });

  it("defines palettes for all 7 Liquid Glass tones", () => {
    for (const tone of ECHO_GLASS_TONES) {
      expect(ECHO_GLASS_TONE_PALETTES[tone].stops).toHaveLength(3);
      expect(ECHO_GLASS_TONE_PALETTES[tone].shadow).toMatch(/^#/);
    }
  });

  it("renders pure-vector SVG without blur filters and falls back from broken iconUrl", () => {
    const { container, rerender } = render(
      <EchoEntityIcon
        id="github"
        name="GitHub"
        kind="connector"
        iconUrl="https://example.test/logo.png"
        imgTestId="gh-img"
      />,
    );
    const img = container.querySelector('[data-testid="gh-img"]') as HTMLImageElement;
    expect(img).toBeInTheDocument();
    fireEvent.error(img);
    expect(container.querySelector("svg")).toBeInTheDocument();
    expect(container.querySelector("filter, feGaussianBlur")).toBeNull();

    rerender(
      <EchoEntityIcon
        id="github"
        name="GitHub"
        kind="engine"
        brandSlot={<svg data-testid="custom-brand" />}
      />,
    );
    expect(container.querySelector('[data-testid="custom-brand"]')).toBeInTheDocument();
  });

  it("renders unique rich icons for all 13 PluginHub plugins and 25 un-imaged capabilities", () => {
    const pluginIds = [
      "computer_control",
      "documents",
      "pdf",
      "presentations",
      "spreadsheets",
      "project_wiki",
      "browser_control",
      "clip_studio",
      "director_stage",
      "comfyui_bridge",
      "github",
      "knowledge_storage",
      "whale_eye",
    ];
    const pluginPairs = new Set(
      pluginIds.map((id) => {
        const spec = resolveRichEntityIcon({ id, kind: "plugin" });
        return `${spec.glyph}:${spec.palette}`;
      }),
    );
    expect(pluginPairs.size).toBe(pluginIds.length);

    const unImagedCapIds = [
      "freebuff-cli",
      "freebuff2api-community",
      "codex-app-tools",
      "unified-computer-use",
      "codex-hotspot-client",
      "coating-ai",
      "projection-optics",
      "lighttools-control",
      "solidworks-control",
      "rea-control",
      "zemax-control",
      "blender-control",
      "kicad-control",
      "lens-toolkit",
      "deepnote",
      "hex",
      "hubspot",
      "hugging-face",
      "neon-postgres",
      "netlify",
      "render",
      "codex-marketplace:adobe@openai-curated",
      "codex-marketplace:lovable@openai-curated",
      "codex-marketplace:consensus@openai-curated",
      "codex-marketplace:higgsfield@openai-curated",
    ];
    const capPairs = new Set(
      unImagedCapIds.map((id) => {
        const spec = resolveRichEntityIcon({ id, kind: "connector" });
        return `${spec.glyph}:${spec.palette}`;
      }),
    );
    expect(capPairs.size).toBe(unImagedCapIds.length);
  });

  it("distributes varied skills across distinct glyph+palette pairs consistently", () => {
    const sampleSkills = [
      "academic-paper-expert",
      "ad-copywriter",
      "ad-creative",
      "agent-generator",
      "skill-creator",
      "plugin-creator",
      "app-creator",
      "api-and-interface-design",
      "api-doc-gen",
      "api-shape-explorer",
      "auto-hypothesis-test",
      "auto-stat-test",
      "backend-building",
      "frontend-design",
      "agnes-image-generate",
      "agnes-video-generate",
      "security-audit-helper",
      "legal-contract-review",
      "docker-deploy-helper",
      "sqlite-backup-tool",
      "westock-finance",
      "playwright-crawler",
      "wechat-article-writer",
      "feishu-notify-bot",
      "podcast-tts-studio",
      "i18n-ocr-translator",
      "jira-sprint-board",
      "shopify-growth-helper",
      "custom-skill-alpha",
      "custom-skill-beta",
      "custom-skill-gamma",
      "custom-skill-delta",
      "custom-skill-epsilon",
    ];
    const counts = new Map<string, number>();
    for (const id of sampleSkills) {
      const spec = resolveRichEntityIcon({ id, name: id, kind: "skill" });
      const pair = `${spec.glyph}:${spec.palette}`;
      counts.set(pair, (counts.get(pair) ?? 0) + 1);
    }
    const maxShare = Math.max(...counts.values()) / sampleSkills.length;
    expect(counts.size).toBeGreaterThanOrEqual(24);
    expect(maxShare).toBeLessThanOrEqual(0.15);

    expect(
      resolveRichEntityIcon({
        id: "backend-building",
        name: "后端开发",
        description: "Node and Python service scaffolding",
        tags: ["backend"],
      }),
    ).toEqual(
      resolveRichEntityIcon({
        id: "backend-building",
        name: "后端开发",
        description: "Node and Python service scaffolding",
        tags: ["backend"],
      }),
    );
  });

  it("supports appearance='rich' without SVG blur filters and applies tones in EchoAppIcon", () => {
    const { container } = render(
      <EchoEntityIcon
        id="computer_control"
        name="电脑控制"
        kind="plugin"
        appearance="rich"
        iconUrl="https://example.test/broken.png"
        imgTestId="rich-broken-img"
      />,
    );
    const img = container.querySelector('[data-testid="rich-broken-img"]') as HTMLImageElement;
    fireEvent.error(img);

    const root = container.querySelector('[data-slot="echo-entity-icon"]');
    expect(root).toHaveAttribute("data-rich-glyph", "Monitor");
    expect(root).toHaveAttribute("data-rich-palette", "ocean");
    expect(container.querySelector("svg")).toBeInTheDocument();
    expect(container.querySelector("filter, feGaussianBlur")).toBeNull();

    const violet = render(<EchoAppIcon icon="bolt" tone="violet" />);
    const amber = render(<EchoAppIcon icon="bolt" tone="amber" />);
    expect(violet.container.innerHTML).toContain("#B58BFF");
    expect(amber.container.innerHTML).toContain("#FFD166");
  });
});
