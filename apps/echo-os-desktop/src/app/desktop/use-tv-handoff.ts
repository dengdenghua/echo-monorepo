import { useCallback, useContext, useEffect, useRef } from "react";
import { toast } from "sonner";
import { I18nContext } from "@/core/i18n/context";
import { tvHandoffCopy } from "@/core/i18n/locales/tv-handoff";
import { deliverWorkspaceHandoff, type HandoffInput } from "@/core/tv/workspace-handoff";

export function useTVHandoff(actor: string) {
  const copy = tvHandoffCopy(useContext(I18nContext)?.locale ?? "zh-CN");
  const pending = useRef(new Map<string | number, AbortController>());
  useEffect(() => {
    const requests = pending.current;
    return () => {
      for (const [id, controller] of requests) {
        controller.abort();
        toast.dismiss(id);
      }
      requests.clear();
    };
  }, [actor]);

  return useCallback((input: HandoffInput) => {
    const controller = new AbortController();
    const title = input.title.trim().slice(0, 160) || copy.defaultTitle;
    const id = toast.loading(copy.sending);
    pending.current.set(id, controller);
    void deliverWorkspaceHandoff({ ...input, title }, actor, controller.signal, (state) => {
      if (controller.signal.aborted) return;
      switch (state) {
        case "queued":
          toast.loading(copy.queued, { id });
          break;
        case "received":
          toast.success(copy.received(title), { id });
          break;
        case "unconfirmed":
          toast.warning(copy.unconfirmed, { id });
          break;
        case "local-only":
          toast.warning(copy.localOnly, { id });
          break;
        case "failed":
          toast.error(copy.failed, { id });
      }
    }).finally(() => pending.current.delete(id));
  }, [actor, copy]);
}
