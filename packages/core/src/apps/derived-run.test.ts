// A derived dataset run over its upstreams, which a fake Cube on this machine answers.
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { testContext } from "../test/context.ts";
import { openDatasetCsv } from "./export.ts";
import { datasetRunner, runDataset } from "./run.ts";
import { parseDocument } from "yaml";
import { applyOp } from "./ops/apply.ts";
import { checkApp } from "./check.ts";
import type { App } from "@dipper/contracts";

/** The made-up client, whose access.yaml says which groups see what. */
const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const NOVEMBER = { operator: "between" as const, start: "2026-11-01", end: "2026-11-07" };
const COMPARED = { ...NOVEMBER, compare: "previous_period" as const };

const APP: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    range: { type: "date_range", default: NOVEMBER },
    channel: { type: "select", options: { dimension: "orders.channel" } },
    floor: { type: "number" },
  },
  datasets: {
    revenue: {
      measures: ["orders.net_revenue"],
      dimensions: ["orders.channel"],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      compare: true,
    },
    costs: { measures: ["orders.cogs"], dimensions: ["orders.channel"] },
    margin: {
      source: "derived",
      sql: "SELECT r.orders_channel, orders_net_revenue - orders_cogs AS margin FROM revenue r JOIN costs c ON r.orders_channel = c.orders_channel ORDER BY 1",
    },
    picked: {
      source: "derived",
      sql: "SELECT $channel AS picked, count(*) AS matches, $range.start AS first_day, $RANGE.end AS day_after, $floor + 1 AS above, '$channel' AS quoted FROM costs WHERE orders_channel = $channel -- $nope",
    },
    best: {
      source: "derived",
      sql: "SELECT max(margin) AS best, (SELECT sum(orders_cogs) FROM costs) AS cost FROM margin",
    },
  },
  layout: [],
};

const channel = { "orders.channel": { title: "Channel", type: "string" } };

const revenueReply = (web: string, pos: string) => ({
  annotation: {
    measures: { "orders.net_revenue": { title: "Net revenue", type: "number" } },
    dimensions: channel,
    timeDimensions: {},
  },
  data: [
    { "orders.channel": "web", "orders.net_revenue": web },
    { "orders.channel": "pos", "orders.net_revenue": pos },
  ],
});

const costsReply = (rows: Record<string, string>[]) => ({
  annotation: {
    measures: { "orders.cogs": { title: "Cost of goods", type: "number" } },
    dimensions: channel,
    timeDimensions: {},
  },
  data: rows,
});

const COSTS = [
  { "orders.channel": "pos", "orders.cogs": "10" },
  { "orders.channel": "web", "orders.cogs": "40" },
];

/** Answers each load by what it asks for, since the loads run at once. */
function reply(query: unknown): Record<string, unknown> {
  const text = JSON.stringify(query);
  if (text.includes("orders.cogs")) {
    return costsReply(COSTS);
  }
  return text.includes("2026-11-01") ? revenueReply("100", "30") : revenueReply("90", "15");
}

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

beforeEach(() => {
  fake.replies.length = 0;
  fake.queries.length = 0;
  fake.members.delete("finance");
  fake.members.set("everyone", [
    { name: "orders.net_revenue", kind: "measure", aggType: "sum" },
    { name: "orders.cogs", kind: "measure", aggType: "sum" },
    { name: "orders.channel", kind: "dimension" },
    { name: "orders.ordered_at", kind: "dimension" },
  ]);
});

