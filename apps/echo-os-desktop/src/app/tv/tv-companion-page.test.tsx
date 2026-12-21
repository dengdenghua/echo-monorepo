import { fireEvent, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

import TVCompanionPage from "./tv-companion-page";

const cinemaMocks = vi.hoisted(() => ({
  fetchCinemaPlugins: vi.fn(async () => []),
  toggleCinemaPlugin: vi.fn(async () => ({ ok: true })),
  saveCinemaScraper: vi.fn(async () => ({ ok: true })),
  importCinemaPlugin: vi.fn(async () => ({
    ok: true,
    plugin: { id: "custom-iptv", name: "手机推送 IPTV" },
  })),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock(import("@/core/tv/cinema"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCinemaPlugins: cinemaMocks.fetchCinemaPlugins,
  toggleCinemaPlugin: cinemaMocks.toggleCinemaPlugin,
  saveCinemaScraper: cinemaMocks.saveCinemaScraper,
  importCinemaPlugin: cinemaMocks.importCinemaPlugin,
}));

describe("TVCompanionPage", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("loads target NAS/Emby plugin config from QR query params and syncs to TV", async () => {
    render(
      <MemoryRouter initialEntries={["/tv-companion?kind=cinema&target=emby"]}>
        <Routes>
          <Route path="/tv-companion" element={<TVCompanionPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const urlInput = (await screen.findByLabelText("服务器 / 订阅地址 URL")) as HTMLInputElement;
    expect(urlInput.value).toBe("http://127.0.0.1:8096");

    fireEvent.change(urlInput, { target: { value: "http://192.168.1.50:8096" } });
    fireEvent.change(screen.getByLabelText("账号（可选）"), { target: { value: "family" } });
    fireEvent.click(screen.getByRole("button", { name: /保存并同步「Emby 媒体库」到电视/ }));

    await waitFor(() =>
      expect(cinemaMocks.toggleCinemaPlugin).toHaveBeenCalledWith(
        "emby",
        expect.objectContaining({
          enabled: true,
          url: "http://192.168.1.50:8096",
          username: "family",
        }),
      ),
    );
  });

  it("discards credentials when switching NAS sources or leaving the TMDB form", async () => {
    render(
      <MemoryRouter initialEntries={["/tv-companion?kind=cinema&target=emby"]}>
        <TVCompanionPage />
      </MemoryRouter>,
    );
    const choose = (id: string) =>
      fireEvent.change(screen.getByRole("combobox"), { target: { value: id } });
    fireEvent.change(screen.getByLabelText("账号（可选）"), { target: { value: "family" } });
    fireEvent.change(screen.getByLabelText("密码（可选）"), { target: { value: "nas-draft" } });
    choose("jellyfin");
    expect(screen.getByLabelText("账号（可选）")).toHaveValue("");
    expect(screen.getByLabelText("密码（可选）")).toHaveValue("");
    choose("tmdb_scraper");
    fireEvent.change(screen.getByLabelText("TMDB API Key / Bearer Token"), {
      target: { value: "tmdb-draft" },
    });
    choose("emby");
    fireEvent.click(screen.getByRole("button", { name: /保存并同步「Emby 媒体库」到电视/ }));
    await waitFor(() =>
      expect(cinemaMocks.toggleCinemaPlugin).toHaveBeenCalledWith("emby", {
        enabled: true,
        name: "Emby 媒体库",
        url: "http://127.0.0.1:8096",
        base_path: "/",
      }),
    );
    expect(cinemaMocks.saveCinemaScraper).not.toHaveBeenCalled();
  });

  it("opens directly in offline push mode for target=offline-import and imports a .echo-plugin.json file", async () => {
    render(
      <MemoryRouter initialEntries={["/tv-companion?kind=cinema&target=offline-import"]}>
        <Routes>
          <Route path="/tv-companion" element={<TVCompanionPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const fileInput = await screen.findByLabelText("选择推送文件");
    const file = new File(
      [
        JSON.stringify({
          schema: "echo.cinema.plugin/v1",
          name: "手机推送 IPTV",
          source_kind: "iptv",
          preset_url: "http://192.168.1.10/live.m3u",
        }),
      ],
      "phone-iptv.echo-plugin.json",
      { type: "application/json" },
    );
    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(
      await screen.findByTestId("companion-package-preview"),
    ).toHaveTextContent("手机推送 IPTV");
    expect(screen.getByTestId("companion-host-status")).toHaveTextContent(
      "当前连接主机",
    );
    fireEvent.click(screen.getByRole("button", { name: "一键推送到电视/主机并安装" }));

    await waitFor(() =>
      expect(cinemaMocks.importCinemaPlugin).toHaveBeenCalledWith(
        expect.objectContaining({
          auto_connect: true,
          manifest: expect.objectContaining({ name: "手机推送 IPTV" }),
        }),
      ),
    );
  });
});
