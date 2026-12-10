import { expect, test } from "@playwright/test";

interface LayoutTestWindow extends Window {
  ready: boolean;
  renderPartial: (value: string) => void;
  renderMarkdown: (
    value: string,
    loading: boolean,
    nativeControls?: boolean,
  ) => void;
}

for (const width of [1200, 390]) {
  test(`streamed markdown holds column positions at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 760 });
    await page.route("**/markdown-layout-test", (route) =>
      route.fulfill({
        contentType: "text/html;charset=utf-8",
        body: `<meta name="viewport" content="width=device-width,initial-scale=1">
      <main id="root" style="max-width:740px;margin:auto;padding:0 16px"></main>
      <script type="module">import R from '/@react-refresh';R.injectIntoGlobalHook(window);
      window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>t=>t;
      window.__vite_plugin_react_preamble_installed__=true;
      await import('/e2e/fixtures/streamed-markdown.tsx');</script>`,
      }),
    );
    await page.goto("/markdown-layout-test");
    await page.waitForFunction(
      () => typeof (window as LayoutTestWindow).renderMarkdown === "function",
    );
    const render = (value: string, loading = true) =>
      page.evaluate(
        ([text, busy]) =>
          (window as LayoutTestWindow).renderMarkdown(text, busy),
        [value, loading] as const,
      );
    const initial =
      "| 班次 | 说明 | 净数 |\n|---|---|---:|\n| 甲 | 常规 | 21 |\n| 乙 | 复核 | 14 |";
    const description = "月末跨仓调拨待财务复核".repeat(8);
    const table = page.getByRole("table");
    const region = page.getByTestId("markdown-table-scroll");
    const columnPositions = () =>
      table
        .getByRole("columnheader")
        .evaluateAll((cells) =>
          cells.map((cell) => cell.getBoundingClientRect().left),
        );
    await render(initial);
    await expect(
      table.getByRole("cell", { name: "14", exact: true }),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const start = await columnPositions();
    let maxDrift = 0;
    const measure = async () => {
      const current = await columnPositions();
      expect(current).toHaveLength(start.length);
      current.forEach((x, index) => {
        maxDrift = Math.max(maxDrift, Math.abs(x - start[index]!));
      });
    };
    for (const n of [1, 12, description.length]) {
      const part = description.slice(0, n);
      await render(initial + "\n| 丙 | " + part);
      await expect(
        table.getByRole("cell", { name: part, exact: true }),
      ).toBeVisible();
      await measure();
    }
    const complete = initial + "\n| 丙 | " + description + " | 11 |";
    await render(complete);
    await expect(
      table.getByRole("cell", { name: "11", exact: true }),
    ).toBeVisible();
    await measure();
    await render(complete, false);
    await expect(
      region.locator("..").getByRole("button").first(),
    ).toBeEnabled();
    await measure();
    const overflow = await region.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    console.log(JSON.stringify({ width, maxDrift, overflow }));
    await page.screenshot({
      path: info.outputPath("streamed-table-" + width + ".png"),
    });
    expect(maxDrift).toBeLessThanOrEqual(1);
    expect(overflow).toBeLessThanOrEqual(1);
    const wide = Array.from({ length: 12 }, (_, i) => "指标" + i);
    await render(
      [wide.join("|"), wide.map(() => "---").join("|"), wide.join("|")].join(
        "\n",
      ),
      false,
    );
    await expect(table.getByRole("columnheader")).toHaveCount(12);
    expect(
      await region.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
        return el.scrollLeft;
      }),
    ).toBeGreaterThan(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    // Exercise the real parser as well as the custom components: these paths
    // have different block boundaries while streaming and after settlement.
    const code = "\n\n```js\nconst subtotal = 40;";
    await render("交班，已核对。" + code);
    await expect(page.locator("pre")).toContainText("const subtotal = 40;");
    await render("交班，已核对。" + code + "\n```", false);
    await expect(page.locator("pre")).toContainText("const subtotal = 40;");
    await render(
      "|字段|值|\n|---|---|\n|筛选|`甲|乙`|\n\n[交班表](output/final/report.csv)\n\n金额 $x^2$。",
      false,
    );
    await expect(table.getByRole("cell")).toHaveCount(2);
    await expect(table.getByRole("cell", { name: "甲|乙" })).toBeVisible();
    await page.evaluate(() => {
      window.addEventListener(
        "echo:open-artifact",
        (event) => {
          document.body.dataset.openedArtifact = (
            event as CustomEvent<{ path: string }>
          ).detail.path;
        },
        { once: true },
      );
    });
    await page.getByRole("button", { name: "交班表" }).click();
    await expect(page.locator("body")).toHaveAttribute(
      "data-opened-artifact",
      "workspace-output:final:report.csv",
    );
    await expect(page.locator(".katex").first()).toBeVisible();
    await page.evaluate(
      (value) =>
        (window as LayoutTestWindow).renderMarkdown(value, false, true),
      initial,
    );
    await expect(
      page.getByRole("button", { name: "复制表格", exact: true }),
    ).toBeVisible();
  });
}

