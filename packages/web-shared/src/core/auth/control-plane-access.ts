import type { AuthStatus, User } from "./types";

const GLOBAL_SCOPES = new Set([
  "evolution:cross_tenant",
  "tenant:cross_tenant",
  "global:admin",
  "*",
]);

/** Operator-only control surfaces remain available in local auth-off mode. */
export function canAccessOperatorControlPlane(
  authStatus: AuthStatus | null,
  user: User | null,
): boolean {
  if (authStatus?.enabled === false) return true;
  if (!authStatus?.enabled || !user) return false;
  const roles = new Set(user.roles ?? []);
  return roles.has("admin") || roles.has("operator");
}

/** Instance-wide settings guarded by the server's ``admin`` role. */
export function canManageInstanceSettings(
  authStatus: AuthStatus | null,
  user: User | null,
): boolean {
  if (authStatus?.enabled === false) return true;
  if (!authStatus?.enabled || !user) return false;
  return (user.roles ?? []).includes("admin");
}

/** Cross-tenant process-global controls require an admin and a durable scope. */
export function canAccessGlobalControlPlane(
  authStatus: AuthStatus | null,
  user: User | null,
): boolean {
  if (authStatus?.enabled === false) return true;
  if (!authStatus?.enabled || !user?.roles?.includes("admin")) return false;
  return (user.permissions ?? []).some((permission) => GLOBAL_SCOPES.has(permission));
}
