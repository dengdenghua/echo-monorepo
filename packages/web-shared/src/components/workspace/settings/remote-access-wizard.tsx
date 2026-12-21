import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  CloudIcon,
  CopyIcon,
  GlobeLockIcon,
  SparklesIcon,
  TerminalIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { untypedApi } from "@/core/api/request";
import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import { normalizeLocale, type Locale } from "@/core/i18n/locale";

export type TunnelProvider = "tailscale" | "cloudflare" | "custom";

export interface RemoteAccessStatusResponse {
  provider: "none" | TunnelProvider;
  remote_url: string;
  source: string;
  lan_http_url: string;
  ios_companion_url: string;
  ios_web_push_ready: boolean;
  updated_at?: string;
  tools?: {
    tailscale?: {
      installed: boolean;
      suggested_url?: string;
      serve_command: string;
      funnel_command: string;
    };
    cloudflared?: {
      installed: boolean;
      command: string;
    };
  };
}

const COPY: Record<
  Locale,
  {
    title: string;
    subtitle: string;
    readyBadge: string;
    lanOnlyBadge: string;
    tabTailscale: string;
    tabCloudflare: string;
    tabCustom: string;
    cliDetected: string;
    cliMissing: string;
    tailscaleDesc: string;
    cloudflareDesc: string;
    customDesc: string;
    applySuggested: string;
    copyCmd: string;
    copied: string;
    urlLabel: string;
    urlPlaceholder: string;
    saveBtn: string;
    clearBtn: string;
    invalidUrl: string;
    savedMsg: string;
  }
> = {
  "zh-CN": {
    title: "外网穿透与 HTTPS 一键向导（出门随时连接主机 & 解锁 iOS Web Push）",
    subtitle:
      "保存公网 HTTPS 入口后，Android 配对口令、LAN 发现与 iOS 伴侣二维码都会实时切换为远程+局域网双路由。",
    readyBadge: "HTTPS 外网已就绪",
    lanOnlyBadge: "仅局域网",
    tabTailscale: "Tailscale",
    tabCloudflare: "Cloudflare Tunnel",
    tabCustom: "自定义 HTTPS",
    cliDetected: "已检测到本机 CLI",
    cliMissing: "未在本机 PATH 检测到该 CLI（请先安装后执行下方命令）",
    tailscaleDesc: "零公网暴露推荐：先在桌面/NAS 运行以下 Serve（仅同 Tailnet 可访）或 Funnel 命令。",
    cloudflareDesc: "无需路由器端口映射：运行 Cloudflare Tunnel 获取临时或固定 HTTPS 域名。",
    customDesc: "已有 Caddy / Nginx / Frp 反向代理时，直接填入 https:// 对外访问地址即可。",
    applySuggested: "一键填入检测到的域名",
    copyCmd: "复制命令",
    copied: "已复制",
    urlLabel: "对外 HTTPS 地址",
    urlPlaceholder: "https://echo-home.tailnet.ts.net",
    saveBtn: "保存并同步二维码",
    clearBtn: "恢复仅局域网",
    invalidUrl: "请输入以 https:// 或 wss:// 开头的有效地址",
    savedMsg: "已同步更新配对口令与 iOS 伴侣二维码",
  },
  "en-US": {
    title: "Remote HTTPS Tunnel Wizard (Out-of-Home Access & iOS Web Push)",
    subtitle:
      "Once a public HTTPS origin is saved, Android pairing links, LAN discovery beacons, and the iOS companion QR refresh live.",
    readyBadge: "HTTPS Remote Ready",
    lanOnlyBadge: "LAN Only",
    tabTailscale: "Tailscale",
    tabCloudflare: "Cloudflare Tunnel",
    tabCustom: "Custom HTTPS",
    cliDetected: "CLI detected locally",
    cliMissing: "CLI not found in PATH yet",
    tailscaleDesc: "Private mesh recommended: run Serve (Tailnet-only HTTPS) or Funnel on this host.",
    cloudflareDesc: "Zero port-forwarding: launch a Cloudflare Tunnel to expose this host over HTTPS.",
    customDesc: "Already using Caddy, Nginx, or FRP? Paste your https:// origin below.",
    applySuggested: "Use Detected Domain",
    copyCmd: "Copy Command",
    copied: "Copied",
    urlLabel: "Public HTTPS Origin",
    urlPlaceholder: "https://echo-home.tailnet.ts.net",
    saveBtn: "Save & Sync QRs",
    clearBtn: "Reset to LAN Only",
    invalidUrl: "Enter a valid URL starting with https:// or wss://",
    savedMsg: "Updated pairing & iOS companion QR codes",
  },
  "ja-JP": {
    title: "リモート HTTPS トンネル設定（外出先アクセス・iOS Web Push 対応）",
    subtitle:
      "HTTPS URL を保存すると、Android 連携リンクや iOS コンパニオン QR コードへ即座に反映されます。",
    readyBadge: "HTTPS 準備完了",
    lanOnlyBadge: "LAN のみ",
    tabTailscale: "Tailscale",
    tabCloudflare: "Cloudflare Tunnel",
    tabCustom: "カスタム HTTPS",
    cliDetected: "CLI を検出済み",
    cliMissing: "CLI が未検出です",
    tailscaleDesc: "Tailscale Serve / Funnel を起動し、生成された https:// URL を入力してください。",
    cloudflareDesc: "ルーター設定不要で Cloudflare Tunnel から HTTPS URL を発行します。",
    customDesc: "Caddy / Nginx などの既存 HTTPS リバースプロキシ URL を入力できます。",
    applySuggested: "検出済みドメインを入力",
    copyCmd: "コマンドをコピー",
    copied: "コピー済み",
    urlLabel: "公開 HTTPS URL",
    urlPlaceholder: "https://echo-home.tailnet.ts.net",
    saveBtn: "保存して QR 同期",
    clearBtn: "LAN のみに戻す",
    invalidUrl: "https:// または wss:// で始まる有効な URL を入力してください",
    savedMsg: "QR コードと連携リンクを更新しました",
  },
  "ko-KR": {
    title: "원격 HTTPS 터널 마법사 (외출 시 접속 및 iOS Web Push 지원)",
    subtitle:
      "공용 HTTPS 주소를 저장하면 Android 페어링 코드와 iOS 컴패니언 QR이 즉시 동기화됩니다.",
    readyBadge: "HTTPS 원격 준비됨",
    lanOnlyBadge: "LAN 전용",
    tabTailscale: "Tailscale",
    tabCloudflare: "Cloudflare Tunnel",
    tabCustom: "사용자 지정 HTTPS",
    cliDetected: "로컬 CLI 감지됨",
    cliMissing: "PATH에서 CLI를 찾을 수 없음",
    tailscaleDesc: "Tailscale Serve 또는 Funnel 명령으로 HTTPS 엔드포인트를 활성화하세요.",
    cloudflareDesc: "포트 포워딩 없이 Cloudflare Tunnel로 HTTPS 주소를 발급받으세요.",
    customDesc: "기존 Caddy/Nginx HTTPS 리버스 프록시 주소를 직접 입력할 수 있습니다.",
    applySuggested: "감지된 도메인 채우기",
    copyCmd: "명령 복사",
    copied: "복사됨",
    urlLabel: "공용 HTTPS 주소",
    urlPlaceholder: "https://echo-home.tailnet.ts.net",
    saveBtn: "저장 및 QR 동기화",
    clearBtn: "LAN 전용으로 재설정",
    invalidUrl: "https:// 또는 wss:// 로 시작하는 유효한 URL을 입력하세요",
    savedMsg: "QR 코드 및 연동 정보가 업데이트되었습니다",
  },
};

