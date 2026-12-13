import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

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
    overflow.bodyScrollWidth,
    `${label} should not create page-level horizontal scroll`,
  ).toBeLessThanOrEqual(overflow.viewportWidth + 1);
}

test.describe("Mobile workspace smoke", () => {
  test.use({ viewport: { width: 390, height: 844 }, locale: "en-US" });

  test("Settings dialog stays usable across core sections", async ({
    authedPage: page,
  }) => {
    await page.goto("/#/workspace/agents");
    await page.waitForLoadState("domcontentloaded");

    await expect(page.getByTestId("agents-search-input")).toBeVisible();
    await page.getByRole("button", { name: /搜索或跳转|Search or jump/ }).first().click();
    await page.getByRole("option", { name: /设置|Settings/ }).first().click();

    const dialog = page.getByRole("dialog", { name: /设置|Settings/ });
    await expect(dialog).toBeVisible();
    await expectNoHorizontalOverflow(page, dialog, "settings dialog");
    await page.screenshot({ path: test.info().outputPath("settings-mobile.png"), animations: "disabled" });

    const sectionStrip = dialog.getByTestId("settings-section-scroll");
    const dialogLayout = await dialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const current = node.querySelectorAll('[aria-current="page"]');
      return {
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        viewportHeight: window.innerHeight,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        currentCount: current.length,
      };
    });
    const sectionStripLayout = await sectionStrip.evaluate((node) => ({
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
    }));
    expect(dialogLayout.top).toBeGreaterThanOrEqual(15);
    expect(dialogLayout.bottom).toBeLessThanOrEqual(
      dialogLayout.viewportHeight - 15,
    );
    expect(dialogLayout.scrollWidth).toBeLessThanOrEqual(
      dialogLayout.clientWidth + 1,
    );
    expect(dialogLayout.currentCount).toBe(1);
    expect(sectionStripLayout.scrollWidth).toBeGreaterThan(
      sectionStripLayout.clientWidth,
    );
    // Dialog zoom-in briefly scales every child below its final CSS size.
    // Measure the settled targets rather than sampling mid-animation.
    await expect
      .poll(async () => {
        const heights = await sectionStrip
          .getByRole("button")
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getBoundingClientRect().height),
          );
        return Math.min(...heights);
      })
      .toBeGreaterThanOrEqual(44);

    const resizeHandle = dialog.getByRole("separator", {
      name: /拖动调整大小|Drag to resize/,
    });
    await expect(resizeHandle).toBeHidden();

    const advanced = sectionStrip.getByTestId("settings-advanced-toggle");
    if ((await advanced.getAttribute("aria-expanded")) === "false") {
      await advanced.click();
    }
    const sections = [
      /^(账户|Account)$/,
      /^(订阅与用量|Plan & Usage)$/,
      /^(通用|General)$/,
      /^(对话|Conversation)$/,
      /^(模型|Models)$/,
      /^(热点|Hotspot)$/,
      /^(通知|Notification)$/,
      /^(记忆与个人规则|Memory & Personal Rules)$/,
      /^(编码|Coding)$/,
      /^(工具与集成|Tools & integrations)$/,
      /^(电脑操控与安全|Computer control & safety)$/,
      /^(个人空间与安全|Personal Space & Security)$/,
      /^(运行诊断|Run diagnostics)$/,
      /^(关于|About)$/,
    ];
    for (const sectionName of sections) {
      const section = sectionStrip.getByRole("button", { name: sectionName });
      await section.scrollIntoViewIfNeeded();
      await section.click();
      await expect(section).toHaveAttribute("aria-current", "page");
      await expectNoHorizontalOverflow(
        page,
        dialog,
        `settings section ${sectionName.source}`,
      );
    }

    const aboutSection = dialog.getByRole("button", {
      name: /^(关于|About)$/,
    });
    await expect(aboutSection).toHaveAttribute("aria-current", "page");
    await expect(dialog.getByText("Apache License 2.0").first()).toBeVisible();
    await expect(dialog.getByText("MIT License")).toHaveCount(0);

    const closeButton = dialog.getByRole("button", {
      name: /^(关闭|Close)$/,
    });
    await expect(closeButton).toBeVisible();
    expect(
      await closeButton.evaluate(
        (button) => button.getBoundingClientRect().height,
      ),
    ).toBeGreaterThanOrEqual(44);
    await closeButton.click();
    await expect(dialog).toBeHidden();
  });

  test("Realtime composer fits mobile width", async ({ authedPage: page }) => {
    await page.goto("/#/workspace/realtime/new");
    await page.waitForLoadState("domcontentloaded");

    const composer = page.getByTestId("chat-composer");
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("chat-composer-input")).toBeVisible();
    await expectNoHorizontalOverflow(page, composer, "realtime composer");
    await page.screenshot({ path: test.info().outputPath("composer-mobile.png"), animations: "disabled" });
  });

  test("Role category filters fit and remain usable within the viewport", async ({
    authedPage: page,
  }) => {
    await page.goto("/#/workspace/organizations?view=agents");
    const chips = page.getByRole("group", { name: "Role categories" });
    await expect(chips).toBeVisible({ timeout: 15_000 });
    await expectNoHorizontalOverflow(page, chips, "agents category chips");
    await chips.getByRole("button", { name: "Digital employees", exact: true }).click();
    await expect(
      chips.getByRole("button", { name: "Digital employees", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expectNoHorizontalOverflow(
      page,
      chips,
      "selected role category filters",
    );
    await expect(page.getByText("Featured scenarios", { exact: true })).toBeVisible();
    await expect(page.getByText(/精选场景|建议岗位|按案例创建团队/)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("roles-mobile.png"), animations: "disabled" });
  });

  test("Skills list and search fit mobile width", async ({
    authedPage: page,
  }) => {
    // Exercise the populated layout without depending on a remote catalog
    // or on which skills happen to be installed in the developer profile.
    await page.route("**/api/agent-market/cloud/skills?*", async (route) => {
      const source = new URL(route.request().url()).searchParams.get("source");
      const external = source !== null && source !== "echo";
      await route.fulfill({
        json: {
          items: external
            ? []
            : [
                {
                  name: "academic-paper-expert",
                  description: "Research and review academic papers",
                  source: "echo",
                },
              ],
          total: external ? 0 : 1,
        },
      });
    });
    await page.route("**/api/agent-market/cloud/installed", (route) =>
      route.fulfill({ json: { skills: [], plugins: [], local_skills: [] } }),
    );
    await page.route("**/api/assets?*", (route) =>
      route.fulfill({ json: { items: [], total: 0 } }),
    );
    await page.goto("/#/workspace/skills");
    await page.waitForLoadState("domcontentloaded");

    await expect(page).toHaveURL(
      /#\/workspace\/agents\?surface=chat&tab=skills/,
    );
    await expect(
      page.getByRole("tab", { name: /技能|Skills|Skill Market/i }),
    ).toBeVisible();
    const search = page.getByTestId("agents-search-input");
    await expect(search).toBeVisible({ timeout: 15_000 });
    const skillsRegion = page.getByRole("region", { name: "Skills", exact: true });
    await expect(skillsRegion).toBeVisible();
    await expect(
      skillsRegion.getByText("Academic paper assistant", { exact: true }),
    ).toBeVisible();
    const categories = skillsRegion.getByRole("group", { name: "Skill categories" });
    await expect(categories).toBeVisible();
    await expectNoHorizontalOverflow(page, categories, "skill category chips");
    await expectNoHorizontalOverflow(page, search, "skills search");
    // A search input can clip its placeholder without overflowing its container.
    await expect(search).toHaveAttribute("placeholder", /name.*tag/i);
    await expect.poll(
      () => search.evaluate(async (input: HTMLInputElement) => {
        await document.fonts.ready;
        const style = getComputedStyle(input);
        const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const hint = getComputedStyle(input, "::placeholder");
        const sample = document.createElement("span");
        sample.style.cssText = "position:fixed;visibility:hidden;white-space:pre;width:max-content";
        for (const prop of ["font-family", "font-size", "font-style", "font-weight", "letter-spacing"]) {
          sample.style.setProperty(prop, hint.getPropertyValue(prop));
        }
        sample.textContent = input.placeholder;
        input.insertAdjacentElement("afterend", sample);
        try {
          // Both widths must be in layout pixels, including under workspace zoom.
          return sample.offsetWidth - available;
        } finally {
          sample.remove();
        }
      }),
      { message: "skills search placeholder fits without clipping" },
    ).toBeLessThanOrEqual(0);
    await expectNoHorizontalOverflow(page, skillsRegion, "skills list");
    await page.screenshot({ path: test.info().outputPath("skills-mobile.png"), animations: "disabled" });
    await search.fill("no-matching-skill");
    await expect(
      skillsRegion.getByText("Academic paper assistant", { exact: true }),
    ).toHaveCount(0);
    await search.fill("academic-paper");
    await expect(
      skillsRegion.getByText("Academic paper assistant", { exact: true }),
    ).toBeVisible();
  });
});
