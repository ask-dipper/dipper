// Publish beside other changes to the same draft, and publish when the draft can't be cleared, plus
// who may restore a version that was shared differently.
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "bun:test";
import { git } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import { failed, fileIn, logOf } from "./client-repo.ts";
import {
  addTrend,
  commitOutside,
  draftsRepo,
  retitleMargin,
  salesCube,
  SALES,
} from "../test/drafts-repo.ts";

const fake = salesCube();

function pauseCubeCheck() {
  const checking = Promise.withResolvers<undefined>();
  const proceed = Promise.withResolvers<undefined>();
  const fetch = globalThis.fetch;
  const paused = vi.spyOn(globalThis, "fetch").mockImplementation(async (...args) => {
    if (typeof args[0] === "string" && args[0].startsWith(`${fake.cube.apiUrl}/meta`)) {
      checking.resolve(undefined);
      await proceed.promise;
    }
    return fetch(...args);
  });
  const resume = () => {
    proceed.resolve(undefined);
    paused.mockRestore();
  };
  onTestFinished(resume);
  return { checking: checking.promise, resume };
}

describe("publish beside other changes to the draft", () => {
  it("keeps a change that lands during a publish in the draft, on top of the published file", async () => {
    const store = memoryAppDrafts();
    const committing = Promise.withResolvers<undefined>();
    const continueCommit = Promise.withResolvers<undefined>();
    const repo = await draftsRepo(fake.cube, SALES, {
      ...store,
      async update(app, expected, next) {
        if (next?.sent !== undefined) {
          committing.resolve(undefined);
          await continueCommit.promise;
        }
        return store.update(app, expected, next);
      },
    });
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    const publish = repo.run("li@acme.com", "app.publish", { app: "sales" });
    await committing.promise;
    const edit = repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    continueCommit.resolve(undefined);
    const [published, edited] = await Promise.all([publish, edit]);
    expect(published).toMatchObject({ ok: true });
    expect(edited).toMatchObject({ ok: true });
    const text = await fileIn(repo.repoDir);
    expect(text).toContain("title: Cost of goods,");
    expect(text).not.toContain("id: trend");
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "sales" })).toMatchObject({
      ok: true,
      result: { drift: false, changes: [{ summary: "add Revenue trend" }] },
    });
  });

  it("lets drafts change while Cube is checking, and refuses to publish the old version", async () => {
    const repo = await draftsRepo(fake.cube);
    const other = join(repo.repoDir, "apps", "other");
    await mkdir(other);
    await writeFile(join(other, "app.yaml"), SALES.replace("id: sales", "id: other"));
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    const { version } = await repo.drafts.get("sales");

    const check = pauseCubeCheck();
    const publish = repo.run("li@acme.com", "app.publish", { app: "sales", version });
    try {
      await check.checking;
      const edit = async (app: string) =>
        repo.run("omar@acme.com", "app.edit", { app, ops: [addTrend] });
      const edited = await Promise.all([edit("other"), edit("sales")]);
      expect(edited.map(({ ok }) => ok)).toEqual([true, true]);
    } finally {
      check.resume();
    }
    expect(await publish).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await fileIn(repo.repoDir)).toBe(SALES);
  });

  it("refuses a draft that changed since the version the caller read, and publishes that version", async () => {
    const repo = await draftsRepo(fake.cube);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    const { version } = await repo.drafts.get("sales");
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    expect(await repo.run("li@acme.com", "app.publish", { app: "sales", version })).toEqual(
      failed(
        "conflict",
        "The draft of sales changed since you read it. Read it again with app.draft.get, then publish that version.",
      ),
    );
    expect(await fileIn(repo.repoDir)).toBe(SALES);
    const read = await repo.drafts.get("sales");
    expect(
      await repo.run("li@acme.com", "app.publish", { app: "sales", version: read.version }),
    ).toMatchObject({ ok: true });
    expect(await fileIn(repo.repoDir)).toContain("id: trend");
  });

  it("never publishes a change someone undid while it published", async () => {
    const repo = await draftsRepo(fake.cube);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    const change = (await repo.drafts.get("sales")).draft?.entries[0]?.id;
    const [published, undone] = await Promise.all([
      repo.run("li@acme.com", "app.publish", { app: "sales" }),
      repo.run("omar@acme.com", "app.draft.undo", { app: "sales", change }),
    ]);
    const text = await fileIn(repo.repoDir);
    const outcome = {
      undone: undone.ok,
      published: published.ok,
      changed: text.includes("title: Cost of goods,"),
      draftLeft: (await repo.drafts.get("sales")).draft !== undefined,
    };
    // An undo during validation can leave an empty draft and refuse the checked version.
    expect([
      { undone: true, published: false, changed: false, draftLeft: true },
      { undone: true, published: true, changed: false, draftLeft: false },
      { undone: false, published: true, changed: true, draftLeft: false },
    ]).toContainEqual(outcome);
  });
});

