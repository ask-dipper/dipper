// The command API and dataset downloads, with a Cube on this machine that answers each query as
// the test says, or never.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import {
  request as httpRequest,
  type IncomingMessage,
  type Server,
  ServerResponse,
} from "node:http";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";
import * as core from "@dipper/core";
import { contextFor, fixtureRepo, startFakeCube, type Context } from "@dipper/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { eventually } from "../../../scripts/test/eventually.ts";
import { call, callJson, portOf } from "../test/http-harness.ts";
import { startServer } from "./server.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";

/** What everyone sees in the fake Cube. */
const MEMBERS = [
  { name: "orders.count", kind: "measure" },
  { name: "orders.average_order_value", kind: "measure" },
  { name: "orders.sales_channel", kind: "dimension" },
  { name: "orders.ordered_at", kind: "dimension" },
  { name: "sales.net_revenue", kind: "measure", aggType: "sum" },
  { name: "sales.refunds", kind: "measure", aggType: "sum" },
  { name: "sales.sales_channel", kind: "dimension" },
  { name: "sales.happened_at", kind: "dimension" },
] as const;
/** Calls for each /load the fake Cube receives. Unless a test answers it, it never answers. */
let onLoad: (response: ServerResponse) => void;

let cube: Awaited<ReturnType<typeof startFakeCube>>;

/** Answers a /load with `count` channels' revenue, and Cube's total for the query. */
function answer(response: ServerResponse, count: number, total: number): void {
  const column = (title: string, type: string) => ({ title, type });
  const body = {
    annotation: {
      measures: {
        "sales.net_revenue": column("Net revenue", "number"),
        "sales.refunds": column("Refunds", "number"),
      },
      dimensions: { "sales.sales_channel": column("Channel", "string") },
      timeDimensions: {},
    },
    data: Array.from({ length: count }, (_, i) => ({
      "sales.sales_channel": `channel ${String(i)}`,
      "sales.net_revenue": "5",
      "sales.refunds": "1",
    })),
    total,
  };
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

let web: Server;

beforeAll(async () => {
  cube = await startFakeCube({
    load: (_query, response) => {
      onLoad(response);
    },
  });
  // Everyone sees the two cubes and nothing else, Dipper's coverage cubes included.
  cube.members.clear();
  cube.members.set("everyone", [...MEMBERS]);
  web = await startServer(testConfig({ cube: cube.cube }), { dev: false });
});

afterAll(async () => {
  web.close();
  cube.close();
  await closeServers();
});

beforeEach(() => {
  onLoad = () => undefined;
});

const byChannel = { app: "weekly-sales", dataset: "by_channel" };

/** A POST as Sam, which the test may cut off. */
function post(path: string, body: object, accept?: string) {
  const browser = httpRequest({
    host: "127.0.0.1",
    port: portOf(web),
    path: `${path}?as=sam@acme.com`,
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(accept === undefined ? {} : { "accept-encoding": accept }),
    },
  });
  browser.end(JSON.stringify(body));
  return browser;
}

async function rawReply(path: string, body: object, encoding: string): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    post(path, body, encoding).once("response", resolve).once("error", reject);
  });
}

/** Check the transfer and the bytes a browser gets after decompression. */
async function expectCompressed(path: string, input: object, plain: string) {
  const reply = await rawReply(path, input, "br, gzip");
  const bytes = await buffer(reply);
  expect(reply.headers["content-encoding"]).toBe("gzip");
  expect(reply.headers["cache-control"]).toContain("no-store");
  expect(reply.headers.vary).toContain("Accept-Encoding");
  expect(bytes.length).toBeLessThan(plain.length);
  expect(gunzipSync(bytes).toString("utf8")).toBe(plain);
  return reply.headers;
}

/** POSTs as Sam and reads the whole reply, or rejects when the server cuts it off. */
async function send(path: string, body: object) {
  return new Promise<{ headers: Record<string, unknown>; text: string }>((resolve, reject) => {
    const browser = post(path, body);
    browser.on("error", reject);
    browser.on("response", (reply) => {
      let text = "";
      reply.setEncoding("utf8");
      reply.on("data", (chunk: string) => (text += chunk));
      reply.on("error", reject);
      reply.on("end", () => {
        resolve({ headers: reply.headers, text });
      });
    });
  });
}

