import { CalendarClockIcon, NotebookPenIcon, ScanLineIcon } from "lucide-react";
import { useState } from "react";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  useAssistantDuties,
  useUpsertDuty,
  usePatchDuty,
  useRunDutyNow,
} from "@/core/assistant/control";
import { useAssistantScope } from "@/core/assistant/scope";
import {
  useMemory,
  useMemoryConfig,
  useCreateMemoryFact,
  useUpdateMemoryFact,
} from "@/core/memory/hooks";
import type { MemoryFact } from "@/core/memory/types";
import { isCurrentPersonalFact } from "@/core/memory/personal";
import { isApiErrorStatus } from "@/core/api/request";
import { followUpCopy } from "@/core/i18n/locales/assistant-follow-up";
import { useI18n } from "@/core/i18n/hooks";
import { isNumber, objectOf } from "@/core/utils/guards";

export const isPatrolCounts = objectOf({ pending: isNumber, goals: isNumber });

const id = "echo_local_patrol";
const instruction = "echo:local-patrol:v1";

export function PersonalFollowUp({ className }: { className?: string }) {
  const { locale } = useI18n();
  const t = followUpCopy(locale);
  const scope = useAssistantScope("memory");
  if (!scope.available) return null;
  return (
    <Dialog key={JSON.stringify(scope.queryKey)}>
      <DialogTrigger asChild>
        <button
          type="button"
          className={
            className ??
            "inline-flex items-center gap-2 rounded-lg border px-3 py-2 hover:bg-muted"
          }
        >
          <CalendarClockIcon aria-hidden className="size-4" />
          {t.button}
        </button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto gap-4 p-4 sm:p-6 sm:max-w-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          event.currentTarget instanceof HTMLElement &&
            event.currentTarget.focus();
        }}
      >
        <div className="space-y-1 pr-6">
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription className="text-xs leading-5">
            {t.about}
          </DialogDescription>
        </div>
        <Patrol />
        <PersonalMemory />
      </DialogContent>
    </Dialog>
  );
}

