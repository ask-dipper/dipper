// How code runs and calculations share this machine's containers. A stand-in plays each one.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { returnedFixture } from "../functions/fixtures.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { matching } from "../test/matching.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import type { Envelope } from "../calls/command.ts";
import { callLine, doneLine, fakeSandbox } from "./fake.ts";
import { LIMITS, type Limits } from "./limits.ts";
import type { Sandbox } from "./sandbox.ts";
import { calculationTurn, containerSlots, inLongPlace, longRoom, scriptTurn } from "./turns.ts";

const Reply = Type.Object({ envelope: Type.Unknown() });
const GB = 1024 ** 3;
const cube = fakeCube((fake) => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
});
const call = async (): Promise<Envelope> => Promise.resolve({ ok: true, result: null });
const pause = async (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Runs that each take a moment, with the most there were at a time. */
function countedSandbox(ms = 20) {
  const count = { now: 0, most: 0, started: 0 };
  const sandbox = fakeSandbox(async (run) => {
    count.started += 1;
    count.now += 1;
    count.most = Math.max(count.most, count.now);
    await run.read();
    await pause(ms);
    count.now -= 1;
    run.write(doneLine({ answer: "Done." }));
  });
  return { count, sandbox };
}

const people = (count: number) =>
  Array.from({ length: count }, (_, i) => `person${String(i)}@acme.com`);

describe("containerSlots", () => {
  it.each([
    { cores: 1, gb: 2, slots: 1 },
    { cores: 4, gb: 16, slots: 2 },
    { cores: 16, gb: 8, slots: 2 },
    { cores: 16, gb: 64, slots: 8 },
  ])("gives $cores cores and $gb GB $slots", ({ cores, gb, slots }) => {
    expect(containerSlots(cores, gb * GB)).toBe(slots);
  });
});

describe.each([
  { kind: "code runs", turn: scriptTurn },
  { kind: "calculations", turn: calculationTurn },
])("$kind", ({ turn }) => {
  it("run one a person at a time, and no more than there are slots in all", async () => {
    const mine = countedSandbox();
    await Promise.all(
      Array.from({ length: 3 }, async () => turn(mine.sandbox, "sam@acme.com", { code: "", call })),
    );
    expect(mine.count).toEqual({ now: 0, most: 1, started: 3 });
    const everyone = countedSandbox();
    await Promise.all(
      people(12).map(async (person) => turn(everyone.sandbox, person, { code: "", call })),
    );
    expect(everyone.count.started).toBe(12);
    expect(everyone.count.most).toBeLessThanOrEqual(containerSlots());
  });

  it("don't count waiting toward the run's time limit", async () => {
    const { sandbox } = countedSandbox(250);
    const limits = { ...LIMITS, ms: 600 };
    const ended = await Promise.all(
      Array.from({ length: 4 }, async () =>
        turn(sandbox, "sam@acme.com", { code: "", call, limits }),
      ),
    );
    expect(ended).toHaveLength(4);
  });

  it("start no container for a caller that stopped waiting", async () => {
    const { count, sandbox } = countedSandbox();
    const stop = new AbortController();
    const running = turn(sandbox, "sam@acme.com", { code: "", call });
    const waiting = turn(sandbox, "sam@acme.com", { code: "", call, signal: stop.signal });
    stop.abort();
    expect((await rejectionOf(waiting)).message).toMatch("The caller stopped waiting");
    await running;
    expect(count.started).toBe(1);
  });
});

describe("a script that calls a calculation while others hold every place", () => {
  /** Runs it with these limits, behind calculations that each take 300 ms. */
  async function behindOthers(limits: Partial<Limits>) {
    const { sandbox } = countedSandbox(300);
    const others = people(containerSlots()).map(async (person) =>
      calculationTurn(sandbox, person, { code: "", call }),
    );
    const quick = countedSandbox(0).sandbox;
    const script = fakeSandbox(async (run) => {
      await run.read();
      run.write(callLine("function.run"));
      await run.read();
      run.write(doneLine({ answer: "Done." }));
    });
    const ended = scriptTurn(script, "sam@acme.com", {
      code: "",
      call: async (_name, _input, { signal }) => {
        await calculationTurn(quick, "sam@acme.com", { code: "", call, signal });
        return call();
      },
      limits: { ...LIMITS, ...limits },
    }).then(
      ({ done }) => done.answer,
      (error: unknown) => error,
    );
    const [answer] = await Promise.all([ended, ...others]);
    return answer;
  }

  it("isn't stopped for the time it waited", async () => {
    expect(await behindOthers({ ms: 150 })).toBe("Done.");
  });

  it("is stopped once it has waited as long as a run may", async () => {
    expect(await behindOthers({ ms: 50, waitMs: 50 })).toMatchObject({
      message: "The run stopped: it took longer than 0.05 seconds.",
    });
  });
});

it("lets every code run finish a calculation it calls while code runs hold every slot", async () => {
  const repoDir = await fixtureRepo();
  const days = Array.from({ length: 9 }, (_, i) => `2026-11-0${String(i + 1)}`);
  cube.replies.push(
    ...Array.from({ length: 4 }, () => ({
      annotation: {
        measures: { "orders.count": { type: "number", title: "Orders" } },
        dimensions: {},
        timeDimensions: {
          "orders.ordered_at.day": { type: "time", title: "Day", granularity: "day" },
        },
      },
      data: days.map((day, i) => ({
        "orders.count": i + 1,
        "orders.ordered_at.day": `${day}T00:00:00.000`,
      })),
    })),
  );
  const query = {
    measures: ["orders.count"],
    timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day" }],
  };
  const input = {
    name: "builtins.stats.trend",
    tables: { data: { query, includeIncomplete: true } },
    params: { value: "orders.count", time: "orders.ordered_at.day" },
  };
  const replies: unknown[] = [];
  const sandbox: Sandbox = fakeSandbox(async (run) => {
    const start = await run.read();
    if (start?.includes("dipper_data_core.sandbox.function_run") === true) {
      run.write(doneLine({ answer: JSON.stringify(returnedFixture()) }));
      return;
    }
    run.write(callLine("function.run", input));
    const reply: unknown = JSON.parse((await run.read()) ?? "null");
    replies.push(Value.Check(Reply, reply) ? reply.envelope : reply);
    run.write(doneLine({ answer: "Done." }));
  });
  const runs = ["sam@acme.com", "maya@acme.com", "li@acme.com", "omar@acme.com"].map(
    async (person) =>
      runCommand(
        "code.run",
        { code: "pass" },
        { ...cube.as(person, repoDir), surface: { name: "chat" }, sandbox },
      ),
  );
  for (const envelope of [...(await Promise.all(runs)), ...replies]) {
    expect(envelope).toMatchObject({ ok: true });
  }
  expect(replies).toHaveLength(4);
});

describe("a script the person accepted may take long", () => {
  it("waits for a long place, and says so when none comes free", async () => {
    const leave: (() => void)[] = [];
    for (let place = longRoom.take(); place !== undefined; place = longRoom.take()) {
      leave.push(place);
    }
    const work = async () => Promise.resolve("ran");
    expect(await rejectionOf(inLongPlace(undefined, work, 20))).toMatchObject({
      code: "upstream",
      message: matching(/as many long jobs as it can/),
    });
    const waiting = inLongPlace(undefined, work, 5000);
    leave.forEach((done) => {
      done();
    });
    expect(await waiting).toBe("ran");
    expect(await rejectionOf(inLongPlace(AbortSignal.abort(), work))).toBeInstanceOf(Error);
  });
});
