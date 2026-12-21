import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";

import {
  ACCOUNT_FREE_TOKEN,
  currentActorScope,
  desktopOwnerLogin,
  getAuthStatus,
  getMe,
  getToken,
  getUser as getStoredUser,
  isBackendStartingError,
  login as loginApi,
  setupOwnerAccount,
  type OwnerSetupRequest,
  logout as logoutApi,
  refreshToken,
  register as registerApi,
  _writeToken,
  _clearTokens,
} from "@/core/auth/api";
import { octAuthApi } from "@/core/oct/api";
import { AUTH_EXPIRED_EVENT } from "@/core/auth/fetch-interceptor";
import { clearComposerFiles } from "@/core/composer-file-inbox";
import { clearComposerImageEntries } from "@/core/composer-image-inbox";
import { clearPendingNewSession } from "@/core/threads/pending-new-session";
import { suppressDesktopAutoLogin } from "@/core/auth/desktop-auto-login";
import { clearComposerDrafts } from "@/core/threads/composer-draft";
import { clearReplayCacheForActor } from "@/core/realtime/replay-cache";
import { clearWorkspaceWebShortcutsForScope } from "@/core/workbench/apps";

import { getBackendBaseURL } from "@/core/config";
import { swallow } from "@/core/utils/log";
import type {
  AuthStatus,
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  User,
} from "@/core/auth/types";
import { useI18n } from "@/core/i18n/hooks";
import { looseBody } from "@/core/api/response";
import { isUser } from "@/core/auth/guards";
import { isRecord, isString } from "@/core/utils/guards";
import {
  forgetDesktopSignIn,
  needsDesktopSignIn,
  rememberDesktopSignIn,
} from "@/core/auth/desktop-sign-in";

const GUEST_USER_ID = "__guest__";
const ANONYMOUS_USER_ID = "__anonymous__";
const ACCOUNT_FREE_USER_ID = "__account_free__";
const AUTH_STARTUP_RETRY_BUDGET_MS = 120_000;
const SHARED_REFRESH_AT_KEY = "echo:auth_last_refresh_at";

function readSharedRefreshAt(): number {
  try {
    if (typeof window === "undefined") return 0;
    const raw = window.localStorage.getItem(SHARED_REFRESH_AT_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeSharedRefreshAt(ts: number): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(SHARED_REFRESH_AT_KEY, String(ts));
  } catch {
    // Best-effort cross-tab stamp
  }
}

function clearSharedRefreshAt(): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(SHARED_REFRESH_AT_KEY);
  } catch {
    // Best-effort cross-tab cleanup
  }
}

function waitForStartupRetry(delayMs: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }

    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, delayMs);
    const abort = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function getAuthStatusAfterStartup(
  signal: AbortSignal,
  onStarting: () => void,
) {
  const deadline = Date.now() + AUTH_STARTUP_RETRY_BUDGET_MS;
  while (true) {
    try {
      return await getAuthStatus({ signal });
    } catch (error) {
      if (!isBackendStartingError(error)) throw error;
      if (signal.aborted) throw error;
      onStarting();
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw error;
      await waitForStartupRetry(
        Math.min(error.retryAfterMs, remainingMs),
        signal,
      );
    }
  }
}

function isPlaceholderUsername(username?: string | null): boolean {
  const value = username?.trim().toLowerCase();
  return !value || value === "anonymous" || value === ANONYMOUS_USER_ID;
}

function isPlaceholderUserId(userId?: string | null): boolean {
  const value = userId?.trim().toLowerCase();
  return !value || value === "anonymous" || value === ANONYMOUS_USER_ID;
}

function decodeJwtPayload(token: string | null): Record<string, unknown> | null {
  if (!token || token === GUEST_USER_ID || token.split(".").length !== 3) {
    return null;
  }
  try {
    const tokenPayload = token.split(".")[1];
    if (!tokenPayload) return null;
    const rawPayload = tokenPayload.replace(/-/g, "+").replace(/_/g, "/");
    const payload = rawPayload.padEnd(
      Math.ceil(rawPayload.length / 4) * 4,
      "=",
    );
    const parsed: unknown = JSON.parse(window.atob(payload));
    return isRecord(parsed) ? parsed : null;
  } catch (e) {
    swallow(e);
    return null;
  }
}

