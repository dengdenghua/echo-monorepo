import { useQuery } from "@tanstack/react-query";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  RadioIcon,
  SmartphoneIcon,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { untypedApi } from "@/core/api/request";
import { copyTextToClipboard } from "@/core/clipboard";
import { getBackendBaseURL } from "@/core/config";
import { useI18n } from "@/core/i18n/hooks";
import { normalizeLocale, type Locale } from "@/core/i18n/locale";

interface JoinInfoResponse {
  lan_ip?: string;
  ws_port?: number;
  ws_url?: string;
  http_port?: number;
  lan_http_url?: string;
  host_name?: string;
  role?: string;
  remote_url?: string;
  apk_download_url?: string;
  ios_companion_url?: string;
  lan_ios_companion_url?: string;
  token?: string;
  connect_string?: string;
}

interface MobileLatestResponse {
  available: boolean;
  versionCode?: number;
  versionName?: string;
  filename?: string;
  abi?: string;
  isSlim?: boolean;
  variant?: string;
  sizeBytes?: number;
  url?: string;
  lanUrl?: string;
  notes?: string;
  releaseDirHint?: string;
}

const COPY: Record<
  Locale,
  {
    title: string;
    subtitle: string;
    lanBadge: string;
    pairHeading: string;
    pairHint: string;
    copyInvite: string;
    copied: string;
    apkHeading: string;
    apkReadyHint: (version: string, abi: string) => string;
    apkEmptyHint: string;
    apkDownloadBtn: string;
    iosHeading: string;
    iosHint: string;
    iosOpenBtn: string;
    offlineHint: string;
  }
