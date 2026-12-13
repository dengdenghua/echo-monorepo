import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useCrossScreenHandoffs } from "@/core/ambient/ambient-os";
import { startTVCommandChannel } from "@/core/tv/command-channel";
import { deliverWorkspaceHandoff, type HandoffState } from "@/core/tv/workspace-handoff";

// Render only the bridge and the production inbox subscription. No local
// models, device settings or previously signed-in browser profile are needed.
const actor = "tv-e2e";

function Handoff() {
  const [connected, setConnected] = useState(false);
  const [actions, setActions] = useState(0);
  const [states, setStates] = useState<HandoffState[]>([]);
  const cards = useCrossScreenHandoffs("desktop-to-tv", actor);
  useEffect(() => {
    if (!connected) return;
    return startTVCommandChannel(actor, () => setActions((n) => n + 1), () => {});
  }, [connected]);

  function deliver(threadId: string | null) {
    setStates([]);
    void deliverWorkspaceHandoff(
      {
        threadId,
        title: threadId ? "设计评审" : "新任务",
        prompt: threadId ? "private desktop draft" : "整理下一步",
        summary: "private desktop summary",
      },
      actor,
      new AbortController().signal,
      (state) => setStates((previous) => [...previous, state]),
    );
  }

  return (
    <>
      <button onClick={() => setConnected((value) => !value)}>
        {connected ? "Disconnect" : "Connect"}
      </button>
      <button onClick={() => deliver("design-1")}>Send thread</button>
      <button onClick={() => deliver(null)}>Send prompt</button>
      <output id="states">{states.join(",")}</output>
      <output id="actions">{actions}</output>
      <ul>
        {cards.map((card) => (
          <li key={card.id} data-id={card.id}>{JSON.stringify(card)}</li>
        ))}
      </ul>
    </>
  );
}

createRoot(document.querySelector("main")!).render(<Handoff />);
