// A split chart's series keep their order and colors from load to load, whatever order Cube
// returns tied rows in: Acme's "Monthly spend by platform", from the dataset to the chart.
import { runCommand, startFakeCube, fixtureRepo } from "@dipper/core";
import { DatasetResult } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { chartData } from "./client/data/series.ts";

const DATE = "paid_ads.report_date";
const PLATFORM = "paid_ads.platform";
const SPEND = "paid_ads.spend";
const MONTH = `${DATE}.month`;

const Ordered = Type.Object({ order: Type.Array(Type.Tuple([Type.String(), Type.String()])) });

const rows: Record<string, string>[] = ["2026-09-01", "2026-10-01"].flatMap((month) =>
  ["Meta", "Google", "TikTok"].map((platform) => ({
    [MONTH]: `${month}T00:00:00.000`,
    [PLATFORM]: platform,
    [SPEND]: "10",
  })),
);

/** Sorts by the query's order alone, so rows that tie keep the order they were given in. */
function sorted(given: typeof rows, query: unknown): typeof rows {
  const { order } = Value.Parse(Ordered, query);
  return given.toSorted((a, b) => {
    for (const [member] of order) {
      const column = member === DATE ? MONTH : member;
      const difference = (a[column] ?? "").localeCompare(b[column] ?? "");
      if (difference !== 0) {
        return difference;
      }
    }
    return 0;
  });
}

async function seriesFrom(given: typeof rows) {
  const fake = await startFakeCube({
    load: (query, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          annotation: {
            measures: { [SPEND]: { title: "Spend", type: "number" } },
            dimensions: { [PLATFORM]: { title: "Platform", type: "string" } },
            timeDimensions: { [MONTH]: { title: "Date", type: "time" } },
          },
          data: sorted(given, query),
        }),
      );
    },
  });
  fake.members.set("everyone", [
    { name: SPEND, kind: "measure" },
    { name: PLATFORM, kind: "dimension", type: "string" },
    { name: DATE, kind: "dimension", type: "time" },
  ]);
  try {
    const reply = await runCommand(
      "dataset.run",
      { app: "executive-overview", dataset: "monthly_platform_spend" },
      {
        person: {
          email: "sam@acme.com",
          role: "viewer",
          admin: false,
          support: false,
          groups: ["everyone"],
        },
        cube: fake.cube,
        repoDir: await fixtureRepo(),
        timezone: "America/New_York",
        weekStart: "monday",
        surface: { name: "web", via: "session" },
        now: () => new Date("2026-11-18T14:00:00.000Z"),
      },
    );
    if (!reply.ok) {
      throw new Error(reply.error.message);
    }
    const result = Value.Parse(DatasetResult, reply.result);
    const chart = chartData({ x: DATE, y: [SPEND] }, result, {}, [PLATFORM, DATE]);
    return chart?.series.map(({ label, color }) => ({ label, color }));
  } finally {
    fake.close();
  }
}

it("draws tied rows as the same series, in the same order and colors", async () => {
  const first = await seriesFrom(rows);
  expect(first?.map(({ label }) => label)).toEqual(["Google", "Meta", "TikTok"]);
  expect(await seriesFrom(rows.toReversed())).toEqual(first);
});
