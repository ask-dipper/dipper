// app.edit's recipes: copying a component from another app, and a live metric in a document.
import { beforeEach, describe, expect, it } from "bun:test";
import { failed } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";
import type { Envelope } from "../kernel/command.ts";

const fake = salesCube();
let repo: DraftsRepo;

function resultOf(envelope: Envelope): unknown {
  if (!envelope.ok) {
    throw new Error(envelope.error.message);
  }
  return envelope.result;
}

const edit = async (email: string, app: string, ops: readonly unknown[]) =>
  repo.run(email, "app.edit", { app, ops });

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  resultOf(
    await repo.run("li@acme.com", "app.create", { app: "review", title: "Review", document: true }),
  );
});

const addText = { op: "document.block.add", block: { id: "b1", type: "text", text: "" } };

describe("component.copy", () => {
  it("copies a component with its dataset into a document", async () => {
    const result = resultOf(
      await edit("li@acme.com", "review", [
        addText,
        { op: "component.copy", from: "sales", component: "margin", position: 0 },
        { op: "component.copy", from: "sales", component: "margin" },
      ]),
    );
    expect(result).toMatchObject({
      app: {
        datasets: { totals: { measures: ["orders.count", "orders.cogs"] } },
        document: {
          blocks: [
            {
              id: matching(/^b[0-9a-f]{8}$/u),
              type: "component",
              component: { id: "margin", dataset: "totals" },
            },
            { id: "b1", type: "text" },
            {
              id: matching(/^b[0-9a-f]{8}$/u),
              type: "component",
              component: { id: "margin_2", dataset: "totals" },
            },
          ],
        },
      },
      // The draft holds the ordinary ops, never the recipe.
      changes: [
        { op: { op: "document.block.add" } },
        { op: { op: "dataset.add" } },
        { op: { op: "document.block.add" } },
        { op: { op: "document.block.add" } },
      ],
    });
  });

  it("copies onto a dashboard at the size it had", async () => {
    resultOf(await repo.run("li@acme.com", "app.create", { app: "board", title: "Board" }));
    const copy = { op: "component.copy", from: "sales", component: "margin", id: "cost" };
    expect(resultOf(await edit("li@acme.com", "board", [copy]))).toMatchObject({
      app: { layout: [{ id: "cost", at: { x: 0, y: 0, w: 6, h: 8 } }] },
    });
    expect(await edit("li@acme.com", "board", [{ ...copy, id: "two", position: 0 }])).toMatchObject(
      { ok: false, error: { code: "invalid_input" } },
    );
  });

  it("answers not_found for an app the person can't see, and saves nothing", async () => {
    resultOf(await repo.run("ana@acme.com", "app.create", { app: "mine", title: "Mine" }));
    const copy = [{ op: "component.copy", from: "sales", component: "margin" }];
    expect(await edit("ana@acme.com", "mine", copy)).toEqual(
      failed("not_found", "There is no app sales."),
    );
    expect(await edit("li@acme.com", "review", [{ ...copy[0], from: "nowhere" }])).toEqual(
      failed("not_found", "There is no app nowhere."),
    );
    expect(
      resultOf(await repo.run("li@acme.com", "app.draft.get", { app: "review" })),
    ).toMatchObject({ changes: [] });
  });
});

describe("document.metric.insert", () => {
  beforeEach(async () => {
    resultOf(await edit("li@acme.com", "review", [addText]));
  });

  it("writes the value's token and the dataset behind it", async () => {
    const insert = { op: "document.metric.insert", block: "b1", metric: "orders.count" };
    const result = resultOf(
      await edit("li@acme.com", "review", [
        { ...insert, text: "We shipped {{metric}} orders." },
        insert,
      ]),
    );
    const checked = await repo.run("li@acme.com", "app.check", {
      app: "review",
      draft: true,
      detail: true,
    });
    expect(checked).toMatchObject({
      ok: true,
      result: { inlineDatasets: ["metric_orders_count"] },
    });
    expect(result).toMatchObject({
      app: {
        datasets: { metric_orders_count: { measures: ["orders.count"] } },
        document: {
          blocks: [
            {
              id: "b1",
              text: "We shipped {{metric:metric_orders_count:orders.count}} orders. {{metric:metric_orders_count:orders.count}}",
            },
          ],
        },
      },
    });
  });

  it("refuses a metric the person can't query, text without a slot, and a heading", async () => {
    const insert = { op: "document.metric.insert", block: "b1", metric: "orders.count" };
    expect(
      await edit("li@acme.com", "review", [{ ...insert, metric: "orders.nope" }]),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await edit("li@acme.com", "review", [{ ...insert, text: "None" }])).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    const heading = { id: "h1", type: "heading", text: "Orders" };
    expect(
      await edit("li@acme.com", "review", [
        { op: "document.block.add", block: heading },
        { ...insert, block: "h1" },
      ]),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
