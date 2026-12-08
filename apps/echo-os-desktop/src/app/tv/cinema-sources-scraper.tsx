import { useState, type RefObject } from "react";
import {
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Film,
  KeyRound,
  Trash2,
  Wand2,
} from "lucide-react";
import {
  saveCinemaScraper,
  testCinemaTmdbKey,
  triggerCinemaScrape,
  type CinemaScraperConfig,
  type CinemaSource,
} from "@/core/tv/cinema";
import { TVTextField } from "./text-field";
import {
  TMDB_API_SETTINGS_URL,
  TMDB_DOCS_URL,
  TMDB_SIGNUP_URL,
  openExternalUrl,
} from "./cinema-sources-catalog";
import type { ActionRunner } from "./cinema-sources-sections";

export function CinemaConnectedSourcesSection({
  savedSources,
  busy,
  onRequestRemove,
}: {
  savedSources: CinemaSource[];
  busy: boolean;
  onRequestRemove: (src: CinemaSource) => void;
}) {
  return (
    <div className="tv-setting-card">
      <h3>已接入的媒体来源</h3>
      {savedSources.length === 0 ? (
        <p className="tv-setting-hint" style={{ margin: "0.4em 0" }}>
          暂未连接外部媒体来源；可在「插件市场」或「局域网发现」中一键接入。
        </p>
      ) : (
        <div className="tv-cinema-source-list">
          {savedSources.map((src) => (
            <div key={src.id} className="tv-cinema-source-row">
              <div>
                <strong>{src.name}</strong>
                <div className="tv-setting-hint">
                  {src.kind.toUpperCase()} · {src.url}
                  {src.base_path && src.base_path !== "/" ? ` (${src.base_path})` : ""}
                  {src.last_error ? ` · 错误：${src.last_error}` : ""}
                </div>
              </div>
              <button
                type="button"
                data-tv-focus
                disabled={busy}
                onClick={() => onRequestRemove(src)}
              >
                <Trash2 size={14} /> 移除来源
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CinemaScraperSection({
  sectionRef,
  scraperData,
  showTmdbConfig,
  setShowTmdbConfig,
  action,
  refreshAll,
}: {
  sectionRef: RefObject<HTMLDivElement | null>;
  scraperData: { scraper: CinemaScraperConfig; ffmpeg_available: boolean } | null | undefined;
  showTmdbConfig: boolean;
  setShowTmdbConfig: (fn: (prev: boolean) => boolean) => void;
  action: ActionRunner;
  refreshAll: () => void;
}) {
  const [showTmdbSteps, setShowTmdbSteps] = useState(false);
  const [tmdbKey, setTmdbKey] = useState("");
  const [tmdbTestNote, setTmdbTestNote] = useState<string | null>(null);

  const handlePasteTmdbKey = async () => {
    try {
      const raw = await navigator.clipboard?.readText?.();
      if (!raw || !raw.trim()) {
        setTmdbTestNote("剪贴板为空，请先从 TMDB 页面复制 API Key 或读访问令牌");
        return;
      }
      const cleaned = raw.trim().replace(/^bearer\s+/i, "").trim();
      setTmdbKey(cleaned);
      setTmdbTestNote("已从剪贴板粘贴 Key，可先点击「测试 Key 有效性」再保存");
    } catch {
      setTmdbTestNote("当前环境不支持自动读取剪贴板，请使用快捷键粘贴");
    }
  };

  return (
    <div ref={sectionRef} className="tv-setting-card">
      <h3>自动海报刮削（Cinemeta + Bangumi + TVMaze 免 Key · TMDB 可选）</h3>
      <p className="tv-setting-hint">
        无需任何 API Key · 新增本地或网盘影片后将自动识别电影/剧集并缓存高清真海报；
        {scraperData?.scraper?.has_tmdb_api_key
          ? `已额外配置 TMDB API Key（${scraperData.scraper.tmdb_api_key_masked}）。`
          : "如需 TMDB 中文专库支持，也可个人免费申请后一键接入。"}
        {scraperData
          ? scraperData.ffmpeg_available
            ? " · 已检测到 ffmpeg（支持 MKV 兼容转码）"
            : ""
          : ""}
      </p>
      <div className="tv-cinema-actions">
        <button
          type="button"
          data-tv-focus
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const res = await triggerCinemaScrape({ force: false });
              if (!res.ok && res.error) throw new Error(res.error);
              refreshAll();
            }, "全库海报与元数据刮削完成")
          }
        >
          <Film size={15} /> 立即刮削全库海报
        </button>
        <button
          type="button"
          data-tv-focus
          disabled={action.busy}
          onClick={() => {
            const nextAuto = !(scraperData?.scraper?.auto_scrape ?? true);
            void action.run(async () => {
              await saveCinemaScraper({ auto_scrape: nextAuto, enabled: true });
              refreshAll();
            }, nextAuto ? "已开启入库自动刮削" : "已暂停自动刮削（仍可手动刮削）");
          }}
        >
          <Wand2 size={15} />
          {(scraperData?.scraper?.auto_scrape ?? true)
            ? "已开启自动刮削（点击关闭）"
            : "开启入库自动刮削"}
        </button>
        <button
          type="button"
          data-tv-focus
          onClick={() => openExternalUrl(TMDB_API_SETTINGS_URL)}
        >
          <ExternalLink size={15} /> 免费申请 TMDB Key
        </button>
        <button
          type="button"
          data-tv-focus
          aria-expanded={showTmdbConfig}
          onClick={() => setShowTmdbConfig((prev) => !prev)}
        >
          <KeyRound size={15} /> 配置 TMDB 高清刮削 Key（可选）
        </button>
      </div>
      {showTmdbConfig && (
        <div className="tv-tmdb-guide" role="region" aria-label="TMDB 个人 Key 申请与配置指南">
          <div className="tv-tmdb-guide-head">
            <strong>TMDB 个人 Key 免费申请指南（个人免费选 Developer · 支持 v3 API Key 与 v4 读访问令牌）</strong>
            <div className="tv-chip-row">
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                onClick={() => openExternalUrl(TMDB_API_SETTINGS_URL)}
              >
                <ExternalLink size={14} /> 直达 TMDB API 申请页
              </button>
              <button
                type="button"
                data-tv-focus
                onClick={() => openExternalUrl(TMDB_SIGNUP_URL)}
              >
                <ExternalLink size={14} /> 注册免费 TMDB 账号
              </button>
              <button
                type="button"
                data-tv-focus
                onClick={() => openExternalUrl(TMDB_DOCS_URL)}
              >
                <ExternalLink size={14} /> 官方申请文档
              </button>
              <button
                type="button"
                data-tv-focus
                aria-expanded={showTmdbSteps}
                onClick={() => setShowTmdbSteps((prev) => !prev)}
              >
                {showTmdbSteps ? "收起申请步骤" : "查看申请步骤"}
              </button>
            </div>
          </div>
          {showTmdbSteps && (
            <ol className="tv-tmdb-steps">
              <li>
                点击上方<strong>「注册免费 TMDB 账号」</strong>完成邮箱验证并登录，然后点击<strong>「直达 TMDB API 申请页」</strong>进入 Create 页面。
              </li>
              <li>
                类型选择 <strong>Developer</strong>（个人非商业用途免费），应用名称可填 <code>ECHO TV</code>、应用 URL 填 <code>http://localhost</code>，同意条款提交即可即时下发。
              </li>
              <li>
                复制页面中的 <strong>API Key (v3 auth)</strong> 或 <strong>API Read Access Token (v4 读访问令牌)</strong>，粘贴到下方输入框即可测试并保存。
              </li>
            </ol>
          )}
          <div className="tv-tmdb-input-row">
            <TVTextField
              label="TMDB API Key"
              value={tmdbKey}
              onChange={(next) => {
                setTmdbKey(next);
                setTmdbTestNote(null);
              }}
              placeholder="粘贴 v3 API Key 或 v4 Bearer 令牌"
              secret
            />
            <button
              type="button"
              data-tv-focus
              onClick={() => void handlePasteTmdbKey()}
            >
              <ClipboardPaste size={15} /> 从剪贴板粘贴
            </button>
          </div>
          <p className="tv-setting-hint" style={{ margin: "0.45em 0 0.7em" }}>
            同时支持 v3 API Key 与 v4 Bearer 读访问令牌；保存后将自动优先获取 TMDB 中文简介、4K 背景剧照与完整演职员表。
          </p>
          <div className="tv-cinema-actions">
            <button
              type="button"
              data-tv-focus
              disabled={
                action.busy || (!tmdbKey.trim() && !scraperData?.scraper?.has_tmdb_api_key)
              }
              onClick={() => {
                setTmdbTestNote(null);
                void action.run(async () => {
                  const res = await testCinemaTmdbKey(tmdbKey.trim() || undefined);
                  setTmdbTestNote(res.message || "TMDB Key 验证通过，可用作高清中文海报刮削源");
                }, "TMDB Key 验证通过");
              }}
            >
              <CheckCircle2 size={15} /> 测试 Key 有效性
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-primary"
              disabled={action.busy || !tmdbKey.trim()}
              onClick={() => {
                setTmdbTestNote(null);
                void action.run(async () => {
                  await saveCinemaScraper({ tmdb_api_key: tmdbKey.trim(), enabled: true });
                  setTmdbKey("");
                  refreshAll();
                }, "TMDB 设置已保存");
              }}
            >
              保存 TMDB 设置
            </button>
            {scraperData?.scraper?.has_tmdb_api_key && (
              <button
                type="button"
                data-tv-focus
                disabled={action.busy}
                onClick={() => {
                  setTmdbTestNote(null);
                  void action.run(async () => {
                    await saveCinemaScraper({ clear_tmdb_api_key: true });
                    refreshAll();
                  }, "已清除保存的 TMDB Key（恢复纯免 Key 刮削）");
                }}
              >
                <Trash2 size={14} /> 清除已保存 Key
              </button>
            )}
          </div>
          {tmdbTestNote && (
            <p className="tv-setting-hint" role="status" style={{ marginTop: "0.55em", color: "#9dd7ff" }}>
              {tmdbTestNote}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
