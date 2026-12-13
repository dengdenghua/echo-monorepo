import type { Browser, BrowserContext, Page } from "@playwright/test";

/** Use the normal login and its HttpOnly cookie for both the page and page.request. */
export async function workspacePerson(
  browser: Browser,
  baseURL: string,
  app: "ai" | "os",
  who: "owner" | "member",
): Promise<{ page: Page; context: BrowserContext; actor: string }> {
  const { origin, hostname, protocol } = new URL(baseURL);
  if (protocol !== "http:" || !["localhost", "127.0.0.1"].includes(hostname)) {
    throw new Error("Workspace test accounts require a local E2E origin");
  }
  const username = who === "member" ? "bob" : app === "os" ? "admin" : "owner";
  const password =
    who === "member"
      ? process.env.ECHO_E2E_MEMBER_PASSWORD
      : process.env.ECHO_E2E_OWNER_PASSWORD;
  if (app === "os" && !password) {
    throw new Error(
      "Run workspace-collab.spec.ts with the isolated full-stack configuration",
    );
  }
  const context = await browser.newContext({
    baseURL: origin,
    locale: "en-US",
  });
  try {
    const response = await context.request.post("/api/auth/local/login", {
      data: app === "os" ? { username, password } : { username },
      maxRedirects: 0,
    });
    if (!response.ok()) {
      throw new Error(
        `Workspace ${who} login failed with status ${response.status()}`,
      );
    }
    const auth = await response.json();
    const actor = `local:${username}`;
    if (!auth.success || auth.actor_id !== actor || !auth.access_token) {
      throw new Error(
        `Workspace ${who} login did not establish the expected identity`,
      );
    }
    // No global Authorization header: it would follow unrelated subresource
    // requests. AI also uses tab-local storage, OS uses only the server cookie.
    await context.addInitScript(
      ({ origin, session }) => {
        if (location.origin !== origin || window.top !== window) return;
        localStorage.setItem("echo_locale", "en-US");
        if (!session) return;
        sessionStorage.setItem("echo_auth_token", session.token);
        sessionStorage.setItem("echo_user", JSON.stringify(session.user));
        sessionStorage.setItem("echo_auth_ts", String(Date.now()));
      },
      {
        origin,
        session:
          app === "ai" ? { token: auth.access_token, user: auth.user } : null,
      },
    );
    const page = await context.newPage();
    return { page, context, actor };
  } catch (error) {
    await context.close();
    throw error;
  }
}
