import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { FileReferenceChip } from "@/components/ui/file-reference-chip";
import { MarkdownTable, serializeTable } from "./markdown-table";
import { ReviewLocale } from "./review-table-controls";

afterEach(() => vi.unstubAllGlobals());

it("escapes table separators and preserves CSV quotes and multiline cells", () => {
  const rows = [
    ["名称", "值"],
    ["A|B", '一行\n"二行"'],
  ];
  expect(serializeTable(rows, "markdown")).toBe(
    '| 名称 | 值 |\n| --- | --- |\n| A\\|B | 一行<br>"二行" |',
  );
  expect(serializeTable(rows, "csv")).toBe(
    '"名称","值"\r\n"A|B","一行\n""二行"""',
  );
});

it("copies through the desktop bridge while preserving complete file references", async () => {
  const writeText = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("echo", { clipboard: { writeText } });
  renderWithProviders(
    <MarkdownTable>
      <thead>
        <tr>
          <th>路径</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <FileReferenceChip path="output/final/report.md" />
            <br />
            已验证
          </td>
        </tr>
      </tbody>
    </MarkdownTable>,
    { locale: "zh-CN" },
  );
  const scroller = screen.getByRole("region", { name: "表格内容" });
  expect(scroller).toHaveAttribute("tabindex", "0");
  expect(scroller).not.toContainElement(
    screen.getByRole("button", { name: "复制到剪贴板 (Markdown)" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "复制到剪贴板 (Markdown)" }),
  );
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      "| 路径 |\n| --- |\n| output/final/report.md<br>已验证 |",
    ),
  );
  expect(
    await screen.findByRole("button", { name: "已复制到剪贴板" }),
  ).toBeEnabled();
});

it.each([
  ["Rank", "1", "Venus", true],
  ["序号", "1", "金星", true],
  ["No.", "1", "Mars", true],
  ["Team", "1", "Mercury", false],
  ["Rank", "9", "Mars", false],
  ["排名", "1", "100", false],
  ["Rank", "1", "Jupiter", false],
] as const)(
  "pins consecutive %s values beside distinct names (%s, %s)",
  (heading, number, name, paired) => {
    const view = renderWithProviders(
      <ReviewLocale.Provider value="zh">
        <MarkdownTable isStreaming={false}>
          <thead>
            <tr>
              <th>{heading}</th>
              <th>Planet</th>
              <th>Radius</th>
              <th>Diameter</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{number}</td>
              <td>{name}</td>
              <td>10</td>
              <td>20</td>
            </tr>
            <tr>
              <td>2</td>
              <td>Jupiter</td>
              <td>20</td>
              <td>40</td>
            </tr>
          </tbody>
        </MarkdownTable>
      </ReviewLocale.Provider>,
      { locale: "zh-CN" },
    );
    const pane = screen.getByTestId("markdown-table-scroll");
    const table = screen.getByRole("table");
    Object.defineProperties(pane, {
      scrollWidth: { value: 320 },
      clientWidth: { value: 240 },
    });
    const cells = screen.getAllByRole("columnheader");
    cells.forEach((cell, i) => {
      cell.getBoundingClientRect = () => {
        const x = i * 80 - (i < (paired ? 2 : 1) ? 0 : pane.scrollLeft);
        return { left: x, right: x + 80, width: 80 } as DOMRect;
      };
    });
    fireEvent(window, new Event("resize"));
    const pinned = view.container.querySelector("[data-review-pinned]");
    const moving = view.container.querySelector("[data-review-range]");
    expect(pinned).toHaveTextContent(paired ? "前两列固定" : "首列固定");
    expect(table.hasAttribute("data-review-ordinal")).toBe(paired);
    expect(table.style.getPropertyValue("--review-rank-width")).toBe(
      paired ? "80px" : "",
    );
    pane.scrollLeft = 80;
    fireEvent.scroll(pane);
    expect(moving).toHaveTextContent(paired ? "第 4 列" : "第 3–4 列");
    expect(cells[1]).not.toHaveAttribute("data-review-fragment");
    expect(cells.map((c) => c.textContent)).toEqual([
      heading,
      "Planet",
      "Radius",
      "Diameter",
    ]);
    view.unmount();
    expect(table.hasAttribute("data-review-ordinal")).toBe(false);
  },
);

