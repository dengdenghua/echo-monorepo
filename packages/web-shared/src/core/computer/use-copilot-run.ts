import { type FormEvent, useEffect, useRef, useState } from "react";

import {
  type ComputerCopilotActiveRun,
  sendComputerCopilotSteer,
  triggerComputerCopilotTakeover,
} from "./api";
import { acknowledgesRun, watchCopilotRun } from "./copilot-target";
import { useCopilotVoiceSteer } from "./use-copilot-voice-steer";

type Operation = "steer" | "takeover";

export function useCopilotRun({
  enabled = true,
  reason,
  lang,
  onVoiceDraft,
}: {
  enabled?: boolean;
  reason: "ui_button" | "chat_strip";
  lang: string;
  onVoiceDraft?: (text: string) => void;
}) {
  const [run, setRun] = useState<ComputerCopilotActiveRun | null>(null);
  const [draft, setDraft] = useState<{ text: string; runId?: string }>({
    text: "",
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<Operation | null>(null);
  const [closed, setClosed] = useState(false);
  const currentId = useRef<string | undefined>(undefined);
  const pending = useRef<Operation | null>(null);
  const revision = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setRun(null);
      setBusy(null);
      setClosed(false);
      setNotice(null);
      return;
    }
    const dispose = watchCopilotRun((next) => {
      if (currentId.current !== next?.run_id || next?.takeover_requested) {
        revision.current++;
        pending.current = null;
        setBusy(null);
        if (currentId.current !== next?.run_id) setNotice(null);
        setClosed(Boolean(next?.takeover_requested));
        currentId.current = next?.run_id;
      }
      setRun(next);
    });
    return () => {
      revision.current++;
      currentId.current = undefined;
      pending.current = null;
      dispose();
    };
  }, [enabled]);

  const activeRun = enabled ? run : null;
  const runId = activeRun?.run_id;
  const stopping =
    closed || busy === "takeover" || Boolean(activeRun?.takeover_requested);
  const needsReview = Boolean(
    runId && draft.text.trim() && draft.runId !== runId,
  );
  const canSend = Boolean(
    runId && !busy && !stopping && !needsReview && draft.text.trim(),
  );
  const edit = (text: string) =>
    setDraft({ text, runId: needsReview ? draft.runId : runId });
  const review = () => setDraft({ text: draft.text, runId });

  function closeRun(message: string) {
    revision.current++;
    pending.current = null;
    setBusy(null);
    setClosed(true);
    setNotice(message);
  }

  const voice = useCopilotVoiceSteer({
    runId,
    active: Boolean(activeRun),
    disabled: stopping || !enabled,
    lang,
    onSteerResult: (res, transcript) => {
      if (!res.accepted) {
        setNotice("语音纠偏未送达，请确认当前任务。");
      } else if (res.takeover_triggered) {
        closeRun("已收到语音停止指令，正在交还控制权。");
      } else {
        setNotice(`已注入语音纠偏「${transcript}」`);
      }
    },
    onDraftTranscript: (text) => {
      if (onVoiceDraft) onVoiceDraft(text);
      else
        setDraft((prev) => ({
          text: [prev.text, text].filter(Boolean).join(" "),
        }));
      setNotice(`已听写「${text}」`);
    },
    onSteerError: () => setNotice("语音纠偏未确认，请检查连接和当前任务。"),
  });

  async function send(operation: Operation) {
    if (
      !runId ||
      currentId.current !== runId ||
      stopping ||
      pending.current === "takeover"
    )
      return;
    if (operation === "steer" && (!canSend || pending.current)) return;
    // Takeover can interrupt an outstanding correction. Its late reply must
    // never clear a newer draft or report success after the stop.
    const id = ++revision.current;
    pending.current = operation;
    setBusy(operation);
    setNotice(null);
    try {
      if (operation === "takeover") {
        const res = await triggerComputerCopilotTakeover(reason, runId);
        if (id !== revision.current) return;
        if (res.active && acknowledgesRun(res, runId)) {
          closeRun("已触发立即接管，正在交还控制权。");
        } else {
          setNotice("接管未确认，请检查当前任务，或移动鼠标、双击 Esc。");
        }
        return;
      }
      const res = await sendComputerCopilotSteer(draft.text.trim(), {
        runId,
        source: "text",
      });
      if (id !== revision.current) return;
      if (!res.accepted || !acknowledgesRun(res, runId)) {
        setNotice("纠偏未确认，已保留草稿。请检查当前任务。");
        return;
      }
      setDraft((prev) => (prev === draft ? { text: "" } : prev));
      if (res.takeover_triggered) closeRun("已收到停止指令，正在交还控制权。");
      else setNotice(`已注入纠偏指令（排队 ${res.queued ?? 1} 条）`);
    } catch {
      if (id !== revision.current) return;
      setNotice(
        operation === "takeover"
          ? "接管未确认，请移动鼠标或双击 Esc。"
          : "纠偏未确认，已保留草稿。请检查连接。",
      );
    } finally {
      if (id === revision.current) {
        pending.current = null;
        setBusy(null);
      }
    }
  }

  function handleSteer(event: FormEvent) {
    event.preventDefault();
    void send("steer");
  }

  return {
    activeRun,
    notice,
    setNotice,
    voice,
    stopping,
    canSend,
    text: draft.text,
    edit,
    review,
    needsReview,
    handleSteer,
    handleTakeover: () => send("takeover"),
  };
}
