import {
  objectLike,
  arrayOf,
  isObjectLike,
  isRecord,
  isStringArray,
  isUnknownArray,
} from "@/core/utils/guards";
import { swallow } from "@/core/utils/log";
import { getBackendBaseURL } from "@/core/config";
import { looseBody } from "@/core/api/response";
import {
  hasDetailMessage,
  isAuthStatus,
  isLoginResponse,
  isUser,
} from "./guards";
import type {
  AuthStatus,
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  User,
} from "./types";

const TOKEN_KEY = "echo_auth_token";
const USER_KEY = "echo_user";
const TOKEN_TIMESTAMP_KEY = "echo_auth_ts";
const SESSION_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;
export const ACCOUNT_FREE_TOKEN = "__account_free__";
let authSessionRevision = 0;

/** Tracks local login/logout transitions, including HttpOnly cookie sessions. */
export function getAuthSessionRevision(): number {
  return authSessionRevision;
}
const DEFAULT_STARTUP_RETRY_MS = 3_000;
const MIN_STARTUP_RETRY_MS = 1_000;
const MAX_STARTUP_RETRY_MS = 10_000;

export class BackendStartingError extends Error {
  readonly code = "appliance_starting";

  constructor(
    public readonly retryAfterMs: number,
    message = "ECHO OS is starting",
  ) {
    super(message);
    this.name = "BackendStartingError";
  }
}

export function isBackendStartingError(
  error: unknown,
): error is BackendStartingError {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "appliance_starting" &&
    "retryAfterMs" in error &&
    typeof error.retryAfterMs === "number"
  );
}

function startupRetryDelay(response: Response): number {
  const seconds = Number(response.headers.get("Retry-After"));
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return DEFAULT_STARTUP_RETRY_MS;
  }
  return Math.min(
    MAX_STARTUP_RETRY_MS,
    Math.max(MIN_STARTUP_RETRY_MS, Math.round(seconds * 1_000)),
  );
}

function canUseBrowserStorage(): boolean {
  return typeof window !== "undefined" && import.meta.env.MODE !== "test";
}

/**
 * Audit S-07: the JWT must not live in localStorage (persistent, readable by
 * any script). Tokens are kept in sessionStorage instead. This migrates a
 * legacy localStorage session over once (so existing users are not logged
 * out), then scrubs localStorage entirely.
 */
function _migrateLegacyLocalStorage(): void {
  if (!canUseBrowserStorage()) return;
  try {
    const legacyToken = window.localStorage.getItem(TOKEN_KEY);
    if (legacyToken && !window.sessionStorage.getItem(TOKEN_KEY)) {
      window.sessionStorage.setItem(TOKEN_KEY, legacyToken);
      const user = window.localStorage.getItem(USER_KEY);
      if (user) window.sessionStorage.setItem(USER_KEY, user);
      const ts = window.localStorage.getItem(TOKEN_TIMESTAMP_KEY);
      if (ts) window.sessionStorage.setItem(TOKEN_TIMESTAMP_KEY, ts);
    }
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
    window.localStorage.removeItem(TOKEN_TIMESTAMP_KEY);
  } catch {
    // best-effort migration must never throw
  }
}

function _isSessionExpired(): boolean {
  if (!canUseBrowserStorage()) return true;
  _migrateLegacyLocalStorage();
  const ts = window.sessionStorage.getItem(TOKEN_TIMESTAMP_KEY);
  if (!ts) return false;
  const elapsed = Date.now() - Number(ts);
  return elapsed > SESSION_TIMEOUT_MS;
}

function _readToken(): string | null {
  if (!canUseBrowserStorage()) return null;
  if (_isSessionExpired()) {
    _clearTokens();
    return null;
  }
  return window.sessionStorage.getItem(TOKEN_KEY);
}

export function _writeToken(token: string, user: unknown): void {
  authSessionRevision += 1;
  if (!canUseBrowserStorage()) return;
  // Audit S-07: sessionStorage only — no token in localStorage.
  window.sessionStorage.setItem(TOKEN_KEY, token);
  window.sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  window.sessionStorage.setItem(TOKEN_TIMESTAMP_KEY, String(Date.now()));
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(USER_KEY);
  window.localStorage.removeItem(TOKEN_TIMESTAMP_KEY);
}

export function _clearTokens(): void {
  authSessionRevision += 1;
  if (!canUseBrowserStorage()) return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(USER_KEY);
  window.localStorage.removeItem(TOKEN_TIMESTAMP_KEY);
  window.sessionStorage.removeItem(TOKEN_KEY);
  window.sessionStorage.removeItem(USER_KEY);
  window.sessionStorage.removeItem(TOKEN_TIMESTAMP_KEY);
}

export function authHeaders(): Record<string, string> {
  const token = _readToken();
  if (!token || token === ACCOUNT_FREE_TOKEN) return {};
  return { Authorization: `Bearer ${token}` };
}

