import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import {
  expect,
  test as base,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { workspacePerson } from "./workspace-session";

type Person = Awaited<ReturnType<typeof workspacePerson>>;
interface Space {
  id: string;
  name: string;
  root: string;
}
type App = "ai" | "os";
const switcher = /^(Switch workspace|切换工作空间)$/;
const connect = /^(Connect folder or remote directory|连接文件夹或远程目录)$/;
const save = /^(Save|保存)$/;
const manage = /^(Members|成员|工作空间成员)$/;
const takeover = /^(Request takeover|请求接管)$/;
const editor = /^(Editor|编辑者)$/;
const reviewer = /^(Reviewer|审核者)$/;

async function localSpace(
  owner: Person,
  root: string,
  name: string,
): Promise<Space> {
  await mkdir(root, { recursive: true });
  const response = await owner.page.request.post("/api/workspaces", {
    data: {
      name,
      mount_type: "local",
      mount_target: root,
      mount_options: {},
      owner_id: owner.actor,
    },
  });
  expect(
    response.ok(),
    "create isolated workspace " + (await response.text()),
  ).toBeTruthy();
  const { workspace } = await response.json();
  expect(workspace.owner_id).toBe(owner.actor);
  return { id: workspace.id, root, name };
}

async function grant(
  owner: Person,
  space: Space,
  member: Person,
  role: "viewer" | "editor",
) {
  const response = await owner.page.request.post(
    "/api/workspaces/" + space.id + "/members",
    {
      data: { member_id: member.actor, role },
    },
  );
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function openSwitcher(page: Page) {
  await page.goto("/#/workspace/realtime/new?agent=general");
  const button = page.getByRole("button", { name: switcher });
  await expect(button).toBeVisible({ timeout: 30_000 });
  await button.click();
}

async function openSpace(person: Person, space: Space) {
  const { page } = person;
  await openSwitcher(page);
  const frames: string[] = [];
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/api/fs/workspaces/" + space.id + "/updates"))
      return;
    socket.on("framereceived", ({ payload }) => {
      const frame = JSON.parse(payload.toString());
      if (frame.workspace_id === space.id) frames.push(frame.type);
    });
  });
  await page
    .getByRole("button", {
      name: new RegExp("(Files and members|文件与成员) · " + space.name + "$"),
    })
    .click();
  const dialog = page.getByRole("dialog", { name: space.name, exact: true });
  await expect(dialog).toBeVisible();
  await expect.poll(() => frames).toContain("workspace:ready");
  await expect(
    dialog.getByRole("button", { name: "config.yaml", exact: true }),
  ).toBeVisible();
  return { dialog, frames };
}

async function lock(owner: Person, space: Space) {
  const response = await owner.page.request.post(
    "/api/workspaces/" + space.id + "/lease",
    {
      data: {
        holder_id: owner.actor,
        file_path: "config.yaml",
        ttl_seconds: 300,
        kind: "exclusive",
      },
    },
  );
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.screenshot({
    path: info.outputPath(name + ".png"),
    animations: "disabled",
  });
}

async function mountDialog(page: Page) {
  await openSwitcher(page);
  await page.getByRole("button", { name: connect }).click();
  const dialog = page.getByRole("dialog", { name: connect });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function saveMount(page: Page, name: string) {
  const dialog = page.getByRole("dialog", { name: connect });
  const created = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/workspaces") && r.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: /^(Create|创建)$/ }).click();
  const response = await created;
  expect(response.status()).toBe(200);
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: switcher }).click();
  await expect(
    page.getByRole("dialog").getByText(name, { exact: true }),
  ).toBeVisible();
  const result = await page.request.get("/api/workspaces");
  expect(result.ok()).toBeTruthy();
  const { workspaces } = await result.json();
  const matches = workspaces.filter((w: Space) => w.name === name);
  expect(matches).toHaveLength(1);
  return matches[0];
}

