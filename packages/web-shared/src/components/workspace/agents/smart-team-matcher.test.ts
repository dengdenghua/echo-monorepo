import { describe, expect, it } from "vitest";

import type { AgentWorldAgent } from "@/core/agents/types";
import {
  SMART_TEAM_SCENARIOS,
  buildSmartTeamPlan,
  extractKeywords,
} from "./smart-team-matcher";

function agent(
  id: string,
  description: string,
  category: AgentWorldAgent["category"] = "specialist",
): AgentWorldAgent {
  return {
    id,
    name: id,
    display_name: id,
    description,
    author: "test",
    category,
    tags: [],
    icon: "🤖",
    version: "1",
    downloads: 0,
    rating: 4,
    rating_count: 1,
    is_featured: false,
    is_official: false,
    is_installed: true,
    created_at: "",
  };
}

describe("buildSmartTeamPlan", () => {
  it("selects domain experts without requiring a fixed persona", () => {
    const plan = buildSmartTeamPlan(
      "分析股票财报、公司估值和投资风险",
      [
        agent("general", "通用办公助理", "assistant"),
        agent("semiconductor_analyst", "股票、财报、估值与投资研究", "financial"),
        agent("risk_expert", "投资组合与风险分析", "financial"),
      ],
      2,
    );

    expect(plan.members.map((item) => item.id)).toEqual([
      "semiconductor_analyst",
      "risk_expert",
    ]);
    expect(plan.plugins.map((item) => item.id)).toContain("finance");
  });

  it("recommends a production toolchain for AI short drama", () => {
    const plan = buildSmartTeamPlan("制作 AI 漫剧剧本和分镜视频", [
      agent("director", "漫剧、分镜、视频与内容创意", "creative"),
    ]);

    expect(plan.members[0]?.id).toBe("director");
    expect(plan.plugins.map((item) => item.id)).toEqual(
      expect.arrayContaining(["image", "video", "documents"]),
    );
  });
});

describe("smart-team-matcher v2 upgrades", () => {
  it("extracts CJK 2/3-char n-grams for unspaced Chinese prompts", () => {
    const tokens = extractKeywords("新能源汽车估值与漏洞审查");
    expect(tokens.has("新能")).toBe(true);
    expect(tokens.has("估值")).toBe(true);
    expect(tokens.has("漏洞")).toBe(true);
  });

  it("assigns domain topology, role details, and diverse slots across 12 domains", () => {
    const candidates: AgentWorldAgent[] = [
      {
        id: "arch_lead",
        name: "arch_lead",
        display_name: "系统架构师",
        description: "系统架构设计与重构规划",
        category: "coder",
        tags: ["架构", "重构", "architect"],
        icon: "cpu",
        version: "1.0.0",
        rating_count: 10,
        is_installed: true,
        is_featured: true,
        is_official: true,
        downloads: 100,
        rating: 5,
        author: "Echo",
        created_at: "2026-01-01",
      },
      {
        id: "sec_audit",
        name: "sec_audit",
        display_name: "安全审计专家",
        description: "漏洞排查与代码安全审查",
        category: "specialist",
        tags: ["安全", "漏洞", "审查"],
        icon: "shield",
        version: "1.0.0",
        rating_count: 9,
        is_installed: true,
        is_featured: false,
        is_official: true,
        downloads: 90,
        rating: 4.9,
        author: "Echo",
        created_at: "2026-01-01",
      },
      {
        id: "ops_dev",
        name: "ops_dev",
        display_name: "发布工程专员",
        description: "容器部署与监控告警",
        category: "automation",
        tags: ["部署", "监控", "容器"],
        icon: "wrench",
        version: "1.0.0",
        rating_count: 5,
        is_installed: false,
        is_featured: false,
        is_official: false,
        downloads: 70,
        rating: 4.7,
        author: "Echo",
        created_at: "2026-01-01",
      },
    ];

    const plan = buildSmartTeamPlan(
      "重构后端架构并进行安全漏洞审查",
      candidates,
      3,
    );
    expect(plan.topologyName).toBe("code_review_team_v1");
    expect(plan.memberDetails).toHaveLength(plan.members.length);
    expect(plan.plugins.some((p) => p.id === "github")).toBe(true);
    expect(SMART_TEAM_SCENARIOS.length).toBeGreaterThanOrEqual(6);
  });
});
