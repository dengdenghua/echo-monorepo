/**
 * Echo OS appliance 登录屏(原生路线)。
 *
 * 与桌面同一极光壁纸 + 毛玻璃卡片；管理员与家庭成员使用各自账号。
 * 登录成功后回调 onSuccess,由桌面切换到主界面。
 */

import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRightIcon,
  Loader2Icon,
  MoonIcon,
  PowerIcon,
  RotateCcwIcon,
  WifiIcon,
} from "lucide-react";

import {
  ApplianceSecondFactorRequiredError,
  applianceLogin,
} from "@/appliance/auth";
import { EchoMark } from "@/components/brand/echo-mark";
import { OwnerSetupForm } from "@/appliance/owner-setup-form";
import {
  fetchOwnerSetupStatus,
  type OwnerSetupStatus,
} from "@/appliance/owner-setup";
import type {
  MacSystemAction,
  MacSystemCapabilities,
} from "@/appliance/shell/mac-shell-types";
import { MacDesktopWallpaperArtwork } from "@/appliance/shell/mac-app-icon";

function getGreetingByHour(hour: number): string {
  if (hour >= 5 && hour < 11) return "早上好";
  if (hour >= 11 && hour < 14) return "中午好";
  if (hour >= 14 && hour < 18) return "下午好";
  return "晚上好";
}

export function ApplianceLogin({
  onSuccess,
  passwordRequired = true,
  systemCapabilities,
  onSystemAction,
}: {
  onSuccess: () => void;
  passwordRequired?: boolean;
  systemCapabilities: MacSystemCapabilities;
  onSystemAction: (action: MacSystemAction) => void;
}) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [secondFactor, setSecondFactor] = useState("");
  const [secondFactorRequired, setSecondFactorRequired] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  // undefined while the first-boot check runs; null when it is unavailable.
  const [setupStatus, setSetupStatus] = useState<
    OwnerSetupStatus | null | undefined
  >(undefined);
  const [ownerNotice, setOwnerNotice] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchOwnerSetupStatus().then((status) => {
      if (!cancelled) setSetupStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const ownerSetup =
    setupStatus?.ownerSetupRequired === true ? setupStatus : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const submittedUsername = String(formData.get("username") ?? "").trim();
    const submittedPassword = String(formData.get("password") ?? "");
    const submittedSecondFactor = String(
      formData.get("secondFactor") ?? "",
    ).trim();
    if (
      !submittedUsername ||
      (passwordRequired && !submittedPassword) ||
      (secondFactorRequired && !submittedSecondFactor) ||
      submitting
    )
      return;
    // Password managers may populate native inputs without dispatching the
    // change event React uses for controlled state. Keep the submitted DOM
    // values before the loading render so two-factor login retains them.
    setUsername(submittedUsername);
    setPassword(submittedPassword);
    setSecondFactor(submittedSecondFactor);
    setSubmitting(true);
    setError(null);
    try {
      await applianceLogin(
        submittedUsername,
        submittedPassword,
        submittedSecondFactor || undefined,
      );
      onSuccess();
    } catch (err) {
      if (err instanceof ApplianceSecondFactorRequiredError) {
        setSecondFactorRequired(true);
        setError(null);
        setSubmitting(false);
        return;
      }
      setError(err instanceof Error ? err.message : "登录失败");
      setSubmitting(false);
    }
  };

  return (
    <main
      data-echo-theme="graphite"
      className="macos-desktop-root mac-login-screen relative h-screen overflow-hidden bg-transparent text-white"
    >
      <div aria-hidden className="desktop-wallpaper mac-login-wallpaper-breathe absolute inset-0 z-0">
        <MacDesktopWallpaperArtwork />
        <span className="desktop-wallpaper-fold desktop-wallpaper-fold-a" />
        <span className="desktop-wallpaper-fold desktop-wallpaper-fold-b" />
        <span className="desktop-wallpaper-fold desktop-wallpaper-fold-c" />
      </div>
      <div className="mac-login-vignette" />
      {ownerSetup ? null : (
        <time className="mac-login-clock">
          <small>
            {now.getMonth() + 1}月{now.getDate()}日 周
            {"日一二三四五六"[now.getDay()]}
          </small>
          <span>
            {now.toLocaleTimeString("zh-CN", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
          </span>
          <div data-testid="lockscreen-ai-brief" className="mac-login-ai-brief">
            {getGreetingByHour(now.getHours())} · Echo OS 已就绪 · 本地隐私保护开启
          </div>
        </time>
      )}
      {ownerSetup ? (
        <OwnerSetupForm
          username={ownerSetup.username}
          reachable={ownerSetup.reachable}
          onSuccess={onSuccess}
          onOwnerExists={(message) => {
            setOwnerNotice(message);
            setSetupStatus(null);
          }}
        />
      ) : setupStatus === undefined ? (
        <div className="mac-login-form" aria-busy="true">
          <div className="mac-login-avatar">
            <EchoMark tone="light" />
          </div>
          <h1>ECHO</h1>
        </div>
      ) : (
        <form onSubmit={submit} className="mac-login-form">
          <div className="mac-login-avatar">
            <EchoMark tone="light" />
          </div>
          <h1>ECHO</h1>
          <p>{username.trim() === "admin" ? "设备管理员" : "家庭成员"}</p>

          <label className="mac-login-username">
            <input
              name="username"
              type="text"
              autoFocus
              autoComplete="username"
              required
              spellCheck={false}
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
                setSecondFactorRequired(false);
                setSecondFactor("");
                if (error) setError(null);
              }}
              placeholder="用户名"
              aria-label="用户名"
            />
          </label>

          {secondFactorRequired && (
            <label className="mac-login-password">
              <input
                name="secondFactor"
                type="text"
                inputMode="numeric"
                autoFocus
                autoComplete="one-time-code"
                required
                spellCheck={false}
                value={secondFactor}
                onChange={(event) => {
                  setSecondFactor(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="动态验证码或恢复码"
                aria-label="动态验证码或恢复码"
              />
              <button
                type="submit"
                disabled={submitting}
                aria-label="验证并进入桌面"
              >
                {submitting ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <ArrowRightIcon />
                )}
              </button>
            </label>
          )}

          <label className="mac-login-password">
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required={passwordRequired}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (error) setError(null);
              }}
              placeholder={
                passwordRequired ? "输入密码" : "开发模式免密（直接回车进入）"
              }
              aria-label="密码"
            />
            {!secondFactorRequired && (
              <button type="submit" disabled={submitting} aria-label="进入桌面">
                {submitting ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <ArrowRightIcon />
                )}
              </button>
            )}
          </label>

          {error ? (
            <p className="mac-login-error" role="alert">
              {error}
            </p>
          ) : ownerNotice ? (
            <p className="mac-login-notice" role="status">
              {ownerNotice}
            </p>
          ) : null}
          <small>使用 ECHO 家庭账号登录</small>
        </form>
      )}

      <div className="mac-login-system-actions">
        <button
          type="button"
          title="睡眠"
          disabled={!systemCapabilities.suspend}
          onClick={() => onSystemAction("suspend")}
        >
          <span>
            <MoonIcon />
          </span>
          <small>睡眠</small>
        </button>
        <button
          type="button"
          title="重新启动"
          disabled={!systemCapabilities.restart}
          onClick={() => onSystemAction("restart")}
        >
          <span>
            <RotateCcwIcon />
          </span>
          <small>重新启动</small>
        </button>
        <button
          type="button"
          title="关机"
          disabled={!systemCapabilities.shutdown}
          onClick={() => onSystemAction("shutdown")}
        >
          <span>
            <PowerIcon />
          </span>
          <small>关机</small>
        </button>
      </div>

      <footer className="mac-login-footer">
        <span>
          <WifiIcon />
          ECHO Home
        </span>
        <span>
          {ownerSetup
            ? "设置码显示在设备控制台和服务日志中"
            : passwordRequired
              ? "密码由设备所有者设置"
              : "本地开发免密登录已开启"}
        </span>
      </footer>
    </main>
  );
}

