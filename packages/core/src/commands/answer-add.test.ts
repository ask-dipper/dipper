// app.add_answer: a chat answer's dataset and component copied into an app's draft, or a new app's.
import { beforeEach, describe, expect, it } from "bun:test";
import { fileIn } from "./client-repo.ts";
import { draftsRepo, SALES, type DraftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
let repo: DraftsRepo;

beforeEach(async () => {
  fake.members.set("finance", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.cogs", kind: "measure" },
    { name: "orders.channel", kind: "dimension" },
    { name: "orders.ordered_at", kind: "dimension" },
  ]);
  repo = await draftsRepo(fake.cube);
});

const LI = "li@acme.com";

const range = {
  type: "date_range",
  default: { operator: "between", start: "2026-10-01", end: "2026-10-31" },
};

const answer = {
  inputs: { range },
  dataset: {
    limit: 500,
    measures: ["orders.count"],
    dimensions: ["orders.channel"],
    timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
  },
  component: { type: "bar", x: "orders.channel", y: ["orders.count"] },
};

describe("app.add_answer", () => {
  it("retains the Sankey stages, bindings, title and counting unit in a draft", async () => {
    const dimensions = ["orders.a", "orders.b", "orders.c", "orders.d"];
    fake.members
      .get("finance")
      ?.push(...dimensions.map((name) => ({ name, kind: "dimension" as const })));
    const component = {
      type: "sankey",
      stages: ["First", "Second", "Third"],
      source_stage: "orders.a",
      source: "orders.b",
      target_stage: "orders.c",
      target: "orders.d",
      value: "orders.count",
      unit: "basket transitions",
      title: "Basket paths",
    };
    const added = await repo.run(LI, "app.add_answer", {
      app: "sales",
      answer: { dataset: { measures: ["orders.count"], dimensions }, component },
    });
    expect(added).toMatchObject({
      ok: true,
      result: {
        draft: { app: { layout: [{ id: "orders" }, { id: "margin" }, component] } },
      },
    });
  });
  it("adds the answer's input, dataset, and component to the app's draft, at the first free place", async () => {
    const added = await repo.run(LI, "app.add_answer", { app: "sales", answer });
    expect(added).toMatchObject({
      ok: true,
      result: {
        component: "count",
        draft: {
          id: "sales",
          published: true,
          problems: [],
          changed: ["count"],
          app: {
            inputs: { range },
            datasets: { count: answer.dataset },
            layout: [
              { id: "orders" },
              { id: "margin" },
              {
                ...answer.component,
                id: "count",
                dataset: "count",
                at: { x: 0, y: 8, w: 12, h: 22 },
              },
            ],
          },
        },
      },
    });
    // Nothing is published until someone publishes.
    expect(await fileIn(repo.repoDir)).toBe(SALES);
  });

  it("copies the segments an answer's query used, so the app counts the same rows", async () => {
    fake.members.get("finance")?.push({ name: "orders.returning_customers", kind: "segment" });
    const returning = { ...answer.dataset, segments: ["orders.returning_customers"] };
    const added = await repo.run(LI, "app.add_answer", {
      app: "sales",
      answer: { ...answer, dataset: returning },
    });
    expect(added).toMatchObject({
      ok: true,
      result: { draft: { problems: [], app: { datasets: { count: returning } } } },
    });
  });

  it("keeps the segment dropdown connected when another input has its name", async () => {
    await repo.run(LI, "app.add_answer", { app: "sales", answer });
    fake.members.get("finance")?.push({ name: "orders.repeat", kind: "segment" });
    const added = await repo.run(LI, "app.add_answer", {
      app: "sales",
      answer: {
        component: answer.component,
        inputs: {
          range: { type: "select", multiple: true, segments: true, options: ["orders.repeat"] },
        },
        dataset: {
          measures: ["orders.count"],
          dimensions: ["orders.channel"],
          segmentInputs: ["$range"],
        },
      },
    });
    expect(added).toMatchObject({
      ok: true,
      result: {
        draft: { problems: [], app: { datasets: { count_2: { segmentInputs: ["$range_2"] } } } },
      },
    });
  });

  it("keeps clear of names the app already uses, and shares an input defined the same way", async () => {
    await repo.run(LI, "app.add_answer", { app: "sales", answer });
    const other = { ...range, default: { operator: "in_last", count: 4, unit: "week" } };
    const again = await repo.run(LI, "app.add_answer", {
      app: "sales",
      answer: {
        ...answer,
        inputs: { range: other },
        dataset: {
          ...answer.dataset,
          filters: [
            {
              or: [
                { member: "orders.ordered_at", operator: "afterDate", values: ["$range.start"] },
                { member: "orders.ordered_at", operator: "notSet" },
              ],
            },
          ],
        },
      },
    });
    expect(again).toMatchObject({
      ok: true,
      result: {
        component: "count_2",
        draft: {
          app: {
            inputs: { range, range_2: other },
            datasets: {
              count_2: {
                timeDimension: { dateRange: "$range_2" },
                filters: [{ or: [{ values: ["$range_2.start"] }, { operator: "notSet" }] }],
              },
            },
          },
        },
      },
    });
    const same = await repo.run(LI, "app.add_answer", { app: "sales", answer });
    expect(same).toMatchObject({
      ok: true,
      result: {
        component: "count_3",
        draft: { app: { datasets: { count_3: { timeDimension: { dateRange: "$range" } } } } },
      },
    });
    expect(same).not.toHaveProperty("result.draft.app.inputs.range_3");
  });

  it("starts a new app with the title, under an id that is free", async () => {
    const added = await repo.run(LI, "app.add_answer", { title: "Weekly sales!", answer });
    expect(added).toMatchObject({
      ok: true,
      result: {
        component: "count",
        draft: {
          id: "weekly-sales",
          published: false,
          app: { title: "Weekly sales!", owner: LI, layout: [{ id: "count" }] },
        },
      },
    });
    const second = await repo.run(LI, "app.add_answer", { title: "Weekly sales", answer });
    expect(second).toMatchObject({ ok: true, result: { draft: { id: "weekly-sales-2" } } });
  });

  it("is for editors who can edit the app, and takes an app or a title, not both", async () => {
    expect(
      await repo.run("sam@acme.com", "app.add_answer", { app: "sales", answer }),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await repo.run(LI, "app.add_answer", { answer })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(
      await repo.run(LI, "app.add_answer", { app: "sales", title: "New", answer }),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await repo.run(LI, "app.add_answer", { app: "nope", answer })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
});
