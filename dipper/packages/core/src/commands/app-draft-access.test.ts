// Who may run each draft command: editors only, on an app they can see
// (concept/edit-lifecycle.md#who-can-edit-and-publish). The lock's rule is in apps/permissions.ts.
import { describe, expect, it } from "bun:test";
import { OpenedApp } from "@dipper/contracts";
import { answer } from "../test/result.ts";
import { failed } from "../test/client-repo.ts";
import { namingApp, draftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

describe("the draft commands", () => {
  it("reviews, publishes and discards protected spreadsheet changes through the same commands", async () => {
    const repo = await draftsRepo(fake.cube);
    const run = async (name: string, input: object = {}) =>
      repo.run("li@acme.com", name, { ...namingApp(name, "plan"), ...input });
    expect(await run("app.create", { kind: "spreadsheet", title: "Plan" })).toMatchObject({
      ok: true,
    });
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
    expect(await run("draft.get")).toMatchObject({
      ok: true,
      result: { version: 1, problems: [] },
    });
    expect(await run("draft.publish", { version: 1 })).toMatchObject({ ok: true });
    const edit = { op: "setCells", sheetId, cells: { A1: { value: 10 } } };
    const opened = answer(OpenedApp, await run("app.get"));
    const revision = "workbook" in opened ? opened.workbook.revision : undefined;
    expect(await run("app.workbook.edit", { revision, ops: [edit], report: true })).toMatchObject({
      ok: true,
      result: { draft: { outputs: ["total"] }, impact: { total: 1 } },
    });
    expect(await run("draft.get")).toMatchObject({
      ok: true,
      result: { review: { total: 1, outputs: [{ name: "total" }] }, outputs: [{ name: "total" }] },
    });
    expect(await run("draft.discard", { version: 1 })).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await run("draft.discard")).toMatchObject({ ok: true });
    expect(await run("draft.get")).toEqual(failed("not_found", "Plan has no draft."));
  });
});
