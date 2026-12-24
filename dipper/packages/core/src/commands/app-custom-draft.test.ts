// What a custom app's draft does when a publish is cut short, when its published files change
// under it, and when its code doesn't compile (concept/edit-lifecycle.md).
import { beforeEach, describe, expect, it } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { DraftView, Published, type AppDraftStore } from "../apps/drafts/schema.ts";
import type { CustomBundler } from "../apps/custom/bundler.ts";
import { CommandError } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { commitFiles, git } from "../repo/git.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { failed } from "./client-repo.ts";

const fake = salesCube();
const OMAR = "omar@acme.com";
const NO_DRAFT = failed("not_found", "CRM has no draft.");
const page = (text: string) => ({
  "src/App.tsx": `export default function App() { return <main>${text}</main>; }\n`,
});

/** A draft store whose next delete fails, as when its database is away for a moment. */
function flakyDrafts(): { readonly drafts: AppDraftStore; readonly failNextDelete: () => void } {
  const drafts = memoryAppDrafts();
  let failing = false;
  return {
    drafts: {
      ...drafts,
      update: async (id, version, next) => {
        if (next === null && failing) {
          failing = false;
          throw new Error("disk full");
        }
        return drafts.update(id, version, next);
      },
    },
    failNextDelete: () => {
      failing = true;
    },
  };
}

let repo: DraftsRepo;
let flaky: ReturnType<typeof flakyDrafts>;

const run = async (name: string, input: object = {}) =>
  repo.run(OMAR, name, { app: "crm", ...input });
const create = async () => run("app.custom.create", { title: "CRM", files: page("one") });
const edit = async (text: string) => run("app.custom.edit", { files: page(text) });
const view = async () => answer(DraftView, await run("app.draft.get"));

async function published(): Promise<void> {
  expect(await create()).toMatchObject({ ok: true });
  expect(await run("app.publish")).toMatchObject({ ok: true });
}

beforeEach(async () => {
  flaky = flakyDrafts();
  repo = await draftsRepo(fake.cube, undefined, flaky.drafts);
});

describe("a draft its own publish left behind", () => {
  const leftBehind = async () => {
    flaky.failNextDelete();
    expect(await run("app.publish")).toMatchObject({
      ok: true,
      result: { warning: "Published, but the draft remains: disk full" },
    });
  };

  it("clears itself the next time it opens", async () => {
    await published();
    await edit("two");
    await leftBehind();
    expect(await run("app.draft.get")).toEqual(NO_DRAFT);
    expect((await repo.drafts.get("crm")).draft).toBeUndefined();
  });

  it("clears itself after an app's first publish too", async () => {
    await create();
    await leftBehind();
    expect(await run("app.draft.get")).toEqual(NO_DRAFT);
  });

  it("gives way to a new edit, which publishes", async () => {
    await published();
    await edit("two");
    await leftBehind();
    expect(await edit("three")).toMatchObject({ ok: true, result: { drift: false } });
    expect(await run("app.publish")).toMatchObject({ ok: true });
  });

  it("stays when the commit failed, with nothing published", async () => {
    await published();
    await edit("two");
    // Git refuses the commit while another process holds its index.
    const lock = join(repo.repoDir, ".git/index.lock");
    await Bun.write(lock, "");
    const refused = await run("app.publish").catch(String);
    expect(refused).not.toMatchObject({ ok: true });
    await rm(lock);
    expect((await repo.drafts.get("crm")).draft?.sent).toBeDefined();
    expect((await view()).changes).toHaveLength(1);
    await edit("three");
    expect((await repo.drafts.get("crm")).draft?.sent).toBeUndefined();
    expect(await run("app.publish")).toMatchObject({ ok: true });
  });
});

describe("scratch rows that can't be cleared", () => {
  const away: CustomAppStateStore = {
    ...memoryCustomState(),
    clearDraftScope: async () => Promise.reject(new Error("db away")),
  };
  const whileAway = async (name: string) =>
    runCommand(name, { app: "crm" }, { ...repo.as(OMAR), customState: away });

  it("leave a publish done, with a warning, and the draft clears later", async () => {
    await published();
    await edit("two");
    expect(await whileAway("app.publish")).toMatchObject({
      ok: true,
      result: { warning: "Published, but the draft remains: db away" },
    });
    expect(await git(repo.repoDir, ["show", "HEAD:apps/crm/src/App.tsx"])).toContain("two");
    expect(await run("app.draft.get")).toEqual(NO_DRAFT);
  });

  it("leave a discarded draft to discard again", async () => {
    await published();
    await edit("two");
    expect(await whileAway("app.discard").catch(String)).toBe("Error: db away");
    expect((await view()).changes).toHaveLength(1);
    expect(await run("app.discard")).toMatchObject({ ok: true });
  });
});

