// A download's pages, against a fake Cube on this machine.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { startDownload, type OpenedQuery } from "./download.ts";
import type { LoadRequest } from "./client.ts";
import { startFakeCube, type FakeCube } from "./fake.ts";
import type { CubeQuery } from "./schema.ts";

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
    { name: "orders.net_revenue", kind: "measure", aggType: "sum" },
    { name: "orders.channel", kind: "dimension" },
    { name: "orders.ordered_at", kind: "dimension" },
  ]);
});

const byChannel = {
  query: {
    measures: ["orders.net_revenue"],
    dimensions: ["orders.channel"],
    timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day" as const }],
    order: [["orders.net_revenue", "desc"]] satisfies CubeQuery["order"],
  },
  groups: ["everyone"],
  timezone: "America/New_York",
  modelGroups: async () => Promise.resolve(["everyone"]),
};
const { timezone } = byChannel;

/** A reply of `count` rows, each with its net revenue numbered from `first`, and Cube's total. */
function page(first: number, count: number, total?: number): Record<string, unknown> {
  return {
    annotation: {
      measures: { "orders.net_revenue": { title: "Net Revenue", type: "number" } },
      dimensions: {},
      timeDimensions: {
        "orders.ordered_at.day": { title: "Ordered at", type: "time", granularity: {} },
      },
    },
    data: Array.from({ length: count }, (_, i) => ({
      "orders.ordered_at.day": "2026-02-28T00:00:00.000",
      "orders.net_revenue": String(first + i),
    })),
    total,
  };
}

/** Every row of an opened query, reading its pages. */
async function everyRow(opened: OpenedQuery) {
  const pages = [opened.first];
  for await (const later of opened.rest) {
    pages.push(later);
  }
  return pages.flatMap((got) => got.rows.map((row) => row["orders.net_revenue"]));
}

describe("startDownload", () => {
  it("reads the first page and total, then each page in a fixed order as it is read", async () => {
    fake.replies.push(page(1, 2, 5), page(3, 2), page(5, 1));
    const opened = await startDownload(100, 2)(fake.cube, byChannel);
    expect(opened.complete).toBe(false);
    expect(fake.queries).toHaveLength(1);
    expect(await everyRow(opened)).toEqual([1, 2, 3, 4, 5]);
    const order = [
      ["orders.net_revenue", "desc"],
      ["orders.channel", "asc"],
      ["orders.ordered_at", "asc"],
    ];
    expect(fake.queries).toEqual([
      { ...byChannel.query, order, limit: 2, offset: 0, total: true, timezone },
      { ...byChannel.query, order, limit: 2, offset: 2, timezone },
      { ...byChannel.query, order, limit: 2, offset: 4, timezone },
    ]);
  });

  it("asks for no more pages when the first holds every row", async () => {
    fake.replies.push(page(1, 1, 1));
    const opened = await startDownload(100, 2)(fake.cube, byChannel);
    expect(opened.complete).toBe(true);
    expect(await everyRow(opened)).toEqual([1]);
    expect(fake.queries).toHaveLength(1);
  });

  it("stops at the query's own limit, and counts it instead of the total", async () => {
    fake.replies.push(page(1, 2, 1_000), page(3, 1));
    const query = { ...byChannel.query, limit: 3 };
    const opened = await startDownload(3, 2)(fake.cube, { ...byChannel, query });
    expect(await everyRow(opened)).toHaveLength(3);
    expect(fake.queries).toMatchObject([
      { limit: 2, offset: 0 },
      { limit: 1, offset: 2 },
    ]);
  });

  it("refuses a download past its most rows before reading past the first page", async () => {
    const open = startDownload(3, 2);
    fake.replies.push(page(1, 2, 2), page(3, 2, 2));
    expect(await open(fake.cube, byChannel)).toMatchObject({ complete: false });
    expect(await rejectionOf(open(fake.cube, byChannel))).toMatchObject({
      code: "invalid_input",
      message: "The download has more than 3 rows. Narrow the filters and try again.",
    });
    expect(fake.queries).toHaveLength(2);
  });

  it("fails when Cube doesn't say how many rows there are", async () => {
    fake.replies.push(page(1, 2));
    expect(await rejectionOf(startDownload(100, 2)(fake.cube, byChannel))).toMatchObject({
      code: "upstream",
      message: "Cube didn't say how many rows the download has.",
    });
  });

  it("fails once the download runs past its time limit, and asks Cube for no more pages", async () => {
    fake.replies.push(page(1, 2, 5), { ...page(3, 2), delayMs: 500 }, page(5, 1));
    const opened = await startDownload(100, 2, 100)(fake.cube, byChannel);
    expect(await rejectionOf(everyRow(opened))).toMatchObject({
      code: "upstream",
      message: "The download took longer than 0.1 seconds. Narrow the filters and try again.",
    });
    expect(fake.queries).toHaveLength(2);
  });

  it("stops asking Cube for pages once the caller stops waiting", async () => {
    const caller = new AbortController();
    fake.replies.push(page(1, 2, 5), { ...page(3, 2), delayMs: 500 }, page(5, 1));
    setTimeout(() => {
      caller.abort();
    }, 100);
    const opened = await startDownload(100, 2)(fake.cube, { ...byChannel, signal: caller.signal });
    expect(await rejectionOf(everyRow(opened))).toMatchObject({
      code: "upstream",
      message: "The caller stopped waiting, so Dipper stopped asking Cube.",
    });
    expect(fake.queries).toHaveLength(2);
  });
});

