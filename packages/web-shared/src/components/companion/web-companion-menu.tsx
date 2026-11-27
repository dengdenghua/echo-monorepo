/** Context menu for the floating 回芽 desktop companion. */
import type { CompanionCopy } from "@/core/i18n/locales/companion";

import type { CompanionProjection } from "./companion-store";

export interface CompanionTargetSpec {
  threadId?: string;
  agentId?: string;
  engine?: string;
  route?: string;
}

export function WebCompanionMenu({
  petName,
  copy,
  projection,
  onOpenTarget,
  onResetPosition,
  onHide,
}: {
  petName: string;
  copy: CompanionCopy;
  projection: CompanionProjection;
  onOpenTarget: (target: CompanionTargetSpec) => void;
  onResetPosition: () => void;
  onHide: () => void;
}) {
  return (
    <div
      role="menu"
      data-testid="web-companion-menu"
      className="absolute bottom-[114px] right-0 z-[95] w-52 rounded-xl border border-border bg-popover/95 p-1.5 text-xs text-popover-foreground shadow-xl backdrop-blur-lg"
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => onOpenTarget({ threadId: projection.threadId })}
        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-primary/10"
      >
        <span>{copy.chatWith(petName)}</span>
      </button>

      {projection.continuityApprovalCount > 0 ? (
        <button
          type="button"
          role="menuitem"
          onClick={() =>
            onOpenTarget({
              route: projection.continuityRoute || "/workspace/devices",
            })
          }
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
        >
          <span>{copy.handleContinuity(projection.continuityApprovalCount)}</span>
        </button>
      ) : null}

      {projection.roles.length > 0 ? (
        <div className="my-1 border-t border-border-subtle pt-1">
          <div className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
            {copy.switchRole}
          </div>
          {projection.roles.slice(0, 6).map((role) => (
            <button
              key={role.id}
              type="button"
              role="menuitem"
              onClick={() =>
                onOpenTarget({
                  agentId: role.id,
                  engine: role.defaultEngine || projection.defaultEngine,
                })
              }
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1 text-left hover:bg-primary/10"
            >
              <span className="truncate">{role.name}</span>
            </button>
          ))}
        </div>
      ) : null}

      {projection.engines.length > 0 ? (
        <div className="my-1 border-t border-border-subtle pt-1">
          <div className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
            {copy.executionEngine}
          </div>
          {projection.engines.map((engine) => (
            <button
              key={engine.id}
              type="button"
              role="menuitemradio"
              aria-checked={projection.defaultEngine === engine.id}
              disabled={!engine.available}
              onClick={() => onOpenTarget({ engine: engine.id })}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1 text-left hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="truncate">
                {engine.label}
                {!engine.available ? copy.unavailableSuffix : ""}
              </span>
              {projection.defaultEngine === engine.id ? (
                <span className="text-primary">✓</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      <div className="mt-1 space-y-0.5 border-t border-border-subtle pt-1">
        <button
          type="button"
          role="menuitem"
          onClick={onResetPosition}
          className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left hover:bg-muted/70"
        >
          <span>{copy.resetPosition}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={onHide}
          className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
        >
          <span>{copy.hideCompanion}</span>
        </button>
      </div>
    </div>
  );
}
