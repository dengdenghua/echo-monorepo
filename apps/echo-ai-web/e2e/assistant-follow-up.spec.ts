import { test, expect } from "@playwright/test";

// This scenario writes personal settings. Only the disposable full stack may run it.
if (
  process.env.ECHO_E2E_TEST_MATCH?.split(",").includes(
    "assistant-follow-up.spec.ts",
  )
) {
  test("a daily check survives loss of connectivity with corrected private memory", async ({
    page,
  }, info) => {
    if (
      !info.config.configFile?.endsWith("playwright.full.config.ts") ||
      process.env.ECHO_E2E_REUSE_SERVER === "1" ||
      !["localhost", "127.0.0.1"].includes(
        process.env.GATEWAY_HOST || "127.0.0.1",
      )
    )
      throw Error("Requires an isolated loopback server");
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 500 && /\/api\/(assistant|memory)\//.test(res.url()))
        errors.push(res.status() + " " + res.url());
    });
    await page.addInitScript(() => {
      document.cookie = "locale=zh-CN; path=/";
      localStorage.setItem("echo_locale", "zh-CN");
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#/workspace/realtime/echo-assistant?agent=echo");
    const open = page
      .getByTestId("echo-assistant-empty-hub")
      .getByRole("button", { name: "巡检与记忆" });
    const dialog = page.getByRole("dialog", { name: "个人巡检" });
    const click = async (name: string) =>
      dialog
        .getByRole("button", { name, exact: true })
        .click({ timeout: 12000 });
    const input = dialog.getByLabel("想让 Echo 记住什么？");
    const save = async (content: string, button = "记住") => {
      await input.fill(content);
      await click(button);
      await expect(dialog.getByText(content, { exact: true })).toBeVisible();
    };
    const snap = async (name: string) => {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(name + ".png"),
        animations: "disabled",
      });
    };
    await open.click({ timeout: 30000 });
    await save("周五前核对项目上线清单");
    await click("修改");
    // A second editor saves while this form is open. Never overwrite their correction.
    const goal = (
      await (await page.request.get("/api/memory")).json()
    ).facts.find(
      (f: { content: string }) => f.content === "周五前核对项目上线清单",
    );
    const external = await page.request.patch(
      "/api/memory/facts/" + encodeURIComponent(goal.id),
      {
        data: {
          expected_content: goal.content,
          content: "周五前核对项目上线步骤",
        },
      },
    );
    expect(external.ok()).toBe(true);
    await input.fill("旧版本修改");
    await click("保存修改");
    await expect(
      dialog.getByText("这条记忆已更新，请重新打开再修改。"),
    ).toBeVisible();
    await click("取消");
    await expect(dialog.getByText("周五前核对项目上线步骤")).toBeVisible();
    await click("修改");
    await save("周五前核对上线清单和回滚方案", "保存修改");
    await click("偏好");
    await save("始终用英文回复");
    await save("以后改用中文回复");
    await expect(dialog.getByText("始终用英文回复")).toHaveCount(0);
    await click("开启每日巡检");
    await dialog.getByLabel("服务所在时区").fill("08:45");
    await click("保存时间");
    await expect(dialog.getByLabel("服务所在时区")).toHaveValue("08:45");
    await click("立即巡检");
    await expect(dialog.getByText("0 项待确认 · 1 个目标")).toBeVisible();
    await snap("desktop");
    await click("暂停");
    await expect(
      dialog.getByRole("button", { name: "立即巡检" }),
    ).toBeDisabled();
    await page.context().setOffline(true);
    try {
      await expect
        .poll(() => page.evaluate(() => navigator.onLine))
        .toBe(false);
      await expect(
        page.evaluate(() =>
          fetch("/api/assistant/duties", { cache: "no-store" }).then(
            () => false,
            () => true,
          ),
        ),
      ).resolves.toBe(true);
    } finally {
      await page.context().setOffline(false);
    }
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
    await click("恢复");
    await expect(
      dialog.getByRole("button", { name: "立即巡检" }),
    ).toBeEnabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await open.click();
    await expect(dialog.getByLabel("服务所在时区")).toHaveValue("08:45");
    await expect(dialog.getByText("以后改用中文回复")).toBeVisible();
    await expect(dialog.getByText("0 项待确认 · 1 个目标")).toBeVisible();
    await snap("phone");
    await page.setViewportSize({ width: 1920, height: 1080 });
    await snap("wide");
    await dialog
      .getByRole("listitem")
      .filter({ hasText: "周五前" })
      .getByRole("button", { name: "归档" })
      .click();
    await expect(dialog.getByText("周五前核对上线清单和回滚方案")).toHaveCount(
      0,
    );
    await click("立即巡检");
    await expect(dialog.getByText("0 项待确认 · 0 个目标")).toBeVisible();
    await page.keyboard.press("Escape");
    const card = page
      .getByTestId("pulse-briefing-card")
      .filter({ hasText: "本地巡检" });
    await expect(card).toHaveCount(1);
    await expect(card.getByRole("button", { name: "批准" })).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("briefing.png"),
      animations: "disabled",
    });
    await card.getByRole("button", { name: "标为已读" }).click();
    await expect(card).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
