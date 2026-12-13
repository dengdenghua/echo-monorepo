import { expect, test } from "./fixtures";

test.describe("Echo AI 95-point live E2E verification", () => {
  test("HUB loads execution engine store cleanly without removed stock apps", async ({
    authedPage: page,
  }) => {
    await page.goto("/#/workspace/agents?surface=chat");
    await page.waitForLoadState("domcontentloaded");

    await page.getByRole("tab", { name: /引擎|Engines/ }).click();
    const engineStore = page.getByTestId("engine-store");
    await expect(engineStore).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("模拟炒股")).toHaveCount(0);
    await expect(page.getByText("Echo 行情分析")).toHaveCount(0);
  });

  test("live /api/readiness and /api/engines report hardened runtime posture", async ({
    authedPage: page,
  }) => {
    await page.goto("/#/workspace/agents?surface=chat");
    await page.waitForLoadState("domcontentloaded");

    const result = await page.evaluate(async () => {
      const token = window.localStorage.getItem("echo_auth_token");
      const headers: Record<string, string> = token
        ? { Authorization: `Bearer ${token}` }
        : {};
      const [readinessResp, enginesResp] = await Promise.all([
        fetch("/api/readiness", { headers }),
        fetch("/api/engines", { headers }),
      ]);
      return {
        readinessStatus: readinessResp.status,
        readiness: await readinessResp.json(),
        enginesStatus: enginesResp.status,
        engines: await enginesResp.json(),
      };
    });

    expect(result.readinessStatus).toBe(200);
    expect(["ready", "attention_needed", "degraded"]).toContain(
      result.readiness.status,
    );
    expect(result.readiness.sandbox.job_limits.active_processes).toBe(64);
    expect(result.readiness.sandbox.job_limits.restrict_ui).toBe(true);
    expect(typeof result.readiness.execution_canary.degraded).toBe("boolean");
    expect(typeof result.readiness.mcp.configured_count).toBe("number");
    expect(typeof result.readiness.engines.installed_count).toBe("number");

    expect(result.enginesStatus).toBe(200);
    expect(Array.isArray(result.engines.engines)).toBe(true);
    expect(result.engines.engines.length).toBeGreaterThan(0);
  });

  test("MCP settings route renders trust & server controls cleanly", async ({
    authedPage: page,
  }) => {
    await page.goto("/#/workspace/settings?section=tools");
    await page.waitForLoadState("domcontentloaded");

    await expect(
      page.getByRole("heading", { name: /MCP 服务|MCP services/i }),
    ).toBeVisible({
      timeout: 20_000,
    });
  });
});