it("refuses a checked settings edit if the published text changed during validation", async () => {
  const repo = await draftsRepo(fake.cube);
  const check = pauseCubeCheck();
  const sharing = repo.run("li@acme.com", "app.set", {
    app: "sales",
    visibility: "restricted",
    groups: ["finance"],
    title: "Title from the checked edit",
  });
  try {
    await check.checking;
    expect(
      await repo.run("omar@acme.com", "app.set", { app: "sales", title: "New title" }),
    ).toMatchObject({ ok: true });
  } finally {
    check.resume();
  }
  expect(await sharing).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(await fileIn(repo.repoDir)).toContain("title: New title");
});

/** A memory store that fails to delete a draft while `failing` is set. */
function flakyStore(): AppDraftStore & { failing: boolean } {
  const store = memoryAppDrafts();
  return {
    failing: false,
    get: store.get,
    list: store.list,
    async update(app, expected, next) {
      if (next === null && this.failing) {
        throw new Error("The draft store is down.");
      }
      return store.update(app, expected, next);
    },
  };
}

describe("publish when the draft can't be cleared", () => {
  it("says it published but the draft remains, and clears that draft the next time it opens", async () => {
    const store = flakyStore();
    const repo = await draftsRepo(fake.cube, SALES, store);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    store.failing = true;
    expect(await repo.run("li@acme.com", "app.publish", { app: "sales" })).toMatchObject({
      ok: true,
      result: {
        message: "Weekly sales: change Margin",
        warning: "Published, but the draft remains: The draft store is down.",
      },
    });
    expect(await logOf(repo.repoDir)).toHaveLength(2);
    store.failing = false;
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "sales" })).toEqual(
      failed("not_found", "Weekly sales has no draft."),
    );
    expect(await store.get("sales")).toMatchObject({ draft: undefined });
  });

  it("clears a draft of added and removed components that publish couldn't clear", async () => {
    const store = flakyStore();
    const repo = await draftsRepo(fake.cube, SALES, store);
    const ops = [addTrend, { op: "component.remove", id: "margin" }];
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops });
    store.failing = true;
    await repo.run("li@acme.com", "app.publish", { app: "sales" });
    expect(await logOf(repo.repoDir)).toHaveLength(2);
    store.failing = false;
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "sales" })).toEqual(
      failed("not_found", "Weekly sales has no draft."),
    );
    expect(await store.get("sales")).toMatchObject({ draft: undefined });
  });

  it("clears that draft for a reader only once no change to the repo is running", async () => {
    const store = flakyStore();
    const repo = await draftsRepo(fake.cube, SALES, store);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    store.failing = true;
    await repo.run("li@acme.com", "app.publish", { app: "sales" });
    store.failing = false;
    let read: ReturnType<typeof repo.run> | undefined;
    await withWriteLock(repo.repoDir, async () => {
      read = repo.run("li@acme.com", "app.draft.get", { app: "sales" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await store.get("sales")).toHaveProperty("draft.app", "sales");
    });
    expect(await read).toEqual(failed("not_found", "Weekly sales has no draft."));
    expect(await store.get("sales")).toMatchObject({ draft: undefined });
  });

  it("keeps only the changes made after that publish", async () => {
    const store = flakyStore();
    const repo = await draftsRepo(fake.cube, SALES, store);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    store.failing = true;
    await repo.run("li@acme.com", "app.publish", { app: "sales" });
    store.failing = false;
    expect(
      await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [addTrend] }),
    ).toMatchObject({
      result: {
        drift: false,
        problems: [],
        changes: [{ by: "omar@acme.com", summary: "add Revenue trend" }],
      },
    });
  });

  it("leaves a draft that no publish noted, which publishes again without a commit", async () => {
    const store = flakyStore();
    const repo = await draftsRepo(fake.cube, SALES, store);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    store.failing = true;
    await repo.run("li@acme.com", "app.publish", { app: "sales" });
    store.failing = false;
    // As a draft stored before publish noted what it sent: the file holds it, and nothing says so.
    const { version, draft } = await store.get("sales");
    if (draft === undefined) {
      throw new Error("The draft is gone.");
    }
    const { sent, ...unnoted } = draft;
    expect(sent).toBeDefined();
    await store.update("sales", version, unnoted);
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "sales" })).toMatchObject({
      ok: true,
      result: { problems: [], changes: [{ summary: "change Cost of goods" }] },
    });
    expect(await repo.run("li@acme.com", "app.publish", { app: "sales" })).toMatchObject({
      ok: true,
    });
    expect(await logOf(repo.repoDir)).toHaveLength(2);
    expect(await store.get("sales")).toMatchObject({ draft: undefined });
  });
});

