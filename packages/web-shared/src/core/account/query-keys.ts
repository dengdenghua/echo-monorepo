import { currentActorId } from "@/core/auth/api";

/** React Query keys for account management.
 *
 * Centralized query key definitions for cache invalidation.
 */

export const queryKeys = {
  // Profile
  profile: (actor = currentActorId()) =>
    ["account", actor, "profile"] as const,

  // Linked accounts
  linkedAccounts: (actor = currentActorId()) =>
    ["account", actor, "linked-accounts"] as const,

  // Privacy
  privacy: (actor = currentActorId()) =>
    ["account", actor, "privacy"] as const,

  // Subscription
  subscription: (actor = currentActorId()) =>
    ["account", actor, "subscription"] as const,
  plans: (includeInactive = false) =>
    ["account", "plans", { includeInactive }] as const,

  // Usage
  usage: (actor = currentActorId()) => ["account", actor, "usage"] as const,
  usageEvents: (
    params?: { limit?: number; event_type?: string },
    actor = currentActorId(),
  ) => ["account", actor, "usage", "events", params] as const,
  usageSummary: (period?: string, actor = currentActorId()) =>
    ["account", actor, "usage", "summary", period] as const,

  // Billing
  billingSummary: (actor = currentActorId()) =>
    ["account", actor, "billing", "summary"] as const,
  billingHistory: (limit?: number, actor = currentActorId()) =>
    ["account", actor, "billing", "history", { limit }] as const,

  // Overview
  overview: (actor = currentActorId()) =>
    ["account", actor, "overview"] as const,
};
