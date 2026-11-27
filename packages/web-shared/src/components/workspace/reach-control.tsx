import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { workspaceControlsCopy } from "@/core/i18n/locales/workspace-controls";
import {
  useClearReachCache,
  useReachStatus,
} from "@/core/reach/use-reach-status";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export function ReachControl() {
  const { locale } = useI18n();
  const t = workspaceControlsCopy(locale).reach;
  const { status, isLoading, isError, refetch } = useReachStatus();
  const { clear, isPending } = useClearReachCache();
  const healthy = Boolean(status && status.healthy === status.total);

  const clearCache = async () => {
    try {
      await clear();
      toast.success(t.cleared);
    } catch {
      toast.error(t.failed);
    }
  };

  return (
    <div className="rounded-lg border border-border-default bg-card/50 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "size-2 shrink-0 rounded-full",
                healthy
                  ? "bg-success"
                  : isLoading
                    ? "animate-pulse bg-warning"
                    : "bg-destructive",
              )}
            />
            <h4 className="text-sm font-medium">{t.title}</h4>
          </div>
          {isError ? (
            <button
              className="mt-1 text-xs text-destructive"
              onClick={refetch}
              type="button"
            >
              {t.failed}
            </button>
          ) : (
            <>
              <p className="mt-1 text-xs leading-snug text-muted-foreground">
                {t.desc}
              </p>
              {status ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {status.healthy}/{status.total} {t.healthy} ·{" "}
                  {status.collection_count} {t.collections}
                </p>
              ) : null}
            </>
          )}
        </div>
        <Button
          disabled={isLoading || isPending}
          onClick={() => void clearCache()}
          size="sm"
          variant="outline"
        >
          {t.clear}
        </Button>
      </div>
      {status ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {status.channels.map((channel) => (
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 text-xs",
                channel.available
                  ? "border-success/30 text-success"
                  : "border-destructive/30 text-destructive",
              )}
              key={channel.platform}
              title={channel.detail || channel.backend}
            >
              {channel.platform}
              {channel.requires_login ? " · login" : ""}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
