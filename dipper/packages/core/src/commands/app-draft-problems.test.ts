// What only Cube can say stops an app's draft from publishing: Review and every command that
// returns the draft say it with the words a publish refuses it with (concept/edit-lifecycle.md).
import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startFakeCube, type FakeCube, type FakeCubeOptions } from "../cube/fake.ts";
import { draftsRepo, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const APP = `id: sales
title: Weekly sales
owner: li@acme.com
access: { visibility: restricted, groups: [marketing] }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }
`;

/** Ana edits, and is in marketing. Only finance sees margins.gross_margin. */
const ANA = "ana@acme.com";
const CANT_SEE = "The app is shared with marketing, which can't see margins.gross_margin.";
const UNCHECKED =
  "Dipper couldn't finish checking this draft against your data. Publishing checks it again.";

const card = (id: string, member: string) => ({
  op: "component.add",
  component: { id, type: "kpi", dataset: id, field: member },
});
const ADD_MARGIN = [
  { op: "dataset.add", name: "gm", dataset: { measures: ["margins.gross_margin"] } },
  card("gm", "margins.gross_margin"),
];
const RENAME = [{ op: "component.update", id: "orders", set: { title: "Orders" } }];

const open: FakeCube[] = [];

afterEach(() => {
  for (const cube of open.splice(0)) {
    cube.close();
  }
});

async function shared(
  options: FakeCubeOptions = {},
  app = APP,
): Promise<DraftsRepo & { readonly fake: FakeCube }> {
  const fake = await startFakeCube(options);
  open.push(fake);
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  fake.members.set("finance", [{ name: "margins.gross_margin", kind: "measure" }]);
  return { ...(await draftsRepo(fake.cube, app)), fake };
}

describe("a draft whose app is shared with a group that can't see what it adds", () => {
  it("is saved, and says so wherever the draft is read, as the publish does", async () => {
    const repo = await shared();
    const says = { ok: true, result: { problems: [CANT_SEE] } };
    expect(await repo.run(ANA, "app.edit", { app: "sales", ops: ADD_MARGIN })).toMatchObject(says);
    expect(await repo.run(ANA, "app.draft.get", { app: "sales" })).toMatchObject(says);
    expect(
      await repo.run(ANA, "app.draft.get", { app: "sales", publishedCubes: true }),
    ).toMatchObject(says);
    expect(await repo.run(ANA, "app.publish", { app: "sales" })).toMatchObject({
      ok: false,
      error: { message: `The draft can't be published: ${CANT_SEE}` },
    });
    // The draft still takes edits, and is ready once nothing hidden is left in it.
    expect(await repo.run(ANA, "app.edit", { app: "sales", ops: RENAME })).toMatchObject(says);
    expect(
      await repo.run(ANA, "app.edit", {
        app: "sales",
        ops: [
          { op: "component.remove", id: "gm" },
          { op: "dataset.remove", name: "gm" },
        ],
      }),
    ).toMatchObject({ ok: true, result: { problems: [] } });
  });

  it("says so for data that only an input reads", async () => {
    const repo = await shared({}, `${APP.slice(0, APP.indexOf("datasets:"))}layout: []\n`);
    repo.fake.members.set("finance", [{ name: "margins.tier", kind: "dimension", type: "string" }]);
    const input = { type: "select", label: "Tier", options: { dimension: "margins.tier" } };
    expect(
      await repo.run(ANA, "app.edit", {
        app: "sales",
        ops: [{ op: "input.add", name: "tier", input }],
      }),
    ).toMatchObject({
      ok: true,
      result: { problems: ["The app is shared with marketing, which can't see margins.tier."] },
    });
  });

  it("is ready when the app is shared only with a group that sees it", async () => {
    const repo = await shared({}, APP.replace("[marketing]", "[finance]"));
    const edited = await repo.run("li@acme.com", "app.edit", { app: "sales", ops: ADD_MARGIN });
    expect(edited).toMatchObject({ ok: true, result: { problems: [] } });
    expect(edited).not.toHaveProperty("result.unchecked");
  });
});

describe("a custom app shared with a group that can't see what it reads", () => {
  const LAB = { app: "margin-lab", title: "Margin lab" };
  const datasets = { gm: { measures: ["margins.gross_margin"] } };
  const capabilities = { datasets: ["gm"], queries: [], tables: [], actions: [] };
  const reads = { app: LAB.app, datasets, capabilities };

  it("says so after an edit and in Review, as the publish does", async () => {
    const repo = await shared();
    await shareCustomApp(repo, LAB);
    const says = {
      ok: true,
      result: { problems: [matching(/^Everyone .* can't see margins\.gross_margin/)] },
    };
    const edited = await repo.run("omar@acme.com", "app.custom.edit", reads);
    expect(edited).toMatchObject(says);
    expect(await repo.run("omar@acme.com", "app.draft.get", { app: LAB.app })).toMatchObject(says);
    expect(await repo.run("omar@acme.com", "app.publish", { app: LAB.app })).toMatchObject({
      ok: false,
      error: { message: matching(/can't see margins\.gross_margin/) },
    });
  });

  it("saves the edit when Cube is down, and says the draft isn't checked", async () => {
    const repo = await shared();
    await shareCustomApp(repo, LAB);
    repo.fake.close();
    expect(await repo.run("omar@acme.com", "app.custom.edit", reads)).toMatchObject({
      ok: true,
      result: { problems: [], unchecked: UNCHECKED },
    });
  });
});

describe("what the check costs", () => {
  it("asks Cube once for every read of the draft until the model changes", async () => {
    const repo = await shared();
    await repo.run(ANA, "app.edit", { app: "sales", ops: ADD_MARGIN });
    const reads = repo.fake.metaReads.length;
    expect(reads).toBeGreaterThan(0);
    await repo.run(ANA, "app.draft.get", { app: "sales" });
    await repo.run(ANA, "app.edit", { app: "sales", ops: RENAME });
    expect(repo.fake.metaReads).toHaveLength(reads);

    // A colleague opens the metric to everyone, by hand in the client repo.
    await mkdir(join(repo.repoDir, "model/cubes"), { recursive: true });
    await writeFile(join(repo.repoDir, "model/cubes/margins.yml"), "cubes: []\n");
    repo.fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "margins.gross_margin", kind: "measure" },
    ]);
    expect(await repo.run(ANA, "app.draft.get", { app: "sales" })).toMatchObject({
      result: { problems: [] },
    });
  });

  it("asks Cube nothing for an app that reads nothing from it", async () => {
    const repo = await shared();
    expect(await repo.run(ANA, "app.create", { app: "empty", title: "Empty" })).toMatchObject({
      ok: true,
      result: { problems: [] },
    });
    expect(repo.fake.metaReads).toEqual([]);
  });

  it("saves the edit without waiting long for a Cube that doesn't answer", async () => {
    const answer = Promise.withResolvers<undefined>();
    const repo = await shared({ beforeMeta: async () => answer.promise });
    expect(await repo.run(ANA, "app.edit", { app: "sales", ops: ADD_MARGIN })).toMatchObject({
      ok: true,
      result: { problems: [], unchecked: UNCHECKED },
    });
    // The same question is answered by the time the page reads the draft again.
    answer.resolve(undefined);
    const again = await repo.run(ANA, "app.draft.get", { app: "sales" });
    expect(again).toMatchObject({ result: { problems: [CANT_SEE] } });
    expect(again).not.toHaveProperty("result.unchecked");
  });

  it("saves the edit when Cube is down, and says the draft isn't checked", async () => {
    const repo = await shared();
    repo.fake.close();
    expect(await repo.run(ANA, "app.edit", { app: "sales", ops: ADD_MARGIN })).toMatchObject({
      ok: true,
      result: { problems: [], unchecked: UNCHECKED },
    });
  });
});

/** Orders and stock share a private calendar and an open one. Orders don't join suppliers. */
const MODEL = `cubes:
  - name: orders
    sql_table: orders
    joins:
      - { name: board_calendar, sql: "1", relationship: many_to_one }
      - { name: calendar, sql: "1", relationship: many_to_one }
    measures: [{ name: count, type: count }]
  - name: suppliers
    sql_table: suppliers
    dimensions: [{ name: name, sql: name, type: string }]
  - name: board_calendar
    sql_table: board
    dimensions: [{ name: day, sql: day, type: time }]
  - name: calendar
    sql_table: calendar
    dimensions: [{ name: day, sql: day, type: time }]
`;

it("suggests only cubes the editor can see", async () => {
  const repo = await shared();
  await mkdir(join(repo.repoDir, "model/cubes"), { recursive: true });
  await writeFile(join(repo.repoDir, "model/cubes/all.yml"), MODEL);
  repo.fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "suppliers.name", kind: "dimension", type: "string" },
    { name: "calendar.day", kind: "dimension", type: "time" },
  ]);
  repo.fake.members.set("finance", [{ name: "board_calendar.day", kind: "dimension" }]);
  const split = { measures: ["orders.count"], dimensions: ["suppliers.name"] };
  const edited = await repo.run(ANA, "app.edit", {
    app: "sales",
    ops: [{ op: "dataset.add", name: "split", dataset: split }],
  });
  expect(edited).toMatchObject({
    ok: true,
    result: { problems: [matching(/^Dataset split: .*\(calendar\)/)] },
  });
  expect(JSON.stringify(edited)).not.toContain("board_calendar");
  const refused = await repo.run(ANA, "app.publish", { app: "sales" });
  expect(refused).toMatchObject({ ok: false, error: { message: matching(/\(calendar\)/) } });
  expect(JSON.stringify(refused)).not.toContain("board_calendar");
});
