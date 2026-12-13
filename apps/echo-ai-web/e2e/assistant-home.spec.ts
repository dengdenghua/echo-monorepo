import { expect, test } from "./fixtures";

function activity(id: string, title: string, waiting = true) {
  return {
    id,
    source: "run",
    title,
    status: waiting ? "waiting_approval" : "running",
    state: waiting ? "attention" : "working",
    updated_at: new Date().toISOString(),
    thread_id: id,
    run_id: id,
    project_id: null,
    room_id: null,
    task_id: null,
    agent_ids: ["echo"],
    project_name: null,
    room_name: null,
    reason: null,
  };
}

for (const [name, width, height] of [
  ["desktop", 1440, 900],
  ["phone", 390, 844],
] as const) {
  test(`personal tasks and assistant actions fit ${name}`, async ({
    authedPage: page,
  }, info) => {
    await page.setViewportSize({ width, height });
    const save = async (state: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: info.outputPath(`${name}-${state}.png`),
        animations: "disabled",
      });
    };
    await page.goto("/#/workspace/realtime/new");
    const composer = page.getByTestId("chat-composer-input");
    await expect(composer).toBeInViewport({ timeout: 20_000 });
    await expect(
      page.getByTestId("welcome-starters").getByRole("button"),
    ).toHaveCount(4);
    await save("start");
    // Exercise the real assistant before introducing test-only task receipts.
    await page.goto("/#/workspace/realtime/echo-assistant?agent=echo");
    const hub = page.getByTestId("echo-assistant-empty-hub");
    await expect(hub).toBeVisible({ timeout: 20_000 });
    const settings = hub.getByRole("button", {
      name: /Team settings|团队设置/,
    });
    await expect(settings).toHaveAttribute("aria-expanded", "false");
    await save("assistant");
    await settings.click();
    await expect(
      hub.getByRole("button", { name: /Assignment rules|设置默认派工路由/ }),
    ).toBeVisible();
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "false");

    let single = false;
    await page.route("**/api/assistant/activity*", (route) =>
      route.fulfill({
        json: {
          schema: "echo.assistant_activity.v1",
          items: [
            activity("echo-assistant", "Review the project summary"),
            ...(single
              ? []
              : [activity("demo-review", "Check the project schedule")]),
            activity("demo-progress", "Prepare meeting notes", false),
          ],
          summary: { attention: single ? 1 : 2, working: 1, completed: 0 },
          has_more: false,
        },
      }),
    );
    await page.goto("/#/workspace/realtime/new");
    await page.reload();
    const pending = page.getByTestId("task-link-attention");
    await expect(pending).toBeInViewport({ timeout: 20_000 });
    await expect(composer).toBeInViewport();
    await pending.click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByText("Review the project summary")).toBeVisible();
    await expect(panel.getByText("Check the project schedule")).toBeVisible();
    await expect(panel.getByText("Prepare meeting notes")).toHaveCount(0);
    await expect(panel.getByTestId("assistant-global-pause-bar")).toHaveCount(
      0,
    );
    expect(
      await panel
        .getByRole("tab")
        .evaluateAll((tabs) =>
          tabs.every((tab) =>
            Array.from(tab.querySelectorAll("span")).every(
              (s) => s.scrollWidth <= s.clientWidth + 1,
            ),
          ),
        ),
    ).toBeTruthy();
    await save("review");
    await page.keyboard.press("Escape");
    await expect(panel).not.toBeVisible();
    single = true;
    await page.reload();
    await expect(pending).toContainText("Review the project summary", {
      timeout: 20_000,
    });
    await save("resume");
    if (name === "phone") {
      await page.setViewportSize({ width: 360, height: 656 });
      await expect(page.getByTestId("chat-send-button")).toBeInViewport({
        ratio: 1,
      });
    }
    await pending.click();
    await expect(page).toHaveURL(/#\/workspace\/realtime\/echo-assistant/);
  });
}

