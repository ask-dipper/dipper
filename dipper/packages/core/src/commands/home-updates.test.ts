import { expect, it } from "bun:test";
import { resultOf } from "../kernel/command.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { clientRepo, SALES } from "../test/client-repo.ts";

const cube = salesCube();
const sam = "sam@acme.com";
const withBadge = SALES.replace("type: kpi", "type: kpi, homeBadge: Orders to review");
const result = (count: number) => ({
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": count }],
});

it("counts one published queue per visible app, independently of pins and Home filters", async () => {
  const repo = await clientRepo(false, withBadge);
  const attention = async (person: string) =>
    resultOf(await runCommand("home.attention.list", {}, cube.as(person, repo)));
  cube.replies.push(result(7), result(0), result(-2));
  expect(await attention("ana@acme.com")).toEqual({ total: 0, items: [], unavailable: [] });
  expect(await attention(sam)).toEqual({
    total: 7,
    items: [{ app: "sales", title: "Weekly sales", label: "Orders to review", count: 7 }],
    unavailable: [],
  });
  expect(await attention(sam)).toEqual({ total: 0, items: [], unavailable: [] });
  expect(await attention(sam)).toEqual({
    total: 0,
    items: [],
    unavailable: [{ app: "sales", title: "Weekly sales" }],
  });
});

it("keeps the greeting separate from its daily receipt and compares the person's own numbers", async () => {
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.placed", kind: "dimension", type: "time" },
  ]);
  cube.cubeMeta.set("orders", { date: "placed" });
  const context = {
    ...cube.as(sam, await clientRepo(false)),
    ...memoryStores((e) => {
      throw e;
    }),
    homeMetrics: ["orders.count"],
  };
  const reply = (query: unknown) => {
    const source = JSON.stringify(query);
    return source.includes("granularity")
      ? { ...result(0), data: [] }
      : result(source.includes("2026-11-17") ? 75 : 100);
  };
  cube.replies.push(reply, reply, reply, reply);
  const read = await runCommand("home.greeting.get", {}, context);
  expect(read).toMatchObject({
    ok: true,
    result: { biggest: { metric: "orders.count", change: { direction: "down", text: "25%" } } },
  });
  const mark = async () => resultOf(await runCommand("home.greeting.mark", {}, context));
  expect(await mark()).toEqual({ first: true });
  expect(await mark()).toEqual({ first: false });
});

it("binds Home dates and one compatible filter, keeping a widget override out of other widgets", async () => {
  const app = SALES.replace(
    "datasets:",
    `inputs:
  period: { type: date_range, default: { operator: between, start: "2026-01-01", end: "2026-01-31" } }
  channel: { type: select, options: [East, West], default: East }
datasets:`,
  ).replace(
    "totals: { measures: [orders.count, orders.cogs] }",
    `totals:
    measures: [orders.count]
    timeDimension: { dimension: orders.placed, dateRange: $period }
    filters: [{ member: orders.channel, operator: equals, values: [$channel] }]`,
  );
  const context = {
    ...cube.as(sam, await clientRepo(false, app)),
    ...memoryStores((e) => {
      throw e;
    }),
  };
  expect(resultOf(await runCommand("home.widget.list", {}, context))).toMatchObject([
    { app: "sales", component: "orders", kind: "kpi" },
  ]);
  const add = (id: string) => ({
    op: "add",
    item: { id, kind: "component", app: "sales", component: "orders" },
  });
  const edit = async (version: number, changes: unknown[]) =>
    runCommand("home.layout.edit", { version, changes }, context);
  const updated = await edit(0, [
    add("one"),
    add("two"),
    { op: "filter", inputs: { channel: "West" } },
    { op: "filter", id: "two", inputs: { channel: "East" } },
  ]);
  expect(updated).toMatchObject({
    ok: true,
    result: {
      bindings: [
        { id: "one", values: { period: { unit: "day", count: 7 }, channel: "West" }, ignored: [] },
        { id: "two", values: { channel: "East" }, ignored: ["channel"] },
      ],
    },
  });
  expect(await edit(1, [{ op: "filter", inputs: { channel: "Invented" } }])).toMatchObject({
    ok: false,
  });
  // An invalid shared setting must not be stored even if every widget overrides it today.
  expect(
    await edit(1, [
      { op: "filter", id: "one", inputs: { channel: "West" } },
      { op: "filter", inputs: { channel: "Invented" } },
    ]),
  ).toMatchObject({ ok: false });
  expect(await edit(1, [{ op: "filter", inputs: { unknown: 3 } }])).toMatchObject({ ok: false });
  expect(
    await edit(1, [
      { op: "remove", id: "one" },
      { op: "remove", id: "two" },
    ]),
  ).toMatchObject({ ok: true, result: { layout: { filters: {} } } });
  expect(resultOf(await runCommand("home.layout.get", {}, context))).toHaveProperty(
    "layout.filters",
    {},
  );
});

it("reads defaults without a store and refuses to claim it saved an edit", async () => {
  const context = cube.as(sam, await clientRepo(false));
  expect(resultOf(await runCommand("home.layout.get", {}, context))).toMatchObject({
    version: 0,
    canSave: false,
    canSetStarter: false,
  });
  expect(
    await runCommand("home.layout.edit", { version: 0, changes: [{ op: "tidy" }] }, context),
  ).toMatchObject({ ok: false, error: { code: "not_set_up" } });
});

it("keeps inputs an interactive custom widget sets even if its own dataset does not read them", async () => {
  const app = SALES.replace(
    "datasets:",
    `inputs:
  channel: { type: select, options: [East, West] }
  unused: { type: select, options: [One, Two] }
datasets:`,
  )
    .replace("type: kpi", "type: custom")
    .replace(
      "field: orders.count",
      "source: components/by-channel/index.tsx, title: Choose a channel, sets: [channel]",
    );
  const context = {
    ...cube.as(sam, await clientRepo(false, app)),
    ...memoryStores((error) => {
      throw error;
    }),
  };
  const tile = { id: "channels", kind: "component", app: "sales", component: "orders" };
  const save = await runCommand(
    "home.layout.edit",
    {
      version: 0,
      changes: [
        { op: "add", item: tile },
        { op: "filter", id: tile.id, inputs: { channel: "West" } },
      ],
    },
    context,
  );
  expect(save).toMatchObject({ ok: true });
  const home = resultOf(await runCommand("home.layout.get", {}, context));
  expect(home).toMatchObject({
    bindings: [{ values: { channel: "West" }, inputs: { channel: { type: "select" } } }],
  });
  expect(home).not.toHaveProperty("bindings.0.inputs.unused");
});
