// A dataset's CSV, a page at a time, against a fake Cube on this machine.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../command.ts";
import type * as Download from "../cube/download.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { openDatasetCsv } from "./export.ts";
import type { App } from "@dipper/contracts";

const app: App = {
  id: "sales",
  title: "Sales",
  layout: [],
  inputs: { range: { type: "date_range" } },
  datasets: {
    daily: {
      dimensions: ["orders.channel"],
      measures: ["orders.count"],
      timeDimension: { dimension: "orders.created_at", granularity: "day", dateRange: "$range" },
      compare: true,
    },
  },
};
const range = { operator: "between", start: "2026-01-01", end: "2026-04-10" };
const compared = { ...range, compare: "previous_period" };
/**
 * The download's rows a request, so a reply this long has another page after it. Smaller than
 * Cube's 50,000, which made a busy CI machine take seconds to send and read the pages.
 */
const PAGE = vi.hoisted(() => 1_000);
vi.mock(import("../cube/download.ts"), async (importOriginal) => {
  const actual: typeof Download = await importOriginal();
  return { ...actual, startDownload: () => actual.startDownload(undefined, PAGE) };
});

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
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", aggType: "count" },
    { name: "orders.channel", kind: "dimension" },
    { name: "orders.created_at", kind: "dimension" },
  ]);
});

function context(): Context {
  return {
    person: {
      email: "sam@acme.com",
      role: "viewer",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    cube: fake.cube,
    timezone: "America/New_York",
    weekStart: "monday",
    repoDir: "/nowhere",
    now: () => new Date("2026-11-18T14:00:00Z"),
    surface: { name: "cli" },
  };
}

/** A reply with one row for each of `channels` channels on the day, and Cube's total if given. */
function reply(channels: number, day: string, total?: number): Record<string, unknown> {
  return {
    annotation: {
      measures: { "orders.count": { title: "Count", type: "number" } },
      dimensions: { "orders.channel": { title: "Channel", type: "string" } },
      timeDimensions: { "orders.created_at.day": { title: "Day", type: "time", granularity: {} } },
    },
    data: Array.from({ length: channels }, (_, i) => ({
      "orders.channel": String(i),
      "orders.created_at.day": `${day}T00:00:00.000`,
      "orders.count": null,
    })),
    ...(total === undefined ? {} : { total }),
  };
}

async function linesOf(pieces: AsyncIterable<string>): Promise<string[]> {
  let csv = "";
  for await (const piece of pieces) {
    csv += piece;
  }
  return csv.split("\r\n").slice(0, -1);
}

const open = async (inputs: object) =>
  openDatasetCsv(context(), { app, dataset: "daily", inputs: { range: inputs } });

describe("openDatasetCsv", () => {
  it("writes both periods past the interactive limit, with the buckets Cube leaves out", async () => {
    const response = (query: unknown) =>
      JSON.stringify(query).includes("2026-01-01")
        ? reply(101, "2026-01-01")
        : reply(101, "2025-09-23");
    fake.replies.push(response, response);
    const lines = await linesOf(await open(compared));
    expect(lines[0]).toBe("period,Channel,Day,Count");
    expect(lines.filter((line) => line.startsWith("current,"))).toHaveLength(10_100);
    expect(lines.filter((line) => line.startsWith("comparison,"))).toHaveLength(10_100);
    expect(lines).toContain("current,0,2026-01-02T00:00:00.000,0");
  });

  it("asks Cube for each later page only as the CSV is read, and fills no buckets", async () => {
    fake.replies.push(reply(PAGE, "2026-01-01", PAGE + 2), reply(2, "2026-01-03"));
    const pieces = await open(range);
    expect(fake.queries).toMatchObject([{ limit: PAGE, offset: 0, total: true }]);
    const lines = await linesOf(pieces);
    expect(fake.queries).toMatchObject([{}, { limit: PAGE, offset: PAGE }]);
    expect(lines).toHaveLength(1 + PAGE + 2);
    expect(lines[0]).toBe("Channel,Day,Count");
    expect(lines.at(-1)).toBe("1,2026-01-03T00:00:00.000,0");
  });

  it("refuses a download past 1,000,000 rows across its periods before writing a line", async () => {
    const response = (query: unknown) =>
      JSON.stringify(query).includes("2026-01-01")
        ? reply(PAGE, "2026-01-01", 600_000)
        : reply(PAGE, "2025-09-23", 400_001);
    fake.replies.push(response, response);
    await expect(open(compared)).rejects.toMatchObject({
      code: "invalid_input",
      message: "The download has more than 1,000,000 rows. Narrow the filters and try again.",
    });
    expect(fake.queries).toHaveLength(2);
  });
});