describe("a draft whose app was taken or removed outside it", () => {
  const FILES = ["apps/crm/app.yaml", "apps/crm/src/App.tsx"];
  const commit = async () =>
    commitFiles(repo.repoDir, FILES, { author: "li@acme.com", message: "Outside" });
  const refusedFor = async (problem: string) => {
    expect((await view()).problems).toEqual([problem]);
    expect(await run("app.publish")).toEqual(
      failed("invalid_input", `The draft can't be published: ${problem}`),
    );
    expect(await run("app.discard")).toMatchObject({ ok: true });
  };

  it("won't replace an app someone else published under its id", async () => {
    await create();
    const theirs = `id: crm
title: Theirs
owner: li@acme.com
access: { visibility: workspace }
custom: { version: 1, runtime: v1, entry: src/App.tsx, capabilities: {} }
layout: []
`;
    await mkdir(join(repo.repoDir, "apps/crm/src"), { recursive: true });
    await Bun.write(join(repo.repoDir, "apps/crm/app.yaml"), theirs);
    await Bun.write(join(repo.repoDir, "apps/crm/src/App.tsx"), page("theirs")["src/App.tsx"]);
    await commit();
    await refusedFor("Someone published an app crm meanwhile.");
    expect(await Bun.file(join(repo.repoDir, "apps/crm/app.yaml")).text()).toBe(theirs);
  });

  it("won't bring back an app that was removed", async () => {
    await published();
    await edit("two");
    await rm(join(repo.repoDir, "apps/crm"), { recursive: true });
    await commit();
    await refusedFor("The published app's file was removed, so the draft can't be published.");
    expect(await Bun.file(join(repo.repoDir, "apps/crm/app.yaml")).exists()).toBe(false);
  });
});

describe("publishing code", () => {
  const publishWith = async (bundleCustomApp?: CustomBundler) =>
    runCommand("app.publish", { app: "crm" }, { ...repo.as(OMAR), bundleCustomApp });

  it("refuses code that doesn't compile, and commits nothing", async () => {
    await create();
    const head = await git(repo.repoDir, ["rev-parse", "HEAD"]);
    const broken: CustomBundler = async () =>
      Promise.reject(new CommandError("invalid_input", "src/App.tsx:1 syntax error"));
    expect(await publishWith(broken)).toEqual(
      failed("invalid_input", "The draft can't be published: src/App.tsx:1 syntax error"),
    );
    expect(await git(repo.repoDir, ["rev-parse", "HEAD"])).toBe(head);
  });

  it("says when nothing here could compile it, beside who can see the app", async () => {
    await create();
    const result = answer(Published, await publishWith());
    expect(result.note).toContain("Only the owner and admins can see this app.");
    expect(result.note).toContain("wasn't compiled");
  });

  it("says nothing of compiling once it compiled", async () => {
    await create();
    const result = answer(
      Published,
      await publishWith(async () => Promise.resolve({ code: "", hash: "x" })),
    );
    expect(result.note).not.toContain("compile");
  });
});

describe("shared tables", () => {
  const table = (stage: string) => ({
    capabilities: { tables: ["notes"] },
    files: {
      ...page("notes"),
      "tables/notes.yaml": `name: notes\ncolumns:\n  - { name: stage, type: text, ${stage} }\n`,
    },
  });

  it("publish again after restoring a version from before a column allowed more values", async () => {
    await run("app.custom.create", { title: "CRM", ...table("enum: [new, won]") });
    await run("app.publish");
    const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
    await run("app.custom.edit", table("enum: [new, won, lost]"));
    await run("app.publish");
    const restored = answer(DraftView, await run("app.restore_version", { commit }));
    expect(restored.problems).toEqual([]);
    expect(await run("app.publish")).toMatchObject({ ok: true });
  });

  it.each([
    ["enum: [new, won], default: outreach", "Column stage must be one of: new, won."],
    ["default: 3", "Column stage must be a valid text."],
    ["required: true, default: null", "Column stage is required."],
  ])("refuse a default the column wouldn't take: %s", async (stage, reason) => {
    await run("app.custom.create", { title: "CRM", ...table(stage) });
    expect((await view()).problems).toEqual([
      `tables/notes.yaml: the default doesn't fit. ${reason}`,
    ]);
    expect(await run("app.publish")).toMatchObject({ ok: false });
  });

  it("still open where one was published with such a default", async () => {
    await run("app.custom.create", { title: "CRM", ...table("enum: [new, won]") });
    await run("app.publish");
    const files = table("enum: [new, won], default: outreach").files;
    const file = join(repo.repoDir, "apps/crm/tables/notes.yaml");
    await Bun.write(file, files["tables/notes.yaml"]);
    const found = await runCommand(
      "app.table.find",
      { app: "crm", table: "notes" },
      { ...repo.as(OMAR), customState: memoryCustomState() },
    );
    expect(found).toMatchObject({ ok: true, result: { records: [] } });
    const checked = await run("app.custom.check");
    expect(checked).toMatchObject({ ok: true, result: { problems: [] } });
  });
});
