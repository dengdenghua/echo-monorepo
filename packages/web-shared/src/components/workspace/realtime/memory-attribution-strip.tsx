import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { BrainIcon, Settings2Icon } from "lucide-react";
import { useContext } from "react";

import { classifyMemoryFactTier } from "@/components/workspace/settings/memory-settings/memory-helpers";
import { eventBus } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import { workspaceInteractionsCopy } from "@/core/i18n/locales/workspace-interactions";
import { loadMemory } from "@/core/memory/api";
import { useAssistantScope } from "@/core/assistant/scope";
import { isCurrentPersonalFact } from "@/core/memory/personal";

export function MemoryAttributionStrip() {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) return null;
  return <MemoryAttributionStripInner />;
}

function MemoryAttributionStripInner() {
  const { locale } = useI18n();
  const copy = workspaceInteractionsCopy(locale);

  const { queryKey, available } = useAssistantScope("memory");
  const { data, isError, isPlaceholderData } = useQuery({
    queryKey,
    enabled: available,
    queryFn: () => loadMemory(),
    staleTime: 60_000,
    retry: false,
  });

  if (!available || isError || isPlaceholderData) return null;
  const activeFacts = (data?.facts ?? []).filter(isCurrentPersonalFact);
  if (activeFacts.length === 0) return null;

  const isPinnedL0 = (f: (typeof activeFacts)[number]) =>
    Boolean(f.pinned) || String(f.layer ?? "").toUpperCase() === "L0";

  const prioritized = [
    ...activeFacts.filter((f) => isPinnedL0(f)),
    ...activeFacts.filter(
      (f) => !isPinnedL0(f) && classifyMemoryFactTier(f) === "goal",
    ),
    ...activeFacts.filter(
      (f) => !isPinnedL0(f) && classifyMemoryFactTier(f) !== "goal",
    ),
  ].slice(0, 3);

  const openMemorySettings = () => {
    eventBus.emit("ui:open-settings", { tab: "memory" });
  };

  return (
    <div
      data-testid="memory-attribution-strip"
      className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-micro text-muted-foreground"
    >
      <span className="inline-flex items-center gap-1 text-foreground/75">
        <BrainIcon className="size-3 text-primary" aria-hidden="true" />
        <span>{copy.memory} ({activeFacts.length})</span>
      </span>
      {prioritized.map((fact) => (
        <button
          key={fact.id}
          type="button"
          onClick={openMemorySettings}
          title={fact.content}
          className="max-w-[190px] truncate rounded-full border border-border/60 bg-background/60 px-2 py-0.5 text-micro transition hover:border-primary/40 hover:text-foreground"
        >
          {isPinnedL0(fact) ? `📌 ${fact.content}` : fact.content}
        </button>
      ))}
      <button
        type="button"
        onClick={openMemorySettings}
        className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-micro text-muted-foreground/85 transition hover:text-foreground"
      >
        <Settings2Icon className="size-2.5" aria-hidden="true" />
        <span>{copy.manage}</span>
      </button>
    </div>
  );
}
