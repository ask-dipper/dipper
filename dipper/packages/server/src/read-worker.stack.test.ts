// Reads answered on worker threads, against Acme's live Cube. One server has two read workers and
// the other none, so what a worker answers is compared with what the main thread does.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commands, readTestStack, signOperatorToken } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { startNodeServer, TEST_SECRET, type NodeServer } from "../test/node-server.ts";
import { copyRepoSnapshot } from "../test/repo-copy.ts";

const stack = readTestStack();
let dir: string;
let repoDir: string;
/** With two read workers, and with none. */
let threaded: NodeServer;
let single: NodeServer;

async function start(readers: number, from: number): Promise<NodeServer> {
  return startNodeServer({
    ...{ stack, repoDir, readers, from },
    dataDir: join(dir, `data-${String(from)}`),
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dipper-readers-"));
  repoDir = join(dir, "repo");
  await copyRepoSnapshot(stack.repoDir, repoDir);
  // One after the other, since the first to start makes the tables.
  threaded = await start(2, 5410);
  single = await start(0, 5420);
}, 60_000);

afterAll(async () => {
  await Promise.all([threaded.stop(), single.stop()]);
  await rm(dir, { recursive: true, force: true });
}, 60_000);

/** What the server answers the person, as it came. */
async function ask(
  server: NodeServer,
  name: string,
  input: unknown,
  person: string,
): Promise<unknown> {
  const { body } = await call(server.port, `/api/commands/${name}?as=${person}`, {
    body: input,
    headers: { origin: `http://127.0.0.1:${String(server.port)}` },
  }).catch((error: unknown) => {
    throw new Error(
      `The server hung up on ${name}. It last logged:\n${server.log().slice(-4000)}`,
      {
        cause: error,
      },
    );
  });
  return JSON.parse(body);
}

/** What the server answers the CLI on its own machine, which signs who it calls as. */
async function askAsCli(server: NodeServer, name: string, person: string): Promise<unknown> {
  const { body } = await call(server.port, `/api/commands/${name}`, {
    body: INPUTS[name],
    headers: {
      authorization: `Bearer ${signOperatorToken(TEST_SECRET, person)}`,
      "x-dipper-client": "cli",
    },
  });
  return JSON.parse(body);
}

const Envelope = Type.Object({ ok: Type.Boolean() });

/** Whether the command worked. */
function worked(answer: unknown): boolean {
  return Value.Parse(Envelope, answer).ok;
}

/** An input for each command that a worker may answer. */
const INPUTS: Readonly<Record<string, unknown>> = {
  "app.filters": { app: "weekly-sales" },
  "app.get": { app: "executive-overview" },
  "app.history": { app: "weekly-sales" },
  "app.list": {},
  "cube.get": { name: "orders" },
  "cube.list": {},
  "dataset.dimensions": { app: "products", dataset: "top_products" },
  "dataset.run": { app: "products", dataset: "top_products" },
  "dbt.cleanup.list": {},
  "dbt.get": { name: "fct_orders" },
  "docs.search": { query: "publish a dashboard" },
  "freshness.list": {},
  "home.metric.list": {},
  "hub.history": { hub: "sales" },
  "hub.list": {},
  "input.options": { app: "weekly-sales", input: "channel" },
  "lineage.get": {},
  "mart.get": { name: "fct_orders" },
  "mart.list": {},
  "metric.history": { metric: "orders.count" },
  "metric.list": {},
  "pulse.get": {},
  "query.run": { measures: ["orders.count"], dimensions: ["orders.sales_channel"] },
  "source.declared": {},
  "warehouse.get": {},
};

/** The commands that the main thread ran after all, since the log was `from` long. */
function handedBack(from: number): string[] {
  return [
    ...threaded
      .log()
      .slice(from)
      .matchAll(/"read_worker_needs_main".*"command":"([^"]+)"/g),
  ]
    .map(([, name]) => name ?? "")
    .toSorted();
}

/** Which of them a viewer may run. */
const SAM_MAY = Object.keys(INPUTS).filter(
  (name) => !/^(cube|dbt|lineage|mart|source)\.|^hub\.history$/.test(name),
);

const DERIVED = { app: "products", dataset: "product_pages" };
const SQL = { measures: ["orders.count"], sql: "SELECT 41 + 1 AS answer FROM result" };

