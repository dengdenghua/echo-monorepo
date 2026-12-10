import { ArrowLeftIcon, PlayIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AssistantBriefingStrip,
  AssistantGlobalPauseBar,
} from "@/components/workspace/assistant-control-tabs";
import { AssistantPushPanel } from "@/components/workspace/assistant-push-panel";
import { useAssistantDuties, useRunDutyNow } from "@/core/assistant/control";

export function AssistantMobileCompanion() {
  const duties = useAssistantDuties(true);
  const runDutyNow = useRunDutyNow();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-3 bg-background px-3 py-4 text-xs">
      <header className="flex items-center justify-between gap-2 px-1">
        <div>
          <h1 className="text-sm font-semibold">Echo 个人助理 · 随身审批</h1>
          <p className="text-[11px] text-muted-foreground">
            一键刹车、邮件草稿签批与职责试跑
          </p>
        </div>
        <Button asChild size="sm" variant="ghost">
          <Link to="/workspace/realtime/new">
            <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
            返回工作台
          </Link>
        </Button>
      </header>

      <AssistantGlobalPauseBar open />
      <AssistantBriefingStrip open />

      <section className="space-y-2 rounded-xl border border-border p-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">长期值守职责</h2>
          <Badge variant="outline" className="text-[10px]">
            {duties.data?.duties.length ?? 0} 项
          </Badge>
        </div>
        {(duties.data?.duties ?? []).length === 0 ? (
          <p className="text-[11px] text-muted-foreground">暂无长期职责配置。</p>
        ) : (
          <ul className="space-y-1.5">
            {(duties.data?.duties ?? []).map((duty) => (
              <li
                key={duty.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 p-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{duty.title}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    Cron: {duty.schedule}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runDutyNow.isPending}
                  onClick={() => runDutyNow.mutate(duty.id)}
                >
                  <PlayIcon className="size-3" aria-hidden="true" />
                  立即运行
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AssistantPushPanel open />
    </main>
  );
}
