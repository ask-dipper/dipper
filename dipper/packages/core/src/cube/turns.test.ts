// How queries from many people share Cube: a few at a time, in turn by person, and a turn that
// always ends, however its request does.
import type { ServerResponse } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { hearingWaits } from "../gate.ts";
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
let changed: PromiseWithResolvers<void>;
let pending: number;
let waiting: number;

function signalChange(): void {
  changed.resolve();
  changed = Promise.withResolvers();
}

function queued() {
  waiting += 1;
  signalChange();
  return () => {
    waiting -= 1;
  };
}

async function tracked<T>(read: () => Promise<T>): Promise<T> {
  pending += 1;
  try {
    return await hearingWaits(queued, read);
  } finally {
    pending -= 1;
    signalChange();
  }
}

/** Starts a query as the person, told apart by its limit. */
async function ask(owner: string | undefined, limit: number, signal?: AbortSignal) {
  const cube: CubeConnection = owner === undefined ? fake.cube : { ...fake.cube, owner };
  return tracked(async () =>
    loadQuery(cube, {
      query: { measures: ["orders.count"], limit },
      groups: ["everyone"],
      timezone: "UTC",
      signal,
      modelGroups: async () => Promise.resolve(["everyone"]),
    }),
  );
}

/** Every outstanding query has either reached Cube or joined the queue for a turn. */
async function settled(): Promise<void> {
  while (held.length + waiting < pending) {
    await changed.promise;
  }
}

/** Takes a query out of Cube's hands once it is there. */
async function taken(limit: number): Promise<ServerResponse> {
  for (;;) {
    const at = held.findIndex((each) => each.limit === limit);
    const [found] = at === -1 ? [] : held.splice(at, 1);
    if (found !== undefined) {
      return found.response;
    }
    await changed.promise;
  }
}

/** Answers a query, and lets the next one start. */
async function answer(limit: number, body = ROWS, status = 200): Promise<void> {
  (await taken(limit)).writeHead(status).end(body);
  await settled();
}

beforeEach(async () => {
  held = [];
  changed = Promise.withResolvers();
  pending = 0;
  waiting = 0;
  fake = await startFakeCube({
    load(query, response) {
      const limit = typeof query === "object" && query !== null && "limit" in query && query.limit;
      held.push({ limit, response });
      signalChange();
    },
  });
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
});

afterEach(() => {
  vi.restoreAllMocks();
  fake.close();
  configureCubeGate({ slots: 10, perOwner: 4 });
});

describe("a turn", () => {
  beforeEach(() => {
    configureCubeGate({ slots: 1, perOwner: 1 });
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
