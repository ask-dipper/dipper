// Changes to an app's draft that are checked against Cube's catalog: input.configure, and choices
// of segments. Everyone's changes wait for the repo's write lock, so nobody holds it for Cube.
import { afterEach, describe, expect, it } from "bun:test";
import { draftSummary } from "../apps/drafts/summary.ts";
import { startFakeCube, type FakeCube, type FakeCubeOptions } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const APP = `id: sales
title: Weekly sales
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
inputs:
  channel: { type: select, options: [web, pos] }
  parts: { type: select, multiple: true, segments: true, options: [orders.new] }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }
`;

const CONFIGURE = {
  op: "input.configure",
  name: "channel",
  connections: [{ card: "orders", source: "totals", field: "orders.channel" }],
};

const open: FakeCube[] = [];

afterEach(() => {
  for (const cube of open.splice(0)) {
    cube.close();
  }
});

/** The sales app on a Cube of its own. */
async function salesOn(options: FakeCubeOptions = {}): Promise<DraftsRepo & { fake: FakeCube }> {
  const fake = await startFakeCube(options);
  open.push(fake);
  fake.members.set("finance", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.channel", kind: "dimension", type: "string" },
    { name: "orders.new", kind: "segment" },
    { name: "orders.large", kind: "segment" },
  ]);
  return { ...(await draftsRepo(fake.cube, APP)), fake };
}

const edit = (...ops: object[]): object => ({ app: "sales", ops });

describe("a change that Cube's catalog checks", () => {
  it("takes a custom card before its code in one edit, as an edit without one does", async () => {
    const repo = await salesOn();
    const card = { id: "goal", type: "custom", source: "components/goal/index.tsx" };
    const files = { "index.tsx": "export default function Goal() { return null; }\n" };
    const ops = [
      { op: "component.add", component: card },
      { op: "component.code", name: "goal", files },
    ];
    expect(await repo.run("li@acme.com", "app.edit", edit(...ops, CONFIGURE))).toMatchObject({
      ok: true,
      result: { changes: [{}, {}, {}] },
    });
    // Left without its code, the card is still refused.
    const other = {
      op: "component.add",
      component: { ...card, id: "other", source: "components/other/index.tsx" },
    };
    expect(await repo.run("li@acme.com", "app.edit", edit(other, CONFIGURE))).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(/component\.code first/u) },
    });
  });

  it("doesn't make another person's change wait for a slow Cube, and keeps both", async () => {
    const asked = Promise.withResolvers<undefined>();
    const answer = Promise.withResolvers<undefined>();
    const repo = await salesOn({
      beforeMeta: async () => {
        asked.resolve(undefined);
        await answer.promise;
      },
    });
    const configuring = repo.run("li@acme.com", "app.edit", edit(CONFIGURE));
    await asked.promise;
    const renamed = { op: "component.update", id: "orders", set: { title: "Orders" } };
    expect(await repo.run("maya@acme.com", "app.edit", edit(renamed))).toMatchObject({
      ok: true,
      result: { changes: [{ by: "maya@acme.com" }] },
    });
    answer.resolve(undefined);
    expect(await configuring).toMatchObject({
      ok: true,
      result: { problems: [], changes: [{ by: "maya@acme.com" }, { by: "li@acme.com" }] },
    });
  });

  it("is refused when the catalog doesn't have what it names", async () => {
    const repo = await salesOn();
    const segments = { op: "input.update", name: "parts", set: { options: ["orders.gone"] } };
    expect(await repo.run("li@acme.com", "app.edit", edit(segments))).toMatchObject({
      ok: false,
      error: { message: "Choose available segments from one source cube." },
    });
    const large = { ...segments, set: { options: ["orders.large"] } };
    expect(await repo.run("li@acme.com", "app.edit", edit(large))).toMatchObject({ ok: true });
  });

  it("saves nothing when Cube can't be reached, while other changes still save", async () => {
    const repo = await salesOn();
    repo.fake.close();
    expect(await repo.run("li@acme.com", "app.edit", edit(CONFIGURE))).toMatchObject({
      ok: false,
      error: { code: "upstream" },
    });
    expect((await repo.drafts.get("sales")).draft).toBeUndefined();
    const choices = { op: "input.update", name: "channel", set: { options: ["web"] } };
    expect(await repo.run("li@acme.com", "app.edit", edit(choices))).toMatchObject({ ok: true });
  });

  it("asks Cube nothing when the change is refused without it", async () => {
    const repo = await salesOn();
    const gone = { op: "component.remove", id: "gone" };
    for (const [email, ops, code] of [
      ["ana@acme.com", [CONFIGURE], "not_found"],
      ["li@acme.com", [gone, CONFIGURE], "invalid_input"],
    ] as const) {
      expect(await repo.run(email, "app.edit", edit(...ops))).toMatchObject({
        ok: false,
        error: { code },
      });
    }
    expect(repo.fake.metaReads).toEqual([]);
  });
});

it("counts a long draft's later changes in the question, and describes every one apart", async () => {
  const repo = await salesOn();
  const titles = ["One", "Two", "Three", "Four", "Five", "Six"];
  const ops = titles.map((title, index) => ({
    op: "component.add",
    component: { id: `note_${String(index)}`, title, type: "markdown", text: title },
  }));
  expect(await repo.run("li@acme.com", "app.edit", edit(...ops))).toMatchObject({ ok: true });
  const { version } = await repo.drafts.get("sales");
  expect(await draftSummary(repo.as("li@acme.com"), "sales", version)).toEqual({
    summary: "Add One, add Two, add Three, add Four, and 2 more changes.",
    described: "Add One, add Two, add Three, add Four, add Five, add Six.",
  });
  expect(await draftSummary(repo.as("li@acme.com"), "sales", version + 1)).toBeUndefined();
});

it("undoes the person's own change when access.yaml changes the case of their address", async () => {
  const repo = await salesOn();
  const renamed = { op: "component.update", id: "orders", set: { title: "Orders" } };
  expect(await repo.run("li@acme.com", "app.edit", edit(renamed))).toMatchObject({ ok: true });
  const li = repo.as("li@acme.com");
  const recased = { ...li, person: { ...li.person, email: "Li@Acme.com" } };
  expect(await runCommand("draft.undo", { kind: "app", name: "sales" }, recased)).toMatchObject({
    ok: true,
    result: { changes: [] },
  });
});

it("refuses to publish a published app's draft with no changes left, but not a new empty app", async () => {
  const repo = await salesOn();
  const run = async (name: string, input: object) => repo.run("li@acme.com", name, input);
  const renamed = { op: "component.update", id: "orders", set: { title: "Orders" } };
  expect(await run("app.edit", edit(renamed))).toMatchObject({ ok: true });
  expect(await run("draft.undo", { kind: "app", name: "sales" })).toMatchObject({
    result: { changes: [], version: 2 },
  });
  expect(await run("draft.publish", { kind: "app", name: "sales", version: 2 })).toMatchObject({
    ok: false,
    error: {
      code: "invalid_input",
      message:
        "The draft of Weekly sales has no changes to publish. Make a change first, or discard the draft.",
    },
  });
  expect((await repo.drafts.get("sales")).draft).toBeDefined();
  expect(await run("draft.discard", { kind: "app", name: "sales", version: 2 })).toMatchObject({
    ok: true,
  });
  expect(await run("app.create", { app: "blank", title: "Blank" })).toMatchObject({ ok: true });
  expect(await run("draft.publish", { kind: "app", name: "blank" })).toMatchObject({
    result: { message: "Blank: create the app" },
  });
});
