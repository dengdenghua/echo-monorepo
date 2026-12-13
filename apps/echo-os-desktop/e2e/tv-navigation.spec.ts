import { desktop, expect, revealDock, test } from "./fixtures";

test.describe("Desktop to living room", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the owner can navigate the TV shelf and return from Echo with a remote", async ({
    desktopPage: page,
  }, testInfo) => {
    await expect(desktop(page).getByRole("textbox", { name: "输入意图" })).toBeVisible();
    await revealDock(page);
    await page.screenshot({
      path: testInfo.outputPath("os-desktop.png"),
      animations: "disabled",
    });
    await page.getByRole("button", { name: "娱乐模式", exact: true }).click();
    await expect(page.getByTestId("tv-shell")).toBeVisible();
    await page.setViewportSize({ width: 1920, height: 1080 });
    const home = page.getByRole("region", { name: "娱乐模式首页" });
    const echo = home.getByRole("button", { name: "呼出 Echo" });
    await expect(echo).toBeFocused();
    await page.keyboard.press("ArrowRight");
    const library = home.getByRole("button", { name: "影视库", exact: true });
    await expect(library).toBeFocused();
    await expect(library).toBeInViewport({ ratio: 1 });
    await expect(home).toHaveAttribute("data-selected-app", "library");
    await page.screenshot({
      path: testInfo.outputPath("os-tv.png"),
      animations: "disabled",
    });
    await page.keyboard.press("ArrowLeft");
    await expect(echo).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Echo 对话" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(echo).toBeFocused();
  });
});
