import { expect, openWorkbench, signIn, test } from "./fixtures";
import { startOfflineModel } from "./offline-model";

test.use({ viewport: { width: 1440, height: 900 } });

test("auto-parallel renders three completed subagents in the workbench", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  // Observe the real gateway. Duplicate updates for one task must never
  // count as multiple workers or satisfy a different turn's assertions.
  const started = new Set<string>();
  const completed = new Set<string>();
  let batchTurn = "";
  let threadId = "";
  let finalStatus = "";
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/api/realtime")) return;
    socket.on("framereceived", ({ payload }) => {
      const text = payload.toString();
      if (!text.includes("subagent") && !text.includes("turn/completed"))
        return;
      const { method, params } = JSON.parse(text);
      if (method === "turn/completed" && params?.turn?.id === batchTurn) {
        threadId = params.threadId;
        finalStatus = params.turn.status;
        console.log("auto-parallel turn", batchTurn, finalStatus);
        return;
      }
      const item = params?.item;
      if (
        item?.type !== "subagent" ||
        item.role !== "general-purpose" ||
        !item.subagentId
      )
        return;
      batchTurn ||= params.turnId;
      if (!batchTurn || params.turnId !== batchTurn) return;
      if (method === "item/started") started.add(item.subagentId);
      if (
        method === "item/completed" &&
        item.status === "completed" &&
        !item.error
      ) {
        completed.add(item.subagentId);
        console.log("completed subagent", item.subagentId);
      }
    });
  });

  await signIn(page);
  const modelId = `auto-parallel-${Date.now()}`;
  const endpoint = `/api/config/custom-models/${modelId}`;
  const finalAnswer = "已收到离线验收清单，核对结果已提交给主任务。";
  const offline = await startOfflineModel(modelId, `Final Answer: ${finalAnswer}`);
  let registered = false;
  try {
    const configured = await page.request.put(endpoint, {
      data: {
        provider: "openai",
        base_url: offline.baseUrl,
        api_key: "sk-e2e-offline-test-key",
        models: [modelId],
      },
    });
    registered = configured.ok();
    expect(configured.ok(), await configured.text()).toBeTruthy();
    const workspace = await openWorkbench(page);
    const input = workspace.getByTestId("chat-composer-input");
    await expect(input).toBeVisible({ timeout: 30_000 });
    await input.fill(
      "请并行核对桌面版清单中的导出按钮状态、手机版清单中的导航菜单状态、电视版清单中的遥控焦点状态，汇总一条简短的验收记录。",
    );
    await workspace.getByTestId("chat-send-button").click();
    const toggle = workspace.getByRole("button", {
      name: /Open right panel|打开右侧窗口/,
    });
    await expect(toggle).toBeVisible({ timeout: 20_000 });
    await toggle.click();
    const panel = page.getByRole("region", {
      name: /智能体工作台|Agent workbench/,
    });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => finalStatus, { timeout: 60_000 }).toBe("completed");
    expect(started.size).toBe(3);
    expect(completed).toEqual(started);
    // The current workbench opens on Artifacts. Select each completed
    // subagent card in the conversation to inspect its real process.
    const cards = workspace.getByRole("log").getByRole("button", {
      name: /^general-purpose · .+ · (Completed|已完成)$/,
    });
    await expect(cards).toHaveCount(3, { timeout: 15_000 });
    for (const card of await cards.all()) {
      await expect(card).toBeVisible();
      await card.click();
      const processView = panel.getByTestId("member-process-view");
      await expect(processView).toContainText("general-purpose");
      await expect(
        processView.getByRole("region", { name: /Result|任务结果/ }),
      ).toBeVisible();
    }
    // The desktop polls its task projection separately from the workbench
    // socket. Require a fresh terminal projection for this exact thread.
    expect(threadId).toBeTruthy();
    await page.waitForResponse(
      async (response) => {
        if (
          !response.ok() ||
          new URL(response.url()).pathname !== "/api/appliance/tasks"
        )
          return false;
        const projection = (await response.json()) as {
          counts: { active: number };
          tasks: Array<{ threadId: string | null; status: string }>;
        };
        return (
          projection.counts.active === 0 &&
          projection.tasks.some(
            (task) => task.threadId === threadId && task.status === "completed",
          )
        );
      },
      { timeout: 40_000 },
    );
    await expect(page.getByText(/^AI 运行中 · \d+ 项$/)).toHaveCount(0);
    await expect(page.getByText(/^\d+ 个任务后台执行中$/)).toHaveCount(0);
    await expect(page.getByText(/画中画 · 进行中$/)).toHaveCount(0);
    // Compare the full transcript, regardless of when the detail pane closes.
    if (await panel.isVisible()) {
      await workspace
        .getByRole("button", { name: /Close right panel|关闭右侧窗口/ })
        .click();
    }
    await expect(panel).toBeHidden();
    await expect(toggle).toBeVisible();
    await expect(cards).toHaveCount(3);
    await expect(
      workspace.getByRole("log").getByText(finalAnswer, { exact: true }),
    ).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: testInfo.outputPath("auto-parallel.png"),
      animations: "disabled",
    });
    expect(
      offline.requests.filter((r) => r.model === modelId).length,
    ).toBeGreaterThanOrEqual(3);
  } finally {
    await offline.close();
    if (registered)
      expect((await page.request.delete(endpoint)).ok()).toBeTruthy();
  }
});