describe("dataset downloads", () => {
  it("streams compressed CSV only when accepted, preserving the filename and the whole file", async () => {
    onLoad = (response) => {
      answer(response, 10_000, 10_000);
    };
    const path = "/api/downloads/dataset";
    const plain = await rawReply(path, byChannel, "gzip;q=0");
    const csv = (await buffer(plain)).toString("utf8");
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(csv).toContain("channel 9999,5,1\r\n");
    const headers = await expectCompressed(path, byChannel, csv);
    expect(headers["content-disposition"]).toBe(
      'attachment; filename="weekly-sales-by_channel.csv"',
    );
    expect(headers["content-type"]).toContain("text/csv");
  });

  it("streams uncompressed CSV as bytes when a line crosses 64 KiB in UTF-8", async () => {
    // A Node 24 response can miss drain when a string is shorter than 64 KiB but its
    // UTF-8 bytes cross that boundary. Check what enters the HTTP writer even under Bun.
    const row = `${"金".repeat(21_846)}\r\n`;
    const next = Promise.withResolvers<string>();
    async function* pieces(): AsyncGenerator<string> {
      yield "Orders\r\n";
      yield row;
      yield await next.promise;
    }
    vi.spyOn(core, "downloadDataset").mockResolvedValueOnce({
      ok: true,
      download: { filename: "sales.csv", pieces: pieces(), asOf: null },
    });
    const writes = vi.spyOn(ServerResponse.prototype, "write");
    const reply = await rawReply("/api/downloads/dataset", byChannel, "identity");
    next.resolve(row);
    expect((await buffer(reply)).toString("utf8")).toBe(`Orders\r\n${row}${row}`);
    expect(writes).toHaveBeenCalled();
    expect(writes.mock.calls.every(([chunk]) => Buffer.isBuffer(chunk))).toBe(true);
  });

  it("cuts a compressed download short if reading the next page fails", async () => {
    const next = Promise.withResolvers<undefined>();
    async function* broken(): AsyncGenerator<string> {
      yield "Orders\r\n";
      yield "123\r\n".repeat(20_000);
      await next.promise;
      throw new Error("Next page failed.");
    }
    vi.spyOn(core, "downloadDataset").mockResolvedValueOnce({
      ok: true,
      download: { filename: "sales.csv", pieces: broken(), asOf: null },
    });
    const reply = await rawReply("/api/downloads/dataset", byChannel, "gzip");
    const reading = buffer(reply);
    next.resolve(undefined);
    expect((await rejectionOf(reading)).message).toMatch(/aborted/);
    expect(reply.headers["content-encoding"]).toBe("gzip");
  });

  it("send the CSV as a file, a piece at a time", async () => {
    onLoad = (response) => {
      answer(response, 3, 3);
    };
    const { headers, text } = await send("/api/downloads/dataset", byChannel);
    expect(headers).toMatchObject({
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="weekly-sales-by_channel.csv"',
      "transfer-encoding": "chunked",
    });
    expect(text.split("\r\n")).toEqual([
      "Channel,Net revenue,Refunds",
      "channel 0,5,1",
      "channel 1,5,1",
      "channel 2,5,1",
      "",
    ]);
  });

  it("answer a failure before the first line with the command's envelope", async () => {
    const { headers, text } = await send("/api/downloads/dataset", {
      app: "weekly-sales",
      dataset: "nope",
    });
    expect(headers["content-type"]).toMatch(/^application\/json/);
    expect(JSON.parse(text)).toEqual({
      ok: false,
      error: { code: "not_found", message: "App weekly-sales has no dataset nope." },
    });
  });

  it("cut the connection on a failure after the first line, so no CSV looks whole", async () => {
    async function* brokenAfterHeader(): AsyncGenerator<string> {
      yield "Channel,Net revenue,Refunds\r\n";
      await Promise.reject(new Error("Cube broke."));
    }
    vi.spyOn(core, "downloadDataset").mockResolvedValueOnce({
      ok: true,
      download: { filename: "sales.csv", pieces: brokenAfterHeader(), asOf: null },
    });
    expect((await rejectionOf(send("/api/downloads/dataset", byChannel))).message).toMatch(
      /aborted/,
    );
  });

  it("stop asking Cube once the browser gives up", async () => {
    const loading = new Promise<ServerResponse>((resolve) => {
      onLoad = resolve;
    });
    const browser = post("/api/downloads/dataset", byChannel);
    browser.on("error", () => undefined);
    const load = await loading;
    const closed = new Promise<boolean>((resolve) => {
      load.on("close", () => {
        resolve(true);
      });
    });
    browser.destroy();
    const waited = new Promise<boolean>((resolve) => {
      setTimeout(() => {
        resolve(false);
      }, 2_000);
    });
    expect(await Promise.race([closed, waited])).toBe(true);
  });
});

