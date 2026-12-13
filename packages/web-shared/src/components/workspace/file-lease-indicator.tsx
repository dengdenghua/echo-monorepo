/** Displays an active lock and offers a request to the holder without taking the lock. */

import { useEffect, useState } from "react";
import { LockIcon } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/core/i18n/hooks";
import { leaseExpiry, requestTakeover } from "@/core/workspace/files";
import type { FileLease } from "@/core/workspace/types";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { currentActorId } from "@/core/auth/api";
import { useAuth } from "@/providers/AuthProvider";
import { cn } from "@/lib/utils";

interface FileLeaseIndicatorProps {
  workspaceId: string | null;
  lease: FileLease | null;
  /** Optional file path used when triggering a takeover. */
  filePath?: string;
  className?: string;
  /** Compact rendering for tight tree rows. */
  compact?: boolean;
}

const TICK_MS = 5000;

function avatarLetter(id: string): string {
  return (id[0] || "?").toUpperCase();
}

function remainingSeconds(expiresAt: string | number): number {
  const target = leaseExpiry(expiresAt);
  if (!Number.isFinite(target)) return 0;
  return (target - Date.now()) / 1000;
}

export function FileLeaseIndicator({
  workspaceId,
  lease,
  filePath,
  className,
  compact = true,
}: FileLeaseIndicatorProps) {
  const { t } = useI18n();
  const tr = t.remoteWorkspace.lease;
  // Re-render every TICK_MS so the countdown stays fresh. The lease
  // object itself is immutable; we just want the relative time to
  // tick down without re-fetching the list.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!lease) return;
    const id = window.setInterval(() => setTick((n) => n + 1), TICK_MS);
    return () => window.clearInterval(id);
  }, [lease]);

  const actor = currentActorId(useAuth().user);
  const [requesting, setRequesting] = useState(false);

  if (!lease) return null;

  const remaining = remainingSeconds(lease.expires_at);
  const isSelf = lease.holder_id === actor;
  const holderLabel = tr.lockedBy(lease.holder_id);

  if (remaining <= 0) return null;

  const handleRequestTakeover = async () => {
    if (!workspaceId || !filePath || requesting) return;
    setRequesting(true);
    try {
      await requestTakeover(workspaceId, lease.lease_id);
      toast.success(tr.takeoverSent);
    } catch (error) {
      toast.error(
        tr.takeoverFailed(
          error instanceof Error ? error.message : String(error),
        ),
      );
    } finally {
      setRequesting(false);
    }
  };

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <span
        role="status"
        aria-label={holderLabel}
        title={holderLabel}
        className={cn(
          "inline-flex items-center gap-1 rounded-full border border-border-default bg-muted/40 px-1.5 py-0.5 text-xs text-muted-foreground",
          compact && "h-4",
          className,
        )}
      >
        <LockIcon className="size-3 text-warning" />
        {!compact && (
          <>
            <Avatar className="size-4 rounded-full">
              <AvatarFallback className="rounded-full bg-muted text-micro font-semibold text-muted-foreground">
                {avatarLetter(
                  lease.holder_id.split(":").pop() || lease.holder_id,
                )}
              </AvatarFallback>
            </Avatar>
            <span className="max-w-28 truncate">{lease.holder_id}</span>
          </>
        )}
        <span className="tabular-nums">{tr.remaining(remaining)}</span>
      </span>
      {!isSelf && workspaceId && filePath && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          disabled={
            requesting || lease.takeover_requested_by === actor
          }
          onClick={() => void handleRequestTakeover()}
        >
          {lease.takeover_requested_by === actor
            ? tr.takeoverSent
            : tr.requestTakeover}
        </Button>
      )}
    </span>
  );
}

/** Convenience wrapper that gates rendering on whether a lease exists. */
export function FileLeaseBadge({
  workspaceId: _workspaceId,
  lease,
  filePath: _filePath,
  className,
}: Omit<FileLeaseIndicatorProps, "compact">) {
  const { t } = useI18n();
  if (!lease) return null;
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1 px-1 py-0 text-xs font-medium text-muted-foreground",
        className,
      )}
      aria-label={t.remoteWorkspace.lease.locked}
    >
      <LockIcon className="size-2.5 text-warning" />
      <span className="max-w-[60px] truncate">{lease.holder_id}</span>
    </Badge>
  );
}
