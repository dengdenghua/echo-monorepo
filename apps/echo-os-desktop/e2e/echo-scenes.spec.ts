import { resolve } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import {
  desktop,
  dock,
  expect,
  openSystemApp,
  revealDock,
  lockScreenPassword,
  test,
} from "./fixtures";

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images)
        .filter(
          (image) =>
            image.currentSrc &&
            image.getBoundingClientRect().width > 0 &&
            image.loading !== "lazy",
        )
        .map((image) => image.decode().catch(() => undefined)),
    );
  });
  await page.screenshot({
    path: info.outputPath(name + ".png"),
    animations: "disabled",
  });
}

async function art(page: Page, expected: string) {
  await expect
    .poll(
      () =>
        desktop(page)
          .locator(".desktop-wallpaper img")
          .last()
          .evaluate((node: HTMLImageElement) =>
            node.complete && node.naturalWidth > 0 ? node.currentSrc : "",
          ),
      { timeout: 12000 },
    )
    .toContain(expected);
  await expect(
    desktop(page).locator(".desktop-wallpaper-art-layer-prev"),
  ).toHaveCount(0);
}

async function expectIcon(surface: Locator, id: string) {
  const icon = surface.locator("svg[data-icon]");
  await expect(icon).toHaveAttribute("data-icon", id);
  await expect(icon).toBeVisible();
}