export function workspaceScenarios(app: App) {
  type Fixtures = {
    owner: Person;
    member: Person;
    space: Space;
    second: Space;
  };
  const test = base.extend<Fixtures>({
    owner: async ({ browser, baseURL }, use) => {
      if (!baseURL) throw new Error("Missing E2E base URL");
      const person = await workspacePerson(browser, baseURL, app, "owner");
      try {
        await use(person);
      } finally {
        await person.context.close();
      }
    },
    member: async ({ browser, baseURL }, use) => {
      if (!baseURL) throw new Error("Missing E2E base URL");
      const person = await workspacePerson(browser, baseURL, app, "member");
      try {
        await use(person);
      } finally {
        await person.context.close();
      }
    },
    second: async ({ owner }, use, info) => {
      const other = await localSpace(
        owner,
        info.outputPath("archive"),
        "Archive " + randomUUID().slice(0, 6),
      );
      await use(other);
    },
    space: async ({ owner, second }, use, info) => {
      expect(second.id).toBeTruthy();
      const space = await localSpace(
        owner,
        info.outputPath("project"),
        "Project " + randomUUID().slice(0, 6),
      );
      await writeFile(join(space.root, "config.yaml"), "state: original\r\n");
      await use(space);
    },
  });

  test.describe("Workspace registration via MountPointDialog", () => {
    test("register a local-mount workspace end-to-end", async ({
      owner,
      space,
    }, info) => {
      const { page } = owner;
      const root = info.outputPath("local-mount");
      await mkdir(root, { recursive: true });
      const name = "Local " + space.name;
      const dialog = await mountDialog(page);
      await dialog.locator("#workspace-name").fill(name);
      await dialog.locator("#workspace-path").fill(root);
      const deleted = page.waitForResponse(
        (r) =>
          r.url().includes("/api/workspaces/") &&
          r.request().method() === "DELETE",
      );
      await dialog
        .getByRole("button", { name: /^(Test connection|测试连接)$/ })
        .click();
      await expect(dialog.getByText(/Connection OK|连接正常/)).toBeVisible();
      expect((await deleted).ok()).toBeTruthy();
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await capture(page, info, "workspace-local");
      const saved = await saveMount(page, name);
      expect(saved.mount_target).toBe(root);
      expect(saved.mount_type).toBe("local");
    });

    test("register an S3-mount workspace with credentials", async ({
      owner,
      space,
    }, info) => {
      // Only the object store is a local protocol fixture. The UI, registry,
      // credential redaction, S3 adapter and SDK signing run unchanged.
      const { page } = owner;
      const access = "test-" + randomUUID();
      const secret = randomUUID();
      let requests = 0;
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (
          req.method !== "GET" ||
          url.pathname !== "/echo-test" ||
          url.searchParams.get("list-type") !== "2" ||
          !req.headers.authorization?.includes("Credential=" + access + "/")
        ) {
          res.writeHead(403).end();
          return;
        }
        requests++;
        res.setHeader("Content-Type", "application/xml");
        res.end(
          "<ListBucketResult><Name>echo-test</Name><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>",
        );
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      try {
        const address = server.address();
        if (!address || typeof address === "string")
          throw new Error("S3 fixture unavailable");
        const dialog = await mountDialog(page);
        await dialog.locator("#workspace-protocol").click();
        await page.getByRole("option", { name: "S3", exact: true }).click();
        await expect(
          dialog.getByText(
            /Credentials are sent to the backend only|凭据仅发送到后端/,
          ),
        ).toBeVisible();
        await expect(dialog.locator("#s3-secret")).toHaveAttribute(
          "type",
          "password",
        );
        const name = "S3 " + space.name;
        await dialog.locator("#workspace-name").fill(name);
        await dialog
          .locator("#s3-endpoint")
          .fill("http://127.0.0.1:" + address.port);
        await dialog.locator("#s3-bucket").fill("echo-test");
        await dialog.locator("#s3-region").fill("us-east-1");
        await capture(page, info, "workspace-s3");
        await dialog.locator("#s3-access").fill(access);
        await dialog.locator("#s3-secret").fill(secret);
        const saved = await saveMount(page, name);
        expect(saved.mount_type).toBe("s3");
        expect(requests).toBeGreaterThan(0);
        expect(saved.mount_options).toMatchObject({
          secret_key: null,
          access_key: null,
        });
        expect(JSON.stringify(saved)).not.toContain(secret);
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  async function checkRole(
    owner: Person,
    space: Space,
    member: Person,
    role: string,
  ) {
    const result = await owner.page.request.get(
      "/api/workspaces/" + space.id + "/members",
    );
    expect(result.ok()).toBeTruthy();
    expect((await result.json()).members).toContainEqual(
      expect.objectContaining({ member_id: member.actor, role }),
    );
  }
  const memberWrite = (page: Page) =>
    page.waitForResponse(
      (r) => r.url().endsWith("/members") && r.request().method() === "POST",
    );

  test.describe("Workspace member management", () => {
    test("owner can add members and change roles", async ({
      owner,
      member,
      space,
    }, info) => {
      const { page } = owner;
      const { dialog } = await openSpace(owner, space);
      await dialog.getByRole("button", { name: manage }).click();
      const add = /^(Add member|添加成员)$/;
      await dialog.getByRole("button", { name: add }).click();
      const form = page.getByRole("dialog", { name: add });
      await form.locator("#new-member-id").fill(member.actor);
      await form.locator("#new-member-role").click();
      await page.getByRole("option", { name: editor }).click();
      const added = memberWrite(page);
      await form.getByRole("button", { name: add }).click();
      expect((await added).ok()).toBeTruthy();
      await expect(form).toBeHidden();
      const row = dialog
        .getByRole("listitem")
        .filter({ hasText: member.actor });
      await expect(row.getByRole("combobox")).toHaveText(editor);
      await checkRole(owner, space, member, "editor");
      await row.getByRole("combobox").click();
      const changed = memberWrite(page);
      await page.getByRole("option", { name: reviewer }).click();
      expect((await changed).ok()).toBeTruthy();
      await expect(row.getByRole("combobox")).toHaveText(reviewer);
      await checkRole(owner, space, member, "reviewer");
      await capture(page, info, "workspace-members");
    });

    test("non-owner cannot change roles", async ({
      owner,
      member,
      space,
      second,
    }, info) => {
      await grant(owner, space, member, "editor");
      await grant(owner, second, member, "viewer");
      const { dialog } = await openSpace(member, space);
      await dialog.getByRole("button", { name: manage }).click();
      await expect(
        dialog.getByText(member.actor, { exact: true }),
      ).toBeVisible();
      await expect(dialog.getByText(editor)).toBeVisible();
      await expect(dialog.getByRole("combobox")).toHaveCount(0);
      await expect(
        dialog.getByRole("button", { name: /Add member|添加成员/ }),
      ).toHaveCount(0);
      const result = await member.page.request.post(
        "/api/workspaces/" + space.id + "/members",
        {
          data: { member_id: member.actor, role: "owner" },
        },
      );
      expect(result.status()).toBe(403);
      await checkRole(owner, space, member, "editor");
      await capture(member.page, info, "workspace-member-access");
    });
  });

  test.describe("File lease indicator", () => {
    test("locked file shows holder avatar + remaining time", async ({
      owner,
      space,
      second,
      member,
    }, info) => {
      await grant(owner, space, member, "editor");
      await grant(owner, second, member, "viewer");
      await lock(member, space);
      const { dialog } = await openSpace(owner, space);
      const row = dialog
        .getByRole("listitem")
        .filter({
          has: owner.page.getByRole("button", {
            name: "config.yaml",
            exact: true,
          }),
        });
      const indicator = row.getByRole("status", {
        name: new RegExp(member.actor),
      });
      await expect(indicator).toBeVisible();
      await expect(indicator.getByText("B", { exact: true })).toBeVisible();
      await expect(indicator).toContainText(/[1-9]\d*(s left| 秒)/);
      await indicator.hover();
      await expect(row.getByRole("button", { name: takeover })).toBeEnabled();
      await capture(owner.page, info, "workspace-lock");
    });
  });
  test.describe("Two-user collaboration", () => {
    test("file tree updates in real-time when the other user writes", async ({
      owner,
      space,
      second,
      member,
    }, info) => {
      await grant(owner, space, member, "editor");
      await grant(owner, second, member, "viewer");
      const watching = await openSpace(owner, space);
      const writing = await openSpace(member, space);
      const file = watching.dialog
        .getByRole("listitem")
        .filter({
          has: owner.page.getByRole("button", {
            name: "notes.md",
            exact: true,
          }),
        });
      await expect(file).toHaveCount(0);
      await writing.dialog
        .getByRole("button", { name: /^(New file|新建文件)$/ })
        .click();
      await writing.dialog
        .getByRole("textbox", { name: /File name|文件名/ })
        .fill("notes.md");
      await writing.dialog
        .getByRole("textbox", { name: /File contents|文件内容/ })
        .fill("Review complete");
      watching.frames.length = 0;
      const response = member.page.waitForResponse((r) =>
        r.url().endsWith("/api/fs/write"),
      );
      await writing.dialog.getByRole("button", { name: save }).click();
      expect((await response).ok()).toBeTruthy();
      await expect(file).toBeVisible({ timeout: 2_000 });
      expect(watching.frames).toContain("workspace:update");
      await expect(
        watching.dialog.getByText("notes.md.lock", { exact: true }),
      ).toHaveCount(0);
      await expect(
        file.getByRole("status", { name: new RegExp(member.actor) }),
      ).toBeVisible();
      expect(await readFile(join(space.root, "notes.md"), "utf8")).toBe(
        "Review complete",
      );
      await file.getByRole("button", { name: "notes.md" }).click();
      await expect(watching.dialog.getByRole("textbox")).toHaveValue(
        "Review complete",
      );
      await owner.page.bringToFront();
      await capture(owner.page, info, "workspace-live");
    });

    test("lease conflict shown when second user tries to write", async ({
      owner,
      space,
      second,
      member,
    }, info) => {
      await grant(owner, space, member, "editor");
      await grant(owner, second, member, "viewer");
      await lock(owner, space);
      const holding = await openSpace(owner, space);
      const { dialog } = await openSpace(member, space);
      await member.page.bringToFront();
      const row = dialog
        .getByRole("listitem")
        .filter({
          has: member.page.getByRole("button", {
            name: "config.yaml",
            exact: true,
          }),
        });
      await expect(
        row.getByRole("status", { name: new RegExp(owner.actor) }),
      ).toBeVisible();
      await row.getByRole("button", { name: /Edit anyway|尝试编辑/ }).click();
      const draft = dialog.getByRole("textbox");
      await expect(draft).toBeEditable();
      await draft.fill("state: reviewed\n");
      await member.page.setViewportSize({ width: 390, height: 844 });
      await expect(draft).toHaveValue("state: reviewed\n");
      await expect(draft).toBeEditable();
      const written = () =>
        member.page.waitForResponse((r) => r.url().endsWith("/api/fs/write"));
      const rejected = written();
      await dialog.getByRole("button", { name: save }).click();
      const result = await rejected;
      expect(result.status()).toBe(409);
      expect((await result.json()).detail).toMatchObject({
        error: "lease_conflict",
        holder_id: owner.actor,
      });
      await expect(dialog.getByRole("alert")).toContainText(owner.actor);
      await expect(dialog.getByRole("alert")).toContainText(/\d+(s left| 秒)/);
      expect(await readFile(join(space.root, "config.yaml"), "utf8")).toBe(
        "state: original\r\n",
      );
      await capture(member.page, info, "workspace-conflict");
      await member.page.setViewportSize({ width: 1280, height: 720 });
      await expect(draft).toHaveValue("state: reviewed\n");
      const requested = member.page.waitForResponse((r) =>
        r.url().endsWith("/takeover"),
      );
      await row.getByRole("button", { name: takeover }).click();
      expect((await requested).ok()).toBeTruthy();
      await owner.page.bringToFront();
      await expect(
        holding.dialog.getByRole("status").filter({ hasText: member.actor }),
      ).toBeVisible();
      await capture(owner.page, info, "workspace-takeover");
      await holding.dialog
        .getByRole("button", { name: /Release lock|释放编辑锁/ })
        .click();
      await member.page.bringToFront();
      await expect(row.getByRole("status")).toHaveCount(0);
      await expect(draft).toHaveValue("state: reviewed\n");
      const accepted = written();
      await dialog.getByRole("button", { name: save }).click();
      expect((await accepted).ok()).toBeTruthy();
      expect(await readFile(join(space.root, "config.yaml"), "utf8")).toBe(
        "state: reviewed\r\n",
      );
      await expect(
        holding.dialog.getByRole("status", { name: new RegExp(member.actor) }),
      ).toBeVisible();
    });
  });
  test.describe("ACL enforcement in UI", () => {
    test("viewer role sees read-only file tree", async ({
      owner,
      space,
      second,
      member,
    }, info) => {
      await grant(owner, space, member, "viewer");
      await grant(owner, second, member, "viewer");
      const { dialog } = await openSpace(member, space);
      await dialog.getByRole("button", { name: "config.yaml" }).click();
      const content = dialog.getByRole("textbox");
      await expect(content).toHaveValue("state: original\n");
      await expect(content).not.toBeEditable();
      await expect(
        dialog.getByRole("button", {
          name: /^(Edit|Save|Edit anyway|New file|编辑|保存|尝试编辑|新建文件)$/,
        }),
      ).toHaveCount(0);
      const result = await member.page.request.post("/api/fs/write", {
        data: { path: space.id + ":/config.yaml", content: "unapproved" },
      });
      expect(result.status()).toBe(403);
      expect((await result.json()).detail.error).toBe("write_requires_editor");
      expect(await readFile(join(space.root, "config.yaml"), "utf8")).toBe(
        "state: original\r\n",
      );
      await capture(member.page, info, "workspace-readonly");
      await member.page.setViewportSize({ width: 390, height: 844 });
      await expect(content).toBeVisible();
      await expect(content).toHaveValue("state: original\n");
      await expect(content).not.toBeEditable();
      await expect
        .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await capture(member.page, info, "workspace-readonly-mobile");
    });
  });
}
