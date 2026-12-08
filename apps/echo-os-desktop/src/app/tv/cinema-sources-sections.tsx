import { FolderSearch, HardDrive, QrCode, Radar, X } from "lucide-react";
import {
  pollJellyfinQuickConnect,
  saveCinemaSource,
  testCinemaSource,
  type DiscoveredFolder,
  type CinemaSourcePlugin,
  type DiscoveredServer,
} from "@/core/tv/cinema";
import { TVTextField } from "./text-field";
import { resolveManualSourceKind, type CinemaHubTab } from "./cinema-sources-catalog";

export type ActionRunner = {
  busy: boolean;
  run: (fn: () => Promise<unknown>, successText?: string) => Promise<void>;
};

export type QuickConnectState = {
  url: string;
  secret: string;
  code: string;
  name: string;
};

export type ConfirmDialogRequest = {
  title: string;
  text: string;
  run: () => Promise<unknown>;
};

export function CinemaDiscoverySection({
  hubTab,
  discoveredServers,
  discoveredFolders,
  isFetching,
  busy,
  onRescan,
  onStartQuickConnect,
  onConnectDiscovered,
}: {
  hubTab: CinemaHubTab;
  discoveredServers: DiscoveredServer[];
  discoveredFolders: DiscoveredFolder[];
  isFetching: boolean;
  busy: boolean;
  onRescan: () => void;
  onStartQuickConnect: (url: string, name?: string) => void;
  onConnectDiscovered: (srv: DiscoveredServer) => void;
}) {
  if (hubTab === "all" && discoveredServers.length === 0) {
    return (
      <div className="tv-lan-mini-bar">
        <div className="tv-lan-mini-left">
          <Radar size={14} />
          <strong>局域网与本机发现</strong>
          <span className="tv-lan-mini-status">
            {isFetching ? "扫描中…" : "未发现服务"}
          </span>
          {discoveredFolders
            .filter((folder) => folder.video_count > 0)
            .map((folder) => (
              <span key={folder.path} className="tv-cinema-badge">
                <HardDrive size={11} style={{ marginRight: "0.25em" }} />
                {folder.label}（{folder.video_count}）
              </span>
            ))}
        </div>
        <button
          type="button"
          data-tv-focus
          disabled={isFetching}
          onClick={onRescan}
        >
          <Radar size={13} />
          {isFetching ? "扫描中..." : "重新扫描"}
        </button>
      </div>
    );
  }

  if (hubTab !== "all" && hubTab !== "discover") {
    return null;
  }

  return (
    <div className="tv-setting-card">
      <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
        <div>
          <h3>局域网与本机发现</h3>
          <p className="tv-setting-hint">
            自动探测本机与局域网内的 Jellyfin、Emby、Alist 网盘、Plex 与本地影片文件夹，免手动输 IP。
          </p>
        </div>
        <button
          type="button"
          data-tv-focus
          disabled={isFetching}
          onClick={onRescan}
        >
          <Radar size={15} />
          {isFetching ? "扫描中..." : "重新扫描"}
        </button>
      </div>

      {discoveredServers.length > 0 ? (
        <div className="tv-discovery-strip">
          {discoveredServers.map((srv) => (
            <div key={srv.id} className="tv-discovery-card">
              <div className="tv-discovery-meta">
                <strong>{srv.name}</strong>
                <span>
                  {srv.kind.toUpperCase()} · {srv.url} · {srv.via}
                </span>
              </div>
              <div className="tv-cinema-actions" style={{ marginTop: 0 }}>
                {srv.supports_quick_connect && (
                  <button
                    type="button"
                    data-tv-focus
                    disabled={busy}
                    onClick={() => onStartQuickConnect(srv.url, srv.name)}
                  >
                    <QrCode size={14} /> 6 位码配对
                  </button>
                )}
                <button
                  type="button"
                  data-tv-focus
                  className="tv-primary"
                  disabled={busy}
                  onClick={() => onConnectDiscovered(srv)}
                >
                  一键接入
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="tv-setting-hint tv-discovery-empty-hint">
          {isFetching
            ? "正在探测局域网 Jellyfin / Emby / Alist 服务…"
            : "暂未探测到运行中的局域网媒体服务；可直接从分类插件一键接入。"}
        </p>
      )}

      {discoveredFolders.length > 0 && (
        <div className="tv-chip-row tv-discovery-folders-row">
          <span className="tv-setting-hint" style={{ display: "inline-flex", alignItems: "center", gap: "0.35em" }}>
            <FolderSearch size={14} /> 已识别视频目录：
          </span>
          {discoveredFolders.map((folder) => (
            <span key={folder.path} className="tv-cinema-badge">
              <HardDrive size={12} style={{ marginRight: "0.3em" }} />
              {folder.label}（{folder.video_count} 部）
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function QuickConnectBanner({
  quickCode,
  action,
  onClear,
  onAuthenticated,
}: {
  quickCode: QuickConnectState;
  action: ActionRunner;
  onClear: () => void;
  onAuthenticated: () => void;
}) {
  return (
    <div className="tv-setting-card tv-quick-connect-panel" role="status">
      <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
        <div>
          <h3>Jellyfin 电视快捷配对（免输密码）</h3>
          <p className="tv-setting-hint">
            请在手机或网页打开 {quickCode.url} 的「控制面板 → 快捷连接」，输入以下 6 位配对码：
          </p>
        </div>
        <span className="tv-quick-code-badge" aria-label="电视配对码">
          {quickCode.code}
        </span>
      </div>
      <div className="tv-cinema-actions">
        <button
          type="button"
          data-tv-focus
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const res = await pollJellyfinQuickConnect(
                quickCode.url,
                quickCode.secret,
                quickCode.name,
              );
              if (!res.authenticated) {
                throw new Error("尚未在 Jellyfin 客户端确认此配对码，请确认后再试");
              }
              onAuthenticated();
            }, "Jellyfin 配对成功并已接入影视库")
          }
        >
          我已确认，立即完成
        </button>
        <button type="button" data-tv-focus onClick={onClear}>
          取消配对
        </button>
      </div>
    </div>
  );
}

export function CinemaPluginConnectPanel({
  activePlugin,
  discoveredServers,
  selectedUrl,
  setSelectedUrl,
  selectedPath,
  setSelectedPath,
  showManual,
  setShowManual,
  manualName,
  setManualName,
  manualUser,
  setManualUser,
  manualPassword,
  setManualPassword,
  manualApiKey,
  setManualApiKey,
  action,
  onClose,
  onStartQuickConnect,
  onPluginConnect,
  onSavedManual,
}: {
  activePlugin: CinemaSourcePlugin;
  discoveredServers: DiscoveredServer[];
  selectedUrl: string;
  setSelectedUrl: (v: string) => void;
  selectedPath: string;
  setSelectedPath: (v: string) => void;
  showManual: boolean;
  setShowManual: (fn: (prev: boolean) => boolean) => void;
  manualName: string;
  setManualName: (v: string) => void;
  manualUser: string;
  setManualUser: (v: string) => void;
  manualPassword: string;
  setManualPassword: (v: string) => void;
  manualApiKey: string;
  setManualApiKey: (v: string) => void;
  action: ActionRunner;
  onClose: () => void;
  onStartQuickConnect: (url: string, name?: string) => void;
  onPluginConnect: () => void;
  onSavedManual: () => void;
}) {
  return (
    <div
      className="tv-setting-card tv-quick-connect-panel"
      role="region"
      aria-label={`快捷接入 ${activePlugin.name}`}
    >
      <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
        <div>
          <h3>快捷接入：{activePlugin.name}</h3>
          <p className="tv-setting-hint">{activePlugin.summary}</p>
        </div>
        <button
          type="button"
          data-tv-focus
          aria-label="收起快捷接入"
          onClick={onClose}
        >
          <X size={15} /> 收起
        </button>
      </div>

      <div style={{ marginTop: "0.6em" }}>
        <div className="tv-setting-hint" style={{ marginBottom: "0.45em" }}>
          点选常用或已发现地址（无需遥控器输入）：
        </div>
        <div className="tv-chip-row">
          {discoveredServers
            .filter(
              (s) =>
                s.kind === activePlugin.source_kind ||
                (activePlugin.category === "cloud" && s.kind === "webdav"),
            )
            .map((s) => (
              <button
                key={s.id}
                type="button"
                data-tv-focus
                aria-pressed={selectedUrl === s.url}
                onClick={() => setSelectedUrl(s.url)}
              >
                已发现 · {s.name} ({s.url})
              </button>
            ))}
          {activePlugin.preset_urls.map((preset) => (
            <button
              key={preset.url}
              type="button"
              data-tv-focus
              aria-pressed={selectedUrl === preset.url}
              onClick={() => setSelectedUrl(preset.url)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <p className="tv-setting-hint" style={{ marginTop: "0.5em" }}>
          当前选用：{selectedUrl || "未选择"}
          {activePlugin.source_kind !== "iptv" && activePlugin.source_kind !== "stremio"
            ? ` · 挂载目录：${selectedPath}`
            : ""}
        </p>
      </div>

      <div className="tv-cinema-actions">
        {activePlugin.supports_quick_connect && (
          <button
            type="button"
            data-tv-focus
            disabled={action.busy || !selectedUrl.trim()}
            onClick={() => onStartQuickConnect(selectedUrl, activePlugin.name)}
          >
            <QrCode size={15} /> 获取 6 位电视配对码（免输密码）
          </button>
        )}
        <button
          type="button"
          data-tv-focus
          className="tv-primary"
          disabled={action.busy || !selectedUrl.trim()}
          onClick={onPluginConnect}
        >
          一键连接并启用
        </button>
        <button
          type="button"
          data-tv-focus
          aria-expanded={showManual}
          onClick={() => setShowManual((prev) => !prev)}
        >
          手动填写地址与账号（高级）
        </button>
      </div>

      {showManual && (
        <div style={{ marginTop: "0.9em" }}>
          <div className="tv-cinema-form-grid">
            <TVTextField
              label="来源名称"
              value={manualName}
              onChange={setManualName}
              placeholder={activePlugin.name}
            />
            <TVTextField
              label={
                activePlugin.source_kind === "iptv"
                  ? "M3U / M3U8 订阅地址"
                  : activePlugin.source_kind === "stremio"
                    ? "Manifest JSON 地址"
                    : "服务器地址"
              }
              value={selectedUrl}
              onChange={setSelectedUrl}
              placeholder={
                activePlugin.source_kind === "iptv"
                  ? "https://example.com/live.m3u8"
                  : activePlugin.source_kind === "stremio"
                    ? "https://example.com/manifest.json"
                    : activePlugin.preset_url || "http://192.168.1.20:8096"
              }
            />
            {activePlugin.source_kind !== "iptv" &&
              activePlugin.source_kind !== "stremio" && (
                <>
                  <TVTextField
                    label="挂载路径"
                    value={selectedPath}
                    onChange={setSelectedPath}
                    placeholder="/dav"
                  />
                  <TVTextField
                    label="用户名（可选）"
                    value={manualUser}
                    onChange={setManualUser}
                    placeholder="用户名"
                  />
                  <TVTextField
                    label="密码（可选）"
                    value={manualPassword}
                    onChange={setManualPassword}
                    placeholder="密码"
                    secret
                  />
                  <TVTextField
                    label="API Key（可选）"
                    value={manualApiKey}
                    onChange={setManualApiKey}
                    placeholder="API Key"
                  />
                </>
              )}
          </div>
          <div className="tv-cinema-actions">
            <button
              type="button"
              data-tv-focus
              disabled={action.busy || !selectedUrl.trim()}
              onClick={() =>
                void action.run(async () => {
                  await testCinemaSource({
                    name: manualName.trim() || activePlugin.name,
                    kind: resolveManualSourceKind(activePlugin.source_kind),
                    url: selectedUrl.trim(),
                    username: manualUser.trim(),
                    password: manualPassword,
                    api_key: manualApiKey.trim(),
                    base_path: selectedPath.trim() || "/",
                  });
                }, "媒体服务器连接测试成功")
              }
            >
              测试连接
            </button>
            <button
              type="button"
              data-tv-focus
              disabled={action.busy || !selectedUrl.trim()}
              onClick={() =>
                void action.run(async () => {
                  await saveCinemaSource({
                    name: manualName.trim() || activePlugin.name,
                    kind: resolveManualSourceKind(activePlugin.source_kind),
                    url: selectedUrl.trim(),
                    username: manualUser.trim(),
                    password: manualPassword,
                    api_key: manualApiKey.trim(),
                    base_path: selectedPath.trim() || "/",
                    verify: true,
                  });
                  onSavedManual();
                }, "已保存并连接到影视库")
              }
            >
              保存并启用来源
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