describe("large data results", () => {
  const query = {
    measures: ["sales.net_revenue", "sales.refunds"],
    dimensions: ["sales.sales_channel"],
  };
  for (const [name, input] of [
    ["dataset.run", byChannel],
    ["query.run", query],
  ] as const) {
    it(`compresses a large ${name} reply only when accepted, preserving all rows`, async () => {
      onLoad = (response) => {
        answer(response, 1000, 1000);
      };
      const path = `/api/commands/${name}`;
      const plain = await call(portOf(web), `${path}?as=sam@acme.com`, {
        body: input,
        headers: { "accept-encoding": "gzip;q=0" },
      });
      expect(plain.body).toContain("channel 999");
      expect(plain.headers["content-encoding"]).toBeUndefined();
      const headers = await expectCompressed(path, input, plain.body);
      expect(headers["content-type"]).toContain("application/json");
    });
  }

  it("leaves small answers and failures uncompressed", async () => {
    onLoad = (response) => {
      answer(response, 3, 3);
    };
    for (const body of [byChannel, { ...byChannel, dataset: "missing" }]) {
      const reply = await call(portOf(web), "/api/commands/dataset.run?as=sam@acme.com", {
        body,
        headers: { "accept-encoding": "gzip" },
      });
      expect(reply.headers["content-encoding"]).toBeUndefined();
      expect(reply.body).toContain(body === byChannel ? "channel 2" : "not_found");
    }
  });

  it("compresses large metric catalogs without caching them or changing any definition", async () => {
    const extra = Array.from({ length: 80 }, (_, i) => ({
      name: `sales.metric_${String(i)}`,
      kind: "measure" as const,
      description: "An additional sales measure, split by channel and time.",
    }));
    cube.members.set("everyone", [...MEMBERS, ...extra]);
    try {
      const path = "/api/commands/metric.list";
      const plain = await call(portOf(web), `${path}?as=sam@acme.com`, { body: {} });
      expect(plain.body).toContain("sales.metric_79");
      const headers = await expectCompressed(path, {}, plain.body);
      expect(headers["content-type"]).toContain("application/json");
    } finally {
      cube.members.set("everyone", [...MEMBERS]);
    }
  });
});

describe("the command API", () => {
  it("records each call as a usage event, so an app someone opened is one they opened lately", async () => {
    const before = await send("/api/commands/app.recent", {});
    expect(JSON.parse(before.text)).toEqual({ ok: true, result: [] });
    await send("/api/commands/app.get", { app: "weekly-sales" });
    // Drawing the app's parts adds nothing to the open.
    await send("/api/commands/input.options", { app: "weekly-sales", input: "channel" });
    const after = await send("/api/commands/app.recent", {});
    expect(JSON.parse(after.text)).toMatchObject({ ok: true, result: [{ id: "weekly-sales" }] });
    expect(after.text).toMatch(/"openedAt":"\d{4}-\d\d-\d\dT[\d:.]+Z"/);
  });

  it("points a dataset's CSV to downloads, so no CSV has to fit in one string", async () => {
    const { text } = await send("/api/commands/export.dataset", byChannel);
    expect(JSON.parse(text)).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message:
          "The web API sends a dataset's CSV from POST /api/downloads/dataset, which takes the same input.",
      },
    });
  });
});

const CLIENT_YAML =
  "version: 1\nclient: acme\nreporting_time_zone: America/Los_Angeles\nsources:\n  shopify_sessions:\n    schedule: { refresh: daily }\n";
type Loads = NonNullable<Context["loads"]>;

