import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandsFor, contextFor, fixtureRepo, runCommand } from "@dipper/core";
import { expect, it, onTestFinished } from "bun:test";
import { RequestPreview } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { writeQuestion } from "../hooks/wordings.ts";
import { writePreview } from "./write-preview.ts";
import type { Workspace } from "./commands.ts";
import { remoteContext } from "./context.ts";
import { supportOperation } from "./operations.ts";

async function agents({
  weekStart,
  connected = false,
}: { weekStart?: "sunday"; connected?: boolean } = {}) {
  const repoDir = await fixtureRepo();
  onTestFinished(async () => rm(repoDir, { recursive: true }));
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-write-preview-"));
  onTestFinished(async () => rm(dataDir, { recursive: true }));
  const email = "support@dipper.dev";
  const config = {
    repoDir,
    dataDir,
    ...(connected ? { dagsterUrl: "http://127.0.0.1:1" } : {}),
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
  };
  const hosted = await contextFor(config, email, { name: "chat" });
  const workspace: Workspace = {
    check: async () => Promise.resolve(),
    approveDraft: async () => Promise.resolve(false),
    post: async (name, input) =>
      supportOperation({ ...hosted, weekStart: weekStart ?? hosted.weekStart }, name, input),
  };
  return { config, hosted, remote: await remoteContext(workspace, email) };
}

it("passes a Sunday week start to developer chat", async () => {
  const { remote } = await agents({ weekStart: "sunday" });
  expect(remote.weekStart).toBe("sunday");
});

it("shows the same workbook title and sheet names in hosted and workspace questions", async () => {
  const { hosted, remote } = await agents();
  const app = "weekly-plan";
  const title = "Weekly plan";
  expect(await runCommand("app.workbook.create", { app, title }, hosted)).toMatchObject({
    ok: true,
  });
  const input = { app, title: "New plan" };
  const local = await writePreview(hosted, "app.set", input);
  expect(local.title).toBe(title);
  expect(local.sheets?.get("sheet-1")).toBe("Sheet1");
  expect(await writePreview(remote, "app.set", input)).toEqual(local);
});

it("includes only the changes from the named draft version and omits them for batches", async () => {
  const { hosted, remote } = await agents();
  const app = "weekly-sales";
  const ops = [{ op: "component.update", id: "rev", set: { title: "Weekly revenue" } }];
  expect(await runCommand("app.edit", { app, ops }, hosted)).toMatchObject({ ok: true });
  const input = { app, version: 1 };
  const preview = await writePreview(hosted, "app.publish", input);
  expect(preview.summary).toBeTruthy();
  expect(await writePreview(remote, "app.publish", input)).toEqual(preview);
  for (const as of [hosted, remote]) {
    const stale = await writePreview(as, "app.publish", { app, version: 0 });
    expect(stale.summary).toBeUndefined();
    const batch = await writePreview(as, "app.publish", input, "names");
    expect(batch.title).toBe(preview.title);
    expect(batch.summary).toBeUndefined();
  }
});

it("only names recipients for the current audience in hosted and Mac request approvals", async () => {
  const { hosted, remote } = await agents();
  const dependency = "Inventory";
  const response = await runCommand("request.preview", { dependency }, hosted);
  if (!response.ok || !Value.Check(RequestPreview, response.result)) {
    throw new Error("No request preview");
  }
  const input = { dependency, audience: response.result.audience };
  for (const as of [hosted, remote]) {
    const preview = await writePreview(as, "request.send", input);
    expect(preview.summary).toContain("dev@acme.com");
    expect(preview.summary).not.toContain("support@dipper.dev");
    const stale = await writePreview(as, "request.send", { dependency, audience: "0".repeat(64) });
    expect(stale.summary).toBeUndefined();
    expect((await writePreview(as, "request.send", input, "names")).summary).toBeUndefined();
  }
});

it("checks the workspace person's role before returning the app name", async () => {
  const { config } = await agents();
  const viewer = await contextFor(config, "sam@acme.com", { name: "chat" });
  const request = { name: "app.set", input: { app: "weekly-sales", title: "New title" } };
  expect(await supportOperation(viewer, "__shown", request)).toBeNull();
});

it("refuses an invalid preview and a malformed workspace response", async () => {
  const { hosted, remote } = await agents();
  const name = "app.set";
  expect(await supportOperation(hosted, "__shown", { name, input: { app: 42 } })).toBeNull();
  const workspace = {
    ...remote.workspace,
    post: async () => Promise.resolve({ sheets: [["id", 42]] }),
  };
  const failed = writePreview({ ...remote, workspace }, name, {
    app: "weekly-sales",
    title: "New title",
  });
  expect((await rejectionOf(failed)).message).toBe("Could not review this change.");
});

it("summarizes replacements and clears from the saved revision without sending old values to the approval", async () => {
  const { hosted, remote } = await agents();
  const app = "model-approval";
  expect(await runCommand("app.workbook.create", { app, title: "Budget" }, hosted)).toMatchObject({
    ok: true,
  });
  const name = "app.workbook.edit";
  const sheetId = "sheet-1";
  expect(
    await runCommand(
      name,
      {
        app,
        revision: 1,
        ops: [
          {
            op: "setCells",
            sheetId,
            cells: {
              A1: { text: "private label" },
              A2: { value: 0 },
              A3: { value: false },
              A4: { value: 4 },
            },
          },
        ],
      },
      hosted,
    ),
  ).toMatchObject({ ok: true });
  const input = {
    app,
    revision: 2,
    purpose: "Build a monthly revenue model",
    ops: [
      { op: "renameSheet", sheetId, name: "Forecast" },
      {
        op: "setCells",
        sheetId,
        cells: {
          A1: { formula: "=SUM(B2:B3)" },
          A2: null,
          A3: { bold: true },
          A4: { value: 4, bold: true },
        },
      },
      { op: "setCells", sheetId, cells: { B2: { value: 210 }, B3: { value: 275 } } },
    ],
  };
  for (const as of [hosted, remote]) {
    const shown = await writePreview(as, name, input);
    const question = writeQuestion(name, input, shown);
    expect(question.question).toBe("Build a monthly revenue model in Budget?");
    const description = question.options[0]?.description;
    expect(description).toContain("Forecast");
    expect(description).toContain("replace 1 cell");
    expect(description).toContain("clear 2 cells");
    expect(description).not.toMatch(/private label|SUM|bold|210|275|\n/);
    expect(description?.length).toBeLessThan(230);
  }
});

it.each([true, false])(
  "advertises the workspace load connection in developer chat (connected %s)",
  async (connected) => {
    const { hosted, remote } = await agents({ connected });
    for (const context of [hosted, remote]) {
      const actions = commandsFor(context).map(({ name }) => name);
      for (const action of ["load.start", "load.schedule", "run.cancel"]) {
        expect(actions.includes(action), action).toBe(connected);
      }
    }
  },
);