it.each(["zh", "en"] as const)(
  "separates the pinned column from the scrollable range in %s",
  (language) => {
    const view = renderWithProviders(
      <ReviewLocale.Provider value={language}>
        <MarkdownTable isStreaming={false}>
          <thead>
            <tr>
              {["City", "Height", "Area", "Status", "Year"].map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Florence</td>
              <td>4</td>
              <td>3</td>
              <td>Open</td>
              <td>2023</td>
            </tr>
          </tbody>
        </MarkdownTable>
      </ReviewLocale.Provider>,
      { locale: "zh-CN" },
    );
    const pane = screen.getByTestId("markdown-table-scroll");
    const size = { value: 240, configurable: true };
    Object.defineProperties(pane, {
      scrollWidth: { value: 400 },
      clientWidth: size,
    });
    screen.getAllByRole("columnheader").forEach((cell, i) => {
      cell.getBoundingClientRect = () => {
        const x = i ? i * 80 - pane.scrollLeft : 0;
        return { left: x, right: x + 80, width: 80 } as DOMRect;
      };
    });
    fireEvent(window, new Event("resize"));
    const pinned = view.container.querySelector("[data-review-pinned]");
    const moving = view.container.querySelector("[data-review-range]");
    expect(pinned).toHaveTextContent(
      language === "zh" ? "首列固定" : "Pinned 1",
    );
    expect(moving).toHaveTextContent("2–3");
    expect(moving).not.toHaveTextContent("2–4");
    const scrollBy = vi.fn();
    pane.scrollBy = scrollBy;
    fireEvent.keyDown(pane, { key: "ArrowRight", ctrlKey: true });
    expect(scrollBy).not.toHaveBeenCalled();
    fireEvent.keyDown(pane, { key: "ArrowRight" });
    expect(scrollBy).toHaveBeenCalledWith({ left: 160, behavior: "instant" });
    pane.scrollLeft = 40;
    fireEvent.scroll(pane);
    const fragments = view.container.querySelectorAll("[data-review-fragment]");
    expect(fragments).toHaveLength(4);
    expect(fragments[0]).toHaveTextContent("Height");
    expect(fragments[1]).toHaveTextContent("Status");
    expect(pane).toHaveTextContent("Florence43Open2023");
    pane.scrollLeft = 160;
    fireEvent.scroll(pane);
    expect(view.container.querySelector("[data-review-fragment]")).toBeNull();
    fireEvent.keyDown(pane, { key: "ArrowLeft" });
    expect(scrollBy).toHaveBeenLastCalledWith({
      left: -160,
      behavior: "instant",
    });
    expect(moving).toHaveTextContent("4–5");
    expect(
      view.container.querySelector("[data-review-column=next]"),
    ).toBeDisabled();
    // Two 80px fields cannot fit together in the remaining 130px.
    // Returning straight to zero would skip the third column.
    Object.defineProperty(pane, "clientWidth", { value: 210 });
    pane.scrollLeft = 110;
    fireEvent.scroll(pane);
    fireEvent.keyDown(pane, { key: "ArrowLeft" });
    expect(scrollBy).toHaveBeenLastCalledWith({
      left: -80,
      behavior: "instant",
    });
    pane.scrollLeft = 30;
    fireEvent.scroll(pane);
    expect(moving).toHaveTextContent(language === "zh" ? "第 3 列" : "Col 3");
    expect(
      view.container.querySelectorAll("[data-review-fragment]"),
    ).toHaveLength(2);
    Object.defineProperty(pane, "clientWidth", { value: 400 });
    fireEvent(window, new Event("resize"));
    expect(view.container.querySelector("[data-review-pinned]")).toBeNull();
  },
);

it("disables incomplete table actions until streaming has settled", () => {
  const table = (isStreaming: boolean) => (
    <MarkdownTable isStreaming={isStreaming}>
      <tbody>
        <tr>
          <td>结果</td>
        </tr>
      </tbody>
    </MarkdownTable>
  );
  const view = renderWithProviders(table(true), { locale: "zh-CN" });
  expect(
    screen.getByRole("button", { name: "复制到剪贴板 (Markdown)" }),
  ).toBeDisabled();
  view.rerender(table(false));
  expect(
    screen.getByRole("button", { name: "复制到剪贴板 (Markdown)" }),
  ).toBeEnabled();
});