describe("a read worker", () => {
  it("has an input here for every command it may answer", () => {
    const names = commands.flatMap(({ name, thread }) => (thread === true ? [name] : []));
    expect(Object.keys(INPUTS)).toEqual(names.toSorted());
  });

  it.each([
    ["dev@acme.com", Object.keys(INPUTS)],
    ["sam@acme.com", SAM_MAY],
  ])("answers %s as the main thread does", async (person, may) => {
    const from = threaded.log().length;
    const done: string[] = [];
    for (const [name, input] of Object.entries(INPUTS)) {
      const expected = await ask(single, name, input, person);
      const answer = await ask(threaded, name, input, person);
      expect({ name, answer }).toEqual({ name, answer: expected });
      done.push(...(worked(answer) ? [name] : []));
    }
    expect(done).toEqual([...may]);
    expect(handedBack(from)).toEqual([]);
  });

  it("answers the CLI as the person it signs for", async () => {
    const from = threaded.log().length;
    for (const name of ["app.list", "query.run", "mart.list"]) {
      for (const person of ["dev@acme.com", "sam@acme.com", "nobody@acme.com"]) {
        const expected = await askAsCli(single, name, person);
        const answer = await askAsCli(threaded, name, person);
        expect({ name, person, answer }).toEqual({ name, person, answer: expected });
      }
    }
    expect(worked(await askAsCli(threaded, "mart.list", "dev@acme.com"))).toBe(true);
    expect(worked(await askAsCli(threaded, "mart.list", "sam@acme.com"))).toBe(false);
    expect(handedBack(from)).toEqual([]);
  });

  it("leaves SQL to the main thread", async () => {
    const from = threaded.log().length;
    const pages = await ask(threaded, "dataset.run", DERIVED, "sam@acme.com");
    expect(pages).toEqual(await ask(single, "dataset.run", DERIVED, "sam@acme.com"));
    expect(await ask(threaded, "query.run", SQL, "sam@acme.com")).toMatchObject({
      ok: true,
      result: { rows: [{ answer: 42 }] },
    });
    expect(handedBack(from)).toEqual(["dataset.run", "query.run"]);
  });

  it("has the main thread record its calls", async () => {
    await ask(threaded, "app.get", { app: "executive-overview" }, "priya@acme.com");
    // Events are written a moment after the reply.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const recent = await ask(threaded, "app.recent", {}, "priya@acme.com");
    expect(JSON.stringify(recent)).toContain("executive-overview");
  });
});

describe("a change to the client repo", () => {
  it("shows in the next read after a write answers", async () => {
    const hub = { id: "readers", title: "Readers", apps: ["weekly-sales"] };
    for (let round = 0; round < 5; round += 1) {
      expect(await ask(threaded, "hub.save", hub, "maya@acme.com")).toMatchObject({ ok: true });
      expect(JSON.stringify(await ask(threaded, "hub.list", {}, "sam@acme.com"))).toContain(
        '"id":"readers"',
      );
      const removed = await ask(threaded, "hub.remove", { hub: hub.id }, "maya@acme.com");
      expect(removed).toMatchObject({ ok: true });
      expect(JSON.stringify(await ask(threaded, "hub.list", {}, "sam@acme.com"))).not.toContain(
        '"id":"readers"',
      );
    }
  });

  it("changes what someone may see at once, and refuses who is no longer listed", async () => {
    const file = join(repoDir, "access.yaml");
    const access = await readFile(file, "utf8");
    const SAM = "{ email: sam@acme.com, role: viewer, groups: [marketing] }";
    const margins = async () => ask(threaded, "app.get", { app: "margins" }, "sam@acme.com");
    expect(access).toContain(SAM);
    expect(await margins()).toMatchObject({ ok: false, error: { code: "not_found" } });
    await writeFile(file, access.replace(SAM, SAM.replace("marketing", "finance")));
    expect(await margins()).toMatchObject({ ok: true });
    await writeFile(file, access.replace(`  - ${SAM}\n`, ""));
    expect(await margins()).toMatchObject({ ok: false, error: { code: "forbidden" } });
    await writeFile(file, access);
    expect(await margins()).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});

const TRY_AGAIN = {
  ok: false,
  error: { code: "upstream", message: "Dipper couldn’t finish this request. Try again." },
};

/** Ten reads at once, some of which the main thread runs in DuckDB. */
async function tenReads(server: NodeServer): Promise<unknown[]> {
  const reads: [string, unknown][] = [
    ["dataset.run", DERIVED],
    ["query.run", SQL],
    ["metric.list", {}],
    ["app.list", {}],
    ["query.run", { measures: ["orders.count"], dimensions: ["orders.sales_channel"] }],
  ];
  return Promise.all(
    [...reads, ...reads].map(async ([name, input]) => ask(server, name, input, "dev@acme.com")),
  );
}

/** Ten reads of which a worker had some when it ended. */
async function readsWhileOneEnds(): Promise<unknown[]> {
  const answers = tenReads(threaded);
  await new Promise((resolve) => setTimeout(resolve, 40));
  threaded.endReader();
  return answers;
}

describe("a server whose read workers end", () => {
  it("has the other worker answer what one left", async () => {
    for (const answer of await readsWhileOneEnds()) {
      expect(answer).toMatchObject({ ok: true });
    }
    expect(threaded.log()).toContain('"read_worker_ended"');
  });

  it("keeps running when they all do, and answers on the main thread", async () => {
    // With the one above, as many as may end in a minute before no more are started for a while.
    for (let round = 0; !threaded.log().includes('"read_workers_paused"'); round += 1) {
      expect(round).toBeLessThan(100);
      // One whose second worker ended too, or never came, says so.
      const refused = (await readsWhileOneEnds()).filter((answer) => !worked(answer));
      expect(refused).toEqual(refused.map(() => TRY_AGAIN));
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    for (const answer of await tenReads(threaded)) {
      expect(answer).toMatchObject({ ok: true });
    }
  }, 60_000);
});

it("finishes the reads under way before it stops, and lets its workers go", async () => {
  const server = await start(2, 5430);
  // The first reads load what later ones share, so the next ten are soon with the server.
  await tenReads(server);
  const answers = tenReads(server);
  await new Promise((resolve) => setTimeout(resolve, 40));
  const { code, ms } = await server.stop();
  for (const answer of await answers) {
    expect(answer).toMatchObject({ ok: true });
  }
  expect(code).toBe(0);
  expect(ms).toBeLessThan(15_000);
  expect(server.log()).not.toContain('"level":"error"');
});
