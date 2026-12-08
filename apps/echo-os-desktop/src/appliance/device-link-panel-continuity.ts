import { useState } from "react";
import { authHeader } from "@/appliance/auth";
import { pushCrossDeviceClipboard } from "@/appliance/super-device-clipboard";

export type EchoBrowserStatus = {
  available?: boolean;
  running?: boolean;
  pipeName?: string;
};

export type KvmState = {
  serverRunning?: boolean;
  serverPort?: number | null;
  tokenPreview?: string;
  serverToken?: string;
  localAddresses?: string[];
  pairingUri?: string;
  peer?: { host: string; port: number; name?: string } | null;
  receivedCount?: number;
};

export function detectDesktopRuntimeLabel(): string {
  if (typeof window === "undefined") return "Web";
  const echo = (
    window as unknown as {
      echo?: { isEchoShell?: boolean; isElectron?: boolean };
    }
  ).echo;
  if (echo?.isEchoShell) return "Echo Shell · Chromium 159";
  if (echo?.isElectron) return "Electron";
  return "Web";
}

export function useNativeContinuity() {
  const [remoteCopiedKey, setRemoteCopiedKey] = useState<string | null>(null);
  const [clipSyncStatus, setClipSyncStatus] = useState<string | null>(null);
  const [autoClipSync, setAutoClipSync] = useState(false);
  const [echoBrowserStatus, setEchoBrowserStatus] =
    useState<EchoBrowserStatus | null>(null);
  const [togglingBrowser, setTogglingBrowser] = useState(false);
  const [kvmState, setKvmState] = useState<KvmState | null>(null);
  const [showKvmPairing, setShowKvmPairing] = useState(false);
  const [kvmPeerInput, setKvmPeerInput] = useState("");
  const [kvmPeerHost, setKvmPeerHost] = useState("");
  const [kvmPeerPort, setKvmPeerPort] = useState("");
  const [kvmPeerToken, setKvmPeerToken] = useState("");
  const [kvmPeerName, setKvmPeerName] = useState("");
  const [kvmPingResult, setKvmPingResult] = useState<string | null>(null);
  const runtimeLabel = detectDesktopRuntimeLabel();

  const refreshNativeContinuity = async () => {
    const echo = (
      window as unknown as {
        echo?: {
          echoBrowser?: { getStatus?: () => Promise<EchoBrowserStatus> };
          clipboard?: { getAutoSyncState?: () => Promise<{ autoSync?: boolean }> };
          kvm?: {
            getState?: () => Promise<KvmState>;
          };
        };
      }
    ).echo;
    const [browserRes, clipRes, kvmRes] = await Promise.allSettled([
      echo?.echoBrowser?.getStatus?.() ?? Promise.resolve(null),
      echo?.clipboard?.getAutoSyncState?.() ?? Promise.resolve(null),
      echo?.kvm?.getState?.() ?? Promise.resolve(null),
    ]);
    if (browserRes.status === "fulfilled" && browserRes.value) {
      setEchoBrowserStatus(browserRes.value);
    }
    if (clipRes.status === "fulfilled" && clipRes.value) {
      setAutoClipSync(Boolean(clipRes.value.autoSync));
    }
    if (kvmRes.status === "fulfilled" && kvmRes.value) {
      setKvmState(kvmRes.value);
    }
  };

  const toggleLanKvm = async () => {
    const kvm = (
      window as unknown as {
        echo?: {
          kvm?: {
            startServer?: (opts?: Record<string, unknown>) => Promise<KvmState>;
            stopServer?: () => Promise<{
              serverRunning?: boolean;
              serverPort?: number | null;
            }>;
          };
        };
      }
    ).echo?.kvm;
    if (!kvm) return;
    const next = kvmState?.serverRunning
      ? await kvm.stopServer?.()
      : await kvm.startServer?.({});
    if (next) {
      setKvmState((prev) => ({ ...prev, ...next }));
      if (next.serverRunning) setShowKvmPairing(true);
      setClipSyncStatus(
        next.serverRunning
          ? `LAN KVM 接收端已启动 (:${next.serverPort ?? ""})`
          : "LAN KVM 接收端已停止",
      );
      window.setTimeout(() => setClipSyncStatus(null), 2400);
    }
  };

  const parsePairingUriInput = (raw: string) => {
    setKvmPeerInput(raw);
    const trimmed = raw.trim();
    if (!trimmed.startsWith("echo-kvm://")) return;
    try {
      const normalized = trimmed.replace(/^echo-kvm:\/\//, "http://");
      const url = new URL(normalized);
      if (url.hostname) setKvmPeerHost(url.hostname);
      if (url.port) setKvmPeerPort(url.port);
      const token = url.searchParams.get("token");
      if (token) setKvmPeerToken(token);
      const name = url.searchParams.get("name");
      if (name) setKvmPeerName(name);
    } catch {
      // Allow typing partial URI
    }
  };

  const handleConnectKvmPeer = async () => {
    const kvm = (
      window as unknown as {
        echo?: {
          kvm?: {
            connectPeer?: (opts: {
              host: string;
              port: number;
              token: string;
              name?: string;
            }) => Promise<KvmState & { ok?: boolean; error?: string }>;
          };
        };
      }
    ).echo?.kvm;
    if (!kvm?.connectPeer) return;
    const portNum = Number(kvmPeerPort);
    const res = await kvm.connectPeer({
      host: kvmPeerHost.trim(),
      port: portNum,
      token: kvmPeerToken.trim(),
      name: kvmPeerName.trim() || undefined,
    });
    if (res?.ok === false) {
      setKvmPingResult(`连接失败: ${res.error || "参数无效"}`);
      return;
    }
    if (res) {
      setKvmState((prev) => ({ ...prev, ...res }));
      setKvmPingResult(`已连接到对端 ${kvmPeerHost.trim()}:${portNum}`);
    }
  };

  const handleDisconnectKvmPeer = async () => {
    const kvm = (
      window as unknown as {
        echo?: {
          kvm?: {
            disconnect?: () => Promise<KvmState>;
          };
        };
      }
    ).echo?.kvm;
    if (!kvm?.disconnect) return;
    const res = await kvm.disconnect();
    if (res) {
      setKvmState((prev) => ({ ...prev, ...res }));
      setKvmPingResult("已断开对端控制");
    }
  };

  const handlePingKvmPeer = async () => {
    const kvm = (
      window as unknown as {
        echo?: {
          kvm?: {
            pingPeer?: (opts?: { host?: string; port?: number }) => Promise<{
              ok?: boolean;
              statusCode?: number;
              error?: string;
            }>;
          };
        };
      }
    ).echo?.kvm;
    if (!kvm?.pingPeer) return;
    const targetHost = kvmPeerHost.trim() || kvmState?.peer?.host;
    const targetPort = Number(kvmPeerPort || kvmState?.peer?.port);
    const res = await kvm.pingPeer(
      targetHost && targetPort ? { host: targetHost, port: targetPort } : {},
    );
    setKvmPingResult(
      res?.ok
        ? `局域网延迟探测正常 (HTTP ${res.statusCode ?? 200})`
        : `探测失败: ${res?.error || "不可达"}`,
    );
  };

  const toggleEchoBrowser = async () => {
    const echo = (
      window as unknown as {
        echo?: {
          echoBrowser?: {
            launch?: (opts?: { url?: string }) => Promise<EchoBrowserStatus>;
            stop?: () => Promise<{ running?: boolean; pipeName?: string }>;
          };
        };
      }
    ).echo;
    if (!echo?.echoBrowser || togglingBrowser) return;
    setTogglingBrowser(true);
    try {
      const next = echoBrowserStatus?.running
        ? await echo.echoBrowser.stop?.()
        : await echo.echoBrowser.launch?.({ url: "about:blank" });
      if (next) {
        setEchoBrowserStatus((prev) => ({ ...prev, ...next }));
      }
    } finally {
      setTogglingBrowser(false);
    }
  };

  const toggleAutoClipSync = async () => {
    const echo = (
      window as unknown as {
        echo?: {
          clipboard?: {
            setAutoSync?: (enabled: boolean) => Promise<{ autoSync?: boolean }>;
          };
        };
      }
    ).echo;
    if (!echo?.clipboard?.setAutoSync) return;
    const next = await echo.clipboard.setAutoSync(!autoClipSync);
    setAutoClipSync(Boolean(next?.autoSync));
    setClipSyncStatus(
      next?.autoSync ? "已开启跨端剪贴板自动同步" : "已暂停剪贴板自动同步",
    );
    window.setTimeout(() => setClipSyncStatus(null), 2000);
  };

  const pushUniversalClipboard = async () => {
    setClipSyncStatus("正在读取并推送…");
    try {
      const echoClip = (
        window as unknown as {
          echo?: { clipboard?: { readText?: () => Promise<string> } };
        }
      ).echo?.clipboard;
      const fromNative =
        typeof echoClip?.readText === "function"
          ? await echoClip.readText().catch(() => "")
          : "";
      const raw =
        fromNative ||
        (await navigator.clipboard?.readText?.().catch(() => "")) ||
        "";
      const text = String(raw || "").trim();
      if (!text) {
        setClipSyncStatus("本机剪贴板为空");
        window.setTimeout(() => setClipSyncStatus(null), 2000);
        return;
      }
      await pushCrossDeviceClipboard(text, "ECHO OS", "desktop");
      await fetch("/api/continuity/clipboard", {
        method: "POST",
        headers: { ...authHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ source_device: "desktop", text }),
      }).catch(() => {});
      setClipSyncStatus("已同步到跨端剪贴板");
    } catch {
      setClipSyncStatus("同步失败，请稍后重试");
    }
    window.setTimeout(() => setClipSyncStatus(null), 2200);
  };

  const copyRemoteValue = async (key: string, value: string) => {
    await navigator.clipboard?.writeText(value).catch(() => {});
    setRemoteCopiedKey(key);
    window.setTimeout(() => {
      setRemoteCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  return {
    runtimeLabel,
    remoteCopiedKey,
    clipSyncStatus,
    autoClipSync,
    echoBrowserStatus,
    togglingBrowser,
    kvmState,
    showKvmPairing,
    setShowKvmPairing,
    kvmPeerInput,
    kvmPeerHost,
    setKvmPeerHost,
    kvmPeerPort,
    setKvmPeerPort,
    kvmPeerToken,
    setKvmPeerToken,
    kvmPingResult,
    refreshNativeContinuity,
    toggleLanKvm,
    parsePairingUriInput,
    handleConnectKvmPeer,
    handleDisconnectKvmPeer,
    handlePingKvmPeer,
    toggleEchoBrowser,
    toggleAutoClipSync,
    pushUniversalClipboard,
    copyRemoteValue,
  };
}
