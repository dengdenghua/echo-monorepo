/**
 * Local-model cookbook card: recommends models that fit THIS machine and guides
 * download -> local verification -> default activation.
 */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import {
  workspaceControlsCopy,
  type WorkspaceControlsCopy,
} from "@/core/i18n/locales/workspace-controls";
import { cn } from "@/lib/utils";

import {
  type CookbookRec,
  type CookbookVerification,
  useCookbook,
  useCookbookPull,
} from "@/core/cookbook/use-cookbook";
import { LocalAiDeployment } from "./local-ai-deployment";

const CONTEXT_OPTIONS = [4096, 8192, 16384, 32768] as const;

function hardwareLine(
  hw: NonNullable<ReturnType<typeof useCookbook>["snapshot"]>["hardware"],
  isZh: boolean,
): string {
  if (!hw) return "";
  const parts: string[] = [];
  if (hw.gpu_name) parts.push(hw.gpu_name);
  parts.push(hw.backend.toUpperCase());
  if (hw.vram_gb > 0)
    parts.push(`${hw.unified_memory ? "≈" : ""}${hw.vram_gb} GB`);
  else
    parts.push(
      hw.backend.toLowerCase() === "cpu"
        ? isZh
          ? "未检测到独立显存"
          : "No dedicated VRAM"
        : isZh
          ? "显存未读取"
          : "VRAM unknown",
    );
  if (hw.bandwidth_gbps) parts.push(`${hw.bandwidth_gbps} GB/s`);
  return parts.join(" · ");
}

function verdictTone(verdict: string): string {
  return verdict === "fits"
    ? "bg-success/15 text-success"
    : "bg-warning/15 text-warning";
}

function verificationSummary(
  verification: CookbookVerification,
  isZh: boolean,
): string {
  const parts: string[] = [];
  if (verification.supports_tool_use === false) {
    parts.push(isZh ? "工具未通过" : "Tools failed");
  } else if (verification.supports_tool_use === true) {
    parts.push(isZh ? "工具通过" : "Tools passed");
  }
  if (verification.supports_vision === false) {
    parts.push(isZh ? "视觉未通过" : "Vision failed");
  } else if (verification.supports_vision === true) {
    parts.push(isZh ? "视觉通过" : "Vision passed");
  }
  if (typeof verification.latency_ms === "number") {
    parts.push(`${verification.latency_ms} ms`);
  }
  return parts.join(" · ");
}

function RecRow({
  rec,
  t,
  isZh,
  pulls,
  verification,
  pendingTag,
  activatedTag,
  onPull,
  onVerify,
  onActivate,
  disabled,
}: {
  rec: CookbookRec;
  t: WorkspaceControlsCopy["cookbook"];
  isZh: boolean;
  pulls: Record<string, string>;
  verification: CookbookVerification | undefined;
  pendingTag: string | null;
  activatedTag: string | null;
  onPull: (tag: string) => void;
  onVerify: (tag: string) => void;
  onActivate: (tag: string) => void;
  disabled: boolean;
}) {
  const pullState = pulls[rec.tag];
  const isVerifying = pullState === "verifying";
  const isPulling = pullState === "pulling" || pendingTag === rec.tag;
  const pullError = pullState?.startsWith("error:")
    ? pullState.slice("error:".length).trim()
    : null;
  const isActivated = activatedTag === rec.tag;

  return (
    <div className="flex min-w-0 max-w-full items-center justify-between gap-3 overflow-hidden px-3 py-2.5 sm:px-4">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{rec.label}</span>
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-xs font-medium",
              verdictTone(rec.verdict),
            )}
          >
            {t.verdict[rec.verdict] ?? rec.verdict}
          </span>
        </div>
        <div
          className="mt-0.5 max-w-full truncate text-xs text-muted-foreground"
          title={`${rec.tag} · ${t.estMem}${rec.est_mem_gb} GB${rec.est_tokens_per_s ? ` · ~${rec.est_tokens_per_s} ${t.speedUnit}` : ""}`}
        >
          <code className="inline-block max-w-full truncate align-bottom">
            {rec.tag}
          </code>{" "}
          · {t.estMem}
          {rec.est_mem_gb} GB
          {rec.est_tokens_per_s
            ? ` · ~${rec.est_tokens_per_s} ${t.speedUnit}`
            : ""}
        </div>
        {verification && (
          <div className="mt-0.5 text-xs text-muted-foreground">
            {verificationSummary(verification, isZh)}
          </div>
        )}
        {pullError && (
          <p role="alert" className="mt-0.5 text-xs text-destructive">
            {pullError}
          </p>
        )}
      </div>
      {isVerifying ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 shrink-0 text-xs"
          disabled
        >
          {isZh ? "验证中…" : "Verifying…"}
        </Button>
      ) : isPulling ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 shrink-0 text-xs"
          disabled
        >
          {t.pulling}
        </Button>
      ) : verification ? (
        <Button
          size="sm"
          variant={isActivated ? "secondary" : "outline"}
          className="h-7 shrink-0 text-xs"
          disabled={disabled}
          onClick={() => onActivate(rec.tag)}
        >
          {isActivated
            ? isZh
              ? "已设为默认"
              : "Default"
            : isZh
              ? "设为默认"
              : "Set as default"}
        </Button>
      ) : rec.installed ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 shrink-0 text-xs"
          disabled={disabled}
          onClick={() => onVerify(rec.tag)}
        >
          {isZh ? "本机验证" : "Verify locally"}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-7 shrink-0 text-xs"
          disabled={disabled}
          onClick={() => onPull(rec.tag)}
        >
          {isZh ? "下载并验证" : "Download & verify"}
        </Button>
      )}
    </div>
  );
}

