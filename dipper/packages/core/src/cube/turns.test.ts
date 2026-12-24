// How queries from many people share Cube: a few at a time, in turn by person, and a turn that
// always ends, however its request does.
import type { ServerResponse } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { fixtureRepo } from "../commands/client-repo.ts";
import { contextFor } from "../context.ts";
import { requestFor } from "../query/request.ts";
import { loadQuery, type CubeConnection } from "./client.ts";
import { startFakeCube, type FakeCube } from "./fake.ts";
import { configureCubeGate, cubeShare } from "./turns.ts";

const ROWS = JSON.stringify({
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": 12 }],
});
const WAIT = JSON.stringify({ error: "Continue wait" });

/** A query Cube has and hasn't answered, and whose limit says which it is. */
interface Held {
  readonly limit: unknown;
  readonly response: ServerResponse;
}

let fake: FakeCube;
let held: Held[];

/** Starts a query as the person, told apart by its limit. */
async function ask(owner: string | undefined, limit: number, signal?: AbortSignal) {
  const cube: CubeConnection = owner === undefined ? fake.cube : { ...fake.cube, owner };
  return loadQuery(cube, {
    query: { measures: ["orders.count"], limit },
    groups: ["everyone"],
    timezone: "UTC",
    signal,
    modelGroups: async () => Promise.resolve(["everyone"]),
  });
}

/** Waits until everything that can reach Cube has: nothing more came in the last moment. */
async function settled(): Promise<void> {
  let before: number;
  do {
    before = fake.queries.length;
    await new Promise((resolve) => setTimeout(resolve, 60));
  } while (fake.queries.length > before);
}
/** The limits of the queries Cube has, in order: each comes on a connection of its own, in any order. */
const limits = () => held.map(({ limit }) => Number(limit)).toSorted((a, b) => a - b);

