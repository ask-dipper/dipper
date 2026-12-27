// app.check returns what the page works out over an app's rows (concept/agent-runtime.md): a KPI's
// change, a driver tree's drivers and waterfall, a chart's lines, a trendline, and highlights.
import { beforeEach, expect, it } from "bun:test";
import { driverSliceId } from "../apps/kinds/driver-tree-split.ts";
import { summaryData } from "../apps/summary-evidence.ts";
import { summaryView } from "../apps/summary-view.ts";
import { parsedJson } from "../json.ts";
import { DRIVER_APP } from "../test/driver-app.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

const MEASURES = ["revenue", "count", "aov", "web", "store", "margin"].map(
  (name) => `orders.${name}`,
);
const annotated = (names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, { title: name, type: "number" }]));

const total = (numbers: readonly number[]) => ({
  annotation: {
    measures: {
      ...annotated(MEASURES),
      "orders.margin": { title: "Margin", type: "number", format: "percent" },
    },
    dimensions: {},
    timeDimensions: {},
  },
  data: [Object.fromEntries(MEASURES.map((name, at) => [name, numbers[at]]))],
});

const CHANNELS = [
  ["Web", 300, 30],
  ["Store", 200, 20],
  ["Phone", 100, 10],
] as const;
const byChannel = (rows: readonly (readonly [string, number, number])[] = CHANNELS) => ({
  annotation: {
    measures: annotated(["orders.revenue", "orders.count"]),
    dimensions: { "orders.channel": { title: "Channel", type: "string" } },
    timeDimensions: {},
  },
  data: rows.map(([channel, revenue, count]) => ({
    "orders.channel": channel,
    "orders.revenue": revenue,
    "orders.count": count,
  })),
});

/** This week and the week before, whichever is asked for first. */
const weeks = (query: unknown) =>
  JSON.stringify(query).includes("2026-11-11")
    ? total([1200, 12, 100, 8, 4, 0.4])
    : total([1000, 10, 100, 5, 5, 0.386]);

