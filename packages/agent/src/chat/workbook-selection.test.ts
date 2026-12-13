import type { Message } from "@earendil-works/pi-ai";
import { callLine, contextFor, doneLine, fakeSandbox, runCommand } from "@dipper/core";
import { WarehousePreview, type WarehouseSource } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";
import { answerAfter, calls, questionsIn, runs, testRepo } from "../test/fixtures.ts";
import type { CommandRun } from "../types.ts";

const cube = sharedCube();
const owner = "priya@acme.com";
const app = "model";
const title = "Operating plan";
const selection = { sheetId: "sheet-1", name: "Sheet1", range: "B2:D2", revision: 2 };
const page = { app: { id: app, title }, workbook: selection };
const rate = { value: 0.05, format: "0%" };
const change = {
  app,
  revision: 2,
  ops: [{ op: "setCells", sheetId: "sheet-1", cells: { B2: rate, C2: rate, D2: rate } }],
};
const question = "Set these to 5%";
const command = "app.workbook.edit";

async function ready() {
  const repoDir = await testRepo();
  const as = await contextFor({ repoDir, cube: { apiUrl: cube.apiUrl, secret: "test" } }, owner, {
    name: "cli",
  });
  const run = async (name: string, input: unknown) => runCommand(name, input, as);
  expect(await run("app.workbook.create", { app, title })).toMatchObject({ ok: true });
  const old = { value: 0.04, format: "0%" };
  expect(
    await run(command, {
      app,
      revision: 1,
      ops: [
        { op: "setCells", sheetId: "sheet-1", cells: { B2: old, C2: old, D2: old } },
        { op: "addSheet", sheetId: "forecast", name: "Forecast" },
        {
          op: "setCells",
          sheetId: "forecast",
          cells: { A1: { formula: "=ROUND(100000*(1+SUM(Sheet1!B2:D2)),0)" } },
        },
      ],
    }),
  ).toMatchObject({ ok: true });
  return { repoDir, run };
}

