import { expect, test } from "./fixtures";

// Run in the full-stack lane with the native Echo engine and offline planner.
test.use({ viewport: { width: 1440, height: 900 } });

test("auto-parallel renders three completed subagents in the workbench", async ({
  authedPage: page,
}, testInfo) => {
  test.setTimeout(120_000);
  // Observe the real gateway. Duplicate updates for one task must never
  // count as multiple workers or satisfy a different turn's assertions.
  const started = new Set<string>();
  const completed = new Set<string>();
  let batchTurn = "";
  let finalStatus = "";
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/api/realtime")) return;
    socket.on("framereceived", ({ payload }) => {
      const text = payload.toString();
      if (!text.includes("subagent") && !text.includes("turn/completed"))
        return;
      const { method, params } = JSON.parse(text);
      if (method === "turn/completed" && params?.turn?.id === batchTurn) {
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

  const created = await page.request.post("/api/threads", {
    data: { metadata: { title: "Auto-parallel" } },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { thread_id: threadId } = await created.json();
  await page.addInitScript((id: string) => {
    localStorage.setItem(`echo:execution-engine:local:${id}`, "echo");
  }, threadId);
  await page.goto(
    `/#/workspace/realtime/${encodeURIComponent(threadId)}?agent=general`,
  );
  const workspace = page;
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
  await page.screenshot({ path: testInfo.outputPath("auto-parallel.png") });
});
