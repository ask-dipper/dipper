// Tests the Cube client against a fake Cube on this machine, so they run without Docker.
import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { resolve as resolvePath } from "node:path";
import { testContext } from "../test/context.ts";
import type { CubeQuery, QueryInput } from "./schema.ts";
import { load, loadMembers, loadQuery, type CubeConnection, type Facts } from "./client.ts";
import { queryRows } from "../query/run.ts";
import * as native from "./native-reader.ts";

const SECRET = "test-secret";

interface Reply {
  readonly status: number;
  readonly body: unknown;
  /** Closes the connection instead of answering, as a server does with an idle one. */
  readonly reset?: true;
}

/** What the fake Cube received: each request's path, verified claims, and body. */
const received: { path: string; claims: unknown; body: unknown }[] = [];
/** Replies to /load, in order. */
let replies: Reply[] = [];
/** The members /meta lists for every caller. */
let visible: string[] = [];
/** Each measure's aggregation, which /meta lists with it. */
/** Each measure's meta in the model, which /meta lists with it. */
let metas: Record<string, unknown> = {};
/** Dimensions /meta lists, with their custom granularities. */
let dimensions: { name: string; granularities?: { name: string }[]; meta?: unknown }[] = [];
/** Measures /meta lists only to callers in the group, as Cube's access policies do. */
let byGroup: Record<string, string[]> = {};

const loads = () => received.filter((request) => request.path.endsWith("/load"));

function verifiedClaims(request: IncomingMessage): unknown {
  const [header = "", payload = "", signature = ""] = (request.headers.authorization ?? "").split(
    ".",
  );
  const expected = createHmac("sha256", SECRET).update(`${header}.${payload}`).digest("base64url");
  return signature === expected ? JSON.parse(Buffer.from(payload, "base64url").toString()) : null;
}

function groupsIn(claims: unknown): string[] {
  const groups =
    typeof claims === "object" && claims !== null && "groups" in claims ? claims.groups : [];
  return Array.isArray(groups) ? groups.filter((group) => typeof group === "string") : [];
}

const server = createServer((request, response) => {
  let text = "";
  request.on("data", (chunk: Buffer) => (text += chunk.toString()));
  request.on("end", () => {
    const path = request.url ?? "";
    const body: unknown = text === "" ? undefined : JSON.parse(text);
    received.push({ path, claims: verifiedClaims(request), body });
    const groups = groupsIn(verifiedClaims(request));
    const names = [...visible, ...groups.flatMap((group) => byGroup[group] ?? [])];
    const measures = names.map((name) => ({ name, meta: metas[name] }));
    const meta = { cubes: [{ name: "orders", measures, dimensions }] };
    const reply = path.endsWith("/meta")
      ? { status: 200, body: meta }
      : (replies.shift() ?? { status: 500, body: { error: "No reply queued." } });
    if (reply.reset === true) {
      request.socket.destroy();
      return;
    }
    response.writeHead(reply.status, { "content-type": "application/json" });
    response.end(JSON.stringify(reply.body));
  });
});

let cube: CubeConnection;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The fake Cube has no port.");
  }
  cube = { apiUrl: `http://127.0.0.1:${String(address.port)}/cubejs-api/v1`, secret: SECRET };
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  received.length = 0;
  replies = [];
  visible = ["orders.net_revenue", "orders.ordered_at"];
  metas = {};
  dimensions = [];
  byGroup = { finance: ["orders.cogs", "orders.margin", "orders.channel", "orders.shipped_at"] };
});

const request = {
  query: {
    measures: ["orders.net_revenue"],
    timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day" as const }],
  },
  groups: ["everyone", "finance"],
  timezone: "America/New_York",
  modelGroups: async () => Promise.resolve(["everyone", "finance", "dipper"]),
};

/** Sam's groups, which can't see orders.cogs or orders.margin. */
const marketing = { ...request, groups: ["everyone", "marketing"] };

