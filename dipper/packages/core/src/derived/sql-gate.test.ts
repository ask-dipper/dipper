// How SQL from many people shares DuckDB: a few statements at a time, in turn by person.
import { stat } from "node:fs/promises";
import { describe, expect, it, vi } from "bun:test";
import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { fixtureRepo } from "../commands/client-repo.ts";
import type { QueryResult } from "../cube/schema.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { runSql, runSqlOver, type SqlRun } from "./run-sql.ts";
import { sqlTime, type SqlTime } from "./sql-time.ts";

const NO_ROWS: QueryResult = { columns: [], rows: [], truncated: false };
const ORDERS: QueryResult["columns"] = [{ name: "orders.count", title: "Orders", type: "number" }];
/** About a tenth of a second on a quiet machine. */
const SLOW: SqlRun = {
  sql: "SELECT sum(sqrt(a.range + b.range)) AS total FROM range(10000) a, range(2000) b",
  tables: [],
};
const ENDLESS: SqlRun = { sql: "SELECT count(*) AS n FROM range(1000000000000)", tables: [] };
/** Rows that fill the first page, then keep the reader waiting as a slow Cube does. */
function stalled() {
  const rest = Promise.withResolvers<undefined>();
  async function* pages() {
    yield { columns: ORDERS, rows: [{ "orders.count": 1 }], truncated: false };
    await rest.promise;
  }
  return {
    read: () => ({ columns: ORDERS, pages: pages() }),
    finish: () => {
      rest.resolve(undefined);
    },
  };
}
const by = (owner: string, signal?: AbortSignal) => ({ owner: `${owner}@acme.com`, signal });
const many = async (count: number, owner: string, time?: () => SqlTime) =>
  Promise.all(
    Array.from({ length: count }, async () =>
      runSqlOver(time === undefined ? SLOW : { ...SLOW, time: time() }, by(owner)),
    ),
  );

/** How much is going on now, and the most there was. */
class Count {
  now = 0;
  most = 0;
  start(): void {
    this.now += 1;
    this.most = Math.max(this.most, this.now);
  }
  end(): void {
    this.now -= 1;
  }
}

/** Each run's own time limit, with a count of the statements running and how long they took. */
function countedTime() {
  const statements = new Count();
  const spent = { ms: 0 };
  const time = (): SqlTime => {
    const limit = sqlTime();
    return {
      ...limit,
      spend: async (statement) => {
        statements.start();
        const started = performance.now();
        return limit.spend(statement).finally(() => {
          statements.end();
          spent.ms += performance.now() - started;
        });
      },
    };
  };
  return { statements, spent, time };
}

/** Counts the databases SQL opens, without the parser's own small ones (db/parse-sql.ts). */
function countDatabases(): Count {
  const databases = new Count();
  const create = DuckDBInstance.create.bind(DuckDBInstance);
  vi.spyOn(DuckDBInstance, "create").mockImplementation(async (path, options) => {
    const instance = await create(path, options);
    if (options?.["memory_limit"] !== undefined) {
      databases.start();
      const close = instance.closeSync.bind(instance);
      vi.spyOn(instance, "closeSync").mockImplementation(() => {
        databases.end();
        close();
      });
    }
    return instance;
  });
  return databases;
}

const cube = fakeCube((fake) => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
});