function context(): Context {
  return testContext({
    person: {
      email: "sam@acme.com",
      role: "viewer",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    cube: fake.cube,
    repoDir,
  });
}

const run = async (dataset: string, inputs: Record<string, unknown> = {}) =>
  runDataset(context(), { app: APP, dataset, inputs });

describe("runDataset on a derived dataset", () => {
  it("joins the datasets declared above it, each under its name", async () => {
    fake.replies.push(reply, reply);
    expect(await run("margin")).toEqual({
      columns: [
        { name: "orders.channel", title: "Channel", type: "string" },
        { name: "margin", title: "margin", type: "number" },
      ],
      current: {
        dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-07" }] },
        rows: [
          { "orders.channel": "pos", margin: 20 },
          { "orders.channel": "web", margin: 60 },
        ],
        truncated: false,
      },
      comparison: null,
      note: null,
    });
    expect(fake.queries).toHaveLength(2);
  });

  it("runs the SQL again over the comparison rows of an upstream that compares", async () => {
    fake.replies.push(reply, reply, reply);
    const result = await run("margin", { range: COMPARED });
    // Costs has no comparison, so both periods read its current rows.
    expect(fake.queries).toHaveLength(3);
    expect(result.current.rows).toEqual([
      { "orders.channel": "pos", margin: 20 },
      { "orders.channel": "web", margin: 60 },
    ]);
    expect(result.comparison).toEqual({
      compare: "previous_period",
      dates: { match: "in", periods: [{ first: "2026-10-25", last: "2026-10-31" }] },
      rows: [
        { "orders.channel": "pos", margin: 5 },
        { "orders.channel": "web", margin: 50 },
      ],
      truncated: false,
    });
  });

  describe("with compare: true of its own", () => {
    const dated = { dimension: "orders.ordered_at", dateRange: "$range" };
    const sql =
      "SELECT r.orders_channel, orders_net_revenue - orders_cogs AS margin FROM revenue r JOIN costs c ON r.orders_channel = c.orders_channel ORDER BY 1";
    const app = (revenueCompares: boolean, derivedCompares: boolean): App => ({
      ...APP,
      datasets: {
        revenue: {
          measures: ["orders.net_revenue"],
          dimensions: ["orders.channel"],
          timeDimension: dated,
          ...(revenueCompares ? { compare: true } : {}),
        },
        costs: { measures: ["orders.cogs"], dimensions: ["orders.channel"], timeDimension: dated },
        margin: { source: "derived", sql, ...(derivedCompares ? { compare: true } : {}) },
      },
    });
    /** Costs that differ by period too: 10 and 40 now, 5 and 20 before. */
    const byPeriod = (query: unknown): Record<string, unknown> => {
      const text = JSON.stringify(query);
      if (!text.includes("orders.cogs")) {
        return reply(query);
      }
      return text.includes("2026-11-01")
        ? costsReply(COSTS)
        : costsReply([
            { "orders.channel": "pos", "orders.cogs": "5" },
            { "orders.channel": "web", "orders.cogs": "20" },
          ]);
    };
    const EARLIER = [
      { "orders.channel": "pos", margin: 10 },
      { "orders.channel": "web", margin: 70 },
    ];

    it("has the datasets it reads fetch the comparison, though they don't compare themselves", async () => {
      fake.replies.push(byPeriod, byPeriod, byPeriod, byPeriod);
      const result = await runDataset(context(), {
        app: app(false, true),
        dataset: "margin",
        inputs: { range: COMPARED },
      });
      expect(fake.queries).toHaveLength(4);
      expect(result.current.rows).toEqual([
        { "orders.channel": "pos", margin: 20 },
        { "orders.channel": "web", margin: 60 },
      ]);
      expect(result.comparison).toEqual({
        compare: "previous_period",
        dates: { match: "in", periods: [{ first: "2026-10-25", last: "2026-10-31" }] },
        rows: EARLIER,
        truncated: false,
      });
    });

    it("leaves a dataset it reads without a comparison when that one is run by itself", async () => {
      fake.replies.push(byPeriod);
      const result = await runDataset(context(), {
        app: app(false, true),
        dataset: "revenue",
        inputs: { range: COMPARED },
      });
      expect(result.comparison).toBeNull();
      expect(fake.queries).toHaveLength(1);
    });

    it("shares repeated reads on one page but keeps a derived comparison separate", async () => {
      fake.replies.push(byPeriod, byPeriod, byPeriod, byPeriod, byPeriod);
      const read = datasetRunner(context(), {
        app: app(false, true),
        inputs: { range: COMPARED },
      });
      const [revenue, margin, again] = await Promise.all([
        read("revenue"),
        read("margin"),
        read("margin"),
      ]);
      expect(revenue.comparison).toBeNull();
      expect(margin.comparison?.rows).toEqual(EARLIER);
      expect(again).toBe(margin);
      expect(fake.queries).toHaveLength(5);
    });

    it("has no comparison when the viewer picked none", async () => {
      fake.replies.push(byPeriod, byPeriod);
      const result = await runDataset(context(), {
        app: app(false, true),
        dataset: "margin",
        inputs: {},
      });
      expect(result.comparison).toBeNull();
      expect(fake.queries).toHaveLength(2);
    });

    it("never mixes periods: when one dataset it reads compares, the others fetch the comparison too", async () => {
      fake.replies.push(byPeriod, byPeriod, byPeriod, byPeriod);
      const result = await runDataset(context(), {
        app: app(true, false),
        dataset: "margin",
        inputs: { range: COMPARED },
      });
      expect(fake.queries).toHaveLength(4);
      expect(result.comparison?.rows).toEqual(EARLIER);
    });
  });

  it("binds inputs as typed parameters, leaving text and comments alone", async () => {
    fake.replies.push(reply);
    const result = await run("picked", { channel: "web", floor: 2 });
    expect(result.columns.map(({ name, type }) => [name, type])).toEqual([
      ["picked", "string"],
      ["matches", "number"],
      ["first_day", "time"],
      ["day_after", "time"],
      ["above", "number"],
      ["quoted", "string"],
    ]);
    expect(result.current.rows).toEqual([
      {
        picked: "web",
        matches: 1,
        first_day: "2026-11-01T00:00:00.000",
        // The day after the range's last.
        day_after: "2026-11-08T00:00:00.000",
        above: 3,
        quoted: "$channel",
      },
    ]);
  });

  it("gives the comparison run the comparison's dates", async () => {
    const app: App = {
      ...APP,
      datasets: {
        revenue: APP.datasets?.["revenue"] ?? {},
        first: { source: "derived", sql: "SELECT $range.start AS first_day FROM revenue LIMIT 1" },
      },
    };
    fake.replies.push(reply, reply);
    const result = await runDataset(context(), {
      app,
      dataset: "first",
      inputs: { range: COMPARED },
    });
    expect(result.current.rows).toEqual([{ first_day: "2026-11-01T00:00:00.000" }]);
    expect(result.comparison?.rows).toEqual([{ first_day: "2026-10-25T00:00:00.000" }]);
  });

  it("gives each compared date input its own comparison dates, from the upstream that compares it", async () => {
    const revenue = {
      measures: ["orders.net_revenue"],
      dimensions: ["orders.channel"],
      compare: true,
    };
    const app: App = {
      ...APP,
      inputs: { ...APP.inputs, later: { type: "date_range", default: NOVEMBER } },
      datasets: {
        a: { ...revenue, timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" } },
        b: { ...revenue, timeDimension: { dimension: "orders.ordered_at", dateRange: "$later" } },
        both: {
          source: "derived",
          sql: "SELECT $range.start AS s1, $later.start AS s2 FROM a, b LIMIT 1",
        },
      },
    };
    const later = {
      ...NOVEMBER,
      start: "2026-11-02",
      end: "2026-11-08",
      compare: "previous_period",
    };
    fake.replies.push(reply, reply, reply, reply);
    const result = await runDataset(context(), {
      app,
      dataset: "both",
      inputs: { range: COMPARED, later },
    });
    expect(result.comparison?.rows).toEqual([
      { s1: "2026-10-25T00:00:00.000", s2: "2026-10-26T00:00:00.000" },
    ]);
  });

  it("never reads an input's value as SQL", async () => {
    const attack = "web' OR '1'='1'; DROP TABLE costs; --";
    fake.replies.push(reply);
    const result = await run("picked", { channel: attack });
    expect(result.current.rows).toEqual([
      {
        picked: attack,
        matches: 0,
        first_day: "2026-11-01T00:00:00.000",
        day_after: "2026-11-08T00:00:00.000",
        // An input without a value is null, and keeps its type.
        above: null,
        quoted: "$channel",
      },
    ]);
  });

  it("reads a derived dataset declared above it, running each Cube dataset once", async () => {
    fake.replies.push(reply, reply);
    const result = await run("best");
    expect(result.current.rows).toEqual([{ best: 60, cost: 50 }]);
    // Best reads margin and costs, and margin reads costs too.
    expect(fake.queries).toHaveLength(2);
  });

  it("refuses SQL that isn't one SELECT over its upstreams", async () => {
    const app: App = {
      ...APP,
      datasets: {
        costs: APP.datasets?.["costs"] ?? {},
        dropped: { source: "derived", sql: "DROP TABLE costs" },
        files: { source: "derived", sql: "SELECT * FROM costs, read_csv('/etc/passwd')" },
      },
    };
    fake.replies.push(reply);
    expect(
      await rejectionOf(runDataset(context(), { app, dataset: "dropped", inputs: {} })),
    ).toMatchObject({
      code: "invalid_input",
      message: "The SQL must be one SELECT over the table costs.",
    });
    fake.replies.push(reply);
    expect(
      await rejectionOf(runDataset(context(), { app, dataset: "files", inputs: {} })),
    ).toMatchObject({ code: "invalid_input" });
  });

  it("runs as the person, so an upstream they can't see fails the derived dataset", async () => {
    fake.members.set("everyone", [
      { name: "orders.net_revenue", kind: "measure", aggType: "sum" },
      { name: "orders.channel", kind: "dimension" },
      { name: "orders.ordered_at", kind: "dimension" },
    ]);
    fake.members.set("finance", [{ name: "orders.cogs", kind: "measure", aggType: "sum" }]);
    fake.replies.push(reply);
    expect(await rejectionOf(run("margin"))).toMatchObject({ code: "restricted" });
    // Revenue's load was already on its way, so the next test waits for it.
    await eventually(() => {
      expect(fake.queries).toHaveLength(1);
    });
  });
});

it("keeps SQL table aliases and CSV results separate after a card disconnects two levels upstream", async () => {
  const app: App = {
    ...APP,
    datasets: {
      costs: {
        measures: ["orders.cogs"],
        dimensions: ["orders.channel"],
        filters: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }],
      },
      part: { source: "derived", sql: "select * from costs" },
      total: { source: "derived", sql: "select sum(orders_cogs) as cost from part" },
    },
    layout: ["first", "second"].map((id, i) => ({
      id,
      type: "table",
      dataset: "total",
      at: { x: 6 * i, y: 0, w: 6, h: 8 },
    })),
  };
  const doc = applyOp(
    parseDocument(JSON.stringify(app)),
    {
      op: "input.configure",
      name: "channel",
      connections: [{ card: "first", source: "costs", field: null }],
    },
    "monday",
  );
  const checked = checkApp(doc.toJS(), "monday");
  if (!checked.ok) {
    throw new Error(checked.problems.join(" "));
  }
  const answer = (query: unknown) =>
    costsReply(JSON.stringify(query).includes("web") ? COSTS.slice(1) : COSTS);
  for (const [dataset, expected] of [
    ["total", 40],
    ["total_2", 50],
  ] as const) {
    fake.replies.push(answer, answer, answer);
    const request = { app: checked.app, dataset, inputs: { channel: "web" } };
    for (let i = 0; i < 2; i++) {
      const result = await runDataset(context(), request);
      expect(result.current.rows).toEqual([{ cost: expected }]);
    }
    let csv = "";
    for await (const piece of await openDatasetCsv(context(), request)) {
      csv += piece;
    }
    expect(csv).toBe(`cost\r\n${String(expected)}\r\n`);
  }
  expect(fake.queries).toHaveLength(6);
  for (const query of fake.queries.slice(0, 3)) {
    expect(query).toMatchObject({
      filters: [{ member: "orders.channel", operator: "equals", values: ["web"] }],
    });
  }
  for (const query of fake.queries.slice(3)) {
    expect(query).not.toHaveProperty("filters");
  }
});
describe("openDatasetCsv on a derived dataset", () => {
  const csv = async (inputs: Record<string, unknown>): Promise<string> => {
    const pieces = await openDatasetCsv(context(), { app: APP, dataset: "margin", inputs });
    let text = "";
    for await (const piece of pieces) {
      text += piece;
    }
    return text;
  };

  it("writes the rows the SQL returns", async () => {
    fake.replies.push(reply, reply);
    expect(await csv({})).toBe("Channel,margin\r\npos,20\r\nweb,60\r\n");
  });

  it("marks each row's period when there is a comparison", async () => {
    fake.replies.push(reply, reply, reply);
    expect(await csv({ range: COMPARED })).toBe(
      "period,Channel,margin\r\ncurrent,pos,20\r\ncurrent,web,60\r\ncomparison,pos,5\r\ncomparison,web,50\r\n",
    );
  });
});