export function hasDesktopOwnerLogin(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.echo?.auth?.desktopOwnerLogin === "function"
  );
}

export async function desktopOwnerLogin(): Promise<User | null> {
  if (!hasDesktopOwnerLogin()) return null;
  const result = await window.echo!.auth!.desktopOwnerLogin();
  if (!result.ok) {
    if (
      result.reason === "rejected" ||
      result.reason === "backend-unreachable"
    ) {
      throw new Error(result.detail ?? "本机登录失败，请重试");
    }
    return null;
  }
  const actorId = result.user?.actor_id;
  const user: User = {
    user_id: actorId || "local:owner",
    ...(actorId ? { actor_id: actorId } : {}),
    username: result.user?.display_name || result.user?.username || "owner",
    ...(result.user?.display_name
      ? { display_name: result.user.display_name }
      : {}),
    provider: result.user?.provider ?? "local",
  };
  _writeToken(result.access_token ?? "", user);
  return user;
}

export function jsonAuthHeaders(): Record<string, string> {
  return { "Content-Type": "application/json", ...authHeaders() };
}

function storedActorId(): { actor: string | null; provider: string | null } {
  if (!canUseBrowserStorage()) return { actor: null, provider: null };
  _migrateLegacyLocalStorage();
  try {
    const raw = window.sessionStorage.getItem(USER_KEY);
    if (!raw) return { actor: null, provider: null };
    const parsed: unknown = JSON.parse(raw);
    if (!isObjectLike(parsed)) return { actor: null, provider: null };
    const candidates = ["actor_id", "user_id", "id", "username", "phone"];
    const actorKey = candidates.find(
      (key) => typeof parsed[key] === "string" && parsed[key].length > 0,
    );
    const actor = actorKey ? parsed[actorKey] : null;
    return {
      actor: typeof actor === "string" ? actor : null,
      provider:
        typeof parsed.provider === "string" && parsed.provider.length > 0
          ? parsed.provider
          : null,
    };
  } catch {
    return { actor: null, provider: null };
  }
}

/**
 * Stable, provider-aware namespace for account-scoped browser caches.
 * Unlike {@link currentActorId}, this must never collapse two providers
 * with the same local user id into one bucket.
 */
export function currentActorScope(user?: User | null): string {
  const authenticatedActor =
    user?.actor_id?.trim() || user?.user_id?.trim() || null;
  const authenticatedProvider = user?.provider?.trim() || null;
  const stored = storedActorId();
  const actor = authenticatedActor || stored.actor;
  if (!actor) return "anonymous";
  if (actor.includes(":")) return actor;
  const provider = authenticatedProvider || stored.provider;
  return provider ? `${provider}:${actor}` : actor;
}

/**
 * Best-effort current actor id for cross-thread analytics (mention
 * history ranking, etc.). Reads from the persisted USER_KEY blob; if
 * the user isn't signed in or storage is unavailable, returns
 * "anonymous" so downstream callers always get a stable string.
 */
export function currentActorId(user?: User | null): string {
  const authenticatedActor = user?.actor_id?.trim() || user?.user_id?.trim();
  if (authenticatedActor) return authenticatedActor;
  if (!canUseBrowserStorage()) return "anonymous";
  _migrateLegacyLocalStorage();
  try {
    const raw = window.sessionStorage.getItem(USER_KEY);
    if (!raw) return "anonymous";
    const parsed: unknown = JSON.parse(raw);
    if (!isObjectLike(parsed)) return "anonymous";
    const candidates = ["user_id", "actor_id", "id", "username", "phone"];
    for (const key of candidates) {
      const value = parsed[key];
      if (typeof value === "string" && value.length > 0) return value;
    }
    return "anonymous";
  } catch {
    return "anonymous";
  }
}

export async function getAuthStatus(options?: {
  signal?: AbortSignal;
}): Promise<AuthStatus> {
  const res = await fetch(`${getBackendBaseURL()}/api/auth/status`, {
    cache: "no-store",
    signal: options?.signal,
  });
  if (!res.ok) {
    if (res.status === 503) {
      const payload = objectLike(await res.json().catch(() => null));
      const detail = objectLike(payload?.detail);
      if (detail?.code === "appliance_starting") {
        throw new BackendStartingError(
          startupRetryDelay(res),
          typeof detail.message === "string" ? detail.message : undefined,
        );
      }
    }
    throw new Error(`Failed to get auth status: ${res.statusText}`);
  }
  return looseBody(await res.json(), isAuthStatus);
}

export interface AuthProviderInfo {
  id: string;
  label?: string;
  mock_mode?: boolean;
  allow_any_username?: boolean;
  password_required?: boolean;
  password_only_username?: string | null;
  /** Self-hosted install: one owner account, created on first run. */
  owner_account?: boolean;
  owner_setup_required?: boolean;
  owner_username?: string | null;
  /** Where the setup code is stored; reported to this machine only. */
  setup_code_path?: string;
  endpoint?: string;
  endpoint_send?: string;
  endpoint_verify?: string;
}

