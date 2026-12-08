import { authHeaders, jsonAuthHeaders } from "@/core/auth/api";
import { getBackendBaseURL } from "@/core/config";

export interface PublishedAPI {
  api_id: string;
  name: string;
  agent_name: string;
  endpoint_path: string;
  description: string;
  rate_limit_rpm: number;
  rate_limit_daily: number;
  enabled: boolean;
  config_overrides: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  key_count: number;
}

export interface APIKey {
  key_id: string;
  api_id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
}

export interface APIKeyCreated extends APIKey {
  raw_key: string;
}

export interface CallLog {
  call_id: string;
  api_id: string;
  key_id: string;
  input_text: string;
  output_text: string;
  status: string;
  latency_ms: number;
  tokens_used: number;
  error_message: string;
  timestamp: string;
}

export interface UsageStats {
  api_id: string;
  total_calls: number;
  successful_calls: number;
  error_calls: number;
  rate_limited_calls: number;
  avg_latency_ms: number;
  total_tokens: number;
  calls_today: number;
  calls_this_week: number;
  daily_counts: Array<{
    date: string;
    count: number;
    avg_latency_ms: number;
  }>;
}

export interface Agent {
  name: string;
  display_name?: string;
  description: string;
}

export const apiClient = {
  async listPublished(): Promise<PublishedAPI[]> {
    const res = await fetch(`${getBackendBaseURL()}/api/publish`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error(`Failed: ${res.statusText}`);
    return res.json();
  },

  async getPublished(apiId: string): Promise<PublishedAPI> {
    const res = await fetch(`${getBackendBaseURL()}/api/publish/${apiId}`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error(`Failed: ${res.statusText}`);
    return res.json();
  },

  async publish(data: {
    name: string;
    agent_name: string;
    endpoint_path: string;
    description: string;
    rate_limit_rpm: number;
    rate_limit_daily: number;
  }): Promise<PublishedAPI> {
    const res = await fetch(`${getBackendBaseURL()}/api/publish`, {
      method: "POST",
      headers: jsonAuthHeaders(),
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Publish failed: ${res.statusText}`);
    }
    return res.json();
  },

  async update(
    apiId: string,
    data: Partial<PublishedAPI>,
  ): Promise<PublishedAPI> {
    const res = await fetch(`${getBackendBaseURL()}/api/publish/${apiId}`, {
      method: "PUT",
      headers: jsonAuthHeaders(),
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Update failed: ${res.statusText}`);
    }
    return res.json();
  },

  async unpublish(apiId: string): Promise<void> {
    const res = await fetch(`${getBackendBaseURL()}/api/publish/${apiId}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error(`Delete failed: ${res.statusText}`);
  },

  async createKey(apiId: string, name: string): Promise<APIKeyCreated> {
    const res = await fetch(
      `${getBackendBaseURL()}/api/publish/${apiId}/keys`,
      {
        method: "POST",
        headers: jsonAuthHeaders(),
        body: JSON.stringify({ name }),
      },
    );
    if (!res.ok) throw new Error(`Key creation failed: ${res.statusText}`);
    return res.json();
  },

  async listKeys(apiId: string): Promise<APIKey[]> {
    const res = await fetch(
      `${getBackendBaseURL()}/api/publish/${apiId}/keys`,
      { headers: authHeaders() },
    );
    if (!res.ok) throw new Error(`Failed: ${res.statusText}`);
    return res.json();
  },

  async revokeKey(apiId: string, keyId: string): Promise<void> {
    const res = await fetch(
      `${getBackendBaseURL()}/api/publish/${apiId}/keys/${keyId}`,
      { method: "DELETE", headers: authHeaders() },
    );
    if (!res.ok) throw new Error(`Revoke failed: ${res.statusText}`);
  },

  async getLogs(apiId: string, limit = 50): Promise<CallLog[]> {
    const res = await fetch(
      `${getBackendBaseURL()}/api/publish/${apiId}/logs?limit=${limit}`,
      { headers: authHeaders() },
    );
    if (!res.ok) throw new Error(`Failed: ${res.statusText}`);
    return res.json();
  },

  async getStats(apiId: string): Promise<UsageStats> {
    const res = await fetch(
      `${getBackendBaseURL()}/api/publish/${apiId}/stats`,
      { headers: authHeaders() },
    );
    if (!res.ok) throw new Error(`Failed: ${res.statusText}`);
    return res.json();
  },

  async listAgents(): Promise<{ agents: Agent[] }> {
    const res = await fetch(`${getBackendBaseURL()}/api/agents`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error(`Failed: ${res.statusText}`);
    return res.json();
  },

  async testRun(
    endpointPath: string,
    apiKey: string,
    input: string,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(
      `${getBackendBaseURL()}/api/published/${endpointPath}/run`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ input }),
      },
    );
    return res.json();
  },
};

export function buildCodeSnippets(endpointUrl: string) {
  return {
    curl: `curl -X POST "${endpointUrl}/run" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -d '{"input": "Hello, how are you?"}'`,
    python: `import requests

response = requests.post(
    "${endpointUrl}/run",
    headers={
        "Content-Type": "application/json",
        "Authorization": "Bearer YOUR_API_KEY",
    },
    json={"input": "Hello, how are you?"}
)

print(response.json())`,
    js: `const response = await fetch("${endpointUrl}/run", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer YOUR_API_KEY",
  },
  body: JSON.stringify({ input: "Hello, how are you?" }),
});

const data = await response.json();
console.log(data);`,
    stream: `// SSE Streaming
const response = await fetch("${endpointUrl}/stream", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer YOUR_API_KEY",
  },
  body: JSON.stringify({ input: "Hello, how are you?" }),
});

const reader = response.body.getReader();
const decoder = new TextDecoder();

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  console.log(decoder.decode(value));
}`,
  };
}
