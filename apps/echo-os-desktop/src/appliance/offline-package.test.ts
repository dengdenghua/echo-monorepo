import { afterEach, describe, expect, it, vi } from "vitest";

import {
  hasValidDebArHeader,
  inspectOfflinePackageFile,
  installOfflinePackage,
  listZipEntryNames,
} from "./offline-package";

/** Build a minimal Debian `ar` header (magic + debian-binary member) for browser header validation tests. */
function buildMinimalDebBytes(): Uint8Array {
  const payload = "2.0\n";
  const header =
    "!<arch>\n" +
    "debian-binary   " +
    "0           " +
    "0     " +
    "0     " +
    "100644  " +
    `${payload.length}`.padEnd(10, " ") +
    "`\n" +
    payload;
  return new TextEncoder().encode(header);
}

/** Build a minimal uncompressed (STORE) ZIP buffer for pure-TS unit tests. */
function buildStoredZip(files: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const entries = Object.entries(files);
  for (const [name, content] of entries) {
    const nameBytes = encoder.encode(name);
    const dataBytes = encoder.encode(content);

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const cdOffset = offset;
  const cdSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const total = new Uint8Array(cdOffset + cdSize + eocd.length);
  let pos = 0;
  for (const part of localParts) {
    total.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    total.set(part, pos);
    pos += part.length;
  }
  total.set(eocd, pos);
  return total;
}

describe("offline-package", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("extracts entry names from ZIP Central Directory", () => {
    const zip = buildStoredZip({
      "weather/SKILL.md": "# Weather\n",
      "weather/meta.json": '{"name":"weather"}',
    });
    const names = listZipEntryNames(zip.buffer as ArrayBuffer);
    expect(names).toEqual(["weather/SKILL.md", "weather/meta.json"]);
  });

  it("classifies .flatpak, .deb, .AppImage, .exe, .echo-plugin.json, and skill/plugin ZIPs", async () => {
    const flatpak = await inspectOfflinePackageFile(
      new File(["x"], "org.videolan.VLC.flatpak"),
    );
    expect(flatpak.kind).toBe("flatpak");
    expect(flatpak.canImport).toBe(false);
    if (flatpak.kind === "flatpak") {
      expect(flatpak.cliCommand).toContain("flatpak install --bundle");
    }

    const validDebBytes = buildMinimalDebBytes();
    expect(hasValidDebArHeader(validDebBytes.buffer as ArrayBuffer)).toBe(true);

    const validDeb = await inspectOfflinePackageFile(
      new File([validDebBytes], "wechat_4.0.1_amd64.deb"),
    );
    expect(validDeb.kind).toBe("deb-package");
    expect(validDeb.canImport).toBe(true);
    expect(validDeb.summary).toContain("持久化 Debian 容器");

    const invalidDeb = await inspectOfflinePackageFile(
      new File(["corrupt"], "broken.deb"),
    );
    expect(invalidDeb.kind).toBe("unsupported");
    expect(invalidDeb.canImport).toBe(false);

    const appimage = await inspectOfflinePackageFile(new File(["x"], "Obsidian.AppImage"));
    expect(appimage.kind).toBe("unsupported");
    expect(appimage.summary).toContain("便携程序");

    const exe = await inspectOfflinePackageFile(new File(["x"], "setup.exe"));
    expect(exe.kind).toBe("unsupported");

    const cinemaFile = new File(
      [
        JSON.stringify({
          schema: "echo.cinema.plugin/v1",
          name: "家庭 IPTV",
          source_kind: "iptv",
          preset_url: "http://192.168.1.10/live.m3u",
        }),
      ],
      "home-iptv.echo-plugin.json",
      { type: "application/json" },
    );
    const cinema = await inspectOfflinePackageFile(cinemaFile);
    expect(cinema.kind).toBe("cinema-plugin");
    expect(cinema.canImport).toBe(true);
    expect(cinema.title).toBe("家庭 IPTV");

    const skillZip = buildStoredZip({ "my-skill/SKILL.md": "# Skill" });
    const skill = await inspectOfflinePackageFile(
      new File([skillZip], "my-skill.zip", { type: "application/zip" }),
    );
    expect(skill.kind).toBe("skill-zip");
    expect(skill.canImport).toBe(true);

    const pluginZip = buildStoredZip({
      "research/.codex-plugin/plugin.json": '{"name":"research","version":"1.0.0"}',
    });
    const plugin = await inspectOfflinePackageFile(
      new File([pluginZip], "research.zip", { type: "application/zip" }),
    );
    expect(plugin.kind).toBe("plugin-zip");
    expect(plugin.canImport).toBe(true);

    const randomZip = buildStoredZip({ "hello.txt": "world" });
    const random = await inspectOfflinePackageFile(
      new File([randomZip], "random.zip", { type: "application/zip" }),
    );
    expect(random.kind).toBe("unsupported");
    expect(random.canImport).toBe(false);
  });

  it("uploads skill and plugin ZIP archives to their dedicated backend endpoints", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            name: "living-room-weather",
            version: "1.0.0",
            status: "installed",
            message: "Imported offline skill 'living-room-weather' (v1.0.0)",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            plugin_id: "research",
            version: "1.0.0",
            operation: "install",
            status: "committed",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const skillFile = new File([buildStoredZip({ "SKILL.md": "# Skill" })], "weather.zip");
    const skillInspect = await inspectOfflinePackageFile(skillFile);
    expect(skillInspect.canImport).toBe(true);
    if (skillInspect.canImport) {
      const res = await installOfflinePackage(skillFile, skillInspect, { overwrite: true });
      expect(res.kind).toBe("skill-zip");
      expect(res.name).toBe("living-room-weather");
    }
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/skills/market/import-archive");

    const pluginFile = new File(
      [buildStoredZip({ ".codex-plugin/plugin.json": '{"name":"research","version":"1.0.0"}' })],
      "research.zip",
    );
    const pluginInspect = await inspectOfflinePackageFile(pluginFile);
    expect(pluginInspect.canImport).toBe(true);
    if (pluginInspect.canImport) {
      const res = await installOfflinePackage(pluginFile, pluginInspect);
      expect(res.kind).toBe("plugin-zip");
      expect(res.name).toBe("research");
    }
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/plugins/lifecycle/import-archive");
  });

  it("streams valid .deb binaries to the Echo Debian container subsystem endpoint with encoded filename", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          app: {
            package: "wechat",
            version: "4.0.1",
            architecture: "amd64",
            summary: "WeChat for Linux",
            sha256: "a".repeat(64),
            sizeBytes: 128,
            installMode: "apt",
            containerName: "echo-debian-apps",
            desktopEntries: [
              {
                desktopId: "echo-deb-wechat-wechat.desktop",
                name: "微信",
                exec: "/usr/bin/wechat",
                path: "/home/u/.local/share/applications/echo-deb-wechat-wechat.desktop",
              },
            ],
            installedAt: "2026-12-14T00:00:00Z",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const debFile = new File([buildMinimalDebBytes()], "微信_4.0.1.deb");
    const debInspect = await inspectOfflinePackageFile(debFile);
    expect(debInspect.kind).toBe("deb-package");
    expect(debInspect.canImport).toBe(true);
    if (debInspect.canImport) {
      const res = await installOfflinePackage(debFile, debInspect);
      expect(res.kind).toBe("deb-package");
      expect(res.name).toBe("wechat");
      expect(res.desktopEntriesCount).toBe(1);
      expect(res.message).toContain("导出 1 个桌面启动图标");
    }

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/appliance/deb-apps/install");
    const reqInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((reqInit.headers as Record<string, string>)["X-Filename"]).toBe(
      encodeURIComponent("微信_4.0.1.deb"),
    );
  });
});
