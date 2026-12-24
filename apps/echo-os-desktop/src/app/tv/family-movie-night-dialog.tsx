import {
  CheckCircle2,
  Film,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import type { CinemaItem } from "@/core/tv/cinema";
import {
  createFamilyMovieNight,
  finishFamilyMovieNight,
  preflightFamilyMovieNight,
  respondFamilyMovieNight,
  startFamilyMovieNight,
  type FamilyCinemaSession,
} from "@/core/tv/family-cinema-api";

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="家庭影院夜"
      data-testid="family-movie-night-dialog"
    >
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/15 bg-neutral-950/95 p-6 text-white shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film size={18} className="text-cyan-300" />
            <h2 className="text-base font-semibold">AI 私人影院 · 家庭影院夜</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!session ? (
          <div className="space-y-4">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
              aria-label="观影需求"
              className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
            />
            <div className="flex flex-wrap items-center gap-2">
              {GENRE_OPTIONS.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGenre(g)}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    genre === g
                      ? "border-cyan-400/70 bg-cyan-500/20 text-cyan-200"
                      : "border-white/15 text-white/70 hover:bg-white/10"
                  }`}
                >
                  {g}
                </button>
              ))}
              <input
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                aria-label="计划时间"
                className="ml-auto w-24 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-white/80">
              <input
                type="checkbox"
                checked={includeKids}
                onChange={(e) => setIncludeKids(e.target.checked)}
              />
              包含儿童成员（自动启用儿童内容分级过滤）
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreate()}
              data-testid="btn-create-movie-night"
              className="inline-flex items-center gap-2 rounded-full bg-cyan-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-cyan-400 disabled:opacity-60"
            >
              <Sparkles size={15} />
              生成隐私安全片单
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div
              className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
              data-testid="movie-night-privacy-audit"
            >
              <ShieldCheck size={14} />
              <span>
                已参考 {session.privacy_audit.facts_consulted} 条授权记忆 · 脱敏保护{" "}
                {session.privacy_audit.redacted_private_facts} 条私密记录 · 0 泄露
              </span>
              {session.privacy_audit.kids_filter_applied && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-200">
                  已启用儿童分级过滤
                </span>
              )}
              <span className="ml-auto rounded bg-white/10 px-2 py-0.5 text-white/90">
                状态：{session.status}
              </span>
            </div>

            <div className="grid gap-2">
              {session.candidates.map((cand) => (
                <div
                  key={cand.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/12 bg-white/5 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{cand.title}</span>
                      {cand.is_hdr && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                          HDR
                        </span>
                      )}
                      {cand.rating && (
                        <span className="text-[11px] text-white/60">{cand.rating}</span>
                      )}
                    </div>
                    <p className="text-[11px] text-white/65">{cand.reason}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || session.status === "cancelled" || session.status === "finished"}
                    onClick={() => void handleConfirm(cand.id)}
                    className="rounded-full border border-cyan-400/50 bg-cyan-500/15 px-3 py-1 text-xs text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                  >
                    确认选择
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReschedule()}
                className="rounded-full border border-white/20 px-3 py-1.5 text-xs text-white/80 hover:bg-white/10"
              >
                改期 21:30
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancel()}
                className="rounded-full border border-white/20 px-3 py-1.5 text-xs text-white/80 hover:bg-white/10"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy || (session.status !== "confirmed" && session.status !== "preflight_ready")}
                onClick={() => void handlePreflight()}
                data-testid="btn-movie-preflight"
                className="rounded-full border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
              >
                硬件与画质预检
              </button>
              <button
                type="button"
                disabled={busy || (session.status !== "confirmed" && session.status !== "preflight_ready")}
                onClick={() => void handleStart()}
                data-testid="btn-movie-start"
                className="rounded-full bg-cyan-500 px-3.5 py-1.5 text-xs font-medium text-neutral-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                联动影院环境并起播
              </button>
              {session.status === "playing" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleFinish()}
                  data-testid="btn-movie-finish"
                  className="rounded-full border border-emerald-400/50 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/25"
                >
                  观影结束恢复客厅
                </button>
              )}
            </div>

            {session.preflight_report && (
              <div
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
                data-testid="movie-night-preflight-report"
              >
                预检画质方案：{session.preflight_report.picture_profile} ·{" "}
                {session.preflight_report.playback_label} · 字幕：
                {session.preflight_report.subtitles_ready ? "就绪" : "待补充"}
              </div>
            )}

            {session.showtime_verified === true && (
              <div
                className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200"
                data-testid="movie-night-verified-playing"
              >
                <CheckCircle2 size={14} />
                <span>已验证影院环境联动并进入播放状态</span>
              </div>
            )}

            {session.showtime_verified === false && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                起播核验未通过：{session.showtime_error || "设备状态未确认"}（未标记为播放成功）
              </div>
            )}

            {session.status === "finished" && (
              <div className="rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs text-white/90">
                观影已结束，客厅环境已恢复。
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
