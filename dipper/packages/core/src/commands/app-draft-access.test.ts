// Who may run each draft command: editors only, on an app they can see
// (concept/edit-lifecycle.md#who-can-edit-and-publish). The lock's rule is in apps/permissions.ts.
import { describe, expect, it } from "bun:test";
import { OpenedApp } from "@dipper/contracts";
import { answer } from "../test/result.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { git } from "../repo/git.ts";
import { failed } from "../test/client-repo.ts";
import { draftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

/** Each draft command with input that passes its schema, given a commit of the sales app. */
function calls(commit: string): [string, Record<string, unknown>][] {
  const app = "sales";
  return [
    ["app.edit", { app, ops: [{ op: "component.remove", id: "margin" }] }],
    ["app.draft.get", { app }],
    ["app.draft.undo", { app, change: "c1" }],
    ["app.discard", { app }],
    ["app.publish", { app }],
    ["version.restore", { kind: "app", name: app, commit }],
  ];
}

describe("the draft commands", () => {
  it("checks the draft kind once, then opens the draft at the version being reviewed", async () => {
    const drafts = memoryAppDrafts();
    let reads = 0;
    const repo = await draftsRepo(fake.cube, undefined, {
      ...drafts,
      get: async (id) => {
        reads++;
        return drafts.get(id);
      },
    });
    const input = { app: "sales" };
    const who = "li@acme.com";
    expect(
      await repo.run(who, "app.edit", {
        ...input,
        ops: [{ op: "component.remove", id: "margin" }],
      }),
    ).toMatchObject({ ok: true });
    expect(reads).toBe(1);
    reads = 0;
    expect(await repo.run(who, "app.draft.get", input)).toMatchObject({
      ok: true,
      result: { version: 1, changed: ["margin"] },
    });
    expect(reads).toBeLessThanOrEqual(2);
  });

  it("reviews, publishes and discards protected spreadsheet changes through the same commands", async () => {
    const repo = await draftsRepo(fake.cube);
    const run = async (name: string, input: object = {}) =>
      repo.run("li@acme.com", name, { app: "plan", ...input });
    expect(await run("app.workbook.create", { title: "Plan" })).toMatchObject({ ok: true });
    const sheetId = "sheet-1";
    const range = {
      op: "defineRange",
      id: "total",
      sheetId,
      name: "total",
      range: "A1",
      protected: true,
    };
    expect(await run("app.workbook.edit", { revision: 1, ops: [range] })).toMatchObject({
      ok: true,
    });
    expect(await run("app.draft.get")).toMatchObject({
      ok: true,
      result: { version: 1, problems: [] },
    });
    expect(await run("app.publish", { version: 1 })).toMatchObject({ ok: true });
    const edit = { op: "setCells", sheetId, cells: { A1: { value: 10 } } };
    const opened = answer(OpenedApp, await run("app.get"));
    const revision = "workbook" in opened ? opened.workbook.revision : undefined;
    expect(await run("app.workbook.edit", { revision, ops: [edit], report: true })).toMatchObject({
      ok: true,
      result: { draft: { outputs: ["total"] }, impact: { total: 1 } },
    });
    expect(await run("app.draft.get")).toMatchObject({
      ok: true,
      result: { review: { total: 1, outputs: [{ name: "total" }] }, outputs: [{ name: "total" }] },
    });
    expect(await run("app.discard", { version: 1 })).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await run("app.discard")).toMatchObject({ ok: true });
    expect(await run("app.draft.get")).toEqual(failed("not_found", "Plan has no draft."));
  });

  it("refuse viewers, and hide an app from people who can't see it", async () => {
    const repo = await draftsRepo(fake.cube);
    const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
    for (const [name, input] of calls(commit)) {
      expect(await repo.run("sam@acme.com", name, input)).toEqual(
        failed("forbidden", `${name} needs the editor role or higher.`),
      );
      expect(await repo.run("ana@acme.com", name, input)).toEqual(
        failed("not_found", "There is no app sales."),
      );
    }
  });
});
