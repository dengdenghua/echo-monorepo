import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { BrainIcon, Settings2Icon } from "lucide-react";
import { useContext } from "react";

import { classifyMemoryFactTier } from "@/components/workspace/settings/memory-settings/memory-helpers";
import { eventBus } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import { loadMemory } from "@/core/memory/api";

export function MemoryAttributionStrip() {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) return null;
  return <MemoryAttributionStripInner />;
}

function MemoryAttributionStripInner() {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");

  const { data } = useQuery({
    queryKey: ["memory"],
    queryFn: () => loadMemory(),
    staleTime: 60_000,
    retry: false,
  });

  const facts = data?.facts ?? [];
  if (facts.length === 0) return null;

  const prioritized = [
    ...facts.filter((f) => classifyMemoryFactTier(f) === "goal"),
    ...facts.filter((f) => classifyMemoryFactTier(f) !== "goal"),
  ].slice(0, 3);

  const openMemorySettings = () => {
    eventBus.emit("ui:open-settings", { tab: "memory" });
  };

  return (
    <div
      data-testid="memory-attribution-strip"
      className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-muted-foreground"
    >
      <span className="inline-flex items-center gap-1 text-foreground/75">
        <BrainIcon className="size-3 text-primary" aria-hidden="true" />
        <span>
          {isZh ? `已关联记忆 (${facts.length})` : `Recalled memory (${facts.length})`}
        </span>
      </span>
      {prioritized.map((fact) => (
        <button
          key={fact.id}
          type="button"
          onClick={openMemorySettings}
          title={fact.content}
          className="max-w-[190px] truncate rounded-full border border-border/60 bg-background/60 px-2 py-0.5 text-[10.5px] transition hover:border-primary/40 hover:text-foreground"
        >
          {fact.content}
        </button>
      ))}
      <button
        type="button"
        onClick={openMemorySettings}
        className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10.5px] text-muted-foreground/85 transition hover:text-foreground"
      >
        <Settings2Icon className="size-2.5" aria-hidden="true" />
        <span>{isZh ? "管理" : "Manage"}</span>
      </button>
    </div>
  );
}