const loaded = {
  annotation: {
    measures: { "orders.net_revenue": { title: "Net Revenue", type: "number" } },
    dimensions: {},
    timeDimensions: {
      "orders.ordered_at.day": { title: "Ordered at", type: "time", granularity: {} },
      "orders.ordered_at": { title: "Ordered at", type: "time" },
    },
  },
  data: [
    {
      "orders.ordered_at.day": "2026-02-28T00:00:00.000",
      "orders.ordered_at": "2026-02-28T00:00:00.000",
      "orders.net_revenue": "200.10",
    },
  ],
};

/** Queries that name a member missing from the caller's list in each part of a query. */
const hiddenParts: [string, CubeQuery][] = [
  ["dimensions", { dimensions: ["orders.channel"] }],
  ["timeDimensions", { timeDimensions: [{ dimension: "orders.shipped_at" }] }],
  ["filters", { filters: [{ member: "orders.cogs", operator: "set" }] }],
  [
    "a group of filters",
    {
      filters: [
        {
          or: [
            { member: "orders.net_revenue", operator: "set" },
            { member: "orders.cogs", operator: "set" },
          ],
        },
      ],
    },
  ],
  ["order", { order: [["orders.cogs", "desc"]] }],
];

describe("loadQuery", () => {
  it("reads a large numeric reply through columns and preserves the total and truncation", async () => {
    const data = Array.from({ length: 10_001 }, (_, i) => ({
      "orders.ordered_at.day": "2026-02-28T00:00:00.000",
      "orders.net_revenue": i === 0 ? null : String(i),
    }));
    const total = 25_000;
    const annotation = JSON.stringify(loaded.annotation);
    const readTable = vi.fn(() => ({
      annotation,
      count: data.length,
      fields: [
        JSON.stringify(data.map((row) => row["orders.ordered_at.day"])),
        Float64Array.from(data, (_, i) => (i === 0 ? Number.NaN : i)),
      ],
    }));
    const header = vi
      .spyOn(native, "readHeader")
      .mockResolvedValue({ annotation: loaded.annotation, total });
    const reader = vi.spyOn(native, "nativeReader").mockReturnValue({
      readHeader: () => ({ annotation, total }),
      readTable,
      renderCsv: () => undefined,
    });
    try {
      replies = [{ status: 200, body: { ...loaded, data, total } }];
      const result = await loadQuery(cube, request, { total: true });
      expect(readTable).toHaveBeenCalledTimes(1);
      expect(Object.keys(result)).toEqual(["columns", "rows", "total", "truncated"]);
      expect(result.total).toBe(total);
      expect(result.truncated).toBe(true);
      expect(result.rows).toHaveLength(10_000);
      expect(result.rows[0]).toEqual(data[0]);
      expect(result.rows.at(-1)?.["orders.net_revenue"]).toBe(9999);
      expect(loads()).toHaveLength(1);
    } finally {
      reader.mockRestore();
      header.mockRestore();
    }
  });

  it("signs the caller's groups and sends the client's time zone", async () => {
    replies = [{ status: 200, body: loaded }];
    await loadQuery(cube, request);
    expect(received.map(({ path }) => path)).toEqual([
      "/cubejs-api/v1/meta",
      "/cubejs-api/v1/load",
    ]);
    for (const { claims } of received) {
      expect(claims).toMatchObject({ groups: ["everyone", "finance"] });
    }
    expect(loads()[0]?.body).toEqual({
      query: { ...request.query, limit: 10_001, timezone: "America/New_York" },
    });
  });

  it("reuses an uncounted reply if the column reader declines it", async () => {
    const data = Array.from({ length: 7500 }, () => ({
      "orders.ordered_at.day": "2026-02-28T00:00:00.000",
      "orders.net_revenue": "0x25",
    }));
    const readTable = vi.fn(() => undefined);
    const header = vi
      .spyOn(native, "readHeader")
      .mockResolvedValue({ annotation: loaded.annotation });
    const reader = vi.spyOn(native, "nativeReader").mockReturnValue({
      readHeader: () => undefined,
      readTable,
      renderCsv: () => undefined,
    });
    try {
      replies = [{ status: 200, body: { ...loaded, data } }];
      const result = await loadQuery(cube, request);
      expect(readTable).toHaveBeenCalledTimes(1);
      expect(result.rows[0]?.["orders.net_revenue"]).toBe(37);
      expect(result).not.toHaveProperty("total");
      expect(loads()).toHaveLength(1);
    } finally {
      reader.mockRestore();
      header.mockRestore();
    }
  });

  it.each<[string, CubeQuery]>([["a limit above 10,000", { ...request.query, limit: 20_000 }]])(
    "asks for 10,001 rows for %s, and marks a full reply cut at 10,000",
    async (_, query) => {
      const row = loaded.data[0];
      replies = [
        { status: 200, body: { ...loaded, data: Array.from({ length: 10_001 }, () => row) } },
      ];
      const result = await loadQuery(cube, { ...request, query });
      expect(loads()[0]?.body).toMatchObject({ query: { limit: 10_001 } });
      expect(result.rows).toHaveLength(10_000);
      expect(result.truncated).toBe(true);
    },
  );

  it("keeps a limit of 10,000 or less as the author set it, and never marks it cut", async () => {
    const row = loaded.data[0];
    replies = [
      { status: 200, body: { ...loaded, data: Array.from({ length: 10_000 }, () => row) } },
    ];
    const result = await loadQuery(cube, {
      ...request,
      query: { ...request.query, limit: 10_000 },
    });
    expect(loads()[0]?.body).toMatchObject({ query: { limit: 10_000 } });
    expect(result.rows).toHaveLength(10_000);
    expect(result.truncated).toBe(false);
  });

  it("returns numbers as numbers and skips the time dimension's copy", async () => {
    replies = [{ status: 200, body: loaded }];
    expect(await loadQuery(cube, request)).toEqual({
      columns: [
        { name: "orders.ordered_at.day", title: "Ordered at", type: "time" },
        { name: "orders.net_revenue", title: "Net Revenue", type: "number" },
      ],
      rows: [{ "orders.ordered_at.day": "2026-02-28T00:00:00.000", "orders.net_revenue": 200.1 }],
      truncated: false,
    });
  });

  it("keeps each column's short title and number format for labels", async () => {
    const measures = {
      "orders.net_revenue": {
        title: "Orders Net Revenue",
        shortTitle: "Net Revenue",
        type: "number",
        format: "currency",
      },
    };
    replies = [
      { status: 200, body: { ...loaded, annotation: { ...loaded.annotation, measures } } },
    ];
    const { columns } = await loadQuery(cube, request);
    expect(columns[1]).toEqual({
      name: "orders.net_revenue",
      title: "Orders Net Revenue",
      shortTitle: "Net Revenue",
      type: "number",
      format: "currency",
    });
  });

  it("marks a measure with its direction and sign from its model meta, skipping a typo", async () => {
    visible = ["orders.net_revenue", "orders.count", "orders.ordered_at"];
    metas = {
      "orders.net_revenue": { better: "lower", negative: true },
      "orders.count": { better: "up", negative: "yes" },
    };
    const measures = {
      "orders.net_revenue": { title: "Net Revenue", type: "number" },
      "orders.count": { title: "Count", type: "number" },
    };
    replies = [
      { status: 200, body: { ...loaded, annotation: { ...loaded.annotation, measures } } },
    ];
    const query = { ...request.query, measures: ["orders.net_revenue", "orders.count"] };
    const { columns } = await loadQuery(cube, { ...request, query });
    expect(columns.slice(1)).toEqual([
      {
        name: "orders.net_revenue",
        title: "Net Revenue",
        type: "number",
        better: "lower",
        negative: true,
      },
      { name: "orders.count", title: "Count", type: "number" },
    ]);
  });

  it("orders columns as the query names them, whatever order Cube sends", async () => {
    visible = ["orders.net_revenue", "orders.count", "orders.channel", "orders.region"];
    const annotation = (names: string[]) =>
      Object.fromEntries(names.map((name) => [name, { title: name, type: "string" }]));
    replies = [
      {
        status: 200,
        body: {
          annotation: {
            measures: annotation(["orders.count", "orders.net_revenue"]),
            dimensions: annotation(["orders.region", "orders.channel"]),
            timeDimensions: {},
          },
          data: [],
        },
      },
    ];
    const query = {
      measures: ["orders.net_revenue", "orders.count"],
      dimensions: ["orders.channel", "orders.region"],
    };
    const result = await loadQuery(cube, { ...request, query });
    expect(result.columns.map((column) => column.name)).toEqual([
      "orders.channel",
      "orders.region",
      "orders.net_revenue",
      "orders.count",
    ]);
  });

  it("asks again while Cube says to keep waiting", async () => {
    replies = [
      { status: 200, body: { error: "Continue wait" } },
      { status: 200, body: loaded },
    ];
    expect(await loadQuery(cube, request)).toMatchObject({ rows: [{}] });
    expect(loads()).toHaveLength(2);
  });

  it.each(hiddenParts)(
    "refuses a member hidden from the caller's groups in %s, before running",
    async (_, query) => {
      const error: unknown = await loadQuery(cube, { ...marketing, query }).catch(
        (e: unknown) => e,
      );
      expect(error).toMatchObject({ code: "restricted" });
      expect(String(error)).toMatch(
        /You can't query orders\.\w+\. It is hidden from your groups\.$/,
      );
      expect(loads()).toHaveLength(0);
    },
  );

  it("names every refused member once", async () => {
    const query: CubeQuery = {
      measures: ["orders.cogs", "orders.margin"],
      order: [["orders.cogs", "asc"]],
    };
    expect(await rejectionOf(loadQuery(cube, { ...marketing, query }))).toMatchObject({
      code: "restricted",
      message: "You can't query orders.cogs, orders.margin. They are hidden from your groups.",
    });
  });

  it("reads the whole model only once the caller's groups refuse a member", async () => {
    replies = [{ status: 200, body: loaded }];
    let asked = 0;
    const modelGroups = async () => {
      asked += 1;
      return Promise.resolve(["everyone", "finance"]);
    };
    await loadQuery(cube, {
      ...marketing,
      modelGroups,
      query: { measures: ["orders.net_revenue"] },
    });
    expect(asked).toBe(0);
    const query: CubeQuery = { measures: ["orders.cogs"] };
    expect(await rejectionOf(loadQuery(cube, { ...marketing, modelGroups, query }))).toMatchObject({
      code: "restricted",
    });
    expect(asked).toBe(1);
    expect(received.at(-1)?.claims).toMatchObject({ groups: ["everyone", "finance"] });
  });

  it("reports a member that isn't in the model as an error in the query, not as restricted", async () => {
    for (const groups of [request.groups, marketing.groups]) {
      const query: CubeQuery = { measures: ["orders.nope"], order: [["orders.typo", "asc"]] };
      expect(await rejectionOf(loadQuery(cube, { ...request, groups, query }))).toMatchObject({
        code: "invalid_input",
        message: "orders.nope, orders.typo aren't in the Cube model.",
      });
    }
    expect(loads()).toHaveLength(0);
  });

  it("names only the members that aren't in the model when a query has both kinds", async () => {
    const query: CubeQuery = { measures: ["orders.cogs", "orders.nope"] };
    expect(await rejectionOf(loadQuery(cube, { ...marketing, query }))).toMatchObject({
      code: "invalid_input",
      message: "orders.nope isn't in the Cube model.",
    });
  });

  it("stops reading the model once the caller stops waiting", async () => {
    const stop = new AbortController();
    const query: CubeQuery = { measures: ["orders.cogs"] };
    const modelGroups = async () => {
      stop.abort();
      return Promise.resolve(["everyone", "finance"]);
    };
    const refused = { ...marketing, query, modelGroups, signal: stop.signal };
    expect(await rejectionOf(loadQuery(cube, refused))).toMatchObject({
      code: "upstream",
      message: "The caller stopped waiting, so Dipper stopped asking Cube.",
    });
  });

  it("reports Cube's reason for a bad query as invalid input", async () => {
    replies = [{ status: 400, body: { error: "Error: 'orders.nope' not found" } }];
    expect(await rejectionOf(loadQuery(cube, request))).toMatchObject({
      code: "invalid_input",
      message: "'orders.nope' not found",
    });
  });

  it("names the secret when Cube refuses the token", async () => {
    replies = [{ status: 403, body: { error: "Invalid token" } }];
    const error: unknown = await loadQuery(cube, request).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "upstream" });
    expect(String(error)).toContain("DIPPER_CUBE_SECRET");
  });

  const revenue = (value: unknown) => ({
    ...loaded,
    data: [{ "orders.ordered_at.day": "2026-02-28", "orders.net_revenue": value }],
  });

  it.each(["n/a", "", "  ", "Infinity", "-Infinity"])("refuses %j as a number", async (value) => {
    replies = [{ status: 200, body: revenue(value) }];
    expect(await rejectionOf(loadQuery(cube, request))).toMatchObject({ code: "upstream" });
  });

  it("keeps a missing number as null", async () => {
    replies = [{ status: 200, body: revenue(null) }];
    const rows = [{ "orders.net_revenue": null }];
    expect(await loadQuery(cube, request)).toMatchObject({ rows });
  });

  it("asks again once when Cube closes the connection instead of answering", async () => {
    replies = [
      { status: 0, body: null, reset: true },
      { status: 200, body: loaded },
    ];
    expect(await loadQuery(cube, request)).toMatchObject({ rows: [{}] });
    replies = [
      { status: 0, body: null, reset: true },
      { status: 0, body: null, reset: true },
    ];
    expect(await rejectionOf(loadQuery(cube, request))).toMatchObject({ code: "upstream" });
  });

  it("reports a Cube that isn't running as an upstream failure", async () => {
    const closed = { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: SECRET };
    expect(await rejectionOf(loadQuery(closed, request))).toMatchObject({
      code: "upstream",
      message: "Can't reach Cube at http://127.0.0.1:1/cubejs-api/v1.",
    });
  });
});

