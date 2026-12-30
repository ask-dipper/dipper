// Pages a download through the real Cube in the local stack (compose.yaml), which must send each
// query's total. `pnpm test:stack` starts the stack first.
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readTestStack } from "../config.ts";
import type { LoadRequest } from "./client.ts";
import { startDownload } from "./download.ts";

const { cube } = readTestStack();

it("reads Cube's total with the first page, then the rest of the rows a page at a time", async () => {
  const request: LoadRequest = {
    query: {
      measures: ["orders.count"],
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          granularity: "day",
          dateRange: ["2025-03-01", "2025-03-07"],
        },
      ],
    },
    groups: ["everyone"],
    timezone: "America/New_York",
    modelGroups: async () => Promise.resolve(["everyone"]),
  };
  const opened = await startDownload({ maxRows: 100, ms: 60_000 }, 3)(cube, request);
  expect(opened.first).toMatchObject({ total: 7 });
  expect(opened.first.rows).toHaveLength(3);
  const days = opened.first.rows.map((row) => row["orders.ordered_at.day"]);
  for await (const page of opened.rest) {
    days.push(...page.rows.map((row) => row["orders.ordered_at.day"]));
  }
  expect(days).toEqual([1, 2, 3, 4, 5, 6, 7].map((day) => `2025-03-0${String(day)}T00:00:00.000`));
  expect(
    await rejectionOf(startDownload({ maxRows: 6, ms: 60_000 }, 3)(cube, request)),
  ).toMatchObject({
    code: "over_limit",
  });
});
