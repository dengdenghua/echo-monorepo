/**
 * 系统更新 hook。
 *
 * 同时兼容两种桌面更新通道：
 * 1. Echo OS 原生 Linux 会话的 A/B 原子更新（`window.echo.updates`）
 * 2. 独立 Electron 桌面安装包的自动更新（`window.echo.app.checkForUpdate` / `installUpdate`）
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type {
  SystemUpdateCapabilities,
  SystemUpdateStatus,
} from "@/types/electron";

export function useSystemUpdates(options: {
  /** 更新面板（关于/设置-通用）是否打开；打开时启用轮询。 */
  surfaceOpen: boolean;
}) {
  const [capabilities, setCapabilities] =
    useState<SystemUpdateCapabilities | null>(null);
  const [status, setStatus] = useState<SystemUpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloadedVersion, setDownloadedVersion] = useState<string | null>(
    null,
  );
  const downloadedVersionRef = useRef<string | null>(null);
  downloadedVersionRef.current = downloadedVersion;
  const standaloneCheckTimerRef = useRef<number | null>(null);

  const isStandaloneElectron =
    typeof window !== "undefined" &&
    window.echo?.isElectron === true &&
    typeof window.echo?.app?.checkForUpdate === "function";

  useEffect(() => {
    const echo = typeof window === "undefined" ? undefined : window.echo;
    if (!echo?.isElectron || typeof echo.on !== "function") return;
    const off = echo.on("app:update-downloaded", (payload: unknown) => {
      if (standaloneCheckTimerRef.current !== null) {
        window.clearTimeout(standaloneCheckTimerRef.current);
        standaloneCheckTimerRef.current = null;
      }
      const version =
        payload &&
        typeof payload === "object" &&
        typeof (payload as { version?: unknown }).version === "string"
          ? (payload as { version: string }).version
          : "新版本";
      setDownloadedVersion(version);
      setCapabilities({
        nativeShell: false,
        status: true,
        apply: true,
      });
      setStatus({
        schema: 1,
        state: "ready",
        version,
      });
    });
    return () => {
      off?.();
      if (standaloneCheckTimerRef.current !== null) {
        window.clearTimeout(standaloneCheckTimerRef.current);
        standaloneCheckTimerRef.current = null;
      }
    };
  }, []);

  const refresh = useCallback(async () => {
    const updates = window.echo?.updates;
    const appBridge = window.echo?.app;

    if (!updates) {
      if (isStandaloneElectron && appBridge?.checkForUpdate) {
        if (downloadedVersionRef.current) {
          setCapabilities({ nativeShell: false, status: true, apply: true });
          setStatus({
            schema: 1,
            state: "ready",
            version: downloadedVersionRef.current,
          });
          return;
        }
        setCapabilities({ nativeShell: false, status: true, apply: false });
        setStatus({ schema: 1, state: "checking" });
        appBridge.checkForUpdate();
        if (standaloneCheckTimerRef.current !== null) {
          window.clearTimeout(standaloneCheckTimerRef.current);
        }
        standaloneCheckTimerRef.current = window.setTimeout(() => {
          standaloneCheckTimerRef.current = null;
          setStatus((current) =>
            current?.state === "checking" && !downloadedVersionRef.current
              ? { schema: 1, state: "idle" }
              : current,
          );
        }, 4_000);
        return;
      }
      setCapabilities({
        nativeShell: false,
        status: false,
        apply: false,
        reason: "system updates require the native Linux session shell",
      });
      setStatus({
        schema: 1,
        state: "unavailable",
        error: "请在 ECHO OS 桌面客户端中查看应用或系统更新。",
      });
      return;
    }

    try {
      const [nextCapabilities, nextStatus] = await Promise.all([
        updates.getCapabilities(),
        updates.getStatus(),
      ]);
      if (
        !nextCapabilities.nativeShell &&
        isStandaloneElectron &&
        appBridge?.checkForUpdate
      ) {
        if (downloadedVersionRef.current) {
          setCapabilities({ nativeShell: false, status: true, apply: true });
          setStatus({
            schema: 1,
            state: "ready",
            version: downloadedVersionRef.current,
          });
          return;
        }
        setCapabilities({ nativeShell: false, status: true, apply: false });
        setStatus({ schema: 1, state: "idle" });
        return;
      }
      setCapabilities(nextCapabilities);
      setStatus(nextStatus);
    } catch (error) {
      setStatus({
        schema: 1,
        state: "unavailable",
        error: error instanceof Error ? error.message : "系统更新状态读取失败",
      });
    }
  }, [isStandaloneElectron]);

  const checkForUpdates = useCallback(async () => {
    const appBridge = window.echo?.app;
    if (
      capabilities &&
      !capabilities.nativeShell &&
      isStandaloneElectron &&
      appBridge?.checkForUpdate
    ) {
      if (downloadedVersionRef.current) {
        setStatus({
          schema: 1,
          state: "ready",
          version: downloadedVersionRef.current,
        });
        return;
      }
      setStatus({ schema: 1, state: "checking" });
      appBridge.checkForUpdate();
      toast.info("正在检查独立安装包更新，如有新版将弹窗提示下载");
      if (standaloneCheckTimerRef.current !== null) {
        window.clearTimeout(standaloneCheckTimerRef.current);
      }
      standaloneCheckTimerRef.current = window.setTimeout(() => {
        standaloneCheckTimerRef.current = null;
        setStatus((current) =>
          current?.state === "checking" && !downloadedVersionRef.current
            ? { schema: 1, state: "idle" }
            : current,
        );
      }, 4_000);
      return;
    }
    await refresh();
  }, [capabilities, isStandaloneElectron, refresh]);

  useEffect(() => {
    if (!options.surfaceOpen) return;
    void refresh();
    if (
      !busy &&
      status?.state !== "checking" &&
      status?.state !== "installing"
    ) {
      return;
    }
    if (
      capabilities &&
      !capabilities.nativeShell &&
      isStandaloneElectron
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void refresh();
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [
    options.surfaceOpen,
    refresh,
    busy,
    status?.state,
    capabilities,
    isStandaloneElectron,
  ]);

  const apply = useCallback(async () => {
    const appBridge = window.echo?.app;
    if (
      capabilities &&
      !capabilities.nativeShell &&
      isStandaloneElectron &&
      downloadedVersionRef.current &&
      appBridge?.installUpdate
    ) {
      setBusy(true);
      try {
        toast.info("正在准备停止本地后端并安装更新…");
        appBridge.installUpdate();
      } finally {
        setBusy(false);
      }
      return;
    }

    const updates = window.echo?.updates;
    if (!updates || busy) return;
    setBusy(true);
    try {
      const result = await updates.apply();
      if (!result.ok) {
        if (!result.cancelled) toast.error(result.error || "系统更新安装失败");
        return;
      }
      toast.success("系统更新已写入备用槽，重新启动后生效");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "系统更新安装失败");
    } finally {
      await refresh();
      setBusy(false);
    }
  }, [busy, capabilities, isStandaloneElectron, refresh]);

  return { capabilities, status, busy, refresh: checkForUpdates, apply };
}
