import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect } from "@playwright/test";
import { preview } from "vite";

import { digest, freePort, host } from "./local-inference.mjs";
import { signIn, withSession } from "./local-session.mjs";

// Two independent user logins. Only the receiving browser loses connectivity.
// The original, approved download is the reference for both endpoints.
export async function exerciseHandoff({
  dist,
  receiver,
  webReceiver = false,
  screens,
  browser,
  origin,
  page,
  get,
  approved,
  record,
  post,
  restart,
  mark,
}) {
  const root = fileURLToPath(
    new URL("../../echo-os-desktop/", import.meta.url),
  );
  const port = receiver ? undefined : await freePort();
  const tvOrigin = new URL(origin);
  if (port) tvOrigin.port = String(port);
  const web = receiver
    ? undefined
    : await preview({
        root,
        envFile: false,
        build: { outDir: dist },
        preview: { host, port, strictPort: true, open: false },
      });
  const result = {
    ...(webReceiver
      ? { via: "browser-link" }
      : {
          via: "OS",
          osEntrySha256: digest(fs.readFileSync(path.join(dist, "index.html"))),
        }),
    checkSha256: digest(fs.readFileSync(fileURLToPath(import.meta.url))),
    independentBrowserContexts: true,
    physicalReceiver: false,
  };
  const timeout = 18000;
  let deliveredPath;
  const ai = (label) => record.getByTestId("comparison-" + label);
  const status = ai("tv-status");
  try {
    await page.setViewportSize({ width: 1280, height: 850 });
    await ai("send-tv").click();
    const address = webReceiver
      ? await ai("tv-address").innerText()
      : undefined;
    if (webReceiver) assert.equal(address, origin + "/#/receive-report");
    await withSession(
      browser,
      origin,
      "owner",
      "new",
      async (tv, oldLogin) => {
        assert.notEqual(tv.context(), page.context());
        const control = (label) => tv.getByTestId("tv-report-" + label);
        tv.setDefaultTimeout(timeout);
        await tv.setViewportSize({ width: 1440, height: 900 });
        mark("receiver-login");
        if (webReceiver) {
          await expect(control("code")).toHaveCount(0);
          await expect(control("dialog")).toHaveCount(0);
          await expect(control("receive")).toBeFocused();
          await tv.keyboard.press("Enter");
        } else {
          await tv.goto((receiver || tvOrigin.origin) + "/#/tv");
          await control("receive").click();
        }
        const code = control("code");
        await expect(code).toBeVisible({ timeout });
        const secret = (await code.textContent()).trim();
        assert.ok(/^[A-F0-9]{12}$/.test(secret), "Expected a new pairing code");

        if (webReceiver) {
          await expect(control("close")).toBeFocused();
          await tv.keyboard.press("ArrowUp");
          await expect(control("refresh")).toBeFocused();
        }
        mark("receiver-offline");
        await tv.context().setOffline(true);
        try {
          assert.equal(await tv.evaluate(() => navigator.onLine), false);
          const [failure] = await Promise.all([
            tv.waitForEvent("requestfailed", {
              predicate: (r) =>
                new URL(r.url()).pathname === "/api/comparison-handoffs/inbox",
            }),
            webReceiver
              ? tv.keyboard.press("Enter")
              : control("refresh").click(),
          ]);
          assert.ok(failure.failure());
          result.offlineRequestFailed = true;
          await ai("tv-code").fill(secret);
          const sent = await post(page, "handoffs", ai("tv-send"));
          deliveredPath = sent.path;
          assert.equal(sent.row.report_sha256, approved.report_sha256);
          assert.equal(sent.row.comparison_id, approved.id);
          assert.equal(sent.row.fingerprint, approved.fingerprint);
          assert.equal(sent.row.status, "sent");
          await expect(status).toHaveAttribute("data-status", "sent", {
            timeout,
          });
          await expect(status).toHaveAttribute("data-id", sent.row.id);
          mark("restart-with-undelivered-report");
          await restart();
          const snapshot = await get(sent.path);
          assert.equal(snapshot.status(), 200);
          assert.deepEqual((await snapshot.json()).items, [sent.row]);
          result.pendingSurvivedRestart = true;
          result.idSha256 = digest(sent.row.id);
        } finally {
          await tv.context().setOffline(false);
        }

        mark("receive-and-verify");
        await expect.poll(() => tv.evaluate(() => navigator.onLine)).toBe(true);
        if (webReceiver) {
          await expect(control("refresh")).toBeFocused();
          await tv.keyboard.press("Enter");
        } else await control("refresh").click();
        await expect(control("item")).toHaveCount(1, { timeout });
        await expect(code).toHaveCount(0, { timeout });
        const id = await control("item").getAttribute("data-id");
        assert.equal(digest(id), result.idSha256);
        if (webReceiver) {
          await expect(control("refresh")).toBeFocused();
          await tv.keyboard.press("ArrowDown");
          await expect(control("close")).toBeFocused();
          await tv.keyboard.press("ArrowDown");
          await tv.keyboard.press("ArrowDown");
          await expect(control("open")).toBeFocused();
          await tv.keyboard.press("Enter");
        } else await control("open").click();
        await expect(control("content")).toBeVisible({ timeout });
        await expect(control("result")).toContainText("A − B = -37");
        await expect(control("result")).toBeInViewport();
        result.displayedSha256 = digest(await control("content").textContent());
        assert.equal(result.displayedSha256, approved.report_sha256);
        await expect(control("confirm")).toBeEnabled({ timeout });
        await expect(status).toHaveAttribute("data-status", "sent");
        assert.equal(
          (await (await get(deliveredPath)).json()).items[0].status,
          "sent",
        );
        result.openDidNotConfirm = true;
        if (screens)
          await tv.screenshot({
            path: path.join(screens, "tv-reading.png"),
            animations: "disabled",
          });
        mark("explicit-acknowledgement");
        if (webReceiver) {
          await expect(control("content")).toBeFocused();
          await tv.keyboard.press("ArrowRight");
          await tv.keyboard.press("ArrowRight");
          await expect(control("confirm")).toBeFocused();
        }
        const ack = await post(
          tv,
          "acknowledge",
          webReceiver
            ? {
                click: () => tv.keyboard.press("Enter"),
              }
            : control("confirm"),
        );
        assert.equal(ack.row.id, id);
        assert.ok(ack.row.acknowledged_at);
        await expect(control("confirmed")).toBeVisible({ timeout });
        await ai("tv-refresh").click();
        await expect(status).toHaveAttribute("data-status", "confirmed", {
          timeout,
        });
        assert.deepEqual((await (await get(deliveredPath)).json()).items, [
          ack.row,
        ]);
        result.senderSawAcknowledgement = true;
        if (screens) {
          await tv.screenshot({
            path: path.join(screens, "tv-confirmed.png"),
            animations: "disabled",
          });
          await status.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(screens, "ai-confirmed.png"),
            animations: "disabled",
          });
        }
        if (webReceiver) {
          mark("receiver-sign-out");
          await expect(control("back")).toBeFocused();
          await tv.keyboard.press("Escape");
          await expect(control("content")).toHaveCount(0);
          await expect(control("close")).toBeFocused();
          await tv.keyboard.press("Escape");
          await expect(control("receive")).toBeFocused();
          await tv.keyboard.press("ArrowDown");
          await expect(
            tv.getByRole("button", { name: "退出登录", exact: true }),
          ).toBeFocused();
          await tv.keyboard.press("Enter");
          await tv.locator("#local-username").waitFor({ timeout });
          const url = "/api/comparison-handoffs/" + id + "/report";
          const retired = await oldLogin(url);
          assert.ok(
            [401, 403].includes(retired.status()),
            "Old receiver login must be revoked",
          );
          const visitor = await signIn(tv, "visitor");
          await control("receive").click();
          await expect(control("code")).toBeVisible({ timeout });
          await expect(control("item")).toHaveCount(0);
          const token = (await visitor.json()).access_token;
          const denied = await tv.request.get(new URL(url, origin).href, {
            maxRedirects: 0,
            headers: token ? { Authorization: "Bearer " + token } : {},
          });
          assert.equal(denied.status(), 404);
          result.previousLoginRevoked = true;
          result.changedAccountIsolated = true;
          result.keyboardNavigation = true;
        } else await control("close").click();
      },
      "zh-CN",
      address,
    );
    return result;
  } finally {
    await web?.close();
  }
}
