import {
  CheckCircle2,
  Film,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { CinemaItem } from "@/core/tv/cinema";
import { uniformCardBackdrop } from "@/core/tv/circadian-ambience";
import {
  createFamilyMovieNight,
  finishFamilyMovieNight,
  preflightFamilyMovieNight,
  respondFamilyMovieNight,
  startFamilyMovieNight,
  type FamilyCinemaSession,
} from "@/core/tv/family-cinema-api";
import "./tv-overlay-glass.css";

const GENRE_OPTIONS = ["科幻", "动画", "剧情", "动作"];

export function FamilyMovieNightDialog({
  open,
  onClose,
  catalogItems,
  kidsMode = false,
}: {
  open: boolean;
  onClose: () => void;
  catalogItems: CinemaItem[];
  kidsMode?: boolean;
}) {
  const [prompt, setPrompt] = useState("今晚九点我和家人看电影，准备一部适合我们一起看的科幻片");
  const [genre, setGenre] = useState("科幻");
  const [scheduledFor, setScheduledFor] = useState("21:00");
  const [includeKids, setIncludeKids] = useState(kidsMode);
  const [session, setSession] = useState<FamilyCinemaSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  const handleCreate = async () => {
    setBusy(true);
    setError("");
    try {
      const participants = includeKids ? ["bob", "kid"] : ["bob"];
      const created = await createFamilyMovieNight({
        space_id: "space_home",
        host_person_id: "alice",
        participant_person_ids: participants,
        genre,
        scheduled_for: scheduledFor,
        prompt,
        catalogItems,
      });
      if (!created) {
        setError("未能生成家庭观影片单，请检查片库与后端连接");
        return;
      }
      setSession(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建家庭观影夜失败");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async (candidateId: string) => {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const updated = await respondFamilyMovieNight(session.session_id, {
        person_id: "alice",
        action: "confirm",
        candidate_id: candidateId,
      });
      if (updated) setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "确认影片失败");
    } finally {
      setBusy(false);
    }
  };

  const handleReschedule = async () => {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const updated = await respondFamilyMovieNight(session.session_id, {
        person_id: "alice",
        action: "reschedule",
        scheduled_for: "21:30",
      });
      if (updated) setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "改期失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const updated = await respondFamilyMovieNight(session.session_id, {
        person_id: "alice",
        action: "cancel",
        note: "临时取消",
      });
      if (updated) setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "取消失败");
    } finally {
      setBusy(false);
    }
  };

  const handlePreflight = async () => {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const updated = await preflightFamilyMovieNight(session.session_id);
      if (updated) setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "画质预检失败");
    } finally {
      setBusy(false);
    }
  };

  const handleStart = async () => {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const updated = await startFamilyMovieNight(session.session_id);
      if (updated) setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "启动影院环境失败");
    } finally {
      setBusy(false);
    }
  };

  const handleFinish = async () => {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const updated = await finishFamilyMovieNight(session.session_id);
      if (updated) setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "恢复客厅环境失败");
    } finally {
      setBusy(false);
    }
  };

  const dialog = (
    <div
      className="tv-mn-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="家庭影院夜"
      data-testid="family-movie-night-dialog"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="tv-mn-modal">
        <div className="tv-overlay-head">
          <h2 className="tv-overlay-title">
            <Film size={20} />
            AI 私人影院 · 家庭影院夜
          </h2>
          <button
            type="button"
            data-tv-focus
            onClick={onClose}
            aria-label="关闭"
            className="tv-overlay-close"
          >
            <X size={16} />
          </button>
        </div>

        {error && (
          <div className="tv-mn-banner tv-mn-banner-err" role="alert">
            {error}
          </div>
        )}

        {!session ? (
          <div className="flex flex-col gap-4">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
              aria-label="观影需求"
              className="tv-mn-input"
            />
            <div className="flex flex-wrap items-center gap-2.5">
              {GENRE_OPTIONS.map((g) => (
                <button
                  key={g}
                  type="button"
                  data-tv-focus
                  data-active={genre === g ? "true" : "false"}
                  onClick={() => setGenre(g)}
                  className="tv-qc-tile"
                >
                  {g}
                </button>
              ))}
              <input
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                aria-label="计划时间"
                className="tv-mn-input"
                style={{ width: "7.5rem", marginLeft: "auto", padding: "0.55rem 0.85rem" }}
              />
            </div>
            <label className="flex items-center gap-2.5" style={{ opacity: 0.9 }}>
              <input
                type="checkbox"
                checked={includeKids}
                onChange={(e) => setIncludeKids(e.target.checked)}
              />
              包含儿童成员（自动启用儿童内容分级过滤）
            </label>
            <button
              type="button"
              data-tv-focus
              disabled={busy}
              onClick={() => void handleCreate()}
              data-testid="btn-create-movie-night"
              className="tv-qc-primary-cta"
              style={{ marginTop: 0, width: "fit-content" }}
            >
              <Sparkles size={16} />
              生成隐私安全片单
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div
              className="tv-mn-banner tv-mn-banner-ok"
              data-testid="movie-night-privacy-audit"
              style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: "0.6rem" }}
            >
              <ShieldCheck size={16} />
              <span>
                已参考 {session.privacy_audit.facts_consulted} 条授权记忆 · 脱敏保护{" "}
                {session.privacy_audit.redacted_private_facts} 条私密记录 · 0 泄露
              </span>
              {session.privacy_audit.kids_filter_applied && (
                <span className="tv-mn-tag">已启用儿童分级过滤</span>
              )}
              <span className="tv-mn-tag" style={{ marginLeft: "auto" }}>
                状态：{session.status}
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              {session.candidates.map((cand) => {
                const art = uniformCardBackdrop(cand.title);
                return (
                  <div
                    key={cand.id}
                    className="tv-mn-card"
                    style={{ background: art.background }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="tv-mn-card-title">{cand.title}</span>
                        {cand.is_hdr && <span className="tv-mn-tag">HDR</span>}
                        {cand.rating && <span className="tv-mn-tag">{cand.rating}</span>}
                      </div>
                      <p className="tv-mn-card-reason">{cand.reason}</p>
                    </div>
                    <button
                      type="button"
                      data-tv-focus
                      disabled={busy || session.status === "cancelled" || session.status === "finished"}
                      onClick={() => void handleConfirm(cand.id)}
                      className="tv-qc-tile"
                    >
                      确认选择
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-tv-focus
                disabled={busy}
                onClick={() => void handleReschedule()}
                className="tv-qc-tile"
              >
                改期 21:30
              </button>
              <button
                type="button"
                data-tv-focus
                disabled={busy}
                onClick={() => void handleCancel()}
                className="tv-qc-tile"
              >
                取消
              </button>
              <button
                type="button"
                data-tv-focus
                disabled={busy || (session.status !== "confirmed" && session.status !== "preflight_ready")}
                onClick={() => void handlePreflight()}
                data-testid="btn-movie-preflight"
                className="tv-qc-tile"
              >
                硬件与画质预检
              </button>
              <button
                type="button"
                data-tv-focus
                disabled={busy || (session.status !== "confirmed" && session.status !== "preflight_ready")}
                onClick={() => void handleStart()}
                data-testid="btn-movie-start"
                className="tv-qc-primary-cta"
                style={{ marginTop: 0, minHeight: "3.1rem" }}
              >
                联动影院环境并起播
              </button>
              {session.status === "playing" && (
                <button
                  type="button"
                  data-tv-focus
                  disabled={busy}
                  onClick={() => void handleFinish()}
                  data-testid="btn-movie-finish"
                  className="tv-qc-tile"
                >
                  观影结束恢复客厅
                </button>
              )}
            </div>

            {session.preflight_report && (
              <div
                className="tv-mn-banner tv-mn-banner-warn"
                data-testid="movie-night-preflight-report"
              >
                预检画质方案：{session.preflight_report.picture_profile} ·{" "}
                {session.preflight_report.playback_label} · 字幕：
                {session.preflight_report.subtitles_ready ? "就绪" : "待补充"}
              </div>
            )}

            {session.showtime_verified === true && (
              <div
                className="tv-mn-banner tv-mn-banner-ok"
                data-testid="movie-night-verified-playing"
                style={{ flexDirection: "row", alignItems: "center", gap: "0.5rem" }}
              >
                <CheckCircle2 size={16} />
                <span>已验证影院环境联动并进入播放状态</span>
              </div>
            )}

            {session.showtime_verified === false && (
              <div className="tv-mn-banner tv-mn-banner-err">
                起播核验未通过：{session.showtime_error || "设备状态未确认"}（未标记为播放成功）
              </div>
            )}

            {session.status === "finished" && (
              <div className="tv-mn-banner">
                观影已结束，客厅环境已恢复。
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return dialog;
  const portalTarget = document.querySelector(".echo-tv") ?? document.body;
  return createPortal(dialog, portalTarget);
}