> = {
  "zh-CN": {
    title: "Echo Mobile 零服务器手机互联与免商店安装",
    subtitle:
      "局域网自动发现广播已就绪；Android 可扫码配对并直装托管 APK，iPhone 可用相机扫 iOS 伴侣二维码直接添加到主屏幕。",
    lanBadge: "局域网自动发现已开启",
    pairHeading: "1. Android 配对（LAN + 远程双路由）",
    pairHint: "在 Echo Mobile → 互联配对 中扫码，或一键复制连接口令粘贴。",
    copyInvite: "复制配对口令",
    copied: "已复制",
    apkHeading: "2. Android 局域网直装 APK",
    apkReadyHint: (v, abi) => `已就绪 v${v} (${abi}) · 手机扫码或点击直接下载安装包`,
    apkEmptyHint:
      "当前主机尚未放置 APK：将 EchoMobile_*.apk 放入主机 data/mobile-releases/ 目录即可扫码免商店分发。",
    apkDownloadBtn: "直接下载 APK",
    iosHeading: "3. iOS 伴侣端（iPhone 免商店 PWA）",
    iosHint: "iPhone 相机扫码打开后点 Safari「分享 → 添加到主屏幕」，获完整语音/审批/推送体验。",
    iosOpenBtn: "预览 iOS 伴侣页",
    offlineHint: "当前网关未连接，启动 Echo 服务后即可显示本机配对二维码与直装入口。",
  },
  "en-US": {
    title: "Echo Mobile Zero-Server Pairing, APK & iOS Companion",
    subtitle:
      "LAN auto-discovery is active. Android phones can pair or sideload APKs directly; iPhones can scan the iOS Companion QR and add to Home Screen without App Store.",
    lanBadge: "LAN Auto-Discovery Active",
    pairHeading: "1. Android Pair (Dual-Route)",
    pairHint: "Scan inside Echo Mobile → Host Pairing or copy the echo://join link.",
    copyInvite: "Copy Invite",
    copied: "Copied",
    apkHeading: "2. Host-Served Android APK",
    apkReadyHint: (v, abi) => `Ready v${v} (${abi}) · Scan QR or click to download on LAN`,
    apkEmptyHint:
      "No APK staged yet: place EchoMobile_*.apk under data/mobile-releases/ to enable store-free LAN QR installs.",
    apkDownloadBtn: "Download APK",
    iosHeading: "3. iOS Companion (Store-Free PWA)",
    iosHint: "Scan with iPhone Camera, then tap Safari Share → Add to Home Screen.",
    iosOpenBtn: "Open iOS Companion",
    offlineHint: "Host gateway offline. Start Echo runtime to display live QR pairing codes.",
  },
  "ja-JP": {
    title: "Echo Mobile ゼロサーバー連携 & iOS / APK 配布",
    subtitle:
      "LAN 自動検出が有効です。Android は QR 連携と APK 直配信、iPhone は Safari のホーム画面追加で App Store 不要の iOS コンパニオンを利用できます。",
    lanBadge: "LAN 自動検出 有効",
    pairHeading: "1. Android スキャン連携",
    pairHint: "Echo Mobile のホスト連携画面から QR を読み取るか招待リンクをコピーします。",
    copyInvite: "招待リンクをコピー",
    copied: "コピー済み",
    apkHeading: "2. ホスト配信 Android APK",
    apkReadyHint: (v, abi) => `v${v} (${abi}) 配信可能 · QR またはボタンで直接取得`,
    apkEmptyHint:
      "APK 未配置：data/mobile-releases/ に EchoMobile_*.apk を置くと LAN QR 配布が有効になります。",
    apkDownloadBtn: "APK をダウンロード",
    iosHeading: "3. iOS コンパニオン（App Store 不要）",
    iosHint: "iPhone カメラで読み取り後、Safari「共有 → ホーム画面に追加」で即利用できます。",
    iosOpenBtn: "iOS コンパニオンを開く",
    offlineHint: "ゲートウェイ未接続のため、起動後に QR コードが表示されます。",
  },
  "ko-KR": {
    title: "Echo Mobile 무서버 기기 연동 & iOS / APK 배포",
    subtitle:
      "LAN 자동 검색이 활성화되었습니다. Android는 QR 페어링과 APK 직접 설치를, iPhone은 Safari 홈 화면 추가로 스토어 없는 iOS 컴패니언을 지원합니다.",
    lanBadge: "LAN 자동 검색 활성",
    pairHeading: "1. Android QR 페어링",
    pairHint: "Echo Mobile 호스트 페어링 화면에서 스캔하거나 초대 링크를 복사하세요.",
    copyInvite: "초대 링크 복사",
    copied: "복사됨",
    apkHeading: "2. 호스트 직접 배포 APK",
    apkReadyHint: (v, abi) => `v${v} (${abi}) 준비됨 · QR 스캔 또는 클릭하여 다운로드`,
    apkEmptyHint:
      "스테이징된 APK 없음: data/mobile-releases/ 에 EchoMobile_*.apk 를 넣으면 바로 배포됩니다.",
    apkDownloadBtn: "APK 다운로드",
    iosHeading: "3. iOS 컴패니언 (App Store 불필요)",
    iosHint: "iPhone 카메라로 스캔 후 Safari 공유 → 홈 화면에 추가를 탭하세요.",
    iosOpenBtn: "iOS 컴패니언 열기",
    offlineHint: "호스트 게이트웨이가 오프라인 상태입니다.",
  },
};

