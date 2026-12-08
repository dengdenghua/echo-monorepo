import type { CompanionPortalTargetOption, CompanionProjection } from "./companion-pet-model";

interface CompanionPetMenuProps {
  brand: string;
  embeddedFrame: boolean;
  availableTargets: CompanionPortalTargetOption[];
  projection: CompanionProjection;
  onOpenTarget: (target: { threadId?: string; agentId?: string; engine?: string; route?: string }) => void;
  onEnterPortalTarget: (targetId: string) => void;
  onExitEmbeddedPortal: () => void;
  onCollapse: () => void;
}

/** Context menu for the floating WebCompanionPet. */
export function CompanionPetMenu({
  brand,
  embeddedFrame,
  availableTargets,
  projection,
  onOpenTarget,
  onEnterPortalTarget,
  onExitEmbeddedPortal,
  onCollapse,
}: CompanionPetMenuProps) {
  return (
    <div
      role="menu"
      data-testid="web-companion-menu"
      className="absolute bottom-[114px] right-0 z-[95] w-48 rounded-xl border border-white/80 bg-white/95 p-1.5 text-xs text-[#273942] shadow-xl backdrop-blur-lg dark:border-white/15 dark:bg-slate-900/95 dark:text-slate-100"
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => onOpenTarget({ threadId: projection.threadId })}
        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-sky-500/10"
      >
        <span>和 {brand} 聊聊</span>
      </button>

      {!embeddedFrame && availableTargets.length > 0 ? (
        <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
          {availableTargets.map((target) => (
            <button
              key={target.targetId}
              type="button"
              role="menuitem"
              onClick={() => onEnterPortalTarget(target.targetId)}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300"
            >
              <span className="truncate">{`穿越进「${target.label}」`}</span>
              <span aria-hidden="true">✦</span>
            </button>
          ))}
        </div>
      ) : null}

      {embeddedFrame ? (
        <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
          <button
            type="button"
            role="menuitem"
            onClick={onExitEmbeddedPortal}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300"
          >
            <span>穿回外层界面</span>
            <span aria-hidden="true">↩</span>
          </button>
        </div>
      ) : null}

      {projection.continuityApprovalCount > 0 ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => onOpenTarget({ route: projection.continuityRoute || "/workspace/devices" })}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
        >
          <span>处理跨设备待确认 ({projection.continuityApprovalCount})</span>
        </button>
      ) : null}

      {projection.roles.length > 0 ? (
        <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
          <div className="px-2.5 py-0.5 text-[10px] font-semibold opacity-60">切换角色</div>
          {projection.roles.slice(0, 6).map((role) => (
            <button
              key={role.id}
              type="button"
              role="menuitem"
              onClick={() => onOpenTarget({ agentId: role.id, engine: role.defaultEngine || projection.defaultEngine })}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1 text-left hover:bg-sky-500/10"
            >
              <span className="truncate">{role.name}</span>
            </button>
          ))}
        </div>
      ) : null}

      {projection.engines.length > 0 ? (
        <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
          <div className="px-2.5 py-0.5 text-[10px] font-semibold opacity-60">执行引擎</div>
          {projection.engines.map((engine) => (
            <button
              key={engine.id}
              type="button"
              role="menuitemradio"
              aria-checked={projection.defaultEngine === engine.id}
              disabled={!engine.available}
              onClick={() => onOpenTarget({ engine: engine.id })}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1 text-left hover:bg-sky-500/10 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="truncate">
                {engine.label}
                {!engine.available ? " (未就绪)" : ""}
              </span>
              {projection.defaultEngine === engine.id ? <span className="text-sky-600">✓</span> : null}
            </button>
          ))}
        </div>
      ) : null}

      <div className="mt-1 border-t border-black/5 pt-1 dark:border-white/10">
        <button
          type="button"
          role="menuitem"
          onClick={onCollapse}
          className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
        >
          <span>收起玩伴</span>
        </button>
      </div>
    </div>
  );
}