export function ModelCookbook() {
  const { locale } = useI18n();
  const isZh = locale.startsWith("zh");
  const t = workspaceControlsCopy(locale).cookbook;
  const [contextTokens, setContextTokens] = useState<number>(8192);
  const { snapshot, isLoading } = useCookbook(contextTokens);
  const { pull, verify, activate, pendingTag, error, activatedTag } =
    useCookbookPull();

  const recs = snapshot?.recommendations ?? [];
  const ollamaDown = snapshot ? !snapshot.ollama_available : false;

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-border-default bg-card/50 p-3 sm:p-5">
      <div className="flex min-w-0 flex-col items-start justify-between gap-2 sm:flex-row sm:gap-4">
        <div className="min-w-0">
          <h4 className="text-sm font-medium">{t.title}</h4>
          <p className="mt-0.5 text-xs text-muted-foreground">{t.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <select
            aria-label={isZh ? "估算上下文" : "Estimated context"}
            value={String(contextTokens)}
            onChange={(event) => setContextTokens(Number(event.target.value))}
            className="h-7 rounded-md border border-border-default bg-background px-2 text-xs text-foreground outline-none"
          >
            {CONTEXT_OPTIONS.map((tokens) => (
              <option key={tokens} value={String(tokens)}>
                {tokens}
              </option>
            ))}
          </select>
          {snapshot?.hardware && (
            <span className="max-w-full truncate text-left text-xs text-muted-foreground sm:shrink-0 sm:text-right">
              {hardwareLine(snapshot.hardware, isZh)}
            </span>
          )}
        </div>
      </div>

      {isLoading && !snapshot ? (
        <div className="mt-4 text-xs text-muted-foreground">{t.detecting}</div>
      ) : (
        <>
          {ollamaDown && (
            <div className="mt-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
              {t.noOllama}
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {error.message}
            </p>
          )}
          <div className="mt-3 divide-y divide-border/40 rounded-lg border border-border-subtle">
            {recs.map((rec) => (
              <RecRow
                key={rec.tag}
                rec={rec}
                t={t}
                isZh={isZh}
                pulls={snapshot?.pulls ?? {}}
                verification={snapshot?.verifications?.[rec.tag]}
                pendingTag={pendingTag}
                activatedTag={activatedTag}
                onPull={pull}
                onVerify={verify}
                onActivate={activate}
                disabled={ollamaDown}
              />
            ))}
          </div>
          <LocalAiDeployment tag={recs[0]?.tag} disabled={ollamaDown} />
          <p className="mt-2 text-xs text-muted-foreground">
            {snapshot?.source === "huggingface" ? t.sourceLive : t.sourceStatic}{" "}
            · {t.note}
          </p>
        </>
      )}
    </div>
  );
}
