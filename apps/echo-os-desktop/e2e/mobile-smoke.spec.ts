import type { Locator, Page } from "@playwright/test";
import {
  desktop,
  dock,
  expect,
  lockScreenPassword,
  openSystemApp,
  openWorkbench,
  signIn,
  test,
} from "./fixtures";

async function expectNoHorizontalOverflow(
  page: Page,
  locator: Locator,
  label: string,
) {
  const overflow = await locator.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      viewportWidth: window.innerWidth,
      bodyScrollWidth: document.documentElement.scrollWidth,
    };
  });

  expect(
    overflow.left,
    `${label} should not overflow left`,
  ).toBeGreaterThanOrEqual(-1);
  expect(
    overflow.right,
    `${label} should not overflow right`,
  ).toBeLessThanOrEqual(overflow.viewportWidth + 1);
  expect(
    overflow.scrollWidth,
    `${label} should not scroll sideways inside`,
  ).toBeLessThanOrEqual(overflow.clientWidth + 1);
  expect(
    overflow.bodyScrollWidth,
    `${label} should not create page-level horizontal scroll`,
  ).toBeLessThanOrEqual(overflow.viewportWidth + 1);
}

test.describe("Mobile desktop smoke", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the lock screen and desktop fit a phone", async ({ page }, testInfo) => {
    await page.goto("/");
    await expect(lockScreenPassword(page)).toBeVisible({ timeout: 60_000 });
    await expectNoHorizontalOverflow(
      page,
      lockScreenPassword(page),
      "lock screen password",
    );
    await expectNoHorizontalOverflow(
      page,
      page.getByRole("button", { name: "进入桌面" }),
      "sign-in button",
    );

    await signIn(page);
    await expect(page.getByRole("button", { name: "ECHO 菜单" })).toBeVisible();
    await expectNoHorizontalOverflow(
      page,
      desktop(page).getByRole("textbox", { name: "输入意图" }),
      "intent bar",
    );
    // The first Dock items stay reachable at phone width.
    for (const app of ["文件", "应用库", "工作台", "AI 浏览器"]) {
      const item = dock(page).getByRole("button", { name: app, exact: true });
      await expect(item).toBeInViewport({ ratio: 1 });
    }
    await page.screenshot({
      path: testInfo.outputPath("os-phone.png"),
      animations: "disabled",
    });
    const input = desktop(page).getByRole("textbox", { name: "输入意图" });
    await input.fill("复核本周任务进展，整理一份进度报告");
    const inputBox = await input.boundingBox();
    expect(inputBox?.width).toBeGreaterThan(230);
    await expect(
      desktop(page).getByRole("button", { name: "提交意图" }),
    ).toBeInViewport({ ratio: 1 });
  });

  test("工作台 window and its composer fit a phone", async ({
    desktopPage: page,
  }, testInfo) => {
    const workbench = await openWorkbench(page);
    await expectNoHorizontalOverflow(page, workbench, "工作台 window");
    const composer = workbench.getByTestId("chat-composer");
    await expect(composer).toBeVisible();
    await expectNoHorizontalOverflow(page, composer, "composer");
    await workbench.getByTestId("chat-composer-input").fill("看看今天的任务");
    await expect(workbench.getByTestId("chat-send-button")).toBeEnabled();
    await expect(workbench.getByTestId("chat-send-button")).toBeInViewport({
      ratio: 1,
    });
    await page.screenshot({
      path: testInfo.outputPath("os-phone-workbench.png"),
      animations: "disabled",
    });
  });

  test("系统设置 switches every section from its phone picker", async ({
    desktopPage: page,
  }) => {
    await page.getByRole("button", { name: "ECHO 菜单" }).click();
    await page.getByRole("button", { name: "系统设置…" }).click();
    const settings = page.getByRole("dialog", { name: "系统设置" });
    await expect(settings).toBeVisible();
    await expectNoHorizontalOverflow(page, settings, "settings window");

    const picker = settings.getByRole("combobox", { name: "设置分类" });
    await expect(picker).toBeVisible();
    const sections = await picker.locator("option").allTextContents();
    expect(sections.length).toBeGreaterThanOrEqual(10);
    for (const section of sections) {
      await picker.selectOption({ label: section });
      await expect(
        settings.getByRole("heading", { name: section, level: 1 }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(
        page,
        settings,
        `settings section ${section}`,
      );
    }
  });

  test("a phone can review a long request and decide its exact version once", async ({
    page,
  }, testInfo) => {
    const decisions: unknown[] = [];
    const version = "a".repeat(64);
    const task = {
      id: "review-on-phone",
      source: "echo-agent",
      threadId: "phone-thread",
      kind: "loop",
      title: "导出季度项目报告",
      status: "waiting_approval",
      displayStatus: "waiting_approval",
      agentId: "eve",
      runtimeCapabilityGroups: [],
      capabilityDecisions: [],
      activity: [],
      approval: {
        required: true,
        version,
        tool: "write_text_file",
        action: "ask",
        reason: [
          "请核对文件范围和保存位置。此次操作仅写入本地项目文件夹。",
          ...Array.from(
            { length: 16 },
            (_, i) => `项目报告 / 第 ${i + 1} 份 / 待导出`,
          ),
          "projects/" + "2026-quarterly-".repeat(12) + "report.pdf",
          "已列出全部文件。",
        ].join("\n"),
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      },
    };
    await page.route("**/api/appliance/tasks?*", (route) =>
      route.fulfill({
        json: {
          schema: "echo.task_projection.v1",
          available: true,
          generatedAt: new Date().toISOString(),
          tasks: decisions.length ? [] : [task],
          counts: {
            total: decisions.length ? 0 : 1,
            waitingApproval: decisions.length ? 0 : 1,
            active: 0,
            paused: 0,
            recoveryNeeded: 0,
            failed: 0,
            completed: 0,
          },
          auditIntegrity: { available: true, ok: true, entriesChecked: 0 },
        },
      }),
    );
    await page.route("**/api/task-runs/*/approval-decision", (route) => {
      decisions.push({
        path: new URL(route.request().url()).pathname,
        body: route.request().postDataJSON(),
      });
      return route.fulfill({
        json: {
          schema: "echo.task_run_approval_decision.v1",
          task_run: { task_id: task.id, status: "running" },
          lease_health: {},
        },
      });
    });
    await page.setViewportSize({ width: 360, height: 640 });
    await signIn(page);
    const badge = page.getByTestId("menubar-pending-approvals");
    await expect(badge).toHaveAccessibleName("待审批 1");
    await expect(badge).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page, badge, "compact approval badge");
    const fitsBar = await badge.evaluate((node) => {
      const bar = node.closest(".mac-menu-bar")!.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      return (
        rect.top >= bar.top &&
        rect.bottom <= bar.bottom &&
        node.scrollHeight <= node.clientHeight + 1
      );
    });
    expect(fitsBar).toBe(true);
    await badge.click();
    const inbox = page.getByRole("dialog", { name: "审批收件箱", exact: true });
    const approve = inbox.getByRole("button", { name: "批准操作" });
    await expect(approve).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page, inbox, "inbox with a long task");
    await approve.click();
    const review = inbox.getByRole("alertdialog");
    const cancel = review.getByRole("button", { name: "取消" });
    const confirm = review.getByRole("button", { name: "确认", exact: true });
    await expect(cancel).toBeFocused();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    const details = review.getByRole("region", { name: "审批详情" });
    await expectNoHorizontalOverflow(page, details, "approval details");
    await expect(review).toBeInViewport({ ratio: 1 });
    const closeBox = await inbox
      .getByRole("button", { name: "关闭审批收件箱" })
      .boundingBox();
    const headingBox = await review.getByRole("heading").boundingBox();
    expect(headingBox!.y).toBeGreaterThanOrEqual(
      closeBox!.y + closeBox!.height,
    );
    await page.screenshot({
      path: testInfo.outputPath("os-phone-approval-review.png"),
      animations: "disabled",
    });
    await page.keyboard.press("PageDown");
    await expect
      .poll(() => details.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await details.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect
      .poll(() =>
        details.evaluate(
          (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
        ),
      )
      .toBeLessThanOrEqual(1);
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await cancel.click();
    await expect(approve).toBeFocused();
    expect(decisions).toHaveLength(0);
    await approve.click();
    await confirm.click();
    await expect(inbox.getByText("操作已批准")).toBeVisible();
    await expect(approve).toHaveCount(0);
    expect(decisions).toEqual([
      {
        path: "/api/task-runs/review-on-phone/approval-decision",
        body: {
          approved: true,
          reason: "设备管理员从审批收件箱批准任务操作",
          expected_approval_version: version,
        },
      },
    ]);
  });

  test("任务空间 and 审批收件箱 open as phone-width windows", async ({
    desktopPage: page,
  }, testInfo) => {
    for (const app of ["任务空间", "审批收件箱"] as const) {
      const appWindow = await openSystemApp(page, app);
      await expect(appWindow).toBeVisible();
      await expectNoHorizontalOverflow(page, appWindow, `${app} window`);
      await page.setViewportSize({ width: 360, height: 740 });
      await expect(async () => {
        await expectNoHorizontalOverflow(page, appWindow, `${app} at 360px`);
        const title = page.locator(".mac-menu-left .mac-menu-button").filter({ hasText: app });
        await expectNoHorizontalOverflow(page, title, `${app} menu title at 360px`);
        const clock = page.getByRole("button", { name: /^通知中心/ });
        await expect(clock).toBeInViewport({ ratio: 1 });
        const badge = clock.locator(".mac-notification-count");
        if (await badge.count()) {
          await expect(badge).toBeInViewport({ ratio: 1 });
        }
      }).toPass({ timeout: 5_000 });
      await expect(
        appWindow.getByRole("button", { name: `关闭${app}` }),
      ).toBeInViewport({ ratio: 1 });
      if (app === "审批收件箱") {
        await page.screenshot({
          path: testInfo.outputPath("os-phone-approvals.png"),
          animations: "disabled",
        });
      }
      await appWindow.getByRole("button", { name: `关闭${app}` }).click();
      await expect(appWindow).toHaveCount(0);
      await page.setViewportSize({ width: 390, height: 844 });
    }
  });
});
