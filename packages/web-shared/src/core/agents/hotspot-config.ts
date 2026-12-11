/** Guest settings contain no provider or invitation credentials. */
export function hotspotModelConfig(port: number): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("本地隧道端口必须在 1 到 65535 之间");
  }
  return [
    'model_provider = "echo_hotspot"',
    "",
    "[model_providers.echo_hotspot]",
    'name = "Echo Hotspot"',
    `base_url = "http://127.0.0.1:${port}/v1"`,
    'env_key = "ECHO_HOTSPOT_TOKEN"',
    'wire_api = "responses"',
    "requires_openai_auth = false",
    "supports_websockets = false",
    "request_max_retries = 0",
    "stream_max_retries = 0",
    "",
  ].join("\n");
}

/** OpenCode uses the Responses SDK; the compatible SDK uses Chat Completions. */
export function hotspotOpenCodeConfig(port: number, model: string): string {
  hotspotModelConfig(port);
  if (!model.trim() || /[\r\n]/.test(model)) throw new Error("请填写热点支持的模型 ID");
  return JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    model: `echo_hotspot/${model}`,
    provider: {
      echo_hotspot: {
        npm: "@ai-sdk/openai",
        name: "Echo AI 热点",
        options: {
          baseURL: `http://127.0.0.1:${port}/v1`,
          apiKey: "{env:ECHO_HOTSPOT_TOKEN}",
        },
        models: { [model]: { name: model, options: { store: false } } },
      },
    },
  }, null, 2);
}

/** Command for the guest to forward a local loopback port to the host hotspot. */
export function hotspotSshTunnelCommand(
  guestPort: number,
  hostPort = 8322,
  hostTarget = "<user@host>",
): string {
  hotspotModelConfig(guestPort);
  if (!Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535) {
    throw new Error("主机热点端口必须在 1 到 65535 之间");
  }
  const host = hostTarget.trim() || "<user@host>";
  return `ssh -N -L ${guestPort}:127.0.0.1:${hostPort} ${host}`;
}

export interface ParsedHotspotInvitation {
  baseUrl?: string;
  token?: string;
  taskUrl?: string;
  label?: string;
}

function readOptionalString(record: object, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    if (key in record) {
      const value = Reflect.get(record, key);
      if (typeof value === "string" && value.trim()) {
        return value.trim();
      }
    }
  }
  return undefined;
}

/** Parse pasted invitation JSON (or key-value text) copied from "复制连接资料". */
export function parseHotspotInvitationText(raw: string): ParsedHotspotInvitation | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const baseUrl = readOptionalString(parsed, ["base_url", "baseUrl"]);
        const token = readOptionalString(parsed, ["token", "api_key", "apiKey"]);
        const taskUrl = readOptionalString(parsed, ["task_url", "taskUrl"]);
        const label = readOptionalString(parsed, ["label", "name"]);
        if (baseUrl || token) {
          return { baseUrl, token, taskUrl, label };
        }
      }
    } catch {
      return null;
    }
    return null;
  }
  let baseUrl: string | undefined;
  let token: string | undefined;
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    const urlMatch = clean.match(/(https?:\/\/[^\s"'<>]+\/v1)/i);
    if (urlMatch && !baseUrl) {
      baseUrl = urlMatch[1];
    }
    const tokenMatch = clean.match(
      /^(?:访问凭证|邀请凭证|token|api[_-]?key)\s*[:：=]\s*([^\s"'`]+)$/i,
    );
    if (tokenMatch && !token) {
      token = tokenMatch[1];
    }
  }
  if (!baseUrl && !token) return null;
  return { baseUrl, token };
}
