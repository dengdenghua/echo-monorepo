import { getBackendBaseURL } from "@/core/config";
import { useOptionalAuth } from "@/providers/AuthProvider";

// Personal task lists, drafts and local dismissals must follow the selected account.
export function useAssistantScope(resource: string) {
  const auth = useOptionalAuth();
  const baseURL = getBackendBaseURL();
  const account = auth?.isLoading
    ? "auth-loading"
    : auth?.user?.actor_id ||
      auth?.user?.user_id ||
      (auth?.authStatus?.enabled ? "signed-out" : "local");
  return {
    baseURL,
    queryKey: [resource, baseURL, auth?.user?.provider ?? "", account] as const,
    available:
      !auth?.isLoading &&
      (!auth?.authStatus?.enabled || !!auth?.isAuthenticated),
  };
}
