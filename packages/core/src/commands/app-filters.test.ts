import { expect, it } from "bun:test";
import { stringify } from "yaml";
import fixture from "../../../../fixtures/card-filters.json" with { type: "json" };
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";
const fake = salesCube();
const app = "sales";
const editor = "li@acme.com";
const viewer = "sam@acme.com";
const input = stringify(fixture.app);
const edit = (field: string) => ({
  app,
  ops: [{ ...fixture.op, connections: fixture.op.connections.map((row) => ({ ...row, field })) }],
});
it("edits ordinary select options without reading the Cube catalog", async () => {
  const { run } = await draftsRepo(fake.cube, input);
  expect(
    await run(editor, "app.edit", {
      app,
      ops: [{ op: "input.update", name: "market", set: { options: ["US", "CA", "MX"] } }],
    }),
  ).toMatchObject({ ok: true });
  expect(fake.metaReads).toEqual([]);
});

it.each([
  { locked: true, market: "CA" },
  { locked: false, market: null },
])("refuses protected overrides before querying or exporting: %o", async ({ locked, market }) => {
  const { run } = await draftsRepo(
    fake.cube,
    stringify({
      ...fixture.app,
      inputs: { market: { ...fixture.app.inputs.market, required: true, locked, default: "US" } },
    }),
  );
  const before = fake.queries.length;
  const inputs = { market };
  for (const command of ["dataset.run", "export.dataset", "export.app"]) {
    const request =
      command === "export.app"
        ? { app, format: "png", inputs }
        : { app, dataset: "totals", inputs };
    expect(await run(viewer, command, request)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }

  expect(fake.queries).toHaveLength(before);
});
it("limits picker and atomic filter edits to allowed fields and editors; draft reads, undo and publication agree", async () => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.country", kind: "dimension", type: "string" },
  ]);
  fake.members.set("marketing", [{ name: "orders.hidden", kind: "dimension" }]);
  const { run } = await draftsRepo(fake.cube, input);
  const pick = await run(editor, "app.filters", { app });
  expect(pick).toMatchObject({
    ok: true,
    result: {
      targets: [{ fields: [{ name: "orders.country" }] }, { fields: [{ name: "orders.country" }] }],
    },
  });
  expect(JSON.stringify(pick)).not.toContain("orders.hidden");
  expect(await run(viewer, "app.filters", { app })).toMatchObject({
    ok: true,
    result: { targets: [{ fields: [] }, { fields: [] }] },
  });
  expect(await run("ana@acme.com", "app.filters", { app })).toMatchObject({ ok: false });
  expect(await run(viewer, "app.edit", edit("orders.country"))).toMatchObject({ ok: false });
  expect(await run(editor, "app.edit", edit("orders.hidden"))).toMatchObject({ ok: false });
  expect(
    await run(editor, "app.edit", {
      app,
      ops: [
        {
          op: "input.add",
          name: "buyers",
          input: { type: "select", multiple: true, segments: true, options: ["orders.hidden"] },
        },
      ],
    }),
  ).toMatchObject({ ok: false });
  expect(await run(editor, "app.draft.get", { app })).toMatchObject({ ok: false });
  expect(await run(editor, "app.edit", edit("orders.country"))).toMatchObject({ ok: true });
  expect(await run(editor, "app.draft.get", { app })).toMatchObject({
    ok: true,
    result: { app: fixture.draft },
  });
  expect(await run(editor, "app.filters", { app, draft: true })).toMatchObject({
    result: {
      inputs: { market: { default: "US" } },
      targets: [{ field: "orders.country" }, { field: null }],
    },
  });
  expect(await run(viewer, "app.filters", { app })).toMatchObject({
    result: { targets: [{ field: null }, { field: null }] },
  });
  const undo = await run(editor, "app.draft.undo", { app });
  expect(undo).toMatchObject({
    ok: true,
    result: { app: { inputs: fixture.app.inputs, layout: fixture.app.layout } },
  });
  expect(undo).toHaveProperty("result.app.datasets", fixture.app.datasets);
  expect(undo).not.toHaveProperty("result.app.inputs.market.default");
  expect(await run(editor, "app.edit", edit("orders.country"))).toMatchObject({ ok: true });
  expect(await run(editor, "app.publish", { app })).toMatchObject({ ok: true });
  expect(await run(viewer, "app.filters", { app })).toMatchObject({
    result: {
      inputs: { market: { default: "US" } },
      targets: [{ field: "orders.country" }, { field: null }],
    },
  });
  fake.replies.push({
    annotation: {
      measures: { "orders.count": { type: "number", title: "Orders" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.count": "6" }],
  });
  expect(await run(viewer, "dataset.run", { app, dataset: "totals_2" })).toMatchObject({
    ok: true,
    result: { current: { rows: [{ "orders.count": 6 }] } },
  });
  expect(fake.queries.at(-1)).toMatchObject({
    filters: [{ member: "orders.country", operator: "equals", values: ["US"] }],
  });
});