function jwtExpiryMs(token: string | null): number | null {
  const json = decodeJwtPayload(token);
  const exp = json?.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
}

function userFromJwt(token: string | null): Partial<User> | null {
  const raw = decodeJwtPayload(token);
  if (!raw) return null;
  const json = looseBody(raw, isJwtIdentity);
  const actorId = json.sub;
  const mobile = json.mobile;
  if (!actorId && !mobile) return null;
  return {
    user_id: actorId || mobile,
    actor_id: actorId,
    username: mobile || actorId || "Echo",
    mobile,
    provider: json.provider,
  };
}

function isJwtIdentity(
  value: unknown,
): value is { sub?: string; mobile?: string; provider?: string } {
  return (
    isRecord(value) &&
    (value.sub === undefined || isString(value.sub)) &&
    (value.mobile === undefined || isString(value.mobile))
  );
}

function normalizeUserIdentity(
  incoming: Partial<User>,
  fallback?: Partial<User> | null,
  fallbackMobile?: string,
): User {
  const mobile = incoming.mobile || fallback?.mobile || fallbackMobile;
  const actorId = incoming.actor_id || fallback?.actor_id;
  const incomingUserId = !isPlaceholderUserId(incoming.user_id)
    ? incoming.user_id
    : undefined;
  const fallbackUserId = !isPlaceholderUserId(fallback?.user_id)
    ? fallback?.user_id
    : undefined;
  const userId =
    incomingUserId || actorId || fallbackUserId || mobile || ANONYMOUS_USER_ID;
  const fallbackUsername =
    fallback?.username && !isPlaceholderUsername(fallback.username)
      ? fallback.username
      : undefined;
  const displayName = incoming.display_name?.trim();
  const username =
    displayName && !isPlaceholderUsername(displayName)
      ? displayName
      : incoming.username && !isPlaceholderUsername(incoming.username)
        ? incoming.username
        : mobile ||
          incoming.email ||
          fallbackUsername ||
          incoming.username ||
          userId;

  return {
    ...fallback,
    ...incoming,
    user_id: userId,
    username,
    ...(actorId ? { actor_id: actorId } : {}),
    ...(mobile ? { mobile } : {}),
  };
}