it.each([false, true])("refuses paged personal data with explicit sort %s", async (explicit) => {
  fake.members.set("everyone", [
    { name: "orders.private_channel", kind: "dimension", meta: { pii: true } },
  ]);
  const personal: LoadRequest = {
    ...byChannel,
    query: {
      dimensions: ["orders.private_channel"],
      ...(explicit ? { order: [["orders.private_channel", "asc"]] } : {}),
    },
  };
  expect(await rejectionOf(startDownload(100, 2)(fake.cube, personal))).toMatchObject({
    code: "restricted",
    message: explicit
      ? "You can't filter or sort by orders.private_channel. It is personal data, which only people with the pii scope see."
      : "Rows grouped by personal data can't be downloaded or paged for SQL without the pii scope.",
  });
  expect(fake.queries).toEqual([]);
});

describe("reading later pages directly", () => {
  it("accepts a matching page and falls back on the same bytes if its annotation changes", async () => {
    const changed = {
      ...page(5, 1),
      annotation: {
        measures: { "orders.net_revenue": { title: "Net Revenue", type: "string" } },
        dimensions: {},
        timeDimensions: {},
      },
    };
    fake.replies.push(page(1, 2, 5), page(3, 2), changed);
    const seen: number[] = [];
    const opened = await startDownload(100, 2)(
      fake.cube,
      byChannel,
      () => async (bytes: Buffer) => {
        seen.push(bytes.length);
        const body: unknown = JSON.parse(bytes.toString());
        if (typeof body !== "object" || body === null || !("annotation" in body)) {
          throw new Error("Expected an annotated page");
        }
        return Promise.resolve({ annotation: body.annotation, page: { count: 2, text: "3,4" } });
      },
    );
    const rest = [];
    for await (const later of opened.rest) {
      rest.push(later);
    }
    expect(rest).toMatchObject([
      { count: 2, text: "3,4" },
      { rows: [{ "orders.net_revenue": "5" }] },
    ]);
    expect(seen).toHaveLength(2);
    expect(fake.queries).toHaveLength(3);
  });

  it("keeps personal values out of the direct reader", async () => {
    fake.members.set("everyone", [
      { name: "orders.net_revenue", kind: "measure", meta: { pii: true } },
    ]);
    const request = { ...byChannel, query: { measures: ["orders.net_revenue"] } };
    fake.replies.push(page(1, 2, 3), page(3, 1));
    const opened = await startDownload(100, 2)(fake.cube, request, () => () => {
      throw new Error("A direct reader cannot mask values");
    });
    expect(await everyRow(opened)).toEqual(["[hidden]", "[hidden]", "[hidden]"]);
  });
});

describe("reading the first page directly", () => {
  const { annotation } = page(1, 2);
  const header = async () => Promise.resolve({ annotation, total: 5 });
  const prepare = () => async () =>
    Promise.resolve({ annotation, page: { count: 2, text: "1,2" } });

  it("checks the columns and counts the total before any rows are sent", async () => {
    fake.replies.push(page(1, 2, 5), page(1, 2, 5));
    const open = startDownload(9, 2);
    const opened = await open(fake.cube, byChannel, prepare, header);
    expect(opened.first).toMatchObject({
      count: 2,
      text: "1,2",
      columns: [{ name: "orders.ordered_at.day" }, { name: "orders.net_revenue", aggType: "sum" }],
      total: 5,
    });
    expect(opened.complete).toBe(false);
    expect(await rejectionOf(open(fake.cube, byChannel, prepare, header))).toMatchObject({
      code: "invalid_input",
    });
    expect(fake.queries).toHaveLength(2);
  });

  it("falls back on the same bytes if the reader returns a different annotation", async () => {
    fake.replies.push(page(1, 2, 5));
    const changed = { measures: {}, dimensions: {}, timeDimensions: {} };
    const opened = await startDownload(9, 2)(
      fake.cube,
      byChannel,
      () => async () => Promise.resolve({ annotation: changed, page: { count: 0 } }),
      header,
    );
    expect(opened.first).toMatchObject({
      rows: [{ "orders.net_revenue": 1 }, { "orders.net_revenue": 2 }],
    });
    expect(fake.queries).toHaveLength(1);
  });

  it("keeps a personal measure out of the first page reader", async () => {
    fake.members.set("everyone", [
      { name: "orders.net_revenue", kind: "measure", meta: { pii: true } },
    ]);
    const request = { ...byChannel, query: { measures: ["orders.net_revenue"] } };
    fake.replies.push(page(1, 2, 5));
    const opened = await startDownload(9, 2)(
      fake.cube,
      request,
      () => () => {
        throw new Error("The reader cannot mask values");
      },
      () => {
        throw new Error("A personal measure must skip header inspection");
      },
    );
    expect(opened.first).toMatchObject({
      rows: [{ "orders.net_revenue": "[hidden]" }, { "orders.net_revenue": "[hidden]" }],
    });
  });
});
