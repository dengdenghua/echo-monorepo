import { workspaceScenarios } from "../../../packages/web-shared/e2e/workspace-scenarios";
import { expect, test } from "./fixtures";

const connect = /^(Connect folder or remote directory|连接文件夹或远程目录)$/;

// A single workspace deliberately hides the switcher. Supply two choices
// without connecting the browser to an actual remote filesystem. Preserve
// the rest of the feature catalog so unrelated shell behavior stays real.
test.describe("Workspace collaboration smoke", () => {
  test.beforeEach(async ({ desktopPage: page }) => {
    await page.route("**/api/feature-flags", async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      const body = await response.json();
      const flags = body.flags.filter((entry: { name: string }) => entry.name !== "ui.remote_workspace");
      flags.push({ name: "ui.remote_workspace", value: true, source: "file" });
      await route.fulfill({ response, json: { ...body, flags } });
    });
    await page.route("**/api/workspaces", (route) => route.fulfill({
      json: { workspaces: ["Design", "Research"].map((name) => ({
        id: name.toLowerCase(), name, mount_type: "local", mount_target: "/tmp/" + name,
      })) },
    }));
    await page.goto("/#/workspace/realtime/new?agent=general");
  });

  test("workspace switcher filters the available folders", async ({ desktopPage: page }) => {
    const switcher = page.getByRole("button", { name: /^(Switch workspace|切换工作空间)$/ });
    await expect(switcher).toBeVisible({ timeout: 30_000 });
    await switcher.click();
    const menu = page.getByRole("dialog", { name: /^(Workspaces|工作空间)$/ });
    await expect(menu.getByText("Design", { exact: true })).toBeVisible();
    await menu.getByRole("textbox").fill("Research");
    await expect(menu.getByText("Research", { exact: true })).toBeVisible();
    await expect(menu.getByText("Design", { exact: true })).toHaveCount(0);
    await menu.getByRole("textbox").press("Escape");
    await expect(menu).toBeHidden();
    await expect(switcher).toBeFocused();
  });

  test("the switcher opens the mount point dialog", async ({ desktopPage: page }) => {
    await page.getByRole("button", { name: /^(Switch workspace|切换工作空间)$/ }).click();
    await page.getByRole("button", { name: connect }).click();
    await expect(page.getByRole("heading", { name: connect })).toBeVisible();
  });
});


workspaceScenarios("os");
