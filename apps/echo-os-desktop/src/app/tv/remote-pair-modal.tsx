import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  ChevronLeft,
  ExternalLink,
  RefreshCw,
  Smartphone,
  Unplug,
} from "lucide-react";
import {
  createTVRemoteSession,
  revokeTVRemoteSessions,
  type TVRemoteSession,
} from "@/core/tv/tv-os";
import { useTVDialogFocus } from "./use-tv-focus";

export function TVRemotePairModal({
  onClose,
}: {
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useTVDialogFocus(root);
  const [session, setSession] = useState<TVRemoteSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const autoFocusedSessionRef = useRef(false);

  const issueSession = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const portNum =
        typeof window !== "undefined" && window.location.port
          ? Number.parseInt(window.location.port, 10)
          : undefined;
      const res = await createTVRemoteSession(
        Number.isFinite(portNum) ? portNum : undefined,
      );
      setSession(res.session);
      setStatusMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成扫码遥控配对码失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void issueSession();
  }, [issueSession]);

  useEffect(() => {
    if (!session || autoFocusedSessionRef.current) return;
    autoFocusedSessionRef.current = true;
    const frame = requestAnimationFrame(() => {
      const el = root.current;
      if (!el) return;
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || active.hasAttribute("data-tv-back")) {
        el.querySelector<HTMLElement>("[data-tv-initial]")?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [session]);

  return (
    <div
      className="tv-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={root}
        className="tv-remote-pair-modal"
        data-testid="tv-remote-pair-modal"
        data-tv-dialog
        role="dialog"
        aria-modal="true"
        aria-label="手机扫码遥控"
      >
        <header className="tv-remote-pair-header">
          <div className="tv-remote-pair-topbar">
            <button
              type="button"
              data-tv-focus
              data-tv-back
              className="tv-remote-pair-back"
              onClick={onClose}
            >
              <ChevronLeft size={16} aria-hidden="true" />
              返回
            </button>
            <button
              type="button"
              data-tv-focus
              data-tv-initial={!session && !loading ? true : undefined}
              className="tv-remote-pair-refresh"
              onClick={() => void issueSession()}
              disabled={loading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              刷新配对码
            </button>
          </div>
          <div className="tv-remote-pair-titleblock">
            <h2>
              <Smartphone size={18} aria-hidden="true" /> 手机扫码伴侣遥控
            </h2>
            <p className="tv-remote-pair-subtitle">
              手机与电视连入同一局域网即可扫码配对
            </p>
          </div>
        </header>

        <div className="tv-remote-pair-body">
          {loading && !session ? (
            <p role="status" className="tv-muted">
              正在生成局域网安全配对二维码…
            </p>
          ) : error ? (
            <p role="alert" className="tv-error">
              {error}
            </p>
          ) : session ? (
            <>
              <div className="tv-remote-qr-plate">
                <QRCodeSVG
                  value={session.lan_url}
                  size={200}
                  bgColor="#ffffff"
                  fgColor="#0b1120"
                  level="M"
                />
              </div>
              <div className="tv-remote-pair-info">
                <p className="tv-remote-pair-lead">
                  用同 Wi-Fi 下的手机相机或微信扫一扫，即可免安装打开遥控器：支持手机输入法搜片、一键甩屏播片、跨端提醒与 AI 提问。
                </p>
                <div className="tv-remote-url-box">
                  <code title={session.lan_url}>{session.lan_url}</code>
                </div>
                <p className="tv-muted">
                  当前配对有效期 {Math.round(session.expires_in_seconds / 60)} 分钟 · LAN 地址 {session.lan_ip}
                </p>
                <div className="tv-actions tv-remote-pair-actions">
                  <a
                    href={session.remote_path}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-tv-focus
                    data-tv-initial
                    className="tv-remote-open-link"
                  >
                    <ExternalLink size={15} aria-hidden="true" />
                    在本机标签页预览遥控
                  </a>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-remote-disconnect-btn"
                    onClick={() =>
                      void revokeTVRemoteSessions()
                        .then((r) => {
                          setSession(null);
                          setStatusMessage(`已注销 ${r.revoked} 个手机配对会话`);
                        })
                        .catch(() => setStatusMessage("注销失败"))
                    }
                  >
                    <Unplug size={15} aria-hidden="true" />
                    断开所有手机
                  </button>
                </div>
                {statusMessage && (
                  <p role="status" className="tv-muted">
                    {statusMessage}
                  </p>
                )}
              </div>
            </>
          ) : (
            <p className="tv-muted">当前配对会话已断开，点击右上角「刷新配对码」可重新生成。</p>
          )}
        </div>
      </section>
    </div>
  );
}