describe("loadMembers", () => {
  it("lists the members the groups can see, with each dimension's custom granularities", async () => {
    visible = ["orders.count"];
    byGroup = {};
    dimensions = [
      { name: "orders.channel" },
      { name: "orders.ordered_at", granularities: [{ name: "week_sunday" }] },
    ];
    const members = await loadMembers(cube, ["everyone", "finance"]);
    expect([...members]).toEqual([
      ["orders.count", []],
      ["orders.channel", []],
      ["orders.ordered_at", ["week_sunday"]],
    ]);
    expect(received[0]?.claims).toMatchObject({ groups: ["everyone", "finance"] });
  });
});

it("checks masking once per column for each load, preserving nulls and dropping extra fields", async () => {
  const day = "orders.ordered_at.day";
  const sales = "orders.net_revenue";
  const stamp = "2026-11-01T00:00:00.000";
  const data = [
    { [day]: stamp, [sales]: "21.50", extra: "ignored" },
    { [day]: null, [sales]: "0" },
    { [day]: stamp },
  ];
  const reply = { status: 200, body: { ...loaded, data } };
  replies = [reply, reply];
  const personal = new Set(["orders.ordered_at"]);
  const checks = vi.spyOn(personal, "has");
  const facts: Facts = { personal, measures: new Map(), meta: { cubes: [] } };
  expect((await load(cube, request, facts)).rows).toEqual([
    { [day]: "[hidden]", [sales]: 21.5 },
    { [day]: null, [sales]: 0 },
    { [day]: "[hidden]", [sales]: null },
  ]);
  expect(checks).toHaveBeenCalledTimes(2);
  const allowed = await load(cube, request, { ...facts, personal: new Set() });
  expect(allowed.rows[0]).toEqual({ [day]: stamp, [sales]: 21.5 });
});

