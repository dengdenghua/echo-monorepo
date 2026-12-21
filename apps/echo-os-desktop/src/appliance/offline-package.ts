import { externalFetch } from "@/core/api/request";
import { authHeader } from "@/appliance/auth";
import {
  decodeCinemaPluginShareCode,
  importCinemaPlugin,
} from "@/core/tv/cinema";
import type { CinemaShareManifest } from "@/core/tv/cinema-types";

export const MAX_OFFLINE_PACKAGE_BYTES = 16 * 1024 * 1024;
export const MAX_DEB_PACKAGE_BYTES = 256 * 1024 * 1024;

export interface DebHostMetadata {
  package: string;
  version: string;
  architecture: string;
  summary: string;
  description: string;
  maintainer: string;
  section: string;
  depends: string[];
  installedSizeKb: number | null;
  sizeBytes: number;
  sha256: string;
  filename: string;
  hostArchitecture: string;
  compatible: boolean;
  warnings: string[];
}

export interface InstalledDebApp {
  package: string;
  version: string;
  architecture: string;
  summary: string;
  description?: string;
  maintainer?: string;
  sha256: string;
  sizeBytes: number;
  installMode: string;
  containerName: string;
  desktopEntries: Array<{
    desktopId: string;
    name: string;
    exec: string;
    icon?: string;
    path: string;
  }>;
  installedAt: string;
}

export interface DebSubsystemStatus {
  schema: string;
  available: boolean;
  containerName: string;
  containerState: string;
  baseImage: string;
  hostArchitecture: string;
  persistentDataDir: string;
  desktopExportDir: string;
  installedCount: number;
  error: string | null;
}

export type OfflinePackageInspection =
  | {
      kind: "deb-package";
      filename: string;
      size: number;
      title: string;
      summary: string;
      debMeta?: DebHostMetadata;
      canImport: true;
    }
  | {
      kind: "cinema-plugin";
      filename: string;
      size: number;
      title: string;
      summary: string;
      manifest: CinemaShareManifest;
      canImport: true;
    }
  | {
      kind: "skill-zip";
      filename: string;
      size: number;
      title: string;
      summary: string;
      entriesCount: number;
      canImport: true;
    }
  | {
      kind: "plugin-zip";
      filename: string;
      size: number;
      title: string;
      summary: string;
      entriesCount: number;
      canImport: true;
    }
  | {
      kind: "flatpak";
      filename: string;
      size: number;
      title: string;
      summary: string;
      cliCommand: string;
      canImport: false;
    }
  | {
      kind: "unsupported";
      filename: string;
      size: number;
      title: string;
      summary: string;
      recommendation: string;
      canImport: false;
    };

export interface OfflinePackageInstallResult {
  kind: "deb-package" | "cinema-plugin" | "skill-zip" | "plugin-zip";
  name: string;
  version?: string;
  status: string;
  message: string;
  desktopEntriesCount?: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

/** Verify the standard Unix `ar` magic (`!<arch>\n`) and `debian-binary` header of a `.deb` file. */
export function hasValidDebArHeader(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 68) return false;
  const decoder = new TextDecoder("ascii", { fatal: false });
  const magic = decoder.decode(bytes.subarray(0, 8));
  if (magic !== "!<arch>\n") return false;
  const firstMemberName = decoder.decode(bytes.subarray(8, 24)).trim().replace(/\/$/, "");
  const headerTail = decoder.decode(bytes.subarray(66, 68));
  return firstMemberName === "debian-binary" && headerTail === "`\n";
}

/**
 * List entry names inside a ZIP buffer without decompressing payloads.
 * Reads the Central Directory first, falling back to sequential local headers.
 */
