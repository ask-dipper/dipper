// Which of the reads behind query.run several requests share: how far the sources are complete,
// and never the rows, which a request may only read after that.
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { fixtureRepo, contextIn } from "../commands/client-repo.ts";
import { cubeForRequest } from "../cube/request.ts";
import { configureCubeGate, inCubeTurn } from "../cube/turns.ts";
import { coverageReply, startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";

const COMPLETE = "2026-11-18T13:00:00Z";
const ROWS = {
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": 12 }],
};

let fake: FakeCube;
let repoDir: string;
/** What reached Cube and what it answered, in order. */
let events: ("coverage asked" | "coverage answered" | "rows asked")[];

/** How each load asked Cube to use its cache. */
let caches: Set<unknown>;

beforeEach(async () => {
  events = [];
  caches = new Set();
  repoDir = await fixtureRepo();
  fake = await startFakeCube({
    load(query, response, cache) {
      caches.add(cache);
      if (!JSON.stringify(query).includes("coverage.source")) {
        events.push("rows asked");
        response.end(JSON.stringify(ROWS));
        return;
      }
      events.push("coverage asked");
      setTimeout(() => {
        events.push("coverage answered");
        response.end(JSON.stringify(coverageReply({ "shopify.orders": COMPLETE })));
      }, 300);
    },
  });
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  fake.cubeMeta.set("orders", { sources: ["shopify.orders"] });
});

afterEach(() => {
  fake.close();
  configureCubeGate({ slots: 10, perOwner: 4 });
});

const count = async (email: string, cube = fake.cube) =>
  runCommand(
    "query.run",
    { measures: ["orders.count"] },
    contextIn(repoDir, email, cubeForRequest(cube)),
  );

const ANSWER = { ok: true, asOf: COMPLETE, result: { rows: [{ "orders.count": 12 }] } };

it("reads coverage once for queries that run together, and each one's rows after it", async () => {
  const people = ["sam@acme.com", "omar@acme.com"];
  const all = await Promise.all(
    Array.from({ length: 10 }, async (_, at) => count(people[at % 2] ?? "")),
  );
  for (const each of all) {
    expect(each).toMatchObject(ANSWER);
  }
  expect(events).toEqual([
    "coverage asked",
    "coverage answered",
    ...Array.from({ length: 10 }, () => "rows asked" as const),
  ]);
  expect(caches).toEqual(new Set(["no-cache"]));
});

it("doesn't hold up coverage behind the other queries of whoever asked for it first", async () => {
  configureCubeGate({ slots: 2, perOwner: 1 });
  const slow = await startFakeCube({ load: () => undefined });
  slow.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  // Omar's one turn is taken by a query that never ends.
  const stop = new AbortController();
  const stuck = runCommand(
    "query.run",
    { measures: ["orders.count"] },
    {
      ...contextIn(repoDir, "omar@acme.com", { ...slow.cube, owner: "omar@acme.com" }),
      signal: stop.signal,
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  const behind = count("omar@acme.com", { ...fake.cube, owner: "omar@acme.com" });
  expect(await count("sam@acme.com", { ...fake.cube, owner: "sam@acme.com" })).toMatchObject(
    ANSWER,
  );
  expect(events).toEqual(["coverage asked", "coverage answered", "rows asked"]);
  stop.abort();
  await stuck;
  expect(await behind).toMatchObject(ANSWER);
  slow.close();
});

/** Takes the one turn there is until the returned function is called. */
function holdTurn(): () => void {
  configureCubeGate({ slots: 1, perOwner: 1 });
  const held = Promise.withResolvers<undefined>();
  void inCubeTurn({ owner: "dev@acme.com" }, undefined, async () => held.promise);
  return () => {
    held.resolve(undefined);
  };
}

it("asks for coverage once, however long that waits for its turn", async () => {
  const free = holdTurn();
  const start = performance.now();
  let later = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => start + later);
  const all = [];
  for (; later < 60_000; later += 6000) {
    all.push(count("sam@acme.com"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  free();
  for (const each of await Promise.all(all)) {
    expect(each).toMatchObject(ANSWER);
  }
  clock.mockRestore();
  // Everyone's rows are read after the coverage they are dated by.
  expect(events).toEqual([
    "coverage asked",
    "coverage answered",
    ...all.map(() => "rows asked" as const),
  ]);
});

it("never asks for coverage once everyone who needs it has left", async () => {
  const free = holdTurn();
  const stop = new AbortController();
  const gone = runCommand(
    "query.run",
    { measures: ["orders.count"] },
    { ...contextIn(repoDir, "sam@acme.com", cubeForRequest(fake.cube)), signal: stop.signal },
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  stop.abort();
  expect(await gone).toMatchObject({ ok: false });
  free();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(events).toEqual([]);
  expect(await count("sam@acme.com")).toMatchObject(ANSWER);
  expect(events).toEqual(["coverage asked", "coverage answered", "rows asked"]);
});