interface AuthContextType {
  isLoading: boolean;
  isBackendStarting: boolean;
  authError: Error | null;
  authStatus: AuthStatus | null;
  user: User | null;
  isAuthenticated: boolean;
  login: (request: LoginRequest) => Promise<void>;
  /** Create a self-hosted install's owner account and sign it in. */
  setupOwner: (request: OwnerSetupRequest) => Promise<void>;
  emailLogin: (email: string, code: string) => Promise<void>;
  /** Sign the desktop owner in through the Electron shell. */
  desktopLogin: () => Promise<void>;
  /** Deprecated: guest mode is disabled when auth is enabled. */
  guestLogin: () => Promise<void>;
  register: (request: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
  startAccountFreeMode: () => void;
  refresh: () => Promise<void>;
  retryAuth: (options?: { quiet?: boolean }) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [isLoading, setIsLoading] = useState(true);
  const [isBackendStarting, setIsBackendStarting] = useState(false);
  const [authError, setAuthError] = useState<Error | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const initControllerRef = useRef<AbortController | null>(null);
  const initializedRef = useRef(false);
  const expiringRef = useRef(false);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const queryClient = useQueryClient();
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const sessionIdentity = user?.actor_id || user?.user_id || "signed-out";
  const previousSessionIdentity = useRef<string | null>(null);

  useEffect(() => {
    if (previousSessionIdentity.current === null) {
      previousSessionIdentity.current = sessionIdentity;
      return;
    }
    if (previousSessionIdentity.current === sessionIdentity) return;
    previousSessionIdentity.current = sessionIdentity;
    clearComposerFiles();
    clearComposerImageEntries();
    clearPendingNewSession();
    // Many legacy query keys predate actor scoping. Clear the shared client at
    // the auth boundary so desktop and standalone workbench cannot reuse
    // another actor's thread, artifact, or settings snapshot.
    queryClient.clear();
  }, [queryClient, sessionIdentity]);

  const isAuthenticated =
    !!user && !isPlaceholderUserId(user.user_id) && !user.is_guest;

  const initAuth = useCallback(async (options?: { quiet?: boolean }) => {
    const quiet = options?.quiet === true;
    initControllerRef.current?.abort();
    const controller = new AbortController();
    initControllerRef.current = controller;
    if (!quiet) {
      setIsLoading(true);
      setIsBackendStarting(false);
      setAuthError(null);
    }
    const token = getToken();
    const storedUser = getStoredUser();
    const tokenUser = userFromJwt(token);
    const localUser = storedUser || tokenUser;
    try {
      if (
        token === ACCOUNT_FREE_TOKEN &&
        storedUser &&
        !storedUser.is_guest &&
        storedUser.is_account_free
      ) {
        setUser(normalizeUserIdentity(storedUser));
        setAuthStatus({
          enabled: false,
          jwt_available: false,
          allow_registration: false,
          exempt_paths: [],
        });
        setAuthError(null);
        return;
      }
      if (token === GUEST_USER_ID || storedUser?.is_guest) {
        _clearTokens();
        setUser(null);
      } else if (
        token &&
        localUser &&
        !localUser.is_guest &&
        !needsDesktopSignIn(localUser)
      ) {
        setUser(normalizeUserIdentity(localUser, tokenUser));
      } else {
        setUser(null);
      }
      let status: AuthStatus;
      try {
        status = await getAuthStatusAfterStartup(controller.signal, () =>
          setIsBackendStarting(true),
        );
        setIsBackendStarting(false);
        setAuthStatus(status);
        setAuthError(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        setIsBackendStarting(false);
        const unavailable =
          error instanceof Error
            ? error
            : new Error("Authentication service is unavailable");
        swallow(unavailable);
        setAuthStatus(null);
        setAuthError(unavailable);
        setUser(null);
        return;
      }
      // A browser restart intentionally has no sessionStorage JWT.  The
      // HttpOnly cookie is the durable credential, so always ask the backend
      // for the current actor when authentication is enabled.
      // Signed out for sure (no session cookie and no stored bearer): asking
      // /api/auth/me would only log a 401 on the sign-in screen.
      const signedOut =
        (status.session_present === false ||
          status.credential_present === false) &&
        !token;
      const current =
        status.enabled && !signedOut
          ? await getMe()
              .then((currentUser) => ({ currentUser, error: null }))
              .catch((error: unknown) => ({ currentUser: null, error }))
          : { currentUser: null, error: null };
      if (controller.signal.aborted) return;
      if (current.currentUser) {
        if (needsDesktopSignIn(current.currentUser)) {
          setUser(null);
          _clearTokens();
          await logoutApi();
          return;
        }
        setUser(
          normalizeUserIdentity(current.currentUser, storedUser || tokenUser),
        );
      } else if (current.error) {
        swallow(current.error);
        const msg = current.error instanceof Error ? current.error.message : "";
        if (/401|Unauthorized/i.test(msg)) {
          _clearTokens();
          setUser(null);
        }
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      swallow(e);
    } finally {
      if (initControllerRef.current === controller) {
        initControllerRef.current = null;
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void initAuth();
    return () => {
      const controller = initControllerRef.current;
      initControllerRef.current = null;
      controller?.abort();
    };
  }, [initAuth]);

  useEffect(() => {
    const expire = () => {
      if (getToken() === ACCOUNT_FREE_TOKEN || expiringRef.current) return;
      expiringRef.current = true;
      clearComposerFiles();
      clearComposerImageEntries();
      clearPendingNewSession();
      _clearTokens();
      clearSharedRefreshAt();
      queryClient.clear();
      forgetDesktopSignIn();
      setUser(null);
      // HttpOnly cookies cannot be cleared from JavaScript.  The logout route
      // is deliberately callable even when the old JWT has expired.
      void fetch(`${getBackendBaseURL()}/api/auth/logout`, {
        method: "POST",
        credentials: "include",
      })
        .catch(() => undefined)
        .finally(() => {
          expiringRef.current = false;
        });
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, expire);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, expire);
  }, [queryClient]);

  const startSession = useCallback(
    (next: User) => {
      expiringRef.current = false;
      rememberDesktopSignIn(next);
      queryClient.clear();
      setUser(next);
      void getMe()
        .then((me) => {
          const sameAccount = (u: User) => u.actor_id || u.user_id;
          setUser((current) =>
            current && sameAccount(current) === sameAccount(me)
              ? normalizeUserIdentity(me, current)
              : current,
          );
        })
        .catch(swallow);
    },
    [queryClient],
  );

  const startLocalSession = useCallback(
    (response: LoginResponse) => {
      if (response.user) {
        clearComposerFiles();
        clearComposerImageEntries();
        clearPendingNewSession();
        const normalized = normalizeUserIdentity(response.user);
        if (response.access_token) {
          _writeToken(response.access_token, normalized);
        }
        startSession(normalized);
      }
    },
    [startSession],
  );

  const login = useCallback(
    async (request: LoginRequest) => {
      startLocalSession(await loginApi(request));
    },
    [startLocalSession],
  );

  const setupOwner = useCallback(
    async (request: OwnerSetupRequest) => {
      startLocalSession(await setupOwnerAccount(request));
    },
    [startLocalSession],
  );

  const emailLogin = useCallback(
    async (email: string, code: string) => {
      // oct 账号网关:邮箱验证码登录 → agent 自有会话 JWT
      const response = await octAuthApi.emailLogin(email, code);
      if (response.user) {
        clearComposerFiles();
        clearComposerImageEntries();
        clearPendingNewSession();
        const normalized = normalizeUserIdentity(
          looseBody(response.user, isUser),
          null,
          email,
        );
        if (response.access_token) {
          _writeToken(response.access_token, normalized);
        }
        startSession(normalized);
      }
    },
    [startSession],
  );

  const desktopLogin = useCallback(async () => {
    const owner = await desktopOwnerLogin();
    if (!owner) throw new Error("本机登录不可用");
    startSession(normalizeUserIdentity(owner));
  }, [startSession]);

  const guestLogin = useCallback(async () => {
    clearComposerFiles();
    clearComposerImageEntries();
    clearPendingNewSession();
    _clearTokens();
    setUser(null);
    throw new Error(t.auth.notLoggedIn);
  }, [t.auth.notLoggedIn]);

  const startAccountFreeMode = useCallback(() => {
    const accountFreeUser: User = {
      user_id: ACCOUNT_FREE_USER_ID,
      username: "免账号",
      provider: "account_free",
      is_account_free: true,
      is_active: true,
    };
    _writeToken(ACCOUNT_FREE_TOKEN, accountFreeUser);
    setAuthStatus({
      enabled: false,
      jwt_available: false,
      allow_registration: false,
      exempt_paths: [],
    });
    setAuthError(null);
    setUser(accountFreeUser);
  }, []);

  const register = useCallback(
    async (request: RegisterRequest) => {
      clearComposerFiles();
      clearComposerImageEntries();
      clearPendingNewSession();
      startSession(await registerApi(request));
    },
    [startSession],
  );

  const logout = useCallback(async () => {
    const actorScope =
      typeof currentActorScope === "function"
        ? currentActorScope(user)
        : "anonymous";
    await logoutApi();
    forgetDesktopSignIn();
    suppressDesktopAutoLogin();
    clearComposerFiles();
    clearComposerImageEntries();
    clearPendingNewSession();
    _clearTokens();
    clearSharedRefreshAt();
    queryClient.clear();
    clearComposerDrafts(actorScope);
    void import("@/components/workspace/collab/room-message-state")
      .then(({ clearRoomOutboxForScope }) =>
        clearRoomOutboxForScope(actorScope),
      )
      .catch(() => {});
    void clearReplayCacheForActor(actorScope).catch(() => {});
    void import("@/core/cache/workbench-snapshot-cache")
      .then(({ clearWorkbenchCacheForScope }) =>
        clearWorkbenchCacheForScope(actorScope),
      )
      .catch(() => {});
    clearWorkspaceWebShortcutsForScope(actorScope);
    setUser(null);
  }, [queryClient, user]);

  const refresh = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const task = (async () => {
      const response = await refreshToken();
      if (response?.user) {
        const normalized = normalizeUserIdentity(
          response.user,
          userRef.current,
        );
        if (response.access_token) {
          _writeToken(response.access_token, normalized);
        }
        setUser(normalized);
      } else if (response?.access_token && userRef.current) {
        _writeToken(response.access_token, userRef.current);
      }
      if (response?.access_token) {
        writeSharedRefreshAt(Date.now());
      }
    })();
    refreshInFlightRef.current = task;
    try {
      await task;
    } finally {
      if (refreshInFlightRef.current === task) {
        refreshInFlightRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    if (
      !isAuthenticated ||
      !authStatus?.enabled ||
      getToken() === ACCOUNT_FREE_TOKEN
    ) {
      return;
    }
    const leadMs = 5 * 60_000;
    const minDelayMs = 30_000;
    const fallbackMs = 20 * 60_000;
    const maxTimerDelayMs = 24 * 60 * 60_000;
    let cancelled = false;
    let lastRefreshAt = 0;
    let consecutiveStaleToken = 0;
    const computeDelay = () => {
      if (consecutiveStaleToken > 0) return fallbackMs;
      const expMs = jwtExpiryMs(getToken());
      if (expMs === null) return fallbackMs;
      return Math.min(
        maxTimerDelayMs,
        Math.max(minDelayMs, expMs - Date.now() - leadMs),
      );
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const runRefresh = async () => {
      if (cancelled) return;
      const now = Date.now();
      const sharedAt = readSharedRefreshAt();
      if (sharedAt > 0 && now >= sharedAt && now - sharedAt < minDelayMs) {
        lastRefreshAt = sharedAt;
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          void runRefresh();
        }, Math.max(1_000, minDelayMs - (now - sharedAt)));
        return;
      }
      const beforeToken = getToken();
      lastRefreshAt = now;
      writeSharedRefreshAt(now);
      await refresh().catch(swallow);
      if (cancelled) return;
      consecutiveStaleToken =
        getToken() === beforeToken ? consecutiveStaleToken + 1 : 0;
      schedule();
    };
    const schedule = () => {
      if (cancelled) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const expMs = jwtExpiryMs(getToken());
        if (expMs !== null && expMs - Date.now() > leadMs + minDelayMs) {
          schedule();
          return;
        }
        void runRefresh();
      }, computeDelay());
    };
    schedule();
    const onVisible = () => {
      if (cancelled || document.visibilityState !== "visible") return;
      const effectiveLastRefresh = Math.max(lastRefreshAt, readSharedRefreshAt());
      if (Date.now() - effectiveLastRefresh < minDelayMs) return;
      const expMs = jwtExpiryMs(getToken());
      if (expMs !== null && expMs - Date.now() <= 10 * 60_000) {
        void runRefresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authStatus?.enabled, isAuthenticated, refresh]);

  const value = useMemo(
    () => ({
      isLoading,
      isBackendStarting,
      authError,
      authStatus,
      user,
      isAuthenticated,
      login,
      setupOwner,
      emailLogin,
      desktopLogin,
      guestLogin,
      register,
      logout,
      startAccountFreeMode,
      refresh,
      retryAuth: initAuth,
    }),
    [
      isLoading,
      isBackendStarting,
      authError,
      authStatus,
      user,
      isAuthenticated,
      login,
      setupOwner,
      emailLogin,
      desktopLogin,
      guestLogin,
      register,
      logout,
      startAccountFreeMode,
      refresh,
      initAuth,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

/**
 * Read authentication when a reusable leaf component may render outside the
 * application shell (tests, stories, previews). Missing context means no
 * control-plane privileges; it must never grant guest access implicitly.
 */
export function useOptionalAuth() {
  return useContext(AuthContext);
}
