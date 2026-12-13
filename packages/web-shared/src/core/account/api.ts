/** Account management API client.
 *
 * Provides methods for managing user profiles, subscriptions, usage tracking,
 * and billing history.
 */

import { apiClient } from "@/core/api";
import { untypedApi } from "@/core/api/request";
import type { ExecutionEngine } from "@/core/realtime/execution-policy";

import type {
  AccountOverview,
  BillingHistoryResponse,
  BillingSummary,
  LinkedAccount,
  PrivacySettings,
  SubscriptionPlan,
  SubscriptionUsage,
  UpdateProfileRequest,
  UsageEvent,
  UsageSummary,
  UserProfile,
  UserSubscription,
} from "./types";

export interface EngineUsageBucket {
  last_charge_credits?: number | null;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  requests: number;
  cost_usd: string;
}

export interface EngineUsageSummary {
  engine: ExecutionEngine;
  today: EngineUsageBucket;
  last_5h?: EngineUsageBucket;
  last_7d?: EngineUsageBucket;
  thread: EngineUsageBucket;
}

export type UsageAnalyticsPeriod = "5h" | "today" | "7d" | "30d" | "all";

export interface UsageAnalyticsTotals {
  input_tokens: number;
  uncached_input_tokens: number;
  cached_tokens: number;
  thinking_tokens: number;
  output_tokens: number;
  total_tokens: number;
  total_cost_usd: number;
  cache_hit_rate: number;
  estimated_cache_savings_usd: number;
  total_requests: number;
  task_count: number;
  avg_tokens_per_request: number;
  avg_cost_per_request: number;
}

export interface UsageWindowSummary {
  total_tokens: number;
  cost_usd: number;
  requests: number;
}

export interface UsageTrendPoint {
  key: string;
  label: string;
  input_tokens: number;
  cached_tokens: number;
  thinking_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number;
  requests: number;
}

export interface UsageEngineBreakdown {
  engine: string;
  requests: number;
  input_tokens: number;
  cached_tokens: number;
  thinking_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number;
  share_pct: number;
}

export interface UsageModelBreakdown extends UsageEngineBreakdown {
  model: string;
  avg_cost_usd: number;
}

export interface UsageTaskBreakdown {
  task_id: string;
  thread_id?: string | null;
  engine: string;
  model: string;
  requests: number;
  input_tokens: number;
  cached_tokens: number;
  thinking_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number;
  cache_hit_rate: number;
  last_ts?: string | null;
}

export interface UsageInsight {
  kind: "good" | "tip" | "warn" | string;
  code: string;
  title: string;
  detail: string;
}

export interface UsageAnalyticsResponse {
  user_id: string;
  period: UsageAnalyticsPeriod | string;
  totals: UsageAnalyticsTotals;
  windows: Record<"5h" | "today" | "7d" | "30d", UsageWindowSummary>;
  trend: UsageTrendPoint[];
  by_engine: UsageEngineBreakdown[];
  by_model: UsageModelBreakdown[];
  by_task: UsageTaskBreakdown[];
  insights: UsageInsight[];
}

interface EnvelopePayload<T> {
  success?: boolean;
  data?: T;
}

function unwrapEnvelope<T>(payload: T | EnvelopePayload<T>): T {
  if (
    payload &&
    typeof payload === "object" &&
    "data" in payload &&
    payload.data !== undefined
  ) {
    return payload.data;
  }
  return payload as T;
}

