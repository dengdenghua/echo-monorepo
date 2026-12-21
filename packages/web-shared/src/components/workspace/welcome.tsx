import {
  AudioLinesIcon,
  BarChart3Icon,
  BriefcaseIcon,
  CodeIcon,
  FileTextIcon,
  type LucideIcon,
} from "lucide-react";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useAssistantActivity } from "@/core/assistant/activity";
import { AssistantTaskLink } from "./assistant-task-link";
import { OPEN_SKYDIVE_MINI_EVENT } from "./realtime/skydive-mini-pill";
import { EchoLockup } from "@/components/brand/echo-wordmark";
import { type Agent } from "@/core/agents";
import type { ComposerImageInjectionDetail } from "@/components/workspace/chat-input-box/helpers";
import { useI18n } from "@/core/i18n/hooks";
import {
  personaWelcomeStarters,
  type StarterId,
  welcomeStartersCopy,
} from "@/core/i18n/locales/welcome-starters";
import { cn } from "@/lib/utils";

const STARTERS: Array<{ id: StarterId; Icon: LucideIcon }> = [
  { id: "daily", Icon: BriefcaseIcon },
  { id: "code", Icon: CodeIcon },
  { id: "data", Icon: BarChart3Icon },
  { id: "doc", Icon: FileTextIcon },
];

const STARTER_ICONS: Record<StarterId, LucideIcon> = {
  daily: BriefcaseIcon,
  code: CodeIcon,
  data: BarChart3Icon,
  doc: FileTextIcon,
};

/** Puts a starter sentence into the composer, which focuses itself. */
function fillComposer(text: string) {
  const detail: ComposerImageInjectionDetail = { text };
  window.dispatchEvent(
    new CustomEvent("echo:inject-composer-images", { detail }),
  );
}

function WelcomeTask({ fallback }: { fallback: string }) {
  const slot = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = slot.current;
    if (!element) return;
    const update = () => setVisible(element.getClientRects().length > 0);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const activity = useAssistantActivity(visible);
  const data =
    visible && !activity.isError && !activity.isPlaceholderData
      ? activity.data
      : undefined;
  return (
    <div
      className="flex h-full w-full min-w-0 items-center justify-center"
      ref={slot}
    >
      {data?.items.length ? (
        <AssistantTaskLink activity={data} />
      ) : (
        <span className="text-sm text-muted-foreground">{fallback}</span>
      )}
    </div>
  );
}

export function Welcome({
  className,
  agent,
  agentName,
  showPersonalTasks = false,
}: {
  showPersonalTasks?: boolean;
  className?: string;
  agent?: Agent | null;
  agentName?: string | null;
}) {
  const { t, locale } = useI18n();
  const starters = welcomeStartersCopy(locale);
  const client = useContext(QueryClientContext);
  const activeAgentKey = agentName || agent?.name || null;
  const tailoredStarters = personaWelcomeStarters(locale, activeAgentKey);
  const starterItems = tailoredStarters
    ? tailoredStarters.map((item) => ({
        id: item.id,
        label: item.label,
        prompt: item.prompt,
        Icon: STARTER_ICONS[item.id],
      }))
    : STARTERS.map(({ id, Icon }) => ({
        id,
        label: t.welcome.scenes[id],
        prompt: starters.prompts[id],
        Icon,
      }));
  const [searchParams] = useSearchParams();
  const isSkillSeed = searchParams.get("mode") === "skill";
  const product =
    typeof document !== "undefined" &&
    document.documentElement.dataset.echoBrand === "ECHO OS"
      ? "OS"
      : "AI";

  return (
    <div
      data-composer-welcome="true"
      className={cn(
        "mx-auto flex w-full flex-col items-center justify-center px-5 pt-8 pb-5 text-center sm:px-8",
        className,
      )}
    >
      {isSkillSeed ? (
        <>
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-2xl font-semibold tracking-tight">
            {t.welcome.createYourOwnSkill}
          </div>
          <p className="max-w-xl text-muted-foreground/90 whitespace-pre-line text-sm leading-relaxed">
            {t.welcome.createYourOwnSkillDescription}
          </p>
        </>
      ) : (
        // Same "ECHO · AI" / "ECHO · OS" lockup and line as the login page,
        // so signing in continues the brand instead of switching to a different product.
        <div className="flex w-full min-w-0 flex-col items-center gap-2">
          <h2 className="inline-flex items-center justify-center text-foreground">
            <EchoLockup
              product={product}
              wordmarkClassName="h-7 sm:h-8"
              productClassName="text-sm"
            />
          </h2>
          <div className="flex h-11 w-full min-w-0 items-center justify-center">
            {client && showPersonalTasks && !tailoredStarters ? (
              <WelcomeTask fallback={t.welcome.brandLine} />
            ) : (
              <span className="text-sm text-muted-foreground">
                {t.welcome.brandLine}
              </span>
            )}
          </div>
          <div
            role="group"
            aria-label={starters.label}
            data-testid="welcome-starters"
            className="mb-4 grid w-full max-w-xs grid-cols-2 gap-2 sm:flex sm:max-w-none sm:flex-wrap sm:items-center sm:justify-center"
          >
            {starterItems.map(({ id, label, prompt, Icon }) => (
              <button
                key={`${id}:${label}`}
                type="button"
                onClick={() => fillComposer(prompt)}
                title={prompt}
                className="inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-full border border-border/60 bg-card/70 px-3.5 py-1.5 text-xs font-medium text-foreground/80 shadow-2xs transition-all duration-150 hover:-translate-y-px hover:border-foreground/20 hover:bg-card hover:text-foreground hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:min-h-9 sm:px-4"
              >
                <Icon
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="welcome-live-voice-cta"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, {
                  detail: { autoStart: true },
                }),
              )
            }
            className="mb-3 inline-flex items-center gap-2 rounded-full border border-border/55 bg-card/55 px-3.5 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur-md transition-all duration-150 hover:border-foreground/20 hover:bg-card/85 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <AudioLinesIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {locale.startsWith("zh")
                ? "实时语音与看屏 · Alt+V"
                : "Live Voice & Screen · Alt+V"}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