function scheduleRunner() {
  const entered = Promise.withResolvers<undefined>();
  const reply = Promise.withResolvers<Awaited<ReturnType<Loads["reload"]>>>();
  const load = {
    name: "shopify_sessions_dlt_load",
    location: "ingestion",
    title: "Shopify sessions",
    settings: [],
    schedules: [
      {
        name: "sessions_refresh",
        title: "Refresh sessions",
        when: "Daily at 6:11 AM",
        cron: "11 6 * * *",
        on: true,
        cadence: {
          setting: "sources.shopify_sessions.schedule.refresh",
          timeSetting: "sources.shopify_sessions.schedule.at",
          allowed: ["daily"],
        },
      },
    ],
  } satisfies Awaited<ReturnType<Loads["list"]>>[number];
  const reload = vi
    .fn<Loads["reload"]>()
    .mockImplementationOnce(async () => {
      entered.resolve(undefined);
      return reply.promise;
    })
    .mockResolvedValue({ ok: true });
  const loads: Loads = {
    list: vi.fn<Loads["list"]>().mockResolvedValue([load]),
    locations: vi.fn<Loads["locations"]>().mockResolvedValue(["ingestion"]),
    reload,
    start: vi.fn<Loads["start"]>(),
    switchSchedule: vi.fn<Loads["switchSchedule"]>(),
  };
  return { entered: entered.promise, reply, loads, reload };
}

it("restores a refused schedule change even after the browser disconnects", async () => {
  const repoDir = await fixtureRepo();
  const config = testConfig({ repoDir });
  const file = join(repoDir, "client.yaml");
  await writeFile(file, CLIENT_YAML);
  execFileSync("git", ["init", "--quiet"], { cwd: repoDir });
  execFileSync("git", ["add", "."], { cwd: repoDir });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Setup",
      "-c",
      "user.email=setup@acme.com",
      "commit",
      "--quiet",
      "-m",
      "Start",
    ],
    { cwd: repoDir },
  );
  const { port, server } = await startTestServer({}, config);
  const context = await contextFor(config, "dev@acme.com", { name: "web", via: "picker" });
  const { entered, reply, loads, reload } = scheduleRunner();
  vi.spyOn(core, "contextFor").mockResolvedValueOnce({ ...context, loads });
  const closed = new Promise<void>((resolve) => {
    server.once("request", (_request, response) => {
      response.once("close", resolve);
    });
  });
  const browser = httpRequest({
    host: "127.0.0.1",
    port,
    path: "/api/commands/load.time.set?as=dev@acme.com",
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  browser.on("error", () => undefined);
  browser.end(
    JSON.stringify({
      load: "shopify_sessions_dlt_load",
      schedule: "sessions_refresh",
      at: "00:00",
    }),
  );
  try {
    await entered;
    expect(await readFile(file, "utf8")).toContain("00:00");
    browser.destroy();
    await closed;
    reply.resolve({ ok: false, reason: "Dagster refused the new time" });
    await eventually(() => {
      expect(reload).toHaveBeenCalledTimes(2);
    });
    expect(await readFile(file, "utf8")).toBe(CLIENT_YAML);
  } finally {
    browser.destroy();
    reply.resolve({ ok: true });
  }
});

describe("a person's context", () => {
  it("refuses only a person access.yaml doesn't list, and lets any other failure crash", async () => {
    const repoDir = await fixtureRepo();
    const { port } = await startTestServer({}, testConfig({ repoDir }));
    for (const path of ["/api/commands/app.list", "/api/downloads/dataset"]) {
      expect(await callJson(port, path, { as: "eve@acme.com", body: {} })).toEqual({
        status: 200,
        body: {
          ok: false,
          error: {
            code: "forbidden",
            message: "eve@acme.com isn't listed in access.yaml, so they can't use Dipper.",
          },
        },
      });
    }
    // An access.yaml that isn't valid is the client's or Dipper's fault, not a refusal of Sam.
    await writeFile(join(repoDir, "access.yaml"), "people: [not, a, list, of, people]\n");
    // The server logs the crash, which stays out of the test's output.
    const logged = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const logs = vi.spyOn(console, "error").mockReturnValue();
    try {
      for (const path of ["/api/commands/app.list", "/api/downloads/dataset"]) {
        const reply = await call(port, `${path}?as=sam@acme.com`, { body: {} });
        expect(reply.status).toBe(500);
        expect(reply.body).not.toContain("forbidden");
      }
    } finally {
      logged.mockRestore();
      logs.mockRestore();
    }
  });
});