export const accountApi = {
  // Profile
  getProfile: () => apiClient.get<UserProfile>("/api/account/profile"),

  updateProfile: (data: UpdateProfileRequest) =>
    apiClient.patch<UserProfile>("/api/account/profile", data),

  uploadAvatar: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    // The request layer takes its headers from auth's `authHeaders()`, which
    // owns the token storage contract (current sessions live in
    // sessionStorage under `echo_auth_token`) and never manufactures an empty
    // Authorization header — that would also stop the global fetch
    // interceptor from attaching a valid session token. The FormData body
    // keeps its browser-set multipart content type.
    return untypedApi.post<{ success: boolean; avatar_url: string }>(
      "/api/account/avatar",
      {
        reason:
          "the multipart avatar upload body is not declared in the snapshot",
        body: formData,
        errorMessage: (failure) => `Upload avatar failed: ${failure.status}`,
      },
    );
  },

  // Linked Accounts
  getLinkedAccounts: () =>
    apiClient.get<LinkedAccount[]>("/api/account/linked-accounts"),

  linkAccount: (data: {
    provider: string;
    email?: string;
    is_primary?: boolean;
  }) => apiClient.post<UserProfile>("/api/account/linked-accounts", data),

  unlinkAccount: (provider: string) =>
    apiClient.delete<UserProfile>(`/api/account/linked-accounts/${provider}`),

  // Privacy Settings
  getPrivacySettings: () =>
    apiClient.get<PrivacySettings>("/api/account/privacy"),

  updatePrivacySettings: (data: Partial<PrivacySettings>) =>
    apiClient.patch<PrivacySettings>("/api/account/privacy", data),

  // Subscription
  getSubscription: () =>
    apiClient.get<UserSubscription | null>("/api/account/subscription"),

  getPlans: (includeInactive = false) => {
    const params = new URLSearchParams();
    if (includeInactive) params.append("include_inactive", "true");
    const query = params.toString();
    return apiClient.get<SubscriptionPlan[]>(
      `/api/account/plans${query ? `?${query}` : ""}`,
    );
  },

  subscribe: (planId: string, autoRenew = true) =>
    apiClient.post<UserSubscription>("/api/account/subscribe", {
      plan_id: planId,
      auto_renew: autoRenew,
    }),

  cancelSubscription: () =>
    apiClient.post<UserSubscription>("/api/account/cancel"),

  // Usage
  getUsage: () => apiClient.get<SubscriptionUsage | null>("/api/account/usage"),

  getUsageEvents: (params?: { limit?: number; event_type?: string }) => {
    const searchParams = new URLSearchParams();
    if (params?.limit) searchParams.append("limit", String(params.limit));
    if (params?.event_type)
      searchParams.append("event_type", params.event_type);
    const query = searchParams.toString();
    return apiClient.get<{
      data: UsageEvent[];
      pagination?: { total: number };
    }>(`/api/account/usage/events${query ? `?${query}` : ""}`);
  },

  getUsageSummary: (period?: string) => {
    const query = period ? `?period=${encodeURIComponent(period)}` : "";
    return apiClient.get<UsageSummary>(`/api/account/usage/summary${query}`);
  },

  getEngineUsageSummary: async (
    engine: ExecutionEngine,
    threadId?: string,
    signal?: AbortSignal,
  ): Promise<EngineUsageSummary> => {
    const params = new URLSearchParams({ engine });
    if (threadId) params.set("thread_id", threadId);
    const payload = await untypedApi.get<
      EngineUsageSummary | EnvelopePayload<EngineUsageSummary>
    >(`/api/account/usage/engine-summary?${params.toString()}`, {
      reason:
        "Engine usage summary route is newer than the frozen OpenAPI snapshot",
      signal,
    });
    return unwrapEnvelope(payload);
  },

  getUsageAnalytics: async (
    period: UsageAnalyticsPeriod = "7d",
    signal?: AbortSignal,
  ): Promise<UsageAnalyticsResponse> => {
    const params = new URLSearchParams({ period });
    const payload = await untypedApi.get<
      UsageAnalyticsResponse | EnvelopePayload<UsageAnalyticsResponse>
    >(`/api/account/usage/analytics?${params.toString()}`, {
      reason:
        "Unified usage analytics endpoint added after frozen OpenAPI snapshot",
      signal,
    });
    return unwrapEnvelope(payload);
  },

  // Billing
  getBillingSummary: () =>
    apiClient.get<BillingSummary>("/api/account/billing"),

  getBillingHistory: (limit = 20) =>
    apiClient.get<BillingHistoryResponse>(
      `/api/account/billing/history?limit=${limit}`,
    ),

  getInvoice: (invoiceId: string) =>
    apiClient.get<BillingHistoryResponse["data"][0]>(
      `/api/account/billing/invoices/${invoiceId}`,
    ),

  // Overview
  getOverview: () => apiClient.get<AccountOverview>("/api/account/overview"),
};