test("failed messages scroll into history after a successful retry", async ({
  page,
}, testInfo) => {
  await page.route("**/retry-layout-test", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html><head><meta charset="utf-8"></head><body><main id="root"></main><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;
      window.__vite_plugin_react_preamble_installed__=true;
      await import('/e2e/fixtures/retry-layout.tsx');
    </script></body></html>`,
    }),
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/retry-layout-test");
  await page.waitForFunction(() => (window as LayoutTestWindow).ready);
  await expect(page.getByTestId("retry-pending-message")).toHaveCount(2);
  for (const width of [1024, 375]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(() =>
      (
        window as unknown as { renderRetry: (stage: number) => void }
      ).renderRetry(1),
    );
    await expect(page.getByTestId("retry-pending-message")).toHaveCount(1);
    expect(
      await page
        .locator("[data-qa-message]")
        .evaluateAll((nodes) =>
          nodes.map((n) => n.getAttribute("data-qa-message")),
        ),
    ).toEqual(["request", "answer", "failed", "retry", "result"]);
    const failure = page.locator('[data-qa-message="failed"]');
    const top = (await failure.boundingBox())!.y;
    await page.evaluate(() =>
      (
        window as unknown as { renderRetry: (stage: number) => void }
      ).renderRetry(2),
    );
    await expect
      .poll(
        async () =>
          (await page.locator('[data-qa-message="result"]').innerText()).match(
            /重试成功/g,
          )?.length,
      )
      .toBe(35);
    expect((await failure.boundingBox())!.y).toBeCloseTo(top, 0);
    await page.locator("#scroll").evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    expect((await failure.boundingBox())!.y).toBeLessThan(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("retry-history-" + width + ".png"),
    });
    await page.locator("#scroll").evaluate((node) => {
      node.scrollTop = 0;
    });
    await expect(failure).toBeInViewport();
    await page.screenshot({
      path: testInfo.outputPath("retry-layout-" + width + ".png"),
    });
  }
  expect(errors).toEqual([]);
});

test("streamed tool details decode line breaks and fit desktop and narrow windows", async ({
  page,
}, testInfo) => {
  await page.route("**/stream-output-layout-test", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="root" style="max-width:760px;margin:24px auto;padding:0 16px"></main><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type;
      window.__vite_plugin_react_preamble_installed__=true;
      await import('/e2e/fixtures/streamed-tool-detail.tsx');
    </script></body></html>`,
    }),
  );
  await page.goto("/stream-output-layout-test");
  await page.waitForFunction(() => (window as LayoutTestWindow).ready);
  const code = [
    "import json",
    "print('session open')",
    "result = validate_native_model()",
    "# " + "长路径与输出说明".repeat(90),
    "print('validation finished')",
  ].join("\n");
  const argument = JSON.stringify({
    path: "run_native_validation.py",
    content: code,
  });
  for (const partial of [
    argument.slice(0, 100),
    argument.slice(0, -2),
    argument,
  ]) {
    await page.evaluate(
      (value) => (window as LayoutTestWindow).renderPartial(value),
      partial,
    );
    await expect(page.getByTestId("process-step-detail")).toContainText(
      "import json",
    );
  }
  for (const width of [1024, 375]) {
    await page.setViewportSize({ width, height: 850 });
    const detail = page.getByTestId("process-step-detail");
    await expect(detail).toHaveText(code);
    expect(
      await detail.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`stream-output-${width}.png`),
      fullPage: true,
    });
  }
});