describe("publish when git refuses the commit", () => {
  it("keeps the draft, and publishes it once it is read again", async () => {
    const repo = await draftsRepo(fake.cube);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    const { version } = await repo.drafts.get("sales");
    const hook = join(repo.repoDir, ".git", "hooks", "pre-commit");
    await writeFile(hook, "#!/bin/sh\nexit 1\n");
    await chmod(hook, 0o755);
    const publish = { app: "sales", version };
    expect(await repo.run("li@acme.com", "app.publish", publish)).toEqual(
      failed(
        "upstream",
        "Git couldn't commit the change to apps/sales/app.yaml, so Dipper undid it.",
      ),
    );
    await rm(hook);
    expect(await fileIn(repo.repoDir)).toBe(SALES);
    // The refused publish noted what it sent, which changed the draft's version.
    expect(await repo.run("li@acme.com", "app.publish", publish)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    const read = await repo.run("li@acme.com", "app.draft.get", { app: "sales" });
    expect(read).toMatchObject({ result: { changes: [{ summary: "change Margin" }] } });
    const now = (await repo.drafts.get("sales")).version;
    expect(
      await repo.run("li@acme.com", "app.publish", { app: "sales", version: now }),
    ).toMatchObject({ ok: true });
    expect(await fileIn(repo.repoDir)).toContain("title: Cost of goods,");
  });
});

describe("app.restore_version", () => {
  it("lets only the owner and admins restore a version shared differently from now", async () => {
    const repo = await draftsRepo(fake.cube);
    const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
    await commitOutside(
      repo.repoDir,
      SALES.replace("groups: [finance] }", "groups: [finance, marketing] }"),
    );
    expect(
      await repo.run("omar@acme.com", "app.restore_version", { app: "sales", commit }),
    ).toEqual(
      failed(
        "forbidden",
        "That version was shared with different people, so only the app's owner and admins can restore it.",
      ),
    );
    expect(
      await repo.run("li@acme.com", "app.restore_version", { app: "sales", commit }),
    ).toMatchObject({ ok: true });
  });

  it("checks the lock before it reads the version", async () => {
    const locked = await draftsRepo(fake.cube, SALES.replace("owner:", "locked: true\nowner:"));
    expect(
      await locked.run("omar@acme.com", "app.restore_version", { app: "sales", commit: "abcdef0" }),
    ).toEqual(
      failed("forbidden", "Weekly sales is locked, so only its owner and admins can change it."),
    );
  });
});
