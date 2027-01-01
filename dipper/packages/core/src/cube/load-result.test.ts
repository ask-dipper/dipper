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