for (const [name, width, height] of [
  ["desktop", 1440, 900],
  ["phone", 360, 640],
] as const) {
  test(`deadline, failed history and results stay separate on ${name}`, async ({
    authedPage: page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      document.cookie = "locale=zh-CN; path=/";
      localStorage.setItem("echo_locale", "zh-CN");
    });
    const timestamp = (minutes: number) =>
      new Date(Date.now() + minutes * 60000).toISOString();
    const failures = Array.from({ length: 9 }, (_, i) => ({
      ...activity(`archive-${i}`, `周报资料整理 · 第 ${i + 1} 周`),
      status: "failed",
      reason: "network_error",
    }));
    const results = Array.from({ length: 18 }, (_, i) => ({
      ...activity(`result-${i}`, `项目会议纪要 · 第 ${i + 1} 周`),
      status: "completed",
      state: "completed",
    }));
    const firstTitle = "核对周报收件人";
    const due = timestamp(12);
    const decisions = [
      {
        ...activity("expired", "旧版提案"),
        approval_expires_at: timestamp(-1),
      },
      { ...activity("paused", "已移交他人"), approval_required: false },
      {
        ...activity("later", "确认下周的项目排期"),
        approval_expires_at: timestamp(35),
      },
      {
        ...activity("echo-assistant", firstTitle),
        approval_expires_at: due,
        updated_at: timestamp(-10),
      },
      { ...activity("input", "补充会议地点"), status: "waiting_input" },
    ];
    let showPending = false;
    const writes: string[] = [];
    await page.route("**/api/assistant/activity*", (route) => {
      const active = showPending ? decisions : [];
      return route.fulfill({
        json: {
          schema: "echo.assistant_activity.v1",
          items: [...failures, ...results, ...active],
          summary: {
            attention: failures.length + active.length,
            working: 0,
            completed: results.length,
          },
          has_more: false,
        },
      });
    });
    await page.route("**/api/task-runs/*/approval-decision*", (route) => {
      writes.push(route.request().method());
      return route.fulfill({ status: 409 });
    });
    const save = async (state: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: info.outputPath(`${name}-${state}.png`),
        animations: "disabled",
      });
    };
    await page.goto("/#/workspace/realtime/new");
    const record = page.getByTestId("task-link-attention");
    const completed = page.getByTestId("task-link-completed");
    await expect(completed).toHaveText(/已完成 18 项/, { timeout: 20_000 });
    await expect(record).toHaveText(/失败记录 9 项/);
    await expect(record).toBeInViewport({ ratio: 1 });
    await expect(completed).toBeInViewport({ ratio: 1 });
    await save("history");
    await completed.click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("button", { name: "查看结果" })).toHaveCount(
      18,
    );
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await record.click();
    await expect(panel.getByRole("button", { name: "查看详情" })).toHaveCount(
      9,
    );
    await expect(panel.getByRole("button", { name: "查看审批" })).toHaveCount(
      0,
    );
    showPending = true;
    await panel.getByRole("button", { name: "刷新" }).click();
    await expect(
      panel.getByRole("tab", { name: /历史记录\s*11/ }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(panel.getByText("审批已过期")).toBeAttached();
    await expect(panel.getByText("当前无法审批")).toBeAttached();
    await panel.getByRole("tab", { name: /等你处理\s*3/ }).click();
    const approvals = panel.getByRole("button", { name: "查看审批" });
    await expect(approvals).toHaveCount(2);
    await expect(panel.getByRole("listitem").first()).toContainText(firstTitle);
    await expect(panel.locator("time").first()).toHaveAttribute(
      "datetime",
      due,
    );
    await expect(panel.getByText("旧版提案")).toHaveCount(0);
    await expect(panel.getByText("已移交他人")).toHaveCount(0);
    await expect(approvals.first()).toBeInViewport({ ratio: 1 });
    expect(
      await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBeTruthy();
    await save("priority");
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(record).toContainText("等你处理 3 项");
    await expect(record).toContainText(firstTitle);
    await expect(record).toContainText("截止");
    await save("deadline");
    await record.click();
    await approvals.first().click();
    await expect(page).toHaveURL(/#\/workspace\/realtime\/echo-assistant/);
    expect(writes).toEqual([]);
  });
}

test("a phone reviews a draft before submitting its exact edits", async ({
  authedPage: page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const item = {
    id: "draft-1",
    kind: "email_draft",
    status: "unread",
    title: "Weekly review",
    summary: "Confirm the release checklist",
    action_payload: {
      account_id: "demo",
      to: "team@example.invalid",
      subject: "Weekly review",
      body: "Please review the list.",
    },
    created_at: new Date().toISOString(),
  };
  const requests: unknown[] = [];
  await page.route("**/api/assistant/briefings/**/resolve*", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        item: { ...item, status: "approved", execution_result: { sent: true } },
      },
    });
  });
  await page.route("**/api/assistant/pulse", (route) =>
    route.fulfill({
      json: {
        schema: "echo.assistant_pulse.v1",
        period: "morning",
        stats: { unread_briefings: requests.length ? 0 : 1 },
        cards: requests.length
          ? []
          : [
              {
                ...item,
                id: "pulse:1",
                category: "attention",
                priority: "high",
                source_item_id: item.id,
                can_resolve: true,
                follow_up_prompt: "Check the draft",
              },
            ],
      },
    }),
  );
  await page.route("**/api/assistant/duties", (route) =>
    route.fulfill({
      json: {
        duties: [],
        global_paused: false,
        briefing_items: requests.length ? [] : [item],
      },
    }),
  );
  await page.goto("/#/workspace/realtime/echo-assistant?agent=echo");
  const entry = page.getByRole("button", { name: /Review draft|审核草稿/ });
  await entry.click({ timeout: 20_000 });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/^(To|收件人)$/)).toHaveValue(
    "team@example.invalid",
  );
  const body = dialog.getByRole("textbox", { name: /^(Message|正文)$/ });
  await expect(body).toHaveValue("Please review the list.");
  await dialog.getByRole("button", { name: /Cancel|取消/ }).click();
  expect(requests).toHaveLength(0);
  await entry.click();
  await body.fill("Please review the updated list.");
  const send = dialog.getByRole("button", {
    name: /Approve and send|批准并发送/,
  });
  await send.scrollIntoViewIfNeeded();
  await expect(send).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy();
  await page.screenshot({
    path: info.outputPath("phone-draft.png"),
    animations: "disabled",
  });
  await send.click();
  await expect(dialog).toBeHidden();
  expect(requests).toEqual([
    {
      status: "approved",
      send_now: true,
      draft_override: {
        account_id: "demo",
        to: "team@example.invalid",
        subject: "Weekly review",
        body: "Please review the updated list.",
      },
    },
  ]);
});
