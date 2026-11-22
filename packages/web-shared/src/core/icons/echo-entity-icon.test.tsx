import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  EchoEntityIcon,
  ECHO_GLASS_TONE_PALETTES,
  resolveEchoEntityIcon,
} from "./echo-entity-icon";
import {
  ECHO_GLASS_TONES,
  echoGlassIconForApp,
} from "./echo-glass-icons";

describe("EchoEntityIcon & resolver", () => {
  it("registers all 9 workbench built-ins including mail", () => {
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
    expect(resolveEchoEntityIcon({ id: "paper-trading", kind: "app" })).toEqual({
      icon: "chart",
      tone: "lagoon",
    });
    expect(resolveEchoEntityIcon({ id: "design", kind: "app" })).toEqual({
      icon: "pen",
      tone: "coral",
    });
    expect(resolveEchoEntityIcon({ id: "narrative", kind: "app" })).toEqual({
      icon: "quill",
      tone: "amber",
    });
    expect(resolveEchoEntityIcon({ id: "evolution", kind: "app" })).toEqual({
      icon: "helix",
      tone: "brand",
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
    expect(resolveEchoEntityIcon({ id: "mx2025_viewer" })).toEqual({
      icon: "chat",
      tone: "ocean",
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
});