export function listZipEntryNames(buffer: ArrayBuffer): string[] | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 22) return null;
  const view = new DataView(buffer);
  const decoder = new TextDecoder("utf-8", { fatal: false });

  const minOffset = Math.max(0, bytes.byteLength - 22 - 65535);
  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minOffset; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIGNATURE) {
      eocdOffset = pos;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const entryCount = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (cdOffset + cdSize <= bytes.byteLength) {
      const names: string[] = [];
      let cursor = cdOffset;
      for (let i = 0; i < entryCount && cursor + 46 <= cdOffset + cdSize; i++) {
        if (view.getUint32(cursor, true) !== CD_SIGNATURE) break;
        const nameLen = view.getUint16(cursor + 28, true);
        const extraLen = view.getUint16(cursor + 30, true);
        const commentLen = view.getUint16(cursor + 32, true);
        const nameStart = cursor + 46;
        if (nameStart + nameLen > bytes.byteLength) break;
        names.push(decoder.decode(bytes.subarray(nameStart, nameStart + nameLen)));
        cursor = nameStart + nameLen + extraLen + commentLen;
      }
      if (names.length > 0) return names;
    }
  }

  if (view.getUint32(0, true) !== LOCAL_HEADER_SIGNATURE) return null;
  const names: string[] = [];
  let cursor = 0;
  while (cursor + 30 <= bytes.byteLength) {
    if (view.getUint32(cursor, true) !== LOCAL_HEADER_SIGNATURE) break;
    const flags = view.getUint16(cursor + 6, true);
    const compSize = view.getUint32(cursor + 18, true);
    const nameLen = view.getUint16(cursor + 26, true);
    const extraLen = view.getUint16(cursor + 28, true);
    const nameStart = cursor + 30;
    if (nameStart + nameLen > bytes.byteLength) break;
    names.push(decoder.decode(bytes.subarray(nameStart, nameStart + nameLen)));
    if ((flags & 0x08) !== 0) break;
    cursor = nameStart + nameLen + extraLen + compSize;
  }
  return names.length > 0 ? names : null;
}

function normalizeZipPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\/+/, "");
}

function hasMarkerPath(entries: readonly string[], marker: string): boolean {
  const lowerMarker = marker.toLowerCase();
  const visible = entries
    .map(normalizeZipPath)
    .filter((entry) => entry && !entry.startsWith("__MACOSX/") && !entry.endsWith("/.DS_Store"));
  if (visible.some((entry) => entry.toLowerCase() === lowerMarker)) {
    return true;
  }
  const topFolders = new Set(
    visible
      .map((entry) => entry.split("/")[0])
      .filter((segment): segment is string => Boolean(segment)),
  );
  if (topFolders.size === 1) {
    const [prefix] = [...topFolders];
    return visible.some((entry) => entry.toLowerCase() === `${prefix!.toLowerCase()}/${lowerMarker}`);
  }
  return false;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""));
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("无法读取离线安装包"));
    reader.readAsArrayBuffer(blob);
  });
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  const buffer = await readBlobAsArrayBuffer(file);
  return new TextDecoder("utf-8").decode(buffer);
}