export function MobileCompanionCard() {
  const { locale } = useI18n();
  const copy = COPY[normalizeLocale(locale)];
  const [copied, setCopied] = useState(false);

  const joinQuery = useQuery({
    queryKey: ["settings-mobile-join-info"],
    queryFn: async (): Promise<JoinInfoResponse | null> => {
      try {
        return await untypedApi.get<JoinInfoResponse>("/api/tentacle/join-info", {
          reason: "load mobile pairing qr info",
        });
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const apkQuery = useQuery({
    queryKey: ["settings-mobile-latest-apk"],
    queryFn: async (): Promise<MobileLatestResponse | null> => {
      try {
        return await untypedApi.get<MobileLatestResponse>("/api/mobile/latest", {
          reason: "check host-served mobile apk",
        });
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const joinInfo = joinQuery.data;
  const apkInfo = apkQuery.data;

  const handleCopy = async () => {
    if (!joinInfo?.connect_string) return;
    await copyTextToClipboard(joinInfo.connect_string);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const downloadHref = apkInfo?.available
    ? apkInfo.lanUrl || `${getBackendBaseURL()}${apkInfo.url || "/api/mobile/download"}`
    : "";
  const iosHref =
    joinInfo?.ios_companion_url ||
    joinInfo?.lan_ios_companion_url ||
    (joinInfo?.lan_http_url ? `${joinInfo.lan_http_url}/#/assistant-mobile` : "");

  return (
    <div
      data-testid="mobile-companion-card"
      className="space-y-3 rounded-xl border border-border bg-card/80 p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <SmartphoneIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">{copy.title}</h3>
            <p className="text-xs leading-5 text-muted-foreground">{copy.subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {joinInfo?.role ? (
            <Badge variant="outline" className="text-micro uppercase">
              {joinInfo.role}
            </Badge>
          ) : null}
          <Badge variant="secondary" className="gap-1 text-micro">
            <RadioIcon className="size-3 text-emerald-500" aria-hidden="true" />
            {copy.lanBadge}
          </Badge>
        </div>
      </div>

      {!joinInfo && !apkInfo ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          {copy.offlineHint}
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {joinInfo?.connect_string ? (
            <div className="flex items-start gap-3 rounded-lg border border-border/70 bg-muted/20 p-3">
              <div className="shrink-0 rounded-lg bg-white p-1.5">
                <QRCodeSVG value={joinInfo.connect_string} size={88} />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-xs font-medium text-foreground">{copy.pairHeading}</div>
                <p className="text-micro leading-4 text-muted-foreground">{copy.pairHint}</p>
                {joinInfo.host_name ? (
                  <div className="truncate font-mono text-micro text-foreground/80">
                    {joinInfo.host_name} · {joinInfo.lan_ip}
                  </div>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="mobile-companion-copy-btn"
                  onClick={() => void handleCopy()}
                  className="h-7 text-micro"
                >
                  {copied ? (
                    <CheckIcon className="mr-1 size-3" />
                  ) : (
                    <CopyIcon className="mr-1 size-3" />
                  )}
                  {copied ? copy.copied : copy.copyInvite}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex items-start gap-3 rounded-lg border border-border/70 bg-muted/20 p-3">
            {apkInfo?.available && downloadHref ? (
              <>
                <div className="shrink-0 rounded-lg bg-white p-1.5">
                  <QRCodeSVG value={downloadHref} size={88} />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-foreground">{copy.apkHeading}</span>
                    {apkInfo.isSlim && apkInfo.sizeBytes ? (
                      <Badge data-testid="mobile-apk-slim-badge" variant="secondary" className="text-micro">
                        Slim · {(apkInfo.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-micro leading-4 text-muted-foreground">
                    {copy.apkReadyHint(apkInfo.versionName || "1.2.0", apkInfo.abi || "universal")}
                  </p>
                  <Button asChild size="sm" variant="outline" className="h-7 text-micro">
                    <a href={downloadHref} download={apkInfo.filename || "EchoMobile.apk"}>
                      <DownloadIcon className="mr-1 size-3" />
                      {copy.apkDownloadBtn}
                    </a>
                  </Button>
                </div>
              </>
            ) : (
              <div className="space-y-1">
                <div className="text-xs font-medium text-foreground">{copy.apkHeading}</div>
                <p
                  data-testid="mobile-apk-empty-hint"
                  className="text-micro leading-5 text-muted-foreground"
                >
                  {copy.apkEmptyHint}
                </p>
              </div>
            )}
          </div>

          {iosHref ? (
            <div
              data-testid="mobile-ios-companion-qr"
              className="md:col-span-2 flex items-start gap-3 rounded-lg border border-primary/25 bg-primary/5 p-3"
            >
              <div className="shrink-0 rounded-lg bg-white p-1.5">
                <QRCodeSVG value={iosHref} size={80} />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium text-foreground">{copy.iosHeading}</span>
                  {iosHref.startsWith("https://") ? (
                    <Badge data-testid="mobile-ios-https-badge" variant="default" className="text-micro">
                      HTTPS
                    </Badge>
                  ) : null}
                </div>
                <p className="text-micro leading-4 text-muted-foreground">{copy.iosHint}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="max-w-full truncate rounded bg-background/80 px-2 py-0.5 font-mono text-micro text-foreground/80">
                    {iosHref}
                  </code>
                  <Button asChild size="sm" variant="outline" className="h-7 text-micro">
                    <a href={iosHref} target="_blank" rel="noreferrer">
                      <ExternalLinkIcon className="mr-1 size-3" />
                      {copy.iosOpenBtn}
                    </a>
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
