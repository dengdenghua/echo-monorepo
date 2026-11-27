import {
  ListChecksIcon,
  ScaleIcon,
  ShieldCheckIcon,
  UsersIcon,
} from "lucide-react";

import { useI18n } from "@/core/i18n/hooks";
import {
  groupQuickTemplates,
  type GroupQuickTemplateId,
} from "@/core/i18n/locales/group-quick-templates";
import { cn } from "@/lib/utils";

const TEMPLATE_ICONS: Record<GroupQuickTemplateId, typeof ShieldCheckIcon> = {
  cross_check: ShieldCheckIcon,
  red_blue: ScaleIcon,
  roundtable: UsersIcon,
  breakdown: ListChecksIcon,
};

export interface GroupQuickTemplatesProps {
  onSelect: (prompt: string) => void;
  className?: string;
}

export function GroupQuickTemplates({
  onSelect,
  className,
}: GroupQuickTemplatesProps) {
  const { locale } = useI18n();
  const items = groupQuickTemplates(locale);

  return (
    <div
      data-testid="group-quick-templates"
      className={cn("flex flex-wrap items-center gap-1.5 px-1 pb-2", className)}
    >
      {items.map((item) => {
        const Icon = TEMPLATE_ICONS[item.id];
        return (
          <button
            key={item.id}
            type="button"
            data-testid={`group-quick-template-${item.id}`}
            title={item.description}
            aria-label={item.label}
            onClick={() => onSelect(item.prompt)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-subtle/70 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-border-default hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <Icon className="size-3.5 shrink-0" />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