export function ApplianceSessionGate({
  state,
  onRetry,
}: {
  state: "checking" | "starting" | "unavailable";
  onRetry?: () => void;
}) {
  const unavailable = state === "unavailable";
  const heading = unavailable
    ? "暂时无法连接系统服务"
    : state === "starting"
      ? "系统服务正在启动"
      : "正在确认设备会话";
  const detail = unavailable
    ? "无法安全确认当前设备会话。请检查服务状态后重试。"
    : state === "starting"
      ? "启动完成后将自动进入登录界面，请稍候。"
      : "正在连接 ECHO OS，请稍候。";

  return (
    <main
      data-echo-theme="graphite"
      className="macos-desktop-root mac-login-screen relative h-screen overflow-hidden bg-transparent text-white"
      aria-busy={!unavailable}
    >
      <div aria-hidden className="desktop-wallpaper absolute inset-0 z-0">
        <MacDesktopWallpaperArtwork />
        <span className="desktop-wallpaper-fold desktop-wallpaper-fold-a" />
        <span className="desktop-wallpaper-fold desktop-wallpaper-fold-b" />
        <span className="desktop-wallpaper-fold desktop-wallpaper-fold-c" />
      </div>
      <div className="mac-login-vignette" />
      <section
        className="mac-login-form"
        role={unavailable ? "alert" : "status"}
      >
        <div className="mac-login-avatar">
          {unavailable ? (
            <EchoMark tone="light" />
          ) : (
            <Loader2Icon className="animate-spin" aria-hidden />
          )}
        </div>
        <h1>{heading}</h1>
        <p>{detail}</p>
        {unavailable && onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-full border border-border bg-card/15 px-5 py-2 text-sm font-medium text-white transition hover:bg-card/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border"
          >
            重试连接
          </button>
        ) : null}
      </section>
      <footer className="mac-login-footer">
        <span>
          <WifiIcon />
          ECHO Home
        </span>
        <span>设备会话采用失败关闭保护</span>
      </footer>
    </main>
  );
}
