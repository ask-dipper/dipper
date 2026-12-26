// How query.run reads a Cube reply (concept/datasets.md#queries).
import { expect, it } from "bun:test";
import { HIDDEN } from "@dipper/contracts";
import { startDownload } from "./download.ts";
import type { CubeQuery, QueryInput } from "./schema.ts";
import { resultOf } from "../calls/command.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(({ members }) => {
  members.set("everyone", [
    { name: "orders.count", kind: "measure", aggType: "count" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
    { name: "orders.channel", kind: "dimension" },
    { name: "orders.email", kind: "dimension", meta: { pii: true } },
  ]);
});
const count = { title: "Orders", type: "number" };
const date = { title: "Date", type: "time" } as const;
const byMonthAndDay: CubeQuery["timeDimensions"] = [
  { dimension: "orders.ordered_at", granularity: "month" },
  { dimension: "orders.ordered_at", granularity: "day" },
];
const buckets = {
  "orders.ordered_at.day": { ...date, granularity: "day" },
  "orders.ordered_at": date,
  "orders.ordered_at.month": { ...date, granularity: "month" },
};

async function query(input: QueryInput) {
  return runCommand("query.run", input, fake.as("sam@acme.com", await clientRepo(false)));
}

it("returns both time buckets in query order and leaves out the ungrouped copy", async () => {
  const month = "2025-04-01T00:00:00.000";
  const day = "2025-04-13T00:00:00.000";
  fake.replies.push({
    annotation: {
      dimensions: { "orders.channel": { title: "Channel", type: "string" } },
      timeDimensions: buckets,
      measures: { "orders.count": count },
    },
    data: [
      {
        "orders.ordered_at.day": day,
        "orders.ordered_at.month": month,
        "orders.ordered_at": day,
        "orders.channel": "Direct",
        "orders.count": "15",
      },
    ],
  });
  const reply = await query({
    measures: ["orders.count"],
    dimensions: ["orders.channel"],
    timeDimensions: byMonthAndDay,
  });
  expect(resultOf(reply)).toEqual({
    columns: [
      { name: "orders.channel", title: "Channel", type: "string" },
      { name: "orders.ordered_at.month", ...date },
      { name: "orders.ordered_at.day", ...date },
      { name: "orders.count", ...count, aggType: "count" },
    ],
    rows: [
      {
        "orders.channel": "Direct",
        "orders.ordered_at.month": month,
        "orders.ordered_at.day": day,
        "orders.count": 15,
      },
    ],
    truncated: false,
  });
});

it.each(["", "   ", "Infinity", "many"])("refuses %j as a number", async (value) => {
  fake.replies.push(
    cubeReply([{ "orders.count": value }], { measures: { "orders.count": "Orders" } }),
  );
  expect(await query({ measures: ["orders.count"] })).toMatchObject({
    ok: false,
    error: { code: "upstream" },
  });
});

it("uses the same columns for a direct reader when the decoded annotation has a different order", async () => {
  const annotation = { measures: {}, dimensions: {}, timeDimensions: buckets };
  const decoded = {
    ...annotation,
    timeDimensions: Object.fromEntries(Object.entries(buckets).reverse()),
  };
  fake.replies.push({ annotation, data: [] });
  const open = startDownload();
  const download = await open(
    fake.cube,
    {
      query: { timeDimensions: byMonthAndDay },
      groups: ["everyone"],
      timezone: "UTC",
      modelGroups: async () => Promise.resolve(["everyone"]),
    },
    () => async () =>
      Promise.resolve({ annotation: decoded, usedRollup: false, page: { count: 1 } }),
    async () => Promise.resolve({ annotation, total: 1 }),
  );
  expect(download.first).toEqual({
    columns: [
      { name: "orders.ordered_at.month", ...date },
      { name: "orders.ordered_at.day", ...date },
    ],
    total: 1,
    count: 1,
  });
});

it("masks private values, leaves missing cells null and keeps the total", async () => {
  const reply = cubeReply([{ "orders.email": "buyer@example.com" }, { "orders.count": "0" }], {
    measures: { "orders.count": "Orders" },
    dimensions: { "orders.email": "Email" },
  });
  fake.replies.push({ ...reply, total: 20 });
  expect(
    resultOf(
      await query({ measures: ["orders.count"], dimensions: ["orders.email"], total: true }),
    ),
  ).toMatchObject({
    total: 20,
    rows: [
      { "orders.email": HIDDEN, "orders.count": null },
      { "orders.email": null, "orders.count": 0 },
    ],
  });
});

it.each([
  { annotation: null, data: [] },
  { ...cubeReply([]), total: "one" },
  cubeReply([{ "orders.count": { value: 3 } }]),
])("rejects a malformed Cube reply", async (reply) => {
  fake.replies.push(reply);
  expect(await query({ measures: ["orders.count"] })).toMatchObject({
    ok: false,
    error: { code: "upstream", message: "Cube sent a reply Dipper can't read." },
  });
});
