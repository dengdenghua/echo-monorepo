import assert from "node:assert/strict";
import { host } from "./local-inference.mjs";

export async function signIn(page, username) {
  await page.locator("#local-username").fill(username, { timeout: 18000 });
  const [login] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/auth/local/login" &&
        r.request().method() === "POST",
    ),
    page.locator("form:has(#local-username) button[type=submit]").click(),
  ]);
  assert.ok(
    login.ok() && (await login.json()).actor_id === "local:" + username,
    "Login identity mismatch",
  );
  return login;
}

export async function withSession(
  browser,
  origin,
  username,
  id,
  inspect,
  locale,
  receiverAddress,
) {
  const context = await browser.newContext({
    baseURL: origin,
    locale,
    serviceWorkers: "block",
  });
  try {
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return ["localhost", host].includes(url.hostname)
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    await page.addInitScript((name) => {
      localStorage.setItem("echo:execution-engine-last:local:" + name, "echo");
    }, username);
    const target = origin + "/#/workspace/realtime/" + encodeURIComponent(id);
    if (receiverAddress) {
      assert.equal(receiverAddress, origin + "/#/receive-report");
    }
    await page.goto(receiverAddress || target);
    const login = await signIn(page, username);
    if (receiverAddress) {
      await page.getByTestId("tv-report-receive").waitFor({ timeout: 30000 });
      assert.equal(page.url(), receiverAddress);
    } else {
      await page
        .getByTestId("chat-composer-input")
        .first()
        .waitFor({ timeout: 30000 });
      if (!page.url().includes("/realtime/" + id)) await page.goto(target);
      await page.keyboard.press("Escape");
    }
    // Keep the browser's local login scoped to this isolated context.
    // Some test browsers omit secure cookies on numeric loopback addresses.
    const token = (await login.json()).access_token;
    await inspect(page, (path) => {
      const url = new URL(path, origin);
      assert.equal(url.origin, new URL(origin).origin);
      assert.ok(url.pathname.startsWith("/api/"));
      return page.request.get(url.href, {
        maxRedirects: 0,
        headers: token ? { Authorization: "Bearer " + token } : {},
      });
    });
  } finally {
    await context.close();
  }
}