/** Inspect a local offline package file before uploading or installing. */
export async function inspectOfflinePackageFile(
  file: File,
): Promise<OfflinePackageInspection> {
  const filename = file.name || "offline-package";
  const lower = filename.toLowerCase();
  const size = file.size;

  if (lower.endsWith(".deb")) {
    if (size > MAX_DEB_PACKAGE_BYTES) {
      return {
        kind: "unsupported",
        filename,
        size,
        title: "Debian (.deb) 安装包超过 256 MB 上限",
        summary: "单次导入的 .deb 离线包最大支持 256 MB。",
        recommendation: "超大软件包建议在终端使用 `echo-deb-subsystem install <路径>` 直接从本地磁盘安装。",
        canImport: false,
      };
    }
    const headerSlice = file.slice(0, Math.min(size, 65536));
    const headerBuf = await readBlobAsArrayBuffer(headerSlice);
    if (!hasValidDebArHeader(headerBuf)) {
      return {
        kind: "unsupported",
        filename,
        size,
        title: "无效的 Debian (.deb) 安装包",
        summary: "文件头不符合 Debian ar 归档格式（缺少 !<arch> / debian-binary），文件可能损坏或并非真正的 .deb。",
        recommendation: "请确认从软件官网重新下载完整的 Linux (.deb) 安装包。",
        canImport: false,
      };
    }
    const baseName = filename.replace(/\.deb$/i, "");
    return {
      kind: "deb-package",
      filename,
      size,
      title: baseName,
      summary:
        "将安装到 Echo 持久化 Debian 容器子系统（不修改只读 dm-verity 根分区，系统 A/B 升级后永久保留），并自动导出桌面启动图标。",
      canImport: true,
    };
  }

  if (lower.endsWith(".flatpak") || lower.endsWith(".flatpakref") || lower.endsWith(".flatpakrepo")) {
    const cliCommand = lower.endsWith(".flatpak")
      ? `flatpak install --bundle "${filename}"`
      : lower.endsWith(".flatpakref")
        ? `flatpak install --from "${filename}"`
        : `flatpak remote-add --if-not-exists --from custom "${filename}"`;
    return {
      kind: "flatpak",
      filename,
      size,
      title: "Echo OS 持久化桌面应用包（Flatpak）",
      summary:
        "在 Echo OS 文件管理器（Dolphin）中双击此文件即可自动拉起 Echo 应用商店完成沙箱权限确认与安装，系统 A/B 升级后永久保留。",
      cliCommand,
      canImport: false,
    };
  }

  if (lower.endsWith(".appimage")) {
    return {
      kind: "unsupported",
      filename,
      size,
      title: "检测到 Linux AppImage 单文件应用",
      summary:
        "AppImage 属于免安装便携程序，无需导入应用商店；放入主目录后授予可执行权限即可运行。",
      recommendation:
        "若提示缺少 libfuse2，可使用 --appimage-extract-and-run 参数启动；如需自动更新与权限沙箱，推荐使用 .flatpak 或 .deb。",
      canImport: false,
    };
  }

  if (lower.endsWith(".exe") || lower.endsWith(".msi") || lower.endsWith(".dmg") || lower.endsWith(".pkg")) {
    return {
      kind: "unsupported",
      filename,
      size,
      title: "不支持 Windows / macOS 安装包",
      summary: `${filename} 是 Windows 或 macOS 平台安装包，无法直接运行在 Echo OS（Linux）中。`,
      recommendation: "请下载对应软件的 Linux .deb 或 .flatpak 离线包，或使用 Echo 插件/技能包（.zip / .echo-plugin.json）。",
      canImport: false,
    };
  }

  if (lower.endsWith(".tar") || lower.endsWith(".tar.gz") || lower.endsWith(".tar.zst") || lower.endsWith(".tgz")) {
    return {
      kind: "unsupported",
      filename,
      size,
      title: "检测到归档 / 容器镜像包",
      summary:
        "Echo Hub 容器应用采用受签名目录锁定的 OCI 镜像合同，暂不直接从网页导入未签名 .tar 镜像；如果是技能或插件，请打包为 .zip。",
      recommendation:
        "桌面软件支持 .deb / .flatpak；技能包请使用含 SKILL.md 的 .zip；插件包请使用含 .codex-plugin/plugin.json 的 .zip。",
      canImport: false,
    };
  }

  if (lower.endsWith(".echo-plugin.json") || lower.endsWith(".json")) {
    if (size > 512 * 1024) {
      return {
        kind: "unsupported",
        filename,
        size,
        title: "JSON 清单文件过大",
        summary: "影视源插件清单不应超过 512 KiB。",
        recommendation: "请确认选择的是有效的 .echo-plugin.json 导出文件。",
        canImport: false,
      };
    }
    const text = await readFileAsText(file);
    const manifest = decodeCinemaPluginShareCode(text);
    if (!manifest) {
      return {
        kind: "unsupported",
        filename,
        size,
        title: "无法识别的 JSON 文件",
        summary: "该文件不是有效的 Echo 影视源插件清单（.echo-plugin.json）。",
        recommendation: "请确认 JSON 中包含有效的 name 与插件字段，或粘贴 echo-cinema://v1/... 分享码。",
        canImport: false,
      };
    }
    return {
      kind: "cinema-plugin",
      filename,
      size,
      title: manifest.name,
      summary:
        manifest.summary ||
        `影视/片源插件（${manifest.source_kind}）· 作者：${manifest.author || "社区创作者"}`,
      manifest,
      canImport: true,
    };
  }

  if (lower.endsWith(".zip")) {
    if (size > MAX_OFFLINE_PACKAGE_BYTES) {
      return {
        kind: "unsupported",
        filename,
        size,
        title: "ZIP 离线包超过 16 MB 上限",
        summary: "为保证离线安装校验速度与安全边界，技能/插件 ZIP 包最大支持 16 MB。",
        recommendation: "请移除多余构建产物或大体积依赖后再打包导入。",
        canImport: false,
      };
    }
    const buffer = await readBlobAsArrayBuffer(file);
    const entries = listZipEntryNames(buffer);
    if (!entries) {
      return {
        kind: "unsupported",
        filename,
        size,
        title: "无效的 ZIP 压缩包",
        summary: "无法解析该 ZIP 文件目录，文件可能已损坏或不是标准 ZIP 格式。",
        recommendation: "请重新压缩后再尝试导入。",
        canImport: false,
      };
    }
    if (hasMarkerPath(entries, ".codex-plugin/plugin.json")) {
      return {
        kind: "plugin-zip",
        filename,
        size,
        title: filename.replace(/\.zip$/i, ""),
        summary: `检测到 Echo 插件离线包（含 .codex-plugin/plugin.json，共 ${entries.length} 个条目），导入时将自动执行安全与冒烟校验并支持一键回滚。`,
        entriesCount: entries.length,
        canImport: true,
      };
    }
    if (hasMarkerPath(entries, "SKILL.md")) {
      return {
        kind: "skill-zip",
        filename,
        size,
        title: filename.replace(/\.zip$/i, ""),
        summary: `检测到 Echo Agent 技能离线包（含 SKILL.md，共 ${entries.length} 个条目），导入后将直接安装到本地技能库并可供所有 Agent 调用。`,
        entriesCount: entries.length,
        canImport: true,
      };
    }
    return {
      kind: "unsupported",
      filename,
      size,
      title: "ZIP 内未找到 Echo 技能或插件清单",
      summary: "压缩包根目录（或单层子目录）中既没有 SKILL.md，也没有 .codex-plugin/plugin.json。",
      recommendation: "技能包需包含 SKILL.md；插件包需包含 .codex-plugin/plugin.json。",
      canImport: false,
    };
  }

  return {
    kind: "unsupported",
    filename,
    size,
    title: "暂不支持的离线包格式",
    summary: `未能识别 ${filename} 的安装包类型。`,
    recommendation:
      "Echo OS 支持：.deb（Debian 容器子系统）、.flatpak（桌面应用）、.zip（含 SKILL.md 技能包或 .codex-plugin/plugin.json 插件包）、.echo-plugin.json（TV 影视源插件）。",
    canImport: false,
  };
}