it("shows the selected cells at send time and gives the follow-up the actual changed forecast", async () => {
  const { repoDir } = await ready();
  const seen: Message[][] = [];
  const executed: CommandRun[] = [];
  const t = await openChat(
    cube,
    owner,
    [
      runs("app.workbook.read", { app, revision: 2, sheetId: "sheet-1", range: "B2:D2" }, "read"),
      runs(command, change, "rates"),
      answerAfter(seen),
      answerAfter(seen),
    ],
    { repoDir, onCommand: (run) => executed.push(run) },
  );
  await t.agent.send(owner, t.id, { text: question, page });
  await t.agent.idle(owner, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(questionsIn(t.events)[0]?.questions[0]?.options[0]?.description).toContain("Sheet1!B2");
  await t.agent.answer(owner, t.id, "write-rates", [{ question: 0, picked: ["Allow"] }]);
  await t.agent.idle(owner, t.id);
  await eventually(() => {
    expect(seen).toHaveLength(1);
  });
  expect(executed.find((record) => record.command === command)?.envelope).toMatchObject({
    ok: true,
    result: {
      revision: 3,
      impact: {
        total: 4,
        changes: [
          { address: "B2", after: 0.05 },
          { address: "C2", after: 0.05 },
          { address: "D2", after: 0.05 },
          { sheet: "Forecast", address: "A1", before: 112000, after: 115000 },
        ],
      },
    },
  });
  await t.agent.send(owner, t.id, {
    text: "Which forecast values changed?",
    page: {
      ...page,
      workbook: { sheetId: "forecast", name: "Forecast", revision: 3, range: "A1" },
    },
  });
  await t.agent.idle(owner, t.id);
  await eventually(() => {
    expect(seen).toHaveLength(2);
  });
  const context = JSON.stringify(seen[1]);
  expect(context).toContain("Sheet1!B2:D2");
  expect(context).toContain("Forecast!A1");
  expect(context).toContain("112000");
  expect(context).toContain("115000");
}, 20000);

it("never approves the model substituting a newer revision for the one selected", async () => {
  const { repoDir, run } = await ready();
  const seen: Message[][] = [];
  expect(
    await run(command, {
      app,
      revision: 2,
      ops: [{ op: "setCells", sheetId: "sheet-1", cells: { B2: { value: 1 } } }],
    }),
  ).toMatchObject({ ok: true });
  const t = await openChat(
    cube,
    owner,
    [runs(command, { ...change, revision: 3 }, "rates"), answerAfter(seen)],
    { repoDir },
  );
  await t.agent.send(owner, t.id, { text: question, page });
  await t.agent.idle(owner, t.id);
  expect(questionsIn(t.events)).toHaveLength(0);
  expect(JSON.stringify(seen)).toContain("Check the selection");
  expect(await run("app.get", { app })).toMatchObject({ result: { workbook: { revision: 3 } } });
});

it("checks the selected revision for both ways of listing edits", async () => {
  const { repoDir } = await ready();
  const input = { ...change, revision: 3 };
  const sandbox = fakeSandbox(async (run) => {
    await run.read();
    run.write(callLine(command, input));
    await run.read();
    run.write(doneLine({ printed: "" }));
  });
  const seen: Message[][] = [];
  const t = await openChat(
    cube,
    owner,
    [
      runs("command.describe", { name: command }, "describe"),
      calls(
        "ask_together",
        {
          calls: [
            { command, input },
            { command, input: change },
          ],
        },
        "batch",
      ),
      runs("code.run", { code: "..." }, "script"),
      answerAfter(seen),
    ],
    { repoDir, sandbox },
  );
  await t.agent.send(owner, t.id, { text: question, page });
  await t.agent.idle(owner, t.id);
  expect(questionsIn(t.events)).toHaveLength(0);
  expect(JSON.stringify(seen).match(/Check the selection/g)).toHaveLength(2);
});

it("denies a viewer the same edit even when they can read the selection", async () => {
  const { repoDir, run } = await ready();
  const viewer = "sam@acme.com";
  expect(
    await run("app.set", { app, visibility: "restricted", groups: ["marketing"] }),
  ).toMatchObject({ ok: true });
  const seen: Message[][] = [];
  const executed: CommandRun[] = [];
  const t = await openChat(cube, viewer, [runs(command, change, "rates"), answerAfter(seen)], {
    repoDir,
    onCommand: (record) => executed.push(record),
  });
  await t.agent.send(viewer, t.id, { text: question, page });
  await t.agent.idle(viewer, t.id);
  expect(questionsIn(t.events)).toHaveLength(0);
  expect(executed.find((record) => record.command === command)?.envelope).toMatchObject({
    error: { code: "forbidden" },
  });
  expect(await run("app.get", { app })).toMatchObject({ result: { workbook: { revision: 2 } } });
});

it("refuses a warehouse tab in ask_together, then shows its sample for separate approval", async () => {
  const { repoDir, run } = await ready();
  const source: WarehouseSource = { layout: "flat", dataset: { measures: ["sales.net_revenue"] } };
  const input = { app, revision: 2, source };
  const first = await run("app.workbook.preview", input);
  if (!first.ok || !Value.Check(WarehousePreview, first.result)) {
    throw new Error("Expected a warehouse preview");
  }
  const { preview } = first.result;
  const op = { op: "addWarehouse", name: "Actuals", sheetId: "actuals", source, preview };
  const seen: Message[][] = [];
  const t = await openChat(
    cube,
    owner,
    [
      runs("app.workbook.preview", input, "sample"),
      calls(
        "ask_together",
        {
          calls: [
            { command, input: { app, revision: 2, ops: [op] } },
            { command, input: change },
          ],
        },
        "batch",
      ),
      runs(command, { app, revision: 2, ops: [op] }, "add-actuals"),
      answerAfter(seen),
    ],
    { repoDir },
  );
  await t.agent.send(owner, t.id, { text: "Add a warehouse tab with net revenue", page });
  await t.agent.idle(owner, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const permission = questionsIn(t.events)[0]?.questions[0];
  expect(permission?.warehouse).toEqual([{ ...input, preview }]);
  expect(JSON.stringify(permission)).not.toContain("41200");
  expect(permission?.question).toBe("Add Actuals to Operating plan?");
  expect(permission?.options[0]?.description).toContain("read-only");
  expect(await run("app.get", { app })).toMatchObject({ result: { workbook: { revision: 2 } } });
  await t.agent.answer(owner, t.id, "write-add-actuals", [{ question: 0, picked: ["Allow"] }]);
  await t.agent.idle(owner, t.id);
  await eventually(() => {
    expect(seen).toHaveLength(1);
  });
  expect(JSON.stringify(seen)).toContain("see a sample first");
  expect(JSON.stringify(seen)).toContain("41200");
  expect(
    await run("app.workbook.read", { app, sheetId: "actuals", range: "A2", revision: 3 }),
  ).toMatchObject({ result: { cells: [{ result: 41200 }] } });
}, 20000);
