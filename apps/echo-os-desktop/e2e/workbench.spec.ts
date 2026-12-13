import {
  dock,
  expect,
  openFromLaunchpad,
  openWorkbench,
  revealDock,
  signIn,
  test,
} from "./fixtures";

/**
 * 工作台: the Agent workbench as a desktop window, its composer, and the
 * state a fresh device is in before any model is connected.
 */

test.describe("工作台 window", () => {
  test("opens from the Launchpad as one desktop window that minimizes to the Dock", async ({
    desktopPage: page,
  }) => {
    const workbench = await openWorkbench(page);
    const agentWindows = page.locator('[data-window-id^="agent-window:"]');
    await expect(agentWindows).toHaveCount(1);
    await expect(
      workbench.getByRole("heading", { name: "新对话", level: 1 }),
    ).toBeVisible();
    await expect(workbench.getByTestId("chat-composer-input")).toHaveValue("");
    await expect(workbench.getByTestId("chat-send-button")).toBeDisabled();
    // Tool calls ask for approval unless the owner changes it.
    await expect(workbench.getByTestId("permission-mode-trigger")).toHaveText(
      /询问审批/,
    );
    await expect(
      workbench.getByTestId("chat-composer").getByRole("button", { name: "echo · 自动" }),
    ).toBeVisible();

    // Opening it again focuses the same window instead of stacking copies.
    await openFromLaunchpad(page, "工作台");
    await expect(agentWindows).toHaveCount(1);

    await workbench.getByRole("button", { name: "最小化工作台" }).click();
    await expect(workbench).toBeHidden();
    await revealDock(page);
    const restore = dock(page).getByRole("button", {
      name: "工作台 · 点击恢复窗口",
    });
    await expect(restore).toBeVisible();
    await restore.click();
    await expect(workbench).toBeVisible();
    await expect(workbench.getByTestId("chat-composer-input")).toBeVisible();

    await workbench.getByRole("button", { name: "关闭工作台" }).click();
    await expect(agentWindows).toHaveCount(0);
  });

  test("a first task on a fresh device hands off to model setup", async ({
    desktopPage: page,
  }, testInfo) => {
    const workbench = await openWorkbench(page);
    const prompt = `整理个人空间里的文件 ${Date.now()}`;
    const input = workbench.getByTestId("chat-composer-input");
    await input.fill(prompt);
    await expect(workbench.getByTestId("chat-send-button")).toBeEnabled();
    await workbench.getByTestId("chat-send-button").click();

    const conversation = workbench.getByRole("log");
    await expect(conversation.getByText(prompt, { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    // No model is connected: the turn stops with a hand-off, not a raw error.
    const setup = conversation.getByTestId("model-setup-actions");
    await expect(setup).toBeVisible({ timeout: 30_000 });
    await expect(
      setup.getByRole("button", { name: "连接 OpenCode" }),
    ).toBeVisible();
    await expect(conversation).not.toContainText("ANTHROPIC_API_KEY");
    await expect(
      workbench.getByRole("heading", { name: prompt, level: 1 }),
    ).toBeVisible();
    // The task keeps its goal as its title in the conversation list.
    await expect(
      workbench.getByRole("link", { name: new RegExp(prompt) }),
    ).toBeVisible();

    await setup.getByRole("button", { name: "添加模型" }).click();
    // The workbench opens its model dialog with the connection form ready.
    const form = page.getByRole("dialog", { name: "接入 API 模型" });
    await expect(form).toBeVisible();
    await expect(form.getByRole("combobox", { name: /提供方/ })).toHaveValue(
      "openai",
    );
    await page.screenshot({
      path: testInfo.outputPath("os-model-setup.png"),
      animations: "disabled",
    });
  });

  test("the composer inserts the Plan command as a prefix", async ({
    desktopPage: page,
  }) => {
    const workbench = await openWorkbench(page);
    await workbench.getByTestId("chat-tools-trigger").click();
    await page.getByTestId("chat-commands-submenu").hover();
    await expect(page.getByTestId("chat-insert-codex-plan")).toBeVisible();
    await page.getByTestId("chat-insert-codex-plan").click();
    await expect(workbench.getByTestId("composer-command-prefix")).toHaveText(
      "Plan",
    );
    await expect(workbench.getByTestId("chat-composer-input")).toHaveValue("");
    await expect(workbench.getByTestId("chat-send-button")).toBeDisabled();
  });

  test("a deep link to a missing conversation settles into an empty, usable workbench", async ({
    page,
  }) => {
    await signIn(page, "/#/workspace/realtime/does-not-exist-thread");
    const workbench = page.getByRole("dialog", { name: "工作台" });
    await expect(workbench).toBeVisible({ timeout: 30_000 });
    await expect(
      workbench.getByRole("status").filter({ hasText: "还没有消息" }),
    ).toBeVisible({ timeout: 30_000 });
    const input = workbench.getByTestId("chat-composer-input");
    await expect(input).toBeVisible();
    await input.fill("继续");
    await expect(workbench.getByTestId("chat-send-button")).toBeEnabled();
  });
});
