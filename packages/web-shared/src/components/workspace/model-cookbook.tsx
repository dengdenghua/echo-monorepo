/**
 * Local-model cookbook card: recommends models that fit THIS machine and pulls
 * them in one click via ollama.
 *
 * Self-contained zh/en labels (decoupled from the concurrently-edited locale
 * bundle). Reads the public /api/cookbook/snapshot and posts to the auth-gated
 * pull endpoint. Degrades clearly when ollama isn't running.
 */
import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import {
  workspaceControlsCopy,
  type WorkspaceControlsCopy,
} from "@/core/i18n/locales/workspace-controls";
import { cn } from "@/lib/utils";

import {
  type CookbookRec,
  useCookbook,
  useCookbookPull,
} from "@/core/cookbook/use-cookbook";

function hardwareLine(
  hw: NonNullable<ReturnType<typeof useCookbook>["snapshot"]>["hardware"],
): string {
  if (!hw) return "";
  const parts: string[] = [];
  if (hw.gpu_name) parts.push(hw.gpu_name);
  parts.push(hw.backend.toUpperCase());
  if (hw.vram_gb > 0)
    parts.push(`${hw.unified_memory ? "≈" : ""}${hw.vram_gb} GB`);
  else
    parts.push(
      hw.backend.toLowerCase() === "cpu" ? "未检测到独立显存" : "显存未读取",
    );
  if (hw.bandwidth_gbps) parts.push(`${hw.bandwidth_gbps} GB/s`);
  return parts.join(" · ");
}

function verdictTone(verdict: string): string {
  return verdict === "fits"
    ? "bg-success/15 text-success"
    : "bg-warning/15 text-warning";
}

function RecRow({
  rec,
  t,
  pulls,
  pendingTag,
  onPull,
  disabled,
}: {
  rec: CookbookRec;
  t: WorkspaceControlsCopy["cookbook"];
  pulls: Record<string, string>;
  pendingTag: string | null;
  onPull: (tag: string) => void;
  disabled: boolean;
}) {
  const pullState = pulls[rec.tag];
  const isPulling = pullState === "pulling" || pendingTag === rec.tag;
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
      </div>
      {rec.installed ? (
        <span className="shrink-0 text-xs font-medium text-success">
          {t.installed}
        </span>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-7 shrink-0 text-xs"
          disabled={disabled || isPulling}
          onClick={() => onPull(rec.tag)}
        >
          {isPulling ? t.pulling : t.install}
        </Button>
      )}
    </div>
  );
}

export function ModelCookbook() {
  const { locale } = useI18n();
  const t = workspaceControlsCopy(locale).cookbook;
  const { snapshot, isLoading } = useCookbook();
  const { pull, pendingTag } = useCookbookPull();

  const recs = snapshot?.recommendations ?? [];
  const ollamaDown = snapshot ? !snapshot.ollama_available : false;

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-border-default bg-card/50 p-3 sm:p-5">
      <div className="flex min-w-0 flex-col items-start justify-between gap-2 sm:flex-row sm:gap-4">
        <div className="min-w-0">
          <h4 className="text-sm font-medium">{t.title}</h4>
          <p className="mt-0.5 text-xs text-muted-foreground">{t.subtitle}</p>
        </div>
        {snapshot?.hardware && (
          <span className="max-w-full truncate text-left text-xs text-muted-foreground sm:max-w-[45%] sm:shrink-0 sm:text-right">
            {hardwareLine(snapshot.hardware)}
          </span>
        )}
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
          <div className="mt-3 divide-y divide-border/40 rounded-lg border border-border-subtle">
            {recs.map((rec) => (
              <RecRow
                key={rec.tag}
                rec={rec}
                t={t}
                pulls={snapshot?.pulls ?? {}}
                pendingTag={pendingTag}
                onPull={pull}
                disabled={ollamaDown}
              />
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {snapshot?.source === "huggingface" ? t.sourceLive : t.sourceStatic}{" "}
            · {t.note}
          </p>
        </>
      )}
    </div>
  );
}