beforeEach(async () => {
  fake.members.set("everyone", [
    ...MEASURES.map((name) => ({
      name,
      kind: "measure" as const,
      type: "number",
      aggType: "sum",
    })),
    { name: "orders.channel", kind: "dimension", type: "string" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  fake.replies.length = 0;
  repo = await draftsRepo(fake.cube, DRIVER_APP);
});

const check = async (components: string[], more: object = {}) =>
  repo.run("sam@acme.com", "app.check", { app: "sales", components, ...more });

it("gives a KPI's change in points for a percent, and whether it is good", async () => {
  fake.replies.push(weeks, weeks);
  const reply = await check(["margin"]);
  expect(reply).toMatchObject({
    ok: true,
    result: {
      components: [
        { change: { text: "1.4 pts", direction: "up", verdict: "good", previous: 0.386 } },
      ],
    },
  });
});

const WITH_LINES = `${DRIVER_APP.replace("better: higher", "sparkline: true").replace(
  "id: revenue",
  "id: revenue\n      sparkline: true",
)}  - { id: orders, type: kpi, dataset: totals, field: orders.count, sparkline: true, at: { x: 0, y: 70, w: 6, h: 11 } }
  - { id: brief, type: dynamic_summary, prompt: Compare orders and margin., context: [orders, margin], at: { x: 6, y: 70, w: 6, h: 11 } }
`;

it("reads each period once for the totals and once for the lines across KPIs and a tree", async () => {
  repo = await draftsRepo(fake.cube, WITH_LINES);
  fake.replies.push(weeks, weeks, weeks, weeks);
  const reply = await check(["margin", "orders", "tree"]);
  expect(reply).toMatchObject({
    ok: true,
    result: { components: [{ state: "drawn" }, { state: "drawn" }, { state: "drawn" }] },
  });
  expect(fake.queries).toHaveLength(4);
  expect(
    fake.queries.filter((query) => JSON.stringify(query).includes('"granularity"')),
  ).toHaveLength(2);
});

it("shares a line across a summary's cards but reads it again for a new summary", async () => {
  repo = await draftsRepo(fake.cube, WITH_LINES);
  const context = repo.as("sam@acme.com");
  const view = await summaryView(context, { app: "sales", component: "brief" });
  for (const count of [4, 8]) {
    fake.replies.push(weeks, weeks, weeks, weeks);
    const { data } = await summaryData(context, view, null);
    expect(parsedJson(data)).toMatchObject({
      cards: [
        { id: "margin", trend: { fields: ["orders.margin"] } },
        { id: "orders", trend: { fields: ["orders.count"] } },
      ],
    });
    expect(fake.queries).toHaveLength(count);
  }
});

it("reports a shared line's failure on both cards", async () => {
  repo = await draftsRepo(fake.cube, WITH_LINES.replace(", compare: previous_period", ""));
  const answer = (query: unknown) =>
    JSON.stringify(query).includes('"granularity"') ? undefined : weeks(query);
  fake.replies.push(answer, answer);
  const failed = {
    state: "failed",
    problem: "Its sparkline can't be drawn: Cube failed (500): No reply queued.",
  };
  expect(await check(["orders", "margin"])).toMatchObject({
    ok: true,
    result: { components: [failed, failed] },
  });
  expect(fake.queries).toHaveLength(2);
});

it("leaves a driver tree's detail out unless asked", async () => {
  fake.replies.push(weeks, weeks);
  const reply = await check(["tree"]);
  expect(reply).toMatchObject({ ok: true, result: { components: [{ state: "drawn", rows: 3 }] } });
  expect(JSON.stringify(reply)).not.toContain("contribution");
});

it("gives each driver's part in the change, the waterfall, and the closed branches", async () => {
  fake.replies.push(weeks, weeks);
  expect(await check(["tree"], { detail: true })).toMatchObject({
    ok: true,
    result: {
      components: [
        {
          tree: {
            nodes: [
              { id: "revenue", value: 1200, previous: 1000, change: 200 },
              { id: "count", parent: "revenue", contribution: 200, shareOfChange: 1 },
              { id: "aov", parent: "revenue", contribution: 0 },
            ],
            waterfall: [
              { node: "count", value: 200 },
              { node: "aov" },
              { kind: "total", value: 200 },
            ],
            collapsed: ["count"],
          },
        },
      ],
    },
  });
});

it("opens every branch with expand", async () => {
  fake.replies.push(weeks, weeks);
  const reply = await check(["tree"], { detail: true, expand: true });
  expect(reply).toMatchObject({
    ok: true,
    result: {
      components: [
        {
          rows: 5,
          tree: {
            nodes: [
              { id: "revenue" },
              { id: "count" },
              { id: "web", contribution: 3, rootContribution: 300 },
              { id: "store", contribution: -1, rootContribution: -100 },
              { id: "aov" },
            ],
          },
        },
      ],
    },
  });
  expect(reply).not.toHaveProperty("result.components.0.tree.collapsed");
});

/** Web up 3 orders and Store down 1, for this week and the week before. */
const split = (query: unknown) =>
  byChannel(
    JSON.stringify(query).includes("2026-11-11")
      ? [
          ["Store", 400, 4],
          ["Web", 800, 8],
        ]
      : [
          ["Store", 500, 5],
          ["Web", 500, 5],
        ],
  );

it("keeps the parent line and both channel lines separate after splitting a tree", async () => {
  repo = await draftsRepo(fake.cube, WITH_LINES);
  fake.replies.push(weeks, weeks, split, split);
  const line = [weeks, weeks];
  fake.replies.push(...line, ...line, ...line);
  const splits = [{ component: "tree", node: "revenue", dimension: "orders.channel" }];
  expect(await check(["tree"], { splits })).toMatchObject({
    ok: true,
    result: { components: [{ state: "drawn", rows: 3 }] },
  });
  expect(fake.queries).toHaveLength(10);
});

it("splits a node by a dimension, ranked, and refuses one it can't split", async () => {
  const asked = { component: "tree", node: "count", dimension: "orders.channel" };
  fake.replies.push(weeks, weeks, split, split);
  expect(await check(["tree"], { detail: true, splits: [asked] })).toMatchObject({
    ok: true,
    result: {
      components: [
        {
          state: "drawn",
          tree: {
            nodes: [
              { id: "revenue" },
              { id: "count" },
              { label: "Web", parent: "count", contribution: 3, shareOfChange: 0.75 },
              { label: "Store", parent: "count", contribution: -1, shareOfChange: 0.25 },
              { id: "aov" },
            ],
          },
        },
      ],
    },
  });
  fake.replies.length = 0;
  fake.replies.push(weeks, weeks);
  expect(await check(["tree"], { splits: [{ ...asked, node: "web" }] })).toHaveProperty(
    "error.message",
    expect.stringContaining("shows no node web"),
  );
  expect(await check(["margin"], { splits: [asked] })).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("splits no node deeper than the page does", async () => {
  const deep = (id: string, children = "") =>
    `{ id: ${id}, dataset: totals, field: orders.count${children} }`;
  const under = (child: string) => `, relation: sum, children: [${child}]`;
  const chain = deep("d2", under(deep("d3", under(deep("d4", under(deep("d5")))))));
  repo = await draftsRepo(
    fake.cube,
    DRIVER_APP.replace("{ id: web, dataset: totals, field: orders.web }", chain),
  );
  const asked = { component: "tree", dimension: "orders.channel" };
  const splitAt = async (node: string) =>
    check(["tree"], { expand: true, splits: [{ ...asked, node }] });
  fake.replies.push(weeks, weeks, split, split);
  expect(await splitAt("d4")).toMatchObject({
    ok: true,
    result: { components: [{ state: "drawn" }] },
  });
  fake.replies.length = 0;
  fake.replies.push(weeks, weeks, split, split);
  const refused = await splitAt("d5");
  expect(refused.ok ? "" : refused.error.message).toContain("too deep");
});

it("drops the splits under a node that is split again, and won't split by one dimension twice", async () => {
  fake.members.get("everyone")?.push({ name: "orders.region", kind: "dimension", type: "string" });
  const byRegion = {
    annotation: {
      measures: annotated(["orders.count"]),
      dimensions: { "orders.region": { title: "Region", type: "string" } },
      timeDimensions: {},
    },
    data: [
      { "orders.region": "East", "orders.count": 9 },
      { "orders.region": "West", "orders.count": 3 },
    ],
  };
  const channel = { component: "tree", node: "count", dimension: "orders.channel" };
  const region = { ...channel, dimension: "orders.region" };
  const web = driverSliceId("count", "orders.channel", "Web");
  const slice = { ...region, node: web };
  fake.replies.push(weeks, weeks, split, split);
  fake.replies.push(...Array.from({ length: 4 }, () => byRegion), split, split);
  const splits = [channel, slice, region, channel];
  const reply = await check(["tree"], { detail: true, splits });
  // Splitting the count by region dropped Web's regions, so its next split by channel has none.
  expect(reply).toMatchObject({ ok: true, result: { components: [{ rows: 5 }] } });
  expect(reply).not.toHaveProperty("result.components.0.tree.nodes.5");
  fake.replies.length = 0;
  fake.replies.push(weeks, weeks, split, split);
  expect(await check(["tree"], { splits: [channel, { ...channel, node: web }] })).toHaveProperty(
    "error.message",
    expect.stringContaining("already split by orders.channel"),
  );
});

it("gives a table's highlights and a chart's reference lines", async () => {
  fake.replies.push(byChannel());
  expect(await check(["rows", "bars"], { detail: true })).toMatchObject({
    ok: true,
    result: {
      components: [
        {
          id: "rows",
          highlighted: 1,
          highlights: [{ row: 1, label: "Web", cells: { "orders.revenue": "good" } }],
        },
        { id: "bars", lines: [{ value: 200, text: "Target 200" }, { value: 200 }] },
      ],
    },
  });
});

it("draws a line and a layer where their datasets put them, and says when it can't", async () => {
  fake.replies.push(byChannel(), byChannel());
  expect(await check(["goal_bars"], { detail: true })).toMatchObject({
    result: {
      components: [
        {
          state: "drawn",
          lines: [{ value: 200, text: "Target 200" }],
          layers: [{ label: "Orders", source: "governed", points: 3 }],
          note: "The line Stretch has no value: dataset goals has no number for unset. Goal isn't drawn: its data has no column to line up with the chart's x.",
        },
      ],
    },
  });
});

it("gives a trendline's place, and says why one isn't drawn without being asked", async () => {
  fake.replies.push(byChannel());
  expect(await check(["dots"], { detail: true })).toMatchObject({
    ok: true,
    result: {
      components: [
        {
          trend: {
            name: "Linear trend",
            points: [
              { x: 10, y: 100 },
              { x: 30, y: 300 },
            ],
          },
        },
      ],
    },
  });
  fake.replies.push(byChannel(CHANNELS.slice(0, 1)));
  expect(await check(["dots"])).toHaveProperty(
    "result.components.0.note",
    expect.stringContaining("trend"),
  );
});
