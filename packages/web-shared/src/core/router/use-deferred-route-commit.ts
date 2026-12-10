import { useCallback, useRef } from "react";
import { prepareFollowupRouteCommit } from "../threads/task-interaction";
import { useHref, useLocation, useNavigate } from "react-router-dom";

/**
 * Stage a route while work is live, then commit it at a terminal boundary.
 *
 * Hash-router navigation remounts the realtime page and closes its WebSocket.
 * Keep the live component mounted. Once the server acknowledges the turn,
 * the browser history entry can already point a reload at the saved thread.
 */
export function useDeferredRouteCommit(threadId?: string) {
  const navigate = useNavigate();
  const location = useLocation();
  const currentHref = useHref(location);
  const pendingRouteRef = useRef<string | null>(null);

  const stageRoute = useCallback((path: string) => {
    pendingRouteRef.current = path;
    const current = new URL(currentHref, window.location.href);
    if (
      current.hash.startsWith("#/") &&
      current.href === window.location.href &&
      current.hash !== `#${path}`
    ) {
      current.hash = path;
      // replaceState emits no navigation event. The terminal navigate below
      // still commits React Router state and hands off the active queue.
      window.history.replaceState(window.history.state, "", current);
    }
  }, [currentHref]);

  const commitRoute = useCallback(() => {
    const path = pendingRouteRef.current;
    pendingRouteRef.current = null;
    if (path) {
      if (threadId) prepareFollowupRouteCommit(threadId);
      void navigate(path, { replace: true });
    }
  }, [navigate, threadId]);

  return { stageRoute, commitRoute };
}