export function RemoteAccessWizard() {
  const { locale } = useI18n();
  const copy = COPY[normalizeLocale(locale)];
  const qc = useQueryClient();

  const statusQuery = useQuery({
    queryKey: ["settings-remote-access-status"],
    queryFn: async (): Promise<RemoteAccessStatusResponse | null> => {
      try {
        return await untypedApi.get<RemoteAccessStatusResponse>("/api/remote-access/status", {
          reason: "load remote access tunnel status",
        });
      } catch {
        return null;
      }
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const status = statusQuery.data;
  const [provider, setProvider] = useState<TunnelProvider>("tailscale");
  const [urlInput, setUrlInput] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!status) return;
    if (status.provider === "tailscale" || status.provider === "cloudflare" || status.provider === "custom") {
      setProvider(status.provider);
    }
    setUrlInput(status.remote_url || "");
  }, [status?.provider, status?.remote_url]);

  const mutation = useMutation({
    mutationFn: async (payload: { provider: string; remote_url: string }) =>
      untypedApi.post<RemoteAccessStatusResponse>("/api/remote-access/config", {
        body: payload,
        reason: "save remote access tunnel config",
      }),
    onSuccess: async () => {
      setFeedback({ kind: "ok", text: copy.savedMsg });
      await qc.invalidateQueries({ queryKey: ["settings-remote-access-status"] });
      await qc.invalidateQueries({ queryKey: ["settings-mobile-join-info"] });
    },
    onError: () => {
      setFeedback({ kind: "err", text: copy.invalidUrl });
    },
  });

  const handleCopyCommand = async (cmd: string) => {
    if (!cmd) return;
    await copyTextToClipboard(cmd);
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 1600);
  };

  const handleSave = () => {
    const trimmed = urlInput.trim();
    if (!/^https?:\/\//i.test(trimmed) && !/^wss:\/\//i.test(trimmed)) {
      setFeedback({ kind: "err", text: copy.invalidUrl });
      return;
    }
    if (!trimmed.toLowerCase().startsWith("https://") && !trimmed.toLowerCase().startsWith("wss://")) {
      setFeedback({ kind: "err", text: copy.invalidUrl });
      return;
    }
    setFeedback(null);
    mutation.mutate({ provider, remote_url: trimmed });
  };

  const handleClear = () => {
    setFeedback(null);
    setUrlInput("");
    mutation.mutate({ provider: "none", remote_url: "" });
  };

  if (!status) return null;

  const tsTool = status.tools?.tailscale;
  const cfTool = status.tools?.cloudflared;
  const activeCliInstalled =
    provider === "tailscale" ? Boolean(tsTool?.installed) : provider === "cloudflare" ? Boolean(cfTool?.installed) : true;
  const activeCommand =
    provider === "tailscale"
      ? tsTool?.serve_command || "tailscale serve --bg http://127.0.0.1:8000"
      : provider === "cloudflare"
        ? cfTool?.command || "cloudflared tunnel --url http://127.0.0.1:8000"
        : "";

  return (
    <div
      data-testid="remote-access-wizard"
      className="space-y-3 rounded-xl border border-border bg-card/80 p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <GlobeLockIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">{copy.title}</h3>
            <p className="text-xs leading-5 text-muted-foreground">{copy.subtitle}</p>
          </div>
        </div>
        <Badge
          data-testid="remote-access-status-badge"
          variant={status.ios_web_push_ready ? "default" : "secondary"}
          className="gap-1 text-micro"
        >
          <CloudIcon className="size-3" aria-hidden="true" />
          {status.ios_web_push_ready ? copy.readyBadge : copy.lanOnlyBadge}
        </Badge>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist">
        {(
          [
            ["tailscale", copy.tabTailscale],
            ["cloudflare", copy.tabCloudflare],
            ["custom", copy.tabCustom],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={provider === id ? "default" : "outline"}
            onClick={() => setProvider(id)}
            data-testid={`remote-provider-tab-${id}`}
            className="h-7 text-micro"
          >
            {label}
          </Button>
        ))}
      </div>

      <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-micro">
          <span className="text-muted-foreground">
            {provider === "tailscale"
              ? copy.tailscaleDesc
              : provider === "cloudflare"
                ? copy.cloudflareDesc
                : copy.customDesc}
          </span>
          {provider !== "custom" ? (
            <Badge variant={activeCliInstalled ? "secondary" : "outline"} className="text-micro">
              <TerminalIcon className="mr-1 size-3" />
              {activeCliInstalled ? copy.cliDetected : copy.cliMissing}
            </Badge>
          ) : null}
        </div>

        {activeCommand ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background/80 px-2.5 py-1.5">
            <code className="truncate font-mono text-micro text-foreground">{activeCommand}</code>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void handleCopyCommand(activeCommand)}
              className="h-6 px-2 text-micro"
            >
              {copiedCmd ? <CheckIcon className="mr-1 size-3" /> : <CopyIcon className="mr-1 size-3" />}
              {copiedCmd ? copy.copied : copy.copyCmd}
            </Button>
          </div>
        ) : null}

        {provider === "tailscale" && tsTool?.suggested_url ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/5 px-2.5 py-1.5">
            <code className="truncate font-mono text-micro text-primary">{tsTool.suggested_url}</code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="remote-apply-suggested-btn"
              onClick={() => setUrlInput(tsTool.suggested_url || "")}
              className="h-6 text-micro"
            >
              <SparklesIcon className="mr-1 size-3" />
              {copy.applySuggested}
            </Button>
          </div>
        ) : null}

        <div className="space-y-1.5 pt-1">
          <label className="block text-micro font-medium text-foreground" htmlFor="remote-https-url">
            {copy.urlLabel}
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="remote-https-url"
              data-testid="remote-access-url-input"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={copy.urlPlaceholder}
              className="h-8 min-w-[220px] flex-1 font-mono text-xs"
            />
            <Button
              type="button"
              size="sm"
              data-testid="remote-access-save-btn"
              disabled={mutation.isPending}
              onClick={handleSave}
              className="h-8 text-micro"
            >
              {copy.saveBtn}
            </Button>
            {status.remote_url ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="remote-access-clear-btn"
                disabled={mutation.isPending}
                onClick={handleClear}
                className="h-8 text-micro"
              >
                {copy.clearBtn}
              </Button>
            ) : null}
          </div>
          {feedback ? (
            <p
              data-testid="remote-access-feedback"
              className={
                feedback.kind === "err" ? "text-micro text-destructive" : "text-micro text-emerald-600"
              }
            >
              {feedback.text}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
