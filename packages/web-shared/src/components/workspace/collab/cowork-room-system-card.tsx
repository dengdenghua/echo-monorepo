import { useI18nContext } from "@/core/i18n/context";
import { roomActionCopy } from "@/core/i18n/locales/room-actions";
import {
  CheckCircle2Icon,
  FileCheck2Icon,
  Link2Icon,
  ListPlusIcon,
  MilestoneIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type {
  CoworkRoomEntityRef,
  CoworkRoomMessage,
  CoworkRoomSystemCard as CoworkRoomSystemCardData,
} from "@/core/cowork";
import { cn } from "@/lib/utils";

// Strip only the known, server-generated prefixes. A name or decision can be in any language.
function displayTitle(card: CoworkRoomSystemCardData) {
  switch (card.type) {
    case "record_decision":
      return card.title === "已记录项目决策" ? "" : card.title;
    case "link_milestone":
      return card.title.replace(/^已关联里程碑 · /, "");
    case "create_item":
      return card.title.replace(/^已创建事项 · /, "");
    case "publish_artifact":
      return card.title.replace(/^已发布资料 · /, "");
    default:
      return card.title;
  }
}

export function getCoworkRoomSystemCard(
  message: CoworkRoomMessage,
): CoworkRoomSystemCardData | null {
  const card = message.metadata?.system_card;
  return card && typeof card === "object" ? card : null;
}

export function isCoworkRoomSystemMessage(message: CoworkRoomMessage): boolean {
  return (
    message.metadata?.message_type === "system_card" ||
    getCoworkRoomSystemCard(message) != null
  );
}

export interface CoworkRoomSystemCardProps {
  card: CoworkRoomSystemCardData;
  entityRefs?: CoworkRoomEntityRef[];
  onEntityClick?: (entity: CoworkRoomEntityRef) => void;
  className?: string;
}

export function CoworkRoomSystemCard({
  card,
  entityRefs = [],
  onEntityClick,
  className,
}: CoworkRoomSystemCardProps) {
  const copy = roomActionCopy(useI18nContext().locale);
  const meta = new Map([
    ["link_milestone", { label: copy.link_milestone, Icon: MilestoneIcon }],
    ["create_item", { label: copy.create_item, Icon: ListPlusIcon }],
    ["record_decision", { label: copy.record_decision, Icon: CheckCircle2Icon }],
    ["publish_artifact", { label: copy.publish_artifact, Icon: FileCheck2Icon }],
  ]).get(card.type) ?? { label: copy.update, Icon: Link2Icon };
  const title = displayTitle(card);
  const redundantStatus =
    (card.type === "record_decision" && card.status === "recorded") ||
    (card.type === "publish_artifact" && card.status === "published");
  const target = card.target ?? entityRefs.at(-1);
  const { Icon } = meta;

  return (
    <article
      data-testid="cowork-system-card"
      data-density="compact"
      className={cn(
        "mx-auto w-full max-w-xl rounded-lg border border-border-subtle bg-muted/25 px-2.5 py-2 transition-colors hover:border-primary/20 hover:bg-primary/[0.035]",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-xs font-medium text-primary">
              {meta.label}
            </span>
            {title ? <><span className="text-muted-foreground" aria-hidden="true">
              ·
            </span>
            <h4 className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
              {title}
            </h4></> : null}
            {card.status && !redundantStatus ? (
              <Badge
                variant="outline"
                className="h-4 shrink-0 bg-background/80 px-1 text-micro"
              >
                {card.status}
              </Badge>
            ) : null}
          </div>
          {card.summary ? (
            <p className="mt-0.5 line-clamp-1 whitespace-pre-wrap text-xs leading-4 text-muted-foreground">
              {card.summary}
            </p>
          ) : null}
        </div>
        {target ? (
          onEntityClick ? (
            <button
              type="button"
              className="inline-flex h-7 max-w-32 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-primary outline-none transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onEntityClick(target)}
            >
              <Link2Icon className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{target.label || target.id}</span>
            </button>
          ) : (
            <span className="inline-flex max-w-32 shrink-0 items-center gap-1 truncate text-xs text-muted-foreground">
              <Link2Icon className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{target.label || target.id}</span>
            </span>
          )
        ) : null}
      </div>
    </article>
  );
}