test.use({ viewport: { width: 1440, height: 900 } });
test("the sign-in screen uses the built-in dark artwork", async ({
  page,
}, info) => {
  await page.goto("/");
  await expect(lockScreenPassword(page)).toBeVisible({ timeout: 60000 });
  await expectIcon(
    page.locator(".mac-login-screen .echo-os-brand"),
    "echo-brand",
  );
  const image = page.locator(".mac-login-screen .desktop-wallpaper-art");
  await expect(image).toHaveAttribute(
    "src",
    "/echo/wallpaper-living-2560.webp",
  );
  await expect(image).toHaveJSProperty("complete", true);
  expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(
    page.viewportSize()!.width,
  );
  await capture(page, info, "lock");
});
test("work mode follows the chosen tone and keeps its wallpaper and shortcuts", async ({
  desktopPage: page,
}, info) => {
  const root = desktop(page);
  await expect(root.getByRole("textbox", { name: "输入意图" })).toBeVisible();
  await expectIcon(root.locator(".intent-stage .echo-os-brand"), "echo-brand");
  await art(page, "wallpaper-serenity-");
  await revealDock(page);
  await capture(page, info, "work-light");
  const folder = dock(page)
    .locator('.dock-item:has(svg[data-icon="folder"])')
    .first();
  await folder.hover();
  const sheet = folder.locator(".echo-paper");
  if (
    await page.evaluate(
      () =>
        matchMedia("(prefers-reduced-motion:no-preference) and (update:fast)")
          .matches,
    )
  ) {
    await expect(sheet).not.toHaveCSS("transform", "none");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(sheet).toHaveCSS("transform", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  await page.mouse.move(12, 120);
  await page.getByRole("button", { name: "快速切换桌面主题" }).click();
  await expect(root).toHaveClass(/theme-glass/);
  await art(page, "wallpaper-living-2560");
  await expect(page.getByText(/桌面主题已切换为/)).toHaveCount(0);
  await revealDock(page);
  await capture(page, info, "work-dark");
  const settings = await workGallery(page);
  await expect(settings.locator("[data-scene-id]")).toHaveCount(15);
  await expect(
    settings.locator('[data-scene-id="origin"], [data-scene-id="orbit"]'),
  ).toHaveCount(0);
  await expect(
    settings.getByRole("button", { name: "自然风景", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await capture(page, info, "work-gallery");
  await settings
    .getByRole("button", { name: "自然 · 暮湾", exact: true })
    .click();
  await art(page, "wallpaper-nature-");
  await settings
    .getByRole("button", { name: "生境 · 雾林", exact: true })
    .click();
  await art(page, "wallpaper-living-");
  await expect(settings.locator('[data-scene-id="living"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.reload();
  await expect(root.locator(".echo-forest-light")).toBeAttached({
    timeout: 18000,
  });
  await art(page, "wallpaper-living-");
  await expect(root).toHaveAttribute("data-wallpaper-brightness", "dark");
  if (
    await page.evaluate(
      () =>
        matchMedia("(prefers-reduced-motion:no-preference) and (update:fast)")
          .matches,
    )
  ) {
    await expect(root.locator(".echo-forest-light")).toHaveCSS(
      "animation-name",
      "echo-drifting-mist",
    );
  }
  await capture(page, info, "work-forest");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(root.locator(".echo-forest-light")).toHaveCSS(
    "animation-name",
    "none",
  );
  await page.setViewportSize({ width: 2560, height: 1080 });
  await capture(page, info, "work-wide");
});

test("work menu bar centers the mode switch and restores windows in each theme", async ({
  desktopPage: page,
}) => {
  const bar = desktop(page).locator(".mac-menu-bar");
  const trigger = bar.getByRole("button", { name: "空间与模式控制" });
  const panel = bar.getByRole("dialog", { name: "空间与模式面板" });
  const simple = panel.getByRole("button", { name: /简洁桌面/ });
  const workspace = panel.getByRole("button", { name: /多窗口工作台/ });
  const system = bar.getByRole("button", { name: "ECHO 菜单" });
  for (const theme of ["theme-white", "theme-glass", "theme-dark"]) {
    if (theme !== "theme-white") {
      await page.emulateMedia({
        reducedMotion: theme === "theme-glass" ? "reduce" : "no-preference",
      });
      await bar.getByRole("button", { name: "快速切换桌面主题" }).click();
    }
    await expect(bar).toHaveAttribute("data-theme", theme);
    await expect(bar).toHaveCSS("height", "28px");
    await expect(trigger).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const offset = await trigger.evaluate((button) => {
      const { left, right } = button.getBoundingClientRect();
      return Math.abs((left + right - window.innerWidth) / 2);
    });
    expect(offset).toBeLessThan(1);

    await system.click();
    await expect(system).toHaveAttribute("aria-expanded", "true");
    await trigger.click();
    await expect(system).toHaveAttribute("aria-expanded", "false");
    await expect(bar.locator(".mac-menu-dropdown")).toHaveCount(1);
    await expect(simple).toHaveAttribute("aria-pressed", "true");
    await expect(simple.locator(".mac-workspace-check")).toBeVisible();
    if (theme === "theme-glass") {
      await expect(panel).toHaveCSS("animation-name", "none");
      // The shared reduced-motion policy uses a 0.01ms duration so that
      // transitionend listeners still run on engines that rely on them.
      const duration = await trigger
        .locator(".mac-workspace-chevron")
        .evaluate((icon) =>
          parseFloat(getComputedStyle(icon).transitionDuration),
        );
      expect(duration).toBeLessThanOrEqual(0.00001);
    }
    await trigger.press("ArrowDown");
    await expect(simple).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();

    const settings = await openSystemApp(page, "系统设置");
    await expect(settings).toBeVisible();
    await trigger.click();
    await expect(workspace.locator(".mac-workspace-check")).toBeVisible();
    await simple.click();
    await expect(settings).toBeHidden();
    await trigger.click();
    await workspace.click();
    await expect(settings).toBeVisible();
    await settings.getByRole("button", { name: "关闭系统设置" }).click();
    await trigger.click();
    await simple.click();
  }
});

test("redesigned icons span the work launchpad and TV directory in reduced motion", async ({
  desktopPage: page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const brand = desktop(page).locator(".intent-stage .echo-os-brand");
  await expectIcon(brand, "echo-brand");
  await expect(brand).toHaveCSS("animation-name", "none");
  await revealDock(page);
  const opener = dock(page).getByRole("button", {
    name: "应用库",
    exact: true,
  });
  await expectIcon(opener, "grid");
  await opener.click();
  const launchpad = page.getByRole("dialog", { name: "应用库" });
  await expect(
    launchpad.getByRole("textbox", { name: "搜索应用" }),
  ).toBeVisible();
  const activePage = launchpad.locator(".mac-launchpad-grid:not([inert])");
  for (const [name, icon] of Object.entries({
    工作台: "echo-brand",
    "AI 浏览器": "globe",
    文件: "folder",
    任务空间: "checklist",
    组织与云盘: "organization",
    系统设置: "gear",
  })) {
    await expectIcon(
      activePage.getByRole("button", { name, exact: true }),
      icon,
    );
  }
  await capture(page, info, "work-launchpad");
  await page.keyboard.press("Escape");
  await expect(launchpad).toHaveCount(0);

  await page.getByRole("button", { name: "娱乐模式", exact: true }).click();
  const shell = page.getByTestId("tv-shell");
  await expect(shell).toBeVisible();
  await page.setViewportSize({ width: 1920, height: 1080 });
  const home = shell.getByRole("region", { name: "娱乐模式首页" });
  await expect(home).toBeVisible();
  if ((await home.getAttribute("data-ambient")) === "true") {
    await page.keyboard.press("Enter");
    await expect(home).toHaveAttribute("data-ambient", "false");
  }
  const apps = home.locator('[data-home-id="apps"]');
  await expectIcon(apps, "grid");
  await apps.focus();
  await expect(apps).toBeFocused();
  await expect(apps.locator(".echo-block")).toHaveCSS("transform", "none");
  await expect(apps.locator(".tv-app-tile")).toHaveCSS("transform", "none");
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await expect(apps.locator(".tv-art-outline")).toBeVisible();
  await expect(apps.locator(".tv-tile-object")).toBeHidden();
  await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
  const tile = apps.locator("svg[data-icon]");
  await expect
    .poll(() =>
      tile.evaluate((icon) => icon.getAnimations({ subtree: true }).length),
    )
    .toBe(0);
  await page.keyboard.press("Enter");
  const market = shell.getByRole("region", { name: "应用市场" });
  const directory = market.getByRole("tab", { name: /^应用 \(\d+\)$/ });
  await directory.click();
  await expect(directory).toHaveAttribute("aria-selected", "true");
  const grid = market.locator(".tv-apps-page");
  for (const [app, icon] of Object.entries({
    "echo-agent": "echo-brand",
    "tv-library": "play",
    "tv-knowledge": "book",
    "tv-computer": "monitor",
    "tv-local-file": "play-file",
    "tv-device": "gear",
  })) {
    await expectIcon(grid.getByTestId("tv-builtin-app-" + app), icon);
  }
  await expect(market.getByText(/正在读取插件市场目录/)).toHaveCount(0);
  await capture(page, info, "tv-directory");
});

test("living room switches scenes with the remote and preserves a TV-only choice", async ({
  desktopPage: page,
}, info) => {
  await page.getByRole("button", { name: "娱乐模式", exact: true }).click();
  const shell = page.getByTestId("tv-shell");
  await expect(shell).toBeVisible();
  await page.setViewportSize({ width: 1920, height: 1080 });
  const home = page.getByRole("region", { name: "娱乐模式首页" });
  const shown = home.locator(".tv-shelf-scene[data-active]");
  await expect(shell).toHaveAttribute("data-wallpaper", "universe");
  await expect(shown).toHaveAttribute("style", /wallpaper-universe/);
  if ((await home.getAttribute("data-ambient")) === "true") {
    await capture(page, info, "tv-frame");
    await page.keyboard.press("Enter");
    await expect(home).toHaveAttribute("data-ambient", "false");
  }
  const tileIcons = {
    echo: "echo-brand",
    library: "play",
    photos: "flower",
    apps: "grid",
    computer: "monitor",
    settings: "gear",
  };
  for (const [index, [id, icon]] of Object.entries(tileIcons).entries()) {
    if (index) await page.keyboard.press("ArrowRight");
    await expect(shown).toHaveAttribute("data-scene", id);
    await expect(home.locator(".tv-shelf-scene")).toHaveCount(1);
    const focused = home.locator("[data-home-id]:focus");
    await expect(focused).toHaveAttribute("data-home-id", id);
    await expectIcon(focused, icon);
    if (
      id === "library" &&
      (await page.evaluate(
        () =>
          matchMedia("(prefers-reduced-motion:no-preference) and (update:fast)")
            .matches,
      ))
    ) {
      await expect(focused.locator(".echo-play")).not.toHaveCSS(
        "transform",
        "none",
      );
    }
    await capture(page, info, "tv-" + id);
  }
  await page.keyboard.press("Enter");
  const picker = shell.locator(".tv-wallpaper-picker");
  if (!(await picker.isVisible()))
    await shell.getByText("画面与操作", { exact: true }).first().click();
  await expect(picker).toBeVisible();
  await expect(
    picker.getByRole("button", { name: "原声", exact: true }),
  ).toHaveCount(0);
  const space = picker.getByRole("button", {
    name: "深空 · 星弧",
    exact: true,
  });
  const bay = picker.getByRole("button", { name: "自然 · 暮湾", exact: true });
  await bay.click();
  await expect(shell).toHaveAttribute("data-wallpaper", "nature");
  await space.click();
  await expect(shell).toHaveAttribute("data-wallpaper", "universe");
  await expect(space).toHaveAttribute("aria-pressed", "true");
  await expect(shell.locator(".tv-wallpaper-layer").last()).toHaveAttribute(
    "style",
    /wallpaper-universe/,
  );
  await expect(shell.locator(".tv-wallpaper-layer")).toHaveCount(1);
  await expect(shell.locator(".tv-main")).toHaveCSS("visibility", "hidden");
  await capture(page, info, "tv-gallery");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press("ArrowDown");
  const focused = picker.locator("button:focus");
  await expect(focused).toBeInViewport({ ratio: 1 });
  await expect(space).toHaveAttribute("aria-pressed", "true");
  await expect(space).toBeInViewport({ ratio: 1 });
  await expect(space.locator(".tv-wallpaper-check")).toBeInViewport({
    ratio: 1,
  });
  await capture(page, info, "tv-compact");
  await bay.click();
  await expect(shell).toHaveAttribute("data-wallpaper", "nature");
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (
    let n = 0;
    n < 4 && !(await home.locator("[data-home-id]:focus").count());
    n++
  ) {
    await page.keyboard.press("Escape");
  }
  await home.locator('[data-home-id="echo"]').focus();
  await expect(shown).toHaveAttribute("data-scene", "echo");
  await expect(shown).toHaveAttribute("style", /wallpaper-nature/);
  await expect(home.locator(".tv-shelf-scene")).toHaveCount(1);
  await capture(page, info, "tv-independent");
  await shell.getByRole("button", { name: "办公模式", exact: true }).click();
  await art(page, "wallpaper-serenity-");
});

async function workGallery(page: Page) {
  const settings = await openSystemApp(page, "系统设置");
  await settings
    .getByRole("button", { name: "外观与壁纸" })
    .click({ timeout: 10000 });
  await settings.getByRole("tab", { name: "壁纸与主题" }).click();
  return settings;
}

test("separate local uploads survive a TV round trip", async ({
  desktopPage: page,
}, info) => {
  const sample = (name: string) =>
    resolve(
      info.project.testDir,
      "../public/echo/thumbs/wallpaper-" + name + "-thumb.webp",
    );
  const gallery = await workGallery(page);
  const upload = page.waitForEvent("filechooser");
  await gallery.getByRole("button", { name: "上传自定义壁纸" }).click();
  await (await upload).setFiles(sample("living"));
  await art(page, "data:image/");
  const image = desktop(page).locator(".desktop-wallpaper img").last();
  const work = await image.evaluate(
    (node: HTMLImageElement) => node.currentSrc,
  );
  await page.reload();
  await expect(
    page.getByRole("button", { name: "娱乐模式", exact: true }),
  ).toBeVisible({ timeout: 16000 });
  await page.getByRole("button", { name: "娱乐模式", exact: true }).click();
  const shell = page.getByTestId("tv-shell");
  await expect(shell).toBeVisible();
  const home = page.getByRole("region", { name: "娱乐模式首页" });
  const shown = home.locator(".tv-shelf-scene[data-active]");
  await expect(shell).toHaveAttribute("data-wallpaper", "universe");
  await expect(shown).toHaveAttribute("style", /wallpaper-universe/);
  if ((await home.getAttribute("data-ambient")) === "true")
    await page.keyboard.press("Enter");
  await home.locator('[data-home-id="settings"]').click();
  const picker = shell.locator(".tv-wallpaper-picker");
  if (!(await picker.isVisible()))
    await shell.getByText("画面与操作", { exact: true }).first().click();
  const tvUpload = page.waitForEvent("filechooser");
  await shell.getByRole("button", { name: "上传本地壁纸" }).click();
  await (await tvUpload).setFiles(sample("serenity"));
  await expect(shell).toHaveAttribute("data-wallpaper", "custom");
  const independent = await shell.evaluate((el, old) => {
    const url = (el as HTMLElement).style.getPropertyValue("--tv-wallpaper");
    return url.includes("data:image/") && !url.includes(old);
  }, work);
  expect(independent).toBe(true);
  for (
    let n = 0;
    n < 4 && !(await home.locator("[data-home-id]:focus").count());
    n++
  )
    await page.keyboard.press("Escape");
  await shell.getByRole("button", { name: "办公模式", exact: true }).click();
  await art(page, "data:image/");
  expect(
    await image.evaluate(
      (node: HTMLImageElement, old) => node.currentSrc === old,
      work,
    ),
  ).toBe(true);
});