it("masks personal data without the pii scope, and refuses a sort by it before asking Cube", async () => {
  const name = "orders.customer_email";
  dimensions = [{ name, meta: { pii: true } }];
  const annotation = {
    measures: {},
    dimensions: { [name]: { title: "Customer email", type: "string" } },
    timeDimensions: {},
  };
  replies = [{ status: 200, body: { annotation, data: [{ [name]: "ada@example.invalid" }] } }];
  const byEmail = { ...request, query: { dimensions: [name] } };
  expect((await loadQuery(cube, byEmail)).rows).toEqual([{ [name]: "[hidden]" }]);
  const sorted: CubeQuery = { ...byEmail.query, order: [[name, "asc"]] };
  expect(await rejectionOf(loadQuery(cube, { ...byEmail, query: sorted }))).toMatchObject({
    code: "restricted",
  });
  expect(loads()).toHaveLength(1);
});

describe("a date range on a personal time dimension", () => {
  const name = "orders.signed_up_at";
  const annotation = {
    measures: { "orders.net_revenue": { title: "Net Revenue", type: "number" } },
    dimensions: {},
    timeDimensions: {
      [`${name}.month`]: { title: "Signed up at", type: "time", granularity: {} },
      [name]: { title: "Signed up at", type: "time" },
    },
  };
  const row = {
    [`${name}.month`]: "1990-05-01T00:00:00.000",
    [name]: "1990-05-01T00:00:00.000",
    "orders.net_revenue": "200.10",
  };
  const ranged: CubeQuery = {
    measures: ["orders.net_revenue"],
    timeDimensions: [{ dimension: name, dateRange: ["1990-05-01", "1990-05-31"] }],
  };
  const pii = { ...request, groups: [...request.groups, "pii"] };

  /** query.run's context for the caller, against the fake Cube. */
  const contextFor = (groups: string[]) =>
    testContext({
      person: { email: "sam@acme.com", role: "viewer", groups, admin: false, support: false },
      cube,
      repoDir: resolvePath("fixtures/client"),
    });
  const compared: QueryInput = {
    measures: ["orders.net_revenue"],
    timeDimensions: [{ dimension: name, compareDateRange: ["this month", "last month"] }],
  };

  beforeEach(() => {
    dimensions = [{ name, meta: { pii: true } }];
  });

  it("is refused without the pii scope before asking Cube", async () => {
    expect(await rejectionOf(loadQuery(cube, { ...request, query: ranged }))).toMatchObject({
      code: "restricted",
    });
    expect(loads()).toHaveLength(0);
  });

  it("runs with the pii scope", async () => {
    replies = [{ status: 200, body: { annotation, data: [row] } }];
    const result = await loadQuery(cube, { ...pii, query: ranged });
    expect(result.rows).toEqual([
      { [`${name}.month`]: "1990-05-01T00:00:00.000", "orders.net_revenue": 200.1 },
    ]);
    expect(loads()).toHaveLength(1);
  });

  it("leaves grouping by the dimension with no range to masked rows", async () => {
    replies = [{ status: 200, body: { annotation, data: [row] } }];
    const grouped: CubeQuery = {
      measures: ["orders.net_revenue"],
      timeDimensions: [{ dimension: name, granularity: "month" }],
    };
    const result = await loadQuery(cube, { ...request, query: grouped });
    expect(result.rows).toEqual([{ [`${name}.month`]: "[hidden]", "orders.net_revenue": 200.1 }]);
  });

  it("is refused as compareDateRange without the pii scope before asking Cube", async () => {
    expect(await rejectionOf(queryRows(compared, contextFor(request.groups)))).toMatchObject({
      code: "restricted",
    });
    expect(loads()).toHaveLength(0);
  });

  it("runs as compareDateRange with the pii scope", async () => {
    replies = [
      { status: 200, body: { annotation, data: [row] } },
      { status: 200, body: { annotation, data: [row] } },
    ];
    const result = await queryRows(compared, contextFor(pii.groups));
    expect(result.rows).toHaveLength(2);
    expect(loads()).toHaveLength(2);
  });
});