async function readErrorDetail(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null);
  if (body && typeof body === "object") {
    const detail = (body as { detail?: unknown; message?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (detail && typeof detail === "object") {
      const msg = (detail as { message?: unknown }).message;
      if (typeof msg === "string" && msg.trim()) return msg;
    }
    const message = (body as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  if (response.status === 401) return "会话已过期，请重新登录后再导入";
  if (response.status === 403) return "需要管理员权限才能导入离线安装包";
  return fallback;
}

/** Query full Debian control metadata from the Echo OS host without installing. */
export async function inspectDebPackageOnHost(
  file: File,
): Promise<DebHostMetadata | null> {
  try {
    const response = await externalFetch("/api/appliance/deb-apps/inspect", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Filename": encodeURIComponent(file.name),
        ...authHeader(),
      },
      body: file,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { metadata?: DebHostMetadata };
    return data.metadata ?? null;
  } catch {
    return null;
  }
}

export async function fetchDebSubsystemStatus(): Promise<DebSubsystemStatus | null> {
  try {
    const response = await externalFetch("/api/appliance/deb-apps/status", {
      credentials: "same-origin",
      headers: authHeader(),
    });
    if (!response.ok) return null;
    return (await response.json()) as DebSubsystemStatus;
  } catch {
    return null;
  }
}

export async function listInstalledDebApps(): Promise<InstalledDebApp[]> {
  try {
    const response = await externalFetch("/api/appliance/deb-apps", {
      credentials: "same-origin",
      headers: authHeader(),
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { apps?: unknown[] };
    if (!Array.isArray(data.apps)) return [];
    return data.apps.filter(
      (item): item is InstalledDebApp =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as InstalledDebApp).package === "string" &&
        typeof (item as InstalledDebApp).containerName === "string",
    );
  } catch {
    return [];
  }
}

export async function launchDebApp(pkg: string): Promise<void> {
  const response = await externalFetch(
    `/api/appliance/deb-apps/${encodeURIComponent(pkg)}/launch`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: authHeader(),
    },
  );
  if (!response.ok) {
    throw new Error(await readErrorDetail(response, `启动 ${pkg} 失败`));
  }
}

export async function uninstallDebApp(pkg: string): Promise<void> {
  const response = await externalFetch(
    `/api/appliance/deb-apps/${encodeURIComponent(pkg)}`,
    {
      method: "DELETE",
      credentials: "same-origin",
      headers: authHeader(),
    },
  );
  if (!response.ok) {
    throw new Error(await readErrorDetail(response, `卸载 ${pkg} 失败`));
  }
}

/** Upload and install a pre-inspected local offline package. */
export async function installOfflinePackage(
  file: File,
  inspection: Extract<OfflinePackageInspection, { canImport: true }>,
  options: { overwrite?: boolean; autoConnect?: boolean } = {},
): Promise<OfflinePackageInstallResult> {
  if (inspection.kind === "deb-package") {
    const response = await externalFetch("/api/appliance/deb-apps/install", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Filename": encodeURIComponent(file.name),
        ...authHeader(),
      },
      body: file,
    });
    if (!response.ok) {
      throw new Error(await readErrorDetail(response, "Debian (.deb) 容器安装失败"));
    }
    const data = (await response.json()) as { app?: InstalledDebApp };
    const app = data.app;
    const name = app?.package || inspection.title;
    const desktopCount = app?.desktopEntries?.length ?? 0;
    return {
      kind: "deb-package",
      name,
      version: app?.version,
      status: "installed",
      desktopEntriesCount: desktopCount,
      message:
        desktopCount > 0
          ? `已在 Debian 容器中安装「${name}」${app?.version ? ` v${app.version}` : ""}，并导出 ${desktopCount} 个桌面启动图标`
          : `已在 Debian 容器中安装「${name}」${app?.version ? ` v${app.version}` : ""}`,
    };
  }

  if (inspection.kind === "cinema-plugin") {
    const result = await importCinemaPlugin({
      manifest: inspection.manifest as unknown as Record<string, unknown>,
      auto_connect: options.autoConnect ?? true,
    });
    const name = result.plugin?.name || inspection.title;
    return {
      kind: "cinema-plugin",
      name,
      version: result.plugin?.version,
      status: "installed",
      message: `已导入影视/片源插件「${name}」`,
    };
  }

  const buffer = await readBlobAsArrayBuffer(file);
  const contentBase64 = arrayBufferToBase64(buffer);

  if (inspection.kind === "skill-zip") {
    const response = await externalFetch("/api/skills/market/import-archive", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...authHeader(),
      },
      body: JSON.stringify({
        filename: file.name,
        content_base64: contentBase64,
        overwrite: options.overwrite === true,
      }),
    });
    if (!response.ok) {
      throw new Error(await readErrorDetail(response, "技能离线包导入失败"));
    }
    const data = (await response.json()) as {
      name: string;
      version?: string;
      status: string;
      message?: string;
    };
    return {
      kind: "skill-zip",
      name: data.name,
      version: data.version,
      status: data.status,
      message:
        data.status === "already_installed"
          ? `技能「${data.name}」已安装，勾选“覆盖已有版本”可重新导入`
          : data.message || `已导入技能「${data.name}」`,
    };
  }

  const response = await externalFetch("/api/plugins/lifecycle/import-archive", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...authHeader(),
    },
    body: JSON.stringify({
      filename: file.name,
      content_base64: contentBase64,
      confirm_install: true,
      allow_downgrade: options.overwrite === true,
    }),
  });
  if (!response.ok) {
    throw new Error(await readErrorDetail(response, "插件离线包导入失败"));
  }
  const data = (await response.json()) as {
    plugin_id: string;
    version?: string;
    operation?: string;
    status: string;
  };
  return {
    kind: "plugin-zip",
    name: data.plugin_id,
    version: data.version,
    status: data.status,
    message: `已通过安全校验并${data.operation === "upgrade" ? "升级" : "安装"}插件「${data.plugin_id}」${data.version ? ` v${data.version}` : ""}`,
  };
}