function Patrol() {
  const { locale } = useI18n();
  const t = followUpCopy(locale);
  const duties = useAssistantDuties(true);
  const add = useUpsertDuty(),
    update = usePatchDuty(),
    run = useRunDutyNow();
  const [time, setTime] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  if (duties.isError)
    return (
      <Button variant="outline" onClick={() => void duties.refetch()}>
        {t.retry}
      </Button>
    );
  if (!duties.data || duties.isPlaceholderData)
    return <div aria-busy="true" className="h-24 rounded-xl bg-muted" />;
  const duty = duties.data.duties?.find((d) => d.id === id);
  if (
    !duties.data.supports_local_patrol ||
    (duty && duty.instruction !== instruction)
  )
    return <p className="rounded-lg bg-muted p-3 text-xs">{t.unavailable}</p>;
  const schedule = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(duty?.schedule ?? "");
  const oldTime = schedule
    ? schedule[2]!.padStart(2, "0") + ":" + schedule[1]!.padStart(2, "0")
    : "09:00";
  const display = time ?? oldTime;
  const [hour, min] = display.split(":").map(Number);
  const cron = [min, hour, "* * *"].join(" ");
  const paused = duties.data.global_paused;
  const active = duty?.enabled && !duty.paused;
  const pending =
    add.isPending || update.isPending || run.isPending || duties.isFetching;
  const latest = duties.data.briefing_items
    .filter(
      (item) =>
        item.source_duty_id === id &&
        item.action_payload?.source === "duty_patrol",
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  const counts = latest?.action_payload?.counts;
  const perform = async (action: () => Promise<unknown>) => {
    setFailed(false);
    try {
      await action();
      await duties.refetch({ throwOnError: true });
      setTime(null);
    } catch {
      setFailed(true);
    }
  };
  return (
    <section className="rounded-xl border bg-muted/25 p-3 text-xs space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <CalendarClockIcon className="size-4" />
          {t.daily}
        </h3>
        <span
          className={
            active && !paused
              ? "text-emerald-700 dark:text-emerald-300"
              : "text-muted-foreground"
          }
        >
          {paused
            ? t.globalPaused
            : active
              ? t.active
              : duty
                ? t.paused
                : t.idle}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex flex-wrap items-center gap-2 text-muted-foreground">
          {t.time}
          <input
            aria-label={t.time}
            type="time"
            value={display}
            disabled={pending || paused}
            onChange={(e) => setTime(e.target.value)}
            className="min-w-0 rounded-md border bg-background px-2 py-1.5 text-foreground tabular-nums"
          />
        </label>
        {!duty ? (
          <Button
            className="ml-auto"
            size="sm"
            disabled={!display || pending || paused}
            onClick={() =>
              void perform(() =>
                add.mutateAsync({
                  id,
                  title: t.daily,
                  instruction,
                  schedule: cron,
                  approval_policy: "auto_readonly",
                  enabled: true,
                  paused: false,
                }),
              )
            }
          >
            {t.enable}
          </Button>
        ) : time !== null && time !== oldTime ? (
          <Button
            size="sm"
            disabled={!display || pending || paused}
            onClick={() =>
              void perform(() =>
                update.mutateAsync({ dutyId: id, patch: { schedule: cron } }),
              )
            }
          >
            {t.saveTime}
          </Button>
        ) : (
          <div className="ml-auto flex gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={pending || paused}
              onClick={() =>
                void perform(() =>
                  update.mutateAsync({
                    dutyId: id,
                    patch: active
                      ? { paused: true }
                      : { paused: false, enabled: true },
                  }),
                )
              }
            >
              {active ? t.pause : t.resume}
            </Button>
            <Button
              size="sm"
              disabled={!active || pending || paused}
              onClick={() => void perform(() => run.mutateAsync(id))}
            >
              <ScanLineIcon aria-hidden className="size-3.5" />
              {t.run}
            </Button>
          </div>
        )}
      </div>
      {duty && (
        <div
          role="status"
          className="flex flex-wrap justify-between gap-1 border-t pt-2 text-muted-foreground"
        >
          <span>
            {duty.last_run_at
              ? t.last +
                " " +
                new Date(duty.last_run_at).toLocaleString(locale, {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : t.noRuns}
          </span>
          {isPatrolCounts(counts) && (
            <strong className="font-medium text-foreground">
              {latest?.action_payload?.catch_up === true
                ? t.restore + " · "
                : ""}
              {t.count(counts.pending, counts.goals)}
            </strong>
          )}
        </div>
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          {t.failed}
        </p>
      )}
    </section>
  );
}

function PersonalMemory() {
  const { locale } = useI18n();
  const t = followUpCopy(locale);
  const data = useMemory(),
    config = useMemoryConfig();
  const create = useCreateMemoryFact(),
    update = useUpdateMemoryFact();
  const [category, setCategory] = useState<"goal" | "preference">("goal");
  const [edit, setEdit] = useState<MemoryFact | null>(null);
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = create.isPending || update.isPending;
  const list = (data.memory?.facts ?? [])
    .filter(
      (f) =>
        isCurrentPersonalFact(f) &&
        (f.category === "goal" || f.category === "preference"),
    )
    .sort(
      (a, b) =>
        Date.parse(b.updatedAt || b.createdAt) -
        Date.parse(a.updatedAt || a.createdAt),
    );
  const reset = () => {
    setEdit(null);
    setValue("");
    setError("");
    setMessage("");
  };
  const save = async (archive?: MemoryFact) => {
    setError("");
    setMessage("");
    const content = value.trim();
    const target = archive ?? edit;
    if (pending || (!archive && !content)) return;
    try {
      if (target) {
        const fresh = await data.refetch({ throwOnError: true });
        if (
          !fresh.data?.facts.some(
            (f) =>
              f.id === target.id &&
              isCurrentPersonalFact(f) &&
              f.content === target.content &&
              f.updatedAt === target.updatedAt,
          )
        ) {
          setError(t.changed);
          return;
        }
      }
      const saved = target
        ? await update.mutateAsync({
            factId: target.id,
            input: {
              ...(archive ? { status: "archived" as const } : { content }),
              expected_content: target.content,
              expected_updated_at: target.updatedAt,
            },
          })
        : await create.mutateAsync({
            category,
            scope: "global",
            visibility: "private",
            content,
            pinned: category === "preference",
            resolve_conflicts: true,
          });
      if (
        archive
          ? saved.facts.some(
              (f) => f.id === archive.id && isCurrentPersonalFact(f),
            )
          : !saved.facts.some(
              (f) => isCurrentPersonalFact(f) && f.content === content,
            )
      )
        throw Error();
      if (!archive) reset();
      setMessage(archive ? t.archived : t.saved);
    } catch (cause) {
      if (isApiErrorStatus(cause, 409, 404)) {
        setError(t.changed);
        void data.refetch();
      } else {
        setError(t.failed);
      }
    }
  };
  return (
    <section className="min-w-0 space-y-2 text-xs">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <NotebookPenIcon className="size-4" />
        {t.memory}
      </h3>
      <p className="leading-5 text-muted-foreground">{t.personal}</p>
      {data.error || config.error ? (
        <Button
          variant="outline"
          onClick={() => {
            void data.refetch();
            void config.refetch();
          }}
        >
          {t.retry}
        </Button>
      ) : data.memory && config.config ? (
        <>
          {(!config.config.enabled || !config.config.injection_enabled) && (
            <p role="status">{t.disabled}</p>
          )}
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="flex w-fit gap-1 rounded-lg bg-muted p-1">
              {(["goal", "preference"] as const).map((c) => (
                <button
                  key={c}
                  aria-pressed={category === c}
                  type="button"
                  disabled={!!edit || pending}
                  className="rounded-md px-3 py-1.5 aria-pressed:bg-background aria-pressed:shadow-sm"
                  onClick={() => {
                    setCategory(c);
                    setMessage("");
                  }}
                >
                  {t[c]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                aria-label={t.entry}
                disabled={pending}
                required
                maxLength={500}
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setMessage("");
                }}
                placeholder={category === "goal" ? t.example : t.examplePref}
                className="h-9 min-w-32 flex-1 rounded-md border px-2.5 text-sm bg-background"
              />
              {edit && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  type="button"
                  onClick={reset}
                >
                  {t.cancel}
                </Button>
              )}
              <Button
                size="sm"
                type="submit"
                disabled={pending || !value.trim() || data.isRefreshing}
              >
                {edit ? t.saveEdit : t.save}
              </Button>
            </div>
          </form>
          {message && (
            <p role="status" className="text-muted-foreground">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <ul className="divide-y">
            {list.map((f) => (
              <li
                key={f.id}
                className="flex flex-wrap items-center gap-1 py-1.5"
              >
                <span className="text-muted-foreground">
                  {f.category === "goal" ? t.goal : t.preference}
                </span>
                <span className="min-w-24 flex-1 break-words px-1 leading-5 [overflow-wrap:anywhere]">
                  {f.content}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending || !!edit}
                  onClick={() => {
                    reset();
                    setEdit(f);
                    setValue(f.content);
                    setCategory(f.category === "goal" ? "goal" : "preference");
                  }}
                >
                  {t.edit}
                </Button>
                <Button
                  size="sm"
                  className="text-muted-foreground"
                  variant="ghost"
                  disabled={pending || !!edit || data.isRefreshing}
                  onClick={() => void save(f)}
                >
                  {t.archive}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div aria-busy="true" className="h-20 rounded-md bg-muted" />
      )}
    </section>
  );
}