function isAuthProviderInfo(value: unknown): value is AuthProviderInfo {
  return isRecord(value) && typeof value.id === "string";
}

/** Backend reports which login providers are wired · empty list means
 * no interactive login providers are configured. Returns empty list on
 * any error so the UI fails closed (show nothing). */
export async function getAuthProviderInfo(): Promise<AuthProviderInfo[]> {
  try {
    const res = await fetch(`${getBackendBaseURL()}/api/auth/providers`);
    if (!res.ok) return [];
    const data: unknown = await res.json();
    const providers: unknown = looseBody(data, isObjectLike).providers;
    if (!providers) return [];
    // Backwards-compatible with the old string[] shape.
    if (
      isUnknownArray(providers) &&
      providers.length > 0 &&
      typeof providers[0] === "object"
    ) {
      return looseBody(providers, arrayOf(isAuthProviderInfo));
    }
    return looseBody(providers, isStringArray).map((id) => ({ id }));
  } catch (e) {
    swallow(e);
    return [];
  }
}

export async function getAuthProviders(): Promise<string[]> {
  return (await getAuthProviderInfo()).map((p) => p.id);
}

export async function login(request: LoginRequest): Promise<LoginResponse> {
  const body: Record<string, unknown> = { username: request.username };
  if (request.password) body.password = request.password;
  return postLocalSession("/api/auth/local/login", body, request.username);
}

export interface OwnerSetupRequest {
  username: string;
  password: string;
  setup_code: string;
}

/** First run of a self-hosted install: create the owner and sign in. */
export async function setupOwnerAccount(
  request: OwnerSetupRequest,
): Promise<LoginResponse> {
  return postLocalSession(
    "/api/auth/local/owner/setup",
    { ...request },
    request.username,
  );
}

async function postLocalSession(
  path: string,
  body: Record<string, unknown>,
  username: string,
): Promise<LoginResponse> {
  const res = await fetch(`${getBackendBaseURL()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = looseBody(await res.json().catch(() => ({})), hasDetailMessage);
    throw new Error(err.detail ?? `Login failed: ${res.statusText}`);
  }
  const data = looseBody(await res.json(), isLoginResponse);
  if (data.access_token && data.user) {
    const fallbackIdentity = data.user.mobile || data.user.username || username;
    _writeToken(data.access_token, {
      ...data.user,
      user_id: data.user.user_id || data.user.actor_id || fallbackIdentity,
      mobile: data.user.mobile,
      username:
        data.user.username && data.user.username !== "anonymous"
          ? data.user.username
          : fallbackIdentity,
    });
  }
  return data;
}

export async function register(request: RegisterRequest): Promise<User> {
  const res = await fetch(`${getBackendBaseURL()}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(request),
  });
  if (!res.ok) {
    const err = looseBody(await res.json().catch(() => ({})), hasDetailMessage);
    throw new Error(err.detail ?? `Registration failed: ${res.statusText}`);
  }
  const body = objectLike(await res.json()) ?? {};
  const user = looseBody(body.user ?? body, isUser);
  if (typeof body.access_token === "string" && body.access_token) {
    _writeToken(body.access_token, user);
  }
  return user;
}

export async function getMe(): Promise<User> {
  const res = await fetch(`${getBackendBaseURL()}/api/auth/me`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Failed to get user: ${res.statusText}`);
  return looseBody(await res.json(), isUser);
}

export async function logout(): Promise<void> {
  authSessionRevision += 1;
  const response = await fetch(`${getBackendBaseURL()}/api/auth/logout`, {
    method: "POST",
    headers: authHeaders(),
    credentials: "include",
  });
  if (!response.ok && response.status !== 401) {
    throw new Error("退出登录失败，请重试");
  }
  clearAuth();
}

export async function refreshToken(): Promise<LoginResponse> {
  const res = await fetch(`${getBackendBaseURL()}/api/auth/refresh`, {
    method: "POST",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Failed to refresh token: ${res.statusText}`);
  const data = looseBody(await res.json(), isLoginResponse);
  if (data.access_token) {
    const persistedUser = data.user ?? getUser();
    if (persistedUser) {
      _writeToken(data.access_token, persistedUser);
    } else if (canUseBrowserStorage()) {
      authSessionRevision += 1;
      window.sessionStorage.setItem(TOKEN_KEY, data.access_token);
      window.sessionStorage.setItem(TOKEN_TIMESTAMP_KEY, String(Date.now()));
    }
  }
  return data;
}

export function getToken(): string | null {
  return _readToken();
}

export function getUser(): User | null {
  if (typeof window === "undefined") return null;
  _migrateLegacyLocalStorage();
  const userStr = sessionStorage.getItem(USER_KEY);
  if (!userStr) return null;
  try {
    return JSON.parse(userStr) as User;
  } catch (e) {
    swallow(e);
    return null;
  }
}

export function clearAuth(): void {
  _clearTokens();
}
