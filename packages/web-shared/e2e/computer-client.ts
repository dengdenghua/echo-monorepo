// Isolated browser endpoint for runtime.evals.autonomous_computer. No DOM
// input, script paths, identities or destinations come from a web page.
import {
  createDefaultClient,
  type RealtimeClient,
} from "../src/core/realtime/client";
import {
  buildTurnStartParams,
  createTurnDeliveryWatch,
  turnContainsUserItem,
} from "../src/core/realtime/turn-delivery";

type Start = ReturnType<typeof buildTurnStartParams>;
type Frame =
  | { id: number; method: "turn/start"; params: Start }
  | {
      id: number;
      method: "turn/interrupt";
      params: { threadId: string; turnId: string };
    }
  | { id: string | number; result: { action: "decline" } };

const inbox: unknown[] = [];
let client: RealtimeClient;
let userItem = "";
let failed = false;
let received = false;

export function verified() {
  return received && !failed;
}

export function open(key: string) {
  if (location.hostname !== "127.0.0.1" || client || !key)
    throw new Error("invalid_fixture");
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(fail, 10000);
    function fail() {
      clearTimeout(timeout);
      failed = true;
      reject(new Error("gateway_connection_failed"));
    }
    client = createDefaultClient({
      baseURL: location.origin,
      authToken: () => key,
      onOpen() {
        clearTimeout(timeout);
        resolve();
      },
      onClose: fail,
      onError: fail,
      onNotification: (note) => inbox.push(note),
      onIncomingRequest: async ({ id, method }) => {
        // Report the request without forwarding its data. A fixture is
        // never allowed to grant approvals, even if the harness stalls.
        inbox.push({ id, method });
        return { action: "decline" };
      },
    });
    client.connect();
  });
}

async function send(frame: Frame) {
  if ("result" in frame) {
    // The real browser client already declined this request.
    if (frame.result.action !== "decline")
      throw new Error("unexpected_response");
    return;
  }
  const { id, method, params } = frame;
  if (method === "turn/start") {
    if (userItem || params.input.length !== 1)
      throw new Error("unexpected_input");
    userItem = createTurnDeliveryWatch().clientItemId;
    const [item] = params.input;
    if (!item || item.type !== "text") throw new Error("expected_text");
    const start = buildTurnStartParams(
      params.threadId,
      {
        input: item.text,
        metadata: item.metadata,
        model: params.model,
        cwd: params.cwd,
        executionEngine: params.executionEngine,
        approvalPolicy: params.approvalPolicy,
        sandboxPolicy: params.sandboxPolicy,
      },
      userItem,
    );
    const result = await client.request<{ turn: unknown }>(method, start);
    if (!turnContainsUserItem(result.turn, userItem))
      throw new Error("missing_user_item");
    received = true;
    inbox.push({ id, result });
  } else if (method === "turn/interrupt") {
    const result = await client.request(method, params);
    inbox.push({ id, result });
  } else throw new Error("unexpected_method");
}

export async function exchange(frames: Frame[]) {
  for (const frame of frames) {
    void send(frame).catch(() => {
      failed = true;
    });
  }
  if (!inbox.length && !failed) await new Promise((r) => setTimeout(r, 60));
  if (failed) throw new Error("invalid_client_exchange");
  return inbox.splice(0);
}

export function close() {
  client.close();
}