/** Takes a query out of Cube's hands once it is there. */
async function taken(limit: number): Promise<ServerResponse> {
  for (;;) {
    const at = held.findIndex((each) => each.limit === limit);
    const [found] = at === -1 ? [] : held.splice(at, 1);
    if (found !== undefined) {
      return found.response;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Answers a query, and lets the next one start. */
async function answer(limit: number, body = ROWS, status = 200): Promise<void> {
  (await taken(limit)).writeHead(status).end(body);
  await settled();
}

beforeEach(async () => {
  held = [];
  fake = await startFakeCube({
    load(query, response) {
      const limit = typeof query === "object" && query !== null && "limit" in query && query.limit;
      held.push({ limit, response });
    },
  });
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
});

afterEach(() => {
  vi.restoreAllMocks();
  fake.close();
  configureCubeGate({ slots: 10, perOwner: 4 });
});

describe("queries from many people", () => {
  it("start at once for someone else while one person's 120 wait", async () => {
    const heavy = Array.from({ length: 120 }, async (_, at) => ask("dev@acme.com", at + 1));
    await settled();
    expect(limits()).toEqual([1, 2, 3, 4]);
    const light = ask("sam@acme.com", 500);
    const background = ask(undefined, 501);
    await settled();
    expect(limits()).toEqual([1, 2, 3, 4, 500, 501]);
    await answer(500);
    await answer(501);
    expect(await light).toMatchObject({ rows: [{ "orders.count": 12 }] });
    await background;
    while (held.length > 0) {
      expect(held.length).toBeLessThanOrEqual(4);
      for (const { response } of held.splice(0)) {
        response.end(ROWS);
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    expect(await Promise.all(heavy)).toHaveLength(120);
  }, 20_000);

  it("take turns as the person whose request it is", async () => {
    configureCubeGate({ slots: 2, perOwner: 1 });
    const config = { repoDir: await fixtureRepo(), cube: fake.cube };
    const count = async (email: string) => {
      const context = await contextFor(config, email, {
        name: "cli",
        via: "process",
        scope: "write",
      });
      return loadQuery(context.cube, requestFor(context, { measures: ["orders.count"] }));
    };
    const all = [count("sam@acme.com"), count("sam@acme.com"), count("dev@acme.com")];
    while (held.length < 2) {
      await settled();
    }
    // One of sam's and dev's. Neither set a limit, so each asks for a row more than a page holds.
    expect(limits()).toEqual([10_001, 10_001]);
    await answer(10_001);
    await answer(10_001);
    await answer(10_001);
    await Promise.all(all);
  });

  it("wait for one query to end when every slot is taken", async () => {
    configureCubeGate({ slots: 2, perOwner: 2 });
    const all = [ask("dev@acme.com", 1), ask("dev@acme.com", 2), ask("dev@acme.com", 3)];
    await settled();
    all.push(ask("sam@acme.com", 4));
    await settled();
    expect(limits()).toEqual([1, 2]);
    await answer(1);
    expect(limits()).toEqual([2, 4]);
    for (const limit of [2, 3, 4]) {
      await answer(limit);
    }
    await Promise.all(all);
  });

  it("finish however many one person has, as they did when Cube had them all at once", async () => {
    // In the 2 minutes Cube gave them it ran 5 at a time, which takes 2.5 minutes at 4 at a time.
    const waits = vi.spyOn(globalThis, "setTimeout");
    const all = [1, 2, 3, 4, 5].map(async (limit) => ask("dev@acme.com", limit));
    await settled();
    expect(limits()).toEqual([1, 2, 3, 4]);
    const longest = waits.mock.calls.filter(([, ms = 0]) => ms >= 10_000);
    waits.mockRestore();
    expect(longest).toHaveLength(1);
    for (const [run, ms = 0] of longest) {
      if (ms <= 150_000) {
        run();
      }
    }
    for (const limit of [1, 2, 3, 4, 5]) {
      await answer(limit);
    }
    expect(await Promise.all(all)).toHaveLength(5);
  });

  it("keep their turn when Cube says to ask again, since Cube still has them", async () => {
    configureCubeGate({ slots: 1, perOwner: 1 });
    const all = [ask("dev@acme.com", 1)];
    await settled();
    all.push(ask("dev@acme.com", 2), ask("sam@acme.com", 3));
    await settled();
    for (const body of [WAIT, WAIT, ROWS]) {
      expect(limits()).toEqual([1]);
      await answer(1, body);
    }
    // Cube's answer reaches its request at once, and only then does the next query start.
    expect(await all[0]).toMatchObject({ rows: [{ "orders.count": 12 }] });
    expect(limits()).toEqual([3]);
    await answer(3);
    await answer(2);
    await Promise.all(all);
  });
});

describe("a turn", () => {
  beforeEach(() => {
    configureCubeGate({ slots: 1, perOwner: 1 });
  });

  it("ends when the caller stops waiting, before or after Cube has the query", async () => {
    const stop = new AbortController();
    const gone = [1, 2].map(async (limit) => rejectionOf(ask("dev@acme.com", limit, stop.signal)));
    await settled();
    const next = ask("sam@acme.com", 3);
    stop.abort();
    for (const error of await Promise.all(gone)) {
      expect(error).toMatchObject({ code: "upstream" });
      expect(error.message).toContain("The caller stopped waiting");
    }
    await settled();
    await answer(3);
    await next;
    expect(fake.queries).toHaveLength(2);
  });

  it("asks again once when Cube's reply breaks off partway", async () => {
    const breakOff = async (limit: number) => {
      const response = await taken(limit);
      response.writeHead(200, { "content-length": String(ROWS.length) }).write("{");
      await new Promise((resolve) => setTimeout(resolve, 20));
      response.req.socket.destroy();
    };
    const answered = ask("dev@acme.com", 1);
    await breakOff(1);
    await answer(1);
    expect((await answered).rows).toEqual([{ "orders.count": 12 }]);

    const failed = rejectionOf(ask("dev@acme.com", 2));
    await breakOff(2);
    await breakOff(2);
    expect((await failed).message).toBe(`Can't reach Cube at ${fake.cube.apiUrl}.`);
  });

  it("ends when Cube drops the connection, refuses the query or sends no JSON", async () => {
    const failed = [1, 2, 3].map(async (limit) => rejectionOf(ask("dev@acme.com", limit)));
    await settled();
    // The first is asked again once, so Cube drops it twice.
    (await taken(1)).req.socket.destroy();
    (await taken(1)).req.socket.destroy();
    await answer(2, JSON.stringify({ error: "Error: no such table" }), 500);
    await answer(3, "<html>");
    expect((await Promise.all(failed)).map(({ message }) => message)).toEqual([
      `Can't reach Cube at ${fake.cube.apiUrl}.`,
      "Cube failed (500): no such table",
      "Cube sent a reply that isn't JSON (200).",
    ]);
    const next = ask("sam@acme.com", 4);
    await settled();
    await answer(4);
    await next;
  });

  it("ends when the caller stops waiting after Cube said to ask again", async () => {
    const stop = new AbortController();
    const gone = rejectionOf(ask("dev@acme.com", 1, stop.signal));
    await answer(1, WAIT);
    const next = ask("sam@acme.com", 2);
    stop.abort();
    expect((await gone).message).toContain("The caller stopped waiting");
    held = held.filter(({ limit }) => limit !== 1);
    await answer(2);
    await next;
  });

  it("gives Cube two minutes in all, not counting how long the query waited", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const start = Date.now();
    let later = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => start + later);
    const first = ask("dev@acme.com", 1);
    await settled();
    const second = ask("sam@acme.com", 2);
    await settled();
    later = 50_000;
    await answer(1, WAIT);
    // Cube has had 50 of the first one's 120 seconds.
    expect(timeout.mock.lastCall).toEqual([70_000]);
    await answer(1);
    expect(timeout.mock.lastCall).toEqual([120_000]);
    clock.mockRestore();
    timeout.mockRestore();
    await answer(2);
    await Promise.all([first, second]);
  });

  it("never tells Cube whose it is", async () => {
    const asked = ask("dev@acme.com", 1);
    const response = await taken(1);
    const { url, headers } = response.req;
    const [, payload = ""] = headers.authorization?.split(".") ?? [];
    const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims).toMatchObject({ groups: ["everyone"] });
    const names = typeof claims === "object" && claims !== null ? Object.keys(claims) : [];
    expect(names).toEqual(["groups", "iat", "exp"]);
    expect(JSON.stringify([url, headers, fake.queries])).not.toContain("dev@");
    response.end(ROWS);
    await asked;
  });
});

describe("cubeShare", () => {
  it.each([
    { warehouse: "duckdb", workers: 1, main: [4, 2], worker: [6, 4] },
    { warehouse: "duckdb", workers: 2, main: [4, 2], worker: [3, 2] },
    { warehouse: "duckdb", workers: 3, main: [4, 2], worker: [2, 1] },
    { warehouse: "snowflake", workers: 1, main: [6, 3], worker: [10, 6] },
    { warehouse: "snowflake", workers: 2, main: [6, 3], worker: [5, 3] },
    { warehouse: "snowflake", workers: 3, main: [6, 3], worker: [3, 2] },
  ] as const)(
    "divides the slots of $warehouse between main and $workers workers",
    ({ warehouse, workers, main, worker }) => {
      const share = (thread: "main" | "worker") => {
        const { slots, perOwner } = cubeShare({ warehouse, workers, thread });
        return [slots, perOwner];
      };
      expect(share("main")).toEqual([...main]);
      expect(share("worker")).toEqual([...worker]);
    },
  );

  it("leaves one thread alone all of them, and gives each of many threads at least one", () => {
    const alone = cubeShare({ warehouse: undefined, workers: 0, thread: "main" });
    expect(alone).toEqual({ slots: 10, perOwner: 4 });
    const many = cubeShare({ warehouse: undefined, workers: 8, thread: "worker" });
    expect(many).toEqual({ slots: 1, perOwner: 1 });
  });
});
