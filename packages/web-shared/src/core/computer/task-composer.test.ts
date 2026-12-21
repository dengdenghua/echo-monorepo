import { afterEach, describe, expect, test, vi } from "vitest";
import {
  loadComposerDraft,
  NEW_THREAD_DRAFT_KEY,
  saveComposerDraft,
} from "@/core/threads/composer-draft";
import { computerDraftKey, prepareComputerComposer } from "./task-composer";

vi.mock("@/core/auth/api", () => ({ currentActorScope: () => "test-owner" }));

const goal = "https://source.test/report/ 排出海拔最高的 3 座山峰。";
const toKey = (route: string) =>
  computerDraftKey(new URL(route, "https://local.test").searchParams);

describe("computer task to Eve draft", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("uses a fresh scoped key and never puts prompt text or authority in the URL", () => {
    saveComposerDraft(NEW_THREAD_DRAFT_KEY, "unfinished", "test-owner");
    const first = prepareComputerComposer(goal)!;
    const other = prepareComputerComposer(goal)!;
    expect(first).toMatch(
      /^\/workspace\/realtime\/new\?agent=eve&computer_draft=[0-9a-f]{32}$/,
    );
    expect(first).not.toBe(other);
    expect(toKey(first)).toMatch(/^computer:[0-9a-f]{32}$/);
    expect(loadComposerDraft(toKey(first), "test-owner")).toBe(goal);
    expect(loadComposerDraft(toKey(first), "different")).toBeNull();
    expect(loadComposerDraft(NEW_THREAD_DRAFT_KEY, "test-owner")).toBe(
      "unfinished",
    );
  });

  test("fails closed when a draft cannot be stored", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    });
    expect(prepareComputerComposer(goal)).toBeNull();
    expect(prepareComputerComposer(" ")).toBeNull();
    expect(prepareComputerComposer("文".repeat(1501))).toBeNull();
  });

  test("cannot select arbitrary drafts or collide with an existing prompt or team", () => {
    const route = prepareComputerComposer(goal)!;
    for (const tail of [
      "&prompt=old",
      "&welcome_team=t",
      "&embedded=design",
      "&computer_draft=1",
    ]) {
      expect(toKey(route + tail)).toBeUndefined();
    }
    expect(toKey(route.replace("agent=eve", "agent=other"))).toBeUndefined();
    for (const raw of ["__new__", "team:example", "other", "0".repeat(33)])
      expect(
        computerDraftKey(
          new URLSearchParams({ agent: "eve", computer_draft: raw }),
        ),
      ).toBeUndefined();
  });
});