/** Compares the orders of two days in SQL, as query.run does for a person. */
async function compareDays(email: string) {
  const reply = {
    annotation: {
      measures: { "orders.count": { type: "number", title: "Orders" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.count": 12 }],
  };
  cube.replies.push(reply, reply);
  return runCommand(
    "query.run",
    {
      measures: ["orders.count"],
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          compareDateRange: [
            ["2025-03-02", "2025-03-02"],
            ["2025-03-01", "2025-03-01"],
          ],
        },
      ],
      sql: "SELECT compareDateRange AS day, orders_count AS n FROM result",
    },
    cube.as(email, await fixtureRepo()),
  );
}

describe("SQL from many people", () => {
  it("runs two statements at a time, and counts none of the wait as slow SQL", async () => {
    const { statements, spent, time } = countedTime();
    const started = performance.now();
    expect(await many(12, "sam", time)).toHaveLength(12);
    expect(statements).toMatchObject({ now: 0, most: 2 });
    // Two at a time, so their own time is at most twice the whole.
    expect(spent.ms).toBeLessThanOrEqual(2 * (performance.now() - started));
  }, 60_000);

  it("holds at most three databases a person, and six in all", async () => {
    const one = countDatabases();
    await many(8, "sam");
    expect(one).toMatchObject({ now: 0, most: 3 });
    vi.restoreAllMocks();
    const all = countDatabases();
    await Promise.all(["sam", "li", "maya"].map(async (person) => many(4, person)));
    expect(all).toMatchObject({ now: 0, most: 6 });
  }, 60_000);

  it("leaves file reads free while slow statements run", async () => {
    const ended = new AbortController();
    const slow = many(6, "sam").finally(() => {
      ended.abort();
    });
    let worst = 0;
    let reads = 0;
    while (!ended.signal.aborted) {
      const started = performance.now();
      await stat(import.meta.filename);
      worst = Math.max(worst, performance.now() - started);
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(await slow).toHaveLength(6);
    expect(reads).toBeGreaterThan(5);
    expect(worst).toBeLessThan(100);
  }, 60_000);

  it("runs another person's SQL after at most one of a busy person's", async () => {
    const ended: string[] = [];
    const run = async (owner: string, input = SLOW) => {
      await runSqlOver(input, by(owner));
      ended.push(owner);
    };
    const busy = Array.from({ length: 10 }, async () => run("sam"));
    await runSql(NO_ROWS, "SELECT 1 AS n", by("li"));
    expect(ended.length).toBeLessThanOrEqual(2);
    await Promise.all(busy);
  }, 60_000);

  it("runs another person's SQL at once while one person's statements never end", async () => {
    const stop = new AbortController();
    const endless = [1, 2, 3].map(async () =>
      rejectionOf(runSqlOver(ENDLESS, by("sam", stop.signal))),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const started = performance.now();
    await runSql(NO_ROWS, "SELECT 1 AS n", by("li"));
    expect(performance.now() - started).toBeLessThan(2000);
    stop.abort();
    await Promise.all(endless);
  }, 60_000);

  it("runs SQL over rows it has while large reads from Cube stall", async () => {
    const { read, finish } = stalled();
    const reads = ["sam", "sam", "sam", "maya", "maya", "maya"].map(async (person) =>
      runSql(read(), "SELECT count(*) AS n FROM result", by(person)),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const ready = await Promise.all(
      ["li", "sam"].map(async (person) => runSql(NO_ROWS, "SELECT 1 AS n", by(person))),
    );
    expect(ready.map(({ rows }) => rows)).toEqual([[{ n: 1 }], [{ n: 1 }]]);
    expect(await compareDays("sam@acme.com")).toMatchObject({
      ok: true,
      result: {
        rows: [
          { day: "2025-03-02 to 2025-03-02", n: 12 },
          { day: "2025-03-01 to 2025-03-01", n: 12 },
        ],
      },
    });
    finish();
    for (const { rows } of await Promise.all(reads)) {
      expect(rows).toEqual([{ n: 1 }]);
    }
  }, 20_000);

  it("reads dates from text in a statement's turn, since that holds a file thread too", async () => {
    const run = vi.spyOn(DuckDBConnection.prototype, "run");
    const ran = (text: string) => run.mock.calls.some(([sql]) => sql.includes(text));
    const stop = new AbortController();
    const endless = ["sam", "sam", "maya"].map(async (person) =>
      rejectionOf(runSqlOver(ENDLESS, by(person, stop.signal))),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const days: QueryResult = {
      columns: [{ name: "orders.ordered_at.day", title: "Day", type: "time" }],
      rows: [{ "orders.ordered_at.day": "2026-11-02T00:00:00.000" }],
      truncated: false,
    };
    const dated = runSql(days, "SELECT count(*) AS n FROM result", by("li"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ran("CREATE TABLE staging")).toBe(true);
    expect(ran("AS SELECT CAST")).toBe(false);
    stop.abort();
    expect((await dated).rows).toEqual([{ n: 1 }]);
    await Promise.all(endless);
  }, 60_000);

  it("stops a statement whose caller stopped waiting, and gives its place away", async () => {
    const stop = new AbortController();
    const abandoned = [1, 2, 3, 4].map(async () =>
      rejectionOf(runSqlOver(ENDLESS, by("sam", stop.signal))),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    stop.abort();
    const errors = await Promise.all(abandoned);
    expect(errors.map(({ message }) => message)).toEqual(
      Array.from({ length: 4 }, () => "The caller stopped waiting, so Dipper made no change."),
    );
    expect((await runSqlOver(SLOW, by("sam"))).rows).toHaveLength(1);
  }, 60_000);
});
