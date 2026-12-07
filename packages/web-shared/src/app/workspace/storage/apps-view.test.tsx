import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import type * as StorageApi from "@/core/storage/api";
import { AppsView } from "./apps-view";

vi.mock("@/core/apps/desktop-apps", () => ({ useDesktopApps: () => [] }));
vi.mock("@/core/storage/api", async importOriginal => ({
  ...await importOriginal<typeof StorageApi>(),
  loadNASAssetURL: vi.fn().mockResolvedValue("blob:native-test"),
}));

it("renders a native image and falls back without a broken image on decode failure", async () => {
  const { container } = renderWithProviders(<AppsView
    apps={[{ app_id: "native", name: "Blender", path: "C:/Blender.lnk", category: "office", icon_available: true, bundle_id: null }]}
    query="" setQuery={() => {}} runSearch={() => {}} isSearching={false} manifest={null}
  />, { locale: "zh-CN" });
  await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:native-test'));
  fireEvent.error(container.querySelector('img')!);
  expect(container.querySelector('img')).toBeNull();
  expect(screen.getByRole('button', { name: '打开 Blender' }).querySelector('svg')).not.toBeNull();
  expect(screen.getByRole('heading', { name: 'Echo 应用' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '本机软件' })).toBeInTheDocument();
});

it("supports local query filtering, sort toggle, list view toggle, and HUB management link", () => {
  const setQuery = vi.fn();
  const { rerender } = renderWithProviders(
    <AppsView
      apps={[
        { app_id: "a1", name: "Blender", path: "C:/Blender.lnk", category: "office", icon_available: false, bundle_id: null },
        { app_id: "a2", name: "Terminal", path: "C:/Terminal.lnk", category: "system", icon_available: false, bundle_id: null },
      ]}
      query=""
      setQuery={setQuery}
      runSearch={() => {}}
      isSearching={false}
      manifest={null}
    />,
    { locale: "zh-CN" },
  );

  expect(screen.getByRole("link", { name: "前往 HUB 管理应用与插件" })).toHaveAttribute(
    "href",
    "/workspace/agents?surface=chat&tab=applications",
  );
  expect(screen.getByRole("button", { name: "打开 Blender" })).toBeVisible();
  expect(screen.getByRole("button", { name: "打开 Terminal" })).toBeVisible();

  const sortBtn = screen.getByRole("button", { name: "排序" });
  expect(sortBtn).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(sortBtn);
  expect(sortBtn).toHaveAttribute("aria-pressed", "true");

  const listBtn = screen.getByRole("button", { name: "列表视图" });
  expect(listBtn).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(listBtn);
  expect(listBtn).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "复制 Blender 路径" })).toBeVisible();

  rerender(
    <AppsView
      apps={[
        { app_id: "a1", name: "Blender", path: "C:/Blender.lnk", category: "office", icon_available: false, bundle_id: null },
        { app_id: "a2", name: "Terminal", path: "C:/Terminal.lnk", category: "system", icon_available: false, bundle_id: null },
      ]}
      query="Blender"
      setQuery={setQuery}
      runSearch={() => {}}
      isSearching={false}
      manifest={null}
    />,
  );
  expect(screen.getByRole("button", { name: "打开 Blender" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "打开 Terminal" })).toBeNull();
});
