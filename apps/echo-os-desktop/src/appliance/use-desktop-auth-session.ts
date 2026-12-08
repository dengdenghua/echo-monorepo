import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  ApplianceAuthStatusError,
  fetchApplianceAuthStatus,
  type ApplianceAuthStatus,
} from "@/appliance/auth";

export interface UseDesktopAuthSessionOptions {
  authLoading: boolean;
  authError: Error | null;
  authStatus: { enabled?: boolean } | null | undefined;
  isAuthenticated: boolean;
  retryAuth: () => Promise<unknown>;
}

export function useDesktopAuthSession({
  authLoading,
  authError,
  authStatus,
  isAuthenticated,
  retryAuth,
}: UseDesktopAuthSessionOptions) {
  // Appliance 单用户认证门：null=检测中, true=放行（无需认证或已登录）,
  // false=需登录。仅 NAS appliance 形态会要求认证（后端 ECHO_APPLIANCE=1）。
  const [applianceAuthed, setApplianceAuthed] = useState<boolean | null>(null);
  const [applianceAuthRequired, setApplianceAuthRequired] = useState<
    boolean | null
  >(null);
  const [appliancePasswordRequired, setAppliancePasswordRequired] =
    useState<boolean>(true);
  const [applianceRole, setApplianceRole] =
    useState<ApplianceAuthStatus["role"]>(null);
  const [applianceAuthError, setApplianceAuthError] = useState<Error | null>(
    null,
  );
  const [applianceAuthProbe, setApplianceAuthProbe] = useState(0);

  useEffect(() => {
    if (authLoading || authError) {
      setApplianceAuthRequired(null);
      setApplianceAuthed(null);
      setApplianceRole(null);
      setApplianceAuthError(null);
      return;
    }

    let alive = true;
    fetchApplianceAuthStatus()
      .then((s) => {
        if (!alive) return;
        setApplianceAuthRequired(s.authRequired);
        setAppliancePasswordRequired(s.passwordRequired !== false);
        setApplianceAuthed(!s.authRequired || s.authenticated);
        setApplianceRole(s.role);
        setApplianceAuthError(null);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        // 非 appliance 的开发母体没有此接口；仅明确的 404 可以放行。
        if (error instanceof ApplianceAuthStatusError && error.status === 404) {
          setApplianceAuthRequired(false);
          setApplianceAuthed(true);
          setApplianceRole("operator");
          setApplianceAuthError(null);
          return;
        }
        setApplianceAuthRequired(null);
        setApplianceAuthed(null);
        setApplianceRole(null);
        setApplianceAuthError(
          error instanceof Error ? error : new Error("无法确认 appliance 会话"),
        );
      });
    return () => {
      alive = false;
    };
  }, [applianceAuthProbe, authError, authLoading]);

  // The OS session is the single authentication boundary. If its backend
  // identity expires while the desktop is open, return to the system login
  // screen instead of letting an embedded workbench render another login.
  useEffect(() => {
    if (authLoading || applianceAuthRequired !== true || !authStatus?.enabled)
      return;
    setApplianceAuthed(isAuthenticated);
  }, [applianceAuthRequired, authLoading, authStatus?.enabled, isAuthenticated]);

  const retryDesktopAuth = useCallback(() => {
    setApplianceAuthError(null);
    setApplianceAuthed(null);
    void retryAuth().finally(() => {
      setApplianceAuthProbe((current) => current + 1);
    });
  }, [retryAuth]);

  const handleLoginSuccess = useCallback(() => {
    void retryAuth()
      .then(() => fetchApplianceAuthStatus())
      .then((status) => {
        setApplianceAuthRequired(status.authRequired);
        setAppliancePasswordRequired(status.passwordRequired !== false);
        setApplianceRole(status.role);
        setApplianceAuthed(!status.authRequired || status.authenticated);
      })
      .catch(() => {
        setApplianceAuthRequired(true);
        setApplianceRole(null);
        setApplianceAuthed(false);
        toast.error("登录成功，但无法确认当前账号权限");
      });
  }, [retryAuth]);

  const markSignedOut = useCallback(() => {
    setApplianceRole(null);
    setApplianceAuthed(false);
  }, []);

  return {
    applianceAuthed,
    applianceAuthRequired,
    appliancePasswordRequired,
    applianceRole,
    applianceAuthError,
    retryDesktopAuth,
    handleLoginSuccess,
    markSignedOut,
  };
}
