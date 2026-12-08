import { useRef, useState, type CSSProperties } from "react";
import {
  ClipboardPaste,
  Copy,
  Download,
  Palette,
  Share2,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  createCustomCinemaPlugin,
  decodeCinemaPluginShareCode,
  encodeCinemaPluginShareCode,
  importCinemaPlugin,
  type CinemaCustomPluginInput,
  type CinemaSourcePlugin,
} from "@/core/tv/cinema";
import { TVTextField } from "./text-field";
import {
  ACCENT_SWATCHES,
  STUDIO_TEMPLATES,
  downloadPluginJsonFile,
  originBadgeText,
} from "./cinema-sources-catalog";

type ActionRunner = {
  busy: boolean;
  run: (fn: () => Promise<unknown>, successText?: string) => Promise<void>;
};

export function CinemaSourcesStudioPanel({
  action,
  onPublished,
  onShareNote,
  copyTextSafely,
}: {
  action: ActionRunner;
  onPublished: (plugin: CinemaSourcePlugin) => void;
  onShareNote: (note: string | null) => void;
  copyTextSafely: (text: string, notice: string) => Promise<void>;
}) {
  const [studioKind, setStudioKind] = useState<CinemaCustomPluginInput["source_kind"]>("channel");
  const [studioName, setStudioName] = useState("");
  const [studioAuthor, setStudioAuthor] = useState("");
  const [studioSummary, setStudioSummary] = useState("");
  const [studioUrl, setStudioUrl] = useState("");
  const [studioSearchTpl, setStudioSearchTpl] = useState("");
  const [studioBasePath, setStudioBasePath] = useState("/dav");
  const [studioRegion, setStudioRegion] = useState<"cn" | "global">("cn");
  const [studioBadge, setStudioBadge] = useState("社区频道");
  const [studioTags, setStudioTags] = useState("4K,大屏直达");
  const [studioAccent, setStudioAccent] = useState<string>(ACCENT_SWATCHES[0]);
  const [studioShareCode, setStudioShareCode] = useState<string | null>(null);

  const buildStudioPayload = (): CinemaCustomPluginInput => ({
    name: studioName.trim() || "我的自定义影院插件",
    source_kind: studioKind,
    region: studioRegion,
    summary: studioSummary.trim() || "由创作者制作的 ECHO TV 影视片源插件",
    author: studioAuthor.trim() || "ECHO 创作者",
    version: "1.0.0",
    accent: studioAccent,
    badge: studioBadge.trim() || "社区插件",
    tags: studioTags
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4),
    home_url: studioKind === "channel" ? studioUrl.trim() : "",
    search_url_template: studioKind === "channel" ? studioSearchTpl.trim() : "",
    preset_url: studioKind !== "channel" ? studioUrl.trim() : "",
    preset_base_path: studioKind === "webdav" ? studioBasePath.trim() || "/" : "/",
    auto_connect: true,
  });

  const handlePublishCustomPlugin = () => {
    const payload = buildStudioPayload();
    if (!studioUrl.trim()) return;
    onShareNote(null);
    void action.run(async () => {
      const res = await createCustomCinemaPlugin(payload);
      setStudioShareCode(res.share_code);
      onPublished(res.plugin);
    }, `已发布并安装插件「${payload.name}」`);
  };

  return (
    <div className="tv-setting-card" role="region" aria-label="插件创作工坊">
      <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
        <div>
          <h3>插件创作工坊</h3>
          <p className="tv-setting-hint">
            无需编写代码，填好片源或网站信息即可实时生成高颜值封面卡片、立刻安装到影院并导出分享码。
          </p>
        </div>
      </div>

      <div className="tv-plugin-studio">
        <div className="tv-plugin-studio-form">
          <div className="tv-studio-template-grid" role="group" aria-label="插件类型模板">
            {STUDIO_TEMPLATES.map((tpl) => (
              <button
                key={tpl.kind}
                type="button"
                data-tv-focus
                className="tv-studio-tpl-btn"
                aria-pressed={studioKind === tpl.kind}
                onClick={() => {
                  setStudioKind(tpl.kind);
                  setStudioBadge(tpl.badge);
                  setStudioAccent(tpl.accent);
                }}
              >
                <strong>{tpl.label}</strong>
                <span>{tpl.desc}</span>
              </button>
            ))}
          </div>

          <div className="tv-cinema-form-grid">
            <TVTextField
              label="插件名称"
              value={studioName}
              onChange={setStudioName}
              placeholder="例如：4K 纪录片剧场 / 私人影视站"
            />
            <TVTextField
              label="作者署名"
              value={studioAuthor}
              onChange={setStudioAuthor}
              placeholder="例如：影迷阿明"
            />
            <TVTextField
              label={studioKind === "channel" ? "官网主页 URL" : "服务 / 订阅 URL"}
              value={studioUrl}
              onChange={setStudioUrl}
              placeholder={
                studioKind === "iptv"
                  ? "https://example.com/live.m3u8"
                  : studioKind === "stremio"
                    ? "https://example.com/manifest.json"
                    : "https://example.com/"
              }
            />
            {studioKind === "channel" ? (
              <TVTextField
                label="站内搜片模板 URL（可选）"
                value={studioSearchTpl}
                onChange={setStudioSearchTpl}
                placeholder="https://example.com/search?q={query}"
              />
            ) : studioKind === "webdav" ? (
              <TVTextField
                label="挂载路径"
                value={studioBasePath}
                onChange={setStudioBasePath}
                placeholder="/dav/电影"
              />
            ) : (
              <TVTextField
                label="角标徽章（可选）"
                value={studioBadge}
                onChange={setStudioBadge}
                placeholder="高清资源"
              />
            )}
            <TVTextField
              label="插件简介"
              value={studioSummary}
              onChange={setStudioSummary}
              placeholder="一句话介绍该插件适合看什么、画质与特点"
            />
            <TVTextField
              label="标签（逗号分隔）"
              value={studioTags}
              onChange={setStudioTags}
              placeholder="4K HDR, 纪录片, 海外"
            />
          </div>

          {studioKind === "channel" && (
            <div className="tv-chip-row" style={{ marginBottom: "0.65em" }}>
              <span className="tv-setting-hint">所属地区：</span>
              <button
                type="button"
                data-tv-focus
                aria-pressed={studioRegion === "cn"}
                onClick={() => setStudioRegion("cn")}
              >
                国内平台
              </button>
              <button
                type="button"
                data-tv-focus
                aria-pressed={studioRegion === "global"}
                onClick={() => setStudioRegion("global")}
              >
                海外平台
              </button>
            </div>
          )}

          <div className="tv-color-swatches" role="group" aria-label="封面主题色">
            <span className="tv-setting-hint" style={{ display: "inline-flex", alignItems: "center", gap: "0.3em" }}>
              <Palette size={14} /> 主题色：
            </span>
            {ACCENT_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                data-tv-focus
                className="tv-color-swatch"
                aria-label={`主题色 ${hex}`}
                aria-pressed={studioAccent === hex}
                style={{ background: hex }}
                onClick={() => setStudioAccent(hex)}
              />
            ))}
          </div>

          <div className="tv-cinema-actions" style={{ marginTop: "0.85em" }}>
            <button
              type="button"
              data-tv-focus
              className="tv-primary"
              disabled={action.busy || !studioUrl.trim() || !studioName.trim()}
              onClick={handlePublishCustomPlugin}
            >
              <Sparkles size={15} /> 发布并安装到影院
            </button>
            <button
              type="button"
              data-tv-focus
              disabled={!studioName.trim()}
              onClick={() =>
                setStudioShareCode(encodeCinemaPluginShareCode(buildStudioPayload()))
              }
            >
              <Share2 size={15} /> 预览分享码
            </button>
          </div>

          {studioShareCode && (
            <div className="tv-share-panel" style={{ marginTop: "0.75em" }}>
              <div className="tv-setting-hint" style={{ marginBottom: "0.35em" }}>
                已生成便携分享码（不含密码与密钥）：
              </div>
              <code className="tv-share-code-box">{studioShareCode}</code>
              <div className="tv-cinema-actions" style={{ marginTop: "0.45em" }}>
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => void copyTextSafely(studioShareCode, "已复制自制插件分享码")}
                >
                  <Copy size={14} /> 复制分享码
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="tv-plugin-preview-col">
          <div className="tv-setting-hint" style={{ marginBottom: "0.45em" }}>
            实时封面与卡片预览
          </div>
          <div
            className="tv-plugin-card tv-plugin-preview-card"
            aria-label="插件实时预览"
            style={{ "--plugin-accent": studioAccent } as CSSProperties}
          >
            <div className="tv-plugin-card-cover">
              <div className="tv-plugin-cover-scrim" aria-hidden="true" />
              <div className="tv-plugin-cover-art-text">
                <span>{studioKind.toUpperCase()} · COMMUNITY</span>
              </div>
              <div className="tv-plugin-cover-top">
                <span className="tv-plugin-origin-pill">我的创作</span>
              </div>
            </div>
            <div className="tv-plugin-card-body">
              <div>
                <strong className="tv-plugin-card-title">
                  {studioName.trim() || "我的自定义影院插件"}
                </strong>
                <div className="tv-plugin-card-meta">
                  <span>v1.0.0 · @{studioAuthor.trim() || "ECHO 创作者"}</span>
                  <span>{studioBadge.trim() || "社区插件"}</span>
                </div>
              </div>
              <p className="tv-plugin-summary">
                {studioSummary.trim() || "由创作者制作的 ECHO TV 影视片源插件"}
              </p>
              <div className="tv-plugin-tags" aria-hidden="true">
                {studioTags
                  .split(/[,，\s]+/)
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .slice(0, 3)
                  .map((tag) => (
                    <span key={tag} className="tv-plugin-tag">
                      {tag}
                    </span>
                  ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CinemaSourcesSharePanel({
  action,
  plugins,
  communityPlugins,
  shareNote,
  onShareNote,
  copyTextSafely,
  onImported,
}: {
  action: ActionRunner;
  plugins: CinemaSourcePlugin[];
  communityPlugins: CinemaSourcePlugin[];
  shareNote: string | null;
  onShareNote: (note: string | null) => void;
  copyTextSafely: (text: string, notice: string) => Promise<void>;
  onImported: (plugin: CinemaSourcePlugin) => void;
}) {
  const importFileRef = useRef<HTMLInputElement>(null);
  const [importText, setImportText] = useState("");
  const parsedImportPreview = decodeCinemaPluginShareCode(importText);

  const handleImportCommunityPlugin = () => {
    if (!importText.trim() || !parsedImportPreview) return;
    void action.run(async () => {
      const res = await importCinemaPlugin({
        code: importText.trim(),
        auto_connect: true,
      });
      setImportText("");
      onImported(res.plugin);
    }, `已成功导入社区插件「${parsedImportPreview.name}」`);
  };

  return (
    <div className="tv-setting-card" role="region" aria-label="导入与分享社区插件">
      <h3 style={{ marginTop: 0 }}>导入社区插件包（分享码 / .json）</h3>
      <p className="tv-setting-hint">
        粘贴好友分享的 <code>echo-cinema://v1/...</code> 分享码或导入 <code>.echo-plugin.json</code> 文件，实时核验安全权限后一键安装。
      </p>

      <label className="tv-setting-hint" htmlFor="tv-plugin-import-input" style={{ display: "block", marginBottom: "0.35em" }}>
        粘贴分享码或插件 JSON
      </label>
      <textarea
        id="tv-plugin-import-input"
        data-tv-focus
        className="tv-share-textarea"
        rows={3}
        value={importText}
        onChange={(e) => setImportText(e.target.value)}
        placeholder="echo-cinema://v1/... 或 { &quot;name&quot;: &quot;...&quot;, &quot;source_kind&quot;: &quot;channel&quot;, ... }"
      />

      <input
        ref={importFileRef}
        hidden
        type="file"
        accept=".json,application/json"
        aria-label="选择插件 JSON 文件"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          void file.text().then((txt) => setImportText(txt));
          e.target.value = "";
        }}
      />

      <div className="tv-cinema-actions" style={{ marginTop: "0.65em" }}>
        <button
          type="button"
          data-tv-focus
          onClick={async () => {
            try {
              const clip = await navigator.clipboard?.readText?.();
              if (clip?.trim()) {
                setImportText(clip.trim());
                onShareNote("已从剪贴板读取分享内容");
              }
            } catch {
              onShareNote("请直接粘贴分享码到输入框中");
            }
          }}
        >
          <ClipboardPaste size={15} /> 从剪贴板粘贴
        </button>
        <button
          type="button"
          data-tv-focus
          onClick={() => importFileRef.current?.click()}
        >
          <Upload size={15} /> 导入 .json 文件
        </button>
      </div>

      {parsedImportPreview && (
        <div
          className="tv-import-preview-card"
          role="region"
          aria-label="导入插件安全预览"
          style={{ "--plugin-accent": parsedImportPreview.accent || "#38bdf8" } as CSSProperties}
        >
          <div>
            <div className="tv-chip-row" style={{ marginBottom: "0.35em" }}>
              <span className="tv-plugin-origin-pill">安全校验通过 · 不含任何密钥</span>
              <span className="tv-cinema-badge">{parsedImportPreview.source_kind.toUpperCase()}</span>
            </div>
            <strong style={{ fontSize: "1.05em" }}>{parsedImportPreview.name}</strong>
            <div className="tv-setting-hint">
              作者 @{parsedImportPreview.author || "社区创作者"} · 地址{" "}
              {parsedImportPreview.home_url || parsedImportPreview.preset_url || "未指定"}
            </div>
            {parsedImportPreview.summary && (
              <p className="tv-plugin-summary" style={{ marginTop: "0.35em" }}>
                {parsedImportPreview.summary}
              </p>
            )}
          </div>
          <button
            type="button"
            data-tv-focus
            className="tv-primary"
            disabled={action.busy}
            onClick={handleImportCommunityPlugin}
          >
            <Sparkles size={15} /> 确认导入并安装
          </button>
        </div>
      )}

      <div style={{ marginTop: "1.25em" }}>
        <h4 style={{ margin: "0 0 0.55em" }}>一键生成分享码 / 导出</h4>
        <div className="tv-cinema-source-list">
          {(communityPlugins.length > 0 ? communityPlugins : plugins.slice(0, 4)).map((plugin) => {
            const code = plugin.share_code || encodeCinemaPluginShareCode(plugin);
            return (
              <div key={`share-${plugin.id}`} className="tv-cinema-source-row">
                <div>
                  <strong>{plugin.name}</strong>
                  <div className="tv-setting-hint">
                    @{plugin.author ?? "ECHO 官方"} · v{plugin.version ?? "1.0.0"}
                    {originBadgeText(plugin) ? ` · ${originBadgeText(plugin)}` : ""}
                  </div>
                </div>
                <div className="tv-chip-row">
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => void copyTextSafely(code, `已复制「${plugin.name}」分享码`)}
                  >
                    <Copy size={14} /> 复制分享码
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => downloadPluginJsonFile(plugin)}
                  >
                    <Download size={14} /> 导出 JSON
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {shareNote && (
          <p className="tv-setting-hint" role="status" style={{ color: "#9dd7ff" }}>
            {shareNote}
          </p>
        )}
      </div>
    </div>
  );
}
